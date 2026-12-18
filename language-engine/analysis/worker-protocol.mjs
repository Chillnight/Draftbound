// Messages of the analysis lane (architecture 7.2). Every message carries `epoch`. `validateMessage` is the check at the
// worker boundary: unknown fields, wrong types, lengths and ranges are rejected with `E_ANALYSIS_INVALID:<field>`; the
// text of a scene is never part of an error message. `PROTOCOL_VERSION` follows `CONTRACT_VERSION`.

import {
  ANALYSIS_INDEX_VERSION,
  AnalysisContractError,
  LANGUAGES,
  LIMITS,
  READINGS_LIMITS,
  REVISION_PATTERN,
  contractCheck as check,
  normalizeFilters,
  normalizeParams,
  normalizeScope,
} from './contracts.mjs';
import { validateAuthorAnalysis } from './persist-schema.mjs';
import { normalizeBridgeState } from './readings.mjs';
import { validateSpeakersMessage } from './speakers/attribution-message.mjs';
import { validateVoicesMessage } from './speakers/voice-message.mjs';

export const PROTOCOL_VERSION = 1;
export const MESSAGE_TYPES = Object.freeze([
  'analysis:open',
  'analysis:configure',
  'analysis:index-scene',
  'analysis:remove-scene',
  'analysis:order',
  'analysis:status',
  'analysis:metric',
  'analysis:list',
  'analysis:occurrences',
  'analysis:findings',
  'analysis:pending-forms',
  'analysis:set-forms',
  'analysis:release',
  'analysis:speakers',
  'analysis:voices',
]);
export const isAnalysisMessage = (type) => typeof type === 'string' && type.startsWith('analysis:');

const ID = /^[^\u0000-\u001f]{1,200}$/u;
const CURSOR = /^[0-9]+\.[0-9a-f]{16}\.[0-9]+\.[0-9a-f]{8}$/;
const LIST_KINDS = ['words', 'ngrams', 'clusters'];
const SORT_BY = ['count', 'key'];
const SORT_DIR = ['asc', 'desc'];
// Match the validated project schema. Allocation is separately governed by
// the live worker allowance, including the scene order message.
const MESSAGE_SCENES = 2_000 * 10_000;

const epochOf = (p) => check.int(p.epoch, 1, Number.MAX_SAFE_INTEGER, 'epoch');
const text = (value, max, path) => check.string(value, max, path);
const sceneId = (value, path = 'sceneId') => check.string(value, 200, path, { min: 1, pattern: ID });

/** The configuration of a session: settings, switches, pins, decisions and the project's own words (folded forms). */
export function normalizeConfig(value, path = 'config') {
  check.object(value, path);
  check.keys(value, ['settings', 'switches', 'pins', 'decisions', 'projectWords'], path);
  let validated;
  try {
    validated = validateAuthorAnalysis({
      version: 1,
      switches: value.switches,
      settings: value.settings,
      pins: value.pins,
      decisions: value.decisions,
    });
  } catch (error) {
    throw new AnalysisContractError(`${path}.${String(error.message).replace(/^Invalid authorAnalysis: /, '')}`);
  }
  const projectWords = check
    .array(value.projectWords ?? [], LIMITS.projectWords, `${path}.projectWords`)
    .map((w, i) => text(w, 100, `${path}.projectWords.${i}`));
  const { switches, settings, pins, decisions } = validated;
  return { switches, settings, pins, decisions, projectWords };
}

