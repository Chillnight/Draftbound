// W7-BackupRecovery: storage location changes (DATENVERTRAG §5.1, §5.6, §5.8, §6.2, §9.2, §10; SCHNITTSTELLE §11, §13, §14a;
// R-53, R-54, R-55, B4, B7). Plan, copy, verification, reconciliation under a pause, switch and cleanup of one storage area.
// Every step change is written to the journal (storage-migration.json) before the next step runs, so resumePending continues
// after a crash at any step. The caller injects pauseArea/resumeArea (new jobs of the area wait) and switchArea. Cleanup only
// removes managed source files whose content is proven identical to the target; user files and skipped names stay.
// Errors are StorageError values with codes and small details; no manuscript content is read beyond the bytes copied.
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry, defaultFs } from './storage-error.mjs';
import { isManagedModuleTree } from './project-modules.mjs';
import { decodeObject } from './object-store.mjs';
import { checkFreeSpace } from './free-space.mjs';
import { listLocks, isProcessAliveDefault } from './ownership.mjs';
import { CONVERSION_CHECKPOINT_FOLDER } from './conversion-files.mjs';
import { assertNoPendingLibraryConversions } from './conversion-copy.mjs';
import {
  STORAGE_AREAS, checkTargetPolicy, isAbsoluteText, isSameOrInside, readPreferencesFile, resolveStorageSettings,
  updatePreferencesAtomic, writeInstallerDisplayMirror,
} from '../desktop/storage-preferences.mjs';

import { assertProgramBoundary } from './program-boundary.mjs';

async function guardStep(step, context) {
  const roots = context.programRoots ?? context.installDir;
  if (step.mode === 'move' && step.from) {
    await assertProgramBoundary(step.from, [step.to], context.ops);
    if (step.state === 'switched' && !(await activeIs(step, context))) {
      throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The recorded destination is not the active storage location.');
    }
  }
  const paths = [step.from, step.to, step.setting];
  if (step.area === 'projects') paths.push(path.join(step.to, '.draftbound-backups'));
  await assertProgramBoundary(roots, paths, context.ops);
  if (step.setting && !samePath(step.to, step.setting)) throw new StorageError(
    'E_STORAGE_UNSAFE_PATH', 'The recorded location differs from the verified destination.');
}

export const MIGRATION_AREAS = STORAGE_AREAS;
export const MIGRATION_MODES = Object.freeze(['move', 'keep']);
export const MIGRATION_JOURNAL_NAME = 'storage-migration.json';
export const MIGRATION_JOURNAL_FORMAT = 'draftbound-storage-migration';
export const MIGRATION_LIMITS = Object.freeze({
  planLifetimeMs: 15 * 60_000,
  journalMaxBytes: 256 * 1024,
  maxSteps: 16,
  maxConflicts: 1000,
  reconcileRounds: 4,
  chunkBytes: 1024 * 1024,
  yieldBytes: 4 * 1024 * 1024,
  lockStaleMs: 120_000,
  maxDetailBytes: 2048,
});

const STATES = Object.freeze(['planned', 'copied', 'verified', 'switched', 'cleaned', 'failed', 'cancelled']);
const WRITER_LOCK_NAME = '.draftbound-writer.lock';
const KEEP_BLOCKING_CODES = Object.freeze(['same-target', 'overlap', 'unsafe-path', 'permission', 'open-migration']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const FAN_RE = /^[0-9a-f]{2}$/;
const OBJECT_FILE_RE = /^[0-9a-f]{64}\.dbo$/;
const OBJECT_REL_RE = /(?:^|\/)([0-9a-f]{2})\/([0-9a-f]{64})\.dbo$/;
const STATE_FILE_RE = /^\d{8}T\d{9}Z-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.state\.json$/;
const LEGACY_FILE_RE = /^[\w.-]{1,100}\.(?:state|source)\.json$/;
const JOURNAL_FILE_RE = /^journal-\d+\.log$/;
const UNIT_FILES = new Set(['unit.json', 'rotation.json', 'events.log', 'lock-releases.log']);
const UNIT_DIRS = new Set(['states', 'objects', 'legacy']);
const SWITCH_PATCH = Object.freeze({
  projects: to => ({ projectRoot: to }),
  backups: value => ({ storage: { backupRoot: value } }),
  recovery: value => ({ storage: { recoveryRoot: value } }),
  secondary: value => (value === null ? { storage: { secondary: { enabled: false, root: null } } } : { storage: { secondary: { enabled: true, root: value } } }),
});

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail = {}) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const conflict = reason => new StorageError('E_STORAGE_CONFLICT', 'The storage change cannot start.', { detail: { reason } });
const busy = (reason, detail = {}) => new StorageError('E_STORAGE_BUSY', 'The storage location is in use.', { detail: { reason, ...detail } });
const yieldTurn = () => new Promise(resolve => setImmediate(resolve));
const iso = ms => new Date(ms).toISOString();

function opsOf(fsOps = {}) {
  return { ...defaultFs, lstat: fs.lstat, stat: fs.stat, open: fs.open, readdir: fs.readdir, rmdir: fs.rmdir, access: fs.access, ...fsOps };
}

function wrap(error, context) {
  if (error instanceof StorageError) return error;
  return toStorageError(error, context);
}

function samePath(a, b) {
  const fold = value => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value));
  return fold(a) === fold(b);
}

function sameFolder(a, b) {
  return a !== null && b !== null && samePath(a, b);
}

function requireAbsolute(value, label) {
  if (!isAbsoluteText(value)) throw invalid(`${label} must be an absolute path.`, { reason: 'path' });
  return value;
}

async function lstatOrNull(file, ops) {
  try {
    return await ops.lstat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw wrap(error, 'stat');
  }
}

async function exists(file, ops) {
  return (await lstatOrNull(file, ops)) !== null;
}

