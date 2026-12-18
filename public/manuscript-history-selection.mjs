import { editorMapping } from './editor-mapping.mjs';
import { readTopLevelBlocks } from './editor-dom.mjs';
import { findScene } from './project-tools.mjs';

const blockText = block => block.runs.map(run => run.text).join('');
const flatText = blocks => blocks.map(blockText).join('\n\n');
const singleBlockTags = new Set(['P', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE']);

function localRoot(editor, project, activeSceneId, node) {
  const element = node?.nodeType === 1 ? node : node?.parentElement;
  if (!element || !editor.contains(element) || element.closest('.book-chapter-title, hr')) return null;
  if (project?.writingMode === 'scenes') return { root: editor, id: activeSceneId };
  const root = element.closest('section[data-scene-id]');
  return root && editor.contains(root) ? { root, id: root.dataset.sceneId } : null;
}

function renderedRoot(editor, project, activeSceneId, sceneId) {
  if (project.writingMode === 'scenes') return sceneId === activeSceneId ? editor : null;
  return [...editor.querySelectorAll('section[data-scene-id]')].find(node => node.dataset.sceneId === sceneId) || null;
}

function simplePointRoot(root, blocks, index) {
  if (root.childNodes.length !== blocks.length) return null;
  const node = root.childNodes[index];
  if (!node || !singleBlockTags.has(node.tagName)) return null;
  const model = readTopLevelBlocks(node);
  return model.length === 1 && blockText(model[0]) === blockText(blocks[index]) ? node : null;
}

function topNode(root, node) {
  let top = node;
  while (top && top !== root && top.parentNode !== root) top = top.parentNode;
  return top?.parentNode === root ? top : null;
}

export function manuscriptHistoryBlockOffset(blocks, offset) {
  if (!Number.isInteger(offset) || offset < 0) return null;
  let remaining = offset;
  for (const [index, block] of blocks.entries()) {
    const length = blockText(block).length;
    if (remaining <= length) return { index, offset: remaining };
    if (index < blocks.length - 1 && remaining < length + 2) return { index, offset: length };
    remaining -= length + 2;
  }
  return null;
}

function sceneOffset(blocks, { index, offset }) {
  if (!blocks[index] || !Number.isInteger(offset) || offset < 0 || offset > blockText(blocks[index]).length) return null;
  let result = offset;
  for (let cursor = 0; cursor < index; cursor++) result += blockText(blocks[cursor]).length + 2;
  return result;
}

export function manuscriptHistoryPoint(editor, project, activeSceneId, node, offset) {
  const location = localRoot(editor, project, activeSceneId, node);
  const scene = location && findScene(project, location.id)?.scene;
  if (!scene || !Number.isInteger(offset)) return null;
  const { root, id } = location;
  const blocks = scene.blocks;
  // selectNode(paragraph) exposes parent/child boundaries. The separator
  // belongs to the selected block, so its ending boundary starts the survivor.
  if (node === root && offset < blocks.length && simplePointRoot(root,blocks,offset))
    return {sceneId:id,index:offset,offset:0};
  const top = topNode(root, node);
  if (top) {
    const index = Array.prototype.indexOf.call(root.childNodes, top);
    if (simplePointRoot(root, blocks, index) === top) {
      const local = editorMapping(top, { text: blockText(blocks[index]) }).position(node, offset);
      if (Number.isInteger(local)) return { sceneId: id, index, offset: local };
    }
  }
  const position = editorMapping(root, { text: flatText(blocks) }).position(node, offset);
  const point = Number.isInteger(position) && manuscriptHistoryBlockOffset(blocks, position);
  return point ? { sceneId: id, ...point } : null;
}

export function manuscriptHistorySelection(editor, project, activeSceneId, selection = editor.ownerDocument.getSelection()) {
  if (!selection?.rangeCount) return null;
  const anchor = manuscriptHistoryPoint(editor, project, activeSceneId, selection.anchorNode, selection.anchorOffset);
  const focus = selection.isCollapsed ? anchor
    : manuscriptHistoryPoint(editor, project, activeSceneId, selection.focusNode, selection.focusOffset);
  return anchor && focus ? { anchor, focus } : null;
}

export function manuscriptHistoryTarget(editor, project, activeSceneId, range) {
  if (!range) return null;
  const start = manuscriptHistoryPoint(editor, project, activeSceneId, range.startContainer, range.startOffset);
  const end = range.startContainer === range.endContainer && range.startOffset === range.endOffset ? start
    : manuscriptHistoryPoint(editor, project, activeSceneId, range.endContainer, range.endOffset);
  return start && end && start.sceneId === end.sceneId ? { start, end } : null;
}

export function manuscriptHistoryDomPoint(editor, project, activeSceneId, point) {
  const scene = point && findScene(project, point.sceneId)?.scene;
  const root = scene && renderedRoot(editor, project, activeSceneId, point.sceneId);
  if (!root || !scene.blocks[point.index]) return null;
  const localRoot = simplePointRoot(root, scene.blocks, point.index);
  let range;
  if (localRoot) {
    const text = blockText(scene.blocks[point.index]);
    range = editorMapping(localRoot, { text }).range(point.offset, point.offset);
  } else {
    const offset = sceneOffset(scene.blocks, point);
    if (offset === null) return null;
    range = editorMapping(root, { text: flatText(scene.blocks) }).range(offset, offset);
  }
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

export function restoreManuscriptHistorySelection(editor, project, activeSceneId, selection) {
  if (!selection || !project) return false;
  const anchor = manuscriptHistoryDomPoint(editor, project, activeSceneId, selection.anchor);
  const focus = manuscriptHistoryDomPoint(editor, project, activeSceneId, selection.focus);
  if (!anchor || !focus) return false;
  editor.focus({ preventScroll: true });
  editor.ownerDocument.getSelection().setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  return true;
}
