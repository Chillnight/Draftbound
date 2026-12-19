import { createHash } from 'node:crypto';
import { UpdaterError, writeInstallerAtomically, writeInstallerChunk } from './updater.mjs';
import { validatePublicFeedConfig } from './public-update-config.mjs';
import { requestGitHubAsset, requestGitHubRelease } from './public-update-transport.mjs';
import { isCanonicalPublicVersion, MAX_PUBLIC_ENVELOPE_BYTES, parsePublicUpdateEnvelope, publicUpdateFromEnvelope } from './public-update-metadata.mjs';

const FEED_TIMEOUT_MS = 12_000;
const INSTALLER_TIMEOUT_MS = 15 * 60_000;

const PUBLIC_CHECK_FAILURES = Object.freeze({
  TLS_POLICY_UNAVAILABLE: 'A secure connection to the public update feed could not be established.',
  NETWORK_ERROR: 'The public update feed could not be reached.',
  TIMEOUT: 'The public update feed did not respond in time.',
  ABORTED: 'The public update check was cancelled.',
  NO_RELEASE: 'No public update release was found.',
  HTTP_ERROR: 'The public update feed did not provide release metadata.',
  INVALID_RESPONSE: 'The public update response could not be read safely.',
  INVALID_RELEASE: 'The public update metadata could not be verified.',
  RESPONSE_TOO_LARGE: 'The public update metadata exceeded the allowed size.',
});

export function publicCheckFailure(currentVersion, code) {
  const knownCode = Object.hasOwn(PUBLIC_CHECK_FAILURES, code) ? code : 'INVALID_RESPONSE';
  return { status: 'unavailable', currentVersion, code: knownCode, message: PUBLIC_CHECK_FAILURES[knownCode] };
}

export async function consumePublicResponse(response, { limit, expectedSize, onChunk }) {
  const isInstaller = expectedSize !== undefined;
  const invalidMessage = isInstaller ? 'The installer response could not be read safely.' : PUBLIC_CHECK_FAILURES.INVALID_RESPONSE;
  try {
    if (response.status !== 200 || !response.body?.getReader) {
      if (isInstaller) throw new UpdaterError('DOWNLOAD_FAILED', 'The public update feed did not provide the installer.');
      const code = response.status === 404 ? 'NO_RELEASE' : response.status === 200 ? 'INVALID_RESPONSE' : 'HTTP_ERROR';
      throw new UpdaterError(code, PUBLIC_CHECK_FAILURES[code]);
    }
    const encoding = response.headers.get('content-encoding');
    const contentLength = response.headers.get('content-length');
    if ((encoding !== null && encoding.toLowerCase() !== 'identity') || response.headers.has('content-range') ||
        (contentLength !== null && !/^(?:0|[1-9]\d*)$/.test(contentLength))) {
      throw new UpdaterError('INVALID_RESPONSE', invalidMessage);
    }
    const length = contentLength === null ? null : Number(contentLength);
    const tooLarge = () => isInstaller
      ? new UpdaterError('SIZE_MISMATCH', 'The installer exceeded the size in the signed update metadata.')
      : new UpdaterError('RESPONSE_TOO_LARGE', PUBLIC_CHECK_FAILURES.RESPONSE_TOO_LARGE);
    if (length !== null && (!Number.isSafeInteger(length) || length > limit)) throw tooLarge();
    if (length !== null && isInstaller && length !== expectedSize) {
      throw new UpdaterError('SIZE_MISMATCH', 'The installer length did not match the signed update metadata.');
    }

    const reader = response.body.getReader();
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.byteLength;
        if (total > limit) throw tooLarge();
        await onChunk(chunk, total);
      }
    } finally {
      reader.releaseLock();
    }
    if ((length !== null && length !== total) || (isInstaller && total !== expectedSize)) {
      throw new UpdaterError(isInstaller ? 'SIZE_MISMATCH' : 'INVALID_RESPONSE', invalidMessage);
    }
    return total;
  } catch (error) {
    await response.body?.cancel?.().catch(() => {});
    throw error;
  }
}

