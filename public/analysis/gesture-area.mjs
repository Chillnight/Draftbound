// The area "gestures" inside the repetition section (package M2-G): the buttons that choose the area, the switch of the gestures, the
// definition (version, what counts, what does not), and for the selected gesture its rate, its surrounding and its scenes. It draws what
// the repetition model holds and computes nothing; every decision (the area, the switch, the selection) is the model's. The places
// and the exceptions of a gesture are the ones of every cluster (the section draws them for both areas).

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { AREAS } from './repetition-vm.mjs';

/**
 * The texts of a gesture row: the kind with the category, the rate per 1,000 words and the surrounding of its places.
 * @param {{detail:object|null}} row @param {(key:string, params?:object)=>string} t @param {'de'|'en'} language
 */
export function gestureRowTexts(row, t, language) {
  const detail = row.detail;
  if (!detail) return { kind: t('rep.kind.gesture'), rate: '', surroundings: '' };
  const kind = detail.category
    ? `${t('rep.kind.gesture')}: ${t(`gesture.category.${detail.category}`)}`
    : t('rep.kind.gesture');
  const rate =
    typeof detail.perThousand === 'number'
      ? t('gesture.rate', { value: formatNumber(detail.perThousand, language, 2) })
      : '';
  const { dialog = 0, narration = 0, unclear = 0 } = detail.surroundings ?? {};
  return { kind, rate, surroundings: t('gesture.surroundings', { dialog, narration, unclear }) };
}

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./repetition-vm.mjs').RepetitionViewModel} options.model
 * @param {(sceneId:string)=>{chapterTitle:string, title:string}|undefined} [options.describeScene]
 * @returns {{controls:HTMLElement, detail:HTMLElement, paint:()=>void}}
 */
export function createGestureArea({ document: doc, language, model, describeScene }) {
  const t = (key, params) => analysisText(key, language, params);
  const controls = element(doc, 'div', { className: 'analysis-rep-areas' });
  const detail = element(doc, 'div', { className: 'analysis-gesture-detail', attrs: { hidden: true } });
  const run = (action) => Promise.resolve().then(action);

  function paintControls() {
    controls.replaceChildren();
    const { area } = model.state;
    const choose = element(
      doc,
      'div',
      { className: 'analysis-rep-actions', attrs: { role: 'group', 'aria-label': t('rep.areas') } },
      AREAS.map((name) =>
        element(doc, 'button', {
          className: 'analysis-secondary',
          text: t(`rep.area.${name}`),
          attrs: { type: 'button', 'aria-pressed': area === name, 'data-focus-key': `area:${name}` },
          on: { click: () => run(() => model.setArea(name)) },
        })
      )
    );
    controls.append(choose);
    if (area !== 'gesture') return;
    const toggle = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': model.isOn, 'data-focus-key': 'gesture-switch' },
      on: { change: () => run(() => model.setGestureSwitch(toggle.checked)) },
    });
    toggle.checked = model.isOn;
    controls.append(
      element(doc, 'h2', { className: 'analysis-heading', text: t('gesture.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('gesture.note') }),
      element(doc, 'label', { className: 'analysis-switch' }, [
        toggle,
        element(doc, 'span', { text: t('gesture.switch') }),
      ]),
      element(
        doc,
        'details',
        { className: 'analysis-definition analysis-definition-text', attrs: { 'data-disclosure-key': 'gesture-definition' } },
        [
          element(doc, 'summary', {
            text: t('gesture.definition.title'),
            attrs: { 'data-focus-key': 'gesture-definition' },
          }),
          element(doc, 'p', { text: t('gesture.definition') }),
        ]
      )
    );
  }

  function sceneName(sceneId) {
    const scene = describeScene?.(sceneId);
    return scene ? [scene.chapterTitle, scene.title].filter(Boolean).join(' · ') : sceneId;
  }

  function paintDetail() {
    detail.replaceChildren();
    const { area } = model.state;
    const row = model.selectedRow;
    detail.hidden = area !== 'gesture' || !model.isOn;
    if (detail.hidden) return;
    if (!row?.detail) {
      detail.append(element(doc, 'p', { className: 'analysis-muted', text: t('gesture.select') }));
      return;
    }
    const texts = gestureRowTexts(row, t, language);
    detail.append(
      element(doc, 'p', {
        className: 'analysis-muted',
        text: [row.key, texts.rate, texts.surroundings].filter(Boolean).join(' · '),
      }),
      element(doc, 'h3', { className: 'analysis-subheading', text: t('gesture.scenes.heading') }),
      element(
        doc,
        'ul',
        { className: 'analysis-gesture-scenes' },
        row.detail.scenes.map((scene) =>
          element(doc, 'li', {
            text: t('gesture.scene', {
              scene: sceneName(scene.sceneId),
              count: scene.count,
              value: typeof scene.perThousand === 'number' ? formatNumber(scene.perThousand, language, 2) : '–',
            }),
          })
        )
      )
    );
    if (row.detail.scenesTruncated) {
      detail.append(element(doc, 'p', { className: 'analysis-muted', text: t('gesture.scenes.more') }));
    }
  }

  return {
    controls,
    detail,
    paint() {
      paintControls();
      paintDetail();
    },
  };
}

