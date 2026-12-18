const { contextBridge, ipcRenderer } = require('electron');
// Keep the writer capability in the isolated preload. The main renderer can
// choose a managed book id, never a path, writer identity or memory quota.
let rangeSession;
ipcRenderer.on('section:close', (_event, ticket) => {
  if (!rangeSession || !ticket) return;
  if (!rangeSession.ticket) rangeSession.pendingClose = ticket;
  else if (rangeSession.ticket === ticket) rangeSession.command('close');
});
async function openRange(id, command, selection) {
  if (rangeSession || typeof command !== 'function') throw new Error('Editor busy');
  const bound = rangeSession = { command };
  try {
    bound.ticket = await ipcRenderer.invoke('writing:begin-main-range', id, selection);
    if (bound.pendingClose === bound.ticket) command('close');
    const call = (method, args) => {
      if (rangeSession !== bound) return Promise.reject(new Error('Editor closed'));
      return ipcRenderer.invoke('section:invoke', method, args, bound.ticket);
    };
    const finish = async (method, args) => {
      await call(method, args);
      if (rangeSession === bound) rangeSession = undefined;
    };
    return {
      initialize: () => call('init'),
      ready: () => call('ready'),
      read: (id, rootHash) => call('read', {id, rootHash}),
      commit: request => call('commit', request),
      formatAll: request => call('format', request),
      restoreRoot: request => call('restore', request),
      find: request => call('find', request),
      cancelFind: () => call('cancel-find'),
      action: (name, rootHash) => {
        if (name !== 'export' && name !== 'copy-all') throw new Error('Invalid action');
        return call(name, {rootHash});
      },
      closed: nativeClose => finish('closed', {nativeClose:nativeClose === true}),
      cancelStart: () => finish('cancel-start'),
    };
  } catch (error) {
    if (rangeSession === bound) rangeSession = undefined;
    throw error;
  }
}
contextBridge.exposeInMainWorld('writingDesktop', {
  memory: {
    current: () => ipcRenderer.invoke('writing:memory-current'),
    subscribe(callback) {
      if (typeof callback !== 'function') throw new TypeError('Callback required');
      const listener = (_event, sample) => callback(sample);
      ipcRenderer.on('writing:memory-budget', listener);
      return () => ipcRenderer.removeListener('writing:memory-budget', listener);
    },
  },
  openRange,
  language: {
    configure: payload=>ipcRenderer.invoke('writing:language-configure',payload),
    check: payload=>ipcRenderer.invoke('writing:language-check',payload),
    nameIndex: payload=>ipcRenderer.invoke('writing:language-name-index',payload),
    spellBatch: payload=>ipcRenderer.invoke('writing:language-spell-batch',payload),
    suggest: payload=>ipcRenderer.invoke('writing:language-suggest',payload),
    metadata: payload=>ipcRenderer.invoke('writing:language-metadata',payload),
    context: payload=>ipcRenderer.invoke('writing:language-context',payload),
    cancel: id=>ipcRenderer.invoke('writing:language-cancel',id),
    status: ()=>ipcRenderer.invoke('writing:language-status'),
    restart: ()=>ipcRenderer.invoke('writing:language-restart'),
    setPreferences: payload=>ipcRenderer.invoke('writing:language-set-preferences',payload),
    onProgress: callback=>{if(typeof callback!=='function')throw TypeError('Callback required');const listener=(_event,value)=>{if(value&&typeof value.id==='string'&&Number.isInteger(value.progress)&&typeof value.phase==='string')callback({id:value.id,progress:value.progress,phase:value.phase});};ipcRenderer.on('writing:language-progress',listener);return()=>ipcRenderer.removeListener('writing:language-progress',listener);}
  },
  savePDF: options => ipcRenderer.invoke('writing:pdf', options),
  saveCorkboardOutput: options => ipcRenderer.invoke('writing:corkboard-output', options),
  setCorkboardFullscreen: active => ipcRenderer.invoke('writing:corkboard-fullscreen', active),
  onCorkboardFullscreenChanged: callback => {
    if (typeof callback !== 'function') throw new TypeError('Callback required');
    const listener = (_event, active) => { if (typeof active === 'boolean') callback(active); };
    ipcRenderer.on('writing:corkboard-fullscreen-state', listener);
    return () => ipcRenderer.removeListener('writing:corkboard-fullscreen-state', listener);
  },
  getPreferences: () => ipcRenderer.invoke('writing:preferences'),
  checkStartupUpdates: () => ipcRenderer.invoke('writing:check-startup-updates'),
  setStartupUpdateCheck: enabled => ipcRenderer.invoke('writing:set-startup-update-check', enabled),
  checkUpdates: () => ipcRenderer.invoke('writing:check-updates'),
  downloadUpdate: (id, version) => ipcRenderer.invoke('writing:download-update', id, version),
  installUpdate: (id, version) => ipcRenderer.invoke('writing:install-update', id, version),
  cancelUpdate: id => ipcRenderer.invoke('writing:cancel-update', id),
  openUpdateReleases: () => ipcRenderer.invoke('writing:open-update-releases'),
  onUpdateProgress(callback) {
    if (typeof callback !== 'function') throw new TypeError('Expected a progress listener.');
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('writing:update-progress', listener);
    return () => ipcRenderer.removeListener('writing:update-progress', listener);
  },
  getShortcutTipSeen: () => ipcRenderer.invoke('writing:shortcuts-tip-seen'),
  acknowledgeShortcuts: () => ipcRenderer.invoke('writing:acknowledge-shortcuts'),
  setTheme: theme => ipcRenderer.invoke('writing:set-theme', theme),
  activateWindowChrome: () => ipcRenderer.invoke('writing:activate-window-chrome'),
  openWindowMenu: (id, x, y) => ipcRenderer.invoke('writing:open-window-menu', id, x, y),
  previewUI: values => ipcRenderer.invoke('writing:preview-ui', values),
  setUI: values => ipcRenderer.invoke('writing:set-ui', values),
  setLanguage: language => ipcRenderer.invoke('writing:set-language', language),
  listRecovery: id => ipcRenderer.invoke('writing:list-recovery', id),
  inspectChapters: id => ipcRenderer.invoke('writing:inspect-chapters', id),
  recoverChapters: options => ipcRenderer.invoke('writing:recover-chapters', options),
  // W7-BackupRecovery (M3 P-9, SCHNITTSTELLEN §13): crash recovery and native confirmations; paths never leave the main process.
  recovery: {
    listPending: () => ipcRenderer.invoke('writing:recovery-list-pending'),
    preview: recoveryId => ipcRenderer.invoke('writing:recovery-preview', recoveryId),
    restore: options => ipcRenderer.invoke('writing:recovery-restore', options),
    result: jobId => ipcRenderer.invoke('writing:recovery-result', jobId),
    later: recoveryId => ipcRenderer.invoke('writing:recovery-later', recoveryId),
    discard: options => ipcRenderer.invoke('writing:recovery-discard', options),
    // W7-BackupRecovery (N-R2, formatVersion 1): complete form draft on request; closing its track after a confirmed save only.
    readFormDraft: recoveryId => ipcRenderer.invoke('writing:recovery-read-form-draft', recoveryId),
    clearFormDraft: options => ipcRenderer.invoke('writing:recovery-clear-form-draft', options),
    // W7-BackupRecovery (N-R1, SCHNITTSTELLE §13): series drafts; the previews are bounded sections, the restore returns { jobId }.
    previewSeries: options => ipcRenderer.invoke('writing:recovery-preview-series', options),
    restoreSeries: options => ipcRenderer.invoke('writing:recovery-restore-series', options),
    cancelRestoreSeries: jobId => ipcRenderer.invoke('writing:recovery-cancel-series', jobId),
  },
  confirm: options => ipcRenderer.invoke('writing:storage-confirm', options),
  backup: {
    list: options => ipcRenderer.invoke('writing:backup-list', options),
    runNow: () => ipcRenderer.invoke('writing:backup-run-now'),
    status: () => ipcRenderer.invoke('writing:backup-status'),
    inspectConversion: options => ipcRenderer.invoke('writing:backup-inspect-conversion', options),
    restore: options => ipcRenderer.invoke('writing:backup-restore', options),
    result: jobId => ipcRenderer.invoke('writing:backup-result', jobId),
    legacyInventory: () => ipcRenderer.invoke('writing:backup-legacy-inventory'),
    legacyConvert: options => ipcRenderer.invoke('writing:backup-legacy-convert', options),
    legacyCleanup: options => ipcRenderer.invoke('writing:backup-legacy-cleanup', options),
    legacyExport: options => ipcRenderer.invoke('writing:backup-legacy-export', options),
  },
  storage: {
    // W7-BackupRecovery: progress events of storage jobs (SCHNITTSTELLEN §2, §13), filtered to the documented fields.
    onProgress: callback => {
      if (typeof callback !== 'function') throw new TypeError('Progress callback must be a function');
      const listener = (_event, value) => {
        if (!value || typeof value.jobId !== 'string' || typeof value.kind !== 'string' || typeof value.state !== 'string') return;
        const event = { jobId: value.jobId, kind: value.kind, state: value.state, phase: typeof value.phase === 'string' ? value.phase : value.state };
        for (const key of ['bytesDone', 'bytesTotal', 'itemsDone', 'itemsTotal']) if (Number.isSafeInteger(value[key])) event[key] = value[key];
        if (typeof value.errorCode === 'string') event.errorCode = value.errorCode;
        // W7-BackupRecovery (M5, §14a): the end event of a failed location change carries { step, area, keptOld } only.
        if (value.detail && typeof value.detail === 'object') {
          const detail = {};
          for (const key of ['step', 'area', 'reason', 'code']) if (typeof value.detail[key] === 'string') detail[key] = value.detail[key].slice(0, 60);
          if (typeof value.detail.keptOld === 'boolean') detail.keptOld = value.detail.keptOld;
          event.detail = detail;
        }
        callback(event);
      };
      ipcRenderer.on('writing:storage-progress', listener);
      return () => ipcRenderer.removeListener('writing:storage-progress', listener);
    },
    // W7-BackupRecovery (M5, SCHNITTSTELLEN §13): storage locations; paths come only from the main-process folder dialog.
    getSettings: () => ipcRenderer.invoke('writing:storage-get-settings'),
    chooseFolder: area => ipcRenderer.invoke('writing:storage-choose-folder', area),
    planChange: request => ipcRenderer.invoke('writing:storage-plan-change', request),
    applyChange: request => ipcRenderer.invoke('writing:storage-apply-change', request),
    setSecondary: request => ipcRenderer.invoke('writing:storage-set-secondary', request),
    cancelJob: jobId => ipcRenderer.invoke('writing:storage-cancel-job', jobId),
    overview: () => ipcRenderer.invoke('writing:storage-overview'),
    listLocks: request => ipcRenderer.invoke('writing:storage-list-locks', request),
    releaseLock: request => ipcRenderer.invoke('writing:storage-release-lock', request),
  },
  recoverProject: options => ipcRenderer.invoke('writing:recover-project', options),
  conversion: {
    startProjectOpen: options => ipcRenderer.invoke('writing:conversion-start-project-open', options),
    startSeriesSearchOpen: options => ipcRenderer.invoke('writing:conversion-start-series-search-open', options),
    startExternal: options => ipcRenderer.invoke('writing:conversion-start-external', options),
    importExternalReady: options => ipcRenderer.invoke('writing:conversion-import-external-ready', options),
    wait: jobId => ipcRenderer.invoke('writing:conversion-wait', jobId),
    cancel: jobId => ipcRenderer.invoke('writing:conversion-cancel', jobId),
    status: jobId => ipcRenderer.invoke('writing:conversion-status', jobId),
    list: () => ipcRenderer.invoke('writing:conversion-list'),
    restoreCopy: options => ipcRenderer.invoke('writing:conversion-restore-copy', options),
    onProgress: callback => {
      if (typeof callback !== 'function') throw new TypeError('Conversion progress callback is required.');
      const listener = (_event, value) => {
        if (!value || value.kind !== 'conversion' || typeof value.jobId !== 'string' ||
            !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(value.state) ||
            typeof value.phase !== 'string') return;
        callback({
          jobId: value.jobId,
          kind: 'conversion',
          state: value.state,
          phase: value.phase,
          ...(Number.isInteger(value.progress) ? { progress: value.progress } : {}),
          ...(Number.isSafeInteger(value.bytesDone) ? { bytesDone: value.bytesDone } : {}),
          ...(Number.isSafeInteger(value.bytesTotal) ? { bytesTotal: value.bytesTotal } : {}),
          ...(typeof value.errorCode === 'string' ? { errorCode: value.errorCode } : {}),
        });
      };
      ipcRenderer.on('writing:conversion-progress', listener);
      return () => ipcRenderer.removeListener('writing:conversion-progress', listener);
    },
  },
  notices: (id, offset) => ipcRenderer.invoke('writing:notices', id, offset),
  library: () => ipcRenderer.invoke('writing:library'),
  retryLibrary: token => ipcRenderer.invoke('writing:retry-library',token),
  currentBook: (token,id,projectId) => ipcRenderer.invoke('writing:current-book',token,id,projectId),
  bookChapter: (token,id) => ipcRenderer.invoke('writing:book-chapter',token,id),
  openPaged: options => ipcRenderer.invoke('writing:open-paged', options),
  chooseFolder: () => ipcRenderer.invoke('writing:choose-folder'),
  configureRoot: options => ipcRenderer.invoke('writing:configure-root', options),
  previewProject: id => ipcRenderer.invoke('writing:preview-project', id),
  libraryReady: () => ipcRenderer.invoke('writing:library-ready'),
  openProject: (id,selection) => ipcRenderer.invoke('writing:open-project', id, selection),
  closeProject: () => ipcRenderer.invoke('writing:close-project'),
  createProject: options => ipcRenderer.invoke('writing:create-project', options),
  importProject: () => ipcRenderer.invoke('writing:import-project'),
  chooseArchive: () => ipcRenderer.invoke('writing:choose-archive'),
  importArchive: options => ipcRenderer.invoke('writing:import-archive', options),
  saveArchive: options => ipcRenderer.invoke('writing:save-archive', options),
  listSeries: () => ipcRenderer.invoke('writing:series-list'),
  getSeries: id => ipcRenderer.invoke('writing:series-get', id),
  createSeries: title => ipcRenderer.invoke('writing:series-create', title),
  updateSeries: options => ipcRenderer.invoke('writing:series-update', options),
  linkSeries: options => ipcRenderer.invoke('writing:series-link', options),
  seriesBooks: id => ipcRenderer.invoke('writing:series-books', id),
  seriesBook: (id, directory, includeRevision) => ipcRenderer.invoke('writing:series-book', id, directory, includeRevision),
  openSeriesSearchBook: guard => ipcRenderer.invoke('writing:open-series-search-book', guard),
  attachResearch: () => ipcRenderer.invoke('writing:attach-research'),
  openResearch: source => ipcRenderer.invoke('writing:open-research', source),
  onJobProgress: callback => {
    if (typeof callback !== 'function') throw new TypeError('Job progress callback must be a function');
    const listener = (_event, status) => {
      if (!status || typeof status.jobId !== 'string'
          || !['queued', 'running', 'completed', 'failed'].includes(status.state)
          || typeof status.kind !== 'string' || !Number.isInteger(status.progress)
          || typeof status.phase !== 'string') return;
      callback({
        jobId: status.jobId,
        state: status.state,
        kind: status.kind,
        progress: status.progress,
        phase: status.phase,
        createdAt: status.createdAt,
        updatedAt: status.updatedAt,
        ...(typeof status.errorCode === 'string' ? { errorCode: status.errorCode } : {})
      });
    };
    ipcRenderer.on('writing:job-progress', listener);
    return () => ipcRenderer.removeListener('writing:job-progress', listener);
  },
  completeHistoryMenu: (requestId, nativeFallback) => ipcRenderer.invoke('writing:complete-history-menu',requestId,nativeFallback),
  onAction: callback => {
    const allowed = new Set(['new-project', 'save', 'export', 'backup', 'settings', 'search', 'focus', 'theme', 'review', 'import', 'library', 'options','back','forward','update','help','notices','shortcuts','zoom-in','zoom-out','zoom-reset']);
    ipcRenderer.on('writing:action', (_event, action, requestId) => {
      if (rangeSession) {
        if (action === 'history-undo' || action === 'history-redo')
          void ipcRenderer.invoke('writing:complete-history-menu', requestId, false);
        rangeSession.command(action);
        return;
      }
      if (allowed.has(action)) callback(action);
      else if ((action === 'history-undo' || action === 'history-redo') && Number.isSafeInteger(requestId) && requestId > 0) callback(action,requestId);
    });
  }
});
