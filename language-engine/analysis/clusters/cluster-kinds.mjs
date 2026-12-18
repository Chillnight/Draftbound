// Repetition clusters, shared vocabulary (package M1b-A, architecture 3.6 and 4.3). Browser-safe: no Node, Electron, DOM
// or filesystem imports. Everything here is a constant, a typedef or a small pure function.

import { stableHash } from '../hash.mjs';
import { foldForm } from '../scene-indexer.mjs';

/** The six repetition kinds in the fixed order used for sorting and for the order of the runs (deterministic). A list without a key shows these. */
export const CLUSTER_KINDS = Object.freeze(['immediate', 'window', 'sentenceStart', 'phrase', 'dialogTag', 'favorite']);

/**
 * Areas with a switch of their own (M2-G, gestures): kinds that are computed only when they are asked for by name, so that the list of
 * the repetitions and the places of a repetition never wait for them. They use the same keys, places and exceptions as the kinds above.
 */
export const CLUSTER_AREAS = Object.freeze(['gesture']);

/** Every kind a list can name: the repetition kinds, then the areas (the fixed order of sorting and runs). */
export const ALL_CLUSTER_KINDS = Object.freeze([...CLUSTER_KINDS, ...CLUSTER_AREAS]);

/** @typedef {'immediate'|'window'|'sentenceStart'|'phrase'|'dialogTag'|'favorite'|'gesture'} ClusterKind */

/**
 * One place that may belong to a cluster. `v` is the index into the scene views of the run (the order of the views is a
 * function of the revision), `a` and `b` the first and last word of the place, `s` the sentence number of the first word.
 * Never an offset in the text: offsets are read from the index when a page is built.
 * A strategy may add plain fields of its own (gestures: `e`, the surrounding of the place).
 * @typedef {{v:number, a:number, b:number, s:number, e?:number}} Hit
 */

/**
 * What a strategy returns for one key after the decisions removed their hits.
 * @typedef {Object} EvaluatedCluster
 * @property {Hit[]} members   in manuscript order
 * @property {number} [density]  strategy specific, see the definition of the strategy
 * @property {number} [windowWords]
 * @property {object} [detail]  plain data the strategy adds to the row of the list (gestures: category, rate per scene, surrounding)
 */

/**
 * Key of a cluster (architecture 3.6): offset free, equal for equal kind, key and kind of scope in every session.
 * @param {ClusterKind} kind @param {string} key @param {string} scopeKind
 */
export const clusterKeyOf = (kind, key, scopeKind) => stableHash([kind, key, scopeKind]);

/** Target key of a decision about a word form, in every scene (`allowWord`, E13). The form is folded like the index. */
export const wordTargetKey = (form) => `word:${foldForm(form)}`;

/** Target key of a decision about a whole hint rule (`allowScene`, `allowProject` for hints). */
export const hintRuleKey = (ruleId) => `hint:${ruleId}`;

/** Compare function for hits in manuscript order. */
export const byPlace = (x, y) => x.v - y.v || x.a - y.a;
