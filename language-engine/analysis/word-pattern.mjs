// The one word definition of the author analysis (EX-S01) and of the writing statistics (W8-E6). It is used by
// `public/author-tools.mjs`, `project.mjs` and `public/app.js`; `tests/analysis-word-pattern.test.mjs` and
// `tests/analysis-token-index.test.mjs` pin the rule and the equality.
// Rule: a word starts with a letter or a digit. It continues with letters, digits and combining marks (a combining
// mark belongs to the word before it and never starts one). Inside a word, an apostrophe, a typographic apostrophe
// or a hyphen joins two parts, and a dot or comma joins two parts only when a digit stands directly before and after
// it (`3,5`, `1.000`). Offsets are UTF-16 ranges of the unchanged text; nothing is normalised.

/** Global pattern. Never call `exec` or `test` on this shared instance; use `createWordRegExp()` or `matchAll`. */
export const WORD_PATTERN =
  /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:(?:[’'-]|(?<=\p{Nd})[.,](?=\p{Nd}))[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;

/** A fresh regular expression with its own `lastIndex`, for resumable scanning. */
export function createWordRegExp() {
  return new RegExp(WORD_PATTERN.source, WORD_PATTERN.flags);
}

/** Number of words in a text, counted by the one rule above. */
export function countWords(text) {
  return (String(text).match(WORD_PATTERN) || []).length;
}

/**
 * Word spans of a text.
 * @param {string} text
 * @returns {Generator<{start:number,end:number}>}
 */
export function* matchWords(text) {
  for (const match of String(text).matchAll(WORD_PATTERN))
    yield { start: match.index, end: match.index + match[0].length };
}
