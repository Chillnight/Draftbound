// The word class filter of the word list (package M2-1, definition `word-class-3`). A word belongs to a class only when its word
// class is sure, that is: ALL readings that the language core gives for the form as written (with its capitalisation and, for a
// capitalised word, its place at the start of a sentence) are of the same class, whatever else they differ in. Several base forms
// of one class, a participle and an adjective of one class, a function word with two readings of one class: sure. A list of
// readings that the core cut off (it may lack readings) is never sure, except the named closed sentence-initial forms that the
// core identifies only with function classes. A form with readings of different classes (a homograph over
// word classes, a capitalised word at the start of a sentence that is a noun and a verb), a form the core does not know (also a
// word of the project lexicon) and a word without an answer are `unclear`. Nothing is guessed, nothing lands in a class it may
// not belong to; a count of a class therefore never exceeds the words that really are of it.
//
// A capitalised word where a sentence may begin (after a colon, a bracket, a single quotation mark, a dash or the like, also after
// white space) is not trusted either: the index marks only sentence ends, paragraphs and speech as the start of a sentence. Such a
// word counts for its class only when the reading it has at the start of a sentence (the core then reads both spellings) is
// sure and of the same class; a noun and a verb of one spelling (*Schloss*, *Gehen*) are `unclear` there, a noun with no verb
// spelling (*Hund*) stays a noun. The rule is local to the word class filter; the flag of the index is not changed.
//
// The filter values are the ids below. The classes are groups of the 16 word classes of the readings contract
// (`READING_POS`): `X` ("other") is not a class of its own, a word of it is `unclear`.

import { READING_POS_CODE } from './contracts.mjs';
import { FLAG } from './token-index.mjs';
import { FUNCTION_WORD_CLASSES, FUNCTION_WORDS_DE } from './function-words.mjs';

export const WORD_CLASS_DEFINITION_VERSION = 'word-class-3';

/** Ids of the filter values in the order the panel lists them; `unclear` last. */
export const WORD_CLASS_IDS = Object.freeze(['noun', 'verb', 'adjective', 'adverb', 'function', 'unclear']);
export const WORD_CLASS_UNCLEAR = 'unclear';

/** The word classes of the readings that make up each class. */
export const WORD_CLASS_MEMBERS = Object.freeze({
  noun: Object.freeze(['NOUN', 'PROPN']),
  verb: Object.freeze(['VERB', 'AUX', 'MODAL']),
  adjective: Object.freeze(['ADJ']),
  adverb: Object.freeze(['ADV']),
  function: Object.freeze(['DET', 'PRON', 'ADP', 'CCONJ', 'SCONJ', 'PART', 'NUM', 'INTJ']),
});

const BIT = Object.freeze(Object.fromEntries(WORD_CLASS_IDS.map((id, i) => [id, 1 << i])));
export const FUNCTION_CLASS_BIT = BIT.function;
export const NOUN_CLASS_BIT = BIT.noun;
export const VERB_CLASS_BIT = BIT.verb;
/** The bit of `unclear`; no word of a sure class has it. */
export const UNCLEAR_CLASS_BIT = BIT.unclear;

/** Bit of the class for each code of the 5 bit field of the index flags (0 and the code of `X` have none). */
const BIT_OF_CODE = new Uint8Array(32);
/** Bit of the class for each word class name of a reading. */
const BIT_OF_POS = new Map();
for (const [id, members] of Object.entries(WORD_CLASS_MEMBERS)) {
  for (const pos of members) {
    BIT_OF_CODE[READING_POS_CODE[pos]] = BIT[id];
    BIT_OF_POS.set(pos, BIT[id]);
  }
}

/** Bit of the class of a word from its index flags: the sure class of a settled reading, or `unclear`. */
export function classBitOfFlags(flags) {
  if (((flags >> FLAG.LEMMA_SHIFT) & FLAG.LEMMA_MASK) !== FLAG.LEMMA_SURE) return UNCLEAR_CLASS_BIT;
  return BIT_OF_CODE[(flags >> FLAG.POS_SHIFT) & FLAG.POS_MASK] || UNCLEAR_CLASS_BIT;
}

/**
 * Bit of the class that ALL candidates of a complete list share, or 0 (an empty list, a candidate of the class `X`, candidates of
 * different classes). The caller does not ask for a list that the core cut off.
 * @param {{pos:string}[]} candidates
 */
