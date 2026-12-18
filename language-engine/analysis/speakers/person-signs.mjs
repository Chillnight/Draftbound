// Signs that a stretch of text names or addresses a person (package M3-2, rework 1 and 2): the common test of the rules P and W of the stage
// "heuristic". A pronoun in a tag can stand for a person that the directory does not know ("Dann kam die Wirtin herein.", "Annas Mutter
// trat ein.", "Tante Ilse sah auf.", "Zwei Frauen kamen.", "Niemand sagte etwas."), and a reading that ignores such a person names the
// wrong one. So the rules do not look for more and more patterns of such a person; they accept a stretch only when it has NO sign at all
// that it could name another person (precision before recall, in doubt `unknown`). Closed classes only (articles, possessives,
// demonstratives, indefinite pronouns, prepositions with an article), no lexicon, no list of words from cases.
//
// A sign is:
//   - `group`          an article, a possessive, a demonstrative or an indefinite determiner and a noun behind it ("die Wirtin", "ihre Mutter",
//                      "diese Frau", "keine Frau"); an article counts only in a case and gender that can fit the pronoun (`genus`: die, der and
//                      eine for "sie" and, because a girl or a child is neuter, also das, dem, des and ein; der, den, dem and ein for "er";
//                      the neuter forms for "es"); without a `genus` every article counts. Possessives, demonstratives and indefinite
//                      determiners count for every pronoun. A preposition that holds an article counts like the article ("zur" like "der",
//                      "zum" like "dem"); the contractions of "das" (ans, ins, aufs, durchs, fürs, ums ...) count for every pronoun, because a
//                      child or a girl is neuter (rework 2);
//   - `lowercase-group` (rework 2) a determiner that counts, and a lower case word behind it (up to three) that is no function word and has no noun
//                      behind it: the noun is missing because the word is itself the noun ("die andere", "der eine", "die jüngere");
//   - `standalone`     (rework 2) a form of "ein" or "kein" that stands for a person by itself ("einer kam", "eine nickte", "keine"); the bare
//                      "ein" is a verb particle ("trat ein") and never counts, a form with a noun behind it is a `group`;
//   - `bare-capital`   a capitalised word in the middle of a sentence that has no article in front of it: a name, a title, a family word
//                      ("Tante Ilse", "Frau Hartmann", "Mutter") or a number and a noun ("Zwei Frauen");
//   - `initial-capital` the first word of a sentence that is neither a function word nor an article ("Mutter kam herein.", "Plötzlich ..."): it
//                      can be a noun that names a person, and nothing tells it from an adverb;
//   - `indefinite`     an indefinite pronoun for persons (niemand, jemand, alle, jeder ...);
//   - `pronoun`        a personal pronoun of the same kind as the one the rule looks for (`forms`): "ihn", "ihm" for "er", "sie", "ihr" for "sie".
// What the caller names as its own persons (`exempt`: the ranges of the characters that may be named) is never a sign.
//
// `thirdPersonAddress` finds the address of a person in speech by its shape (a capitalised word or a run of two or three, next to a comma and
// at the start or the end of a clause: "Hedda, komm", "Komm, Hedda!", "Danke, Herr Brandes."), so that rule W knows a third person
// that is spoken to and not named in the directory.

import { FUNCTION_WORD_CLASSES, FUNCTION_WORDS_DE } from '../function-words.mjs';

