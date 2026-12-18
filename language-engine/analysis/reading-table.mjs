// ReadingTable (package M2-1): the stored readings of the word forms in typed tables instead of one frozen object per
// form. A form takes one row of three 32 bit words (base form id, packed fields, shape); the alternatives of an ambiguous
// form take two words each in a second table. The condensed reading that `condenseReadings` builds is encoded into the
// row and decoded again on demand; the decoded object equals the condensed one in every field, in the order of the keys
// and in the order of `persons`, `numbers` and `alternatives` (`analysis-reading-table` compares both on many readings).
//
// Why: 59,000 forms as frozen objects took about 390 bytes each in the lane (object, arrays, strings), which with every
// other table of the worker lay at the edge of the 150 MiB budget. A row is 12 bytes plus 8 per alternative.
//
// The table never guesses: what cannot be encoded (a word class, mood or tense outside the vocabulary of the contract)
// is refused with `ReadingNotEncodable`; the caller treats the answer as refused. No clock, no randomness, no DOM.

import {
  READING_MOODS,
  READING_NUMBERS,
  READING_POS,
  READING_POS_CODE,
  READING_TENSES,
  READING_VERB_FORMS,
} from './contracts.mjs';
import { UNKNOWN_READING } from './readings.mjs';

export class ReadingNotEncodable extends Error {
  constructor(field) {
    super(`E_ANALYSIS_INVALID:reading.${field}`);
    this.name = 'ReadingNotEncodable';
  }
}

const CHUNK_BITS = 12;
const CHUNK_ROWS = 1 << CHUNK_BITS;
const CHUNK_MASK = CHUNK_ROWS - 1;
const ROW_WORDS = 3;
const ALT_WORDS = 2;
const MEMO_LINES = 1024;

// Packed word of a record (base form id is a word of its own): all 32 bits used.
const POS_SHIFT = 0; // 5 bits: code of READING_POS, 0 = absent
const FINITE_SHIFT = 5; // 2 bits: 0 absent, 1 false, 2 true
const TENSE_SHIFT = 7; // 2 bits: 0 absent, 1.. index in READING_TENSES + 1
const MOOD_SHIFT = 9; // 3 bits: 0 absent, 1.. index in READING_MOODS + 1
const PERSONS_SHIFT = 12; // 6 bits: up to three persons, 2 bits each (1..3), in order, 0 = none
const NUMBERS_SHIFT = 18; // 4 bits: up to two numbers, 2 bits each (1..2), in order, 0 = none
const CLASS_SHIFT = 22; // 5 bits: candidate class mask (`word-class.mjs`)
const VERB_FORMS_SHIFT = 27; // 4 bits: one bit per entry of READING_VERB_FORMS (M2-K), 0 = none
const INCOMPLETE_SHIFT = 31; // the core cut off this candidate list; candidate mask is evidence only, never a sure class

// Shape word of a row: certainty, number of alternatives and where they start.
const CERTAINTY_SHIFT = 0; // 2 bits: 0 unknown, 1 sure, 2 ambiguous
const ALT_COUNT_SHIFT = 2; // 4 bits
const ALT_START_SHIFT = 6; // 26 bits (index of the first alternative record)
const CERTAINTY = ['unknown', 'sure', 'ambiguous'];
const ALT_START_LIMIT = 2 ** 26;

const indexIn = (list, value, field) => {
  if (value === undefined) return 0;
  const at = list.indexOf(value);
  if (at < 0) throw new ReadingNotEncodable(field);
  return at + 1;
};

function packDigits(values, base, field, maxLength, maxValue) {
  if (values === undefined) return 0;
  if (!Array.isArray(values) || values.length > maxLength) throw new ReadingNotEncodable(field);
  let word = 0;
  for (let i = 0; i < values.length; i++) {
    const code = base(values[i]);
    if (!Number.isInteger(code) || code < 1 || code > maxValue) throw new ReadingNotEncodable(field);
    word |= code << (2 * i);
  }
  return word;
}

