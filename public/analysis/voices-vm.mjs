// The view model of the tab "Figurenstimmen" (package M3-5, R-07, EX-R07, EX-R10): the author chooses one to four figures, asks for their
// voice profiles ("Berechnen") and compares them; every number leads to its places. The spans of the contributions come from the held
// distribution of the dialogue section (package M3-4); the model sends them to the worker (`analysis:voices`) and keeps the answer. Only the
// stages "sure" and "author" are sent, never a guess. Nothing is asked on its own: a changed text, figure, pronoun or assignment marks the
// held result "outdated" and asks nothing; an answer of an older ask is never taken; a scene that changed on the way makes the answer
// unavailable ("scene-changed"), never a profile of another text. Off asks nothing and keeps nothing.
//
// Participant contract of the boards (`style-boards.mjs`): `isOn`, `needsReadings`, `state.waiting`, `refresh(input)`, `setSwitch`, `reset`.
// The style figures need the readings of word forms: while they are missing the state is `waiting` and the readings bridge is started; when
// it reports them complete the boards call `refresh`, which asks again (the spans are the held ones, nothing is calculated twice).

import { captureAnchor } from '../../language-engine/analysis/anchors.mjs';
import { voiceInputOf } from '../../language-engine/analysis/speakers/voice-input.mjs';
import { VOICE_LIMITS } from '../../language-engine/analysis/speakers/voice-minimum.mjs';
import { characterEntriesOf } from './dialogs-world.mjs';
import { isReadingsReason } from './readings-retry.mjs';
import { voiceRowsOf, waitingForReadings } from './voices-rows.mjs';

/** The name of the section, of its switch in the project field and of its tab. */
export const VOICES_SECTION = 'voices';
/** The kind of the question to the analysis client; it maps to `analysis:voices`. */
export const VOICES_REQUEST = 'voices';

const NO_PLACES = Object.freeze({
  open: false,
  id: null,
  worldId: null,
  descriptor: null,
  requestFrom: 0,
  status: 'none',
  reason: null,
  items: Object.freeze([]),
  total: 0,
  nextFrom: null,
  loading: false,
});
const INITIAL = Object.freeze({
  version: 0,
  phase: 'off',
  reason: null,
  selected: Object.freeze([]),
  result: null,
  outdated: false,
  waiting: false,
  places: NO_PLACES,
});

