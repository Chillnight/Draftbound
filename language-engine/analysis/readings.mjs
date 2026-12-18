// Readings of word forms (addendum 1.4, package M1-K): the pure part. It maps the candidates of the language core to the
// vocabulary of the analysis, condenses the candidates of one form into one `WordReading` and checks what crosses the
// boundary of the worker. No DOM, no Node, no state. The rule of this module: when more than one reading is possible, the
// result says so (`ambiguous`); a reading is never picked by taste, frequency or context.

import {
  AnalysisContractError,
  BRIDGE_STATES,
  FORM_STATUS,
  READING_MOODS,
  READING_NUMBERS,
  READING_POS,
  READING_POS_CODE,
  READING_TENSES,
  READING_VERB_FORMS,
  READINGS_LIMITS,
  contractCheck as check,
} from './contracts.mjs';

const MOOD_OF = Object.freeze({ ind: 'indicative', subj1: 'subjunctive1', subj2: 'subjunctive2', imp: 'imperative' });
const TENSE_OF = Object.freeze({ pres: 'present', past: 'preterite' });
const NUMBER_OF = Object.freeze({ sing: 'singular', plur: 'plural' });
const VERB_FORM_OF = Object.freeze({
  inf: 'infinitive',
  part1: 'participle1',
  part2: 'participle2',
  infzu: 'zu-infinitive',
});
/** Verbs, auxiliaries and modal verbs share a lemma and are one word class for the question "one reading or several". */
const VERB_GROUP = new Set(['VERB', 'AUX', 'MODAL']);
/** When one form is an auxiliary in one reading and a full verb in another, the reported class is the narrowest. */
const RESTRICTIVE = Object.freeze({ VERB: 1, MODAL: 2, AUX: 3 });
const UPPER_FIRST = /^\p{Lu}/u;
const LETTER = /\p{L}/u;
const FORM_SHAPE = /^[^\s\u0000-\u001f^]+$/u;

// --- forms ---------------------------------------------------------------------------------------------------------

/** NFC, typographic apostrophe unified: the spelling of a form as the language core is asked. */
export function normalizeSurface(surface) {
  const form = String(surface).normalize('NFC');
  return form.includes('’') ? form.replaceAll('’', "'") : form;
}

/** Is the form worth a question to the core: not empty, not too long, no white space, at least one letter. */
export function isLookupForm(form) {
  return (
    typeof form === 'string' &&
    form.length > 0 &&
    form.length <= READINGS_LIMITS.formUnits &&
    FORM_SHAPE.test(form) &&
    LETTER.test(form)
  );
}

/**
 * Key of a form in the stores. Only a capitalised form at the start of a sentence differs from the same spelling elsewhere,
 * so only that case carries the mark `^`; for every other form the key is the spelling.
 */
export function formKey(surface, sentenceInitial = false) {
  const form = normalizeSurface(surface);
  return sentenceInitial && UPPER_FIRST.test(form) ? `^${form}` : form;
}

/** @returns {{form:string, sentenceInitial:boolean}} */
export function parseFormKey(key) {
  return key.startsWith('^') ? { form: key.slice(1), sentenceInitial: true } : { form: key, sentenceInitial: false };
}

// --- from the core to the vocabulary of the analysis ---------------------------------------------------------------

/**
 * @param {{lemma:string, pos:string|null, features?:object}} candidate candidate of the lexical view of the core
 * @returns {import('./contracts.mjs').ReadingCandidate}
 */
export function candidateFromContext(candidate) {
  const features = candidate.features ?? {};
  const pos = READING_POS.includes(candidate.pos) ? candidate.pos : 'X';
  const reading = { lemma: String(candidate.lemma), pos };
  if (!VERB_GROUP.has(pos)) {
    // A participial adjective (the core's tag PA1/PA2) carries the participle it is made of; a plain adjective carries none.
    if (pos === 'ADJ' && (features.verbForm === 'part1' || features.verbForm === 'part2'))
      reading.verbForms = [VERB_FORM_OF[features.verbForm]];
    return reading;
  }
  const mood = MOOD_OF[features.mood];
  if (mood) {
    reading.finite = true;
    reading.mood = mood;
    if (mood === 'indicative' && TENSE_OF[features.tense]) reading.tense = TENSE_OF[features.tense];
    // An imperative is addressed to the second person by definition; every other finite form names its person.
    if (mood === 'imperative') reading.persons = [2];
    else if (Number.isInteger(features.person) && features.person >= 1 && features.person <= 3)
      reading.persons = [features.person];
  } else if (features.verbForm) {
    reading.finite = false;
  }
  if (VERB_FORM_OF[features.verbForm]) reading.verbForms = [VERB_FORM_OF[features.verbForm]];
  if (NUMBER_OF[features.number]) reading.numbers = [NUMBER_OF[features.number]];
  return reading;
}

