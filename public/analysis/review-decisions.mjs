// The panel's share of the review decisions (architecture 3.6, package M1b-B). It creates, lists and revokes decisions
// through the model ReviewDecisionStore, which keeps them in the project field `authorAnalysis.decisions` and checks each
// entry. The worker only learns of a change through `analysis:configure`, so every stored change is followed by the
// `onChanged` call of the caller. Nothing here draws; the view models decide what a decision means on the screen.

import { hintRuleKey, wordTargetKey } from '../../language-engine/analysis/clusters/cluster-kinds.mjs';
import { ReviewDecisionStore, decisionIdOf } from '../../language-engine/analysis/clusters/review-decision-store.mjs';
import { hintTargetKey, resolveAnchor } from '../../language-engine/analysis/anchors.mjs';
import { stableHash } from '../../language-engine/analysis/hash.mjs';

/**
 * The anchor of a place: what a decision needs to find the same place again (review N4). Never an offset.
 * @param {{sceneId:string, quote:string, prefix:string, suffix:string, ordinal:number}} place
 */
export const anchorOf = (place) => ({
  sceneId: place.sceneId,
  quote: place.quote,
  prefix: place.prefix,
  suffix: place.suffix,
  ordinal: place.ordinal,
});

const labelOf = (label) => (typeof label === 'string' && label !== '' ? { label: label.slice(0, 200) } : {});
const reasonOf = (reason) => (typeof reason === 'string' && reason.trim() !== '' ? { reason: reason.trim() } : {});

export const INTENTIONAL_PERSON_SWITCH = 'hint:intentional-person-switch';

/**
 * Binds pre-existing hint decisions to the current scene before the new analysis starts. Older builds did not store a text
 * hash for "allow here"; when their ordinal anchor is ambiguous now, remember this starting text so a later deletion cannot
 * transfer the decision to an identical occurrence. Unique legacy anchors retain their old, movement-tolerant behavior.
 * @param {Array<object>} decisions
 * @param {(sceneId:string)=>string|null|undefined} textOf
 * @returns {{decisions:Array<object>, changed:boolean}}
 */
export function bindAmbiguousHintDecisions(decisions, textOf, { sceneIds } = {}) {
  let changed = false;
  const allowedScenes = sceneIds ? new Set(sceneIds) : null;
  const textByScene = new Map();
  const alreadyBoundIds = new Set(decisions
    .filter((decision) => decision.action === 'allowHere' && decision.scope?.kind === 'occurrence'
      && decision.scope.contentHash !== undefined && decision.targetKey.startsWith('hint:'))
    .map((decision) => decisionIdOf(decision)));
  const emittedIds = new Set();
  const readText = (sceneId) => {
    if (!textByScene.has(sceneId)) textByScene.set(sceneId, textOf(sceneId));
    return textByScene.get(sceneId);
  };
  const bound = [];
  for (const decision of decisions) {
    if (
      decision.action !== 'allowHere' ||
      decision.scope?.kind !== 'occurrence' ||
      decision.scope.contentHash !== undefined ||
      !decision.targetKey.startsWith('hint:') ||
      (allowedScenes && !allowedScenes.has(decision.scope.sceneId))
    ) {
      bound.push(decision);
      emittedIds.add(decision.decisionId);
      continue;
    }
    const text = readText(decision.scope.sceneId);
    if (typeof text !== 'string' || !resolveAnchor(text, decision.scope.anchor).ambiguous) {
      bound.push(decision);
      emittedIds.add(decision.decisionId);
      continue;
    }
    changed = true;
    const scope = { ...decision.scope, contentHash: stableHash(text) };
    const input = { action: decision.action, targetKey: decision.targetKey, scope };
    const boundDecisionId = decisionIdOf(input);
    // A previous run may already have persisted this exact binding. Keep its stored
    // metadata and avoid emitting the same deterministic identity twice.
    if (alreadyBoundIds.has(boundDecisionId) || emittedIds.has(boundDecisionId)) continue;
    bound.push({ ...decision, ...input, decisionId: boundDecisionId });
    emittedIds.add(boundDecisionId);
  }
  return { decisions: bound, changed };
}

