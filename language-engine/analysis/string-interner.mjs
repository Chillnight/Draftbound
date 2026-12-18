// Maps folded word forms to small integers. Bounded in entries and bytes: a full table raises
// `InternerFullError` and the caller reports `budget-limited`; nothing is dropped silently.

export class InternerFullError extends Error {
  constructor() {
    super('E_ANALYSIS_BUDGET:forms');
    this.name = 'InternerFullError';
    this.code = 'E_ANALYSIS_BUDGET';
  }
}

const ENTRY_OVERHEAD_BYTES = 56;

/**
 * A copy of a string that shares no characters with a longer one. V8 keeps a part of 13 or more characters that was cut out of
 * a string (`slice`, a match of a regular expression) as a view into the whole string, and the whole string stays alive as long
 * as the part does: a store that kept the form of a word as its key kept every old version of the text of an edited scene (about
 * 20 KiB for each change, package M2-1, Nacharbeit 6). A short string is its own copy already.
 * @param {string} text
 */
export function ownString(text) {
  return text.length < 13 ? text : ` ${text}`.slice(1);
}

export class StringInterner {
  #ids = new Map();
  #strings = [''];
  #bytes = 0;
  #maxEntries;
  #maxBytes;

  /** @param {{maxEntries?:number, maxBytes?:number}} [limits] */
  constructor({ maxEntries = 2_000_000, maxBytes = 64 * 1024 * 1024 } = {}) {
    this.#maxEntries = maxEntries;
    this.#maxBytes = maxBytes;
  }

  /** Id (>= 1) of a string; assigns the next id for a new string. */
  intern(form) {
    const known = this.#ids.get(form);
    if (known !== undefined) return known;
    const cost = form.length * 2 + ENTRY_OVERHEAD_BYTES;
    if (this.#strings.length > this.#maxEntries || this.#bytes + cost > this.#maxBytes) throw new InternerFullError();
    const id = this.#strings.length;
    const own = ownString(form);
    this.#strings.push(own);
    this.#ids.set(own, id);
    this.#bytes += cost;
    return id;
  }

  /** Id of a known string, or 0. Never adds. */
  lookup(form) {
    return this.#ids.get(form) ?? 0;
  }

  /** @param {number} id */
  get(id) {
    return this.#strings[id] ?? '';
  }

  /** Number of ids in use plus one (ids run 1..size-1). */
  get size() {
    return this.#strings.length;
  }

  get bytes() {
    return this.#bytes;
  }

  clear() {
    this.#ids.clear();
    this.#strings = [''];
    this.#bytes = 0;
  }
}
