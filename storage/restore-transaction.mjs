// W7-BackupRecovery: restore as a durable transaction (D22; DATENVERTRAG §3.3; SCHNITTSTELLEN §8, §9).
// stageRestore rebuilds one state completely in <stagingParent>/.draftbound-restore-<restoreId>/project/ and touches nothing
// of the target. runRestoreTransaction then runs the steps of §3.3 recorded in restore.json: copy (as a new project) or replace
// (after the confirmed switch, under the project writer lock). Every journal change is written atomically (tmp, sync, rename).
// resumeRestoreTransactions completes or discards unfinished journals after a crash. This module removes only its own staging
// folders and, after the checks of step `cleaned`, the replaced folder `<Ziel>.restore-old-<restoreId>`; it never removes an
// archive or a backup state.
import fs from 'node:fs/promises';
import { checkedProjectText, readProjectFile } from './project-file.mjs';
import { isManagedModuleTree, prepareProjectStorage } from './project-modules.mjs';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, throwIfProjectCapacityError } from './project-capacity.mjs';
import { SINGLE_FILE_PROJECT_BYTES, serializeProjectPayload } from '../public/project-format.mjs';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry } from './storage-error.mjs';
import { ObjectStore, groupLeases } from './object-store.mjs';
import { SnapshotStore } from './snapshot-store.mjs';
import { validateManifest, assembleProject, checkProjectAssemblySize } from './state-manifest.mjs';
import { normalizeProjectTitle, projectFolderPrefix, validateProject } from '../project.mjs';
import { CREATIVE_CORKBOARD_SCHEMA, readBoardCollection, remapBoardSeries } from '../public/corkboard-creative-model.mjs';
import { SeriesLibrary, validateSeriesBible } from '../series.mjs';
import { acquireWriterLock, isOwnerRecord, isProcessAliveDefault, WRITER_LOCK_FILE } from './ownership.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { verifyConversionCheckpoint } from './conversion-checkpoint.mjs';
import { upgradeStagedProject } from './conversion-upgrade.mjs';

const MiB = 1024 * 1024;
export const RESTORE_JOURNAL_FILE = 'restore.json';
export const RESTORE_STAGING_PREFIX = '.draftbound-restore-';
const JOURNAL_FORMAT = 'draftbound-restore';
const JOURNAL_FORMAT_VERSION = 1;
const STAGED_DIR = 'project';
const MANIFEST_COPY = 'state-manifest.json';
const BIBLE_COPY = 'series-bible.json';
const COPY_STEPS = Object.freeze(['staged', 'verified', 'converted', 'committed', 'cleaned']);
const REPLACE_STEPS = Object.freeze(['safety', 'staged', 'verified', 'converted', 'locked', 'snapshots-merged', 'user-files', 'swapped', 'committed', 'cleaned']);
const ALL_STEPS = Object.freeze([...new Set([...REPLACE_STEPS, ...COPY_STEPS])]);
export const RESTORE_STEPS = Object.freeze({ copy: COPY_STEPS, replace: REPLACE_STEPS });
const POST_COMMIT_STEPS = new Set(['committed', 'cleaned']);
const PRESERVED_PREFIX = 'snapshots-preserved-';
const OLD_INFIX = '.restore-old-';
const CONFLICT_SUFFIX = '.vor-wiederherstellung';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const LEASE_OBJECT_BATCH = 10_000;
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
// W7-BackupRecovery (Opus, after acceptance A6R): old JSON backups (backups/) and migration safety copies (project.pre-migration-*.json)
// are carried over like user files; the cleanup would otherwise delete them with the replaced folder (D13: never deleted automatically).
const EXCLUDED_TOP_LEVEL = new Set(['project.json', 'project.previous.json', 'project.modules', 'snapshots', WRITER_LOCK_FILE]);
const PRESERVE_SKIP = new Set(['tmp', 'leases', 'lock']);

// W7-BackupRecovery: writer locks and read contracts held by this thread, keyed by restoreId (released at commit or on failure).
const heldLocks = new Map();
const stateLeases = new Map();

const iso = ms => new Date(ms).toISOString();
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail = {}) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const conflictError = (message, detail = {}) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const notFound = (message, detail = {}) => new StorageError('E_STORAGE_NOT_FOUND', message, { detail });
const unsafe = reason => new StorageError('E_STORAGE_UNSAFE_PATH', 'A folder of the restore holds a link or an unsupported entry.', { detail: { reason } });

function checkSignal(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The restore was cancelled.');
}

function requireAbsolute(value, name) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw invalid(`${name} must be an absolute path.`);
}

function requireOwner(owner) {
  if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
}

async function lstatOrNull(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw toStorageError(error, 'lstat');
  }
}

async function exists(file) {
  return (await lstatOrNull(file)) !== null;
}

