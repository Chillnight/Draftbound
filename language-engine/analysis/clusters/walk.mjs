// A resumable walk over the words of several scene views: the collection passes of the strategies work in slices of a
// fixed number of words (never time), so results never depend on speed and the worker stays responsive.

export class ViewWalk {
  #views;
  #v = 0;
  #i = 0;
  seen = 0;

  /** @param {{index:{count:number}}[]} views */
  constructor(views) {
    this.#views = views;
  }

  /**
   * Calls `onWord(view, v, i)` for up to `budget` words.
   * @returns {boolean} true when every word has been visited
   */
  step(budget, onWord) {
    let processed = 0;
    while (this.#v < this.#views.length && processed < budget) {
      const view = this.#views[this.#v];
      const last = view.index.count;
      while (this.#i < last && processed < budget) {
        onWord(view, this.#v, this.#i++);
        processed++;
      }
      if (this.#i >= last) {
        this.#v++;
        this.#i = 0;
      }
    }
    this.seen += processed;
    return this.#v >= this.#views.length;
  }
}
