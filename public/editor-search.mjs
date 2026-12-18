import { editorMapping, invalidateEditorMapping } from './editor-mapping.mjs';
import { findSearchRanges } from './search-matcher.mjs';

const DEFAULT_SEARCH_OPTIONS = Object.freeze({
  caseSensitive: false,
  wholeWord: false,
  ignoreAccents: false,
  graphemeSafe: true,
});

function asPositions(value) {
  if (value instanceof Uint32Array) return value.length % 2 ? value.subarray(0, value.length - 1) : value;
  if (ArrayBuffer.isView(value) && value.BYTES_PER_ELEMENT === 4) {
    const alignedLength = value.length - (value.length % 2);
    return new Uint32Array(value.buffer, value.byteOffset, alignedLength);
  }
  if (Array.isArray(value)) {
    if (value.length && typeof value[0] === 'object') {
      const positions = new Uint32Array(value.length * 2);
      value.forEach((range, index) => {
        positions[index * 2] = range.start;
        positions[index * 2 + 1] = range.end;
      });
      return positions;
    }
    return Uint32Array.from(value);
  }
  return new Uint32Array();
}

function indexFromProperty(property) {
  if (typeof property !== 'string' || !/^(0|[1-9]\d*)$/.test(property)) return -1;
  const index = Number(property);
  return Number.isSafeInteger(index) ? index : -1;
}

function makeRangeList(state, rangeAt) {
  return new Proxy([], {
    get(target, property, receiver) {
      if (property === 'length') return state.positions.length >>> 1;
      if (property === 'at')
        return (index) => rangeAt(state, index < 0 ? (state.positions.length >>> 1) + index : index);
      if (property === Symbol.iterator)
        return function* iterateRanges() {
          const count = state.positions.length >>> 1;
          for (let index = 0; index < count; index++) yield rangeAt(state, index);
        };
      const index = indexFromProperty(property);
      if (index >= 0) return rangeAt(state, index);
      return Reflect.get(target, property, receiver);
    },
    has(target, property) {
      const index = indexFromProperty(property);
      return index >= 0 ? index < state.positions.length >>> 1 : Reflect.has(target, property);
    },
    getOwnPropertyDescriptor(target, property) {
      const index = indexFromProperty(property);
      if (index >= 0 && index < state.positions.length >>> 1)
        return { configurable: true, enumerable: true, writable: false, value: rangeAt(state, index) };
      return Reflect.getOwnPropertyDescriptor(target, property);
    },
  });
}

function eventPosition(document, x, y) {
  try {
    const position = document.caretPositionFromPoint?.(x, y);
    if (position) return { node: position.offsetNode, offset: position.offset };
    const range = document.caretRangeFromPoint?.(x, y);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  } catch {
    // The range will fall back to the active match when hit-testing is unavailable.
  }
  return undefined;
}

function visibleTextInterval(editor, viewport, mapping, getVisibleTextRects) {
  const document = editor.ownerDocument;
  if (!document?.caretPositionFromPoint && !document?.caretRangeFromPoint) return undefined;
  const bounds = viewport?.getBoundingClientRect?.() || editor.getBoundingClientRect?.();
  if (!bounds || !Number.isFinite(bounds.top) || !Number.isFinite(bounds.bottom) || bounds.bottom <= bounds.top)
    return undefined;
  const offsets = [];
  for (const rect of getVisibleTextRects?.() ?? [bounds]) {
    const left = Number.isFinite(rect.left) ? rect.left : 0;
    const right = Number.isFinite(rect.right) ? rect.right : left;
    const midX = left + Math.max(0, right - left) / 2;
    const insetX = Math.min(24, Math.max(0, right - left) / 2);
    const insetY = Math.min(2, (rect.bottom - rect.top) / 2);
    for (const x of new Set([left + insetX, midX, right - insetX])) {
      for (const y of new Set([rect.top + insetY, (rect.top + rect.bottom) / 2, rect.bottom - insetY])) {
        const point = eventPosition(document, x, y);
        if (!point || (point.node !== editor && !editor.contains?.(point.node))) continue;
        const offset = mapping.position(point.node, point.offset);
        if (Number.isInteger(offset)) offsets.push(Math.max(0, Math.min(mapping.text.length, offset)));
      }
    }
  }
  if (!offsets.length) return undefined;
  return { start: Math.min(...offsets), end: Math.max(...offsets) };
}

