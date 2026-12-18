const DEFAULT_OVERSCAN = 6;
const DEFAULT_THRESHOLD = 80;
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const documentObservers = new WeakMap();

/** Keep rendering and size measurement on independent animation-frame lanes. */
export function createWindowFrameScheduler(win, render, measure) {
  let renderFrame = 0;
  let measureFrame = 0;
  let disposed = false;
  return {
    scheduleRender() {
      if (disposed || renderFrame) return;
      renderFrame = win.requestAnimationFrame(() => {
        renderFrame = 0;
        if (!disposed) render();
      });
    },
    scheduleMeasure() {
      if (disposed || measureFrame) return;
      measureFrame = win.requestAnimationFrame(() => {
        measureFrame = 0;
        if (!disposed) measure();
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (renderFrame) win.cancelAnimationFrame(renderFrame);
      if (measureFrame) win.cancelAnimationFrame(measureFrame);
      renderFrame = 0;
      measureFrame = 0;
    },
  };
}

/** Preserve a list's end position when mounted rows change measured heights. */
export function preserveWindowEndAnchor({ wasAtEnd, previousTotal, nextTotal, scrollTop } = {}) {
  const current = number(scrollTop);
  if (!wasAtEnd) return current;
  return Math.max(0, current + number(nextTotal) - number(previousTotal));
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function visibleFocusableNodes(root) {
  const nodes = [];
  if (root.matches?.(FOCUSABLE)) nodes.push(root);
  nodes.push(...root.querySelectorAll(FOCUSABLE));
  // A mounted row consisting of one button is already the visible focus
  // target. Reading its rect here forces unrelated dirty book layout.
  if (nodes.length === 1 && nodes[0] === root)
    return nodes.filter((node) => !node.hidden && node.getAttribute('aria-hidden') !== 'true');
  return nodes.filter(
    (node) => !node.hidden && node.getAttribute('aria-hidden') !== 'true' && node.getClientRects().length > 0
  );
}

function tableSpacer(colSpan, height) {
  const row = document.createElement('tr');
  row.className = 'wl-spacer wl-table-spacer';
  row.setAttribute('aria-hidden', 'true');
  row.setAttribute('role', 'presentation');
  row.dataset.windowSpacer = 'true';
  const cell = document.createElement('td');
  cell.colSpan = Math.max(1, Math.floor(number(colSpan, 1)));
  cell.setAttribute('aria-hidden', 'true');
  cell.style.cssText = 'height:0;padding:0;border:0;line-height:0;overflow:hidden';
  row.append(cell);
  setSpacerHeight(row, cell, height);
  return row;
}

function setSpacerHeight(spacer, inner, value) {
  const height = Math.max(0, number(value));
  spacer.style.height = `${height}px`;
  spacer.style.minHeight = `${height}px`;
  spacer.style.maxHeight = `${height}px`;
  if (inner) {
    inner.style.height = `${height}px`;
    inner.style.minHeight = `${height}px`;
    inner.style.maxHeight = `${height}px`;
  }
}

/** Pure range calculation used by the DOM window and focused algorithm tests. */
export function calculateWindowRange({
  itemCount = 0,
  rowHeights = [],
  prefix = [],
  mode = 'list',
  columns = 1,
  threshold = DEFAULT_THRESHOLD,
  overscan = DEFAULT_OVERSCAN,
  scrollTop = 0,
  viewportHeight = 0,
} = {}) {
  const count = Math.max(0, Math.floor(number(itemCount)));
  const rows = Math.max(0, Math.floor(number(rowHeights.length)));
  if (!count || !rows) return { startIndex: 0, endIndex: 0, startRow: 0, endRow: 0 };
  if (count <= Math.max(0, Math.floor(number(threshold, DEFAULT_THRESHOLD)))) {
    return { startIndex: 0, endIndex: count, startRow: 0, endRow: rows };
  }
  const top = Math.max(0, number(scrollTop));
  const bottom = top + Math.max(0, number(viewportHeight));
  const lowerBound = (value) => {
    let low = 0,
      high = rows;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const rowBottom = number(prefix[middle]) + number(rowHeights[middle]);
      if (rowBottom <= value) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const first = Math.min(rows - 1, lowerBound(top));
  const afterLast = Math.min(rows, Math.max(first + 1, lowerBound(bottom) + 1));
  const extra = Math.max(0, Math.floor(number(overscan, DEFAULT_OVERSCAN)));
  const startRow = Math.max(0, first - extra);
  const endRow = Math.min(rows, afterLast + extra);
  if (mode === 'grid') {
    const columnCount = Math.max(1, Math.floor(number(columns, 1)));
    return {
      startIndex: startRow * columnCount,
      endIndex: Math.min(count, endRow * columnCount),
      startRow,
      endRow,
    };
  }
  return { startIndex: startRow, endIndex: Math.min(count, endRow), startRow, endRow };
}

/**
 * Window a long vertical list while keeping its full scroll extent and normal DOM actions.
 * `container` is dedicated to the rows/cards rendered by this helper. Use `mode: 'table'`
 * with a TBODY and pass its scrolling ancestor as `scrollElement`; grid mode keeps items
 * in native row-major DOM order and expects the container to provide a CSS grid layout.
 */
export function createWindowedList({
  container,
  items = [],
  renderItem,
  keyFor = (item, index) => item?.id ?? index,
  mode = 'list',
  scrollElement,
  maxHeight,
  estimateHeight = 72,
  overscan = DEFAULT_OVERSCAN,
  threshold = DEFAULT_THRESHOLD,
  columns,
  columnMinWidth = 250,
  colSpan = 1,
  onRangeChange,
} = {}) {
  if (!(container instanceof Element)) throw new TypeError('createWindowedList requires an Element container.');
  if (typeof renderItem !== 'function') throw new TypeError('createWindowedList requires a renderItem callback.');
  if (!['list', 'grid', 'table'].includes(mode)) throw new TypeError(`Unsupported windowed-list mode: ${mode}`);
  if (mode === 'table' && container.tagName !== 'TBODY') throw new TypeError('Table mode requires a TBODY container.');

  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis.window;
  const root = scrollElement || (maxHeight ? container : win);
  const ownsScroll = root === container;
  const thresholdCount = Math.max(0, Math.floor(number(threshold, DEFAULT_THRESHOLD)));
  const extraRows = Math.max(0, Math.floor(number(overscan, DEFAULT_OVERSCAN)));
  const rememberedHeights = new Map();
  const mounted = new Map();
  let sourceItems = [];
  let keys = [];
  let keyIndexes = new Map();
  let heights = [];
  let rowHeights = [];
  let prefix = [0];
  let rowGap = 0;
  let columnCount = 1;
  let currentRange = { startIndex: 0, endIndex: 0, total: 0 };
  let topSpacer, bottomSpacer, topInner, bottomInner;
  let disposed = false;
  let forceUpdate = false;
  let columnsAtLastRender = 0;
  const frameScheduler = createWindowFrameScheduler(
    win,
    () => renderNow(),
    () => measureMounted()
  );

  if (maxHeight !== undefined && maxHeight !== null && root !== win) {
    const scrollHost = scrollElement ? root : container;
    scrollHost.style.maxHeight = typeof maxHeight === 'number' ? `${maxHeight}px` : String(maxHeight);
    scrollHost.style.overflowY ||= 'auto';
  }

  function keyAt(index) {
    return keys[index];
  }

  function readColumns() {
    if (mode !== 'grid') return 1;
    const configured = typeof columns === 'function' ? columns(container) : columns;
    if (Number.isFinite(Number(configured)) && Number(configured) > 0)
      return Math.max(1, Math.floor(Number(configured)));
    const computed = win.getComputedStyle(container);
    const template = computed.gridTemplateColumns;
    if (template && template !== 'none') {
      const count = template.trim().split(/\s+/u).filter(Boolean).length;
      if (count > 1) return count;
    }
    const gap = number(computed.columnGap || computed.gap);
    return Math.max(1, Math.floor((container.clientWidth + gap) / (number(columnMinWidth, 250) + gap)));
  }

  function readGap() {
    if (mode === 'table') return 0;
    const style = win.getComputedStyle(container);
    const row = Number.parseFloat(style.rowGap);
    return Number.isFinite(row) && row >= 0 ? row : number(style.gap);
  }

  function rowCount() {
    return mode === 'grid' ? Math.ceil(sourceItems.length / columnCount) : sourceItems.length;
  }

  function rebuildPrefix() {
    const count = rowCount();
    rowHeights = new Array(count);
    for (let row = 0; row < count; row += 1) {
      if (mode === 'grid') {
        let maximum = 0;
        const start = row * columnCount;
        const end = Math.min(sourceItems.length, start + columnCount);
        for (let index = start; index < end; index += 1) maximum = Math.max(maximum, heights[index] || 0);
        rowHeights[row] = Math.max(1, maximum);
      } else rowHeights[row] = Math.max(1, heights[row] || 0);
    }
    prefix = new Array(count + 1);
    prefix[0] = 0;
    for (let row = 0; row < count; row += 1)
      prefix[row + 1] = prefix[row] + rowHeights[row] + (row + 1 < count ? rowGap : 0);
  }

  function rootScrollTop() {
    return root === win ? win.scrollY || doc.documentElement.scrollTop || 0 : root.scrollTop;
  }

  function rootViewportHeight() {
    return root === win ? win.innerHeight : root.clientHeight;
  }

  function contentDocumentTop() {
    if (ownsScroll) return container.getBoundingClientRect().top + rootScrollTop();
    const containerRect = container.getBoundingClientRect();
    if (root === win) return containerRect.top + rootScrollTop();
    const rootRect = root.getBoundingClientRect();
    return containerRect.top - rootRect.top - root.clientTop + rootScrollTop();
  }

  function visibleLocalBounds() {
    const scrollTop = rootScrollTop();
    const localTop = ownsScroll ? scrollTop : scrollTop - contentDocumentTop();
    const start = Math.max(0, localTop);
    return { start, end: Math.max(start, start + rootViewportHeight()) };
  }

  function findRange() {
    const bounds = visibleLocalBounds();
    return calculateWindowRange({
      itemCount: sourceItems.length,
      rowHeights,
      prefix,
      mode,
      columns: columnCount,
      threshold: thresholdCount,
      overscan: extraRows,
      scrollTop: bounds.start,
      viewportHeight: bounds.end - bounds.start,
    });
  }

  function rememberFocus() {
    const active = doc.activeElement;
    const item = active?.closest?.('[data-window-index]');
    if (!item || !container.contains(item)) return;
    const controls = visibleFocusableNodes(item);
    const activeIndex = controls.indexOf(active);
    return {
      key: item.dataset.windowKey,
      controlIndex: activeIndex,
      selectionStart: typeof active.selectionStart === 'number' ? active.selectionStart : null,
      selectionEnd: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
    };
  }

  function restoreFocus(descriptor) {
    if (!descriptor) return;
    const index = keyIndexes.get(descriptor.key);
    if (index === undefined) return;
    const node = mounted.get(descriptor.key);
    if (!node) return;
    const controls = visibleFocusableNodes(node);
    const target = controls[Math.min(Math.max(0, descriptor.controlIndex), Math.max(0, controls.length - 1))] || node;
    if (target === node && !target.matches(FOCUSABLE)) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    if (descriptor.selectionStart !== null && typeof target.setSelectionRange === 'function') {
      try {
        target.setSelectionRange(descriptor.selectionStart, descriptor.selectionEnd);
      } catch {
        /* Not every input type supports selection. */
      }
    }
  }

  function makeSpacer() {
    if (mode === 'table') {
      const row = tableSpacer(colSpan, 0);
      return { outer: row, inner: row.firstElementChild };
    }
    const outer = doc.createElement('div');
    outer.className = 'wl-spacer';
    outer.dataset.windowSpacer = 'true';
    outer.setAttribute('aria-hidden', 'true');
    outer.style.cssText = `height:0;min-height:0;max-height:0;min-width:0;pointer-events:none;visibility:hidden;${mode === 'grid' ? 'grid-column:1/-1;width:100%;' : 'width:100%;'}`;
    return { outer, inner: null };
  }

  function ensureSpacers() {
    if (!topSpacer) {
      ({ outer: topSpacer, inner: topInner } = makeSpacer());
      ({ outer: bottomSpacer, inner: bottomInner } = makeSpacer());
    }
  }

  function setItemMetadata(node, index) {
    node.dataset.windowIndex = String(index);
    node.dataset.windowKey = keyAt(index);
    if (mode === 'table') node.setAttribute('aria-rowindex', String(index + 1));
    else {
      if (!node.hasAttribute('aria-posinset')) node.setAttribute('aria-posinset', String(index + 1));
      if (!node.hasAttribute('aria-setsize')) node.setAttribute('aria-setsize', String(sourceItems.length));
    }
  }

  function createItem(index) {
    const node = renderItem(sourceItems[index], index);
    if (!(node instanceof Element)) throw new TypeError(`renderItem must return an Element for item ${index}.`);
    setItemMetadata(node, index);
    return node;
  }

  function placeChildren(desired) {
    const keep = new Set(desired);
    for (const [key, node] of mounted) {
      if (keep.has(node)) continue;
      resizeObserver?.unobserve(node);
      if (node.parentNode === container) node.remove();
      mounted.delete(key);
    }
    let cursor = container.firstChild;
    for (const node of desired) {
      if (node === cursor) cursor = cursor.nextSibling;
      else container.insertBefore(node, cursor);
    }
    while (cursor) {
      const next = cursor.nextSibling;
      if (cursor.dataset?.windowSpacer === 'true') cursor.remove();
      else {
        const key = cursor.dataset?.windowKey;
        if (key !== undefined) {
          resizeObserver?.unobserve(cursor);
          mounted.delete(key);
        }
        cursor.remove();
      }
      cursor = next;
    }
  }

  let resizeObserver;

  function measureMounted() {
    const previousTotal = prefix.at(-1) || 0;
    const bounds = visibleLocalBounds();
    const viewportHeight = rootViewportHeight();
    const wasAtEnd = previousTotal > viewportHeight && bounds.start + viewportHeight >= previousTotal - 2;
    const previousScrollTop = rootScrollTop();
    let changed = false;
    for (const [key, node] of mounted) {
      const index = keyIndexes.get(key);
      if (index === undefined) continue;
      const measured = node.getBoundingClientRect().height;
      if (measured > 0 && Math.abs((heights[index] || 0) - measured) > 0.75) {
        heights[index] = measured;
        rememberedHeights.set(key, measured);
        changed = true;
      }
    }
    if (changed) {
      rebuildPrefix();
      if (wasAtEnd) {
        const anchoredTop = preserveWindowEndAnchor({
          wasAtEnd,
          previousTotal,
          nextTotal: prefix.at(-1) || 0,
          scrollTop: previousScrollTop,
        });
        if (anchoredTop !== previousScrollTop) {
          if (root === win) win.scrollTo({ top: anchoredTop, behavior: 'auto' });
          else root.scrollTop = anchoredTop;
        }
      }
      scheduleRender();
    }
  }

  function describeRange(range) {
    const next = { startIndex: range.startIndex, endIndex: range.endIndex, total: sourceItems.length };
    currentRange = next;
    onRangeChange?.({ ...next, mountedCount: mounted.size });
  }

  function renderNow() {
    if (disposed) return;
    // A jump or a click may already have moved focus since setItems scheduled this frame.
    const focus = forceUpdate ? rememberFocus() : undefined;
    const newColumns = readColumns();
    if (newColumns !== columnsAtLastRender) {
      columnCount = newColumns;
      columnsAtLastRender = newColumns;
      rowGap = readGap();
      rebuildPrefix();
    }
    const range = findRange();
    const virtual = sourceItems.length > thresholdCount;
    const desired = [];
    if (virtual) {
      ensureSpacers();
      const topHeight = Math.max(0, prefix[range.startRow] - rowGap);
      const bottomHeight = Math.max(0, prefix[rowCount()] - prefix[range.endRow]);
      setSpacerHeight(topSpacer, topInner, topHeight);
      setSpacerHeight(bottomSpacer, bottomInner, bottomHeight);
      if (range.startRow > 0) desired.push(topSpacer);
    }
    for (let index = range.startIndex; index < range.endIndex; index += 1) {
      const key = keyAt(index);
      let node = mounted.get(key);
      if (forceUpdate && node) {
        const replacement = createItem(index);
        resizeObserver?.unobserve(node);
        // Keep the scroll height intact while refreshing visible rows.
        if (node.parentNode === container) container.insertBefore(replacement, node);
        node.remove();
        node = replacement;
        mounted.set(key, node);
      }
      if (!node) {
        node = createItem(index);
        mounted.set(key, node);
      } else setItemMetadata(node, index);
      desired.push(node);
      resizeObserver?.observe(node);
    }
    if (virtual && range.endRow < rowCount()) desired.push(bottomSpacer);
    placeChildren(desired);
    forceUpdate = false;
    describeRange(range);
    if (resizeObserver) scheduleMeasure();
    else measureMounted();
    restoreFocus(focus);
  }

  function scheduleRender(force = false) {
    if (disposed) return;
    forceUpdate ||= force;
    frameScheduler.scheduleRender();
  }

  function scheduleMeasure() {
    if (disposed) return;
    frameScheduler.scheduleMeasure();
  }

  function mountedBoundaryIndex(forward) {
    const indexes = [...mounted.keys()]
      .map((key) => keyIndexes.get(key))
      .filter(Number.isInteger)
      .sort((a, b) => a - b);
    if (!indexes.length) return undefined;
    return forward ? indexes.at(-1) : indexes[0];
  }

  function focusItem(index, forward) {
    const node = mounted.get(keyAt(index));
    if (!node) return;
    const controls = visibleFocusableNodes(node);
    const target = controls.length ? (forward ? controls[0] : controls.at(-1)) : node;
    if (target === node && !target.matches(FOCUSABLE)) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }

  function onKeydown(event) {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    const boundary = mountedBoundaryIndex(!event.shiftKey);
    if (boundary === undefined) return;
    const boundaryNode = mounted.get(keyAt(boundary));
    const order = [];
    for (
      let index = event.shiftKey ? boundary : currentRange.startIndex;
      event.shiftKey ? index >= currentRange.startIndex : index < currentRange.endIndex;
      index += event.shiftKey ? -1 : 1
    ) {
      const node = mounted.get(keyAt(index));
      if (node) order.push(...visibleFocusableNodes(node));
    }
    const edgeFocusable = event.shiftKey ? order[0] : order.at(-1);
    if (event.target !== edgeFocusable) return;
    const targetIndex = boundary + (event.shiftKey ? -1 : 1);
    if (targetIndex < 0 || targetIndex >= sourceItems.length || mounted.has(keyAt(targetIndex))) return;
    event.preventDefault();
    scrollTo(targetIndex, { align: event.shiftKey ? 'end' : 'start' });
    win.requestAnimationFrame(() => focusItem(targetIndex, !event.shiftKey));
    void boundaryNode;
  }

  function onScroll() {
    scheduleRender();
  }
  function onResize() {
    const nextColumns = readColumns();
    if (nextColumns !== columnCount) {
      columnCount = nextColumns;
      columnsAtLastRender = nextColumns;
      rebuildPrefix();
    }
    rowGap = readGap();
    scheduleRender();
  }

  function setItems(nextItems, { preserveHeights = true } = {}) {
    if (disposed) throw new Error('Cannot update a disposed windowed list.');
    sourceItems = Array.isArray(nextItems) ? [...nextItems] : [];
    keys = sourceItems.map((item, index) => String(keyFor(item, index)));
    keyIndexes = new Map();
    keys.forEach((key, index) => {
      if (keyIndexes.has(key)) throw new Error(`Windowed list keys must be unique: ${key}`);
      keyIndexes.set(key, index);
    });
    heights = sourceItems.map((item, index) => {
      const key = keys[index];
      const remembered = preserveHeights ? rememberedHeights.get(key) : undefined;
      const estimate = typeof estimateHeight === 'function' ? estimateHeight(item, index) : estimateHeight;
      return Math.max(1, number(remembered, number(estimate, 72)));
    });
    for (const key of rememberedHeights.keys()) if (!keyIndexes.has(key)) rememberedHeights.delete(key);
    columnCount = readColumns();
    columnsAtLastRender = columnCount;
    rowGap = readGap();
    rebuildPrefix();
    scheduleRender(true);
  }

  function attachDetachObserver() {
    let state = documentObservers.get(doc);
    if (!state) {
      const instances = new Set();
      const observer = new win.MutationObserver((records) => {
        const removed = [];
        const added = [];
        for (const record of records) {
          removed.push(...record.removedNodes);
          added.push(...record.addedNodes);
        }
        for (const instance of instances) {
          const target = instance.container;
          if (target.isConnected) {
            instance.markConnected();
            continue;
          }
          if (!instance.wasConnected()) continue;
          if (removed.some((node) => node === target || (node.nodeType === 1 && node.contains(target))))
            instance.api.dispose();
        }
        for (const instance of instances) {
          if (
            added.some(
              (node) => node === instance.container || (node.nodeType === 1 && node.contains(instance.container))
            )
          )
            instance.markConnected();
        }
        if (!instances.size) {
          observer.disconnect();
          documentObservers.delete(doc);
        }
      });
      if (doc.documentElement) observer.observe(doc.documentElement, { childList: true, subtree: true });
      state = { instances, observer };
      documentObservers.set(doc, state);
    }
    state.instances.add({
      api,
      container,
      markConnected: () => {
        connectedOnce = true;
      },
      wasConnected: () => connectedOnce,
    });
  }

  function scrollTo(target, { align = 'start' } = {}) {
    if (disposed) return false;
    const index = typeof target === 'number' ? Math.floor(target) : keyIndexes.get(String(target));
    if (!Number.isInteger(index) || index < 0 || index >= sourceItems.length) return false;
    const row = mode === 'grid' ? Math.floor(index / columnCount) : index;
    const rowTop = prefix[row] || 0;
    const rowBottom = rowTop + (rowHeights[row] || 0);
    const viewport = rootViewportHeight();
    const localTop =
      align === 'center' ? rowTop - (viewport - rowHeights[row]) / 2 : align === 'end' ? rowBottom - viewport : rowTop;
    const nextScroll = Math.max(0, contentDocumentTop() + localTop);
    if (root === win) win.scrollTo({ top: nextScroll, behavior: 'auto' });
    else root.scrollTop = ownsScroll ? localTop : nextScroll;
    renderNow();
    return true;
  }

  let connectedOnce = container.isConnected;

  container.addEventListener('keydown', onKeydown);
  root.addEventListener?.('scroll', onScroll, { passive: true });
  if (root !== win) win.addEventListener('scroll', onScroll, { passive: true });
  win.addEventListener('resize', onResize, { passive: true });
  if (typeof win.ResizeObserver === 'function') {
    resizeObserver = new win.ResizeObserver(() => scheduleMeasure());
    resizeObserver.observe(container);
  }

  const api = {
    update(nextItems, options) {
      setItems(nextItems, options);
      return api;
    },
    refresh() {
      scheduleRender();
      return api;
    },
    scrollTo,
    dispose() {
      if (disposed) return;
      disposed = true;
      frameScheduler.dispose();
      root.removeEventListener?.('scroll', onScroll);
      if (root !== win) win.removeEventListener('scroll', onScroll);
      win.removeEventListener('resize', onResize);
      container.removeEventListener('keydown', onKeydown);
      resizeObserver?.disconnect();
      resizeObserver = undefined;
      mounted.clear();
      const state = documentObservers.get(doc);
      if (state) {
        for (const instance of state.instances) if (instance.api === api) state.instances.delete(instance);
        if (!state.instances.size) {
          state.observer.disconnect();
          documentObservers.delete(doc);
        }
      }
    },
    get mountedCount() {
      return mounted.size;
    },
    get range() {
      return { ...currentRange };
    },
  };
  attachDetachObserver();
  setItems(items);
  return api;
}
