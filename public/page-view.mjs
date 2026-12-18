import { appendBlocks } from './editor-dom.mjs';
import { chapterLayoutCost } from './editor-memory.mjs';
import { applyChapterTitleStyle } from './format-tools.mjs';
import { documentLayout, normalizeTrim } from './document-layout.mjs';
import { registerTranslation, t } from './i18n.mjs';

const CSS_PX_PER_MM = 96 / 25.4;
const DEFAULT_SHEET_GAP = 28;
const MAX_VISIBLE_SHEET_ELEMENTS = 240;
export const MIN_PAGE_ZOOM_PERCENT = 25;

for (const [de, en] of [
  ['Seitenansicht', 'Page view'],
  ['Sichtbar', 'Visible'],
  ['Buch', 'Book'],
  ['Seiten', 'pages'],
  ['wird ermittelt …', 'measuring …'],
  ['pausiert (Arbeitsspeicher)', 'paused (memory)'],
  ['Die Buchseitenzahl wird im Hintergrund ermittelt.', 'The book page count is being measured in the background.'],
]) registerTranslation(de, en);

function positive(value) {
  return Number.isFinite(value) && value > 0;
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function cssPx(value, fallback = Number.NaN) {
  if (typeof value !== 'string') return fallback;
  const match = value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(px|pt|mm|cm|in)?$/i);
  if (!match) return fallback;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return fallback;
  const unit = (match[2] || 'px').toLowerCase();
  const scale =
    unit === 'mm' ? CSS_PX_PER_MM :
    unit === 'cm' ? 10 * CSS_PX_PER_MM :
    unit === 'in' ? 96 :
    unit === 'pt' ? 96 / 72 : 1;
  return amount * scale;
}

function normalizeZoomPercent(value) {
  return Number.isFinite(value) ? Math.min(300, Math.max(MIN_PAGE_ZOOM_PERCENT, Math.round(value))) : 100;
}

/** Infer the outer paper transform, including fractional zooms and hidden zero-size surfaces. */
export function scalePercentFromRects(logicalWidth, physicalWidth) {
  if (!positive(logicalWidth) || !positive(physicalWidth)) return null;
  return Math.min(300, Math.max(MIN_PAGE_ZOOM_PERCENT, Math.round((physicalWidth / logicalWidth) * 100)));
}

/** Return logical sheet and column dimensions for a one-to-three sheet spread. */
export function calculatePageGeometry({
  trim = 'a5',
  zoomPercent = 100,
  workspaceWidth = 0,
  contentWidth = 0,
  sheetGap = DEFAULT_SHEET_GAP,
} = {}) {
  const layout = documentLayout(normalizeTrim(trim));
  const pageWidth = layout.widthMm * CSS_PX_PER_MM;
  const trimHeight = layout.heightMm * CSS_PX_PER_MM;
  const margins = Object.fromEntries(
    Object.entries(layout.margins).map(([side, value]) => [side, value * CSS_PX_PER_MM]),
  );
  const scale = normalizeZoomPercent(zoomPercent) / 100;
  const maxContentWidth = Math.max(1, pageWidth - margins.left - margins.right - 2);
  const columnWidth = positive(contentWidth) ? Math.min(contentWidth, maxContentWidth) : maxContentWidth;
  // Blink lays out column-height and row-gap separately in 1/64 CSS pixels.
  // Align both before accumulating rows so the paper cannot drift away from text.
  const layoutPixels = value => Math.floor(value * 64) / 64;
  const columnHeight = layoutPixels(Math.max(1, trimHeight - margins.top - margins.bottom));
  const gap = Math.max(0, finiteOr(sheetGap, DEFAULT_SHEET_GAP));
  const interiorWidth = Math.max(1, pageWidth - margins.left - margins.right);
  const centeredExtra = Math.max(0, (interiorWidth - columnWidth) / 2);
  const insetLeft = margins.left + centeredExtra;
  const insetRight = margins.right + centeredExtra;
  const columnGap = pageWidth + gap - columnWidth;
  const rowGap = layoutPixels(margins.top + margins.bottom + gap);
  const pitchX = pageWidth + gap;
  const pitchY = columnHeight + rowGap;
  const pageHeight = pitchY - gap;
  const availableLogicalWidth = positive(workspaceWidth) ? workspaceWidth / scale : pageWidth;
  let columnsPerRow = 1;
  for (let count = 2; count <= 3; count++) {
    if (count * pageWidth + (count - 1) * gap <= availableLogicalWidth) columnsPerRow = count;
  }
  const spreadWidth = columnsPerRow * pageWidth + (columnsPerRow - 1) * gap;
  return {
    pageWidth,
    pageHeight,
    contentWidth: columnWidth,
    contentHeight: columnHeight,
    columnGap,
    rowGap,
    pagePitchX: pitchX,
    pagePitchY: pitchY,
    insetLeft,
    insetTop: margins.top,
    insetRight,
    insetBottom: margins.bottom,
    paperMarginLeft: margins.left,
    paperMarginTop: margins.top,
    columnsPerRow,
    zoomPercent: normalizeZoomPercent(zoomPercent),
    spreadWidth,
    flowWidth: spreadWidth - insetLeft - insetRight,
    sheetGap: gap,
  };
}

/** Map a native fragment rectangle to its one-based sheet number. */
export function pageNumberForRect(rect, flowRect, geometry, zoomPercent = geometry?.zoomPercent ?? 100) {
  if (!rect || !flowRect || !geometry || !positive(geometry.pagePitchX) || !positive(geometry.pagePitchY)) return null;
  const scale = normalizeZoomPercent(zoomPercent) / 100;
  const offsetX = (rect.left - flowRect.left) / scale;
  const offsetY = (rect.top - flowRect.top) / scale;
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null;
  const column = Math.min(geometry.columnsPerRow - 1, Math.max(0, Math.floor(Math.max(0, offsetX + 0.25) / geometry.pagePitchX)));
  const tolerance = Math.max(0.25, Math.abs(offsetY) * 2 ** -23);
  const row = Math.max(0, Math.floor(Math.max(0, offsetY + tolerance) / geometry.pagePitchY));
  return row * geometry.columnsPerRow + column + 1;
}

