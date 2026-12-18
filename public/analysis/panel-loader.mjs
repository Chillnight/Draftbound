// Entry of the analysis panel in the app (decision H5): the app imports only this small module. It adds the toolbar
// control and forwards the hooks of the app; the panel itself (controller, view models, views, texts, the bridge to the
// language core) is loaded by a dynamic import when the button is pressed for the first time. As long as nobody opens the
// panel, whether the feature is switched on or off, none of its modules is requested and nothing is built or sent.
//
// The hooks (`changed`, `projectReplaced`, `projectClosed`) reach the controller once it exists; before that there is
// nothing that could be out of date, because the controller reads the project through functions when it opens.

import { ensureStylesheet, entryTitle, entryTooltip, mountEntryButton } from './panel-entry.mjs';

const loadController = () => import('./panel-controller.mjs');

/**
 * The same arguments as `createAnalysisPanel` of `panel-controller.mjs`; the result has the same hooks.
 * @param {object} deps
 * @param {{load?:()=>Promise<{createAnalysisPanel:(deps:object)=>object}>}} [options] `load` replaces the dynamic import (tests)
 */
export function createAnalysisPanel(deps, { load = loadController } = {}) {
  const doc = deps.document ?? globalThis.document;
  const language = () => deps.services.uiLanguage();
  let controller = null;
  let loading = null;

  const entry = mountEntryButton(doc, { text: entryTitle(language()), language: language(), onClick: () => toggle() });
  doc.defaultView?.addEventListener('draftbound-language', () => {
    if (entry) {
      entry.label.textContent = entryTitle(language());
      entry.button.title = entryTooltip(language());
      entry.button.setAttribute('aria-label', entryTooltip(language()));
    }
  });

  /** The controller, loaded once; a failed load is reported and tried again at the next click. */
  function ensureController() {
    loading ??= (async () => {
      ensureStylesheet(doc);
      const module = await load();
      controller = module.createAnalysisPanel({ ...deps, entry });
      return controller;
    })().catch((error) => {
      loading = null;
      throw error;
    });
    return loading;
  }

  let busy = false;
  async function toggle() {
    if (busy) return;
    busy = true;
    try {
      await (await ensureController()).toggle();
    } catch (error) {
      deps.toast?.(error instanceof Error ? error.message : String(error));
    } finally {
      busy = false;
    }
  }

  return {
    toggle,
    changed: (source, sceneId) => controller?.changed(source, sceneId),
    projectReplaced: () => controller?.projectReplaced(),
    projectClosed: () => controller?.projectClosed(),
    nameHintsOf: (sceneId) => deps.getNameHints?.(sceneId) ?? [],
    /** Whether the panel code has been requested (diagnostics and tests). */
    get loaded() {
      return controller !== null;
    },
  };
}


