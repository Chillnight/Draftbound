// W7-BackupRecovery: owner identity, the project writer lock, lease parsing, lock listing and the audited forced
// release (DATENVERTRAG §5.6, §5.8, E19; SCHNITTSTELLEN §4). Owners that are foreign, unknown or malformed never
// expire automatically; a dead owner on this host can be taken over (writer lock) or expires after 10 minutes
// without heartbeat (lease).
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic, defaultFs } from './storage-error.mjs';
import { openLog, appendRecord, repairLog } from './framed-log.mjs';

export const OWNERSHIP_LIMITS = Object.freeze({
  writerHeartbeatMs: 30_000,
  leaseExpiryMs: 10 * 60_000,
  staleClaimMs: 120_000,
  processStartToleranceMs: 5_000,
  maxLeaseBytes: 1024 * 1024,
  maxLeaseObjects: 10_000,
  maxLeasesPerLocation: 256,
});
export const WRITER_LOCK_FILE = '.draftbound-writer.lock';
export const LOCK_RELEASE_LOG = 'lock-releases.log';
export const HOST_ID_FILE = 'host-id.json';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LEASE_NAME_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

/** W7-BackupRecovery: start time of this process; identifies the process together with its pid. */
export const PROCESS_STARTED_AT = new Date(Date.now() - process.uptime() * 1000).toISOString();

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const busy = (message, detail) => new StorageError('E_STORAGE_BUSY', message, { detail });

export function isOwnerRecord(value) {
  return isPlainObject(value)
    && typeof value.hostId === 'string' && UUID_RE.test(value.hostId)
    && Number.isSafeInteger(value.pid) && value.pid > 0
    && typeof value.processStartedAt === 'string' && !Number.isNaN(Date.parse(value.processStartedAt))
    && typeof value.appInstanceId === 'string' && UUID_RE.test(value.appInstanceId);
}

/** W7-BackupRecovery: the owner record of this process: { hostId, pid, processStartedAt, appInstanceId }. */
export function ownerRecord({ hostId, appInstanceId }) {
  const owner = { hostId, pid: process.pid, processStartedAt: PROCESS_STARTED_AT, appInstanceId };
  if (!isOwnerRecord(owner)) throw invalid('hostId and appInstanceId must be UUIDs.');
  return owner;
}

export function sameOwner(a, b) {
  return isOwnerRecord(a) && isOwnerRecord(b)
    && a.hostId === b.hostId && a.pid === b.pid && a.processStartedAt === b.processStartedAt && a.appInstanceId === b.appInstanceId;
}

// W7-BackupRecovery (M1 gate P-3): the former synchronous start-time query (execFileSync) is removed; start times are read
// only asynchronously by storage/liveness.mjs.

/**
 * W7-BackupRecovery: default liveness test, never blocking (M1 gate P-3). The own process is alive only with the same
 * start time; another pid is dead only when the system reports no such process. A running pid counts as alive even if
 * it could be a reused pid (the safe direction); the start-time check runs only through the asynchronous checker in
 * storage/liveness.mjs, which the main process and the storage worker inject.
 */
export function isProcessAliveDefault(owner) {
  if (owner.pid === process.pid) return owner.processStartedAt === PROCESS_STARTED_AT;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
  return true;
}

/**
 * W7-BackupRecovery: classifies an owner for this host: 'self' (this process), 'alive-local', 'dead-local' (same
 * host, process gone) or 'foreign' (other host, or unknown or malformed owner).
 */
export function ownerState(owner, { hostId, isProcessAlive = isProcessAliveDefault } = {}) {
  if (!isOwnerRecord(owner) || typeof hostId !== 'string' || owner.hostId !== hostId) return 'foreign';
  if (owner.pid === process.pid && owner.processStartedAt === PROCESS_STARTED_AT) return 'self';
  return isProcessAlive(owner) ? 'alive-local' : 'dead-local';
}

