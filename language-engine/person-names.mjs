// Package NAMES (stage B): person names accepted in the spelling path (Wikidata, CC0, source Q-W01; data in person-names-data.mjs).
//
// acceptedNameTokens(text, tokens, projectNames, guards) returns the start offsets of the tokens that count as a person name.
// The spelling provider then does not report them.
//   - Capitalised words of at least three letters only.
//   - Tier 1 is always accepted, also as a genitive (name + s; after s, ß, x, z with an apostrophe: Lukas', Max'); a genitive
//     only where the noun collision guard allows the automatic form (precedence below).
//   - Tier 2 (names one edit away from a frequent word) is accepted in a real name context only: after a title or a kinship
//     word, next to another name (first name + family name), after "heißt" or "namens"; or the name is a declared project name.
//     Neither a sentence start nor a genitive is a name context by itself: a noun typo stands at a sentence start just as often
//     (Adem stockte ihr), and a noun in the genitive looks like a Saxon name genitive (Das Nest Alders, Alders Schrei).
//   - A genitive counts only before a following word of the same sentence (genitive attribute), not at the end.
//   - Acceptance depends on the local neighbourhood only, never on how often a word occurs in the text: the live underlining checks single
//     paragraphs and the full check (F7) checks whole scenes, and both must decide alike (RK24j; a repetition rule made them differ).
//   - GENRE-2: an unknown capitalised stem that stands in the same paragraph beside its genitive (Dubslav ... Dubslavs Pferd) makes the genitive a
//     name genitive, when the stem has no valid neighbour (typo-neighbour.mjs). The evidence is the paragraph, so the
//     live check and the full check decide alike; the stem itself stays as it is.
//   - A derivation with an apostrophe (name + ’sche, ’schen, ’scher, ’sches, ’schem; Regelwerk 2024 § 62, § 80 (2)) of a tier 1 or known name
//     is accepted like the name itself.
//   - Lower-case derivations (darwinsche) and names the spelling checker already knows stay untouched; no suggestions are produced.
//
// Precedence (three classes of forms; the more specific one wins):
//   1. An explicitly confirmed form (the author listed it, or a lexicon entry): accepted before this module runs
//      (lexicon / project overlay), so a collision guard never takes it away. A form that is explicit AND was dropped as an
//      automatic form of another rule is not blocked (blockedForms excludes the overlay's exact set).
//   2. A name recognised independently of the project (Wikidata tiers): its base form is accepted as the tiers say.
//   3. An automatically formed form (a genitive: name + s, from a declared project name or from a recognised name) is accepted
//      only if the noun collision guard allows it. Two checks, both authoritative: the form was dropped by the project
//      overlay (blockedForms), or the speller reports a frequent noun one edit away (genitiveCollision).
//      A dropped automatic form is never released again by this module.
import * as data from './person-names-data.mjs';
import { parseNameAdjective } from './orthos/name-adjective.mjs';

const TIER1 = data.NAMES_TIER1 ?? new Set();
const TIER2 = data.NAMES_TIER2 ?? new Set();
const KNOWN = data.NAMES_KNOWN ?? new Set();
const KNOWN_WORDS = data.NAMES_KNOWN_WORDS ?? new Set();

export const TITLES = new Set([
  'herr',
  'herrn',
  'frau',
  'fräulein',
  'dr',
  'doktor',
  'prof',
  'professor',
  'kommissar',
  'kommissarin',
  'hauptmann',
  'oberst',
  'general',
  'graf',
  'gräfin',
  'baron',
  'baronin',
  'lord',
  'lady',
  'sir',
  'pater',
  'bruder',
  'schwester',
  'onkel',
  'tante',
  'opa',
  'oma',
  'kapitän',
  'major',
  'leutnant',
  'inspektor',
  'kaiser',
  'könig',
  'königin',
  'prinz',
  'prinzessin',
  'fürst',
  'herzog',
  'ritter',
  'meister',
  'pastor',
  'pfarrer',
  'sankt',
  'sr',
  'hr',
  'fr',
  'chef',
  'kollege',
  'kollegin',
  'freund',
  'freundin',
  'nachbar',
  'nachbarin',
  'cousin',
  'cousine',
  'neffe',
  'nichte',
  'enkel',
  'enkelin',
]);
const NAMING_WORDS = new Set(['heißt', 'hieß', 'heißen', 'hießen', 'namens', 'genannt', 'nennt', 'nannte', 'name']);
// Determinatives that open a noun phrase in the genitive (or any case before a genitive attribute). A word with -s after one of them is a
// nominal genitive (des Alders = of the Adler), never a Saxon genitive of a person name (Emres Haus).
export const GENITIVE_DETERMINATIVES = new Set([
  'des',
  'eines',
  'dieses',
  'jenes',
  'seines',
  'ihres',
  'unseres',
  'meines',
  'deines',
  'eures',
  'welches',
  'solches',
  'jedes',
  'manches',
  'keines',
  'der',
  'dieser',
  'jener',
  'seiner',
  'ihrer',
  'unserer',
  'meiner',
  'deiner',
  'einer',
  'keiner',
  'euer',
  'welcher',
  'solcher',
  'jeder',
  'mancher',
  'aller',
  'beider',
  'dessen',
  'deren',
]);
const SENTENCE_END = /[.!?…:]/u;
const LETTER = /\p{L}/u;
const HAS_UPPER_START = /^\p{Lu}/u;

