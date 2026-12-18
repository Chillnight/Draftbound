// W7-BackupRecovery: framed append-only log DBL1 (DATENVERTRAG §6.1). Used by the snapshot index log (§4.3),
// recovery segments (§6.6), the event log and lock-releases.log. Records are read in order; the valid prefix ends
// at the first damaged record. The damaged tail is copied byte-exact to damaged/ before the log is truncated,
// and nothing is ever appended behind an invalid tail (B2).
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic, publishExclusive, defaultFs } from './storage-error.mjs';

const MiB = 1024 * 1024;

export const FRAMED_LOG_LIMITS = Object.freeze({
  maxRecordBytes: 24 * MiB,
  headerBytes: 32,
  recordHeaderBytes: 36,
  segmentBytes: 32 * MiB,
  segmentRecords: 500,
  indexRecords: 1000,
  indexLogBytes: 8 * MiB,
});

const LOG_MAGIC = 'DBL1';
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COPY_CHUNK_BYTES = MiB;

const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });

function encodeHeader(logId, baseSeq) {
  if (!UUID_RE.test(logId)) throw invalid('Log id must be a lowercase UUID.');
  if (!Number.isSafeInteger(baseSeq) || baseSeq < 0) throw invalid('baseSeq must be a non-negative integer.');
  const header = Buffer.alloc(FRAMED_LOG_LIMITS.headerBytes);
  header.write(LOG_MAGIC, 0, 'latin1');
  Buffer.from(logId.replaceAll('-', ''), 'hex').copy(header, 8);
  header.writeBigUInt64LE(BigInt(baseSeq), 24);
  return header;
}

function decodeHeader(bytes) {
  if (bytes.toString('latin1', 0, 4) !== LOG_MAGIC) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown log marker.');
  if (bytes.readUInt32LE(4) !== 0) throw corrupt('Log header reserved field is not zero.');
  const baseSeq = bytes.readBigUInt64LE(24);
  if (baseSeq > BigInt(Number.MAX_SAFE_INTEGER)) throw corrupt('Log baseSeq is out of range.');
  const hex = bytes.toString('hex', 8, 24);
  const logId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { logId, baseSeq: Number(baseSeq) };
}

function encodeRecord(payload) {
  const head = Buffer.alloc(FRAMED_LOG_LIMITS.recordHeaderBytes);
  head.writeUInt32LE(payload.length, 0);
  createHash('sha256').update(payload).digest().copy(head, 4);
  return Buffer.concat([head, payload]);
}

/** The `seq` of a UTF-8 JSON payload, or null when it is not a JSON object with a safe integer seq >= 1. */
function payloadSeq(payload) {
  let value;
  try {
    value = JSON.parse(utf8Fatal.decode(payload));
  } catch {
    return null;
  }
  const seq = value !== null && typeof value === 'object' ? value.seq : undefined;
  return Number.isSafeInteger(seq) && seq >= 1 ? seq : null;
}

async function readExactly(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await handle.read(buffer, done, buffer.length - done, position + done);
    if (bytesRead === 0) throw corrupt('Unexpected end of log file.');
    done += bytesRead;
  }
  return buffer;
}

async function writeAll(handle, buffer) {
  let done = 0;
  while (done < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, done, buffer.length - done);
    if (bytesWritten === 0) throw new StorageError('E_STORAGE_UNAVAILABLE', 'Short write.');
    done += bytesWritten;
  }
}

async function openFile(file, flags, ops) {
  try {
    return await ops.open(file, flags);
  } catch (error) {
    throw toStorageError(error, 'open-log');
  }
}

function assertMaxRecordBytes(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > FRAMED_LOG_LIMITS.maxRecordBytes) {
    throw invalid('maxRecordBytes is outside the framed-log limit.');
  }
}

/** Reads the record starting at `offset` without judging it. Returns { reason } when it cannot be complete. */
async function readRecordAt(handle, size, offset, maxRecordBytes) {
  const { recordHeaderBytes } = FRAMED_LOG_LIMITS;
  if (size - offset < recordHeaderBytes) return { reason: 'truncated' };
  const head = await readExactly(handle, Buffer.alloc(recordHeaderBytes), offset);
  const length = head.readUInt32LE(0);
  if (length > maxRecordBytes) return { reason: 'length-limit' };
  if (size - offset < recordHeaderBytes + length) return { reason: 'truncated' };
  const payload = await readExactly(handle, Buffer.alloc(length), offset + recordHeaderBytes);
  const hashOk = createHash('sha256').update(payload).digest().equals(head.subarray(4, recordHeaderBytes));
  return { length, payload, hashOk };
}

