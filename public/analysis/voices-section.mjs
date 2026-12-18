// The tab "Figurenstimmen" (package M3-5, R-07, EX-R07, EX-R10): the switch, the choice of one to four figures, the comparison side by side,
// the frequent words and the recurring phrases of each figure, and the places behind every number with a jump to the text. It draws what the
// view model holds. The wording counts and describes: it grades no voice, names no ideal and states no trait of a person. A figure with
// less than the minimum data shows its three numbers and "zu wenig Daten", never a profile. Only forms and numbers of the analysis are drawn;
// the text of the manuscript is never part of the markup (elements are built with properties, not with HTML strings).

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { repaintKeepingState } from './section-repaint.mjs';

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./voices-vm.mjs').VoicesViewModel} options.model
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}} options.describeScene
 * @param {(result:{state:string, opened:boolean})=>void} [options.onJump] the result of a jump (a place that moved nothing is said)
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function createVoicesSection({ document: doc, language, model, describeScene, onJump = () => {} }) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', {
    className: 'analysis-board analysis-voices',
    attrs: { 'data-board': 'voices', 'aria-label': t('voices.heading') },
  });
  const num = (value, digits = 0) =>
    value === null || value === undefined ? '–' : formatNumber(value, language, digits);
  const sceneTitle = (sceneId) => describeScene(sceneId).title || sceneId;

  function switchLine() {
    const input = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': model.isOn, 'data-focus-key': 'switch' },
      props: { checked: model.isOn },
      on: { change: (event) => model.setSwitch(event.target.checked === true) },
    });
    return element(doc, 'label', { className: 'analysis-switch' }, [
      input,
      element(doc, 'span', { text: t('voices.switch') }),
    ]);
  }

  function figureChoices(state) {
    const choices = model.choices();
    if (choices.length === 0) return element(doc, 'p', { className: 'analysis-muted', text: t('voices.figures.none') });
    const full = state.selected.length >= 4;
    return element(doc, 'fieldset', { className: 'analysis-voices-figures' }, [
      element(doc, 'legend', { text: t('voices.figures') }),
      ...choices.map((choice) => {
        const chosen = state.selected.includes(choice.worldId);
        return element(doc, 'label', { className: 'analysis-field analysis-voices-figure' }, [
          element(doc, 'input', {
            attrs: { type: 'checkbox', 'data-focus-key': `figure:${choice.worldId}` },
            props: { checked: chosen, disabled: !chosen && full },
            on: { change: () => model.toggle(choice.worldId) },
          }),
          element(doc, 'span', { text: choice.title }),
        ]);
      }),
    ]);
  }

  function statusLines(state) {
    const lines = [];
    if (state.phase === 'loading') lines.push(['status', t('voices.loading')]);
    else if (state.phase === 'unavailable') {
      const key = `voices.reason.${state.reason}`;
      lines.push(['status', t(key) === key ? t('voices.reason.unknown') : t(key)]);
    } else if (state.phase === 'idle' && state.reason === 'no-figure') lines.push(['status', t('voices.noFigure')]);
    else if (state.phase === 'idle' && state.result === null) lines.push(['muted', t('voices.idle')]);
    if (state.outdated) lines.push(['notice', t('voices.outdated')]);
    if (state.waiting) lines.push(['status', t('voices.waiting')]);
    return lines.map(([kind, text]) =>
      element(doc, 'p', {
        className: kind === 'muted' ? 'analysis-muted' : 'analysis-notice',
        attrs: kind === 'muted' ? {} : { role: 'status' },
        text,
      })
    );
  }

  function placeButton(figure, label, places, state) {
    const id = `${figure.worldId}|${places.kind}|${places.key ?? ''}`;
    const open = state.places.open && state.places.id === id;
    return element(doc, 'button', {
      className: 'analysis-link',
      text: open ? t('voices.places.hide') : t('voices.places'),
      attrs: {
        type: 'button',
        'aria-pressed': open,
        'aria-label': t('voices.places.label', { row: label, figure: figure.title }),
        'data-focus-key': `places:${id}`,
      },
      on: { click: () => void model.openPlaces(figure.worldId, places) },
    });
  }

  function placesBlock(state) {
    const places = state.places;
    if (!places.open) return false;
    const parts = [element(doc, 'h3', { className: 'analysis-heading', text: t('voices.places') })];
    const waiting = places.status === 'loading' || places.status === 'updating';
    if (waiting)
      parts.push(
        element(doc, 'p', { className: 'analysis-muted', attrs: { role: 'status' }, text: t('voices.places.loading') })
      );
    if (!waiting && places.status !== 'current')
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.places.error') }));
    else if (!waiting && places.total === 0)
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.places.none') }));
    else if (places.total > 0) {
      parts.push(
        element(doc, 'p', {
          className: 'analysis-muted',
          text: t('voices.places.count', { shown: num(places.items.length), total: num(places.total) }),
        }),
        element(
          doc,
          'ol',
          { className: 'analysis-voices-places' },
          places.items.map((place, index) =>
            element(doc, 'li', { className: 'analysis-voices-place' }, [
              element(doc, 'span', { text: sceneTitle(place.sceneId) }),
              element(doc, 'button', {
                className: 'analysis-link',
                text: t('voices.place.jump'),
                attrs: {
                  type: 'button',
                  'aria-label': t('voices.place.label', { n: index + 1, scene: sceneTitle(place.sceneId) }),
                  'data-focus-key': `place:${index}`,
                },
                on: {
                  click: () => {
                    const result = model.jump(place);
                    if (result !== null) onJump(result);
                  },
                },
              }),
            ])
          )
        )
      );
      if (places.nextFrom !== null)
        parts.push(
          element(doc, 'button', {
            className: 'analysis-link',
            text: t('voices.places.more'),
            attrs: { type: 'button', 'aria-disabled': String(places.loading || places.status === 'updating'), 'data-focus-key': 'places-more' },
            on: { click: () => { if (!places.loading && places.status !== 'updating') void model.morePlaces(); } },
          })
        );
    }
    return element(doc, 'div', { className: 'analysis-voices-placelist' }, parts);
  }

  function table(rows, state) {
    const head = element(doc, 'tr', {}, [
      element(doc, 'th', { attrs: { scope: 'col' }, text: t('voices.col.figure') }),
      ...rows.figures.map((figure) => element(doc, 'th', { attrs: { scope: 'col' }, text: figure.title })),
    ]);
    const body = [];
    let group = null;
    for (const row of rows.rows) {
      if (row.group !== group) {
        group = row.group;
        body.push(
          element(doc, 'tr', { className: 'analysis-voices-group' }, [
            element(doc, 'th', {
              attrs: { scope: 'colgroup', colspan: rows.figures.length + 1 },
              text: t(`voices.group.${group}`),
            }),
          ])
        );
      }
      const label = t(`voices.row.${row.id}`);
      body.push(
        element(doc, 'tr', {}, [
          element(doc, 'th', { attrs: { scope: 'row' }, text: label }),
          ...row.cells.map((cell, k) =>
            element(doc, 'td', { className: 'analysis-voices-cell' }, [
              cell === null
                ? element(doc, 'span', {
                    className: 'analysis-muted',
                    text: rows.figures[k].enough ? '–' : t('voices.noData'),
                  })
                : element(doc, 'span', { text: num(cell.value, cell.digits) }),
              cell !== null && cell.places !== null ? placeButton(rows.figures[k], label, cell.places, state) : false,
            ])
          ),
        ])
      );
    }
    return element(doc, 'table', { className: 'analysis-voices-table' }, [
      element(doc, 'caption', { text: t('voices.table.caption') }),
      element(doc, 'thead', {}, [head]),
      element(doc, 'tbody', {}, body),
    ]);
  }

  function figureBlock(figure, profile, state) {
    const parts = [element(doc, 'h3', { className: 'analysis-heading', text: figure.title })];
    parts.push(
      element(doc, 'p', {
        className: 'analysis-muted',
        text: t('voices.sample', {
          figure: figure.title,
          words: num(figure.sample.words),
          contributions: num(figure.sample.contributions),
          scenes: num(figure.sample.scenes),
        }),
      })
    );
    if (profile === null) {
      parts.push(
        element(doc, 'p', {
          className: 'analysis-notice',
          text: t('voices.noData.detail', {
            figure: figure.title,
            words: num(figure.sample.words),
            minWords: num(figure.minimum.words),
            contributions: num(figure.sample.contributions),
            minContributions: num(figure.minimum.contributions),
            scenes: num(figure.sample.scenes),
            minScenes: num(figure.minimum.scenes),
          }),
        })
      );
      return element(doc, 'section', { className: 'analysis-voices-figureblock' }, parts);
    }
    const typical = profile.typical;
    parts.push(
      element(doc, 'h4', { text: t('voices.typical.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('voices.typical.note') })
    );
    if (typical.status !== 'current')
      parts.push(
        element(doc, 'p', {
          className: 'analysis-notice',
          text: t('voices.typical.small', { words: num(typical.referenceWords), min: num(typical.minimum) }),
        })
      );
    else if (typical.rows.length === 0)
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.typical.none') }));
    else
      parts.push(
        element(
          doc,
          'ul',
          { className: 'analysis-voices-list' },
          typical.rows.map((row) =>
            element(doc, 'li', {}, [
              element(doc, 'span', {
                text: t('voices.typical.row', { form: row.form, ratio: num(row.ratio, 1), count: num(row.count) }),
              }),
              placeButton(figure, row.form, { kind: 'words', key: row.form }, state),
            ])
          )
        )
      );
    parts.push(
      element(doc, 'h4', { text: t('voices.phrases.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('voices.phrases.note') })
    );
    if (profile.phrases.rows.length === 0)
      parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.phrases.none') }));
    else
      parts.push(
        element(
          doc,
          'ul',
          { className: 'analysis-voices-list' },
          profile.phrases.rows.map((row) =>
            element(doc, 'li', {}, [
              element(doc, 'span', {
                text: t('voices.phrases.row', { key: row.key, count: num(row.count), scenes: num(row.scenes) }),
              }),
              placeButton(figure, row.key, { kind: 'phrase', key: row.key }, state),
            ])
          )
        )
      );
    return element(doc, 'section', { className: 'analysis-voices-figureblock' }, parts);
  }

  function resultBlocks(state) {
    const rows = model.rows();
    if (rows === null) return [];
    const parts = [element(doc, 'p', { className: 'analysis-muted', text: t('voices.source') }), table(rows, state)];
    parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.sentences.note') }));
    parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.address.note') }));
    rows.indicators.forEach((indicator) => {
      if (indicator.status === 'updating')
        parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.indicators.waiting') }));
      else if (indicator.status === 'unavailable')
        parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.indicators.unavailable') }));
    });
    const block = placesBlock(state);
    if (block !== false) parts.push(block);
    rows.figures.forEach((figure, k) => parts.push(figureBlock(figure, rows.profiles[k], state)));
    return parts;
  }

  function contentOf(state) {
    const parts = [
      element(doc, 'h2', { className: 'analysis-heading', text: t('voices.heading') }),
      switchLine(),
      element(doc, 'p', { className: 'analysis-muted', text: t('voices.switchHint') }),
    ];
    if (state.phase === 'off')
      return [...parts, element(doc, 'p', { className: 'analysis-muted', text: t('voices.off') })];
    if (state.phase === 'needs-dialogs')
      return [
        ...parts,
        element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: t('voices.needsDialogs') }),
      ];
    parts.push(element(doc, 'p', { className: 'analysis-muted', text: t('voices.note') }), figureChoices(state));
    parts.push(
      element(doc, 'button', {
        className: 'analysis-link',
        text: t(state.result === null ? 'voices.calculate' : 'voices.recalculate'),
        attrs: { type: 'button', 'aria-disabled': String(state.phase === 'loading'), 'data-focus-key': 'calculate' },
        on: { click: () => { if (state.phase !== 'loading') void model.calculate(); } },
      }),
      ...statusLines(state)
    );
    if (state.result !== null) parts.push(...resultBlocks(state));
    return parts;
  }

  function paint(state) {
    repaintKeepingState(root, () => root.replaceChildren(...contentOf(state)));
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
