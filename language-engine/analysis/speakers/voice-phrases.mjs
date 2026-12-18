// The recurring phrases of a figure (package M3-5, guide §4.5): groups of three or four words that its speech says at least three times, in
// at least two scenes. The groups come from `buildNgrams` (a group never reaches over a sentence, a paragraph or a punctuation mark, and
// the scene is counted once per scene), run on the words of the spans of the figure. A group needs one word that is neither a function
// word nor a word of the project; a group of three words that lies in a listed group of four with the same count is not listed again.
// Pure apart from the sliced run; the same input gives the same rows.

import { buildNgrams } from '../ngrams.mjs';
import { speakerMaskOf } from './speaker-filter.mjs';
import { VOICE_LIMITS } from './voice-minimum.mjs';

export const PHRASE_MIN_COUNT = 3;
export const PHRASE_MIN_SCENES = 2;
export const PHRASE_LENGTHS = Object.freeze([3, 4]);

/** Is the 3-group a part of a listed 4-group (the same words in a row) with the same count? */
const insideLonger = (row, longer) =>
  longer.some(
    (other) => other.count === row.count && (other.key.startsWith(`${row.key} `) || other.key.endsWith(` ${row.key}`))
  );

/**
 * @param {import('./voice-scenes.mjs').VoiceEntry[]} entries @param {[string, number, number, string][]} ranges the ranges of the figure
 * @param {{interner:object, notCandidate:(form:string)=>boolean, scratch:object, sliceWords?:number, yieldFn?:()=>Promise<void>}} options
 *   notCandidate: true for a function word or a word of the project
 * @returns {Promise<{rows:{key:string, n:number, count:number, scenes:number, perThousand:number}[], total:number}>}
 */
export async function phrasesOf(entries, ranges, { interner, notCandidate, scratch, sliceWords, yieldFn }) {
  const maskOf = speakerMaskOf({ ranges });
  const inScope = (view, i) => maskOf(view)[i] === 1;
  const views = entries.map((entry) => entry.view);
  const byLength = new Map();
  for (const n of PHRASE_LENGTHS) {
    const built = await buildNgrams(views, interner, {
      n,
      minCount: PHRASE_MIN_COUNT,
      inScope,
      sliceWords,
      yieldFn,
      scratch,
    });
    const rows = built.rows
      .filter((row) => row.scenes >= PHRASE_MIN_SCENES && row.key.split(' ').some((form) => !notCandidate(form)))
      .map(({ key, count, scenes, perThousand }) => ({ key, n, count, scenes, perThousand }));
    byLength.set(n, rows);
  }
  const longer = byLength.get(4);
  const shorter = byLength.get(3).filter((row) => !insideLonger(row, longer));
  const rows = [...longer.slice(0, VOICE_LIMITS.phraseRows), ...shorter.slice(0, VOICE_LIMITS.phraseRows)];
  return { rows, total: longer.length + shorter.length };
}
