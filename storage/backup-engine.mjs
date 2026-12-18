// W7-BackupRecovery: backup engine (DATENVERTRAG §3, §5; SCHNITTSTELLEN §8; PLAN D6, D7, D22 (restore is in A6R), E24).
// A backup root holds one folder per project ID (never the title, R-55). The folder is an object store (objects/, leases/, lock)
// plus states/ (published manifests), states/incomplete/ (at most one attempt), damaged/, unit.json, rotation.json (the
// publication journal) and events.log. A publication follows DATENVERTRAG §5.3: intent, objects, temporary manifest,
// verification, rename, rotation, garbage collection, clearing the intent. Every step can be resumed (§5.4). Only managed
// names are ever removed (R-25); a read contract (lease) protects a state against rotation and its objects against GC (R-61).
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry, defaultFs } from './storage-error.mjs';
import { ObjectStore, BLOB_CHUNK_BYTES } from './object-store.mjs';
import { checkCapturedSnapshotSchema } from './snapshot-schema.mjs';
import { openLog, appendRecord, readRecords, repairLog } from './framed-log.mjs';
import { isOwnerRecord, ownerState, sameOwner, listLocks, OWNERSHIP_LIMITS } from './ownership.mjs';
import { buildManifest, validateManifest, splitProject, assembleProject, checkProjectAssemblySize, semanticEqual, MANIFEST_LIMITS, STATE_REASONS } from './state-manifest.mjs';
import { isExternalizedProjectSchema, validateProject } from '../project.mjs';
import { checkFreeSpace } from './free-space.mjs';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, projectCapacityError, throwIfProjectCapacityError } from './project-capacity.mjs';

const MiB = 1024 * 1024;
const KEEP_STATES = 3;                         // DATENVERTRAG §3.1: three complete automatic states per location
const RETRY_DELAYS_MS = Object.freeze([60_000, 300_000, 900_000, 3_600_000]); // 1, 5, 15, 60 min, then hourly (R-33)
const EVENTS_KEEP = 500;                       // DATENVERTRAG §5.5: compaction keeps the newest 500 events
const EVENTS_COMPACT_AT = EVENTS_KEEP + 100;   // compaction runs when this many records are in the log
const EVENTS_MAX_BYTES = 4 * MiB;
const OBJECT_TMP_MAX_AGE_MS = 24 * 60 * 60 * 1000; // A1 rule: objects/tmp/* older than 24 h (P-5 rest)
const ATTACHMENT_LIMIT_BYTES = 50 * MiB;       // archive.mjs:14 (archiveLimits.attachmentBytes)