function lowerBoundByEnd(positions, offset) {
  let low = 0;
  let high = positions.length >>> 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle * 2 + 1] <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

// The scene index stays in logical book order. DOM ranges are disposable and
// only an explicit jump may bring a cold match into the editing surface.
async function searchBook(book, query, options, scan) {
  const parts = [], byId = new Map(), chunks = [], mappings = new WeakMap();
  let length = 0, size = 0;
  for (const chapter of book.owner.chapters) {
    for (const scene of chapter.scenes) {
      const root = book.node(scene.id)?.parentElement;
      if (!root) throw new DOMException('Stale book', 'AbortError');
      if (root.hidden || root.classList.contains('book-opening-title-only')) continue;
      const start = length, blocks = scene.blocks;
      length += Math.max(0, blocks.length - 1) * 2;
      for (const block of blocks) for (const run of block.runs || []) length += run.text.length;
      // Include a worker copy, matching scratch space and the packed result.
      if (length > 0xffffffff || (length - start) * 48 + size * 8 > book.availableBytes())
        throw new RangeError('Book search requires more memory');
      const packed = asPositions(await scan(book.sceneText(scene), query, options));
      if (blocks !== scene.blocks) throw new DOMException('Stale scene', 'AbortError');
      for (let index = 0; index < packed.length; index++) packed[index] += start;
      size += packed.length;
      if (size * 8 > book.availableBytes()) throw new RangeError('Book search results require more memory');
      chunks.push(packed);
      const part = { chapterId: chapter.id, scene, blocks, start, end: length };
      parts.push(part);
      byId.set(scene.id, part);
      length += 2;
    }
  }
  const positions = new Uint32Array(size);
  let cursor = 0;
  for (const chunk of chunks) {
    positions.set(chunk, cursor);
    cursor += chunk.length;
  }
  function local(part, mount = false) {
    if (!part || part.scene.blocks !== part.blocks) return;
    const root = mount ? book.ensureScene(part.chapterId, part.scene.id) : book.node(part.scene.id);
    if (!book.isMounted(root)) return;
    if (!mappings.has(root)) mappings.set(root, editorMapping(root, { text: book.sceneText(part.scene) }));
    return mappings.get(root);
  }
  function position(node, offset) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const part = byId.get(element?.closest?.('section[data-scene-id]')?.dataset.sceneId);
    const index = local(part)?.position(node, offset);
    return Number.isInteger(index) ? part.start + index : undefined;
  }
  function range(start, end, mount) {
    let low = 0, high = parts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (parts[mid].end <= start) low = mid + 1;
      else high = mid;
    }
    const part = parts[low];
    if (!part || start < part.start || end > part.end) return;
    return local(part, mount)?.range(start - part.start, end - part.start);
  }
  return { positions, mapping: { text: { length: Math.max(0, length - 2) }, position, range } };
}

function slotReplacement(record) {
  if (record.type !== 'childList' || record.addedNodes?.length !== 1 || record.removedNodes?.length !== 1) return false;
  const added = record.addedNodes[0].dataset, removed = record.removedNodes[0].dataset;
  return !!(added && removed && ((added.sceneId && added.sceneId === removed.bookSlot) ||
    (removed.sceneId && removed.sceneId === added.bookSlot)));
}

/**
 * Search the current editor while keeping DOM Range creation bounded.
 * Compact UTF-16 pairs represent all matches. Only visible matches and the
 * active match are materialized as DOM ranges.
 */
