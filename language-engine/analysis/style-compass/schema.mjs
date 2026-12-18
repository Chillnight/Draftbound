// The project field `authorStyleCompass` (package M2-S): the style compass of the author. Four lists and a counter, nothing else:
//   signals      explicit decisions of the author that may lead to a candidate (never a difference of texts)
//   dismissed    candidates the author turned down
//   preferences  confirmed preferences (what the author said, or what the author confirmed from a candidate)
//   exceptions   deliberate departures of a scene or a chapter
// The observed profile is derived from the figures of the analysis and is never stored here (EX-ST10).
//
// Why a field of its own and not a key of `authorAnalysis`: the release 0.3.2.7 rejects an unknown key inside `authorAnalysis`
// (the whole project would not open), but drops an unknown key on the project level. A project saved with the compass therefore
// opens in 0.3.2.7 without loss of decisions, pins or switches; 0.3.2.7 drops the compass on its next save (the downgrade limit).
//
// A field that cannot be read is never rejected and never overwritten: `readCompassField` reports it as `locked` and keeps the
// raw value, so the project opens, the rest of it is taken over, and the author can export the raw value or reset the compass.
// The validator is strict (every key, every length); only the project-level hook `keepStyleCompassField` is lenient on purpose.

import { createChecker } from '../contracts.mjs';

export const STYLE_COMPASS_VERSION = 1;
export const COMPASS_LIMITS = Object.freeze({
  signals: 2000,
  dismissed: 1000,
  preferences: 500,
  exceptions: 1000,
  /** Largest file an import reads (the check is made on the size of the file, before it is read). */
  importBytes: 1_048_576,
  /**
   * The deepest nesting of an unreadable value that is kept. A value nested deeper would break saving the project (the recursive
   * clone of the state split and the serialiser stop at a few thousand levels), so it is replaced by a marker when the project is
   * read. Far below that point, far above anything a valid field has (its depth is 5).
   */
  rawDepth: 256,
});
/** The registers of a figure: narration, dialogue, or `all` for a figure that has no register (the share of dialogue). */
export const COMPASS_REGISTERS = Object.freeze(['narration', 'speech', 'all']);
export const SIGNAL_KINDS = Object.freeze(['tolerate', 'replace']);
export const PREFERENCE_KINDS = Object.freeze(['tolerate', 'replace', 'range', 'watch']);
export const EXCEPTION_SCOPES = Object.freeze(['scene', 'chapter']);

const ID = /^[a-z]{1,3}-\d{1,9}$/u;
const METRIC_ID = /^[a-z][A-Za-z0-9.]{0,60}$/u;
const NO_CONTROL = /^[^\u0000-\u001f]*$/u;

/** The error of a field that fails validation; `field` names the path, `code` tells locked reasons apart. */
export class CompassFieldError extends Error {
  constructor(field, code = 'invalid') {
    super(`Invalid authorStyleCompass: ${field}`);
    this.name = 'CompassFieldError';
    this.field = field;
    this.code = code;
  }
}

const fail = (path) => {
  throw new CompassFieldError(path);
};
const check = createChecker(fail);
const text = (value, max, path, min = 0) => check.string(value, max, path, { min, pattern: NO_CONTROL });

/** @returns {StyleCompassV1} */
export function defaultStyleCompass() {
  return { version: STYLE_COMPASS_VERSION, nextSeq: 1, signals: [], dismissed: [], preferences: [], exceptions: [] };
}

/**
 * @typedef {Object} StyleCompassV1
 * @property {1} version
 * @property {number} nextSeq counter for the ids and the order of signals (no clock: results stay reproducible)
 * @property {{id:string, kind:'tolerate'|'replace', key:string, to?:string, sceneId:string, seq:number}[]} signals  at most 2,000
 * @property {string[]} dismissed candidate keys, at most 1,000
 * @property {{id:string, kind:'tolerate'|'replace'|'range'|'watch', key?:string, to?:string, metricId?:string,
 *   register?:string, min?:number, max?:number, from?:string, note?:string}[]} preferences  at most 500
 * @property {{id:string, scopeKind:'scene'|'chapter', scopeId:string, metricId:string, register:string, reason?:string}[]} exceptions  at most 1,000
 */

