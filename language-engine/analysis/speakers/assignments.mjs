// Assignments of a speaker to a place of the text (package M3-0a, guide §4.2): the key of an anchor and the question whether an
// assignment still applies. An assignment is anchored by content (`captureAnchor`) and is never moved: when the text changed so that
// the anchor no longer finds exactly its place, the assignment does not apply any more and says so, it never points at another place
// (EX-R06: a deleted anchor must not point at a wrong person unnoticed).

import { resolveAnchor } from '../anchors.mjs';

/** The five keys of a stored anchor (no offsets: `captureAnchor` also returns `start` and `end`, which are never stored). */
export const ANCHOR_KEYS = Object.freeze(['sceneId', 'quote', 'prefix', 'suffix', 'ordinal']);

/** The anchor as it is stored: exactly its five keys. */
export const storedAnchor = (anchor) => Object.fromEntries(ANCHOR_KEYS.map((key) => [key, anchor?.[key]]));

/** A key that is the same for the same place, whatever the order of the keys (a JSON array: no separator can merge two anchors). */
export const anchorKeyOf = (anchor) => JSON.stringify(ANCHOR_KEYS.map((key) => anchor[key]));

/**
 * Whether an assignment applies to the current text of its scene. `text` is `null` for a scene that is gone.
 * Only a place that is found exactly (`current`) applies, and only when quote and surroundings occur as often as when the assignment
 * was made (`twins`): an anchor tells equal places apart by their number only, so when a place was deleted or one was added it is
 * not clear which one was meant, and the assignment is `stale` instead of moving to another place. `stale` and `missing` are shown
 * as "text changed, check the assignment".
 * @param {string|null|undefined} text the text of the scene of the anchor
 * @param {{anchor:import('../contracts.mjs').ContentAnchor, twins:number}} assignment
 * @returns {{state:'current'|'stale'|'missing', applies:boolean, start?:number, end?:number, ambiguous:boolean}}
 */
export function resolveAssignment(text, assignment) {
  const resolved = resolveAnchor(text, assignment.anchor);
  const state = resolved.state === 'current' && resolved.matches !== assignment.twins ? 'stale' : resolved.state;
  return {
    state,
    applies: state === 'current',
    ...(state === 'current' ? { start: resolved.start, end: resolved.end } : {}),
    ambiguous: resolved.ambiguous,
  };
}

/**
 * How often quote and surroundings of an anchor occur in the scene text now (0 when the place is not found): the `twins` of a new
 * assignment. `null` when the anchor does not find its place in the text.
 * @param {string|null|undefined} text
 * @param {import('../contracts.mjs').ContentAnchor} anchor
 * @returns {number|null}
 */
export function twinsOf(text, anchor) {
  const resolved = resolveAnchor(text, anchor);
  return resolved.state === 'current' ? resolved.matches : null;
}
