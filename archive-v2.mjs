// W7-BackupRecovery: archive container version 2 (DATENVERTRAG §7, SCHNITTSTELLEN §9, PLAN D10). Packs an already
// built state (a validated manifest and an object store) into one .draftbound file and unpacks it again. The container
// knows nothing about projects; project export and import are built on top of it.
//
// Format: ZIP without ZIP64. Every member is stored (method 0) with UTF-8 names (flag 0x0800), no data descriptors,
// no directories, links, encryption, extra fields or comment. Members, in this order: draftbound-archive.json (marker),
// manifest.json, then objects/<id>.dbo once per object, in order of first appearance in the manifest.
//
// Streaming: the end record and the central directory are read through a file handle in windows; a member is read
// only by its own offset and length. While packing or unpacking, at most one object file (at most 4 MiB + 56 bytes)
// is held in memory. The archive is written to a temporary file in the target folder and renamed only after a
// read-back check: central directory, CRC of every member, manifest references.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { archiveLimits } from './archive.mjs';
import { ObjectStore, OBJECT_LIMITS, groupLeases, readObjectHeader } from './storage/object-store.mjs';
import { ownerRecord } from './storage/ownership.mjs';
import { MANIFEST_LIMITS, validateManifest } from './storage/state-manifest.mjs';
import { checkFreeSpace } from './storage/free-space.mjs'; // W7-BackupRecovery (M3 P-8): free-space check before unpacking
import { StorageError, renameWithRetry, toStorageError } from './storage/storage-error.mjs';
import {
  ZipSafetyError, assertContiguousRanges, assertSafePath, checkEntryFlags, checkExternalAttributes, collisionKey,
  crc32, decodeMemberName, safeMemberName, validateExtraFields,
} from './archive-zip-safety.mjs';

/** W7-BackupRecovery: container limits (SCHNITTSTELLEN §9, DATENVERTRAG §11). The public functions use these values. */
export const ARCHIVE_V2_LIMITS = Object.freeze({ maxFileBytes: 4 * 1024 ** 3 - 1, maxMembers: 65_534, maxExpandedBytes: 16 * 1024 ** 3 });

// Limits in force for the public functions. Tests reach other values only through archiveV2TestHooks.
const DEFAULT_LIMITS = Object.freeze({
  ...ARCHIVE_V2_LIMITS,
  maxV1FileBytes: archiveLimits.inputBytes,
  manifestBytes: MANIFEST_LIMITS.maxBytes,
  manifestParts: MANIFEST_LIMITS.maxParts,
  markerBytes: 4 * 1024,
});
const MARKER_NAME = 'draftbound-archive.json';
const MARKER_FORMAT = 'draftbound-archive';
const MARKER_FORMAT_VERSION = 2;
const MANIFEST_NAME = 'manifest.json';
const OBJECT_MEMBER_RE = /^objects\/([0-9a-f]{64})\.dbo$/;
const OBJECT_NAME_BYTES = 'objects/'.length + 64 + '.dbo'.length;
const UTF8_FLAG = 0x0800;
const SIGNATURE_LOCAL = 0x04034b50;
const SIGNATURE_CENTRAL = 0x02014b50;
const SIGNATURE_END = 0x06054b50;
const LOCAL_HEADER_BYTES = 30;
const CENTRAL_HEADER_BYTES = 46;
const END_RECORD_BYTES = 22;
const HEADER_BYTES = OBJECT_LIMITS.headerBytes;
const DOS_DATE = 0x21;
const ZIP_VERSION = 20;
const MAX_VERSION_NEEDED = 20;
const WINDOW_BYTES = 256 * 1024;
const FLUSH_BYTES = 64 * 1024;
const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;
const CODE_BY_CATEGORY = Object.freeze({
  path: 'E_STORAGE_UNSAFE_PATH', corrupt: 'E_STORAGE_CORRUPT', unsupported: 'E_STORAGE_UNSUPPORTED_VERSION', limit: 'E_STORAGE_LIMIT',
});
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const corrupt = reason => new StorageError('E_STORAGE_CORRUPT', 'The archive does not follow the version 2 rules.', { detail: { reason } });
const unsupported = (reason, detail = {}) => new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'The archive uses a format this version does not read.', { detail: { reason, ...detail } });
const limitExceeded = (reason, detail = {}) => new StorageError('E_STORAGE_LIMIT', 'The archive exceeds a documented limit.', { detail: { reason, ...detail } });
const invalidInput = (message, reason) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail: { reason } });
const conflict = reason => new StorageError('E_STORAGE_CONFLICT', 'The target conflicts with the requested operation.', { detail: { reason } });
const unsafePath = reason => new StorageError('E_STORAGE_UNSAFE_PATH', 'The path is not safe to use.', { detail: { reason } });
const cancelled = () => new StorageError('E_STORAGE_CANCELLED', 'The operation was cancelled.');

/** W7-BackupRecovery: maps any failure to a StorageError; ZIP safety categories keep their meaning (DATENVERTRAG §7). */
function toArchiveError(error, context = 'archive') {
  if (error instanceof StorageError) return error;
  if (error instanceof ZipSafetyError) {
    return new StorageError(CODE_BY_CATEGORY[error.category] ?? 'E_STORAGE_CORRUPT', 'The archive failed a safety check.', {
      cause: error, detail: { reason: error.reason },
    });
  }
  return toStorageError(error, context);
}