/** W7-BackupRecovery: streamed size and SHA-256 of a regular file (the caller checks for links first). */
async function fileDigest(file, signal) {
  const hash = createHash('sha256');
  let size = 0;
  let handle;
  try {
    handle = await fs.open(file, 'r');
  } catch (error) {
    throw toStorageError(error, 'open');
  }
  try {
    const buffer = Buffer.allocUnsafe(MiB);
    for (;;) {
      checkSignal(signal);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      size += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { size, sha256: hash.digest('hex') };
}

async function sameContent(a, b, signal) {
  const left = await fileDigest(a, signal);
  const right = await fileDigest(b, signal);
  return left.size === right.size && left.sha256 === right.sha256;
}

async function syncFile(file) {
  const handle = await fs.open(file, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * W7-BackupRecovery: walks a folder tree without following links. `keep(relativePath, name, depth)` decides which entries
 * count; a link or a special entry aborts with E_STORAGE_UNSAFE_PATH. Returns { rel, kind: 'dir'|'file' } in sorted order.
 */
async function walkTree(root, keep, relDir = '', depth = 0, out = []) {
  const dir = relDir === '' ? root : path.join(root, ...relDir.split('/'));
  let names;
  try {
    names = (await fs.readdir(dir)).sort();
  } catch (error) {
    throw toStorageError(error, 'read-folder');
  }
  for (const name of names) {
    const rel = relDir === '' ? name : `${relDir}/${name}`;
    if (!keep(rel, name, depth)) continue;
    const stat = await fs.lstat(path.join(root, ...rel.split('/'))).catch(error => {
      throw toStorageError(error, 'lstat');
    });
    if (stat.isSymbolicLink()) throw unsafe('link');
    if (stat.isDirectory()) {
      out.push({ rel, kind: 'dir' });
      await walkTree(root, keep, rel, depth + 1, out);
    } else if (stat.isFile()) {
      out.push({ rel, kind: 'file' });
    } else {
      throw unsafe('special-entry');
    }
  }
  return out;
}

/** W7-BackupRecovery: user files of a project folder (DATENVERTRAG §3.3, step user-files). Managed names are never copied. */
function keepUserEntry(rel, name, depth) {
  if (name.endsWith('.tmp')) return false;
  if (depth === 0) {
    if (EXCLUDED_TOP_LEVEL.has(name)) return false;
  }
  return true;
}

// Only an exclusively managed tree can be skipped. On a collision the caller
// must preserve the old directory, even if the extra file arrived after swap.
async function userEntries(directory, signal) {
  const modules = await lstatOrNull(path.join(directory, 'project.modules'));
  if (modules && (!modules.isDirectory() || modules.isSymbolicLink() || !await isManagedModuleTree(directory, { signal })))
    throw conflictError('The module directory contains unrecognized files.', { reason: 'module-directory-conflict' });
  // A preserved recovery root may legitimately reference parts absent from
  // the current book, including when its old index is itself unreadable.
  const preserveParts = modules && (await fs.readdir(directory)).some(name => /^project\.recovery-source-[a-f0-9]{64}\.json$/i.test(name));
  return walkTree(directory, (rel, name, depth) =>
    (preserveParts && depth === 0 && name === 'project.modules') || keepUserEntry(rel, name, depth));
}

function keepPreservedSnapshotEntry(_rel, name, depth) {
  return !(depth === 0 && PRESERVE_SKIP.has(name));
}

/** W7-BackupRecovery: copies one file through a temporary name in its target folder, checks the copy, then renames it into place. */
async function copyVerified(src, dst, signal) {
  await fs.mkdir(path.dirname(dst), { recursive: true });
  const tmp = path.join(path.dirname(dst), `${randomUUID()}.tmp`);
  try {
    await fs.copyFile(src, tmp, fsConstants.COPYFILE_EXCL);
    await syncFile(tmp);
    const left = await fileDigest(src, signal);
    const right = await fileDigest(tmp, signal);
    if (left.size !== right.size || left.sha256 !== right.sha256) throw corrupt('A copied file differs from its source.');
    await renameWithRetry(tmp, dst);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

/** W7-BackupRecovery: copies the entries that `keep` accepts from one folder tree into another (all checks as copyVerified). */
async function copyTree(srcRoot, dstRoot, keep, signal) {
  const entries = await walkTree(srcRoot, keep);
  await fs.mkdir(dstRoot, { recursive: true });
  for (const entry of entries) {
    if (entry.kind === 'dir') await fs.mkdir(path.join(dstRoot, ...entry.rel.split('/')), { recursive: true });
  }
  for (const entry of entries) {
    if (entry.kind === 'file') {
      await copyVerified(path.join(srcRoot, ...entry.rel.split('/')), path.join(dstRoot, ...entry.rel.split('/')), signal);
    }
  }
}

async function writeJournal(journalFile, journal) {
  await writeFileAtomic(journalFile, Buffer.from(`${JSON.stringify(journal, null, 2)}\n`, 'utf8'), { tmpDir: path.dirname(journalFile) });
}

function validateJournal(raw) {
  if (!isPlainObject(raw) || raw.format !== JOURNAL_FORMAT) throw corrupt('The file is not a restore journal.');
  if (raw.formatVersion !== JOURNAL_FORMAT_VERSION) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unsupported restore journal version.');
  if (typeof raw.restoreId !== 'string' || !UUID_RE.test(raw.restoreId)) throw corrupt('The restore journal holds no valid restore id.');
  if (raw.mode !== null && raw.mode !== 'copy' && raw.mode !== 'replace') throw corrupt('The restore journal holds an unknown mode.');
  if (!isPlainObject(raw.source) || !['backup', 'archive'].includes(raw.source.location)
    || typeof raw.source.stateId !== 'string' || typeof raw.source.projectId !== 'string') throw corrupt('The restore journal source is invalid.');
  if (raw.source.manifestIdentity !== undefined && !SHA256_RE.test(raw.source.manifestIdentity)) throw corrupt('The restore source identity is invalid.');
  if (raw.target !== null && !(isPlainObject(raw.target) && typeof raw.target.projectId === 'string'
    && typeof raw.target.directory === 'string' && path.isAbsolute(raw.target.directory))) throw corrupt('The restore journal target is invalid.');
  if (!Array.isArray(raw.steps) || raw.steps.some(item => !isPlainObject(item) || !ALL_STEPS.includes(item.step)
    || !['pending', 'done', 'failed'].includes(item.state) || typeof item.at !== 'string')) throw corrupt('The restore journal steps are invalid.');
  if (raw.safetyBackupId !== undefined && (typeof raw.safetyBackupId !== 'string' || !UUID_RE.test(raw.safetyBackupId))) {
    throw corrupt('The safety backup id is invalid.');
  }
  if (raw.copyTitle !== undefined) {
    let title;
    try { title = normalizeProjectTitle(raw.copyTitle); }
    catch { throw corrupt('The copied project title is invalid.'); }
    if (title !== raw.copyTitle || raw.mode !== 'copy' || raw.source.location !== 'archive') {
      throw corrupt('The copied project title is invalid.');
    }
  }
  if (raw.seriesFromBackup !== undefined && typeof raw.seriesFromBackup !== 'boolean') throw corrupt('The series decision is invalid.');
  if (raw.createdSeriesId !== undefined && (typeof raw.createdSeriesId !== 'string' || raw.createdSeriesId.length === 0 || raw.createdSeriesId.length > 200)) {
    throw corrupt('The created series id is invalid.');
  }
  if (raw.lockedProjectSha256 !== undefined && !SHA256_RE.test(raw.lockedProjectSha256)) throw corrupt('The locked project identity is invalid.');
  for (const key of ['safetyProjectSha256', 'stagedProjectSha256', 'convertedProjectSha256', 'pendingProjectSha256']) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'string' || !SHA256_RE.test(raw[key])))
      throw corrupt('The restore project identity is invalid.');
  }
  if (raw.copyProjectSha256 !== undefined && !SHA256_RE.test(raw.copyProjectSha256)) throw corrupt('The copied project identity is invalid.');
  if (raw.convertedBaselineSha256 !== undefined && !SHA256_RE.test(raw.convertedBaselineSha256)) throw corrupt('The converted source identity is invalid.');
  if (raw.conversion !== undefined) validateRestoreConversion(raw.conversion);
  if (raw.convertedDirectory !== undefined && raw.convertedDirectory !== 'project-converted') throw corrupt('The converted restore folder is invalid.');
  return raw;
}

function validateRestoreConversion(value) {
  if (!isPlainObject(value) || typeof value.backupRoot !== 'string' || !path.isAbsolute(value.backupRoot) ||
      !SHA256_RE.test(value.checkpointId ?? '') || !SHA256_RE.test(value.checkpointIdentity ?? '') ||
      !SHA256_RE.test(value.sourceIdentity ?? '') || !Number.isSafeInteger(value.sourceSchema) || value.sourceSchema < 1 ||
      value.sourceSchema >= CURRENT_PROJECT_SCHEMA_VERSION || value.targetSchema !== CURRENT_PROJECT_SCHEMA_VERSION) {
    throw corrupt('The confirmed restore conversion is invalid.');
  }
  return value;
}

async function readJournal(journalFile) {
  let text;
  try {
    text = await fs.readFile(journalFile, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw notFound('The restore journal is missing.');
    throw toStorageError(error, 'read-journal');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The restore journal is not valid JSON.');
  }
  return validateJournal(raw);
}

function stepState(journal, name) {
  return journal.steps.find(item => item.step === name)?.state ?? null;
}

/** W7-BackupRecovery: records one step state and writes the journal before the caller continues. */
async function setStep(ctx, name, state) {
  const at = iso(ctx.now());
  const entry = ctx.journal.steps.find(item => item.step === name);
  if (entry) {
    entry.state = state;
    entry.at = at;
  } else {
    ctx.journal.steps.push({ step: name, state, at });
  }
  await writeJournal(ctx.journalFile, ctx.journal);
}

function physicalSha256(source) {
  return source.compacted ? source.identity : createHash('sha256').update(source.physicalText).digest('hex');
}

/** W7-BackupRecovery: reads and validates <projectDirectory>/project.json (envelope and project). */
async function readStoredEnvelope(projectDirectory, { expectedSha256, signal } = {}) {
  const file = path.join(projectDirectory, 'project.json');
  const stat = await lstatOrNull(file);
  if (stat === null) throw corrupt('The project file is missing.');
  if (!stat.isFile() || stat.isSymbolicLink()) throw corrupt('The project file is not a regular file.');
  const source = await readProjectFile(file, stat, { signal, allowExistingOversize: true });
  const sha256 = physicalSha256(source);
  if (expectedSha256 !== undefined && sha256 !== expectedSha256) throw corrupt('The project root differs from its restore journal.');
  let raw;
  try {
    raw = JSON.parse(source.text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The project file is not valid JSON.');
  }
  if (!isPlainObject(raw) || !Number.isSafeInteger(raw.version) || raw.version < 0 || !isPlainObject(raw.project)) {
    throw corrupt('The project envelope is invalid.');
  }
  let project;
  try {
    project = validateProject(raw.project);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The project does not validate.');
  }
  return { envelope: { version: raw.version, project }, modular: source.modular,
    logicalBytes: source.logicalBytes, sha256 };
}

async function readEnvelope(directory, options) {
  return (await readStoredEnvelope(directory, options)).envelope;
}

async function checkPredecessor(directory, ctx) {
  const expected = ctx.journal.safetyProjectSha256;
  if (!expected) throw conflictError('A verified safety backup is required before replacing the project.');
  const source = await readProjectFile(path.join(directory, 'project.json'), undefined, {
    signal: ctx.signal, allowExistingOversize: true,
  });
  if (physicalSha256(source) !== expected)
    throw conflictError('The target project changed during restore.', { reason: 'disk-changed' });
}

async function writeEnvelope(file, envelope, { modular, replacement, signal, transaction } = {}) {
  const directory = path.dirname(file);
  const text = checkedProjectText(serializeProjectPayload(envelope));
  const size = Buffer.byteLength(text);
  if (replacement && !replacement.modular && size > SINGLE_FILE_PROJECT_BYTES && size >= replacement.logicalBytes)
    throw conflictError('Convert the target project to modular storage or restore as a copy.', { reason: 'modular-conversion-required' });
  // Keep the original domain schema available for the confirmed conversion.
  const useModules = modular ?? (envelope.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION && size > SINGLE_FILE_PROJECT_BYTES);
  const full = transaction?.enforceFullProject && envelope.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION;
  const prepared = await prepareProjectStorage(directory, text, { modular: full || useModules, formatVersion: full ? 2 : 1, signal });
  const digest = createHash('sha256').update(prepared.physicalText).digest('hex');
  if (transaction) {
    // The journal and staged root cannot be renamed atomically together. Record
    // the only other valid identity before switching the staged root.
    transaction.journal.pendingProjectSha256 = digest;
    await writeJournal(transaction.journalFile, transaction.journal);
  }
  await writeFileAtomic(file, Buffer.from(prepared.physicalText), { tmpDir: directory });
  if (transaction) {
    await transaction.hooks.afterStep?.('staged-root-written', { restoreDir: transaction.restoreDir, mode: transaction.mode });
    delete transaction.journal.pendingProjectSha256;
  }
  return digest;
}

async function reconcileStagedWrite(ctx) {
  const { journal } = ctx;
  if (journal.pendingProjectSha256 === undefined) return;
  const directory = journal.convertedDirectory ? path.join(ctx.restoreDir, journal.convertedDirectory) : ctx.stagingProject;
  const key = ctx.mode === 'copy' ? 'copyProjectSha256' : 'lockedProjectSha256';
  const prior = journal[key] ?? journal.convertedProjectSha256 ?? journal.stagedProjectSha256;
  const current = await readStoredEnvelope(directory, { signal: ctx.signal });
  if (current.sha256 === journal.pendingProjectSha256) journal[key] = current.sha256;
  else if (current.sha256 !== prior) throw corrupt('The staged project matches neither recorded restore state.');
  delete journal.pendingProjectSha256;
  await writeJournal(ctx.journalFile, journal);
}

/** W7-BackupRecovery: the writer lock of the target, taken once per restore and kept in this thread until commit. */
async function writerHandle(ctx) {
  let handle = heldLocks.get(ctx.restoreId);
  if (!handle) {
    handle = await acquireWriterLock(ctx.target.directory, ctx.owner, { isProcessAlive: ctx.isProcessAlive, now: ctx.now });
    heldLocks.set(ctx.restoreId, handle);
  }
  await handle.assertOwned();
  return handle;
}

async function releaseWriterHandle(restoreId) {
  const handle = heldLocks.get(restoreId);
  if (!handle) return;
  heldLocks.delete(restoreId);
  await handle.release();
}

async function releaseStateLease(restoreId) {
  const entry = stateLeases.get(restoreId);
  if (!entry) return;
  stateLeases.delete(restoreId);
  await entry.handle.release().catch(() => {});
}

/** W7-BackupRecovery: releases the read contract that stageRestore returned as leaseId (after the restore commit). */
export async function releaseRestoreLease(leaseId) {
  for (const [restoreId, entry] of stateLeases) {
    if (entry.leaseId === leaseId) {
      await releaseStateLease(restoreId);
      return { released: true };
    }
  }
  return { released: false };
}

/** W7-BackupRecovery: the state file of one stateId in <unit>/states or <unit>/states/incomplete (DATENVERTRAG §5.1). */
export async function findState(unit, stateId) {
  for (const dir of [path.join(unit, 'states'), path.join(unit, 'states', 'incomplete')]) {
    let names;
    try {
      names = (await fs.readdir(dir)).filter(name => name.endsWith('.state.json')).sort();
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw toStorageError(error, 'read-states');
    }
    for (const name of names) {
      const file = path.join(dir, name);
      const stat = await lstatOrNull(file);
      if (stat === null || !stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * MiB) continue;
      let raw;
      try {
        raw = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        throwIfProjectCapacityError(error);
        continue;
      }
      if (isPlainObject(raw) && raw.stateId === stateId) return validateManifest(raw);
    }
  }
  throw notFound('The state was not found in this backup location.');
}

function chunkIdsOf(manifest) {
  const ids = new Set();
  for (const part of manifest.parts) {
    for (const id of part.chunks) ids.add(id);
  }
  return [...ids];
}

/** W7-BackupRecovery: read contract on the state for the whole restore (DATENVERTRAG §5.6), in batches of 10 000 object ids. */
async function acquireStateLease(store, unit, manifest, owner) {
  const ids = chunkIdsOf(manifest);
  return store.withLock(async () => {
    // The first findState() happened before staging began. Re-read and compare under the same lock
    // used by rotation and GC, then publish every batch before that lock can be released.
    const fresh = await findState(unit, manifest.stateId);
    if (!isDeepStrictEqual(fresh, manifest)) {
      throw conflictError('The backup state changed before its read contract was acquired.', { reason: 'state-changed' });
    }
    const handles = [];
    try {
      handles.push(await store.acquireLease({ states: [manifest.stateId], objects: ids.slice(0, LEASE_OBJECT_BATCH), owner }));
      for (let start = LEASE_OBJECT_BATCH; start < ids.length; start += LEASE_OBJECT_BATCH) {
        handles.push(await store.acquireLease({ states: [], objects: ids.slice(start, start + LEASE_OBJECT_BATCH), owner }));
      }
      return handles.length === 1 ? handles[0] : groupLeases(handles);
    } catch (error) {
      for (const handle of handles) await handle.release().catch(() => {});
      throw error;
    }
  });
}

function partsByPath(manifest) {
  return new Map(manifest.parts.map(part => [part.path, part]));
}

function requirePart(parts, rel) {
  const part = parts.get(rel);
  if (!part) throw corrupt('A required part of the state is missing.', { path: rel });
  return part;
}

/** W7-BackupRecovery: all bytes of a part; readBlob verifies every chunk and the total size and hash at the end. */
async function readPartBytes(store, part, signal) {
  const pieces = [];
  for await (const chunk of store.readBlob(part, { signal, kind: part.kind })) pieces.push(chunk);
  return Buffer.concat(pieces, part.size);
}

/** W7-BackupRecovery: one attachment written byte-exact from its verified chunks; a partial file is removed on failure. */
async function writeBlobFile(store, part, file, signal) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(file, 'wx', 0o600).catch(error => {
    throw toStorageError(error, 'create-attachment');
  });
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of store.readBlob(part, { signal, kind: part.kind })) {
      await handle.writeFile(chunk);
      hash.update(chunk);
      size += chunk.length;
    }
    await handle.sync();
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.rm(file, { force: true }).catch(() => {});
    throw error instanceof StorageError ? error : toStorageError(error, 'write-attachment');
  }
  if (size !== part.size || hash.digest('hex') !== part.sha256) {
    await fs.rm(file, { force: true }).catch(() => {});
    throw corrupt('An attachment differs from its part.');
  }
}

function parseJsonPart(bytes, label) {
  let text;
  try {
    text = strictUtf8.decode(bytes);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt(`${label} is not valid UTF-8.`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt(`${label} is not valid JSON.`);
  }
}

function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** W7-BackupRecovery: the snapshot index of a state in its captured form (entries, format, formatVersion, generation, reminder). */
function parseSnapshotIndex(bytes, expectedGeneration) {
  const raw = parseJsonPart(bytes, 'Snapshot index');
  const keys = ['entries', 'format', 'formatVersion', 'generation', 'reminder'];
  if (!isPlainObject(raw) || Object.keys(raw).some(key => !keys.includes(key)) || keys.some(key => raw[key] === undefined)) {
    throw corrupt('The snapshot index has an invalid shape.');
  }
  if (raw.format !== 'draftbound-snapshot-index' || raw.formatVersion !== 1) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown snapshot index marker.');
  }
  if (raw.generation !== expectedGeneration) throw corrupt('The snapshot index generation differs from the manifest.');
  if (!Array.isArray(raw.entries)) throw corrupt('The snapshot index holds no entry list.');
  for (const entry of raw.entries) {
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || !PROJECT_ID_RE.test(entry.id) || typeof entry.createdAt !== 'string'
      || typeof entry.label !== 'string' || typeof entry.targetId !== 'string' || typeof entry.chapterId !== 'string'
      || typeof entry.title !== 'string' || !['chapter', 'scene'].includes(entry.targetType)
      || !['user', 'restore-safety'].includes(entry.origin) || (entry.migratedFrom !== undefined && typeof entry.migratedFrom !== 'string')
      || !isPlainObject(entry.body) || !Number.isSafeInteger(entry.body.size) || !Array.isArray(entry.body.chunks)
      || typeof entry.body.sha256 !== 'string') {
      throw corrupt('A snapshot index entry is invalid.');
    }
  }
  return raw;
}

/** W7-BackupRecovery: the series bible of a state, validated and tied to the manifest (DATENVERTRAG §3.2). */
function validateBible(raw, manifest) {
  if (!isPlainObject(raw) || !Number.isSafeInteger(raw.seriesVersion)) throw corrupt('The series bible carries no version.');
  let bible;
  try {
    bible = validateSeriesBible(raw);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The series bible does not validate.');
  }
  if (bible.sourceSeriesId !== manifest.source.seriesId || raw.seriesVersion !== manifest.source.seriesVersion) {
    throw corrupt('The series bible does not match the manifest.');
  }
  return { ...bible, seriesVersion: raw.seriesVersion };
}

/** W7-BackupRecovery: the profile part (DATENVERTRAG §8); only the three permitted keys are returned. */
function validateProfile(raw) {
  const keys = ['format', 'formatVersion', 'personalDictionary', 'uiLanguage', 'theme'];
  if (!isPlainObject(raw) || Object.keys(raw).some(key => !keys.includes(key)) || keys.some(key => raw[key] === undefined)) {
    throw corrupt('The profile has an invalid shape.');
  }
  if (raw.format !== 'draftbound-profile' || raw.formatVersion !== 1) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown profile marker.');
  if (!Array.isArray(raw.personalDictionary) || raw.personalDictionary.length > 20_000
    || !raw.personalDictionary.every(word => typeof word === 'string' && word.length <= 100)) {
    throw corrupt('The personal dictionary is invalid.');
  }
  if (!['de', 'en'].includes(raw.uiLanguage) || !['dark', 'light'].includes(raw.theme)) throw corrupt('The profile preferences are invalid.');
  return { personalDictionary: [...raw.personalDictionary], uiLanguage: raw.uiLanguage, theme: raw.theme };
}

/** W7-BackupRecovery: imports records grouped by origin and migration mark; a conflict is reported, never replaced. */
async function importSnapshotRecords(store, items) {
  const groups = new Map();
  for (const item of items) {
    const key = `${item.origin}\u0000${item.migratedFrom ?? ''}`;
    if (!groups.has(key)) groups.set(key, { origin: item.origin, migratedFrom: item.migratedFrom, records: [] });
    groups.get(key).records.push(item.record);
  }
  const result = { imported: 0, skipped: 0, conflicts: [] };
  for (const group of groups.values()) {
    let outcome;
    try {
      outcome = await store.importRecords(group.records, { origin: group.origin, migratedFrom: group.migratedFrom });
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_INVALID_INPUT') throw corrupt('A snapshot of the state does not validate.');
      throw error;
    }
    result.imported += outcome.imported;
    result.skipped += outcome.skipped;
    result.conflicts.push(...outcome.conflicts);
  }
  return result;
}

/**
 * W7-BackupRecovery: rebuilds the complete project of a state into the staging folder: project.json (schema 3), the
 * attachments byte-exact, a fresh snapshot store with the snapshots of the index, the series bible and the profile (returned,
 * not applied). Missing parts stay in the manifest's incomplete list; a damaged part aborts with E_STORAGE_CORRUPT.
 */
async function materialize({ store, manifest, restoreDir, stagingProject, owner, isProcessAlive, now, signal }) {
  checkProjectAssemblySize(manifest);
  const parts = partsByPath(manifest);
  const missing = new Set(manifest.incomplete.map(entry => `${entry.area}\u0000${entry.path}`));
  const coreBytes = await readPartBytes(store, requirePart(parts, 'project/core.json'), signal);
  const sceneBytes = new Map();
  for (const part of manifest.parts) {
    if (part.kind !== 'scene-blocks') continue;
    const match = /^project\/scenes\/([\w-]{1,100})\.blocks\.json$/.exec(part.path);
    sceneBytes.set(match[1], await readPartBytes(store, part, signal));
  }
  let project;
  try {
    project = assembleProject(coreBytes, sceneBytes, { validate: validateProject });
  } catch (error) {
    throwIfProjectCapacityError(error);
    if (error instanceof StorageError) throw error;
    throw corrupt('The project does not assemble from its parts.');
  }
  if (project.schemaVersion !== manifest.source.schemaVersion || project.id !== manifest.source.projectId) throw corrupt('The project core does not match the manifest.');
  if ((project.series?.id ?? null) !== (manifest.source.seriesId ?? null)) throw corrupt('The series link does not match the manifest.');

  const attachmentParts = manifest.parts.filter(part => part.kind === 'attachment');
  const referenced = new Set();
  for (const item of project.research ?? []) {
    // W7-BackupRecovery (Opus, M3 integration with A6 round 1): only storable attachment names can be parts; other research/
    // references are listed by the backup engine as incomplete under a placeholder path and are never read.
    if (typeof item?.source === 'string' && /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i.test(item.source)) referenced.add(item.source);
  }
  for (const rel of referenced) {
    if (!parts.has(rel) && !missing.has(`attachment\u0000${rel}`)) throw corrupt('A referenced attachment is neither present nor reported missing.');
  }
  for (const part of attachmentParts) {
    if (!referenced.has(part.path)) throw corrupt('An attachment part is not referenced by the project.');
  }
  for (const part of attachmentParts) {
    await writeBlobFile(store, part, path.join(stagingProject, ...part.path.split('/')), signal);
  }

  const snapshotStore = new SnapshotStore(stagingProject, { owner, projectId: project.id, isProcessAlive, now });
  await snapshotStore.ensure();
  let snapshots = 0;
  const indexPart = parts.get('snapshots/index.json');
  if (indexPart) {
    const index = parseSnapshotIndex(await readPartBytes(store, indexPart, signal), manifest.source.snapshotGeneration);
    const bodies = new Map(manifest.parts.filter(part => part.kind === 'snapshot-body').map(part => [part.path, part]));
    const ids = new Set();
    const items = [];
    for (const entry of index.entries) {
      if (ids.has(entry.id)) throw corrupt('The snapshot index holds a snapshot twice.');
      ids.add(entry.id);
      const rel = `snapshots/${entry.id}.json`;
      const bodyPart = bodies.get(rel);
      if (!bodyPart) {
        if (missing.has(`snapshots\u0000${rel}`)) continue;
        throw corrupt('A snapshot of the index has no body part.');
      }
      if (bodyPart.size !== entry.body.size || bodyPart.sha256 !== entry.body.sha256 || !sameList(bodyPart.chunks, entry.body.chunks)) {
        throw corrupt('The snapshot index and its body disagree.');
      }
      const body = parseJsonPart(await readPartBytes(store, bodyPart, signal), 'Snapshot body');
      if (!isPlainObject(body) || body.targetType !== entry.targetType || body.targetId !== entry.targetId
        || body.chapterId !== entry.chapterId || body.title !== entry.title) {
        throw corrupt('The snapshot index and its body disagree.');
      }
      items.push({ record: { ...body, id: entry.id, createdAt: entry.createdAt, label: entry.label }, origin: entry.origin, migratedFrom: entry.migratedFrom });
    }
    for (const rel of bodies.keys()) {
      if (!ids.has(rel.slice('snapshots/'.length, -'.json'.length))) throw corrupt('A snapshot body has no index entry.');
    }
    const result = await importSnapshotRecords(snapshotStore, items);
    if (result.conflicts.length > 0 || result.imported + result.skipped !== items.length) throw corrupt('The snapshots of the state do not import cleanly.');
    snapshots = items.length;
    // W7-BackupRecovery (Opus, M5 P-15 a): the reminder counters of the restored index travel along (DATENVERTRAG §4.4).
    if (index.reminder && typeof index.reminder === 'object') await snapshotStore.restoreReminder(index.reminder);
  }

  let seriesBible = null;
  const seriesPart = parts.get('series/bible.json');
  if (seriesPart) {
    seriesBible = validateBible(parseJsonPart(await readPartBytes(store, seriesPart, signal), 'Series bible'), manifest);
    await writeFileAtomic(path.join(restoreDir, BIBLE_COPY), Buffer.from(JSON.stringify(seriesBible), 'utf8'), { tmpDir: restoreDir });
  }
  let profile = null;
  const profilePart = parts.get('profile/profile.json');
  if (profilePart) {
    const profileBytes = await readPartBytes(store, profilePart, signal);
    // W7-BackupRecovery (Opus, M5 P-15 c): the profile part must match the profileHash recorded in the capture (DATENVERTRAG §3.1, §8).
    if (typeof manifest.source.profileHash === 'string' && createHash('sha256').update(profileBytes).digest('hex') !== manifest.source.profileHash) {
      throw corrupt('The profile part does not match its recorded hash.');
    }
    profile = validateProfile(parseJsonPart(profileBytes, 'Profile'));
  }

  const envelope = { version: manifest.source.projectRevision, project };
  const stagedProjectSha256 = await writeEnvelope(path.join(stagingProject, 'project.json'), envelope, { signal });
  await writeFileAtomic(path.join(restoreDir, MANIFEST_COPY), Buffer.from(JSON.stringify(manifest), 'utf8'), { tmpDir: restoreDir });
  return { envelope, attachments: attachmentParts.length, snapshots, seriesBible, profile, stagedProjectSha256 };
}

/**
 * W7-BackupRecovery: stages one state (SCHNITTSTELLE §8). `source` is { root, projectId, stateId } for a backup location or
 * { stagingStore, manifest } for an extracted archive. The journal has no step until the staging is complete; then `staged`
 * is pending and runRestoreTransaction confirms it. A failed staging leaves nothing behind.
 */
export const restoreManifestIdentity = manifest => createHash('sha256').update(JSON.stringify(manifest)).digest('hex');

export async function stageRestore({ source, expectedManifestIdentity, stagingParent, owner, isProcessAlive = isProcessAliveDefault, signal, hooks = {}, now = Date.now } = {}) {
  checkSignal(signal);
  requireAbsolute(stagingParent, 'stagingParent');
  requireOwner(owner);
  if (!isPlainObject(source)) throw invalid('source must be an object.');
  let manifest;
  let store;
  let location;
  let backupUnit = null;
  if (source.stagingStore !== undefined) {
    if (!(source.stagingStore instanceof ObjectStore)) throw invalid('stagingStore must be an ObjectStore.');
    store = source.stagingStore;
    manifest = validateManifest(source.manifest);
    location = 'archive';
  } else {
    requireAbsolute(source.root, 'source.root');
    if (typeof source.projectId !== 'string' || !PROJECT_ID_RE.test(source.projectId)) throw invalid('source.projectId is invalid.');
    if (typeof source.stateId !== 'string' || !UUID_RE.test(source.stateId)) throw invalid('source.stateId is invalid.');
    const unit = path.join(source.root, source.projectId);
    backupUnit = unit;
    store = new ObjectStore(unit, { create: false, hostId: owner.hostId, isProcessAlive, now });
    manifest = await findState(unit, source.stateId);
    if(expectedManifestIdentity && restoreManifestIdentity(manifest)!==expectedManifestIdentity)throw new StorageError('E_STORAGE_CONFLICT','The selected backup state changed.');
    if (manifest.source.projectId !== source.projectId) throw corrupt('The state belongs to another project.');
    await store.init({ repairTransient: true });
    location = 'backup';
  }
  const restoreId = randomUUID();
  const restoreDir = path.join(stagingParent, `${RESTORE_STAGING_PREFIX}${restoreId}`);
  const stagingProject = path.join(restoreDir, STAGED_DIR);
  const journalFile = path.join(restoreDir, RESTORE_JOURNAL_FILE);
  const journal = {
    format: JOURNAL_FORMAT, formatVersion: JOURNAL_FORMAT_VERSION, restoreId, mode: null,
    source: { location, stateId: manifest.stateId, projectId: manifest.source.projectId, manifestIdentity: restoreManifestIdentity(manifest) }, target: null, steps: [],
  };
  let stateLease = null;
  let materialized;
  try {
    await fs.mkdir(stagingProject, { recursive: true });
    await writeJournal(journalFile, journal);
    if (location === 'backup') {
      await hooks.beforeStateLease?.({ projectId: manifest.source.projectId, stateId: manifest.stateId });
      stateLease = await acquireStateLease(store, backupUnit, manifest, owner);
    }
    materialized = await materialize({ store, manifest, restoreDir, stagingProject, owner, isProcessAlive, now, signal });
  } catch (error) {
    if (stateLease !== null) await stateLease.release().catch(() => {});
    await fs.rm(restoreDir, { recursive: true, force: true }).catch(() => {});
    throw error instanceof StorageError ? error : toStorageError(error, 'stage');
  }
  await hooks.afterStep?.('staging', { restoreDir });
  journal.stagedProjectSha256 = materialized.stagedProjectSha256;
  journal.steps.push({ step: 'staged', state: 'pending', at: iso(now()) });
  await writeJournal(journalFile, journal);
  let leaseId = null;
  if (stateLease !== null) {
    leaseId = randomUUID();
    stateLeases.set(restoreId, { leaseId, handle: stateLease });
  }
  return {
    restoreId, stagingDirectory: restoreDir, journalFile, envelope: materialized.envelope, attachments: materialized.attachments,
    snapshots: materialized.snapshots, seriesBible: materialized.seriesBible, profile: materialized.profile,
    incomplete: manifest.incomplete.map(entry => ({ ...entry })), leaseId,
  };
}

async function readStagedManifest(restoreDir) {
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(path.join(restoreDir, MANIFEST_COPY), 'utf8'));
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The staged state manifest is unreadable.');
  }
  return validateManifest(raw);
}

