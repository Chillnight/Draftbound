// The places behind one number of a phase (package M3-6, EX-R08): the spans of the figure inside the chapters of the phase, asked as
// `analysis:voices` (part `places`) in pages, and the jump to one of them. The places are the spans that the number counts, so the page is
// the same set of spans as the number. An answer of an older ask is never taken. Split out of the view model `phases-vm.mjs`.

import { captureAnchor } from '../../language-engine/analysis/anchors.mjs';
import {
  PHASE_STATUS,
  chapterSignatureOf,
  phaseVoiceInputOf,
  scenesOnChapters,
} from '../../language-engine/analysis/speakers/phase-model.mjs';
import { VOICES_REQUEST } from './voices-vm.mjs';

/** The places when nothing is open. */
export const NO_PLACES = Object.freeze({
  open: false,
  id: null,
  phaseId: null,
  descriptor: null,
  status: 'idle',
  items: Object.freeze([]),
  total: 0,
  nextFrom: null,
  loading: false,
});

const READINGS_REASONS = new Set(['lemma-unavailable', 'readings-pending']);

export class PhasesPlaces {
  #analysis;
  #distribution;
  #phases;
  #figure;
  #nextSeq;
  #onChange;
  #onError;
  #directory;
  #navigator;
  #state = NO_PLACES;
  #generation = 0;
  #source = null;
  #retryRequested = false;

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {{heldScenes:()=>{usable:boolean, scenes:object[]}|null}} options.distribution the held distribution of the dialogue section
   * @param {()=>{id:string, status:string, chapterIds:string[]}[]} options.phases the phases of the chosen figure
   * @param {()=>string|null} options.figure the chosen figure
   * @param {()=>number} options.nextSeq a counter of the requests
   * @param {(state:object)=>void} options.onChange receives every new state of the places
   * @param {(error:unknown)=>void} options.onError
   * @param {()=>{textOf:(id:string)=>string|null}} options.directory the scene directory of the panel
   * @param {{jump:Function}|undefined} options.navigator the editor navigator
   */
  constructor({ analysis, distribution, phases, figure, nextSeq, onChange, onError, directory, navigator }) {
    this.#analysis = analysis;
    this.#distribution = distribution;
    this.#phases = phases;
    this.#figure = figure;
    this.#nextSeq = nextSeq;
    this.#onChange = onChange;
    this.#onError = onError;
    this.#directory = directory;
    this.#navigator = navigator;
  }

  get state() {
    return this.#state;
  }

  /** Style indicator places need the readings again after the previous calculation released them. */
  get needsReadings() {
    return this.#isStyleIndicator() && ['loading', 'updating'].includes(this.#state.status);
  }

  get waitingForReadings() {
    return this.#isStyleIndicator() && this.#state.status === 'updating' && READINGS_REASONS.has(this.#state.reason);
  }

