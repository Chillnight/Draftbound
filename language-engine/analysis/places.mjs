// Places behind the built-in figures and list rows (split out of `lists.mjs`, package M2-K, without a change of behaviour):
// the longest sentence, the places of a word group and the places of a word form. Each yields word ranges `{view, first, last}`
// in manuscript order; the caller turns the window it needs into anchors. The places of the rhythm and style figures come from
// their own collectors (`metrics/placed-metric.mjs`).

import { foldForm } from './scene-indexer.mjs';
import { iterateGramPlaces } from './ngrams.mjs';

/** The longest sentence of the views (the first of equal length): one word range, or nothing. */
export function* longestSentencePlace(views) {
  let best = null;
  for (const view of views) {
    const { index } = view;
    for (let k = 0; k < index.sentenceStarts.length; k++) {
      const from = index.sentenceStarts[k];
      const to = (k + 1 < index.sentenceStarts.length ? index.sentenceStarts[k + 1] : index.count) - 1;
      if (!best || to - from + 1 > best.length) best = { view, first: from, last: to, length: to - from + 1 };
    }
  }
  if (best) yield best;
}

/** The places of a word group (`key` = the folded forms separated by a space). */
export function* wordGroupPlaces(views, key, interner, inScope) {
  const tuple = key.split(' ').map((form) => interner.lookup(foldForm(form)));
  if (tuple.length >= 2 && tuple.every((id) => id > 0)) yield* iterateGramPlaces(views, tuple, inScope);
}

/** The places of a word form that the selectors take. */
export function* wordFormPlaces(views, key, interner, selected) {
  const id = interner.lookup(foldForm(key));
  if (id === 0) return;
  for (const view of views) {
    for (let i = 0; i < view.index.count; i++)
      if (view.index.formId[i] === id && selected(view, i)) yield { view, first: i, last: i };
  }
}