/** W7-BackupRecovery: the series bible written at staging, read back and validated. */
async function loadBible(restoreDir) {
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(path.join(restoreDir, BIBLE_COPY), 'utf8'));
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The staged series bible is unreadable.');
  }
  let bible;
  try {
    bible = validateSeriesBible(raw);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The staged series bible does not validate.');
  }
  return { ...bible, seriesVersion: raw.seriesVersion };
}

function bibleForLibrary(bible) {
  return { schemaVersion: 1, sourceSeriesId: bible.sourceSeriesId, title: bible.title, world: bible.world, relationships: bible.relationships };
}

/** W7-BackupRecovery: step verified: the staged project, its attachments and its snapshot store are checked against the state. */
async function verifyStaging(ctx) {
  const { manifest, stagingProject, restoreDir } = ctx;
  const envelope = await readEnvelope(stagingProject, { expectedSha256: ctx.journal.stagedProjectSha256, signal: ctx.signal });
  if (envelope.project.id !== manifest.source.projectId || envelope.project.schemaVersion !== manifest.source.schemaVersion || envelope.version !== manifest.source.projectRevision) {
    throw corrupt('The staged project does not match the state.');
  }
  if ((envelope.project.series?.id ?? null) !== (manifest.source.seriesId ?? null)) throw corrupt('The staged series link does not match the state.');
  for (const part of manifest.parts) {
    if (part.kind !== 'attachment') continue;
    const file = path.join(stagingProject, ...part.path.split('/'));
    const stat = await lstatOrNull(file);
    if (stat === null || !stat.isFile() || stat.isSymbolicLink()) throw corrupt('A staged attachment is missing.');
    const digest = await fileDigest(file, ctx.signal);
    if (digest.size !== part.size || digest.sha256 !== part.sha256) throw corrupt('A staged attachment differs from its part.');
  }
  if (manifest.parts.some(part => part.path === 'snapshots/index.json') && !(await exists(path.join(stagingProject, 'snapshots', 'store.json')))) {
    throw corrupt('The staged snapshot store is missing.');
  }
  if (manifest.parts.some(part => part.kind === 'series-bible') !== (await exists(path.join(restoreDir, BIBLE_COPY)))) {
    throw corrupt('The staged series bible is inconsistent.');
  }
}

