// A figure that has places (package M2-K): a metric strategy whose number is the length of its list of places. One `collect`
// serves both the number (`compute`) and the places (`places`), so that from every number all its places are reachable
// (EX-G02) and the two never differ. The strategy states what its rule needs from the readings of word forms:
//   - 'lemma'     the readings must be available (a bridge to the language core is ready);
//   - 'verbForms' the readings must also carry the verb form of a candidate (the passive, see `style/capabilities.mjs`).
// A figure that is missing something answers with its status and reason (never a zero, EX-G03): `unavailable`
// (`lemma-unavailable`, `verb-forms-unavailable`) or `updating` (`readings-pending`: forms were queued and the next request
// finds them). The places of such a figure are the same status.

import { round3 } from '../aggregate.mjs';

/**
 * @typedef {Object} Collected
 * @property {{view:object, first:number, last:number}[]} [spans]
 */

/** @implements {import('./registry.mjs').MetricStrategy} */
export class PlacedMetric {
  languageIndependent = false;
  dialogAware = true;
  needsKey = false;

  /**
   * @param {{id:string, definitionVersion:string, unit:string, needs?:('lemma'|'verbForms')[],
   *          collect:(ctx:object)=>Collected, outcome:(collected:Collected, ctx:object)=>object,
   *          spansOf?:(collected:Collected)=>{view:object, first:number, last:number}[]}} spec
   */
  constructor({ id, definitionVersion, unit, needs = [], collect, outcome, spansOf = (collected) => collected.spans }) {
    this.id = id;
    this.definitionVersion = definitionVersion;
    this.unit = unit;
    this.needs = needs;
    this.collect = collect;
    this.outcomeOf = outcome;
    this.spansOf = spansOf;
  }

  /** @returns {{blocked:{status:string, reason:string}}|{collected:Collected}} */
  #run(ctx) {
    if (this.needs.length > 0 && !ctx.readings?.available)
      return { blocked: { status: 'unavailable', reason: 'lemma-unavailable' } };
    if (this.needs.includes('verbForms') && !ctx.capabilities?.verbForms)
      return { blocked: { status: 'unavailable', reason: 'verb-forms-unavailable' } };
    const collected = this.collect(ctx);
    if ((ctx.readings?.missing ?? 0) > 0) return { blocked: { status: 'updating', reason: 'readings-pending' } };
    return { collected };
  }

  compute(ctx) {
    const run = this.#run(ctx);
    if (run.blocked) return { value: null, ...run.blocked };
    return this.outcomeOf(run.collected, ctx);
  }

  /** @returns {{status:string, reason?:string, spans:{view:object, first:number, last:number}[]}} */
  places(ctx) {
    const run = this.#run(ctx);
    if (run.blocked) return { ...run.blocked, spans: [] };
    return { status: 'current', spans: this.spansOf(run.collected) };
  }
}

/** The figure has nothing to count in this scope and register (no sentences, no words): not a zero, and not a failure. */
export const noData = (reason) => ({ value: null, status: 'unavailable', reason });

/** Number of words in scope, in total and per scene (the denominator of "per 1,000 words"). */
export function scopeWordCounts({ views, selectors }) {
  const perView = new Map();
  let total = 0;
  for (const view of views) {
    let words = 0;
    for (let i = 0; i < view.index.count; i++) if (selectors.inScope(view, i)) words++;
    perView.set(view, words);
    total += words;
  }
  return { total, perView };
}

/**
 * The outcome of a figure "per 1,000 words": the hits of the rule per 1,000 words of the scope, with the hits as numerator, the
 * words as denominator, the words the rule had to abstain on, and the value per scene.
 * @param {{spans:{view:object}[], unclassified:number}} collected
 */
export function perThousandOutcome(collected, ctx) {
  const { total, perView } = scopeWordCounts(ctx);
  if (total === 0) return noData('no-words');
  const hits = new Map();
  for (const { view } of collected.spans) hits.set(view, (hits.get(view) ?? 0) + 1);
  const perScene = [];
  for (const [view, words] of perView)
    if (words > 0) perScene.push({ sceneId: view.sceneId, value: round3(((hits.get(view) ?? 0) * 1000) / words) });
  return {
    value: round3((collected.spans.length * 1000) / total),
    numerator: collected.spans.length,
    denominator: total,
    sampleSize: total,
    classifiedCount: total - collected.unclassified,
    unclassifiedCount: collected.unclassified,
    perScene,
    occurrences: { total: collected.spans.length },
  };
}
