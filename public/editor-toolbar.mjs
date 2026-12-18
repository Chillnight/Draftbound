import { registerTranslation, t } from './i18n.mjs';
import { fonts } from './font-catalog.mjs';
import { bookChapterTitleForFormattingRange } from './chapter-title.mjs';
import { chapterTitleToggleState, fontWeightOverride, isChapterTitleFormatCommand } from './format-tools.mjs';

registerTranslation('Gemischte Absatzformate', 'Mixed paragraph formats');
registerTranslation('Gemischte Schriftfamilien', 'Mixed font families');
registerTranslation('Gemischte Schriftgrößen', 'Mixed font sizes');

registerTranslation('Gemischt', 'Mixed');
registerTranslation('Größe', 'Size');

const ALIGNMENTS = ['left', 'center', 'right', 'justify'];
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE']);
const TOOLBAR_STATES = {
  bold: (run) => run.bold,
  italic: (run) => run.italic,
  underline: (run) => run.underline,
  strike: (run) => run.strike,
  superscript: (run) => run.script === 'super',
  subscript: (run) => run.script === 'sub',
  justifyLeft: (run) => run.alignment === 'left',
  justifyCenter: (run) => run.alignment === 'center',
  justifyRight: (run) => run.alignment === 'right',
  justifyFull: (run) => run.alignment === 'justify',
  insertUnorderedList: (run) => run.list === 'bullet',
  insertOrderedList: (run) => run.list === 'number',
};

function triState(values) {
  if (!values.length || !values.some(Boolean)) return false;
  return values.every(Boolean) ? true : 'mixed';
}

function commonValue(values) {
  if (!values.length) return null;
  return values.every((value) => value === values[0]) ? values[0] : 'mixed';
}

function computedFontSizePt(node, win) {
  try {
    const value = Number.parseFloat(win.getComputedStyle(elementFor(node)).fontSize);
    return Number.isFinite(value) ? Math.round(value * 0.75 * 100) / 100 : undefined;
  } catch {
    return undefined;
  }
}

function computedFontFamily(node, editor, win, project) {
  const explicit = inlineStylesAt(node, editor).fontFamily;
  if (fonts.includes(explicit)) return explicit;
  try {
    const stack = win.getComputedStyle(elementFor(node)).fontFamily;
    const first = String(stack || '')
      .split(',')[0]
      .trim()
      .replace(/^["']|["']$/g, '');
    if (fonts.includes(first)) return first;
  } catch {}
  return fonts.includes(project?.font) ? project.font : undefined;
}

/** Summarize the formatting found across selected text runs. */
export function summarizeToolbarRuns(runs) {
  const entries = Array.isArray(runs) ? runs.filter((run) => run && typeof run === 'object') : [];
  const summary = {};
  for (const [name, read] of Object.entries(TOOLBAR_STATES)) {
    summary[name] = triState(entries.map(read));
  }
  summary.paragraph = commonValue(entries.map((run) => run.paragraph ?? 'p'));
  summary.list = commonValue(entries.map((run) => run.list ?? null));
  summary.listLevel = commonValue(
    entries.map((run) => (run.list ? (Number.isInteger(run.listLevel) ? run.listLevel : 0) : null))
  );
  summary.fontFamily = commonValue(entries.map((run) => run.fontFamily ?? null));
  summary.fontSize = commonValue(entries.map((run) => run.fontSize ?? null));
  return summary;
}

function elementFor(node) {
  return node?.nodeType === 1 ? node : node?.parentElement || null;
}

function closestWithin(node, selector, editor) {
  const match = elementFor(node)?.closest(selector);
  return match && editor.contains(match) ? match : null;
}

function rangeIsInEditor(range, editor) {
  return !!range && editor.contains(range.startContainer) && editor.contains(range.endContainer);
}

function selectionIsInEditor(selection, editor) {
  return !!selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode);
}

function isProtectedNode(node, editor) {
  return !!closestWithin(node, '.book-chapter-title, [contenteditable="false"]', editor);
}

function firstTextIn(node) {
  if (!node) return null;
  if (node.nodeType === 3) return node;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const text = firstTextIn(child);
    if (text) return text;
  }
  return null;
}

