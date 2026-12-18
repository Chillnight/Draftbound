// W7-BackupRecovery: crash-recovery journal on the storage worker (DATENVERTRAG §6; SCHNITTSTELLEN §7, §14a; PLAN D8,
// W7-BackupRecovery: B2, B6, B8; R-10, R-11, R-13, R-14, R-16, R-17, R-18, R-93). Layout per session:
// W7-BackupRecovery:   <root>/recovery-root.json, <root>/<projectId>/<sessionKey>/{recovery.json, journal-<n>.log, objects/, damaged/, lock}
// W7-BackupRecovery: Every journal record is a DBL1 frame (framed-log.mjs). The worker assigns `seq` (gap-free) and keeps the renderer's
// W7-BackupRecovery: `clientSeq` for idempotent retries. Blobs are stored through ObjectStore and verified before a record refers to them.
// W7-BackupRecovery: Tracks (DATENVERTRAG §6.4): project, series per seriesId and form are independent. Only the server (markSaved) and the
// W7-BackupRecovery: main process (markSeriesSaved) write saved marks; the project track also has an identity check against project.json.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry, defaultFs } from './storage-error.mjs';
import {
  FRAMED_LOG_LIMITS, openLog, appendRecord, iterateRecords, repairLog, isolateDamagedTail, needsCheckpoint, switchSegment,
} from './framed-log.mjs';
import { ObjectStore } from './object-store.mjs';
import { readProjectFile } from './project-file.mjs';
import { checkCommittedGraph, encodeOpeningBase, decodeOpeningBase } from './opening-base.mjs';
import { boardSetBytes, resolveBoardSet } from './board-recovery.mjs';
import { isOwnerRecord } from './ownership.mjs';
import { validateProject, blocksText, isExternalizedProjectSchema } from '../project.mjs';
import { compareRecoveryText } from '../recovery-text-diff.mjs';
import {
  splitProjectUnits, joinProjectUnits, isUnitKey, areaOfUnitKey, SKIPPED_PROJECT_FIELDS, RECOVERY_CLIENT_LIMITS,
} from '../public/recovery-journal-client.mjs';

import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, projectCapacityError, throwIfProjectCapacityError } from './project-capacity.mjs';
const MiB = 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const SERIES_ID_RE = /^[\w.-]{1,200}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const ROOT_FILE = 'recovery-root.json';
const RECOVERY_FILE = 'recovery.json';
// W7-BackupRecovery: a discard renames the record file to this tombstone under the session lock (DATENVERTRAG §6.7).
const TOMBSTONE_FILE = 'recovery.discarding.json';
// W7-BackupRecovery: a session folder moved aside before its removal carries this prefix (leftovers are cleaned up later).
const GRAVE_PREFIX = '.discarded-';
const ROOT_FORMAT = 'draftbound-recovery-root';
const META_FORMAT = 'draftbound-recovery';
const CHECKPOINT_FORMAT = 'draftbound-recovery-checkpoint';
const FORMAT_VERSION = 1;
const UNIT_BLOB_KIND = 'project-core';
const SCENE_BLOB_KIND = 'scene-blocks';
const SERIES_BLOB_KIND = 'series-bible'; // 8 chunks = 32 MiB
const BLOB_KINDS = new Set([UNIT_BLOB_KIND, SCENE_BLOB_KIND, SERIES_BLOB_KIND]);
const CLIENT_TYPES = new Set(['units', 'series', 'form', 'form-clear', 'project-state-v1']);
const SERIES_KEYS = new Set(['title', 'world', 'relationships']);
const FORM_KEYS = new Set(['kind', 'label', 'targetId', 'fields']);
const ABSENT_AREAS = Object.freeze(['attachments', 'snapshots', 'series-saved']);
const AREA_LABELS = Object.freeze({ world: 'Welt', notes: 'Notizen', comments: 'Kommentare', settings: 'Einstellungen' });
const SKIPPED = new Set(SKIPPED_PROJECT_FIELDS);
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

/** W7-BackupRecovery: size and count limits (DATENVERTRAG §11, §6.3, §6.6). The constructor accepts smaller values for tests. */
export const RECOVERY_LIMITS = Object.freeze({
  maxRecordBytes: FRAMED_LOG_LIMITS.maxRecordBytes,
  maxInlineValueBytes: 16 * MiB,
  // Persisted records must stay valid across a change in free memory. Apply
  // caller quotas to descriptors, then check live capacity at materialization.
  maxProjectBytes: Number.MAX_SAFE_INTEGER,
  maxFormBytes: MiB,
  maxSegmentBytes: FRAMED_LOG_LIMITS.segmentBytes,
  maxSegmentRecords: FRAMED_LOG_LIMITS.segmentRecords,
  maxBlobBytes: Number.MAX_SAFE_INTEGER,
  maxUnitsPerRecord: RECOVERY_CLIENT_LIMITS.maxKeysPerRecord,
  maxSummaryScenes: 20,
  maxPreviewScenes: 20,
  maxPreviewChars: 20000,
  // W7-BackupRecovery (N-R2): a preview shows at most this many characters of one form field; the complete value is read on request.
  maxPreviewFieldChars: 2000,
  maxOpenSessionsHint: 10,
  maxFormFields: 200,
  lockTimeoutMs: 5000,
});

const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });
const conflict = (message, detail) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const notFound = (message, detail) => new StorageError('E_STORAGE_NOT_FOUND', message, { detail });
const limit = (message, detail) => new StorageError('E_STORAGE_LIMIT', message, { detail });
const unsupported = (message, detail) => new StorageError('E_STORAGE_UNSUPPORTED_VERSION', message, { detail });
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const iso = ms => new Date(ms).toISOString();
const jsonBytes = value => Buffer.from(JSON.stringify(value), 'utf8');
// W7-BackupRecovery (N-R2, Opus): cuts at `max` UTF-16 units without leaving half of a surrogate pair at the end.
function sliceWhole(text, max) {
  const part = text.slice(0, max);
  const last = part.charCodeAt(part.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? part.slice(0, -1) : part;
}
const clip = (value, max) => (typeof value === 'string' ? sliceWhole(value, max) : '');

function checkSignal(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The operation was cancelled.');
}

function assertProjectId(value) {
  if (typeof value !== 'string' || !PROJECT_ID_RE.test(value)) throw invalid('projectId is invalid.');
  return value;
}

function assertSessionKey(value) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw invalid('sessionKey must be a lowercase UUID.');
  return value;
}

function assertAbsolute(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0') || !path.isAbsolute(value)) {
    throw invalid(`${label} must be an absolute path.`);
  }
  return value;
}

function parseRecoveryId(recoveryId) {
  if (typeof recoveryId !== 'string') throw invalid('recoveryId is invalid.');
  const slash = recoveryId.indexOf('/');
  if (slash < 0) throw invalid('recoveryId is invalid.');
  const projectId = assertProjectId(recoveryId.slice(0, slash));
  const sessionKey = assertSessionKey(recoveryId.slice(slash + 1));
  return { projectId, sessionKey };
}

// W7-BackupRecovery (N-R2): a session given either as recoveryId or as projectId + sessionKey.
function refOf({ recoveryId, projectId, sessionKey } = {}) {
  if (recoveryId !== undefined) return parseRecoveryId(recoveryId);
  return { projectId: assertProjectId(projectId), sessionKey: assertSessionKey(sessionKey) };
}

export function recoverySessionDirectory(payload) {
  const { projectId, sessionKey } = refOf(payload);
  return path.join(assertAbsolute(payload.root, 'root'), projectId, sessionKey);
}

/** W7-BackupRecovery: parses one record payload (UTF-8 JSON object with a string `t`); anything else is damage in the data. */
function recordOf(payload) {
  let value;
  try {
    value = JSON.parse(utf8Fatal.decode(payload));
  } catch (cause) {
    throw corrupt('A journal record is not valid JSON.', { cause: String(cause?.name ?? 'error') });
  }
  if (!isPlainObject(value) || typeof value.t !== 'string') throw corrupt('A journal record has no type.');
  return value;
}

function isBlobDescriptor(value) {
  return isPlainObject(value) && isCount(value.size) && typeof value.sha256 === 'string' && Array.isArray(value.chunks);
}

function isBlobRef(value) {
  return isPlainObject(value) && Object.keys(value).length === 1 && Object.hasOwn(value, '$blob');
}

function validateBlobDescriptor(blob, maxBytes, maxChunks) {
  if (!isPlainObject(blob) || !isCount(blob.size) || blob.size > maxBytes) throw invalid('Blob size is invalid.');
  if (typeof blob.sha256 !== 'string' || !HEX64_RE.test(blob.sha256)) throw invalid('Blob hash is invalid.');
  if (!Array.isArray(blob.chunks) || blob.chunks.length !== Math.ceil(blob.size / (4 * MiB)) || blob.chunks.length > maxChunks || !blob.chunks.every(id => typeof id === 'string' && HEX64_RE.test(id))) {
    throw invalid('Blob chunks are invalid.');
  }
}

function validateAt(value) {
  if (value === undefined) return;
  if (typeof value !== 'string' || value.length > 40 || Number.isNaN(Date.parse(value))) throw invalid('at must be an ISO time.');
}

function validateUnitValue(key, value, limits) {
  if (value === null || isBlobRef(value)) {
    // Unit uploads are smaller than the full checkpoint including journal metadata.
    if (isBlobRef(value)) validateBlobDescriptor(value.$blob, limits.maxBlobBytes, Math.ceil(limits.maxBlobBytes / (4 * MiB)));
    return;
  }
  if (value === undefined || (isPlainObject(value) && Object.hasOwn(value, '$blob'))) throw invalid('Unit value is invalid.', { key: key.slice(0, 80) });
  if (key === 'structure' && !Array.isArray(value)) throw invalid('structure must be a list.');
  if (key.startsWith('scene:') && !isPlainObject(value)) throw invalid('scene units must be objects.');
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > limits.maxInlineValueBytes) throw limit('A unit exceeds the inline limit; send it as a blob.', { key: key.slice(0, 80) });
}

