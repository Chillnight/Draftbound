// Sentence rule `analysis-sentence-1`: where does a new sentence begin in a scene text?
//
// Own, versioned rule for statistics; it does not replace the grammar kernel's segmentation. It differs from
// `german-syntax.sentences`, which suppresses the end after any number or single letter and which separates
// "sagte er." after a closed quotation as a sentence of its own. Properties:
//   - A terminator run (. ! ? …) plus directly following closing marks (" “ ” « » ’ ' ‘ ) ] }) can end a sentence.
//   - Followed directly by a letter, digit or punctuation (3.5, www.x.de, `!“,`): no end.
//   - Followed by white space and a lower-case letter: no end (`„Komm!“ sagte er.` is one sentence).
//   - Followed by white space and anything else (upper case, opening quote, dash, digit): end, except for a single "."
//     after (a) a single letter (z. B., J. K.), (b) a number of at most three digits (ordinals: am 5. Mai) or (c) a token
//     with inner dots (z.B., u.a.).
//   - Ellipsis (… or ...) ends a sentence only when the next word is not lower case.
//   - Paragraph starts always begin a sentence; the segmentation provider adds them.
// General constructs only, no abbreviation lists (project rule). Titles such as "Dr." before a name are not
// recognised and count as a sentence end; this is a documented limit of the statistic, not of any correction.

export const SENTENCE_RULE_VERSION = 'analysis-sentence-1';

const CLOSERS = new Set(['"', '“', '”', '«', '»', '’', "'", '‘', ')', ']', '}']);
const isTerminator = (code) => code === 46 || code === 33 || code === 63 || code === 8230;
const isSpace = (code) =>
  code === 32 ||
  code === 9 ||
  code === 10 ||
  code === 13 ||
  code === 160 ||
  code === 0x202f ||
  (code >= 0x2000 && code <= 0x200a);
const LOWER = /\p{Ll}/u;
const LETTER = /\p{L}/u;
const DIGIT = /\p{Nd}/u;

/** Is the "." at `index` preceded by a token that makes a sentence end unlikely (single letter, short number, inner dots)? */
function abbreviationLike(text, index) {
  let start = index;
  while (start > 0 && (LETTER.test(text[start - 1]) || DIGIT.test(text[start - 1]))) start--;
  const token = text.slice(start, index);
  if (token.length === 0) return false;
  if (token.length === 1 && LETTER.test(token)) return true;
  if (token.length <= 3 && /^\p{Nd}+$/u.test(token)) return true;
  // z.B. and u.a.: letters, a dot, letters directly before this dot.
  return start > 1 && text[start - 1] === '.' && LETTER.test(text[start - 2] ?? '');
}

/**
 * Character offsets where a new sentence begins (first position after a terminator run and its closing marks).
 * White space after the offset is skipped by the caller, which only compares offsets with word starts.
 * @param {string} text
 * @returns {number[]} ascending
 */
export function findSentenceBreaks(text) {
  const breaks = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    if (!isTerminator(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const runStart = i;
    while (i < length && isTerminator(text.charCodeAt(i))) i++;
    const runEnd = i;
    while (i < length && CLOSERS.has(text[i])) i++;
    const afterMarks = i;
    let next = afterMarks;
    while (next < length && isSpace(text.charCodeAt(next))) next++;
    if (next >= length) continue; // the end of the text needs no break
    if (next === afterMarks) continue; // glued to the following character
    const following = String.fromCodePoint(text.codePointAt(next));
    if (LOWER.test(following)) continue;
    const onlyDot = runEnd - runStart === 1 && text.charCodeAt(runStart) === 46;
    if (onlyDot && afterMarks === runEnd && abbreviationLike(text, runStart)) continue;
    breaks.push(afterMarks);
  }
  return breaks;
}
