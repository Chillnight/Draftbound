// W7-BackupRecovery: storage worker thread (SCHNITTSTELLEN §3, PLAN D9, DATENVERTRAG §6.5). Each `run` message starts one
// operation. The operations are thin adapters on the storage modules. Long work is cut into pieces of at most 4 MiB of
// synchronous work, and the thread yields to the event loop after each piece, so that other operations of this thread
// (interactive lane, B6) and `cancel` messages are handled between pieces. Messages to the main thread: ready, progress,
// result, error (SCHNITTSTELLEN §3; error = { code, message, detail }).
import { parentPort, workerData, threadId } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs/promises';
import path from 'node:path';
import { StorageError, STORAGE_ERROR_CODES } from './storage/storage-error.mjs';
import { ObjectStore, encodeObject, decodeObject } from './storage/object-store.mjs';
import { SnapshotStore } from './storage/snapshot-store.mjs';
import { requireSnapshotSchema } from './storage/snapshot-schema.mjs';
import { withWorkerJournalLock } from './storage/worker-journal-lock.mjs';
import { RecoveryStore, RECOVERY_LIMITS } from './storage/recovery-store.mjs';
import { listLocks, forceReleaseLock, WRITER_LOCK_FILE } from './storage/ownership.mjs';
import { createLivenessChecker } from './storage/liveness.mjs';
import { detectArchiveFormat, previewArchiveV2, writeArchiveV2, extractArchiveV2 } from './archive-v2.mjs';
import { externalizeProjectFile } from './storage/project-externalize.mjs';
import { BackupEngine } from './storage/backup-engine.mjs';
import { stageRestore, runRestoreTransaction, resumeRestoreTransactions, createFileLibrary, releaseRestoreLease } from './storage/restore-transaction.mjs';
import { exportArchive, importArchive } from './storage/project-archive.mjs';
import { planChange, executePlan, resumePending, preferenceSwitchArea, preferenceActivePath } from './storage/location-migration.mjs';
import { inventoryLegacy, previewLegacy, transferLegacy, listLegacy, exportLegacyOriginal } from './storage/legacy-backups.mjs';
import { measureStorage } from './storage/storage-measure.mjs';
import { inspectOpening, inspectLockedOpening, runConversion } from './storage/conversion-transaction.mjs';
import { createConversionCheckpoint, createArchiveConversionCheckpoint, listConversionCheckpoints, restoreConversionCheckpoint } from './storage/conversion-checkpoint.mjs';
import { importCheckpointArchive, inspectConversionArchive, inspectConversionBackup } from './storage/conversion-archive.mjs';

import { checkProjectCapacity, isProjectCapacityError, projectCapacityError, withProjectAllowance } from './storage/project-capacity.mjs';
import { projectForStorage, serializeProjectPayload } from './public/project-format.mjs';
import { checkStorageResultBytes } from './storage-jobs.mjs';

if (!parentPort) throw new Error('storage-worker must run inside a worker thread');


const PIECE_BYTES = 4 * 1024 * 1024;
const PROGRESS_INTERVAL_MS = 100;
const SNAPSHOT_BODY_LIMIT = 20 * 1024 * 1024;
const SNAPSHOT_INLINE_LIMIT = 256 * 1024;
const MAX_IMPORT_RECORDS = 2_000;
const MAX_LOCK_ENTRIES = 512;
const MAX_TRANSFER_BYTES = 512 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/;
const PHASE_RE = /^[a-z-]{1,40}$/;

// W7-BackupRecovery: start time of the main process, passed in by the main thread. Owner records of this process carry
// it, so the liveness checker of this thread recognises the main thread's own locks (the modules' own constant would
// differ by a few milliseconds in another thread).
const ownProcessStartedAt = typeof workerData?.processStartedAt === 'string' && !Number.isNaN(Date.parse(workerData.processStartedAt))
  ? workerData.processStartedAt : undefined;
const liveness = createLivenessChecker({ refreshIntervalMs: 10_000, ownProcessStartedAt });

const stores = new Map();   // key -> { store, directory }
const captures = new Map(); // leaseId -> { lease, directory }
const jobs = new Map();     // jobId -> { controller, lastReportAt }
const recoveryJob = new AsyncLocalStorage(); // Retain the request ID across a shared recovery store's serialized writes.
const recoveryStores = new Map(); // root + owner -> RecoveryStore (crash-recovery journal, A5)

// ---- validation of payload fields (the main thread validates the envelope only) ----

const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function objectOf(value, label) {
  if (!isObject(value)) throw invalid(`${label} must be an object.`);
  return value;
}

function textOf(value, label, max = 1000) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || value.includes('\0')) throw invalid(`${label} is invalid.`);
  return value;
}

function optionalText(value, label, max = 1000) {
  return value === undefined || value === null ? undefined : textOf(value, label, max);
}

function absolutePath(value, label) {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0') || !path.isAbsolute(value)) {
    throw invalid(`${label} must be an absolute path.`);
  }
  return value;
}

function intOf(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid(`${label} is out of range.`);
  return value;
}

function optionalInt(value, label, fallback, bounds) {
  return value === undefined || value === null ? fallback : intOf(value, label, bounds);
}

function uuidOf(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw invalid(`${label} must be a UUID.`);
  return value;
}

function optionalUuid(value) {
  return value === undefined || value === null ? null : uuidOf(value, 'hostId');
}

function hexIdOf(value, label) {
  if (typeof value !== 'string' || !HEX64_RE.test(value)) throw invalid(`${label} must be an object id.`);
  return value;
}

function restoreSafety(value) {
  if (value === undefined || value === null) return undefined;
  const safety = objectOf(value, 'safety');
  const backupId = uuidOf(safety.backupId, 'safety.backupId');
  const safetyProjectSha256 = hexIdOf(safety.safetyProjectSha256, 'safety.safetyProjectSha256');
  return async () => ({ backupId, safetyProjectSha256 });
}

function arrayOf(value, label, max) {
  if (!Array.isArray(value) || value.length > max) throw invalid(`${label} must be an array of at most ${max} items.`);
  return value;
}

// W7-BackupRecovery (M3-A7): a list of absolute folder paths from the main thread (legacy inventory).
function pathListOf(value, label, max = 256) {
  return arrayOf(value, label, max).map(item => absolutePath(item, label));
}

function bytesOf(value, label, max) {
  let view;
  if (value instanceof ArrayBuffer) view = Buffer.from(value);
  else if (ArrayBuffer.isView(value)) view = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  else throw invalid(`${label} must be bytes.`);
  if (view.length > max) throw new StorageError('E_STORAGE_LIMIT', `${label} exceeds its limit.`, { detail: { size: view.length, max } });
  return view;
}

function codeOf(value) {
  if (!STORAGE_ERROR_CODES.includes(value)) throw invalid('Unknown error code.');
  return value;
}

// ---- messages to the main thread ----

const heapUsed = () => process.memoryUsage().heapUsed;
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

function progressFields(fields = {}) {
  return {
    phase: typeof fields.phase === 'string' && PHASE_RE.test(fields.phase) ? fields.phase : 'working',
    bytesDone: count(fields.bytesDone),
    bytesTotal: fields.bytesTotal === undefined || fields.bytesTotal === null ? null : count(fields.bytesTotal),
    itemsDone: count(fields.itemsDone),
    itemsTotal: fields.itemsTotal === undefined || fields.itemsTotal === null ? null : count(fields.itemsTotal),
  };
}

