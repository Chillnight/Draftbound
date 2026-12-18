import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { StorageError } from './storage-error.mjs';

const windowsReserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
export const SHA256 = /^[a-f0-9]{64}$/;
export const CONVERSION_CHECKPOINT_FOLDER = 'conversion-checkpoints';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const unsafePath = () => new StorageError('E_STORAGE_UNSAFE_PATH', 'A conversion path is unsafe.');
export const changedSource = () => new StorageError('E_STORAGE_CONFLICT', 'The conversion source has changed.', { detail: { reason: 'source-changed' } });
export const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;

export function validSegment(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) && !windowsReserved.test(name);
}

export function isWithin(base, target) {
  const relative = path.relative(pathKey(base), pathKey(target));
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function overlaps(base, target) {
  return isWithin(base, target) || isWithin(target, base);
}

export function checkAbort(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'Conversion was cancelled.');
}

export async function statOrMissing(filename) {
  try { return await fs.lstat(filename); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Refuse both explicit links and paths whose resolved existing components lead elsewhere. */
export async function safeConversionPath(value, { allowMissing = false, file = false } = {}) {
  if (typeof value !== 'string' || value.includes('\0') || !path.isAbsolute(value)) throw unsafePath();
  const absolute = path.resolve(value);
  const root = path.parse(absolute).root;
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  if (parts.length === 0 || !parts.every(validSegment)) throw unsafePath();
  let current = root;
  let real = root;
  for (const segment of parts) {
    current = path.join(current, segment);
    const stat = await statOrMissing(current);
    if (stat === null && allowMissing) return absolute;
    if (stat === null) throw new StorageError('E_STORAGE_NOT_FOUND', 'A conversion path is missing.');
    const expectFile = file && current === absolute;
    if (stat.isSymbolicLink() || !(expectFile ? stat.isFile() : stat.isDirectory())) throw unsafePath();
    real = await fs.realpath(current);
    if (pathKey(real) !== pathKey(current)) throw unsafePath();
  }
  return real;
}

export function safeStat(stat) {
  if (stat.isSymbolicLink() || !(stat.isFile() || stat.isDirectory())) throw unsafePath();
  return stat;
}

export function sameFile(left, right) {
  return right?.isFile() && left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

/** Hash a regular file and optionally copy the exact streamed bytes to a new, synced file. */
export async function readConversionFile(filename, { signal, copyTo } = {}) {
  checkAbort(signal);
  const initial = await statOrMissing(filename);
  if (!initial) throw changedSource();
  if (!safeStat(initial).isFile()) throw unsafePath();
  const source = await fs.open(filename, 'r');
  let target;
  try {
    if (!sameFile(initial, await source.stat())) throw changedSource();
    if (copyTo) target = await fs.open(copyTo, 'wx', 0o600);
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of source.createReadStream({ autoClose: false })) {
      checkAbort(signal);
      hash.update(chunk);
      if (target) {
        let written = 0;
        while (written < chunk.length) {
          const result = await target.write(chunk, written, chunk.length - written);
          if (!result.bytesWritten) throw new StorageError('E_STORAGE_UNAVAILABLE', 'A conversion file could not be written.');
          written += result.bytesWritten;
        }
      }
      size += chunk.length;
    }
    if (size !== initial.size || !sameFile(initial, await source.stat()) || !sameFile(initial, await statOrMissing(filename))) throw changedSource();
    await target?.sync();
    return { size, sha256: hash.digest('hex') };
  } finally {
    try { await target?.close(); } finally { await source.close(); }
  }
}

/** Enumerate the original names (including empty folders) and reject names that cannot round-trip on Windows. */
export async function* walkConversionTree(root, { signal, classify, prefix = '' } = {}) {
  const names = (await fs.readdir(root)).sort();
  const seen = new Set();
  for (const name of names) {
    checkAbort(signal);
    const key = name.toLowerCase();
    if (!validSegment(name) || seen.has(key)) throw unsafePath();
    seen.add(key);
    const filename = path.join(root, name);
    const stat = await statOrMissing(filename);
    if (!stat) throw changedSource();
    safeStat(stat);
    const relative = prefix ? `${prefix}/${name}` : name;
    if (classify?.(relative, stat) === 'exclude') continue;
    if (stat.isDirectory() && pathKey(await fs.realpath(filename)) !== pathKey(filename)) throw unsafePath();
    yield { path: relative, kind: stat.isDirectory() ? 'directory' : 'file', filename, stat };
    if (stat.isDirectory()) yield* walkConversionTree(filename, { signal, classify, prefix: relative });
  }
}

export async function syncConversionDirectory(directory) {
  // Node's Windows file API cannot open directories for fsync. Every regular output file was already synced.
  if (process.platform === 'win32') return;
  const handle = await fs.open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