async function guard(promise) {
  try { return await promise; }
  catch (error) { throw toArchiveError(error); }
}

function checkSignal(signal) {
  if (signal?.aborted) throw cancelled();
}

const signatureOf = stat => [stat.size, stat.mtimeMs, stat.ctimeMs, stat.dev, stat.ino].join(':');

async function readExactly(handle, length, position) {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) throw corrupt('unexpected-end');
    done += bytesRead;
  }
  return buffer;
}

async function writeExactly(handle, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, done, buffer.length - done, position + done);
    if (bytesWritten === 0) throw new StorageError('E_STORAGE_UNAVAILABLE', 'The archive write made no progress.');
    done += bytesWritten;
  }
}

function parseJsonBytes(bytes, label) {
  try { return JSON.parse(utf8Fatal.decode(bytes)); }
  catch { throw corrupt(`${label}-json`); }
}

/** App information as in the manifest: version up to 50 characters, buildRevision a non-negative integer. */
function validateApp(app) {
  if (!isPlainObject(app) || Object.keys(app).some(key => key !== 'version' && key !== 'buildRevision')) return false;
  return typeof app.version === 'string' && app.version.length <= 50
    && Number.isSafeInteger(app.buildRevision) && app.buildRevision >= 0;
}

function markerBytesFor(app, createdAt) {
  return Buffer.from(JSON.stringify({
    format: MARKER_FORMAT, formatVersion: MARKER_FORMAT_VERSION, createdAt, app: { version: app.version, buildRevision: app.buildRevision },
  }), 'utf8');
}

// Upper bound for the marker size when no app information is known (used by checkArchiveV2Limits only).
const PLACEHOLDER_MARKER_BYTES = markerBytesFor({ version: 'x'.repeat(50), buildRevision: 0 }, '9999-12-31T23:59:59.999Z').length;

/** Marker rules (DATENVERTRAG §7.1). An unknown format or a newer version is refused with a clear code. */
function validateMarker(raw) {
  if (!isPlainObject(raw) || raw.format !== MARKER_FORMAT) throw unsupported('marker');
  if (raw.formatVersion !== MARKER_FORMAT_VERSION) {
    const newer = Number.isSafeInteger(raw.formatVersion) && raw.formatVersion > MARKER_FORMAT_VERSION;
    throw unsupported(newer ? 'newer-version' : 'unknown-version', { formatVersion: String(raw.formatVersion) });
  }
  if (Object.keys(raw).some(key => !['format', 'formatVersion', 'createdAt', 'app'].includes(key))) throw corrupt('marker-fields');
  if (typeof raw.createdAt !== 'string' || raw.createdAt.length > 100 || Number.isNaN(Date.parse(raw.createdAt))) throw corrupt('marker-created');
  if (!validateApp(raw.app)) throw corrupt('marker-app');
  return raw;
}

/** Manifest rules of DATENVERTRAG §3 (validateManifest) plus: kind archive and the injected part limit. */
function validateArchiveManifest(raw, limits) {
  const manifest = validateManifest(raw);
  if (manifest.kind !== 'archive') throw corrupt('manifest-kind');
  if (manifest.parts.length > limits.manifestParts) {
    throw limitExceeded('manifest-parts', { parts: manifest.parts.length, max: limits.manifestParts });
  }
  if (manifest.totals.logicalBytes > limits.maxExpandedBytes) {
    throw limitExceeded('expanded-bytes', { bytes: manifest.totals.logicalBytes, max: limits.maxExpandedBytes });
  }
  return manifest;
}