/** Count sheet frames intersecting a viewport, given their physical origin. */
export function countVisibleSheets({
  areaRect,
  viewportRect,
  pageCount,
  pageWidth,
  pageHeight,
  sheetGap,
  zoomPercent = 100,
  columnsPerRow = 1,
} = {}) {
  if (!areaRect || !viewportRect || !positive(pageWidth) || !positive(pageHeight) || !positive(pageCount)) return 0;
  const scale = normalizeZoomPercent(zoomPercent) / 100;
  const pitchX = (pageWidth + Math.max(0, finiteOr(sheetGap, 0))) * scale;
  const pitchY = (pageHeight + Math.max(0, finiteOr(sheetGap, 0))) * scale;
  const width = pageWidth * scale;
  const height = pageHeight * scale;
  const firstColumn = Math.max(0, Math.floor((viewportRect.left - areaRect.left) / pitchX));
  const lastColumn = Math.min(columnsPerRow - 1, Math.floor((viewportRect.right - areaRect.left) / pitchX));
  const firstRow = Math.max(0, Math.floor((viewportRect.top - areaRect.top) / pitchY));
  const lastRow = Math.max(firstRow, Math.floor((viewportRect.bottom - areaRect.top) / pitchY));
  let count = 0;
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const number = row * columnsPerRow + column + 1;
      if (number > pageCount) continue;
      const left = areaRect.left + column * pitchX;
      const top = areaRect.top + row * pitchY;
      if (left < viewportRect.right && left + width > viewportRect.left && top < viewportRect.bottom && top + height > viewportRect.top)
        count++;
    }
  }
  return count;
}

function isPageFragmentationSupported(win) {
  return !!win?.CSS?.supports?.('column-height', '1px') && !!win?.CSS?.supports?.('column-wrap', 'wrap');
}

function elementRect(element) {
  return element?.getBoundingClientRect?.() || null;
}

