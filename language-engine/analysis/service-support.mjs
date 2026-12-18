// Small parts of the analysis service: how rejections of the job rim are told apart, the default timers, and the bound on
// the number of own jobs that are open at the same time.

/**
 * Kind of a rejection of the job rim (`author-jobs.mjs`). Only a real loss starts a rebuild (N1).
 * @returns {'invalid'|'busy'|'closed'|'lost'}
 */
export function classifyRejection(error) {
  const message = String(error?.message ?? error);
  if (message.startsWith('E_ANALYSIS_INVALID')) return 'invalid';
  if (/queue is busy/i.test(message)) return 'busy';
  if (/jobs (?:are )?closed|workers are unavailable/i.test(message)) return 'closed';
  return 'lost';
}

/**
 * Dependencies and options of the service. Options: debounceMs, largeSceneDebounceMs, maxOwnJobs, busyRetryMs, busyMaxTries,
 * retryMs (automatic retry after a failed delivery), canRetry (false: the retry waits for `resumeRetry()`, H7), rebuildBackoffMs,
 * pollMs, yieldFn.
 * @typedef {{port:{send:(type:string, payload:object)=>Promise<any>}, synchronizer:import('./scene-sync.mjs').SceneSynchronizer,
 *   timers?:{setTimeout:Function, clearTimeout:Function}, debounceMs?:number, largeSceneDebounceMs?:number, maxOwnJobs?:number,
 *   busyRetryMs?:number, busyMaxTries?:number, retryMs?:number, canRetry?:()=>boolean, rebuildBackoffMs?:number[],
 *   pollMs?:number[], yieldFn?:()=>Promise<void>}} ServiceDeps
 */

export const defaultTimers = () => ({
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
});

/** At most `max` holders at the same time; the others wait in order. `clear()` lets the waiting ones go (they check the epoch). */
export class JobSlots {
  #max;
  #active = 0;
  #waiting = [];

  constructor(max) {
    this.#max = max;
  }

  acquire() {
    if (this.#active < this.#max) {
      this.#active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  release() {
    const next = this.#waiting.shift();
    if (next) next();
    else this.#active -= 1;
  }

  clear() {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const resolve of waiting) {
      this.#active += 1;
      resolve();
    }
  }
}
