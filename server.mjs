import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { freemem, tmpdir, totalmem } from 'node:os';
import { applicationBudget } from './desktop/memory-governor.mjs';
import { createProjectMemory } from './desktop/project-memory.mjs';
import { isProjectCapacityError, projectCapacityError } from './storage/project-capacity.mjs';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID,randomBytes,createHash,webcrypto } from 'node:crypto';
import { readRoot } from './storage/paged-format.mjs';
import { restoreSceneDelta, sparseProject } from './public/scene-delta.mjs';
import { createProject, flattenScenes, isExternalizedProjectSchema, validateProject } from './project.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, LEGACY_PROJECT_BYTES, SINGLE_FILE_PROJECT_BYTES } from './public/project-format.mjs';
import { checkProjectPartStamps, isUnifiedProject, verifyProjectStorage } from './storage/project-modules.mjs';
import { expandPrefixGroups } from './public/scene-prefix.mjs';
import { copyBlockValue, sceneStreamType, prefixStreamType } from './public/scene-pack.mjs';
import { CREATIVE_CORKBOARD_SCHEMA, CREATIVE_CORKBOARD_LIMITS, exceedsLegacyBoardCapacity, readBoardCollection, validateBoardCollection } from './public/corkboard-creative-model.mjs';
import { checkCorkboardActivationRetry, findCorkboardRollback, prepareCorkboardActivation, recoverCorkboardActivation, validCorkboardActivationId } from './storage/corkboard-activation.mjs';
import { boardPrintHtml, boardSvg, prepareBoardOutput, validateBoardOutputOptions } from './corkboard-output.mjs';
import { exportFilenameStem } from './public/export-filename.mjs';
import { MANUSCRIPT_PROFILE, manuscriptDimensions, manuscriptFilename } from './public/manuscript-layout.mjs';
import { storageRuntime, acquireProjectLock, closeStandaloneStorageRuntime } from './storage/runtime.mjs';
import { WRITER_LOCK_FILE } from './storage/ownership.mjs';
import { assertProjectWriter, checkedPredecessor, checkUnchanged, diskConflict, guardedPublish, projectRevision } from './storage/project-revision.mjs';
import { renameWithRetry, writeFileAtomic } from './storage/storage-error.mjs';
import { writeDurable, writeProjectSafetyCopies, pendingEmbeddedIndex } from './storage/project-save.mjs';
import { preserveSchemaCheckpoint } from './storage/schema-checkpoint.mjs';
import { MANUSCRIPT_IMAGE_SCHEMA } from './public/manuscript-image-model.mjs';
import { readProjectFile, serializeProjectBackup, serializeProjectFile, serializeProjectRevision } from './storage/project-file.mjs';
import { createBackupScheduler } from './storage/backup-scheduler.mjs';
import { measuringResult } from './storage/storage-measure.mjs';
import { SeriesLibrary, assertNoSymlinkComponents } from './series.mjs';
import { backendJobIdPattern, backendJobs } from './backend-jobs.mjs';
import { createBrowserLanguageHost } from './desktop/browser-language-host.mjs';
import { normalizeLanguageSettings } from './language-project.mjs';
import { STYLE_PIECE_MAX_UNITS, normalizeStyleSession } from './language-engine/style-session.mjs';
import { CONTEXT_REQUEST_LIMITS, validateContextRequest } from './language-engine/context/request.mjs'; // W7 Paket G (PG-3, G-4)
import { istQuellidentitaet } from './language-engine/context/contract.mjs'; // W7 Paket G (PG-3, G-4)

const root = path.dirname(fileURLToPath(import.meta.url));
let dataDir = process.env.WRITING_DATA_DIR || path.join(root, 'data');
let port = Number(process.env.WRITING_PORT || 43127);
let projectFile = path.join(dataDir, 'project.json');
await fs.mkdir(dataDir, { recursive: true });
let state;
let sessionId=randomUUID();
let seriesRoot = process.env.DRAFTBOUND_PROJECT_ROOT;
let browserLanguageHost;
export function setSeriesRoot(value) { seriesRoot = value || undefined; }
// W7-BackupRecovery (M2 P-9): crash-recovery root. The desktop main process sets it after checkRecoveryRoot (R-10);
// WRITING_RECOVERY_DIR is a developer/test switch. Without a root the journal routes answer 503 and nothing else changes.
let recoveryRoot = typeof process.env.WRITING_RECOVERY_DIR === 'string' && path.isAbsolute(process.env.WRITING_RECOVERY_DIR) ? process.env.WRITING_RECOVERY_DIR : null;
export function setRecoveryRoot(value) {
  const next = typeof value === 'string' && path.isAbsolute(value) ? value : null;
  if (next !== recoveryRoot) activeRecoverySessionKey = null;
  recoveryRoot = next;
}
// W7-BackupRecovery (M3 P-9): backup locations. The desktop main process sets them (library -> <library>/.draftbound-backups,
// session -> <configDir>/Backups, DATENVERTRAG §5.1); the standalone server only with WRITING_BACKUP_DIR. Without locations no
// engine backups run (the legacy JSON backups below stay unchanged).
let backupConfig = process.env.WRITING_BACKUP_DIR && path.isAbsolute(process.env.WRITING_BACKUP_DIR)
  ? { resolvePrimary: () => process.env.WRITING_BACKUP_DIR, secondaryRoot: null, statusFile: path.join(process.env.WRITING_BACKUP_DIR, 'storage-status.json'), app: null, profile: () => ({ included: false, bytes: null, profileHash: null }) }
  : null;
