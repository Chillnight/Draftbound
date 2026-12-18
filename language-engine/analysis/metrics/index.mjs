// The metrics of package M1-A in one registry. New figures are appended; ids are never renamed.

import { MetricRegistry } from './registry.mjs';
import { createOverviewMetrics } from './overview.mjs';
import { LemmaFrequencyMetric, WordFrequencyMetric } from './words.mjs';
import { ConcentrationMetric } from './concentration.mjs';
import { createSentenceLengthMetrics } from './sentence-length.mjs';
import { SpeechShareMetric } from './speech-share.mjs';
import { createRhythmMetrics } from './rhythm-metrics.mjs';
import { createStyleMetrics } from './style-metrics.mjs';

export function createDefaultMetricRegistry() {
  const registry = new MetricRegistry();
  for (const metric of [
    ...createOverviewMetrics(),
    new WordFrequencyMetric(),
    new LemmaFrequencyMetric(),
    new ConcentrationMetric(),
    ...createSentenceLengthMetrics(),
    new SpeechShareMetric(),
    // Package M2-K: rhythm and style indicators (appended; ids are never renamed).
    ...createRhythmMetrics(),
    ...createStyleMetrics(),
  ])
    registry.register(metric);
  return registry;
}

export { MetricRegistry };