async function verifyConvertedProject(ctx, directory) {
  const envelope = await readEnvelope(directory);
  if (envelope.project.schemaVersion !== ctx.journal.conversion.targetSchema ||
      !Number.isSafeInteger(envelope.version) || envelope.version < ctx.manifest.source.projectRevision) {
    throw corrupt('The converted restore has an unexpected project identity or revision.');
  }
  const minimum = await new SnapshotStore(directory).minimumProjectSchema(envelope.project.schemaVersion);
  if (minimum > ctx.journal.conversion.targetSchema) throw corrupt('The converted restore does not cover its snapshot history.');
  for (const part of ctx.manifest.parts) {
    if (part.kind !== 'attachment') continue;
    const file = path.join(directory, ...part.path.split('/'));
    const stat = await lstatOrNull(file);
    if (stat === null || !stat.isFile() || stat.isSymbolicLink()) throw corrupt('A converted attachment is missing.');
    const digest = await fileDigest(file, ctx.signal);
    if (digest.size !== part.size || digest.sha256 !== part.sha256) throw corrupt('A converted attachment differs from its pre-conversion source.');
  }
  if (ctx.manifest.parts.some(part => part.path === 'snapshots/index.json') && !(await exists(path.join(directory, 'snapshots', 'store.json')))) {
    throw corrupt('The converted snapshot store is missing.');
  }
  const {sha256:digest} = await fileDigest(path.join(directory, 'project.json'),ctx.signal);
  const committedDigest = ctx.mode === 'replace' ? ctx.journal.lockedProjectSha256 : ctx.journal.copyProjectSha256;
  if (committedDigest !== undefined && digest !== committedDigest) throw corrupt('The converted project file differs from its committed transaction state.');

  const baseline = ctx.convertedBaselineEnvelope;
  if (!baseline || baseline.project.schemaVersion !== ctx.journal.conversion.targetSchema ||
      baseline.project.id !== ctx.manifest.source.projectId || baseline.version !== ctx.manifest.source.projectRevision) {
    throw corrupt('The converted project has no verified source baseline.');
  }
  if (isDeepStrictEqual(envelope, baseline)) return envelope;

  let expected;
  if (ctx.mode === 'copy' && ctx.journal.target !== null) {
    expected = structuredClone(baseline);
    expected.project.id = ctx.journal.target.projectId;
    if (ctx.journal.copyTitle !== undefined) expected.project.title = ctx.journal.copyTitle;
    const sourceSeries = ctx.manifest.source.seriesId ?? null;
    const link = expected.project.series;
    if (sourceSeries !== null && ctx.bible !== null) {
      const seriesId = ctx.journal.createdSeriesId;
      if (typeof seriesId !== 'string') throw corrupt('The restored copy has no recorded series identity.');
      expected.project.series = { id: seriesId, bookId: ctx.journal.target.projectId, overrides: link?.overrides ?? {} };
      if (expected.project.workspace?.corkboard?.version === 2) {
        expected.project.workspace.corkboard = remapBoardSeries(expected.project.workspace.corkboard, sourceSeries, seriesId);
      }
    } else delete expected.project.series;
    expected.project = validateProject(expected.project);
  } else if (ctx.mode === 'replace') {
    const oldDirectory = `${ctx.target.directory}${OLD_INFIX}${ctx.restoreId}`;
    const targetDirectory = await exists(oldDirectory) ? oldDirectory : ctx.target.directory;
    const target = await readEnvelope(targetDirectory);
    expected = structuredClone(baseline);
    if (target.project.series !== undefined) expected.project.series = target.project.series;
    else delete expected.project.series;
    expected.project.id = ctx.target.projectId;
    if (target.project.schemaVersion === CREATIVE_CORKBOARD_SCHEMA && expected.project.schemaVersion < CREATIVE_CORKBOARD_SCHEMA) {
      expected.project.workspace.corkboard = readBoardCollection(expected.project);
    }
    expected.project.schemaVersion = Math.max(target.project.schemaVersion, expected.project.schemaVersion);
    expected.version = Math.max(target.version, ctx.manifest.source.projectRevision) + 1;
    expected.project = validateProject(expected.project);
  } else {
    throw corrupt('The converted project differs from its verified source baseline.');
  }
  if (!isDeepStrictEqual(envelope, expected)) throw corrupt('The prepared converted project differs from its verified source baseline.');
  return envelope;
}

