import { sceneLayoutEstimate } from './editor-memory.mjs';
import { editorMapping } from './editor-mapping.mjs';

// Keep distant spans inside a single scroll surface, including zoom and page margins.
// Mounted scenes always have their natural, unscaled layout.
const distantExtent = 4_000_000;
const windowsByEditor = new WeakMap();

export function continuousBookFor(editor, owner) {
  const book = windowsByEditor.get(editor);
  return book?.owner === owner ? book : undefined;
}

function sceneBudget(scene) {
  const { required, height } = sceneLayoutEstimate(scene);
  return { height, cost:required + 64 * 1024, blocks:scene.blocks };
}

export function slotScale(total) {
  return Math.min(1, distantExtent / Math.max(1, total));
}

/** Only complete, validated scenes can participate in DOM readback. */
export function createContinuousBook({ owner, editor, scroll, memory, sceneText, render, busy, onChange, onPressure }) {
  const doc = editor.ownerDocument, win = doc.defaultView;
  const entries = new Map();
  const requested = new Set();
  let frame, disposed = false, warned = false, scale = 1;
  const previousAnchor = scroll.style.overflowAnchor;
  scroll.style.overflowAnchor = 'none';
  editor.dataset.continuousBook = '';

  function slotHeight(entry) {
    return Math.max(1, Math.round(entry.height * scale)) + 'px';
  }

  function slot(entry) {
    const node = doc.createElement('div');
    node.dataset.bookSlot = entry.scene.id;
    node.contentEditable = 'false';
    node.setAttribute('aria-hidden', 'true');
    node.style.height = slotHeight(entry);
    return node;
  }

  function reconcile() {
    const next = new Map();
    let total = 0;
    for (const chapter of owner.chapters) {
      for (const scene of chapter.scenes) {
        const prior = entries.get(scene.id);
        const entry = prior?.blocks === scene.blocks ? prior : {
          ...sceneBudget(scene), mounted: !!prior?.mounted
        };
        entry.scene = scene;
        entry.chapter = chapter;
        if (entry !== prior && entry.mounted) entry.node = render(scene);
        total += entry.height;
        next.set(scene.id, entry);
      }
    }
    scale = slotScale(total);
    entries.clear();
    for (const [id, entry] of next) {
      if (!entry.mounted) {
        entry.node ??= slot(entry);
        const height = slotHeight(entry);
        if (entry.node.style.height !== height) entry.node.style.height = height;
      }
      entries.set(id, entry);
    }
    refresh();
  }

  function isMounted(node) {
    const entry = entries.get(node?.dataset.sceneId);
    return !!entry?.mounted && entry.node === node && entry.scene.blocks === entry.blocks &&
      node.parentElement?.dataset.chapterId === entry.chapter.id && editor.contains(node);
  }

  function edited(node) {
    const entry = entries.get(node?.dataset.sceneId);
    if (!entry?.mounted || entry.node !== node) return;
    Object.assign(entry, sceneBudget(entry.scene));
  }

  function mount(entry) {
    const node = render(entry.scene);
    entry.node.replaceWith(node);
    entry.node = node;
    entry.mounted = true;
    warned = false;
  }

  function pressure() {
    if (!warned) onPressure();
    warned = true;
  }

  function ensureScene(chapterId, sceneId) {
    const entry = entries.get(sceneId);
    if (disposed || entry?.chapter.id !== chapterId || !entry || entry.blocks !== entry.scene.blocks) return;
    if (!entry.mounted) {
      if (entry.cost > memory.current().operationBytes) { pressure(); return; }
      mount(entry);
      onChange();
    }
    // Let the caller scroll and resolve a DOM range before the next eviction pass.
    requested.add(entry);
    refresh();
    return entry.node;
  }

  function hasGap(range) {
    if (!range || range.collapsed) return false;
    for (const entry of entries.values()) {
      if (!entry.mounted && range.intersectsNode(entry.node)) return true;
    }
    return false;
  }

  function copyText(range, textOf) {
    let remaining = memory.current().operationBytes;
    const pieces = [];
    for (const chapter of owner.chapters) {
      const root = entries.get(chapter.scenes[0]?.id)?.node.parentElement;
      if (!root) return;
      if (root.hidden || !range.intersectsNode(root)) continue;
      const title = root.firstElementChild;
      if (!root.classList.contains('book-opening-continuation') && range.intersectsNode(title)) {
        remaining -= chapter.title.length * 8;
        if (remaining < 0) return;
        pieces.push({ node: title, text: chapter.title });
      }
      if (root.classList.contains('book-opening-title-only')) continue;
      for (const scene of chapter.scenes) {
        const entry = entries.get(scene.id);
        if (!range.intersectsNode(entry.node)) continue;
        remaining -= entry.cost * 2;
        if (remaining < 0 || entry.blocks !== scene.blocks) return;
        pieces.push({ node: entry.node, scene });
      }
    }
    return pieces.map(({ node, scene, text }) => {
      const source = text ?? textOf(scene);
      if (!node.contains(range.startContainer) && !node.contains(range.endContainer)) return source;
      // DOM Range stringification drops BR and paragraph boundaries. Resolve
      // partial scene endpoints in the same canonical text used for searches.
      const mapping = scene && editorMapping(node, { text: source });
      function offset(container, index, fallback) {
        if (!node.contains(container)) return fallback;
        if (mapping) return mapping.position(container, index);
        const title = doc.createRange();
        title.selectNodeContents(node);
        title.setEnd(container, index);
        return title.cloneContents().textContent.length;
      }
      const start = offset(range.startContainer, range.startOffset, 0);
      const end = offset(range.endContainer, range.endOffset, source.length);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end)
        throw new RangeError('Selection no longer matches manuscript text');
      return source.slice(start, end);
    }).join('\n\n');
  }

  function boundary(end) {
    const list = [...entries.values()];
    if (end) list.reverse();
    const target = list.find(entry => !entry.node.parentElement.hidden &&
      !entry.node.parentElement.classList.contains('book-opening-title-only'));
    return target && ensureScene(target.chapter.id, target.scene.id);
  }

  // The caret can remain in another chapter while the reader scrolls. Use
  // scene-relative coordinates because cold slots can grow above the reader.
  function hasProvisionalHeight(node) {
    return !node.closest?.('.page-view-active') && node.querySelector?.('[data-draftbound-large-prose-block]');
  }

  function viewportAnchor() {
    const port = scroll.getBoundingClientRect();
    for (const entry of entries.values()) {
      if (!entry.mounted || !isMounted(entry.node)) continue;
      const rect = entry.node.getBoundingClientRect();
      if (!rect.height || rect.bottom <= port.top || rect.top >= port.bottom) continue;
      const y = Math.max(port.top, rect.top);
      return {
        chapterId:entry.chapter.id, sceneId:entry.scene.id,
        fraction:(y - rect.top) / rect.height, offset:Math.min(y - port.top, scroll.clientHeight),
        ...(rect.width > 0 && hasProvisionalHeight(entry.node)
          ? { sceneWidth:rect.width, sceneY:y - rect.top } : {})
      };
    }
  }

  function restoreViewport(anchor) {
    const node = ensureScene(anchor.chapterId, anchor.sceneId);
    if (!node) return false;
    const rect = node.getBoundingClientRect(), port = scroll.getBoundingClientRect();
    if (!rect.height || !port.height) return false;
    // Newly measured paragraphs anywhere in the scene can change its total
    // height. Keep the exact offset when wrapping and scale are unchanged.
    const sameLayout = anchor.sceneWidth === rect.width && anchor.sceneY >= 0 &&
      anchor.sceneY < rect.height && hasProvisionalHeight(node);
    const distance = sameLayout ? anchor.sceneY : anchor.fraction * rect.height;
    scroll.scrollTop += rect.top + distance - port.top - Math.min(anchor.offset, port.height - 1);
    return true;
  }

  function update() {
    frame = undefined;
    if (disposed || !editor.isConnected || busy()) return;
    const viewport = scroll.getBoundingClientRect();
    if (!(viewport.height > 0) || !editor.getClientRects().length) return;
    const { operationBytes, idleBytes } = memory.current();
    let available = operationBytes, idle = idleBytes;
    const top = viewport.top, bottom = viewport.bottom, margin = viewport.height;
    const selection = doc.getSelection();
    const range = selection?.rangeCount && selection.getRangeAt(0);
    const visible = [], near = [], far = [];
    for (const entry of entries.values()) {
      const rect = entry.node.getBoundingClientRect();
      if (!rect.height) continue;
      if (rect.bottom > top && rect.top < bottom) visible.push({ entry, rect });
      else if (rect.bottom > top - margin && rect.top < bottom + margin) near.push(entry);
      else if (entry.mounted && !requested.has(entry) && !(range &&
        (entry.node.contains(range.startContainer) || entry.node.contains(range.endContainer)))) far.push(entry);
    }
    requested.clear();
    const add = [];
    for (const { entry } of visible) {
      if (entry.mounted) continue;
      if (entry.cost > available) { pressure(); continue; }
      add.push(entry);
      available -= entry.cost;
    }
    for (const entry of near) {
      if (entry.mounted || entry.cost > Math.min(available, idle)) continue;
      add.push(entry);
      idle -= entry.cost;
      available -= entry.cost;
    }
    if (!add.length && !far.length) return;

    // Keep an exact pixel within a live scene. For thumb jumps into an unmounted
    // span, preserve the proportional position in the destination scene.
    // A cold predecessor may grow by thousands of lines. Preserve the live
    // target beside it, especially after Ctrl+End on a short closing scene.
    const anchor = visible.find(item => item.entry.mounted) ?? visible[0];
    const atEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1;
    const atStart = scroll.scrollTop <= 1;
    const y = anchor && Math.max(anchor.rect.top, top);
    const fraction = anchor && (y - anchor.rect.top) / anchor.rect.height;
    for (const entry of add) mount(entry);
    for (const entry of far) {
      const node = slot(entry);
      entry.node.replaceWith(node);
      entry.node = node;
      entry.mounted = false;
    }
    onChange();
    if (atEnd && !atStart) scroll.scrollTop = scroll.scrollHeight;
    else if (anchor && !atStart) {
      const rect = anchor.entry.node.getBoundingClientRect();
      scroll.scrollTop += rect.top + fraction * rect.height - y;
    }
    refresh();
  }

  function refresh() {
    if (!disposed && frame === undefined) frame = win.requestAnimationFrame(update);
  }

  function dispose() {
    disposed = true;
    if (windowsByEditor.get(editor) === controller) windowsByEditor.delete(editor);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    scroll.removeEventListener('scroll', refresh);
    unsubscribe();
    delete editor.dataset.continuousBook;
    scroll.style.overflowAnchor = previousAnchor;
    entries.clear();
    requested.clear();
  }
  const unsubscribe = memory.subscribe(refresh);
  scroll.addEventListener('scroll', refresh, { passive: true });
  const controller = { owner, sceneText, availableBytes: () => memory.current().operationBytes,
    reconcile, node: id => entries.get(id)?.node, ensureScene, boundary, isMounted, edited,
    viewportAnchor, restoreViewport, hasGap, copyText, refresh, dispose };
  windowsByEditor.set(editor, controller);
  return controller;
}
