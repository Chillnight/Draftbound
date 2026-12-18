// The dialogue section of the panel (package M3-3): the switch of the section, the scene to look at, its speech contributions with the
// speaker, the stage and the evidence of each, and the controls below them (`dialogs-controls.mjs`: the assignment form, the assignments that
// do not apply, the pronouns of the figures, the banner of a locked field). It draws what the model holds and decides nothing itself: every
// action goes to the model, and the outcome is said in words. The wording describes and never grades.

import { analysisText, formatNumber, hasAnalysisText } from './analysis-i18n.mjs';
import { browserDownload } from './browser-download.mjs';
import {
  APPLY_KEY,
  CHARACTER_PREFIX,
  NONE,
  OTHER,
  assignFormOf,
  issuesBlockOf,
  lockedBannerOf,
  pageChoiceOf,
  pronounBlockOf,
} from './dialogs-controls.mjs';
import { createDistributionSection } from './dialogs-distribution-section.mjs';
import { element } from './dom-helpers.mjs';
import { repaintKeepingState, sectionFallback } from './section-repaint.mjs';

/** Contributions drawn at once. The model keeps all pages. */
export const ROW_LIMIT = 200;

/** The text of a refused action, by the reason the model gives. */
const REASON_KEYS = Object.freeze({
  anchor: 'dialogs.assign.error.anchor',
  locked: 'dialogs.assign.error.locked',
  speaker: 'dialogs.assign.error.speaker',
  character: 'dialogs.assign.error.character',
  assignment: 'dialogs.assign.error.none',
  written: 'dialogs.written.review',
});

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./dialogs-vm.mjs').DialogsViewModel} options.model
 * @param {(result:{state:string, opened:boolean})=>void} [options.onJump] the result of a jump; a place that moved nothing is said
 * @param {(text:string, filename:string)=>void} [options.download]
 * @param {(question:string)=>boolean} [options.confirm]
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function createDialogsSection({
  document: doc,
  language,
  model,
  onJump = () => {},
  download = browserDownload(doc),
  confirm = (question) => doc.defaultView.confirm(question),
}) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', {
    className: 'analysis-board analysis-dialogs',
    attrs: { 'data-board': 'dialogs' },
  });
  /** The last outcome in words; it stays until the next action. */
  let message = '';
  /** The form of the assignment: what the author chose so far (kept across repaints, reset when another contribution is chosen). */
  const draft = { choice: '', label: '' };
  let lastSelected = -2;
  let page = 0;
  let pageScene = null;
  /** Where the focus goes once the controls are drawn again after a change (the answer comes later); null when nothing waits. */
  let focusWhenDrawn = null;

  const quoteOf = (text) => (language === 'en' ? `“${text}”` : `„${text}“`);

  function sceneTitleOf(sceneId) {
    for (const group of model.sceneGroups()) {
      const scene = group.scenes.find((entry) => entry.sceneId === sceneId);
      if (scene !== undefined) return scene.title || sceneId;
    }
    return sceneId ?? '';
  }

  function speakerText(item) {
    if (item.speakerKind === 'character') return item.speakerTitle;
    if (item.speakerKind === 'none') return t('dialogs.speaker.none');
    if (item.speakerKind === 'written') return t('dialogs.written.name');
    if (item.speakerKind === 'other') return t('dialogs.speaker.other', { label: item.speakerLabel });
    return t('dialogs.speaker.unknown');
  }

  function evidenceText(row) {
    if (row.speakerKind === 'written') return t('dialogs.rule.author-written');
    if (row.writtenQuote) return t('dialogs.writtenQuote');
    if (row.evidenceKind === 'author') return t('dialogs.evidence.author');
    if (row.evidenceKind === 'tag') return t('dialogs.evidence.tag', { text: row.evidenceText });
    if (row.evidenceKind === 'chat') return t('dialogs.evidence.chat', { text: row.evidenceText });
    const ruleKey = `dialogs.rule.${row.rule}`;
    return t(hasAnalysisText(ruleKey) ? ruleKey : 'dialogs.rule.unknown');
  }

  function say(text) {
    message = text;
    paint(model.state);
  }

  function outcome(result, okKey) {
    say(result.ok ? t(okKey) : t(REASON_KEYS[result.reason] ?? 'dialogs.assign.error.failed'));
  }

  function jump(index) {
    const result = model.jump(index);
    if (result !== null) onJump(result);
  }

  function chosenSpeaker() {
    if (draft.choice === '') return null;
    if (draft.choice === NONE) return { kind: 'none' };
    if (draft.choice === OTHER) return { kind: 'other', label: draft.label };
    if (draft.choice.startsWith(CHARACTER_PREFIX)) {
      return { kind: 'character', worldId: draft.choice.slice(CHARACTER_PREFIX.length) };
    }
    return null;
  }

  /** Runs a change of the field and keeps the focus where the author put it: `after` lists the controls to take it, in order. */
  function changeKeepingFocus(change, after) {
    focusWhenDrawn = after;
    const result = change();
    if (!result.ok) focusWhenDrawn = null;
    return result;
  }

  function assignChosen(index) {
    const speaker = chosenSpeaker();
    if (speaker === null) {
      say(t('dialogs.assign.error.speaker'));
      return;
    }
    const result = changeKeepingFocus(() => model.assign(index, speaker), [APPLY_KEY, `select:${index}`]);
    if (result.ok) {
      draft.choice = '';
      draft.label = '';
    }
    outcome(result, 'dialogs.assign.done');
  }

  function removeAssignment(assignmentId, after) {
    outcome(
      changeKeepingFocus(() => model.unassign(assignmentId), after),
      'dialogs.assign.removed'
    );
  }

  function restoreWritten(assignmentId, after) {
    outcome(changeKeepingFocus(() => model.restoreWritten(assignmentId), after), 'dialogs.written.restored');
  }

  function setPronoun(worldId, value) {
    outcome(model.setPronoun(worldId, value === '' ? null : value), 'dialogs.pronoun.saved');
  }

  function switchLine() {
    const input = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': model.isOn, 'data-focus-key': 'switch' },
      props: { checked: model.isOn },
      on: {
        change: (event) => {
          model.setSwitch(event.target.checked === true);
        },
      },
    });
    return element(doc, 'label', { className: 'analysis-switch' }, [
      input,
      element(doc, 'span', { text: t('dialogs.switch') }),
    ]);
  }

  function sceneLine(state) {
    const groups = model.sceneGroups();
    if (groups.every((group) => group.scenes.length === 0)) {
      return element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.scene.none') });
    }
    const select = element(
      doc,
      'select',
      {
        attrs: { id: 'analysis-dialogs-scene', 'data-focus-key': 'scene' },
        on: {
          change: (event) => {
            model.selectScene(event.target.value);
          },
        },
      },
      groups.map((group) =>
        element(
          doc,
          'optgroup',
          { attrs: { label: group.chapterTitle } },
          group.scenes.map((scene) =>
            element(doc, 'option', {
              text: scene.title || scene.sceneId,
              props: { value: scene.sceneId, selected: scene.sceneId === state.sceneId },
            })
          )
        )
      )
    );
    return element(doc, 'label', { className: 'analysis-field' }, [
      element(doc, 'span', { text: t('dialogs.scene.label') }),
      select,
    ]);
  }

  function shareLine(state) {
    const { share } = state;
    if (share.contributions === 0) return element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.written.all') });
    const percent = (part, whole) => (whole === 0 ? 0 : Math.round((100 * part) / whole));
    return element(doc, 'p', {
      className: 'analysis-dialogs-share',
      text: t(model.suggestionsOn ? 'dialogs.uncertain' : 'dialogs.share', {
        contributions: formatNumber(share.unknownContributions, language),
        total: formatNumber(share.contributions, language),
        percent: formatNumber(percent(share.unknownContributions, share.contributions), language),
        words: formatNumber(share.unknownWords, language),
        totalWords: formatNumber(share.words, language),
        wordPercent: formatNumber(percent(share.unknownWords, share.words), language),
      }),
    });
  }

  /** The name of a row button for a screen reader: the action, the number of the contribution, its scene and its speaker. */
  function rowLabel(action, row, sceneTitle) {
    return t('dialogs.row.label', {
      action,
      n: row.index + 1,
      scene: quoteOf(sceneTitle),
      speaker: speakerText(row),
    });
  }

  function rowItem(state, row, sceneTitle) {
    const chosen = row.index === state.selected;
    const written = row.speakerKind === 'written';
    const action = t(written ? 'dialogs.written.restore' : 'dialogs.written.exclude');
    const key = `written:${row.index}`;
    const stage = row.evidenceKind === 'author' && row.stage === 'sure' ? 'author' : row.stage;
    return element(
      doc,
      'li',
      { className: chosen ? 'analysis-dialogs-row analysis-dialogs-chosen' : 'analysis-dialogs-row' },
      [
        element(doc, 'span', {
          className: 'analysis-dialogs-stage',
          text: t(written ? 'dialogs.written.stage' : `dialogs.stage.${stage}`),
        }),
        element(doc, 'span', { className: 'analysis-dialogs-speaker', text: speakerText(row) }),
        element(doc, 'span', { className: 'analysis-dialogs-quote', text: quoteOf(row.cut) }),
        element(doc, 'span', { className: 'analysis-muted', text: evidenceText(row) }),
        !written && element(doc, 'button', {
          className: 'analysis-link',
          text: t('dialogs.row.select'),
          attrs: {
            type: 'button',
            'aria-pressed': chosen,
            'aria-label': rowLabel(t('dialogs.row.select'), row, sceneTitle),
            'data-focus-key': `select:${row.index}`,
          },
          on: {
            click: () => {
              model.select(row.index);
            },
          },
        }),
        element(doc, 'button', {
          className: 'analysis-link',
          text: t('dialogs.row.jump'),
          attrs: {
            type: 'button',
            'aria-label': rowLabel(t('dialogs.row.jump'), row, sceneTitle),
            'data-focus-key': `jump:${row.index}`,
          },
          on: {
            click: () => {
              jump(row.index);
            },
          },
        }),
        element(doc, 'button', {
          className: 'analysis-link analysis-dialogs-written',
          text: action,
          attrs: { type: 'button', 'aria-label': rowLabel(action, row, sceneTitle), 'data-focus-key': key },
          on: { click: () => {
            if (written) restoreWritten(row.assignmentId, [key]);
            else outcome(changeKeepingFocus(() => model.excludeWritten(row), [key]), 'dialogs.written.done');
          } },
        }),
      ]
    );
  }

  /** What the controls of the section need; they call back through these functions. */
  const controls = {
    doc,
    t,
    model,
    draft,
    quoteOf,
    speakerText,
    say,
    assignChosen,
    removeAssignment,
    restoreWritten,
    setPronoun,
    download,
    confirm,
  };

  function bodyOf(state) {
    const sceneTitle = sceneTitleOf(state.sceneId);
    if (state.phase === 'loading') {
      return [
        element(doc, 'p', { className: 'analysis-muted', attrs: { role: 'status' }, text: t('dialogs.loading') }),
      ];
    }
    if (state.phase === 'unavailable') {
      const key = state.reason === 'not-indexed' ? 'dialogs.notIndexed' : 'dialogs.unavailable';
      return [element(doc, 'p', { className: 'analysis-muted', text: t(key) })];
    }
    if (state.phase === 'empty') {
      const key = state.sceneId === null ? 'dialogs.empty' : 'dialogs.share.none';
      return [element(doc, 'p', { className: 'analysis-muted', text: t(key) }), issuesBlockOf(controls, state)];
    }
    if (pageScene !== state.sceneId) page = 0;
    pageScene = state.sceneId;
    page = Math.min(page, Math.floor((state.rows.length - 1) / ROW_LIMIT));
    const start = page * ROW_LIMIT;
    const visible = state.rows.slice(start, start + ROW_LIMIT);
    return [
      element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.written.help') }),
      shareLine(state),
      state.excluded?.contributions > 0 && element(doc, 'p', {
        className: 'analysis-muted',
        text: t('dialogs.written.excluded', {
          contributions: formatNumber(state.excluded.contributions, language),
          words: formatNumber(state.excluded.words, language),
        }),
      }),
      pageChoiceOf(controls, state.rows.length, ROW_LIMIT, page, (next) => {
        page = next;
        paint(model.state);
      }),
      element(
        doc,
        'ol',
        { className: 'analysis-dialogs-rows' },
        visible.map((row) => rowItem(state, row, sceneTitle))
      ),
      assignFormOf(controls, state.selected >= start && state.selected < start + ROW_LIMIT ? state : { ...state, selected: -1 }),
      issuesBlockOf(controls, state),
    ];
  }

  function contentOf(state) {
    const parts = [
      element(doc, 'h2', { className: 'analysis-heading', text: t('dialogs.heading') }),
      switchLine(),
      element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.switchHint') }),
      message ? element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: message }) : false,
    ];
    if (state.phase === 'off') {
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.off') }));
      return parts;
    }
    if (state.phase === 'locked') {
      parts.push(lockedBannerOf(controls, state));
      return parts;
    }
    parts.push(
      sceneLine(state),
      element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.note') }),
      element(doc, 'label', { className: 'analysis-check' }, [
        element(doc, 'input', {
          attrs: { type: 'checkbox', 'data-focus-key': 'suggestions' },
          props: { checked: model.suggestionsOn === true },
          on: { change: (event) => model.setSuggestions(event.target.checked) },
        }),
        element(doc, 'span', { text: t('dialogs.suggestions') }),
      ]),
      model.suggestionsOn && element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.suggestionsHelp') }),
      ...bodyOf(state),
      distribution?.element ?? false,
      pronounBlockOf(controls)
    );
    return parts;
  }

  /** The control below the section that carries `key` as its focus key, if it is drawn. */
  function controlByKey(key) {
    return [...root.querySelectorAll('[data-focus-key]')].find((node) => node.getAttribute('data-focus-key') === key);
  }

  /**
   * Takes the focus to the first of the controls that is drawn, once the state is not loading any more. The focus is taken only from where
   * the author has left it: nowhere (the body) or the section's own fallback (its heading, or the section). Anywhere else the author has
   * moved on (the editor, another control of the section), and the focus stays there.
   */
  function focusWhenDrawnControl(state) {
    if (focusWhenDrawn === null || state.phase === 'loading') return;
    const keys = focusWhenDrawn;
    focusWhenDrawn = null;
    const active = doc.activeElement;
    const leftHere = active === null || active === doc.body || active === root || active === sectionFallback(root);
    if (!leftHere) return;
    keys
      .map(controlByKey)
      .find((control) => control !== undefined)
      ?.focus({ preventScroll: true });
  }

  function paint(state) {
    if (state.selected !== lastSelected) {
      lastSelected = state.selected;
      draft.choice = '';
      draft.label = '';
    }
    repaintKeepingState(root, () => {
      root.replaceChildren(...contentOf(state).filter((part) => part !== false));
    });
    focusWhenDrawnControl(state);
  }

  // The distribution of the speech over the figures, under the list (package M3-4); none when the model has none.
  const distribution = model.distribution
    ? createDistributionSection({ document: doc, language, model: model.distribution, onJump })
    : null;
  paint(model.state);
  const stop = model.subscribe((state) => paint(state));
  return {
    element: root,
    dispose() {
      stop();
      distribution?.dispose();
    },
  };
}
