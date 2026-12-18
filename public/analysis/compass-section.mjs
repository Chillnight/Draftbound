// The style compass section (package M2-S): the observed profile as a table (the project value, the usual range of the author's scenes,
// the scenes outside it with the places of each), and the lists of `compass-lists.mjs` below it. It draws what the model holds and
// decides nothing itself; the places and the switch are the controller's decisions. A repaint keeps the keyboard focus and the open
// explanations (M2-0). The wording describes and never grades.

import { analysisText } from './analysis-i18n.mjs';
import { browserDownload } from './browser-download.mjs';
import { createCompassLists } from './compass-lists.mjs';
import { SCENE_LIST_LIMIT } from './compass-vm.mjs';
import { element } from './dom-helpers.mjs';
import { infoButton } from './overview-section.mjs';
import { repaintKeepingState } from './section-repaint.mjs';

/** Figures whose places the analysis can list (the style indicators); the share of dialogue has none. */
const hasPlaces = (metricId) => metricId.startsWith('style.');

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./compass-vm.mjs').CompassViewModel} options.model
 * @param {(on:boolean)=>void} options.onSwitch the switch of the section was changed
 * @param {(request:{metricId:string, register?:string, label:string, scope?:object}, trigger?:HTMLElement)=>void} options.onOpenPlaces
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}} options.describeScene
 * @param {(text:string, filename:string)=>void} [options.download]
 * @param {(question:string)=>boolean} [options.confirm]
 */
