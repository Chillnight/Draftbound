import { Agent, request } from 'node:https';
import { Readable } from 'node:stream';
import { connect } from 'node:tls';
import { UpdaterError } from './updater.mjs';

const REQUIRED_GROUP = 'X25519MLKEM768';
const REQUIRED_CIPHER = 'TLS_AES_256_GCM_SHA384';
const RELEASE_INFO_URL = 'https://api.github.com/repos/Chillnight/Draftbound/releases/latest';
const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_TIMEOUT_MS = 15 * 60_000;
const MAX_HEADER_BYTES = 16 * 1024;
const STREAM_BUFFER_BYTES = 64 * 1024;

function transportError(error, operationSignal, callerSignal) {
  if (operationSignal.aborted) {
    return callerSignal?.aborted
      ? new UpdaterError('ABORTED', 'The update request was cancelled.')
      : new UpdaterError('TIMEOUT', 'The update server did not finish in time.');
  }
  if (error instanceof UpdaterError) return error;
  if (error?.code?.startsWith('HPE_')) {
    return new UpdaterError('INVALID_RESPONSE', 'The update server returned an invalid HTTP response.');
  }
  if (/^(ERR_SSL_|ERR_TLS_|ERR_OSSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(error?.code ?? '')) {
    return new UpdaterError('TLS_POLICY_UNAVAILABLE', 'The update server could not establish the required secure connection.');
  }
  return new UpdaterError('NETWORK_ERROR', 'Could not reach the Draftbound update server.');
}

function verifyConnection(socket, advisory) {
  if (!socket.authorized || socket.getProtocol() !== 'TLSv1.3') return false;
  const group = socket.getEphemeralKeyInfo()?.name;
  const negotiated = socket.getCipher();
  const cipher = negotiated?.standardName ?? negotiated?.name;
  return (group === REQUIRED_GROUP || (advisory && group === 'X25519'))
    && (cipher === REQUIRED_CIPHER || (advisory && cipher === 'TLS_AES_128_GCM_SHA256'));
}

function createAgent(url, operationSignal, callerSignal, ca, advisory) {
  const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
  agent.createConnection = (_options, callback) => {
    let socket;
    try {
      socket = connect({
        host: url.hostname,
        port: url.port || 443,
        servername: url.hostname,
        minVersion: 'TLSv1.3',
        maxVersion: 'TLSv1.3',
        ecdhCurve: advisory ? REQUIRED_GROUP + ':X25519' : REQUIRED_GROUP,
        ciphers: advisory ? REQUIRED_CIPHER + ':TLS_AES_128_GCM_SHA256' : REQUIRED_CIPHER,
        ALPNProtocols: ['http/1.1'],
        rejectUnauthorized: true,
        ...(ca === undefined ? {} : { ca }),
      });
    } catch (error) {
      callback(transportError(error, operationSignal, callerSignal));
      return;
    }
    let completed = false;
    const finish = (error) => {
      if (completed) return;
      completed = true;
      operationSignal.removeEventListener('abort', abort);
      socket.removeListener('secureConnect', authorize);
      if (error) {
        socket.destroy();
        callback(transportError(error, operationSignal, callerSignal));
        return;
      }
      socket.removeListener('error', finish);
      callback(null, socket);
    };
    const abort = () => finish(operationSignal.reason);
    const authorize = () => {
      try {
        if (verifyConnection(socket, advisory)) {
          finish();
          return;
        }
      } catch {
        // A runtime that cannot report the negotiated policy cannot authorize a request.
      }
      finish(new UpdaterError('TLS_POLICY_UNAVAILABLE', 'The update server did not negotiate the required TLS settings.'));
    };
    socket.once('error', finish);
    socket.once('secureConnect', authorize);
    operationSignal.addEventListener('abort', abort, { once: true });
    if (operationSignal.aborted) abort();
    // Agent must receive the socket solely through the callback after verification.
  };
  return agent;
}

function isIdentityResponse(headers) {
  const encoding = headers['content-encoding'];
  const transfer = headers['transfer-encoding'];
  const length = headers['content-length'];
  return !headers['content-range']
    && Boolean(length || transfer)
    && (!encoding || (encoding.length === 1 && encoding[0].toLowerCase() === 'identity'))
    && (!transfer || (!length && transfer.length === 1 && transfer[0].toLowerCase() === 'chunked'))
    && (!length || (length.length === 1 && /^(0|[1-9]\d*)$/.test(length[0]) && Number.isSafeInteger(Number(length[0]))));
}

async function* completeBody(response, operationSignal, callerSignal) {
  try {
    for await (const chunk of response) {
      operationSignal.throwIfAborted();
      yield chunk;
    }
    operationSignal.throwIfAborted();
    if (!response.complete) throw new Error('Incomplete response.');
  } catch (error) {
    if (operationSignal.aborted) throw transportError(error, operationSignal, callerSignal);
    throw new UpdaterError('INVALID_RESPONSE', 'The update server returned incomplete data.');
  } finally {
    response.destroy();
  }
}

/** Tests may inject an isolated CA. The desktop entry point uses the default system trust. */
export function createPublicUpdateRequest({ ca } = {}) {
  return createRequest(ca, false);
}

function createRequest(ca, advisory) {
  return async function requestPublicUpdate(input, { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const url = URL.parse(input);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        (advisory && url.href !== RELEASE_INFO_URL)) {
      throw new UpdaterError('INVALID_RESPONSE', 'The update URL could not be verified.');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError('The update request timeout is out of range.');
    }
    const deadline = AbortSignal.timeout(timeoutMs);
    const operationSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const agent = createAgent(url, operationSignal, signal, ca, advisory);
    return new Promise((resolve, reject) => {
      let receivedResponse = false;
      const fail = (error) => {
        agent.destroy();
        reject(transportError(error, operationSignal, signal));
      };
      const outgoing = request(url, {
        method: 'GET',
        agent,
        signal: operationSignal,
        maxHeaderSize: MAX_HEADER_BYTES,
        headers: advisory
          ? { Accept: 'application/vnd.github+json', 'User-Agent': 'Draftbound', 'Accept-Encoding': 'identity' }
          : { Accept: '*/*', 'Accept-Encoding': 'identity' },
      });
      // The byte cap bounds headers without letting Node hide trailing fields.
      outgoing.maxHeadersCount = 0;
      outgoing.once('error', fail);
      outgoing.once('upgrade', (_response, socket) => {
        socket.destroy();
        fail(new UpdaterError('INVALID_RESPONSE', 'The update server attempted to change protocols.'));
      });
      outgoing.once('close', () => {
        if (!receivedResponse) fail(new UpdaterError('INVALID_RESPONSE', 'The update server closed the connection before responding.'));
      });
      outgoing.once('response', (incoming) => {
        receivedResponse = true;
        const headers = new Headers();
        for (const [name, values] of Object.entries(incoming.headersDistinct)) {
          for (const value of values) headers.append(name, value);
        }
        const status = incoming.statusCode;
        if (status !== 200) {
          incoming.destroy();
          agent.destroy();
          resolve({ status, ok: false, headers, body: null });
          return;
        }
        if (!isIdentityResponse(incoming.headersDistinct)) {
          incoming.destroy();
          fail(new UpdaterError('INVALID_RESPONSE', 'The update server returned unsupported response framing.'));
          return;
        }
        incoming.once('close', () => agent.destroy());
        const stream = Readable.from(completeBody(incoming, operationSignal, signal), { objectMode: false });
        const body = Readable.toWeb(stream, {
          strategy: { highWaterMark: STREAM_BUFFER_BYTES, size: (chunk) => chunk.byteLength },
        });
        resolve({ status, ok: true, headers, body });
      });
      outgoing.end();
    });
  };
}

export const requestPublicUpdate = createPublicUpdateRequest();

// Only this fixed, anonymous version lookup may negotiate GitHub's conventional TLS suite.
const requestAdvisory = createRequest(undefined, true);
export function requestGitHubRelease(signal) {
  return requestAdvisory(RELEASE_INFO_URL, { signal });
}
