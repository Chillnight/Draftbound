import { AnalysisClient } from './analysis-client.mjs';
import { analysisText } from './analysis-i18n.mjs';
import { createEditorBridge } from './editor-bridge.mjs';
import { ensureStylesheet, markEntryOpen, mountEntryButton } from './panel-entry.mjs';
import { PanelLifecycle } from './panel-lifecycle.mjs';
import { createPanelView } from './panel-view.mjs';
import { isMainSwitchOn, readAuthorAnalysis, withDecisions } from './panel-settings.mjs';
import { mountPanelSections } from './panel-sections.mjs';
import { SECTIONS, normalizeLayout, readLayout } from './layout-store.mjs';
import { createPanelRefresh } from './panel-refresh.mjs';
import { RequestSequence } from './query-support.mjs';
import { progressFor, scopeFor, scopeNameFor } from './panel-scope.mjs';
import { createReviewSession } from './review-session.mjs';
import { createSessionModels, releaseSession } from './panel-session-models.mjs';
import { createStyleBoards } from './style-boards.mjs';
import { createAlternatives } from './alternatives-wiring.mjs';
import { createSectionModels } from './section-models.mjs';
import { createBoundFieldAccess, createFieldAccess, errorText } from './field-access.mjs';
import { createNamesPanel, sectionShown } from './names-panel.mjs';
import { createReadingsWiring } from './readings-wiring.mjs';
import { createReadingsSync } from './words-readings.mjs';
import { createPanelActions } from './panel-actions.mjs';
import { createViewReturn } from './view-return.mjs';
import { createTextMarks } from './marks-wiring.mjs';
import { createPanelProjectState } from './panel-project-state.mjs';
import { bindAmbiguousHintDecisions } from './review-decisions.mjs';
/**
 * @param {object} deps
 * @param {{run:(type:string, payload:object)=>Promise<any>}} deps.background the app's job runner
 * @param {(message:string)=>void} [deps.toast]
 * @param {()=>object|undefined} deps.getProject
 * @param {()=>string|number} deps.getProjectIncarnation
 * @param {()=>string|number} deps.getSessionEpoch
 * @param {()=>{id:string}|undefined} deps.getScene the scene shown in the editor
 * @param {(sceneId:string)=>Array<object>} [deps.getNameHints] hints of the name check of a scene (empty without them)
 * @param {(chapterId:string, sceneId:string)=>void} deps.openScene
 * @param {(view:string)=>void} deps.showView
 * @param {(source:string, inputEvidence?:object, mutationHint?:object)=>void} deps.markChanged the app's change path
 * @param {import('./panel-session-models.mjs').PanelServices} deps.services
 * @param {object} [deps.serviceOptions] timings of the analysis service (tests only)
 * @param {Document} [deps.document]
 * @param {{button:HTMLElement, label:HTMLElement}|null} [deps.entry] the navigation button when the loader has added it
 * @param {Storage} [deps.storage]
 */