let backupConfigVersion = 0;
export function setBackupLocations(config) { backupConfig = config && typeof config.resolvePrimary === 'function' ? config : null; backupConfigVersion += 1; }
function pathIdentity(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return null;
  const normalized = path.resolve(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
function isBytes(value) { return value instanceof ArrayBuffer || ArrayBuffer.isView(value); }
async function sha256Async(bytes) {
  return Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
}
function backupTargets(config, directory) {
  return {
    primaryRoot: config.resolvePrimary(directory),
    secondaryRoot: config.secondaryRoot ?? null,
    statusFile: config.statusFile,
  };
}
async function closeCaptureIdentity(captured, profile, targets) {
  let complete = true;
  const projectDirectory = pathIdentity(captured.projectDirectory);
  if (!projectDirectory || typeof captured.projectId !== 'string' || !Number.isSafeInteger(captured.projectRevision) || captured.projectRevision < 0) complete = false;

  const snapshot = captured.snapshots;
  let snapshots = null;
  if (!snapshot || typeof snapshot.storeId !== 'string' || !snapshot.storeId
    || !Number.isSafeInteger(snapshot.generation) || snapshot.generation < 0
    || !Number.isSafeInteger(snapshot.entryCount) || snapshot.entryCount < 0
    || typeof snapshot.leaseId !== 'string'
    || !snapshot.indexBlob || !Number.isSafeInteger(snapshot.indexBlob.size) || snapshot.indexBlob.size < 0
    || typeof snapshot.indexBlob.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(snapshot.indexBlob.sha256)) {
    complete = false;
  } else {
    snapshots = {
      storeId: snapshot.storeId,
      generation: snapshot.generation,
      entryCount: snapshot.entryCount,
      indexSize: snapshot.indexBlob.size,
      indexHash: snapshot.indexBlob.sha256,
    };
  }

  let series = null;
  if (captured.series !== null) {
    if (!captured.series || typeof captured.series.seriesId !== 'string'
      || !Number.isSafeInteger(captured.series.version) || captured.series.version < 0
      || !isBytes(captured.series.bytes)) {
      complete = false;
    } else {
      series = {
        seriesId: captured.series.seriesId,
        version: captured.series.version,
        contentHash: await sha256Async(captured.series.bytes),
      };
    }
  }

  let profileIdentity = null;
  if (!profile || typeof profile.included !== 'boolean') {
    complete = false;
  } else if (!profile.included) {
    profileIdentity = { included: false, contentHash: null };
  } else if (!isBytes(profile.bytes)) {
    complete = false;
  } else {
    const contentHash = await sha256Async(profile.bytes);
    if (profile.profileHash !== null && profile.profileHash !== undefined && profile.profileHash !== contentHash) complete = false;
    profileIdentity = { included: true, contentHash };
  }

  const targetIdentity = {
    primary: pathIdentity(targets.primaryRoot),
    secondary: targets.secondaryRoot === null ? null : pathIdentity(targets.secondaryRoot),
    status: pathIdentity(targets.statusFile),
  };
  if (!targetIdentity.primary || !targetIdentity.status || (targets.secondaryRoot !== null && !targetIdentity.secondary)) complete = false;

  if (!complete) return null;
  return {
    projectId: captured.projectId,
    projectDirectory,
    projectRevision: captured.projectRevision,
    snapshots,
    series,
    profile: profileIdentity,
    targets: targetIdentity,
  };
}
function sameCloseCapture(left, right) { return Boolean(left && right && JSON.stringify(left) === JSON.stringify(right)); }
function closeCaptureKey(projectId, directory) {
  const projectDirectory = pathIdentity(directory);
  return typeof projectId === 'string' && projectDirectory ? JSON.stringify([projectId, projectDirectory]) : null;
}
async function captureProfile(config) {
  return typeof config.profile === 'function'
    ? config.profile()
    : { included: false, bytes: null, profileHash: null };
}
async function releaseCapturedSnapshot(runtime, captured) {
  const leaseId = captured?.snapshots?.leaseId;
  if (typeof leaseId !== 'string') return;
  captured.snapshots.leaseId = null;
  await runtime.jobs.run('snapshot.releaseCapture', { leaseId }, { lane: 'bulk' }).catch(() => {});
}
async function seriesCapture() {
  const seriesId = state.project.series?.id;
  if (!seriesId) return null;
  if (!seriesRoot) return { seriesId, version: 0, bytes: null };
  try {
    const filename = path.join(seriesRoot, '.draftbound-series', seriesId, 'series.json');
    await assertNoSymlinkComponents(filename, { allowMissing: false });
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('Invalid series file.');
    const bytes = await fs.readFile(filename);
    const parsed = JSON.parse(bytes.toString('utf8'));
    return { seriesId, version: Number.isSafeInteger(parsed?.version) ? parsed.version : 0, bytes };
  } catch { return { seriesId, version: 0, bytes: null }; }
}
/**
 * W7-BackupRecovery (DATENVERTRAG §5.3, §5.8, PLAN D7): one engine backup. The capture is taken inside the save queue (project
 * bytes = state.version, snapshot store generation with read contract, series file); compression, copy and checks run
 * afterwards in the storage worker. Result as BackupEngine.run (status published|unchanged|incomplete|failed|disabled).
 */
async function snapshotAreaIsAbsentOrEmpty(directory) {
  const snapshotsDirectory = path.join(directory, 'snapshots');
  let info;
  try {
    info = await fs.lstat(snapshotsDirectory);
  } catch (error) {
    if (error?.code === 'ENOENT') return true;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return false;
  return (await fs.readdir(snapshotsDirectory)).length === 0;
}
// W7-BackupRecovery (PLAN D7): the capture is queued synchronously, so it always belongs to the project that is open now
// (before a queued switch). `check(state)` may refuse inside the queue (archive: revision must match).
function queueCapture(check = null, { requireSnapshots = false, inspect = null, deferProjectRead = false } = {}) {
  const op = queue.then(() => captureCurrentProject(check, { requireSnapshots, inspect, deferProjectRead, standalone: true }));
  queue = op.catch(() => {});
  return op;
}

async function captureCurrentProject(check, { requireSnapshots = false, inspect = null, deferProjectRead = false, standalone = false } = {}) {
    if (check) check();
    const revision = revisions.get(state);
    const filename = projectFile;
    const bytesForCapture = async () => {
      // Check independently scheduled captures. A checkpoint inside an admitted save shares its allowance.
      if (standalone) projectMemory.check(revision.logicalBytes ?? revision.bytes, 'backup');
      const disk = await checkedPredecessor(filename, revision, writerLock);
      const logical = revision.modular ? await verifyProjectStorage(path.dirname(filename), disk.text) : disk.text;
      if (revision !== revisions.get(state) || filename !== projectFile) throw diskConflict();
      await checkUnchanged(filename, revision, writerLock, disk.stamp);
      return Buffer.from(logical, 'utf8');
    };
    const projectBytes = deferProjectRead ? null : await bytesForCapture();
    let snapshots = null;
    try {
      snapshots = await snapshotJob('snapshot.capture', {}, { lane: 'bulk' });
      if (snapshots?.storeId === null) {
        // A brand-new project can have no snapshot directory until its first editor GET. Bootstrap only a truly absent or
        // empty area under this queue and the process writer lock; partial layouts and orphan objects remain incomplete.
        const storeKey = closeCaptureKey(state.project.id, dataDir);
        if ((storeKey && knownSnapshotStores.has(storeKey)) || !await snapshotAreaIsAbsentOrEmpty(dataDir)) {
          throw Object.assign(new Error('The snapshot area contains data or a previously observed store without its marker.'), { code: 'E_STORAGE_CORRUPT' });
        }
        await snapshotJob('snapshot.ensure');
        snapshots = await snapshotJob('snapshot.capture', {}, { lane: 'bulk' });
        if (snapshots?.storeId === null) {
          throw Object.assign(new Error('The new snapshot store could not be captured.'), { code: 'E_STORAGE_CORRUPT' });
        }
      }
    } catch (error) {
      // Archives must not claim completeness after silently dropping the snapshot area.
      if (requireSnapshots) throw error;
      snapshots = null; // Backups explicitly represent unavailable snapshots as incomplete.
    }
    const captured = { projectId: state.project.id, projectTitle: state.project.title, projectRevision: state.version, projectDirectory: dataDir, projectBytes, snapshots, series: await seriesCapture() };
    try {
      if (inspect) captured.inspection = await inspect(captured);
      if (deferProjectRead && !captured.inspection?.skip) captured.projectBytes = await bytesForCapture();
      if (revision.modular) captured.physicalSha256 = revision.physicalSha256;
    } catch (error) {
      await releaseCapturedSnapshot(await storageRuntime(), captured);
      throw error;
    }
    return captured;
}
// W7-BackupRecovery (P-16, PM E25): projects with at least one complete engine state published; their 15-minute JSON backups stop.
const engineCoveredProjects = new Set();
// W7-BackupRecovery (M7, E1 close): the newest capture per project location that a complete engine state of this process holds.
const engineBackedCapture = new Map();
async function refreshEngineCoverage() {
  const config = backupConfig, projectId = state?.project?.id, directory = dataDir;
  if (!config || !projectId || engineCoveredProjects.has(projectId)) return;
  try {
    const runtime = await storageRuntime();
    const states = await runtime.jobs.run('backup.list', { primaryRoot: config.resolvePrimary(directory), secondaryRoot: config.secondaryRoot ?? null, statusFile: config.statusFile, owner: runtime.owner, projectId, location: 'primary' }, { lane: 'bulk' });
    if (states.some(entry => entry.valid && entry.completeness === 'complete')) engineCoveredProjects.add(projectId);
  } catch { /* coverage stays unknown: the JSON backups continue */ }
}
// W7-BackupRecovery (M5, C1 §5): while a location change of the backup areas runs, new backup runs are held (status 'disabled',
// reason 'held'); holdBackups() waits for the runs already started and returns the release function.
// W7-BackupRecovery (M5, R-73): storage events for the measurement scheduler of the main process (events only, never per keystroke).
let storageEventListener = null;
export function setStorageEventListener(fn) { storageEventListener = typeof fn === 'function' ? fn : null; }
function storageEvent(area, reason) { try { storageEventListener?.(area, reason); } catch { /* the measurement is optional */ } }
// W7-BackupRecovery (M7, B-M56-1; SCHNITTSTELLEN §12): GET /api/storage/overview for the browser path. Same measurement as the
// desktop overview (storage.measure in the bulk lane), at most every 30 s, started by the request; while it runs the answer is
// 'measuring' with jobId. Locations: the open project, its snapshots, the backup locations (if configured) and the recovery root.
const OVERVIEW_MIN_INTERVAL_MS = 30_000;
let overviewCache = null, overviewJobId = null, overviewStartedAt = 0, overviewError = null;
function overviewAreas() {
  const config = backupConfig;
  return {
    project: dataDir, snapshots: path.join(dataDir, 'snapshots'),
    primary: config ? config.resolvePrimary(dataDir) ?? null : null, secondary: config?.secondaryRoot ?? null, recovery: recoveryRoot,
  };
}
async function storageOverview() {
  if (overviewJobId) return measuringResult({ previous: overviewCache, jobId: overviewJobId });
  const due = Date.now() - overviewStartedAt >= OVERVIEW_MIN_INTERVAL_MS;
  if (!due && overviewCache) return overviewCache;
  if (!due && overviewError) throw overviewError;
  overviewStartedAt = Date.now();
  const runtime = await storageRuntime();
  const promise = runtime.jobs.run('storage.measure', { areas: overviewAreas(), previous: overviewCache }, { lane: 'bulk' });
  overviewJobId = promise.jobId;
  promise.then(result => { overviewCache = result; overviewError = null; }, error => { overviewError = error; })
    .finally(() => { overviewJobId = null; });
  return measuringResult({ previous: overviewCache, jobId: overviewJobId });
}
let backupHolds = 0;
const backupsRunning = new Set();
export async function holdBackups() {
  backupHolds += 1;
  await Promise.allSettled([...backupsRunning]);
  let released = false;
  return () => { if (!released) { released = true; backupHolds -= 1; } };
}
async function beginBackup(reason, options = {}) {
  if (backupHolds > 0) return { status: 'disabled', reason: 'held' };
  const run = runBackupNow(reason, options);
  backupsRunning.add(run);
  try { return await run; } finally { backupsRunning.delete(run); }
}
export async function runBackup(reason = 'interval') { return beginBackup(reason); }
/**
 * W7-BackupRecovery (M7, E1 „Schließen“): the backup when the app closes. It runs when the open project has saved changes that no
 * complete engine state of this process covers yet. A close skip requires an unchanged complete capture of every backed-up area.
 */
export async function backupOnClose() {
  if (!backupConfig) return { status: 'disabled' };
  return beginBackup('close', { skipIfUnchanged: true });
}
async function runBackupNow(reason, { skipIfUnchanged = false } = {}) {
  const config = backupConfig;
  if (!config) return { status: 'disabled' };
  const configVersion = backupConfigVersion;
  // Enqueue the capture synchronously, before a competing switch or save.
  let targets;
  let profile;
  const captured = await queueCapture(null, {
    deferProjectRead: true,
    inspect: async current => {
      // The configuration reference and its generation belong to this close/run, even if settings change while capture waits.
      profile = await captureProfile(config);
      targets = backupTargets(config, current.projectDirectory);
      const identity = await closeCaptureIdentity(current, profile, targets);
      const captureKey = closeCaptureKey(current.projectId, current.projectDirectory);
      return {
        identity,
        skip: skipIfUnchanged && backupConfig === config && backupConfigVersion === configVersion
          && captureKey !== null && sameCloseCapture(engineBackedCapture.get(captureKey), identity),
        captureKey,
      };
    },
  });
  const runtime = await storageRuntime();
  try {
    if (captured.inspection?.skip) return { status: 'unchanged', skipped: true, completeness: 'complete' };
    const projectBytes = captured.projectBytes.buffer.slice(captured.projectBytes.byteOffset, captured.projectBytes.byteOffset + captured.projectBytes.byteLength);
    const series = captured.series === null ? null : { seriesId: captured.series.seriesId, version: captured.series.version, bytes: captured.series.bytes };
    return await runtime.jobs.run('backup.run', {
      primaryRoot: targets.primaryRoot, secondaryRoot: targets.secondaryRoot, statusFile: targets.statusFile, owner: runtime.owner,
      ...(config.app ? { app: config.app } : {}),
      projectId: captured.projectId, projectTitle: captured.projectTitle, reason,
      capture: {
        projectId: captured.projectId, projectRevision: captured.projectRevision, projectBytes, projectDirectory: captured.projectDirectory,
        snapshots: captured.snapshots && captured.snapshots.storeId ? { storeId: captured.snapshots.storeId, generation: captured.snapshots.generation, indexBlob: captured.snapshots.indexBlob, entryCount: captured.snapshots.entryCount } : null,
        series, profile,
      },
    }, { lane: 'bulk', transfer: [projectBytes] }).then(result => {
      if ((result.status === 'published' || result.status === 'unchanged') && result.completeness === 'complete') {
        engineCoveredProjects.add(captured.projectId);
        const captureKey = captured.inspection?.captureKey;
        if (captureKey && captured.inspection?.identity) engineBackedCapture.set(captureKey, captured.inspection.identity);
        else if (captureKey) engineBackedCapture.delete(captureKey);
      }
      if (result.status === 'published' || result.status === 'incomplete') { storageEvent('primary', 'backup-published'); if (targets.secondaryRoot) storageEvent('secondary', 'secondary-published'); }
      // Tie a replacement to the physical root protected by this exact capture,
      // including when the engine reuses an equivalent portable backup.
      if (reason === 'before-restore' && result.completeness === 'complete' &&
          (result.status === 'published' || result.status === 'unchanged')) {
        return { ...result, safetyProjectSha256: captured.physicalSha256 ??
          createHash('sha256').update(captured.projectBytes).digest('hex') };
      }
      return result;
    });
  } finally {
    await releaseCapturedSnapshot(runtime, captured);
  }
}
/**
 * W7-BackupRecovery (R-80): complete .draftbound archive v2 of the open project at `outputFile` (profile optional). The
 * revision must still be `version`; the capture happens in the save queue, packing in the storage worker.
 */
export async function exportArchiveV2(outputFile, { version, sessionId: expectedSession, includeProfile = true, signal, onProgress } = {}) {
  const captured = await queueCapture(() => {
    if (version !== state.version || (expectedSession !== undefined && expectedSession !== sessionId)) throw Object.assign(new Error('Das Projekt wurde geändert. Speichere es erneut.'), { code: 'E_STORAGE_CONFLICT' });
  }, { requireSnapshots: true });
  return exportCapturedArchive(captured, outputFile, { includeProfile, signal, onProgress });
}

async function exportCapturedArchive(captured, outputFile, { includeProfile, signal, onProgress }) {
  const runtime = await storageRuntime();
  try {
    const projectBytes = captured.projectBytes.buffer.slice(captured.projectBytes.byteOffset, captured.projectBytes.byteOffset + captured.projectBytes.byteLength);
    const profile = backupConfig && includeProfile ? await captureProfile(backupConfig) : { included: false, bytes: null, profileHash: null };
    return await runtime.jobs.run('archive.exportProject', {
      capture: {
        projectDirectory: captured.projectDirectory, projectRevision: captured.projectRevision, projectBytes,
        snapshots: captured.snapshots && captured.snapshots.storeId ? { storeId: captured.snapshots.storeId, generation: captured.snapshots.generation } : null,
        series: captured.series && captured.series.bytes ? { seriesId: captured.series.seriesId, version: captured.series.version, bytes: captured.series.bytes } : null,
        profile,
      },
      outputFile, includeProfile: includeProfile !== false, owner: runtime.owner,
    }, { lane: 'bulk', transfer: [projectBytes], signal, onProgress });
  } finally {
    await releaseCapturedSnapshot(runtime, captured);
  }
}
// W7-BackupRecovery (E1): after a save, a backup follows within 15 minutes (at least 60 s apart); failures never block saving.
const backupScheduler = createBackupScheduler({ runBackup: reason => runBackup(reason).catch(() => ({ status: 'failed' })) });
let activeRecoverySessionKey = null; // W7-BackupRecovery: the editor's own journal session, never listed as pending
let pendingReopen = null;
let recoverySessionQueue = Promise.resolve();
const STORAGE_STATUS = { E_STORAGE_INVALID_INPUT: 400, E_STORAGE_NOT_FOUND: 404, E_STORAGE_CONFLICT: 409, E_STORAGE_LIMIT: 413, E_STORAGE_BUSY: 503, E_STORAGE_UNAVAILABLE: 503 };
function storageFailure(res, error) {
  if (error?.detail?.reason === 'memory-pressure')
    return json(res, 503, { error: error.message, code: error.code, reason: 'memory-pressure' });
  if (error?.code === 'E_STORAGE_CONFLICT' && error.detail?.reason === 'disk-changed')
    return json(res, 409, { error: error.message, code: error.code, reason: 'disk-changed' });
  const code = typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code) ? error.code : null;
  if (!code) return json(res, Number.isInteger(error?.statusCode) ? error.statusCode : 400, { error: error?.message ?? 'Fehler', code: 'E_STORAGE_INVALID_INPUT' });
  return json(res, STORAGE_STATUS[code] ?? 500, { error: error.message, code });
}
function bindingConflict(res) { return json(res, 409, { error: 'Das Projekt wurde gewechselt. Lade den aktuellen Stand.', code: 'E_STORAGE_CONFLICT' }); }
const knownSnapshotStores = new Map();
async function snapshotJob(operation, fields = {}, options = {}) {
  const runtime = await storageRuntime();
  const projectId = state.project.id, directory = dataDir;
  const result = await runtime.jobs.run(operation, { projectDirectory: directory, projectId, owner: runtime.owner, ...fields }, { lane: 'interactive', laneKey: 'snapshots:' + projectId, ...options });
  if (typeof result?.storeId === 'string' && result.storeId) {
    const key = closeCaptureKey(projectId, directory);
    if (key) knownSnapshotStores.set(key, result.storeId);
  }
  return result;
}
async function recoveryJob(operation, fields, options = {}) {
  const runtime = await storageRuntime();
  return runtime.jobs.run(operation, { root: recoveryRoot, owner: runtime.owner, ...fields }, { lane: 'interactive', ...options });
}
// A small delta can commit before the idle journal append. Keep at most one
// receipt on that exact published state. Never delay a save waiting for a future
// append, and never write a saved record ahead of the durable units it covers.
const pendingReceipts = new WeakMap();
function markCommittedGeneration(receipt) {
  const {published, fields} = receipt;
  receipt.attempt = recoveryJob('recovery.markSaved', fields, {
    laneKey: 'recovery:' + fields.projectId + ':' + fields.sessionKey,
  }).then(marked => {
    pendingReceipts.delete(published);
    return {recoverySaved:marked.open === false};
  }, error => {
    if (pendingReceipts.get(published) === receipt && error.code === 'E_STORAGE_CONFLICT' &&
        error.detail?.reason === 'generation-not-journaled') {
      return {recoverySaved:false, recoveryPending:true};
    }
    pendingReceipts.delete(published);
    return {recoverySaved:false, recoveryCode:typeof error?.code === 'string' ? error.code : 'E_STORAGE_UNAVAILABLE'};
  });
  return receipt.attempt;
}

async function finishDeferredReceipt(header) {
  const receipt = pendingReceipts.get(state);
  if (!receipt || header.sessionId !== receipt.sessionId || header.sessionKey !== receipt.fields.sessionKey ||
      header.projectId !== receipt.fields.projectId) return;
  await receipt.attempt;
  if (pendingReceipts.get(state) === receipt && receipt.sessionId === sessionId &&
      receipt.fields.sessionKey === activeRecoverySessionKey && receipt.fields.root === recoveryRoot) {
    await markCommittedGeneration(receipt);
  }
}

// Header line (JSON, LF) followed by the raw bytes of one journal record or blob (SCHNITTSTELLEN §12).
function splitRecoveryHeader(bytes) {
  const end = bytes.indexOf(10);
  if (end < 2 || end > 4096) throw Object.assign(new Error('Die Kopfzeile fehlt.'), { code: 'E_STORAGE_INVALID_INPUT' });
  let header;
  try { header = JSON.parse(bytes.subarray(0, end).toString('utf8')); } catch { throw Object.assign(new Error('Die Kopfzeile ist ungültig.'), { code: 'E_STORAGE_INVALID_INPUT' }); }
  // Only the outgoing journal can still finish protecting local edits if the
  // renderer lost the reopen reply. Never accept a stale project save.
  const outgoingJournal = pendingReopen?.current === sessionId && pendingReopen.previous === header?.sessionId &&
    pendingReopen.journal === header?.sessionKey && pendingReopen.revision === revisions.get(state);
  if (!header || typeof header !== 'object' || (header.sessionId !== sessionId && !outgoingJournal) || header.projectId !== state.project.id || typeof header.sessionKey !== 'string') {
    throw Object.assign(new Error('Das Projekt wurde gewechselt. Lade den aktuellen Stand.'), { code: 'E_STORAGE_CONFLICT' });
  }
  const body = bytes.subarray(end + 1);
  return { header, body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
}
// Fully saved sessions of the open project are removed when a new session starts (DATENVERTRAG §6.7, R-16); best effort.
async function cleanupSavedRecoverySessions(currentKey, root, projectId, file) {
  const sessions = await recoveryJob('recovery.discover', {
    root, projectFiles: { [projectId]: file }, cleanup:{projectId, currentKey},
  }, { lane: 'bulk' });
  for (const entry of sessions) {
    if (entry.projectId !== projectId || entry.sessionKey === currentKey || entry.integrity !== 'ok') continue;
    const tracks = entry.tracks;
    if (tracks.project !== 'saved' || tracks.form !== 'none' || tracks.series.some(item => item.state !== 'saved')) continue;
    await recoveryJob('recovery.discard', { root, projectId, sessionKey: entry.sessionKey, uptoSeq: entry.lastSeq }, { lane: 'bulk' }).catch(() => {});
  }
}
const extendedStates = new WeakSet();
const revisions = new WeakMap();
const desktopStorage = process.type === 'browser' && Boolean(process.versions.electron);
const { projectMemory: desktopMemory } = await storageRuntime();
const projectMemory = desktopMemory ?? createProjectMemory({
  sample: () => applicationBudget({ total: totalmem(), free: freemem(), used: process.memoryUsage.rss() }),
});
const pendingTransfers = new WeakSet();
const openings = new WeakMap();
function verifiedOpening(owner) {
  const entry = openings.get(owner);
  if (entry && entry.revision === revisions.get(owner) && entry.opening.skeleton.version === owner.version &&
      entry.opening.skeleton.project.id === owner.project.id) return entry.opening;
}

// Worker jobs share the immutable canonical bytes when the verified opening
// already has them. Never serialize the entire expanded array on the UI thread.
function workerOpening(owner) {
  const opening = verifiedOpening(owner);
  if (!opening?.encodedBodies && !opening?.prefixBytes) return opening;
  return { ...opening, scenePack:{ ...opening.scenePack, bodies:undefined } };
}

function expandEditorProject(project, { bodies, scenes, blockCounts }) {
  let position = 0;
  for (const chapter of project.chapters) {
    for (const scene of chapter.scenes) {
      for (const index of scenes[position]) {
        for (const block of bodies[index]) scene.blocks.push(copyBlockValue(block));
      }
      if (scene.blocks.length !== blockCounts[position++]) throw diskConflict();
    }
  }
  if (position !== scenes.length) throw diskConflict();
}
function describeStorage(physicalText, logicalBytes, modular) {
  const revision = projectRevision(physicalText);
  return { ...revision, modular, unified: modular && isUnifiedProject(physicalText), logicalBytes: logicalBytes ?? revision.bytes,
    ...(modular ? { physicalSha256: createHash('sha256').update(physicalText).digest('hex') } : {}) };
}
function storageInfo(owner) {
  const revision = revisions.get(owner);
  return { projectBytes: revision.logicalBytes ?? revision.bytes, storageMode: revision.modular ? 'modular' : 'single',
    ...(revision.containerized && {containerized:true}) };
}
// Only after validateProject has replaced chapter.blocks with its derived
// projection. Remove it before structured clone duplicates every text run.
function sceneProjection(project) {
  if (!(project.schemaVersion >= 3)) return project;
  return { ...project, chapters: project.chapters.map(({ blocks: _mirror, ...chapter }) => chapter) };
}
async function prepareSuccessor(next, useModules, unified = false) {
  if (useModules) {
    const envelope = { ...next, project: sceneProjection(next.project) };
    const staged = await backendJobs.run('project-stage-modules', { directory: dataDir, envelope, formatVersion: unified ? 2 : 1 });
    return { ...staged, extended: true };
  }
  const { text, extended } = await serializeProjectRevision(next);
  return { physicalText: text, logicalBytes: Buffer.byteLength(text), extended, modular: false };
}
async function readProjectState(filename, expectedRevision, lock = writerLock, expectedId) {
  await assertProjectWriter(lock);
  const directory = path.dirname(filename);
  let deferredRoot, opening;
  const present = await fs.lstat(filename).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; });
  if (present) {
    const runtime = await storageRuntime();
    const check = await runtime.jobs.run('conversion.inspectLocked', { directory, enforceFullProject:desktopStorage, libraryRoot:seriesRoot || path.dirname(directory), recoveryRoot,
      editorPreflight:desktopStorage && Boolean(state) && expectedId === undefined,
      ...(projectMemory && { maxProjectBytes: projectMemory.limit('open') }),
      backupRoot:backupConfig?.resolvePrimary(directory), owner:runtime.owner }, {lane:'bulk'});
    if (check.kind !== 'ready') {
      if (projectMemory && check.reason === 'memory-pressure') throw projectMemory.refusal();
      const code = check.kind === 'future' ? 'E_STORAGE_UNSUPPORTED_VERSION' : check.code || 'E_STORAGE_CONFLICT';
      throw Object.assign(new Error('Das Projekt benötigt eine Formatprüfung. Öffne es in der Draftbound-Projektbibliothek.'), {code, detail:{reason:check.kind}});
    }
    if (check.editorPreflight) {
      if (!check.projectSha256) throw diskConflict();
      deferredRoot = check.projectSha256;
    }
  } else {
    const {assertNoPendingConversion}=await import('./storage/conversion-transaction.mjs');
    await assertNoPendingConversion(directory);
    const names = await fs.readdir(directory);
    let authoredOrigin=false;
    if(names.includes('session-origin.json')){
      const {parseSessionOrigin}=await import('./storage/session3.mjs');
      authoredOrigin=parseSessionOrigin(await fs.readFile(path.join(directory,'session-origin.json')))?.sourceSha256!==null;
    }
    if (authoredOrigin || names.some(name => name !== WRITER_LOCK_FILE && name !== 'session-origin.json')) {
      throw Object.assign(new Error('Die Projektdatei fehlt in einem bereits belegten Ordner.'),{code:'E_STORAGE_INCOMPLETE'});
    }
  }
  if (!deferredRoot) await recoverCorkboardActivation(filename);
  const physicalText = await readRoot(directory);
  if (deferredRoot && (!physicalText || createHash('sha256').update(physicalText).digest('hex') !== deferredRoot)) throw diskConflict();
  let file, loaded, sceneNative;
  if (physicalText && isUnifiedProject(physicalText)) {
    const { logicalBytes } = JSON.parse(physicalText);
    projectMemory.check(logicalBytes, 'load');
    const opened = await backendJobs.run('project-open-unified', {
      directory, physicalText, maxProjectBytes: projectMemory.limit('load'), pack:true, compact:true, streamGroups:true,
    });
    file = { logicalBytes, modular: true, physicalText, identity: physicalText };
    loaded = opened.envelope;
    sceneNative = opened.sceneNative;
    if (opened.opening) {
      opening = { physicalText, ...opened.opening };
      if (opening.prefixBytes && !opening.scenePack.bodies) {
        const groups = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(opening.prefixBytes));
        opening.scenePack.bodies = expandPrefixGroups(groups, logicalBytes);
      }
      expandEditorProject(loaded.project, opening.scenePack);
    }
    for (const chapter of loaded.project.chapters) {
      if (chapter.blocks === undefined) chapter.blocks = flattenScenes(chapter.scenes);
    }
    if (state) desktopMemory?.checkLayout?.(loaded.project, opening?.scenePack,
      opening?.prefixBytes && !opening.prefixBytes.includes(0x5c));
    if (opening) await checkProjectPartStamps(opening.stamps);
    if (await readRoot(directory) !== physicalText) throw diskConflict();
    await assertProjectWriter(lock);
  } else {
    file = await readProjectFile(filename, undefined, { maxProjectBytes: projectMemory.limit('load'),
      admitBytes: bytes => projectMemory.check(bytes, 'load') });
    projectMemory.check(file.logicalBytes, 'load');
    loaded = await backendJobs.run('json-parse', { text: file.text });
    if (!Number.isSafeInteger(loaded.version) || loaded.version < 0) throw new Error('Ungültiger Speicherstand');
    if (loaded.project?.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION)
      throw Object.assign(new Error('Öffne das Projekt zur bestätigten Konvertierung in Draftbound.'),{code:'E_STORAGE_CONFLICT'});
    sceneNative = Array.isArray(loaded.project?.chapters) &&
      loaded.project.chapters.some(chapter => Array.isArray(chapter?.scenes) && chapter.blocks === undefined);
    loaded.project = await backendJobs.run('project-migrate-validate', { project: loaded.project });
  }
  if (expectedRevision && (!file.identity || createHash('sha256').update(file.identity).digest('hex') !== expectedRevision))
    throw Object.assign(new Error('The selected book revision has changed.'), {code:'E_SEARCH_REVISION'});
  if (expectedId !== undefined && loaded.project.id !== expectedId) throw diskConflict();
  // Decide before releasing the previous writer. The first GET must finish the handoff even if pressure rises.
  projectMemory?.check(file.logicalBytes, 'transfer');
  pendingTransfers.add(loaded);
  if (file.compacted) await writeFileAtomic(filename, Buffer.from(file.text, 'utf8'), {
    fsOps: { rename: guardedPublish(filename, { algorithm: 'sha256', digest: file.identity }, lock, projectRevision(file.text)) },
  });
  revisions.set(loaded, describeStorage(file.compacted ? file.text : file.physicalText, file.logicalBytes, file.modular));
  if (opening?.containerized) revisions.get(loaded).containerized = true;
  if (opening) openings.set(loaded, { revision:revisions.get(loaded), opening });
  if (sceneNative || file.logicalBytes > LEGACY_PROJECT_BYTES || exceedsLegacyBoardCapacity(loaded.project.workspace?.corkboard))
    extendedStates.add(loaded);
  return loaded;
}
// W7-BackupRecovery (M2, DATENVERTRAG §5.8): the writer lock of the open project folder, held while it is open.
let writerLock = null;
const samePath = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
function lockFailure(error) {
  if (error?.code === 'E_STORAGE_BUSY') return Object.assign(new Error('Das Projekt ist in einer anderen Draftbound-Sitzung geöffnet.'), { code: error.code, detail: error.detail });
  return Object.assign(new Error(`Die Projekt-Schreibsperre konnte nicht gesetzt werden (${error?.code ?? 'E_STORAGE_UNAVAILABLE'}).`), { code: error?.code });
}
async function currentSeries() { return state.project.series?.id && seriesRoot ? new SeriesLibrary(seriesRoot).get(state.project.series.id) : undefined; }
try {
  writerLock = await acquireProjectLock(dataDir);
} catch (error) {
  const failure = lockFailure(error);
  console.error(failure.message);
  throw failure;
}
try {
  state = await readProjectState(projectFile);
} catch (error) {
  if (typeof error.code === 'string' && error.code.startsWith('E_STORAGE_')) {
    await writerLock?.release();
    console.error(`Der gespeicherte Roman konnte nicht auf das neue Speicherformat umgestellt werden (${error.code}). Die Datei bleibt erhalten.`);
    throw new Error(`Öffne den gespeicherten Roman zur Formatprüfung in der Draftbound-Projektbibliothek (${error.code}).`, {cause:error});
  }
  if (error.code !== 'ENOENT') {
    console.error('Der gespeicherte Roman konnte nicht gelesen werden. Die Datei bleibt erhalten. Bitte project.previous.json oder eine Sicherung wiederherstellen.');
    throw new Error('Der gespeicherte Roman ist beschädigt. Bitte eine Sicherung wiederherstellen; die Originaldatei wurde nicht verändert.');
  }
  state = { version: 0, project: createProject() };
  if (desktopStorage) {
    const staged = await prepareSuccessor(state, true, true);
    await writeFileAtomic(projectFile, Buffer.from(staged.physicalText), {exclusive: true});
    revisions.set(state, describeStorage(staged.physicalText, staged.logicalBytes, true));
  } else {
    const text = await serializeProjectFile(state);
    await fs.writeFile(projectFile, text, { flag: 'wx' });
    revisions.set(state, projectRevision(text));
  }
}
let queue = Promise.resolve();
let lastSnapshot = 0;
// Windows can deny replacement for several seconds while another process reads the manuscript.
// Retry promptly for short locks, then every half second. Persistent locks surface to the editor.
const projectReplaceDelays = Array.from({length: 42}, (_, attempt) => Math.min(500, 15 + attempt * 22));
const hasCreativeCorkboard = project => project.workspace?.corkboard?.version === 2;
// Scope proofs to one commit. A full portable digest is computed once for
// each exact root in a worker. Publication still rechecks both roots, every
// immutable part identity and the writer on every Windows sharing retry.
const committedGraph = Symbol('verified container graph');
function containerChecks(directory, delta) {
  const proofs = new Map();
  return {
    proof:physicalText => ({physicalText, stamps:proofs.get(physicalText)}),
    rename(from, to) {
      if (delta.sessionKey !== activeRecoverySessionKey || delta.sessionId !== sessionId) throw diskConflict();
      return fs.rename(from, to);
    },
    async verify(folder, physicalText, { stamps }) {
      if (folder !== directory) throw diskConflict();
      let checked = proofs.get(physicalText);
      if (!checked) {
        try {
          checked = await backendJobs.run('project-verify-modules', {
            directory, physicalText, maxProjectBytes:delta.admission.limit(),
          });
        } catch (error) {
          if (error.code === 'E_STORAGE_LIMIT') throw error;
          throw diskConflict();
        }
        if (!(checked instanceof Map) || !checked.size) throw diskConflict();
        proofs.set(physicalText, checked);
      }
      if (!stamps) return checkProjectPartStamps(checked);
      for (const [file, stamp] of checked) {
        if (stamps.has(file) && stamps.get(file) !== stamp) throw diskConflict();
        stamps.set(file, stamp);
      }
    },
  };
}

