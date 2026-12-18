// The context a metric strategy computes in (see `MetricContext` in `registry.mjs`), and the context of the places of a figure.
// One function builds both, so that a number and its places come from the same inputs (EX-G02). The rhythm and style figures
// (package M2-K) also get the readings of word forms (a handle that counts the forms still waiting, see
// `style/readings-handle.mjs`), the words of the project and the capabilities of the readings.

import { buildExclusionTable, createWordSelectors } from '../aggregate.mjs';
import { defaultStyleCapabilities } from '../style/capabilities.mjs';
import { createReadingsHandle } from '../style/readings-handle.mjs';

/**
 * @param {{session:object, state:{views:object[]}, filters:object, params?:object}} input
 *   `session` is what the lists and the provider know about the session (`SessionAccess`); `readingsPort` and `wordSources` are
 *   optional parts of it.
 * @param {{capabilities?:object}} [options] tests inject the capabilities of the readings
 * @returns {import('./registry.mjs').MetricContext}
 */
export function createMetricContext({ session, state, filters, params = {} }, { capabilities } = {}) {
  const sources = session.wordSources();
  const exclusion = buildExclusionTable(session.interner, filters, sources);
  return {
    views: state.views,
    filters,
    params,
    interner: session.interner,
    selectors: createWordSelectors(filters, exclusion),
    language: session.language(),
    sources,
    projectWords: sources.projectWords ?? new Set(),
    readings: createReadingsHandle(session.readingsPort?.() ?? null, session.interner),
    capabilities: capabilities ?? session.styleCapabilities?.() ?? defaultStyleCapabilities(),
  };
}