/** Binds ambiguous local hint decisions to the project's current scene text. */
export function bindAmbiguousHintDecisionsInProject(field, project, sceneIds) {
  const decisions = field?.decisions;
  const allowedScenes = sceneIds ? new Set(sceneIds) : null;
  if (!Array.isArray(decisions) || !decisions.some((decision) => decision?.action === 'allowHere'
    && decision.scope?.kind === 'occurrence' && decision.scope.contentHash === undefined
    && typeof decision.targetKey === 'string' && decision.targetKey.startsWith('hint:')
    && (!allowedScenes || allowedScenes.has(decision.scope.sceneId)))) {
    return { decisions: Array.isArray(decisions) ? decisions : [], changed: false };
  }
  const candidateSceneIds = new Set(decisions.filter((decision) => decision?.action === 'allowHere'
    && decision.scope?.kind === 'occurrence' && decision.scope.contentHash === undefined
    && typeof decision.targetKey === 'string' && decision.targetKey.startsWith('hint:')
    && (!allowedScenes || allowedScenes.has(decision.scope.sceneId))).map((decision) => decision.scope.sceneId));
  const scenes = new Map();
  for (const chapter of project?.chapters ?? []) {
    for (const scene of chapter.scenes ?? []) if (candidateSceneIds.has(scene.id)) scenes.set(scene.id, scene);
  }
  const textOfScene = (scene) => Array.isArray(scene?.blocks)
    ? scene.blocks.map((block) => (block.runs ?? []).map((run) => run.text ?? '').join('')).join('\n\n')
    : null;
  const textCache = new Map();
  return bindAmbiguousHintDecisions(decisions, (sceneId) => {
    if (!textCache.has(sceneId)) textCache.set(sceneId, textOfScene(scenes.get(sceneId)));
    return textCache.get(sceneId);
  }, { sceneIds: candidateSceneIds });
}

export class ReviewDecisions {
  #store;
  #onChanged;
  #added = new Set();