// W7-BackupRecovery: progress from this thread is throttled to one message per 100 ms and job; the main thread
// throttles again before it publishes an event (SCHNITTSTELLEN §2).
function reporterFor(job) {
  return fields => {
    const now = Date.now();
    if (now - job.lastReportAt < PROGRESS_INTERVAL_MS && job.lastPhase === fields.phase) return;
    job.lastReportAt = now;
    job.lastPhase = fields.phase;
    parentPort.postMessage({ id: job.id, type: 'progress', ...progressFields(fields), workerHeapUsedBytes: heapUsed() });
  };
}

// W7-BackupRecovery: keeps only plain JSON values with bounded depth, size and count; messages stay small.
function safeDetail(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, 200);
  if (depth >= 4) return null;
  if (Array.isArray(value)) return value.slice(0, 50).map(item => safeDetail(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).slice(0, 50)) out[key.slice(0, 64)] = safeDetail(value[key], depth + 1);
    return out;
  }
  return null;
}

function errorReply(error) {
  if (isProjectCapacityError(error)) error = projectCapacityError();
  if (error instanceof StorageError) {
    return { code: error.code, message: String(error.message).slice(0, 300), detail: safeDetail(error.detail ?? {}) };
  }
  if (error instanceof TypeError || error instanceof RangeError) {
    return { code: 'E_STORAGE_INVALID_INPUT', message: 'The input is invalid.', detail: { reason: 'type' } };
  }
  return { code: 'E_STORAGE_UNAVAILABLE', message: 'The storage operation failed.', detail: { reason: 'internal', name: String(error?.name ?? 'Error').slice(0, 64) } };
}

function transferListOf(result) {
  const list = [];
  if (isObject(result)) for (const value of Object.values(result)) if (value instanceof ArrayBuffer) list.push(value);
  return list;
}

function resultBytesOf(result, transfer) {
  const buffers = transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0);
  if (result === undefined) return buffers;
  const json = JSON.stringify(result, (key, value) => (value instanceof ArrayBuffer ? undefined : value));
  return buffers + Buffer.byteLength(json ?? '', 'utf8');
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The job was cancelled.');
}

const yieldTurn = () => new Promise(resolve => setImmediate(resolve));

