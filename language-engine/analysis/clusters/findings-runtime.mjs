// The hint side of one analysis session (package M1b-A): answers `analysis:findings` with the hints of part A. The
// detectors come from the registry (an ordered list of `{detector, texts}`, owned by the integrator, E14). This module
//   - runs the detectors that are switched on (`switches.rules[ruleId] === true`; all hint rules are off by default),
//   - checks every hint it receives (rule, scene, revision, quotes, context and ordinal of the anchors in the text) and
//     drops what fails,
//   - isolates the detectors: one that throws is switched off for the rest of the run and reported, the others go on,
//   - applies the review decisions centrally (decision-matcher.mjs): the detectors never see a decision,
//   - orders the hints (scene order, position, order of the registry) and pages them.
// Runs go through the queue of the session (run-scheduler.mjs) and end at the next slice when the session is released or a
// scene changes. Hints are `editorial_hint`: they appear only in the analysis view (EX-G07).

import { ESTIMATE } from '../cache-estimates.mjs';
import { LIMITS } from '../contracts.mjs';
import { pageOf } from '../aggregate.mjs';
import { captureAnchor, resolveAnchor } from '../anchors.mjs';
import { createDetectorContext } from '../detector-context.mjs';
import { stableStringify } from '../hash.mjs';
import { scopeKey } from '../revision.mjs';
import { cursorMatches, decodeCursor, encodeCursor, pageResult } from '../results.mjs';
import { SliceCancelled, macrotaskYield } from '../slicing.mjs';
import { applyDecisionsToFindings } from './decision-matcher.mjs';
import { prepareRequest } from './request-gate.mjs';

const DEFAULT_SLICE_WORDS = 50_000;

const stale = (epoch, reason, revision) => pageResult({ epoch, revision: revision ?? '', status: 'stale', reason });
const NO_FILTERS = Object.freeze({});

/**
 * Does a hint belong to the detector and the scene, and do its anchors say what the text says? The anchor of the primary
 * span must be the one the text gives for that span (quote, context of 32 characters on each side, ordinal): the target
 * key of a decision is made of exactly these fields, so a wrong context would hide the hint from every decision. Related
 * spans must resolve in the text of the scene; quotes of evidence spans must stand where they say.
 */
export function isValidFinding(finding, detector, view, revision) {
  const span = finding?.primarySpan;
  if (!span || finding.ruleId !== detector.ruleId || finding.revision !== revision) return false;
  if (finding.kind !== 'editorial_hint' || span.sceneId !== view.sceneId) return false;
  const { text } = view;
  const stands = (item) =>
    Number.isInteger(item?.start) &&
    Number.isInteger(item?.end) &&
    item.start >= 0 &&
    item.start < item.end &&
    item.end <= text.length &&
    text.slice(item.start, item.end) === item.quote;
  if (!stands(span) || !Array.isArray(finding.evidenceSpans) || !finding.evidenceSpans.every(stands)) return false;
  const expected = captureAnchor(text, view.sceneId, span.start, span.end);
  if (
    expected.quote !== span.quote ||
    expected.prefix !== span.prefix ||
    expected.suffix !== span.suffix ||
    expected.ordinal !== span.ordinal
  )
    return false;
  const related = finding.relatedSpans ?? [];
  return (
    Array.isArray(related) &&
    related.every((anchor) => anchor?.sceneId === view.sceneId && resolveAnchor(text, anchor).state === 'current')
  );
}

export class FindingsRuntime {
  #session;
  #registry;
  #scheduler;
  #sliceWords;
  #yieldFn;
  #lemmasFor;
  #lemmaReady;
  #cache = new Map();
  #maxEntries = 4;
  #maxBytes = 16 * 1024 * 1024;

