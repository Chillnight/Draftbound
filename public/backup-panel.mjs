// W7-BackupRecovery: "Dein Projekt sichern" in the desktop app (R-01, R-03, R-04, R-07, R-20, R-30, R-32, R-94, R-95; SCHNITTSTELLEN §8, §13, §14a).
// Uses only backup.*, storage.onProgress and confirm. The module never builds or guesses paths: it passes state ids, inventory ids and
// legacy ids through and shows texts and error codes, never raw messages or paths.
// A restore runs as a job (kind 'restore'): its progress arrives through storage.onProgress for this job id only, and the final state
// (completed | failed | cancelled) is followed by backup.result(jobId). Before every restore the project is saved first (flushProject must
// resolve to true). "Ersetzen" needs the token of confirm({ kind: 'replace-project' }); a refused confirmation calls nothing.
// Old backups (Altbestände) are taken over, saved as original or cleaned up only after their own confirmation.
import { errorCodeOf, formatBytes, formatMoment, storageErrorText } from './storage-format.mjs';

const REASON_TEXT = Object.freeze({
  interval: Object.freeze({ de: 'Automatisch (Intervall)', en: 'Automatic (interval)' }),
  daily: Object.freeze({ de: 'Automatisch (täglich)', en: 'Automatic (daily)' }),
  close: Object.freeze({ de: 'Beim Schließen', en: 'When closing' }),
  'project-switch': Object.freeze({ de: 'Beim Projektwechsel', en: 'When switching projects' }),
  'before-update': Object.freeze({ de: 'Vor einem Update', en: 'Before an update' }),
  'before-relocation': Object.freeze({ de: 'Vor einem Ortswechsel', en: 'Before a location change' }),
  'before-restore': Object.freeze({ de: 'Vor einer Wiederherstellung', en: 'Before a restore' }),
  manual: Object.freeze({ de: 'Manuell', en: 'Manual' }),
  archive: Object.freeze({ de: 'Archiv', en: 'Archive' }),
});
const LEGACY_IMPORT_TEXT = Object.freeze({
  de: 'Aus einem Altbestand übernommen',
  en: 'Taken over from an old backup',
});
const SECONDARY_REASON_TEXT = Object.freeze({
  unavailable: Object.freeze({ de: 'Der Zielordner ist nicht erreichbar.', en: 'The target folder is not reachable.' }),
  'no-space': Object.freeze({
    de: 'Auf dem Zielort ist kein Platz mehr frei.',
    en: 'The target location has no free space left.',
  }),
  permission: Object.freeze({
    de: 'Der Zielordner ist nicht beschreibbar (Rechte fehlen).',
    en: 'The target folder is not writable (permission denied).',
  }),
  removed: Object.freeze({
    de: 'Der Datenträger wurde während des Schreibens entfernt.',
    en: 'The drive was removed while writing.',
  }),
  'io-error': Object.freeze({
    de: 'Beim Schreiben ist ein Fehler aufgetreten.',
    en: 'An error occurred while writing.',
  }),
});
// Areas and reasons of an unfinished part (SCHNITTSTELLE §8, DATENVERTRAG §3.1); unknown short names are shown as they are.
const AREA_TEXT = Object.freeze({
  attachment: Object.freeze({ de: 'Anhang', en: 'attachment' }),
  series: Object.freeze({ de: 'Serie', en: 'series' }),
  snapshots: Object.freeze({ de: 'Schnappschüsse', en: 'snapshots' }),
  profile: Object.freeze({ de: 'Profil', en: 'profile' }),
});
const INCOMPLETE_REASON_TEXT = Object.freeze({
  missing: Object.freeze({ de: 'fehlt', en: 'missing' }),
  'changed-during-capture': Object.freeze({ de: 'während der Sicherung geändert', en: 'changed during the backup' }),
  unreadable: Object.freeze({ de: 'nicht lesbar', en: 'unreadable' }),
});
const FINAL_STATES = Object.freeze(['completed', 'failed', 'cancelled']);
const MAX_LISTED = 50;
const EARLY_LIMIT = 20;
const SAFE_NAME_RE = /^[a-z-]{1,40}$/;
const CODE_RE = /^E_STORAGE_[A-Z_]+$/;

const keyOf = (location, stateId) => `${location}/${stateId}`;