// The nearest existing folder above `target` (used for the writability and free-space checks).
async function nearestExisting(target, ops) {
  let current = target;
  for (;;) {
    if ((await lstatOrNull(current, ops)) !== null) return current;
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The storage change was cancelled.');
}

function sourceChanged() {
  return new StorageError('E_STORAGE_CONFLICT', 'The source changed during the copy.', { detail: { reason: 'source-changed' } });
}

function isSourceChanged(error) {
  return error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT' && error.detail?.reason === 'source-changed';
}

function nameCollision(rel) {
  return new StorageError('E_STORAGE_CONFLICT', 'The target has a different file with the same name.', { detail: { reason: 'name-collision', path: rel.slice(0, 256) } });
}

function linkInTarget() {
  return new StorageError('E_STORAGE_UNSAFE_PATH', 'A link is inside the target folder.', { detail: { reason: 'link-in-target' } });
}

function linkInSource(rel) {
  return new StorageError('E_STORAGE_UNSAFE_PATH', 'A link is inside the source folder.', { detail: { reason: 'link-in-source', path: rel.slice(0, 256) } });
}

function policyCode(code) {
  if (code === 'E_STORAGE_SAME_TARGET') return 'same-target';
  if (code === 'E_STORAGE_CORRUPT' || code === 'E_STORAGE_UNSUPPORTED_VERSION') return 'target-not-empty';
  if (code === 'E_STORAGE_UNSAFE_PATH' || code === 'E_STORAGE_INVALID_INPUT') return 'unsafe-path';
  return 'permission';
}

/** W7-BackupRecovery: the classification of one relative path of a storage area (see the file header). */
export function classifyEntry(area, rel, isDirectory = false) {
  const segments = String(rel).split('/');
  const checkpoint = conversionCheckpointParts(area, segments);
  if (checkpoint) return classifyConversionCheckpoint(checkpoint, isDirectory);
  const name = segments[segments.length - 1];
  if (name === WRITER_LOCK_NAME || name.endsWith('.tmp') || name.startsWith('.writing-')) return 'skip';
  if (area === 'projects') return classifyProjects(segments, isDirectory);
  if (area === 'recovery') return classifyRecovery(segments, isDirectory);
  if (area === 'backups' || area === 'secondary') return classifyBackups(segments, isDirectory);
  return 'skip';
}

function conversionCheckpointParts(area, segments) {
  const relative = area === 'projects' && segments[0] === '.draftbound-backups' ? segments.slice(1) :
    area === 'backups' || area === 'secondary' ? segments : [];
  return relative[0] === CONVERSION_CHECKPOINT_FOLDER ? relative.slice(1) : null;
}

function classifyConversionCheckpoint(parts, isDirectory) {
  if (parts.length === 0 || parts.length === 1 && HEX64_RE.test(parts[0])) return isDirectory ? 'descend' : 'skip';
  if (!HEX64_RE.test(parts[0] ?? '')) return 'skip';
  if (parts.length === 2 && parts[1] === 'manifest.json') return isDirectory ? 'skip' : 'managed';
  if (parts[1] !== 'payload' || parts.length === 2 && !isDirectory) return 'skip';
  return isDirectory ? 'descend' : 'managed';
}

function classifyProjects(segments, isDirectory) {
  if (segments.length === 1) return isDirectory ? 'descend' : 'user';
  const [top, ...rest] = segments;
  if (top === '.draftbound-backups') return classifyBackups(rest, isDirectory);
  if (top === '.draftbound-series') return isDirectory ? 'descend' : 'managed';
  if (rest.length === 1 && !isDirectory && (rest[0] === 'project.json' || rest[0] === 'project.previous.json')) return 'managed';
  if (rest[0] === 'snapshots') {
    if (rest[1] === 'tmp') return 'skip';
    return isDirectory ? 'descend' : 'managed';
  }
  if (rest[0] === 'research') return isDirectory ? 'descend' : 'managed';
  return isDirectory ? 'descend' : 'user';
}

function classifyBackups(segments, isDirectory) {
  if (segments.length === 0) return 'skip';
  if (segments.length === 1) {
    if (segments[0] === 'backup-root.json') return isDirectory ? 'skip' : 'managed';
    return isDirectory && PROJECT_ID_RE.test(segments[0]) ? 'descend' : 'skip';
  }
  if (!PROJECT_ID_RE.test(segments[0])) return 'skip';
  return classifyUnit(segments.slice(1), isDirectory);
}

function classifyUnit(unit, isDirectory) {
  if (unit[0] === 'damaged') return isDirectory ? 'descend' : 'keep';
  if (unit.length === 1) {
    if (isDirectory) return UNIT_DIRS.has(unit[0]) ? 'descend' : 'skip';
    return UNIT_FILES.has(unit[0]) ? 'managed' : 'skip';
  }
  const [head, ...tail] = unit;
  if (head === 'states') {
    if (tail.length === 1) {
      if (isDirectory) return tail[0] === 'incomplete' ? 'descend' : 'skip';
      return STATE_FILE_RE.test(tail[0]) ? 'managed' : 'skip';
    }
    if (tail.length === 2 && tail[0] === 'incomplete' && !isDirectory) return STATE_FILE_RE.test(tail[1]) ? 'managed' : 'skip';
    return 'skip';
  }
  if (head === 'objects') {
    if (tail[0] === 'tmp') return 'skip';
    if (tail[0] === 'damaged') return isDirectory ? 'descend' : 'keep';
    return classifyObjectTail(tail, isDirectory);
  }
  if (head === 'legacy') return tail.length === 1 && !isDirectory && LEGACY_FILE_RE.test(tail[0]) ? 'managed' : 'skip';
  return 'skip';
}

function classifyObjectTail(tail, isDirectory) {
  if (tail.length === 1) return isDirectory && FAN_RE.test(tail[0]) ? 'descend' : 'skip';
  if (tail.length === 2 && !isDirectory && FAN_RE.test(tail[0]) && OBJECT_FILE_RE.test(tail[1]) && tail[1].startsWith(tail[0])) return 'managed';
  return 'skip';
}

function classifyRecovery(segments, isDirectory) {
  if (segments.length === 1) {
    if (segments[0] === 'recovery-root.json') return isDirectory ? 'skip' : 'managed';
    return isDirectory && PROJECT_ID_RE.test(segments[0]) ? 'descend' : 'skip';
  }
  if (!PROJECT_ID_RE.test(segments[0])) return 'skip';
  if (segments.length === 2) return isDirectory && UUID_RE.test(segments[1]) ? 'descend' : 'skip';
  if (!UUID_RE.test(segments[1])) return 'skip';
  const session = segments.slice(2);
  if (session[0] === 'damaged') return isDirectory ? 'descend' : 'keep';
  if (session.length === 1) {
    if (isDirectory) return session[0] === 'objects' ? 'descend' : 'skip';
    return session[0] === 'recovery.json' || JOURNAL_FILE_RE.test(session[0]) ? 'managed' : 'skip';
  }
  if (session[0] === 'objects') return classifyObjectTail(session.slice(1), isDirectory);
  return 'skip';
}

function objectIdOf(rel) {
  if (!rel.includes('objects/')) return null;
  const match = OBJECT_REL_RE.exec(rel);
  return match ? match[2] : null;
}

function makeEnv(run, phase = 'start') {
  return {
    ops: run.ops,
    signal: run.signal,
    report: run.onProgress,
    phase,
    sinceYield: 0,
    bytesDone: 0,
    itemsDone: 0,
    written: new Map(),
    createdDirs: new Set(),
  };
}

function report(env, fields = {}) {
  env.report?.({ phase: env.phase, bytesDone: env.bytesDone, bytesTotal: null, itemsDone: env.itemsDone, itemsTotal: null, ...fields });
}

async function pieceDone(env, bytes) {
  env.sinceYield += bytes;
  if (env.sinceYield >= MIGRATION_LIMITS.yieldBytes) {
    env.sinceYield = 0;
    await yieldTurn();
  }
}

async function hashFile(file, env) {
  let handle;
  try {
    handle = await env.ops.open(file, 'r');
  } catch (error) {
    throw wrap(error, 'read');
  }
  try {
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(MIGRATION_LIMITS.chunkBytes);
    let size = 0;
    for (;;) {
      throwIfAborted(env.signal);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      size += bytesRead;
      env.bytesDone += bytesRead;
      report(env);
      await pieceDone(env, bytesRead);
    }
    return { sha256: hash.digest('hex'), size };
  } catch (error) {
    throw wrap(error, 'read');
  } finally {
    await handle.close().catch(() => {});
  }
}

async function writeAll(handle, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, null);
    if (!(bytesWritten > 0)) throw new StorageError('E_STORAGE_UNAVAILABLE', 'The write made no progress.', { detail: { reason: 'no-progress' } });
    offset += bytesWritten;
  }
}

