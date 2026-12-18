// Revisions (architecture 3.2, N2). A revision is a function of content, never of a counter that depends on the session.
// Results come in four families; each has its own revision, so that a review decision invalidates only clusters and hints,
// while figures and word groups keep their revision:
//   metrics   : figures and word lists          (text, index version, project words)
//   ngrams    : word groups                     (as metrics)
//   clusters  : repetition clusters             (+ settings, pins, decisions)
//   findings  : editorial hints                 (+ settings, decisions, rule switches)

import { stableHash } from './hash.mjs';
import { FUNCTION_WORDS_VERSION } from './function-words.mjs';
import { ARTICLE_CONJUNCTION_VERSION } from './article-conjunctions.mjs';
import { STYLE_DEFINITIONS_ID } from './style/definitions.mjs';

const short = (value) => stableHash(value).slice(0, 16);

/**
 * Revisions of the configuration per family.
 * @param {{settings:object, switches:{rules:Record<string,boolean>}, pins:object[], decisions:object[], projectWords:string[]}} config
 * @returns {Record<import('./contracts.mjs').ResultFamily, string>}
 */
export function configRevisions(config) {
  // A decision enters the revision without its time stamp and in a fixed order: a revision is a function of the content.
  const decisions = config.decisions
    .map(({ createdAt: _createdAt, ...rest }) => rest)
    .sort((a, b) => (a.decisionId < b.decisionId ? -1 : 1));
  const base = short({ functionWords: FUNCTION_WORDS_VERSION, projectWords: [...config.projectWords].sort() });
  return {
    // The versions of the rhythm and style definitions are part of the figures' revision: a changed definition is a new state.
    metrics: short({ base, definitions: STYLE_DEFINITIONS_ID }),
    ngrams: base,
    clusters: short({ base, settings: config.settings, pins: config.pins, decisions }),
    findings: short({ base, settings: config.settings, rules: config.switches.rules, decisions }),
  };
}

/** Stable text of a scope, used in cache keys and revisions. */
export const scopeKey = (scope) =>
  `${scope.kind}:${(scope.ids ?? []).join(',')}:${scope.range ? `${scope.range.sceneId}@${scope.range.start}-${scope.range.end}` : ''}`;

/**
 * Revision of one family for the scenes of a scope.
 * @param {{family:string, indexVersion:number, language:string, configRevision:string, scope:object, rows:import('./aggregate.mjs').SceneRow[]}} input
 */
export function computeRevision({ family, indexVersion, language, configRevision, scope, rows, filters }) {
  const scenes = rows.map((r) => [
    r.sceneId,
    r.contentHash,
    r.include ? 1 : 0,
    r.chapterInclude ? 1 : 0,
    r.chapterId,
    r.order,
  ]);
  const rule = family === 'metrics' && filters?.excludeArticleConjunctions ? { wordFilter: ARTICLE_CONJUNCTION_VERSION } : {};
  return short({ family, indexVersion, language, configRevision, scope: scopeKey(scope), scenes, ...rule });
}

// --- Addendum 1.4 (package M1-K): the part "readings" ------------------------------------------------------------------
// Figures and hints that read the base form or the word class depend on the readings of the word forms. When readings
// arrive, change or disappear, the revisions of these families change with them, so every cursor and every cached result of
// the old state becomes stale. The token is a function of the content of the readings (never of the order of arrival).

/** Families whose results depend on readings. */
export const READINGS_FAMILIES = Object.freeze(['metrics', 'findings']);

/**
 * @param {Record<string,string>} revisions revisions of the configuration (`configRevisions`)
 * @param {string} token content token of the readings (`FormLemmaResolver.contentToken`); 'none': no readings, nothing changes
 * @param {boolean} [grouped] the readings of all forms are there and base forms group the clusters (M2-1): the clusters then
 *   depend on the readings as well; while it is false (loading, no bridge) their revision is the one of the configuration
 * @returns {Record<string,string>}
 */
export function withReadings(revisions, token, grouped = false) {
  if (token === 'none') return revisions;
  const out = { ...revisions };
  for (const family of READINGS_FAMILIES) out[family] = short({ base: revisions[family], readings: token });
  if (grouped) out.clusters = short({ base: revisions.clusters, grouping: token });
  return out;
}