function open(p) {
  check.keys(p, ['epoch', 'owner', 'indexVersion', 'language', 'providers', 'limits', 'config'], 'payload');
  const owner = check.object(p.owner, 'owner');
  check.keys(owner, ['projectId', 'projectIncarnation', 'sessionEpoch'], 'owner');
  const providers = check.object(p.providers ?? { segmentation: 'js', lemma: 'none' }, 'providers');
  check.keys(providers, ['segmentation', 'lemma'], 'providers');
  const limits = check.object(p.limits ?? {}, 'limits');
  check.keys(limits, ['cacheBytes', 'cacheEntries', 'sliceWords'], 'limits');
  const out = {
    epoch: epochOf(p),
    owner: {
      projectId: text(owner.projectId, 200, 'owner.projectId'),
      projectIncarnation: text(owner.projectIncarnation, 200, 'owner.projectIncarnation'),
      sessionEpoch: text(owner.sessionEpoch, 200, 'owner.sessionEpoch'),
    },
    indexVersion: check.int(p.indexVersion, 1, 1_000_000, 'indexVersion'),
    language: check.oneOf(p.language, LANGUAGES, 'language'),
    providers: {
      segmentation: text(providers.segmentation ?? 'js', 40, 'providers.segmentation'),
      lemma: text(providers.lemma ?? 'none', 40, 'providers.lemma'),
    },
    limits: {},
    config: normalizeConfig(p.config),
  };
  if (limits.cacheBytes !== undefined)
    out.limits.cacheBytes = check.int(limits.cacheBytes, 1024 * 1024, Number.MAX_SAFE_INTEGER, 'limits.cacheBytes');
  if (limits.cacheEntries !== undefined)
    out.limits.cacheEntries = check.int(limits.cacheEntries, 1, 100_000, 'limits.cacheEntries');
  if (limits.sliceWords !== undefined)
    out.limits.sliceWords = check.int(limits.sliceWords, 1, 1_000_000, 'limits.sliceWords');
  return out;
}

function indexScene(p) {
  check.keys(
    p,
    [
      'epoch',
      'sceneId',
      'chapterId',
      'order',
      'include',
      'chapterInclude',
      'pseudo',
      'contentVersion',
      'contentHash',
      'text',
      'part',
      'availableBytes',
    ],
    'payload'
  );
  const out = {
    epoch: epochOf(p),
    sceneId: sceneId(p.sceneId),
    chapterId: sceneId(p.chapterId, 'chapterId'),
    order: check.int(p.order, 0, MESSAGE_SCENES, 'order'),
    include: check.bool(p.include, 'include'),
    chapterInclude: check.bool(p.chapterInclude, 'chapterInclude'),
    pseudo: check.bool(p.pseudo, 'pseudo'),
    contentVersion: check.int(p.contentVersion, 1, Number.MAX_SAFE_INTEGER, 'contentVersion'),
    contentHash: check.string(p.contentHash, 32, 'contentHash', { pattern: /^[0-9a-f]{32}$/ }),
  };
  if (p.availableBytes !== undefined)
    out.availableBytes = check.int(p.availableBytes, 0, Number.MAX_SAFE_INTEGER, 'availableBytes');
  if ((p.text === undefined) === (p.part === undefined)) throw new AnalysisContractError('text');
  if (p.text !== undefined) out.text = text(p.text, LIMITS.messageUnits, 'text');
  else {
    const part = check.object(p.part, 'part');
    check.keys(part, ['index', 'count', 'text'], 'part');
    const count = check.int(part.count, 2, LIMITS.sceneParts, 'part.count');
    out.part = {
      index: check.int(part.index, 0, count - 1, 'part.index'),
      count,
      text: text(part.text, LIMITS.messageUnits, 'part.text'),
    };
  }
  return out;
}

