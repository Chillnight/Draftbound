// The style indicators of a scene (package M2-K): abstract nouns (nominal style), function verb constructions and fillers. Each
// detector walks the words of one scene view and returns the places (word ranges) of what its rule names and the number of
// words it had to abstain on (`unclassified`: the word looks like a candidate but its reading does not settle it). The passive
// is in `passive.mjs`. The definitions are in the explanation texts of the panel and in `definitions.mjs`.
//
// Nothing here guesses: a word counts only on the reading of the language core. A candidate whose reading is ambiguous in the
// point that matters is counted as `unclassified`, a candidate without a reading yet is asked for (`readings.missing`) and the
// figure waits (see `readings-handle.mjs`). Candidates are found through the table of forms (`form-table.mjs`), not by folding
// every word.

import { CAPITALIZED, SENTENCE_INITIAL } from '../contracts.mjs';
import { breaksBefore } from '../token-index.mjs';
import { FUNCTION_VERB_REACH } from './definitions.mjs';
import { clauseEndOf, clauseStartOf } from './clauses.mjs';
import { FORM_FLAG } from './form-table.mjs';
import { VERB_POS, candidatesOf } from './readings-handle.mjs';
import { FUNCTION_VERB_PAIRS, hasAbstractSuffix } from './style-data.mjs';

/**
 * @typedef {Object} IndicatorContext
 * @property {(view:object, i:number)=>boolean} inScope   the word is in the scope of the request (dialog filter, selection range)
 * @property {(view:object, i:number)=>string} foldedOf   the folded form of word i
 * @property {Uint8Array} formFlags                       candidate flags by form id (`form-table.mjs`)
 * @property {Set<string>} projectWords                  folded words of the project (names, own terms): never counted as abstract nouns
 * @property {import('./readings-handle.mjs').ReadingsHandle} readings
 */
/** @typedef {{first:number, last:number}} WordRange */
/** @typedef {{spans:WordRange[], unclassified:number}} Detection */

const isInnerCapital = (flags) => (flags & CAPITALIZED) !== 0 && (flags & SENTENCE_INITIAL) === 0;

/**
 * Is word i an abstract noun? 'yes': a sure noun whose base form ends in an abstract suffix. 'no': not a candidate, a name, a word
 * of the project, or a noun without the suffix. 'unclear': a reading that does not settle it (several readings, one of them an
 * abstract noun; no reading). 'pending': no reading yet (queued).
 * @returns {'yes'|'no'|'unclear'|'pending'}
 */
export function abstractNounVerdict(view, i, ctx) {
  if ((view.index.flags[i] & CAPITALIZED) === 0) return 'no';
  if ((ctx.formFlags[view.index.formId[i]] & FORM_FLAG.ABSTRACT) === 0 || ctx.projectWords.has(ctx.foldedOf(view, i)))
    return 'no';
  const reading = ctx.readings.readingOf(view, i);
  if (reading === null) return 'pending';
  if (reading.certainty === 'unknown') return 'unclear';
  const candidates = candidatesOf(reading);
  if (candidates.length > 0 && candidates.every((c) => c.pos === 'PROPN')) return 'no';
  if (reading.certainty === 'sure') return reading.pos === 'NOUN' && hasAbstractSuffix(reading.lemma) ? 'yes' : 'no';
  return candidates.some((c) => c.pos === 'NOUN' && hasAbstractSuffix(c.lemma)) ? 'unclear' : 'no';
}

/** Abstract nouns (nominal style, `nominal-1`): every sure noun with an abstract suffix, one place each. */
export function detectAbstractNouns(view, ctx) {
  const { index } = view;
  const spans = [];
  let unclassified = 0;
  for (let i = 0; i < index.count; i++) {
    if ((ctx.formFlags[index.formId[i]] & FORM_FLAG.ABSTRACT) === 0 || !ctx.inScope(view, i)) continue;
    const verdict = abstractNounVerdict(view, i, ctx);
    if (verdict === 'yes') spans.push({ first: i, last: i });
    else if (verdict === 'unclear') unclassified++;
  }
  return { spans, unclassified };
}

/**
 * The verbs a noun forms a function verb construction with: a Set of base forms when the noun is a sure noun of a pair of the
 * inventory, 'unclear' when it may be (several readings, one of them such a noun), null when it is not. Pending readings: 'pending'.
 */
