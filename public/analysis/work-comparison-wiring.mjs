import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { describeContext } from './status-vm.mjs';
import { comparisonLink, createComparisonSection } from './work-comparison-section.mjs';

export function createComparisonViews({ doc, models, actions, view, sections }) {
  const { comparison, manuscriptLanguage, language } = models;
  if (!comparison) return null;
  const mounted = new Map();
  function open(section, key, context) {
    if (!sections.includes(section)) return;
    actions.showSection(section);
    mounted.get(section)?.open(key, context);
  }
  const returnToWord = (key) => {
    view.hidePlaces({ restoreFocus: true });
    const row = [...view.element.querySelectorAll('.analysis-row-main')].find((item) => item.getAttribute('data-focus-key') === 'places:words:' + key);
    row?.focus();
  };
  for (const section of ['workComparison', 'words', 'rhythm'].filter((name) => sections.includes(name))) {
    mounted.set(section, createComparisonSection({ document: doc, model: comparison, language, section, manuscriptLanguage,
      isVisible: () => view.section === section, onOpen: open, returnToWord }));
  }
  const stop = view.onShow?.((section) => { comparison.showSection(section); mounted.get(section)?.paint(); });
  const button = comparisonLink(doc, 'words', analysisText('work.wordRowLink', language), () => {
    const { source, scope, filters } = models.places.state;
    if (source?.sourceKind !== 'word') return;
    const context = describeContext({ scope, filters, scopeName: actions.scopeNameOf?.(scope) }, language);
    const extra = [];
    if (filters.pos?.length) extra.push(filters.pos.map((id) => analysisText(`words.pos.${id}`, language)).join(', '));
    if (filters.minLength > 1) extra.push(analysisText('words.minLength', language) + ' ' + filters.minLength);
    if (filters.speaker) extra.push(analysisText('words.speaker', language) + ' · ' + (models.words.speakerChoices()?.find((item) => item.worldId === filters.speaker.worldId)?.title ?? '—'));
    open('words', source.key, [context.scope, context.filters, ...extra].join(' · '));
  });
  const reflectPlaces = () => { button.hidden = models.places.state.source?.sourceKind !== 'word'; };
  const unsubscribe = models.places.subscribe(reflectPlaces);
  reflectPlaces();
  return { mounted, button, open,
    wrapRhythm(board) {
      return element(doc, 'div', {}, [mounted.get('rhythm')?.element, board.element]);
    },
    dispose() {
      stop?.();
      unsubscribe();
      for (const section of mounted.values()) section.dispose();
    },
  };
}
