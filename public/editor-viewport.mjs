import { registerTranslation, t } from './i18n.mjs';
import { documentLayout, normalizeTrim } from './document-layout.mjs';
import { createEditorPages, MIN_PAGE_ZOOM_PERCENT } from './page-view.mjs';

export const MIN_ZOOM_PERCENT = 50;
export { MIN_PAGE_ZOOM_PERCENT };
export const MAX_ZOOM_PERCENT = 300;
export const ZOOM_PRESETS = Object.freeze([50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300]);
// The measured width already excludes scroll-area padding; keep 16px on each side.
export const FIT_TOTAL_SIDE_GUTTER_PX = 32;

const CSS_PX_PER_MM = 96 / 25.4;
const STORAGE_PREFIX = 'draftbound-ui:editor-viewport:v1:';
const STATE_VERSION = 1;
const DEFAULT_STATE = Object.freeze({ mode: 'manual', zoomPercent: 100 });

for (const [de, en] of [
  ['Editorzoom', 'Editor zoom'],
  ['Verkleinern', 'Zoom out'],
  ['Vergrößern', 'Zoom in'],
  ['Zoomstufe', 'Zoom level'],
  ['Zoom auf 100 % zurücksetzen', 'Reset zoom to 100%'],
  ['Zoomstufen', 'Zoom presets'],
  ['An Seitenbreite anpassen', 'Fit width'],
  ['Breite', 'Fit'],
  ['Seitenansicht', 'Page view'],
])
  registerTranslation(de, en);

function finitePositive(value) {
  return Number.isFinite(value) && value > 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function numericValue(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return Number.NaN;
}

export function trimDimensionsMm(trim) {
  const { widthMm, heightMm } = documentLayout(trim);
  return { widthMm, heightMm };
}

export function logicalPaperWidthCssPx(trim) {
  return trimDimensionsMm(trim).widthMm * CSS_PX_PER_MM;
}

export function normalizeZoomPercent(value, fallback = 100, minimum = MIN_ZOOM_PERCENT) {
  const candidate = numericValue(value);
  const safeFallback = numericValue(fallback);
  const normalizedFallback = finitePositive(safeFallback)
    ? clamp(Math.round(safeFallback), minimum, MAX_ZOOM_PERCENT)
    : DEFAULT_STATE.zoomPercent;
  if (!finitePositive(candidate)) return normalizedFallback;
  return clamp(Math.round(candidate), minimum, MAX_ZOOM_PERCENT);
}

export function normalizeViewportState(value, minimum = MIN_ZOOM_PERCENT) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_STATE };
  const mode = value.mode === 'fit-width' ? 'fit-width' : 'manual';
  return { mode, zoomPercent: normalizeZoomPercent(value.zoomPercent, 100, minimum) };
}

