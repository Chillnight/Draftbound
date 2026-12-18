// What may teach the compass (package M2-S, EX-ST04, EX-ST06). A signal comes from an explicit gesture of the author in the
// panel, never from a difference of texts: the compass does not watch the editor. The sources that are NOT signals are named
// here, so a test and a reader can see the rule in one place; an event with such a source is refused, not filtered later.

/** The only two sources: a review decision on a place of one scene, and the adoption of one alternative (package M2-A). */
export const LEARNING_SOURCES = Object.freeze(['review-decision', 'alternative-adopted']);

/** Events that are never a signal: a change of the text or of the project that is not a decision of the author about a style question. */
export const NON_LEARNING_SOURCES = Object.freeze([
  'import',
  'restore',
  'format-change',
  'bulk-replace',
  'quote-edit',
  'speaker-change',
  'undo',
  'redo',
  'project-switch',
  'text-edit',
]);

/** Decisions on one scene or one place count; a decision for the whole project or one word form is already general. */
const SCENE_BOUND_ACTIONS = Object.freeze(['allowHere', 'allowScene']);

/** The key of a decision: a word form (`word:` target) or the label of the cluster ("kind|text"); hints and unlabelled ones have none. */
function keyOfDecision(decision) {
  if (typeof decision.targetKey === 'string' && decision.targetKey.startsWith('word:'))
    return decision.targetKey.slice(5);
  const label = decision.label;
  if (typeof label === 'string' && label !== '' && !label.startsWith('hint:')) return label.slice(0, 200);
  return null;
}

/**
 * The signal of a review decision, or null when the decision teaches nothing (ignore once, pin, a hint rule, a decision that is
 * not bound to a scene).
 * @param {{action?:string, targetKey?:string, label?:string, scope?:{kind?:string, sceneId?:string}}} decision
 * @returns {{kind:'tolerate', key:string, sceneId:string}|null}
 */
export function signalFromDecision(decision) {
  if (!SCENE_BOUND_ACTIONS.includes(decision?.action)) return null;
  const sceneId = decision.scope?.sceneId;
  const key = keyOfDecision(decision);
  if (typeof sceneId !== 'string' || sceneId === '' || key === null) return null;
  return { kind: 'tolerate', key, sceneId };
}

/**
 * The signal of one adopted alternative: one place, one replacement.
 * @param {{sceneId?:string, word?:string, replacement?:string}} event
 * @returns {{kind:'replace', key:string, to:string, sceneId:string}|null}
 */
export function signalFromAdoption(event) {
  const { sceneId, word, replacement } = event ?? {};
  if (![sceneId, word, replacement].every((value) => typeof value === 'string' && value !== '')) return null;
  const key = word.toLowerCase().slice(0, 200);
  const to = replacement.toLowerCase().slice(0, 100);
  return key === to ? null : { kind: 'replace', key, to, sceneId };
}

/**
 * The single gate: an event `{source, ...}` becomes a signal only when its source is a learning source.
 * @param {{source?:string}} event
 */
export function learnFrom(event) {
  if (!LEARNING_SOURCES.includes(event?.source)) return null;
  return event.source === 'review-decision' ? signalFromDecision(event.decision) : signalFromAdoption(event);
}
