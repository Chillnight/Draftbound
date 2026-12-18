// W7-BackupRecovery: manual snapshot store in <project>/snapshots (DATENVERTRAG §4; SCHNITTSTELLEN §6, §14a).
// Each snapshot body is one blob of the object store; identical content shares its objects. The index is a checkpoint
// (index.json) plus a framed log (index-<logSeq>.log) with one record per change. The reminder counter lives in the same
// log, so creating a snapshot and counting it change atomically (PLAN D5). Writes run one at a time in this process and
// under the store lock; long work (compression) runs outside the lock, protected by a read contract (DATENVERTRAG §5.8).
// Reads never repair, create or lock anything. Nothing is deleted automatically (R-40).
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validateSnapshotRecord, wordCount, blocksText } from '../project.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, requiredSnapshotImageSchema } from '../public/manuscript-image-model.mjs';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry, defaultFs } from './storage-error.mjs';
import { legacyBackupName, pendingEmbeddedIndex, writeProjectSafetyCopies } from './project-save.mjs';
import { ObjectStore, BLOB_CHUNK_LIMITS } from './object-store.mjs';
import {
  FRAMED_LOG_LIMITS, openLog, appendRecord, iterateRecords, repairLog, needsCheckpoint, createCheckpointed, rotateCheckpoint,
} from './framed-log.mjs';
import { OWNERSHIP_LIMITS, isOwnerRecord, isProcessAliveDefault, listLocks, assertWriterOwner, WRITER_LOCK_FILE } from './ownership.mjs';
import { guardedPublish, projectRevision } from './project-revision.mjs';
import { verifyProjectParts } from './project-modules.mjs';

const MiB = 1024 * 1024;
const CHUNK_BYTES = 4 * MiB;
const INDEX_OVERHEAD_BYTES = 512;
const INDEX_BLOB_MAX_CHUNKS = BLOB_CHUNK_LIMITS['snapshot-index'];
const LOCK_TIMEOUT_MS = 30_000;
const REMINDER_THRESHOLD = 5;
const REMINDER_SNOOZE = 10;
const FORMAT_VERSION = 1;
const STORE_FORMAT = 'draftbound-snapshot-store';
const INDEX_FORMAT = 'draftbound-snapshot-index';
const ID_RE = /^[\w-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const LOG_NAME_RE = /^index-(\d{1,15})\.log$/;
const MIGRATED_FROM_RE = /^[\w-]{1,40}$/;
const ORIGINS = Object.freeze(['user', 'restore-safety']);
const TARGET_TYPES = Object.freeze(['chapter', 'scene']);
const ENTRY_KEYS = Object.freeze(['id', 'createdAt', 'label', 'targetType', 'targetId', 'chapterId', 'title', 'origin', 'migratedFrom', 'body', 'stats']);
const REMINDER_KEYS = Object.freeze(['userCreated', 'snoozeBase', 'dismissedAt']);
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** W7-BackupRecovery: limits of the snapshot store (DATENVERTRAG §4.5, §5.6). The constructor may inject smaller values for tests. */
export const SNAPSHOT_STORE_LIMITS = Object.freeze({
  maxEntries: 100_000,
  maxIndexBytes: 64 * MiB,
  maxLogBytes: 8 * MiB,
  maxLogRecords: 1000,
  maxAllLogBytes: 16 * MiB,
  maxBodyBytes: 20 * MiB,
  maxEntryBytes: 8 * 1024,
  maxListLimit: 500,
  maxLeaseObjects: OWNERSHIP_LIMITS.maxLeaseObjects,
});

const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const limit = (message, detail) => new StorageError('E_STORAGE_LIMIT', message, { detail });
const conflict = (message, detail) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const notFound = (message, detail) => new StorageError('E_STORAGE_NOT_FOUND', message, { detail });
const unsupported = (message, detail) => new StorageError('E_STORAGE_UNSUPPORTED_VERSION', message, { detail });
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const iso = ms => new Date(ms).toISOString();
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');
const defaultReminder = () => ({ userCreated: 0, snoozeBase: null, dismissedAt: null });

/** W7-BackupRecovery: canonical JSON (sorted keys, undefined dropped): equal content gives equal bytes, so shared bodies dedupe. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

/** W7-BackupRecovery: Blob descriptor of an in-memory byte array (DATENVERTRAG §2.3): size, SHA-256, chunk ids of 4 MiB pieces. */
function planBlob(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) chunks.push(sha256Hex(bytes.subarray(offset, offset + CHUNK_BYTES)));
  return { size: bytes.length, sha256: sha256Hex(bytes), chunks };
}

/** W7-BackupRecovery: Blob descriptor of an async byte stream; holds one 4 MiB chunk at a time. */
async function planStream(pieces) {
  const chunks = [];
  const total = createHash('sha256');
  let current = createHash('sha256');
  let filled = 0;
  let size = 0;
  for await (const piece of pieces) {
    total.update(piece);
    size += piece.length;
    for (let offset = 0; offset < piece.length;) {
      const take = Math.min(CHUNK_BYTES - filled, piece.length - offset);
      current.update(piece.subarray(offset, offset + take));
      filled += take;
      offset += take;
      if (filled === CHUNK_BYTES) {
        chunks.push(current.digest('hex'));
        current = createHash('sha256');
        filled = 0;
      }
    }
  }
  if (filled > 0) chunks.push(current.digest('hex'));
  return { size, sha256: total.digest('hex'), chunks };
}

function sameBlob(a, b) {
  return a.size === b.size && a.sha256 === b.sha256 && a.chunks.length === b.chunks.length && a.chunks.every((id, index) => id === b.chunks[index]);
}

function assertBlobShape(blob, maxBytes) {
  if (!isPlainObject(blob) || Object.keys(blob).some(key => !['size', 'sha256', 'chunks'].includes(key))) throw corrupt('Snapshot body descriptor is invalid.');
  if (!isCount(blob.size) || blob.size > maxBytes || typeof blob.sha256 !== 'string' || !HEX64_RE.test(blob.sha256)) throw corrupt('Snapshot body descriptor is invalid.');
  if (!Array.isArray(blob.chunks) || blob.chunks.length !== Math.ceil(blob.size / CHUNK_BYTES)) throw corrupt('Snapshot body descriptor is invalid.');
  if (!blob.chunks.every(id => typeof id === 'string' && HEX64_RE.test(id))) throw corrupt('Snapshot body descriptor is invalid.');
}

