// The project field `authorSpeakers` (package M3-0a, guide §4.2): what the author said about speakers. Three lists and a counter:
//   assignments  the speaker of one place of the text (an anchor by content) as the author set it: a character of the world, nobody,
//                another one with a label, or an explicit written quotation excluded from dialogue statistics.
//                Readers that predate the written choice lock and preserve the field until that choice is reversed.
//   pronouns     the pronoun the author gave for a character of the world; it is never guessed
//   phases       phases of the development of a character as ranges of chapters (used from package M3-6)
// Attributions of the analysis are derived from the text and are never stored here.
//
// Why a field of its own on the project level, and not a key of `authorAnalysis`: the release 0.3.2.7 rejects an unknown key inside
// `authorAnalysis` (the whole project would not open), but drops an unknown key on the project level. A project saved with this field
// opens in 0.3.2.7 without an error and without loss of other data; 0.3.2.7 drops the field on its next save (the downgrade limit).
//
// A field that cannot be read is never rejected and never overwritten: `readSpeakersField` reports it as `locked` and keeps the raw
// value, so the project opens, the rest of it is taken over, and the author can export the raw value or reset the field. The
// validator is strict (every key, every length); only the project-level hook `keepSpeakersField` is lenient on purpose.
// The pattern is the one of `style-compass/schema.mjs` (`keepStyleCompassField`).

import { LIMITS, createChecker } from '../contracts.mjs';
import { depthOf } from '../style-compass/schema.mjs';
import { anchorKeyOf } from './assignments.mjs';

export const SPEAKERS_VERSION = 1;
export const SPEAKERS_LIMITS = Object.freeze({
  assignments: 20_000,
  /** Characters with a pronoun. */
  pronouns: 2000,
  phases: 500,
  /** Longest label of a speaker of the kind `other`. */
  label: 80,
  /**
   * The deepest nesting of an unreadable value that is kept. A value nested deeper would break saving the project (the recursive
   * clone of the state split and the serialiser stop at a few thousand levels), so it is replaced by a marker when the project is
   * read. Far below that point, far above anything a valid field has (its depth is 5).
   */
  rawDepth: 256,
});
export const SPEAKER_KINDS = Object.freeze(['character', 'none', 'other', 'written']);
/** The pronouns of the author's statement; `null` means no statement. */
export const PRONOUNS = Object.freeze(['er', 'sie', 'es', 'they']);

const ID = /^[a-z]{1,3}-\d{1,9}$/u;
const ID_NUMBER = /-(\d+)$/u;
const REFERENCE = /^[\w-]{1,100}$/u;
const NO_CONTROL = /^[^\u0000-\u001f]*$/u;
const SCENE_ID = /^[^\u0000-\u001f]{1,200}$/u;

/** The error of a field that fails validation; `field` names the path, `code` tells locked reasons apart. */
export class SpeakersFieldError extends Error {
  constructor(field, code = 'invalid') {
    super(`Invalid authorSpeakers: ${field}`);
    this.name = 'SpeakersFieldError';
    this.field = field;
    this.code = code;
  }
}

const fail = (path) => {
  throw new SpeakersFieldError(path);
};
const check = createChecker(fail);
const text = (value, max, path, min = 0) => check.string(value, max, path, { min, pattern: NO_CONTROL });

/** @returns {SpeakersV1} */
export function defaultSpeakers() {
  return { version: SPEAKERS_VERSION, nextSeq: 1, assignments: [], pronouns: {}, phases: [] };
}

/**
 * @typedef {{kind:'character', worldId:string}|{kind:'none'}|{kind:'other', label:string}} SpokenChoice
 * @typedef {{kind:'written', length:number, fingerprint:string, previous:SpokenChoice|null}} WrittenChoice
 * @typedef {Object} SpeakersV1
 * @property {1} version
 * @property {number} nextSeq counter for the ids (no clock: results stay reproducible)
 * @property {{id:string, anchor:import('../contracts.mjs').ContentAnchor, twins:number,
 *   speaker:SpokenChoice|WrittenChoice}[]} assignments  at most 20,000;
 *   `twins` is how often quote and surroundings of the anchor occurred in the scene when the assignment was made (1 for a place that
 *   is alone); `resolveAssignment` makes the assignment stale when the number differs now
 * @property {Record<string, 'er'|'sie'|'es'|'they'|null>} pronouns  by id of the world entry, at most 2,000
 * @property {{id:string, worldId:string, label:string, from:{chapterId:string}, to:{chapterId:string}|null}[]} phases  at most 500
 */

