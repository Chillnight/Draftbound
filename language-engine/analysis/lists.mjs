// Lists and places: pages of word forms and word groups, and the places (occurrences) behind a figure or a list row.
// Word groups run in slices and cache by request/revision. Word lists count indexed tokens in one pass.

import { ESTIMATE } from './cache-estimates.mjs';
import { LIMITS } from './contracts.mjs';
import { captureOccurrence } from './anchors.mjs';
import {
  buildExclusionTable,
  buildFormRows,
  compareCodeUnits,
  countForms,
  createWordSelectors,
  pageOf,
} from './aggregate.mjs';
import { createMetricContext } from './metrics/context.mjs';
import { collectPositions, peakWindow, DEFAULT_CONCENTRATION_WINDOW } from './metrics/concentration.mjs';
import { HeavyQueue } from './heavy-queue.mjs';
import { NgramScratch, buildNgrams } from './ngrams.mjs';
import { longestSentencePlace, wordFormPlaces, wordGroupPlaces } from './places.mjs';
import { computeRevision, scopeKey } from './revision.mjs';
import { cursorMatches, decodeCursor, encodeCursor, pageResult } from './results.mjs';
import { macrotaskYield, SliceCancelled } from './slicing.mjs';
import { stableStringify } from './hash.mjs';
import { speakerFilterKey } from './speakers/speaker-filter.mjs';
import { forEachInitialCandidate, isWordClassFilter } from './word-class.mjs';

/**
 * What the lists need to know about the running session (implemented by the worker session; tests use a fake).
 * @typedef {Object} SessionAccess
 * @property {()=>number} epoch @property {()=>string} language @property {()=>number} indexVersion
 * @property {import('./string-interner.mjs').StringInterner} interner
 * @property {()=>{functionWords:Set<string>, projectWords:Set<string>}} wordSources
 * @property {()=>Record<string,string>} configRevisions
 * @property {()=>boolean} lemmaAvailable
 * @property {()=>{done:number,total:number}|null} [lemmaLoading] how far the readings of all forms are; null: nothing waits
 * @property {()=>boolean} [lemmaOverflowed] the readings could not be kept or queued completely
 * @property {(surface:string, sentenceInitial?:boolean)=>(number|undefined)} [lemmaClassBit] the word class bit all readings of a form share (word class filter)
 * @property {(surface:string, sentenceInitial?:boolean)=>(number|undefined)} [lemmaClassCandidateMask] classes in observed readings, including incomplete lists
 * @property {(scope:object, filters:object)=>{rows:object[], views:object[], pending:number, limited:number, corrupt:number}} resolve
 */

/** Waits for a promise, but at most `ms` milliseconds (Infinity waits for ever); the timer never outlives the call. */
async function raceWithTimeout(promise, ms) {
  if (ms === Infinity) return promise;
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ waiting: true }), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const MAX_QUEUED_RUNS = 6;
const stale = (epoch, reason, revision) => pageResult({ epoch, revision: revision ?? '', status: 'stale', reason });

export class ListEngine {
  #session;
  #waitMs;
  #sliceWords;
  #yieldFn;
  #cacheEntries;
  #cacheBytes;
  #queue = new HeavyQueue();
  #scratch = new NgramScratch();
  #cache = new Map();
  #runs = new Map();
  #placedMetric;