/** W7-BackupRecovery: Strict shape check of one index entry (DATENVERTRAG §4.3); loaded data is never trusted. */
function assertEntry(entry) {
  if (!isPlainObject(entry) || Object.keys(entry).some(key => !ENTRY_KEYS.includes(key))) throw corrupt('Snapshot index entry is invalid.');
  if (typeof entry.id !== 'string' || !ID_RE.test(entry.id)) throw corrupt('Snapshot index entry id is invalid.');
  if (typeof entry.createdAt !== 'string' || Number.isNaN(Date.parse(entry.createdAt))) throw corrupt('Snapshot index entry time is invalid.');
  if (typeof entry.label !== 'string' || entry.label.length > 300) throw corrupt('Snapshot index entry label is invalid.');
  if (!TARGET_TYPES.includes(entry.targetType)) throw corrupt('Snapshot index entry target is invalid.');
  for (const key of ['targetId', 'chapterId']) {
    if (typeof entry[key] !== 'string' || entry[key].length > 100) throw corrupt('Snapshot index entry reference is invalid.');
  }
  if (typeof entry.title !== 'string' || entry.title.length > 500) throw corrupt('Snapshot index entry title is invalid.');
  if (!ORIGINS.includes(entry.origin)) throw corrupt('Snapshot index entry origin is invalid.');
  if (entry.migratedFrom !== undefined && (typeof entry.migratedFrom !== 'string' || !MIGRATED_FROM_RE.test(entry.migratedFrom))) {
    throw corrupt('Snapshot index entry migration marker is invalid.');
  }
  assertBlobShape(entry.body, SNAPSHOT_STORE_LIMITS.maxBodyBytes);
  if (!isPlainObject(entry.stats) || !isCount(entry.stats.words) || !isCount(entry.stats.comments) || Object.keys(entry.stats).length !== 2) {
    throw corrupt('Snapshot index entry statistics are invalid.');
  }
}

function assertReminder(reminder) {
  if (!isPlainObject(reminder) || Object.keys(reminder).some(key => !REMINDER_KEYS.includes(key))) throw corrupt('Reminder state is invalid.');
  if (!isCount(reminder.userCreated)) throw corrupt('Reminder state is invalid.');
  for (const key of ['snoozeBase', 'dismissedAt']) {
    if (reminder[key] !== null && !isCount(reminder[key])) throw corrupt('Reminder state is invalid.');
  }
}

function exactKeys(record, required, optional = []) {
  for (const key of required) if (!Object.hasOwn(record, key)) throw corrupt('Log record lacks a required field.', { field: key });
  for (const key of Object.keys(record)) if (!required.includes(key) && !optional.includes(key)) throw corrupt('Log record has an unknown field.', { field: key });
}

/** W7-BackupRecovery: Parses and shape-checks one log payload (DATENVERTRAG §4.3 record types). */
function parseRecord(payload) {
  let record;
  try {
    record = JSON.parse(utf8.decode(payload));
  } catch (cause) {
    throw corrupt('Log record is not valid UTF-8 JSON.', { cause: String(cause?.message ?? cause) });
  }
  if (!isPlainObject(record) || !Number.isSafeInteger(record.seq) || record.seq < 1) throw corrupt('Log record has no valid sequence.');
  switch (record.t) {
    case 'create':
      exactKeys(record, ['seq', 't', 'entry'], ['uc']);
      assertEntry(record.entry);
      if (record.uc !== undefined && record.uc !== 0 && record.uc !== 1) throw corrupt('Log record counter is invalid.');
      if ((record.uc ?? 0) === 1 && record.entry.origin !== 'user') throw corrupt('Only user snapshots count for the reminder.');
      break;
    case 'delete':
      exactKeys(record, ['seq', 't', 'id']);
      if (typeof record.id !== 'string' || !ID_RE.test(record.id)) throw corrupt('Log record id is invalid.');
      break;
    case 'reminder':
      exactKeys(record, ['seq', 't', 'state']);
      assertReminder(record.state);
      break;
    default:
      throw corrupt('Unknown log record type.');
  }
  return record;
}

/** W7-BackupRecovery: The reminder view of DATENVERTRAG §4.4 (SCHNITTSTELLEN §6): show, userSnapshots, userCreated, snoozed. */
export function reminderView({ entries, reminder }) {
  let userSnapshots = 0;
  for (const entry of entries) if (entry.origin === 'user') userSnapshots += 1;
  const { userCreated, snoozeBase, dismissedAt } = reminder;
  const show = userSnapshots >= REMINDER_THRESHOLD
    && (snoozeBase === null || userCreated - snoozeBase >= REMINDER_SNOOZE)
    && (dismissedAt === null || userCreated > dismissedAt);
  const snoozed = snoozeBase !== null && userCreated - snoozeBase < REMINDER_SNOOZE;
  return { show, userSnapshots, userCreated, snoozed };
}

function entryBytesOf(entry) {
  return Buffer.byteLength(JSON.stringify(entry), 'utf8');
}

function addEntry(state, entry) {
  if (state.entries.has(entry.id)) throw corrupt('Snapshot id occurs twice in the index.');
  state.entries.set(entry.id, entry);
  state.indexBytes += entryBytesOf(entry) + 1;
  state.sorted = null;
}

function removeEntry(state, id) {
  const entry = state.entries.get(id);
  if (!entry) throw corrupt('Log removes a snapshot that is not in the index.');
  state.entries.delete(id);
  state.indexBytes -= entryBytesOf(entry) + 1;
  state.sorted = null;
}

/** W7-BackupRecovery: Applies one validated record to the in-memory state (replay and live appends share this rule). */
function applyRecord(state, record) {
  if (record.t === 'create') {
    addEntry(state, record.entry);
    state.reminder.userCreated += record.uc ?? 0;
  } else if (record.t === 'delete') {
    removeEntry(state, record.id);
  } else {
    state.reminder = { ...record.state };
  }
  state.generation = record.seq;
}

function buildState(storeId, index) {
  const state = {
    storeId,
    generation: index.generation,
    logSeq: index.logSeq,
    entries: new Map(),
    reminder: { ...index.reminder },
    indexBytes: INDEX_OVERHEAD_BYTES,
    handle: null,
    damaged: null,
    sorted: null,
  };
  for (const entry of index.entries) {
    assertEntry(entry);
    addEntry(state, entry);
  }
  return state;
}

function checkpointBody(state) {
  return { format: INDEX_FORMAT, formatVersion: FORMAT_VERSION, entries: [...state.entries.values()], reminder: state.reminder };
}

/** W7-BackupRecovery: Streams the compacted index (the checkpoint body without logSeq) in canonical JSON; used for capture (SCHNITTSTELLEN §6). */
async function* indexPieces(state) {
  let text = '{"entries":[';
  let first = true;
  for (const entry of state.entries.values()) {
    text += `${first ? '' : ','}${canonicalJson(entry)}`;
    first = false;
    if (text.length >= 65536) {
      yield Buffer.from(text, 'utf8');
      text = '';
    }
  }
  text += `],"format":${JSON.stringify(INDEX_FORMAT)},"formatVersion":${FORMAT_VERSION},"generation":${state.generation},"reminder":${canonicalJson(state.reminder)}}`;
  yield Buffer.from(text, 'utf8');
}

/** W7-BackupRecovery: Newest first: createdAt descending, then id descending (SCHNITTSTELLEN §14a). Cached per generation. */
function orderedEntries(state) {
  if (state.sorted && state.sorted.generation === state.generation) return state.sorted.items;
  const items = [...state.entries.values()].map(entry => ({ entry, time: Date.parse(entry.createdAt) }));
  items.sort((a, b) => (b.time - a.time) || (a.entry.id < b.entry.id ? 1 : a.entry.id > b.entry.id ? -1 : 0));
  const list = items.map(item => item.entry);
  state.sorted = { generation: state.generation, items: list };
  return list;
}