/** W7-BackupRecovery: persistent host identity in <configDir>/host-id.json; created once, never overwritten. */
export async function loadHostId(configDir, { fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) throw invalid('configDir must be an absolute path.');
  const file = path.join(configDir, HOST_ID_FILE);
  let text = null;
  try {
    text = await ops.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'read-host-id');
  }
  if (text !== null) {
    let value;
    try {
      value = JSON.parse(text);
    } catch (cause) {
      throw corrupt('host-id.json is not valid JSON.', { cause: String(cause?.message ?? cause) });
    }
    if (!isPlainObject(value) || value.format !== 'draftbound-host-id') throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown host id marker.');
    if (value.formatVersion !== 1) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unsupported host id version.');
    if (typeof value.hostId !== 'string' || !UUID_RE.test(value.hostId)) throw corrupt('host-id.json holds no valid host id.');
    return value.hostId;
  }
  await ops.mkdir(configDir, { recursive: true });
  const hostId = randomUUID();
  try {
    await writeFileAtomic(file, Buffer.from(`${JSON.stringify({ format: 'draftbound-host-id', formatVersion: 1, hostId }, null, 2)}\n`, 'utf8'), {
      exclusive: true,
      fsOps: ops,
    });
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return loadHostId(configDir, { fsOps });
    throw error;
  }
  return hostId;
}

/** W7-BackupRecovery: parses a lease file (DATENVERTRAG §5.6). The owner is returned as stored; ownerState judges it. */
export function parseLease(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw corrupt('Lease is not valid JSON.', { cause: String(cause?.message ?? cause) });
  }
  if (!isPlainObject(value) || value.format !== 'draftbound-lease') throw corrupt('Not a lease file.');
  if (value.formatVersion !== 1) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unsupported lease version.');
  if (!Array.isArray(value.states) || value.states.length > OWNERSHIP_LIMITS.maxLeaseObjects
    || !value.states.every(state => typeof state === 'string' && state.length >= 1 && state.length <= 200)) {
    throw corrupt('Lease states are invalid.');
  }
  if (!Array.isArray(value.objects) || value.objects.length > OWNERSHIP_LIMITS.maxLeaseObjects
    || !value.objects.every(id => typeof id === 'string' && HEX64_RE.test(id))) {
    throw corrupt('Lease object ids are invalid.');
  }
  if (typeof value.createdAt !== 'string' || typeof value.heartbeatAt !== 'string') throw corrupt('Lease timestamps are missing.');
  return value;
}

async function readText(file, ops) {
  try {
    return await ops.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw toStorageError(error, 'read-lock');
  }
}

function parseWriterLock(text) {
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) && value.format === 'draftbound-writer-lock' ? value : null;
  } catch {
    return null;
  }
}

function writerPaths(projectDirectory) {
  const lockPath = path.join(projectDirectory, WRITER_LOCK_FILE);
  return { lockPath, claimPath: `${lockPath}.claim` };
}

async function tryCreateWriterLock(lockPath, body, ops) {
  try {
    await writeFileAtomic(lockPath, Buffer.from(JSON.stringify(body, null, 2), 'utf8'), { exclusive: true, fsOps: ops });
    return true;
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return false;
    throw error;
  }
}

export async function assertWriterOwner(lockPath, owner, ops = defaultFs) {
  const current = parseWriterLock(await readText(lockPath, ops));
  if (!current || !sameOwner(current.owner, owner))
    throw new StorageError('E_STORAGE_CONFLICT', 'The project writer lock was taken over.');
  return current;
}

function writerHandle({ lockPath, owner, ops, now }) {
  let released = false;
  const assertOwned = async () => {
    const current = await assertWriterOwner(lockPath, owner, ops);
    if (released) {
      throw new StorageError('E_STORAGE_CONFLICT', 'The project writer lock was taken over.');
    }
    return current;
  };
  const beat = async () => {
    const current = await assertOwned();
    const next = { ...current, heartbeatAt: iso(now()) };
    await writeFileAtomic(lockPath, Buffer.from(JSON.stringify(next, null, 2), 'utf8'), {
      fsOps: { ...ops, async rename(from, to) {
        await assertOwned();
        return ops.rename(from, to);
      } },
    });
  };
  const timer = setInterval(() => {
    beat().catch(() => {});
  }, OWNERSHIP_LIMITS.writerHeartbeatMs);
  timer.unref();
  return {
    assertOwned,
    heartbeat: beat,
    async release() {
      if (released) return;
      released = true;
      clearInterval(timer);
      const current = parseWriterLock(await readText(lockPath, ops));
      if (current && sameOwner(current.owner, owner)) {
        await ops.unlink(lockPath).catch(error => {
          if (error?.code !== 'ENOENT') throw toStorageError(error, 'release-writer-lock');
        });
      }
    },
  };
}

