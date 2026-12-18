// W7-BackupRecovery: storage locations in preferences.json (DATENVERTRAG §9.1–§9.3, §5.1, §6.2; SCHNITTSTELLE §11; R-10, R-34,
// R-50 … R-55, B7). Node only (main process, no Electron import), so the rules are testable. The preferences file is merged and
// written atomically (tmp, sync, rename); the installer handover (storage-location-choice.json) is consumed in the order of §9.2.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic, defaultFs } from '../storage/storage-error.mjs';
import { withPreferencesWriteLock } from '../storage/preferences-write-lock.mjs';
import { assertProgramBoundary } from '../storage/program-boundary.mjs';
import { checkRecoveryRoot } from '../storage/recovery-store.mjs';

export const STORAGE_SCHEMA_VERSION = 1;
export const STORAGE_AREAS = Object.freeze(['projects', 'backups', 'recovery', 'secondary']);
export const CHOICE_FILE = 'storage-location-choice.json';
export const CHOICE_MAX_BYTES = 16 * 1024;
export const MIRROR_FILE = 'storage-locations.ini';
export const BACKUP_FOLDER_NAME = '.draftbound-backups';
const RECOVERY_SEGMENTS = Object.freeze(['Draftbound', 'Recovery']);
const MAX_PATH_LENGTH = 4096;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const CLOUD_SEGMENT_RE = /^(onedrive|dropbox|google ?drive)/i;
const CHOICE_TOP_KEYS = Object.freeze(['schemaVersion', 'choiceId', 'createdAt', 'areas']);
const CHOICE_EXISTING = Object.freeze(['move', 'keep']);

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail = {}) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const opsOf = (fsOps = {}) => ({ ...defaultFs, rmdir: fs.rmdir, access: fs.access, ...fsOps });

/** W7-BackupRecovery: true for an absolute path text of plausible length without NUL bytes. */
export function isAbsoluteText(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PATH_LENGTH &&
    !value.includes('\0') &&
    path.isAbsolute(value)
  );
}

// Drive roots and share roots are never storage locations (R-54). Trailing separators do not count.
function trimSeparators(value) {
  return value.replace(/[\\/]+$/, '');
}

/** W7-BackupRecovery: true for a drive root (C:\), a share root (\\server\share) or the root of any other volume. */
export function isRootPath(value) {
  const root = path.parse(value).root;
  return trimSeparators(value) === trimSeparators(root);
}

function isUncText(value) {
  return /^(\\\\|\/\/)/.test(value);
}

function driveOf(value) {
  if (isUncText(value)) return `UNC:${trimSeparators(path.parse(value).root).toLowerCase()}`;
  return path.parse(value).root.toUpperCase();
}

function segmentsOf(value) {
  return value.split(/[\\/]+/).filter(Boolean);
}

function assertRootValue(value, label) {
  if (!isAbsoluteText(value) || isRootPath(value))
    throw invalid(`${label} must be an absolute folder path that is not a drive root.`, { reason: 'path' });
  return value;
}

/** W7-BackupRecovery: the default storage settings (DATENVERTRAG §9.1). */
export function defaultStorageSettings() {
  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    backupRoot: null,
    recoveryRoot: null,
    secondary: { enabled: false, root: null },
    installerChoiceFingerprint: null,
  };
}

/**
 * W7-BackupRecovery: strict validation of the `storage` object of preferences.json (DATENVERTRAG §9.1). Unknown keys are not
 * part of the result (the writer keeps them in the file); unknown or newer versions and invalid values are refused.
 */
