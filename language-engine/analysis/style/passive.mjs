// The passive with "werden" (package M2-K, definition `passive-2`): a clause that holds a form of "werden" and a participle II of
// a verb. The clause is the run of words without punctuation (`clauses.mjs`). The readings of the language core decide what a word
// is; nothing is read from the spelling of a participle ("ge...t" is not looked for). A figure that needs the participle II needs
// the reading to carry the verb form (`verbForms` of a candidate, see `capabilities.mjs`); without it the figure abstains
// ('not available') and no place is reported.
//
// What is a passive here, and what is not:
//   - "wird gebaut", "gebaut wurde", "muss gebaut werden", "ist gebaut worden": counted.
//   - a state passive with "sein" ("Das Haus ist gebaut."): no form of "werden", not counted.
//   - "werden" as the future ("Er wird kommen."): no participle, not counted.
//   - "werden" as the copula ("Er wird müde.", "Sie wurde berühmt."): no verbal participle II, not counted. A participle that is
//     only an adjective in the lexicon (no verb reading with the participle) never counts.
//   - the future II ("Er wird gekommen sein."): a form of "werden", a participle and an infinitive of "sein" or "haben" without
//     "worden": not counted.
//   - "geworden" is the participle of the full verb: no passive marker.
// Two cases are not settled by the readings and are therefore not counted as passives but shown as not classified (`unclassified`),
// unless the clause holds a sure marker of the passive: "worden", or a preposition of the agent ("von", "durch"):
//   - the form after "werden" is at the same time an infinitive (verbs whose participle looks like the infinitive: verlassen,
//     vergessen, bekommen): "Sie wird den Raum verlassen." is a future, "Der Raum wird verlassen." a passive; the reading cannot tell;
//   - the form is a participle and also a plain adjective in the lexicon (bekannt): "Er wurde bekannt." is the copula or the passive.
// A participle that is only a participial adjective (gebaut, verrückt, betrunken: the lexicon has one entry of this kind for every
// participle) cannot be told from a verb participle by the lexicon and counts as a possible passive; the places are listed, so the
// author judges.

import { CAPITALIZED, SENTENCE_INITIAL } from '../contracts.mjs';
import { forEachClause } from './clauses.mjs';
import { FORM_FLAG } from './form-table.mjs';
import { VERB_POS, candidatesOf } from './readings-handle.mjs';
import { PERFECT_AUXILIARY_LEMMAS, WERDEN_LEMMA, WERDEN_PASSIVE_PARTICIPLE } from './style-data.mjs';

const has = (candidate, form) => Array.isArray(candidate.verbForms) && candidate.verbForms.includes(form);

/**
 * What the readings of the words of one clause say about the passive: `werden` (index of a form of "werden", -1: none),
 * `sure` and `doubtful` (index of the first participle II that settles the passive / that does not), the markers `worden`, `agent`
 * and `perfectInfinitive`.
 */
function readClause(view, from, to, ctx) {
  const { index } = view;
  const found = { werden: -1, sure: -1, doubtful: -1, perfectInfinitive: false, worden: false, agent: false };
  for (let i = from; i <= to; i++) {
    const flags = index.flags[i];
    if ((ctx.formFlags[index.formId[i]] & FORM_FLAG.AGENT) !== 0) found.agent = true;
    // A capitalised word inside a sentence is a noun or a name; a participle or a form of "werden" is not.
    if ((flags & CAPITALIZED) !== 0 && (flags & SENTENCE_INITIAL) === 0) continue;
    const reading = ctx.readings.readingOf(view, i);
    if (reading === null) continue;
    const folded = ctx.foldedOf(view, i);
    const candidates = candidatesOf(reading);
    // A lexical adjective beside the participle (an adjective reading that is not made of a participle): bekannt.
    const plainAdjective = candidates.some((c) => c.pos === 'ADJ' && !(c.verbForms?.length > 0));
    for (const candidate of candidates) {
      if (!VERB_POS.has(candidate.pos)) continue;
      if (candidate.lemma === WERDEN_LEMMA) {
        if (!has(candidate, 'participle2')) {
          if (found.werden < 0 && (ctx.formFlags[index.formId[i]] & FORM_FLAG.WERDEN) !== 0) found.werden = i;
        } else if (folded === WERDEN_PASSIVE_PARTICIPLE) {
          found.worden = true;
          if (found.werden < 0) found.werden = i;
        }
        continue;
      }
      if (has(candidate, 'participle2')) {
        const settled = !has(candidate, 'infinitive') && !plainAdjective;
        if (settled && found.sure < 0) found.sure = i;
        else if (!settled && found.doubtful < 0) found.doubtful = i;
      }
      // An infinitive of "sein" or "haben": by its verb form, or (the list of readings of "haben" is cut off by the core) because the
      // form is the base form itself, which is the infinitive.
      if (PERFECT_AUXILIARY_LEMMAS.has(candidate.lemma) && (has(candidate, 'infinitive') || folded === candidate.lemma))
        found.perfectInfinitive = true;
    }
  }
  return found;
}

/**
 * Passive clauses of a scene view. One place per clause, from the first to the last of the two words (the form of "werden" and the
 * participle). A clause whose participle is not settled and that has no marker counts in `unclassified`. The context must offer
 * `readings`, `inScope`, `foldedOf` and `formFlags` (see `indicators.mjs`).
 * @returns {import('./indicators.mjs').Detection}
 */
export function detectPassive(view, ctx) {
  const { index } = view;
  const spans = [];
  let unclassified = 0;
  forEachClause(index, 0, index.count, (from, to) => {
    let candidate = false;
    for (let i = from; i <= to; i++) {
      if ((ctx.formFlags[index.formId[i]] & FORM_FLAG.WERDEN) !== 0 && ctx.inScope(view, i)) {
        candidate = true;
        break;
      }
    }
    if (!candidate) return;
    const found = readClause(view, from, to, ctx);
    if (found.werden < 0 || (found.sure < 0 && found.doubtful < 0)) return;
    if (found.perfectInfinitive && !found.worden) return; // future II: "wird gekommen sein"
    const marked = found.worden || found.agent;
    const participle = found.sure >= 0 ? found.sure : marked ? found.doubtful : -1;
    const first = Math.min(found.werden, participle >= 0 ? participle : found.werden);
    if (!ctx.inScope(view, first)) return;
    if (participle < 0) unclassified++;
    else spans.push({ first, last: Math.max(found.werden, participle) });
  });
  return { spans, unclassified };
}
