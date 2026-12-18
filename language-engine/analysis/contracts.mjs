// Author analysis: data contracts, constants and boundary checks (contract version 1, architecture 1.1).
// Browser-safe: no Node, Electron, DOM or filesystem imports. Types are JSDoc typedefs; the checks below are the
// executable half of the contract. Later changes to this file go through a contract addendum (architecture 3.8).

import { normalizeSpeakerFilter } from './speakers/speaker-filter.mjs';

export const CONTRACT_VERSION = 1;
/**
 * Bumped whenever tokenisation, sentence rule, speech rule or index layout change. Part of every revision.
 * 2: speech rule `speech-spans-2` (speech without quotation marks, package M2-R).
 * 3: speech rule `speech-spans-4` (`speech-spans-3`, F8a: the regions follow the one speech run; `speech-spans-4`, F8b: a “ with
 *    white space on both sides opens nothing).
 */
export const ANALYSIS_INDEX_VERSION = 3;

export const LIMITS = Object.freeze({
  /** UTF-16 units of scene text per worker message; larger scenes travel in parts. */
  messageUnits: 200_000,
  /** UTF-16 units of one scene; more is `budget-limited`, never truncated silently. */
  sceneUnits: 16_000_000,
  /** 81 parts of 200,000 units are more than a scene may hold: a longer scene is announced by 81 parts and refused as too large. */
  sceneParts: 81,
  pageSize: 200,
  reachable: 5000,
  sceneIds: 5000,
  decisions: 5000,
  anchoredDecisions: 2000,
  pins: 5000,
  projectWords: 50_000,
  anchorContext: 32,
  anchorQuote: 100,
});

/**
 * Codes of the speech state, bits 0-1 of the flags of a word in the token index: 0 narration, 1 speech, 2 unknown.
 * Detectors import these constants and never write the numbers themselves (addendum 1.2).
 */
export const SPEECH_STATE = Object.freeze({ NARRATION: 0, SPEECH: 1, UNKNOWN: 2 });
export const SPEECH_MASK = 0b11;
/** First word of a sentence, also after an opening quotation mark (the start of speech counts as a sentence start). */
export const SENTENCE_INITIAL = 1 << 2;
/** The word starts with an upper-case letter. */
export const CAPITALIZED = 1 << 3;

/** @typedef {'computed'|'proposed'|'confirmed'|'rejected'|'stale'} ResultStatus */
/** @typedef {'current'|'updating'|'stale'|'partial'|'unavailable'|'unsupported'|'disabled'|'budget-limited'|'corrupt'} RunStatus */
/** @typedef {'rules'|'model'} ProviderKind */
/** @typedef {'count'|'heuristic'|'model'} ConfidenceKind */
/** @typedef {'sure'|'ambiguous'|'unknown'} LemmaCertainty */
/** @typedef {'speech'|'narration'|'unknown'} SpeechState */
/** @typedef {'metrics'|'ngrams'|'clusters'|'findings'} ResultFamily */

export const RUN_STATUS = Object.freeze([
  'current',
  'updating',
  'stale',
  'partial',
  'unavailable',
  'unsupported',
  'disabled',
  'budget-limited',
  'corrupt',
]);
export const RESULT_FAMILIES = Object.freeze(['metrics', 'ngrams', 'clusters', 'findings']);
export const LANGUAGES = Object.freeze(['de-DE', 'de-AT', 'de-CH', 'en']);
export const SCOPE_KINDS = Object.freeze(['project', 'chapter', 'scene', 'selection']);
export const DIALOG_FILTERS = Object.freeze(['all', 'speech', 'narration']);
export const DECISION_ACTIONS = Object.freeze([
  'ignoreOnce',
  'allowHere',
  'allowScene',
  'allowProject',
  'allowWord',
  'pin',
]);
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9:_-]{1,100}$/;
export const REVISION_PATTERN = /^[0-9a-f]{16}$/;

/** @typedef {{kind:'project'|'chapter'|'scene'|'selection', ids?:string[], range?:{sceneId:string,start:number,end:number}}} AnalysisScope */
/** @typedef {{dialog?:'all'|'speech'|'narration', pos?:string[], excludeFunctionWords?:boolean, excludeProjectWords?:boolean,
 *             excludeArticleConjunctions?:boolean, minLength?:number, manuscriptOnly?:boolean,
 *             speaker?:{worldId:string, ranges:[string,number,number,string][], digest:string}}} AnalysisFilters
 *             manuscriptOnly: scene AND chapter include !== false (E8); speaker: see `speakers/speaker-filter.mjs` (M3-4) */