/** The verb forms of a record as one bit each; a value outside the vocabulary or a repeated one is refused. */
function packVerbForms(forms) {
  if (forms === undefined) return 0;
  if (!Array.isArray(forms) || forms.length > READING_VERB_FORMS.length) throw new ReadingNotEncodable('verbForms');
  let mask = 0;
  for (const form of forms) {
    const at = READING_VERB_FORMS.indexOf(form);
    if (at < 0 || (mask & (1 << at)) !== 0) throw new ReadingNotEncodable('verbForms');
    mask |= 1 << at;
  }
  return mask;
}

/** @param {{pos?:string, finite?:boolean, tense?:string, mood?:string, persons?:number[], numbers?:string[], verbForms?:string[]}} record */
function packFields(record) {
  const pos = record.pos === undefined ? 0 : (READING_POS_CODE[record.pos] ?? -1);
  if (pos < 0) throw new ReadingNotEncodable('pos');
  if (record.finite !== undefined && typeof record.finite !== 'boolean') throw new ReadingNotEncodable('finite');
  const finite = record.finite === undefined ? 0 : record.finite ? 2 : 1;
  const tense = indexIn(READING_TENSES, record.tense, 'tense');
  const mood = indexIn(READING_MOODS, record.mood, 'mood');
  const persons = packDigits(record.persons, (p) => p, 'persons', 3, 3);
  const numbers = packDigits(record.numbers, (n) => READING_NUMBERS.indexOf(n) + 1, 'numbers', 2, 2);
  const verbForms = packVerbForms(record.verbForms);
  return (
    (pos << POS_SHIFT) |
    (finite << FINITE_SHIFT) |
    (tense << TENSE_SHIFT) |
    (mood << MOOD_SHIFT) |
    (persons << PERSONS_SHIFT) |
    (numbers << NUMBERS_SHIFT) |
    (verbForms << VERB_FORMS_SHIFT)
  );
}

const digitsOf = (word, shift, bits) => {
  const out = [];
  const field = (word >>> shift) & ((1 << bits) - 1);
  for (let i = 0; i < bits / 2; i++) {
    const digit = (field >>> (2 * i)) & 3;
    if (digit === 0) break;
    out.push(digit);
  }
  return out;
};

/** The fields of a record in the order `condenseReadings` writes them. Writes into `target`; the lemma comes first. */
function unpackInto(target, lemma, packed) {
  if (lemma !== undefined) target.lemma = lemma;
  const pos = (packed >>> POS_SHIFT) & 31;
  if (pos !== 0) target.pos = READING_POS[pos - 1];
  const finite = (packed >>> FINITE_SHIFT) & 3;
  if (finite !== 0) target.finite = finite === 2;
  const tense = (packed >>> TENSE_SHIFT) & 3;
  if (tense !== 0) target.tense = READING_TENSES[tense - 1];
  const mood = (packed >>> MOOD_SHIFT) & 7;
  if (mood !== 0) target.mood = READING_MOODS[mood - 1];
  const persons = digitsOf(packed, PERSONS_SHIFT, 6);
  if (persons.length) target.persons = Object.freeze(persons);
  const numbers = digitsOf(packed, NUMBERS_SHIFT, 4);
  if (numbers.length) target.numbers = Object.freeze(numbers.map((n) => READING_NUMBERS[n - 1]));
  const forms = (packed >>> VERB_FORMS_SHIFT) & 15;
  if (forms !== 0) target.verbForms = Object.freeze(READING_VERB_FORMS.filter((_, at) => (forms & (1 << at)) !== 0));
  return target;
}

export class ReadingTable {
  #lemmaId;
  #lemmaText;
  #rows = [];
  #alts = [];
  #nextRow = 0;
  #nextAlt = 0;
  #freeRows = [];
  #freeAlts = [];
  #memo = new Array(MEMO_LINES).fill(null);
  #live = 0;

  /**
   * @param {{lemmaId:(lemma:string)=>number, lemmaText:(id:number)=>string}} lemmas the interner of base forms (it may throw when full)
   */
  constructor({ lemmaId, lemmaText }) {
    this.#lemmaId = lemmaId;
    this.#lemmaText = lemmaText;
  }