const keyOf = (r) => [r.lemma, VERB_GROUP.has(r.pos) ? 'VERB' : r.pos, r.finite, r.tense, r.mood].join('\u0001');
const compareKeys = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sortedUnion = (lists) => [...new Set(lists.flat())].sort();

/** Merges candidates that agree in the five dimensions; persons and numbers are united. */
function distinctReadings(candidates) {
  const byKey = new Map();
  for (const candidate of candidates) {
    const key = keyOf(candidate);
    const known = byKey.get(key);
    if (!known) {
      byKey.set(key, {
        ...candidate,
        persons: [...(candidate.persons ?? [])],
        numbers: [...(candidate.numbers ?? [])],
        verbForms: [...(candidate.verbForms ?? [])],
      });
      continue;
    }
    if ((RESTRICTIVE[candidate.pos] ?? 0) > (RESTRICTIVE[known.pos] ?? 0)) known.pos = candidate.pos;
    known.persons = sortedUnion([known.persons, candidate.persons ?? []]);
    known.numbers = sortedUnion([known.numbers, candidate.numbers ?? []]);
    // Verbs unite the forms. Adjectives keep a form only when every merged adjective reading is participial: an adjective that is
    // also a plain adjective (bekannt) must stay recognisable as one.
    const own = candidate.verbForms ?? [];
    known.verbForms =
      known.pos === 'ADJ' && (known.verbForms.length === 0 || own.length === 0)
        ? []
        : sortedUnion([known.verbForms, own]);
  }
  return [...byKey.entries()].sort(([a], [b]) => compareKeys(a, b)).map(([, reading]) => reading);
}

const tidy = (reading) => {
  const out = { lemma: reading.lemma, pos: reading.pos };
  for (const field of ['finite', 'tense', 'mood']) if (reading[field] !== undefined) out[field] = reading[field];
  if (reading.persons?.length) out.persons = reading.persons;
  if (reading.numbers?.length) out.numbers = reading.numbers;
  if (reading.verbForms?.length) out.verbForms = reading.verbForms;
  return out;
};

/** The value all readings share in a field, or `undefined` when they differ (or none has it). */
function shared(readings, field) {
  const first = readings[0][field];
  return first !== undefined && readings.every((r) => r[field] === first) ? first : undefined;
}

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
};

/** The reading of a form the core does not know, or may not judge (project word, too long, list not complete). */
export const UNKNOWN_READING = Object.freeze({ certainty: 'unknown' });

/**
 * One `WordReading` from all candidates of one form.
 * @param {import('./contracts.mjs').ReadingCandidate[]} candidates
 * @param {{incomplete?:boolean}} [options] `incomplete`: the list may lack readings (cut off): one reading is then unknown, several are ambiguous without summary fields
 * @returns {import('./contracts.mjs').WordReading}
 */
export function condenseReadings(candidates, { incomplete = false } = {}) {
  if (!candidates.length) return UNKNOWN_READING;
  const readings = distinctReadings(candidates);
  if (incomplete) {
    // Readings are missing from the list: one reading cannot be called sure, and the fields the shown readings share may not
    // hold for the missing ones. Two different readings are ambiguous whatever else exists.
    if (readings.length === 1) return UNKNOWN_READING;
    return deepFreeze({
      certainty: 'ambiguous',
      alternatives: readings.slice(0, READINGS_LIMITS.alternatives).map(tidy),
    });
  }
  if (readings.length === 1) return deepFreeze({ certainty: 'sure', ...tidy(readings[0]) });
  const lemma = shared(readings, 'lemma');
  const sameClass = readings.every((r) => VERB_GROUP.has(r.pos) === VERB_GROUP.has(readings[0].pos));
  const pos = VERB_GROUP.has(readings[0].pos)
    ? sameClass
      ? readings.reduce((best, r) => ((RESTRICTIVE[r.pos] ?? 0) > (RESTRICTIVE[best] ?? 0) ? r.pos : best), 'VERB')
      : undefined
    : shared(readings, 'pos');
  const out = { certainty: 'ambiguous' };
  if (lemma !== undefined) out.lemma = lemma;
  if (pos !== undefined) out.pos = pos;
  for (const field of ['finite', 'tense', 'mood']) {
    const value = shared(readings, field);
    if (value !== undefined) out[field] = value;
  }
  const persons = sortedUnion(readings.map((r) => r.persons ?? []));
  const numbers = sortedUnion(readings.map((r) => r.numbers ?? []));
  if (persons.length) out.persons = persons;
  if (numbers.length) out.numbers = numbers;
  const verbForms = sortedUnion(readings.filter((r) => VERB_GROUP.has(r.pos)).map((r) => r.verbForms ?? []));
  if (verbForms.length) out.verbForms = verbForms;
  out.alternatives = readings.slice(0, READINGS_LIMITS.alternatives).map(tidy);
  return deepFreeze(out);
}

