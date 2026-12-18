// Verbs of thinking, knowing and inner perception in the position of a tag ("..., dachte sie", "Sie wusste, dass ...", "Er
// spürte, ..."), and the idioms that introduce a thought. Besides `clusters/speech-verbs.mjs` this is the second closed
// lexical field the narrator-person rule (DB-ANALYSIS-0004) reads: a sentence in the first person next to such a tag is a
// thought or an inner monologue of a figure, not a change of the narrator person (precision before recall).
//
// Why a curated list and not a derivation: the valency lexicon knows frames, not a class of verbs of inner life (see the
// note in `clusters/speech-verbs.mjs`). The list is the definition of the measure and is versioned here. The field is
// the inner life of a figure and nothing else: thinking (denken, überlegen, grübeln, sinnieren, sinnen), knowing and
// understanding (wissen, erkennen, begreifen, verstehen), believing and supposing (glauben, vermuten, ahnen, zweifeln,
// bezweifeln), wondering (sich wundern), hoping, fearing and wishing (hoffen, fürchten, wünschen), feeling and noticing
// inwardly (fühlen, spüren, merken, bemerken), remembering, dreaming and imagining (sich erinnern, träumen, fantasieren,
// phantasieren), regretting (bereuen). Verbs of outer perception (sehen, hören) are left out on purpose: "Sie sah ihn an.
// Ich ..." is a likely change of the person, and a veto there would take most of the real changes. Verbs of decision
// (beschließen, entscheiden) are left out too: they describe an act, not an inner state. Finite forms of the third person,
// past and present, folded (lower case, NFC). Forms of the weak verbs are made from stems by the regular endings; the
// irregular verbs are listed in full.
//
// VERSION. A change of any list below (a verb, a stem, an idiom) raises `THOUGHT_VERB_VERSION` and
// `PERSON_RULE_VERSION` (person-switch.mjs), because the behaviour of the rule changes with it. The test file pins the
// content of the three lists by a digest and tests every entry on its own (an entry that is missing turns a test red),
// so that "versioned" is checkable and not a label.
//
// History. Version 1 was the state of the first delivery. Version 2: `beschloss`, `entschied` and `verdräng` taken out
// (outside the field described above); the three lists are exported for the pin.

export const THOUGHT_VERB_VERSION = 'person-thought-verbs-2';

/** Weak verbs: past -te / -ten, present -t (stems on t or d take -ete / -eten / -et). */
export const THOUGHT_VERB_STEMS = Object.freeze([
  'überleg',
  'grübel',
  'sinnier',
  'wunder',
  'glaub',
  'ahn',
  'fühl',
  'spür',
  'merk',
  'bemerk',
  'fürcht',
  'hoff',
  'wünsch',
  'zweifel',
  'erinner',
  'träum',
  'vermut',
  'bezweifel',
  'bereu',
  'fantasier',
  'phantasier',
]);

/** Strong and irregular verbs of the inner life, all forms listed. */
export const THOUGHT_VERB_IRREGULAR = Object.freeze([
  'dachte',
  'dachten',
  'denkt',
  'wusste',
  'wussten',
  'weiß',
  'erkannte',
  'erkannten',
  'erkennt',
  'begriff',
  'verstand',
  'sann',
  'sannen',
]);

/**
 * Idioms that introduce a thought without a verb of thinking, as sequences of folded words: "ging ihr durch den Kopf",
 * "kam ihm in den Sinn", "dachte bei sich". The pattern "fiel ihr ein" (dative pronoun and `ein` next to `fiel`, in either
 * order) is read by `hasThoughtIdiom` in addition.
 */
export const THOUGHT_IDIOMS = Object.freeze([
  Object.freeze(['durch', 'den', 'kopf']),
  Object.freeze(['durch', 'den', 'sinn']),
  Object.freeze(['in', 'den', 'sinn']),
  Object.freeze(['bei', 'sich']),
  Object.freeze(['im', 'kopf']),
  Object.freeze(['in', 'gedanken']),
]);

/** The forms of one weak stem (past -te / -ten, present -t; stems on t or d take -ete / -eten / -et). */
export function formsOfStem(stem) {
  if (/[td]$/u.test(stem)) return [`${stem}ete`, `${stem}eten`, `${stem}et`];
  return [`${stem}te`, `${stem}ten`, `${stem}t`];
}

/** Folded finite forms (third person) of the verbs of thinking and inner perception. */
export const THOUGHT_VERB_FORMS = Object.freeze(
  new Set([...THOUGHT_VERB_STEMS.flatMap(formsOfStem), ...THOUGHT_VERB_IRREGULAR])
);

const DATIVE_PRONOUNS = new Set(['ihr', 'ihm', 'ihnen']);

/**
 * Whether a list of folded words (the words of one sentence in order) holds a thought idiom: one of `THOUGHT_IDIOMS`, or
 * "fiel/fielen + dative pronoun + ein" in either order (fiel ihr ein, ihr fiel ein).
 * @param {string[]} forms
 */
export function hasThoughtIdiom(forms) {
  for (let i = 0; i < forms.length; i++) {
    for (const idiom of THOUGHT_IDIOMS) {
      if (idiom.every((word, k) => forms[i + k] === word)) return true;
    }
    if (forms[i] === 'fiel' || forms[i] === 'fielen') {
      if (DATIVE_PRONOUNS.has(forms[i + 1]) && forms[i + 2] === 'ein') return true;
      if (DATIVE_PRONOUNS.has(forms[i - 1]) && forms[i + 1] === 'ein') return true;
    }
  }
  return false;
}