async function loadConvertedBaseline(ctx, { createFrom } = {}) {
  const filename = path.join(ctx.restoreDir, 'converted-project-baseline.json');
  if (createFrom !== undefined) {
    const source = await readProjectFile(path.join(createFrom, 'project.json'), undefined, { signal: ctx.signal });
    const baseline = Buffer.from(source.modular ? source.text : source.physicalText ?? source.text);
    ctx.journal.convertedProjectSha256 = physicalSha256(source);
    await writeFileAtomic(filename, baseline, { tmpDir: ctx.restoreDir });
    ctx.journal.convertedBaselineSha256 = createHash('sha256').update(baseline).digest('hex');
    await writeJournal(ctx.journalFile, ctx.journal);
  }
  const stat = await lstatOrNull(filename);
  if (stat === null || !stat.isFile() || stat.isSymbolicLink()) throw corrupt('The converted project baseline is missing or not a regular file.');
  checkProjectCapacity(stat.size);
  const bytes = await fs.readFile(filename);
  if (ctx.journal.convertedBaselineSha256 === undefined || createHash('sha256').update(bytes).digest('hex') !== ctx.journal.convertedBaselineSha256) {
    throw corrupt('The converted project baseline differs from its journal.');
  }
  try {
    const raw = JSON.parse(decodeProjectText(bytes));
    if (!isPlainObject(raw) || !Number.isSafeInteger(raw.version) || raw.version < 0 || !isPlainObject(raw.project)) throw new Error('invalid baseline');
    ctx.convertedBaselineEnvelope = { version: raw.version, project: validateProject(raw.project) };
  }
  catch (error) {
    if (isProjectCapacityError(error)) throw error;
    throw corrupt('The converted project baseline is not valid JSON.');
  }
  return ctx.convertedBaselineEnvelope;
}

/** Upgrade only the staged working copy after its exact source and independent checkpoint were verified. */
async function applyConfirmedConversion(ctx) {
  const conversion = ctx.journal.conversion;
  if (!conversion) return;
  const checkpoint = await verifyConversionCheckpoint({ backupRoot: conversion.backupRoot, id: conversion.checkpointId, signal: ctx.signal });
  if (checkpoint.identity !== conversion.checkpointIdentity || checkpoint.projectId !== ctx.manifest.source.projectId ||
      checkpoint.sourceSchema !== conversion.sourceSchema || checkpoint.targetSchema !== conversion.targetSchema ||
      conversion.sourceIdentity !== ctx.journal.source.manifestIdentity ||
      conversion.sourceIdentity !== restoreManifestIdentity(ctx.manifest) ||
      conversion.sourceSchema !== ctx.manifest.source.schemaVersion) {
    throw conflictError('The pre-conversion checkpoint does not match the selected restore state.');
  }

  const originalDirectory = path.join(ctx.restoreDir, STAGED_DIR);
  const original = await readEnvelope(originalDirectory, { expectedSha256: ctx.journal.stagedProjectSha256, signal: ctx.signal });
  if (original.project.schemaVersion !== conversion.sourceSchema || original.project.id !== ctx.manifest.source.projectId ||
      original.version !== ctx.manifest.source.projectRevision) throw conflictError('The staged restore source changed before conversion.');

  const convertedDirectory = path.join(ctx.restoreDir, 'project-converted');
  if (stepState(ctx.journal, 'converted') === 'done') {
    await verifyStaging({ ...ctx, stagingProject: originalDirectory });
    let activeDirectory = convertedDirectory;
    if (!(await exists(activeDirectory))) {
      if (ctx.mode === 'copy' && ctx.journal.target?.directory && await exists(ctx.journal.target.directory)) {
        activeDirectory = ctx.journal.target.directory;
      } else if (ctx.mode === 'replace' && ctx.target?.directory && await exists(ctx.target.directory) &&
          (stepState(ctx.journal, 'swapped') === 'done' || await exists(`${ctx.target.directory}${OLD_INFIX}${ctx.restoreId}`) || stepState(ctx.journal, 'cleaned') === 'done')) {
        activeDirectory = ctx.target.directory;
      } else {
        throw corrupt('The converted restore folder is missing from its journal.');
      }
    } else if (ctx.journal.convertedDirectory !== 'project-converted') {
      throw corrupt('The converted restore folder is missing from its journal.');
    }
    await loadConvertedBaseline(ctx);
    await verifyConvertedProject(ctx, activeDirectory);
    // Keep the transaction's staged path stable: if it was renamed to the destination,
    // the next commit/swap step must observe that the staging folder is gone.
    ctx.stagingProject = convertedDirectory;
    return;
  }

  // Always rebuild an uncommitted conversion from the untouched staged source. A crash or retry
  // during snapshot externalization therefore cannot cause the helper to treat partial output as input.
  await fs.rm(convertedDirectory, { recursive: true, force: true });
  await fs.rm(path.join(ctx.restoreDir, 'converted-project-baseline.json'), { force: true });
  delete ctx.journal.convertedBaselineSha256;
  await copyTree(originalDirectory, convertedDirectory, () => true, ctx.signal);
  await upgradeStagedProject(convertedDirectory, {
    sourceSchema: conversion.sourceSchema,
    targetSchema: conversion.targetSchema,
    owner: ctx.owner,
    isProcessAlive: ctx.isProcessAlive,
    signal: ctx.signal,
  });
  await loadConvertedBaseline(ctx, { createFrom: convertedDirectory });
  await verifyConvertedProject(ctx, convertedDirectory);
  ctx.journal.convertedDirectory = 'project-converted';
  ctx.stagingProject = convertedDirectory;
}

/**
 * W7-BackupRecovery: the series of a replace (DATENVERTRAG §3.3). The link of the target is kept; the series itself changes only
 * with seriesFromBackup, under the version check of library.updateSeries. A conflict ends this part only and offers the bible.
 */
async function replaceSeries(ctx, currentProject) {
  if (!ctx.seriesFromBackup) return { state: 'unchanged' };
  if (ctx.bible === null) return { state: 'none' };
  const linkedId = currentProject.series?.id ?? null;
  if (linkedId === null) return { state: 'offered' };
  try {
    await ctx.library.updateSeries({ seriesId: linkedId, bible: bibleForLibrary(ctx.bible), expectedVersion: ctx.bible.seriesVersion });
    return { state: 'updated', seriesId: linkedId };
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return { state: 'conflict', seriesId: linkedId, offered: true };
    throw error;
  }
}

/** W7-BackupRecovery: step safety (replace): a complete backup of the target before anything changes (reason before-restore). */
async function safetyStep(ctx) {
  if (ctx.journal.safetyBackupId !== undefined) return;
  // Direct callbacks take the backup in this step. Desktop IPC already took
  // it under the old writer lock and must supply that exact physical digest.
  const file = path.join(ctx.target.directory, 'project.json');
  const info = await lstatOrNull(file);
  if (!info?.isFile() || info.isSymbolicLink()) throw corrupt('The safety backup source is invalid.');
  const before = await fileDigest(file, ctx.signal);
  const made = await ctx.safetyBackup();
  if (!isPlainObject(made) || typeof made.backupId !== 'string' || !UUID_RE.test(made.backupId)) {
    throw invalid('The safety backup returned no valid backup id.');
  }
  ctx.safetyRelease = typeof made.release === 'function' ? made.release : null;
  if (made.safetyProjectSha256 !== undefined && made.safetyProjectSha256 !== before.sha256)
    throw conflictError('The project changed after its safety backup.', { reason: 'disk-changed' });
  ctx.journal.safetyBackupId = made.backupId;
  ctx.journal.safetyProjectSha256 = before.sha256;
  await writeJournal(ctx.journalFile, ctx.journal);
}

/** W7-BackupRecovery: step locked (replace): the writer lock of the target is taken; the restored project takes the target's series link. */
async function lockReplace(ctx) {
  await writerHandle(ctx);
  const target = await readStoredEnvelope(ctx.target.directory, { signal: ctx.signal });
  const current = target.envelope;
  if (current.project.id !== ctx.target.projectId) throw conflictError('The target folder holds another project.');
  if (target.sha256 !== ctx.journal.safetyProjectSha256)
    throw conflictError('The project changed after its safety backup.', { reason: 'disk-changed' });
  const staged = await readEnvelope(ctx.stagingProject, {
    expectedSha256: ctx.journal.lockedProjectSha256 ?? ctx.journal.convertedProjectSha256 ?? ctx.journal.stagedProjectSha256,
    signal: ctx.signal,
  });
  if (current.project.series !== undefined) staged.project.series = current.project.series;
  else delete staged.project.series;
  staged.project.id = ctx.target.projectId;
  if (current.project.schemaVersion === CREATIVE_CORKBOARD_SCHEMA && staged.project.schemaVersion < CREATIVE_CORKBOARD_SCHEMA) {
    staged.project.workspace.corkboard = readBoardCollection(staged.project);
  }
  staged.project.schemaVersion = Math.max(current.project.schemaVersion, staged.project.schemaVersion);
  staged.version = Math.max(current.version, ctx.manifest.source.projectRevision) + 1;
  staged.project = validateProject(staged.project);
  ctx.journal.lockedProjectSha256 = await writeEnvelope(path.join(ctx.stagingProject, 'project.json'), staged, {
    modular: target.modular, replacement: target, signal: ctx.signal, transaction: ctx,
  });
  ctx.series = await replaceSeries(ctx, current.project);
  ctx.journal.series = ctx.series;
}

