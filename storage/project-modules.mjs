// The root is the only mutable commit point. Its immutable index describes an
// ordered byte stream, so user strings cannot be interpreted as references.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkProjectCapacity, decodeProjectText } from './project-capacity.mjs';
import { defaultFs, StorageError, writeFileAtomic } from './storage-error.mjs';

const MiB = 1024 * 1024;
export const MODULE_ROOT_BYTES = 64 * 1024;
/** Optional main-process allowance. Independent of durable format ceilings. */
export function checkReadBudget(bytes, ceiling) {
  if (ceiling === undefined) return;
  if (!Number.isSafeInteger(ceiling) || ceiling < 0 || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > ceiling)
    throw new StorageError('E_STORAGE_LIMIT', 'Zu wenig freier Arbeitsspeicher. Bitte versuche es erneut.',
      { detail: { reason: 'memory-pressure', requiredBytes: bytes } });
}
const PART_BYTES = 8 * MiB;
const INDEX_BYTES = 16 * MiB;
const MAX_SEGMENTS = 100_000;
const HEX = /^[0-9a-f]{96}$/;
const FORMAT = 'draftbound-modular';
const MARKER = Buffer.from('{"format":"draftbound-project-modules","version":1}');
const KINDS = new Set(['metadata', 'chapter', 'scene', 'notes', 'world', 'board', 'image', 'trash', 'section']);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const sha384 = bytes => createHash('sha384').update(bytes).digest('hex');
const isId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const isDigest = value => typeof value === 'string' && HEX.test(value);
const positive = (value, limit) => Number.isSafeInteger(value) && value > 0 && value <= limit;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const corrupt = () => new StorageError('E_STORAGE_CORRUPT', 'Die gespeicherten Projektteile stimmen nicht mit der Projektdatei überein.');
const unsafe = () => new StorageError('E_STORAGE_UNSAFE_PATH', 'Der Speicherort der Projektteile ist nicht sicher.');
const limit = () => Object.assign(new StorageError('E_STORAGE_LIMIT', 'Das Projekt überschreitet die Verarbeitungsgrenze.'), { statusCode: 413 });
const unsupported = () => new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Diese Version des modularen Projektformats wird nicht unterstützt.');
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
const modulePath = directory => path.join(directory, 'project.modules');
const partPath = (root, hash) => path.join(root, hash.slice(0, 2), hash + '.part');

function parse(text) {
  try { return JSON.parse(text); } catch { throw corrupt(); }
}

function decode(bytes) {
  try { return decoder.decode(bytes); } catch { throw corrupt(); }
}

function manifest(text) {
  // Ordinary large envelopes stay on the existing worker parsing path. A
  // reserved top-level field, including an escaped key, must never be ignored.
  if (text.length > MODULE_ROOT_BYTES && !text.includes('"format"') && !text.includes('"formatVersion"') &&
      !text.includes('\\u')) return null;
  let value;
  try { value = JSON.parse(text); }
  catch {
    if (text.includes(FORMAT)) throw corrupt();
    return null; // Legacy JSON diagnostics belong to the existing parser.
  }
  if (!value || !Object.hasOwn(value, 'format') && !Object.hasOwn(value, 'formatVersion')) return null;
  const full = value.formatVersion === 2 && value.profile === 'full';
  if (value.format !== FORMAT || value.formatVersion !== 1 && !full) throw unsupported();
  const fields = ['format', 'formatVersion', 'version', 'projectId', 'logicalBytes', 'logicalSha384', 'index'];
  if (full) fields.push('profile');
  if (Buffer.byteLength(text) > MODULE_ROOT_BYTES ||
      !exactKeys(value, fields) ||
      !Number.isSafeInteger(value.version) || value.version < 0 || !isId(value.projectId) ||
      !positive(value.logicalBytes, Number.MAX_SAFE_INTEGER) || !isDigest(value.logicalSha384) ||
      !exactKeys(value.index, ['bytes', 'sha384']) || !positive(value.index.bytes, full ? PART_BYTES : INDEX_BYTES) ||
      !isDigest(value.index.sha384) || JSON.stringify(value) !== text) throw corrupt();
  return value;
}

export function isModularProject(physicalText) {
  return manifest(physicalText) !== null;
}

