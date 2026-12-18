// View model of the style compass (package M2-S): asks the figures of the compass for the whole project, builds the observed profile
// from the replies, and answers what the section shows: the rows of the profile, the scenes outside the range, the candidates in
// words, the preferences and the departures. It computes no figure itself and never shows a number for a figure that is not current
// (EX-G03). Every change of the author goes through the store, which writes the project field and nothing else.

import { compareScene, scenesOutsideRange } from '../../language-engine/analysis/style-compass/compare.mjs';
import { COMPASS_FIGURES, buildObservedProfile } from '../../language-engine/analysis/style-compass/profile.mjs';
import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { RequestSequence, isStatisticReply, replyStatus } from './query-support.mjs';

const WORD_REGISTERS = Object.freeze(['narration', 'speech', 'all']);
/** Scenes listed per row and direction in the panel (the number outside the range is always the full count). */
export const SCENE_LIST_LIMIT = 50;

/** A turn of the event loop between two requests: the figures are computed in one piece each, and the garbage of one is gone before the next starts. */
const yieldToLoop = () => new Promise((resolve) => setTimeout(resolve, 0));
const keyOf = (metricId, register) => `${metricId}|${register}`;
const round3 = (value) => Math.round(value * 1000) / 1000;
const filtersFor = (filters, register) => ({ ...filters, ...(register === 'all' ? {} : { dialog: register }) });

/** A reply that is no statistic (a status of the service) becomes an unavailable figure with its reason. */
function normalize(reply) {
  if (isStatisticReply(reply)) return reply;
  const { status, reason } = replyStatus(reply);
  return { status: status === 'current' ? 'unavailable' : status, reason, value: null };
}

export class CompassViewModel {
  #analysis;
  #store;
  #switchOn;
  #directory;
  #storeSwitch;
  #release;
  #sequence = new RequestSequence();
  #listeners = new Set();
  #unsubscribe;
  #state = Object.freeze({ phase: 'idle', profile: null, scenes: Object.freeze([]), waiting: false });

  /**
   * @param {object} deps
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} deps.analysis the analysis client
   * @param {import('../../language-engine/analysis/style-compass/store.mjs').StyleCompassStore} deps.store
   * @param {()=>boolean} deps.switchOn the main switch and the switch of this section
   * @param {()=>{chapters:{chapterId:string, sceneIds:string[]}[]}} deps.directory the scene directory of the panel
   * @param {(on:boolean)=>void} [deps.storeSwitch] stores the section switch in the project field
   * @param {()=>void} [deps.release] called once when the model is disposed (stops the listeners of the learning events)
   */
  constructor({ analysis, store, switchOn = () => true, directory, storeSwitch = () => {}, release = () => {} }) {
    this.#analysis = analysis;
    this.#store = store;
    this.#switchOn = switchOn;
    this.#directory = directory;
    this.#storeSwitch = storeSwitch;
    this.#release = release;
    this.#unsubscribe = store.subscribe(() => this.#emit());
  }

  get state() {
    return this.#state;
  }

  get isOn() {
    return this.#switchOn() === true;
  }