async function listEntries(store) {
  const entries = [];
  let offset = 0;
  for (;;) {
    const page = await store.list({ offset, limit: 500 });
    entries.push(...page.entries);
    offset += page.entries.length;
    if (page.entries.length === 0 || offset >= page.total) break;
  }
  return entries;
}

async function validatedSnapshotInventory(projectDirectory, signal) {
  const snapshotRoot = path.join(projectDirectory, 'snapshots');
  const rootStat = await lstatOrNull(snapshotRoot);
  if (rootStat === null) return { storeId: null, entries: [] };
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw unsafe('snapshot-root');
  const store = new SnapshotStore(projectDirectory, {});
  const first = await store.list({ offset: 0, limit: 500 });
  if (first.storeId === null) return { storeId: null, entries: [] };
  const { storeId, generation, total } = first;
  const entries = [...first.entries];
  let offset = entries.length;
  while (offset < total) {
    checkSignal(signal);
    const page = await store.list({ offset, limit: 500 });
    if (page.storeId !== storeId || page.generation !== generation || page.total !== total || page.entries.length === 0) {
      throw corrupt('The snapshot inventory changed during restore cleanup.');
    }
    entries.push(...page.entries);
    offset += page.entries.length;
  }
  if (entries.length !== total) throw corrupt('The snapshot inventory is incomplete.');
  for (const entry of entries) {
    checkSignal(signal);
    await store.get(entry.id, { expectedStoreId: storeId });
  }
  return { storeId, entries };
}

async function sameTreeContents(sourceRoot, copyRoot, keep, signal) {
  const [sourceStat, copyStat] = await Promise.all([lstatOrNull(sourceRoot), lstatOrNull(copyRoot)]);
  if (sourceStat === null || copyStat === null || !sourceStat.isDirectory() || !copyStat.isDirectory()
    || sourceStat.isSymbolicLink() || copyStat.isSymbolicLink()) return false;
  const [source, copy] = await Promise.all([walkTree(sourceRoot, keep), walkTree(copyRoot, keep)]);
  if (source.length !== copy.length) return false;
  for (let index = 0; index < source.length; index += 1) {
    checkSignal(signal);
    const left = source[index];
    const right = copy[index];
    if (left.rel !== right.rel || left.kind !== right.kind) return false;
    if (left.kind === 'file'
      && !(await sameContent(path.join(sourceRoot, ...left.rel.split('/')), path.join(copyRoot, ...right.rel.split('/')), signal))) return false;
  }
  return true;
}

/**
 * W7-BackupRecovery: step snapshots-merged (replace): target snapshots that are missing in the restored store are imported
 * page by page with their origin. Same id with other content keeps the whole target store unchanged as
 * snapshots-preserved-<restoreId>/ in the new folder; nothing is deleted.
 */
async function mergeSnapshots(ctx) {
  const source = new SnapshotStore(ctx.target.directory, { projectId: ctx.target.projectId, isProcessAlive: ctx.isProcessAlive, now: ctx.now });
  const dest = new SnapshotStore(ctx.stagingProject, { owner: ctx.owner, projectId: ctx.target.projectId, isProcessAlive: ctx.isProcessAlive, now: ctx.now });
  await dest.ensure();
  const conflicts = [];
  let offset = 0;
  for (;;) {
    const page = await source.list({ offset, limit: 200 });
    if (page.entries.length === 0) break;
    const items = [];
    for (const entry of page.entries) {
      const { origin, migratedFrom, ...body } = await source.get(entry.id, { expectedStoreId: page.storeId ?? undefined });
      items.push({ record: body, origin, migratedFrom });
    }
    const result = await importSnapshotRecords(dest, items);
    conflicts.push(...result.conflicts);
    offset += page.entries.length;
    if (offset >= page.total) break;
  }
  if (conflicts.length > 0) {
    const directory = path.join(ctx.stagingProject, `${PRESERVED_PREFIX}${ctx.restoreId}`);
    await fs.rm(directory, { recursive: true, force: true });
    await copyTree(path.join(ctx.target.directory, 'snapshots'), directory, keepPreservedSnapshotEntry, ctx.signal);
    ctx.preserved = { directory, count: conflicts.length };
  }
  const file = path.join(ctx.stagingProject, 'project.json');
  const stored = await readStoredEnvelope(ctx.stagingProject, { expectedSha256: ctx.journal.lockedProjectSha256, signal: ctx.signal });
  const staged = stored.envelope;
  const minimum = await dest.minimumProjectSchema(staged.project.schemaVersion);
  if (minimum > staged.project.schemaVersion) {
    staged.project.schemaVersion = minimum;
    staged.project = validateProject(staged.project);
    ctx.journal.lockedProjectSha256 = await writeEnvelope(file, staged, { modular: stored.modular, signal: ctx.signal, transaction: ctx });
  }
}

/** W7-BackupRecovery: the name under which a user file lands: its own name, else the suffix, else a numbered suffix. */
async function chooseDestination(root, rel, src, signal) {
  const candidates = [rel, `${rel}${CONFLICT_SUFFIX}`];
  for (let index = 2; index < 100; index += 1) candidates.push(`${rel}${CONFLICT_SUFFIX}-${index}`);
  for (const candidate of candidates) {
    const dst = path.join(root, ...candidate.split('/'));
    const stat = await lstatOrNull(dst);
    if (stat === null) return { rel: candidate, skip: false };
    if (stat.isFile() && !stat.isSymbolicLink() && (await sameContent(src, dst, signal))) return { rel: candidate, skip: true };
  }
  throw conflictError('Too many name conflicts for one user file.');
}

/** W7-BackupRecovery: step user-files (replace): unmanaged files and folders of the target are carried over unchanged. */
async function copyUserFiles(ctx) {
  const entries = await userEntries(ctx.target.directory, ctx.signal);
  let copied = 0;
  let renamed = 0;
  for (const entry of entries) {
    if (entry.kind === 'dir') await fs.mkdir(path.join(ctx.stagingProject, ...entry.rel.split('/')), { recursive: true });
  }
  for (const entry of entries) {
    if (entry.kind !== 'file') continue;
    const src = path.join(ctx.target.directory, ...entry.rel.split('/'));
    const choice = await chooseDestination(ctx.stagingProject, entry.rel, src, ctx.signal);
    if (entry.rel.startsWith('project.modules/') && choice.rel !== entry.rel)
      throw conflictError('A preserved recovery module conflicts with the staged book.');
    if (choice.skip) continue;
    await copyVerified(src, path.join(ctx.stagingProject, ...choice.rel.split('/')), ctx.signal);
    copied += 1;
    if (choice.rel !== entry.rel) renamed += 1;
  }
  ctx.keptUserFiles = copied;
  ctx.userFileConflicts = renamed;
}

/**
 * W7-BackupRecovery: step swapped (replace): target -> <Ziel>.restore-old-<restoreId>, the lock file moves along, then staging
 * -> target (two renames in the same parent). The state of the folders decides where a restart continues (DATENVERTRAG §3.3, 6).
 */
async function swapDirectories(ctx) {
  const { target, stagingProject } = ctx;
  const oldDir = `${target.directory}${OLD_INFIX}${ctx.restoreId}`;
  ctx.oldDirectory = oldDir;
  const stagingHere = await exists(stagingProject);
  const targetHere = await exists(target.directory);
  const oldHere = await exists(oldDir);
  if (!stagingHere && !targetHere) {
    throw conflictError('Neither the restored nor the previous project is in place; the previous state is in the safety backup.', { reason: 'swap-lost' });
  }
  let phase;
  if (stagingHere && targetHere && !oldHere) phase = 'before';
  else if (stagingHere && !targetHere && oldHere) phase = 'half';
  else if (!stagingHere && targetHere && oldHere) phase = 'after';
  else throw conflictError('The folders are in an unexpected state for the switch.', { reason: 'swap-state' });
  if (stagingHere) {
    const staged = await readEnvelope(stagingProject, { expectedSha256: ctx.journal.lockedProjectSha256, signal: ctx.signal });
    if (staged.project.id !== target.projectId) throw corrupt('The staged project belongs to another book.');
  }
  if (phase === 'before') {
    const handle = await writerHandle(ctx);
    await renameWithRetry(target.directory, oldDir, { rename: async (from, to) => {
      await checkPredecessor(target.directory, ctx);
      await handle.assertOwned();
      await fs.rename(from, to);
    } });
    ctx.swapStarted = true;
    phase = 'half';
    // W7-BackupRecovery: test seam between the two renames (a crash here is the restart case of step 6).
    await ctx.hooks.afterStep?.('swap-half', { restoreDir: ctx.restoreDir, mode: ctx.mode });
  }
  if (phase === 'half') {
    ctx.swapStarted = true;
    const lockFrom = path.join(oldDir, WRITER_LOCK_FILE);
    if (await exists(lockFrom)) await renameWithRetry(lockFrom, path.join(stagingProject, WRITER_LOCK_FILE));
    await renameWithRetry(stagingProject, target.directory);
  }
  await writerHandle(ctx);
  const current = await readEnvelope(target.directory, { expectedSha256: ctx.journal.lockedProjectSha256 });
  if (current.project.id !== target.projectId) throw corrupt('The new project folder holds another project.');
}

/** W7-BackupRecovery: step committed (replace): the new folder is opened and checked; the writer lock and the read contracts are released. */
async function commitReplace(ctx) {
  const current = await readEnvelope(ctx.target.directory, { expectedSha256: ctx.journal.lockedProjectSha256 });
  if (current.project.id !== ctx.target.projectId) throw corrupt('The new project folder holds another project.');
  await writerHandle(ctx);
  await releaseWriterHandle(ctx.restoreId);
  if (ctx.safetyRelease !== null) await ctx.safetyRelease().catch(() => {});
  ctx.safetyRelease = null;
  await releaseStateLease(ctx.restoreId);
}

async function carriedCopyExists(src, newDir, rel, signal) {
  for (let index = 0; index < 100; index += 1) {
    let candidate = rel;
    if (index === 1) candidate = `${rel}${CONFLICT_SUFFIX}`;
    else if (index > 1) candidate = `${rel}${CONFLICT_SUFFIX}-${index}`;
    const dst = path.join(newDir, ...candidate.split('/'));
    const stat = await lstatOrNull(dst);
    if (stat !== null && stat.isFile() && !stat.isSymbolicLink() && (await sameContent(src, dst, signal))) return true;
  }
  return false;
}

