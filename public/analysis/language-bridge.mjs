// LanguageBridge (package M1-K): carries the questions about word forms from the worker of the analysis to the language
// utility and the readings back. The worker lists the forms that wait for a reading (`analysis:pending-forms`), the bridge
// asks the utility for them with a `context-request` of the scope `word-forms` and hands the answers back
// (`analysis:set-forms`). Only the existing instance of the language core in the utility is used (decision E1c).
//
// Priority (decision E1a): the live check of the editor comes first. The bridge sends a request only when
//   - the editor has been quiet for `quietMs` (`noteActivity`),
//   - the transport says that nothing runs or waits in the utility (desktop: the status of the process manager),
//   - the host does not report `isBusy()`,
// and it sends one small request at a time, re-checking before each. A request that finds the utility busy is not
// sent; it waits with a growing pause. The utility process manager is not changed.
//
// Failures are states, not exceptions: after `failuresBeforeUnavailable` failures in a row the bridge announces
// `unavailable` (with a reason) to the worker, so the detectors abstain, and tries again after `retryMs`.
// Late answers (another epoch, bridge stopped) are dropped. No text of the manuscript enters a log or a reason: the
// requests carry single word forms only, and states carry short codes.
//
// Progress (M2-1): after every answer of the worker the bridge reports how many forms have their reading and how many wait
// (`onProgress`; counts only), so the panel can show the loading of the readings of all forms. `release()` stops the bridge and
// tells the worker to give the readings back (the filter that wanted them was switched off or cancelled).

import {
  batchForms,
  entriesFromContextResponse,
  buildFormsRequest,
} from '../../language-engine/analysis/forms-protocol.mjs';
import { TRANSPORT_ERROR, classifyTransportError } from './form-transports.mjs';

/** @typedef {'stopped'|'idle'|'working'|'waiting'|'unavailable'} BridgeStatus */

const DEFAULTS = Object.freeze({
  quietMs: 400,
  busyDelaysMs: Object.freeze([250, 500, 1000, 2000]),
  idlePollMs: 3000,
  timeoutMs: 15_000,
  failuresBeforeUnavailable: 3,
  retryMs: 30_000,
  batchSize: 500,
  deadlineMs: 20_000,
});

const defaultTimers = () => ({
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
});

export class LanguageBridge {
  #deps;
  #options;
  #status = 'stopped';
  #reason;
  #runId = 0;
  #timer = null;
  #running = false;
  #again = false;
  #attachedEpoch = 0;
  #lastActivity = Number.NEGATIVE_INFINITY;
  #busyTries = 0;
  #failures = 0;
  #requestNumber = 0;
  #batchSize;
  #listeners = new Set();
  #progressListeners = new Set();
  #totals = { requests: 0, forms: 0, failures: 0, skippedBusy: 0 };

