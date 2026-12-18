// The cluster side of one analysis session (package M1b-A): answers `analysis:list` (kind 'clusters') and
// `analysis:occurrences` (source.clusterKey). Per session one runtime; it holds the computed clusters per kind, bounded in
// entries and bytes, keyed by revision, so a changed text, a changed setting or a changed decision never meets an old result.
//
// A run is started by the first question and answered `updating` while it works (the client asks again with a back-off).
// Runs go through the queue of the session (run-scheduler.mjs) and end at the next slice when the session is released or a
// scene changes. Nothing here touches the DOM or the filesystem.
//
// Contract use (addendum 1.3): the list parameter `params.key` selects one cluster kind or the value 'excepted' (clusters
// that a decision removed); without it the repetition kinds are listed. An area (gestures, M2-G) is listed only when its name is
// the key; it needs the readings of the words, its entries carry the token of the readings and are valid for that token only, and a
// question for it that the readings cannot answer yet is `updating` (`readings-pending`) or `unavailable` (`lemma-unavailable`,
// `readings-limit`). The revision is the one of the family 'clusters' (`analysis:status` -> `revisions.clusters`).

import { ESTIMATE } from '../cache-estimates.mjs';
import { LIMITS } from '../contracts.mjs';
import { pageOf } from '../aggregate.mjs';
import { stableStringify } from '../hash.mjs';
import { scopeKey } from '../revision.mjs';
import { cursorMatches, decodeCursor, encodeCursor, pageResult } from '../results.mjs';
import { macrotaskYield } from '../slicing.mjs';
import { clusterPlaces, clusterRow, sortClusters } from './cluster-pages.mjs';
import { ALL_CLUSTER_KINDS, CLUSTER_AREAS, CLUSTER_KINDS } from './cluster-kinds.mjs';
import { prepareRequest } from './request-gate.mjs';

const stale = (epoch, reason, revision) => pageResult({ epoch, revision: revision ?? '', status: 'stale', reason });
const viewKeyOf = (state) => state.views.map((view) => `${view.sceneId}:${view.contentHash}`).join('|');

export class ClusterRuntime {
  #session;
  #engine;
  #scheduler;
  #sliceWords;
  #yieldFn;
  #lemmaLabel;
  #lemmaGroups;
  #readings;
  #maxEntries;
  #maxBytes;
  #cache = new Map();

  /**
   * @param {{session:object, engine:import('./cluster-engine.mjs').ClusterEngine, scheduler:import('./run-scheduler.mjs').RunScheduler,
   *          sliceWords?:number, yieldFn?:()=>Promise<void>, lemmaLabel?:(id:number)=>string|undefined,
   *          lemmaGroups?:()=>boolean, readings?:()=>{ready:boolean, reason?:string, token:string, label:Function, port:object|null},
   *          cacheEntries?:number, cacheBytes?:number}} deps
   *   readings: the state of the readings of all words for the areas (gestures): `ready` when they are all there, else `reason`;
   *   `token` changes with their content; without it an area is `unavailable` (`lemma-unavailable`).
   *   lemmaGroups: whether sure base forms group the words now (the readings of all forms are there); without it a given
   *   `lemmaLabel` always groups. The answer is taken once per run; the revision of the clusters follows it (revision.mjs).
   */
  constructor({
    session,
    engine,
    scheduler,
    sliceWords,
    yieldFn = macrotaskYield,
    lemmaLabel,
    lemmaGroups,
    readings,
    cacheEntries = 16,
    cacheBytes = 24 * 1024 * 1024,
  }) {
    this.#session = session;
    this.#engine = engine;
    this.#scheduler = scheduler;
    this.#sliceWords = sliceWords;
    this.#yieldFn = yieldFn;
    this.#lemmaLabel = lemmaLabel;
    this.#lemmaGroups = lemmaGroups;
    this.#readings = readings;
    this.#maxEntries = cacheEntries;
    this.#maxBytes = cacheBytes;
  }