  /** Rows in use. */
  get size() {
    return this.#live;
  }

  /** Bytes of the tables (chunks that exist, in use or not). */
  get tableBytes() {
    return (this.#rows.length * CHUNK_ROWS * ROW_WORDS + this.#alts.length * CHUNK_ROWS * ALT_WORDS) * 4;
  }

  #row(slot) {
    return this.#rows[slot >>> CHUNK_BITS];
  }

  #newRow() {
    if (this.#freeRows.length) return this.#freeRows.pop();
    const slot = this.#nextRow++;
    if (this.#rows.length <= slot >>> CHUNK_BITS) this.#rows.push(new Uint32Array(CHUNK_ROWS * ROW_WORDS));
    return slot;
  }

  #newAlts(count) {
    const stack = this.#freeAlts[count];
    if (stack?.length) return stack.pop();
    const start = this.#nextAlt;
    if (start + count > ALT_START_LIMIT) throw new ReadingNotEncodable('alternatives');
    // A block never straddles a chunk border, so a record is addressed by one chunk.
    const room = CHUNK_ROWS - (start & CHUNK_MASK);
    const at = count > room ? start + room : start;
    this.#nextAlt = at + count;
    while (this.#alts.length * CHUNK_ROWS < this.#nextAlt) this.#alts.push(new Uint32Array(CHUNK_ROWS * ALT_WORDS));
    return at;
  }

  #writeAlt(index, lemma, packed) {
    const chunk = this.#alts[index >>> CHUNK_BITS];
    const at = (index & CHUNK_MASK) * ALT_WORDS;
    chunk[at] = lemma;
    chunk[at + 1] = packed;
  }