/**
 * The reading as the port `LemmaProvider.resolve` knows it (lemma and word class only). 'sure' when lemma and class are
 * settled, even if mood or tense are not (*machte* has one lemma); otherwise 'ambiguous' with lemmaId 0.
 * @param {import('./contracts.mjs').WordReading} reading
 * @param {(lemma:string)=>number} lemmaIdOf
 * @returns {import('./lemma-provider.mjs').LemmaReading|null}
 */
export function toLemmaReading(reading, lemmaIdOf) {
  if (reading.certainty === 'unknown') return null;
  if (reading.lemma === undefined || reading.pos === undefined) return { lemmaId: 0, certainty: 'ambiguous', pos: 0 };
  return { lemmaId: lemmaIdOf(reading.lemma), certainty: 'sure', pos: READING_POS_CODE[reading.pos] ?? 0 };
}

// --- the boundary of the worker ------------------------------------------------------------------------------------

const REASON = /^[a-z0-9:_-]{0,60}$/u;
const REVISION = /^[A-Za-z0-9|:._/+-]{1,200}$/u;

/** @param {unknown} value @param {string} path @returns {import('./contracts.mjs').ReadingCandidate} */
export function normalizeReadingCandidate(value, path = 'candidate') {
  check.object(value, path);
  check.keys(value, ['lemma', 'pos', 'finite', 'tense', 'mood', 'persons', 'numbers', 'verbForms'], path);
  const out = {
    lemma: check.string(value.lemma, READINGS_LIMITS.lemmaUnits, `${path}.lemma`, { min: 1 }),
    pos: check.oneOf(value.pos, READING_POS, `${path}.pos`),
  };
  if (value.finite !== undefined) out.finite = check.bool(value.finite, `${path}.finite`);
  if (value.tense !== undefined) out.tense = check.oneOf(value.tense, READING_TENSES, `${path}.tense`);
  if (value.mood !== undefined) out.mood = check.oneOf(value.mood, READING_MOODS, `${path}.mood`);
  if (value.persons !== undefined) {
    out.persons = check
      .array(value.persons, 3, `${path}.persons`)
      .map((p, i) => check.int(p, 1, 3, `${path}.persons.${i}`));
  }
  if (value.numbers !== undefined) {
    out.numbers = check
      .array(value.numbers, 2, `${path}.numbers`)
      .map((n, i) => check.oneOf(n, READING_NUMBERS, `${path}.numbers.${i}`));
  }
  if (value.verbForms !== undefined) {
    const forms = check
      .array(value.verbForms, READING_VERB_FORMS.length, `${path}.verbForms`)
      .map((f, i) => check.oneOf(f, READING_VERB_FORMS, `${path}.verbForms.${i}`));
    if (new Set(forms).size !== forms.length) throw new AnalysisContractError(`${path}.verbForms`);
    out.verbForms = [...forms].sort();
  }
  return out;
}

/** @param {unknown} value @param {string} path @returns {import('./contracts.mjs').FormEntry} */
export function normalizeFormEntry(value, path = 'entry') {
  check.object(value, path);
  check.keys(value, ['form', 'sentenceInitial', 'status', 'candidates', 'incomplete'], path);
  const form = check.string(value.form, READINGS_LIMITS.formUnits, `${path}.form`, { min: 1, pattern: FORM_SHAPE });
  const out = { form, status: check.oneOf(value.status, FORM_STATUS, `${path}.status`) };
  if (value.sentenceInitial !== undefined)
    out.sentenceInitial = check.bool(value.sentenceInitial, `${path}.sentenceInitial`);
  if (value.incomplete !== undefined) out.incomplete = check.bool(value.incomplete, `${path}.incomplete`);
  if (value.candidates !== undefined) {
    if (out.status !== 'ok') throw new AnalysisContractError(`${path}.candidates`);
    out.candidates = check
      .array(value.candidates, READINGS_LIMITS.candidates, `${path}.candidates`)
      .map((c, i) => normalizeReadingCandidate(c, `${path}.candidates.${i}`));
  }
  return out;
}

/** @param {unknown} value @param {string} path @returns {import('./contracts.mjs').BridgeState} */
export function normalizeBridgeState(value, path = 'bridge') {
  check.object(value, path);
  check.keys(value, ['state', 'reason', 'revision'], path);
  const out = { state: check.oneOf(value.state, BRIDGE_STATES, `${path}.state`) };
  if (value.reason !== undefined) out.reason = check.string(value.reason, 60, `${path}.reason`, { pattern: REASON });
  if (value.revision !== undefined)
    out.revision = check.string(value.revision, 200, `${path}.revision`, { pattern: REVISION });
  return out;
}
