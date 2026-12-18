// Draftbound Orthos: which first part and which boundary a built compound may have (PURE: no I/O, no dictionary access of its own).
//
// The linker and locker stages of compound.mjs build a compound from parts that are words. Whether two words may stand together is a question of
// word formation, so these three rules decide it; compound.mjs asks them at a boundary and hands in the lookups they need.
//  1. First part by part of speech (locker stage). A first part is a stem or a linking form, not a word of the sentence. Refused is a form that the
//     readings know as nothing else than a determiner (article, demonstrative, possessive, interrogative or relative pronoun), a conjunction, an
//     adverb of manner, cause or time, an auxiliary or modal verb form, or an inflected adjective ("Dieser|tisch", "Obwohl|satz",
//     "ziemlich|groß", "Hatte|tisch", "Großer|hund"). Everything else stays as it was: nouns and verb forms in any form, verb particles,
//     prepositions and local adverbs ("Hin|deutung", "Außer|gesetzlichkeit"), a form the dictionary marks as a first part, and every form the
//     source of readings does not know. Many correct words that the dictionary lacks are accepted through a split of this stage, so the rule
//     refuses only what it knows. The present singular of a modal or auxiliary verb is a noun stem as well ("das Soll", "das Muss", "das Ist")
//     and begins nouns ("Kann|bestimmung", "Soll|wert", "Ist|zustand"), so before a noun it stays as it was; before anything else, and in any
//     other tense, person or number, the verb form is refused ("kann|schnell", "Kann|gehen", "Konnte|mann"). F7b: in a word written in lower
//     case a modal or auxiliary form as written does not borrow the noun of its capitalised spelling ("soll|schnell").
//  2. Linking s after a suffix: after a first part in -heit, -keit, -ung, -schaft, -ion or -ität the linking s is regular, so the form without it is an
//     error ("Wohnung|schlüssel").
//  3. Linking s by the dictionary: a feminine noun has no case form in -s, so its form in -s exists as a first part only. When the dictionary gives
//     the noun its compound role in that form alone and builds the word with it, the form without the s is an error ("Liebe|brief", "Arbeit|zimmer").
//     The form in -s must be that linking form and nothing else: when it is a noun of the dictionary in its own right ("Stasis", "Gottes"), its
//     role belongs to that noun and says nothing about the feminine one, so nothing is reported ("Stasi|akte"; compound.mjs asks the dictionary).
//     Masculine and neuter nouns stand as stem, plural or genitive by convention ("Tagtraum", "Tagegeld", "Tagesgericht"); for them nothing is
//     reported.
// Rules 2 and 3 do not apply before an infinitive or a participle I ("Zeitung|lesen"). Only the missing linking s is an error. An added or
// exchanged linking element stays silent: the use varies by region ("Fabriksarbeiter" in Austria).
//
// Sources (grammis, IDS Mannheim, read 2026-11-16): systematische-grammatik/551 "Das Kompositionsfugenelement" and fragen/3038 (linking s after the six
// suffixes), fragen/3037 (stem, plural and genitive as first part; the choice is convention), fragen/3039 (regional linking s),
// systematische-grammatik/911 (verb stem as first part).
//
// The readings come from tagsOf(word): the tag strings of the word as written and of its lower case form (the German adapter sets it with
// setPartOfSpeech), or null when no part-of-speech source is set. Without a source none of the three rules decides and the stage behaves as before.

import { isDegreeFirstPart } from './compound-classes.mjs';

/** Suffixes of a first part after which the linking s is regular (closed class; grammis 551 and fragen/3038). "-igkeit" is covered by "-keit". */
export const LINKING_S_SUFFIXES = Object.freeze(['heit', 'keit', 'ung', 'schaft', 'ion', 'ität']);