// The GitHub API supplies a version label only. Ignore all remote links, asset names and text.
export async function readGitHubVersion(signal, request) {
  const response = await request(signal);
  const chunks = [];
  const size = await consumePublicResponse(response, {
    limit: 256 * 1024, onChunk: chunk => chunks.push(chunk),
  });
  signal?.throwIfAborted();
  const bytes = Buffer.concat(chunks, size);
  const release = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const tag = release?.tag_name;
  if (release?.draft !== false || release.prerelease !== false ||
      typeof release.published_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(release.published_at) ||
      !Number.isFinite(Date.parse(release.published_at)) ||
      typeof tag !== 'string' || !tag.startsWith('v') || !isCanonicalPublicVersion(tag.slice(1))) {
    throw new UpdaterError('INVALID_RELEASE', 'Invalid release information.');
  }
  return tag.slice(1);
}

/** Network adapter for the public updater. Request policy and clock are fixed by the caller. */
export function createPublicUpdateAdapter({
  request, now = Date.now, requestRelease = requestGitHubRelease, requestAsset = requestGitHubAsset,
} = {}) {
  if (typeof request !== 'function' || typeof now !== 'function') throw new TypeError('A public update transport and clock are required.');

  async function fetchUpdateImpl(currentVersion, { releaseConfig, signal } = {}) {
    const config = validatePublicFeedConfig(releaseConfig);
    if (!config.configured) return { status: 'unavailable', currentVersion, code: config.code, message: config.message };
    const deadline = AbortSignal.timeout(FEED_TIMEOUT_MS);
    const budget = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      const tag = config.githubAssets ? await readGitHubVersion(budget, requestRelease) : undefined;
      budget.throwIfAborted();
      const options = { signal: budget, timeoutMs: FEED_TIMEOUT_MS };
      const response = config.githubAssets
        ? await requestAsset(tag, 'manifest', options)
        : await request(new URL('latest.json', config.feedBaseURL), options);
      const chunks = [];
      const size = await consumePublicResponse(response, { limit: MAX_PUBLIC_ENVELOPE_BYTES, onChunk: chunk => chunks.push(chunk) });
      const envelope = parsePublicUpdateEnvelope(Buffer.concat(chunks, size));
      budget.throwIfAborted();
      const release = publicUpdateFromEnvelope(envelope, config, currentVersion, now());
      if (config.githubAssets && release.latestVersion !== tag) {
        throw new UpdaterError('INVALID_RELEASE', 'The signed release does not match the GitHub version.');
      }
      return release;
    } catch (error) {
      return publicCheckFailure(currentVersion, signal?.aborted ? 'ABORTED' : deadline.aborted ? 'TIMEOUT' : error?.code || 'NETWORK_ERROR');
    }
  }

  async function downloadUpdateImpl(update, destinationDirectory, { currentVersion, releaseConfig, signal, onProgress } = {}) {
    const config = validatePublicFeedConfig(releaseConfig);
    const verified = publicUpdateFromEnvelope(update?.envelope, config, currentVersion, now());
    if (verified.status !== 'available' || verified.latestVersion !== update.latestVersion) {
      throw new UpdaterError('INVALID_UPDATE', 'The installer details no longer match the signed update metadata.');
    }
    const { fileName, assetSize, sha384 } = verified;
    let lastPercent = -1;
    const reportProgress = downloadedBytes => {
      const percent = Math.floor(downloadedBytes / assetSize * 100);
      if (percent === lastPercent) return;
      lastPercent = percent;
      try {
        onProgress?.({ downloadedBytes, totalBytes: assetSize, percent });
      } catch {
        // A renderer progress listener cannot interrupt installer verification.
      }
    };
    try {
      return await writeInstallerAtomically(destinationDirectory, fileName, async file => {
        const options = { signal, timeoutMs: INSTALLER_TIMEOUT_MS };
        const response = config.githubAssets
          ? await requestAsset(verified.latestVersion, 'installer', options)
          : await request(new URL(fileName, config.feedBaseURL), options);
        const hash = createHash('sha384');
        reportProgress(0);
        const size = await consumePublicResponse(response, {
          limit: assetSize,
          expectedSize: assetSize,
          onChunk: async (bytes, downloadedBytes) => {
            hash.update(bytes);
            await writeInstallerChunk(file, bytes);
            reportProgress(downloadedBytes);
          },
        });
        signal?.throwIfAborted();
        if (hash.digest('hex') !== sha384) {
          throw new UpdaterError('CHECKSUM_MISMATCH', 'The installer checksum did not match the signed update metadata.');
        }
        return { sha384, size };
      }, { canonicalDestination: true });
    } catch (error) {
      if (error instanceof UpdaterError) throw error;
      throw new UpdaterError('DOWNLOAD_FAILED', 'Could not download or save the verified installer.', { cause: error });
    }
  }

  return { fetchUpdateImpl, downloadUpdateImpl };
}
