// W7-BackupRecovery: content-addressed object store (DATENVERTRAG §2, §5.6; SCHNITTSTELLEN §4).
// Object id = SHA-256 of the uncompressed bytes. Every read checks the header, the sizes and the hash before any
// large allocation; every existing object is verified completely before it is reused (B1).
// Layout under the store root: objects/<aa>/<id>.dbo, objects/tmp/, objects/damaged/, leases/, lock.
import { throwIfProjectCapacityError } from './project-capacity.mjs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry, defaultFs, sleep } from './storage-error.mjs';
import { isOwnerRecord, ownerState, isProcessAliveDefault, OWNERSHIP_LIMITS, parseLease } from './ownership.mjs';

const MiB = 1024 * 1024;
const MAX_OBJECT_BYTES = 4 * MiB;
const HEADER_BYTES = 56;
const MAGIC = 'DBO1';
const HEX64_RE = /^[0-9a-f]{64}$/;
const LEASE_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
const OBJECT_NAME_RE = /^([0-9a-f]{64})\.dbo$/;
const TMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const LOCK_STALE_MS = 120_000;
const LOCK_HEARTBEAT_MS = 30_000;
const LOCK_REFUSALS_BEFORE_PROBE = 5; // consecutive EPERM refusals of the claim while neither claim nor lock file is visible
const LOCK_PROBE_TRIES = 3; // tries of the lock folder probe before the folder counts as not writable

export const OBJECT_LIMITS = Object.freeze({ maxObjectBytes: MAX_OBJECT_BYTES, headerBytes: HEADER_BYTES, maxFileBytes: HEADER_BYTES + MAX_OBJECT_BYTES });
export const BLOB_CHUNK_BYTES = MAX_OBJECT_BYTES;

// Durable text descriptors are limited by exact byte arithmetic and the
// enclosing manifest. Each streamed object is still independently bounded.
// Admission for assembly depends on memory at the time of the operation.
const textChunks = Math.floor(Number.MAX_SAFE_INTEGER / MAX_OBJECT_BYTES);
// W7-BackupRecovery: attachments 50 MiB, series bible 32 MiB,
// snapshot index 64 MiB (M1-A2 decision 1: 16 chunks, matching index.json <= 64 MiB).
const CHUNK_LIMIT_BY_KIND = Object.freeze({
  attachment: 13,
  'series-bible': 8,
  'project-core': textChunks,
  'scene-blocks': textChunks,
  'snapshot-index': 16,
  'snapshot-body': 5,
  profile: 5,
});
export const BLOB_CHUNK_LIMITS = CHUNK_LIMIT_BY_KIND;
const TEXT_PART_KINDS = new Set(['project-core', 'scene-blocks', 'snapshot-index', 'snapshot-body', 'series-bible', 'profile']);
const RAW_MEDIA_TYPES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const PDF_MIN_SAVING = 0.03;
const CODEC_NAMES = Object.freeze(['raw', 'deflate-raw', 'brotli']);
const CODEC_IDS = Object.freeze({ raw: 0, 'deflate-raw': 1, brotli: 2 });

/**
 * W7-BackupRecovery: codec settings. Brotli quality 5 with a 4 MiB window of 2^22 is the preliminary choice of
 * PLAN D3; the final value follows the M1 measurement (kompression.json).
 */
export const CODEC_DEFAULTS = Object.freeze({ brotliQuality: 5, brotliWindowBits: 22, deflateLevel: 6 });

const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const limit = (message, detail) => new StorageError('E_STORAGE_LIMIT', message, { detail });
const conflict = (message, detail) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');

function asBytes(value, name) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw invalid(`${name} must be bytes.`);
}

function assertId(id) {
  if (typeof id !== 'string' || !HEX64_RE.test(id)) throw invalid('Object id must be 64 lowercase hex characters.');
  return id;
}

function checkSignal(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The operation was cancelled.');
}

async function readExactly(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await handle.read(buffer, done, buffer.length - done, position + done);
    if (bytesRead === 0) throw corrupt('Unexpected end of object file.');
    done += bytesRead;
  }
  return buffer;
}

/** W7-BackupRecovery: Windows reports a file that another process is removing or reading as EPERM or EBUSY; the lock treats it as busy. */
const isBusyError = error => error?.code === 'EPERM' || error?.code === 'EBUSY';

/** W7-BackupRecovery: removes a lock or claim file; a busy file is retried briefly (about 75 ms in all), other errors are ignored. */
async function removeFile(fsOps, file) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await fsOps.unlink(file);
      return;
    } catch (error) {
      if (!isBusyError(error)) return;
      await sleep(5 * (attempt + 1));
    }
  }
}

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
}

function compressPayload(bytes, codec, level) {
  if (codec === 'deflate-raw') return zlib.deflateRawSync(bytes, { level: level ?? CODEC_DEFAULTS.deflateLevel });
  return zlib.brotliCompressSync(bytes, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: level ?? CODEC_DEFAULTS.brotliQuality,
      [zlib.constants.BROTLI_PARAM_LGWIN]: CODEC_DEFAULTS.brotliWindowBits,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });
}

/** Builds the stored form. Compression is kept only when it saves bytes; otherwise the object is raw (codec 0). */
function buildObject(bytes, id, codec, level) {
  let used = 'raw';
  let payload = bytes;
  if (codec !== 'raw' && bytes.length > 0) {
    const packed = compressPayload(bytes, codec, level);
    if (packed.length < bytes.length) {
      used = codec;
      payload = packed;
    }
  }
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC, 0, 'latin1');
  header[4] = CODEC_IDS[used];
  header.writeBigUInt64LE(BigInt(bytes.length), 8);
  header.writeBigUInt64LE(BigInt(payload.length), 16);
  Buffer.from(id, 'hex').copy(header, 24);
  return { file: Buffer.concat([header, payload]), codec: used, stored: payload.length, size: bytes.length };
}