/** Object ids in the order of first appearance in the manifest (DATENVERTRAG §7.1: each object once). */
function orderedObjectIds(manifest) {
  const seen = new Set(), ids = [];
  for (const part of manifest.parts) {
    for (const id of part.chunks) {
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids;
}

/** Exact file size for the given content: stored members, no data descriptors, no comment (no ZIP64). */
function fileBytesFor({ markerBytes, manifestBytes, objectCount, storedBytes }) {
  const members = objectCount + 2;
  const nameBytes = MARKER_NAME.length + MANIFEST_NAME.length + objectCount * OBJECT_NAME_BYTES;
  return (LOCAL_HEADER_BYTES + CENTRAL_HEADER_BYTES) * members + 2 * nameBytes
    + markerBytes + manifestBytes + storedBytes + END_RECORD_BYTES;
}

/** Limit report used before the first byte is written (DATENVERTRAG §7.2). Returns the first limit that is exceeded. */
function archiveReport(limits, { manifestBytes, manifestParts, logicalBytes, markerBytes, objectCount, storedBytes }) {
  const members = objectCount + 2;
  if (members > limits.maxMembers) return { ok: false, code: 'E_STORAGE_LIMIT', detail: { reason: 'members', members, max: limits.maxMembers } };
  if (manifestBytes > limits.manifestBytes) return { ok: false, code: 'E_STORAGE_LIMIT', detail: { reason: 'manifest-bytes', bytes: manifestBytes, max: limits.manifestBytes } };
  if (manifestParts > limits.manifestParts) return { ok: false, code: 'E_STORAGE_LIMIT', detail: { reason: 'manifest-parts', parts: manifestParts, max: limits.manifestParts } };
  if (logicalBytes > limits.maxExpandedBytes) return { ok: false, code: 'E_STORAGE_LIMIT', detail: { reason: 'expanded-bytes', bytes: logicalBytes, max: limits.maxExpandedBytes } };
  const estimatedBytes = fileBytesFor({ markerBytes, manifestBytes, objectCount, storedBytes });
  if (estimatedBytes > limits.maxFileBytes) return { ok: false, code: 'E_STORAGE_LIMIT', detail: { reason: 'file-size', bytes: estimatedBytes, max: limits.maxFileBytes } };
  return { ok: true, members, estimatedBytes };
}

function checkWith(limits, { manifest, objectIds, storedBytes }, markerBytes = PLACEHOLDER_MARKER_BYTES) {
  if (!isPlainObject(manifest) || !Array.isArray(manifest.parts) || !Array.isArray(objectIds)
      || !Number.isSafeInteger(storedBytes) || storedBytes < 0) {
    throw invalidInput('The limit check needs a manifest, object ids and the stored byte count.', 'limit-input');
  }
  const manifestBytes = Buffer.byteLength(JSON.stringify(manifest), 'utf8');
  const report = archiveReport(limits, {
    manifestBytes, manifestParts: manifest.parts.length, logicalBytes: manifest.totals?.logicalBytes ?? 0,
    markerBytes, objectCount: objectIds.length, storedBytes,
  });
  if (!report.ok) return { ok: false, code: report.code, detail: report.detail };
  return { ok: true, members: report.members, estimatedBytes: report.estimatedBytes };
}

/** A ZIP file opened for streamed reading: the handle, the signature for change detection and the parsed directory. */
class ZipFile {
  constructor(handle, filename, signature, size) {
    this.handle = handle;
    this.filename = filename;
    this.signature = signature;
    this.size = size;
    this.dirOffset = 0;
    this.entries = [];
  }

  /** Reads header or member bytes. Only the area before the central directory can be read this way. */
  async read(position, length) {
    if (!Number.isSafeInteger(position) || !Number.isSafeInteger(length) || position < 0 || length < 0
        || position + length > this.dirOffset) {
      throw corrupt('member-out-of-range');
    }
    return readExactly(this.handle, length, position);
  }

  async assertUnchanged() {
    const now = await this.handle.stat();
    const current = await fs.lstat(this.filename);
    if (signatureOf(now) !== this.signature || signatureOf(current) !== this.signature) throw corrupt('changed-while-reading');
  }

  async close() {
    await this.handle.close().catch(() => {});
  }
}

/** End record and central directory, read in windows. Structural checks only; the member rules come later. */
async function readDirectory(zip, limits) {
  const dirEnd = zip.size - END_RECORD_BYTES;
  const end = await readExactly(zip.handle, END_RECORD_BYTES, dirEnd);
  if (end.readUInt32LE(0) !== SIGNATURE_END) throw corrupt('end-record');
  const diskNumber = end.readUInt16LE(4), directoryDisk = end.readUInt16LE(6);
  const entriesOnDisk = end.readUInt16LE(8), count = end.readUInt16LE(10);
  const directorySize = end.readUInt32LE(12), directoryOffset = end.readUInt32LE(16);
  const endCommentLength = end.readUInt16LE(20);
  if (count === 0xffff || entriesOnDisk === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw unsupported('zip64');
  }
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesOnDisk !== count) throw corrupt('multi-disk');
  if (endCommentLength !== 0) throw corrupt('end-comment');
  if (count > limits.maxMembers) throw limitExceeded('members', { members: count, max: limits.maxMembers });
  if (count < 2) throw corrupt('too-few-members');
  if (directoryOffset + directorySize !== dirEnd) throw corrupt('directory-position');
  zip.dirOffset = directoryOffset;

  let windowStart = 0, windowBytes = Buffer.alloc(0);
  const bytesAt = async (position, length) => {
    if (position < windowStart || position + length > windowStart + windowBytes.length) {
      if (position + length > dirEnd) throw corrupt('directory-truncated');
      const want = Math.min(Math.max(WINDOW_BYTES, length), dirEnd - position);
      windowBytes = await readExactly(zip.handle, want, position);
      windowStart = position;
    }
    return windowBytes.subarray(position - windowStart, position - windowStart + length);
  };

  let cursor = directoryOffset;
  for (let index = 0; index < count; index++) {
    const header = await bytesAt(cursor, CENTRAL_HEADER_BYTES);
    if (header.readUInt32LE(0) !== SIGNATURE_CENTRAL) throw corrupt('central-header');
    const nameLength = header.readUInt16LE(28), extraLength = header.readUInt16LE(30), commentLength = header.readUInt16LE(32);
    const entryEnd = cursor + CENTRAL_HEADER_BYTES + nameLength + extraLength + commentLength;
    if (nameLength === 0 || entryEnd > dirEnd) throw corrupt('central-entry-size');
    const entry = {
      index,
      versionNeeded: header.readUInt16LE(6),
      flags: header.readUInt16LE(8),
      method: header.readUInt16LE(10),
      crc: header.readUInt32LE(16),
      compressedSize: header.readUInt32LE(20),
      expandedSize: header.readUInt32LE(24),
      nameLength,
      extraLength,
      commentLength,
      startDisk: header.readUInt16LE(34),
      externalAttributes: header.readUInt32LE(38),
      localOffset: header.readUInt32LE(42),
      rawName: Buffer.from(await bytesAt(cursor + CENTRAL_HEADER_BYTES, nameLength)),
      extra: extraLength > 0 ? Buffer.from(await bytesAt(cursor + CENTRAL_HEADER_BYTES + nameLength, extraLength)) : null,
      name: null,
      objectId: null,
    };
    zip.entries.push(entry);
    cursor = entryEnd;
  }
  if (cursor !== dirEnd) throw corrupt('directory-size');
}

/** Opens a ZIP file read-only (O_NOFOLLOW), checks that it did not change while opening, and parses its directory. */
async function openZip(file, limits) {
  if (typeof file !== 'string' || !file || file.includes('\0')) throw invalidInput('The archive path is invalid.', 'path');
  const filename = path.resolve(file);
  const initial = await fs.lstat(filename);
  if (!initial.isFile() || initial.isSymbolicLink()) throw unsafePath('not-a-regular-file');
  if (initial.size > limits.maxFileBytes) throw limitExceeded('file-size', { max: limits.maxFileBytes });
  if (initial.size < END_RECORD_BYTES) throw corrupt('too-short');
  const handle = await fs.open(filename, fsConstants.O_RDONLY | NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || signatureOf(opened) !== signatureOf(initial)) throw corrupt('changed-while-opening');
    const zip = new ZipFile(handle, filename, signatureOf(opened), opened.size);
    await readDirectory(zip, limits);
    return zip;
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

/** Lenient name for detection and lookups; undecodable names are simply not a match. */
function entryName(entry) {
  try { return decodeMemberName(entry.rawName, entry.flags); }
  catch { return null; }
}

/** Upper bound of a raw deflate stream for `size` input bytes (zlib deflateBound plus a small margin for other encoders). */
function deflateBound(size) {
  return size + (size >>> 12) + (size >>> 14) + (size >>> 25) + 13 + 64;
}

/**
 * Reads one member and checks its local header, sizes and CRC before the bytes are used. Method 8 is accepted only
 * when `allowDeflate` is set (the v1 manifest during detection).
 */
async function readMember(zip, entry, maxBytes, { allowDeflate = false } = {}) {
  if (entry.expandedSize > maxBytes) throw limitExceeded('member-size', { max: maxBytes });
  // W7-BackupRecovery (M6, befund F1): the payload is allocated with its declared compressed size, so that size is bounded
  // before any read: stored = expanded size, deflate = zlib's deflateBound of the expanded size (at most maxBytes + ~1 %).
  if (entry.compressedSize > deflateBound(entry.expandedSize)) throw limitExceeded('member-size', { max: maxBytes });
  const head = await zip.read(entry.localOffset, LOCAL_HEADER_BYTES + entry.nameLength);
  if (head.readUInt32LE(0) !== SIGNATURE_LOCAL) throw corrupt('local-header');
  if (head.readUInt32LE(14) !== entry.crc || head.readUInt32LE(18) !== entry.compressedSize || head.readUInt32LE(22) !== entry.expandedSize) {
    throw corrupt('local-size-mismatch');
  }
  if (head.readUInt16LE(6) !== entry.flags || head.readUInt16LE(8) !== entry.method
      || head.readUInt16LE(26) !== entry.nameLength || head.readUInt16LE(28) !== 0) {
    throw corrupt('local-header');
  }
  if (!head.subarray(LOCAL_HEADER_BYTES).equals(entry.rawName)) throw corrupt('local-name');
  const payload = await zip.read(entry.localOffset + LOCAL_HEADER_BYTES + entry.nameLength, entry.compressedSize);
  let data = payload;
  if (entry.method === 8 && allowDeflate) {
    try { data = zlib.inflateRawSync(payload, { maxOutputLength: Math.max(1, entry.expandedSize) }); }
    catch { throw corrupt('deflate'); }
  } else if (entry.method !== 0) {
    throw corrupt('method');
  }
  if (data.length !== entry.expandedSize) throw corrupt('size-mismatch');
  if (crc32(data) !== entry.crc) throw corrupt('crc');
  return data;
}

/** Applies the version 2 rules to every directory entry (DATENVERTRAG §7.1) and returns the entries in order. */
function checkMembers(zip) {
  const keys = new Set();
  zip.entries.forEach((entry, index) => {
    if (entry.extra) validateExtraFields(entry.extra, 0, entry.extra.length);
    if (entry.extraLength !== 0) throw corrupt('extra-field');
    if (entry.commentLength !== 0) throw corrupt('entry-comment');
    if (entry.startDisk !== 0) throw corrupt('multi-disk');
    if (entry.versionNeeded > MAX_VERSION_NEEDED) throw unsupported('version-needed');
    if (entry.compressedSize === 0xffffffff || entry.expandedSize === 0xffffffff || entry.localOffset === 0xffffffff) {
      throw unsupported('zip64');
    }
    checkEntryFlags(entry.flags, entry.method);
    if (entry.flags !== UTF8_FLAG) throw corrupt('flags');
    if (entry.method !== 0) throw corrupt('method');
    if (entry.compressedSize !== entry.expandedSize) throw corrupt('size-mismatch');
    const name = decodeMemberName(entry.rawName, entry.flags);
    if (name.endsWith('/') || (entry.externalAttributes & 0x10)) throw corrupt('directory');
    safeMemberName(name);
    checkExternalAttributes(entry.externalAttributes);
    const key = collisionKey(name);
    if (keys.has(key)) throw corrupt('duplicate-name');
    keys.add(key);
    const object = OBJECT_MEMBER_RE.exec(name);
    if (name !== MARKER_NAME && name !== MANIFEST_NAME && !object) throw corrupt('unexpected-member');
    const expected = index === 0 ? MARKER_NAME : index === 1 ? MANIFEST_NAME : null;
    if (expected !== null ? name !== expected : !object) throw corrupt('member-order');
    entry.name = name;
    entry.objectId = object ? object[1] : null;
  });
  const ranges = zip.entries.map(entry => [entry.localOffset, entry.localOffset + LOCAL_HEADER_BYTES + entry.nameLength + entry.compressedSize]);
  assertContiguousRanges(ranges, zip.dirOffset);
  for (let index = 1; index < zip.entries.length; index++) {
    if (zip.entries[index].localOffset <= zip.entries[index - 1].localOffset) throw corrupt('member-order');
  }
  return zip.entries;
}

/** Object members must match the manifest: none unreferenced, none missing, same order. */
function checkReferences(manifest, objects) {
  const expected = orderedObjectIds(manifest);
  const expectedSet = new Set(expected);
  const found = objects.map(entry => entry.objectId);
  const foundSet = new Set(found);
  for (const id of foundSet) {
    if (!expectedSet.has(id)) throw corrupt('unreferenced-member');
  }
  for (const id of expected) {
    if (!foundSet.has(id)) throw corrupt('missing-member');
  }
  if (found.some((id, index) => id !== expected[index])) throw corrupt('member-order');
}

/** Compact, fixed-size summary of the incomplete entries in a validated manifest. */
export function archiveMissingAreas(manifest) {
  const counts = { attachment: 0, series: 0, snapshots: 0, profile: 0 };
  for (const { area } of manifest.incomplete) counts[area]++;
  return counts;
}

/** Reads and checks the marker, the member list, the manifest and the references. Object bytes are not read here. */
async function readIndex(zip, limits) {
  const markerEntry = zip.entries.find(entry => entryName(entry) === MARKER_NAME);
  if (!markerEntry) throw unsupported('no-v2-marker');
  if (markerEntry !== zip.entries[0]) throw corrupt('member-order');
  const markerBytes = await readMember(zip, markerEntry, limits.markerBytes);
  const marker = validateMarker(parseJsonBytes(markerBytes, 'marker'));
  const entries = checkMembers(zip);
  const manifestBytes = await readMember(zip, entries[1], limits.manifestBytes);
  const manifest = validateArchiveManifest(parseJsonBytes(manifestBytes, 'manifest'), limits);
  // The manifest binds every object and also carries revision, title and restore metadata.
  const previewIdentity = createHash('sha256').update(markerBytes).update('\0').update(manifestBytes).digest('hex');
  const objects = entries.slice(2);
  checkReferences(manifest, objects);
  return { marker, manifest, objects, previewIdentity };
}

function tryParseJson(bytes) {
  try { return JSON.parse(utf8Fatal.decode(bytes)); }
  catch { return null; }
}

/** Detection (DATENVERTRAG §7.3): marker = v2 (formatVersion checked); manifest of layout v1 = v1; otherwise refused. */
async function detectWithLimits(limits, file) {
  const zip = await openZip(file, limits);
  try {
    const markerEntry = zip.entries.find(entry => entryName(entry) === MARKER_NAME);
    if (markerEntry) {
      const marker = validateMarker(parseJsonBytes(await readMember(zip, markerEntry, limits.markerBytes), 'marker'));
      return { formatVersion: MARKER_FORMAT_VERSION, marker };
    }
    const manifestEntry = zip.entries.find(entry => entryName(entry) === MANIFEST_NAME);
    if (manifestEntry) {
      const raw = tryParseJson(await readMember(zip, manifestEntry, archiveLimits.manifestBytes, { allowDeflate: true }));
      if (raw?.formatVersion === 1 && raw.projectType === 'draftbound-project') {
        if (zip.size > limits.maxV1FileBytes) throw limitExceeded('file-size', { max: limits.maxV1FileBytes });
        return { formatVersion: 1, marker: null };
      }
      if (Number.isSafeInteger(raw?.formatVersion) && raw.formatVersion > 1) {
        throw unsupported('newer-version', { formatVersion: String(raw.formatVersion) });
      }
    }
    throw unsupported('no-marker');
  } finally {
    await zip.close();
  }
}

async function previewWithLimits(limits, file, options = {}) {
  checkSignal(options?.signal);
  const zip = await openZip(file, limits);
  try {
    const { marker, manifest, previewIdentity } = await readIndex(zip, limits);
    await zip.assertUnchanged();
    return {
      marker, previewIdentity,
      manifest: {
        source: manifest.source,
        optionalAreas: manifest.optionalAreas,
        completeness: manifest.completeness,
        contentHash: manifest.contentHash,
        missingAreas: archiveMissingAreas(manifest),
        totals: manifest.totals,
        createdAt: manifest.createdAt,
      },
      members: zip.entries.length,
    };
  } finally {
    await zip.close();
  }
}

/** Target rules shared by the first check and the publication: real folder, no link, overwrite only when confirmed. */
async function checkTarget(parent, output, overwriteConfirmed) {
  await assertSafePath(parent, { allowMissing: false });
  const parentStat = await fs.lstat(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) throw unsafePath('target-folder');
  const existing = await fs.lstat(output).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (existing?.isSymbolicLink()) throw unsafePath('target-link');
  if (existing && !existing.isFile()) throw unsafePath('target-not-a-file');
  if (existing && !overwriteConfirmed) throw conflict('overwrite-not-confirmed');
}

function validateInputManifest(raw) {
  try { return validateManifest(raw); }
  catch (error) {
    if (error instanceof StorageError && error.code !== 'E_STORAGE_LIMIT') {
      throw new StorageError('E_STORAGE_INVALID_INPUT', 'The manifest is not a valid state manifest.', { cause: error, detail: error.detail });
    }
    throw error;
  }
}

/** Appends stored members to a file handle and keeps the directory records for the end of the file. */
class MemberWriter {
  constructor(handle, limits) {
    this.handle = handle;
    this.limits = limits;
    this.offset = 0;
    this.records = [];
  }

  async #append(buffer) {
    if (this.offset + buffer.length > this.limits.maxFileBytes) throw limitExceeded('file-size', { max: this.limits.maxFileBytes });
    await writeExactly(this.handle, buffer, this.offset);
    this.offset += buffer.length;
  }

  /** Writes one stored member. Size and CRC are known before the local header is written (no data descriptor). */
  async add(name, data) {
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const header = Buffer.alloc(LOCAL_HEADER_BYTES);
    header.writeUInt32LE(SIGNATURE_LOCAL, 0);
    header.writeUInt16LE(ZIP_VERSION, 4);
    header.writeUInt16LE(UTF8_FLAG, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    this.records.push({ nameBytes, crc, size: data.length, localOffset: this.offset });
    await this.#append(Buffer.concat([header, nameBytes]));
    await this.#append(data);
  }

  /** Writes the central directory and the end record. Returns the final file size. */
  async finish() {
    const directoryOffset = this.offset;
    let pending = [], pendingBytes = 0;
    for (const record of this.records) {
      const header = Buffer.alloc(CENTRAL_HEADER_BYTES);
      header.writeUInt32LE(SIGNATURE_CENTRAL, 0);
      header.writeUInt16LE(ZIP_VERSION, 4);
      header.writeUInt16LE(ZIP_VERSION, 6);
      header.writeUInt16LE(UTF8_FLAG, 8);
      header.writeUInt16LE(DOS_DATE, 14);
      header.writeUInt32LE(record.crc, 16);
      header.writeUInt32LE(record.size, 20);
      header.writeUInt32LE(record.size, 24);
      header.writeUInt16LE(record.nameBytes.length, 28);
      header.writeUInt32LE(record.localOffset, 42);
      pending.push(header, record.nameBytes);
      pendingBytes += header.length + record.nameBytes.length;
      if (pendingBytes >= FLUSH_BYTES) {
        await this.#append(Buffer.concat(pending));
        pending = [];
        pendingBytes = 0;
      }
    }
    if (pendingBytes > 0) await this.#append(Buffer.concat(pending));
    const end = Buffer.alloc(END_RECORD_BYTES);
    end.writeUInt32LE(SIGNATURE_END, 0);
    end.writeUInt16LE(this.records.length, 8);
    end.writeUInt16LE(this.records.length, 10);
    end.writeUInt32LE(this.offset - directoryOffset, 12);
    end.writeUInt32LE(directoryOffset, 16);
    await this.#append(end);
    return this.offset;
  }
}

/** Read-back before publication: directory, every member's CRC and header, manifest references (DATENVERTRAG §7.2). */
async function readBack(tmp, limits, { manifest, objectIds, signal, onProgress, estimatedBytes, members }) {
  const zip = await openZip(tmp, limits);
  try {
    const index = await readIndex(zip, limits);
    if (JSON.stringify(index.manifest) !== JSON.stringify(manifest)) throw corrupt('manifest-differs');
    if (index.objects.length !== objectIds.length || index.objects.some((entry, position) => entry.objectId !== objectIds[position])) {
      throw corrupt('member-order');
    }
    let bytesDone = 0;
    for (let position = 0; position < index.objects.length; position++) {
      checkSignal(signal);
      const entry = index.objects[position];
      const data = await readMember(zip, entry, OBJECT_LIMITS.maxFileBytes);
      if (readObjectHeader(data.subarray(0, HEADER_BYTES)).id !== entry.objectId) throw corrupt('object-name');
      bytesDone += data.length;
      onProgress?.({ phase: 'verifying', bytesDone, bytesTotal: estimatedBytes, itemsDone: position + 3, itemsTotal: members });
    }
  } finally {
    await zip.close();
  }
}

async function writeWithLimits(limits, outputFile, input, options = {}) {
  const { overwriteConfirmed = false, signal, onProgress } = options ?? {};
  checkSignal(signal);
  if (typeof outputFile !== 'string' || !outputFile || outputFile.includes('\0')) throw invalidInput('The output path is invalid.', 'path');
  const output = path.resolve(outputFile), parent = path.dirname(output), basename = path.basename(output);
  if (path.extname(output).toLocaleLowerCase('en-US') !== '.draftbound') throw invalidInput('An archive must use the .draftbound extension.', 'extension');
  if (!isPlainObject(input) || !(input.store instanceof ObjectStore)) throw invalidInput('The archive needs a manifest and an object store.', 'input');
  if (!validateApp(input.app)) throw invalidInput('The application information is invalid.', 'app');
  const manifest = validateInputManifest(input.manifest);
  if (manifest.kind !== 'archive') throw invalidInput('An archive manifest must have kind archive.', 'manifest-kind');
  const { app } = input;
  await checkTarget(parent, output, overwriteConfirmed);

  // Checking phase: every object is read through the store (complete check, B1) and the limits are checked before the first byte.
  const objectIds = orderedObjectIds(manifest);
  const storedSizes = [];
  let storedBytes = 0;
  for (let position = 0; position < objectIds.length; position++) {
    checkSignal(signal);
    const size = (await input.store.readObjectFile(objectIds[position], { signal })).length;
    storedSizes.push(size);
    storedBytes += size;
    onProgress?.({ phase: 'checking', bytesDone: 0, bytesTotal: null, itemsDone: position + 1, itemsTotal: objectIds.length });
  }
  const markerBytes = markerBytesFor(app, options.createdAt ?? new Date().toISOString());
  const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
  const report = archiveReport(limits, {
    manifestBytes: manifestBytes.length, manifestParts: manifest.parts.length, logicalBytes: manifest.totals.logicalBytes,
    markerBytes: markerBytes.length, objectCount: objectIds.length, storedBytes,
  });
  if (!report.ok) throw new StorageError(report.code, 'The archive would exceed a documented limit. Nothing was written.', { detail: report.detail });
  const { estimatedBytes, members } = report;

  await removeOrphanedArchiveTmp(parent, basename);
  const tmp = path.join(parent, `.${basename}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(tmp, 'wx', 0o600);
    const writer = new MemberWriter(handle, limits);
    await writer.add(MARKER_NAME, markerBytes);
    await writer.add(MANIFEST_NAME, manifestBytes);
    for (let position = 0; position < objectIds.length; position++) {
      checkSignal(signal);
      const id = objectIds[position];
      const file = await input.store.readObjectFile(id, { signal });
      if (file.length !== storedSizes[position]) throw corrupt('object-changed');
      await writer.add(`objects/${id}.dbo`, file);
      onProgress?.({ phase: 'writing', bytesDone: writer.offset, bytesTotal: estimatedBytes, itemsDone: position + 3, itemsTotal: members });
    }
    checkSignal(signal);
    await writer.finish();
    if (writer.offset !== estimatedBytes) throw corrupt('size-mismatch');
    await handle.sync();
    await handle.close();
    handle = undefined;
    checkSignal(signal);
    await readBack(tmp, limits, { manifest, objectIds, signal, onProgress, estimatedBytes, members });
    checkSignal(signal);
    await checkTarget(parent, output, overwriteConfirmed);
    await renameWithRetry(tmp, output);
    return { path: output, bytes: estimatedBytes, members };
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(tmp).catch(() => {});
  }
}

const ARCHIVE_TMP_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ORPHANED_ARCHIVE_TMP_AGE_MS = 60 * 60 * 1000;

/**
 * W7-BackupRecovery (M1 gate P-5, A4 O-11): removes leftover temporary files `.<basename>.<uuid>.tmp` of earlier, interrupted
 * writes of the same archive name in the target folder. Only regular files untouched for at least an hour are removed, so a
 * write still running in another process (which keeps writing or reading back) is never disturbed. Errors are ignored.
 */
export async function removeOrphanedArchiveTmp(parent, basename, { now = Date.now, maxAgeMs = ORPHANED_ARCHIVE_TMP_AGE_MS } = {}) {
  let names;
  try {
    names = await fs.readdir(parent);
  } catch {
    return [];
  }
  const prefix = `.${basename}.`;
  const removed = [];
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.tmp')) continue;
    if (!ARCHIVE_TMP_UUID_RE.test(name.slice(prefix.length, -'.tmp'.length))) continue;
    const full = path.join(parent, name);
    const info = await fs.lstat(full).catch(() => null);
    if (!info || !info.isFile() || now() - info.mtimeMs < maxAgeMs) continue;
    if (await fs.unlink(full).then(() => true, () => false)) removed.push(name);
  }
  return removed;
}

async function assertEmptyStore(store, signal) {
  for await (const id of store.listObjectIds({ signal })) {
    if (id) throw conflict('staging-not-empty');
  }
}

/** W7-BackupRecovery: owner of the read contract that protects an extraction: this process on the staging store's host (§5.6). */
function extractionOwner(stagingStore) {
  return ownerRecord({ hostId: stagingStore.hostId ?? randomUUID(), appInstanceId: randomUUID() });
}

/**
 * W7-BackupRecovery: unpacks objects through putObjectFile under one read contract (R-61, R-65). An object is protected from
 * the moment it is written, so a collection on the staging store cannot remove it before the restore commit. A contract given
 * by the caller receives the ids; otherwise this call creates one. Contracts created here are released again when the call fails.
 */
async function extractWithLimits(limits, file, stagingStore, options = {}) {
  const { signal, onProgress, protect, expectedContentHash, expectedPreviewIdentity, checkSpace = checkFreeSpace } = options ?? {};
  checkSignal(signal);
  if (!(stagingStore instanceof ObjectStore)) throw invalidInput('The staging store must be an ObjectStore.', 'staging');
  const zip = await openZip(file, limits);
  const created = [];
  try {
    onProgress?.({ phase: 'reading', bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
    const { marker, manifest, objects, previewIdentity } = await readIndex(zip, limits);
    if ((expectedPreviewIdentity !== undefined && previewIdentity !== expectedPreviewIdentity)
      || (expectedContentHash !== undefined && manifest.contentHash !== expectedContentHash)) {
      throw conflict('changed-after-preview');
    }
    checkSignal(signal);
    await stagingStore.init();
    await assertEmptyStore(stagingStore, signal);
    // W7-BackupRecovery (M3 P-8): the staging volume must hold every object file before the first one is written.
    const neededBytes = objects.reduce((sum, entry) => sum + entry.expandedSize, 0);
    const space = await checkSpace(stagingStore.root, neededBytes);
    if (!space.ok) {
      throw new StorageError('E_STORAGE_NO_SPACE', 'The staging folder has not enough free space for this archive.', { detail: { free: space.free, needed: space.needed } });
    }
    let held = protect ?? null;
    if (held === null) {
      held = await stagingStore.acquireLease({ owner: extractionOwner(stagingStore), states: [], objects: [] });
      created.push(held);
    }
    const bytesTotal = objects.reduce((sum, entry) => sum + entry.expandedSize, 0);
    let bytesDone = 0;
    for (let position = 0; position < objects.length; position++) {
      checkSignal(signal);
      const entry = objects[position];
      const bytes = await readMember(zip, entry, OBJECT_LIMITS.maxFileBytes);
      const taken = await stagingStore.putObjectFile(bytes, { expectedId: entry.objectId, protect: held, signal });
      if (taken.protect !== undefined) {
        held = taken.protect;
        created.push(held);
      }
      bytesDone += bytes.length;
      onProgress?.({ phase: 'extracting', bytesDone, bytesTotal, itemsDone: position + 1, itemsTotal: objects.length });
    }
    await zip.assertUnchanged();
    const contracts = protect === undefined || protect === null ? created : [protect, ...created];
    return { marker, manifest, protect: contracts.length === 1 ? contracts[0] : groupLeases(contracts) };
  } catch (error) {
    for (const contract of created) await contract.release().catch(() => {});
    throw error;
  } finally {
    await zip.close();
  }
}

/** W7-BackupRecovery: detects the container version from the central directory (no full read). */
export function detectArchiveFormat(file) {
  return guard(detectWithLimits(DEFAULT_LIMITS, file));
}

/** W7-BackupRecovery: limits before the first byte (synchronous). Returns { ok, members, estimatedBytes } or the limit error. */
export function checkArchiveV2Limits(input) {
  try { return checkWith(DEFAULT_LIMITS, input); }
  catch (error) { throw toArchiveError(error); }
}

/**
 * W7-BackupRecovery: writes a version 2 archive. The temporary file lives in the target folder; the target is replaced
 * only with overwriteConfirmed, and only after the read-back check. Errors leave the target unchanged.
 */
export function writeArchiveV2(outputFile, input, options) {
  return guard(writeWithLimits(DEFAULT_LIMITS, outputFile, input, options));
}

/** W7-BackupRecovery: reads the marker, the manifest and the member list; object bytes are not read. */
export function previewArchiveV2(file, options) {
  return guard(previewWithLimits(DEFAULT_LIMITS, file, options));
}

/**
 * W7-BackupRecovery: reads every object member, checks its CRC, and stores it in `stagingStore` (which must be empty) through
 * putObjectFile under a read contract. Returns { marker, manifest, protect }: release `protect` after the restore commit.
 * Nothing outside the staging store is written.
 */
export function extractArchiveV2(file, stagingStore, options) {
  return guard(extractWithLimits(DEFAULT_LIMITS, file, stagingStore, options));
}

/** W7-BackupRecovery: test hooks only: the same functions with injectable limits, used to check the n-1 / n / n+1 boundaries. */
export const archiveV2TestHooks = Object.freeze({
  limits: DEFAULT_LIMITS,
  checkWithLimits: (limits, input, markerBytes) => checkWith(limits, input, markerBytes),
  detectWithLimits: (limits, file) => guard(detectWithLimits(limits, file)),
  writeWithLimits: (limits, outputFile, input, options) => guard(writeWithLimits(limits, outputFile, input, options)),
  previewWithLimits: (limits, file, options) => guard(previewWithLimits(limits, file, options)),
  extractWithLimits: (limits, file, stagingStore, options) => guard(extractWithLimits(limits, file, stagingStore, options)),
});
