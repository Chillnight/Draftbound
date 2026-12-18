import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { sectionCatalogLimit } from './memory-governor.mjs';
import { projectFolderPrefix } from '../project.mjs';

const MiB = 1024 ** 2;
const invalid = () => new Error('Invalid manuscript request');

function startWorker(progress, governor) {
  const thread = new Worker(new URL('./paged-worker.mjs', import.meta.url));
  let sequence = 0, failure;
  const waiting = new Map();
  function fail(error) {
    failure = error;
    for (const {reject} of waiting.values()) reject(error);
    waiting.clear();
  }
  thread.on('error', fail);
  thread.on('exit', () => fail(new Error('Manuscript worker stopped')));
  thread.on('message', ({id, result, error, phase, percent}) => {
    if (phase) return progress(phase, percent);
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    if (error) job.reject(Object.assign(new Error(error.message), error));
    else job.resolve(result);
  });
  const call = (method, args) => new Promise((resolve, reject) => {
    if (failure) return reject(failure);
    // A save may run much later than admission. Keep the current allowance
    // separate from renderer arguments so a retry never inherits a stale cap.
    const needsCatalog = (method === 'init' && args.action === 'open') ||
      ['resume', 'commit', 'format', 'restore', 'snapshot'].includes(method);
    const maxCatalogBytes = needsCatalog ? sectionCatalogLimit(governor.sample()) : undefined;
    if (maxCatalogBytes === 0) return reject(Object.assign(new Error('E_SECTION_BUDGET'), {reason:'memory-pressure'}));
    const id = ++sequence;
    waiting.set(id, {resolve, reject});
    thread.postMessage({id, method, args, maxCatalogBytes});
  });
  return {
    call, cancel: method => thread.postMessage({cancel: method}),
    async close() {
      try { await call('release'); }
      finally { await thread.terminate(); }
    },
  };
}

