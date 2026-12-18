// Which word forms the style detectors look at (package M2-K): one byte per form of the interner, built once and extended when new
// forms arrive. A detector tests the byte of a word (`flags[formId[i]]`) instead of folding and looking up every word of a
// scene, which is what makes the four style figures cheap on a project of 450,000 words. The table only says which words are
// candidates (a form of "werden", a filler, a noun that may be abstract, a preposition); the reading decides.

import {
  FILLER_FORMS,
  PASSIVE_AGENT_PREPOSITIONS,
  PREPOSITIONS,
  WERDEN_FORMS,
  mayBeAbstractNoun,
} from './style-data.mjs';

export const FORM_FLAG = Object.freeze({ WERDEN: 1, FILLER: 2, ABSTRACT: 4, PREPOSITION: 8, AGENT: 16 });

const cache = new WeakMap();

/**
 * @param {import('../string-interner.mjs').StringInterner} interner
 * @returns {Uint8Array} flags by form id (index 0 unused)
 */
export function formFlags(interner) {
  let entry = cache.get(interner);
  if (!entry) {
    entry = { table: new Uint8Array(0), filled: 1 };
    cache.set(interner, entry);
  }
  if (entry.filled > interner.size) entry = { table: new Uint8Array(0), filled: 1 }; // the interner was cleared
  cache.set(interner, entry);
  if (entry.filled >= interner.size) return entry.table;
  // Amortised growth: the table is replaced only when the forms outgrow it, and then by one twice as large, so its size stays
  // within twice the number of forms however many calls find a new form (a scene change that brings one word asks again).
  let { table } = entry;
  if (interner.size > table.length) {
    table = new Uint8Array(Math.max(interner.size, table.length * 2, 64));
    table.set(entry.table);
  }
  for (let id = entry.filled; id < interner.size; id++) {
    const form = interner.get(id);
    let flags = 0;
    if (WERDEN_FORMS.has(form)) flags |= FORM_FLAG.WERDEN;
    if (FILLER_FORMS.has(form)) flags |= FORM_FLAG.FILLER;
    if (mayBeAbstractNoun(form)) flags |= FORM_FLAG.ABSTRACT;
    if (PREPOSITIONS.has(form)) flags |= FORM_FLAG.PREPOSITION;
    if (PASSIVE_AGENT_PREPOSITIONS.has(form)) flags |= FORM_FLAG.AGENT;
    table[id] = flags;
  }
  entry.table = table;
  entry.filled = interner.size;
  return table;
}

/** Bytes the table of an interner holds (diagnostics and tests; 0 before the first call). */
export const formFlagsCapacity = (interner) => cache.get(interner)?.table.length ?? 0;