async function persist(project, expected, embeddedRecords = [], restoreProject = false, creativeActivation = false, optIn = false, prepared, delta) {
  if (project.id !== state.project.id) return { status: 409, error: 'Das geöffnete Projekt wurde gewechselt. Lade das Projekt erneut.' };
  if (expected !== state.version) return { status: 409, error: 'Ein anderer Tab hat den Roman geändert. Sichere deine Änderungen und lade den aktuellen Stand neu.' };
  const revision = revisions.get(state);
  const changedSceneIds = delta?.changedSceneIds;
  const checks = delta ? containerChecks(path.dirname(projectFile), delta) : undefined;
  const predecessor = await checkedPredecessor(projectFile, revision, writerLock, checks?.verify);
  if (!creativeActivation) await recoverCorkboardActivation(projectFile);
  if (hasCreativeCorkboard(project) && !hasCreativeCorkboard(state.project) && !creativeActivation) {
    return { status: 409, error: 'Bestätige zuerst die Corkboard-Formataktualisierung.' };
  }
  if (hasCreativeCorkboard(state.project) && !hasCreativeCorkboard(project) && !restoreProject) {
    return { status: 409, error: 'Das Corkboard-Format wurde aktualisiert. Lade den aktuellen Stand neu.' };
  }
  if (project.schemaVersion < state.project.schemaVersion) {
    if (!restoreProject) return { status: 409, error: 'Das Projektformat wurde aktualisiert. Lade den aktuellen Stand neu.' };
    project = state.project.schemaVersion === CREATIVE_CORKBOARD_SCHEMA
      ? { ...project, schemaVersion: CREATIVE_CORKBOARD_SCHEMA, workspace: { ...project.workspace, corkboard: readBoardCollection(project) } }
      : { ...project, schemaVersion: state.project.schemaVersion };
  }
  const next = { version: state.version + 1, project };
  if (changedSceneIds) {
    if (!revision.containerized || prepared || !revision.unified) throw diskConflict();
    const envelope = {version:next.version, project:sparseProject(project, new Set(changedSceneIds))};
    const staged = await backendJobs.run('project-stage-modules', {
      directory:dataDir, predecessor:predecessor.text, envelope, changedSceneIds, maxProjectBytes:delta.admission.limit(),
    });
    prepared = staged.requiresFullModel ? await prepareSuccessor(next, true, true) : { ...staged, extended:true };
    delta.admission.grow(prepared.logicalBytes);
  }
  const successor = prepared ?? await prepareSuccessor(next, revision.modular || optIn, revision.unified || desktopStorage);
  const { physicalText: nextText, extended, modular, logicalBytes } = successor;
  if (!modular && logicalBytes > SINGLE_FILE_PROJECT_BYTES) {
    return { status: 422, reason: 'modular-conversion-required',
      error: 'Aktiviere die modulare Speicherung in den Projekteinstellungen, um dieses Buch zu speichern.' };
  }
  const capacityUpgrade = modular ? !revision.modular : extended && !extendedStates.has(state);
  let originalText;
  if ((capacityUpgrade && !creativeActivation) ||
      (project.schemaVersion >= MANUSCRIPT_IMAGE_SCHEMA && project.schemaVersion > state.project.schemaVersion)) {
    const capture = await captureCurrentProject(null, { requireSnapshots: true });
    try {
      const disk = await backendJobs.run('json-parse', { bytes: capture.projectBytes });
      const validated = await backendJobs.run('project-migrate-validate', { project: disk.project });
      if (disk.version !== state.version || !isDeepStrictEqual(validated, state.project))
        return { status: 409, error: 'Die Projektdatei wurde seit dem Laden geändert. Öffne den aktuellen Stand erneut.' };
      await preserveSchemaCheckpoint(capture, state.project.schemaVersion, outputFile =>
        exportCapturedArchive(capture, outputFile, { includeProfile: false }));
      if (!revision.modular) originalText = capture.projectBytes.toString('utf8');
      if (capture.series?.bytes && !(await seriesCapture())?.bytes?.equals(capture.series.bytes))
        return { status: 409, error: 'Die Serienwelt wurde während der Migrationssicherung geändert. Wiederhole die Aktualisierung.' };
    } finally { await releaseCapturedSnapshot(await storageRuntime(), capture); }
  }
  // Keep the exact preceding bytes, including compact scene-only files.
  if (originalText !== undefined && originalText !== predecessor.text) throw diskConflict();
  const snapshot = predecessor.text;
  // Resolve an interrupted embedded restore before another revision changes its commit hash.
  const pending = await fs.stat(pendingEmbeddedIndex(dataDir)).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (pending) await snapshotJob('snapshot.ensure');
  if (Date.now() - lastSnapshot > 15 * 60 * 1000 && backupConfig && !engineCoveredProjects.has(state.project.id)) await refreshEngineCoverage();
  const legacyBackup = Date.now() - lastSnapshot > 15 * 60 * 1000 && !engineCoveredProjects.has(state.project.id);
  const stageId = randomUUID();
  const stagedFile = projectFile + '.' + stageId + '.tmp';
  const stagedRevision = describeStorage(nextText, logicalBytes, modular);
  if (successor.containerized) stagedRevision.containerized = true;
  let staged = false;
  try {
    await writeDurable(stagedFile, nextText, 'wx');
    staged = true;
    await checkUnchanged(projectFile, revision, writerLock, predecessor.stamp);
    if (embeddedRecords.length) {
      try {
        await snapshotJob('snapshot.commitEmbeddedRestore', { records: embeddedRecords, previousText: snapshot, legacyBackup,
          stageId, stagedRevision }, { lane: 'bulk' });
      } catch (error) {
        // A worker can stop after the commit rename and before its reply.
        if (await fs.readFile(projectFile, 'utf8') !== nextText) throw error;
        if (modular) await verifyProjectStorage(dataDir, nextText);
      }
    } else {
      await writeProjectSafetyCopies(dataDir, snapshot, legacyBackup);
      await renameWithRetry(stagedFile, projectFile, {
        delays: projectReplaceDelays, rename: guardedPublish(projectFile, revision, writerLock, stagedRevision, checks?.rename, undefined, checks?.verify),
      });
    }
  } finally {
    if (staged) await fs.unlink(stagedFile).catch(() => {});
  }
  if (legacyBackup) lastSnapshot = Date.now();
  if (extended) extendedStates.add(next);
  revisions.set(next, stagedRevision);
  state = next;
  return { status: 200, version: next.version, ...storageInfo(next),
    ...(checks && { [committedGraph]:checks.proof(nextText) }) };
}