/** Middle damage: a complete, hash-valid record follows the damaged one. */
async function followingRecordIsValid(handle, size, next, maxRecordBytes) {
  if (next >= size) return false;
  const record = await readRecordAt(handle, size, next, maxRecordBytes);
  return !record.reason && record.hashOk;
}

function describeDamage({ offset, recordNumber, reason, middle }) {
  const message = middle
    ? `beschädigt ab Datensatz ${recordNumber}`
    : `letzter Datensatz ${recordNumber} abgerissen oder beschädigt`;
  return { offset, recordNumber, reason, middle, message };
}

/**
 * W7-BackupRecovery: streams the valid records of a log in order (DATENVERTRAG §6.1, R-17).
 * Yields { offset, seq, payload } for every record of the valid prefix, holding one record at a time.
 * Its return value (for-await does not expose it; use next()) is { header, validBytes, damaged, size }, where
 * damaged is null or { offset, recordNumber, reason, middle, message } for the first record that fails the
 * hash, the sequence, the length limit or is truncated. Records after the damage are never yielded.
 */
export async function* iterateRecords(file, { maxRecordBytes = FRAMED_LOG_LIMITS.maxRecordBytes, fsOps = {} } = {}) {
  assertMaxRecordBytes(maxRecordBytes);
  const ops = { ...defaultFs, ...fsOps };
  const handle = await openFile(file, 'r', ops);
  try {
    const { size } = await handle.stat();
    if (size < FRAMED_LOG_LIMITS.headerBytes) throw corrupt('Log file is shorter than its header.');
    const header = decodeHeader(await readExactly(handle, Buffer.alloc(FRAMED_LOG_LIMITS.headerBytes), 0));
    let offset = FRAMED_LOG_LIMITS.headerBytes;
    let expectedSeq = header.baseSeq + 1;
    let recordNumber = 0;
    let damage = null;
    while (offset < size) {
      recordNumber += 1;
      const record = await readRecordAt(handle, size, offset, maxRecordBytes);
      if (record.reason) {
        damage = { offset, recordNumber, reason: record.reason, middle: false };
        break;
      }
      let reason = null;
      if (!record.hashOk) reason = 'hash-mismatch';
      else {
        const seq = payloadSeq(record.payload);
        if (seq === null) reason = 'payload';
        else if (seq !== expectedSeq) reason = 'sequence';
      }
      if (reason) {
        const middle = await followingRecordIsValid(handle, size, offset + FRAMED_LOG_LIMITS.recordHeaderBytes + record.length, maxRecordBytes);
        damage = { offset, recordNumber, reason, middle };
        break;
      }
      yield { offset, seq: expectedSeq, payload: record.payload };
      offset += FRAMED_LOG_LIMITS.recordHeaderBytes + record.length;
      expectedSeq += 1;
    }
    return { header, validBytes: damage ? damage.offset : offset, damaged: damage ? describeDamage(damage) : null, size };
  } finally {
    await handle.close();
  }
}

/** Small logs only: collects the valid prefix. `maxRecords` is required; more records raise E_STORAGE_LIMIT. */
export async function readRecords(file, { maxRecordBytes = FRAMED_LOG_LIMITS.maxRecordBytes, maxRecords, fsOps = {} } = {}) {
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 0) throw invalid('readRecords requires maxRecords.');
  const records = [];
  const iterator = iterateRecords(file, { maxRecordBytes, fsOps });
  for (;;) {
    const step = await iterator.next();
    if (step.done) {
      const { header, validBytes, damaged } = step.value;
      return { header, records, validBytes, damaged };
    }
    if (records.length >= maxRecords) {
      await iterator.return(undefined);
      throw new StorageError('E_STORAGE_LIMIT', 'Log contains more records than maxRecords.');
    }
    records.push(step.value);
  }
}