  get store() {
    return this.#store;
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit() {
    for (const listener of this.#listeners) listener(this.#state);
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    this.#emit();
  }

  /** Asks the figures once (a newer call makes an older answer disappear). Off: nothing is asked. */
  async refresh({ filters = {} } = {}) {
    const token = this.#sequence.begin();
    if (!this.isOn) {
      this.#set({ phase: 'off', profile: null, waiting: false, refreshing: false });
      return this.#state;
    }
    this.#set({ phase: this.#state.phase === 'ready' ? 'ready' : 'loading', refreshing: true });
    const ask = (metricId, register) =>
      this.#analysis
        .request('metric', { metricId, scope: { kind: 'project' }, filters: filtersFor(filters, register), params: {} })
        .then(normalize, () => ({ status: 'unavailable', reason: 'lost', value: null }));
    const jobs = COMPASS_FIGURES.flatMap(({ metricId, registers }) =>
      registers.map((register) => ({ metricId, register }))
    );
    // One request after the other, with a turn of the event loop between two of them. Each figure computes in one piece and leaves
    // intermediate results behind; asked back to back, the garbage of one figure after the other was still there when the next one
    // started, and the peak of the analysis worker rose by 13 to 15 MiB. In the measurement the order alone changed nothing; the turn
    // of the loop, which lets the memory manager free the garbage, took about 8 MiB of the peak away. The answers are the same. A
    // newer refresh ends this one at the next request, so a superseded run does no further work.
    const replies = [];
    for (const { metricId, register } of jobs) {
      if (!this.#sequence.isCurrent(token)) return this.#state;
      replies.push(await ask(metricId, register));
      await yieldToLoop();
    }
    const wordReplies = [];
    for (const register of WORD_REGISTERS) {
      if (!this.#sequence.isCurrent(token)) return this.#state;
      wordReplies.push(await ask('overview.words', register));
      await yieldToLoop();
    }
    if (!this.#sequence.isCurrent(token)) return this.#state;
    const figures = {};
    jobs.forEach(({ metricId, register }, k) => {
      figures[metricId] ??= {};
      figures[metricId][register] = replies[k];
    });
    const words = Object.fromEntries(WORD_REGISTERS.map((register, k) => [register, wordReplies[k]]));
    const profile = buildObservedProfile({ figures, words });
    const scenes = this.#directory().chapters.flatMap((chapter) =>
      chapter.sceneIds.map((sceneId) => ({ sceneId, chapterId: chapter.chapterId }))
    );
    this.#set({
      phase: 'ready',
      refreshing: false,
      profile,
      scenes: Object.freeze(scenes),
      waiting: profile.rows.some(
        (row) =>
          row.status === 'unavailable' && (row.reason === 'readings-pending' || row.reason === 'lemma-unavailable')
      ),
    });
    return this.#state;
  }

  /** Switches the section on or off: stored in the field, the figures are asked again (off: they are dropped). */
  async setSwitch(on) {
    this.#storeSwitch(on === true);
    return this.refresh();
  }

  /** Drops what is held and every answer on its way (the panel closes or the project changes). */
  reset() {
    this.#sequence.cancel();
    this.#set({ phase: 'idle', profile: null, scenes: Object.freeze([]), waiting: false, refreshing: false });
  }

  dispose() {
    this.reset();
    this.#unsubscribe();
    this.#release();
    this.#release = () => {};
    this.#listeners.clear();
  }

  /** `locked`, `off`, `loading`, `reading`, `noReadings` or null: the note above the profile. */
  noteKey() {
    if (this.#store.isLocked) return 'compass.locked.title';
    if (!this.isOn || this.#state.phase === 'off') return 'compass.off';
    const { phase, profile } = this.#state;
    if (phase === 'idle' || phase === 'loading') return 'compass.loading';
    if (profile?.rows.some((row) => row.reason === 'readings-pending')) return 'compass.reading';
    if (profile?.rows.some((row) => row.reason === 'lemma-unavailable')) return 'compass.noReadings';
    return null;
  }

  valueText(metricId, value, language) {
    if (typeof value !== 'number') return analysisText('value.none', language);
    return metricId === 'speech.share'
      ? `${formatNumber(value * 100, language, 1)} %`
      : formatNumber(value, language, 1);
  }

  #field() {
    return this.#store.isLocked ? { preferences: [], exceptions: [] } : this.#store.state.value;
  }

  /** The rows of the profile for the view; the figures the author watches come first, the order otherwise is that of the table. */
  rows(language) {
    const { profile, scenes } = this.#state;
    if (!profile) return [];
    const field = this.#field();
    const outside = scenesOutsideRange(profile, scenes, field);
    const rows = profile.rows.map((row, index) => {
      const lists = outside.get(keyOf(row.metricId, row.register));
      const fixed = field.preferences.find(
        (p) => p.kind === 'range' && p.metricId === row.metricId && p.register === row.register
      );
      const watched = field.preferences.some(
        (p) => p.kind === 'watch' && p.metricId === row.metricId && p.register === row.register
      );
      const text = (value) => this.valueText(row.metricId, value, language);
      const reasonKey =
        row.reason === 'readings-pending'
          ? 'value.reading'
          : row.reason === 'lemma-unavailable'
            ? 'value.readingsOff'
            : 'compass.row.unavailable';
      return {
        index,
        key: keyOf(row.metricId, row.register),
        metricId: row.metricId,
        register: row.register,
        label: analysisText(`metric.${row.metricId}`, language),
        registerLabel: analysisText(`compass.register.${row.register}`, language),
        status: row.status,
        valueText: row.status === 'unavailable' ? analysisText(reasonKey, language) : text(row.value),
        rangeText:
          row.status === 'ok'
            ? `${text(row.range.low)} – ${text(row.range.high)}`
            : row.status === 'few-scenes'
              ? analysisText('compass.row.few', language)
              : '',
        authorRange: fixed
          ? analysisText('compass.row.authorRange', language, { min: text(fixed.min), max: text(fixed.max) })
          : '',
        watched,
        above: lists.above,
        below: lists.below,
      };
    });
    return rows.sort((a, b) => Number(b.watched) - Number(a.watched) || a.index - b.index);
  }

  /** What one scene is compared with, in words that describe and never grade. */
  statementsOf(sceneId, language) {
    const { profile, scenes } = this.#state;
    const scene = scenes.find((entry) => entry.sceneId === sceneId);
    if (!profile || !scene) return [];
    return compareScene(profile, scene, this.#field()).map((entry) => ({
      ...entry,
      text: this.statementText(entry, language),
    }));
  }

  statementText(entry, language) {
    if (entry.basis === null) return analysisText(`compass.rel.${entry.relation}`, language);
    const text = (value) => this.valueText(entry.metricId, value, language);
    return analysisText(`compass.rel.${entry.relation}.${entry.basis}`, language, {
      low: text(entry.low),
      high: text(entry.high),
    });
  }

  /** The candidates as questions in words, each with the evidence behind it. */
  candidateViews(language) {
    const label = (candidate) => analysisText(`metric.${candidate.metricId}`, language);
    return this.#store.candidates().map((candidate) => {
      const params = {
        key: candidate.key,
        to: candidate.to ?? '',
        scenes: candidate.evidence.scenes,
        ...(candidate.kind === 'widen'
          ? { metric: label(candidate), register: analysisText(`compass.register.${candidate.register}`, language) }
          : {}),
      };
      return {
        candidateKey: candidate.candidateKey,
        kind: candidate.kind,
        text: analysisText(`compass.cand.${candidate.kind}`, language, params),
        canConfirm: candidate.kind !== 'widen' || this.#widenedRange(candidate) !== null,
        sceneIds: candidate.evidence.sceneIds,
      };
    });
  }

  /** The range a "widen" candidate would make: the observed range, stretched to the scenes the author marked. */
  #widenedRange(candidate) {
    const row = this.#state.profile?.rows.find(
      (r) => r.metricId === candidate.metricId && r.register === candidate.register
    );
    if (!row) return null;
    const marked = this.#store.state.value.exceptions
      .filter((e) => e.scopeKind === 'scene' && e.metricId === candidate.metricId && e.register === candidate.register)
      .map((e) => row.sceneValues.get(e.scopeId))
      .filter((value) => typeof value === 'number');
    const values = [...marked, ...(row.range ? [row.range.low, row.range.high] : [])];
    return marked.length === 0 || values.length === 0
      ? null
      : { min: round3(Math.min(...values)), max: round3(Math.max(...values)) };
  }

  /** Confirms a candidate; the author asked for it. Returns the new preference, or null. */
  confirmCandidate(candidateKey) {
    const candidate = this.#store.candidates().find((entry) => entry.candidateKey === candidateKey);
    if (!candidate) return null;
    if (candidate.kind !== 'widen') return this.#store.confirmCandidate(candidateKey);
    const range = this.#widenedRange(candidate);
    return range ? this.#store.confirmCandidate(candidateKey, range) : null;
  }

  /** Watching a figure is a preference of its own; asking again takes it back. */
  toggleWatch(metricId, register) {
    const found = this.#store
      .value()
      .preferences.find((p) => p.kind === 'watch' && p.metricId === metricId && p.register === register);
    if (found) return this.#store.removePreference(found.id);
    return this.#store.addPreference({ kind: 'watch', metricId, register });
  }

  markException({ sceneId, metricId, register }) {
    return this.#store.addException({ scopeKind: 'scene', scopeId: sceneId, metricId, register });
  }
}