function activateCreativeCorkboard({ id, expectedVersion, expectedSession, graph }) {
  const recoveryReady = recoverySessionQueue;
  const operation = queue.then(async () => {
    await recoveryReady;
    if (expectedSession !== sessionId) return { status: 409, error: 'Das Projekt wurde gewechselt.' };
    if (hasCreativeCorkboard(state.project)) {
      return await checkCorkboardActivationRetry(dataDir, id, graph, state)
        ? { status: 200, version: state.version }
        : { status: 409, error: 'Das Projektformat wurde bereits aktualisiert. Lade den aktuellen Stand.' };
    }
    if (expectedVersion !== state.version) return { status: 409, error: 'Der Projektstand wurde inzwischen geändert.' };
    const project = await backendJobs.run('project-validate', { project: {
      ...state.project, schemaVersion: Math.max(state.project.schemaVersion, CREATIVE_CORKBOARD_SCHEMA),
      workspace: { ...state.project.workspace, corkboard: graph },
    } });
    const result = await persistCreativeWithCheckpoint(project, id, expectedVersion);
    if (result.status === 200) {
      if (backupConfig) backupScheduler.noteSaved(result.version);
      storageEvent('project', 'save');
    }
    return result;
  });
  queue = operation.catch(() => {});
  return operation;
}

