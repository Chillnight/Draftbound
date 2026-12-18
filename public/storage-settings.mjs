// W7-BackupRecovery: storage locations, second copies and location changes (R-20, R-32, R-34, R-50, R-53, R-54, R-61).
// Uses only storage.*, backup.status() and the lock dialog (SCHNITTSTELLEN §13, §14a). Paths come from the main-process dialog; this module never builds or guesses paths.
// Every location change runs chooseFolder -> planChange -> one of three choices -> applyChange. setSecondary only switches the second copies on or off.
// The move plan asks in a modal (openModal); afterwards the page (`host`) is put back into a fresh modal, so `host` must be a container, not the modal body itself.
// A running move shows its progress and result inside the page; while it runs or an earlier move is still open, every location change is disabled and the rest of the page stays usable.
import {
  conflictMessage,
  errorCodeOf,
  formatBytes,
  formatMoment,
  storageErrorText,
  storagePhaseText,
} from './storage-format.mjs';
import { createLockDialog, isForeignLock } from './storage-locks.mjs';
import { renderConversionBackups } from './conversion-backups.mjs';

const PLACE_TEXT = Object.freeze({
  projects: Object.freeze({
    de: ['Projektordner', 'Dort liegen deine Projekte und ihre Schnappschüsse.'],
    en: ['Project folder', 'Your projects and their snapshots are stored here.'],
  }),
  backups: Object.freeze({
    de: [
      'Hauptbackups',
      'Automatische Sicherungen, höchstens drei Stände pro Projekt. Liegen außerhalb des Projektordners.',
    ],
    en: ['Main backups', 'Automatic backups, at most three states per project. Stored outside the project folder.'],
  }),
  recovery: Object.freeze({
    de: [
      'Crash-Recovery',
      'Ungespeicherte Änderungen bis zum dauerhaften Speichern. Liegt nicht im Installationsordner.',
    ],
    en: ['Crash recovery', 'Unsaved changes until they are stored permanently. Not inside the installation folder.'],
  }),
  secondary: Object.freeze({
    de: ['Zweitkopien', 'Derselbe vollständige Stand zusätzlich an einem zweiten Ort, höchstens drei Stände.'],
    en: ['Second copies', 'The same complete state at a second location, at most three states.'],
  }),
});
const CHANGE_QUESTION = Object.freeze({
  projects: Object.freeze({ de: 'Vorhandene Projekte mitverschieben?', en: 'Move existing projects?' }),
  backups: Object.freeze({ de: 'Vorhandene Sicherungen mitverschieben?', en: 'Move existing backups?' }),
  recovery: Object.freeze({
    de: 'Vorhandene Wiederherstellungsstände mitverschieben?',
    en: 'Move existing recovery states?',
  }),
  secondary: Object.freeze({ de: 'Vorhandene Zweitkopien mitverschieben?', en: 'Move existing second copies?' }),
});
const HINT_TEXT = Object.freeze({
  'cloud-sync': Object.freeze({
    de: 'Dieser Ordner liegt in einem Cloud-Sync-Ordner (z. B. OneDrive). Sperren und Konfliktkopien können Sicherungen stören. Du kannst trotzdem fortfahren.',
    en: 'This folder is inside a cloud sync folder (for example OneDrive). File locks and conflict copies can disturb backups. You can still continue.',
  }),
  'same-drive': Object.freeze({
    de: 'Dieser Ordner liegt auf demselben Laufwerk wie der Hauptordner. Das ist erlaubt, schützt aber nicht vor einem Defekt dieses Laufwerks. Laufwerksbuchstaben zeigen nicht sicher, ob ein anderes physisches Gerät genutzt wird.',
    en: 'This folder is on the same drive as the main folder. This is allowed, but it does not protect against a failure of that drive. Drive letters do not reliably show whether a different physical device is used.',
  }),
  removable: Object.freeze({
    de: 'Dieser Ordner liegt auf einem Wechseldatenträger. Ist er nicht angeschlossen, kann nicht gesichert werden.',
    en: 'This folder is on a removable drive. Backups cannot be written while it is not connected.',
  }),
  unc: Object.freeze({
    de: 'Dieser Ordner liegt in einem Netzwerkpfad (UNC). Unterbrochene Verbindungen können Sicherungen unterbrechen.',
    en: 'This folder is on a network path (UNC). Interrupted connections can interrupt backups.',
  }),
});
const REASON_TEXT = Object.freeze({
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
// W7-BackupRecovery: areas and reasons of an incomplete backup attempt (DATENVERTRAG §3.1); unknown values are shown as they are.
const INCOMPLETE_AREA_TEXT = Object.freeze({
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
const LOCK_AREAS = Object.freeze(['projects', 'backups', 'recovery', 'secondary']);
const MAX_LISTED = 50;

const present = (...nodes) => nodes.filter(Boolean);

export function createStorageSettings({
  storage,
  backup,
  conversion,
  host,
  uiLanguage,
  openModal,
  closeModal,
  toast,
  flushProject,
  confirm,
}) {
  if (!storage || typeof storage.getSettings !== 'function')
    throw new TypeError('W7-BackupRecovery: settings need storage.getSettings.');
  if (!host || typeof openModal !== 'function' || typeof closeModal !== 'function')
    throw new TypeError('W7-BackupRecovery: settings need a host, openModal and closeModal.');
  const doc = host.ownerDocument || globalThis.document;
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
  const controls = [],
    lockButtons = [];
  const control = (tag, className, text, handler) => {
    const node = el(tag, className, text);
    if (tag === 'button') node.type = 'button';
    if (handler) node.addEventListener('click', handler);
    controls.push(node);
    return node;
  };
  const notify = (message) => {
    if (typeof toast === 'function') toast(message);
  };

  const root = el('section', 'storage-settings');
  // W7-BackupRecovery: the run panel stays in the page across repaints, so a running move never blocks the rest of the page.
  const runPanel = el('section', 'storage-run');
  let runJob = null,
    runEvent = null,
    runNote = '',
    runContext = null,
    cancellingRun = false;
  let errorLine = null,
    errorMessage = '',
    disposed = false,
    busy = false,
    applying = false,
    renderSeq = 0,
    stopListening = null;
  let migrationStep = null,
    foreignCounts = {},
    foreignErrors = {};
  const win = globalThis.window;
  let unsubscribeLanguage = null;
  host.append(root);
  // W7-BackupRecovery: the release dialog of E19; it exists only when the main process can confirm a release.
  const lockDialog =
    typeof confirm === 'function' &&
    typeof storage.listLocks === 'function' &&
    typeof storage.releaseLock === 'function'
      ? createLockDialog({
          storage,
          confirm,
          openModal,
          closeModal,
          toast: notify,
          uiLanguage,
          onClosed: () => showPage(),
        })
      : null;

  // W7-BackupRecovery: one rule for all controls; a running move, an open earlier move or a pending action disables location changes.
  function refreshBusy() {
    const off = busy || applying || runActive() || Boolean(migrationStep);
    for (const node of controls) node.disabled = off;
    const lockOff = busy || applying || runActive();
    for (const node of lockButtons) node.disabled = lockOff;
  }
  // W7-BackupRecovery: the message is kept, so the repaint that follows a failed action (paint) shows it again.
  function showError(error) {
    errorMessage = errorText(error);
    if (errorLine) {
      errorLine.textContent = errorMessage;
      errorLine.hidden = false;
    }
  }
  function clearError() {
    errorMessage = '';
    if (errorLine) {
      errorLine.textContent = '';
      errorLine.hidden = true;
    }
  }
  function pathText(info) {
    return typeof info?.path === 'string' && info.path ? info.path : tr('Pfad nicht verfügbar', 'Path not available');
  }
  function moment(iso) {
    return formatMoment(iso, Date.now(), lang());
  }
  function countText(value) {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : tr('unbekannt', 'unknown');
  }
  function sizeText(value) {
    return Number.isSafeInteger(value) && value >= 0 ? formatBytes(value, lang()) : tr('unbekannt', 'unknown');
  }
  // W7-BackupRecovery: fail closed; a plan without a readable expiry counts as expired.
  function planExpired(plan) {
    const until = Date.parse(plan?.expiresAt);
    return !Number.isFinite(until) || Date.now() >= until;
  }
  function planExpiredText() {
    return tr('Der Plan ist abgelaufen. Wähle den Ordner erneut.', 'The plan has expired. Choose the folder again.');
  }
  function errorText(error) {
    const code = errorCodeOf(error);
    if (code === 'E_STORAGE_BUSY' && /E_STORAGE_BUSY: project-open$/.test(error?.message || ''))
      return tr('Schließe zuerst das geöffnete Projekt. Danach kannst du den Projektordner ändern.', 'Close the open project first. Then you can change the project folder.');
    return code ? `${storageErrorText(code, lang())} (${code})` : storageErrorText(null, lang());
  }
  // W7-BackupRecovery: an applyChange conflict means "expired" only when the main process says so (SCHNITTSTELLEN §14a); an unknown plan counts as expired.
  function planExpiredFailure(error) {
    const code = errorCodeOf(error);
    if (code === 'E_STORAGE_NOT_FOUND') return true;
    return (
      code === 'E_STORAGE_CONFLICT' &&
      (error?.detail?.reason === 'plan-expired' || /plan-expired/.test(String(error?.message ?? '')))
    );
  }

  // W7-BackupRecovery: the page is shown again after a flow; `host` carries the overview too, so it is re-attached as a whole.
  function showPage() {
    if (disposed) return;
    const body = openModal(tr('Speicher & Sicherungen', 'Storage & backups'));
    if (body !== host) body.replaceChildren(host);
    render();
  }

  // W7-BackupRecovery: R-53 gate; a move never starts with unsaved changes (flushProject must resolve to true).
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
          'Bitte speichere zuerst dein Projekt. Der Umzug wurde nicht gestartet.',
          'Please save your project first. The move was not started.'
        )
      );
    return saved;
  }

  async function render() {
    if (disposed) return;
    const seq = ++renderSeq;
    controls.length = 0;
    lockButtons.length = 0;
    // W7-BackupRecovery: the run panel is kept while the page reloads, so progress never disappears on a repaint.
    root.replaceChildren(
      runPanel,
      el('p', 'helper', tr('Speicherorte werden geladen …', 'Loading storage locations …'))
    );
    let settings,
      status = null,
      conversionBackups = null;
    try {
      settings = await storage.getSettings();
    } catch (error) {
      if (!disposed && seq === renderSeq) {
        root.replaceChildren(runPanel);
        errorLine = el('p', 'storage-error');
        errorLine.setAttribute('role', 'alert');
        root.append(errorLine);
        showError(error);
      }
      return;
    }
    try {
      status = backup && typeof backup.status === 'function' ? await backup.status() : null;
    } catch {
      status = null;
    }
    try {
      conversionBackups = await renderConversionBackups({
        document: doc,
        conversion,
        uiLanguage: lang,
        toast: notify,
        onRestored: async () => render(),
      });
    } catch {
      conversionBackups = null;
    }
    if (disposed || seq !== renderSeq) return;
    const foreign = await readForeignLocks(settings);
    if (disposed || seq !== renderSeq) return;
    foreignCounts = foreign.counts;
    foreignErrors = foreign.errors;
    // W7-BackupRecovery: an open move from an earlier run (status.migration) blocks new location changes until it is finished (DATENVERTRAG §10).
    migrationStep =
      settings?.status?.migration && typeof settings.status.migration === 'object' ? settings.status.migration : null;
    paint(settings, status, conversionBackups);
  }

  // W7-BackupRecovery: the number of foreign locks as the main process reports it (status.foreignLocks); 0 when absent or invalid.
  function foreignTotal(settings) {
    const value = settings?.status?.foreignLocks;
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
  // W7-BackupRecovery: the total is shown once above the locations; the locations with foreign locks name their own count.
  function foreignTotalNode(settings) {
    const total = foreignTotal(settings);
    if (!total) return null;
    return el(
      'p',
      'storage-foreign',
      tr(
        `Ort wird von einem anderen Rechner gelesen. Fremde Sperren insgesamt: ${total}.`,
        `This location is read by another computer. Foreign locks in total: ${total}.`
      )
    );
  }
  // W7-BackupRecovery: the listing per location runs only when the main process reports foreign locks (status.foreignLocks).
  async function readForeignLocks(settings) {
    const counts = {},
      errors = {};
    if (!foreignTotal(settings) || typeof storage.listLocks !== 'function') return { counts, errors };
    for (const area of LOCK_AREAS) {
      // A second copy without a target is no location, so it is not listed.
      if (area === 'secondary' && !(typeof settings?.secondary?.path === 'string' && settings.secondary.path !== ''))
        continue;
      try {
        const locks = await storage.listLocks({ area });
        counts[area] = Array.isArray(locks) ? locks.filter(isForeignLock).length : 0;
      } catch (error) {
        errors[area] = errorText(error);
      }
    }
    return { counts, errors };
  }

  function hintsFor(settings, area) {
    return Array.isArray(settings?.hints) ? settings.hints.filter((hint) => hint?.area === area) : [];
  }
  function hintNode(hint) {
    const text = HINT_TEXT[hint?.code]?.[lang()] ?? tr(`Hinweis: ${hint?.code}`, `Note: ${hint?.code}`);
    const node = el('p', 'storage-hint', text);
    node.dataset.hint = String(hint?.code ?? '');
    return node;
  }

  // W7-BackupRecovery: a location read by another computer; the release dialog is offered only where a foreign lock was listed.
  function foreignNode(area) {
    if (foreignErrors[area]) {
      const line = el('p', 'storage-error', foreignErrors[area]);
      line.setAttribute('role', 'alert');
      return line;
    }
    const count = foreignCounts[area];
    if (!(count > 0)) return null;
    const box = el('div', 'storage-foreign-box');
    box.append(
      el(
        'p',
        'storage-foreign',
        `${tr('Ort wird von einem anderen Rechner gelesen', 'This location is read by another computer')} (${count} ${count === 1 ? tr('fremde Sperre', 'foreign lock') : tr('fremde Sperren', 'foreign locks')}).`
      ),
      lockButton(area)
    );
    return box;
  }
  function lockButton(area) {
    const button = el('button', 'quiet-button storage-lock-open', tr('Sperre aufheben …', 'Release lock …'));
    button.type = 'button';
    button.addEventListener('click', () => openLocks(area));
    lockButtons.push(button);
    return button;
  }
  function openLocks(area) {
    if (disposed || !lockDialog) return;
    lockDialog.open(area).catch((error) => {
      if (!disposed) showError(error);
    });
  }

  // W7-BackupRecovery: the last complete state and the number of complete states; an incomplete attempt is shown apart and never as a success (SCHNITTSTELLEN §14a).
  function primaryBlock(primary) {
    if (!primary || typeof primary !== 'object') return null;
    const box = el('div', 'storage-primary');
    const last = moment(primary.last?.createdAt);
    box.append(
      el(
        'p',
        'helper',
        last
          ? `${tr('Letzte vollständige Sicherung', 'Last complete backup')}: ${last}`
          : tr('Noch keine vollständige Sicherung.', 'No complete backup yet.')
      )
    );
    box.append(el('p', 'helper', `${tr('Vollständige Stände', 'Complete states')}: ${countText(primary.count)}`));
    if (primary.lastIncomplete && typeof primary.lastIncomplete === 'object')
      box.append(incompleteBlock(primary.lastIncomplete));
    return box;
  }
  function incompleteBlock(incomplete) {
    const box = el('div', 'storage-incomplete');
    box.setAttribute('role', 'status');
    const when = moment(incomplete.createdAt);
    box.append(
      el(
        'strong',
        '',
        `${tr('Letzter Sicherungsversuch unvollständig', 'Last backup attempt incomplete')}${when ? `: ${when}` : ''}`
      )
    );
    const list = Array.isArray(incomplete.incomplete) ? incomplete.incomplete : [];
    if (list.length) {
      box.append(el('p', '', tr('Fehlende Bereiche:', 'Missing areas:')));
      const items = el('ul', '');
      for (const item of list.slice(0, MAX_LISTED)) items.append(el('li', '', incompleteItemText(item)));
      if (list.length > MAX_LISTED)
        items.append(
          el('li', 'helper', tr(`… und ${list.length - MAX_LISTED} weitere`, `… and ${list.length - MAX_LISTED} more`))
        );
      box.append(items);
    } else {
      box.append(el('p', 'helper', tr('Keine Einzelheiten gemeldet.', 'No details reported.')));
    }
    box.append(
      el(
        'p',
        'helper',
        tr(
          'Die drei vollständigen Sicherungen bleiben unverändert erhalten.',
          'The three complete backups remain unchanged.'
        )
      )
    );
    return box;
  }
  function incompleteItemText(item) {
    const area =
      INCOMPLETE_AREA_TEXT[item?.area]?.[lang()] ??
      (typeof item?.area === 'string' && item.area ? item.area : tr('unbekannter Bereich', 'unknown area'));
    const reason =
      INCOMPLETE_REASON_TEXT[item?.reason]?.[lang()] ??
      (typeof item?.reason === 'string' && item.reason ? item.reason : tr('unbekannter Grund', 'unknown reason'));
    const path = typeof item?.path === 'string' && item.path ? ` (${item.path})` : '';
    return `${area}${path}: ${reason}`;
  }

  function placeRow(area, settings, status) {
    const info = settings?.[area];
    const [title, note] = PLACE_TEXT[area][lang()];
    const row = el('section', 'storage-place');
    row.dataset.area = area;
    const head = el('div', 'storage-place-head', '');
    head.append(el('strong', 'storage-place-title', title));
    if (info?.isDefault === true) head.append(el('span', 'storage-badge', tr('Standard', 'Default')));
    row.append(head, el('p', 'storage-place-path', pathText(info)), el('p', 'helper storage-note', note));
    for (const hint of hintsFor(settings, area)) row.append(hintNode(hint));
    row.append(...present(area === 'backups' ? primaryBlock(status?.primary) : null, foreignNode(area)));
    row.append(control('button', 'quiet-button storage-change', tr('Ändern …', 'Change …'), () => changePlace(area)));
    return row;
  }

  // W7-BackupRecovery: R-32 status with reason and the time of the last success; the main backup and autosave are not affected.
  function statusBlock(secondary) {
    const box = el('div', 'storage-status');
    box.setAttribute('role', 'status');
    box.append(el('strong', '', tr('Zusätzliche Sicherung ausstehend', 'Additional backup pending')));
    const reason = REASON_TEXT[secondary?.reason]?.[lang()] ?? tr('Grund unbekannt.', 'Reason unknown.');
    box.append(el('p', '', reason));
    const since = moment(secondary?.since);
    if (since) box.append(el('p', 'helper', `${tr('Seit', 'Since')} ${since}`));
    const success = moment(secondary?.lastSuccessAt);
    box.append(
      el(
        'p',
        'helper',
        success
          ? `${tr('Letzter Erfolg', 'Last success')} ${success}`
          : tr('Letzter Erfolg: noch keiner.', 'Last success: none yet.')
      )
    );
    box.append(
      el(
        'p',
        'helper',
        tr(
          'Hauptbackup und automatisches Speichern bleiben unberührt. Die Kopie wird nachgeholt, sobald der Ort wieder erreichbar ist.',
          'The main backup and automatic saving are unaffected. The copy is caught up once the location is reachable again.'
        )
      )
    );
    return box;
  }
  // W7-BackupRecovery: secondary.state is one of disabled | ok | running | pending (SCHNITTSTELLEN §14a); only pending is a warning.
  function secondaryStateNode(secondary) {
    if (!secondary || typeof secondary !== 'object') return null;
    if (secondary.state === 'pending') return statusBlock(secondary);
    if (secondary.state === 'running') {
      const line = el(
        'p',
        'storage-running',
        tr('Zusätzliche Sicherung läuft gerade.', 'Additional backup is running.')
      );
      line.setAttribute('role', 'status');
      return line;
    }
    if (secondary.state === 'ok') {
      const success = moment(secondary.lastSuccessAt);
      return el(
        'p',
        'helper storage-running',
        success
          ? `${tr('Zusätzliche Sicherung aktuell. Letzter Erfolg', 'Additional backup up to date. Last success')} ${success}`
          : tr('Zusätzliche Sicherung aktuell.', 'Additional backup up to date.')
      );
    }
    return null;
  }

  function secondaryRow(settings, status) {
    const secondary =
      settings?.secondary && typeof settings.secondary === 'object'
        ? settings.secondary
        : { enabled: false, path: null };
    const [title, note] = PLACE_TEXT.secondary[lang()];
    const enabled = secondary.enabled === true;
    const hasPath = typeof secondary.path === 'string' && secondary.path !== '';
    const row = el('section', 'storage-place storage-secondary');
    row.dataset.area = 'secondary';
    const head = el('div', 'storage-place-head', '');
    head.append(el('strong', 'storage-place-title', title));
    const label = el('label', 'storage-switch');
    const checkbox = control('input', 'storage-secondary-toggle', undefined, null);
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    checkbox.dataset.setting = 'secondary-enabled';
    checkbox.addEventListener('change', () => toggleSecondary(checkbox.checked, hasPath));
    label.append(checkbox, el('span', '', tr('Doppelte Backups aktivieren', 'Enable double backups')));
    head.append(label);
    row.append(head);
    row.append(
      el(
        'p',
        'storage-place-path',
        hasPath
          ? secondary.path
          : tr('Kein Ziel gewählt. Zweitkopien sind aus.', 'No target chosen. Second copies are off.')
      )
    );
    row.append(el('p', 'helper storage-note', note));
    row.append(
      el(
        'p',
        'helper storage-note',
        tr(
          'Empfehlung: ein anderes physisches Laufwerk. Derselbe Datenträger ist erlaubt.',
          'Recommended: a different physical drive. The same drive is allowed.'
        )
      )
    );
    if (!enabled && hasPath)
      row.append(
        el(
          'p',
          'helper storage-note storage-off-note',
          tr('Vorhandene Zweitkopien bleiben erhalten.', 'Existing second copies are kept.')
        )
      );
    for (const hint of hintsFor(settings, 'secondary')) row.append(hintNode(hint));
    row.append(
      ...present(secondaryStateNode(settings?.status?.secondary ?? status?.secondary), foreignNode('secondary'))
    );
    if (hasPath)
      row.append(
        control('button', 'quiet-button storage-change', tr('Zielordner ändern …', 'Change target folder …'), () =>
          changePlace('secondary')
        )
      );
    return row;
  }

  function migrationNotice(step) {
    const box = el('div', 'storage-status');
    box.setAttribute('role', 'status');
    const area = PLACE_TEXT[step.area]?.[lang()]?.[0] ?? (typeof step.area === 'string' ? step.area : '');
    const phase = storagePhaseText(step.step, lang());
    box.append(el('strong', '', tr('Ein Umzug ist noch offen', 'A move is still open')));
    const details = [
      area ? `${tr('Bereich', 'Area')}: ${area}.` : '',
      phase ? `${tr('Schritt', 'Step')}: ${phase}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (details) box.append(el('p', '', details));
    box.append(
      el(
        'p',
        'helper',
        tr(
          'Neue Ortswechsel sind erst möglich, wenn der offene Umzug abgeschlossen ist.',
          'New location changes are possible only after the open move is finished.'
        )
      )
    );
    return box;
  }

  function paint(settings, status, conversionBackups) {
    errorLine = el('p', 'storage-error');
    errorLine.setAttribute('role', 'alert');
    errorLine.textContent = errorMessage;
    errorLine.hidden = !errorMessage;
    const rows = ['projects', 'backups', 'recovery'].map((area) => placeRow(area, settings, status));
    root.replaceChildren(
      runPanel,
      errorLine,
      el('h3', 'storage-settings-title', tr('Speicherorte', 'Storage locations')),
      el(
        'p',
        'helper',
        tr(
          'Jeder Ort zeigt den tatsächlich verwendeten Pfad. „Standard“ kennzeichnet den vorgeschlagenen Ort.',
          'Each location shows the path in use. “Default” marks the suggested location.'
        )
      ),
      ...present(foreignTotalNode(settings)),
      ...present(migrationStep ? migrationNotice(migrationStep) : null),
      ...rows,
      secondaryRow(settings, status),
      conversionBackups
    );
    paintRun();
    refreshBusy();
  }
  function runActive() {
    return Boolean(runJob) && !isFinal(runEvent);
  }

  // W7-BackupRecovery: switching on or off never changes the target. A target change, or a first target, goes through the plan and its three choices.
  async function toggleSecondary(wantEnabled, hasPath) {
    if (disposed || busy || applying || runActive() || migrationStep) {
      await render();
      return;
    }
    if (!wantEnabled) {
      await setSecondaryEnabled(false);
      return;
    }
    if (hasPath) {
      await setSecondaryEnabled(true);
      return;
    }
    // W7-BackupRecovery: switching on without a target opens the target chooser; the copies are switched on after the move has completed.
    await changePlace('secondary', { enableAfter: true });
  }
  // W7-BackupRecovery: setSecondary carries only the switch (SCHNITTSTELLEN §13); switching off keeps the existing copies.
  async function setSecondaryEnabled(value) {
    if (disposed) return;
    busy = true;
    refreshBusy();
    clearError();
    try {
      await storage.setSecondary({ enabled: value });
      if (!value) notify(tr('Vorhandene Zweitkopien bleiben erhalten.', 'Existing second copies are kept.'));
    } catch (error) {
      if (!disposed) showError(error);
    } finally {
      busy = false;
      if (!disposed) await render();
    }
  }

  // W7-BackupRecovery: choose -> save -> plan; the plan dialog offers exactly three choices (move, keep, cancel). Cancelling the chooser or the save changes nothing.
  async function changePlace(area, { enableAfter = false } = {}) {
    if (disposed || busy || applying || runActive() || migrationStep) return;
    busy = true;
    refreshBusy();
    clearError();
    let plan = null;
    try {
      const picked = await storage.chooseFolder(area);
      if (picked && typeof picked.path === 'string' && picked.path && (await saveFirst()))
        plan = await storage.planChange({ area, path: picked.path });
    } catch (error) {
      if (!disposed) showError(error);
    } finally {
      busy = false;
      if (!disposed) refreshBusy();
    }
    if (disposed) return;
    if (plan) openPlan(area, plan, { enableAfter });
    else await render();
  }

  function conflictLine(conflict) {
    const code = typeof conflict?.code === 'string' ? conflict.code : '';
    const label =
      conflictMessage(code, lang()) ??
      `${tr('Unbekannter Konflikt', 'Unknown conflict')} (${code || tr('ohne Code', 'no code')})`;
    return `${label} – ${typeof conflict?.path === 'string' ? conflict.path : tr('Pfad unbekannt', 'path unknown')}`;
  }

  function openPlan(area, plan, { enableAfter = false } = {}) {
    if (!plan || typeof plan !== 'object' || typeof plan.planId !== 'string' || !plan.planId) {
      showError(new Error('E_STORAGE_INVALID_INPUT'));
      render();
      return;
    }
    const L = lang(),
      body = openModal(CHANGE_QUESTION[area][L]);
    const wrap = el('div', 'storage-plan');
    body.append(wrap);
    wrap.append(
      el('p', 'helper', `${tr('Bisher', 'Current')}: ${plan.from ?? tr('unbekannt', 'unknown')}`),
      el('p', 'helper', `${tr('Neu', 'New')}: ${plan.to ?? tr('unbekannt', 'unknown')}`)
    );
    const options = el('div', 'storage-plan-options');
    const move = plan.move && typeof plan.move === 'object' ? plan.move : null;
    const moveBox = el('section', 'storage-plan-option');
    moveBox.append(el('h3', '', tr('Mitverschieben', 'Move')));
    if (move) {
      moveBox.append(
        el(
          'p',
          '',
          `${tr('Dateien', 'Files')}: ${countText(move.files)} · ${tr('Größe', 'Size')}: ${sizeText(move.bytes)}`
        )
      );
      const conflicts = Array.isArray(move.conflicts) ? move.conflicts : [];
      moveBox.append(el('p', 'helper', tr(`Konflikte: ${conflicts.length}`, `Conflicts: ${conflicts.length}`)));
      if (conflicts.length) {
        const list = el('ul', 'storage-conflicts');
        for (const conflict of conflicts.slice(0, MAX_LISTED)) list.append(el('li', '', conflictLine(conflict)));
        if (conflicts.length > MAX_LISTED)
          list.append(
            el(
              'li',
              'helper',
              tr(`… und ${conflicts.length - MAX_LISTED} weitere`, `… and ${conflicts.length - MAX_LISTED} more`)
            )
          );
        moveBox.append(list);
      }
    } else {
      moveBox.append(el('p', 'helper', tr('Auswirkungen nicht verfügbar.', 'Impact not available.')));
    }
    moveBox.append(
      el(
        'p',
        'helper',
        tr(
          'Die Daten werden kopiert, geprüft und erst danach übernommen. Alte verwaltete Dateien werden zuletzt entfernt.',
          'Data is copied, verified and only then applied. Old managed files are removed last.'
        )
      )
    );
    const keepBox = el('section', 'storage-plan-option');
    keepBox.append(
      el('h3', '', tr('Nur zukünftige Daten am neuen Ort', 'Only future data in the new location')),
      el(
        'p',
        'helper',
        tr(
          'Vorhandene Daten bleiben am bisherigen Ort liegen. Neue Daten werden ab jetzt am neuen Ort gespeichert.',
          'Existing data stays in its current location. New data is stored in the new location from now on.'
        )
      )
    );
    options.append(moveBox, keepBox);
    wrap.append(options);
    for (const hint of Array.isArray(plan.hints) ? plan.hints : []) wrap.append(hintNode({ code: hint?.code, area }));
    const until = moment(plan.expiresAt);
    wrap.append(
      el(
        'p',
        'helper',
        until
          ? L === 'en'
            ? `This plan expires ${until}.`
            : `Dieser Plan läuft ab ${until}.`
          : tr('Gültigkeit des Plans unbekannt.', 'Plan validity unknown.')
      )
    );
    const message = el('p', 'storage-error');
    message.setAttribute('role', 'alert');
    message.hidden = true;
    wrap.append(message);
    const showMessage = (text) => {
      message.textContent = text;
      message.hidden = false;
    };
    const expired = planExpired(plan);
    const moveButton = el('button', 'primary-button storage-plan-move', tr('Mitverschieben', 'Move'));
    const keepButton = el(
      'button',
      'quiet-button storage-plan-keep',
      tr('Nur zukünftige Daten am neuen Ort', 'Only future data in the new location')
    );
    const cancelButton = el('button', 'quiet-button storage-plan-cancel', tr('Abbrechen', 'Cancel'));
    for (const node of [moveButton, keepButton, cancelButton]) node.type = 'button';
    // W7-BackupRecovery: while an apply is in flight every choice is disabled, so a double click cannot start a second job.
    const setPlanButtons = (value) => {
      moveButton.disabled = value || expired;
      keepButton.disabled = value || expired;
      cancelButton.disabled = value;
    };
    moveButton.addEventListener('click', () => applyPlan(plan, area, 'move', showMessage, setPlanButtons, enableAfter));
    keepButton.addEventListener('click', () => applyPlan(plan, area, 'keep', showMessage, setPlanButtons, enableAfter));
    cancelButton.addEventListener('click', () => showPage());
    if (expired) showMessage(planExpiredText());
    setPlanButtons(false);
    const actions = el('div', 'storage-plan-actions');
    actions.append(moveButton, keepButton, cancelButton);
    wrap.append(actions);
  }

  async function applyPlan(plan, area, mode, showMessage, setPlanButtons, enableAfter) {
    if (disposed || applying) return;
    if (planExpired(plan)) {
      showMessage(planExpiredText());
      return;
    }
    applying = true;
    refreshBusy();
    setPlanButtons(true);
    let jobId = null;
    const buffered = [];
    // W7-BackupRecovery: events of other jobs are ignored; events that arrive before applyChange returns are buffered until the job id is known.
    const listen = (event) => {
      if (!event || event.kind !== 'migration' || disposed) return;
      if (jobId === null) buffered.push(event);
      else if (event.jobId === jobId) handleRunEvent(event);
    };
    try {
      if (!(await saveFirst())) {
        setPlanButtons(false);
        return;
      }
      if (planExpired(plan)) {
        showMessage(planExpiredText());
        setPlanButtons(false);
        return;
      }
      if (typeof storage.onProgress === 'function') {
        const off = storage.onProgress(listen);
        stopListening = typeof off === 'function' ? off : null;
      }
      const started = await storage.applyChange({ planId: plan.planId, mode });
      if (!started || typeof started.jobId !== 'string' || !started.jobId)
        throw new TypeError('E_STORAGE_INVALID_INPUT');
      jobId = started.jobId;
      startRun(jobId, { area, enableAfter });
      showPage();
      for (const event of buffered.splice(0)) if (event.jobId === jobId) handleRunEvent(event);
    } catch (error) {
      showMessage(planExpiredFailure(error) ? planExpiredText() : errorText(error));
      setPlanButtons(false);
      stopListeningNow();
    } finally {
      applying = false;
      if (!disposed) refreshBusy();
    }
  }

  function stopListeningNow() {
    const off = stopListening;
    stopListening = null;
    off?.();
  }

  // W7-BackupRecovery: the run panel shows progress and result of one move; it is rebuilt from the last event (language switch safe).
  function startRun(jobId, context = {}) {
    runJob = jobId;
    runEvent = null;
    runNote = '';
    runContext = { area: context.area ?? null, enableAfter: context.enableAfter === true };
    paintRun();
  }
  function isFinal(event) {
    return ['completed', 'failed', 'cancelled'].includes(event?.state);
  }
  function eventCode(event) {
    return typeof event?.errorCode === 'string' ? event.errorCode : '';
  }
  function countsText(event) {
    const of = tr('von', 'of');
    const bytes = Number.isSafeInteger(event.bytesDone)
      ? `${formatBytes(event.bytesDone, lang())}${Number.isSafeInteger(event.bytesTotal) ? ` ${of} ${formatBytes(event.bytesTotal, lang())}` : ''}`
      : '';
    const items = Number.isSafeInteger(event.itemsDone)
      ? `${event.itemsDone}${Number.isSafeInteger(event.itemsTotal) ? ` ${of} ${event.itemsTotal}` : ''} ${tr('Dateien', 'files')}`
      : '';
    return [bytes, items].filter(Boolean).join(' · ');
  }
  // W7-BackupRecovery: a partial failure is state 'failed' with detail.step and detail.keptOld (SCHNITTSTELLEN §14a); a completed event with an error code is never a success.
  function resultText(event) {
    if (event.state === 'cancelled')
      return tr(
        'Der Umzug wurde abgebrochen. Deine alten Daten bleiben gültig.',
        'The move was cancelled. Your existing data remains valid.'
      );
    if (event.state === 'completed' && !eventCode(event))
      return tr('Umzug abgeschlossen. Der neue Ort ist gesetzt.', 'Move completed. The new location is set.');
    return failedText(event);
  }
  function failedText(event) {
    const L = lang();
    const stepName = typeof event.detail?.step === 'string' && event.detail.step ? event.detail.step : event.phase;
    const phase = storagePhaseText(stepName, L);
    const code = eventCode(event);
    const errorSuffix = code ? ` ${storageErrorText(code, L)} (${code})` : '';
    const head =
      event.state === 'failed'
        ? tr('Der Umzug ist fehlgeschlagen', 'The move failed')
        : tr('Der Umzug ist nicht eindeutig abgeschlossen', 'The move is not clearly complete');
    const step = phase ? tr(` im Schritt „${phase}“`, ` at step “${phase}”`) : '';
    let text = `${head}${step}.${errorSuffix}`;
    if (event.detail?.keptOld === true)
      text += ` ${tr('Die alten Daten sind weiterhin gültig.', 'The old data remains valid.')}`;
    else if (event.detail?.keptOld === false)
      text += ` ${tr('Der neue Ort ist bereits aktiv. Nicht entfernte alte Dateien bleiben liegen.', 'The new location is already active. Old files that were not removed stay in place.')}`;
    else
      text += ` ${tr('Der Zustand des Ortes ist nicht eindeutig bestätigt. Prüfe die Speicherorte.', 'The state of the location is not confirmed. Check the storage locations.')}`;
    return text;
  }
  // W7-BackupRecovery: cancel calls cancelJob for this job only; a job that already finished is reported, not treated as an error.
  function paintRun() {
    if (!runJob) {
      runPanel.replaceChildren();
      return;
    }
    const wrap = el('div', 'storage-run-body');
    if (isFinal(runEvent)) {
      const text = el('p', 'storage-result-text', resultText(runEvent));
      text.setAttribute('role', 'status');
      const dismiss = el('button', 'quiet-button storage-result-close', tr('Ausblenden', 'Dismiss'));
      dismiss.type = 'button';
      dismiss.addEventListener('click', () => {
        runJob = null;
        runEvent = null;
        runNote = '';
        runContext = null;
        render();
      });
      wrap.append(text, dismiss);
    } else {
      const phase = runEvent ? storagePhaseText(runEvent.phase, lang()) : '';
      const line = el(
        'p',
        'helper storage-progress',
        runEvent
          ? `${phase || tr('Umzug läuft', 'Move running')} …`
          : tr('Umzug wird vorbereitet …', 'Preparing the move …')
      );
      line.setAttribute('role', 'status');
      line.setAttribute('aria-live', 'polite');
      const meter = el('progress', 'storage-meter');
      meter.max = 1;
      if (runEvent && Number.isSafeInteger(runEvent.bytesTotal) && runEvent.bytesTotal > 0) {
        meter.max = runEvent.bytesTotal;
        meter.value = Math.min(Number.isSafeInteger(runEvent.bytesDone) ? runEvent.bytesDone : 0, runEvent.bytesTotal);
      }
      const counts = el('p', 'helper storage-counts', runEvent ? countsText(runEvent) : '');
      const cancel = el('button', 'quiet-button storage-run-cancel', tr('Abbrechen', 'Cancel'));
      cancel.type = 'button';
      cancel.disabled = cancellingRun;
      cancel.addEventListener('click', () => cancelRun());
      wrap.append(line, meter, counts, cancel);
      if (runNote) wrap.append(el('p', 'helper storage-run-note', runNote));
    }
    runPanel.replaceChildren(wrap);
  }
  async function cancelRun() {
    if (!runJob || cancellingRun) return;
    cancellingRun = true;
    paintRun();
    try {
      const cancelled = await storage.cancelJob(runJob);
      runNote = cancelled === true ? '' : tr('Der Umzug ist bereits beendet.', 'The move has already finished.');
    } catch (error) {
      runNote = errorText(error);
    } finally {
      cancellingRun = false;
    }
    paintRun();
  }

  // W7-BackupRecovery: events of the shown job only; the final event ends the subscription and re-reads the settings.
  function handleRunEvent(event) {
    if (disposed || !runJob || event?.jobId !== runJob) return;
    runEvent = event;
    paintRun();
    if (isFinal(event)) {
      stopListeningNow();
      finishRun(event);
    }
  }
  // W7-BackupRecovery: a second-copy move started by "switch on" switches the copies on only now, after the new target is set.
  async function finishRun(event) {
    const context = runContext;
    runContext = null;
    if (
      !disposed &&
      event.state === 'completed' &&
      !eventCode(event) &&
      context?.enableAfter === true &&
      context.area === 'secondary'
    ) {
      busy = true;
      refreshBusy();
      try {
        await storage.setSecondary({ enabled: true });
      } catch (error) {
        if (!disposed) showError(error);
      } finally {
        busy = false;
      }
    }
    if (!disposed) await render();
  }

  function onLanguage() {
    if (!disposed) render();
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
