// Words and word groups of the panel: lists of word forms (`words`) or of word groups (`ngrams`) with filters, sorting,
// search and pins. The list answers come from the analysis with a revision; a stale answer is asked again once with the
// revision it names, and a newer request always wins (RequestSequence). No counting happens here.

import { RequestSequence, isPageReply, isStatusReply, replyStatus, reasonKey } from './query-support.mjs';
import { SPEAKER_MISSING_REASON, listFiltersOf, statusFiltersOf } from './speaker-requests.mjs';

export const LIST_LIMIT = 200;
export const DEFAULT_WINDOW_WORDS = 1000;
const MAX_STALE_RETRIES = 2;

const emptyPage = (phase) => ({
  phase, status: phase, reason: undefined, revision: '', rows: Object.freeze([]),
  total: 0, reachable: 0, truncated: false, nextCursor: undefined, meta: undefined, progress: undefined,
});

/**
 * Filters the analysis understands. The word class filter `pos` (one of `WORD_CLASS_IDS`) is not part of the defaults: it needs
 * the readings of all forms, which are loaded only once it is chosen (M2-1), and it is dropped again when it is cleared.
 */
const DEFAULT_FILTERS = Object.freeze({
  dialog: 'all',
  excludeFunctionWords: false,
  excludeProjectWords: false,
  manuscriptOnly: false,
  minLength: 1,
});

/** @returns {{dialog:string, excludeFunctionWords:boolean, excludeProjectWords:boolean, manuscriptOnly:boolean, minLength:number}} */
export const defaultWordFilters = () => ({ ...DEFAULT_FILTERS });

/**
 * Maps one list row of the analysis to the row the view shows.
 * @param {object} item a row of `analysis:list`
 * @param {Set<string>} pinned folded keys
 */
export function wordRowOf(item, pinned) {
  return {
    key: item.key,
    display: typeof item.display === 'string' ? item.display : item.key,
    count: item.count,
    perThousand: item.perThousand,
    share: item.share,
    scenes: item.scenes,
    peak: item.peak ?? null,
    pinned: pinned.has(item.key),
  };
}

export class WordsViewModel {
  #analysis;
  #sequence = new RequestSequence();
  #listeners = new Set();
  #onPinsChanged;
  #pinned = new Set();
  #speakers = null;
  #unsubscribeSpeakers = null;
  #state;