// Scans one area. Links are never followed and are reported in `unsafe`; only classified folders are entered.
async function scanArea(area, root, env, { hash = false } = {}) {
  const entries = new Map();
  const dirs = [];
  const unsafe = [];
  if (root === null) return { entries, dirs, unsafe };
  const rootStats = await lstatOrNull(root, env.ops);
  if (rootStats === null) return { entries, dirs, unsafe };
  if (rootStats.isSymbolicLink()) {
    unsafe.push('');
    return { entries, dirs, unsafe };
  }
  if (!rootStats.isDirectory()) return { entries, dirs, unsafe, notDirectory: true };
  const managedModules = new Set();
  const stack = [''];
  while (stack.length > 0) {
    const relDir = stack.pop();
    const absDir = relDir === '' ? root : path.join(root, ...relDir.split('/'));
    let names;
    try {
      names = (await env.ops.readdir(absDir)).sort();
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw wrap(error, 'scan');
    }
    for (const name of names) {
      throwIfAborted(env.signal);
      const rel = relDir === '' ? name : `${relDir}/${name}`;
      const stats = await lstatOrNull(path.join(absDir, name), env.ops);
      if (stats === null) continue;
      if (stats.isSymbolicLink()) {
        unsafe.push(rel);
        continue;
      }
      const isDirectory = stats.isDirectory();
      let cls = classifyEntry(area, rel, isDirectory);
      if (area === 'projects') {
        // Leave mixed and unfamiliar trees behind even when they were copied.
        if (isDirectory && name === 'project.modules' && relDir && !relDir.includes('/') &&
            await isManagedModuleTree(absDir, { signal: env.signal, fsOps: env.ops })) {
          managedModules.add(relDir);
        } else if (cls === 'user' && !isDirectory) {
          const [book, tree, shard, part, ...rest] = rel.split('/');
          if (tree === 'project.modules' && managedModules.has(book) && rest.length === 0 &&
              (shard === 'format.json' && !part || /^[a-f0-9]{2}$/.test(shard) &&
              /^[a-f0-9]{96}\.part$/.test(part) && part.startsWith(shard))) cls = 'managed';
        }
      }
      env.itemsDone += 1;
      if (env.itemsDone % 256 === 0) {
        report(env);
        await yieldTurn();
      }
      if (isDirectory) {
        if (cls === 'descend') {
          dirs.push(rel);
          stack.push(rel);
        }
        continue;
      }
      if (!stats.isFile() || cls === 'skip') continue;
      entries.set(rel, { rel, abs: path.join(absDir, name), cls, size: stats.size, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs,
        sha256: null, rawCheckpoint: Boolean(conversionCheckpointParts(area, rel.split('/'))) });
    }
  }
  if (hash) {
    for (const entry of entries.values()) entry.sha256 = (await hashFile(entry.abs, env)).sha256;
  }
  return { entries, dirs, unsafe };
}

// Every file of a target folder, without classification (anything there counts for "target not empty").
async function listTarget(root, env) {
  const files = new Map();
  const unsafe = [];
  const stack = [''];
  while (stack.length > 0) {
    const relDir = stack.pop();
    const absDir = relDir === '' ? root : path.join(root, ...relDir.split('/'));
    let names;
    try {
      names = await env.ops.readdir(absDir);
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw wrap(error, 'scan');
    }
    for (const name of names) {
      throwIfAborted(env.signal);
      const rel = relDir === '' ? name : `${relDir}/${name}`;
      const stats = await lstatOrNull(path.join(absDir, name), env.ops);
      if (stats === null) continue;
      if (stats.isSymbolicLink()) unsafe.push(rel);
      else if (stats.isDirectory()) stack.push(rel);
      else if (stats.isFile()) files.set(rel, { abs: path.join(absDir, name), size: stats.size });
    }
  }
  return { files, unsafe };
}

async function ensureRootDirectory(target, env) {
  const stats = await lstatOrNull(target, env.ops);
  if (stats !== null && stats.isSymbolicLink()) throw linkInTarget();
  if (stats === null) await env.ops.mkdir(target, { recursive: true });
  env.createdDirs.add(target);
}

async function ensureDirectories(target, rel, env) {
  if (rel === '.') return;
  const parts = rel.split('/');
  let current = target;
  for (const part of parts) {
    current = path.join(current, part);
    const stats = await lstatOrNull(current, env.ops);
    if (stats === null) {
      await env.ops.mkdir(current);
      env.createdDirs.add(current);
    }
    else if (stats.isSymbolicLink()) throw linkInTarget();
    else if (!stats.isDirectory()) throw nameCollision(rel);
  }
}