  /**
   * @param {object} options
   * @param {() => Array<object>} options.readDecisions the decisions of the project field
   * @param {(decisions: Array<object>) => void} options.writeDecisions stores the whole list in the project field
   * @param {() => unknown} [options.onChanged] called after each stored change, e.g. to configure the worker
   * @param {() => string} [options.now] clock for `createdAt` (tests inject one)
   * @param {(error: unknown) => void} [options.onError]
   */
  constructor({ readDecisions, writeDecisions, onChanged = () => {}, now, onError }) {
    this.#onChanged = onChanged;
    this.#store = new ReviewDecisionStore({
      adapter: { load: () => readDecisions(), save: (list) => writeDecisions(list) },
      ...(now ? { now } : {}),
      ...(onError ? { onError } : {}),
    });
    this.#store.load().catch((error) => onError?.(error));
  }

  /** The decisions in creation order (copies). */
  list() {
    return this.#store.list();
  }

  /** Keeps an externally migrated project decision list from being overwritten by this session's older copy. */
  async synchronize(decisions) {
    const current = this.#store.replace(decisions);
    await this.#onChanged();
    return current;
  }

  /** Adds a decision, stores it at once and tells the caller. Throws DecisionInputError for invalid input. */
  async add(input) {
    const decision = this.#store.add(input);
    await this.#commit();
    for (const listener of this.#added) listener(decision);
    return decision;
  }

  /** Tells a listener about every decision the author adds (the style compass learns from them); returns the way to stop. */
  onAdded(listener) {
    this.#added.add(listener);
    return () => this.#added.delete(listener);
  }

  /** Revokes a decision: the places it covered show again. */
  async revoke(decisionId) {
    const removed = this.#store.remove(decisionId);
    if (removed) await this.#commit();
    return removed;
  }

  // --- cluster decisions: targetKey is the cluster key of the list the place was shown in ---------------------------

  /** "Ignore once" is bound to the content of the scene the place stands in (its hash); "allow here" is not. */
  exceptPlace(action, clusterKey, place, label) {
    const bound = action === 'ignoreOnce' ? { contentHash: place.contentHash } : {};
    return this.add({
      action,
      targetKey: clusterKey,
      scope: { kind: 'occurrence', sceneId: place.sceneId, anchor: anchorOf(place), ...bound },
      ...labelOf(label),
    });
  }

  exceptScene(clusterKey, sceneId, label) {
    return this.add({
      action: 'allowScene',
      targetKey: clusterKey,
      scope: { kind: 'scene', sceneId },
      ...labelOf(label),
    });
  }

  /** The project-wide key of a cluster applies in every scope (the scope kind is part of the key). */
  exceptProject(projectClusterKey, reason, label) {
    return this.add({
      action: 'allowProject',
      targetKey: projectClusterKey,
      scope: { kind: 'project' },
      ...reasonOf(reason),
      ...labelOf(label),
    });
  }

  exceptWord(form, reason) {
    return this.add({
      action: 'allowWord',
      targetKey: wordTargetKey(form),
      scope: { kind: 'word' },
      ...reasonOf(reason),
    });
  }

  // --- hint decisions (targets are the hint place key or the rule key) -----------------------------------------------

  exceptHintPlace(action, ruleId, anchor, label, text) {
    const bound = action === 'allowHere' && typeof text === 'string' && resolveAnchor(text, anchor).ambiguous
      ? { contentHash: stableHash(text) }
      : {};
    return this.add({
      action,
      targetKey: hintTargetKey(ruleId, anchor),
      scope: { kind: 'occurrence', sceneId: anchor.sceneId, anchor, ...bound },
      ...labelOf(label),
    });
  }

  exceptHintScene(ruleId, sceneId, label) {
    return this.add({ action: 'allowScene', targetKey: hintRuleKey(ruleId), scope: { kind: 'scene', sceneId }, ...labelOf(label) });
  }

  exceptHintProject(ruleId, reason) {
    return this.add({
      action: 'allowProject',
      targetKey: hintRuleKey(ruleId),
      scope: { kind: 'project' },
      ...reasonOf(reason),
    });
  }

  /**
   * State of a stored decision against the current text: `applied`, `stale` (its anchor no longer resolves; nothing moves)
   * or `missing` (its scene is gone). A content-bound occurrence decision is `needsReview` when its scene changed; it is kept
   * but does not hide a place. Decisions about a whole cluster, rule or word are `applied`.
   * @param {{scope:{kind:string, sceneId?:string, anchor?:object}}} decision
   * @param {(sceneId:string) => string|null|undefined} textOf the current text of a scene
   * @returns {'applied'|'stale'|'revised'|'needsReview'|'missing'}
   */
  stateOf(decision, textOf) {
    if (decision.label === INTENTIONAL_PERSON_SWITCH && decision.scope.kind === 'scene') {
      return typeof textOf(decision.scope.sceneId) === 'string' ? 'applied' : 'missing';
    }
    if (decision.scope.kind !== 'occurrence') return 'applied';
    const text = textOf(decision.scope.sceneId);
    if (typeof text !== 'string') return 'missing';
    if (decision.scope.contentHash !== undefined && stableHash(text) !== decision.scope.contentHash)
      return decision.action === 'allowHere' ? 'needsReview' : 'revised';
    const result = resolveAnchor(text, decision.scope.anchor);
    if (
      decision.action === 'allowHere' &&
      decision.targetKey.startsWith('hint:') &&
      decision.scope.contentHash === undefined &&
      result.ambiguous
    )
      return 'needsReview';
    if (result.state === 'current') return 'applied';
    return result.state === 'missing' ? 'missing' : 'stale';
  }

  /** Flushes a pending save and releases the store. */
  dispose() {
    return this.#store.dispose();
  }

  async #commit() {
    await this.#store.flush();
    await this.#onChanged();
  }
}
