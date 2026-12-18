// The nuances of the verbs of saying (package M2-A, version `dialog-nuance-1`). Own data, written for this analysis from the
// definition below; nothing is taken over from a thesaurus, a corpus or the internet (decision G27). The list is checked as a
// whole before acceptance. A change of an entry, a group or a requirement gets a new version (`dialog-nuance-2`), never a silent
// edit; the lemma of an entry never changes.
//
// Definition of the construct. A verb of saying is a verb that names, in the position of a dialog tag ("..." sagte er / Anna
// sagte: "..."), the act of speaking itself. The list holds the base forms (lemmas) of such verbs that stand alone with the
// speech: no separable particle ("fuhr fort", "merkte an"), no reflexive pronoun ("sich erkundigen"), no object that changes the
// sentence ("jemanden anschreien"). Every entry has exactly ONE group, the nuance by which it differs from the plain "sagen":
//   neutral : speaks, and says nothing more about how or why.
//   answer  : speaks as the reply to what was said before. Needs the speech before to be a question (see `requires`).
//   question: speaks as a question. Needs a question mark in the speech itself.
//   loud    : the voice is raised.
//   low     : the voice is lowered or covered.
//   feeling : the voice carries a feeling or a sound (a sigh, a growl, a laugh).
//   stance  : the speaker takes a position towards what is said (a claim, a warning, a request, an objection).
// Two verbs are equivalent (tier a) only when they differ in no group: they stand in one entry of EQUIVALENT_SETS. A verb of the
// groups loud, low, feeling or stance is never part of such a set ("flüstern" is never a plain "sagen"), and a test pins this. The
// sets are few on purpose: where a nuance is in doubt the verbs are not equivalent and the panel shows them as nuance (tier b).
//
// Requirements (`requires`) bind a verb to the context the analysis has evidence for:
//   previous-question : the speech that comes before the one the tag belongs to ends with a question mark.
//   own-question      : the speech the tag belongs to holds a question mark.

export const DIALOG_NUANCE_VERSION = 'dialog-nuance-1';

/** The groups in the order the panel lists them. */
export const DIALOG_GROUPS = Object.freeze(['neutral', 'answer', 'question', 'loud', 'low', 'feeling', 'stance']);

/** Groups whose verbs say more than the plain act of speaking: they are never equivalent to another verb. */
export const NUANCE_GROUPS = Object.freeze(['loud', 'low', 'feeling', 'stance']);

export const REQUIREMENTS = Object.freeze(['previous-question', 'own-question']);

const group = (name, lemmas, requires = []) => lemmas.map((lemma) => ({ lemma, group: name, requires }));

/** The verbs, each with its group and its requirements. The lemma is the key. */
export const DIALOG_VERBS = Object.freeze(
  [
    ...group('neutral', ['sagen']),
    ...group('answer', ['antworten', 'erwidern', 'entgegnen', 'versetzen', 'kontern'], ['previous-question']),
    ...group('question', ['fragen'], ['own-question']),
    ...group('loud', ['rufen', 'schreien', 'brüllen', 'kreischen', 'johlen', 'donnern', 'bellen', 'plärren', 'keifen']),
    ...group('low', ['flüstern', 'wispern', 'raunen', 'hauchen', 'murmeln', 'nuscheln', 'tuscheln', 'säuseln']),
    ...group('feeling', [
      'seufzen',
      'stöhnen',
      'knurren',
      'brummen',
      'zischen',
      'fauchen',
      'schnauben',
      'jammern',
      'klagen',
      'stammeln',
      'stottern',
      'lachen',
      'kichern',
      'schluchzen',
      'weinen',
      'jubeln',
      'spotten',
      'höhnen',
      'flehen',
      'grollen',
      'murren',
    ]),
    ...group('stance', [
      'meinen',
      'behaupten',
      'versichern',
      'betonen',
      'gestehen',
      'widersprechen',
      'mahnen',
      'warnen',
      'vermuten',
      'bemerken',
      'erklären',
      'äußern',
      'erzählen',
      'berichten',
      'verkünden',
      'ergänzen',
      'verlangen',
      'bitten',
      'drängen',
      'befehlen',
      'fordern',
    ]),
  ].map((entry) => Object.freeze({ ...entry, requires: Object.freeze(entry.requires) }))
);

/**
 * Sets of verbs that are one and the same speech act: tier a. Each set has its own requirement for the context, and every
 * verb of a set is in the groups neutral, answer or question only.
 */
export const EQUIVALENT_SETS = Object.freeze([
  Object.freeze({
    id: 'reply',
    lemmas: Object.freeze(['antworten', 'erwidern']),
    requires: Object.freeze(['previous-question']),
  }),
]);

const BY_LEMMA = new Map(DIALOG_VERBS.map((entry) => [entry.lemma, entry]));

/** The entry of a lemma, or undefined (the lemma is compared as written: the analysis folds it). */
export const dialogVerbOf = (lemma) => BY_LEMMA.get(lemma);

/** Whether the context holds what the entry requires. @param {{previousQuestion:boolean, ownQuestion:boolean}} context */
export function requirementsHold(entry, context) {
  return entry.requires.every((need) =>
    need === 'previous-question' ? context.previousQuestion : context.ownQuestion
  );
}