function pairVerbs(view, i, ctx) {
  if (ctx.projectWords.has(ctx.foldedOf(view, i))) return null;
  const reading = ctx.readings.readingOf(view, i);
  if (reading === null) return 'pending';
  if (reading.certainty === 'unknown') return null;
  const verbsOf = (lemma) => FUNCTION_VERB_PAIRS.get(lemma.normalize('NFC').toLowerCase());
  if (reading.certainty === 'sure') return reading.pos === 'NOUN' ? (verbsOf(reading.lemma) ?? null) : null;
  return candidatesOf(reading).some((c) => c.pos === 'NOUN' && verbsOf(c.lemma)) ? 'unclear' : null;
}

/**
 * Is word j a form of one of the verbs? 'yes': every reading of the word is a form of one of them. 'no': no reading is. 'unclear':
 * some are, some are not (a participle that is also an adjective). 'pending': no reading yet.
 */
function verbVerdict(view, j, verbs, ctx) {
  if (isInnerCapital(view.index.flags[j])) return 'no';
  const reading = ctx.readings.readingOf(view, j);
  if (reading === null) return 'pending';
  const candidates = candidatesOf(reading);
  const hits = candidates.filter((c) => VERB_POS.has(c.pos) && verbs.has(c.lemma));
  if (hits.length === 0) return 'no';
  return hits.length === candidates.length ? 'yes' : 'unclear';
}

/**
 * Function verb constructions (`function-verb-2`): a pair of a noun and a verb of the inventory (`FUNCTION_VERB_PAIRS`) in the
 * pattern preposition + noun (no article between) and verb, in one clause, the verb at most `FUNCTION_VERB_REACH` words from the
 * phrase, before or after it. A preposition and a verb alone are no construction. One place per phrase, from the first to the last
 * word of the construction.
 */
export function detectFunctionVerbs(view, ctx) {
  const { index } = view;
  const spans = [];
  let unclassified = 0;
  for (let i = 1; i < index.count; i++) {
    if ((index.flags[i] & CAPITALIZED) === 0 || breaksBefore(index.flags[i])) continue;
    if ((ctx.formFlags[index.formId[i - 1]] & FORM_FLAG.PREPOSITION) === 0 || !ctx.inScope(view, i)) continue;
    const verbs = pairVerbs(view, i, ctx);
    if (verbs === 'unclear') unclassified++;
    if (!(verbs instanceof Set)) continue;
    const from = Math.max(clauseStartOf(index, i - 1), i - 1 - FUNCTION_VERB_REACH);
    const to = Math.min(clauseEndOf(index, i), i + FUNCTION_VERB_REACH);
    // The nearest candidate first: after the noun, then before the preposition, outwards.
    const order = [];
    for (let step = 1; step <= FUNCTION_VERB_REACH; step++) {
      if (i + step <= to) order.push(i + step);
      if (i - 1 - step >= from) order.push(i - 1 - step);
    }
    let found = -1;
    let doubtful = false;
    for (const j of order) {
      const verb = verbVerdict(view, j, verbs, ctx);
      if (verb === 'yes') {
        found = j;
        break;
      }
      if (verb === 'unclear') doubtful = true;
    }
    if (found >= 0) spans.push({ first: Math.min(i - 1, found), last: Math.max(i, found) });
    else if (doubtful) unclassified++;
  }
  return { spans, unclassified };
}

/**
 * Fillers (`filler-1`): a word of the filler inventory that has an adverb reading. A word that is an adjective as well does not
 * count at the end of its clause after other words of it ("Das war wirklich." is the adjective). A listed word without an adverb
 * reading is `unclassified`.
 */
export function detectFillers(view, ctx) {
  const { index } = view;
  const spans = [];
  let unclassified = 0;
  for (let i = 0; i < index.count; i++) {
    if ((ctx.formFlags[index.formId[i]] & FORM_FLAG.FILLER) === 0 || !ctx.inScope(view, i)) continue;
    const reading = ctx.readings.readingOf(view, i);
    if (reading === null) continue;
    const candidates = candidatesOf(reading);
    if (!candidates.some((c) => c.pos === 'ADV')) {
      unclassified++;
      continue;
    }
    // A word that is only an adverb counts wherever it stands. A word that is an adjective as well ("wirklich", "eigentlich") is
    // the adjective at the end of its clause after other words of it ("Das war wirklich."); anywhere else it is the adverb.
    const alsoOther = candidates.some((c) => c.pos !== 'ADV');
    const endsClause = i + 1 >= index.count || breaksBefore(index.flags[i + 1]);
    if (alsoOther && endsClause && !breaksBefore(index.flags[i])) continue;
    spans.push({ first: i, last: i });
  }
  return { spans, unclassified };
}