  #isStyleIndicator() {
    return this.#state.open && this.#state.descriptor?.kind === 'indicator' && this.#state.descriptor.key?.startsWith('style.') === true;
  }

  /** Drops the places (a new figure, a switch off, a project change): nothing of them is kept, and an answer still on its way is dropped. */
  clear() {
    this.#generation += 1;
    this.#source = null;
    this.#retryRequested = false;
    this.#set(NO_PLACES);
  }

  #invalidate() {
    const current = this.#state;
    this.#generation += 1;
    this.#source = null;
    this.#retryRequested = false;
    this.#set(
      current.open
        ? { ...NO_PLACES, open: true, id: current.id, phaseId: current.phaseId, status: 'outdated' }
        : NO_PLACES
    );
  }

  /** Drops visible places when their held text, figure, phase range, or chapter structure changed. */
  markChanged() {
    if (
      !this.#state.open ||
      (this.#state.status === 'outdated' && this.#source === null) ||
      this.#sameSource(this.#source, this.#sourceOf(this.#state.phaseId))
    )
      return;
    this.#invalidate();
  }

  /**
   * Opens the places behind one number of a phase; asking the same number again closes it.
   * @param {string} phaseId
   * @param {{kind:string, key?:string}} descriptor
   */
  async open(phaseId, descriptor) {
    const id = `${phaseId}|${descriptor.kind}|${descriptor.key ?? ''}`;
    if (this.#state.open && this.#state.id === id) {
      this.#generation += 1;
      this.#retryRequested = false;
      return this.#set(NO_PLACES);
    }
    this.#retryRequested = false;
    return this.#load(phaseId, descriptor, 0, id);
  }

  /** The next page of the open places. */
  async more() {
    const current = this.#state;
    if (!current.open || current.nextFrom === null || current.loading) return undefined;
    this.#retryRequested = false;
    return this.#load(current.phaseId, current.descriptor, current.nextFrom, current.id);
  }

  /** Repeats an indicator-place ask after the readings bridge completes. */
  retryForReadings() {
    if (!this.needsReadings) return undefined;
    if (this.#state.status === 'loading') {
      this.#retryRequested = true;
      return undefined;
    }
    if (!this.waitingForReadings) return undefined;
    const { phaseId, descriptor, id, requestFrom = 0 } = this.#state;
    this.#retryRequested = false;
    return this.#load(phaseId, descriptor, requestFrom, id);
  }

  /**
   * Moves the editor to a place (its offsets are checked against the text now, by the anchor of the place).
   * @returns {{state:string, opened:boolean}|null} null when the scene has no text any more
   */
  jump(place) {
    const state = this.#state;
    if (
      !state.open ||
      state.status !== 'current' ||
      !state.items.includes(place) ||
      !this.#sameSource(this.#source, this.#sourceOf(state.phaseId))
    ) {
      if (state.open && !this.#sameSource(this.#source, this.#sourceOf(state.phaseId))) this.#invalidate();
      return { state: 'stale', opened: false };
    }
    const text = this.#directory().textOf(place.sceneId);
    if (text === null || this.#navigator === undefined) return null;
    const sourceText = this.#source?.token?.texts?.get(place.sceneId);
    if (typeof sourceText !== 'string' || text !== sourceText) {
      this.#invalidate();
      return { state: 'stale', opened: false };
    }
    return this.#navigator.jump(captureAnchor(sourceText, place.sceneId, place.start, place.end));
  }

  #set(state) {
    this.#state = Object.freeze({ ...state });
    this.#onChange(this.#state);
  }

  #sourceOf(phaseId) {
    const entry = this.#phases().find((item) => item.id === phaseId);
    const snapshot = this.#distribution.heldScenes();
    if (entry === undefined || entry.status !== PHASE_STATUS.OK || snapshot === null || !snapshot.usable) return null;
    return {
      phaseId,
      token: snapshot.token,
      figure: this.#figure(),
      range: entry.chapterIds.join(','),
      label: entry.label,
      structure: chapterSignatureOf(this.#directory().chapters),
    };
  }

  #sameSource(left, right) {
    return (
      left !== null &&
      right !== null &&
      left.phaseId === right.phaseId &&
      left.token === right.token &&
      left.figure === right.figure &&
      left.range === right.range &&
      left.label === right.label &&
      left.structure === right.structure
    );
  }

  async #load(phaseId, descriptor, from, id) {
    const entry = this.#phases().find((item) => item.id === phaseId);
    const snapshot = this.#distribution.heldScenes();
    if (entry === undefined || entry.status !== PHASE_STATUS.OK) return undefined;
    if (snapshot === null || !snapshot.usable) {
      this.#generation += 1;
      this.#source = null;
      return this.#set({ ...NO_PLACES, open: true, id, phaseId, status: 'outdated' });
    }
    const source = this.#sourceOf(phaseId);
    if (source === null || (from > 0 && !this.#sameSource(this.#source, source))) {
      this.#invalidate();
      return undefined;
    }
    const generation = ++this.#generation;
    this.#source = source;
    const before = from === 0 ? NO_PLACES : this.#state;
    this.#set({ ...before, open: true, id, phaseId, descriptor, requestFrom: from, loading: true, status: 'loading' });
    const chapters = this.#directory().chapters;
    const input = phaseVoiceInputOf(
      scenesOnChapters(snapshot.scenes, chapters),
      this.#figure(),
      entry.chapterIds,
      'places'
    );
    if (input.tooMany) {
      this.#retryRequested = false;
      return this.#set({ ...NO_PLACES, open: true, id, phaseId, status: 'too-many' });
    }
    let answer;
    try {
      answer = await this.#analysis.request(VOICES_REQUEST, {
        part: 'places',
        seq: this.#nextSeq(),
        figures: input.figures,
        scenes: input.scenes,
        places: { ...descriptor, from },
      });
    } catch (error) {
      if (generation !== this.#generation) return undefined;
      if (!this.#sameSource(source, this.#sourceOf(phaseId))) {
        this.#invalidate();
        return undefined;
      }
      this.#retryRequested = false;
      this.#onError(error);
      return this.#set({ ...NO_PLACES, open: true, id, phaseId, status: 'error' });
    }
    if (generation !== this.#generation) return undefined;
    if (!this.#sameSource(source, this.#sourceOf(phaseId))) {
      this.#invalidate();
      return undefined;
    }
    if (answer?.status !== 'current') {
      const reason = String(answer?.reason ?? answer?.status ?? 'unknown');
      const waitingForReadings = this.#isStyleIndicator() && READINGS_REASONS.has(reason);
      const nextState = waitingForReadings
        ? { ...before, open: true, id, phaseId, descriptor, requestFrom: from, status: 'updating', reason, loading: false }
        : { ...NO_PLACES, open: true, id, phaseId, status: reason };
      this.#set(nextState);
      if (waitingForReadings && this.#retryRequested) return this.retryForReadings();
      this.#retryRequested = false;
      return undefined;
    }
    const items = from === 0 ? answer.items : [...before.items, ...answer.items];
    return this.#set({
      open: true,
      id,
      phaseId,
      descriptor,
      requestFrom: from,
      status: 'current',
      items: Object.freeze(items),
      total: answer.total,
      nextFrom: answer.nextFrom,
      loading: false,
    });
  }
}
