// W7-BackupRecovery N-R1: series drafts of a crash-recovery session (SCHNITTSTELLE §7, §13; DATENVERTRAG §6.3, §6.4).
// Runs in the storage worker. The drafts come from the journal (RecoveryStore.materialize). Previews return bounded sections;
// a restore writes the series world with the file protocol of series.mjs (lock, temporary file, sync, rename). Large content
// never leaves the worker: the main process receives counts, sections and the result of the binding checks.
//
// Binding: source seriesId, journal generation (lastSeq of the session), draft base version and a content hash over title, world,
// relationships and the draft base version. merge-into additionally compares the target version and needs a confirmation from the
// main process. A logical operation id derived from the source generation and content makes retries stable across UI/process restarts.
//
// Safety copy (merge-into): <backup root>/serien-sicherheitskopien/<targetSeriesId>/<targetSeriesId>--<stamp>--<hash>.series.json.
// It lies outside the world folder, is verified by hash before the target is written, and is never rotated or deleted here.
//
// Cancellation: checked before every write. Before the commit a cancelled restore leaves nothing behind (an own new safety copy or
// an own empty world folder is removed again). After the commit the step is atomic and the cancellation has no effect.
//
// Quittung (DATENVERTRAG §6.3, §6.4): this module never writes a saved mark. The main process acknowledges the track after the
// write: a merge into the origin world with recovery.markSeriesSaved (the real version), every other write with the additive
// journal record series-restored (W7-BackupRecovery N-R1, O-1), which names the restored world.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { StorageError } from './storage-error.mjs';
import {
  validateSeries, normalizeBible, safeId, ensureDirectory, assertNoSymlinkComponents, withLock,
  writeSeriesFileDirect, writeSeriesBytesDirect,
} from '../series.mjs';

export const SERIES_PREVIEW_FORMAT = 'draftbound-series-preview';
export const SERIES_PREVIEW_FORMAT_VERSION = 1;
export const SERIES_RESTORE_LIMITS = Object.freeze({ maxPageSize: 100, maxTextChars: 2000, maxBookItems: 100, maxSeriesBytes: 32 * 1024 * 1024 });
export const SERIES_SAFETY_DIRECTORY = 'serien-sicherheitskopien';

const SERIES_DIRECTORY = '.draftbound-series';
const SOURCE_SERIES_ID_RE = /^[\w.-]{1,200}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,100}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const SAFETY_SUFFIX = '.series.json';
const MAX_TITLE_CHARS = 500;
const RESTORED_SUFFIX = ' (wiederhergestellt)';
const MODES = Object.freeze(['new-world', 'merge-into']);

const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const conflict = (message, detail = {}) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const notFound = (message, detail = {}) => new StorageError('E_STORAGE_NOT_FOUND', message, { detail });
const corrupt = (message, detail = {}) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const unavailable = (message, detail = {}) => new StorageError('E_STORAGE_UNAVAILABLE', message, { detail });
const cancelled = (reason) => new StorageError('E_STORAGE_CANCELLED', 'The restore was cancelled before it changed anything.', { detail: { reason } });
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const truncated = (value, max) => typeof value === 'string' && value.length > max;

/** Stable JSON text (sorted keys) for hashes and comparisons. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

/** Content hash of a series draft: title, world, relationships and the draft base version (DATENVERTRAG §6.3). */
export function contentHashOf({ baseSeriesVersion = null, title = '', world, relationships }) {
  return sha256(Buffer.from(canonicalJson({ baseSeriesVersion, title, world, relationships }), 'utf8'));
}

function operationHashOf({ recoveryId, seriesId, seriesGeneration, contentHash, mode, targetSeriesId }) {
  // The operation must have the same identity after a process restart and a new UI request id. The whole journal position is
  // intentionally excluded: an unrelated track can append a record without changing this series draft or its generation.
  return sha256(Buffer.from(canonicalJson([recoveryId, seriesId, seriesGeneration, contentHash, mode, targetSeriesId]), 'utf8'));
}

const sameBible = (a, b) => canonicalJson({ world: a.world, relationships: a.relationships })
  === canonicalJson({ world: b.world, relationships: b.relationships });

