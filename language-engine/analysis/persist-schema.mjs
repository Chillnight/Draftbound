// Project field `authorAnalysis` (architecture 6): switches, settings, pins and review decisions. Optional field;
// a missing field means the defaults. No new schemaVersion. Invalid input is an error, never silently dropped
// (same rule as language-project.mjs). Not stored here: indexes, results, clusters, panel layout (E9).

import { DECISION_ACTIONS, LIMITS, assertContentAnchor, createChecker } from './contracts.mjs';

export const AUTHOR_ANALYSIS_VERSION = 1;
const SWITCH_KEY = /^[A-Za-z0-9._:-]{1,60}$/;
const DECISION_ID = /^[A-Za-z0-9:_-]{1,100}$/;
const CONTENT_HASH = /^[0-9a-f]{32}$/u;
const SCOPE_KINDS = ['occurrence', 'scene', 'project', 'word'];
const PIN_KINDS = ['word', 'phrase'];

const reject = (path) => {
  throw new Error(`Invalid authorAnalysis: ${path}`);
};
const check = createChecker(reject);

/** @returns {AuthorAnalysisV1} */
export function defaultAuthorAnalysis() {
  return {
    version: AUTHOR_ANALYSIS_VERSION,
    switches: { enabled: false, sections: {}, rules: {} },
    settings: { windowWords: 100, minNgram: 2, maxNgram: 4, minCount: 3, minLength: 1, manuscriptOnly: false },
    pins: [],
    decisions: [],
  };
}

/**
 * @typedef {Object} AuthorAnalysisV1
 * @property {1} version
 * @property {{enabled:boolean, sections:Record<string,boolean>, rules:Record<string,boolean>}} switches  default: everything off
 * @property {{windowWords:number, minNgram:number, maxNgram:number, minCount:number, minLength:number, manuscriptOnly:boolean}} settings
 * @property {{key:string, kind:'word'|'phrase'}[]} pins        word forms and phrases (no base forms), at most 5,000
 * @property {import('./contracts.mjs').ReviewDecision[]} decisions  at most 5,000, at most 2,000 with an anchor
 */

function switchMap(value, path) {
  check.object(value, path);
  const keys = Object.keys(value);
  check.array(keys, 100, path);
  const result = {};
  for (const key of keys) {
    check.string(key, 60, `${path}.${key}`, { min: 1, pattern: SWITCH_KEY });
    result[key] = check.bool(value[key], `${path}.${key}`);
  }
  return result;
}

function validateSettings(value) {
  const defaults = defaultAuthorAnalysis().settings;
  check.object(value, 'settings');
  check.keys(value, Object.keys(defaults), 'settings');
  const merged = { ...defaults, ...value };
  const minNgram = check.int(merged.minNgram, 2, 5, 'settings.minNgram');
  return {
    windowWords: check.int(merged.windowWords, 50, 300, 'settings.windowWords'),
    minNgram,
    maxNgram: check.int(merged.maxNgram, minNgram, 5, 'settings.maxNgram'),
    minCount: check.int(merged.minCount, 2, 1000, 'settings.minCount'),
    minLength: check.int(merged.minLength, 1, 30, 'settings.minLength'),
    manuscriptOnly: check.bool(merged.manuscriptOnly, 'settings.manuscriptOnly'),
  };
}