function validateSignal(value, path) {
  check.object(value, path);
  check.keys(value, ['id', 'kind', 'key', 'to', 'sceneId', 'seq'], path);
  const signal = {
    id: check.string(value.id, 20, `${path}.id`, { min: 3, pattern: ID }),
    kind: check.oneOf(value.kind, SIGNAL_KINDS, `${path}.kind`),
    key: text(value.key, 200, `${path}.key`, 1),
    sceneId: text(value.sceneId, 200, `${path}.sceneId`, 1),
    seq: check.int(value.seq, 1, 1_000_000_000, `${path}.seq`),
  };
  if (signal.kind === 'replace') signal.to = text(value.to, 100, `${path}.to`, 1);
  else if (value.to !== undefined) fail(`${path}.to`);
  return signal;
}

export function validatePreference(value, path = 'preference') {
  check.object(value, path);
  check.keys(value, ['id', 'kind', 'key', 'to', 'metricId', 'register', 'min', 'max', 'from', 'note'], path);
  const kind = check.oneOf(value.kind, PREFERENCE_KINDS, `${path}.kind`);
  const preference = { id: check.string(value.id, 20, `${path}.id`, { min: 3, pattern: ID }), kind };
  const allowed = {
    tolerate: ['key'],
    replace: ['key', 'to'],
    range: ['metricId', 'register', 'min', 'max'],
    watch: ['metricId', 'register'],
  }[kind];
  for (const field of ['key', 'to', 'metricId', 'register', 'min', 'max'])
    if (value[field] !== undefined && !allowed.includes(field)) fail(`${path}.${field}`);
  if (allowed.includes('key')) preference.key = text(value.key, 200, `${path}.key`, 1);
  if (allowed.includes('to')) preference.to = text(value.to, 100, `${path}.to`, 1);
  if (allowed.includes('metricId')) {
    preference.metricId = check.string(value.metricId, 61, `${path}.metricId`, { min: 1, pattern: METRIC_ID });
    preference.register = check.oneOf(value.register, COMPASS_REGISTERS, `${path}.register`);
  }
  if (kind === 'range') {
    for (const bound of ['min', 'max'])
      if (!Number.isFinite(value[bound]) || Math.abs(value[bound]) > 1e9) fail(`${path}.${bound}`);
    if (value.min > value.max) fail(`${path}.min`);
    preference.min = value.min;
    preference.max = value.max;
  }
  if (value.from !== undefined) preference.from = text(value.from, 800, `${path}.from`, 1);
  if (value.note !== undefined) preference.note = text(value.note, 500, `${path}.note`);
  return preference;
}

function validateException(value, path) {
  check.object(value, path);
  check.keys(value, ['id', 'scopeKind', 'scopeId', 'metricId', 'register', 'reason'], path);
  const exception = {
    id: check.string(value.id, 20, `${path}.id`, { min: 3, pattern: ID }),
    scopeKind: check.oneOf(value.scopeKind, EXCEPTION_SCOPES, `${path}.scopeKind`),
    scopeId: text(value.scopeId, 200, `${path}.scopeId`, 1),
    metricId:
      value.metricId === '*'
        ? '*'
        : check.string(value.metricId, 61, `${path}.metricId`, { min: 1, pattern: METRIC_ID }),
    register: check.oneOf(value.register, ['*', ...COMPASS_REGISTERS], `${path}.register`),
  };
  if (value.reason !== undefined) exception.reason = text(value.reason, 500, `${path}.reason`);
  return exception;
}

/** One migration step per version: `MIGRATIONS[n]` turns a version-n field into version n+1 without loss. */
const MIGRATIONS = Object.freeze({});

/** Brings an older field to the current version; a newer or unknown version is not read (the field stays locked). */
function migrate(raw) {
  check.object(raw, 'authorStyleCompass');
  let current = raw;
  if (!Number.isSafeInteger(current.version) || current.version < 1) throw new CompassFieldError('version');
  if (current.version > STYLE_COMPASS_VERSION) throw new CompassFieldError('version', 'newer-version');
  while (current.version < STYLE_COMPASS_VERSION) {
    const step = MIGRATIONS[current.version];
    if (!step) throw new CompassFieldError('version');
    current = step(current);
  }
  return current;
}

