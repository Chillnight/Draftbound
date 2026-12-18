// Grouping of words into one cluster key. Stage 1 has no readings, so words are grouped by the folded word form only.
// A word is grouped by its base form only when the reading is sure (`lemmaCertainty === 'sure'`, EX-W03, guide 04 section 7);
// ambiguous or unknown readings keep their own form. The base form needs a label to be shown: without a label function
// (no lemma provider) nothing is ever grouped by base form.

import { FLAG } from '../token-index.mjs';

/** Group ids at or above this value are base forms (`LEMMA_BASE + lemmaId`); below it they are form ids of the interner. */
export const LEMMA_BASE = 2 ** 30;

/**
 * @param {import('../string-interner.mjs').StringInterner} interner
 * @param {((lemmaId:number)=>string|undefined)|undefined} lemmaLabel  text of a base form; absent in stage 1
 */
export function createGrouping(interner, lemmaLabel) {
  const byLemma = typeof lemmaLabel === 'function';
  return {
    byLemma,
    /** @returns {number} group id of word `i` of a view */
    id(view, i) {
      const { index } = view;
      if (byLemma) {
        const certainty = (index.flags[i] >> FLAG.LEMMA_SHIFT) & FLAG.LEMMA_MASK;
        const lemmaId = index.lemmaId[i];
        if (certainty === FLAG.LEMMA_SURE && lemmaId > 0 && lemmaLabel(lemmaId)) return LEMMA_BASE + lemmaId;
      }
      return index.formId[i];
    },
    /** @returns {string} text of a group */
    label(id) {
      return id >= LEMMA_BASE ? lemmaLabel(id - LEMMA_BASE) : interner.get(id);
    },
  };
}
