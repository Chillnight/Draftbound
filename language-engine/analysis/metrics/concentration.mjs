// Concentration of a word form (EX-S04): the largest number of occurrences in any window of `windowWords` consecutive
// words of the scope, and where that window starts. Ten hits on 500 words are not the same as ten hits on 80,000.

import { foldForm } from '../scene-indexer.mjs';

export const DEFAULT_CONCENTRATION_WINDOW = 1000;

/**
 * Densest window over ascending word positions.
 * @param {ArrayLike<number>} positions ordinals of the occurrences in the word sequence of the scope
 * @param {number} windowWords window length in words
 * @returns {{count:number, firstOccurrence:number}} firstOccurrence = index into `positions` of the window's first hit
 */
export function peakWindow(positions, windowWords) {
  let best = 0;
  let bestStart = 0;
  let left = 0;
  for (let right = 0; right < positions.length; right++) {
    while (positions[right] - positions[left] >= windowWords) left++;
    if (right - left + 1 > best) {
      best = right - left + 1;
      bestStart = left;
    }
  }
  return { count: best, firstOccurrence: bestStart };
}

/**
 * Positions (ordinals in the word sequence of the scope) of word forms, for several forms in one pass.
 * @param {import('../aggregate.mjs').SceneView[]} views
 * @param {Set<number>} formIds
 * @param {{inScope:Function, passes:Function}} selectors
 * @returns {Map<number, number[]>}
 */
export function collectPositions(views, formIds, selectors) {
  const positions = new Map([...formIds].map((id) => [id, []]));
  let ordinal = 0;
  for (const view of views) {
    const { index } = view;
    for (let i = 0; i < index.count; i++) {
      if (!selectors.inScope(view, i)) continue;
      const list = positions.get(index.formId[i]);
      if (list && selectors.passes(view, i)) list.push(ordinal);
      ordinal++;
    }
  }
  return positions;
}

/** @implements {import('./registry.mjs').MetricStrategy} */
export class ConcentrationMetric {
  id = 'words.concentration';
  definitionVersion = 'concentration-1';
  unit = 'occurrences per window';
  languageIndependent = true;
  dialogAware = true;
  needsKey = true;

  compute({ views, selectors, interner, params }) {
    const windowWords = params.windowWords ?? DEFAULT_CONCENTRATION_WINDOW;
    const id = interner.lookup(foldForm(params.key));
    const positions = id ? (collectPositions(views, new Set([id]), selectors).get(id) ?? []) : [];
    const peak = peakWindow(positions, windowWords);
    return {
      value: peak.count,
      numerator: peak.count,
      denominator: windowWords,
      sampleSize: positions.length,
      firstOccurrence: peak.firstOccurrence,
      occurrences: { total: positions.length },
    };
  }
}