/** W7-BackupRecovery: maximum number of 4 MiB chunks for a part kind; unknown kinds are rejected. */
export function maxChunksFor(kind) {
  if (typeof kind !== 'string' || !Object.hasOwn(CHUNK_LIMIT_BY_KIND, kind)) throw invalid('Unknown part kind.');
  return CHUNK_LIMIT_BY_KIND[kind];
}

/**
 * W7-BackupRecovery: encodes one object (synchronous; for the storage worker only, DATENVERTRAG §2.2).
 * `bytes` must be at most 4 MiB. Returns the complete file: 56-byte header plus stored payload.
 */
export function encodeObject(bytes, { codec = 'raw', level } = {}) {
  const data = asBytes(bytes, 'bytes');
  if (data.length > MAX_OBJECT_BYTES) throw limit('Object exceeds 4 MiB.', { size: data.length });
  if (!Object.hasOwn(CODEC_IDS, codec)) throw invalid('Unknown codec.');
  return buildObject(data, sha256Hex(data), codec, level).file;
}

/**
 * W7-BackupRecovery: parses the 56-byte header (DATENVERTRAG §2.2). Sizes are read as BigInt and checked against
 * 4 MiB before any conversion to Number. A marker other than DBO1 is E_STORAGE_UNSUPPORTED_VERSION.
 */
export function readObjectHeader(headerBytes) {
  const bytes = asBytes(headerBytes, 'header');
  if (bytes.length !== HEADER_BYTES) throw corrupt('Object header has the wrong length.');
  const magic = bytes.toString('latin1', 0, 4);
  if (magic !== MAGIC) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown object marker.', { detail: { magic } });
  const codecId = bytes[4];
  if (!Object.hasOwn(CODEC_NAMES, codecId)) throw corrupt('Unknown object codec.');
  if (bytes[5] !== 0 || bytes[6] !== 0 || bytes[7] !== 0) throw corrupt('Reserved object header bytes are not zero.');
  const uncompressed = bytes.readBigUInt64LE(8);
  const stored = bytes.readBigUInt64LE(16);
  const max = BigInt(MAX_OBJECT_BYTES);
  if (uncompressed > max) throw corrupt('Uncompressed size exceeds 4 MiB.');
  if (stored > max) throw corrupt('Stored size exceeds 4 MiB.');
  const uncompressedSize = Number(uncompressed);
  const storedSize = Number(stored);
  if (storedSize > uncompressedSize) throw corrupt('Stored size exceeds uncompressed size.');
  if (codecId === 0 && storedSize !== uncompressedSize) throw corrupt('Raw object stored size differs from its size.');
  return { codec: CODEC_NAMES[codecId], uncompressedSize, storedSize, id: bytes.toString('hex', 24, 56) };
}

/**
 * W7-BackupRecovery: full verification of an object file (DATENVERTRAG §2.2, steps 1 to 5): file size, header,
 * size relation, decompression with maxOutputLength, no trailing bytes, length, SHA-256 = header = expectedId.
 * Returns the uncompressed bytes. Throws E_STORAGE_CORRUPT or E_STORAGE_UNSUPPORTED_VERSION.
 */
export function decodeObject(fileBytes, { expectedId } = {}) {
  const file = asBytes(fileBytes, 'file');
  if (file.length < HEADER_BYTES || file.length > OBJECT_LIMITS.maxFileBytes) throw corrupt('Object file size is out of bounds.');
  const header = readObjectHeader(file.subarray(0, HEADER_BYTES));
  if (expectedId !== undefined && header.id !== expectedId) throw corrupt('Object header does not match its name.');
  if (file.length !== HEADER_BYTES + header.storedSize) throw corrupt('Object file size does not match its stored size.');
  const payload = file.subarray(HEADER_BYTES);
  let data;
  if (header.codec === 'raw') {
    data = payload;
  } else {
    const options = { info: true, maxOutputLength: header.uncompressedSize };
    let result;
    try {
      result = header.codec === 'brotli' ? zlib.brotliDecompressSync(payload, options) : zlib.inflateRawSync(payload, options);
    } catch (cause) {
      // Here maxOutputLength is the object's declared size. Crossing it
      // proves a bad header or payload even with ample memory.
      if (cause?.code !== 'ERR_BUFFER_TOO_LARGE') throwIfProjectCapacityError(cause);
      throw corrupt('Object payload cannot be decompressed.', { cause: String(cause?.code ?? cause?.message ?? cause) });
    }
    if (result.engine.bytesWritten !== payload.length) throw corrupt('Object payload has trailing bytes.');
    data = result.buffer;
  }
  if (data.length !== header.uncompressedSize) throw corrupt('Object length does not match its header.');
  if (sha256Hex(data) !== header.id) throw corrupt('Object hash does not match its header.');
  return data;
}

const TEXT_CODEC_KINDS = TEXT_PART_KINDS;

/**
 * W7-BackupRecovery: codec choice (DATENVERTRAG §2.4). JSON parts and text use brotli; png, jpg, jpeg, gif and webp
 * are stored raw (R-60); PDF is probed on the sample: a saving below 3 % means raw.
 */
