// FormLemmaResolver (package M1-K): the readings of word forms in the worker. It implements the port `LemmaProvider`
// (`available`, `resolve`) of stage 1 and adds the full reading of a form for the detectors. The worker does not ask the
// language core itself (it has no access, and a second instance is not allowed, decision E1c): forms that nobody has
// looked up wait in `pending`, the bridge in the renderer fetches them from the utility and hands the answers back
// (`accept`). Until an answer is stored the form has no reading (`null`); a detector that needs readings treats a scene
// with missing readings as "not readable" (`createLemmaAccess`) and abstains instead of judging on part of the verbs.
//
// Bounded (24 MiB, least recently used first): when the cache is full the form that was read longest ago is dropped. A
// dropped form is simply missing again (queued when it is read, `null` until the answer is back), never a different reading,
// so a detector sees either the reading or "not readable yet". A change of the source of the readings (core build, lexicon, declared words) voids
// all stored answers. No clock, no randomness; the order of `pending` is the order of first request.
//
// Compact (package M2-1): the stored readings are rows of a `ReadingTable` (typed arrays); the cache maps a form key to its
// row. The readings that come out are the same frozen objects as before, decoded on demand. The base forms are interned once
// and shared by the rows, the port and the labels of the clusters (`lemmaText`). Two more answers for the panel: `loading()`
// says how far the readings of all forms are (the word class filter waits for them) and `complete` that they are all there
// (base form groups are only formed from a complete set). A bridge that reports `unavailable` with the reason `released`
// hands the answers and the queue back (the filter was switched off or cancelled); every other failure keeps them for the
// return of the bridge.

import { ESTIMATE } from './cache-estimates.mjs';
import { CAPITALIZED, READINGS_LIMITS, READINGS_PROVIDER_ID, SENTENCE_INITIAL } from './contracts.mjs';
import { stableHash } from './hash.mjs';
import { ReadingNotEncodable, ReadingTable } from './reading-table.mjs';
import { InternerFullError, StringInterner, ownString } from './string-interner.mjs';
import { candidateClassMask } from './word-class.mjs';
import { UNKNOWN_READING, condenseReadings, formKey, isLookupForm, parseFormKey } from './readings.mjs';

/** Reason of an `unavailable` bridge that hands the readings back (see above). */
export const RELEASED_REASON = 'released';

/** @typedef {'detached'|'ready'|'unavailable'} ResolverState */