/** W7-BackupRecovery: validates a record as the renderer sends it (no seq, no clientSeq, no server-only types). */
function validateClientRecord(rec, limits) {
  if (Object.hasOwn(rec, 'seq') || Object.hasOwn(rec, 'clientSeq')) throw invalid('seq and clientSeq are assigned by the worker.');
  if (!CLIENT_TYPES.has(rec.t)) throw invalid('Record type is not accepted from the renderer.', { type: String(rec.t).slice(0, 40) });
  validateAt(rec.at);
  if (rec.t === 'project-state-v1') {
    if (Object.keys(rec).length !== 4 || !isCount(rec.generation) || !isCount(rec.baseVersion) ||
        !isPlainObject(rec.blob) || Object.keys(rec.blob).length !== 3 || !rec.blob.size)
      throw invalid('Invalid recovery project state descriptor.');
    validateBlobDescriptor(rec.blob, limits.maxBlobBytes, Math.ceil(limits.maxBlobBytes / (4 * MiB)));
    return;
  }
  if (rec.t === 'units') {
    if (!isCount(rec.generation) || !isCount(rec.baseVersion)) throw invalid('units needs generation and baseVersion.');
    if (!isPlainObject(rec.units)) throw invalid('units must be an object.');
    const keys = Object.keys(rec.units);
    if (keys.length === 0 || keys.length > limits.maxUnitsPerRecord) throw invalid('units has an invalid number of keys.');
    let referencedBytes = 0;
    for (const key of keys) {
      if (!isUnitKey(key)) throw invalid('Unknown unit key.', { key: key.slice(0, 80) });
      validateUnitValue(key, rec.units[key], limits);
      const value = rec.units[key];
      if (isBlobRef(value)) referencedBytes += value.$blob.size;
      else if (key === 'core:workspace') referencedBytes += boardSetBytes(value);
      if (referencedBytes > limits.maxProjectBytes) throw limit('The journal references too much data.');
    }
    return;
  }
  if (rec.t === 'series') {
    if (typeof rec.seriesId !== 'string' || !SERIES_ID_RE.test(rec.seriesId)) throw invalid('seriesId is invalid.');
    if (!isCount(rec.seriesGeneration)) throw invalid('seriesGeneration is invalid.');
    if (rec.baseSeriesVersion !== undefined && rec.baseSeriesVersion !== null && !isCount(rec.baseSeriesVersion)) throw invalid('baseSeriesVersion is invalid.');
    if (isBlobRef(rec.value)) {
      validateBlobDescriptor(rec.value.$blob, Math.min(32 * MiB, limits.maxBlobBytes), 8);
      return;
    }
    if (!isPlainObject(rec.value) || Object.keys(rec.value).some(key => !SERIES_KEYS.has(key))) throw invalid('series value is invalid.');
    if (Buffer.byteLength(JSON.stringify(rec.value), 'utf8') > limits.maxInlineValueBytes) throw limit('The series value exceeds the inline limit; send it as a blob.');
    return;
  }
  if (!isCount(rec.formGeneration)) throw invalid('formGeneration is invalid.');
  if (rec.t === 'form-clear') return;
  const form = rec.form;
  if (!isPlainObject(form) || Object.keys(form).some(key => !FORM_KEYS.has(key))) throw invalid('form is invalid.');
  if (typeof form.kind !== 'string' || form.kind.length > 100) throw invalid('form.kind is invalid.');
  if (typeof form.label !== 'string' || form.label.length > 500) throw invalid('form.label is invalid.');
  if (form.targetId !== undefined && form.targetId !== null && (typeof form.targetId !== 'string' || form.targetId.length > 200)) throw invalid('form.targetId is invalid.');
  if (!isPlainObject(form.fields) || Object.keys(form.fields).length > limits.maxFormFields) throw invalid('form.fields is invalid.');
  for (const value of Object.values(form.fields)) {
    if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw invalid('form.fields holds only scalar values.');
  }
  if (Buffer.byteLength(JSON.stringify(rec.form), 'utf8') > limits.maxFormBytes) throw limit('The form exceeds its limit.');
}

/** W7-BackupRecovery: the state of one session, built from its records. `values` keeps unit and series content in memory. */
function newState(values) {
  return {
    values,
    baseVersion: null,
    skipped: {},
    units: values ? new Map() : null,
    unitGen: new Map(),
    unitGeneration: 0,
    savedGeneration: 0,
    savedVersion: null,
    series: new Map(),
    form: { formGeneration: 0, open: false, record: null },
    clientSeqs: new Map(),
    clientSeqHigh: 0,
    coversSeq: 0,
    lastSeq: 0,
    lastAt: null,
    validBytes: 0,
    damaged: null,
    handle: null,
  };
}

function newSeriesEntry() {
  // W7-BackupRecovery (N-R1, O-1): restoredSeriesGeneration is set by the additive record series-restored (DATENVERTRAG §6.3).
  return { seriesGeneration: 0, savedSeriesGeneration: 0, savedVersion: null, baseSeriesVersion: null, value: null, restoredSeriesGeneration: 0, restoredAs: null, restoredContentHash: null };
}

function applyRecord(state, rec) {
  switch (rec.t) {
    case 'units':
      for (const [key, value] of Object.entries(rec.units)) {
        state.unitGen.set(key, rec.generation);
        if (state.values) {
          if (value === null) state.units.delete(key);
          else state.units.set(key, value);
        }
      }
      state.unitGeneration = Math.max(state.unitGeneration, rec.generation);
      break;
    case 'series': {
      const prev = state.series.get(rec.seriesId) ?? newSeriesEntry();
      state.series.set(rec.seriesId, {
        ...prev,
        seriesGeneration: Math.max(prev.seriesGeneration, rec.seriesGeneration),
        baseSeriesVersion: rec.baseSeriesVersion ?? null,
        value: state.values ? rec.value : null,
      });
      break;
    }
    case 'series-saved': {
      const prev = state.series.get(rec.seriesId) ?? newSeriesEntry();
      if (rec.seriesGeneration >= prev.savedSeriesGeneration) {
        state.series.set(rec.seriesId, { ...prev, savedSeriesGeneration: rec.seriesGeneration, savedVersion: rec.version });
      }
      break;
    }
    case 'series-restored': {
      // W7-BackupRecovery (N-R1, O-1): the track of this generation is acknowledged after a verified write of another world.
      const prev = state.series.get(rec.seriesId) ?? newSeriesEntry();
      if (rec.seriesGeneration >= prev.restoredSeriesGeneration) {
        state.series.set(rec.seriesId, { ...prev, restoredSeriesGeneration: rec.seriesGeneration, restoredAs: rec.restoredAs, restoredContentHash: rec.contentHash });
      }
      break;
    }
    case 'form':
      state.form = { formGeneration: rec.formGeneration, open: true, record: rec.form };
      break;
    case 'form-clear':
      state.form = { formGeneration: rec.formGeneration, open: false, record: null };
      break;
    case 'saved':
      if (rec.generation >= state.savedGeneration) {
        state.savedGeneration = rec.generation;
        state.savedVersion = rec.version;
      }
      break;
    default:
      break;
  }
  if (rec.clientSeq !== undefined) {
    state.clientSeqs.set(rec.clientSeq, rec.seq);
    state.clientSeqHigh = Math.max(state.clientSeqHigh, rec.clientSeq);
  }
  if (typeof rec.at === 'string' && (state.lastAt === null || rec.at > state.lastAt)) state.lastAt = rec.at;
  state.lastSeq = rec.seq;
}

/** W7-BackupRecovery: complete verification of a blob (DATENVERTRAG §2.3, B1) before any record refers to it. */
async function verifyBlob(objects, blob, kind, signal) {
  try {
    for await (const chunk of objects.readBlob(blob, { kind, signal })) {
      if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array)) throw corrupt('A blob chunk is not bytes.');
    }
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND') throw corrupt('A referenced blob is missing.', { reason: 'missing-blob' });
    throw error;
  }
}

async function readBlobBytes(objects, blob, kind, signal) {
  checkProjectCapacity(blob.size);
  const parts = [];
  let total = 0;
  for await (const chunk of objects.readBlob(blob, { kind, signal })) {
    parts.push(chunk);
    total += chunk.length;
  }
  return Buffer.concat(parts, total);
}

async function readWorkspace(objects, value, signal) {
  if (isBlobRef(value)) {
    // Older writers spilled the entire ordinary workspace. Only inline
    // manifests have their board references budgeted and verified separately.
    const bytes = await readBlobBytes(objects, value.$blob, UNIT_BLOB_KIND, signal);
    const workspace = parseJsonBytes(bytes, 'The recovery workspace contains invalid JSON.');
    if (!isPlainObject(workspace) || Object.hasOwn(workspace, '$blob') ||
        typeof workspace.corkboard?.version === 'string') {
      throw corrupt('A workspace blob cannot contain a journal marker.');
    }
    return workspace;
  }
  return resolveBoardSet(value, async blob =>
    parseJsonBytes(await readBlobBytes(objects, blob, UNIT_BLOB_KIND, signal), 'A recovery board contains invalid JSON.'));
}

async function readStructureBlob(objects, blob, signal) {
  const bytes = await readBlobBytes(objects, blob, UNIT_BLOB_KIND, signal);
  const structure = parseJsonBytes(bytes, 'The recovery structure contains invalid JSON.');
  if (!Array.isArray(structure) || structure.some(chapter => !Array.isArray(chapter?.sceneIds) ||
      chapter.sceneIds.some(id => typeof id !== 'string' || !isUnitKey('scene:' + id)))) {
    throw corrupt('The recovery structure contains an invalid scene list.');
  }
  return structure;
}

function parseJsonBytes(bytes, message) {
  try {
    return JSON.parse(decodeProjectText(bytes).replace(/^\uFEFF/u, ''));
  } catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    throw corrupt(message);
  }
}

// A full state supplies ordinary editor values. Journal references are legal
// only in the enclosing wire command, never inside this project.
async function readProjectState(objects, descriptor, projectId) {
  let bytes;
  try {
    bytes = await readBlobBytes(objects, descriptor, UNIT_BLOB_KIND);
  } catch (error) {
    if (error.code === 'E_STORAGE_NOT_FOUND') throw corrupt('The recovery project state is missing.');
    throw error;
  }
  const project = parseJsonBytes(bytes, 'The recovery project state contains invalid JSON.');
  if (!isPlainObject(project) || project.id !== projectId || !Array.isArray(project.chapters) ||
      Object.hasOwn(project, 'snapshots') || typeof project.workspace?.corkboard?.version === 'string')
    throw corrupt('Invalid recovery project state.');
  if (![1, 2].includes(project.schemaVersion) && !isExternalizedProjectSchema(project.schemaVersion))
    throw unsupported('Unsupported recovery project schema.');
  const sceneIds = new Set();
  for (const chapter of project.chapters) {
    if (!Array.isArray(chapter?.scenes) || Object.hasOwn(chapter, 'blocks') || Object.hasOwn(chapter, 'sceneIds'))
      throw corrupt('Invalid recovery chapter.');
    for (const scene of chapter.scenes) {
      if (!Array.isArray(scene?.blocks) || sceneIds.has(scene.id)) throw corrupt('Invalid recovery scene.');
      sceneIds.add(scene.id);
    }
  }
  const units = new Map(Object.entries(splitProjectUnits(project)));
  for (const [key, value] of units) {
    if (!isUnitKey(key) || (isPlainObject(value) && Object.hasOwn(value, '$blob')))
      throw corrupt('Invalid unit in recovery project state.');
  }
  return units;
}

function identityEqual(materialized, current) {
  try {
    return isDeepStrictEqual(validateProject(structuredClone(materialized)), validateProject(structuredClone(current)));
  } catch (error) {
    throwIfProjectCapacityError(error);
    return false;
  }
}

function validProjectEnvelope(value) {
  return isPlainObject(value) && isCount(value.version) && isPlainObject(value.project);
}

function normalizeProjectFiles(input) {
  const entries = input instanceof Map ? [...input] : isPlainObject(input) ? Object.entries(input) : null;
  if (!entries) throw invalid('projectFiles must be a map.');
  const map = new Map();
  for (const [projectId, file] of entries) {
    assertProjectId(projectId);
    if (file !== null) assertAbsolute(file, 'project file');
    map.set(projectId, file);
  }
  return map;
}