  /**
   * @param {{session:object, registry:readonly {detector:import('../contracts.mjs').FindingDetector}[],
   *          scheduler:import('./run-scheduler.mjs').RunScheduler, sliceWords?:number, yieldFn?:()=>Promise<void>,
   *          lemmasFor?:(view:object)=>object|undefined, lemmaReady?:()=>boolean}} deps
   *   lemmasFor: lemma access of a scene for detectors that need readings (M1-K); without it such detectors abstain.
   *   lemmaReady: whether the readings can be read at all; with it a detector that needs readings is reported as
   *   unavailable (`lemma-unavailable`) while they cannot, instead of running and abstaining silently.
   */
  constructor({
    session,
    registry,
    scheduler,
    sliceWords = DEFAULT_SLICE_WORDS,
    yieldFn = macrotaskYield,
    lemmasFor,
    lemmaReady,
  }) {
    this.#session = session;
    this.#registry = registry;
    this.#scheduler = scheduler;
    this.#sliceWords = sliceWords;
    this.#yieldFn = yieldFn;
    this.#lemmasFor = lemmasFor;
    this.#lemmaReady = lemmaReady;
  }

  /** Drops the cached results (a heavy run of another family is about to start). */
  releaseCaches() {
    this.#cache.clear();
  }

  /** Sizes only, for diagnostics and tests. */
  cacheStats() {
    let bytes = 0;
    for (const entry of this.#cache.values()) bytes += entry.bytes;
    return { entries: this.#cache.size, bytes };
  }

  #remember(key, entry) {
    this.#cache.set(key, entry);
    let bytes = 0;
    for (const value of this.#cache.values()) bytes += value.bytes;
    for (const oldKey of this.#cache.keys()) {
      if (this.#cache.size <= 1 || (this.#cache.size <= this.#maxEntries && bytes <= this.#maxBytes)) break;
      bytes -= this.#cache.get(oldKey).bytes;
      this.#cache.delete(oldKey);
    }
  }

  /** Detectors that are switched on and wanted, in registry order, split by whether they can read here. */
  #wanted(request) {
    const rules = this.#session.config.switches.rules;
    const named = request.ruleIds.length > 0 ? new Set(request.ruleIds) : null;
    const lemmaOk = this.#lemmaReady
      ? this.#lemmaReady()
      : this.#session.lemmaAvailable() || this.#lemmasFor !== undefined;
    const run = [];
    const unavailable = [];
    for (const { detector } of this.#registry) {
      if (rules[detector.ruleId] !== true || (named && !named.has(detector.ruleId))) continue;
      if (detector.requires.includes('lemma') && !lemmaOk) unavailable.push(detector.ruleId);
      else run.push(detector);
    }
    return { run, unavailable };
  }

  /** One run: every wanted detector over every scene of the scope, hints checked and ordered. */
  async #compute(state, revision, wanted, run) {
    const session = this.#session;
    const startRows = session.rows();
    const found = [];
    const failed = new Set();
    let rejected = 0;
    let spent = 0;
    let done = 0;
    const total = Math.max(1, state.views.length);
    for (const [order, view] of state.views.entries()) {
      if (run.cancelled || session.disposed || session.rows() !== startRows) throw new SliceCancelled();
      const context = createDetectorContext({
        sceneId: view.sceneId,
        text: view.text,
        index: view.index,
        revision,
        config: { settings: session.config.settings, ruleSwitches: session.config.switches.rules, decisions: [] },
        lemmas: this.#lemmasFor?.(view),
      });
      for (const [position, detector] of wanted.run.entries()) {
        if (failed.has(detector.ruleId)) continue;
        try {
          for (const finding of detector.detect(context)) {
            if (isValidFinding(finding, detector, view, revision)) found.push({ finding, order, position });
            else rejected++;
          }
        } catch {
          // A detector that throws is out for the rest of the run, and what it delivered before is dropped: the other detectors go on.
          failed.add(detector.ruleId);
        }
      }
      spent += view.index.count + 1;
      run.progress = { done: ++done, total };
      if (spent >= this.#sliceWords) {
        spent = 0;
        await this.#yieldFn();
      }
    }
    found.sort(
      (a, b) =>
        a.order - b.order ||
        a.finding.primarySpan.start - b.finding.primarySpan.start ||
        a.position - b.position ||
        (a.finding.findingId < b.finding.findingId ? -1 : a.finding.findingId > b.finding.findingId ? 1 : 0)
    );
    const unique = [];
    const seen = new Set();
    for (const { finding } of found) {
      if (failed.has(finding.ruleId)) continue;
      if (seen.has(finding.findingId)) continue;
      seen.add(finding.findingId);
      unique.push(finding);
    }
    const contentHashes = new Map(state.views.map((view) => [view.sceneId, view.contentHash]));
    const sceneTexts = new Map(state.views.map((view) => [view.sceneId, view.text]));
    const { visible, hidden } = applyDecisionsToFindings(unique, session.config.decisions, { contentHashes, sceneTexts });
    return {
      config: session.revisions.findings,
      viewKey: state.views.map((view) => `${view.sceneId}:${view.contentHash}`).join('|'),
      findings: visible,
      hidden: hidden.length,
      rejected,
      failed: [...failed],
      rulesRun: wanted.run.length - failed.size,
      bytes: unique.length * ESTIMATE.hint + 256,
    };
  }

  /** @returns {Promise<import('../contracts.mjs').Page>} */
  async page(request) {
    const session = this.#session;
    const current = session.revisions.findings;
    for (const [key, entry] of this.#cache) if (entry.config !== current) this.#cache.delete(key);
    const gate = prepareRequest(session, { ...request, filters: NO_FILTERS }, 'findings');
    if (gate.page) return gate.page;
    const { epoch, state, revision } = gate;
    const wanted = this.#wanted(request);
    if (wanted.run.length === 0 && wanted.unavailable.length === 0)
      return pageResult({ epoch, revision, status: 'disabled', reason: 'rules-off' });

    const ruleKey = wanted.run.map((detector) => detector.ruleId).join(',');
    const entryKey = `${revision}|${scopeKey(request.scope)}|${ruleKey}`;
    const requestKey = stableStringify({ family: 'findings', scope: scopeKey(request.scope), rules: ruleKey });
    let offset = 0;
    if (request.cursor) {
      const decoded = decodeCursor(request.cursor);
      if (!cursorMatches(decoded, epoch, revision, requestKey)) return stale(epoch, 'cursor', revision);
      offset = decoded.offset;
    }
    let entry = this.#cache.get(entryKey);
    if (!entry && wanted.run.length > 0) {
      const outcome = await this.#scheduler.request(
        `findings|${entryKey}`,
        async (run) => {
          const made = await this.#compute(state, revision, wanted, run);
          this.#remember(entryKey, made);
          return made;
        },
        'findings'
      );
      if (outcome.updating) return pageResult({ epoch, revision, status: 'updating', progress: outcome.progress });
      if (outcome.failed)
        return pageResult({ epoch, revision, status: outcome.failed.status, reason: outcome.failed.reason });
      entry = outcome.value ?? this.#cache.get(entryKey);
      if (!entry) return pageResult({ epoch, revision, status: 'updating', progress: { done: 0, total: 1 } });
    }
    const findings = entry?.findings ?? [];
    if (entry && entry.viewKey !== state.views.map((view) => `${view.sceneId}:${view.contentHash}`).join('|'))
      return stale(epoch, 'revision', revision);
    const slice = pageOf(findings, offset, request.limit, LIMITS.reachable);
    const damaged = state.limited + state.corrupt > 0;
    const failedRules = entry?.failed ?? [];
    const nothingRan = wanted.run.length > 0 && failedRules.length === wanted.run.length;
    const partial = damaged || failedRules.length > 0 || wanted.unavailable.length > 0 || (entry?.rejected ?? 0) > 0;
    return pageResult({
      epoch,
      revision,
      items: slice.items,
      total: slice.total,
      reachable: slice.reachable,
      truncated: slice.truncated,
      nextCursor: slice.nextOffset === null ? undefined : encodeCursor(epoch, revision, slice.nextOffset, requestKey),
      status: nothingRan ? 'unavailable' : partial ? 'partial' : 'current',
      reason: damaged
        ? 'budget-limited'
        : failedRules.length > 0
          ? 'detector-failed'
          : wanted.unavailable.length > 0
            ? 'lemma-unavailable'
            : (entry?.rejected ?? 0) > 0
              ? 'invalid-finding'
              : undefined,
      meta: {
        hints: findings.length,
        hidden: entry?.hidden ?? 0,
        rejected: entry?.rejected ?? 0,
        rulesRun: entry?.rulesRun ?? 0,
        rulesFailed: failedRules.length,
        rulesUnavailable: wanted.unavailable.length,
      },
    });
  }
}