function nextTextAfter(node, root) {
  let current = node;
  while (current && current !== root) {
    if (current.nextSibling) {
      current = current.nextSibling;
      const text = firstTextIn(current);
      if (text) return text;
      continue;
    }
    current = current.parentNode;
  }
  return null;
}

function firstTextAtRangeStart(range, editor) {
  const start = range.startContainer;
  if (start.nodeType === 3) {
    return range.startOffset < start.length ? start : nextTextAfter(start, editor);
  }
  const child = start.childNodes[range.startOffset];
  return child ? firstTextIn(child) || nextTextAfter(child, editor) : nextTextAfter(start, editor);
}

function nextTextNode(node, editor) {
  if (node.firstChild) return firstTextIn(node.firstChild);
  return nextTextAfter(node, editor);
}

function inlineStylesAt(node, editor) {
  const result = { bold: false, italic: false, underline: false, strike: false, script: null };
  for (let current = elementFor(node); current && editor.contains(current); current = current.parentElement) {
    const tag = current.tagName;
    const style = current.style || {};
    const decoration = `${style.textDecorationLine || ''} ${style.textDecoration || ''}`.toLowerCase();
    if (['I', 'EM'].includes(tag) || style.fontStyle === 'italic' || style.fontStyle === 'oblique')
      result.italic = true;
    if (['U', 'INS'].includes(tag) || decoration.includes('underline')) result.underline = true;
    if (['S', 'STRIKE', 'DEL'].includes(tag) || decoration.includes('line-through')) result.strike = true;
    if (tag === 'SUP') result.script = 'super';
    if (tag === 'SUB') result.script = 'sub';
    if (current === editor) break;
  }
  return result;
}

function paragraphAt(node, editor) {
  for (
    let current = elementFor(node);
    current && current !== editor && editor.contains(current);
    current = current.parentElement
  ) {
    if (BLOCK_TAGS.has(current.tagName)) return current;
  }
  return null;
}

function listStateAt(block, editor) {
  if (block?.tagName !== 'LI') return { list: null, listLevel: null };
  let current = block.parentElement;
  let list = null;
  let level = 0;
  while (current && current !== editor && editor.contains(current)) {
    if (current.tagName === 'OL' || current.tagName === 'UL') {
      if (!list) list = current.tagName === 'OL' ? 'number' : 'bullet';
      else level++;
    }
    current = current.parentElement;
  }
  return list ? { list, listLevel: level } : { list: null, listLevel: null };
}

function paragraphName(block) {
  if (!block) return 'p';
  if (block.tagName === 'P' || block.tagName === 'DIV' || block.tagName === 'LI') return 'p';
  if (block.tagName === 'BLOCKQUOTE') return 'blockquote';
  return /^H[2-6]$/.test(block.tagName) ? block.tagName.toLowerCase() : block.tagName.toLowerCase();
}

function normalizedAlignment(block, editor, win) {
  let value = '';
  if (block) {
    try {
      value = win.getComputedStyle(block).textAlign;
    } catch {}
    value ||= block.style?.textAlign || '';
  }
  if (ALIGNMENTS.includes(value)) return value;
  return editor.dataset.paragraphMode === 'book' ? 'justify' : 'left';
}

function runAtTextNode(node, editor, win, blockCache, project) {
  const block = paragraphAt(node, editor);
  let alignment = blockCache.get(block);
  if (!alignment) {
    alignment = normalizedAlignment(block, editor, win);
    blockCache.set(block, alignment);
  }
  return {
    ...inlineStylesAt(node, editor),
    bold: fontWeightOverride(win.getComputedStyle(elementFor(node)).fontWeight) === true,
    fontFamily: computedFontFamily(node, editor, win, project),
    fontSize: computedFontSizePt(node, win),
    alignment,
    paragraph: paragraphName(block),
    ...listStateAt(block, editor),
  };
}

function runAtCaret(node, editor, win, project) {
  const block = paragraphAt(node, editor);
  return {
    ...inlineStylesAt(node, editor),
    bold: fontWeightOverride(win.getComputedStyle(elementFor(node)).fontWeight) === true,
    fontFamily: computedFontFamily(node, editor, win, project),
    fontSize: computedFontSizePt(node, win),
    alignment: normalizedAlignment(block, editor, win),
    paragraph: paragraphName(block),
    ...listStateAt(block, editor),
  };
}

