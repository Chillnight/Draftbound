// W7-BackupRecovery: "Sperre aufheben" dialog (E19; DATENVERTRAG §5.6; SCHNITTSTELLEN §4, §13, §14a).
// Lists the locks of one location with owner, state and age. Only locks of a foreign or unknown owner can be released:
// after a warning, a confirmation token of the main process (confirm) and with the owner and heartbeat that were shown.
// A conflict (owner or heartbeat changed since the display) reloads the list. No timers, no HTML injection, texts DE/EN.
import { errorCodeOf, formatAge, storageErrorText } from './storage-format.mjs';

// W7-BackupRecovery: owner states of this computer or session; such locks are listed but never offered for release.
const OWN_STATES = Object.freeze(['self', 'alive-local', 'dead-local']);
const KIND_TEXT = Object.freeze({
  lease: Object.freeze({ de: 'Lesevertrag', en: 'Read contract' }),
  'writer-lock': Object.freeze({ de: 'Schreibsperre', en: 'Write lock' }),
});
const STATE_TEXT = Object.freeze({
  self: Object.freeze({ de: 'diese Sitzung', en: 'this session' }),
  'alive-local': Object.freeze({ de: 'laufende Sitzung auf diesem Rechner', en: 'running session on this computer' }),
  'dead-local': Object.freeze({ de: 'beendete Sitzung auf diesem Rechner', en: 'ended session on this computer' }),
  foreign: Object.freeze({ de: 'anderer Rechner oder unbekannter Besitzer', en: 'another computer or unknown owner' }),
});

// W7-BackupRecovery: a lock of a foreign or unknown owner. A missing owner state is not foreign (fail closed).
export function isForeignLock(lock) {
  return (
    Boolean(lock) &&
    typeof lock === 'object' &&
    typeof lock.ownerState === 'string' &&
    lock.ownerState !== '' &&
    !OWN_STATES.includes(lock.ownerState)
  );
}
// W7-BackupRecovery: only a foreign lock with the fields the release has to match can be released.
function releasable(lock) {
  return (
    isForeignLock(lock) &&
    typeof lock.lockId === 'string' &&
    lock.lockId !== '' &&
    Boolean(lock.owner) &&
    typeof lock.owner === 'object' &&
    typeof lock.heartbeatAt === 'string' &&
    lock.heartbeatAt !== ''
  );
}

