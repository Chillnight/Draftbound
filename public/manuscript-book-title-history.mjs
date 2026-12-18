import { createManuscriptHistory } from './manuscript-history.mjs';

const titleBlocks = (text,format) => [{ runs: [{ text }], format }];
const titleText = blocks => blocks[0].runs[0].text;
const titleFormat = blocks => blocks[0].format;
const formatEqual = (left,right) => left === right || JSON.stringify(left) === JSON.stringify(right);
const titleBytes = (title,titleFormat) => new TextEncoder().encode(JSON.stringify({title,titleFormat})).length;

function titleOf(node) {
  return (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.book-chapter-title');
}

export function bookChapterTitleAtSelection(editor, target, selection = editor.ownerDocument.getSelection()) {
  if (target !== editor && !editor.contains(target)) return null;
  const anchor = titleOf(selection?.anchorNode);
  const focus = titleOf(selection?.focusNode);
  if (anchor && anchor === focus && editor.contains(anchor)) return anchor;
  const focusedTitle = titleOf(target);
  return focusedTitle && editor.contains(focusedTitle) ? focusedTitle : null;
}

function titleOffset(title, node, offset) {
  if (!title.contains(node)) return null;
  const range = title.ownerDocument.createRange();
  range.selectNodeContents(title);
  range.setEnd(node, offset);
  return range.cloneContents().textContent.length;
}

export function captureBookTitleSelection(title, selection = title.ownerDocument.getSelection()) {
  if (!selection?.rangeCount) return null;
  const anchor = titleOffset(title, selection.anchorNode, selection.anchorOffset);
  const focus = titleOffset(title, selection.focusNode, selection.focusOffset);
  return anchor === null || focus === null ? null : { anchor, focus };
}

export function restoreBookTitleSelection(title, selection) {
  // An empty editable heading needs an actual line box and a caret target.
  if (!title.firstChild) title.append(title.ownerDocument.createElement('br'));
  const node = title.firstChild.nodeType === 3 ? title.firstChild : title;
  const length = node.nodeType === 3 ? node.length : 0;
  const bound = value => Math.max(0, Math.min(value ?? length, length));
  title.focus({ preventScroll: true });
  title.ownerDocument.getSelection().setBaseAndExtent(node, bound(selection?.anchor), node, bound(selection?.focus));
}

export function createBookTitleHistory() {
  let project;
  const states = new Map();

  function reset(owner) {
    project = owner;
    states.clear();
  }

  function boundary() {
    for (const state of states.values()) state.history.boundary();
  }

  function stateFor(chapter, text, format) {
    let state = states.get(chapter.id);
    if (!state || state.chapter !== chapter) {
      const history = createManuscriptHistory();
      history.reset(chapter);
      state = { chapter, blocks:titleBlocks(text,format), history,maxBytes:titleBytes(text,format) };
      states.set(chapter.id, state);
    } else if (titleText(state.blocks) !== text || !formatEqual(titleFormat(state.blocks),format)) {
      const next = titleBlocks(text,format);
      state.history.record({ owner: chapter, changes: [{ sceneId: chapter.id, beforeBlocks: state.blocks, afterBlocks: next }],
        kind: 'title-revision' });
      state.blocks = next;
      state.maxBytes = Math.max(state.maxBytes,titleBytes(text,format));
    }
    return state;
  }

  function record(owner, chapter, before, beforeSelection, afterSelection, kind, prior = {beforeFormat:chapter.titleFormat}) {
    const {beforeFormat} = prior;
    if (!owner || owner !== project || (before === chapter.title && formatEqual(beforeFormat,chapter.titleFormat))) return;
    const state = stateFor(chapter, before, beforeFormat);
    const next = titleBlocks(chapter.title,chapter.titleFormat);
    const groupable = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(kind) &&
      !!beforeSelection && beforeSelection.anchor === beforeSelection.focus &&
      !!afterSelection && afterSelection.anchor === afterSelection.focus;
    state.history.record({ owner: chapter, changes: [{ sceneId: chapter.id, beforeBlocks: state.blocks, afterBlocks: next }],
      kind, beforeSelection, afterSelection, groupable });
    state.blocks = next;
    state.maxBytes = Math.max(state.maxBytes,titleBytes(chapter.title,chapter.titleFormat));
  }

  function prepare(owner, chapter, direction) {
    if (!owner || owner !== project) return null;
    const state = stateFor(chapter, chapter.title, chapter.titleFormat);
    const step = state.history.prepareNavigation(chapter, direction);
    if (!step || step.changes[0]?.beforeBlocks !== state.blocks) return null;
    const { beforeBlocks, afterBlocks } = step.changes[0];
    return { text: titleText(afterBlocks), format:titleFormat(afterBlocks), selection: step.selection, commit() {
      if (project !== owner || state.blocks !== beforeBlocks || chapter.title !== titleText(beforeBlocks) ||
          !formatEqual(chapter.titleFormat,titleFormat(beforeBlocks)) || !step.commit()) return false;
      state.blocks = afterBlocks;
      return true;
    } };
  }

  function saveGrowth(owner) {
    if (!owner || owner !== project) return 0;
    let bytes = 0;
    for (const chapter of owner.chapters) {
      const state = states.get(chapter.id);
      if (state?.chapter === chapter) bytes += Math.max(0,state.maxBytes - titleBytes(chapter.title,chapter.titleFormat));
    }
    return bytes;
  }

  return { reset,boundary,record,prepare,saveGrowth };
}