function collectSelectionRuns(range, editor, win, project) {
  const runs = [];
  const blockCache = new Map();
  let protectedRange = false;
  const sceneFor = (node) => closestWithin(node, 'section[data-scene-id]', editor);
  const fromScene = sceneFor(range.startContainer),
    toScene = sceneFor(range.endContainer);
  if (fromScene !== toScene && (fromScene || toScene)) return { runs, protectedRange: true };
  let firstScene;
  let node = firstTextAtRangeStart(range, editor);
  const doc = editor.ownerDocument;
  const nodeRange = doc.createRange();
  const rangeTypes = win.Range;
  while (node) {
    let afterRange = false;
    try {
      afterRange = range.comparePoint(node, 0) === 1;
    } catch {}
    if (afterRange) break;
    let intersects = false;
    if (node.length) {
      try {
        nodeRange.selectNodeContents(node);
        // START_TO_END compares this selection's end with the text node's start;
        // END_TO_START compares the selection's start with that node's end.
        intersects = rangeTypes
          ? range.compareBoundaryPoints(rangeTypes.START_TO_END, nodeRange) > 0 &&
            range.compareBoundaryPoints(rangeTypes.END_TO_START, nodeRange) < 0
          : range.intersectsNode(node);
      } catch {}
    }
    if (intersects) {
      if (isProtectedNode(node, editor)) return { runs: [], protectedRange: true };
      else {
        const owner = sceneFor(node);
        if (owner) {
          if (firstScene && firstScene !== owner) return { runs: [], protectedRange: true };
          firstScene ||= owner;
        }
        runs.push(runAtTextNode(node, editor, win, blockCache, project));
      }
    }
    node = nextTextNode(node, editor);
  }
  return { runs, protectedRange };
}

function isToolbarFocus(toolbar, doc) {
  return !!doc.activeElement && toolbar.contains(doc.activeElement);
}

/** Clear the browser's separate undo buffer for a toolbar text control. */
export function resetInputUndoHistory(control) {
  const parent = control?.parentNode;
  if (!parent || control.ownerDocument.activeElement === control) return false;
  const next = control.nextSibling;
  control.remove();
  parent.insertBefore(control, next);
  return true;
}

function queryCommandActive(doc, command) {
  if (typeof doc.queryCommandState !== 'function') return null;
  try {
    const state = doc.queryCommandState(command);
    return typeof state === 'boolean' ? state : null;
  } catch {
    return null;
  }
}

function stateForCollapsedRange(range, editor, win, doc, project) {
  const state = runAtCaret(range.startContainer, editor, win, project);
  for (const [field, command] of [
    ['italic', 'italic'],
    ['underline', 'underline'],
    ['strike', 'strikeThrough'],
  ]) {
    const active = queryCommandActive(doc, command);
    if (active !== null) state[field] = active;
  }
  const superActive = queryCommandActive(doc, 'superscript');
  const subActive = queryCommandActive(doc, 'subscript');
  if (superActive !== null || subActive !== null) state.script = superActive ? 'super' : subActive ? 'sub' : null;
  for (const [alignment, command] of [
    ['left', 'justifyLeft'],
    ['center', 'justifyCenter'],
    ['right', 'justifyRight'],
    ['justify', 'justifyFull'],
  ]) {
    if (queryCommandActive(doc, command) === true) {
      state.alignment = alignment;
      break;
    }
  }
  return state;
}

function hasForeignInteractiveFocus(doc, editor, toolbar) {
  const active = doc.activeElement;
  if (
    !active ||
    active === doc.body ||
    active === doc.documentElement ||
    editor.contains(active) ||
    toolbar.contains(active)
  )
    return false;
  return (
    active.matches?.('button,input,textarea,select,a[href],[contenteditable="true"],[tabindex]:not([tabindex="-1"])') ||
    false
  );
}

