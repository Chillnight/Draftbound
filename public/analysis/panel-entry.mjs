// Lazy entry for the author-analysis panel. Its toolbar control reports the panel-open state independently of workspace navigation.

import { shortcutById, shortcutDisplay } from '../shortcut-registry.mjs';
import { element } from './dom-helpers.mjs';

export const STYLESHEET_HREF = '/analysis/analysis.css';

/** Visible label and tooltip for the toolbar control. The shortcut comes from the shared registry. */
const ENTRY_TITLE = Object.freeze({ de: 'Autorenanalyse', en: 'Author analysis' });
const ENTRY_ACTION = Object.freeze({ de: 'Autorenanalyse ein-/ausblenden', en: 'Show/hide author analysis' });

/** @param {'de'|'en'} [language] */
export const entryTitle = (language = 'de') => (language === 'en' ? ENTRY_TITLE.en : ENTRY_TITLE.de);
export function entryTooltip(language = 'de') {
  const shortcut = shortcutById('analysis.toggle');
  return `${language === 'en' ? ENTRY_ACTION.en : ENTRY_ACTION.de} · ${shortcutDisplay(shortcut, language)}`;
}

/** Links the panel's stylesheet once; the server serves it from the analysis folder (same origin, no inline style). */
export function ensureStylesheet(doc) {
  if (doc.querySelector(`link[href="${STYLESHEET_HREF}"]`)) return;
  doc.head?.append(element(doc, 'link', { attrs: { rel: 'stylesheet', href: STYLESHEET_HREF } }));
}

/** Adds the author-analysis toggle after Text prüfen; it is not a navigation tab. */
export function mountEntryButton(doc, { text, language = 'de', onClick }) {
  const toolbar = doc.querySelector('.editor-toolbar');
  if (!toolbar) return null;
  // Keep the label as a text node: global quiet-button rules intentionally hide nested spans.
  const label = doc.createTextNode(text);
  const tooltip = entryTooltip(language);
  const button = element(
    doc,
    'button',
    {
      className: 'quiet-button analysis-toolbar-button',
      attrs: { type: 'button', 'aria-pressed': false, 'aria-label': tooltip, title: tooltip, 'data-analysis-toggle': '' },
      on: { click: () => onClick() },
    },
    [label]
  );
  const review = doc.querySelector('#review-button');
  if (review?.parentNode === toolbar) toolbar.insertBefore(button, review.nextSibling);
  else toolbar.append(button);
  return { button, label };
}

/** The pressed state means the panel is open; it is never marked as a selected workspace tab. */
export function markEntryOpen(entry, open) {
  entry?.button.setAttribute('aria-pressed', String(open));
}