/** Stops the operation when it was cancelled; used before every write. */
function checkpoint(signal, reason) {
  if (signal?.aborted) throw cancelled(reason);
}

// ---- the draft of one series track ----

// The series generation comes from the table seriesGenerations of RecoveryStore.materialize (W7-BackupRecovery N-R1, V-RS1); null while it is absent.
function generationOf(materialized, seriesId) {
  const table = isPlainObject(materialized.seriesGenerations) ? materialized.seriesGenerations : {};
  return Object.hasOwn(table, seriesId) && isCount(table[seriesId]) ? table[seriesId] : null;
}

async function draftOf({ store, recoveryId, seriesId, signal }) {
  const materialized = await store.materialize(recoveryId, { signal });
  if (!isCount(materialized?.lastSeq)) throw unavailable('Die Journalposition ist unbekannt.', { reason: 'journal-position' });
  const entry = Array.isArray(materialized?.series) ? materialized.series.find(item => item?.seriesId === seriesId) : undefined;
  if (!entry) throw notFound('Der Serienentwurf ist in dieser Wiederherstellung nicht (mehr) offen.', { reason: 'not-open' });
  if (!isPlainObject(entry.value)) throw corrupt('Der Serienentwurf ist unvollständig.', { reason: 'draft-value' });
  let bible;
  try {
    bible = normalizeBible(entry.value.world, entry.value.relationships);
  } catch {
    throw corrupt('Der Serienentwurf ist ungültig.', { reason: 'draft-invalid' });
  }
  const title = typeof entry.value.title === 'string' ? entry.value.title.trim().slice(0, MAX_TITLE_CHARS) : '';
  const baseSeriesVersion = isCount(entry.baseSeriesVersion) ? entry.baseSeriesVersion : null;
  return {
    // The journal generation of the binding is the journal position of the session (lastSeq). It is stricter than the series
    // generation: any journaled change of the session makes an earlier preview stale.
    journalGeneration: materialized.lastSeq,
    seriesGeneration: generationOf(materialized, seriesId),
    baseSeriesVersion, title, world: bible.world, relationships: bible.relationships,
    contentHash: contentHashOf({ baseSeriesVersion, title, world: bible.world, relationships: bible.relationships }),
  };
}

// ---- library paths (the same checks as SeriesLibrary) ----

function absoluteChecked(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) {
    throw invalid(`${label} must be an absolute path.`, { reason: label });
  }
  return value;
}

