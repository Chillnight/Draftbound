import { editorMapping } from './editor-mapping.mjs';
import { findScene,flattenScenes } from './project-tools.mjs';
import { readTopLevelBlocks } from './editor-dom.mjs';
import { fonts } from './font-catalog.mjs';
import { sameManuscriptImage } from './manuscript-image-model.mjs';
import { isParagraphLineHeight,manuscriptRunsFitProject } from './format-tools.mjs';

const ALIGNMENTS = new Set(['left', 'center', 'right', 'justify']);
const LINE_HEIGHTS = new Set([1, 1.5, 2]);
const CHARACTER_FIELDS = ['fontFamily', 'fontSize'];

const blockText = (block) => (block?.runs || []).map((run) => String(run?.text ?? '')).join('');
const sceneText = (blocks) => blocks.map(blockText).join('\n\n');

function normalizedSetters(setters) {
  if (!setters || typeof setters !== 'object' || Array.isArray(setters)) return undefined;
  const result = {};
  for (const [key, value] of Object.entries(setters)) {
    if (!['fontFamily', 'fontSize', 'alignment', 'lineHeight'].includes(key)) return undefined;
    if (value === undefined) continue;
    if (key === 'fontFamily' && !fonts.includes(value)) return undefined;
    if (key === 'fontSize' && (!Number.isFinite(value) || value < 6 || value > 72)) return undefined;
    if (key === 'alignment' && !ALIGNMENTS.has(value)) return undefined;
    if (key === 'lineHeight' && (!LINE_HEIGHTS.has(value) || !isParagraphLineHeight(value))) return undefined;
    result[key] = value;
  }
  return result;
}

function selectionSpan(blocks, slice, index) {
  const length = blockText(blocks[index]).length;
  const start = index === slice.start.index ? slice.start.offset : 0;
  const end = index === slice.end.index ? slice.end.offset : length;
  return { start: Math.max(0, Math.min(length, start)), end: Math.max(0, Math.min(length, end)) };
}

function deriveParagraphIndices(blocks, slice) {
  if (Array.isArray(slice.paragraphIndices))
    return [...new Set(slice.paragraphIndices.filter((index) => Number.isInteger(index) &&
      index >= slice.start.index && index <= slice.end.index && index >= 0 && index < blocks.length))];
  const indices = [];
  for (let index = slice.start.index; index <= slice.end.index; index++) {
    const { start, end } = selectionSpan(blocks, slice, index);
    const text = blockText(blocks[index]);
    if (end > start || (!text.length && slice.wholeBlocks?.includes(index))) indices.push(index);
  }
  return indices;
}

function splitAndSetRuns(runs, start, end, setters) {
  const output = [];
  let offset = 0;
  let changed = false;
  for (const run of runs || []) {
    const text = String(run?.text ?? '');
    const from = Math.max(0, start - offset);
    const to = Math.min(text.length, end - offset);
    if (to <= from) {
      output.push({ ...run, text });
      offset += text.length;
      continue;
    }
    const pieces = [];
    if (from > 0) pieces.push({ ...run, text: text.slice(0, from) });
    {
      const selectedText = text.slice(from, to);
      // U+000C is a structural page-break marker, not printable manuscript text.
      let segmentStart = 0;
      for (let cursor = 0; cursor <= selectedText.length; cursor++) {
        if (cursor === selectedText.length || selectedText[cursor] === '\f') {
          if (cursor > segmentStart) {
            const selectedRun = { ...run, text: selectedText.slice(segmentStart, cursor) };
            for (const [key, value] of Object.entries(setters)) {
              if (!CHARACTER_FIELDS.includes(key)) continue;
              if (selectedRun[key] !== value) {
                selectedRun[key] = value;
                changed = true;
              }
            }
            pieces.push(selectedRun);
          }
          if (cursor < selectedText.length) pieces.push({ ...run, text: '\f' });
          segmentStart = cursor + 1;
        }
      }
    }
    if (to < text.length) pieces.push({ ...run, text: text.slice(to) });
    output.push(...pieces);
    offset += text.length;
  }
  return { runs: output.length ? output : [{ text: '' }], changed };
}

/**
 * Apply the four supported setters to one scene's canonical block slice.
 * This function has no DOM, project, persistence, or history side effects.
 * `slice.start` and `slice.end` use block indexes and UTF-16 offsets.
 */