  /**
   * @param {{send:(type:string, payload:object)=>Promise<any>, getEpoch:()=>number, getOwner:()=>{projectId:string, sessionEpoch:string, projectIncarnation:string},
   *          getLanguage:()=>string, transport:import('./form-transports.mjs').FormsTransport|null, isActive?:()=>boolean, isBusy?:()=>boolean,
   *          now?:()=>number, timers?:{setTimeout:Function, clearTimeout:Function}, options?:Partial<typeof DEFAULTS>}} deps
   *   `send` is the port to the lane of the analysis; `getEpoch` returns the epoch of the open session (0: none).
   */
  constructor({
    send,
    getEpoch,
    getOwner,
    getLanguage,
    transport,
    isActive = () => true,
    isBusy = () => false,
    now = Date.now,
    timers,
    options = {},
  }) {
    this.#deps = {
      send,
      getEpoch,
      getOwner,
      getLanguage,
      transport,
      isActive,
      isBusy,
      now,
      timers: timers ?? defaultTimers(),
    };
    this.#options = { ...DEFAULTS, ...options };
    this.#batchSize = this.#options.batchSize;
  }

  get status() {
    return { status: this.#status, ...(this.#reason ? { reason: this.#reason } : {}), ...this.#totals };
  }

  /** @param {(status:object)=>void} listener @returns {()=>void} */
  onStatus(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Reports the counts of the worker after each answer: `{cached, pending, limited}` (forms with a reading, forms waiting, answers
   * that did not fit). A listener is not called for an answer that arrives after `stop`.
   * @param {(progress:{cached:number, pending:number, limited:number})=>void} listener @returns {()=>void}
   */
  onProgress(listener) {
    this.#progressListeners.add(listener);
    return () => this.#progressListeners.delete(listener);
  }

  #report(readings) {
    if (!readings || !Number.isFinite(readings.cached) || !Number.isFinite(readings.pending)) return;
    const progress = { cached: readings.cached, pending: readings.pending, limited: readings.limited ?? 0 };
    for (const listener of this.#progressListeners) listener(progress);
  }

  #set(status, reason) {
    if (status === this.#status && reason === this.#reason) return;
    this.#status = status;
    this.#reason = reason;
    for (const listener of this.#listeners) listener(this.status);
  }

  #clearTimer() {
    if (this.#timer !== null) this.#deps.timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(ms) {
    this.#clearTimer();
    const runId = this.#runId;
    this.#timer = this.#deps.timers.setTimeout(() => {
      this.#timer = null;
      if (runId === this.#runId) void this.#pump();
    }, ms);
    this.#timer?.unref?.();
  }

  // --- control -----------------------------------------------------------------------------------------------------

  /** The panel opened (or the session started): begin to serve the worker. Without a transport the state is `unavailable`. */
  start() {
    this.#runId++;
    this.#failures = 0;
    this.#busyTries = 0;
    this.#batchSize = this.#options.batchSize;
    if (!this.#deps.transport) {
      this.#set('unavailable', 'no-transport');
      return;
    }
    this.#set('idle');
    this.#schedule(0);
  }

  /** The panel closed, the project was replaced: nothing is sent any more; answers in flight are dropped. */
  stop() {
    this.#runId++;
    this.#clearTimer();
    this.#set('stopped');
  }

  /** New forms may be waiting (a scene was indexed, a detector asked): look soon. */
  notify() {
    if (this.#status === 'stopped' || this.#status === 'working' || this.#status === 'unavailable') return;
    this.#schedule(0);
  }

  /** The user is typing or another live work is going on: wait for a quiet moment. */
  noteActivity() {
    this.#lastActivity = this.#deps.now();
  }

  /** Try again at once after `unavailable` (for example after the restart of the language service). */
  retry() {
    if (this.#status !== 'unavailable' || !this.#deps.transport) return;
    this.#failures = 0;
    this.#runId++;
    this.#set('idle');
    this.#schedule(0);
  }

  /** Stops, and tells the worker to give the readings back; the next `start` announces the bridge again. */
  async release() {
    this.stop();
    const epoch = this.#deps.getEpoch();
    this.#attachedEpoch = 0;
    if (epoch) await this.#announce(epoch, { state: 'unavailable', reason: 'released' });
  }

  /** Resolves when no request is running (for tests and orderly shutdown). */
  async whenSettled() {
    while (this.#running) await new Promise((resolve) => this.#deps.timers.setTimeout(resolve, 0));
  }

  // --- the pump ----------------------------------------------------------------------------------------------------

  async #announce(epoch, bridge) {
    try {
      return await this.#deps.send('analysis:pending-forms', { epoch, limit: 1, bridge });
    } catch {
      // The lane is gone or busy; the service rebuilds the session and the next round announces again.
      return null;
    }
  }

  async #fail(epoch, kind, runId) {
    this.#failures++;
    this.#totals.failures++;
    if (this.#failures < this.#options.failuresBeforeUnavailable && kind !== TRANSPORT_ERROR.INVALID) {
      this.#set('waiting', kind);
      this.#schedule(this.#options.busyDelaysMs[Math.min(this.#failures, this.#options.busyDelaysMs.length) - 1]);
      return;
    }
    this.#set('unavailable', kind);
    this.#attachedEpoch = 0;
    await this.#announce(epoch, { state: 'unavailable', reason: kind });
    if (runId === this.#runId && kind !== TRANSPORT_ERROR.INVALID) this.#schedule(this.#options.retryMs);
  }

  async #withTimeout(operation) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = this.#deps.timers.setTimeout(() => reject(new Error('TIMEOUT')), this.#options.timeoutMs);
    });
    try {
      return await Promise.race([operation, timeout]);
    } finally {
      this.#deps.timers.clearTimeout(timer);
    }
  }

  async #pump() {
    if (this.#running) {
      this.#again = true;
      return;
    }
    this.#running = true;
    const runId = this.#runId;
    try {
      while (runId === this.#runId) {
        const epoch = this.#deps.getEpoch();
        if (!this.#deps.isActive() || !epoch) {
          this.#set('idle');
          return this.#schedule(this.#options.idlePollMs);
        }
        const quiet = this.#deps.now() - this.#lastActivity;
        if (quiet < this.#options.quietMs) return this.#schedule(this.#options.quietMs - quiet);
        if (!(await this.#step(epoch, runId))) return;
      }
    } finally {
      this.#running = false;
      if (this.#again) {
        this.#again = false;
        this.#schedule(0);
      }
    }
  }

  /** Tells the worker that the bridge works (or why not), once per epoch. @returns {Promise<boolean>} the worker has a session */
  async #attach(epoch, runId) {
    let probe;
    try {
      probe = await this.#withTimeout(this.#deps.transport.probe());
    } catch (error) {
      await this.#fail(epoch, classifyTransportError(error), runId);
      return false;
    }
    if (runId !== this.#runId) return false;
    if (!probe.ready) {
      const reason = probe.reason ?? 'not-ready';
      this.#set('unavailable', reason);
      await this.#announce(epoch, { state: 'unavailable', reason });
      if (runId === this.#runId) this.#schedule(this.#options.retryMs);
      return false;
    }
    const answer = await this.#announce(epoch, { state: 'ready' });
    if (runId !== this.#runId) return false;
    if (answer?.status !== 'current') {
      this.#set('idle', 'no-session');
      this.#schedule(this.#options.idlePollMs);
      return false;
    }
    this.#attachedEpoch = epoch;
    return true;
  }

  /** One round: attach, fetch the waiting forms, check the utility, ask, hand the answers back. @returns {Promise<boolean>} go on at once */
  async #step(epoch, runId) {
    if (this.#attachedEpoch !== epoch && !(await this.#attach(epoch, runId))) return false;
    let pending;
    try {
      pending = await this.#deps.send('analysis:pending-forms', { epoch, limit: this.#batchSize });
    } catch {
      this.#set('waiting', 'lane');
      this.#schedule(this.#options.busyDelaysMs[0]);
      return false;
    }
    if (runId !== this.#runId) return false;
    if (pending?.status === 'unsupported') {
      this.#set('unavailable', 'worker-unsupported');
      return false;
    }
    if (pending?.status !== 'current') {
      this.#attachedEpoch = 0;
      this.#set('idle', 'no-session');
      this.#schedule(this.#options.idlePollMs);
      return false;
    }
    const batch = batchForms(pending.forms ?? [])[0];
    if (!batch) {
      this.#report(pending.readings);
      this.#failures = 0;
      this.#set('idle');
      this.#schedule(this.#options.idlePollMs);
      return false;
    }
    // Forms wait. Ask the utility only when it has nothing else to do (the live check comes first).
    let probe;
    try {
      probe = await this.#withTimeout(this.#deps.transport.probe());
    } catch (error) {
      await this.#fail(epoch, classifyTransportError(error), runId);
      return false;
    }
    if (runId !== this.#runId) return false;
    if (!probe.ready) {
      this.#set('unavailable', probe.reason ?? 'not-ready');
      this.#attachedEpoch = 0;
      await this.#announce(epoch, { state: 'unavailable', reason: probe.reason ?? 'not-ready' });
      if (runId === this.#runId) this.#schedule(this.#options.retryMs);
      return false;
    }
    if (probe.idle === false || this.#deps.isBusy()) {
      this.#totals.skippedBusy++;
      const delays = this.#options.busyDelaysMs;
      this.#set('waiting', 'busy');
      this.#schedule(delays[Math.min(this.#busyTries++, delays.length - 1)]);
      return false;
    }
    this.#busyTries = 0;
    this.#set('working');
    return this.#ask(epoch, runId, batch);
  }

  async #ask(epoch, runId, batch) {
    const { transport, send } = this.#deps;
    const request = buildFormsRequest({
      forms: batch,
      requestId: `forms-${++this.#requestNumber}`,
      owner: this.#deps.getOwner(),
      language: this.#deps.getLanguage(),
      deadlineMs: this.#options.deadlineMs,
    });
    let response;
    try {
      this.#totals.requests++;
      response = await this.#withTimeout(transport.context(request));
    } catch (error) {
      await this.#fail(epoch, classifyTransportError(error), runId);
      return false;
    }
    if (runId !== this.#runId || this.#deps.getEpoch() !== epoch) return runId === this.#runId;
    const mapped = entriesFromContextResponse(batch, response);
    if (!mapped.ok) {
      if (mapped.status === 'budget-limited' && this.#batchSize > 1) {
        this.#batchSize = Math.max(1, Math.floor(this.#batchSize / 2));
        return true;
      }
      if (mapped.status === 'unsupported' && mapped.reason === 'language') {
        const entries = batch.map((item) => ({ ...item, status: 'unsupported' }));
        await send('analysis:set-forms', { epoch, entries, bridge: { state: 'ready' } }).catch(() => undefined);
        return runId === this.#runId;
      }
      await this.#fail(epoch, mapped.status === 'invalid' ? TRANSPORT_ERROR.INVALID : mapped.reason, runId);
      return false;
    }
    this.#failures = 0;
    this.#totals.forms += mapped.entries.length;
    let answer;
    try {
      answer = await send('analysis:set-forms', {
        epoch,
        entries: mapped.entries,
        bridge: { state: 'ready', revision: mapped.revision },
      });
    } catch {
      this.#set('waiting', 'lane');
      this.#schedule(this.#options.busyDelaysMs[0]);
      return false;
    }
    if (runId !== this.#runId) return false;
    if (answer?.status !== 'current') {
      this.#set('idle', 'no-session');
      this.#schedule(this.#options.idlePollMs);
      return false;
    }
    this.#report(answer.readings);
    // More forms wait: hand control back to the event loop first, then re-check quiet time and idle state in the next round.
    if ((answer.remaining ?? 0) > 0) {
      this.#schedule(0);
      return false;
    }
    this.#set('idle');
    this.#schedule(this.#options.idlePollMs);
    return false;
  }
}
