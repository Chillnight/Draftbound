const TYPED_QUOTES = new Set(['"', "'"]);
const WORD_CHAR = /^[\p{L}\p{N}]$/u;
const OPENING_PUNCTUATION = new Set(['(', '[', '{', '—', '–', ':', ';']);
const CLOSING_PUNCTUATION = new Set([')', ']', '}', ',', '.', '!', '?', ':', ';', '—', '–', '…']);
const BLOCK_SELECTOR = 'p,li,blockquote,pre,h1,h2,h3,h4,h5,h6';

function lastCharacter(value) {
  return [...value].at(-1) || '';
}
function firstCharacter(value) {
  return [...value][0] || '';
}
function isWordChar(value) {
  return !!value && WORD_CHAR.test(value);
}

function quotePair(language, quoteStyle) {
  const normalized = String(language || '')
    .toLowerCase()
    .replaceAll('_', '-');
  if (quoteStyle === 'guillemets' && normalized.startsWith('de')) return { open: '»', close: '«' };
  if (normalized === 'de-ch' || normalized.startsWith('de-ch-')) return { open: '«', close: '»' };
  if (normalized.startsWith('de')) return { open: '„', close: '“' };
  if (normalized.startsWith('en')) return { open: '“', close: '”' };
  return undefined;
}

function openQuoteDepth(before, open, close) {
  let depth = 0;
  for (const character of before) {
    if (character === open) depth = Math.min(32, depth + 1);
    else if (character === close && depth > 0) depth--;
    // Existing straight quotes are treated as an opener/closer pair. This lets a user
    // continue a manuscript that contains unconverted quotes without reparsing the scene.
    else if (character === '"') depth = depth > 0 ? depth - 1 : Math.min(32, depth + 1);
  }
  return depth;
}

function hasUnmatchedStraightSingleQuote(before) {
  let open = false;
  const characters = [...before];
  for (let index = 0; index < characters.length; index++) {
    if (characters[index] !== "'") continue;
    const previous = characters[index - 1] || '';
    const next = characters[index + 1] || '';
    // Apostrophes inside words do not start a single-quoted span.
    if (isWordChar(previous) && isWordChar(next)) continue;
    open = !open;
  }
  return open;
}

function isBoundaryBefore(character) {
  return !character || /\s/u.test(character) || OPENING_PUNCTUATION.has(character);
}

function isBoundaryAfter(character) {
  return !character || /\s/u.test(character) || CLOSING_PUNCTUATION.has(character);
}

// Only the token adjacent to the caret can be part of an address or path.
export function endsInLiteralToken(before) {
  const token = before.match(/\S+$/u)?.[0] ?? '';
  return /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|[a-z]:\\|\\\\|[^\s@]@[^\s@])/iu.test(token) ||
    /^v?(?:\d+[.,])+\d+$/iu.test(token);
}

/** Use short local windows. Return null if the correct typographic quote is ambiguous. */
export function smartQuoteForInput({ character, language, quoteStyle = 'regional', before = '', after = '' } = {}) {
  if (!TYPED_QUOTES.has(character)) return null;
  before = String(before);
  after = String(after);

  if (character === "'") {
    if (endsInLiteralToken(before) || /\p{N}$/u.test(before)) return null;
    const previous = lastCharacter(before);
    const next = firstCharacter(after);
    // Word-internal and possessive apostrophes are clear; leading quote marks stay ambiguous.
    if (
      isWordChar(previous) &&
      !hasUnmatchedStraightSingleQuote(before) &&
      (!next || isWordChar(next) || isBoundaryAfter(next))
    )
      return '’';
    return null;
  }

  const pair = quotePair(language, quoteStyle);
  if (!pair) return null;
  const depth = openQuoteDepth(before, pair.open, pair.close);
  const previous = lastCharacter(before.trimEnd());
  const next = firstCharacter(after.trimStart());

  if (depth > 0) {
    // A quote inside a word or before more text is ambiguous (it may be nested), so
    // leave it straight. Closing after dialogue text or punctuation is predictable.
    if ((isWordChar(previous) || CLOSING_PUNCTUATION.has(previous)) && isBoundaryAfter(next)) return pair.close;
    return null;
  }

  // Start of a block or after a clear separator is a safe opening position. A quote
  // between two word characters, after a word, or before closing punctuation stays
  // straight rather than guessing.
  const immediatePrevious = lastCharacter(before);
  if (isBoundaryBefore(immediatePrevious) && (!next || !CLOSING_PUNCTUATION.has(next))) return pair.open;
  return null;
}