export function transformSelectionFormat(blocks, slice, setters) {
  const values = normalizedSetters(setters);
  if (!Array.isArray(blocks) || !slice || !values || !slice.start || !slice.end ||
      !Number.isInteger(slice.start.index) || !Number.isInteger(slice.end.index) ||
      slice.start.index < 0 || slice.end.index >= blocks.length || slice.start.index > slice.end.index ||
      !Number.isInteger(slice.start.offset) || !Number.isInteger(slice.end.offset) ||
      slice.start.offset < 0 || slice.end.offset < 0 ||
      slice.start.offset > blockText(blocks[slice.start.index]).length ||
      slice.end.offset > blockText(blocks[slice.end.index]).length) return null;

  const paragraphIndices = deriveParagraphIndices(blocks, slice);
  const selectedBlocks = new Set(paragraphIndices);
  let changed = false;
  const afterBlocks = blocks.slice();
  const selectedIndices = new Set(paragraphIndices);
  for (let index = slice.start.index; index <= slice.end.index; index++) selectedIndices.add(index);
  for (const index of selectedIndices) {
    const block = blocks[index];
    if (block.image) continue;
    const next = { ...block };
    const { start, end } = selectionSpan(blocks, slice, index);
    if (end > start && Object.keys(values).some((key) => CHARACTER_FIELDS.includes(key))) {
      const result = splitAndSetRuns(block.runs, start, end, values);
      if (result.changed) {
        requireSavableManuscriptRuns(result.runs);
        next.runs = result.runs;
        changed = true;
      }
    }
    const text = blockText(block);
    const pageBreakOnly = text.length > 0 && [...text].every((character) => character === '\f');
    if (selectedBlocks.has(index) && !pageBreakOnly) {
      for (const [key, value] of Object.entries(values)) {
        if (key === 'alignment') {
          if (next.align !== value) {
            next.align = value;
            changed = true;
          }
        } else if (key === 'lineHeight' && next.lineHeight !== value) {
          next.lineHeight = value;
          changed = true;
        }
      }
    }
    if (next.runs !== block.runs || next.align !== block.align || next.lineHeight !== block.lineHeight) afterBlocks[index] = next;
  }
  return { changed, beforeBlocks: blocks, afterBlocks: changed ? afterBlocks : blocks, paragraphIndices };
}

function stateFor(values) {
  if (!values.length) return { state: 'empty', value: null };
  const first = values[0];
  return values.every((value) => Object.is(value, first))
    ? { state: 'common', value: first }
    : { state: 'mixed', value: null };
}

/** Report explicit common/mixed values over selected characters and paragraphs. */
export function summarizeSelectionFormat(slices) {
  const collected = { fontFamily: [], fontSize: [], alignment: [], lineHeight: [] };
  for (const item of slices || []) {
    const blocks = item.beforeBlocks;
    if (!Array.isArray(blocks) || !item.slice) continue;
    const slice = item.slice;
    for (let index = slice.start.index; index <= slice.end.index; index++) {
      const { start, end } = selectionSpan(blocks, slice, index);
      if (end <= start) continue;
      let offset = 0;
      for (const run of blocks[index]?.runs || []) {
        const text = String(run?.text ?? '');
        const from = Math.max(start, offset), to = Math.min(end, offset + text.length);
        if (to > from) {
          const selected = text.slice(from - offset, to - offset);
          if (selected.replaceAll('\f', '').length > 0) {
            collected.fontFamily.push(run.fontFamily ?? null);
            collected.fontSize.push(run.fontSize ?? null);
          }
        }
        offset += text.length;
      }
    }
    for (const index of deriveParagraphIndices(blocks, slice)) {
      const text = blockText(blocks[index]);
      if (text.length > 0 && [...text].every((character) => character === '\f')) continue;
      collected.alignment.push(blocks[index].align ?? null);
      collected.lineHeight.push(blocks[index].lineHeight ?? null);
    }
  }
  return Object.fromEntries(Object.entries(collected).map(([key, values]) => [key, stateFor(values)]));
}

export function requireSavableManuscriptRuns(runs) {
  if (!manuscriptRunsFitProject(runs)) {
    const error = new RangeError('Selection formatting would exceed a manuscript segment limit.');
    error.code = 'E_MANUSCRIPT_SEGMENTS';
    throw error;
  }
}

/** Preflight all array identities and mirrors for a single model publication. */
export function prepareManuscriptPublication(project,changes) {
  const scenes = new Map(), chapters = new Map();
  const targets = changes.length > 32 ? new Map() : null;
  if (targets) for (const chapter of project.chapters)
    for (const scene of chapter.scenes) targets.set(scene.id, { chapter, scene });
  for (const change of changes) {
    const target = targets ? targets.get(change.sceneId) : findScene(project,change.sceneId);
    if (!target || target.scene.blocks !== change.beforeBlocks || scenes.has(target.scene)) return null;
    scenes.set(target.scene,change.afterBlocks);
    chapters.set(target.chapter,undefined);
  }
  for (const chapter of chapters.keys()) {
    const replacements = chapter.scenes.map(scene => scenes.has(scene) ? { ...scene,blocks:scenes.get(scene) } : scene);
    chapters.set(chapter,{ ...chapter,scenes:replacements,blocks:flattenScenes(replacements,{copy:false}) });
  }
  return { scenes,chapters };
}

