// Refresh of the open panel: after a change the figures on screen are asked again, and the status line follows the service.
// The controller hands over what it needs as functions and keeps the session; this module holds only the two timers
// (review H16: the controller stays below the size limit).

import { isMainSwitchOn } from './panel-settings.mjs';
import { updatePanelStatus } from './panel-status.mjs';

const STATUS_DELAY_MS = 120;
const REFRESH_DELAY_MS = 350;

/** Match each request's actual denominator. A filter in the word form list is not a global filter. */
export function sectionInput(current) {
  const section = current.view.section;
  const { scope, filters } = current.words.state;
  const project = { kind: 'project' };
  if (section === 'overview' || section === 'workComparison') return { scope: project, filters: { manuscriptOnly: true } };
  if (section === 'words' || section === 'ngrams') return current[section].state;
  if (section === 'repetition') {
    const { dialog, manuscriptOnly, minLength } = filters;
    return { scope, filters: { dialog, manuscriptOnly, minLength } };
  }
  if (section === 'findings') return { scope, filters: {} };
  if (section === 'dialogs') {
    const sceneId = current.sectionModels?.dialogs?.state.sceneId;
    if (sceneId) return { scope: { kind: 'scene', ids: [sceneId] }, filters: {} };
  }
  if (['rhythm', 'style', 'compass'].includes(section)) {
    return { scope: project, filters: { manuscriptOnly: filters.manuscriptOnly === true } };
  }
  return { scope: project, filters: {} };
}

/**
 * @param {object} ctx
 * @param {() => object|null} ctx.session the open session, null while the panel is closed
 * @param {object} ctx.lifecycle the panel lifecycle
 * @param {object} ctx.client the analysis client
 * @param {() => object} ctx.safeField the validated project field
 * @param {() => object} ctx.directory the scene directory of the project
 * @param {(kind: string) => object} ctx.scopeOf the scope of a kind for the current scene
 * @param {(scope: object) => string} ctx.scopeNameOf the name of a scope
 * @param {(project: object) => unknown} ctx.writingProgress the writing progress of a project
 * @param {() => object|undefined} ctx.getProject
 * @param {() => boolean} [ctx.isActive] false while another view than the manuscript view is shown: nothing is asked then (H7)
 * @param {(session: object) => void} [ctx.onStatus] called with the open session before each status update (the names section paints here)
 */
export function createPanelRefresh(ctx) {
  let refreshTimer = 0;
  let statusTimer = 0;
  let indexReady = ctx.client.status?.state === 'current';

  ctx.client.onStatus?.((status) => {
    const wasReady = indexReady;
    indexReady = status?.state === 'current';
    if (wasReady && !indexReady) ctx.session()?.comparison?.invalidate(status?.state ?? 'stale');
    if (!wasReady && indexReady) all();
  });

  function overview() {
    const current = ctx.session();
    if (!current || !ctx.lifecycle.isStarted || !indexReady) return;
    current.overview.refresh({
      scope: { kind: 'project' },
      filters: { manuscriptOnly: true },
      chapters: ctx.directory().chapters,
      progress: ctx.writingProgress(ctx.getProject()),
    });
  }

  /** Asks every visible model for its answers; the analysis answers `updating` until its index is complete. */
  function all() {
    const current = ctx.session();
    if (!current || ctx.isActive?.() === false) return;
    current.view.setOff(!isMainSwitchOn(ctx.safeField()));
    current.alternatives?.refreshSwitch();
    if (ctx.lifecycle.isStarted && indexReady) {
      for (const model of [current.words, current.ngrams]) {
        const kind = model.state.scope.kind;
        if (kind === 'chapter' || kind === 'scene') model.configure({ scope: ctx.scopeOf(kind) });
      }
      const visible = current.view.section;
      if (visible === 'overview') overview();
      if (visible === 'words' || visible === 'ngrams') {
        (visible === 'words' ? current.words : current.ngrams).reload().then(status);
      }
      if (current.places.state.source) {
        if (current.view.placesVisible) current.places.refresh().then(status);
        else current.places.deferRefresh();
      }
      if (visible === 'repetition' || visible === 'findings') current.review.refreshVisible(visible, sectionInput(current));
      current.comparison?.refresh();
      current.boards?.refreshVisible(visible, {
        filters: { manuscriptOnly: current.words.state.filters.manuscriptOnly === true },
      });
    }
    current.places.invalidateStates();
    status();
  }

  /** Status line: the service and the figures on screen, with the scope and the filters in use. */
  function status() {
    const current = ctx.session();
    if (!current) return;
    current.statusSequence?.cancel(); // Revoke the old scope before the debounce for a new one.
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => refreshStatus(), STATUS_DELAY_MS);
  }

  async function refreshStatus() {
    const current = ctx.session();
    if (!current || ctx.isActive?.() === false) return;
    ctx.onStatus?.(current);
    const from = current.view.placesVisible && current.places.state.source
      ? current.places
      : { state: sectionInput(current) };
    await updatePanelStatus({
      session: current,
      client: ctx.client,
      lifecycle: ctx.lifecycle,
      enabled: isMainSwitchOn(ctx.safeField()),
      from,
      scopeName: ctx.scopeNameOf(from.state.scope),
    });
  }

  /** A change of the project: the figures are asked again after a short pause (debounced). */
  function later() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => all(), REFRESH_DELAY_MS);
  }

  /** Stops both timers (the session is being released). */
  function cancel() {
    ctx.session()?.statusSequence?.cancel();
    clearTimeout(refreshTimer);
    clearTimeout(statusTimer);
  }

  return { overview, all, status, later, cancel };
}
