// AnalysisClient: glue between the editor application and the analysis lane. It builds the scene list from the project,
// the configuration from the project field `authorAnalysis`, and forwards the lifecycle calls of the application
// (`changed`, `projectReplaced`, `projectClosed`) to the AnalysisService. It reads the project only through functions
// passed in (no held project, no held source tracker; a held tracker would throw after its project was replaced).
// No rendering and no DOM: the panel controller (package M1-B) uses this class.

import { ANALYSIS_INDEX_VERSION } from '../../language-engine/analysis/contracts.mjs';
import { validateAuthorAnalysis } from '../../language-engine/analysis/persist-schema.mjs';
import { SceneSynchronizer } from '../../language-engine/analysis/scene-sync.mjs';
import { AnalysisService } from '../../language-engine/analysis/service.mjs';
import { foldForm } from '../../language-engine/analysis/scene-indexer.mjs';
import { listSceneDescriptors } from '../../language-engine/analysis/text-source.mjs';
import { LIMITS } from '../../language-engine/analysis/contracts.mjs';
import { createWordRegExp } from '../../language-engine/analysis/word-pattern.mjs';
import { isBookMetric, validBookReply } from '../../language-engine/analysis/book-profile-contract.mjs';

export const REQUEST_TYPES = Object.freeze({
  metric: 'analysis:metric',
  list: 'analysis:list',
  occurrences: 'analysis:occurrences',
  findings: 'analysis:findings',
  status: 'analysis:status',
  speakers: 'analysis:speakers',
  voices: 'analysis:voices',
});

/**
 * Folded word forms of the project's own words: personal words, words of own dictionaries, titles, aliases and forms of
 * the world entries. Bounded; the result goes into the session configuration (`excludeProjectWords`).
 * @param {object} project
 * @returns {string[]}
 */
export function projectWordsOf(project) {
  const forms = new Set();
  const add = (text) => {
    if (typeof text !== 'string') return;
    for (const match of text.matchAll(createWordRegExp())) {
      if (forms.size >= LIMITS.projectWords) return;
      forms.add(foldForm(match[0]).slice(0, 100));
    }
  };
  for (const word of project?.personalWords ?? []) add(word);
  for (const dictionary of project?.dictionaries ?? []) for (const word of dictionary.words ?? []) add(word);
  for (const entry of project?.world ?? []) {
    add(entry.title);
    add(entry.aliases);
    for (const form of entry.forms ?? []) add(form);
  }
  return [...forms].sort();
}

export class AnalysisClient {
  #service;
  #getProject;
  #owner;
  #opened = false;
  #textGeneration = 0;
  #projectLanguage;

  /**
   * @param {{background:{run:(type:string,payload:object)=>Promise<any>}, getProject:()=>object|null,
   *          getProjectIncarnation:()=>string|number, getSessionEpoch:()=>string|number,
   *          timers?:object, serviceOptions?:object}} deps
   *   `getProject`, `getProjectIncarnation` and `getSessionEpoch` are read functions that are called whenever the value is needed.
   */
  constructor({ background, getProject, getProjectIncarnation, getSessionEpoch, timers, serviceOptions = {} }) {
    this.#getProject = getProject;
    this.#owner = () => ({
      projectId: String(getProject()?.id ?? ''),
      projectIncarnation: String(getProjectIncarnation()),
      sessionEpoch: String(getSessionEpoch()),
    });
    this.#service = new AnalysisService({
      port: { send: (type, payload) => background.run(type, payload) },
      synchronizer: new SceneSynchronizer({ getScenes: () => listSceneDescriptors(getProject()) }),
      ...(timers ? { timers } : {}),
      ...serviceOptions,
    });
  }

  get status() {
    return this.#service.status;
  }

  get indexVersion() {
    return ANALYSIS_INDEX_VERSION;
  }

  onStatus(listener) {
    return this.#service.onStatus(listener);
  }

  /** The configuration of the session from the project field (defaults if the field is missing). */
  #config() {
    const project = this.#getProject();
    const field = validateAuthorAnalysis(project?.authorAnalysis);
    const { switches, settings, pins, decisions } = field;
    return { settings, switches, pins, decisions, projectWords: projectWordsOf(project) };
  }

  /** The panel opened. With the main switch off this sends nothing. */
  async open({ language, priorityIds } = {}) {
    const project = this.#getProject();
    if (!project) return this.#service.status;
    this.#opened = true;
    this.#projectLanguage = project.language ?? 'de-DE';
    return this.#service.open({
      owner: this.#owner(),
      language: language ?? this.#projectLanguage,
      config: this.#config(),
      priorityIds,
    });
  }

  /** The panel closed: the worker state is released at once. */
  close() {
    this.#opened = false;
    this.#service.release();
  }

  /** Settings, switches, pins or decisions changed in the project field. */
  async configure() {
    return this.#opened ? this.#service.configure(this.#config()) : undefined;
  }

  /** Called by the application on every change. Ignored while the panel is closed. */
  changed(source, sceneId) {
    this.#textGeneration++;
    this.#service.changed(source, sceneId);
  }

  projectReplaced() {
    this.#opened = false;
    this.#service.projectReplaced();
  }

  projectClosed() {
    this.#opened = false;
    this.#service.projectClosed();
  }

  /**
   * Questions of the panel. `kind` is one of metric, list, occurrences, findings, status; the payload is the one of the
   * message without `epoch`. Waits while the worker reports `updating` and returns `stale` for an outdated answer.
   */
  request(kind, payload, options) {
    const type = REQUEST_TYPES[kind];
    if (!type) throw new TypeError(`Unknown analysis request: ${kind}`);
    if (kind === 'metric' && isBookMetric(payload.metricId)) return this.#bookMetric(type, payload, options);
    return this.#service.query(type, payload, options);
  }

  async #bookMetric(type, payload, options) {
    const generation = this.#textGeneration, epoch = this.#service.epoch;
    const owner = this.#owner();
    const current = () => {
      const active = this.#owner();
      return !options?.signal?.aborted && epoch === this.#service.epoch && generation === this.#textGeneration &&
        (!this.#opened || this.#projectLanguage === (this.#getProject()?.language ?? 'de-DE')) &&
        owner.projectId === active.projectId && owner.projectIncarnation === active.projectIncarnation &&
        owner.sessionEpoch === active.sessionEpoch;
    };
    const stale = () => ({ status: 'stale', reason: 'superseded', epoch });
    if (!current()) return stale();
    if (this.#service.synchronizing) await this.#service.whenIdle();
    if (!current()) return stale();
    if (this.#service.synchronizing) return { status: 'updating', reason: 'indexing', epoch };
    const reply = await this.#service.query(type, payload, options);
    if (!current()) return stale();
    if (reply?.status !== 'current') return reply;
    const key = typeof payload.params?.key === 'string' ? foldForm(payload.params.key) : undefined;
    return reply.epoch === epoch && validBookReply(reply, payload.metricId, key) ? reply :
      { status: 'corrupt', reason: 'book-profile', epoch };
  }

  /** Sends what could not be delivered (state `stale`). Also runs by itself some seconds after a failed sending. */
  retry() {
    return this.#service.retry();
  }

  /** The host may retry again (the manuscript view is shown): a held automatic retry runs now (H7). */
  resumeRetry() {
    return this.#service.resumeRetry();
  }

  whenIdle() {
    return this.#service.whenIdle();
  }
}

export const createAnalysisClient = (deps) => new AnalysisClient(deps);
