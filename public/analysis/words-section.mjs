// Words and word groups section: the controls (scope, filters, search, sort, pins, n) and a virtualised list of rows. The
// section shows what the words view model holds and forwards user actions; it never counts and never reads the project.

import { buildControls } from './word-list-controls.mjs';
export { WORD_CLASS_TEXT_KEYS } from './word-list-controls.mjs';
import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { definitionOf } from './definition-vm.mjs';
import { numberText } from './work-comparison-data.mjs';
import { visibilityFilters, visibilityOf } from './word-visibility.mjs';

const ROW_HEIGHT = 44;
const GROUP_HEADER_KEYS = Object.freeze([
  'words.col.word',
  'words.col.count',
  'words.col.perThousand',
  'words.col.scenes',
]);

/**
 * @typedef {Object} WordsSectionActions
 * @property {(patch:object)=>void} configure @property {()=>void} reload @property {()=>void} loadMore
 * @property {(key:string)=>void} togglePin @property {(source:object, trigger?:HTMLElement)=>void} openPlaces
 * @property {()=>void} [cancelClass] stops the loading of the readings and clears the word class filter
 */

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'words'|'ngrams'} options.kind
 * @param {'de'|'en'} options.language
 * @param {WordsViewModel} options.model
 * @param {WordsSectionActions} options.actions
 * @param {Function} options.createWindowedList the host's list (passed in: the panel imports no public module)
 */
