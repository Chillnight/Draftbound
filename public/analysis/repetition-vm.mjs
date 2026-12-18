// The repetition view model (package M1b-B): the clusters of a scope with kind, density and window, the places of the
// selected cluster (through the places model of the panel) and the exceptions made on them. DOM-free. A switched-off
// section sends nothing: no request and no job (architecture 2.1). A stale answer is asked again once with the revision it
// names; a newer request always wins over an older answer.
// The section has two areas (M2-G): the repetitions and the gestures. The area decides what is asked (the gestures by the key of
// the list), the gestures have a switch of their own and need the readings of the words, so their model asks for them (`wantsReadings`)
// and asks again when they are complete (`followReadings`). Both areas use the same places, exceptions and decisions.

import { clusterKeyOf } from '../../language-engine/analysis/clusters/cluster-kinds.mjs';
import { clusterLabel } from './decision-label.mjs';
import { createReadingsRetry, isCompleteReport, isReadingsReason } from './readings-retry.mjs';

export const CLUSTER_LIMIT = 200;
/** The areas of the section; the key of the list of an area is its name (`CLUSTER_AREAS` of the engine). */
export const AREAS = Object.freeze(['repetition', 'gesture']);

/** A row of the list as the view shows it: the worker's row without any offset. */
export const rowOf = (item, index) => ({
  index,
  clusterKey: item.clusterKey,
  clusterId: item.clusterId,
  kind: item.clusterKind,
  key: item.key,
  display: item.display ?? item.key,
  occurrences: item.occurrences,
  scenes: item.scenes,
  windowWords: item.windowWords ?? null,
  density: item.density ?? null,
  detail: item.detail ?? null,
  pinned: item.pinned === true,
  hidden: item.hidden ?? 0,
  excepted: item.decision !== undefined,
  decision: item.decision ?? null,
});

/** Only single words can be excepted for every scene (`allowWord`); phrases cannot. */
export const isSingleWord = (key) => !/\s/.test(String(key));

/** The label of a stored decision: the word, the rule, or the `kind|text` stored with the decision (or found in the list). */
function labelOf(decision, rows) {
  if (decision.targetKey.startsWith('word:')) return decision.targetKey.slice('word:'.length);
  if (decision.targetKey.startsWith('hint:')) return decision.targetKey.split(':')[1];
  if (decision.label) return decision.label;
  const row = rows.find((entry) => entry.clusterKey === decision.targetKey);
  return row ? clusterLabel(row) : '';
}

/** The group of a decision in the lists: clusters, words (exceptions for every scene) or hints (review H5). */
function groupOf(decision) {
  if (decision.targetKey.startsWith('word:')) return 'word';
  if (decision.targetKey.startsWith('hint:')) return 'hint';
  return 'cluster';
}

