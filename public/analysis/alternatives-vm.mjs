// The view model of the alternatives of one place (package M2-A): it asks for the alternatives of the selected place only when the
// author presses the button, shows them in four depths, and takes one chosen replacement of the depth "same meaning" into the text.
// No DOM here. Everything that can go wrong is a state of the model, not an exception.
//
// The route of a request: the place is checked against the current scene text (a changed place asks nothing), the policy looks at the
// place (speech, name, tag), the utility is asked through the transport of the form lookup (scope `alternatives`; the thesaurus loads
// on the first request), the answer is checked and turned into the alternatives; for a verb of saying a second, small lookup follows.
// The route of an acceptance: one replacement, one place, through the host hook (`edits`): it re-checks identity and text with the
// guard of the corrections of the language core and edits through the editor itself, so format, comment anchors, undo and redo
// are the ones of every other correction. A place that changed since the preview is refused and looked at again. There is no
// function that replaces more than one place.

import { verifyOccurrence } from '../../language-engine/analysis/anchors.mjs';
import {
  buildAlternativesRequest,
  decodeAlternativesResponse,
} from '../../language-engine/analysis/alternatives/alternatives-protocol.mjs';
import {
  planAlternatives,
  refineAlternativesSentence,
  resolveAlternatives,
  takeableReplacements,
} from '../../language-engine/analysis/alternatives/alternatives-policy.mjs';

/** Reasons of the guard that mean: the place is not what was shown. The preview is then checked again. */
const STALE_REASONS = new Set([
  'stale-identity',
  'stale-incarnation',
  'configuration-changed',
  'provider-changed',
  'rule-version-changed',
  'span-text-changed',
  'superseded',
]);
const REQUEST_TIMEOUT_MS = 8000;
const errorKey = (status) =>
  status === 'unsupported' || status === 'invalid' ? `alt.error.${status}` : 'alt.error.unavailable';

/** Names and aliases of the project (its world entries): a word inside one of them gets no alternative. */
export function namesOfProject(project) {
  const names = new Set();
  for (const entry of Array.isArray(project?.world) ? project.world : []) {
    if (typeof entry?.title === 'string') names.add(entry.title.trim());
    if (typeof entry?.aliases === 'string')
      for (const alias of entry.aliases.split(/[,;\n]+/u)) names.add(alias.trim());
  }
  names.delete('');
  return [...names];
}

const idle = Object.freeze({
  phase: 'idle',
  place: null,
  result: null,
  notice: undefined,
  applicable: false,
  applied: null,
});

export class AlternativesViewModel {
  #deps;
  #state = idle;
  #listeners = new Set();
  #sequence = 0;
  #requests = 0;
  #ticket;
  #text = '';
  #activeEdit;