export function createPagedWorkspace({ BrowserWindow, clipboard, dialog, ipcMain, sourceRoot, parent,
  getLibrary, getRecoveryRoot, getCurrentDirectory, owner, url, governor, getLanguage, getTheme, onOpened, checkDirectories }) {
  const address = new URL('/section-workspace.html', url).href;
  let active;
  const tr = (de, en) => getLanguage() === 'en' ? en : de;
  const trusted = (event, ticket) => {
    if (!active?.child || active.child.isDestroyed() || event.sender !== active.child.webContents ||
        !event.senderFrame || event.senderFrame !== event.sender.mainFrame || active.releasing) throw invalid();
    if (active.ticket) {
      const current = new URL(event.senderFrame.url);
      if (ticket !== active.ticket || current.origin !== new URL(url).origin || current.pathname !== '/') throw invalid();
    } else if (ticket !== undefined || event.senderFrame.url !== address) throw invalid();
    return active;
  };
  async function pickSource(library, {action, id}) {
    if (action === 'open' || action === 'copy') return library.resolveDirectory(id);
    if (action === 'new') return null;
    if (action !== 'import' && action !== 'restore') throw invalid();
    const text = action === 'import';
    const result = await dialog.showOpenDialog(parent, {
      title: text ? tr('UTF-8-Text auswählen', 'Select UTF-8 text') : tr('Manuskriptsicherung auswählen', 'Select manuscript backup'),
      properties: [text ? 'openFile' : 'openDirectory'],
      ...(text ? {filters: [{name: 'Text', extensions: ['txt']}]} : {}),
    });
    if (result.canceled) return false;
    const filename = result.filePaths[0];
    if (!path.isAbsolute(filename) || (text && path.extname(filename).toLowerCase() !== '.txt')) throw invalid();
    return filename;
  }
  async function action(state, method, rootHash) {
    const {child, worker, title, size} = state;
    if (method === 'copy-all') {
      if (size <= 4 * MiB && governor.sample().availableBytes > 32 * MiB) {
        clipboard.writeText(await worker.call(method, {rootHash}));
        return true;
      }
      const result = await dialog.showMessageBox(child, {
        message: tr('Der Text ist zu groß für die Zwischenablage. Als Textdatei speichern?',
          'The manuscript is too large for the clipboard. Save it as a text file?'),
        buttons: [tr('Exportieren','Export'),tr('Abbrechen','Cancel')], cancelId: 1,
      });
      if (result.response !== 0) return false;
      method = 'export';
    }
    const name = projectFolderPrefix(title);
    if (method === 'export') {
      const chosen = await dialog.showSaveDialog(child, {
        title: tr('Nur Text in neue Datei exportieren', 'Export plain text to a new file'),
        defaultPath: name + '.txt', filters: [{name: 'Text', extensions: ['txt']}],
      });
      if (chosen.canceled) return false;
      await worker.call('export', {rootHash, filename: chosen.filePath});
      return true;
    }
    if (method !== 'snapshot' || state.full) throw invalid();
    const chosen = await dialog.showOpenDialog(child, {
      title: tr('Ziel für eine neue Manuskriptsicherung wählen','Choose location for a new manuscript backup'),
      properties: ['openDirectory','createDirectory'],
    });
    if (chosen.canceled) return false;
    const location = chosen.filePaths[0];
    const relative = path.relative(state.root, location);
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
      throw new Error(tr('Bitte einen Ort außerhalb der Projektbibliothek wählen.', 'Choose a location outside the project library.'));
    const destination = path.join(location, name + '-Backup-' + randomUUID().slice(0, 8));
    await checkDirectories?.([destination]);
    await worker.call('snapshot', {rootHash, destination});
    await dialog.showMessageBox(child, {message: tr('Manuskriptsicherung geprüft', 'Manuscript backup verified'), detail: destination});
    return true;
  }
  async function initialize(state) {
    if (state.started) throw invalid();
    state.started = true;
    const {worker, child} = state;
    const request = { ...state.options };
    await state.verifySelection?.();
    let result = await worker.call('init', request);
    await state.verifySelection?.(result.catalog?.projectId);
    if (result.pending) {
      const decision = await dialog.showMessageBox(child, {type: 'question',
        message: tr('Eine unterbrochene Speicherung wurde gefunden.', 'An interrupted save was found.'),
        detail: tr('Den geprüften Stand wiederherstellen? Beim Abbrechen bleibt er erhalten.',
          'Recover the verified revision? Cancel to keep it for later.'),
        buttons: [tr('Wiederherstellen', 'Recover'),tr('Abbrechen', 'Cancel')], cancelId: 1, defaultId: 1});
      if (decision.response !== 0) { if (!state.ticket) child.destroy(); return null; }
      await state.verifySelection?.();
      result = await worker.call('resume', {rootHash: result.pending.rootHash});
    }
    state.full = result.catalog.profile === 'full';
    state.title = result.catalog.project.title;
    state.projectId = result.catalog.projectId;
    state.directory = result.directory;
    state.size = result.catalog.logicalBytes;
    return {catalog: result.catalog, language: getLanguage(), theme: getTheme(), budget: governor.sample()};
  }
  ipcMain.handle('section:invoke', async (event, method, args, ticket) => {
    const state = trusted(event, ticket);
    const {worker, child} = state;
    if (method === 'init') {
      try { return await initialize(state); }
      catch (error) {
        if (error.reason === 'memory-pressure') throw new Error(tr(
          'Zu wenig freier Arbeitsspeicher für die Projektdaten. Versuche es später erneut.',
          'Insufficient memory for project data. Try again later.'));
        throw error;
      }
    }
    if (method === 'cancel-start' && state.ticket && !state.ready) {
      worker.cancel('*');
      await releaseMain(state);
      return;
    }
    if (method === 'ready') {
      if (state.title === undefined || state.ready || state.finished) throw invalid();
      state.ready = true;
      if (state.directory) onOpened?.(state.directory,state.projectId);
      return;
    }
    if (method === 'closed') {
      if (!state.ready) throw invalid();
      await worker.call('finish');
      state.finished = true;
      if (state.ticket) {
        // A failed native close must not turn a later Back to library into Quit.
        state.closeParent = state.closeParent && args?.nativeClose === true;
        await releaseMain(state);
      }
      else if (!child.isDestroyed()) child.close();
      return;
    }
    if (method === 'cancel-find') return worker.cancel('find');
    if (state.title === undefined || state.finished || (state.ticket && !state.ready && method !== 'read')) throw invalid();
    if (method === 'export' || method === 'snapshot' || method === 'copy-all') return action(state, method, args.rootHash);
    if (!['read','commit','find','restore','format'].includes(method)) throw invalid();
    if (method === 'find' || method === 'commit') worker.cancel('find');
    let result;
    try { result = await worker.call(method, args); }
    catch (error) {
      if (error.reason === 'memory-pressure') throw Object.assign(new Error('E_SECTION_BUDGET'), {reason:error.reason});
      throw error;
    }
    if (result?.logicalBytes) state.size = result.logicalBytes;
    return result;
  });

  // A full project stays in the primary window. Only one writer and one token
  // are valid at a time, even while the renderer is still preparing its view.
  function releaseMain(state) {
    if (state.releasing) return state.releasing;
    if (state !== active || !state.ticket) throw invalid();
    state.releasing = (async () => {
      try { await state.worker?.close(); }
      catch {
        // Release is terminal. Never attach a writable view to a stopped
        // worker or remove a lock whose identity is uncertain.
        if (!parent.isDestroyed() && dialog) {
          await dialog.showMessageBox(parent, { type:'warning', title:'Draftbound',
            message:tr('Die Schreibsperre konnte nicht freigegeben werden.', 'The writer lock could not be released.'),
            detail:tr('Das Schreibfenster wird geschlossen. Prüfe die Sperre vor dem nächsten Öffnen.',
              'The editor will close. Check the lock before reopening this project.'),
          }).catch(() => {});
        }
      } finally {
        if (active === state) active = undefined;
        if (state.closeParent && !parent.isDestroyed()) setImmediate(() => {
          if (!active && !parent.isDestroyed()) parent.close();
        });
      }
    })();
    return state.releasing;
  }

  const detach = () => {
    const state = active;
    if (!state?.ticket) return;
    state.worker?.cancel('*');
    void releaseMain(state).catch(() => {});
  };
  parent.webContents.on('render-process-gone', detach);
  parent.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) detach();
  });
  parent.webContents.on('before-input-event', (event, input) => {
    if (active?.ticket && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) event.preventDefault();
  });

  async function beginMain(id, verifySelection) {
    const library = getLibrary();
    if (!library || active || typeof id !== 'string' || !id) throw invalid();
    const state = active = { child:parent, ticket:randomUUID(), verifySelection };
    try {
      const source = await library.resolveDirectory(id);
      await checkDirectories?.([source]);
      const current = getCurrentDirectory?.();
      if (current && path.resolve(current).toLowerCase() === path.resolve(source).toLowerCase())
        throw new Error(tr('Schließe zuerst das offene Projekt.', 'Close the open project first.'));
      const root = state.root = await library.ensureRoot();
      if (active !== state || state.releasing || state.closeParent || parent.isDestroyed()) throw invalid();
      const sample = governor.sample();
      if (!sectionCatalogLimit(sample)) throw new Error(tr('Zu wenig freier Arbeitsspeicher.', 'Insufficient free memory.'));
      state.options = {root, owner, source, action:'open', requireFull:true, recoveryRoot:getRecoveryRoot?.(),
        language:getLanguage(), availableBytes:sample.availableBytes};
      state.worker = startWorker(() => {}, governor);
      return state.ticket;
    } catch (error) {
      await releaseMain(state);
      throw error;
    }
  }

  async function open(options, verifySelection) {
    const library = getLibrary();
    if (!library || active || !options) throw invalid();
    const state = active = {verifySelection};
    let unsubscribe;
    try {
      const {action, title} = options;
      const source = await pickSource(library, options);
      if (source === false) return;
      if (action === 'open' || action === 'copy' || action === 'restore') await checkDirectories?.([source]);
      const current = getCurrentDirectory?.();
      if (action === 'open' && current && path.resolve(current).toLowerCase() === path.resolve(source).toLowerCase())
        throw new Error(tr('Schließe zuerst das offene Projekt, um es abschnittsweise zu bearbeiten.', 'Close the open project first to edit it in sections.'));
      const root = state.root = await library.ensureRoot();
      const sample = governor.sample();
      const {availableBytes} = sample;
      if (availableBytes < 16 * MiB || (action === 'open' && !sectionCatalogLimit(sample))) throw new Error(tr('Zu wenig freier Arbeitsspeicher.', 'Insufficient free memory.'));
      state.options = {root, owner, source, action, title, recoveryRoot: getRecoveryRoot?.(), language: getLanguage(), availableBytes};
      state.worker = startWorker((phase, percent) => {
        if (!state.child || state.child.isDestroyed()) return;
        const label = {
          prepare: tr('Manuskript wird vorbereitet …', 'Preparing manuscript…'),
          import: tr('Text wird eingelesen', 'Reading text') + ' · ' + percent + ' %',
          verify: tr('Abschnitte werden geprüft …', 'Checking sections…'),
          protect: tr('Wiederherstellungskopie wird geprüft …', 'Checking recovery copy…'),
        }[phase];
        state.child.webContents.send('section:progress', {label, theme:getTheme(), language:getLanguage()});
      }, governor);
      const child = state.child = new BrowserWindow({
        width: 1280, height: 900, minWidth: 720, minHeight: 480,
        title: 'Draftbound', icon: path.join(sourceRoot, 'desktop/draftbound.ico'), modal: true, parent,
        backgroundColor: getTheme() === 'light' ? '#f4f5f1' : '#171d22',
        webPreferences: {preload: path.join(sourceRoot, 'desktop/section-preload.cjs'),
          contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false},
      });
      child.setMenu(null);
      const closed = new Promise(resolve => child.once('closed', resolve));
      child.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
      child.webContents.on('will-navigate', event => event.preventDefault());
      child.webContents.on('before-input-event', (event, input) => {
        if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) event.preventDefault();
      });
      child.webContents.on('render-process-gone', () => {
        if (!child.isDestroyed()) child.destroy();
        if (!parent.isDestroyed()) void dialog.showMessageBox(parent, {type: 'error',
          message: tr('Das Schreibfenster wurde unerwartet beendet. Öffne das Manuskript erneut und prüfe den letzten gespeicherten Stand.',
            'The editor stopped unexpectedly. Reopen the manuscript and check the last saved revision.')});
      });
      child.on('close', event => {
        if (!state.ready) { state.worker.cancel('*'); return; }
        if (state.finished) return;
        event.preventDefault();
        child.webContents.send('section:close');
      });
      unsubscribe = governor.subscribe(budget => {
        if (state.ready && !child.isDestroyed()) child.webContents.send('section:budget', budget);
      });
      await child.loadURL(address);
      await closed;
    } finally {
      unsubscribe?.();
      if (state.child && !state.child.isDestroyed()) state.child.destroy();
      try { await state.worker?.close(); }
      finally {
        active = undefined;
        if (state.closeParent && (state.finished || !state.ready) && !parent.isDestroyed()) parent.close();
      }
    }
  }
  return {open, beginMain, get busy() { return !!active; }, requestClose() {
    if (!active) return false;
    active.closeParent = true;
    if (active.ticket) {
      if (!active.ready) active.worker?.cancel('*');
      if (!parent.isDestroyed()) parent.webContents.send('section:close', active.ticket);
    } else active.child?.close();
    return true;
  }};
}