const set = (list) => new Set(list.split(' '));
const SIE_ARTICLES = set('die der eine einer das dem des ein einem eines keine keiner kein keinem keines');
const ER_ARTICLES = set('der den dem des ein einen einem eines das kein keinen keinem keines');
const ES_ARTICLES = set('das dem des ein einem eines kein keinem keines');
const ARTICLES_FOR = Object.freeze({ sie: SIE_ARTICLES, er: ER_ARTICLES, es: ES_ARTICLES });
const ALL_ARTICLES = new Set([...SIE_ARTICLES, ...ER_ARTICLES, ...ES_ARTICLES]);
const POSSESSIVES = set(FUNCTION_WORD_CLASSES.possessivePronouns);
const DEMONSTRATIVES = set(FUNCTION_WORD_CLASSES.demonstratives);
const MASCULINE_NEUTER_CONTRACTIONS = set('am im zum vom beim');
/** Forms of "ein" and "kein" that stand for a person by themselves; "ein" and "kein" alone are verb particles or determiners only. */
const STANDALONE = set('eine einer eines einen einem keine keiner keines keinen keinem');
const FEMININE_CONTRACTIONS = set('zur');
const NEUTER_CONTRACTIONS = set('ans ins aufs ums fürs durchs übers unters vors hinters');
const INDEFINITE = set(
  'jemand jemanden jemandem niemand niemanden niemandem alle jede jeder jedes jeden jedem manche mancher manchen beide beiden einige einiger einigen viele vielen wenige wenigen irgendwer irgendjemand'
);
/** The personal pronouns that can stand for another person of the same kind as the one the rule looks for. */
export const PERSONAL_FORMS = Object.freeze({ sie: set('sie ihr'), er: set('er ihn ihm'), es: set('es ihm') });

