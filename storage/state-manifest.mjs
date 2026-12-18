// W7-BackupRecovery: pure state model (DATENVERTRAG §3, §3.4; SCHNITTSTELLEN §5). No file access.
// splitProject/assembleProject separate the project core from one part per scene. buildManifest and validateManifest
// enforce the closed part list of §3.2, the completeness rules of B5 and the limits of B8.
import { createHash } from 'node:crypto';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, throwIfProjectCapacityError } from './project-capacity.mjs';
import { isExternalizedProjectSchema, validateProject } from '../project.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { StorageError } from './storage-error.mjs';
import { maxChunksFor, BLOB_CHUNK_BYTES } from './object-store.mjs';

const MiB = 1024 * 1024;

export const MANIFEST_LIMITS = Object.freeze({ maxBytes: 32 * MiB, maxParts: 200_000 });
export const MANIFEST_FORMAT = 'draftbound-state';
export const MANIFEST_FORMAT_VERSION = 1;
export const PART_KINDS = Object.freeze(['project-core', 'scene-blocks', 'attachment', 'snapshot-index', 'snapshot-body', 'series-bible', 'profile']);
export const STATE_KINDS = Object.freeze(['automatic', 'archive', 'legacy-import']);
export const STATE_REASONS = Object.freeze([
  'interval', 'daily', 'close', 'project-switch', 'before-update', 'before-relocation', 'before-restore', 'manual', 'archive',
]);

