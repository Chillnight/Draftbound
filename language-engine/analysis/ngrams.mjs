// Word groups of two to five words (EX-S05). A group never reaches over a scene, a paragraph, a sentence or a change
// between speech and narration, and punctuation inside a group is a boundary: two words belong together only if
// nothing but plain spaces separates them (flag BREAK_BEFORE, set by the indexer). The groups are computed from the
// scene indexes, not from text pieces, so no piece boundary can create or duplicate a group.
//
// One length per run, in two passes. Pass 1 counts every group in a filter of saturating byte counters, addressed by a hash of the
// group (a numeric key of the two form ids for groups of two words, 21 bits each, a 53-bit hash of the ids for longer groups); a
// slot that reached the minimum count may hold a repeated group. Pass 2 re-reads only the places whose slot reached the minimum and
// counts them exactly (groups of two words: a table by the numeric key; longer groups: by the form tuple), so a collision can never
// merge two groups, and the result does not depend on the filter. The filter has a size of its own (at most 16 MiB, 4 MiB for
// 450,000 words) and is kept by the session from run to run (`NgramScratch`), the exact table only holds the repeated groups: the
// tables of a run were the largest arrays of the worker and the arrays of dropped tables are freed only by a collection (package
// M2-1, Nacharbeit 5). Only the rows that can be reached (LIMITS.reachable) are built as objects with their key text.

import { FLAG } from './token-index.mjs';
import { LIMITS } from './contracts.mjs';
import { DEFAULT_SLICE_WORDS, macrotaskYield, runSliced } from './slicing.mjs';
import { compareCodeUnits, round3 } from './aggregate.mjs';
import { CountTable } from './count-table.mjs';

const PACK = 2 ** 21;
const HIGH = 4294967296;
/** Largest minimum count the byte counters of the filter can show (they saturate at the minimum). */
const FILTER_MAX_MIN_COUNT = 255;

/** The filter bytes of the runs of one session, kept from one run to the next. `release` gives them up; one run at a time uses them. */
export class NgramScratch {
  #bytes = null;

  /** A cleared filter of `size` bytes (a view of the kept bytes, which grow when more are asked for). */
  filter(size) {
    if (!this.#bytes || this.#bytes.length < size) this.#bytes = new Uint8Array(size);
    return this.#bytes.subarray(0, size).fill(0);
  }

  release() {
    this.#bytes = null;
  }
}

/** Size of the filter for a text of `words` words: a power of two of about eight slots a word, 64 KiB to 16 MiB. */
function filterSize(words) {
  return 2 ** Math.min(24, Math.max(16, Math.ceil(Math.log2(Math.max(1, words) * 8))));
}

/** Slot of a numeric key (below 2^53) in a filter whose size is a power of two. */
function filterSlot(key, mask) {
  let h = Math.imul((key >>> 0) ^ Math.imul(Math.floor(key / HIGH) >>> 0, 0x85ebca6b), 0x9e3779b1);
  h ^= h >>> 15;
  return (Math.imul(h, 0x2c1b3c6d) >>> 0) & mask;
}

function gramHash(ids, end, n) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let k = end - n + 1; k <= end; k++) {
    const v = ids[k];
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ (v + k - end), 0x27d4eb2d);
    h2 ^= h2 >>> 15;
  }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 2097151);
}

/** Resumable walk over the words of several views; calls `onGram(view, last, viewNumber)` at the last word of every group. */
class GramWalk {
  #views;
  #n;
  #inScope;
  #v = 0;
  #i = 0;
  #run = 0;
  scopeWords = 0;
  seen = 0;

  constructor(views, n, inScope) {
    this.#views = views;
    this.#n = n;
    this.#inScope = inScope;
  }

