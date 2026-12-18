// ---------------------------------------------------------------------------------------------------------------------
// Addendum 1.4 (package M1-K): readings of word forms. Appended only: nothing above this line changed, every old consumer
// keeps working. A reading is what the language core knows about ONE word form (no context); it never guesses.
// ---------------------------------------------------------------------------------------------------------------------

export const READINGS_CONTRACT_VERSION = 1;
/** Id of the lemma provider that serves readings from the language core (`analysis:open` -> `providers.lemma`). */
export const READINGS_PROVIDER_ID = 'orthos-forms-1';

/** Parts of speech of a reading. `X` is "other / not classified". */
export const READING_POS = Object.freeze(
  'NOUN PROPN VERB AUX MODAL ADJ ADV DET PRON ADP CCONJ SCONJ PART NUM INTJ X'.split(' ')
);
/** Code of a part of speech in the 5 bit field of the index flags (0 = unknown). Appended only, never renumbered. */
export const READING_POS_CODE = Object.freeze(Object.fromEntries(READING_POS.map((pos, i) => [pos, i + 1])));
export const READING_TENSES = Object.freeze(['present', 'preterite']);
export const READING_MOODS = Object.freeze(['indicative', 'subjunctive1', 'subjunctive2', 'imperative']);
export const READING_NUMBERS = Object.freeze(['singular', 'plural']);
/**
 * Verb forms of a verb reading (M2-K, appended): the form of the verb that is not a finite person form. The list is sorted, the code of a
 * form in the index of the reading table is its position + 1. Appended only, never renumbered. The core delivers them as `inf`,
 * `part1`, `part2` and `infzu` (`features.verbForm`).
 */
export const READING_VERB_FORMS = Object.freeze(['infinitive', 'participle1', 'participle2', 'zu-infinitive']);
/** Outcome of the lookup of one form: `ok` readings follow; the others carry none. */
export const FORM_STATUS = Object.freeze(['ok', 'unknown', 'unavailable', 'unsupported', 'budget-limited']);
/** State of the bridge to the language core as the worker sees it. */
export const BRIDGE_STATES = Object.freeze(['ready', 'unavailable']);

export const READINGS_LIMITS = Object.freeze({
  /** Forms in one `analysis:pending-forms` answer, entries in one `analysis:set-forms` message and forms in one request to the core. */
  batch: 1000,
  /** Reading candidates the core delivers for one form (the view of the core caps it at 8). */
  candidates: 8,
  /** UTF-16 units of one form; longer forms are not looked up (the core does not analyse them either). */
  formUnits: 80,
  /** UTF-16 units of a lemma. */
  lemmaUnits: 100,
  /** Forms with a stored answer / waiting for one, per session. A full cache drops the answers read longest ago (24 MiB, least recently used first). */
  cacheEntries: 150_000,
  pendingEntries: 150_000,
  cacheBytes: 24 * 1024 * 1024,
  /** Distinct readings kept in `alternatives` of an ambiguous form. */
  alternatives: 8,
});

/**
 * One reading of a word form (one candidate of the language core, mapped to the vocabulary of the analysis). Every field
 * but `lemma` and `pos` is optional and only set when the reading has it.
 * @typedef {Object} ReadingCandidate
 * @property {string} lemma
 * @property {string} pos                one of READING_POS
 * @property {boolean} [finite]            verbs: true for person forms, subjunctive and imperative; false for infinitive and participles
 * @property {'present'|'preterite'} [tense]   of a finite indicative; subjunctive and imperative have none
 * @property {'indicative'|'subjunctive1'|'subjunctive2'|'imperative'} [mood]
 * @property {(1|2|3)[]} [persons]         persons the reading has (an imperative is addressed to the second person)
 * @property {('singular'|'plural')[]} [numbers]
 * @property {('infinitive'|'participle1'|'participle2'|'zu-infinitive')[]} [verbForms]  verbs: the non-finite forms the reading has (sorted,
 *   united over readings like `persons` and `numbers`). A participial adjective (the core's tag PA1/PA2) carries the participle it is made
 *   of; adjective readings merge to a form only when all are participial, so a plain adjective stays recognisable (*bekannt*). Not a
 *   dimension of `certainty`: forms whose infinitive and participle II look alike (*vergessen*) stay sure.
 */
/**
 * What the analysis knows about one word form: the DetectorContext `lemmas.lemma(i)` of a word.
 *  - `certainty` 'sure': all readings agree in lemma, word class, finiteness, tense and mood; `persons` and `numbers` are the
 *    union over the readings (a form like *geht* has several persons and still one reading).
 *  - 'ambiguous': at least two readings differ in one of these five. A field is missing when the readings differ in it;
 *    `alternatives` lists the distinct readings (at most 8). Nothing is guessed: homographs such as the weak preterite and the
 *    subjunctive II (*machte*) or the third person singular and the imperative plural (*geht*) are ambiguous.
 *  - 'unknown': the core knows no reading, or may not tell: a declared word (project word, world entry), a form that is too
 *    long, or a single reading from a list the core cut off (it could be one of several). Several readings from a cut-off list
 *    are 'ambiguous' without summary fields.
 *  - For the port `LemmaProvider.resolve` only lemma and word class count: 'sure' when both are settled (*machte* has one lemma,
 *    its mood is open), otherwise 'ambiguous' with `lemmaId` 0.
 * @typedef {Object} WordReading
 * @property {'sure'|'ambiguous'|'unknown'} certainty
 * @property {string} [lemma] @property {string} [pos]
 * @property {boolean} [finite] @property {'present'|'preterite'} [tense]
 * @property {string} [mood] @property {number[]} [persons] @property {string[]} [numbers]
 * @property {ReadingCandidate[]} [alternatives]
 */
/**
 * Access to the readings of the words of one scene (`DetectorContext.lemmas`), see `createLemmaAccess`. `available` is false
 * without a bridge, when the bridge is unavailable, and while a needed word has no reading yet (`reason`: 'no-bridge', the
 * reason of the bridge, or 'readings-pending'; `missing` counts those words). A detector abstains when it is false. `lemma(i)`
 * is the reading of word i, or null when it is not stored yet. `revision` is the source of the readings.
 * @typedef {{available:boolean, reason?:string, missing:number, revision:string|null, lemma:(i:number)=>(WordReading|null)}} ReadingAccess
 */
/**
 * A form waiting for its readings (answer of `analysis:pending-forms`). `sentenceInitial` only counts for capitalised
 * forms: a sentence-initial *Schloss* may be a noun or the verb, a *Schloss* in mid-sentence is a noun.
 * @typedef {{form:string, sentenceInitial?:boolean}} FormRequest
 */
/**
 * One answer of the bridge (`analysis:set-forms`). `candidates` are present for status 'ok' only; `incomplete`: the core cut the
 * list off or its sources conflict. Status 'unavailable' and 'budget-limited' leave the form queued; 'unknown' and
 * 'unsupported' are stored as "no reading".
 * @typedef {{form:string, sentenceInitial?:boolean, status:'ok'|'unknown'|'unavailable'|'unsupported'|'budget-limited', candidates?:ReadingCandidate[], incomplete?:boolean}} FormEntry
 */
/**
 * State of the bridge, optional in `analysis:set-forms` and `analysis:pending-forms`: `ready` or `unavailable` with a reason.
 * `revision` identifies the source of the readings (core build, dictionary, declared words); a change voids stored answers.
 * @typedef {{state:'ready'|'unavailable', reason?:string, revision?:string}} BridgeState
 */
