import { validatePublicFeedConfig } from './public-update-config.mjs';
import { consumePublicResponse, publicCheckFailure } from './public-update-feed.mjs';
import { isCanonicalPublicVersion } from './public-update-metadata.mjs';
import { requestGitHubRelease } from './public-update-transport.mjs';
import { compareVersions, UpdaterError } from './updater.mjs';

const MAX_ADVISORY_BYTES = 256 * 1024;
const skipped = Object.freeze({ status: 'skipped' });
const unavailable = code => ({ status: 'unavailable', code });

export function startupCheckEnabled(preferences, readFailed = false) {
  if (readFailed) return false;
  if (Object.hasOwn(preferences, 'checkForUpdatesOnStartup')) return preferences.checkForUpdatesOnStartup === true;
  return preferences.updateCheckMode !== 'manual';
}

// GitHub can supply a version label, never an installer, offer ID, link or release text.
export async function checkGitHubVersion(currentVersion, signal, request = requestGitHubRelease) {
  try {
    const response = await request(signal);
    const chunks = [];
    const size = await consumePublicResponse(response, {
      limit: MAX_ADVISORY_BYTES, onChunk: chunk => chunks.push(chunk),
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
    const latestVersion = tag.slice(1);
    const status = compareVersions(latestVersion, currentVersion) > 0 ? 'available' : 'current';
    return { status, currentVersion, latestVersion, source: 'github', canInstall: false };
  } catch (error) {
    return publicCheckFailure(currentVersion, signal?.aborted ? 'ABORTED' : error?.code);
  }
}

// Owned by the desktop process. Reopening the library or reloading a document cannot start a second request.
export function createUpdateChecks({ version, config, packaged, enabled, adapter, updater, request }) {
  const trusted = validatePublicFeedConfig(config);
  const source = trusted.configured ? 'signed' : trusted.githubAdvisory ? 'github' : 'unavailable';
  let consumed = !packaged || !enabled() || source === 'unavailable';
  let pending;
  let manual;

  async function discover(signal) {
    if (source === 'github') return checkGitHubVersion(version, signal, request);
    if (source !== 'signed') return unavailable(trusted.code);
    const result = await adapter.fetchUpdateImpl(version, { releaseConfig: trusted, signal });
    if (result.status !== 'available' && result.status !== 'current') return unavailable(result.code);
    return { status: result.status, latestVersion: result.latestVersion, currentVersion: version, source, canInstall: false };
  }

  function begin() {
    const job = { controller: new AbortController(), claimed: false };
    pending = job;
    job.result = discover(job.controller.signal).catch(() => unavailable('NETWORK_ERROR')).finally(() => {
      if (pending === job) pending = undefined;
    });
    return job;
  }

  async function startup() {
    if (consumed) return skipped;
    consumed = true;
    if (!enabled()) return skipped;
    const job = begin();
    const result = await job.result;
    return job.claimed || job.controller.signal.aborted || !enabled() ? skipped : result;
  }

  async function check() {
    consumed = true;
    if (manual) return unavailable('BUSY');
    if (source === 'unavailable') return unavailable(trusted.code);
    const token = {};
    manual = token;
    try {
      const job = pending ?? (source === 'github' ? begin() : undefined);
      if (job) {
        job.claimed = true;
        const result = await job.result;
        if (manual !== token || job.controller.signal.aborted) return unavailable('ABORTED');
        if (source === 'github') return result;
      }
      // Only a new, explicit check of the signed feed may reserve an install offer.
      return await updater.check();
    } finally {
      if (manual === token) manual = undefined;
    }
  }

  function stopStartup() {
    consumed = true;
    if (!pending?.claimed) {
      pending?.controller.abort();
      pending = undefined;
    }
  }

  function cancel(id) {
    if (id === undefined) {
      manual = undefined;
      pending?.controller.abort();
      pending = undefined;
    }
    return updater.cancel(id);
  }

  return { source, startup, check, cancel, stopStartup };
}
