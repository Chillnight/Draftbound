// The phases of a figure (package M3-6, EX-R08), drawn below the figure voices in the tab "Figurenstimmen": the switch, the choice of one figure,
// the list of its phases with their chapters and their reason when a phase is not computed, the form for a new phase, the choice of up to four
// computed phases, the calculation, and the comparison of the results side by side. A phase below the minimum data shows its three numbers and
// "zu wenig Daten", never a profile. A result that is outdated shows that it is outdated and no number. Every number has its places. The
// wording counts and describes; the emotion is named as not available. It draws what the view model holds; the text of the manuscript is never
// part of the markup (elements are built with properties, not with HTML strings).

import { analysisText } from './analysis-i18n.mjs';
import { element, labelled } from './dom-helpers.mjs';
import { repaintKeepingState } from './section-repaint.mjs';
import { createPhasesResults } from './phases-results.mjs';
import { PHASES_COMPARE_LIMIT } from './phases-vm.mjs';
import { PHASE_STATUS } from '../../language-engine/analysis/speakers/phase-model.mjs';

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./phases-vm.mjs').PhasesViewModel} options.model
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}} options.describeScene
 * @param {(result:{state:string, opened:boolean})=>void} [options.onJump]
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function createPhasesSection({ document: doc, language, model, describeScene, onJump = () => {} }) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', { className: 'analysis-phases', attrs: { 'data-section': 'phases' } });
  const { resultsOf, placesBlock } = createPhasesResults({ document: doc, language, model, describeScene, onJump });
  /** The form of a new phase, kept across the repaints: a refused phase keeps what was typed. */
  const draft = { label: '', from: '', to: '' };
  /** The phase whose name or range is being changed: `{id, mode: 'rename'|'range'}`. */
  let editing = null;

  const titleOf = (chapterId) => model.chapterTitle(chapterId);
  const rangeTextOf = (entry) =>
    entry.to === null
      ? t('phases.range.open', { from: titleOf(entry.from) })
      : t('phases.range', { from: titleOf(entry.from), to: titleOf(entry.to) });

  /** The switch of the section: the box is read when it changes (the event carries no target in every host). */
  function switchBox() {
    const box = element(doc, 'input', {
      attrs: { type: 'checkbox', 'data-role': 'switch' },
      props: { checked: model.isOn },
    });
    box.addEventListener('change', () => void model.setSwitch(box.checked));
    return box;
  }

  function chapterSelect(role, selectedId, { openEnd, onChange = () => {} }) {
    const options = model.chapters().map((chapter) =>
      element(doc, 'option', {
        text: chapter.title,
        props: { value: chapter.chapterId, selected: chapter.chapterId === selectedId },
      })
    );
    if (openEnd)
      options.push(
        element(doc, 'option', { text: t('phases.add.toEnd'), props: { value: '', selected: selectedId === '' } })
      );
    const select = element(doc, 'select', { attrs: { 'data-role': role } }, options);
    select.addEventListener('change', () => onChange(select.value));
    return select;
  }

  function addForm() {
    const chapters = model.chapters();
    if (draft.from === '' && chapters.length > 0) draft.from = chapters[0].chapterId;
    const labelInput = element(doc, 'input', {
      attrs: { type: 'text', 'data-role': 'label', maxlength: 80 },
      props: { value: draft.label },
    });
    labelInput.addEventListener('input', () => (draft.label = labelInput.value));
    const fromSelect = chapterSelect('from', draft.from, { openEnd: false, onChange: (value) => (draft.from = value) });
    const toSelect = chapterSelect('to', draft.to, { openEnd: true, onChange: (value) => (draft.to = value) });
    return element(
      doc,
      'form',
      {
        className: 'analysis-phases-add',
        on: {
          submit: (event) => {
            event.preventDefault();
            model.addPhase({ label: draft.label.trim(), from: draft.from, to: draft.to === '' ? null : draft.to });
          },
        },
      },
      [
        element(doc, 'h4', { text: t('phases.add.heading') }),
        labelled(doc, 'phases-label', t('phases.add.label'), labelInput),
        labelled(doc, 'phases-from', t('phases.add.from'), fromSelect),
        labelled(doc, 'phases-to', t('phases.add.to'), toSelect),
        element(doc, 'button', { className: 'analysis-link', text: t('phases.add.submit'), attrs: { type: 'submit' } }),
      ]
    );
  }

  function editorOf(entry) {
    if (editing === null || editing.id !== entry.id) return null;
    if (editing.mode === 'rename') {
      const input = element(doc, 'input', {
        attrs: { type: 'text', 'data-role': 'rename', maxlength: 80 },
        props: { value: entry.label },
        on: {},
      });
      return element(
        doc,
        'form',
        {
          className: 'analysis-phases-edit',
          on: {
            submit: (event) => {
              event.preventDefault();
              if (model.renamePhase(entry.id, input.value) === null) editing = null;
            },
          },
        },
        [labelled(doc, `phases-rename-${entry.id}`, t('phases.rename'), input), saveButtons()]
      );
    }
    const from = chapterSelect('edit-from', entry.from, { openEnd: false });
    const to = chapterSelect('edit-to', entry.to ?? '', { openEnd: true });
    return element(
      doc,
      'form',
      {
        className: 'analysis-phases-edit',
        on: {
          submit: (event) => {
            event.preventDefault();
            const problem = model.setPhaseRange(entry.id, from.value, to.value === '' ? null : to.value);
            if (problem === null) editing = null;
          },
        },
      },
      [
        labelled(doc, `phases-edit-from-${entry.id}`, t('phases.add.from'), from),
        labelled(doc, `phases-edit-to-${entry.id}`, t('phases.add.to'), to),
        saveButtons(),
      ]
    );
  }

  function saveButtons() {
    return element(doc, 'span', {}, [
      element(doc, 'button', { className: 'analysis-link', text: t('phases.save'), attrs: { type: 'submit' } }),
      element(doc, 'button', {
        className: 'analysis-link',
        text: t('phases.cancel'),
        attrs: { type: 'button' },
        on: {
          click: () => {
            editing = null;
            paint();
          },
        },
      }),
    ]);
  }

  const countedOf = (entries, selected) =>
    entries.filter((item) => selected.includes(item.id) && item.status === PHASE_STATUS.OK).length;

  function phaseItem(entry, selected, counted) {
    const computed = entry.status === PHASE_STATUS.OK;
    const checked = selected.includes(entry.id);
    return element(doc, 'li', { className: 'analysis-phases-item' }, [
      element(doc, 'strong', { text: entry.label }),
      element(doc, 'span', {
        text: computed ? ` ${rangeTextOf(entry)}` : ` ${rangeTextOf(entry)}. ${t(`phases.status.${entry.status}`)}`,
      }),
      computed || checked
        ? labelled(
            doc,
            `phases-compare-${entry.id}`,
            t('phases.compare'),
            element(doc, 'input', {
              attrs: { type: 'checkbox', 'data-role': 'compare', 'data-phase-id': entry.id },
              props: { checked, disabled: !checked && (!computed || counted >= PHASES_COMPARE_LIMIT) },
              on: { change: () => model.toggleCompare(entry.id) },
            })
          )
        : null,
      element(doc, 'button', {
        className: 'analysis-link',
        text: t('phases.rename'),
        attrs: { type: 'button' },
        on: {
          click: () => {
            editing = { id: entry.id, mode: 'rename' };
            paint();
          },
        },
      }),
      element(doc, 'button', {
        className: 'analysis-link',
        text: t('phases.range.change'),
        attrs: { type: 'button' },
        on: {
          click: () => {
            editing = { id: entry.id, mode: 'range' };
            paint();
          },
        },
      }),
      element(doc, 'button', {
        className: 'analysis-link',
        text: t('phases.remove'),
        attrs: { type: 'button' },
        on: { click: () => model.removePhase(entry.id) },
      }),
      editorOf(entry),
    ]);
  }

  function contentOf(state) {
    const parts = [
      element(doc, 'h3', { text: t('phases.heading') }),
      element(doc, 'label', { className: 'analysis-switch' }, [switchBox(), ` ${t('phases.switch')}`]),
      element(doc, 'p', { className: 'analysis-hint', text: t('phases.switchHint') }),
    ];
    if (!model.isOn) return parts;
    if (state.phase === 'needs-dialogs') {
      parts.push(element(doc, 'p', { text: t('phases.needDialogs') }));
      return parts;
    }
    parts.push(
      element(doc, 'p', { text: t('phases.note') }),
      element(doc, 'p', { className: 'analysis-phases-emotion', text: t('phases.emotion') })
    );
    const choices = model.choices();
    if (choices.length === 0) {
      parts.push(element(doc, 'p', { text: t('phases.figure.none') }));
      return parts;
    }
    parts.push(
      element(doc, 'h4', { text: t('phases.figure') }),
      element(
        doc,
        'div',
        { className: 'analysis-phases-figures' },
        choices.map((choice) =>
          element(doc, 'button', {
            className: 'analysis-link',
            text: choice.title,
            attrs: { type: 'button', 'data-role': 'figure', 'aria-pressed': state.figure === choice.worldId },
            on: { click: () => model.chooseFigure(choice.worldId) },
          })
        )
      )
    );
    if (state.figure === null) {
      parts.push(element(doc, 'p', { text: t('phases.figure.choose') }));
      return parts;
    }
    if (model.isLocked) {
      parts.push(element(doc, 'p', { text: t('phases.error.locked') }));
      return parts;
    }
    const entries = model.phases();
    parts.push(
      element(doc, 'h4', { text: t('phases.list') }),
      entries.length === 0
        ? element(doc, 'p', { text: t('phases.list.none') })
        : element(
            doc,
            'ul',
            { className: 'analysis-phases-list' },
            entries.map((entry) => phaseItem(entry, state.selected, countedOf(entries, state.selected)))
          ),
      addForm()
    );
    if (state.error !== null && state.error !== undefined)
      parts.push(
        element(doc, 'p', { className: 'analysis-phases-error', text: t(`phases.error.${state.error.code}`) })
      );
    parts.push(
      element(doc, 'button', {
        className: 'analysis-link',
        text: t('phases.calculate'),
        attrs: { type: 'button', 'aria-disabled': String(state.selected.length === 0 || state.phase === 'loading'), 'data-focus-key': 'calculate' },
        props: { disabled: state.selected.length === 0 },
        on: { click: () => { if (state.selected.length > 0 && state.phase !== 'loading') void model.calculate(); } },
      })
    );
    if (state.selected.length === 0) parts.push(element(doc, 'p', { text: t('phases.compare.none') }));
    if (state.phase === 'loading') parts.push(element(doc, 'p', { text: t('phases.result.loading') }));
    if (state.phase === 'failed') parts.push(element(doc, 'p', { text: t('phases.result.failed') }));
    parts.push(...resultsOf(state, entries));
    const places = placesBlock(state);
    if (places !== null) parts.push(places);
    return parts;
  }

  function paint() {
    repaintKeepingState(root, () => root.replaceChildren(...contentOf(model.state)));
  }

  paint();
  const stop = model.subscribe(() => paint());
  return {
    element: root,
    dispose() {
      stop();
    },
  };
}
