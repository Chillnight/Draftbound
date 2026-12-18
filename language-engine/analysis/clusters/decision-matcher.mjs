// Central application of review decisions (decision for M1b-A): the service applies ignore, allow and pin decisions
// through the `targetKey` of a decision, for repetition clusters and for the hints of part A alike. The detectors and the
// cluster strategies never evaluate a decision themselves.
//
// What a decision does
//   ignoreOnce             scope occurrence  hides the place whose quote and context the anchor names, as long as the scene
//                                            has the content it had when the decision was made (`scope.contentHash`); when the
//                                            text of the scene changes the place shows again (state `revised`)
//   allowHere              scope occurrence  hides the place whose quote and context the anchor names, for good
//   allowScene             scope scene       hides every place of the target in that scene
//   allowProject           scope project     hides the target everywhere (a Leitmotiv carries a reason)
//   allowWord              scope word        hides every cluster or hint whose key is the word form, in every scene (E13)
//   pin                    scope project|word keeps the target and marks it as pinned
// A hidden place is removed before the strategy counts, so the remaining places are judged on their own: three of five
// places hidden leave a cluster that may no longer reach its threshold.
//
// Anchors are resolved against the text of their scene (quote plus context, exactly one hit or the ordinal): an anchor
// that no longer resolves is `stale` and has no effect; it never moves (architecture 3.5, N4, N6).

import { resolveAnchor, hintTargetKey } from '../anchors.mjs';
import { CLUSTER_AREAS, clusterKeyOf, hintRuleKey, wordTargetKey } from './cluster-kinds.mjs';

const HIDING = new Set(['ignoreOnce', 'allowHere', 'allowScene', 'allowProject', 'allowWord']);

/** @typedef {import('../contracts.mjs').ReviewDecision} ReviewDecision */
/** @typedef {'applied'|'stale'|'revised'|'out-of-scope'|'unmatched'|'active'|'pinned'} DecisionState */

const positionKey = (sceneId, start) => `${sceneId}@${start}`;

/** The decisions that apply to one cluster key (or hint). */
class DecisionTarget {
  /** @type {ReviewDecision|null} */ whole = null;
  /** @type {Map<string, ReviewDecision>} */ scenes = new Map();
  /** @type {Map<string, ReviewDecision>} */ positions = new Map();
  /** @type {ReviewDecision|null} */ pin = null;
  /** Number of places this target hid. */
  hidden = 0;
  #used;

  constructor(used) {
    this.#used = used;
  }

  /** The decision that hides a place, or null. */
  decisionFor(view, hit) {
    if (this.whole) return this.#use(this.whole);
    const byScene = this.scenes.get(view.sceneId);
    if (byScene) return this.#use(byScene);
    const here = this.positions.get(positionKey(view.sceneId, view.index.start[hit.a]));
    return here ? this.#use(here) : null;
  }

  /** The target hides every place (project or word decision): counts them and marks the decision as used. */
  hideAll(count) {
    this.hidden += count;
    if (this.whole) this.#used.add(this.whole.decisionId);
    return this.whole;
  }

  #use(decision) {
    this.#used.add(decision.decisionId);
    this.hidden++;
    return decision;
  }
}

export class DecisionMatcher {
  #byTarget = new Map();
  #used = new Set();
  #resolved = new Map();
  #states = new Map();
  #scopeKinds;

  /**
   * @param {ReviewDecision[]} decisions
   * @param {{scopeKind?:string}} [options]  the kind of scope of the run; project-wide keys match in every scope
   */
  constructor(decisions, { scopeKind = 'project' } = {}) {
    this.#scopeKinds = scopeKind === 'project' ? ['project'] : [scopeKind, 'project'];
    for (const decision of decisions) {
      const list = this.#byTarget.get(decision.targetKey);
      if (list) list.push(decision);
      else this.#byTarget.set(decision.targetKey, [decision]);
    }
  }

  get isEmpty() {
    return this.#byTarget.size === 0;
  }

  /** Resolves the anchors of occurrence decisions against the scenes of the run. */
  prepare(views) {
    if (this.isEmpty) return;
    const byScene = new Map(views.map((view) => [view.sceneId, view]));
    for (const list of this.#byTarget.values()) {
      for (const decision of list) {
        if (decision.scope.kind !== 'occurrence') continue;
        const view = byScene.get(decision.scope.sceneId);
        if (!view) {
          this.#states.set(decision.decisionId, 'out-of-scope');
          continue;
        }
        if (decision.scope.contentHash !== undefined && decision.scope.contentHash !== view.contentHash) {
          this.#states.set(decision.decisionId, 'revised');
          continue;
        }
        const found = resolveAnchor(view.text, decision.scope.anchor);
        if (found.state !== 'current') {
          this.#states.set(decision.decisionId, 'stale');
          continue;
        }
        this.#resolved.set(decision.decisionId, positionKey(view.sceneId, found.start));
      }
    }
  }

