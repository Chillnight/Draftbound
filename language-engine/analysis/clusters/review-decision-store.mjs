// The review decisions of the author (package M1b-A, architecture 3.6): ignore, allow, pin, with an optional reason
// (Leitmotiv). A pure model: it holds the list, validates every change with the schema of the project field, and gives the
// list to an adapter for storing. The adapter is passed in (`{load, save}`); the host maps it to `project.authorAnalysis.
// decisions`, which the backup and the journal carry like any project field (EX-D01, EX-D06). Cluster results and hints
// of part A use the same store; the decisions are applied centrally (decision-matcher.mjs).
//
// Saving is debounced (2 s by default) and collects changes. A failed save keeps the list in memory, reports the error
// through `onError` and is retried with the next change or with `flush()`; nothing is lost silently.
// Time only enters through the injected `now` (the stamp `createdAt` exists in the project field only, never in results).

import { shortHash } from '../hash.mjs';
import { wordTargetKey } from './cluster-kinds.mjs';
import { DECISION_ACTIONS, LIMITS } from '../contracts.mjs';
import { validateAuthorAnalysis } from '../persist-schema.mjs';

/** @typedef {import('../contracts.mjs').ReviewDecision} ReviewDecision */
/**
 * @typedef {Object} DecisionAdapter
 * @property {()=>Promise<ReviewDecision[]>|ReviewDecision[]} load  the stored decisions (empty when there is none)
 * @property {(decisions:ReviewDecision[])=>Promise<void>|void} save  stores the whole list
 */
/** @typedef {{action:string, targetKey:string, scope:object, reason?:string, label?:string}} DecisionInput */

export const DEFAULT_SAVE_DEBOUNCE_MS = 2000;

/** The scope each action needs; a decision with another scope is a mistake of the caller. */
const SCOPE_OF = Object.freeze({
  ignoreOnce: ['occurrence'],
  allowHere: ['occurrence'],
  allowScene: ['scene'],
  allowProject: ['project'],
  allowWord: ['word'],
  pin: ['project', 'word'],
});

export class DecisionInputError extends Error {
  constructor(field) {
    super(`E_DECISION_INVALID:${field}`);
    this.name = 'DecisionInputError';
    this.field = field;
  }
}

/**
 * A word key names one word form in the folded spelling of the index: `word:` plus one word without white space, exactly as
 * `wordTargetKey` writes it. Anything else (empty, upper case, several words) could never be met by a cluster or a hint.
 */
function isWordKey(targetKey) {
  if (typeof targetKey !== 'string' || !targetKey.startsWith('word:')) return false;
  const form = targetKey.slice(5);
  return form.length > 0 && !/\s/u.test(form) && targetKey === wordTargetKey(form);
}

/** Checks the pairing of action, scope and target key (the schema checks shapes, not their meaning). */
function assertCoherent({ action, targetKey, scope }) {
  if (!DECISION_ACTIONS.includes(action)) throw new DecisionInputError('action');
  if (!scope || !SCOPE_OF[action].includes(scope.kind)) throw new DecisionInputError('scope');
  // "Ignore once" and an ambiguous hint "allow here" are bound to the text in which their ordinal was chosen.
  if (
    scope.contentHash !== undefined &&
    action !== 'ignoreOnce' &&
    !(action === 'allowHere' && String(targetKey).startsWith('hint:'))
  )
    throw new DecisionInputError('scope.contentHash');
  if (scope.kind === 'word' && !isWordKey(targetKey)) throw new DecisionInputError('targetKey');
  if (scope.kind !== 'word' && String(targetKey).startsWith('word:')) throw new DecisionInputError('targetKey');
}

/** Identity of a decision: the same action on the same target and place is one decision (adding it again changes nothing). */
export const decisionIdOf = ({ action, targetKey, scope }) => `d-${shortHash([action, targetKey, scope], 24)}`;

const copy = (decision) => structuredClone(decision);

export class ReviewDecisionStore {
  #adapter;
  #now;
  #scheduler;
  #debounceMs;
  #onError;
  #decisions = [];
  #listeners = new Set();
  #timer = null;
  #dirty = false;
  #saving = null;
  #state = 'saved';

  /**
   * @param {{adapter:DecisionAdapter, now?:()=>string, debounceMs?:number, onError?:(error:Error)=>void,
   *          scheduler?:{setTimeout:Function, clearTimeout:Function}}} options
   */
  constructor({
    adapter,
    now = () => new Date().toISOString(),
    debounceMs = DEFAULT_SAVE_DEBOUNCE_MS,
    onError = () => {},
    scheduler = {
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (id) => globalThis.clearTimeout(id),
    },
  }) {
    if (!adapter || typeof adapter.load !== 'function' || typeof adapter.save !== 'function')
      throw new TypeError('ReviewDecisionStore needs an adapter with load() and save()');
    this.#adapter = adapter;
    this.#now = now;
    this.#debounceMs = debounceMs;
    this.#onError = onError;
    this.#scheduler = scheduler;
  }

  /** 'saved', 'pending' (a change waits for the save) or 'error' (the last save failed; the list is kept). */
  get saveState() {
    return this.#state;
  }