export function chooseCodec({ kind, mediaType, sample } = {}) {
  if (TEXT_CODEC_KINDS.has(kind)) return 'brotli';
  if (kind !== 'attachment') throw invalid('Unknown part kind.');
  const type = String(mediaType ?? '').toLowerCase().replace(/^\./, '');
  if (RAW_MEDIA_TYPES.has(type)) return 'raw';
  if (type === 'pdf') {
    if (sample === undefined) return 'deflate-raw';
    const bytes = asBytes(sample, 'sample');
    if (bytes.length === 0) return 'deflate-raw';
    const packed = zlib.deflateRawSync(bytes, { level: CODEC_DEFAULTS.deflateLevel });
    return packed.length <= bytes.length * (1 - PDF_MIN_SAVING) ? 'deflate-raw' : 'raw';
  }
  return 'deflate-raw';
}

function validateBlobShape(blob, maxChunks) {
  if (!isPlainObject(blob)) throw invalid('Blob must be an object.');
  if (!Number.isSafeInteger(blob.size) || blob.size < 0) throw corrupt('Blob size is invalid.');
  if (blob.size > maxChunks * MAX_OBJECT_BYTES) throw limit('Blob exceeds the chunk limit for this part kind.', { maxChunks });
  if (typeof blob.sha256 !== 'string' || !HEX64_RE.test(blob.sha256)) throw corrupt('Blob hash is invalid.');
  if (!Array.isArray(blob.chunks)) throw corrupt('Blob chunks are missing.');
  if (blob.chunks.length > maxChunks) throw limit('Blob has too many chunks for this part kind.', { maxChunks });
  if (blob.chunks.length !== Math.ceil(blob.size / MAX_OBJECT_BYTES)) throw corrupt('Blob chunk count does not match its size.');
  for (const id of blob.chunks) {
    if (typeof id !== 'string' || !HEX64_RE.test(id)) throw corrupt('Blob chunk id is invalid.');
  }
  return blob.chunks.length;
}

// W7-BackupRecovery: read-contract handles (acquireLease, putObjectFile, groupLeases) map to their state here. putObjectFile adds
// ids only through this registry and only to a contract of the same store, so a foreign handle protects nothing.
const contracts = new WeakMap();

/** W7-BackupRecovery: runs one step of a contract after the previous one; renew, release and id additions never interleave. */
function queued(state, task) {
  const run = state.queue.then(task);
  state.queue = run.catch(() => {});
  return run;
}

/** W7-BackupRecovery: writes the contract body atomically; the 1 MiB limit (DATENVERTRAG §5.6) is checked before the write. */
async function writeLease(state) {
  const bytes = Buffer.from(JSON.stringify(state.body), 'utf8');
  if (bytes.length > OWNERSHIP_LIMITS.maxLeaseBytes) throw limit('The read contract exceeds 1 MiB.');
  await writeFileAtomic(state.file, bytes, { tmpDir: state.dir, fsOps: state.fsOps });
}

/** W7-BackupRecovery: the public handle of one contract. A released contract is never written again, so renew() cannot bring it back. */
function contractHandle(state) {
  const handle = {
    leaseId: state.leaseId,
    renew: () => queued(state, async () => {
      if (state.released) throw conflict('The read contract was released.');
      state.body.heartbeatAt = iso(state.now());
      await writeLease(state);
    }),
    release: () => queued(state, async () => {
      if (state.released) return;
      await state.fsOps.unlink(state.file).catch(error => {
        if (error?.code !== 'ENOENT') throw toStorageError(error, 'release-lease');
      });
      state.released = true;
    }),
  };
  contracts.set(handle, { state });
  return handle;
}