export class VoicesViewModel {
  #analysis;
  #distribution;
  #directory;
  #project;
  #switchOn;
  #dialogsOn;
  #storeSwitch;
  #navigator;
  #onError;
  #listeners = new Set();
  #unsubscribe = null;
  #disposed = false;
  /** The held result: `{token, scenes, selected, answer}`; `token` is the held distribution it was computed from. */
  #held = null;
  /** Counts the asks of profiles and of places: an answer of an older ask is never taken. */
  #generation = 0;
  #placesGeneration = 0;
  #placesRetryRequested = false;
  #seq = 0;
  #selected = [];
  #state = INITIAL;

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {import('./dialogs-distribution-vm.mjs').DialogsDistributionViewModel} options.distribution the distribution (its held spans)
   * @param {()=>object} options.directory the scene directory of the panel
   * @param {()=>object|undefined} options.project the project the section belongs to (its figures)
   * @param {()=>boolean} options.switchOn the main switch and the switch of this section are on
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
    switchOn,
    dialogsOn,
    storeSwitch,
    navigator,
    onError = () => {},
  }) {
    this.#analysis = analysis;
    this.#distribution = distribution;
    this.#directory = directory;
    this.#project = project;
    this.#switchOn = switchOn;
    this.#dialogsOn = dialogsOn;
    this.#storeSwitch = storeSwitch;
    this.#navigator = navigator;
    this.#onError = onError;
    // The distribution says it whenever a text, a figure, a pronoun or an assignment may have changed.
    this.#unsubscribe = distribution.subscribe(() => this.markChanged());
  }

  get isOn() {
    return !this.#disposed && this.#switchOn();
  }

  /** The readings are needed while a profile is asked for and while its style figures wait for them. */
  get needsReadings() {
    return !this.#disposed && (this.#state.phase === 'loading' || this.#state.waiting || this.placesNeedReadings);
  }

  get placesNeedReadings() {
    return this.#isStyleIndicatorPlaces() && ['loading', 'updating'].includes(this.#state.places.status);
  }

  get placesWaitingForReadings() {
    return this.#isStyleIndicatorPlaces() && this.#state.places.status === 'updating' && isReadingsReason(this.#state.places.reason);
  }

  get state() {
    return this.#state;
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

  /** Participant contract: the panel shows the section, or the readings arrived. Asks again only when it waited for the readings. */
  refresh() {
    if (this.#disposed) return Promise.resolve();
    if (!this.#switchOn()) return Promise.resolve(this.#release('off'));
    if (!this.#dialogsOn()) return Promise.resolve(this.#release('needs-dialogs'));
    if (this.#state.phase === 'off' || this.#state.phase === 'needs-dialogs')
      this.#emit({ phase: 'idle', reason: null });
    this.markChanged();
    return this.#state.waiting && this.#held !== null
      ? this.#ask(this.#held.scenes, this.#held.token, this.#held.selected)
      : Promise.resolve();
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

  /** Adds a figure to the comparison, or takes it out (one to four). @param {string} worldId */
  toggle(worldId) {
    if (this.#disposed || !this.choices().some((choice) => choice.worldId === worldId)) return;
    const has = this.#selected.includes(worldId);
    if (!has && this.#selected.length >= VOICE_LIMITS.figures) return;
    this.#selected = has ? this.#selected.filter((id) => id !== worldId) : [...this.#selected, worldId];
    const patch = { selected: Object.freeze([...this.#selected]) };
    if (this.#selected.length > 0 && this.#state.reason === 'no-figure') patch.reason = null;
    this.#emit(patch);
  }

  /**
   * Asks for the profiles of the chosen figures. The spans are the held ones of the distribution; without a usable result the distribution is
   * calculated first (its own chain), then the profiles are asked.
   * @returns {Promise<void>}
   */
  async calculate() {
    if (this.#disposed) return undefined;
    if (!this.#switchOn()) return this.#release('off');
    if (!this.#dialogsOn()) return this.#release('needs-dialogs');
    const generation = ++this.#generation;
    this.#emit({ phase: 'loading', reason: null });
    let snapshot = this.#distribution.heldScenes();
    if (snapshot === null || !snapshot.usable) {
      await this.#distribution.calculate();
      if (generation !== this.#generation || this.#disposed) return undefined;
      snapshot = this.#distribution.heldScenes();
    }
    if (snapshot === null || !snapshot.usable) return this.#fail('distribution');
    if (this.#selected.length === 0) return this.#emit({ phase: 'idle', reason: 'no-figure' });
    return this.#ask(snapshot.scenes, snapshot.token, [...this.#selected], generation);
  }

  async #ask(scenes, token, selected, generation = ++this.#generation) {
    const input = voiceInputOf(scenes, selected, 'profile');
    if (input.tooMany) return this.#fail('too-many');
    this.#emit({ phase: 'loading', reason: null });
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
      return this.#fail('error');
    }
    if (generation !== this.#generation || this.#disposed) return undefined;
    if (answer?.status !== 'current') return this.#fail(String(answer?.reason ?? answer?.status ?? 'unknown'));
    this.#held = { token, scenes, selected, answer };
    this.#placesGeneration += 1;
    this.#emit({
      phase: 'ready',
      reason: null,
      result: answer,
      outdated: false,
      waiting: waitingForReadings(answer),
      places: NO_PLACES,
    });
    // A scene that changed while the answer was on its way: the result is shown as outdated, never as current.
    this.markChanged();
    return undefined;
  }

  /**
   * A text, a figure, a pronoun or an assignment may have changed: the held result is outdated when the distribution it was computed from is
   * not the held one any more, or is itself outdated. Nothing is asked.
   */
  markChanged() {
    if (this.#disposed || this.#held === null || this.#state.outdated) return;
    const snapshot = this.#distribution.heldScenes();
    if (snapshot === null || snapshot.token !== this.#held.token || !snapshot.usable) {
      this.#placesGeneration += 1;
      this.#placesRetryRequested = false;
      this.#emit({ outdated: true, waiting: false, places: NO_PLACES });
    }
  }

  /**
   * Opens the places behind a number of one figure (the list of the first page); asking the same number again closes it.
   * @param {string} worldId @param {{kind:string, key?:string}} places
   */
  async openPlaces(worldId, places) {
    const id = `${worldId}|${places.kind}|${places.key ?? ''}`;
    if (this.#state.places.open && this.#state.places.id === id) {
      this.#placesGeneration += 1;
      this.#placesRetryRequested = false;
      return this.#emit({ places: NO_PLACES });
    }
    return this.#loadPlaces(worldId, places, 0, id);
  }

  /** Repeats style-indicator places after the readings bridge completes. */
  refreshPlaces() {
    if (!this.placesNeedReadings) return undefined;
    const current = this.#state.places;
    if (current.status === 'loading') {
      this.#placesRetryRequested = true;
      return undefined;
    }
    if (!this.placesWaitingForReadings) return undefined;
    this.#placesRetryRequested = false;
    return this.#loadPlaces(current.worldId, current.descriptor, current.requestFrom, current.id);
  }

  /** The next page of the open places. */
  async morePlaces() {
    const current = this.#state.places;
    if (!current.open || current.nextFrom === null || current.loading) return undefined;
    return this.#loadPlaces(current.worldId, current.descriptor, current.nextFrom, current.id);
  }

  #isStyleIndicatorPlaces() {
    const places = this.#state.places;
    return places.open && places.descriptor?.kind === 'indicator' && places.descriptor.key?.startsWith('style.') === true;
  }

  async #loadPlaces(worldId, places, from, id) {
    this.markChanged();
    const held = this.#held;
    if (this.#disposed || held === null || this.#state.outdated || !held.selected.includes(worldId)) return undefined;
    const generation = ++this.#placesGeneration;
    const before = from === 0 ? NO_PLACES : this.#state.places;
    this.#emit({ places: { ...before, open: true, id, worldId, descriptor: { ...places }, requestFrom: from, loading: true, status: 'loading', reason: null } });
    const input = voiceInputOf(held.scenes, [worldId], 'places');
    if (input.tooMany) {
      this.#placesRetryRequested = false;
      return this.#emit({ places: { ...NO_PLACES, open: true, id, worldId, descriptor: { ...places }, requestFrom: from, status: 'too-many' } });
    }
    let answer;
    try {
      answer = await this.#analysis.request(VOICES_REQUEST, {
        part: 'places',
        seq: ++this.#seq,
        figures: input.figures,
        scenes: input.scenes,
        places: { ...places, from },
      });
    } catch (error) {
      this.markChanged();
      if (generation !== this.#placesGeneration || this.#disposed) return undefined;
      this.#placesRetryRequested = false;
      this.#onError(error);
      return this.#emit({ places: { ...NO_PLACES, open: true, id, worldId, descriptor: { ...places }, requestFrom: from, status: 'error' } });
    }
    this.markChanged();
    if (generation !== this.#placesGeneration || this.#disposed) return undefined;
    if (answer?.status !== 'current') {
      const reason = String(answer?.reason ?? answer?.status ?? 'unknown');
      const waitingForReadings = places.kind === 'indicator' && places.key?.startsWith('style.') === true && isReadingsReason(reason);
      const nextPlaces = waitingForReadings
        ? { ...before, open: true, id, worldId, descriptor: { ...places }, requestFrom: from, status: 'updating', reason, loading: false }
        : { ...NO_PLACES, open: true, id, worldId, descriptor: { ...places }, requestFrom: from, status: reason };
      this.#emit({ places: nextPlaces });
      if (waitingForReadings && this.#placesRetryRequested) return this.refreshPlaces();
      this.#placesRetryRequested = false;
      return undefined;
    }
    this.#placesRetryRequested = false;
    const items = from === 0 ? answer.items : [...before.items, ...answer.items];
    return this.#emit({
      places: {
        open: true,
        id,
        worldId,
        descriptor: { ...places },
        requestFrom: from,
        status: 'current',
        reason: null,
        items: Object.freeze(items),
        total: answer.total,
        nextFrom: answer.nextFrom,
        loading: false,
      },
    });
  }

  /**
   * Moves the editor to a place (its offsets are checked against the text now, by the anchor of the place).
   * @returns {{state:string, opened:boolean}|null} null when the scene has no text any more
   */
  jump(place) {
    this.markChanged();
    const places = this.#state.places;
    if (
      this.#disposed ||
      this.#state.outdated ||
      !places.open ||
      places.status !== 'current' ||
      !places.items.includes(place)
    )
      return { state: 'stale', opened: false };
    const text = this.#directory().textOf(place.sceneId);
    if (text === null || this.#navigator === undefined) return null;
    const sourceText = this.#held?.token?.texts?.get(place.sceneId);
    if (typeof sourceText !== 'string' || text !== sourceText) {
      this.#placesGeneration += 1;
      this.#emit({ outdated: true, waiting: false, places: NO_PLACES });
      return { state: 'stale', opened: false };
    }
    return this.#navigator.jump(captureAnchor(sourceText, place.sceneId, place.start, place.end));
  }

  /** The rows of the comparison for the held result, or null. */
  rows() {
    const result = this.#state.result;
    if (result === null) return null;
    return voiceRowsOf(result, new Map(characterEntriesOf(this.#project()).map((entry) => [entry.id, entry.title])));
  }

  /** The panel was released or the section went off: nothing is held, nothing is asked. */
  release() {
    this.#release('off');
  }

  /** Participant contract: the section ends for good. */
  reset() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#generation += 1;
    this.#placesGeneration += 1;
    this.#placesRetryRequested = false;
    this.#held = null;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#emit({ phase: 'off', reason: null, selected: Object.freeze([]), result: null, outdated: false, waiting: false, places: NO_PLACES });
    this.#listeners.clear();
  }

  // --- the work -----------------------------------------------------------------------------------------------------

  #release(phase) {
    if (this.#state.phase === phase && this.#held === null) return;
    this.#generation += 1;
    this.#placesGeneration += 1;
    this.#placesRetryRequested = false;
    this.#held = null;
    this.#selected = phase === 'off' ? [] : this.#selected;
    this.#emit({
      phase,
      reason: null,
      result: null,
      outdated: false,
      waiting: false,
      places: NO_PLACES,
      selected: Object.freeze([...this.#selected]),
    });
  }

  #fail(reason) {
    this.#placesGeneration += 1;
    this.#placesRetryRequested = false;
    this.#held = null;
    this.#emit({
      phase: 'unavailable',
      reason,
      result: null,
      outdated: reason === 'scene-changed',
      waiting: false,
      places: NO_PLACES,
    });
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