const CORE_PATH = 'project/core.json';
const INDEX_PATH = 'snapshots/index.json';
const SERIES_PATH = 'series/bible.json';
const PROFILE_PATH = 'profile/profile.json';
const SCENE_PATH_RE = /^project\/scenes\/[\w-]{1,100}\.blocks\.json$/;
const ATTACHMENT_PATH_RE = /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i; // archive.mjs:21
const SNAPSHOT_BODY_PATH_RE = /^snapshots\/([\w-]{1,100})\.json$/;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const INCOMPLETE_AREAS = Object.freeze(['attachment', 'series', 'snapshots', 'profile']);
const INCOMPLETE_REASONS = Object.freeze(['missing', 'changed-during-capture', 'unreadable']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = value => typeof value === 'string';
const isInt = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const limit = (message, detail) => new StorageError('E_STORAGE_LIMIT', message, { detail });

/** Transport and inspection stream historic archives. Only reconstruction
 * holds every scene in memory, so check the aggregate before reading parts. */
export function checkProjectAssemblySize(manifest, maxProjectBytes) {
  let total = 0;
  for (const {kind, size} of manifest.parts) {
    if (kind !== 'project-core' && kind !== 'scene-blocks') continue;
    if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(total + size))
      throw corrupt('Invalid project part size.');
    total += size;
  }
  checkProjectCapacity(total, maxProjectBytes);
}

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const byAreaPath = (a, b) => (a.area < b.area ? -1 : a.area > b.area ? 1 : (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

/** Pure JSON parse of stored bytes: strict UTF-8, then JSON. Failures are corruption. */
function parseJson(bytes, label) {
  let text;
  try {
    text = typeof bytes === 'string' ? bytes : decodeProjectText(bytes).replace(/^\uFEFF/u, '');
  } catch (error) {
    if (isProjectCapacityError(error)) throw error;
    throw corrupt(`${label} is not valid UTF-8.`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt(`${label} is not valid JSON.`);
  }
}

/**
 * W7-BackupRecovery: splits a validated project (without embedded snapshots) into the core and one scene part.
 * chapters[].blocks and chapters[].scenes[].blocks are dropped (DATENVERTRAG §3.2); the core is canonical JSON
 * without indentation, each scene part is the canonical JSON array of that scene's blocks.
 */
export function splitProject(project) {
  if (!isPlainObject(project)) throw invalid('Project must be an object.');
  if (project.snapshots !== undefined && !(Array.isArray(project.snapshots) && project.snapshots.length === 0)) {
    throw invalid('A split project must not embed snapshots.');
  }
  // Only metadata is changed here. Copying the text and all derived views
  // would transiently double the largest part of a live backup.
  const core = { ...project };
  delete core.snapshots;
  if (!Array.isArray(core.chapters)) throw invalid('Project has no chapter list.');
  const scenes = [];
  const seen = new Set();
  core.chapters = core.chapters.map(chapter => {
    if (!isPlainObject(chapter) || !Array.isArray(chapter.scenes)) throw invalid('Chapter has no scene list.');
    return { ...chapter, scenes:chapter.scenes.map(scene => isPlainObject(scene) ? {...scene} : scene) };
  });
  for (const chapter of core.chapters) {
    delete chapter.blocks;
    for (const scene of chapter.scenes) {
      if (!isPlainObject(scene) || !isString(scene.id)) throw invalid('Scene has no id.');
      if (seen.has(scene.id)) throw invalid('Duplicate scene id in project.');
      seen.add(scene.id);
      if (!Array.isArray(scene.blocks)) throw invalid('Scene has no block list.');
      scenes.push({ sceneId: scene.id, bytes: Buffer.from(JSON.stringify(scene.blocks), 'utf8') });
      delete scene.blocks;
    }
  }
  return { core: Buffer.from(JSON.stringify(core), 'utf8'), scenes };
}

/**
 * W7-BackupRecovery: assembles a project from its core and its scene parts, then validates it (default
 * validateProject). A missing or surplus scene part is E_STORAGE_CORRUPT; so is a validation failure.
 */
export function assembleProject(coreBytes, sceneBytesById, { validate = validateProject } = {}) {
  if (!(sceneBytesById instanceof Map)) throw invalid('sceneBytesById must be a Map.');
  const core = parseJson(coreBytes, 'Project core');
  if (!isPlainObject(core) || !Array.isArray(core.chapters)) throw corrupt('Project core has no chapter list.');
  if (core.snapshots !== undefined && !(Array.isArray(core.snapshots) && core.snapshots.length === 0)) {
    throw corrupt('Project core embeds snapshots.');
  }
  delete core.snapshots;
  const referenced = new Set();
  for (const chapter of core.chapters) {
    if (!isPlainObject(chapter) || !Array.isArray(chapter.scenes)) throw corrupt('Chapter has no scene list.');
    if (chapter.blocks !== undefined) throw corrupt('Project core contains chapter blocks.');
    for (const scene of chapter.scenes) {
      if (!isPlainObject(scene) || !isString(scene.id)) throw corrupt('Scene has no id.');
      if (referenced.has(scene.id)) throw corrupt('Project core references a scene twice.');
      referenced.add(scene.id);
      if (scene.blocks !== undefined) throw corrupt('Project core contains scene blocks.');
      const bytes = sceneBytesById.get(scene.id);
      if (bytes === undefined) throw corrupt('A scene part is missing.');
      const blocks = parseJson(bytes, 'Scene part');
      if (!Array.isArray(blocks)) throw corrupt('Scene part is not a block list.');
      scene.blocks = blocks;
    }
  }
  for (const id of sceneBytesById.keys()) {
    if (!referenced.has(id)) throw corrupt('A scene part is not referenced by the project core.');
  }
  try {
    return validate(core);
  } catch (cause) {
    throwIfProjectCapacityError(cause);
    throw new StorageError('E_STORAGE_CORRUPT', 'The assembled project failed validation.', { cause });
  }
}

function totalsOf(parts) {
  return {
    parts: parts.length,
    chunks: parts.reduce((sum, part) => sum + part.chunks.length, 0),
    logicalBytes: parts.reduce((sum, part) => sum + part.size, 0),
  };
}

/**
 * W7-BackupRecovery: contentHash (DATENVERTRAG §3.4): SHA-256 over the completeness and profile line, the sorted
 * part lines (path, kind, size, sha256) and the sorted incomplete lines (area, path, reason).
 */
export function contentHash(manifest) {
  const hash = createHash('sha256');
  hash.update(`${manifest.completeness}\0${manifest.optionalAreas.profile}\n`);
  for (const part of [...manifest.parts].sort(byPath)) {
    hash.update(`${part.path}\0${part.kind}\0${part.size}\0${part.sha256}\n`);
  }
  for (const entry of [...manifest.incomplete].sort(byAreaPath)) {
    hash.update(`${entry.area}\0${entry.path}\0${entry.reason}\n`);
  }
  return hash.digest('hex');
}

/**
 * W7-BackupRecovery: builds a manifest from its inputs. completeness follows from `incomplete`, totals and the
 * content hash are computed, and the result is validated (errors are reported as E_STORAGE_INVALID_INPUT).
 */
export function buildManifest({ stateId, backupId, kind, reason, createdAt, app, source, optionalAreas, parts = [], incomplete = [] }) {
  if (!Array.isArray(parts) || !Array.isArray(incomplete)) throw invalid('parts and incomplete must be arrays.');
  const normalizedParts = parts.map(part => {
    if (!isPlainObject(part)) throw invalid('A part must be an object.');
    const out = { path: part.path, kind: part.kind, size: part.size, sha256: part.sha256, chunks: Array.isArray(part.chunks) ? [...part.chunks] : part.chunks };
    if (part.mediaType !== undefined) out.mediaType = part.mediaType;
    return out;
  }).sort(byPath);
  const normalizedIncomplete = incomplete.map(entry => ({ area: entry?.area, path: entry?.path, reason: entry?.reason })).sort(byAreaPath);
  const manifest = {
    format: MANIFEST_FORMAT,
    formatVersion: MANIFEST_FORMAT_VERSION,
    stateId,
    backupId,
    kind,
    reason,
    completeness: normalizedIncomplete.length > 0 ? 'incomplete' : 'complete',
    createdAt,
    app: { version: app?.version, buildRevision: app?.buildRevision },
    source,
    optionalAreas: { profile: optionalAreas?.profile },
    contentHash: '0'.repeat(64),
    parts: normalizedParts,
    incomplete: normalizedIncomplete,
    totals: totalsOf(normalizedParts),
  };
  manifest.contentHash = contentHash(manifest);
  try {
    return validateManifest(manifest);
  } catch (error) {
    // Limits keep their code; any other rejection of the caller's input is E_STORAGE_INVALID_INPUT.
    if (error instanceof StorageError && error.code !== 'E_STORAGE_LIMIT') {
      throw new StorageError('E_STORAGE_INVALID_INPUT', error.message, { cause: error, detail: error.detail });
    }
    throw error;
  }
}

function exactKeys(value, required, optional, label) {
  if (!isPlainObject(value)) throw corrupt(`${label} is not an object.`);
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) continue;
    if (!required.includes(key) && !optional.includes(key)) throw corrupt(`${label} has an unknown field.`, { field: key });
  }
  for (const key of required) {
    if (value[key] === undefined) throw corrupt(`${label} lacks a required field.`, { field: key });
  }
}

function pathAllowedFor(kind, path) {
  switch (kind) {
    case 'project-core': return path === CORE_PATH;
    case 'scene-blocks': return SCENE_PATH_RE.test(path);
    case 'attachment': return ATTACHMENT_PATH_RE.test(path);
    case 'snapshot-index': return path === INDEX_PATH;
    case 'snapshot-body': {
      const match = SNAPSHOT_BODY_PATH_RE.exec(path);
      return match !== null && match[1] !== 'index';
    }
    case 'series-bible': return path === SERIES_PATH;
    case 'profile': return path === PROFILE_PATH;
    default: return false;
  }
}

function incompleteAreaAllows(area, path) {
  switch (area) {
    case 'attachment': return ATTACHMENT_PATH_RE.test(path);
    case 'series': return path === SERIES_PATH;
    case 'snapshots': return path === INDEX_PATH || pathAllowedFor('snapshot-body', path);
    case 'profile': return path === PROFILE_PATH;
    default: return false;
  }
}

function validatePart(part) {
  exactKeys(part, ['path', 'kind', 'size', 'sha256', 'chunks'], ['mediaType'], 'Part');
  if (!PART_KINDS.includes(part.kind)) throw corrupt('Unknown part kind.', { kind: String(part.kind) });
  if (!isString(part.path) || !pathAllowedFor(part.kind, part.path)) throw corrupt('Part path is not allowed for its kind.', { kind: part.kind });
  const maxChunks = maxChunksFor(part.kind);
  if (!isInt(part.size)) throw corrupt('Part size is invalid.');
  if (part.size > maxChunks * BLOB_CHUNK_BYTES) throw limit('Part exceeds the chunk limit for its kind.', { kind: part.kind });
  if (!isString(part.sha256) || !HEX64_RE.test(part.sha256)) throw corrupt('Part hash is invalid.');
  if (!Array.isArray(part.chunks)) throw corrupt('Part chunks are missing.');
  if (part.chunks.length > maxChunks) throw limit('Part has too many chunks for its kind.', { kind: part.kind });
  if (part.chunks.length !== Math.ceil(part.size / BLOB_CHUNK_BYTES)) throw corrupt('Part chunk count does not match its size.');
  for (const id of part.chunks) {
    if (!isString(id) || !HEX64_RE.test(id)) throw corrupt('Part chunk id is invalid.');
  }
  if (part.mediaType !== undefined && (!isString(part.mediaType) || part.mediaType.length > 100)) throw corrupt('Part media type is invalid.');
  return part;
}

function validateSource(source) {
  exactKeys(source, ['projectId', 'projectTitle', 'projectRevision', 'schemaVersion', 'seriesVersion', 'snapshotGeneration', 'profileHash'], ['seriesId'], 'Source');
  if (!isString(source.projectId) || !PROJECT_ID_RE.test(source.projectId)) throw corrupt('Project id is invalid.');
  if (!isString(source.projectTitle) || source.projectTitle.length > 500) throw corrupt('Project title is invalid.');
  if (!isInt(source.projectRevision)) throw corrupt('Project revision is invalid.');
  if (Number.isSafeInteger(source.schemaVersion) && source.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION','A newer Draftbound version is required.',
      {detail:{sourceSchema:source.schemaVersion,projectId:source.projectId,title:source.projectTitle}});
  }
  if (!isExternalizedProjectSchema(source.schemaVersion)) throw corrupt('A manifest requires a supported project schema.');
  if (source.seriesId !== undefined) {
    if (!isString(source.seriesId) || !PROJECT_ID_RE.test(source.seriesId)) throw corrupt('Series id is invalid.');
    if (!isInt(source.seriesVersion)) throw corrupt('Series version is invalid.');
  } else if (source.seriesVersion !== null) {
    throw corrupt('A series version requires a series id.');
  }
  if (!isInt(source.snapshotGeneration)) throw corrupt('Snapshot generation is invalid.');
  if (source.profileHash !== null && (!isString(source.profileHash) || !HEX64_RE.test(source.profileHash))) throw corrupt('Profile hash is invalid.');
}

