// The controls of the dialogue section (package M3-3): the form that assigns a speaker to the chosen contribution, the list of the assignments
// that do not apply, the pronouns of the figures, and the banner of a locked field with its raw export and its reset. Split out of the section
// so that the section stays below the size limit. Each control draws what the model holds and sends its action to the model; the outcome goes
// back to the section through the functions of the context (`say`, `assignChosen`, `removeAssignment`, `setPronoun`).

import { hasAnalysisText } from './analysis-i18n.mjs';
import { PRONOUN_CHOICES } from './dialogs-vm.mjs';
import { element } from './dom-helpers.mjs';

/** The choice of the assignment form for "no figure"; a figure is `c:` and its id, the empty choice is "please choose". */
export const NONE = 'none';
export const OTHER = 'other';
export const CHARACTER_PREFIX = 'c:';
/** The focus key of the "Zuweisen" button of the assignment form. */
export const APPLY_KEY = 'apply';

/** The control that takes the focus after the issue at `index` is removed: the issue that moves into its place, or none. */
export function nextIssueKeys(issues, index) {
  const rest = issues.filter((_, position) => position !== index);
  const next = rest[Math.min(index, rest.length - 1)];
  return next === undefined ? [] : [`issue:${next.assignmentId}`];
}

/**
 * What the controls need from the section.
 * @typedef {Object} ControlContext
 * @property {Document} doc
 * @property {(key: string, params?: object) => string} t the text of a key in the language of the section
 * @property {import('./dialogs-vm.mjs').DialogsViewModel} model
 * @property {{choice: string, label: string}} draft what the author chose in the assignment form so far
 * @property {(text: string) => string} quoteOf the text in quotation marks of the language
 * @property {(item: object) => string} speakerText the speaker of a row or an issue, in words
 * @property {(index: number) => void} assignChosen assigns the chosen speaker to the contribution at `index`
 * @property {(assignmentId: string, after: string[]) => void} removeAssignment removes an assignment and says so; `after` lists the controls
 *   that take the focus once the change is drawn (in order)
 * @property {(assignmentId: string, after: string[]) => void} restoreWritten restores any earlier speaker choice
 * @property {(worldId: string, value: string) => void} setPronoun states (or takes back) the pronoun of a figure
 * @property {(text: string) => void} say the message of the section
 * @property {(text: string, filename: string) => void} download
 * @property {(question: string) => boolean} confirm
 */

/**
 * The assignment form of the chosen contribution, or the hint to choose one first.
 * @param {ControlContext} ctx
 * @param {{rows: object[], selected: number}} state
 */
export function assignFormOf(ctx, state) {
  const { doc, t, model, draft, assignChosen, removeAssignment } = ctx;
  const head = element(doc, 'h4', { text: t('dialogs.assign.heading') });
  const row = state.rows[state.selected];
  if (row === undefined || row.speakerKind === 'written') {
    return element(doc, 'section', { className: 'analysis-dialogs-assign' }, [
      head,
      element(doc, 'p', { className: 'analysis-muted', text: t(row ? 'dialogs.written.review' : 'dialogs.assign.none') }),
    ]);
  }
  const choice = element(
    doc,
    'select',
    {
      attrs: { 'aria-label': t('dialogs.assign.speaker'), 'data-focus-key': 'choice' },
      on: {
        change: (event) => {
          draft.choice = event.target.value;
        },
      },
    },
    [
      element(doc, 'option', {
        text: t('dialogs.assign.option.keep'),
        props: { value: '', selected: draft.choice === '' },
      }),
      element(doc, 'option', {
        text: t('dialogs.assign.option.none'),
        props: { value: NONE, selected: draft.choice === NONE },
      }),
      element(doc, 'option', {
        text: t('dialogs.assign.option.other'),
        props: { value: OTHER, selected: draft.choice === OTHER },
      }),
      ...model.characterChoices().map((entry) =>
        element(doc, 'option', {
          text: entry.title,
          props: {
            value: `${CHARACTER_PREFIX}${entry.id}`,
            selected: draft.choice === `${CHARACTER_PREFIX}${entry.id}`,
          },
        })
      ),
    ]
  );
  const label = element(doc, 'input', {
    attrs: { type: 'text', maxlength: 80, 'aria-label': t('dialogs.assign.label'), 'data-focus-key': 'label' },
    props: { value: draft.label },
    on: {
      input: (event) => {
        draft.label = event.target.value;
      },
    },
  });
  return element(doc, 'section', { className: 'analysis-dialogs-assign' }, [
    head,
    element(doc, 'p', { text: t('dialogs.assign.target', { n: row.index + 1, quote: row.cut }) }),
    element(doc, 'label', { className: 'analysis-field' }, [
      element(doc, 'span', { text: t('dialogs.assign.speaker') }),
      choice,
    ]),
    element(doc, 'label', { className: 'analysis-field' }, [
      element(doc, 'span', { text: t('dialogs.assign.label') }),
      label,
    ]),
    element(doc, 'button', {
      className: 'analysis-link',
      text: t('dialogs.assign.apply'),
      attrs: { type: 'button', 'data-focus-key': APPLY_KEY },
      on: {
        click: () => {
          assignChosen(row.index);
        },
      },
    }),
    row.assignmentId
      ? element(doc, 'button', {
          className: 'analysis-link',
          text: t('dialogs.assign.remove'),
          attrs: { type: 'button', 'data-focus-key': 'remove' },
          on: {
            click: () => {
              removeAssignment(row.assignmentId, [APPLY_KEY, `select:${row.index}`]);
            },
          },
        })
      : false,
    element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.assign.replaceNote') }),
    element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.assign.repeatNote') }),
  ]);
}

