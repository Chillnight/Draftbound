// W7-BackupRecovery: legacy backups (M3-A7, PM E24; DATENVERTRAG §3.1, §5.1, §7.3, D13; R-64, R-95, R-07, R-55).
// Recognises the 0.3.2.4 JSON backups (project.previous.json and backups/*.json) and archives v1/v2, lists them, previews
// them and transfers a validated JSON backup byte-exactly into <Backupwurzel>/<projectId>/legacy/ (state kind legacy-import).
// Nothing is deleted, moved or rewritten: originals are only read, and exportLegacyOriginal returns the stored bytes unchanged.
// Errors are StorageError and never carry manuscript content.
import fs from 'node:fs/promises';
import { assertProgramBoundary } from './program-boundary.mjs';
import { createReadStream, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic } from './storage-error.mjs';
import { ObjectStore, encodeObject, chooseCodec, BLOB_CHUNK_BYTES } from './object-store.mjs';
import { SnapshotStore } from './snapshot-store.mjs';
import { MIGRATED_FROM_EMBEDDED } from './project-externalize.mjs';
import { buildManifest, validateManifest, splitProject, assembleProject, semanticEqual } from './state-manifest.mjs';
import { externalizeSnapshots } from './snapshot-migration.mjs';
import { isOwnerRecord, isProcessAliveDefault } from './ownership.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, migrateProject } from '../migrations.mjs';
import { isExternalizedProjectSchema, validateProject, wordCount, blocksText } from '../project.mjs';
import { detectArchiveFormat } from '../archive-v2.mjs';

const MiB = 1024 * 1024;
const LOCK_TIMEOUT_MS = 30_000;
const MAX_RECORD_BYTES = 64 * 1024;

// W7-BackupRecovery: limits of the inventory and of the legacy JSON (DATENVERTRAG §11: project JSON 20 MiB).
export const LEGACY_LIMITS = Object.freeze({ maxJsonBytes: 20 * MiB, maxItems: 1000, maxDirectories: 256 });

// W7-BackupRecovery: app information of the manifest comes from package.json (version and draftboundBuildRevision).
const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const DEFAULT_APP = Object.freeze({ version: PACKAGE.version, buildRevision: PACKAGE.draftboundBuildRevision ?? 0 });

const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const SCENE_ID_RE = /^[\w-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
// W7-BackupRecovery: the managed backup names of library.mjs:14 (server timestamp names are covered by the first alternative).
const MANAGED_BACKUP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[0-9a-f-]{36})?\.json$/i;
const TIMESTAMP_NAME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/;
const SOURCE_NAME_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.source\.json$/;
const SCENE_PATH_RE = /^project\/scenes\/([\w-]{1,100})\.blocks\.json$/;
const RESEARCH_PATH_RE = /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i; // archive.mjs:27 (allowedResearch)
const PREVIOUS_NAME = 'project.previous.json';
const CORE_PATH = 'project/core.json';
const INDEX_PATH = 'snapshots/index.json';
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const SOURCE_FORMAT = 'draftbound-legacy-source';
const SOURCE_KEYS = ['format', 'formatVersion', 'legacyId', 'stateId', 'sourceName', 'sourceKind', 'size', 'sha256', 'blob', 'importedAt'];
const SOURCE_KINDS = Object.freeze(['legacy-json-backup', 'legacy-json-previous']);
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message, detail) => new StorageError(code, message, { detail });
const invalid = (message, detail = {}) => fail('E_STORAGE_INVALID_INPUT', message, detail);
const corrupt = (message, detail = {}) => fail('E_STORAGE_CORRUPT', message, detail);
const sha256Of = bytes => createHash('sha256').update(bytes).digest('hex');
const isoOf = ms => new Date(ms).toISOString();

function checkSignal(signal) {
  if (signal?.aborted) throw fail('E_STORAGE_CANCELLED', 'The operation was cancelled.');
}

function absoluteOf(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0') || !path.isAbsolute(value)) {
    throw invalid(`${label} must be an absolute path.`, { field: label });
  }
  return path.resolve(value);
}

function projectIdOf(value) {
  if (typeof value !== 'string' || !PROJECT_ID_RE.test(value)) throw invalid('projectId is invalid.', { field: 'projectId' });
  return value;
}

function uuidOf(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw invalid(`${label} is invalid.`, { field: label });
  return value;
}

function directoryListOf(value, label) {
  if (!Array.isArray(value) || value.length > LEGACY_LIMITS.maxDirectories) throw invalid(`${label} must be an array of folders.`, { field: label });
  return value.map(item => absoluteOf(item, label));
}

function appInfoOf(app) {
  if (!isPlainObject(app) || typeof app.version !== 'string' || app.version.length > 50
    || !Number.isSafeInteger(app.buildRevision) || app.buildRevision < 0) {
    throw invalid('app must hold a version (up to 50 characters) and a buildRevision.', { field: 'app' });
  }
  return { version: app.version, buildRevision: app.buildRevision };
}

async function lstatOrNull(target) {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw toStorageError(error, 'stat');
  }
}

