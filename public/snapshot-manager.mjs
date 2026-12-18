// W7-BackupRecovery: manual snapshot management (windowed list, view, compare, restore with safety copy, delete, reminder).
// Browser module: no Node APIs. Dependencies are injected by studio.js; texts follow uiLanguage() (DE/EN).
// Every request is bound to the open project and store (client.binding()); answers that belong to another project are dropped.
import { createWindowedList } from './windowed-list.mjs';
import { findScene } from './project-tools.mjs';
import { corkboardSceneIds } from './corkboard-model.mjs';
import { corkboardRemovalImpact } from './corkboard-creative-model.mjs';
import { storageCodeOf } from './snapshot-client.mjs';

const PAGE = 200;
const LOAD_AHEAD = 25;
const REMINDER_TEXT = {
  de: 'Du hast bereits mehrere Schnappschüsse. Sie benötigen zusätzlichen Speicher und erhöhen auch die Größe vollständiger Backups. Du kannst ältere, nicht mehr benötigte Stände löschen oder alle behalten.',
  en: 'You already have several snapshots. They need additional storage and also increase the size of complete backups. You can delete older snapshots you no longer need, or keep them all.',
};

function blocksText(blocks) {
  return (Array.isArray(blocks) ? blocks : [])
    .map((block) => (block.runs || []).map((run) => run.text).join(''))
    .join('\n\n');
}

function unique(entries) {
  const seen = new Set(),
    result = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry.id !== 'string' || seen.has(entry.id)) continue;
    seen.add(entry.id);
    result.push(entry);
  }
  return result;
}

