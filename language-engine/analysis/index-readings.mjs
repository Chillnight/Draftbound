// Readings in the columns of built indexes (package M1-K). An index stores per word the base form id and, in the flags,
// the certainty of the base form and the word class. They are filled when a scene is indexed; readings that arrive later
// are written into the columns of the indexes that are already built, so a figure that needs them (distinct base forms)
// does not wait for the next change of the text. The functions change the columns in place (the index is the property of
// the session that holds it) and never touch the text, the spans or the sentence structure.

import { FLAG, SENTENCE_INITIAL } from './token-index.mjs';

const READING_BITS = (FLAG.LEMMA_MASK << FLAG.LEMMA_SHIFT) | (FLAG.POS_MASK << FLAG.POS_SHIFT);

/** The flags of a word with the reading bits replaced by those of this port reading (null: no reading). */
function flagsWith(flags, reading) {
  const rest = flags & ~READING_BITS;
  if (!reading) return rest;
  const certainty =
    reading.certainty === 'sure' ? FLAG.LEMMA_SURE : reading.certainty === 'ambiguous' ? FLAG.LEMMA_AMBIGUOUS : 0;
  return rest | (certainty << FLAG.LEMMA_SHIFT) | (((reading.pos ?? 0) & FLAG.POS_MASK) << FLAG.POS_SHIFT);
}

/**
 * Writes the readings of the port into the lemma columns.
 * Each word is asked as it stands in the text (surface, capitalisation, start of a sentence), like the indexer asks it.
 * @param {Iterable<{index:import('./token-index.mjs').TokenIndex, text:string}>} entries cache entries of the session
 * @param {{get:(id:number)=>string, lookup:(form:string)=>number}} interner folded forms of the session
 * @param {{resolve:(foldedForm:string, context:{surface:string, sentenceInitial:boolean})=>import('./lemma-provider.mjs').LemmaReading|null}} port
 * @param {Iterable<string>|null} foldedForms only the words with these folded forms; null: every word
 * @returns {number} words whose columns changed
 */
export function refillReadings(entries, interner, port, foldedForms = null) {
  let wanted = null;
  if (foldedForms) {
    wanted = new Set();
    for (const form of foldedForms) {
      const id = interner.lookup(form);
      if (id !== 0) wanted.add(id);
    }
    if (wanted.size === 0) return 0;
  }
  const memo = new Map();
  let changed = 0;
  for (const { index, text } of entries) {
    for (let i = 0; i < index.count; i++) {
      const id = index.formId[i];
      if (wanted && !wanted.has(id)) continue;
      const surface = text.slice(index.start[i], index.end[i]);
      const sentenceInitial = (index.flags[i] & SENTENCE_INITIAL) !== 0;
      const memoKey = `${sentenceInitial ? 1 : 0}${surface}`;
      let reading = memo.get(memoKey);
      if (reading === undefined) {
        reading = port.resolve(interner.get(id), { surface, sentenceInitial }) ?? null;
        memo.set(memoKey, reading);
      }
      const lemmaId = reading?.lemmaId ?? 0;
      const flags = flagsWith(index.flags[i], reading);
      if (index.lemmaId[i] !== lemmaId || index.flags[i] !== flags) {
        index.lemmaId[i] = lemmaId;
        index.flags[i] = flags;
        changed++;
      }
    }
  }
  return changed;
}

/** Removes every reading from the columns (the readings are no longer available). @returns {number} words changed */
export function clearReadings(entries) {
  let changed = 0;
  for (const { index } of entries) {
    for (let i = 0; i < index.count; i++) {
      const flags = index.flags[i] & ~READING_BITS;
      if (index.lemmaId[i] !== 0 || index.flags[i] !== flags) {
        index.lemmaId[i] = 0;
        index.flags[i] = flags;
        changed++;
      }
    }
  }
  return changed;
}