function order(p) {
  check.keys(p, ['epoch', 'chapters'], 'payload');
  let scenes = 0;
  const chapters = check.array(p.chapters, MESSAGE_SCENES, 'chapters').map((c, i) => {
    check.object(c, `chapters.${i}`);
    check.keys(c, ['chapterId', 'include', 'sceneIds', 'sceneIncludes'], `chapters.${i}`);
    const sceneIds = check
      .array(c.sceneIds, MESSAGE_SCENES, `chapters.${i}.sceneIds`)
      .map((id, j) => sceneId(id, `chapters.${i}.sceneIds.${j}`));
    scenes += sceneIds.length;
    if (scenes > MESSAGE_SCENES) throw new AnalysisContractError('chapters');
    const entry = {
      chapterId: sceneId(c.chapterId, `chapters.${i}.chapterId`),
      include: check.bool(c.include, `chapters.${i}.include`),
      sceneIds,
    };
    if (c.sceneIncludes !== undefined) {
      entry.sceneIncludes = check
        .array(c.sceneIncludes, MESSAGE_SCENES, `chapters.${i}.sceneIncludes`)
        .map((flag, j) => check.bool(flag, `chapters.${i}.sceneIncludes.${j}`));
      if (entry.sceneIncludes.length !== sceneIds.length)
        throw new AnalysisContractError(`chapters.${i}.sceneIncludes`);
    }
    return entry;
  });
  return { epoch: epochOf(p), chapters };
}

const revisionOf = (value, path = 'revision') => check.string(value, 16, path, { pattern: REVISION_PATTERN });
const limitOf = (value) => (value === undefined ? 100 : check.int(value, 1, LIMITS.pageSize, 'limit'));
const cursorOf = (value) => (value === undefined ? undefined : check.string(value, 80, 'cursor', { pattern: CURSOR }));
const scopeOf = (value) => (value === undefined ? { kind: 'project' } : normalizeScope(value));

const VALIDATORS = {
  'analysis:open': open,
  'analysis:configure': (p) => {
    check.keys(p, ['epoch', 'config'], 'payload');
    return { epoch: epochOf(p), config: normalizeConfig(p.config) };
  },
  'analysis:index-scene': indexScene,
  'analysis:remove-scene': (p) => {
    check.keys(p, ['epoch', 'sceneId'], 'payload');
    return { epoch: epochOf(p), sceneId: sceneId(p.sceneId) };
  },
  'analysis:order': order,
  'analysis:status': (p) => {
    check.keys(p, ['epoch', 'scope', 'filters'], 'payload');
    return { epoch: epochOf(p), scope: scopeOf(p.scope), filters: normalizeFilters(p.filters) };
  },
  'analysis:metric': (p) => {
    check.keys(p, ['epoch', 'revision', 'metricId', 'scope', 'filters', 'params'], 'payload');
    const out = {
      epoch: epochOf(p),
      metricId: check.string(p.metricId, 100, 'metricId', { min: 1 }),
      scope: scopeOf(p.scope),
      filters: normalizeFilters(p.filters),
      params: normalizeParams(p.params),
    };
    if (p.revision !== undefined) out.revision = revisionOf(p.revision);
    return out;
  },
  'analysis:list': (p) => {
    check.keys(
      p,
      ['epoch', 'revision', 'kind', 'scope', 'filters', 'sort', 'query', 'cursor', 'limit', 'params'],
      'payload'
    );
    const sort = check.object(p.sort ?? { by: 'count', dir: 'desc' }, 'sort');
    check.keys(sort, ['by', 'dir'], 'sort');
    return {
      epoch: epochOf(p),
      revision: revisionOf(p.revision),
      kind: check.oneOf(p.kind, LIST_KINDS, 'kind'),
      scope: scopeOf(p.scope),
      filters: normalizeFilters(p.filters),
      sort: {
        by: check.oneOf(sort.by ?? 'count', SORT_BY, 'sort.by'),
        dir: check.oneOf(sort.dir ?? 'desc', SORT_DIR, 'sort.dir'),
      },
      query: p.query === undefined ? '' : text(p.query, 100, 'query'),
      cursor: cursorOf(p.cursor),
      limit: limitOf(p.limit),
      params: normalizeParams(p.params),
    };
  },
  'analysis:occurrences': (p) => {
    check.keys(p, ['epoch', 'revision', 'source', 'scope', 'filters', 'cursor', 'limit'], 'payload');
    const source = check.object(p.source, 'source');
    check.keys(source, ['metricId', 'clusterKey', 'key'], 'source');
    if ((source.metricId === undefined) === (source.clusterKey === undefined))
      throw new AnalysisContractError('source');
    const out = {
      epoch: epochOf(p),
      revision: revisionOf(p.revision),
      source: { key: text(source.key ?? '', 600, 'source.key') },
      scope: scopeOf(p.scope),
      filters: normalizeFilters(p.filters),
      cursor: cursorOf(p.cursor),
      limit: limitOf(p.limit),
    };
    if (source.metricId !== undefined)
      out.source.metricId = check.string(source.metricId, 100, 'source.metricId', { min: 1 });
    else out.source.clusterKey = check.string(source.clusterKey, 100, 'source.clusterKey', { min: 1 });
    return out;
  },
  'analysis:findings': (p) => {
    check.keys(p, ['epoch', 'revision', 'ruleIds', 'scope', 'cursor', 'limit'], 'payload');
    return {
      epoch: epochOf(p),
      revision: revisionOf(p.revision),
      ruleIds: check
        .array(p.ruleIds ?? [], 20, 'ruleIds')
        .map((id, i) => check.string(id, 40, `ruleIds.${i}`, { min: 1 })),
      scope: scopeOf(p.scope),
      cursor: cursorOf(p.cursor),
      limit: limitOf(p.limit),
    };
  },
  // Addendum 1.4 (M1-K): `bridge` is optional in both messages; the limit may go up to a batch of forms.
  'analysis:pending-forms': (p) => {
    check.keys(p, ['epoch', 'limit', 'bridge'], 'payload');
    return {
      epoch: epochOf(p),
      limit: p.limit === undefined ? 200 : check.int(p.limit, 1, READINGS_LIMITS.batch, 'limit'),
      ...(p.bridge === undefined ? {} : { bridge: normalizeBridgeState(p.bridge) }),
    };
  },
  'analysis:set-forms': (p) => {
    check.keys(p, ['epoch', 'entries', 'bridge'], 'payload');
    return {
      epoch: epochOf(p),
      entries: check.array(p.entries, READINGS_LIMITS.batch, 'entries'),
      ...(p.bridge === undefined ? {} : { bridge: normalizeBridgeState(p.bridge) }),
    };
  },
  'analysis:release': (p) => {
    check.keys(p, ['epoch'], 'payload');
    return { epoch: epochOf(p) };
  },
  // Package M3-1: additive, `PROTOCOL_VERSION` stays 1 (see `speakers/attribution-message.mjs`).
  'analysis:speakers': validateSpeakersMessage,
  // Package M3-5: additive, `PROTOCOL_VERSION` stays 1 (see `speakers/voice-message.mjs`).
  'analysis:voices': validateVoicesMessage,
};