  /**
   * Decisions for a cluster key. Null when none refers to it (the common case: no work per place).
   * @returns {DecisionTarget|null}
   */
  targetFor(kind, key) {
    if (this.isEmpty) return null;
    const targets = this.#scopeKinds.map((scopeKind) => clusterKeyOf(kind, key, scopeKind));
    // The key of a repetition is a word form, so a decision about the word applies. The key of an area is a key of its lexicon (the
    // gesture "nicken" is no word form): its exceptions go through its own cluster key only, so an exception of the word "nicken" in the
    // repetitions never hides the gesture, and the other way round.
    if (!CLUSTER_AREAS.includes(kind)) targets.push(wordTargetKey(key));
    return this.#collect(targets, (decision) => this.#resolved.get(decision.decisionId));
  }

  #collect(targetKeys, positionOf) {
    let target = null;
    for (const targetKey of targetKeys) {
      for (const decision of this.#byTarget.get(targetKey) ?? []) {
        target ??= new DecisionTarget(this.#used);
        const { kind, sceneId } = decision.scope;
        if (decision.action === 'pin') target.pin ??= decision;
        else if (kind === 'project' || kind === 'word') target.whole ??= decision;
        else if (kind === 'scene') target.scenes.set(sceneId, decision);
        else if (kind === 'occurrence') {
          const position = positionOf(decision);
          if (position) target.positions.set(position, decision);
        }
      }
    }
    return target;
  }

  /** How each decision worked in the run (for the list of decisions of the author). */
  states() {
    const result = new Map(this.#states);
    for (const list of this.#byTarget.values()) {
      for (const decision of list) {
        if (result.has(decision.decisionId)) continue;
        if (decision.action === 'pin') result.set(decision.decisionId, 'pinned');
        else if (this.#used.has(decision.decisionId)) result.set(decision.decisionId, 'applied');
        else result.set(decision.decisionId, decision.scope.kind === 'occurrence' ? 'unmatched' : 'active');
      }
    }
    return result;
  }
}

/**
 * Applies the decisions to the hints of part A (central; the detectors do not look at decisions).
 *  - occurrence decisions match the hint's own key `hintTargetKey(ruleId, primarySpan)` (anchor, never an offset);
 *  - `allowScene` and `allowProject` match the rule key `hintRuleKey(ruleId)`, `allowScene` only in its scene;
 *  - `allowWord` matches a hint whose evidence names the word form.
 * @template {{ruleId:string, primarySpan:object, evidence?:{forms?:string[]}}} F
 * @param {F[]} findings
 * @param {ReviewDecision[]} decisions
 * @param {{contentHashes?:Map<string,string>|Record<string,string>, sceneTexts?:Map<string,string>|Record<string,string>}} [context]
 * @returns {{visible:F[], hidden:{finding:F, decision:ReviewDecision}[]}}
 */
export function applyDecisionsToFindings(findings, decisions, context = {}) {
  // "Ignore once" with a content binding needs the content of the scene, which hints do not carry: it is not offered for hints.
  const hashOf = (sceneId) =>
    context.contentHashes instanceof Map ? context.contentHashes.get(sceneId) : context.contentHashes?.[sceneId];
  const textOf = (sceneId) =>
    context.sceneTexts instanceof Map ? context.sceneTexts.get(sceneId) : context.sceneTexts?.[sceneId];
  const hiding = decisions.filter((decision) => {
    if (!HIDING.has(decision.action) || (decision.action === 'ignoreOnce' && decision.scope.contentHash)) return false;
    if (decision.action === 'allowHere' && decision.targetKey.startsWith('hint:')) {
      if (decision.scope.contentHash !== undefined) {
        if (hashOf(decision.scope.sceneId) !== decision.scope.contentHash) return false;
      } else {
        const text = textOf(decision.scope.sceneId);
        if (typeof text === 'string' && resolveAnchor(text, decision.scope.anchor).ambiguous) return false;
      }
    }
    return true;
  });
  if (hiding.length === 0) return { visible: [...findings], hidden: [] };
  const byTarget = new Map();
  for (const decision of hiding) {
    const list = byTarget.get(decision.targetKey);
    if (list) list.push(decision);
    else byTarget.set(decision.targetKey, [decision]);
  }
  const visible = [];
  const hidden = [];
  for (const finding of findings) {
    const { ruleId, primarySpan } = finding;
    const candidates = [
      [
        hintTargetKey(ruleId, primarySpan),
        ({ scope }) => {
          const saved = scope.anchor;
          return scope.kind === 'occurrence' && scope.sceneId === primarySpan.sceneId &&
            saved?.sceneId === primarySpan.sceneId && saved.quote === primarySpan.quote &&
            saved.prefix === primarySpan.prefix && saved.suffix === primarySpan.suffix && saved.ordinal === primarySpan.ordinal;
        },
      ],
      [
        hintRuleKey(ruleId),
        (decision) =>
          decision.scope.kind === 'project' ||
          (decision.scope.kind === 'scene' && decision.scope.sceneId === primarySpan.sceneId),
      ],
      ...(finding.evidence?.forms ?? []).map((form) => [
        wordTargetKey(form),
        (decision) => decision.scope.kind === 'word',
      ]),
    ];
    let match = null;
    for (const [key, applies] of candidates) {
      match = (byTarget.get(key) ?? []).find(applies);
      if (match) break;
    }
    if (match) hidden.push({ finding, decision: match });
    else visible.push(finding);
  }
  return { visible, hidden };
}
