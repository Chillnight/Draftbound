// Dialogue participant for style-boards.mjs. Load one scene at a time and
// accept only current speaker evidence. Assignments affect attribution only,
// never style learning. Rendering and translation belong to the section.

import { stableHash } from '../../language-engine/analysis/hash.mjs';
import { EMPTY_EXCLUDED, EMPTY_SHARE, shownStateOf } from './dialogs-rows.mjs';
import { HeldScenes } from './dialogs-held.mjs';
import { InputRevision } from './dialogs-revision.mjs';
import { DialogsWrites } from './dialogs-writes.mjs';
import { characterEntriesOf, pickSceneOf, requestPayloadOf, sceneGroupsOf, sceneIdsOf } from './dialogs-world.mjs';

export { CHARACTER_LIST_LIMIT, PRONOUN_CHOICES } from './dialogs-world.mjs';

export const DIALOGS_SECTION = 'dialogs';
export const DIALOGS_REQUEST = 'speakers';
/** Scenes whose answers are kept at once (the scenes the author looked at most recently). */
export const HELD_SCENES = 20;
/** Attempts to ask again for a scene that is not ready yet, or that changed while it was asked. */
const RETRY_LIMIT = 8;
const RETRY_MS = 250;

const BLANK = Object.freeze({ rows: Object.freeze([]), issues: Object.freeze([]), share: EMPTY_SHARE, excluded: EMPTY_EXCLUDED, selected: -1 });
const INITIAL = Object.freeze({ ...BLANK, version: 0, phase: 'off', reason: null, sceneId: null, waiting: false });

/** The hash of a scene text as the analysis computes it (`scene-sync.mjs`): the answer is tied to exactly this text. */
const hashOf = (text) => stableHash(text);

