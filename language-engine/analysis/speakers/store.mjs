// The store of the project field `authorSpeakers` (package M3-0a): the stored field, read and written through an access that the host
// binds to one project. Every change reads the field again, changes a copy, validates it strictly and writes it back as a whole. The
// store writes nothing else, and nothing at all while the field is locked (invalid, or from a newer version); the one way out of a
// locked field is `reset()`, after the raw value was exported with `exportRaw()`. Time never enters: ids come from the counter of the
// field. A change of a speaker is a decision of the author about one place; it is no learning signal of the style compass.

import { stableHash } from '../hash.mjs';
import { anchorKeyOf, resolveAssignment, storedAnchor, twinsOf } from './assignments.mjs';
import { SpeakersFieldError, defaultSpeakers, readSpeakersField, validateSpeakers } from './schema.mjs';

export const RAW_EXPORT_FORMAT = 'draftbound-speakers-raw';

export class SpeakersLockedError extends Error {
  constructor(reason) {
    super(`E_SPEAKERS_LOCKED:${reason}`);
    this.name = 'SpeakersLockedError';
    this.reason = reason;
  }
}

/**
 * The raw export of a field, exactly as it is stored (a field that cannot be read is exported as it is, so nothing is lost by a reset).
 * @param {unknown} raw
 * @returns {string}
 */
export const exportSpeakersRaw = (raw) => `${JSON.stringify({ format: RAW_EXPORT_FORMAT, raw }, null, 2)}\n`;

export class SpeakersStore {
  #access;
  #listeners = new Set();
  #cache = { raw: Symbol('none'), state: null };

  /** @param {{access:{read:()=>unknown, write:(value:object)=>void}}} options */
  constructor({ access }) {
    this.#access = access;
  }

  /** @returns {{state:'absent'|'ok'|'locked', value?:object, reason?:string, raw?:unknown}} */
  get state() {
    const raw = this.#access.read();
    if (this.#cache.raw !== raw || this.#cache.state === null) this.#cache = { raw, state: readSpeakersField(raw) };
    return this.#cache.state;
  }

  get isLocked() {
    return this.state.state === 'locked';
  }

  /** A copy of the validated field (the empty field for a project without it). Throws while locked. */
  value() {
    const { state, value, reason } = this.state;
    if (state === 'locked') throw new SpeakersLockedError(reason);
    return structuredClone(value);
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify() {
    for (const listener of this.#listeners) listener(this.state);
  }

  /** Changes a copy, validates it, stores it as a whole. The result is what `change` returns. */
  #commit(change) {
    const draft = this.value();
    const result = change(draft);
    this.#access.write(validateSpeakers(draft));
    this.#notify();
    return result;
  }

  #nextId(draft, prefix) {
    const id = `${prefix}-${draft.nextSeq}`;
    draft.nextSeq += 1;
    return id;
  }

  /**
   * The author sets the speaker of a place. The anchor is stored as it is (its five keys, never moved); an assignment for the same
   * place is replaced. Next to the anchor is stored how often quote and surroundings occur in the scene now (`twins`), so that the
   * assignment is stale, and never moves to another place, when an equal place is deleted or added later.
   * @param {object} anchor a content anchor (`captureAnchor`; `start` and `end` are not stored)
   * @param {{kind:'character', worldId:string}|{kind:'none'}|{kind:'other', label:string}} speaker
   * @param {string} sceneText the current text of the scene of the anchor; the anchor has to find its place in it
   * @returns {object} the new assignment
   */
  assign(anchor, speaker, sceneText) {
    const place = storedAnchor(anchor);
    const twins = twinsOf(sceneText, place);
    if (twins === null) throw new SpeakersFieldError('assignments.anchor');
    return this.#commit((draft) => {
      const key = anchorKeyOf(place);
      if (draft.assignments.some((entry) => entry.speaker.kind === 'written' && anchorKeyOf(entry.anchor) === key))
        throw new SpeakersFieldError('assignments.written');
      draft.assignments = draft.assignments.filter((entry) => anchorKeyOf(entry.anchor) !== key);
      const assignment = { id: this.#nextId(draft, 'a'), anchor: place, twins, speaker };
      draft.assignments.push(assignment);
      return assignment;
    });
  }

