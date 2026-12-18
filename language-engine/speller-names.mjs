// W7-GrammatikEngine speller-genre (GEN-FANT, NAM-GEN, NAM-PERS, GEN-NAME, NAM-INST, NAM-HERR): invented names that the dictionary does not know.
// Pure file: no input or output, no Node APIs. Caller: providers/spelling.mjs, for the capitalised words the speller reports.
//
// A capitalised word that the dictionary does not know is a NAME CANDIDATE when the writing gives it the place of a name, or when the paragraph names it again:
//   preposition   directly after a preposition without an article (in Valdoria, nach Tharok, mit Zerlon, bei Krynnholt)
//   genitive      a genitive attribute with -s, or with an apostrophe after s, ß, x, z, directly before a capitalised noun (Aldwyns Schwert, Kaldrix' Rüstung),
//                 unless a genitive determinative stands before it (des Alders Schrei is a noun in the genitive)
//   hyphen        the first part of a hyphenated word whose other parts are words (Eldrath-Pass)
//   epithet       the epithet after a first name and an article (Veldrick der Kühne): the word before the article is a person name or a name candidate itself
//   title         directly after a title or kinship word (Hauptmann Veldrick, Tante Marlis)
//   pair          directly after a known first name (Anna Veldrick): the second part of a name pair
//   coordinated   joined by und, oder or a comma to a name candidate of the kinds above (durch Valdoria und Eldrath)
// Repetition (the same spelling again in the paragraph or the document) is no cue: it would depend on the size of the live piece or the F7 window, and the
// document evidence (core bit 8) does not reach the speller.
// What the caller does with a candidate: no error, a hint (the word may be a name). The typo protection stays: when a capitalised dictionary word lies one edit
// away (Kafee beside Kaffee), the word is more likely a typo, and the finding stays as a probable error (E?). The protection is the neighbour guard of
// typo-neighbour.mjs in its capital-only mode, so it depends on the word alone.
import { createTypoNeighbourGuard } from './typo-neighbour.mjs';
import { GENITIVE_DETERMINATIVES, TITLES, isNameEvidence } from './person-names.mjs';

const MIN_LENGTH = 3;
const GAP_ONE_SPACE = /^[  ]$/u;
const ARTICLES = new Set(['der', 'die', 'das', 'dem', 'den', 'des']);
// A preposition fused with its article (vom Hunt, zur Burg) already holds the article: the noun after it is a common noun, no name in the place of a name.
const FUSED_WITH_ARTICLE =
  /^(?:am|im|vom|zum|zur|beim|ins|ans|aufs|durchs|fürs|ums|übers|unters|vors|hinters|überm|unterm|vorm|hinterm|übern|untern|vorn|hintern)$/u;
const lower = (word) => word.toLocaleLowerCase('de-DE');
const capitalise = (word) => word.charAt(0).toLocaleUpperCase('de-DE') + word.slice(1);
const startsCapital = (word) => /^\p{Lu}/u.test(word);

const GUARDS = new WeakMap();
function capitalGuard(dictionary) {
  if (!GUARDS.has(dictionary.valid))
    GUARDS.set(dictionary.valid, createTypoNeighbourGuard({ valid: dictionary.valid, capitalOnly: true }));
  return GUARDS.get(dictionary.valid);
}

/** The dictionary does not know the word, neither as written nor in lower case. */
function isUnknown(word, valid) {
  return !valid(word) && !valid(lower(word));
}

/** The word is known as a capitalised noun (as written, or its lower case form with a capital letter). */
function isKnownNoun(word, valid) {
  return valid(word) || valid(capitalise(lower(word)));
}

