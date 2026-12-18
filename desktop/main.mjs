import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, screen, shell, utilityProcess } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { ProjectLibrary } from '../library.mjs';
import { storageTransition } from '../public/storage-transition.mjs';
import { createPagedWorkspace } from './paged-workspace.mjs';
import { startMemoryGovernor } from './memory-governor.mjs';
import { createProjectMemory, isMemoryRefusal } from './project-memory.mjs';
import { createDailyBackup } from './daily-backup.mjs';
import { createProjectPreview } from './project-preview.mjs';
import { SeriesLibrary } from '../series.mjs';
import { createArchiveIpc } from './archive-ipc.mjs';
import { createConversionIpc } from './conversion-ipc.mjs';
import { readProjectFile } from '../storage/project-file.mjs';
import { backendJobs } from '../backend-jobs.mjs';
import { exportFilenameStem } from '../public/export-filename.mjs';
import { renderBookPDF } from './pdf.mjs';
import { createCorkboardOutput } from './corkboard-output.mjs';
import { getInitialWindowBounds } from './window-bounds.mjs';
import { createLibraryView } from './library-view.mjs';
import { createNoticeReader } from './offline-notices.mjs';
import { assertProgramBoundary } from '../storage/program-boundary.mjs';
import { readRegisteredPath } from './installation-path.mjs';
import { connectUpdates, createUpdateCommit } from './update-bridge.mjs';
import { startupCheckEnabled } from './update-checks.mjs';
import {shortcutById,shortcutDisplay} from '../public/shortcut-registry.mjs';
import {createLanguageHost} from './language-host.mjs';
import releaseVersions from '../release-version.cjs';
import { createDesktopStorageRuntime } from '../storage/runtime.mjs';
import { prepareSession3, recordSessionDecision, SESSION_LEGACY_DIR } from '../storage/session3.mjs';
import { checkRecoveryRoot } from '../storage/recovery-store.mjs';
import { createConfirmTokens, createConfirm, createRecoveryIpc, createBackupIpc } from './storage-ipc.mjs';
import { createRecoveryRestore, detachMissingRecoveredFiles } from './recovery-restore.mjs';
import { readPreferencesFile, writePreferencesAtomic, resolveStorageSettings, consumePendingStorageChoice, writeInstallerDisplayMirror } from './storage-preferences.mjs';
import { createStorageSettingsIpc, persistPreferencesMerged, STORAGE_OWNED_KEYS } from './storage-settings-ipc.mjs';
import { removeOrphanedImportHolders } from '../storage/project-archive.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import os from 'node:os';
import { createHash } from 'node:crypto';
const sourceRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const applicationMetadata = JSON.parse(await fs.readFile(path.join(sourceRoot, 'package.json'), 'utf8'));
const applicationVersion = releaseVersions.releaseVersion(applicationMetadata);
const configDir = path.resolve(process.env.DRAFTBOUND_CONFIG_DIR || process.env.WRITING_DESKTOP_DATA_DIR || path.join(app.getPath('appData'), 'Draftbound'));
const installDirectory = app.isPackaged ? path.dirname(process.execPath) : sourceRoot;
const programRoots = [installDirectory];
if (app.isPackaged && process.platform === 'win32' && process.env.PORTABLE_EXECUTABLE_FILE) {
  const registered = await Promise.all(['HKCU','HKLM'].map(hive => readRegisteredPath(hive)));
  programRoots.push(...registered.filter(Boolean));
}
const checkDirectories = paths => assertProgramBoundary(programRoots, paths);
const profileDirectories = [configDir, ...['WindowProfile','Session3',SESSION_LEGACY_DIR,'Backups']
  .map(name => path.join(configDir, name))];