function validateAnchor(value, path) {
  check.object(value, path);
  check.keys(value, ['sceneId', 'quote', 'prefix', 'suffix', 'ordinal'], path);
  return {
    sceneId: check.string(value.sceneId, 200, `${path}.sceneId`, { min: 1, pattern: SCENE_ID }),
    quote: check.string(value.quote, LIMITS.anchorQuote, `${path}.quote`, { min: 1 }),
    prefix: check.string(value.prefix, LIMITS.anchorContext, `${path}.prefix`),
    suffix: check.string(value.suffix, LIMITS.anchorContext, `${path}.suffix`),
    ordinal: check.int(value.ordinal, 0, 1_000_000, `${path}.ordinal`),
  };
}

const worldId = (value, path) => check.string(value, 100, path, { min: 1, pattern: REFERENCE });

function validateSpeaker(value, path, allowWritten = true) {
  check.object(value, path);
  const kind = check.oneOf(value.kind, SPEAKER_KINDS, `${path}.kind`);
  if (kind === 'written') {
    if (!allowWritten) fail(`${path}.kind`);
    check.keys(value, ['kind', 'length', 'fingerprint', 'previous'], path);
    return {
      kind,
      length: check.int(value.length, 1, LIMITS.sceneUnits, `${path}.length`),
      fingerprint: check.string(value.fingerprint, 32, `${path}.fingerprint`, { pattern: /^[0-9a-f]{32}$/u }),
      previous: value.previous === null ? null : validateSpeaker(value.previous, `${path}.previous`, false),
    };
  }
  if (kind === 'character') {
    check.keys(value, ['kind', 'worldId'], path);
    return { kind, worldId: worldId(value.worldId, `${path}.worldId`) };
  }
  if (kind === 'none') {
    check.keys(value, ['kind'], path);
    return { kind };
  }
  check.keys(value, ['kind', 'label'], path);
  const label = text(value.label, SPEAKERS_LIMITS.label, `${path}.label`, 1);
  if (label.trim() === '') fail(`${path}.label`);
  return { kind, label };
}

function validateAssignment(value, path) {
  check.object(value, path);
  check.keys(value, ['id', 'anchor', 'twins', 'speaker'], path);
  const result = {
    id: check.string(value.id, 20, `${path}.id`, { min: 3, pattern: ID }),
    anchor: validateAnchor(value.anchor, `${path}.anchor`),
    twins: check.int(value.twins, 1, 1_000_001, `${path}.twins`),
    speaker: validateSpeaker(value.speaker, `${path}.speaker`),
  };
  // The place is one of the equal places: its ordinal is below their number.
  if (result.anchor.ordinal >= result.twins) fail(`${path}.twins`);
  if (result.speaker.kind === 'written' && result.speaker.length < result.anchor.quote.length)
    fail(`${path}.speaker.length`);
  return result;
}

function validatePronouns(value, path) {
  check.object(value, path);
  const keys = Object.keys(value);
  if (keys.length > SPEAKERS_LIMITS.pronouns) fail(path);
  // `fromEntries` defines the keys as own properties, so a key such as `__proto__` stays a key.
  return Object.fromEntries(
    keys.map((key) => {
      check.string(key, 100, `${path}.${key}`, { min: 1, pattern: REFERENCE });
      const pronoun = value[key];
      return [key, pronoun === null ? null : check.oneOf(pronoun, PRONOUNS, `${path}.${key}`)];
    })
  );
}

function chapterRef(value, path) {
  check.object(value, path);
  check.keys(value, ['chapterId'], path);
  return { chapterId: check.string(value.chapterId, 200, `${path}.chapterId`, { min: 1, pattern: SCENE_ID }) };
}

function validatePhase(value, path) {
  check.object(value, path);
  check.keys(value, ['id', 'worldId', 'label', 'from', 'to'], path);
  return {
    id: check.string(value.id, 20, `${path}.id`, { min: 3, pattern: ID }),
    worldId: worldId(value.worldId, `${path}.worldId`),
    label: text(value.label, SPEAKERS_LIMITS.label, `${path}.label`, 1),
    from: chapterRef(value.from, `${path}.from`),
    to: value.to === null ? null : chapterRef(value.to, `${path}.to`),
  };
}