export function createAnalysisPanel(deps) {
  const doc = deps.document ?? globalThis.document;
  const storage = deps.storage ?? globalThis.localStorage;
  const services = deps.services;
  const toast = deps.toast ?? (() => {});
  const report = (error) => toast(errorText(error, services.uiLanguage()));
  const { safeField, storeField } = createFieldAccess(deps, report);
  const client = new AnalysisClient({
    background: deps.background,
    getProject: deps.getProject,
    getProjectIncarnation: deps.getProjectIncarnation,
    getSessionEpoch: deps.getSessionEpoch,
    serviceOptions: { canRetry: () => gate.active, ...deps.serviceOptions },
  });
  const lifecycle = new PanelLifecycle({
    client,
    readEnabled: () => isMainSwitchOn(readAuthorAnalysis(deps.getProject())),
    onError: (error) => report(error),
  });
  let session = null;
  let switching = false;
  const hidden = createViewReturn(doc, {
    session: () => session,
    busy: () => switching,
    resumeSession,
    compareText: () => lifecycle.changed('restore'),
    refresh: () => {
      client.resumeRetry();
      refreshSession();
    },
    report: (error) => report(error),
  });
  const gate = hidden.gate;
  const readings = createReadingsWiring({
    deps,
    background: deps.background,
    client,
    host: deps.host ?? doc.defaultView ?? globalThis,
    isActive: () => session !== null && gate.active,
  });
  const syncReadings = createReadingsSync({
    readings,
    session: () => session,
    started: () => lifecycle.isStarted,
    field: () => safeField(),
    registry: () => deps.findingRegistry,
    scheduleStatus: () => scheduleStatus(),
  });

  const projectState = createPanelProjectState({
    getProject: deps.getProject,
    uiLanguage: services.uiLanguage,
    readField: safeField,
    writeField: storeField,
    getSession: () => session,
    report,
  });
  const { directory } = projectState;

  const bridge = createEditorBridge({
    document: doc,
    editorMapping: services.editorMapping,
    beginEditorNavigation: services.beginEditorNavigation,
    revealSelection: services.revealSelection,
    getProject: deps.getProject,
    getScene: deps.getScene,
    openScene: (chapterId, sceneId) => deps.openScene(chapterId, sceneId),
    readSceneText: (sceneId) => directory().textOf(sceneId),
    chapterIdOf: (sceneId) => directory().chapterIdOf(sceneId),
    onUnreachable: (state) => toast(analysisText(`occ.state.${state}`, services.uiLanguage())),
    onReachable: () => session?.places.invalidateStates(),
  });
  const names = createNamesPanel({ deps, services, directory, navigator: bridge.navigator, toast });
  const entry =
    deps.entry ??
    mountEntryButton(doc, { text: analysisText('panel.title', services.uiLanguage()), onClick: () => togglePanel() });
  if (!deps.entry) ensureStylesheet(doc); // with the loader the stylesheet comes with the first opening (H5)
  doc.defaultView?.addEventListener('draftbound-language', () => {
    if (entry && !deps.entry) entry.label.textContent = analysisText('panel.title', services.uiLanguage());
    projectState.invalidate();
    if (session) rebuildSession();
  });

  const scopeOf = (kind) => scopeFor(kind, deps.getScene?.()?.id, directory());
  const scopeNameOf = (scope) => scopeNameFor(scope, directory());
  const writingProgress = (project) => progressFor(project, services.getWritingStats);

  const manuscriptLanguage = () => deps.getProject()?.language ?? 'de-DE';
  const projectKey = () => String(deps.getProject()?.id ?? 'none');

  const describeScene = (sceneId) => {
    const scene = directory().scene(sceneId);
    return { chapterTitle: scene?.chapterTitle ?? '', title: scene?.title ?? '' };
  };

  function createSession(initialMode = 'popup') {
    const language = services.uiLanguage();
    let current = safeField();
    const layout = normalizeLayout(readLayout(storage, projectKey()));
    const sections = SECTIONS.filter((name) => sectionShown(name, current));
    if (!sections.includes(layout.section)) layout.section = sections[0] ?? layout.section;
    const view = createPanelView({
      document: doc,
      language,
      layout,
      mode: initialMode,
      attachPanel: services.attachFloatingPanel,
      switchOn: isMainSwitchOn(current),
      visibleSections: sections,
      handlers: {
        onSection: (name) => showSection(name),
        onGeometry: (bounds) => actions.saveLayout({ popupBounds: bounds }),
        onSwitch: (on) => actions.setMainSwitch(on),
        onClose: () => closePanel(),
        onRetry: () => actions.retryAnalysis(),
      },
    });
    session = {
      view,
      layout,
      language,
      manuscriptLanguage: manuscriptLanguage(),
      ...createSessionModels({
        client,
        field: current,
        storePins: actions.storePins,
        manuscriptLanguage: manuscriptLanguage(),
        wordVisibility: layout.wordVisibility,
        comparisonActive: () => gate.active && lifecycle.isStarted && isMainSwitchOn(safeField()),
        navigator: bridge.navigator,
        describeScene,
        placesVisible: () => gate.active && session?.view.placesVisible === true,
      }),
      statusSequence: new RequestSequence(),
      sections: new Map(),
    };
    const { words, ngrams } = session;
    const bound = createBoundFieldAccess(deps, deps.getProject(), report);
    const legacyBinding = bindAmbiguousHintDecisions(current.decisions, (sceneId) => directory().textOf(sceneId));
    if (legacyBinding.changed) {
      bound.writeField(withDecisions(current, legacyBinding.decisions));
      current = bound.readField();
    }
    session.boards = createStyleBoards({ client, field: bound, onError: report, isActive: () => gate.active });
    session.review = createReviewSession({
      client,
      navigator: bridge.navigator,
      describeScene,
      readField: bound.readField,
      writeField: bound.writeField,
      switchOn: (name) => isMainSwitchOn(safeField()) && safeField().switches.sections[name] !== false,
      onError: report,
      isVisible: (name) => session?.view.section === name && gate.active,
      onSectionsChanged: () => setTimeout(() => session && rebuildSession(), 0), // the tab of a rule appears or goes
    });
    session.alternatives = createAlternatives({ deps, doc, directory, bridge, field: bound, onError: report });
    session.sectionModels = createSectionModels({
      deps, client, directory, session, field: bound, bridge, onError: report, onReadingsDemandChange: syncReadings,
    });
    session.sections = mountPanelSections({
      document: doc,
      view,
      models: {
        overview: session.overview,
        comparison: session.comparison,
        manuscriptLanguage: session.manuscriptLanguage,
        words,
        ngrams,
        places: session.places,
        repetition: session.review.repetition,
        findings: session.review.findings,
        boards: session.boards,
        alternatives: session.alternatives,
        ...session.sectionModels,
        names,
        language,
      },
      sections,
      createWindowedList: services.createWindowedList,
      actions: {
        textOf: (sceneId) => directory().textOf(sceneId),
        describeScene,
        onError: report,
        onSwitch: (ruleId, on) => session?.review.setRuleSwitch(ruleId, on),
        configure: actions.configureWords,
        showSection,
        scopeNameOf,
        cancelWordClass: actions.cancelWordClass,
        reload: (model) => model.reload().then(scheduleStatus),
        loadMore: (model) => model.loadMore().then(scheduleStatus),
        togglePin: (model, key) => model.togglePin(key),
        openPlaces: actions.openPlaces,
        board: actions.board,
        placesLoadMore: () => session?.places.loadMore(),
        onJump: (result) => {
          if (result.state !== 'current') toast(analysisText(`occ.state.${result.state}`, language));
        },
      },
    });
    doc.querySelector('#manuscript-view')?.append(view.element);
    for (const model of [
      session.overview, words, ngrams, session.places, session.comparison, session.review.places,
      session.boards, ...Object.values(session.sectionModels), session.sectionModels.dialogs.distribution,
    ]) model.subscribe(scheduleStatus);
    session.review.subscribe(() => {
      scheduleStatus();
      syncReadings(); // a rule switch may start or stop the bridge
    });
    session.placesVisibilityStop = view.onPlacesVisibility?.((visible) => {
      syncReadings();
      scheduleStatus();
      if (visible && lifecycle.isStarted) session?.places.refreshIfStale().then(scheduleStatus);
    });
    session.textMarks = createTextMarks({
      deps,
      doc,
      language,
      session,
      bridge,
      services,
      directory,
      isEnabled: () => gate.active && isMainSwitchOn(safeField()),
    }); // M2-M
    session.comparison.showSection(view.section);
    gate.start();
    return session;
  }

  function destroySession() {
    bridge.navigator.cancelPending();
    if (!session) return;
    refresh.cancel();
    readings.stop();
    releaseSession(session);
    session = null;
  }

  function rebuildSession() {
    const section = session.view.section;
    const mode = session.view.mode;
    destroySession();
    createSession(mode);
    session.view.showSection(section);
    markNavigation(true);
    refreshAll();
  }

  function showSection(name) {
    if (!session) return;
    session.view.showSection(name);
    scheduleStatus();
    actions.saveLayout({ section: name });
    syncReadings(); // a section that reads the readings of word forms starts the bridge, another one gives them back
    if (name === 'words' || name === 'ngrams') {
      const model = name === 'words' ? session.words : session.ngrams;
      if ((model.state.phase === 'idle' || model.state.phase === 'stale') && lifecycle.isStarted)
        model.reload().then(scheduleStatus);
    }
    if (name === 'overview' && ['idle', 'stale'].includes(session.overview.state.phase) && lifecycle.isStarted) refresh.overview();
    if ((name === 'repetition' || name === 'findings' || session.boards.has(name)) && lifecycle.isStarted) refreshAll();
    if (name === 'names') names.paint(session, client.status);
  }

  const actions = createPanelActions({
    doc,
    storage,
    session: () => session,
    deps,
    client,
    lifecycle,
    scopeOf,
    report,
    safeField,
    storeField,
    projectKey,
    scheduleStatus: () => scheduleStatus(),
    showSection,
    syncReadings,
    afterSwitch: () => {
      refreshSession();
      session?.textMarks?.marks.update();
    },
    refreshAll: () => refreshAll(),
  });

  function refreshSession() {
    syncReadings();
    refreshAll();
  }
  const refresh = createPanelRefresh({
    session: () => session,
    lifecycle,
    client,
    safeField,
    directory,
    scopeOf,
    scopeNameOf,
    writingProgress,
    getProject: deps.getProject,
    onStatus: (current) => names.paint(current, client.status),
    isActive: () => gate.active,
  });
  const refreshAll = () => refresh.all();
  const scheduleStatus = () => refresh.status();
  const markNavigation = (open) => markEntryOpen(entry, open);
  const canStart = () => !isMainSwitchOn(safeField()) || deps.admitAnalysis?.() !== false;

  async function togglePanel() {
    if (switching) return undefined;
    if (session) return closePanel();
    if (!deps.getProject() || !canStart()) return undefined;
    hidden.clear();
    deps.showView('manuscript');
    createSession();
    markNavigation(true);
    if (gate.active) session.view.focusTab();
    await lifecycle.openPanel();
    refreshSession();
    return undefined;
  }

  async function resumeSession() {
    switching = true;
    try {
      if (!canStart()) return panel.projectClosed();
      const openingLanguage = manuscriptLanguage();
      await lifecycle.resume();
      if (!lifecycle.isOpen) return;
      if (openingLanguage !== manuscriptLanguage()) return await panel.projectReplaced();
      createSession();
      markNavigation(true);
      refreshSession();
    } finally {
      switching = false;
    }
  }

  function closePanel() {
    lifecycle.closePanel();
    destroySession();
    gate.stop();
    markNavigation(false);
    if (!doc.querySelector('#manuscript-view')?.hidden) doc.querySelector('#editor')?.focus?.();
  }

  client.onStatus((serviceStatus) => {
    if (!session) return;
    scheduleStatus();
    readings.notify(); // new scenes may bring new word forms
    session.review?.followStatus(serviceStatus); // a current index brings the open cluster lists up to date (once per epoch)
    if (gate.active) session.review?.followPlaces(serviceStatus); // the cluster places (repetitions) while they are on screen
    if (gate.active && session.view.placesVisible) session.places.followStatus(serviceStatus); // visible inline places
  });

  const panel = {
    toggle: togglePanel,
    changed(source, sceneId) {
      if (source === 'author-analysis') return;
      if (session && session.manuscriptLanguage !== manuscriptLanguage()) return panel.projectReplaced(session.view.mode);
      projectState.textChanged(sceneId);
      readings.noteActivity();
      if (!gate.active) {
        hidden.holdChange(); // H7: nothing is sent while another view is shown; the next visit compares everything
        return;
      }
      lifecycle.changed(source, sceneId);
      if (session) refresh.later();
    },
    async projectReplaced(mode = 'popup') {
      projectState.invalidate();
      const wasOpen = lifecycle.isOpen;
      if (wasOpen && gate.active && !canStart()) return panel.projectClosed();
      if (session) destroySession();
      switching = true;
      hidden.clear();
      try {
        const openingLanguage = manuscriptLanguage();
        const started = await lifecycle.projectReplaced({ startNow: gate.active });
        hidden.holdStart(started === 'deferred');
        if (wasOpen && lifecycle.isOpen && started !== 'deferred') {
          if (openingLanguage !== manuscriptLanguage()) return await panel.projectReplaced(mode);
          createSession(mode);
          markNavigation(true);
          refreshSession();
        }
      } catch (error) {
        report(error);
      } finally {
        switching = false;
      }
    },
    projectClosed() {
      projectState.invalidate();
      hidden.clear();
      destroySession();
      gate.stop();
      lifecycle.projectClosed();
      markNavigation(false);
    },
    nameHintsOf(sceneId) {
      return deps.getNameHints?.(sceneId) ?? [];
    },
  };
  return panel;
}