export function createEditorSearch({
  editor,
  background,
  viewport,
  getSnapshot,
  getContinuousBook,
  getVisibleTextRange,
  getVisibleTextRects,
  onInvalidate,
  onMatchState,
  highlights = globalThis.CSS?.highlights,
  HighlightClass = globalThis.Highlight,
  MutationObserverImpl = globalThis.MutationObserver,
  maxVisibleRanges = 250,
  workerThreshold = 12_000,
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis),
  cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis),
} = {}) {
  if (!editor) throw new TypeError('An editor root is required.');
  const limit = Math.max(1, Math.floor(maxVisibleRanges) || 250);
  let generation = 0;
  let state = { positions: new Uint32Array(), rangeCache: new Map(), selectedVisible: [], invalidated: false };
  let activeIndex = -1;
  let pendingRequest;
  let scheduledFrame;
  let composing = false;

  function publishMatchState() {
    if (!onMatchState) return;
    const { positions, mapping } = state;
    onMatchState(positions.length ? {
      positions,
      textLength: mapping.text.length,
      currentIndex: activeIndex,
      rangeAt: index => mapping.range(positions[index * 2], positions[index * 2 + 1]),
    } : null);
  }

  const setHighlight = (name, ranges) => {
    if (!highlights || !HighlightClass) return;
    if (!ranges.length) {
      highlights.delete(name);
      return;
    }
    const highlight = new HighlightClass();
    for (const range of ranges) highlight.add(range);
    highlights.set(name, highlight);
  };

  function captureMutations() {
    if (!observer?.takeRecords) return false;
    const records = observer.takeRecords();
    if (!records.length) return false;
    handleMutations(records);
    return true;
  }

  function handleMutations(records) {
    if (getContinuousBook?.() && records.every(slotReplacement)) {
      state.rangeCache.clear();
      scheduleVisibleUpdate();
    } else invalidate('dom-change');
  }

  function invalidate(reason = 'dom-change') {
    generation++;
    pendingRequest?.abort();
    pendingRequest = undefined;
    state.invalidated = true;
    state.rangeCache.clear();
    state.selectedVisible = [];
    state = { positions: new Uint32Array(), rangeCache: new Map(), selectedVisible: [], invalidated: false };
    activeIndex = -1;
    invalidateEditorMapping(editor);
    setHighlight('draftbound-search', []);
    setHighlight('draftbound-search-current', []);
    publishMatchState();
    try {
      onInvalidate?.({ generation, reason });
    } catch {
      // An application refresh callback must not break observer invalidation.
    }
  }

  function currentSnapshot(supplied) {
    if (typeof supplied === 'string') return supplied;
    if (typeof getSnapshot === 'function') {
      const snapshot = getSnapshot(editor);
      if (typeof snapshot === 'string') return snapshot;
    }
    return undefined;
  }

  function mappingFor(snapshot) {
    return editorMapping(editor, { text: snapshot, generation });
  }

  function rangeAt(searchState, index, mount = false) {
    if (searchState.invalidated || !Number.isInteger(index) || index < 0 || index >= searchState.positions.length >>> 1)
      return undefined;
    if (searchState.rangeCache.has(index)) return searchState.rangeCache.get(index);
    if (!searchState.mapping) return undefined;
    const range = searchState.mapping.range(searchState.positions[index * 2], searchState.positions[index * 2 + 1], mount);
    if (range) searchState.rangeCache.set(index, range);
    return range;
  }

  function visibleIndexes(searchState) {
    const count = searchState.positions.length >>> 1;
    if (!count) return [];
    let interval =
      typeof getVisibleTextRange === 'function'
        ? getVisibleTextRange(editor, searchState.mapping)
        : visibleTextInterval(editor, viewport, searchState.mapping, getVisibleTextRects);
    if (
      !interval ||
      !Number.isInteger(interval.start) ||
      !Number.isInteger(interval.end) ||
      interval.end < interval.start
    )
      return activeIndex >= 0 ? [activeIndex] : [];
    interval = {
      start: Math.max(0, Math.min(searchState.mapping.text.length, interval.start)),
      end: Math.max(0, Math.min(searchState.mapping.text.length, interval.end)),
    };
    let index = lowerBoundByEnd(searchState.positions, interval.start);
    const result = [];
    for (; index < count && searchState.positions[index * 2] <= interval.end && result.length < limit; index++) {
      result.push(index);
    }
    if (activeIndex >= 0 && !result.includes(activeIndex)) {
      if (result.length >= limit) result.pop();
      result.push(activeIndex);
      result.sort((left, right) => left - right);
    }
    return result;
  }

  function trimRangeCache(searchState, keep) {
    const retained = new Set(keep);
    for (const index of searchState.rangeCache.keys()) if (!retained.has(index)) searchState.rangeCache.delete(index);
  }

  function paintVisible() {
    if (!state.positions.length || state.invalidated) {
      state.selectedVisible = [];
      setHighlight('draftbound-search', []);
      setHighlight('draftbound-search-current', []);
      return;
    }
    const visible = visibleIndexes(state);
    state.selectedVisible = visible;
    const current = activeIndex >= 0 ? rangeAt(state, activeIndex) : undefined;
    const ordinary = visible
      .filter((index) => index !== activeIndex)
      .map((index) => rangeAt(state, index))
      .filter(Boolean);
    trimRangeCache(state, visible);
    setHighlight('draftbound-search', ordinary);
    setHighlight('draftbound-search-current', current ? [current] : []);
  }

  function scheduleVisibleUpdate() {
    if (scheduledFrame !== undefined) return;
    if (typeof requestFrame !== 'function') {
      paintVisible();
      return;
    }
    scheduledFrame = requestFrame(() => {
      scheduledFrame = undefined;
      captureMutations();
      paintVisible();
    });
  }

  function select(index) {
    const count = state.positions.length >>> 1;
    if (!count || !Number.isFinite(index)) return -1;
    const next = ((Math.trunc(index) % count) + count) % count;
    activeIndex = next;
    paintVisible();
    publishMatchState();
    return activeIndex;
  }

  function commit(query, packed, mapping, requestGeneration, currentIndex) {
    if (requestGeneration !== generation) return { stale: true, count: 0, currentIndex: -1, ranges: [] };
    const positions = asPositions(packed);
    state.invalidated = true;
    state = {
      query,
      text: mapping?.text,
      mapping,
      positions,
      rangeCache: new Map(),
      selectedVisible: [],
      invalidated: false,
      generation,
    };
    const count = positions.length >>> 1;
    activeIndex = count ? Math.max(0, Math.min(Math.trunc(currentIndex) || 0, count - 1)) : -1;
    paintVisible();
    publishMatchState();
    return { count, currentIndex: activeIndex, ranges: makeRangeList(state, rangeAt), positions, generation };
  }

  function searchSync(query, { currentIndex = 0, options = {}, text: suppliedSnapshot } = {}) {
    if (query && getContinuousBook?.()) throw new TypeError('Continuous book searches require the asynchronous search method');
    captureMutations();
    pendingRequest?.abort();
    pendingRequest = undefined;
    const requestGeneration = generation;
    if (composing)
      return {
        stale: true,
        count: state.positions.length >>> 1,
        currentIndex: activeIndex,
        ranges: makeRangeList(state, rangeAt),
      };
    if (typeof query !== 'string' || !query.length)
      return commit(query, new Uint32Array(), state.mapping, requestGeneration, -1);
    const snapshot = currentSnapshot(suppliedSnapshot);
    const mapping = mappingFor(snapshot);
    return commit(
      query,
      findSearchRanges(mapping.text, query, { ...DEFAULT_SEARCH_OPTIONS, ...options }),
      mapping,
      requestGeneration,
      currentIndex
    );
  }

  async function search(query, { currentIndex = 0, options = {}, text: suppliedSnapshot, signal } = {}) {
    captureMutations();
    pendingRequest?.abort();
    const controller = new AbortController();
    pendingRequest = controller;
    const requestGeneration = generation;
    if (composing) {
      if (pendingRequest === controller) pendingRequest = undefined;
      return {
        stale: true,
        count: state.positions.length >>> 1,
        currentIndex: activeIndex,
        ranges: makeRangeList(state, rangeAt),
      };
    }
    if (typeof query !== 'string' || !query.length) {
      if (pendingRequest === controller) pendingRequest = undefined;
      return commit(query, new Uint32Array(), state.mapping, requestGeneration, -1);
    }
    const searchOptions = { ...DEFAULT_SEARCH_OPTIONS, ...options };
    try {
      const book = getContinuousBook?.();
      if (book) {
        const abort = () => controller.abort();
        if (signal?.aborted) abort();
        else signal?.addEventListener?.('abort', abort, { once: true });
        try {
          const result = await searchBook(book, query, searchOptions, (text, query, options) => {
            controller.signal.throwIfAborted();
            return background?.run ? background.run('search-text', { text, query, options }, { signal: controller.signal })
              : findSearchRanges(text, query, options);
          });
          controller.signal.throwIfAborted();
          return commit(query, result.positions, result.mapping, requestGeneration, currentIndex);
        } finally { signal?.removeEventListener?.('abort', abort); }
      }
      const snapshot = currentSnapshot(suppliedSnapshot);
      const mapping = mappingFor(snapshot);
      let positions;
      const canUseWorker = background && typeof background.run === 'function' && mapping.text.length >= workerThreshold;
      if (canUseWorker) {
        const abortFromExternal = () => controller.abort();
        if (signal?.aborted) controller.abort();
        else signal?.addEventListener?.('abort', abortFromExternal, { once: true });
        try {
          positions = await background.run(
            'search-text',
            { text: mapping.text, query, options: searchOptions },
            {
              signal: controller.signal,
            }
          );
        } finally {
          signal?.removeEventListener?.('abort', abortFromExternal);
        }
      } else {
        if (signal?.aborted || controller.signal.aborted)
          return { stale: true, count: 0, currentIndex: -1, ranges: [] };
        positions = findSearchRanges(mapping.text, query, searchOptions);
      }
      if (signal?.aborted || controller.signal.aborted || requestGeneration !== generation)
        return { stale: true, count: 0, currentIndex: -1, ranges: [] };
      return commit(query, positions, mapping, requestGeneration, currentIndex);
    } catch (error) {
      if (signal?.aborted || controller.signal.aborted || error?.name === 'AbortError')
        return { stale: true, count: 0, currentIndex: -1, ranges: [] };
      throw error;
    } finally {
      if (pendingRequest === controller) pendingRequest = undefined;
    }
  }

  function cancel() {
    pendingRequest?.abort();
    pendingRequest = undefined;
  }

  function refreshVisible() {
    captureMutations();
    paintVisible();
  }

  function onCompositionStart() {
    composing = true;
    cancel();
  }

  function onCompositionEnd() {
    composing = false;
    invalidate('composition-end');
  }

  const observer =
    typeof MutationObserverImpl === 'function'
      ? new MutationObserverImpl((records) => {
          if (records.length) handleMutations(records);
        })
      : undefined;
  observer?.observe(editor, { subtree: true, childList: true, characterData: true });
  editor.addEventListener?.('compositionstart', onCompositionStart);
  editor.addEventListener?.('compositionend', onCompositionEnd);
  viewport?.addEventListener?.('scroll', scheduleVisibleUpdate, { passive: true });
  globalThis.addEventListener?.('resize', scheduleVisibleUpdate, { passive: true });

  function dispose() {
    cancel();
    if (scheduledFrame !== undefined) cancelFrame?.(scheduledFrame);
    scheduledFrame = undefined;
    observer?.disconnect();
    editor.removeEventListener?.('compositionstart', onCompositionStart);
    editor.removeEventListener?.('compositionend', onCompositionEnd);
    viewport?.removeEventListener?.('scroll', scheduleVisibleUpdate);
    globalThis.removeEventListener?.('resize', scheduleVisibleUpdate);
    state.invalidated = true;
    state.rangeCache.clear();
    state = { positions: new Uint32Array(), rangeCache: new Map(), selectedVisible: [], invalidated: false };
    activeIndex = -1;
    invalidateEditorMapping(editor);
    setHighlight('draftbound-search', []);
    setHighlight('draftbound-search-current', []);
  }

  return {
    search,
    searchSync,
    rangeAt: (index) => rangeAt(state, index, true),
    select,
    refreshVisible,
    cancel,
    dispose,
    get generation() {
      return generation;
    },
    get composing() {
      return composing;
    },
    get count() {
      return state.positions.length >>> 1;
    },
    get currentIndex() {
      return activeIndex;
    },
    get positions() {
      return new Uint32Array(state.positions);
    },
    get ranges() {
      return makeRangeList(state, rangeAt);
    },
  };
}
