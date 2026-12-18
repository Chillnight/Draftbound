// The revision of the inputs of a question (package M3-3, Nachprüfung 1, befund N2): the figures of the project, the pronouns and the
// assignments of the field. The worker stamps every answer with the same value (`attribution-handler.mjs`: `shortHash` over characters,
// pronouns and assignments), so a held answer is shown only while it was asked with these inputs. The field is serialised once per field
// object: the store replaces the object on every write, so its state object marks the change. The figures are read on every call, since a
// change of the world does not go through the store. Pure apart from that one cache entry; nothing is kept beyond it.

import { shortHash, stableStringify } from '../../language-engine/analysis/hash.mjs';
import { SPEAKER_HEURISTIC_VERSION } from '../../language-engine/analysis/speakers/heuristic.mjs';
import { payloadCharactersOf } from './dialogs-world.mjs';

/** The serialised pronouns and assignments, as they stand in `stableStringify([characters, pronouns, assignments])`. */
const fieldPartOf = (value) => `${stableStringify(value.pronouns)},${stableStringify(value.assignments)}`;

export class InputRevision {
  #store;
  #project;
  /**
   * The field the revision was made from: its state, the serialised part, and the last figures with the revision they gave. One entry only.
   * @type {{state: object, part: string, characters: string|null, revision: string|null, heuristic?:boolean}|null}
   */
  #field = null;

  /**
   * @param {object} options
   * @param {{state: {state: 'absent'|'ok'|'locked', value?: {pronouns: object, assignments: object[]}}}} options.store the speakers of the project
   * @param {() => object|undefined} options.project the project the section belongs to
   */
  constructor({ store, project }) {
    this.#store = store;
    this.#project = project;
  }

  /**
   * The revision a question would carry now. `null` while the field is locked: nothing is asked then.
   * @returns {string|null}
   */
  current(heuristic = false) {
    const state = this.#store.state;
    if (state.state === 'locked') return null;
    if (this.#field?.state !== state) {
      this.#field = { state, part: fieldPartOf(state.value), characters: null, revision: null };
    }
    const characters = stableStringify(payloadCharactersOf(this.#project()));
    if (this.#field.characters !== characters || this.#field.heuristic !== heuristic) {
      this.#field.characters = characters;
      this.#field.heuristic = heuristic;
      const suffix = heuristic ? ',' + stableStringify(SPEAKER_HEURISTIC_VERSION) : '';
      this.#field.revision = shortHash(`[${characters},${this.#field.part}${suffix}]`);
    }
    return this.#field.revision;
  }
}