async function sameContent(file, length, digestHex, ops) {
  let handle;
  try {
    handle = await ops.open(file, 'r');
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw toStorageError(error, 'compare-tail');
  }
  try {
    const { size } = await handle.stat();
    if (size !== length) return false;
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(Math.min(Math.max(length, 1), COPY_CHUNK_BYTES));
    for (let position = 0; position < length;) {
      const want = Math.min(buffer.length, length - position);
      await readExactly(handle, buffer.subarray(0, want), position);
      hash.update(buffer.subarray(0, want));
      position += want;
    }
    return hash.digest('hex') === digestHex;
  } finally {
    await handle.close();
  }
}

/**
 * W7-BackupRecovery: copies the bytes from `damaged.offset` to the end of `file` into `damagedDir`, streamed and
 * byte-exact (never discarded silently, DATENVERTRAG §6.1). The copy is written to a temporary file, published
 * without replacing anything and read back to compare. Returns the absolute path of the copy.
 */
export async function isolateDamagedTail(file, damaged, damagedDir, { fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (!damaged || !Number.isSafeInteger(damaged.offset) || damaged.offset < 0) throw invalid('damaged.offset is required.');
  if (typeof damagedDir !== 'string' || !path.isAbsolute(damagedDir)) throw invalid('damagedDir must be an absolute path.');
  await ops.mkdir(damagedDir, { recursive: true });
  const source = await openFile(file, 'r', ops);
  try {
    const { size } = await source.stat();
    if (damaged.offset > size) throw invalid('damaged.offset lies beyond the end of the file.');
    const length = size - damaged.offset;
    const digest = createHash('sha256');
    const tmp = path.join(damagedDir, `${randomUUID()}.tmp`);
    const out = await ops.open(tmp, 'wx', 0o600);
    try {
      const buffer = Buffer.alloc(Math.min(Math.max(length, 1), COPY_CHUNK_BYTES));
      for (let position = damaged.offset; position < size;) {
        const want = Math.min(buffer.length, size - position);
        await readExactly(source, buffer.subarray(0, want), position);
        digest.update(buffer.subarray(0, want));
        await writeAll(out, buffer.subarray(0, want));
        position += want;
      }
      await out.sync();
    } finally {
      await out.close();
    }
    const digestHex = digest.digest('hex');
    const base = path.basename(file);
    let finalPath = path.join(damagedDir, `${base}.${damaged.offset}.tail`);
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          await publishExclusive(tmp, finalPath, ops);
          break;
        } catch (error) {
          if (error?.code !== 'E_STORAGE_CONFLICT') throw error;
          if (await sameContent(finalPath, length, digestHex, ops)) break;
          if (attempt >= 2) throw new StorageError('E_STORAGE_CONFLICT', 'Damaged-tail names are taken by other content.');
          finalPath = path.join(damagedDir, `${base}.${damaged.offset}.${randomUUID().slice(0, 8)}.tail`);
        }
      }
    } finally {
      await ops.unlink(tmp).catch(() => {});
    }
    if (!(await sameContent(finalPath, length, digestHex, ops))) {
      throw corrupt('The isolated tail does not match the damaged bytes.');
    }
    return finalPath;
  } finally {
    await source.close();
  }
}

async function scanLog(file, { maxRecordBytes = FRAMED_LOG_LIMITS.maxRecordBytes, fsOps = {} } = {}) {
  const iterator = iterateRecords(file, { maxRecordBytes, fsOps });
  let recordCount = 0;
  let lastSeq = null;
  for (;;) {
    const step = await iterator.next();
    if (step.done) {
      return { ...step.value, recordCount, lastSeq };
    }
    recordCount += 1;
    lastSeq = step.value.seq;
  }
}

/**
 * W7-BackupRecovery: repairs a log whose valid prefix ends at `validBytes` (B2). The valid prefix is re-verified
 * first (E_STORAGE_CONFLICT if it changed). A non-empty tail is isolated into `damagedDir` before the file is
 * truncated and synced. Returns { repaired: true, isolatedPath } or { repaired: false, reason }; a failed
 * truncation reports reason 'truncate-failed' and leaves the isolated copy in place.
 */