function isName(word, includeTier2) {
  return TIER1.has(word) || KNOWN.has(word) || (includeTier2 && TIER2.has(word));
}

// Evidence for a person name next to a tier 2 word: a tier 1 name, or a known name that is not also an ordinary word (Anna yes;
// Aber, Das, Von, Acker no). Tier 2 names are no evidence for each other (two typos do not make a name).
export function isNameEvidence(word) {
  return TIER1.has(word) || (KNOWN.has(word) && !KNOWN_WORDS.has(word));
}

// A determinative directly before the word, possibly with lower-case adjectives in between (des Alders, des großen Alders, seines alten Alders).
function determinativeBefore(text, tokens, index) {
  let current = tokens[index];
  for (let step = 0; step < 3 && index - step - 1 >= 0; step++) {
    const previous = tokens[index - step - 1];
    if (!/^[  ,]*$/u.test(text.slice(previous.endOffset, current.startOffset))) return false;
    const lower = previous.word.toLowerCase();
    if (GENITIVE_DETERMINATIVES.has(lower)) return true;
    if (previous.word !== lower) return false; // a capitalised word ends the noun phrase walk
    current = previous;
  }
  return false;
}

// Base forms of a word: the word itself, the genitive in -s, and the genitive with an apostrophe after a sibilant.
function baseForms(word, apostropheFollows) {
  const forms = [{ name: word, genitive: false }];
  if (word.endsWith('s') && !/(?:ss|ß|x|z)s$/u.test(word) && word.length >= 4) {
    forms.push({ name: word.slice(0, -1), genitive: true });
  }
  if (apostropheFollows && /[sßxz]$/u.test(word)) forms.push({ name: word, genitive: true });
  return forms;
}

// GENRE-2: another token with the same word in the same paragraph (no line break between the two tokens).
function sameParagraphHas(text, tokens, index, word) {
  for (const step of [-1, 1]) {
    for (let j = index + step; j >= 0 && j < tokens.length; j += step) {
      const [left, right] = step < 0 ? [tokens[j], tokens[j - step]] : [tokens[j - step], tokens[j]];
      if (text.slice(left.endOffset, right.startOffset).includes('\n')) break;
      if (tokens[j].word === word) return true;
    }
  }
  return false;
}

function onlySpaces(text, from, to) {
  return text
    .slice(from, to)
    .split('')
    .every((c) => c === ' ' || c === ' ');
}

/**
 * Start offsets of the tokens that count as a person name.
 * tokens: output of tokenizeWords(text); projectNames: optional set of declared project names.
 * guards (optional): blockedForms is the set of automatic forms the project overlay dropped (and nobody confirmed explicitly);
 * genitiveCollision(form) returns the colliding frequent noun or null (speller guard with nounOnly). Neither is needed
 * for tier-1 base forms; both only apply to a genitive (precedence class 3 above).
 * isUnknown(word) / hasValidNeighbour(word) (GENRE-2): the dictionary does not know the word / a valid word lies one edit away.
 */