/** One migration step per version: `MIGRATIONS[n]` turns a version-n field into version n+1 without loss. */
const MIGRATIONS = Object.freeze({});

/** Brings an older field to the current version; a newer or unknown version is not read (the field stays locked). */
function migrate(raw) {
  check.object(raw, 'authorSpeakers');
  let current = raw;
  if (!Number.isSafeInteger(current.version) || current.version < 1) throw new SpeakersFieldError('version');
  if (current.version > SPEAKERS_VERSION) throw new SpeakersFieldError('version', 'newer-version');
  while (current.version < SPEAKERS_VERSION) {
    const step = MIGRATIONS[current.version];
    if (!step) throw new SpeakersFieldError('version');
    current = step(current);
  }
  return current;
}

/**
 * Strict validation and normalisation. `undefined` yields the empty field. Throws `SpeakersFieldError`.
 * @param {unknown} raw
 * @returns {SpeakersV1}
 */
export function validateSpeakers(raw) {
  if (raw === undefined) return defaultSpeakers();
  const value = migrate(raw);
  check.keys(value, ['version', 'nextSeq', 'assignments', 'pronouns', 'phases'], 'authorSpeakers');
  const result = {
    version: SPEAKERS_VERSION,
    nextSeq: check.int(value.nextSeq, 1, 1_000_000_000, 'nextSeq'),
    assignments: check
      .array(value.assignments ?? [], SPEAKERS_LIMITS.assignments, 'assignments')
      .map((entry, i) => validateAssignment(entry, `assignments.${i}`)),
    pronouns: validatePronouns(value.pronouns ?? {}, 'pronouns'),
    phases: check
      .array(value.phases ?? [], SPEAKERS_LIMITS.phases, 'phases')
      .map((entry, i) => validatePhase(entry, `phases.${i}`)),
  };
  const ids = [...result.assignments, ...result.phases].map((entry) => entry.id);
  if (new Set(ids).size !== ids.length) throw new SpeakersFieldError('id');
  // The counter must be ahead of every id, or the next assignment would take an id that exists.
  for (const id of ids) if (Number(ID_NUMBER.exec(id)[1]) >= result.nextSeq) throw new SpeakersFieldError('nextSeq');
  const places = result.assignments.map((entry) => anchorKeyOf(entry.anchor));
  if (new Set(places).size !== places.length) throw new SpeakersFieldError('assignments');
  return result;
}

/**
 * How the panel reads the stored value: `absent` (a project without the field: the empty field), `ok`, or `locked` (invalid or from a
 * newer version: nothing is written, the raw value is kept for export and reset).
 * @param {unknown} raw
 * @returns {{state:'absent'|'ok'|'locked', value?:SpeakersV1, reason?:string, raw?:unknown}}
 */
export function readSpeakersField(raw) {
  if (raw === undefined) return { state: 'absent', value: defaultSpeakers() };
  try {
    return { state: 'ok', value: validateSpeakers(raw) };
  } catch (error) {
    if (!(error instanceof SpeakersFieldError)) throw error;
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
 * The hook of the project validator (`author-schema.mjs`): a valid field is normalised; an invalid one (damaged, from a newer version,
 * of any size) is returned as it is, the very same value, never parsed, copied or cut. So opening, restoring and importing never
 * fail because of this field, and the value is written back byte for byte with the project. The one limit is the depth: a value
 * nested deeper than `SPEAKERS_LIMITS.rawDepth` would make saving the project fail, and a project that cannot be saved is worse than a
 * lost field, so such a value is replaced by the marker `{ invalid: 'too-deep', depth }` (the field is locked and says so).
 * @param {unknown} raw
 * @returns {unknown} `undefined` for a missing field
 */
export function keepSpeakersField(raw) {
  if (raw === undefined) return undefined;
  const state = readSpeakersField(raw);
  if (state.state !== 'locked') return state.value;
  const depth = depthOf(raw);
  return depth > SPEAKERS_LIMITS.rawDepth ? { invalid: 'too-deep', depth } : raw;
}