async function regularFileStat(target) {
  const stat = await lstatOrNull(target);
  if (stat === null) throw fail('E_STORAGE_NOT_FOUND', 'The file does not exist.');
  if (!stat.isFile() || stat.isSymbolicLink()) throw fail('E_STORAGE_UNSAFE_PATH', 'Only regular files are read.');
  return stat;
}

async function readHead(target, count = 2) {
  let handle;
  try {
    handle = await fs.open(target, 'r');
  } catch (error) {
    throw toStorageError(error, 'open');
  }
  try {
    const buffer = Buffer.alloc(count);
    const { bytesRead } = await handle.read(buffer, 0, count, 0);
    return buffer.subarray(0, bytesRead);
  } catch (error) {
    throw toStorageError(error, 'read');
  } finally {
    await handle.close().catch(() => {});
  }
}

function sha256OfFile(target) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(target);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', error => reject(toStorageError(error, 'hash')));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

// W7-BackupRecovery: JSON bytes as stored: an optional UTF-8 BOM is skipped, the text must be strict UTF-8 and JSON.
function parseJsonBytes(bytes) {
  const body = bytes.subarray(0, 3).equals(BOM) ? bytes.subarray(3) : bytes;
  let text;
  try {
    text = utf8Fatal.decode(body);
  } catch {
    throw corrupt('The file is not valid UTF-8.', { reason: 'utf8' });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw corrupt('The file is not valid JSON.', { reason: 'json' });
  }
}

async function readJsonFile(file, maxBytes) {
  const stat = await regularFileStat(file);
  if (stat.size > maxBytes) throw fail('E_STORAGE_LIMIT', 'The record exceeds its size limit.', { size: stat.size, max: maxBytes });
  let bytes;
  try {
    bytes = await fs.readFile(file);
  } catch (error) {
    throw toStorageError(error, 'read');
  }
  if (bytes.length > maxBytes) throw fail('E_STORAGE_LIMIT', 'The record exceeds its size limit.', { size: bytes.length, max: maxBytes });
  return parseJsonBytes(bytes);
}

function createdAtOf(name, mtime) {
  const match = TIMESTAMP_NAME_RE.exec(name);
  if (match) {
    const [, y, mo, d, h, mi, s, ms] = match;
    return `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`;
  }
  return mtime.toISOString();
}

function snapshotCountOf(project) {
  return Array.isArray(project.snapshots) ? project.snapshots.length : 0;
}

// W7-BackupRecovery: attachments of a legacy project: research sources of the form research/<name> (archive.mjs:21, :43).
function attachmentSources(project) {
  const sources = [];
  for (const record of project.research ?? []) {
    if (typeof record?.source === 'string' && record.source.startsWith('research/')) sources.push(record.source);
  }
  return sources;
}

/**
 * W7-BackupRecovery: reads a candidate once, with the size checked first (DATENVERTRAG §11). Archives are recognised by their
 * extension or their ZIP signature and never classified as JSON backups. Returns { archive } | { unknown } | { kind, ... }; throws
 * E_STORAGE_LIMIT, E_STORAGE_CORRUPT and E_STORAGE_UNSUPPORTED_VERSION for the rejected cases (R-64).
 */
async function loadLegacy(file, { signal } = {}) {
  checkSignal(signal);
  const stat = await regularFileStat(file);
  const name = path.basename(file);
  const head = await readHead(file, 2);
  if (name.toLowerCase().endsWith('.draftbound') || head.toString('latin1') === 'PK') {
    const detected = await detectArchiveFormat(file);
    return { kind: 'archive', formatVersion: detected.formatVersion };
  }
  if (name === 'project.json') return { unknown: 'project-file' };
  if (stat.size > LEGACY_LIMITS.maxJsonBytes) {
    throw fail('E_STORAGE_LIMIT', 'The backup exceeds 20 MB.', { size: stat.size, max: LEGACY_LIMITS.maxJsonBytes });
  }
  checkSignal(signal);
  let bytes;
  try {
    bytes = await fs.readFile(file);
  } catch (error) {
    throw toStorageError(error, 'read');
  }
  if (bytes.length > LEGACY_LIMITS.maxJsonBytes) {
    throw fail('E_STORAGE_LIMIT', 'The backup exceeds 20 MB.', { size: bytes.length, max: LEGACY_LIMITS.maxJsonBytes });
  }
  if (bytes.length === 0) return { unknown: 'empty' };
  const envelope = parseJsonBytes(bytes);
  if (!isPlainObject(envelope)) return { unknown: 'not-an-envelope' };
  if (!Number.isSafeInteger(envelope.version) || envelope.version < 0) return { unknown: 'no-version' };
  if (!isPlainObject(envelope.project)) return { unknown: 'no-project' };
  const schemaVersion = envelope.project.schemaVersion;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1) return { unknown: 'no-schema' };
  if (schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) throw fail('E_STORAGE_UNSUPPORTED_VERSION', 'The project schema is newer than this version.', { schemaVersion });
  if (isExternalizedProjectSchema(schemaVersion)) return { unknown: `schema-${schemaVersion}` };
  let project;
  try {
    project = validateProject(migrateProject(envelope.project));
  } catch {
    throw corrupt('The project content is invalid.', { reason: 'project' });
  }
  // W7-BackupRecovery: a file that passes detection must also be storable (ids, attachment names); otherwise it is not transferable.
  if (!PROJECT_ID_RE.test(project.id)) return { unknown: 'project-id' };
  if (project.chapters.some(chapter => chapter.scenes.some(scene => !SCENE_ID_RE.test(scene.id)))) return { unknown: 'scene-id' };
  // 'index' would name snapshots/index.json (state-manifest.mjs), so it is not a snapshot id here.
  if ((project.snapshots ?? []).some(snapshot => !SCENE_ID_RE.test(snapshot.id) || snapshot.id === 'index')) return { unknown: 'snapshot-id' };
  if (attachmentSources(project).some(source => !RESEARCH_PATH_RE.test(source))) return { unknown: 'attachment-name' };
  return {
    kind: name === PREVIOUS_NAME ? 'legacy-json-previous' : 'legacy-json-backup',
    bytes,
    envelope,
    project,
    schemaVersion,
    sourceName: name,
    mtime: stat.mtime,
  };
}

