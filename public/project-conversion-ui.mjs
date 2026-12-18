import { storageTransition } from './storage-transition.mjs';

const PHASE_TEXT = Object.freeze({
  backup: Object.freeze({ de: 'Sicherung wird erstellt', en: 'Creating backup' }),
  verify: Object.freeze({ de: 'Sicherung wird geprüft', en: 'Verifying backup' }),
  convert: Object.freeze({ de: 'Projekt wird konvertiert', en: 'Converting project' }),
  commit: Object.freeze({ de: 'Änderungen werden abgeschlossen', en: 'Finishing changes' }),
});

const FAILURE_TEXT = Object.freeze({
  E_STORAGE_CONFLICT: Object.freeze({ de: 'Das Projekt wurde seit der Prüfung geändert. Prüfe es erneut, bevor du es öffnest.', en: 'The project changed after inspection. Inspect it again before opening it.' }),
  E_STORAGE_BUSY: Object.freeze({ de: 'Das Projekt wird gerade von Draftbound oder einem anderen Gerät verwendet.', en: 'The project is currently in use by Draftbound or another device.' }),
  E_STORAGE_CANCELLED: Object.freeze({ de: 'Die Konvertierung wurde abgebrochen. Das bisherige Projekt bleibt geöffnet.', en: 'Conversion was cancelled. The previous project remains open.' }),
  E_STORAGE_CORRUPT: Object.freeze({ de: 'Die Projektdaten oder ihre Sicherung konnten nicht vollständig geprüft werden.', en: 'The project data or its backup could not be fully verified.' }),
  E_STORAGE_UNSUPPORTED_VERSION: Object.freeze({ de: 'Dieses Projekt benötigt eine neuere Draftbound-Version.', en: 'This project needs a newer version of Draftbound.' }),
  E_STORAGE_NO_SPACE: Object.freeze({ de: 'Am Sicherungsort ist nicht genug freier Speicher für eine vollständige Projektsicherung.', en: 'There is not enough free space at the backup location for a complete project backup.' }),
  E_STORAGE_UNSAFE_PATH: Object.freeze({ de: 'Draftbound kann Projekte nur direkt auf einem festen lokalen Laufwerk konvertieren. Importiere das Projekt stattdessen als geschützte Kopie auf ein festes Laufwerk.', en: 'Draftbound can convert projects in place only on a fixed local drive. Import the project as a protected copy on a fixed drive instead.' }),
  E_STORAGE_UNAVAILABLE: Object.freeze({ de: 'Die Konvertierung konnte nicht sicher abgeschlossen werden. Das bisherige Projekt bleibt erhalten.', en: 'Conversion could not be completed safely. The previous project remains available.' }),
});

const REASON_TEXT = Object.freeze({
  'writer-active': Object.freeze({ de: 'Dieses Projekt ist noch in Draftbound geöffnet. Schließe das andere Fenster und versuche es erneut.', en: 'This project is still open in Draftbound. Close the other window and try again.' }),
  'series-writer-active': Object.freeze({ de: 'Die gemeinsame Serienwelt wird gerade bearbeitet. Warte, bis sie geschlossen ist.', en: 'The shared series data is being edited. Wait until it is closed.' }),
  'snapshot-reader-active': Object.freeze({ de: 'Ein Schnappschuss wird gerade gelesen. Warte, bis der Vorgang abgeschlossen ist.', en: 'A snapshot is being read. Wait until that operation finishes.' }),
  'recovery-writer-active': Object.freeze({ de: 'Die Wiederherstellungsdaten werden gerade bearbeitet. Warte und prüfe das Projekt erneut.', en: 'Recovery data is being edited. Wait and inspect the project again.' }),
  'attachment-missing': Object.freeze({ de: 'Mindestens eine Recherchedatei fehlt. Stelle sie aus einer Sicherung wieder her und prüfe das Projekt erneut.', en: 'At least one research file is missing. Restore it from a backup and inspect the project again.' }),
  'attachment-damaged': Object.freeze({ de: 'Mindestens eine Recherchedatei ist unvollständig oder beschädigt. Stelle zuerst eine vollständige Datei wieder her.', en: 'At least one research file is incomplete or damaged. Restore a complete file first.' }),
  'series-library-missing': Object.freeze({ de: 'Die Projektbibliothek mit der verknüpften Serienwelt ist nicht verfügbar.', en: 'The project library containing the linked series data is unavailable.' }),
  'series-missing': Object.freeze({ de: 'Die verknüpfte Serienwelt fehlt oder ist unvollständig.', en: 'The linked series data is missing or incomplete.' }),
  'manuscript-views-conflict': Object.freeze({ de: 'Das Manuskript enthält widersprüchliche Ansichten. Öffne es mit der passenden Draftbound-Version und gleiche die Ansichten dort ab.', en: 'The manuscript contains conflicting views. Open it with a compatible Draftbound version and reconcile the views there.' }),
  'series-schema-newer': Object.freeze({ de: 'Die Serienwelt benötigt eine neuere Draftbound-Version.', en: 'The series data needs a newer version of Draftbound.' }),
  'recovery-pending': Object.freeze({ de: 'Nicht gespeicherte Wiederherstellungsdaten müssen zuerst geöffnet oder verworfen werden.', en: 'Pending recovery data must be opened or discarded first.' }),
  'conversion-volume-unsafe': Object.freeze({ de: 'Draftbound kann Projekte nur direkt auf einem festen lokalen Laufwerk konvertieren. Importiere das Projekt stattdessen als geschützte Kopie auf ein festes Laufwerk.', en: 'Draftbound can convert projects in place only on a fixed local drive. Import the project as a protected copy on a fixed drive instead.' }),
});