export function classBitOfCandidates(candidates) {
  let bit = 0;
  for (const { pos } of candidates) {
    const own = BIT_OF_POS.get(pos) ?? 0;
    if (own === 0 || (bit !== 0 && own !== bit)) return 0;
    bit = own;
  }
  return bit;
}

/** The classes present among the supplied core candidates (zero if any candidate has no supported class). */
export function candidateClassMask(candidates) {
  let mask = 0;
  for (const { pos } of candidates) {
    const own = BIT_OF_POS.get(pos) ?? 0;
    if (own === 0) return 0;
    mask |= own;
  }
  return mask;
}

const ARTICLE_FORMS = new Set(FUNCTION_WORD_CLASSES.articles.split(' '));
const SENTENCE_INITIAL_FUNCTIONS_WITH_INCOMPLETE_READINGS = new Set(['der', 'die', 'sie']);

/** Bit 5 of `candidateClassMask` signals that the observed core list was cut off; lower bits are class evidence. */
export const CANDIDATE_MASK_INCOMPLETE = 1 << 5;

/** Resolves an article candidate when the next core reading confirms a noun phrase (for example, "Ein Mann"). */
export function isInitialArticleBeforeNoun(surface, candidateMask, nextClass) {
  const folded = String(surface).normalize('NFC').toLowerCase();
  const classes = candidateMask & 31;
  return ARTICLE_FORMS.has(folded)
    && classes === (FUNCTION_CLASS_BIT | VERB_CLASS_BIT)
    && nextClass === NOUN_CLASS_BIT;
}

/** Candidate classes plus the signal that the core truncated its list. */
export function classBitOfCapitalizedFunctionWord(surface, candidateMask) {
  const folded = String(surface).normalize('NFC').toLowerCase();
  const classes = candidateMask & 31;
  const incomplete = (candidateMask & CANDIDATE_MASK_INCOMPLETE) !== 0;
  if (!FUNCTION_WORDS_DE.has(folded) || classes !== FUNCTION_CLASS_BIT) return 0;
  return !incomplete || SENTENCE_INITIAL_FUNCTIONS_WITH_INCOMPLETE_READINGS.has(folded) ? FUNCTION_CLASS_BIT : 0;
}

/** Characters after which a sentence may begin without the index having marked it (the last non-blank character before the word). */
const OPENERS = new Set([':', '(', '[', "'", '‚', '‘', '’', '«', '»', '‹', '›', '–', '—']);
const BLANK = /[\s  -​ ]/u;

/** True when a sentence may begin at `start`: the last character before it, white space skipped, opens one (see the head of the file). */
export function mayBeginSentence(text, start) {
  let at = start - 1;
  while (at >= 0 && BLANK.test(text[at])) at--;
  if (at < 0) return false;
  // The double hyphen of a typewriter dash counts like the dashes.
  return OPENERS.has(text[at]) || (text[at] === '-' && text[at - 1] === '-');
}

/**
 * Calls `visit(surface)` for each word of a view that needs the reading it has at the start of a sentence: capitalised, not marked
 * as a sentence start by the index, at a place where a sentence may begin.
 */
export function forEachInitialCandidate({ index, text }, visit) {
  for (let i = 0; i < index.count; i++) {
    const flags = index.flags[i];
    if ((flags & FLAG.CAPITALIZED) === 0 || (flags & FLAG.SENTENCE_INITIAL) !== 0) continue;
    if (!mayBeginSentence(text, index.start[i])) continue;
    visit(text.slice(index.start[i], index.end[i]), i);
  }
}

/** Id of the class of a word from its index flags. */
export const classOfFlags = (flags) => WORD_CLASS_IDS[Math.log2(classBitOfFlags(flags))];

/**
 * Mask of the wanted classes, or 0 when the list is empty or names a value that is not a class.
 * @param {unknown} values the `pos` of the filters
 */
export function wordClassMask(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let mask = 0;
  for (const value of values) {
    if (typeof value !== 'string' || !Object.hasOwn(BIT, value)) return 0;
    mask |= BIT[value];
  }
  return mask;
}

/** A well formed word class filter: at least one value, every value a class. */
export const isWordClassFilter = (values) => wordClassMask(values) !== 0;