function visibleRect(rect, clip) {
  if (!rect || !clip) return null;
  const left = Math.max(rect.left, clip.left);
  const top = Math.max(rect.top, clip.top);
  const right = Math.min(rect.right, clip.right);
  const bottom = Math.min(rect.bottom, clip.bottom);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function finalLeaf(root) {
  let cursor = root;
  while (cursor?.lastChild) cursor = cursor.lastChild;
  return cursor === root ? null : cursor;
}

function lastOccupiedRect(editor) {
  const doc = editor?.ownerDocument;
  let leaf = finalLeaf(editor);
  if (leaf?.nodeType === 3 && leaf.data?.length && doc?.createRange) {
    const range = doc.createRange();
    const length = leaf.data.length;
    range.setStart(leaf, Math.max(0, length - 1));
    range.setEnd(leaf, length);
    const rects = range.getClientRects();
    if (rects.length) return rects[rects.length - 1];
    range.collapse(false);
    const caret = range.getBoundingClientRect();
    if (caret?.height) return caret;
  }
  while (leaf && leaf !== editor) {
    const rects = leaf.getClientRects?.();
    if (rects?.length) return rects[rects.length - 1];
    leaf = leaf.parentNode;
  }
  return null;
}

function measuredPageCount(editor, flow, geometry, scalePercent = geometry?.zoomPercent) {
  if (!editor || !flow || !geometry) return 1;
  const rect = lastOccupiedRect(editor);
  if (!rect) return 1;
  return pageNumberForRect(rect, elementRect(flow), geometry, scalePercent) || 1;
}

function projectId(project) {
  return typeof project?.id === 'string' ? project.id : project;
}

// Break only between ordinary paragraphs. Keeping the last paragraph as
// overlap preserves the browser's own line wrapping and widow/orphan rules.
export function chapterMeasurementSlice(chapter, cursor = {}) {
  const scenes = [];
  let work = 0;
  const plain = block => block && !block.heading && !block.list && !block.image && !block.kind &&
    !block.runs?.some(run => run.text.includes('\f'));
  for (let i = cursor.scene ?? 0; i < chapter.scenes.length; i++) {
    const scene = chapter.scenes[i], blocks = scene.blocks;
    const start = i === cursor.scene ? cursor.block : 0;
    for (let j = start; j < blocks.length; j++) {
      work += 128;
      for (const run of blocks[j].runs || []) work += 64 + run.text.length;
      const nextScene = j === 0 && i > (cursor.scene ?? 0);
      const paragraph = j > start && plain(blocks[j - 1]) && plain(blocks[j]) && plain(blocks[j + 1]);
      if (work >= 48 * 1024 && (nextScene || paragraph)) {
        scenes.push({ ...scene, blocks: blocks.slice(start, j + 1) });
        return { chapter: { ...chapter, scenes }, next: { scene:i, block:j } };
      }
    }
    scenes.push(start ? { ...scene, blocks: blocks.slice(start) } : scene);
  }
  return { chapter: { ...chapter, scenes } };
}

function chapterSceneId(editor) {
  return editor?.querySelector?.('[data-scene-id]')?.dataset?.sceneId || null;
}

function makeTranslations(translate) {
  return (de) => (typeof translate === 'function' ? translate(de) : t(de));
}

/**
 * Keep the original contenteditable element and move only its position in the DOM.
 * @param {{paper: HTMLElement, scroll: HTMLElement, editor: HTMLElement, footer: HTMLElement, getProject: () => object|null, isVisible?: () => boolean, translate?: (key: string) => string}} options
 */
export function createEditorPages({ paper, scroll, editor, footer, getProject, isVisible = () => true, translate, memory } = {}) {
  const doc = editor?.ownerDocument;
  const win = doc?.defaultView;
  const supported = isPageFragmentationSupported(win);
  if (!paper || !scroll || !editor || !editor.parentNode || !doc || typeof getProject !== 'function') {
    return {
      supported: false,
      updateLayout: () => null,
      refresh: () => {},
      columnGeometry: () => null,
      visibleContentRects: () => [],
      visibleDropPages: () => [],
      dispose: () => {},
    };
  }

  const tr = makeTranslations(translate);
  let contextHeader = paper.querySelector('.page-context-header');
  let contextKicker = paper.querySelector('.chapter-kicker');
  let contextTitle = paper.querySelector('#chapter-title') || paper.querySelector('.chapter-title-input');
  if (!contextHeader && contextKicker && contextTitle && contextKicker.parentNode === paper && contextTitle.parentNode === paper) {
    contextHeader = doc.createElement('div');
    contextHeader.className = 'page-context-header';
    contextHeader.dataset.pageContextHeader = 'true';
    paper.insertBefore(contextHeader, contextKicker);
    contextHeader.append(contextKicker, contextTitle);
  }
  const area = doc.createElement('div');
  area.className = 'page-area';
  area.dataset.pageArea = 'true';
  const flow = doc.createElement('div');
  flow.className = 'page-flow';
  flow.dataset.pageFlow = 'true';
  const sheetLayer = doc.createElement('div');
  sheetLayer.className = 'page-sheet-layer';
  sheetLayer.dataset.pageSheetLayer = 'true';
  sheetLayer.setAttribute('aria-hidden', 'true');
  const originalParent = editor.parentNode;
  if (originalParent) originalParent.insertBefore(area, editor);
  flow.append(editor);
  area.append(sheetLayer, flow);

  const count = doc.createElement('span');
  count.className = 'page-view-count';
  count.setAttribute('role', 'status');
  count.setAttribute('aria-live', 'polite');
  count.hidden = true;
  const footerHost = footer?.querySelector?.('.editor-footer-statuses') || footer;
  footerHost?.append(count);

  const measureHost = doc.createElement('div');
  measureHost.className = 'page-measure-host';
  measureHost.setAttribute('aria-hidden', 'true');
  measureHost.inert = true;
  paper.append(measureHost);

  const cache = new Map();
  const arrayIds = new WeakMap();
  let nextArrayId = 1;
  let cacheOwner;
  let requested = false;
  let active = false;
  let disposed = false;
  let idleHandle;
  let idleKind = '';
  let updateFrame = 0;
  let refreshTimer;
  let frameUpdate = 0;
  let pendingInvalidationId;
  let layout = null;
  let currentPages = 1;
  let bookPages = null;
  let pendingCount = false;
  let pausedUntilBytes = 0;
  const allowance = () => memory?.current().idleBytes ?? Infinity;
  let lastWorkspaceWidth = 0;
  let lastTrim = 'a5';
  let lastZoomPercent = 100;
  let lastCountText = '';
  let lastVisibleSheetCount = 0;
  let endmark = paper.querySelector('.endmark');
  const mutationObserver = typeof win?.MutationObserver === 'function' ? new win.MutationObserver(records => {
    // Swapping a scene with its slot changes physical pagination only. Let the
    // current manuscript measurement continue across these scroll events.
    if (editor.dataset.continuousBook !== undefined && records.every(record =>
      record.type === 'childList' && record.addedNodes.length === 1 && record.removedNodes.length === 1 &&
      [record.addedNodes[0], record.removedNodes[0]].some(node => node.dataset?.bookSlot))) scheduleVisualUpdate();
    else refresh();
  }) : null;
  const resizeObserver = typeof win?.ResizeObserver === 'function' ? new win.ResizeObserver(() => scheduleVisualUpdate()) : null;

  function contentWidth() {
    const currentProject = getProject();
    const docLayout = documentLayout(normalizeTrim(currentProject?.trim || lastTrim));
    const pageWidth = docLayout.widthMm * CSS_PX_PER_MM;
    const margins = docLayout.margins;
    const maxWidth = Math.max(1, pageWidth - (margins.left + margins.right) * CSS_PX_PER_MM - 2);
    const rootStyle = win?.getComputedStyle?.(doc.documentElement);
    const configured = cssPx(rootStyle?.getPropertyValue('--prose-width') || '', maxWidth);
    return Math.max(1, Math.min(maxWidth, configured));
  }

  function paperScalePercent() {
    const logicalWidth = paper.offsetWidth || cssPx(win?.getComputedStyle?.(paper)?.width || '');
    return scalePercentFromRects(logicalWidth, elementRect(paper)?.width);
  }

  function currentGeometry() {
    const width = contentWidth();
    return calculatePageGeometry({
      trim: lastTrim,
      zoomPercent: lastZoomPercent,
      workspaceWidth: lastWorkspaceWidth,
      contentWidth: width,
    });
  }

  function configureArea(nextLayout, pageCount = 1) {
    const rows = Math.max(1, Math.ceil(pageCount / nextLayout.columnsPerRow));
    const height = rows * nextLayout.pageHeight + (rows - 1) * nextLayout.sheetGap;
    area.style.setProperty('--page-width', `${nextLayout.pageWidth}px`);
    area.style.setProperty('--page-height', `${nextLayout.pageHeight}px`);
    area.style.setProperty('--page-spread-height', `${height}px`);
    area.style.setProperty('--page-content-height', `${nextLayout.contentHeight}px`);
    area.style.setProperty('--page-column-gap', `${nextLayout.columnGap}px`);
    area.style.setProperty('--page-row-gap', `${nextLayout.rowGap}px`);
    area.style.setProperty('--page-columns-per-row', String(nextLayout.columnsPerRow));
    area.style.width = `${nextLayout.spreadWidth}px`;
    area.style.height = `${height}px`;
    area.style.marginLeft = `calc(0px - var(--document-margin-left, ${nextLayout.paperMarginLeft}px))`;
    contextHeader?.style.setProperty('--page-spread-width', `${nextLayout.spreadWidth}px`);
    contextHeader?.style.setProperty('--page-content-width', `${nextLayout.contentWidth}px`);
    contextHeader?.style.setProperty('--page-content-inset-left', `${nextLayout.insetLeft}px`);
    flow.style.width = `${nextLayout.flowWidth}px`;
    flow.style.marginLeft = `${nextLayout.insetLeft}px`;
    flow.style.marginTop = `${nextLayout.insetTop}px`;
    flow.style.columnWidth = `${nextLayout.contentWidth}px`;
    flow.style.columnGap = `${nextLayout.columnGap}px`;
    flow.style.columnCount = String(nextLayout.columnsPerRow);
    flow.style.columnFill = 'auto';
    flow.style.setProperty('column-height', `${nextLayout.contentHeight}px`);
    flow.style.setProperty('column-wrap', 'wrap');
    flow.style.rowGap = `${nextLayout.rowGap}px`;
    flow.dataset.columnsPerRow = String(nextLayout.columnsPerRow);
    flow.dataset.pageCount = String(pageCount);
    editor.style.width = '100%';
    editor.style.maxWidth = `${nextLayout.contentWidth}px`;
  }

  function clearLayoutStyles() {
    area.classList.remove('is-paginated');
    paper.classList.remove('page-view-active');
    for (const property of [
      '--page-width', '--page-height', '--page-spread-height',
      '--page-content-height', '--page-column-gap', '--page-row-gap', '--page-columns-per-row',
    ]) area.style.removeProperty(property);
    for (const property of ['--page-spread-width', '--page-content-width', '--page-content-inset-left'])
      contextHeader?.style.removeProperty(property);
    area.style.removeProperty('width');
    area.style.removeProperty('height');
    area.style.removeProperty('margin-left');
    for (const property of ['width', 'margin-left', 'margin-top', 'column-width', 'column-gap', 'column-count', 'column-fill', 'column-height', 'column-wrap', 'row-gap'])
      flow.style.removeProperty(property);
    flow.removeAttribute('data-columns-per-row');
    flow.removeAttribute('data-page-count');
    editor.style.removeProperty('width');
    editor.style.removeProperty('max-width');
    sheetLayer.replaceChildren();
    if (endmark) endmark.hidden = false;
  }

  function logicalSheetNumbers(frames) {
    if (editor.dataset.continuousBook === undefined) return null;
    const numbers = new Map([[1, 1]]);
    // Coordinates in a compressed span must never be shown as book page numbers.
    // Recover the logical origin of each live scene from the chapter measurements.
    if (pendingCount || !bookPages || !frames.length) return numbers;
    const first = frames[0].number, last = frames.at(-1).number;
    const origin = flow.getBoundingClientRect();
    const live = new Map([...editor.querySelectorAll('section[data-scene-id]')].map(node => [node.dataset.sceneId, node]));
    let before = 0;
    for (const chapter of getProject()?.chapters || []) {
      const measurement = cache.get(chapter.id);
      if (!measurement) break;
      for (const [sceneId, logical] of measurement.starts || []) {
        const scene = live.get(sceneId);
        if (!scene) continue;
        const start = pageNumberForRect(scene.firstElementChild?.getClientRects()[0], origin, layout);
        if (!start || start > last) continue;
        const end = pageNumberForRect(lastOccupiedRect(scene), origin, layout);
        if (!end || end < first) continue;
        for (const { number } of frames) {
          if (number >= start && number <= end)
            numbers.set(number, before + Math.min(measurement.pages, logical + number - start));
        }
      }
      before += measurement.pages;
    }
    return numbers;
  }

  function updateFrames() {
    if (!active || !layout || !area.isConnected) return 0;
    const areaRect = elementRect(area);
    const scrollRect = elementRect(scroll);
    if (!areaRect || !scrollRect) return 0;
    const clip = {
      left: scrollRect.left + scroll.clientLeft,
      top: scrollRect.top + scroll.clientTop,
      right: scrollRect.left + scroll.clientLeft + scroll.clientWidth,
      bottom: scrollRect.top + scroll.clientTop + scroll.clientHeight,
    };
    const visible = visibleRect({ left: areaRect.left, top: areaRect.top, right: areaRect.right, bottom: areaRect.bottom }, clip);
    const scale = layout.zoomPercent / 100;
    const pitchX = layout.pagePitchX * scale;
    const pitchY = layout.pagePitchY * scale;
    const firstRow = visible ? Math.max(0, Math.floor((visible.top - areaRect.top) / pitchY)) : 0;
    const lastRow = visible ? Math.max(firstRow, Math.floor((visible.bottom - areaRect.top) / pitchY)) : -1;
    const firstColumn = visible ? Math.max(0, Math.floor((visible.left - areaRect.left) / pitchX)) : 0;
    const lastColumn = visible ? Math.min(layout.columnsPerRow - 1, Math.floor((visible.right - areaRect.left) / pitchX)) : -1;
    const startRow = Math.max(0, firstRow - 1);
    const endRow = Math.min(Math.ceil(currentPages / layout.columnsPerRow) - 1, lastRow + 1);
    const startColumn = Math.max(0, firstColumn - 1);
    const endColumn = Math.min(layout.columnsPerRow - 1, lastColumn + 1);
    const frames = [];
    let visibleCount = 0;
    for (let row = startRow; row <= endRow && frames.length < MAX_VISIBLE_SHEET_ELEMENTS; row++) {
      for (let column = startColumn; column <= endColumn && frames.length < MAX_VISIBLE_SHEET_ELEMENTS; column++) {
        const number = row * layout.columnsPerRow + column + 1;
        if (number > currentPages) continue;
        const left = column * layout.pagePitchX;
        const top = row * layout.pagePitchY;
        const frameRect = {
          left: areaRect.left + left * scale,
          top: areaRect.top + top * scale,
          right: areaRect.left + (left + layout.pageWidth) * scale,
          bottom: areaRect.top + (top + layout.pageHeight) * scale,
        };
        if (visibleRect(frameRect, clip)) visibleCount++;
        frames.push({ number, left, top });
      }
    }
    sheetLayer.replaceChildren();
    sheetLayer.style.width = `${layout.spreadWidth}px`;
    sheetLayer.style.height = `${Math.ceil(currentPages / layout.columnsPerRow) * layout.pageHeight + (Math.ceil(currentPages / layout.columnsPerRow) - 1) * layout.sheetGap}px`;
    const numbers = logicalSheetNumbers(frames);
    for (const frame of frames) {
      const sheet = doc.createElement('div');
      sheet.className = 'page-sheet';
      sheet.dataset.pageNumber = String(frame.number);
      sheet.style.left = `${frame.left}px`;
      sheet.style.top = `${frame.top}px`;
      sheet.style.width = `${layout.pageWidth}px`;
      sheet.style.height = `${layout.pageHeight}px`;
      const number = doc.createElement('span');
      number.className = 'page-sheet-number';
      number.textContent = numbers ? String(numbers.get(frame.number) ?? '') : String(frame.number);
      sheet.append(number);
      sheetLayer.append(sheet);
    }
    lastVisibleSheetCount = visibleCount;
    return visibleCount;
  }

  function updateFooter(visibleSheets = 0) {
    if (!active || !count.isConnected) {
      count.hidden = true;
      return;
    }
    count.hidden = false;
    count.dataset.visibleSheets = String(visibleSheets);
    count.dataset.bookPages = bookPages === null ? '' : String(bookPages);
    count.dataset.countPending = String(pendingCount);
    const bookValue = pausedUntilBytes ? tr('pausiert (Arbeitsspeicher)') :
      pendingCount || bookPages === null ? tr('wird ermittelt …') : `${bookPages} ${tr('Seiten')}`;
    const text = `${tr('Sichtbar')}: ${visibleSheets} · ${tr('Buch')}: ${bookValue}`;
    if (text !== lastCountText) {
      count.textContent = text;
      lastCountText = text;
    }
    count.title = pendingCount ? tr('Die Buchseitenzahl wird im Hintergrund ermittelt.') : '';
  }

  // A virtual scroll extent is a screen coordinate, never a measured page total.
  function completeBookFlow() {
    return getProject()?.writingMode === 'book' && editor.dataset?.continuousBook === undefined;
  }

  function updateCurrentCount() {
    if (!active || !layout) return;
    const scalePercent = paperScalePercent();
    if (!isVisible?.() || scalePercent === null) {
      updateFooter(0);
      return;
    }
    currentPages = measuredPageCount(editor, flow, layout, scalePercent);
    flow.dataset.pageCount = String(currentPages);
    configureArea(layout, currentPages);
    const visibleSheets = updateFrames();
    if (completeBookFlow()) {
      measurementGeneration++;
      cancelIdle();
      pausedUntilBytes = 0;
      pendingCount = false;
      bookPages = currentPages;
    }
    updateFooter(visibleSheets);
  }

  function scheduleFramesOnly() {
    if (disposed || frameUpdate) return;
    const request = win?.requestAnimationFrame || ((callback) => win?.setTimeout(callback, 0));
    frameUpdate = request(() => {
      frameUpdate = 0;
      if (!active || disposed) return;
      updateFooter(updateFrames());
    });
  }

  function scheduleVisualUpdate() {
    if (disposed || updateFrame) return;
    const request = win?.requestAnimationFrame || ((callback) => win?.setTimeout(callback, 0));
    updateFrame = request(() => {
      updateFrame = 0;
      if (!active || disposed) return;
      updateCurrentCount();
    });
  }

  function chapterArrayId(value) {
    if (!Array.isArray(value)) return 0;
    let id = arrayIds.get(value);
    if (!id) {
      id = nextArrayId++;
      arrayIds.set(value, id);
    }
    return id;
  }

  function measurementSignature(chapter, geometry, project) {
    const computed = win.getComputedStyle(editor);
    const typography = [
      computed.fontFamily, computed.fontSize, computed.fontWeight, computed.fontStyle,
      computed.lineHeight, computed.letterSpacing, computed.wordSpacing,
      doc.documentElement.style.getPropertyValue('--paragraph-space'),
      doc.documentElement.style.getPropertyValue('--paragraph-indent'),
      doc.documentElement.style.getPropertyValue('--prose-size'),
      doc.documentElement.style.getPropertyValue('--prose-line-height'),
      doc.documentElement.style.getPropertyValue('--prose-width'),
      editor.dataset.paragraphMode || '',
      project.font || '',
    ];
    return JSON.stringify([
      geometry.pageWidth, geometry.pageHeight, geometry.contentWidth, geometry.contentHeight,
      typography,
      chapter.title || '', chapter.titleFormat,
      (chapter.scenes || []).map((scene) => [scene.id, chapterArrayId(scene.blocks)]),
    ]);
  }

  function createChapterMeasureTree(chapter) {
    const measureArea = doc.createElement('div');
    measureArea.className = 'page-area is-paginated';
    measureArea.dataset.pageArea = 'true';
    const measureFlow = doc.createElement('div');
    measureFlow.className = 'page-flow';
    measureFlow.dataset.pageFlow = 'true';
    const measureEditor = doc.createElement('div');
    measureEditor.className = editor.className;
    measureEditor.dataset.paragraphMode = editor.dataset.paragraphMode || '';
    measureEditor.setAttribute('role', 'presentation');
    const root = doc.createElement('section');
    root.className = 'book-chapter';
    root.dataset.chapterId = chapter.id || '';
    const title = doc.createElement('h1');
    title.className = 'book-chapter-title';
    title.textContent = String(chapter.title || '');
    applyChapterTitleStyle(title,chapter.titleFormat);
    title.setAttribute('contenteditable', 'false');
    root.append(title);
    for (const [index, scene] of (chapter.scenes || []).entries()) {
      if (index) {
        const separator = doc.createElement('hr');
        separator.className = 'chapter-scene-break';
        separator.setAttribute('contenteditable', 'false');
        root.append(separator);
      }
      const sceneRoot = doc.createElement('section');
      sceneRoot.className = 'chapter-scene';
      sceneRoot.dataset.sceneId = scene.id || '';
      appendBlocks(sceneRoot, Array.isArray(scene.blocks) ? scene.blocks : []);
      root.append(sceneRoot);
    }
    measureEditor.append(root);
    measureFlow.append(measureEditor);
    measureArea.append(measureFlow);
    measureHost.append(measureArea);
    return { area: measureArea, flow: measureFlow, editor: measureEditor };
  }

  function configureMeasureFlow(measureArea, measureFlow, measureEditor, nextLayout) {
    measureArea.style.position = 'relative';
    measureArea.style.width = `${nextLayout.spreadWidth}px`;
    measureArea.style.height = `${nextLayout.pageHeight}px`;
    measureArea.style.overflow = 'visible';
    measureArea.style.setProperty('--page-content-width', `${nextLayout.contentWidth}px`);
    measureArea.style.setProperty('--page-content-height', `${nextLayout.contentHeight}px`);
    measureArea.style.setProperty('--page-column-gap', `${nextLayout.columnGap}px`);
    measureArea.style.setProperty('--page-row-gap', `${nextLayout.rowGap}px`);
    measureArea.style.setProperty('--page-columns-per-row', String(nextLayout.columnsPerRow));
    measureFlow.style.display = 'block';
    measureFlow.style.width = `${nextLayout.flowWidth}px`;
    measureFlow.style.marginLeft = `${nextLayout.insetLeft}px`;
    measureFlow.style.marginTop = `${nextLayout.insetTop}px`;
    measureFlow.style.columnWidth = `${nextLayout.contentWidth}px`;
    measureFlow.style.columnGap = `${nextLayout.columnGap}px`;
    measureFlow.style.columnCount = String(nextLayout.columnsPerRow);
    measureFlow.style.columnFill = 'auto';
    measureFlow.style.setProperty('column-height', `${nextLayout.contentHeight}px`);
    measureFlow.style.setProperty('column-wrap', 'wrap');
    measureFlow.style.rowGap = `${nextLayout.rowGap}px`;
    measureEditor.style.width = '100%';
    measureEditor.style.maxWidth = `${nextLayout.contentWidth}px`;
  }

  function cancelIdle() {
    if (idleHandle === undefined) return;
    if (idleKind === 'idle' && typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(idleHandle);
    else win.clearTimeout(idleHandle);
    idleHandle = undefined;
    idleKind = '';
  }

  function scheduleIdle(callback) {
    if (typeof win.requestIdleCallback === 'function') {
      idleKind = 'idle';
      idleHandle = win.requestIdleCallback(callback, { timeout: 1500 });
    } else {
      idleKind = 'timeout';
      idleHandle = win.setTimeout(() => callback({ timeRemaining: () => 0, didTimeout: true }), 0);
    }
  }

  function measureLayoutForBook() {
    if (!layout) return null;
    const scalePercent = paperScalePercent();
    if (scalePercent === null || !isVisible?.()) return null;
    return {
      ...layout,
      columnsPerRow: 1,
      zoomPercent: scalePercent,
      spreadWidth: layout.pageWidth,
      flowWidth: layout.pageWidth - layout.insetLeft - layout.insetRight,
    };
  }

  function runBookMeasurements(generation, owner, chapterEntries, geometry, index = 0, cursor) {
    if (disposed || generation !== measurementGeneration || owner !== getProject() || !active) return;
    if (!isVisible?.() || paperScalePercent() === null) return;
    if (index >= chapterEntries.length) {
      pendingCount = false;
      bookPages = owner.chapters.reduce((sum, chapter) => sum + (cache.get(chapter.id)?.pages || 0), 0);
      updateFooter(updateFrames());
      return;
    }
    const entry = chapterEntries[index];
    const signature = entry.signature;
    const continuous = editor.dataset.continuousBook !== undefined;
    const part = continuous ? chapterMeasurementSlice(entry.chapter, cursor) : entry;
    const required = allowance() === Infinity ? 0 : chapterLayoutCost(part.chapter);
    if (required > allowance()) return pauseMeasurements(required);
    const tree = createChapterMeasureTree(part.chapter);
    let pages;
    try {
      configureMeasureFlow(tree.area, tree.flow, tree.editor, geometry);
      if (continuous) {
        // Keep fractional line positions precise even at multi-million-pixel scroll offsets.
        measureHost.style.top = -paper.getBoundingClientRect().top * 100 / geometry.zoomPercent + 'px';
        const root = tree.editor.firstElementChild, title = root.firstElementChild;
        if (cursor) {
          title.remove();
          const inset = doc.createElement('div');
          inset.style.height = cursor.inset + 'px';
          // A scene opener keeps its first-child indentation and its own
          // wrapper. Interior paragraphs need their preceding sibling.
          (cursor.block === 0 ? root : root.firstElementChild).prepend(inset);
        } else if (entry.id !== owner.chapters[0].id) title.style.marginTop = '0';
      }
      // Force native layout once. Page count comes from the last real text fragment.
      tree.editor.offsetHeight;
      if (continuous) {
        entry.starts ??= new Map();
        const origin = tree.flow.getBoundingClientRect();
        for (const scene of tree.editor.querySelectorAll('section[data-scene-id]')) {
          const id = scene.dataset.sceneId;
          if (entry.starts.has(id)) continue;
          const start = pageNumberForRect(scene.firstElementChild?.getClientRects()[0], origin, geometry);
          if (start) entry.starts.set(id, (cursor?.rows ?? 0) + start);
        }
      }
      if (part.next) {
        const scene = tree.editor.lastElementChild.lastElementChild;
        const paragraph = part.next.block === 0 ? scene : scene.lastElementChild;
        const first = Array.from(paragraph.getClientRects()).find(rect => rect.height > 0) || paragraph.getBoundingClientRect();
        const offset = (first.top - tree.flow.getBoundingClientRect().top) * 100 / geometry.zoomPercent;
        const row = Math.max(0, Math.floor((offset + 0.25) / geometry.pagePitchY));
        part.next.rows = (cursor?.rows ?? 0) + row;
        part.next.inset = Math.max(0, Math.round((offset - row * geometry.pagePitchY) * 64) / 64);
      } else pages = (cursor?.rows ?? 0) + measuredPageCount(tree.editor, tree.flow, geometry);
    } finally {
      tree.area.remove();
      if (continuous) measureHost.style.removeProperty('top');
    }
    if (generation !== measurementGeneration || owner !== getProject()) return;
    if (part.next) {
      scheduleIdle(() => runBookMeasurements(generation, owner, chapterEntries, geometry, index, part.next));
      return;
    }
    cache.set(entry.id, { signature, pages, starts: entry.starts });
    scheduleIdle(() => runBookMeasurements(generation, owner, chapterEntries, geometry, index + 1));
  }

  let measurementGeneration = 0;
  function pauseMeasurements(required) {
    measurementGeneration++;
    cancelIdle();
    cache.clear();
    pausedUntilBytes = required;
    pendingCount = false;
    bookPages = null;
    updateFooter(lastVisibleSheetCount);
  }
  const unsubscribe = memory?.subscribe(({ idleBytes }) => {
    if (!idleBytes) cache.clear();
    if (!active || disposed || !layout || completeBookFlow()) return;
    if (!idleBytes) pauseMeasurements(Math.max(1, pausedUntilBytes));
    else if (pausedUntilBytes && idleBytes >= pausedUntilBytes) scheduleBookMeasurements();
  });
  function scheduleBookMeasurements({ invalidateChapterId } = {}) {
    if (!active || !layout) return;
    pausedUntilBytes = 0;
    const project = getProject();
    if (!project || !Array.isArray(project.chapters)) {
      bookPages = null;
      pendingCount = false;
      updateFooter(lastVisibleSheetCount);
      return;
    }
    if (completeBookFlow()) {
      bookPages = currentPages;
      pendingCount = false;
      cancelIdle();
      updateFooter(lastVisibleSheetCount);
      return;
    }
    const signatureCost = 4096 + project.chapters.length * 2048;
    if (allowance() < signatureCost) return pauseMeasurements(signatureCost);
    if (cacheOwner !== projectId(project)) {
      cache.clear();
      cacheOwner = projectId(project);
    }
    if (invalidateChapterId) cache.delete(invalidateChapterId);
    const generation = ++measurementGeneration;
    cancelIdle();
    const geometry = measureLayoutForBook();
    if (!geometry) {
      pendingCount = true;
      bookPages = null;
      updateFooter(lastVisibleSheetCount);
      return;
    }
    const roots = editor.dataset.continuousBook === undefined ? null
      : new Map([...editor.children].map(node => [node.dataset.chapterId, node]));
    const chapters = [];
    for (const [index, chapter] of project.chapters.entries()) {
      const root = roots?.get(chapter.id);
      if (root?.hidden || root?.classList.contains('book-opening-continuation')) {
        cache.set(chapter.id, { pages:0, signature:'joined' });
        continue;
      }
      const source = root?.classList.contains('book-opening-title-only') && project.chapters[index + 1]
        ? { ...chapter, scenes:project.chapters[index + 1].scenes } : chapter;
      const signature = measurementSignature(source, geometry, project) + (!roots ? '' : index ? '|continuous' : '|opening');
      if (cache.get(chapter.id)?.signature !== signature) chapters.push({ id:chapter.id, chapter:source, signature });
    }
    if (!project.chapters.length) {
      bookPages = 0;
      pendingCount = false;
      updateFooter(lastVisibleSheetCount);
      return;
    }
    if (!chapters.length) {
      bookPages = project.chapters.reduce((sum, chapter) => sum + (cache.get(chapter.id)?.pages || 0), 0);
      pendingCount = false;
      updateFooter(updateFrames());
      return;
    }
    pendingCount = true;
    bookPages = null;
    updateFooter(lastVisibleSheetCount);
    scheduleIdle(() => runBookMeasurements(generation, project, chapters, geometry));
  }

  function updateLayout({ enabled = false, trim = 'a5', zoomPercent = 100, workspaceWidth = 0 } = {}) {
    if (disposed) return null;
    requested = enabled === true;
    lastTrim = normalizeTrim(trim);
    lastZoomPercent = normalizeZoomPercent(zoomPercent);
    lastWorkspaceWidth = positive(workspaceWidth) ? workspaceWidth : 0;
    active = requested && supported;
    area.classList.toggle('is-paginated', active);
    paper.classList.toggle('page-view-active', active);
    count.hidden = !active;
    if (!active) {
      cancelIdle();
      pendingCount = false;
      bookPages = null;
      clearLayoutStyles();
      return null;
    }
    endmark ||= paper.querySelector('.endmark');
    if (endmark) endmark.hidden = true;
    layout = currentGeometry();
    configureArea(layout, currentPages);
    updateCurrentCount();
    if (!completeBookFlow()) scheduleBookMeasurements();
    return layout.spreadWidth;
  }

  function refresh({ chapterId, sceneId } = {}) {
    if (disposed) return;
    const project = getProject();
    if (project && cacheOwner !== projectId(project)) {
      cache.clear();
      cacheOwner = projectId(project);
    }
    let invalidateChapterId = chapterId;
    if (!invalidateChapterId && sceneId && Array.isArray(project?.chapters))
      invalidateChapterId = project.chapters.find((chapter) => chapter.scenes?.some((scene) => scene.id === sceneId))?.id;
    if (!invalidateChapterId && project?.writingMode === 'chapter') {
      const scene = chapterSceneId(editor);
      if (scene) invalidateChapterId = project.chapters.find((chapter) => chapter.scenes?.some((item) => item.id === scene))?.id;
    }
    if (!active) return;
    if (invalidateChapterId) pendingInvalidationId = invalidateChapterId;
    if (refreshTimer) win.clearTimeout(refreshTimer);
    refreshTimer = win.setTimeout(() => {
      refreshTimer = undefined;
      if (!active || disposed) return;
      layout = currentGeometry();
      if (layout) configureArea(layout, currentPages);
      scheduleVisualUpdate();
      if (!completeBookFlow()) {
        const nextInvalidation = pendingInvalidationId;
        pendingInvalidationId = undefined;
        scheduleBookMeasurements({ invalidateChapterId: nextInvalidation });
      }
    }, 80);
  }

  function columnGeometry() {
    return active && layout ? { ...layout } : null;
  }

  function visibleContentRects(limit = 256, includeSheet = false) {
    if (!active || !isVisible?.()) return [];
    const max = Math.max(0, Math.min(1024, Math.floor(limit)));
    if (!max) return [];
    const areaRect = elementRect(area);
    const scrollRect = elementRect(scroll);
    const scalePercent = paperScalePercent();
    if (!areaRect || !scrollRect || scalePercent === null) return [];
    const clip = {
      left: scrollRect.left + scroll.clientLeft,
      top: scrollRect.top + scroll.clientTop,
      right: scrollRect.left + scroll.clientLeft + scroll.clientWidth,
      bottom: scrollRect.top + scroll.clientTop + scroll.clientHeight,
    };
    const visible = visibleRect(
      { left: areaRect.left, top: areaRect.top, right: areaRect.right, bottom: areaRect.bottom },
      clip,
    );
    if (!visible) return [];
    const scale = scalePercent / 100;
    const firstRow = Math.max(0, Math.floor((visible.top - areaRect.top) / (layout.pagePitchY * scale)));
    const lastRow = Math.max(firstRow, Math.floor((visible.bottom - areaRect.top) / (layout.pagePitchY * scale)));
    const firstColumn = Math.max(0, Math.floor((visible.left - areaRect.left) / (layout.pagePitchX * scale)));
    const lastColumn = Math.min(layout.columnsPerRow - 1, Math.floor((visible.right - areaRect.left) / (layout.pagePitchX * scale)));
    const rects = [];
    for (let row = firstRow; row <= lastRow && rects.length < max; row++) {
      for (let column = firstColumn; column <= lastColumn && rects.length < max; column++) {
        const number = row * layout.columnsPerRow + column + 1;
        if (number > currentPages) continue;
        const textRect = {
          left: areaRect.left + (column * layout.pagePitchX + layout.insetLeft) * scale,
          top: areaRect.top + (row * layout.pagePitchY + layout.insetTop) * scale,
          right: areaRect.left + (column * layout.pagePitchX + layout.insetLeft + layout.contentWidth) * scale,
          bottom: areaRect.top + (row * layout.pagePitchY + layout.insetTop + layout.contentHeight) * scale,
        };
        const clipped = visibleRect(textRect, clip);
        if (!includeSheet) {
          if (clipped) rects.push(clipped);
          continue;
        }
        const left = areaRect.left + column * layout.pagePitchX * scale;
        const top = areaRect.top + row * layout.pagePitchY * scale;
        const sheet = visibleRect({ left, top, right: left + layout.pageWidth * scale, bottom: top + layout.pageHeight * scale }, clip);
        if (sheet && clipped) rects.push({ number, sheet, text: textRect, clipped });
      }
    }
    return rects;
  }

  function onScroll() {
    if (!active) return;
    scheduleFramesOnly();
  }

  function onFontsLoaded() {
    cache.clear();
    refresh();
  }

  mutationObserver?.observe(editor, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', 'data-paragraph-mode'] });
  resizeObserver?.observe(scroll);
  resizeObserver?.observe(editor);
  scroll.addEventListener('scroll', onScroll, { passive: true });
  doc.fonts?.addEventListener?.('loadingdone', onFontsLoaded);
  doc.fonts?.addEventListener?.('loadingerror', onFontsLoaded);

  function dispose() {
    if (disposed) return;
    disposed = true;
    unsubscribe?.();
    measurementGeneration++;
    cancelIdle();
    if (updateFrame) (win.cancelAnimationFrame || win.clearTimeout).call(win, updateFrame);
    if (frameUpdate) (win.cancelAnimationFrame || win.clearTimeout).call(win, frameUpdate);
    if (refreshTimer) win.clearTimeout(refreshTimer);
    mutationObserver?.disconnect();
    resizeObserver?.disconnect();
    scroll.removeEventListener('scroll', onScroll);
    doc.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
    doc.fonts?.removeEventListener?.('loadingerror', onFontsLoaded);
    clearLayoutStyles();
    count.remove();
    measureHost.remove();
    if (contextHeader?.parentNode) {
      contextHeader.parentNode.insertBefore(contextKicker, contextHeader);
      contextHeader.parentNode.insertBefore(contextTitle, contextHeader);
      contextHeader.remove();
    }
    if (area.parentNode) {
      area.parentNode.insertBefore(editor, area);
      area.remove();
    }
  }

  return {
    supported,
    updateLayout,
    refresh,
    measureWindow: updateCurrentCount,
    columnGeometry,
    visibleContentRects,
    visibleDropPages: limit => visibleContentRects(limit, true),
    dispose,
  };
}
