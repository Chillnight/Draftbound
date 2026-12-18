// The writes of the dialogue section (package M3-3): the assignment of a speaker to a contribution, the removal of an assignment, the pronoun of
// a figure, the raw export of the field and its reset. They go to the store of the project and nowhere else. A refused write names its reason in
// one word (the section says it in words); a locked field is reported to the model, which then shows its banner. Nothing here learns: an
// assignment changes the speaker and is no learning signal.

import { SpeakersFieldError } from '../../language-engine/analysis/speakers/schema.mjs';
import { SpeakersLockedError } from '../../language-engine/analysis/speakers/store.mjs';
import { PRONOUN_CHOICES, normalizeSpeaker, pronounRowsOf } from './dialogs-world.mjs';

export class DialogsWrites {
  #store;
  #directory;
  #characters;
  #current;
  #lock;
  #onError;

  /**
   * @param {object} options
   * @param {import('../../language-engine/analysis/speakers/store.mjs').SpeakersStore} options.store the speakers of the project
   * @param {()=>object} options.directory the scene directory of the panel
   * @param {()=>{id:string, title:string}[]} options.characters the figures of the project now
   * @param {()=>{sceneId: string|null, rows: {index:number, place:object}[]}} options.current the scene on screen and its contributions
   * @param {()=>void} options.lock shows the locked field when a write meets it
   * @param {(error:unknown)=>void} options.onError
   */
  constructor({ store, directory, characters, current, lock, onError }) {
    this.#store = store;
    this.#directory = directory;
    this.#characters = characters;
    this.#current = current;
    this.#lock = lock;
    this.#onError = onError;
  }

  /**
   * Assigns a speaker to a contribution. The place is the anchor of its span; an assignment on the same place replaces the earlier one.
   * @param {number} index
   * @param {{kind:'character', worldId:string}|{kind:'none'}|{kind:'other', label:string}} speaker
   * @returns {{ok:boolean, reason:string|null}}
   */
  assign(index, speaker) {
    const { sceneId, rows } = this.#current();
    const row = Number.isInteger(index) ? rows[index] : undefined;
    if (row === undefined) return { ok: false, reason: 'row' };
    if (row.speakerKind === 'written') return { ok: false, reason: 'written' };
    const choice = normalizeSpeaker(speaker, new Set(this.#characters().map((entry) => entry.id)));
    if (choice === null) return { ok: false, reason: 'speaker' };
    if (this.#store.isLocked) return this.#refused('locked');
    const text = this.#directory().textOf(sceneId);
    if (text === null) return { ok: false, reason: 'scene' };
    try {
      this.#store.assign(row.place, choice, text);
    } catch (error) {
      return { ok: false, reason: this.#reasonOf(error) };
    }
    return { ok: true, reason: null };
  }

  /** A delayed edit can change the scene before its new rows have arrived. */
  excludeWritten(row, shownText) {
    if (this.#store.isLocked) return this.#refused('locked');
    const text = this.#directory().textOf(this.#current().sceneId);
    if (text === null || text !== shownText) return { ok: false, reason: 'anchor' };
    try {
      this.#store.excludeWritten(row, text);
      return { ok: true, reason: null };
    } catch (error) {
      return { ok: false, reason: this.#reasonOf(error) };
    }
  }

  /** Reversal works for stale decisions too, by their persistent id. */
  restoreWritten(assignmentId) {
    if (this.#store.isLocked) return this.#refused('locked');
    try {
      const restored = this.#store.restoreWritten(assignmentId);
      return { ok: restored, reason: restored ? null : 'assignment' };
    } catch (error) {
      return { ok: false, reason: this.#reasonOf(error) };
    }
  }

  /** Removes an assignment of the author. @param {string} assignmentId */
  unassign(assignmentId) {
    if (typeof assignmentId !== 'string') return { ok: false, reason: 'assignment' };
    if (this.#store.isLocked) return this.#refused('locked');
    try {
      const removed = this.#store.unassign(assignmentId);
      return { ok: removed, reason: removed ? null : 'assignment' };
    } catch (error) {
      return { ok: false, reason: this.#reasonOf(error) };
    }
  }

  /**
   * The pronoun the author states for a figure; `null` takes the statement back.
   * @param {string} worldId
   * @param {'er'|'sie'|'es'|'they'|null} pronoun
   */
  setPronoun(worldId, pronoun) {
    if (!this.#characters().some((entry) => entry.id === worldId)) return { ok: false, reason: 'character' };
    if (pronoun !== null && !PRONOUN_CHOICES.includes(pronoun)) return { ok: false, reason: 'pronoun' };
    if (this.#store.isLocked) return this.#refused('locked');
    try {
      this.#store.setPronoun(worldId, pronoun);
    } catch (error) {
      return { ok: false, reason: this.#reasonOf(error) };
    }
    return { ok: true, reason: null };
  }

  /** The figures with their pronoun statement and the number of all figures. */
  pronounRows() {
    const characters = this.#characters();
    if (this.#store.isLocked) return { rows: [], total: characters.length };
    return pronounRowsOf(characters, this.#store.value().pronouns);
  }

  /** The figures to choose from for an assignment. @returns {{id:string, title:string}[]} */
  characterChoices() {
    return this.#characters().map((entry) => ({ id: entry.id, title: entry.title }));
  }

  /** The raw export of the stored field, as text. */
  exportRaw() {
    return this.#store.exportRaw();
  }

  /** Deletes the field of the project (the way out of a locked field). */
  resetField() {
    this.#store.reset();
  }

  #refused(reason) {
    this.#lock();
    return { ok: false, reason };
  }

  #reasonOf(error) {
    if (error instanceof SpeakersLockedError) return this.#refused('locked').reason;
    if (error instanceof SpeakersFieldError && error.field === 'assignments.anchor') return 'anchor';
    if (error instanceof SpeakersFieldError && error.field === 'assignments.written') return 'written';
    this.#onError(error);
    return 'error';
  }
}
