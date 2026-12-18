// A counting table for non-negative integer keys below 2^53, in typed arrays (open addressing, linear probing). It replaces a
// `Map<number, number>` for the word group counts: a Map keeps a boxed number and a table entry per key (tens of bytes), this
// table needs 12 bytes per slot (16 with scene tracking) and grows by doubling at a load of 0.6. No clock, no randomness: the
// same keys give the same counts and the same slot order for the same insertion order.

const MAX_LOAD = 0.6;
const HIGH = 4294967296;

function slotOf(key, mask) {
  const low = key >>> 0;
  const high = Math.floor(key / HIGH) >>> 0;
  let h = Math.imul(low ^ Math.imul(high, 0x85ebca6b), 0x9e3779b1);
  h ^= h >>> 15;
  return (Math.imul(h, 0x2c1b3c6d) >>> 0) & mask;
}

export class CountTable {
  #keys; // key + 1, 0 = empty slot
  #counts;
  #lastGroup; // with scene tracking: group number + 1 of the last count, 0 = none
  #groups; // with scene tracking: number of different groups (scenes) that counted the key
  #mask;
  #size = 0;
  #track;

  /** @param {{expected?:number, trackGroups?:boolean}} [options] expected: number of keys to expect, to avoid growing */
  constructor({ expected = 1024, trackGroups = false } = {}) {
    this.#track = trackGroups;
    this.#allocate(Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, expected) / MAX_LOAD))));
  }

  #allocate(capacity) {
    this.#keys = new Float64Array(capacity);
    this.#counts = new Uint32Array(capacity);
    if (this.#track) {
      this.#lastGroup = new Uint32Array(capacity);
      this.#groups = new Uint32Array(capacity);
    }
    this.#mask = capacity - 1;
  }

  get size() {
    return this.#size;
  }

  get capacity() {
    return this.#keys.length;
  }

  /** Bytes held by the arrays. */
  get bytes() {
    return this.#keys.byteLength + this.#counts.byteLength + (this.#track ? this.#lastGroup.byteLength * 2 : 0);
  }

  #grow() {
    const keys = this.#keys;
    const counts = this.#counts;
    const lastGroup = this.#lastGroup;
    const groups = this.#groups;
    this.#allocate(keys.length * 2);
    for (let slot = 0; slot < keys.length; slot++) {
      if (keys[slot] === 0) continue;
      let target = slotOf(keys[slot] - 1, this.#mask);
      while (this.#keys[target] !== 0) target = (target + 1) & this.#mask;
      this.#keys[target] = keys[slot];
      this.#counts[target] = counts[slot];
      if (this.#track) {
        this.#lastGroup[target] = lastGroup[slot];
        this.#groups[target] = groups[slot];
      }
    }
  }

  /**
   * Counts one occurrence of the key.
   * @param {number} key
   * @param {number} [group] with tracking: the number of the scene; a key counts each group once in `groupsAt`
   * @returns {number} the count of the key now
   */
  add(key, group = 0) {
    if ((this.#size + 1) / this.#keys.length > MAX_LOAD) this.#grow();
    const stored = key + 1;
    let slot = slotOf(key, this.#mask);
    while (this.#keys[slot] !== 0 && this.#keys[slot] !== stored) slot = (slot + 1) & this.#mask;
    if (this.#keys[slot] === 0) {
      this.#keys[slot] = stored;
      this.#size++;
    }
    if (this.#track && this.#lastGroup[slot] !== group + 1) {
      this.#lastGroup[slot] = group + 1;
      this.#groups[slot]++;
    }
    return ++this.#counts[slot];
  }

  /** The count of the key (0 when absent). */
  get(key) {
    const stored = key + 1;
    let slot = slotOf(key, this.#mask);
    while (this.#keys[slot] !== 0) {
      if (this.#keys[slot] === stored) return this.#counts[slot];
      slot = (slot + 1) & this.#mask;
    }
    return 0;
  }

  /** Calls `visit(key, count, groups)` for every key in slot order. */
  forEach(visit) {
    for (let slot = 0; slot < this.#keys.length; slot++) {
      if (this.#keys[slot] !== 0) visit(this.#keys[slot] - 1, this.#counts[slot], this.#track ? this.#groups[slot] : 0);
    }
  }
}
