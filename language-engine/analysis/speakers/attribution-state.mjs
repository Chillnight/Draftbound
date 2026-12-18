// What the host holds of the answers of `analysis:speakers` (package M3-1): the newest result of each scene, and never an older one over a
// newer one. A result is kept per scene with the `seq` of its request and the hash of the text it was computed from. An answer replaces
// the held result of a scene only when
//   - its epoch is not older than the epoch of the held results (a newer epoch drops everything held: another session),
//   - its `seq` is not smaller than the `seq` of the held result nor than the floor that `invalidate` set for the scene, and
//   - its `contentHash` is the hash of the scene now (`currentHashOf`; a scene that changed while the request ran is not taken).
// Nothing here keeps text; a result is a list of small records. The number of held scenes is bounded by `retain`, which the host calls
// with the ids of the scenes of the project (a removed scene is dropped). Pure state, no clock.

export class AttributionState {
  #epoch = 0;
  #held = new Map();
  #floors = new Map();

  /**
   * The held result of a scene: `{ seq, contentHash, inputRevision, unclassifiedWords, spans, staleAssignments, unplacedAssignments }`
   * or `undefined` (`unclassifiedWords` and the words of the spans: package M3-4).
   */
  get(sceneId) {
    return this.#held.get(sceneId);
  }

  get size() {
    return this.#held.size;
  }

  /**
   * Takes an answer into the held results.
   * @param {{status:string, epoch:number, seq:number, inputRevision:string, scenes:{sceneId:string, contentHash:string}[]}} answer
   * @param {(sceneId:string)=>(string|undefined)} currentHashOf the hash of the text of a scene now (`undefined`: the scene is gone)
   * @returns {{taken:string[], ignored:string[]}} the scenes that were taken and those that were not
   */
  accept(answer, currentHashOf) {
    const none = { taken: [], ignored: [] };
    if (answer?.status !== 'current' || !Number.isSafeInteger(answer.epoch) || answer.epoch < this.#epoch) return none;
    if (answer.epoch > this.#epoch) {
      this.#held.clear();
      this.#floors.clear();
      this.#epoch = answer.epoch;
    }
    const result = { taken: [], ignored: [] };
    for (const scene of answer.scenes) {
      const held = this.#held.get(scene.sceneId);
      const current = currentHashOf(scene.sceneId) === scene.contentHash;
      const floor = Math.max(held?.seq ?? 0, this.#floors.get(scene.sceneId) ?? 0);
      if (!current || floor > answer.seq) {
        result.ignored.push(scene.sceneId);
        continue;
      }
      this.#held.set(scene.sceneId, {
        seq: answer.seq,
        contentHash: scene.contentHash,
        inputRevision: answer.inputRevision,
        unclassifiedWords: scene.unclassifiedWords,
        spans: scene.spans,
        staleAssignments: scene.staleAssignments,
        unplacedAssignments: scene.unplacedAssignments,
      });
      result.taken.push(scene.sceneId);
    }
    return result;
  }

  /**
   * Drops the result of a scene (its text or its assignments changed). An answer of a request older than `seq` (the number of the request
   * that asks again) is not taken for this scene any more, however late it arrives.
   */
  invalidate(sceneId, seq = 0) {
    this.#held.delete(sceneId);
    this.#floors.set(sceneId, Math.max(seq, this.#floors.get(sceneId) ?? 0));
  }

  /** Keeps only the scenes in `sceneIds`. */
  retain(sceneIds) {
    const keep = new Set(sceneIds);
    for (const id of [...this.#held.keys()]) if (!keep.has(id)) this.#held.delete(id);
    for (const id of [...this.#floors.keys()]) if (!keep.has(id)) this.#floors.delete(id);
  }

  clear() {
    this.#held.clear();
    this.#floors.clear();
    this.#epoch = 0;
  }
}
