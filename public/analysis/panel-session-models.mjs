// The view models of an open panel session (split out of the controller, package M2-K, without a change of behaviour): the
// overview, the word and word group lists and the places. The controller keeps the session and hands over what the models need.

import { OccurrencesViewModel } from './occurrences-vm.mjs';
import { OverviewViewModel } from './overview-vm.mjs';
import { pinnedKeysOf } from './panel-settings.mjs';
import { initialWordVisibility, visibilityFilters } from './word-visibility.mjs';
import { WorkComparisonModel } from './work-comparison-vm.mjs';
import { WordsViewModel } from './words-vm.mjs';

/**
 * @typedef {Object} PanelServices
 * @property {Function} createWindowedList the virtualised list (windowed-list.mjs)
 * @property {Function} editorMapping offsets of a scene to editor ranges (editor-mapping.mjs)
 * @property {Function} [beginEditorNavigation] starts a navigation shared with search and review
 * @property {Function} [revealSelection] scrolls the paper viewport to the selected text
 * @property {Function} getWritingStats the writing statistics (author-tools.mjs)
 * @property {() => string} uiLanguage the language of the interface, 'de' or 'en' (i18n.mjs)
 */

export function releaseSession(session) {
  session.comparison.dispose();
  session.review.dispose();
  session.boards.dispose();
  session.alternatives.dispose();
  for (const section of session.sections.values()) section.dispose();
  session.placesVisibilityStop?.();
  session.view.dispose();
}

/**
 * @param {object} options
 * @param {object} options.client the analysis client
 * @param {object} options.field the validated project field (its pins start the word list)
 * @param {(keys:string[])=>void} options.storePins stores the pins of the word list
 * @param {object} options.navigator the occurrence navigator of the editor bridge
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}} options.describeScene
 * @param {()=>boolean} options.placesVisible whether the inline places slot is visible and the manuscript view is active
 */
export function createSessionModels({ client, field, storePins, navigator, describeScene, placesVisible, wordVisibility, manuscriptLanguage, comparisonActive }) {
  const words = new WordsViewModel({ analysis: client, pins: [...pinnedKeysOf(field)], onPinsChanged: storePins });
  words.configure({ filters: visibilityFilters(initialWordVisibility(wordVisibility, manuscriptLanguage)) });
  const ngrams = new WordsViewModel({ analysis: client });
  ngrams.configure({ kind: 'ngrams' });
  return {
    comparison: new WorkComparisonModel(client, comparisonActive),
    overview: new OverviewViewModel({ analysis: client }),
    words,
    ngrams,
    // The inline slot asks again only while it is visible and the manuscript view is active.
    places: new OccurrencesViewModel({ analysis: client, navigator, describeScene, isVisible: placesVisible }),
  };
}