/**
 * W7-BackupRecovery: classifies one file without changing it (SCHNITTSTELLE §5). Returns { kind, reason?, schemaVersion?, version? }
 * with kind legacy-json-backup | legacy-json-previous | archive-v1 | archive-v2 | unknown. Rejections are thrown as StorageError.
 */
export async function detectLegacyFile(file, { signal } = {}) {
  const loaded = await loadLegacy(absoluteOf(file, 'file'), { signal });
  if (loaded.kind === 'archive') return { kind: `archive-v${loaded.formatVersion}`, version: loaded.formatVersion };
  if (loaded.unknown) return { kind: 'unknown', reason: loaded.unknown };
  return { kind: loaded.kind, schemaVersion: loaded.schemaVersion, version: loaded.envelope.version };
}

/** W7-BackupRecovery: the read-only summary of a legacy JSON backup (SCHNITTSTELLE §5). Archives and unknown files are refused. */
export async function previewLegacy(file, { signal } = {}) {
  const loaded = await loadLegacy(absoluteOf(file, 'file'), { signal });
  if (loaded.kind === 'archive') throw invalid('Archives have no legacy preview.', { kind: `archive-v${loaded.formatVersion}` });
  if (loaded.unknown) throw invalid('The file is not a legacy backup.', { reason: loaded.unknown });
  const { envelope, project } = loaded;
  const scenes = project.chapters.flatMap(chapter => chapter.scenes);
  return {
    title: project.title,
    version: envelope.version,
    schemaVersion: loaded.schemaVersion,
    createdAt: createdAtOf(loaded.sourceName, loaded.mtime),
    chapters: project.chapters.length,
    scenes: scenes.length,
    words: scenes.reduce((sum, scene) => sum + wordCount(blocksText(scene.blocks)), 0),
    embeddedSnapshots: snapshotCountOf(project),
    researchSources: attachmentSources(project).length,
    backupReason: typeof envelope.backupReason === 'string' ? envelope.backupReason : null,
  };
}

const idOf = file => createHash('sha256').update(file).digest('hex').slice(0, 32);

async function isRegularEntry(target) {
  const stat = await lstatOrNull(target);
  return stat !== null && stat.isFile() && !stat.isSymbolicLink();
}

// W7-BackupRecovery: candidates of one folder: project.previous.json and backups/<managed name>.json. Symlinks, other entries
// and subfolders are skipped; backups/ itself must be a plain folder (SCHNITTSTELLE §5).
async function candidatesIn(directory, signal) {
  const root = await lstatOrNull(directory);
  if (root === null || !root.isDirectory() || root.isSymbolicLink()) return [];
  const files = [];
  const previous = path.join(directory, PREVIOUS_NAME);
  if (await isRegularEntry(previous)) files.push(previous);
  const backups = path.join(directory, 'backups');
  const backupsStat = await lstatOrNull(backups);
  if (backupsStat !== null && backupsStat.isDirectory() && !backupsStat.isSymbolicLink()) {
    let names;
    try {
      names = await fs.readdir(backups);
    } catch (error) {
      throw toStorageError(error, 'list');
    }
    for (const name of names.sort()) {
      checkSignal(signal);
      if (!MANAGED_BACKUP_RE.test(name)) continue;
      const file = path.join(backups, name);
      if (await isRegularEntry(file)) files.push(file);
      if (files.length >= LEGACY_LIMITS.maxItems) break;
    }
  }
  return files;
}

function unknownItem(base, reason) {
  return { ...base, kind: 'unknown', projectId: null, title: null, version: null, schemaVersion: null, embeddedSnapshots: null, valid: false, reason };
}

