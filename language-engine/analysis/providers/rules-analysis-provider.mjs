// The rules provider: figures from the scene indexes by counting rules (source 'rules', confidence 'count'). It is the
// only provider of stage 1. A model provider registers later with the same contract (`source: 'model'`, status
// 'proposed'); nothing in the panel or in the contracts changes for that (guide 04 section 4).
//
// Besides the contract method `analyse` (one figure), the rules provider serves the pages of lists and places
// (`list`, `occurrences`) through the list engine; these are extensions of this provider, not of the contract.

import { ListEngine } from '../lists.mjs';
import { createMetricContext } from '../metrics/context.mjs';
import { createDefaultMetricRegistry } from '../metrics/index.mjs';
import { computeRevision } from '../revision.mjs';
import { missingStatistic, response, statisticResult } from '../results.mjs';
import { STYLE_DEFINITIONS_ID } from '../style/definitions.mjs';

/** @implements {import('../contracts.mjs').AnalysisProvider} */
export class RulesAnalysisProvider {
  id = 'rules';
  kind = /** @type {const} */ ('rules');
  #session;
  #metrics;
  #lists;

  /**
   * @param {{session:import('../lists.mjs').SessionAccess, metrics?:import('../metrics/registry.mjs').MetricRegistry, lists?:ListEngine,
   *          listOptions?:object}} deps
   */
  constructor({ session, metrics = createDefaultMetricRegistry(), lists, listOptions = {} }) {
    this.#session = session;
    this.#metrics = metrics;
    // The figures that have places (rhythm and style, package M2-K) serve them through the list engine, from the same collector.
    this.#lists =
      lists ??
      new ListEngine({
        session,
        placedMetric: (metricId) => {
          const strategy = metrics.get(metricId);
          return typeof strategy?.places === 'function' ? strategy : undefined;
        },
        ...listOptions,
      });
  }

  /** @returns {import('../contracts.mjs').ProviderCapabilities} */
  capabilities() {
    return {
      metrics: this.#metrics.ids(),
      clusterKinds: [],
      rules: [],
      needs: ['segmentation', 'speech'],
      revisions: {
        metrics: `overview-1/words-1/concentration-1/sentence-length-1/speech-share-1/${STYLE_DEFINITIONS_ID}`,
        ngrams: 'ngrams-1',
      },
    };
  }

  /**
   * One figure. `request.features` holds exactly one metric id.
   * @param {import('../contracts.mjs').AnalysisRequest} request
   * @param {{signal?:AbortSignal}} [options]
   * @returns {Promise<import('../contracts.mjs').AnalysisResponse>}
   */
  async analyse(request, { signal } = {}) {
    const session = this.#session;
    const epoch = session.epoch();
    const answer = (result) =>
      response({
        epoch,
        status: result.status,
        reason: result.reason,
        revision: result.revision,
        progress: result.progress,
        result,
      });
    const metricId = request.features[0];
    const strategy = request.features.length === 1 ? this.#metrics.get(metricId) : undefined;
    const missing = (status, reason, revision = '', progress) =>
      answer(
        missingStatistic({
          epoch,
          revision,
          metricId: metricId ?? '',
          scope: request.scope,
          status,
          reason,
          progress,
          definitionVersion: strategy?.definitionVersion,
          unit: strategy?.unit,
        })
      );
    if (!strategy) return missing('unsupported', 'metric');
    const blocked = this.#metrics.precondition(strategy, {
      language: session.language(),
      filters: request.filters,
      params: request.params ?? {},
      lemmaAvailable: session.lemmaAvailable(),
    });
    if (blocked) return missing(blocked.status, blocked.reason);
    const state = session.resolve(request.scope, request.filters);
    const revision = computeRevision({
      family: 'metrics',
      indexVersion: session.indexVersion(),
      language: session.language(),
      configRevision: session.configRevisions().metrics,
      scope: request.scope,
      rows: state.rows,
    });
    if (signal?.aborted) return missing('stale', 'aborted', revision);
    if (request.revision && request.revision !== revision) return missing('stale', 'revision', revision);
    if (state.rows.length === 0) return missing('unavailable', 'empty-scope', revision);
    if (state.pending > 0)
      return missing('updating', undefined, revision, { done: state.views.length, total: state.rows.length });
    const outcome = strategy.compute(
      createMetricContext({ session, state, filters: request.filters, params: request.params ?? {} })
    );
    const damaged = state.limited > 0 || state.corrupt > 0;
    const status = outcome.status ?? (damaged ? 'partial' : 'current');
    const reason =
      outcome.reason ??
      (damaged && !outcome.status ? (state.corrupt > 0 ? 'corrupt-index' : 'budget-limited') : undefined);
    return answer(statisticResult({ epoch, revision, strategy, scope: request.scope, outcome, status, reason }));
  }

  /** @returns {Promise<import('../contracts.mjs').Page>} */
  list(request) {
    return this.#lists.page(request);
  }

  /** @returns {import('../contracts.mjs').Page} */
  occurrences(request) {
    return this.#lists.occurrences(request);
  }

  /** True for a figure that serves its own places (the rhythm and style figures): its request is heavy (see `heavy-requests.mjs`). */
  isHeavyMetric(metricId) {
    return typeof this.#metrics.get(metricId)?.places === 'function';
  }

  /** The queue of the heavy runs of the session (see `ListEngine.serial`). */
  serial(task, kind) {
    return this.#lists.serial(task, kind);
  }

  /** A heavy family names the function that drops its cached results (see `ListEngine.registerHeavy`). */
  registerHeavy(kind, release) {
    this.#lists.registerHeavy(kind, release);
  }

  /** Sizes of the list cache (numbers only). */
  cacheStats() {
    return this.#lists.cacheStats();
  }

  /** Drops cached lists and cancels list runs of these families (all when omitted). */
  invalidate(families) {
    this.#lists.invalidate(families);
  }
}
