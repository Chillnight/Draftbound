// W7-BackupRecovery: background jobs of the storage worker threads (SCHNITTSTELLEN §2, §3; PLAN D9; DATENVERTRAG §6.5).
// Two worker threads: `interactive` (journal, snapshot CRUD, status) and `bulk` (backup, archive, GC, migration,
// measurement). The bulk lane runs one job at a time. The interactive lane runs at most one long job at a time, next to
// up to eight short jobs, so that a short job waits at most for one piece of a long job (B6). Jobs with the same laneKey
// never overlap, in either lane. Progress events follow SCHNITTSTELLEN §2: at most one per 100 ms and job, plus the final
// event. A job without progress for stallTimeoutMs fails with E_STORAGE_TIMEOUT and its worker is replaced; the other
// lane is not touched. Replies of the worker are checked structurally before they are used.
import { Worker, MessagePort } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { StorageError, STORAGE_ERROR_CODES } from './storage/storage-error.mjs';
import { createJournalLockHost } from './storage/worker-journal-lock.mjs';
import { RECOVERY_LIMITS, recoverySessionDirectory } from './storage/recovery-store.mjs';
import { PROCESS_STARTED_AT } from './storage/ownership.mjs';
import { isExternalizedProjectSchema } from './project.mjs';
import { isProjectCapacityError, projectCapacityBytes, projectCapacityError, projectWorkerLimits } from './storage/project-capacity.mjs';

export const STORAGE_LANES = Object.freeze(['interactive', 'bulk']);
export const STORAGE_JOB_KINDS = Object.freeze([
  'backup', 'secondary-backup', 'archive-export', 'archive-import', 'restore', 'measure', 'migration', 'gc',
  'recovery-discovery', 'snapshot-migration', 'legacy-convert',
]);
export const STORAGE_JOB_LIMITS = Object.freeze({
  progressIntervalMs: 100,
  pieceBytes: 4 * 1024 * 1024,
  interactiveShortSlots: 8,
  defaultMaxQueued: Object.freeze({ interactive: 64, bulk: 8 }),
  defaultStallTimeoutMs: 60_000,
});

const MiB = 1024 * 1024;
// The transport measures the transferred buffers plus their metadata. A staged
// restore can also carry the incomplete list from a 32 MiB backup manifest.
const projectReplyBytes = () => projectCapacityBytes() + MiB;
const stagedReplyBytes = () => projectReplyBytes() + 32 * MiB;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHASE_RE = /^[a-z-]{1,40}$/;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const isText = (value, max = 1000) => typeof value === 'string' && value.length <= max;
const isOptionalText = (value, max = 1000) => value === null || isText(value, max);
const isUuid = value => typeof value === 'string' && UUID_RE.test(value);
const isSha256 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isArchiveMissingAreas = value => isObject(value)
  && [value.attachment, value.series, value.snapshots, value.profile].every(count => isCount(count));
const entry = (kind, long, maxResultBytes, validateResult) => Object.freeze({ kind, long, maxResultBytes, validateResult });
// W7-BackupRecovery (M5-C1): the four storage areas of a location change (DATENVERTRAG §9.1).
const MIGRATION_AREA_NAMES = Object.freeze(['projects', 'backups', 'recovery', 'secondary']);

