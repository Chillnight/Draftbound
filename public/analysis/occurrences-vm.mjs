// Places of one figure or list row, with next and previous, the state of each place and the jump into the editor. After a
// change in the text the list is asked again. The selected place stays selected when it is still there; when it is gone
// the selection does not jump silently: a notice says so and the next place is selected (review A6). A place whose text
// moved is `stale` and is never moved (architecture 3.5). The state of a place is computed on demand, only for the rows
// that are shown, and kept until the places or the text change (review A3).

import { RequestSequence, isPageReply, replyStatus, reasonKey } from './query-support.mjs';
import { createReadingsRetry, isReadingsReason } from './readings-retry.mjs';
import { SPEAKER_MISSING_REASON, listFiltersOf, statusFiltersOf } from './speaker-requests.mjs';

export const PLACE_LIMIT = 200;
const MAX_STALE_RETRIES = 2;
/** A place counts as the same after an edit if the same word stands within this many characters of its old position. */
export const SAME_PLACE_WINDOW = 500;

/** Identity of a place by content (scene, ordinal, quote and context); never an offset. */
export const placeKeyOf = (place) =>
  [place.sceneId, place.ordinal, place.quote, place.prefix, place.suffix].join('\u001f');

const stableValue = (value) =>
  Array.isArray(value)
    ? value.map(stableValue)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]))
      : value;

const requestKey = ({ source, scope, filters }) =>
  JSON.stringify(stableValue({
    source: {
      clusterKey: source.clusterKey ?? null,
      metricId: source.metricId ?? null,
      key: source.key ?? null,
      sourceKind: source.sourceKind ?? null,
    },
    scope,
    filters,
  }));

/**
 * Index of the place that is still the selected one after a change, or -1 when it is gone. The same place by content
 * comes first. Otherwise a place with the same word in the same scene within SAME_PLACE_WINDOW characters of the old
 * position counts as the same (an edit next to a place changes its context and moves it by a few characters).
 * @param {object[]} items the places of the new answer
 * @param {object} previous the place that was selected before
 */
export function findSamePlace(items, previous) {
  const exact = items.findIndex((item) => placeKeyOf(item) === placeKeyOf(previous));
  if (exact >= 0) return exact;
  let best = -1;
  let distance = Number.POSITIVE_INFINITY;
  items.forEach((item, index) => {
    if (item.sceneId !== previous.sceneId || item.quote !== previous.quote) return;
    const gap = Math.abs(item.start - previous.start);
    if (gap <= SAME_PLACE_WINDOW && gap < distance) {
      distance = gap;
      best = index;
    }
  });
  return best;
}

/** Selection after a refresh: follow the place; if it is gone, select the next one and say so. */
function followSelection(items, previous, previousIndex) {
  if (!previous) return { selected: items.length > 0 ? 0 : -1 };
  const index = findSamePlace(items, previous);
  if (index >= 0) return { selected: index };
  if (items.length === 0) return { selected: -1, notice: 'occ.gone' };
  return { selected: Math.min(Math.max(previousIndex, 0), items.length - 1), notice: 'occ.gone' };
}

/** Revision family of a source: cluster members answer in the clusters revision (package M1b-B). */
const revisionFamily = (source) =>
  source.clusterKey ? 'clusters' : source.metricId === 'ngrams' ? 'ngrams' : 'metrics';

function emptyPlaces() {
  return {
    items: Object.freeze([]), total: 0, reachable: 0, truncated: false, nextCursor: undefined,
    selected: -1, lastJump: null, notice: undefined,
  };
}