/**
 * The assignments of the scene that do not apply (stale or unplaced), each with its removal.
 * @param {ControlContext} ctx
 * @param {{issues: object[]}} state
 */
export function issuesBlockOf(ctx, state) {
  const { doc, t, quoteOf, speakerText, removeAssignment, restoreWritten } = ctx;
  if (state.issues.length === 0) return false;
  return element(doc, 'section', { className: 'analysis-dialogs-issues' }, [
    element(doc, 'h4', { text: t('dialogs.issue.heading') }),
    element(
      doc,
      'ul',
      {},
      state.issues.map((issue, index) => {
        const written = issue.speakerKind === 'written';
        const action = t(written ? 'dialogs.written.clear' : 'dialogs.issue.remove');
        return element(doc, 'li', {}, [
          element(doc, 'span', { text: t(written ? 'dialogs.issue.written' : `dialogs.issue.${issue.kind}`) }),
          element(doc, 'span', {
            className: 'analysis-muted',
            text: `${quoteOf(issue.quote)} · ${speakerText(issue)}`,
          }),
          element(doc, 'button', {
            className: 'analysis-link',
            text: action,
            attrs: {
              type: 'button',
              'aria-label': t('dialogs.issue.label', {
                action,
                quote: quoteOf(issue.quote),
                speaker: speakerText(issue),
              }),
              'data-focus-key': `issue:${issue.assignmentId}`,
            },
            on: {
              click: () => {
                const remove = written ? restoreWritten : removeAssignment;
                remove(issue.assignmentId, nextIssueKeys(state.issues, index));
              },
            },
          }),
        ]);
      })
    ),
  ]);
}

/** Keep the same bounded number of rows in the DOM while making every contribution editable. */
export function pageChoiceOf({ doc, t }, total, limit, page, selectPage) {
  if (total <= limit) return false;
  const pages = Array.from({ length: Math.ceil(total / limit) }, (_, index) => element(doc, 'option', {
    text: `${index * limit + 1}–${Math.min((index + 1) * limit, total)}`,
    props: { value: String(index), selected: index === page },
  }));
  return element(doc, 'label', { className: 'analysis-field' }, [
    element(doc, 'span', { text: t('dialogs.rows.page') }),
    element(doc, 'select', {
      attrs: { 'data-focus-key': 'dialogs-page' },
      on: { change: event => selectPage(Number(event.target.value)) },
    }, pages),
  ]);
}

/**
 * The pronouns of the figures: one choice per figure, the author states them; the list is limited to the first figures.
 * @param {ControlContext} ctx
 */
export function pronounBlockOf(ctx) {
  const { doc, t, model, setPronoun } = ctx;
  const { rows, total } = model.pronounRows();
  if (total === 0) return false;
  const options = (current) => [
    element(doc, 'option', { text: t('dialogs.pronouns.none'), props: { value: '', selected: current === null } }),
    ...PRONOUN_CHOICES.map((pronoun) =>
      element(doc, 'option', {
        text: pronoun === 'they' ? t('dialogs.pronouns.they') : pronoun,
        props: { value: pronoun, selected: current === pronoun },
      })
    ),
  ];
  return element(doc, 'section', { className: 'analysis-dialogs-pronouns' }, [
    element(doc, 'h4', { text: t('dialogs.pronouns.heading') }),
    element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.pronouns.note') }),
    element(
      doc,
      'ul',
      {},
      rows.map((row) =>
        element(doc, 'li', {}, [
          element(doc, 'span', { text: row.title }),
          element(
            doc,
            'select',
            {
              attrs: { 'aria-label': row.title, 'data-focus-key': `pronoun:${row.id}` },
              on: {
                change: (event) => {
                  setPronoun(row.id, event.target.value);
                },
              },
            },
            options(row.pronoun)
          ),
        ])
      )
    ),
    total > rows.length
      ? element(doc, 'p', { className: 'analysis-muted', text: t('dialogs.pronouns.limit', { n: rows.length }) })
      : false,
  ]);
}

/**
 * The banner of a locked field: what happened, the raw value as a download, and the way out (the reset, after a confirmation).
 * @param {ControlContext} ctx
 * @param {{reason: string}} state
 */
export function lockedBannerOf(ctx, state) {
  const { doc, t, model, download, confirm, say } = ctx;
  const reasonKey = `dialogs.locked.reason.${state.reason}`;
  return element(doc, 'section', { className: 'analysis-group analysis-dialogs-locked', attrs: { role: 'alert' } }, [
    element(doc, 'h3', { text: t('dialogs.locked.title') }),
    element(doc, 'p', { text: t('dialogs.locked.text') }),
    hasAnalysisText(reasonKey) ? element(doc, 'p', { className: 'analysis-muted', text: t(reasonKey) }) : false,
    element(doc, 'button', {
      className: 'analysis-link',
      text: t('dialogs.locked.export'),
      attrs: { type: 'button', 'data-focus-key': 'export' },
      on: {
        click: () => {
          download(model.exportRaw(), 'dialogs-speakers-raw.json');
        },
      },
    }),
    element(doc, 'button', {
      className: 'analysis-link',
      text: t('dialogs.locked.reset'),
      attrs: { type: 'button', 'data-focus-key': 'reset' },
      on: {
        click: () => {
          if (!confirm(t('dialogs.locked.resetConfirm'))) return;
          model.resetField();
          say('');
        },
      },
    }),
  ]);
}