// W7-BackupRecovery: operation registry. Names match the worker's handlers (storage-worker.mjs). `kind` is the job kind of
// SCHNITTSTELLEN §2 (null: no progress events); `long` marks work that runs in pieces; `validateResult` checks the reply.
const OPERATIONS = Object.freeze({
  'conversion.inspect': entry('migration',true,32768,r=>isObject(r)&&isText(r.kind,32)),
  'conversion.inspectLocked': entry(null,true,32768,r=>isObject(r)&&isText(r.kind,32)),
  'conversion.inspectArchive': entry('migration',true,32768,r=>isObject(r)&&isText(r.kind,32)&&(r.kind==='future'||isSha256(r.identity))),
  'conversion.inspectBackup': entry('migration',true,32768,r=>isObject(r)&&isText(r.kind,32)&&(r.kind==='future'||isSha256(r.identity))),
  'conversion.importArchive': entry('migration',true,32768,r=>isObject(r)&&isText(r.directory,4096)),
  'conversion.backupCheckpoint': entry('migration',true,32768,r=>isObject(r)&&isText(r.id,200)),
  'conversion.checkpoint': entry('migration',true,32768,r=>isObject(r)&&isText(r.id,200)),
  'conversion.archiveCheckpoint': entry('migration',true,32768,r=>isObject(r)&&isText(r.id,200)),
  'conversion.run': entry('migration',true,32768,r=>isObject(r)&&isText(r.directory,4096)&&isText(r.checkpointId,200)),
  'conversion.list': entry(null,true,8*MiB,Array.isArray),
  'conversion.restore': entry('restore',true,32768,r=>isObject(r)&&isText(r.destination,4096)),
  'snapshot.list': entry(null, false, 4 * MiB, r => isObject(r) && isCount(r.generation) && isCount(r.total)
    && Array.isArray(r.entries) && r.entries.length <= 500 && isOptionalText(r.storeId, 200)),
  'snapshot.get': entry(null, false, 24 * MiB, r => isObject(r) && isText(r.id, 200) && r.bytes instanceof ArrayBuffer),
  'snapshot.ensure': entry(null, false, 1024, r => isObject(r) && isText(r.storeId, 200) && isCount(r.generation) && isCount(r.total)),
  'snapshot.createRequest': entry(null, false, MiB, r => isObject(r) && isObject(r.entry) && isCount(r.generation) && isObject(r.reminder) && isText(r.storeId, 200)),
  'snapshot.create': entry(null, false, MiB, r => isObject(r) && isObject(r.entry) && isCount(r.generation) && isObject(r.reminder)),
  'snapshot.remove': entry(null, false, MiB, r => isObject(r) && isCount(r.generation)),
  'snapshot.reminder': entry(null, false, MiB, r => isObject(r) && typeof r.show === 'boolean' && isCount(r.userSnapshots)
    && isCount(r.userCreated) && typeof r.snoozed === 'boolean' && isCount(r.generation)),
  'snapshot.capture': entry('backup', true, MiB, r => isObject(r) && isCount(r.generation) && isCount(r.entryCount)
    && (r.leaseId === null || isUuid(r.leaseId)) && (r.indexBlob === null || isObject(r.indexBlob))),
  'snapshot.releaseCapture': entry(null, false, 1024, r => isObject(r) && r.released === true),
  'snapshot.commitEmbeddedRestore': entry('snapshot-migration', true, 1024, r => isObject(r) && isCount(r.imported)),
  'snapshot.import': entry('snapshot-migration', true, 4 * MiB, r => isObject(r) && isCount(r.imported) && isCount(r.skipped)
    && Array.isArray(r.conflicts) && r.conflicts.length <= 2000),
  'project.externalize': entry('snapshot-migration', true, projectReplyBytes, r => isObject(r) && (r.status === 'current' || r.status === 'externalized')
    && isCount(r.imported) && isCount(r.skipped) && isCount(r.version) && ([1, 2].includes(r.sourceVersion) || isExternalizedProjectSchema(r.sourceVersion))
    && (r.preservedPath === null || isText(r.preservedPath, 4096)) && r.bytes instanceof ArrayBuffer),
  'archive.detect': entry(null, false, 64 * 1024, r => isObject(r) && (r.formatVersion === 1 || r.formatVersion === 2)
    && (r.marker === null || isObject(r.marker))),
  'archive.preview': entry('archive-import', false, 64 * 1024, r => isObject(r) && isObject(r.marker) && isObject(r.manifest)
    && isSha256(r.previewIdentity) && isSha256(r.manifest.contentHash) && isArchiveMissingAreas(r.manifest.missingAreas) && isCount(r.members)),
  'archive.write': entry('archive-export', true, 1024, r => isObject(r) && isText(r.path, 4096) && isCount(r.bytes) && isCount(r.members)),
  'archive.extract': entry('archive-import', true, 40 * MiB, r => isObject(r) && isObject(r.marker) && isObject(r.manifest)
    && (r.leaseId === null || isUuid(r.leaseId))),
  // W7-BackupRecovery (M3-A6R): restore transactions (DATENVERTRAG §3.3) and project archives (§7.4); bulk lane, pinned below.
  'restore.stage': entry('restore', true, stagedReplyBytes, r => isObject(r) && isText(r.restoreId, 64) && isText(r.stagingDirectory, 4096)
    && isText(r.journalFile, 4096) && isCount(r.attachments) && isCount(r.snapshots) && Array.isArray(r.incomplete)
    && (r.leaseId === null || isUuid(r.leaseId)) && r.bytes instanceof ArrayBuffer),
  'restore.run': entry('restore', true, 64 * 1024, r => isObject(r) && ['completed', 'failed', 'cancelled'].includes(r.state)),
  'restore.release': entry(null, false, 1024, r => isObject(r) && typeof r.released === 'boolean'),
  'restore.resume': entry('restore', true, 256 * 1024, r => Array.isArray(r) && r.length <= 1000
    && r.every(item => isObject(item) && isText(item.restoreId, 64))),
  'archive.exportProject': entry('archive-export', true, 64 * 1024, r => isObject(r) && isText(r.path, 4096)
    && isCount(r.bytes) && isCount(r.members) && isArchiveMissingAreas(r.missingAreas)),
  'archive.importProject': entry('archive-import', true, 40 * MiB, r => isObject(r) && ['completed', 'failed', 'cancelled'].includes(r.state)),
  // W7-BackupRecovery (M3, A6): backup runs and their bookkeeping (SCHNITTSTELLE §8; DATENVERTRAG §5). All run in the bulk lane.
  'backup.run': entry('backup', true, MiB, r => isObject(r) && ['published', 'unchanged', 'incomplete', 'failed'].includes(r.status)
    && (r.backupId === null || isUuid(r.backupId)) && isObject(r.secondary)),
  'backup.list': entry(null, false, 4 * MiB, r => Array.isArray(r) && r.length <= 2000 && r.every(item => isObject(item)
    && (item.stateId === null || isText(item.stateId, 100)) && typeof item.valid === 'boolean')),
  'backup.status': entry(null, false, MiB, r => isObject(r) && isObject(r.primary) && isObject(r.secondary)),
  'backup.resume': entry(null, false, MiB, r => isObject(r) && Array.isArray(r.actions) && r.actions.length <= 100),
  'backup.retrySecondary': entry(null, false, 64 * 1024, r => isObject(r) && typeof r.status === 'string' && Array.isArray(r.projects)),
  'backup.cleanup': entry(null, false, 64 * 1024, r => isObject(r) && isCount(r.removedTemporaries) && isCount(r.removedObjectTemporaries) && isCount(r.resumed)),
  // W7-BackupRecovery (Opus integration A4 + A1N): releases a read contract held by the bulk thread (archive extraction, capture).
  'lease.release': entry(null, false, 1024, r => isObject(r) && r.released === true),
  // W7-BackupRecovery (M3-A7, PM E24): legacy backups (DATENVERTRAG §3.1, §5.1, D13; R-64, R-95). Bulk lane only (PINNED_LANES).
  'legacy.inventory': entry(null, true, 2 * MiB, r => Array.isArray(r) && r.length <= 1000 && r.every(item => isObject(item)
    && isText(item.file, 4096) && typeof item.valid === 'boolean' && isText(item.kind, 40))),
  'legacy.preview': entry(null, true, 2 * MiB, r => isObject(r) && isText(r.title, 500) && isCount(r.version) && isCount(r.schemaVersion)
    && isText(r.createdAt, 40) && isCount(r.chapters) && isCount(r.scenes) && isCount(r.words) && isCount(r.embeddedSnapshots)
    && isCount(r.researchSources) && (r.backupReason === null || isText(r.backupReason, 100))),
  'legacy.transfer': entry('legacy-convert', true, 64 * 1024, r => isObject(r) && (r.status === 'transferred' || r.status === 'already')
    && isUuid(r.legacyId) && isUuid(r.stateId) && isSha256(r.sha256) && Array.isArray(r.incomplete) && r.incomplete.length <= 200),
  'legacy.list': entry(null, false, 2 * MiB, r => Array.isArray(r) && r.length <= 1000 && r.every(item => isObject(item)
    && isUuid(item.legacyId) && typeof item.valid === 'boolean')),
  'legacy.exportOriginal': entry(null, true, 64 * 1024, r => isObject(r) && isText(r.path, 4096) && isCount(r.bytes) && isSha256(r.sha256)),
  'objects.verify': entry(null, false, 1024, r => isObject(r) && typeof r.ok === 'boolean' && (r.ok || isText(r.code, 40))),
  'objects.gc': entry('gc', true, 1024, r => isObject(r)
    && ['removed', 'keptLeased', 'keptForeignLeases', 'keptForeign', 'bytesFreed'].every(key => isCount(r[key]))),
  'locks.list': entry(null, false, 2 * MiB, r => Array.isArray(r) && r.length <= 512 && r.every(item => isObject(item)
    && isText(item.lockId, 100) && (item.kind === 'lease' || item.kind === 'writer-lock') && typeof item.ownerState === 'string')),
  'locks.forceRelease': entry(null, false, 1024, r => isObject(r) && r.released === true && isCount(r.logSeq)),
  'state.dispose': entry(null, false, 1024, r => isObject(r) && isCount(r.disposed) && isCount(r.leasesReleased) && isCount(r.leasesFailed)),
  // W7-BackupRecovery (M2, A5): crash-recovery journal (DATENVERTRAG §6; SCHNITTSTELLE §7). Appends and marks run in the
  // interactive lane (short, so that they overtake a long job); discovery, preview, materialization, compaction and
  // discard run in the bulk lane. Large results are returned as UTF-8 JSON bytes (P-2).
  'recovery.ensureBase': entry(null, false, 4 * 1024, r => isObject(r) && typeof r.created === 'boolean' && isCount(r.baseVersion) && isCount(r.seq)),
  'recovery.append': entry(null, false, 1024, r => isObject(r) && isCount(r.seq) && r.durable === true && typeof r.duplicate === 'boolean'),
  'recovery.blob': entry(null, false, 4 * 1024, r => isObject(r) && isObject(r.blob) && isCount(r.blob.size) && Array.isArray(r.blob.chunks)),
  'recovery.markSaved': entry(null, false, 1024, r => isObject(r) && typeof r.open === 'boolean'),
  'recovery.markSeriesSaved': entry(null, false, 1024, r => isObject(r) && typeof r.open === 'boolean'),
  'recovery.discover': entry('recovery-discovery', true, 8 * MiB, r => Array.isArray(r) && r.length <= 1000
    && r.every(item => isObject(item) && isText(item.recoveryId, 200))),
  'recovery.preview': entry(null, true, 8 * MiB, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  'recovery.materialize': entry(null, true, projectReplyBytes, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  'recovery.discard': entry(null, true, 1024, r => isObject(r) && r.removed === 1),
  'recovery.compact': entry(null, true, 1024, r => isObject(r) && isCount(r.segments)),
  // W7-BackupRecovery (N-R2): the form draft is read in the bulk lane (long read, JSON bytes); the closing of the track is short.
  'recovery.readFormDraft': entry(null, true, 8 * MiB, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  'recovery.clearFormDraft': entry(null, false, 1024, r => isObject(r) && r.cleared === true),
  // W7-BackupRecovery (N-R1, SCHNITTSTELLE §13): series drafts of a session; bounded JSON previews, restores write in the worker.
  'recovery.previewSeries': entry(null, true, 2 * MiB, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  'recovery.restoreSeries': entry(null, true, 64 * 1024, r => isObject(r) && r.state === 'completed' && isText(r.targetSeriesId, 200)
    && typeof r.created === 'boolean' && isCount(r.version) && isSha256(r.contentHash)
    && (r.safetyCopy === null || (isObject(r.safetyCopy) && r.safetyCopy.location === 'library-backup' && isText(r.safetyCopy.relative, 400)
      && isSha256(r.safetyCopy.sha256)))
    && (r.seriesGeneration === null || isCount(r.seriesGeneration))),
  // N-R1 (O-1): the acknowledgement of a series track after a verified write of another world (SCHNITTSTELLE §7, journal record series-restored).
  'recovery.markSeriesRestored': entry(null, false, 1024, r => isObject(r) && typeof r.open === 'boolean'),
  'recovery.materializeProject': entry(null, true, projectReplyBytes, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  // W7-BackupRecovery (M5-C1, PM E25; DATENVERTRAG §10; SCHNITTSTELLE §11, §13): storage location changes, bulk lane only (PINNED_LANES).
  // The reply of a plan is small; migration.resume answers null when no migration journal is open.
  'migration.plan': entry('migration', true, 64 * 1024, r => isObject(r) && isUuid(r.planId) && isText(r.expiresAt, 40)
    && MIGRATION_AREA_NAMES.includes(r.area) && (r.from === null || isText(r.from, 4096)) && isText(r.to, 4096)
    && isObject(r.move) && isCount(r.move.files) && isCount(r.move.bytes) && Array.isArray(r.move.conflicts) && r.move.conflicts.length <= 1000
    && isObject(r.keep) && Array.isArray(r.hints) && r.hints.length <= 16),
  'migration.execute': entry('migration', true, 64 * 1024, r => isObject(r) && ['completed', 'failed', 'cancelled'].includes(r.state)
    && Array.isArray(r.steps) && r.steps.length <= 16),
  'migration.resume': entry('migration', true, 64 * 1024, r => r === null || (isObject(r) && ['completed', 'failed', 'cancelled'].includes(r.state)
    && Array.isArray(r.steps) && r.steps.length <= 16)),
  // W7-BackupRecovery (M5, C2m): storage measurement (SCHNITTSTELLE §10; progress kind 'measure' per §2); bulk lane only (PINNED_LANES).
  'storage.measure': entry('measure', true, 64 * 1024, r => isObject(r) && typeof r.measuredAt === 'string' && isObject(r.areas) && isObject(r.total)),
  // test operations: tests and measurement only; the integration must not expose them
  'test.echo': entry(null, false, 2 * MiB, r => isObject(r) && isCount(r.threadId)),
  'test.fail': entry(null, false, 64 * 1024, () => false),
  'test.sleep': entry('measure', true, 1024, r => isObject(r) && isCount(r.slept)),
  'test.compress': entry('measure', true, 1024, r => isObject(r) && isCount(r.plainBytes) && isCount(r.storedBytes)
    && isCount(r.pieces) && isText(r.digest, 64) && isCount(r.verifiedPieces)),
  'test.checksum': entry('measure', true, 1024, r => isObject(r) && isText(r.sha256, 64) && isCount(r.byteLength)),
  'test.bytes': entry(null, false, 2 * MiB, r => isObject(r) && r.bytes instanceof ArrayBuffer),
  'test.hang': entry(null, false, 1024, () => false),
  'test.crash': entry(null, false, 1024, () => false),
});

export const STORAGE_OPERATIONS = Object.freeze(Object.keys(OPERATIONS));

// Check in the producer too. Oversize valid data must yield a normal job error
// rather than triggering protocol recovery and terminating unrelated jobs.
function storageResultLimit(operation) {
  const limit = OPERATIONS[operation].maxResultBytes;
  return typeof limit === 'function' ? limit() : limit;
}

export function checkStorageResultBytes(operation, size, requestedLimit) {
  const max = Math.min(storageResultLimit(operation), requestedLimit ?? Infinity);
  if (typeof OPERATIONS[operation].maxResultBytes === 'function' && (!isCount(max) || !isCount(size, max)))
    throw projectCapacityError();
  if (!isCount(size, max)) throw new StorageError('E_STORAGE_LIMIT', 'Storage result exceeds its transfer limit.', {
    detail: { reason: 'result-size', size, max },
  });
}

// W7-BackupRecovery: a capture lease is a function of the worker thread that created it, so the capture, its release and
// the disposal of worker state run in the bulk lane only. Other lanes are refused with E_STORAGE_INVALID_INPUT.
// W7-BackupRecovery (Opus integration A4 + A1N): archive extraction holds a read contract too, and lock listing, forced
// release and GC may start process queries (A4 O-8), so they run in the bulk lane as well.
const PINNED_LANES = Object.freeze({ 'snapshot.capture': 'bulk', 'snapshot.releaseCapture': 'bulk', 'state.dispose': 'bulk',
  'archive.extract': 'bulk', 'lease.release': 'bulk', 'locks.list': 'bulk', 'locks.forceRelease': 'bulk', 'objects.gc': 'bulk',
  // W7-BackupRecovery (M3-A7, PM E24): legacy backups read and write whole backup files and hold read contracts: bulk lane only.
  'legacy.inventory': 'bulk', 'legacy.preview': 'bulk', 'legacy.transfer': 'bulk', 'legacy.list': 'bulk', 'legacy.exportOriginal': 'bulk',
  // W7-BackupRecovery (M2, A5): journal writes overtake long jobs in the interactive lane (P-7, DATENVERTRAG §6.5).
  'recovery.ensureBase': 'interactive', 'recovery.append': 'interactive', 'recovery.blob': 'interactive',
  'recovery.markSaved': 'interactive', 'recovery.markSeriesSaved': 'interactive', 'recovery.clearFormDraft': 'interactive', 'recovery.markSeriesRestored': 'interactive',
  'recovery.discover': 'bulk', 'recovery.preview': 'bulk', 'recovery.materialize': 'bulk', 'recovery.compact': 'bulk', 'recovery.discard': 'bulk',
  'recovery.readFormDraft': 'bulk',
  'recovery.previewSeries': 'bulk', 'recovery.restoreSeries': 'bulk', 'recovery.materializeProject': 'bulk',
  // W7-BackupRecovery (M3-A6R): restore transactions and project archives run in the bulk lane only.
  'restore.stage': 'bulk', 'restore.run': 'bulk', 'restore.release': 'bulk', 'restore.resume': 'bulk', 'archive.exportProject': 'bulk', 'archive.importProject': 'bulk',
  // W7-BackupRecovery (M3, A6): backup runs, reads of their state and secondary retries run in the bulk lane (pinned).
  'backup.run': 'bulk', 'backup.list': 'bulk', 'backup.status': 'bulk', 'backup.resume': 'bulk', 'backup.retrySecondary': 'bulk', 'backup.cleanup': 'bulk',
  // W7-BackupRecovery (M5, C2m): the measurement reads the sizes of all areas; bulk lane only.
  'storage.measure': 'bulk',
  // W7-BackupRecovery (M5-C1, PM E25): storage location changes copy, verify and switch in the bulk lane only (one job at a time).
  'migration.plan': 'bulk', 'migration.execute': 'bulk', 'migration.resume': 'bulk' });

function workerExecArgv(args) {
  const filtered = [];
  const valueOptions = new Set(['--conditions', '--import', '--require', '-r', '--loader', '--experimental-loader']);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--input-type' || arg === '-e' || arg === '--eval' || arg === '-p' || arg === '--print') {
      if (index + 1 < args.length && !args[index + 1].startsWith('-')) index++;
      continue;
    }
    if (/^--(?:input-type|eval|print)(?:=|$)/.test(arg)) continue;
    const option = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (!valueOptions.has(option)) continue;
    filtered.push(arg);
    if (arg === option && index + 1 < args.length) filtered.push(args[++index]);
  }
  return filtered;
}

const newLane = (name, maxQueued) => ({ name, maxQueued, queue: [], slot: null, activeLong: 0, activeShort: 0 });

function invalid(message, detail = {}) {
  return new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
}

// W7-BackupRecovery: keeps the detail of worker errors small and JSON-only before it reaches a caller.
function plainDetail(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, 200);
  if (depth >= 4) return null;
  if (Array.isArray(value)) return value.slice(0, 50).map(item => plainDetail(item, depth + 1));
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value).slice(0, 50)) out[key.slice(0, 64)] = plainDetail(value[key], depth + 1);
    return out;
  }
  return null;
}

