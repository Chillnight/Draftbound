// Anchors by content (architecture 3.5): quote plus 32 characters of context on each side, like the comment anchors.
// No offsets are stored in anything durable. An anchor is resolved against the text of its scene when it is used; it is
// never moved ("no re-anchoring"). Decisions about equality are always made by comparing text (N5), never by a hash alone.

import { LIMITS } from './contracts.mjs';
import { shortHash } from './hash.mjs';

/** @typedef {import('./contracts.mjs').ContentAnchor} ContentAnchor */
/** @typedef {import('./contracts.mjs').OccurrenceRef} OccurrenceRef */

/** Start offsets of all (overlapping) occurrences of `needle` in `text`. */
function allIndexes(text, needle) {
  const found = [];
  let at = text.indexOf(needle);
  while (at >= 0) {
    found.push(at);
    at = text.indexOf(needle, at + 1);
  }
  return found;
}

/**
 * Anchor for the span [start, end) of a scene text. `ordinal` counts the earlier places of the scene that have the
 * same quote, prefix and suffix (0-based), so ten identical words remain distinguishable. A quote longer than 100
 * characters is cut; `end` of the returned span follows the cut quote.
 * @returns {ContentAnchor & {start:number, end:number}}
 */
export function captureAnchor(text, sceneId, start, end) {
  // Cuts never split a surrogate pair (H6): a cut that would fall between the halves moves by one unit.
  const cutEnd = whole(text, Math.min(end, start + LIMITS.anchorQuote), -1);
  const quote = text.slice(start, cutEnd);
  const from = whole(text, Math.max(0, start - LIMITS.anchorContext), 1);
  const prefix = text.slice(from, start);
  const suffix = text.slice(cutEnd, whole(text, cutEnd + LIMITS.anchorContext, -1));
  const needle = prefix + quote + suffix;
  const expected = start - prefix.length;
  let ordinal = 0;
  for (let at = text.indexOf(needle); at >= 0 && at < expected; at = text.indexOf(needle, at + 1)) ordinal++;
  return { sceneId, quote, prefix, suffix, ordinal, start, end: cutEnd };
}

/** Moves a cut position by one unit in `direction` if it lies between the two halves of a surrogate pair. */
function whole(text, index, direction) {
  if (index <= 0 || index >= text.length) return index;
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff ? index + direction : index;
}

/**
 * A fresh place in the displayed result: anchor plus the position at the time of computing.
 * @returns {OccurrenceRef}
 */
export function captureOccurrence(text, sceneId, contentHash, start, end, sentence) {
  return { ...captureAnchor(text, sceneId, start, end), contentHash, sentence };
}

/**
 * Resolves a durable anchor against the current scene text. Exactly one hit of prefix + quote + suffix is valid. Several
 * hits are told apart by `ordinal` (N4); an ordinal beyond the hits means the position is unclear and the anchor is
 * `stale`. `ambiguous` reports that more than one hit existed, so the caller can say that the place is a best reading.
 * @param {string|null|undefined} text null for a missing scene
 * @param {ContentAnchor} anchor
 * @returns {{state:'current'|'stale'|'missing', start?:number, end?:number, matches:number, ambiguous:boolean}}
 */
export function resolveAnchor(text, anchor) {
  if (typeof text !== 'string') return { state: 'missing', matches: 0, ambiguous: false };
  const hits = allIndexes(text, anchor.prefix + anchor.quote + anchor.suffix);
  if (hits.length === 0 || anchor.ordinal >= hits.length)
    return { state: 'stale', matches: hits.length, ambiguous: hits.length > 1 };
  const start = hits[anchor.ordinal] + anchor.prefix.length;
  return {
    state: 'current',
    start,
    end: start + anchor.quote.length,
    matches: hits.length,
    ambiguous: hits.length > 1,
  };
}

/**
 * State of a displayed place before a jump: the text at [start, end) and its context must still be the same.
 * `missing` (scene gone) is decided here for a null text; `unreachable` (scene not rendered in the editor) is decided by
 * the renderer. The content hash is not consulted: equal text is proven by comparing the text itself (N5).
 * @param {string|null|undefined} text
 * @param {OccurrenceRef} ref
 * @returns {'current'|'stale'|'missing'}
 */
export function verifyOccurrence(text, ref) {
  if (typeof text !== 'string') return 'missing';
  if (text.slice(ref.start, ref.end) !== ref.quote) return 'stale';
  if (text.slice(Math.max(0, ref.start - ref.prefix.length), ref.start) !== ref.prefix) return 'stale';
  if (text.slice(ref.end, ref.end + ref.suffix.length) !== ref.suffix) return 'stale';
  return 'current';
}

/**
 * Key of a review decision about a hint (addendum 1.2): the rule id plus a fingerprint of the normalised anchor (scene id,
 * quote, prefix, suffix, ordinal). The scene id is part of the key, so the same quote with the same context in two scenes
 * is two targets. Never an offset. The fingerprint is a key only; a decision is applied to an anchor that resolves in the text.
 * @param {string} ruleId
 * @param {ContentAnchor} anchor
 */
export function hintTargetKey(ruleId, anchor) {
  const n = (value) => value.normalize('NFC');
  return `hint:${ruleId}:${shortHash([anchor.sceneId, n(anchor.quote), n(anchor.prefix), n(anchor.suffix), anchor.ordinal], 24)}`;
}