function sceneOrder(units) {
  const order = [];
  const structure = units.get('structure');
  if (Array.isArray(structure)) {
    for (const chapter of structure) {
      for (const id of Array.isArray(chapter?.sceneIds) ? chapter.sceneIds : []) order.push(id);
    }
  }
  const listed = new Set(order);
  for (const key of units.keys()) {
    if (key.startsWith('scene:') && !listed.has(key.slice(6))) order.push(key.slice(6));
  }
  return order;
}

function textOfScene(scene) {
  try {
    return blocksText(Array.isArray(scene?.blocks) ? scene.blocks : []);
  } catch (error) {
    throwIfProjectCapacityError(error);
    return '';
  }
}

// W7-BackupRecovery (N-R2): form fields. The renderer stores generic fields as label_n/value_n pairs (app.js recoveryFormFields);
// the readable label of a pair is its label text, never the internal key. Other keys keep their key as the name.
const FORM_LABEL_KEY = /^label_(\d{1,4})$/u;
const FORM_VALUE_KEY = /^value_(\d{1,4})$/u;

/** Unicode code points of a text (a surrogate pair counts once). */
function codePointCount(text) {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    count += 1;
  }
  return count;
}

/** The first `max` code points of a text; a surrogate pair is never split, so the preview holds no broken character. */
function clipCodePoints(text, max) {
  if (text.length <= max) return text;
  let end = 0;
  let count = 0;
  while (end < text.length && count < max) {
    const code = text.charCodeAt(end);
    const next = end + 1 < text.length ? text.charCodeAt(end + 1) : 0;
    const pair = code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    end += pair ? 2 : 1;
    count += 1;
  }
  return text.slice(0, end);
}

/** A readable label for a field that has no label of its own, e.g. `dailyGoal` → `Daily goal`. */
function humanizeKey(key) {
  const words = String(key).replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_.-]+/gu, ' ').trim().toLowerCase();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** The kind and the typed value of one stored form value; `text` is its textual form (used for the limits and the preview). */
function formFieldValue(value) {
  if (value === null || value === undefined) return { kind: 'empty', value: '', text: '' };
  if (typeof value === 'boolean') return { kind: 'checkbox', value, text: String(value) };
  if (typeof value === 'number') return { kind: 'number', value, text: String(value) };
  const text = typeof value === 'string' ? value : String(value);
  if (text.length === 0) return { kind: 'empty', value: '', text };
  return { kind: /[\r\n]/u.test(text) ? 'multiline' : 'text', value: text, text };
}

/** The readable fields of a stored form in stored order: { name, label, kind, value, text }. Nothing is shortened here. */
function readableFormFields(fields) {
  const source = isPlainObject(fields) ? fields : {};
  const entries = Object.keys(source);
  const consumed = new Set();
  const out = [];
  for (const key of entries) {
    if (consumed.has(key)) continue;
    const match = FORM_LABEL_KEY.exec(key) ?? FORM_VALUE_KEY.exec(key);
    if (match) {
      const labelKey = `label_${match[1]}`;
      const valueKey = `value_${match[1]}`;
      const hasLabel = Object.hasOwn(source, labelKey);
      const hasValue = Object.hasOwn(source, valueKey);
      if (hasLabel || hasValue) {
        consumed.add(labelKey);
        consumed.add(valueKey);
        out.push({
          name: hasValue ? valueKey : labelKey,
          label: hasLabel && typeof source[labelKey] === 'string' ? source[labelKey] : '',
          ...formFieldValue(hasValue ? source[valueKey] : null),
        });
        continue;
      }
    }
    out.push({ name: key, label: match ? '' : humanizeKey(key), ...formFieldValue(source[key]) });
  }
  return out;
}

/** The preview of the fields: values cut at `max` code points, with `truncated` and `fullChars` (SCHNITTSTELLE §13). */
function previewFormFields(fields, max) {
  return readableFormFields(fields).map(field => {
    const fullChars = codePointCount(field.text);
    return {
      name: field.name,
      label: clipCodePoints(field.label.trim(), 200),
      kind: field.kind,
      value: clipCodePoints(field.text, max),
      truncated: fullChars > max,
      fullChars,
    };
  });
}

/** The complete fields for readFormDraft: typed values, `chars` = code points of the textual form. */
function fullFormFields(fields) {
  return readableFormFields(fields).map(field => ({
    name: field.name,
    label: clipCodePoints(field.label.trim(), 500),
    kind: field.kind,
    value: field.value,
    chars: codePointCount(field.text),
  }));
}

/** The preview of an open form (RecoveryPreview.form): shortened values, `complete` only when nothing was cut. */
function previewForm(record, limits) {
  const all = previewFormFields(record.fields, limits.maxPreviewFieldChars);
  const fields = all.slice(0, limits.maxFormFields);
  return {
    kind: clip(record.kind, 100),
    label: clip(record.label, 500),
    fields,
    complete: fields.length === all.length && fields.every(field => field.truncated === false),
    totalChars: all.reduce((sum, field) => sum + field.fullChars, 0),
  };
}

/**
 * W7-BackupRecovery: checks the recovery root before it is used (R-10). Rejects the system temp folder and the installation
 * folder, and everything below them. An existing `recovery-root.json` must be of a known format; with `create`, a missing
 * marker is written. Returns { root, rootId } (rootId null when no marker exists and create is false).
 */
export async function checkRecoveryRoot(root, { tmpDir = os.tmpdir(), installDir = null, create = false, fsOps = {}, now = Date.now } = {}) {
  assertAbsolute(root, 'root');
  const ops = { ...defaultFs, ...fsOps };
  const fold = value => (process.platform === 'win32' ? value.toLowerCase() : value);
  const normalized = path.resolve(root);
  const within = (child, parent) => {
    const rel = path.relative(fold(path.resolve(parent)), fold(child));
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  };
  if (within(fold(normalized), tmpDir)) throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The recovery folder must not be in the system temp folder.', { detail: { reason: 'system-temp' } });
  if (installDir !== null && within(fold(normalized), assertAbsolute(installDir, 'installDir'))) {
    throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The recovery folder must not be in the installation folder.', { detail: { reason: 'install-directory' } });
  }
  const file = path.join(normalized, ROOT_FILE);
  let text = null;
  try {
    text = await ops.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw toStorageError(error, 'read-root');
  }
  if (text !== null) return { root: normalized, rootId: readRootMarker(text) };
  if (!create) return { root: normalized, rootId: null };
  await ops.mkdir(normalized, { recursive: true });
  const rootId = randomUUID();
  const body = { format: ROOT_FORMAT, formatVersion: FORMAT_VERSION, rootId, createdAt: iso(now()) };
  try {
    await writeFileAtomic(file, jsonBytes(body), { exclusive: true, fsOps: ops });
  } catch (error) {
    if (error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT') return { root: normalized, rootId: await checkedMarkerId(file, ops) };
    throw error;
  }
  return { root: normalized, rootId };
}

async function checkedMarkerId(file, ops) {
  return readRootMarker(await ops.readFile(file, 'utf8'));
}

function readRootMarker(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt('The recovery root marker is not valid JSON.');
  }
  if (!isPlainObject(value) || value.format !== ROOT_FORMAT) throw unsupported('Unknown recovery root marker.');
  if (value.formatVersion !== FORMAT_VERSION) throw unsupported('Unsupported recovery root version.');
  if (typeof value.rootId !== 'string' || !UUID_RE.test(value.rootId)) throw corrupt('The recovery root id is invalid.');
  return value.rootId;
}

/**
 * W7-BackupRecovery: the recovery store of one recovery root (SCHNITTSTELLE §7). Writes run under the session lock
 * (ObjectStore.withLock on <session>/lock) and in the order of a serial queue; reads take no lock and never repair.
 * `isProcessAlive` is required and must be injected (the liveness checker of the worker), never the default probe.
 */
export class RecoveryStore {
  #root;
  #owner;
  #isProcessAlive;
  #now;
  #limits;
  #fs;
  #hooks;
  #withSessionLock;
  #cache = new Map();
  #queue = Promise.resolve();
  #projectFiles = new Map();

  constructor(root, { owner = null, isProcessAlive, now = Date.now, limits = {}, fsOps = {}, hooks = {}, withSessionLock } = {}) {
    assertAbsolute(root, 'root');
    if (owner !== null && !isOwnerRecord(owner)) throw invalid('owner must be an owner record or null.');
    if (typeof isProcessAlive !== 'function') throw invalid('isProcessAlive must be injected.');
    for (const [key, value] of Object.entries(limits)) {
      if (!Object.hasOwn(RECOVERY_LIMITS, key)) throw invalid('Unknown recovery limit.');
      if (!Number.isSafeInteger(value) || value < 1) throw invalid('Recovery limits must be positive integers.');
    }
    this.#root = path.resolve(root);
    this.#owner = owner;
    this.#isProcessAlive = isProcessAlive;
    this.#now = now;
    this.#limits = Object.freeze({ ...RECOVERY_LIMITS, ...limits });
    // rmdir is not in defaultFs; injected fsOps override every primitive, as in the other storage modules.
    this.#fs = { ...defaultFs, rmdir: fs.rmdir, ...fsOps };
    this.#hooks = hooks;
    this.#withSessionLock = withSessionLock ?? ((dir, task, options) => this.#objectsFor(dir, { create: true }).withLock(task, options));
  }

  get root() {
    return this.#root;
  }

  #dir(projectId, sessionKey) {
    return path.join(this.#root, projectId, sessionKey);
  }