// Copies one source file through a temporary file in the target folder: the bytes are hashed while they are read and written,
// then the copy is read back and hashed again, objects are decoded completely, and only then renamed into place.
async function copyVerified(entry, destination, env) {
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.tmp`);
  let source;
  let out = null;
  try {
    source = await env.ops.open(entry.abs, 'r');
  } catch (error) {
    throw wrap(error, 'read');
  }
  try {
    out = await env.ops.open(temporary, 'wx', 0o600);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(MIGRATION_LIMITS.chunkBytes);
    let size = 0;
    for (;;) {
      throwIfAborted(env.signal);
      const { bytesRead } = await source.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      const piece = buffer.subarray(0, bytesRead);
      hash.update(piece);
      await writeAll(out, piece);
      size += bytesRead;
      env.bytesDone += bytesRead;
      report(env);
      await pieceDone(env, bytesRead);
    }
    await out.sync();
    await out.close();
    out = null;
    const sha256 = hash.digest('hex');
    if (size !== entry.size || sha256 !== entry.sha256) throw sourceChanged();
    const copied = await hashFile(temporary, env);
    if (copied.size !== size || copied.sha256 !== sha256) {
      throw new StorageError('E_STORAGE_CORRUPT', 'The copy does not match its source.', { detail: { reason: 'copy-mismatch' } });
    }
    const objectId = entry.rawCheckpoint ? null : objectIdOf(entry.rel);
    if (objectId !== null) decodeObject(await env.ops.readFile(temporary), { expectedId: objectId });
    const prior = await lstatOrNull(destination,env.ops);
    if (prior && !ownsCopy(env,entry.rel,prior)) throw nameCollision(entry.rel);
    const prepared = await env.ops.lstat(temporary);
    await renameWithRetry(temporary, destination, { rename: env.ops.rename });
    const copiedStat = await env.ops.lstat(destination);
    if (copiedStat.dev !== prepared.dev || copiedStat.ino !== prepared.ino) throw nameCollision(entry.rel);
    env.written.set(entry.rel,copiedStat);
  } catch (error) {
    throw wrap(error, 'copy');
  } finally {
    if (out) await out.close().catch(() => {});
    await source.close().catch(() => {});
    await env.ops.unlink(temporary).catch(() => {});
  }
}

// A previous run's files, even byte-identical ones, have no in-memory ownership proof.
function ownsCopy(env,rel,stat) {
  const prior = env.written.get(rel);
  return !!prior?.ino && stat.isFile() && stat.nlink === 1 && prior.dev === stat.dev &&
    prior.ino === stat.ino && prior.ctimeMs === stat.ctimeMs && prior.size === stat.size;
}
async function ensureCopied(entry, target, env) {
  const destination = path.join(target, ...entry.rel.split('/'));
  const existing = await lstatOrNull(destination, env.ops);
  if (existing !== null) {
    if (existing.isSymbolicLink()) throw linkInTarget();
    if (!existing.isFile()) throw nameCollision(entry.rel);
    if (existing.size === entry.size && (await hashFile(destination, env)).sha256 === entry.sha256) return 'identical';
    if (!ownsCopy(env,entry.rel,existing)) throw nameCollision(entry.rel);
  }
  await ensureDirectories(target, path.posix.dirname(entry.rel), env);
  await copyVerified(entry, destination, env);
  return 'copied';
}

function manifestOf(entries, checkpointDirs = []) {
  const lines = [...entries.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    .map(entry => `${entry.rel}\t${entry.size}\t${entry.mtimeMs}\t${entry.sha256}\n`);
  for (const relative of checkpointDirs.sort()) lines.push(`${relative}\tcheckpoint-directory\n`);
  return createHash('sha256').update(lines.join('')).digest('hex');
}

async function lockedUnits(area, root, ops) {
  const units = [];
  let names;
  try {
    names = await ops.readdir(root);
  } catch (error) {
    if (error?.code === 'ENOENT') return units;
    throw wrap(error, 'scan');
  }
  for (const name of names.sort()) {
    const dir = path.join(root, name);
    const stats = await lstatOrNull(dir, ops);
    if (stats === null || !stats.isDirectory()) continue;
    if (area === 'projects') {
      if (name === '.draftbound-backups') units.push(...(await lockedUnits('backups', dir, ops)));
      else if (await exists(path.join(dir, 'project.json'), ops)) units.push(dir);
    } else if (area === 'recovery') {
      if (PROJECT_ID_RE.test(name)) {
        for (const session of (await ops.readdir(dir).catch(() => [])).sort()) {
          if (UUID_RE.test(session)) units.push(path.join(dir, session));
        }
      }
    } else if (PROJECT_ID_RE.test(name)) {
      units.push(dir);
    }
  }
  return units;
}

// A live owner of a writer lock or a lease, or a fresh store lock, blocks the area (R-61, B4, E19). Dead owners on this host do not.
async function assertNotBusy(area, root, run) {
  if (root === null) return;
  if (area === 'projects') await assertNoPendingLibraryConversions(root);
  for (const unit of await lockedUnits(area, root, run.ops)) {
    const locks = await listLocks(unit, { hostId: run.hostId, isProcessAlive: run.isProcessAlive, now: run.now, fsOps: run.fsOpsRaw });
    const live = locks.find(lock => lock.ownerState !== 'dead-local');
    if (live) throw busy('locked', { ownerState: live.ownerState, kind: live.kind });
    const store = await lstatOrNull(path.join(unit, 'lock'), run.ops);
    if (store !== null && store.isFile() && run.now() - store.mtimeMs < MIGRATION_LIMITS.lockStaleMs) throw busy('store-locked');
  }
}

// Analysis shared by planChange (move view) and executePlan (preflight). Conflicts use the closed list of §14a.
async function analyze({ area, from, to, run }) {
  const conflicts = [];
  const hints = [];
  const add = (code, rel = '') => {
    if (conflicts.length < MIGRATION_LIMITS.maxConflicts && !conflicts.some(item => item.code === code && item.path === rel)) {
      conflicts.push({ code, path: rel.slice(0, 512) });
    }
  };
  if (from !== null && sameFolder(from, to)) add('same-target');
  else if (from !== null && (isSameOrInside(to, from) || isSameOrInside(from, to))) add('overlap');
  const policy = await checkTargetPolicy(area, to, {
    backups: { path: run.primaryRoot },
    secondary: { enabled: run.secondaryRoot !== null, path: run.secondaryRoot },
  }, { tmpDir: run.tmpDir, installDir: run.installDir, fsOps: run.fsOpsRaw, removableRoots: run.removableRoots });
  if (!policy.ok) add(policyCode(policy.code));
  for (const hint of policy.hints) {
    if (!hints.some(item => item.code === hint.code)) hints.push({ code: hint.code });
  }
  let entries = new Map();
  let dirs = [];
  let files = 0;
  let bytes = 0;
  const env = makeEnv(run, 'scan');
  if (from !== null) {
    const source = await scanArea(area, from, env);
    for (const rel of source.unsafe) add('unsafe-path', rel);
    if (source.notDirectory) add('unsafe-path');
    entries = source.entries;
    dirs = source.dirs;
    for (const entry of entries.values()) bytes += entry.size;
    files = entries.size;
    if (await exists(from, run.ops)) {
      try {
        await run.ops.access(from, fsConstants.R_OK);
      } catch {
        add('permission');
      }
    }
  }
  const writable = await nearestExisting(to, run.ops);
  try {
    await run.ops.access(writable, fsConstants.W_OK);
  } catch {
    add('permission');
  }
  // A refused path (drive root, link, same folder) is never listed: the listing would walk a whole volume or follow a link.
  const target = policy.ok ? await lstatOrNull(to, run.ops) : null;
  if (target !== null && target.isSymbolicLink()) add('unsafe-path');
  else if (target !== null && !target.isDirectory()) add('target-not-empty');
  else if (target !== null) {
    const listed = await listTarget(to, env);
    for (const rel of listed.unsafe) add('unsafe-path', rel);
    for (const rel of listed.files.keys()) {
      if (!entries.has(rel)) {
        add('target-not-empty', rel);
        break;
      }
    }
    for (const entry of entries.values()) {
      const found = listed.files.get(entry.rel);
      if (found === undefined) continue;
      if (found.size !== entry.size || (await hashFile(found.abs, env)).sha256 !== (await hashFile(entry.abs, env)).sha256) add('name-collision', entry.rel);
    }
  }
  if (bytes > 0 && !conflicts.some(item => item.code === 'permission')) {
    const space = await run.checkFreeSpace(writable, bytes);
    if (!space.ok) add('no-space');
  }
  return { conflicts, hints, files, bytes, entries, dirs };
}

function normalizeRunOptions(options, { requireMode }) {
  if (!isPlainObject(options)) throw invalid('options must be an object.');
  if (requireMode && !MIGRATION_MODES.includes(options.mode)) throw invalid('mode must be move or keep.', { reason: 'mode' });
  requireAbsolute(options.journalFile, 'journalFile');
  if (typeof options.switchArea !== 'function') throw invalid('switchArea must be a function.', { reason: 'switch' });
  for (const key of ['pauseArea', 'resumeArea', 'readActivePath', 'onProgress']) {
    if (options[key] !== undefined && options[key] !== null && typeof options[key] !== 'function') throw invalid(`${key} must be a function.`);
  }
  if (options.signal !== undefined && options.signal !== null && (typeof options.signal !== 'object' || typeof options.signal.aborted !== 'boolean')) {
    throw invalid('signal must be an AbortSignal.');
  }
  return {
    journalFile: options.journalFile,
    mode: options.mode ?? null,
    switchArea: options.switchArea,
    pauseArea: options.pauseArea ?? null,
    resumeArea: options.resumeArea ?? null,
    readActivePath: options.readActivePath ?? null,
    onProgress: options.onProgress ?? null,
    signal: options.signal ?? undefined,
    hooks: options.hooks ?? null,
    now: typeof options.now === 'function' ? options.now : Date.now,
    ops: opsOf(options.fsOps),
    fsOpsRaw: options.fsOps ?? {},
    hostId: options.owner?.hostId ?? null,
    isProcessAlive: options.isProcessAlive ?? isProcessAliveDefault,
    primaryRoot: options.primaryRoot ?? null,
    secondaryRoot: options.secondaryRoot ?? null,
    removableRoots: options.removableRoots ?? [],
    tmpDir: options.tmpDir ?? os.tmpdir(),
    installDir: options.installDir ?? null,
    programRoots: options.programRoots,
    checkFreeSpace: options.checkFreeSpace ?? checkFreeSpace,
  };
}

function normalizeContext(context) {
  if (!isPlainObject(context)) throw invalid('context must be an object.');
  return normalizeRunOptions({
    journalFile: context.journalFile ?? path.join(os.tmpdir(), 'draftbound-no-journal.json'),
    switchArea: () => {},
    owner: context.owner,
    isProcessAlive: context.isProcessAlive,
    now: context.now,
    fsOps: context.fsOps,
    primaryRoot: context.primaryRoot,
    secondaryRoot: context.secondaryRoot,
    removableRoots: context.removableRoots,
    tmpDir: context.tmpDir,
    installDir: context.installDir,
    programRoots: context.programRoots,
    checkFreeSpace: context.checkFreeSpace,
    signal: context.signal,
    onProgress: context.onProgress,
  }, { requireMode: false });
}

/**
 * W7-BackupRecovery: plans one change of a storage area (SCHNITTSTELLE §11, §13). Returns
 * { planId, expiresAt (15 min), area, from, to, move: { files, bytes, conflicts: [{ code, path }] }, keep: { note }, hints: [{ code }] }.
 * A live owner of the area (writer lock, lease, store lock) throws E_STORAGE_BUSY, because the closed conflict list has no code for it.
 */
export async function planChange({ area, from = null, to, context = {} } = {}) {
  if (!STORAGE_AREAS.includes(area)) throw invalid('Unknown storage area.', { reason: 'area' });
  const fromPath = from === null || from === undefined ? null : requireAbsolute(from, 'from');
  const toPath = requireAbsolute(to, 'to');
  const run = normalizeContext(context);
  await guardStep({area, from:fromPath, to:toPath}, run);
  await assertNotBusy(area, fromPath, run);
  const analysis = await analyze({ area, from: fromPath, to: toPath, run });
  const journalOpen = isAbsoluteText(context.journalFile) && await exists(context.journalFile, run.ops);
  const conflicts = journalOpen ? [{ code: 'open-migration', path: '' }, ...analysis.conflicts] : analysis.conflicts;
  return {
    planId: randomUUID(),
    expiresAt: iso(run.now() + MIGRATION_LIMITS.planLifetimeMs),
    area,
    from: fromPath,
    to: toPath,
    move: { files: analysis.files, bytes: analysis.bytes, conflicts },
    keep: { note: 'future-only' },
    hints: analysis.hints,
  };
}

function validatePlan(plan) {
  if (!isPlainObject(plan)) throw invalid('The plan must be an object.', { reason: 'plan' });
  if (typeof plan.planId !== 'string' || !UUID_RE.test(plan.planId)) throw invalid('planId must be a UUID.', { reason: 'plan' });
  if (!STORAGE_AREAS.includes(plan.area)) throw invalid('plan.area is unknown.', { reason: 'plan' });
  if (plan.from !== null && !isAbsoluteText(plan.from)) throw invalid('plan.from must be absolute or null.', { reason: 'plan' });
  if (!isAbsoluteText(plan.to)) throw invalid('plan.to must be absolute.', { reason: 'plan' });
  if (typeof plan.expiresAt !== 'string' || Number.isNaN(Date.parse(plan.expiresAt))) throw invalid('plan.expiresAt is invalid.', { reason: 'plan' });
  return plan;
}

// Preflight of a fresh change: the same blocking rules as the plan, checked again right before the journal is written.
async function preflight({ area, from, to, mode, run }) {
  const analysis = await analyze({ area, from, to, run });
  const blocking = analysis.conflicts.filter(item => mode === 'move' || KEEP_BLOCKING_CODES.includes(item.code));
  if (blocking.length > 0) throw new StorageError('E_STORAGE_CONFLICT', 'The target cannot be used for this change.', { detail: { reason: blocking[0].code, count: blocking.length } });
  return analysis;
}

function journalDocument({ source, steps, choiceFingerprint = null, now }) {
  const document = { format: MIGRATION_JOURNAL_FORMAT, formatVersion: 1, migrationId: randomUUID(), createdAt: iso(now), source, steps };
  if (choiceFingerprint !== null) document.choiceFingerprint = choiceFingerprint;
  return document;
}

function validateJournal(value) {
  if (!isPlainObject(value)) throw corrupt('The migration journal is not an object.', { reason: 'journal-invalid' });
  if (value.format !== MIGRATION_JOURNAL_FORMAT) throw corrupt('The migration journal has an unknown format.', { reason: 'journal-format' });
  if (value.formatVersion !== 1) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'The migration journal version is not supported.', { detail: { reason: 'journal-version' } });
  if (typeof value.migrationId !== 'string' || !UUID_RE.test(value.migrationId)) throw corrupt('The migration id is invalid.', { reason: 'journal-invalid' });
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) throw corrupt('The journal time is invalid.', { reason: 'journal-invalid' });
  if (value.source !== 'settings' && value.source !== 'installer') throw corrupt('The journal source is invalid.', { reason: 'journal-invalid' });
  if (value.choiceFingerprint !== undefined && (typeof value.choiceFingerprint !== 'string' || !HEX64_RE.test(value.choiceFingerprint))) {
    throw corrupt('The journal fingerprint is invalid.', { reason: 'journal-invalid' });
  }
  if (!Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > MIGRATION_LIMITS.maxSteps) throw corrupt('The journal steps are invalid.', { reason: 'journal-invalid' });
  for (const step of value.steps) {
    const ok = isPlainObject(step) && STORAGE_AREAS.includes(step.area) && (step.from === null || isAbsoluteText(step.from))
      && isAbsoluteText(step.to) && MIGRATION_MODES.includes(step.mode) && STATES.includes(step.state)
      && (step.setting === null || isAbsoluteText(step.setting))
      && (step.sourceManifestHash === null || (typeof step.sourceManifestHash === 'string' && HEX64_RE.test(step.sourceManifestHash)))
      && (step.detail === null || (isPlainObject(step.detail) && Buffer.byteLength(JSON.stringify(step.detail), 'utf8') <= MIGRATION_LIMITS.maxDetailBytes));
    if (!ok) throw corrupt('A journal step is invalid.', { reason: 'journal-invalid' });
  }
  return value;
}

/** W7-BackupRecovery: reads an open migration journal; a missing file is null, a damaged one is E_STORAGE_CORRUPT. */
export async function readJournal(journalFile, { fsOps = {} } = {}) {
  const ops = opsOf(fsOps);
  let bytes;
  try {
    bytes = await ops.readFile(journalFile);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw wrap(error, 'read-journal');
  }
  if (bytes.length > MIGRATION_LIMITS.journalMaxBytes) throw corrupt('The migration journal is too large.', { reason: 'journal-size' });
  let value;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw corrupt('The migration journal cannot be read.', { reason: 'journal-unreadable' });
  }
  return validateJournal(value);
}

async function writeJournal(file, journal, ops) {
  await writeFileAtomic(file, Buffer.from(JSON.stringify(journal), 'utf8'), { tmpDir: path.dirname(file), fsOps: ops });
}

async function createJournal(file, journal, ops) {
  try {
    await writeFileAtomic(file, Buffer.from(JSON.stringify(journal), 'utf8'), { tmpDir: path.dirname(file), exclusive: true, fsOps: ops });
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') throw conflict('open-migration');
    throw error;
  }
}

async function removeJournal(file, ops) {
  try {
    await ops.unlink(file);
  } catch (error) {
    // A journal whose steps are all final stays and is removed by the next resume (no step runs again).
    if (error?.code !== 'ENOENT') return false;
  }
  return true;
}

// Test hooks run in order and are awaited: a hook may change the source, and a simulated crash stops the run at this point.
async function persistState(journal, index, state, detail, env) {
  await env.hooks?.beforePersist?.(state, index);
  const step = journal.steps[index];
  step.state = state;
  if (detail !== undefined) step.detail = detail;
  await writeJournal(env.journalFile, journal, env.ops);
  await env.hooks?.afterPersist?.(state, index);
}

async function copyPhase(step, env) {
  env.phase = 'copy';
  const scan = await scanArea(step.area, step.from, env, { hash: true });
  if (scan.unsafe.length > 0) throw linkInSource(scan.unsafe[0]);
  await ensureRootDirectory(step.to, env);
  for (const entry of scan.entries.values()) {
    try {
      await ensureCopied(entry, step.to, env);
    } catch (error) {
      if (isSourceChanged(error)) continue;
      throw error;
    }
  }
  return manifestOf(scan.entries);
}

// Reconciliation (DATENVERTRAG §10 "abgleichen"): runs under the pause. The source is scanned again until two scans agree and no
// copy saw a change; every target is then verified against that scan.
async function verifyPhase(step, env) {
  env.phase = 'reconcile';
  let previous = null;
  for (let round = 0; round < MIGRATION_LIMITS.reconcileRounds; round += 1) {
    const scan = await scanArea(step.area, step.from, env, { hash: true });
    if (scan.unsafe.length > 0) throw linkInSource(scan.unsafe[0]);
    let changed = false;
    for (const entry of scan.entries.values()) {
      try {
        await ensureCopied(entry, step.to, env);
      } catch (error) {
        if (isSourceChanged(error)) {
          changed = true;
          continue;
        }
        throw error;
      }
    }
    const checkpointDirs = scan.dirs.filter(rel => conversionCheckpointParts(step.area, rel.split('/')));
    const manifest = manifestOf(scan.entries, checkpointDirs);
    if (!changed && previous === manifest) {
      for (const rel of checkpointDirs) await ensureDirectories(step.to, rel, env);
      // Temporary claims and active leases belong to the old location. The destination needs empty
      // runtime directories before the first restore, including for backup units nested in a library move.
      for (const rel of scan.dirs) {
        const parts = rel.split('/');
        if (step.area === 'projects' && parts.shift() !== '.draftbound-backups') continue;
        if (!['projects', 'backups', 'secondary'].includes(step.area) || parts.length !== 2
          || !PROJECT_ID_RE.test(parts[0]) || parts[1] !== 'objects') continue;
        await ensureDirectories(step.to, rel + '/tmp', env);
        await ensureDirectories(step.to, path.posix.dirname(rel) + '/leases', env);
      }
      return manifest;
    }
    previous = manifest;
  }
  throw new StorageError('E_STORAGE_CONFLICT', 'The source keeps changing; the change was stopped.', { detail: { reason: 'source-changing' } });
}

// Cleanup: only managed source files whose target copy has the same size and SHA-256 are removed; empty folders go
// deepest first, never recursively. Runs after the switch and ignores the cancellation signal, so it always completes.
async function cleanupPhase(step, env) {
  env.phase = 'cleanup';
  const quiet = { ...env, signal: undefined };
  let removed = 0;
  let kept = 0;
  const scan = await scanArea(step.area, step.from, quiet, { hash: false });
  if (scan.unsafe.length || (await listTarget(step.to,quiet)).unsafe.length) throw linkInTarget();
  const unchanged = (before,after) => before.ino && before.ino === after.ino && before.dev === after.dev &&
    before.size === after.size && before.ctimeMs === after.ctimeMs && after.nlink === 1 && after.isFile();
  for (const entry of scan.entries.values()) {
    if (entry.cls !== 'managed') {
      kept += 1;
      continue;
    }
    try {
      const destination = path.join(step.to, ...entry.rel.split('/'));
      const copy = await lstatOrNull(destination, quiet.ops);
      if (copy === null || !copy.isFile() || copy.size !== entry.size) {
        kept += 1;
        continue;
      }
      const original = await quiet.ops.lstat(entry.abs);
      if (!original.isFile() || original.nlink !== 1 || copy.nlink !== 1 ||
          (original.dev === copy.dev && original.ino === copy.ino)) throw linkInTarget();
      const source = await hashFile(entry.abs, quiet);
      if (source.sha256 !== (await hashFile(destination, quiet)).sha256) {
        kept += 1;
        continue;
      }
      await assertProgramBoundary(path.dirname(entry.abs),[path.dirname(destination)],quiet.ops);
      if (!unchanged(original,await quiet.ops.lstat(entry.abs)) ||
          !unchanged(copy,await quiet.ops.lstat(destination))) throw linkInTarget();
      await quiet.ops.unlink(entry.abs);
      removed += 1;
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_UNSAFE_PATH') throw error;
      kept += 1;
    }
  }
  const folders = [...scan.dirs].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const rel of folders) {
    try {
      await quiet.ops.rmdir(path.join(step.from, ...rel.split('/')));
    } catch {
      // not empty or not removable: the folder stays
    }
  }
  return { removed, kept };
}

// Rollback before the switch: removes only target copies that are identical to their source, then empty folders this run created.
async function rollbackCopies(step, env) {
  await guardStep(step, env);
  if (step.from === null || step.mode !== 'move' || !env.written.size || await activeIs(step, env)) return;
  const quiet = { ...env, signal: undefined, phase: 'rollback' };
  try {
    const scan = await scanArea(step.area, step.from, quiet, { hash: false });
    for (const entry of scan.entries.values()) {
      const destination = path.join(step.to, ...entry.rel.split('/'));
      const copy = await lstatOrNull(destination, quiet.ops);
      if (!copy || !ownsCopy(env,entry.rel,copy) || copy.size !== entry.size) continue;
      await assertProgramBoundary(path.dirname(entry.abs),[path.dirname(destination)],quiet.ops);
      if ((await hashFile(entry.abs, quiet)).sha256 === (await hashFile(destination, quiet)).sha256 &&
          ownsCopy(env,entry.rel,await quiet.ops.lstat(destination))) await quiet.ops.unlink(destination).catch(() => {});
    }
    for (const folder of [...env.createdDirs].sort((a, b) => b.length - a.length)) {
      if (isSameOrInside(folder, step.to) && !samePath(folder, step.to)) await quiet.ops.rmdir(folder).catch(() => {});
    }
  } catch {
    // Best effort: the source is untouched and the old location stays active.
  }
}

async function prepareTarget(step, env) {
  env.phase = 'prepare';
  try {
    await env.ops.mkdir(step.to, { recursive: true });
  } catch (error) {
    throw wrap(error, 'target');
  }
  const probe = path.join(step.to, `.${randomUUID()}.probe.tmp`);
  let handle = null;
  try {
    handle = await env.ops.open(probe, 'wx', 0o600);
    await handle.write(Buffer.from('ok'), 0, 2, null);
    await handle.sync();
  } catch (error) {
    throw wrap(error, 'target');
  } finally {
    if (handle) await handle.close().catch(() => {});
    await env.ops.unlink(probe).catch(() => {});
  }
}

async function activeIs(step, env) {
  if (env.readActivePath === null) return false;
  const active = await env.readActivePath(step.area);
  if (step.area === 'secondary' && step.setting === null) return active === null;
  return typeof active === 'string' && samePath(active, step.to);
}

async function switchStep(step, env) {
  env.phase = 'switch';
  if (await activeIs(step, env)) return;
  try {
    await env.switchArea(step.area, step.to, { setting: step.setting });
  } catch (error) {
    if (error?.simulatedCrash) throw error;
    if (await activeIs(step, env)) return;
    throw error;
  }
}

function failureDetail(error, env, step) {
  const detail = { step: env.phase, area: step.area, keptOld: true };
  if (error?.code) detail.code = String(error.code).slice(0, 40);
  if (typeof error?.detail?.reason === 'string') detail.reason = error.detail.reason.slice(0, 40);
  return detail;
}

async function runStep(journal, index, env) {
  const step = journal.steps[index];
  // Each step has its own rules for replacing target files and its own created folders (rollback removes only those).
  env.phase = 'start';
  env.written = new Map();
  env.createdDirs = new Set();
  let paused = false;
  let crashing = false;
  const pause = async () => {
    if (!paused) {
      await env.pauseArea?.(step.area);
      paused = true;
      await guardStep(step, env);
    }
  };
  let copiedBeforeFailure = false;
  try {
    for (;;) {
      if (step.state === 'cleaned') return 'cleaned';
      await guardStep(step, env);
      if (step.state === 'planned') {
        if (step.area === 'secondary' && step.setting === null) {
          // An installer disable choice changes only the enabled flag; it has no target preparation or file move.
          await pause();
          await persistState(journal, index, 'verified', null, env);
        } else if (step.mode === 'keep' || step.from === null) {
          await pause();
          await prepareTarget(step, env);
          await persistState(journal, index, 'verified', null, env);
        } else {
          copiedBeforeFailure = true;
          step.sourceManifestHash = await copyPhase(step, env);
          await persistState(journal, index, 'copied', null, env);
        }
        continue;
      }
      if (step.state === 'copied') {
        await pause();
        step.sourceManifestHash = await verifyPhase(step, env);
        await persistState(journal, index, 'verified', null, env);
        continue;
      }
      if (step.state === 'verified') {
        await pause();
        if (step.area === 'projects' && step.from !== null && !await activeIs(step, env)) await assertNoPendingLibraryConversions(step.from);
        await switchStep(step, env);
        await persistState(journal, index, 'switched', null, env);
        continue;
      }
      if (step.state === 'switched') {
        if (step.mode === 'move' && step.from !== null) {
          await pause();
          await cleanupPhase(step, env);
        }
        await persistState(journal, index, 'cleaned', null, env);
        continue;
      }
      return step.state;
    }
  } catch (error) {
    if (error?.simulatedCrash) {
      crashing = true;
      throw error;
    }
    // Never roll back through a redirected destination or consume its journal.
    await guardStep(step, env);
    if (step.state === 'switched' || await activeIs(step,env)) throw error;
    const failure = wrap(error, env.phase);
    const cancelled = failure.code === 'E_STORAGE_CANCELLED';
    const state = cancelled ? 'cancelled' : 'failed';
    const detail = failureDetail(failure, env, step);
    // The state before the failure decides the rollback; persistState overwrites it with the failed state.
    const failedIn = step.state;
    await persistState(journal, index, state, detail, env);
    if (copiedBeforeFailure || failedIn === 'copied' || failedIn === 'verified') await rollbackCopies(step, env);
    return state;
  } finally {
    if (paused && !crashing) await env.resumeArea?.(step.area);
  }
}

function stepSummary(step) {
  return { area: step.area, mode: step.mode, state: step.state };
}

// Runs the steps in order. The first failed or cancelled step ends the run; later steps stay planned and are dropped with the journal.
async function runJournal(journal, env) {
  for (const step of journal.steps) await guardStep(step, env);
  for (let index = 0; index < journal.steps.length; index += 1) {
    const step = journal.steps[index];
    if (step.state === 'cleaned') continue;
    if (step.state === 'failed' || step.state === 'cancelled') {
      // There is no proof of ownership across a restart. Preserve any destination copies.
      return { state: step.state, steps: journal.steps.map(stepSummary), detail: step.detail ?? { step: 'unknown', area: step.area, keptOld: true } };
    }
    const outcome = await runStep(journal, index, env);
    if (outcome !== 'cleaned') {
      return { state: outcome, steps: journal.steps.map(stepSummary), detail: journal.steps[index].detail ?? { step: 'unknown', area: step.area, keptOld: true } };
    }
  }
  return { state: 'completed', steps: journal.steps.map(stepSummary) };
}

function envFor(run, journal) {
  const env = makeEnv(run, 'start');
  env.journalFile = run.journalFile;
  env.programRoots = run.programRoots ?? run.installDir;
  env.hooks = run.hooks;
  env.pauseArea = run.pauseArea;
  env.resumeArea = run.resumeArea;
  env.switchArea = run.switchArea;
  env.readActivePath = run.readActivePath;
  env.ops = run.ops;
  return { ...env, journal };
}

/**
 * W7-BackupRecovery: executes a planned change (SCHNITTSTELLE §13, §14a; DATENVERTRAG §10). mode 'move' (Mitverschieben) copies,
 * verifies, reconciles under the pause, switches and cleans up; mode 'keep' (Nur zukünftig) verifies the target and switches.
 * Preflight conflicts throw E_STORAGE_CONFLICT before anything is written; an expired plan throws E_STORAGE_CONFLICT (plan-expired).
 * Returns { state: 'completed'|'failed'|'cancelled', steps: [{ area, mode, state }], detail? }; detail is { step, area, keptOld: true }.
 */
export async function executePlan(plan, options = {}) {
  const run = normalizeRunOptions(options, { requireMode: true });
  const planObject = validatePlan(plan);
  if (Date.parse(planObject.expiresAt) <= run.now()) throw conflict('plan-expired');
  if (await exists(run.journalFile, run.ops)) throw conflict('open-migration');
  const mode = planObject.from === null ? 'keep' : run.mode;
  await guardStep(planObject, run);
  await assertNotBusy(planObject.area, planObject.from, run);
  await preflight({ area: planObject.area, from: planObject.from, to: planObject.to, mode, run });
  const journal = journalDocument({
    source: 'settings', now: run.now(),
    steps: [{ area: planObject.area, from: planObject.from, to: planObject.to, mode, state: 'planned', setting: planObject.to, sourceManifestHash: null, detail: null }],
  });
  await createJournal(run.journalFile, journal, run.ops);
  const outcome = await runJournal(journal, envFor(run, journal));
  await removeJournal(run.journalFile, run.ops);
  return outcome;
}

/**
 * W7-BackupRecovery: continues an open migration journal after a restart (DATENVERTRAG §10, R-53). Null when no journal is open.
 * Each step continues from its recorded state; a switch that already reached the preferences is recognised and not repeated.
 */
export async function resumePending(journalFile, options = {}) {
  const run = normalizeRunOptions({ ...options, journalFile }, { requireMode: false });
  const journal = await readJournal(journalFile, { fsOps: run.fsOpsRaw });
  if (journal === null) return null;
  const outcome = await runJournal(journal, envFor(run, journal));
  await removeJournal(journalFile, run.ops);
  return outcome;
}

/**
 * W7-BackupRecovery: the switch of a storage area into preferences.json (atomic merge), used by the storage worker. The display
 * mirror is refreshed afterwards; its failure never reverts the switch (DATENVERTRAG §9.3).
 */
export function preferenceSwitchArea(preferencesFile, { resolveOptions = {}, fsOps = {} } = {}) {
  requireAbsolute(preferencesFile, 'preferencesFile');
  const configDir = path.dirname(preferencesFile);
  return async function switchArea(area, to, { setting, fsOps: operationFsOps = fsOps } = {}) {
    if (!STORAGE_AREAS.includes(area)) throw invalid('Unknown storage area.', { reason: 'area' });
    const value = area === 'projects' ? to : (setting === undefined ? to : setting);
    const merged = await updatePreferencesAtomic(preferencesFile, async current => {
      const proposed = SWITCH_PATCH[area](value);
      if ((resolveOptions.programRoots || resolveOptions.installDir) && (area !== 'secondary' || value !== null)) {
        const effective = resolveStorageSettings({ ...current, ...proposed,
          storage: { ...current.storage, ...proposed.storage } }, { ...resolveOptions, configDir });
        await assertProgramBoundary(resolveOptions.programRoots ?? resolveOptions.installDir,
          [effective[area].path, effective.backups.path], operationFsOps);
        if (!samePath(effective[area].path, to)) throw new StorageError('E_STORAGE_UNSAFE_PATH',
          'The default destination changed during migration.');
      }
      if (area === 'secondary' && value === null) {
        const root = isPlainObject(current.storage) && isPlainObject(current.storage.secondary)
          ? current.storage.secondary.root ?? null
          : null;
        return { storage: { secondary: { enabled: false, root } } };
      }
      return proposed;
    }, { fsOps: operationFsOps });
    try {
      await writeInstallerDisplayMirror(configDir, resolveStorageSettings(merged, { ...resolveOptions, configDir }), { fsOps: operationFsOps });
    } catch {
      // Display only (DATENVERTRAG §9.3): a failed mirror is not a reason to revert the switch.
    }
  };
}

/** W7-BackupRecovery: the active path of an area as the preferences name it now (used to recognise a switch already made). */
export function preferenceActivePath(preferencesFile, { resolveOptions = {} } = {}) {
  requireAbsolute(preferencesFile, 'preferencesFile');
  const configDir = path.dirname(preferencesFile);
  return async function activePath(area) {
    const preferences = await readPreferencesFile(preferencesFile);
    const settings = resolveStorageSettings(preferences, { ...resolveOptions, configDir });
    if (area === 'secondary') return settings.secondary.enabled ? settings.secondary.path : null;
    return settings[area].path;
  };
}

/** W7-BackupRecovery: the journal document for an installer handover (DATENVERTRAG §10); used by the consumer and by tests. */
export function newInstallerJournal({ steps, choiceFingerprint, now = new Date() }) {
  if (!Array.isArray(steps) || steps.length === 0) throw invalid('steps are required.', { reason: 'steps' });
  return journalDocument({ source: 'installer', steps, choiceFingerprint, now: now.getTime() });
}
