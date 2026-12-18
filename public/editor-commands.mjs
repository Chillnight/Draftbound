import { fonts } from './font-catalog.mjs';
import { appendBlocks, appendRuns, characterStyleAt, readBlocks, readTopLevelBlocks } from './editor-dom.mjs';
import { editorTextNode, isPageBreakMarker, PAGE_BREAK_SELECTOR } from './editor-text.mjs';
import { editorMapping } from './editor-mapping.mjs';
import { fontWeightOverride, manuscriptRunsFitProject, runStyleKey, withoutList } from './format-tools.mjs';
import { applyFormattingStamp, captureFormatting, cycleSelectionCase, indentFormattedList, setParagraphSpacing, sliceRuns, toggleParagraphRule } from './word-formatting.mjs';

const structuralCommands = new Set(['indent', 'outdent', 'insertOrderedList', 'insertUnorderedList', 'formatBlock']);
const blockConversionCommands = new Set(['insertOrderedList', 'insertUnorderedList', 'formatBlock']);
const wordCommands = new Set(['setParagraphLineHeight', 'toggleParagraphRule', 'cycleTextCase', 'copyFormatting', 'applyFormatting']);
const formatStamps = new WeakMap();
const caretStylePrefix = 'draftbound-caret-';
let caretStyleSequence = 0;

function elementFor(node) {
  return node?.nodeType === 1 ? node : node?.parentElement || null;
}

function sceneFor(node, editor) {
  const scene = elementFor(node)?.closest('section[data-scene-id]');
  return scene && editor.contains(scene) ? scene : null;
}

function safeRange(editor) {
  const selection = editor.ownerDocument.getSelection?.();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return editor.contains(range.startContainer) && editor.contains(range.endContainer) ? { selection, range } : null;
}

function plainBlocks(blocks) {
  return blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n\n');
}

/** Return an immutable paragraph-structure update for a multi-block selection. */
export function transformSelectedBlocks(blocks, indices, command, value) {
  if (!Array.isArray(blocks) || !Array.isArray(indices) || !indices.length) return null;
  const selected = new Set(indices.filter((index) => Number.isInteger(index) && index >= 0 && index < blocks.length));
  if (!selected.size) return null;

  if (command === 'formatBlock') {
    const target = String(value || '').replace(/[<>]/g, '').toLowerCase();
    if (target === 'p') {
      if ([...selected].every((index) => {
        const block = blocks[index];
        return block.heading === undefined && block.kind === undefined && block.list === undefined;
      })) return null;
      return blocks.map((block, index) => {
        if (!selected.has(index)) return block;
        const next = withoutList(block);
        delete next.heading;
        delete next.kind;
        return next;
      });
    }
    if (target === 'blockquote') {
      if ([...selected].every((index) => {
        const block = blocks[index];
        return block.kind === 'quote' && block.heading === undefined && block.list === undefined;
      })) return null;
      return blocks.map((block, index) => {
        if (!selected.has(index)) return block;
        const next = { ...withoutList(block), kind: 'quote' };
        delete next.heading;
        return next;
      });
    }
    const heading = /^h([2-6])$/.exec(target);
    if (!heading) return null;
    const level = Number(heading[1]);
    if ([...selected].every((index) => {
      const block = blocks[index];
      return block.heading === level && block.kind === undefined && block.list === undefined;
    })) return null;
    return blocks.map((block, index) => {
      if (!selected.has(index)) return block;
      const next = { ...withoutList(block), heading: level };
      delete next.kind;
      return next;
    });
  }

  const list = command === 'insertOrderedList' ? 'number' : command === 'insertUnorderedList' ? 'bullet' : undefined;
  if (!list) return null;
  const toggleOff = [...selected].every((index) => blocks[index].list === list);
  return blocks.map((block, index) => {
    if (!selected.has(index)) return block;
    const next = { ...block };
    delete next.heading;
    delete next.kind;
    if (toggleOff) return withoutList(next);
    next.list = list;
    if (list !== 'number') {
      delete next.listStart;
      delete next.listFormat;
    }
    return next;
  });
}

function hasProtectedDescendants(root) {
  return [...(root.querySelectorAll?.('.book-chapter-title, [contenteditable="false"]') || [])]
    .some((element) => !isPageBreakMarker(element));
}

function containsProtectedContent(range, editor) {
  const protectedNode = (node) => {
    const protectedElement = elementFor(node)?.closest('.book-chapter-title, [contenteditable="false"]');
    return protectedElement && !isPageBreakMarker(protectedElement);
  };
  if (protectedNode(range.startContainer) || protectedNode(range.endContainer)) return true;
  const fragment = range.cloneContents();
  return hasProtectedDescendants(fragment);
}