export class OccurrencesViewModel {
  #analysis;
  #navigator;
  #describeScene;
  #sequence = new RequestSequence();
  #listeners = new Set();
  #stateCache = new Map();
  // The service epoch a status event last asked this list for (see followStatus).
  #followedEpoch;
  #isVisible;
  #retry = createReadingsRetry({ onError: (error) => this.#onRetryError(error) });
  #onRetryError = () => {};
  // The source of the figures of the filter "Sprecher" (package M3-4); null while no distribution is attached.
  #speakers = null;
  // True when a refresh was due while the list was not on screen: the return to the list asks once (see refreshIfStale).
  #due = false;
  #state = Object.freeze({
    phase: 'idle',
    source: null,
    scope: Object.freeze({ kind: 'project' }),
    filters: Object.freeze({}),
    revision: '',
    items: Object.freeze([]),
    total: 0,
    reachable: 0,
    truncated: false,
    nextCursor: undefined,
    selected: -1,
    status: 'idle',
    reason: undefined,
    notice: undefined,
    statesVersion: 0,
    lastJump: null,
  });

  /**
   * @param {object} deps
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} deps.analysis
   * @param {import('./occurrence-navigator.mjs').OccurrenceNavigator} deps.navigator
   * @param {(sceneId:string)=>{chapterTitle:string, title:string}} [deps.describeScene]
   * @param {()=>boolean} [deps.isVisible] whether the list is on screen. A refresh while it is not asks nothing and is
   *   remembered; the return to the list asks once. An explicit `open` always asks.
   */
  constructor({
    analysis,
    navigator,
    describeScene = () => ({ chapterTitle: '', title: '' }),
    isVisible = () => true,
  }) {
    this.#analysis = analysis;
    this.#navigator = navigator;
    this.#describeScene = describeScene;
    this.#isVisible = isVisible;
  }

  get state() {
    return this.#state;
  }

  /** @param {(state:object)=>void} listener @returns {()=>void} */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    for (const listener of this.#listeners) listener(this.#state);
  }

  /**
   * The distribution of the dialogue section gives the ranges of the figure of the filter "Sprecher" (package M3-4). The places are asked
   * with the ranges that are there when the list is opened; a change of the distribution does not reopen them.
   * @param {{rangesOf:(worldId:string)=>object[]|null}} provider
   */
  attachSpeakers(provider) {
    this.#speakers = provider;
  }

  /**
   * Shows the places of a source (`{metricId, key, label}`, as the words view gives it) in a scope with filters.
   * @param {{source:{metricId:string, key:string, label:string}, scope?:object, filters?:object}} request
   */
  open(request) {
    return this.#tracked((call) => (call.retry ? this.#refreshNow() : this.#open(request)));
  }

  /** An ask on its way; a report of the readings that overtakes it makes it ask once more when it ends waiting (`readings-retry.mjs`). */
  #tracked(run) {
    return this.#retry.track('places', run, {
      isWaiting: () => this.#state.status === 'updating' && isReadingsReason(this.#state.reason),
      canRetry: () => this.#state.source !== null && this.#isVisible(),
    });
  }

  /**
   * The bridge reported the readings complete while this list was not waiting: an ask that is on its way is asked once more if it
   * ends waiting. `onError` receives the failure of that ask.
   * @param {(error:unknown)=>void} [onError]
   */
  readingsOvertaken(onError) {
    if (onError) this.#onRetryError = onError;
    this.#retry.overtake('places');
  }

  /** Nothing is asked again by the model any more (its session ends). */
  dispose() {
    this.#retry.dispose();
  }

  async #open({ source, scope = { kind: 'project' }, filters = {} }) {
    const token = this.#sequence.begin();
    this.#due = false;
    const isSameRequest =
      this.#state.source &&
      requestKey(this.#state) === requestKey({ source, scope, filters });
    this.#stateCache.clear();
    this.#set({
      phase: 'loading',
      source,
      scope,
      filters,
      ...(isSameRequest ? {} : { ...emptyPlaces(), revision: '' }),
      notice: undefined,
    });
    const outcome = await this.#fetch(token, undefined, 0, undefined);
    if (this.#sequence.isCurrent(token)) this.#apply(outcome, false);
    return this.#state;
  }

  /**
   * A status event of the service (state and epoch, no request of its own): a list whose answer was not current (it was
   * updating when the scene changed) asks again once the index is current, once per epoch. Without a source nothing is asked.
   * @param {{state?:string, epoch?:number}} serviceStatus
   */
  followStatus(serviceStatus) {
    const answered = this.#state.status === 'current' || this.#state.status === 'partial';
    if (serviceStatus?.state !== 'current' || !this.#state.source || answered || this.#state.phase === 'loading') {
      return Promise.resolve(this.#state);
    }
    if (!this.#isVisible()) {
      this.#due = true; // asked on the return to the list
      return Promise.resolve(this.#state);
    }
    const key = String(serviceStatus.epoch);
    if (key === this.#followedEpoch) return Promise.resolve(this.#state);
    this.#followedEpoch = key;
    return this.refresh();
  }

  /**
   * Back on the places tab: asks once when the answer is not current or a refresh came due while the list was hidden, and
   * no request is on its way (no request otherwise).
   */
  refreshIfStale() {
    const answered = this.#state.status === 'current' || this.#state.status === 'partial';
    if (!this.#state.source || (answered && !this.#due) || this.#state.phase === 'loading') {
      return Promise.resolve(this.#state);
    }
    return this.refresh();
  }

  /** Records that the visible answer became old without asking while the inline slot is hidden. */
  deferRefresh() {
    if (this.#state.source) this.#due = true;
  }

  /**
   * Asks the same places again after a change of the text or of the scope. The selected place is followed by its
   * content; a place that is gone is replaced by the next one and a notice says so. One notification per answer.
   */
  refresh() {
    return this.#tracked(() => this.#refreshNow());
  }

  async #refreshNow() {
    if (!this.#state.source) return this.#state;
    if (!this.#isVisible()) {
      this.#due = true; // nobody looks at the list: no request now, one when it is shown again
      return this.#state;
    }
    this.#due = false;
    const token = this.#sequence.begin();
    const previousIndex = this.#state.selected;
    const previous = this.#state.items[previousIndex];
    this.#set({ phase: 'loading' });
    const outcome = await this.#fetch(token, undefined, 0, undefined);
    if (this.#sequence.isCurrent(token))
      this.#apply(outcome, false, (items) => followSelection(items, previous, previousIndex));
    return this.#state;
  }

  /** The next page of places. */
  async loadMore() {
    const state = this.#state;
    if (!state.nextCursor || state.phase === 'loading') return state;
    const token = this.#sequence.begin();
    this.#set({ phase: 'loading' });
    const outcome = await this.#fetch(token, state.nextCursor, 0, state.revision);
    if (this.#sequence.isCurrent(token)) this.#apply(outcome, true);
    return this.#state;
  }

  async #fetch(token, cursor, attempt, revisionHint) {
    const { source, scope, filters } = this.#state;
    let revision = revisionHint;
    if (!revision) {
      const status = await this.#analysis.request('status', { scope, filters: statusFiltersOf(filters) });
      if (!this.#sequence.isCurrent(token)) return { stale: true };
      revision = status?.revisions?.[revisionFamily(source)] ?? status?.revision;
    }
    const sent = listFiltersOf(filters, this.#speakers);
    // The figure of "Sprecher" has no ranges now (outdated, incomplete or missing): no places are asked, and the view says why.
    if (sent === null) return { reply: { status: 'unavailable', reason: SPEAKER_MISSING_REASON } };
    const reply = await this.#analysis.request('occurrences', {
      revision,
      source: source.clusterKey ? { clusterKey: source.clusterKey } : { metricId: source.metricId, key: source.key },
      scope,
      filters: sent,
      limit: PLACE_LIMIT,
      ...(cursor ? { cursor } : {}),
    });
    if (!this.#sequence.isCurrent(token)) return { stale: true };
    if (reply?.status === 'stale' && typeof reply.revision === 'string' && attempt < MAX_STALE_RETRIES && !cursor) {
      return this.#fetch(token, undefined, attempt + 1, reply.revision);
    }
    return { reply };
  }

  /** Applies an answer: the rows, and the selection (given by `choose`, or the first place, or the kept selection). */
  #apply(outcome, append, choose) {
    if (outcome.stale || !outcome.reply) return;
    const { reply } = outcome;
    const { status, reason } = replyStatus(reply);
    if (!isPageReply(reply) || (status !== 'current' && status !== 'partial')) {
      if (this.#state.filters.speaker) this.#stateCache.clear();
      this.#set({
        ...(this.#state.filters.speaker ? emptyPlaces() : {}),
        phase: 'ready',
        status,
        reason: reason ? reasonKey(reason) : undefined,
        revision: reply?.revision ?? (this.#state.filters.speaker ? '' : this.#state.revision),
      });
      return;
    }
    const items = append ? [...this.#state.items, ...reply.items] : reply.items;
    let selection;
    if (choose) selection = choose(items);
    else if (append) selection = { selected: this.#state.selected };
    else selection = { selected: items.length > 0 ? 0 : -1 };
    if (!append) this.#stateCache.clear();
    this.#set({
      phase: 'ready',
      status,
      reason: reason ? reasonKey(reason) : undefined,
      revision: reply.revision ?? this.#state.revision,
      items: Object.freeze(items),
      total: reply.total ?? items.length,
      reachable: reply.reachable ?? items.length,
      truncated: reply.truncated === true,
      nextCursor: reply.nextCursor,
      selected: selection.selected,
      notice: selection.notice,
    });
  }

  /**
   * Empties the list when its source is gone (a cluster that no longer exists): no source, no places, no count, and an
   * answer still on its way is no longer current. The notice says so.
   */
  clear({ lost = true } = {}) {
    this.#sequence.begin();
    this.#stateCache.clear();
    this.#set({
      phase: 'ready',
      source: null,
      ...emptyPlaces(),
      notice: lost ? 'occ.gone' : undefined,
      status: 'idle',
      reason: undefined,
    });
  }

  /** Selects a place (clamped to the list); a selection by the user removes the notice. */
  select(index) {
    const count = this.#state.items.length;
    if (count === 0) return -1;
    const clamped = Math.min(count - 1, Math.max(0, index));
    this.#set({ selected: clamped, notice: undefined });
    return clamped;
  }

  /** Next place; stops at the last place. */
  next() {
    return this.select(this.#state.selected + 1);
  }

  /** Previous place; stops at the first place. */
  previous() {
    return this.select(Math.max(0, this.#state.selected - 1));
  }

  /**
   * Moves the editor to a place. The result is kept in `lastJump`; a stale place leaves the selection where it is.
   * @param {number} [index] defaults to the selected place
   */
  jump(index = this.#state.selected) {
    const place = this.#state.items[index];
    if (!place) return { state: 'missing', opened: false };
    if (index !== this.#state.selected) this.select(index);
    const result = this.#navigator.jump(place);
    this.#set({ lastJump: { index, ...result } });
    return result;
  }

  /**
   * State of the place at an index, checked against the current text the first time it is asked for. Only the rows that
   * are shown ask for it; the answer is kept until the places change or `invalidateStates` is called.
   * @returns {'current'|'stale'|'missing'|'unreachable'|undefined}
   */
  stateAt(index) {
    const place = this.#state.items[index];
    if (!place) return undefined;
    if (!this.#stateCache.has(index)) this.#stateCache.set(index, this.#navigator.check(place).state);
    return this.#stateCache.get(index);
  }

  /** The text changed: the states are checked again when their rows are shown next. */
  invalidateStates() {
    this.#stateCache.clear();
    this.#set({ statesVersion: this.#state.statesVersion + 1 });
  }

  /**
   * Rows for the list: scene names, context and the selection. No text is read here; the state of a row is asked for by
   * `stateAt` when the row is drawn.
   */
  rows() {
    const selected = this.#state.selected;
    return this.#state.items.map((place, index) => {
      const scene = this.#describeScene(place.sceneId);
      return {
        index,
        selected: index === selected,
        chapterTitle: scene.chapterTitle,
        sceneTitle: scene.title,
        before: place.prefix,
        quote: place.quote,
        after: place.suffix,
        sentence: place.sentence,
      };
    });
  }
}