async function inventoryItem(file, location, signal) {
  let stat;
  try {
    stat = await regularFileStat(file);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND') return null;
    throw error;
  }
  let digest;
  try {
    digest = await sha256OfFile(file);
  } catch (error) {
    // The file vanished between the listing and the hash: it is not a candidate any more.
    if (error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND') return null;
    throw error;
  }
  const base = { id: idOf(file), file, location, size: stat.size, sha256: digest, mtime: stat.mtime.toISOString() };
  let loaded;
  try {
    loaded = await loadLegacy(file, { signal });
  } catch (error) {
    if (!(error instanceof StorageError) || error.code === 'E_STORAGE_CANCELLED') throw error;
    return unknownItem(base, error.code);
  }
  // W7-BackupRecovery: archives are never listed as backups (DATENVERTRAG §7, D13); a renamed archive is not a legacy backup either.
  if (loaded.kind === 'archive') return null;
  if (loaded.unknown) return unknownItem(base, loaded.unknown);
  return {
    ...base,
    kind: loaded.kind,
    projectId: loaded.project.id,
    title: loaded.project.title,
    version: loaded.envelope.version,
    schemaVersion: loaded.schemaVersion,
    embeddedSnapshots: snapshotCountOf(loaded.project),
    valid: true,
  };
}

/**
 * W7-BackupRecovery: inventory of legacy backups in project and session folders (SCHNITTSTELLE §5, R-95). Read-only; a broken
 * candidate is listed with valid false and its reason, never dropped silently. Archives and the .draftbound extension are never listed.
 */
export async function inventoryLegacy({ projectDirectories = [], sessionDirectories = [], signal } = {}) {
  const sources = [
    ['project', directoryListOf(projectDirectories, 'projectDirectories')],
    ['session', directoryListOf(sessionDirectories, 'sessionDirectories')],
  ];
  const items = [];
  const seen = new Set();
  for (const [location, directories] of sources) {
    for (const directory of directories) {
      for (const file of await candidatesIn(directory, signal)) {
        checkSignal(signal);
        if (seen.has(file)) continue;
        seen.add(file);
        const item = await inventoryItem(file, location, signal);
        if (item !== null) items.push(item);
        if (items.length >= LEGACY_LIMITS.maxItems) return items;
      }
    }
  }
  return items;
}

// ---- backup location: backup-root.json, unit.json (DATENVERTRAG §5.1) ----

async function readOptionalRecord(file) {
  const stat = await lstatOrNull(file);
  if (stat === null) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw fail('E_STORAGE_UNSAFE_PATH', 'A managed file is not a regular file.');
  return readJsonFile(file, MAX_RECORD_BYTES);
}

function checkRecord(raw, format, label) {
  if (!isPlainObject(raw)) throw corrupt(`${label} is not an object.`);
  if (raw.format !== format) throw corrupt(`${label} has an unknown marker.`);
  if (raw.formatVersion !== 1) throw fail('E_STORAGE_UNSUPPORTED_VERSION', `${label} has an unsupported version.`);
}

async function ensureBackupRoot(root) {
  const stat = await lstatOrNull(root);
  if (stat === null) {
    try {
      await fs.mkdir(root, { recursive: true });
    } catch (error) {
      throw toStorageError(error, 'mkdir');
    }
  } else if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw fail('E_STORAGE_UNSAFE_PATH', 'The backup location is not a plain folder.');
  }
  const file = path.join(root, 'backup-root.json');
  const existing = await readOptionalRecord(file);
  if (existing !== null) {
    checkRecord(existing, 'draftbound-backup-root', 'backup-root.json');
    return;
  }
  const record = { format: 'draftbound-backup-root', formatVersion: 1, rootId: randomUUID(), createdAt: isoOf(Date.now()) };
  try {
    await writeFileAtomic(file, Buffer.from(JSON.stringify(record), 'utf8'), { tmpDir: root, exclusive: true });
  } catch (error) {
    // Created concurrently by another writer: accept it when it is valid.
    if (!(error instanceof StorageError) || error.code !== 'E_STORAGE_CONFLICT') throw error;
    checkRecord(await readOptionalRecord(file), 'draftbound-backup-root', 'backup-root.json');
  }
}

async function ensureUnit(unitDir, projectId, title) {
  const stat = await lstatOrNull(unitDir);
  if (stat === null) {
    try {
      await fs.mkdir(unitDir, { recursive: true });
    } catch (error) {
      throw toStorageError(error, 'mkdir');
    }
  } else if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw fail('E_STORAGE_UNSAFE_PATH', 'The project folder in the backup location is not a plain folder.');
  }
  const file = path.join(unitDir, 'unit.json');
  const check = raw => {
    checkRecord(raw, 'draftbound-backup-unit', 'unit.json');
    if (raw.projectId !== projectId) throw corrupt('unit.json belongs to another project.');
    if (raw.lastDailyDate !== null && (typeof raw.lastDailyDate !== 'string' || !DAY_RE.test(raw.lastDailyDate))) {
      throw corrupt('unit.json has an invalid lastDailyDate.');
    }
  };
  const existing = await readOptionalRecord(file);
  if (existing !== null) {
    check(existing);
    return;
  }
  // W7-BackupRecovery: lastDailyDate is null until the first daily backup of this project (open point for Opus, see BERICHT).
  const record = { format: 'draftbound-backup-unit', formatVersion: 1, projectId, lastKnownTitle: String(title).slice(0, 500), createdAt: isoOf(Date.now()), lastDailyDate: null };
  try {
    await writeFileAtomic(file, Buffer.from(JSON.stringify(record), 'utf8'), { tmpDir: unitDir, exclusive: true });
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== 'E_STORAGE_CONFLICT') throw error;
    check(await readOptionalRecord(file));
  }
}

