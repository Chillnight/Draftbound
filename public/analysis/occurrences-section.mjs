// Places section: the places of the chosen figure as a virtualised list, with the state of each place (asked only for the
// rows that are drawn), a notice when the selected place is gone, previous and next buttons that move into the text, and
// the jump by click, Enter or Alt+arrow keys. It renders the places view model and forwards actions.

import { analysisText, formatNumber, hasAnalysisText } from './analysis-i18n.mjs';
import { createAlternativesCard } from './alternatives-card.mjs';
import { element } from './dom-helpers.mjs';

const ROW_HEIGHT = 64;

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./occurrences-vm.mjs').OccurrencesViewModel} options.model
 * @param {Function} options.createWindowedList the host's list factory
 * @param {{loadMore:()=>void, onJump:(result:{state:string, opened:boolean})=>void}} options.actions
 * @param {{model:object, switchOn:()=>boolean, onSwitch:(on:boolean)=>void}|null} [options.alternatives] the alternatives of the selected
 *   place (package M2-A): the card is mounted below the list when given
 */
export function createOccurrencesSection({
  document: doc,
  language,
  model,
  createWindowedList,
  actions,
  alternatives = null,
}) {
  const root = element(doc, 'section', { className: 'analysis-places' });
  const heading = element(doc, 'h2', { className: 'analysis-heading analysis-occ-heading' });
  const count = element(doc, 'p', { className: 'analysis-muted', attrs: { 'aria-live': 'polite' } });
  const notice = element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' } });
  const navigation = element(doc, 'div', { className: 'analysis-places-nav' });
  const prev = element(doc, 'button', {
    className: 'analysis-secondary',
    text: analysisText('occ.prev', language),
    attrs: { type: 'button' },
  });
  const next = element(doc, 'button', {
    className: 'analysis-secondary',
    text: analysisText('occ.next', language),
    attrs: { type: 'button' },
  });
  const more = element(doc, 'button', {
    className: 'analysis-secondary',
    text: analysisText('words.loadMore', language),
    attrs: { type: 'button', hidden: true },
  });
  const listHost = element(doc, 'div', { className: 'analysis-list analysis-places-list', attrs: { role: 'group' } });
  const note = element(doc, 'p', { className: 'analysis-muted' });
  navigation.append(prev, next);
  const card = alternatives
    ? createAlternativesCard({
        document: doc,
        language,
        model: alternatives.model,
        selected: () => model.state.items[model.state.selected],
        switchOn: alternatives.switchOn,
        onSwitch: alternatives.onSwitch,
      })
    : null;
  root.append(heading, count, notice, navigation, listHost, note, more);
  if (card) root.append(card.element);

  let windowed = null;
  let disposed = false;

  const jumpAt = (index) => {
    const result = model.jump(index);
    actions.onJump(result);
    return result;
  };

  const rowElement = (row) => {
    const state = model.stateAt(row.index) ?? 'missing';
    const label = [row.chapterTitle, row.sceneTitle].filter(Boolean).join(' · ');
    const button = element(
      doc,
      'button',
      {
        className: 'analysis-place',
        attrs: {
          type: 'button',
          'data-index': row.index,
          'aria-current': row.selected ? 'true' : false,
          'data-state': state,
        },
        on: {
          click: () => jumpAt(row.index),
          keydown: (event) => keyboard(event, row.index),
        },
      },
      [
        element(doc, 'span', { className: 'analysis-place-scene', text: label }),
        element(doc, 'span', { className: 'analysis-place-context' }, [
          row.before ? element(doc, 'span', { className: 'analysis-muted', text: row.before }) : null,
          element(doc, 'mark', { text: row.quote }),
          row.after ? element(doc, 'span', { className: 'analysis-muted', text: row.after }) : null,
        ]),
        element(doc, 'span', { className: 'analysis-place-state', text: analysisText(`occ.state.${state}`, language) }),
      ]
    );
    if (state !== 'current') button.classList.add('analysis-place-muted');
    return button;
  };

  function keyboard(event, index) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const target = model.select(index + (event.key === 'ArrowDown' ? 1 : -1));
      if (event.altKey) jumpAt(target);
      focusRow(target);
    } else if (event.key === 'Enter' && !event.altKey) {
      event.preventDefault();
      jumpAt(index);
    }
  }

  function focusRow(index) {
    windowed?.scrollTo(index);
    doc.defaultView?.requestAnimationFrame?.(() => listHost.querySelector(`[data-index="${index}"]`)?.focus());
  }

  function paint() {
    if (disposed) return;
    const state = model.state;
    const rows = model.rows();
    heading.textContent = analysisText(headingKeyOf(state.source), language, { label: state.source?.label ?? '' });
    count.textContent = state.source
      ? analysisText('occ.count', language, {
          shown: formatNumber(state.items.length, language),
          total: formatNumber(state.total, language),
        })
      : analysisText('occ.empty', language);
    notice.textContent = state.notice ? analysisText(state.notice, language) : '';
    note.textContent = state.truncated
      ? analysisText('occ.truncated', language, { reachable: formatNumber(state.reachable, language) })
      : '';
    if (state.phase === 'ready' && state.source && rows.length === 0) {
      count.textContent =
        state.reason === 'reason.empty-scope'
          ? analysisText('empty.scope', language)
          : analysisText('occ.none', language);
    }
    prev.disabled = state.selected <= 0;
    next.disabled = state.selected < 0 || state.selected >= rows.length - 1;
    more.hidden = !state.nextCursor;
    if (!windowed) {
      windowed = createWindowedList({
        container: listHost,
        items: rows,
        renderItem: rowElement,
        keyFor: (row) => row.index,
        estimateHeight: ROW_HEIGHT,
        maxHeight: 'min(56vh, 520px)',
      });
    } else {
      windowed.update(rows);
    }
    // The states of the drawn rows may have changed with the text: draw the window again (only the window is drawn).
    windowed.refresh();
    card?.sync();
  }

  prev.addEventListener('click', () => jumpAt(model.previous()));
  next.addEventListener('click', () => jumpAt(model.next()));
  more.addEventListener('click', () => actions.loadMore());
  const unsubscribe = model.subscribe(() => paint());
  paint();

  return {
    element: root,
    paint,
    dispose() {
      disposed = true;
      unsubscribe();
      card?.dispose();
      windowed?.dispose();
      windowed = null;
      root.remove();
    },
  };
}

/**
 * Heading key of the source a place list belongs to. A closed table by the source kind (`word`, `ngram`, `cluster`,
 * `metric`); a missing or unknown kind gives the general heading, never a key built from an absent field.
 */
function headingKeyOf(source) {
  if (!source) return 'section.occurrences';
  const kind = source.sourceKind ?? kindOfShape(source);
  if (kind === 'word') return 'occ.label.word';
  if (kind === 'ngram') return 'occ.label.ngram';
  if (kind === 'cluster') return 'occ.label.cluster';
  if (kind === 'metric' && hasAnalysisText(`occ.label.${source.metricId}`)) return `occ.label.${source.metricId}`;
  return 'section.occurrences';
}

/**
 * The kind of a source that carries none: its shape decides, as the sources of the views had it before the kind was
 * written down (a cluster key, the n-gram and word-form metric ids, and any other metric).
 */
function kindOfShape(source) {
  if (source.clusterKey) return 'cluster';
  if (source.metricId === 'ngrams') return 'ngram';
  if (source.metricId === 'words.forms') return 'word';
  return 'metric';
}