function withSceneEditingHost(editor, range, callback, localHost) {
  const doc = editor.ownerDocument;
  const selection = doc.getSelection?.();
  const startScene = sceneFor(range.startContainer, editor),
    endScene = sceneFor(range.endContainer, editor);
  if ((startScene || endScene) && startScene !== endScene) return false;
  const scene = localHost || startScene || endScene;
  if (!scene || scene === editor) return callback();

  const editorAttribute = editor.getAttribute('contenteditable');
  const sceneAttribute = scene.getAttribute('contenteditable');
  const before = range.cloneRange();
  let after, result;
  try {
    editor.contentEditable = 'false';
    scene.contentEditable = 'true';
    scene.focus({ preventScroll: true });
    selection?.removeAllRanges();
    selection?.addRange(before);
    result = callback();
    if (selection?.rangeCount) after = selection.getRangeAt(0).cloneRange();
  } finally {
    if (sceneAttribute === null) scene.removeAttribute('contenteditable');
    else scene.setAttribute('contenteditable', sceneAttribute);
    if (editorAttribute === null) editor.removeAttribute('contenteditable');
    else editor.setAttribute('contenteditable', editorAttribute);
    editor.focus({ preventScroll: true });
    const restored = after || before;
    if (editor.contains(restored.startContainer) && editor.contains(restored.endContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(restored);
    }
  }
  return result;
}

function setCaretInside(marker, editor) {
  const text = marker.firstChild;
  if (!text || text.nodeType !== 3) return false;
  const range = editor.ownerDocument.createRange();
  // Place the caret after the zero-width anchor. Chromium snaps a caret before
  // U+2060 to the preceding formatted run, while the position after it keeps
  // subsequent typing inside this styled span.
  range.setStart(text, text.length);
  range.collapse(true);
  const selection = editor.ownerDocument.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function currentCaretStyle(range) {
  const element = elementFor(range.startContainer)?.closest(`[data-draftbound-caret-style^="${caretStylePrefix}"]`);
  return element || null;
}

function markerAfterInsert(editor, token) {
  const selector = `[data-draftbound-caret-style="${token}"]`;
  let marker = editor.querySelector(selector);
  if (marker) return marker;
  // Chromium's insertHTML sanitizer drops custom data attributes. It leaves
  // the inserted styled span and places the caret in its word-joiner text, so
  // tag that exact local node after insertion for codecs and offset mapping.
  const selection = editor.ownerDocument.getSelection?.();
  const candidate = elementFor(selection?.anchorNode)?.closest('span');
  if (candidate && editor.contains(candidate) && candidate.textContent === '\u2060') {
    candidate.setAttribute('data-draftbound-caret-style', token);
    marker = candidate;
  }
  return marker;
}

function normalizedFamily(value) {
  const family = String(value || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  return fonts.includes(family) ? family : undefined;
}

function fontMarkerHtml(token, family, size) {
  const style = [family ? `font-family:${JSON.stringify(family)}` : '', size ? `font-size:${size}pt` : '']
    .filter(Boolean)
    .join(';');
  return `<span data-draftbound-caret-style="${token}"${style ? ` style='${style}'` : ''}>&#8288;</span>`;
}

function applyCaretFont(editor, range, selection, { fontFamily, fontSize, bold }) {
  const doc = editor.ownerDocument;
  const existing = currentCaretStyle(range);
  const family = fontFamily === undefined ? normalizedFamily(existing?.style.fontFamily) : fontFamily;
  const size =
    fontSize === undefined
      ? Number.parseFloat(existing?.style.fontSize) * (existing?.style.fontSize.endsWith('px') ? 0.75 : 1)
      : fontSize;
  const weight = bold ?? fontWeightOverride(existing?.style.fontWeight);
  const token = `${caretStylePrefix}${++caretStyleSequence}`;
  const replaceRange = doc.createRange();
  if (existing?.textContent === '\u2060') replaceRange.selectNode(existing);
  else replaceRange.setStart(range.startContainer, range.startOffset), replaceRange.collapse(true);
  if (weight !== undefined) {
    // Keep an explicit weight even when it happens to match the paragraph's
    // current CSS. Blink's insertHTML can strip identical declarations.
    const marker = doc.createElement('span');
    marker.dataset.draftboundCaretStyle = token;
    marker.style.fontWeight = weight ? 'bold' : 'normal';
    if (family) marker.style.fontFamily = JSON.stringify(family);
    if (Number.isFinite(size) && size > 0) marker.style.fontSize = `${size}pt`;
    marker.textContent = '\u2060';
    replaceRange.deleteContents();
    replaceRange.insertNode(marker);
    return setCaretInside(marker,editor);
  }
  selection.removeAllRanges();
  selection.addRange(replaceRange);
  const suppressInput = (event) => event.stopImmediatePropagation();
  editor.addEventListener('input', suppressInput, true);
  let inserted;
  try {
    inserted = doc.execCommand('insertHTML', false, fontMarkerHtml(token, family, size));
  } finally {
    editor.removeEventListener('input', suppressInput, true);
  }
  const marker = markerAfterInsert(editor, token);
  if (marker) setCaretInside(marker, editor);
  return inserted || !!marker;
}

function selectedTextNodes(range, limit) {
  const firstTextIn = (node) => {
    if (node?.nodeType === 3) return node;
    for (let child = node?.firstChild; child; child = child.nextSibling) {
      const text = firstTextIn(child);
      if (text) return text;
    }
    return null;
  };
  const nextTextAfter = (node) => {
    let current = node;
    while (current && current !== limit) {
      if (current.nextSibling) {
        current = current.nextSibling;
        const text = firstTextIn(current);
        if (text) return text;
        continue;
      }
      current = current.parentNode;
    }
    return null;
  };
  const firstAtStart = () => {
    const start = range.startContainer;
    if (start.nodeType === 3) return range.startOffset < start.length ? start : nextTextAfter(start);
    const child = start.childNodes[range.startOffset];
    return child ? firstTextIn(child) || nextTextAfter(child) : nextTextAfter(start);
  };
  const nodes = [];
  for (let node = firstAtStart(); node; node = nextTextAfter(node)) {
    try {
      if (range.comparePoint(node, 0) === 1) break;
    } catch {}
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    const geometry = editorTextNode(node);
    if (!geometry.pageBreak && geometry.toText(end) > geometry.toText(start)) {
      try {
        if (range.intersectsNode(node)) nodes.push(node);
      } catch {}
    }
    try {
      if (range.comparePoint(node, node.length) === 1) break;
    } catch {}
  }
  return nodes;
}

function topLevelChild(container, node) {
  let current = node;
  while (current?.parentNode && current.parentNode !== container) current = current.parentNode;
  return current?.parentNode === container ? current : null;
}

function textNodeMap(originalRoot, clonedRoot, doc) {
  const textNodes = (root) => {
    if (root.nodeType === 3) return [root];
    const walker = doc.createTreeWalker(root, doc.defaultView.NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);
    return nodes;
  };
  const originalNodes = textNodes(originalRoot);
  const clonedNodes = textNodes(clonedRoot);
  if (originalNodes.length !== clonedNodes.length) return null;
  return new Map(originalNodes.map((node, index) => [node, clonedNodes[index]]));
}

const semanticBlockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'OL', 'UL']);

function semanticTokens(root) {
  const tokens = [];
  const visit = (node) => {
    if (node.nodeType === 3) {
      const text = editorTextNode(node).text;
      if (text) tokens.push({ node, text, length: text.length });
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === 'BR') {
      tokens.push({ break: true, length: 1 });
      return;
    }
    const children = [...node.childNodes];
    let previousWasBlock = false;
    for (const child of children) {
      const isBlock = child.nodeType === 1 && semanticBlockTags.has(child.tagName);
      if (previousWasBlock && isBlock) tokens.push({ break: true, length: 2 });
      visit(child);
      previousWasBlock = isBlock;
    }
  };
  visit(root);
  return tokens;
}

function semanticOffset(root, textNode, localOffset) {
  let offset = 0;
  for (const token of semanticTokens(root)) {
    if (token.node === textNode) return offset + editorTextNode(textNode).toText(localOffset);
    offset += token.length;
  }
  return null;
}

function semanticPoint(root, offset, bias) {
  let cursor = 0,
    lastText = null;
  for (const token of semanticTokens(root)) {
    if (token.node) {
      const end = cursor + token.length;
      lastText = token.node;
      if (offset < end || (offset === end && bias === 'end')) {
        const local = Math.max(0, Math.min(token.length, offset - cursor));
        return { node: token.node, offset: editorTextNode(token.node).toDom(local, bias) };
      }
      cursor = end;
    } else {
      cursor += token.length;
    }
  }
  return lastText ? { node: lastText, offset: lastText.length } : null;
}

function removeRuntimeCaretMarkers(root) {
  for (const marker of root.querySelectorAll?.(`[data-draftbound-caret-style^="${caretStylePrefix}"]`) || []) {
    if (isPageBreakMarker(marker.previousSibling)) continue;
    const walker = marker.ownerDocument.createTreeWalker(marker, marker.ownerDocument.defaultView.NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let text;
    while ((text = walker.nextNode())) textNodes.push(text);
    for (const node of textNodes) node.data = node.data.replaceAll('\u2060', '');
    marker.removeAttribute('data-draftbound-caret-style');
    if (!marker.textContent && !marker.querySelector('*')) marker.remove();
  }
}

function selectedFontFragment(editor, range, { fontFamily, fontSize, bold }, textNodes) {
  const doc = editor.ownerDocument;
  const container = sceneFor(range.startContainer, editor) || editor;
  if (!textNodes.length) return null;
  if (hasProtectedDescendants(container)) return null;
  const startNode = range.startContainer.nodeType === 3 ? range.startContainer : textNodes[0];
  const endNode = range.endContainer.nodeType === 3 ? range.endContainer : textNodes.at(-1);
  const flowChildren = [...container.childNodes];
  const first = flowChildren.indexOf(topLevelChild(container, startNode));
  const last = flowChildren.indexOf(topLevelChild(container, endNode));
  if (first < 0 || last < first) return null;
  const originals = flowChildren.slice(first, last + 1);
  const flowChildIndices = new Map(originals.map((node, index) => [node, index]));
  if (textNodes.some((node) => !flowChildIndices.has(topLevelChild(container, node)))) return null;
  // Stage inline changes without Chromium's insertHTML boundary repair.
  const clones = originals.map((node) => node.cloneNode(true));
  const cloneTextMaps = originals.map((node, index) => textNodeMap(node, clones[index], doc));
  let wrappedSelectedText = false;
  const selectionStartRoot = flowChildIndices.get(topLevelChild(container, startNode));
  const selectionEndRoot = flowChildIndices.get(topLevelChild(container, endNode));
  const selectionStartOffset = semanticOffset(
    originals[selectionStartRoot],
    startNode,
    startNode === range.startContainer ? range.startOffset : 0
  );
  const selectionEndOffset = semanticOffset(
    originals[selectionEndRoot],
    endNode,
    endNode === range.endContainer ? range.endOffset : endNode.length
  );
  if (selectionStartOffset === null || selectionEndOffset === null) return null;

  for (const node of textNodes) {
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (end <= start) continue;
    const rootIndex = flowChildIndices.get(topLevelChild(container, node));
    const clone = cloneTextMaps[rootIndex]?.get(node);
    if (!clone) continue;
    const inRuntimeMarker = !!node.parentElement?.closest(`[data-draftbound-caret-style^="${caretStylePrefix}"]`);
    const before = node.data.slice(0, start);
    const selected = node.data.slice(start, end).replace(inRuntimeMarker ? /\u2060/g : /$^/, '');
    const after = node.data.slice(end);
    if (!selected) continue;

    const wrapper = doc.createElement('span');
    if (fontFamily) wrapper.style.fontFamily = JSON.stringify(fontFamily);
    if (fontSize !== undefined) wrapper.style.fontSize = `${fontSize}pt`;
    if (bold !== undefined) wrapper.style.fontWeight = bold ? 'bold' : 'normal';
    wrapper.append(doc.createTextNode(selected));
    const replacement = doc.createDocumentFragment();
    if (before) replacement.append(doc.createTextNode(before));
    replacement.append(wrapper);
    if (after) replacement.append(doc.createTextNode(after));
    clone.replaceWith(replacement);
    wrappedSelectedText = true;
  }

  if (!wrappedSelectedText) return null;
  for (const clone of clones) removeRuntimeCaretMarkers(clone);
  return {
    originals,
    clones,
    selectionStart: { rootIndex: selectionStartRoot, offset: selectionStartOffset },
    selectionEnd: { rootIndex: selectionEndRoot, offset: selectionEndOffset },
  };
}

function toggleDirectWeight(editor, range, scope) {
  const doc = editor.ownerDocument, selection = doc.getSelection();
  const isBold = node => fontWeightOverride(doc.defaultView.getComputedStyle(elementFor(node)).fontWeight) === true;
  if (range.collapsed) {
    return applyCaretFont(editor, range, selection, { bold: !isBold(range.startContainer) });
  }
  const nodes = selectedTextNodes(range, scope);
  if (!nodes.length) return false;
  return replaceSelectedFontFormatting(editor, range, { bold: !nodes.every(isBold) }, nodes);
}

function replaceSelectedFontFormatting(editor, range, options, textNodes) {
  const doc = editor.ownerDocument, selection = doc.getSelection();
  if (!selection) return false;
  const fragment = selectedFontFragment(editor, range, options, textNodes);
  if (!fragment) return false;
  const beforeBlocks = fragment.originals.flatMap(readTopLevelBlocks);
  const afterBlocks = fragment.clones.flatMap(readTopLevelBlocks);
  if (beforeBlocks.length !== afterBlocks.length || plainBlocks(beforeBlocks) !== plainBlocks(afterBlocks) ||
      afterBlocks.some((block, index) => !manuscriptRunsFitProject(block.runs) ||
        paragraphAttributes.some(key => block[key] !== beforeBlocks[index][key]))) return false;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const backwards = anchorNode === range.endContainer && anchorOffset === range.endOffset;
  fragment.originals.forEach((node, index) => node.replaceWith(fragment.clones[index]));
  if (!setRestoredFontSelection(editor, fragment.clones, fragment, backwards)) {
    fragment.clones.forEach((node, index) => node.replaceWith(fragment.originals[index]));
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return false;
  }
  const type = options.bold !== undefined ? 'formatBold' : options.fontSize !== undefined ? 'formatFontSize' : 'formatFontName';
  editor.dispatchEvent(inputEvent(doc.defaultView, type));
  return true;
}

function setRestoredFontSelection(editor, inserted, fragment, backwards) {
  const selection = editor.ownerDocument.getSelection?.();
  if (!selection) return false;
  const start = semanticPoint(inserted[fragment.selectionStart.rootIndex], fragment.selectionStart.offset, 'start');
  const end = semanticPoint(inserted[fragment.selectionEnd.rootIndex], fragment.selectionEnd.offset, 'end');
  if (!start || !end) return false;
  selection.removeAllRanges();
  if (backwards && selection.setBaseAndExtent) {
    selection.setBaseAndExtent(end.node, end.offset, start.node, start.offset);
  } else {
    const restored = editor.ownerDocument.createRange();
    restored.setStart(start.node, start.offset);
    restored.setEnd(end.node, end.offset);
    selection.addRange(restored);
  }
  return true;
}

function inputEvent(win, inputType) {
  try {
    // Chromium validates InputEvent.inputType against its recognized native
    // values and silently clears custom font formatting values. Start with a
    // valid formatting type, then expose the precise app-facing type.
    const event = new win.InputEvent('input', { bubbles: true, inputType: 'formatBold' });
    Object.defineProperty(event, 'inputType', { configurable: true, value: inputType });
    return event;
  } catch {
    const event = new win.Event('input', { bubbles: true });
    try {
      Object.defineProperty(event, 'inputType', { configurable: true, value: inputType });
    } catch {}
    return event;
  }
}

function selectedBlockIndexes(blocks, start, end) {
  const indices = [];
  let offset = 0;
  for (let index = 0; index < blocks.length; index++) {
    const length = blocks[index].runs.reduce((total, run) => total + run.text.length, 0);
    if (length ? start < offset + length && end > offset : start <= offset && end >= offset) indices.push(index);
    offset += length + 2;
  }
  return indices;
}

function listBlockFor(node) {
  for (let element = elementFor(node); element; element = element.parentElement) {
    if (element.tagName === 'P' || element.tagName === 'DIV' || element.tagName === 'LI') return element;
  }
  return null;
}

function hasNestedBlockContent(element) {
  return [...(element.children || [])].some((child) => semanticBlockTags.has(child.tagName));
}

function blocksBetween(startBlock, endBlock) {
  const blocks = [startBlock];
  for (let block = startBlock; block !== endBlock;) {
    block = block.nextElementSibling;
    if (!block) return null;
    blocks.push(block);
  }
  return blocks;
}

/** Identify list selections that Chromium can edit without rebuilding the scene. */
export function canUseNativeListCommand(container, range, command) {
  if (command !== 'insertOrderedList' && command !== 'insertUnorderedList') return false;
  const startBlock = listBlockFor(range.startContainer), endBlock = listBlockFor(range.endContainer);
  if (!startBlock || !endBlock || startBlock === endBlock) return false;
  const parent = startBlock.parentElement;
  if (!parent || parent !== endBlock.parentElement) return false;
  const selectedBlocks = blocksBetween(startBlock, endBlock);
  if (!selectedBlocks || parent !== container || !['P', 'DIV'].includes(startBlock.tagName)) return false;
  // Blink discards paragraph attributes and can split soft breaks during list
  // creation. Canonical block formatting handles those shapes and empty rows.
  return selectedBlocks.every((block) => block.tagName === startBlock.tagName &&
    !block.attributes.length && !hasNestedBlockContent(block) && !block.querySelector('br') &&
    block.textContent.trim() && !/[\r\n]/.test(block.textContent));
}

function insertBlockHtml(container, html) {
  const doc = container.ownerDocument;
  const firstBlockPath = [];
  // Give Blink an inline insertion boundary for the first paragraph, including
  // any enclosing list and first item. An inline box also retains the caret
  // position of an empty paragraph containing only a break. Restore the
  // original nodes' styles so native Undo can bring the original blocks back.
  for (let element = container.firstElementChild; semanticBlockTags.has(element?.tagName);) {
    firstBlockPath.push([element, element.getAttribute('style')]);
    element.style.setProperty('display', 'inline', 'important');
    element = element.firstChild?.nodeType === 1 ? element.firstChild : null;
  }
  try {
    const range = doc.createRange();
    range.selectNodeContents(container);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return doc.execCommand('insertHTML', false, html);
  } finally {
    for (const [element, style] of firstBlockPath) {
      if (style === null) element.removeAttribute('style');
      else element.setAttribute('style', style);
    }
  }
}

function replaceSelectedBlockStructure(editor, container, range, command, value) {
  // A noncollapsed block selection supersedes the old typing caret. The
  // codec retains its typed, styled characters and omits its transient marker.
  if (hasProtectedDescendants(container)) return null;

  const blocks = readBlocks(container);
  if (blocks.length < 2) return null;
  const text = plainBlocks(blocks), mapping = editorMapping(container, { text });
  const start = mapping.position(range.startContainer, range.startOffset), end = mapping.position(range.endContainer, range.endOffset);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return null;
  const indices = selectedBlockIndexes(blocks, start, end);
  if (indices.length < 2) return null;
  const nextBlocks = transformSelectedBlocks(blocks, indices, command, value);
  if (!nextBlocks) return false;

  const doc = editor.ownerDocument, selection = doc.getSelection?.();
  if (!selection) return null;
  const backwards = selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
  const holder = doc.createElement('div');
  appendBlocks(holder, nextBlocks);
  const previous = range.cloneRange();
  const suppressNativeInput = (event) => event.stopImmediatePropagation();
  editor.addEventListener('input', suppressNativeInput, true);
  let inserted = false;
  try {
    inserted = insertBlockHtml(container, holder.innerHTML);
  } catch {
    inserted = false;
  } finally {
    editor.removeEventListener('input', suppressNativeInput, true);
  }
  if (!inserted) {
    if (editor.contains(previous.startContainer) && editor.contains(previous.endContainer)) {
      selection.removeAllRanges();
      selection.addRange(previous);
    }
    return false;
  }

  const restored = editorMapping(container, { text: plainBlocks(nextBlocks) }).range(start, end);
  selection.removeAllRanges();
  if (restored && backwards && selection.setBaseAndExtent) {
    selection.setBaseAndExtent(restored.endContainer, restored.endOffset, restored.startContainer, restored.startOffset);
  } else if (restored) selection.addRange(restored);
  else {
    const endRange = doc.createRange();
    endRange.selectNodeContents(container);
    endRange.collapse(false);
    selection.addRange(endRange);
  }
  return true;
}

function plainBoundary(node) {
  return node?.matches?.('p,div') && !node.attributes.length &&
    node.childNodes.length === 1 && node.firstChild.nodeType === 3 && node.firstChild.length > 0;
}

function removeListBetweenParagraphs(editor, container, range, command) {
  const wantedTag = command === 'insertOrderedList' ? 'OL' : command === 'insertUnorderedList' ? 'UL' : '';
  if (!wantedTag || range.startContainer.nodeType !== 3 || range.endContainer.nodeType !== 3) return null;
  const firstItem = listBlockFor(range.startContainer), lastItem = listBlockFor(range.endContainer);
  const list = firstItem?.parentElement;
  if (list?.tagName !== wantedTag || firstItem.tagName !== 'LI' || lastItem?.tagName !== 'LI' ||
    firstItem !== list.firstElementChild || lastItem !== list.lastElementChild ||
    firstItem === lastItem || [...list.children].some((item) => item.tagName !== 'LI' || hasNestedBlockContent(item))) return null;
  const group = list.parentElement === container ? list : list.parentElement;
  if (group.parentElement !== container || (group !== list &&
    (!group.matches('p,div') || group.attributes.length || group.childNodes.length !== 1))) return null;
  const before = group.previousSibling, after = group.nextSibling;
  if (!plainBoundary(before) || !plainBoundary(after)) return null;

  const doc = editor.ownerDocument, selection = doc.getSelection();
  const holder = doc.createElement('div');
  holder.append(list.cloneNode(true));
  const blocks = readBlocks(holder);
  if (blocks.length !== list.children.length) return null;
  const firstText = plainBlocks([blocks[0]]), lastText = plainBlocks([blocks.at(-1)]);
  const start = editorMapping(firstItem, { text: firstText }).position(range.startContainer, range.startOffset);
  const end = editorMapping(lastItem, { text: lastText }).position(range.endContainer, range.endOffset);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const backwards = anchorNode === range.endContainer && anchorOffset === range.endOffset;
  const restoreOriginal = () => {
    if (!editor.contains(anchorNode) || !editor.contains(focusNode)) return false;
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return true;
  };
  const expected = [{ runs: [{ text: before.textContent }] },
    ...blocks.map(withoutList), { runs: [{ text: after.textContent }] }];
  appendBlocks(holder, expected);

  // Include one ordinary paragraph on each side. Starting or ending at the
  // list wrapper lets Blink merge list items into one paragraph on removal.
  const previous = before.previousElementSibling, next = after.nextElementSibling;
  const insertion = doc.createRange();
  insertion.setStart(before.firstChild, 0);
  insertion.setEnd(after.firstChild, after.firstChild.length);
  selection.removeAllRanges();
  selection.addRange(insertion);
  const suppressNativeInput = (event) => event.stopImmediatePropagation();
  editor.addEventListener('input', suppressNativeInput, true);
  try {
    // Keep authored alignment distinguishable from the editor's visual default
    // while Blink records the edit, including its redo operation.
    const paragraphMode = editor.dataset.paragraphMode;
    const neutralAlignment = paragraphMode === 'book' && expected.some((block) => block.align === 'justify');
    if (neutralAlignment) delete editor.dataset.paragraphMode;
    let inserted;
    try { inserted = doc.execCommand('insertHTML', false, holder.innerHTML); }
    finally {
      if (neutralAlignment) editor.dataset.paragraphMode = paragraphMode;
    }
    if (!inserted) {
      return restoreOriginal() ? null : false;
    }
    const replaced = [];
    for (let node = previous ? previous.nextElementSibling : container.firstElementChild;
      node && node !== next && replaced.length <= expected.length; node = node.nextElementSibling) replaced.push(node);
    holder.replaceChildren(...replaced.map((node) => node.cloneNode(true)));
    const startRange = replaced[1] && editorMapping(replaced[1], { text: firstText }).range(start, start);
    const endRange = replaced.at(-2) && editorMapping(replaced.at(-2), { text: lastText }).range(end, end);
    if (!startRange || !endRange || replaced.length !== expected.length ||
      JSON.stringify(readBlocks(holder)) !== JSON.stringify(expected)) {
      return doc.execCommand('undo') && restoreOriginal() ? null : false;
    }
    selection.setBaseAndExtent(...(backwards
      ? [endRange.endContainer, endRange.endOffset, startRange.startContainer, startRange.startOffset]
      : [startRange.startContainer, startRange.startOffset, endRange.endContainer, endRange.endOffset]));
    return true;
  } finally {
    editor.removeEventListener('input', suppressNativeInput, true);
  }
}

function executeMultiBlockStructure(editor, range, command, value) {
  if (range.collapsed || command === 'indent' || command === 'outdent') return null;
  const startScene = sceneFor(range.startContainer, editor), endScene = sceneFor(range.endContainer, editor);
  if ((startScene || endScene) && startScene !== endScene) return null;
  const container = startScene || editor;
  if (canUseNativeListCommand(container, range, command)) {
    const suppressNativeInput = (event) => event.stopImmediatePropagation();
    editor.addEventListener('input', suppressNativeInput, true);
    let changed = false;
    try {
      changed = withSceneEditingHost(editor, range, () => editor.ownerDocument.execCommand(command, false, value));
    } finally {
      editor.removeEventListener('input', suppressNativeInput, true);
    }
    if (changed) editor.dispatchEvent(inputEvent(editor.ownerDocument.defaultView, 'formatList'));
    if (changed) return true;
  }
  const localRemoval = removeListBetweenParagraphs(editor, container, range, command);
  const result = localRemoval ?? replaceSelectedBlockStructure(editor, container, safeRange(editor)?.range ?? range, command, value);
  if (result === true) {
    const inputType = command === 'formatBlock' ? 'formatBlock' : 'formatList';
    editor.dispatchEvent(inputEvent(editor.ownerDocument.defaultView, inputType));
  }
  return result;
}

function executeFontCommands(editor, range, { fontFamily, fontSize }) {
  const selection = editor.ownerDocument.getSelection();
  const selectedRange = range.cloneRange();
  if (selectedRange.collapsed) return applyCaretFont(editor, selectedRange, selection, { fontFamily, fontSize });
  const scope = sceneFor(selectedRange.startContainer, editor) || editor;
  return replaceSelectedFontFormatting(editor, selectedRange, { fontFamily, fontSize }, selectedTextNodes(selectedRange, scope));
}

function blockPosition(blocks, offset) {
  if (!Number.isInteger(offset)) return null;
  for (const [index, block] of blocks.entries()) {
    const size = block.runs.reduce((count, run) => count + run.text.length, 0);
    if (offset <= size) return { index, offset: Math.max(0, offset) };
    offset -= size + 2;
  }
  return null;
}

function pageBreakAcrossParagraphs(scope, range, style, token) {
  const blocks = readBlocks(scope);
  const mapping = editorMapping(scope, { text: plainBlocks(blocks) });
  const start = blockPosition(blocks, mapping.position(range.startContainer, range.startOffset));
  const end = blockPosition(blocks, mapping.position(range.endContainer, range.endOffset));
  if (!start || !end || start.index >= end.index) return null;
  const head = blocks[start.index], tail = blocks[end.index];
  const prefix = sliceRuns(head.runs, 0, start.offset);
  const before = blocks.slice(0, start.index);
  const priorBreaks = [...before.flatMap(block => block.runs), ...prefix]
    .reduce((count, run) => count + run.text.split('\f').length - 1, 0);
  const merged = { ...head, runs: [...prefix, { ...style, text: '\f' }, ...sliceRuns(tail.runs, end.offset)] };
  const holder = scope.ownerDocument.createElement('div');
  appendBlocks(holder, [...before, merged, ...blocks.slice(end.index + 1)]);
  holder.querySelectorAll(PAGE_BREAK_SELECTOR)[priorBreaks].nextElementSibling.setAttribute('data-draftbound-caret-style', token);
  return holder.innerHTML;
}

function insertPageBreak(editor, range) {
  const doc = editor.ownerDocument;
  const paragraphFor = (node) => elementFor(node)?.closest('p,li,blockquote,h2,h3,h4,h5,h6,div');
  const startParagraph = paragraphFor(range.startContainer);
  const endParagraph = paragraphFor(range.endContainer);
  const scope = sceneFor(range.startContainer, editor) || editor;
  if (!scope.contains(range.startContainer) || !scope.contains(range.endContainer)) return false;
  const host = startParagraph === endParagraph && scope.contains(startParagraph) ? startParagraph : scope;
  const startNode = range.startContainer.nodeType === 1
    ? range.startContainer.childNodes[range.startOffset] || range.startContainer.lastChild || range.startContainer
    : range.startContainer;
  const style = characterStyleAt(startNode, scope);
  const token = `${caretStylePrefix}break-${++caretStyleSequence}`;
  const multi = startParagraph !== endParagraph;
  let html;
  if (multi) html = pageBreakAcrossParagraphs(scope, range, style, token);
  else {
    const holder = doc.createElement('div');
    appendRuns(holder, [{ ...style, text: '\f' }]);
    holder.querySelector('[data-draftbound-caret-style]').setAttribute('data-draftbound-caret-style', token);
    html = holder.innerHTML;
  }
  if (!html) return false;
  const suppressInput = (event) => event.stopImmediatePropagation();
  editor.addEventListener('input', suppressInput, true);
  let inserted;
  try {
    inserted = withSceneEditingHost(editor, range, () => {
      const changed = multi ? insertBlockHtml(scope, html) : doc.execCommand('insertHTML', false, html);
      if (!changed) return false;
      const landing = markerAfterInsert(host, token);
      if (landing && setCaretInside(landing, editor)) return true;
      doc.execCommand('undo');
      return false;
    }, host);
  } finally {
    editor.removeEventListener('input', suppressInput, true);
  }
  if (inserted) editor.dispatchEvent(inputEvent(doc.defaultView, 'insertPageBreak'));
  return inserted;
}

/** Backspace just after a break should remove the break with its empty caret anchor in one native edit. */
export function deletePageBreakAtCaret(editor, event) {
  if (!event.cancelable || event.isComposing || event.inputType !== 'deleteContentBackward') return false;
  const context = safeRange(editor);
  if (!context?.range.collapsed) return false;
  const { selection, range } = context;
  const landing = elementFor(range.startContainer)?.closest('[data-draftbound-caret-style^="draftbound-caret-"]');
  const marker = landing?.previousSibling;
  if (!isPageBreakMarker(marker)) return false;
  const prefix = editor.ownerDocument.createRange();
  prefix.selectNodeContents(landing);
  prefix.setEnd(range.startContainer, range.startOffset);
  if (prefix.toString().replaceAll('\u2060', '')) return false;
  const replacement = range.cloneRange();
  replacement.setStartBefore(marker);
  // Include the placeholder even if the caret is immediately before its first
  // character. Preserve any ordinary characters subsequently typed inside it.
  if (landing.firstChild?.nodeType === 3 && landing.firstChild.data.startsWith('\u2060') && !prefix.toString())
    replacement.setEnd(landing.firstChild, 1);
  selection.removeAllRanges();
  selection.addRange(replacement);
  event.preventDefault();
  if (!editor.ownerDocument.execCommand('delete', false)) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
  return true;
}

const paragraphSelector = 'p,h2,h3,h4,h5,h6,blockquote,li';
const paragraphAttributes = ['heading', 'kind', 'list', 'listLevel', 'listStart', 'listFormat', 'indent', 'align', 'lineHeight', 'ruleBelow'];

function sameFormattedBlocks(left, right) {
  return left.length === right.length && left.every((block, index) => {
    const other = right[index];
    return block === other || (paragraphAttributes.every(key => block[key] === other[key]) &&
      block.runs.length === other.runs.length && block.runs.every((run, at) =>
        run.text === other.runs[at].text && runStyleKey(run) === runStyleKey(other.runs[at])));
  });
}

function renderTypingStyle(paragraph, block, offset, style, token) {
  const doc = paragraph.ownerDocument;
  const nestedLists = [...paragraph.children].filter(element => ['OL', 'UL'].includes(element.tagName));
  paragraph.replaceChildren();
  appendRuns(paragraph, sliceRuns(block.runs, 0, offset));
  const formatted = doc.createElement('span');
  appendRuns(formatted, [{ ...style, text: '\u2060' }]);
  const text = doc.createTreeWalker(formatted, doc.defaultView.NodeFilter.SHOW_TEXT).nextNode();
  const landing = doc.createElement('span');
  landing.setAttribute('data-draftbound-caret-style', token);
  landing.style.whiteSpace = 'pre-wrap';
  text.replaceWith(landing);
  landing.append(text);
  paragraph.append(...formatted.childNodes);
  appendRuns(paragraph, sliceRuns(block.runs, offset));
  paragraph.append(...nestedLists);
}

function restoreWordRange(scope, blocks, range, backwards) {
  const paragraphs = scope.querySelectorAll(paragraphSelector);
  const point = ({index,offset}) => {
    const paragraph = paragraphs[index];
    if (!paragraph) return null;
    const text = plainBlocks([blocks[index]]);
    if (!text) return { node:paragraph, offset:0 };
    const caret = editorMapping(paragraph, {text}).range(offset, offset);
    return caret ? { node:caret.startContainer, offset:caret.startOffset } : null;
  };
  const start = point(range.start), end = point(range.end);
  if (!start || !end) return false;
  const [anchor,focus] = backwards ? [end,start] : [start,end];
  scope.ownerDocument.getSelection().setBaseAndExtent(anchor.node,anchor.offset,focus.node,focus.offset);
  return true;
}

function activeTypingStyle(node, scope) {
  const style = characterStyleAt(node, scope);
  const doc = scope.ownerDocument;
  const visual = doc.defaultView.getComputedStyle(elementFor(node));
  // A collapsed native toggle can affect the next typed character before there
  // is any DOM span. Do not bake a heading's weight or a quote's italic into
  // the stamp when the browser merely reports the paragraph's visual default.
  for (const [key, command, displayed] of [
    ['italic','italic',visual.fontStyle === 'italic' || visual.fontStyle === 'oblique'],
    ['underline','underline',!!style.underline || visual.textDecorationLine.includes('underline')],
    ['strike','strikeThrough',!!style.strike || visual.textDecorationLine.includes('line-through')],
  ]) {
    const active = doc.queryCommandState(command);
    if (active !== displayed) style[key] = active;
  }
  const superActive = doc.queryCommandState('superscript'), subActive = doc.queryCommandState('subscript');
  if (superActive || subActive || style.script) style.script = superActive ? 'super' : subActive ? 'sub' : undefined;
  return style;
}

function runWordCommand(editor, scope, range, command, value, context) {
  if (hasProtectedDescendants(scope) || (scope === editor && scope.querySelector('section[data-scene-id]'))) return false;
  const doc = editor.ownerDocument, selection = doc.getSelection(), blocks = readBlocks(scope);
  const mapping = editorMapping(scope, {text:plainBlocks(blocks)});
  const start = blockPosition(blocks, mapping.position(range.startContainer, range.startOffset));
  const end = blockPosition(blocks, mapping.position(range.endContainer, range.endOffset));
  if (!start || !end) return false;
  const originalRange = { start, end };
  const backwards = !range.collapsed && selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
  const sourceNode = range.startContainer.nodeType === 1
    ? range.startContainer.childNodes[range.startOffset] || range.startContainer.lastChild || range.startContainer : range.startContainer;
  const currentStyle = range.collapsed && (command === 'copyFormatting' || command === 'applyFormatting')
    ? activeTypingStyle(sourceNode, scope) : undefined;
  const clipboard = context?.formatClipboard;
  if (command === 'copyFormatting') {
    if (!clipboard || typeof clipboard !== 'object') return false;
    const stamp = captureFormatting(blocks, originalRange, currentStyle);
    formatStamps.set(clipboard, stamp);
    return structuredClone(stamp);
  }
  let nextBlocks, restored = originalRange, typingStyle;
  if (command === 'setParagraphLineHeight') nextBlocks = setParagraphSpacing(blocks, originalRange, value);
  else if (command === 'toggleParagraphRule') nextBlocks = toggleParagraphRule(blocks, originalRange);
  else if (structuralCommands.has(command)) {
    const last = end.index > start.index && end.offset === 0 ? end.index - 1 : end.index;
    const targetIndices = Array.from({length:last - start.index + 1}, (_, relative) => start.index + relative);
    if (!targetIndices.some(index => blocks[index].lineHeight !== undefined || blocks[index].ruleBelow)) return null;
    if (blockConversionCommands.has(command)) nextBlocks = transformSelectedBlocks(blocks, targetIndices, command, value);
    else {
      if (!targetIndices.some(index => blocks[index].list)) return null;
      nextBlocks = indentFormattedList(blocks, originalRange, command);
    }
  }
  else if (command === 'cycleTextCase') {
    const changed = cycleSelectionCase(blocks, originalRange, context?.locale);
    if (!changed) return false;
    nextBlocks = changed.blocks;
    restored = changed.range;
  } else {
    const stamp = clipboard && formatStamps.get(clipboard);
    if (!stamp) return false;
    nextBlocks = applyFormattingStamp(blocks, originalRange, stamp);
    if (range.collapsed && runStyleKey(currentStyle) !== runStyleKey(stamp.character)) typingStyle = stamp.character;
  }
  if (!nextBlocks) return false;
  const contentChanged = !sameFormattedBlocks(blocks, nextBlocks);
  if (!contentChanged && !typingStyle) return false;
  const holder = doc.createElement('div');
  appendBlocks(holder, nextBlocks);
  const token = `${caretStylePrefix}stamp-${++caretStyleSequence}`;
  if (typingStyle) {
    const paragraph = holder.querySelectorAll(paragraphSelector)[start.index];
    if (!paragraph) return false;
    renderTypingStyle(paragraph, nextBlocks[start.index], start.offset, typingStyle, token);
  }
  const suppressInput = event => event.stopImmediatePropagation();
  editor.addEventListener('input', suppressInput, true);
  let inserted = false;
  try {
    // Blink discards inline properties identical to its stylesheet defaults.
    // A neutral paragraph style makes authored values distinguishable during
    // the native insertion, e.g. an explicit 6 mm indent on a quotation.
    editor.setAttribute('data-draftbound-format-transaction', '');
    try { inserted = insertBlockHtml(scope, holder.innerHTML); }
    finally { editor.removeAttribute('data-draftbound-format-transaction'); }
    if (!inserted) {
      restoreWordRange(scope, blocks, originalRange, backwards);
      return false;
    }
    const landing = typingStyle && scope.querySelector(`[data-draftbound-caret-style="${token}"]`);
    if (!sameFormattedBlocks(readBlocks(scope), nextBlocks) ||
        !(typingStyle ? landing && setCaretInside(landing, editor) : restoreWordRange(scope, nextBlocks, restored, backwards))) {
      doc.execCommand('undo');
      restoreWordRange(scope, blocks, originalRange, backwards);
      return false;
    }
  } finally {
    editor.removeEventListener('input', suppressInput, true);
  }
  if (contentChanged) editor.dispatchEvent(inputEvent(doc.defaultView, command === 'cycleTextCase' ? 'insertReplacementText' : 'formatParagraph'));
  return inserted;
}

// Structural commands are scoped to one scene editing host so Chromium cannot
// split stable scene containers while changing paragraph or list structure.
export function executeEditorCommand(editor, command, value, contextOptions) {
  const doc = editor.ownerDocument;
  const context = safeRange(editor);
  const range = context?.range;
  if (!range) return command === 'insertPageBreak' || wordCommands.has(command) ? false : doc.execCommand(command, false, value);
  if (containsProtectedContent(range, editor)) return false;
  const startScene = sceneFor(range.startContainer, editor),
    endScene = sceneFor(range.endContainer, editor);
  if ((startScene || endScene) && startScene !== endScene) return false;
  if (wordCommands.has(command)) return runWordCommand(editor, startScene || editor, range, command, value, contextOptions);
  if (command === 'insertPageBreak') return insertPageBreak(editor, range);
  // Chromium creates fresh paragraphs during list and heading conversion and
  // can drop the author's line spacing, even on a single selected paragraph.
  const scope = startScene || editor;
  if (command === 'bold') return toggleDirectWeight(editor,range,scope);
  if (structuralCommands.has(command) && scope.querySelector('[style*="line-height"], [data-draftbound-rule-below="true"]')) {
    const result = runWordCommand(editor, scope, range, command, value, contextOptions);
    if (result !== null) return result;
  }
  if (structuralCommands.has(command)) {
    const multiBlockResult = executeMultiBlockStructure(editor, range, command, value);
    if (multiBlockResult !== null) return multiBlockResult;
  }
  return structuralCommands.has(command)
    ? withSceneEditingHost(editor, range, () => doc.execCommand(command, false, value))
    : doc.execCommand(command, false, value);
}

/** Apply a whitelisted font override to the selection or only to future typing at a caret. */
export function applyCharacterFont(editor, options = {}) {
  if (!editor || !options || typeof options !== 'object') return false;
  const hasFamily = Object.hasOwn(options, 'fontFamily');
  const hasSize = Object.hasOwn(options, 'fontSize');
  if (!hasFamily && !hasSize) return false;
  if (hasFamily && !fonts.includes(options.fontFamily)) return false;
  if (
    hasSize &&
    (typeof options.fontSize !== 'number' ||
      !Number.isFinite(options.fontSize) ||
      options.fontSize < 6 ||
      options.fontSize > 72)
  )
    return false;
  const context = safeRange(editor);
  if (!context || containsProtectedContent(context.range, editor)) return false;
  const startScene = sceneFor(context.range.startContainer, editor),
    endScene = sceneFor(context.range.endContainer, editor);
  if ((startScene || endScene) && startScene !== endScene) return false;
  const fontFamily = hasFamily ? options.fontFamily : undefined;
  const fontSize = hasSize ? options.fontSize : undefined;
  return executeFontCommands(editor, context.range, { fontFamily, fontSize });
}
