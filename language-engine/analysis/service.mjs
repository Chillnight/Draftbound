// AnalysisService: the main-thread side of the analysis lane (architecture 2 and 7.3). It owns the epoch, sends the scenes
// to the worker, guards against late answers and rebuilds the worker state after a loss. No DOM; the host injects the
// port to the lane, the scene synchronizer and the timers, so everything is testable with a fake lane and a fake clock.
//
// Rules in short:
//   - Off means off: without `open` (or with the main switch off) the service sends nothing at all.
//   - Every message carries the current epoch. An answer for an older epoch never reaches the caller as a result.
//   - N1: a rejection `busy` (queue full) or `closed` does not rebuild anything. On `busy` the service waits and resends
//     that one message; on `closed` it stops. Only a real loss (timeout, worker error, session-unknown) rebuilds.
//   - A rebuild raises the epoch, forgets what was sent and sends everything again, at most three times with a growing wait.
//   - An invalid message is a programming error and is never repeated.
//   - A change that could not be delivered (busy exhausted, message refused) leaves the state `stale`, never `current`:
//     the figures of the worker do not describe the project any more. The undelivered parts are sent on the next change or
//     retry (`retry()`, automatically after `retryMs` unless `canRetry()` says no; then `resumeRetry()` runs it, H7).

import { ANALYSIS_INDEX_VERSION } from './contracts.mjs';
import { ChangeWindow, sendChanges } from './service-sending.mjs';
import { RetryScheduler } from './service-retry.mjs';
import { LaneSender } from './service-sender.mjs';
import { JobSlots, classifyRejection, defaultTimers } from './service-support.mjs';
import { macrotaskYield } from './slicing.mjs';

export { classifyRejection };

/**
 * @typedef {Object} ServiceStatus
 * @property {'closed'|'disabled'|'updating'|'current'|'stale'|'unavailable'} state
 * @property {string} [reason] @property {number} epoch @property {{done:number,total:number}} [progress]
 */

export class AnalysisService {
  #port;
  #sync;
  #timers;
  #options;
  #slots;
  #sender;
  #epoch = 0;
  #runId = 0;
  #state = 'closed';
  #reason;
  #owner;
  #language = 'de-DE';
  #config;
  #listeners = new Set();
  #debounce = null;
  #retry;
  #pending = new ChangeWindow();
  #flushing = null;
  #syncing = null;
  #recovering = null;
  #failure = null;
  #progress = { done: 0, total: 0 };
  #inflight = new Set();