// W7-BackupRecovery: waits up to `ms`; an abort ends the wait at once (the caller then checks the signal).
function sleepAbortable(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

// ---- stores, leases and state (held per project directory until `state.dispose`) ----

// W7-BackupRecovery: one recovery store per recovery root and owner. The root is validated by the main process (R-10,
// checkRecoveryRoot) before it is passed in; this thread refuses only malformed paths.
function recoveryStoreFor(payload) {
  const root = absolutePath(payload.root, 'root');
  const owner = payload.owner === undefined || payload.owner === null ? null : objectOf(payload.owner, 'owner');
  const key = [root, owner?.appInstanceId ?? ''].join('\u0000');
  let store = recoveryStores.get(key);
  if (!store) {
    store = new RecoveryStore(root, {
      owner, isProcessAlive: liveness.isProcessAlive,
      withSessionLock: workerData?.parentJournalLocks ? (directory, task) => withWorkerJournalLock(parentPort, directory, task, recoveryJob.getStore()) : undefined,
    });
    recoveryStores.set(key, store);
  }
  return store;
}

// W7-BackupRecovery: large results travel as UTF-8 JSON bytes in a transferred ArrayBuffer (SCHNITTSTELLE §3, P-2).
function jsonReply(value) {
  return { bytes: new TextEncoder().encode(JSON.stringify(value)).buffer };
}

function storeFor(payload) {
  const directory = absolutePath(payload.projectDirectory, 'projectDirectory');
  const projectId = optionalText(payload.projectId, 'projectId', 100) ?? null;
  const owner = payload.owner === undefined || payload.owner === null ? null : objectOf(payload.owner, 'owner');
  const key = [directory, projectId ?? '', owner?.appInstanceId ?? ''].join('\u0000');
  let entry = stores.get(key);
  if (!entry) {
    entry = { store: new SnapshotStore(directory, { owner, projectId, isProcessAlive: liveness.isProcessAlive }), directory };
    stores.set(key, entry);
  }
  return entry.store;
}

async function openObjectStore(root, hostId) {
  const store = new ObjectStore(absolutePath(root, 'root'), { create: false, hostId, isProcessAlive: liveness.isProcessAlive });
  await store.init();
  return store;
}

// W7-BackupRecovery: asynchronous refresh of the start times of all lock owners in `root` (status and GC operations
// only; the snapshot operations use the cache and never start a process).
async function refreshOwners(root, hostId) {
  const seen = await listLocks(root, { hostId, isProcessAlive: () => true });
  await liveness.refresh(seen.map(entry => entry.owner?.pid).filter(pid => Number.isSafeInteger(pid)));
}

function relabelOwnState(entry) {
  const owner = entry.owner;
  if (entry.ownerState === 'alive-local' && ownProcessStartedAt !== undefined && owner && owner.pid === process.pid
    && owner.processStartedAt === ownProcessStartedAt) {
    return { ...entry, ownerState: 'self' };
  }
  return entry;
}

// W7-BackupRecovery (Opus integration A4 + A1N): releases any read contract this thread holds (capture or archive extraction).
async function releaseHeldLease(payload) {
  const leaseId = uuidOf(payload.leaseId, 'leaseId');
  const entry = captures.get(leaseId);
  if (!entry) throw new StorageError('E_STORAGE_NOT_FOUND', 'The read contract is not held by this worker.');
  captures.delete(leaseId);
  await entry.lease.release();
  return { released: true };
}

async function releaseState(directory) {
  let disposed = 0;
  let leasesReleased = 0;
  let leasesFailed = 0;
  for (const [leaseId, entry] of [...captures]) {
    if (directory !== null && entry.directory !== directory) continue;
    captures.delete(leaseId);
    try {
      await entry.lease.release();
      leasesReleased += 1;
    } catch {
      leasesFailed += 1;
    }
  }
  for (const [key, entry] of [...stores]) {
    if (directory !== null && entry.directory !== directory) continue;
    stores.delete(key);
    disposed += 1;
  }
  return { disposed, leasesReleased, leasesFailed };
}

function recordFromBytes(value) {
  const bytes = bytesOf(value, 'bytes', SNAPSHOT_BODY_LIMIT);
  let record;
  try {
    record = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw invalid('The snapshot body is not valid JSON.');
  }
  return objectOf(record, 'record');
}

function recordFromPayload(payload) {
  if (payload.bytes !== undefined) return recordFromBytes(payload.bytes);
  const record = objectOf(payload.record, 'record');
  if (JSON.stringify(record).length > SNAPSHOT_INLINE_LIMIT) throw invalid('Inline snapshot records are limited to 256 KiB; send bytes instead.');
  return record;
}

async function* recordStream(records) {
  for (const record of records) yield objectOf(record, 'record');
}

// W7-BackupRecovery (M3, A6): one backup engine per location set, status file and owner (the owner comes from the main process).
const backupEngines = new Map();

function backupEngineFor(payload) {
  const primaryRoot = absolutePath(payload.primaryRoot, 'primaryRoot');
  const secondaryRoot = payload.secondaryRoot === undefined || payload.secondaryRoot === null ? null : absolutePath(payload.secondaryRoot, 'secondaryRoot');
  const statusFile = absolutePath(payload.statusFile, 'statusFile');
  const owner = objectOf(payload.owner, 'owner');
  const key = [primaryRoot, secondaryRoot ?? '', statusFile, owner.appInstanceId ?? ''].join('\u0000');
  let engine = backupEngines.get(key);
  if (engine === undefined) {
    engine = new BackupEngine({
      primaryRoot, secondaryRoot, statusFile, owner, isProcessAlive: liveness.isProcessAlive,
    });
    backupEngines.set(key, engine);
  }
  return engine;
}

// W7-BackupRecovery (M3, A6): byte fields of a capture travel as transferred ArrayBuffers (SCHNITTSTELLE §8, PLAN D7).
function bytesFromPayload(value, label) {
  if (value === undefined || value === null) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw invalid(`${label} must be bytes.`);
}

function captureFromPayload(value) {
  const capture = objectOf(value, 'capture');
  const profile = objectOf(capture.profile, 'profile');
  const series = capture.series === undefined || capture.series === null ? null : objectOf(capture.series, 'series');
  return {
    projectId: capture.projectId,
    projectRevision: capture.projectRevision,
    projectBytes: bytesFromPayload(capture.projectBytes, 'projectBytes'),
    projectDirectory: capture.projectDirectory,
    snapshots: capture.snapshots === undefined || capture.snapshots === null ? null : objectOf(capture.snapshots, 'snapshots'),
    series: series === null ? null : { seriesId: series.seriesId, version: series.version, bytes: bytesFromPayload(series.bytes, 'series.bytes') },
    profile: { included: profile.included, bytes: bytesFromPayload(profile.bytes, 'profile.bytes'), profileHash: profile.profileHash ?? null },
  };
}

// W7-BackupRecovery (M5-C1, PM E25): storage location changes (DATENVERTRAG §10). The worker plans, copies, verifies and cleans up;
// the switch is an atomic merge into the preferences file named by the main process. The main process holds the area while a
// migration job runs (no new jobs of the area, running ones finished), because this thread cannot pause other threads.
const MIGRATION_AREA_LIST = Object.freeze(['projects', 'backups', 'recovery', 'secondary']);

function migrationArea(value) {
  if (!MIGRATION_AREA_LIST.includes(value)) throw invalid('area is unknown.', { reason: 'area' });
  return value;
}

function optionalAbsolute(value, label) {
  return value === undefined || value === null ? null : absolutePath(value, label);
}

// The folders the main process resolves the locations against (DATENVERTRAG §9.1); each one is an absolute path or absent.
function resolveOptionsFromPayload(value) {
  if (value === undefined || value === null) return {};
  const source = objectOf(value, 'resolve');
  const out = {};
  for (const key of ['documentsDir', 'localAppData', 'installDir', 'libraryRoot']) {
    if (source[key] !== undefined && source[key] !== null) out[key] = absolutePath(source[key], `resolve.${key}`);
  }
  if (source.programRoots) out.programRoots = arrayOf(source.programRoots, 'resolve.programRoots', 3)
    .map(root => absolutePath(root, 'resolve.programRoots'));
  if (source.removableRoots !== undefined && source.removableRoots !== null) {
    out.removableRoots = arrayOf(source.removableRoots, 'resolve.removableRoots', 26).map(root => absolutePath(root, 'resolve.removableRoots'));
  }
  return out;
}

function migrationOptions(payload) {
  const owner = payload.owner === undefined || payload.owner === null ? null : objectOf(payload.owner, 'owner');
  const resolve = resolveOptionsFromPayload(payload.resolve);
  return {
    owner,
    isProcessAlive: liveness.isProcessAlive,
    now: Date.now,
    primaryRoot: optionalAbsolute(payload.primaryRoot, 'primaryRoot'),
    secondaryRoot: optionalAbsolute(payload.secondaryRoot, 'secondaryRoot'),
    installDir: resolve.installDir ?? null,
    programRoots: resolve.programRoots,
    removableRoots: resolve.removableRoots ?? [],
  };
}

function planFromPayload(value) {
  const plan = objectOf(value, 'plan');
  return {
    planId: uuidOf(plan.planId, 'planId'),
    area: migrationArea(plan.area),
    from: optionalAbsolute(plan.from, 'plan.from'),
    to: absolutePath(plan.to, 'plan.to'),
    expiresAt: textOf(plan.expiresAt, 'plan.expiresAt', 40),
  };
}

// ---- operations (names match STORAGE_OPERATIONS in storage-jobs.mjs) ----

async function refreshConversionWriter(directory) {
  const marker=path.join(directory,WRITER_LOCK_FILE);
  const stat=await fs.lstat(marker).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(!stat?.isFile()||stat.size>8192)return;
  let owner;try{owner=JSON.parse(await fs.readFile(marker,'utf8')).owner;}catch{return;}
  if(Number.isSafeInteger(owner?.pid))await liveness.refresh([owner.pid]);
}
function conversionOptions(payload,context) {
  const options={signal:context.signal,onProgress:context.report,isProcessAlive:liveness.isProcessAlive,refreshWriter:refreshConversionWriter,
    enforceFullProject:payload.enforceFullProject===true,
    allowPartialRecovery:payload.allowPartialRecovery===true && payload.mode==='import-copy'};
  if (payload.maxProjectBytes !== undefined) options.maxProjectBytes = intOf(payload.maxProjectBytes, 'maxProjectBytes');
  for(const name of ['directory','logicalBookDirectory','libraryRoot','backupRoot','destination','destinationLibraryRoot','archivePath','recoveryRoot','root']) {
    if(payload[name]!=null)options[name]=absolutePath(payload[name],name);
  }
  for(const name of ['owner','plan','mode','title','id','projectId','stateId','sourceSchema','targetSchema','expectedSha256'])
    if(payload[name]!==undefined)options[name]=payload[name];
  return options;
}

function unsupportedConversionInput(error) {
  if(error.code!=='E_STORAGE_UNSUPPORTED_VERSION')throw error;
  return {kind:'future', reason:'project-schema-newer', code:error.code, ...error.detail};
}

const handlers = {
  'conversion.inspect': (payload,context)=>inspectOpening({ ...conversionOptions(payload,context), editorPreflight:payload.editorPreflight === true }),
  'conversion.inspectLocked': (payload,context)=>inspectLockedOpening({ ...conversionOptions(payload,context), editorPreflight:payload.editorPreflight === true }),
  'conversion.inspectArchive': (payload,context)=>inspectConversionArchive(conversionOptions(payload,context)).catch(unsupportedConversionInput),
  'conversion.inspectBackup': (payload,context)=>inspectConversionBackup(conversionOptions(payload,context)).catch(unsupportedConversionInput),
  'conversion.backupCheckpoint': (payload,context)=>inspectConversionBackup(conversionOptions(payload,context),{checkpoint:true}),
  'conversion.checkpoint': (payload,context)=>createConversionCheckpoint(conversionOptions(payload,context)),
  'conversion.archiveCheckpoint': (payload,context)=>createArchiveConversionCheckpoint(conversionOptions(payload,context)),
  'conversion.importArchive': (payload,context)=>importCheckpointArchive(conversionOptions(payload,context)),
  'conversion.run': (payload,context)=>runConversion(conversionOptions(payload,context)),
  'conversion.list': payload=>listConversionCheckpoints({backupRoot:absolutePath(payload.backupRoot,'backupRoot')}),
  'conversion.restore': (payload,context)=>restoreConversionCheckpoint(conversionOptions(payload,context)),
  'snapshot.list': payload => storeFor(payload).list({
    offset: optionalInt(payload.offset, 'offset', 0, { min: 0 }),
    limit: optionalInt(payload.limit, 'limit', 200, { min: 1, max: 500 }),
    targetId: optionalText(payload.targetId, 'targetId', 100),
    chapterId: optionalText(payload.chapterId, 'chapterId', 100),
  }),

  // W7-BackupRecovery (Opus, M1 gate P-2): the record (up to 20 MiB) travels as UTF-8 JSON bytes; the server forwards them unparsed.
  'snapshot.get': async payload => {
    const expectedStoreId = optionalText(payload.expectedStoreId, 'expectedStoreId', 200);
    const record = await storeFor(payload).get(textOf(payload.id, 'id', 200), { expectedStoreId });
    // SCHNITTSTELLEN §12/§14a: the answer names project and store.
    return { id: record.id, ...jsonReply({ ...record, projectId: payload.projectId ?? null, storeId: expectedStoreId ?? null }) };
  },

  // W7-BackupRecovery (Opus, M2 P-9): store identity of the open project (created on first use).
  'snapshot.ensure': payload => storeFor(payload).ensure(),

  // W7-BackupRecovery (Opus, M2 P-9): POST /api/snapshots body (≤ 20 MiB) as bytes; parsed and bound here, never in the server thread.
  'snapshot.createRequest': async payload => {
    const bytes = bytesOf(payload.body, 'body', SNAPSHOT_BODY_LIMIT + 64 * 1024);
    let body;
    try {
      body = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw invalid('The snapshot request is not valid JSON.');
    }
    objectOf(body, 'body');
    const store = storeFor(payload);
    const { storeId } = await store.ensure();
    if (body.sessionId !== textOf(payload.sessionId, 'sessionId', 200) || body.projectId !== textOf(payload.projectId, 'projectId', 100) || body.storeId !== storeId) {
      throw new StorageError('E_STORAGE_CONFLICT', 'The snapshot request belongs to another session, project or store.', { detail: { reason: 'binding' } });
    }
    const origin = body.origin === undefined ? 'user' : textOf(body.origin, 'origin', 40);
    const record = objectOf(body.record, 'record');
    requireSnapshotSchema(record, intOf(payload.projectSchema, 'projectSchema'));
    const created = await store.create(record, { origin, expectedProjectId: payload.projectId });
    return { entry: created.entry, generation: created.generation, reminder: created.reminder, storeId: created.storeId };
  },

  'snapshot.create': payload => storeFor(payload).create(recordFromPayload(payload), {
    origin: optionalText(payload.origin, 'origin', 40) ?? 'user',
    expectedProjectId: optionalText(payload.expectedProjectId, 'expectedProjectId', 100),
  }),

  'snapshot.remove': payload => storeFor(payload).remove(textOf(payload.id, 'id', 200), {
    expectedStoreId: optionalText(payload.expectedStoreId, 'expectedStoreId', 200),
    expectedGeneration: optionalInt(payload.expectedGeneration, 'expectedGeneration', undefined, { min: 0 }),
  }),

  'snapshot.reminder': payload => storeFor(payload).reminderAction(textOf(payload.action, 'action', 20)),

  'snapshot.capture': async (payload, context) => {
    const owner = objectOf(payload.owner, 'owner');
    const captured = await storeFor(payload).capture({ signal: context.signal, owner });
    let leaseId = null;
    if (captured.lease) {
      leaseId = randomUUID();
      captures.set(leaseId, { lease: captured.lease, directory: absolutePath(payload.projectDirectory, 'projectDirectory') });
    }
    const { lease: _lease, ...rest } = captured;
    return { ...rest, leaseId };
  },

  'snapshot.releaseCapture': payload => releaseHeldLease(payload),

  'lease.release': payload => releaseHeldLease(payload),

  'snapshot.commitEmbeddedRestore': payload => {
    const records = arrayOf(payload.records, 'records', MAX_IMPORT_RECORDS);
    const previousText = textOf(payload.previousText, 'previousText', Number.MAX_SAFE_INTEGER);
    checkProjectCapacity(Buffer.byteLength(previousText));
    const staging = payload.stageId === undefined ? {} : {
      stageId: uuidOf(payload.stageId, 'stageId'),
      stagedRevision: objectOf(payload.stagedRevision, 'stagedRevision'),
      writer: objectOf(payload.owner, 'owner'),
    };
    return storeFor(payload).commitEmbeddedRestore(records, { previousText, legacyBackup: payload.legacyBackup === true, ...staging });
  },

  'snapshot.import': async payload => {
    const records = arrayOf(payload.records, 'records', MAX_IMPORT_RECORDS);
    const result = await storeFor(payload).importRecords(recordStream(records), {
      origin: optionalText(payload.origin, 'origin', 40) ?? 'user',
      migratedFrom: optionalText(payload.migratedFrom, 'migratedFrom', 200),
    });
    return { imported: result.imported, skipped: result.skipped, conflicts: result.conflicts };
  },

  // W7-BackupRecovery (Opus, M2 P-1): transaction schema 2 -> 3 (DATENVERTRAG §1.5); the caller holds the project writer lock.
  // The envelope travels as UTF-8 JSON bytes in a transferred ArrayBuffer (P-2).
  'project.externalize': async payload => {
    const projectDirectory = absolutePath(payload.projectDirectory, 'projectDirectory');
    const owner = payload.owner === undefined || payload.owner === null ? null : objectOf(payload.owner, 'owner');
    const maxProjectBytes = payload.maxProjectBytes === undefined ? undefined : intOf(payload.maxProjectBytes, 'maxProjectBytes');
    const result = await externalizeProjectFile(projectDirectory, { owner, isProcessAlive: liveness.isProcessAlive, maxProjectBytes });
    const text = serializeProjectPayload(result.envelope);
    checkProjectCapacity(Buffer.byteLength(text), maxProjectBytes);
    const bytes = new TextEncoder().encode(text);
    return {
      status: result.status, imported: result.imported, skipped: result.skipped, preservedPath: result.preservedPath,
      sourceVersion: result.sourceVersion, version: result.envelope.version,
      bytes: bytes.buffer,
    };
  },

  // W7-BackupRecovery (M3-A7, PM E24): legacy backups (DATENVERTRAG §3.1, §5.1, D13). The transfer needs the confirmation token of the
  // main process; the original file is only read, and the stored copy is returned byte for byte by legacy.exportOriginal.
  'legacy.inventory': (payload, context) => inventoryLegacy({
    projectDirectories: pathListOf(payload.projectDirectories, 'projectDirectories'),
    sessionDirectories: pathListOf(payload.sessionDirectories, 'sessionDirectories'),
    signal: context.signal,
  }),
  'legacy.preview': (payload, context) => previewLegacy(absolutePath(payload.file, 'file'), { signal: context.signal }),
  'legacy.transfer': (payload, context) => transferLegacy({
    file: absolutePath(payload.file, 'file'),
    backupRoot: absolutePath(payload.backupRoot, 'backupRoot'),
    owner: objectOf(payload.owner, 'owner'),
    isProcessAlive: liveness.isProcessAlive,
    confirmToken: textOf(payload.confirmToken, 'confirmToken', 500),
    signal: context.signal,
  }),
  'legacy.list': payload => listLegacy(absolutePath(payload.backupRoot, 'backupRoot'), textOf(payload.projectId, 'projectId', 100)),
  'legacy.exportOriginal': (payload, context) => exportLegacyOriginal({
    programRoots: payload.programRoots && pathListOf(payload.programRoots,'programRoots'),
    backupRoot: absolutePath(payload.backupRoot, 'backupRoot'),
    projectId: textOf(payload.projectId, 'projectId', 100),
    legacyId: textOf(payload.legacyId, 'legacyId', 36),
    outputFile: absolutePath(payload.outputFile, 'outputFile'),
    signal: context.signal,
  }),

  'archive.detect': payload => detectArchiveFormat(absolutePath(payload.file, 'file')),

  'archive.preview': (payload, context) => previewArchiveV2(absolutePath(payload.file, 'file'), { signal: context.signal }),

  'archive.write': async (payload, context) => {
    const store = await openObjectStore(payload.objectsRoot, null);
    return writeArchiveV2(absolutePath(payload.outputFile, 'outputFile'), {
      manifest: objectOf(payload.manifest, 'manifest'),
      store,
      app: objectOf(payload.app, 'app'),
    }, { overwriteConfirmed: payload.overwriteConfirmed === true, signal: context.signal, onProgress: context.report });
  },

  'archive.extract': async (payload, context) => {
    const staging = new ObjectStore(absolutePath(payload.stagingRoot, 'stagingRoot'), { create: true, isProcessAlive: liveness.isProcessAlive });
    await staging.init();
    // W7-BackupRecovery (Opus integration A4 + A1N): the read contract that protects the extracted objects stays in this
    // thread; the caller gets its id and releases it with lease.release after the restore commit.
    const { protect, ...result } = await extractArchiveV2(absolutePath(payload.file, 'file'), staging, { signal: context.signal, onProgress: context.report });
    let leaseId = null;
    if (protect) {
      leaseId = randomUUID();
      captures.set(leaseId, { lease: protect, directory: absolutePath(payload.stagingRoot, 'stagingRoot') });
    }
    return { ...result, leaseId };
  },

  // W7-BackupRecovery (M3-A6R): restore transactions (DATENVERTRAG §3.3) and project archives (§7.4). The library works on the
  // projects folder libraryRoot (createFileLibrary). The safety backup of a replace is made by the main process; its backup id
  // is passed in, and its read contract stays with the main process.
  'restore.stage': async (payload, context) => {
    if (payload.profileOnly !== undefined && typeof payload.profileOnly !== 'boolean') throw invalid('profileOnly must be a boolean.');
    const staged = await stageRestore({
      expectedManifestIdentity: payload.expectedManifestIdentity===undefined ? undefined : hexIdOf(payload.expectedManifestIdentity,'expectedManifestIdentity'),
      source: { root: absolutePath(payload.root, 'root'), projectId: textOf(payload.projectId, 'projectId', 100), stateId: uuidOf(payload.stateId, 'stateId') },
      stagingParent: absolutePath(payload.stagingParent, 'stagingParent'),
      owner: objectOf(payload.owner, 'owner'),
      isProcessAlive: liveness.isProcessAlive,
      signal: context.signal,
    });
    try {
      // Desktop restore only needs the optional profile. The verified book and
      // series stay in the staging directory for restore.run.
      const reply = { profile: staged.profile };
      if (!payload.profileOnly) {
        reply.envelope = { ...staged.envelope, project: projectForStorage(staged.envelope.project) };
        reply.seriesBible = staged.seriesBible;
      }
      return {
        restoreId: staged.restoreId, stagingDirectory: staged.stagingDirectory, journalFile: staged.journalFile,
        attachments: staged.attachments, snapshots: staged.snapshots, incomplete: staged.incomplete, leaseId: staged.leaseId,
        bytes: new TextEncoder().encode(JSON.stringify(reply)).buffer,
      };
    } catch (error) {
      if (staged.leaseId) await releaseRestoreLease(staged.leaseId).catch(() => {});
      throw error;
    }
  },

  'restore.run': async (payload, context) => runRestoreTransaction({
    enforceFullProject: payload.enforceFullProject === true,
    journalFile: absolutePath(payload.journalFile, 'journalFile'),
    mode: textOf(payload.mode, 'mode', 10),
    target: payload.target === undefined || payload.target === null ? undefined : {
      projectId: textOf(objectOf(payload.target, 'target').projectId, 'target.projectId', 100),
      directory: absolutePath(payload.target.directory, 'target.directory'),
    },
    library: createFileLibrary({ projectsRoot: absolutePath(payload.libraryRoot, 'libraryRoot') }),
    owner: objectOf(payload.owner, 'owner'),
    isProcessAlive: liveness.isProcessAlive,
    safetyBackup: restoreSafety(payload.safety),
    seriesFromBackup: payload.seriesFromBackup === true,
    conversion: payload.conversion === undefined ? undefined : (() => {
      const value=objectOf(payload.conversion,'conversion');
      return {
        backupRoot:absolutePath(value.backupRoot,'conversion.backupRoot'),
        checkpointId:hexIdOf(value.checkpointId,'conversion.checkpointId'),
        checkpointIdentity:hexIdOf(value.checkpointIdentity,'conversion.checkpointIdentity'),
        sourceIdentity:hexIdOf(value.sourceIdentity,'conversion.sourceIdentity'),
        sourceSchema:intOf(value.sourceSchema,'conversion.sourceSchema',{min:1,max:1000}),
        targetSchema:intOf(value.targetSchema,'conversion.targetSchema',{min:1,max:1000}),
      };
    })(),
    signal: context.signal,
    onProgress: context.report,
  }),

  // W7-BackupRecovery (M6, befund F2): releases the read contract of a staged restore that was not committed (idempotent).
  'restore.release': payload => releaseRestoreLease(uuidOf(payload.leaseId, 'leaseId')),

  'restore.resume': async payload => resumeRestoreTransactions(absolutePath(payload.stagingParent, 'stagingParent'), {
    enforceFullProject: payload.enforceFullProject === true,
    library: createFileLibrary({ projectsRoot: absolutePath(payload.libraryRoot, 'libraryRoot') }),
    owner: objectOf(payload.owner, 'owner'),
    isProcessAlive: liveness.isProcessAlive,
    safetyBackup: restoreSafety(payload.safety),
  }),

  'archive.exportProject': async (payload, context) => {
    const capture = objectOf(payload.capture, 'capture');
    const series = capture.series === undefined || capture.series === null ? null : objectOf(capture.series, 'capture.series');
    const profile = capture.profile === undefined || capture.profile === null ? null : objectOf(capture.profile, 'capture.profile');
    const snapshots = capture.snapshots === undefined || capture.snapshots === null ? null : objectOf(capture.snapshots, 'capture.snapshots');
    const projectBytes = bytesOf(capture.projectBytes, 'projectBytes', Number.MAX_SAFE_INTEGER);
    checkProjectCapacity(projectBytes.length);
    return exportArchive({
      capture: {
        projectDirectory: absolutePath(capture.projectDirectory, 'projectDirectory'),
        projectRevision: intOf(capture.projectRevision, 'projectRevision'),
        projectBytes,
        snapshots: snapshots === null ? null : {
          generation: intOf(snapshots.generation, 'generation'), storeId: optionalText(snapshots.storeId, 'storeId', 200),
        },
        series: series === null ? null : {
          seriesId: textOf(series.seriesId, 'series.seriesId', 100), version: intOf(series.version, 'series.version'),
          bytes: bytesOf(series.bytes, 'series.bytes', 32 * 1024 * 1024),
        },
        profile: profile === null ? null : {
          included: profile.included === true,
          bytes: profile.bytes === undefined || profile.bytes === null ? null : bytesOf(profile.bytes, 'profile.bytes', 20 * 1024 * 1024),
          profileHash: profile.profileHash ?? null,
        },
      },
      outputFile: absolutePath(payload.outputFile, 'outputFile'),
      includeProfile: payload.includeProfile !== false,
      owner: objectOf(payload.owner, 'owner'),
      isProcessAlive: liveness.isProcessAlive,
      signal: context.signal,
      onProgress: context.report,
    });
  },

  'archive.importProject': async (payload, context) => importArchive({
    enforceFullProject: payload.enforceFullProject === true,
    file: absolutePath(payload.file, 'file'),
    title: payload.title,
    expectedContentHash: payload.expectedContentHash === undefined ? undefined : hexIdOf(payload.expectedContentHash, 'expectedContentHash'),
    expectedPreviewIdentity: payload.expectedPreviewIdentity === undefined ? undefined : hexIdOf(payload.expectedPreviewIdentity, 'expectedPreviewIdentity'),
    library: createFileLibrary({ projectsRoot: absolutePath(payload.libraryRoot, 'libraryRoot') }),
    owner: objectOf(payload.owner, 'owner'),
    isProcessAlive: liveness.isProcessAlive,
    signal: context.signal,
    onProgress: context.report,
  }),

  'objects.verify': async payload => {
    const store = await openObjectStore(payload.root, optionalUuid(payload.hostId));
    return store.verify(hexIdOf(payload.id, 'id'));
  },

  'objects.gc': async (payload, context) => {
    const root = absolutePath(payload.root, 'root');
    const hostId = optionalUuid(payload.hostId);
    await refreshOwners(root, hostId);
    const store = await openObjectStore(root, hostId);
    const roots = arrayOf(payload.roots, 'roots', 1_000_000).map(id => hexIdOf(id, 'roots'));
    return store.collectGarbage({ roots, signal: context.signal, onProgress: context.report });
  },

  'locks.list': async payload => {
    const root = absolutePath(payload.root, 'root');
    const hostId = optionalUuid(payload.hostId);
    await refreshOwners(root, hostId);
    const entries = await listLocks(root, { hostId, isProcessAlive: liveness.isProcessAlive });
    if (entries.length > MAX_LOCK_ENTRIES) throw new StorageError('E_STORAGE_LIMIT', 'Too many locks to list.', { detail: { count: entries.length } });
    return entries.map(relabelOwnState);
  },

  'locks.forceRelease': async payload => {
    const root = absolutePath(payload.root, 'root');
    const expectedOwner = objectOf(payload.expectedOwner, 'expectedOwner');
    // The owner of this running process is never released. Owners of this pid are refused even when their start time
    // differs, because this thread cannot tell them apart safely (the modules would only refuse their own pid).
    if (expectedOwner.pid === process.pid) {
      throw new StorageError('E_STORAGE_BUSY', 'The lock belongs to this running process and is not released.', { detail: { reason: 'own-process' } });
    }
    if (Number.isSafeInteger(expectedOwner.pid)) await liveness.refresh([expectedOwner.pid]);
    return forceReleaseLock(root, {
      lockId: textOf(payload.lockId, 'lockId', 100),
      expectedOwner,
      expectedHeartbeatAt: textOf(payload.expectedHeartbeatAt, 'expectedHeartbeatAt', 40),
      reason: textOf(payload.reason, 'reason', 500),
      actor: objectOf(payload.actor, 'actor'),
      isProcessAlive: liveness.isProcessAlive,
    });
  },

  'state.dispose': payload => releaseState(payload.projectDirectory === undefined || payload.projectDirectory === null
    ? null : absolutePath(payload.projectDirectory, 'projectDirectory')),

  // ---- backups (W7-BackupRecovery, M3 A6; SCHNITTSTELLE §8; DATENVERTRAG §5); bulk lane, pinned in storage-jobs.mjs ----

  'backup.run': (payload, context) => {
    const projectTitle = typeof payload.projectTitle === 'string' ? payload.projectTitle : '';
    return backupEngineFor(payload).run({
      projectId: textOf(payload.projectId, 'projectId', 100),
      projectTitle,
      capture: captureFromPayload(payload.capture),
      app: payload.app == null ? undefined : objectOf(payload.app, 'app'),
      reason: textOf(payload.reason, 'reason', 40),
      signal: context.signal,
      onProgress: context.report,
    });
  },

  'backup.list': payload => backupEngineFor(payload).list(textOf(payload.projectId, 'projectId', 100), {
    location: payload.location === 'secondary' ? 'secondary' : 'primary',
  }),

  'backup.status': payload => backupEngineFor(payload).status(textOf(payload.projectId, 'projectId', 100)),

  'backup.resume': payload => backupEngineFor(payload).resume(textOf(payload.projectId, 'projectId', 100)),

  'backup.retrySecondary': (payload, context) => backupEngineFor(payload).retrySecondary({
    projectId: payload.projectId === undefined || payload.projectId === null ? null : textOf(payload.projectId, 'projectId', 100),
    signal: context.signal,
    force: payload.force === true,
  }),

  'backup.cleanup': payload => backupEngineFor(payload).cleanup(absolutePath(payload.root, 'root')),

  // ---- storage locations (W7-BackupRecovery, M5-C1; DATENVERTRAG §10; SCHNITTSTELLE §11, §13); bulk lane, pinned in storage-jobs.mjs ----

  'migration.plan': (payload, context) => planChange({
    area: migrationArea(payload.area),
    from: optionalAbsolute(payload.from, 'from'),
    to: absolutePath(payload.to, 'to'),
    context: {
      ...migrationOptions(payload),
      journalFile: absolutePath(payload.journalFile, 'journalFile'),
      signal: context.signal,
      onProgress: context.report,
    },
  }),

  'migration.execute': (payload, context) => {
    const preferencesFile = absolutePath(payload.preferencesFile, 'preferencesFile');
    const resolveOptions = resolveOptionsFromPayload(payload.resolve);
    return executePlan(planFromPayload(payload.plan), {
      ...migrationOptions(payload),
      mode: textOf(payload.mode, 'mode', 10),
      journalFile: absolutePath(payload.journalFile, 'journalFile'),
      switchArea: preferenceSwitchArea(preferencesFile, { resolveOptions }),
      readActivePath: preferenceActivePath(preferencesFile, { resolveOptions }),
      signal: context.signal,
      onProgress: context.report,
    });
  },

  'migration.resume': (payload, context) => {
    const preferencesFile = absolutePath(payload.preferencesFile, 'preferencesFile');
    const resolveOptions = resolveOptionsFromPayload(payload.resolve);
    return resumePending(absolutePath(payload.journalFile, 'journalFile'), {
      ...migrationOptions(payload),
      switchArea: preferenceSwitchArea(preferencesFile, { resolveOptions }),
      readActivePath: preferenceActivePath(preferencesFile, { resolveOptions }),
      signal: context.signal,
      onProgress: context.report,
    });
  },

  // ---- crash-recovery journal (W7-BackupRecovery, M2 A5; SCHNITTSTELLE §7; DATENVERTRAG §6) ----

  'recovery.ensureBase': payload => recoveryStoreFor(payload).ensureBase({
    verifiedOpening: payload.verifiedOpening,
    expectedDigest: optionalText(payload.expectedDigest, 'expectedDigest', 96) ?? undefined,
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    projectFile: absolutePath(payload.projectFile, 'projectFile'),
    expectedVersion: intOf(payload.expectedVersion, 'expectedVersion', { min: 0 }),
    projectTitle: optionalText(payload.projectTitle, 'projectTitle', 500) ?? '',
    projectDirectory: payload.projectDirectory === undefined || payload.projectDirectory === null ? null : absolutePath(payload.projectDirectory, 'projectDirectory'),
    notice: optionalText(payload.notice, 'notice', 100) ?? null,
  }),

  'recovery.append': payload => recoveryStoreFor(payload).append({
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    clientSeq: intOf(payload.clientSeq, 'clientSeq', { min: 1 }),
    record: bytesOf(payload.record, 'record', RECOVERY_LIMITS.maxRecordBytes),
  }),

  'recovery.blob': payload => recoveryStoreFor(payload).appendBlob({
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    bytes: bytesOf(payload.bytes, 'bytes', RECOVERY_LIMITS.maxBlobBytes),
    size: intOf(payload.size, 'size', { min: 0, max: RECOVERY_LIMITS.maxBlobBytes }),
    sha256: hexIdOf(payload.sha256, 'sha256'),
    kind: textOf(payload.kind, 'kind', 40),
  }),

  'recovery.markSaved': payload => recoveryStoreFor(payload).markSaved({
    committedGraph: payload.committedGraph,
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    version: intOf(payload.version, 'version', { min: 0 }),
    generation: intOf(payload.generation, 'generation', { min: 0 }),
    projectFile: payload.projectFile === undefined || payload.projectFile === null ? null : absolutePath(payload.projectFile, 'projectFile'),
  }),

  'recovery.markSeriesSaved': payload => recoveryStoreFor(payload).markSeriesSaved({
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    seriesId: textOf(payload.seriesId, 'seriesId', 200),
    version: intOf(payload.version, 'version', { min: 0 }),
    seriesGeneration: intOf(payload.seriesGeneration, 'seriesGeneration', { min: 0 }),
  }),

  // N-R1 (O-1): acknowledges a series track after a verified write of another world (journal record series-restored); never a saved mark.
  'recovery.markSeriesRestored': payload => recoveryStoreFor(payload).markSeriesRestored({
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    seriesId: textOf(payload.seriesId, 'seriesId', 200),
    seriesGeneration: intOf(payload.seriesGeneration, 'seriesGeneration', { min: 0 }),
    restoredAs: textOf(payload.restoredAs, 'restoredAs', 200),
    contentHash: hexIdOf(payload.contentHash, 'contentHash'),
  }),

  'recovery.discover': (payload, context) => recoveryStoreFor(payload).discover({
    pendingOnly: payload.pendingOnly === true,
    cleanup: payload.cleanup && { projectId:textOf(payload.cleanup.projectId, 'projectId', 100),
      currentKey:uuidOf(payload.cleanup.currentKey, 'currentKey') },
    projectFiles: objectOf(payload.projectFiles ?? {}, 'projectFiles'),
    signal: context.signal,
  }),

  'recovery.preview': async (payload, context) => jsonReply(await recoveryStoreFor(payload).preview(
    textOf(payload.recoveryId, 'recoveryId', 200), { signal: context.signal },
  )),

  'recovery.materialize': async (payload, context) => jsonReply(await recoveryStoreFor(payload).materialize(
    textOf(payload.recoveryId, 'recoveryId', 200), { signal: context.signal },
  )),

  'recovery.discard': payload => recoveryStoreFor(payload).discard({
    projectId: textOf(payload.projectId, 'projectId', 100),
    sessionKey: uuidOf(payload.sessionKey, 'sessionKey'),
    uptoSeq: intOf(payload.uptoSeq, 'uptoSeq', { min: 0 }),
    confirmToken: optionalText(payload.confirmToken, 'confirmToken', 200) ?? null,
  }),

  'recovery.compact': payload => recoveryStoreFor(payload).compact(textOf(payload.recoveryId, 'recoveryId', 200)),

  // W7-BackupRecovery (N-R2, formatVersion 1): complete form draft (JSON bytes, like preview) and the closing of its track.
  'recovery.readFormDraft': async (payload, context) => jsonReply(await recoveryStoreFor(payload).readFormDraft({
    recoveryId: textOf(payload.recoveryId, 'recoveryId', 200), signal: context.signal,
  })),

  'recovery.clearFormDraft': payload => recoveryStoreFor(payload).clearFormDraft({
    recoveryId: textOf(payload.recoveryId, 'recoveryId', 200),
    formGeneration: intOf(payload.formGeneration, 'formGeneration', { min: 0 }),
  }),

  // ---- series drafts of a crash-recovery session (W7-BackupRecovery, N-R1; SCHNITTSTELLE §13; bulk lane, pinned in storage-jobs.mjs) ----

  // W7-BackupRecovery (N-R1): the series module is loaded with its first use, so that the worker starts as before.
  'recovery.previewSeries': async (payload, context) => jsonReply(await (await import('./storage/series-restore.mjs')).previewSeriesDraft({
    store: recoveryStoreFor(payload),
    libraryRoot: payload.libraryRoot === undefined || payload.libraryRoot === null ? null : absolutePath(payload.libraryRoot, 'libraryRoot'),
    recoveryId: textOf(payload.recoveryId, 'recoveryId', 200),
    seriesId: textOf(payload.seriesId, 'seriesId', 200),
    offset: optionalInt(payload.offset, 'offset', 0, { min: 0, max: Number.MAX_SAFE_INTEGER }),
    limit: optionalInt(payload.limit, 'limit', 50, { min: 1, max: 100 }),
    targetSeriesId: payload.targetSeriesId === undefined || payload.targetSeriesId === null ? null : textOf(payload.targetSeriesId, 'targetSeriesId', 100),
    signal: context.signal,
  })),

  'recovery.restoreSeries': async (payload, context) => (await import('./storage/series-restore.mjs')).restoreSeriesDraft({
    store: recoveryStoreFor(payload),
    libraryRoot: payload.libraryRoot === undefined || payload.libraryRoot === null ? null : absolutePath(payload.libraryRoot, 'libraryRoot'),
    safetyRoot: payload.safetyRoot === undefined || payload.safetyRoot === null ? null : absolutePath(payload.safetyRoot, 'safetyRoot'),
    recoveryId: textOf(payload.recoveryId, 'recoveryId', 200),
    seriesId: textOf(payload.seriesId, 'seriesId', 200),
    journalGeneration: intOf(payload.journalGeneration, 'journalGeneration', { min: 0 }),
    baseSeriesVersion: payload.baseSeriesVersion === undefined || payload.baseSeriesVersion === null ? null : intOf(payload.baseSeriesVersion, 'baseSeriesVersion', { min: 0 }),
    contentHash: hexIdOf(payload.contentHash, 'contentHash'),
    mode: textOf(payload.mode, 'mode', 20),
    targetSeriesId: payload.targetSeriesId === undefined || payload.targetSeriesId === null ? null : textOf(payload.targetSeriesId, 'targetSeriesId', 100),
    confirmed: payload.confirmed === true,
    requestId: textOf(payload.requestId, 'requestId', 100),
    signal: context.signal,
  }),

  // Same journal read as recovery.materialize, but the series values stay in this thread (N-R1): the main process receives the
  // project envelope, the form, the tracks and the series ids only.
  'recovery.materializeProject': async (payload, context) => {
    const materialized = await recoveryStoreFor(payload).materialize(textOf(payload.recoveryId, 'recoveryId', 200), { signal: context.signal });
    return jsonReply({
      ...materialized,
      series: (Array.isArray(materialized.series) ? materialized.series : []).map(({ seriesId, baseSeriesVersion }) => ({ seriesId, baseSeriesVersion })),
    });
  },

  // ---- storage measurement (W7-BackupRecovery, M5 C2m; SCHNITTSTELLE §10, §14a); bulk lane, pinned in storage-jobs.mjs ----

  'storage.measure': (payload, context) => measureStorage({
    areas: objectOf(payload.areas, 'areas'),
    previous: payload.previous ?? null,
    keys: payload.keys,
    signal: context.signal,
    onProgress: context.report,
  }),

  // ---- test operations (tests and measurement only; the integration must not expose them) ----

  'test.echo': payload => ({ value: payload.value, threadId }),

  'test.fail': payload => {
    throw new StorageError(codeOf(payload.code), 'Test failure.', { detail: safeDetail(payload.detail ?? {}) });
  },

  'test.sleep': async (payload, context) => {
    const ms = intOf(payload.ms, 'ms', { min: 0, max: 60_000 });
    const steps = intOf(payload.steps, 'steps', { min: 1, max: 10_000 });
    for (let step = 1; step <= steps; step += 1) {
      throwIfCancelled(context.signal);
      await sleepAbortable(ms / steps, context.signal);
      context.report({ phase: 'sleeping', itemsDone: step, itemsTotal: steps });
    }
    throwIfCancelled(context.signal);
    return { slept: ms };
  },

  'test.compress': async (payload, context) => {
    const totalBytes = intOf(payload.totalBytes, 'totalBytes', { min: 0, max: MAX_TRANSFER_BYTES });
    const pieceBytes = optionalInt(payload.pieceBytes, 'pieceBytes', PIECE_BYTES, { min: 1024, max: PIECE_BYTES });
    const seed = optionalInt(payload.seed, 'seed', 0x2026, { min: 0, max: 0xffffffff });
    const codec = payload.codec === 'deflate-raw' ? 'deflate-raw' : 'brotli';
    const itemsTotal = Math.ceil(totalBytes / pieceBytes);
    const digest = createHash('sha256');
    let plainBytes = 0;
    let storedBytes = 0;
    let pieces = 0;
    while (plainBytes < totalBytes) {
      throwIfCancelled(context.signal);
      const length = Math.min(pieceBytes, totalBytes - plainBytes);
      const piece = syntheticPiece(seed, pieces, length);
      digest.update(piece);
      const file = encodeObject(piece, { codec });
      storedBytes += file.length;
      const restored = decodeObject(file);
      if (!restored.equals(piece)) throw new StorageError('E_STORAGE_CORRUPT', 'A piece differs after decoding.', { detail: { piece: pieces } });
      plainBytes += length;
      pieces += 1;
      context.report({ phase: 'compressing', bytesDone: plainBytes, bytesTotal: totalBytes, itemsDone: pieces, itemsTotal });
      await yieldTurn();
    }
    return { plainBytes, storedBytes, pieces, digest: digest.digest('hex'), verifiedPieces: pieces };
  },

  'test.checksum': async (payload, context) => {
    const bytes = bytesOf(payload.bytes, 'bytes', MAX_TRANSFER_BYTES);
    const hash = createHash('sha256');
    for (let offset = 0; offset < bytes.length; offset += PIECE_BYTES) {
      throwIfCancelled(context.signal);
      hash.update(bytes.subarray(offset, offset + PIECE_BYTES));
      context.report({ phase: 'hashing', bytesDone: Math.min(offset + PIECE_BYTES, bytes.length), bytesTotal: bytes.length });
      await yieldTurn();
    }
    return { sha256: hash.digest('hex'), byteLength: bytes.length };
  },

  'test.bytes': payload => {
    const size = intOf(payload.size, 'size', { min: 0, max: 1024 * 1024 });
    const seed = intOf(payload.seed ?? 0, 'seed', { min: 0, max: 255 });
    const out = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) out[index] = (index * 31 + seed) & 255;
    return { bytes: out.buffer };
  },

  'test.hang': () => new Promise(() => {}),

  'test.crash': payload => {
    process.exit(optionalInt(payload.code, 'code', 7, { min: 0, max: 255 }));
  },
};