try {
  await checkDirectories(profileDirectories);
  await fs.mkdir(configDir, { recursive: true });
  await checkDirectories(profileDirectories);
} catch {
  dialog.showErrorBox('Draftbound', 'Profil nicht sicher erreichbar. Laufwerk prüfen, Daten extern sichern und Programm und Profil trennen.\nProfile unavailable or unsafe. Check the drive, back up your data externally and keep the program and profile separate.');
  app.exit(1);
  throw new Error('Unsafe Draftbound profile.');
}
app.setPath('userData', path.join(configDir, 'WindowProfile')); app.setAppUserModelId('local.draftbound.novel');
const preferenceFile = path.join(configDir, 'preferences.json');
let previewUI, preferences = {}, window, backend, library, pdfBusy = false, quitReady = false, actionQueue = Promise.resolve();
let storageSettingsIpc = null; // W7-BackupRecovery (M5): window.writingDesktop.storage, created in start()
// Preserve unreadable preferences in place.
let preferenceReadFailed = false;
try { preferences = await readPreferencesFile(preferenceFile); } catch { preferenceReadFailed = true; }
const en = () => (previewUI?.uiLanguage||preferences.uiLanguage) === 'en';
const desktopTheme = () => (previewUI?.theme || preferences.theme) === 'light' ? 'light' : 'dark';
function isCompleteBackupSuccess(result){
  return !!result&&(result.status==='published'||result.status==='unchanged')&&result.completeness==='complete';
}
function closeBackupNeedsWarning(result){
  return !isCompleteBackupSuccess(result);
}
// W7-BackupRecovery (M3, DATENVERTRAG §5.3, R-91): engine backup next to the legacy JSON backup. A required backup (before
// relocation or restore) counts only as a complete published (or unchanged complete) state; otherwise the action stops.
async function engineBackup(reason, { required = false } = {}) {
  const result = await backend.runBackup(reason).catch(error => ({ status: 'failed', errorCode: error?.code ?? 'E_STORAGE_UNAVAILABLE' }));
  if (required && !isCompleteBackupSuccess(result)) {
    throw Object.assign(new Error(`${result.errorCode ?? 'E_STORAGE_INCOMPLETE'}: ${tr('Die vorgeschriebene Sicherung konnte nicht vollständig erstellt werden; der Vorgang wurde nicht ausgeführt.', 'The required backup could not be completed; nothing was changed.')}`), { code: result.errorCode ?? 'E_STORAGE_INCOMPLETE' });
  }
  return result;
}
const tr = (de, english) => en() ? english : de;
// W7-BackupRecovery (M5, B7, C1 §4): preferences.json is merged and written atomically (tmp, sync, rename). The storage locations
// (storage, projectRoot) are written only through their own patches, so a stale copy in memory never undoes a location change
// that the storage worker switched. Keys removed in memory are removed from the file; unknown keys of the file stay.
async function persistPreferences(value = preferences) { await persistPreferencesMerged(preferenceFile, value); }
async function persistProjectRoot(directory) { const merged = await writePreferencesAtomic(preferenceFile, { projectRoot: directory }); preferences.projectRoot = merged.projectRoot; }
async function reloadStoragePreferences() {
  try { const fresh = await readPreferencesFile(preferenceFile); for (const key of STORAGE_OWNED_KEYS) { if (fresh[key] === undefined) delete preferences[key]; else preferences[key] = fresh[key]; } } catch { /* keep the values in memory */ }
}
// W7-BackupRecovery (M5, DATENVERTRAG §9.1): the folders the storage locations are resolved against.
const localAppDataDir = process.env.LOCALAPPDATA && path.isAbsolute(process.env.LOCALAPPDATA) ? process.env.LOCALAPPDATA : null;
function storageResolveOptions() { return { libraryRoot: defaultRoot, localAppData: localAppDataDir, installDir: installDirectory, programRoots, tmpDir: os.tmpdir(), removableRoots: [] }; }
function workerResolveOptions() { return { programRoots, libraryRoot: defaultRoot, ...(localAppDataDir ? { localAppData: localAppDataDir } : {}), ...(installDirectory ? { installDir: installDirectory } : {}), removableRoots: [] }; }
function currentStorageSettings(prefs = preferences) {
  return resolveStorageSettings(prefs, { configDir, ...storageResolveOptions() });
}
let secondaryBlocked = false;
async function checkStorage(prefs = preferences, { requireSecondary = false } = {}) {
  try {
    if (preferenceReadFailed) throw new Error('Unreadable preferences');
    const settings = currentStorageSettings(prefs);
    await checkDirectories([...profileDirectories, prefs.projectRoot, settings.projects.path,
      settings.backups.path, settings.recovery.path]);
    try {
      await checkDirectories([settings.secondary.path]);
      if (prefs === preferences) secondaryBlocked = false;
    } catch (error) {
      if (requireSecondary) throw error;
      if (prefs === preferences) secondaryBlocked = true;
    }
  } catch {
    throw new Error(tr('Speicherorte oder Einstellungen sind nicht sicher erreichbar. Prüfe die Laufwerke, sichere alle Daten extern und trenne Daten- und Programmordner. Verwende vorher keinen alten Deinstaller.',
      'Storage or settings are unavailable or unsafe. Check your drives, back up all data externally and separate personal data from the program folder before using a legacy uninstaller.'));
  }
}
function serial(fn) { const task = actionQueue.then(fn); actionQueue = task.catch(() => {}); return task; }
const defaultRoot = process.env.DRAFTBOUND_DEFAULT_ROOT || path.join(app.getPath('documents'), 'Draftbound');
if (!app.requestSingleInstanceLock()) app.quit(); else start().catch(e => { dialog.showErrorBox('Draftbound', e.message); app.quit(); });
// W7-BackupRecovery (DATENVERTRAG §1.6): Session/project.json changed after the takeover (0.3.2.4 kept working after a downgrade).
// The user chooses once per hash; nothing is overwritten. Without a project library the question is asked again next start.
async function offerSessionDivergence(divergence, { storage, backupRoot, recoveryRoot, chooseConversion } = {}) {
  if (!divergence) return;
  if (!library) {
    await dialog.showMessageBox({ type: 'info', title: 'Draftbound', noLink: true, message: tr('Ein älterer Sitzungsstand aus einer früheren Draftbound-Version wurde gefunden.', 'An older session from a previous Draftbound version was found.'),
      detail: tr('Richte zuerst einen Projektordner ein; danach kann der Stand als neues Projekt übernommen werden. Es wurde nichts verändert.', 'Set up a project folder first; then the session can be imported as a new project. Nothing was changed.') });
    return;
  }
  const directory = path.join(configDir, SESSION_LEGACY_DIR);
  try {
    const inspection = await storage.jobs.run('conversion.inspect', { enforceFullProject: true,
      maxProjectBytes: storage.projectMemory.limit('open'),
      directory,
      libraryRoot: path.dirname(directory),
      mode: 'import-copy',
      backupRoot,
      recoveryRoot: recoveryRoot ?? undefined,
      owner: storage.owner,
    }, { lane: 'bulk' });
    if (inspection.projectSha256 && inspection.projectSha256 !== divergence.currentSha256) {
      throw Object.assign(new Error('The previous session changed after startup inspection.'), { code: 'E_STORAGE_CONFLICT' });
    }
    const requiresCopy = inspection.kind === 'legacy' || inspection.kind === 'mixed';
    if (requiresCopy && !recoveryRoot) {
      await dialog.showMessageBox({ type: 'warning', title: 'Draftbound', noLink: true,
        message: tr('Die Wiederherstellungsdaten sind nicht verfügbar. Der ältere Sitzungsstand bleibt unverändert.', 'Recovery data is unavailable. The older session remains unchanged.'),
        detail: 'E_STORAGE_UNAVAILABLE', buttons: [tr('Weiter', 'Continue')] });
      return;
    }
    if (inspection.kind === 'future' || (inspection.kind !== 'ready' && !requiresCopy)) {
      await dialog.showMessageBox({ type: 'warning', title: 'Draftbound', noLink: true,
        message: inspection.kind === 'future'
          ? tr('Der ältere Sitzungsstand benötigt eine neuere Draftbound-Version.', 'The older session needs a newer version of Draftbound.')
          : tr('Der ältere Sitzungsstand konnte nicht sicher geprüft werden.', 'The older session could not be verified safely.'),
        detail: inspection.reason || inspection.code || '', buttons: [tr('Weiter', 'Continue')] });
      return;
    }
    const confirmed = requiresCopy
      ? await chooseConversion(inspection, { mixed: inspection.kind === 'mixed', divergence: true })
      : (await dialog.showMessageBox({ type: 'question', title: 'Draftbound', noLink: true, defaultId: 0, cancelId: 1,
        message: tr('Der ältere Sitzungsstand wurde nach dem Wechsel auf diese Version weiter bearbeitet.', 'The older session was edited after switching to this version.'),
        detail: tr('Beide Stände bleiben unverändert erhalten.', 'Both states are kept unchanged.'),
        buttons: [tr('Älteren Sitzungsstand als neues Projekt übernehmen', 'Import the older session as a new project'), tr('Nicht übernehmen', 'Do not import')] })).response === 0;
    if (!confirmed) {
      await recordSessionDecision({ configDir, currentSha256: divergence.currentSha256, decision: 'declined' });
      return;
    }
    if (requiresCopy) {
      await storage.jobs.run('conversion.run', { enforceFullProject: true, maxProjectBytes: storage.projectMemory.limit('open'),
        directory,
        libraryRoot: path.dirname(directory),
        destinationLibraryRoot: library.root,
        backupRoot,
        recoveryRoot,
        owner: storage.owner,
        mode: 'import-copy',
        plan: inspection,
      }, { lane: 'bulk' });
    } else {
      await library.importExisting(directory, { expectedReadyRevision: inspection.projectSha256 ?? true });
    }
    await recordSessionDecision({ configDir, currentSha256: divergence.currentSha256, decision: 'imported' });
  } catch (error) {
    dialog.showErrorBox('Draftbound', error.message);
  }
}
async function start() {
  await app.whenReady();
  await checkStorage();
  let preferred=Number.isInteger(preferences.port)&&preferences.port>=1024&&preferences.port<=65535?preferences.port:0;
  if(preferred){const available=await new Promise(resolve=>{const probe=net.createServer();probe.once('error',()=>resolve(false));probe.listen(preferred,'127.0.0.1',()=>probe.close(()=>resolve(true)));});if(!available)preferred=0;}
  // W7-BackupRecovery (M2 P-1, P-3): one storage runtime (host id, owner, asynchronous liveness checker) before the server;
  // the session project lives in Session3/, Session/ of 0.3.2.4 is only read (DATENVERTRAG §1.6).
  const storage = await createDesktopStorageRuntime(configDir);
  const memoryGovernor = startMemoryGovernor({ app, jobs: backendJobs, storageJobs: storage.jobs });
  const projectMemory = createProjectMemory(memoryGovernor, tr);
  storage.projectMemory = projectMemory;
  storage.jobs.setProjectLimit(() => projectMemory.limit('backup'));
  // W7-BackupRecovery (M5, DATENVERTRAG §9.2/§10, C1 §3): the installer's storage choice is consumed exactly once, then an open
  // location change continues; only afterwards the library is opened, the server starts and a project opens.
  const storageJournal = path.join(configDir, 'storage-migration.json');
  const storageWorkerFields = settings => ({ journalFile: storageJournal, owner: storage.owner, resolve: workerResolveOptions(), primaryRoot: settings.backups.path,
    secondaryRoot: settings.secondary.enabled ? settings.secondary.path : null, installDir: installDirectory, removableRoots: [] });
  const storageNotices = [];
  try {
    const before = currentStorageSettings();
    const consumed = await consumePendingStorageChoice({ configDir, preferences, resolveOptions: storageResolveOptions(),
      planStep: ({ area, from, to }) => storage.jobs.run('migration.plan', { area, from, to, ...storageWorkerFields(before) }, { lane: 'bulk' }) });
    if (consumed.notice && consumed.notice.code !== 'already-applied') storageNotices.push({ kind: 'installer', ...consumed.notice });
  } catch (error) { storageNotices.push({ kind: 'installer', code: 'invalid' }); console.error('STORAGE_CHOICE_FAILED', error?.code ?? ''); }
  if (await fs.access(storageJournal).then(() => true, () => false)) {
    try {
      await reloadStoragePreferences();
      const resumed = await storage.jobs.run('migration.resume', { preferencesFile: preferenceFile, ...storageWorkerFields(currentStorageSettings()) }, { lane: 'bulk' });
      if (resumed && resumed.state !== 'completed') storageNotices.push({ kind: 'migration', code: resumed.state });
    } catch (error) { storageNotices.push({ kind: 'migration', code: 'failed' }); console.error('STORAGE_MIGRATION_RESUME_FAILED', error?.code ?? ''); }
  }
  await reloadStoragePreferences();
  await checkStorage();
  if (preferences.projectRoot) library = new ProjectLibrary(preferences.projectRoot, { enforceFullProject: true, projectMemory });
  writeInstallerDisplayMirror(configDir, currentStorageSettings()).catch(() => {}); // DATENVERTRAG §9.3: display mirror for the next installer run
  let storageSettings = currentStorageSettings();
  const sessionBackupRoot = path.join(configDir, 'Backups');
  const conversionBackupRoot = () => library?.root ? storageSettings.backups.path : sessionBackupRoot;
  let startupRecoveryRoot = null;
  let startupRecoveryError = null;
  try {
    startupRecoveryRoot = (await checkRecoveryRoot(storageSettings.recovery.path, { tmpDir: os.tmpdir(), installDir: installDirectory, create: true })).root;
  } catch (error) { startupRecoveryError = error; }
  const inspectStartupProject = async (directory, mode) => storage.jobs.run('conversion.inspect', { enforceFullProject: true,
    maxProjectBytes: projectMemory.limit('open'),
    directory,
    libraryRoot: library?.root ?? path.dirname(directory),
    mode,
    backupRoot: conversionBackupRoot(),
    recoveryRoot: startupRecoveryRoot ?? undefined,
    owner: storage.owner,
  }, { lane: 'bulk' });
  const showStartupConversionChoice = async (inspection, { mixed = false, divergence = false } = {}) => {
    const format = storageTransition(inspection, en() ? 'en' : 'de');
    const message = divergence && mixed
      ? tr('Der ältere Sitzungsstand enthält gemischte Projektdaten.', 'The older session contains mixed project data.')
      : divergence
        ? tr('Der ältere Sitzungsstand muss vor der Übernahme konvertiert werden.', 'The older session must be converted before it can be imported.')
        : mixed
      ? tr('In diesem Sitzungsprojekt wurden Daten aus einem neueren Projektformat gefunden.', 'This session project contains data from a newer project format.')
      : tr('Der ältere Sitzungsstand muss vor der Bearbeitung konvertiert werden.', 'The older session project must be converted before it can be edited.');
    const detail = mixed
      ? tr(`Format ${format}. Draftbound erstellt eine geschützte neue Projektkopie. Der ältere Sitzungsstand bleibt unverändert.`, `Format ${format}. Draftbound creates a protected new project copy. The older session remains unchanged.`)
      : divergence
        ? tr(`Projektformat ${format}. Draftbound erstellt und prüft vor der Übernahme die vollständige Sicherung „pre-conversion“. Der Sitzungsstand bleibt unverändert.`, `Project format ${format}. Draftbound creates and verifies the complete “pre-conversion” backup before import. The session remains unchanged.`)
      : tr(`Projektformat ${format}. Draftbound erstellt und prüft zuerst die vollständige Projektsicherung „pre-conversion“ unter ${conversionBackupRoot()}.`, `Project format ${format}. Draftbound will first create and verify a full project backup named “pre-conversion” under ${conversionBackupRoot()}.`);
    const { response } = await dialog.showMessageBox({
      type: 'question', title: tr('Alte Projektversion erkannt', 'Older project format detected'), noLink: true,
      defaultId: 1, cancelId: 1,
      message,
      detail,
      buttons: [mixed
        ? tr(divergence ? 'Geschützte Kopie übernehmen' : 'Geschützte Kopie erstellen', divergence ? 'Import protected copy' : 'Create protected copy')
        : tr(divergence ? 'Sichern, konvertieren und übernehmen' : 'Sichern und konvertieren', divergence ? 'Back up, convert and import' : 'Back up and convert'), tr('Abbrechen', 'Cancel')],
    });
    return response === 0;
  };
  const admitStartupProject = async ({ directory, sourceHash, existing = false } = {}) => {
    const inspection = await inspectStartupProject(directory, existing ? 'in-place' : 'checkpoint');
    if (isMemoryRefusal(inspection)) {
      await dialog.showMessageBox({ type: 'warning', title: 'Draftbound', message: projectMemory.refusal().message,
        detail: tr('Der bisherige Sitzungsstand bleibt erhalten.', 'The existing session is preserved.') });
      return false;
    }
    if (inspection.projectSha256 && sourceHash && inspection.projectSha256 !== sourceHash) {
      throw Object.assign(new Error('The session changed during inspection.'), { code: 'E_STORAGE_CONFLICT' });
    }
    if (inspection.kind === 'ready') return true;
    if ((inspection.kind === 'legacy' || inspection.kind === 'mixed') && !startupRecoveryRoot) {
      await dialog.showMessageBox({ type: 'warning', title: 'Draftbound', noLink: true,
        message: tr('Die Wiederherstellung konnte nicht geprüft werden. Der Sitzungsstand bleibt unverändert.', 'Recovery data could not be checked. The session remains unchanged.'),
        detail: startupRecoveryError?.code ?? 'E_STORAGE_UNAVAILABLE', buttons: [tr('Weiter', 'Continue')] });
      return false;
    }
    if (inspection.kind === 'legacy') {
      if (!(await showStartupConversionChoice(inspection))) return false;
      if (existing) {
        const result = await storage.jobs.run('conversion.run', { enforceFullProject: true, maxProjectBytes: storage.projectMemory.limit('open'),
          directory,
          libraryRoot: library?.root ?? path.dirname(directory),
          backupRoot: conversionBackupRoot(),
          recoveryRoot: startupRecoveryRoot ?? undefined,
          owner: storage.owner,
          plan: inspection,
        }, { lane: 'bulk' });
        await dialog.showMessageBox({ type: 'info', title: 'Draftbound', noLink: true,
          message: tr('Sitzungsprojekt konvertiert.', 'Session project converted.'),
          detail: tr(`Die geprüfte Sicherung „pre-conversion“ wurde erstellt.`, `The verified “pre-conversion” backup was created.`),
          buttons: [tr('Weiter', 'Continue')] });
        return result.directory === directory;
      }
      const checkpoint = await storage.jobs.run('conversion.checkpoint', { enforceFullProject: true,
        directory,
        mode: 'checkpoint',
        libraryRoot: library?.root ?? path.dirname(directory),
        backupRoot: conversionBackupRoot(),
        recoveryRoot: startupRecoveryRoot ?? undefined,
        owner: storage.owner,
        plan: inspection,
      }, { lane: 'bulk' });
      return { backupRoot: conversionBackupRoot(), id: checkpoint.id };
    }
    if (inspection.kind === 'mixed' && library?.root) {
      if (!(await showStartupConversionChoice(inspection, { mixed: true }))) return false;
      await storage.jobs.run('conversion.run', { enforceFullProject: true, maxProjectBytes: storage.projectMemory.limit('open'),
        directory,
        libraryRoot: library.root,
        destinationLibraryRoot: library.root,
        backupRoot: conversionBackupRoot(),
        recoveryRoot: startupRecoveryRoot ?? undefined,
        owner: storage.owner,
        mode: 'import-copy',
        plan: inspection,
      }, { lane: 'bulk' });
      await dialog.showMessageBox({ type: 'info', title: 'Draftbound', noLink: true,
        message: tr('Geschützte Projektkopie erstellt.', 'Protected project copy created.'),
        detail: tr('Das Original wurde nicht verändert. Die Kopie steht in deiner Projektbibliothek bereit.', 'The original was not changed. The copy is available in your project library.'),
        buttons: [tr('Weiter', 'Continue')] });
      return false;
    }
    const compatible = inspection.kind === 'future'
      ? tr('Für dieses Projektformat benötigst du eine neuere Draftbound-Version.', 'You need a newer version of Draftbound for this project format.')
      : tr('Der Sitzungsstand konnte nicht sicher geprüft werden. Das Original bleibt erhalten.', 'The session could not be inspected safely. The original remains available.');
    await dialog.showMessageBox({ type: 'warning', title: 'Draftbound', noLink: true, message: compatible,
      detail: inspection.reason || inspection.code || '', buttons: [tr('Weiter', 'Continue')] });
    return false;
  };
  const session = await prepareSession3({
    enforceFullProject: true,
    configDir,
    libraryRoot: library?.root ?? configDir,
    recoveryRoot: startupRecoveryRoot ?? undefined,
    owner: storage.owner,
    beforeLegacyCopy: ({ directory, sourceHash }) => admitStartupProject({ directory, sourceHash }),
    beforeExisting: async ({ directory, sourceHash }) => admitStartupProject({ directory, sourceHash, existing: true }),
    externalize: async directory => {
    const result = await storage.jobs.run('project.externalize', { projectDirectory: directory, owner: storage.owner, maxProjectBytes: projectMemory.limit('open') }, { lane: 'bulk' });
    return { status: result.status, sourceVersion: result.sourceVersion, envelope: JSON.parse(Buffer.from(result.bytes).toString('utf8')) };
    },
  });
  if (library?.root) process.env.DRAFTBOUND_PROJECT_ROOT = library.root;
  process.env.WRITING_DATA_DIR = session.directory; process.env.WRITING_PORT = String(preferred); process.env.WRITING_REQUIRE_SESSION='1';
  const desktopServer = await import('../server.mjs');
  backend = await desktopServer.serverReady;
  // Startup owns the session workspace. A previous process's book is not
  // open here. Never back up the workspace under that book's daily marker.
  if (preferences.activeDirectory !== backend.dataDir) delete preferences.activeDirectory;
  desktopServer.setDesktopEntryPresentation(() => ({ theme: desktopTheme(), language: en() ? 'en' : 'de-AT' }));
  backend.setSeriesRoot(library?.root);preferences.port=Number(new URL(backend.url).port);await persistPreferences();
  await offerSessionDivergence(session.divergence, {
    storage,
    backupRoot: conversionBackupRoot(),
    recoveryRoot: startupRecoveryRoot,
    chooseConversion: showStartupConversionChoice,
  });
  // W7-BackupRecovery (M3 P-9, DATENVERTRAG §5.1, §8, E16): backup locations per open project and the profile area.
  // W7-BackupRecovery (M5): locations from the storage settings (DATENVERTRAG §9.1); the default stays <Bibliothek>\.draftbound-backups.
  const libraryBackupRoot = () => library?.root ? storageSettings.backups.path : null;
  const secondaryBackupRoot = () => !secondaryBlocked && storageSettings.secondary.enabled ? storageSettings.secondary.path : null;
  const insideLibrary = dir => { const root = library?.root; if (!root) return false; const rel = path.relative(path.resolve(root).toLowerCase(), path.resolve(dir).toLowerCase()); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };
  const configureBackupLocations = () => backend.setBackupLocations({
    resolvePrimary: dir => insideLibrary(dir) ? libraryBackupRoot() : sessionBackupRoot,
    secondaryRoot: secondaryBackupRoot(),
    statusFile: path.join(configDir, 'storage-status.json'),
    app: { version: applicationMetadata.version, buildRevision: Number(applicationMetadata.draftboundBuildRevision) || 0 },
    profile: async () => {
      const bytes = Buffer.from(JSON.stringify({ format: 'draftbound-profile', formatVersion: 1, personalDictionary: Array.isArray(preferences.personalDictionary) ? preferences.personalDictionary.filter(w => typeof w === 'string').slice(0, 20000) : [], uiLanguage: en() ? 'en' : 'de', theme: preferences.theme === 'light' ? 'light' : 'dark' }), 'utf8');
      return { included: true, bytes, profileHash: createHash('sha256').update(bytes).digest('hex') };
    },
  });
  configureBackupLocations();
  // Start-up maintenance (DATENVERTRAG §5.4, §3.3; P-5): resume interrupted publications and restores, remove orphaned temporaries.
  (async () => {
    for (const root of [libraryBackupRoot(), sessionBackupRoot, secondaryBackupRoot()].filter(Boolean)) {
      try { await fs.access(root); } catch { continue; }
      await storage.jobs.run('backup.cleanup', { primaryRoot: root, statusFile: path.join(configDir, 'storage-status.json'), owner: storage.owner, root }, { lane: 'bulk' }).catch(error => console.error('BACKUP_CLEANUP_FAILED', error?.code ?? ''));
    }
    if (library?.root) await storage.jobs.run('restore.resume', { enforceFullProject: true, stagingParent: library.root, libraryRoot: library.root, owner: storage.owner }, { lane: 'bulk' }).catch(error => console.error('RESTORE_RESUME_FAILED', error?.code ?? ''));
    if (library?.root) await removeOrphanedImportHolders(library.root).catch(() => []); // P-15 d
  })();
  // W7-BackupRecovery (M2 P-9, R-10, DATENVERTRAG §6.2): recovery folder %LOCALAPPDATA%\Draftbound\Recovery (fallback <configDir>\Recovery),
  // checked here before the path reaches the server or the worker: never the system temp folder, never the installation folder.
  const applyRecoveryRoot = async () => {
    try {
      const checked = await checkRecoveryRoot(storageSettings.recovery.path, { tmpDir: os.tmpdir(), installDir: installDirectory, create: true });
      backend.setRecoveryRoot(checked.root);
    } catch (error) {
      backend.setRecoveryRoot(null);
      console.error('RECOVERY_ROOT_UNAVAILABLE', error?.code ?? '');
    }
  };
  await applyRecoveryRoot();
  const initialBounds = getInitialWindowBounds(screen.getPrimaryDisplay().workArea);
  const titleBarPalette = () => desktopTheme() === 'light'
    ? { color: '#ffffff', symbolColor: '#273c30' }
    : { color: '#1a2329', symbolColor: '#d9e0e1' };
  const windowOptions = { ...initialBounds, title: 'Draftbound', backgroundColor: desktopTheme() === 'light' ? '#f4f5f1' : '#171d22', icon: path.join(sourceRoot, 'desktop/draftbound.ico'), show: false,
    webPreferences: { preload: path.join(sourceRoot, 'desktop/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } };
  let hasTitleBarOverlay = process.platform === 'win32', rendererTitleBarReady = false;
  try {
    window = new BrowserWindow(hasTitleBarOverlay ? { ...windowOptions, titleBarStyle: 'hidden',
      titleBarOverlay: { ...titleBarPalette(), height: 32 } } : windowOptions);
  } catch (error) {
    if (!hasTitleBarOverlay) throw error;
    hasTitleBarOverlay = false;
    window = new BrowserWindow(windowOptions);
  }
  function updateWindowChromeTheme() {
    nativeTheme.themeSource = desktopTheme();
    if (hasTitleBarOverlay) window.setTitleBarOverlay(titleBarPalette());
  }
  updateWindowChromeTheme();
  window.webContents.on('render-process-gone', () => {
    rendererTitleBarReady = false;
    if (hasTitleBarOverlay && !window.isDestroyed()) window.setMenuBarVisibility(true);
  });
  window.webContents.on('console-message',details=>{if(details.level==='error')console.error('Draftbound UI:',details.message);});
  app.on('second-instance', () => { if (window.isMinimized()) window.restore(); window.show(); window.focus(); });
  window.webContents.on('will-navigate', (event, url) => { try { if (new URL(url).origin !== backend.url) event.preventDefault(); } catch { event.preventDefault(); } });
  window.webContents.setWindowOpenHandler(({ url }) => { try { if (new URL(url).protocol === 'https:') shell.openExternal(url); } catch {} return { action: 'deny' }; });
  window.webContents.session.setPermissionRequestHandler((_c, _p, cb) => cb(false)); window.webContents.session.setPermissionCheckHandler(() => false);
  window.on('app-command',(_event,command)=>{if(command==='browser-backward'||command==='browser-forward')window.webContents.send('writing:action',command==='browser-backward'?'back':'forward');});
  window.webContents.session.on('will-download', (_e, item) => item.setSaveDialogOptions({ title: tr('Datei speichern', 'Save file'), defaultPath: path.join(app.getPath('documents'), item.getFilename()), properties: ['showOverwriteConfirmation', 'createDirectory'] }));
  // W7-BackupRecovery (M7, E1 „Schließen“, E11/PLAN D21): before the window closes, the open project gets its engine backup. Any
  // incomplete, disabled or failed result requires an explicit choice; the legacy JSON backup of backend.close() stays unchanged.
  function rememberBook(directory, projectId) {
    if (!library || !directory || !projectId || !sameDirectory(path.dirname(directory),library.root)) return;
    preferences.lastOpenedBook = {schema:1,root:library.root,id:path.basename(directory),projectId};
  }
  const pagedWorkspace = createPagedWorkspace({ checkDirectories,
    onOpened(directory,projectId) {
      rememberBook(directory,projectId);
      void persistPreferences().catch(()=>{});
    }, BrowserWindow, clipboard, dialog, ipcMain, sourceRoot,
    parent: window, getLibrary: () => library, getRecoveryRoot: () => backend.recoveryRoot, getCurrentDirectory: () => backend.dataDir, owner: storage.owner, url: backend.url, governor: memoryGovernor,
    getLanguage: () => en() ? 'en' : 'de', getTheme: desktopTheme });
  let closing = false, closeBackupDone = false, closeBackupRunning = false;
  let pendingWorkspaceActions = 0;
  const updateBusy = () => closing || closeBackupDone || closeBackupRunning || quitReady ||
    pagedWorkspace.busy || pdfBusy || storageSettingsIpc?.running || pendingWorkspaceActions > 0 ||
    conversionIpc.running || recoveryRestore.restoring || backupIpc.restoring;
  const updateCommit = createUpdateCommit({
    window, serial, busy: updateBusy,
    checkStorage: async () => checkStorage(await readPreferencesFile(preferenceFile), { requireSecondary: true }),
    backup: reason => backend.backupNow(reason),
    engineBackup,
    close() {
      closeBackupDone = true;
      window.close();
    },
  });
  const startupEnabled = () => startupCheckEnabled(preferences, preferenceReadFailed);
  const { invalidate: cancelUpdates, source: updateSource, stopStartup } = await connectUpdates({
    app, window, shell, handleConcurrent, sourceRoot, version: applicationVersion,
    startupEnabled,
    localAppDataDir, configDir, commit: updateCommit.commit, busy: updateBusy,
    projectIdentity: () => JSON.stringify([backend.dataDir, backend.projectId, backend.recoverySessionKey]),
    checkCache: async cache => {
      const settings = currentStorageSettings();
      await checkDirectories([cache]);
      await assertProgramBoundary(cache, [settings.projects.path, settings.backups.path,
        settings.recovery.path, settings.secondary.path, backend.dataDir]);
    },
  });
  window.on('close', event => {
    if (updateCommit.preparing) { event.preventDefault(); return; }
    cancelUpdates();
    if (closeBackupDone || quitReady) return;
    if (pagedWorkspace.requestClose()) { event.preventDefault(); return; }
    event.preventDefault();
    if (closeBackupRunning) return;
    closeBackupRunning = true;
    (async () => {
      const result = await backend.backupOnClose().catch(error => ({ status: 'failed', errorCode: error?.code ?? 'E_STORAGE_UNAVAILABLE' }));
      if (closeBackupNeedsWarning(result) && !window.isDestroyed()) {
        const { response } = await dialog.showMessageBox(window, { type: 'warning', title: 'Draftbound', noLink: true, defaultId: 1, cancelId: 1,
          message: tr('Die Schlusssicherung ist unvollständig oder nicht verfügbar.', 'The closing backup is incomplete or unavailable.'),
          detail: `${result.errorCode ?? result.reason ?? result.status ?? 'E_STORAGE_UNAVAILABLE'}\n\n${tr('Die letzte gespeicherte Projektfassung bleibt erhalten. Neuere Änderungen sind nur dann in der Wiederherstellung vorhanden, wenn das Wiederherstellungsjournal sie zuvor bestätigt hat. Du kannst trotzdem beenden oder abbrechen und es später erneut versuchen.', 'The last saved project revision remains available. Newer changes are in recovery only if the recovery journal confirmed them first. You can quit anyway or cancel and try again later.')}`,
          buttons: [tr('Trotzdem beenden', 'Quit anyway'), tr('Abbrechen', 'Cancel')] });
        if (response !== 0) { closeBackupRunning = false; return; }
      }
      closeBackupDone = true;
      closeBackupRunning = false;
      if (!window.isDestroyed()) window.close();
    })();
  });
  window.webContents.on('will-prevent-unload', event => {
    if (updateCommit.restoreAfterVeto()) {
      closeBackupDone = false;
      void dialog.showMessageBox(window, { type: 'warning', title: 'Draftbound',
        message: tr('Das Setup ist bereits geöffnet. Speichere deine Änderungen und schließe Draftbound, bevor du fortfährst.',
          'Setup is already open. Save your changes and close Draftbound before continuing.') });
      return;
    }
    const result = dialog.showMessageBoxSync(window, { type: 'question', title: tr('Ungespeicherte Änderungen', 'Unsaved changes'), message: tr('Es gibt noch ungespeicherte Änderungen.', 'Some changes have not been saved.'), buttons: [tr('Weiter schreiben', 'Keep writing'), tr('Trotzdem schließen', 'Close anyway')], defaultId: 0, cancelId: 0 }); if (result === 1) event.preventDefault();
    else closeBackupDone = false;
  });
  function trusted(event) { if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || new URL(event.senderFrame.url).origin !== backend.url) throw new Error('Invalid request'); }
  function handle(name, fn) {
    ipcMain.handle('writing:' + name, (event, ...args) => {
      trusted(event);
      if (updateCommit.locked) throw new Error('Update in progress.');
      return serial(() => fn(...args));
    });
  }
  function handleConcurrent(name, fn) {
    const changesWorkspace = /^(?:open-window-menu|corkboard-output|recovery-restore|backup-restore|backup-run-now|conversion-start-|conversion-import-|conversion-restore-)/.test(name);
    ipcMain.handle('writing:' + name, async (event, ...args) => {
      trusted(event);
      if (!changesWorkspace) return fn(...args);
      if (updateCommit.locked) throw new Error('Update in progress.');
      pendingWorkspaceActions++;
      try { return await fn(...args); }
      finally { pendingWorkspaceActions--; }
    });
  }
  const libraryBudget = sample => ({...sample,catalogHeadroom:projectMemory.catalogHeadroom(sample)});
  handleConcurrent('memory-current', () => libraryBudget(memoryGovernor.sample()));
  const stopMemoryUpdates = memoryGovernor.subscribe(sample => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('writing:memory-budget', libraryBudget(sample));
  });
  window.once('closed', stopMemoryUpdates);
  handleConcurrent('activate-window-chrome', () => {
    if (!hasTitleBarOverlay) return false;
    rendererTitleBarReady = true;
    window.setMenuBarVisibility(false);
    return true;
  });
  handleConcurrent('open-window-menu', (id, x, y) => {
    if (!rendererTitleBarReady || !['file', 'edit', 'view', 'help'].includes(id)) return false;
    const zoom = window.webContents.getZoomFactor();
    const [width, height] = window.getContentSize();
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x * zoom >= width || y * zoom >= height) return false;
    const submenu = Menu.getApplicationMenu()?.getMenuItemById('window-' + id)?.submenu;
    if (!submenu) return false;
    return new Promise((resolve) => submenu.popup({ window, x: Math.round(x * zoom), y: Math.round(y * zoom),
      callback: () => resolve(true) }));
  });
  let corkboardFullscreen = false;
  let corkboardOwnsFullscreen = false;
  window.on('leave-full-screen', () => {
    if (!corkboardFullscreen) return;
    corkboardFullscreen = false;
    corkboardOwnsFullscreen = false;
    window.webContents.send('writing:corkboard-fullscreen-state', false);
  });
  handle('corkboard-fullscreen', async active => {
    if (typeof active !== 'boolean') throw new Error('Invalid Corkboard view.');
    if (active === corkboardFullscreen) return true;
    corkboardFullscreen = active;
    if (active) {
      corkboardOwnsFullscreen = !window.isFullScreen();
      if (corkboardOwnsFullscreen) window.setFullScreen(true);
    } else {
      if (corkboardOwnsFullscreen && window.isFullScreen()) window.setFullScreen(false);
      corkboardOwnsFullscreen = false;
    }
    return true;
  });
  handleConcurrent('corkboard-output', createCorkboardOutput({ BrowserWindow, dialog, window, backendUrl: backend.url,
    documents: app.getPath('documents'), getProtectedRoots: () => [configDir, preferences.activeDirectory], tr }));
  const languageHost=createLanguageHost({utilityProcess,sourceRoot,ipcMain,trusted,
    getPreferences:()=>preferences,setPreferences:values=>serial(async()=>{const previous=preferences;preferences={...preferences,...values};try{await persistPreferences();}catch(error){preferences=previous;throw error;}}),
    sendProgress:status=>{if(!window.isDestroyed())window.webContents.send('writing:language-progress',status);}});
  const unsubscribeJobProgress = backendJobs.subscribe(status => {
    if (window && !window.isDestroyed()) window.webContents.send('writing:job-progress', status);
  });
  window.once('closed', unsubscribeJobProgress);
  const libraryView = createLibraryView(()=>library);
  const preferenceInfo = () => {
    const savedPreferences = { ...preferences };
    for (const key of ['updateCheckMode', 'updateCheckChoiceFingerprint', 'updateSnoozedVersion', 'updateSnoozedUntil',
      'updateConfigured', 'updateAutoInstall', 'updatePrivate', 'releasesURL']) delete savedPreferences[key];
    return { ...savedPreferences, theme: preferences.theme === 'light' ? 'light' : 'dark', uiLanguage: en() ? 'en' : 'de',
      checkForUpdatesOnStartup: startupEnabled(), updateSource,
      appVersion: applicationVersion, configured: !!library, root: library?.root || preferences.projectRoot || '', defaultRoot };
  };
  const info = async () => ({ ...preferenceInfo(), ...await libraryView.list() });
  handle('preferences', preferenceInfo);
  handle('set-startup-update-check', async enabled => {
    if (typeof enabled !== 'boolean' || preferenceReadFailed) throw new Error('Invalid update preference');
    if (!enabled) stopStartup();
    const previous = preferences;
    preferences = { ...preferences, checkForUpdatesOnStartup: enabled };
    try { await persistPreferences(); }
    catch (error) { preferences = previous; throw error; }
    return enabled;
  });
  handle('retry-library', libraryView.retry);
  handle('current-book', libraryView.current);
  function selectionGuard(id,selection) {
    if (selection === undefined) return;
    return async projectId => {
      if ((projectId && selection?.projectId && projectId !== selection.projectId) ||
          !await libraryView.current(selection?.listing,id,selection?.projectId)) {
        throw Object.assign(new Error(tr('Die Bibliothek hat sich geändert. Bitte erneut auswählen.',
          'Library changed. Select the book again.')),{code:'E_SEARCH_REVISION'});
      }
    };
  }
  handleConcurrent('book-chapter',libraryView.chapter);
  handle('shortcuts-tip-seen',()=>preferences.shortcutsTipSeen===true);
  handle('acknowledge-shortcuts',async()=>{const previous=preferences;preferences={...preferences,shortcutsTipSeen:true};try{await persistPreferences();}catch(error){preferences=previous;throw error;}return true;});
  handle('preview-ui',async values=>{if(values!==null&&(!values||!['de','en'].includes(values.uiLanguage)||!['dark','light'].includes(values.theme)))throw Error('Invalid preview');previewUI=values;menus();});
  handle('set-ui',async values=>{if(!values||!['de','en'].includes(values.uiLanguage)||!['dark','light'].includes(values.theme))throw Error('Invalid settings');const previous=preferences;preferences={...preferences,uiLanguage:values.uiLanguage,theme:values.theme};try{await persistPreferences();}catch(e){preferences=previous;throw e;}previewUI=undefined;menus();});
  handle('set-theme', async theme => { if (!['light','dark'].includes(theme)) throw new Error('Invalid theme');const previous=preferences;preferences={...preferences,theme};try{await persistPreferences();}catch(e){preferences=previous;throw e;}updateWindowChromeTheme(); });
  handle('set-language', async language => { if (!['de','en'].includes(language)) throw new Error('Invalid language');const previous=preferences;preferences={...preferences,uiLanguage:language};try{await persistPreferences();}catch(e){preferences=previous;throw e;}previewUI=undefined;menus(); });
  handle('choose-folder', async () => { const chosen = await dialog.showOpenDialog(window, { title: tr('Projektordner wählen', 'Choose project folder'), defaultPath: preferences.projectRoot || defaultRoot, properties: ['openDirectory','promptToCreate'] }); return chosen.canceled ? null : chosen.filePaths[0]; });
  handle('configure-root', async options => {
    if (!options || typeof options.directory !== 'string' || !path.isAbsolute(options.directory) || typeof options.moveProjects !== 'boolean') throw new Error('Invalid project folder');
    // W7-BackupRecovery (M5, R-53): this handler only sets up the first project folder. Changing an existing folder runs through
    // „Speicher & Sicherungen“ (plan, preview, confirmation, verified copy, resumable journal).
    if (library && !sameDirectory(library.root, options.directory)) throw new Error(tr('Den Projektordner änderst du unter „Speicher & Sicherungen“; dort wird der Umzug geplant, geprüft und fortsetzbar ausgeführt.', 'Change the project folder in "Storage & backups"; the move is planned, verified and resumable there.'));
    await checkStorage({ ...preferences, projectRoot: options.directory });
    const candidate = new ProjectLibrary(options.directory, { enforceFullProject: true, projectMemory });
    await persistProjectRoot(options.directory);
    library = candidate;
    backend.setSeriesRoot(library.root);
    storageSettings = currentStorageSettings(); configureBackupLocations(); writeInstallerDisplayMirror(configDir, storageSettings).catch(() => {}); return info();
  });
  function assertLibraryAvailable() {
    if (storageSettingsIpc?.running?.area === 'projects') throw Object.assign(new Error(tr('Der Projektordner wird gerade umgezogen. Bitte warte, bis der Umzug abgeschlossen ist.', 'The project folder is being moved. Please wait until the move has finished.')), { code: 'E_STORAGE_BUSY' });
  }
  const scheduleDaily = createDailyBackup({
    getPreferences:() => preferences, persist:persistPreferences, serial,
    complete:isCompleteBackupSuccess,
    captureCopy:opening => (opening && backend.queueOpeningBackup?.()) || backend.backupNow('daily'),
    captureEngine:() => engineBackup('daily'),
    warn:() => {
      if (!window.isDestroyed()) void dialog.showMessageBox(window, {
        type:'warning', title:'Draftbound',
        message:tr('Die tägliche Sicherung oder die App-Einstellungen konnten nicht gespeichert werden. Draftbound versucht es erneut.',
          'The daily backup or app preferences could not be saved. Draftbound will retry.'),
      }).catch(() => {});
    },
  });
  async function openProject(directory, {readVerifiedEntry, expectedRevision, verifySelection} = {}) {
    assertLibraryAvailable();
    if (preferences.activeDirectory) { await backend.backupNow('project-switch'); engineBackup('project-switch'); }
    const entry = await (readVerifiedEntry ? readVerifiedEntry() : library.resolveForEditing(directory));
    if (!entry) return { stale: true };
    const dir = entry.directory;
    await checkDirectories([dir]);
    await languageHost.suspend();
    try { await backend.switchProject(dir, {expectedRevision, verifySelection}); }
    catch (error) {
      if (error?.code === 'E_SEARCH_REVISION') return {stale:true};
      throw error;
    }
    preferences.activeDirectory = dir;
    rememberBook(dir,backend.projectId);
    try {
      // Schedule both captures before exposing the writer. Completion persists
      // the marker through a later serial action, independently of admission.
      void scheduleDaily(dir, !readVerifiedEntry);
      await persistPreferences();
      return { directory: dir };
    } catch (error) {
      // The backend already owns the new writer. Always let the UI complete its handoff.
      return { directory: dir, warning: readVerifiedEntry ? 'E_SEARCH_SWITCH_BOOKKEEPING' : 'E_SWITCH_BOOKKEEPING' };
    }
  }
  const conversionIpc = createConversionIpc({
    checkDirectories,
    enforceFullProject: true,
    projectMemory,
    jobs: storage.jobs,
    owner: storage.owner,
    getLibrary: () => library,
    getBackupRoot: () => libraryBackupRoot() ?? sessionBackupRoot,
    getRecoveryRoot: () => backend.recoveryRoot,
    dialog,
    window,
    tr,
    emit: event => { if (!window.isDestroyed()) window.webContents.send('writing:conversion-progress', event); },
    openProject: (directory, options) => serial(async () => {
      if (sameDirectory(directory, backend.dataDir)) return { status: 'opened', unchanged: true };
      const opened = await openProject(directory, options);
      return opened?.stale ? { status: 'stale' } : { status: 'opened', ...(opened?.warning ? { warning: opened.warning } : {}) };
    }),
  });
  handleConcurrent('notices', createNoticeReader({sourceRoot, resources:process.resourcesPath,
    runtime:path.dirname(process.execPath), packaged:app.isPackaged, version:applicationVersion}));
  handle('library', info);
  handle('begin-main-range', async (id,selection) => {
    assertLibraryAvailable();
    const verify = selectionGuard(id,selection);
    await verify?.();
    conversionIpc.noteOpenRequest();
    return pagedWorkspace.beginMain(id,verify);
  });
  handle('open-paged', async options => {
    assertLibraryAvailable();
    const verify = selectionGuard(options?.id,options?.selection);
    await verify?.();
    return pagedWorkspace.open(options,verify);
  });
  // W7-BackupRecovery (M3 P-9, SCHNITTSTELLEN §13/§14a): native confirmations and crash recovery for the start-up dialog.
  const confirmTokens = createConfirmTokens();
  const confirmTexts = {
    'discard-recovery': [tr('Wiederherstellungsdaten verwerfen?', 'Discard recovery data?'), tr('Die nicht gespeicherten Änderungen dieser Sitzung werden endgültig entfernt.', 'The unsaved changes of this session are removed permanently.'), tr('Verwerfen', 'Discard')],
    'replace-series': [tr('Serienwelt ersetzen?', 'Replace the series world?'), tr('Vorher wird eine vollständige Sicherung der ausgewählten Zielwelt angelegt. Anschließend werden deren Weltbau- und Beziehungsdaten ersetzt. Andere Serienwelten bleiben unverändert.', 'A complete copy of the selected target world is kept first. Its worldbuilding and relationship data are then replaced. Other series worlds remain unchanged.'), tr('Ersetzen', 'Replace')],
    'replace-project': [tr('Projekt ersetzen?', 'Replace the project?'), tr('Vorher wird automatisch eine Sicherung des aktuellen Stands erstellt.', 'A backup of the current state is created first.'), tr('Ersetzen', 'Replace')],
    'legacy-convert': [tr('Alte Sicherung übernehmen?', 'Import the old backup?'), tr('Die Datei wird geprüft in den Sicherungsort übernommen; das Original bleibt unverändert.', 'The file is checked and copied into the backup location; the original stays unchanged.'), tr('Übernehmen', 'Import')],
    'legacy-cleanup': [tr('Alte Sicherungen bereinigen?', 'Clean up old backups?'), tr('Die ausgewählten alten Sicherungsdateien werden entfernt.', 'The selected old backup files are removed.'), tr('Bereinigen', 'Clean up')],
    'release-lock': [tr('Sperre aufheben?', 'Release the lock?'), tr('Läuft der Vorgang auf einem anderen Rechner noch, können Sicherungen beschädigt werden oder fehlen.', 'If the operation is still running on another computer, backups can be damaged or missing.'), tr('Sperre aufheben', 'Release lock')],
  };
  const storageConfirm = createConfirm({ tokens: confirmTokens, showDialog: async ({ kind, subject }) => {
    const [message, detail, confirmLabel] = confirmTexts[kind];
    const { response } = await dialog.showMessageBox(window, { type: 'warning', title: 'Draftbound', noLink: true, defaultId: 1, cancelId: 1, message, detail: subject ? `${subject}\n\n${detail}` : detail, buttons: [confirmLabel, tr('Abbrechen', 'Cancel')] });
    return response === 0;
  } });
  async function recoveryProjectFiles() {
    const files = {};
    for (const entry of library ? await library.list() : []) if (entry?.projectId && entry.directory) files[entry.projectId] = path.join(entry.directory, 'project.json');
    try {
      const sessionFile = path.join(session.directory, 'project.json');
      const loaded = await backendJobs.run('json-parse', { text: (await readProjectFile(sessionFile, undefined,
        { admitBytes: projectMemory.check })).text });
      if (typeof loaded?.project?.id === 'string') files[loaded.project.id] = sessionFile;
    } catch (error) { if (isMemoryRefusal(error)) throw error; /* no session project yet */ }
    return files;
  }
  const sendStorageProgress = event => { if (window && !window.isDestroyed()) window.webContents.send('writing:storage-progress', event); };
  const session3Directory = session.directory;
  const sameDirectory = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const recoveryRestore = createRecoveryRestore({
    enforceFullProject: true,
    jobs: storage.jobs, getRoot: () => backend.recoveryRoot, getLibraryRoot: () => library?.root ?? null, getProjectFiles: recoveryProjectFiles,
    parseJson: bytes => backendJobs.run('json-parse', { bytes }), emit: sendStorageProgress, stagingParent: configDir,
    currentDirectory: () => backend.dataDir,
    checkReplaceFormat: async (_directory, schema) => {
      // The on-disk recovery journal is an exact restore source. Older projects must use
      // the protected-copy route, which checkpoints and upgrades its private working copy.
      // Avoid inspecting or waiting on the live session while its recovery journal is open.
      if (schema === CURRENT_PROJECT_SCHEMA_VERSION) return;
      await dialog.showMessageBox(window, {type:'warning', title:'Draftbound', noLink:true,
        message: tr('Dieser Wiederherstellungsstand kann das geöffnete Buch nicht sicher ersetzen.', 'This recovery point cannot safely replace the open book.'),
        detail: tr('Ältere Wiederherstellungsstände bleiben unverändert. Wähle „Als Kopie wiederherstellen“, damit Draftbound den Stand vor der Konvertierung prüft und sichert.', 'Older recovery points remain unchanged. Choose “Restore as copy” so Draftbound can check and back up the point before conversion.')});
      throw Object.assign(new Error('Restore this recovery point as a copy.'),{code:'E_STORAGE_CONFLICT'});
    },
    openProject: directory => serial(() => sameDirectory(directory, session3Directory) ? backend.switchProject(directory) : openProject(directory)),
    backupBeforeReplace: async () => { await backend.backupNow('before-restore'); await engineBackup('before-restore', { required: true }); },
    // W7-BackupRecovery (N-R1, O-2, O-6): the managed backup root of the library (safety copies of replaced series worlds go into its
    // own folder), the open-project check of a series world (an engine backup is then required first, review point 3), and the open-book check
    // that decides between the link button and the hint.
    getBackupRoot: () => libraryBackupRoot(),
    isOpenProjectSeries: async seriesId => backend.seriesId === seriesId,
    isOpenProjectBook: async projectId => backend.projectId === projectId,
    // BKR-N2 (Weg 1): the open book and its current series link. The link offer depends on it; the link handler checks the same facts again.
    openBookSeries: async projectId => {
      const closed = { open: false, seriesId: null };
      if (backend.projectId !== projectId) return closed;
      const seriesId = backend.seriesId;
      return backend.projectId === projectId ? { open: true, seriesId } : closed;
    },
    requireBackupBeforeSeriesReplace: () => engineBackup('before-restore', { required: true }),
    replaceProjectState: project => backend.replaceProjectState(project),
    // BKR-N1: the saved world of a series-bound copy is the explicit source of the import (library.importExisting, seriesBible).
    importAsNewProject: async (staging, title, options = {}) => {
      if (!library) throw Object.assign(new Error(tr('Kein Projektordner eingerichtet.', 'No project folder configured.')), { code: 'E_STORAGE_UNAVAILABLE' });
      // The materialized recovery is a private copy. Its source journal remains available
      // after historic conversion, including independent form or series tracks.
      const detachedResearchFiles = options.missingAttachments ? await detachMissingRecoveredFiles(staging, true) : 0;
      const inputs = {enforceFullProject:true, directory:staging, libraryRoot:library.root, backupRoot:libraryBackupRoot() ?? sessionBackupRoot,
        owner:storage.owner, mode:'import-copy', maxProjectBytes:storage.projectMemory.limit('open')};
      const plan = await storage.jobs.run('conversion.inspect', inputs, {lane:'bulk'});
      if (plan.kind === 'legacy' || plan.kind === 'mixed') {
        const {response} = await dialog.showMessageBox(window, {type:'question', title:tr('Wiederherstellung konvertieren','Convert recovery point'),
          message:tr(`„${plan.title}“ benötigt Projektformat ${storageTransition(plan, en() ? 'en' : 'de')}.`, `“${plan.title}” needs project format ${storageTransition(plan, en() ? 'en' : 'de')}.`),
          detail:tr(`${detachedResearchFiles ? `${detachedResearchFiles} fehlende Recherchedatei(en) werden in der Arbeitskopie abgetrennt. ` : ''}Draftbound sichert und prüft den wiederhergestellten Stand als „pre-conversion“ und erstellt daraus ein neues Buch. Das ursprüngliche Wiederherstellungsjournal bleibt erhalten.`,
            `${detachedResearchFiles ? `${detachedResearchFiles} missing research file(s) will be detached from the working copy. ` : ''}Draftbound saves and verifies the recovered state as “pre-conversion” and creates a new book from it. The original recovery journal remains available.`),
          buttons:[tr('Abbrechen','Cancel'),tr('Sichern und als Kopie konvertieren','Back up and convert as copy')], defaultId:0, cancelId:0, noLink:true});
        if (response !== 1) throw Object.assign(new Error('Recovery conversion cancelled.'), {code:'E_STORAGE_CANCELLED'});
        const converted = await storage.jobs.run('conversion.run', {...inputs, plan, title, logicalBookDirectory:options.journalDirectory,
          destinationLibraryRoot:library.root}, {lane:'bulk'});
        return {...converted, detachedResearchFiles, recoveryCopyKey:converted.checkpointId};
      }
      if (plan.kind !== 'ready') throw Object.assign(new Error(plan.reason ?? 'Invalid recovery point.'), {code:plan.code ?? 'E_STORAGE_CORRUPT'});
      const imported = await library.importExisting(staging, { title, seriesBible: options.seriesBible, recoveryCopyKey: options.recoveryCopyKey });
      const published = await storage.jobs.run('conversion.inspect', {...inputs, directory:imported.directory,
        maxProjectBytes:storage.projectMemory.limit('open')}, {lane:'bulk'});
      if (published.reason === 'memory-pressure') throw storage.projectMemory.refusal();
      if (published.kind !== 'ready' || published.projectId !== imported.projectId) throw Object.assign(new Error('The published recovery copy cannot be opened.'), {code:published.code ?? 'E_STORAGE_INCOMPLETE'});
      return { projectId: imported.projectId, directory: imported.directory, seriesId: imported.seriesId ?? null, detachedResearchFiles,
        ...(imported.alreadyImported === true ? { alreadyImported: true } : {}),
        ...(typeof imported.recoveryCopyKey === 'string' ? { recoveryCopyKey: imported.recoveryCopyKey } : {}) };
    },
  });
  const recoveryIpc = createRecoveryIpc({ jobs: storage.jobs, getRoot: () => backend.recoveryRoot, getProjectFiles: recoveryProjectFiles, getOwnSessionKey: () => backend.recoverySessionKey, tokens: confirmTokens,
    restore: options => recoveryRestore.start(options), result: jobId => recoveryRestore.result(jobId),
    // W7-BackupRecovery (N-R1, O-4): the cancellation of a running series restore by job id.
    seriesPreview: options => recoveryRestore.previewSeries(options), seriesRestore: options => recoveryRestore.startSeries(options),
    seriesCancel: jobId => recoveryRestore.cancelSeries(jobId) });
  handleConcurrent('storage-confirm', options => storageConfirm(options));
  handleConcurrent('recovery-list-pending', () => recoveryIpc.listPending());
  handleConcurrent('recovery-preview', recoveryId => recoveryIpc.preview(recoveryId));
  handleConcurrent('recovery-later', recoveryId => recoveryIpc.later(recoveryId));
  handle('recovery-discard', options => recoveryIpc.discard(options));
  handleConcurrent('recovery-restore', options => recoveryIpc.restore(options));
  // W7-BackupRecovery (N-R2): complete form draft on request and the closing of its track after a confirmed save.
  handleConcurrent('recovery-read-form-draft', recoveryId => recoveryIpc.readFormDraft(recoveryId));
  handle('recovery-clear-form-draft', options => recoveryIpc.clearFormDraft(options));
  handleConcurrent('recovery-result', jobId => recoveryIpc.result(jobId));
  handleConcurrent('recovery-preview-series', options => recoveryIpc.previewSeries(options));
  handleConcurrent('recovery-restore-series', options => recoveryIpc.restoreSeries(options));
  // W7-BackupRecovery (N-R1, O-4): cancels a running series restore (writing:recovery-cancel-series).
  handleConcurrent('recovery-cancel-series', jobId => recoveryIpc.cancelRestoreSeries(jobId));
  // W7-BackupRecovery (M3 P-9): window.writingDesktop.backup (SCHNITTSTELLEN §13); the settings UI follows in M5.
  const backupIpc = createBackupIpc({ checkDirectories, programRoots,
    enforceFullProject: true,
    jobs: storage.jobs, owner: storage.owner, tokens: confirmTokens, emit: sendStorageProgress,
    getBackupRoot: () => libraryBackupRoot(),
    getContext: async () => ({ projectId: backend.projectId, projectDirectory: backend.dataDir, primaryRoot: insideLibrary(backend.dataDir) ? libraryBackupRoot() : sessionBackupRoot,
      secondaryRoot: secondaryBackupRoot(), statusFile: path.join(configDir, 'storage-status.json'), libraryRoot: library?.root ?? null }),
    runBackup: (reason, options) => engineBackup(reason, options),
    releaseProject: async directory => {
      if (sameDirectory(directory, session3Directory)) throw Object.assign(new Error(tr('Ersetzen ist nur für Bibliotheksprojekte möglich; nutze „Als Kopie“.', 'Replacing works for library projects only; use "as a copy".')), { code: 'E_STORAGE_UNAVAILABLE' });
      await serial(() => backend.switchProject(session3Directory));
    },
    reopenProject: directory => serial(() => backend.switchProject(directory)),
    legacySources: async () => ({ projectDirectories: (library ? await library.list() : []).map(entry => entry.directory).filter(Boolean), sessionDirectories: [path.join(configDir, SESSION_LEGACY_DIR), session3Directory] }),
    legacyBackupRoot: async item => item.location === 'session' ? sessionBackupRoot : (libraryBackupRoot() ?? sessionBackupRoot),
    chooseSavePath: async ({ name }) => { const chosen = await dialog.showSaveDialog(window, { title: tr('Alte Sicherung speichern', 'Save old backup'), defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'JSON', extensions: ['json'] }] }); return chosen.canceled ? null : chosen.filePath; },
    applyProfile: profile => serial(async () => {
      // W7-BackupRecovery (R-04, DATENVERTRAG §8): only the permitted keys; nothing machine-bound is taken over.
      const previousLanguage = en() ? 'en' : 'de';
      const hadPreview = Boolean(previewUI);
      const next = { ...preferences };
      if (profile.uiLanguage === 'de' || profile.uiLanguage === 'en') next.uiLanguage = profile.uiLanguage;
      if (profile.theme === 'dark' || profile.theme === 'light') next.theme = profile.theme;
      if (Array.isArray(profile.personalDictionary)) next.personalDictionary = profile.personalDictionary.filter(word => typeof word === 'string' && word.length <= 100).slice(0, 20000);
      preferences = next; await persistPreferences();
      previewUI = undefined;
      updateWindowChromeTheme();
      if (hadPreview || previousLanguage !== (en() ? 'en' : 'de')) {
        try { menus(); } catch (error) { console.error('PROFILE_MENU_REFRESH_FAILED', error?.code ?? ''); }
      }
    }),
  });
  handleConcurrent('backup-list', options => backupIpc.list(options));
  handleConcurrent('backup-run-now', () => backupIpc.runNow());
  handleConcurrent('backup-status', () => backupIpc.status());
  handleConcurrent('backup-inspect-conversion', options => backupIpc.inspectConversion(options));
  handleConcurrent('backup-restore', options => backupIpc.restore(options));
  handleConcurrent('backup-result', jobId => backupIpc.result(jobId));
  handleConcurrent('backup-legacy-inventory', () => backupIpc.legacyInventory());
  handle('backup-legacy-convert', options => backupIpc.legacyConvert(options));
  handle('backup-legacy-cleanup', options => backupIpc.legacyCleanup(options));
  handle('backup-legacy-export', options => backupIpc.legacyExport(options));
  // W7-BackupRecovery (M5, P-9 rest; SCHNITTSTELLEN §13, §14a): storage locations, location changes, second copies, measurement, locks.
  storageSettingsIpc = createStorageSettingsIpc({
    jobs: storage.jobs, owner: storage.owner, tokens: confirmTokens, configDir, preferencesFile: preferenceFile, journalFile: storageJournal,
    resolveOptions: storageResolveOptions,
    chooseDirectory: async ({ defaultPath }) => { const chosen = await dialog.showOpenDialog(window, { title: tr('Ordner wählen', 'Choose folder'), defaultPath, properties: ['openDirectory', 'createDirectory', 'promptToCreate'] }); return chosen.canceled ? null : chosen.filePaths[0]; },
    backupStatus: () => secondaryBlocked ? {secondary:{state:'pending', errorCode:'E_STORAGE_UNSAFE_PATH'}} : backupIpc.status(),
    beforePlan: async area => {
      if (area === 'projects' && insideLibrary(backend.dataDir)) throw Object.assign(new Error('project-open'), { code: 'E_STORAGE_BUSY' });
    },
    beforeChange: async () => { await engineBackup('before-relocation', { required: true }); },
    holdArea: async area => {
      if (area === 'backups' || area === 'secondary') return backend.holdBackups();
      if (area === 'recovery') { backend.setRecoveryRoot(null); return () => {}; }
      return () => {};
    },
    afterChange: async area => {
      await reloadStoragePreferences();
      await checkStorage();
      storageSettings = currentStorageSettings();
      if (area === 'projects' && preferences.projectRoot && (!library || !sameDirectory(library.root, preferences.projectRoot))) { library = new ProjectLibrary(preferences.projectRoot, { enforceFullProject: true, projectMemory }); backend.setSeriesRoot(library.root); }
      configureBackupLocations();
      if (area === 'recovery') await applyRecoveryRoot();
      await writeInstallerDisplayMirror(configDir, storageSettings).catch(() => {});
    },
    measurePaths: () => { const dir = backend.dataDir; return { project: dir, snapshots: path.join(dir, 'snapshots'), primary: insideLibrary(dir) ? libraryBackupRoot() : sessionBackupRoot, secondary: secondaryBackupRoot(), recovery: backend.recoveryRoot ?? null }; },
    emit: sendStorageProgress,
  });
  backend.setStorageEventListener((area, reason) => storageSettingsIpc.note(area, reason));
  handleConcurrent('storage-get-settings', () => storageSettingsIpc.getSettings());
  handleConcurrent('storage-choose-folder', area => storageSettingsIpc.chooseFolder(area));
  handleConcurrent('storage-plan-change', request => storageSettingsIpc.planChange(request));
  handle('storage-apply-change', request => storageSettingsIpc.applyChange(request));
  handle('storage-set-secondary', request => storageSettingsIpc.setSecondary(request));
  handleConcurrent('storage-cancel-job', jobId => storageSettingsIpc.cancelJob(jobId));
  handleConcurrent('storage-overview', () => storageSettingsIpc.overview());
  handleConcurrent('storage-list-locks', request => storageSettingsIpc.listLocks(request));
  handle('storage-release-lock', request => storageSettingsIpc.releaseLock(request));
  handle('close-project',async()=>{
    if(preferences.activeDirectory){await backend.backupNow('project-close');engineBackup('close');}
    await languageHost.suspend();
    await backend.switchProject(session3Directory);
    delete preferences.activeDirectory;await persistPreferences();
    return {closed:true};
  });
  // The trusted read-only request must never queue behind the full writer switch.
  const projectPreview = createProjectPreview({ getLibrary: () => library, getRecoveryRoot: () => backend.recoveryRoot, projectMemory });
  handleConcurrent('preview-project', id => projectPreview.read(id));
  window.once('closed', projectPreview.cancel);
  window.webContents.on('render-process-gone', projectPreview.cancel);
  window.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) projectPreview.cancel();
  });
  handle('open-project', async (id,selection) => {
    if (!library || typeof id !== 'string') throw new Error('Project library not configured');
    const verifySelection = selectionGuard(id,selection);
    try { await verifySelection?.(); } catch { return {status:'stale'}; }
    const directory = await library.resolveDirectory(id);
    if (sameDirectory(directory, backend.dataDir)) {
      conversionIpc.noteOpenRequest();
      return { status: 'opened', unchanged: true };
    }
    // Supersede any previous conversion even when this open needs no full inspection.
    conversionIpc.noteOpenRequest();
    const selectRoute = async refused => {
      try { return await projectMemory.route(directory, refused); }
      catch (error) {
        if (isMemoryRefusal(error) || refused) return projectMemory.denied();
        return null; // Existing inspection owns recovery, incomplete transactions and format diagnostics.
      }
    };
    const selected = await selectRoute(false);
    if (selected) return selected;
    // Load the existing snapshot/journal worker alongside book inspection.
    storage.jobs.prepareInteractive?.();
    const inspection = await conversionIpc.inspectProject(id, { editorPreflight:true });
    try { await verifySelection?.(); } catch { return {status:'stale'}; }
    if (isMemoryRefusal(inspection)) return selectRoute(true);
    if (inspection.kind === 'legacy' || inspection.kind === 'mixed') return { status: 'conversion-required', inspection };
    if (inspection.kind === 'future') return { status: 'incompatible', inspection };
    if (inspection.kind !== 'ready') return { status: 'recovery-required', inspection };
    try {
      const opened = await openProject(id,{verifySelection});
      return opened?.stale ? { status: 'stale' } : { ...opened, status: 'opened' };
    } catch (error) {
      if (isMemoryRefusal(error)) return selectRoute(true);
      // The locked read owns body verification after a metadata preflight.
      // Restore the normal recovery/compatibility diagnosis on a failed open.
      if (['E_STORAGE_CORRUPT', 'E_STORAGE_INCOMPLETE', 'E_STORAGE_UNSAFE_PATH', 'E_STORAGE_CONFLICT'].includes(error?.code)) {
        const diagnosis = await conversionIpc.inspectProject(id);
        if (diagnosis.kind === 'future') return { status:'incompatible', inspection:diagnosis };
        if (diagnosis.kind === 'legacy' || diagnosis.kind === 'mixed') return { status:'conversion-required', inspection:diagnosis };
        if (diagnosis.kind !== 'ready') return { status:'recovery-required', inspection:diagnosis };
      }
      throw error;
    }
  });
  handle('create-project', async options => { if (!library || !options || typeof options.title !== 'string') throw new Error('Project library not configured'); const entry = await library.create({ ...options, modular: true }); return openProject(entry.id); });
  handleConcurrent('conversion-start-project-open', options => conversionIpc.startProjectOpen(options));
  handleConcurrent('conversion-start-external', options => conversionIpc.startExternalConversion(options));
  handleConcurrent('conversion-import-external-ready', options => conversionIpc.importExternalReady(options));
  handleConcurrent('conversion-wait', jobId => conversionIpc.wait(jobId));
  handleConcurrent('conversion-cancel', jobId => conversionIpc.cancel(jobId));
  handleConcurrent('conversion-status', jobId => conversionIpc.status(jobId));
  handleConcurrent('conversion-list', () => conversionIpc.list());
  handleConcurrent('conversion-restore-copy', options => conversionIpc.restoreCopy(options));
  const archiveIpc = createArchiveIpc({ checkDirectories,
    enforceFullProject: true,
    dialog, window, tr, storage, backend, backendJobs, openProject,
    documentsDirectory: () => app.getPath('documents'),
    getLibrary: () => library,
    getBackupRoot: () => libraryBackupRoot(),
    getActiveDirectory: () => preferences.activeDirectory,
  });
  handle('choose-archive', archiveIpc.chooseArchive);
  handle('import-archive', archiveIpc.importArchive);
  handle('save-archive', archiveIpc.saveArchive);
  const seriesLibrary=()=>{if(!library)throw Error('Project library not configured');return new SeriesLibrary(library.root);};
  handle('series-list',()=>seriesLibrary().list());
  handle('series-get',id=>seriesLibrary().get(id));
  handle('series-create',title=>seriesLibrary().create(title));
  handle('series-update',async options=>{
    if(!options)throw Error('Invalid series');
    const recoveryGeneration=options.recoverySeriesGeneration;
    const recoveryBinding=recoveryGeneration===undefined?null:{owner:storage.owner,projectId:backend.projectId,sessionKey:backend.recoverySessionKey,root:backend.recoveryRoot};
    const recoveryBindingMatches=recoveryGeneration===undefined||(Number.isSafeInteger(recoveryGeneration)&&recoveryGeneration>=0
      &&typeof options.recoveryProjectId==='string'&&options.recoveryProjectId===recoveryBinding.projectId
      &&typeof options.recoverySessionKey==='string'&&options.recoverySessionKey===recoveryBinding.sessionKey);
    const updated=await seriesLibrary().update(options.id,options.version,options.world,options.relationships,{title:options.title});
    if(recoveryGeneration===undefined)return updated;
    const{owner,projectId,sessionKey,root}=recoveryBinding||{};
    if(!recoveryBindingMatches||!root||!sessionKey||!projectId)return{...updated,recoveryMarked:false};
    try{
      await storage.jobs.run('recovery.markSeriesSaved',{root,owner,projectId,sessionKey,seriesId:updated.id,version:updated.version,seriesGeneration:recoveryGeneration},{lane:'interactive'});
      return{...updated,recoveryMarked:true};
    }catch(error){console.error('SERIES_RECOVERY_MARK_FAILED',error?.code??'E_STORAGE_UNAVAILABLE');return{...updated,recoveryMarked:false};}
  });
  handle('series-link',async options=>{
    if(options?.expectedProjectId!==undefined&&(typeof options.expectedProjectId!=='string'||options.expectedProjectId.length<1||options.expectedProjectId.length>200||options.expectedProjectId!==backend.projectId))throw Object.assign(Error('The book of this recovery offer is no longer open.'),{code:'E_STORAGE_CONFLICT'});
    if(!preferences.activeDirectory||!options||typeof options.id!=='string')throw Error('Open a book first');
    const bookFile = await readProjectFile(path.join(preferences.activeDirectory,'project.json'), undefined, { admitBytes: projectMemory.check });
    const book = (await backendJobs.run('json-parse',{text:bookFile.text})).project;
    if(book.series?.id)throw Error(tr('Das Buch ist bereits mit einer Serie verbunden.','This book is already linked to a series.'));
    const store=seriesLibrary();await store.get(options.id);const currentResponse=await fetch(backend.url+'/api/project',{headers:{'X-Draftbound-Project-View':'scenes-v1'}});const current=await backendJobs.run('json-parse',{text:await currentResponse.text()});if(!currentResponse.ok||current.project.id!==book.id)throw Error('Project changed');
    if(options.expectedProjectId!==undefined&&current.project.id!==options.expectedProjectId)throw Object.assign(Error('The book of this recovery offer changed.'),{code:'E_STORAGE_CONFLICT'});
    const linked={...current.project,series:{id:options.id,bookId:book.id,overrides:{}}};
    const response=await fetch(backend.url+'/api/project',{method:'PUT',headers:{'Content-Type':'application/json'},body:await backendJobs.run('json-stringify',{value:{project:linked,version:current.version,sessionId:current.sessionId},space:0})});const result=await response.json();if(!response.ok)throw Error(result.error);
    try{return await store.addBook(options.id,{id:book.id,projectId:book.id,title:book.title,directory:path.basename(preferences.activeDirectory)});}
    catch(error){
      let rollback;
      try{rollback=await fetch(backend.url+'/api/project',{method:'PUT',headers:{'Content-Type':'application/json'},body:await backendJobs.run('json-stringify',{value:{project:current.project,version:result.version,sessionId:current.sessionId},space:0})});}
      catch{}
      if(!rollback?.ok)throw Error(tr('Das Buch wurde mit der Serie verknüpft, aber nicht in der Serienliste eingetragen. Die Verknüpfung konnte wegen zwischenzeitlicher Änderungen nicht zurückgenommen werden. Lade das Buch neu und prüfe die Serienzuordnung.','The book was linked to the series but was not added to its book list. The link could not be rolled back because the project changed in the meantime. Reload the book and check its series assignment.'));
      throw error;
    }
  });
  handle('series-books',async id=>{const series=await seriesLibrary().get(id);return series.books.map(book=>({book}));});
  async function readSeriesBook(id, directory, includeRevision = false) {
    if (typeof id !== 'string' || typeof directory !== 'string') throw Error('Invalid series book');
    const series = await seriesLibrary().get(id), book = series.books.find(item => item.directory === directory);
    if (!book) throw Error(tr('Das Buch gehört nicht zu dieser Serie.','This book is not part of this series.'));
    const entry = await library.open(book.directory, {includeRevision}), project = entry.state.project;
    if (project.id !== book.projectId || project.series?.id !== id || project.series.bookId !== book.projectId)
      throw Error(tr('Das Serienbuch wurde geändert. Lade die Serienliste erneut.','This series book has changed. Reload the series list.'));
    return {book, project, entry, seriesVersion:series.version};
  }
  handle('series-book', async (id, directory, includeRevision = false) => {
    const {book, project, entry, seriesVersion} = await readSeriesBook(id, directory, includeRevision === true);
    return {book, project, seriesVersion, revision:entry.revision};
  });
  handle('open-series-search-book', async guard => {
    if (!guard || typeof guard.directory !== 'string' || typeof guard.id !== 'string' ||
        typeof guard.bookId !== 'string' || typeof guard.ownerId !== 'string' ||
        !Number.isSafeInteger(guard.seriesVersion) || !/^[a-f0-9]{64}$/.test(guard.revision)) throw Error('Invalid search location');
    const verified = await verifySeriesSearchGuard(guard, false);
    if (!verified) return { status: 'stale' };
    const generation = conversionIpc.noteOpenRequest();
    const directory = await library.resolveDirectory(guard.directory);
    const inspection = await conversionIpc._inspectDirectory(directory, library.root, { mode: 'in-place', generation });
    if (inspection.kind === 'legacy' || inspection.kind === 'mixed') return { status: 'conversion-required', inspection };
    if (inspection.kind === 'future') return { status: 'incompatible', inspection };
    if (inspection.kind !== 'ready') return { status: 'recovery-required', inspection };
    const entry = await verifySeriesSearchGuard(guard, false);
    if (!entry) return { status: 'stale' };
    const opened = await openProject(directory, { readVerifiedEntry: async () => entry, expectedRevision: guard.revision });
    return opened?.stale ? { status: 'stale' } : { ...opened, status: 'opened' };
  });
  async function verifySeriesSearchGuard(guard, afterConversion) {
    if (backend.projectId !== guard.ownerId) return null;
    try {
      const { entry, book, seriesVersion } = await readSeriesBook(guard.id, guard.directory, true);
      if (book.projectId !== guard.bookId || seriesVersion !== guard.seriesVersion) return null;
      if (!afterConversion && entry.revision !== guard.revision) return null;
      return entry;
    } catch { return null; }
  }
  handleConcurrent('conversion-start-series-search-open', async options => {
    const guard = options?.guard;
    if (!guard || typeof guard.directory !== 'string' || typeof guard.id !== 'string' ||
        typeof guard.bookId !== 'string' || typeof guard.ownerId !== 'string' ||
        !Number.isSafeInteger(guard.seriesVersion) || !/^[a-f0-9]{64}$/.test(guard.revision)) throw Error('Invalid search location');
    if (!(await verifySeriesSearchGuard(guard, false))) throw Object.assign(Error('The selected series book changed.'), { code: 'E_STORAGE_CONFLICT' });
    return conversionIpc.startSeriesSearchOpen({
      guard,
      planToken: options?.planToken,
      verifyOpen: () => verifySeriesSearchGuard(guard, true),
    });
  });
  handle('import-project', async () => {
    if (!library) throw new Error('Project library not configured');
    const selected = await dialog.showOpenDialog(window, { title: tr('Bestehendes Projekt übernehmen', 'Import existing project'), filters: [{ name: 'Draftbound / Writing project', extensions: ['json'] }], properties: ['openFile'] });
    if (selected.canceled) return null;
    if (path.basename(selected.filePaths[0]) !== 'project.json') throw new Error(tr('Wähle die project.json aus dem Projektordner.', 'Choose project.json from the project folder.'));
    const source = path.dirname(selected.filePaths[0]);
    try {
      const managed = await library.open(source);
      if (sameDirectory(managed.directory, source)) return { managedProjectId: managed.id };
    } catch { /* external folders are inspected read-only before any import copy is made */ }
    const inspection = await conversionIpc.inspectExternal(source);
    return { selectionToken: inspection.planToken, inspection };
  });
  handle('list-recovery',async id=>{if(!library||typeof id!=='string')throw Error('Invalid project');return library.listRecovery(id);});
  const validRecoveryId = id => typeof id === 'string' && id.length > 0 && id.length <= 255 && !/[\\/:]/.test(id);
  handle('inspect-chapters', async id => {
    if (!library || !validRecoveryId(id)) throw Error('Invalid project');
    return library.inspectChapters(id);
  });
  handle('recover-chapters', async options => {
    if (!library || !validRecoveryId(options?.id) || typeof options.revision !== 'string' ||
        !/^[a-f0-9]{96}$/.test(options.revision)) throw Error('Invalid recovery');
    const entry = await library.recoverChapters(options.id, options.revision, { english:en() });
    // Keep the active editor and its backups untouched. The user can open the verified copy from the library.
    return { id:entry.id, title:entry.title };
  });
  handle('recover-project', async options => {
    if (!library || typeof options?.id !== 'string' || typeof options?.name !== 'string') throw Error('Invalid recovery');
    const entry = await library.recoverExisting(options.id, options.name, {
      owner: storage.owner,
      beforeConvert: async ({ directory, libraryRoot: originalLibraryRoot, logicalBookDirectory }) => {
        const backupRoot = libraryBackupRoot() ?? sessionBackupRoot;
        const recoveryRoot = backend.recoveryRoot;
        const inspection = await storage.jobs.run('conversion.inspect', { enforceFullProject: true,
          maxProjectBytes: projectMemory.limit('open'),
          directory,
          libraryRoot: originalLibraryRoot,
          mode: 'checkpoint',
          backupRoot,
          recoveryRoot: recoveryRoot ?? undefined,
          owner: storage.owner,
        }, { lane: 'bulk' });
        if (inspection.kind === 'ready') return true;
        if (inspection.kind !== 'legacy' && inspection.kind !== 'mixed') {
          const message = inspection.kind === 'future'
            ? tr('Diese Sicherung benötigt eine neuere Draftbound-Version.', 'This recovery point needs a newer version of Draftbound.')
            : tr('Die ausgewählte Sicherung konnte nicht sicher geprüft werden.', 'The selected recovery point could not be verified safely.');
          await dialog.showMessageBox(window, {
            type: 'warning', title: 'Draftbound', noLink: true, message,
            detail: inspection.reason || inspection.code || '', buttons: [tr('Weiter', 'Continue')],
          });
          return false;
        }
        if (!recoveryRoot) {
          await dialog.showMessageBox(window, {
            type: 'warning', title: 'Draftbound', noLink: true,
            message: tr('Die Wiederherstellungsdaten sind nicht verfügbar. Die ausgewählte Sicherung bleibt unverändert.', 'Recovery data is unavailable. The selected recovery point remains unchanged.'),
            detail: 'E_STORAGE_UNAVAILABLE', buttons: [tr('Weiter', 'Continue')],
          });
          return false;
        }
        const mixed = inspection.kind === 'mixed';
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', title: mixed ? tr('Gemischte Projektdaten erkannt', 'Mixed project data detected') : tr('Alte Projektversion erkannt', 'Older project format detected'),
          noLink: true, defaultId: 0, cancelId: 0,
          message: mixed
            ? tr('Die ausgewählte Wiederherstellung enthält gemischte Projektdaten.', 'The selected recovery point contains mixed project data.')
            : tr('Die ausgewählte Wiederherstellung muss vor dem Öffnen konvertiert werden.', 'The selected recovery point must be converted before it can be opened.'),
          detail: mixed
            ? tr(`Format ${storageTransition(inspection, en() ? 'en' : 'de')}. Draftbound erstellt zuerst die geprüfte vollständige Sicherung „pre-conversion“ und setzt die Wiederherstellung als geschützte Kopie fort.`, `Format ${storageTransition(inspection, en() ? 'en' : 'de')}. Draftbound first creates the verified complete “pre-conversion” backup, then continues recovery as a protected copy.`)
            : tr(`Format ${storageTransition(inspection, en() ? 'en' : 'de')}. Draftbound erstellt und prüft zuerst die vollständige Sicherung „pre-conversion“. Das beschädigte Original bleibt unverändert.`, `Format ${storageTransition(inspection, en() ? 'en' : 'de')}. Draftbound first creates and verifies the complete “pre-conversion” backup. The damaged original remains unchanged.`),
          buttons: [tr('Abbrechen', 'Cancel'), mixed ? tr('Geschützte Kopie erstellen', 'Create protected copy') : tr('Sichern und konvertieren', 'Back up and convert')],
        });
        if (response !== 1) return false;
        const checkpoint = await storage.jobs.run('conversion.checkpoint', { enforceFullProject: true,
          directory,
          mode: 'checkpoint',
          logicalBookDirectory,
          libraryRoot: originalLibraryRoot,
          backupRoot,
          recoveryRoot,
          owner: storage.owner,
          plan: inspection,
        }, { lane: 'bulk' });
        return { targetSchema: inspection.targetSchema, sourceSchema: inspection.sourceSchema,
          checkpointId: checkpoint.id, backupRoot, planIdentity: inspection.identity, checkpointIdentity: checkpoint.identity };
      },
    });
    if (!entry) return { cancelled: true };
    const opened = await openProject(entry.id);
    return opened?.stale ? { status: 'stale' } : { ...opened, status: 'opened' };
  });
  handle('attach-research', async () => {
    if (!preferences.activeDirectory) throw new Error('Open a project first');
    const extensions = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
    const selected = await dialog.showOpenDialog(window, { title: tr('Recherchematerial hinzufügen', 'Add research material'), filters: [{ name: 'Images / PDFs', extensions }], properties: ['openFile'] });
    if (selected.canceled) return null;
    const source = selected.filePaths[0];
    if (!extensions.includes(path.extname(source).slice(1).toLowerCase())) return {error:tr('Wähle eine Bild- oder PDF-Datei.', 'Choose an image or PDF file.')};
    const stat = await fs.stat(source);
    if (stat.size > 50 * 1024 * 1024) return {error:tr('Maximal 50 MB pro Datei.', 'Maximum 50 MB per file.')};
    const dir = path.join(preferences.activeDirectory, 'research'); await fs.mkdir(dir, { recursive: true });
    const filename = randomUUID() + path.extname(source).toLowerCase(); await fs.copyFile(source, path.join(dir, filename), fs.constants.COPYFILE_EXCL);
    return { source: 'research/' + filename, title: path.basename(source) };
  });
  handle('open-research', async source => {
    if (typeof source !== 'string') throw new Error('Invalid source');
    if (/^https:\/\//.test(source)) return shell.openExternal(new URL(source).href);
    if (!/^research\/[\w-]+\.(pdf|png|jpg|jpeg|gif|webp)$/.test(source) || !preferences.activeDirectory) throw new Error('Invalid attachment');
    return shell.openPath(path.join(preferences.activeDirectory, source));
  });
  handle('pdf', async options => {
    if (pdfBusy) throw new Error('PDF busy');
    if (!options || typeof options.sessionId !== 'string' || typeof options.title !== 'string' ||
        options.title.length > 500 || !['a4','a5','paperback'].includes(options.trim) ||
        !Number.isSafeInteger(options.version) || options.version < 0 ||
        (options.bookParagraphs !== undefined && typeof options.bookParagraphs !== 'boolean')) {
      throw new Error('Invalid print settings');
    }
    pdfBusy = true;
    try {
      const name = exportFilenameStem(options.title, 'Novel');
      const selected = await dialog.showSaveDialog(window, { title: tr('Buch-PDF speichern', 'Save book PDF'), defaultPath: path.join(app.getPath('documents'), name+'.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (selected.canceled) return { canceled: true };
      const query = new URLSearchParams({ sessionId: options.sessionId, version: options.version });
      const data = await renderBookPDF(BrowserWindow, `${backend.url}/api/print?${query}`, options.trim, options.bookParagraphs);
      const temp = selected.filePath + '.' + randomUUID() + '.tmp';
      try { await fs.writeFile(temp, data, { flag: 'wx' }); await fs.rename(temp, selected.filePath); } finally { await fs.unlink(temp).catch(() => {}); }
      return { saved: true };
    } finally { pdfBusy = false; }
  });
  let historyMenuSequence = 0, pendingHistoryMenu;
  handleConcurrent('complete-history-menu', (requestId, nativeFallback) => {
    if (!pendingHistoryMenu || requestId !== pendingHistoryMenu.id || typeof nativeFallback !== 'boolean') return false;
    const { direction } = pendingHistoryMenu;
    pendingHistoryMenu = undefined;
    if (nativeFallback && !window.isDestroyed()) window.webContents[direction]();
    return true;
  });
  function menus() {
    const send = action => window.webContents.send('writing:action', action), item = (de,english,action,accelerator) => ({ label: tr(de,english), click: () => send(action), ...(accelerator ? { accelerator } : {}) });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { id:'window-file', label: tr('Datei','File'), submenu: [item('Neues Projekt …','New project …','new-project'),item('Projekte …','Projects …','library'),item('Speichern','Save','save',shortcutById('project.save').accelerator),item('Dokument importieren …','Import document …','import'),item('Text prüfen …','Review text …','review',shortcutById('review.text').accelerator),item('Roman exportieren …','Compile / export …','export'),item('Sicherungen …','Backups …','backup'),{ type:'separator' },item('Optionen …','Settings …','options',shortcutById('settings.open').accelerator),{ role:'quit',label:tr('Beenden','Quit') }] },
      { id:'window-edit', label: tr('Bearbeiten','Edit'), submenu: ['editor.undo','editor.redo','editor.cut','editor.copy','editor.paste','editor.selectAll'].map(id=>{
        const entry = shortcutById(id), label = tr(entry.labelDE,entry.labelEN);
        if (entry.role !== 'undo' && entry.role !== 'redo') return {role:entry.role,label};
        const key = shortcutDisplay(entry,preferences.uiLanguage === 'en' ? 'en' : 'de');
        return { label:label + ' · ' + key, click:() => {
          const requestId = ++historyMenuSequence;
          pendingHistoryMenu = { id:requestId,direction:entry.role };
          window.webContents.send('writing:action','history-' + entry.role,requestId);
        } };
      }) },
      { id:'window-view', label: tr('Ansicht','View'), submenu: [item('Zurück','Back','back'),item('Vorwärts','Forward','forward'),{type:'separator'},item('Fokusmodus','Focus mode','focus',shortcutById('view.focus').accelerator),item('Hell / Dunkel','Light / Dark','theme'),...['editor.zoomIn','editor.zoomOut','editor.zoomReset'].map(id=>{const s=shortcutById(id);return item(s.labelDE+' · '+shortcutDisplay(s,'de'),s.labelEN+' · '+shortcutDisplay(s,'en'),s.action);}),{role:'togglefullscreen',label:tr('Vollbild','Full screen'),accelerator:shortcutById('view.fullscreen').accelerator}] },
      { id:'window-help', label: tr('Hilfe','Help'), submenu: [item('Draftbound-Handbuch','Draftbound Guide','help'),item('Lizenzen und Quellen','Licenses and sources','notices'),item('Tastaturkürzel','Keyboard Shortcuts','shortcuts'),{type:'separator'},item('Updates','Updates','update')] }
    ]));
    if (rendererTitleBarReady) window.setMenuBarVisibility(false);
    updateWindowChromeTheme();
  }
  menus();
  const entryUrl = new URL(backend.url);
  entryUrl.searchParams.set('desktop', '1');
  // Present the usable library on the first frame, including its retry path.
  // A non-responsive renderer must not strand an invisible application.
  let presented = false;
  function showLibrary() {
    if (presented || window.isDestroyed()) return;
    presented = true;
    clearTimeout(startupFallback);
    window.show();
    window.focus();
  }
  const startupFallback = setTimeout(showLibrary, 8000);
  startupFallback.unref();
  handleConcurrent('library-ready',showLibrary);
  await window.loadURL(entryUrl.href);
  const daily = setInterval(() => {
    if (preferences.activeDirectory) void serial(() => { void scheduleDaily(preferences.activeDirectory); });
  }, 60000);
  daily.unref();
  // W7-BackupRecovery (M5, DATENVERTRAG §9.2/§10): the user sees a refused installer choice or an unfinished location change.
  if (secondaryBlocked && storageSettings.secondary.enabled) {
    dialog.showMessageBox(window, { type:'warning', title:'Draftbound',
      message:tr('Zweitkopie pausiert. Prüfe das Laufwerk und den Zielordner unter „Speicher & Sicherungen“ und aktiviere die Zweitkopie erneut.',
        'Secondary backup paused. Check the drive and destination in Storage & backups, then re-enable secondary backups.') }).catch(() => {});
  }
  if (storageNotices.length > 0) {
    const lines = storageNotices.map(notice => notice.kind === 'migration'
      ? tr('Ein Umzug der Speicherorte wurde nicht abgeschlossen. Der bisherige Ort bleibt aktiv; es wurde nichts gelöscht.', 'A storage location change was not completed. The previous location stays active; nothing was deleted.')
      : notice.code === 'waiting' ? tr('Die Speicherorte aus der Installation werden übernommen, sobald der laufende Umzug abgeschlossen ist.', 'The storage locations from the installation are applied once the running change has finished.')
      : notice.code === 'busy' ? tr('Die Speicherorte aus der Installation konnten noch nicht übernommen werden, weil ein Ort gerade benutzt wird. Beim nächsten Start wird es erneut versucht.', 'The storage locations from the installation could not be applied yet because a location is in use. It is tried again at the next start.')
      : tr('Die Speicherorte aus der Installation wurden nicht übernommen. Du kannst sie unter „Speicher & Sicherungen“ ändern.', 'The storage locations from the installation were not applied. You can change them in "Storage & backups".'));
    dialog.showMessageBox(window, { type: 'info', title: 'Draftbound', noLink: true, message: tr('Speicherorte', 'Storage locations'), detail: [...new Set(lines)].join('\n\n') }).catch(() => {});
  }
  function finishClose(){if(closing)return;closing=true;serial(async()=>{try{try{await languageHost.shutdown();await storageSettingsIpc?.dispose();}finally{await backend.close();}}finally{await storage.jobs.close();}quitReady=true;app.quit();}).catch(e=>{dialog.showErrorBox('Draftbound backup',e.message);quitReady=true;app.quit();});}
  app.on('window-all-closed',finishClose);
  app.on('before-quit',event=>{if(quitReady)return;event.preventDefault();if(window&&!window.isDestroyed())window.close();else finishClose();});
}