function resolveContext({ editor, toolbar, getProject, rememberedRange }) {
  const doc = editor.ownerDocument;
  const win = doc.defaultView || globalThis;
  let projectExists = true;
  if (typeof getProject === 'function') {
    try {
      projectExists = !!getProject();
    } catch {
      projectExists = false;
    }
  }
  let project = null;
  try {
    project = typeof getProject === 'function' ? getProject() : null;
  } catch {}
  if (!projectExists || !editor.isConnected || editor.isContentEditable === false) {
    return { enabled: false, unavailable: true, runs: [] };
  }

  const selection = doc.getSelection?.();
  if (hasForeignInteractiveFocus(doc, editor, toolbar)) return { enabled: false, unavailable: true, runs: [] };
  const range = selectionIsInEditor(selection, editor) ? selection.getRangeAt(0)
    : isToolbarFocus(toolbar, doc) && rangeIsInEditor(rememberedRange, editor) ? rememberedRange : null;
  if (!range) return { enabled: false, runs: [] };
  const title = bookChapterTitleForFormattingRange(range,editor);
  if (title) {
    return { enabled:true, title:true, range, runs:[{
      ...chapterTitleToggleState(win.getComputedStyle(title)), paragraph:'h1',
      fontFamily:computedFontFamily(title,editor,win,project), fontSize:computedFontSizePt(title,win),
      alignment:normalizedAlignment(title,editor,win),
    }] };
  }
  if (isProtectedNode(range.startContainer, editor) || isProtectedNode(range.endContainer, editor)) {
    return { enabled: false, protected: true, runs: [] };
  }
  const caretState = () => stateForCollapsedRange(range, editor, win, doc, project);
  const collected = range.collapsed ? {runs:[]} : collectSelectionRuns(range, editor, win, project);
  if (collected.protectedRange) return { enabled: false, protected: true, runs: [] };
  return { enabled:true, range, runs:collected.runs.length ? collected.runs : [caretState()] };
}

function applyButtonState(button, pressed, enabled) {
  const state = enabled ? pressed : false;
  const ariaPressed = state === 'mixed' ? 'mixed' : String(state === true);
  button.setAttribute('aria-pressed', ariaPressed);
  button.dataset.formatState = enabled ? (state === 'mixed' ? 'mixed' : state ? 'active' : 'inactive') : 'unavailable';
  button.classList.toggle('format-active', enabled && state === true);
  button.classList.toggle('format-mixed', enabled && state === 'mixed');
  button.disabled = !enabled;
}

function showFieldPurpose(control, label) {
  const text = t(label);
  if (control.tagName === 'INPUT') {
    if (control.placeholder !== text) control.placeholder = text;
    return;
  }
  let placeholder = control.querySelector('option[data-toolbar-purpose]');
  if (!placeholder) {
    placeholder = control.ownerDocument.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.hidden = true;
    placeholder.dataset.toolbarPurpose = '';
    control.prepend(placeholder);
  }
  if (placeholder.textContent !== text) placeholder.textContent = text;
}

function applyParagraphState(select, paragraph, enabled) {
  if (!select) return;
  select.disabled = !enabled;
  showFieldPurpose(select, enabled && paragraph === 'mixed' ? 'Gemischt' : 'Stil');
  if (!enabled) {
    select.value = '';
    select.dataset.selectionState = 'unavailable';
    select.removeAttribute('aria-description');
    return;
  }
  if (paragraph === 'mixed') {
    select.value = '';
    select.dataset.selectionState = 'mixed';
    select.setAttribute('aria-description', t('Gemischte Absatzformate'));
    return;
  }
  const hasOption = !!paragraph && [...select.options].some((option) => option.value === paragraph);
  select.value = hasOption ? paragraph : '';
  select.dataset.selectionState = hasOption ? 'active' : 'unsupported';
  select.removeAttribute('aria-description');
}

function applyFontState(control, value, enabled, mixedMessage, win) {
  if (!control || win.document.activeElement === control) return;
  control.disabled = !enabled;
  const isSize = control.tagName === 'INPUT';
  showFieldPurpose(control, enabled && value === 'mixed'
    ? (isSize ? '—' : 'Gemischt')
    : (isSize ? 'Größe' : 'Schriftart'));
  if (!enabled) {
    control.value = '';
    control.dataset.selectionState = 'unavailable';
    control.removeAttribute('aria-description');
    return;
  }
  if (value === 'mixed') {
    control.value = '';
    control.dataset.selectionState = 'mixed';
    control.setAttribute('aria-description', t(mixedMessage));
    return;
  }
  const hasOption = isSize
    ? Number.isFinite(value)
    : !!value && [...(control.options || [])].some((option) => option.value === value);
  control.value = hasOption ? (isSize ? String(value) : value) : '';
  if (isSize) control.dataset.sizeLength = String(control.value.length);
  control.dataset.selectionState = hasOption ? 'active' : 'unsupported';
  control.removeAttribute('aria-description');
}

