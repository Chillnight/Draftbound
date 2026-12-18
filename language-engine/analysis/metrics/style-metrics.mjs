// The style indicators as metric strategies (package M2-K, descriptive statistics): passive, function verb constructions,
// abstract nouns (nominal style) and fillers, each per 1,000 words of the scope with its places, asked once per register
// through the dialog filter. No verdict: a figure says how often a construct stands, not whether it should. A figure that
// reads the readings of word forms says `unavailable` without them and `updating` while forms are queued (see `placed-metric.mjs`).

import {
  FILLER_DEFINITION_VERSION,
  FUNCTION_VERB_DEFINITION_VERSION,
  NOMINAL_DEFINITION_VERSION,
  PASSIVE_DEFINITION_VERSION,
} from '../style/definitions.mjs';
import { formFlags } from '../style/form-table.mjs';
import { detectAbstractNouns, detectFillers, detectFunctionVerbs } from '../style/indicators.mjs';
import { detectPassive } from '../style/passive.mjs';
import { PlacedMetric, perThousandOutcome } from './placed-metric.mjs';

/** The context of a detector: what it needs of the request, made once per request. */
function detectorContext(ctx) {
  return {
    inScope: (view, i) => ctx.selectors.inScope(view, i),
    foldedOf: (view, i) => ctx.interner.get(view.index.formId[i]),
    formFlags: formFlags(ctx.interner),
    projectWords: ctx.projectWords,
    readings: ctx.readings,
  };
}

/** Runs a detector over the views of the request; the places carry their view. */
const collectWith = (detect) => (ctx) => {
  const detectCtx = detectorContext(ctx);
  const spans = [];
  let unclassified = 0;
  for (const view of ctx.views) {
    const found = detect(view, detectCtx);
    for (const { first, last } of found.spans) spans.push({ view, first, last });
    unclassified += found.unclassified;
  }
  return { spans, unclassified };
};

const indicator = (id, definitionVersion, detect, needs) =>
  new PlacedMetric({
    id,
    definitionVersion,
    unit: 'per 1,000 words',
    needs,
    collect: collectWith(detect),
    outcome: perThousandOutcome,
  });

export const createStyleMetrics = () => [
  indicator('style.passive', PASSIVE_DEFINITION_VERSION, detectPassive, ['lemma', 'verbForms']),
  indicator('style.functionVerb', FUNCTION_VERB_DEFINITION_VERSION, detectFunctionVerbs, ['lemma']),
  indicator('style.nominal', NOMINAL_DEFINITION_VERSION, detectAbstractNouns, ['lemma']),
  indicator('style.filler', FILLER_DEFINITION_VERSION, detectFillers, ['lemma']),
];