/** @implements {import('./lemma-provider.mjs').LemmaProvider} */
export class FormLemmaResolver {
  id = READINGS_PROVIDER_ID;
  #cache = new Map(); // form key -> row of the table, the form read longest ago first
  #pending = new Set();
  #lemmas = new StringInterner({ maxEntries: 200_000, maxBytes: 16 * 1024 * 1024 });
  #table = new ReadingTable({
    lemmaId: (lemma) => this.#lemmas.intern(lemma),
    lemmaText: (id) => this.#lemmas.get(id),
  });
  #bytes = 0;
  #sumA = 0;
  #sumB = 0;
  #limited = 0;
  #state = 'detached';
  #reason;
  #revision = null;
  #version = 0;
  #listeners = new Set();
  #limits;

  /** @param {{cacheEntries?:number, pendingEntries?:number, cacheBytes?:number}} [limits] */
  constructor({
    cacheEntries = READINGS_LIMITS.cacheEntries,
    pendingEntries = READINGS_LIMITS.pendingEntries,
    cacheBytes = READINGS_LIMITS.cacheBytes,
  } = {}) {
    this.#limits = { cacheEntries, pendingEntries, cacheBytes };
  }

  /** True while the bridge to the language core works. The indexer calls `resolve` only then. */
  get available() {
    return this.#state === 'ready';
  }

  /** Counter of changes of what the resolver answers (new answers, voided answers, state changes). */
  get version() {
    return this.#version;
  }

  /**
   * Token of the content of the readings for the revisions (`withReadings`): 'none' while the bridge is not ready, otherwise
   * the number of stored answers and two sums over a hash of each answer. The sums do not depend on the order in which the
   * answers arrived, so the same readings give the same token in every session.
   */
  get contentToken() {
    if (this.#state !== 'ready') return 'none';
    const hex = (n) => n.toString(16).padStart(8, '0');
    return `r1.${this.#cache.size}.${hex(this.#sumA)}${hex(this.#sumB)}`;
  }

  /** Text of a base form id of the port (`resolve`), or '' for an id that is not in use. */
  lemmaText(id) {
    return this.#lemmas.get(id);
  }

  /**
   * How far the readings of all forms are: `{done, total}` while forms wait for their answer, else null. Forms are queued
   * when they are met (the bridge becomes ready, a scene is indexed), so `total` grows with what is found.
   * @returns {{done:number, total:number}|null}
   */
  loading() {
    if (this.#state !== 'ready' || this.#pending.size === 0) return null;
    return { done: this.#cache.size, total: this.#cache.size + this.#pending.size };
  }

  /** True when the cache could not hold or queue every form (answers were dropped or refused): the readings are not complete. */
  get overflowed() {
    return this.#limited > 0;
  }

  /** True when the bridge is ready, every met form has its answer and none was dropped: the base form of a sure reading is final. */
  get complete() {
    return this.#state === 'ready' && this.#pending.size === 0 && this.#limited === 0 && this.#cache.size > 0;
  }

  #mix(key, reading, sign) {
    const h = stableHash([key, reading]);
    this.#sumA = (this.#sumA + sign * Number.parseInt(h.slice(0, 8), 16)) >>> 0;
    this.#sumB = (this.#sumB + sign * Number.parseInt(h.slice(8, 16), 16)) >>> 0;
  }

  get state() {
    return this.#state;
  }

  get reason() {
    return this.#reason;
  }

  /** Source of the stored readings as the bridge reported it, or null. Part of every result that depends on readings. */
  get revision() {
    return this.#revision;
  }

  /** @param {()=>void} listener @returns {()=>void} unsubscribe */
  onChange(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed() {
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  #enqueue(key) {
    if (this.#pending.has(key)) return;
    if (this.#pending.size >= this.#limits.pendingEntries) {
      this.#limited++; // the form is not asked for: the readings cannot be complete
      return;
    }
    this.#pending.add(ownString(key)); // the key may be a piece of the text of a scene: it must not keep that text alive
  }

  /** The row of a key (it becomes the most recently used one); asks for the reading (queues the key) when it is not stored. */
  #lookup(key) {
    const slot = this.#cache.get(key);
    if (slot !== undefined) {
      // The entry is made the newest one under a key of its own: the asked form may be a piece of the text of a scene (see `ownString`).
      this.#cache.delete(key);
      this.#cache.set(ownString(key), slot);
      return slot;
    }
    this.#enqueue(key);
    return undefined;
  }

  // --- the port ----------------------------------------------------------------------------------------------------

  /**
   * Port `LemmaProvider.resolve`: lemma and word class of a word, or null when there is no answer yet. The form is asked as it
   * stands in the text, with its capitalisation and, for a capitalised word, its place at the start of a sentence (the core
   * then reads both spellings and an unequal result is ambiguous). A noun therefore never gets the base form of a verb that
   * looks like its lower case spelling (*Haus*, *Band*, *Tag*). Without the surface in `context` the port gives no reading:
   * the folded form alone cannot tell *Haus* from *haus*, and it is never guessed.
   * @param {string} foldedForm
   * @param {{surface:string, sentenceInitial?:boolean}} [context] the word as written and its place in the sentence
   * @returns {import('./lemma-provider.mjs').LemmaReading|null}
   */
  resolve(foldedForm, context) {
    if (typeof context?.surface !== 'string' || !isLookupForm(foldedForm)) return null;
    const key = formKey(context.surface, context.sentenceInitial === true);
    if (!isLookupForm(parseFormKey(key).form)) return null;
    const slot = this.#lookup(key);
    if (slot === undefined || this.#table.certaintyOf(slot) === 'unknown') return null;
    const { lemmaId, posCode } = this.#table.portOf(slot);
    // Lemma and class settled: sure (the mood may be open); otherwise ambiguous without a base form id.
    if (lemmaId === 0 || posCode === 0) return { lemmaId: 0, certainty: 'ambiguous', pos: 0 };
    return { lemmaId, certainty: 'sure', pos: posCode };
  }

  /**
   * The reading of a form as written in the text.
   * @param {string} surface @param {{sentenceInitial?:boolean}} [options]
   * @returns {import('./contracts.mjs').WordReading|null} null: not looked up yet (the form is queued)
   */
  readingOf(surface, { sentenceInitial = false } = {}) {
    const key = formKey(surface, sentenceInitial);
    if (!isLookupForm(parseFormKey(key).form)) return UNKNOWN_READING;
    const slot = this.#lookup(key);
    return slot === undefined ? null : this.#table.read(slot);
  }

  /**
   * Prefetch: queues the form when it has no reading yet. A form that is never looked up (a number, a form that is too long) has
   * the reading "unknown" at once and is not queued, as in `readingOf` and `resolve`.
   * @returns {boolean} true when a reading is stored
   */
  prefetch(surface, sentenceInitial = false) {
    const key = formKey(surface, sentenceInitial);
    if (!isLookupForm(parseFormKey(key).form)) return true;
    return this.#lookup(key) !== undefined;
  }

  /**
   * The word class bit (`word-class.mjs`) that ALL readings of a form share, for the form as written and at the place in the
   * sentence (`sentenceInitial` only counts for a capitalised form: the core then reads both spellings). 0: no sure class (several
   * classes, no reading, a list the core cut off, not looked up). `undefined` while the answer is not stored (the form is queued).
   * @param {string} surface @param {boolean} [sentenceInitial]
   * @returns {number|undefined}
   */
  wordClassBit(surface, sentenceInitial = false) {
    const key = formKey(surface, sentenceInitial);
    if (!isLookupForm(parseFormKey(key).form)) return 0;
    const slot = this.#lookup(key);
    return slot === undefined ? undefined : this.#table.classBitOf(slot);
  }

  /** Classes represented by observed candidates, including a same-class list the core marked incomplete. */
  wordClassCandidateMask(surface, sentenceInitial = false) {
    const key = formKey(surface, sentenceInitial);
    if (!isLookupForm(parseFormKey(key).form)) return 0;
    const slot = this.#lookup(key);
    if (slot === undefined) return undefined;
    return this.#table.candidateClassMaskOf(slot);
  }

  // --- the bridge --------------------------------------------------------------------------------------------------

  /**
   * The next forms to look up, in the order they were asked for.
   * @param {number} limit
   * @returns {{forms:import('./contracts.mjs').FormRequest[], remaining:number}}
   */
  nextPending(limit) {
    const forms = [];
    for (const key of this.#pending) {
      if (forms.length >= limit) break;
      const { form, sentenceInitial } = parseFormKey(key);
      forms.push(sentenceInitial ? { form, sentenceInitial } : { form });
    }
    return { forms, remaining: this.#pending.size - forms.length };
  }

  /**
   * State of the bridge. A different `revision` than the stored one voids all stored answers (the source changed). The reason
   * `released` (see the head of the file) gives the answers and the queue back.
   * @param {import('./contracts.mjs').BridgeState} bridge
   */
  setBridge({ state, reason, revision }) {
    const before = `${this.#state}|${this.#reason ?? ''}`;
    let voided = false;
    if (revision !== undefined && this.#revision !== null && revision !== this.#revision) voided = this.#void();
    if (state === 'unavailable' && reason === RELEASED_REASON) {
      voided = this.#void() || voided;
      this.#pending.clear();
      this.#revision = null;
    }
    if (revision !== undefined) this.#revision = revision;
    this.#state = state;
    this.#reason = state === 'ready' ? undefined : reason;
    if (voided || before !== `${this.#state}|${this.#reason ?? ''}`) this.#changed();
  }

  #void() {
    const had = this.#cache.size > 0;
    this.#cache.clear();
    this.#table.clear();
    this.#bytes = 0;
    this.#sumA = 0;
    this.#sumB = 0;
    this.#limited = 0;
    return had;
  }

  #costOf(key, alternatives) {
    return key.length * 2 + ESTIMATE.resolverEntry + alternatives * ESTIMATE.resolverAlternative;
  }

  /**
   * Stores answers of the bridge (entries already checked by `normalizeFormEntry`). Entries that name a failure
   * (`unavailable`, `budget-limited`) stay queued; `unsupported` and `unknown` are stored as "no reading".
   * @param {import('./contracts.mjs').FormEntry[]} entries
   * @returns {{accepted:number, deferred:number, refused:number}}
   */
  accept(entries) {
    let accepted = 0;
    let deferred = 0;
    let refused = 0;
    for (const entry of entries) {
      if (entry.status === 'unavailable' || entry.status === 'budget-limited') {
        deferred++;
        continue;
      }
      const key = formKey(entry.form, entry.sentenceInitial === true);
      this.#pending.delete(key);
      const reading =
        entry.status === 'ok'
          ? condenseReadings(entry.candidates ?? [], { incomplete: entry.incomplete === true })
          : UNKNOWN_READING;
      const cost = this.#costOf(key, reading.alternatives?.length ?? 0);
      if (cost > this.#limits.cacheBytes) {
        // An answer that does not fit even into an empty cache.
        refused++;
        this.#limited++;
        continue;
      }
      // The class that all readings of a complete list share (a list the core cut off has none: it may lack readings).
      const candidateMask = entry.status === 'ok' ? candidateClassMask(entry.candidates ?? []) : 0;
      let slot;
      try {
        slot = this.#table.add(reading, candidateMask, entry.incomplete === true);
      } catch (error) {
        // No room for a base form (interner full) or a value outside the vocabulary: refused, never stored half.
        if (!(error instanceof InternerFullError || error instanceof ReadingNotEncodable)) throw error;
        refused++;
        this.#limited++;
        continue;
      }
      const old = this.#cache.get(key);
      if (old !== undefined) {
        const oldReading = this.#table.read(old);
        this.#mix(key, oldReading, -1);
        this.#bytes -= this.#costOf(key, oldReading.alternatives?.length ?? 0);
        this.#cache.delete(key);
        this.#table.free(old);
      }
      this.#bytes += cost;
      this.#cache.set(key, slot);
      this.#mix(key, reading, 1);
      this.#evictToFit();
      accepted++;
    }
    if (accepted > 0) this.#changed();
    return { accepted, deferred, refused };
  }

  /** Drops the least recently used answers until the entry and byte limits hold again (the newest answer stays). */
  #evictToFit() {
    while (
      this.#cache.size > 1 &&
      (this.#cache.size > this.#limits.cacheEntries || this.#bytes > this.#limits.cacheBytes)
    ) {
      const [oldKey, oldSlot] = this.#cache.entries().next().value;
      const oldReading = this.#table.read(oldSlot);
      this.#cache.delete(oldKey);
      this.#bytes -= this.#costOf(oldKey, oldReading.alternatives?.length ?? 0);
      this.#mix(oldKey, oldReading, -1);
      this.#table.free(oldSlot);
      this.#limited++;
    }
  }

  /** Sizes only, never content. */
  stats() {
    return {
      state: this.#state,
      ...(this.#reason ? { reason: this.#reason } : {}),
      revision: this.#revision,
      version: this.#version,
      cached: this.#cache.size,
      pending: this.#pending.size,
      bytes: this.#bytes,
      lemmas: this.#lemmas.size - 1,
      limited: this.#limited,
    };
  }

  /**
   * Forgets everything: stored answers (also the `unsupported` ones), waiting forms, base form ids, source and state. The
   * state returns to `detached`; the bridge reports itself again with the next epoch. Listeners stay.
   */
  reset() {
    this.#void();
    this.#lemmas.clear();
    this.#pending.clear();
    this.#state = 'detached';
    this.#reason = undefined;
    this.#revision = null;
    this.#changed();
  }

  /** Frees everything (end of the worker or of the session). */
  dispose() {
    this.reset();
    this.#listeners.clear();
  }
}

// --- the access of a detector ----------------------------------------------------------------------------------------

/** Words that are not capitalised inside a sentence: nouns and names are, so a verb reader does not need them. */
export const notInnerCapitalized = (index) => (i) =>
  (index.flags[i] & CAPITALIZED) === 0 || (index.flags[i] & SENTENCE_INITIAL) !== 0;

/**
 * `DetectorContext.lemmas` for one scene: `lemma(i)` is the reading of word `i`. `available` is false when the resolver
 * has no bridge or when some needed word has no reading yet (those words are queued); `reason` says which. A detector
 * that abstains on `available: false` never judges on part of the readings.
 * @param {FormLemmaResolver} resolver
 * @param {{text:string, index:import('./token-index.mjs').TokenIndex}} scene
 * @param {{needs?:(i:number)=>boolean}} [options] words that must be read; default all words
 * @returns {import('./contracts.mjs').ReadingAccess & {reason?:string, missing:number, revision:string|null}}
 */
export function createLemmaAccess(resolver, { text, index }, { needs = () => true } = {}) {
  const surfaceOf = (i) => text.slice(index.start[i], index.end[i]);
  const initialOf = (i) => (index.flags[i] & SENTENCE_INITIAL) !== 0;
  let missing = 0;
  if (resolver.available) {
    for (let i = 0; i < index.count; i++) {
      if (needs(i) && !resolver.prefetch(surfaceOf(i), initialOf(i))) missing++;
    }
  }
  const usable = resolver.available && missing === 0;
  return Object.freeze({
    available: usable,
    ...(usable ? {} : { reason: resolver.available ? 'readings-pending' : (resolver.reason ?? 'no-bridge') }),
    missing,
    revision: resolver.revision,
    lemma: (i) => (resolver.available ? resolver.readingOf(surfaceOf(i), { sentenceInitial: initialOf(i) }) : null),
  });
}