/** Full v2 can be read through both the portable and sectional interfaces. */
export function isUnifiedProject(physicalText) {
  if (typeof physicalText !== 'string' || physicalText.length > MODULE_ROOT_BYTES) return false;
  const value = parse(physicalText);
  if (value?.format === FORMAT && value.formatVersion === 2 && !Object.hasOwn(value, 'profile')) return false;
  return manifest(physicalText)?.profile === 'full';
}

/** Provisional library metadata. Opening a book still requires graph verification. */
export async function readUnifiedMetadata(directory, options = {}) {
  const { readUnifiedHeader } = await import('./unified-format.mjs');
  return readUnifiedHeader(directory, options);
}

function readIndex(bytes, root) {
  const text = decode(bytes);
  const index = parse(text);
  if (!exactKeys(index, ['version', 'segments']) || index.version !== 1 ||
      !Array.isArray(index.segments) || !positive(index.segments.length, MAX_SEGMENTS)) throw corrupt();
  let total = 0;
  for (const entry of index.segments) {
    if (typeof entry === 'string') {
      const size = Buffer.byteLength(entry);
      if (!positive(size, 1024)) throw corrupt();
      total += size;
    } else {
      if (!Array.isArray(entry) || entry.length !== 3 || !KINDS.has(entry[0]) ||
          !positive(entry[1], PART_BYTES) || !isDigest(entry[2])) throw corrupt();
      total += entry[1];
    }
    if (total > root.logicalBytes) throw corrupt();
  }
  if (total !== root.logicalBytes || JSON.stringify(index) !== text) throw corrupt();
  return index.segments;
}

