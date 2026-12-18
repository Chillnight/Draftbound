// The lists of the style compass section (package M2-S): the candidates as questions, the preferences with their editing, the deliberate
// departures, and the data (export, import, dismissed candidates, reset). It draws what the model holds; every change goes through
// the model's store, and an error (a locked field, an invalid range) is shown in words, never thrown into the panel.

import { COMPASS_FIGURES } from '../../language-engine/analysis/style-compass/profile.mjs';
import { COMPASS_LIMITS } from '../../language-engine/analysis/style-compass/schema.mjs';
import {
  exportCompass,
  exportRaw,
  parseCompassExport,
} from '../../language-engine/analysis/style-compass/transfer.mjs';
import { CompassLockedError } from '../../language-engine/analysis/style-compass/store.mjs';
import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';

/** A candidate key (a JSON array of its parts) in words for the list of dismissed suggestions. */
function describeCandidateKey(key) {
  try {
    const [kind, first, second] = JSON.parse(key);
    return `${kind}: ${first}${second === undefined ? '' : ` → ${second}`}`;
  } catch {
    return key;
  }
}

const button = (doc, text, onClick, focusKey, extra = {}) =>
  element(doc, 'button', {
    className: 'analysis-link',
    text,
    attrs: { type: 'button', 'data-focus-key': focusKey, ...extra },
    on: { click: onClick },
  });

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./compass-vm.mjs').CompassViewModel} options.model
 * @param {(text:string, filename:string)=>void} options.download hands a text to the author as a file
 * @param {(question:string)=>boolean} options.confirm
 * @param {(message:string)=>void} options.say shows a short notice in the section
 * @param {(sceneId:string)=>string} options.sceneLabel
 */
