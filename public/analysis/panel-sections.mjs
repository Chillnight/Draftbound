// Mounts the sections of the panel into the view: the overview, the word and word-group lists and the places. Every
// section gets its model and the actions the controller decides on; this module decides nothing itself.

import { createComparisonViews } from './work-comparison-wiring.mjs';
import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { createNamesSection } from './names-section.mjs';
import { createOccurrencesSection } from './occurrences-section.mjs';
import { renderOverviewSection } from './overview-section.mjs';
import { createFindingsSection } from './findings-section.mjs';
import { createRepetitionSection } from './repetition-section.mjs';
import { createWordsSection } from './words-section.mjs';
import { repaintKeepingState } from './section-repaint.mjs';
import { createStyleBoardSection } from './style-board-section.mjs';
import { createCompassSection } from './compass-section.mjs';
import { createDialogsSection } from './dialogs-section.mjs';
import { createPhasesSection } from './phases-section.mjs';
import { createVoicesSection } from './voices-section.mjs';
import { BOARD_NAMES } from './style-board-vm.mjs';

/** The alternatives of one places list (package M2-A), or null when the session has none. */
const alternativesOf = (models, which) =>
  models.alternatives
    ? {
        model: models.alternatives[which],
        switchOn: models.alternatives.switchOn,
        onSwitch: models.alternatives.onSwitch,
      }
    : null;

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {{mount:(name:string, node:HTMLElement)=>void}} options.view the panel view
 * @param {{overview:object, words:object, ngrams:object, places:object, language:'de'|'en', repetition?:object,
 *   findings?:object, boards?:{models:Record<string,object>}, compass?:object, dialogs?:object, names?:{sectionOptions:object},
 *   alternatives?:{places:object, repetition:object, switchOn:()=>boolean, onSwitch:(on:boolean)=>void}}} options.models
 * @param {string[]} options.sections the sections that are shown
 * @param {Function} options.createWindowedList the host's list factory
 * @param {object} options.actions the controller's decisions, each with the model it concerns where needed
 * @returns {Map<string, {dispose:()=>void}>} the mounted sections, to dispose them with the panel
 */