/** @typedef {{key?:string, n?:number, minCount?:number, windowWords?:number}} AnalysisParams  optional parameters of metric/list/occurrences */
/**
 * @typedef {Object} AnalysisRequest
 * @property {1} contract
 * @property {number} epoch
 * @property {string} requestId
 * @property {'de-DE'|'de-AT'|'de-CH'|'en'} language   'en': only language independent counts, the rest is unsupported
 * @property {AnalysisScope} scope
 * @property {string} [revision]                       expected revision; a different one gives status 'stale'
 * @property {string[]} features                       metricIds, clusterKinds, ruleIds
 * @property {AnalysisFilters} filters
 * @property {AnalysisParams} [params]
 */

/** Quote with context, like the comment anchors (author-tools.mjs). Never contains offsets. */
/** @typedef {{sceneId:string, quote:string, prefix:string, suffix:string, ordinal:number}} ContentAnchor */
/** @typedef {ContentAnchor & {contentHash:string, start:number, end:number, sentence:number}} OccurrenceRef */
/** @typedef {'current'|'stale'|'missing'|'unreachable'} OccurrenceState */

/**
 * @typedef {Object} StatisticResult
 * @property {number} epoch @property {string} revision @property {string} metricId @property {string} definitionVersion
 * @property {AnalysisScope} scope @property {number|null} value  null only while status is not 'current'/'partial'
 * @property {number} [numerator] @property {number} [denominator] @property {string} unit @property {number} [sampleSize]
 * @property {number} [classifiedCount] @property {number} [unclassifiedCount]
 * @property {{sceneId:string,value:number}[]} [perScene]
 * @property {{total:number, reachable:number, truncated:boolean}} [occurrences] @property {number} [firstOccurrence]  concentration: index of the first hit of the densest window
 * @property {RunStatus} status @property {string} [reason] @property {{done:number,total:number}} [progress]
 * @property {'rules'|'model'} source @property {ConfidenceKind} confidenceKind @property {'descriptive_statistic'} kind
 */
/**
 * @typedef {Object} Page
 * @property {number} epoch @property {string} revision
 * @property {any[]} items        at most 200
 * @property {number} total       true total
 * @property {number} reachable   min(total, 5000)
 * @property {boolean} truncated  total > reachable
 * @property {string} [nextCursor] opaque; carries revision and epoch
 * @property {RunStatus} status @property {string} [reason] @property {{done:number,total:number}} [progress]
 * @property {Record<string, number>} [meta]  denominators for the rows (scopeWords, selectedWords)
 */

/** @typedef {{kind:'group'|'synonym'|'variant', label:string, members:ContentAnchor[], source:'model', status:'proposed'}} OccurrenceCandidate */
/**
 * @typedef {Object} OccurrenceCluster
 * @property {string} clusterKey @property {string} clusterId
 * @property {'immediate'|'window'|'sentenceStart'|'phrase'|'dialogTag'|'favorite'} clusterKind
 * @property {string} key
 * @property {{total:number, reachable:number, truncated:boolean}} occurrences
 * @property {number} [windowWords] @property {number} [density]
 * @property {'rules'|'model'} source @property {ConfidenceKind} confidenceKind @property {'editorial_hint'} kind
 * @property {OccurrenceCandidate[]} candidates @property {ReviewDecision} [decision]
 */
/**
 * @typedef {Object} ReviewDecision
 * @property {string} decisionId
 * @property {string} targetKey          clusterKey or 'word:' + folded word form; never an offset
 * @property {'ignoreOnce'|'allowHere'|'allowScene'|'allowProject'|'allowWord'|'pin'} action
 * @property {{kind:'occurrence'|'scene'|'project'|'word', sceneId?:string, anchor?:ContentAnchor}} scope
 * @property {string} [reason] @property {string} createdAt  only in the project field, never in results
 */
