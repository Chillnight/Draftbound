// The view model of the phases of a figure (package M3-6, EX-R08): the author chooses one figure of the held distribution, gives it phases (ranges
// of chapters, in the order of the manuscript) and asks for the profile of up to four phases side by side. Every phase is asked on its own as
// `analysis:voices` (profile, the figure alone against the speech of the other figures of the whole book, as in the figure voices of M3-5); the
// spans come from the held distribution of the dialogue section. A result is current only while the held distribution, the chapter structure
// and the range of the phase are the same as when it was asked; anything else is outdated and is not shown as current. An answer of an older
// ask is never taken. Off asks nothing and keeps nothing. The phases themselves are data of the project (`authorSpeakers`), written by the store.
//
// Nothing is asked on its own: a change of the text, of the figures, of the assignments or of the chapter order is seen when the result is read.
// The places of a phase are the spans of the figure inside its chapters; a jump moves the editor to the place (its offsets are checked first).

import {
  PHASE_STATUS,
  chapterSignatureOf,
  phaseVoiceInputOf,
  scenesOnChapters,
} from '../../language-engine/analysis/speakers/phase-model.mjs';
import { SpeakersLockedError } from '../../language-engine/analysis/speakers/store.mjs';
import { VOICES_REQUEST } from './voices-vm.mjs';
import { PhaseDefinitions } from './phase-definitions.mjs';
import { NO_PLACES, PhasesPlaces } from './phases-places.mjs';
import { waitingForReadings } from './voices-rows.mjs';

/** The name of the section, of its switch in the project field. */
export const PHASES_SECTION = 'phases';
/** The most phases that are compared side by side. */
export const PHASES_COMPARE_LIMIT = 4;

const INITIAL = Object.freeze({
  phase: 'off',
  reason: null,
  figure: null,
  selected: Object.freeze([]),
  error: null,
  places: NO_PLACES,
  version: 0,
});

