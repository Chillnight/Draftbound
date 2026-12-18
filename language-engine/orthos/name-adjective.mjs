// Adjectives derived from a personal name with -sch (Amtliches Regelwerk 2024, § 62 and § 80 (2)).
// Two spellings are regular: lower case without apostrophe ("mustersche Methode"), or the capitalised name with an apostrophe that marks the end of
// the name ("Muster’sche Methode"). This module only reads the form of the second spelling; whether the stem is a name is decided by the caller
// (dictionary, project words, name lists). PURE: no data, no I/O.

// Closed class: the inflection endings of an attributive adjective after -sch (-sche, -schen, -scher, -sches, -schem).
const NAME_ADJECTIVE = /^(\p{Lu}[\p{L}\p{M}]*)(['’])sch(e|en|er|es|em)$/u;
// A name stem has at least this many letters. A single letter or two ("B", "Mr") is an initial or an abbreviation, not a name written out.
const MIN_STEM_LETTERS = 3;
const LETTER = /\p{L}/gu;
const LOWER_CASE_LETTER = /\p{Ll}/u;

/**
 * Reads "<Stem>’sch<ending>": a stem that begins with a capital letter and holds letters only, one apostrophe (’ or '), "sch" and an ending of the
 * closed class. The stem has the shape of a name written out: at least three letters, and not capital letters only ("UV" is an abbreviation).
 * @param {string} word
 * @returns {{ stem: string, apostrophe: string, ending: string } | null} null for every other form.
 */
export function parseNameAdjective(word) {
  const match = NAME_ADJECTIVE.exec(String(word));
  if (match === null) return null;
  const stem = match[1];
  if ((stem.match(LETTER) ?? []).length < MIN_STEM_LETTERS || !LOWER_CASE_LETTER.test(stem)) return null;
  return { stem, apostrophe: match[2], ending: match[3] };
}

/**
 * The other regular spelling of "<Stem>’sch<ending>": without apostrophe and with a lower-case first letter ("Muster’sche" gives "mustersche").
 * @param {string} word
 * @returns {string | null} null when the word is no such form.
 */
export function lowerCaseNameAdjective(word) {
  const parsed = parseNameAdjective(word);
  if (parsed === null) return null;
  const head = String.fromCodePoint(parsed.stem.codePointAt(0));
  return `${head.toLowerCase()}${parsed.stem.slice(head.length)}sch${parsed.ending}`;
}
