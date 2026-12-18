// Recognition of gestures in one scene (package M2-G, `gesture-1`). The lexicon (`gesture-lexicon.mjs`) says which verbs and which
// verb + body part pairs are gestures; this module says where they stand in a text. Pure: a scene view and what the readings of
// the words tell go in, the places come out. Browser-safe, no state beyond one call.
//
// How a place is found.
//   1. The verb. A word counts as the verb of a gesture only when its reading is sure about the base form and the class: the lemma
//      column of the index (the bridge to the language core fills it, `index-readings.mjs`) holds a verb whose base form is in the
//      lexicon. A form with several base forms, or none, is never counted (no guessing).
//      Perfect and past perfect: a form that is no sure verb (the participle II is also an adjective) counts when the clause has the
//      auxiliary of the verb ("haben", for sinken, sacken, wandern, schweifen, stocken "sein") and the reading of the form has the
//      participle II of a verb of the lexicon (`verbForms`); without the auxiliary it abstains ("der genickte Gruß", "Sein Kopf war gesenkt").
//   2. The clause. Verb and part must stand in one clause: the words between two punctuation marks (`style/clauses.mjs`, the
//      cautious clause of M2-K), cut further at a coordinating conjunction, so that "Er nickte und lächelte nicht." keeps the
//      negation with "lächelte".
//   3. The part (pairs only). A capitalised word of the segment whose reading (all candidates) is a noun that the lexicon lists as a
//      spelling of exactly one part, at most REACH words from the verb. The nearest one wins. The part must not be governed by a
//      preposition that the entry does not allow: "die Last auf die Schultern heben" is no gesture, "mit den Schultern zucken" is.
//   4. Another meaning. A separable particle that ends the segment and that the entry lists (`apart`) makes the verb another verb
//      ("nickte ein": fell asleep); the entry does not count then.
//   5. No negation. A negation word in the segment ("nicht", "kein-", "nie", ...), or "ohne / statt / anstatt" with "zu" directly
//      before the verb ("ohne zu nicken"), means the gesture did not happen: no place.
//   6. The register. Only a verb in narration counts; a gesture named inside direct speech is the character talking about it,
//      and a word whose register is undecided abstains. For each place the surrounding of its paragraph is noted (see below).
//
// Surrounding ("Umfeld"): `dialog` when the paragraph has direct speech and no word of undecided register, `narration` when it has
// no speech and no undecided word, `unclear` as soon as one word of the paragraph is undecided. Only a sure assignment is named.

import { CAPITALIZED, SENTENCE_INITIAL, SPEECH_STATE } from '../contracts.mjs';
import { READING_POS_CODE } from '../readings-contract.mjs';
import { FLAG } from '../token-index.mjs';
import { clauseEndOf, clauseStartOf } from '../style/clauses.mjs';
import { candidatesOf } from '../style/readings-handle.mjs';
import { PREPOSITIONS } from '../style/style-data.mjs';
import { GESTURE_ENTRIES, GESTURE_PARTS } from './gesture-lexicon.mjs';

/** Most words between a verb and its part (the part is looked for inside the segment of the verb only). */
export const GESTURE_REACH = 6;
/** How far before the part a governing preposition is looked for ("mit den beiden Händen": three words). */
const PREPOSITION_REACH = 3;

const words = (list) => new Set(list.split(' '));
/** Negation words (closed class). "kaum" and "wenig" are no negation: the gesture happened, only weakly. */
const NEGATIONS = words('nicht nie niemals nimmer weder keinesfalls keineswegs kein keine keinen keinem keiner keines');
/** Words that open an infinitive group which names an act that did not happen: "ohne zu nicken", "statt zu lächeln". */
const WITHOUT = words('ohne statt anstatt');
/** Coordinating conjunctions: they end the segment of a verb. */
const CONJUNCTIONS = words('und oder sowie sondern aber doch jedoch denn');

/** How the surrounding of a place is coded (also the order of `GESTURE_SURROUNDINGS`). */
export const SURROUNDING = Object.freeze({ NARRATION: 0, DIALOG: 1, UNCLEAR: 2 });
export const GESTURE_SURROUNDINGS = Object.freeze(['narration', 'dialog', 'unclear']);

const VERB_CODE = READING_POS_CODE.VERB;

/**
 * Forms of the auxiliaries of the perfect, a closed inflection table (it only decides which clauses are looked at; the participle must
 * still have the reading of a participle II of a verb of the lexicon). "sein" itself and "seine" are left out: they are also the possessive.
 */
const AUXILIARY_FORMS = new Map([
  ...'habe hast hat haben habt hatte hattest hatten hattet hätte hättest hätten hättet'
    .split(' ')
    .map((form) => [form, 'haben']),
  ...'bin bist ist sind seid war warst waren wart sei seist seien wäre wärst wären wärt'
    .split(' ')
    .map((form) => [form, 'sein']),
]);

