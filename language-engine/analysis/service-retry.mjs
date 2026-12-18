// The automatic retry of the analysis service after a failed delivery (split out of service.mjs). The retry fires after
// `delayMs`; if the host says it may not retry now (the manuscript view is not shown, decision H7) the retry is held and
// `resume()` runs it when the host allows it again. A held retry never keeps a timer alive.

export class RetryScheduler {
  #timers;
  #delayMs;
  #canRetry;
  #run;
  #timer = null;
  #held = false;

  /**
   * @param {object} deps
   * @param {{setTimeout:Function, clearTimeout:Function}} deps.timers
   * @param {number} deps.delayMs
   * @param {()=>boolean} deps.canRetry
   * @param {()=>void} deps.run starts the retry
   */
  constructor({ timers, delayMs, canRetry, run }) {
    this.#timers = timers;
    this.#delayMs = delayMs;
    this.#canRetry = canRetry;
    this.#run = run;
  }

  /** A retry is waiting for its time or for permission. */
  get waiting() {
    return this.#timer !== null || this.#held;
  }

  schedule() {
    if (this.#timer !== null || this.#held) return;
    this.#timer = this.#timers.setTimeout(() => {
      this.#timer = null;
      if (this.#canRetry()) this.#run();
      else this.#held = true;
    }, this.#delayMs);
    this.#timer?.unref?.(); // a pending retry never keeps a process alive
  }

  clear() {
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
    this.#held = false;
  }

  /** The host allows retrying again: a held retry runs now. @returns {boolean} whether one was held */
  resume() {
    if (!this.#held) return false;
    this.#held = false;
    this.#run();
    return true;
  }
}