export function createCompassLists({ document: doc, language, model, download, confirm, say, sceneLabel }) {
  const t = (key, params) => analysisText(key, language, params);
  const store = model.store;
  const attempt = (change) => {
    say('');
    try {
      return change();
    } catch (error) {
      say(error instanceof CompassLockedError ? t('compass.error.locked') : String(error?.message ?? error));
      return undefined;
    }
  };
  const metricLabel = (metricId) => t(`metric.${metricId}`);
  const registerLabel = (register) => t(`compass.register.${register}`);
  const num = (value) => formatNumber(value, language, 2);

  function candidates() {
    const views = model.candidateViews(language);
    return element(doc, 'section', { className: 'analysis-group', attrs: { 'data-part': 'candidates' } }, [
      element(doc, 'h3', { text: t('compass.cand.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('compass.cand.note') }),
      views.length === 0
        ? element(doc, 'p', { className: 'analysis-muted', text: t('compass.cand.none') })
        : element(
            doc,
            'ul',
            { className: 'analysis-compass-list' },
            views.map((view) =>
              element(doc, 'li', { attrs: { 'data-candidate': view.candidateKey } }, [
                element(doc, 'span', { text: view.text }),
                button(
                  doc,
                  t('compass.cand.confirm'),
                  () => attempt(() => model.confirmCandidate(view.candidateKey)),
                  `cand-yes:${view.candidateKey}`,
                  { disabled: !view.canConfirm }
                ),
                button(
                  doc,
                  t('compass.cand.dismiss'),
                  () => attempt(() => store.dismissCandidate(view.candidateKey)),
                  `cand-no:${view.candidateKey}`
                ),
                view.canConfirm
                  ? false
                  : element(doc, 'span', { className: 'analysis-muted', text: t('compass.cand.noRange') }),
              ])
            )
          ),
    ]);
  }

  function rangeEditor(preference) {
    const input = (name, value) =>
      element(doc, 'input', {
        attrs: {
          type: 'number',
          step: 'any',
          value,
          'aria-label': t(`compass.pref.${name}`),
          'data-focus-key': `pref-${name}:${preference.id}`,
        },
        props: { value: String(value) },
      });
    const min = input('min', preference.min);
    const max = input('max', preference.max);
    const save = button(
      doc,
      t('compass.pref.save'),
      () => {
        const next = { min: Number(min.value), max: Number(max.value) };
        if (!Number.isFinite(next.min) || !Number.isFinite(next.max) || next.min > next.max)
          return say(t('compass.pref.invalid'));
        attempt(() => store.updatePreference(preference.id, next));
        return undefined;
      },
      `pref-save:${preference.id}`
    );
    return [min, max, save];
  }

  function preferenceItem(preference) {
    const params = {
      key: preference.key,
      to: preference.to,
      metric: preference.metricId ? metricLabel(preference.metricId) : '',
      register: preference.register ? registerLabel(preference.register) : '',
      min: num(preference.min),
      max: num(preference.max),
    };
    return element(doc, 'li', { attrs: { 'data-preference': preference.id } }, [
      element(doc, 'span', { text: t(`compass.pref.${preference.kind}`, params) }),
      ...(preference.kind === 'range' ? rangeEditor(preference) : []),
      button(
        doc,
        t('compass.pref.remove'),
        () => attempt(() => store.removePreference(preference.id)),
        `pref-del:${preference.id}`
      ),
    ]);
  }

  function addRangeForm() {
    const figure = element(
      doc,
      'select',
      { attrs: { 'aria-label': t('compass.pref.figure'), 'data-focus-key': 'add-figure' } },
      COMPASS_FIGURES.map(({ metricId }) =>
        element(doc, 'option', { text: metricLabel(metricId), props: { value: metricId } })
      )
    );
    const register = element(doc, 'select', {
      attrs: { 'aria-label': t('compass.pref.register'), 'data-focus-key': 'add-register' },
    });
    const chosenFigure = () => COMPASS_FIGURES.find((entry) => entry.metricId === figure.value) ?? COMPASS_FIGURES[0];
    const fill = () => {
      const { registers } = chosenFigure();
      register.replaceChildren(
        ...registers.map((r) => element(doc, 'option', { text: registerLabel(r), props: { value: r } }))
      );
    };
    figure.addEventListener('change', fill);
    fill();
    const field = (name) =>
      element(doc, 'input', {
        attrs: {
          type: 'number',
          step: 'any',
          'aria-label': t(`compass.pref.${name}`),
          'data-focus-key': `add-${name}`,
        },
      });
    const min = field('min');
    const max = field('max');
    const add = button(
      doc,
      t('compass.pref.add'),
      () => {
        if (min.value === '' || max.value === '' || Number(min.value) > Number(max.value))
          return say(t('compass.pref.invalid'));
        attempt(() =>
          store.addPreference({
            kind: 'range',
            metricId: chosenFigure().metricId,
            register: register.value || chosenFigure().registers[0],
            min: Number(min.value),
            max: Number(max.value),
          })
        );
        return undefined;
      },
      'add-range'
    );
    return element(doc, 'div', { className: 'analysis-compass-form' }, [figure, register, min, max, add]);
  }

  function preferences() {
    const list = store.isLocked ? [] : store.state.value.preferences;
    return element(doc, 'section', { className: 'analysis-group', attrs: { 'data-part': 'preferences' } }, [
      element(doc, 'h3', { text: t('compass.prefs.heading') }),
      element(doc, 'p', { className: 'analysis-muted', text: t('compass.prefs.note') }),
      list.length === 0
        ? element(doc, 'p', { className: 'analysis-muted', text: t('compass.prefs.none') })
        : element(doc, 'ul', { className: 'analysis-compass-list' }, list.map(preferenceItem)),
      addRangeForm(),
    ]);
  }

  function exceptions() {
    const list = store.isLocked ? [] : store.state.value.exceptions;
    const text = (e) =>
      t('compass.exc.entry', {
        scene: e.scopeKind === 'scene' ? sceneLabel(e.scopeId) : e.scopeId,
        metric: e.metricId === '*' ? t('compass.exc.all') : metricLabel(e.metricId),
        register: e.register === '*' ? t('compass.register.all') : registerLabel(e.register),
      });
    return element(doc, 'section', { className: 'analysis-group', attrs: { 'data-part': 'exceptions' } }, [
      element(doc, 'h3', { text: t('compass.exc.heading') }),
      list.length === 0
        ? element(doc, 'p', { className: 'analysis-muted', text: t('compass.exc.none') })
        : element(
            doc,
            'ul',
            { className: 'analysis-compass-list' },
            list.map((e) =>
              element(doc, 'li', { attrs: { 'data-exception': e.id } }, [
                element(doc, 'span', { text: text(e) }),
                button(
                  doc,
                  t('compass.exc.remove'),
                  () => attempt(() => store.removeException(e.id)),
                  `exc-del:${e.id}`
                ),
              ])
            )
          ),
    ]);
  }

  function importer() {
    const file = element(doc, 'input', {
      attrs: {
        type: 'file',
        accept: '.json,application/json',
        'aria-label': t('compass.data.import'),
        'data-focus-key': 'import',
      },
    });
    file.addEventListener('change', async () => {
      const chosen = file.files?.[0];
      if (!chosen) return;
      // The size is checked on the file, before a byte of it is read.
      if (chosen.size > COMPASS_LIMITS.importBytes) return say(t('compass.import.size'));
      try {
        const count = store.importPreferences(parseCompassExport(await chosen.text()));
        say(t('compass.data.imported', { count }));
      } catch (error) {
        const code = /^E_COMPASS_IMPORT:(\w+)/u.exec(error?.message ?? '')?.[1];
        say(
          error instanceof CompassLockedError
            ? t('compass.error.locked')
            : t(
                ['size', 'json', 'format', 'version'].includes(code) ? `compass.import.${code}` : 'compass.import.other'
              )
        );
      }
    });
    return file;
  }

  function data() {
    const dismissed = store.isLocked ? [] : store.state.value.dismissed;
    return element(doc, 'section', { className: 'analysis-group', attrs: { 'data-part': 'data' } }, [
      element(doc, 'h3', { text: t('compass.data.heading') }),
      element(doc, 'div', { className: 'analysis-compass-form' }, [
        button(
          doc,
          t('compass.data.export'),
          () => attempt(() => download(exportCompass(store.value()), 'style-compass.json')),
          'export',
          { disabled: store.isLocked }
        ),
        importer(),
      ]),
      dismissed.length === 0
        ? false
        : element(doc, 'div', {}, [
            element(doc, 'h4', { text: t('compass.data.dismissed') }),
            element(
              doc,
              'ul',
              { className: 'analysis-compass-list' },
              dismissed.map((key) =>
                element(doc, 'li', {}, [
                  element(doc, 'span', { text: describeCandidateKey(key) }),
                  button(
                    doc,
                    t('compass.data.restore'),
                    () => attempt(() => store.restoreDismissed(key)),
                    `restore:${key}`
                  ),
                ])
              )
            ),
          ]),
      button(
        doc,
        t('compass.reset'),
        () => confirm(t('compass.reset.confirm')) && attempt(() => store.reset()),
        'reset'
      ),
    ]);
  }

  /** The banner of a locked field: what happened, the way to keep the raw value, the way out. */
  function lockedBanner() {
    const { reason, raw } = store.state;
    const why = reason === 'newer-version' ? t('compass.locked.newer-version') : String(reason ?? '');
    return element(doc, 'section', { className: 'analysis-group analysis-compass-locked', attrs: { role: 'alert' } }, [
      element(doc, 'h3', { text: t('compass.locked.title') }),
      element(doc, 'p', {
        text: reason === 'too-deep' ? t('compass.locked.discarded') : t('compass.locked.text', { reason: why }),
      }),
      button(
        doc,
        t('compass.exportRaw'),
        () => attempt(() => download(exportRaw(raw), 'style-compass-raw.json')),
        'export-raw'
      ),
      button(
        doc,
        t('compass.reset'),
        () => confirm(t('compass.reset.confirm')) && attempt(() => store.reset()),
        'reset'
      ),
    ]);
  }

  return { candidates, preferences, exceptions, data, lockedBanner };
}
