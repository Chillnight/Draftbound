import { appendBlocks, createEditorInputCache, readBlocks } from './editor-dom.mjs';
import { applyChapterTitleStyle, DEFAULT_EDITOR_SETTINGS, textWidthMode } from './format-tools.mjs';
import { fonts } from './font-catalog.mjs';
import { continueLists } from './section-list.mjs';
import {
  manuscriptHistoryBlockOffset,
  manuscriptHistoryDomPoint,
  manuscriptHistoryPoint,
} from './manuscript-history-selection.mjs';
import { openingFlowContinuationId, redundantOpeningChapterId } from './manuscript-outline.mjs';
import { calculatePageGeometry, pageNumberForRect } from './page-view.mjs';

const px = (value) => value + 'px';
const length = (block) => block.runs.reduce((sum, run) => sum + run.text.length, 0);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const element = (tag, className) => Object.assign(document.createElement(tag), { className });
const caret = (point) => ({ anchor: point, focus: point });

// The cold part of a huge book can exceed Chromium's layout coordinate limit.
// Only the two off-screen spans are compressed. Mounted prose always uses real pixels.
export function scrollMap({ weight, from, to, extent, unit }) {
  const scale = Math.min(unit, 12_000_000 / weight);
  const top = 24 + from * scale;
  const bottom = top + extent;
  return { top, bottom, scale, height: bottom + (weight - to) * scale + 32 };
}