  /**
   * Exclude one current contribution. The existing anchor and twin count always have to match.
   * The length and fingerprint also detect edits beyond the 100-unit anchor of a long letter.
   * A previous assignment keeps its identity, order, original anchor and speaker for reversal.
   * @param {{place:object, quote:string, start:number, end:number, assignmentId:string|null}} row
   * @param {string} sceneText current text of the displayed scene
   */
  excludeWritten(row, sceneText) {
    const { place, quote, start, end, assignmentId } = row;
    if (!quote || sceneText.slice(start, end) !== quote) throw new SpeakersFieldError('assignments.anchor');
    return this.#commit((draft) => {
      const prior = assignmentId === null ? null : draft.assignments.find((entry) => entry.id === assignmentId);
      if (prior === undefined || prior?.speaker.kind === 'written') throw new SpeakersFieldError('assignments.written');
      const anchor = prior?.anchor ?? storedAnchor(place);
      const key = anchorKeyOf(anchor);
      if (!prior && draft.assignments.some((entry) => anchorKeyOf(entry.anchor) === key))
        throw new SpeakersFieldError('assignments.written');
      const twins = prior?.twins ?? twinsOf(sceneText, anchor);
      const resolved = resolveAssignment(sceneText, { anchor, twins });
      if (anchor.sceneId !== place.sceneId || !resolved.applies || resolved.start !== start || resolved.end > end)
        throw new SpeakersFieldError('assignments.anchor');
      const speaker = {
        kind: 'written', length: quote.length, fingerprint: stableHash(quote), previous: prior?.speaker ?? null,
      };
      if (prior) prior.speaker = speaker;
      else draft.assignments.push({ id: this.#nextId(draft, 'a'), anchor, twins, speaker });
    });
  }

  /** Restore just the written choice. Repeated clicks cannot delete a reinstated speaker. */
  restoreWritten(id) {
    if (!this.state.value?.assignments.some((entry) => entry.id === id && entry.speaker.kind === 'written')) return false;
    return this.#commit((draft) => {
      const index = draft.assignments.findIndex((entry) => entry.id === id && entry.speaker.kind === 'written');
      if (index < 0) return false;
      const entry = draft.assignments[index];
      if (entry.speaker.previous) entry.speaker = entry.speaker.previous;
      else draft.assignments.splice(index, 1);
      return true;
    });
  }

  /** Removes an assignment. @returns {boolean} whether there was one */
  unassign(id) {
    return this.#commit((draft) => {
      const before = draft.assignments.length;
      draft.assignments = draft.assignments.filter((entry) => entry.id !== id || entry.speaker.kind === 'written');
      return draft.assignments.length < before;
    });
  }

  /** The author's statement of the pronoun of a character of the world; `null` takes the statement back. */
  setPronoun(worldId, pronoun) {
    return this.#commit((draft) => {
      if (pronoun === null) delete draft.pronouns[worldId];
      else
        Object.defineProperty(draft.pronouns, worldId, {
          value: pronoun,
          enumerable: true,
          writable: true,
          configurable: true,
        });
    });
  }

  /**
   * Adds a phase of one figure over the chapters from `from` to `to` (`null`: to the end of the book). The host checks the chapters against
   * the chapter order first (`phase-model.mjs`); the store checks the form only.
   * @returns {object} the new phase
   */
  addPhase(worldId, label, from, to) {
    return this.#commit((draft) => {
      const phase = {
        id: this.#nextId(draft, 'ph'),
        worldId,
        label,
        from: { chapterId: from },
        to: to === null ? null : { chapterId: to },
      };
      draft.phases.push(phase);
      return phase;
    });
  }

  /** Renames a phase. @returns {boolean} whether there was such a phase */
  renamePhase(id, label) {
    return this.#commit((draft) => {
      const phase = draft.phases.find((entry) => entry.id === id);
      if (phase === undefined) return false;
      phase.label = label;
      return true;
    });
  }

  /** Gives a phase other chapters (`to` null: an open end). @returns {boolean} whether there was such a phase */
  setPhaseRange(id, from, to) {
    return this.#commit((draft) => {
      const phase = draft.phases.find((entry) => entry.id === id);
      if (phase === undefined) return false;
      phase.from = { chapterId: from };
      phase.to = to === null ? null : { chapterId: to };
      return true;
    });
  }

  /** Removes a phase. @returns {boolean} whether there was such a phase */
  removePhase(id) {
    return this.#commit((draft) => {
      const before = draft.phases.length;
      draft.phases = draft.phases.filter((entry) => entry.id !== id);
      return draft.phases.length < before;
    });
  }

  /** The raw export: the stored value of a locked field as it is, otherwise the validated field. */
  exportRaw() {
    const { state, value, raw } = this.state;
    return exportSpeakersRaw(state === 'locked' ? raw : value);
  }

  /** Deletes all of the field (also a locked one: this is the way out); the raw value can be exported first. */
  reset() {
    this.#access.write(defaultSpeakers());
    this.#notify();
  }
}