  get size() {
    return this.#decisions.length;
  }

  /** Replaces the list by the stored one. Invalid stored data is an error, never dropped silently. */
  async load() {
    const stored = await this.#adapter.load();
    const list = this.#validated(stored ?? []);
    this.#assertLimits(list);
    this.#decisions = list;
    this.#dirty = false;
    this.#state = 'saved';
    this.#notify('load');
    return this.list();
  }

  /** Synchronises an externally bound project list without writing an older in-memory copy back over it. */
  replace(decisions) {
    const list = this.#validated(decisions ?? []);
    this.#assertLimits(list);
    this.#cancelTimer();
    this.#decisions = list;
    this.#dirty = false;
    this.#state = 'saved';
    this.#notify('replace');
    return this.list();
  }

  /** @returns {ReviewDecision[]} copies, in the order of creation */
  list() {
    return this.#decisions.map(copy);
  }

  /** The list in the shape `analysis:configure` carries. */
  snapshot() {
    return this.list();
  }

  get(decisionId) {
    const found = this.#decisions.find((decision) => decision.decisionId === decisionId);
    return found ? copy(found) : undefined;
  }

  /**
   * Adds a decision. The same decision again replaces its reason and keeps its time stamp.
   * @param {DecisionInput} input
   * @returns {ReviewDecision}
   */
  add(input) {
    assertCoherent(input);
    const decisionId = decisionIdOf(input);
    const existing = this.#decisions.find((decision) => decision.decisionId === decisionId);
    const decision = {
      decisionId,
      targetKey: input.targetKey,
      action: input.action,
      scope: input.scope,
      createdAt: existing?.createdAt ?? this.#now(),
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.label ? { label: input.label } : {}),
    };
    const [valid] = this.#validated([decision]);
    const next = existing
      ? this.#decisions.map((entry) => (entry.decisionId === decisionId ? valid : entry))
      : [...this.#decisions, valid];
    this.#assertLimits(next);
    this.#decisions = next;
    this.#changed('add');
    return copy(this.#decisions.find((entry) => entry.decisionId === decisionId));
  }

  /** Takes a decision back (undo of an exception). @returns {boolean} whether it existed */
  remove(decisionId) {
    const next = this.#decisions.filter((decision) => decision.decisionId !== decisionId);
    if (next.length === this.#decisions.length) return false;
    this.#decisions = next;
    this.#changed('remove');
    return true;
  }

  /** Takes back every decision about a target. @returns {number} how many were removed */
  removeForTarget(targetKey) {
    const next = this.#decisions.filter((decision) => decision.targetKey !== targetKey);
    const removed = this.#decisions.length - next.length;
    if (removed > 0) {
      this.#decisions = next;
      this.#changed('remove');
    }
    return removed;
  }

  /** @param {(event:{type:string, decisions:ReviewDecision[]})=>void} listener @returns {()=>void} unsubscribe */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Saves now (a waiting change included). Resolves when the adapter has the list; rejects when the save fails. */
  async flush() {
    this.#cancelTimer();
    while (this.#saving) await this.#saving.catch(() => {});
    if (!this.#dirty) return;
    await this.#save();
  }

  /** Ends the store: a waiting change is saved first, then the listeners are dropped. */
  async dispose() {
    try {
      await this.flush();
    } finally {
      this.#listeners.clear();
    }
  }

  /** Shape check with the schema of the project field; the field name in the error does not carry the list position. */
  #validated(list) {
    try {
      return validateAuthorAnalysis({ version: 1, decisions: list }).decisions;
    } catch (error) {
      throw new DecisionInputError(String(error.message).replace(/^Invalid authorAnalysis: (decisions\.\d+\.)?/, ''));
    }
  }

  /** The limits of the project field, checked by counting (the entries are valid one by one). */
  #assertLimits(list) {
    if (list.length > LIMITS.decisions) throw new DecisionInputError('limit');
    if (list.filter((entry) => entry.scope.kind === 'occurrence').length > LIMITS.anchoredDecisions)
      throw new DecisionInputError('limit.anchored');
  }

  #changed(type) {
    this.#dirty = true;
    this.#state = 'pending';
    this.#notify(type);
    this.#cancelTimer();
    this.#timer = this.#scheduler.setTimeout(() => {
      this.#timer = null;
      this.flush().catch(() => {});
    }, this.#debounceMs);
    this.#timer?.unref?.();
  }

  #cancelTimer() {
    if (this.#timer !== null) this.#scheduler.clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #save() {
    const sent = this.#decisions;
    this.#dirty = false;
    const running = (async () => {
      try {
        await this.#adapter.save(sent.map(copy));
        this.#state = this.#dirty ? 'pending' : 'saved';
      } catch (error) {
        this.#dirty = true;
        this.#state = 'error';
        this.#onError(error);
        throw error;
      }
    })();
    this.#saving = running;
    try {
      await running;
    } finally {
      if (this.#saving === running) this.#saving = null;
    }
  }

  #notify(type) {
    if (this.#listeners.size === 0) return;
    const event = { type, decisions: this.list() };
    for (const listener of this.#listeners) listener(event);
  }
}