export function createCompassSection({
  document: doc,
  language,
  model,
  onSwitch,
  onOpenPlaces,
  describeScene,
  download = browserDownload(doc),
  confirm = (question) => doc.defaultView.confirm(question),
}) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', {
    className: 'analysis-board analysis-compass',
    attrs: { 'data-board': 'compass' },
  });
  const notice = element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' } });
  const sceneLabel = (sceneId) => {
    const { chapterTitle, title } = describeScene(sceneId);
    return [chapterTitle, title].filter(Boolean).join(' / ') || sceneId;
  };
  const say = (message) => {
    notice.textContent = message;
  };
  const lists = createCompassLists({ document: doc, language, model, download, confirm, say, sceneLabel });
  const button = (text, onClick, focusKey, extra = {}) =>
    element(doc, 'button', {
      className: 'analysis-link',
      text,
      attrs: { type: 'button', 'data-focus-key': focusKey, ...extra },
      on: { click: onClick },
    });

  function sceneItem(row, entry) {
    return element(doc, 'li', {}, [
      element(doc, 'span', {
        text: t('compass.scene.value', {
          scene: sceneLabel(entry.sceneId),
          value: model.valueText(row.metricId, entry.value, language),
        }),
      }),
      hasPlaces(row.metricId)
        ? button(
            t('compass.action.places'),
            (event) =>
              onOpenPlaces({
                metricId: row.metricId,
                register: row.register === 'all' ? undefined : row.register,
                label: row.label,
                scope: { kind: 'scene', ids: [entry.sceneId] },
              }, event.currentTarget ?? event.target),
            `places:${row.key}:${entry.sceneId}`,
            { 'aria-label': t('compass.action.placesFor', { scene: sceneLabel(entry.sceneId) }) }
          )
        : false,
      button(
        t('compass.action.exception'),
        () => model.markException({ sceneId: entry.sceneId, metricId: row.metricId, register: row.register }),
        `exc:${row.key}:${entry.sceneId}`
      ),
    ]);
  }

  function outsideCell(row) {
    if (row.status === 'unavailable') return element(doc, 'td', {});
    const part = (name, list) =>
      list.length === 0
        ? false
        : element(doc, 'details', { attrs: { 'data-disclosure-key': `outside:${row.key}:${name}` } }, [
            element(doc, 'summary', {
              text: t(`compass.outside.${name}`, { count: list.length }),
              attrs: { 'data-focus-key': `outside:${row.key}:${name}` },
            }),
            element(
              doc,
              'ul',
              { className: 'analysis-compass-list' },
              list.slice(0, SCENE_LIST_LIMIT).map((entry) => sceneItem(row, entry))
            ),
          ]);
    const empty = row.above.length === 0 && row.below.length === 0;
    return element(doc, 'td', {}, [
      empty ? element(doc, 'span', { className: 'analysis-muted', text: t('compass.outside.none') }) : false,
      part('above', row.above),
      part('below', row.below),
    ]);
  }

  function profileTable(rows) {
    const head = element(
      doc,
      'tr',
      {},
      ['', 'compass.col.value', 'compass.col.range', 'compass.col.outside'].map((key) =>
        element(doc, 'th', { attrs: { scope: 'col' }, text: key ? t(key) : '' })
      )
    );
    const body = rows.map((row) =>
      element(doc, 'tr', { attrs: { 'data-row': row.key, 'data-status': row.status } }, [
        element(doc, 'th', { attrs: { scope: 'row' } }, [
          `${row.label} (${row.registerLabel})`,
          infoButton(doc, row.metricId, language),
          button(
            row.watched ? t('compass.action.unwatch') : t('compass.action.watch'),
            () => model.toggleWatch(row.metricId, row.register),
            `watch:${row.key}`,
            { 'aria-pressed': row.watched }
          ),
        ]),
        element(doc, 'td', {}, [
          element(doc, 'span', { className: 'analysis-value', text: row.valueText }),
          hasPlaces(row.metricId) && row.status !== 'unavailable'
            ? button(
                t('compass.action.places'),
                (event) =>
                  onOpenPlaces({
                    metricId: row.metricId,
                    register: row.register === 'all' ? undefined : row.register,
                    label: row.label,
                  }, event.currentTarget ?? event.target),
                `places:${row.key}`
              )
            : false,
        ]),
        element(doc, 'td', {}, [
          row.rangeText ? element(doc, 'span', { text: row.rangeText }) : false,
          row.authorRange ? element(doc, 'span', { className: 'analysis-muted', text: row.authorRange }) : false,
        ]),
        outsideCell(row),
      ])
    );
    return element(doc, 'table', { className: 'analysis-board-table' }, [
      element(doc, 'thead', {}, [head]),
      element(doc, 'tbody', {}, body),
    ]);
  }

  function paintContent() {
    root.replaceChildren();
    const on = model.isOn;
    const toggle = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': on, 'data-focus-key': 'compass-switch' },
      on: { change: () => onSwitch(toggle.checked) },
    });
    toggle.checked = on;
    const noteKey = model.noteKey();
    root.append(
      element(doc, 'h2', { className: 'analysis-heading', text: t('compass.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('compass.note') }),
      element(doc, 'label', { className: 'analysis-switch' }, [
        toggle,
        element(doc, 'span', { text: t('compass.switch') }),
      ]),
      notice
    );
    if (!on) return;
    if (model.store.isLocked) {
      root.append(lists.lockedBanner());
      return;
    }
    if (noteKey)
      root.append(
        element(doc, 'p', { className: 'analysis-notice', text: t(noteKey), attrs: { 'data-note': noteKey } })
      );
    root.append(
      element(doc, 'section', { className: 'analysis-group', attrs: { 'data-part': 'profile' } }, [
        element(doc, 'h3', { text: t('compass.profile.heading') }),
        element(doc, 'p', { className: 'analysis-muted', text: t('compass.profile.note') }),
        profileTable(model.rows(language)),
      ]),
      lists.candidates(),
      lists.preferences(),
      lists.exceptions(),
      lists.data()
    );
  }

  const paint = () => repaintKeepingState(root, paintContent);
  const unsubscribe = model.subscribe(paint);
  paint();
  return {
    element: root,
    render: paint,
    dispose() {
      unsubscribe();
      model.dispose();
    },
  };
}