  /**
   * @param {object} deps
   * @param {(sceneId:string)=>string|null} deps.readSceneText canonical text of a scene
   * @param {{check:(place:object)=>{state:string}, jump:(place:object)=>unknown}} deps.navigator
   * @param {()=>{context:(request:object)=>Promise<object>}|null} deps.transport the transport of the language utility, or null
   * @param {()=>{projectId:string, sessionEpoch:string, projectIncarnation:string}} deps.getOwner
   * @param {()=>string} deps.getLanguage
   * @param {()=>string[]} deps.getNames names and aliases of the project
   * @param {()=>boolean} deps.switchOn the section is on (main switch and its own)
   * @param {{ensureConfigured?:()=>Promise<string|false>, prepare:(input:object)=>object|undefined, apply:(ticket:object, replacement:string, signal?:AbortSignal)=>Promise<{ok:boolean, reason?:string}>}|undefined} [deps.edits]
   *   the hook of the host; without it nothing can be taken over (the alternatives are still shown)
   * @param {()=>void} [deps.onApplied] called after a replacement went into the text
   */
  constructor(deps) {
    this.#deps = deps;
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

  /** The text of the project changed: a result on screen belongs to the old text. A running acceptance is not disturbed. */
  noteChange() {
    if (this.#activeEdit || (this.#state.phase !== 'ready' && this.#state.phase !== 'loading')) return;
    this.#sequence++;
    this.#ticket = undefined;
    this.#set({ ...idle, phase: 'stale', place: this.#state.place });
  }

  /** The view must be drawn again (a switch changed). */
  touch() {
    for (const listener of this.#listeners) listener(this.#state);
  }

  /** The selected place changed or the panel is rebuilt: what was shown belongs to another place. */
  reset() {
    this.#sequence++;
    this.#ticket = undefined;
    this.#activeEdit?.controller.abort();
    this.#activeEdit = undefined;
    if (this.#state !== idle) {
      this.#state = idle;
      for (const listener of this.#listeners) listener(this.#state);
    }
  }

  async #ask(request) {
    const transport = this.#deps.transport();
    if (!transport) return { ok: false, status: 'unavailable', reason: 'no-transport' };
    let timer;
    try {
      const answer = await Promise.race([
        transport.context(request),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('TIMEOUT')), REQUEST_TIMEOUT_MS);
        }),
      ]);
      return decodeAlternativesResponse(answer);
    } catch {
      return { ok: false, status: 'unavailable', reason: 'request' };
    } finally {
      clearTimeout(timer);
    }
  }

  #request(plan, extra = {}) {
    return buildAlternativesRequest({
      word: plan.word,
      sentenceInitial: plan.sentenceInitial,
      neighbours: plan.neighbours,
      ...extra,
      requestId: `alt-${++this.#requests}`,
      owner: this.#deps.getOwner(),
      language: this.#deps.getLanguage(),
    });
  }

  /**
   * Asks for the alternatives of a place (an occurrence of the analysis). Nothing is asked of the utility for a place that is not
   * current, for a word that gets no alternative by its place, or while the section is switched off.
   * @param {{sceneId:string, quote:string, prefix:string, suffix:string, start:number, end:number}} place
   */
  async show(place) {
    const run = ++this.#sequence;
    this.#ticket = undefined;
    if (!this.#deps.switchOn()) return this.#set({ ...idle, phase: 'off', place });
    const text = this.#deps.readSceneText(place.sceneId);
    if (verifyOccurrence(text, place) !== 'current') return this.#set({ ...idle, phase: 'stale', place });
    let plan = planAlternatives({ text, start: place.start, end: place.end, names: this.#deps.getNames() });
    if (!plan.ok) return this.#set(this.#none(place, plan.reason));
    this.#set({ ...idle, phase: 'loading', place });
    let first = await this.#ask(this.#request(plan));
    if (run !== this.#sequence) return undefined;
    if (!first.ok) return this.#set({ ...idle, phase: 'error', place, notice: errorKey(first.status) });
    const initialLookup = plan.sentenceInitial;
    plan = refineAlternativesSentence(plan, text, place, first.view.extras);
    if (plan.sentenceInitial !== initialLookup && /^\p{Lu}/u.test(plan.word)) {
      // A capitalised opener needs the core's sentence-initial lookup once its boundary is established.
      first = await this.#ask(this.#request(plan, { neighbours: [] }));
      if (run !== this.#sequence) return undefined;
      if (!first.ok) return this.#set({ ...idle, phase: 'error', place, notice: errorKey(first.status) });
    }
    let step = resolveAlternatives(plan, text, first.view, place);
    if (step.status === 'needs') {
      const second = await this.#ask(this.#request(plan, { lemmas: step.lemmas, neighbours: step.neighbours }));
      if (run !== this.#sequence) return undefined;
      if (!second.ok) return this.#set({ ...idle, phase: 'error', place, notice: errorKey(second.status) });
      step = resolveAlternatives(plan, text, second.view, place, { second: true });
    }
    const result = step.result;
    const replacements = takeableReplacements(result);
    const edits = this.#deps.edits;
    let canPrepare = replacements.length > 0 && !!edits;
    // An explicit request can precede the background language check after a
    // comment or project change. Use the current configuration for this ticket.
    if (canPrepare && edits.ensureConfigured) {
      try { canPrepare = Boolean(await edits.ensureConfigured()); }
      catch { canPrepare = false; }
      if (run !== this.#sequence) return undefined;
    }
    if (this.#deps.readSceneText(place.sceneId) !== text) return this.#set({ ...idle, phase: 'stale', place });
    this.#text = text;
    this.#ticket =
      canPrepare
        ? edits.prepare({
            sceneId: place.sceneId,
            start: place.start,
            end: place.end,
            expected: plan.word,
            replacements,
          })
        : undefined;
    return this.#set({
      ...idle,
      phase: 'ready',
      place,
      result,
      applicable: this.#ticket !== undefined,
      notice: replacements.length > 0 && !this.#ticket ? 'alt.apply.unavailable' : undefined,
    });
  }

  #none(place, reason) {
    return {
      ...idle,
      phase: 'ready',
      place,
      result: {
        version: 'alternatives-1',
        word: place.quote,
        mode: 'general',
        safe: false,
        reason,
        a: [],
        b: [],
        c: [],
        d: [],
      },
    };
  }

  /**
   * Takes one alternative of the depth "same meaning" into the text. One place, one replacement; a place that changed since the
   * preview is refused (and looked at again), a scene that the editor does not show is opened first.
   * @param {number} index index in `state.result.a`
   * @returns {Promise<{ok:boolean, reason?:string}>}
   */
  async apply(index) {
    const state = this.#state;
    const item = state.result?.a?.[index];
    const edits = this.#deps.edits;
    if (state.phase !== 'ready' || !item || !this.#ticket || !edits || this.#activeEdit) {
      if (state.phase === 'ready' && item && !this.#ticket) this.#set({ notice: 'alt.apply.unavailable' });
      return { ok: false, reason: 'not-ready' };
    }
    const ticket = this.#ticket;
    const activeEdit = { ticket, controller: new AbortController() };
    this.#activeEdit = activeEdit;
    const run = this.#sequence;
    try {
      const place = state.place;
      const current = this.#deps.readSceneText(place.sceneId);
      const checked = this.#deps.navigator.check(place);
      if (current !== this.#text || checked.state === 'stale' || checked.state === 'missing')
        return await this.#refuse(place);
      if (checked.state === 'unreachable') {
        this.#deps.navigator.jump(place);
        if (run !== this.#sequence) return { ok: false, reason: 'superseded' };
        this.#set({ notice: 'alt.apply.opened' });
        return { ok: false, reason: 'unreachable' };
      }
      const outcome = await edits.apply(ticket, item.replacement, activeEdit.controller.signal);
      if (outcome?.ok) {
        this.#deps.onApplied?.({ sceneId: place.sceneId, word: state.result.word, replacement: item.replacement });
        if (run !== this.#sequence) return { ok: true };
        if (this.#ticket === ticket) this.#ticket = undefined;
        this.#set({
          ...idle,
          phase: 'applied',
          place,
          applied: { word: state.result.word, replacement: item.replacement },
        });
        return { ok: true };
      }
      if (run !== this.#sequence) return { ok: false, reason: 'superseded' };
      if (STALE_REASONS.has(outcome?.reason)) return await this.#refuse(place);
      this.#ticket = undefined;
      this.#set({ applicable: false, notice: 'alt.apply.unavailable' });
      return { ok: false, reason: outcome?.reason ?? 'not-applicable' };
    } finally {
      if (this.#activeEdit === activeEdit) this.#activeEdit = undefined;
    }
  }

  async #refuse(place) {
    this.#activeEdit = undefined;
    const refresh = this.show(place);
    const run = this.#sequence;
    await refresh;
    if (run !== this.#sequence) return { ok: false, reason: 'superseded' };
    this.#set({ notice: this.#state.phase === 'ready' ? 'alt.apply.stale' : this.#state.notice });
    return { ok: false, reason: 'stale' };
  }
}
