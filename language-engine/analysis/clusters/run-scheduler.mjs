// Single-flight runs for the heavy answers of a session (clusters, hints). A question starts a run when none with its key
// exists, waits for it a short while (`waitMs`) and otherwise answers "updating"; the client asks again with a back-off.
// All runs go through one queue: the queue of the word group runs of the session (`serial`, M1-A), so two heavy runs never
// hold their tables at the same time. There is no replacement queue: without `serial` the scheduler refuses to start
// (a second queue would let the heavy runs overlap again without any sign).

import { AnalysisContractError } from '../contracts.mjs';
import { SliceCancelled } from '../slicing.mjs';

const MAX_QUEUED_RUNS = 4;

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

/**
 * What a run is told: `cancelled` becomes true when the run is no longer wanted, `progress` is read by the questions.
 * @typedef {{cancelled:boolean, started:boolean, progress:{done:number,total:number}}} RunState
 */

export class RunScheduler {
  #runs = new Map();
  #serial;
  #waitMs;

  /** @param {{serial:(task:()=>Promise<any>, kind?:string)=>Promise<any>, waitMs?:number}} options  serial: the queue of the session */
  constructor({ serial, waitMs = 25 }) {
    if (typeof serial !== 'function') throw new AnalysisContractError('provider.serial');
    this.#serial = serial;
    this.#waitMs = waitMs;
  }

  get runs() {
    return this.#runs.size;
  }

  /**
   * @param {string} runKey identity of the run (revision, scope, wanted parts)
   * @param {(run:RunState)=>Promise<void>} task fills the caches of its owner; never needs to catch cancellation
   * @param {string} [kind] the heavy family of the run; the cached results of the other families are dropped before it starts
   * @returns {Promise<{done:true, value:any}|{updating:true, progress:object}|{failed:{status:string, reason:string}}>}
   */
  async request(runKey, task, kind) {
    let run = this.#runs.get(runKey);
    if (!run) {
      const waiting = [...this.#runs.entries()].filter(([, other]) => !other.started);
      if (waiting.length >= MAX_QUEUED_RUNS) {
        waiting[0][1].cancelled = true;
        this.#runs.delete(waiting[0][0]);
      }
      const state = { cancelled: false, started: false, progress: { done: 0, total: 1 } };
      state.promise = this.#enqueue(() => this.#execute(runKey, state, task), kind);
      this.#runs.set(runKey, state);
      run = state;
    }
    const raced = await raceWithTimeout(run.promise, this.#waitMs);
    if (raced.waiting || raced.cancelled) return { updating: true, progress: run.progress };
    return raced;
  }

  #enqueue(job, kind) {
    return this.#serial(job, kind);
  }

  /** One run. Never rejects: an error becomes a status. */
  async #execute(runKey, run, task) {
    if (run.cancelled) return { cancelled: true };
    run.started = true;
    try {
      // The result of the task goes to the waiting questions directly: the caches may already have been dropped by the next heavy run.
      const value = await task(run);
      return run.cancelled ? { cancelled: true } : { done: true, value };
    } catch (error) {
      if (error instanceof SliceCancelled) return { cancelled: true };
      return { failed: { status: 'unavailable', reason: 'internal-error' } };
    } finally {
      if (this.#runs.get(runKey) === run) this.#runs.delete(runKey);
    }
  }
}
