// Metric registry: one strategy object per figure (`id`, `definitionVersion`, `compute`). A strategy states which
// conditions it supports; the registry checks them before `compute`, so that an unsupported combination is a clear
// status and never a silent zero (EX-G03).

/**
 * @typedef {Object} MetricContext
 * @property {import('../aggregate.mjs').SceneView[]} views   scenes of the scope, all indexed
 * @property {import('../contracts.mjs').AnalysisFilters} filters
 * @property {import('../contracts.mjs').AnalysisParams} params
 * @property {import('../string-interner.mjs').StringInterner} interner
 * @property {{inScope:Function, passes:Function, selected:Function}} selectors
 * @property {string} language
 */
/**
 * @typedef {Object} MetricOutcome
 * @property {number|null} value @property {number} [numerator] @property {number} [denominator] @property {number} [sampleSize]
 * @property {number} [classifiedCount] @property {number} [unclassifiedCount] @property {{sceneId:string,value:number}[]} [perScene]
 * @property {{total:number}} [occurrences] @property {number} [firstOccurrence]
 * @property {'current'|'unavailable'|'unsupported'} [status] @property {string} [reason]
 */
/**
 * @typedef {Object} MetricStrategy
 * @property {string} id @property {string} definitionVersion @property {string} unit
 * @property {boolean} languageIndependent  false: only for German ('en' gives unsupported)
 * @property {boolean} dialogAware          false: a speech filter other than 'all' gives unsupported
 * @property {boolean} needsKey             requires `params.key`
 * @property {(ctx:MetricContext)=>MetricOutcome} compute
 */

export class MetricRegistry {
  #strategies = new Map();

  /** @param {MetricStrategy} strategy */
  register(strategy) {
    if (this.#strategies.has(strategy.id)) throw new Error(`Metric already registered: ${strategy.id}`);
    this.#strategies.set(strategy.id, strategy);
    return this;
  }

  has(id) {
    return this.#strategies.has(id);
  }

  /** @returns {MetricStrategy|undefined} */
  get(id) {
    return this.#strategies.get(id);
  }

  ids() {
    return [...this.#strategies.keys()];
  }

  /**
   * Checks the conditions of a strategy against a request. Returns `null` when the metric may run, else the status.
   * @param {MetricStrategy} strategy
   * @param {{language:string, filters:object, params:object, lemmaAvailable:boolean}} request
   */
  precondition(strategy, { language, filters, params, lemmaAvailable }) {
    if (language === 'en' && !strategy.languageIndependent) return { status: 'unsupported', reason: 'language' };
    if (filters.dialog && filters.dialog !== 'all' && !strategy.dialogAware)
      return { status: 'unsupported', reason: 'filter-dialog' };
    if (filters.pos?.length) {
      // The word class filter belongs to the word list (`word-class.mjs`); a figure does not count by class and says so.
      return lemmaAvailable
        ? { status: 'unsupported', reason: 'filter-pos' }
        : { status: 'unavailable', reason: 'lemma-unavailable' };
    }
    if (strategy.needsKey && !params.key) return { status: 'unsupported', reason: 'key-required' };
    return null;
  }
}