export function createLockDialog({
  storage,
  confirm,
  openModal,
  closeModal,
  toast,
  uiLanguage,
  onClosed,
  now = Date.now,
} = {}) {
  if (!storage || typeof storage.listLocks !== 'function' || typeof storage.releaseLock !== 'function')
    throw new TypeError('W7-BackupRecovery: lock dialog needs storage.listLocks and storage.releaseLock.');
  if (typeof confirm !== 'function' || typeof openModal !== 'function' || typeof closeModal !== 'function')
    throw new TypeError('W7-BackupRecovery: lock dialog needs confirm, openModal and closeModal.');
  const lang = () => {
    const value = typeof uiLanguage === 'function' ? uiLanguage() : uiLanguage;
    return value === 'en' ? 'en' : 'de';
  };
  const tr = (de, en) => (lang() === 'en' ? en : de);
  const notify = (message) => {
    if (typeof toast === 'function') toast(message);
  };
  const el = (doc, tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  let view = null;

  function errorText(error) {
    const code = errorCodeOf(error);
    return code ? `${storageErrorText(code, lang())} (${code})` : storageErrorText(null, lang());
  }
  function ownerField(owner, key) {
    const value = owner && typeof owner === 'object' ? owner[key] : undefined;
    return value === undefined || value === null || value === '' ? tr('unbekannt', 'unknown') : String(value);
  }
  function ownerLabel(owner) {
    const host = ownerField(owner, 'hostId'),
      pid = ownerField(owner, 'pid');
    return tr(`Rechner ${host}, Prozess ${pid}`, `computer ${host}, process ${pid}`);
  }
  function lockAgeMs(lock) {
    if (Number.isFinite(lock.ageMs) && lock.ageMs >= 0) return lock.ageMs;
    const heartbeat = typeof lock.heartbeatAt === 'string' ? Date.parse(lock.heartbeatAt) : NaN;
    return Number.isFinite(heartbeat) ? Math.max(0, now() - heartbeat) : null;
  }
  // W7-BackupRecovery: the age of the last heartbeat as text ("vor 2 Stunden" / "2 hours ago").
  function agoText(lock) {
    const age = formatAge(lockAgeMs(lock), lang());
    if (age === null) return tr('unbekannt', 'unknown');
    return lang() === 'en' ? `${age} ago` : `vor ${age}`;
  }
  function kindText(kind) {
    return KIND_TEXT[kind]?.[lang()] ?? tr('unbekannte Art', 'unknown kind');
  }
  function stateText(state) {
    return STATE_TEXT[state]?.[lang()] ?? tr('unbekannter Zustand', 'unknown state');
  }
  function noteText(state) {
    if (state === 'self')
      return tr(
        'Diese Sperre gehört zu dieser Sitzung. Sie wird nicht zum Aufheben angeboten.',
        'This lock belongs to this session. It is not offered for release.'
      );
    if (state === 'alive-local')
      return tr(
        'Diese Sperre gehört zu einer laufenden Sitzung auf diesem Rechner. Sie wird nicht zum Aufheben angeboten.',
        'This lock belongs to a running session on this computer. It is not offered for release.'
      );
    if (state === 'dead-local')
      return tr(
        'Verwaiste Sperre dieses Rechners (Prozess beendet). Sie wird nicht zum Aufheben angeboten.',
        'Orphaned lock of this computer (process ended). It is not offered for release.'
      );
    return tr(
      'Diese Sperre hat unvollständige Angaben und kann nicht aufgehoben werden.',
      'This lock has incomplete details and cannot be released.'
    );
  }
  // W7-BackupRecovery: the warning names the owner, the age of the last heartbeat and the risk, before any confirmation.
  function warningText(lock) {
    const owner = ownerLabel(lock.owner),
      ago = agoText(lock);
    return tr(
      `Diese Sperre gehört zu einem anderen Rechner oder Programm (${owner}), letztes Lebenszeichen ${ago}. Läuft dort noch eine Sicherung oder ein Restore, kann das Aufheben zu beschädigten oder fehlenden Sicherungen führen. Hebe die Sperre nur auf, wenn du sicher bist, dass der andere Rechner nicht mehr auf diesen Ort zugreift.`,
      `This lock belongs to another computer or program (${owner}), last heartbeat ${ago}. If a backup or restore is still running there, releasing it can lead to damaged or missing backups. Only release the lock if you are sure that the other computer no longer accesses this location.`
    );
  }
  function subjectText(lock) {
    return tr(`Fremde Sperre aufheben: ${ownerLabel(lock.owner)}`, `Release foreign lock: ${ownerLabel(lock.owner)}`);
  }

  function closeView(current) {
    if (current.closed) return;
    current.closed = true;
    if (view === current) view = null;
    closeModal();
    if (typeof onClosed === 'function') onClosed();
  }

  function lockItem(current, lock) {
    const doc = current.doc,
      state = typeof lock.ownerState === 'string' ? lock.ownerState : '';
    const item = el(doc, 'li', 'storage-lock');
    item.dataset.ownerState = state;
    item.append(
      el(doc, 'strong', '', `${kindText(lock.kind)} · ${stateText(state)}`),
      el(doc, 'p', 'helper storage-place-path', `${tr('Rechner', 'Computer')}: ${ownerField(lock.owner, 'hostId')}`),
      el(
        doc,
        'p',
        'helper',
        `${tr('Prozess', 'Process')}: ${ownerField(lock.owner, 'pid')} · ${tr('App-Instanz', 'App instance')}: ${ownerField(lock.owner, 'appInstanceId')}`
      ),
      el(doc, 'p', 'helper', `${tr('Letztes Lebenszeichen', 'Last heartbeat')}: ${agoText(lock)}`)
    );
    if (releasable(lock)) {
      const warning = el(doc, 'div', 'storage-lock-warning');
      warning.append(el(doc, 'p', '', warningText(lock)));
      const release = el(doc, 'button', 'quiet-button storage-lock-release', tr('Sperre aufheben …', 'Release lock …'));
      release.type = 'button';
      release.disabled = current.busy;
      release.addEventListener('click', () => releaseLock(current, lock));
      item.append(warning, release);
    } else {
      item.append(el(doc, 'p', 'helper', noteText(state)));
    }
    return item;
  }

  function paint(current) {
    if (current.closed) return;
    const doc = current.doc,
      nodes = [];
    nodes.push(
      el(
        doc,
        'p',
        'helper',
        tr(
          'Diese Liste zeigt die Sperren an diesem Ort. Aufgehoben werden nur fremde Sperren, nach Warnung und Bestätigung.',
          'This list shows the locks at this location. Only foreign locks can be released, after a warning and a confirmation.'
        )
      )
    );
    if (current.message) {
      const line = el(doc, 'p', 'storage-error', current.message);
      line.setAttribute('role', 'alert');
      nodes.push(line);
    }
    if (current.loadError) {
      const line = el(doc, 'p', 'storage-error', current.loadError);
      line.setAttribute('role', 'alert');
      nodes.push(line);
    }
    if (!current.loaded) nodes.push(el(doc, 'p', 'helper', tr('Sperren werden geladen …', 'Loading locks …')));
    else if (current.locks.length) {
      const list = el(doc, 'ul', 'storage-lock-list');
      for (const lock of current.locks) list.append(lockItem(current, lock));
      nodes.push(list);
    } else if (!current.loadError)
      nodes.push(
        el(doc, 'p', 'helper', tr('An diesem Ort gibt es keine Sperren.', 'There are no locks at this location.'))
      );
    const close = el(doc, 'button', 'quiet-button storage-lock-close', tr('Schließen', 'Close'));
    close.type = 'button';
    close.addEventListener('click', () => closeView(current));
    const actions = el(doc, 'div', 'storage-actions');
    actions.append(close);
    nodes.push(actions);
    current.root.replaceChildren(...nodes);
  }

  // W7-BackupRecovery: a listing that fails shows the code only; a list that changed under the user is reloaded, never patched.
  async function load(current) {
    let locks = [],
      loadError = '';
    try {
      const listed = await storage.listLocks({ area: current.area });
      locks = Array.isArray(listed) ? listed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch (error) {
      loadError = errorText(error);
    }
    if (current.closed || view !== current) return;
    current.locks = locks;
    current.loadError = loadError;
    current.loaded = true;
    paint(current);
  }

  // W7-BackupRecovery: no token from the main process means no call to releaseLock. The release names the owner and heartbeat that were shown.
  async function releaseLock(current, lock) {
    if (current.closed || view !== current || current.busy || !releasable(lock)) return;
    current.busy = true;
    current.message = '';
    paint(current);
    let reload = false;
    try {
      const grant = await confirm({ kind: 'release-lock', subject: subjectText(lock) });
      const token =
        grant && typeof grant === 'object' && typeof grant.confirmToken === 'string' ? grant.confirmToken : '';
      if (!token) {
        current.message = tr('Nichts wurde aufgehoben.', 'Nothing was released.');
      } else {
        const result = await storage.releaseLock({
          lockId: lock.lockId,
          expectedOwner: lock.owner,
          expectedHeartbeatAt: lock.heartbeatAt,
          confirmToken: token,
        });
        if (current.closed || view !== current) return;
        if (result && result.released === true) {
          notify(tr('Die Sperre wurde aufgehoben.', 'The lock was released.'));
          closeView(current);
          return;
        }
        current.message = tr('Die Sperre wurde nicht aufgehoben.', 'The lock was not released.');
        reload = true;
      }
    } catch (error) {
      current.message =
        errorCodeOf(error) === 'E_STORAGE_CONFLICT'
          ? tr(
              'Der Besitzer oder das Lebenszeichen dieser Sperre hat sich seit der Anzeige geändert. Die Liste wurde neu geladen. Prüfe sie erneut, bevor du eine Sperre aufhebst.',
              'The owner or heartbeat of this lock changed since it was shown. The list has been reloaded. Check it again before you release a lock.'
            )
          : errorText(error);
      reload = true;
    } finally {
      current.busy = false;
    }
    if (current.closed || view !== current) return;
    if (reload) await load(current);
    else paint(current);
  }

  // W7-BackupRecovery: opens the dialog for one location; the list is read from the main process when it is shown.
  async function open(area) {
    if (typeof area !== 'string' || area === '') throw new TypeError('E_STORAGE_INVALID_INPUT');
    const body = openModal(tr('Sperre aufheben', 'Release lock'));
    const doc = body.ownerDocument || globalThis.document;
    const current = {
      area,
      doc,
      root: el(doc, 'section', 'storage-locks'),
      locks: [],
      loadError: '',
      message: '',
      busy: false,
      closed: false,
      loaded: false,
    };
    view = current;
    body.replaceChildren(current.root);
    paint(current);
    await load(current);
  }

  return { open };
}