async function takeOverWriterLock({ lockPath, claimPath, raw, body, owner, ops, now }) {
  let claim;
  try {
    claim = await ops.open(claimPath, 'wx', 0o600);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw toStorageError(error, 'claim-writer-lock');
    const stat = await ops.stat(claimPath).catch(() => null);
    if (stat && now() - stat.mtimeMs > OWNERSHIP_LIMITS.staleClaimMs) await ops.unlink(claimPath).catch(() => {});
    throw busy('The project writer lock is being taken over by another process.');
  }
  try {
    if ((await readText(lockPath, ops)) !== raw) throw busy('The project writer lock changed during takeover.');
    await ops.unlink(lockPath).catch(error => {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'takeover-writer-lock');
    });
    if (!(await tryCreateWriterLock(lockPath, body, ops))) throw busy('The project writer lock was taken during takeover.');
  } finally {
    await claim.close().catch(() => {});
    await ops.unlink(claimPath).catch(() => {});
  }
  return writerHandle({ lockPath, owner, ops, now });
}

/**
 * W7-BackupRecovery: acquires the project writer lock <projectDirectory>/.draftbound-writer.lock (exclusive create,
 * heartbeat every 30 s). A live owner (this process or another local process) raises E_STORAGE_BUSY with
 * detail.owner. A dead local owner is taken over under a claim file. A foreign or unknown owner is taken over only
 * with takeoverForeign: true, which the caller must set after an explicit user confirmation.
 * Returns { release(), heartbeat() }.
 */
export async function acquireWriterLock(projectDirectory, owner, { takeoverForeign = false, isProcessAlive = isProcessAliveDefault, now = Date.now, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (typeof projectDirectory !== 'string' || !path.isAbsolute(projectDirectory)) throw invalid('projectDirectory must be an absolute path.');
  if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
  const { lockPath, claimPath } = writerPaths(projectDirectory);
  const body = { format: 'draftbound-writer-lock', formatVersion: 1, owner, createdAt: iso(now()), heartbeatAt: iso(now()) };
  if (await tryCreateWriterLock(lockPath, body, ops)) return writerHandle({ lockPath, owner, ops, now });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const raw = await readText(lockPath, ops);
    if (raw === null) {
      if (await tryCreateWriterLock(lockPath, body, ops)) return writerHandle({ lockPath, owner, ops, now });
      continue;
    }
    const parsed = parseWriterLock(raw);
    const existingOwner = parsed?.owner ?? null;
    const state = isOwnerRecord(existingOwner) ? ownerState(existingOwner, { hostId: owner.hostId, isProcessAlive }) : 'foreign';
    if (state === 'self' || state === 'alive-local') {
      throw busy('The project is open in another Draftbound session.', { owner: existingOwner, ownerState: state });
    }
    if (state === 'foreign' && !takeoverForeign) {
      throw busy('The project writer lock belongs to another owner.', { owner: existingOwner, ownerState: state });
    }
    return takeOverWriterLock({ lockPath, claimPath, raw, body, owner, ops, now });
  }
  throw busy('The project writer lock changed repeatedly.');
}

function describeLock({ lockId, kind, relativePath, body, hostId, isProcessAlive, now, protects }) {
  const owner = isOwnerRecord(body.owner) ? body.owner : null;
  const heartbeat = Date.parse(body.heartbeatAt);
  return {
    lockId,
    kind,
    path: relativePath,
    owner,
    ownerState: ownerState(owner, { hostId, isProcessAlive }),
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : null,
    heartbeatAt: typeof body.heartbeatAt === 'string' ? body.heartbeatAt : null,
    ageMs: Number.isNaN(heartbeat) ? null : Math.max(0, now() - heartbeat),
    protects,
  };
}

/**
 * W7-BackupRecovery: lists the writer lock and the valid leases of a location with owner state and what they protect.
 * Entries carry relative paths only. Unreadable lease files are skipped here; GC treats them as errors.
 */