// ---- legacy records: legacy/<id>.source.json and legacy/<id>.state.json ----

function validateBlobDescriptor(blob, maxChunks, label) {
  if (!isPlainObject(blob) || !Number.isSafeInteger(blob.size) || blob.size < 0 || typeof blob.sha256 !== 'string'
    || !HEX64_RE.test(blob.sha256) || !Array.isArray(blob.chunks)) {
    throw corrupt(`${label} blob descriptor is invalid.`);
  }
  if (blob.size > maxChunks * BLOB_CHUNK_BYTES || blob.chunks.length !== Math.ceil(blob.size / BLOB_CHUNK_BYTES)) {
    throw corrupt(`${label} blob size does not match its chunks.`);
  }
  for (const id of blob.chunks) {
    if (typeof id !== 'string' || !HEX64_RE.test(id)) throw corrupt(`${label} blob chunk id is invalid.`);
  }
}

function validateSourceRecord(raw, legacyId) {
  if (!isPlainObject(raw)) throw corrupt('The legacy source record is not an object.');
  for (const key of Object.keys(raw)) {
    if (!SOURCE_KEYS.includes(key)) throw corrupt('The legacy source record has an unknown field.', { field: key });
  }
  for (const key of SOURCE_KEYS) {
    if (raw[key] === undefined) throw corrupt('The legacy source record lacks a field.', { field: key });
  }
  checkRecord(raw, SOURCE_FORMAT, 'The legacy source record');
  if (raw.legacyId !== legacyId) throw corrupt('The legacy source record names another id.');
  if (typeof raw.stateId !== 'string' || !UUID_RE.test(raw.stateId)) throw corrupt('The legacy source record has an invalid state id.');
  if (typeof raw.sourceName !== 'string' || raw.sourceName.length === 0 || raw.sourceName.length > 260 || /[\\/\0]/.test(raw.sourceName)) {
    throw corrupt('The legacy source name is invalid.');
  }
  if (!SOURCE_KINDS.includes(raw.sourceKind)) throw corrupt('The legacy source kind is invalid.');
  if (!Number.isSafeInteger(raw.size) || raw.size < 0 || raw.size > LEGACY_LIMITS.maxJsonBytes) throw corrupt('The legacy source size is invalid.');
  if (typeof raw.sha256 !== 'string' || !HEX64_RE.test(raw.sha256)) throw corrupt('The legacy source hash is invalid.');
  validateBlobDescriptor(raw.blob, 5, 'The legacy source');
  if (raw.blob.size !== raw.size || raw.blob.sha256 !== raw.sha256) throw corrupt('The legacy source blob does not match its record.');
  if (typeof raw.importedAt !== 'string' || !ISO_RE.test(raw.importedAt)) throw corrupt('The legacy import time is invalid.');
  return raw;
}

async function readSourceRecord(dir, legacyId) {
  const raw = await readJsonFile(path.join(dir, `${legacyId}.source.json`), MAX_RECORD_BYTES);
  return validateSourceRecord(raw, legacyId);
}

async function manifestOf(dir, record) {
  try {
    const manifest = validateManifest(await readJsonFile(path.join(dir, `${record.legacyId}.state.json`), 32 * MiB));
    if (manifest.stateId !== record.stateId || manifest.kind !== 'legacy-import') return null;
    return manifest;
  } catch {
    return null;
  }
}

async function sourceIdsIn(dir) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw toStorageError(error, 'list');
  }
  const ids = [];
  for (const name of names.sort()) {
    const match = SOURCE_NAME_RE.exec(name);
    if (match) ids.push(match[1]);
  }
  return ids;
}

// W7-BackupRecovery: "already" requires a valid manifest and a stored original that verifies completely (B1): an existing
// state is never reported as transferred while its bytes are damaged or missing.
async function findTransferred(store, legacyDir, digest, signal) {
  for (const legacyId of await sourceIdsIn(legacyDir)) {
    let record;
    try {
      record = await readSourceRecord(legacyDir, legacyId);
    } catch {
      continue;
    }
    if (record.sha256 !== digest) continue;
    const manifest = await manifestOf(legacyDir, record);
    if (manifest === null) continue;
    try {
      const original = await readBlobBytes(store, record.blob, 'project-core', signal);
      if (sha256Of(original) !== digest) continue;
    } catch (error) {
      if (error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
      continue;
    }
    return { legacyId, stateId: record.stateId, incomplete: manifest.incomplete };
  }
  return null;
}

// ---- transfer ----

// W7-BackupRecovery: stores one buffer as a blob of 4 MiB chunks (DATENVERTRAG §2.3). Each chunk is written as a complete object
// file under the read contract `lease` (putObjectFile), so no collection can remove it before the manifest is published.
async function storeBlob(store, lease, extra, bytes, kind, signal) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += BLOB_CHUNK_BYTES) {
    checkSignal(signal);
    const piece = bytes.subarray(offset, Math.min(offset + BLOB_CHUNK_BYTES, bytes.length));
    const id = sha256Of(piece);
    const result = await store.putObjectFile(encodeObject(piece, { codec: chooseCodec({ kind }) }), { expectedId: id, protect: lease, signal });
    if (result.protect && result.protect !== lease) extra.push(result.protect);
    chunks.push(id);
  }
  return { size: bytes.length, sha256: sha256Of(bytes), chunks };
}

