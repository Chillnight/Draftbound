import { Agent, request } from 'node:https';
import { Readable } from 'node:stream';
import { connect } from 'node:tls';
import { GITHUB_RELEASE_BASE } from './public-update-config.mjs';
import { isCanonicalPublicVersion } from './public-update-metadata.mjs';
import { expectedInstallerName, UpdaterError } from './updater.mjs';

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

function verifyConnection(socket, github) {
  if (!socket.authorized || socket.getProtocol() !== 'TLSv1.3') return false;
  const group = socket.getEphemeralKeyInfo()?.name;
  const negotiated = socket.getCipher();
  const cipher = negotiated?.standardName ?? negotiated?.name;
  return (group === REQUIRED_GROUP || (github && group === 'X25519'))
    && (cipher === REQUIRED_CIPHER || (github && cipher === 'TLS_AES_128_GCM_SHA256'));
}

function createAgent(url, operationSignal, callerSignal, ca, github) {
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
        ecdhCurve: github ? REQUIRED_GROUP + ':X25519' : REQUIRED_GROUP,
        ciphers: github ? REQUIRED_CIPHER + ':TLS_AES_128_GCM_SHA256' : REQUIRED_CIPHER,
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
        if (verifyConnection(socket, github)) {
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

function invalidURL() {
  return new UpdaterError('INVALID_RESPONSE', 'The update URL could not be verified.');
}

// Only the first GitHub hop may redirect. Its temporary query stays inside this transport.
function releaseAssetRedirect(locations) {
  if (locations?.length !== 1) return null;
  const raw = locations[0];
  const prefix = 'https://release-assets.githubusercontent.com/github-production-release-asset/1501195931/';
  if (typeof raw !== 'string' || raw.length > 8192 || !raw.startsWith(prefix) ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\?[^\s#\\,]+$/u.test(raw.slice(prefix.length))) return null;
  const url = URL.parse(raw);
  return url?.href === raw ? url : null;
}

function requestBudget({ signal, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError('The update request timeout is out of range.');
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const operationSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  return { signal, operationSignal };
}

async function requestHop(url, mode, { signal, operationSignal }, send = request, ca) {
  if (operationSignal.aborted) throw transportError(operationSignal.reason, operationSignal, signal);
  const agent = createAgent(url, operationSignal, signal, ca, mode !== 'direct');
  return new Promise((resolve, reject) => {
    let receivedResponse = false;
    const fail = (error) => {
      agent.destroy();
      reject(transportError(error, operationSignal, signal));
    };
    const outgoing = send(url, {
      method: 'GET',
      agent,
      signal: operationSignal,
      maxHeaderSize: MAX_HEADER_BYTES,
      headers: mode === 'api'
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
      if (mode === 'asset' && incoming.statusCode === 302) {
        const locations = incoming.headersDistinct.location;
        incoming.destroy();
        agent.destroy();
        const target = releaseAssetRedirect(locations);
        if (!target) return fail(invalidURL());
        resolve({ redirect: target });
        return;
      }
      const headers = new Headers();
      for (const [name, values] of Object.entries(incoming.headersDistinct)) {
        for (const value of values) headers.append(name, value);
      }
      const status = incoming.statusCode;
      if (status !== 200) {
        incoming.destroy();
        agent.destroy();
        resolve({ status, ok: false, headers: new Headers(), body: null });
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
}

/** Tests may inject an isolated CA. Other signed feeds retain the strict hybrid-only transport. */
export function createPublicUpdateRequest({ ca } = {}) {
  return async function requestPublicUpdate(input, options = {}) {
    const url = URL.parse(input);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw invalidURL();
    return requestHop(url, 'direct', requestBudget(options), request, ca);
  };
}

export const requestPublicUpdate = createPublicUpdateRequest();

export function requestGitHubRelease(signal) {
  return requestHop(new URL(RELEASE_INFO_URL), 'api', requestBudget({ signal }));
}

// The application supplies only a canonical release and a purpose, never a URL from a response or renderer.
export function createGitHubAssetRequest(send = request) {
  return async function requestAsset(version, kind, options = {}) {
    if (!isCanonicalPublicVersion(version) || (kind !== 'manifest' && kind !== 'installer')) throw invalidURL();
    const name = kind === 'manifest' ? 'latest.json' : expectedInstallerName(version);
    const url = new URL('v' + version + '/' + name, GITHUB_RELEASE_BASE);
    const budget = requestBudget(options);
    const first = await requestHop(url, 'asset', budget, send);
    return first.redirect ? requestHop(first.redirect, 'cdn', budget, send) : first;
  };
}

export const requestGitHubAsset = createGitHubAssetRequest();