function normalizeRun(operation, payload, options, { allowTestOperations = false } = {}) {
  if (options !== undefined && !isObject(options)) throw invalid('options must be an object.');
  const opts = options ?? {};
  if (!STORAGE_LANES.includes(opts.lane)) throw invalid('lane must be interactive or bulk.');
  if (typeof operation !== 'string' || !Object.hasOwn(OPERATIONS, operation)) throw invalid('Unknown storage operation.');
  // W7-BackupRecovery (M1 gate P-4, SCHNITTSTELLEN §3): test operations only with createStorageJobs({ allowTestOperations: true }).
  if (operation.startsWith('test.') && allowTestOperations !== true) throw invalid('Test operations are not available.', { operation });
  if (Object.hasOwn(PINNED_LANES, operation) && opts.lane !== PINNED_LANES[operation]) {
    throw invalid('This operation runs in its pinned lane only.', { operation, pinnedLane: PINNED_LANES[operation] });
  }
  if (payload !== undefined && !isObject(payload)) throw invalid('payload must be an object.');
  let kind = OPERATIONS[operation].kind;
  if (opts.kind !== undefined) {
    if (!STORAGE_JOB_KINDS.includes(opts.kind)) throw invalid('Unknown job kind.');
    kind = opts.kind;
  }
  const transfer = opts.transfer === undefined ? [] : opts.transfer;
  if (!Array.isArray(transfer) || !transfer.every(item => item instanceof ArrayBuffer)) throw invalid('transfer must list ArrayBuffers.');
  if (opts.laneKey !== undefined && (typeof opts.laneKey !== 'string' || opts.laneKey.length === 0 || opts.laneKey.length > 200)) {
    throw invalid('laneKey must be a short string.');
  }
  if (opts.signal !== undefined && (opts.signal === null || typeof opts.signal !== 'object'
    || typeof opts.signal.addEventListener !== 'function' || typeof opts.signal.aborted !== 'boolean')) {
    throw invalid('signal must be an AbortSignal.');
  }
  if (opts.onProgress !== undefined && typeof opts.onProgress !== 'function') throw invalid('onProgress must be a function.');
  return {
    operation,
    payload: payload ?? {},
    lane: opts.lane,
    kind,
    long: OPERATIONS[operation].long,
    laneKey: opts.laneKey ?? null,
    transfer,
    signal: opts.signal ?? null,
    onProgress: opts.onProgress ?? null,
  };
}

