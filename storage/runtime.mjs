// W7-BackupRecovery: storage runtime of the main process (server + desktop main in one process; M2 P-1, P-3, §5.8).
// One storage-jobs instance, one owner record and one asynchronous liveness checker. The desktop main process configures
// it before it imports server.mjs (host id from <configDir>/host-id.json); the standalone server creates a default.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createStorageJobs } from '../storage-jobs.mjs';
import { createLivenessChecker } from './liveness.mjs';
import { acquireWriterLock, loadHostId, ownerRecord, isOwnerRecord, PROCESS_STARTED_AT, WRITER_LOCK_FILE } from './ownership.mjs';

let configured = null;
let pending = null;

/**
 * W7-BackupRecovery: a stable host id without a file for the standalone server: SHA-256 over host name and user name,
 * formatted as a UUID. The desktop app uses loadHostId(configDir) instead.
 */
export function deriveHostId({ hostname = os.hostname(), username = safeUsername() } = {}) {
  const hex = createHash('sha256').update(`draftbound-host:${hostname}:${username}`, 'utf8').digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function safeUsername() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

/** W7-BackupRecovery: sets the runtime (desktop main process); must run before server.mjs is imported. */
export function configureStorageRuntime({ jobs, owner, liveness, lifecycle = { kind: 'external' } }) {
  if (!jobs || typeof jobs.run !== 'function') throw new TypeError('jobs must be a storage-jobs instance.');
  if (!isOwnerRecord(owner)) throw new TypeError('owner must be an owner record.');
  if (!liveness || typeof liveness.isProcessAlive !== 'function' || typeof liveness.refresh !== 'function') throw new TypeError('liveness must be a liveness checker.');
  if (!lifecycle || !['external', 'desktop', 'standalone'].includes(lifecycle.kind)) throw new TypeError('lifecycle kind is invalid.');
  configured = { jobs, owner, liveness, lifecycle };
  return configured;
}

/** W7-BackupRecovery: creates the desktop runtime from <configDir>/host-id.json (persistent host identity). */
export async function createDesktopStorageRuntime(configDir) {
  const hostId = await loadHostId(configDir);
  const jobs = createStorageJobs();
  return configureStorageRuntime({
    jobs,
    owner: ownerRecord({ hostId, appInstanceId: randomUUID() }),
    liveness: createLivenessChecker({ ownProcessStartedAt: PROCESS_STARTED_AT }),
    lifecycle: { kind: 'desktop' },
  });
}

/** W7-BackupRecovery: the configured runtime, or a default for the standalone server (DRAFTBOUND_CONFIG_DIR if set). */
export async function storageRuntime() {
  if (configured) return configured;
  pending ??= (async () => {
    const configDir = process.env.DRAFTBOUND_CONFIG_DIR;
    const hostId = configDir && path.isAbsolute(configDir) ? await loadHostId(configDir) : deriveHostId();
    if (!configured) {
      const jobs = createStorageJobs();
      configured = {
        jobs,
        owner: ownerRecord({ hostId, appInstanceId: randomUUID() }),
        liveness: createLivenessChecker({ ownProcessStartedAt: PROCESS_STARTED_AT }),
        lifecycle: { kind: 'standalone' },
      };
    }
    return configured;
  })();
  return pending;
}

/** W7-BackupRecovery: closes only the standalone server's runtime; desktop owns its configured runtime through app quit. */
export async function closeStandaloneStorageRuntime() {
  const runtime = await storageRuntime();
  if (runtime.lifecycle?.kind !== 'standalone') return false;
  if (!runtime.lifecycle.closePromise) runtime.lifecycle.closePromise = runtime.jobs.close();
  await runtime.lifecycle.closePromise;
  return true;
}

/**
 * W7-BackupRecovery: acquires the project writer lock (DATENVERTRAG §5.8) with the asynchronous liveness checker: the
 * pid of an existing owner is refreshed first, so a dead local owner is taken over and a live one is reported
 * (E_STORAGE_BUSY, detail.owner/ownerState). Foreign owners need takeoverForeign after a user confirmation.
 */
export async function acquireProjectLock(directory, { takeoverForeign = false } = {}) {
  const runtime = await storageRuntime();
  let pid = null;
  try {
    const body = JSON.parse(await fs.readFile(path.join(directory, WRITER_LOCK_FILE), 'utf8'));
    if (Number.isSafeInteger(body?.owner?.pid)) pid = body.owner.pid;
  } catch {
    // no lock or unreadable lock: acquireWriterLock decides
  }
  if (pid !== null) await runtime.liveness.refresh([pid]);
  return acquireWriterLock(directory, runtime.owner, { takeoverForeign, isProcessAlive: runtime.liveness.isProcessAlive });
}

/** W7-BackupRecovery: tests only – forgets the runtime (the caller closes the jobs). */
export function resetStorageRuntimeForTests() {
  configured = null;
  pending = null;
}
