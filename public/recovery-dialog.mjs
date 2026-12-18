// W7-BackupRecovery: start-up dialog "Ungespeicherte Änderungen gefunden" (SCHNITTSTELLE §7, §13, §14a; PLAN R-14 … R-18).
// Browser module: no Node APIs. Nothing is restored, copied or discarded without an explicit action of the user.
// A restore runs as a job (kind 'restore'): progress arrives through `events`, the result through api.result(jobId).
// Replacing the project shows the explanation first and needs a confirmation token from confirm(); without a token
// nothing is called. Closing (Schließen, close button, Escape) calls `later` for every undecided recovery; only
// "Verwerfen" after a confirmation token deletes data. A refused confirmation changes nothing.
import { storageCodeOf } from './snapshot-client.mjs';
import { createSeriesPanel } from './recovery-series-panel.mjs';
import { createRecoveryComparison } from './recovery-comparison.mjs';

const OUTCOME_RANK = { closed: 1, later: 2, discarded: 3, copied: 4, restored: 5 };
const FINAL_STATES = ['completed', 'failed', 'cancelled'];
const EARLY_LIMIT = 20;
// W7-BackupRecovery (N-R2): a complete form draft is shown in pages of this many fields (no unbounded DOM in one step).
const FIELD_PAGE = 25;
const AREA_LABELS = {
  de: {
    manuscript: 'Manuskript',
    world: 'Weltbau',
    notes: 'Notizen',
    comments: 'Kommentare',
    series: 'Serienwelt',
    settings: 'Einstellungen',
    form: 'Formular',
  },
  en: {
    manuscript: 'Manuscript',
    world: 'Worldbuilding',
    notes: 'Notes',
    comments: 'Comments',
    series: 'Series world',
    settings: 'Settings',
    form: 'Form',
  },
};
const MISSING_LABELS = {
  de: { attachments: 'Anhänge', snapshots: 'Schnappschüsse', 'series-saved': 'gespeicherte Serienwelt' },
  en: { attachments: 'Attachments', snapshots: 'Snapshots', 'series-saved': 'saved series world' },
};

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
// BKR-N1 (Runde 1): request id of one copy decision (the same choice repeats the same id while it is open).
const newRequestId = () =>
  globalThis.crypto?.randomUUID?.() ?? `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

function visibleMissingAreas(areas, seriesLinked) {
  if (!Array.isArray(areas)) return [];
  return seriesLinked === false ? areas.filter((area) => area !== 'series-saved') : areas;
}

function normalize(summaries) {
  if (!Array.isArray(summaries)) return [];
  return summaries
    .filter((item) => item && typeof item.recoveryId === 'string' && item.recoveryId)
    .map((item) => ({
      ...item,
      projectTitle: typeof item.projectTitle === 'string' ? item.projectTitle : '',
      areas: Array.isArray(item.areas) ? item.areas : [],
      changedScenes: Array.isArray(item.changedScenes) ? item.changedScenes.slice(0, 20) : [],
      missingAreas: visibleMissingAreas(item.missingAreas, item.seriesLinked),
      // E28 (N-R2): W7 offers no completion from a backup; a completeFrom value of a summary is ignored everywhere.
      completeFrom: undefined,
      tracks:
        item.tracks && typeof item.tracks === 'object'
          ? {
              project: item.tracks.project,
              series: Array.isArray(item.tracks.series) ? item.tracks.series : [],
              form: item.tracks.form,
            }
          : null,
    }))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

function trackState(tr, value) {
  if (value === 'saved') return tr('gespeichert', 'saved');
  if (value === 'open') return tr('offen', 'open');
  return String(value ?? '–');
}

function progressLine(tr, progress) {
  const parts = [tr('Wiederherstellung läuft …', 'Restore in progress …')];
  if (progress) {
    if (isCount(progress.bytesTotal) && progress.bytesTotal > 0)
      parts.push(`${progress.bytesDone ?? 0} / ${progress.bytesTotal} Bytes`);
    else if (isCount(progress.bytesDone)) parts.push(`${progress.bytesDone} Bytes`);
    if (isCount(progress.itemsTotal) && progress.itemsTotal > 0)
      parts.push(`${progress.itemsDone ?? 0} / ${progress.itemsTotal} ${tr('Schritte', 'steps')}`);
  }
  return parts.join(' · ');
}

/**
 * Creates the dialog controller. `show(summaries)` resolves once the dialog is closed. `events(listener)` returns an unsubscribe function.
 * W7-BackupRecovery (N-R2): `api` also offers readFormDraft(recoveryId) and clearFormDraft({ recoveryId, formGeneration }).
 * `formActions` (optional, injected by the desktop shell) offers: copyText(text), canSaveNote(item) → boolean, saveNote({ recoveryId,
 * projectId, formGeneration, title, text }) → { confirmed: true } after a durable write, and saveFile({ recoveryId, suggestedName, text }) →
 * { confirmed: true } | { canceled: true } | { confirmed: false }. `seriesActions.linkSeries({ bookProjectId, seriesId })` is called
 * only after the user chooses the explicit link offer. Without a function the matching action cannot succeed.
 */
export function createRecoveryDialog({
  api,
  confirm,
  events = () => () => {},
  openModal,
  closeModal,
  toast,
  uiLanguage,
  formActions = {},
  seriesActions = {},
}) {
  const tr = (de, en) => (uiLanguage() === 'en' ? en : de);
  const lang = () => (uiLanguage() === 'en' ? 'en' : 'de');
  const n = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  // W7-BackupRecovery N-R1: each open series draft gets its own panel (preview, restore as a new world or into an existing world).
  const restoredProjects = new Map(); // recoveryId -> project id of a restored copy or replacement in this session
  const copyRequestIds = new Map(); // recoveryId + explicit series choice -> stable id across dialog close/reopen and retries
  let activeDialogView = 0;
  const seriesPanel = createSeriesPanel({
    api,
    confirm,
    toast,
    tr,
    n,
    messageFor,
    listWorlds: async () => (await globalThis.window?.writingDesktop?.listSeries?.()) ?? [],
    getBookProjectId: (item) => restoredProjects.get(item.recoveryId) ?? null,
    // W7-BackupRecovery (N-R1, O-6): the link button is offered for the open book only; it calls the existing series link (no automatic link).
    onLinkOffer: async ({ bookProjectId, seriesId }) => {
      if (typeof seriesActions.linkSeries !== 'function')
        throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'), { code: 'E_STORAGE_UNAVAILABLE' });
      const answer = await seriesActions.linkSeries({ bookProjectId, seriesId });
      // BKR-N2: only a confirmed link (the reloaded book carries the world) is a success; any other answer is reported as a failure.
      if (answer?.linked !== true)
        throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'), { code: 'E_STORAGE_UNAVAILABLE' });
      toast(tr('Buch mit der Serienwelt verknüpft.', 'Book linked with the series world.'));
    },
  });

  function when(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? String(value ?? '')
      : date.toLocaleString(lang() === 'en' ? 'en-GB' : 'de-DE');
  }
  function areaList(areas) {
    if (!areas.length) return tr('keine', 'none');
    return areas.map((area) => AREA_LABELS[lang()][area] ?? String(area)).join(', ');
  }
  const missingLabel = (area) => MISSING_LABELS[lang()][area] ?? String(area);
  // W7-BackupRecovery (N-R2): a field shows its label text; a field without one is named by its position, never by an internal key.
  const fieldLabel = (field, index) => String(field?.label ?? '').trim() || `${tr('Feld', 'Field')} ${index + 1}`;
  function fieldText(field) {
    if (field?.kind === 'checkbox')
      return field.value === true || field.value === 'true' ? tr('Ja', 'Yes') : tr('Nein', 'No');
    if (field?.kind === 'empty' || field?.value === null || field?.value === undefined) return '';
    return String(field.value);
  }
  function fieldRow(field, index) {
    const row = n('label', 'recovery-field');
    const value = n('textarea', 'recovery-field-value');
    value.readOnly = true;
    value.value = fieldText(field);
    const empty = field?.kind === 'empty' ? ` (${tr('leer', 'empty')})` : '';
    row.append(n('span', 'user-content recovery-field-label', `${fieldLabel(field, index)}${empty}`), value);
    if (field?.truncated === true) {
      row.append(
        n(
          'span',
          'recovery-note',
          tr(
            `Gekürzt: angezeigt werden die ersten Zeichen von ${field.fullChars ?? '?'} Zeichen. „Vollständig anzeigen“ lädt den ganzen Wert.`,
            `Shortened: the first characters of ${field.fullChars ?? '?'} are shown. "Show in full" loads the whole value.`
          )
        )
      );
    }
    return row;
  }
  // A complete draft is shown only when the answer says so; anything else is reported as a failed read and never shown in part.
  function completeDraft(value) {
    if (!value || value.complete !== true || !Array.isArray(value.fields) || !isCount(value.generation)) {
      throw Object.assign(new Error('E_STORAGE_CORRUPT'), { code: 'E_STORAGE_CORRUPT' });
    }
    return value;
  }
  const draftHeading = (draft, item) => draft.label || item?.formDraft?.label || tr('Formularstand', 'Form state');
  function draftText(draft, item) {
    const parts = [draftHeading(draft, item), ''];
    draft.fields.forEach((field, index) => parts.push(fieldLabel(field, index), fieldText(field), ''));
    return parts.join('\n');
  }
  const clipText = (text, max) =>
    Array.from(String(text ?? ''))
      .slice(0, max)
      .join('');
  const fileName = (draft, item) =>
    `${
      clipText(
        `${item?.projectTitle || tr('Formularstand', 'Form state')} - ${draftHeading(draft, item)}`
          .replace(/[<>:"/\\|?*\x00-\x1f]/gu, '-')
          .replace(/\s+/gu, ' ')
          .trim(),
        80
      ) || 'Formularstand'
    }.txt`;
  const noteTitle = (draft, item) => clipText(`${draftHeading(draft, item)} · ${when(item?.updatedAt)}`, 500);
  const canSaveNote = (item) =>
    typeof formActions.saveNote === 'function' &&
    typeof formActions.canSaveNote === 'function' &&
    formActions.canSaveNote(item) === true;
  // The clipboard is reached through the injected copy function or the browser clipboard; without either, copying fails honestly.
  function copyText(text) {
    if (typeof formActions.copyText === 'function') return formActions.copyText(text);
    const clipboard = globalThis.navigator?.clipboard;
    if (typeof clipboard?.writeText === 'function') return clipboard.writeText(text);
    return Promise.reject(new Error('clipboard-unavailable'));
  }
  // Accepts an error or a storage code (job events carry the code as a string).
  function messageFor(value) {
    switch (typeof value === 'string' ? value : storageCodeOf(value)) {
      case 'E_STORAGE_CONFLICT':
        return tr(
          'Der Stand passt nicht mehr zur geöffneten Sitzung. Er bleibt erhalten.',
          'The version no longer matches the open session. It is kept.'
        );
      case 'E_STORAGE_NOT_FOUND':
        return tr(
          'Dieser Wiederherstellungsstand ist nicht mehr vorhanden.',
          'This recovery version no longer exists.'
        );
      case 'E_STORAGE_BUSY':
        return tr(
          'Eine Wiederherstellung läuft bereits. Der Stand bleibt erhalten.',
          'A restore is already running. The version is kept.'
        );
      case 'E_STORAGE_CORRUPT':
        return tr(
          'Der Stand ist beschädigt und wurde nicht ausgewertet. Er bleibt erhalten.',
          'The version is damaged and was not used. It is kept.'
        );
      case 'E_STORAGE_NO_SPACE':
        return tr('Zu wenig Speicherplatz. Der Stand bleibt erhalten.', 'Not enough disk space. The version is kept.');
      case 'E_STORAGE_LIMIT':
        return tr(
          'Der Formularstand überschreitet die Wiederherstellungsgrenze und wird nicht gekürzt. Er bleibt erhalten.',
          'The form state exceeds the recovery limit and is not shortened. It is kept.'
        );
      case 'E_STORAGE_PERMISSION':
        return tr(
          'Keine Berechtigung für den Wiederherstellungsordner. Der Stand bleibt erhalten.',
          'No permission for the recovery folder. The version is kept.'
        );
      case 'E_STORAGE_INVALID_INPUT':
        return tr(
          'Die Anfrage ist unvollständig oder ungültig. Es wurde nichts geschrieben.',
          'The request is incomplete or invalid. Nothing was written.'
        );
      default:
        return tr(
          'Die Aktion konnte nicht abgeschlossen werden. Der Stand bleibt erhalten.',
          'The action could not be completed. The version is kept.'
        );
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
  function previewContent(item, content, onFull = () => {}) {
    const wrap = n('section', 'recovery-preview');
    wrap.append(
      n('h3', 'user-content', item.projectTitle || tr('Ohne Titel', 'Untitled')),
      n('p', 'helper', when(item.updatedAt))
    );
    for (const scene of Array.isArray(content?.scenes) ? content.scenes : []) {
      const section = n('section', 'recovery-scene');
      section.append(n('h4', 'user-content', String(scene.title ?? '')));
      section.append(createRecoveryComparison(scene, { n, tr }));
      wrap.append(section);
    }
    if (Array.isArray(content?.otherAreas) && content.otherAreas.length) {
      wrap.append(
        n(
          'p',
          'helper',
          `${tr('Weitere Bereiche', 'Other areas')}: ${content.otherAreas.map((area) => area.label).join(', ')}`
        )
      );
    }
    for (const series of Array.isArray(content?.series) ? content.series : []) {
      wrap.append(
        n(
          'p',
          'helper user-content',
          `${tr('Serienwelt', 'Series world')}: ${series.title ?? series.seriesId ?? ''} · ${trackState(tr, series.state)}`
        )
      );
    }
    for (const area of visibleMissingAreas(content?.missingAreas, item.seriesLinked)) {
      wrap.append(n('p', 'recovery-note', `${tr('Fehlend', 'Missing')}: ${missingLabel(area)}`));
    }
    if (content?.form) {
      const form = n('section', 'recovery-form');
      form.append(
        n('h4', '', tr('Nicht übernommener Formularstand', 'Form state not applied')),
        n(
          'p',
          'helper',
          tr(
            'Dieser Stand wird nicht automatisch übernommen. Die Felder lassen sich markieren und kopieren.',
            'This state is not applied automatically. The fields can be selected and copied.'
          )
        )
      );
      const fields = Array.isArray(content.form.fields) ? content.form.fields : [];
      fields.forEach((field, index) => form.append(fieldRow(field, index)));
      if (content.form.complete === false || fields.some((field) => field.truncated === true)) {
        form.append(
          n(
            'p',
            'recovery-note',
            tr(
              'Gekürzt: Die Vorschau zeigt nur den Anfang langer Felder.',
              'Shortened: the preview shows only the beginning of long fields.'
            )
          )
        );
      }
      form.append(button(tr('Vollständig anzeigen', 'Show in full'), onFull, 'primary-button'));
      wrap.append(form);
    }
    return wrap;
  }

  function show(summaries) {
    const items = normalize(summaries);
    if (!items.length) return Promise.resolve('closed');
    return new Promise((resolve) => {
      const viewId = ++activeDialogView;
      const dialog = globalThis.document?.querySelector?.('#modal') ?? null;
      const isOpen = () => !dialog || dialog.open !== false;
      const body = openModal(tr('Ungespeicherte Änderungen gefunden', 'Unsaved changes found'));
      dialog?.classList?.add('recovery-dialog');
      // One entry per recovery: step is idle | replace (explanation shown) | running (job) | done (result shown).
      let pending = items.map((item) => ({
        item,
        step: 'idle',
        busy: false,
        job: null,
        result: null,
        doneMode: null,
        doneOutcome: null,
      }));
      let outcome = 'closed',
        finished = false,
        closing = false,
        view = null,
        unavailable = false,
        unsubscribe = null,
        startsInFlight = 0;
      const isCurrentView = () => activeDialogView === viewId && !finished && !closing && isOpen();
      const jobs = new Map(); // jobId → { mode, entry }; entry is detached (undefined) once its card has been settled
      const early = new Map(); // events that arrived before their job was registered

      function record(value) {
        if (OUTCOME_RANK[value] > OUTCOME_RANK[outcome]) outcome = value;
      }
      function releaseEvents() {
        if (finished && jobs.size === 0 && startsInFlight === 0 && typeof unsubscribe === 'function') {
          const release = unsubscribe;
          unsubscribe = null;
          release();
        }
      }
      function finish() {
        if (finished) return;
        finished = true;
        if (activeDialogView === viewId) dialog?.classList?.remove('recovery-dialog');
        dialog?.removeEventListener?.('close', onClose);
        releaseEvents();
        resolve(outcome);
      }
      function detach(entry) {
        if (entry.job) {
          const job = jobs.get(entry.job.jobId);
          if (job) job.entry = undefined;
        }
      }
      // A decided recovery leaves the list; the dialog closes when nothing is left.
      function settle(entry, value) {
        if (finished) return;
        record(value);
        detach(entry);
        pending = pending.filter((item) => item !== entry);
        if (!pending.length) {
          if (isCurrentView()) closeModal();
          finish();
          return;
        }
        if (isCurrentView()) renderList();
      }
      // Schließen, the close button and Escape: undecided recoveries stay available through `later`.
      async function dismissRemaining() {
        for (const entry of pending) {
          detach(entry);
          try {
            await api.later(entry.item.recoveryId);
          } catch (error) {
            if (isCurrentView()) toast(messageFor(error));
          }
        }
        pending = [];
      }
      async function onClose() {
        if (finished || closing) return;
        closing = true;
        if (activeDialogView === viewId) dialog?.classList?.remove('recovery-dialog');
        await dismissRemaining();
        finish();
      }
      async function closeFromButton() {
        if (finished || closing) return;
        closing = true;
        await dismissRemaining();
        if (activeDialogView === viewId && isOpen()) closeModal();
        finish();
      }

      function onEvent(event) {
        if (finished && jobs.size === 0 && startsInFlight === 0) return;
        if (event?.type === 'recovery-unavailable') {
          unavailable = true;
          renderList();
          return;
        }
        if (event?.kind !== 'restore' || typeof event.jobId !== 'string') return;
        if (!jobs.has(event.jobId)) {
          early.set(event.jobId, event);
          while (early.size > EARLY_LIMIT) early.delete(early.keys().next().value);
          return;
        }
        if (FINAL_STATES.includes(event.state)) {
          const job = jobs.get(event.jobId);
          if (job?.probing) {
            job.pendingFinal = event;
            return;
          }
          return finishJob(event);
        }
        const job = jobs.get(event.jobId);
        if (job.entry?.job) {
          job.entry.job.progress = event;
          renderList();
        }
      }
      // The job is over: the result comes from api.result(jobId). A card that was left with "Später" only reports the outcome.
      async function finishJob(event, knownResult) {
        const job = jobs.get(event.jobId);
        if (!job || job.finishing) return;
        job.finishing = true;
        const entry = job.entry && pending.includes(job.entry) ? job.entry : null;
        let result = knownResult;
        if (result === undefined) {
          try {
            result = await api.result(event.jobId);
          } catch (error) {
            jobs.delete(event.jobId);
            if (entry) {
              entry.job = null;
              entry.busy = false;
              entry.step = 'idle';
            }
            if (isCurrentView()) {
              toast(messageFor(error));
              renderList();
            }
            releaseEvents();
            return;
          }
        }
        jobs.delete(event.jobId);
        if (entry) {
          entry.job = null;
          entry.busy = false;
        }
        if (event.state === 'completed' && result?.state === 'completed') {
          if (result.projectId && job.entry?.item?.recoveryId)
            restoredProjects.set(job.entry.item.recoveryId, result.projectId);
          if (job.copyRequestKey && copyRequestIds.get(job.copyRequestKey) === job.requestId)
            copyRequestIds.delete(job.copyRequestKey);
          if (job.entry) job.entry.copyRequest = null;
          const value = job.mode === 'copy' ? 'copied' : 'restored';
          if (entry && !finished) {
            entry.step = 'done';
            entry.result = result;
            entry.doneMode = job.mode;
            entry.doneOutcome = value;
            record(value);
            renderList();
          } else {
            toast(
              job.mode === 'copy'
                ? tr('Als Kopie wiederhergestellt.', 'Restored as a copy.')
                : tr('Wiederhergestellt.', 'Restored.')
            );
            if (result.recoveryRetained)
              toast(
                tr(
                  'Offene Serien- oder Formularentwürfe wurden nicht übernommen und bleiben in der Wiederherstellung erhalten.',
                  'Open series or form drafts were not applied and remain in recovery.'
                )
              );
          }
        } else {
          if (entry) {
            entry.step = 'idle';
            renderList();
          }
          if (event.state !== 'cancelled') toast(messageFor(event.errorCode));
        }
        releaseEvents();
      }
      // A single bounded read catches a memoized completed job on retry when its final event or result read was lost.
      // Final events arriving during that read are buffered and reconciled without a polling loop.
      async function probeJob(jobId) {
        const job = jobs.get(jobId);
        if (!job || job.probing || job.finishing) return;
        job.probing = true;
        let result;
        try {
          result = await api.result(jobId);
        } catch (error) {
          job.probing = false;
          const waiting = job.pendingFinal;
          job.pendingFinal = null;
          if (waiting) {
            await finishJob(waiting);
            return;
          }
          if (jobs.get(jobId) === job) {
            jobs.delete(jobId);
            const entry = job.entry && pending.includes(job.entry) ? job.entry : null;
            if (entry) {
              entry.job = null;
              entry.busy = false;
              entry.step = 'idle';
            }
            if (isCurrentView()) {
              toast(messageFor(error));
              renderList();
            }
            releaseEvents();
          }
          return;
        }
        job.probing = false;
        const waiting = job.pendingFinal;
        job.pendingFinal = null;
        if (FINAL_STATES.includes(result?.state)) {
          await finishJob({ kind: 'restore', jobId, state: result.state, errorCode: result.errorCode }, result);
        } else if (waiting) {
          await finishJob(waiting);
        }
      }

      // E28 (N-R2): the request never carries completeFrom; it holds the recovery id, the mode and, for replace only, the token.
      async function startRestore(entry, mode, { confirmToken, seriesCopy, requestId } = {}) {
        entry.busy = true;
        entry.step = 'running';
        renderList();
        const request = { recoveryId: entry.item.recoveryId, mode };
        if (mode === 'replace') request.confirmToken = confirmToken;
        if (mode === 'copy' && seriesCopy) {
          request.seriesCopy = seriesCopy;
          request.requestId = requestId;
        }
        let answer;
        startsInFlight += 1;
        try {
          try {
            answer = await api.restore(request);
          } catch (error) {
            entry.busy = false;
            entry.step = 'idle';
            if (isCurrentView()) toast(messageFor(error));
            renderList();
            return;
          }
          if (typeof answer?.jobId !== 'string' || !answer.jobId) {
            entry.busy = false;
            entry.step = 'idle';
            if (isCurrentView()) toast(messageFor('E_STORAGE_CORRUPT'));
            renderList();
            return;
          }
          entry.busy = false;
          entry.job = { jobId: answer.jobId, mode, progress: null };
          const copyRequestKey =
            mode === 'copy' && seriesCopy ? copyRequestKeyOf(entry.item.recoveryId, seriesCopy) : null;
          jobs.set(answer.jobId, {
            mode,
            entry,
            copyRequestKey,
            requestId: requestId ?? null,
            probing: false,
            finishing: false,
            pendingFinal: null,
          });
          renderList();
          const waiting = early.get(answer.jobId);
          if (waiting) {
            early.delete(answer.jobId);
            await onEvent(waiting);
          }
          if (jobs.has(answer.jobId)) await probeJob(answer.jobId);
        } finally {
          startsInFlight -= 1;
          releaseEvents();
        }
      }
      // Copy needs no confirmation. Replace first shows the explanation; the confirmation follows on "Ersetzen".
      function chooseRestore(entry, mode) {
        if (entry.busy) return undefined;
        // BKR-N1 (Runde 1): a book with a series link is copied only after the explicit choice of its series world.
        // true: the book carries a series link; null: the project file could not be read. Both keep the choice; false and a missing value copy directly.
        if (mode === 'copy' && (entry.item.seriesLinked === true || entry.item.seriesLinked === null)) {
          entry.step = 'copy-choice';
          entry.copyChoice = 'own-world';
          renderList();
          return undefined;
        }
        if (mode === 'copy') return startRestore(entry, 'copy');
        entry.step = 'replace';
        renderList();
        return undefined;
      }
      async function confirmReplace(entry) {
        if (entry.busy) return;
        entry.busy = true;
        renderList();
        let grant = null;
        try {
          grant = await confirm({
            kind: 'replace-project',
            subject: `${entry.item.projectTitle} · ${when(entry.item.updatedAt)}`,
          });
        } catch (error) {
          if (isCurrentView()) toast(messageFor(error));
        }
        entry.busy = false;
        if (!isCurrentView()) return;
        if (!grant || typeof grant.confirmToken !== 'string' || !grant.confirmToken) {
          renderList(); // refused: nothing is called and the explanation stays visible
          return;
        }
        await startRestore(entry, 'replace', { confirmToken: grant.confirmToken });
      }
      async function later(entry) {
        if (entry.busy) return;
        entry.busy = true;
        renderList();
        try {
          const answer = await api.later(entry.item.recoveryId);
          if (answer?.kept !== true) throw Object.assign(new Error('E_STORAGE_CORRUPT'), { code: 'E_STORAGE_CORRUPT' });
          entry.busy = false;
          settle(entry, 'later');
        } catch (error) {
          entry.busy = false;
          toast(messageFor(error));
          if (!finished) renderList();
        }
      }
      async function discard(entry) {
        if (entry.busy) return;
        entry.busy = true;
        renderList();
        let grant = null;
        try {
          grant = await confirm({
            kind: 'discard-recovery',
            subject: `${entry.item.projectTitle} · ${when(entry.item.updatedAt)}`,
          });
        } catch (error) {
          if (isCurrentView()) toast(messageFor(error));
        }
        if (!isCurrentView()) {
          entry.busy = false;
          return;
        }
        try {
          if (!grant || typeof grant.confirmToken !== 'string' || !grant.confirmToken) return; // refused: nothing happens
          await api.discard({ recoveryId: entry.item.recoveryId, confirmToken: grant.confirmToken });
          copyRequestIds.delete(copyRequestKeyOf(entry.item.recoveryId, 'own-world'));
          copyRequestIds.delete(copyRequestKeyOf(entry.item.recoveryId, 'detached'));
          toast(tr('Ungespeicherte Änderungen verworfen.', 'Unsaved changes discarded.'));
          settle(entry, 'discarded');
        } catch (error) {
          if (isCurrentView()) toast(messageFor(error));
        } finally {
          entry.busy = false;
          if (isCurrentView()) renderList();
        }
      }
      async function preview(entry) {
        if (entry.busy) return;
        entry.busy = true;
        renderList();
        let content;
        try {
          content = await api.preview(entry.item.recoveryId);
        } catch (error) {
          entry.busy = false;
          toast(messageFor(error));
          if (!finished) renderList();
          return;
        }
        entry.busy = false;
        if (!isCurrentView()) return;
        view = true;
        body.replaceChildren(
          previewContent(entry.item, content, () => showFullForm(entry)),
          button(tr('Zurück', 'Back'), () => {
            view = null;
            renderList();
          })
        );
        body.scrollTop = 0;
      }

      // W7-BackupRecovery (N-R2): the complete draft is read only on the user's request and shown in pages; nothing is applied.
      async function showFullForm(entry) {
        if (entry.busy) return;
        entry.busy = true;
        let draft;
        try {
          draft = completeDraft(await api.readFormDraft(entry.item.recoveryId));
        } catch (error) {
          entry.busy = false;
          toast(messageFor(error));
          return;
        }
        entry.busy = false;
        if (!isCurrentView()) return;
        view = true;
        renderFullForm(entry, draft);
      }
      function renderFullForm(entry, draft) {
        const wrap = n('section', 'recovery-full-form');
        wrap.append(n('h3', 'user-content', draftHeading(draft, entry.item)));
        wrap.append(
          n(
            'p',
            'helper',
            `${tr('Felder', 'Fields')}: ${draft.fields.length} · ${tr('Zeichen', 'Characters')}: ${draft.totalChars ?? 0}`
          )
        );
        wrap.append(
          n(
            'p',
            'helper',
            tr(
              'Dieser Stand wird nicht automatisch übernommen. Kopieren oder als Notiz bzw. Datei sichern.',
              'This state is not applied automatically. Copy it or save it as a note or file.'
            )
          )
        );
        const list = n('div', 'recovery-field-list');
        wrap.append(list);
        let shown = 0;
        let more = null;
        const showNextPage = () => {
          const end = Math.min(shown + FIELD_PAGE, draft.fields.length);
          for (; shown < end; shown += 1) list.append(fieldRow(draft.fields[shown], shown));
          if (shown >= draft.fields.length && more) {
            more.remove();
            more = null;
          }
        };
        showNextPage();
        if (draft.fields.length > FIELD_PAGE) {
          more = button(tr('Weitere Felder anzeigen', 'Show more fields'), async () => showNextPage(), 'quiet-button');
          wrap.append(more);
        }
        const actions = n('div', 'recovery-actions recovery-form-actions');
        actions.append(button(tr('Kopieren', 'Copy'), () => copyDraft(entry, draft), 'quiet-button'));
        if (canSaveNote(entry.item)) {
          actions.append(
            button(
              tr('Als neue Notiz sichern', 'Save as new note'),
              () => saveDraftAsNote(entry, draft),
              'primary-button'
            )
          );
        }
        if (typeof formActions.saveFile === 'function') {
          actions.append(
            button(tr('Als Datei speichern', 'Save as file'), () => saveDraftAsFile(entry, draft), 'quiet-button')
          );
        }
        actions.append(
          button(
            tr('Zurück', 'Back'),
            () => {
              view = null;
              renderList();
            },
            'quiet-button'
          )
        );
        wrap.append(actions);
        body.replaceChildren(wrap);
      }
      // Copying is no durable save: the track of the draft stays.
      async function copyDraft(entry, draft) {
        try {
          await copyText(draftText(draft, entry.item));
          toast(tr('In die Zwischenablage kopiert.', 'Copied to the clipboard.'));
        } catch {
          toast(
            tr(
              'Der Text konnte nicht in die Zwischenablage kopiert werden. Der Formularstand bleibt erhalten.',
              'The text could not be copied to the clipboard. The form state is kept.'
            )
          );
        }
      }
      async function saveDraftAsNote(entry, draft) {
        if (entry.busy) return;
        entry.busy = true;
        let outcome = 'failed';
        try {
          const answer = await formActions.saveNote({
            recoveryId: entry.item.recoveryId,
            projectId: entry.item.projectId,
            formGeneration: draft.generation,
            title: noteTitle(draft, entry.item),
            text: draftText(draft, entry.item),
          });
          outcome = answer?.confirmed === true ? 'confirmed' : 'unconfirmed';
        } catch (error) {
          toast(messageFor(error));
        }
        entry.busy = false;
        if (outcome === 'unconfirmed')
          toast(
            tr(
              'Die Notiz ist nicht bestätigt gespeichert. Der Formularstand bleibt erhalten.',
              'The note is not confirmed as saved. The form state is kept.'
            )
          );
        if (outcome === 'confirmed')
          await releaseFormTrack(entry, draft, tr('Als neue Notiz gesichert.', 'Saved as a new note.'));
      }
      async function saveDraftAsFile(entry, draft) {
        if (entry.busy) return;
        entry.busy = true;
        let answer = null;
        try {
          answer = await formActions.saveFile({
            recoveryId: entry.item.recoveryId,
            suggestedName: fileName(draft, entry.item),
            text: draftText(draft, entry.item),
          });
        } catch (error) {
          entry.busy = false;
          toast(messageFor(error));
          return;
        }
        entry.busy = false;
        if (answer?.confirmed === true) {
          await releaseFormTrack(entry, draft, tr('Als Datei gespeichert.', 'Saved as a file.'));
          return;
        }
        if (answer?.canceled === true) {
          toast(tr('Nicht gespeichert. Der Formularstand bleibt erhalten.', 'Not saved. The form state is kept.'));
          return;
        }
        toast(
          tr(
            'Der Speicherdialog wurde geöffnet. Der Formularstand bleibt bis zum ausdrücklichen Verwerfen erhalten.',
            'The save dialog was opened. The form state is kept until it is discarded explicitly.'
          )
        );
      }
      // Only a confirmed durable save closes the track of exactly this draft (generation read before). A conflict keeps it and says so.
      async function releaseFormTrack(entry, draft, savedText) {
        try {
          await api.clearFormDraft({ recoveryId: entry.item.recoveryId, formGeneration: draft.generation });
        } catch (error) {
          toast(`${savedText} ${messageFor(error)}`);
          return;
        }
        entry.item = { ...entry.item, formDraft: null, tracks: { ...(entry.item.tracks ?? {}), form: 'none' } };
        toast(savedText);
        if (!finished) {
          view = null;
          renderList();
        }
      }

      function trackRows(tracks) {
        if (!tracks) return [];
        const rows = [];
        if (tracks.project === 'open' || tracks.project === 'saved') {
          rows.push(n('p', 'helper', `${tr('Projekt', 'Project')}: ${trackState(tr, tracks.project)}`));
        }
        // W7-BackupRecovery (N-R1, O-9): an open series draft is shown by its own panel below the card; only saved drafts keep a text row.
        for (const series of tracks.series.filter((entry) => entry.state !== 'open')) {
          rows.push(
            n(
              'p',
              'helper',
              `${tr('Serienentwurf', 'Series draft')} ${series.seriesId ?? ''}: ${trackState(tr, series.state)}`
            )
          );
        }
        if (tracks.form === 'open')
          rows.push(n('p', 'helper', `${tr('Formularstand', 'Form state')}: ${trackState(tr, 'open')}`));
        return rows;
      }
      function idleActions(entry) {
        const locked = entry.step === 'running';
        const row = n('div', 'recovery-actions');
        row.append(
          button(tr('Ansehen', 'View'), () => preview(entry), 'quiet-button', entry.busy || locked),
          button(
            tr('Wiederherstellen', 'Restore'),
            () => chooseRestore(entry, 'replace'),
            'primary-button',
            entry.busy || locked || entry.item.canRestoreInPlace === false
          ),
          button(
            tr('Als Kopie wiederherstellen', 'Restore as copy'),
            () => chooseRestore(entry, 'copy'),
            'quiet-button',
            entry.busy || locked
          ),
          button(tr('Später', 'Later'), () => later(entry), 'quiet-button', entry.busy)
        );
        return row;
      }
      // BKR-N1 (Runde 1): the explicit choice of the series world before a copy of a book with a series link. The choice is bound to the
      // request: the same choice repeats the same request id, another choice gets its own id. "Abbrechen" starts nothing.
      function copyChoiceBlock(entry) {
        const box = n('section', 'recovery-copy-choice');
        box.append(n('h4', '', tr('Serienwelt der Kopie', 'Series world of the copy')));
        box.append(
          n(
            'p',
            'helper',
            tr(
              'Dieses Buch gehört zu einer Serie. Wähle, wie die Kopie übernommen wird. Eine Aufnahme in die bestehende Serienwelt ist nicht möglich, weil die Originalwelt und ihre Buchliste unverändert bleiben müssen.',
              'This book belongs to a series. Choose how the copy is taken over. It cannot be added to the existing series world, because the original world and its book list must stay unchanged.'
            )
          )
        );
        for (const [value, label] of [
          [
            'own-world',
            tr(
              'Kopie mit eigener Serienwelt (Standard): Die gespeicherte Serienbibel wird als neue Welt kopiert. Das Original bleibt unverändert.',
              'Copy with its own series world (default): the saved series bible is copied as a new world. The original stays unchanged.'
            ),
          ],
          [
            'detached',
            tr(
              'Kopie ohne Serienbezug: Das Buch wird ohne Serienverweis kopiert. Der Serienentwurf bleibt in dieser Wiederherstellung offen erhalten und lesbar.',
              'Copy without series link: the book is copied without a series reference. The series draft stays open in this recovery and readable.'
            ),
          ],
        ]) {
          const input = n('input', 'recovery-copy-choice-input');
          input.type = 'radio';
          input.name = `copy-choice-${entry.item.recoveryId}`;
          input.value = value;
          input.checked = entry.copyChoice === value;
          input.addEventListener('change', () => {
            entry.copyChoice = value;
          });
          const row = n('label', 'recovery-copy-choice-row');
          row.append(input, n('span', '', label));
          box.append(row);
        }
        return box;
      }
      function copyChoiceActions(entry) {
        const row = n('div', 'recovery-actions');
        row.append(
          button(tr('Kopieren', 'Copy'), () => confirmCopyChoice(entry), 'primary-button', entry.busy),
          button(
            tr('Abbrechen', 'Cancel'),
            () => {
              entry.step = 'idle';
              renderList();
            },
            'quiet-button',
            entry.busy
          )
        );
        return row;
      }
      function copyRequestKeyOf(recoveryId, seriesCopy) {
        return JSON.stringify([recoveryId, 'copy', seriesCopy]);
      }
      function copyRequestIdOf(entry, seriesCopy) {
        const key = copyRequestKeyOf(entry.item.recoveryId, seriesCopy);
        let requestId = copyRequestIds.get(key);
        if (!requestId) {
          requestId = newRequestId();
          copyRequestIds.set(key, requestId);
        }
        entry.copyRequest = { key, requestId };
        return requestId;
      }
      async function confirmCopyChoice(entry) {
        if (entry.busy) return;
        const seriesCopy = entry.copyChoice;
        if (seriesCopy !== 'own-world' && seriesCopy !== 'detached') {
          toast(messageFor('E_STORAGE_INVALID_INPUT'));
          return;
        }
        await startRestore(entry, 'copy', { seriesCopy, requestId: copyRequestIdOf(entry, seriesCopy) });
      }
      function replaceActions(entry) {
        const row = n('div', 'recovery-actions');
        row.append(
          button(tr('Ersetzen', 'Replace'), () => confirmReplace(entry), 'primary-button', entry.busy),
          button(
            tr('Abbrechen', 'Cancel'),
            () => {
              entry.step = 'idle';
              renderList();
            },
            'quiet-button',
            entry.busy
          )
        );
        return row;
      }
      function resultBlock(entry) {
        const result = entry.result || {};
        const box = n('section', 'recovery-result');
        box.append(
          n(
            'p',
            'user-content',
            entry.doneMode === 'copy'
              ? tr('Als Kopie wiederhergestellt.', 'Restored as a copy.')
              : tr('Wiederhergestellt.', 'Restored.')
          )
        );
        if (result.recoveryRetained) {
          box.append(
            n(
              'p',
              'recovery-note',
              tr(
                'Offene Serien- oder Formularentwürfe wurden nicht übernommen. Ihre Wiederherstellungsdaten bleiben erhalten und werden beim nächsten Start erneut angeboten.',
                'Open series or form drafts were not applied. Their recovery data is retained and will be offered again at the next startup.'
              )
            )
          );
        }
        if (entry.doneMode === 'replace') {
          box.append(
            n(
              'p',
              'helper',
              tr(
                'Vor dem Ersetzen wurde automatisch eine vollständige Sicherung angelegt.',
                'Before replacing, a complete backup was created automatically.'
              )
            )
          );
        }
        const missing = visibleMissingAreas(result.missingAreas, entry.item.seriesLinked);
        if (missing.length) {
          box.append(n('h4', '', tr('Fehlende Bereiche', 'Missing areas')));
          for (const area of missing)
            box.append(n('p', 'recovery-note', `${tr('Fehlend', 'Missing')}: ${missingLabel(area)}`));
        }
        // BKR-N1: the decision on the series world of a copy is visible: an own copy of the saved world, or no series link because the saved world is missing.
        if (result.seriesCopy?.status === 'own-world') {
          box.append(
            n(
              'p',
              'helper',
              tr(
                'Serienwelt: Die Kopie erhält eine eigene Kopie der gespeicherten Serienwelt. Gemeinsame Serieninhalte mit der Originalwelt bestehen nicht; die Originalwelt bleibt unverändert.',
                'Series world: the copy gets its own copy of the saved series world. It shares no series content with the original world; the original world stays unchanged.'
              )
            )
          );
        }
        if (result.seriesCopy?.status === 'detached') {
          box.append(
            n(
              'p',
              'helper',
              result.seriesCopy.reason === 'chosen-without-series'
                ? tr(
                    'Kopie ohne Serienbezug, wie gewählt. Der Serienentwurf bleibt in dieser Wiederherstellung offen erhalten und lesbar.',
                    'Copy without series link, as chosen. The series draft stays open in this recovery and readable.'
                  )
                : tr(
                    'Serienbezug nicht übernommen: Die gespeicherte Serienwelt fehlt. Die Kopie enthält das Manuskript ohne diese Serienwelt.',
                    'Series link not carried over: the saved series world is missing. The copy keeps the manuscript without this series world.'
                  )
            )
          );
        }
        if (result.alreadyCopied === true) {
          box.append(
            n(
              'p',
              'helper',
              tr(
                'Diese Kopie war bereits angelegt; es wurde keine zweite erzeugt.',
                'This copy already existed; no second copy was made.'
              )
            )
          );
        }
        if (result.preservedSnapshots && typeof result.preservedSnapshots === 'object') {
          const kept = result.preservedSnapshots;
          box.append(
            n(
              'p',
              'recovery-note user-content',
              tr(
                `Abweichende Schnappschüsse bleiben unverändert erhalten: ${kept.count ?? 0} im Ordner ${kept.directory ?? ''}.`,
                `Conflicting snapshots stay unchanged: ${kept.count ?? 0} in ${kept.directory ?? ''}.`
              )
            )
          );
        }
        return box;
      }
      // E28 (N-R2): no completion from a backup is offered in any state. Missing areas stay visible above (R-07).
      function doneActions(entry) {
        const row = n('div', 'recovery-actions');
        row.append(
          button(tr('Fertig', 'Done'), () => settle(entry, entry.doneOutcome ?? 'closed'), 'primary-button', entry.busy)
        );
        return row;
      }

      function card(entry) {
        const item = entry.item;
        const article = n('article', 'recovery-entry');
        article.dataset.recoveryId = item.recoveryId;
        article.append(n('h3', 'user-content', item.projectTitle || tr('Ohne Titel', 'Untitled')));
        article.append(n('p', 'helper', `${tr('Zuletzt geändert', 'Last changed')}: ${when(item.updatedAt)}`));
        article.append(
          n(
            'p',
            'helper recovery-versions',
            `${tr('Gespeicherte Revision', 'Saved revision')}: ${item.currentVersion ?? tr('nicht verfügbar', 'not available')} · ${tr('Wiederherstellung auf Basis von Revision', 'Restore based on revision')} ${item.baseVersion ?? '–'}`
          )
        );
        article.append(n('p', 'helper', `${tr('Betroffene Bereiche', 'Affected areas')}: ${areaList(item.areas)}`));
        if (item.changedScenes.length) {
          article.append(
            n(
              'p',
              'helper user-content',
              `${tr('Geänderte Szenen', 'Changed scenes')}: ${item.changedScenes.map((scene) => scene.title).join(', ')}`
            )
          );
        }
        for (const row of trackRows(item.tracks)) article.append(row);
        for (const series of (item.tracks?.series ?? []).filter((track) => track.state === 'open'))
          article.append(seriesPanel.render(item, series));
        if (item.formDraft) {
          article.append(
            n(
              'p',
              'recovery-form-note user-content',
              `${tr('Nicht übernommener Formularstand', 'Form state not applied')}: ${item.formDraft.label}`
            )
          );
        }
        if (item.currentVersion === null) {
          article.append(
            n(
              'p',
              'recovery-note',
              tr(
                'Der Projektordner fehlt. Der Stand kann nur als Kopie wiederhergestellt werden.',
                'The project folder is missing. The version can only be restored as a copy.'
              )
            )
          );
        }
        for (const area of item.missingAreas) {
          article.append(n('p', 'recovery-note', `${tr('Fehlend', 'Missing')}: ${missingLabel(area)}`));
        }
        if (item.integrity === 'tail-damaged') {
          article.append(
            n(
              'p',
              'recovery-note',
              tr(
                'Das Ende der Wiederherstellungsdaten war unvollständig. Der gültige Teil wird angeboten; der Rest wurde isoliert.',
                'The end of the recovery data was incomplete. The valid part is offered; the rest was isolated.'
              )
            )
          );
        }
        if (item.integrity === 'damaged') {
          article.append(
            n(
              'p',
              'recovery-note',
              tr(
                'Die Wiederherstellungsdaten sind an einer Stelle beschädigt. Nur der gültige Anfang wird angeboten; der beschädigte Teil wird nicht ausgewertet.',
                'The recovery data is damaged at one point. Only the valid beginning is offered; the damaged part is not used.'
              )
            )
          );
        }
        if (entry.step === 'done') {
          article.append(resultBlock(entry), doneActions(entry));
          return article;
        }
        if (entry.step === 'copy-choice') {
          article.append(copyChoiceBlock(entry), copyChoiceActions(entry));
          return article;
        }
        if (entry.step === 'replace') {
          article.append(
            n(
              'p',
              'recovery-note',
              tr(
                'Vor dem Ersetzen wird automatisch eine vollständige Sicherung des aktuellen Stands angelegt.',
                'Before replacing, a complete backup of the current state is created automatically.'
              )
            ),
            replaceActions(entry)
          );
          return article;
        }
        if (entry.step === 'running')
          article.append(n('p', 'helper recovery-progress', progressLine(tr, entry.job?.progress)));
        const discardRow = n('div', 'recovery-discard');
        discardRow.append(
          n(
            'p',
            'helper',
            tr(
              'Verwerfen löscht die ungespeicherten Änderungen dieses Stands endgültig. Dafür ist eine Bestätigung nötig.',
              'Discarding permanently deletes the unsaved changes of this version. Confirmation is required.'
            )
          ),
          button(
            tr('Verwerfen', 'Discard'),
            () => discard(entry),
            'danger-text',
            entry.busy || entry.step === 'running'
          )
        );
        article.append(idleActions(entry), discardRow);
        return article;
      }

      function renderList() {
        if (!isCurrentView() || view) return;
        const head = [
          n(
            'p',
            'helper',
            tr(
              'Draftbound hat nach einem unerwarteten Ende ungespeicherte Änderungen gefunden. Es wird nichts automatisch überschrieben.',
              'Draftbound found unsaved changes after an unexpected end. Nothing is overwritten automatically.'
            )
          ),
        ];
        if (unavailable)
          head.push(
            n(
              'p',
              'recovery-note',
              tr(
                'Wiederherstellungsdaten können gerade nicht gesichert werden.',
                'Recovery data cannot be saved at the moment.'
              )
            )
          );
        body.replaceChildren(
          ...head,
          ...pending.map(card),
          button(
            tr('Schließen', 'Close'),
            closeFromButton,
            'quiet-button',
            pending.some((entry) => entry.busy)
          )
        );
      }

      dialog?.addEventListener?.('close', onClose);
      unsubscribe = events(onEvent) ?? null;
      renderList();
    });
  }

  return { show };
}