/**
 * Strict validation and normalisation. `undefined` yields the empty compass. Throws `CompassFieldError`.
 * @param {unknown} raw
 * @returns {StyleCompassV1}
 */
export function validateStyleCompass(raw) {
  if (raw === undefined) return defaultStyleCompass();
  const value = migrate(raw);
  check.keys(value, ['version', 'nextSeq', 'signals', 'dismissed', 'preferences', 'exceptions'], 'authorStyleCompass');
  const result = {
    version: STYLE_COMPASS_VERSION,
    nextSeq: check.int(value.nextSeq, 1, 1_000_000_000, 'nextSeq'),
    signals: check
      .array(value.signals ?? [], COMPASS_LIMITS.signals, 'signals')
      .map((s, i) => validateSignal(s, `signals.${i}`)),
    dismissed: check
      .array(value.dismissed ?? [], COMPASS_LIMITS.dismissed, 'dismissed')
      .map((key, i) => text(key, 800, `dismissed.${i}`, 1)),
    preferences: check
      .array(value.preferences ?? [], COMPASS_LIMITS.preferences, 'preferences')
      .map((p, i) => validatePreference(p, `preferences.${i}`)),
    exceptions: check
      .array(value.exceptions ?? [], COMPASS_LIMITS.exceptions, 'exceptions')
      .map((e, i) => validateException(e, `exceptions.${i}`)),
  };
  const ids = [...result.signals, ...result.preferences, ...result.exceptions].map((entry) => entry.id);
  if (new Set(ids).size !== ids.length) throw new CompassFieldError('id');
  if (new Set(result.dismissed).size !== result.dismissed.length) throw new CompassFieldError('dismissed');
  return result;
}

/**
 * How the panel reads the stored value: `absent` (a project without the field: the empty compass), `ok`, or `locked`
 * (invalid or from a newer version: nothing is written, the raw value is kept for export and reset).
 * @param {unknown} raw
 * @returns {{state:'absent'|'ok'|'locked', value?:StyleCompassV1, reason?:string, raw?:unknown}}
 */
export function readCompassField(raw) {
  if (raw === undefined) return { state: 'absent', value: defaultStyleCompass() };
  try {
    return { state: 'ok', value: validateStyleCompass(raw) };
  } catch (error) {
    if (!(error instanceof CompassFieldError)) throw error;
    // The marker of a value that was discarded for its depth is a locked field with its own reason.
    const discarded = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && raw.invalid === 'too-deep';
    return {
      state: 'locked',
      reason: discarded ? 'too-deep' : error.code === 'newer-version' ? 'newer-version' : error.field,
      raw,
    };
  }
}

/**
 * The nesting depth of a value (a scalar is 0, a container without containers 1), counted without recursion, so a value nested
 * thousands of levels deep cannot overflow the stack. A shared node is counted once (a value read from a file has none).
 * @param {unknown} value
 */
export function depthOf(value) {
  if (value === null || typeof value !== 'object') return 0;
  let deepest = 0;
  const seen = new Set();
  const stack = [[value, 1]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    if (depth > deepest) deepest = depth;
    for (const child of Array.isArray(node) ? node : Object.values(node))
      if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
  }
  return deepest;
}

/**
 * The hook of the project validator (`author-schema.mjs`): a valid field is normalised; an invalid one (damaged, from a newer version,
 * of any size) is returned as it is, the very same value, never parsed, copied or cut. So opening, restoring and importing never
 * fail because of the compass, and the value is written back byte for byte with the project. The one limit is the depth: a value
 * nested deeper than `COMPASS_LIMITS.rawDepth` would make saving the project fail, and a project that cannot be saved is worse than a
 * lost compass, so such a value is replaced by the marker `{ invalid: 'too-deep', depth }` (the compass is locked and says so).
 * @param {unknown} raw
 * @returns {unknown} `undefined` for a missing field
 */
export function keepStyleCompassField(raw) {
  if (raw === undefined) return undefined;
  const state = readCompassField(raw);
  if (state.state !== 'locked') return state.value;
  const depth = depthOf(raw);
  return depth > COMPASS_LIMITS.rawDepth ? { invalid: 'too-deep', depth } : raw;
}
