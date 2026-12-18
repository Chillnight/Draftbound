// Relation of the legacy repetition rules to the repetition clusters (guide 04 section 7, EINSTUFUNG.md of M0-B). Pattern:
// `orthos-grammar/gleichwertig.mjs`: the table is the only source for such pairs; there is no special rule in the code.
//
// Nothing is suppressed (decision of the project lead, round 3). The legacy rules are switched off by default (G38); when
// the author switches them on they appear as before, next to the clusters. The table only says which cluster kind covers
// the same kind of finding and where the two differ:
//   related   same kind of finding, different thresholds; each finds places the other does not (see `difference`)
//   absorbed  the finding is covered by a cluster kind, the legacy rule is to be retired later
// The clusters have their own, versioned definitions (strategies/*.mjs); the table says nothing about thresholds.

/** @typedef {'related'|'absorbed'} EquivalenceRelation */
/**
 * @typedef {Object} ClusterEquivalence
 * @property {string} legacyRuleId  rule id of the legacy rule
 * @property {import('./cluster-kinds.mjs').ClusterKind} clusterKind
 * @property {EquivalenceRelation} relation
 * @property {string} topic  the common finding
 * @property {string} difference  what differs (for the integration and the review)
 */

export const CLUSTER_EQUIVALENCE = Object.freeze([
  Object.freeze({
    legacyRuleId: 'DB-FICTION-0004',
    clusterKind: 'window',
    relation: 'related',
    topic: 'Content word returns within a short stretch',
    difference:
      'Legacy: word of 7+ letters, 4+ times in 80 words, and style words from a list (doch, dann, noch, sehr, ...) 5+ times, one finding per chain. Cluster window-2: 7+ letters, 4+ times in the author window (default 100), all places listed. Not covered by the cluster: the style words, which are mostly shorter than 7 letters.',
  }),
  Object.freeze({
    legacyRuleId: 'DB-FICTION-0008',
    clusterKind: 'phrase',
    relation: 'related',
    topic: 'Word group returns',
    difference:
      'Legacy: three words, one of 7+ letters, 3+ times, one finding at the first place. Cluster phrase-2: two to four words, first and last a content word of 6+ letters, 8+ times, places listed, a group inside a longer group of equal count is dropped. Not covered by the cluster: groups with 3 to 7 places, and groups whose first or last word is shorter than 6 letters.',
  }),
  Object.freeze({
    legacyRuleId: 'DB-FICTION-0006',
    clusterKind: 'dialogTag',
    relation: 'absorbed',
    topic: 'Dialog tag verb repeats',
    difference:
      'Legacy: four tags of one verb in a row from a verb list. Cluster dialog-tag-1: shape of the tag, count per scene, no verb list.',
  }),
  Object.freeze({
    legacyRuleId: 'DB-FICTION-DE-0001',
    clusterKind: 'immediate',
    relation: 'absorbed',
    topic: 'Word doubled directly',
    difference:
      'Legacy: an error rule of the live check with context rules for commas and verbs. Cluster immediate-1: editorial hint without context rules, abstains for case homographs and particles. The live error rule stays as it is.',
  }),
  Object.freeze({
    legacyRuleId: 'DB-FICTION-DE-0002',
    clusterKind: 'sentenceStart',
    relation: 'absorbed',
    topic: 'Sentences begin alike in a row',
    difference:
      'Legacy: three sentences, only profile STRICT or CUSTOM. Cluster sentence-start-1: three (four for function words), all profiles.',
  }),
  Object.freeze({
    legacyRuleId: 'DB-AUTHOR-STYLE-0002',
    clusterKind: 'sentenceStart',
    relation: 'absorbed',
    topic: 'Sentences begin alike in a row (function words)',
    difference:
      'Legacy: four narration sentences in a row with a function word or short opener. Covered by the run length for function words.',
  }),
  Object.freeze({
    legacyRuleId: 'OG-DE-STIL-0027',
    clusterKind: 'sentenceStart',
    relation: 'absorbed',
    topic: 'Sentences begin alike in a row (kernel hint)',
    difference:
      'Kernel: two sentences for eleven adverbs; the three-sentence variant is off because the adapter delivers one neighbouring sentence. The cluster sees the whole scene. The kernel rule is not touched (Orthos stays unchanged).',
  }),
  Object.freeze({
    legacyRuleId: 'OG-DE-STIL-0026',
    clusterKind: 'window',
    relation: 'absorbed',
    topic: 'Word of a synonym group returns nearby (kernel hint)',
    difference:
      'Kernel: eight closed synonym groups, 64 tokens, with synonyms as suggestions. The cluster covers the repetition, not the synonyms (M2).',
  }),
  Object.freeze({
    legacyRuleId: 'OG-DE-STIL-0025',
    clusterKind: 'phrase',
    relation: 'absorbed',
    topic: 'Epiphora inside a sentence',
    difference: 'No hit in any corpus (M0-B). Repeated endings are covered where they form a repeated word group.',
  }),
]);

const BY_LEGACY = new Map(CLUSTER_EQUIVALENCE.map((entry) => [entry.legacyRuleId, entry]));

/** Entry of a legacy rule, or undefined. */
export const equivalenceOf = (legacyRuleId) => BY_LEGACY.get(legacyRuleId);
