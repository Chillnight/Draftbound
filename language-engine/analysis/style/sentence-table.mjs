// Sentence and paragraph tables of a scene for the rhythm figures (package M2-K, definition `rhythm-2`). A table lists, for
// each sentence (or paragraph), its first and last word, its length in words, its length band and its register. It is built
// from the columns of the token index (sentence numbers, paragraph starts, speech state) and nothing else.
//
// Register of a sentence or paragraph: `unknown` when one of its words is in a quotation that cannot be decided; otherwise
// `speech` when at least one of its words is direct speech; otherwise `narration`. A sentence that holds speech and its
// tag ("Komm!", sagte er.) is a speech sentence as a whole: the rule keeps one sentence one unit.
//
// The table of a whole scene is built once per index and kept as long as the index lives (a WeakMap on the index object, so it
// goes with the index); a view with a selection range gets a table for the words inside the range, not cached.

import { SPEECH_MASK, SPEECH_STATE } from '../contracts.mjs';
import { wordBounds } from '../aggregate.mjs';
import { bandOf } from './definitions.mjs';

export const REGISTER = Object.freeze({
  NARRATION: SPEECH_STATE.NARRATION,
  SPEECH: SPEECH_STATE.SPEECH,
  UNKNOWN: SPEECH_STATE.UNKNOWN,
});

/**
 * @typedef {Object} UnitTable
 * @property {number} count
 * @property {Uint32Array} first index of the first word of each unit
 * @property {Uint32Array} last index of the last word (inclusive)
 * @property {Uint8Array} register REGISTER code of each unit
 * @property {Int8Array} band length band of each unit (-1: none)
 */

/** Does a unit of this register belong to a dialog filter of the request ('all', 'speech', 'narration')? Unknown units only to 'all'. */
export function registerWanted(register, dialog = 'all') {
  if (dialog === 'speech') return register === REGISTER.SPEECH;
  if (dialog === 'narration') return register === REGISTER.NARRATION;
  return true;
}

const registerOf = (speech, unknown) => (unknown ? REGISTER.UNKNOWN : speech ? REGISTER.SPEECH : REGISTER.NARRATION);

/**
 * Units of consecutive words that share `keyOf(i)` (the sentence number, the paragraph number).
 * @param {import('../token-index.mjs').TokenIndex} index
 */
function build(index, lo, hi, keyOf) {
  const first = [];
  const last = [];
  const register = [];
  const band = [];
  let current = -1;
  let from = 0;
  let speech = false;
  let unknown = false;
  const close = (to) => {
    first.push(from);
    last.push(to);
    register.push(registerOf(speech, unknown));
    band.push(bandOf(to - from + 1));
  };
  for (let i = lo; i < hi; i++) {
    const key = keyOf(i);
    if (key !== current) {
      if (current !== -1) close(i - 1);
      current = key;
      from = i;
      speech = false;
      unknown = false;
    }
    const state = index.flags[i] & SPEECH_MASK;
    if (state === SPEECH_STATE.SPEECH) speech = true;
    else if (state === SPEECH_STATE.UNKNOWN) unknown = true;
  }
  if (current !== -1) close(hi - 1);
  // Typed columns: a cached table of a large scene stays small (13 bytes per unit).
  return {
    count: first.length,
    first: Uint32Array.from(first),
    last: Uint32Array.from(last),
    register: Uint8Array.from(register),
    band: Int8Array.from(band),
  };
}

/** Sentence table of the words [lo, hi) of an index. */
export function buildSentenceTable(index, lo = 0, hi = index.count) {
  return build(index, lo, hi, (i) => index.sentence[i]);
}

/** Paragraph table of the words [lo, hi) of an index (a paragraph is a run of words between two entries of `paragraphStarts`). */
export function buildParagraphTable(index, lo = 0, hi = index.count) {
  const starts = index.paragraphStarts;
  let paragraph = 0;
  while (paragraph + 1 < starts.length && starts[paragraph + 1] <= lo) paragraph++;
  return build(index, lo, hi, (i) => {
    while (paragraph + 1 < starts.length && starts[paragraph + 1] <= i) paragraph++;
    return paragraph;
  });
}

const sentenceCache = new WeakMap();
const paragraphCache = new WeakMap();

/** @returns {UnitTable} the sentences of the words of a view that lie inside its selection range */
export function sentenceTableOf(view) {
  if (view.range) {
    const [lo, hi] = wordBounds(view);
    return buildSentenceTable(view.index, lo, hi);
  }
  let table = sentenceCache.get(view.index);
  if (!table) {
    table = buildSentenceTable(view.index);
    sentenceCache.set(view.index, table);
  }
  return table;
}

/** @returns {UnitTable} the paragraphs of the words of a view that lie inside its selection range */
export function paragraphTableOf(view) {
  if (view.range) {
    const [lo, hi] = wordBounds(view);
    return buildParagraphTable(view.index, lo, hi);
  }
  let table = paragraphCache.get(view.index);
  if (!table) {
    table = buildParagraphTable(view.index);
    paragraphCache.set(view.index, table);
  }
  return table;
}