/** @typedef {'DB-ANALYSIS-0001'|'DB-ANALYSIS-0002'|'DB-ANALYSIS-0003'|'DB-NAME-0001'} HintRuleId  appended only (E7) */
/**
 * @typedef {Object} AnalysisFinding
 * @property {string} findingId @property {'analysis'} engineId @property {HintRuleId} ruleId @property {number} ruleVersion
 * @property {'editorial_hint'|'descriptive_statistic'} kind @property {string} revision
 * @property {ContentAnchor & {start:number,end:number}} primarySpan @property {ContentAnchor[]} relatedSpans
 * @property {{quote:string,start:number,end:number}[]} evidenceSpans
 * @property {{counts?:Record<string,number>, forms?:string[]}} evidence   numbers and single word forms only
 * @property {string} rationaleKey @property {Record<string,number|string>} params
 * @property {'rules'|'model'} source @property {ConfidenceKind} confidenceKind @property {ResultStatus} status
 * @property {OccurrenceCandidate[]} candidates
 */
/**
 * Input of a hint detector (addendum 1.2, from package A-1).
 *  - `revision` is required: the detector copies it to `AnalysisFinding.revision` and refuses to run without it
 *    (`E_ANALYSIS_INVALID:revision`). It is the revision of the family 'findings' for the scene's scope.
 *  - `index.flags` use the exported codes `SPEECH_STATE`, `SENTENCE_INITIAL` and `CAPITALIZED` of contracts.mjs;
 *    detectors define none locally. Speech state: 0 narration, 1 speech, 2 unknown.
 *  - `chatSpans` are the chat messages of the scene where the provider delivers them. The JavaScript provider of stage 1
 *    does not: then `chatSpans` is an empty list and `chatStatus` is 'unavailable', so a detector abstains instead of
 *    treating chat as narration.
 *  - `config.decisions` are the review decisions. A decision about a hint has `targetKey = hintTargetKey(ruleId, anchor)`
 *    (anchors.mjs): rule id plus the normalised anchor (scene id, quote, prefix, suffix, ordinal), so equal quotes in
 *    different scenes stay apart.
 * @typedef {Object} DetectorContext
 * @property {string} sceneId @property {string} text @property {string} revision
 * @property {{start:number,end:number}[]} chatSpans @property {'current'|'unavailable'} chatStatus
 * @property {import('./token-index.mjs').TokenIndex} index
 * @property {{lemma:(i:number)=>({lemma:string,pos:string,tense?:string,certainty:LemmaCertainty}|null)}} lemmas
 * @property {{settings:object, ruleSwitches:Record<string,boolean>, decisions:ReviewDecision[]}} config
 * @property {(i:number)=>ContentAnchor} anchorAt
 */
/** @typedef {{id:string, ruleId:HintRuleId, ruleVersion:number, requires:('lemma'|'speech'|'sentence')[], detect:(ctx:DetectorContext)=>AnalysisFinding[]}} FindingDetector */
/** One line of `findings/registry.mjs` (integrator): the detector and its texts by language. @typedef {{detector:FindingDetector, texts:Record<'de'|'en', Record<string,string>>}} FindingRegistryEntry */
/** @typedef {{metrics:string[], clusterKinds:string[], rules:string[], needs:('lemma'|'segmentation'|'speech')[], revisions:Record<string,string>}} ProviderCapabilities */
/** @typedef {{contract:1, status:RunStatus, reason?:string, epoch:number, revision?:string, progress?:{done:number,total:number}, result?:StatisticResult|Page}} AnalysisResponse */
/** @typedef {{id:string, kind:ProviderKind, capabilities:()=>ProviderCapabilities, analyse:(r:AnalysisRequest, c:{signal?:AbortSignal})=>Promise<AnalysisResponse>}} AnalysisProvider */

/**
 * Invalid input at a boundary. The message is `E_ANALYSIS_INVALID:<field>`: the job rim of the author worker only
 * forwards `error.message`, so the message carries the code. It never contains text from the manuscript.
 */
export class AnalysisContractError extends Error {
  /** @param {string} field */
  constructor(field) {
    super(`E_ANALYSIS_INVALID:${field}`);
    this.name = 'AnalysisContractError';
    this.code = 'E_ANALYSIS_INVALID';
    this.field = field;
  }
}

export const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Field checks with a pluggable failure, shared by the worker protocol and the project field validator.
 * @param {(path:string)=>never} fail throws the error of the caller's family
 */
