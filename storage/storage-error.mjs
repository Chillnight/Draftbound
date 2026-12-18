// W7-BackupRecovery: storage error codes (SCHNITTSTELLEN §1) and the shared atomic publish helpers
// (DATENVERTRAG §0 Nr. 5, R-22). All storage modules use these; nothing here knows the object or log formats.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';

export const STORAGE_ERROR_CODES = Object.freeze([
  'E_STORAGE_INVALID_INPUT',
  'E_STORAGE_NOT_FOUND',
  'E_STORAGE_CONFLICT',
  'E_STORAGE_CORRUPT',
  'E_STORAGE_UNSUPPORTED_VERSION',
  'E_STORAGE_LIMIT',
  'E_STORAGE_NO_SPACE',
  'E_STORAGE_PERMISSION',
  'E_STORAGE_UNAVAILABLE',
  'E_STORAGE_BUSY',
  'E_STORAGE_CANCELLED',
  'E_STORAGE_TIMEOUT',
  'E_STORAGE_UNSAFE_PATH',
  'E_STORAGE_SAME_TARGET',
  'E_STORAGE_INCOMPLETE',
]);

/** W7-BackupRecovery: every storage module throws this; `detail` stays small and free of manuscript content. */
export class StorageError extends Error {
  constructor(code, message, { cause, detail } = {}) {
    if (!STORAGE_ERROR_CODES.includes(code)) throw new TypeError(`Unknown storage error code: ${code}`);
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'StorageError';
    this.code = code;
    this.detail = detail && typeof detail === 'object' ? detail : {};
  }
}

const FS_ERROR_CODES = Object.freeze({
  ENOSPC: 'E_STORAGE_NO_SPACE',
  EDQUOT: 'E_STORAGE_NO_SPACE',
  EACCES: 'E_STORAGE_PERMISSION',
  EPERM: 'E_STORAGE_PERMISSION',
  ENOENT: 'E_STORAGE_NOT_FOUND',
  EEXIST: 'E_STORAGE_CONFLICT',
  EBUSY: 'E_STORAGE_BUSY',
  ETIMEDOUT: 'E_STORAGE_TIMEOUT',
  EXDEV: 'E_STORAGE_UNSAFE_PATH',
});

/** W7-BackupRecovery: maps a Node file-system error to a StorageError; unknown errors become E_STORAGE_UNAVAILABLE. */
export function toStorageError(fsError, context = 'file') {
  if (fsError instanceof StorageError) return fsError;
  const errno = typeof fsError?.code === 'string' ? fsError.code : null;
  const code = FS_ERROR_CODES[errno] ?? 'E_STORAGE_UNAVAILABLE';
  return new StorageError(code, `Storage operation failed (${context}${errno ? `, ${errno}` : ''}).`, {
    cause: fsError,
    detail: { op: context, errno },
  });
}

/** W7-BackupRecovery: the default file-system primitives; modules accept overrides for fault injection in tests. */
export const defaultFs = Object.freeze({
  open: fs.open,
  rename: fs.rename,
  link: fs.link,
  copyFile: fs.copyFile,
  unlink: fs.unlink,
  stat: fs.stat,
  lstat: fs.lstat,
  readdir: fs.readdir,
  readFile: fs.readFile,
  mkdir: fs.mkdir,
  rm: fs.rm,
});

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * W7-BackupRecovery: renames `from` to `to` with the Windows retry policy (OneDrive, virus scanner):
 * EPERM and EBUSY are retried three times after 50, 150 and 400 ms. Returns the number of retries used.
 */
export async function renameWithRetry(from, to, { rename = fs.rename, delays = [50, 150, 400], wait = sleep } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return attempt;
    } catch (error) {
      if (!['EPERM', 'EBUSY'].includes(error?.code) || attempt >= delays.length) throw toStorageError(error, 'rename');
      await wait(delays[attempt]);
    }
  }
}

/**
 * W7-BackupRecovery: publishes an existing file `tmp` at the new name `target` without replacing anything:
 * hard link (EEXIST -> E_STORAGE_CONFLICT); where hard links are unsupported, COPYFILE_EXCL instead.
 * The caller removes `tmp` afterwards.
 */
export async function publishExclusive(tmp, target, ops = defaultFs, copyOnly = false) {
  if (!copyOnly) {
    try {
      await ops.link(tmp, target);
      return;
    } catch (error) {
      if (error?.code === 'EEXIST') {
        throw new StorageError('E_STORAGE_CONFLICT', 'Target already exists.', { cause: error, detail: { op: 'publish' } });
      }
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error?.code)) throw toStorageError(error, 'link');
    }
  }
  try {
    await ops.copyFile(tmp, target, fsConstants.COPYFILE_EXCL);
  } catch (copyError) {
    if (copyError?.code === 'EEXIST') {
      throw new StorageError('E_STORAGE_CONFLICT', 'Target already exists.', { cause: copyError, detail: { op: 'publish' } });
    }
    throw toStorageError(copyError, 'copy');
  }
}

/**
 * W7-BackupRecovery: publishes `bytes` at `target` through a temporary file in `tmpDir` (same volume):
 * write, FileHandle.sync(), then rename (DATENVERTRAG §0 Nr. 5). With `exclusive`, an existing target is never
 * replaced (see publishExclusive). The temporary file is removed on every path.
 */
export async function writeFileAtomic(target, bytes, { tmpDir = path.dirname(target), exclusive = false, copyOnly = false, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  const tmp = path.join(tmpDir, `${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await ops.open(tmp, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    if (exclusive) await publishExclusive(tmp, target, ops, copyOnly);
    else await renameWithRetry(tmp, target, { rename: ops.rename });
  } catch (error) {
    throw toStorageError(error, 'write');
  } finally {
    if (handle) await handle.close().catch(() => {});
    await ops.unlink(tmp).catch(() => {});
  }
}