export function createWordsSection({ document: doc, kind, language, manuscriptLanguage, model, actions, createWindowedList, comparison }) {
  const root = element(doc, 'section', { className: 'analysis-words', attrs: { 'data-kind': kind } });
  const controls = buildControls(doc, kind, language, model, actions, manuscriptLanguage);
  const status = element(doc, 'p', { className: 'analysis-muted', attrs: { 'aria-live': 'polite' } });
  const basis = element(doc, 'p', { className: 'analysis-muted analysis-word-basis' });
  const listHost = element(doc, 'div', { className: 'analysis-list' });
  const footer = element(doc, 'p', { className: 'analysis-muted analysis-list-footer' });
  const head = columnHeader(doc, language, kind);
  const optional = element(doc, 'details', { className: 'analysis-word-columns' }, [
    element(doc, 'summary', { text: analysisText('work.details', language) }),
    element(doc, 'p', { className: 'analysis-muted', text: ['words.col.perThousand', 'work.selectedShare', 'words.col.scenes', 'words.col.peak'].map((key) => analysisText(key, language)).join(' · ') }),
  ]);
  optional.addEventListener('toggle', () => root.setAttribute('data-extra-columns', String(optional.open)));
  const restore = element(doc, 'button', { className: 'analysis-secondary', text: analysisText('work.restore', language),
    attrs: { type: 'button', hidden: true }, on: { click: () => actions.configure({ filters: visibilityFilters('all') }) } });
  const clear = element(doc, 'button', { className: 'analysis-secondary', text: analysisText('work.clear', language),
    attrs: { type: 'button', hidden: true }, on: { click: () => actions.configure({ query: '' }) } });
  root.append(element(doc, 'h2', { className: 'analysis-heading', text: analysisText(`section.${kind}`, language) }), status, controls.form);
  if (comparison) root.append(comparison);
  if (controls.sortLabel) root.append(controls.sortLabel);
  if (kind === 'words') root.append(optional);
  root.append(basis, listInfo(doc, kind, language), head, listHost, footer, clear, restore, controls.loadMore);

  let windowed = null;
  let rowsSource = [];
  let disposed = false;

  // The list scrolls in its own box, so its scrollbar takes width from the rows only. The header is padded by the same
  // width, which keeps its columns on the columns of the rows. Without a resize observer (no layout) the padding is 0.
  const syncHeadGutter = () => {
    head.style.paddingRight = `${scrollbarWidth(listHost)}px`;
  };
  const ResizeObserverClass = doc.defaultView?.ResizeObserver;
  const gutterObserver = typeof ResizeObserverClass === 'function' ? new ResizeObserverClass(syncHeadGutter) : null;
  gutterObserver?.observe(listHost);

  const rowElement = (row, index) => {
    const main = element(
      doc,
      'button',
      {
        className: 'analysis-row-main',
        attrs: { type: 'button', 'data-index': index, 'data-focus-key': `places:${kind}:${row.key}`, 'aria-label': rowLabel(row, language) },
        on: { click: (event) => actions.openPlaces(model.sourceOf(row), event.currentTarget ?? event.target) },
      },
      [
        element(doc, 'span', { className: 'analysis-row-word', text: row.display, attrs: { title: row.display } }),
        figure(doc, 'words.col.count', language, 'analysis-row-count', formatNumber(row.count, language)),
        kind === 'words' ? figure(doc, 'work.scopedWords', language, 'analysis-row-scope', wordShare(row.count, model.state.meta?.scopeWords, language)) : null,
        figure(doc, 'words.col.perThousand', language, 'analysis-row-rate', formatNumber(row.perThousand, language, 1)),
        kind === 'words' ? figure(
          doc,
          'work.selectedShare',
          language,
          'analysis-row-share',
          model.state.meta?.selectedWords ? wordShare(row.count, model.state.meta.selectedWords, language) : `${formatNumber(row.share * 100, language, 1)} %`
        ) : null,
        figure(doc, 'words.col.scenes', language, 'analysis-row-scenes', formatNumber(row.scenes ?? 0, language)),
        kind === 'words' ? figure(doc, 'words.col.peak', language, 'analysis-row-peak', peakText(row.peak, language)) : null,
      ]
    );
    if (kind !== 'words') return element(doc, 'div', { className: 'analysis-row' }, [main]);
    const pin = element(doc, 'button', {
      className: 'analysis-pin',
      text: row.pinned ? analysisText('words.unpin', language) : analysisText('words.pin', language),
      attrs: { type: 'button', 'aria-pressed': row.pinned === true, 'aria-label': row.display + ' · ' + analysisText(row.pinned ? 'words.unpin' : 'words.pin', language) },
      on: { click: () => actions.togglePin(row.key) },
    });
    return element(doc, 'div', { className: 'analysis-row', attrs: { role: 'group' } }, [main, pin]);
  };

  function paint() {
    if (disposed) return;
    const state = model.state;
    rowsSource = state.rows;
    if (!windowed) {
      windowed = createWindowedList({
        container: listHost,
        items: rowsSource,
        renderItem: rowElement,
        keyFor: (row) => row.key,
        estimateHeight: ROW_HEIGHT,
        maxHeight: 'min(56vh, 520px)',
      });
    } else {
      windowed.update(rowsSource);
    }
    syncHeadGutter();
    status.textContent = statusTextOf(state, kind, language);
    const { scopeWords, selectedWords } = state.meta ?? {};
    basis.hidden = !Number.isSafeInteger(scopeWords) || (kind === 'words' && !Number.isSafeInteger(selectedWords));
    basis.textContent = basis.hidden ? '' : analysisText(kind === 'words' ? 'work.wordBasis' : 'work.groupBasis', language, {
      total: formatNumber(scopeWords, language), selected: formatNumber(selectedWords, language),
    });
    footer.textContent =
      state.reason === 'reason.empty-scope'
        ? analysisText('empty.scope', language)
        : rowsSource.length === 0 &&
            state.phase === 'ready' &&
            (state.status === 'current' || state.status === 'partial')
          ? analysisText('words.empty', language)
          : state.total > 0
            ? analysisText('words.loaded', language, {
                shown: formatNumber(state.rows.length, language),
                total: formatNumber(state.total, language),
              })
            : '';
    if (kind === 'words' && state.phase === 'ready' && Number.isSafeInteger(state.meta?.scopeWords)) {
      const totals = analysisText('work.wordTotals', language, { n: formatNumber(state.meta.scopeWords, language),
        shown: formatNumber(state.rows.length, language), total: formatNumber(state.total, language) });
      footer.textContent = rowsSource.length ? totals : [footer.textContent, totals].filter(Boolean).join(' · ');
    }
    const emptyResult = kind === 'words' && state.phase === 'ready' && state.status === 'current' && rowsSource.length === 0;
    clear.hidden = !emptyResult || !state.query;
    restore.hidden = !emptyResult || visibilityOf(state.filters) === 'all';
    controls.loadMore.hidden = !state.nextCursor;
    controls.cancel.hidden = state.readings?.phase !== 'loading';
    controls.reflect(state);
  }

  const unsubscribe = model.subscribe(() => paint());
  paint();

  return {
    element: root,
    /** Redraws from the view model (after the host changed the state). */
    paint,
    /** Moves the focus to the first row (used after a jump back from the places list). */
    focusFirstRow() {
      listHost.querySelector('.analysis-row-main')?.focus();
    },
    dispose() {
      disposed = true;
      unsubscribe();
      controls.dispose();
      gutterObserver?.disconnect();
      windowed?.dispose();
      windowed = null;
      root.remove();
    },
  };
}

function rowLabel(row, language) {
  return `${row.display} · ${formatNumber(row.count, language)} · ${analysisText('occ.open', language)}`;
}