export function validateStorageSettings(raw) {
  if (raw === undefined || raw === null) return defaultStorageSettings();
  if (!isPlainObject(raw)) throw invalid('storage settings must be an object.', { reason: 'type' });
  const version = raw.schemaVersion === undefined ? STORAGE_SCHEMA_VERSION : raw.schemaVersion;
  if (version !== STORAGE_SCHEMA_VERSION) {
    const newer = Number.isSafeInteger(version) && version > STORAGE_SCHEMA_VERSION;
    throw new StorageError(
      newer ? 'E_STORAGE_UNSUPPORTED_VERSION' : 'E_STORAGE_INVALID_INPUT',
      'Unsupported storage settings version.',
      { detail: { reason: 'schema-version' } }
    );
  }
  const nullableRoot = (value, label) => (value === undefined || value === null ? null : assertRootValue(value, label));
  const secondaryRaw =
    raw.secondary === undefined || raw.secondary === null ? { enabled: false, root: null } : raw.secondary;
  if (!isPlainObject(secondaryRaw)) throw invalid('storage.secondary must be an object.', { reason: 'type' });
  if (secondaryRaw.enabled !== undefined && typeof secondaryRaw.enabled !== 'boolean')
    throw invalid('storage.secondary.enabled must be a boolean.', { reason: 'type' });
  const secondaryRoot = nullableRoot(secondaryRaw.root, 'storage.secondary.root');
  const enabled = secondaryRaw.enabled === true;
  if (enabled && secondaryRoot === null)
    throw invalid('A second copy needs a target folder.', { reason: 'secondary-without-target' });
  let fingerprint = null;
  if (raw.installerChoiceFingerprint !== undefined && raw.installerChoiceFingerprint !== null) {
    if (typeof raw.installerChoiceFingerprint !== 'string' || !HEX64_RE.test(raw.installerChoiceFingerprint)) {
      throw invalid('installerChoiceFingerprint must be a SHA-256 hex digest.', { reason: 'fingerprint' });
    }
    fingerprint = raw.installerChoiceFingerprint;
  }
  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    backupRoot: nullableRoot(raw.backupRoot, 'storage.backupRoot'),
    recoveryRoot: nullableRoot(raw.recoveryRoot, 'storage.recoveryRoot'),
    secondary: { enabled, root: secondaryRoot },
    installerChoiceFingerprint: fingerprint,
  };
}

function resolveOptionsOf(options) {
  if (!isPlainObject(options)) throw invalid('options must be an object.');
  if (!isAbsoluteText(options.configDir)) throw invalid('configDir must be an absolute path.');
  for (const key of ['documentsDir', 'localAppData', 'installDir', 'tmpDir', 'libraryRoot']) {
    if (options[key] !== undefined && options[key] !== null && !isAbsoluteText(options[key]))
      throw invalid(`${key} must be an absolute path.`);
  }
  return options;
}

/**
 * W7-BackupRecovery: the concrete locations of the four areas (R-50). Every area shows a path; `isDefault` tells whether the
 * setting is the standard one. Projects follow `preferences.projectRoot`; main backups default to `<Bibliothek>\.draftbound-backups`;
 * recovery defaults to `%LOCALAPPDATA%\Draftbound\Recovery` with the fallback `<configDir>\Recovery`. A second copy is enabled
 * only with a target. `options.removableRoots` lists drive roots known to be removable (hint `removable`).
 */
export function resolveStorageSettings(preferences, options = {}) {
  const opts = resolveOptionsOf(options);
  const prefs = isPlainObject(preferences) ? preferences : {};
  const storage = validateStorageSettings(prefs.storage);
  const projectRoot = isAbsoluteText(prefs.projectRoot) && !isRootPath(prefs.projectRoot) ? prefs.projectRoot : null;
  const libraryPath =
    projectRoot ?? opts.libraryRoot ?? (opts.documentsDir ? path.join(opts.documentsDir, 'Draftbound') : null);
  if (libraryPath === null)
    throw invalid('libraryRoot or documentsDir is required to resolve the project folder.', { reason: 'no-library' });
  const backups = storage.backupRoot ?? path.join(libraryPath, BACKUP_FOLDER_NAME);
  const recovery =
    storage.recoveryRoot ??
    (opts.localAppData ? path.join(opts.localAppData, ...RECOVERY_SEGMENTS) : path.join(opts.configDir, 'Recovery'));
  const secondaryPath = storage.secondary.root;
  const hints = [];
  const removable = new Set(
    (Array.isArray(opts.removableRoots) ? opts.removableRoots : []).map((root) => driveOf(root))
  );
  const areaPaths = [
    ['projects', libraryPath],
    ['backups', backups],
    ['recovery', recovery],
  ];
  if (secondaryPath !== null) areaPaths.push(['secondary', secondaryPath]);
  for (const [area, value] of areaPaths) {
    for (const hint of hintsFor(value, { removable })) hints.push({ area, code: hint });
  }
  if (secondaryPath !== null && driveOf(secondaryPath) === driveOf(backups))
    hints.push({ area: 'secondary', code: 'same-drive' });
  return {
    projects: { path: libraryPath, isDefault: projectRoot === null },
    backups: { path: backups, isDefault: storage.backupRoot === null },
    recovery: { path: recovery, isDefault: storage.recoveryRoot === null },
    secondary: { enabled: storage.secondary.enabled && secondaryPath !== null, path: secondaryPath },
    hints,
  };
}