  /** Sizes only, for diagnostics and tests. */
  cacheStats() {
    let bytes = 0;
    for (const entry of this.#cache.values()) bytes += entry.bytes;
    return { entries: this.#cache.size, bytes, runs: this.#scheduler.runs };
  }

  /** The state of the readings for the areas; without a source they are not available. */
  #readingsState() {
    return (
      this.#readings?.() ?? {
        ready: false,
        reason: 'lemma-unavailable',
        token: 'none',
        label: () => undefined,
        port: null,
      }
    );
  }

  #entryKey(revision, request, kind) {
    const readings = CLUSTER_AREAS.includes(kind) ? `|${this.#readingsState().token}` : '';
    return `${revision}|${scopeKey(request.scope)}|${stableStringify(request.filters)}|${kind}${readings}`;
  }

  /** Drops the cached results (a heavy run of another family is about to start). */
  releaseCaches() {
    this.#cache.clear();
  }

  #purge() {
    const current = this.#session.revisions.clusters;
    const token = this.#readingsState().token;
    for (const [key, entry] of this.#cache) {
      if (entry.config !== current || (entry.readings !== undefined && entry.readings !== token))
        this.#cache.delete(key);
    }
  }

  #remember(key, entry) {
    this.#cache.set(key, entry);
    let bytes = 0;
    for (const value of this.#cache.values()) bytes += value.bytes;
    for (const oldKey of this.#cache.keys()) {
      if (this.#cache.size <= 1 || (this.#cache.size <= this.#maxEntries && bytes <= this.#maxBytes)) break;
      bytes -= this.#cache.get(oldKey).bytes;
      this.#cache.delete(oldKey);
    }
  }

  /**
   * Makes sure the entries of the wanted kinds exist. Starts at most one run for the missing kinds and waits for it a
   * short while.
   * @returns {Promise<{entries:Map<string,object>}|{updating:true, progress:object}|{failed:object}>}
   */
  async #ensure(request, kinds, { state, revision }) {
    const missing = kinds.filter((kind) => !this.#cache.has(this.#entryKey(revision, request, kind)));
    let fresh = new Map();
    if (missing.length > 0) {
      const withReadings = missing.some((kind) => CLUSTER_AREAS.includes(kind))
        ? `|${this.#readingsState().token}`
        : '';
      const runKey = `clusters|${revision}|${scopeKey(request.scope)}|${stableStringify(request.filters)}|${missing.join(',')}${withReadings}`;
      const outcome = await this.#scheduler.request(
        runKey,
        (run) => this.#run(request, missing, state, revision, run),
        'clusters'
      );
      if (outcome.updating) return outcome;
      if (outcome.failed) return outcome;
      fresh = outcome.value ?? fresh;
    }
    const entries = new Map();
    for (const kind of kinds) {
      const entry = fresh.get(kind) ?? this.#cache.get(this.#entryKey(revision, request, kind));
      if (!entry) return { updating: true, progress: { done: 0, total: 1 } };
      entries.set(kind, entry);
    }
    return { entries };
  }

  /** One run: computes the missing kinds and stores one entry per kind. */
  async #run(request, kinds, state, revision, run) {
    const session = this.#session;
    const startRows = session.rows();
    const config = session.revisions.clusters;
    const byLemma = typeof this.#lemmaLabel === 'function' && (this.#lemmaGroups ? this.#lemmaGroups() : true);
    const readings = kinds.some((kind) => CLUSTER_AREAS.includes(kind)) ? this.#readingsState() : null;
    const outcome = await this.#engine.compute({
      views: state.views,
      interner: session.interner,
      sources: session.sources,
      settings: session.config.settings,
      filters: request.filters,
      scopeKind: request.scope.kind,
      language: session.languageCode,
      decisions: session.config.decisions,
      pins: session.config.pins,
      kinds,
      lemmaLabel: byLemma ? this.#lemmaLabel : undefined,
      readings: readings ?? undefined,
      // New readings change the revision of the clusters while base forms group them: the run on the old columns ends.
      isCancelled: () =>
        run.cancelled ||
        session.disposed ||
        session.rows() !== startRows ||
        (byLemma && session.revisions.clusters !== config) ||
        (readings !== null && this.#readingsState().token !== readings.token),
      yieldFn: this.#yieldFn,
      sliceWords: this.#sliceWords,
      onProgress: (done, total) => {
        run.progress = { done, total: Math.max(1, total * 2) };
      },
    });
    const viewKey = viewKeyOf(state);
    const made = new Map();
    // A strategy that read the readings may have asked for forms the bridge had not delivered: its result is not complete.
    const settled = readings?.ready ? this.#readingsState() : null;
    for (const kind of kinds) {
      const unsettled = CLUSTER_AREAS.includes(kind) && settled !== null && !settled.ready;
      const clusters = unsettled ? [] : outcome.clusters.filter((record) => record.kind === kind);
      const excepted = unsettled ? [] : outcome.excepted.filter((record) => record.kind === kind);
      const places = [...clusters, ...excepted].reduce((sum, record) => sum + record.members.length, 0);
      const entry = {
        kind,
        config,
        grouping: byLemma ? 'lemma' : 'form',
        viewKey,
        clusters,
        excepted,
        skipped: unsettled ? settled.reason : outcome.skipped.find((entry) => entry.kind === kind)?.reason,
        readings: CLUSTER_AREAS.includes(kind) ? readings.token : undefined,
        bytes: places * ESTIMATE.clusterPlace + (clusters.length + excepted.length) * ESTIMATE.clusterRecord + 256,
      };
      this.#remember(this.#entryKey(revision, request, kind), entry);
      made.set(kind, entry);
    }
    return made;
  }

  /** The views of the entries must be those of the current state (same scenes, same texts). */
  #sameViews(entries, state) {
    const viewKey = viewKeyOf(state);
    return [...entries.values()].every((entry) => entry.viewKey === viewKey);
  }

  /** The cluster in the entries of this state that are already cached (every kind, no run), or null. */
  #findCached(request, revision, state, find) {
    const entries = new Map();
    const viewKey = viewKeyOf(state);
    for (const kind of ALL_CLUSTER_KINDS) {
      const entry = this.#cache.get(this.#entryKey(revision, request, kind));
      if (entry?.viewKey === viewKey) entries.set(kind, entry);
    }
    return find(entries);
  }

  /** The cursor of a page, or a stale answer when it belongs to another state. */
  #offsetOf(request, epoch, revision, requestKey) {
    if (!request.cursor) return { offset: 0 };
    const decoded = decodeCursor(request.cursor);
    if (!cursorMatches(decoded, epoch, revision, requestKey)) return { page: stale(epoch, 'cursor', revision) };
    return { offset: decoded.offset };
  }

  /** The answer for a run that is not (yet) a result. */
  #unfinished(ensured, epoch, revision) {
    if (ensured.updating) return pageResult({ epoch, revision, status: 'updating', progress: ensured.progress });
    return pageResult({ epoch, revision, status: ensured.failed.status, reason: ensured.failed.reason });
  }

  /** @returns {Promise<import('../contracts.mjs').Page>} */
  async list(request) {
    this.#purge();
    const gate = prepareRequest(this.#session, request, 'clusters');
    if (gate.page) return gate.page;
    const { epoch, state, revision } = gate;
    const mode = request.params.key;
    if (mode !== undefined && mode !== 'excepted' && !ALL_CLUSTER_KINDS.includes(mode))
      return pageResult({ epoch, revision, status: 'unsupported', reason: 'params' });
    const kinds = mode && mode !== 'excepted' ? [mode] : [...CLUSTER_KINDS];
    const requestKey = stableStringify({
      family: 'clusters',
      mode: mode ?? 'all',
      scope: scopeKey(request.scope),
      filters: request.filters,
      sort: request.sort,
      query: request.query,
      readings: CLUSTER_AREAS.includes(mode) ? this.#readingsState().token : null,
    });
    const cursor = this.#offsetOf(request, epoch, revision, requestKey);
    if (cursor.page) return cursor.page;
    const ensured = await this.#ensure(request, kinds, gate);
    if (!ensured.entries) return this.#unfinished(ensured, epoch, revision);
    if (!this.#sameViews(ensured.entries, state)) return stale(epoch, 'revision', revision);
    const skipped = CLUSTER_AREAS.includes(mode) ? ensured.entries.get(mode).skipped : undefined;
    if (skipped) {
      // The area cannot be answered now: waiting for the readings is `updating`, everything else is `unavailable`.
      const waiting = skipped === 'readings-pending';
      return pageResult({
        epoch,
        revision,
        status: waiting ? 'updating' : 'unavailable',
        reason: skipped,
        progress: waiting ? { done: 0, total: 1 } : undefined,
      });
    }

    const needle = request.query.normalize('NFC').toLowerCase();
    const entries = [...ensured.entries.values()];
    let records = entries.flatMap((entry) => (mode === 'excepted' ? entry.excepted : entry.clusters));
    if (needle) records = records.filter((record) => record.key.includes(needle));
    const slice = pageOf(sortClusters(records, request.sort), cursor.offset, request.limit, LIMITS.reachable);
    const damaged = state.limited + state.corrupt > 0;
    return pageResult({
      epoch,
      revision,
      items: slice.items.map((record) => clusterRow(record, state.views)),
      total: slice.total,
      reachable: slice.reachable,
      truncated: slice.truncated,
      nextCursor: slice.nextOffset === null ? undefined : encodeCursor(epoch, revision, slice.nextOffset, requestKey),
      status: damaged ? 'partial' : 'current',
      reason: damaged ? 'budget-limited' : undefined,
      meta: {
        scopeWords: state.views.reduce((sum, view) => sum + view.index.count, 0),
        clusters: entries.reduce((sum, entry) => sum + entry.clusters.length, 0),
        excepted: entries.reduce((sum, entry) => sum + entry.excepted.length, 0),
        skippedKinds: entries.filter((entry) => entry.skipped).length,
        grouping: entries.some((entry) => entry.grouping === 'lemma') ? 'lemma' : 'form',
      },
    });
  }

  /** @returns {Promise<import('../contracts.mjs').Page>} places of one cluster */
  async occurrences(request) {
    this.#purge();
    const gate = prepareRequest(this.#session, request, 'clusters');
    if (gate.page) return gate.page;
    const { epoch, state, revision } = gate;
    const requestKey = stableStringify({
      family: 'clusters',
      source: request.source,
      scope: scopeKey(request.scope),
      filters: request.filters,
    });
    const cursor = this.#offsetOf(request, epoch, revision, requestKey);
    if (cursor.page) return cursor.page;
    const wanted = request.source.clusterKey;
    const find = (entries) => {
      let found = null;
      for (const entry of entries.values()) {
        found = [...entry.clusters, ...entry.excepted].find((candidate) => candidate.clusterKey === wanted) ?? found;
      }
      return found;
    };
    // The list that showed the cluster made its entry: it is found in the cache and no run starts for a cluster that was just shown.
    let record = this.#findCached(request, revision, state, find);
    if (!record) {
      const ensured = await this.#ensure(request, [...CLUSTER_KINDS], gate);
      if (!ensured.entries) return this.#unfinished(ensured, epoch, revision);
      if (!this.#sameViews(ensured.entries, state)) return stale(epoch, 'revision', revision);
      record = find(ensured.entries);
    }
    // Not a repetition: the places of a cluster of an area (gestures). An area is asked only when all its readings are there.
    for (const area of CLUSTER_AREAS) {
      if (record || !this.#readingsState().ready) break;
      const asked = await this.#ensure(request, [area], gate);
      if (!asked.entries) return this.#unfinished(asked, epoch, revision);
      if (!this.#sameViews(asked.entries, state)) return stale(epoch, 'revision', revision);
      record = find(asked.entries);
    }
    if (!record) return pageResult({ epoch, revision, status: 'unavailable', reason: 'cluster-unknown' });
    const items = clusterPlaces(record, state.views, cursor.offset, request.limit);
    const total = record.members.length;
    const reachable = Math.min(total, LIMITS.reachable);
    const next = cursor.offset + items.length;
    const damaged = state.limited + state.corrupt > 0;
    return pageResult({
      epoch,
      revision,
      items,
      total,
      reachable,
      truncated: total > reachable,
      nextCursor: next < reachable ? encodeCursor(epoch, revision, next, requestKey) : undefined,
      status: damaged ? 'partial' : 'current',
      reason: damaged ? 'budget-limited' : undefined,
    });
  }
}
