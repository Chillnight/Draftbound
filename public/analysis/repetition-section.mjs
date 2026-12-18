// The repetition section (package M1b-B): the clusters of the scope as a windowed list with kind, density and window; the
// places of the selected cluster (the places list of the panel, mounted below); the exceptions on the selected place or
// cluster; and the project's exceptions with their state and a revocation. It draws only; every decision is the model's.
// A repaint keeps the keyboard focus and the open explanations (M2-0); the decisions are a windowed list (M2-0).
// The section has two areas (M2-G): the repetitions and the gestures (`gesture-area.mjs`); the list, the places and the exceptions are
// the same for both.

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { describeDecision } from './decision-label.mjs';
import { createDecisionList } from './decision-list.mjs';
import { element } from './dom-helpers.mjs';
import { createGestureArea, gestureRowTexts } from './gesture-area.mjs';
import { reasonKey } from './query-support.mjs';
import { repaintKeepingState, sectionFallback } from './section-repaint.mjs';
import { createOccurrencesSection } from './occurrences-section.mjs';

const ROW_HEIGHT = 56;

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./repetition-vm.mjs').RepetitionViewModel} options.model
 * @param {Function} options.createWindowedList the host's list factory
 * @param {(sceneId: string) => string|null|undefined} options.textOf the current text of a scene (state of exceptions)
 * @param {(sceneId: string) => {chapterTitle: string, title: string}|undefined} [options.describeScene] names a scene
 * @param {(result: {state: string}) => void} options.onJump
 * @param {(error: unknown) => void} options.onError
 * @param {{model:object, switchOn:()=>boolean, onSwitch:(on:boolean)=>void}|null} [options.alternatives] the alternatives of the selected place
 *   of the cluster (package M2-A); the card is mounted below the places
 */