function comparePoints(document, leftNode, leftOffset, rightNode, rightOffset) {
  const left = document.createRange();
  const right = document.createRange();
  left.setStart(leftNode, leftOffset);
  left.collapse(true);
  right.setStart(rightNode, rightOffset);
  right.collapse(true);
  return left.compareBoundaryPoints(document.defaultView.Range.START_TO_START, right);
}

function logicalBlockNodes(root) {
  const entries = [];
  const isList = (node) => node?.nodeType === 1 && ['OL', 'UL'].includes(node.tagName);
  const isParagraph = (node) => node?.nodeType === 1 && ['P', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(node.tagName);
  const isExcluded = (node) => node?.nodeType === 1 &&
    (node.getAttribute('contenteditable') === 'false' || node.classList.contains('book-chapter-title') ||
     ['HR', 'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(node.tagName));
  const add = (element, ownNodes) => {
    if (!ownNodes.length) return;
    const clone = element.cloneNode(true);
    for (const list of clone.querySelectorAll('ol,ul')) list.remove();
    const blocks = readTopLevelBlocks(clone);
    if (blocks.length) entries.push({ element, ownNodes, blocks });
  };
  const visit = (node) => {
    if (isExcluded(node)) return;
    if (isList(node)) {
      for (const child of node.children) if (child.tagName === 'LI') visit(child);
      return;
    }
    if (node?.nodeType !== 1) return;
    if (node.tagName === 'LI') {
      const ownNodes = [...node.childNodes].filter((child) => !isList(child));
      const hasNestedList = [...node.children].some(isList);
      const hasOwnContent = ownNodes.some((child) => child.nodeType === 3 ? child.data.length > 0 :
        child.nodeType === 1 && !isExcluded(child) && (child.tagName === 'BR' || child.textContent.length > 0));
      if (hasOwnContent || !hasNestedList) add(node, ownNodes.length ? ownNodes : [node]);
      for (const child of node.children) if (isList(child)) visit(child);
      return;
    }
    if (node.tagName === 'BLOCKQUOTE') {
      const blockChildren = [...node.children].some((child) => isParagraph(child) || child.tagName === 'DIV' || isList(child));
      if (blockChildren) for (const child of node.children) visit(child);
      else add(node, [...node.childNodes]);
      return;
    }
    if (isParagraph(node)) {
      add(node, [...node.childNodes]);
      return;
    }
    for (const child of node.childNodes) visit(child);
  };
  for (const child of root.childNodes) visit(child);
  return entries;
}

export function blockShapeMatches(left, right) {
  if (left?.image || right?.image) return sameManuscriptImage(left?.image, right?.image);
  const paragraphKeys = ['heading', 'kind', 'list', 'listLevel', 'listStart', 'listFormat', 'indent', 'align', 'lineHeight', 'ruleBelow'];
  const runKeys = ['bold', 'italic', 'underline', 'strike', 'script', 'fontFamily', 'fontSize'];
  if (paragraphKeys.some((key) => !Object.is(left?.[key], right?.[key]))) return false;
  const leftRuns = left?.runs || [], rightRuns = right?.runs || [];
  if (leftRuns.length !== rightRuns.length) return false;
  return leftRuns.every((run, index) => runKeys.every((key) => Object.is(run?.[key], rightRuns[index]?.[key])) &&
    String(run?.text ?? '') === String(rightRuns[index]?.text ?? ''));
}

function rangeContainsNode(document, clipped, candidate) {
  if (!candidate.ownNodes.length) return false;
  const firstRange = document.createRange();
  const lastRange = document.createRange();
  firstRange.selectNode(candidate.ownNodes[0]);
  lastRange.selectNode(candidate.ownNodes.at(-1));
  return comparePoints(document, clipped.startContainer, clipped.startOffset,
      firstRange.startContainer, firstRange.startOffset) <= 0 &&
    comparePoints(document, clipped.endContainer, clipped.endOffset,
      lastRange.endContainer, lastRange.endOffset) >= 0;
}

function logicalPoint(document, candidates, blocks, node, offset) {
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    const belongsToOwnContent = candidate.ownNodes.some((ownNode) => ownNode === node || ownNode.contains?.(node));
    let elementBoundaryInOwnContent = false;
    if (node === candidate.element) {
      const positions = candidate.ownNodes.map((ownNode) => [...candidate.element.childNodes].indexOf(ownNode)).filter((position) => position >= 0);
      elementBoundaryInOwnContent = positions.length > 0 && offset >= Math.min(...positions) && offset <= Math.max(...positions) + 1;
    }
    if (!belongsToOwnContent && !elementBoundaryInOwnContent) continue;
    const blockIndex = candidate.blockIndex;
    const localMapping = editorMapping(candidate.element, { text: blockText(blocks[blockIndex]) });
    const localOffset = localMapping.position(node, offset);
    if (!Number.isInteger(localOffset)) return null;
    return { index: blockIndex, offset: Math.max(0, Math.min(blockText(blocks[blockIndex]).length, localOffset)) };
  }
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    const first = candidate.ownNodes[0], last = candidate.ownNodes.at(-1);
    if (comparePoints(document, node, offset, first, 0) <= 0)
      return { index: candidate.blockIndex, offset: 0 };
    if (comparePoints(document, node, offset, last, last.nodeType === 3 ? last.length : last.childNodes.length) <= 0)
      return { index: candidate.blockIndex, offset: blockText(blocks[candidate.blockIndex]).length };
  }
  const last = candidates.at(-1);
  return last ? { index: last.blockIndex, offset: blockText(blocks[last.blockIndex]).length } : null;
}

function hasLogicalTargets(document, intersection, root) {
  try {
    const blocks = readTopLevelBlocks(root);
    const mapping = editorMapping(root);
    if (mapping.text !== sceneText(blocks)) return true;
    const candidates = logicalBlockNodes(root);
    if (candidates.length !== blocks.length) return true;
    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index];
      if (candidate.blocks.length !== 1 || blockText(candidate.blocks[0]) !== blockText(blocks[index])) return true;
      candidate.blockIndex = index;
    }
    const startPoint = logicalPoint(document, candidates, blocks, intersection.clipped.startContainer, intersection.clipped.startOffset);
    const endPoint = logicalPoint(document, candidates, blocks, intersection.clipped.endContainer, intersection.clipped.endOffset);
    if (!startPoint || !endPoint || startPoint.index > endPoint.index) return true;
    for (const candidate of candidates) {
      const index = candidate.blockIndex;
      if (index < startPoint.index || index > endPoint.index) continue;
      const text = blockText(blocks[index]);
      const from = index === startPoint.index ? startPoint.offset : 0;
      const to = index === endPoint.index ? endPoint.offset : text.length;
      if (text.length && /[^\f]/u.test(text) && to > from) return true;
      if (!text.length && rangeContainsNode(document, intersection.clipped, candidate)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Resolve a live editor Range into ordered, owner-bound canonical scene slices. */
export function resolveManuscriptSelection({
  editor,
  project,
  range,
  selection,
  anchorNode,
  focusNode,
  mode = project?.writingMode,
  activeChapterId,
  activeSceneId,
}) {
  if (!editor || !project || !range || range.collapsed || !['book', 'chapter', 'scenes'].includes(mode)) return null;
  if (project.writingMode !== mode || range.startContainer.ownerDocument !== editor.ownerDocument ||
      range.endContainer.ownerDocument !== editor.ownerDocument) return null;
  const chapters = project.chapters || [];
  const sceneEntries = [];
  const unresolvedRoots = [];
  if (mode === 'scenes') {
    const chapter = chapters.find((item) => item.scenes?.some((scene) => scene.id === activeSceneId));
    const scene = chapter?.scenes.find((item) => item.id === activeSceneId);
    if (!chapter || !scene || !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
    sceneEntries.push({ chapter, scene, root: editor });
  } else {
    const roots = [...editor.querySelectorAll('section[data-scene-id]')];
    for (const root of roots) {
      const sceneId = root.dataset.sceneId;
      const chapterRoot = root.closest('.book-chapter[data-chapter-id]');
      const chapterId = chapterRoot?.dataset.chapterId || activeChapterId;
      const chapter = chapters.find((item) => item.id === chapterId);
      const scene = chapter?.scenes?.find((item) => item.id === sceneId);
      if (root.hidden || chapterRoot?.hidden || chapterRoot?.classList.contains('book-opening-title-only')) continue;
      if (mode === 'chapter' && chapterId !== activeChapterId) continue;
      if (!chapter || !scene || !chapterRoot && mode === 'book') {
        unresolvedRoots.push(root);
        continue;
      }
      sceneEntries.push({ chapter, scene, root });
    }
  }
  if (!sceneEntries.length) return null;
  const ordered = sceneEntries.sort((left, right) => {
    const chapterOrder = chapters.indexOf(left.chapter) - chapters.indexOf(right.chapter);
    return chapterOrder || left.chapter.scenes.indexOf(left.scene) - right.chapter.scenes.indexOf(right.scene);
  });
  const document = editor.ownerDocument;
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
  const rangeStart = { node: range.startContainer, offset: range.startOffset };
  const rangeEnd = { node: range.endContainer, offset: range.endOffset };
  const clippedRangeFor = (root) => {
    const boundary = document.createRange();
    boundary.selectNodeContents(root);
    const sceneStart = { node: boundary.startContainer, offset: boundary.startOffset };
    const sceneEnd = { node: boundary.endContainer, offset: boundary.endOffset };
    const start = comparePoints(document, rangeStart.node, rangeStart.offset, sceneStart.node, sceneStart.offset) > 0
      ? rangeStart : sceneStart;
    const end = comparePoints(document, rangeEnd.node, rangeEnd.offset, sceneEnd.node, sceneEnd.offset) < 0
      ? rangeEnd : sceneEnd;
    if (comparePoints(document, start.node, start.offset, end.node, end.offset) >= 0) return undefined;
    const clipped = document.createRange();
    clipped.setStart(start.node, start.offset);
    clipped.setEnd(end.node, end.offset);
    return { start, end, clipped };
  };
  if (unresolvedRoots.some((root) => {
    const intersection = clippedRangeFor(root);
    return intersection && hasLogicalTargets(document, intersection, root);
  })) return null;
  const slices = [];
  for (const { chapter, scene, root } of ordered) {
    const intersection = clippedRangeFor(root);
    if (!intersection) continue;
    const { start, end, clipped } = intersection;
    const liveBlocks = readTopLevelBlocks(root);
    const liveMapping = editorMapping(root);
    if (liveMapping.text !== sceneText(liveBlocks)) return null;
    const candidates = logicalBlockNodes(root);
    let candidateIndex = 0;
    for (const candidate of candidates) {
      if (candidate.blocks.length !== 1 || candidateIndex >= liveBlocks.length ||
          blockText(candidate.blocks[0]) !== blockText(liveBlocks[candidateIndex])) return null;
      candidate.blockIndex = candidateIndex++;
    }
    if (candidateIndex !== liveBlocks.length) return null;
    const startPoint = logicalPoint(document, candidates, liveBlocks, clipped.startContainer, clipped.startOffset);
    const endPoint = logicalPoint(document, candidates, liveBlocks, clipped.endContainer, clipped.endOffset);
    if (!startPoint || !endPoint || startPoint.index > endPoint.index ||
        (startPoint.index === endPoint.index && startPoint.offset > endPoint.offset)) return null;
    const paragraphIndices = [];
    for (const candidate of candidates) {
      const index = candidate.blockIndex;
      if (index < startPoint.index || index > endPoint.index) continue;
      const text = blockText(scene.blocks[index]);
      const from = index === startPoint.index ? startPoint.offset : 0;
      const to = index === endPoint.index ? endPoint.offset : text.length;
      const printable = text.length > 0 && /[^\f]/u.test(text);
      if (printable && to > from) paragraphIndices.push(index);
      else if (!text.length && rangeContainsNode(document, clipped, candidate)) paragraphIndices.push(index);
    }
    if (!paragraphIndices.length) continue;
    if (!Array.isArray(scene.blocks) || scene.blocks.length !== liveBlocks.length ||
      scene.blocks.some((block, index) => !block || !Array.isArray(block.runs) ||
        block.runs.some((run) => !run || typeof run.text !== 'string') || !blockShapeMatches(liveBlocks[index], block))) return null;
    slices.push({
      chapterId: chapter.id,
      sceneId: scene.id,
      beforeBlocks: scene.blocks,
      slice: { start: startPoint, end: endPoint, paragraphIndices },
    });
  }
  if (!slices.length) return null;
  let direction = 'forward';
  if (anchorNode && focusNode) {
    const activeSelection = selection || document.getSelection();
    if (activeSelection?.anchorNode === anchorNode && activeSelection.focusNode === focusNode) {
      direction = comparePoints(document, anchorNode, activeSelection.anchorOffset, focusNode, activeSelection.focusOffset) <= 0 ? 'forward' : 'backward';
    }
  }
  return { owner: project, mode, direction, slices, summary: summarizeSelectionFormat(slices) };
}
