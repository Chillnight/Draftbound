// W7-GrammatikEngine GENRE-2: admission by shape instead of by closed list. Pure file: no input or output, no Node APIs.
// Callers: speller-genre.mjs (genrePlan: abbreviation, intensifier, chat form), umgangsformen.mjs (Mundart diminutive).
//
// Every rule here has three parts: a shape, a context chosen by the caller (direct speech, chat line or anywhere) and the neighbour guard of
// typo-neighbour.mjs. The shape tests need the dictionary (`valid`); without it nothing is admitted.

/** 2 to 5 capital letters, optional digits and plural s (LKA, KTU, MP5, SUVs). */
const ABBREVIATION_SHAPE = /^\p{Lu}{2,5}\d{0,2}s?$/u;
/** Letter and digit mixed, at most six characters, no other characters (gn8, 4u, l8r). */
const LETTER_DIGIT_SHAPE = /^(?=.*\p{Ll})(?=.*\d)[\p{Ll}\d]{2,6}$/u;
/** 2 to 4 lower-case consonants (kp, nvm, jmd, vllt). */
const VOWELLESS_SHAPE = /^[bcdfghjklmnpqrstvwxzß]{2,4}$/u;
const INTENSIFIER = /^(mega|super|hyper|ultra)-?(\p{L}{4,})$/iu;

const capitalise = (word) => word.charAt(0).toLocaleUpperCase('de-DE') + word.slice(1);
const lower = (word) => word.toLocaleLowerCase('de-DE');

/** Abbreviation of capital letters that is no shouted word: neither the lower case nor the capitalised form is valid. */
export function isAbbreviationShape(word, { valid, guard }) {
  if (!ABBREVIATION_SHAPE.test(word)) return false;
  const stem = word.replace(/s$/u, '');
  const forms = [word, capitalise(lower(word)), lower(word), stem.length >= 2 ? capitalise(lower(stem)) : ''];
  if (forms.some((form) => form && valid(form))) return false;
  return !guard.hasValidNeighbour(word);
}

/** Intensifier prefix with a valid rest (megageil, Super-Idee, hyperschnell); only a word the dictionary does not know. */
export function isIntensifierForm(word, { valid, guard }) {
  const match = INTENSIFIER.exec(word);
  if (match === null || valid(word) || valid(capitalise(lower(word)))) return false;
  const rest = lower(match[2]);
  if (!(valid(rest) || valid(capitalise(rest)))) return false;
  return !guard.hasValidNeighbour(word);
}

/**
 * Chat form: letter-digit abbreviation (gn8, 4u: the whole run counts, the tokenizer stops at the digit) or vowel-less abbreviation of two to four
 * letters (kp, nvm). Only for words in a chat line. A digit is never a typo of a letter, so the letter-digit form needs no neighbour guard.
 */
export function isChatForm(word, { valid, guard }) {
  if (LETTER_DIGIT_SHAPE.test(word)) return !valid(word);
  if (!VOWELLESS_SHAPE.test(word) || valid(word)) return false;
  return !guard.hasValidNeighbour(word);
}

/** Mundart diminutive -le (Mädle, Häusle): the form with -chen or -lein (umlaut as in the standard form) is valid. */
export function mundartDiminutive(word, { valid, guard }) {
  if (!/^\p{Lu}\p{Ll}{2,}le$/u.test(word)) return null;
  if (valid(word) || valid(capitalise(lower(word)))) return null;
  const stem = lower(word).slice(0, -2);
  const umlaut = stem.replace(/[aou](?=[^aouäöü]*$)/u, (vowel) => ({ a: 'ä', o: 'ö', u: 'ü' })[vowel]);
  const full = [...new Set([stem, umlaut])].flatMap((form) => [`${form}chen`, `${form}lein`]);
  if (!full.some((form) => valid(form) || valid(capitalise(form)))) return null;
  return guard.hasValidNeighbour(word) ? null : 'le';
}

/**
 * The run of letters and digits around a token. The tokenizer stops at a digit (gn8 gives the token gn), so the chat form is judged on the whole run.
 * @param {string} text
 * @param {{ startOffset: number, endOffset: number }} token
 */
export function alphanumericRun(text, token) {
  let start = token.startOffset;
  let end = token.endOffset;
  while (start > 0 && /[\p{L}\p{M}\d]/u.test(text[start - 1])) start--;
  while (end < text.length && /[\p{L}\p{M}\d]/u.test(text[end])) end++;
  return text.slice(start, end);
}
