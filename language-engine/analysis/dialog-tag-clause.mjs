// The clause in front of a verb of saying (package M3-0b): which words can still hold its subject. Fronted sentence adverbs,
// one short fronted phrase, the last clause of a compound sentence. Closed classes only. Used by `dialog-tag-subjects.mjs` and
// `dialog-tag-coordination.mjs`.

import { FUNCTION_WORD_CLASSES } from './function-words.mjs';
import { isSubjectForm, words } from './dialog-tags.mjs';

export const PREPOSITIONS = words(FUNCTION_WORD_CLASSES.prepositions);
export const CONJUNCTIONS = words(FUNCTION_WORD_CLASSES.conjunctions);

/**
 * Sentence adverbs and conjunctions in front of a verb of saying that can open a sentence and are never a name ("Dann fragte
 * Anna:"). A closed class; adverbs of manner (leise, laut) are open and stay ambiguous.
 */
export const FRONTED = words(
  'dann da darauf danach plötzlich schließlich nun doch und aber also endlich jetzt hier dort sofort wieder nur noch schon ' +
    'auch so nie immer oft bald später inzwischen dabei dennoch trotzdem deshalb daher sodann zuletzt zuerst oder denn sondern'
);

/** The leading words of a clause that cannot be a subject: a fronted sentence adverb or conjunction. */
export function stripFronted(tokens) {
  let from = 0;
  while (from < tokens.length && FRONTED.has(tokens[from].form)) from++;
  return tokens.slice(from);
}

/** Connectors: a clause in front of the verb that holds one of them is a compound sentence, not a fronted phrase. */
const CONNECTORS = words('und aber doch oder sondern denn');
/** The longest fronted phrase: a preposition and three more words. */
const MAX_FRONTED_WORDS = 4;

/**
 * Whether what stands in front of the verb in the clause of the tag is nothing or exactly one short fronted phrase: a single word
 * without a comma ("Dann", "Da", "Leise") or a preposition with at most three more words, without a comma and without a connector
 * ("Am nächsten Morgen", "Bis Mitternacht", "Im Hause Berg"). Only then is the word behind the verb read as the subject. Anything
 * else is a clause of its own or a compound sentence ("Am Abend kam Mutter herein und fragte Paul:", "Da kam Mutter, fragte
 * Paul:"), and the word behind the verb is more likely the person spoken to: no subject. A subordinate clause in front of the verb
 * ("Als er ging, sagte Anna:") is not read either (decision of the project lead, rework 5, 2026-11-11: precision before recall).
 * @param {{form:string, comma:boolean}[]} before the words in front of the verb (all of the clause)
 * @param {{comma:boolean}} verb
 */
export function isFrontedPhrase(before, verb) {
  // A comma right in front of the verb ends the clause, whatever stands in front of the comma, also nothing that the reader kept
  // ("Ort 1989, rief Anna:": the number breaks the stretch of words, the comma stays on the verb).
  if (verb.comma) return false;
  // Every comma in front of the verb counts, also the one in front of the first word that the reader kept ("Anna ging 1989, dann
  // fragte Paul:"); the comma behind the closing mark of the speech before has been taken away by then.
  if (before.some((token) => CONNECTORS.has(token.form) || token.comma)) return false;
  // Words in front of a number or a bracket are gone from the words, but they stood there: the clause is a fronted phrase only when
  // they began with a preposition and all together are not more than a short phrase ("Im Jahr 1989 rief Anna:", but not "Er öffnete
  // Paul 1989 dann fragte Paul:").
  const head = before[0] ?? verb;
  if (head.dropped) return PREPOSITIONS.has(head.lead) && head.dropped + before.length <= MAX_FRONTED_WORDS;
  if (before.length === 0) return true;
  // A single conjunction is no phrase ("Entweder sagte Anna:", "Sondern sagte Anna:").
  if (before.length === 1) return !CONJUNCTIONS.has(before[0].form);
  return PREPOSITIONS.has(before[0].form) && before.length <= MAX_FRONTED_WORDS;
}

/**
 * The words in front of the verb that can hold its subject: the last clause. A comma right before the verb puts the subject
 * out of reach ("Anna, die müde war, sagte:"); a comma after a lower case word starts a new clause ("Anna ging, Paul sagte:");
 * a comma after a capitalised word is a list or an apposition ("Anna, Paul, Maria sagten:"): no subject.
 */
export function lastClause(left, verb) {
  if (verb.comma || left.length === 0) return [];
  let from = left.length - 1;
  while (from > 0 && !left[from].comma) from--;
  if (from === 0) return left;
  const before = left[from - 1];
  return before.capital || isSubjectForm(before.form, false) ? [] : left.slice(from);
}