export class RepetitionViewModel {
  #analysis;
  #decisions;
  #switchOn;
  #gestureSwitchOn;
  #storeGestureSwitch;
  #readingsKey = '';
  #retry;
  #generation = 0;
  #listeners = new Set();
  #last = { scope: { kind: 'project' }, filters: {} };
  #payload = null;
  // The service epoch a status event last asked the lists for (see followStatus).
  #askedKey;
  #state = Object.freeze({
    area: 'repetition',
    phase: 'idle',
    rows: [],
    selected: -1,
    total: 0,
    nextCursor: undefined,
    revision: '',
    meta: null,
    reason: undefined,
    notice: undefined,
    progress: undefined,
  });

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {object} options.decisions the ReviewDecisions port
   * @param {{state:object, open:Function, refresh:Function, loadMore:Function, subscribe:Function}} options.places the
   *   places model (OccurrencesViewModel) that shows the members of the selected cluster
   * @param {() => boolean} [options.switchOn] true while the main switch and the section switch are on
   * @param {() => boolean} [options.gestureSwitchOn] the same for the area of the gestures (its own switch)
   * @param {(on: boolean) => unknown} [options.storeGestureSwitch] stores the switch of the gestures in the project field
   * @param {(error: unknown) => void} [options.onError] receives the failure of an ask that the model repeats by itself
   */
  constructor({
    analysis,
    decisions,
    places,
    switchOn = () => true,
    gestureSwitchOn = () => true,
    storeGestureSwitch = () => undefined,
    onError = () => {},
  }) {
    this.#retry = createReadingsRetry({ onError });
    this.#analysis = analysis;
    this.#decisions = decisions;
    this.#switchOn = switchOn;
    this.#gestureSwitchOn = gestureSwitchOn;
    this.#storeGestureSwitch = storeGestureSwitch;
    this.places = places;
  }

  /** Whether the open area is switched on (the main switch, the switch of the section and, for the gestures, their own). */
  get isOn() {
    return this.#state.area === 'gesture' ? this.#gestureSwitchOn() : this.#switchOn();
  }

  /** The gesture area is open and on: it needs the readings of the words (the bridge loads them while this is true). */
  get wantsReadings() {
    return this.#state.area === 'gesture' && this.isOn;
  }

  /** Opens an area; the list is asked for it. A selection of the other area is dropped with its places. */
  async setArea(area) {
    if (!AREAS.includes(area) || area === this.#state.area) return this.#state;
    this.#set({ area, rows: [], selected: -1, total: 0, nextCursor: undefined, meta: null, notice: undefined });
    this.places.clear({ lost: false });
    return this.#listing({}, false);
  }

  /** Switches the gestures on or off: stored in the project field, then the area is asked (off: it drops what it held). */
  async setGestureSwitch(on) {
    await this.#storeGestureSwitch(on === true);
    return this.#state.area === 'gesture' ? this.#listing({}, false) : this.#state;
  }

  /**
   * An event of the bridge that loads the readings: the open gesture area is asked again once the readings are complete (`pending` is 0)
   * or the bridge became idle, once per state of the readings, so a bridge that repeats its counts causes no loop.
   * @param {{type:string, cached?:number, pending?:number, status?:string}} event
   */
  followReadings(event) {
    if (!this.wantsReadings) return Promise.resolve(this.#state);
    if (!this.#waitingForReadings()) {
      // A list that is on its way does not wait yet: a report that it overtakes asks it once more when it ends waiting.
      if (isCompleteReport(event)) this.#retry.overtake('list');
      return Promise.resolve(this.#state);
    }
    if (event.type === 'progress') {
      if (event.pending > 0) {
        this.#readingsKey = '';
        return Promise.resolve(this.#state);
      }
      const key = `${event.cached}:${event.pending}`;
      if (key === this.#readingsKey) return Promise.resolve(this.#state);
      this.#readingsKey = key;
    } else if (event.status !== 'idle') return Promise.resolve(this.#state);
    return this.#listing({}, true);
  }

  get state() {
    return this.#state;
  }

  /** The selected row, or undefined. */
  get selectedRow() {
    return this.#state.rows[this.#state.selected];
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    for (const listener of this.#listeners) listener(this.#state);
  }

  /**
   * Loads the clusters of a scope. While the section is switched off nothing is sent. After a current answer the open
   * places follow the cluster: once more, and emptied when the cluster is gone (no stale places stay on screen).
   */
  async refresh(options = {}) {
    return this.#listing(options, true);
  }

  #waitingForReadings() {
    const phase = this.#state.phase;
    return (phase === 'updating' || phase === 'unavailable') && isReadingsReason(this.#state.reason);
  }

  /** Nothing is asked again by the model any more (its session ends). */
  dispose() {
    this.#retry.dispose();
  }

  #listing(options, followPlaces) {
    return this.#retry.track('list', (call) => this.#listOnce(call.retry ? {} : options, followPlaces), {
      isWaiting: () => this.#waitingForReadings(),
      canRetry: () => this.wantsReadings,
    });
  }

  async #listOnce({ scope = this.#last.scope, filters = this.#last.filters } = {}, followPlaces) {
    this.#last = { scope, filters };
    const token = ++this.#generation;
    const area = this.#state.area;
    if (!this.isOn) {
      this.#set({ phase: 'off', rows: [], selected: -1, reason: undefined, notice: undefined, meta: null });
      return this.#state;
    }
    this.#set({ phase: 'loading', reason: undefined, notice: undefined });
    const status = await this.#analysis.request('status', { scope, filters });
    if (token !== this.#generation) return this.#state;
    const payload = {
      revision: status?.revisions?.clusters ?? status?.revision,
      kind: 'clusters',
      scope,
      filters,
      limit: CLUSTER_LIMIT,
      ...(area === 'gesture' ? { params: { key: 'gesture' } } : {}),
    };
    this.#payload = payload;
    let reply = await this.#analysis.request('list', payload);
    if (token !== this.#generation) return this.#state;
    if (reply?.status === 'stale' && typeof reply.revision === 'string') {
      reply = await this.#analysis.request('list', { ...payload, revision: reply.revision });
      if (token !== this.#generation) return this.#state;
    }
    const rows = (reply?.items ?? []).map(rowOf);
    const keep = this.selectedRow?.clusterKey;
    const selected = keep === undefined ? -1 : rows.findIndex((row) => row.clusterKey === keep);
    this.#set({
      phase: reply?.status ?? 'unavailable',
      rows,
      selected,
      total: reply?.total ?? rows.length,
      nextCursor: reply?.nextCursor,
      revision: reply?.revision ?? payload.revision ?? '',
      meta: reply?.meta ?? null,
      reason: reply?.reason,
      progress: reply?.progress,
    });
    const answered = this.#answered(reply?.status);
    if (followPlaces && answered && this.places.state.source?.clusterKey) {
      if (selected < 0) this.places.clear();
      else await this.places.refresh();
    }
    return this.#state;
  }

  #answered(status) {
    return status === 'current' || status === 'partial';
  }

  /**
   * Called on every status event of the analysis service (its state and epoch; no request is sent). When the index is
   * current and the cluster list or the open places are not current, the lists are asked once per epoch. A repeat event
   * of the same epoch asks nothing, so there is no cycle.
   * @param {{state?:string, epoch?:number}} serviceStatus
   */
  followStatus(serviceStatus) {
    // A section that was never loaded (phase idle) is not asked by a status event: its first opening asks it.
    if (this.#state.phase === 'idle' || !this.isOn || serviceStatus?.state !== 'current') {
      return Promise.resolve(this.#state);
    }
    const key = String(serviceStatus.epoch);
    const listOpen = !this.#answered(this.#state.phase);
    const placesOpen = Boolean(this.places.state.source?.clusterKey) && !this.#answered(this.places.state.status);
    if (!(listOpen || placesOpen) || key === this.#askedKey) return Promise.resolve(this.#state);
    this.#askedKey = key;
    return this.refresh({ scope: this.#last.scope, filters: this.#last.filters });
  }

  /** The next page of clusters (a list longer than one page is never cut off silently). */
  async loadMore() {
    const { nextCursor, revision, rows } = this.#state;
    if (!nextCursor || !this.#payload) return this.#state;
    const token = this.#generation;
    const reply = await this.#analysis.request('list', { ...this.#payload, revision, cursor: nextCursor });
    if (token !== this.#generation) return this.#state;
    if (reply?.status !== 'current' && reply?.status !== 'partial') return this.refresh();
    this.#set({
      rows: [...rows, ...(reply.items ?? []).map((item, k) => rowOf(item, rows.length + k))],
      nextCursor: reply.nextCursor,
      total: reply.total ?? this.#state.total,
    });
    return this.#state;
  }

  /** Selects a cluster and shows its places in the places model. */
  async select(index) {
    const row = this.#state.rows[index];
    if (!row) return this.#state;
    this.#set({ selected: index, notice: undefined });
    await this.places.open({
      source: { sourceKind: 'cluster', clusterKey: row.clusterKey, key: row.key, label: row.display },
      scope: this.#last.scope,
      filters: { ...this.#last.filters },
    });
    return this.#state;
  }

  #selectedPlace() {
    const places = this.places.state;
    return places.items[places.selected];
  }

  /** Stops with a notice when nothing suitable is selected; otherwise the decision is made and the views are asked again. */
  async #except(needPlace, action) {
    const row = this.selectedRow;
    const place = needPlace ? this.#selectedPlace() : undefined;
    if (!row || (needPlace && !place)) {
      this.#set({ notice: 'rep.noPlace' });
      return this.#state;
    }
    await action(row, place);
    return this.#after();
  }

  /** Exception on the selected place: `ignoreOnce` or `allowHere`. */
  exceptPlace(action) {
    return this.#except(true, (row, place) =>
      this.#decisions.exceptPlace(action, row.clusterKey, place, clusterLabel(row))
    );
  }

  /** Exception on the scene of the selected place. */
  exceptScene() {
    return this.#except(true, (row, place) =>
      this.#decisions.exceptScene(row.clusterKey, place.sceneId, clusterLabel(row))
    );
  }

  /** Exception for the whole project; with a reason it is a leitmotif. */
  exceptProject(reason) {
    return this.#except(false, (row) =>
      this.#decisions.exceptProject(clusterKeyOf(row.kind, row.key, 'project'), reason, clusterLabel(row))
    );
  }

  /** A leitmotif: a permanent exception of the project that needs a reason (review: "Leitmotiv mit Grund"). */
  exceptLeitmotiv(reason) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      this.#set({ notice: 'rep.reasonRequired' });
      return this.#state;
    }
    return this.exceptProject(reason);
  }

  /** Exception for the word of the selected cluster in every scene; phrases are refused. */
  exceptWord(reason) {
    const row = this.selectedRow;
    // A gesture is no word: its exceptions go through its own key (this place, scene, project), never through the word form.
    if (this.#state.area === 'gesture') {
      this.#set({ notice: 'gesture.wordNotAllowed' });
      return this.#state;
    }
    if (row && !isSingleWord(row.key)) {
      this.#set({ notice: 'rep.wordNotAllowed' });
      return this.#state;
    }
    return this.#except(false, (current) => this.#decisions.exceptWord(current.key, reason));
  }

  /** Withdraws a decision; the places it covered show again. */
  async revoke(decisionId) {
    await this.#decisions.revoke(decisionId);
    return this.#after();
  }

  /** The stored decisions with their state against the current text (`applied`, `stale`, `missing`). */
  decisionRows(textOf) {
    return this.#decisions.list().map((decision) => ({
      id: decision.decisionId,
      action: decision.action,
      group: groupOf(decision),
      scopeKind: decision.scope.kind,
      sceneId: decision.scope.sceneId ?? null,
      reason: decision.reason ?? '',
      state: this.#decisions.stateOf(decision, textOf),
      label: labelOf(decision, this.#state.rows),
      quote: decision.scope.anchor?.quote ?? '',
    }));
  }

  /** After a change: the list and the members of the selected cluster are asked again. */
  async #after() {
    // The decision itself asks the places once (below); the list is asked without the places-follow of refresh.
    await this.#listing({ scope: this.#last.scope, filters: this.#last.filters }, false);
    if (this.#answered(this.#state.phase) && this.places.state.source?.clusterKey && this.#state.selected < 0) {
      this.places.clear();
    } else if (this.places.state.source && this.selectedRow) {
      await this.places.refresh();
    }
    return this.#state;
  }
}
