// The hints view model (package M1b-B, part A): one switch per rule, the hints of the switched-on rules grouped by rule,
// their explanation and limits, a jump to the place, the exceptions "here", "scene" and "project" (review H6: no word and
// no ignore-once for hints), the notice of a failed rule, and the list of hidden hints with a revocation for each decision
// (review H5). DOM-free. With the section off, or with every rule off, nothing is sent: no request and no job.

import { analysisText } from './analysis-i18n.mjs';
import { PERSON_RULE_ID } from '../../language-engine/analysis/findings/person-switch.mjs';
import { resolveAnchor, verifyOccurrence } from '../../language-engine/analysis/anchors.mjs';
import { anchorOf, INTENTIONAL_PERSON_SWITCH } from './review-decisions.mjs';
import { createReadingsRetry, isCompleteReport, isReadingsReason } from './readings-retry.mjs';

export const FINDING_LIMIT = 200;

/** The text of a hint: the template of its rule from the registry, with the finding's parameters filled in. */
export function rationaleOf(finding, texts, language) {
  const template = texts?.[language]?.[finding.rationaleKey] ?? finding.rationaleKey;
  return template.replace(/\{(\w+)\}/g, (match, name) => {
    if (!(name in (finding.params ?? {}))) return match;
    const value = finding.params[name];
    return Array.isArray(value) ? value.join(', ') : String(value);
  });
}

