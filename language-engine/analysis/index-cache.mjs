// Index cache: one entry per scene (architecture 3.2). A newer version replaces the older one; there is no key with a
// moving generation. Bounded in entries and bytes. A new entry that does not fit is refused (`stored: false`)
// instead of evicting another scene, because a missing scene would silently falsify every aggregate (N9).

/**
 * @typedef {Object} IndexCacheEntry
 * @property {string} sceneId @property {string} contentHash @property {number} indexVersion
 * @property {import('./token-index.mjs').TokenIndex} index @property {string} text @property {number} bytes
 */

export class IndexCache {
  #entries = new Map();
  #bytes = 0;
  #maxEntries;
  #maxBytes;

  /** @param {{maxEntries?:number, maxBytes?:number}} [limits] */
  constructor({ maxEntries = Number.MAX_SAFE_INTEGER, maxBytes = 120 * 1024 * 1024 } = {}) {
    this.#maxEntries = maxEntries;
    this.#maxBytes = maxBytes;
  }

  /** @param {string} sceneId @returns {IndexCacheEntry|undefined} */
  get(sceneId) {
    return this.#entries.get(sceneId);
  }

  /**
   * @param {IndexCacheEntry} entry
   * @returns {{stored:true}|{stored:false, reason:'entries'|'bytes'}}
   */
  set(entry) {
    const old = this.#entries.get(entry.sceneId);
    if (!old && this.#entries.size >= this.#maxEntries) return { stored: false, reason: 'entries' };
    if (this.#bytes - (old?.bytes ?? 0) + entry.bytes > this.#maxBytes) return { stored: false, reason: 'bytes' };
    this.#bytes += entry.bytes - (old?.bytes ?? 0);
    this.#entries.set(entry.sceneId, entry);
    return { stored: true };
  }

  /** Would an entry of this size fit in place of the current entry of the scene? */
  canHold(sceneId, bytes) {
    const old = this.#entries.get(sceneId);
    return this.#bytes - (old?.bytes ?? 0) + bytes <= this.#maxBytes;
  }

  delete(sceneId) {
    const old = this.#entries.get(sceneId);
    if (!old) return false;
    this.#bytes -= old.bytes;
    return this.#entries.delete(sceneId);
  }

  clear() {
    this.#entries.clear();
    this.#bytes = 0;
  }

  get size() {
    return this.#entries.size;
  }

  get bytes() {
    return this.#bytes;
  }

  get maxBytes() {
    return this.#maxBytes;
  }

  values() {
    return this.#entries.values();
  }
}
