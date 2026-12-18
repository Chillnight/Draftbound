// The card of the alternatives under a places list (package M2-A): the button that asks for the alternatives of the selected place,
// the four depths with their texts, the preview in the whole sentence and the button that takes one alternative of the depth "same
// meaning" into the text. It draws what the model holds and decides nothing; the asking and the taking are the model's. Text of the
// manuscript only enters the page as text nodes. A repaint keeps the keyboard focus (M2-0).

import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { repaintKeepingState } from './section-repaint.mjs';

const placeKey = (place) => (place ? `${place.sceneId}:${place.start}:${place.end}:${place.quote}` : '');

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./alternatives-vm.mjs').AlternativesViewModel} options.model
 * @param {()=>object|undefined} options.selected the place selected in the list above, or undefined
 * @param {()=>boolean} options.switchOn whether the section is on (main switch and its own switch)
 * @param {(on:boolean)=>void} options.onSwitch the switch of the alternatives was changed
 */
export function createAlternativesCard({ document: doc, language, model, selected, switchOn, onSwitch }) {
  const t = (key, params) => analysisText(key, language, params);
  const root = element(doc, 'section', { className: 'analysis-alternatives' });

  const sentence = (preview, middle, className) =>
    element(doc, 'p', { className: 'analysis-alt-preview', attrs: { 'aria-label': t('alt.preview') } }, [
      preview.cutBefore ? t('alt.cut') : '',
      preview.before,
      element(doc, 'mark', { className, text: middle }),
      preview.after,
      preview.cutAfter ? t('alt.cut') : '',
    ]);

  function tierA(items, applicable, word) {
    return items.map((item, index) =>
      element(doc, 'li', { className: 'analysis-alt-item' }, [
        element(doc, 'span', { className: 'analysis-alt-word', text: item.replacement }),
        sentence(item.preview, item.replacement, 'analysis-alt-new'),
        applicable
          ? element(doc, 'button', {
              className: 'analysis-secondary',
              text: t('alt.take'),
              attrs: {
                type: 'button',
                'aria-label': t('alt.take.label', { word, replacement: item.replacement }),
                'data-focus-key': `alt-take:${index}`,
              },
              on: { click: () => void model.apply(index) },
            })
          : false,
      ])
    );
  }

  function tierB(items) {
    return items.map((item) => {
      const how =
        item.kind === 'nuance'
          ? t('alt.b.nuance', { group: t(`alt.group.${item.group}`) })
          : [t('alt.b.related'), item.labels.length > 0 ? t('alt.b.register', { labels: item.labels.join(', ') }) : '']
              .filter(Boolean)
              .join(' · ');
      return element(doc, 'li', { className: 'analysis-alt-item' }, [
        element(doc, 'span', { className: 'analysis-alt-word', text: item.form ?? item.lemma }),
        element(doc, 'span', {
          className: 'analysis-muted',
          text: item.form && item.form !== item.lemma ? `${item.lemma} · ${how}` : how,
        }),
      ]);
    });
  }

  function tier(key, items, withNote = true) {
    if (items.length === 0) return false;
    return element(doc, 'section', { className: 'analysis-alt-tier', attrs: { 'data-tier': key } }, [
      element(doc, 'h4', { className: 'analysis-subheading', text: t(`alt.tier.${key}`) }),
      withNote ? element(doc, 'p', { className: 'analysis-muted', text: t(`alt.tier.${key}.note`) }) : false,
      element(doc, 'ul', { className: 'analysis-alt-list' }, items),
    ]);
  }

  function resultBody(state) {
    const { result } = state;
    const body = [];
    if (!result.safe) {
      body.push(
        element(
          doc,
          'p',
          { className: 'analysis-notice', attrs: { role: 'status', 'data-reason': result.reason ?? '' } },
          [
            result.reason === 'no-equivalent'
              ? t('alt.reason.no-equivalent')
              : `${t('alt.none')} ${result.reason ? t(`alt.reason.${result.reason}`) : ''}`.trim(),
          ]
        )
      );
    }
    if (result.inSpeech)
      body.push(
        element(doc, 'p', {
          className: 'analysis-muted',
          attrs: { 'data-speech-hint': true },
          text: t('alt.speech.hint'),
        })
      );
    body.push(
      tier('a', tierA(result.a, state.applicable, result.word)),
      tier('b', tierB(result.b)),
      tier(
        'c',
        result.c.map((item) =>
          element(doc, 'li', { className: 'analysis-alt-item' }, [
            element(doc, 'span', { className: 'analysis-alt-word', text: t('alt.c.drop', { form: item.form }) }),
            element(doc, 'p', { className: 'analysis-alt-preview' }, [
              item.preview.cutBefore ? t('alt.cut') : '',
              item.preview.before,
              element(doc, 'del', { text: item.preview.removed }),
              item.preview.after,
              item.preview.cutAfter ? t('alt.cut') : '',
            ]),
          ])
        )
      ),
      result.d.length > 0
        ? element(doc, 'section', { className: 'analysis-alt-tier', attrs: { 'data-tier': 'd' } }, [
            element(doc, 'h4', { className: 'analysis-subheading', text: t('alt.tier.d') }),
            element(
              doc,
              'ul',
              { className: 'analysis-alt-list' },
              result.d.map((item) => element(doc, 'li', { text: t(`alt.${item.id}`) }))
            ),
          ])
        : false
    );
    return body;
  }

  function paintContent() {
    const state = model.state;
    const on = switchOn();
    const toggle = element(doc, 'input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-checked': on, 'data-focus-key': 'alt-switch' },
      on: { change: () => onSwitch(toggle.checked) },
    });
    toggle.checked = on;
    root.replaceChildren(
      element(doc, 'h3', { className: 'analysis-subheading', text: t('alt.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('alt.note') }),
      element(doc, 'label', { className: 'analysis-switch' }, [toggle, element(doc, 'span', { text: t('alt.switch') })])
    );
    if (!on) {
      root.append(element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: t('alt.off') }));
      return;
    }
    const place = selected();
    const ask = element(doc, 'button', {
      className: 'analysis-secondary',
      text: t('alt.show'),
      attrs: { type: 'button', 'data-focus-key': 'alt-show', disabled: !place || state.phase === 'loading' },
      on: { click: () => place && void model.show(place) },
    });
    root.append(ask);
    if (!place) root.append(element(doc, 'p', { className: 'analysis-muted', text: t('alt.select') }));
    const live = element(doc, 'div', { attrs: { 'aria-live': 'polite' } });
    root.append(live);
    if (state.phase === 'loading')
      live.append(element(doc, 'p', { className: 'analysis-muted', text: t('alt.loading') }));
    if (state.phase === 'stale') live.append(element(doc, 'p', { className: 'analysis-notice', text: t('alt.stale') }));
    if (state.phase === 'error' && state.notice)
      live.append(
        element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: t(state.notice) })
      );
    if (state.phase === 'applied')
      live.append(
        element(doc, 'p', {
          className: 'analysis-notice',
          attrs: { role: 'status' },
          text: t('alt.applied', state.applied),
        })
      );
    if (state.phase === 'ready') {
      if (state.notice)
        live.append(
          element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' }, text: t(state.notice) })
        );
      live.append(...resultBody(state).filter(Boolean));
    }
  }

  const paint = () => repaintKeepingState(root, paintContent);
  const unsubscribe = model.subscribe(paint);
  paint();
  return {
    element: root,
    /** The selection of the list above may have changed: what the card shows belongs to the place it was asked for. */
    sync() {
      const place = selected();
      if (model.state.place && placeKey(model.state.place) !== placeKey(place)) model.reset();
      else paint();
    },
    paint,
    dispose() {
      unsubscribe();
      root.remove();
    },
  };
}
