import { readBlocks } from './editor-dom.mjs';
import { editorTextNode, isPageBreakMarker } from './editor-text.mjs';

const plain = (blocks) => blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n\n');
const generationMappings = new WeakMap();

function firstPointEndingAfter(points, offset) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (points[middle].end <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function firstPointStartingAtOrAfter(points, offset) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (points[middle].start < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function buildEditorMapping(root, snapshot) {
  const text = typeof snapshot === 'string' ? snapshot : plain(readBlocks(root));
  const points = [];
  const pointsByNode = new WeakMap();
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  let offset = 0;
  while ((node = walker.nextNode())) {
    const protectedParent = node.parentElement.closest('[contenteditable="false"],.book-chapter-title');
    if (protectedParent && !isPageBreakMarker(protectedParent)) continue;
    const geometry = editorTextNode(node);
    const value = geometry.text;
    if (!value) continue;
    const start = text.indexOf(value, offset);
    if (start < 0) continue;
    const point = { node, start, end: start + value.length, geometry };
    points.push(point);
    pointsByNode.set(node, point);
    offset = point.end;
  }

  function pointAtStart(offset) {
    const containingIndex = firstPointEndingAfter(points, offset);
    const containing = points[containingIndex];
    if (containing && containing.start <= offset) return containing;
    const nextIndex = firstPointStartingAtOrAfter(points, offset);
    return points[nextIndex] || points.at(-1);
  }

  function pointAtEnd(offset) {
    const containingIndex = firstPointEndingAfter(points, offset - 1);
    const containing = points[containingIndex];
    if (containing && containing.start < offset && offset <= containing.end) return containing;
    const previousIndex = firstPointStartingAtOrAfter(points, offset) - 1;
    return points[previousIndex];
  }

  function position(container, local) {
    const direct = pointsByNode.get(container);
    if (direct) return direct.start + direct.geometry.toText(local);
    const range = root.ownerDocument.createRange();
    range.selectNodeContents(root);
    try {
      range.setEnd(container, local);
    } catch {
      return undefined;
    }
    // Read the same codec for element-boundary selections, including empty paragraphs.
    const fragment = root.ownerDocument.createElement('div');
    fragment.append(range.cloneContents());
    return Math.min(text.length, plain(readBlocks(fragment)).length);
  }

  function range(start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length)
      return undefined;
    const a = pointAtStart(start);
    const b = end === start ? a : pointAtEnd(end);
    const result = root.ownerDocument.createRange();
    if (!a || !b) {
      if (start === 0 && end === 0) {
        result.selectNodeContents(root);
        result.collapse(true);
        return result;
      }
      return undefined;
    }
    if (a.geometry.pageBreak) {
      if (start <= a.start) result.setStartBefore(a.geometry.pageBreak);
      else result.setStartAfter(a.geometry.pageBreak);
    } else result.setStart(a.node, Math.max(0, Math.min(a.node.length, a.geometry.toDom(start - a.start))));
    if (b.geometry.pageBreak) {
      if (end <= b.start) result.setEndBefore(b.geometry.pageBreak);
      else result.setEndAfter(b.geometry.pageBreak);
    } else result.setEnd(b.node, Math.max(0, Math.min(b.node.length, b.geometry.toDom(end - b.start, 'end'))));
    return result;
  }

  return { text, points, position, range };
}

/**
 * Build or reuse UTF-16 to DOM geometry for one editor generation.
 * Callers must change the generation after any content or formatting mutation.
 */
export function editorMapping(root, { text: snapshot, generation } = {}) {
  if (!root) throw new TypeError('An editor root is required.');
  if (generation !== undefined) {
    const cached = generationMappings.get(root);
    if (
      cached &&
      Object.is(cached.generation, generation) &&
      (typeof snapshot !== 'string' || cached.mapping.text === snapshot)
    )
      return cached.mapping;
    const mapping = buildEditorMapping(root, snapshot);
    generationMappings.set(root, { generation, mapping });
    return mapping;
  }
  return buildEditorMapping(root, snapshot);
}

/** Drop a cached projection when the caller cannot supply a new generation token. */
export function invalidateEditorMapping(root) {
  return !!root && generationMappings.delete(root);
}