/** The lexicon as lookup tables: verbs by base form, and the part a spelling of a base form belongs to. */
function buildIndex() {
  const byVerb = new Map();
  for (const entry of GESTURE_ENTRIES) {
    const list = byVerb.get(entry.verb);
    if (list) list.push(entry);
    else byVerb.set(entry.verb, [entry]);
  }
  const partOfLemma = new Map();
  for (const [part, lemmas] of Object.entries(GESTURE_PARTS)) for (const lemma of lemmas) partOfLemma.set(lemma, part);
  return { byVerb, partOfLemma };
}
const LEXICON = buildIndex();

const folded = (text) => text.normalize('NFC').toLowerCase();

/**
 * What the detector needs besides the view. Made once per run (the caches live as long as the run).
 * @param {{label:(lemmaId:number)=>string|undefined}} readings text of a base form id (the resolver of the worker)
 * @returns {{entriesOf:(lemmaId:number)=>readonly object[]|null}}
 */
export function createGestureLookup({ label }) {
  const memo = new Map();
  return {
    /** The lexicon entries of the verb with this base form id, or null. */
    /** The lexicon entries of a verb by its base form (text). */
    entriesOfLemma: (lemma) => LEXICON.byVerb.get(folded(lemma)) ?? null,
    entriesOf(lemmaId) {
      if (lemmaId === 0) return null;
      let found = memo.get(lemmaId);
      if (found === undefined) {
        const text = label(lemmaId);
        found = (text ? LEXICON.byVerb.get(folded(text)) : undefined) ?? null;
        memo.set(lemmaId, found);
      }
      return found;
    },
  };
}

/** The part that the reading of a word names, or null: every candidate must be a noun and a spelling of the same part. */
function partOfReading(reading) {
  if (reading === null || reading.certainty === 'unknown') return null;
  const candidates = candidatesOf(reading);
  if (candidates.length === 0) return null;
  let part = null;
  for (const candidate of candidates) {
    if (candidate.pos !== 'NOUN') return null;
    const found = LEXICON.partOfLemma.get(folded(candidate.lemma));
    if (found === undefined || (part !== null && found !== part)) return null;
    part = found;
  }
  return part;
}

/** The auxiliaries ("haben", "sein") that stand in the clause from `start` to `end`, as a Set; memoised per clause. */
function auxiliariesOf(view, start, end, foldedOf, memo) {
  let found = memo.get(start);
  if (found === undefined) {
    found = new Set();
    for (let k = start; k <= end; k++) {
      const lemma = AUXILIARY_FORMS.get(foldedOf(view, k));
      if (lemma) found.add(lemma);
    }
    memo.set(start, found);
  }
  return found;
}

/**
 * The entries of a participle II: the reading has a candidate that is the participle II of a verb of the lexicon, and no candidate that
 * is anything but a participial adjective; only entries whose auxiliary stands in the clause count (perfect, past perfect). Null: not one.
 */
function participleEntries(reading, lookup, auxiliaries) {
  if (reading === null || reading.certainty === 'unknown') return null;
  let lemma = null;
  for (const candidate of candidatesOf(reading)) {
    if (candidate.pos === 'ADJ') continue;
    if (candidate.pos !== 'VERB' || !candidate.verbForms?.includes('participle2')) return null;
    if (lemma !== null && lemma !== candidate.lemma) return null;
    lemma = candidate.lemma;
  }
  const entries = lemma === null ? null : lookup.entriesOfLemma(lemma);
  const counted = entries?.filter((entry) => auxiliaries.has(entry.aux)) ?? [];
  return counted.length > 0 ? counted : null;
}

/** Surrounding of the paragraph that holds word `i`, memoised per paragraph start. */
function surroundingOf(view, i, memo) {
  const { index } = view;
  const starts = index.paragraphStarts;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= i) low = mid;
    else high = mid - 1;
  }
  let surrounding = memo.get(low);
  if (surrounding === undefined) {
    const end = low + 1 < starts.length ? starts[low + 1] : index.count;
    let speech = false;
    let unclear = false;
    for (let k = starts[low]; k < end; k++) {
      const state = index.flags[k] & FLAG.SPEECH_MASK;
      if (state === SPEECH_STATE.SPEECH) speech = true;
      else if (state === SPEECH_STATE.UNKNOWN) unclear = true;
    }
    surrounding = unclear ? SURROUNDING.UNCLEAR : speech ? SURROUNDING.DIALOG : SURROUNDING.NARRATION;
    memo.set(low, surrounding);
  }
  return surrounding;
}

