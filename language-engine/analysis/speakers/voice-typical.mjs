// The typical words of a figure (package M3-5, guide §4.5): the forms its speech says more often, per 1,000 words, than the speech of the
// other figures. It describes and never grades: the row says how often and how much more often, not that a word suits or does not suit the
// figure. Function words and words of the project (names) are no candidates (the exclusion of the word lists, `passes` of the scan).
//
// A row needs at least TYPICAL_MIN_COUNT occurrences in the speech of the figure, in at least TYPICAL_MIN_SCENES scenes, and
//   ratio = (count / words of the figure) / ((count in the rest + 0.5) / words of the rest)  >=  TYPICAL_MIN_RATIO.
// Rows are ordered by the ratio (descending), then the count (descending), then the form (UTF-16 code unit order): the same input gives
// the same rows. Only division and addition are used, so every machine computes the same numbers. The rest of the speech needs
// VOICE_REFERENCE_MINIMUM_WORDS words; with less no list is made and the numbers say why.
// Pure functions, no state.

import { compareCodeUnits, round3 } from '../aggregate.mjs';
import { VOICE_LIMITS, VOICE_REFERENCE_MINIMUM_WORDS } from './voice-minimum.mjs';

export const TYPICAL_MIN_COUNT = 5;
export const TYPICAL_MIN_SCENES = 2;
export const TYPICAL_MIN_RATIO = 2;

/**
 * @param {{counts:Uint32Array, scenes:Uint32Array}} own the counts of the figure
 * @param {Uint32Array} all the counts of the speech of all figures
 * @param {{figureWords:number, restWords:number, form:(id:number)=>string}} words
 * @returns {{status:'current', referenceWords:number, rows:object[], candidates:number}
 *   |{status:'reference-too-small', referenceWords:number, minimum:number}}
 */
export function typicalWordsOf(own, all, { figureWords, restWords, form }) {
  if (restWords < VOICE_REFERENCE_MINIMUM_WORDS)
    return { status: 'reference-too-small', referenceWords: restWords, minimum: VOICE_REFERENCE_MINIMUM_WORDS };
  const found = [];
  for (let id = 1; id < own.counts.length; id++) {
    const count = own.counts[id];
    if (count < TYPICAL_MIN_COUNT || own.scenes[id] < TYPICAL_MIN_SCENES) continue;
    const rest = all[id] - count;
    const ratio = count / figureWords / ((rest + 0.5) / restWords);
    if (ratio >= TYPICAL_MIN_RATIO) found.push({ id, count, rest, ratio, key: form(id) });
  }
  found.sort((a, b) => b.ratio - a.ratio || b.count - a.count || compareCodeUnits(a.key, b.key));
  const rows = found.slice(0, VOICE_LIMITS.typicalRows).map(({ id, count, rest, ratio, key }) => ({
    form: key,
    count,
    perThousand: round3((count * 1000) / figureWords),
    restCount: rest,
    restPerThousand: round3((rest * 1000) / restWords),
    ratio: round3(ratio),
    scenes: own.scenes[id],
  }));
  return { status: 'current', referenceWords: restWords, rows, candidates: found.length };
}