/**
 * W7-BackupRecovery: creates the storage job pool (SCHNITTSTELLEN §3). Returns { run, cancel, subscribe, diagnostics,
 * close }. `run` returns a promise that carries `jobId`. Waiting jobs are limited per lane (`maxQueued`); a full lane
 * rejects with E_STORAGE_BUSY before anything is changed, so no job and no transfer buffer is lost.
 */
export function createStorageJobs({
  workerURL = new URL('./storage-worker.mjs', import.meta.url),
  WorkerClass = Worker,
  lanes = {},
  stallTimeoutMs = STORAGE_JOB_LIMITS.defaultStallTimeoutMs,
  allowTestOperations = false,
} = {}) {
  const queueLimit = name => {
    const value = lanes?.[name]?.maxQueued ?? STORAGE_JOB_LIMITS.defaultMaxQueued[name];
    if (!Number.isSafeInteger(value) || value < 0 || value > 1024) throw new TypeError(`lanes.${name}.maxQueued must be between 0 and 1024`);
    return value;
  };
  if (!Number.isSafeInteger(stallTimeoutMs) || stallTimeoutMs < 10 || stallTimeoutMs > 3_600_000) {
    throw new TypeError('stallTimeoutMs must be between 10 and 3600000');
  }
  if (typeof WorkerClass !== 'function') throw new TypeError('WorkerClass must be a constructor');

  const laneState = { interactive: newLane('interactive', queueLimit('interactive')), bulk: newLane('bulk', queueLimit('bulk')) };
  const running = new Map(); // laneKey -> job
  const activeJobs = new Map(); // jobId -> job (queued or running)
  const slots = new Set();
  const retiring = new Set();
  const listeners = new Set();
  const idleWaiters = new Set();
  let closed = false;
  let closing = null;
  let peakHeapBytes = 0;
  let projectLimit;

  // ---- events (SCHNITTSTELLEN §2) ----

  function eventOf(job) {
    return {
      jobId: job.jobId,
      kind: job.kind,
      state: job.state,
      phase: job.phase,
      bytesDone: job.bytesDone,
      bytesTotal: job.bytesTotal,
      itemsDone: job.itemsDone,
      itemsTotal: job.itemsTotal,
      updatedAt: new Date(job.updatedAt).toISOString(),
      ...(job.errorCode ? { errorCode: job.errorCode } : {}),
    };
  }

  // updatedAt is the time of delivery, so that consecutive events of one job are at least one window apart.
  function deliver(job) {
    job.lastPublishedAt = Date.now();
    job.updatedAt = job.lastPublishedAt;
    const event = eventOf(job);
    for (const listener of listeners) {
      try { listener(event); } catch {}
    }
    if (job.onProgress) {
      try { job.onProgress(event); } catch {}
    }
  }

  // Throttle: at most one event per 100 ms and job; a suppressed update is delivered at the end of the window with the
  // latest state. The final event is always delivered and ends the job's events.
  function publish(job, { final = false } = {}) {
    if (job.kind === null) return;
    if (final) {
      clearTimeout(job.trailingTimer);
      job.trailingTimer = null;
      job.pending = false;
      deliver(job);
      return;
    }
    if (Date.now() - job.lastPublishedAt >= STORAGE_JOB_LIMITS.progressIntervalMs) {
      deliver(job);
      return;
    }
    job.pending = true;
    if (!job.trailingTimer) armTrailing(job);
  }

  // W7-BackupRecovery: timers may fire a few milliseconds early on Windows, so the window is checked again on firing.
  function armTrailing(job) {
    const wait = STORAGE_JOB_LIMITS.progressIntervalMs - (Date.now() - job.lastPublishedAt);
    job.trailingTimer = setTimeout(() => {
      job.trailingTimer = null;
      if (!job.pending || job.settled) return;
      if (Date.now() - job.lastPublishedAt >= STORAGE_JOB_LIMITS.progressIntervalMs) {
        job.pending = false;
        deliver(job);
      } else {
        armTrailing(job);
      }
    }, Math.max(1, wait));
  }

  // ---- scheduling ----

  let constrained = false;
  function canStart(job) {
    if (job.laneKey !== null && running.has(job.laneKey)) return false;
    const lane = job.lane;
    if (job.effectiveLong) return lane.activeLong === 0;
    return lane.activeShort < (constrained ? 1 : STORAGE_JOB_LIMITS.interactiveShortSlots);
  }

  function pump() {
    for (const lane of [laneState.interactive, laneState.bulk]) {
      let started = true;
      while (started) {
        started = false;
        const index = lane.queue.findIndex(canStart);
        if (index >= 0) {
          const [job] = lane.queue.splice(index, 1);
          start(job);
          started = true;
        }
      }
    }
    notifyIdle();
  }

  function ensureSlot(lane) {
    if (lane.slot && !lane.slot.dead) return lane.slot;
    let worker;
    try {
      worker = new WorkerClass(workerURL, {
        name: `draftbound-storage-${lane.name}`,
        resourceLimits: projectWorkerLimits(),
        execArgv: workerExecArgv(process.execArgv),
        workerData: { processStartedAt: PROCESS_STARTED_AT, parentJournalLocks: true },
      });
    } catch {
      return null;
    }
    const slot = { lane, worker, jobs: new Map(), controls: new Map(), ready: false, threadId: null, dead: false, startTimer: null };
    slot.journalLocks = createJournalLockHost();
    lane.slot = slot;
    slots.add(slot);
    worker.unref();
    // W7-BackupRecovery: a worker that never reports ready (module load hangs) is replaced after the same stall window.
    slot.startTimer = setTimeout(() => {
      slot.startTimer = null;
      retire(slot, {
        otherCode: 'E_STORAGE_TIMEOUT',
        otherMessage: 'The storage worker did not start in time.',
        otherDetail: { reason: 'startup', stallTimeoutMs },
      });
    }, stallTimeoutMs);
    worker.on('message', message => onMessage(slot, message));
    worker.on('error', error => {
      if (!isProjectCapacityError(error)) return retire(slot, { reason: 'worker-error', otherDetail: { reason: 'worker-error' } });
      const failure = projectCapacityError();
      return retire(slot, { reason: 'memory-pressure', otherCode: failure.code, otherMessage: failure.message, otherDetail: failure.detail });
    });
    worker.on('exit', code => {
      slot.journalLocks.workerExited();
      retire(slot, { reason: 'worker-exit', otherDetail: { reason: 'worker-exit', exitCode: code } });
    });
    return slot;
  }

  function start(job) {
    const lane = job.lane;
    const slot = ensureSlot(lane);
    if (!slot) {
      settle(job, { type: 'error', code: 'E_STORAGE_UNAVAILABLE', message: 'The storage worker could not start.', detail: { reason: 'worker-start-failed' } });
      return;
    }
    job.state = 'running';
    job.phase = 'starting';
    job.slot = slot;
    job.counted = job.effectiveLong ? 'long' : 'short';
    if (job.effectiveLong) lane.activeLong += 1;
    else lane.activeShort += 1;
    if (job.laneKey !== null) running.set(job.laneKey, job);
    slot.jobs.set(job.jobId, job);
    slot.worker.ref();
    if (slot.ready) armStall(job);
    job.resultLimit = storageResultLimit(job.operation);
    const message = { id: job.jobId, type: 'run', operation: job.operation, payload: job.payload, resultLimit: job.resultLimit };
    const transfer = job.transfer;
    if (job.operation.startsWith('recovery.') && (job.payload?.sessionKey || job.payload?.recoveryId)) {
      job.journalAbort = new AbortController();
      const { root, recoveryId, projectId, sessionKey } = job.payload;
      job.journalDirectories = new Set();
      for (const ref of [{ root, projectId, sessionKey }, { root, recoveryId }]) {
        if (!ref.recoveryId && !ref.sessionKey) continue;
        try { job.journalDirectories.add(recoverySessionDirectory(ref)); }
        catch { /* The normal worker validator returns the operation-specific input error. */ }
      }
    }
    publish(job);
    job.payload = null;
    job.transfer = null;
    try {
      // Job payloads can contain renderer input. Only the main process sets
      // this separate allowance, at dispatch rather than while queued.
      if (projectLimit && /^(?:restore|recovery|archive|backup|conversion|project)\./.test(job.operation)) {
        message.projectAllowance = projectLimit();
      }
      slot.worker.postMessage(message, transfer);
    } catch {
      settle(job, { type: 'error', code: 'E_STORAGE_INVALID_INPUT', message: 'The job could not be sent to the storage worker.', detail: { reason: 'not-cloneable' } });
    }
  }

  // ---- stall monitoring (SCHNITTSTELLEN §3: no progress within stallTimeoutMs) ----

  function armStall(job) {
    clearTimeout(job.stallTimer);
    job.stallTimer = setTimeout(() => {
      job.stallTimer = null;
      if (job.settled || !job.slot) return;
      retire(job.slot, {
        primaryJob: job,
        primaryCode: 'E_STORAGE_TIMEOUT',
        primaryMessage: 'The job made no progress in time.',
        primaryDetail: { reason: 'stall', stallTimeoutMs },
        otherDetail: { reason: 'worker-replaced' },
      });
    }, stallTimeoutMs);
  }

  // ---- settling and worker replacement ----

  function settle(job, outcome) {
    if (job.settled) return;
    job.settled = true;
    clearTimeout(job.stallTimer);
    job.stallTimer = null;
    if (job.onAbort) {
      job.signal.removeEventListener('abort', job.onAbort);
      job.onAbort = null;
    }
    const queueIndex = job.lane.queue.indexOf(job);
    if (queueIndex >= 0) job.lane.queue.splice(queueIndex, 1);
    const slot = job.slot;
    if (slot) {
      slot.jobs.delete(job.jobId);
      if (job.counted === 'long') job.lane.activeLong -= 1;
      else if (job.counted === 'short') job.lane.activeShort -= 1;
      job.counted = null;
      if (job.laneKey !== null && running.get(job.laneKey) === job) running.delete(job.laneKey);
      if (!slot.dead && slot.jobs.size === 0 && slot.controls.size === 0) slot.worker.unref();
    }
    job.slot = null;
    activeJobs.delete(job.jobId);
    if (outcome.type === 'result') {
      job.state = 'completed';
      job.phase = 'complete';
      job.errorCode = null;
    } else if (outcome.code === 'E_STORAGE_CANCELLED') {
      job.state = 'cancelled';
      job.phase = 'cancelled';
      job.errorCode = outcome.code;
    } else {
      job.state = 'failed';
      job.phase = outcome.code === 'E_STORAGE_TIMEOUT' ? 'timed-out' : 'failed';
      job.errorCode = outcome.code;
    }
    publish(job, { final: true });
    if (outcome.type === 'result') job.resolve(outcome.value);
    else {
      const error = new StorageError(outcome.code, outcome.message, { detail: outcome.detail });
      // A commit rename may already be in flight. Reconcile its disk state only after the worker has stopped.
      if (job.operation === 'snapshot.commitEmbeddedRestore' && slot?.retirement) slot.retirement.then(() => job.reject(error));
      else job.reject(error);
    }
    pump();
  }

  // W7-BackupRecovery: ends a worker. The primary job (if any) gets its own code; every other job of the worker fails
  // with `otherCode` (default E_STORAGE_UNAVAILABLE). Other lanes and queued jobs are not affected.
  function retire(slot, {
    primaryJob = null,
    primaryCode = 'E_STORAGE_CORRUPT',
    primaryMessage = 'The storage worker stopped.',
    primaryDetail = {},
    otherCode = 'E_STORAGE_UNAVAILABLE',
    otherMessage = 'The storage worker stopped.',
    otherDetail = { reason: 'worker-replaced' },
    reason = 'stopped',
  } = {}) {
    if (slot.retirement) return slot.retirement;
    if (slot.dead) return Promise.resolve();
    let finishRetirement;
    slot.retirement = new Promise(resolve => { finishRetirement = resolve; });
    retiring.add(slot.retirement);
    slot.dead = true;
    clearTimeout(slot.startTimer);
    slot.startTimer = null;
    slots.delete(slot);
    if (slot.lane.slot === slot) slot.lane.slot = null;
    for (const job of [...slot.jobs.values()]) {
      if (job === primaryJob) settle(job, { type: 'error', code: primaryCode, message: primaryMessage, detail: primaryDetail });
      else settle(job, { type: 'error', code: otherCode, message: otherMessage, detail: { ...otherDetail, reason: otherDetail.reason ?? reason } });
    }
    for (const control of slot.controls.values()) {
      clearTimeout(control.timer);
      control.reject(new StorageError('E_STORAGE_UNAVAILABLE', 'The storage worker stopped.', { detail: { reason: 'worker-stopped' } }));
    }
    slot.controls.clear();
    let termination;
    try {
      termination = slot.worker.terminate();
    } catch {
      termination = undefined;
    }
    pump();
    Promise.resolve(termination).catch(() => {}).then(() => slot.journalLocks.drained()).then(() => {
      retiring.delete(slot.retirement);
      finishRetirement();
    });
    return slot.retirement;
  }

  // W7-BackupRecovery: a reply that breaks the protocol makes the worker untrustworthy, so every job of that worker
  // fails with E_STORAGE_CORRUPT; the worker is replaced and the other lane is not touched.
  function protocolViolation(slot, kind) {
    retire(slot, {
      otherCode: 'E_STORAGE_CORRUPT',
      otherMessage: 'The storage worker sent an invalid response.',
      otherDetail: { reason: 'protocol', kind },
    });
  }

  // ---- replies from the worker (checked structurally, SCHNITTSTELLEN §3) ----

  function validProgress(message) {
    return typeof message.phase === 'string' && PHASE_RE.test(message.phase)
      && isCount(message.bytesDone) && (message.bytesTotal === null || isCount(message.bytesTotal))
      && isCount(message.itemsDone) && (message.itemsTotal === null || isCount(message.itemsTotal));
  }

  function sampleHeap(message) {
    if (isCount(message.workerHeapUsedBytes)) peakHeapBytes = Math.max(peakHeapBytes, message.workerHeapUsedBytes);
  }

  function onMessage(slot, message) {
    if (slot.dead) return;
    if (!isObject(message) || typeof message.type !== 'string') {
      protocolViolation(slot, 'shape');
      return;
    }
    if (message.type === 'journal-lock') {
      const job = slot.jobs.get(message.id);
      if (!(message.reply instanceof MessagePort) || !job?.journalDirectories?.has(message.directory)) {
        if (message.reply instanceof MessagePort) message.reply.close();
        protocolViolation(slot, 'journal-lock');
        return;
      }
      slot.journalLocks.acquire(message.directory, message.reply, RECOVERY_LIMITS.lockTimeoutMs, job.journalAbort);
      return;
    }
    if (message.type === 'ready') {
      if (!slot.ready && Number.isSafeInteger(message.threadId)) {
        slot.ready = true;
        clearTimeout(slot.startTimer);
        slot.startTimer = null;
        slot.threadId = message.threadId;
        sampleHeap(message);
        for (const job of slot.jobs.values()) armStall(job);
      }
      return;
    }
    sampleHeap(message);
    const id = typeof message.id === 'string' ? message.id : null;
    const job = id === null ? undefined : slot.jobs.get(id);
    const control = id === null ? undefined : slot.controls.get(id);
    if (message.type === 'progress') {
      if (!job) {
        protocolViolation(slot, 'unknown-job');
        return;
      }
      if (!validProgress(message)) {
        protocolViolation(slot, 'progress');
        return;
      }
      const enteringCommit = job.operation === 'conversion.run' && message.phase === 'commit' && job.phase !== 'commit';
      job.phase = message.phase;
      job.bytesDone = message.bytesDone;
      job.bytesTotal = message.bytesTotal;
      job.itemsDone = message.itemsDone;
      job.itemsTotal = message.itemsTotal;
      armStall(job);
      publish(job,{final:enteringCommit});
      return;
    }
    if (control) {
      clearTimeout(control.timer);
      slot.controls.delete(id);
      if (slot.jobs.size === 0 && slot.controls.size === 0) slot.worker.unref();
      if (message.type === 'result') control.resolve(message.result);
      else control.reject(new StorageError('E_STORAGE_UNAVAILABLE', 'The storage worker could not complete the request.', { detail: { reason: 'control' } }));
      return;
    }
    if (!job) {
      protocolViolation(slot, 'unknown-job');
      return;
    }
    if (message.type === 'result') {
      const op = OPERATIONS[job.operation];
      const sizeOk = isCount(message.resultBytes, job.resultLimit) &&
        (!(message.result?.bytes instanceof ArrayBuffer) || message.result.bytes.byteLength <= message.resultBytes);
      if (!sizeOk || !op.validateResult(message.result)) {
        protocolViolation(slot, 'invalid-result');
        return;
      }
      settle(job, { type: 'result', value: message.result });
      return;
    }
    if (message.type === 'error') {
      if (!STORAGE_ERROR_CODES.includes(message.code) || typeof message.message !== 'string') {
        protocolViolation(slot, 'invalid-error');
        return;
      }
      settle(job, {
        type: 'error',
        code: message.code,
        message: message.message.slice(0, 300),
        detail: plainDetail(message.detail ?? {}),
      });
      return;
    }
    protocolViolation(slot, 'unknown-type');
  }

  // ---- cancellation ----

  function cancelJob(job, reason) {
    if (job.settled) return false;
    if (job.operation === 'conversion.run' && job.phase === 'commit') return false;
    if (job.state === 'queued') {
      settle(job, { type: 'error', code: 'E_STORAGE_CANCELLED', message: 'The job was cancelled.', detail: { reason } });
      return true;
    }
    const slot = job.slot;
    job.journalAbort?.abort();
    if (slot && !slot.dead) {
      try {
        slot.worker.postMessage({ id: job.jobId, type: 'cancel' });
      } catch {
        // The stall monitor still applies if the worker does not answer.
      }
    }
    return true;
  }

  function control(slot, body, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        slot.controls.delete(id);
        reject(new StorageError('E_STORAGE_TIMEOUT', 'The storage worker did not answer the control request.', { detail: { reason: 'control' } }));
      }, timeoutMs);
      slot.controls.set(id, { resolve, reject, timer });
      slot.worker.ref();
      try {
        slot.worker.postMessage({ id, ...body });
      } catch (error) {
        slot.controls.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  function notifyIdle() {
    if (activeJobs.size > 0) return;
    for (const resolve of [...idleWaiters]) resolve();
    idleWaiters.clear();
  }

  function waitIdle(ms) {
    if (activeJobs.size === 0) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        idleWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      idleWaiters.add(done);
    });
  }

  function rejectWith(jobId, error) {
    const promise = Promise.reject(error);
    Object.defineProperty(promise, 'jobId', { value: jobId, enumerable: true });
    return promise;
  }

  // ---- public API ----

  function run(operation, payload, options = {}) {
    const jobId = randomUUID();
    let spec;
    try {
      spec = normalizeRun(operation, payload, options, { allowTestOperations });
    } catch (error) {
      return rejectWith(jobId, error);
    }
    if (closed) return rejectWith(jobId, new StorageError('E_STORAGE_UNAVAILABLE', 'The storage jobs are closed.', { detail: { reason: 'closed' } }));
    if (spec.signal?.aborted) {
      return rejectWith(jobId, new StorageError('E_STORAGE_CANCELLED', 'The job was cancelled before it started.', { detail: { reason: 'signal' } }));
    }
    const lane = laneState[spec.lane];
    const job = {
      jobId,
      operation: spec.operation,
      payload: spec.payload,
      transfer: spec.transfer,
      lane,
      laneKey: spec.laneKey,
      kind: spec.kind,
      long: spec.long,
      effectiveLong: spec.lane === 'bulk' || spec.long,
      signal: spec.signal,
      onAbort: null,
      onProgress: spec.onProgress,
      state: 'queued',
      phase: 'queued',
      bytesDone: 0,
      bytesTotal: null,
      itemsDone: 0,
      itemsTotal: null,
      errorCode: null,
      updatedAt: Date.now(),
      lastPublishedAt: 0,
      pending: false,
      trailingTimer: null,
      stallTimer: null,
      slot: null,
      counted: null,
      settled: false,
      resolve: null,
      reject: null,
    };
    if (!canStart(job) && lane.queue.length >= lane.maxQueued) {
      return rejectWith(jobId, new StorageError('E_STORAGE_BUSY', 'The storage lane is full. Try again later.', {
        detail: { lane: spec.lane, queued: lane.queue.length, maxQueued: lane.maxQueued },
      }));
    }
    const promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    Object.defineProperty(promise, 'jobId', { value: jobId, enumerable: true });
    activeJobs.set(jobId, job);
    if (spec.signal) {
      job.onAbort = () => cancelJob(job, 'signal');
      spec.signal.addEventListener('abort', job.onAbort, { once: true });
    }
    publish(job);
    lane.queue.push(job);
    pump();
    return promise;
  }

  function cancel(jobId) {
    if (typeof jobId !== 'string') return false;
    const job = activeJobs.get(jobId);
    return job ? cancelJob(job, 'api') : false;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function close({ timeoutMs = 30_000 } = {}) {
    if (closing) return closing;
    closed = true;
    closing = (async () => {
      for (const lane of [laneState.interactive, laneState.bulk]) {
        for (const job of [...lane.queue]) cancelJob(job, 'closing');
      }
      await waitIdle(timeoutMs);
      for (const job of [...activeJobs.values()]) cancelJob(job, 'closing');
      await waitIdle(Math.min(timeoutMs, 5_000));
      for (const slot of [...slots]) {
        if (!slot.dead && slot.ready) {
          try {
            await control(slot, { type: 'dispose' }, 2_000);
          } catch {
            // Best effort: the worker is stopped below and its leases expire with the owner.
          }
        }
        retire(slot, {
          primaryJob: null,
          otherCode: 'E_STORAGE_CANCELLED',
          otherMessage: 'The job was cancelled because the storage jobs closed.',
          otherDetail: { reason: 'closing' },
        });
      }
      await Promise.all([...retiring]);
      for (const lane of [laneState.interactive, laneState.bulk]) lane.slot = null;
      notifyIdle();
    })();
    return closing;
  }

  return Object.freeze({
    run,
    cancel,
    subscribe,
    close,
    prepareInteractive() {
      if (!closing && !constrained) ensureSlot(laneState.interactive);
    },
    setProjectLimit(readLimit) {
      if (typeof readLimit !== 'function') throw new TypeError('Expected project capacity supplier');
      projectLimit = readLimit;
    },
    setMemoryPressure(value) {
      if (value === constrained || closing) return;
      constrained = value;
      pump();
    },
    get diagnostics() {
      return Object.freeze({
        workers: [...slots].filter(slot => !slot.dead).length,
        queued: Object.freeze({ interactive: laneState.interactive.queue.length, bulk: laneState.bulk.queue.length }),
        peakHeapBytes,
      });
    },
  });
}