async function persistCreativeWithCheckpoint(project, id, expectedVersion, optIn = false) {
  const source = state;
  if (source.version !== expectedVersion || project.id !== source.project.id) return { status: 409, error: 'Der Projektstand wurde inzwischen geändert.' };
  await recoverCorkboardActivation(projectFile);
  const prepared = await prepareSuccessor({ version: source.version + 1, project }, revisions.get(source).modular || optIn, revisions.get(source).unified || desktopStorage);
  const nextText = prepared.physicalText;
  if (!prepared.modular && prepared.logicalBytes > SINGLE_FILE_PROJECT_BYTES)
    return { status: 422, reason: 'modular-conversion-required', error: 'Aktiviere zuerst die modulare Speicherung in den Projekteinstellungen.' };
  const capture = await captureCurrentProject(null, { requireSnapshots: true });
  try {
    const disk = await backendJobs.run('json-parse', { bytes: capture.projectBytes });
    const capturedProject = await backendJobs.run('project-migrate-validate', { project: disk.project });
    if (disk.version !== source.version || !isDeepStrictEqual(capturedProject, source.project)) {
      return { status: 409, error: 'Die Projektdatei wurde seit dem Laden geändert. Öffne den aktuellen Stand erneut.' };
    }
    await prepareCorkboardActivation({ directory: dataDir, id, source, nextText, graph: project.workspace.corkboard, capturedBytes: capture.projectBytes,
      physicalSha256: capture.physicalSha256,
      writeArchive: outputFile => exportCapturedArchive(capture, outputFile, { includeProfile: false }),
    });
    if (capture.series?.bytes) {
      const latest = await seriesCapture();
      if (!latest?.bytes?.equals(capture.series.bytes)) {
        await recoverCorkboardActivation(projectFile);
        return { status: 409, error: 'Die Serienwelt wurde während der Sicherung geändert. Wiederhole die Aktualisierung.' };
      }
    }
    const result = await persist(project, expectedVersion, [], false, true, optIn, prepared);
    if (result.status === 200) await recoverCorkboardActivation(projectFile).catch(() => {});
    return result;
  } finally { await releaseCapturedSnapshot(await storageRuntime(), capture); }
}
async function readBody(req, maxBytes = 20 * 1024 * 1024, admission) {
  const bytes = await readBytes(req, maxBytes, admission);
  if (bytes.length >= 256 * 1024) return backendJobs.run('json-parse', { bytes });
  return JSON.parse(bytes.toString('utf8'));
}
async function readBytes(req, maxBytes = 20 * 1024 * 1024, admission) {
  let size = 0; const chunks = [];
  for await (const chunk of admission ? req.iterator({ destroyOnReturn: false }) : req) {
    size += chunk.length;
    if (!admission && size > maxBytes) throw safeHttpError('Die Anfrage überschreitet die zulässige Größe.', 413);
    admission?.grow(size);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function safeHttpError(message, statusCode) { return Object.assign(new Error(message), { statusCode }); }
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
async function jsonResponse(res, status, data, { runJob, offload = false, projectView, encodedBodies, prefixed, bodyLengths, streamBudget, current } = {}) {
  if (encodedBodies) {
    const { bodies: _bodies, ...scenePack } = data.scenePack;
    // One request owns one job ID, including any fallback to ordinary JSON.
    const head = await runJob('json-stringify', { value:{ ...data, scenePack }, projectView,
      encodedBodyBytes:encodedBodies.byteLength, prefixed, bodyLengths:prefixed ? undefined : bodyLengths, streamBudget });
    if (!current()) return bindingConflict(res);
    if (head.sceneHeader) {
      const length = head.sceneHeader.byteLength;
      res.writeHead(status, { 'Content-Type':sceneStreamType, 'Cache-Control':'no-store',
        'X-Draftbound-Metadata-Bytes':length, 'Content-Length':length + encodedBodies.byteLength });
      res.write(head.sceneHeader);
      return res.end(encodedBodies);
    }
    res.writeHead(status, { 'Content-Type':prefixed ? prefixStreamType : 'application/json; charset=utf-8', 'Cache-Control':'no-store',
      'Content-Length':head.byteLength + encodedBodies.byteLength + 2 });
    res.write(head);
    res.write(encodedBodies);
    return res.end('}}');
  }
  const body = runJob
    ? await runJob('json-stringify', { value: data, space: 0, projectView, transferBytes: projectView === 'scenes-v1' || projectView === 'scenes-pack-v1' })
    : offload
      ? await backendJobs.run('json-stringify', { value: data, space: 0 })
      : JSON.stringify(data);
  if (current && !current()) return bindingConflict(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function requestJobId(req, res) {
  const requested = req.headers['x-draftbound-job-id'];
  if (Array.isArray(requested) || requested !== undefined && !backendJobIdPattern.test(requested)) {
    const error = new Error('Ungültige Verarbeitungs-ID.'); error.statusCode = 400; throw error;
  }
  const jobId = requested || randomUUID();
  res.setHeader('X-Draftbound-Job-Id', jobId);
  return jobId;
}
function beginBackendJob(req, res) {
  const jobId = requestJobId(req, res);
  return (operation, payload, options = {}) => backendJobs.run(operation, payload, { ...options, jobId });
}
const files = { '/editor-commands.mjs':'editor-commands.mjs','/editor-viewport.mjs':'editor-viewport.mjs','/editor-guides.mjs':'editor-guides.mjs','/editor-guides.css':'editor-guides.css', '/editor-context.css':'editor-context.css','/editor-toolbar.mjs':'editor-toolbar.mjs','/annotations-context.mjs':'annotations-context.mjs', '/editor-dom.mjs':'editor-dom.mjs','/format-tools.mjs':'format-tools.mjs','/navigation.mjs':'navigation.mjs','/writing-layout.css':'writing-layout.css', '/studio.js':'studio.js', '/studio.css':'studio.css', '/i18n.mjs':'i18n.mjs', '/project-tools.mjs':'project-tools.mjs', '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/annotations.js': 'annotations.js', '/text-tools.mjs': 'text-tools.mjs', '/style.css': 'style.css', '/theme.css': 'theme.css', '/fonts.css': 'fonts.css', '/favicon.svg': 'favicon.svg', '/features.js': 'features.js', '/review-tools.mjs': 'review-tools.mjs', '/features.css': 'features.css', '/print.css': 'print.css', '/annotation-analysis.mjs':'annotation-analysis.mjs','/author-jobs.mjs': 'author-jobs.mjs', '/author-worker.mjs': 'author-worker.mjs', '/author-job-engine.mjs': 'author-job-engine.mjs', '/windowed-list.mjs': 'windowed-list.mjs', '/recovery-store.mjs': 'recovery-store.mjs', '/browser-draft-dialog.mjs':'browser-draft-dialog.mjs', '/review-state.mjs': 'review-state.mjs', '/search-navigation.mjs': 'search-navigation.mjs', '/manual-review-edit.mjs': 'manual-review-edit.mjs', '/project-spelling.mjs':'project-spelling.mjs', '/project-spelling-control.mjs':'project-spelling-control.mjs', '/workspace-pane-controls.mjs':'workspace-pane-controls.mjs', '/workspace-controls.css':'workspace-controls.css' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.wasm': 'application/wasm' };
for (const name of ['pro-studio.js','pro-studio.css','corkboard-model.mjs','corkboard-creative-model.mjs','corkboard-freeform.mjs','author-tools.mjs','editor-mapping.mjs','visual-planning.js','visual-planning.css','series-ui.js','project-search-dialog.mjs','search-matcher.mjs','book-search.mjs','editor-search.mjs','editor-search-overview.mjs']) files['/'+name]=name;
for(const name of ['font-catalog.mjs','export-filename.mjs','document-layout.mjs','layout-controls.mjs','manuscript-navigation.mjs','manuscript-navigation.css','manuscript-outline.mjs','shortcut-registry.mjs','help-content.mjs','help-ui.mjs','help.css','editor-text.mjs'])files['/'+name]=name;
files['/manuscript-layout.mjs'] = 'manuscript-layout.mjs';
for (const name of ['manuscript-image-model.mjs', 'manuscript-image-input.mjs', 'manuscript-image-controls.mjs', 'manuscript-image-drag.mjs', 'manuscript-images.css']) {
  files['/' + name] = name;
}
for (const name of ['project-format.mjs','project-safety.mjs','scraps-model.mjs','scrapped-panel.mjs','scrapped.css']) files['/'+name]=name;
for (const name of ['manuscript-replace.mjs','replacement-dialog.mjs','writing-position.mjs']) files['/'+name]=name;
for (const name of ['dual-divider.mjs','dual-divider-entry.mjs','dual-divider.css']) files['/'+name]=name;
files['/corkboard-sources.mjs'] = 'corkboard-sources.mjs';
files['/corkboard-geometry.mjs'] = 'corkboard-geometry.mjs';
files['/corkboard-print.js'] = 'corkboard-print.js';
for (const name of ['page-view.mjs', 'page-view.css', 'smart-typography.mjs']) files['/' + name] = name;
for (const name of ['section-workspace.html', 'section-workspace.mjs', 'section-editor.mjs', 'section-book.mjs',
  'section-layout.mjs', 'section-list.mjs', 'section-editor.css']) files['/' + name] = name;
files['/storage-transition.mjs'] = 'storage-transition.mjs';
for (const name of ['workspace-shell.mjs', 'workspace-shell.css', 'workspace-icons.mjs',
  'writing-tools.mjs', 'writing-tools.css']) files['/' + name] = name;
for (const name of ['launcher.css', 'launcher.mjs', 'offline-notices.mjs', 'main-range-host.mjs', 'main-range-frame.mjs', 'main-range.css', 'editor-memory.mjs', 'continuous-book.mjs', 'manuscript-opening.mjs', 'scene-pack.mjs', 'scene-prefix.mjs', 'scene-phrases.mjs', 'scene-delta.mjs']) files['/' + name] = name;
files['/import-format.mjs'] = 'import-format.mjs';
files['/update-flow.mjs'] = 'update-flow.mjs';
files['/import-outline.mjs'] = 'import-outline.mjs';
files['/import-preview.mjs'] = 'import-preview.mjs';
files['/import-chapter-preparation.mjs'] = 'import-chapter-preparation.mjs';
// W7-BackupRecovery (M2 P-9): snapshot client/manager, recovery journal client and the snapshot styles.
files['/manuscript-image-anchors.mjs'] = 'manuscript-image-anchors.mjs';
for(const name of ['snapshot-client.mjs','snapshot-manager.mjs','recovery-journal-client.mjs','recovery-snapshots.css','recovery-dialog.mjs','recovery-series-panel.mjs','storage-settings.mjs','storage-overview.mjs','storage-locks.mjs','storage-format.mjs','backup-panel.mjs','storage.css','project-conversion-ui.mjs','conversion-backups.mjs'])files['/'+name]=name;
files['/recovery-comparison.mjs']='recovery-comparison.mjs';
files['/recovery-text-diff.mjs']='../recovery-text-diff.mjs';
for(const name of ['large-prose-layout.mjs','large-prose-integration.mjs','owned-visual-mutations.mjs','editor-optimization-lifecycle.mjs','chapter-title.mjs'])files['/'+name]=name;
files['/word-formatting.mjs']='word-formatting.mjs';
for (const name of ['manuscript-history.mjs','manuscript-history-selection.mjs','manuscript-heading-edit.mjs','manuscript-book-title-history.mjs','manuscript-selection-format.mjs','manuscript-selection-format-dialog.mjs']) files['/'+name]=name;
for(const name of ['language-client.mjs','language-settings.mjs','language-chunks.mjs','language-i18n.mjs','grammar-correction-history.mjs','language-recheck-lifecycle.mjs','visual-continuity.mjs','smart-quotes.mjs','spelling-exceptions.mjs','review-panel.mjs','spell-pieces.mjs','grammar-status.mjs'])files['/'+name]=name; // RK24-Nacharbeit R2L: spell-pieces.mjs (Prüfstücke langer Absätze) wird von language-client.mjs importiert
for(const name of ['language-paragraph-cache.mjs','language-paragraph-worker.mjs','language-paragraph-worker-client.mjs'])files['/'+name]=name;
for(const name of ['historical-spelling.mjs','dialect-dialogue.mjs','speller-latein.mjs','speller-kompositum.mjs']) files['/language-engine/'+name]='../language-engine/'+name; // W6.3
files['/lexicon/runtime/historical/historical-1996.mjs']='../lexicon/runtime/historical/historical-1996.mjs'; // W6.3
files['/lexicon/runtime/historical/historical-1901.mjs']='../lexicon/runtime/historical/historical-1901.mjs'; // W6.3
files['/lexicon/runtime/dialect/dialect-words.mjs']='../lexicon/runtime/dialect/dialect-words.mjs'; // W6.3
for(const name of ['index.mjs','engine.mjs','ignore.mjs','lexicons.mjs','project-forms.mjs','model.mjs','providers.mjs','rules.mjs','additional-rules.mjs','finite-clause-forms.mjs','typography-data.mjs','agreement.mjs','agreement-index.mjs','context-grammar.mjs','german-syntax.mjs','german-verb-casing.mjs','author-style.mjs','lexicon-runtime.mjs','corpus.mjs'])files['/language-engine/'+name]='../language-engine/'+name;
for(const name of ['context-rules.mjs','clause-analysis.mjs','kb-rules.mjs','valency-rules.mjs'])files['/language-engine/'+name]='../language-engine/'+name; // W6.3 SA, GR5, VR
for(const name of ['context/contract.mjs','orthos-grammar/gleichwertig.mjs'])files['/language-engine/'+name]='../language-engine/'+name; // W7 Paket G (PG-2): statische Importe von engine.mjs
files['/language-engine/style-session.mjs']='../language-engine/style-session.mjs'; // W6-Nacharbeit-3: imported by engine.mjs (pure, no Node APIs)
files['/language-engine/style-transport.mjs']='../language-engine/style-transport.mjs'; // W6-Nacharbeit-3: bounded STYLE transport metadata (pure, no Node APIs)
// W7 RP-S: Kontextplan des Produktpfads (providers.mjs) und seine beiden Regelmodule (keine Node-APIs).
// W7 SP-FA: Zulassungsregeln des Rechtschreibwegs (speller-spfa.mjs, keine Node-APIs), von providers.mjs importiert.
for(const name of ['speller-kontext.mjs','orthos/gl7c-regeln.mjs','orthos/rps-regeln.mjs','speller-spfa.mjs'])files['/language-engine/'+name]='../language-engine/'+name;
files['/language-engine/orthos/name-adjective.mjs']='../language-engine/orthos/name-adjective.mjs'; // F2: shared name derivations imported by person-names.mjs.
// W7 RK24-2: Umgangsformen in Rede (T1), Projektwortformen (T2) und Web-Adressen (T3), von dialect-dialogue.mjs, providers.mjs und orthos-grammar/provider.mjs importiert (keine Node-APIs).
for(const name of ['umgangsformen.mjs','speller-projekt.mjs','speller-adressen.mjs','speller-genre.mjs','person-names.mjs','person-names-data.mjs','supplementary-check.mjs','chat-sender.mjs','typo-neighbour.mjs','genre-patterns.mjs','english-spans.mjs','abbreviation-evidence.mjs','chat-context.mjs','spelling-context.mjs','speller-old-spelling.mjs','speller-names.mjs'])files['/language-engine/'+name]='../language-engine/'+name;
// W7 Paket G (PG-3, G-4): Browserauslieferung des Grammatikkerns – kernel.mjs, provider.mjs, deren statische Importe und das WASM.
for(const name of ['context/position-map.mjs','context/windows.mjs','orthos-grammar/explain.mjs','orthos-grammar/kernel.mjs','orthos-grammar/provider.mjs','orthos-grammar/responsibility.mjs','orthos-grammar/rules-metadata.mjs'])files['/language-engine/'+name]='../language-engine/'+name;
files['/language-engine/orthos-grammar/norm-display.mjs']='../language-engine/orthos-grammar/norm-display.mjs';
files['/language-engine/orthos-grammar/data/norm-references.mjs']='../language-engine/orthos-grammar/data/norm-references.mjs';
for(const name of ['providers/common.mjs','providers/suggestions.mjs','providers/contextual-ranking.mjs','providers/compound-plural-ranking.mjs','providers/noun-context-ranking.mjs','providers/acceptance-plan.mjs','providers/spelling.mjs'])files['/language-engine/'+name]='../language-engine/'+name; // CODE-STANDARD D1: providers.mjs ist nur noch die Fassade dieser Module
// W7 Paket G (PG-5, G-5): Renderer-Module der Quellidentität und des Anwendungsschutzes (keine Node-APIs).
for(const name of ['context/source-client.mjs','context/apply-guard.mjs','old-spelling-evidence.mjs'])files['/language-engine/'+name]='../language-engine/'+name;
files['/language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm']='../language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm';
const printSnapshots = new Map();
const boardOutputSnapshots = new Map();

// Revisions are local to one project session. Never infer a missing binding from the active book.
function invalidBookParagraphs(value) {
  return value !== undefined && typeof value !== 'boolean';
}
function queryBookParagraphs(query) {
  const values = query.getAll('bookParagraphs');
  if (!values.length) return undefined;
  if (values.length === 1 && values[0] === '1') return true;
  return null;
}
function matchesExportRequest(query) {
  return query.get('sessionId') === sessionId && query.get('version') === String(state.version);
}

function readManuscriptQuery(query) {
  for (const key of ['profile', 'lines', 'columns', 'alignment']) {
    if (query.getAll(key).length > 1) throw new Error('Mehrdeutige Normseitenanfrage.');
  }
  const integer = key => {
    const value = query.get(key);
    return value === null ? undefined : /^[1-9][0-9]$/.test(value) ? Number(value) : NaN;
  };
  return {
    profile: query.get('profile') ?? undefined,
    lines: integer('lines'),
    columns: integer('columns'),
    alignment: query.get('alignment') ?? undefined,
    trim: query.get('trim') ?? undefined,
    bookParagraphs: query.get('bookParagraphs') ?? undefined,
  };
}
// Queue the original daily revision before handing the writer to the editor.
// Startup discovery needs the bulk lane. Let it finish before daily work can
// occupy that lane. A watchdog also releases the queue if admission is aborted.
const openingBackups = new Map();
function releaseOpeningBackup(key) {
  openingBackups.get(key)?.();
}

export function queueOpeningBackup() {
  if (!verifiedOpening(state) || !recoveryRoot || openingBackups.has(sessionId)) return;
  const key = sessionId;
  const ready = new Promise(resolve => {
    const finish = () => {
      clearTimeout(watchdog);
      openingBackups.delete(key);
      resolve();
    };
    const watchdog = setTimeout(finish, 2500);
    openingBackups.set(key, finish);
  });
  return backupNow('daily', ready);
}

export function backupNow(label = 'close', ready) {
  const operation=queue.then(async()=>{
    if (ready) await ready;
    projectMemory?.check(storageInfo(state).projectBytes, 'backup');
    const dir = path.join(dataDir, 'backups'); await fs.mkdir(dir, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.json`,temporary=path.join(dir,name+'.tmp');
    try {
      let backup;
      if (storageInfo(state).projectBytes > LEGACY_PROJECT_BYTES) {
        const project = sceneProjection(state.project);
        const opening = label === 'daily' ? workerOpening(state) : undefined;
        const pack = opening?.scenePack;
        if (pack) for (const chapter of project.chapters) {
          chapter.scenes = chapter.scenes.map(scene => ({ ...scene, blocks:[] }));
        }
        backup = await backendJobs.run('json-stringify', { value:{ ...state, project, backupReason:label },
          backupPack:pack, encodedBodies:opening?.encodedBodies, prefixBytes:opening?.prefixBytes,
          logicalBytes:storageInfo(state).projectBytes, projectFile:true, transferBytes:true });
      } else backup = await serializeProjectBackup(state, label);
      await fs.writeFile(temporary, backup, { flag: 'wx' });
      await fs.rename(temporary, path.join(dir, name));
    }
    finally{await fs.unlink(temporary).catch(()=>{});}
    return name;
  });queue=operation.catch(()=>{});return operation;
}
// W7-BackupRecovery (M3 P-9): "replace" of a crash recovery – the materialized project becomes the next revision of the open
// project through the normal save path (atomic project.json, previous copy); the session id changes so an old tab reloads.
export function replaceProjectState(project) {
  const operation = queue.then(async () => {
    const validated = await backendJobs.run('project-validate', { project });
    if (!isExternalizedProjectSchema(validated.schemaVersion)) throw Object.assign(new Error('Diese Projektversion kann nicht übernommen werden.'), { code: 'E_STORAGE_INVALID_INPUT' });
    if (validated.id !== state.project.id) throw Object.assign(new Error('Das geöffnete Projekt ist ein anderes.'), { code: 'E_STORAGE_CONFLICT' });
    desktopMemory?.checkLayout?.(validated);
    const result = await persist(validated, state.version, [], true);
    if (result.status !== 200) throw Object.assign(new Error(result.error ?? 'Speichern fehlgeschlagen.'), { code: 'E_STORAGE_CONFLICT' });
    sessionId = randomUUID();
    activeRecoverySessionKey = null;
    printSnapshots.clear();
    return { version: result.version, projectId: validated.id };
  }); queue = operation.catch(() => {}); return operation;
}
export function switchProject(directory, {expectedRevision,verifySelection} = {}) {
  const operation = queue.then(async () => {
    const filename = path.join(directory, 'project.json');
    const same = samePath(directory, dataDir);
    let lock = writerLock;
    if (!same) {
      try { lock = await acquireProjectLock(directory); } catch (error) { throw lockFailure(error); }
    }
    let loaded;
    try {
      await verifySelection?.();
      loaded = await readProjectState(filename, expectedRevision, lock);
      await verifySelection?.(loaded.project.id);
    }
    catch (error) { if (!same) await lock.release().catch(() => {}); throw error; }
    if (!same) { const previous = writerLock; writerLock = lock; await previous?.release().catch(() => {}); }
    dataDir = directory; projectFile = filename; state = loaded; refreshEngineCoverage().catch(() => {}); overviewCache = null; overviewStartedAt = 0; overviewError = null; sessionId=randomUUID(); activeRecoverySessionKey = null; lastSnapshot = 0; printSnapshots.clear();
    return state;
  }); queue = operation.catch(() => {}); return operation;
}
let desktopEntryPresentation;
export function setDesktopEntryPresentation(getPresentation) {
  desktopEntryPresentation = getPresentation;
}

function renderDesktopEntry(html, presentation) {
  const theme = presentation.theme === 'light' ? 'light' : 'dark';
  const english = presentation.language === 'en';
  const language = english ? 'en' : 'de-AT';
  return html.replace('<html lang="de-AT">', '<html lang="' + language + '" data-theme="' + theme + '">')
    .replace('<body>', '<body class="library-open">')
    .replace('Projekte werden geladen …', english ? 'Loading projects …' : 'Projekte werden geladen …');
}

const unusedConnections = new Set();
const server = http.createServer(async (req, res) => {
  unusedConnections.delete(req.socket);
  let admission;
  // This reservation spans parsing, queued work and publication. Chunked
  // requests grow it before retaining a chunk, even without Content-Length.
  function admitRequest(phase, baseline = 0) {
    const announced = Number(req.headers['content-length'] ?? 0);
    if (!Number.isSafeInteger(announced) || announced < 0) throw projectMemory.refusal();
    admission = projectMemory.begin(phase, Math.max(announced, baseline));
    return admission;
  }
  try {
    const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!allowed.includes(req.headers.host)) return json(res, 403, { error: 'Unzulässige Adresse.' });
    if (req.headers.origin && !allowed.map(h => `http://${h}`).includes(req.headers.origin)) return json(res, 403, { error: 'Anfrage von einer anderen Website abgewiesen.' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const jobMatch = /^\/api\/jobs\/([0-9a-f-]{36})$/i.exec(url.pathname);
    if (jobMatch && req.method === 'GET') {
      const status = backendJobs.getStatus(jobMatch[1]);
      return status ? json(res, 200, status) : json(res, 404, { error: 'Verarbeitung nicht gefunden oder abgelaufen.' });
    }
    if(url.pathname==='/branding-icon.png' && req.method==='GET') {res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});return res.end(await fs.readFile(path.join(root,'assets/branding/draftbound-icon.png')));}
    if (/^\/api\/research\/[\w-]+\.(pdf|png|jpg|jpeg|gif|webp)$/.test(url.pathname) && req.method === 'GET') {
      const source=url.pathname.slice(5);if(!state.project.research?.some(r=>r.source===source))return json(res,404,{error:'Attachment not found'});
      const ext=path.extname(source);res.writeHead(200,{'Content-Type':{'.pdf':'application/pdf','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp'}[ext], 'Cache-Control':'no-store'});return res.end(await fs.readFile(path.join(dataDir,source)));
    }
    if (url.pathname === '/api/project' && req.method === 'GET') {
      const runJob = beginBackendJob(req, res);
      const sourceState = state, sourceSession = sessionId, sourceDirectory = dataDir, sourceVersion = state.version;
      admission = projectMemory?.begin('transfer', storageInfo(state).projectBytes,
        { committed: pendingTransfers.delete(state) });
      // W7-BackupRecovery (SCHNITTSTELLEN §12): never project.snapshots; the store identity travels as snapshotSummary.
      let snapshotSummary = null;
      try { snapshotSummary = await snapshotJob('snapshot.ensure'); } catch { snapshotSummary = null; }
      const seriesBible = await currentSeries();
      const current = () => state === sourceState && state.version === sourceVersion && sessionId === sourceSession && dataDir === sourceDirectory;
      if (!current()) return bindingConflict(res);
      const { snapshots: _embedded, ...project } = sourceState.project;
      const requestedView = req.headers['x-draftbound-project-view'];
      const opening = requestedView === 'scenes-pack-v1' && verifiedOpening(sourceState);
      const projectView = opening ? 'scenes-pack-v1' :
        requestedView === 'scenes-pack-v1' || requestedView === 'scenes-v1' ? 'scenes-v1' : undefined;
      const projection = projectView ? sceneProjection(project) : project;
      const prefixed = Boolean(opening?.prefixBytes && req.headers['x-draftbound-scene-prefix'] === '1');
      if (opening) for (const chapter of projection.chapters)
        chapter.scenes = chapter.scenes.map(scene => ({ ...scene, blocks:[] }));
      return await jsonResponse(res, 200, {...sourceState, project:projection, ...storageInfo(sourceState),
        ...(opening && { scenePack:opening.scenePack }),
        sessionId: sourceSession, seriesBible, snapshotSummary, recovery: { available: recoveryRoot !== null }},
        { runJob, projectView, prefixed, encodedBodies:prefixed ? opening.prefixBytes : opening?.encodedBodies, current, bodyLengths:opening?.bodyLengths,
          streamBudget:req.headers['x-draftbound-scene-encoding'] === 'sections-v1'
            ? Number(req.headers['x-draftbound-scene-budget']) : 0 });
    }
    if (url.pathname === '/api/project/reopen' && req.method === 'POST') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const input = await readBody(req, 4096);
      const ready = recoverySessionQueue;
      const operation = queue.then(async () => {
        await ready;
        const retry = input?.requestId !== undefined;
        if (input?.projectId !== state.project.id || Object.keys(input).length !== (retry ? 3 : 2) ||
            (retry && (typeof input.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.requestId)))) throw diskConflict();
        const repeated = retry && pendingReopen?.requestId === input.requestId && pendingReopen.current === sessionId &&
          pendingReopen.previous === input.sessionId && pendingReopen.revision === revisions.get(state);
        if (!repeated && input.sessionId !== sessionId) throw diskConflict();
        const loaded = await readProjectState(projectFile, undefined, writerLock, input.projectId);
        await checkedPredecessor(projectFile, revisions.get(loaded), writerLock);
        state = loaded;
        if (!repeated || pendingReopen.revision.digest !== revisions.get(loaded).digest) sessionId = randomUUID();
        pendingReopen = retry ? { previous: input.sessionId, requestId: input.requestId, current: sessionId,
          revision: revisions.get(loaded), journal: repeated ? pendingReopen.journal : activeRecoverySessionKey } : null;
        activeRecoverySessionKey = null;
        lastSnapshot = 0;
        overviewCache = overviewError = null;
        overviewStartedAt = 0;
        printSnapshots.clear();
        boardOutputSnapshots.clear();
        refreshEngineCoverage().catch(() => {});
        return { sessionId, projectId: loaded.project.id };
      });
      queue = operation.catch(() => {});
      try { return json(res, 200, await operation); }
      catch (error) { return storageFailure(res, isProjectCapacityError(error) ? projectCapacityError() : diskConflict()); }
    }
    if (url.pathname === '/api/archive' && req.method === 'POST') {
      const jobId = requestJobId(req, res);
      const input = await readBody(req);
      if (input.sessionId !== sessionId) return bindingConflict(res);
      const controller = new AbortController();
      const cancel = () => { if (!res.writableFinished) controller.abort(); };
      res.once('close', cancel);
      let directory;
      try {
        await backendJobs.trackArchive(jobId, async onProgress => {
          directory = await fs.mkdtemp(path.join(tmpdir(), 'draftbound-download-'));
          const file = path.join(directory, 'project.draftbound');
          const archive = await exportArchiveV2(file, {
            version: input.version, sessionId: input.sessionId, includeProfile: false, signal: controller.signal, onProgress,
          });
          const { attachment, snapshots, series } = archive.missingAreas;
          if (attachment || snapshots || series) {
            throw safeHttpError(`Das Projektarchiv ist unvollständig. Fehlende Bereiche: Rechercheanhänge (${attachment}), Schnappschüsse (${snapshots}), Serienwelt (${series}).`, 422);
          }
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': archive.bytes, 'Cache-Control': 'no-store' });
          await pipeline(createReadStream(file), res, { signal: controller.signal });
        });
      } catch (error) {
        if (!res.headersSent && !res.destroyed) storageFailure(res, error);
      } finally {
        res.off('close', cancel);
        if (directory) await fs.rm(directory, { recursive: true, force: true });
      }
      return;
    }
    if (url.pathname === '/api/corkboard/rollback' && ['HEAD', 'GET'].includes(req.method)) {
      const requestedSession = url.searchParams.get('sessionId');
      if (requestedSession !== sessionId) return bindingConflict(res);
      const file = await findCorkboardRollback(dataDir, { verify: req.method === 'GET' });
      if (requestedSession !== sessionId) return bindingConflict(res);
      if (!file) return json(res, 404, { error: 'Für dieses Projekt ist hier kein Corkboard-Rückfallarchiv verfügbar.' });
      if (req.method === 'HEAD') { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="Before-Creative-Corkboard.draftbound"' });
      await pipeline(createReadStream(file), res);
      return;
    }
    if (url.pathname === '/api/corkboard/output' && req.method === 'POST') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const input = await readBody(req, 768 * 1024);
      if (input?.sessionId !== sessionId || input?.version !== state.version) return bindingConflict(res);
      const captured = state;
      const options = validateBoardOutputOptions(input);
      const bible = await currentSeries();
      if (captured !== state || input.sessionId !== sessionId) return bindingConflict(res);
      const projection = prepareBoardOutput(captured.project, bible, options);
      const styleNonce = randomBytes(16).toString('base64');
      const svg = options.format === 'svg';
      const body = svg ? boardSvg(projection, options) : boardPrintHtml(projection, { ...options, browserPreview: input.browserPreview === true }, styleNonce);
      if (Buffer.byteLength(body) > 32 * 1024 * 1024) return json(res, 413, { error: 'Die Ausgabe ist zu groß. Wähle einen kleineren Ausschnitt.' });
      const id = randomUUID();
      boardOutputSnapshots.set(id, { sessionId, expires: Date.now() + 300_000, svg, styleNonce, body });
      while (boardOutputSnapshots.size > 3) boardOutputSnapshots.delete(boardOutputSnapshots.keys().next().value);
      return json(res, 200, { path: `/api/corkboard/output/${id}` });
    }
    if (/^\/api\/corkboard\/output\/[0-9a-f-]{36}$/i.test(url.pathname) && req.method === 'GET') {
      const snapshot = boardOutputSnapshots.get(url.pathname.split('/').at(-1));
      if (!snapshot || snapshot.sessionId !== sessionId || snapshot.expires <= Date.now()) return json(res, 404, { error: 'Diese Corkboard-Druckansicht ist abgelaufen.' });
      res.setHeader('Content-Security-Policy', res.getHeader('Content-Security-Policy') + `; style-src-elem 'nonce-${snapshot.styleNonce}'`);
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.writeHead(200, { 'Content-Type': snapshot.svg ? 'image/svg+xml; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        ...(snapshot.svg ? { 'Content-Disposition': 'attachment; filename="Corkboard.svg"' } : {}) });
      return res.end(snapshot.body);
    }
    if (url.pathname === '/api/print' && req.method === 'POST') {
      const runJob = beginBackendJob(req, res);
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const input = await readBody(req);
      if (input.sessionId !== sessionId) return bindingConflict(res);
      if (!Number.isSafeInteger(input.version) || input.version !== state.version) return json(res, 409, { error: 'Der Roman wurde geändert. Öffne den PDF-Export erneut.' });
      manuscriptDimensions('print', input);
      if (input.trim !== undefined && !['a4','a5','paperback'].includes(input.trim)) return json(res,400,{error:'Ungültiges Dokumentlayout.'});
      const id = randomUUID(), styleNonce = randomBytes(16).toString('base64');
      if (invalidBookParagraphs(input.bookParagraphs)) return json(res, 400, { error: 'Ungültiger Absatzstil.' });
      admission = projectMemory.begin('export', storageInfo(state).projectBytes);
      const html = await runJob('print-html', { project: state.project, options: { trim: input.trim, styleNonce, bookParagraphs: input.bookParagraphs } });
      if (input.sessionId !== sessionId) return bindingConflict(res);
      printSnapshots.set(id, { html, styleNonce });
      while (printSnapshots.size > 3) printSnapshots.delete(printSnapshots.keys().next().value);
      return json(res, 200, { path: `/api/print/${id}` });
    }
    if (/^\/api\/print\/[\w-]+$/.test(url.pathname) && req.method === 'GET') {
      const snapshot = printSnapshots.get(url.pathname.split('/').at(-1));
      if (!snapshot) return json(res, 404, { error: 'Diese Druckansicht ist abgelaufen. Öffne den PDF-Export erneut.' });
      res.setHeader('Content-Security-Policy',res.getHeader('Content-Security-Policy')+`; style-src-elem 'self' 'nonce-${snapshot.styleNonce}'`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(snapshot.html);
    }
    if (url.pathname === '/api/print' && req.method === 'GET') {
      if (!matchesExportRequest(url.searchParams)) return json(res, 409, { error: 'Der Roman wurde geändert. Öffne den PDF-Export erneut.' });
      manuscriptDimensions('print', readManuscriptQuery(url.searchParams));
      const runJob = beginBackendJob(req, res);
      const trim=url.searchParams.get('trim')||undefined;if(trim!==undefined&&!['a4','a5','paperback'].includes(trim))return json(res,400,{error:'Ungültiges Dokumentlayout.'});
      const styleNonce=randomBytes(16).toString('base64');
      const bookParagraphs = queryBookParagraphs(url.searchParams);
      if (invalidBookParagraphs(bookParagraphs)) return json(res, 400, { error: 'Ungültiger Absatzstil.' });
      admission = projectMemory.begin('export', storageInfo(state).projectBytes);
      const html = await runJob('print-html',{project:state.project,options:{trim,styleNonce,bookParagraphs}});
      res.setHeader('Content-Security-Policy',res.getHeader('Content-Security-Policy')+`; style-src-elem 'self' 'nonce-${styleNonce}'`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(html);
    }
    if (url.pathname === '/api/import' && req.method === 'POST') {
      const runJob = beginBackendJob(req, res);
      if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: 'Dokumentdatei erforderlich.' });
      const filename = url.searchParams.get('filename');
      if (!filename || filename.length > 500) throw new Error('Ungültiger Dateiname.');
      const levels = url.searchParams.getAll('chapterLevel');
      if (levels.length > 1 || (levels.length && !/^(?:[1-6]|manual)$/.test(levels[0]))) {
        return json(res, 400, { error: 'Ungültige Kapitelebene.' });
      }
      const chapterLevel = levels[0] === 'manual' ? 'manual' : levels.length ? Number(levels[0]) : null;
      const bytes = await readBytes(req);
      return jsonResponse(res, 200, await runJob('document-import',{bytes,filename,chapterLevel}), { offload: true });
    }
    if (url.pathname === '/api/review' && req.method === 'POST') {
      const runJob = beginBackendJob(req, res);
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const input = await readBody(req, undefined, admitRequest('export'));
      return await jsonResponse(res, 200, await runJob('review-project',{project:input.project,chapterId:input.chapterId}), { offload: true });
    }
    // ---- W7-BackupRecovery (M2 P-9): snapshot store (SCHNITTSTELLEN §12, §14a) ----
    const snapshotMatch = /^\/api\/snapshots(?:\/([^/]{1,200}))?$/.exec(url.pathname);
    if (snapshotMatch) {
      try {
        const id = snapshotMatch[1] === undefined ? null : decodeURIComponent(snapshotMatch[1]);
        if (req.method === 'GET') {
          const q = url.searchParams;
          if (q.get('sessionId') !== sessionId || q.get('projectId') !== state.project.id) return bindingConflict(res);
          if (id === null) {
            const fields = { offset: Number(q.get('offset') ?? 0), limit: Number(q.get('limit') ?? 200) };
            for (const key of ['targetId', 'chapterId']) if (q.has(key)) fields[key] = q.get(key);
            const listed = await snapshotJob('snapshot.list', fields);
            if (q.has('storeId') && q.get('storeId') !== listed.storeId) return bindingConflict(res);
            return json(res, 200, { projectId: state.project.id, storeId: listed.storeId, generation: listed.generation, total: listed.total, entries: listed.entries });
          }
          const got = await snapshotJob('snapshot.get', { id, expectedStoreId: q.get('storeId') ?? undefined });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(Buffer.from(got.bytes));
        }
        if (req.method === 'POST' && id === null) {
          if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.', code: 'E_STORAGE_INVALID_INPUT' });
          const bytes = await readBytes(req, 20 * 1024 * 1024 + 64 * 1024);
          const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          const operation = queue.then(async () => {
            const projectId = state.project.id;
            const result = await snapshotJob('snapshot.createRequest', { body, sessionId, projectSchema:state.project.schemaVersion }, { transfer: [body] });
            return { ...result, projectId };
          });
          queue = operation.catch(() => {});
          const created = await operation;
          storageEvent('snapshots', 'snapshot-changed');
          return json(res, 200, { projectId: created.projectId, storeId: created.storeId, entry: created.entry, generation: created.generation, reminder: created.reminder });
        }
        if (req.method === 'POST' && id === 'validate-restore') {
          const input = await readBody(req, undefined, admitRequest('save'));
          const bound = state;
          if (input.sessionId !== sessionId || input.projectId !== bound.project.id ||
              input.project?.id !== bound.project.id) return bindingConflict(res);
          const currentStore = await snapshotJob('snapshot.ensure');
          if (input.storeId !== currentStore.storeId) return bindingConflict(res);
          const validated = await backendJobs.run('project-validate', { project:input.project });
          if (validated.schemaVersion !== bound.project.schemaVersion) {
            return json(res,409,{code:'E_STORAGE_CONFLICT', error:'Die Projektversion passt nicht zum Schnappschuss. Erstelle über die Bibliothek eine neue Projektkopie.'});
          }
          await serializeProjectFile({ version:bound.version + 1, project:validated });
          if (state !== bound || input.sessionId !== sessionId) return bindingConflict(res);
          return json(res,200,{projectId:bound.project.id,storeId:currentStore.storeId});
        }
        if (req.method === 'POST' && id === 'reminder') {
          const input = await readBody(req, 64 * 1024);
          if (input.sessionId !== sessionId || input.projectId !== state.project.id) return bindingConflict(res);
          const ensured = await snapshotJob('snapshot.ensure');
          if (input.storeId !== undefined && input.storeId !== ensured.storeId) return bindingConflict(res);
          const view = await snapshotJob('snapshot.reminder', { action: input.action });
          return json(res, 200, { ...view, projectId: state.project.id, storeId: ensured.storeId });
        }
        if (req.method === 'DELETE' && id !== null) {
          const input = await readBody(req, 64 * 1024);
          if (input.sessionId !== sessionId || input.projectId !== state.project.id) return bindingConflict(res);
          const removed = await snapshotJob('snapshot.remove', { id, expectedStoreId: input.storeId, expectedGeneration: input.expectedGeneration });
          storageEvent('snapshots', 'snapshot-changed');
          return json(res, 200, { projectId: state.project.id, storeId: input.storeId, generation: removed.generation });
        }
        return json(res, 405, { error: 'Methode nicht erlaubt.', code: 'E_STORAGE_INVALID_INPUT' });
      } catch (error) { return storageFailure(res, error); }
    }
    // ---- W7-BackupRecovery (M2 P-9): crash-recovery journal (SCHNITTSTELLEN §12; DATENVERTRAG §6) ----
    if (url.pathname.startsWith('/api/recovery/') && req.method === 'POST') {
      if (!recoveryRoot) return json(res, 503, { error: 'Die Wiederherstellung ist nicht eingerichtet.', code: 'E_STORAGE_UNAVAILABLE' });
      try {
        if (url.pathname === '/api/recovery/session') {
          const input = await readBody(req, 64 * 1024);
          if (input.sessionId !== sessionId || (input.projectId !== undefined && input.projectId !== state.project.id) ||
              typeof input.sessionKey !== 'string') return bindingConflict(res);
          const root = recoveryRoot, projectId = state.project.id, file = projectFile;
          const opened = recoverySessionQueue.then(async () => {
            if (input.sessionId !== sessionId || root !== recoveryRoot) throw Object.assign(new Error('Das Projekt wurde gewechselt.'), { code: 'E_STORAGE_CONFLICT' });
            if (input.expectedVersion !== undefined && input.expectedVersion !== state.version) throw diskConflict();
            const reply = await recoveryJob('recovery.ensureBase', {
              root, projectId, sessionKey: input.sessionKey, projectFile: file, expectedVersion: state.version,
              expectedDigest: revisions.get(state).digest,
              // Only the locked backend can contribute a verified opening.
              verifiedOpening: workerOpening(state),
              // An optional display label must not block recovery of an otherwise valid project.
              projectTitle: state.project.title && !state.project.title.includes('\0') ? state.project.title : undefined,
              projectDirectory: dataDir, notice: typeof input.notice === 'string' ? input.notice : null,
            }, { laneKey: 'recovery:' + projectId + ':' + input.sessionKey });
            if (input.sessionId !== sessionId || root !== recoveryRoot) throw Object.assign(new Error('Das Projekt wurde gewechselt.'), { code: 'E_STORAGE_CONFLICT' });
            activeRecoverySessionKey = input.sessionKey;
            pendingReopen = null;
            return reply;
          });
          // The first journal write can start immediately. The next base waits until this cleanup has finished.
          recoverySessionQueue = opened.then(() => cleanupSavedRecoverySessions(input.sessionKey, root, projectId, file)).catch(() => {});
          try { return json(res, 200, await opened); }
          finally { releaseOpeningBackup(input.sessionId); }
        }
        if (url.pathname === '/api/recovery/journal') {
          const { header, body } = splitRecoveryHeader(await readBytes(req, 24 * 1024 * 1024 + 4096));
          const reply = await recoveryJob('recovery.append', { projectId: header.projectId, sessionKey: header.sessionKey, clientSeq: header.clientSeq, record: body },
            { laneKey: 'recovery:' + header.projectId + ':' + header.sessionKey, transfer: [body] });
          if (reply.durable) await finishDeferredReceipt(header);
          return json(res, 200, reply);
        }
        if (url.pathname === '/api/recovery/blob') {
          const { header, body } = splitRecoveryHeader(await readBytes(req, undefined, admitRequest('transfer')));
          const reply = await recoveryJob('recovery.blob', { projectId: header.projectId, sessionKey: header.sessionKey, bytes: body, size: header.size, sha256: header.sha256, kind: header.kind },
            { laneKey: 'recovery:' + header.projectId + ':' + header.sessionKey, transfer: [body] });
          return json(res, 200, reply);
        }
        return json(res, 404, { error: 'Nicht gefunden.', code: 'E_STORAGE_NOT_FOUND' });
      } catch (error) { return storageFailure(res, error); }
    }
    if (url.pathname === '/api/corkboard/activate' && req.method === 'POST') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const body = await readBody(req, CREATIVE_CORKBOARD_LIMITS.bytes + 64 * 1024);
      if (!validCorkboardActivationId(body?.id) || !Number.isSafeInteger(body.version) || typeof body.sessionId !== 'string') {
        return json(res, 400, { error: 'Ungültiger Corkboard-Aktualisierungsauftrag.' });
      }
      try {
        const graph = validateBoardCollection(body.graph);
        const result = await activateCreativeCorkboard({ id: body.id, expectedVersion: body.version, expectedSession: body.sessionId, graph });
        return json(res, result.status, result);
      } catch (error) { return storageFailure(res, error); }
    }
    if (url.pathname === '/api/project' && req.method === 'PUT') {
      const runJob = beginBackendJob(req, res);
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const bytes = await readBytes(req, undefined, admitRequest('save', storageInfo(state).projectBytes));
      const body = await runJob('project-read-save', { bytes, sessionId, allowDelta:revisions.get(state).containerized === true, requireSession:process.env.WRITING_REQUIRE_SESSION === '1' });
      if (body.staleSession || (process.env.WRITING_REQUIRE_SESSION === '1' || body.sessionId !== undefined) && body.sessionId !== sessionId)
        return json(res,409,{error:'Das Projekt wurde gewechselt. Lade den aktuellen Stand.'});
      let project = body.project;
      if (!body.changedSceneIds) for (const chapter of project.chapters) {
        if (chapter.blocks === undefined) chapter.blocks = flattenScenes(chapter.scenes);
      }
      if (project.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION) {
        return json(res, 409, { error: 'Importiere die ursprüngliche project.json aus dem vollständigen Projektordner über die Draftbound-Bibliothek.',
          code: 'E_STORAGE_CONFLICT', reason: 'historical-json-conversion-required' });
      }
      if (!isExternalizedProjectSchema(project.schemaVersion)) return json(res, 409, { error: 'Veralteter Projektstand. Lade den aktuellen Stand.', code: 'E_STORAGE_CONFLICT' });
      if (body.restoreProject === true) desktopMemory?.checkLayout?.(project);
      // Older recovery journals must be compared with the opening revision before the next save replaces it.
      const recoveryReady = recoverySessionQueue;
      const operation = queue.then(async () => {
        await recoveryReady;
        if ((process.env.WRITING_REQUIRE_SESSION === '1' || body.sessionId !== undefined) && body.sessionId !== sessionId) {
          return { status: 409, error: 'Das Projekt wurde gewechselt. Lade den aktuellen Stand.' };
        }
        if (body.restoreProject === true && validCorkboardActivationId(body.creativeActivationId) && body.sessionId === sessionId &&
            hasCreativeCorkboard(project) && !hasCreativeCorkboard(state.project)) {
          const restored = project.schemaVersion < state.project.schemaVersion
            ? await backendJobs.run('project-validate', { project: { ...project, schemaVersion: state.project.schemaVersion } })
            : project;
          return persistCreativeWithCheckpoint(restored, body.creativeActivationId, body.version, body.storageMode === 'modular');
        }
        if (body.changedSceneIds) {
          if (!revisions.get(state).containerized || body.version !== state.version ||
              body.sessionKey !== activeRecoverySessionKey || body.sessionId !== sessionId) throw diskConflict();
          const restored = restoreSceneDelta({project, changedSceneIds:body.changedSceneIds}, state.project);
          project = validateProject(restored);
          desktopMemory?.checkLayout?.(project);
        }
        const optIn = body.storageMode === 'modular' && body.sessionId === sessionId;
        const delta = body.changedSceneIds && { changedSceneIds:body.changedSceneIds, sessionId:body.sessionId,
          sessionKey:body.sessionKey, admission };
        return persist(project, body.version, [], body.restoreProject === true, false, optIn, undefined, delta);
      });
      queue = operation.catch(() => {});
      // A replacement journal must observe the published version. Opening a
      // new project still releases its deferred daily backup independently.
      if (body.changedSceneIds) recoverySessionQueue = Promise.all([recoveryReady, queue]).then(() => {});
      let result;
      try { result = await operation; }
      catch (error) {
        if (typeof error.code === 'string' && error.code.startsWith('E_STORAGE_')) return storageFailure(res, error);
        throw error;
      }
      if (result.status === 200 && backupConfig) backupScheduler.noteSaved(result.version);
      if (result.status === 200) storageEvent('project', 'save');
      // W7-BackupRecovery (DATENVERTRAG §6.4): saved only after a successful commit, with the revision actually written, outside the queue.
      if (result.status === 200 && recoveryRoot && typeof body.sessionKey === 'string' && Number.isSafeInteger(body.recoveryGeneration) && body.recoveryGeneration > 0) {
        const receipt = {published:state, sessionId:body.sessionId, fields:{
          root:recoveryRoot, projectId:project.id, sessionKey:body.sessionKey, version:result.version,
          generation:body.recoveryGeneration, projectFile, committedGraph:result[committedGraph],
        }};
        if (body.changedSceneIds && body.sessionId === sessionId && body.sessionKey === activeRecoverySessionKey &&
            result.version === state.version && project.id === state.project.id) pendingReceipts.set(state,receipt);
        Object.assign(result,await markCommittedGeneration(receipt));
      }
      return json(res, result.status, result);
    }
    if (url.pathname === '/api/language/paragraph-check' && req.method === 'POST') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const origin = req.headers.origin;
      const localOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      if (typeof origin !== 'string' || !localOrigins.includes(origin) || !localOrigins.includes(`http://${req.headers.host}`) || origin !== `http://${req.headers.host}`) {
        return json(res, 403, { error: 'Anfrage von einer anderen Website abgewiesen.' });
      }
      // JSON can expand 500,000 UTF-16 units to 3 MB (for escaped controls or lone surrogates).
      // The style scope remains one job; ordinary scopes keep their existing per-job and job-count limits below.
      const input = await readBody(req, 3_200_000);
      // PG-3 (G-4): sourceIdentity ist optional; ohne sie bleibt die Antwort wie bisher (Orthos ohne anwendbare Befunde).
      const allowedFields = new Set(['sessionId', 'projectId', 'version', 'configurationId', 'projectRevision', 'language', 'settings', 'jobs', 'checkScope', 'styleSession', 'sourceIdentity']);
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowedFields.has(key))) {
        return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' });
      }
      // Teil 2: checkScope is a top-level enum (undefined | inline | review | style); nothing else is accepted.
      if (input.checkScope !== undefined && !['inline', 'review', 'style'].includes(input.checkScope)) return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' });
      // W6-Nacharbeit-3: an F7 style piece may carry styleSession { id, index, count, totalUnits } (style scope only); the
      // language worker collects the pieces of one scene and evaluates the whole scene once.
      let styleSession;
      try { styleSession = normalizeStyleSession(input.styleSession); }
      catch { return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' }); }
      if (styleSession && input.checkScope !== 'style') return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' });
      if (input.sessionId !== sessionId) return json(res, 409, { error: 'Die Sitzung wurde gewechselt. Lade das Projekt erneut.' });
      if (input.projectId !== state.project.id || input.version !== state.version) return json(res, 409, { error: 'Das Projekt wurde geändert. Lade den aktuellen Stand.' });
      if (input.sourceIdentity !== undefined && !istQuellidentitaet(input.sourceIdentity)) return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' });
      if (input.sourceIdentity !== undefined && (input.sourceIdentity.projectId !== state.project.id || input.sourceIdentity.sessionEpoch !== sessionId)) {
        return json(res, 409, { error: 'Die Quellidentität gehört nicht zum geöffneten Projekt.' });
      }
      if (typeof input.configurationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.configurationId)
        || !Number.isSafeInteger(input.projectRevision) || input.projectRevision < 0
        || input.language !== state.project.language || !input.settings || typeof input.settings !== 'object' || Array.isArray(input.settings)
        || !Array.isArray(input.jobs) || input.jobs.length < 1 || input.jobs.length > 12
        || input.checkScope === 'style' && input.jobs.length !== 1) {
        return json(res, 400, { error: 'Ungültige Sprachprüfungsanfrage.' });
      }
      const sceneId = input.jobs[0]?.sceneId;
      const scene = state.project.chapters.flatMap(chapter => chapter.scenes).find(candidate => candidate.id === sceneId);
      if (typeof sceneId !== 'string' || !scene || input.jobs.some(job => {
        const keys = job && typeof job === 'object' && !Array.isArray(job) ? Object.keys(job) : [];
        return !job || typeof job !== 'object' || Array.isArray(job)
          || keys.some(key => !['id', 'sceneId', 'text', 'offset', 'coreStart', 'coreEnd'].includes(key))
          || job.sceneId !== sceneId || typeof job.id !== 'string' || !/^[A-Za-z0-9:_-]{1,100}$/.test(job.id)
          || typeof job.text !== 'string' || job.text.length > (input.checkScope === 'style' ? STYLE_PIECE_MAX_UNITS : 11_000)
          || !Number.isSafeInteger(job.offset) || job.offset < 0 || job.offset > 100_000_000
          || !Number.isSafeInteger(job.coreStart) || job.coreStart < 0 || job.coreStart > job.text.length
          || !Number.isSafeInteger(job.coreEnd) || job.coreEnd < job.coreStart || job.coreEnd > job.text.length;
      }) || new Set(input.jobs.map(job => job.id)).size !== input.jobs.length) {
        return json(res, 400, { error: 'Ungültige Sprachprüfungsfenster.' });
      }
      if (input.checkScope === 'style' && input.jobs.reduce((sum, job) => sum + job.text.length, 0) > STYLE_PIECE_MAX_UNITS) {
        return json(res, 400, { error: 'Ungültige Sprachprüfungsfenster.' });
      }
      const snapshot = state;
      const project = snapshot.project;
      const settings = normalizeLanguageSettings(input.settings);
      const lexiconSource = {
        projectId: project.id,
        world: (project.world ?? []).map(entry => ({
          title: entry.title, aliases: entry.aliases ?? '', category: entry.category,
          kind: entry.kind, plural: entry.plural, forms: entry.forms
        })),
        personalWords: project.personalWords ?? [],
        dictionaries: (project.dictionaries ?? []).map(dictionary => ({ words: dictionary.words ?? [] }))
      };
      browserLanguageHost ??= createBrowserLanguageHost({ sourceRoot: root });
      const controller = new AbortController();
      const abort = () => controller.abort();
      req.once('aborted', abort);
      res.once('close', () => { if (!res.writableEnded) abort(); });
      const settingsIdentity = createHash('sha256').update(JSON.stringify(settings)).digest('hex').slice(0, 24);
      const configurationKey = `${project.id}:${snapshot.version}:${input.configurationId}:${input.language}:${settingsIdentity}`;
      try {
        const result = await browserLanguageHost.checkBatch({
          configurationId: input.configurationId, configurationKey, projectId: project.id, checkScope: input.checkScope,
          projectRevision: input.projectRevision, language: project.language, settings, lexiconSource,
          jobs: input.jobs, ...(styleSession ? { styleSession } : {}), ...(input.sourceIdentity !== undefined ? { sourceIdentity: input.sourceIdentity } : {}), signal: controller.signal
        });
        if (controller.signal.aborted) return;
        if (state !== snapshot) return json(res, 409, { error: 'Das Projekt wurde während der Prüfung geändert.' });
        return json(res, 200, { sessionId, projectId: project.id, version: snapshot.version,
          configurationId: input.configurationId, projectRevision: input.projectRevision, jobs: result.jobs,
          configurationRevision: result.configurationRevision ?? null, utilityIncarnation: result.utilityIncarnation ?? null });
      } finally { req.removeListener('aborted', abort); }
    }
    if (url.pathname === '/api/language/context' && req.method === 'POST') {
      // PG-3 (G-4): ContextRequest. Die Bytegrenze gilt beim Lesen, also vor dem Parsen (CONTEXT-DATENVERTRAG §11a).
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const origin = req.headers.origin;
      const localOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      if (typeof origin !== 'string' || !localOrigins.includes(origin) || !localOrigins.includes(`http://${req.headers.host}`) || origin !== `http://${req.headers.host}`) {
        return json(res, 403, { error: 'Anfrage von einer anderen Website abgewiesen.' });
      }
      const input = await readBody(req, CONTEXT_REQUEST_LIMITS.bytes);
      if (!validateContextRequest(input).ok) return json(res, 400, { error: 'Ungültige Kontextanfrage.' });
      // Identität (SCHNITTSTELLEN.md §3): Projekt und Server-Sitzung müssen die geöffneten sein; sonst keine Weiterleitung.
      if (input.sourceIdentity.sessionEpoch !== sessionId || input.sourceIdentity.projectId !== state.project.id) {
        return json(res, 409, { error: 'Die Kontextanfrage gehört nicht zum geöffneten Projekt.' });
      }
      browserLanguageHost ??= createBrowserLanguageHost({ sourceRoot: root });
      const controller = new AbortController();
      const abort = () => controller.abort();
      req.once('aborted', abort);
      res.once('close', () => { if (!res.writableEnded) abort(); });
      try {
        const result = await browserLanguageHost.contextRequest(input, { signal: controller.signal });
        if (controller.signal.aborted) return;
        return json(res, 200, result);
      } catch (error) {
        if (error?.code === 'CONFIGURATION_CHANGED') return json(res, 409, { error: 'Die Konfiguration hat sich geändert. Lade das Projekt erneut.' });
        throw error;
      } finally { req.removeListener('aborted', abort); }
    }
    if (['/api/spell', '/api/suggest'].includes(url.pathname) && req.method === 'POST') {
      const runJob = beginBackendJob(req, res);
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      const input = await readBody(req);
      return jsonResponse(res, 200, await runJob(url.pathname === '/api/spell' ? 'spell-check' : 'spell-suggest',input), { offload: true });
    }
    if (url.pathname.startsWith('/api/export/') && ['POST', 'GET'].includes(req.method)) {
      const streamText = req.method === 'GET' && url.pathname === '/api/export/txt';
      const textJob = streamText ? requestJobId(req, res) : null;
      const runJob = streamText ? null : beginBackendJob(req, res);
      if (req.method === 'POST' && !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON erforderlich.' });
      if (req.method === 'GET' && !matchesExportRequest(url.searchParams)) return json(res, 409, { error: 'Der Roman wurde inzwischen geändert. Öffne den Export erneut.' });
      const isGet = req.method === 'GET';
      if (isGet) admission = projectMemory.begin('export', streamText ? 0 : storageInfo(state).projectBytes);
      const input = isGet ? readManuscriptQuery(url.searchParams) : await readBody(req, undefined, admitRequest('export'));
      if (!input || typeof input !== 'object' || Array.isArray(input)) return json(res, 400, { error: 'Ungültige Exportanfrage.' });
      const format = url.pathname.split('/').at(-1);
      const manuscript = manuscriptDimensions(url.pathname === '/api/export/docx' ? format : '', input);
      const project = isGet ? state.project : input.project;
      const trim = isGet ? (input.trim || undefined) : input.trim;
      if(trim!==undefined&&!['a4','a5','paperback'].includes(trim))return json(res,400,{error:'Ungültiges Dokumentlayout.'});
      const bookParagraphs = isGet ? queryBookParagraphs(url.searchParams) : input.bookParagraphs;
      if (invalidBookParagraphs(bookParagraphs)) return json(res, 400, { error: 'Ungültiger Absatzstil.' });
      const options = manuscript ? { profile: MANUSCRIPT_PROFILE, ...manuscript } : { trim, bookParagraphs };
      const result = streamText ? { extension:'txt', type:'text/plain; charset=utf-8' }
        : await runJob('make-export', { format, project, options });
      const filename = manuscript ? manuscriptFilename(project.title) : `${exportFilenameStem(project.title)}.${result.extension}`;
      const fallbackName = manuscript ? manuscriptFilename('roman') : `roman.${result.extension}`;
      const encodedName = encodeURIComponent(filename).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      const headers = { 'Content-Type': result.type, 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}` };
      if (streamText) {
        return await backendJobs.trackTextExport(textJob, async () => {
          const {textExport} = await import('./book-projection.mjs');
          const controller = new AbortController();
          const stop = () => controller.abort();
          res.once('close',stop);
          try {
            const stream = textExport(project, data => backendJobs.run('text-flow',data), {
              admit:admission.grow, signal:controller.signal,
            });
            // Validate the first output before sending headers. A failed
            // subsequent batch must abort the download rather than truncate it.
            const first = await stream.next();
            res.writeHead(200,headers);
            await pipeline((async function* () {
              if (!first.done) yield first.value;
              yield* stream;
            })(),res);
          } finally {
            res.off('close',stop);
          }
        });
      }
      headers['Content-Length'] = Buffer.byteLength(result.data);
      res.writeHead(200, headers);
      return res.end(result.data);
    }
    if (url.pathname === '/api/storage/overview' && req.method === 'GET') {
      try { return json(res, 200, await storageOverview()); } catch (error) { return storageFailure(res, error); }
    }
    if (url.pathname === '/api/backups' && req.method === 'GET') {
      const dir = path.join(dataDir, 'backups');
      let names = [];
      try { names = (await fs.readdir(dir)).filter(n => n.endsWith('.json')).sort().reverse(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      return json(res, 200, { backups: names });
    }
    if (url.pathname === '/api/backup' && req.method === 'GET') {
      const name = url.searchParams.get('name');
      if (!/^[\da-fTZ-]+\.json$/.test(name || '')) return json(res, 400, { error: 'Ungültiger Sicherungsname.' });
      const file = path.join(dataDir, 'backups', name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) return json(res, 400, { error: 'Ungültige Sicherungsdatei.' });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment' });
      await pipeline(createReadStream(file), res);
      return;
    }
    const fontAsset = /^\/fonts\/[a-z0-9-]+(?:\.woff2|-LICENSE\.txt)$/.test(url.pathname);
    // Author analysis: fixed character class, no dots except the extension, so no path can leave the two folders.
    const analysisAsset = /^\/(?:language-engine\/)?analysis\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.(?:mjs|css)$/.test(url.pathname);
    if (req.method === 'GET' && (files[url.pathname] || fontAsset || analysisAsset)) {
      const file = files[url.pathname] || (url.pathname.startsWith('/language-engine/') ? `..${url.pathname}` : url.pathname.slice(1));
      // application/wasm wird ohne Zeichensatzparameter ausgeliefert (PG-3, G-4); Text bleibt wie bisher UTF-8.
      res.writeHead(200, { 'Content-Type': path.extname(file) === '.wasm' ? types['.wasm'] : `${types[path.extname(file)]}; charset=utf-8`, 'Cache-Control': 'no-store' });
      const contents = await fs.readFile(path.join(root, 'public', file));
      if (file === 'index.html' && url.searchParams.get('desktop') === '1' && desktopEntryPresentation)
        return res.end(renderDesktopEntry(contents.toString('utf8'), desktopEntryPresentation()));
      return res.end(contents);
    }
    json(res, 404, { error: 'Nicht gefunden.' });
  } catch (error) {
    if (!req.complete) req.resume();
    if (!res.headersSent && isProjectCapacityError(error)) return storageFailure(res, projectMemory.refusal());
    if (!res.headersSent) json(res, Number.isInteger(error.statusCode) ? error.statusCode : 400, { error: error.message }); else res.end();
  } finally {
    if (admission && !req.complete) req.resume();
    admission?.release();
  }
});
server.on('connection', socket => {
  unusedConnections.add(socket);
  socket.once('close', () => unusedConnections.delete(socket));
});
export const serverReady = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => {
    port = server.address().port;
    console.log(`Writing: http://127.0.0.1:${port}\nDatenordner: ${dataDir}`);
    resolve({ url: `http://127.0.0.1:${port}`, get dataDir() { return dataDir; }, get projectId() { return state.project.id; }, get seriesId() { return state.project.series?.id ?? null; }, switchProject, replaceProjectState, runBackup, backupOnClose, holdBackups, setStorageEventListener, exportArchiveV2, get engineCovered() { return engineCoveredProjects.has(state.project.id); }, setBackupLocations: config => { setBackupLocations(config); refreshEngineCoverage().catch(() => {}); }, setSeriesRoot, setRecoveryRoot, get recoverySessionKey() { return activeRecoverySessionKey; }, get recoveryRoot() { return recoveryRoot; }, backupNow, queueOpeningBackup, close: async () => {
      let closeError = null;
      try { backupScheduler.dispose(); } catch (error) { closeError ??= error; }
      const serverClosed = new Promise((resolveClosed, rejectClosed) => server.close(error => error ? rejectClosed(error) : resolveClosed()));
      // Chromium may preconnect to the local server without sending an HTTP request.
      // These sockets never become keep-alive connections that server.close() can drain.
      for (const socket of unusedConnections) if (socket.bytesRead === 0) socket.destroy();
      try { await browserLanguageHost?.close(); } catch (error) { closeError ??= error; }
      try { await serverClosed; } catch (error) { closeError ??= error; }
      try { await Promise.allSettled([...backupsRunning]); } catch (error) { closeError ??= error; }
      try { await backupNow(); } catch (error) { closeError ??= error; }
      try { await backendJobs.close(); } catch (error) { closeError ??= error; }
      try { await closeStandaloneStorageRuntime(); } catch (error) { closeError ??= error; }
      try { await writerLock?.release(); } catch (error) { closeError ??= error; } // W7-BackupRecovery (§5.8): workers drain before the lock ends
      if (closeError) throw closeError;
    } });
  });
});
await serverReady;
