// The distribution of the speech over the figures, drawn under the list of the dialogue section (package M3-4, R-06): per figure and stage its
// contributions, words and share; "keine Figur", "unbekannt" and "nicht gewertet" as rows of their own; the places of a row, with a jump to
// the text. It draws what the distribution model holds: the scope, the calculation and the places are asked from the model, and the wording
// describes and never grades. Nothing here is a guess: a figure is shown with its stage "sure" or "author" only.

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { repaintKeepingState } from './section-repaint.mjs';

/** Places listed for one row at most; the rest is counted, not shown. */
export const PLACE_LIMIT = 200;

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./dialogs-distribution-vm.mjs').DialogsDistributionViewModel} options.model
 * @param {(result:{state:string, opened:boolean})=>void} [options.onJump] the result of a jump (a place that moved nothing is said)
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function createDistributionSection({ document: doc, language, model, onJump = () => {} }) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', {
    className: 'analysis-board analysis-distribution',
    attrs: { 'data-board': 'distribution', 'aria-label': t('distribution.heading') },
  });
  /** The row whose places are listed; null when none is open. */
  let openKey = null;

  const count = (value) => formatNumber(value, language);
  const percent = (share) => (share === null ? '–' : `${formatNumber(Math.round(share * 1000) / 10, language, 1)} %`);

  function sceneTitles() {
    return new Map(
      model
        .scopeChoices()
        .filter((choice) => choice.kind === 'scene')
        .map((choice) => [choice.key.slice(6), choice.title])
    );
  }

  function scopeLine(state) {
    const select = element(
      doc,
      'select',
      {
        attrs: { id: 'analysis-distribution-scope', 'data-focus-key': 'distribution-scope' },
        on: {
          change: (event) => {
            model.selectScope(event.target.value);
          },
        },
      },
      model.scopeChoices().map((choice) =>
        element(doc, 'option', {
          text:
            choice.kind === 'project'
              ? t('distribution.scope.project')
              : t(`distribution.scope.${choice.kind}`, { title: choice.title }),
          props: { value: choice.key, selected: choice.key === state.scope },
        })
      )
    );
    return element(doc, 'label', { className: 'analysis-field' }, [
      element(doc, 'span', { text: t('distribution.scope') }),
      select,
    ]);
  }

  function calculateButton(state) {
    return element(doc, 'button', {
      className: 'analysis-link',
      text: t(state.held ? 'distribution.recalculate' : 'distribution.calculate'),
      attrs: { type: 'button', 'data-focus-key': 'distribution-calculate' },
      props: { disabled: state.phase === 'loading' },
      on: {
        click: () => {
          void model.calculate();
        },
      },
    });
  }

  /** The name of a row: the figure, or the words of the rows that are no figure. */
  function nameOf(row, titles) {
    if (row.kind === 'figure') return titles.get(row.worldId) ?? row.worldId;
    if (row.kind === 'none') return t('distribution.row.none');
    if (row.kind === 'unknown') return t('distribution.row.unknown');
    return t('distribution.row.unclassified');
  }

  function placesBlock(row, titles, scenes) {
    const places = model.placesOf(row.key);
    if (places.length === 0)
      return element(doc, 'p', { className: 'analysis-muted', text: t('distribution.places.none') });
    return element(
      doc,
      'ol',
      { className: 'analysis-distribution-places' },
      [
        ...places.slice(0, PLACE_LIMIT).map((place, index) => {
          const sceneTitle = scenes.get(place.sceneId) || place.sceneId;
          return element(doc, 'li', { className: 'analysis-distribution-place' }, [
            element(doc, 'span', { text: `${sceneTitle}: ${count(place.words)} ${t('distribution.words')}` }),
            element(doc, 'button', {
              className: 'analysis-link',
              text: t('distribution.place.jump'),
              attrs: {
                type: 'button',
                'aria-label': t('distribution.place.label', {
                  scene: sceneTitle,
                  n: index + 1,
                  row: nameOf(row, titles),
                }),
                'data-focus-key': `place:${row.key}:${index}`,
              },
              on: {
                click: () => {
                  const result = model.jump(place);
                  if (result !== null) onJump(result);
                },
              },
            }),
          ]);
        }),
        places.length > PLACE_LIMIT
          ? element(doc, 'li', {
              className: 'analysis-muted',
              text: t('distribution.places.more', { n: PLACE_LIMIT }),
            })
          : false,
      ].filter((part) => part !== false)
    );
  }

  function rowItem(row, titles, scenes) {
    const stage = row.kind === 'figure' ? t(`distribution.stage.${row.stage}`) : '';
    const placesOpen = openKey === row.key;
    return element(
      doc,
      'li',
      { className: 'analysis-distribution-row' },
      [
        element(doc, 'span', { className: 'analysis-distribution-name', text: nameOf(row, titles) }),
        stage ? element(doc, 'span', { className: 'analysis-muted', text: stage }) : false,
        element(doc, 'span', { className: 'analysis-distribution-count', text: count(row.beitraege) }),
        element(doc, 'span', { className: 'analysis-distribution-count', text: count(row.woerter) }),
        element(doc, 'span', { className: 'analysis-distribution-count', text: percent(row.anteil) }),
        row.kind === 'unclassified'
          ? element(doc, 'span', { className: 'analysis-muted', text: t('distribution.row.unclassifiedNote') })
          : element(doc, 'button', {
              className: 'analysis-link',
              text: placesOpen ? t('distribution.places.hide') : t('distribution.places'),
              attrs: { type: 'button', 'aria-pressed': placesOpen, 'data-focus-key': `places:${row.key}` },
              on: {
                click: () => {
                  openKey = placesOpen ? null : row.key;
                  paint(model.state);
                },
              },
            }),
        placesOpen && row.kind !== 'unclassified' ? placesBlock(row, titles, scenes) : false,
      ].filter((part) => part !== false)
    );
  }

  function headerRow() {
    return element(doc, 'li', { className: 'analysis-distribution-head analysis-muted' }, [
      element(doc, 'span', { text: t('distribution.columns.figure') }),
      element(doc, 'span', { text: '' }),
      element(doc, 'span', { text: t('distribution.columns.contributions') }),
      element(doc, 'span', { text: t('distribution.columns.words') }),
      element(doc, 'span', { text: t('distribution.columns.share') }),
    ]);
  }

  function bodyOf(state, titles, scenes) {
    const parts = [
      element(doc, 'p', {
        className: 'analysis-distribution-totals',
        text: t('distribution.totals', {
          total: count(state.totalWords),
          unclassified: count(state.unclassifiedWords),
        }),
      }),
    ];
    if (state.excluded?.contributions > 0) {
      parts.push(element(doc, 'p', {
        className: 'analysis-muted',
        text: t('dialogs.written.excluded', {
          contributions: count(state.excluded.contributions), words: count(state.excluded.words),
        }),
      }));
    }
    if (state.totalWords === 0) {
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('distribution.empty') }));
    }
    parts.push(
      element(doc, 'ol', { className: 'analysis-distribution-rows' }, [
        headerRow(),
        ...state.rows.map((row) => rowItem(row, titles, scenes)),
      ])
    );
    return parts;
  }

  function contentOf(state) {
    const parts = [
      element(doc, 'h3', { className: 'analysis-heading', text: t('distribution.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('distribution.note') }),
      element(doc, 'div', { className: 'analysis-distribution-controls' }, [scopeLine(state), calculateButton(state)]),
    ];
    if (state.phase === 'loading') {
      parts.push(
        element(doc, 'p', { className: 'analysis-muted', attrs: { role: 'status' }, text: t('distribution.loading') })
      );
    } else if (state.phase === 'unavailable') {
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('distribution.unavailable') }));
    } else if (!state.held) {
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('distribution.idle') }));
    }
    if (state.held && state.outdated) {
      parts.push(
        element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: t('distribution.outdated') })
      );
    }
    if (state.held && state.incomplete) {
      parts.push(
        element(doc, 'p', {
          className: 'analysis-notice',
          text: t('distribution.incomplete', { pending: count(state.pending), stale: count(state.stale) }),
        })
      );
    }
    if (state.held && !state.outdated && state.phase === 'ready') {
      const titles = new Map((model.figureChoices() ?? []).map((choice) => [choice.worldId, choice.title]));
      parts.push(...bodyOf(state, titles, sceneTitles()));
    }
    return parts;
  }

  function paint(state) {
    repaintKeepingState(root, () => {
      root.replaceChildren(...contentOf(state));
    });
  }

  paint(model.state);
  const stop = model.subscribe((state) => paint(state));
  return {
    element: root,
    dispose() {
      stop();
    },
  };
}