  /** @param {import('./service-support.mjs').ServiceDeps} deps */
  constructor({ port, synchronizer, timers = defaultTimers(), ...options }) {
    this.#port = port;
    this.#sync = synchronizer;
    this.#timers = timers;
    this.#options = {
      debounceMs: 300,
      largeSceneDebounceMs: 1000,
      largeSceneChars: 35_000,
      maxOwnJobs: 4,
      busyRetryMs: 250,
      busyMaxTries: 20,
      retryMs: 5000,
      canRetry: () => true,
      rebuildBackoffMs: [1000, 3000, 9000],
      pollMs: [250, 500],
      yieldFn: macrotaskYield,
      ...options,
    };
    this.#slots = new JobSlots(this.#options.maxOwnJobs);
    this.#retry = new RetryScheduler({
      timers: this.#timers,
      delayMs: this.#options.retryMs,
      canRetry: () => this.#options.canRetry(),
      run: () => void this.retry(),
    });
    this.#sender = new LaneSender({
      port,
      slots: this.#slots,
      inflight: this.#inflight,
      epoch: () => this.#epoch,
      runId: () => this.#runId,
      options: this.#options,
      sleep: (ms) => this.#sleep(ms),
      hooks: {
        onLost: () => this.#startRecovery(),
        onClosed: () => this.#set('unavailable', 'closed'),
        onInvalid: () => this.#set('unavailable', 'invalid'),
      },
    });
  }

  get epoch() {
    return this.#epoch;
  }

  /** A full-book result must include edits still in the debounce window and structural updates without text. */
  get synchronizing() {
    return this.#debounce !== null || !!this.#flushing || !!this.#syncing || this.#state === 'updating';
  }

  /** @returns {ServiceStatus} */
  get status() {
    return {
      state: this.#state,
      ...(this.#reason ? { reason: this.#reason } : {}),
      epoch: this.#epoch,
      ...(this.#state === 'updating' ? { progress: { ...this.#progress } } : {}),
    };
  }

  /** @param {(status:ServiceStatus)=>void} listener @returns {()=>void} unsubscribe */
  onStatus(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(state, reason) {
    this.#state = state;
    this.#reason = reason;
    for (const listener of this.#listeners) listener(this.status);
  }

  #sleep(ms) {
    return new Promise((resolve) => this.#timers.setTimeout(resolve, ms));
  }

  /** The session exists in some form: changes are collected and questions are sent. */
  #live() {
    return this.#state === 'updating' || this.#state === 'current' || this.#state === 'stale';
  }

  // --- lifecycle -----------------------------------------------------------------------------------------------

  /**
   * Starts a session. With the main switch off nothing is sent and no worker job is created.
   * @param {{owner:object, language?:string, config:object, priorityIds?:string[]}} input config as in `analysis:open`
   * @returns {Promise<ServiceStatus>}
   */
  async open({ owner, language = 'de-DE', config, priorityIds = [] }) {
    this.#teardown();
    this.#owner = owner;
    this.#language = language;
    this.#config = config;
    if (!config.switches.enabled) {
      this.#set('disabled');
      return this.status;
    }
    const runId = this.#runId;
    this.#epoch += 1;
    this.#set('updating', 'opening');
    const opened = await this.#openSession();
    if (runId !== this.#runId) return this.status;
    if (opened) {
      const syncing = this.#fullSync(runId, priorityIds).catch(() => {
        if (runId === this.#runId) this.#set('unavailable', 'sync-failed');
      });
      this.#syncing = syncing;
      void syncing.finally(() => {
        if (this.#syncing === syncing) this.#syncing = null;
      });
    }
    return this.status;
  }

  /** Releases the session and everything it holds in the worker (panel closed, switch off, project replaced or closed). */
  release() {
    const wasOpen = this.#live() || this.#state === 'unavailable';
    this.#teardown();
    this.#set('closed');
    if (wasOpen) {
      const epoch = this.#epoch;
      Promise.resolve()
        .then(() => this.#port.send('analysis:release', { epoch }))
        .catch(() => {});
    }
  }

  projectReplaced() {
    this.release();
  }

  projectClosed() {
    this.release();
  }

  #teardown() {
    this.#runId += 1;
    this.#epoch += 1;
    if (this.#debounce !== null) this.#timers.clearTimeout(this.#debounce);
    this.#debounce = null;
    this.#retry.clear();
    this.#pending.clear();
    this.#slots.clear();
    this.#recovering = null;
    this.#syncing = null;
    this.#failure = null;
    this.#sync.reset();
    this.#progress = { done: 0, total: 0 };
  }

  /** Resolves when nothing is queued, sent or waiting (a pending automatic retry does not count). For tests and shutdown. */
  async whenIdle() {
    for (let guard = 0; guard < 1000; guard++) {
      await Promise.resolve();
      if (this.#syncing) await this.#syncing;
      else if (this.#flushing) await this.#flushing;
      else if (this.#recovering) await this.#recovering;
      else if (this.#inflight.size) await Promise.allSettled([...this.#inflight]);
      else if (this.#debounce === null) return;
      else await this.#sleep(this.#options.debounceMs + 1);
    }
  }

  // --- sending (service-sender.mjs) ----------------------------------------------------------------------------

  #send(type, payload) {
    return this.#sender.send(type, payload);
  }

  async #openSession() {
    const result = await this.#send('analysis:open', {
      owner: this.#owner,
      indexVersion: ANALYSIS_INDEX_VERSION,
      language: this.#language,
      providers: { segmentation: 'js', lemma: 'none' },
      config: this.#config,
    });
    if (!result.ok) return false;
    if (result.value.status !== 'current') {
      this.#set('unavailable', result.value.reason ?? 'open-refused');
      return false;
    }
    return true;
  }

  /** Sends structure, removals and scenes (see service-sending.mjs); remembers the kind of the last failure. */
  async #sendChanges(changes, runId, priorityIds = []) {
    const { ok, failure } = await sendChanges({
      changes,
      priorityIds,
      send: (type, payload) => this.#send(type, payload),
      sync: this.#sync,
      isCurrent: () => runId === this.#runId,
      onStart: (total) => {
        this.#progress = { done: 0, total };
        if (total) this.#set('updating', this.#reason === 'reconnecting' ? 'reconnecting' : 'indexing');
      },
      onDelivered: () => {
        this.#progress.done += 1;
        for (const listener of this.#listeners) listener(this.status);
      },
    });
    if (failure) this.#failure = failure;
    return ok;
  }

  /** The end of a round of sending: `current` if everything was delivered, else `stale` with a retry. */
  #finish(runId, ok) {
    if (runId !== this.#runId || this.#recovering || this.#state === 'unavailable') return;
    if (ok) {
      this.#failure = null;
      this.#retry.clear();
      this.#set('current');
    } else {
      this.#set('stale', this.#failure ?? 'send-failed');
      this.#retry.schedule();
    }
  }

  async #fullSync(runId, priorityIds) {
    const changes = await this.#sync.collectAll({
      yieldFn: this.#options.yieldFn,
      isCancelled: () => runId !== this.#runId,
    });
    if (!changes || runId !== this.#runId) return;
    this.#finish(runId, await this.#sendChanges(changes, runId, priorityIds));
  }

  // --- change notifications ------------------------------------------------------------------------------------

  /**
   * The project changed. Collection and sending are debounced. One editor change with a scene reads only that scene (the
   * editor path can change `blocks` in place). Anything else, two scenes or a change without a scene, compares the text of
   * every scene, because only the text shows an in-place change.
   * @param {string} source e.g. 'editor', 'restore', 'import'
   * @param {string} [sceneId]
   */
  changed(source, sceneId) {
    if (!this.#live()) return;
    this.#pending.note(source, sceneId);
    const large = source === 'editor' && this.#sync.knownLength(sceneId) > this.#options.largeSceneChars;
    if (this.#debounce !== null) this.#timers.clearTimeout(this.#debounce);
    this.#debounce = this.#timers.setTimeout(
      () => {
        this.#debounce = null;
        this.#flushing = this.#flush().finally(() => {
          this.#flushing = null;
        });
      },
      large ? this.#options.largeSceneDebounceMs : this.#options.debounceMs
    );
  }

  /** The host may retry again (`canRetry` was false): a held automatic retry runs now. */
  resumeRetry() {
    return this.#retry.resume();
  }

  /** Sends what could not be delivered before and everything that changed. Compares the text of all scenes. */
  retry() {
    if (this.#state !== 'stale' || this.#flushing) return this.#flushing ?? Promise.resolve();
    this.#pending.force();
    this.#flushing = this.#flush().finally(() => {
      this.#flushing = null;
    });
    return this.#flushing;
  }

  async #flush() {
    if (!this.#live()) return;
    const runId = this.#runId;
    const { full, sceneId: hint } = this.#pending.take();
    const changes = full
      ? await this.#sync.collectAll({ yieldFn: this.#options.yieldFn, isCancelled: () => runId !== this.#runId })
      : this.#sync.collect({ sceneId: hint });
    if (!changes || runId !== this.#runId) return;
    if (changes.updates.length || changes.removed.length || changes.order || this.#state === 'stale') {
      this.#finish(runId, await this.#sendChanges(changes, runId));
    }
  }

  /** Sends new settings, switches, pins and decisions. Does not change the epoch or the indexes. */
  async configure(config) {
    this.#config = config;
    if (!this.#live()) return { status: this.#state === 'disabled' ? 'disabled' : 'unavailable', epoch: this.#epoch };
    const result = await this.#send('analysis:configure', { config });
    return result.ok
      ? result.value
      : { status: result.kind === 'stale' ? 'stale' : 'unavailable', reason: result.kind, epoch: this.#epoch };
  }

  // --- recovery ------------------------------------------------------------------------------------------------

  #startRecovery() {
    if (this.#recovering || !this.#live()) return;
    const runId = this.#runId;
    this.#recovering = (async () => {
      this.#set('updating', 'reconnecting');
      for (const delay of this.#options.rebuildBackoffMs) {
        if (runId !== this.#runId) return;
        this.#epoch += 1;
        this.#sync.reset();
        await this.#sleep(delay);
        if (runId !== this.#runId) return;
        if (await this.#openSession()) {
          this.#recovering = null;
          await this.#fullSync(runId, []);
          return;
        }
        if (this.#state === 'unavailable' && this.#reason !== 'worker-lost') return;
      }
      if (runId === this.#runId) this.#set('unavailable', 'worker-lost');
    })().finally(() => {
      this.#recovering = null;
    });
  }

  // --- queries -------------------------------------------------------------------------------------------------

  /**
   * One question to the worker (`analysis:metric`, `list`, `occurrences`, `findings`, `status`). Polls while the worker
   * answers `updating` (250 ms, then 500 ms). Late answers become `stale`; losses become `updating` (reconnecting). While
   * changes are undelivered (state `stale`) the answer is `stale` with the reason, never numbers of an older state.
   * @param {string} type @param {object} payload without epoch
   * @param {{signal?:AbortSignal, maxPolls?:number}} [options]
   */
  async query(type, payload, { signal, maxPolls = 240 } = {}) {
    const epoch = this.#epoch;
    for (let poll = 0; ; poll++) {
      if (this.#state === 'disabled') return { status: 'disabled', epoch };
      if (this.#state === 'stale') return { status: 'stale', reason: this.#reason, epoch };
      if (!this.#live()) return { status: 'unavailable', reason: this.#reason ?? 'closed', epoch };
      const result = await this.#send(type, payload);
      if (!result.ok && result.kind === 'lost')
        return { status: 'updating', reason: 'reconnecting', epoch: this.#epoch };
      if (epoch !== this.#epoch) return { status: 'stale', reason: 'epoch', epoch };
      if (!result.ok)
        return {
          status: result.kind === 'stale' ? 'stale' : 'unavailable',
          reason: result.kind === 'stale' ? 'epoch' : result.kind,
          epoch,
        };
      if (result.value?.status !== 'updating' || poll >= maxPolls || signal?.aborted) return result.value;
      await this.#sleep(this.#options.pollMs[Math.min(poll, this.#options.pollMs.length - 1)]);
    }
  }
}