/** W7-BackupRecovery: true when every user file and every snapshot of the replaced folder is in the new folder (or preserved). */
async function carriedOver(oldDir, newDir, restoreId, signal) {
  for (const entry of await userEntries(oldDir, signal)) {
    if (entry.kind !== 'file') continue;
    if (!(await carriedCopyExists(path.join(oldDir, ...entry.rel.split('/')), newDir, entry.rel, signal))) return false;
  }
  const preservedDirectory = path.join(newDir, `${PRESERVED_PREFIX}${restoreId}`);
  if (await exists(preservedDirectory)) {
    const oldInventory = await validatedSnapshotInventory(oldDir, signal);
    if (oldInventory.storeId === null || oldInventory.entries.length === 0) return false;
    return sameTreeContents(path.join(oldDir, 'snapshots'), preservedDirectory, keepPreservedSnapshotEntry, signal);
  }
  const oldEntries = await listEntries(new SnapshotStore(oldDir, {}));
  if (oldEntries.length === 0) return true;
  const newBodies = new Map((await listEntries(new SnapshotStore(newDir, {}))).map(entry => [entry.id, entry.body.sha256]));
  return oldEntries.every(entry => newBodies.get(entry.id) === entry.body.sha256);
}

/** W7-BackupRecovery: step cleaned (replace): the replaced folder is removed only after the checks; otherwise it stays and is reported. */
async function cleanReplace(ctx) {
  const oldDir = ctx.oldDirectory ?? `${ctx.target.directory}${OLD_INFIX}${ctx.restoreId}`;
  if (!(await exists(oldDir))) return;
  let safeToRemove = false;
  try {
    await checkPredecessor(oldDir, ctx);
    safeToRemove = await carriedOver(oldDir, ctx.target.directory, ctx.restoreId, ctx.signal);
  } catch {
    // This is post-commit cleanup. An unreadable or damaged copy must keep the old, recoverable directory.
    safeToRemove = false;
  }
  if (safeToRemove) {
    await fs.rm(oldDir, { recursive: true, force: true });
  } else {
    ctx.keptOldDirectory = oldDir;
  }
}

/**
 * W7-BackupRecovery: copy mode, before the rename: identity, series link (a new series from the bible, or the link of an
 * earlier attempt), validation, and an atomic write of project.json into the staging folder.
 */
async function prepareCopiedProject(ctx, projectId) {
  const { library, manifest } = ctx;
  const envelope = await readEnvelope(ctx.stagingProject, {
    expectedSha256: ctx.journal.copyProjectSha256 ?? ctx.journal.convertedProjectSha256 ?? ctx.journal.stagedProjectSha256,
    signal: ctx.signal,
  });
  envelope.project.schemaVersion = await new SnapshotStore(ctx.stagingProject).minimumProjectSchema(envelope.project.schemaVersion);
  const sourceSeries = manifest.source.seriesId ?? null;
  const link = envelope.project.series;
  if (sourceSeries !== null && ctx.bible !== null && link !== undefined && link.id !== sourceSeries && link.bookId === projectId) {
    // Created by an earlier attempt of this restore: keep the link.
  } else if (sourceSeries !== null && ctx.bible !== null) {
    // W7-BackupRecovery (Opus, M5 P-15 b): the new series id is journaled before project.json is rewritten, so a restart after a
    // crash in between links the series created earlier instead of creating a second one.
    let seriesId = typeof ctx.journal.createdSeriesId === 'string' ? ctx.journal.createdSeriesId : null;
    if (seriesId === null) {
      const created = await library.seriesFromBible(bibleForLibrary(ctx.bible));
      if (!isPlainObject(created) || typeof created.id !== 'string') throw invalid('seriesFromBible returned an invalid result.');
      seriesId = created.id;
      ctx.journal.createdSeriesId = seriesId;
      await writeJournal(ctx.journalFile, ctx.journal);
      await ctx.hooks.afterStep?.('series-created', { restoreDir: ctx.restoreDir, mode: ctx.mode });
    }
    envelope.project.series = { id: seriesId, bookId: projectId, overrides: link?.overrides ?? {} };
    if (envelope.project.workspace?.corkboard?.version === 2) {
      envelope.project.workspace.corkboard = remapBoardSeries(envelope.project.workspace.corkboard, sourceSeries, seriesId);
    }
  } else {
    delete envelope.project.series;
  }
  envelope.project.id = projectId;
  if (ctx.journal.copyTitle !== undefined) envelope.project.title = ctx.journal.copyTitle;
  envelope.project = validateProject(envelope.project);
  ctx.journal.copyProjectSha256 = await writeEnvelope(path.join(ctx.stagingProject, 'project.json'), envelope, { signal: ctx.signal, transaction: ctx });
  await writeJournal(ctx.journalFile,ctx.journal);
}

/**
 * W7-BackupRecovery: step committed (copy): the new project folder is chosen once (journal target), the staged project gets its
 * identity and series, and the folder is renamed into place inside the library. Restarts continue from what exists.
 */
async function commitCopy(ctx) {
  const { library, manifest, journal } = ctx;
  if (journal.target === null) {
    const created = await library.createProjectDirectory(journal.copyTitle ?? manifest.source.projectTitle, {
      asciiOnly: Boolean(manifest.source.seriesId && ctx.bible),
    });
    if (!isPlainObject(created) || typeof created.projectId !== 'string' || !PROJECT_ID_RE.test(created.projectId)
      || typeof created.directory !== 'string' || !path.isAbsolute(created.directory)) {
      throw invalid('createProjectDirectory returned an invalid result.');
    }
    journal.target = { projectId: created.projectId, directory: created.directory };
    await writeJournal(ctx.journalFile, journal);
  }
  const { projectId, directory } = journal.target;
  if (await exists(ctx.stagingProject)) {
    await prepareCopiedProject(ctx, projectId);
    if (await exists(directory)) throw conflictError('The new project folder already exists.');
    await readEnvelope(ctx.stagingProject, { expectedSha256: journal.copyProjectSha256, signal: ctx.signal });
    await renameWithRetry(ctx.stagingProject, directory);
  } else if (!(await exists(directory))) {
    throw conflictError('Neither the staged nor the committed project exists.');
  }
  const committed = await readEnvelope(directory, { expectedSha256: journal.copyProjectSha256 });
  if (committed.project.id !== projectId) throw corrupt('The new project folder holds another project.');
  const link = committed.project.series;
  if (link !== undefined && link.bookId === projectId && link.id !== manifest.source.seriesId) {
    await library.seriesAddBook(link.id, { bookId: projectId, title: committed.project.title, directory });
    ctx.series = { state: 'created', seriesId: link.id };
  } else {
    ctx.series = { state: manifest.source.seriesId ? 'missing' : 'none' };
  }
  ctx.projectDirectory = directory;
}

/** W7-BackupRecovery: one step of the transaction: skipped when done, otherwise pending, work, done, then the test hook. */
async function runStep(ctx, name, work) {
  if (stepState(ctx.journal, name) === 'done') return;
  ctx.currentStep = name;
  if (!POST_COMMIT_STEPS.has(name)) checkSignal(ctx.signal);
  ctx.onProgress?.({ phase: name, bytesDone: 0, bytesTotal: null, itemsDone: 0, itemsTotal: null });
  await setStep(ctx, name, 'pending');
  await work();
  await setStep(ctx, name, 'done');
  ctx.currentStep = null;
  await ctx.hooks.afterStep?.(name, { restoreDir: ctx.restoreDir, mode: ctx.mode });
}

/** W7-BackupRecovery: a StorageError ends the transaction as failed (or cancelled); the journal keeps the failed step for a retry. */
async function settleFailure(ctx, error) {
  const safetyBackupId = ctx.journal.safetyBackupId ?? null;
  try {
    if (error.detail?.reason === 'modular-conversion-required' && ctx.currentStep === 'locked') {
      // A later format conversion must never authorize this earlier replacement.
      // This refusal precedes all changes to the staged identity or series.
      ctx.journal.mode = null;
      ctx.journal.target = null;
      delete ctx.journal.safetyBackupId;
      delete ctx.journal.safetyProjectSha256;
      ctx.journal.steps = ctx.journal.steps.filter(item => item.step !== 'safety' && item.step !== 'locked');
      await writeJournal(ctx.journalFile, ctx.journal);
    } else if (ctx.currentStep !== null) await setStep(ctx, ctx.currentStep, 'failed').catch(() => {});
  } finally {
    if (!ctx.swapStarted) {
      await releaseWriterHandle(ctx.restoreId).catch(() => {});
      if (ctx.safetyRelease) await ctx.safetyRelease().catch(() => {});
    }
    await releaseStateLease(ctx.restoreId);
  }
  return {
    state: error.code === 'E_STORAGE_CANCELLED' ? 'cancelled' : 'failed',
    errorCode: error.code,
    ...(error.detail?.reason === 'modular-conversion-required' ? { reason: error.detail.reason } : {}),
    step: ctx.currentStep,
    restoreId: ctx.restoreId,
    missingAreas: ctx.manifest.incomplete.map(entry => ({ ...entry })),
    safetyBackupId,
  };
}

/** W7-BackupRecovery: completed: the staging folder (its journal included) is removed last. */
async function settleSuccess(ctx) {
  await releaseStateLease(ctx.restoreId);
  let stagingRemoved = true;
  try {
    await fs.rm(ctx.restoreDir, { recursive: true, force: true });
  } catch {
    stagingRemoved = false;
  }
  // The identity of the project comes from the journal: a restart after step committed does not run commitCopy again.
  const placed = ctx.journal.target;
  return {
    state: 'completed',
    restoreId: ctx.restoreId,
    projectId: placed.projectId,
    projectDirectory: ctx.projectDirectory ?? placed.directory,
    missingAreas: ctx.manifest.incomplete.map(entry => ({ ...entry })),
    safetyBackupId: ctx.journal.safetyBackupId ?? null,
    preservedSnapshots: ctx.preserved
      ? { directory: path.join(ctx.target.directory, path.basename(ctx.preserved.directory)), count: ctx.preserved.count }
      : undefined,
    keptUserFiles: ctx.keptUserFiles,
    userFileConflicts: ctx.userFileConflicts,
    keptOldDirectory: ctx.keptOldDirectory,
    series: ctx.series,
    stagingRemoved,
  };
}

/**
 * W7-BackupRecovery: runs the transaction of one staged restore (DATENVERTRAG §3.3). `mode` is 'copy' (a new project from the
 * staged content) or 'replace' (the target project, after the confirmed switch). Storage failures return a settled outcome with
 * state failed or cancelled; other errors (including the test hooks in `hooks.afterStep`) propagate and leave the journal as it is.
 */