// Hints describe a folder; they never block it (DATENVERTRAG §5.7, E5). Codes are the closed list of the UI.
function hintsFor(value, { removable = new Set() } = {}) {
  const codes = [];
  if (isUncText(value)) codes.push('unc');
  else if (removable.has(driveOf(value))) codes.push('removable');
  if (segmentsOf(value).some((segment) => CLOUD_SEGMENT_RE.test(segment))) codes.push('cloud-sync');
  return codes;
}

/** W7-BackupRecovery: true when `child` is `parent` or lies below it (lexical; case-insensitive on Windows). */
export function isSameOrInside(child, parent) {
  const fold = (value) => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value));
  const rel = path.relative(fold(parent), fold(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// A link (symbolic link or junction) on the path itself makes the target unsafe; a missing part of the path is fine (R-54).
async function hasLinkOnPath(target, ops) {
  const parsed = path.parse(target);
  let current = parsed.root;
  for (const segment of segmentsOf(target.slice(parsed.root.length))) {
    current = path.join(current, segment);
    let stats;
    try {
      stats = await ops.lstat(current);
    } catch {
      return false;
    }
    if (stats.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * W7-BackupRecovery: checks one target folder for an area (R-10, R-34, R-54). Returns { ok, code?, hints, reason? } where code is
 * an E_STORAGE_ code (unsafe path, same target, invalid input, or the code of the recovery root check) and hints are [{ code }].
 * `resolved` (optional) gives the other current locations: resolved.backups.path (for the second copy) and resolved.secondary.
 */
export async function checkTargetPolicy(area, targetPath, resolved = {}, options = {}) {
  if (!STORAGE_AREAS.includes(area)) throw invalid('Unknown storage area.', { reason: 'area' });
  const ops = opsOf(options.fsOps);
  const hints = [];
  if (!isAbsoluteText(targetPath)) return { ok: false, code: 'E_STORAGE_INVALID_INPUT', hints, reason: 'path' };
  if (isRootPath(targetPath)) return { ok: false, code: 'E_STORAGE_UNSAFE_PATH', hints, reason: 'root' };
  try {
    await assertProgramBoundary(options.installDir, [targetPath], ops);
  } catch (error) {
    return { ok: false, code: error.code, hints, reason: error.detail?.reason };
  }
  if (await hasLinkOnPath(targetPath, ops)) return { ok: false, code: 'E_STORAGE_UNSAFE_PATH', hints, reason: 'link' };
  const primary = resolved?.backups?.path ?? null;
  const secondary = resolved?.secondary?.enabled ? (resolved?.secondary?.path ?? null) : null;
  if (
    area === 'secondary' &&
    primary !== null &&
    (isSameOrInside(targetPath, primary) || isSameOrInside(primary, targetPath))
  ) {
    return { ok: false, code: 'E_STORAGE_SAME_TARGET', hints, reason: 'same-target' };
  }
  if (
    area === 'backups' &&
    secondary !== null &&
    (isSameOrInside(targetPath, secondary) || isSameOrInside(secondary, targetPath))
  ) {
    return { ok: false, code: 'E_STORAGE_SAME_TARGET', hints, reason: 'same-target' };
  }
  if (area === 'recovery') {
    try {
      await checkRecoveryRoot(targetPath, {
        tmpDir: options.tmpDir ?? os.tmpdir(),
        installDir: options.installDir ?? null,
        create: false,
        fsOps: options.fsOps ?? {},
      });
    } catch (error) {
      if (error instanceof StorageError)
        return { ok: false, code: error.code, hints, reason: error.detail?.reason ?? 'recovery-root' };
      throw error;
    }
  }
  const removable = new Set(
    (Array.isArray(options.removableRoots) ? options.removableRoots : []).map((root) => driveOf(root))
  );
  for (const code of hintsFor(targetPath, { removable })) hints.push({ code });
  if (area === 'secondary' && primary !== null && driveOf(primary) === driveOf(targetPath) && !isUncText(targetPath))
    hints.push({ code: 'same-drive' });
  return { ok: true, hints };
}

/** W7-BackupRecovery: reads preferences.json. A missing file is an empty object; an unreadable file is never overwritten (E_STORAGE_CORRUPT). */
export async function readPreferencesFile(file, { fsOps = {} } = {}) {
  const ops = opsOf(fsOps);
  let text;
  try {
    text = await ops.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw toStorageError(error, 'read-preferences');
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw corrupt('preferences.json is not valid JSON; it was not changed.', { reason: 'preferences-unreadable' });
  }
  if (!isPlainObject(value))
    throw corrupt('preferences.json has no object at its root; it was not changed.', {
      reason: 'preferences-unreadable',
    });
  return value;
}

// Top-level keys are replaced by the patch; the storage object and its secondary entry are merged, so keys this version
// does not know stay in the file (R-51).
function mergePreferences(current, patch) {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'storage' && isPlainObject(value) && isPlainObject(current.storage)) {
      const storage = { ...current.storage, ...value };
      if (isPlainObject(value.secondary) && isPlainObject(current.storage.secondary))
        storage.secondary = { ...current.storage.secondary, ...value.secondary };
      next.storage = storage;
    } else {
      next[key] = value;
    }
  }
  return next;
}

/**
 * W7-BackupRecovery: merges `patch` into preferences.json and writes the result atomically (DATENVERTRAG §9.1; tmp, sync, rename;
 * B7). Known `storage` values of the patch are validated first. Returns the merged preferences.
 */
export async function writePreferencesAtomic(file, patch, { fsOps = {} } = {}) {
  if (!isAbsoluteText(file)) throw invalid('file must be an absolute path.');
  if (!isPlainObject(patch)) throw invalid('patch must be an object.');
  if (patch.storage !== undefined)
    validateStorageSettings(isPlainObject(patch.storage) ? { ...patch.storage } : patch.storage);
  return updatePreferencesAtomic(file, () => patch, { fsOps });
}

/**
 * W7-BackupRecovery: atomically updates preferences from the current file while holding its cross-process writer lock.
 * `transform` returns a patch, merged with the current document so unknown keys stay intact. Missing files start empty;
 * unreadable files fail closed and remain untouched.
 */
export async function updatePreferencesAtomic(file, transform, { fsOps = {} } = {}) {
  if (!isAbsoluteText(file)) throw invalid('file must be an absolute path.');
  if (typeof transform !== 'function') throw invalid('transform must be a function.');
  const ops = opsOf(fsOps);
  return withPreferencesWriteLock(
    file,
    async () => {
      const current = await readPreferencesFile(file, { fsOps: ops });
      const patch = await transform(current);
      if (!isPlainObject(patch)) throw invalid('The preferences transform must return an object.');
      if (patch.storage !== undefined)
        validateStorageSettings(isPlainObject(patch.storage) ? { ...patch.storage } : patch.storage);
      const merged = mergePreferences(current, patch);
      const bytes = Buffer.from(JSON.stringify(merged, null, 2), 'utf8');
      await writeFileAtomic(file, bytes, { tmpDir: path.dirname(file), fsOps: ops });
      return merged;
    },
    { fsOps: ops }
  );
}

/** W7-BackupRecovery: the display mirror for the installer (DATENVERTRAG §9.3): UTF-16 LE with BOM, CRLF lines. */
export function displayMirrorBytes(resolved) {
  const values = [resolved.projects.path, resolved.backups.path, resolved.recovery.path, resolved.secondary.path ?? ''];
  if (values.some((value) => /[\r\n\0]/.test(value)))
    throw invalid('Mirror values must not contain line breaks.', { reason: 'mirror-value' });
  const lines = [
    '[Storage]',
    'SchemaVersion=1',
    `ProjectRoot=${resolved.projects.path}`,
    `BackupRoot=${resolved.backups.path}`,
    `RecoveryRoot=${resolved.recovery.path}`,
    `SecondaryEnabled=${resolved.secondary.enabled ? 1 : 0}`,
    `SecondaryRoot=${resolved.secondary.path ?? ''}`,
  ];
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf16le')]);
}

/** W7-BackupRecovery: writes the display mirror atomically (DATENVERTRAG §9.3). The app never reads it back. */
export async function writeInstallerDisplayMirror(configDir, resolved, { fsOps = {} } = {}) {
  if (!isAbsoluteText(configDir)) throw invalid('configDir must be an absolute path.');
  await writeFileAtomic(path.join(configDir, MIRROR_FILE), displayMirrorBytes(resolved), {
    tmpDir: configDir,
    fsOps: opsOf(fsOps),
  });
}

function isInstantText(value) {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function parseChoiceArea(area, raw, label) {
  if (!isPlainObject(raw)) throw invalid(`${label} must be an object.`, { reason: 'choice' });
  if (area === 'secondary' && raw.enabled === false) {
    if (Object.keys(raw).sort().join(',') !== 'enabled')
      throw invalid(`${label} has unknown or invalid keys.`, { reason: 'choice' });
    return { enabled: false, path: null, existing: 'keep' };
  }
  if (!CHOICE_EXISTING.includes(raw.existing))
    throw invalid(`${label}.existing must be move or keep.`, { reason: 'choice' });
  if (area === 'secondary') {
    const keys = Object.keys(raw).sort().join(',');
    if (keys !== 'enabled,existing,path' || raw.enabled !== true)
      throw invalid(`${label} has unknown or invalid keys.`, { reason: 'choice' });
    if (!isAbsoluteText(raw.path)) throw invalid(`${label}.path must be absolute.`, { reason: 'choice' });
    return { enabled: true, path: raw.path, existing: raw.existing };
  }
  const keys = Object.keys(raw).sort().join(',');
  if (keys !== 'existing,path') throw invalid(`${label} has unknown keys.`, { reason: 'choice' });
  if (area === 'projects') {
    if (!isAbsoluteText(raw.path)) throw invalid(`${label}.path must be absolute.`, { reason: 'choice' });
    return { path: raw.path, existing: raw.existing };
  }
  if (raw.path !== null && !isAbsoluteText(raw.path))
    throw invalid(`${label}.path must be absolute or null.`, { reason: 'choice' });
  return { path: raw.path, existing: raw.existing };
}

/**
 * W7-BackupRecovery: strict check of an installer handover (DATENVERTRAG §9.2). Only changed areas are present; unknown keys
 * or invalid values refuse the whole file (E_STORAGE_INVALID_INPUT). Returns { choiceId, createdAt, areas }.
 */
export function parseStorageChoice(value) {
  if (!isPlainObject(value)) throw invalid('The storage choice must be an object.', { reason: 'choice' });
  if (Object.keys(value).sort().join(',') !== [...CHOICE_TOP_KEYS].sort().join(','))
    throw invalid('The storage choice has unknown keys.', { reason: 'choice' });
  if (value.schemaVersion !== 1) {
    const newer = Number.isSafeInteger(value.schemaVersion) && value.schemaVersion > 1;
    throw new StorageError(
      newer ? 'E_STORAGE_UNSUPPORTED_VERSION' : 'E_STORAGE_INVALID_INPUT',
      'Unsupported storage choice version.',
      { detail: { reason: 'schema-version' } }
    );
  }
  if (typeof value.choiceId !== 'string' || !UUID_RE.test(value.choiceId))
    throw invalid('choiceId must be a UUID.', { reason: 'choice' });
  if (!isInstantText(value.createdAt)) throw invalid('createdAt must be an ISO time.', { reason: 'choice' });
  if (!isPlainObject(value.areas)) throw invalid('areas must be an object.', { reason: 'choice' });
  const names = Object.keys(value.areas);
  if (names.length === 0 || names.some((name) => !STORAGE_AREAS.includes(name)))
    throw invalid('areas contains unknown areas.', { reason: 'choice' });
  const areas = {};
  for (const name of names) areas[name] = parseChoiceArea(name, value.areas[name], `areas.${name}`);
  return { choiceId: value.choiceId, createdAt: value.createdAt, areas };
}

function sameFolder(a, b) {
  return a !== null && b !== null && isSameOrInside(a, b) && isSameOrInside(b, a);
}

async function unlinkQuietly(ops, file) {
  try {
    await ops.unlink(file);
  } catch (error) {
    if (error?.code !== 'ENOENT') return false;
  }
  return true;
}

// Path-level codes block a keep ("Nur zukünftig") as well; the others only a move ("Mitverschieben").
const KEEP_BLOCKING_CODES = Object.freeze(['same-target', 'overlap', 'unsafe-path', 'permission', 'open-migration']);

async function defaultPlanStep(args) {
  const { planChange } = await import('../storage/location-migration.mjs');
  return planChange(args);
}

/**
 * W7-BackupRecovery: consumes a pending installer handover (DATENVERTRAG §9.2, B7). Order: read and check the file, fingerprint
 * SHA-256(content + mtime); the same fingerprint as preferences.storage.installerChoiceFingerprint only removes the file;
 * otherwise the complete plan is written as the journal (storage-migration.json), the fingerprint is written (quittung), then the
 * file is removed. The migration itself runs afterwards (resumePending). A refused file is removed and changes nothing (except
 * a locked file, which stays). An open journal keeps the file for the next start.
 * Returns { preferences, plan|null, notice|null }.
 */
export async function consumePendingStorageChoice({
  configDir,
  preferences = {},
  writePreferences = null,
  writeMigrationPlan = null,
  resolveOptions = {},
  planContext = {},
  planStep = defaultPlanStep,
  fsOps = {},
  journalFile = null,
} = {}) {
  if (!isAbsoluteText(configDir)) throw invalid('configDir must be an absolute path.');
  const ops = opsOf(fsOps);
  const file = path.join(configDir, CHOICE_FILE);
  const journal = journalFile ?? path.join(configDir, 'storage-migration.json');
  const preferenceFile = path.join(configDir, 'preferences.json');
  // Defaults: the journal is published exclusively (an open journal is never replaced) and the receipt is an atomic merge.
  const storeReceipt =
    typeof writePreferences === 'function'
      ? writePreferences
      : (patch) => writePreferencesAtomic(preferenceFile, patch, { fsOps: ops });
  const storeJournal =
    typeof writeMigrationPlan === 'function'
      ? writeMigrationPlan
      : (document) =>
          writeFileAtomic(journal, Buffer.from(JSON.stringify(document), 'utf8'), {
            tmpDir: configDir,
            exclusive: true,
            fsOps: ops,
          });
  let stats;
  try {
    stats = await ops.stat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return { preferences, plan: null, notice: null };
    return { preferences, plan: null, notice: { code: 'unreadable' } };
  }
  if (stats.size > CHOICE_MAX_BYTES) {
    await unlinkQuietly(ops, file);
    return { preferences, plan: null, notice: { code: 'invalid' } };
  }
  let bytes;
  try {
    bytes = await ops.readFile(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return { preferences, plan: null, notice: null };
    return { preferences, plan: null, notice: { code: 'unreadable' } };
  }
  if (bytes.length > CHOICE_MAX_BYTES) {
    await unlinkQuietly(ops, file);
    return { preferences, plan: null, notice: { code: 'invalid' } };
  }
  const fingerprint = createHash('sha256').update(bytes).update(String(stats.mtimeMs)).digest('hex');
  const storedFingerprint = isPlainObject(preferences.storage)
    ? (preferences.storage.installerChoiceFingerprint ?? null)
    : null;
  if (storedFingerprint === fingerprint) {
    await unlinkQuietly(ops, file);
    return { preferences, plan: null, notice: { code: 'already-applied' } };
  }
  let choice;
  try {
    choice = parseStorageChoice(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    await unlinkQuietly(ops, file);
    return { preferences, plan: null, notice: { code: 'invalid' } };
  }
  try {
    await ops.stat(journal);
    return { preferences, plan: null, notice: { code: 'waiting' } };
  } catch (error) {
    if (error?.code !== 'ENOENT') return { preferences, plan: null, notice: { code: 'waiting' } };
  }
  const options = { configDir, ...resolveOptions };
  const current = resolveStorageSettings(preferences, options);
  // A blocked installer proposal remains intact. Do not consume a fingerprint or
  // start a partial move if a later area is unsafe.
  const proposed = { ...preferences, storage: { ...preferences.storage } };
  for (const [area, item] of Object.entries(choice.areas)) {
    if (area === 'projects') proposed.projectRoot = item.path;
    else if (area === 'secondary') proposed.storage.secondary = { enabled: item.enabled, root: item.path ?? null };
    else proposed.storage[areaKey(area)] = item.path;
  }
  const effective = resolveStorageSettings(proposed, options);
  await assertProgramBoundary(options.programRoots ?? options.installDir,
    STORAGE_AREAS.flatMap(area => [current[area].path, effective[area].path]), ops);
  const steps = [];
  for (const area of STORAGE_AREAS) {
    const wanted = choice.areas[area];
    if (wanted === undefined) continue;
    const before = current[area];
    if (area === 'secondary' && wanted.enabled === false) {
      if (!before.enabled || before.path === null) continue;
      // Disabling a second copy only changes its enabled flag; the selected target and its files remain in place.
      steps.push({
        area,
        from: before.path,
        to: before.path,
        mode: 'keep',
        state: 'planned',
        setting: null,
        sourceManifestHash: null,
        detail: null,
      });
      continue;
    }
    const setting = wanted.path;
    const to =
      setting ??
      resolveStorageSettings(
        {
          ...preferences,
          storage: { ...(isPlainObject(preferences.storage) ? preferences.storage : {}), [areaKey(area)]: null },
        },
        options
      )[area].path;
    if (area === 'secondary') {
      if (before.enabled && before.path !== null && sameFolder(before.path, to)) continue;
    } else if (sameFolder(before.path, to)) {
      continue;
    }
    const from = area === 'secondary' && sameFolder(before.path, to) ? null : before.path;
    const mode = from === null ? 'keep' : wanted.existing;
    let plan;
    try {
      plan = await planStep({ area, from, to, context: { ...planContext, journalFile: journal, mode } });
    } catch (error) {
      if (error?.code === 'E_STORAGE_BUSY') return { preferences, plan: null, notice: { code: 'busy' } };
      await unlinkQuietly(ops, file);
      return {
        preferences,
        plan: null,
        notice: { code: 'conflict', area, reason: error?.detail?.reason ?? error?.code ?? 'error' },
      };
    }
    const blocking = (plan.move?.conflicts ?? []).filter(
      (conflict) => mode === 'move' || KEEP_BLOCKING_CODES.includes(conflict.code)
    );
    if (blocking.length > 0) {
      await unlinkQuietly(ops, file);
      return { preferences, plan: null, notice: { code: 'conflict', area, reason: blocking[0].code } };
    }
    steps.push({ area, from, to, mode, state: 'planned', setting, sourceManifestHash: null, detail: null });
  }
  let written = null;
  if (steps.length > 0) {
    const document = {
      format: 'draftbound-storage-migration',
      formatVersion: 1,
      migrationId: randomUUID(),
      createdAt: new Date().toISOString(),
      source: 'installer',
      choiceFingerprint: fingerprint,
      steps,
    };
    await storeJournal(document);
    written = document;
  }
  const merged = await storeReceipt({ storage: { installerChoiceFingerprint: fingerprint } });
  const next = isPlainObject(merged)
    ? merged
    : {
        ...preferences,
        storage: {
          ...(isPlainObject(preferences.storage) ? preferences.storage : {}),
          installerChoiceFingerprint: fingerprint,
        },
      };
  await unlinkQuietly(ops, file);
  return { preferences: next, plan: written, notice: null };
}

// Only backups and recovery can be standard (null) settings; projects and the second copy always name a folder.
function areaKey(area) {
  if (area === 'backups') return 'backupRoot';
  if (area === 'recovery') return 'recoveryRoot';
  throw invalid('Only backups and recovery have a standard setting.', { reason: 'area' });
}