function elementOf(node) {
  return node?.nodeType === 1 ? node : node?.parentElement;
}

function isIgnored(node, editor) {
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

function nextNode(node, stopAt) {
  for (let current = node; current && current !== stopAt; ) {
    if (current.nextSibling) {
      current = current.nextSibling;
      while (current.firstChild) current = current.firstChild;
      return current;
    }
    current = current.parentNode;
  }
  return null;
}

function deepestLast(node) {
  while (node?.lastChild) node = node.lastChild;
  return node;
}
function deepestFirst(node) {
  while (node?.firstChild) node = node.firstChild;
  return node;
}

function normalizeLocalText(node, text) {
  text = text.replaceAll('\u00a0', ' ');
  if (text.includes('\u2060') && node.parentElement?.closest?.('[data-draftbound-caret-style^="draftbound-caret-"]'))
    text = text.replaceAll('\u2060', '');
  return text;
}

function localText(node, start, end, limit, side) {
  const raw = String(node.data ?? '');
  const from = Math.max(0, Math.min(raw.length, start));
  const to = Math.max(from, Math.min(raw.length, end));
  const boundedFrom = side === 'tail' ? Math.max(from, to - limit * 2) : from;
  const boundedTo = side === 'head' ? Math.min(to, from + limit * 2) : to;
  const value = normalizeLocalText(node, raw.slice(boundedFrom, boundedTo));
  const text = side === 'tail' ? value.slice(-limit) : value.slice(0, limit);
  return { text, truncated: text.length < limit && (side === 'tail' ? boundedFrom > from : boundedTo < to) };
}

function beforeWindow(block, container, offset, limit) {
  const pieces = [];
  let remaining = limit;
  let node;
  if (container.nodeType === 3) {
    const local = localText(container, 0, offset, remaining, 'tail');
    if (local.truncated) return undefined;
    pieces.unshift(local.text);
    remaining -= local.text.length;
    node = previousNode(container, block);
  } else {
    const children = container.childNodes || [];
    node = offset > 0 ? deepestLast(children[Math.min(offset, children.length) - 1]) : previousNode(container, block);
  }
  let visited = 0;
  while (node && remaining > 0 && visited++ < 1024) {
    if (isIgnored(node, block.ownerDocument?.body || block)) return undefined;
    if (node.nodeType === 3) {
      const local = localText(node, 0, String(node.data ?? '').length, remaining, 'tail');
      if (local.truncated) return undefined;
      pieces.unshift(local.text);
      remaining -= local.text.length;
    } else if (node.nodeType === 1 && node.tagName === 'BR') {
      pieces.unshift('\n');
      remaining--;
    } else if (node.nodeType === 1 && !node.firstChild) {
      return undefined;
    }
    node = previousNode(node, block);
  }
  if (node && remaining > 0) return undefined;
  return pieces.join('').slice(-limit);
}

function afterWindow(block, container, offset, limit) {
  const pieces = [];
  let remaining = limit;
  let node;
  if (container.nodeType === 3) {
    const local = localText(container, offset, String(container.data ?? '').length, remaining, 'head');
    if (local.truncated) return undefined;
    pieces.push(local.text);
    remaining -= local.text.length;
    node = nextNode(container, block);
  } else {
    const children = container.childNodes || [];
    node = offset < children.length ? deepestFirst(children[offset]) : nextNode(container, block);
  }
  let visited = 0;
  while (node && remaining > 0 && visited++ < 1024) {
    if (isIgnored(node, block.ownerDocument?.body || block)) return undefined;
    if (node.nodeType === 3) {
      const local = localText(node, 0, String(node.data ?? '').length, remaining, 'head');
      if (local.truncated) return undefined;
      pieces.push(local.text);
      remaining -= local.text.length;
    } else if (node.nodeType === 1 && node.tagName === 'BR') {
      pieces.push('\n');
      remaining--;
    } else if (node.nodeType === 1 && !node.firstChild) {
      return undefined;
    }
    node = nextNode(node, block);
  }
  if (node && remaining > 0) return undefined;
  return pieces.join('').slice(0, limit);
}

/** Read at most `limit` characters on either side of the current selection in its local block. */
export function readSmartQuoteContext(editor, selection = globalThis.getSelection?.(), limit = 256) {
  if (!editor || !selection?.rangeCount || !Number.isSafeInteger(limit) || limit < 1) return undefined;
  limit = Math.min(limit, 256);
  const range = selection.getRangeAt(0);
  if (
    !editor.contains(range.startContainer) ||
    !editor.contains(range.endContainer) ||
    isIgnored(range.startContainer, editor) ||
    isIgnored(range.endContainer, editor)
  )
    return undefined;
  const startBlock = blockFor(range.startContainer, editor);
  const endBlock = blockFor(range.endContainer, editor);
  if (startBlock !== endBlock) return undefined;
  const before = beforeWindow(startBlock, range.startContainer, range.startOffset, limit);
  const after = afterWindow(endBlock, range.endContainer, range.endOffset, limit);
  if (before === undefined || after === undefined) return undefined;
  return {
    before,
    after,
  };
}

/**
 * Attach a narrow, quote-only input hook. Native typing inserts the straight character
 * first; the caller replaces that one character with execCommand so the editor's own
 * input, cache, comment-rebase, and history paths receive the replacement.
 */
export function installSmartQuoteInput(
  editor,
  {
    getSettings,
    getContext,
    replaceTypedQuote,
    setTimer = globalThis.setTimeout.bind(globalThis),
    clearTimer = globalThis.clearTimeout.bind(globalThis),
  } = {}
) {
  if (
    !editor ||
    typeof getSettings !== 'function' ||
    typeof getContext !== 'function' ||
    typeof replaceTypedQuote !== 'function'
  ) {
    throw new TypeError('smart quote editor hooks are required');
  }

  let pending;
  let timer;
  let replacementDepth = 0;
  let replacement = '';
  let nestedReplacementInput = false;

  function clearPending() {
    pending = undefined;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  function onBeforeInput(event) {
    clearPending();
    if (
      event.defaultPrevented ||
      event.isTrusted !== true ||
      event.isComposing ||
      event.inputType !== 'insertText' ||
      !TYPED_QUOTES.has(event.data)
    )
      return;
    const settings = getSettings();
    if (!settings || settings.enabled === false) return;
    const context = getContext();
    if (!context || typeof context.before !== 'string' || typeof context.after !== 'string') return;
    const smart = smartQuoteForInput({
      character: event.data,
      language: settings.language,
      quoteStyle: settings.quoteStyle,
      ...context,
    });
    if (!smart || smart === event.data) return;
    const token = { character: event.data, smart };
    pending = token;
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
    if (!token) return;
    clearPending();
    if (event.isComposing || event.inputType !== 'insertText' || event.data !== token.character) return;

    replacement = token.smart;
    nestedReplacementInput = false;
    replacementDepth++;
    try {
      replaceTypedQuote(token.character, token.smart);
    } catch {
      /* The original insertion can still commit. */
    } finally {
      replacementDepth--;
    }
    // execCommand dispatches a nested input event. The ordinary editor input listener
    // has already committed that event; suppress this outer duplicate only in that case.
    if (nestedReplacementInput) event.stopImmediatePropagation?.();
    replacement = '';
    nestedReplacementInput = false;
  }

  editor.addEventListener('beforeinput', onBeforeInput, true);
  editor.addEventListener('input', onInput, true);
  return {
    dispose() {
      clearPending();
      editor.removeEventListener('beforeinput', onBeforeInput, true);
      editor.removeEventListener('input', onInput, true);
    },
  };
}