  /**
   * Stores a condensed reading; returns its row.
   * @param {import('./contracts.mjs').WordReading} reading
   * @param {number} [candidateMask] classes present in the observed candidates
   * @param {boolean} [incomplete] the core may have omitted candidates
   * @returns {number} slot
   * @throws {ReadingNotEncodable|import('./string-interner.mjs').InternerFullError}
   */
  add(reading, candidateMask = 0, incomplete = false) {
    const certainty = CERTAINTY.indexOf(reading.certainty);
    if (certainty < 0) throw new ReadingNotEncodable('certainty');
    const alternatives = reading.alternatives ?? [];
    if (alternatives.length > 15) throw new ReadingNotEncodable('alternatives');
    // Everything that can throw happens before a row or a block is taken.
    const lemma = reading.lemma === undefined ? 0 : this.#lemmaId(reading.lemma);
    if (!Number.isInteger(candidateMask) || candidateMask < 0 || candidateMask > 31) throw new ReadingNotEncodable('class');
    if (typeof incomplete !== 'boolean') throw new ReadingNotEncodable('incomplete');
    const packed = reading.certainty === 'unknown'
      ? ((candidateMask << CLASS_SHIFT) | (incomplete ? (1 << INCOMPLETE_SHIFT) : 0)) >>> 0
      : (packFields(reading) | (candidateMask << CLASS_SHIFT) | (incomplete ? (1 << INCOMPLETE_SHIFT) : 0)) >>> 0;
    const altRecords = alternatives.map((alt) => [this.#lemmaId(alt.lemma), packFields(alt)]);
    const start = altRecords.length ? this.#newAlts(altRecords.length) : 0;
    altRecords.forEach(([id, bits], k) => this.#writeAlt(start + k, id, bits));
    const slot = this.#newRow();
    const chunk = this.#row(slot);
    const at = (slot & CHUNK_MASK) * ROW_WORDS;
    chunk[at] = lemma;
    chunk[at + 1] = packed;
    chunk[at + 2] =
      ((certainty << CERTAINTY_SHIFT) | (altRecords.length << ALT_COUNT_SHIFT) | (start << ALT_START_SHIFT)) >>> 0;
    this.#live++;
    this.#forget(slot);
    return slot;
  }

  #shape(slot) {
    return this.#row(slot)[(slot & CHUNK_MASK) * ROW_WORDS + 2];
  }

  /** @returns {'unknown'|'sure'|'ambiguous'} */
  certaintyOf(slot) {
    return CERTAINTY[(this.#shape(slot) >>> CERTAINTY_SHIFT) & 3];
  }

  /** Base form id and word class code of a row (what the port `LemmaProvider` needs), without decoding the reading. */
  portOf(slot) {
    const chunk = this.#row(slot);
    const at = (slot & CHUNK_MASK) * ROW_WORDS;
    return { lemmaId: chunk[at], posCode: (chunk[at + 1] >>> POS_SHIFT) & 31 };
  }

  /** The class bit of every candidate, only when the list is complete and has exactly one class. */
  classBitOf(slot) {
    const chunk = this.#row(slot);
    const packed = chunk[(slot & CHUNK_MASK) * ROW_WORDS + 1];
    const mask = (packed >>> CLASS_SHIFT) & 31;
    return (packed & (1 << INCOMPLETE_SHIFT)) === 0 && mask !== 0 && (mask & (mask - 1)) === 0 ? mask : 0;
  }

  /** Classes represented among observed candidates, even when the core marks the list incomplete. */
  candidateClassMaskOf(slot) {
    const chunk = this.#row(slot);
    const packed = chunk[(slot & CHUNK_MASK) * ROW_WORDS + 1];
    return ((packed >>> CLASS_SHIFT) & 31) | ((packed & (1 << INCOMPLETE_SHIFT)) !== 0 ? 32 : 0);
  }

  #forget(slot) {
    const line = slot & (MEMO_LINES - 1);
    if (this.#memo[line]?.slot === slot) this.#memo[line] = null;
  }

  /**
   * The stored reading, as the frozen object `condenseReadings` built it. A few recently read rows are kept decoded.
   * @returns {import('./contracts.mjs').WordReading}
   */
  read(slot) {
    const line = slot & (MEMO_LINES - 1);
    const memo = this.#memo[line];
    if (memo?.slot === slot) return memo.reading;
    const reading = this.#decode(slot);
    this.#memo[line] = { slot, reading };
    return reading;
  }

  #decode(slot) {
    const shape = this.#shape(slot);
    const certainty = CERTAINTY[(shape >>> CERTAINTY_SHIFT) & 3];
    if (certainty === 'unknown') return UNKNOWN_READING;
    const chunk = this.#row(slot);
    const at = (slot & CHUNK_MASK) * ROW_WORDS;
    const lemmaId = chunk[at];
    const out = unpackInto({ certainty }, lemmaId === 0 ? undefined : this.#lemmaText(lemmaId), chunk[at + 1]);
    const count = (shape >>> ALT_COUNT_SHIFT) & 15;
    if (count > 0) {
      const start = shape >>> ALT_START_SHIFT;
      const alternatives = [];
      for (let k = 0; k < count; k++) {
        const index = start + k;
        const block = this.#alts[index >>> CHUNK_BITS];
        const word = (index & CHUNK_MASK) * ALT_WORDS;
        alternatives.push(Object.freeze(unpackInto({}, this.#lemmaText(block[word]), block[word + 1])));
      }
      out.alternatives = Object.freeze(alternatives);
    }
    return Object.freeze(out);
  }

  /** Releases a row and its alternatives for reuse. */
  free(slot) {
    const shape = this.#shape(slot);
    const count = (shape >>> ALT_COUNT_SHIFT) & 15;
    if (count > 0) (this.#freeAlts[count] ??= []).push(shape >>> ALT_START_SHIFT);
    this.#freeRows.push(slot);
    this.#live--;
    this.#forget(slot);
  }

  /** Drops every row; the memory of the tables is returned. */
  clear() {
    this.#rows = [];
    this.#alts = [];
    this.#nextRow = 0;
    this.#nextAlt = 0;
    this.#freeRows = [];
    this.#freeAlts = [];
    this.#memo.fill(null);
    this.#live = 0;
  }
}