/**
 * The filter `speaker` (package M3-4) is read by the word list (kind words) and by the occurrences of the word forms only. Every other
 * message refuses it with `E_ANALYSIS_INVALID:filters.speaker`, before its own fields are read.
 */
const speakerFilterAllowed = (type, p) =>
  (type === 'analysis:list' && p.kind === 'words') ||
  (type === 'analysis:occurrences' && p.source?.metricId === 'words.forms');

/**
 * @param {string} type one of MESSAGE_TYPES
 * @param {unknown} payload
 * @returns {object} normalised payload
 * @throws {AnalysisContractError}
 */
export function validateMessage(type, payload) {
  const validator = VALIDATORS[type];
  if (!validator) throw new AnalysisContractError('type');
  check.object(payload, 'payload');
  if (payload.filters?.speaker !== undefined && !speakerFilterAllowed(type, payload))
    throw new AnalysisContractError('filters.speaker');
  if (payload.filters?.excludeArticleConjunctions !== undefined && type !== 'analysis:status' &&
      !speakerFilterAllowed(type, payload) &&
      !(type === 'analysis:occurrences' && payload.source?.metricId === 'words.concentration'))
    throw new AnalysisContractError('filters.excludeArticleConjunctions');
  return validator(payload);
}

/** The index version this build of the engine produces. */
export const CURRENT_INDEX_VERSION = ANALYSIS_INDEX_VERSION;
