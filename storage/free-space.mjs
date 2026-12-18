// W7-BackupRecovery: free space of a volume before a write (M3 P-8; SCHNITTSTELLE §5). A small module of its own so that the
// archive container (archive-v2.mjs) and the backup engine (storage/backup-engine.mjs) both use it without depending on each other.
import fs from 'node:fs/promises';
import path from 'node:path';
import { StorageError, toStorageError } from './storage-error.mjs';

const MiB = 1024 * 1024;
const RESERVE_BYTES = 64 * MiB; // W7-BackupRecovery: reserve that a write never uses up (P-8)

const isAbsolutePath = value => typeof value === 'string' && value.length > 0 && !value.includes('\0') && path.isAbsolute(value);

/**
 * W7-BackupRecovery: free space for `neededBytes` below `directory` (P-8, SCHNITTSTELLE §5). Uses statfs on the directory or its
 * nearest existing ancestor. ok is true when the free space covers the bytes plus the 64 MiB reserve.
 */
export async function checkFreeSpace(directory, neededBytes) {
  if (!isAbsolutePath(directory)) throw new StorageError('E_STORAGE_INVALID_INPUT', 'directory must be an absolute path.');
  if (!Number.isSafeInteger(neededBytes) || neededBytes < 0) {
    throw new StorageError('E_STORAGE_INVALID_INPUT', 'neededBytes must be a non-negative integer.');
  }
  let current = path.resolve(directory);
  let stats;
  for (;;) {
    try {
      stats = await fs.statfs(current);
      break;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'statfs');
      const parent = path.dirname(current);
      if (parent === current) throw toStorageError(error, 'statfs');
      current = parent;
    }
  }
  const free = Number(stats.bavail) * Number(stats.bsize);
  return { ok: free >= neededBytes + RESERVE_BYTES, free, needed: neededBytes };
}