export function createRepetitionSection({
  document: doc,
  language,
  model,
  createWindowedList,
  textOf,
  describeScene,
  onJump,
  onError,
  alternatives = null,
}) {
  const t = (key, params) => analysisText(key, language, params);
  const run = (action) => Promise.resolve().then(action).catch(onError);
  const button = (key, onClick) =>
    element(doc, 'button', { className: 'analysis-secondary', text: t(key), on: { click: onClick } });
  const root = element(doc, 'section', { className: 'analysis-repetition' });
  const gestures = createGestureArea({ document: doc, language, model, describeScene });
  const notice = element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' } });
  const grouping = element(doc, 'p', { className: 'analysis-muted', attrs: { hidden: true } });
  const listHost = element(doc, 'div', { className: 'analysis-rep-list' });
  const more = element(doc, 'button', {
    className: 'analysis-secondary',
    attrs: { type: 'button', hidden: true },
    on: { click: () => run(() => model.loadMore()) },
  });
  const reason = element(doc, 'input', {
    className: 'analysis-input',
    attrs: { type: 'text', maxlength: 500, 'aria-label': t('rep.reason') },
    props: { placeholder: t('rep.reason') },
  });
  // A gesture is no word: the area of the gestures does not offer "allow word" (see `RepetitionViewModel.exceptWord`).
  const wordButton = button('rep.word', () => run(() => model.exceptWord(reason.value)));
  const actions = element(doc, 'div', { className: 'analysis-rep-actions', attrs: { role: 'group' } }, [
    button('rep.once', () => run(() => model.exceptPlace('ignoreOnce'))),
    button('rep.here', () => run(() => model.exceptPlace('allowHere'))),
    button('rep.scene', () => run(() => model.exceptScene())),
    button('rep.project', () => run(() => model.exceptProject())),
    wordButton,
    button('rep.leitmotiv', () => run(() => model.exceptLeitmotiv(reason.value))),
  ]);
  const members = createOccurrencesSection({
    document: doc,
    language,
    model: model.places,
    createWindowedList,
    actions: { loadMore: () => model.places.loadMore(), onJump },
    alternatives,
  });
  const decisionRow = (item) =>
    element(doc, 'div', { className: 'analysis-decision' }, [
      element(doc, 'span', { text: describeDecision(item, language, describeScene) }),
      item.reason ? element(doc, 'span', { className: 'analysis-muted', text: item.reason }) : false,
      element(doc, 'button', {
        className: 'analysis-secondary',
        text: t('rep.revoke'),
        attrs: { 'data-focus-key': `decision:${item.id}` },
        on: { click: () => run(() => model.revoke(item.id)) },
      }),
    ]);
  const decisionsHeading = element(doc, 'h3', { className: 'analysis-subheading' });
  const decisionRows = createDecisionList({
    document: doc,
    language,
    createWindowedList,
    renderRow: decisionRow,
    keyFor: (item) => item.id,
    fallback: () => sectionFallback(root),
  });
  const decisions = element(doc, 'div', { className: 'analysis-rep-decisions' }, [
    decisionsHeading,
    decisionRows.element,
  ]);
  root.append(
    gestures.controls,
    notice,
    grouping,
    listHost,
    more,
    gestures.detail,
    reason,
    actions,
    members.element,
    decisions
  );

  let windowed = null;
  const densityText = (row) =>
    [
      t('rep.density', { value: formatNumber(row.density, language, 2) }),
      row.windowWords ? t('rep.window', { words: row.windowWords }) : '',
    ]
      .filter(Boolean)
      .join(' · ');

  const rowElement = (row) => {
    const gesture = row.kind === 'gesture' ? gestureRowTexts(row, t, language) : null;
    return element(
      doc,
      'button',
      {
        className: [
          'analysis-rep-row',
          row.index === model.state.selected ? 'is-selected' : '',
          row.excepted ? 'is-excepted' : '',
        ]
          .join(' ')
          .trim(),
        attrs: { type: 'button', 'aria-pressed': row.index === model.state.selected },
        on: { click: () => run(() => model.select(row.index)) },
      },
      [
        element(doc, 'span', { className: 'analysis-rep-key', text: gesture ? row.key : row.display }),
        element(doc, 'span', {
          className: 'analysis-muted',
          text: [
            gesture ? gesture.kind : t(`rep.kind.${row.kind}`),
            row.occurrences.total === 1 ? t('rep.onePlace') : t('rep.count', { count: row.occurrences.total }),
            row.scenes === 1 ? t('rep.oneScene') : t('rep.scenes', { count: row.scenes }),
          ].join(' · '),
        }),
        gesture
          ? element(doc, 'span', { className: 'analysis-muted', text: gesture.rate })
          : row.density === null
            ? false
            : element(doc, 'span', { className: 'analysis-muted', text: densityText(row) }),
        row.excepted ? element(doc, 'span', { className: 'analysis-badge', text: t('rep.excepted') }) : false,
      ]
    );
  };

  function noticeText(state) {
    const gesture = state.area === 'gesture';
    if (state.notice) return t(state.notice);
    if (state.phase === 'off') return t(gesture ? 'gesture.off' : 'rep.off');
    if (state.phase === 'loading') return t('rep.loading');
    if (state.phase === 'current' && state.rows.length === 0) return t(gesture ? 'gesture.empty' : 'rep.empty');
    // The gestures wait for the readings of the words: say so (the list asks again when they are complete).
    if (gesture && state.phase === 'updating' && state.reason) return t(reasonKey(state.reason));
    if (state.phase === 'current' || state.phase === 'updating') return '';
    return t(reasonKey(state.reason));
  }

  function paintDecisions() {
    const list = model.decisionRows(textOf).filter((item) => item.group !== 'hint');
    decisionsHeading.textContent = t('rep.decisions', { count: list.length });
    decisionRows.update(list);
  }

  function paintContent() {
    const state = model.state;
    notice.textContent = noticeText(state);
    // Base forms group the clusters once the readings of all forms are loaded (M2-1): say so, the counts differ from the word forms.
    grouping.textContent = state.meta?.grouping === 'lemma' ? t('rep.byLemma') : '';
    grouping.hidden = grouping.textContent === '';
    const rest = Math.max(0, (state.total ?? 0) - state.rows.length);
    more.hidden = !(state.nextCursor && rest > 0);
    more.textContent = t('list.more', { count: rest, shown: state.rows.length, total: state.total });
    if (!windowed && state.rows.length > 0) {
      windowed = createWindowedList({
        container: listHost,
        items: state.rows,
        renderItem: rowElement,
        keyFor: (row) => row.index,
        estimateHeight: ROW_HEIGHT,
        maxHeight: 'min(40vh, 360px)',
      });
    }
    windowed?.update(state.rows);
    gestures.paint();
    wordButton.hidden = state.area === 'gesture';
    paintDecisions();
  }

  /** Repaints the section; the keyboard focus and the open explanations survive it (M2-0). */
  function paint() {
    repaintKeepingState(root, paintContent);
  }

  const unsubscribe = model.subscribe(paint);
  paint();
  return {
    element: root,
    dispose() {
      unsubscribe();
      members.dispose?.();
      windowed?.dispose();
      windowed = null;
      decisionRows.dispose();
    },
  };
}
