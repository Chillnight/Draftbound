// Mentions of characters in a scene text (package M3-2): where the text names a character of the directory, so that the heuristic stage can say
// who is mentioned in a window. Pure, browser-safe, no lexicon: a mention is a word or a group of up to four words that the directory knows
// (name, alias, listed form, part of a title), found through `directory.lookup`.
//
// What counts:
//   - a single word only when it is capitalised (a name or a noun); a group of words when it has a capitalised word ("der Hauptmann");
//   - the words of a group are separated by blanks only, never by a mark or a line break;
//   - a surface the directory knows only as a genitive ("Annas") is a mention (the genitive stays out of `subjectIds`) but never a subject;
//   - a capitalised word that is the inflected form of a surface ("den Advokaten" for the alias "der Advokat": ending -n, -en, -s, -es, -e)
//     is a mention too, marked `inflected`. It is found only to forbid a decision, never to support one: a reading that the stage cannot
//     confirm is no reading (precision before recall).
// The result is made once for the whole text and asked by ranges; nothing is stored between texts. A small index of the words that surfaces
// start and end with (`buildMentionIndex`, made once with the directory) keeps the directory from being asked about every word of a novel.

import { foldForm } from '../scene-indexer.mjs';

const WORD = /[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*(?:['’][\p{L}\p{M}]+)*/gu;
const UPPER = /^\p{Lu}/u;
const INFLECTION_ENDINGS = ['en', 'es', 'n', 's', 'e'];
const NOMINATIVE_ARTICLES = ['der', 'die', 'das'];
const MAX_WORDS = 4;
const MIN_INFLECTED_LENGTH = 5;
const SIBILANT_END = /[sßxz]$/u;

/**
 * @typedef {Object} Mention
 * @property {number} start
 * @property {number} end exclusive
 * @property {readonly string[]} ids the world ids of all candidates, ascending
 * @property {readonly string[]} subjectIds the candidates that can be a subject here (no genitive, not inflected), ascending
 * @property {boolean} inflected found through the stem of an inflected form: it blocks, it never supports
 */
/** @typedef {{first:ReadonlySet<string>, last:ReadonlySet<string>, firstKeys:ReadonlySet<number>, lastKeys:ReadonlySet<number>}} MentionIndex */

/**
 * The words that a surface of the directory can start or end with (folded; the genitive forms of a word are in as well), so that a text word that
 * is none of them is never looked up.
 * @param {import('./character-directory.mjs').CharacterDirectory} directory
 * @returns {MentionIndex}
 */
export function buildMentionIndex(directory) {
  const first = new Set();
  const last = new Set();
  const firstKeys = new Set();
  const lastKeys = new Set();
  const addForms = (set, keys, word) => {
    for (const form of [word, SIBILANT_END.test(word) ? `${word}'` : `${word}s`, `${word}'s`]) {
      set.add(form);
      const key = prefilterKey(form, 0, form.length);
      if (key >= 0) keys.add(key);
    }
  };
  for (const character of directory.characters) {
    for (const surface of [character.name, ...character.aliases, ...character.forms, ...character.parts]) {
      const written = surface.match(WORD) ?? [];
      if (written.length === 0) continue;
      const folded = written.map((word) => foldForm(word));
      addForms(first, firstKeys, folded[0]);
      addForms(last, lastKeys, folded[folded.length - 1]);
    }
  }
  return { first, last, firstKeys, lastKeys };
}

/**
 * A number for the first letter and the length of a word, so that most words of a text are told from the words of the surfaces without making
 * a string of them: -1 when the word has a letter outside ASCII (it is always looked at; its folded form may differ in length).
 */
function prefilterKey(text, start, end) {
  let code = text.charCodeAt(start);
  for (let k = start; k < end; k++) if (text.charCodeAt(k) > 127) return -1;
  if (code >= 65 && code <= 90) code += 32;
  return code * 256 + Math.min(end - start, 255);
}

const idsOf = (candidates) => [...new Set(candidates.map((candidate) => candidate.worldId))].sort();

/** The candidates of a directory lookup that can be a subject: not a genitive. */
const subjectIdsOf = (candidates) => idsOf(candidates.filter((candidate) => candidate.inflection !== 'genitive'));

/**
 * The inflected-form lookups of one capitalised word: the word without an ending, alone and behind each nominative article.
 * @returns {import('./character-directory.mjs').SpeakerCandidate[]}
 */
function inflectedCandidates(directory, index, word) {
  const found = [];
  if (word.length < MIN_INFLECTED_LENGTH) return found;
  for (const ending of INFLECTION_ENDINGS) {
    if (!word.endsWith(ending)) continue;
    const stem = word.slice(0, -ending.length);
    if (!index.last.has(stem)) continue;
    for (const surface of [stem, ...NOMINATIVE_ARTICLES.map((article) => `${article} ${stem}`)])
      found.push(...directory.lookup(surface).candidates);
  }
  return found;
}

/** Whether a word with this prefilter key can be an inflected form of a last word of a surface (the key of the stem is in the index). */
function mayBeInflected(index, key) {
  if (key < 0) return true;
  const code = Math.floor(key / 256);
  const length = key % 256;
  if (length < MIN_INFLECTED_LENGTH) return false;
  return index.lastKeys.has(code * 256 + length - 1) || index.lastKeys.has(code * 256 + length - 2);
}

/**
 * All mentions of the characters in a text, ascending and disjoint.
 * @param {import('./character-directory.mjs').CharacterDirectory} directory
 * @param {MentionIndex} index
 * @param {string} text
 * @returns {Mention[]}
 */
export function findMentions(directory, index, text) {
  const starts = [];
  const ends = [];
  WORD.lastIndex = 0;
  for (let match = WORD.exec(text); match !== null; match = WORD.exec(text)) {
    starts.push(match.index);
    ends.push(match.index + match[0].length);
  }
  const written = (k) => text.slice(starts[k], ends[k]);
  const mentions = [];
  for (let at = 0; at < starts.length; at++) {
    const capital = UPPER.test(text[starts[at]]);
    let hit = null;
    const key = prefilterKey(text, starts[at], ends[at]);
    // A lower case word is its own folded form.
    const startsSurface =
      (key < 0 || index.firstKeys.has(key)) && index.first.has(capital ? foldForm(written(at)) : written(at));
    if (startsSurface) {
      for (let n = Math.min(MAX_WORDS, starts.length - at); n >= 1 && hit === null; n--) {
        const lastWord = at + n - 1;
        let anyCapital = capital;
        let joined = true;
        for (let k = at + 1; k <= lastWord && joined; k++) {
          anyCapital ||= UPPER.test(text[starts[k]]);
          for (let c = ends[k - 1]; c < starts[k]; c++) if (text[c] !== ' ' && text[c] !== '\t') joined = false;
        }
        if (!joined || !anyCapital || (n === 1 && !capital)) continue;
        const lastKey = prefilterKey(text, starts[lastWord], ends[lastWord]);
        if (lastKey >= 0 && !index.lastKeys.has(lastKey)) continue;
        if (!index.last.has(foldForm(written(lastWord)))) continue;
        const { candidates } = directory.lookup(text.slice(starts[at], ends[lastWord]));
        if (candidates.length > 0) hit = { end: ends[lastWord], words: n, candidates, inflected: false };
      }
    }
    if (hit === null && capital && mayBeInflected(index, key)) {
      const candidates = inflectedCandidates(directory, index, foldForm(written(at)));
      if (candidates.length > 0) hit = { end: ends[at], words: 1, candidates, inflected: true };
    }
    if (hit === null) continue;
    mentions.push({
      start: starts[at],
      end: hit.end,
      ids: idsOf(hit.candidates),
      subjectIds: hit.inflected ? [] : subjectIdsOf(hit.candidates),
      inflected: hit.inflected,
    });
    at += hit.words - 1;
  }
  return mentions;
}

/** The index of the first entry (mention or region) that ends behind `offset`; the entries are ascending and disjoint. */
export function firstEndingAfter(mentions, offset) {
  let low = 0;
  let high = mentions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (mentions[mid].end > offset) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * The mentions that start inside a range.
 * @param {Mention[]} mentions
 * @returns {Mention[]}
 */
export function mentionsBetween(mentions, from, to) {
  const found = [];
  for (let k = firstEndingAfter(mentions, from); k < mentions.length && mentions[k].start < to; k++) {
    if (mentions[k].start >= from) found.push(mentions[k]);
  }
  return found;
}

/** Whether any mention overlaps the range. */
export function mentionOverlaps(mentions, from, to) {
  const k = firstEndingAfter(mentions, from);
  return k < mentions.length && mentions[k].start < to;
}