export async function runRestoreTransaction({ journalFile, mode, target, copyTitle, library, owner, isProcessAlive = isProcessAliveDefault, safetyBackup,
  seriesFromBackup = false, conversion, signal, onProgress, hooks = {}, enforceFullProject = false, now = Date.now } = {}) {
  requireAbsolute(journalFile, 'journalFile');
  if (mode !== 'copy' && mode !== 'replace') throw invalid('mode must be copy or replace.');
  requireOwner(owner);
  if (typeof seriesFromBackup !== 'boolean') throw invalid('seriesFromBackup must be a boolean.');
  if (!isPlainObject(library) || typeof library.createProjectDirectory !== 'function') throw invalid('library must provide createProjectDirectory.');
  const restoreDir = path.dirname(journalFile);
  const journal = await readJournal(journalFile);
  if (conversion !== undefined) {
    validateRestoreConversion(conversion);
    if (journal.conversion && !isDeepStrictEqual(journal.conversion, conversion)) throw conflictError('The started restore uses another conversion plan.');
    journal.conversion ??= conversion;
  }
  if (stepState(journal, 'staged') === null) throw conflictError('The restore is not staged.');
  if (journal.mode !== null && journal.mode !== mode) throw conflictError('The restore was started with another mode.');
  if (copyTitle !== undefined) {
    if (mode !== 'copy' || journal.source.location !== 'archive') throw invalid('A title can only be set for an archive import.');
    try { copyTitle = normalizeProjectTitle(copyTitle); }
    catch { throw invalid('The project title must be between 1 and 500 characters.'); }
    if (journal.mode !== null && journal.copyTitle !== copyTitle) throw conflictError('The started archive import uses another title.');
    journal.copyTitle = copyTitle;
  }
  const manifest = await readStagedManifest(restoreDir);
  if (journal.conversion) {
    validateRestoreConversion(journal.conversion);
    if (journal.source.location !== 'backup' || manifest.source.schemaVersion !== journal.conversion.sourceSchema ||
        journal.source.manifestIdentity !== restoreManifestIdentity(manifest) ||
        journal.conversion.sourceIdentity !== journal.source.manifestIdentity) {
      throw conflictError('The confirmed conversion is not bound to this backup state.');
    }
    const checkpoint = await verifyConversionCheckpoint({ backupRoot: journal.conversion.backupRoot, id: journal.conversion.checkpointId, signal });
    if (checkpoint.identity !== journal.conversion.checkpointIdentity || checkpoint.projectId !== manifest.source.projectId ||
        checkpoint.sourceSchema !== journal.conversion.sourceSchema || checkpoint.targetSchema !== journal.conversion.targetSchema) {
      throw conflictError('The pre-conversion checkpoint does not match the selected restore state.');
    }
  }
  const bible = (await exists(path.join(restoreDir, BIBLE_COPY))) ? await loadBible(restoreDir) : null;
  const ctx = {
    restoreId: journal.restoreId, restoreDir, journalFile, journal, manifest, mode, owner, isProcessAlive, now, signal, onProgress,
    hooks, library, bible, seriesFromBackup, safetyBackup, enforceFullProject, stagingProject: path.join(restoreDir, STAGED_DIR), target: null,
    currentStep: null, swapStarted: false, safetyRelease: null, series: { state: 'none' }, preserved: null, keptUserFiles: 0,
    userFileConflicts: 0, keptOldDirectory: null, oldDirectory: null, projectDirectory: null, convertedBaselineEnvelope: null,
  };
  if (mode === 'replace') {
    const wanted = target ?? journal.target;
    if (!isPlainObject(wanted) || typeof wanted.projectId !== 'string' || !PROJECT_ID_RE.test(wanted.projectId)) {
      throw invalid('replace needs the target project.');
    }
    requireAbsolute(wanted.directory, 'target.directory');
    if (journal.target !== null && (journal.target.projectId !== wanted.projectId || journal.target.directory !== wanted.directory)) {
      throw conflictError('The target differs from the started restore.');
    }
    if (manifest.source.projectId !== wanted.projectId) throw conflictError('The backup belongs to another project.');
    if (journal.safetyBackupId === undefined && typeof safetyBackup !== 'function') throw invalid('A replace needs a safety backup function.');
    if (seriesFromBackup && typeof library.updateSeries !== 'function') throw invalid('seriesFromBackup needs library.updateSeries.');
    ctx.target = { projectId: wanted.projectId, directory: wanted.directory };
  } else if (manifest.source.seriesId && bible !== null
    && (typeof library.seriesFromBible !== 'function' || typeof library.seriesAddBook !== 'function')) {
    throw invalid('A copy with a series needs library.seriesFromBible and library.seriesAddBook.');
  }
  if (journal.mode === null) journal.mode = mode;
  journal.seriesFromBackup = seriesFromBackup;
  if (mode === 'replace') journal.target = { ...ctx.target };
  await writeJournal(journalFile, journal);
  try {
    await reconcileStagedWrite(ctx);
    if (mode === 'replace') await runStep(ctx, 'safety', () => safetyStep(ctx));
    await runStep(ctx, 'staged', async () => {});
    await runStep(ctx, 'verified', () => verifyStaging(ctx));
    if (journal.conversion) {
      if (stepState(journal, 'converted') === 'done') await applyConfirmedConversion(ctx);
      else await runStep(ctx, 'converted', () => applyConfirmedConversion(ctx));
    }
    if (mode === 'copy') {
      await runStep(ctx, 'committed', () => commitCopy(ctx));
      await runStep(ctx, 'cleaned', async () => {});
    } else {
      await runStep(ctx, 'locked', () => lockReplace(ctx));
      await runStep(ctx, 'snapshots-merged', () => mergeSnapshots(ctx));
      await runStep(ctx, 'user-files', () => copyUserFiles(ctx));
      await runStep(ctx, 'swapped', () => swapDirectories(ctx));
      await runStep(ctx, 'committed', () => commitReplace(ctx));
      await runStep(ctx, 'cleaned', () => cleanReplace(ctx));
    }
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    return settleFailure(ctx, error);
  }
  return settleSuccess(ctx);
}

/**
 * W7-BackupRecovery: restart after a crash (DATENVERTRAG §3.3, step 6). Journals without a staged project are discarded, a
 * staged restore without a mode waits for the user, every other journal continues where it stopped.
 */
export async function resumeRestoreTransactions(stagingParent, { enforceFullProject = false, library, owner, isProcessAlive = isProcessAliveDefault, safetyBackup, now = Date.now } = {}) {
  requireAbsolute(stagingParent, 'stagingParent');
  requireOwner(owner);
  let names;
  try {
    names = await fs.readdir(stagingParent);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw toStorageError(error, 'read-staging');
  }
  const results = [];
  for (const name of names.filter(item => item.startsWith(RESTORE_STAGING_PREFIX)).sort()) {
    const restoreDir = path.join(stagingParent, name);
    const stat = await lstatOrNull(restoreDir);
    if (stat === null || !stat.isDirectory() || stat.isSymbolicLink()) continue;
    const restoreId = name.slice(RESTORE_STAGING_PREFIX.length);
    const journalFile = path.join(restoreDir, RESTORE_JOURNAL_FILE);
    let journal;
    try {
      journal = await readJournal(journalFile);
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND') {
        await fs.rm(restoreDir, { recursive: true, force: true });
        results.push({ restoreId, state: 'discarded', action: 'incomplete-staging' });
        continue;
      }
      if (!(error instanceof StorageError)) throw error;
      results.push({ restoreId, state: 'unreadable', action: 'kept', errorCode: error.code });
      continue;
    }
    if (stepState(journal, 'cleaned') === 'done') {
      await fs.rm(restoreDir, { recursive: true, force: true });
      results.push({ restoreId, state: 'completed', action: 'removed-leftovers' });
      continue;
    }
    if (stepState(journal, 'staged') === null) {
      await fs.rm(restoreDir, { recursive: true, force: true });
      results.push({ restoreId, state: 'discarded', action: 'incomplete-staging' });
      continue;
    }
    if (journal.mode === null) {
      results.push({ restoreId, state: 'staged', action: 'waiting-for-confirmation' });
      continue;
    }
    if (journal.mode === 'replace' && journal.safetyBackupId === undefined && typeof safetyBackup !== 'function') {
      results.push({ restoreId, state: 'staged', action: 'waiting-for-safety-backup' });
      continue;
    }
    const outcome = await runRestoreTransaction({
      journalFile, mode: journal.mode, target: journal.target ?? undefined, enforceFullProject, library, owner, isProcessAlive, safetyBackup,
      seriesFromBackup: journal.seriesFromBackup === true, now,
    });
    results.push({ ...outcome, action: 'resumed' });
  }
  return results;
}

function slugOf(title) {
  const base = String(title).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/g, '').toLowerCase();
  return base && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base) ? base : 'roman';
}

function libraryError(error, context) {
  if (error instanceof StorageError) return error;
  if (typeof error?.code === 'string') return toStorageError(error, context);
  return invalid(`The library rejected the ${context} request.`);
}

/**
 * W7-BackupRecovery: the library functions of the restore for one projects folder (SCHNITTSTELLE §8). The storage worker uses
 * it, because worker threads cannot call functions of the main process. Series work goes through SeriesLibrary; errors leave
 * as StorageErrors (a version conflict as E_STORAGE_CONFLICT).
 */
export function createFileLibrary({ projectsRoot }) {
  requireAbsolute(projectsRoot, 'projectsRoot');
  const series = new SeriesLibrary(projectsRoot);
  return {
    projectsRoot,
    async createProjectDirectory(title, { asciiOnly = false } = {}) {
      const prefix = asciiOnly ? projectFolderPrefix(title, { asciiOnly: true }) : slugOf(title);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const projectId = randomUUID();
        const directory = path.join(projectsRoot, `${prefix}-${projectId.slice(0, 8)}`);
        if (!(await exists(directory))) return { projectId, directory };
      }
      throw conflictError('No free project folder name was found.');
    },
    async seriesFromBible(bible) {
      try {
        const created = await series.createFromBible(bible);
        return { id: created.id, version: created.version };
      } catch (error) {
        throw libraryError(error, 'create-series');
      }
    },
    async updateSeries({ seriesId, bible, expectedVersion }) {
      try {
        const next = await series.update(seriesId, expectedVersion, bible.world, bible.relationships);
        return { version: next.version };
      } catch (error) {
        if (/inzwischen geändert/.test(String(error?.message))) throw conflictError('The series changed after the backup.');
        throw libraryError(error, 'update-series');
      }
    },
    async seriesAddBook(seriesId, { bookId, title, directory }) {
      try {
        const current = await series.get(seriesId);
        const name = path.basename(directory);
        if (current.books.some(book => book.projectId === bookId)) return { added: false };
        await series.addBook(seriesId, { id: name, projectId: bookId, title, directory: name });
        return { added: true };
      } catch (error) {
        throw libraryError(error, 'add-series-book');
      }
    },
  };
}
