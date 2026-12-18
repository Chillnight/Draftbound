// Norm reference shown in a message: the one validation of the bracket the author sees.
// A rule's `normShort` reaches the message only in one of three closed forms, and only if every place it names is in
// the data module data/norm-references.mjs (generated from the official text):
//   F1  "RW 2024 § n", optionally "(k)", "(k.m)", " E k" or " Hinweis"; several places joined by ", "
//       (for example "RW 2024 § 73 E1" or "RW 2024 § 55, § 56(3)");
//   F2  "RW 2024 Wörterverzeichnis „word“", several entries joined by ", "; English: "RW 2024 word list “word”";
//   F3  "grammis: <page title>", several titles joined by ", ", each a page listed with URL and date of reading
//       (no listed title contains ", ").
// Anything else (other sources, labels, internal marks, a place the Regelwerk does not have) shows no bracket: the
// result is null, and there is no fallback to `normRef`.
import { GRAMMIS_PAGES, RULEBOOK_PLACES, WORD_LIST_ENTRIES } from './data/norm-references.mjs';

const RULEBOOK_PREFIX = 'RW 2024 ';
const WORD_LIST_PREFIX = 'RW 2024 Wörterverzeichnis ';
const WORD_LIST_PREFIX_EN = 'RW 2024 word list ';
const GRAMMIS_PREFIX = 'grammis: ';
const SEPARATOR = ', ';
const QUOTED_WORD = /^„([^„“”]+)“$/u;

// Lookups built once at module load; a call only splits the short string and looks its parts up.
const PLACES = new Set(RULEBOOK_PLACES.map(([place]) => place));
const WORDS = new Set(WORD_LIST_ENTRIES.map(([word]) => word));
const GRAMMIS_TITLES = new Set(GRAMMIS_PAGES.map((page) => page.title));

function rulebookReference(text) {
  const places = text.slice(RULEBOOK_PREFIX.length).split(SEPARATOR);
  return places.every((place) => PLACES.has(place)) ? Object.freeze({ de: text, en: text }) : null;
}

function wordListReference(text) {
  const words = [];
  for (const part of text.slice(WORD_LIST_PREFIX.length).split(SEPARATOR)) {
    const word = part.match(QUOTED_WORD)?.[1];
    if (!word || !WORDS.has(word)) return null;
    words.push(word);
  }
  return Object.freeze({ de: text, en: `${WORD_LIST_PREFIX_EN}${words.map((word) => `“${word}”`).join(SEPARATOR)}` });
}

function grammisReference(text) {
  const titles = text.slice(GRAMMIS_PREFIX.length).split(SEPARATOR);
  return titles.every((title) => GRAMMIS_TITLES.has(title)) ? Object.freeze({ de: text, en: text }) : null;
}

/**
 * Displayable norm reference of a rule.
 * @param {unknown} normShort the rule's `normShort` field
 * @returns {Readonly<{de: string, en: string}> | null} the bracket text per message language, or null (no bracket)
 */
export function displayNormReference(normShort) {
  if (typeof normShort !== 'string') return null;
  if (normShort.startsWith(WORD_LIST_PREFIX)) return wordListReference(normShort);
  if (normShort.startsWith(RULEBOOK_PREFIX)) return rulebookReference(normShort);
  if (normShort.startsWith(GRAMMIS_PREFIX)) return grammisReference(normShort);
  return null;
}