const WORD = /[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*(?:['’][\p{L}\p{M}]+)*/gu;
const MAX_ADJECTIVES = 3;
const SENTENCE_MARKS = '.!?…:»«„“”"\'’‘›‹';

const fold = (word) => word.normalize('NFC').toLocaleLowerCase('de');

/** @returns {'block'|'allow'|null} what a word is as a determiner for a pronoun: it counts (`block`), it cannot fit (`allow`), it is none (`null`). */
function determinerKind(word, genus) {
  if (POSSESSIVES.has(word) || DEMONSTRATIVES.has(word) || INDEFINITE.has(word)) return 'block';
  if (ALL_ARTICLES.has(word)) return genus === null || ARTICLES_FOR[genus].has(word) ? 'block' : 'allow';
  if (MASCULINE_NEUTER_CONTRACTIONS.has(word) || NEUTER_CONTRACTIONS.has(word)) return 'block';
  if (FEMININE_CONTRACTIONS.has(word)) return genus === 'er' || genus === 'es' ? 'allow' : 'block';
  return null;
}

const isContraction = (word) =>
  MASCULINE_NEUTER_CONTRACTIONS.has(word) || FEMININE_CONTRACTIONS.has(word) || NEUTER_CONTRACTIONS.has(word);

/**
 * Whether a noun stands behind the word at `k`: up to MAX_ADJECTIVES lower case words that are no function words, only blanks between, and then a
 * capitalised word. A word that is no noun group's head but stands alone has no such noun.
 */
function nounFollows(text, tokens, k) {
  let at = k;
  for (let steps = 0; steps <= MAX_ADJECTIVES; steps++) {
    const next = tokens[at + 1];
    if (next === undefined || !/^[ 	]*$/u.test(text.slice(tokens[at].end, next.start))) return false;
    if (next.capital) return true;
    if (FUNCTION_WORDS_DE.has(next.lower)) return false;
    at++;
  }
  return false;
}

/** Whether a lower case word that is no function word stands directly behind the word at `k` (blanks only between). */
function lowercaseWordFollows(text, tokens, k) {
  const next = tokens[k + 1];
  return (
    next !== undefined &&
    !next.capital &&
    !FUNCTION_WORDS_DE.has(next.lower) &&
    /^[ 	]*$/u.test(text.slice(tokens[k].end, next.start))
  );
}

/** Whether a lower case word is an article, a possessive, a demonstrative or an indefinite determiner (in any case and gender). */
export const isDeterminerWord = (word) => determinerKind(word, null) !== null;

/** The words of a range with their offsets. */
function tokensIn(text, from, to) {
  const part = text.slice(from, to);
  const tokens = [];
  WORD.lastIndex = 0;
  for (let match = WORD.exec(part); match !== null; match = WORD.exec(part)) {
    tokens.push({
      start: from + match.index,
      end: from + match.index + match[0].length,
      capital: /^\p{Lu}/u.test(match[0]),
      lower: fold(match[0]),
    });
  }
  return tokens;
}

/** Whether a word starts a sentence: it is the first in the range, behind a line break or a sentence mark (or the mark of a quotation). */
function startsSentence(text, from, start) {
  let at = start - 1;
  while (at >= from && (text[at] === ' ' || text[at] === '\t')) at--;
  return at < from || text[at] === '\n' || SENTENCE_MARKS.includes(text[at]);
}

/**
 * The first sign in a stretch of text that it names or addresses a person, or `null`.
 * @param {string} text
 * @param {number} from
 * @param {number} to
 * @param {{genus?:'er'|'sie'|'es'|null, exempt?:(start:number,end:number)=>boolean, forms?:ReadonlySet<string>|null}} [options]
 *   `genus`: the pronoun the caller looks for (`null`: any); `exempt`: words that are the caller's own persons; `forms`: personal pronouns that count
 * @returns {string|null} the kind of the sign
 */
export function personSign(text, from, to, { genus = null, exempt = () => false, forms = null } = {}) {
  const tokens = tokensIn(text, from, to);
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k];
    if (exempt(token.start, token.end)) continue;
    if (INDEFINITE.has(token.lower)) return 'indefinite';
    if (forms?.has(token.lower)) return 'pronoun';
    // A form of "ein" or "kein" that stands for a person by itself, and a determiner whose noun is a lower case word ("die andere").
    if (STANDALONE.has(token.lower) && !nounFollows(text, tokens, k)) return 'standalone';
    if (
      !isContraction(token.lower) &&
      determinerKind(token.lower, genus) === 'block' &&
      lowercaseWordFollows(text, tokens, k) &&
      !nounFollows(text, tokens, k)
    )
      return 'lowercase-group';
    if (!token.capital) continue;
    if (startsSentence(text, from, token.start)) {
      if (FUNCTION_WORDS_DE.has(token.lower) || determinerKind(token.lower, genus) !== null) continue;
      return 'initial-capital';
    }
    // The determiner of the group: the closest word in front of the noun that is one, over a few adjectives, never over a mark or a function word.
    let kind = null;
    for (let back = k - 1, steps = 0; back >= 0 && steps <= MAX_ADJECTIVES; back--, steps++) {
      const before = tokens[back];
      if (!/^[ \t]*$/u.test(text.slice(before.end, tokens[back + 1].start))) break;
      kind = determinerKind(before.lower, genus);
      if (kind !== null) break;
      if (before.capital || FUNCTION_WORDS_DE.has(before.lower)) break;
    }
    if (kind === null) return 'bare-capital';
    if (kind === 'block') return 'group';
  }
  return null;
}

/**
 * Whether speech holds the address of a person by its shape: a run of one to three capitalised words with a comma next to it, at the start or the
 * end of a clause ("Hedda, komm.", "Komm, Hedda!", "Ja, Herr Brandes, gern."). A run of function words alone ("Ja,", "Nein,") is no address.
 */
export function thirdPersonAddress(text, from, to, exempt = () => false) {
  const tokens = tokensIn(text, from, to);
  for (let k = 0; k < tokens.length; k++) {
    if (!tokens[k].capital) continue;
    let end = k;
    while (
      end + 1 < tokens.length &&
      end - k < 2 &&
      tokens[end + 1].capital &&
      /^[ \t]+$/u.test(text.slice(tokens[end].end, tokens[end + 1].start))
    )
      end++;
    const run = tokens.slice(k, end + 1);
    const before = text.slice(from, run[0].start).trimEnd();
    const after = text.slice(run[run.length - 1].end, to).trimStart();
    const commaBefore = before.endsWith(',');
    const commaAfter = after.startsWith(',');
    const atStart = before === '';
    const atEnd = after === '' || /^[!?.…]/u.test(after);
    if (exempt(run[0].start, run[run.length - 1].end)) {
      k = end;
      continue;
    }
    const functionRun = run.every((token) => FUNCTION_WORDS_DE.has(token.lower));
    if (!functionRun && ((atStart && commaAfter) || (commaBefore && (atEnd || commaAfter)))) return true;
    k = end;
  }
  return false;
}
