// Word figures: number of distinct word forms. Base forms need a lemma provider (stage 2) and are `unavailable`
// without one. The raw type-token ratio is deliberately not offered as a quality score (EX-S06).

import { countForms } from '../aggregate.mjs';

/** @implements {import('./registry.mjs').MetricStrategy} */
export class WordFrequencyMetric {
  id = 'words.distinctForms';
  definitionVersion = 'words-1';
  unit = 'forms';
  languageIndependent = true;
  dialogAware = true;
  needsKey = false;

  compute({ views, selectors, interner }) {
    const counted = countForms(views, selectors, interner);
    let forms = 0;
    for (let id = 1; id < counted.counts.length; id++) if (counted.counts[id] > 0) forms++;
    return { value: forms, denominator: counted.selectedWords, sampleSize: counted.selectedWords };
  }
}

/** Distinct base forms: needs readings. Without a lemma provider the figure abstains. */
export class LemmaFrequencyMetric {
  id = 'words.distinctLemmas';
  definitionVersion = 'words-1';
  unit = 'lemmas';
  languageIndependent = false;
  dialogAware = true;
  needsKey = false;

  compute({ views, selectors }) {
    const lemmas = new Set();
    let selected = 0;
    let unresolved = 0;
    for (const view of views) {
      for (let i = 0; i < view.index.count; i++) {
        if (!selectors.selected(view, i)) continue;
        selected++;
        const lemmaId = view.index.lemmaId[i];
        if (lemmaId === 0) unresolved++;
        else lemmas.add(lemmaId);
      }
    }
    if (selected === 0 || unresolved === selected)
      return { value: null, status: 'unavailable', reason: 'lemma-unavailable' };
    return {
      value: lemmas.size,
      denominator: selected,
      classifiedCount: selected - unresolved,
      unclassifiedCount: unresolved,
      sampleSize: selected,
    };
  }
}
