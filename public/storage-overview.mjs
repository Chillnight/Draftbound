// W7-BackupRecovery: storage overview (R-70..R-73, Original §7). Renders api.overview() results and measure progress events.
// Measuring runs in the bulk worker; this module only reads results, never scans directories, and runs no timers.
import {
  COLOR_BAND_LABELS,
  COLOR_BAND_NAMES,
  STAGE_NOTE,
  colorBand,
  errorCodeOf,
  formatAreaValue,
  formatBytes,
  formatMoment,
  storageErrorText,
} from './storage-format.mjs';

const AREAS = ['project', 'snapshots', 'primary', 'secondary', 'recovery'];
// W7-BackupRecovery: row titles and notes (DE/EN). Snapshots live in the project folder and are not counted again in the project value.
const AREA_TEXT = Object.freeze({
  project: Object.freeze({
    de: ['Projekt', 'Projektdatei und eingebundene Anhänge. Schnappschüsse stehen separat darunter.'],
    en: ['Project', 'Project file and embedded attachments. Snapshots are listed separately below.'],
  }),
  snapshots: Object.freeze({
    de: ['Manuelle Schnappschüsse', 'Liegen im Projektordner und sind im Projektwert nicht nochmals enthalten.'],
    en: ['Manual snapshots', 'Stored in the project folder and not counted again in the project value.'],
  }),
  primary: Object.freeze({
    de: ['Hauptbackups', 'Höchstens drei automatische Stände pro Projekt.'],
    en: ['Main backups', 'At most three automatic states per project.'],
  }),
  secondary: Object.freeze({
    de: ['Zweitkopien', 'Höchstens drei zusätzliche Kopien pro Projekt. Nur wenn doppelte Backups aktiviert sind.'],
    en: ['Second copies', 'At most three additional copies per project. Only when double backups are enabled.'],
  }),
  recovery: Object.freeze({
    de: ['Crash-Recovery', 'Ungespeicherte Änderungen, bis sie dauerhaft gespeichert sind.'],
    en: ['Crash recovery', 'Unsaved changes until they are stored permanently.'],
  }),
});
const TOTAL_TEXT = Object.freeze({
  de: ['Gesamt verwaltet', 'Jeder Ort wird nur einmal gezählt. Geteilte Daten erscheinen nicht doppelt.'],
  en: ['Total managed', 'Each location is counted once. Shared data does not appear twice.'],
});
const MAX_BYTES_TEXT = Number.MAX_SAFE_INTEGER;

// W7-BackupRecovery: a result is measuring while any area or the total reports state 'measuring'.
function isMeasuring(result) {
  if (!result || typeof result !== 'object') return false;
  return result.total?.state === 'measuring' || AREAS.some((area) => result.areas?.[area]?.state === 'measuring');
}