/**
 * Detects the gestures of one scene.
 * @param {{text:string, index:import('../token-index.mjs').TokenIndex}} view
 * @param {{lookup:ReturnType<typeof createGestureLookup>, foldedOf:(view:object, i:number)=>string,
 *          inScope:(view:object, i:number)=>boolean, readings:{readingOf:(view:object, i:number)=>(object|null)}}} env
 * @returns {{first:number, last:number, entry:object, surrounding:number}[]} places in word order of the verb
 */
export function detectGestures(view, { lookup, foldedOf, inScope, readings }) {
  const { index } = view;
  const places = [];
  const surroundings = new Map();
  const auxiliaries = new Map();
  for (let i = 0; i < index.count; i++) {
    const flags = index.flags[i];
    if ((flags & FLAG.SPEECH_MASK) !== SPEECH_STATE.NARRATION) continue;
    let entries = null;
    if (
      ((flags >> FLAG.LEMMA_SHIFT) & FLAG.LEMMA_MASK) === FLAG.LEMMA_SURE &&
      ((flags >> FLAG.POS_SHIFT) & FLAG.POS_MASK) === VERB_CODE
    ) {
      entries = lookup.entriesOf(index.lemmaId[i]);
    } else if ((flags & CAPITALIZED) === 0 && index.end[i] - index.start[i] >= 5 && /[tn]$/u.test(foldedOf(view, i))) {
      // A participle II is never sure in the index (it is also an adjective); the form is looked at when its clause has an auxiliary.
      const auxes = auxiliariesOf(view, clauseStartOf(index, i), clauseEndOf(index, i), foldedOf, auxiliaries);
      if (auxes.size > 0) entries = participleEntries(readings.readingOf(view, i), lookup, auxes);
    }
    if (entries === null || !inScope(view, i)) continue;
    // The segment of the verb: its clause, cut at the coordinating conjunctions on both sides.
    let from = i;
    const clauseStart = clauseStartOf(index, i);
    while (from > clauseStart && !CONJUNCTIONS.has(foldedOf(view, from - 1))) from--;
    let to = i;
    const clauseEnd = clauseEndOf(index, i);
    while (to < clauseEnd && !CONJUNCTIONS.has(foldedOf(view, to + 1))) to++;
    if (isNegated(view, i, from, to, foldedOf)) continue;
    // A separable particle at the end of the segment gives the verb another meaning ("nickte ein").
    const meant = entries.filter((entry) => !(i < to && entry.apart.includes(foldedOf(view, to))));
    if (meant.length === 0) continue;
    const alone = meant.find((entry) => entry.part === null);
    const place = alone
      ? { first: i, last: i, entry: alone }
      : nearestPair(view, i, from, to, meant, { foldedOf, readings });
    if (!place) continue;
    place.surrounding = surroundingOf(view, i, surroundings);
    places.push(place);
  }
  return places;
}

function isNegated(view, i, from, to, foldedOf) {
  for (let k = from; k <= to; k++) if (NEGATIONS.has(foldedOf(view, k))) return true;
  // "ohne zu nicken": the verb stands right after "zu", and "ohne", "statt" or "anstatt" opens the group before it.
  if (i > from && foldedOf(view, i - 1) === 'zu')
    for (let k = from; k < i - 1; k++) if (WITHOUT.has(foldedOf(view, k))) return true;
  return false;
}

/** The preposition that governs the part at `j` (a word of the segment that starts at `from`), or null. */
function governingPreposition(view, j, from, verb, foldedOf) {
  const { index } = view;
  for (let k = j - 1; k >= from && j - k <= PREPOSITION_REACH; k--) {
    if (k === verb) return null;
    const form = foldedOf(view, k);
    if (PREPOSITIONS.has(form)) return { at: k, form };
    if ((index.flags[k] & CAPITALIZED) !== 0 && (index.flags[k] & SENTENCE_INITIAL) === 0) return null; // another noun
  }
  return null;
}

/** The place of the nearest part of a pair entry of this verb, or null. */
function nearestPair(view, verb, from, to, entries, { foldedOf, readings }) {
  const { index } = view;
  let best = null;
  for (let distance = 1; distance <= GESTURE_REACH && best === null; distance++) {
    for (const j of [verb + distance, verb - distance]) {
      if (j < from || j > to || (index.flags[j] & CAPITALIZED) === 0) continue;
      if ((index.flags[j] & FLAG.SPEECH_MASK) !== SPEECH_STATE.NARRATION) continue;
      const part = partOfReading(readings.readingOf(view, j));
      if (part === null) continue;
      const governing = governingPreposition(view, j, from, verb, foldedOf);
      const link = governing ? governing.form : 'object';
      const entry = entries.find((candidate) => candidate.part === part && candidate.links.includes(link));
      if (!entry) continue;
      const first = Math.min(verb, j, governing ? governing.at : j);
      best = { first, last: Math.max(verb, j), entry };
      break;
    }
  }
  return best;
}