async function settleAll(promises) {
  const failed = (await Promise.allSettled(promises)).find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * W7-BackupRecovery: one handle for several read contracts (more than 10 000 object ids). renew() and release() act on every
 * member; the newest member takes further ids. extractArchiveV2 returns one handle, so a single release() frees everything.
 */
export function groupLeases(handles) {
  if (!Array.isArray(handles) || handles.length === 0 || !handles.every(handle => contracts.has(handle))) {
    throw invalid('groupLeases needs read contracts from acquireLease(), putObjectFile() or groupLeases().');
  }
  const members = [...handles];
  const handle = {
    leaseId: members[0].leaseId,
    renew: () => settleAll(members.map(member => member.renew())),
    release: () => settleAll(members.map(member => member.release())),
  };
  contracts.set(handle, { state: contracts.get(members.at(-1)).state });
  return handle;
}

/**
 * W7-BackupRecovery: content-addressed store on one volume. Writes go through objects/tmp (sync, rename within the
 * volume). Read contracts (leases) and the store lock protect what garbage collection may not remove.
 */
export class ObjectStore {
  #root;
  #create;
  #fs;
  #hostId;
  #isProcessAlive;
  #now;

  constructor(root, { create = false, hostId = null, isProcessAlive = isProcessAliveDefault, now = Date.now, fsOps = {} } = {}) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw invalid('Store root must be an absolute path.');
    this.#root = root;
    this.#create = Boolean(create);
    this.#fs = { ...defaultFs, ...fsOps };
    this.#hostId = hostId;
    this.#isProcessAlive = isProcessAlive;
    this.#now = now;
  }

  get root() {
    return this.#root;
  }

  /** W7-BackupRecovery: the host identity this store was opened with (null when none); its read contracts carry it as owner. */
  get hostId() {
    return this.#hostId;
  }

  #objectsDir() { return path.join(this.#root, 'objects'); }
  #tmpDir() { return path.join(this.#root, 'objects', 'tmp'); }
  #damagedDir() { return path.join(this.#root, 'objects', 'damaged'); }
  #leasesDir() { return path.join(this.#root, 'leases'); }
  #lockFile() { return path.join(this.#root, 'lock'); }
  #fanDir(id) { return path.join(this.#root, 'objects', id.slice(0, 2)); }
  #objectPath(id) { return path.join(this.#fanDir(id), `${id}.dbo`); }

  /** Only a verified existing store can recover the empty work directories omitted by older migrations. */
  async init({ repairTransient = false } = {}) {
    const directories = [this.#objectsDir(), this.#tmpDir(), this.#leasesDir()];
    if (repairTransient && !this.#create) directories.unshift(this.#root);
    for (const dir of directories) {
      try {
        if (this.#create) {
          await this.#fs.mkdir(dir, { recursive: true });
          continue;
        }
        if (repairTransient && (dir === this.#tmpDir() || dir === this.#leasesDir())) {
          // A read-only backup still works up to the normal lease check if the directories already exist.
          try { await this.#fs.lstat(dir); }
          catch (error) {
            if (error?.code !== 'ENOENT') throw error;
            try { await this.#fs.mkdir(dir); }
            catch (mkdirError) { if (mkdirError?.code !== 'EEXIST') throw mkdirError; }
          }
        }
        const stat = repairTransient ? await this.#fs.lstat(dir) : await this.#fs.stat(dir);
        if (stat.isSymbolicLink()) throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The object store layout contains a link.');
        if (!stat.isDirectory()) throw corrupt('The object store layout is not a directory.');
      } catch (error) { throw toStorageError(error, 'init'); }
    }
  }

  /** Presence only; use verify() for a complete check. */
  async has(id) {
    assertId(id);
    try {
      return (await this.#fs.stat(this.#objectPath(id))).isFile();
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw toStorageError(error, 'has');
    }
  }

  /** Reads an object file after the size, header and name checks, before any large allocation (B1). */
  async #readObjectFile(id) {
    const file = this.#objectPath(id);
    const link = await this.#fs.lstat(file).catch(error => {
      throw toStorageError(error, 'open-object');
    });
    if (!link.isFile() || link.isSymbolicLink()) throw corrupt('The object path is not a regular file.');
    let handle;
    try {
      handle = await this.#fs.open(file, 'r');
    } catch (error) {
      throw toStorageError(error, 'open-object');
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw corrupt('The object path is not a regular file.');
      if (stat.size < HEADER_BYTES || stat.size > OBJECT_LIMITS.maxFileBytes) throw corrupt('Object file size is out of bounds.');
      const head = await readExactly(handle, Buffer.alloc(HEADER_BYTES), 0);
      const header = readObjectHeader(head);
      if (header.id !== id) throw corrupt('Object header does not match its name.');
      if (stat.size !== HEADER_BYTES + header.storedSize) throw corrupt('Object file size does not match its header.');
      const file = Buffer.alloc(stat.size);
      head.copy(file, 0);
      await readExactly(handle, file.subarray(HEADER_BYTES), HEADER_BYTES);
      return file;
    } finally {
      await handle.close();
    }
  }

  /** Full verification of an existing object: 'missing', 'valid', or 'damaged' (E_STORAGE_CORRUPT only). */
  async #inspect(id) {
    let file;
    try {
      file = await this.#readObjectFile(id);
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND') return { state: 'missing' };
      if (error instanceof StorageError && error.code === 'E_STORAGE_CORRUPT') return { state: 'damaged' };
      throw error;
    }
    try {
      decodeObject(file, { expectedId: id });
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_CORRUPT') return { state: 'damaged' };
      throw error;
    }
    const header = readObjectHeader(file.subarray(0, HEADER_BYTES));
    return { state: 'valid', size: header.uncompressedSize, stored: header.storedSize };
  }

  async #moveToDamaged(id) {
    await this.#fs.mkdir(this.#damagedDir(), { recursive: true });
    const stamp = iso(this.#now()).replace(/[:.]/g, '-');
    await renameWithRetry(this.#objectPath(id), path.join(this.#damagedDir(), `${id}.${stamp}.${randomUUID()}.dbo`), { rename: this.#fs.rename });
  }

  /** Publishes a built object unless a complete, verified copy already exists (dedupe). */
  async #publish(id, built) {
    const existing = await this.#inspect(id);
    if (existing.state === 'valid') return { existed: true, size: existing.size, stored: existing.stored };
    if (existing.state === 'damaged') await this.#moveToDamaged(id);
    await this.#fs.mkdir(this.#fanDir(id), { recursive: true });
    await this.#fs.mkdir(this.#tmpDir(), { recursive: true });
    await writeFileAtomic(this.#objectPath(id), built.file, { tmpDir: this.#tmpDir(), fsOps: this.#fs });
    return { existed: false, size: built.size, stored: built.stored };
  }

  /** Stores up to 4 MiB; returns { id, size, stored, existed }. A damaged existing object is moved to objects/damaged/. */
  async put(bytes, { kind, mediaType, signal } = {}) {
    const data = asBytes(bytes, 'bytes');
    if (data.length > MAX_OBJECT_BYTES) throw limit('Object exceeds 4 MiB; use putBlob.', { size: data.length });
    maxChunksFor(kind);
    checkSignal(signal);
    const id = sha256Hex(data);
    const codec = chooseCodec({ kind, mediaType, sample: data });
    const result = await this.#publish(id, buildObject(data, id, codec));
    return { id, size: result.size, stored: result.stored, existed: result.existed };
  }

  /**
   * W7-BackupRecovery: stores a blob in 4 MiB chunks (DATENVERTRAG §2.3). Holds one chunk buffer at a time; the
   * source may be bytes or an async iterable. The codec is decided on the first chunk (PDF probe) and kept.
   * Returns { size, sha256, chunks }; more than the chunk limit of the part kind raises E_STORAGE_LIMIT.
   */
  async putBlob(source, { kind, mediaType, signal, onProgress } = {}) {
    const maxChunks = maxChunksFor(kind);
    const hash = createHash('sha256');
    const chunks = [];
    const buffer = Buffer.allocUnsafe(MAX_OBJECT_BYTES);
    let fill = 0;
    let size = 0;
    let codec = null;
    const flush = async length => {
      if (chunks.length >= maxChunks) throw limit('Blob exceeds the chunk limit for this part kind.', { maxChunks });
      checkSignal(signal);
      const data = buffer.subarray(0, length);
      const id = sha256Hex(data);
      if (codec === null) codec = chooseCodec({ kind, mediaType, sample: data });
      await this.#publish(id, buildObject(data, id, codec));
      chunks.push(id);
      onProgress?.({ bytesDone: size, bytesTotal: null });
    };
    const feed = async piece => {
      let offset = 0;
      while (offset < piece.length) {
        checkSignal(signal);
        const take = Math.min(MAX_OBJECT_BYTES - fill, piece.length - offset);
        piece.copy(buffer, fill, offset, offset + take);
        hash.update(piece.subarray(offset, offset + take));
        fill += take;
        offset += take;
        size += take;
        if (fill === MAX_OBJECT_BYTES) {
          await flush(fill);
          fill = 0;
        }
      }
    };
    if (Buffer.isBuffer(source) || source instanceof Uint8Array) {
      await feed(asBytes(source, 'source'));
    } else if (source && typeof source[Symbol.asyncIterator] === 'function') {
      for await (const piece of source) await feed(asBytes(piece, 'chunk'));
    } else {
      throw invalid('source must be bytes or an async iterable of bytes.');
    }
    if (fill > 0) await flush(fill);
    return { size, sha256: hash.digest('hex'), chunks };
  }

  /** Full verification of one object; returns the uncompressed bytes. */
  async get(id, { signal } = {}) {
    assertId(id);
    checkSignal(signal);
    return decodeObject(await this.#readObjectFile(id), { expectedId: id });
  }

  /**
   * W7-BackupRecovery: the complete object file as stored (SCHNITTSTELLE §4; DATENVERTRAG §2.1, §2.2, B1). The file is checked
   * completely (size before allocation, header, payload, trailing bytes, length, hash against its name); only then are the
   * unchanged bytes returned. Damaged content is E_STORAGE_CORRUPT, a missing object E_STORAGE_NOT_FOUND.
   */
  async readObjectFile(id, { signal } = {}) {
    assertId(id);
    checkSignal(signal);
    const file = await this.#readObjectFile(id);
    decodeObject(file, { expectedId: id });
    return file;
  }

  /**
   * W7-BackupRecovery: verified chunks in order. Checks the chunk count, each chunk size by position, and the total
   * size and SHA-256 at the end. Consumers must treat the chunks as unconfirmed until the generator completes.
   */
  async *readBlob(blob, { signal, kind } = {}) {
    const maxChunks = kind === undefined ? CHUNK_LIMIT_BY_KIND.attachment : maxChunksFor(kind);
    const count = validateBlobShape(blob, maxChunks);
    const hash = createHash('sha256');
    let total = 0;
    for (let index = 0; index < count; index += 1) {
      checkSignal(signal);
      const expected = index < count - 1 ? MAX_OBJECT_BYTES : blob.size - (count - 1) * MAX_OBJECT_BYTES;
      const data = await this.get(blob.chunks[index], { signal });
      if (data.length !== expected) throw corrupt('Blob chunk size does not match its position.');
      hash.update(data);
      total += data.length;
      yield data;
    }
    if (total !== blob.size || hash.digest('hex') !== blob.sha256) throw corrupt('Blob size or hash does not match.');
  }

  /** { ok: true } or { ok: false, code } after a complete check. */
  async verify(id) {
    try {
      await this.get(id);
      return { ok: true };
    } catch (error) {
      throwIfProjectCapacityError(error);
      if (error instanceof StorageError) return { ok: false, code: error.code };
      throw error;
    }
  }

  /** Copies one object file unchanged; the source and the target are verified. */
  async copyFrom(otherStore, id, { signal } = {}) {
    if (!(otherStore instanceof ObjectStore)) throw invalid('otherStore must be an ObjectStore.');
    assertId(id);
    checkSignal(signal);
    const file = await otherStore.#readObjectFile(id);
    decodeObject(file, { expectedId: id });
    const existing = await this.#inspect(id);
    if (existing.state === 'valid') return { existed: true };
    if (existing.state === 'damaged') await this.#moveToDamaged(id);
    await this.#fs.mkdir(this.#fanDir(id), { recursive: true });
    await this.#fs.mkdir(this.#tmpDir(), { recursive: true });
    await writeFileAtomic(this.#objectPath(id), file, { tmpDir: this.#tmpDir(), fsOps: this.#fs });
    decodeObject(await this.#readObjectFile(id), { expectedId: id });
    return { existed: false };
  }

  /**
   * W7-BackupRecovery: takes over one complete object file unchanged (SCHNITTSTELLE §4; DATENVERTRAG §2, §5.6; R-61, R-62, B1).
   * The size is checked before anything is copied, and the file is decoded completely against expectedId, both before the store
   * lock. Under the lock the id enters the read contract `protect` first (one atomic lease write), so no collection can remove the
   * object between check and publication. A valid existing object counts as existed; a damaged one moves to objects/damaged/ and is
   * written again; a missing one is published through tmp, sync and rename. A contract that already holds 10 000 ids stays as it is
   * and a further contract takes the id; that contract is returned as `protect`, and the caller releases it as well.
   */
  async putObjectFile(fileBytes, { expectedId, protect, signal } = {}) {
    assertId(expectedId);
    checkSignal(signal);
    const file = asBytes(fileBytes, 'fileBytes');
    if (file.length < HEADER_BYTES || file.length > OBJECT_LIMITS.maxFileBytes) throw corrupt('Object file size is out of bounds.');
    decodeObject(file, { expectedId });
    const held = protect === undefined || protect === null ? null : this.#contractOf(protect);
    return this.withLock(() => this.#publishFile(file, expectedId, held, signal));
  }

  async #publishFile(file, id, held, signal) {
    checkSignal(signal);
    let further = null;
    if (held !== null) {
      if (held.state.released) throw conflict('The read contract was released.');
      if (!held.state.body.objects.includes(id)) {
        if (held.state.body.objects.length < OWNERSHIP_LIMITS.maxLeaseObjects) {
          await this.#addToContract(held.state, id);
        } else {
          further = await this.acquireLease({ owner: held.state.body.owner, states: [], objects: [id] });
        }
      }
    }
    try {
      const existing = await this.#inspect(id);
      if (existing.state !== 'valid') {
        if (existing.state === 'damaged') await this.#moveToDamaged(id);
        await this.#fs.mkdir(this.#fanDir(id), { recursive: true });
        await this.#fs.mkdir(this.#tmpDir(), { recursive: true });
        await writeFileAtomic(this.#objectPath(id), file, { tmpDir: this.#tmpDir(), fsOps: this.#fs });
      }
      const result = { id, existed: existing.state === 'valid' };
      return further === null ? result : { ...result, protect: further };
    } catch (error) {
      if (further !== null) await further.release().catch(() => {});
      throw error;
    }
  }

  /** W7-BackupRecovery: adds one id to a contract and rewrites the contract atomically; a failed write leaves the id list as it was. */
  #addToContract(state, id) {
    return queued(state, async () => {
      if (state.released) throw conflict('The read contract was released.');
      if (state.body.objects.includes(id)) return;
      state.body.objects.push(id);
      try {
        await writeLease(state);
      } catch (error) {
        state.body.objects.pop();
        throw error;
      }
    });
  }

  /** W7-BackupRecovery: the registry entry of a read contract of this store; any other handle is refused. */
  #contractOf(handle) {
    const entry = contracts.get(handle);
    if (entry === undefined) throw invalid('protect must be a read contract from acquireLease(), putObjectFile() or groupLeases().');
    if (entry.state.dir !== this.#leasesDir()) throw invalid('The read contract belongs to another object store.');
    return entry;
  }

  async *listObjectIds({ signal } = {}) {
    let fans;
    try {
      fans = await this.#fs.readdir(this.#objectsDir(), { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw toStorageError(error, 'list');
    }
    for (const fan of fans) {
      checkSignal(signal);
      if (!fan.isDirectory() || !/^[0-9a-f]{2}$/.test(fan.name)) continue;
      const names = await this.#fs.readdir(path.join(this.#objectsDir(), fan.name)).catch(error => {
        throw toStorageError(error, 'list');
      });
      for (const name of names) {
        const match = OBJECT_NAME_RE.exec(name);
        if (match && match[1].startsWith(fan.name)) yield match[1];
      }
    }
  }

  async #leaseNames() {
    let names;
    try {
      names = await this.#fs.readdir(this.#leasesDir());
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw toStorageError(error, 'list-leases');
    }
    return names.filter(name => LEASE_NAME_RE.test(name));
  }

  async #readLease(name) {
    const file = path.join(this.#leasesDir(), name);
    let text;
    try {
      const stat = await this.#fs.stat(file);
      if (stat.size > OWNERSHIP_LIMITS.maxLeaseBytes) throw corrupt('Lease file exceeds 1 MiB.');
      text = await this.#fs.readFile(file, 'utf8');
    } catch (error) {
      if (error instanceof StorageError) throw error;
      throw toStorageError(error, 'read-lease');
    }
    return parseLease(text);
  }

  /**
   * W7-BackupRecovery: read contract (DATENVERTRAG §5.6): leases/<uuid>.json protecting states and objects against
   * garbage collection. Limits: 1 MiB, 10 000 object ids, 256 contracts per location. renew() writes a new heartbeat;
   * release() removes the contract.
   */
  async acquireLease({ states = [], objects = [], owner } = {}) {
    if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
    if (!Array.isArray(states) || !Array.isArray(objects)) throw invalid('states and objects must be arrays.');
    if (objects.length > OWNERSHIP_LIMITS.maxLeaseObjects) throw limit('A read contract holds at most 10 000 object ids.');
    for (const id of objects) assertId(id);
    if (!states.every(state => typeof state === 'string' && state.length >= 1 && state.length <= 200)) {
      throw invalid('states must be short strings.');
    }
    const dir = this.#leasesDir();
    await this.#fs.mkdir(dir, { recursive: true });
    if ((await this.#leaseNames()).length >= OWNERSHIP_LIMITS.maxLeasesPerLocation) {
      throw limit('At most 256 read contracts per location.');
    }
    const leaseId = randomUUID();
    const body = { format: 'draftbound-lease', formatVersion: 1, owner, createdAt: iso(this.#now()), heartbeatAt: iso(this.#now()), states: [...states], objects: [...objects] };
    const bytes = Buffer.from(JSON.stringify(body), 'utf8');
    if (bytes.length > OWNERSHIP_LIMITS.maxLeaseBytes) throw limit('The read contract exceeds 1 MiB.');
    const file = path.join(dir, `${leaseId}.json`);
    await writeFileAtomic(file, bytes, { tmpDir: dir, exclusive: true, fsOps: this.#fs });
    return contractHandle({ leaseId, body, file, dir, fsOps: this.#fs, now: this.#now, released: false, queue: Promise.resolve() });
  }

  /**
   * W7-BackupRecovery: one attempt at the store lock. Returns { lock, denied }; `lock` is the handle once the lock is taken.
   * `denied` is true when the claim was refused with EPERM while neither the claim nor the lock file is visible. withLock counts
   * such refusals and then checks the lock folder (assertLockFolderWritable). Any other EPERM or EBUSY means: busy, retry.
   */
  async #tryAcquireLock(lockFile, claimFile, token) {
    const busy = Object.freeze({ lock: null, denied: false });
    let claim;
    try {
      claim = await this.#fs.open(claimFile, 'wx', 0o600);
    } catch (error) {
      if (error?.code === 'EPERM') return { lock: null, denied: (await this.#absent(claimFile)) && (await this.#absent(lockFile)) };
      if (isBusyError(error)) return busy;
      if (error?.code !== 'EEXIST') throw toStorageError(error, 'claim-lock');
      const stat = await this.#fs.stat(claimFile).catch(() => null);
      if (stat && this.#now() - stat.mtimeMs > LOCK_STALE_MS) await this.#fs.unlink(claimFile).catch(() => {});
      return busy;
    }
    try {
      let stat = null;
      try {
        stat = await this.#fs.lstat(lockFile);
      } catch (error) {
        if (isBusyError(error)) return busy;
        if (error?.code !== 'ENOENT') throw toStorageError(error, 'stat-lock');
      }
      if (stat) {
        if (!stat.isFile() || stat.isSymbolicLink()) throw corrupt('The lock path is not a regular file.');
        const holder = await this.#fs.readFile(lockFile, 'utf8').catch(() => '');
        const alive = pidAlive(Number(holder.split(':')[0]));
        if (!alive && this.#now() - stat.mtimeMs > LOCK_STALE_MS) await this.#fs.unlink(lockFile).catch(() => {});
      }
      const lock = await this.#fs.open(lockFile, 'wx', 0o600).catch(error => {
        if (error?.code === 'EEXIST' || isBusyError(error)) return null;
        throw toStorageError(error, 'open-lock');
      });
      if (lock === null) return busy;
      try {
        await lock.writeFile(token);
        await lock.sync();
        return { lock, denied: false };
      } catch (error) {
        await lock.close().catch(() => {});
        await this.#fs.unlink(lockFile).catch(() => {});
        throw toStorageError(error, 'write-lock');
      }
    } finally {
      await claim.close().catch(() => {});
      await removeFile(this.#fs, claimFile);
    }
  }

  /** W7-BackupRecovery: true when nothing is visible at the path (missing, or not readable). */
  #absent(file) {
    return this.#fs.lstat(file).then(() => false, () => true);
  }

  /**
   * W7-BackupRecovery: proves that objects/tmp accepts a new file (exclusive create, close, remove). Each try that the file system
   * refuses with EPERM or EACCES is followed by a short pause; when every try is refused, the lock folder is not writable and the
   * result is E_STORAGE_PERMISSION with reason lock-directory-not-writable (DATENVERTRAG §5.8; SCHNITTSTELLE §1).
   */
  async #assertLockFolderWritable() {
    let refused = null;
    for (let attempt = 0; attempt < LOCK_PROBE_TRIES; attempt += 1) {
      const probe = path.join(this.#tmpDir(), `lock-probe-${randomUUID()}.tmp`);
      try {
        const handle = await this.#fs.open(probe, 'wx', 0o600);
        await handle.close();
        await removeFile(this.#fs, probe);
        return;
      } catch (error) {
        if (!['EPERM', 'EACCES'].includes(error?.code)) throw toStorageError(error, 'lock-probe');
        refused = error;
      }
      await sleep(20);
    }
    throw new StorageError('E_STORAGE_PERMISSION', 'The lock folder of the object store refuses new files.', {
      cause: refused,
      detail: { reason: 'lock-directory-not-writable', errno: refused.code },
    });
  }

  /**
   * W7-BackupRecovery: exclusive process lock of the store (<root>/lock, claim file in objects/tmp, stale after 120 s
   * only when the holder is dead). The lock is not reentrant. Throws E_STORAGE_BUSY after timeoutMs when another operation
   * holds the lock. EPERM from the lock folder is waited out briefly; a folder that keeps refusing new files raises
   * E_STORAGE_PERMISSION, after LOCK_REFUSALS_BEFORE_PROBE refusals in a row or when the wait ends.
   */
  async withLock(fn, { timeoutMs = 30_000, signal } = {}) {
    const lockFile = this.#lockFile();
    const claimFile = path.join(this.#tmpDir(), 'lock.claim');
    const token = `${process.pid}:${randomUUID()}`;
    await this.#fs.mkdir(this.#tmpDir(), { recursive: true });
    const deadline = Date.now() + timeoutMs;
    let handle = null;
    let refusals = 0;
    while (handle === null) {
      checkSignal(signal);
      const attempt = await this.#tryAcquireLock(lockFile, claimFile, token);
      if (attempt.lock !== null) {
        handle = attempt.lock;
        break;
      }
      refusals = attempt.denied ? refusals + 1 : 0;
      const expired = Date.now() >= deadline;
      if (expired || refusals >= LOCK_REFUSALS_BEFORE_PROBE) {
        await this.#assertLockFolderWritable();
        if (expired) throw new StorageError('E_STORAGE_BUSY', 'The object store is locked by another operation.');
        refusals = 0;
      }
      await sleep(10 + Math.floor(Math.random() * 20));
    }
    const heartbeat = setInterval(() => {
      const now = new Date();
      handle.utimes(now, now).catch(() => {});
    }, LOCK_HEARTBEAT_MS);
    heartbeat.unref();
    try {
      checkSignal(signal);
      return await fn();
    } finally {
      clearInterval(heartbeat);
      await handle.close().catch(() => {});
      const contents = await this.#fs.readFile(lockFile, 'utf8').catch(() => '');
      if (contents === token) await removeFile(this.#fs, lockFile);
    }
  }

  /**
   * W7-BackupRecovery: garbage collection under the store lock (DATENVERTRAG §5.6). Live = roots (caller-provided
   * object ids) plus the objects of valid read contracts. Own and live-local contracts count as keptLeased, foreign
   * or unknown owners as keptForeignLeases; a dead local owner expires after 10 minutes without heartbeat.
   * `stateObjects(stateId)` resolves the objects of a state named by a contract; without it, a contract that names
   * states aborts the collection before anything is removed. Only files with a valid name in their fan-out folder
   * are removed, and tmp files older than 24 h. Everything else stays and is counted in keptForeign.
   * Callers must include every object of an open publish intent in roots.
   */
  async collectGarbage({ roots = [], stateObjects = null, signal, onProgress } = {}) {
    if (stateObjects !== null && typeof stateObjects !== 'function') throw invalid('stateObjects must be a function.');
    // A mutable index must be sampled under the same lock as deletion.
    return this.withLock(async () => {
      const rootSet = new Set();
      for (const id of typeof roots === 'function' ? await roots() : roots) rootSet.add(assertId(id));
      return this.#collect({ rootSet, stateObjects, signal, onProgress });
    });
  }

  async #collect({ rootSet, stateObjects, signal, onProgress }) {
    const now = this.#now();
    const own = new Set();
    const foreign = new Set();
    for (const name of await this.#leaseNames()) {
      checkSignal(signal);
      const lease = await this.#readLease(name);
      const state = ownerState(lease.owner, { hostId: this.#hostId, isProcessAlive: this.#isProcessAlive });
      const heartbeat = Date.parse(lease.heartbeatAt);
      if (state === 'dead-local' && now - heartbeat > OWNERSHIP_LIMITS.leaseExpiryMs) continue;
      const target = state === 'foreign' ? foreign : own;
      for (const id of lease.objects) target.add(id);
      if (lease.states.length > 0) {
        if (typeof stateObjects !== 'function') {
          throw new StorageError('E_STORAGE_CONFLICT', 'A read contract protects states that cannot be resolved; nothing was removed.', { detail: { states: lease.states.length } });
        }
        for (const stateId of lease.states) {
          for await (const id of await stateObjects(stateId)) target.add(assertId(id));
        }
      }
    }

    const counts = { removed: 0, keptLeased: 0, keptForeignLeases: 0, keptForeign: 0, bytesFreed: 0 };
    let fans = [];
    try {
      fans = await this.#fs.readdir(this.#objectsDir(), { withFileTypes: true });
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'gc-list');
    }
    for (const fan of fans) {
      checkSignal(signal);
      if (fan.name === 'tmp' && fan.isDirectory()) {
        await this.#sweepTmp(now, counts);
        continue;
      }
      if (fan.name === 'damaged' && fan.isDirectory()) {
        counts.keptForeign += (await this.#fs.readdir(this.#damagedDir()).catch(() => [])).length;
        continue;
      }
      if (!fan.isDirectory() || !/^[0-9a-f]{2}$/.test(fan.name)) {
        counts.keptForeign += 1;
        continue;
      }
      const dir = path.join(this.#objectsDir(), fan.name);
      const entries = await this.#fs.readdir(dir, { withFileTypes: true }).catch(error => {
        throw toStorageError(error, 'gc-list');
      });
      for (const entry of entries) {
        checkSignal(signal);
        const match = OBJECT_NAME_RE.exec(entry.name);
        if (!entry.isFile() || !match || !match[1].startsWith(fan.name)) {
          counts.keptForeign += 1;
          continue;
        }
        const id = match[1];
        if (rootSet.has(id)) continue;
        if (own.has(id)) {
          counts.keptLeased += 1;
          continue;
        }
        if (foreign.has(id)) {
          counts.keptForeignLeases += 1;
          continue;
        }
        const file = path.join(dir, entry.name);
        const stat = await this.#fs.lstat(file);
        await this.#fs.unlink(file);
        counts.removed += 1;
        counts.bytesFreed += stat.size;
      }
      onProgress?.({ itemsDone: counts.removed + counts.keptLeased + counts.keptForeignLeases + counts.keptForeign });
    }
    const { removed, keptLeased, keptForeignLeases, keptForeign, bytesFreed } = counts;
    return { removed, keptLeased, keptForeignLeases, keptForeign, bytesFreed };
  }

  async #sweepTmp(now, counts) {
    const entries = await this.#fs.readdir(this.#tmpDir(), { withFileTypes: true }).catch(error => {
      if (error?.code === 'ENOENT') return [];
      throw toStorageError(error, 'gc-tmp');
    });
    for (const entry of entries) {
      const file = path.join(this.#tmpDir(), entry.name);
      const stat = await this.#fs.lstat(file).catch(() => null);
      if (!stat || !stat.isFile()) {
        counts.keptForeign += 1;
        continue;
      }
      if (now - stat.mtimeMs > TMP_MAX_AGE_MS) {
        await this.#fs.unlink(file).catch(() => {});
        counts.removed += 1;
        counts.bytesFreed += stat.size;
      } else {
        counts.keptForeign += 1;
      }
    }
  }
}