const LINKING_S_SUFFIX = new RegExp(`.(?:${LINKING_S_SUFFIXES.join('|')})$`, 'u');
// Words that stand between sentence parts, not inside a word: determiners, conjunctions, adverbs of manner, cause and time, auxiliaries, modals.
const SENTENCE_WORD = /^(?:ART|PRO:(?:DEM|POS|INR|REL)|KON|ADV(?::(?:MOD|CAU|TMP)|$)|VER:AUX|VER:MOD)(?::|\+|$)/u;
// Verb particles ("hin", "fort", "vorwärts"), prepositions ("außer", "zwischen") and local adverbs ("beiseite", "innen") begin words.
const WORD_FORMING = /^(?:ZUS|PRP|ADV:LOK)(?::|\+|$)/u;
// Readings that do not make a sentence word a first part: its other pronoun, verb and adjective readings ("etwas", "hatte", "ziemlich").
const PRONOUN_VERB_OR_ADJECTIVE = /^(?:PRO|VER|ADJ|PA1|PA2):/u;
// An adjective or participle reading, also as a nominalised form ("großer", "Großer").
const ADJECTIVE_FORM = /^(?:(?:ADJ|PA1|PA2):|SUB:.*:ADJ$)/u;
// The uninflected form of an adjective or participle, positive or comparative ("grau", "siedend", "kleiner" in "Kleinerwerden").
const UNINFLECTED_ADJECTIVE = /^(?:ADJ|PA1|PA2):PRD:(?:GRU|KOM)(?::|$)/u;
const ADJECTIVE_STEM = /^(?:ADJ|PA1|PA2):PRD:GRU(?::|$)/u;
const ADJECTIVE_ENDINGS = Object.freeze(['en', 'em', 'er', 'es', 'e']);
// The first and third person singular of the present tense of a modal or auxiliary verb ("kann", "muss", "soll", "ist"): the form that is used
// as a noun stem. Its compounds are dictionary words ("Kannbestimmung", "Mussbestimmung", "Sollwert", "Istzustand").
const MODAL_NOUN_STEM = /^VER:(?:AUX|MOD):[13]:SIN:PRÄ(?::|$)/u;
// A modal or auxiliary verb form ("soll", "ist"): in a word written in lower case it is not the noun of the same spelling ("das Soll", "das Ist").
const MODAL_OR_AUXILIARY = /^VER:(?:AUX|MOD)(?::|$)/u;
// A noun reading that is no nominalised adjective or infinitive ("Kind", "Leistung"; not "Gehen", not "Großer").
const NOUN = /^SUB:(?!.*:(?:ADJ|INF)$)/u;
const INFINITIVE = /^VER:INF(?::|$)/u;
const PARTICIPLE_ONE = /^(?:PA1|VER:PA1)(?::|$)/u;
const FEMININE_NOUN = 'SUB:NOM:SIN:FEM';

const lower = (text) => text.toLocaleLowerCase('de-DE');
const capital = (text) => text.charAt(0).toLocaleUpperCase('de-DE') + text.slice(1);

/**
 * The part-of-speech readings of a form, or null when no source is set.
 * @param {((word: string) => string[] | null) | null | undefined} tagsOf
 * @param {string} form
 * @returns {string[] | null}
 */
function readings(tagsOf, form) {
  return typeof tagsOf === 'function' ? (tagsOf(form) ?? null) : null;
}

/**
 * A source of readings is set (it answers for the form, also with an empty list).
 * @param {((word: string) => string[] | null) | null | undefined} tagsOf
 * @param {string} form
 * @returns {boolean}
 */
export function hasReadings(tagsOf, form) {
  return readings(tagsOf, form) !== null;
}

/** The readings of a form in both cases of its first letter (the source adds those of the lower case spelling to the capitalised one). */
function allReadings(tagsOf, form) {
  return readings(tagsOf, capital(form)) ?? [];
}

/** An inflected adjective form whose uninflected form is an adjective too ("großer" beside "groß"; not "Schweizer", not the comparative). */
function isInflectedAdjective(tagsOf, low, tags) {
  if (tags.some((tag) => UNINFLECTED_ADJECTIVE.test(tag))) return false;
  return ADJECTIVE_ENDINGS.some(
    (ending) =>
      low.endsWith(ending) &&
      (readings(tagsOf, low.slice(0, -ending.length)) ?? []).some((tag) => ADJECTIVE_STEM.test(tag))
  );
}

/**
 * The rest of a capitalised word is a noun ("Kind", "Zinsen"; a plural in -en is often an infinitive as well, so that reading does not count
 * against it). A rest the source of readings does not know counts as a noun: rule 1 refuses only what it knows.
 */
function isNounHead(rest, tagsOf) {
  const tags = allReadings(tagsOf, rest);
  return tags.length === 0 || tags.some((tag) => NOUN.test(tag));
}

