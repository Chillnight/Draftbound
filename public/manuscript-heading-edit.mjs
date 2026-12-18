import { appendBlocks } from './editor-dom.mjs';

const blockText = block => block.runs.map(run => run.text).join('');
const deletions = new Set(['deleteByCut', 'deleteContentForward', 'deleteContentBackward']);

function sceneOffset(blocks, point) {
  let offset = point.offset;
  for (let cursor = 0; cursor < point.index; cursor++) offset += blockText(blocks[cursor]).length + 2;
  return offset;
}

/** Preserve an overlapping comment when undoing Blink's normal split or soft break. */
export function nativeHeadingBreakEdit(blocks, capture, inputType, before, after) {
  const {start,end} = capture?.span || {};
  const {anchor,focus} = capture?.selection || {};
  const block = blocks?.[start?.index];
  if (!['insertParagraph','insertLineBreak'].includes(inputType) || !block?.heading || !anchor || !focus ||
      !end || start.sceneId !== end.sceneId || start.index !== end.index || start.offset !== end.offset ||
      anchor.sceneId !== focus.sceneId || anchor.index !== focus.index || anchor.offset !== focus.offset ||
      anchor.sceneId !== start.sceneId || anchor.index !== start.index || anchor.offset !== start.offset ||
      typeof before !== 'string' || typeof after !== 'string') return undefined;
  const replacement = inputType === 'insertParagraph' ? '\n\n' : '\n';
  const offset = sceneOffset(blocks,start);
  if (after.length !== before.length + replacement.length ||
      !after.startsWith(before.slice(0,offset) + replacement) || !after.endsWith(before.slice(offset))) return undefined;
  return {start:offset,end:offset,expected:'',replacement};
}

/** A whole-block selection ends before the first character of its survivor. */
export function planHeadingEdit(blocks, span, collapsed, inputType) {
  const { start, end } = span || {};
  const heading = blocks?.[start?.index];
  if (!heading || !Number.isInteger(heading.heading) || heading.heading < 2 || heading.heading > 6 ||
      !end || start.sceneId !== end.sceneId || !blocks[end.index]) return null;
  const text = blockText(heading);
  const insert = inputType === 'insertParagraph';
  if (insert) {
    if (!collapsed || start.index !== end.index || start.offset !== text.length ||
        end.offset !== start.offset || !text.trim()) return null;
  } else if (!deletions.has(inputType) || collapsed || start.index >= end.index || start.offset !== 0 || end.offset !== 0)
    return null;

  const index = insert ? start.index + 1 : start.index;
  const selected = insert ? [] : blocks.slice(index, end.index);
  const afterBlocks = insert
    ? [...blocks.slice(0, index), { runs: [{ text:'' }] }, ...blocks.slice(index)]
    : [...blocks.slice(0, index), ...blocks.slice(end.index)];
  const offset = sceneOffset(blocks,start);
  const expected = selected.map(block => blockText(block) + '\n\n').join('');
  const edit = { start:offset, end:offset + expected.length, expected, replacement:insert ? '\n\n' : '' };
  return { afterBlocks, index, selected, edit };
}

/** Use the native cut event's writable clipboard synchronously, before removing source blocks. */
export function stageHeadingClipboard(doc, clipboard, selected) {
  if (!clipboard) return false;
  const container = doc.createElement('div');
  appendBlocks(container, selected);
  // An authored page break is represented by its marker, not its transient caret landing.
  for (const landing of container.querySelectorAll('[data-draftbound-caret-style]')) landing.remove();
  clipboard.setData('text/plain', selected.map(block => blockText(block) + '\n').join(''));
  clipboard.setData('text/html', container.innerHTML);
  return true;
}