  /**
   * @param {{session:SessionAccess, waitMs?:number, sliceWords?:number, yieldFn?:()=>Promise<void>, cacheEntries?:number,
   *          placedMetric?:(metricId:string)=>({places:Function, languageIndependent?:boolean}|undefined)}} deps
   *   placedMetric: the strategy of a figure that serves its own places (package M2-K), or nothing
   */
  constructor({
    session,
    waitMs = 25,
    sliceWords,
    yieldFn = macrotaskYield,
    cacheEntries = 8,
    cacheBytes = 4 * 1024 * 1024,
    placedMetric = () => undefined,
  }) {
    this.#session = session;
    this.#placedMetric = placedMetric;
    this.#waitMs = waitMs;
    this.#sliceWords = sliceWords;
    this.#yieldFn = yieldFn;
    this.#cacheEntries = cacheEntries;
    this.#cacheBytes = cacheBytes;
    this.registerHeavy('ngrams', () => {
      for (const [key, entry] of this.#cache) if (entry.family === 'ngrams') this.#cache.delete(key);
      this.#scratch.release(); // another heavy family starts: the filter of the word group runs is given up
    });
  }

  /** Sizes of the result cache and of the runs (numbers only, for diagnostics and tests). */
  cacheStats() {
    let bytes = 0;
    for (const value of this.#cache.values()) bytes += value.bytes;
    return { entries: this.#cache.size, bytes, runs: this.#runs.size };
  }

  /** The queue of the heavy runs (`HeavyQueue`): clusters and hints queue behind the word group runs; the task must not reject. */
  serial(task, kind) {
    return this.#queue.serial(task, kind);
  }

  registerHeavy(kind, release) {
    this.#queue.register(kind, release);
  }

  /** Drops cached results and cancels runs of the given families (all when omitted). */
  invalidate(families) {
    for (const [key, entry] of this.#cache) if (!families || families.includes(entry.family)) this.#cache.delete(key);
    for (const [key, run] of this.#runs)
      if (!families || families.includes(run.family)) {
        run.cancelled = true;
        this.#runs.delete(key);
      }
  }

  #prepare(family, request) {
    const session = this.#session;
    const state = session.resolve(request.scope, request.filters);
    const revision = computeRevision({
      family,
      indexVersion: session.indexVersion(),
      language: session.language(),
      configRevision: session.configRevisions()[family],
      scope: request.scope,
      rows: state.rows,
      filters: request.filters,
    });
    return { state, revision };
  }

  #wordSelectors(filters) {
    const sources = this.#session.wordSources();
    const exclusion = buildExclusionTable(this.#session.interner, filters, sources);
    return createWordSelectors(filters, exclusion, {
      classBitOf: this.#session.lemmaClassBit?.bind(this.#session),
      classCandidateMaskOf: this.#session.lemmaClassCandidateMask?.bind(this.#session),
    });
  }

  /** @returns {Promise<import('./contracts.mjs').Page>} */
  async page(request) {
    const epoch = this.#session.epoch();
    if (request.kind === 'clusters')
      return pageResult({ epoch, revision: request.revision, status: 'unsupported', reason: 'clusters-not-built' });
    const family = request.kind === 'ngrams' ? 'ngrams' : 'metrics';
    if (this.#session.language() === 'en' && (request.kind === 'ngrams' || request.filters.excludeArticleConjunctions))
      return pageResult({ epoch, revision: request.revision, status: 'unsupported', reason: 'language' });
    const byClass = request.filters.pos?.length > 0;
    if (byClass) {
      const refusal = this.#classFilterRefusal(request);
      if (refusal) return pageResult({ epoch, revision: request.revision, ...refusal });
    }
    const { state, revision } = this.#prepare(family, request);
    if (request.revision !== revision) return stale(epoch, 'revision', revision);
    const requestKey = stableStringify({
      family,
      kind: request.kind,
      scope: scopeKey(request.scope),
      filters: speakerFilterKey(request.filters),
      sort: request.sort,
      query: request.query,
      params: request.params,
    });
    let offset = 0;
    if (request.cursor) {
      const decoded = decodeCursor(request.cursor);
      if (!cursorMatches(decoded, epoch, revision, requestKey)) return stale(epoch, 'cursor', revision);
      offset = decoded.offset;
    }
    if (state.rows.length === 0) return pageResult({ epoch, revision, status: 'unavailable', reason: 'empty-scope' });
    if (state.pending > 0) {
      return pageResult({
        epoch,
        revision,
        status: 'updating',
        progress: { done: state.views.length, total: state.rows.length },
      });
    }
    // The word class filter needs the readings of every form: until they are all there the list says so, it never counts a part.
    if (byClass) this.#queueInitialReadings(state.views);
    const loading = byClass ? this.#session.lemmaLoading?.() : null;
    if (loading) {
      return pageResult({ epoch, revision, status: 'updating', reason: 'readings-loading', progress: loading });
    }
    const cacheKey = `${family}|${revision}|${requestKey}`;
    let entry = this.#cache.get(cacheKey);
    if (!entry) {
      const outcome = await this.#compute(cacheKey, family, request, state);
      if (outcome.updating) return pageResult({ epoch, revision, status: 'updating', progress: outcome.progress });
      if (outcome.failed)
        return pageResult({ epoch, revision, status: outcome.failed.status, reason: outcome.failed.reason });
      entry = outcome.entry;
    }
    const slice = pageOf(entry.rows, offset, request.limit, LIMITS.reachable, entry.total);
    const items =
      request.kind === 'words'
        ? this.#decorateWords(slice.items, state.views, request)
        : slice.items.map(({ tuple, ...row }) => row);
    return pageResult({
      epoch,
      revision,
      items,
      total: slice.total,
      reachable: slice.reachable,
      truncated: slice.truncated,
      nextCursor: slice.nextOffset === null ? undefined : encodeCursor(epoch, revision, slice.nextOffset, requestKey),
      status: state.limited > 0 ? 'partial' : 'current',
      reason: state.limited > 0 ? 'budget-limited' : undefined,
      meta: entry.meta,
    });
  }

  /**
   * Why a list with a word class filter cannot be answered, or null when it can. Only the word list is filtered by class (word
   * groups are counted over word forms); a value that is no class, missing readings and readings that did not fit are named.
   */
  #classFilterRefusal(request) {
    if (request.kind !== 'words') return { status: 'unsupported', reason: 'filter-pos' };
    if (!isWordClassFilter(request.filters.pos)) return { status: 'unsupported', reason: 'filter-pos' };
    if (!this.#session.lemmaAvailable()) return { status: 'unavailable', reason: 'lemma-unavailable' };
    if (this.#session.lemmaOverflowed?.()) return { status: 'unavailable', reason: 'readings-limit' };
    return null;
  }

  /** Asks for the reading at a sentence start of every capitalised word at a place where a sentence may begin (see `word-class.mjs`). */
  #queueInitialReadings(views) {
    const ask = this.#session.lemmaClassBit?.bind(this.#session);
    if (!ask) return;
    for (const view of views) forEachInitialCandidate(view, (surface) => ask(surface, true));
  }

  async #compute(cacheKey, family, request, state) {
    if (request.kind === 'words') return { entry: this.#remember(cacheKey, family, this.#wordEntry(request, state)) };
    let run = this.#runs.get(cacheKey);
    if (!run) {
      // Word group runs hold the largest tables of the worker (tens of MiB each): they run one after the other, in the
      // order of the requests. Waiting runs that are no longer wanted are dropped when too many pile up.
      const waiting = [...this.#runs.entries()].filter(([, other]) => !other.started);
      if (waiting.length >= MAX_QUEUED_RUNS) {
        waiting[0][1].cancelled = true;
        this.#runs.delete(waiting[0][0]);
      }
      run = { family, cancelled: false, started: false, progress: { done: 0, total: 1 } };
      const current = run;
      current.promise = this.#queue.serial(() => this.#runNgrams(cacheKey, family, request, state, current), 'ngrams');
      this.#runs.set(cacheKey, run);
    }
    const raced = await raceWithTimeout(run.promise, this.#waitMs);
    if (raced.waiting || raced.cancelled) return { updating: true, progress: run.progress };
    if (raced.failed) return { failed: raced.failed };
    // The run hands its entry over: the next heavy run may already have dropped it from the cache.
    const entry = raced.entry ?? this.#cache.get(cacheKey);
    return entry ? { entry } : { updating: true, progress: run.progress };
  }

  /** One word group run (the second half of #compute). Never rejects: errors become a status. */
  async #runNgrams(cacheKey, family, request, state, run) {
    if (run.cancelled) return { cancelled: true };
    run.started = true;
    const words = state.views.reduce((sum, v) => sum + v.index.count, 0);
    const { inScope } = this.#wordSelectors({ dialog: request.filters.dialog });
    try {
      const result = await buildNgrams(state.views, this.#session.interner, {
        n: request.params.n ?? 2,
        minCount: request.params.minCount ?? 3,
        inScope,
        sliceWords: this.#sliceWords,
        yieldFn: this.#yieldFn,
        isCancelled: () => run.cancelled,
        scratch: this.#scratch,
        onProgress: (done) => {
          run.progress = { done, total: Math.max(1, words * 2) };
        },
      });
      if (this.#runs.get(cacheKey) === run) this.#runs.delete(cacheKey);
      if (run.cancelled) return { cancelled: true };
      const entry = this.#remember(cacheKey, family, {
        rows: result.rows,
        meta: { scopeWords: result.scopeWords, distinct: result.total },
        total: result.total,
      });
      return { done: true, entry };
    } catch (error) {
      if (this.#runs.get(cacheKey) === run) this.#runs.delete(cacheKey);
      if (error instanceof SliceCancelled) return { cancelled: true };
      return { failed: { status: 'unavailable', reason: 'internal-error' } };
    }
  }

  /** Keeps the newest results within the entry limit and the byte limit (about 200 bytes per row). */
  #remember(key, family, entry) {
    this.#cache.set(key, { ...entry, family, bytes: entry.rows.length * ESTIMATE.listRow + 512 });
    let bytes = 0;
    for (const value of this.#cache.values()) bytes += value.bytes;
    for (const oldKey of this.#cache.keys()) {
      if (this.#cache.size <= 1 || (this.#cache.size <= this.#cacheEntries && bytes <= this.#cacheBytes)) break;
      bytes -= this.#cache.get(oldKey).bytes;
      this.#cache.delete(oldKey);
    }
    return this.#cache.get(key);
  }

  #wordEntry(request, state) {
    const selectors = this.#wordSelectors({ ...request.filters, minLength: request.filters.minLength });
    const counted = countForms(state.views, selectors, this.#session.interner);
    const rows = buildFormRows(counted, this.#session.interner, { query: request.query, sort: request.sort });
    // Only LIMITS.reachable rows can be paged; the others are not kept (the true total stays).
    return {
      rows: rows.slice(0, LIMITS.reachable),
      meta: { scopeWords: counted.scopeWords, selectedWords: counted.selectedWords, distinct: rows.length },
      total: rows.length,
    };
  }

  /** Adds the most frequent spelling and the concentration (densest 1,000-word window) to the rows of a page. */
  #decorateWords(items, views, request) {
    if (items.length === 0) return items;
    const selectors = this.#wordSelectors(request.filters);
    const windowWords = request.params.windowWords ?? DEFAULT_CONCENTRATION_WINDOW;
    const positions = collectPositions(views, new Set(items.map((row) => row.formId)), selectors);
    const spelling = new Map(items.map((row) => [row.formId, new Map()]));
    for (const view of views) {
      for (let i = 0; i < view.index.count; i++) {
        const forms = spelling.get(view.index.formId[i]);
        if (!forms || !selectors.selected(view, i)) continue;
        const surface = view.text.slice(view.index.start[i], view.index.end[i]);
        forms.set(surface, (forms.get(surface) ?? 0) + 1);
      }
    }
    return items.map(({ formId, ...row }) => {
      const peak = peakWindow(positions.get(formId) ?? [], windowWords);
      const best = [...spelling.get(formId)].sort((a, b) => b[1] - a[1] || compareCodeUnits(a[0], b[0]))[0];
      return {
        ...row,
        display: best ? best[0] : row.key,
        peak: { count: peak.count, windowWords, firstOccurrence: peak.firstOccurrence },
      };
    });
  }

  /**
   * Places behind a figure or list row: `words.forms` and `words.concentration` (key = word form), `ngrams` (key = forms
   * separated by space) and `sentences.longest`. One linear pass serves the requested window; the anchors are computed
   * for that window only.
   * @returns {import('./contracts.mjs').Page}
   */
  occurrences(request) {
    const epoch = this.#session.epoch();
    const metricId = request.source.metricId;
    const placed = this.#placedMetric(metricId);
    if (!placed && !['words.forms', 'words.concentration', 'ngrams', 'sentences.longest'].includes(metricId)) {
      return pageResult({ epoch, revision: request.revision, status: 'unsupported', reason: 'source' });
    }
    if (
      this.#session.language() === 'en' &&
      (request.filters.excludeArticleConjunctions || metricId === 'ngrams' || metricId === 'sentences.longest' || (placed && !placed.languageIndependent))
    ) {
      return pageResult({ epoch, revision: request.revision, status: 'unsupported', reason: 'language' });
    }
    const family = metricId === 'ngrams' ? 'ngrams' : 'metrics';
    const byClass = request.filters.pos?.length > 0;
    if (byClass) {
      const refusal = this.#classFilterRefusal({
        kind: metricId.startsWith('words.') ? 'words' : metricId,
        filters: request.filters,
      });
      if (refusal) return pageResult({ epoch, revision: request.revision, ...refusal });
    }
    const { state, revision } = this.#prepare(family, request);
    if (request.revision !== revision) return stale(epoch, 'revision', revision);
    const requestKey = stableStringify({
      family,
      source: request.source,
      scope: scopeKey(request.scope),
      filters: speakerFilterKey(request.filters),
    });
    let offset = 0;
    if (request.cursor) {
      const decoded = decodeCursor(request.cursor);
      if (!cursorMatches(decoded, epoch, revision, requestKey)) return stale(epoch, 'cursor', revision);
      offset = decoded.offset;
    }
    if (state.rows.length === 0) return pageResult({ epoch, revision, status: 'unavailable', reason: 'empty-scope' });
    if (state.pending > 0)
      return pageResult({
        epoch,
        revision,
        status: 'updating',
        progress: { done: state.views.length, total: state.rows.length },
      });
    if (byClass) this.#queueInitialReadings(state.views);
    const loading = byClass ? this.#session.lemmaLoading?.() : null;
    if (loading)
      return pageResult({ epoch, revision, status: 'updating', reason: 'readings-loading', progress: loading });

    const interner = this.#session.interner;
    const selectors = this.#wordSelectors(request.filters);
    let places;
    if (placed) {
      // A figure with its own collector (rhythm, style): the places are what it counted; a figure that waits says so.
      const found = placed.places(createMetricContext({ session: this.#session, state, filters: request.filters }));
      if (found.status !== 'current')
        return pageResult({ epoch, revision, status: found.status, reason: found.reason });
      places = found.spans;
    } else if (metricId === 'sentences.longest') places = longestSentencePlace(state.views);
    else if (metricId === 'ngrams')
      places = wordGroupPlaces(state.views, request.source.key, interner, selectors.inScope);
    else places = wordFormPlaces(state.views, request.source.key, interner, selectors.selected);
    const wanted = offset + request.limit;
    const items = [];
    let total = 0;
    for (const { view, first, last } of places) {
      if (total >= offset && total < wanted)
        items.push(
          captureOccurrence(
            view.text,
            view.sceneId,
            view.contentHash,
            view.index.start[first],
            view.index.end[last],
            view.index.sentence[first]
          )
        );
      total++;
    }
    const reachable = Math.min(total, LIMITS.reachable);
    const next = offset + items.length;
    return pageResult({
      epoch,
      revision,
      items: items.filter((_, k) => offset + k < reachable),
      total,
      reachable,
      truncated: total > reachable,
      nextCursor: next < reachable ? encodeCursor(epoch, revision, next, requestKey) : undefined,
      status: state.limited > 0 ? 'partial' : 'current',
      reason: state.limited > 0 ? 'budget-limited' : undefined,
    });
  }
}
