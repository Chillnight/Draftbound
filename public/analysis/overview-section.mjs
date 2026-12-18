// Overview section: the figures of the scope in groups, the distribution per chapter and the writing progress. It renders
// what the overview view model holds and computes nothing itself.

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { comparisonLink } from './work-comparison-section.mjs';
import { element } from './dom-helpers.mjs';
import { OVERVIEW_GROUPS } from './overview-vm.mjs';
import { definitionOf } from './definition-vm.mjs';

const GROUP_KEYS = Object.freeze({
  counts: 'overview.group.counts',
  sentences: 'overview.group.sentences',
  speech: 'overview.group.speech',
});

/** Info button with the definition of a figure (native details, so it works with the keyboard). Also used by the rhythm and style sections. */
export function infoButton(doc, metricId, language) {
  const definition = definitionOf(metricId, language);
  const details = element(doc, 'details', {
    className: 'analysis-definition',
    attrs: { 'data-disclosure-key': `metric:${metricId}` },
  });
  details.append(
    element(doc, 'summary', {
      text: 'i',
      attrs: { 'aria-label': analysisText('def.info', language), 'data-focus-key': `info:${metricId}` },
    }),
    element(doc, 'p', { text: definition.text }),
    element(doc, 'p', {
      className: 'analysis-muted',
      text: [
        definition.definitionVersion &&
          analysisText('def.version', language, { version: definition.definitionVersion }),
        definition.unit && analysisText('def.unit', language, { unit: definition.unit }),
      ]
        .filter(Boolean)
        .join(' · '),
    })
  );
  return details;
}

/**
 * Renders the overview into `host` (the host is emptied first).
 * @param {HTMLElement} host
 * @param {object} options
 * @param {Document} options.document
 * @param {OverviewViewModel} options.model
 * @param {'de'|'en'} options.language
 * @param {(metricId:string, trigger?:HTMLElement)=>void} options.onOpenPlaces opens the places of a figure (for the longest sentence)
 */
export function renderOverviewSection(host, { document: doc, model, language, onOpenPlaces, onOpenComparison }) {
  host.replaceChildren();
  host.append(element(doc, 'h2', { className: 'analysis-heading', text: analysisText('overview.heading', language) }));
  const state = model.state;
  const shortcuts = element(doc, 'div', { className: 'analysis-comparison-controls' });
  if (onOpenComparison) {
    shortcuts.append(comparisonLink(doc, 'workComparison', analysisText('section.workComparison', language), () => onOpenComparison('workComparison')),
      comparisonLink(doc, 'words', analysisText('work.wordLink', language), () => onOpenComparison('words')));
  }
  const headline = element(doc, 'dl', { className: 'analysis-overview-numbers' });
  const primaryIds = new Set(['overview.words', 'overview.sentences', 'sentences.lengthMean']);
  for (const group of ['counts', 'sentences']) for (const row of model.rowsOf(group, language)) {
    if (primaryIds.has(row.metricId)) headline.append(element(doc, 'div', {}, [element(doc, 'dt', { text: row.label }), element(doc, 'dd', { text: row.value })]));
  }
  host.append(headline, shortcuts);
  for (const { group } of OVERVIEW_GROUPS) {
    const section = disclosure(doc, group, analysisText(GROUP_KEYS[group], language));
    const list = element(doc, 'dl', { className: 'analysis-figures' });
    for (const row of model.rowsOf(group, language)) {
      const longest = row.metricId === 'sentences.longest' && (row.status === 'current' || row.status === 'partial');
      list.append(
        element(doc, 'dt', {}, [row.label, infoButton(doc, row.metricId, language)]),
        element(doc, 'dd', { attrs: { 'data-status': row.status } }, [
          element(doc, 'span', { className: 'analysis-value', text: row.value }),
          row.unclassified ? element(doc, 'span', { className: 'analysis-muted', text: row.unclassified }) : null,
          longest
            ? element(doc, 'button', {
                className: 'analysis-link',
                text: analysisText('occ.open', language),
                attrs: { type: 'button', 'data-focus-key': `places:${row.metricId}` },
                on: { click: (event) => onOpenPlaces(row.metricId, event.currentTarget) },
              })
            : null,
        ])
      );
    }
    section.append(list);
    host.append(section);
  }
  host.append(chapterSection(doc, state.chapterBars, language));
  const progress = model.progressRows(language);
  if (progress.length > 0) {
    const section = disclosure(doc, 'progress', analysisText('overview.progress', language));
    section.append(
      element(
        doc,
        'ul',
        {},
        progress.map((text) => element(doc, 'li', { text }))
      )
    );
    host.append(section);
  }
}

function disclosure(doc, key, label) {
  return element(doc, 'details', { className: 'analysis-group', attrs: { 'data-disclosure-key': 'overview:' + key } }, [
    element(doc, 'summary', { text: label, attrs: { 'data-focus-key': 'group:' + key } }),
  ]);
}

/** Distribution per chapter as bars; the width is set through a custom property (CSP-safe, no inline style text). */
function chapterSection(doc, bars, language) {
  const section = disclosure(doc, 'chapters', analysisText('overview.chapters', language));
  const list = element(doc, 'ol', { className: 'analysis-bars' });
  for (const bar of bars) {
    const summary = analysisText('overview.chapterWords', language, {
      words: formatNumber(bar.words, language),
      share: formatNumber(bar.share, language, 1),
    });
    const item = element(doc, 'li', {}, [
      element(doc, 'span', { className: 'analysis-bar-title', text: bar.title || '–' }),
      element(doc, 'span', { className: 'analysis-bar-track', attrs: { role: 'img', 'aria-label': summary } }, [
        element(doc, 'span', { className: 'analysis-bar-fill' }),
      ]),
      element(doc, 'span', { className: 'analysis-muted', text: summary }),
    ]);
    item.querySelector('.analysis-bar-fill')?.style.setProperty('--analysis-share', `${bar.share}%`);
    list.append(item);
  }
  section.append(list);
  return section;
}
