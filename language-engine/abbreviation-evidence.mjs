// FEHLALARM-RK24N / RK24o: abbreviation evidence for the Orthos grammar core (ORTHO-0001) and for the other checks that follow the context decision.
// A capitalised word of at most six letters that is directly followed by a full stop and then by a lower case word ("Insp. des Reviers", "Vors. der
// Kommission") is an abbreviation when the spelling dictionary knows neither the word nor its lower case form but knows longer words that begin with it
// (Insp -> Inspektor, Vors -> Vorsitzender). A short name the dictionary lacks has no such continuation, so it stays a sentence end. The same holds for an
// unpronounceable shape (Hptm, Kdt, Uffz: no vowel at all, or a consonant cluster of four at the end of a word of at most eight letters) that the
// dictionary does not know. The core applies this shape rule itself; since RK24o the evidence has it too, so that the speller and the legacy
// sentence-start hint see the same abbreviations as the core. The spans are handed to the core with set_abbreviation_spans (kernel.mjs).
// An invented character name can look the same (Mara begins Marathon), so a name candidate is never an abbreviation: a project word or a name of the name
// lists, and a word that occurs elsewhere in the text without a full stop behind it (a name recurs in running text, an abbreviation is almost always
// written with its stop). The lower case word must stand behind the stop in the SAME line (blanks and tabs only): a line end is a sure sentence end.

// An abbreviation cuts a word after a single consonant (Insp, Verf, Gefr); names end in a vowel (Mara, Kora) or a doubled consonant (Brann).
const ABBREVIATION_ENDING = /[^aeiouäöüyAEIOUÄÖÜY]$/u;
const DOUBLED_ENDING = /(.)\1$/iu;
const VOWEL = /[aeiouäöüyAEIOUÄÖÜY]/u;

const CANDIDATE = /(?<![\p{L}\p{N}.])(\p{Lu}\p{Ll}{1,7})\.(?=[ \t]+\p{Ll})/gu;

const ALNUM_RUN = /[\p{L}\p{N}]+/gu;

/**
 * The set of the letter/digit runs of the text that have no full stop directly behind them. One linear pass; a word "occurs without a stop" when it is
 * such a run (the same verdict as a whole-text search for the word between non-alphanumeric neighbours with no stop behind it, once per candidate).
 */
function wordsWithoutStop(text) {
  const words = new Set();
  for (const run of text.matchAll(ALNUM_RUN)) {
    if (text[run.index + run[0].length] !== '.') words.add(run[0]);
  }
  return words;
}

/** Unpronounceable: no vowel at all, or at most eight letters with a consonant cluster of four at the end (Hptm, Kdt, Uffz, Oberstlt). */
function hasUnpronounceableShape(word) {
  const letters = [...word];
  if (VOWEL.test(letters.at(-1))) return false;
  let cluster = 0;
  while (cluster < letters.length && !VOWEL.test(letters.at(-1 - cluster))) cluster++;
  return !letters.some((letter) => VOWEL.test(letter)) || (letters.length <= 8 && cluster >= 4);
}

/**
 * Spans (UTF-16 offsets into `text`) of the abbreviation words (without the full stop), ascending and without overlap.
 * dialectCheck: { valid(word), hasLongerWord(word) } of the German spelling adapter; without valid() there is no evidence, without the continuation
 * query only the unpronounceable shape counts.
 * options.isName(word): the word is a known name (project lexicon, name lists); such a word is no abbreviation.
 */
export function abbreviationWordSpans(text, dialectCheck, { isName = () => false } = {}) {
  if (typeof text !== 'string' || typeof dialectCheck?.valid !== 'function') return [];
  const hasLongerWord = typeof dialectCheck.hasLongerWord === 'function' ? dialectCheck.hasLongerWord : () => false;
  const spans = [];
  let unstopped = null; // computed once, and only when a candidate reaches the check
  for (const match of text.matchAll(CANDIDATE)) {
    const word = match[1];
    if (dialectCheck.valid(word) || dialectCheck.valid(word.toLocaleLowerCase('de-DE'))) continue;
    const continuation =
      word.length >= 3 &&
      word.length <= 6 &&
      ABBREVIATION_ENDING.test(word) &&
      !DOUBLED_ENDING.test(word) &&
      hasLongerWord(word);
    if (!(continuation || hasUnpronounceableShape(word)) || isName(word)) continue;
    unstopped ??= wordsWithoutStop(text);
    if (unstopped.has(word)) continue;
    spans.push({ start: match.index, end: match.index + word.length });
  }
  return spans;
}