export function parseViewportState(serialized, minimum = MIN_ZOOM_PERCENT) {
  if (typeof serialized !== 'string' || !serialized) return { ...DEFAULT_STATE };
  try {
    const parsed = JSON.parse(serialized);
    if (!parsed || parsed.version !== STATE_VERSION) return { ...DEFAULT_STATE };
    return normalizeViewportState(parsed, minimum);
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function serializeViewportState(value, minimum = MIN_ZOOM_PERCENT) {
  const state = normalizeViewportState(value, minimum);
  return JSON.stringify({ version: STATE_VERSION, mode: state.mode, zoomPercent: state.zoomPercent });
}

/** Return a whole-number zoom that fits the page inside the measured workspace. */
export function fitWidthZoomPercent(workspaceWidth, paperWidth, totalSidePadding = FIT_TOTAL_SIDE_GUTTER_PX, minimum = MIN_ZOOM_PERCENT) {
  if (
    !finitePositive(workspaceWidth) ||
    !finitePositive(paperWidth) ||
    !Number.isFinite(totalSidePadding) ||
    totalSidePadding < 0
  )
    return null;
  const rawPercent = ((workspaceWidth - totalSidePadding) / paperWidth) * 100;
  if (!Number.isFinite(rawPercent)) return null;
  return Math.floor(clamp(rawPercent, minimum, MAX_ZOOM_PERCENT));
}

/** Keep a restored range inside the viewport when its size changes after zoom. */
export function clampVisibleAnchorOffset(targetOffset, anchorSize, viewportSize, inset = 4) {
  if (
    !Number.isFinite(targetOffset) ||
    !Number.isFinite(anchorSize) ||
    anchorSize < 0 ||
    !finitePositive(viewportSize) ||
    !Number.isFinite(inset) ||
    inset < 0
  )
    return null;
  const safeInset = Math.min(inset, viewportSize / 2);
  const maximumOffset = Math.max(safeInset, viewportSize - anchorSize - safeInset);
  const result = clamp(targetOffset, safeInset, maximumOffset);
  return Number.isFinite(result) ? result : null;
}

/** Return the physical scroll-canvas size for a logical sheet and zoom percent. */
export function scaledPaperCanvasSize(logicalWidth, logicalHeight, zoomPercent, minimum = MIN_ZOOM_PERCENT) {
  if (!finitePositive(logicalWidth) || !finitePositive(logicalHeight) || !finitePositive(zoomPercent)) return null;
  const scale = normalizeZoomPercent(zoomPercent, 100, minimum) / 100;
  const width = logicalWidth * scale;
  const height = logicalHeight * scale;
  return finitePositive(width) && finitePositive(height) ? { width, height } : null;
}

function trimName(project) {
  return normalizeTrim(project?.trim);
}

function projectKey(projectId) {
  return `${STORAGE_PREFIX}${encodeURIComponent(projectId)}`;
}

function rectForRange(range) {
  try {
    const rects = range.getClientRects?.();
    if (rects?.length) {
      for (const rect of rects) {
        if (Number.isFinite(rect.top) && Number.isFinite(rect.left) && rect.height > 0) return rect;
      }
    }
    const rect = range.getBoundingClientRect?.();
    return rect && Number.isFinite(rect.top) && Number.isFinite(rect.left) && rect.height > 0 ? rect : null;
  } catch {
    return null;
  }
}

/**
 * Owns screen-only sheet width, document zoom, status-footer controls and the
 * project-scoped zoom UI preference. The project document is never modified.
 */
export function createEditorViewport({ paper, scroll, editor, footer, getProject, onGeometryChange, pageToggle, isVisible, onPageModeChange, memory } = {}) {
  if (
    !paper?.style ||
    !scroll?.addEventListener ||
    !editor?.ownerDocument ||
    !footer?.append ||
    typeof getProject !== 'function'
  ) {
    throw new TypeError('createEditorViewport requires paper, scroll, editor, footer and getProject.');
  }

  const doc = paper.ownerDocument;
  const win = doc.defaultView || globalThis;
  const listeners = [];
  let activeProjectId = null;
  let activeTrim = 'a5';
  let state = { ...DEFAULT_STATE };
  let paged = false;
  let logicalSpreadWidth = 0;
  let composing = false;
  let pendingPageMode;
  let logicalPaperHeight = 0;
  let disposed = false;
  let resizeObserver = null;
  let paperResizeObserver = null;
  let fitFrame = null;
  let paperMeasureFrame = null;
  let geometryFrame = null;
  let anchorFrame = null;

  const ownedPaperProperties = [
    '--document-width',
    '--document-height',
    '--document-margin-top',
    '--document-margin-right',
    '--document-margin-bottom',
    '--document-margin-left',
    'transform',
    'transform-origin',
  ];
  const originalPaperProperties = new Map(
    ownedPaperProperties.map((property) => [
      property,
      {
        value: paper.style.getPropertyValue(property),
        priority: paper.style.getPropertyPriority(property),
      },
    ])
  );
  const paperParent = paper.parentNode;
  if (!paperParent) throw new TypeError('The paper element must be attached before creating its viewport.');
  const paperCanvas = doc.createElement('div');
  paperCanvas.className = 'editor-paper-canvas';
  paperParent.insertBefore(paperCanvas, paper);
  paperCanvas.append(paper);
  const pages = pageToggle ? createEditorPages({paper, scroll, editor, footer, getProject, isVisible, translate:t, memory}) : null;
  const pageToggleLabel = pageToggle?.closest('label');
  const pageToggleText = pageToggleLabel?.querySelector('span');
  const supportsPageView = () => pages?.supported === true;
  const minimumZoom = () => paged ? MIN_PAGE_ZOOM_PERCENT : MIN_ZOOM_PERCENT;

  function requestFrame(callback) {
    if (typeof win.requestAnimationFrame === 'function')
      return { kind: 'raf', id: win.requestAnimationFrame(callback) };
    return { kind: 'timeout', id: win.setTimeout(callback, 16) };
  }

  function cancelFrame(frame) {
    if (!frame) return;
    if (frame.kind === 'raf' && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame.id);
    else win.clearTimeout(frame.id);
  }

  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }

  function currentProject() {
    try {
      return getProject() || null;
    } catch {
      return null;
    }
  }

  function currentProjectId(project = currentProject()) {
    return typeof project?.id === 'string' && project.id.trim() ? project.id : null;
  }

  function storage() {
    try {
      return win.localStorage;
    } catch {
      return null;
    }
  }

  function loadState(projectId) {
    if (!projectId) return { ...DEFAULT_STATE };
    try {
      return parseViewportState(storage()?.getItem(projectKey(projectId) + (paged ? ':pages' : '')), minimumZoom());
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  function persistState() {
    if (!activeProjectId) return;
    try {
      storage()?.setItem(projectKey(activeProjectId) + (paged ? ':pages' : ''), serializeViewportState(state, minimumZoom()));
    } catch {}
  }

  function stateSnapshot() {
    return { mode: state.mode, zoomPercent: state.zoomPercent };
  }

  function setStyleIfChanged(element, property, value) {
    if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
  }

  function updateCanvasSize() {
    const scale = state.zoomPercent / 100;
    const logicalWidth = logicalSpreadWidth || logicalPaperWidthCssPx(activeTrim);
    const physicalWidth = logicalWidth * scale;
    if (!finitePositive(physicalWidth)) return false;
    setStyleIfChanged(paperCanvas, 'width', `${physicalWidth.toFixed(4)}px`);
    const size = scaledPaperCanvasSize(logicalWidth, logicalPaperHeight, state.zoomPercent, minimumZoom());
    if (!size) return false;
    setStyleIfChanged(paperCanvas, 'height', `${size.height.toFixed(4)}px`);
    return true;
  }

  function applyPaperScale() {
    const scale = state.zoomPercent / 100;
    setStyleIfChanged(paper, 'transform-origin', 'top left');
    setStyleIfChanged(paper, 'transform', `scale(${scale})`);
    logicalSpreadWidth = pages?.updateLayout({
      enabled: paged, trim: activeTrim, zoomPercent: state.zoomPercent,
      workspaceWidth: paged ? measuredWorkspaceWidth() : null,
    }) || 0;
    updateCanvasSize();
  }

  function measurePaperHeight() {
    if (disposed) return false;
    let nextHeight = 0;
    try {
      nextHeight = paper.offsetHeight;
    } catch {}
    if (!finitePositive(nextHeight) || nextHeight === logicalPaperHeight) return false;
    logicalPaperHeight = nextHeight;
    updateCanvasSize();
    return true;
  }

  function schedulePaperMeasure() {
    if (disposed || paperMeasureFrame) return;
    paperMeasureFrame = requestFrame(() => {
      paperMeasureFrame = null;
      measurePaperHeight();
    });
  }

  function notifyGeometryChange() {
    if (disposed || typeof onGeometryChange !== 'function' || geometryFrame) return;
    geometryFrame = requestFrame(() => {
      geometryFrame = null;
      if (disposed) return;
      try {
        onGeometryChange(stateSnapshot());
      } catch {}
    });
  }

  function rangeAnchor() {
    const selection = doc.getSelection?.();
    if (!selection?.rangeCount) return null;
    let range;
    try {
      range = selection.getRangeAt(0);
    } catch {
      return null;
    }
    if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
    const rect = rectForRange(range);
    if (!rect) return null;
    const scrollRect = scroll.getBoundingClientRect();
    const top = rect.top - scrollRect.top - (scroll.clientTop || 0);
    const left = rect.left - scrollRect.left - (scroll.clientLeft || 0);
    if (top < -rect.height || top > scroll.clientHeight || left < -rect.width || left > scroll.clientWidth) return null;
    return { kind: 'range', range: range.cloneRange(), top, left };
  }

  function captureAnchor() {
    const range = rangeAnchor();
    if (range) return range;
    const maxTop = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    const maxLeft = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    return {
      kind: 'fraction',
      top: maxTop > 0 ? clamp(scroll.scrollTop / maxTop, 0, 1) : 0,
      left: maxLeft > 0 ? clamp(scroll.scrollLeft / maxLeft, 0, 1) : 0,
    };
  }

  function restoreAnchor(anchor) {
    if (!anchor || disposed) return;
    if (anchor.kind === 'range') {
      if (!editor.contains(anchor.range.startContainer) || !editor.contains(anchor.range.endContainer)) return;
      const rect = rectForRange(anchor.range);
      if (!rect) return;
      const scrollRect = scroll.getBoundingClientRect();
      const top = rect.top - scrollRect.top - (scroll.clientTop || 0);
      const left = rect.left - scrollRect.left - (scroll.clientLeft || 0);
      const targetTop = clampVisibleAnchorOffset(anchor.top, rect.height, scroll.clientHeight);
      const deltaTop = top - targetTop;
      if (targetTop !== null && Number.isFinite(deltaTop)) scroll.scrollTop += deltaTop;
      const targetLeft = clampVisibleAnchorOffset(anchor.left, rect.width, scroll.clientWidth);
      const deltaLeft = left - targetLeft;
      if (targetLeft !== null && Number.isFinite(deltaLeft)) scroll.scrollLeft += deltaLeft;
      return;
    }
    const maxTop = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    const maxLeft = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    scroll.scrollTop = clamp(anchor.top * maxTop, 0, maxTop);
    scroll.scrollLeft = clamp(anchor.left * maxLeft, 0, maxLeft);
  }

  function scheduleAnchorRestore(anchor) {
    if (!anchor || disposed) return;
    cancelFrame(anchorFrame);
    anchorFrame = requestFrame(() => {
      anchorFrame = null;
      restoreAnchor(anchor);
    });
  }

  function updateControls() {
    if (pageToggle) {
      if (pageToggleLabel) pageToggleLabel.hidden = !activeProjectId || !supportsPageView();
      pageToggle.checked = paged;
      const label = t('Seitenansicht');
      if (pageToggleText && pageToggleText.textContent !== label) pageToggleText.textContent = label;
    }
    const sliderMinimum = String(minimumZoom());
    slider.min = sliderMinimum;
    slider.setAttribute('aria-valuemin', sliderMinimum);
    for (const option of pageZoomOptions) option.hidden = !paged;
    slider.value = String(state.zoomPercent);
    slider.setAttribute('aria-valuetext', `${state.zoomPercent} %`);
    valueOutput.textContent = `${state.zoomPercent} %`;
    resetButton.setAttribute(
      'aria-label',
      `${t('Zoomstufe')} ${state.zoomPercent} %, ${t('Zoom auf 100 % zurücksetzen')}`
    );
    fitButton.setAttribute('aria-pressed', String(state.mode === 'fit-width'));
    if (state.mode === 'fit-width') fitButton.dataset.active = 'true';
    else delete fitButton.dataset.active;
  }

  function commitZoom(mode, zoomPercent, { anchor = null, persist = true, forceGeometry = false } = {}) {
    const next = normalizeViewportState({ mode, zoomPercent }, minimumZoom());
    const zoomChanged = next.zoomPercent !== state.zoomPercent;
    const modeChanged = next.mode !== state.mode;
    state = next;
    if (zoomChanged) applyPaperScale();
    updateControls();
    if (persist && (zoomChanged || modeChanged)) persistState();
    if (zoomChanged) scheduleAnchorRestore(anchor);
    if (zoomChanged || forceGeometry) notifyGeometryChange();
    return zoomChanged || modeChanged;
  }

  function measuredWorkspaceWidth() {
    const rect = scroll.getBoundingClientRect();
    const clientWidth = scroll.clientWidth;
    const clientHeight = scroll.clientHeight;
    if (
      !finitePositive(rect.width) ||
      !finitePositive(rect.height) ||
      !finitePositive(clientWidth) ||
      !finitePositive(clientHeight)
    )
      return null;
    let left = 0;
    let right = 0;
    try {
      const style = win.getComputedStyle(scroll);
      left = Number.parseFloat(style.paddingLeft) || 0;
      right = Number.parseFloat(style.paddingRight) || 0;
    } catch {}
    const width = clientWidth - left - right;
    return finitePositive(width) ? width : null;
  }

  function recalculateFit(anchor = null) {
    if (disposed || state.mode !== 'fit-width') return false;
    const workspaceWidth = measuredWorkspaceWidth();
    if (!workspaceWidth) return false;
    const fitted = fitWidthZoomPercent(workspaceWidth, logicalPaperWidthCssPx(activeTrim), FIT_TOTAL_SIDE_GUTTER_PX, minimumZoom());
    if (fitted === null || fitted === state.zoomPercent) return false;
    return commitZoom('fit-width', fitted, { anchor: anchor || captureAnchor() });
  }

  function scheduleFit() {
    if (disposed || (!paged && state.mode !== 'fit-width') || fitFrame) return;
    fitFrame = requestFrame(() => {
      fitFrame = null;
      if (disposed) return;
      if (recalculateFit() || !paged) return;
      const anchor = captureAnchor(), previousWidth = logicalSpreadWidth;
      applyPaperScale();
      if (previousWidth !== logicalSpreadWidth) {
        schedulePaperMeasure();
        scheduleAnchorRestore(anchor);
        notifyGeometryChange();
      }
    });
  }

  function setZoom(mode, value) {
    if (disposed) return stateSnapshot();
    if (mode !== 'manual' && mode !== 'fit-width') throw new TypeError('Zoom mode must be manual or fit-width.');
    const anchor = captureAnchor();
    if (mode === 'fit-width') {
      commitZoom('fit-width', state.zoomPercent);
      recalculateFit(anchor);
    } else {
      commitZoom('manual', normalizeZoomPercent(value, state.zoomPercent, minimumZoom()), { anchor });
    }
    return stateSnapshot();
  }

  const host = doc.createElement('div');
  host.className = 'editor-viewport-controls';
  host.dataset.editorViewport = 'true';
  host.hidden = true;
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', t('Editorzoom'));

  function button({ id, className = '', label, text }) {
    const element = doc.createElement('button');
    element.id = id;
    element.dataset.testid = id;
    element.type = 'button';
    element.className = className;
    element.setAttribute('aria-label', t(label));
    element.title = t(label);
    element.textContent = text;
    return element;
  }

  const minusButton = button({ id: 'editor-zoom-out', className: 'editor-zoom-step', label: 'Verkleinern', text: '−' });
  const slider = doc.createElement('input');
  slider.id = 'editor-zoom-slider';
  slider.dataset.testid = slider.id;
  slider.className = 'editor-zoom-slider';
  slider.type = 'range';
  slider.min = String(MIN_ZOOM_PERCENT);
  slider.max = String(MAX_ZOOM_PERCENT);
  slider.step = '1';
  slider.setAttribute('aria-label', t('Zoomstufe'));
  slider.setAttribute('aria-valuemin', String(MIN_ZOOM_PERCENT));
  slider.setAttribute('aria-valuemax', String(MAX_ZOOM_PERCENT));

  const plusButton = button({ id: 'editor-zoom-in', className: 'editor-zoom-step', label: 'Vergrößern', text: '+' });
  const resetButton = doc.createElement('button');
  resetButton.id = 'editor-zoom-reset';
  resetButton.dataset.testid = resetButton.id;
  resetButton.type = 'button';
  resetButton.className = 'editor-zoom-reset';
  resetButton.title = t('Zoom auf 100 % zurücksetzen');
  const valueOutput = doc.createElement('output');
  valueOutput.id = 'editor-zoom-value';
  valueOutput.dataset.testid = valueOutput.id;
  valueOutput.htmlFor = slider.id;
  const zoomLabel = doc.createElement('span');
  zoomLabel.setAttribute('aria-hidden', 'true');
  zoomLabel.textContent = 'Zoom ';
  resetButton.append(zoomLabel, valueOutput);

  const presets = doc.createElement('select');
  presets.id = 'editor-zoom-presets';
  presets.dataset.testid = presets.id;
  presets.className = 'editor-zoom-presets';
  presets.setAttribute('aria-label', t('Zoomstufen'));
  const placeholder = doc.createElement('option');
  placeholder.value = '';
  placeholder.textContent = t('Zoomstufen');
  presets.append(placeholder);
  const pageZoomOptions = [];
  for (const preset of [25, 35, 40, ...ZOOM_PRESETS]) {
    const option = doc.createElement('option');
    option.value = String(preset);
    option.textContent = `${preset} %`;
    if (preset < MIN_ZOOM_PERCENT) pageZoomOptions.push(option);
    presets.append(option);
  }
  const fitOption = doc.createElement('option');
  fitOption.value = 'fit-width';
  fitOption.textContent = t('An Seitenbreite anpassen');
  presets.append(fitOption);

  const fitButton = button({
    id: 'editor-zoom-fit-width',
    className: 'editor-zoom-fit-width',
    label: 'An Seitenbreite anpassen',
    text: t('Breite'),
  });
  host.append(minusButton, slider, plusButton, resetButton, presets, fitButton);
  footer.append(host);

  listen(minusButton, 'click', () => setZoom('manual', state.zoomPercent - 10));
  listen(plusButton, 'click', () => setZoom('manual', state.zoomPercent + 10));
  listen(slider, 'input', () => setZoom('manual', Number(slider.value)));
  listen(resetButton, 'click', () => setZoom('manual', 100));
  listen(presets, 'change', () => {
    if (presets.value === 'fit-width') setZoom('fit-width');
    else if (presets.value) setZoom('manual', Number(presets.value));
    presets.value = '';
  });
  listen(fitButton, 'click', () => setZoom('fit-width'));
  listen(win, 'resize', scheduleFit);

  function applyLayoutGeometry() {
    const profile = documentLayout(activeTrim);
    paper.style.setProperty('--document-width', logicalPaperWidthCssPx(activeTrim).toFixed(4) + 'px');
    paper.style.setProperty('--document-height', profile.heightMm + 'mm');
    for (const side of ['top', 'right', 'bottom', 'left'])
      paper.style.setProperty('--document-margin-' + side, profile.margins[side] + 'mm');
  }

  function projectChanged() {
    if (disposed) return stateSnapshot();
    const project = currentProject();
    const nextId = currentProjectId(project);
    const projectSwitched = nextId !== activeProjectId;
    const nextTrim = trimName(project);
    const trimChanged = nextTrim !== activeTrim;
    const anchor = !projectSwitched && trimChanged ? captureAnchor() : null;
    const wasPaged = paged;
    if (projectSwitched) {
      activeProjectId = nextId;
      pendingPageMode = undefined;
      paged = false;
      try { paged = !!nextId && supportsPageView() && storage()?.getItem(projectKey(nextId) + ':page-view') === 'on'; } catch {}
      state = loadState(nextId);
    }
    host.hidden = !nextId;
    activeTrim = nextTrim;
    if (trimChanged) applyLayoutGeometry();
    applyPaperScale();
    pages?.refresh();
    if (wasPaged !== paged) onPageModeChange?.(paged);
    schedulePaperMeasure();
    updateControls();
    notifyGeometryChange();
    if (anchor && trimChanged) scheduleAnchorRestore(anchor);
    if (state.mode === 'fit-width') {
      if (trimChanged) recalculateFit(anchor);
      else scheduleFit();
    }
    return stateSnapshot();
  }

  function refresh() {
    if (disposed) return stateSnapshot();
    const project = currentProject();
    if (currentProjectId(project) !== activeProjectId) return projectChanged();
    const nextTrim = trimName(project);
    if (nextTrim !== activeTrim) {
      const anchor = captureAnchor();
      activeTrim = nextTrim;
      applyLayoutGeometry();
      applyPaperScale();
      schedulePaperMeasure();
      notifyGeometryChange();
      if (state.mode === 'fit-width') recalculateFit(anchor);
      else scheduleAnchorRestore(anchor);
    }
    host.hidden = !activeProjectId;
    pages?.refresh();
    updateControls();
    schedulePaperMeasure();
    if (state.mode === 'fit-width') scheduleFit();
    return stateSnapshot();
  }

  if (typeof win.ResizeObserver === 'function') {
    resizeObserver = new win.ResizeObserver(() => scheduleFit());
    try {
      resizeObserver.observe(scroll, { box: 'content-box' });
    } catch {
      resizeObserver.observe(scroll);
    }
    paperResizeObserver = new win.ResizeObserver(() => schedulePaperMeasure());
    try {
      paperResizeObserver.observe(paper, { box: 'border-box' });
    } catch {
      paperResizeObserver.observe(paper);
    }
  }

  function setPageView(enabled) {
    if (disposed || !activeProjectId || !supportsPageView()) return false;
    const next = enabled === true;
    if (composing) {
      pendingPageMode = { id: activeProjectId, enabled: next };
      return paged;
    }
    if (next === paged) return paged;
    const anchor = captureAnchor();
    paged = next;
    state = loadState(activeProjectId);
    try { storage()?.setItem(projectKey(activeProjectId) + ':page-view', paged ? 'on' : 'off'); } catch {}
    applyPaperScale();
    onPageModeChange?.(paged);
    updateControls();
    pages?.refresh();
    schedulePaperMeasure();
    scheduleAnchorRestore(anchor);
    notifyGeometryChange();
    if (state.mode === 'fit-width') recalculateFit(anchor);
    return paged;
  }
  if (pageToggle) {
    listen(pageToggleLabel ?? pageToggle, 'mousedown', event => event.preventDefault());
    listen(pageToggle, 'change', () => {
      setPageView(pageToggle.checked);
      pageToggle.checked = paged;
    });
    listen(editor, 'compositionstart', () => { composing = true; });
    listen(editor, 'compositionend', () => {
      composing = false;
      const pending = pendingPageMode;
      pendingPageMode = undefined;
      if (pending?.id === activeProjectId) win.queueMicrotask(() => {
        if (pending.id === activeProjectId) setPageView(pending.enabled);
      });
    });
  }
  listen(editor, 'input', schedulePaperMeasure);

  function dispose() {
    if (disposed) return;
    disposed = true;
    resizeObserver?.disconnect();
    resizeObserver = null;
    paperResizeObserver?.disconnect();
    paperResizeObserver = null;
    for (const remove of listeners) remove();
    listeners.length = 0;
    cancelFrame(fitFrame);
    cancelFrame(paperMeasureFrame);
    cancelFrame(geometryFrame);
    cancelFrame(anchorFrame);
    fitFrame = paperMeasureFrame = geometryFrame = anchorFrame = null;
    host.remove();
    pages?.dispose();
    for (const [property, original] of originalPaperProperties) {
      if (original.value) paper.style.setProperty(property, original.value, original.priority);
      else paper.style.removeProperty(property);
    }
    if (paperCanvas.parentNode && paper.parentNode === paperCanvas) {
      paperCanvas.parentNode.insertBefore(paper, paperCanvas);
    }
    paperCanvas.remove();
  }

  applyLayoutGeometry();
  applyPaperScale();
  measurePaperHeight();
  updateControls();
  return {
    projectChanged, refresh, dispose, getState: stateSnapshot, setZoom,
    isPageView: () => paged, supportsPageView, setPageView,
    pageGeometry: () => pages?.columnGeometry?.(),
    visiblePageTextRects: () => paged ? pages?.visibleContentRects?.(24) : undefined,
    visibleImageDropPages: () => paged ? pages?.visibleDropPages?.(32) : undefined,
    refreshPageContent: location => pages?.refresh(location),
    // A new physical extent must be scrollable before the anchor is restored.
    measureBookWindow() {
      if (paged) pages?.measureWindow?.();
      measurePaperHeight();
    },
  };
}