/**
 * W7-BackupRecovery: validates a manifest strictly against DATENVERTRAG §3 and returns it. Checks: marker and version,
 * closed field lists, the part list of §3.2 (paths, kinds, duplicates, chunk rules), at most 200 000 parts and 32 MiB,
 * completeness and totals, the profile, series and snapshot rules, and the content hash.
 */
export function validateManifest(raw) {
  if (!isPlainObject(raw)) throw corrupt('Manifest is not an object.');
  if (raw.format !== MANIFEST_FORMAT || raw.formatVersion !== MANIFEST_FORMAT_VERSION) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown manifest marker or version.');
  }
  exactKeys(raw, ['format', 'formatVersion', 'stateId', 'backupId', 'kind', 'reason', 'completeness', 'createdAt', 'app', 'source',
    'optionalAreas', 'contentHash', 'parts', 'incomplete', 'totals'], [], 'Manifest');
  if (!isString(raw.stateId) || !UUID_V4_RE.test(raw.stateId)) throw corrupt('Manifest state id is invalid.');
  if (!isString(raw.backupId) || !UUID_V4_RE.test(raw.backupId)) throw corrupt('Manifest backup id is invalid.');
  if (!STATE_KINDS.includes(raw.kind)) throw corrupt('Unknown manifest kind.', { kind: String(raw.kind) });
  if (!STATE_REASONS.includes(raw.reason)) throw corrupt('Unknown manifest reason.', { reason: String(raw.reason) });
  if (!isString(raw.createdAt) || !ISO_RE.test(raw.createdAt) || Number.isNaN(Date.parse(raw.createdAt))) throw corrupt('Manifest creation time is invalid.');
  exactKeys(raw.app, ['version', 'buildRevision'], [], 'App');
  if (!isString(raw.app.version) || raw.app.version.length > 50 || !isInt(raw.app.buildRevision)) throw corrupt('App information is invalid.');
  validateSource(raw.source);
  exactKeys(raw.optionalAreas, ['profile'], [], 'Optional areas');
  if (raw.optionalAreas.profile !== 'included' && raw.optionalAreas.profile !== 'excluded') throw corrupt('Profile area state is invalid.');
  if (!Array.isArray(raw.parts)) throw corrupt('Manifest parts are missing.');
  if (raw.parts.length > MANIFEST_LIMITS.maxParts) throw limit('A manifest holds at most 200 000 parts.', { parts: raw.parts.length });
  if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MANIFEST_LIMITS.maxBytes) throw limit('A manifest is limited to 32 MiB.');
  if (!Array.isArray(raw.incomplete)) throw corrupt('Manifest incomplete list is missing.');

  const parts = raw.parts.map(validatePart);
  const paths = new Set();
  for (const part of parts) {
    if (paths.has(part.path)) throw corrupt('Duplicate part path.');
    paths.add(part.path);
  }
  const incomplete = raw.incomplete.map(entry => {
    exactKeys(entry, ['area', 'path', 'reason'], [], 'Incomplete entry');
    if (!INCOMPLETE_AREAS.includes(entry.area) || !INCOMPLETE_REASONS.includes(entry.reason)) throw corrupt('Incomplete entry is invalid.');
    if (!isString(entry.path) || !incompleteAreaAllows(entry.area, entry.path)) throw corrupt('Incomplete path is not allowed for its area.');
    return entry;
  });
  const incompleteKeys = new Set();
  for (const entry of incomplete) {
    const key = `${entry.area}\0${entry.path}`;
    if (incompleteKeys.has(key)) throw corrupt('Duplicate incomplete entry.');
    incompleteKeys.add(key);
    if (paths.has(entry.path)) throw corrupt('A path is listed both as part and as incomplete.');
  }
  if (raw.completeness !== (incomplete.length > 0 ? 'incomplete' : 'complete')) throw corrupt('Completeness does not match the incomplete list.');

  const profileIncluded = raw.optionalAreas.profile === 'included';
  const hasProfilePart = paths.has(PROFILE_PATH);
  const profileIncomplete = incompleteKeys.has(`profile\0${PROFILE_PATH}`);
  if (hasProfilePart && !profileIncluded) throw corrupt('Profile part present although the profile is excluded.');
  if (!profileIncluded && profileIncomplete) throw corrupt('Profile is listed as incomplete although it is excluded.');
  if (profileIncluded && !hasProfilePart && !profileIncomplete) throw corrupt('Profile is included but has neither a part nor an incomplete entry.');

  const hasSeriesId = raw.source.seriesId !== undefined;
  const hasSeriesPart = paths.has(SERIES_PATH);
  const seriesIncomplete = incompleteKeys.has(`series\0${SERIES_PATH}`);
  if (hasSeriesPart && !hasSeriesId) throw corrupt('Series part present although the project is not linked to a series.');
  if (hasSeriesId && !hasSeriesPart && !seriesIncomplete) throw corrupt('Linked series has neither a part nor an incomplete entry.');
  if (!hasSeriesId && seriesIncomplete) throw corrupt('Series is listed as incomplete although the project is not linked.');

  const hasBody = parts.some(part => part.kind === 'snapshot-body');
  const hasIndex = paths.has(INDEX_PATH);
  if (hasBody && !hasIndex && !incompleteKeys.has(`snapshots\0${INDEX_PATH}`)) throw corrupt('Snapshot bodies without a snapshot index.');

  exactKeys(raw.totals, ['parts', 'chunks', 'logicalBytes'], [], 'Totals');
  const totals = totalsOf(parts);
  if (raw.totals.parts !== totals.parts || raw.totals.chunks !== totals.chunks || raw.totals.logicalBytes !== totals.logicalBytes) {
    throw corrupt('Totals do not match the parts.');
  }
  if (!isString(raw.contentHash) || !HEX64_RE.test(raw.contentHash)) throw corrupt('Content hash is invalid.');
  if (raw.contentHash !== contentHash(raw)) throw corrupt('Content hash does not match the manifest.');
  return raw;
}

/** W7-BackupRecovery: structural deep equality of validated data (key order ignored, undefined fields ignored). */
export function semanticEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => semanticEqual(value, b[index]));
  }
  const keysA = Object.keys(a).filter(key => a[key] !== undefined);
  const keysB = Object.keys(b).filter(key => b[key] !== undefined);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(key => Object.hasOwn(b, key) && b[key] !== undefined && semanticEqual(a[key], b[key]));
}