async function optionalStat(file, ops) {
  try { return await ops.lstat(file, { bigint: true }); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function safeDirectory(folder, ops, create = false) {
  let stat = await optionalStat(folder, ops);
  if (!stat && create) {
    try { await ops.mkdir(folder); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    stat = await ops.lstat(folder);
  }
  if (!stat) throw new StorageError('E_STORAGE_INCOMPLETE', 'Ein Ordner mit Projektteilen fehlt.');
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw unsafe();
}

async function safeAncestors(directory, ops) {
  const absolute = path.resolve(directory);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    await safeDirectory(current, ops);
  }
}

// Bound each allocation before opening and verify both the handle and the path.
// Record physical identities for a final check after verifying both graphs.
async function checkedBytes(file, size, ops, stamps) {
  const stat = await ops.lstat(file, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1n) throw unsafe();
  if (stat.size !== BigInt(size)) throw corrupt();
  const initial = stamp(stat);
  const handle = await ops.open(file, 'r');
  try {
    if (initial !== stamp(await handle.stat({ bigint: true }))) throw corrupt();
    const bytes = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
      if (!bytesRead) throw corrupt();
      offset += bytesRead;
    }
    if (initial !== stamp(await handle.stat({ bigint: true })) ||
        initial !== stamp(await ops.lstat(file, { bigint: true }))) throw corrupt();
    if (stamps?.has(file) && stamps.get(file) !== initial) throw corrupt();
    stamps?.set(file, initial);
    return bytes;
  } finally { await handle.close(); }
}

// Each immutable file must have exactly one name even if the process exits
// before removing its temporary file. Flush and verify the exclusive copy
// before any root can reference it.
async function writeImmutable(file, bytes, ops, tmpDir) {
  const copyFile = async (from, to, mode) => {
    await ops.copyFile(from, to, mode);
    const info = await ops.lstat(to);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw unsafe();
    const handle = await ops.open(to, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
  };
  await writeFileAtomic(file, bytes, { tmpDir, fsOps: { ...ops, copyFile }, exclusive: true, copyOnly: true });
}

async function moduleRoot(directory, ops, create, stamps) {
  await safeAncestors(directory, ops);
  const root = modulePath(directory);
  await safeDirectory(root, ops, create);
  const marker = path.join(root, 'format.json');
  if (create && !await optionalStat(marker, ops)) {
    if ((await ops.readdir(root)).length) throw unsafe();
    // Keep an interrupted temp file outside the as-yet unclaimed directory.
    await writeImmutable(marker, MARKER, ops, directory);
  }
  if (!(await checkedBytes(marker, MARKER.length, ops, stamps)).equals(MARKER)) throw unsafe();
  return root;
}

/** Only an exclusively owned tree may be omitted when carrying user files to a replacement. */
export async function isManagedModuleTree(directory, { signal, fsOps } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  try {
    const root = await moduleRoot(directory, ops, false);
    for (const shard of await ops.readdir(root)) {
      signal?.throwIfAborted();
      if (shard === 'format.json') continue;
      if (!/^[0-9a-f]{2}$/.test(shard)) return false;
      const folder = path.join(root, shard);
      await safeDirectory(folder, ops);
      for (const name of await ops.readdir(folder)) {
        signal?.throwIfAborted();
        if (!/^[0-9a-f]{96}\.part$/.test(name) || !name.startsWith(shard)) return false;
        const file = path.join(folder, name);
        const info = await ops.lstat(file);
        if (!info.isFile() || !positive(info.size, INDEX_BYTES) ||
            sha384(await checkedBytes(file, info.size, ops)) !== name.slice(0, 96)) return false;
      }
    }
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

async function readPart(root, size, digest, ops, stamps) {
  const file = partPath(root, digest);
  await safeDirectory(path.dirname(file), ops);
  const bytes = await checkedBytes(file, size, ops, stamps);
  if (sha384(bytes) !== digest) throw corrupt();
  return bytes;
}

async function verify(directory, physicalText, assemble, options = {}) {
  const { signal, fsOps, stamps } = options;
  signal?.throwIfAborted();
  const root = manifest(physicalText);
  if (!root) return assemble ? physicalText : undefined;
  if (assemble) {
    const bytes = Math.max(root.logicalBytes, root.index.bytes);
    checkProjectCapacity(bytes, options.maxProjectBytes);
    options.admitBytes?.(bytes);
  }
  if (root.profile === 'full') {
    const { verifyUnifiedStorage } = await import('./unified-format.mjs');
    return verifyUnifiedStorage(directory, root, assemble, options);
  }
  const ops = { ...defaultFs, ...fsOps };
  try {
    const folder = await moduleRoot(directory, ops, false, stamps);
    const entries = readIndex(await readPart(folder, root.index.bytes, root.index.sha384, ops, stamps), root);
    const hash = createHash('sha384');
    const result = assemble ? Buffer.allocUnsafe(root.logicalBytes) : null;
    let offset = 0;
    for (const entry of entries) {
      signal?.throwIfAborted();
      const bytes = typeof entry === 'string' ? Buffer.from(entry) :
        await readPart(folder, entry[1], entry[2], ops, stamps);
      hash.update(bytes);
      if (result) bytes.copy(result, offset);
      offset += bytes.length;
    }
    if (hash.digest('hex') !== root.logicalSha384 || offset !== root.logicalBytes) throw corrupt();
    if (!result) return;
    const text = decodeProjectText(result);
    const envelope = parse(text);
    if (envelope?.version !== root.version || envelope?.project?.id !== root.projectId ||
        Object.hasOwn(envelope, 'format') || Object.hasOwn(envelope, 'formatVersion')) throw corrupt();
    return text;
  } catch (error) {
    if (error.code === 'ENOENT') throw new StorageError('E_STORAGE_INCOMPLETE', 'Ein benötigter Projektteil fehlt.');
    throw error;
  }
}

export function verifyProjectStorage(directory, physicalText, options) {
  return verify(directory, physicalText, true, options);
}

export function verifyProjectParts(directory, physicalText, options) {
  // An unprofiled v2 manuscript has no portable full-project envelope.
  if (physicalText.length <= MODULE_ROOT_BYTES && physicalText.includes('"formatVersion":2') &&
      parse(physicalText)?.format === FORMAT && !isUnifiedProject(physicalText)) {
    return import('./paged-format.mjs').then(({ verifyPagedParts }) =>
      verifyPagedParts(directory, physicalText, options));
  }
  return verify(directory, physicalText, false, options);
}

/** Validate the same graph as a portable read while retaining only the
 * requested editor model. Current-schema inspections need metadata alone. */
export async function readUnifiedModel(directory, physicalText, { metadataOnly = false, ...options } = {}) {
  const root = manifest(physicalText);
  if (root?.profile !== 'full') throw corrupt();
  checkProjectCapacity(Math.max(root.logicalBytes, root.index.bytes), options.maxProjectBytes);
  const { verifyUnifiedModel } = await import('./unified-format.mjs');
  return verifyUnifiedModel(directory, root, metadataOnly, options);
}

/** Check the previously hashed graph again on Windows sharing retries. */
export async function checkProjectPartStamps(stamps) {
  if (!stamps.size) return;
  const first = path.dirname(stamps.keys().next().value);
  await safeAncestors(first, defaultFs);
  const directories = new Map([[first, Promise.resolve()]]);
  const check = async (file, initial) => {
    const folder = path.dirname(file);
    if (!directories.has(folder)) directories.set(folder, safeDirectory(folder, defaultFs));
    await directories.get(folder);
    const info = await optionalStat(file, defaultFs);
    if (!info?.isFile() || info.nlink > 1n || stamp(info) !== initial) throw corrupt();
  };
  // Keep the worker pool busy without creating one promise per book object.
  const checks = [];
  for (const [file, initial] of stamps) {
    checks.push(check(file, initial));
    if (checks.length === 16) {
      await Promise.all(checks);
      checks.length = 0;
    }
  }
  await Promise.all(checks);
}

// Render only the known container boundaries. JSON.stringify supplies every
// key and scalar, including escaped controls and unpaired UTF-16 surrogates.
function* objectParts(value, kind, child) {
  let fragment = '{';
  let first = true;
  for (const [key, item] of Object.entries(value)) {
    fragment += (first ? '' : ',') + JSON.stringify(key) + ':';
    first = false;
    const nested = child(key, item);
    if (!nested) {
      fragment += JSON.stringify(item);
      continue;
    }
    yield [kind, fragment];
    fragment = '';
    yield* nested;
  }
  yield [kind, fragment + '}'];
}

function* leaf(kind, value) {
  yield [kind, JSON.stringify(value)];
}

function* imageBlocks(blocks, kind) {
  let start = 0;
  yield [null, '['];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (typeof block?.image?.src !== 'string') continue;
    if (start < index) yield [kind, JSON.stringify(blocks.slice(start, index)).slice(1, -1) + ','];
    yield* objectParts(block, kind, (key, image) => key === 'image' &&
      objectParts(image, kind, (name, source) => name === 'src' && leaf('image', source)));
    start = index + 1;
    if (start < blocks.length) yield [null, ','];
  }
  if (start < blocks.length) yield [kind, JSON.stringify(blocks.slice(start)).slice(1, -1)];
  yield [null, ']'];
}

const hasImage = record => record?.blocks?.some(block => typeof block?.image?.src === 'string');

function* recordParts(record, kind, pageScenes) {
  if (kind === 'scene' && !hasImage(record)) {
    yield* leaf(kind, record);
    return;
  }
  yield* objectParts(record, kind, (key, value) => {
    if (key === 'scenes' && Array.isArray(value)) return arrayParts(value, 'scene', pageScenes);
    if (key === 'blocks' && Array.isArray(value)) return hasImage(record) ? imageBlocks(value, kind) : leaf(kind, value);
    if (kind === 'trash' && key === 'item' && value) return recordParts(value, record.type, pageScenes);
  });
}

// Thousands of short entries share deterministic pages, bounded independently
// per section. Preserve separate images and every large record on a page.
function* arrayParts(items, kind, pageScenes = false) {
  const page = (kind === 'notes' || kind === 'world') && items.length > 128 ||
    kind === 'scene' && (pageScenes || items.length > 128);
  let group = '';
  let count = 0;
  yield [null, '['];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (page && (kind !== 'scene' || !hasImage(item))) {
      const encoded = JSON.stringify(item);
      if (group && (count === 128 || group.length + encoded.length > 128 * 1024)) {
        yield [kind, group];
        group = '';
        count = 0;
      }
      if (!group && index) yield [null, ','];
      group += (group ? ',' : '') + encoded;
      count++;
      continue;
    }
    if (group) {
      yield [kind, group];
      group = '';
      count = 0;
    }
    if (index) yield [null, ','];
    if (kind === 'chapter' || kind === 'scene' || kind === 'trash') yield* recordParts(item, kind, pageScenes);
    else yield* leaf(kind, item);
  }
  if (group) yield [kind, group];
  yield [null, ']'];
}

function workspaceParts(workspace) {
  return objectParts(workspace, 'metadata', (key, value) => {
    if (key !== 'corkboard' || !value) return;
    if (!Array.isArray(value.boards)) return leaf('board', value);
    return objectParts(value, 'metadata', (name, boards) => name === 'boards' && arrayParts(boards, 'board'));
  });
}

function projectParts(project) {
  const pageScenes = Array.isArray(project.chapters) &&
    project.chapters.reduce((count, chapter) => count + (chapter.scenes?.length ?? 0), 0) > 16000;
  return objectParts(project, 'metadata', (key, value) => {
    if (key === 'workspace' && value) return workspaceParts(value);
    if (key === 'chapters' && Array.isArray(value)) return arrayParts(value, 'chapter', pageScenes);
    if (['notes', 'world', 'trash'].includes(key) && Array.isArray(value)) return arrayParts(value, key, pageScenes);
    if (Array.isArray(value) && value.length || value && typeof value === 'object' && !Array.isArray(value)) {
      return leaf('section', value);
    }
  });
}

async function publishPart(root, bytes, digest, ops, tmpDir = path.dirname(root)) {
  const file = partPath(root, digest);
  await safeDirectory(path.dirname(file), ops, true);
  if (!await optionalStat(file, ops)) {
    try { await writeImmutable(file, bytes, ops, tmpDir); }
    catch (error) {
      if (error.code !== 'E_STORAGE_CONFLICT') throw error;
    }
  }
  // An existing object, including one won by another creator, is never
  // replaced. A corrupt object cannot silently become part of a new commit.
  if (!(await checkedBytes(file, bytes.length, ops)).equals(bytes)) throw corrupt();
}

// Both modular versions use the same verified immutable namespace.
export { moduleRoot, checkedBytes, readPart, publishPart, safeAncestors, optionalStat, partPath, objectParts };

/** The caller owns a writer lock or an isolated staging folder. No root is committed here. */
export async function prepareProjectStorage(directory, logicalText, options = {}) {
  const { modular = false, fsOps, signal, formatVersion = 1 } = options;
  signal?.throwIfAborted();
  if (modular && formatVersion === 2) {
    const { prepareUnifiedStorage } = await import('./unified-format.mjs');
    return prepareUnifiedStorage(directory, logicalText, options);
  }
  if (formatVersion !== 1) throw unsupported();
  const logicalBytes = Buffer.byteLength(logicalText);
  checkProjectCapacity(logicalBytes, options.maxProjectBytes);
  options.admitBytes?.(logicalBytes);
  const logicalSha384 = sha384(logicalText);
  if (!modular) {
    return { physicalText: logicalText, revision: { bytes: logicalBytes, digest: logicalSha384 }, modular, logicalBytes };
  }
  const envelope = parse(logicalText);
  if (!Number.isSafeInteger(envelope?.version) || envelope.version < 0 || !isId(envelope.project?.id) ||
      Object.hasOwn(envelope, 'format') || Object.hasOwn(envelope, 'formatVersion')) throw corrupt();
  const ops = { ...defaultFs, ...fsOps };
  const root = await moduleRoot(directory, ops, true);
  const known = new Set();
  const segments = [];
  const hash = createHash('sha384');
  const pieces = objectParts(envelope, null, (key, value) => key === 'project' && projectParts(value));
  for (const [kind, fragment] of pieces) {
    signal?.throwIfAborted();
    if (!fragment.length) continue;
    const bytes = Buffer.from(fragment);
    hash.update(bytes);
    if ((!kind || bytes.length < 3) && bytes.length <= 1024) {
      const last = segments.at(-1);
      if (typeof last === 'string' && Buffer.byteLength(last) + bytes.length <= 1024) segments[segments.length - 1] += fragment;
      else segments.push(fragment);
    } else {
      for (let offset = 0; offset < bytes.length; offset += PART_BYTES) {
        signal?.throwIfAborted();
        const slice = bytes.subarray(offset, offset + PART_BYTES);
        const digest = sha384(slice);
        if (!known.has(digest)) {
          await publishPart(root, slice, digest, ops);
          known.add(digest);
        }
        segments.push([kind ?? 'metadata', slice.length, digest]);
      }
    }
    if (segments.length > MAX_SEGMENTS) throw limit();
  }
  if (hash.digest('hex') !== logicalSha384) throw corrupt();
  const index = Buffer.from(JSON.stringify({ version: 1, segments }));
  if (index.length > INDEX_BYTES) throw limit();
  const indexDigest = sha384(index);
  signal?.throwIfAborted();
  await publishPart(root, index, indexDigest, ops);
  const physicalText = JSON.stringify({
    format: FORMAT, formatVersion: 1, version: envelope.version, projectId: envelope.project.id,
    logicalBytes, logicalSha384, index: { bytes: index.length, sha384: indexDigest },
  });
  return { physicalText, revision: { bytes: Buffer.byteLength(physicalText), digest: sha384(physicalText) }, modular, logicalBytes };
}
