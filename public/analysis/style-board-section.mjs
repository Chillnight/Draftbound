// The rhythm and the style section (package M2-K): the figures of a board as tables with one column per register (narration,
// dialogue), the info button with the definition of each figure, the places of each number, and the switch of the section.
// It draws what the board model holds and computes nothing; the places and the switch are the controller's decisions. A repaint
// keeps the keyboard focus and the open explanations (M2-0).

import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { infoButton } from './overview-section.mjs';
import { repaintKeepingState } from './section-repaint.mjs';
import { BOARDS, REGISTERS } from './style-board-vm.mjs';

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {'rhythm'|'style'} options.board
 * @param {import('./style-board-vm.mjs').StyleBoardViewModel} options.model
 * @param {(on:boolean)=>void} options.onSwitch the switch of this section was changed
 * @param {(request:{metricId:string, register:string, label:string}, trigger?:HTMLElement)=>void} options.onOpenPlaces opens the places of a number
 */
export function createStyleBoardSection({ document: doc, language, board, model, onSwitch, onOpenPlaces }) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', { className: 'analysis-board', attrs: { 'data-board': board } });

  function placesButton(row, cell) {
    const label = `${row.label}`;
    const registerText = t(`board.col.${cell.register}`);
    return element(doc, 'button', {
      className: 'analysis-link',
      text: t('board.places', { count: cell.places }),
      attrs: {
        type: 'button',
        'aria-label': t('board.placesFor', { label, register: registerText }),
        'data-focus-key': `places:${row.metricId}:${cell.register}`,
      },
      on: { click: (event) => onOpenPlaces({ metricId: row.metricId, register: cell.register, label }, event.currentTarget ?? event.target) },
    });
  }

  function cellElement(row, cell) {
    return element(doc, 'td', { attrs: { 'data-status': cell.status, 'data-register': cell.register } }, [
      element(doc, 'span', { className: 'analysis-value', text: cell.text }),
      cell.unclassified ? element(doc, 'span', { className: 'analysis-muted', text: cell.unclassified }) : false,
      cell.places > 0 && (cell.status === 'current' || cell.status === 'partial') ? placesButton(row, cell) : false,
    ]);
  }

  function groupElement({ group }) {
    const head = element(doc, 'tr', {}, [
      element(doc, 'th', { attrs: { scope: 'col' }, text: '' }),
      ...REGISTERS.map((register) => element(doc, 'th', { attrs: { scope: 'col' }, text: t(`board.col.${register}`) })),
    ]);
    const rows = model
      .rowsOf(group, language)
      .map((row) =>
        element(doc, 'tr', {}, [
          element(doc, 'th', { attrs: { scope: 'row' } }, [row.label, infoButton(doc, row.metricId, language)]),
          ...row.cells.map((cell) => cellElement(row, cell)),
        ])
      );
    return element(doc, 'section', { className: 'analysis-group' }, [
      element(doc, 'h3', { text: t(`board.group.${group}`) }),
      element(doc, 'table', { className: 'analysis-board-table' }, [
        element(doc, 'thead', {}, [head]),
        element(doc, 'tbody', {}, rows),
      ]),
    ]);
  }

  function paintContent() {
    root.replaceChildren();
    const on = model.isOn;
    const toggle = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': on, 'data-focus-key': 'board-switch' },
      on: { change: () => onSwitch(toggle.checked) },
    });
    toggle.checked = on;
    const noteKey = model.noteKey();
    root.append(
      element(doc, 'h2', { className: 'analysis-heading', text: t(`board.${board}.heading`) }),
      element(doc, 'p', { className: 'analysis-muted', text: t(`board.${board}.note`) }),
      element(doc, 'label', { className: 'analysis-switch' }, [
        toggle,
        element(doc, 'span', { text: t('board.switch') }),
      ]),
      element(doc, 'p', {
        className: 'analysis-notice',
        text: noteKey ? t(noteKey) : '',
        attrs: { role: 'status', 'data-note': noteKey ?? '' },
      })
    );
    if (!on) return;
    for (const group of BOARDS[board]) root.append(groupElement(group));
  }

  const paint = () => repaintKeepingState(root, paintContent);
  const unsubscribe = model.subscribe(paint);
  paint();
  return {
    element: root,
    render: paint,
    dispose() {
      unsubscribe();
    },
  };
}