  #objectsFor(dir, { create = false } = {}) {
    return new ObjectStore(dir, { create, hostId: this.#owner?.hostId ?? null, isProcessAlive: this.#isProcessAlive, now: this.#now, fsOps: this.#fs });
  }

  #serial(task) {
    const run = this.#queue.then(() => task());
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  // W7-BackupRecovery: The session must exist before anything is created under it, so that a foreign or stale identifier leaves no folders.
  async #locked(dir, task) {
    if (!(await this.#pathExists(path.join(dir, RECOVERY_FILE)))) throw notFound('The recovery session does not exist.');
    return this.#withSessionLock(dir, async () => {
      await this.#objectsFor(dir, { create: true }).init();
      return task();
    }, { timeoutMs: this.#limits.lockTimeoutMs });
  }

  async #pathExists(file) {
    try {
      await this.#fs.stat(file);
      return true;
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw toStorageError(error, 'stat');
    }
  }

  async #ensureRootMarker() {
    const file = path.join(this.#root, ROOT_FILE);
    let text = null;
    try {
      text = await this.#fs.readFile(file, 'utf8');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'read-root');
    }
    if (text !== null) {
      readRootMarker(text);
      return;
    }
    await this.#fs.mkdir(this.#root, { recursive: true });
    const body = { format: ROOT_FORMAT, formatVersion: FORMAT_VERSION, rootId: randomUUID(), createdAt: iso(this.#now()) };
    try {
      await writeFileAtomic(file, jsonBytes(body), { exclusive: true, fsOps: this.#fs });
    } catch (error) {
      if (!(error instanceof StorageError && error.code === 'E_STORAGE_CONFLICT')) throw error;
    }
  }

  async #readMeta(dir) {
    let text;
    try {
      text = await this.#fs.readFile(path.join(dir, RECOVERY_FILE), 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') throw notFound('The recovery session does not exist.');
      throw toStorageError(error, 'read-session');
    }
    const meta = parseJsonBytes(Buffer.from(text, 'utf8'), 'The session file is not valid JSON.');
    if (!isPlainObject(meta) || meta.format !== META_FORMAT) throw unsupported('Unknown recovery session format.');
    if (meta.formatVersion !== FORMAT_VERSION) throw unsupported('Unsupported recovery session version.');
    assertProjectId(meta.projectId);
    assertSessionKey(meta.sessionKey);
    if (!isCount(meta.segment) || meta.segment < 1 || !isCount(meta.baseVersion)) throw corrupt('The session file is invalid.');
    return meta;
  }

  async #sizeOf(file) {
    try {
      return (await this.#fs.stat(file)).size;
    } catch (error) {
      if (error?.code === 'ENOENT') return -1;
      throw toStorageError(error, 'stat-journal');
    }
  }

  async #readProjectBase(file) {
    const stat = await this.#fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > this.#limits.maxProjectBytes)
      throw limit('The project file is not a file within the project size limit.');
    const source = await readProjectFile(file, stat, {
      fsOps: this.#fs, allowExistingOversize: true, maxProjectBytes: this.#limits.maxProjectBytes,
    });
    if (source.logicalBytes > this.#limits.maxProjectBytes) throw limit('The project exceeds the recovery budget.');
    return source;
  }

  async #readProjectEnvelope(file) {
    if (!file) return null;
    try {
      const { text } = await this.#readProjectBase(file);
      const value = JSON.parse(text);
      return validProjectEnvelope(value) ? { version: value.version, project: value.project } : null;
    } catch (error) {
      if (isProjectCapacityError(error)) throw projectCapacityError();
      return null;
    }
  }

  #journalFile(dir, segment) {
    return path.join(dir, `journal-${segment}.log`);
  }

  // W7-BackupRecovery: Reads the valid prefix of the active segment. Read only; damage is reported, never repaired here.
  async #scan(dir, { values, signal, requireSavedGeneration = false, screenPending = false }) {
    const meta = await this.#readMeta(dir);
    const file = this.#journalFile(dir, meta.segment);
    const state = newState(values);
    state.segment = meta.segment;
    state.meta = meta;
    const iterator = iterateRecords(file, { fsOps: this.#fs });
    try {
      let first = true;
      let step = await iterator.next();
      while (!step.done) {
        checkSignal(signal);
        const rec = recordOf(step.value.payload);
        if (first) {
          if (rec.t === 'open') {
            if (rec.projectId !== meta.projectId || rec.sessionKey !== meta.sessionKey) throw corrupt('The base record belongs to another session.');
            await this.#initOpen(state, rec, dir, values, signal);
            if (screenPending) await verifyBlob(this.#objectsFor(dir), rec.base.blob, UNIT_BLOB_KIND, signal);
          } else if (rec.t === 'checkpoint') {
            // A checkpoint can contain the entire manuscript. Leave it to the authoritative open.
            if (requireSavedGeneration) return null;
            await this.#initCheckpoint(state, rec, dir, values, signal);
          } else {
            throw corrupt('The journal has no base record.', { reason: 'no-base' });
          }
          first = false;
        } else {
          if (rec.t === 'open' || rec.t === 'checkpoint') throw corrupt('A base record stands in the middle of a segment.');
          // Blob identity alone cannot validate a spilled JSON unit. Defer
          // all external values and board sets to authoritative resolution.
          if (screenPending && (rec.t === 'units' && Object.entries(rec.units).some(
            ([key, value]) => key === 'core:workspace' || isBlobRef(value)) ||
            rec.t === 'series' && isBlobRef(rec.value))) return null;
          applyRecord(state, rec);
        }
        step = await iterator.next();
      }
      const { validBytes, damaged } = step.value;
      if (first) {
        const error = corrupt('The journal has no valid base record.', { reason: 'no-base' });
        error.damaged = damaged;
        throw error;
      }
      state.validBytes = validBytes;
      state.damaged = damaged;
      return state;
    } finally {
      await iterator.return();
    }
  }

  async #initOpen(state, rec, dir, values, signal) {
    if (!isCount(rec.baseVersion) || !isPlainObject(rec.base) || !isBlobDescriptor(rec.base.blob)) throw corrupt('The base record is invalid.');
    state.baseVersion = rec.baseVersion;
    state.lastSeq = rec.seq;
    state.lastAt = typeof rec.at === 'string' ? rec.at : null;
    if (!values) return;
    const objects = this.#objectsFor(dir);
    const bytes = await readBlobBytes(objects, rec.base.blob, UNIT_BLOB_KIND, signal);
    const base = parseJsonBytes(bytes, 'The base of the session is not valid.');
    const envelope = await decodeOpeningBase(base, rec.projectId, rec.baseVersion, this.#limits.maxProjectBytes);
    if (!validProjectEnvelope(envelope)) throw corrupt('The base of the session is not valid.');
    state.skipped = pickSkipped(envelope.project);
    state.units = new Map(Object.entries(splitProjectUnits(envelope.project)));
  }

  async #initCheckpoint(state, rec, dir, values, signal) {
    if (!isPlainObject(rec.base) || !isBlobDescriptor(rec.base.blob) || !isCount(rec.coversSeq)) throw corrupt('The checkpoint record is invalid.');
    const objects = this.#objectsFor(dir);
    const doc = parseJsonBytes(await readBlobBytes(objects, rec.base.blob, UNIT_BLOB_KIND, signal), 'The checkpoint is not valid.');
    if (!isPlainObject(doc) || doc.format !== CHECKPOINT_FORMAT) throw unsupported('Unknown checkpoint format.');
    if (doc.formatVersion !== FORMAT_VERSION) throw unsupported('Unsupported checkpoint version.');
    if (!isCount(doc.baseVersion) || !isCount(doc.unitGeneration) || !isCount(doc.savedGeneration) || !isCount(doc.clientSeq)) {
      throw corrupt('The checkpoint is invalid.');
    }
    state.baseVersion = doc.baseVersion;
    state.unitGeneration = doc.unitGeneration;
    state.savedGeneration = doc.savedGeneration;
    state.savedVersion = doc.savedVersion ?? null;
    state.clientSeqHigh = doc.clientSeq;
    if (rec.clientSeq === doc.clientSeq) state.clientSeqs.set(doc.clientSeq, rec.seq);
    state.coversSeq = rec.coversSeq;
    state.lastSeq = rec.seq;
    state.lastAt = typeof rec.at === 'string' ? rec.at : null;
    for (const [key, generation] of Object.entries(isPlainObject(doc.changed) ? doc.changed : {})) state.unitGen.set(key, generation);
    const form = isPlainObject(doc.form) ? doc.form : { formGeneration: 0, open: false, record: null };
    state.form = { formGeneration: form.formGeneration ?? 0, open: form.open === true, record: form.record ?? null };
    for (const [seriesId, entry] of Object.entries(isPlainObject(doc.series) ? doc.series : {})) {
      state.series.set(seriesId, {
        seriesGeneration: entry.seriesGeneration ?? 0,
        savedSeriesGeneration: entry.savedSeriesGeneration ?? 0,
        savedVersion: entry.savedVersion ?? null,
        baseSeriesVersion: entry.baseSeriesVersion ?? null,
        // W7-BackupRecovery (N-R1, O-1): older checkpoints have no restored fields; they read as none.
        restoredSeriesGeneration: entry.restoredSeriesGeneration ?? 0,
        restoredAs: entry.restoredAs ?? null,
        restoredContentHash: entry.restoredContentHash ?? null,
        value: values ? (entry.value ?? null) : null,
      });
    }
    if (values) {
      if (!isPlainObject(doc.project)) throw corrupt('The checkpoint holds no project.');
      state.skipped = pickSkipped(doc.project);
      state.units = new Map(Object.entries(splitProjectUnits(doc.project)));
    }
  }

  // W7-BackupRecovery: Replaces the content of every blob-referenced unit and series value with its verified JSON value.
  async #resolvedUnits(state, dir, signal) {
    const units = new Map();
    if (state.units === null) return units;
    const objects = this.#objectsFor(dir);
    // A structural edit can remove a scene without writing a tombstone for
    // its old blob. Resolve the current structure first, even when the
    // author worker spilled it to keep a coalesced journal record small.
    const storedStructure = state.units.get('structure');
    const spilled = isBlobRef(storedStructure);
    let total = spilled ? storedStructure.$blob.size : 0;
    if (total > this.#limits.maxProjectBytes) throw limit('The journal references too much data.');
    const structure = spilled ? await readStructureBlob(objects, storedStructure.$blob, signal) : storedStructure;
    if (structure !== undefined) units.set('structure', structure);
    const activeScenes = Array.isArray(structure)
      ? new Set(structure.flatMap(chapter => Array.isArray(chapter?.sceneIds) ? chapter.sceneIds : []))
      : null;
    for (const [key, value] of state.units) {
      if (key === 'structure') continue;
      if (activeScenes && key.startsWith('scene:') && !activeScenes.has(key.slice(6))) continue;
      const additional = isBlobRef(value) ? value.$blob.size : key === 'core:workspace' ? boardSetBytes(value) : 0;
      if (additional) {
        total += additional;
        checkProjectCapacity(total, this.#limits.maxProjectBytes);
      }
      if (key === 'core:workspace') {
        units.set(key, await readWorkspace(objects, value, signal));
      } else if (isBlobRef(value)) {
        const kind = key.startsWith('scene:') ? SCENE_BLOB_KIND : UNIT_BLOB_KIND;
        units.set(key, parseJsonBytes(await readBlobBytes(objects, value.$blob, kind, signal), 'A unit blob is not valid JSON.'));
      } else {
        units.set(key, value);
      }
    }
    return units;
  }

  async #resolvedSeriesValue(value, dir, signal) {
    if (value === null || value === undefined) return null;
    if (!isBlobRef(value)) return value;
    return parseJsonBytes(await readBlobBytes(this.#objectsFor(dir), value.$blob, SERIES_BLOB_KIND, signal), 'A series blob is not valid JSON.');
  }

  #changedKeys(state) {
    if (state.unitGeneration <= state.savedGeneration) return [];
    return [...state.unitGen].filter(([, generation]) => generation > state.savedGeneration).map(([key]) => key);
  }

  #projectOpenByJournal(state) {
    return state.unitGeneration > state.savedGeneration;
  }

  async #projectIdentitySaved(state, dir, projectFile, signal, resolved) {
    if (!this.#projectOpenByJournal(state)) return true;
    const current = resolved ? resolved.current : await this.#readProjectEnvelope(projectFile);
    if (!current) return false;
    const units = resolved?.units ?? await this.#resolvedUnits(state, dir, signal);
    const materialized = joinProjectUnits({ ...state.skipped }, units);
    return identityEqual(materialized, current.project);
  }

  #seriesOpen(entry) {
    // W7-BackupRecovery (N-R1, O-1): a track is open while its generation is neither saved nor restored (DATENVERTRAG §6.4).
    return entry.seriesGeneration > Math.max(entry.savedSeriesGeneration, entry.restoredSeriesGeneration ?? 0);
  }

  async #trackOf(state, dir, projectFile, signal, resolved) {
    const projectSaved = await this.#projectIdentitySaved(state, dir, projectFile, signal, resolved);
    return {
      projectSaved,
      projectOpen: !projectSaved,
      series: [...state.series].map(([seriesId, entry]) => ({ seriesId, state: this.#seriesOpen(entry) ? 'open' : 'saved' })),
      form: state.form.open ? 'open' : 'none',
    };
  }

  // Keep the summary, comparisons and restored values on one verified read.
  // A later operation resolves its own current root and journal objects again.
  async #sessionView({ projectId, sessionKey, dir, state, hint, signal }) {
    const meta = state.meta;
    const projectFile = this.#projectFiles.get(projectId) ?? null;
    const folderExists = projectFile !== null && await this.#pathExists(projectFile);
    const saved = folderExists ? await this.#readProjectEnvelope(projectFile) : null;
    const current = saved?.project.id === projectId ? saved : null;
    const currentVersion = current ? current.version : null;
    const units = state.values ? await this.#resolvedUnits(state, dir, signal) : new Map();
    const tracks = await this.#trackOf(state, dir, projectFile, signal, { current, units });
    const changed = tracks.projectOpen ? this.#changedKeys(state) : [];
    const order = state.values ? sceneOrder(units) : [];
    const changedSet = new Set(changed.filter(key => key.startsWith('scene:')).map(key => key.slice(6)));
    const changedScenes = order.filter(id => changedSet.has(id)).slice(0, this.#limits.maxSummaryScenes)
      .map(id => ({ sceneId: id, title: clip(units.get(`scene:${id}`)?.title, 500) }));
    const areas = [...new Set([
      ...changed.map(areaOfUnitKey),
      ...tracks.series.filter(entry => entry.state === 'open').map(() => 'series'),
      ...(tracks.form === 'open' ? ['form'] : []),
    ])];
    const coreTitle = units.get('core:title');
    const updatedAt = state.lastAt ?? meta.updatedAt ?? meta.createdAt ?? iso(0);
    const integrity = state.damaged === null ? 'ok' : state.damaged.middle ? 'damaged' : 'tail-damaged';
    const summary = {
      recoveryId: `${projectId}/${sessionKey}`,
      projectId,
      sessionKey,
      projectTitle: clip(typeof coreTitle === 'string' ? coreTitle : meta.projectTitle, 500),
      // The copy decision concerns the recovered state, which may differ from project.json.
      // Resolved units are already available in this worker; never reread full manuscripts in Main.
      seriesLinked: state.values ? typeof units.get('core:series')?.id === 'string' : null,
      projectDirectory: folderExists ? path.dirname(projectFile) : null,
      updatedAt,
      baseVersion: meta.baseVersion,
      currentVersion,
      areas,
      changedScenes,
      formDraft: state.form.open && isPlainObject(state.form.record)
        ? { kind: clip(state.form.record.kind, 100), label: clip(state.form.record.label, 500) } : null,
      integrity,
      canRestoreInPlace: folderExists && currentVersion !== null,
      tracks: {
        project: tracks.projectOpen ? 'open' : 'saved',
        series: tracks.series,
        form: tracks.form,
      },
      missingAreas: folderExists ? [] : [...ABSENT_AREAS],
      completeFrom: null,
      hint: hint ? 'too-many-sessions' : null,
      lastSeq: state.lastSeq,
    };
    return { summary, current, units };
  }

  async #damagedSummary({ projectId, sessionKey, meta }) {
    const projectFile = this.#projectFiles.get(projectId) ?? null;
    const folderExists = projectFile !== null && await this.#pathExists(projectFile);
    return {
      recoveryId: `${projectId}/${sessionKey}`,
      projectId,
      sessionKey,
      projectTitle: clip(meta.projectTitle, 500),
      seriesLinked: null,
      projectDirectory: null,
      updatedAt: meta.updatedAt ?? meta.createdAt ?? iso(0),
      baseVersion: meta.baseVersion,
      currentVersion: null,
      areas: [],
      changedScenes: [],
      formDraft: null,
      integrity: 'damaged',
      canRestoreInPlace: false,
      tracks: { project: 'open', series: [], form: 'none' },
      missingAreas: folderExists ? [] : [...ABSENT_AREAS],
      completeFrom: null,
      hint: null,
      lastSeq: 0,
    };
  }

  /**
   * W7-BackupRecovery: creates the session of an editing session (DATENVERTRAG §6.3 `open`): the saved project file is
   * stored as the base blob after its revision and structure were checked. An existing session with the same key is
   * returned unchanged (idempotent); a folder without its record is never overwritten.
   */
  async ensureBase({ projectId, sessionKey, projectFile, expectedVersion, expectedDigest, verifiedOpening, projectTitle = '', projectDirectory = null, notice = null }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    assertAbsolute(projectFile, 'projectFile');
    if (!isCount(expectedVersion)) throw invalid('expectedVersion must be a non-negative integer.');
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(async () => {
      await this.#ensureRootMarker();
      if (await this.#pathExists(path.join(dir, RECOVERY_FILE))) {
        const meta = await this.#readMeta(dir);
        const state = await this.#scan(dir, { values: false });
        return { created: false, baseVersion: meta.baseVersion, seq: state.lastSeq };
      }
      // A discarded key is never reused: the tombstone stays, so nothing is replaced (DATENVERTRAG §6.7).
      if (await this.#exists(path.join(dir, TOMBSTONE_FILE))) throw conflict('The session was discarded; nothing was replaced.', { reason: 'session-discarded' });
      if (await this.#pathExists(dir)) throw conflict('A session folder without its record exists; nothing was replaced.', { reason: 'session-incomplete' });
      // Leftovers of earlier discards of this project are removed now (never by the read-only discover).
      await this.#removeTombstones(path.join(this.#root, projectId), { except: sessionKey });
      let bytes, recheck;
      if (verifiedOpening) {
        const base = await encodeOpeningBase(verifiedOpening, {
          projectId, projectFile, expectedVersion, expectedDigest, limit:this.#limits.maxProjectBytes,
        });
        bytes = base.data;
        recheck = base.recheck;
      } else {
        const source = await this.#readProjectBase(projectFile).catch(error => {
          throw error?.code === 'ENOENT' ? notFound('The project file does not exist.') : toStorageError(error, 'stat-project');
        });
        if (expectedDigest !== undefined && source.revision.digest !== expectedDigest)
          throw conflict('The saved project changed before recovery started.', { reason: 'disk-changed' });
        // The session must remain recoverable after the entire book folder is lost.
        let envelope;
        try { envelope = JSON.parse(source.text); }
        catch (error) { throwIfProjectCapacityError(error); throw corrupt('The project file is not valid JSON.'); }
        if (!validProjectEnvelope(envelope)) throw corrupt('The project file has no valid envelope.');
        if (envelope.project.id !== projectId) throw conflict('Unexpected project identity.', { reason: 'disk-changed' });
        if (envelope.version !== expectedVersion) throw conflict('The saved revision differs from the expected one.', { reason: 'revision', current: envelope.version });
        try {
          validateProject(envelope.project);
        } catch (error) {
          throwIfProjectCapacityError(error);
          throw corrupt('The project file does not pass validation.');
        }
        bytes = Buffer.from(source.text, 'utf8');
      }
      const objects = this.#objectsFor(dir, { create: true });
      await objects.init();
      const blob = await objects.putBlob(bytes, { kind: UNIT_BLOB_KIND });
      await verifyBlob(objects, blob, UNIT_BLOB_KIND);
      await recheck?.();
      const at = iso(this.#now());
      const file = this.#journalFile(dir, 1);
      await openLog(file, { create: true, baseSeq: 0, logId: randomUUID(), fsOps: this.#fs });
      const handle = await openLog(file, { fsOps: this.#fs });
      const record = { t: 'open', seq: 1, projectId, sessionKey, baseVersion: expectedVersion, base: { blob }, at };
      await appendRecord(handle, jsonBytes(record));
      const meta = {
        format: META_FORMAT,
        formatVersion: FORMAT_VERSION,
        projectId,
        sessionKey,
        projectTitle: clip(projectTitle, 500),
        projectDirectory: typeof projectDirectory === 'string' ? clip(projectDirectory, 4096) : null,
        baseVersion: expectedVersion,
        segment: 1,
        notice: typeof notice === 'string' ? clip(notice, 100) : null,
        createdAt: at,
        updatedAt: at,
      };
      await writeFileAtomic(path.join(dir, RECOVERY_FILE), jsonBytes(meta), { fsOps: this.#fs });
      this.#cache.delete(dir);
      return { created: true, baseVersion: expectedVersion, seq: 1 };
    });
  }

  /** W7-BackupRecovery: opens the active segment for writing: repairs a damaged tail first (B2), then keeps the state. */
  async #writable(dir) {
    const meta = await this.#readMeta(dir);
    const cached = this.#cache.get(dir);
    if (cached && cached.segment === meta.segment) {
      const size = await this.#sizeOf(this.#journalFile(dir, meta.segment));
      if (size === cached.state.validBytes && cached.state.damaged === null) return cached.state;
    }
    this.#cache.delete(dir);
    let state = await this.#scan(dir, { values: false });
    if (state.damaged !== null) {
      await this.#repair(dir, meta, state);
      state = await this.#scan(dir, { values: false });
      if (state.damaged !== null) throw corrupt('The journal stays damaged after the repair.', { reason: 'repair-failed' });
    }
    await this.#removeInactiveSegments(dir, state.segment);
    state.handle = await openLog(this.#journalFile(dir, state.segment), { fsOps: this.#fs });
    this.#cache.set(dir, { segment: state.segment, state });
    return state;
  }

  // W7-BackupRecovery: Older segments and a newer, never-activated segment (an interrupted switch) are ignored by the replay (the pointer
  // W7-BackupRecovery: decides) and removed here, under the session lock (DATENVERTRAG §6.6).
  async #removeInactiveSegments(dir, active) {
    const entries = await this.#fs.readdir(dir).catch(() => []);
    for (const name of entries) {
      const match = /^journal-(\d{1,9})\.log$/.exec(name);
      if (!match || Number(match[1]) === active) continue;
      await this.#fs.unlink(path.join(dir, name)).catch(error => {
        if (error?.code !== 'ENOENT') throw toStorageError(error, 'remove-inactive-segment');
      });
    }
  }

  // W7-BackupRecovery: Cuts the damaged tail (isolated in damaged/) or, when cutting fails, continues in a new segment from the valid prefix.
  async #repair(dir, meta, state) {
    const file = this.#journalFile(dir, meta.segment);
    const damagedDir = path.join(dir, 'damaged');
    const result = await repairLog(file, { validBytes: state.validBytes, damagedDir, fsOps: this.#fs });
    if (result.repaired || result.reason === 'already-valid') return;
    await isolateDamagedTail(file, { offset: state.validBytes }, damagedDir, { fsOps: this.#fs });
    await this.#compact(dir, meta, { damagedPrefix: true });
  }

  async #appendRecordTo(dir, state, rec, clientSeq) {
    const seq = state.handle.lastSeq + 1;
    const full = { ...rec, seq };
    if (clientSeq !== undefined) full.clientSeq = clientSeq;
    const bytes = jsonBytes(full);
    if (bytes.length > this.#limits.maxRecordBytes) throw limit('The record exceeds the journal record limit.');
    try {
      await appendRecord(state.handle, bytes, { maxRecordBytes: FRAMED_LOG_LIMITS.maxRecordBytes });
    } catch (error) {
      this.#cache.delete(dir);
      throw error;
    }
    applyRecord(state, full);
    state.validBytes = state.handle.validBytes;
    return seq;
  }

  #checkGenerations(state, rec) {
    if ((rec.t === 'units' || rec.t === 'project-state-v1') && rec.generation < state.unitGeneration) {
      throw conflict('The unit generation is older than the journaled one.', { reason: 'generation', journaled: state.unitGeneration });
    }
    if (rec.t === 'series') {
      const previous = state.series.get(rec.seriesId);
      if (previous && rec.seriesGeneration < previous.seriesGeneration) {
        throw conflict('The series generation is older than the journaled one.', { reason: 'series-generation' });
      }
    }
    if ((rec.t === 'form' || rec.t === 'form-clear') && rec.formGeneration < state.form.formGeneration) {
      throw conflict('The form generation is older than the journaled one.', { reason: 'form-generation' });
    }
  }

  async #verifyReferences(dir, rec, signal) {
    const objects = this.#objectsFor(dir);
    if (rec.t === 'units') {
      for (const [key, value] of Object.entries(rec.units)) {
        if (key === 'structure' && isBlobRef(value)) await readStructureBlob(objects, value.$blob, signal);
        else if (key === 'core:workspace') await readWorkspace(objects, value, signal);
        else if (isBlobRef(value)) await verifyBlob(objects, value.$blob, key.startsWith('scene:') ? SCENE_BLOB_KIND : UNIT_BLOB_KIND, signal);
      }
    }
    if (rec.t === 'series' && isBlobRef(rec.value)) await verifyBlob(objects, rec.value.$blob, SERIES_BLOB_KIND, signal);
  }

  /**
   * W7-BackupRecovery: appends one renderer record (DATENVERTRAG §6.3). Returns { seq, durable: true, duplicate }; a repeated
   * clientSeq returns the seq of the first copy and writes nothing (B6). Records of the server or the main process are refused.
   */
  async append({ projectId, sessionKey, clientSeq, record }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (!Number.isSafeInteger(clientSeq) || clientSeq < 1) throw invalid('clientSeq must be a positive integer.');
    if (!(record instanceof Uint8Array)) throw invalid('record must be bytes.');
    if (record.byteLength > this.#limits.maxRecordBytes) throw limit('The record exceeds the journal record limit.');
    const rec = recordOf(Buffer.from(record.buffer, record.byteOffset, record.byteLength));
    validateClientRecord(rec, this.#limits);
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#writable(dir);
      if (state.clientSeqs.has(clientSeq)) return { seq: state.clientSeqs.get(clientSeq), durable: true, duplicate: true };
      if (clientSeq <= state.clientSeqHigh) return { seq: state.coversSeq, durable: true, duplicate: true };
      this.#checkGenerations(state, rec);
      if (rec.t === 'project-state-v1') {
        // The atomic pointer switch commits this command. No older reader
        // should ever encounter the wire-only command as a journal frame.
        const { seq } = await this.#compact(dir, state.meta, { projectState: rec, clientSeq });
        return { seq, durable: true, duplicate: false };
      }
      await this.#verifyReferences(dir, rec);
      if (rec.at === undefined) rec.at = iso(this.#now());
      const seq = await this.#appendRecordTo(dir, state, rec, clientSeq);
      if (needsCheckpoint(state.handle, { maxRecords: this.#limits.maxSegmentRecords, maxBytes: this.#limits.maxSegmentBytes })) {
        try {
          await this.#compact(dir, await this.#readMeta(dir));
        } catch {
          // W7-BackupRecovery: The record is durable already; compaction is retried by a later append.
          this.#cache.delete(dir);
        }
      }
      return { seq, durable: true, duplicate: false };
    }));
  }

  /** W7-BackupRecovery: stores one blob of a unit or series (DATENVERTRAG §2.3). Returns { blob } after a complete check. */
  async appendBlob({ projectId, sessionKey, bytes, source, size, sha256, kind }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (!BLOB_KINDS.has(kind)) throw invalid('Unknown blob kind for the recovery journal.');
    if (!isCount(size) || size > this.#limits.maxBlobBytes || (kind === SERIES_BLOB_KIND && size > 32 * MiB)) throw limit('The blob exceeds its size limit.', { size: isCount(size) ? size : null });
    if (typeof sha256 !== 'string' || !HEX64_RE.test(sha256)) throw invalid('sha256 must be 64 lowercase hex characters.');
    const data = bytes ?? source;
    if (data === undefined || data === null) throw invalid('bytes or source is required.');
    if (bytes !== undefined && (!(bytes instanceof Uint8Array) || bytes.byteLength !== size)) throw invalid('The blob size does not match its bytes.');
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const objects = this.#objectsFor(dir, { create: true });
      await objects.init();
      const blob = await objects.putBlob(data, { kind });
      if (blob.size !== size || blob.sha256 !== sha256) throw corrupt('The blob differs from its announced size or hash.', { reason: 'blob-mismatch' });
      await verifyBlob(objects, blob, kind);
      return { blob };
    }));
  }

  // W7-BackupRecovery: The server's saved mark (DATENVERTRAG §6.4): only the revision that was really written, never a generation that is not journaled.
  async markSaved({ projectId, sessionKey, version, generation, projectFile = null, committedGraph }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (!isCount(version) || !isCount(generation)) throw invalid('version and generation must be non-negative integers.');
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#writable(dir);
      if (generation > state.unitGeneration) {
        throw conflict('The generation is not journaled.', { reason: 'generation-not-journaled', journaled: state.unitGeneration });
      }
      if (generation <= state.savedGeneration) return { open: this.#projectOpenByJournal(state) };
      const file = projectFile ?? this.#projectFiles.get(projectId) ?? null;
      if (committedGraph) {
        await checkCommittedGraph(file, committedGraph, projectId, version, this.#limits.maxProjectBytes);
      } else if (file !== null) {
        const current = await this.#readProjectEnvelope(file);
        if (!current || current.project.id !== projectId || current.version !== version) throw conflict('The saved revision differs from the acknowledged one.', { reason: 'revision', current: current?.version ?? null });
      }
      await this.#appendRecordTo(dir, state, { t: 'saved', version, generation, at: iso(this.#now()) });
      return { open: this.#projectOpenByJournal(state) };
    }));
  }

  /**
   * W7-BackupRecovery (N-R1, O-1): acknowledges one series track after a verified, durable write of
   * another world (copy or merge into another world). It names the restored world and the content hash; it never states a saved
   * version of the origin world. Only the main process calls it, after the write (DATENVERTRAG §6.3, §6.4).
   */
  async markSeriesRestored({ projectId, sessionKey, seriesId, seriesGeneration, restoredAs, contentHash }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (typeof seriesId !== 'string' || !SERIES_ID_RE.test(seriesId)) throw invalid('seriesId is invalid.');
    if (!isCount(seriesGeneration)) throw invalid('seriesGeneration must be a non-negative integer.');
    if (typeof restoredAs !== 'string' || !SERIES_ID_RE.test(restoredAs)) throw invalid('restoredAs is invalid.');
    if (typeof contentHash !== 'string' || !HEX64_RE.test(contentHash)) throw invalid('contentHash is invalid.');
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#writable(dir);
      const entry = state.series.get(seriesId) ?? newSeriesEntry();
      if (seriesGeneration > entry.seriesGeneration) {
        throw conflict('The series generation is not journaled.', { reason: 'series-generation-not-journaled', journaled: entry.seriesGeneration });
      }
      if (seriesGeneration <= Math.max(entry.savedSeriesGeneration, entry.restoredSeriesGeneration ?? 0)) return { open: this.#seriesOpen(entry) };
      await this.#appendRecordTo(dir, state, { t: 'series-restored', seriesId, seriesGeneration, restoredAs, contentHash, at: iso(this.#now()) });
      return { open: this.#seriesOpen(state.series.get(seriesId)) };
    }));
  }

  async markSeriesSaved({ projectId, sessionKey, seriesId, version, seriesGeneration }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (typeof seriesId !== 'string' || !SERIES_ID_RE.test(seriesId)) throw invalid('seriesId is invalid.');
    if (!isCount(version) || !isCount(seriesGeneration)) throw invalid('version and seriesGeneration must be non-negative integers.');
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#writable(dir);
      const entry = state.series.get(seriesId) ?? newSeriesEntry();
      if (seriesGeneration > entry.seriesGeneration) {
        throw conflict('The series generation is not journaled.', { reason: 'series-generation-not-journaled', journaled: entry.seriesGeneration });
      }
      if (seriesGeneration <= entry.savedSeriesGeneration) return { open: this.#seriesOpen(entry) };
      await this.#appendRecordTo(dir, state, { t: 'series-saved', seriesId, version, seriesGeneration, at: iso(this.#now()) });
      return { open: this.#seriesOpen(state.series.get(seriesId)) };
    }));
  }

  /**
   * W7-BackupRecovery: summaries of all sessions in the recovery root (SCHNITTSTELLE §7, §14a). Read only. The project
   * track is checked against project.json by identity (validated structures, DATENVERTRAG §6.4). A missing project folder
   * gives currentVersion null and the missing areas. More than ten sessions of one project give a hint, never a deletion.
   */
  async discover({ projectFiles = {}, signal, pendingOnly = false, cleanup } = {}) {
    for (const [projectId, file] of normalizeProjectFiles(projectFiles)) this.#projectFiles.set(projectId, file);
    let projectEntries;
    try {
      projectEntries = await this.#fs.readdir(this.#root, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw toStorageError(error, 'discover-root');
    }
    const summaries = [];
    for (const projectEntry of projectEntries) {
      checkSignal(signal);
      if (!projectEntry.isDirectory() || !PROJECT_ID_RE.test(projectEntry.name)) continue;
      const projectId = projectEntry.name;
      // Cleanup only considers previous sessions of the current project.
      // Avoid reconstructing the new editor and unrelated books during input.
      if (cleanup && cleanup.projectId !== projectId) continue;
      const projectDir = path.join(this.#root, projectId);
      const sessionEntries = (await this.#fs.readdir(projectDir, { withFileTypes: true }).catch(() => []))
        .filter(entry => entry.isDirectory() && UUID_RE.test(entry.name));
      const withMeta = [];
      for (const entry of sessionEntries) {
        if (await this.#pathExists(path.join(projectDir, entry.name, RECOVERY_FILE))) withMeta.push(entry.name);
      }
      const hint = withMeta.length > this.#limits.maxOpenSessionsHint;
      for (const sessionKey of withMeta) {
        checkSignal(signal);
        if (cleanup?.currentKey === sessionKey) continue;
        const dir = path.join(projectDir, sessionKey);
        let meta;
        try {
          meta = await this.#readMeta(dir);
        } catch (error) {
          throwIfProjectCapacityError(error);
          continue;
        }
        try {
          // Only the startup list may omit a clean, fully acknowledged
          // session. Verify the journal frames and referenced blobs first.
          // Any pending track, damage or checkpoint takes the complete path.
          // Discovery for restore, discard and cleanup is never shortened.
          if (pendingOnly) {
            const screen = await this.#scan(dir, { values:false, signal, requireSavedGeneration:true, screenPending:true })
              .catch(error => {
                checkSignal(signal);
                throwIfProjectCapacityError(error);
                return null;
              });
            if (screen && screen.damaged === null && !this.#projectOpenByJournal(screen) &&
                !screen.form.open && ![...screen.series.values()].some(entry => this.#seriesOpen(entry))) continue;
          }
          const state = await this.#scan(dir, { values: true, signal });
          const { summary } = await this.#sessionView({ projectId, sessionKey, dir, state, hint, signal });
          summaries.push(summary);
        } catch (error) {
          if (isProjectCapacityError(error) || error instanceof StorageError && error.code === 'E_STORAGE_CANCELLED') throw error;
          summaries.push({ ...(await this.#damagedSummary({ projectId, sessionKey, meta })), hint: hint ? 'too-many-sessions' : null });
        }
      }
    }
    return summaries;
  }

  // A classic save can reach disk before its journal receipt. With the exclusive
  // project lock, prove the exact saved generation again under the journal lock
  // before sectional edits advance the root. Never discard an independent track.
  async #acknowledgeSectionBase(dir, projectId, sessionKey, projectFile, lastSeq, signal) {
    return this.#serial(() => this.#locked(dir, async () => {
      const current = await this.#readProjectEnvelope(projectFile);
      if (current?.project.id !== projectId) return false;
      const state = await this.#scan(dir, { values: true, signal });
      if (state.damaged !== null || state.lastSeq !== lastSeq || state.meta.projectId !== projectId ||
          state.meta.sessionKey !== sessionKey || !this.#projectOpenByJournal(state)) return false;
      if (!await this.#projectIdentitySaved(state, dir, projectFile, signal, { current })) return false;
      checkSignal(signal);
      state.handle = await openLog(this.#journalFile(dir, state.segment), { fsOps: this.#fs });
      if (state.handle.lastSeq !== state.lastSeq || state.handle.validBytes !== state.validBytes) return false;
      await this.#appendRecordTo(dir, state, { t: 'saved', version: current.version,
        generation: state.unitGeneration, at: iso(this.#now()) });
      return true;
    }));
  }

  /** Conversion inspection is read-only. Only a locked sectional session may acknowledge a saved base. */
  async hasPendingConversionRecovery({ projectId, projectFile, signal, acknowledgeSaved = false,
    requireSavedGeneration = false, checkDirectory = async () => {} }) {
    assertProjectId(projectId);
    const projectDir = path.join(this.#root, projectId);
    await checkDirectory(projectDir, { allowMissing: true });
    let names;
    try { names = await this.#fs.readdir(projectDir); }
    catch (error) {
      if (error.code === 'ENOENT') return false;
      throw toStorageError(error, 'inspect-conversion-recovery');
    }
    const folderKey = value => {
      const resolved = path.resolve(value);
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    const projectDirectory = folderKey(path.dirname(projectFile));
    for (const sessionKey of names.filter(name => UUID_RE.test(name))) {
      checkSignal(signal);
      const dir = path.join(projectDir, sessionKey);
      await checkDirectory(dir);
      try {
        if (!await this.#pathExists(path.join(dir, RECOVERY_FILE))) {
          if (await this.#pathExists(path.join(dir, TOMBSTONE_FILE))) continue;
          return true;
        }
        const meta = await this.#readMeta(dir);
        if (typeof meta.projectDirectory === 'string' && path.isAbsolute(meta.projectDirectory) && folderKey(meta.projectDirectory) !== projectDirectory) continue;
        if (meta.projectId !== projectId || meta.sessionKey !== sessionKey) return true;
        const state = await this.#scan(dir, { values: !requireSavedGeneration, signal, requireSavedGeneration });
        if (!state || state.damaged !== null) return true;
        // A read-only opening preview cannot materialize the book to reconcile an unconfirmed save.
        if (requireSavedGeneration && this.#projectOpenByJournal(state)) return true;
        const tracks = await this.#trackOf(state, dir, projectFile, signal);
        if (tracks.projectOpen || tracks.form === 'open' || tracks.series.some(entry => entry.state === 'open')) return true;
        if (acknowledgeSaved && this.#projectOpenByJournal(state) &&
            (!this.#owner || !await this.#acknowledgeSectionBase(dir, projectId, sessionKey, projectFile, state.lastSeq, signal))) return true;
      } catch (error) {
        checkSignal(signal);
        return true;
      }
    }
    return false;
  }

  /** W7-BackupRecovery: the changed scenes (<= 20, saved text against recovered text, cut at 20 000 characters) and the other areas. */
  async preview(recoveryId, { signal } = {}) {
    const { projectId, sessionKey } = parseRecoveryId(recoveryId);
    const dir = this.#dir(projectId, sessionKey);
    const state = await this.#scan(dir, { values: true, signal });
    const { summary, current, units } = await this.#sessionView({ projectId, sessionKey, dir, state, hint: false, signal });
    const savedUnits = current ? splitProjectUnits(current.project) : {};
    const changedIds = new Set(summary.changedScenes.map(scene => scene.sceneId));
    for (const key of this.#changedKeys(state)) {
      if (key.startsWith('scene:')) changedIds.add(key.slice(6));
    }
    const orderedSceneIds = sceneOrder(units);
    const orderedSceneIdSet = new Set(orderedSceneIds);
    const savedSceneOrder = sceneOrder(new Map(Object.entries(savedUnits)));
    for (const id of savedSceneOrder) {
      if (!orderedSceneIdSet.has(id)) {
        orderedSceneIds.push(id);
        orderedSceneIdSet.add(id);
      }
    }
    const scenes = [];
    for (const id of orderedSceneIds) {
      if (!changedIds.has(id) || scenes.length >= this.#limits.maxPreviewScenes) continue;
      const sceneKey = `scene:${id}`;
      const recoveredScene = units.get(sceneKey);
      const removed = !units.has(sceneKey);
      const recovered = removed ? '' : textOfScene(recoveredScene);
      const saved = savedUnits[sceneKey];
      const savedText = saved === undefined ? null : textOfScene(saved);
      scenes.push({
        sceneId: id,
        title: clip((recoveredScene ?? saved)?.title, 500),
        savedText,
        recoveredText: sliceWhole(recovered, this.#limits.maxPreviewChars),
        truncated: recovered.length > this.#limits.maxPreviewChars,
        ...(removed ? { removed: true } : {}),
        comparison: compareRecoveryText(savedText, removed ? null : recovered),
      });
    }
    const otherAreas = summary.areas
      .filter(area => area !== 'manuscript' && area !== 'series' && area !== 'form')
      .map(area => ({ area, label: AREA_LABELS[area] ?? area }));
    // W7-BackupRecovery (N-R2): values are shortened for the preview only; `truncated` and `fullChars` say so, and
    // readFormDraft gives the complete values on the user's request.
    const form = state.form.open && isPlainObject(state.form.record) ? previewForm(state.form.record, this.#limits) : null;
    const series = [];
    for (const [seriesId, entry] of state.series) {
      const value = await this.#resolvedSeriesValue(entry.value, dir, signal);
      series.push({ seriesId, title: clip(value?.title, 500) || seriesId, state: this.#seriesOpen(entry) ? 'open' : 'saved' });
    }
    return { summary, scenes, otherAreas, form, series, missingAreas: summary.missingAreas };
  }

  /** W7-BackupRecovery: the materialized state of one session (SCHNITTSTELLE §7); no attachments, snapshots or saved series. */
  async materialize(recoveryId, { signal } = {}) {
    const { projectId, sessionKey } = parseRecoveryId(recoveryId);
    const dir = this.#dir(projectId, sessionKey);
    const state = await this.#scan(dir, { values: true, signal });
    const { summary, units } = await this.#sessionView({ projectId, sessionKey, dir, state, hint: false, signal });
    const project = joinProjectUnits({ ...state.skipped }, units);
    const series = [];
    // W7-BackupRecovery (N-R1, V-RS1): the generation of each open series track; the entries of series keep their shape.
    const seriesGenerations = {};
    for (const [seriesId, entry] of state.series) {
      if (!this.#seriesOpen(entry)) continue;
      series.push({ seriesId, baseSeriesVersion: entry.baseSeriesVersion, value: await this.#resolvedSeriesValue(entry.value, dir, signal) });
      seriesGenerations[seriesId] = entry.seriesGeneration;
    }
    return {
      projectId,
      sessionKey,
      envelope: { version: state.baseVersion, project },
      form: state.form.open && isPlainObject(state.form.record) ? state.form.record : null,
      series,
      seriesGenerations,
      integrity: summary.integrity,
      missingAreas: [...ABSENT_AREAS],
      tracks: summary.tracks,
      lastSeq: state.lastSeq,
    };
  }

  /**
   * W7-BackupRecovery (N-R2, `recovery.readFormDraft` v1, versioned by `formatVersion: 1`): the complete values of the open
   * form draft of one session, read only on the user's request. Nothing is shortened: a draft beyond the recovery limit
   * answers E_STORAGE_LIMIT (reason 'form-too-large'), and a `generation` that is no longer open answers E_STORAGE_CONFLICT.
   * Reads take no lock and never repair (like preview).
   */
  async readFormDraft({ recoveryId, projectId, sessionKey, generation, signal } = {}) {
    const ref = refOf({ recoveryId, projectId, sessionKey });
    if (generation !== undefined && !isCount(generation)) throw invalid('generation must be a non-negative integer.');
    const dir = this.#dir(ref.projectId, ref.sessionKey);
    const state = await this.#scan(dir, { values: true, signal });
    if (!state.form.open || !isPlainObject(state.form.record)) throw notFound('No form draft is open.', { reason: 'no-open-form' });
    if (generation !== undefined && generation !== state.form.formGeneration) {
      throw conflict('The form draft changed; the displayed state is no longer current.', { reason: 'form-generation', current: state.form.formGeneration });
    }
    const bytes = Buffer.byteLength(JSON.stringify(state.form.record), 'utf8');
    if (bytes > this.#limits.maxFormBytes) {
      throw limit('The form draft exceeds the recovery limit and is not shortened.', { reason: 'form-too-large', bytes, limit: this.#limits.maxFormBytes });
    }
    const fields = fullFormFields(state.form.record.fields);
    return {
      formatVersion: 1,
      generation: state.form.formGeneration,
      complete: true,
      kind: clip(state.form.record.kind, 100),
      label: clip(state.form.record.label, 500),
      fields,
      totalChars: fields.reduce((sum, field) => sum + field.chars, 0),
    };
  }

  /**
   * W7-BackupRecovery (N-R2): closes the form track of one session after the user has saved or discarded exactly the draft
   * with this generation (DATENVERTRAG §6.4: the track is open while the last form record is a `form`). A different open
   * draft (newer or older) answers E_STORAGE_CONFLICT and keeps the track. Repeating the same clear is harmless. Series and
   * project tracks are not touched.
   */
  async clearFormDraft({ recoveryId, projectId, sessionKey, formGeneration } = {}) {
    const ref = refOf({ recoveryId, projectId, sessionKey });
    if (!isCount(formGeneration)) throw invalid('formGeneration must be a non-negative integer.');
    const dir = this.#dir(ref.projectId, ref.sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#writable(dir);
      if (!state.form.open) {
        if (state.form.formGeneration === formGeneration) return { cleared: true, alreadyClosed: true };
        throw notFound('No form draft is open.', { reason: 'no-open-form' });
      }
      if (state.form.formGeneration !== formGeneration) {
        throw conflict('The open form draft differs from the saved one; it is kept.', { reason: 'form-generation', current: state.form.formGeneration });
      }
      await this.#appendRecordTo(dir, state, { t: 'form-clear', formGeneration, at: iso(this.#now()) });
      if (needsCheckpoint(state.handle, { maxRecords: this.#limits.maxSegmentRecords, maxBytes: this.#limits.maxSegmentBytes })) {
        try {
          await this.#compact(dir, await this.#readMeta(dir));
        } catch {
          // W7-BackupRecovery: The record is durable already; compaction is retried by a later append.
          this.#cache.delete(dir);
        }
      }
      return { cleared: true, alreadyClosed: false };
    }));
  }

  /**
   * W7-BackupRecovery: removes one session after its checks (R-14, R-16, DATENVERTRAG §6.7). `uptoSeq` must be the last
   * sequence the caller has seen; a newer record refuses the removal. Open tracks need a confirmed discard (confirmToken,
   * given by the main process after the native dialog). Under the session lock the record file becomes a tombstone
   * (recovery.discarding.json): from then on every writer fails with E_STORAGE_NOT_FOUND, and discover no longer lists the
   * session. Outside the lock (Windows cannot rename a folder that holds the lock file) the folder is moved aside and removed.
   * A failure after the tombstone leaves an invisible folder, reported as folder 'deferred'; the next ensureBase or discard
   * of the project removes it.
   */
  async discard({ projectId, sessionKey, uptoSeq, confirmToken = null }) {
    assertProjectId(projectId);
    assertSessionKey(sessionKey);
    if (!isCount(uptoSeq)) throw invalid('uptoSeq must be a non-negative integer.');
    const dir = this.#dir(projectId, sessionKey);
    const projectDir = path.join(this.#root, projectId);
    await this.#serial(() => this.#locked(dir, async () => {
      await this.#readMeta(dir);
      const state = await this.#scan(dir, { values: true });
      if (uptoSeq !== state.lastSeq) throw conflict('The session has newer records.', { reason: 'newer-records', lastSeq: state.lastSeq });
      const tracks = await this.#trackOf(state, dir, this.#projectFiles.get(projectId) ?? null, undefined);
      const allSaved = !tracks.projectOpen && tracks.series.every(entry => entry.state === 'saved') && tracks.form === 'none';
      if (!allSaved && !(typeof confirmToken === 'string' && confirmToken.length >= 16)) {
        throw conflict('Open tracks need a confirmed discard.', { reason: 'open-tracks' });
      }
      this.#cache.delete(dir);
      // The tombstone: after this rename no writer can pass its existence check under the lock.
      await renameWithRetry(path.join(dir, RECOVERY_FILE), path.join(dir, TOMBSTONE_FILE), { rename: this.#fs.rename });
    }));
    const folder = await this.#removeFolder(dir, projectDir);
    await this.#removeTombstones(projectDir, { except: null });
    await this.#fs.rmdir(projectDir).catch(() => {});
    return { removed: 1, folder };
  }

  /**
   * W7-BackupRecovery: moves a tombstoned session folder aside and removes it (DATENVERTRAG §6.7). Returns 'removed', or
   * 'deferred' when a step failed after the tombstone; the folder then stays invisible until the next cleanup.
   */
  async #removeFolder(dir, projectDir) {
    const grave = path.join(projectDir, `${GRAVE_PREFIX}${randomUUID()}`);
    try {
      await renameWithRetry(dir, grave, { rename: this.#fs.rename });
    } catch (error) {
      // A folder that is already gone was moved aside by a cleanup of another call.
      return error instanceof StorageError && error.code === 'E_STORAGE_NOT_FOUND' ? 'removed' : 'deferred';
    }
    try {
      await this.#fs.rm(grave, { recursive: true, force: true });
      return 'removed';
    } catch {
      return 'deferred';
    }
  }

  /**
   * W7-BackupRecovery: removes leftovers of discards that stopped half-way in one project: tombstoned session folders and
   * grave folders. Only ensureBase and discard call it, never the read-only discover. Failures leave the leftover for later.
   */
  async #removeTombstones(projectDir, { except = null } = {}) {
    const entries = await this.#fs.readdir(projectDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(projectDir, entry.name);
      if (entry.name.startsWith(GRAVE_PREFIX)) {
        await this.#fs.rm(full, { recursive: true, force: true }).catch(() => {});
        continue;
      }
      if (!UUID_RE.test(entry.name) || entry.name === except) continue;
      if (await this.#exists(path.join(full, TOMBSTONE_FILE)) && !(await this.#exists(path.join(full, RECOVERY_FILE)))) {
        await this.#removeFolder(full, projectDir);
      }
    }
  }

  async #exists(file) {
    try {
      await this.#fs.stat(file);
      return true;
    } catch {
      return false;
    }
  }

  /** W7-BackupRecovery: compacts the session into a checkpoint and a new segment (DATENVERTRAG §6.6). */
  async compact(recoveryId) {
    const { projectId, sessionKey } = parseRecoveryId(recoveryId);
    const dir = this.#dir(projectId, sessionKey);
    return this.#serial(() => this.#locked(dir, async () => {
      await this.#writable(dir);
      const meta = await this.#readMeta(dir);
      await this.#compact(dir, meta);
      this.#cache.delete(dir);
      return { segments: 1 };
    }));
  }

  /**
   * W7-BackupRecovery: segment switch with a checkpoint (DATENVERTRAG §6.3, §6.6). Order: checkpoint blob (checked),
   * new segment holding the checkpoint record, pointer (recovery.json, tmp, sync, rename), removal of the old segment.
   * The pointer decides which segment is active, so a crash at any step leaves a readable session without double application.
   */
  async #compact(dir, meta, { damagedPrefix = false, projectState = null, clientSeq } = {}) {
    const state = await this.#scan(dir, { values: true });
    if (state.damaged !== null && !damagedPrefix) throw corrupt('The journal has a damaged tail; it is repaired first.', { reason: 'compact-damaged' });
    const objects = this.#objectsFor(dir, { create: true });
    await objects.init();
    if (projectState) {
      if (projectState.baseVersion !== state.baseVersion && meta.notice !== 'legacy-revision-differs')
        throw conflict('The recovery state belongs to another base revision.');
      const units = await readProjectState(objects, projectState.blob, meta.projectId);
      state.unitGen.clear();
      for (const key of state.units.keys()) {
        if (key.startsWith('core:') && !units.has(key)) state.unitGen.set(key, projectState.generation);
      }
      for (const key of units.keys()) state.unitGen.set(key, projectState.generation);
      state.units = units;
      state.unitGeneration = projectState.generation;
      state.clientSeqHigh = clientSeq;
    }
    const units = projectState ? state.units : await this.#resolvedUnits(state, dir);
    const project = joinProjectUnits({ ...state.skipped }, units);
    if (projectState) {
      try { validateProject(project); }
      catch (error) { throwIfProjectCapacityError(error); throw corrupt('The recovery project state failed validation.'); }
    }
    const series = {};
    for (const [seriesId, entry] of state.series) {
      let value = entry.value;
      if (value !== null && !isBlobRef(value)) value = { $blob: await this.#putJson(objects, value, SERIES_BLOB_KIND) };
      series[seriesId] = {
        seriesGeneration: entry.seriesGeneration,
        savedSeriesGeneration: entry.savedSeriesGeneration,
        savedVersion: entry.savedVersion,
        baseSeriesVersion: entry.baseSeriesVersion,
        // W7-BackupRecovery (N-R1, O-1): the restored acknowledgement survives a compaction.
        restoredSeriesGeneration: entry.restoredSeriesGeneration ?? 0,
        restoredAs: entry.restoredAs ?? null,
        restoredContentHash: entry.restoredContentHash ?? null,
        value,
      };
    }
    const changed = {};
    for (const [key, generation] of state.unitGen) if (generation > state.savedGeneration) changed[key] = generation;
    const doc = {
      format: CHECKPOINT_FORMAT,
      formatVersion: FORMAT_VERSION,
      baseVersion: meta.baseVersion,
      project,
      unitGeneration: state.unitGeneration,
      savedGeneration: state.savedGeneration,
      savedVersion: state.savedVersion,
      changed,
      clientSeq: state.clientSeqHigh,
      form: { formGeneration: state.form.formGeneration, open: state.form.open, record: state.form.record },
      series,
      createdAt: iso(this.#now()),
    };
    let docBytes;
    try {
      docBytes = jsonBytes(doc);
    } catch (error) {
      if (isProjectCapacityError(error)) throw projectCapacityError();
      throw error;
    }
    checkProjectCapacity(docBytes.length, this.#limits.maxProjectBytes);
    const blob = await objects.putBlob(docBytes, { kind: UNIT_BLOB_KIND });
    await verifyBlob(objects, blob, UNIT_BLOB_KIND);
    await this.#hooks.afterCheckpointBlob?.({ segment: meta.segment + 1 });
    const coversSeq = state.lastSeq;
    const next = meta.segment + 1;
    const nextFile = this.#journalFile(dir, next);
    await this.#fs.unlink(nextFile).catch(error => {
      if (error?.code !== 'ENOENT') throw toStorageError(error, 'remove-stale-segment');
    });
    const { segment: _segment, ...body } = meta;
    const checkpointRecord = { t: 'checkpoint', seq: coversSeq + 1, coversSeq, base: { blob }, at: iso(this.#now()) };
    if (projectState) checkpointRecord.clientSeq = clientSeq;
    await switchSegment({
      pointerFile: path.join(dir, RECOVERY_FILE),
      segmentFileFor: value => this.#journalFile(dir, value),
      body,
      coversSeq,
      fsOps: this.#fs,
      hooks: {
        afterNewSegment: async info => {
          const handle = await openLog(nextFile, { fsOps: this.#fs });
          await appendRecord(handle, jsonBytes(checkpointRecord));
          await this.#hooks.afterNewSegment?.(info);
        },
        afterPointer: async info => {
          await this.#hooks.afterPointer?.(info);
        },
      },
    });
    this.#cache.delete(dir);
    return { segment: next, seq: checkpointRecord.seq };
  }

  async #putJson(objects, value, kind) {
    const blob = await objects.putBlob(jsonBytes(value), { kind });
    await verifyBlob(objects, blob, kind);
    return blob;
  }
}

function pickSkipped(project) {
  const out = {};
  for (const field of SKIPPED) {
    if (Object.hasOwn(project, field)) out[field] = project[field];
  }
  return out;
}