function assertId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw invalid('Snapshot id is invalid.');
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw corrupt(`${label} is not valid JSON.`, { cause: String(cause?.message ?? cause) });
  }
}

function sameReminder(a, b) {
  return a.userCreated === b.userCreated && a.snoozeBase === b.snoozeBase && a.dismissedAt === b.dismissedAt;
}

/**
 * W7-BackupRecovery: the snapshot store of one project (DATENVERTRAG §4). Identity of a snapshot = project id + storeId +
 * snapshot id; expectedStoreId and expectedGeneration guard the mutations (E_STORAGE_CONFLICT on mismatch).
 */
export class SnapshotStore {
  #root;
  #owner;
  #isProcessAlive;
  #now;
  #projectId;
  #limits;
  #fs;
  #hooks;
  #objects;
  #cache = null;
  #queue = Promise.resolve();

  constructor(projectDirectory, { owner = null, isProcessAlive = isProcessAliveDefault, now = Date.now, projectId = null, limits = {}, fsOps = {}, hooks = {} } = {}) {
    if (typeof projectDirectory !== 'string' || !path.isAbsolute(projectDirectory)) throw invalid('projectDirectory must be an absolute path.');
    if (owner !== null && !isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
    if (projectId !== null && (typeof projectId !== 'string' || !ID_RE.test(projectId))) throw invalid('projectId is invalid.');
    for (const [key, value] of Object.entries(limits)) {
      if (!Object.hasOwn(SNAPSHOT_STORE_LIMITS, key)) throw invalid('Unknown snapshot store limit.');
      if (!Number.isSafeInteger(value) || value < 1) throw invalid('Snapshot store limits must be positive integers.');
    }
    this.#root = path.join(projectDirectory, 'snapshots');
    this.#owner = owner;
    this.#isProcessAlive = isProcessAlive;
    this.#now = now;
    this.#projectId = projectId;
    this.#limits = Object.freeze({ ...SNAPSHOT_STORE_LIMITS, ...limits });
    this.#fs = { ...defaultFs, ...fsOps };
    this.#hooks = hooks;
    this.#objects = new ObjectStore(this.#root, { create: true, hostId: owner?.hostId ?? null, isProcessAlive, now, fsOps: this.#fs });
  }

  get root() {
    return this.#root;
  }

  // ---- public API (SCHNITTSTELLEN §6) ----

  /** W7-BackupRecovery: Newest first, optional filters by target and chapter. Reads only; a missing store lists as empty with storeId null. */
  async list({ offset = 0, limit = 200, targetId, chapterId } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('offset must be a non-negative integer.');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.#limits.maxListLimit) throw invalid(`limit must be between 1 and ${this.#limits.maxListLimit}.`);
    for (const reference of [targetId, chapterId]) {
      if (reference !== undefined && (typeof reference !== 'string' || reference.length > 100)) throw invalid('Filter reference is invalid.');
    }
    const state = await this.#readState();
    if (state === null) return { storeId: null, projectId: this.#projectId, generation: 0, total: 0, entries: [] };
    let ordered = orderedEntries(state);
    if (targetId !== undefined || chapterId !== undefined) {
      ordered = ordered.filter(entry => (targetId === undefined || entry.targetId === targetId) && (chapterId === undefined || entry.chapterId === chapterId));
    }
    const entries = ordered.slice(offset, offset + limit).map(entry => structuredClone(entry));
    return { storeId: state.storeId, projectId: this.#projectId, generation: state.generation, total: ordered.length, entries };
  }

  /** W7-BackupRecovery: The complete validated snapshot (validateSnapshotRecord result plus origin). Verifies body and index agree. */
  async get(id, { expectedStoreId } = {}) {
    assertId(id);
    const state = await this.#readState();
    if (state === null) throw notFound('No snapshot store exists.');
    if (expectedStoreId !== undefined && expectedStoreId !== state.storeId) throw conflict('The snapshot store changed.', { reason: 'store-id' });
    const entry = state.entries.get(id);
    if (!entry) throw notFound('Snapshot not found.');
    return this.#validatedRecord(entry);
  }

  // Used on isolated library/restore staging copies. One index read, one validated body at a time.
  async minimumProjectSchema(schemaVersion) {
    if (schemaVersion >= FREE_MANUSCRIPT_IMAGE_SCHEMA) return schemaVersion;
    const state = await this.#readState();
    let minimum = schemaVersion;
    for (const entry of state?.entries.values() || []) {
      minimum = Math.max(minimum, requiredSnapshotImageSchema(await this.#validatedRecord(entry)));
    }
    return minimum;
  }

  /** Verify the durable index, complete logs and every reachable body without opening a writer or repairing anything. */
  async inspectConversionHistory({ signal, embeddedRecords = [] } = {}) {
    const check = () => signal?.throwIfAborted();
    check();
    let names;
    try { names = await this.#fs.readdir(this.#root); }
    catch (error) {
      if (error.code !== 'ENOENT') throw toStorageError(error, 'list-snapshots');
      return { minimumSchema: 0, count: 0, generation: null };
    }
    if (names.includes(path.basename(pendingEmbeddedIndex(path.dirname(this.#root))))) {
      throw conflict('An embedded restore is pending.', { reason: 'embedded-restore-pending' });
    }
    const meta = await this.#readMeta({ strict: true });
    if (meta === null) {
      if (names.length !== 0) throw new StorageError('E_STORAGE_INCOMPLETE', 'The snapshot store has no format marker.');
      return { minimumSchema: 0, count: 0, generation: null };
    }
    const indexStat = await this.#stat(this.#indexFile());
    if (!indexStat) throw new StorageError('E_STORAGE_INCOMPLETE', 'The snapshot store has no index.');
    if (indexStat.size > this.#limits.maxIndexBytes) throw limit('The snapshot index exceeds its size limit.');
    const index = await this.#readIndex({ strict: true });
    if (index.entries.length > this.#limits.maxEntries) throw limit('The snapshot index exceeds its entry limit.');
    const state = buildState(meta.storeId, index);
    const activeName = path.basename(this.#logFile(index.logSeq));
    if (!names.includes(activeName)) throw new StorageError('E_STORAGE_INCOMPLETE', 'The active snapshot log is missing.');
    let logBytes = 0;
    for (const name of names) {
      check();
      if (!name.startsWith('index-') || !name.endsWith('.log')) continue;
      const seq = LOG_NAME_RE.exec(name)?.[1];
      if (seq === undefined || name !== `index-${Number(seq)}.log`) throw corrupt('Invalid snapshot log name.');
      const filename = path.join(this.#root, name);
      logBytes += (await this.#stat(filename)).size;
      if (logBytes > this.#limits.maxAllLogBytes) throw limit('The snapshot logs exceed their size limit.');
      const active = name === activeName;
      let count = 0;
      const records = iterateRecords(filename, { fsOps: this.#fs });
      try {
        for (;;) {
          check();
          const next = await records.next();
          if (next.done) {
            if (next.value.damaged) throw corrupt('A snapshot log is damaged.', { reason: 'snapshot-log-damaged' });
            const { baseSeq } = next.value.header;
            if (active && baseSeq !== index.generation) throw corrupt('The snapshot log does not follow its index.');
            if (Number(seq) < index.logSeq && baseSeq + count > index.generation || Number(seq) > index.logSeq && count > 0) {
              throw conflict('A misplaced snapshot log contains unaccounted history.', { reason: 'snapshot-log-conflict' });
            }
            break;
          }
          count++;
          const record = parseRecord(next.value.payload);
          if (active) {
            if (record.seq !== state.generation + 1 || record.t === 'reminder' && record.state.userCreated !== state.reminder.userCreated) {
              throw corrupt('A snapshot log record conflicts with its index.');
            }
            applyRecord(state, record);
            if (state.entries.size > this.#limits.maxEntries) throw limit('The snapshot store exceeds its entry limit.');
          }
        }
      } finally {
        await records.return();
      }
    }
    let minimumSchema = 0;
    const embedded = new Map(embeddedRecords.map(record => [record.id, record]));
    for (const entry of state.entries.values()) {
      check();
      const { origin, migratedFrom, ...record } = await this.#validatedRecord(entry, signal);
      const previous = embedded.get(record.id);
      if (previous && (origin !== 'user' || canonicalJson(previous) !== canonicalJson(record))) {
        throw conflict('Embedded and external snapshots conflict.', { reason: 'snapshot-id-conflict' });
      }
      minimumSchema = Math.max(minimumSchema, requiredSnapshotImageSchema(record));
    }
    return { minimumSchema, count: state.entries.size, generation: state.generation, storeId: state.storeId };
  }

  async #validatedRecord(entry, signal) {
    const bytes = await this.#readBody(entry, signal);
    let body;
    try {
      body = JSON.parse(utf8.decode(bytes));
    } catch (cause) {
      throw corrupt('Snapshot body is not valid UTF-8 JSON.', { cause: String(cause?.message ?? cause) });
    }
    let record;
    try {
      record = validateSnapshotRecord({ ...body, id: entry.id, createdAt: entry.createdAt, label: entry.label });
    } catch {
      throw corrupt('Snapshot body does not validate.');
    }
    if (record.targetType !== entry.targetType || record.targetId !== entry.targetId || record.chapterId !== entry.chapterId || record.title !== entry.title) {
      throw corrupt('Snapshot index and body disagree.');
    }
    return { ...record, origin: entry.origin, ...(entry.migratedFrom === undefined ? {} : { migratedFrom: entry.migratedFrom }) };
  }

  /** W7-BackupRecovery: Stores one snapshot. origin 'user' counts for the reminder; a repeated identical record is skipped. */
  async create(record, { origin = 'user', expectedProjectId } = {}) {
    if (!ORIGINS.includes(origin)) throw invalid('Unknown snapshot origin.');
    this.#checkProjectId(expectedProjectId);
    const prepared = this.#prepare(record, { origin, migratedFrom: undefined });
    return this.#serial(async () => {
      const outcome = await this.#insert(prepared, { uc: origin === 'user' ? 1 : 0 });
      if (outcome.status === 'conflict') throw conflict('A snapshot with this id but other content exists; nothing was replaced.', { reason: 'content' });
      return { entry: outcome.entry, generation: outcome.generation, reminder: outcome.reminder, storeId: outcome.storeId, projectId: this.#projectId };
    });
  }

  /**
   * W7-BackupRecovery (Opus, M2 P-9): creates the store when it is missing (store.json with a new storeId), so an open project
   * always has a store identity for its snapshot answers (SCHNITTSTELLEN §14a). Returns { storeId, generation, total }.
   */
  async ensure() {
    this.#requireOwner();
    return this.#serial(() => this.#withLock(async () => {
      const state = await this.#writableState({ create: true });
      return { storeId: state.storeId, generation: state.generation, total: state.entries.size };
    }));
  }

  /** W7-BackupRecovery: Removes one entry from the index. Objects stay until garbage collection finds them unreferenced. */
  async remove(id, { expectedStoreId, expectedGeneration } = {}) {
    assertId(id);
    if (typeof expectedStoreId !== 'string') throw invalid('expectedStoreId is required.');
    return this.#serial(() => this.#withLock(async () => {
      const state = await this.#writableState({ create: false });
      if (state.storeId !== expectedStoreId) throw conflict('The snapshot store changed.', { reason: 'store-id' });
      if (expectedGeneration !== undefined && expectedGeneration !== state.generation) {
        throw conflict('The snapshot store generation changed.', { reason: 'generation', generation: state.generation });
      }
      if (!state.entries.has(id)) throw notFound('Snapshot not found.');
      await this.#appendLogRecord(state, { t: 'delete', id });
      return { generation: state.generation, storeId: state.storeId, projectId: this.#projectId };
    }));
  }

  /** W7-BackupRecovery: 'dismiss' sets dismissedAt to the current counter; 'snooze10' sets snoozeBase and clears dismissedAt (DATENVERTRAG §4.4). */
  async reminderAction(action) {
    if (action !== 'dismiss' && action !== 'snooze10') throw invalid('Unknown reminder action.');
    return this.#serial(() => this.#withLock(async () => {
      const state = await this.#writableState({ create: false });
      const current = state.reminder;
      const next = action === 'dismiss'
        ? { ...current, dismissedAt: current.userCreated }
        : { ...current, snoozeBase: current.userCreated, dismissedAt: null };
      if (!sameReminder(current, next)) await this.#appendLogRecord(state, { t: 'reminder', state: next });
      return this.#reminderOf(state);
    }));
  }

  /**
   * W7-BackupRecovery (Opus, M5 P-15 a): takes over the reminder state of a restored snapshot index (DATENVERTRAG §4.4), so a
   * restore neither shows the reminder too early nor loses a dismissal. The validated restored counter becomes the new baseline.
   */
  async restoreReminder(reminder) {
    assertReminder(reminder);
    return this.#serial(() => this.#withLock(async () => {
      const state = await this.#writableState({ create: true });
      const next = { userCreated: reminder.userCreated, snoozeBase: reminder.snoozeBase, dismissedAt: reminder.dismissedAt };
      if (!sameReminder(state.reminder, next)) {
        if (state.reminder.userCreated !== next.userCreated) {
          // A restored counter is a new baseline, not a reminder action. Persist it with the complete replayed state
          // in one checkpoint so ordinary reminder log records retain their strict unchanged-counter invariant.
          const previous = { reminder: state.reminder, generation: state.generation };
          state.reminder = next;
          state.generation += 1;
          try {
            await this.#rotate(state);
            this.#cache = { state, fingerprint: await this.#fingerprint(state.logSeq) };
          } catch (error) {
            this.#cache = null;
            state.reminder = previous.reminder;
            state.generation = previous.generation;
            throw error;
          }
        } else {
          await this.#appendLogRecord(state, { t: 'reminder', state: next });
        }
      }
      return this.#reminderOf(state);
    }));
  }

  /**
   * W7-BackupRecovery: captures the current generation for backup: a read contract over every body object (in batches of at most 10 000
   * object ids), and the compacted index as blob. Returns null fields when no store exists. The caller releases the lease.
   */
  async capture({ signal, owner } = {}) {
    const leaseOwner = owner ?? this.#owner;
    if (!isOwnerRecord(leaseOwner)) throw invalid('capture needs an owner record.');
    return this.#serial(async () => {
      const state = await this.#readState();
      if (state === null) return { storeId: null, projectId: this.#projectId, generation: 0, indexBlob: null, entryCount: 0, lease: null };
      const bodyIds = new Set();
      for (const entry of state.entries.values()) for (const id of entry.body.chunks) bodyIds.add(id);
      const indexPlan = await planStream(indexPieces(state));
      if (indexPlan.chunks.length > INDEX_BLOB_MAX_CHUNKS) {
        throw limit('The compacted snapshot index exceeds the 64 MiB blob limit (16 chunks); capture refused, nothing was deleted.', {
          size: indexPlan.size,
        });
      }
      const ids = [...new Set([...bodyIds, ...indexPlan.chunks])];
      const batches = [];
      for (let start = 0; start < ids.length; start += this.#limits.maxLeaseObjects) batches.push(ids.slice(start, start + this.#limits.maxLeaseObjects));
      const leases = await this.#withLock(async () => {
        const acquired = [];
        try {
          for (const batch of batches) acquired.push(await this.#objects.acquireLease({ states: [], objects: batch, owner: leaseOwner }));
        } catch (error) {
          await releaseAll(acquired);
          throw error;
        }
        return acquired;
      });
      let indexBlob;
      try {
        indexBlob = await this.#objects.putBlob(indexPieces(state), { kind: 'snapshot-index', signal });
        if (!sameBlob(indexBlob, indexPlan)) throw corrupt('The index blob differs from its plan.');
      } catch (error) {
        await releaseAll(leases);
        throw error;
      }
      return {
        storeId: state.storeId,
        projectId: this.#projectId,
        generation: state.generation,
        indexBlob,
        entryCount: state.entries.size,
        lease: combineLeases(leases),
      };
    });
  }

  /** W7-BackupRecovery: Entries of the given generation in stored order, streamed. A generation that has moved on is a conflict. */
  async *iterateEntries({ generation } = {}) {
    const state = await this.#readState();
    if (state === null) return;
    if (generation !== undefined && generation !== state.generation) throw conflict('The snapshot generation changed.', { reason: 'generation' });
    for (const entry of [...state.entries.values()]) yield entry;
  }

  /** W7-BackupRecovery: Idempotent import: same id and same content are skipped, same id with other content is reported, never replaced. */
  async importRecords(records, { origin = 'user', migratedFrom = undefined } = {}) {
    if (!ORIGINS.includes(origin)) throw invalid('Unknown snapshot origin.');
    if (migratedFrom !== undefined && (typeof migratedFrom !== 'string' || !MIGRATED_FROM_RE.test(migratedFrom))) throw invalid('migratedFrom is invalid.');
    if (!records || (typeof records[Symbol.asyncIterator] !== 'function' && typeof records[Symbol.iterator] !== 'function')) {
      throw invalid('records must be an array or an async iterable.');
    }
    const result = { imported: 0, skipped: 0, conflicts: [], generation: null };
    for await (const record of records) {
      const prepared = this.#prepare(record, { origin, migratedFrom });
      const outcome = await this.#serial(() => this.#insert(prepared, { uc: 0 }));
      result.generation = outcome.generation;
      if (outcome.status === 'imported') result.imported += 1;
      else if (outcome.status === 'skipped') result.skipped += 1;
      else result.conflicts.push(prepared.entry.id);
    }
    return result;
  }

  /** Commit the staged project and its embedded snapshots at the same project.json rename. */
  async commitEmbeddedRestore(records, { previousText, legacyBackup = false, stageId, stagedRevision, writer } = {}) {
    this.#requireOwner();
    const directory = path.dirname(this.#root);
    const projectFile = path.join(directory, 'project.json');
    const stagedProject = stageId ? projectFile + '.' + stageId + '.tmp' : projectFile + '.tmp';
    const lock = { assertOwned: () => assertWriterOwner(path.join(directory, WRITER_LOCK_FILE), writer, this.#fs) };
    const rename = stageId ? guardedPublish(projectFile, projectRevision(previousText), lock, stagedRevision, this.#fs.rename)
      : this.#fs.rename;
    const pendingFile = pendingEmbeddedIndex(directory);
    return this.#serial(() => this.#withLock(async () => {
      const current = await this.#writableState({ create: true });
      const next = { ...current, entries: new Map(current.entries) };
      const added = [];
      for (const record of records) {
        const prepared = this.#prepare(record, { origin: 'user', migratedFrom: 'embedded-v2' });
        const existing = next.entries.get(prepared.entry.id);
        if (existing) {
          if (this.#outcomeOf(existing, prepared.entry, next).status === 'conflict') {
            throw conflict('Ein eingebetteter Schnappschuss kollidiert mit dem Schnappschuss-Speicher.');
          }
          continue;
        }
        this.#assertCapacity(next, prepared.entryBytes);
        addEntry(next, prepared.entry);
        next.generation++;
        added.push(prepared);
      }
      for (const prepared of added) {
        const body = await this.#objects.putBlob(prepared.bodyBytes, { kind: 'snapshot-body' });
        if (!sameBlob(body, prepared.plan)) throw corrupt('The stored body differs from its plan.');
      }
      const projectHash = sha256Hex(await this.#fs.readFile(stagedProject));
      const checkpoint = { ...checkpointBody(next), generation: next.generation, logSeq: current.logSeq + 1 };
      const safety = previousText === undefined ? null : {
        previousText, previousHash: sha256Hex(previousText),
        backupName: legacyBackup ? legacyBackupName().replace('.json', '-' + randomUUID() + '.json') : null,
      };
      // Reserve a durable copy of the old revision before replacing it. Expose the safety copies only after commit.
      await writeFileAtomic(pendingFile, Buffer.from(JSON.stringify({ projectHash, checkpoint, safety })), { fsOps: this.#fs });
      try {
        await renameWithRetry(stagedProject, projectFile, { rename, delays: [25, 50, 100, 200, 400, 800] });
      } catch (error) {
        await this.#fs.unlink(pendingFile).catch(() => {});
        throw error;
      }
      // The project hash now selects the durable checkpoint, even if the process stops here.
      await this.#finishEmbeddedRestore().catch(() => {});
      return { imported: added.length };
    }));
  }

  async #pendingEmbeddedRestore() {
    const directory = path.dirname(this.#root);
    const text = await this.#readText(pendingEmbeddedIndex(directory));
    if (text === null) return null;
    const pending = parseJson(text, 'embedded restore journal');
    if (typeof pending?.projectHash !== 'string' || !HEX64_RE.test(pending.projectHash)) throw corrupt('Invalid embedded restore journal.');
    const checkpoint = this.#validateIndex(pending.checkpoint);
    const projectBytes = await this.#fs.readFile(path.join(directory, 'project.json'));
    const projectHash = sha256Hex(projectBytes);
    if (pending.projectHash === projectHash) {
      await verifyProjectParts(directory, projectBytes.toString('utf8'), { fsOps: this.#fs });
    }
    const safety = pending.safety;
    if (safety !== null && (!isPlainObject(safety) || typeof safety.previousText !== 'string' ||
        sha256Hex(safety.previousText) !== safety.previousHash ||
        (safety.backupName !== null && (typeof safety.backupName !== 'string' || !/^[\da-fTZ-]{1,80}\.json$/.test(safety.backupName))))) {
      throw corrupt('Invalid embedded restore safety copy.');
    }
    return { committed: pending.projectHash === projectHash, checkpoint, safety };
  }

  // All index writers hold the store lock and resolve an interrupted transaction before writing again.
  async #finishEmbeddedRestore() {
    const pending = await this.#pendingEmbeddedRestore();
    if (pending === null) return;
    if (pending.committed) {
      buildState(null, pending.checkpoint); // Validate individual entries before promoting a recovered checkpoint.
      if (pending.safety) {
        const { previousText, backupName } = pending.safety;
        await verifyProjectParts(path.dirname(this.#root), previousText, { fsOps: this.#fs });
        await writeProjectSafetyCopies(path.dirname(this.#root), previousText, backupName !== null, backupName);
      }
      await writeFileAtomic(this.#indexFile(), Buffer.from(JSON.stringify(pending.checkpoint)), { fsOps: this.#fs });
    }
    await this.#fs.unlink(pendingEmbeddedIndex(path.dirname(this.#root)));
    this.#cache = null;
  }

  /** W7-BackupRecovery: Counts: entries, distinct body objects, their stored bytes and the uncompressed body bytes over all entries. */
  async stats() {
    const state = await this.#readState();
    if (state === null) return { entries: 0, objects: 0, storedBytes: 0, logicalBytes: 0 };
    const ids = new Set();
    let logicalBytes = 0;
    for (const entry of state.entries.values()) {
      logicalBytes += entry.body.size;
      for (const id of entry.body.chunks) ids.add(id);
    }
    let storedBytes = 0;
    for (const id of ids) {
      const info = await this.#stat(this.#objectFile(id));
      if (info !== null) storedBytes += info.size;
    }
    return { entries: state.entries.size, objects: ids.size, storedBytes, logicalBytes };
  }

  /**
   * W7-BackupRecovery: garbage collection under the store lock. Roots are the bodies of all current entries; objects of valid read
   * contracts (captures, in-flight creations) are kept. Expired leases of dead local owners are removed first.
   */
  async collectGarbage({ signal, onProgress } = {}) {
    return this.#serial(async () => {
      // W7-BackupRecovery: roots come from the write path under the lock: a damaged tail is repaired first, so no record
      // that is about to be applied loses its bodies (DATENVERTRAG §6.1, §5.6).
      if ((await this.#readMeta()) === null) return { removed: 0, keptLeased: 0, keptForeignLeases: 0, keptForeign: 0, bytesFreed: 0, expiredLeases: 0 };
      let expiredLeases = 0;
      const result = await this.#objects.collectGarbage({ signal, onProgress, roots: async () => {
        const state = await this.#writableState({ create: false });
        expiredLeases = await this.#removeExpiredLeases();
        const roots = new Set();
        for (const entry of state.entries.values()) for (const id of entry.body.chunks) roots.add(id);
        return roots;
      } });
      return { ...result, expiredLeases };
    });
  }

  // ---- writes ----

  #serial(task) {
    const run = this.#queue.then(() => task());
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  #withLock(task) {
    return this.#objects.withLock(task, { timeoutMs: LOCK_TIMEOUT_MS });
  }

  #requireOwner() {
    if (this.#owner === null) throw invalid('A store owner is required for writes.');
    return this.#owner;
  }

  #checkProjectId(expectedProjectId) {
    if (expectedProjectId === undefined) return;
    if (typeof expectedProjectId !== 'string' || !ID_RE.test(expectedProjectId)) throw invalid('expectedProjectId is invalid.');
    if (this.#projectId !== null && expectedProjectId !== this.#projectId) throw conflict('The snapshot belongs to another project.', { reason: 'project-id' });
  }

  /** W7-BackupRecovery: Validates one record and prepares its body and index entry without touching the store (CPU only). */
  #prepare(record, { origin, migratedFrom }) {
    let validated;
    try {
      validated = validateSnapshotRecord(record);
    } catch (error) {
      throw invalid(`Snapshot record is invalid: ${error?.message ?? 'unknown field'}`);
    }
    const { id, createdAt, label, ...body } = validated;
    const bodyBytes = Buffer.from(canonicalJson(body), 'utf8');
    if (bodyBytes.length > this.#limits.maxBodyBytes) throw limit('The snapshot exceeds the 20 MiB limit; nothing was stored.', { size: bodyBytes.length });
    const plan = planBlob(bodyBytes);
    const entry = {
      id,
      createdAt,
      label,
      targetType: validated.targetType,
      targetId: validated.targetId,
      chapterId: validated.chapterId,
      title: validated.title,
      origin,
      ...(migratedFrom === undefined ? {} : { migratedFrom }),
      body: plan,
      stats: { words: wordCount(blocksText(validated.blocks)), comments: validated.comments.length },
    };
    const entryBytes = entryBytesOf(entry);
    if (entryBytes > this.#limits.maxEntryBytes) throw limit('The snapshot index entry exceeds 8 KiB; nothing was stored.', { size: entryBytes });
    return { entry, entryBytes, bodyBytes, plan };
  }

  /**
   * W7-BackupRecovery: three phases (DATENVERTRAG §5.8): under the lock, check and take a read contract on the new body; outside the lock,
   * write the body (compression); under the lock again, recheck and append the record.
   */
  async #insert(prepared, { uc }) {
    const { entry, entryBytes, bodyBytes, plan } = prepared;
    const owner = this.#requireOwner();
    let lease = null;
    try {
      const early = await this.#withLock(async () => {
        const state = await this.#writableState({ create: true });
        const existing = state.entries.get(entry.id);
        if (existing) return this.#outcomeOf(existing, entry, state);
        this.#assertCapacity(state, entryBytes);
        lease = await this.#objects.acquireLease({ states: [], objects: plan.chunks, owner });
        return null;
      });
      if (early !== null) return early;
      const written = await this.#objects.putBlob(bodyBytes, { kind: 'snapshot-body' });
      if (!sameBlob(written, plan)) throw corrupt('The stored body differs from its plan.');
      return await this.#withLock(async () => {
        const state = await this.#writableState({ create: false });
        const existing = state.entries.get(entry.id);
        if (existing) return this.#outcomeOf(existing, entry, state);
        this.#assertCapacity(state, entryBytes);
        await this.#appendLogRecord(state, { t: 'create', entry, uc });
        return { status: 'imported', entry, generation: state.generation, reminder: this.#reminderOf(state), storeId: state.storeId };
      });
    } finally {
      if (lease !== null) await lease.release().catch(() => {});
    }
  }

  #outcomeOf(existing, entry, state) {
    const same = existing.createdAt === entry.createdAt
      && existing.label === entry.label
      && existing.origin === entry.origin
      && existing.body.size === entry.body.size
      && existing.body.sha256 === entry.body.sha256;
    return {
      status: same ? 'skipped' : 'conflict',
      entry: existing,
      generation: state.generation,
      reminder: this.#reminderOf(state),
      storeId: state.storeId,
    };
  }

  #assertCapacity(state, entryBytes) {
    if (state.entries.size >= this.#limits.maxEntries) {
      throw limit(`The resource limit of ${this.#limits.maxEntries} snapshots per project is reached; nothing was deleted.`, { limit: this.#limits.maxEntries });
    }
    if (state.indexBytes + entryBytes + 1 > this.#limits.maxIndexBytes) {
      throw limit('The snapshot index would exceed its size limit; nothing was deleted.', { limit: this.#limits.maxIndexBytes });
    }
  }

  /** W7-BackupRecovery: Appends one record (one write and sync), updates the state, and compacts when the log reaches its limits. */
  async #appendLogRecord(state, record) {
    const seq = state.generation + 1;
    const payload = Buffer.from(canonicalJson({ ...record, seq }), 'utf8');
    try {
      await appendRecord(state.handle, payload, { maxRecordBytes: FRAMED_LOG_LIMITS.maxRecordBytes });
    } catch (error) {
      this.#cache = null;
      throw error;
    }
    applyRecord(state, { ...record, seq });
    this.#cache = { state, fingerprint: await this.#fingerprint(state.logSeq) };
    if (needsCheckpoint(state.handle, { maxRecords: this.#limits.maxLogRecords, maxBytes: this.#limits.maxLogBytes })) {
      try {
        await this.#rotate(state);
        this.#cache = { state, fingerprint: await this.#fingerprint(state.logSeq) };
      } catch {
        // W7-BackupRecovery: the record is durable; compaction is retried by a later write, the cache is rebuilt from disk.
        this.#cache = null;
      }
    }
  }

  async #removeExpiredLeases() {
    const locks = await listLocks(this.#root, {
      hostId: this.#owner?.hostId ?? null,
      isProcessAlive: this.#isProcessAlive,
      now: this.#now,
      fsOps: this.#fs,
    });
    let removed = 0;
    for (const lock of locks) {
      if (lock.kind !== 'lease' || lock.ownerState !== 'dead-local' || lock.ageMs === null || lock.ageMs <= OWNERSHIP_LIMITS.leaseExpiryMs) continue;
      try {
        await this.#fs.unlink(path.join(this.#root, lock.path));
        removed += 1;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw toStorageError(error, 'expire-lease');
      }
    }
    return removed;
  }

  // ---- state on disk ----

  #storeFile() { return path.join(this.#root, 'store.json'); }
  #indexFile() { return path.join(this.#root, 'index.json'); }
  #logFile(seq) { return path.join(this.#root, `index-${seq}.log`); }
  #damagedDir() { return path.join(this.#root, 'damaged'); }
  #tmpDir() { return path.join(this.#root, 'tmp'); }
  #objectFile(id) { return path.join(this.#root, 'objects', id.slice(0, 2), `${id}.dbo`); }

  async #stat(file) {
    try {
      const info = await this.#fs.stat(file);
      return { size: info.size, mtimeMs: info.mtimeMs };
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw toStorageError(error, 'stat');
    }
  }

  async #readText(file) {
    try {
      return await this.#fs.readFile(file, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw toStorageError(error, 'read');
    }
  }

  async #fingerprint(logSeq) {
    return JSON.stringify([await this.#stat(this.#storeFile()), await this.#stat(this.#indexFile()), await this.#stat(this.#logFile(logSeq))]);
  }

  /** W7-BackupRecovery: store.json: null when the store does not exist yet. Unknown markers are refused before anything else happens. */
  async #readMeta({ strict = false } = {}) {
    const text = await this.#readText(this.#storeFile());
    if (text === null) {
      if ((await this.#stat(this.#indexFile())) !== null) throw corrupt('A snapshot index exists without its store marker.');
      return null;
    }
    const value = parseJson(text, 'store.json');
    if (strict && (!isPlainObject(value) || typeof value.format !== 'string' || !Number.isSafeInteger(value.formatVersion) || value.formatVersion < 1)) {
      throw corrupt('Invalid snapshot store format marker.');
    }
    if (!isPlainObject(value) || value.format !== STORE_FORMAT) throw unsupported('Unknown snapshot store marker.');
    if (value.formatVersion !== FORMAT_VERSION) throw unsupported('Unsupported snapshot store version.', { formatVersion: value.formatVersion });
    if (Object.keys(value).some(key => !['format', 'formatVersion', 'storeId', 'createdAt'].includes(key))) throw corrupt('store.json has unknown fields.');
    if (typeof value.storeId !== 'string' || !UUID_RE.test(value.storeId)) throw corrupt('Snapshot store id is invalid.');
    if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) throw corrupt('Snapshot store time is invalid.');
    return { storeId: value.storeId };
  }

  /** W7-BackupRecovery: Creates the layout (write path only, under the lock). store.json is written first; an existing one is never replaced. */
  async #ensureLayout() {
    await this.#objects.init();
    await this.#fs.mkdir(this.#tmpDir(), { recursive: true });
    const marker = { format: STORE_FORMAT, formatVersion: FORMAT_VERSION, storeId: randomUUID(), createdAt: iso(this.#now()) };
    try {
      await writeFileAtomic(this.#storeFile(), Buffer.from(`${JSON.stringify(marker, null, 2)}\n`, 'utf8'), {
        tmpDir: this.#tmpDir(),
        exclusive: true,
        fsOps: this.#fs,
      });
    } catch (error) {
      if (!(error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT')) throw error;
    }
  }

  /** W7-BackupRecovery: The index checkpoint. Unknown formats and versions are refused without touching any file. */
  async #readIndex({ strict = false } = {}) {
    const text = await this.#readText(this.#indexFile());
    if (text === null) return null;
    const value = parseJson(text, 'index.json');
    if (strict && (!isPlainObject(value) || typeof value.format !== 'string' || !Number.isSafeInteger(value.formatVersion) || value.formatVersion < 1)) {
      throw corrupt('Invalid snapshot index format marker.');
    }
    return this.#validateIndex(value);
  }

  #validateIndex(value) {
    if (!isPlainObject(value) || value.format !== INDEX_FORMAT) throw unsupported('Unknown snapshot index marker.');
    if (value.formatVersion !== FORMAT_VERSION) throw unsupported('Unsupported snapshot index version.', { formatVersion: value.formatVersion });
    const keys = ['format', 'formatVersion', 'generation', 'logSeq', 'entries', 'reminder'];
    if (Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) throw corrupt('index.json has unexpected fields.');
    if (!isCount(value.generation) || !isCount(value.logSeq) || !Array.isArray(value.entries)) throw corrupt('index.json header is invalid.');
    assertReminder(value.reminder);
    return value;
  }

  /** W7-BackupRecovery: Read path: the cached state while the files are unchanged, otherwise a fresh read without repairs. */
  async #readState() {
    const meta = await this.#readMeta();
    if (meta === null) return null;
    const pending = await this.#pendingEmbeddedRestore();
    if (pending?.committed) return buildState(meta.storeId, pending.checkpoint);
    const cached = this.#cache;
    if (cached && cached.state.storeId === meta.storeId && (await this.#fingerprint(cached.state.logSeq)) === cached.fingerprint) return cached.state;
    return this.#load({ write: false, meta });
  }

  /** W7-BackupRecovery: Write path (caller holds the lock): creates the layout if asked, repairs a damaged tail and compacts when needed. */
  async #writableState({ create }) {
    await this.#finishEmbeddedRestore();
    let meta = await this.#readMeta();
    if (meta === null) {
      if (!create) throw notFound('No snapshot store exists.');
      await this.#ensureLayout();
      meta = await this.#readMeta();
    }
    const cached = this.#cache;
    if (cached && cached.state.storeId === meta.storeId && !cached.state.damaged && cached.state.handle !== null
      && (await this.#fingerprint(cached.state.logSeq)) === cached.fingerprint) {
      return cached.state;
    }
    return this.#load({ write: true, meta });
  }

  async #load({ write, meta }) {
    const storeStat = await this.#stat(this.#storeFile());
    const indexStat = await this.#stat(this.#indexFile());
    let index = await this.#readIndex();
    if (index === null) {
      if (!write) index = { generation: 0, logSeq: 0, entries: [], reminder: defaultReminder() };
      else {
        await createCheckpointed({ checkpointFile: this.#indexFile(), logFileFor: seq => this.#logFile(seq), body: checkpointBody({ entries: new Map(), reminder: defaultReminder() }), generation: 0, fsOps: this.#fs });
        index = await this.#readIndex();
      }
    }
    const state = buildState(meta.storeId, index);
    const logFile = this.#logFile(state.logSeq);
    if (write) {
      await this.#replayWritable(state, logFile);
      await this.#removeStaleLogs(state.logSeq);
      state.handle = await openLog(this.#logFile(state.logSeq), { fsOps: this.#fs });
      this.#cache = { state, fingerprint: await this.#fingerprint(state.logSeq) };
    } else {
      const logStat = await this.#stat(logFile);
      state.damaged = logStat === null ? null : await this.#replayReadOnly(state, logFile);
      state.handle = null;
      this.#cache = { state, fingerprint: JSON.stringify([storeStat, indexStat, logStat]) };
    }
    return state;
  }

  /** W7-BackupRecovery: Read-only replay of the valid prefix of the active log (a missing log holds no records; nothing is repaired). */
  async #replayReadOnly(state, logFile) {
    const baseSeq = await this.#logBaseSeq(logFile);
    if (baseSeq !== state.generation) throw corrupt('The log base sequence does not match the checkpoint.');
    const scan = await this.#replayFile(logFile, state);
    return scan.damaged;
  }

  /** W7-BackupRecovery: The base sequence from a log header (DATENVERTRAG §6.1: magic DBL1, u32 reserved, 16-byte logId, u64 baseSeq). */
  async #logBaseSeq(file) {
    let handle;
    try {
      handle = await this.#fs.open(file, 'r');
    } catch (error) {
      throw toStorageError(error, 'open-log');
    }
    try {
      const head = Buffer.alloc(32);
      const { bytesRead } = await handle.read(head, 0, 32, 0);
      if (bytesRead < 32) throw corrupt('Log file is shorter than its header.');
      if (head.toString('latin1', 0, 4) !== 'DBL1') throw unsupported('Unknown log marker.');
      const baseSeq = head.readBigUInt64LE(24);
      if (baseSeq > BigInt(Number.MAX_SAFE_INTEGER)) throw corrupt('Log base sequence is out of range.');
      return Number(baseSeq);
    } finally {
      await handle.close();
    }
  }

  /** W7-BackupRecovery: Write replay: checks the header first, repairs a damaged tail (isolated, never discarded), or compacts if repair fails. */
  async #replayWritable(state, logFile) {
    const opened = await openLog(logFile, { create: true, baseSeq: state.generation, fsOps: this.#fs });
    if (opened.baseSeq !== state.generation) throw corrupt('The log base sequence does not match the checkpoint.');
    const scan = await this.#replayFile(logFile, state);
    if (scan.damaged) {
      const repair = await repairLog(logFile, { validBytes: scan.validBytes, damagedDir: this.#damagedDir(), fsOps: this.#fs });
      if (!repair.repaired) await this.#rotate(state);
    }
  }

  async #replayFile(file, state) {
    const iterator = iterateRecords(file, { fsOps: this.#fs });
    for (;;) {
      const step = await iterator.next();
      if (step.done) return step.value;
      const record = parseRecord(step.value.payload);
      if (record.seq !== state.generation + 1) throw corrupt('Log sequence does not follow the checkpoint.');
      if (record.t === 'reminder' && record.state.userCreated !== state.reminder.userCreated) throw corrupt('Reminder counter does not match the log.');
      applyRecord(state, record);
    }
  }

  /** W7-BackupRecovery: Checkpoint change (DATENVERTRAG §4.3): new index with logSeq + 1, new empty log, old log removed. */
  async #rotate(state) {
    const result = await rotateCheckpoint({
      checkpointFile: this.#indexFile(),
      logFileFor: seq => this.#logFile(seq),
      body: checkpointBody(state),
      generation: state.generation,
      fsOps: this.#fs,
      hooks: this.#hooks,
    });
    state.logSeq = result.logSeq;
    state.damaged = null;
    state.handle = await openLog(this.#logFile(state.logSeq), { fsOps: this.#fs });
  }

  /** W7-BackupRecovery: Superseded logs (below the active sequence) are removed; an unreferenced newer log is removed only when empty. */
  async #removeStaleLogs(activeSeq) {
    let names;
    try {
      names = await this.#fs.readdir(this.#root);
    } catch (error) {
      throw toStorageError(error, 'list-logs');
    }
    for (const name of names) {
      const match = LOG_NAME_RE.exec(name);
      if (!match || Number(match[1]) === activeSeq) continue;
      const file = path.join(this.#root, name);
      try {
        if (Number(match[1]) > activeSeq) {
          const log = await openLog(file, { fsOps: this.#fs });
          if (log.recordCount !== 0 || log.damaged !== null) continue;
        }
        await this.#fs.unlink(file);
      } catch {
        // W7-BackupRecovery: a log that cannot be checked or is still in use stays; it is never applied and is counted by the size limit.
      }
    }
    let total = 0;
    for (const name of await this.#fs.readdir(this.#root)) {
      if (LOG_NAME_RE.test(name)) total += (await this.#stat(path.join(this.#root, name)))?.size ?? 0;
    }
    if (total > this.#limits.maxAllLogBytes) throw limit('The snapshot logs exceed their size limit; nothing was deleted.', { limit: this.#limits.maxAllLogBytes });
  }

  async #readBody(entry, signal) {
    const parts = [];
    for await (const part of this.#objects.readBlob(entry.body, { kind: 'snapshot-body', signal })) parts.push(part);
    return Buffer.concat(parts);
  }

  #reminderOf(state) {
    return { ...reminderView({ entries: state.entries.values(), reminder: state.reminder }), generation: state.generation };
  }
}

async function releaseAll(leases) {
  for (const lease of leases) await lease.release().catch(() => {});
}

function combineLeases(leases) {
  return {
    leaseId: leases[0]?.leaseId ?? null,
    leaseIds: leases.map(lease => lease.leaseId),
    renew: async () => {
      for (const lease of leases) await lease.renew();
    },
    release: async () => {
      await releaseAll(leases);
    },
  };
}
