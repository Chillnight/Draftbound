import { findScene } from './project-tools.mjs';
import { continuousBookFor } from './continuous-book.mjs';
import { manuscriptHistorySelection, restoreManuscriptHistorySelection } from './manuscript-history-selection.mjs';

const storageKey = id => 'draftbound.writing-position.1.' + id;
const pixel = value => Number.isFinite(value) && Math.abs(value) <= 100_000_000;
const integer = value => Number.isSafeInteger(value) && value >= 0;

export function readWritingPosition(store, owner, version) {
  try {
    const raw = store.getItem(storageKey(owner.id));
    if (!raw || raw.length > 4096) return;
    const state = JSON.parse(raw);
    if (!state || state.mode !== owner.writingMode || state.version !== version ||
        !integer(version) || !pixel(state.top) || !pixel(state.left)) return;
    const where = findScene(owner, state.sceneId);
    if (!where || where.chapter.id !== state.chapterId) return;
    if (state.viewportAnchor !== undefined) {
      const anchor = state.viewportAnchor;
      if (state.mode !== 'book' || typeof anchor?.sceneId !== 'string' || typeof anchor.chapterId !== 'string' ||
          findScene(owner, anchor.sceneId)?.chapter.id !== anchor.chapterId ||
          !Number.isFinite(anchor.fraction) || anchor.fraction < 0 || anchor.fraction > 1 ||
          !pixel(anchor.offset) || anchor.offset < 0 || !pixel(state.height) || anchor.offset > state.height) return;
      if ((anchor.sceneWidth !== undefined || anchor.sceneY !== undefined) &&
          (!pixel(anchor.sceneWidth) || anchor.sceneWidth <= 0 || !pixel(anchor.sceneY) || anchor.sceneY < 0)) return;
    }
    if (state.selection) for (const point of [state.selection.anchor, state.selection.focus]) {
      if (!integer(point?.index) || !integer(point.offset) || typeof point.sceneId !== 'string') return;
      const location = findScene(owner, point.sceneId);
      const block = location?.scene.blocks[point.index];
      if (!block || block.image || (owner.writingMode === 'scenes' && point.sceneId !== state.sceneId) ||
          (owner.writingMode === 'chapter' && location.chapter !== where.chapter)) return;
      const text = block.runs.map(run => run.text).join('');
      if (point.offset > text.length ||
          (/[\uD800-\uDBFF]/u.test(text[point.offset - 1]) && /[\uDC00-\uDFFF]/u.test(text[point.offset]))) return;
    }
    return state;
  } catch { return undefined; }
}

function relativeFocus(editor, viewport) {
  const selection = editor.ownerDocument.getSelection();
  if (!selection?.rangeCount || !editor.contains(selection.focusNode)) return;
  const range = editor.ownerDocument.createRange();
  range.setStart(selection.focusNode, selection.focusOffset);
  range.collapse(true);
  const rect = range.getBoundingClientRect();
  if (rect.height) return rect.top - viewport.getBoundingClientRect().top;
}

/** Store layout coordinates and logical endpoints only, outside project history. */
export function createWritingPosition({ editor, viewport, state, beginNavigation }) {
  const doc = editor.ownerDocument;
  let timer, pending, last;
  function flush() {
    clearTimeout(timer);
    try {
      const current = state();
      if (pending || !current.ready || !current.owner || !current.chapterId || !current.sceneId) return;
      const { owner, chapterId, sceneId, version } = current;
      const selection = manuscriptHistorySelection(editor, owner, sceneId);
      const previous = last?.owner === owner && last.data.version === version && last.data.mode === owner.writingMode &&
        last.data.chapterId === chapterId && last.data.sceneId === sceneId ? last.data : undefined;
      const data = {
        version, mode: owner.writingMode, chapterId, sceneId,
        selection: selection ?? previous?.selection,
        viewportAnchor: continuousBookFor(editor, owner)?.viewportAnchor(),
        top: viewport.scrollTop, left: viewport.scrollLeft,
        height: viewport.clientHeight, width: viewport.clientWidth,
        focusTop: selection ? relativeFocus(editor, viewport) : undefined,
      };
      last = { owner, data };
      const raw = JSON.stringify(data);
      if (raw.length <= 4096) localStorage.setItem(storageKey(owner.id), raw);
    } catch { /* Optional local preferences cannot interrupt an edit or a save. */ }
  }
  function schedule() {
    clearTimeout(timer);
    if (!pending) timer = setTimeout(flush, 170);
  }
  function cancel() {
    if (pending) { pending = undefined; schedule(); }
  }
  function detach() {
    flush();
    pending = last = undefined;
    clearTimeout(timer);
  }
  function read(owner, version) {
    try { return readWritingPosition(localStorage, owner, version); } catch { return undefined; }
  }
  function restore(data) {
    if (!data) return;
    const { owner, session } = state();
    const navigation = beginNavigation();
    const token = pending = {};
    let selected = false;
    function apply() {
      const current = state();
      if (pending !== token || !navigation() || current.owner !== owner || current.session !== session ||
          current.version !== data.version || !current.ready || current.sceneId !== data.sceneId ||
          current.chapterId !== data.chapterId || owner.writingMode !== data.mode || doc.querySelector('dialog[open]')) return false;
      const book = continuousBookFor(editor, owner);
      if (!selected && data.selection) {
        if (book) for (const id of new Set([data.selection.anchor.sceneId, data.selection.focus.sceneId])) {
          const target = findScene(owner, id);
          if (target) book.ensureScene(target.chapter.id, id);
        }
        selected = restoreManuscriptHistorySelection(editor, owner, current.sceneId, data.selection);
      }
      viewport.scrollLeft = data.left;
      if (data.viewportAnchor && book?.restoreViewport(data.viewportAnchor)) return true;
      viewport.scrollTop = data.top;
      if (selected && pixel(data.focusTop)) {
        const focus = relativeFocus(editor, viewport);
        if (pixel(focus)) viewport.scrollTop += focus - data.focusTop;
      }
      return true;
    }
    const finish = () => {
      if (pending !== token) return;
      try { apply(); } catch { /* Leave the normal chapter view available. */ }
      pending = undefined;
    };
    requestAnimationFrame(() => {
      if (pending !== token) return;
      try { apply(); } catch { /* A layout pass can invalidate DOM endpoints. */ }
      Promise.resolve(doc.fonts?.ready).then(() => requestAnimationFrame(finish), finish);
      setTimeout(finish, 550);
    });
  }
  viewport.addEventListener('scroll', schedule, { passive: true });
  doc.addEventListener('selectionchange', () => { if (editor.contains(doc.getSelection()?.focusNode)) schedule(); });
  for (const name of ['keydown', 'pointerdown', 'wheel', 'beforeinput'])
    doc.addEventListener(name, cancel, { capture: true, passive: true });
  window.addEventListener('pagehide', flush);
  window.addEventListener('blur', flush);
  return { read, restore, flush, detach, schedule, cancel };
}
