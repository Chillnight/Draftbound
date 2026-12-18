// The results of the phases of a figure in the tab "Figurenstimmen" (package M3-6, EX-R08): the computed phases side by side, the note for a
// result that is not computed, outdated or unavailable, the lists of typical words and of phrases of each phase, the minimum data, and the
// places behind every number with the jump to the text. Split out of the section `phases-section.mjs`; it draws what the view model holds, and
// the text of the manuscript is never part of the markup (elements are built with properties, not with HTML strings).

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { voiceRowsOf } from './voices-rows.mjs';
import { VOICE_MINIMUM } from '../../language-engine/analysis/speakers/voice-minimum.mjs';

const rowLabelKey = (id) => (id === 'sentenceP90' ? 'phases.row.sentenceP90' : `voices.row.${id}`);

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./phases-vm.mjs').PhasesViewModel} options.model
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}} options.describeScene
 * @param {(result:{state:string, opened:boolean}|null)=>void} options.onJump
 * @returns {{resultsOf: (state:object, entries:object[])=>Node[], placesBlock: (state:object)=>Node|null}}
 */
export function createPhasesResults({ document: doc, language, model, describeScene, onJump }) {
  const t = (key, params) => analysisText(key, language, params);
  const num = (value, digits = 0) => formatNumber(value, language, digits);
  const figureLabelOf = (column) =>
    model.choices().find((choice) => choice.worldId === column.answer.figures[0]?.worldId)?.title ?? column.answer.figures[0]?.worldId ?? '';
  const placeLabelOf = (row, column) => t('voices.places.label', { row: `${row}, ${column.label}`, figure: figureLabelOf(column) });
  function measureRows(columns) {
    const first = columns.find((column) => column.rows !== null);
    if (first === undefined) return [];
    const rows = [];
    let group = null;
    for (const row of first.rows) {
      if (row.group !== group) {
        group = row.group;
        rows.push(
          element(doc, 'tr', { className: 'analysis-phases-group' }, [
            element(doc, 'th', { attrs: { colspan: columns.length + 1 }, text: t(`voices.group.${group}`) }),
          ])
        );
      }
      const cells = columns.map((column) => {
        const cell = column.rows?.find((entry) => entry.id === row.id)?.cells[0] ?? null;
        if (cell === null || cell.value === null) {
          const status = column.answer.figures[0]?.profile?.indicators?.status;
          const text = row.group === 'indicators' && status === 'updating'
            ? t('voices.indicators.waiting')
            : row.group === 'indicators' && status === 'unavailable'
              ? t('voices.indicators.unavailable')
              : t('voices.noData');
          return element(doc, 'td', { text });
        }
        return element(doc, 'td', {}, [
          element(doc, 'span', { text: num(cell.value, cell.digits) }),
          cell.places === null
            ? null
            : element(doc, 'button', {
                className: 'analysis-link',
                text: t('voices.places'),
                attrs: {
                  type: 'button',
                  'aria-label': placeLabelOf(t(rowLabelKey(row.id)), column),
                  'data-focus-key': `phase-place:${column.phaseId}:${row.id}`,
                },
                on: { click: () => void model.openPlaces(column.phaseId, cell.places) },
              }),
        ]);
      });
      rows.push(element(doc, 'tr', {}, [element(doc, 'th', { text: t(rowLabelKey(row.id)) }), ...cells]));
    }
    return rows;
  }

  function profileNotes(column) {
    const figure = column.answer.figures[0];
    if (!figure.enough) {
      return [
        element(doc, 'p', {
          className: 'analysis-phases-minimum',
          text: `${column.label}: ${t('voices.noData.detail', {
            figure: column.label,
            words: num(figure.sample.words),
            minWords: num(VOICE_MINIMUM.words),
            contributions: num(figure.sample.contributions),
            minContributions: num(VOICE_MINIMUM.contributions),
            scenes: num(figure.sample.scenes),
            minScenes: num(VOICE_MINIMUM.scenes),
          })}`,
        }),
      ];
    }
    const profile = figure.profile;
    const typical = profile.typical.rows.map((row) =>
      element(doc, 'li', {}, [
        element(doc, 'span', {
          text: t('voices.typical.row', { form: row.form, ratio: num(row.ratio, 1), count: num(row.count) }),
        }),
        element(doc, 'button', {
          className: 'analysis-link',
          text: t('voices.places'),
          attrs: {
            type: 'button',
            'aria-label': placeLabelOf(`${t('voices.typical.heading')}: ${row.form}`, column),
            'data-focus-key': `phase-place:${column.phaseId}:word:${row.form}`,
          },
          on: { click: () => void model.openPlaces(column.phaseId, { kind: 'words', key: row.form }) },
        }),
      ])
    );
    const phrases = profile.phrases.rows.map((row) =>
      element(doc, 'li', {}, [
        element(doc, 'span', {
          text: t('voices.phrases.row', { key: row.key, count: num(row.count), scenes: num(row.scenes) }),
        }),
        element(doc, 'button', {
          className: 'analysis-link',
          text: t('voices.places'),
          attrs: {
            type: 'button',
            'aria-label': placeLabelOf(`${t('voices.phrases.heading')}: ${row.key}`, column),
            'data-focus-key': `phase-place:${column.phaseId}:phrase:${row.key}`,
          },
          on: { click: () => void model.openPlaces(column.phaseId, { kind: 'phrase', key: row.key }) },
        }),
      ])
    );
    return [
      element(doc, 'h4', { text: `${column.label}: ${t('voices.typical.heading')}` }),
      typical.length === 0 ? element(doc, 'p', { text: t('voices.typical.none') }) : element(doc, 'ul', {}, typical),
      element(doc, 'h4', { text: `${column.label}: ${t('voices.phrases.heading')}` }),
      phrases.length === 0 ? element(doc, 'p', { text: t('voices.phrases.none') }) : element(doc, 'ul', {}, phrases),
    ];
  }

  function placesBlock(state) {
    const places = state.places;
    if (!places.open) return null;
    const status =
      places.status === 'loading' || places.status === 'updating'
        ? t('voices.places.loading')
        : places.status === 'outdated'
          ? t('phases.result.outdated')
          : places.status === 'error'
            ? t('voices.places.error')
            : places.status !== 'current'
              ? t('voices.places.error')
              : places.items.length === 0
                ? t('voices.places.none')
                : t('voices.places.count', { shown: num(places.items.length), total: num(places.total) });
    const items = places.items.map((item, index) => {
      const scene = describeScene(item.sceneId);
      return element(doc, 'li', {}, [
        element(doc, 'span', { text: t('voices.place.label', { n: num(index + 1), scene: scene.title }) }),
        element(doc, 'button', {
          className: 'analysis-link',
          text: t('voices.place.jump'),
          attrs: { type: 'button' },
          on: { click: () => onJump(model.jump(item)) },
        }),
      ]);
    });
    return element(doc, 'div', { className: 'analysis-phases-places' }, [
      element(doc, 'p', { text: status }),
      element(doc, 'ul', {}, items),
      places.nextFrom === null
        ? null
        : element(doc, 'button', {
            className: 'analysis-link',
            text: t('voices.places.more'),
            attrs: { type: 'button', 'aria-disabled': String(places.loading || places.status === 'updating'), 'data-focus-key': 'places-more' },
            on: { click: () => { if (!places.loading && places.status !== 'updating') void model.morePlaces(); } },
          }),
    ]);
  }

  function resultsOf(state, entries) {
    const columns = [];
    const notes = [];
    for (const id of state.selected) {
      const entry = entries.find((item) => item.id === id);
      const label = entry?.label ?? id;
      const result = model.resultOf(id);
      if (result === null) {
        notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.none')}` }));
        continue;
      }
      if (result.status === 'not-computed')
        notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.notComputed')}` }));
      else if (result.status === 'too-many')
        notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.tooMany')}` }));
      else if (result.status === 'error')
        notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.error')}` }));
      else if (result.status !== 'current')
        notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.unavailable')}` }));
      else if (!result.current) notes.push(element(doc, 'p', { text: `${label}: ${t('phases.result.outdated')}` }));
      else
        columns.push({
          phaseId: id,
          label,
          answer: result.answer,
          rows: voiceRowsOf(result.answer, new Map([[result.answer.figures[0].worldId, label]])).rows,
        });
    }
    if (columns.length === 0) return notes;
    const table = element(doc, 'table', { className: 'analysis-phases-table', attrs: { 'data-role': 'comparison' } }, [
      element(doc, 'caption', { text: t('phases.table.caption') }),
      element(doc, 'thead', {}, [
        element(doc, 'tr', {}, [
          element(doc, 'th', { text: t('phases.col.phase') }),
          ...columns.map((column) => element(doc, 'th', { text: column.label })),
        ]),
      ]),
      element(doc, 'tbody', {}, measureRows(columns)),
    ]);
    return [...notes, table, ...columns.flatMap((column) => profileNotes(column))];
  }

  return { resultsOf, placesBlock };
}