// W7-BackupRecovery: embedded snapshots (schema 2) go through a temporary snapshot store (importRecords with migratedFrom
// embedded-v2, then capture), and the index and body objects are copied under the read contract. The temporary store is removed.
async function storeSnapshots(store, lease, extra, records, { owner, projectId, isProcessAlive, signal }) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-legacy-')).catch(error => {
    throw toStorageError(error, 'mkdtemp');
  });
  let captured = null;
  try {
    const temp = new SnapshotStore(tempDir, { owner, projectId, isProcessAlive });
    const imported = await temp.importRecords(records, { origin: 'user', migratedFrom: MIGRATED_FROM_EMBEDDED });
    if (imported.conflicts.length > 0 || imported.imported !== records.length) {
      throw corrupt('The embedded snapshots collide with each other.', { reason: 'snapshot-ids' });
    }
    captured = await temp.capture({ owner, signal });
    if (captured.indexBlob === null) throw corrupt('The snapshot index is missing.', { reason: 'snapshot-index' });
    const source = new ObjectStore(path.join(tempDir, 'snapshots'), { create: false, hostId: owner.hostId, isProcessAlive });
    const copied = new Set();
    const copy = async id => {
      if (copied.has(id)) return;
      copied.add(id);
      const file = await source.readObjectFile(id, { signal });
      const result = await store.putObjectFile(file, { expectedId: id, protect: lease, signal });
      if (result.protect && result.protect !== lease) extra.push(result.protect);
    };
    for (const id of captured.indexBlob.chunks) await copy(id);
    const parts = [{ path: INDEX_PATH, kind: 'snapshot-index', size: captured.indexBlob.size, sha256: captured.indexBlob.sha256, chunks: [...captured.indexBlob.chunks] }];
    for await (const entry of temp.iterateEntries({ generation: captured.generation })) {
      for (const id of entry.body.chunks) await copy(id);
      parts.push({ path: `snapshots/${entry.id}.json`, kind: 'snapshot-body', size: entry.body.size, sha256: entry.body.sha256, chunks: [...entry.body.chunks] });
    }
    return { generation: captured.generation, parts };
  } finally {
    if (captured?.lease) await captured.lease.release().catch(() => {});
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function readBlobBytes(store, blob, kind, signal) {
  const pieces = [];
  for await (const piece of store.readBlob(blob, { kind, signal })) pieces.push(piece);
  return Buffer.concat(pieces, blob.size);
}

async function publishLegacy(legacyDir, legacyId, sourceRecord, manifest) {
  await fs.mkdir(legacyDir, { recursive: true });
  const sourceFile = path.join(legacyDir, `${legacyId}.source.json`);
  const stateFile = path.join(legacyDir, `${legacyId}.state.json`);
  await writeFileAtomic(sourceFile, Buffer.from(JSON.stringify(sourceRecord), 'utf8'), { tmpDir: legacyDir, exclusive: true });
  try {
    // The manifest comes last: a visible manifest means the state is complete.
    await writeFileAtomic(stateFile, Buffer.from(JSON.stringify(manifest), 'utf8'), { tmpDir: legacyDir, exclusive: true });
  } catch (error) {
    await fs.unlink(sourceFile).catch(() => {});
    throw error;
  }
}

async function removeOwnRecords(legacyDir, legacyId) {
  await fs.unlink(path.join(legacyDir, `${legacyId}.state.json`)).catch(() => {});
  await fs.unlink(path.join(legacyDir, `${legacyId}.source.json`)).catch(() => {});
}

// W7-BackupRecovery: read-back check before "transferred" (DATENVERTRAG §5.3 step 4; SCHNITTSTELLE §5 step 5): record and manifest
// are the ones written, the original blob is byte-identical to the file, the project rebuilds, and every snapshot body is readable.
async function verifyPublished({ store, legacyDir, legacyId, sourceRecord, manifest, bytes, projectV3, recordCount, signal }) {
  const source = await readSourceRecord(legacyDir, legacyId);
  if (!semanticEqual(source, sourceRecord)) throw corrupt('The stored source record differs from the written one.');
  const stored = validateManifest(await readJsonFile(path.join(legacyDir, `${legacyId}.state.json`), 32 * MiB));
  if (!semanticEqual(stored, manifest)) throw corrupt('The stored manifest differs from the written one.');
  const original = await readBlobBytes(store, source.blob, 'project-core', signal);
  if (!original.equals(bytes)) throw corrupt('The stored original is not byte-identical to the file.', { reason: 'original' });
  const byPath = new Map(stored.parts.map(part => [part.path, part]));
  const core = byPath.get(CORE_PATH);
  if (!core) throw corrupt('The manifest has no project core.');
  const coreBytes = await readBlobBytes(store, core, 'project-core', signal);
  const scenes = new Map();
  for (const part of stored.parts) {
    const match = SCENE_PATH_RE.exec(part.path);
    if (match) scenes.set(match[1], await readBlobBytes(store, part, 'scene-blocks', signal));
  }
  const rebuilt = assembleProject(coreBytes, scenes);
  if (!semanticEqual(rebuilt, projectV3)) throw corrupt('The stored project does not rebuild to its source.', { reason: 'rebuild' });
  const index = byPath.get(INDEX_PATH);
  let bodies = 0;
  if (index) {
    const indexJson = parseJsonBytes(await readBlobBytes(store, index, 'snapshot-index', signal));
    if (!isPlainObject(indexJson) || !Array.isArray(indexJson.entries) || indexJson.entries.length !== recordCount) {
      throw corrupt('The stored snapshot index is incomplete.', { reason: 'snapshots' });
    }
  }
  for (const part of stored.parts) {
    if (part.kind !== 'snapshot-body') continue;
    parseJsonBytes(await readBlobBytes(store, part, 'snapshot-body', signal));
    bodies += 1;
  }
  if (bodies !== recordCount) throw corrupt('Snapshot bodies are missing.', { reason: 'snapshots' });
}

/**
 * W7-BackupRecovery: transfers one legacy JSON backup into <backupRoot>/<projectId>/legacy/ (SCHNITTSTELLE §5; DATENVERTRAG §3.1,
 * §5.1; D13). The file is read only. Status `already` when a valid transfer with the same hash exists. The confirmation token is a
 * required field of at least 16 characters; the real confirmation is given by the main process. Errors are StorageError.
 */
export async function transferLegacy({ file, backupRoot, owner, isProcessAlive = isProcessAliveDefault, confirmToken, signal, app = DEFAULT_APP } = {}) {
  const source = absoluteOf(file, 'file');
  const root = absoluteOf(backupRoot, 'backupRoot');
  if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.', { field: 'owner' });
  if (typeof confirmToken !== 'string' || confirmToken.length < 16) throw invalid('confirmToken is required (at least 16 characters).', { field: 'confirmToken' });
  const appInfo = appInfoOf(app);
  checkSignal(signal);
  const loaded = await loadLegacy(source, { signal });
  if (loaded.kind === 'archive') throw invalid('Archives are not transferred as legacy backups.', { kind: `archive-v${loaded.formatVersion}` });
  if (loaded.unknown) throw invalid('The file is not a transferable legacy backup.', { reason: loaded.unknown });
  const { envelope, project, bytes, sourceName } = loaded;
  const projectId = project.id;
  const digest = sha256Of(bytes);
  const unitDir = path.join(root, projectId);
  const legacyDir = path.join(unitDir, 'legacy');
  await ensureBackupRoot(root);
  await ensureUnit(unitDir, projectId, project.title);
  const store = new ObjectStore(unitDir, { create: true, hostId: owner.hostId, isProcessAlive });
  await store.init();
  const existing = await findTransferred(store, legacyDir, digest, signal);
  if (existing !== null) return { status: 'already', legacyId: existing.legacyId, stateId: existing.stateId, sha256: digest, incomplete: existing.incomplete };

  const lease = await store.acquireLease({ states: [], objects: [], owner });
  const extra = [];
  let legacyId = null;
  try {
    checkSignal(signal);
    let migrated;
    try {
      migrated = externalizeSnapshots(envelope.project);
    } catch {
      throw corrupt('The project could not be migrated.', { reason: 'migration' });
    }
    const { projectV3, records } = migrated;
    const split = splitProject(projectV3);
    const original = await storeBlob(store, lease, extra, bytes, 'project-core', signal);
    const parts = [{ path: CORE_PATH, kind: 'project-core', ...(await storeBlob(store, lease, extra, split.core, 'project-core', signal)) }];
    for (const scene of split.scenes) {
      parts.push({ path: `project/scenes/${scene.sceneId}.blocks.json`, kind: 'scene-blocks', ...(await storeBlob(store, lease, extra, scene.bytes, 'scene-blocks', signal)) });
    }
    let snapshotGeneration = 0;
    if (records.length > 0) {
      const snapshots = await storeSnapshots(store, lease, extra, records, { owner, projectId, isProcessAlive, signal });
      parts.push(...snapshots.parts);
      snapshotGeneration = snapshots.generation;
    }
    // W7-BackupRecovery: attachment bytes were never part of a JSON backup (R-07): every research source is reported as missing.
    const incomplete = [...new Set(attachmentSources(projectV3))].map(item => ({ area: 'attachment', path: item, reason: 'missing' }));
    const sourceFields = { projectId, projectTitle: projectV3.title, projectRevision: envelope.version, schemaVersion: 3, seriesVersion: null, snapshotGeneration, profileHash: null };
    if (typeof projectV3.series?.id === 'string') {
      // W7-BackupRecovery: a JSON backup has no series version and no series bible. seriesVersion 0 marks "unknown" (open point for Opus).
      sourceFields.seriesId = projectV3.series.id;
      sourceFields.seriesVersion = 0;
      incomplete.push({ area: 'series', path: 'series/bible.json', reason: 'missing' });
    }
    const createdAt = isoOf(Date.now());
    const stateId = randomUUID();
    const manifest = buildManifest({
      stateId, backupId: randomUUID(), kind: 'legacy-import', reason: 'manual', createdAt, app: appInfo,
      source: sourceFields, optionalAreas: { profile: 'excluded' }, parts, incomplete,
    });
    legacyId = randomUUID();
    const sourceRecord = {
      format: SOURCE_FORMAT, formatVersion: 1, legacyId, stateId, sourceName, sourceKind: loaded.kind,
      size: bytes.length, sha256: digest, blob: original, importedAt: createdAt,
    };
    await store.withLock(() => publishLegacy(legacyDir, legacyId, sourceRecord, manifest), { timeoutMs: LOCK_TIMEOUT_MS });
    try {
      await verifyPublished({ store, legacyDir, legacyId, sourceRecord, manifest, bytes, projectV3, recordCount: records.length, signal });
    } catch (error) {
      await removeOwnRecords(legacyDir, legacyId);
      throw error;
    }
    return { status: 'transferred', legacyId, stateId, sha256: digest, incomplete: manifest.incomplete };
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw toStorageError(error, 'legacy-transfer');
  } finally {
    await lease.release().catch(() => {});
    for (const handle of extra) await handle.release().catch(() => {});
  }
}

/** W7-BackupRecovery: transferred legacy states of one project, newest first (SCHNITTSTELLE §5). Reads only. */
export async function listLegacy(backupRoot, projectId) {
  const unitDir = path.join(absoluteOf(backupRoot, 'backupRoot'), projectIdOf(projectId));
  const legacyDir = path.join(unitDir, 'legacy');
  const store = new ObjectStore(unitDir, { create: false });
  const entries = [];
  for (const legacyId of await sourceIdsIn(legacyDir)) {
    if (entries.length >= LEGACY_LIMITS.maxItems) break;
    let record = null;
    try {
      record = await readSourceRecord(legacyDir, legacyId);
    } catch {
      record = null;
    }
    if (record === null) {
      entries.push({ legacyId, stateId: null, sourceName: null, size: null, sha256: null, importedAt: null, valid: false });
      continue;
    }
    const manifest = await manifestOf(legacyDir, record);
    // W7-BackupRecovery: "valid" means a valid manifest and a stored original that verifies completely (same rule as "already").
    let valid = manifest !== null;
    if (valid) {
      try {
        valid = sha256Of(await readBlobBytes(store, record.blob, 'project-core')) === record.sha256;
      } catch {
        valid = false;
      }
    }
    entries.push({ legacyId, stateId: record.stateId, sourceName: record.sourceName, size: record.size, sha256: record.sha256, importedAt: record.importedAt, valid });
  }
  return entries.sort((a, b) => (b.importedAt ?? '').localeCompare(a.importedAt ?? '') || a.legacyId.localeCompare(b.legacyId));
}

/**
 * W7-BackupRecovery: returns the stored original byte for byte (SCHNITTSTELLE §5; R-95). The output is created exclusively; an existing
 * file is never replaced (E_STORAGE_CONFLICT). The bytes and their hash are checked before and after writing.
 */
export async function exportLegacyOriginal({ backupRoot, projectId, legacyId, outputFile, signal, programRoots } = {}) {
  const unitDir = path.join(absoluteOf(backupRoot, 'backupRoot'), projectIdOf(projectId));
  const id = uuidOf(legacyId, 'legacyId');
  const target = absoluteOf(outputFile, 'outputFile');
  checkSignal(signal);
  const record = await readSourceRecord(path.join(unitDir, 'legacy'), id);
  const store = new ObjectStore(unitDir, { create: false });
  const bytes = await readBlobBytes(store, record.blob, 'project-core', signal);
  if (bytes.length !== record.size || sha256Of(bytes) !== record.sha256) throw corrupt('The stored original does not match its record.', { reason: 'original' });
  await assertProgramBoundary(programRoots,[path.dirname(target),backupRoot]);
  await writeFileAtomic(target, bytes, { exclusive: true });
  let written;
  try {
    written = await fs.readFile(target);
  } catch (error) {
    throw toStorageError(error, 'read-export');
  }
  if (!written.equals(bytes)) {
    await assertProgramBoundary(programRoots,[path.dirname(target)]);
    await fs.unlink(target).catch(() => {});
    throw corrupt('The exported file differs from the original.', { reason: 'export' });
  }
  return { path: target, bytes: bytes.length, sha256: record.sha256 };
}
