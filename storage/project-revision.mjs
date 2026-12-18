import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MODULE_ROOT_BYTES, checkProjectPartStamps, verifyProjectParts } from './project-modules.mjs';
import { StorageError } from './storage-error.mjs';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError } from './project-capacity.mjs';

export function projectRevision(text) {
  return { bytes: Buffer.byteLength(text), digest: createHash('sha384').update(text).digest('hex') };
}

export function diskConflict() {
  return new StorageError('E_STORAGE_CONFLICT', 'Die Projektdatei oder die Schreibsperre hat sich außerhalb dieser Sitzung geändert.',
    { detail: { reason: 'disk-changed' } });
}

export async function assertProjectWriter(lock) {
  try { await lock.assertOwned(); }
  catch (error) {
    if (error.code === 'E_STORAGE_CONFLICT' || error.code === 'ENOENT') throw diskConflict();
    throw error;
  }
}

async function stamp(file, bytes) {
  const stat = await fs.lstat(file, { bigint: true }).catch(error => {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw diskConflict();
    throw error;
  });
  if (!stat.isFile() || (bytes !== undefined && stat.size !== BigInt(bytes))) throw diskConflict();
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

// Only an exact byte match is a valid predecessor, even when a sync client
// preserved the revision number, timestamp and file length.
export async function checkedPredecessor(file, expected, lock, verify) {
  await assertProjectWriter(lock);
  const before = await stamp(file, expected.bytes);
  checkProjectCapacity(expected.bytes);
  const bytes = await fs.readFile(file).catch(error => {
    if (error.code === 'ENOENT') throw diskConflict();
    throw error;
  });
  if (createHash(expected.algorithm ?? 'sha384').update(bytes).digest('hex') !== expected.digest) throw diskConflict();
  const text = decodeProjectText(bytes);
  if (bytes.length <= MODULE_ROOT_BYTES) await verifyBoundParts(file, text, undefined, verify);
  if (before !== await stamp(file, expected.bytes)) throw diskConflict();
  return { text, stamp: before };
}

async function verifyBoundParts(file, text, stamps, verify = verifyProjectParts) {
  try { await verify(path.dirname(file), text, { stamps }); }
  catch (error) {
    if (isProjectCapacityError(error)) throw error;
    if (error instanceof StorageError || ['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code)) throw diskConflict();
    throw error;
  }
}

// Recheck both files after staging and on every Windows sharing-violation retry.
function revisionGuard(expected, stamps, verify) {
  let confirmed;
  return async file => {
    const before = await stamp(file, expected.bytes);
    if (confirmed !== before) {
      const digest = createHash(expected.algorithm ?? 'sha384');
      const root = [];
      let total = 0;
      try {
        for await (const chunk of createReadStream(file)) {
          digest.update(chunk);
          total += chunk.length;
          if (total <= MODULE_ROOT_BYTES) root.push(chunk);
        }
      } catch (error) {
        if (['ENOENT', 'EISDIR', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw diskConflict();
        throw error;
      }
      if (digest.digest('hex') !== expected.digest) throw diskConflict();
      if (total <= MODULE_ROOT_BYTES) await verifyBoundParts(file, Buffer.concat(root).toString('utf8'), stamps, verify);
      confirmed = before;
    }
    return before;
  };
}

export function guardedPublish(file, expected, lock, staged, rename = fs.rename, stamps = new Map(), verify) {
  const predecessor = revisionGuard(expected, stamps, verify), successor = revisionGuard(staged, stamps, verify);
  return async (from, to) => {
    if (to !== file || path.dirname(from) !== path.dirname(file)) throw diskConflict();
    const before = await predecessor(file);
    const written = await successor(from);
    try { await checkProjectPartStamps(stamps); }
    catch (error) {
      if (isProjectCapacityError(error)) throw error;
      throw diskConflict();
    }
    await assertProjectWriter(lock);
    if (written !== await stamp(from, staged.bytes) || before !== await stamp(file, expected.bytes)) throw diskConflict();
    return rename(from, to);
  };
}

export async function checkUnchanged(file, expected, lock, verifiedStamp) {
  await assertProjectWriter(lock);
  if (await stamp(file, expected.bytes) !== verifiedStamp) throw diskConflict();
}