export function mountPanelSections({ document: doc, view, models, sections, createWindowedList, actions }) {
  const mounted = new Map();
  const { language } = models;
  const comparison = createComparisonViews({ doc, models, actions, view, sections });
  if (comparison) {
    mounted.set('comparisonViews', comparison);
    const dashboard = comparison.mounted.get('workComparison');
    if (dashboard) view.mount('workComparison', dashboard.element);
  }
  if (sections.includes('overview')) {
    const host = element(doc, 'div', { className: 'analysis-overview' });
    view.mount('overview', host);
    const paint = () =>
      repaintKeepingState(host, () =>
        renderOverviewSection(host, {
          document: doc,
          model: models.overview,
          onOpenComparison: comparison ? (name) => comparison.open(name) : undefined,
          language,
          onOpenPlaces: (metricId, trigger) =>
            actions.openPlaces({
              metricId,
              sourceKind: 'metric',
              key: '',
              label: analysisText('metric.sentences.longest', language),
              scope: { kind: 'project' },
              filters: { manuscriptOnly: true },
            }, 'overview', trigger),
        })
      );
    models.overview.subscribe(paint);
    paint();
  }
  for (const [name, kind] of [
    ['words', 'words'],
    ['ngrams', 'ngrams'],
  ]) {
    if (!sections.includes(name)) continue;
    const model = models[name];
    const section = createWordsSection({
      document: doc,
      kind,
      language,
      manuscriptLanguage: models.manuscriptLanguage,
      comparison: kind === 'words' ? comparison?.mounted.get('words')?.element : null,
      model,
      createWindowedList,
      actions: {
        configure: (patch) => actions.configure(model, patch),
        reload: () => actions.reload(model),
        loadMore: () => actions.loadMore(model),
        togglePin: (key) => actions.togglePin(model, key),
        openPlaces: (source, trigger) => actions.openPlaces(source, name, trigger),
        cancelClass: () => actions.cancelWordClass(model),
      },
    });
    view.mount(name, section.element);
    mounted.set(name, section);
  }
  if (models.places && view.mountPlaces) {
    const placesSection = createOccurrencesSection({
      document: doc,
      language,
      model: models.places,
      createWindowedList,
      actions: { loadMore: () => actions.placesLoadMore(), onJump: actions.onJump },
      alternatives: alternativesOf(models, 'places'),
    });
    if (comparison) placesSection.element.append(comparison.button);
    view.mountPlaces(placesSection.element);
    mounted.set('places', placesSection);
  }
  if (sections.includes('repetition')) {
    const section = createRepetitionSection({
      document: doc,
      language,
      model: models.repetition,
      createWindowedList,
      textOf: actions.textOf,
      describeScene: actions.describeScene,
      onJump: actions.onJump,
      onError: actions.onError,
      alternatives: alternativesOf(models, 'repetition'),
    });
    view.mount('repetition', section.element);
    mounted.set('repetition', section);
  }
  // The rhythm and style sections (M2-K): each has its own model and its own switch.
  for (const name of BOARD_NAMES) {
    if (!sections.includes(name) || !models.boards) continue;
    const section = createStyleBoardSection({
      document: doc,
      language,
      board: name,
      model: models.boards.models[name],
      onSwitch: (on) => actions.board.setSwitch(name, on),
      onOpenPlaces: (request, trigger) => actions.board.openPlaces({ ...request, ownerSection: name }, trigger),
    });
    view.mount(name, name === 'rhythm' && comparison ? comparison.wrapRhythm(section) : section.element);
    mounted.set(name, section);
  }
  // The style compass (M2-S): its own model, its own switch.
  if (sections.includes('compass') && models.compass) {
    const section = createCompassSection({
      document: doc,
      language,
      model: models.compass,
      onSwitch: (on) => actions.board.setSwitch('compass', on),
      onOpenPlaces: (request, trigger) => actions.board.openPlaces({ ...request, ownerSection: 'compass' }, trigger),
      describeScene: actions.describeScene,
    });
    view.mount('compass', section.element);
    mounted.set('compass', section);
  }
  // The dialogue section (package M3-3): its own model and switch, the speech contributions of one scene.
  if (sections.includes('dialogs') && models.dialogs) {
    const section = createDialogsSection({ document: doc, language, model: models.dialogs, onJump: actions.onJump });
    view.mount('dialogs', section.element);
    mounted.set('dialogs', section);
  }
  // The tab "Figurenstimmen" (package M3-5): its own model and switch, the voices of one to four figures side by side.
  if (sections.includes('voices') && models.voices) {
    const { describeScene, onJump } = actions;
    const section = createVoicesSection({ document: doc, language, model: models.voices, describeScene, onJump });
    // The development phases (package M3-6) sit next to the figure voices in one wrapper: the figure voices redraw only their own element.
    const phases = models.phases
      ? createPhasesSection({ document: doc, language, model: models.phases, describeScene, onJump })
      : null;
    const wrapper = element(doc, 'div', { className: 'analysis-voices-tab' }, [
      section.element,
      phases?.element ?? null,
    ]);
    view.mount('voices', wrapper);
    mounted.set('voices', {
      element: wrapper,
      dispose() {
        section.dispose();
        phases?.dispose();
      },
    });
  }
  if (sections.includes('findings')) {
    const section = createFindingsSection({
      document: doc,
      language,
      model: models.findings,
      textOf: actions.textOf,
      describeScene: actions.describeScene,
      onSwitch: actions.onSwitch,
      onError: actions.onError,
      createWindowedList,
    });
    view.mount('findings', section.element);
    mounted.set('findings', section);
  }
  if (sections.includes('names') && models.names) {
    const section = createNamesSection({
      document: doc,
      language,
      createWindowedList,
      ...models.names.sectionOptions,
    });
    view.mount('names', section.element);
    mounted.set('names', section);
  }
  return mounted;
}
