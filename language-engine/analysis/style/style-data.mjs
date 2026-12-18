// The one JavaScript data source of the style indicators (package M2-K, version `style-data-2`): filler forms, the pairs of function verb constructions,
// the suffixes of abstract nouns and the forms of the auxiliary "werden". Nothing else in the analysis lists these words; the
// old lists of the hint rules (`additional-rules.mjs`, `author-style.mjs`) and of the grammar core (`stil.rs`) stay as they are
// and stay off. The lists are closed inventories of a construct (the kind of word that can be a filler, the verbs that
// carry function verb constructions); they decide which words are looked at, never that a word is wrong. The reading of the
// word in its context (readings of the language core) decides whether it counts.
//
// Forms are folded (NFC, lower case); lemmas are written as the readings give them (lower case for verbs).

import { FUNCTION_WORD_CLASSES } from '../function-words.mjs';

/**
 * Words that serve as fillers or as softeners when used as adverbs. The union of the lists of the three old rules
 * (OG-DE-STIL-0004, DB-STYLE-0007, DB-FICTION-0004 style words), without any word of the old lists dropped. A word counts only
 * as an adverb (a reading `ADV`) and not at the end of its clause, where it is the adjective ("Das war wirklich.").
 */
export const FILLER_FORMS = Object.freeze(
  new Set(['eigentlich', 'irgendwie', 'sozusagen', 'gewissermaßen', 'quasi', 'wirklich', 'halt', 'ziemlich'])
);

/**
 * The pairs of a function verb construction: the base form of the noun (folded) and the base forms of the verbs it forms the
 * construction with ("zur Anwendung kommen", "in Erwägung ziehen", "zur Verfügung stellen"). A closed inventory of the construct,
 * pair by pair: a construction counts only when its concrete noun and verb are both in the list and stand in the pattern
 * preposition + noun + verb in one clause. A preposition and a verb alone are never enough ("ging zur Universität").
 */
export const FUNCTION_VERB_PAIRS = Object.freeze(
  new Map(
    Object.entries({
      anwendung: ['kommen', 'bringen'],
      aufführung: ['bringen'],
      ausführung: ['kommen', 'bringen'],
      besinnung: ['kommen', 'bringen'],
      bewegung: ['setzen', 'geraten', 'kommen'],
      disposition: ['stehen', 'stellen', 'kommen'],
      diskussion: ['stellen', 'stehen'],
      durchführung: ['kommen', 'bringen'],
      entscheidung: ['führen', 'kommen', 'bringen'],
      erfüllung: ['gehen', 'bringen'],
      erwägung: ['ziehen'],
      kenntnis: ['setzen', 'nehmen'],
      verfügung: ['stellen', 'stehen'],
      vergessenheit: ['geraten'],
      verwirrung: ['geraten', 'bringen'],
      wirkung: ['kommen', 'setzen'],
    }).map(([noun, verbs]) => [noun, Object.freeze(new Set(verbs))])
  )
);

/** Prepositions (also the contracted forms with an article: zur, zum, im, ins ...), from the closed class list of the function words. */
export const PREPOSITIONS = Object.freeze(new Set(FUNCTION_WORD_CLASSES.prepositions.split(' ')));

/**
 * Suffixes of abstract nouns. A noun counts as abstract when its base form ends in one of them. The ending says nothing about
 * what the noun names (concrete nouns such as "Zeitung" or "Wohnung" carry it too); the places are listed, so the author judges.
 * The inventory is the one of the old rule DB-AUTHOR-STYLE-0004.
 */
export const ABSTRACT_SUFFIXES = Object.freeze(['ung', 'heit', 'keit', 'ion', 'ität', 'ismus', 'nis']);

/** True when a folded surface form contains a suffix of abstract nouns (the prefilter that decides which words are looked up; the reading decides). */
export function mayBeAbstractNoun(folded) {
  for (const suffix of ABSTRACT_SUFFIXES) if (folded.length > suffix.length + 1 && folded.includes(suffix)) return true;
  return false;
}

/** True when a base form (folded) ends in a suffix of abstract nouns and has a stem before it. */
export function hasAbstractSuffix(lemma) {
  const folded = lemma.normalize('NFC').toLowerCase();
  return ABSTRACT_SUFFIXES.some((suffix) => folded.length > suffix.length + 1 && folded.endsWith(suffix));
}

export const WERDEN_LEMMA = 'werden';
/** Lemmas of the auxiliaries of the perfect: an infinitive of one of them next to a participle and a finite "werden" is a future II, not a passive. */
export const PERFECT_AUXILIARY_LEMMAS = Object.freeze(new Set(['sein', 'haben']));
/**
 * Surface forms of "werden" (folded): a closed inflection table. It only decides which clauses are looked at; that a word really
 * is a form of "werden" is decided by its reading (lemma `werden`).
 */
export const WERDEN_FORMS = Object.freeze(
  new Set([
    'werde',
    'wirst',
    'wird',
    'werden',
    'werdet',
    'werdest',
    'wurde',
    'wurdest',
    'wurden',
    'wurdet',
    'würde',
    'würdest',
    'würden',
    'würdet',
    'worden',
  ])
);
/** The participle "worden" (perfect passive: "ist gebaut worden"); "geworden" is the participle of the full verb and is no passive marker. */
export const WERDEN_PASSIVE_PARTICIPLE = 'worden';
/** Prepositions that introduce the agent of a passive ("von ihr", "durch ihn"): with "worden" they settle a form that could also be an infinitive. */
export const PASSIVE_AGENT_PREPOSITIONS = Object.freeze(new Set(['von', 'vom', 'durch']));
