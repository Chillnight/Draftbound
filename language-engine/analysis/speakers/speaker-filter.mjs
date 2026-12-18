// The filter "Sprecher" of the word list and of the occurrences of word forms (package M3-4, guide §4.5, EX-S03): only the words whose START
// lies in a span of one figure count, and only spans of the stage "sure" or "author" (assigned by the author). The host sends the ranges of
// one figure with the request, the worker keeps nothing. A range is `[sceneId, start, end, stage]` with stage 'sure' or 'author'; a heuristic
// stage of package M3-2 never reaches the filter: every stage other than 'sure' or 'author' is refused at the boundary.
//
// The ranges are sorted and fingerprinted (`stableHash`, 128 bits): the digest is the part of the cache key that stands for the ranges
// (`speakerFilterKey`), so a request with 20,000 ranges keeps a short key. The limit of ranges is checked here, at the boundary.
//
// This module imports only the analysis hash, the word search and the list of stages; `contracts.mjs` imports it, so it must never import `contracts.mjs`
// (the failure is passed in by the caller). Pure functions, no state.

import { stableHash } from '../hash.mjs';
import { PROFILE_STAGE_NAMES } from './profile-stages.mjs';
import { firstWordAtOrAfter } from './span-words.mjs';

/** Ranges of one filter at most (the request is refused above it, at the boundary). */
export const SPEAKER_RANGE_LIMIT = 20_000;
/** The stages of a range that the filter accepts: sure (the dialogue tag or the sender) and author (assigned by the author). */
export const SPEAKER_STAGES = PROFILE_STAGE_NAMES;

const WORLD_ID = /^[\w-]{1,100}$/u;
const SCENE_ID = /^[^\u0000-\u001f]{1,200}$/u;
/** Offsets are read as Int32 in the token index; a larger offset cannot be a position of a scene. */
const MAX_OFFSET = 0x7fffffff;

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Sorting order of the ranges: scene id, start, end, stage (code unit order, never a locale). */
function compareRanges(a, b) {
  return compareText(a[0], b[0]) || a[1] - b[1] || a[2] - b[2] || compareText(a[3], b[3]);
}

/**
 * Checks the filter `speaker` of a request and returns its normalised form.
 * @param {unknown} value `{worldId, ranges}`
 * @param {string} path the field path of the message (for the error)
 * @param {(field:string)=>never} fail throws the error of the caller's family, with the field path
 * @returns {{worldId:string, ranges:[string, number, number, string][], digest:string}} the ranges sorted; the digest of the sorted ranges
 */
export function normalizeSpeakerFilter(value, path, fail) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path);
  for (const key of Object.keys(value)) if (key !== 'worldId' && key !== 'ranges') fail(`${path}.${key}`);
  if (typeof value.worldId !== 'string' || !WORLD_ID.test(value.worldId)) fail(`${path}.worldId`);
  if (!Array.isArray(value.ranges) || value.ranges.length > SPEAKER_RANGE_LIMIT) fail(`${path}.ranges`);
  const ranges = value.ranges.map((range, k) => {
    if (!Array.isArray(range) || range.length !== 4) fail(`${path}.ranges.${k}`);
    const [sceneId, start, end, stage] = range;
    if (typeof sceneId !== 'string' || !SCENE_ID.test(sceneId)) fail(`${path}.ranges.${k}`);
    if (!Number.isSafeInteger(start) || start < 0 || start > MAX_OFFSET) fail(`${path}.ranges.${k}`);
    if (!Number.isSafeInteger(end) || end <= start || end > MAX_OFFSET) fail(`${path}.ranges.${k}`);
    if (!SPEAKER_STAGES.includes(stage)) fail(`${path}.ranges.${k}`);
    return [sceneId, start, end, stage];
  });
  ranges.sort(compareRanges);
  return { worldId: value.worldId, ranges, digest: stableHash(ranges) };
}

/**
 * The mask of one figure: for a scene view, a `Uint8Array` with one entry per word of the scene, 1 where the word's start lies in a range
 * of the figure in that scene. Built once per token index (the masks of one request are kept as long as the views are).
 * @param {{ranges: [string, number, number, string][]}} speaker the normalised filter
 * @returns {(view:{sceneId:string, index:{count:number, start:ArrayLike<number>}}) => Uint8Array}
 */
export function speakerMaskOf(speaker) {
  const rangesByScene = new Map();
  for (const [sceneId, start, end] of speaker.ranges) {
    let bounds = rangesByScene.get(sceneId);
    if (bounds === undefined) rangesByScene.set(sceneId, (bounds = []));
    bounds.push(start, end);
  }
  const masks = new WeakMap();
  return (view) => {
    const cached = masks.get(view.index);
    if (cached !== undefined) return cached;
    const { index } = view;
    const mask = new Uint8Array(index.count);
    const bounds = rangesByScene.get(view.sceneId);
    if (bounds !== undefined) {
      for (let k = 0; k < bounds.length; k += 2) {
        const end = bounds[k + 1];
        for (let i = firstWordAtOrAfter(index, bounds[k]); i < index.count && index.start[i] < end; i++) mask[i] = 1;
      }
    }
    masks.set(index, mask);
    return mask;
  };
}

/**
 * The part of a filter set that goes into a cache key: the figure and the digest of its ranges, never the ranges themselves.
 * @param {object} filters normalised filters
 * @returns {object} the filters, with `speaker` reduced to `{worldId, digest}` (or absent)
 */
export function speakerFilterKey(filters) {
  if (filters.speaker === undefined) return filters;
  return { ...filters, speaker: { worldId: filters.speaker.worldId, digest: filters.speaker.digest } };
}
