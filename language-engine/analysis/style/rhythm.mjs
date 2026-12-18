// The rhythm figures (package M2-K, definition `rhythm-2`): series of sentences of one length band, contrasts of a very
// short sentence after a long one, paragraph lengths and the class of the word a sentence begins with. Each collector walks
// the sentence or paragraph tables of the scenes once and returns the places (word ranges inside a scene) together with the
// counts, so that every number has its places (EX-G02) and the number is the length of the list of places.
//
// All collectors take the dialog filter of the request ('narration', 'speech' or 'all'): a sentence counts for it by its
// register (`sentence-table.mjs`). A series or a contrast never reaches over a sentence of another register or over a scene
// boundary: the neighbours of a sentence are its neighbours in the scene, and a neighbour that the filter does not take breaks
// the run. Paragraph breaks do not break a series.

import { CONTRAST_LONG_BAND, CONTRAST_SHORT_BAND, SERIES_MIN_SENTENCES } from './definitions.mjs';
import { REGISTER, paragraphTableOf, registerWanted, sentenceTableOf } from './sentence-table.mjs';
import { WORD_CLASS_IDS } from '../word-class.mjs';

/** @typedef {{view:import('../aggregate.mjs').SceneView, first:number, last:number}} Span a word range [first, last] of a scene */

/**
 * Series: at least `SERIES_MIN_SENTENCES` sentences in a row in the same band.
 * @returns {{spans:Span[], considered:number, inSeries:number, unknown:number}}
 */
export function collectRuns(views, dialog = 'all') {
  const spans = [];
  let considered = 0;
  let inSeries = 0;
  let unknown = 0;
  for (const view of views) {
    const table = sentenceTableOf(view);
    let runStart = -1;
    let runBand = -2;
    const close = (end) => {
      if (runStart >= 0 && end - runStart + 1 >= SERIES_MIN_SENTENCES) {
        spans.push({ view, first: table.first[runStart], last: table.last[end] });
        inSeries += end - runStart + 1;
      }
      runStart = -1;
      runBand = -2;
    };
    for (let k = 0; k < table.count; k++) {
      const register = table.register[k];
      if (register === REGISTER.UNKNOWN) unknown++;
      if (!registerWanted(register, dialog)) {
        close(k - 1);
        continue;
      }
      considered++;
      if (runStart >= 0 && table.band[k] === runBand) continue;
      close(k - 1);
      runStart = k;
      runBand = table.band[k];
    }
    close(table.count - 1);
  }
  return { spans, considered, inSeries, unknown };
}

/**
 * Contrasts: a sentence of the very short band directly after a sentence of the long bands. The place is the short sentence
 * (the context of the place shows the end of the long one).
 * @returns {{spans:Span[], considered:number, unknown:number}}
 */
export function collectContrasts(views, dialog = 'all') {
  const spans = [];
  let considered = 0;
  let unknown = 0;
  for (const view of views) {
    const table = sentenceTableOf(view);
    let previousBand = -1;
    for (let k = 0; k < table.count; k++) {
      const register = table.register[k];
      if (register === REGISTER.UNKNOWN) unknown++;
      if (!registerWanted(register, dialog)) {
        previousBand = -1;
        continue;
      }
      considered++;
      if (table.band[k] === CONTRAST_SHORT_BAND && previousBand >= CONTRAST_LONG_BAND)
        spans.push({ view, first: table.first[k], last: table.last[k] });
      previousBand = table.band[k];
    }
  }
  return { spans, considered, unknown };
}

/**
 * Paragraph lengths in words: the histogram (length -> number of paragraphs), the count and the longest paragraph (the first
 * of equal length).
 * @returns {{histogram:Map<number,number>, count:number, longest:Span|null, unknown:number}}
 */
export function collectParagraphs(views, dialog = 'all') {
  const histogram = new Map();
  let count = 0;
  let longest = null;
  let longestLength = 0;
  let unknown = 0;
  for (const view of views) {
    const table = paragraphTableOf(view);
    for (let k = 0; k < table.count; k++) {
      const register = table.register[k];
      if (register === REGISTER.UNKNOWN) unknown++;
      if (!registerWanted(register, dialog)) continue;
      const length = table.last[k] - table.first[k] + 1;
      histogram.set(length, (histogram.get(length) ?? 0) + 1);
      count++;
      if (length > longestLength) {
        longestLength = length;
        longest = { view, first: table.first[k], last: table.last[k] };
      }
    }
  }
  return { histogram, count, longest, unknown };
}

/**
 * The class of the first word of each sentence (`word-class-3`). `classOfWord(view, i)` gives the bit of the sure class or the
 * bit of `unclear`. The place of a start is its first word.
 * @param {(view:object, i:number)=>number} classOfWord
 * @returns {{spans:Record<string, Span[]>, considered:number, unknown:number}} spans by class id (`noun` ... `unclear`)
 */
export function collectStarts(views, dialog, classOfWord) {
  const spans = Object.fromEntries(WORD_CLASS_IDS.map((id) => [id, []]));
  let considered = 0;
  let unknown = 0;
  for (const view of views) {
    const table = sentenceTableOf(view);
    for (let k = 0; k < table.count; k++) {
      const register = table.register[k];
      if (register === REGISTER.UNKNOWN) unknown++;
      if (!registerWanted(register, dialog)) continue;
      considered++;
      const first = table.first[k];
      spans[WORD_CLASS_IDS[Math.log2(classOfWord(view, first))]].push({ view, first, last: first });
    }
  }
  return { spans, considered, unknown };
}