  /**
   * @param {{analysis:{request:(kind:string, payload:object)=>Promise<any>}, pins?:string[], onPinsChanged?:(keys:string[])=>void}} deps
   */
  constructor({ analysis, pins = [], onPinsChanged = () => {} }) {
    this.#analysis = analysis;
    this.#onPinsChanged = onPinsChanged;
    this.#pinned = new Set(pins);
    this.#state = Object.freeze({
      kind: 'words',
      n: 2,
      minCount: 3,
      windowWords: DEFAULT_WINDOW_WORDS,
      scope: Object.freeze({ kind: 'project' }),
      filters: Object.freeze(defaultWordFilters()),
      sort: Object.freeze({ by: 'count', dir: 'desc' }),
      query: '',
      readings: Object.freeze({ phase: 'off', done: 0, total: 0, reason: undefined }),
      ...emptyPage('idle'),
    });
  }

  /** Read-only snapshot of the state. */
  get state() {
    return this.#state;
  }

  /** @param {(state:object)=>void} listener @returns {()=>void} */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * The source of the figures of the filter "Sprecher" (package M3-4): the distribution of the dialogue section. A change of it asks the
   * list again while the filter is on; the status line says when the ranges are not available.
   * @param {{subscribe:(listener:()=>void)=>()=>void, figureChoices:()=>object[]|null, rangesOf:(worldId:string)=>object[]|null}} provider
   * @param {()=>void} [onRangesChanged] invalidates any inline places for the previous distribution
   */
  attachSpeakers(provider, onRangesChanged) {
    this.#unsubscribeSpeakers?.();
    this.#speakers = provider;
    this.#unsubscribeSpeakers = provider.subscribe(() => {
      const selected = this.#state.filters.speaker;
      if (!selected) return this.#set({});
      onRangesChanged?.();
      const choices = provider.figureChoices();
      if (!choices?.some(({ worldId }) => worldId === selected.worldId)) {
        this.configure({ filters: { speaker: null } });
        if (choices === null) return; // The section was released. Avoid new requests on teardown.
      }
      void this.reload();
    });
  }

  /** The figures the filter "Sprecher" offers; null when there are none to offer (the section is off or nothing is calculated). */
  speakerChoices() {
    return this.#speakers?.figureChoices() ?? null;
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    for (const listener of this.#listeners) listener(this.#state);
  }

  /** Removes old counts and cancels an answer for the previous text until this list is opened and reloaded. */
  markStale() {
    if (this.#state.phase === 'idle' || this.#state.phase === 'stale') return this.#state;
    this.#sequence.cancel();
    this.#set(emptyPage('stale'));
    return this.#state;
  }

  /** Changes what is asked. Values out of their range are refused, never clamped silently. */
  configure(patch) {
    const next = {};
    if (patch.kind !== undefined) {
      if (!['words', 'ngrams'].includes(patch.kind)) throw new TypeError('kind');
      next.kind = patch.kind;
    }
    if (patch.n !== undefined) {
      if (!Number.isInteger(patch.n) || patch.n < 2 || patch.n > 5) throw new RangeError('n');
      next.n = patch.n;
    }
    if (patch.minCount !== undefined) {
      if (!Number.isInteger(patch.minCount) || patch.minCount < 2) throw new RangeError('minCount');
      next.minCount = patch.minCount;
    }
    if (patch.windowWords !== undefined) {
      if (!Number.isInteger(patch.windowWords) || patch.windowWords < 50 || patch.windowWords > 5000)
        throw new RangeError('windowWords');
      next.windowWords = patch.windowWords;
    }
    if (patch.scope !== undefined) next.scope = Object.freeze({ ...patch.scope });
    if (patch.filters !== undefined) {
      const filters = { ...this.#state.filters, ...patch.filters };
      const byClass = Array.isArray(filters.pos) && filters.pos.length > 0;
      if (!byClass) delete filters.pos;
      if (filters.speaker === null) delete filters.speaker;
      if (filters.speaker !== undefined && typeof filters.speaker.worldId !== 'string') throw new TypeError('speaker');
      next.filters = Object.freeze(filters);
      if ('pos' in patch.filters) next.readings = this.#readingsFor(byClass);
    }
    if (patch.sort !== undefined) {
      if (!['count', 'key'].includes(patch.sort.by) || !['asc', 'desc'].includes(patch.sort.dir))
        throw new TypeError('sort');
      next.sort = Object.freeze({ ...patch.sort });
    }
    if (patch.query !== undefined) next.query = String(patch.query).slice(0, 100);
    // Keep an old page only for the same query. Never display counts under a different speaker or scope.
    const changed = Object.keys(next).some((key) =>
      key !== 'readings' && JSON.stringify(next[key]) !== JSON.stringify(this.#state[key]));
    if (changed) {
      this.#sequence.cancel();
      Object.assign(next, emptyPage('idle'));
    }
    this.#set(next);
    return this.#state;
  }

  /** The state of the loading when the word class filter was set or cleared: off without it, loading unless they are there. */
  #readingsFor(byClass) {
    const now = this.#state.readings;
    if (!byClass) return Object.freeze({ phase: 'off', done: 0, total: 0, reason: undefined });
    if (now.phase === 'ready' || now.phase === 'loading') return now;
    return Object.freeze({ phase: 'loading', done: 0, total: 0, reason: undefined });
  }

  /**
   * The loading of the readings for the word class filter (`phase`: 'loading', 'ready', 'failed'; counts of forms). The host
   * reports it from the bridge; it is ignored while no word class filter is set.
   * @param {{phase:'loading'|'ready'|'failed', done?:number, total?:number, reason?:string}} patch
   */
  setReadings({ phase, done = 0, total = 0, reason }) {
    if (!this.#state.filters.pos) return this.#state;
    this.#set({ readings: Object.freeze({ phase, done, total, reason }) });
    return this.#state;
  }

  /** Replaces the pins (for instance after the project was replaced). */
  setPins(keys) {
    this.#pinned = new Set(keys);
    this.#set({ rows: Object.freeze(this.#state.rows.map((row) => ({ ...row, pinned: this.#pinned.has(row.key) }))) });
  }

  /** Pins or unpins a word form and hands the complete list to the host, which stores it in the project. */
  togglePin(key) {
    if (this.#pinned.has(key)) this.#pinned.delete(key);
    else this.#pinned.add(key);
    const keys = [...this.#pinned];
    this.#set({
      rows: Object.freeze(
        this.#state.rows.map((row) => (row.key === key ? { ...row, pinned: this.#pinned.has(key) } : row))
      ),
    });
    this.#onPinsChanged(keys);
    return keys;
  }

  /** The source for the places of a row. */
  sourceOf(row) {
    if (this.#state.kind === 'ngrams') return { metricId: 'ngrams', sourceKind: 'ngram', key: row.key, label: row.key };
    return { metricId: 'words.forms', sourceKind: 'word', key: row.key, label: row.display ?? row.key };
  }

  /** Family of the revision the current list uses. */
  #family() {
    return this.#state.kind === 'ngrams' ? 'ngrams' : 'metrics';
  }

  #params(extra = {}) {
    const state = this.#state;
    if (state.kind === 'ngrams') return { n: state.n, minCount: state.minCount, ...extra };
    return { windowWords: state.windowWords, ...extra };
  }

  /** Filters of the status request: the scope travels as its own field; the figure of "Sprecher" does not (package M3-4). */
  #statusFilters() {
    const { filters } = this.#state;
    return { ...statusFiltersOf(filters), manuscriptOnly: filters.manuscriptOnly === true };
  }

  /** Filters of the list request with the ranges of the figure of "Sprecher"; null while those are not available (package M3-4). */
  #listFilters() {
    const { filters } = this.#state;
    const sent = listFiltersOf(filters, this.#speakers);
    return sent === null ? null : { ...sent, manuscriptOnly: filters.manuscriptOnly === true };
  }

  /** Fresh list from the first page. */
  async reload() {
    const token = this.#sequence.begin();
    this.#set({ phase: 'loading' });
    const outcome = await this.#fetch(token, undefined, 0);
    if (!this.#sequence.isCurrent(token)) return this.#state;
    this.#apply(outcome, false);
    return this.#state;
  }

  /** The next page of the same list; nothing happens without a next cursor. */
  async loadMore() {
    const state = this.#state;
    if (!state.nextCursor || state.phase === 'loading') return state;
    const token = this.#sequence.begin();
    this.#set({ phase: 'loading' });
    const outcome = await this.#fetch(token, state.nextCursor, 0);
    if (!this.#sequence.isCurrent(token)) return this.#state;
    // A stale page means the cursor belongs to an older state (new revision): the list starts again from its first page.
    if (outcome.reply?.status === 'stale') return this.reload();
    this.#apply(outcome, true);
    return this.#state;
  }

  /**
   * One page: first the revision of the family (from the status of this scope), then the list. A stale answer names the
   * current revision; the page is asked again with it, at most twice.
   */
  async #fetch(token, cursor, attempt, revisionHint) {
    const state = this.#state;
    const status = revisionHint
      ? undefined
      : await this.#analysis.request('status', { scope: state.scope, filters: this.#statusFilters() });
    if (!this.#sequence.isCurrent(token)) return { stale: true };
    if (status && !isStatusReply(status)) return { reply: status, revision: '' };
    const revision = revisionHint ?? status?.revisions?.[this.#family()] ?? status?.revision;
    const filters = this.#listFilters();
    // The figure of "Sprecher" has no ranges now (outdated, incomplete or missing): no list is asked, and the view says why.
    if (filters === null) return { reply: { status: 'unavailable', reason: SPEAKER_MISSING_REASON }, revision: '' };
    const reply = await this.#analysis.request('list', {
      revision,
      kind: state.kind === 'ngrams' ? 'ngrams' : 'words',
      scope: state.scope,
      filters,
      sort: state.sort,
      query: state.query,
      limit: LIST_LIMIT,
      params: this.#params(),
      ...(cursor ? { cursor } : {}),
    });
    if (!this.#sequence.isCurrent(token)) return { stale: true };
    if (reply?.status === 'stale' && typeof reply.revision === 'string' && attempt < MAX_STALE_RETRIES && !cursor) {
      return this.#fetch(token, undefined, attempt + 1, reply.revision);
    }
    return { reply, revision: reply?.revision ?? revision, status: status ?? undefined };
  }

  #apply(outcome, append) {
    if (outcome.stale || !outcome.reply) return;
    const { reply } = outcome;
    const { status, reason } = replyStatus(reply);
    const pinned = this.#pinned;
    // A distribution can become unavailable even when the requested character has not changed.
    if (!isPageReply(reply) || (status !== 'current' && status !== 'partial')) {
      this.#set({
        ...(this.#state.filters.speaker ? emptyPage('ready') : {}),
        phase: 'ready',
        status,
        reason: reason ? reasonKey(reason) : undefined,
        revision: reply?.revision ?? outcome.revision ?? this.#state.revision,
        progress: reply?.progress,
      });
      return;
    }
    const incoming = reply.items.map((item) => wordRowOf(item, pinned));
    const rows = append ? [...this.#state.rows, ...incoming] : incoming;
    this.#set({
      phase: 'ready',
      status,
      reason: reason ? reasonKey(reason) : undefined,
      revision: reply.revision ?? outcome.revision ?? '',
      rows: Object.freeze(rows),
      total: reply.total ?? rows.length,
      reachable: reply.reachable ?? rows.length,
      truncated: reply.truncated === true,
      nextCursor: reply.nextCursor,
      meta: reply.meta,
      progress: reply.progress,
    });
  }
}