export function createSectionLayout({ mount, book, canEdit, t, signal, onPosition, onTarget }) {
  const node = (selector) => mount.querySelector(selector);
  const editor = node('#editor'),
    scroll = node('#section-scroll'),
    stage = node('#section-stage');
  const track = node('#section-track'),
    area = node('.page-area'),
    flow = node('.page-flow'),
    sheets = node('.page-sheet-layer');
  const project = book.catalog.project;
  const settings = { ...DEFAULT_EDITOR_SETTINGS, ...project.editorSettings };
  const cache = createEditorInputCache();
  const supported = CSS.supports('column-height', '1px') && CSS.supports('column-wrap', 'wrap');
  let pages = supported,
    trim = project.trim || 'a5',
    zoom = 100;
  let geometry, map, pageCount, firstPage, frame, lastFrameKey, refreshFrame;
  let scopes = new Map(),
    currentRows = [],
    lastTarget,
    lastSpot;
  const chapterMap = new Map(project.chapters.map((chapter) => [chapter.id, chapter]));
  const style = editor.style;
  style.setProperty('--prose-size', settings.fontSize + 'pt');
  style.setProperty('--prose-line-height', String(settings.lineHeight));
  style.setProperty('--paragraph-space', settings.paragraphSpacing + 'pt');
  style.setProperty('--paragraph-indent', settings.paragraphMode === 'book' ? settings.firstLineIndent + 'mm' : '0mm');
  style.setProperty('--prose-font', JSON.stringify(fonts.includes(project.font) ? project.font : 'Georgia') + ',serif');
  editor.dataset.paragraphMode = settings.paragraphMode;

  function scopeOf(target) {
    const host = (target?.nodeType === 1 ? target : target?.parentElement)?.closest('[data-scene-id]');
    const scope = scopes.get(host?.dataset.sceneId);
    return scope?.host === host ? scope : undefined;
  }

  function pointOf(node, offset) {
    const scope = scopeOf(node);
    if (!scope) return null;
    const point = manuscriptHistoryPoint(scope.host, scope.projection, scope.id, node, offset);
    return point && { ...point, index: point.index + scope.start };
  }

  function selection() {
    const selected = document.getSelection();
    if (!selected?.rangeCount) return null;
    const anchor = pointOf(selected.anchorNode, selected.anchorOffset);
    const focus = selected.isCollapsed ? anchor : pointOf(selected.focusNode, selected.focusOffset);
    return anchor && focus ? { anchor, focus } : null;
  }

  function domPoint(point) {
    const scope = scopes.get(point?.sceneId);
    const index = point?.index - scope?.start;
    if (!scope?.model.blocks[index]) return null;
    return manuscriptHistoryDomPoint(scope.host, scope.projection, scope.id, { ...point, index });
  }

  function pointAt(sceneId, offset) {
    const scope = scopes.get(sceneId);
    if (!scope) return null;
    const point = manuscriptHistoryBlockOffset(scope.model.blocks, offset - scope.offset);
    return point && { ...point, sceneId, index: point.index + scope.start };
  }

  function logical(point) {
    const scope = scopes.get(point?.sceneId);
    const index = point?.index - scope?.start;
    if (!scope?.model.blocks[index]) return null;
    let offset = scope.offset + point.offset;
    for (let cursor = 0; cursor < index; cursor++) offset += length(scope.model.blocks[cursor]) + 2;
    return { sceneId: scope.id, offset };
  }

  function rect(point) {
    const target = domPoint(point);
    if (!target) return null;
    const range = document.createRange();
    range.setStart(target.node, target.offset);
    range.collapse(true);
    const box = range.getBoundingClientRect();
    return box.height
      ? box
      : (target.node.nodeType === 1 ? target.node : target.node.parentElement)?.getClientRects()[0];
  }

  function restore(saved, { reveal = false, focus = true } = {}) {
    const anchor = domPoint(saved?.anchor),
      end = domPoint(saved?.focus);
    if (!anchor || !end) return false;
    const scope = scopes.get(saved.focus.sceneId);
    if (focus) scope.host.focus({ preventScroll: true });
    document.getSelection().setBaseAndExtent(anchor.node, anchor.offset, end.node, end.offset);
    if (reveal) {
      const box = rect(saved.focus),
        viewport = scroll.getBoundingClientRect();
      if (box && (box.top < viewport.top + 20 || box.bottom > viewport.bottom - 20))
        scroll.scrollTop += box.top - viewport.top - Math.min(140, scroll.clientHeight / 3);
      if (box && (box.left < viewport.left || box.right > viewport.right))
        scroll.scrollLeft += box.left - viewport.left - scroll.clientWidth / 2;
    }
    return true;
  }

  function visibleAnchor() {
    if (!scopes.size) return null;
    const viewport = scroll.getBoundingClientRect();
    const areaRect = area.getBoundingClientRect();
    const left = Math.max(viewport.left, areaRect.left);
    const right = Math.min(viewport.right, areaRect.right);
    for (let dy = 16; dy < viewport.height; dy += 36) {
      for (const fraction of [0.28, 0.5, 0.75]) {
        const x = left + (right - left) * fraction,
          y = viewport.top + dy;
        const hit = document.caretPositionFromPoint(x, y);
        const point = hit && pointOf(hit.offsetNode, hit.offset);
        const box = point && rect(point);
        if (box && box.bottom >= viewport.top && box.top < viewport.bottom) return { point, y: box.top };
      }
    }
    return null;
  }

  function align(anchor) {
    const box = anchor && rect(anchor.point);
    if (!box) return false;
    scroll.scrollTop += box.top - anchor.y;
    return true;
  }

  function render(rows) {
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.sceneId))
        grouped.set(row.sceneId, {
          id: row.sceneId,
          chapterId: row.chapterId,
          listBefore: row.listBefore,
          start: row.start,
          offset: row.offset,
          blocks: [],
        });
      grouped.get(row.sceneId).blocks.push(...row.blocks);
    }
    const root = document.createDocumentFragment();
    const next = new Map();
    const opening = project.chapters.slice(0, 2).map((chapter) => ({
      ...chapter,
      scenes: chapter.scenes.map((scene) => ({ ...scene, blocks: grouped.get(scene.id)?.blocks || [] })),
    }));
    const redundant =
      opening[0]?.scenes[0]?.blocks.length && rows[0].index === 0 ? redundantOpeningChapterId(opening) : undefined;
    const continuation =
      opening[0]?.scenes[0]?.blocks.length && rows[0].index === 0 ? openingFlowContinuationId(opening) : undefined;
    let wrapper;
    for (const group of grouped.values()) {
      const chapter = chapterMap.get(group.chapterId);
      if (wrapper?.dataset.chapterId !== group.chapterId) {
        wrapper = element('section', 'book-chapter');
        wrapper.dataset.chapterId = chapter.id;
        wrapper.hidden = chapter.id === redundant;
        wrapper.classList.toggle('book-opening-continuation', continuation === chapter.id);
        if (!group.start && chapter.scenes[0]?.id === group.id && chapter.title) {
          const title = element('h1', 'book-chapter-title');
          title.textContent = chapter.title;
          applyChapterTitleStyle(title, chapter.titleFormat);
          wrapper.append(title);
        }
        root.append(wrapper);
      } else wrapper.append(element('hr', 'chapter-scene-break'));
      const host = element('section', 'chapter-scene');
      host.dataset.sceneId = group.id;
      host.classList.toggle('section-continuation', group.start > 0);
      host.contentEditable = String(canEdit(group.id));
      host.spellcheck = false;
      host.tabIndex = 0;
      host.setAttribute('role', 'textbox');
      host.setAttribute('aria-multiline', 'true');
      host.setAttribute('aria-readonly', String(!canEdit(group.id)));
      host.setAttribute('aria-label', chapter.title || t('Manuskript', 'Manuscript'));
      appendBlocks(host, group.blocks);
      continueLists(host, group.blocks, group.listBefore);
      wrapper.append(host);
      const model = { id: group.id, blocks: group.blocks };
      const projection = { writingMode: 'scenes', chapters: [{ scenes: [model] }] };
      const rendered = readBlocks(host);
      if (rendered.length !== group.blocks.length)
        throw Object.assign(new Error('E_SECTION_SHAPE'), { code: 'E_SECTION_SHAPE' });
      next.set(group.id, { ...group, host, model, projection, rendered });
    }
    cache.unbindAll();
    editor.replaceChildren(root);
    currentRows = rows;
    scopes = next;
    for (const scope of scopes.values()) cache.bind(scope.host, { owner: scope, sceneId: scope.id });
    lastTarget = undefined;
    measure();
  }

  function edges() {
    if (!scopes.size) return null;
    const first = scopes.values().next().value;
    const last = [...scopes.values()].at(-1);
    return [book.block(first.id, first.start), book.block(last.id, last.start + last.model.blocks.length - 1)];
  }

  function configure() {
    const manual = textWidthMode(project.editorSettings) === 'manual';
    geometry = calculatePageGeometry({
      trim,
      zoomPercent: zoom,
      workspaceWidth: 0,
      contentWidth: manual ? (settings.textWidth * 96) / 25.4 : 0,
    });
    const g = geometry;
    area.classList.toggle('is-paginated', pages);
    stage.classList.toggle('section-flowing', !pages);
    stage.style.width = px(g.pageWidth);
    stage.style.transform = 'scale(' + zoom / 100 + ')';
    track.style.minWidth = px((g.pageWidth * zoom) / 100 + 32);
    area.style.width = px(g.pageWidth);
    area.style.setProperty('--document-margin-bottom', px(g.insetBottom));
    flow.style.cssText = '';
    flow.style.width = px(g.contentWidth);
    flow.style.marginLeft = px(g.insetLeft);
    if (pages) {
      flow.style.marginTop = px(g.insetTop);
      flow.style.columnWidth = px(g.contentWidth);
      flow.style.columnCount = '1';
      flow.style.columnGap = px(g.columnGap);
      flow.style.rowGap = px(g.rowGap);
      flow.style.setProperty('column-height', px(g.contentHeight));
      flow.style.setProperty('column-wrap', 'wrap');
    }
    lastFrameKey = undefined;
  }

  function measure(anchor) {
    if (!scopes.size) return;
    const [first, last] = edges(),
      g = geometry;
    const from = first.weight,
      to = book.rows[last.index + 1]?.weight ?? book.weight;
    const estimate = Math.max(
      100,
      (g.contentWidth / (settings.fontSize * 0.69)) *
        Math.floor(g.contentHeight / (((settings.fontSize * 4) / 3) * settings.lineHeight))
    );
    const pitch = (g.pagePitchY * zoom) / 100;
    let extent;
    if (pages) {
      let leaf = editor;
      while (leaf.lastChild) leaf = leaf.lastChild;
      const range = document.createRange();
      if (leaf.nodeType === 3 && leaf.length) {
        range.setStart(leaf, leaf.length - 1);
        range.setEnd(leaf, leaf.length);
      } else range.selectNode(leaf);
      const fragments = range.getClientRects();
      const box = fragments[fragments.length - 1] || editor.getClientRects()[editor.getClientRects().length - 1];
      pageCount = pageNumberForRect(box, flow.getBoundingClientRect(), g, zoom) || 1;
      extent = pageCount * g.pagePitchY - g.sheetGap;
      area.style.height = px(extent);
    } else {
      area.style.removeProperty('height');
      extent = area.offsetHeight;
      pageCount = 0;
    }
    firstPage = Math.round(from / estimate);
    map = {
      ...scrollMap({ weight: book.weight, from, to, extent: (extent * zoom) / 100, unit: pitch / estimate }),
      from,
      to,
      first: first.index,
      last: last.index,
      estimate,
    };
    track.style.height = px(map.height);
    stage.style.top = px(map.top);
    align(anchor);
    frames();
  }

  function frames() {
    if (!map) return;
    const g = geometry,
      pitch = (g.pagePitchY * zoom) / 100;
    const localY = scroll.scrollTop - map.top;
    const page = clamp(Math.floor((localY + scroll.clientHeight * 0.38) / pitch), 0, Math.max(0, pageCount - 1));
    const start = pages ? Math.max(0, Math.floor(localY / pitch) - 1) : 0;
    const end = pages ? Math.min(pageCount, Math.ceil((localY + scroll.clientHeight) / pitch) + 1) : 0;
    const key = [start, end, firstPage, pages].join(':');
    if (lastFrameKey !== key) {
      lastFrameKey = key;
      const fragment = document.createDocumentFragment();
      for (let cursor = start; cursor < end; cursor++) {
        const sheet = element('div', 'page-sheet');
        const number = element('span', 'page-sheet-number');
        sheet.style.width = px(g.pageWidth);
        sheet.style.height = px(g.pageHeight);
        sheet.style.top = px(cursor * g.pagePitchY);
        sheet.style.left = '0';
        number.textContent = (map.first ? '≈ ' : '') + (firstPage + cursor + 1);
        sheet.append(number);
        fragment.append(sheet);
      }
      sheets.replaceChildren(fragment);
    }
    const relative = clamp((localY + scroll.clientHeight * 0.38) / Math.max(1, map.bottom - map.top), 0, 1);
    const fraction = (map.from + (map.to - map.from) * relative) / book.weight;
    const approximate = map.first > 0 || map.last + 1 < book.rows.length;
    const total =
      map.last + 1 === book.rows.length
        ? firstPage + pageCount
        : Math.max(firstPage + pageCount, Math.ceil(book.weight / map.estimate));
    onPosition({ pages, approximate, page: firstPage + page + 1, total, fraction });
  }

  function onScroll() {
    if (frame || !map) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      frames();
      const y = scroll.scrollTop,
        end = y + scroll.clientHeight;
      const near = Math.min(700, Math.max(80, (map.bottom - map.top - scroll.clientHeight) * 0.22));
      let target;
      if (end < map.top || y > map.bottom) {
        const weight = end < map.top ? (y - 24) / map.scale : map.to + (y - map.bottom) / map.scale;
        let first = 0,
          last = book.rows.length;
        while (first + 1 < last) {
          const mid = (first + last) >>> 1;
          if (book.rows[mid].weight <= weight) first = mid;
          else last = mid;
        }
        target = first;
      } else if (map.first > 0 && y < map.top + near && y < (lastSpot ?? Infinity)) target = map.first - 1;
      else if (map.last + 1 < book.rows.length && end > map.bottom - near && y > (lastSpot ?? -1))
        target = map.last + 1;
      lastSpot = y;
      if (target !== undefined && lastTarget !== target) {
        lastTarget = target;
        onTarget(target);
      } else if (target === undefined) lastTarget = undefined;
    });
  }

  function refresh() {
    if (refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = undefined;
      measure();
    });
  }

  function update(options = {}) {
    const anchor = visibleAnchor();
    pages = supported && (options.pages ?? pages);
    zoom = clamp(options.zoom ?? zoom, 40, 220);
    trim = options.trim || trim;
    configure();
    measure(anchor);
  }

  configure();
  scroll.addEventListener('scroll', onScroll, { passive: true, signal });
  document.fonts?.addEventListener('loadingdone', refresh, { signal });
  editor.addEventListener('load', refresh, { capture: true, signal });
  const observer = new ResizeObserver(refresh);
  observer.observe(scroll);
  return {
    editor,
    scroll,
    supported,
    render,
    selection,
    restore,
    scopeOf,
    pointOf,
    pointAt,
    logical,
    visibleAnchor,
    align,
    update,
    refresh,
    frames,
    measure,
    caret,
    get pages() {
      return pages;
    },
    get zoom() {
      return zoom;
    },
    get trim() {
      return trim;
    },
    get mounted() {
      return currentRows.length;
    },
    get extent() {
      return map;
    },
    get scopes() {
      return scopes;
    },
    decode(scope, inputType) {
      return cache.read(scope.host, { owner: scope, sceneId: scope.id }, { inputType });
    },
    dispose() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(refreshFrame);
      cache.dispose();
      scopes.clear();
      currentRows = [];
    },
  };
}
