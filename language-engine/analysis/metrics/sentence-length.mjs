// Sentence lengths in words (definition `sentence-length-1`, sentence rule `analysis-sentence-1`): median, 90th
// percentile (nearest rank), mean, deviation, and the longest sentence (whose place is served by `analysis:occurrences`).

import { addSentenceLengths, describeHistogram, wordBounds } from '../aggregate.mjs';

/** Word counts per sentence of a view (words inside a selection range only). Added into `histogram`. */
export function histogramOfViews(views) {
  const histogram = new Map();
  for (const view of views) {
    if (!view.range) {
      addSentenceLengths(histogram, view.index);
      continue;
    }
    const { index } = view;
    const [lo, hi] = wordBounds(view);
    let run = 0;
    for (let i = lo; i < hi; i++) {
      run++;
      if (i + 1 === hi || index.sentence[i + 1] !== index.sentence[i]) {
        histogram.set(run, (histogram.get(run) ?? 0) + 1);
        run = 0;
      }
    }
  }
  return histogram;
}

const STATS = Object.freeze({
  median: { id: 'sentences.lengthMedian', pick: (d) => d.median },
  p90: { id: 'sentences.lengthP90', pick: (d) => d.p90 },
  mean: { id: 'sentences.lengthMean', pick: (d) => d.mean },
  deviation: { id: 'sentences.lengthDeviation', pick: (d) => d.deviation },
  longest: { id: 'sentences.longest', pick: (d) => d.longest },
});

/** @implements {import('./registry.mjs').MetricStrategy} */
export class SentenceLengthMetric {
  /** @param {keyof typeof STATS} stat */
  constructor(stat) {
    this.stat = STATS[stat];
    this.id = this.stat.id;
    this.definitionVersion = 'sentence-length-1';
    this.unit = 'words per sentence';
    this.languageIndependent = false;
    this.dialogAware = false;
    this.needsKey = false;
  }

  compute({ views }) {
    const described = describeHistogram(histogramOfViews(views));
    if (!described) return { value: null, status: 'unavailable', reason: 'no-sentences' };
    const outcome = { value: this.stat.pick(described), sampleSize: described.total };
    if (this.stat.id === 'sentences.longest') outcome.occurrences = { total: 1 };
    return outcome;
  }
}

export const createSentenceLengthMetrics = () => Object.keys(STATS).map((stat) => new SentenceLengthMetric(stat));