export function acceptedNameTokens(
  text,
  tokens,
  projectNames = null,
  { blockedForms = null, genitiveCollision = null, isUnknown = null, hasValidNeighbour = null } = {}
) {
  const accepted = new Set();
  const collisionCache = new Map();
  const genitiveBlocked = (form) => {
    if (blockedForms?.has(form)) return true;
    if (typeof genitiveCollision !== 'function') return false;
    if (!collisionCache.has(form)) collisionCache.set(form, Boolean(genitiveCollision(form)));
    return collisionCache.get(form);
  };
  const count = tokens.length;
  for (let i = 0; i < count; i++) {
    const token = tokens[i];
    const word = token.word;
    if (word.length < 3 || !HAS_UPPER_START.test(word)) continue;
    const parts = word.split('-');
    const nextChar = text[token.endOffset];
    const apostropheFollows = nextChar === "'" || nextChar === '’';
    // Compound first name (Anna-Lena): all parts are tier 1 or known names.
    if (parts.length > 1) {
      if (parts.every((part) => part.length >= 2 && HAS_UPPER_START.test(part) && isName(part, false)))
        accepted.add(token.startOffset);
      continue;
    }
    // Derivation with an apostrophe (Regelwerk 2024 § 62, § 80 (2)): listed name + apostrophe + -sch + adjective ending. Tier 1 and known names
    // only: a tier 2 word needs a name context, and the derivation is none. The reader gives stems of at least three letters only.
    const derivation = parseNameAdjective(word);
    if (derivation !== null && isName(derivation.stem, false)) accepted.add(token.startOffset);
    if (/['’]/u.test(word)) continue;
    const previous = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < count ? tokens[i + 1] : null;
    const directlyAfter = previous && onlySpaces(text, previous.endOffset, token.startOffset) ? previous.word : null;
    const directlyBefore = next && onlySpaces(text, token.endOffset, next.startOffset) ? next.word : null;
    const wordFollowsInSentence =
      next && !SENTENCE_END.test(text.slice(token.endOffset, next.startOffset)) && LETTER.test(next.word[0]);
    for (const { name, genitive } of baseForms(word, apostropheFollows)) {
      if (genitive && !wordFollowsInSentence) continue;
      // After a determinative it is a nominal genitive (des Alders), not a Saxon genitive of a name: no name reading in any tier.
      if (genitive && name !== word && determinativeBefore(text, tokens, i)) continue;
      // An automatic genitive form: the word as written (Mias) for name + s; with the apostrophe (Lukas') it is the base itself.
      if (genitive && name !== word && genitiveBlocked(word)) continue;
      if (genitive && name === word && (blockedForms?.has(`${word}'`) || blockedForms?.has(`${word}’`))) continue;
      if (TIER1.has(name)) {
        accepted.add(token.startOffset);
        break;
      }
      // Declared project names: the genitive counts before a following word. The collision check above already ran, so a form
      // the guard dropped is not accepted again here.
      if (genitive && projectNames?.has(name)) {
        accepted.add(token.startOffset);
        break;
      }
      // GENRE-2: unknown stem beside its genitive in the same paragraph (both guards must be available).
      // Cheap tests first (the neighbour guard is the expensive one): length, evidence in the paragraph, then the dictionary. The guard looks at the stem
      // only: a typo of a word shows at the stem, and the genitive form adds nothing the stem does not already tell.
      if (
        genitive &&
        name !== word &&
        name.length >= 4 &&
        typeof isUnknown === 'function' &&
        typeof hasValidNeighbour === 'function' &&
        sameParagraphHas(text, tokens, i, name) &&
        isUnknown(name) &&
        isUnknown(word) &&
        !hasValidNeighbour(name)
      ) {
        accepted.add(token.startOffset);
        break;
      }
      if (!TIER2.has(name)) continue;
      // Tier 2: name context.
      let context = false;
      if (directlyAfter !== null) {
        const lower = directlyAfter.toLowerCase();
        if (TITLES.has(lower.replace(/\.$/u, '')) || NAMING_WORDS.has(lower)) context = true;
        if (
          !context &&
          HAS_UPPER_START.test(directlyAfter) &&
          (isNameEvidence(directlyAfter) || isNameEvidence(directlyAfter.replace(/s$/u, '')))
        )
          context = true;
      }
      if (
        !context &&
        directlyBefore !== null &&
        HAS_UPPER_START.test(directlyBefore) &&
        (isNameEvidence(directlyBefore) || isNameEvidence(directlyBefore.replace(/s$/u, '')))
      ) {
        context = true;
      }
      // No context from the genitive itself: the genitive of a tier 2 word (Alders, Aleids) is as often a noun in the genitive as a name.
      if (context) {
        accepted.add(token.startOffset);
        break;
      }
    }
  }
  return accepted;
}