export function projectConversionFailure(code, language = 'de', reason) {
  const reasonText = REASON_TEXT[reason];
  if (reasonText) return reasonText[language === 'en' ? 'en' : 'de'];
  const text = FAILURE_TEXT[code] ?? FAILURE_TEXT.E_STORAGE_UNAVAILABLE;
  return text[language === 'en' ? 'en' : 'de'];
}

export async function runProjectConversion({
  inspection,
  start,
  wait,
  cancel,
  onProgress,
  openModal,
  closeModal,
  setModalCancel = () => {},
  clearModalDirty = () => {},
  uiLanguage,
  document = globalThis.document,
}) {
  const language = typeof uiLanguage === 'function' ? uiLanguage() : uiLanguage;
  const english = language === 'en';
  const tr = (de, en) => (english ? en : de);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  if (!inspection || typeof inspection.planToken !== 'string' || typeof start !== 'function' || typeof wait !== 'function') {
    throw Object.assign(new Error('A conversion inspection and job handlers are required.'), { code: 'E_STORAGE_INVALID_INPUT' });
  }

  const mixed = inspection.kind === 'mixed';
  const body = openModal(mixed ? tr('Gemischte Projektdaten erkannt', 'Mixed project data detected') : tr('Alte Projektversion erkannt', 'Older project format detected'));
  body.setAttribute('role', 'alertdialog');
  body.setAttribute('aria-live', 'polite');
  const title = typeof inspection.title === 'string' && inspection.title.trim() ? inspection.title.trim() : tr('Dieses Projekt', 'This project');
  const transition = storageTransition(inspection, language);
  body.append(
    el('p', '', mixed
      ? tr(`„${title}“ enthält Daten aus nicht zusammenpassenden Projektformaten. Draftbound erstellt daraus eine geschützte neue Kopie; das Original bleibt unverändert.`, `“${title}” contains data from incompatible project formats. Draftbound will create a protected new copy; the original stays unchanged.`)
      : tr(`„${title}“ muss in ein neues Projektformat überführt werden, bevor du den Roman bearbeiten kannst.`, `“${title}” needs to be converted to a newer project format before you can edit it.`)),
    el('p', 'helper', mixed
      ? tr(`Projektformat ${transition}. Vor der Kopie erstellt und prüft Draftbound die vollständige Sicherung „pre-conversion“.`, `Project format ${transition}. Before making the copy, Draftbound creates and verifies the complete “pre-conversion” backup.`)
      : tr(`Projektformat ${transition}. Draftbound erstellt und prüft zuerst die vollständige Projektsicherung „pre-conversion“.`, `Project format ${transition}. Draftbound will first create and verify a full project backup named “pre-conversion”.`))
  );
  const technical = el('details', 'conversion-technical-details');
  technical.append(el('summary', '', tr('Technische Details und Sicherungsort', 'Technical details and backup location')));
  const technicalLines = [];
  if (typeof inspection.reason === 'string') technicalLines.push(inspection.reason);
  if (typeof inspection.code === 'string') technicalLines.push(inspection.code);
  if (typeof inspection.identity === 'string') technicalLines.push(inspection.identity);
  technical.append(el('pre', 'helper', technicalLines.join('\n') || tr('Keine weiteren Details verfügbar.', 'No additional details available.')));
  body.append(technical);
  const actions = el('div', 'modal-actions');
  const cancelButton = el('button', 'quiet-button', tr('Abbrechen', 'Cancel'));
  cancelButton.type = 'button';
  const acceptButton = el('button', 'primary-button', mixed ? tr('Geschützte Kopie erstellen', 'Create protected copy') : tr('Sichern und konvertieren', 'Back up and convert'));
  acceptButton.type = 'button';
  actions.append(cancelButton, acceptButton);
  body.append(actions);
  cancelButton.focus();

  const confirmed = await new Promise((resolve) => {
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      setModalCancel(undefined);
      clearModalDirty();
      resolve(answer);
    };
    setModalCancel(() => { finish(false); return true; });
    cancelButton.addEventListener('click', async () => {
      finish(false);
      await closeModal();
    });
    acceptButton.addEventListener('click', () => finish(true));
  });
  if (!confirmed) return { state: 'cancelled', errorCode: 'E_STORAGE_CANCELLED' };

  body.replaceChildren();
  const progressText = el('p', '', PHASE_TEXT.backup[english ? 'en' : 'de']);
  const progress = el('progress', 'conversion-progress');
  progress.max = 100;
  progress.removeAttribute('value');
  const phaseHint = el('p', 'helper', tr(
    'Du kannst bis zum Abschluss der Veröffentlichung abbrechen. Danach wird der geprüfte Vorgang abgeschlossen.',
    'You can cancel until the changes are published. After that, Draftbound will finish the verified operation.'
  ));
  const progressActions = el('div', 'modal-actions');
  const stopButton = el('button', 'quiet-button', tr('Abbrechen', 'Cancel'));
  stopButton.type = 'button';
  progressActions.append(stopButton);
  body.append(progressText, progress, phaseHint, progressActions);
  let phase = 'backup';
  let jobId = null;
  let stopListening = null;
  let cancelPending = false;
  const buffered = [];
  const update = (event) => {
    if (!event || event.kind !== 'conversion') return;
    if (!jobId) {
      if (buffered.length < 20) buffered.push(event);
      return;
    }
    if (event.jobId !== jobId) return;
    if (Object.hasOwn(PHASE_TEXT, event.phase)) {
      phase = event.phase;
      progressText.textContent = PHASE_TEXT[phase][english ? 'en' : 'de'];
    }
    const percent = Number.isInteger(event.progress)
      ? event.progress
      : Number.isSafeInteger(event.bytesDone) && Number.isSafeInteger(event.bytesTotal) && event.bytesTotal > 0
        ? Math.max(0, Math.min(99, Math.floor((event.bytesDone / event.bytesTotal) * 100)))
        : null;
    if (percent !== null) {
      progress.value = percent;
      progress.setAttribute('value', String(percent));
    }
    const committing = phase === 'commit';
    stopButton.disabled = committing || cancelPending;
    phaseHint.textContent = committing
      ? tr('Die geprüften Änderungen werden abgeschlossen. Bitte warte.', 'Finishing the verified changes. Please wait.')
      : tr('Du kannst bis zum Abschluss der Veröffentlichung abbrechen. Danach wird der geprüfte Vorgang abgeschlossen.',
        'You can cancel until the changes are published. After that, Draftbound will finish the verified operation.');
  };
  stopListening = typeof onProgress === 'function' ? onProgress(update) : null;
  const requestCancel = async () => {
    if (phase === 'commit' || !jobId || typeof cancel !== 'function') {
      phaseHint.textContent = tr('Die geprüften Änderungen werden abgeschlossen. Bitte warte.', 'Finishing the verified changes. Please wait.');
      return false;
    }
    cancelPending = true;
    stopButton.disabled = true;
    const accepted = await cancel(jobId).catch(() => false);
    if (!accepted) {
      cancelPending = false;
      stopButton.disabled = phase === 'commit';
      phaseHint.textContent = tr('Der Vorgang ist bereits beim Abschluss. Bitte warte.', 'The operation is already finishing. Please wait.');
      return false;
    }
    return true;
  };
  setModalCancel(requestCancel);
  stopButton.addEventListener('click', async () => {
    if (!(await requestCancel())) return;
    setModalCancel(undefined);
    clearModalDirty();
    await closeModal();
  });

  try {
    const started = await start(inspection.planToken);
    if (typeof started?.jobId !== 'string' || !started.jobId) throw Object.assign(new Error('Conversion did not start.'), { code: 'E_STORAGE_UNAVAILABLE' });
    jobId = started.jobId;
    for (const event of buffered.splice(0)) update(event);
    const result = await wait(jobId);
    stopListening?.();
    stopListening = null;
    setModalCancel(undefined);
    clearModalDirty();
    await closeModal();
    return result;
  } catch (error) {
    stopListening?.();
    setModalCancel(undefined);
    clearModalDirty();
    await closeModal();
    return { state: 'failed', errorCode: typeof error?.code === 'string' ? error.code : 'E_STORAGE_UNAVAILABLE' };
  }
}

export function projectConversionPhaseText(phase, language = 'de') {
  return PHASE_TEXT[phase]?.[language === 'en' ? 'en' : 'de'] ?? (language === 'en' ? 'Preparing conversion' : 'Konvertierung wird vorbereitet');
}