// W7-BackupRecovery: deterministic synthetic text (ASCII words), so that compression works on realistic input.
const WORDS = ['Nebel', 'Hafen', 'Schiff', 'Stadt', 'Licht', 'Wind', 'Stein', 'Weg', 'Tor', 'Brücke', 'Turm', 'Zeit', 'Stimme',
  'Schatten', 'Morgen', 'Abend', 'Fluss', 'Wald', 'Feld', 'Glocke', 'Brief', 'Kapitel', 'Szene', 'Straße', 'Dorf', 'Mond',
  'Salz', 'Eisen', 'Seil', 'Kerze', 'Tinte', 'Wort'].map(word => Buffer.from(word.replace('ü', 'ue').replace('ß', 'ss'), 'latin1'));

function syntheticPiece(seed, index, length) {
  const out = Buffer.allocUnsafe(length);
  let state = ((seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0) || 0x2026;
  let position = 0;
  while (position < length) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    const word = WORDS[state % WORDS.length];
    for (let k = 0; k < word.length && position < length; k += 1) out[position++] = word[k];
    if (position < length) out[position++] = (state >>> 8) % 7 === 0 ? 0x0a : 0x20;
  }
  return out;
}

// ---- job execution ----

async function runJob(id, operation, payload, resultLimit) {
  const job = { id, controller: new AbortController(), lastReportAt: 0 };
  jobs.set(id, job);
  try {
    if (typeof operation !== 'string' || !Object.hasOwn(handlers, operation)) throw invalid('Unknown operation.', { reason: 'unknown-operation' });
    const result = await handlers[operation](objectOf(payload ?? {}, 'payload'), {
      signal: job.controller.signal,
      report: reporterFor(job),
    });
    const transfer = transferListOf(result);
    const resultBytes = resultBytesOf(result, transfer);
    try {
      checkStorageResultBytes(operation, resultBytes, resultLimit);
    } catch (error) {
      if (operation === 'restore.stage' && result.leaseId) await releaseRestoreLease(result.leaseId).catch(() => {});
      throw error;
    }
    parentPort.postMessage({
      id, type: 'result', result, resultBytes, workerHeapUsedBytes: heapUsed(),
    }, transfer);
  } catch (error) {
    try {
      parentPort.postMessage({ id, type: 'error', ...errorReply(error), workerHeapUsedBytes: heapUsed() });
    } catch {
      // The reply itself is plain JSON; nothing else can be reported from this job.
    }
  } finally {
    jobs.delete(id);
  }
}

async function disposeRequest(id, directory) {
  try {
    const result = await releaseState(directory);
    parentPort.postMessage({ id, type: 'result', result, resultBytes: resultBytesOf(result, []), workerHeapUsedBytes: heapUsed() });
  } catch (error) {
    parentPort.postMessage({ id, type: 'error', ...errorReply(error), workerHeapUsedBytes: heapUsed() });
  }
}

parentPort.on('message', message => {
  if (!isObject(message) || typeof message.id !== 'string') return;
  if (message.type === 'run') {
    const run = () => runJob(message.id, message.operation, message.payload, message.resultLimit);
    void withProjectAllowance(message.projectAllowance, () =>
      typeof message.operation === 'string' && message.operation.startsWith('recovery.')
        ? recoveryJob.run(message.id, run) : run());
    return;
  }
  if (message.type === 'cancel') {
    jobs.get(message.id)?.controller.abort();
    return;
  }
  if (message.type === 'dispose') {
    const directory = typeof message.projectDirectory === 'string' ? message.projectDirectory : null;
    void disposeRequest(message.id, directory);
  }
});

parentPort.postMessage({ type: 'ready', threadId, workerHeapUsedBytes: heapUsed() });
