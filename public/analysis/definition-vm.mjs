// Definitions of the figures and lists for the info buttons (EX-UI09, Z-02): what is counted, the denominator, the
// exclusions and the unclassified share, with the definition version and the unit from the metric registry. Pure; the
// texts come from the panel's text table, so every figure has a text in German and in English.

import { analysisText, hasAnalysisText } from './analysis-i18n.mjs';
import { createDefaultMetricRegistry } from '../../language-engine/analysis/metrics/index.mjs';
import { WORD_CLASS_DEFINITION_VERSION } from '../../language-engine/analysis/word-class.mjs';

/** List definitions that are not metrics but are shown with the same info button. */
const LIST_DEFINITIONS = Object.freeze({
  words: 'def.list.words',
  ngrams: 'def.list.ngrams',
  wordClass: 'def.list.wordClass',
});
/** The version of a list definition; the lists themselves are `lists-1`, the word class filter has its own (M2-1). */
const LIST_VERSIONS = Object.freeze({ wordClass: WORD_CLASS_DEFINITION_VERSION });

/** One registry for the whole panel (H3): it is built on first use, not per figure. */
let sharedRegistry = null;
const defaultRegistry = () => {
  sharedRegistry ??= createDefaultMetricRegistry();
  return sharedRegistry;
};

/**
 * @param {string} id a metric id, or `list.words` / `list.ngrams` / `list.wordClass`
 * @param {'de'|'en'} language
 * @param {{get:(id:string)=>any}} [registry]
 * @returns {{id:string, definitionVersion:string, unit:string, text:string}}
 */
export function definitionOf(id, language, registry = defaultRegistry()) {
  if (id.startsWith('list.')) {
    const key = LIST_DEFINITIONS[id.slice(5)];
    return {
      id,
      definitionVersion: LIST_VERSIONS[id.slice(5)] ?? 'lists-1',
      unit: '',
      text: key ? analysisText(key, language) : analysisText('def.unknown', language),
    };
  }
  const strategy = registry.get(id);
  const key = `def.${id}`;
  if (!strategy || !hasAnalysisText(key)) {
    return { id, definitionVersion: '', unit: '', text: analysisText('def.unknown', language) };
  }
  return { id, definitionVersion: strategy.definitionVersion, unit: strategy.unit, text: analysisText(key, language) };
}

/** Ids of the metrics that have a definition text (the test checks that this covers the registry). */
export function definedMetricIds(registry = defaultRegistry()) {
  return registry.ids().filter((id) => hasAnalysisText(`def.${id}`));
}
