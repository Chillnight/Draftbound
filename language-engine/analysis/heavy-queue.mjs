// The queue of the heavy runs of a session (word groups, clusters, hints), split out of lists.mjs. The runs go one after the
// other, so two heavy runs never hold their tables at the same time, and before a run of one family starts, the cached results
// of the other families are dropped, so no earlier result stays on the heap next to the tables of the next run (round 3 of the
// integration). Dropped results are computed again when asked for, with the same outcome.

export class HeavyQueue {
  #tail = Promise.resolve();
  #heavy = new Map();

  /** A heavy family names the function that drops what it keeps between runs (its cached results). */
  register(kind, release) {
    this.#heavy.set(kind, release);
  }

  #releaseOthers(kind) {
    if (kind === undefined) return;
    for (const [other, release] of this.#heavy) if (other !== kind) release();
  }

  /**
   * Runs the task after the runs queued before it. The task must not reject (a rejection is not passed on to the next run).
   * @template T @param {()=>Promise<T>|T} task @param {string} [kind] the family of the run @returns {Promise<T>}
   */
  serial(task, kind) {
    const result = this.#tail.then(() => {
      this.#releaseOthers(kind);
      return task();
    });
    this.#tail = result.catch(() => {});
    return result;
  }
}