export function createBackupPanel({
  backup,
  storage,
  confirm,
  host,
  uiLanguage,
  openModal,
  closeModal,
  toast,
  flushProject,
  captureReplacementGuard,
  onProjectReplaced,
  onProfileApplied,
}) {
  if (!backup || typeof backup.list !== 'function' || typeof backup.restore !== 'function')
    throw new TypeError('W7-BackupRecovery: the backup panel needs backup.list and backup.restore.');
  if (typeof confirm !== 'function') throw new TypeError('W7-BackupRecovery: the backup panel needs confirm.');
  // openModal and closeModal belong to the contract with the host modal; the panel itself opens no sub-dialog.
  if (!host || typeof openModal !== 'function' || typeof closeModal !== 'function')
    throw new TypeError('W7-BackupRecovery: the backup panel needs a host, openModal and closeModal.');
  const doc = host.ownerDocument || globalThis.document;
  const win = globalThis.window;
  const lang = () => {
    const value = typeof uiLanguage === 'function' ? uiLanguage() : uiLanguage;
    return value === 'en' ? 'en' : 'de';
  };
  const tr = (de, en) => (lang() === 'en' ? en : de);
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const notify = (message) => {
    if (typeof toast === 'function') toast(message);
  };
  // Every button and checkbox of the page; they are disabled while an action or a restore runs.
  const controls = [];
  const control = (tag, className, text, handler) => {
    const node = el(tag, className, text);
    if (tag === 'button') node.type = 'button';
    if (handler) node.addEventListener('click', handler);
    controls.push(node);
    return node;
  };

  const root = el('section', 'backup-panel');
  // The run panel is kept across repaints, so a running restore keeps its progress visible.
  const runPanel = el('section', 'backup-panel-run');
  host.append(root);

  let disposed = false,
    busy = false,
    renderSeq = 0,
    errorLine = null,
    errorMessage = '',
    noteText = '';
  let status = null,
    statusText = '',
    primaryStates = null,
    primaryText = '',
    secondaryStates = null,
    secondaryText = '';
  let legacyItems = null,
    legacyNote = '';
  const converted = new Map(); // inventory id → { legacyId, status } after a successful take-over in this panel
  let replaceFor = null; // key of the state whose replacement explanation is open
  let conversionChoice = null;
  let restoreSeries = false,
    restoreProfile = false;
  let runJob = null,
    runEvent = null,
    runMode = null,
    runReplacementGuard = null,
    runProfileRequested = false,
    runSettled = false;
  let runResult = null,
    runResultText = '',
    runReloaded = false,
    runProfileSyncFailed = false;
  let stopListening = null,
    unsubscribeLanguage = null;

  // ---- texts and errors -------------------------------------------------------------------------------------------

  // The text of a thrown error: its storage code and the matching text only (SCHNITTSTELLE §14a); raw messages are never shown.
  function errorText(error) {
    const code = errorCodeOf(error);
    return code ? `${storageErrorText(code, lang())} (${code})` : storageErrorText(null, lang());
  }
  function codeText(code) {
    return typeof code === 'string' && CODE_RE.test(code) ? `${storageErrorText(code, lang())} (${code})` : '';
  }
  function paintErrorLine() {
    if (errorLine) {
      errorLine.textContent = errorMessage;
      errorLine.hidden = !errorMessage;
    }
  }
  function showError(error) {
    errorMessage = errorText(error);
    paintErrorLine();
  }
  function clearError() {
    errorMessage = '';
    paintErrorLine();
  }
  function errorNode(text) {
    const line = el('p', 'backup-panel-error', text);
    line.setAttribute('role', 'alert');
    return line;
  }
  function noteNode(text) {
    const line = el('p', 'backup-panel-note', text);
    line.setAttribute('role', 'status');
    return line;
  }
  function moment(iso) {
    return formatMoment(iso, Date.now(), lang());
  }
  function stateTitle(entry) {
    const when = moment(entry?.createdAt);
    return when ? `${tr('Sicherung', 'Backup')} ${when}` : tr('Sicherung ohne Zeitangabe', 'Backup without time');
  }
  function countText(value) {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : tr('unbekannt', 'unknown');
  }
  function reasonText(value) {
    return REASON_TEXT[value]?.[lang()] ?? tr('Anlass unbekannt', 'Reason unknown');
  }
  function areaText(area) {
    return (
      AREA_TEXT[area]?.[lang()] ??
      (typeof area === 'string' && SAFE_NAME_RE.test(area) ? area : tr('unbekannter Bereich', 'unknown area'))
    );
  }
  function incompleteReasonText(reason) {
    return (
      INCOMPLETE_REASON_TEXT[reason]?.[lang()] ??
      (typeof reason === 'string' && SAFE_NAME_RE.test(reason) ? reason : tr('unbekannter Grund', 'unknown reason'))
    );
  }
  // Area, optional project-relative path and reason of one unfinished part.
  function incompleteItemText(item) {
    const path = typeof item?.path === 'string' && item.path ? ` (${item.path})` : '';
    return `${areaText(item?.area)}${path}: ${incompleteReasonText(item?.reason)}`;
  }
  function areasNodes(list) {
    if (!list.length)
      return [el('p', 'backup-panel-helper', tr('Keine Einzelheiten gemeldet.', 'No details reported.'))];
    const items = el('ul', 'backup-panel-detail');
    for (const item of list.slice(0, MAX_LISTED)) items.append(el('li', '', incompleteItemText(item)));
    if (list.length > MAX_LISTED)
      items.append(
        el(
          'li',
          'backup-panel-helper',
          tr(`… und ${list.length - MAX_LISTED} weitere`, `… and ${list.length - MAX_LISTED} more`)
        )
      );
    return [el('p', 'backup-panel-helper', tr('Fehlende Bereiche:', 'Missing areas:')), items];
  }
  function stateSubject(entry) {
    return [tr('Sicherung', 'Backup'), moment(entry?.createdAt)].filter(Boolean).join(' ');
  }
  function legacySubject(item) {
    const title = typeof item?.title === 'string' && item.title ? item.title : tr('Alte Sicherung', 'Old backup');
    return [title, moment(item?.mtime)].filter(Boolean).join(' · ');
  }

  // ---- state helpers ----------------------------------------------------------------------------------------------

  function isSecondaryOn() {
    const state = status?.secondary?.state;
    return typeof state === 'string' && state !== 'disabled';
  }
  function isFinal(event) {
    return FINAL_STATES.includes(event?.state);
  }
  function runActive() {
    return Boolean(runJob) && !runSettled;
  }
  function restoreOk() {
    return runEvent?.state === 'completed' && runResult?.state === 'completed';
  }
  function refreshBusy() {
    const off = busy || runActive();
    for (const node of controls) node.disabled = off;
  }
  // Newest first; entries without a valid time go last.
  function newestFirst(states) {
    const time = (entry) => {
      const value = Date.parse(entry?.createdAt ?? '');
      return Number.isFinite(value) ? value : -Infinity;
    };
    return [...states].sort((a, b) => (time(b) > time(a) ? 1 : time(b) < time(a) ? -1 : 0));
  }

  // W7-BackupRecovery: a restore never starts with unsaved changes (flushProject must resolve to true), as in storage-settings.
  async function saveFirst() {
    let saved = false;
    try {
      saved = typeof flushProject === 'function' && (await flushProject()) === true;
    } catch {
      saved = false;
    }
    if (!saved)
      notify(
        tr(
          'Bitte speichere zuerst dein Projekt. Die Wiederherstellung wurde nicht gestartet.',
          'Please save your project first. The restore was not started.'
        )
      );
    return saved;
  }

  // W7-BackupRecovery: one action at a time; every action ends with a repaint, and a failure shows its code only.
  async function withBusy(action) {
    if (disposed || busy || runActive()) return;
    busy = true;
    clearError();
    refreshBusy();
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      if (!disposed) paint();
    }
  }

  // ---- data -------------------------------------------------------------------------------------------------------

  // W7-BackupRecovery: status and both location lists. The second location is read only when the status reports one (state disabled: no section).
  async function loadAll() {
    statusText = '';
    primaryText = '';
    secondaryText = '';
    try {
      status = await backup.status();
    } catch (error) {
      status = null;
      statusText = errorText(error);
    }
    try {
      primaryStates = await backup.list({ location: 'primary' });
      if (!Array.isArray(primaryStates)) throw new TypeError('E_STORAGE_INVALID_INPUT');
    } catch (error) {
      primaryStates = null;
      primaryText = errorText(error);
    }
    secondaryStates = null;
    if (isSecondaryOn()) {
      try {
        secondaryStates = await backup.list({ location: 'secondary' });
        if (!Array.isArray(secondaryStates)) throw new TypeError('E_STORAGE_INVALID_INPUT');
      } catch (error) {
        secondaryStates = null;
        secondaryText = errorText(error);
      }
    }
  }
  async function loadLegacyList() {
    const items = await backup.legacyInventory();
    if (!Array.isArray(items)) throw new TypeError('E_STORAGE_INVALID_INPUT');
    legacyItems = items;
    // W7-BackupRecovery (M7, P-17): a take-over from an earlier session is known from the inventory (`transfer.legacyId`), so saving the
    // original and the clean-up stay available after a restart.
    for (const item of items) {
      const legacyId = item?.transfer?.legacyId;
      if (typeof legacyId === 'string' && legacyId && !converted.has(item.id))
        converted.set(item.id, { legacyId, status: 'already' });
    }
  }

  async function render() {
    if (disposed) return;
    const seq = ++renderSeq;
    root.replaceChildren(
      runPanel,
      el('p', 'backup-panel-helper', tr('Sicherungen werden geladen …', 'Loading backups …'))
    );
    await loadAll();
    if (disposed || seq !== renderSeq) return;
    paint();
  }

  // ---- page -------------------------------------------------------------------------------------------------------

  function paint() {
    controls.length = 0;
    errorLine = el('p', 'backup-panel-error');
    errorLine.setAttribute('role', 'alert');
    root.replaceChildren(
      runPanel,
      errorLine,
      statusSection(),
      backupNowSection(),
      restoreSection(),
      locationSection('primary'),
      ...(isSecondaryOn() ? [locationSection('secondary')] : []),
      legacySection()
    );
    paintErrorLine();
    paintRun();
    refreshBusy();
  }

  // W7-BackupRecovery: last complete state and count from backup.status(); an unfinished attempt is shown apart and never as a success.
  function statusSection() {
    const box = el('section', 'backup-panel-section');
    box.append(el('h3', 'backup-panel-heading', tr('Stand der Sicherungen', 'Backup status')));
    if (statusText) {
      box.append(errorNode(statusText));
      return box;
    }
    if (!status || typeof status !== 'object') return box;
    const primary = status.primary && typeof status.primary === 'object' ? status.primary : null;
    const last = moment(primary?.last?.createdAt);
    box.append(
      el(
        'p',
        'backup-panel-helper',
        last
          ? `${tr('Letzte vollständige Sicherung', 'Last complete backup')}: ${last}`
          : tr('Noch keine vollständige Sicherung.', 'No complete backup yet.')
      )
    );
    box.append(
      el('p', 'backup-panel-helper', `${tr('Vollständige Stände', 'Complete states')}: ${countText(primary?.count)}`)
    );
    if (primary?.lastIncomplete && typeof primary.lastIncomplete === 'object')
      box.append(incompleteBox(primary.lastIncomplete));
    return box;
  }
  function incompleteBox(attempt) {
    const box = el('div', 'backup-panel-incomplete');
    box.setAttribute('role', 'status');
    const when = moment(attempt.createdAt);
    box.append(
      el(
        'strong',
        '',
        `${tr('Letzter Sicherungsversuch unvollständig', 'Last backup attempt incomplete')}${when ? `: ${when}` : ''}`
      )
    );
    box.append(...areasNodes(Array.isArray(attempt.incomplete) ? attempt.incomplete : []));
    return box;
  }

  function backupNowSection() {
    const box = el('section', 'backup-panel-section');
    box.append(el('h3', 'backup-panel-heading', tr('Jetzt sichern', 'Back up now')));
    box.append(
      el(
        'p',
        'backup-panel-helper',
        tr(
          'Gesichert wird der zuletzt gespeicherte Stand des geöffneten Projekts.',
          'The last saved state of the open project is backed up.'
        )
      )
    );
    const row = el('div', 'backup-panel-actions');
    row.append(
      control('button', 'primary-button backup-panel-run-now', tr('Jetzt sichern', 'Back up now'), () => runNow())
    );
    box.append(row);
    if (noteText) box.append(noteNode(noteText));
    return box;
  }
  // W7-BackupRecovery: the result of one engine run in plain words; a pending second copy names its reason.
  function runNowText(result) {
    const state = result?.status;
    let text;
    if (state === 'published') text = tr('Sicherung erstellt.', 'Backup created.');
    else if (state === 'unchanged')
      text = tr(
        'Seit der letzten vollständigen Sicherung gibt es keine Änderungen.',
        'There have been no changes since the last complete backup.'
      );
    else if (state === 'incomplete')
      text = tr(
        'Die Sicherung ist unvollständig. Die vollständigen Sicherungen bleiben unverändert erhalten.',
        'The backup is incomplete. The complete backups remain unchanged.'
      );
    else if (state === 'failed')
      text = [tr('Die Sicherung ist fehlgeschlagen.', 'The backup failed.'), codeText(result?.errorCode)]
        .filter(Boolean)
        .join(' ');
    else text = tr('Im Moment ist keine Sicherung möglich.', 'A backup is not possible right now.');
    if (result?.secondary?.status === 'pending') {
      text += ` ${tr('Zweitkopie ausstehend:', 'Second copy pending:')} ${SECONDARY_REASON_TEXT[result.secondary.reason]?.[lang()] ?? tr('Grund unbekannt.', 'Reason unknown.')}`;
    }
    return text;
  }

  function restoreSection() {
    const box = el('section', 'backup-panel-section');
    box.append(el('h3', 'backup-panel-heading', tr('Wiederherstellen', 'Restore')));
    box.append(
      el(
        'p',
        'backup-panel-helper',
        tr(
          '„Als Kopie“ legt den Stand als eigenes Projekt an; das geöffnete Projekt bleibt unverändert. „Ersetzen“ ersetzt das geöffnete Projekt; vorher wird automatisch eine Sicherung des aktuellen Stands angelegt.',
          '“As copy” creates the state as a separate project; the open project stays unchanged. “Replace” replaces the open project; a backup of the current state is created automatically first.'
        )
      )
    );
    const options = el('div', 'backup-panel-options');
    options.append(
      optionBox(
        'backup-panel-series',
        tr('Serienwelt aus der Sicherung übernehmen', 'Take the series world from the backup'),
        restoreSeries,
        (value) => {
          restoreSeries = value;
        }
      )
    );
    options.append(
      optionBox('backup-panel-profile', tr('Profil übernehmen', 'Take over the profile'), restoreProfile, (value) => {
        restoreProfile = value;
      })
    );
    box.append(options);
    return box;
  }
  function optionBox(className, text, checked, onChange) {
    const label = el('label', 'backup-panel-option');
    const input = control('input', className);
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked === true));
    label.append(input, el('span', '', text));
    return label;
  }

  function locationSection(location) {
    const secondary = location === 'secondary';
    const box = el('section', 'backup-panel-section backup-panel-location');
    box.dataset.location = location;
    box.append(
      el('h3', 'backup-panel-heading', secondary ? tr('Zweitkopie', 'Second copy') : tr('Hauptort', 'Main location'))
    );
    if (secondary) {
      const line = secondaryStatusNode();
      if (line) box.append(line);
    }
    const states = secondary ? secondaryStates : primaryStates;
    const text = secondary ? secondaryText : primaryText;
    if (text) {
      box.append(errorNode(text));
      return box;
    }
    if (!Array.isArray(states)) return box;
    if (!states.length) {
      box.append(
        el(
          'p',
          'backup-panel-helper',
          secondary
            ? tr('Noch keine Zweitkopie vorhanden.', 'No second copy yet.')
            : tr('Noch keine Sicherungen an diesem Ort.', 'No backups at this location yet.')
        )
      );
      return box;
    }
    const list = el('ul', 'backup-panel-list');
    for (const entry of newestFirst(states).slice(0, MAX_LISTED)) list.append(stateItem(entry, location));
    if (states.length > MAX_LISTED)
      list.append(
        el(
          'li',
          'backup-panel-helper',
          tr(`… und ${states.length - MAX_LISTED} weitere`, `… and ${states.length - MAX_LISTED} more`)
        )
      );
    box.append(list);
    return box;
  }
  // W7-BackupRecovery: secondary.state is disabled | ok | running | pending (SCHNITTSTELLE §14a); only pending is a warning and always names its reason.
  function secondaryStatusNode() {
    const secondary = status?.secondary;
    if (!secondary || typeof secondary !== 'object') return null;
    if (secondary.state === 'pending') {
      const box = el('div', 'backup-panel-status');
      box.setAttribute('role', 'status');
      box.append(el('strong', '', tr('Zusätzliche Sicherung ausstehend', 'Additional backup pending')));
      box.append(
        el('p', '', SECONDARY_REASON_TEXT[secondary.reason]?.[lang()] ?? tr('Grund unbekannt.', 'Reason unknown.'))
      );
      const since = moment(secondary.since);
      if (since) box.append(el('p', 'backup-panel-helper', `${tr('Seit', 'Since')} ${since}`));
      const success = moment(secondary.lastSuccessAt);
      box.append(
        el(
          'p',
          'backup-panel-helper',
          success
            ? `${tr('Letzter Erfolg', 'Last success')}: ${success}`
            : tr('Letzter Erfolg: noch keiner.', 'Last success: none yet.')
        )
      );
      box.append(
        el(
          'p',
          'backup-panel-helper',
          tr(
            'Die Hauptsicherung bleibt unberührt. Die Kopie wird nachgeholt, sobald der Ort wieder erreichbar ist.',
            'The main backup is not affected. The copy is caught up once the location is reachable again.'
          )
        )
      );
      return box;
    }
    if (secondary.state === 'running')
      return noteNode(tr('Zusätzliche Sicherung läuft gerade.', 'Additional backup is running.'));
    if (secondary.state === 'ok') {
      const success = moment(secondary.lastSuccessAt);
      return el(
        'p',
        'backup-panel-helper',
        success
          ? `${tr('Zusätzliche Sicherung aktuell. Letzter Erfolg', 'Additional backup up to date. Last success')} ${success}`
          : tr('Zusätzliche Sicherung aktuell.', 'Additional backup up to date.')
      );
    }
    return null;
  }

  // A state with valid false has no state id and cannot be restored (SCHNITTSTELLE §8, backup.list).
  function stateItem(entry, location) {
    const valid = entry?.valid === true && typeof entry.stateId === 'string' && entry.stateId !== '';
    const incomplete = valid && entry.completeness === 'incomplete';
    const item = el(
      'li',
      incomplete ? 'backup-panel-item is-incomplete' : valid ? 'backup-panel-item' : 'backup-panel-item is-invalid'
    );
    item.dataset.valid = String(valid);
    item.dataset.location = location;
    if (valid) item.dataset.stateId = entry.stateId;
    item.append(el('strong', '', stateTitle(entry)));
    if (!valid) {
      item.append(
        el(
          'p',
          'backup-panel-warning',
          tr(
            'Beschädigt oder nicht lesbar. Dieser Stand lässt sich nicht wiederherstellen.',
            'Damaged or unreadable. This state cannot be restored.'
          )
        )
      );
      return item;
    }
    item.append(el('p', 'backup-panel-helper', `${tr('Anlass', 'Reason')}: ${reasonText(entry.reason)}`));
    if (entry.kind === 'legacy-import') item.append(el('p', 'backup-panel-helper', LEGACY_IMPORT_TEXT[lang()]));
    item.append(completenessNode(entry));
    if (incomplete) item.append(...attemptAreas(entry));
    item.append(restoreBlock(entry, incomplete, location));
    return item;
  }
  function completenessNode(entry) {
    const line = el('p', 'backup-panel-helper');
    if (entry.completeness === 'complete') {
      line.textContent = `${tr('Vollständigkeit', 'Completeness')}: ${tr('vollständig', 'complete')}`;
    } else if (entry.completeness === 'incomplete') {
      line.append(`${tr('Vollständigkeit', 'Completeness')}: `);
      line.append(el('span', 'backup-panel-badge is-warning', tr('Unvollständig', 'Incomplete')));
    } else {
      line.textContent = `${tr('Vollständigkeit', 'Completeness')}: ${tr('unbekannt', 'unknown')}`;
    }
    return line;
  }
  // Areas and reasons are known for the newest unfinished attempt only (status.primary.lastIncomplete); older states say so.
  function attemptAreas(entry) {
    const attempt = status?.primary?.lastIncomplete;
    if (attempt && typeof attempt === 'object' && attempt.createdAt === entry.createdAt) {
      return areasNodes(Array.isArray(attempt.incomplete) ? attempt.incomplete : []);
    }
    return [
      el(
        'p',
        'backup-panel-helper',
        tr(
          'Die fehlenden Bereiche sind nur für den letzten Sicherungsversuch bekannt.',
          'The missing areas are known only for the last backup attempt.'
        )
      ),
    ];
  }

  function restoreBlock(entry, incomplete, location) {
    const box = el('div', 'backup-panel-restore');
    if (incomplete)
      box.append(
        el(
          'p',
          'backup-panel-warning',
          tr(
            'Dieser Stand ist unvollständig. Er lässt sich wiederherstellen; die fehlenden Bereiche nennt das Ergebnis.',
            'This state is incomplete. It can be restored; the result names the missing areas.'
          )
        )
      );
    const actions = el('div', 'backup-panel-actions');
    if (conversionChoice?.key === keyOf(location,entry.stateId)) {
      const {plan}=conversionChoice;
      box.append(el('strong','',tr('Alte Projektversion erkannt','Older project format detected')),
        el('p','backup-panel-helper',tr(
          `Projektformat ${plan.sourceSchema} → ${plan.targetSchema}. Draftbound sichert diesen Stand als „pre-conversion“ und stellt ihn als geschützte Kopie wieder her.`,
          `Project format ${plan.sourceSchema} → ${plan.targetSchema}. Draftbound will back up this state as “pre-conversion” and restore it as a protected copy.`)));
      const dismiss=()=>{conversionChoice=null;paint();};
      const safe=control('button','quiet-button backup-conversion-cancel',tr('Abbrechen','Cancel'),dismiss);
      actions.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}});
      actions.append(safe,control('button','primary-button backup-conversion-accept',tr('Geschützte Kopie erstellen','Create protected copy'),()=>{
        conversionChoice=null;
        return startRestore(entry,'copy',{location,conversionPlanToken:plan.planToken});
      }));
      queueMicrotask(()=>safe.focus?.());
    } else if (replaceFor === keyOf(location, entry.stateId)) {
      box.append(
        el(
          'p',
          'backup-panel-helper',
          tr(
            'Vor dem Ersetzen wird automatisch eine vollständige Sicherung des aktuellen Stands angelegt. Danach wird das geöffnete Projekt durch diesen Stand ersetzt.',
            'Before replacing, a complete backup of the current state is created automatically. The open project is then replaced by this state.'
          )
        )
      );
      actions.append(
        control('button', 'primary-button backup-panel-replace-confirm', tr('Ersetzen', 'Replace'), () =>
          confirmReplace(entry, location)
        ),
        control('button', 'quiet-button backup-panel-replace-cancel', tr('Abbrechen', 'Cancel'), () => {
          replaceFor = null;
          paint();
        })
      );
    } else {
      actions.append(
        control(
          'button',
          'quiet-button backup-panel-restore-copy',
          tr('Als Kopie wiederherstellen', 'Restore as copy'),
          () => chooseRestore(entry, location, 'copy')
        ),
        control('button', 'quiet-button backup-panel-restore-replace', tr('Ersetzen …', 'Replace …'), () =>
          chooseRestore(entry, location, 'replace')
        )
      );
    }
    box.append(actions);
    return box;
  }
  async function chooseRestore(entry,location,mode) {
    if(disposed || busy || runActive())return;
    if(typeof backup.inspectConversion==='function') {
      busy=true;
      clearError();
      refreshBusy();
      let plan;
      try { plan=await backup.inspectConversion({stateId:entry.stateId,location}); }
      catch(error) { showError(error); }
      finally { busy=false; refreshBusy(); }
      if(disposed || !plan)return;
      if(plan.kind!=='ready') {
        replaceFor=null;
        if(['legacy','mixed'].includes(plan.kind) && plan.planToken)conversionChoice={key:keyOf(location,entry.stateId),plan};
        else showError(new Error(plan.code??'E_STORAGE_CORRUPT'));
        paint();
        return;
      }
    }
    conversionChoice=null;
    if(mode==='replace')openReplace(entry,location);
    else await startRestore(entry,'copy',{location});
  }
  function openReplace(entry, location) {
    if (disposed || busy || runActive()) return;
    replaceFor = keyOf(location, entry.stateId);
    paint();
  }

  // ---- restore ----------------------------------------------------------------------------------------------------

  // W7-BackupRecovery: "Ersetzen" saves first, then asks the native dialog. A refused confirmation calls nothing; the token goes unchanged into backup.restore.
  async function confirmReplace(entry, location) {
    if (disposed || busy || runActive()) return;
    busy = true;
    clearError();
    refreshBusy();
    let guard = null;
    let grant = null,
      saved = false;
    try {
      saved = await saveFirst();
      if (saved) {
        guard = captureReplacementGuard?.() ?? null;
        if (!guard || guard()) grant = await confirm({ kind: 'replace-project', subject: stateSubject(entry) });
        else notify(tr('Bitte speichere deine offenen Änderungen und versuche es erneut.', 'Please save your open changes and try again.'));
      }
    } catch (error) {
      showError(error);
    }
    busy = false;
    if (!saved || !grant || typeof grant.confirmToken !== 'string' || !grant.confirmToken) {
      if (!disposed) paint();
      return;
    }
    if (guard && !guard()) {
      notify(tr('Das geöffnete Projekt hat sich geändert. Bitte starte das Ersetzen erneut.', 'The open project changed. Please start the replacement again.'));
      paint();
      return;
    }
    await startRestore(entry, 'replace', { location, confirmToken: grant.confirmToken, saved: true, guard });
  }

  // W7-BackupRecovery: one restore at a time. The listener starts before backup.restore is called, so no progress event is lost;
  // events of other jobs are ignored, and events that arrive before the job id is known are kept (bounded) and replayed.
  async function startRestore(entry, mode, { location = 'primary', confirmToken = null, conversionPlanToken, saved = false, guard = null } = {}) {
    if (disposed || busy || runActive()) return;
    if (typeof storage?.onProgress !== 'function') {
      showError(new Error('E_STORAGE_UNAVAILABLE'));
      paint();
      return;
    }
    busy = true;
    replaceFor = null;
    noteText = '';
    clearError();
    refreshBusy();
    let jobId = null;
    const early = [];
    const listen = (event) => {
      if (disposed || !event || event.kind !== 'restore') return;
      if (jobId === null) {
        early.push(event);
        if (early.length > EARLY_LIMIT) early.shift();
        return;
      }
      if (event.jobId === jobId) handleRunEvent(event);
    };
    try {
      if (!saved && !(await saveFirst())) return;
      const off = storage.onProgress(listen);
      stopListening = typeof off === 'function' ? off : null;
      const request = { location, stateId: entry.stateId, mode, restoreSeries, restoreProfile };
      if(conversionPlanToken)request.conversionPlanToken=conversionPlanToken;
      if (mode === 'replace') request.confirmToken = confirmToken;
      const started = await backup.restore(request);
      if (!started || typeof started.jobId !== 'string' || !started.jobId)
        throw new TypeError('E_STORAGE_INVALID_INPUT');
      jobId = started.jobId;
      runJob = jobId;
      runEvent = null;
      runMode = mode;
      runReplacementGuard = guard;
      runProfileRequested = restoreProfile;
      runSettled = false;
      runResult = null;
      runResultText = '';
      runReloaded = false;
      runProfileSyncFailed = false;
      for (const event of early.splice(0)) if (event.jobId === jobId) handleRunEvent(event);
      // W7-BackupRecovery (M7, P-17): the final event can be lost when it came before the job id and more than EARLY_LIMIT events
      // followed it; the result of the job is then read once and ends the run (the IPC keeps it until the app closes).
      if (!isFinal(runEvent)) {
        const known = jobId;
        Promise.resolve()
          .then(() => backup.result(known))
          .then(
            (result) => {
              if (
                disposed ||
                runJob !== known ||
                isFinal(runEvent) ||
                !result ||
                !['completed', 'failed', 'cancelled'].includes(result.state)
              )
                return;
              handleRunEvent({
                jobId: known,
                kind: 'restore',
                state: result.state,
                phase: result.state,
                ...(typeof result.errorCode === 'string' ? { errorCode: result.errorCode } : {}),
              });
            },
            () => {}
          );
      }
    } catch (error) {
      stopListeningNow();
      showError(error);
    } finally {
      busy = false;
      if (!disposed) paint();
    }
  }

  function handleRunEvent(event) {
    if (disposed || !runJob || event?.jobId !== runJob || isFinal(runEvent)) return;
    runEvent = event;
    paintRun();
    if (isFinal(event)) {
      stopListeningNow();
      finishRun(event);
    }
  }
  // W7-BackupRecovery: the result comes from backup.result(jobId). A copy never switches the project; a replacement reloads it (onProjectReplaced).
  async function finishRun(event) {
    const jobId = runJob;
    let result = null,
      readError = null;
    try {
      result = await backup.result(jobId);
    } catch (error) {
      readError = error;
    }
    if (disposed || runJob !== jobId) return;
    runResult = result && typeof result === 'object' ? result : null;
    runResultText = readError ? errorText(readError) : '';
    if (
      event.state === 'completed' &&
      runResult?.state === 'completed' &&
      runMode === 'replace' &&
      typeof onProjectReplaced === 'function'
    ) {
      try {
        runReloaded = (await onProjectReplaced(runReplacementGuard)) === true;
      } catch {
        runReloaded = false;
      }
    }
    if (
      event.state === 'completed' &&
      runResult?.state === 'completed' &&
      runProfileRequested &&
      runResult.profileApplied === true &&
      typeof onProfileApplied === 'function'
    ) {
      try {
        await onProfileApplied();
      } catch {
        // Profile data is already committed; a renderer refresh failure must not turn the restore into a failure.
        runProfileSyncFailed = true;
      }
    }
    runSettled = true;
    await render();
  }
  function dismissRun() {
    if (disposed || !runSettled) return;
    runJob = null;
    runEvent = null;
    runMode = null;
    runReplacementGuard = null;
    runProfileRequested = false;
    runResult = null;
    runResultText = '';
    runReloaded = false;
    runProfileSyncFailed = false;
    paint();
  }
  function countsText(event) {
    const of = tr('von', 'of');
    const bytes =
      Number.isSafeInteger(event.bytesDone) && event.bytesDone >= 0
        ? `${formatBytes(event.bytesDone, lang())}${Number.isSafeInteger(event.bytesTotal) && event.bytesTotal > 0 ? ` ${of} ${formatBytes(event.bytesTotal, lang())}` : ''}`
        : '';
    const items =
      Number.isSafeInteger(event.itemsDone) && event.itemsDone >= 0
        ? `${event.itemsDone}${Number.isSafeInteger(event.itemsTotal) && event.itemsTotal > 0 ? ` ${of} ${event.itemsTotal}` : ''} ${tr('Schritte', 'steps')}`
        : '';
    return [bytes, items].filter(Boolean).join(' · ');
  }
  function paintRun() {
    if (!runJob) {
      runPanel.replaceChildren();
      return;
    }
    const wrap = el('div', 'backup-panel-run-body');
    if (!runSettled) {
      let text = tr('Wiederherstellung wird vorbereitet …', 'Preparing the restore …');
      if (isFinal(runEvent)) text = tr('Das Ergebnis wird gelesen …', 'Reading the result …');
      else if (runEvent) text = tr('Wiederherstellung läuft …', 'Restore in progress …');
      const line = el('p', 'backup-panel-progress', text);
      line.setAttribute('role', 'status');
      line.setAttribute('aria-live', 'polite');
      wrap.append(line);
      if (runEvent && !isFinal(runEvent)) {
        const meter = el('progress', 'backup-panel-meter');
        meter.max = 1;
        if (Number.isSafeInteger(runEvent.bytesTotal) && runEvent.bytesTotal > 0) {
          meter.max = runEvent.bytesTotal;
          meter.value = Math.min(
            Number.isSafeInteger(runEvent.bytesDone) ? runEvent.bytesDone : 0,
            runEvent.bytesTotal
          );
        }
        wrap.append(meter);
        const counts = countsText(runEvent);
        if (counts) wrap.append(el('p', 'backup-panel-counts', counts));
      }
    } else {
      wrap.append(finalNode());
      const dismiss = el('button', 'quiet-button backup-panel-dismiss', tr('Ausblenden', 'Dismiss'));
      dismiss.type = 'button';
      dismiss.addEventListener('click', () => dismissRun());
      wrap.append(dismiss);
    }
    runPanel.replaceChildren(wrap);
  }
  function finalNode() {
    const box = el('div', 'backup-panel-result-box');
    const ok = restoreOk();
    const cancelled = runEvent?.state === 'cancelled' || runResult?.state === 'cancelled';
    let headline;
    if (!runResult)
      headline = tr(
        'Das Ergebnis der Wiederherstellung ist nicht verfügbar.',
        'The result of the restore is not available.'
      );
    else if (ok)
      headline =
        runMode === 'replace'
          ? tr('Das Projekt wurde ersetzt.', 'The project was replaced.')
          : tr('Als Kopie wiederhergestellt.', 'Restored as a copy.');
    else if (cancelled) headline = tr('Die Wiederherstellung wurde abgebrochen.', 'The restore was cancelled.');
    else headline = tr('Die Wiederherstellung ist fehlgeschlagen.', 'The restore failed.');
    const head = el('p', 'backup-panel-result', headline);
    head.setAttribute('role', 'status');
    box.append(head);
    const details = [];
    const code = runResult?.errorCode ?? runEvent?.errorCode;
    if (!ok && runResult?.reason === 'modular-conversion-required') details.push(tr(
      'Aktiviere zuerst die modulare Speicherung in den Romaneinstellungen oder stelle das Buch als Kopie wieder her.',
      'First enable modular storage in project settings or restore this book as a copy.'));
    else if (!ok && codeText(code)) details.push(codeText(code));
    if (ok && runMode === 'replace') {
      if (runResult.safetyBackupId)
        details.push(
          tr(
            'Vor dem Ersetzen wurde automatisch eine Sicherung angelegt.',
            'A backup was created automatically before the replacement.'
          )
        );
      details.push(
        runReloaded
          ? tr('Das Projekt wurde neu geladen.', 'The project was reloaded.')
          : tr('Bitte öffne das Projekt erneut.', 'Please open the project again.')
      );
    }
    if (ok && runMode === 'copy') {
      if (runResult.projectId) details.push(`${tr('Neues Projekt', 'New project')}: ${runResult.projectId}`);
      details.push(tr('Das geöffnete Projekt bleibt unverändert.', 'The open project stays unchanged.'));
    }
    if (runResult && Number.isSafeInteger(runResult.preservedSnapshots?.count))
      details.push(`${tr('Erhaltene Schnappschüsse', 'Snapshots kept')}: ${runResult.preservedSnapshots.count}`);
    if (runResult && runProfileRequested)
      details.push(
        runResult.profileApplied === true
          ? tr('Profil übernommen.', 'Profile applied.')
          : tr('Profil nicht übernommen.', 'Profile not applied.')
      );
    if (runProfileSyncFailed)
      details.push(
        tr(
          'Das Profil wurde gespeichert, aber die Anzeige konnte nicht aktualisiert werden. Bitte starte Draftbound bei Bedarf neu.',
          'The profile was saved, but the display could not be updated. Restart Draftbound if needed.'
        )
      );
    for (const line of details) box.append(el('p', 'backup-panel-helper', line));
    const missing = Array.isArray(runResult?.missingAreas) ? runResult.missingAreas : [];
    if (missing.length) box.append(...areasNodes(missing));
    if (!runResult && runResultText) box.append(errorNode(runResultText));
    return box;
  }
  function stopListeningNow() {
    const off = stopListening;
    stopListening = null;
    if (typeof off === 'function') off();
  }

  // ---- actions ----------------------------------------------------------------------------------------------------

  // W7-BackupRecovery: "Jetzt sichern" runs the engine once and reports what happened (published, unchanged, incomplete, failed or disabled).
  function runNow() {
    return withBusy(async () => {
      noteText = '';
      const result = await backup.runNow();
      noteText = runNowText(result);
      await loadAll();
    });
  }

  function legacySection() {
    const box = el('section', 'backup-panel-section backup-panel-legacy');
    box.append(el('h3', 'backup-panel-heading', tr('Alte Sicherungen', 'Old backups')));
    box.append(
      el(
        'p',
        'backup-panel-helper',
        tr(
          'Alte JSON-Sicherungen aus früheren Versionen. „Übernehmen“ kopiert eine Sicherung in die Sicherungen; das Original bleibt unverändert. „Bereinigen“ entfernt das Original erst nach einer erfolgreichen Übernahme und nur nach Bestätigung.',
          'Old JSON backups from earlier versions. “Take over” copies a backup into the backups; the original stays unchanged. “Clean up” removes the original only after a successful take-over and only after a confirmation.'
        )
      )
    );
    box.append(
      control(
        'button',
        'quiet-button backup-panel-legacy-scan',
        Array.isArray(legacyItems)
          ? tr('Liste aktualisieren', 'Refresh list')
          : tr('Alte Sicherungen suchen', 'Search old backups'),
        () => scanLegacy()
      )
    );
    if (legacyNote) box.append(noteNode(legacyNote));
    if (Array.isArray(legacyItems)) {
      if (!legacyItems.length) {
        box.append(el('p', 'backup-panel-helper', tr('Keine alten Sicherungen gefunden.', 'No old backups found.')));
      } else {
        const list = el('ul', 'backup-panel-list');
        for (const item of legacyItems.slice(0, MAX_LISTED)) list.append(legacyEntry(item));
        if (legacyItems.length > MAX_LISTED)
          list.append(
            el(
              'li',
              'backup-panel-helper',
              tr(`… und ${legacyItems.length - MAX_LISTED} weitere`, `… and ${legacyItems.length - MAX_LISTED} more`)
            )
          );
        box.append(list);
      }
    }
    return box;
  }
  function legacyEntry(item) {
    const transferable = item?.valid === true && item.kind === 'legacy-json-backup';
    const done = converted.get(item?.id);
    const node = el('li', 'backup-panel-item');
    node.dataset.inventoryId = String(item?.id ?? '');
    node.append(
      el('strong', '', typeof item?.title === 'string' && item.title ? item.title : tr('Ohne Titel', 'Untitled'))
    );
    const when = moment(item?.mtime) ?? tr('Zeitpunkt unbekannt', 'Time unknown');
    const size =
      Number.isSafeInteger(item?.size) && item.size >= 0
        ? formatBytes(item.size, lang())
        : tr('Größe unbekannt', 'Size unknown');
    node.append(el('p', 'backup-panel-helper', `${when} · ${size}`));
    node.append(el('p', 'backup-panel-helper', legacyStatusText(item, transferable, done)));
    const actions = el('div', 'backup-panel-actions');
    if (done) {
      if (done.legacyId)
        actions.append(
          control(
            'button',
            'quiet-button backup-panel-legacy-export',
            tr('Original speichern …', 'Save original …'),
            () => exportLegacy(item)
          )
        );
      actions.append(
        control('button', 'quiet-button backup-panel-legacy-cleanup', tr('Bereinigen …', 'Clean up …'), () =>
          cleanupLegacy(item)
        )
      );
    } else if (transferable) {
      actions.append(
        control('button', 'primary-button backup-panel-legacy-convert', tr('Übernehmen …', 'Take over …'), () =>
          convertLegacy(item)
        )
      );
    }
    node.append(actions);
    return node;
  }
  function legacyStatusText(item, transferable, done) {
    if (done) {
      return done.status === 'already'
        ? tr(
            'Bereits übernommen. Das Original kann bereinigt werden.',
            'Already taken over. The original can be cleaned up.'
          )
        : tr(
            'Übernommen. Das Original kann gespeichert oder bereinigt werden.',
            'Taken over. The original can be saved or cleaned up.'
          );
    }
    if (transferable) return tr('Kann übernommen werden.', 'Can be taken over.');
    if (item?.valid === true && item.kind === 'legacy-json-previous')
      return tr(
        'Vorheriger Stand: wird nicht als Sicherung übernommen.',
        'Previous state: not taken over as a backup.'
      );
    return [tr('Kann nicht übernommen werden.', 'Cannot be taken over.'), codeText(item?.reason)]
      .filter(Boolean)
      .join(' ');
  }
  function scanLegacy() {
    return withBusy(async () => {
      legacyNote = '';
      await loadLegacyList();
    });
  }
  // W7-BackupRecovery: the take-over needs its own confirmation; a refused confirmation changes nothing.
  function convertLegacy(item) {
    return withBusy(async () => {
      legacyNote = '';
      const grant = await confirm({ kind: 'legacy-convert', subject: legacySubject(item) });
      if (!grant || typeof grant.confirmToken !== 'string' || !grant.confirmToken) return;
      const result = await backup.legacyConvert({ id: item.id, confirmToken: grant.confirmToken });
      const already = result?.status === 'already';
      converted.set(item.id, {
        legacyId: typeof result?.legacyId === 'string' ? result.legacyId : null,
        status: already ? 'already' : 'transferred',
      });
      const missing = Array.isArray(result?.incomplete) ? result.incomplete : [];
      const done = already ? tr('Bereits übernommen', 'Already taken over') : tr('Übernommen', 'Taken over');
      legacyNote = missing.length
        ? `${done}, ${tr('aber unvollständig', 'but incomplete')}: ${missing.slice(0, MAX_LISTED).map(incompleteItemText).join('; ')}`
        : `${done}. ${tr('Das Original ist unverändert.', 'The original is unchanged.')}`;
      await loadLegacyList();
    });
  }
  // W7-BackupRecovery: the original is removed only after a successful take-over in this panel and after a second confirmation.
  function cleanupLegacy(item) {
    return withBusy(async () => {
      if (!converted.has(item.id)) return;
      legacyNote = '';
      const grant = await confirm({ kind: 'legacy-cleanup', subject: legacySubject(item) });
      if (!grant || typeof grant.confirmToken !== 'string' || !grant.confirmToken) return;
      await backup.legacyCleanup({ id: item.id, confirmToken: grant.confirmToken });
      converted.delete(item.id);
      legacyNote = tr(
        'Das Original wurde entfernt. Die übernommene Sicherung bleibt erhalten.',
        'The original was removed. The taken-over backup remains.'
      );
      await loadLegacyList();
    });
  }
  // W7-BackupRecovery: the original is written only to the file the user chooses in the native save dialog (null = cancelled).
  function exportLegacy(item) {
    return withBusy(async () => {
      const done = converted.get(item.id);
      if (!done?.legacyId) return;
      legacyNote = '';
      const saved = await backup.legacyExport({
        projectId: item.projectId,
        legacyId: done.legacyId,
        location: item.location,
      });
      legacyNote = saved ? tr('Original gespeichert.', 'Original saved.') : tr('Nichts gespeichert.', 'Nothing saved.');
      await loadLegacyList();
    });
  }

  // W7-BackupRecovery: the language switch repaints from the data already loaded; a running restore keeps its progress.
  function onLanguage() {
    if (!disposed) paint();
  }
  if (typeof win?.addEventListener === 'function') {
    win.addEventListener('draftbound-language', onLanguage);
    unsubscribeLanguage = () => win.removeEventListener?.('draftbound-language', onLanguage);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopListeningNow();
    unsubscribeLanguage?.();
    root.remove();
  }

  return { render, dispose };
}