export function createChecker(fail) {
  const checker = {
    object(value, path) {
      if (!isPlainObject(value)) fail(path);
      return value;
    },
    /** Rejects unknown keys (positive list). */
    keys(value, allowed, path) {
      for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${path}.${key}`);
      return value;
    },
    int(value, min, max, path) {
      if (!Number.isSafeInteger(value) || value < min || value > max) fail(path);
      return value;
    },
    bool(value, path) {
      if (typeof value !== 'boolean') fail(path);
      return value;
    },
    string(value, max, path, { min = 0, pattern } = {}) {
      if (typeof value !== 'string' || value.length < min || value.length > max) fail(path);
      if (pattern && !pattern.test(value)) fail(path);
      return value;
    },
    oneOf(value, allowed, path) {
      if (!allowed.includes(value)) fail(path);
      return value;
    },
    array(value, max, path) {
      if (!Array.isArray(value) || value.length > max) fail(path);
      return value;
    },
  };
  return checker;
}

const check = createChecker((path) => {
  throw new AnalysisContractError(path);
});
export { check as contractCheck };

const ID_PATTERN = /^[^\u0000-\u001f]{1,200}$/u;

/** @param {unknown} value @param {string} path @returns {AnalysisScope} */
export function normalizeScope(value, path = 'scope') {
  check.object(value, path);
  check.keys(value, ['kind', 'ids', 'range'], path);
  const kind = check.oneOf(value.kind, SCOPE_KINDS, `${path}.kind`);
  const scope = { kind };
  if (value.ids !== undefined) {
    scope.ids = check
      .array(value.ids, LIMITS.sceneIds, `${path}.ids`)
      .map((id, i) => check.string(id, 200, `${path}.ids.${i}`, { min: 1, pattern: ID_PATTERN }));
  }
  if (value.range !== undefined) {
    const range = check.object(value.range, `${path}.range`);
    check.keys(range, ['sceneId', 'start', 'end'], `${path}.range`);
    const start = check.int(range.start, 0, LIMITS.sceneUnits, `${path}.range.start`);
    scope.range = {
      sceneId: check.string(range.sceneId, 200, `${path}.range.sceneId`, { min: 1, pattern: ID_PATTERN }),
      start,
      end: check.int(range.end, start, LIMITS.sceneUnits, `${path}.range.end`),
    };
  }
  if ((kind === 'chapter' || kind === 'scene') && !scope.ids?.length) throw new AnalysisContractError(`${path}.ids`);
  if (kind === 'selection' && !scope.range) throw new AnalysisContractError(`${path}.range`);
  return scope;
}

/** @param {unknown} value @param {string} path @returns {AnalysisFilters} */
export function normalizeFilters(value = {}, path = 'filters') {
  check.object(value, path);
  check.keys(
    value,
    ['dialog', 'pos', 'excludeFunctionWords', 'excludeArticleConjunctions', 'excludeProjectWords', 'minLength', 'manuscriptOnly', 'speaker'],
    path
  );
  const filters = {};
  if (value.dialog !== undefined) filters.dialog = check.oneOf(value.dialog, DIALOG_FILTERS, `${path}.dialog`);
  if (value.pos !== undefined) {
    filters.pos = check
      .array(value.pos, 20, `${path}.pos`)
      .map((pos, i) => check.string(pos, 20, `${path}.pos.${i}`, { min: 1 }));
  }
  for (const flag of ['excludeFunctionWords', 'excludeArticleConjunctions', 'excludeProjectWords', 'manuscriptOnly']) {
    if (value[flag] !== undefined) filters[flag] = check.bool(value[flag], `${path}.${flag}`);
  }
  if (value.minLength !== undefined) filters.minLength = check.int(value.minLength, 0, 100, `${path}.minLength`);
  if (filters.excludeFunctionWords && filters.excludeArticleConjunctions)
    throw new AnalysisContractError(`${path}.excludeArticleConjunctions`);
  if (value.speaker !== undefined) {
    filters.speaker = normalizeSpeakerFilter(value.speaker, `${path}.speaker`, (field) => {
      throw new AnalysisContractError(field);
    });
  }
  return filters;
}

/** @param {unknown} value @param {string} path @returns {AnalysisParams} */
export function normalizeParams(value = {}, path = 'params') {
  check.object(value, path);
  check.keys(value, ['key', 'n', 'minCount', 'windowWords'], path);
  const params = {};
  if (value.key !== undefined) params.key = check.string(value.key, 600, `${path}.key`, { min: 1 });
  if (value.n !== undefined) params.n = check.int(value.n, 2, 5, `${path}.n`);
  if (value.minCount !== undefined) params.minCount = check.int(value.minCount, 2, 100_000, `${path}.minCount`);
  if (value.windowWords !== undefined)
    params.windowWords = check.int(value.windowWords, 50, 5000, `${path}.windowWords`);
  return params;
}

/**
 * Validates and normalises an analysis request (architecture 3.3).
 * @param {unknown} request
 * @returns {AnalysisRequest}
 */
export function assertAnalysisRequest(request) {
  check.object(request, 'request');
  check.keys(
    request,
    ['contract', 'epoch', 'requestId', 'language', 'scope', 'revision', 'features', 'filters', 'params'],
    'request'
  );
  if (request.contract !== CONTRACT_VERSION) throw new AnalysisContractError('request.contract');
  const result = {
    contract: CONTRACT_VERSION,
    epoch: check.int(request.epoch, 1, Number.MAX_SAFE_INTEGER, 'request.epoch'),
    requestId: check.string(request.requestId, 100, 'request.requestId', { min: 1, pattern: REQUEST_ID_PATTERN }),
    language: check.oneOf(request.language, LANGUAGES, 'request.language'),
    scope: normalizeScope(request.scope, 'request.scope'),
    features: check
      .array(request.features, 50, 'request.features')
      .map((f, i) => check.string(f, 100, `request.features.${i}`, { min: 1 })),
    filters: normalizeFilters(request.filters, 'request.filters'),
  };
  if (request.revision !== undefined)
    result.revision = check.string(request.revision, 16, 'request.revision', { pattern: REVISION_PATTERN });
  if (request.params !== undefined) result.params = normalizeParams(request.params, 'request.params');
  return result;
}

/**
 * Validates a content anchor (quote plus context, no offsets).
 * @param {unknown} anchor
 * @returns {ContentAnchor}
 */
export function assertContentAnchor(anchor, path = 'anchor') {
  check.object(anchor, path);
  check.keys(anchor, ['sceneId', 'quote', 'prefix', 'suffix', 'ordinal'], path);
  return {
    sceneId: check.string(anchor.sceneId, 200, `${path}.sceneId`, { min: 1, pattern: ID_PATTERN }),
    quote: check.string(anchor.quote, LIMITS.anchorQuote, `${path}.quote`, { min: 1 }),
    prefix: check.string(anchor.prefix, LIMITS.anchorContext, `${path}.prefix`),
    suffix: check.string(anchor.suffix, LIMITS.anchorContext, `${path}.suffix`),
    ordinal: check.int(anchor.ordinal, 0, 1_000_000, `${path}.ordinal`),
  };
}

/** A result that is not a number: the reason is part of the status, never a silent zero (EX-G03). */
export function notAvailable(status, reason, epoch) {
  return { contract: CONTRACT_VERSION, status, reason, epoch };
}

// ---------------------------------------------------------------------------------------------------------------------
// Addendum 1.3 (package M1b-A, approved by the project lead). Appended, nothing above is changed; `CONTRACT_VERSION` stays 1
// because every message that was valid stays valid.
//  1. `analysis:list` with `kind: 'clusters'`: `params.key` selects one cluster kind (CLUSTER_LIST_MODES) or the mode
//     'excepted' (clusters that a review decision removed). Without it all kinds are listed. The revision is the one of
//     the family 'clusters' (`analysis:status` -> `revisions.clusters`).
//  2. `analysis:occurrences` with `source.clusterKey`: the places of one cluster.
//  3. A cluster row carries, besides OccurrenceCluster: `display` (text of its first place), `scenes`, `definitionVersion`,
//     and when they apply `pinned`, `hidden` (places hidden by decisions), `decision` (without `createdAt`).
//  4. `Page.meta` of the cluster list: scopeWords, clusters, excepted, skippedKinds (numbers only). `Page.meta` of the
//     hint list: hints, hidden, rejected, rulesRun, rulesUnavailable, rulesFailed.
//  5. Reasons: 'cluster-unknown' (no cluster with that key in this state), 'params' (unknown `params.key`), 'rules-off'
//     (status 'disabled': no hint rule is switched on), 'invalid-finding' (a detector delivered a hint that failed the check),
//     'detector-failed' (a detector threw: it is out for the run, the others deliver; 'partial', or 'unavailable' when none ran).
//  6. `clusterKey` contains the kind of scope. A decision made with the key of the scope 'project' applies in every scope,
//     a decision made with the key of a narrower scope only in that kind of scope.
//  7. `analysis:findings` answers for the revision of the family 'findings' of the scope with empty filters; the client asks
//     `analysis:status` with empty filters for it. Hints hidden by decisions are counted in `meta.hidden`, not listed.
//  8. One queue for the heavy runs of a session: `RulesAnalysisProvider.serial(task)` (ListEngine.serial). A provider without it
//     is an integration error, answered as 'E_ANALYSIS_INVALID:provider.serial' (no replacement queue).
// Addendum 1.6 (package M2-G, gestures). Appended; `CONTRACT_VERSION` stays 1.
//  1. `params.key: 'gesture'` of a cluster list selects the area "gestures" (an area is computed only when it is asked for by name; a
//     list without a key shows the six repetition kinds as before). Its rows have `clusterKind: 'gesture'`, `kind:
//     'descriptive_statistic'` (a count, no hint), `density` (places per 1,000 words of the scope) and `detail` {category, perThousand,
//     words, scenes:[{sceneId, count, perThousand}], scenesTruncated, surroundings:{narration, dialog, unclear}}.
//  2. The area needs the readings of all words. While they are loading the list is `updating` (reason 'readings-pending'); without a
//     bridge it is `unavailable` ('lemma-unavailable'), with an overflowed cache 'readings-limit'. Its cursors belong to one state of
//     the readings. The places of a gesture cluster are asked like those of a repetition (`source.clusterKey`).
//  3. The key of a gesture cluster is the key of its lexicon entry (`gesture-lexicon.mjs`): the folded verb, or the folded first lemma
//     of the body part and the verb; decisions use `clusterKeyOf('gesture', key, scopeKind)` or `word:<key>` like every cluster.
// Addendum 1.7 (package M3-4). Appended; `CONTRACT_VERSION` stays 1. The filter `speaker` ({worldId, ranges}; a range is
// `[sceneId, start, end, stage]`, stage 'sure' or 'author', at most 20,000 ranges) is accepted by `analysis:list` (kind words) and by
// `analysis:occurrences` (metric words.forms) only. The cache key holds its digest, never the ranges (`speakers/speaker-filter.mjs`).
// Every other message refuses it with `E_ANALYSIS_INVALID:filters.speaker` (`worker-protocol.mjs`).
// Addendum 1.8 (package M3-5). Appended; `CONTRACT_VERSION` stays 1. The message `analysis:voices` (`speakers/voice-message.mjs`): the profile of one to
// four figures from the spans the host sends (stage `sure` or `author` only), and the places behind one number of it.
export const CONTRACT_ADDENDA = Object.freeze([
  Object.freeze({ id: '1.2', package: 'M1-A / A-1', topic: 'detector context, codes of the index, hint target keys' }),
  Object.freeze({ id: '1.3', package: 'M1b-A', topic: 'cluster list and places, hint list, shared queue (see above)' }),
  Object.freeze({ id: '1.4', package: 'M1-K', topic: 'readings of word forms, bridge state (readings-contract.mjs)' }),
  Object.freeze({
    id: '1.5',
    package: 'W8-INT',
    topic:
      'ReviewDecision.scope.contentHash (ignoreOnce bound to the scene content) and ReviewDecision.label (persist-schema.mjs)',
  }),
  Object.freeze({ id: '1.6', package: 'M2-G', topic: 'cluster area gestures: list mode, row detail, readings states' }),
  Object.freeze({
    id: '1.7',
    package: 'M3-4',
    topic: 'filter speaker (ranges of one figure, digest in the cache key)',
  }),
  Object.freeze({ id: '1.8', package: 'M3-5', topic: 'message analysis:voices (voice profile and its places)' }),
]);
/** Values of `params.key` of a cluster list besides the cluster kinds. */
export const CLUSTER_LIST_MODES = Object.freeze([
  'immediate',
  'window',
  'sentenceStart',
  'phrase',
  'dialogTag',
  'favorite',
  'gesture',
  'excepted',
]);

// Addendum 1.4 (package M1-K) lives in its own module so that this file stays small; it is exported from here as before.
export * from './readings-contract.mjs';