export function createStorageOverview({ api, host, uiLanguage, now = Date.now }) {
  if (!api || typeof api.overview !== 'function' || typeof api.cancelJob !== 'function')
    throw new TypeError('W7-BackupRecovery: overview needs api.overview and api.cancelJob.');
  if (!host) throw new TypeError('W7-BackupRecovery: overview needs a host element.');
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
  const button = (className, handler) => {
    const node = el('button', className);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };

  // Chrome: static parts built once, so the buttons keep focus while results are repainted.
  const root = el('section', 'storage-overview');
  const heading = el('h2', 'storage-title');
  const measured = el('p', 'helper storage-measured');
  const remeasure = button('quiet-button storage-remeasure', () => refresh({ user: true }));
  const cancelButton = button('quiet-button storage-cancel', () => cancel());
  const actions = el('div', 'storage-actions');
  actions.append(remeasure, cancelButton);
  const progress = el('p', 'helper storage-progress');
  progress.setAttribute('role', 'status');
  progress.setAttribute('aria-live', 'polite');
  const failureLine = el('p', 'storage-error');
  failureLine.setAttribute('role', 'alert');
  const content = el('div', 'storage-content');
  root.append(heading, measured, actions, progress, failureLine, content);
  host.append(root);

  let disposed = false,
    lastResult = null,
    inFlight = null,
    queued = false,
    cancelling = false,
    noJob = false;
  let measureJob = null,
    progressEvent = null,
    failure = null,
    unsubscribeProgress = null,
    unsubscribeLanguage = null;

  // W7-BackupRecovery: one request at a time; a user click while one is running joins it (no second call), a finished measure event queues one re-read.
  function refresh({ user = false } = {}) {
    if (disposed) return Promise.resolve(lastResult);
    if (inFlight) return inFlight;
    // A user action clears earlier messages; cancel and event messages otherwise stay until then.
    if (user) failure = null;
    inFlight = (async () => {
      try {
        const result = await api.overview();
        if (!disposed) {
          lastResult = result;
          if (failure?.source === 'call') failure = null;
          // W7-BackupRecovery: a measuring result carries its jobId (SCHNITTSTELLEN §14a); without it nothing can be cancelled and the page says so.
          const jobId = typeof result?.jobId === 'string' && result.jobId ? result.jobId : null;
          noJob = isMeasuring(result) && jobId === null;
          measureJob = isMeasuring(result) ? jobId : null;
          if (noJob) failure = { code: 'E_STORAGE_INVALID_INPUT', key: 'no-job', source: 'call' };
          if (!isMeasuring(result)) progressEvent = null;
        }
      } catch (error) {
        if (!disposed) failure = { code: errorCodeOf(error), key: null, source: 'call' };
      } finally {
        inFlight = null;
      }
      if (disposed) return lastResult;
      paint();
      if (queued) {
        queued = false;
        return refresh();
      }
      return lastResult;
    })();
    paint();
    return inFlight;
  }
  function requestRefresh() {
    if (disposed) return;
    if (inFlight) queued = true;
    else refresh();
  }

  async function cancel() {
    if (disposed || cancelling || !measureJob) return;
    cancelling = true;
    paint();
    try {
      const cancelled = await api.cancelJob(measureJob);
      if (!disposed && cancelled !== true) failure = { code: null, key: 'finished', source: 'cancel' };
    } catch (error) {
      if (!disposed) failure = { code: errorCodeOf(error), key: null, source: 'call' };
    } finally {
      cancelling = false;
    }
    if (disposed) return;
    paint();
    requestRefresh();
  }

  // W7-BackupRecovery: measure progress (kind 'measure' only); terminal events trigger one re-read of the cached result.
  function onProgressEvent(event) {
    if (disposed || !event || event.kind !== 'measure') return;
    if (event.state === 'queued' || event.state === 'running') {
      if (!measureJob && isMeasuring(lastResult) && !noJob)
        measureJob = typeof event.jobId === 'string' ? event.jobId : null;
      if (measureJob && event.jobId !== measureJob) return;
      progressEvent = event;
      paintProgress();
      return;
    }
    if (measureJob && event.jobId !== measureJob) return;
    if (event.state === 'failed')
      failure = { code: typeof event.errorCode === 'string' ? event.errorCode : null, key: null, source: 'event' };
    measureJob = null;
    progressEvent = null;
    paint();
    requestRefresh();
  }

  function progressText() {
    const head = tr('Wird gemessen …', 'Measuring …');
    const event = progressEvent;
    if (!event) return `${head} ${tr('Du kannst weiterarbeiten.', 'You can keep working.')}`;
    const parts = [];
    if (Number.isSafeInteger(event.itemsDone) && event.itemsDone >= 0)
      parts.push(`${event.itemsDone} ${tr('Dateien', 'files')}`);
    if (Number.isSafeInteger(event.bytesDone) && event.bytesDone >= 0 && event.bytesDone <= MAX_BYTES_TEXT)
      parts.push(formatBytes(event.bytesDone, lang()));
    return `${head} ${parts.join(' · ')}`.trim();
  }

  function failureText() {
    if (!failure) return '';
    if (failure.key === 'finished')
      return tr('Die Messung ist bereits beendet.', 'The measurement has already finished.');
    if (failure.key === 'no-job')
      return `${tr('Die Messung meldet keinen Auftrag. Abbrechen ist deshalb nicht möglich.', 'The measurement reports no job. Cancelling is therefore not possible.')} (${failure.code})`;
    const code = failure.code ? ` (${failure.code})` : '';
    return `${storageErrorText(failure.code, lang())}${code}`;
  }

  function paintProgress() {
    progress.textContent = isMeasuring(lastResult) ? progressText() : '';
    progress.hidden = !progress.textContent;
  }

  function bandLabel(band) {
    return COLOR_BAND_LABELS[band][lang()];
  }

  // W7-BackupRecovery: stepped bar, one segment per stage; the current stage is marked by an outline and a text line (never colour alone).
  function buildBar(bytes) {
    const bar = el('div', 'storage-bar');
    const { band, label } = colorBand(bytes);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${tr('Stufe', 'Level')}: ${label[lang()]}`);
    for (const name of COLOR_BAND_NAMES) {
      const segment = el('span', `storage-seg storage-band-${name}`);
      segment.setAttribute('title', bandLabel(name));
      if (name === band) {
        segment.classList.add('is-current');
        segment.setAttribute('aria-current', 'true');
      }
      bar.append(segment);
    }
    return bar;
  }

  function buildValueRow(areaValue) {
    let view;
    try {
      view = formatAreaValue(areaValue, lang(), now());
    } catch {
      view = { text: tr('Messwert nicht lesbar', 'Measurement not readable'), state: 'invalid', detail: null };
    }
    return { view, areaValue };
  }

  function buildTotal() {
    const section = el('section', 'storage-total');
    const [title, note] = TOTAL_TEXT[lang()];
    const row = buildValueRow(lastResult?.total);
    section.append(el('h3', 'storage-total-title', title), el('p', 'storage-total-value', row.view.text));
    if (row.view.detail) section.append(el('p', 'storage-area-detail', row.view.detail));
    if (row.view.state === 'ok') {
      section.append(
        buildBar(row.areaValue.bytes),
        el('p', 'storage-stage', `${tr('Stufe', 'Level')}: ${colorBand(row.areaValue.bytes).label[lang()]}`)
      );
    }
    section.append(el('p', 'helper storage-note', note));
    return section;
  }

  function buildAreaRow(key) {
    const [title, note] = AREA_TEXT[key][lang()];
    const areaValue = lastResult?.areas?.[key];
    const row = buildValueRow(areaValue);
    const item = el('li', `storage-area storage-area-${key}`);
    item.dataset.area = key;
    item.classList.add(`storage-state-${row.view.state}`);
    const head = el('div', 'storage-area-head');
    head.append(el('strong', 'storage-area-title', title), el('span', 'storage-area-value', row.view.text));
    item.append(head, el('p', 'helper storage-note', note));
    if (row.view.detail) item.append(el('p', 'storage-area-detail', row.view.detail));
    if (row.view.state === 'ok') {
      item.append(
        buildBar(areaValue.bytes),
        el('p', 'storage-stage', `${tr('Stufe', 'Level')}: ${colorBand(areaValue.bytes).label[lang()]}`)
      );
    }
    if (Number.isSafeInteger(areaValue?.freeBytes) && areaValue.freeBytes >= 0) {
      item.append(
        el(
          'p',
          'storage-free',
          `${tr('Freier Platz am Ort', 'Free space on this location')}: ${formatBytes(areaValue.freeBytes, lang())}`
        )
      );
    }
    return item;
  }

  function buildLegend() {
    const legend = el('section', 'storage-legend');
    const list = el('ul', 'storage-legend-list');
    for (const name of COLOR_BAND_NAMES) {
      const swatch = el('span', `storage-swatch storage-band-${name}`);
      swatch.setAttribute('aria-hidden', 'true');
      const item = el('li', 'storage-legend-item');
      item.append(swatch, el('span', 'storage-legend-label', bandLabel(name)));
      list.append(item);
    }
    legend.append(
      el('h3', 'storage-legend-title', tr('Farbstufen', 'Color levels')),
      list,
      el('p', 'helper storage-legend-note', STAGE_NOTE[lang()])
    );
    return legend;
  }

  function paint() {
    if (disposed) return;
    const L = lang(),
      busy = Boolean(inFlight) || isMeasuring(lastResult);
    heading.textContent = tr('Speicherübersicht', 'Storage overview');
    const moment = lastResult ? formatMoment(lastResult.measuredAt, now(), L) : null;
    measured.textContent = moment
      ? L === 'en'
        ? `Measured ${moment}`
        : `Gemessen ${moment}`
      : tr('Noch keine abgeschlossene Messung.', 'No completed measurement yet.');
    remeasure.textContent = tr('Neu messen', 'Measure again');
    remeasure.disabled = busy;
    cancelButton.textContent = tr('Messung abbrechen', 'Cancel measurement');
    cancelButton.hidden = !(isMeasuring(lastResult) && measureJob);
    cancelButton.disabled = cancelling;
    failureLine.textContent = failureText();
    failureLine.hidden = !failureLine.textContent;
    paintProgress();
    if (!lastResult) {
      content.replaceChildren(
        el(
          'p',
          'helper storage-note',
          inFlight
            ? tr('Wird geladen …', 'Loading …')
            : tr('Noch keine Messung vorhanden.', 'No measurement available yet.')
        )
      );
      return;
    }
    const areas = el('ul', 'storage-areas');
    for (const key of AREAS) areas.append(buildAreaRow(key));
    content.replaceChildren(buildTotal(), areas, buildLegend());
  }

  function onLanguage() {
    if (!disposed) paint();
  }

  if (typeof api.onProgress === 'function') {
    const off = api.onProgress(onProgressEvent);
    unsubscribeProgress = typeof off === 'function' ? off : null;
  }
  const win = globalThis.window;
  if (typeof win?.addEventListener === 'function') {
    win.addEventListener('draftbound-language', onLanguage);
    unsubscribeLanguage = () => win.removeEventListener?.('draftbound-language', onLanguage);
  }
  paint();

  function dispose() {
    if (disposed) return;
    disposed = true;
    unsubscribeProgress?.();
    unsubscribeLanguage?.();
    root.remove();
  }

  return { refresh, dispose };
}