export class DialogsViewModel {
  #analysis;
  #store;
  #attribution;
  #directory;
  #project;
  #switchOn;
  #storeSwitch;
  #navigator;
  #defaultScene;
  #onError;
  #schedule;
  #cancel;
  #writes;
  #held;
  #revision;
  #listeners = new Set();
  #unsubscribeStore = null;
  #disposed = false;
  /** Counts the questions; the answers of older questions are never taken for a scene once it changed (see `invalidate`). */
  #seq = 0;
  /** Counts the changes that make every answer held so far outdated (assignments, pronouns, switch, lock). */
  #generation = 0;
  /** The question on its way: generation, scene and the hash of its text. A question for the same key is not asked twice. */
  #inflight = null;
  #chosen = null;
  #sceneId = null;
  #retry = null;
  #retries = 0;
  #version = 0;
  #state = INITIAL;
  #shownText = null;
  #suggestions = false;
  #distribution = null;

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {import('../../language-engine/analysis/speakers/store.mjs').SpeakersStore} options.store the speakers of the project
   * @param {import('../../language-engine/analysis/speakers/attribution-state.mjs').AttributionState} options.attribution the held answers
   * @param {()=>object} options.directory the scene directory of the panel (`chapters`, `scene`, `textOf`)
   * @param {()=>object|undefined} options.project the project the section belongs to (its figures)
   * @param {()=>boolean} options.switchOn true when the main switch and the switch of the section are on
   * @param {(on:boolean)=>void} options.storeSwitch stores the switch of the section in the project field
   * @param {{check:Function, jump:Function}} options.navigator the editor navigator (places are checked, then moved to)
   * @param {()=>string|undefined} [options.defaultScene] the scene of the editor, shown when the author has chosen none
   * @param {(error:unknown)=>void} [options.onError]
   * @param {(task:()=>void, ms:number)=>unknown} [options.schedule]
   * @param {(handle:unknown)=>void} [options.cancel]
   * @param {object|null} [options.distribution] the distribution of the speech over the figures (package M3-4)
   */
  constructor({
    analysis,
    store,
    attribution,
    directory,
    project,
    switchOn,
    storeSwitch,
    navigator,
    defaultScene = () => undefined,
    onError = () => {},
    schedule = (task, ms) => setTimeout(task, ms),
    cancel = (handle) => clearTimeout(handle),
    distribution = null,
  }) {
    this.#analysis = analysis;
    this.#store = store;
    this.#attribution = attribution;
    this.#directory = directory;
    this.#project = project;
    this.#switchOn = switchOn;
    this.#storeSwitch = storeSwitch;
    this.#navigator = navigator;
    this.#defaultScene = defaultScene;
    this.#onError = onError;
    this.#schedule = schedule;
    this.#cancel = cancel;
    this.#distribution = distribution;
    this.#held = new HeldScenes({ attribution, limit: HELD_SCENES });
    this.#revision = new InputRevision({ store, project });
    this.#writes = new DialogsWrites({
      store,
      directory,
      characters: () => characterEntriesOf(this.#project()),
      current: () => this.#state,
      lock: () => this.#lock(),
      onError,
    });
    this.#unsubscribeStore = store.subscribe(() => this.#fieldChanged());
  }

  get distribution() {
    return this.#distribution;
  }
  get suggestionsOn() {
    return this.#suggestions;
  }

  /** Opt in for this panel only. Distribution and voices continue using confirmed speakers. */
  setSuggestions(on) {
    if (!this.isOn || this.#suggestions === on) return;
    this.#suggestions = on === true;
    this.#generation += 1;
    this.#dropAll();
    return this.refresh();
  }

  /** Participant contract: on when the main switch and the switch of the section are on. */
  get isOn() {
    return !this.#disposed && this.#switchOn();
  }

  /** Participant contract: the section reads no readings, so starting the readings bridge for it is never needed. */
  get needsReadings() {
    return false;
  }

  /** The state of the section (a snapshot, replaced on every change). */
  get state() {
    return this.#state;
  }

  /** @param {(state: object) => void} listener @returns {() => void} stops the listener */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Shows the scene for the current state of the project: from the held answer when it is still valid, otherwise by asking the analysis.
   * Off asks nothing; a locked field asks nothing either. Participant contract: `refresh(input)`; the input is not needed.
   * @returns {Promise<void>} settles when the answer is shown (or at once when nothing is asked)
   */
  refresh() {
    this.#clearRetry();
    this.#retries = 0;
    return this.#run();
  }

  /** The switch of the section: stored in the project, then shown (on) or released (off). */
  async setSwitch(on) {
    if (this.#disposed) return;
    try {
      this.#storeSwitch(on === true);
    } catch (error) {
      this.#onError(error);
      return;
    }
    this.#generation += 1;
    await this.refresh();
  }

  /** Shows another scene of the project. @param {string} sceneId */
  selectScene(sceneId) {
    if (this.#disposed || typeof sceneId !== 'string' || this.#directory().scene(sceneId) === undefined) return;
    this.#chosen = sceneId;
    return this.refresh();
  }

  /** The scenes to choose from, by chapter: `[{chapterId, chapterTitle, scenes: [{sceneId, title}]}]`. */
  sceneGroups() {
    return sceneGroupsOf(this.#directory());
  }

  /** Makes a contribution the one the assignment form works on. @param {number} index */
  select(index) {
    if (this.#rowAt(index) === undefined) return;
    this.#emit({ selected: index });
  }

  /** Assign a speaker to a contribution on the current scene. */
  assign(index, speaker) {
    return this.#writes.assign(index, speaker);
  }

  /** An action from an old row must never target another contribution at the same list index. */
  excludeWritten(row) {
    if (!this.isOn || !row || this.#rowAt(row.index) !== row) return { ok: false, reason: 'anchor' };
    return this.#writes.excludeWritten(row, this.#shownText);
  }

  restoreWritten(assignmentId) {
    if (!this.isOn) return { ok: false, reason: 'assignment' };
    return this.#writes.restoreWritten(assignmentId);
  }

  /** Removes an assignment of the author. @param {string} assignmentId */
  unassign(assignmentId) {
    return this.#writes.unassign(assignmentId);
  }

  /**
   * The pronoun the author states for a figure; `null` takes the statement back.
   * @param {string} worldId
   * @param {'er'|'sie'|'es'|'they'|null} pronoun
   */
  setPronoun(worldId, pronoun) {
    return this.#writes.setPronoun(worldId, pronoun);
  }

  /** The figures with their pronoun statement, limited to CHARACTER_LIST_LIMIT. */
  pronounRows() {
    return this.#writes.pronounRows();
  }

  /** The figures to choose from for an assignment. @returns {{id:string, title:string}[]} */
  characterChoices() {
    return this.#writes.characterChoices();
  }

  /** Moves the editor to the place of a contribution (a stale place moves nothing). */
  jump(index) {
    const row = this.#rowAt(index);
    return row === undefined ? null : this.#navigator.jump(row.place);
  }

  /** The raw export of the stored field, as text. */
  exportRaw() {
    return this.#writes.exportRaw();
  }

  /** Deletes the field of the project (the way out of a locked field). */
  resetField() {
    this.#writes.resetField();
  }

  /** Participant contract: the section was released; nothing is asked and nothing is kept any more. */
  reset() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#distribution?.reset();
    this.#clearRetry();
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
    this.#attribution.clear();
    this.#held.forget();
    this.#listeners.clear();
  }

  // --- the work -----------------------------------------------------------------------------------------------------

  async #run() {
    if (this.#disposed) return undefined;
    if (!this.#switchOn()) return this.#turnOff();
    if (this.#store.isLocked) return this.#lock();
    const sceneId = pickSceneOf({ directory: this.#directory(), chosen: this.#chosen, editor: this.#defaultScene() });
    const text = sceneId === null ? null : this.#directory().textOf(sceneId);
    if (sceneId === null || text === null) {
      this.#inflight = null;
      this.#sceneId = null;
      return this.#emit({ phase: 'empty', sceneId: null, ...BLANK });
    }
    this.#sceneId = sceneId;
    this.#held.touch(sceneId, this.#seq + 1);
    // A held answer is shown only for the text it was computed from and for the inputs it was asked with (figures, pronouns, assignments).
    const revision = this.#revision.current(this.#suggestions);
    const held = this.#attribution.get(sceneId);
    if (held !== undefined && held.contentHash === hashOf(text) && held.inputRevision === revision) {
      this.#inflight = null; // Undo or a scene change can restore a cached answer without starting another request.
      return this.#showHeld(sceneId, held, text);
    }
    const key = `${this.#generation}|${sceneId}|${hashOf(text)}|${revision}`;
    if (key === this.#inflight) return undefined;
    if (this.#state.phase !== 'loading' || this.#state.sceneId !== sceneId) this.#loading(sceneId);
    return this.#ask(sceneId, key);
  }

  async #ask(sceneId, key) {
    const seq = ++this.#seq;
    this.#inflight = key;
    const active = () => seq === this.#seq && this.#inflight === key && this.#sceneId === sceneId && this.isOn;
    let answer;
    try {
      answer = await this.#analysis.request(DIALOGS_REQUEST, this.#payload(sceneId, seq));
    } catch (error) {
      if (!active()) return;
      this.#inflight = null;
      return this.#fail(error, sceneId);
    }
    if (!active()) return;
    this.#inflight = null;
    if (answer?.status !== 'current') return this.#notCurrent(sceneId, answer);
    const hashNow = (id) => {
      const text = this.#directory().textOf(id);
      return text === null ? undefined : hashOf(text);
    };
    const { taken } = this.#attribution.accept(answer, hashNow);
    if (taken.includes(sceneId)) {
      const held = this.#attribution.get(sceneId);
      const text = this.#directory().textOf(sceneId);
      if (held.inputRevision !== this.#revision.current(this.#suggestions)) return this.#again(0);
      this.#retries = 0;
      if (text !== null) this.#showHeld(sceneId, held, text);
      return undefined;
    }
    return this.#again(answer.pending?.includes(sceneId) ? RETRY_MS : 0);
  }

  #notCurrent(sceneId, answer) {
    const status = answer?.status ?? 'unknown';
    if (status === 'stale') return undefined; // a newer session: the boards ask again when the analysis is ready
    if (status === 'updating') {
      if (this.#state.phase !== 'loading') this.#loading(sceneId);
      return undefined;
    }
    return this.#emit({ phase: 'unavailable', reason: String(answer?.reason ?? status), sceneId, ...BLANK });
  }

  #fail(error, sceneId) {
    if (this.#store.isLocked) return this.#lock();
    this.#onError(error);
    return this.#emit({ phase: 'unavailable', reason: 'error', sceneId, ...BLANK });
  }

  #again(ms) {
    this.#retries += 1;
    if (this.#retries > RETRY_LIMIT) {
      this.#emit({ phase: 'unavailable', reason: 'not-indexed', sceneId: this.#sceneId, ...BLANK });
      return undefined;
    }
    this.#clearRetry();
    const retry = {};
    this.#retry = retry;
    retry.handle = this.#schedule(() => {
      if (this.#retry !== retry) return;
      this.#retry = null;
      if (!this.#disposed) this.#run();
    }, ms);
    return undefined;
  }

  #showHeld(sceneId, held, text) {
    if (this.#store.isLocked) return this.#lock();
    this.#shownText = text;
    const assignments = new Map(this.#store.value().assignments.map((assignment) => [assignment.id, assignment]));
    return this.#emit(
      shownStateOf({ sceneId, text, scene: held, project: this.#project(), assignments, previous: this.#state })
    );
  }

  #payload(sceneId, seq) {
    return requestPayloadOf({
      sceneId,
      seq,
      project: this.#project(),
      field: this.#store.value(),
      heuristic: this.#suggestions,
    });
  }

  /**
   * The question for a scene is on its way: the rows wait, the chosen contribution stays chosen while the scene is the same, so the
   * assignment form is drawn again when the answer comes (the focus is restored there).
   */
  #loading(sceneId) {
    const selected = this.#state.sceneId === sceneId ? this.#state.selected : -1;
    return this.#emit({ phase: 'loading', sceneId, reason: null, ...BLANK, selected });
  }

  /** Every held answer is outdated: its question is no longer taken, and the answers of all scenes are dropped. */
  #dropAll() {
    this.#inflight = null;
    this.#held.dropAll(sceneIdsOf(this.#directory()), this.#seq + 1);
  }

  #fieldChanged() {
    if (this.#disposed) return;
    this.#generation += 1;
    this.#dropAll();
    this.refresh();
  }

  #turnOff() {
    this.#suggestions = false;
    this.#generation += 1;
    this.#clearRetry();
    this.#dropAll();
    this.#sceneId = null;
    if (this.#state.phase !== 'off') {
      this.#emit({ phase: 'off', sceneId: null, reason: null, ...BLANK });
    }
    return undefined;
  }

  #lock() {
    this.#generation += 1;
    this.#clearRetry();
    this.#dropAll();
    this.#sceneId = null;
    if (this.#state.phase !== 'locked') {
      this.#emit({ phase: 'locked', reason: String(this.#store.state.reason ?? 'locked'), sceneId: null, ...BLANK });
    }
    return undefined;
  }

  #rowAt(index) {
    return Number.isInteger(index) ? this.#state.rows[index] : undefined;
  }

  #clearRetry() {
    if (this.#retry === null) return;
    const { handle } = this.#retry;
    this.#retry = null;
    this.#cancel(handle);
  }

  #emit(patch) {
    this.#version += 1;
    this.#state = Object.freeze({ ...this.#state, ...patch, version: this.#version });
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        this.#onError(error);
      }
    }
    return undefined;
  }
}
