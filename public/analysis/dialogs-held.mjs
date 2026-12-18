// The answers that the dialogue section holds (package M3-3): the most recent scenes keep their answer; the scene that falls out loses it; and no
// question asked before a change is taken for its scene again. The floor of `AttributionState.invalidate` does the last part: a number given
// to `invalidate` makes every question with a smaller number too old to be taken.

export class HeldScenes {
  #attribution;
  #limit;
  /** The scenes in order of use, most recent first. */
  #order = [];

  /**
   * @param {object} options
   * @param {{invalidate: (sceneId: string, floor: number) => void}} options.attribution the held answers
   * @param {number} options.limit how many scenes keep their answer
   */
  constructor({ attribution, limit }) {
    this.#attribution = attribution;
    this.#limit = limit;
  }

  /**
   * Marks a scene as used. The scene that falls out of the limit loses its answer.
   * @param {string} sceneId
   * @param {number} floor the number the next question carries
   */
  touch(sceneId, floor) {
    if (this.#order[0] === sceneId) return;
    this.#order = [sceneId, ...this.#order.filter((id) => id !== sceneId)];
    for (const evicted of this.#order.splice(this.#limit)) this.#attribution.invalidate(evicted, floor);
  }

  /**
   * Every scene of `sceneIds` loses its answer: no question asked before `floor` is taken for it any more.
   * @param {string[]} sceneIds
   * @param {number} floor
   */
  dropAll(sceneIds, floor) {
    for (const id of sceneIds) this.#attribution.invalidate(id, floor);
    this.#order = [];
  }

  /** Forgets the order (the section was released; the answers are cleared by their owner). */
  forget() {
    this.#order = [];
  }
}