/** @returns {import('./contracts.mjs').ReviewDecision} */
function validateDecision(value, path) {
  check.object(value, path);
  check.keys(value, ['decisionId', 'targetKey', 'action', 'scope', 'reason', 'createdAt', 'label'], path);
  const scope = check.object(value.scope, `${path}.scope`);
  check.keys(scope, ['kind', 'sceneId', 'anchor', 'contentHash'], `${path}.scope`);
  const kind = check.oneOf(scope.kind, SCOPE_KINDS, `${path}.scope.kind`);
  const normalizedScope = { kind };
  if (kind === 'scene' || kind === 'occurrence') {
    normalizedScope.sceneId = check.string(scope.sceneId, 200, `${path}.scope.sceneId`, { min: 1 });
  } else if (scope.sceneId !== undefined) reject(`${path}.scope.sceneId`);
  if (kind === 'occurrence') {
    try {
      normalizedScope.anchor = assertContentAnchor(scope.anchor, `${path}.scope.anchor`);
    } catch (error) {
      reject(error.field ?? `${path}.scope.anchor`);
    }
  } else if (scope.anchor !== undefined) reject(`${path}.scope.anchor`);
  // Occurrence content hashes bind "ignore once" and ambiguous hint "allow here" decisions to the text where their ordinal
  // was chosen. A project-field validator preserves the optional hash; the analysis decision matcher checks its meaning.
  if (scope.contentHash !== undefined) {
    if (kind !== 'occurrence') reject(`${path}.scope.contentHash`);
    normalizedScope.contentHash = check.string(scope.contentHash, 32, `${path}.scope.contentHash`, {
      min: 32,
      pattern: CONTENT_HASH,
    });
  }
  const decision = {
    decisionId: check.string(value.decisionId, 100, `${path}.decisionId`, { min: 1, pattern: DECISION_ID }),
    targetKey: check.string(value.targetKey, 600, `${path}.targetKey`, { min: 1 }),
    action: check.oneOf(value.action, DECISION_ACTIONS, `${path}.action`),
    scope: normalizedScope,
    createdAt: check.string(value.createdAt, 40, `${path}.createdAt`, { min: 1 }),
  };
  if (value.reason !== undefined) decision.reason = check.string(value.reason, 500, `${path}.reason`);
  // Addendum 1.5: a short text for the list of the author ("kind|text" of the cluster the decision was made for). Not used to match.
  if (value.label !== undefined) decision.label = check.string(value.label, 200, `${path}.label`);
  return decision;
}

/**
 * Validates and normalises the project field. `undefined` yields the defaults.
 * @param {unknown} value
 * @returns {AuthorAnalysisV1}
 */
export function validateAuthorAnalysis(value) {
  if (value === undefined) return defaultAuthorAnalysis();
  check.object(value, 'authorAnalysis');
  check.keys(value, ['version', 'switches', 'settings', 'pins', 'decisions'], 'authorAnalysis');
  if (value.version !== AUTHOR_ANALYSIS_VERSION) reject('version');
  const defaults = defaultAuthorAnalysis();
  const switches = value.switches === undefined ? defaults.switches : check.object(value.switches, 'switches');
  if (value.switches !== undefined) check.keys(switches, ['enabled', 'sections', 'rules'], 'switches');
  const pins = check.array(value.pins ?? [], LIMITS.pins, 'pins').map((pin, i) => {
    check.object(pin, `pins.${i}`);
    check.keys(pin, ['key', 'kind'], `pins.${i}`);
    return {
      key: check.string(pin.key, 600, `pins.${i}.key`, { min: 1 }),
      kind: check.oneOf(pin.kind, PIN_KINDS, `pins.${i}.kind`),
    };
  });
  const decisions = check
    .array(value.decisions ?? [], LIMITS.decisions, 'decisions')
    .map((d, i) => validateDecision(d, `decisions.${i}`));
  if (decisions.filter((d) => d.scope.kind === 'occurrence').length > LIMITS.anchoredDecisions) reject('decisions');
  const ids = new Set(decisions.map((d) => d.decisionId));
  if (ids.size !== decisions.length) reject('decisions.decisionId');
  return {
    version: AUTHOR_ANALYSIS_VERSION,
    switches: {
      enabled: switches.enabled === undefined ? false : check.bool(switches.enabled, 'switches.enabled'),
      sections: switchMap(switches.sections ?? {}, 'switches.sections'),
      rules: switchMap(switches.rules ?? {}, 'switches.rules'),
    },
    settings: validateSettings(value.settings ?? {}),
    pins,
    decisions,
  };
}
