// The store of the style compass (package M2-S): the stored field, read and written through an access that the host binds to one
// project. Every change reads the field again, changes a copy, validates it strictly and writes it back as a whole; the store
// writes nothing else and nothing at all while the field is locked (invalid, or from a newer version). Time never enters: ids and
// order come from the counter of the field.

import { deriveCandidates } from './candidates.mjs';
import {
  COMPASS_LIMITS,
  defaultStyleCompass,
  readCompassField,
  validatePreference,
  validateStyleCompass,
} from './schema.mjs';
import { learnFrom } from './signals.mjs';

export class CompassLockedError extends Error {
  constructor(reason) {
    super(`E_COMPASS_LOCKED:${reason}`);
    this.name = 'CompassLockedError';
    this.reason = reason;
  }
}

/** Two preferences are the same one when they say the same thing; a new one replaces the old one. */
const sameThing = (a, b) =>
  a.kind === b.kind &&
  (a.kind === 'tolerate'
    ? a.key === b.key
    : a.kind === 'replace'
      ? a.key === b.key && a.to === b.to
      : a.metricId === b.metricId && a.register === b.register);

export class StyleCompassStore {
  #access;
  #onError;
  #listeners = new Set();
  #cache = { raw: Symbol('none'), state: null };

  /** @param {{access:{read:()=>unknown, write:(value:object)=>void}, onError?:(error:unknown)=>void}} options */
  constructor({ access, onError = () => {} }) {
    this.#access = access;
    this.#onError = onError;
  }

  /** @returns {{state:'absent'|'ok'|'locked', value?:object, reason?:string, raw?:unknown}} */
  get state() {
    const raw = this.#access.read();
    if (this.#cache.raw !== raw || this.#cache.state === null) this.#cache = { raw, state: readCompassField(raw) };
    return this.#cache.state;
  }

  get isLocked() {
    return this.state.state === 'locked';
  }

  /** A copy of the validated field (the empty compass for a project without it). Throws while locked. */
  value() {
    const { state, value, reason } = this.state;
    if (state === 'locked') throw new CompassLockedError(reason);
    return structuredClone(value);
  }

  candidates() {
    return this.isLocked ? [] : deriveCandidates(this.state.value);
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify() {
    for (const listener of this.#listeners) listener(this.state);
  }

  /** Changes a copy, validates it, stores it as a whole. The result is the new field. */
  #commit(change) {
    const draft = this.value();
    const result = change(draft);
    const next = validateStyleCompass(draft);
    this.#access.write(next);
    this.#notify();
    return result;
  }

  #nextId(draft, prefix) {
    const id = `${prefix}-${draft.nextSeq}`;
    draft.nextSeq += 1;
    return id;
  }

  /**
   * A learning event of the panel (`{source:'review-decision', decision}` or `{source:'alternative-adopted', ...}`). Anything else
   * is not a signal and changes nothing. A failure to store is reported and never thrown into the gesture of the author.
   * @returns {boolean} whether a signal was recorded
   */
  learn(event) {
    const signal = learnFrom(event);
    if (!signal || this.isLocked) return false;
    // The same decision on the same place says nothing new: one signal per kind, key and scene.
    const known = this.state.value.signals.some(
      (s) => s.kind === signal.kind && s.key === signal.key && s.to === signal.to && s.sceneId === signal.sceneId
    );
    if (known) return false;
    try {
      this.#commit((draft) => {
        const seq = draft.nextSeq;
        const id = this.#nextId(draft, 's');
        // The log is bounded: when it is full the oldest signal makes room (a signal is evidence, not a decision).
        if (draft.signals.length >= COMPASS_LIMITS.signals) draft.signals.shift();
        draft.signals.push({ id, ...signal, seq });
      });
      return true;
    } catch (error) {
      this.#onError(error);
      return false;
    }
  }

  /** A preference the author states. A preference that says the same thing replaces the earlier one. */
  addPreference(input, from) {
    return this.#commit((draft) => {
      const { id: _ignored, ...rest } = input;
      const preference = validatePreference({ ...rest, id: 'p-1', ...(from ? { from } : {}) });
      preference.id = this.#nextId(draft, 'p');
      draft.preferences = draft.preferences.filter((existing) => !sameThing(existing, preference));
      draft.preferences.push(preference);
      return preference;
    });
  }

  /** Changes the range or the note of a preference; its identity stays. */
  updatePreference(id, patch) {
    return this.#commit((draft) => {
      const found = draft.preferences.find((preference) => preference.id === id);
      if (!found) return false;
      Object.assign(found, patch);
      return true;
    });
  }

  removePreference(id) {
    return this.#commit((draft) => {
      const before = draft.preferences.length;
      draft.preferences = draft.preferences.filter((preference) => preference.id !== id);
      return draft.preferences.length < before;
    });
  }

  addException(input) {
    return this.#commit((draft) => {
      const exception = { ...input, id: this.#nextId(draft, 'e') };
      draft.exceptions.push(exception);
      return exception;
    });
  }

  removeException(id) {
    return this.#commit((draft) => {
      const before = draft.exceptions.length;
      draft.exceptions = draft.exceptions.filter((exception) => exception.id !== id);
      return draft.exceptions.length < before;
    });
  }

  /**
   * The author confirms a candidate: it becomes a preference that remembers where it came from. A candidate of a range needs the
   * range (`{min, max}`) the panel computed. Nothing changes before this call.
   */
  confirmCandidate(candidateKey, { min, max } = {}) {
    const candidate = this.candidates().find((entry) => entry.candidateKey === candidateKey);
    if (!candidate) return null;
    const preference =
      candidate.kind === 'widen'
        ? { kind: 'range', metricId: candidate.metricId, register: candidate.register, min, max }
        : candidate.kind === 'replace'
          ? { kind: 'replace', key: candidate.key, to: candidate.to }
          : { kind: 'tolerate', key: candidate.key };
    return this.addPreference(preference, candidateKey);
  }

  dismissCandidate(candidateKey) {
    return this.#commit((draft) => {
      if (!draft.dismissed.includes(candidateKey)) draft.dismissed.push(candidateKey);
    });
  }

  /** A dismissed candidate may come back when the author asks for it. */
  restoreDismissed(candidateKey) {
    return this.#commit((draft) => {
      draft.dismissed = draft.dismissed.filter((key) => key !== candidateKey);
    });
  }

  /** Deletes all of the compass (also a locked one: this is the way out); the raw value can be exported first. */
  reset() {
    this.#access.write(defaultStyleCompass());
    this.#notify();
  }

  /** Imports preferences (already validated by `parseCompassExport`): ids are new, the origin of a candidate is dropped. */
  importPreferences(preferences) {
    return this.#commit((draft) => {
      for (const input of preferences) {
        const { id: _id, from: _from, ...rest } = input;
        const preference = validatePreference({ ...rest, id: 'p-1' });
        preference.id = this.#nextId(draft, 'p');
        draft.preferences = draft.preferences.filter((existing) => !sameThing(existing, preference));
        draft.preferences.push(preference);
      }
      return preferences.length;
    });
  }
}
