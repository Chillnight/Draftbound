const LETTER_OR_MARK = /[\p{L}\p{M}]/u;
const MENTION_WORD = /[\p{L}\p{M}\p{N}_]/u;
const SPELLING_JOINER = /[’'\-]/u;
const BLOCK_TAGS = new Set(['P', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV']);
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const MAX_ANCESTOR_STEPS = 32;

function codePoints(value) {
  return [...String(value ?? '')];
}

function continuesSpellingTokenLeft(value) {
  const points = codePoints(value).slice(-2);
  const last = points.at(-1) || '';
  return LETTER_OR_MARK.test(last) || (SPELLING_JOINER.test(last) && LETTER_OR_MARK.test(points.at(-2) || ''));
}

function continuesSpellingTokenRight(value) {
  const points = codePoints(value).slice(0, 2);
  const first = points[0] || '';
  return LETTER_OR_MARK.test(first) || (SPELLING_JOINER.test(first) && LETTER_OR_MARK.test(points[1] || ''));
}

function isMentionWordPoint(value) {
  return !!value && MENTION_WORD.test(value);
}

function isLowSurrogate(value) {
  return value >= 0xdc00 && value <= 0xdfff;
}
function isHighSurrogate(value) {
  return value >= 0xd800 && value <= 0xdbff;
}
function splitsSurrogatePair(node, offset) {
  const raw = String(node?.data ?? '');
  return (
    offset > 0 &&
    offset < raw.length &&
    isHighSurrogate(raw.charCodeAt(offset - 1)) &&
    isLowSurrogate(raw.charCodeAt(offset))
  );
}
function markerTextNode(node, root) {
  let element = node?.parentElement,
    steps = 0;
  for (; element && steps < MAX_ANCESTOR_STEPS; element = element.parentElement, steps++) {
    if (element.getAttribute?.('data-draftbound-caret-style')?.startsWith('draftbound-caret-')) return true;
    if (element === root) return false;
  }
  return element ? undefined : false;
}
function mappedSlice(node, start, end, maxLength, root) {
  const raw = String(node?.data ?? '');
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > raw.length ||
    end - start > maxLength
  )
    return undefined;
  let text = raw.slice(start, end).replaceAll('\u00a0', ' ');
  const marker = markerTextNode(node, root);
  if (marker === undefined) return undefined;
  if (marker) text = text.replaceAll('\u2060', '');
  return text.length <= maxLength ? text : undefined;
}
function nodeAfter(root, node, direction = 'after') {
  const children = node?.childNodes;
  if (children?.length) return children[direction === 'before' ? children.length - 1 : 0];
  let steps = 0;
  for (let current = node; current && current !== root; current = current.parentNode) {
    if (++steps > MAX_ANCESTOR_STEPS) return null;
    const sibling = direction === 'before' ? current.previousSibling : current.nextSibling;
    if (sibling) return sibling;
  }
  return undefined;
}
function protectedElement(element) {
  return element?.getAttribute?.('contenteditable') === 'false' || element?.classList?.contains?.('book-chapter-title');
}
function protectedNode(node, root) {
  let element = node?.nodeType === ELEMENT_NODE ? node : node?.parentElement,
    steps = 0;
  for (; element && steps < MAX_ANCESTOR_STEPS; element = element.parentElement, steps++) {
    if (protectedElement(element)) return true;
    if (element === root) return false;
  }
  return element ? undefined : false;
}
function blockElement(node, root) {
  let element = node?.nodeType === ELEMENT_NODE ? node : node?.parentElement,
    steps = 0;
  for (; element && steps < MAX_ANCESTOR_STEPS; element = element.parentElement, steps++) {
    if (BLOCK_TAGS.has(element.tagName)) return element;
    if (element === root) return undefined;
  }
  return element ? null : undefined;
}

/** Return Range-like text only when its raw DOM walk stays within fixed character and node caps. */
export function safeRangeText(root, range, maxLength = 2000, maxNodes = 256, budget) {
  const start = range?.startContainer,
    end = range?.endContainer,
    startOffset = range?.startOffset,
    endOffset = range?.endOffset;
  if (
    !root ||
    start?.nodeType !== TEXT_NODE ||
    end?.nodeType !== TEXT_NODE ||
    !Number.isSafeInteger(maxLength) ||
    maxLength < 0 ||
    !Number.isSafeInteger(maxNodes) ||
    maxNodes < 1 ||
    !Number.isSafeInteger(startOffset) ||
    !Number.isSafeInteger(endOffset) ||
    splitsSurrogatePair(start, startOffset) ||
    splitsSurrogatePair(end, endOffset) ||
    !(start === root || root.contains?.(start)) ||
    !(end === root || root.contains?.(end))
  )
    return undefined;
  const chunks = [];
  let length = 0,
    visited = 0,
    current = start;
  while (current) {
    if (
      ++visited > maxNodes ||
      (budget && (!Number.isSafeInteger(budget.remaining) || budget.remaining < 0 || --budget.remaining < 0))
    )
      return undefined;
    if (current.nodeType === TEXT_NODE) {
      const from = current === start ? startOffset : 0,
        to = current === end ? endOffset : current.length;
      const part = mappedSlice(current, from, to, maxLength - length, root);
      if (part === undefined) return undefined;
      chunks.push(part);
      length += part.length;
    }
    if (current === end) return chunks.join('');
    current = nodeAfter(root, current, 'after');
  }
  return undefined;
}

/** Read at most two token-adjacent code points, respecting BR and block boundaries. */
export function liveBoundaryText(root, range, direction, { budget, maxPoints = 2, maxNodes = 16 } = {}) {
  const before = direction === 'before',
    container = before ? range?.startContainer : range?.endContainer,
    offset = before ? range?.startOffset : range?.endOffset;
  if (
    (direction !== 'before' && direction !== 'after') ||
    container?.nodeType !== TEXT_NODE ||
    !root ||
    !Number.isSafeInteger(maxPoints) ||
    maxPoints < 1 ||
    maxPoints > 2 ||
    !Number.isSafeInteger(maxNodes) ||
    maxNodes < 1 ||
    splitsSurrogatePair(container, offset)
  )
    return undefined;
  budget ??= { remaining: 256 };
  if (!Number.isSafeInteger(budget.remaining) || budget.remaining < 0) return undefined;
  const localLimit = 8,
    raw = String(container.data ?? '');
  let start = before ? Math.max(0, offset - localLimit) : Math.max(0, offset),
    end = before ? Math.max(0, offset) : Math.min(raw.length, offset + localLimit);
  if (
    start > 0 &&
    start < raw.length &&
    isLowSurrogate(raw.charCodeAt(start)) &&
    isHighSurrogate(raw.charCodeAt(start - 1))
  )
    start--;
  if (end > 0 && end < raw.length && isHighSurrogate(raw.charCodeAt(end - 1)) && isLowSurrogate(raw.charCodeAt(end)))
    end++;
  const local = mappedSlice(container, start, end, localLimit + 1, root);
  if (local === undefined) return undefined;
  const points = Array.from(local),
    result = [];
  if (before) points.reverse();
  for (const point of points) {
    result.push(point);
    if (result.length >= maxPoints) break;
  }
  if (result.length >= maxPoints) return before ? result.reverse().join('') : result.join('');
  const clipped = before ? offset > localLimit : raw.length - offset > localLimit;
  if (clipped) return undefined;
  const currentBlock = blockElement(container, root);
  if (currentBlock === null) return undefined;
  let cursor = container,
    nodes = 0;
  while (result.length < maxPoints) {
    cursor = nodeAfter(root, cursor, before ? 'before' : 'after');
    if (cursor === null) return undefined;
    if (!cursor) break;
    if (++nodes > maxNodes || --budget.remaining < 0) return undefined;
    if (cursor.nodeType === ELEMENT_NODE) {
      const protectedBoundary = protectedNode(cursor, root);
      if (protectedBoundary === undefined) return undefined;
      if (cursor.tagName === 'BR' || protectedBoundary)
        return before ? '\n' + result.reverse().join('') : result.join('') + '\n';
      const boundaryBlock = BLOCK_TAGS.has(cursor.tagName) ? cursor : undefined;
      if (boundaryBlock && boundaryBlock !== currentBlock)
        return before ? '\n' + result.reverse().join('') : result.join('') + '\n';
      continue;
    }
    if (cursor.nodeType !== TEXT_NODE) continue;
    const protectedBoundary = protectedNode(cursor, root);
    if (protectedBoundary === undefined) return undefined;
    if (protectedBoundary) return before ? '\n' + result.reverse().join('') : result.join('') + '\n';
    const adjacentBlock = blockElement(cursor, root);
    if (adjacentBlock === null) return undefined;
    if (currentBlock !== adjacentBlock && (currentBlock || adjacentBlock))
      return before ? '\n' + result.reverse().join('') : result.join('') + '\n';
    const adjacentOffset = before ? cursor.length : 0,
      from = before ? Math.max(0, adjacentOffset - localLimit) : 0,
      to = before ? adjacentOffset : Math.min(cursor.length, localLimit);
    let value = mappedSlice(cursor, from, to, localLimit + 1, root);
    if (value === undefined) return undefined;
    const adjacentPoints = Array.from(value);
    if (before) adjacentPoints.reverse();
    for (const point of adjacentPoints) {
      result.push(point);
      if (result.length >= maxPoints) break;
    }
    if (
      result.length < maxPoints &&
      (before ? adjacentOffset > localLimit : cursor.length - adjacentOffset > localLimit)
    )
      return undefined;
  }
  if (result.length < maxPoints && nodes >= maxNodes) return undefined;
  return before ? result.reverse().join('') : result.join('');
}

export function paragraphContextAt(text, start, end, maxLength = 11000) {
  if (
    typeof text !== 'string' ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > text.length ||
    !Number.isSafeInteger(maxLength) ||
    maxLength < 0
  )
    return undefined;
  let priorBreak = -1;
  const priorLimit = Math.max(0, start - maxLength - 2);
  for (let index = start - 1; index >= priorLimit; index--)
    if (text[index] === '\n' && text[index + 1] === '\n') {
      priorBreak = index;
      break;
    }
  if (priorBreak < 0 && start > maxLength) return undefined;
  const contextStart = priorBreak < 0 ? 0 : priorBreak + 2;
  let nextBreak = -1;
  const nextLimit = Math.min(text.length - 1, end + maxLength + 1);
  for (let index = end; index <= nextLimit; index++)
    if (text[index] === '\n' && text[index + 1] === '\n') {
      nextBreak = index;
      break;
    }
  if (nextBreak < 0 && text.length - end > maxLength) return undefined;
  const contextEnd = nextBreak < 0 ? text.length : nextBreak;
  if (contextEnd - contextStart > maxLength) return undefined;
  return { start: contextStart, end: contextEnd, text: text.slice(contextStart, contextEnd) };
}

/** Describe a small, single Shift+Enter text-node edit without reading beyond the node cap. */
export function singleLineBreakChange(oldText, newText, maxLength = 11000) {
  if (
    typeof oldText !== 'string' ||
    typeof newText !== 'string' ||
    !Number.isSafeInteger(maxLength) ||
    maxLength < 0 ||
    oldText.length > maxLength ||
    newText.length > maxLength
  )
    return undefined;
  if (oldText === newText) return { start: 0, oldEnd: 0, newEnd: 0, delta: 0, unchanged: true };

  let prefix = 0;
  while (prefix < oldText.length && prefix < newText.length && oldText[prefix] === newText[prefix]) prefix++;
  let oldEnd = oldText.length,
    newEnd = newText.length;
  while (oldEnd > prefix && newEnd > prefix && oldText[oldEnd - 1] === newText[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  // Only accept a line break inserted at a whitespace boundary (or replacing one
  // ordinary space). This rejects coalesced typing, deletion, and mixed edits.
  if (oldEnd - prefix > 4 || newEnd - prefix > 4) return undefined;
  const oldChunk = oldText.slice(prefix, oldEnd),
    newChunk = newText.slice(prefix, newEnd);
  const horizontalWhitespace = (value) => /^[ \t\u00a0]*$/u.test(value);
  const insertedBeforeWhitespace = newChunk.startsWith('\n') && newChunk.slice(1) === oldChunk;
  const replacedSpace = oldChunk === ' ' && newChunk === '\n';
  if (
    !horizontalWhitespace(oldChunk) ||
    !horizontalWhitespace(newChunk.replace('\n', '')) ||
    (newChunk.match(/\n/g) || []).length !== 1 ||
    !(insertedBeforeWhitespace || replacedSpace)
  )
    return undefined;
  return { start: prefix, oldEnd, newEnd, delta: newEnd - oldEnd, unchanged: false };
}

/** Map a visual-only span across a validated line-break delta; overlaps are ambiguous. */
export function mapSpanAcrossLineBreak(change, start, end) {
  if (!change || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start)
    return undefined;
  if (change.unchanged) return { start, end };
  if (change.oldEnd <= start) return { start: start + change.delta, end: end + change.delta };
  if (change.start >= end) return { start, end };
  return undefined;
}

/** Flatten only direct text/BR children of a small paragraph and keep text-node offsets. */
export function boundedParagraphText(paragraph, maxLength = 11000, maxChildren = 8) {
  const children = paragraph?.childNodes;
  if (
    paragraph?.tagName !== 'P' ||
    !children ||
    !Number.isSafeInteger(maxLength) ||
    maxLength < 0 ||
    !Number.isSafeInteger(maxChildren) ||
    maxChildren < 1 ||
    children.length > maxChildren
  )
    return undefined;
  const chunks = [],
    segments = [];
  let length = 0;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child?.nodeType === TEXT_NODE) {
      const rawLength = child.length;
      if (!Number.isSafeInteger(rawLength) || rawLength < 0 || rawLength > maxLength - length) return undefined;
      const text = String(child.data ?? '');
      if (text.length !== rawLength) return undefined;
      if (text.length) segments.push({ node: child, start: length, end: length + text.length });
      chunks.push(text);
      length += text.length;
    } else if (child?.nodeType === ELEMENT_NODE && child.tagName === 'BR') {
      if (length >= maxLength) return undefined;
      chunks.push('\n');
      length++;
    } else return undefined;
  }
  return { text: chunks.join(''), segments };
}

/** Locate a span wholly inside one direct Text child of a bounded paragraph. */
export function mapSpanToParagraphText(segments, start, end) {
  if (
    !Array.isArray(segments) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start
  )
    return undefined;
  for (const segment of segments) {
    if (start >= segment.start && start < segment.end && end > segment.start && end <= segment.end)
      return { node: segment.node, startOffset: start - segment.start, endOffset: end - segment.start };
  }
  return undefined;
}

export function spellingVisualStillSafe({ span, expected, before = '', after = '' } = {}) {
  return (
    typeof expected === 'string' &&
    expected.length > 0 &&
    span === expected &&
    !continuesSpellingTokenLeft(before) &&
    !continuesSpellingTokenRight(after)
  );
}

export function mentionVisualStillSafe({ span, expected, before = '', after = '' } = {}) {
  const left = codePoints(before).at(-1) || '';
  const right = codePoints(after)[0] || '';
  return (
    typeof expected === 'string' &&
    expected.length > 0 &&
    span === expected &&
    !isMentionWordPoint(left) &&
    !isMentionWordPoint(right)
  );
}

export function grammarVisualStillSafe({
  span,
  expected,
  context,
  expectedContext,
  blockContext,
  expectedBlockContext,
} = {}) {
  return (
    typeof expected === 'string' &&
    expected.length > 0 &&
    span === expected &&
    typeof expectedContext === 'string' &&
    context === expectedContext &&
    (expectedBlockContext === undefined || blockContext === expectedBlockContext)
  );
}