async function seriesRootOf(libraryRoot, { create }) {
  const root = create ? await ensureDirectory(libraryRoot) : await assertNoSymlinkComponents(libraryRoot);
  const seriesRoot = path.join(root, SERIES_DIRECTORY);
  if (create) return ensureDirectory(seriesRoot);
  try {
    await assertNoSymlinkComponents(seriesRoot, { allowMissing: false });
    const stat = await fs.lstat(seriesRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable('Der Serienordner ist kein sicherer Ordner.', { reason: 'series-root' });
    return await fs.realpath(seriesRoot);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function seriesIdChecked(value) {
  try {
    return safeId(value);
  } catch {
    throw invalid('The series id is invalid.', { reason: 'series-id' });
  }
}

async function worldDirectoryOf(seriesRoot, seriesId) {
  const id = seriesIdChecked(seriesId);
  const directory = path.join(seriesRoot, id);
  try {
    await assertNoSymlinkComponents(directory, { allowMissing: false });
  } catch (error) {
    if (error?.code === 'ENOENT') throw notFound('Die Zielserie wurde nicht gefunden.', { reason: 'target-missing' });
    throw error;
  }
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable('Der Serienordner ist kein sicherer Ordner.', { reason: 'world-directory' });
  return directory;
}

/** Reads and validates series.json of one world; the bytes are kept for the verified safety copy. */
async function readWorld(directory, seriesId) {
  const filename = path.join(directory, 'series.json');
  try {
    await assertNoSymlinkComponents(filename, { allowMissing: false });
  } catch (error) {
    if (error?.code === 'ENOENT') throw notFound('Die Serienwelt hat keine series.json.', { reason: 'world-file' });
    throw error;
  }
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) throw corrupt('series.json muss eine normale Datei sein.', { reason: 'world-file' });
  if (stat.size > SERIES_RESTORE_LIMITS.maxSeriesBytes) throw corrupt('Die Serienbibel überschreitet das Größenlimit.', { reason: 'size' });
  const bytes = await fs.readFile(filename);
  let series;
  try {
    series = validateSeries(JSON.parse(bytes.toString('utf8')), seriesId);
  } catch {
    throw corrupt('series.json ist ungültig.', { reason: 'world-invalid' });
  }
  return { bytes, series };
}

async function exists(file) {
  return fs.lstat(file).then(() => true, () => false);
}

// ---- safety copies (outside the world folder, in the library backup root) ----

/** The folder of the safety copies of one target world; the names of the backup root itself stay untouched. */
async function safetyFolderOf(safetyRoot, targetSeriesId) {
  const base = await ensureDirectory(absoluteChecked(safetyRoot, 'safetyRoot'));
  const folder = await ensureDirectory(path.join(base, SERIES_SAFETY_DIRECTORY));
  return ensureDirectory(path.join(folder, seriesIdChecked(targetSeriesId)));
}

/** A safety copy of this logical operation: its name ends with the operation hash (12 characters). Read only, creates nothing. */
async function findSafetyCopy(folder, hash12) {
  const names = (await fs.readdir(folder).catch(() => [])).filter(name => name.endsWith(`--${hash12}${SAFETY_SUFFIX}`)).sort();
  return names.length > 0 ? names[0] : null;
}

function safetyStamp(now) {
  return now.toISOString().replace(/[-:.]/g, '');
}

/**
 * Byte copy of the target world before it is replaced (Pflichtsicherung). A copy of this request is reused only when it has the
 * same bytes; a different copy of the same operation is refused. The new copy is verified by hash before the caller writes.
 */
async function ensureSafetyCopy({ safetyRoot, targetSeriesId, hash12, bytes, now }) {
  const folder = await safetyFolderOf(safetyRoot, targetSeriesId);
  const digest = sha256(bytes);
  const found = await findSafetyCopy(folder, hash12);
  if (found !== null) {
    if (sha256(await fs.readFile(path.join(folder, found))) !== digest) {
      throw conflict('Eine vorhandene Sicherung dieses Vorgangs passt nicht zum Stand der Zielserie.', { reason: 'safety-copy' });
    }
    return { file: found, folder, created: false, sha256: digest };
  }
  const file = `${targetSeriesId}--${safetyStamp(now)}--${hash12}${SAFETY_SUFFIX}`;
  await writeSeriesBytesDirect(path.join(folder, file), bytes, { exclusive: true });
  if (sha256(await fs.readFile(path.join(folder, file))) !== digest) {
    await fs.rm(path.join(folder, file), { force: true }).catch(() => {});
    throw unavailable('Die Sicherung der Zielserie konnte nicht geprüft werden.', { reason: 'safety-copy' });
  }
  return { file, folder, created: true, sha256: digest };
}

// ---- writes ----

/** Copy: a new world with an operation-derived id. A repeated logical operation finds the same world and writes nothing. */
async function createWorld({ libraryRoot, draft, operationHash, signal, beforeWrite }) {
  const seriesRoot = await seriesRootOf(libraryRoot, { create: true });
  const id = `sr-${operationHash.slice(0, 24)}`;
  const directory = path.join(seriesRoot, id);
  const title = `${draft.title || 'Serie'}${RESTORED_SUFFIX}`.slice(0, MAX_TITLE_CHARS);
  const series = validateSeries({ schemaVersion: 1, id, title, version: 0, world: draft.world, relationships: draft.relationships, books: [] }, id);
  checkpoint(signal, 'before-create');
  beforeWrite();
  let madeDirectory = false;
  try {
    await fs.mkdir(directory, { recursive: false });
    madeDirectory = true;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  let created = false;
  try {
    checkpoint(signal, 'before-create');
    await writeSeriesFileDirect(path.join(directory, 'series.json'), series, { exclusive: true });
    created = true;
  } catch (error) {
    // Nothing of this logical operation is in the folder yet: an empty folder is removed again.
    if (madeDirectory) await fs.rmdir(directory).catch(() => {});
    if (error?.code !== 'EEXIST') throw error;
  }
  const stored = await readWorld(directory, id);
  if (!sameBible(stored.series, series) || stored.series.title !== series.title) {
    throw conflict('Die vorhandene Welt dieser Wiederherstellung hat einen anderen Inhalt.', { reason: 'world-exists' });
  }
  return { targetSeriesId: id, created, version: stored.series.version, safetyCopy: null };
}

/** Merge: replaces world and relationships of an existing world (title and books stay). Needs the confirmation of the main process. */
async function mergeWorld({ libraryRoot, safetyRoot, draft, targetSeriesId, baseSeriesVersion, operationHash, signal, now, beforeWrite }) {
  const seriesRoot = await seriesRootOf(libraryRoot, { create: false });
  if (!seriesRoot) throw notFound('Die lokale Serienbibliothek wurde nicht gefunden.', { reason: 'library' });
  const directory = await worldDirectoryOf(seriesRoot, targetSeriesId);
  const hash12 = operationHash.slice(0, 12);
  return withLock(directory, async () => {
    const current = await readWorld(directory, targetSeriesId);
    const safetyFolder = path.join(absoluteChecked(safetyRoot, 'safetyRoot'), SERIES_SAFETY_DIRECTORY, targetSeriesId);
    const earlier = await findSafetyCopy(safetyFolder, hash12);
    if (earlier !== null) {
      // The safety copy records the target version before the first attempt. Compare against its exact expected post-write
      // state, so a fresh preview can safely retry after the target version has already advanced.
      const copyBytes = await fs.readFile(path.join(safetyFolder, earlier));
      let before;
      try {
        before = validateSeries(JSON.parse(copyBytes.toString('utf8')), targetSeriesId);
      } catch {
        throw corrupt('Die vorhandene Sicherung der Zielserie ist ungültig.', { reason: 'safety-copy' });
      }
      const expected = validateSeries({
        ...before, version: before.version + 1, world: draft.world, relationships: draft.relationships,
      }, targetSeriesId);
      if (canonicalJson(current.series) === canonicalJson(expected)) {
        // A previous attempt committed exactly this world; only the acknowledgement may still be missing.
        return { targetSeriesId, created: false, version: current.series.version, safetyCopy: safetyInfo(targetSeriesId, earlier, sha256(copyBytes)) };
      }
    }
    if (current.series.version !== baseSeriesVersion) {
      throw conflict('Die Zielserie hat sich seit der Vorschau geändert.', { reason: 'target-version', current: current.series.version });
    }
    checkpoint(signal, 'before-safety-copy');
    beforeWrite();
    const copy = await ensureSafetyCopy({ safetyRoot, targetSeriesId, hash12, bytes: current.bytes, now });
    try {
      checkpoint(signal, 'before-commit');
    } catch (error) {
      if (copy.created) await fs.rm(path.join(copy.folder, copy.file), { force: true }).catch(() => {});
      throw error;
    }
    const next = validateSeries({ ...current.series, version: current.series.version + 1, world: draft.world, relationships: draft.relationships }, targetSeriesId);
    // The commit: from here on nothing is cancelled any more.
    await writeSeriesFileDirect(path.join(directory, 'series.previous.json'), current.series);
    await writeSeriesFileDirect(path.join(directory, 'series.json'), next);
    const stored = await readWorld(directory, targetSeriesId);
    if (stored.series.version !== next.version || !sameBible(stored.series, next)) {
      throw corrupt('Die geschriebene Serienwelt stimmt nicht mit dem Entwurf überein.', { reason: 'verify' });
    }
    return { targetSeriesId, created: false, version: next.version, safetyCopy: safetyInfo(targetSeriesId, copy.file, copy.sha256) };
  });
}

function safetyInfo(targetSeriesId, file, digest) {
  return { location: 'library-backup', relative: `${SERIES_SAFETY_DIRECTORY}/${targetSeriesId}/${file}`, sha256: digest };
}

// ---- operations of the worker ----

/**
 * Restores one open series draft (SCHNITTSTELLE §13). Checks the binding first; nothing is written unless every check passes.
 * Returns { state, targetSeriesId, created, version, safetyCopy, contentHash, seriesGeneration }. The caller acknowledges the track.
 */
export async function restoreSeriesDraft({
  store, libraryRoot, safetyRoot = null, recoveryId, seriesId, journalGeneration, baseSeriesVersion = null, contentHash, mode,
  targetSeriesId = null, confirmed = false, requestId, signal, now = new Date(),
}) {
  if (typeof seriesId !== 'string' || !SOURCE_SERIES_ID_RE.test(seriesId)) throw invalid('seriesId is invalid.', { reason: 'series-id' });
  if (!isCount(journalGeneration)) throw invalid('journalGeneration must be a non-negative integer.', { reason: 'generation' });
  if (baseSeriesVersion !== null && !isCount(baseSeriesVersion)) throw invalid('baseSeriesVersion is invalid.', { reason: 'base-version' });
  if (typeof contentHash !== 'string' || !HEX64_RE.test(contentHash)) throw invalid('contentHash is invalid.', { reason: 'content-hash' });
  if (!MODES.includes(mode)) throw invalid('mode must be new-world or merge-into.', { reason: 'mode' });
  if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) throw invalid('requestId is invalid.', { reason: 'request-id' });
  if (mode === 'merge-into') {
    if (typeof targetSeriesId !== 'string') throw invalid('merge-into needs a targetSeriesId.', { reason: 'target' });
    seriesIdChecked(targetSeriesId);
    if (!isCount(baseSeriesVersion)) throw invalid('merge-into needs the current version of the target.', { reason: 'target-version' });
    if (confirmed !== true) throw conflict('Das Ersetzen einer Serienwelt braucht eine Bestätigung.', { reason: 'confirmation' });
    absoluteChecked(safetyRoot, 'safetyRoot');
  } else if (targetSeriesId !== null) {
    throw invalid('targetSeriesId is only used with merge-into.', { reason: 'target' });
  }
  checkpoint(signal, 'before-start');
  const draft = await draftOf({ store, recoveryId, seriesId, signal });
  if (draft.journalGeneration !== journalGeneration) throw conflict('Der Serienentwurf hat sich seit der Vorschau geändert.', { reason: 'journal-generation' });
  if (draft.contentHash !== contentHash) throw conflict('Der Inhalt des Serienentwurfs hat sich seit der Vorschau geändert.', { reason: 'content-hash' });
  const libraryPath = absoluteChecked(libraryRoot, 'libraryRoot');
  // Everything the acknowledgement needs is checked before the first write (fail before commit).
  const toOrigin = mode === 'merge-into' && targetSeriesId === seriesId;
  // The acknowledgement that follows a write needs the series generation and, for another world, the journal support. Both are
  // checked right before the first write, after the conflict and cancellation checks: nothing is written without them.
  const beforeWrite = () => {
    if (draft.seriesGeneration === null) {
      throw unavailable('Die Serienspur kann nicht quittiert werden; nichts wurde geschrieben.', { reason: 'series-generation-unavailable' });
    }
    if (!toOrigin && typeof store.markSeriesRestored !== 'function') {
      throw unavailable('Die Serienspur kann nicht quittiert werden; nichts wurde geschrieben.', { reason: 'journal-acknowledgement-unavailable' });
    }
  };
  const operationHash = operationHashOf({
    recoveryId, seriesId, seriesGeneration: draft.seriesGeneration, contentHash: draft.contentHash, mode, targetSeriesId,
  });
  if (mode === 'new-world') {
    if (draft.baseSeriesVersion !== baseSeriesVersion) throw conflict('Die Basisversion des Entwurfs stimmt nicht mit der Vorschau überein.', { reason: 'base-version' });
    const result = await createWorld({ libraryRoot: libraryPath, draft, operationHash, signal, beforeWrite });
    return { state: 'completed', ...result, contentHash: draft.contentHash, seriesGeneration: draft.seriesGeneration };
  }
  const result = await mergeWorld({ libraryRoot: libraryPath, safetyRoot, draft, targetSeriesId, baseSeriesVersion, operationHash, signal, now, beforeWrite });
  return { state: 'completed', ...result, contentHash: draft.contentHash, seriesGeneration: draft.seriesGeneration };
}

function worldView(record) {
  const maxText = SERIES_RESTORE_LIMITS.maxTextChars;
  return {
    kind: 'world', id: clip(record?.id, 200), title: clip(record?.title, MAX_TITLE_CHARS), category: clip(record?.category, 40),
    summary: clip(record?.summary, maxText), summaryTruncated: truncated(record?.summary, maxText),
    details: clip(record?.details, maxText), detailsTruncated: truncated(record?.details, maxText),
  };
}

function relationshipView(record) {
  const maxText = SERIES_RESTORE_LIMITS.maxTextChars;
  return {
    kind: 'relationship', id: clip(record?.id, 200), fromId: clip(record?.fromId, 200), toId: clip(record?.toId, 200),
    type: clip(record?.type, 500), description: clip(record?.description, maxText), descriptionTruncated: truncated(record?.description, maxText),
  };
}

/** Summary of one world on disk (books, version, title) for the preview; null when the optional world does not exist. */
async function worldInfo(libraryRoot, seriesId, { required }) {
  try {
    const seriesRoot = await seriesRootOf(libraryRoot, { create: false });
    if (!seriesRoot) throw notFound('Die lokale Serienbibliothek wurde nicht gefunden.', { reason: 'library' });
    const directory = await worldDirectoryOf(seriesRoot, seriesId);
    const { series } = await readWorld(directory, seriesId);
    const books = series.books.slice(0, SERIES_RESTORE_LIMITS.maxBookItems).map(book => ({
      id: clip(book.id, 100), projectId: clip(book.projectId, 100), title: clip(book.title, MAX_TITLE_CHARS), directory: clip(book.directory, 255),
    }));
    return { seriesId: series.id, title: series.title, version: series.version, bookCount: series.books.length, books, total: series.books.length };
  } catch (error) {
    if (!required && error instanceof StorageError) return null;
    throw error;
  }
}

/**
 * Preview of one series draft in bounded sections (SCHNITTSTELLE §13): entries are paged (offset, limit ≤ 100), texts are cut
 * at 2 000 characters with a flag, books come from the origin world on disk (first 100) and an optional target world is named
 * with its version for the merge decision. Read only.
 */
export async function previewSeriesDraft({ store, libraryRoot = null, recoveryId, seriesId, offset = 0, limit = 50, targetSeriesId = null, signal }) {
  if (typeof seriesId !== 'string' || !SOURCE_SERIES_ID_RE.test(seriesId)) throw invalid('seriesId is invalid.', { reason: 'series-id' });
  if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('offset is invalid.', { reason: 'offset' });
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SERIES_RESTORE_LIMITS.maxPageSize) throw invalid('limit is invalid.', { reason: 'limit' });
  if (targetSeriesId !== null) seriesIdChecked(targetSeriesId);
  const draft = await draftOf({ store, recoveryId, seriesId, signal });
  const entries = [...draft.world.map(worldView), ...draft.relationships.map(relationshipView)];
  const origin = libraryRoot ? await worldInfo(libraryRoot, seriesId, { required: false }) : null;
  const target = targetSeriesId !== null && libraryRoot ? await worldInfo(libraryRoot, targetSeriesId, { required: true }) : null;
  return {
    format: SERIES_PREVIEW_FORMAT, formatVersion: SERIES_PREVIEW_FORMAT_VERSION,
    recoveryId, seriesId, title: draft.title, baseSeriesVersion: draft.baseSeriesVersion, journalGeneration: draft.journalGeneration,
    seriesGeneration: draft.seriesGeneration, contentHash: draft.contentHash,
    counts: { entries: entries.length, world: draft.world.length, relationships: draft.relationships.length, books: origin ? origin.total : 0 },
    entries: { offset, limit, total: entries.length, items: entries.slice(offset, offset + limit) },
    books: origin ? { seriesId: origin.seriesId, total: origin.total, items: origin.books } : { seriesId: null, total: 0, items: [] },
    target: target ? { seriesId: target.seriesId, title: target.title, version: target.version, bookCount: target.total } : null,
  };
}