  /** @returns {boolean} true when the walk is complete */
  step(budget, onGram) {
    let processed = 0;
    while (this.#v < this.#views.length && processed < budget) {
      const view = this.#views[this.#v];
      const { index } = view;
      while (this.#i < index.count && processed < budget) {
        const i = this.#i++;
        processed++;
        this.seen++;
        if (!this.#inScope(view, i)) {
          this.#run = 0;
          continue;
        }
        this.scopeWords++;
        this.#run = index.flags[i] & FLAG.BREAK_BEFORE ? 1 : this.#run + 1;
        if (this.#run >= this.#n) onGram(view, i, this.#v);
      }
      if (this.#i >= index.count) {
        this.#v++;
        this.#i = 0;
        this.#run = 0;
      }
    }
    return this.#v >= this.#views.length;
  }
}

/**
 * @typedef {Object} NgramRow @property {string} key forms joined by a space @property {number} n @property {number} count
 * @property {number} perThousand @property {number} scenes
 */

/**
 * The rows that can be reached, in the order count (descending), then key text (by UTF-16 code units). Only candidates
 * that can be among the first `reachable` get a key text: everything above the count of the cut is in, and of the groups
 * at that count the first by key text.
 * @param {number[]|Uint32Array} order candidate numbers
 * @param {(candidate:number)=>number} countOf @param {(candidate:number)=>string} keyOf
 */
function reachableOrder(order, countOf, keyOf, reachable) {
  const sorted = Array.from(order).sort((a, b) => countOf(b) - countOf(a));
  if (sorted.length <= reachable)
    return sorted
      .map((candidate) => ({ candidate, key: keyOf(candidate) }))
      .sort((a, b) => countOf(b.candidate) - countOf(a.candidate) || compareCodeUnits(a.key, b.key));
  const cut = countOf(sorted[reachable - 1]);
  const above = sorted.filter((candidate) => countOf(candidate) > cut);
  const level = sorted.filter((candidate) => countOf(candidate) === cut);
  const rows = above
    .map((candidate) => ({ candidate, key: keyOf(candidate) }))
    .sort((a, b) => countOf(b.candidate) - countOf(a.candidate) || compareCodeUnits(a.key, b.key));
  const same = level
    .map((candidate) => ({ candidate, key: keyOf(candidate) }))
    .sort((a, b) => compareCodeUnits(a.key, b.key));
  return rows.concat(same.slice(0, reachable - rows.length));
}

/**
 * @param {import('./aggregate.mjs').SceneView[]} views
 * @param {import('./string-interner.mjs').StringInterner} interner
 * @param {{n:number, minCount:number, inScope:(view:object, i:number)=>boolean, sliceWords?:number, isCancelled?:()=>boolean,
 *          yieldFn?:()=>Promise<void>, onProgress?:(done:number)=>void, scratch?:NgramScratch}} options
 *   scratch: the kept filter bytes of the session (one run at a time); without it each run allocates its own
 * @returns {Promise<{rows:NgramRow[], total:number, scopeWords:number}>} rows: the first LIMITS.reachable by count
 */
export async function buildNgrams(
  views,
  interner,
  { n, minCount, inScope, sliceWords = DEFAULT_SLICE_WORDS, isCancelled, yieldFn = macrotaskYield, onProgress, scratch }
) {
  const words = views.reduce((sum, view) => sum + view.index.count, 0);
  const control = { budget: sliceWords, isCancelled, yieldFn };
  const rowOf = (tuple, count, scenes, scopeWords, key) => ({
    key,
    n,
    count,
    perThousand: scopeWords ? round3((count * 1000) / scopeWords) : 0,
    scenes,
    tuple,
  });

  // Pass 1: the filter. A minimum above what a byte counts leaves nothing to filter: every place is counted exactly.
  const filtered = minCount <= FILTER_MAX_MIN_COUNT;
  const size = filterSize(words);
  const mask = size - 1;
  const filter = filtered ? (scratch?.filter(size) ?? new Uint8Array(size)) : null;
  const pairs = n === 2 && interner.size < PACK;
  const keyOfGram = pairs ? (ids, last) => ids[last - 1] * PACK + ids[last] : (ids, last) => gramHash(ids, last, n);
  const walk1 = new GramWalk(views, n, inScope);
  await runSliced((budget) => {
    const finished = walk1.step(budget, (view, last) => {
      if (!filter) return;
      const slot = filterSlot(keyOfGram(view.index.formId, last), mask);
      if (filter[slot] < minCount) filter[slot]++;
    });
    onProgress?.(walk1.seen);
    return { done: finished, value: true };
  }, control);
  const firstPassWords = walk1.seen;
  let candidates = 0;
  if (filter) for (let slot = 0; slot < size; slot++) if (filter[slot] >= minCount) candidates++;
  const repeated = (ids, last) => !filter || filter[filterSlot(keyOfGram(ids, last), mask)] >= minCount;

  if (pairs) {
    // Pass 2, groups of two words: exact by the pair of form ids, only for the places whose slot reached the minimum.
    const table = new CountTable({ expected: filter ? candidates : words, trackGroups: true });
    const walk = new GramWalk(views, 2, inScope);
    await runSliced((budget) => {
      const finished = walk.step(budget, (view, last, viewNumber) => {
        const ids = view.index.formId;
        if (repeated(ids, last)) table.add(ids[last - 1] * PACK + ids[last], viewNumber);
      });
      onProgress?.(firstPassWords + walk.seen);
      return { done: finished, value: true };
    }, control);
    const keys = [];
    const counts = [];
    const scenes = [];
    table.forEach((key, count, groups) => {
      if (count < minCount) return;
      keys.push(key);
      counts.push(count);
      scenes.push(groups);
    });
    const tupleOf = (candidate) => [Math.floor(keys[candidate] / PACK), keys[candidate] % PACK];
    const keyOf = (candidate) =>
      tupleOf(candidate)
        .map((id) => interner.get(id))
        .join(' ');
    const picked = reachableOrder(keys.keys(), (candidate) => counts[candidate], keyOf, LIMITS.reachable);
    const scopeWords = walk1.scopeWords;
    const rows = picked.map(({ candidate, key }) =>
      rowOf(tupleOf(candidate), counts[candidate], scenes[candidate], scopeWords, key)
    );
    return { rows, total: keys.length, scopeWords };
  }

  // Pass 2, longer groups: exact by the form tuple, only for the places whose slot reached the minimum.
  const exact = new Map();
  const walk2 = new GramWalk(views, n, inScope);
  await runSliced((budget) => {
    const finished = walk2.step(budget, (view, last, viewNumber) => {
      const ids = view.index.formId;
      if (!repeated(ids, last)) return;
      const tuple = Array.from({ length: n }, (_, k) => ids[last - n + 1 + k]);
      const key = tuple.join(',');
      let entry = exact.get(key);
      if (!entry) exact.set(key, (entry = { tuple, count: 0, scenes: 0, lastView: -1 }));
      entry.count++;
      if (entry.lastView !== viewNumber) {
        entry.lastView = viewNumber;
        entry.scenes++;
      }
    });
    onProgress?.(firstPassWords + walk2.seen);
    return { done: finished, value: true };
  }, control);

  const scopeWords = walk1.scopeWords;
  const entries = [...exact.values()].filter((entry) => entry.count >= minCount);
  const keyOf = (candidate) => entries[candidate].tuple.map((id) => interner.get(id)).join(' ');
  const picked = reachableOrder(entries.keys(), (candidate) => entries[candidate].count, keyOf, LIMITS.reachable);
  const rows = picked.map(({ candidate, key }) =>
    rowOf(entries[candidate].tuple, entries[candidate].count, entries[candidate].scenes, scopeWords, key)
  );
  return { rows, total: entries.length, scopeWords };
}

/**
 * Places of one word group in scope order. Synchronous generator: a page of places is served from one linear pass.
 * @param {import('./aggregate.mjs').SceneView[]} views
 * @param {number[]} tuple form ids of the group
 * @param {(view:object, i:number)=>boolean} inScope
 * @returns {Generator<{view:object, first:number, last:number}>}
 */
export function* iterateGramPlaces(views, tuple, inScope) {
  const n = tuple.length;
  for (const view of views) {
    const { index } = view;
    let run = 0;
    for (let i = 0; i < index.count; i++) {
      if (!inScope(view, i)) {
        run = 0;
        continue;
      }
      run = index.flags[i] & FLAG.BREAK_BEFORE ? 1 : run + 1;
      if (run < n) continue;
      let same = true;
      for (let k = 0; k < n && same; k++) same = index.formId[i - n + 1 + k] === tuple[k];
      if (same) yield { view, first: i - n + 1, last: i };
    }
  }
}
