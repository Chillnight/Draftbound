import { randomUUID } from 'node:crypto';
import { publicUpdateFromEnvelope, isCanonicalPublicVersion } from './public-update-metadata.mjs';

const unavailable = code => ({ status: 'unavailable', code });
const failure = code => Object.assign(new Error(code), { code });

/**
 * A single offer belongs to one renderer document. Its signed bytes and filesystem
 * locations stay here. Rechecking invalidates even an offer of the same version.
 */
export function createPublicUpdater({
  currentVersion, config, adapter, staging, canInstall, projectIdentity, commit, launch, checkSignature,
  progress = () => {}, now = Date.now,
}) {
  if (!isCanonicalPublicVersion(currentVersion)) throw new TypeError('Invalid application version.');
  let offer;
  let operation;
  let launched = false;

  async function discard(item) {
    if (item?.attempt) await staging.discard(item.attempt, item.release).catch(() => {});
  }

  function cancel(offerId) {
    if (launched || operation?.dispatching) return false;
    if (offerId !== undefined && offerId !== offer?.id) return false;
    const previous = offer;
    offer = undefined;
    operation?.abort.abort();
    if (!operation) void discard(previous);
    return true;
  }

  function reserve() {
    operation = { abort: new AbortController(), dispatching: false };
    return operation.abort.signal;
  }

  function validate(item, signal) {
    if (signal.aborted || item !== offer) throw failure('ABORTED');
    const verified = publicUpdateFromEnvelope(item.release.envelope, config, currentVersion, now());
    if (verified.status !== 'available' || verified.latestVersion !== item.release.latestVersion) {
      throw failure('INVALID_RELEASE');
    }
    return verified;
  }

  async function eligible() {
    try { return await canInstall() === true; } catch { return false; }
  }

  async function check() {
    if (launched || operation) return unavailable(launched ? 'ALREADY_LAUNCHED' : 'BUSY');
    const previous = offer;
    offer = undefined;
    const signal = reserve();
    try {
      await discard(previous);
      if (signal.aborted) return unavailable('ABORTED');
      const result = await adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config, signal });
      if (signal.aborted) return unavailable('ABORTED');
      if (result.status === 'unavailable') return { ...unavailable(result.code), currentVersion };
      const release = publicUpdateFromEnvelope(result.envelope, config, currentVersion, now());
      const { status, latestVersion, changelog, assetSize } = release;
      if (status === 'current') return { status, currentVersion, latestVersion };
      const allowed = await eligible();
      if (signal.aborted) return unavailable('ABORTED');
      offer = { id: randomUUID(), release, allowed };
      return { status, currentVersion, latestVersion, changelog, assetSize, offerId: offer.id, canInstall: allowed };
    } catch {
      return unavailable(signal.aborted ? 'ABORTED' : 'INVALID_RELEASE');
    } finally {
      operation = undefined;
    }
  }

  function refusal(id, version, ready) {
    if (launched) return 'ALREADY_LAUNCHED';
    if (operation) return 'BUSY';
    if (!offer || offer.id !== id || offer.release.latestVersion !== version || !!offer.attempt !== ready) return 'INVALID_RELEASE';
    if (!offer.allowed) return 'TARGET_UNAVAILABLE';
  }

  async function download(id, version) {
    const code = refusal(id, version, false);
    if (code) return unavailable(code);
    const item = offer;
    const signal = reserve();
    try {
      validate(item, signal);
      if (!await eligible()) throw failure('TARGET_UNAVAILABLE');
      validate(item, signal);
      item.project = projectIdentity();
      await staging.prune().catch(() => {});
      validate(item, signal);
      item.attempt = await staging.create();
      const verified = validate(item, signal);
      await adapter.downloadUpdateImpl(verified, item.attempt.directory, {
        currentVersion, releaseConfig: config, signal,
        onProgress: details => {
          if (!signal.aborted && offer === item) progress({ ...details, offerId: id });
        },
      });
      const executable = await staging.verify(item.attempt, validate(item, signal));
      await checkSignature(executable);
      validate(item, signal);
      return { status: 'ready' };
    } catch (error) {
      offer = undefined;
      await discard(item);
      return unavailable(signal.aborted ? 'ABORTED' : error?.code === 'TARGET_UNAVAILABLE' ? error.code : 'DOWNLOAD_FAILED');
    } finally {
      operation = undefined;
    }
  }

  async function install(id, version) {
    const code = refusal(id, version, true);
    if (code) return { opened: false, code };
    const item = offer;
    const signal = reserve();
    let stage = 'BACKUP_FAILED';
    function ensureCurrent() {
      if (item.project !== projectIdentity()) throw failure('SAVE_FAILED');
      return validate(item, signal);
    }
    try {
      ensureCurrent();
      await commit(async () => {
        ensureCurrent();
        stage = 'TARGET_UNAVAILABLE';
        if (!await eligible()) throw failure(stage);
        stage = 'INVALID_RELEASE';
        const executable = await staging.verify(item.attempt, ensureCurrent());
        ensureCurrent();
        stage = 'LAUNCH_FAILED';
        operation.dispatching = true;
        await launch(executable);
        launched = true;
      }, ensureCurrent);
      if (!launched) throw failure('BACKUP_FAILED');
      return { opened: true };
    } catch (error) {
      if (launched) return { opened: true };
      const reason = ['SAVE_FAILED', 'BUSY', 'ABORTED', 'INVALID_RELEASE'].includes(error?.code) ? error.code : stage;
      return { opened: false, code: signal.aborted ? 'ABORTED' : reason };
    } finally {
      offer = undefined;
      if (!launched) await discard(item);
      operation = undefined;
    }
  }

  return { check, download, install, cancel };
}