/**
 * Rule 1. May `first` (as written, without a linking element) be the first part of a locker compound? Refused only when every reading of the
 * form is one of a sentence word or of an inflected adjective; a form with any other reading, and a form without readings, is admissible.
 * @param {string} first
 * @param {(word: string) => string[] | null} tagsOf  must have a source (hasReadings); the caller checks
 * @param {boolean} hasBeginRole                      the dictionary gives the form the role of a first part (in either case of its first letter)
 * @param {boolean} beforeAdjective                   the word is written in lower case, so its head is an adjective or a verb form
 * @param {string} rest                               the word after the first part and its linking element, as written
 * @returns {boolean}
 */
export function isAdmissibleFirstPart(first, tagsOf, hasBeginRole, beforeAdjective, rest) {
  const low = lower(first);
  // F7b: in a word written in lower case a first part that is a modal or auxiliary verb form as written is judged by its readings as written; the
  // noun of the capitalised spelling ("das Soll") does not begin an adjective ("soll|schnell" as "kann|schnell").
  const asWritten = beforeAdjective ? (readings(tagsOf, low) ?? []) : [];
  const tags = asWritten.some((tag) => MODAL_OR_AUXILIARY.test(tag)) ? asWritten : allReadings(tagsOf, first);
  if (hasBeginRole || tags.length === 0) return true;
  // A degree word before an adjective is a first part by the spelling rules (RW 2024 § 36 (1.5), compound-classes.mjs), whatever else it is.
  if (isDegreeFirstPart(low) || tags.some((tag) => WORD_FORMING.test(tag))) return true;
  // An adjective that is an adverb too ("ziemlich", "bestimmt") stands apart before an adjective (RW 2024 § 36 E4), but begins a noun as an
  // adjective stem ("Bestimmt-").
  if (!beforeAdjective && tags.some((tag) => UNINFLECTED_ADJECTIVE.test(tag))) return true;
  // The present singular of a modal or auxiliary verb begins a noun as a noun stem ("Kann|bestimmung"), see the header.
  if (!beforeAdjective && tags.some((tag) => MODAL_NOUN_STEM.test(tag)) && isNounHead(rest, tagsOf)) return true;
  const sentenceWord = tags.some((tag) => SENTENCE_WORD.test(tag));
  const inflectedAdjective = isInflectedAdjective(tagsOf, low, tags);
  const refused = (tag) =>
    SENTENCE_WORD.test(tag) ||
    (sentenceWord && PRONOUN_VERB_OR_ADJECTIVE.test(tag)) ||
    (inflectedAdjective && ADJECTIVE_FORM.test(tag));
  return !tags.every(refused);
}

/**
 * The rest of the word after a boundary is an infinitive or a participle I. A noun joins such a verb form as its object without a linking element
 * ("Zeitung|lesen", "richtung|weisend"), so rules 2 and 3 report no missing linking s before it.
 * @param {string} rest
 * @param {(word: string) => string[] | null} tagsOf
 * @returns {boolean}
 */
export function isVerbFormHead(rest, tagsOf) {
  return (readings(tagsOf, lower(rest)) ?? []).some((tag) => INFINITIVE.test(tag) || PARTICIPLE_ONE.test(tag));
}

/**
 * The source of readings knows the form as a word (in either case of its first letter). An ending such as "-liche" is no word.
 * @param {string} form
 * @param {(word: string) => string[] | null} tagsOf
 * @returns {boolean}
 */
export function isKnownWord(form, tagsOf) {
  return allReadings(tagsOf, form).length > 0;
}

/**
 * `part` is a feminine noun by its readings.
 * @param {string} part
 * @param {(word: string) => string[] | null} tagsOf
 * @returns {boolean}
 */
export function isFeminineNoun(part, tagsOf) {
  return allReadings(tagsOf, part).includes(FEMININE_NOUN);
}

/**
 * Rule 2. `part` (a part without linking element after it) needs the linking s: it ends in a suffix of LINKING_S_SUFFIXES and is a feminine noun
 * ("Stadion", "Spion", "Sprung" are not). The caller excludes a verb form and a mere ending as the rest (isVerbFormHead, isKnownWord).
 * @param {string} part
 * @param {(word: string) => string[] | null} tagsOf
 * @returns {boolean}
 */
export function lacksLinkingS(part, tagsOf) {
  return LINKING_S_SUFFIX.test(lower(part)) && isFeminineNoun(part, tagsOf);
}