/** The edit distance of two strings is at most one (insertion, deletion, substitution or a swap of two neighbours). */
function withinOneEdit(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  if (start === left.length && start === right.length) return true;
  const restLeft = left.slice(start);
  const restRight = right.slice(start);
  if (restLeft.length === restRight.length)
    return (
      restLeft.slice(1) === restRight.slice(1) ||
      (restLeft.length > 1 &&
        restLeft[0] === restRight[1] &&
        restLeft[1] === restRight[0] &&
        restLeft.slice(2) === restRight.slice(2))
    );
  return restLeft.length > restRight.length ? restLeft.slice(1) === restRight : restLeft === restRight.slice(1);
}

/** The word, its stem without a genitive ending (-s, -'s, -') or its part before a hyphen is one edit away from a word of the project lexicon. */
function nearProjectWord(word, projectWords) {
  const base = lower(word);
  const forms = new Set([
    base,
    base.split('-')[0],
    base.replace(/['’]s$/u, ''),
    base.replace(/['’]$/u, ''),
    base.replace(/s$/u, ''),
  ]);
  return projectWords.some((project) =>
    [...forms].some((form) => form.length >= MIN_LENGTH && withinOneEdit(form, project))
  );
}

/**
 * The name candidates among the reported words: Map<startOffset, cue>.
 * @param {string} text
 * @param {Array<{ word: string, startOffset: number, endOffset: number }>} tokens  all words of the text, in text order
 * @param {(startOffset: number) => boolean} isReported  the speller reports the word at this place
 * @param {{ valid: (word: string) => boolean, lesarten?: (word: string) => string[] }} dictionary
 * @param {Iterable<string>|null} [projectWords]  the words and forms of the project lexicon: a word one edit away from one of them is a typo of it, no name candidate
 */
export function nameCandidates(text, tokens, isReported, dictionary, projectWords = null) {
  const result = new Map();
  if (typeof dictionary?.valid !== 'function') return result;
  const { valid } = dictionary;
  const protectedWords = projectWords ? [...projectWords].map((word) => lower(String(word))) : [];
  const value = String(text ?? '');
  const adjacent = (left, right) => GAP_ONE_SPACE.test(value.slice(tokens[left].endOffset, tokens[right].startOffset));
  const isPreposition = (word, sentenceStart) => {
    if (typeof dictionary.lesarten !== 'function' || FUSED_WITH_ARTICLE.test(lower(word))) return false;
    // A capitalised preposition counts only at the start of a sentence (Mit Zerlon ...).
    if (!/^\p{Ll}/u.test(word) && !(sentenceStart && startsCapital(word))) return false;
    const tags = dictionary.lesarten(lower(word));
    return Array.isArray(tags) && tags.some((tag) => /^PRP/u.test(String(tag)));
  };
  const isDeterminer = (word) => {
    const small = lower(word);
    if (GENITIVE_DETERMINATIVES.has(small) || FUSED_WITH_ARTICLE.test(small)) return true;
    if (typeof dictionary.lesarten !== 'function') return false;
    const tags = dictionary.lesarten(small);
    return Array.isArray(tags) && tags.some((tag) => /^(?:ART|PRO:(?:POS|DEM|IND|RIN))/u.test(String(tag)));
  };
  // A first name has proper-name readings and no noun reading (Anna yes, Sommer or Winter no: a surname that is also a noun is no evidence of a name pair).
  const isOnlyProperName = (word) => {
    if (typeof dictionary.lesarten !== 'function') return false;
    const tags = (dictionary.lesarten(word) ?? []).map(String);
    return tags.some((tag) => tag.startsWith('EIG')) && !tags.some((tag) => tag.startsWith('SUB'));
  };
  const atSentenceStart = (offset) => /(?:^|[.!?…:\n„“"»«]\s*)$/u.test(value.slice(Math.max(0, offset - 6), offset));
  const reportedIndices = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!isReported(tokens[i].startOffset) || !startsCapital(tokens[i].word) || tokens[i].word.length < MIN_LENGTH)
      continue;
    reportedIndices.push(i);
  }
  if (reportedIndices.length === 0) return result;
  for (const i of reportedIndices) {
    const token = tokens[i];
    const word = token.word;
    // A name has the plain shape: a capital letter, then lower case letters (per part of a hyphenated word). STambaL or ITSistem are typos, no names.
    if (!/^\p{Lu}\p{Ll}[\p{Ll}\p{M}]*(?:-\p{Lu}?\p{Ll}[\p{Ll}\p{M}]*)*$/u.test(word)) continue;
    if (/['’]/u.test(word)) continue; // an apostrophe inside the word (Haus's, Liziwog's) is the apostrophe genitive: its own rules decide
    const parts = word.split('-');
    const head = parts[0];
    if (head.length < MIN_LENGTH || !isUnknown(head, valid)) continue;
    if (protectedWords.length > 0 && nearProjectWord(word, protectedWords)) continue;
    let cue = null;
    // hyphen: Eldrath-Pass
    if (parts.length > 1 && parts.slice(1).every((part) => part.length >= 2 && isKnownNoun(part, valid)))
      cue = 'hyphen';
    // preposition: directly after a preposition, no article between
    if (
      cue === null &&
      i > 0 &&
      adjacent(i - 1, i) &&
      isPreposition(tokens[i - 1].word, atSentenceStart(tokens[i - 1].startOffset))
    )
      cue = 'preposition';
    // genitive: Aldwyns Schwert, Kaldrix' Rüstung
    if (cue === null && parts.length === 1 && i + 1 < tokens.length) {
      const next = tokens[i + 1];
      const apostrophe = /['’]/u.test(value[token.endOffset] ?? '');
      const nextStart = apostrophe ? token.endOffset + 1 : token.endOffset;
      const gapIsSpace = GAP_ONE_SPACE.test(value.slice(nextStart, next.startOffset));
      const ending = apostrophe ? /[sßxz]$/u.test(word) : /s$/u.test(word) && word.length > MIN_LENGTH;
      // After a determiner (des Alders Schrei, zum Nawros Fest) the word belongs to a noun phrase: no name genitive.
      const nominal = i > 0 && adjacent(i - 1, i) && isDeterminer(tokens[i - 1].word);
      if (ending && gapIsSpace && startsCapital(next.word) && isKnownNoun(next.word, valid) && !nominal)
        cue = 'genitive';
    }
    // epithet: Veldrick der Kühne
    if (
      cue === null &&
      parts.length === 1 &&
      i > 1 &&
      adjacent(i - 1, i) &&
      adjacent(i - 2, i - 1) &&
      ARTICLES.has(lower(tokens[i - 1].word)) &&
      startsCapital(tokens[i - 2].word) &&
      (isNameEvidence(tokens[i - 2].word) || result.has(tokens[i - 2].startOffset))
    )
      cue = 'epithet';
    // title: Hauptmann Veldrick
    if (cue === null && parts.length === 1 && i > 0 && adjacent(i - 1, i)) {
      const before = tokens[i - 1].word;
      if (TITLES.has(lower(before).replace(/\.$/u, ''))) cue = 'title';
      else if (startsCapital(before) && isNameEvidence(before) && isOnlyProperName(before)) cue = 'pair';
    }
    // coordinated with a name candidate: durch Valdoria und Eldrath, Valdoria, Eldrath
    if (cue === null && parts.length === 1 && i > 1) {
      const gap = value.slice(tokens[i - 1].endOffset, token.startOffset);
      if (/^,[  ]$/u.test(gap) && result.has(tokens[i - 1].startOffset)) cue = 'coordinated';
      else if (
        adjacent(i - 1, i) &&
        adjacent(i - 2, i - 1) &&
        ['und', 'oder', 'sowie'].includes(lower(tokens[i - 1].word)) &&
        result.has(tokens[i - 2].startOffset)
      )
        cue = 'coordinated';
    }
    if (cue !== null) result.set(token.startOffset, cue);
  }
  return result;
}

/** The cues that are a strong place of a name: a title or first name before, a genitive attribute, an epithet. After a bare preposition nouns are common, so the cue is weak. */
export const STRONG_CUES = Object.freeze(new Set(['title', 'pair', 'genitive', 'epithet']));

const NEIGHBOUR_ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüß';
// One cache per dictionary function (the WeakMap ends with the dictionary). Inside it, the least recently used word is dropped beyond this number of
// entries. A dropped word is computed again with the same answer, so the verdicts do not depend on the cache.
export const MAX_NEIGHBOUR_CACHE_ENTRIES = 4096;
const NEIGHBOUR_WORDS = new WeakMap();

/** The capitalised dictionary words one edit away (deletion, insertion, substitution, transposition). */
function capitalNeighbourWords(word, valid) {
  if (!NEIGHBOUR_WORDS.has(valid)) NEIGHBOUR_WORDS.set(valid, new Map());
  const cache = NEIGHBOUR_WORDS.get(valid); // keyed by the word as written: the answer leaves the word itself out
  if (cache.has(word)) {
    const cached = cache.get(word);
    cache.delete(word); // a hit becomes the most recently used entry (insertion order = least recently used first)
    cache.set(word, cached);
    return cached;
  }
  const base = lower(word);
  const found = new Set();
  const consider = (candidate) => {
    if (candidate.length < 2) return;
    const capital = capitalise(candidate);
    if (capital !== word && valid(capital)) found.add(capital);
  };
  if (base.length <= 24) {
    for (let i = 0; i <= base.length; i++) {
      if (i < base.length) {
        consider(base.slice(0, i) + base.slice(i + 1));
        for (const letter of NEIGHBOUR_ALPHABET)
          if (letter !== base[i]) consider(base.slice(0, i) + letter + base.slice(i + 1));
        if (i < base.length - 1 && base[i] !== base[i + 1])
          consider(base.slice(0, i) + base[i + 1] + base[i] + base.slice(i + 2));
      }
      for (const letter of NEIGHBOUR_ALPHABET) consider(base.slice(0, i) + letter + base.slice(i));
    }
  }
  const words = [...found];
  cache.set(word, words);
  if (cache.size > MAX_NEIGHBOUR_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  return words;
}

/** The word ends in a common noun of at least four letters (Hamerratsaal: Saal): a compound with a typo in its first part, not an invented name. */
function endsInCommonNoun(word, valid) {
  const base = lower(word.replace(/s$/u, ''));
  for (let from = 2; from <= base.length - 4; from++) {
    const tail = capitalise(base.slice(from));
    if (valid(tail) && !isNameEvidence(tail)) return true;
  }
  return false;
}

/** A name or a form of address (title noun): the only neighbour that makes a word in a strong place of a name a probable typo. */
function isNameOrTitle(word) {
  return isNameEvidence(word) || TITLES.has(lower(word));
}

/**
 * Typo protection: a capitalised dictionary word lies one edit away from the word (also from its stem without the genitive -s, and from the part before
 * the hyphen). Then the word is more likely a typo than a name.
 */
export function hasCapitalNeighbour(word, dictionary, { strong = false } = {}) {
  // ß and ss are the same sound: a word that is a dictionary word once ß is written ss (Prinzeßin) is a misspelled word, not a name.
  if (word.includes('ß')) {
    const ss = word.replace(/ß/gu, 'ss');
    if (dictionary.valid(ss) && (!strong || isNameOrTitle(ss))) return true;
  }
  const guard = capitalGuard(dictionary);
  const forms = [...new Set([word, word.split('-')[0], ...(/s$/u.test(word) ? [word.slice(0, -1)] : [])])].filter(
    (form) => form.length >= MIN_LENGTH && guard.hasValidNeighbour(form)
  );
  if (!strong || forms.some((form) => endsInCommonNoun(form, dictionary.valid))) return forms.length > 0;
  // In a strong place of a name only a neighbour that is itself a name or a form of address counts: a noun is then no likely reading.
  return forms.some((form) => capitalNeighbourWords(form, dictionary.valid).some(isNameOrTitle));
}
