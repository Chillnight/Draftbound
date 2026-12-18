// W7-BackupRecovery: one cross-process owner lock per preferences file. The lock directory contains the established
// writer-lock record and claim protocol; malformed/foreign owners fail closed, and a live owner is never taken over.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { StorageError, sleep, defaultFs } from './storage-error.mjs';
import { acquireWriterLock, isProcessAliveDefault, ownerRecord } from './ownership.mjs';
import { deriveHostId } from './runtime.mjs';

const WAIT_MS = 15_000;
const RETRY_MS = 10;

function lockDirectory(file) {
  const absolute = path.resolve(file);
  const identity = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  const digest = createHash('sha256').update(identity, 'utf8').digest('hex');
  return path.join(path.dirname(absolute), `.draftbound-preferences-${digest}.lock`);
}

/** Run one preferences read/transform/atomic-write transaction under a shared process lock. */
export async function withPreferencesWriteLock(file, callback, { fsOps = {} } = {}) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new TypeError('preferences file must be absolute.');
  if (typeof callback !== 'function') throw new TypeError('callback must be a function.');

  const locks = lockDirectory(file);
  const ops = { ...defaultFs, ...fsOps };
  await ops.mkdir(locks, { recursive: true });
  const owner = ownerRecord({ hostId: deriveHostId(), appInstanceId: randomUUID() });
  // Worker threads share a pid but may compute PROCESS_STARTED_AT milliseconds apart. Any lock under our pid is live;
  // mismatched start times are treated conservatively to avoid a same-process thread taking over a live writer.
  const isOwnerAlive = other => other?.pid === process.pid || isProcessAliveDefault(other);
  const deadline = Date.now() + WAIT_MS;
  let lock;
  try {
    for (;;) {
      try {
        lock = await acquireWriterLock(locks, owner, { fsOps: ops, isProcessAlive: isOwnerAlive });
        break;
      } catch (error) {
        if (error?.code === 'E_STORAGE_NOT_FOUND') {
          // Another completed writer may remove the now-empty lock directory just before this attempt creates its lock.
          await ops.mkdir(locks, { recursive: true });
          continue;
        }
        if (error?.code !== 'E_STORAGE_BUSY' || error?.detail?.ownerState === 'foreign') throw error;
        if (Date.now() >= deadline) {
          throw new StorageError('E_STORAGE_BUSY', 'Another Draftbound process is still changing preferences.', {
            cause: error,
            detail: { reason: 'preferences-write-timeout' },
          });
        }
        await sleep(RETRY_MS);
      }
    }
    return await callback();
  } finally {
    try {
      if (lock) await lock.release();
    } finally {
      // Remove the empty sidecar directory after ordinary writes and failed acquisitions; a waiter recreates it if needed.
      await fs.rmdir(locks).catch(() => {});
    }
  }
}