export class PhasesViewModel {
  #analysis;
  #distribution;
  #directory;
  #definitions;
  #switchOn;
  #dialogsOnFn;
  #storeSwitch;
  #onError;
  #listeners = new Set();
  #unsubscribe = null;
  #disposed = false;
  #reentry = false;
  /** The results of the phases of the chosen figure, by phase id: `{status, answer, token, signature, rangeKey, reason}`; `token`: count of the held distribution (never the object). */
  #results = new Map();
  /** Counts the calculations and the places: an answer of an older one is never taken. */
  #generation = 0;
  #seq = 0;
  #places;
  #state = INITIAL;

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {import('./dialogs-distribution-vm.mjs').DialogsDistributionViewModel} options.distribution the held distribution of the dialogue section
   * @param {()=>{chapters:{chapterId:string, title?:string, sceneIds:string[]}[], textOf:(id:string)=>string|null}} options.directory the scene directory
   * @param {()=>object|undefined} options.project the project the section belongs to (its trash)
   * @param {import('../../language-engine/analysis/speakers/store.mjs').SpeakersStore} options.store the speakers of the project (the phases)
   * @param {()=>boolean} options.switchOn the main switch, the switch of the figure voices and the switch of this section are on
   * @param {()=>boolean} options.dialogsOn the switch of the tab "Dialoge" is on (the chain of the distribution runs there)
   * @param {(on:boolean)=>void} options.storeSwitch stores the switch of the section in the project
   * @param {{jump:Function}} options.navigator the editor navigator
   * @param {(error:unknown)=>void} [options.onError]
   */
  constructor({
    analysis,
    distribution,
    directory,
    project,
    store,
    switchOn,
    dialogsOn,
    storeSwitch,
    navigator,
    onError = () => {},
  }) {
    this.#analysis = analysis;
    this.#distribution = distribution;
    this.#directory = directory;
    this.#definitions = new PhaseDefinitions(store, directory, project);
    this.#switchOn = switchOn;
    this.#dialogsOnFn = dialogsOn;
    this.#storeSwitch = storeSwitch;
    this.#onError = onError;
    this.#places = new PhasesPlaces({
      analysis,
      distribution,
      phases: () => this.phases(),
      figure: () => this.#state.figure,
      nextSeq: () => ++this.#seq,
      onChange: (places) => this.#emit({ places }),
      onError,
      directory,
      navigator,
    });
    // The distribution says it whenever a text, a figure, a pronoun or an assignment may have changed.
    this.#unsubscribe = distribution.subscribe(() => this.markChanged());
  }

  get isOn() {
    return !this.#disposed && this.#switchOn();
  }

  get isLocked() {
    return this.#definitions.isLocked;
  }

  get state() {
    return this.#state;
  }

  get needsReadings() {
    return (
      this.#state.phase === 'loading' ||
      this.#state.selected.some((id) => {
        const result = this.resultOf(id);
        return result?.current === true && waitingForReadings(result.answer);
      }) ||
      this.#places.needsReadings
    );
  }

  get placesWaitingForReadings() {
    return this.#places.waitingForReadings;
  }

  get placesNeedReadings() {
    return this.#places.needsReadings;
  }

  refreshPlaces() {
    return this.#places.retryForReadings();
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The figures to choose from: those with a sure or assigned contribution in the held distribution (empty without one). */
  choices() {
    const held = this.#distribution.figureChoices();
    return held === null ? [] : held;
  }

  /** Shows the section (or releases it when it is off). Asks nothing. */
  refresh() {
    if (this.#disposed) return;
    if (!this.isOn) return this.#release('off');
    if (!this.#dialogsOnFn()) return this.#release('needs-dialogs');
    if (this.#state.phase === 'off' || this.#state.phase === 'needs-dialogs')
      this.#emit({ phase: 'idle', reason: null });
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
    this.refresh();
  }

  /** The figure whose phases are shown. Choosing another figure drops the results of the phases of the one before. */
  chooseFigure(worldId) {
    if (this.#disposed || !this.choices().some((choice) => choice.worldId === worldId)) return;
    this.#generation += 1;
    this.#places.clear();
    this.#results.clear();
    this.#emit({ figure: worldId, selected: Object.freeze([]), error: null });
  }

  /**
   * The phases of the chosen figure on the chapter order now, with their state (`ok` or the reason why they are not computed).
   * @returns {import('../../language-engine/analysis/speakers/phase-model.mjs').PhaseEntry[]}
   */
  phases() {
    return this.#definitions.entries(this.#state.figure);
  }

  /**
   * Adds a phase of the chosen figure. Returns null when it is stored, or the reason why not (`label-empty`, `label-too-long`, `overlap`,
   * `inverted`, `missing`, `trashed`, `no-figure`, `locked`, `store`); nothing is stored then.
   * @param {{label:string, from:string, to:string|null}} range
   * @returns {null|{code:string, chapterId?:string, phaseId?:string}}
   */
  addPhase({ label, from, to }) {
    return this.#change(() => this.#definitions.add(this.#state.figure, { label, from, to }));
  }

  /** Renames a phase. @returns {null|{code:string}} */
  renamePhase(id, label) {
    return this.#change(() => this.#definitions.rename(id, label));
  }

  /** Gives a phase other chapters (`to` null: an open end). @returns {null|{code:string, chapterId?:string, phaseId?:string}} */
  setPhaseRange(id, from, to) {
    return this.#change(() => this.#definitions.setRange(this.#state.figure, id, from, to));
  }

  /** Removes a phase and its result. @returns {null|{code:string}} */
  removePhase(id) {
    return this.#change(() => {
      if (!this.#definitions.remove(id)) return { code: 'unknown' };
      this.#results.delete(id);
      this.#emit({ selected: Object.freeze(this.#state.selected.filter((entry) => entry !== id)) });
      return null;
    });
  }

  /**
   * Puts a computable phase into the comparison, or takes it out. A phase in the comparison can always be taken out, even when it is not
   * computable any more; only the computable phases of the comparison count toward the four.
   */
  toggleCompare(id) {
    if (this.#disposed) return;
    const selected = this.#state.selected;
    if (selected.includes(id)) {
      const next = selected.filter((item) => item !== id);
      if (this.#places.state.phaseId === id) this.#places.clear();
      return this.#emit({ selected: Object.freeze(next) });
    }
    const entries = this.phases();
    if (entries.find((item) => item.id === id)?.status !== PHASE_STATUS.OK) return;
    const computable = new Set(entries.filter((item) => item.status === PHASE_STATUS.OK).map((item) => item.id));
    if (selected.filter((item) => computable.has(item)).length >= PHASES_COMPARE_LIMIT) return;
    this.#emit({ selected: Object.freeze([...selected, id]) });
  }

  /**
   * Asks for the profiles of the phases in the comparison: one request per phase. The spans are the held ones of the distribution; without a
   * usable result the distribution is calculated first (its own chain).
   * @returns {Promise<void>}
   */
  async calculate() {
    if (this.#disposed) return undefined;
    if (!this.isOn) return this.#release('off');
    if (!this.#dialogsOnFn()) return this.#release('needs-dialogs');
    const figure = this.#state.figure;
    const selected = [...this.#state.selected];
    if (figure === null || selected.length === 0) return this.#emit({ phase: 'idle', reason: 'nothing-selected' });
    const generation = ++this.#generation;
    this.#emit({ phase: 'loading', reason: null });
    let snapshot = this.#distribution.heldScenes();
    if (snapshot === null || !snapshot.usable) {
      await this.#distribution.calculate();
      if (generation !== this.#generation || this.#disposed) return undefined;
      snapshot = this.#distribution.heldScenes();
    }
    if (snapshot === null || !snapshot.usable) return this.#emit({ phase: 'failed', reason: 'distribution' });
    for (const id of selected) {
      const entry = this.phases().find((item) => item.id === id);
      if (entry === undefined || entry.status !== PHASE_STATUS.OK) {
        this.#results.set(id, { status: 'not-computed', reason: entry?.status ?? 'missing' });
        continue;
      }
      await this.#ask(entry, snapshot, generation);
      if (generation !== this.#generation || this.#disposed) return undefined;
    }
    return this.#emit({ phase: 'ready', reason: null });
  }

  /**
   * The result of one phase: `{status, answer?, reason?, current}`. `current` is true only while the held distribution, the chapter structure
   * and the range are the same as when the result was asked. Null when nothing was asked for the phase.
   */
  resultOf(phaseId) {
    const result = this.#results.get(phaseId);
    if (result === undefined) return null;
    const entry = this.phases().find((item) => item.id === phaseId);
    return { ...result, current: this.#isCurrent(result, entry) };
  }

  /** Opens the places behind one number of a phase; asking the same number again closes it. @param {{kind:string, key?:string}} places */
  openPlaces(phaseId, places) {
    return this.#places.open(phaseId, places);
  }

  /** The next page of the open places. */
  morePlaces() {
    return this.#places.more();
  }

  /** Moves the editor to a place (see PhasesPlaces.jump). */
  jump(place) {
    return this.#places.jump(place);
  }

  /** The chapters of the book in manuscript order, for the choice of the first and the last chapter of a phase. */
  chapters() {
    return this.#directory().chapters.map((chapter) => ({
      chapterId: chapter.chapterId,
      title: chapter.title ?? chapter.chapterId,
    }));
  }

  /** The title of a chapter; its id when it has no title or is not in the book any more. */
  chapterTitle(chapterId) {
    const chapter = this.#directory().chapters.find((entry) => entry.chapterId === chapterId);
    return chapter?.title ?? chapterId;
  }

  /** A text, a figure, a pronoun or an assignment may have changed: the view is read again (nothing is asked). */
  markChanged() {
    if (this.#disposed || this.#reentry) return;
    this.#reentry = true;
    try {
      this.#places.markChanged();
      this.#emit({});
    } finally {
      this.#reentry = false;
    }
  }

  /** The project was replaced or the field is reset: everything is dropped; nothing is asked afterwards. */
  reset() {
    this.#generation += 1;
    this.#places.clear();
    this.#results.clear();
    this.#emit({
      phase: 'idle',
      reason: null,
      figure: null,
      selected: Object.freeze([]),
      error: null,
    });
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#places.clear();
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#results.clear();
    this.#listeners.clear();
  }

  /** Runs a change of the phases: the error (or null) is stored in the state; a locked field or a foreign project is reported, not thrown. */
  #change(run) {
    let problem;
    try {
      problem = run();
    } catch (error) {
      if (error instanceof SpeakersLockedError) problem = { code: 'locked' };
      else {
        this.#onError(error);
        problem = { code: 'store' };
      }
    }
    if (problem === null) this.#places.markChanged();
    this.#emit({ error: problem });
    return problem;
  }

  #isCurrent(result, entry) {
    if (result.status !== 'current' || entry === undefined || entry.status !== PHASE_STATUS.OK) return false;
    const held = this.#distribution.heldScenes();
    return (
      held?.usable === true &&
      held.id === result.token &&
      result.signature === chapterSignatureOf(this.#directory().chapters) &&
      result.rangeKey === entry.chapterIds.join(',')
    );
  }

  async #ask(entry, snapshot, generation) {
    const figure = this.#state.figure;
    // The structure is read before the request: the answer is stamped with it, and a change on the way makes the answer not current.
    const chapters = this.#directory().chapters;
    const structure = chapterSignatureOf(chapters);
    const input = phaseVoiceInputOf(scenesOnChapters(snapshot.scenes, chapters), figure, entry.chapterIds, 'profile');
    if (input.tooMany) return this.#keep(entry.id, { status: 'too-many' });
    let answer;
    try {
      answer = await this.#analysis.request(VOICES_REQUEST, {
        part: 'profile',
        seq: ++this.#seq,
        figures: input.figures,
        scenes: input.scenes,
      });
    } catch (error) {
      if (generation !== this.#generation || this.#disposed) return undefined;
      this.#onError(error);
      return this.#keep(entry.id, { status: 'error' });
    }
    if (generation !== this.#generation || this.#disposed) return undefined;
    if (answer?.status !== 'current')
      return this.#keep(entry.id, {
        status: 'unavailable',
        reason: String(answer?.reason ?? answer?.status ?? 'unknown'),
      });
    return this.#keep(entry.id, {
      status: 'current',
      answer,
      token: snapshot.id,
      signature: structure,
      rangeKey: entry.chapterIds.join(','),
    });
  }

  #keep(id, result) {
    this.#results.set(id, result);
    this.#emit({});
  }

  #release(phase) {
    this.#generation += 1;
    this.#places.clear();
    this.#results.clear();
    this.#emit({ phase, reason: null, selected: Object.freeze([]) });
  }

  #emit(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch, version: this.#state.version + 1 });
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        this.#onError(error);
      }
    }
  }
}
