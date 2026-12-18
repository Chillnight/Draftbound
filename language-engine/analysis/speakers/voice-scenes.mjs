// The scenes of a voices request as the worker works on them (package M3-5): the views of the session for the scenes of the message, the
// check that every scene is the text the spans were computed from, and per scene the spans with their word ranges. A scene whose hash is
// not the one of the index now makes the whole request "stale": nothing is computed on spans of another text (guide, approval M3-5).
// Pure functions over the session views, no state, no clock.

import { firstWordAtOrAfter } from './span-words.mjs';

/**
 * @typedef {Object} VoiceSpan
 * @property {number} start @property {number} end UTF-16 offsets in the scene text, end exclusive
 * @property {number} slot the index in the figures of the request, -1: another figure
 * @property {'sure'|'author'} stage
 * @property {number} first the number of the first word whose start lies in the span
 * @property {number} stop the number after the last such word (the words of the span are first..stop-1)
 */
/** @typedef {{view:object, spans:VoiceSpan[]}} VoiceEntry */

/**
 * The entries of the scenes of the message, in manuscript order, or the reason why there are none.
 * @param {{resolve:(scope:object, filters:object)=>{rows:object[], views:object[], pending:number, limited:number, corrupt:number}}} session
 * @param {{sceneId:string, contentHash:string, spans:[number, number, number, string][]}[]} scenes
 * @returns {{status:'current', entries:VoiceEntry[]}|{status:'stale'|'updating'|'unavailable', reason:string, scenes:number}}
 */
export function resolveVoiceScenes(session, scenes) {
  const wanted = new Map(scenes.map((scene) => [scene.sceneId, scene]));
  const { rows, views, pending, limited, corrupt } = session.resolve({ kind: 'scene', ids: [...wanted.keys()] }, {});
  const gone = wanted.size - rows.length;
  const changed = views.filter((view) => view.contentHash !== wanted.get(view.sceneId).contentHash).length;
  if (gone + changed > 0) return { status: 'stale', reason: 'scene-changed', scenes: gone + changed };
  if (pending > 0) return { status: 'updating', reason: 'indexing', scenes: pending };
  if (limited + corrupt > 0) return { status: 'unavailable', reason: 'budget-limited', scenes: limited + corrupt };
  const entries = views.map((view) => ({
    view,
    spans: wanted.get(view.sceneId).spans.map(([start, end, slot, stage]) => ({
      start,
      end,
      slot,
      stage,
      first: firstWordAtOrAfter(view.index, start),
      stop: firstWordAtOrAfter(view.index, end),
    })),
  }));
  return { status: 'current', entries };
}

/**
 * What a figure brings: the words of its spans (a word belongs to a span when its start lies in it, the rule of the distribution), the
 * contributions, the scenes with at least one contribution, and the words of the contributions the author assigned.
 * @param {VoiceEntry[]} entries @param {number} slot
 * @returns {{words:number, contributions:number, scenes:number, authorWords:number}}
 */
export function sampleOf(entries, slot) {
  const sample = { words: 0, contributions: 0, scenes: 0, authorWords: 0 };
  for (const { spans } of entries) {
    let here = 0;
    for (const span of spans) {
      if (span.slot !== slot) continue;
      const words = span.stop - span.first;
      here += 1;
      sample.words += words;
      if (span.stage === 'author') sample.authorWords += words;
    }
    sample.contributions += here;
    if (here > 0) sample.scenes += 1;
  }
  return sample;
}

/** The words of all spans that are not of the figure: the reference group of "more often than the other figures". */
export function wordsOutside(entries, slot) {
  let words = 0;
  for (const { spans } of entries) for (const span of spans) if (span.slot !== slot) words += span.stop - span.first;
  return words;
}

/**
 * The ranges of one figure in the form the speaker filter of the metrics takes (`speaker-filter.mjs`): `[sceneId, start, end, stage]`.
 * @param {VoiceEntry[]} entries @param {number} slot
 */
export function rangesOfSlot(entries, slot) {
  const ranges = [];
  for (const { view, spans } of entries)
    for (const span of spans) if (span.slot === slot) ranges.push([view.sceneId, span.start, span.end, span.stage]);
  return ranges;
}
