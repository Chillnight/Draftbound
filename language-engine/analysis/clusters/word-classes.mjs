// Word classes for the cluster strategies: content word (not a function word, not a word of the project, at least a
// given length, has a letter). One table per run, indexed by the form id; built from the closed class list of the
// statistics (`function-words.mjs`) and the project's own words. No other word list is used.

import { FLAG } from '../token-index.mjs';

const FUNCTION_LISTED = 1;
const PROJECT_WORD = 2;
const NO_LETTER = 4;
const LETTER = /\p{L}/u;

export class WordClasses {
  #bits;

  /**
   * @param {import('../string-interner.mjs').StringInterner} interner
   * @param {{functionWords:Set<string>, projectWords:Set<string>}} sources
   */
  constructor(interner, { functionWords, projectWords }) {
    this.#bits = new Uint8Array(interner.size);
    for (let id = 1; id < interner.size; id++) {
      const form = interner.get(id);
      let bits = 0;
      if (functionWords.has(form)) bits |= FUNCTION_LISTED;
      if (projectWords.has(form)) bits |= PROJECT_WORD;
      if (!LETTER.test(form)) bits |= NO_LETTER;
      this.#bits[id] = bits;
    }
  }

  /**
   * A listed function word counts as one when it is written in lower case, or capitalised only because it opens a sentence
   * (the case rule of the statistics filter, `function-words.mjs`). A capitalised word inside a sentence is a noun or a name.
   */
  isFunctionWord(view, i) {
    const bits = this.#bits[view.index.formId[i]] ?? 0;
    if ((bits & FUNCTION_LISTED) === 0) return false;
    const flags = view.index.flags[i];
    return (flags & FLAG.CAPITALIZED) === 0 || (flags & FLAG.SENTENCE_INITIAL) !== 0;
  }

  /** Does the folded form contain a letter (numbers and signs are no words for the cluster strategies)? */
  hasLetter(formId) {
    return ((this.#bits[formId] ?? 0) & NO_LETTER) === 0;
  }

  isProjectWord(view, i) {
    return ((this.#bits[view.index.formId[i]] ?? 0) & PROJECT_WORD) !== 0;
  }

  /** Content word of at least `minLength` UTF-16 units. */
  isContent(view, i, minLength) {
    const { index } = view;
    if (index.end[i] - index.start[i] < minLength) return false;
    const bits = this.#bits[index.formId[i]] ?? 0;
    if (bits & (PROJECT_WORD | NO_LETTER)) return false;
    return !this.isFunctionWord(view, i);
  }
}