export async function listLocks(root, { hostId, isProcessAlive = isProcessAliveDefault, now = Date.now, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  const entries = [];
  const writer = parseWriterLock(await readText(path.join(root, WRITER_LOCK_FILE), ops));
  if (writer) {
    entries.push(describeLock({ lockId: 'writer-lock', kind: 'writer-lock', relativePath: WRITER_LOCK_FILE, body: writer, hostId, isProcessAlive, now, protects: { states: [], objects: [] } }));
  }
  let names = [];
  try {
    names = await ops.readdir(path.join(root, 'leases'));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'list-leases');
  }
  for (const name of names) {
    const match = LEASE_NAME_RE.exec(name);
    if (!match) continue;
    let lease;
    try {
      lease = parseLease(await readText(path.join(root, 'leases', name), ops) ?? '');
    } catch {
      continue;
    }
    entries.push(describeLock({
      lockId: `lease-${match[1]}`, kind: 'lease', relativePath: `leases/${name}`, body: lease, hostId, isProcessAlive, now,
      protects: { states: lease.states, objects: lease.objects },
    }));
  }
  return entries.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

function resolveLockTarget(root, lockId) {
  if (lockId === 'writer-lock') return { kind: 'writer-lock', file: path.join(root, WRITER_LOCK_FILE) };
  const match = typeof lockId === 'string' ? /^lease-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(lockId) : null;
  if (!match) throw invalid('Unknown lock id.');
  return { kind: 'lease', file: path.join(root, 'leases', `${match[1]}.json`) };
}

/**
 * W7-BackupRecovery: forced release of a lease or the writer lock (E19). Only with the owner and heartbeat that the
 * user saw; the owner of this running process is never released. The audit entry is appended to
 * lock-releases.log (framed log) before the lock file is removed; the owner and heartbeat are checked again just
 * before removal, and a changed lock is recorded with released:false.
 */
export async function forceReleaseLock(root, { lockId, expectedOwner, expectedHeartbeatAt, reason, actor, isProcessAlive = isProcessAliveDefault, now = Date.now, fsOps = {} } = {}) {
  const ops = { ...defaultFs, ...fsOps };
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw invalid('root must be an absolute path.');
  const target = resolveLockTarget(root, lockId);
  if (!isOwnerRecord(expectedOwner) || typeof expectedHeartbeatAt !== 'string') throw invalid('expectedOwner and expectedHeartbeatAt are required.');
  if (typeof reason !== 'string' || reason.length === 0 || reason.length > 500) throw invalid('reason must be 1 to 500 characters.');
  if (!isOwnerRecord(actor)) throw invalid('actor must be the owner record of the releasing process.');

  const current = async () => {
    const raw = await readText(target.file, ops);
    if (raw === null) return null;
    return target.kind === 'writer-lock' ? parseWriterLock(raw) : parseLease(raw);
  };
  const matches = body => body !== null && sameOwner(body.owner, expectedOwner) && body.heartbeatAt === expectedHeartbeatAt;

  const first = await current();
  if (first === null) throw new StorageError('E_STORAGE_NOT_FOUND', 'The lock no longer exists.');
  if (!matches(first)) throw new StorageError('E_STORAGE_CONFLICT', 'The lock owner or heartbeat changed since it was displayed.');
  if (ownerState(expectedOwner, { hostId: actor.hostId, isProcessAlive }) === 'self') {
    throw busy('The lock belongs to this running process and is not released.', { reason: 'own-process' });
  }

  const logFile = path.join(root, LOCK_RELEASE_LOG);
  let log = await openLog(logFile, { create: true, fsOps: ops });
  if (log.damaged) {
    const repair = await repairLog(logFile, { validBytes: log.damaged.offset, damagedDir: path.join(root, 'damaged'), fsOps: ops });
    if (!repair.repaired) throw new StorageError('E_STORAGE_CONFLICT', 'The lock release log is damaged and cannot be repaired.', { detail: { reason: repair.reason } });
    log = await openLog(logFile, { fsOps: ops });
  }
  const entry = released => Buffer.from(JSON.stringify({
    seq: log.lastSeq + 1,
    at: iso(now()),
    lockId,
    kind: target.kind,
    owner: expectedOwner,
    heartbeatAt: expectedHeartbeatAt,
    reason,
    actor,
    released,
  }), 'utf8');

  await appendRecord(log, entry(true));
  const releasedSeq = log.lastSeq;
  const recheck = await current();
  if (!matches(recheck)) {
    await appendRecord(log, entry(false));
    throw new StorageError('E_STORAGE_CONFLICT', 'The lock owner or heartbeat changed during the release.');
  }
  await ops.unlink(target.file).catch(error => {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'force-release');
  });
  return { released: true, logSeq: releasedSeq };
}