/** Non-modal manager panel inside the snapshot modal. Each operation is guarded so a double click starts one job. */
export function createSnapshotManager({
  client,
  background,
  getProject,
  getChapter,
  getScene,
  changed,
  settleComments,
  ensureSaved,
  getGeneration,
  openModal,
  closeModal,
  toast,
  uiLanguage,
  confirmDialog,
}) {
  const tr = (de, en) => (uiLanguage() === 'en' ? en : de);
  const n = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const state = {
    session: 0,
    scope: 'project',
    chapterId: undefined,
    entries: [],
    total: 0,
    generation: undefined,
    loading: false,
  };
  const busy = new Set();
  let banner = null,
    reminderBusy = false,
    list,
    refs = {};

  function when(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? String(value ?? '')
      : date.toLocaleString(uiLanguage() === 'en' ? 'en-GB' : 'de-DE');
  }
  function targetName(entry) {
    return `${entry.targetType === 'scene' ? tr('Szene', 'Scene') : tr('Kapitel', 'Chapter')}: ${entry.title || ''}`;
  }
  function metaLine(record) {
    const targetType = record.targetType === 'scene' ? tr('Szene', 'Scene') : tr('Kapitel', 'Chapter');
    const line = n('p', 'helper');
    line.append(
      n('span', '', `${when(record.createdAt)} · `),
      n('span', 'user-content', record.label || tr('(ohne Bezeichnung)', '(no label)')),
      n('span', '', ` · ${targetType}: `),
      n('span', 'user-content', record.title || '')
    );
    return line;
  }
  function messageFor(error) {
    const code = storageCodeOf(error);
    switch (code) {
      case 'E_STORAGE_CONFLICT':
        return tr('Die Liste hat sich geändert. Lade sie neu.', 'The list changed. Reload it.');
      case 'E_STORAGE_NOT_FOUND':
        return tr('Dieser Schnappschuss ist nicht mehr vorhanden.', 'This snapshot no longer exists.');
      case 'E_STORAGE_LIMIT':
        return tr('Der Schnappschuss ist zu groß (Grenze 20 MB).', 'The snapshot is too large (limit 20 MB).');
      case 'E_STORAGE_NO_SPACE':
        return tr('Auf dem Speicherziel ist nicht genug Platz.', 'The storage target has no free space.');
      case 'E_STORAGE_UNAVAILABLE':
        return tr(
          'Der Schnappschuss-Speicher ist derzeit nicht erreichbar.',
          'The snapshot storage is currently unavailable.'
        );
      case 'E_STORAGE_CORRUPT':
        return tr(
          'Der Schnappschuss-Speicher hat ungültige Daten gemeldet.',
          'The snapshot storage reported invalid data.'
        );
      default:
        return code === undefined && typeof error?.message === 'string' && error.message
          ? error.message
          : tr('Der Vorgang konnte nicht abgeschlossen werden.', 'The action could not be completed.');
    }
  }
  function button(label, onClick, cls = 'quiet-button', disabled = false) {
    const el = n('button', cls, label);
    el.type = 'button';
    el.disabled = Boolean(disabled);
    el.addEventListener('click', async () => {
      try {
        await onClick();
      } catch (error) {
        toast(messageFor(error));
      }
    });
    return el;
  }
  function currentBlocks(project, targetId) {
    if (!project) return undefined;
    const selected = findScene(project, targetId);
    if (selected) return selected.scene.blocks;
    return project.chapters.find((chapter) => chapter.id === targetId)?.blocks;
  }

  function disposeList() {
    list?.dispose();
    list = undefined;
  }
  function mountList() {
    disposeList();
    list = createWindowedList({
      container: refs.list,
      items: state.entries,
      keyFor: (entry) => entry.id,
      renderItem: rowFor,
      estimateHeight: 150,
      maxHeight: 460,
      onRangeChange: onRange,
    });
  }
  function paintRows() {
    try {
      list?.update(state.entries);
    } catch {
      /* the list was disposed together with its panel while a request was running */
    }
  }
  function paintCount() {
    if (!refs.count) return;
    refs.count.textContent =
      state.loading && !state.entries.length
        ? tr('Lädt …', 'Loading …')
        : tr(`Anzahl: ${state.total}`, `Count: ${state.total}`);
  }
  function paintEmpty() {
    if (!refs.empty) return;
    refs.empty.textContent =
      !state.loading && state.total === 0 && state.entries.length === 0
        ? tr('Noch keine Schnappschüsse für diesen Bereich.', 'No snapshots for this scope yet.')
        : '';
  }
  function paintActions() {
    if (!refs.actions) return;
    const scene = getScene?.(),
      chapter = getChapter?.(),
      creating = busy.has('create');
    const label = () => tr('Vor Überarbeitung', 'Before revision');
    refs.actions.replaceChildren(
      button(
        tr('Szene jetzt sichern', 'Snapshot scene now'),
        () => createFor({ targetId: scene?.id, label: label() }),
        'primary-button',
        !scene || creating
      ),
      button(
        tr('Kapitel jetzt sichern', 'Snapshot chapter now'),
        () => createFor({ targetId: chapter?.id, label: label() }),
        'primary-button',
        !chapter || creating
      )
    );
  }
  function paintScope() {
    if (!refs.scope) return;
    refs.scope.replaceChildren(
      button(
        state.scope === 'chapter'
          ? tr('Alle Kapitel anzeigen', 'Show all chapters')
          : tr('Nur dieses Kapitel', 'This chapter only'),
        toggleScope,
        'quiet-button',
        !state.chapterId
      )
    );
  }
  function paintBanner() {
    if (!refs.banner) return;
    refs.banner.replaceChildren();
    if (!banner?.show) return;
    const box = n('aside', 'snapshot-reminder');
    box.setAttribute('role', 'status');
    box.append(n('p', '', REMINDER_TEXT[uiLanguage() === 'en' ? 'en' : 'de']));
    box.append(
      button(tr('Verwalten', 'Manage'), manage, 'quiet-button', false),
      button(tr('Schließen', 'Close'), () => reminder('dismiss'), 'quiet-button', reminderBusy),
      button(
        tr('Nach zehn weiteren Schnappschüssen erinnern', 'Remind me after ten more snapshots'),
        () => reminder('snooze10'),
        'quiet-button',
        reminderBusy
      )
    );
    refs.banner.append(box);
  }

  /** Builds the modal panel and loads the first page. Every open starts a new session token. */
  function showPanel() {
    disposeList();
    const body = openModal(tr('Versionen / Snapshots', 'Versions / snapshots'));
    refs = {
      actions: n('div', 'snapshot-actions'),
      note: n(
        'p',
        'helper',
        tr(
          'Schnappschüsse werden nie automatisch gelöscht. Ältere Stände entfernst du hier bewusst.',
          'Snapshots are never deleted automatically. You remove older versions here deliberately.'
        )
      ),
      scope: n('div', 'snapshot-scope'),
      banner: n('div', 'snapshot-banner'),
      count: n('p', 'snapshot-count'),
      empty: n('p', 'helper'),
      list: n('div', 'snapshot-list'),
    };
    const panel = n('section', 'snapshot-panel');
    panel.append(refs.actions, refs.note, refs.scope, refs.banner, refs.count, refs.empty, refs.list);
    body.append(panel);
    paintActions();
    paintScope();
    paintBanner();
    paintCount();
    paintEmpty();
    mountList();
    return loadFirst();
  }

  function open({ chapterId } = {}) {
    state.session += 1;
    state.chapterId = chapterId;
    state.scope = chapterId ? 'chapter' : 'project';
    state.entries = [];
    state.total = 0;
    state.generation = undefined;
    state.loading = false;
    busy.clear();
    banner = null;
    return showPanel();
  }

  function onRange({ endIndex }) {
    if (endIndex >= state.entries.length - LOAD_AHEAD) loadNext();
  }
  function loadFirst() {
    return fetchPage(0);
  }
  function loadNext() {
    if (state.loading || state.entries.length >= state.total) return Promise.resolve();
    return fetchPage(state.entries.length);
  }
  async function fetchPage(offset) {
    const session = state.session,
      owner = getProject();
    // A new panel or another project makes this answer stale: it is dropped, so no foreign entry is ever shown.
    const stale = () => session !== state.session || owner !== getProject();
    state.loading = true;
    paintCount();
    let page;
    try {
      page = await client.list({
        offset,
        limit: PAGE,
        chapterId: state.scope === 'chapter' ? state.chapterId : undefined,
      });
    } catch (error) {
      if (!stale()) {
        state.loading = false;
        paintCount();
        paintEmpty();
        toast(messageFor(error));
      } else if (session === state.session) {
        state.loading = false;
        paintCount();
      }
      return;
    }
    if (stale()) {
      if (session === state.session) {
        state.loading = false;
        paintCount();
      }
      return;
    }
    if (offset > 0 && page.generation !== state.generation) {
      // The list changed while paging: start again from the first page.
      state.loading = false;
      return fetchPage(0);
    }
    const fresh = unique(page.entries);
    state.entries = offset === 0 ? fresh : unique([...state.entries, ...fresh]);
    // A page without new rows ends paging, so an inconsistent server cannot keep the loader running.
    state.total = offset === 0 || fresh.length > 0 ? page.total : state.entries.length;
    state.generation = page.generation;
    state.loading = false;
    paintCount();
    paintEmpty();
    paintRows();
  }

  function toggleScope() {
    if (!state.chapterId) return undefined;
    state.session += 1;
    state.scope = state.scope === 'chapter' ? 'project' : 'chapter';
    state.entries = [];
    state.total = 0;
    state.generation = undefined;
    state.loading = false;
    paintScope();
    paintCount();
    paintEmpty();
    paintRows();
    return loadFirst();
  }

  function rowFor(entry) {
    const card = n('article', 'snapshot-card snapshot-row');
    card.dataset.snapshotId = entry.id;
    const label = entry.label || tr('(ohne Bezeichnung)', '(no label)');
    card.append(
      n('strong', 'user-content', label),
      n('small', 'user-content', `${when(entry.createdAt)} · ${targetName(entry)}`)
    );
    if (entry.origin === 'restore-safety')
      card.append(
        n('span', 'snapshot-origin', tr('⟲ Sicherheitskopie vor Wiederherstellung', '⟲ Safety copy before restore'))
      );
    const restoring = busy.has(`restore:${entry.id}`),
      deleting = busy.has(`delete:${entry.id}`);
    card.append(
      button(tr('Ansehen', 'View'), () => viewEntry(entry), 'quiet-button', false),
      button(tr('Vergleichen', 'Compare'), () => compareEntry(entry), 'quiet-button', false),
      button(tr('Wiederherstellen', 'Restore'), () => restoreEntry(entry), 'quiet-button', restoring || deleting),
      button(tr('Löschen', 'Delete'), () => deleteEntry(entry), 'danger-text', restoring || deleting)
    );
    return card;
  }

  function manage() {
    banner = null;
    paintBanner();
    refs.list?.scrollIntoView?.({ block: 'start' });
  }

  async function reminder(action) {
    if (reminderBusy) return;
    reminderBusy = true;
    const session = state.session;
    paintBanner();
    try {
      const view = await client.reminder(action);
      banner = view?.show ? view : null;
      // A reminder change is one more record in the index log (DATENVERTRAG §4.3): the answer carries the new generation.
      if (session === state.session) {
        state.generation = view.generation;
        await loadFirst();
      }
    } catch (error) {
      toast(messageFor(error));
    } finally {
      reminderBusy = false;
      paintBanner();
    }
  }

  /** Called with the reminder answer of a user-created snapshot only; never on open, restore or import. */
  function onReminder(view) {
    banner = view?.show === true ? view : null;
    paintBanner();
  }

  async function createFor({ targetId, label = tr('Vor Überarbeitung', 'Before revision') } = {}) {
    if (busy.has('create')) return;
    if (!targetId) {
      toast(tr('Wähle zuerst eine Szene oder ein Kapitel.', 'Choose a scene or chapter first.'));
      return;
    }
    busy.add('create');
    paintActions();
    const session = state.session;
    const owner = getProject(), generation = getGeneration();
    try {
      await settleComments();
      if (!await ensureSaved(owner) || owner !== getProject() || generation !== getGeneration())
        throw new Error(tr('Das Projekt konnte nicht unverändert gesichert werden.', 'Could not save an unchanged project.'));
      const bound = client.binding();
      // The worker builds the record and the complete request body; this side only sends the body.
      const result = await background.run('snapshot-create', { project: owner, targetId, label, session: bound });
      if (owner !== getProject() || generation !== getGeneration()) {
        throw new Error(
          tr(
            'Der Text wurde inzwischen geändert. Versuche den Snapshot erneut.',
            'The text changed meanwhile. Try the snapshot again.'
          )
        );
      }
      const response = await client.createPrepared(result.requestBody);
      if (session === state.session) state.generation = response.generation;
      onReminder(response.reminder);
      if (session === state.session) await loadFirst();
    } catch (error) {
      toast(messageFor(error));
    } finally {
      busy.delete('create');
      paintActions();
    }
  }

  async function viewEntry(entry) {
    const session = state.session,
      owner = getProject();
    const record = await client.get(entry.id);
    if (session !== state.session || owner !== getProject()) return;
    const body = openModal(tr('Schnappschuss ansehen', 'View snapshot'));
    body.append(
      metaLine(record),
      n('pre', 'user-content snapshot-text', blocksText(record.blocks)),
      button(tr('Zurück', 'Back'), showPanel, 'quiet-button')
    );
  }

  async function compareEntry(entry) {
    const session = state.session,
      owner = getProject();
    const record = await client.get(entry.id);
    if (session !== state.session || owner !== getProject()) return;
    const current = currentBlocks(getProject(), record.targetId);
    const body = openModal(tr('Snapshot vergleichen', 'Compare snapshot'));
    const grid = n('div', 'compare-grid');
    const columns = [
      [tr('Gesicherte Version', 'Saved version'), blocksText(record.blocks)],
      [
        tr('Aktueller Text', 'Current text'),
        current === undefined
          ? tr('Der Ziel-Text ist nicht mehr vorhanden.', 'The target text no longer exists.')
          : blocksText(current),
      ],
    ];
    for (const [heading, text] of columns) {
      const column = n('section');
      column.append(n('h3', '', heading), n('pre', 'user-content', text));
      grid.append(column);
    }
    body.append(metaLine(record), grid, button(tr('Zurück', 'Back'), showPanel, 'quiet-button'));
  }

  /**
   * Restore in six steps: (1) fetch the record, (2) the worker applies it to a copy and builds the safety copy's request
   * body, (3) generation check, (4) the safety copy is stored, (5) project and generation are checked again, (6) only then
   * the project changes. A change after step 4 applies nothing; the safety copy stays in the list.
   */
  async function restoreEntry(entry) {
    const key = `restore:${entry.id}`;
    if (busy.has(key) || busy.has(`delete:${entry.id}`)) return;
    busy.add(key);
    paintRows();
    const session = state.session;
    const owner = getProject(),
      generation = getGeneration();
    const changedMeanwhile = () => owner !== getProject() || generation !== getGeneration();
    try {
      await settleComments();
      if (!await ensureSaved(owner) || changedMeanwhile())
        throw new Error(tr('Das Projekt konnte nicht unverändert gesichert werden.', 'Could not save an unchanged project.'));
      const record = await client.get(entry.id);
      const bound = client.binding();
      const result = await background.run('snapshot-restore', {
        project: owner,
        record,
        label: tr('Vor Wiederherstellung', 'Before restore'),
        session: bound,
      });
      if (changedMeanwhile()) {
        throw new Error(
          tr(
            'Der Text wurde inzwischen geändert. Versuche die Wiederherstellung erneut.',
            'The text changed meanwhile. Try the restore again.'
          )
        );
      }
      const board = owner.workspace?.corkboard;
      if (board) {
        const chapters = owner.chapters.map(chapter => chapter.id === result.chapter?.id ? result.chapter : chapter);
        const positionIds = corkboardSceneIds({ chapters, trash: owner.trash });
        const impact = corkboardRemovalImpact(board, positionIds);
        if (impact.placements || impact.links) {
          const confirmed = await confirmDialog(tr(
            'Beim Wiederherstellen entfallen {positions} verwaltete Positionen und {links} Verbindungen auf dem Szenenboard. Fortfahren?',
            'Restoring this snapshot removes {positions} managed placements and {links} connections from the scene board. Continue?'
          ).replace('{positions}', String(impact.placements)).replace('{links}', String(impact.links)));
          if (!confirmed || changedMeanwhile()) return;
        }
      }
      // The safety copy is stored first; if that fails, nothing in the project changes.
      await client.validateRestore(result.validationBody);
      if (changedMeanwhile()) return;
      let saved;
      try {
        saved = await client.createPrepared(result.requestBody);
      } catch {
        throw new Error(
          tr(
            'Die Sicherheitskopie konnte nicht gespeichert werden. Die Wiederherstellung wurde abgebrochen.',
            'The safety copy could not be saved. The restore was cancelled.'
          )
        );
      }
      if (session === state.session) state.generation = saved.generation;
      if (changedMeanwhile()) {
        throw new Error(
          tr(
            'Der Text wurde während der Wiederherstellung geändert; nichts wurde überschrieben. Die Sicherheitskopie ist gespeichert.',
            'The text changed during the restore; nothing was overwritten. The safety copy is saved.'
          )
        );
      }
      const index = owner.chapters.findIndex((chapter) => chapter.id === result.chapter?.id);
      if (index < 0)
        throw new Error(
          tr(
            'Das Kapitel dieses Schnappschusses ist nicht mehr vorhanden.',
            'The chapter of this snapshot no longer exists.'
          )
        );
      owner.chapters[index] = result.chapter;
      owner.comments = result.comments;
      owner.schemaVersion = result.schemaVersion;
      changed('restore');
      toast(
        tr(
          'Wiederherstellung abgeschlossen. Der vorherige Stand steht als Sicherheitskopie in der Liste.',
          'Restore complete. The previous state is in the list as a safety copy.'
        )
      );
      // The editor refresh may have replaced the dialog content; the panel is shown again with the current list.
      if (session === state.session) await showPanel();
    } catch (error) {
      toast(messageFor(error));
    } finally {
      busy.delete(key);
      paintRows();
    }
  }

  async function deleteEntry(entry) {
    const key = `delete:${entry.id}`;
    if (busy.has(key) || busy.has(`restore:${entry.id}`)) return;
    const session = state.session;
    const confirmed = await confirmDialog(
      tr(
        `Schnappschuss „${entry.title || ''}“ endgültig löschen? Dieser Stand kann danach nicht mehr wiederhergestellt werden.`,
        `Permanently delete snapshot “${entry.title || ''}”? This version cannot be restored afterwards.`
      )
    );
    if (!confirmed || session !== state.session) return;
    busy.add(key);
    paintRows();
    try {
      const result = await client.remove(entry.id, { expectedGeneration: state.generation });
      state.generation = result.generation;
      toast(tr('Schnappschuss gelöscht.', 'Snapshot deleted.'));
    } catch (error) {
      toast(
        storageCodeOf(error) === 'E_STORAGE_CONFLICT'
          ? tr(
              'Die Liste hat sich geändert und wurde neu geladen. Prüfe den Eintrag erneut.',
              'The list changed and has been reloaded. Check the entry again.'
            )
          : messageFor(error)
      );
    } finally {
      busy.delete(key);
      if (session === state.session) await loadFirst();
    }
  }

  return { open, createFor, onReminder };
}