/** Track editor formatting and expose accessible pressed, mixed, and disabled states. */
export function createEditorToolbar({
  editor,
  toolbar,
  paragraphSelect = null,
  fontFamilySelect = null,
  fontSizeInput = null,
  getProject = null,
} = {}) {
  if (!editor || !toolbar) throw new TypeError('createEditorToolbar requires editor and toolbar elements.');
  const doc = editor.ownerDocument;
  const win = doc.defaultView || globalThis;
  const buttons = [...toolbar.querySelectorAll('[data-format]')];
  const disposers = [];
  let frame = null;
  let rememberedRange = null;
  let disposed = false;
  let lastState = null;

  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    disposers.push(() => target.removeEventListener(type, handler, options));
  };

  function validRememberedRange() {
    return rangeIsInEditor(rememberedRange, editor);
  }

  function refresh() {
    if (disposed) return null;
    const context = resolveContext({
      editor,
      toolbar,
      getProject,
      rememberedRange: validRememberedRange() ? rememberedRange : null,
    });
    if (context.protected || context.unavailable) rememberedRange = null;
    else if (context.range && selectionIsInEditor(doc.getSelection?.(), editor))
      rememberedRange = context.range.cloneRange();
    else if (!isToolbarFocus(toolbar, doc)) rememberedRange = null;
    const enabled = context.enabled;
    const summary = summarizeToolbarRuns(context.runs);
    const commandForButton = (button) => {
      const command = button.dataset.format;
      if (command === 'strikeThrough') return summary.strike;
      return summary[command] ?? false;
    };
    for (const button of buttons) {
      applyButtonState(button, commandForButton(button), enabled && (!context.title || isChapterTitleFormatCommand(button.dataset.format)));
    }
    applyParagraphState(paragraphSelect, summary.paragraph, enabled && !context.title);
    applyFontState(fontFamilySelect, summary.fontFamily, enabled, 'Gemischte Schriftfamilien', win);
    applyFontState(fontSizeInput, summary.fontSize, enabled, 'Gemischte Schriftgrößen', win);
    lastState = { ...summary, enabled, protected: !!context.protected };
    return lastState;
  }

  function schedule() {
    if (disposed || frame !== null) return;
    const run = () => {
      frame = null;
      refresh();
    };
    if (typeof win.requestAnimationFrame === 'function') frame = win.requestAnimationFrame(run);
    else frame = win.setTimeout(run, 0);
  }

  function onFocusIn(event) {
    if (!editor.contains(event.target) && !toolbar.contains(event.target)) rememberedRange = null;
    schedule();
  }

  listen(doc, 'selectionchange', schedule);
  listen(doc, 'focusin', onFocusIn);
  listen(win, 'draftbound-language', schedule);
  listen(editor, 'focus', schedule);
  listen(editor, 'blur', schedule);
  listen(editor, 'input', schedule);
  listen(editor, 'keyup', schedule);
  listen(editor, 'keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'u', 'z', 'y'].includes(event.key.toLowerCase())) schedule();
  });
  listen(toolbar, 'click', schedule);
  listen(toolbar, 'change', (event) => {
    // The font-size input has its own native text-edit undo stack. Once its
    // change handler has applied the selected formatting and returned focus to
    // the editor, detach/reinsert the same control to keep Ctrl+Z in the editor
    // from consuming old edits to that toolbar field.
    if (event.target === fontSizeInput) {
      const size = Number(fontSizeInput.value);
      const applied =
        Number.isFinite(size) &&
        size >= 6 &&
        size <= 72 &&
        editor.contains(doc.activeElement) &&
        lastState?.enabled &&
        lastState.fontSize === size;
      if (applied) resetInputUndoHistory(fontSizeInput);
    }
    schedule();
  });
  listen(toolbar, 'keyup', schedule);

  refresh();
  return {
    refresh,
    schedule,
    get state() {
      return lastState;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const remove of disposers) remove();
      if (frame !== null) {
        if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame);
        else win.clearTimeout(frame);
      }
      frame = null;
    },
  };
}
