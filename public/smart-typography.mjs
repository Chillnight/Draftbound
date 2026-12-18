import { endsInLiteralToken } from './smart-quotes.mjs';

const LETTER_CHARACTER = /\p{L}/u;
const CLOSING_QUOTES = new Set(['"', '“', '”', '»', '«', '‘', '›', '‹']);
const BLOCK_SELECTOR = 'p,li,blockquote,pre,h1,h2,h3,h4,h5,h6';
const DELIMITERS = new Set([' ', '\t', '\n', ',', '.', '!', '?', ';', ':', ')', ']', '}', '…']);

function elementOf(node) {
  return node?.nodeType === 1 ? node : node?.parentElement;
}

function isProtected(node, editor) {
  for (let current = elementOf(node); current && current !== editor; current = current.parentElement) {
    if (current.getAttribute?.('contenteditable') === 'false' || current.classList?.contains?.('book-chapter-title'))
      return true;
  }
  return false;
}

function blockFor(node, editor) {
  const element = elementOf(node);
  const block = element?.closest?.(BLOCK_SELECTOR);
  if (block && editor.contains(block)) return block;
  for (let current = element; current && current !== editor; current = current.parentElement) {
    if (current.matches?.('section[data-scene-id]')) return current;
  }
  return editor;
}

function previousNode(node, stopAt) {
  for (let current = node; current && current !== stopAt; ) {
    if (current.previousSibling) {
      current = current.previousSibling;
      while (current.lastChild) current = current.lastChild;
      return current;
    }
    current = current.parentNode;
  }
  return null;
}