export class FindingsViewModel {
  #analysis;
  #decisions;
  #navigator;
  #rules;
  #readSwitches;
  #switchOn;
  #visible;
  #generation = 0;
  #retry;
  #readingsKey = '';
  #listeners = new Set();
  #last = { scope: { kind: 'project' }, filters: {}, language: 'de' };
  #payload = null;
  #state = Object.freeze({
    phase: 'idle',
    items: [],
    total: 0,
    nextCursor: undefined,
    meta: null,
    revision: '',
    reason: undefined,
    notice: undefined,
    failed: 0,
  });

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {object} options.decisions the ReviewDecisions port
   * @param {{jump:(place:object)=>{state:string}}} options.navigator the occurrence navigator of the editor bridge
   * @param {Array<{ruleId:string, texts:object, local?:boolean}>} options.rules the registry entries: rule id and the rationale
   *   texts; a `local` rule has a switch here but is not asked of the worker (the names rule works in its own section)
   * @param {() => Record<string, boolean>} options.readSwitches the rule switches of the project field
   * @param {() => boolean} [options.switchOn] main switch and the hints section switch
   * @param {(error: unknown) => void} [options.onError] receives the failure of an ask that the model repeats by itself
   * @param {() => boolean} [options.visible] whether the hints section is the one on screen; the hint runs are the heaviest
   *   answers of the analysis, so nothing is asked while it is not (round 2 of the integration)
   */
  constructor({
    analysis,
    decisions,
    navigator,
    rules,
    readSwitches,
    switchOn = () => true,
    visible = () => true,
    onError = () => {},
  }) {
    this.#retry = createReadingsRetry({ onError });
    this.#analysis = analysis;
    this.#decisions = decisions;
    this.#navigator = navigator;
    this.#rules = rules;
    this.#readSwitches = readSwitches;
    this.#switchOn = switchOn;
    this.#visible = visible;
  }

  get state() {
    return this.#state;
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    for (const listener of this.#listeners) listener(this.#state);
  }

  /** The rules as the view shows them: the switch and the texts of the rule (off unless the author switched it on). */
  rules(language = this.#last.language) {
    const switches = this.#readSwitches();
    return this.#rules.map((rule) => ({
      ruleId: rule.ruleId,
      local: rule.local === true,
      on: switches[rule.ruleId] === true,
      title: analysisText(`rule.${rule.ruleId}.title`, language),
      explain: analysisText(`rule.${rule.ruleId}.explain`, language),
      limits: analysisText(`rule.${rule.ruleId}.limits`, language),
    }));
  }

  /** The last answer was incomplete because the readings of the words were missing (a rule that reads them could not run). */
  #waitingForReadings() {
    return (
      (this.#state.phase === 'partial' || this.#state.phase === 'unavailable') && isReadingsReason(this.#state.reason)
    );
  }

  /**
   * An event of the bridge that loads the readings: when the last answer lacked them, the hints are asked again once the readings are
   * complete, once per state of the readings (a bridge that repeats its counts causes no loop). A report that comes while an ask is on
   * its way finds the list not waiting yet: when that ask ends waiting, it is asked once more (`readings-retry.mjs`).
   * @param {{type:string, cached?:number, pending?:number, status?:string}} event
   */
  followReadings(event) {
    if (!this.#waitingForReadings()) {
      if (isCompleteReport(event)) this.#retry.overtake('list');
      return Promise.resolve(this.#state);
    }
    if (event.type === 'progress') {
      if (event.pending > 0) {
        this.#readingsKey = '';
        return Promise.resolve(this.#state);
      }
      const key = `${event.cached}:${event.pending}`;
      if (key === this.#readingsKey) return Promise.resolve(this.#state);
      this.#readingsKey = key;
    } else if (event.status !== 'idle') return Promise.resolve(this.#state);
    return this.refresh();
  }

  /** Nothing is asked again by the model any more (its session ends). */
  dispose() {
    this.#retry.dispose();
  }

  /** Loads the hints of the switched-on rules. Sends nothing when the section is off or no rule is on. */
  refresh(options) {
    return this.#retry.track('list', (call) => this.#load(call.retry ? {} : options), {
      isWaiting: () => this.#waitingForReadings(),
      canRetry: () => this.#visible() && this.#switchOn(),
    });
  }

  async #load({ scope = this.#last.scope, filters = this.#last.filters, language = this.#last.language } = {}) {
    this.#last = { scope, filters, language };
    if (!this.#visible()) return this.#state;
    const token = ++this.#generation;
    if (!this.#switchOn()) {
      this.#set({ phase: 'off', items: [], meta: null, reason: undefined, notice: undefined, failed: 0 });
      return this.#state;
    }
    const on = this.rules(language).filter((rule) => rule.on);
    const empty = { items: [], total: 0, nextCursor: undefined, meta: null, reason: undefined, failed: 0 };
    if (on.length === 0) {
      this.#set({ ...empty, phase: 'disabled', reason: 'rules-off', notice: undefined });
      return this.#state;
    }
    const ruleIds = on.filter((rule) => !rule.local).map((rule) => rule.ruleId);
    if (ruleIds.length === 0) {
      this.#set({ ...empty, phase: 'current', notice: 'find.localOnly' });
      return this.#state;
    }
    this.#set({ phase: 'loading', reason: undefined, notice: undefined });
    const status = await this.#analysis.request('status', { scope, filters });
    if (token !== this.#generation) return this.#state;
    const payload = { revision: status?.revisions?.findings ?? status?.revision, ruleIds, scope, limit: FINDING_LIMIT };
    this.#payload = payload;
    let reply = await this.#analysis.request('findings', payload);
    if (token !== this.#generation) return this.#state;
    if (reply?.status === 'stale' && typeof reply.revision === 'string') {
      reply = await this.#analysis.request('findings', { ...payload, revision: reply.revision });
      if (token !== this.#generation) return this.#state;
    }
    this.#set({
      phase: reply?.status ?? 'unavailable',
      items: (reply?.items ?? []).map((finding, index) => this.#rowOf(finding, index, language)),
      total: reply?.total ?? (reply?.items ?? []).length,
      nextCursor: reply?.nextCursor,
      meta: reply?.meta ?? null,
      revision: reply?.revision ?? payload.revision ?? '',
      reason: reply?.reason,
      failed: Number(reply?.meta?.rulesFailed ?? 0),
    });
    return this.#state;
  }

  /** The next page of hints (a list longer than one page is never cut off silently). */
  async loadMore() {
    const { nextCursor, revision, items } = this.#state;
    if (!nextCursor || !this.#payload) return this.#state;
    const token = this.#generation;
    const reply = await this.#analysis.request('findings', { ...this.#payload, revision, cursor: nextCursor });
    if (token !== this.#generation) return this.#state;
    if (reply?.status !== 'current' && reply?.status !== 'partial') return this.refresh();
    this.#set({
      items: [
        ...items,
        ...(reply.items ?? []).map((finding, k) => this.#rowOf(finding, items.length + k, this.#last.language)),
      ],
      nextCursor: reply.nextCursor,
      total: reply.total ?? this.#state.total,
    });
    return this.#state;
  }

  #rowOf(finding, index, language) {
    const rule = this.#rules.find((entry) => entry.ruleId === finding.ruleId);
    return {
      index,
      findingId: finding.findingId,
      ruleId: finding.ruleId,
      sceneId: finding.primarySpan.sceneId,
      quote: finding.primarySpan.quote,
      place: finding.primarySpan,
      anchor: anchorOf(finding.primarySpan),
      rationale: rationaleOf(finding, rule?.texts, language),
    };
  }

  /** Shows the place of a hint in the editor. */
  jump(index) {
    const item = this.#state.items[index];
    return item ? this.#navigator.jump(item.place) : undefined;
  }

  /** Acts on the displayed passage only if the same row and original text are still current. */
  async reviewPersonSwitch(item, scope, textOf) {
    const row = this.#state.items[item.index];
    if (item.ruleId !== PERSON_RULE_ID || !['occurrence', 'scene', 'project'].includes(scope)) return this.#state;
    const text = textOf(item.sceneId);
    const resolved = resolveAnchor(text, item.anchor);
    if (!['current', 'partial'].includes(this.#state.phase) || row?.findingId !== item.findingId ||
        verifyOccurrence(text, item.place) !== 'current' || resolved.state !== 'current' ||
        resolved.start !== item.place.start || resolved.end !== item.place.end) {
      await this.#after();
      this.#set({ notice: 'person.decisionStale' });
      return this.#state;
    }
    if (scope === 'occurrence') {
      await this.#decisions.exceptHintPlace('allowHere', item.ruleId, item.anchor, INTENTIONAL_PERSON_SWITCH, text);
    } else if (scope === 'scene') {
      await this.#decisions.exceptHintScene(item.ruleId, item.sceneId, INTENTIONAL_PERSON_SWITCH);
    } else {
      await this.#decisions.exceptHintProject(item.ruleId);
    }
    return this.#after();
  }

  /** Exception on one hint place: "here" (`allowHere`). */
  async exceptHere(index, textOf) {
    const item = this.#state.items[index];
    if (!item) return this.#state;
    const text = textOf?.(item.sceneId);
    await this.#decisions.exceptHintPlace('allowHere', item.ruleId, item.anchor, undefined, text);
    return this.#after();
  }

  /** Exception of a rule for the scene of a hint. */
  async exceptScene(index) {
    const item = this.#state.items[index];
    if (!item) return this.#state;
    await this.#decisions.exceptHintScene(item.ruleId, item.sceneId);
    return this.#after();
  }

  /** Exception of a rule for the whole project. */
  async exceptProject(index, reason) {
    const item = this.#state.items[index];
    if (!item) return this.#state;
    await this.#decisions.exceptHintProject(item.ruleId, reason);
    return this.#after();
  }

  /**
   * The hidden hints: the hint decisions of the project, with the rule, the scene and the quote of the place where the
   * decision is about a place, and the state against the current text. Word decisions hide hints too and are listed here as
   * well. Each one can be revoked (review H5).
   * @param {(sceneId: string) => string|null|undefined} textOf
   */
  hiddenHints(textOf) {
    return this.#decisions
      .list()
      .filter((decision) => decision.targetKey.startsWith('hint:') || decision.targetKey.startsWith('word:'))
      .map((decision) => ({
        group: decision.targetKey.startsWith('word:') ? 'word' : 'hint',
        intentional: decision.label === INTENTIONAL_PERSON_SWITCH,
        label: decision.targetKey.startsWith('word:') ? decision.targetKey.slice('word:'.length) : '',
        id: decision.decisionId,
        action: decision.action,
        scopeKind: decision.scope.kind,
        ruleId: decision.targetKey.startsWith('hint:') ? decision.targetKey.split(':')[1] : '',
        sceneId: decision.scope.sceneId ?? null,
        quote: decision.scope.anchor?.quote ?? '',
        reason: decision.reason ?? '',
        state: this.#decisions.stateOf(decision, textOf),
      }));
  }

  /** Withdraws a hint decision; the hint shows again after the hints are asked again. */
  async revoke(decisionId) {
    await this.#decisions.revoke(decisionId);
    return this.#after();
  }

  async #after() {
    return this.refresh({ scope: this.#last.scope, filters: this.#last.filters, language: this.#last.language });
  }
}