/**
 * One figure of a row: its column label (shown by the narrow layout only) and its value in an element of its own.
 * The label key is a literal at each call site, so the translation tests see it.
 */
function figure(doc, labelKey, language, valueClass, valueText) {
  return element(doc, 'span', { className: 'analysis-cell' }, [
    element(doc, 'span', { className: 'analysis-cell-label', text: analysisText(labelKey, language) }),
    element(doc, 'span', { className: valueClass, text: valueText }),
  ]);
}

/**
 * The column labels above the list. The header sits outside the windowed list and uses the columns of the rows; the
 * narrow layout hides it (each figure carries its label there). The pin column is an empty slot, so both use two tracks.
 */
function columnHeader(doc, language, kind) {
  const keys = kind === 'words' ? ['words.col.word', 'words.col.count', 'work.scopedWords', 'words.col.perThousand', 'work.selectedShare', 'words.col.scenes', 'words.col.peak'] : GROUP_HEADER_KEYS;
  const cells = keys.map((key) =>
    element(doc, 'span', { className: 'analysis-head-cell', text: analysisText(key, language) })
  );
  return element(doc, 'div', { className: 'analysis-list-head', attrs: { 'aria-hidden': 'true' } }, [
    element(doc, 'div', { className: 'analysis-head-cells' }, cells),
    element(doc, 'span', { className: 'analysis-pin-slot' }),
  ]);
}

/** Width of a box's vertical scrollbar; 0 without one, and before the box is laid out. */
function wordShare(count, denominator, language) {
  return denominator > 0 ? numberText(100 * count / denominator, language) + ' %' : '—';
}

function scrollbarWidth(box) {
  const width = (box.offsetWidth ?? 0) - (box.clientWidth ?? 0);
  return Number.isFinite(width) && width > 0 ? width : 0;
}

function peakText(peak, language) {
  if (!peak || !Number.isFinite(peak.count)) return analysisText('words.peakMissing', language);
  return analysisText('words.peak', language, {
    count: formatNumber(peak.count, language),
    window: formatNumber(peak.windowWords, language),
  });
}

/** The line about the loading of the readings for the word class filter, or '' when there is nothing to say. */
function readingsText(state, language) {
  const { phase, done, total, reason } = state.readings ?? {};
  if (phase === 'loading') {
    return total > 0
      ? analysisText('words.posLoading', language, {
          done: formatNumber(done, language),
          total: formatNumber(total, language),
        })
      : analysisText('words.posWaiting', language);
  }
  return phase === 'failed' ? analysisText('words.posFailed', language, { reason: reason ?? '?' }) : '';
}

function statusTextOf(state, kind, language) {
  if (state.reason === 'reason.empty-scope') return analysisText('empty.scope', language);
  if (state.status === 'stale') return analysisText('value.stale', language);
  const readings = kind === 'words' ? readingsText(state, language) : '';
  if (readings) return readings;
  if (state.status === 'updating' && state.progress?.total > 0) {
    return analysisText('status.updatingProgress', language, {
      done: formatNumber(state.progress.done, language),
      total: formatNumber(state.progress.total, language),
    });
  }
  if (state.status === 'updating') return analysisText('status.updating', language);
  if (state.status === 'unsupported') {
    return kind === 'ngrams' && language === 'en'
      ? analysisText('words.nOnlyEnglishNote', language)
      : analysisText('status.unsupported', language);
  }
  if (state.status === 'unavailable' && state.reason)
    return analysisText('status.unavailable', language, { reason: analysisText(state.reason, language) });
  return kind === 'words' && state.filters?.pos ? analysisText('words.posNote', language) : '';
}

/** The definition of the list (EX-UI09, H2): the same info button as the figures, for the word list and the word groups. */
function listInfo(doc, kind, language) {
  const definition = definitionOf(`list.${kind === 'ngrams' ? 'ngrams' : 'words'}`, language);
  // The word class filter belongs to the word list and has a definition of its own, with its version (M2-1).
  const wordClass = kind === 'words' ? definitionOf('list.wordClass', language) : null;
  return element(doc, 'details', { className: 'analysis-definition' }, [
    element(doc, 'summary', { text: 'i', attrs: { 'aria-label': analysisText('def.info', language) } }),
    element(doc, 'p', { text: definition.text }),
    wordClass ? element(doc, 'p', { text: wordClass.text }) : false,
    wordClass
      ? element(doc, 'p', { text: analysisText('def.version', language, { version: wordClass.definitionVersion }) })
      : false,
  ]);
}