function rangeBeforeCaret(editor, selection, distance, expected) {
  if (!selection?.rangeCount || !Number.isSafeInteger(distance) || distance < expected.length) return undefined;
  const caret = selection.getRangeAt(0);
  if (!caret.collapsed || !editor.contains(caret.startContainer) || isProtected(caret.startContainer, editor))
    return undefined;
  const block = blockFor(caret.startContainer, editor);
  if (caret.startContainer.nodeType !== 3) return undefined;

  let node = caret.startContainer;
  let offset = caret.startOffset;
  let remaining = distance;
  let startNode;
  let startOffset;
  let endNode;
  let endOffset;
  const endDistance = distance - expected.length;
  if (endDistance === 0) {
    endNode = caret.startContainer;
    endOffset = caret.startOffset;
  }
  let collected = '';
  while (remaining > 0) {
    if (node?.nodeType === 3) {
      const text = String(node.data ?? '');
      const take = Math.min(remaining, offset);
      if (take > 0) {
        const previousRemaining = remaining;
        const to = offset;
        const from = offset - take;
        collected = text.slice(from, offset) + collected;
        remaining -= take;
        startNode = node;
        startOffset = from;
        offset = from;
        const consumedBefore = distance - previousRemaining;
        const consumedAfter = distance - remaining;
        if (!endNode && endDistance >= consumedBefore && endDistance < consumedAfter) {
          endNode = node;
          endOffset = to - (endDistance - consumedBefore);
        }
      }
      if (remaining === 0) break;
    }

    let prior = previousNode(node, block);
    while (prior && prior.nodeType !== 3) {
      if (prior.nodeType === 1 && (prior.tagName === 'BR' || !prior.firstChild || isProtected(prior, editor)))
        return undefined;
      prior = previousNode(prior, block);
    }
    if (!prior || blockFor(prior, editor) !== block || isProtected(prior, editor)) return undefined;
    node = prior;
    offset = String(node.data ?? '').length;
  }
  if (!collected.startsWith(expected) || collected.includes('\u2060') || !startNode || !endNode) return undefined;
  if (expected === '...' && startNode !== endNode) return undefined;

  const range = editor.ownerDocument?.createRange?.();
  if (!range) return undefined;
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

function captureRawCaret(selection) {
  const caret = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  if (!caret?.collapsed || caret.startContainer?.nodeType !== 3) return undefined;
  const node = caret.startContainer;
  const offset = caret.startOffset;
  const text = String(node.data ?? '');
  return {
    node,
    offset,
    length: text.length,
    before: text.slice(Math.max(0, offset - 256), offset),
    after: text.slice(offset, offset + 256),
  };
}

function rawCaretIsCurrent(editor, caret) {
  if (!caret || !editor.contains(caret.node)) return false;
  const text = String(caret.node.data ?? '');
  return caret.offset <= text.length && text.length === caret.length &&
    text.slice(Math.max(0, caret.offset - 256), caret.offset) === caret.before &&
    text.slice(caret.offset, caret.offset + 256) === caret.after;
}

function rawCaretCanRestore(editor, caret) {
  return !!caret && editor.contains(caret.node) && caret.node.data.length === caret.length &&
    caret.offset <= caret.node.data.length;
}

function sameContext(left, right) {
  return !!left && !!right && left.before === right.before && left.after === right.after;
}

function findTransform({ data, before }) {
  if (data === '.' && before.endsWith('..') && !before.endsWith('...')) {
    const left = before.slice(0, -2);
    if (!left.endsWith('.') && !endsInLiteralToken(left)) return { expected: '...', replacement: '…', distance: 3 };
  }

  return completedDash(before, data.length);
}

function completedDash(before, delimiterLength) {
  const pattern = /(^|[^\p{L}\p{M}\p{N}_'’-])([\p{L}\p{M}\p{N}_]+(?:[-'’][\p{L}\p{M}\p{N}_]+)*) - ([\p{L}\p{M}\p{N}_]+(?:[-'’][\p{L}\p{M}\p{N}_]+)*)$/u;
  const match = pattern.exec(before);
  if (!match || match[1] === '-' || !LETTER_CHARACTER.test(match[2]) || !LETTER_CHARACTER.test(match[3]))
    return undefined;
  const hyphenOffset = match.index + match[1].length + match[2].length + 1;
  if (endsInLiteralToken(before.slice(0, hyphenOffset - 1))) return undefined;
  return { expected: '-', replacement: '–', distance: before.length - hyphenOffset + delimiterLength };
}

/** Attach narrow, trusted-typing replacements to a contenteditable editor. */
export function installSmartTypographyInput(
  editor,
  {
    getSettings,
    getContext,
    replaceTypedText,
    getSelection = () => globalThis.getSelection?.(),
    setTimer = globalThis.setTimeout.bind(globalThis),
    clearTimer = globalThis.clearTimeout.bind(globalThis),
  } = {}
) {
  if (
    !editor ||
    typeof getSettings !== 'function' ||
    typeof getContext !== 'function' ||
    typeof replaceTypedText !== 'function'
  )
    throw new TypeError('smart typography editor hooks are required');

  let pending;
  let timer;
  let replacementDepth = 0;
  let replacement = '';
  let nestedReplacementInput = false;
  let immediateUndo;
  let immediateRedo;

  function clearPending() {
    pending = undefined;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  function onBeforeInput(event) {
    if (replacementDepth > 0) return;
    clearPending();
    if (event.inputType === 'historyUndo' && hasImmediateUndo()) return;
    if (event.inputType === 'historyRedo' && hasImmediateRedo()) return;
    immediateUndo = undefined;
    immediateRedo = undefined;
    if (event.defaultPrevented || event.isTrusted !== true || event.isComposing) return;
    const earlyBoundary = event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak' ||
      (event.inputType === 'insertText' && CLOSING_QUOTES.has(event.data));
    if (!earlyBoundary && (event.inputType !== 'insertText' || !DELIMITERS.has(event.data))) return;
    const settings = getSettings();
    if (!settings || settings.enabled === false) return;
    const selection = getSelection();
    if (!selection?.rangeCount || !selection.getRangeAt(0).collapsed) return;
    const context = getContext();
    if (
      !context ||
      typeof context.before !== 'string' ||
      typeof context.after !== 'string' ||
      context.before.includes('\u2060')
    )
      return;
    // Enter moves to a different block. Smart quotes may consume the original
    // input. Finish the earlier dash while the original caret is still valid.
    if (earlyBoundary) {
      const dash = completedDash(context.before, 0);
      if (dash) applyTransform(dash);
      return;
    }
    const transform = findTransform({ data: event.data, before: context.before });
    if (!transform) return;
    pending = { ...transform, data: event.data };
    const token = pending;
    timer = setTimer(() => {
      if (pending === token) clearPending();
    }, 0);
  }

  function onInput(event) {
    if (replacementDepth > 0) {
      if (event.inputType === 'insertText' && event.data === replacement) nestedReplacementInput = true;
      return;
    }
    const token = pending;
    if (!token) {
      if (event.inputType === 'historyUndo') {
        const undo = immediateUndo;
        immediateUndo = undefined;
        immediateRedo = undefined;
        // Chromium restores the replacement's original selection. Restore the
        // writer's caret only when its local text and node length still match.
        const selection = getSelection();
        const caret = undo?.rawCaret;
        if (rawCaretIsCurrent(editor, caret)) selection?.collapse?.(caret.node, caret.offset);
        const target = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
        const context = target?.collapsed && editor.contains(target.startContainer) &&
          !isProtected(target.startContainer, editor) ? getContext() : undefined;
        const block = target?.collapsed ? blockFor(target.startContainer, editor) : undefined;
        if (undo && rawCaretIsCurrent(editor, caret) && context &&
            typeof context.before === 'string' && typeof context.after === 'string') {
          immediateRedo = {
            before: undo.before,
            after: undo.after,
            rawCaret: undo.rawCaret,
            redoCaret: undo.redoCaret,
            undoCaret: { node: target.startContainer, offset: target.startOffset, before: context.before, after: context.after },
            block,
          };
        }
      } else if (event.inputType === 'historyRedo') {
        const redo = immediateRedo;
        immediateRedo = undefined;
        immediateUndo = undefined;
        const selection = getSelection();
        if (redo && rawCaretCanRestore(editor, redo.redoCaret)) {
          const nativeCaret = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
          const previousPoint = nativeCaret?.collapsed
            ? { node: nativeCaret.startContainer, offset: nativeCaret.startOffset }
            : undefined;
          selection?.collapse?.(redo.redoCaret.node, redo.redoCaret.offset);
          const restored = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
          const context = restored?.collapsed && blockFor(restored.startContainer, editor) === redo.block
            ? getContext()
            : undefined;
          if (context && sameContext(context, redo)) {
            immediateUndo = {
              before: redo.before,
              after: redo.after,
              rawCaret: redo.rawCaret,
              redoCaret: redo.redoCaret,
            };
          } else if (previousPoint) selection?.collapse?.(previousPoint.node, previousPoint.offset);
        }
      } else {
        immediateUndo = undefined;
        immediateRedo = undefined;
      }
      return;
    }
    clearPending();
    if (event.isTrusted !== true || event.isComposing || event.inputType !== 'insertText' || event.data !== token.data)
      return;

    applyTransform(token);
  }

  function applyTransform(token) {
    const typedSelection = getSelection();
    const range = rangeBeforeCaret(editor, typedSelection, token.distance, token.expected);
    if (!range) return;
    const rawCaret = captureRawCaret(typedSelection);
    replacement = token.replacement;
    nestedReplacementInput = false;
    replacementDepth++;
    let replaced = false;
    try {
      replaced = replaceTypedText(token.expected, token.replacement, range) === true;
    } catch {
      /* Keep the native input if the replacement hook cannot apply it. */
    } finally {
      replacementDepth--;
    }
    if (nestedReplacementInput && replaced) {
      const context = getContext();
      const selection = getSelection();
      const caret = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
      if (
        context &&
        caret?.collapsed &&
        editor.contains(caret.startContainer) &&
        !isProtected(caret.startContainer, editor) && rawCaret
      ) {
        const redoCaret = captureRawCaret(selection);
        if (redoCaret)
          immediateUndo = { before: context.before, after: context.after, rawCaret, redoCaret };
      }
    } else immediateUndo = undefined;
    replacement = '';
    nestedReplacementInput = false;
  }

  function hasImmediateUndo() {
    if (!immediateUndo) return false;
    const selection = getSelection();
    const caret = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const context = caret?.collapsed && editor.contains(caret.startContainer) &&
      !isProtected(caret.startContainer, editor) ? getContext() : undefined;
    if (!sameContext(context, immediateUndo) || !rawCaretCanRestore(editor, immediateUndo.redoCaret) ||
        caret?.startContainer !== immediateUndo.redoCaret.node ||
        caret?.startOffset !== immediateUndo.redoCaret.offset ||
        !editor.contains(immediateUndo.rawCaret.node) ||
        blockFor(immediateUndo.rawCaret.node, editor) !== blockFor(caret?.startContainer, editor) ||
        blockFor(immediateUndo.redoCaret.node, editor) !== blockFor(caret?.startContainer, editor)) {
      immediateUndo = undefined;
      return false;
    }
    return true;
  }

  function hasImmediateRedo() {
    if (!immediateRedo) return false;
    const selection = getSelection();
    const caret = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const context = caret?.collapsed && editor.contains(caret.startContainer) &&
      !isProtected(caret.startContainer, editor) ? getContext() : undefined;
    if (!caret?.collapsed || caret.startContainer !== immediateRedo.undoCaret.node ||
        caret.startOffset !== immediateRedo.undoCaret.offset ||
        !sameContext(context, immediateRedo.undoCaret) || !editor.contains(immediateRedo.block) ||
        !editor.contains(immediateRedo.redoCaret.node) ||
        blockFor(caret.startContainer, editor) !== immediateRedo.block ||
        blockFor(immediateRedo.redoCaret.node, editor) !== immediateRedo.block) {
      immediateRedo = undefined;
      return false;
    }
    return true;
  }

  editor.addEventListener('beforeinput', onBeforeInput, true);
  editor.addEventListener('input', onInput);
  return {
    hasImmediateUndo,
    hasImmediateRedo,
    dispose() {
      clearPending();
      immediateUndo = undefined;
      immediateRedo = undefined;
      editor.removeEventListener('beforeinput', onBeforeInput, true);
      editor.removeEventListener('input', onInput);
    },
  };
}