export async function repairLog(file, { validBytes, damagedDir = null, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (!Number.isSafeInteger(validBytes) || validBytes < FRAMED_LOG_LIMITS.headerBytes) {
    return { repaired: false, reason: 'invalid-valid-length' };
  }
  const scan = await scanLog(file, { fsOps: ops });
  if (scan.validBytes !== validBytes) {
    throw new StorageError('E_STORAGE_CONFLICT', 'The valid prefix of the log changed.', { detail: { scannedValidBytes: scan.validBytes } });
  }
  if (scan.size === validBytes) return { repaired: false, reason: 'already-valid' };
  if (typeof damagedDir !== 'string') throw invalid('damagedDir is required before a tail is removed.');
  let isolatedPath;
  try {
    isolatedPath = await isolateDamagedTail(file, { offset: validBytes }, damagedDir, { fsOps: ops });
  } catch (error) {
    return { repaired: false, reason: `isolate-failed:${error?.code ?? 'unknown'}` };
  }
  try {
    const handle = await openFile(file, 'r+', ops);
    try {
      await handle.truncate(validBytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    return { repaired: false, reason: 'truncate-failed', isolatedPath };
  }
  return { repaired: true, isolatedPath };
}

async function createLogIfMissing(file, { logId, baseSeq, ops }) {
  try {
    await ops.stat(file);
    return;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'stat-log');
  }
  await ops.mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFileAtomic(file, encodeHeader(logId, baseSeq), { exclusive: true, fsOps: ops });
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return;
    throw error;
  }
}

/**
 * W7-BackupRecovery: opens a log for appending or reading. With `create`, a missing file is created with an empty
 * header (baseSeq, logId). The file is scanned once; a damaged tail is reported in handle.damaged and blocks
 * appendRecord until repairLog has been run and the log has been opened again.
 */
export async function openLog(file, { create = false, logId = randomUUID(), baseSeq = 0, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (create) await createLogIfMissing(file, { logId, baseSeq, ops });
  const scan = await scanLog(file, { fsOps: ops });
  const handle = {
    file,
    logId: scan.header.logId,
    baseSeq: scan.header.baseSeq,
    lastSeq: scan.lastSeq ?? scan.header.baseSeq,
    recordCount: scan.recordCount,
    validBytes: scan.validBytes,
    damaged: scan.damaged,
  };
  Object.defineProperty(handle, 'ops', { value: ops, enumerable: false });
  return handle;
}

/**
 * W7-BackupRecovery: appends one record (header + payload in one write, then sync; DATENVERTRAG §6.1).
 * The payload must be UTF-8 JSON whose seq is handle.lastSeq + 1. Refused while a damaged tail is unrepaired
 * (E_STORAGE_CONFLICT, detail.reason 'unrepaired-tail') and when the file no longer has the length of the
 * valid prefix. Returns { offset, length } with the payload length.
 */
export async function appendRecord(handle, payloadBytes, { maxRecordBytes = FRAMED_LOG_LIMITS.maxRecordBytes } = {}) {
  if (!handle || typeof handle.file !== 'string' || !handle.ops) throw invalid('appendRecord needs a handle from openLog.');
  if (!(payloadBytes instanceof Uint8Array)) throw invalid('payloadBytes must be bytes.');
  const payload = Buffer.from(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength);
  if (payload.length > maxRecordBytes) throw new StorageError('E_STORAGE_LIMIT', 'Record exceeds the framed-log record limit.');
  if (handle.damaged) {
    throw new StorageError('E_STORAGE_CONFLICT', 'Log has an unrepaired damaged tail.', {
      detail: { reason: 'unrepaired-tail', offset: handle.damaged.offset },
    });
  }
  const seq = payloadSeq(payload);
  if (seq !== handle.lastSeq + 1) {
    throw invalid('Record seq must be lastSeq + 1.', { expectedSeq: handle.lastSeq + 1 });
  }
  const record = encodeRecord(payload);
  const offset = handle.validBytes;
  let fh;
  let attempted = false;
  try {
    fh = await handle.ops.open(handle.file, 'r+');
    const { size } = await fh.stat();
    if (size !== offset) {
      throw new StorageError('E_STORAGE_CONFLICT', 'Log changed since it was opened.', { detail: { reason: 'size-changed' } });
    }
    attempted = true;
    const { bytesWritten } = await fh.write(record, 0, record.length, offset);
    if (bytesWritten !== record.length) throw new StorageError('E_STORAGE_UNAVAILABLE', 'Short write to log.');
    await fh.sync();
  } catch (error) {
    if (attempted) {
      handle.damaged = { offset, recordNumber: handle.recordCount + 1, reason: 'write-uncertain', middle: false, message: 'Schreibvorgang nicht bestätigt' };
    }
    throw error instanceof StorageError ? error : toStorageError(error, 'append');
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
  handle.validBytes = offset + record.length;
  handle.lastSeq = seq;
  handle.recordCount += 1;
  return { offset, length: payload.length };
}

/** Compaction rule of DATENVERTRAG §4.3 and §6.6: 1 000 records or 8 MiB for an index log, 500 records or 32 MiB for a segment. */
export function needsCheckpoint(handle, { maxRecords = FRAMED_LOG_LIMITS.indexRecords, maxBytes = FRAMED_LOG_LIMITS.indexLogBytes } = {}) {
  return handle.recordCount >= maxRecords || handle.validBytes >= maxBytes;
}

/**
 * W7-BackupRecovery: replays one log in order and calls `apply(record)` for each record of the valid prefix
 * (record = parsed JSON including seq). With `damagedDir`, a damaged tail is isolated and the log repaired first.
 * Returns { applied, generation, damaged, repair, needsRotation }; needsRotation is true when a damaged tail is
 * still present, so the caller must switch to a new log (checkpoint or segment) before appending.
 */
export async function replayLog(file, { apply, damagedDir = null, expectedBaseSeq, fsOps = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  let handle = await openLog(file, { fsOps: ops });
  if (expectedBaseSeq !== undefined && handle.baseSeq !== expectedBaseSeq) {
    throw corrupt('Log baseSeq does not match its checkpoint.', { expected: expectedBaseSeq, found: handle.baseSeq });
  }
  const damaged = handle.damaged;
  let repair = null;
  if (damaged && damagedDir) {
    repair = await repairLog(file, { validBytes: damaged.offset, damagedDir, fsOps: ops });
    handle = await openLog(file, { fsOps: ops });
  }
  let applied = 0;
  let generation = handle.baseSeq;
  const iterator = iterateRecords(file, { fsOps: ops });
  for (;;) {
    const step = await iterator.next();
    if (step.done) break;
    await apply(JSON.parse(utf8Fatal.decode(step.value.payload)));
    applied += 1;
    generation = step.value.seq;
  }
  return { applied, generation, damaged, repair, needsRotation: Boolean(damaged) && !(repair?.repaired) };
}

async function readJsonFile(file, ops, { required }) {
  let text;
  try {
    text = await ops.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' && !required) return null;
    throw toStorageError(error, 'read-pointer');
  }
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch (cause) {
    throw corrupt('Checkpoint or pointer file is not valid JSON.', { cause: String(cause?.message ?? cause) });
  }
}

/**
 * W7-BackupRecovery: the checkpoint layout of DATENVERTRAG §4.3. The checkpoint file holds { generation G, logSeq L,
 * ...body }; the active log is logFileFor(L) with baseSeq G. Creates the first checkpoint if none exists.
 */
export async function createCheckpointed({ checkpointFile, logFileFor, body = {}, generation = 0, fsOps = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  const existing = await readJsonFile(checkpointFile, ops, { required: false });
  if (existing) return existing;
  await openLog(logFileFor(0), { create: true, baseSeq: generation, fsOps: ops });
  await writeFileAtomic(checkpointFile, Buffer.from(JSON.stringify({ ...body, generation, logSeq: 0 }), 'utf8'), { fsOps: ops });
  return { ...body, generation, logSeq: 0 };
}

/**
 * W7-BackupRecovery: replays a checkpointed log (DATENVERTRAG §4.3, replay rule). Only logFileFor(L) is read; older
 * logs are never applied. A missing active log is created empty with baseSeq G (crash between the checkpoint
 * rename and the new log). Returns { checkpoint, logSeq, generation, applied, damaged, repair, needsRotation }.
 */
export async function replayCheckpointed({ checkpointFile, logFileFor, apply, damagedDir = null, fsOps = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  const checkpoint = await readJsonFile(checkpointFile, ops, { required: true });
  if (!Number.isSafeInteger(checkpoint.generation) || !Number.isSafeInteger(checkpoint.logSeq) || checkpoint.generation < 0 || checkpoint.logSeq < 0) {
    throw corrupt('Checkpoint generation or logSeq is invalid.');
  }
  const logFile = logFileFor(checkpoint.logSeq);
  await openLog(logFile, { create: true, baseSeq: checkpoint.generation, fsOps: ops });
  const replay = await replayLog(logFile, { apply, damagedDir, expectedBaseSeq: checkpoint.generation, fsOps: ops });
  const body = { ...checkpoint };
  delete body.generation;
  delete body.logSeq;
  return { checkpoint: body, logSeq: checkpoint.logSeq, ...replay };
}

/**
 * W7-BackupRecovery: checkpoint change (DATENVERTRAG §4.3): new checkpoint with generation G' and logSeq L+1
 * (tmp, sync, rename), then the new empty log with baseSeq G' (sync), then the old log is removed. The hooks are
 * test seams for crashes between the steps.
 */
export async function rotateCheckpoint({ checkpointFile, logFileFor, body = {}, generation, fsOps = {}, hooks = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  const current = await readJsonFile(checkpointFile, ops, { required: true });
  if (!Number.isSafeInteger(current.logSeq) || !Number.isSafeInteger(current.generation)) throw corrupt('Checkpoint is invalid.');
  if (!Number.isSafeInteger(generation) || generation < current.generation) throw invalid('generation must not decrease.');
  const logSeq = current.logSeq + 1;
  await writeFileAtomic(checkpointFile, Buffer.from(JSON.stringify({ ...body, generation, logSeq }), 'utf8'), { fsOps: ops });
  await hooks.afterCheckpoint?.({ logSeq, generation });
  await openLog(logFileFor(logSeq), { create: true, baseSeq: generation, fsOps: ops });
  await hooks.afterNewLog?.({ logSeq, generation });
  await ops.unlink(logFileFor(current.logSeq)).catch(error => {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'remove-old-log');
  });
  return { logSeq, generation };
}

/**
 * W7-BackupRecovery: segment switch (DATENVERTRAG §6.6): the new segment n+1 with baseSeq = coversSeq is created
 * first, then the pointer file (segment = n+1, tmp, sync, rename), then the old segment is removed. The pointer
 * decides which segment is active; an interrupted switch leaves an empty, ignored segment that the next switch
 * replaces.
 */
export async function switchSegment({ pointerFile, segmentFileFor, body = {}, coversSeq, fsOps = {}, hooks = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  const current = await readJsonFile(pointerFile, ops, { required: true });
  if (!Number.isSafeInteger(current.segment) || current.segment < 0) throw corrupt('Segment pointer is invalid.');
  const next = current.segment + 1;
  const nextFile = segmentFileFor(next);
  try {
    const stale = await openLog(nextFile, { fsOps: ops });
    if (stale.recordCount > 0) throw new StorageError('E_STORAGE_CONFLICT', 'The next segment already holds records.');
    await ops.unlink(nextFile);
  } catch (error) {
    if (!(error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND')) throw error;
  }
  await openLog(nextFile, { create: true, baseSeq: coversSeq, fsOps: ops });
  await hooks.afterNewSegment?.({ segment: next });
  await writeFileAtomic(pointerFile, Buffer.from(JSON.stringify({ ...body, segment: next }), 'utf8'), { fsOps: ops });
  await hooks.afterPointer?.({ segment: next });
  await ops.unlink(segmentFileFor(current.segment)).catch(error => {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'remove-old-segment');
  });
  return { segment: next };
}

/** W7-BackupRecovery: replays the segment named by the pointer file; older segments are ignored. */
export async function replaySegment({ pointerFile, segmentFileFor, apply, damagedDir = null, fsOps = {} }) {
  const ops = { ...defaultFs, ...fsOps };
  const pointer = await readJsonFile(pointerFile, ops, { required: true });
  if (!Number.isSafeInteger(pointer.segment) || pointer.segment < 0) throw corrupt('Segment pointer is invalid.');
  const replay = await replayLog(segmentFileFor(pointer.segment), { apply, damagedDir, fsOps: ops });
  return { segment: pointer.segment, ...replay };
}