const PROFILE_DICTIONARY_LIMIT = 20_000;
const ATTACHMENT_NAME_RE = /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i; // archive.mjs:21, state-manifest.mjs
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const SCENE_ID_RE = /^[\w-]{1,100}$/;
const SNAPSHOT_ID_RE = /^[\w-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const STATE_NAME_RE = /^(\d{8}T\d{9}Z)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.state\.json$/;
const TMP_NAME_RE = /^\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.tmp$/;
const INDEX_FORMAT = 'draftbound-snapshot-index';
const INTENT_FORMAT = 'draftbound-backup-journal';
const UNIT_FORMAT = 'draftbound-backup-unit';
const ROOT_FORMAT = 'draftbound-backup-root';
const STATUS_FORMAT = 'draftbound-storage-status';
const INTENT_FILE = 'rotation.json';
const EVENTS_FILE = 'events.log';
const UNIT_FILE = 'unit.json';
const ROOT_FILE = 'backup-root.json';
const STATUS_VERSION = 1;
const INDEX_PATH = 'snapshots/index.json';
const SERIES_PATH = 'series/bible.json';
const PROFILE_PATH = 'profile/profile.json';
const CORE_PATH = 'project/core.json';
const metadata = createRequire(import.meta.url)('../package.json');
const APP_DEFAULT = Object.freeze({ version: metadata.version, buildRevision: metadata.draftboundBuildRevision ?? 0 });
const DAMAGED = Symbol('damaged-intent');

// W7-BackupRecovery: one active operation per location directory in this thread (E_STORAGE_BUSY otherwise).
const ACTIVE = new Set();
// W7-BackupRecovery: serialises status file updates per status file.
const STATUS_CHAINS = new Map();

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const conflict = (message, detail) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const limit = (message, detail) => new StorageError('E_STORAGE_LIMIT', message, { detail });
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');
const isAbsolutePath = value => typeof value === 'string' && value.length > 0 && !value.includes('\0') && path.isAbsolute(value);

/** W7-BackupRecovery: a source file could not be read for a backup; `reason` is the incomplete reason (DATENVERTRAG §3.1). */
class SourceReadError extends Error {
  constructor(cause, reason = null) {
    super('A source file could not be read.');
    this.name = 'SourceReadError';
    this.cause = cause;
    this.reason = reason ?? (cause?.code === 'ENOENT' ? 'missing' : 'unreadable');
  }
}

const SUPPORTED_EXTENSIONS = Object.freeze(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp']);

/**
 * W7-BackupRecovery (round 1, Opus): manifest path of an attachment reference that is incomplete. A supported name is its own path
 * (DATENVERTRAG 3.2). A reference the manifest cannot carry (other characters, other extensions, '..', drive letters) gets a stable
 * placeholder built from the SHA-256 of its text, so that validateManifest accepts the entry; such a reference is never read. The
 * research[] record in the core keeps the original name.
 */
function attachmentIncompletePath(source) {
  if (ATTACHMENT_NAME_RE.test(source)) return source;
  const dot = source.lastIndexOf('.');
  const extension = dot >= 0 ? source.slice(dot + 1).toLowerCase() : '';
  const ext = SUPPORTED_EXTENSIONS.includes(extension) ? extension : 'pdf';
  return `research/unlesbar-${sha256Hex(Buffer.from(source, 'utf8')).slice(0, 16)}.${ext}`;
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The backup was cancelled.');
}

const compactStamp = value => `${value.slice(0, 4)}${value.slice(5, 7)}${value.slice(8, 10)}T${value.slice(11, 13)}${value.slice(14, 16)}${value.slice(17, 19)}${value.slice(20, 23)}Z`;
const stateFileName = (createdAt, backupId) => `${compactStamp(createdAt)}-${backupId}.state.json`;

function checkProjectId(projectId) {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw invalid('projectId must match [\\w-]{1,100}.');
}

function retryDelayMs(attempts) {
  return RETRY_DELAYS_MS[Math.min(Math.max(attempts, 1) - 1, RETRY_DELAYS_MS.length - 1)];
}

function normalizeForCompare(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** W7-BackupRecovery: true when `a` and `b` are the same folder or one contains the other (R-34). */
function sameOrNested(a, b) {
  const x = normalizeForCompare(a);
  const y = normalizeForCompare(b);
  const inside = relative => relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  return inside(path.relative(x, y)) || inside(path.relative(y, x));
}

function sameDrive(a, b) {
  return path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();
}

function blobShapeOk(blob) {
  if (!isPlainObject(blob) || !Number.isSafeInteger(blob.size) || blob.size < 0) return false;
  if (typeof blob.sha256 !== 'string' || !HEX64_RE.test(blob.sha256) || !Array.isArray(blob.chunks)) return false;
  if (blob.chunks.length !== Math.ceil(blob.size / BLOB_CHUNK_BYTES)) return false;
  return blob.chunks.every(id => typeof id === 'string' && HEX64_RE.test(id));
}

/** W7-BackupRecovery: whole-buffer descriptor in the form of a blob (DATENVERTRAG §2.3). */
function describeBytes(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += BLOB_CHUNK_BYTES) {
    chunks.push(sha256Hex(bytes.subarray(offset, offset + BLOB_CHUNK_BYTES)));
  }
  return { size: bytes.length, sha256: sha256Hex(bytes), chunks };
}

function bytesOf(value, label) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  throw invalid(`${label} must be bytes.`);
}

function parseJsonBytes(bytes, label) {
  let text;
  try {
    text = decodeProjectText(bytes).replace(/^\uFEFF/u, '');
  } catch (cause) {
    if (isProjectCapacityError(cause)) throw cause;
    throw corrupt(`${label} is not valid UTF-8.`, { cause: String(cause?.message ?? cause) });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt(`${label} is not valid JSON.`);
  }
}

function validProfile(bytes) {
  let raw;
  try {
    raw = parseJsonBytes(bytes, 'Profile');
  } catch (error) {
    throwIfProjectCapacityError(error);
    return false;
  }
  return isPlainObject(raw) && raw.format === 'draftbound-profile' && raw.formatVersion === 1
    && Array.isArray(raw.personalDictionary) && raw.personalDictionary.length <= PROFILE_DICTIONARY_LIMIT
    && raw.personalDictionary.every(word => typeof word === 'string' && word.length <= 100)
    && (raw.uiLanguage === 'de' || raw.uiLanguage === 'en') && (raw.theme === 'dark' || raw.theme === 'light');
}

async function readAt(handle, buffer, length, position) {
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done;
}

/**
 * W7-BackupRecovery: first reading of an attachment (DATENVERTRAG §3.2, R-07): the file is hashed in 4 MiB pieces and checked
 * against its size and modification time before and after (as archive.mjs does). Returns { state, size, sha256, chunks }.
 */
async function describeFile(file, ops, signal) {
  let before;
  try {
    before = await ops.lstat(file);
  } catch (error) {
    throwIfProjectCapacityError(error);
    return { state: error?.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  if (!before.isFile() || before.isSymbolicLink() || before.size > ATTACHMENT_LIMIT_BYTES) return { state: 'unreadable' };
  let handle;
  try {
    handle = await ops.open(file, 'r');
  } catch (error) {
    throwIfProjectCapacityError(error);
    return { state: error?.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  try {
    const total = createHash('sha256');
    const chunks = [];
    const buffer = Buffer.alloc(BLOB_CHUNK_BYTES);
    let position = 0;
    while (position < before.size) {
      throwIfCancelled(signal);
      const want = Math.min(buffer.length, before.size - position);
      const got = await readAt(handle, buffer, want, position);
      if (got !== want) return { state: 'changed-during-capture' };
      const piece = buffer.subarray(0, want);
      total.update(piece);
      chunks.push(sha256Hex(piece));
      position += want;
    }
    const after = await ops.lstat(file);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.isSymbolicLink()) return { state: 'changed-during-capture' };
    return { state: 'ok', size: before.size, sha256: total.digest('hex'), chunks };
  } catch (error) {
    throwIfProjectCapacityError(error);
    if (error instanceof StorageError) throw error;
    return { state: 'unreadable' };
  } finally {
    await handle.close().catch(() => {});
  }
}

/** W7-BackupRecovery: streams an attachment for the object writer; read failures become SourceReadError (incomplete, not failed). */
async function* streamFile(file, size, ops, signal) {
  let handle;
  try {
    handle = await ops.open(file, 'r');
  } catch (cause) {
    throwIfProjectCapacityError(cause);
    throw new SourceReadError(cause);
  }
  try {
    const buffer = Buffer.alloc(BLOB_CHUNK_BYTES);
    let position = 0;
    while (position < size) {
      throwIfCancelled(signal);
      const want = Math.min(buffer.length, size - position);
      let got;
      try {
        got = await readAt(handle, buffer, want, position);
      } catch (cause) {
        throwIfProjectCapacityError(cause);
        throw new SourceReadError(cause);
      }
      if (got !== want) throw new SourceReadError(null, 'changed-during-capture');
      yield buffer.subarray(0, want);
      position += want;
    }
  } finally {
    await handle.close().catch(() => {});
  }
}

async function drain(iterable) {
  for await (const piece of iterable) void piece;
}

// W7-BackupRecovery (round 1): checkFreeSpace lives in storage/free-space.mjs; it is re-exported here for existing callers.
export { checkFreeSpace };

const LEGACY_SOURCE_FORMAT = 'draftbound-legacy-source';
const LEGACY_SOURCE_KEYS = Object.freeze(['format', 'formatVersion', 'legacyId', 'stateId', 'sourceName', 'sourceKind', 'size', 'sha256', 'blob', 'importedAt']);
const LEGACY_ID_RE = /^[\w.-]{1,100}$/;

/**
 * W7-BackupRecovery: a legacy source record as the legacy import writes it (<legacyId>.source.json, Opus addendum on R-61).
 * Its blob is the original byte archive of the old backup; that archive is not part of the manifest, so its chunks are GC roots of their own.
 */
function validLegacySource(raw, name) {
  if (!isPlainObject(raw)) return false;
  if (Object.keys(raw).some(key => !LEGACY_SOURCE_KEYS.includes(key)) || LEGACY_SOURCE_KEYS.some(key => raw[key] === undefined)) return false;
  if (raw.format !== LEGACY_SOURCE_FORMAT || raw.formatVersion !== 1) return false;
  if (typeof raw.legacyId !== 'string' || !LEGACY_ID_RE.test(raw.legacyId) || name !== `${raw.legacyId}.source.json`) return false;
  if (typeof raw.stateId !== 'string' || !UUID_RE.test(raw.stateId)) return false;
  if (typeof raw.sourceName !== 'string' || raw.sourceName.length > 500) return false;
  if (typeof raw.sourceKind !== 'string' || raw.sourceKind.length > 100) return false;
  if (!Number.isSafeInteger(raw.size) || raw.size < 0) return false;
  if (typeof raw.sha256 !== 'string' || !HEX64_RE.test(raw.sha256)) return false;
  if (!blobShapeOk(raw.blob)) return false;
  return typeof raw.importedAt === 'string' && !Number.isNaN(Date.parse(raw.importedAt));
}

function validIntent(raw) {
  if (!isPlainObject(raw) || raw.format !== INTENT_FORMAT || raw.formatVersion !== 1) return false;
  if (!isOwnerRecord(raw.owner) || typeof raw.backupId !== 'string' || !UUID_RE.test(raw.backupId)) return false;
  if (raw.op === 'publish') {
    return typeof raw.stateId === 'string' && UUID_RE.test(raw.stateId) && typeof raw.stateName === 'string' && STATE_NAME_RE.test(raw.stateName)
      && typeof raw.stateTmp === 'string' && TMP_NAME_RE.test(raw.stateTmp) && typeof raw.mirror === 'boolean'
      && Array.isArray(raw.objectRoots) && raw.objectRoots.length <= 1_000_000 && raw.objectRoots.every(id => typeof id === 'string' && HEX64_RE.test(id));
  }
  if (raw.op === 'rotate') {
    return Array.isArray(raw.remove) && raw.remove.length <= 10_000 && raw.remove.every(name => typeof name === 'string' && STATE_NAME_RE.test(name));
  }
  return false;
}

async function appendEvent(dir, entry, ops) {
  const file = path.join(dir, EVENTS_FILE);
  let handle = await openLog(file, { create: true, logId: randomUUID(), baseSeq: 0, fsOps: ops });
  if (handle.damaged) {
    await repairLog(file, { validBytes: handle.validBytes, damagedDir: path.join(dir, 'damaged'), fsOps: ops });
    handle = await openLog(file, { fsOps: ops });
  }
  const payload = Buffer.from(JSON.stringify({ seq: handle.lastSeq + 1, ...entry }), 'utf8');
  await appendRecord(handle, payload);
  // W7-BackupRecovery: compaction to the newest 500 runs in batches of 100 (each rewrite costs one append per kept record, so
  // a rewrite per event would cost 500 syncs per event); the log never exceeds 600 records or 4 MiB.
  if (handle.recordCount >= EVENTS_COMPACT_AT || handle.validBytes > EVENTS_MAX_BYTES) await compactEvents(dir, file, ops);
}

/** W7-BackupRecovery: keeps the last 500 events (DATENVERTRAG §5.5) in a new framed log that replaces the old one by rename. */
async function compactEvents(dir, file, ops) {
  const { records } = await readRecords(file, { maxRecords: 100_000, fsOps: ops });
  const kept = records.slice(-EVENTS_KEEP);
  if (kept.length === 0) return;
  const tmp = path.join(dir, `${EVENTS_FILE}.${randomUUID()}.tmp`);
  try {
    const handle = await openLog(tmp, { create: true, logId: randomUUID(), baseSeq: kept[0].seq - 1, fsOps: ops });
    for (const record of kept) await appendRecord(handle, record.payload);
    await renameWithRetry(tmp, file, { rename: ops.rename });
  } finally {
    await ops.unlink(tmp).catch(() => {});
  }
}

function summaryOf(entry, protectedIds) {
  return {
    stateId: entry.stateId,
    backupId: entry.backupId,
    createdAt: entry.createdAt,
    reason: entry.reason,
    kind: entry.kind,
    completeness: entry.completeness,
    projectRevision: entry.projectRevision,
    logicalBytes: entry.logicalBytes,
    valid: entry.valid,
    protected: protectedIds.has(entry.stateId),
  };
}

/**
 * W7-BackupRecovery: backup engine for one or two locations (DATENVERTRAG §5; SCHNITTSTELLEN §8).
 * The capture is built by the server (SCHNITTSTELLE §8) and passed in as data. The engine never changes project files.
 * Test hooks (`hooks`) are called at the phase boundaries of §5.3 with a context object; a hook that throws simulates a crash
 * and leaves the journal for resume (no cleanup on unexpected exceptions).
 */
export class BackupEngine {
  #primaryRoot;
  #secondaryRoot;
  #statusFile;
  #owner;
  #isProcessAlive;
  #now;
  #hooks;
  #fs;
  #app;
  #chains = new Map();

  constructor({
    primaryRoot, secondaryRoot = null, statusFile, owner, isProcessAlive, now = Date.now, hooks = {}, fsOps = {}, app = APP_DEFAULT,
  } = {}) {
    if (!isAbsolutePath(primaryRoot)) throw invalid('primaryRoot must be an absolute path.');
    if (secondaryRoot !== null && !isAbsolutePath(secondaryRoot)) throw invalid('secondaryRoot must be an absolute path or null.');
    if (!isAbsolutePath(statusFile)) throw invalid('statusFile must be an absolute path.');
    if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
    if (typeof isProcessAlive !== 'function') throw invalid('isProcessAlive is required.');
    if (typeof now !== 'function') throw invalid('now must be a function.');
    if (!isPlainObject(app) || typeof app.version !== 'string' || app.version.length > 50 || !Number.isSafeInteger(app.buildRevision)) {
      throw invalid('app must hold version and buildRevision.');
    }
    if (secondaryRoot !== null && sameOrNested(primaryRoot, secondaryRoot)) {
      throw new StorageError('E_STORAGE_SAME_TARGET', 'The secondary backup folder is the primary folder or lies inside it.');
    }
    this.#primaryRoot = path.resolve(primaryRoot);
    this.#secondaryRoot = secondaryRoot === null ? null : path.resolve(secondaryRoot);
    this.#statusFile = path.resolve(statusFile);
    this.#owner = owner;
    this.#isProcessAlive = isProcessAlive;
    this.#now = now;
    this.#hooks = hooks ?? {};
    this.#fs = { ...defaultFs, ...fsOps };
    this.#app = { version: app.version, buildRevision: app.buildRevision };
  }

  get primaryRoot() {
    return this.#primaryRoot;
  }

  get secondaryRoot() {
    return this.#secondaryRoot;
  }

  /** W7-BackupRecovery: changes the secondary target. Runs that already started keep the target they were bound to. */
  setSecondaryRoot(root) {
    if (root !== null && !isAbsolutePath(root)) throw invalid('secondaryRoot must be an absolute path or null.');
    if (root !== null && sameOrNested(this.#primaryRoot, root)) {
      throw new StorageError('E_STORAGE_SAME_TARGET', 'The secondary backup folder is the primary folder or lies inside it.');
    }
    this.#secondaryRoot = root === null ? null : path.resolve(root);
  }

  /**
   * W7-BackupRecovery: one backup run for one project (DATENVERTRAG §5.3, §3.4). Returns
   * { status, backupId, stateId, contentHash, completeness, secondary }. Cancellation throws E_STORAGE_CANCELLED; other storage
   * errors return status 'failed' with errorCode. Nothing published before is ever removed by a failed run.
   */
  async run({ projectId, projectTitle, capture, reason, signal, onProgress, app = this.#app } = {}) {
    checkProjectId(projectId);
    if (typeof projectTitle !== 'string' || projectTitle.length > 500) throw invalid('projectTitle must be a string of at most 500 characters.');
    if (!STATE_REASONS.includes(reason) || reason === 'archive') throw invalid('Unknown backup reason.', { reason: String(reason) });
    const bound = this.#secondaryRoot; // W7-BackupRecovery: target binding at the start of the run (R-33)
    return this.#queued(projectId, () => this.#runOne({ projectId, projectTitle, capture, reason, signal, onProgress, bound, app }));
  }

  /** W7-BackupRecovery: states of one location, newest first; invalid and incomplete states are listed with valid: false. */
  async list(projectId, { location = 'primary' } = {}) {
    checkProjectId(projectId);
    const root = this.#locationRoot(location);
    if (root === null) return [];
    const dir = path.join(root, projectId);
    if (!(await this.#isDirectory(dir))) return [];
    const protectedIds = await this.#protectedStates(dir);
    return (await this.#allStates(dir)).map(entry => summaryOf(entry, protectedIds));
  }

  /** W7-BackupRecovery: status of one project (SCHNITTSTELLE §8, §14a). Reads manifests; the primary `last` is the newest complete state. */
  async status(projectId) {
    checkProjectId(projectId);
    const dir = path.join(this.#primaryRoot, projectId);
    const protectedIds = (await this.#isDirectory(dir)) ? await this.#protectedStates(dir) : new Set();
    const states = (await this.#isDirectory(dir)) ? await this.#allStates(dir) : [];
    const complete = states.filter(entry => entry.valid && entry.completeness === 'complete' && entry.kind === 'automatic');
    const incomplete = states.find(entry => entry.valid && entry.location === 'incomplete') ?? null;
    const file = await this.#readStatus();
    const record = file.projects[projectId]?.secondary ?? null;
    const secondary = this.#secondaryRoot === null
      ? { state: 'disabled', reason: null, since: null, lastSuccessAt: null, hints: [] }
      : {
        state: record?.state ?? 'ok',
        reason: record?.reason ?? null,
        since: record?.since ?? null,
        lastSuccessAt: record?.lastSuccessAt ?? null,
        hints: sameDrive(this.#primaryRoot, this.#secondaryRoot) ? ['same-drive'] : [],
      };
    return {
      primary: {
        last: complete[0] ? summaryOf(complete[0], protectedIds) : null,
        count: complete.length,
        lastIncomplete: incomplete ? { createdAt: incomplete.createdAt, reason: incomplete.reason, incomplete: incomplete.manifest?.incomplete ?? [] } : null,
        gc: await this.#lastGcSkip(dir),
      },
      secondary,
    };
  }

  /**
   * W7-BackupRecovery: a read contract on states and objects of one location (SCHNITTSTELLE §8). Rotation keeps the states; GC keeps
   * their objects. The caller releases the lease.
   */
  async acquireStateLease({ location = 'primary', projectId, stateIds, owner = null } = {}) {
    checkProjectId(projectId);
    if (!Array.isArray(stateIds)) throw invalid('stateIds must be an array.');
    if (!stateIds.every(stateId => typeof stateId === 'string' && UUID_RE.test(stateId))) throw invalid('stateIds must contain state UUIDs.');
    const root = this.#locationRoot(location);
    if (root === null) throw invalid('The location is not configured.', { location });
    const dir = path.join(root, projectId);
    const store = this.#storeFor(root, projectId);
    await store.init();
    return store.withLock(async () => {
      const present = new Set((await this.#allStates(dir))
        .filter(entry => entry.valid && entry.manifest.source.projectId === projectId)
        .map(entry => entry.stateId));
      const missing = [...new Set(stateIds)].filter(stateId => !present.has(stateId));
      if (missing.length > 0) {
        throw new StorageError('E_STORAGE_NOT_FOUND', 'A backup state was removed before its read contract was acquired.', {
          detail: { reason: 'state-not-found', stateIds: missing.slice(0, 10) },
        });
      }
      return store.acquireLease({ states: [...new Set(stateIds)], objects: [], owner: owner ?? this.#owner });
    });
  }

  /** W7-BackupRecovery: resumes unfinished publications of one project in each location (§5.4). Returns { actions }. */
  async resume(projectId) {
    checkProjectId(projectId);
    return this.#queued(projectId, async () => {
      const actions = [];
      for (const location of ['primary', 'secondary']) {
        const root = this.#locationRoot(location);
        if (root === null) continue;
        const dir = path.join(root, projectId);
        if (!(await this.#isDirectory(dir))) continue;
        actions.push({ location, ...(await this.#withActive(dir, () => this.#resumeLocked({ dir, root, projectId, location }))) });
      }
      return { actions };
    });
  }

  /**
   * W7-BackupRecovery: copies the newest complete primary state to the secondary location (R-30 … R-33). Failures leave the primary
   * untouched and set the secondary to pending with a reason. Without `force`, a pending copy waits for its time (1, 5, 15, 60 min,
   * then hourly). Only the newest state is copied, so waiting copies coalesce.
   */
  async retrySecondary({ projectId = null, signal, force = false } = {}) {
    if (projectId !== null) checkProjectId(projectId);
    const file = await this.#readStatus();
    // Without a project, the pending ones are visited; with force, every project is visited (a manual "copy now").
    const ids = projectId !== null
      ? [projectId]
      : Object.keys(file.projects).filter(id => force || file.projects[id].secondary?.state === 'pending');
    const results = [];
    for (const id of ids) {
      results.push(await this.#queued(id, async () => {
        const record = (await this.#readStatus()).projects[id]?.secondary;
        if (!force && (!record || record.state !== 'pending')) return { projectId: id, status: 'unchanged' };
        if (this.#secondaryRoot === null) return { projectId: id, status: 'disabled' };
        if (!force && record.nextAttemptAt !== null && Date.parse(record.nextAttemptAt) > this.#now()) {
          return { projectId: id, status: 'pending', reason: record.reason, nextAttemptAt: record.nextAttemptAt };
        }
        const primaryDir = path.join(this.#primaryRoot, id);
        const title = (await this.#unitTitle(primaryDir)) ?? id;
        const outcome = await this.#syncSecondary({ bound: this.#secondaryRoot, projectId: id, projectTitle: title, signal, primaryDir });
        return { projectId: id, ...outcome };
      }));
    }
    const status = results.some(item => item.status === 'pending') ? 'pending'
      : results.some(item => item.status === 'published') ? 'published' : 'unchanged';
    return { status, projects: results };
  }

  /**
   * W7-BackupRecovery: removes what no run needs anymore (P-5 rest): manifest temporaries without an open intent, object temporaries
   * older than 24 h, and unfinished publications (§5.4), per project below `root`. Other files stay (R-25).
   */
  async cleanup(root) {
    if (!isAbsolutePath(root)) throw invalid('root must be an absolute path.');
    const counts = { removedTemporaries: 0, removedObjectTemporaries: 0, resumed: 0 };
    let names = [];
    try {
      names = await this.#fs.readdir(root);
    } catch (error) {
      if (error?.code === 'ENOENT') return counts;
      throw toStorageError(error, 'cleanup');
    }
    for (const name of names) {
      if (!PROJECT_ID_RE.test(name)) continue;
      const dir = path.join(root, name);
      if (!(await this.#isDirectory(dir)) || ACTIVE.has(path.resolve(dir))) continue;
      await this.#withActive(dir, async () => {
        const intent = await this.#readIntent(dir);
        const open = intent !== null && intent !== DAMAGED ? intent : null;
        const statesDir = path.join(dir, 'states');
        for (const entry of await this.#listNames(statesDir)) {
          if (!TMP_NAME_RE.test(entry)) continue;
          if (open?.stateTmp === entry) continue;
          await this.#unlinkIfExists(path.join(statesDir, entry));
          counts.removedTemporaries += 1;
        }
        const objectTmp = path.join(dir, 'objects', 'tmp');
        const now = this.#now();
        for (const entry of await this.#listNames(objectTmp)) {
          const file = path.join(objectTmp, entry);
          const stat = await this.#fs.lstat(file).catch(() => null);
          if (stat && stat.isFile() && now - stat.mtimeMs > OBJECT_TMP_MAX_AGE_MS) {
            await this.#unlinkIfExists(file);
            counts.removedObjectTemporaries += 1;
          }
        }
        if (intent !== null) {
          await this.#resumeLocked({ dir, root, projectId: name, location: 'cleanup' });
          counts.resumed += 1;
        }
      });
    }
    return counts;
  }

  // ---- queueing, locations, status ----

  #queued(projectId, task) {
    const previous = this.#chains.get(projectId) ?? Promise.resolve();
    const next = previous.then(() => task());
    this.#chains.set(projectId, next.catch(() => {}));
    return next;
  }

  async #withActive(dir, task) {
    const key = path.resolve(dir);
    if (ACTIVE.has(key)) {
      return { action: 'busy', reason: 'in-use' };
    }
    ACTIVE.add(key);
    try {
      return await task();
    } finally {
      ACTIVE.delete(key);
    }
  }

  #enter(dir) {
    const key = path.resolve(dir);
    if (ACTIVE.has(key)) throw new StorageError('E_STORAGE_BUSY', 'The backup location is in use by another operation.', { detail: { reason: 'in-use' } });
    ACTIVE.add(key);
    return () => ACTIVE.delete(key);
  }

  #locationRoot(location) {
    if (location === 'primary') return this.#primaryRoot;
    if (location === 'secondary') return this.#secondaryRoot;
    throw invalid('location must be primary or secondary.', { location: String(location) });
  }

  #storeFor(root, projectId) {
    return new ObjectStore(path.join(root, projectId), {
      create: true, hostId: this.#owner.hostId, isProcessAlive: this.#isProcessAlive, now: this.#now, fsOps: this.#fs,
    });
  }

  async #isDirectory(dir) {
    try {
      return (await this.#fs.lstat(dir)).isDirectory();
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw toStorageError(error, 'stat-dir');
    }
  }

  async #listNames(dir) {
    try {
      return await this.#fs.readdir(dir);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
      throw toStorageError(error, 'list');
    }
  }

  async #unlinkIfExists(file) {
    try {
      await this.#fs.unlink(file);
      return true;
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw toStorageError(error, 'unlink');
    }
  }

  async #exists(file) {
    try {
      await this.#fs.lstat(file);
      return true;
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw toStorageError(error, 'stat');
    }
  }

  /** W7-BackupRecovery: backup root (backup-root.json) and its safety rules (R-54). The primary folder may be created; the secondary must exist. */
  async #ensureRoot(root, { create }) {
    let stat = null;
    try {
      stat = await this.#fs.lstat(root);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'root');
    }
    if (stat === null) {
      if (!create) throw new StorageError('E_STORAGE_NOT_FOUND', 'The backup root is missing.', { detail: { reason: 'root-missing' } });
      await this.#fs.mkdir(root, { recursive: true }).catch(error => {
        throw toStorageError(error, 'root');
      });
    } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The backup root is not a plain folder.');
    }
    const file = path.join(root, ROOT_FILE);
    let bytes = null;
    try {
      bytes = await this.#fs.readFile(file);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'root-marker');
    }
    if (bytes === null) {
      const body = { format: ROOT_FORMAT, formatVersion: 1, rootId: randomUUID(), createdAt: iso(this.#now()) };
      await writeFileAtomic(file, Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8'), { exclusive: true, tmpDir: root, fsOps: this.#fs })
        .catch(error => {
          if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return;
          throw error;
        });
      return;
    }
    const raw = parseJsonBytes(bytes, 'backup-root.json');
    if (!isPlainObject(raw) || raw.format !== ROOT_FORMAT || raw.formatVersion !== 1) {
      throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown backup root marker.');
    }
  }

  /** W7-BackupRecovery: unit.json per project folder (R-55): created when missing, otherwise only the title is updated. */
  async #ensureUnit(dir, projectId, title) {
    await this.#fs.mkdir(dir, { recursive: true }).catch(error => {
      throw toStorageError(error, 'unit');
    });
    const file = path.join(dir, UNIT_FILE);
    let bytes = null;
    try {
      bytes = await this.#fs.readFile(file);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'unit');
    }
    if (bytes === null) {
      const body = { format: UNIT_FORMAT, formatVersion: 1, projectId, lastKnownTitle: title, createdAt: iso(this.#now()), lastDailyDate: null };
      await writeFileAtomic(file, Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8'), { exclusive: true, tmpDir: dir, fsOps: this.#fs })
        .catch(error => {
          if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return;
          throw error;
        });
      return;
    }
    const raw = parseJsonBytes(bytes, 'unit.json');
    if (!isPlainObject(raw) || raw.format !== UNIT_FORMAT || raw.formatVersion !== 1 || raw.projectId !== projectId) {
      throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown backup unit marker.');
    }
    if (raw.lastKnownTitle !== title) {
      const next = { ...raw, lastKnownTitle: title };
      await writeFileAtomic(file, Buffer.from(`${JSON.stringify(next, null, 2)}\n`, 'utf8'), { tmpDir: dir, fsOps: this.#fs });
    }
  }

  async #unitTitle(dir) {
    let bytes;
    try {
      bytes = await this.#fs.readFile(path.join(dir, UNIT_FILE));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw toStorageError(error, 'unit');
    }
    const raw = parseJsonBytes(bytes, 'unit.json');
    return isPlainObject(raw) && typeof raw.lastKnownTitle === 'string' ? raw.lastKnownTitle : null;
  }

  async #readStatus() {
    let bytes = null;
    try {
      bytes = await this.#fs.readFile(this.#statusFile);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'status');
    }
    if (bytes === null) return { projects: {} };
    try {
      const raw = parseJsonBytes(bytes, 'storage-status.json');
      if (isPlainObject(raw) && raw.format === STATUS_FORMAT && raw.formatVersion === STATUS_VERSION && isPlainObject(raw.projects)) return raw;
    } catch (error) {
      throwIfProjectCapacityError(error);
      // A damaged status file holds no user data; it is replaced by the next update.
    }
    return { projects: {} };
  }

  /** W7-BackupRecovery: updates one project entry of the status file atomically; updates are serialised per file. */
  #updateStatus(projectId, mutate) {
    const key = this.#statusFile;
    const previous = STATUS_CHAINS.get(key) ?? Promise.resolve();
    const next = previous.then(async () => {
      const file = await this.#readStatus();
      const entry = file.projects[projectId] ?? { secondary: { state: 'ok', reason: null, since: null, lastSuccessAt: null, lastBackupId: null, attempts: 0, nextAttemptAt: null }, lastRun: null };
      mutate(entry);
      file.projects[projectId] = entry;
      file.format = STATUS_FORMAT;
      file.formatVersion = STATUS_VERSION;
      await this.#fs.mkdir(path.dirname(this.#statusFile), { recursive: true });
      await writeFileAtomic(this.#statusFile, Buffer.from(`${JSON.stringify(file, null, 2)}\n`, 'utf8'), {
        tmpDir: path.dirname(this.#statusFile), fsOps: this.#fs,
      });
    });
    STATUS_CHAINS.set(key, next.catch(() => {}));
    return next;
  }

  async #event(dir, entry) {
    try {
      await appendEvent(dir, { at: iso(this.#now()), ...entry }, this.#fs);
    } catch {
      // Events are a journal of decisions (§5.5), not evidence of data; a failed append never changes a publication.
    }
  }

  async #hook(name, context, signal) {
    const fn = this.#hooks[name];
    if (typeof fn === 'function') await fn(context);
    throwIfCancelled(signal);
  }

  // ---- states ----

  /** W7-BackupRecovery: reads one managed manifest. Returns { manifest } or { invalid: code } (never a transient FS error). */
  async #readManifest(file, name) {
    let bytes;
    try {
      const stat = await this.#fs.stat(file);
      if (stat.size > MANIFEST_LIMITS.maxBytes) return { invalid: 'E_STORAGE_LIMIT' };
      bytes = await this.#fs.readFile(file);
    } catch (error) {
      throwIfProjectCapacityError(error);
      if (error?.code === 'ENOENT') return { invalid: 'E_STORAGE_NOT_FOUND' };
      throw toStorageError(error, 'read-manifest');
    }
    try {
      const manifest = validateManifest(parseJsonBytes(bytes, 'state manifest'));
      if (name !== undefined && stateFileName(manifest.createdAt, manifest.backupId) !== name) return { invalid: 'E_STORAGE_CORRUPT' };
      return { manifest };
    } catch (error) {
      throwIfProjectCapacityError(error);
      if (error instanceof StorageError && ['E_STORAGE_CORRUPT', 'E_STORAGE_UNSUPPORTED_VERSION', 'E_STORAGE_LIMIT', 'E_STORAGE_INVALID_INPUT'].includes(error.code)) {
        return { invalid: error.code };
      }
      throw error;
    }
  }

  /** W7-BackupRecovery: moves an unreadable managed file into damaged/ (never deleted, DATENVERTRAG §5.1). */
  async #isolate(dir, file) {
    const damaged = path.join(dir, 'damaged');
    await this.#fs.mkdir(damaged, { recursive: true });
    await renameWithRetry(file, path.join(damaged, `${path.basename(file)}.${iso(this.#now()).replace(/[:.]/g, '-')}.${randomUUID()}`), { rename: this.#fs.rename });
  }

  /** W7-BackupRecovery: every managed state of one location, newest first (states/ and states/incomplete/). */
  async #allStates(dir) {
    const out = [];
    const locations = [{ location: 'states', dir: path.join(dir, 'states') }, { location: 'incomplete', dir: path.join(dir, 'states', 'incomplete') }];
    for (const { location, dir: sub } of locations) {
      for (const name of await this.#listNames(sub)) {
        const match = STATE_NAME_RE.exec(name);
        if (!match) continue;
        const file = path.join(sub, name);
        const read = await this.#readManifest(file, name);
        if (read.manifest) {
          const m = read.manifest;
          out.push({
            location, name, file, valid: true, manifest: m, stateId: m.stateId, backupId: m.backupId, createdAt: m.createdAt, reason: m.reason,
            kind: m.kind, completeness: m.completeness, projectRevision: m.source.projectRevision, logicalBytes: m.totals.logicalBytes, contentHash: m.contentHash,
          });
        } else {
          out.push({
            location, name, file, valid: false, manifest: null, stateId: null, backupId: match[2], createdAt: null, reason: null, kind: null,
            completeness: null, projectRevision: null, logicalBytes: null, contentHash: null,
          });
        }
      }
    }
    return out.sort((a, b) => (Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '')) || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  }

  /** W7-BackupRecovery: complete, valid automatic states of the states folder (newest first); the basis of dedupe and rotation. */
  async #completeStates(dir) {
    return (await this.#allStates(dir)).filter(entry => entry.location === 'states' && entry.valid
      && entry.completeness === 'complete' && entry.kind === 'automatic');
  }

  /** W7-BackupRecovery: states protected by read contracts (DATENVERTRAG §5.6). Expired leases of dead local owners do not protect. */
  async #protectedStates(dir) {
    const set = new Set();
    const entries = await listLocks(dir, { hostId: this.#owner.hostId, isProcessAlive: this.#isProcessAlive, now: this.#now, fsOps: this.#fs });
    for (const entry of entries) {
      if (entry.kind !== 'lease') continue;
      if (entry.ownerState === 'dead-local' && entry.ageMs !== null && entry.ageMs > OWNERSHIP_LIMITS.leaseExpiryMs) continue;
      for (const id of entry.protects.states) set.add(id);
    }
    return set;
  }

  // ---- publication ----

  async #readIntent(dir) {
    const file = path.join(dir, INTENT_FILE);
    let bytes;
    try {
      bytes = await this.#fs.readFile(file);
    } catch (error) {
      throwIfProjectCapacityError(error);
      if (error?.code === 'ENOENT') return null;
      throw toStorageError(error, 'read-journal');
    }
    let raw = null;
    try {
      raw = parseJsonBytes(bytes, 'rotation.json');
    } catch (error) {
      throwIfProjectCapacityError(error);
      raw = null;
    }
    if (!validIntent(raw)) {
      await this.#isolate(dir, file);
      return DAMAGED;
    }
    return raw;
  }

  async #writeIntent(dir, intent) {
    const body = { format: INTENT_FORMAT, formatVersion: 1, ...intent };
    await writeFileAtomic(path.join(dir, INTENT_FILE), Buffer.from(`${JSON.stringify(body)}\n`, 'utf8'), { tmpDir: dir, fsOps: this.#fs });
  }

  async #clearIntent(dir) {
    await this.#unlinkIfExists(path.join(dir, INTENT_FILE));
  }

  async #prepareStates(dir) {
    await this.#fs.mkdir(path.join(dir, 'states'), { recursive: true });
  }

  /**
   * W7-BackupRecovery: resumes one location (§5.4). Refuses foreign and live owners; a leftover of this process or of a dead owner is
   * completed: temporary manifests are removed, a published state is rotated and collected, then the journal is cleared.
   */
  async #resumeLocked({ dir, root, projectId, location }) {
    const intent = await this.#readIntent(dir);
    if (intent === null) return { action: 'none' };
    if (intent === DAMAGED) {
      await this.#event(dir, { event: 'gc', reason: 'intent-damaged', detail: { skipped: true } });
      return { action: 'intent-damaged', gc: 'skipped' };
    }
    if (!sameOwner(intent.owner, this.#owner)) {
      const state = ownerState(intent.owner, { hostId: this.#owner.hostId, isProcessAlive: this.#isProcessAlive });
      if (state === 'foreign' || state === 'alive-local') return { action: 'busy', owner: state };
    }
    const actions = [];
    let publishedComplete = false;
    if (intent.op === 'publish') {
      if (await this.#unlinkIfExists(path.join(dir, 'states', intent.stateTmp))) actions.push('discarded-temporary-manifest');
      for (const file of [path.join(dir, 'states', intent.stateName), path.join(dir, 'states', 'incomplete', intent.stateName)]) {
        if (!(await this.#exists(file))) continue;
        const read = await this.#readManifest(file, intent.stateName);
        const verdict = read.manifest ? await this.#reverify(file, read.manifest, root, projectId) : 'damaged';
        if (verdict !== 'ok') {
          await this.#isolate(dir, file);
          actions.push('damaged-state-isolated');
          continue;
        }
        publishedComplete = read.manifest.completeness === 'complete';
        actions.push(publishedComplete ? 'publish-found' : 'publish-found-incomplete');
      }
    }
    if (intent.op === 'rotate' || publishedComplete) {
      const rotation = await this.#rotate({ dir, root, projectId, location, backupId: intent.backupId });
      actions.push(rotation.deferred ? 'rotation-deferred' : 'rotated');
    }
    await this.#clearIntent(dir);
    await this.#event(dir, { event: 'resumed', reason: location, backupId: intent.backupId, detail: { actions } });
    const store = this.#storeFor(root, projectId);
    await this.#collect({ dir, store, signal: undefined });
    return { action: 'resumed', actions };
  }

  /**
   * W7-BackupRecovery: step 4 of §5.3 once more for a state that the journal names as published (§5.4): the manifest is validated,
   * every referenced object is verified in full and the project is reassembled. Damaged content gives 'damaged'; a failure of the
   * store itself is not judged here and propagates, so the journal stays for the next attempt.
   */
  async #reverify(file, manifest, root, projectId) {
    try {
      await this.#verifyTemporary({ tmpFile: file, manifest, store: this.#storeFor(root, projectId), signal: undefined, project: null });
      return 'ok';
    } catch (error) {
      // A retryable allocation refusal must keep the published state and its
      // intent live. Quarantine would let collection reclaim verified objects.
      if (isProjectCapacityError(error)) throw projectCapacityError();
      if (error instanceof StorageError && ['E_STORAGE_CORRUPT', 'E_STORAGE_NOT_FOUND', 'E_STORAGE_LIMIT', 'E_STORAGE_UNSUPPORTED_VERSION'].includes(error.code)) {
        return 'damaged';
      }
      throw error;
    }
  }

  /**
   * W7-BackupRecovery: rotation (DATENVERTRAG §5.3 step 6): keeps the three newest complete automatic states. The oldest excess state
   * is removed unless a read contract protects it; then the rotation waits for the release and is taken up by the next run or resume.
   */
  async #rotate({ dir, root, projectId, location, backupId }) {
    const store = this.#storeFor(root, projectId);
    await store.init();
    return store.withLock(async () => {
      const states = await this.#completeStates(dir);
      if (states.length <= KEEP_STATES) return { removed: 0, deferred: false };
      const excess = states.slice(KEEP_STATES).reverse();
      const protectedIds = await this.#protectedStates(dir);
      const plan = [];
      let deferred = false;
      for (const entry of excess) {
        if (protectedIds.has(entry.stateId)) {
          deferred = true;
          break;
        }
        plan.push(entry);
      }
      if (plan.length > 0) {
        await this.#writeIntent(dir, { op: 'rotate', backupId, remove: plan.map(entry => entry.name), startedAt: iso(this.#now()), owner: this.#owner });
        for (const entry of plan) {
          await this.#unlinkIfExists(entry.file);
        }
        await this.#event(dir, { event: 'rotated', reason: location, backupId, detail: { removed: plan.length } });
      }
      if (deferred) {
        await this.#event(dir, { event: 'rotation-deferred', reason: 'read-contract', backupId, detail: { states: states.length } });
      }
      return { removed: plan.length, deferred, root, projectId };
    });
  }

  /** W7-BackupRecovery: GC roots (DATENVERTRAG §5.6): objects of every readable state, the incomplete attempt, legacy/ manifests and open intents. */
  async #gcRoots(dir) {
    const roots = new Set();
    const byState = new Map();
    let skip = null;
    const addIds = ids => {
      for (const id of ids) roots.add(id);
    };
    const addManifest = manifest => {
      const ids = manifest.parts.flatMap(part => part.chunks);
      addIds(ids);
      byState.set(manifest.stateId, ids);
    };
    for (const sub of [path.join(dir, 'states'), path.join(dir, 'states', 'incomplete')]) {
      for (const name of await this.#listNames(sub)) {
        if (!STATE_NAME_RE.test(name)) continue;
        const file = path.join(sub, name);
        let read;
        try {
          read = await this.#readManifest(file, name);
        } catch {
          // W7-BackupRecovery: a transient read failure is never an empty state; garbage collection waits for the next run.
          skip = skip ?? 'state-unreadable';
          continue;
        }
        if (read.manifest) addManifest(read.manifest);
        else if (read.invalid === 'E_STORAGE_NOT_FOUND') continue;
        else {
          await this.#isolate(dir, file);
          await this.#event(dir, { event: 'gc', reason: 'damaged-state-isolated', detail: { code: read.invalid } });
        }
      }
    }
    const legacy = await this.#legacyRoots(dir);
    skip = skip ?? legacy.skip;
    for (const manifest of legacy.manifests) addManifest(manifest);
    for (const source of legacy.sources) {
      addIds(source.blob.chunks);
      byState.set(source.stateId, [...(byState.get(source.stateId) ?? []), ...source.blob.chunks]);
    }
    const intent = await this.#readIntent(dir);
    if (intent !== null && intent !== DAMAGED && intent.op === 'publish') for (const id of intent.objectRoots) roots.add(id);
    if (intent === DAMAGED) skip = 'intent-damaged';
    return { roots, byState, skip };
  }

  /**
   * W7-BackupRecovery: legacy/ as the legacy import writes it (Opus addendum on R-61). <legacyId>.state.json contributes the objects
   * of its parts; <legacyId>.source.json contributes the chunks of the original byte archive, which is not part of the manifest.
   * Any other .json file, any folder and any unreadable or invalid record suspends garbage collection for this location; an
   * unreadable folder is never taken for an empty one. Temporaries and other files cannot hold references and are ignored.
   */
  async #legacyRoots(dir) {
    const out = { manifests: [], sources: [], skip: null };
    const legacyDir = path.join(dir, 'legacy');
    let entries;
    try {
      entries = await this.#fs.readdir(legacyDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== 'ENOENT') out.skip = 'legacy-unreadable';
      return out;
    }
    for (const entry of entries) {
      const name = entry.name;
      if (!name.endsWith('.json')) {
        if (entry.isDirectory()) {
          out.skip = 'legacy-unreadable';
          return out;
        }
        continue;
      }
      const file = path.join(legacyDir, name);
      try {
        if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('legacy record is not a regular file');
        if (name.endsWith('.source.json')) {
          const raw = parseJsonBytes(await this.#fs.readFile(file), 'legacy source');
          if (!validLegacySource(raw, name)) throw new Error('legacy source record is invalid');
          out.sources.push(raw);
        } else if (name.endsWith('.state.json')) {
          const read = await this.#readManifest(file);
          if (!read.manifest) throw new Error('legacy state manifest is invalid');
          out.manifests.push(read.manifest);
        } else {
          throw new Error('unknown legacy record');
        }
      } catch {
        out.skip = 'legacy-unreadable';
        return out;
      }
    }
    return out;
  }

  /** W7-BackupRecovery: skip reason of the newest garbage collection of this location, read from the event log (reported by status()). */
  async #lastGcSkip(dir) {
    try {
      const { records } = await readRecords(path.join(dir, EVENTS_FILE), { maxRecords: 100_000, fsOps: this.#fs });
      for (let index = records.length - 1; index >= 0; index -= 1) {
        const event = JSON.parse(records[index].payload.toString('utf8'));
        if (event.event === 'gc') return event.detail?.skipped === true ? { skipped: event.reason, at: event.at ?? null } : null;
      }
    } catch {
      return null;
    }
    return null;
  }

  async #collect({ dir, store, signal, onProgress }) {
    const gc = await this.#gcRoots(dir);
    if (gc.skip !== null) {
      await this.#event(dir, { event: 'gc', reason: gc.skip, detail: { skipped: true } });
      return { skipped: true, reason: gc.skip };
    }
    onProgress?.({ phase: 'gc', bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
    let result;
    try {
      result = await store.collectGarbage({
        roots: [...gc.roots],
        stateObjects: stateId => {
          if (!gc.byState.has(stateId)) {
            throw new StorageError('E_STORAGE_CONFLICT', 'A read contract names a state that is not present; collection was skipped.', {
              detail: { reason: 'leased-state-missing', stateId },
            });
          }
          return gc.byState.get(stateId);
        },
        signal,
      });
    } catch (error) {
      if (!(error instanceof StorageError) || error.detail?.reason !== 'leased-state-missing') throw error;
      await this.#event(dir, { event: 'gc', reason: 'leased-state-missing', detail: { skipped: true, stateId: error.detail.stateId } });
      return { skipped: true, reason: 'leased-state-missing' };
    }
    await this.#event(dir, { event: 'gc', reason: 'collected', detail: result });
    return { skipped: false, ...result };
  }

  /** W7-BackupRecovery: the capture is checked and turned into parts (DATENVERTRAG §3.2), attachments are hashed (pass A). */
  #checkCapture(capture, projectId) {
    if (!isPlainObject(capture)) throw invalid('capture must be an object.');
    if (capture.projectId !== projectId) throw conflict('The capture belongs to another project.', { reason: 'project' });
    if (!Number.isSafeInteger(capture.projectRevision) || capture.projectRevision < 0) throw invalid('projectRevision must be a non-negative integer.');
    const projectBytes = bytesOf(capture.projectBytes, 'projectBytes');
    checkProjectCapacity(projectBytes.length);
    if (!isAbsolutePath(capture.projectDirectory)) throw invalid('projectDirectory must be an absolute path.');
    let snapshots = null;
    if (capture.snapshots !== null && capture.snapshots !== undefined) {
      const s = capture.snapshots;
      if (!isPlainObject(s) || !Number.isSafeInteger(s.generation) || s.generation < 0 || !Number.isSafeInteger(s.entryCount) || s.entryCount < 0) {
        throw invalid('snapshots must hold generation and entryCount.');
      }
      if (s.storeId !== null && s.indexBlob !== null && s.indexBlob !== undefined) {
        if (!blobShapeOk(s.indexBlob)) throw invalid('snapshots.indexBlob is not a blob descriptor.');
        snapshots = { generation: s.generation, entryCount: s.entryCount, indexBlob: s.indexBlob };
      }
    }
    let series = null;
    if (capture.series !== null && capture.series !== undefined) {
      const s = capture.series;
      if (!isPlainObject(s) || typeof s.seriesId !== 'string' || !PROJECT_ID_RE.test(s.seriesId) || !Number.isSafeInteger(s.version) || s.version < 0) {
        throw invalid('series must hold seriesId and version.');
      }
      series = { seriesId: s.seriesId, version: s.version, bytes: s.bytes === null || s.bytes === undefined ? null : bytesOf(s.bytes, 'series.bytes') };
    }
    if (!isPlainObject(capture.profile) || typeof capture.profile.included !== 'boolean') throw invalid('profile must state included.');
    const profile = {
      included: capture.profile.included,
      bytes: capture.profile.bytes === null || capture.profile.bytes === undefined ? null : bytesOf(capture.profile.bytes, 'profile.bytes'),
      profileHash: capture.profile.profileHash ?? null,
    };
    return { projectRevision: capture.projectRevision, projectBytes, projectDirectory: capture.projectDirectory, snapshots, series, profile };
  }

  async #capturePass({ projectId, projectTitle, capture, signal }) {
    const cap = this.#checkCapture(capture, projectId);
    const envelope = parseJsonBytes(cap.projectBytes, 'project.json');
    if (!isPlainObject(envelope) || envelope.version !== cap.projectRevision) throw conflict('The project revision differs from the capture.', { reason: 'revision' });
    let project;
    try {
      project = validateProject(envelope.project);
    } catch (cause) {
      throwIfProjectCapacityError(cause);
      throw invalid('The captured project failed validation.', { cause: String(cause?.message ?? cause).slice(0, 200) });
    }
    if (!isExternalizedProjectSchema(project.schemaVersion)) throw invalid('The captured project has an unsupported schema.');
    if (project.id !== projectId) throw conflict('The captured project id differs.', { reason: 'project' });
    const split = splitProject(project);
    const parts = [];
    const core = describeBytes(split.core);
    parts.push({ path: CORE_PATH, kind: 'project-core', ...core, origin: { type: 'bytes', bytes: split.core } });
    for (const scene of split.scenes) {
      if (!SCENE_ID_RE.test(scene.sceneId)) throw invalid('A scene id is not usable as a part name.');
      parts.push({ path: `project/scenes/${scene.sceneId}.blocks.json`, kind: 'scene-blocks', ...describeBytes(scene.bytes), origin: { type: 'bytes', bytes: scene.bytes } });
    }

    const incomplete = [];
    const ops = this.#fs;
    const attachmentSources = [];
    for (const record of project.research) {
      const source = record.source;
      if (typeof source !== 'string' || !source.startsWith('research/') || attachmentSources.includes(source)) continue;
      attachmentSources.push(source);
    }
    for (const source of attachmentSources) {
      // W7-BackupRecovery (round 1, Opus): a reference the archive cannot carry is never read; it is incomplete (unreadable), the core
      // stays complete and the attempt is published like one with a missing attachment.
      if (!ATTACHMENT_NAME_RE.test(source)) {
        incomplete.push({ area: 'attachment', path: attachmentIncompletePath(source), reason: 'unreadable' });
        continue;
      }
      const file = path.join(cap.projectDirectory, ...source.split('/'));
      if (!file.startsWith(path.resolve(cap.projectDirectory) + path.sep)) {
        incomplete.push({ area: 'attachment', path: attachmentIncompletePath(source), reason: 'unreadable' });
        continue;
      }
      const described = await describeFile(file, ops, signal);
      if (described.state !== 'ok') {
        incomplete.push({ area: 'attachment', path: source, reason: described.state });
        continue;
      }
      const mediaType = path.extname(source).slice(1).toLowerCase();
      parts.push({ path: source, kind: 'attachment', mediaType, size: described.size, sha256: described.sha256, chunks: described.chunks, origin: { type: 'file', file, size: described.size } });
    }

    let snapshotGeneration = 0;
    if (cap.snapshots === null) {
      incomplete.push({ area: 'snapshots', path: INDEX_PATH, reason: 'missing' });
    } else {
      snapshotGeneration = cap.snapshots.generation;
      const srcStore = new ObjectStore(path.join(cap.projectDirectory, 'snapshots'), {
        create: false, hostId: this.#owner.hostId, isProcessAlive: this.#isProcessAlive, now: this.#now, fsOps: this.#fs,
      });
      let index = null;
      let indexReason = null;
      try {
        await srcStore.init();
        const chunks = [];
        for await (const piece of srcStore.readBlob(cap.snapshots.indexBlob, { kind: 'snapshot-index', signal })) chunks.push(piece);
        index = parseJsonBytes(Buffer.concat(chunks), 'snapshot index');
      } catch (error) {
        throwIfProjectCapacityError(error);
        if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
        if (!(error instanceof StorageError)) throw error;
        indexReason = error.code === 'E_STORAGE_NOT_FOUND' ? 'missing' : 'unreadable';
      }
      if (index !== null) {
        if (!isPlainObject(index) || index.format !== INDEX_FORMAT || index.formatVersion !== 1 || index.generation !== cap.snapshots.generation) {
          throw conflict('The snapshot index differs from the capture.', { reason: 'generation' });
        }
        if (!Array.isArray(index.entries) || index.entries.length !== cap.snapshots.entryCount) {
          throw conflict('The snapshot index holds another number of entries than the capture.', { reason: 'entry-count' });
        }
        const ids = new Set();
        const shapeOk = index.entries.every((entry) => {
          if (!isPlainObject(entry) || typeof entry.id !== 'string' || !SNAPSHOT_ID_RE.test(entry.id) || entry.id === 'index') return false;
          if (ids.has(entry.id) || !blobShapeOk(entry.body)) return false;
          ids.add(entry.id);
          return true;
        });
        if (!shapeOk) {
          incomplete.push({ area: 'snapshots', path: INDEX_PATH, reason: 'unreadable' });
        } else {
          parts.push({ path: INDEX_PATH, kind: 'snapshot-index', ...cap.snapshots.indexBlob, origin: { type: 'object', store: srcStore, area: 'snapshots' } });
          for (const entry of index.entries) {
            try {
              await checkCapturedSnapshotSchema(srcStore, entry.body, project.schemaVersion, signal);
            } catch (error) {
              throwIfProjectCapacityError(error);
              if (error?.code === 'E_STORAGE_CONFLICT' || error?.code === 'E_STORAGE_CANCELLED') throw error;
              incomplete.push({ area:'snapshots', path:`snapshots/${entry.id}.json`, reason:error?.code === 'E_STORAGE_NOT_FOUND' ? 'missing' : 'unreadable' });
              continue;
            }
            parts.push({ path: `snapshots/${entry.id}.json`, kind: 'snapshot-body', size: entry.body.size, sha256: entry.body.sha256, chunks: entry.body.chunks, origin: { type: 'object', store: srcStore, area: 'snapshots' } });
          }
        }
      } else {
        incomplete.push({ area: 'snapshots', path: INDEX_PATH, reason: indexReason });
      }
    }

    let seriesId;
    let seriesVersion = null;
    if (cap.series !== null) {
      seriesId = cap.series.seriesId;
      seriesVersion = cap.series.version;
      let reason = null;
      let record = null;
      if (cap.series.bytes === null) {
        reason = 'unreadable';
      } else {
        try {
          record = parseJsonBytes(cap.series.bytes, 'series');
        } catch (error) {
          throwIfProjectCapacityError(error);
          reason = 'unreadable';
        }
        if (reason === null) {
          if (!isPlainObject(record) || record.id !== seriesId || !Array.isArray(record.world) || !Array.isArray(record.relationships)
            || typeof record.title !== 'string' || record.title.length > 500 || !Number.isSafeInteger(record.version)) {
            reason = 'unreadable';
          } else if (record.version !== seriesVersion) {
            reason = 'changed-during-capture';
          }
        }
      }
      if (reason !== null) {
        incomplete.push({ area: 'series', path: SERIES_PATH, reason });
      } else {
        const bible = { schemaVersion: 1, sourceSeriesId: seriesId, title: record.title, world: record.world, relationships: record.relationships, seriesVersion };
        const bytes = Buffer.from(JSON.stringify(bible), 'utf8');
        parts.push({ path: SERIES_PATH, kind: 'series-bible', ...describeBytes(bytes), origin: { type: 'bytes', bytes } });
      }
    }

    let profileHash = null;
    let profileArea = 'excluded';
    if (cap.profile.included) {
      profileArea = 'included';
      if (cap.profile.bytes === null || !validProfile(cap.profile.bytes)) {
        incomplete.push({ area: 'profile', path: PROFILE_PATH, reason: 'unreadable' });
      } else {
        profileHash = sha256Hex(cap.profile.bytes);
        if (cap.profile.profileHash !== null && cap.profile.profileHash !== profileHash) throw conflict('The profile hash differs from the profile bytes.', { reason: 'profile' });
        parts.push({ path: PROFILE_PATH, kind: 'profile', ...describeBytes(cap.profile.bytes), origin: { type: 'bytes', bytes: cap.profile.bytes } });
      }
    }

    const source = {
      projectId,
      projectTitle,
      projectRevision: cap.projectRevision,
      schemaVersion: project.schemaVersion,
      seriesVersion,
      snapshotGeneration,
      profileHash,
      ...(seriesId === undefined ? {} : { seriesId }),
    };
    return { project, parts, incomplete, source, optionalAreas: { profile: profileArea }, attachmentSources };
  }

  /** W7-BackupRecovery: writes all objects of the candidate (pass B). Missing, damaged or changed sources become incomplete entries; failures of this store propagate. */
  async #writeParts({ candidate, store, signal, onProgress }) {
    const parts = [];
    const incomplete = [...candidate.incomplete];
    let index = 0;
    for (const part of candidate.parts) {
      throwIfCancelled(signal);
      index += 1;
      onProgress?.({ phase: 'objects', bytesDone: 0, bytesTotal: null, itemsDone: index, itemsTotal: candidate.parts.length });
      const origin = part.origin;
      const clean = ({ origin: _origin, ...rest }) => rest;
      if (origin.type === 'bytes') {
        const written = await store.putBlob(origin.bytes, { kind: part.kind, signal });
        if (written.sha256 !== part.sha256 || written.size !== part.size || written.chunks.join() !== part.chunks.join()) {
          throw conflict('A written part differs from its description.', { reason: 'internal' });
        }
        parts.push(clean(part));
        continue;
      }
      if (origin.type === 'file') {
        let written;
        try {
          written = await store.putBlob(streamFile(origin.file, origin.size, this.#fs, signal), { kind: 'attachment', mediaType: part.mediaType, signal });
        } catch (error) {
          throwIfProjectCapacityError(error);
          if (error instanceof SourceReadError) {
            incomplete.push({ area: 'attachment', path: part.path, reason: error.reason });
            continue;
          }
          throw error;
        }
        if (written.sha256 !== part.sha256 || written.size !== part.size || written.chunks.join() !== part.chunks.join()) {
          incomplete.push({ area: 'attachment', path: part.path, reason: 'changed-during-capture' });
          continue;
        }
        parts.push(clean(part));
        continue;
      }
      // object-type part: copy object files unchanged (readObjectFile → putObjectFile, DATENVERTRAG §5.2), verify at the target
      let failure = null;
      for (const id of part.chunks) {
        throwIfCancelled(signal);
        let file = null;
        try {
          file = await origin.store.readObjectFile(id, { signal });
        } catch (error) {
          throwIfProjectCapacityError(error);
          if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
          if (!(error instanceof StorageError)) throw error;
          failure = error.code === 'E_STORAGE_NOT_FOUND' ? 'missing' : 'unreadable';
          break;
        }
        await store.putObjectFile(file, { expectedId: id, signal });
      }
      if (failure === null) {
        try {
          await drain(store.readBlob(part, { kind: part.kind, signal }));
        } catch (error) {
          throwIfProjectCapacityError(error);
          if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
          if (!(error instanceof StorageError)) throw error;
          failure = 'unreadable';
        }
      }
      if (failure !== null) {
        incomplete.push({ area: origin.area, path: part.path, reason: failure });
        continue;
      }
      parts.push(clean(part));
    }
    return { parts, incomplete };
  }

  async #neededBytes(store, parts) {
    let needed = 64 * 1024 + parts.length * 1024;
    for (const part of parts) {
      for (let position = 0; position < part.chunks.length; position += 1) {
        if (await store.has(part.chunks[position])) continue;
        needed += position < part.chunks.length - 1 ? BLOB_CHUNK_BYTES : part.size - position * BLOB_CHUNK_BYTES;
      }
    }
    return needed;
  }

  /** W7-BackupRecovery: verification of the temporary manifest (DATENVERTRAG §5.3 step 4): validation, every part read in full, reassembly. */
  async #verifyTemporary({ tmpFile, manifest, store, signal, project }) {
    let stat;
    try {
      stat = await this.#fs.stat(tmpFile);
    } catch (error) {
      throw toStorageError(error, 'verify');
    }
    if (stat.size > MANIFEST_LIMITS.maxBytes) throw limit('The manifest exceeds 32 MiB.', { size: stat.size });
    const checked = validateManifest(parseJsonBytes(await this.#fs.readFile(tmpFile), 'temporary manifest'));
    if (checked.stateId !== manifest.stateId || checked.contentHash !== manifest.contentHash) throw corrupt('The temporary manifest differs from the publication.');
    checkProjectAssemblySize(checked);
    const coreChunks = [];
    const scenes = new Map();
    for (const part of checked.parts) {
      throwIfCancelled(signal);
      const keepCore = part.kind === 'project-core';
      const keepScene = part.kind === 'scene-blocks';
      const pieces = keepCore || keepScene ? [] : null;
      for await (const piece of store.readBlob(part, { kind: part.kind, signal })) {
        if (pieces !== null) pieces.push(piece);
      }
      if (keepCore) coreChunks.push(...pieces);
      if (keepScene) scenes.set(part.path.slice('project/scenes/'.length, -'.blocks.json'.length), Buffer.concat(pieces));
    }
    const assembled = assembleProject(Buffer.concat(coreChunks), scenes, { validate: validateProject });
    // A resumed publication has no capture to compare with (project === null): it is validated and reassembled only.
    if (project !== null && !semanticEqual(assembled, project)) throw corrupt('The reassembled project differs from the captured project.');
    return checked;
  }

  async #publishTemporary({ dir, tmpName, finalName, complete }) {
    const tmp = path.join(dir, 'states', tmpName);
    if (complete) {
      await renameWithRetry(tmp, path.join(dir, 'states', finalName), { rename: this.#fs.rename });
      return;
    }
    const incompleteDir = path.join(dir, 'states', 'incomplete');
    await this.#fs.mkdir(incompleteDir, { recursive: true });
    await renameWithRetry(tmp, path.join(incompleteDir, finalName), { rename: this.#fs.rename });
    for (const name of await this.#listNames(incompleteDir)) {
      if (STATE_NAME_RE.test(name) && name !== finalName) await this.#unlinkIfExists(path.join(incompleteDir, name));
    }
  }

  async #writeTemporary(tmpFile, manifest) {
    const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`, 'utf8');
    if (bytes.length > MANIFEST_LIMITS.maxBytes) throw limit('The manifest exceeds 32 MiB.', { size: bytes.length });
    let handle;
    try {
      handle = await this.#fs.open(tmpFile, 'wx', 0o600);
      await handle.writeFile(bytes);
      await handle.sync();
    } catch (error) {
      throw toStorageError(error, 'write-manifest');
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }

  /** W7-BackupRecovery: the publication of one state for the primary location (DATENVERTRAG §5.3). */
  async #runOne({ projectId, projectTitle, capture, reason, signal, onProgress, bound, app }) {
    const dir = path.join(this.#primaryRoot, projectId);
    let release = null;
    let result;
    try {
      await this.#ensureRoot(this.#primaryRoot, { create: true });
      await this.#ensureUnit(dir, projectId, projectTitle);
      await this.#prepareStates(dir);
      release = this.#enter(dir);
      result = await this.#publishLocked({ dir, projectId, projectTitle, capture, reason, signal, onProgress, bound, app });
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
      if (!(error instanceof StorageError)) throw error;
      const outcome = await this.#failed(projectId, error, reason);
      result = outcome;
    } finally {
      if (release !== null) release();
    }
    return result;
  }

  async #failed(projectId, error, reason) {
    await this.#event(path.join(this.#primaryRoot, projectId), { event: 'failed', reason, detail: { code: error.code } }).catch(() => {});
    await this.#updateStatus(projectId, entry => {
      entry.lastRun = { status: 'failed', at: iso(this.#now()), backupId: null, reason, errorCode: error.code };
    });
    return {
      status: 'failed',
      backupId: null,
      stateId: null,
      contentHash: null,
      completeness: null,
      errorCode: error.code,
      detail: error.detail ?? {},
      secondary: await this.#secondaryNow(projectId),
    };
  }

  /** W7-BackupRecovery: the secondary status as it stands, for results of runs that did not reach the secondary copy. */
  async #secondaryNow(projectId) {
    if (this.#secondaryRoot === null) return { status: 'disabled' };
    const record = (await this.#readStatus()).projects[projectId]?.secondary;
    if (record?.state === 'pending') return { status: 'pending', reason: record.reason };
    return { status: 'unchanged', reason: 'not-attempted' };
  }

  async #publishLocked({ dir, projectId, projectTitle, capture, reason, signal, onProgress, bound, app }) {
    const createdAt = iso(this.#now());
    const backupId = randomUUID();
    const stateId = randomUUID();
    const store = this.#storeFor(this.#primaryRoot, projectId);
    await store.init();

    const leftover = await this.#resumeLocked({ dir, root: this.#primaryRoot, projectId, location: 'primary' });
    if (leftover.action === 'busy') {
      throw new StorageError('E_STORAGE_BUSY', 'The backup location is busy with another writer.', { detail: { owner: leftover.owner ?? null } });
    }

    onProgress?.({ phase: 'capture', bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
    const candidate = await this.#capturePass({ projectId, projectTitle, capture, signal });
    await this.#hook('captured', { projectId, backupId, dir }, signal);

    const needed = await this.#neededBytes(store, candidate.parts);
    const space = await checkFreeSpace(dir, needed);
    if (!space.ok) throw new StorageError('E_STORAGE_NO_SPACE', 'The backup location has not enough free space.', { detail: { free: space.free, needed } });

    const stateName = stateFileName(createdAt, backupId);
    const stateTmp = `.${backupId}.${stateId}.tmp`;
    const objectRoots = [...new Set(candidate.parts.flatMap(part => part.chunks))];
    await this.#writeIntent(dir, { op: 'publish', backupId, stateId, stateName, stateTmp, objectRoots, mirror: false, startedAt: createdAt, owner: this.#owner });
    await this.#hook('intent', { projectId, backupId, dir }, signal);

    const written = await this.#writeParts({ candidate, store, signal, onProgress });
    const finalIncomplete = written.incomplete.map(entry => ({ ...entry }));
    this.#assertResearchCovered(candidate, written);
    await this.#hook('objects', { projectId, backupId, dir }, signal);

    const manifest = buildManifest({
      stateId, backupId, kind: 'automatic', reason, createdAt, app, source: candidate.source,
      optionalAreas: candidate.optionalAreas, parts: written.parts.map(part => ({ ...part })), incomplete: finalIncomplete,
    });
    if (manifest.completeness === 'complete') {
      const newest = (await this.#completeStates(dir))[0];
      if (newest && newest.contentHash === manifest.contentHash) {
        await this.#hook('cleared', { projectId, backupId, dir }, signal);
        await this.#clearIntent(dir);
        await this.#event(dir, { event: 'unchanged', reason, backupId: newest.backupId, detail: { contentHash: manifest.contentHash } });
        const secondary = await this.#syncSecondary({ bound, projectId, projectTitle, signal, primaryDir: dir });
        await this.#updateStatus(projectId, entry => {
          entry.lastRun = { status: 'unchanged', at: iso(this.#now()), backupId: newest.backupId, reason, errorCode: null };
        });
        return {
          status: 'unchanged', backupId: newest.backupId, stateId: newest.stateId, contentHash: manifest.contentHash, completeness: 'complete', secondary,
        };
      }
    }

    const tmpFile = path.join(dir, 'states', stateTmp);
    await this.#writeTemporary(tmpFile, manifest);
    await this.#hook('manifest-tmp', { projectId, backupId, dir }, signal);

    onProgress?.({ phase: 'verify', bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
    await this.#hook('verify', { projectId, backupId, dir }, signal);
    await this.#verifyTemporary({ tmpFile, manifest, store, signal, project: candidate.project });

    const complete = manifest.completeness === 'complete';
    await this.#hook('publish', { projectId, backupId, dir }, signal);
    await this.#publishTemporary({ dir, tmpName: stateTmp, finalName: stateName, complete });
    await this.#event(dir, { event: complete ? 'published' : 'incomplete', reason, backupId, detail: { contentHash: manifest.contentHash, incomplete: finalIncomplete.map(entry => entry.reason) } });

    if (complete) {
      await this.#hook('rotate', { projectId, backupId, dir }, signal);
      await this.#rotate({ dir, root: this.#primaryRoot, projectId, location: 'primary', backupId });
    }
    await this.#hook('gc', { projectId, backupId, dir }, signal);
    onProgress?.({ phase: 'gc', bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
    await this.#collect({ dir, store, signal, onProgress });
    await this.#hook('cleared', { projectId, backupId, dir }, signal);
    await this.#clearIntent(dir);

    const secondary = await this.#syncSecondary({ bound, projectId, projectTitle, signal, primaryDir: dir });
    await this.#updateStatus(projectId, entry => {
      entry.lastRun = { status: complete ? 'published' : 'incomplete', at: iso(this.#now()), backupId, reason, errorCode: null };
    });
    return {
      status: complete ? 'published' : 'incomplete',
      backupId,
      stateId,
      contentHash: manifest.contentHash,
      completeness: manifest.completeness,
      secondary,
    };
  }

  /** W7-BackupRecovery: every research reference is either a part or listed as incomplete under its manifest path (P-6). */
  #assertResearchCovered(candidate, written) {
    const covered = new Set([...written.parts.map(part => part.path), ...written.incomplete.map(entry => entry.path)]);
    for (const source of candidate.attachmentSources) {
      if (!covered.has(attachmentIncompletePath(source))) throw conflict('A research attachment is neither a part nor incomplete.', { reason: 'internal' });
    }
  }

  // ---- secondary location (R-30 … R-34) ----

  async #syncSecondary({ bound, projectId, projectTitle, signal, primaryDir }) {
    if (bound === null) return { status: 'disabled' };
    const newest = (await this.#completeStates(primaryDir))[0];
    if (!newest) return { status: 'unchanged', reason: 'no-complete-primary' };
    try {
      const outcome = await this.#mirror({ root: bound, projectId, projectTitle, source: newest, primaryDir, signal });
      await this.#updateStatus(projectId, entry => {
        entry.secondary = {
          state: 'ok', reason: null, since: null, lastSuccessAt: iso(this.#now()), lastBackupId: newest.backupId, attempts: 0, nextAttemptAt: null,
        };
      });
      await this.#event(primaryDir, { event: 'secondary-caught-up', reason: 'secondary', backupId: newest.backupId, detail: { outcome } });
      return { status: outcome };
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
      if (!(error instanceof StorageError)) throw error;
      const previousRecord = (await this.#readStatus()).projects[projectId]?.secondary ?? null;
      const wasUsable = previousRecord !== null && (previousRecord.lastSuccessAt !== null || previousRecord.lastBackupId !== null);
      const reason = await this.#secondaryReason(error, bound, wasUsable);
      await this.#updateStatus(projectId, entry => {
        const previous = entry.secondary ?? {};
        const attempts = (previous.state === 'pending' ? previous.attempts ?? 0 : 0) + 1;
        entry.secondary = {
          state: 'pending',
          reason,
          since: previous.state === 'pending' && previous.since ? previous.since : iso(this.#now()),
          lastSuccessAt: previous.lastSuccessAt ?? null,
          lastBackupId: previous.lastBackupId ?? null,
          attempts,
          nextAttemptAt: iso(this.#now() + retryDelayMs(attempts)),
        };
      });
      await this.#event(primaryDir, { event: 'secondary-pending', reason, backupId: newest.backupId, detail: { code: error.code } });
      return { status: 'pending', reason };
    }
  }

  /**
   * W7-BackupRecovery: maps a secondary failure to its reason (DATENVERTRAG §5.7). A folder that is missing is 'removed' when the
   * location had been usable before, otherwise 'unavailable'; a drive that is not present is 'unavailable' as well.
   */
  async #secondaryReason(error, root, wasUsable) {
    switch (error.code) {
      case 'E_STORAGE_NO_SPACE': return 'no-space';
      case 'E_STORAGE_PERMISSION': return 'permission';
      case 'E_STORAGE_UNAVAILABLE': return 'unavailable';
      case 'E_STORAGE_NOT_FOUND': {
        if (error.detail?.reason !== 'root-missing') return 'io-error';
        const drive = path.parse(root).root;
        const present = await fs.stat(drive).then(() => true, () => false);
        if (!present) return 'unavailable';
        return wasUsable ? 'removed' : 'unavailable';
      }
      default: return 'io-error';
    }
  }

  /** W7-BackupRecovery: copies one complete primary state to the secondary location (its own objects, the same backupId). */
  async #mirror({ root, projectId, projectTitle, source, primaryDir, signal }) {
    const dstDir = path.join(root, projectId);
    await this.#ensureRoot(root, { create: false });
    const primaryStore = this.#storeFor(this.#primaryRoot, projectId);
    await primaryStore.init();
    const release = this.#enter(dstDir);
    let lease = null;
    try {
      await this.#ensureUnit(dstDir, projectId, projectTitle);
      await this.#prepareStates(dstDir);
      const dstStore = this.#storeFor(root, projectId);
      await dstStore.init();
      const pinned = await primaryStore.withLock(async () => {
        const fresh = (await this.#allStates(primaryDir)).find(entry => entry.location === 'states' && entry.valid
          && entry.stateId === source.stateId && entry.manifest.source.projectId === projectId);
        if (!fresh || fresh.completeness !== 'complete' || fresh.kind !== 'automatic' || !isDeepStrictEqual(fresh.manifest, source.manifest)) {
          throw new StorageError('E_STORAGE_NOT_FOUND', 'The primary state changed before the secondary copy could pin it.', { detail: { reason: 'primary-rotated' } });
        }
        const handle = await primaryStore.acquireLease({ states: [source.stateId], objects: [], owner: this.#owner });
        return { handle, manifest: fresh.manifest };
      });
      lease = pinned.handle;
      const manifest = pinned.manifest;
      if (!(await this.#exists(path.join(primaryDir, 'states', source.name)))) {
        throw new StorageError('E_STORAGE_NOT_FOUND', 'The primary state was removed before the copy.', { detail: { reason: 'primary-rotated' } });
      }
      const leftover = await this.#resumeLocked({ dir: dstDir, root, projectId, location: 'secondary' });
      if (leftover.action === 'busy') throw new StorageError('E_STORAGE_BUSY', 'The secondary location is busy.', { detail: { owner: leftover.owner ?? null } });
      const stateId = randomUUID();
      const stateName = stateFileName(manifest.createdAt, manifest.backupId);
      const stateTmp = `.${manifest.backupId}.${stateId}.tmp`;
      const objectRoots = [...new Set(manifest.parts.flatMap(part => part.chunks))];
      await this.#writeIntent(dstDir, { op: 'publish', backupId: manifest.backupId, stateId, stateName, stateTmp, objectRoots, mirror: true, startedAt: iso(this.#now()), owner: this.#owner });
      await this.#hook('secondary-intent', { projectId, backupId: manifest.backupId, dir: dstDir }, signal);

      for (const part of manifest.parts) {
        for (const id of part.chunks) {
          throwIfCancelled(signal);
          const file = await primaryStore.readObjectFile(id, { signal });
          await dstStore.putObjectFile(file, { expectedId: id, signal });
        }
        await drain(dstStore.readBlob(part, { kind: part.kind, signal }));
      }
      const existing = (await this.#completeStates(dstDir)).find(entry => entry.backupId === manifest.backupId);
      if (existing) {
        // Rotation may write its own journal entry; the publication intent is cleared last, as in §5.3 step 8.
        await this.#rotate({ dir: dstDir, root, projectId, location: 'secondary', backupId: manifest.backupId });
        await this.#collect({ dir: dstDir, store: dstStore, signal });
        await this.#clearIntent(dstDir);
        return 'unchanged';
      }
      const copied = buildManifest({
        stateId, backupId: manifest.backupId, kind: manifest.kind, reason: manifest.reason, createdAt: manifest.createdAt, app: manifest.app,
        source: manifest.source, optionalAreas: manifest.optionalAreas, parts: manifest.parts.map(part => ({ ...part })), incomplete: manifest.incomplete,
      });
      if (copied.contentHash !== manifest.contentHash) throw corrupt('The copied manifest differs from its source.');
      const tmpFile = path.join(dstDir, 'states', stateTmp);
      await this.#writeTemporary(tmpFile, copied);
      await this.#hook('secondary-manifest-tmp', { projectId, backupId: manifest.backupId, dir: dstDir }, signal);
      await this.#publishTemporary({ dir: dstDir, tmpName: stateTmp, finalName: stateName, complete: true });
      await this.#event(dstDir, { event: 'published', reason: 'secondary', backupId: manifest.backupId, detail: { contentHash: copied.contentHash } });
      await this.#rotate({ dir: dstDir, root, projectId, location: 'secondary', backupId: manifest.backupId });
      await this.#collect({ dir: dstDir, store: dstStore, signal });
      await this.#clearIntent(dstDir);
      return 'published';
    } finally {
      if (lease !== null) await lease.release().catch(() => {});
      release();
    }
  }

}
