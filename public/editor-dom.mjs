import { LIST_FORMATS, LIST_TYPES, blockFlow, blockTag, fontWeightOverride, isParagraphLineHeight, orderedListProperties, parseListStart } from './format-tools.mjs';
import { fonts } from './font-catalog.mjs';
import { isPageBreakMarker } from './editor-text.mjs';
import { IMAGE_FIGURE_SELECTOR, normalizeManuscriptImage } from './manuscript-image-model.mjs';
import { createOwnedVisualMutationJournal, OWNED_LAYOUT_MARKER } from './owned-visual-mutations.mjs';

const flags = ['italic', 'underline', 'strike'];
const blockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE']);
const listTags = new Set(['OL', 'UL']);
const MAX_INDENT_MM = 50;

function safeFontFamily(value) {
  const family = String(value || '')
    .split(',')[0]
    .trim()
    .replace(/^["']|["']$/g, '');
  return fonts.includes(family) ? family : undefined;
}

function fontSizePt(value) {
  const match = String(value || '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)(pt|px)?$/i);
  if (!match) return undefined;
  const number = Number(match[1]) * (match[2]?.toLowerCase() === 'px' ? 0.75 : 1);
  return Number.isFinite(number) && number >= 6 && number <= 72 ? Math.round(number * 100) / 100 : undefined;
}

function safeIndent(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(MAX_INDENT_MM, value)) : 0;
}

function applyBlockAttributes(element, block) {
  if (block.ruleBelow === true) element.setAttribute('data-draftbound-rule-below', 'true');
  if (block.align) element.style.textAlign = block.align;
  if (isParagraphLineHeight(block.lineHeight)) element.style.lineHeight = String(block.lineHeight);
  const indent = safeIndent(block.indent);
  if (indent > 0) element.style.marginLeft = `${indent}mm`;
}

export function appendRuns(element, runs = []) {
  const doc = element.ownerDocument;
  for (const run of runs) {
    if (!run?.text) continue;
    let node;
    if (run.text.includes('\f')) {
      node = doc.createDocumentFragment();
      const parts = run.text.split('\f');
      for (const [index, part] of parts.entries()) {
        if (index) {
          const marker = doc.createElement('a');
          marker.setAttribute('role', 'separator');
          marker.setAttribute('data-draftbound-page-break', 'true');
          marker.setAttribute('contenteditable', 'false');
          marker.textContent = '\u2060';
          node.append(marker);
        }
        if (part) node.append(doc.createTextNode(part));
      }
      if (parts.at(-1) === '') {
        const landing = doc.createElement('span');
        landing.setAttribute('data-draftbound-caret-style', 'draftbound-caret-page-break');
        landing.style.whiteSpace = 'pre-wrap';
        landing.textContent = '\u2060';
        node.append(landing);
      }
    } else node = doc.createTextNode(String(run.text));
    for (const [flag, tag] of [
      ['italic', 'em'],
      ['bold', 'strong'],
      ['underline', 'u'],
      ['strike', 's'],
    ]) {
      if (!run?.[flag]) continue;
      const wrapper = doc.createElement(tag);
      wrapper.append(node);
      node = wrapper;
    }
    if (run?.script) {
      const wrapper = doc.createElement(run.script === 'super' ? 'sup' : 'sub');
      wrapper.append(node);
      node = wrapper;
    }
    const family = fonts.includes(run?.fontFamily) ? run.fontFamily : undefined;
    const size =
      typeof run?.fontSize === 'number' && Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72
        ? run.fontSize
        : undefined;
    if (family || size || run.bold === false) {
      const wrapper = doc.createElement('span');
      if (family) wrapper.style.fontFamily = JSON.stringify(family);
      if (size) wrapper.style.fontSize = `${size}pt`;
      if (run.bold === false) wrapper.style.fontWeight = 'normal';
      wrapper.append(node);
      node = wrapper;
    }
    element.append(node);
  }
}

const imageBlocksByElement = new WeakMap();

function renderImageBlock(doc, block) {
  const figure = doc.createElement('figure');
  const picture = doc.createElement('img');
  const { src, widthPx, heightPx, widthPct, layout, align, alt, position } = block.image;
  figure.dataset.draftboundManuscriptImage = 'true';
  figure.dataset.imageLayout = layout;
  figure.dataset.imageAlign = align;
  figure.dataset.imageWidth = String(widthPct);
  figure.style.setProperty('--manuscript-image-width', widthPct + '%');
  figure.style.setProperty('--manuscript-image-aspect', String(widthPx / heightPx));
  if (position) {
    figure.dataset.imagePositionX = String(position.x);
    figure.dataset.imagePositionY = String(position.y);
    figure.style.setProperty('--manuscript-image-x', position.x / 100 + '%');
    figure.style.setProperty('--manuscript-image-y', position.y + 'px');
  }
  figure.setAttribute('contenteditable', 'false');
  figure.setAttribute('tabindex', '0');
  figure.setAttribute('role', 'button');
  picture.alt = alt;
  picture.width = widthPx;
  picture.height = heightPx;
  picture.draggable = false;
  picture.decoding = 'async';
  picture.src = src;
  figure.append(picture);
  imageBlocksByElement.set(figure, block.image);
  return figure;
}

function readImageBlock(figure) {
  const known = imageBlocksByElement.get(figure);
  if (known) return { runs: [{ text: '' }], image: { ...known } };
  const picture = figure.firstElementChild;
  if (picture?.tagName !== 'IMG') return null;
  try {
    const image = normalizeManuscriptImage({
      src: picture.getAttribute('src'), widthPx: Number(picture.getAttribute('width')),
      heightPx: Number(picture.getAttribute('height')), widthPct: Number(figure.dataset.imageWidth),
      layout: figure.dataset.imageLayout, align: figure.dataset.imageAlign, alt: picture.getAttribute('alt'),
      ...(figure.hasAttribute('data-image-position-x') && figure.hasAttribute('data-image-position-y')
        ? { position: { x: Number(figure.dataset.imagePositionX), y: Number(figure.dataset.imagePositionY) } } : {}),
    });
    imageBlocksByElement.set(figure, image);
    return { runs: [{ text: '' }], image: { ...image } };
  } catch {
    return null;
  }
}

function renderFlowNode(container, node, parentLevel = -1) {
  if (node.type === 'block') {
    const block = node.block || {};
    if (block.image) {
      container.append(renderImageBlock(container.ownerDocument, block));
      return;
    }
    const element = container.ownerDocument.createElement(blockTag(block));
    applyBlockAttributes(element, block);
    appendRuns(element, block.runs);
    if (!element.textContent) element.append(container.ownerDocument.createElement('br'));
    container.append(element);
    return;
  }

  const list = container.ownerDocument.createElement(node.list === 'number' ? 'ol' : 'ul');
  if (node.listStart !== undefined) list.setAttribute('start', String(node.listStart));
  if (node.listFormat) list.setAttribute('type', LIST_TYPES[node.listFormat]);
  for (const item of node.items) {
    const element = container.ownerDocument.createElement('li');
    applyBlockAttributes(element, item.block || {});
    appendRuns(element, item.block?.runs);
    if (!element.textContent) element.append(container.ownerDocument.createElement('br'));
    for (const child of item.children) renderFlowNode(element, child, node.level);
    list.append(element);
  }
  let root = list;
  // Chromium represents indentation without a preceding list item as nested
  // list containers. Preserve that editing structure without dummy paragraphs.
  for (let level = parentLevel + 1; level < node.level; level++) {
    const wrapper = container.ownerDocument.createElement(node.list === 'number' ? 'ol' : 'ul');
    wrapper.append(root);
    root = wrapper;
  }
  container.append(root);
}

/** Render canonical paragraphs and semantic list wrappers without adding markers to run text. */
export function appendBlocks(container, blocks) {
  container.replaceChildren();
  for (const node of blockFlow(blocks)) renderFlowNode(container, node);
}

function cssLengthMm(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const match = value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(px|pt|mm|cm|in)?$/i);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number) || number < 0) return null;
  const unit = (match[2] || 'px').toLowerCase();
  const mm =
    unit === 'mm'
      ? number
      : unit === 'cm'
        ? number * 10
        : unit === 'in'
          ? number * 25.4
          : unit === 'pt'
            ? (number * 25.4) / 72
            : (number * 25.4) / 96;
  return Number.isFinite(mm) ? Math.min(MAX_INDENT_MM, mm) : null;
}

function marginLeftMm(element) {
  return cssLengthMm(element?.style?.marginLeft || '') || 0;
}

function hasZeroBox(style, side) {
  const value = style?.[side];
  return value !== undefined && value !== '' && cssLengthMm(value) === 0;
}

function isChromiumIndentWrapper(element) {
  if (element.tagName !== 'BLOCKQUOTE') return false;
  const style = element.style || {};
  const declarations = (element.getAttribute?.('style') || '').toLowerCase();
  const borderReset =
    style.border === 'none' ||
    style.borderStyle === 'none' ||
    /(?:^|;)\s*border\s*:\s*none(?:\s*!important)?\s*(?:;|$)/.test(declarations);
  const paddingReset =
    (hasZeroBox(style, 'paddingTop') &&
      hasZeroBox(style, 'paddingRight') &&
      hasZeroBox(style, 'paddingBottom') &&
      hasZeroBox(style, 'paddingLeft')) ||
    style.padding === '0px' ||
    style.padding === '0';
  const marginsReset =
    hasZeroBox(style, 'marginTop') && hasZeroBox(style, 'marginRight') && hasZeroBox(style, 'marginBottom');
  return marginLeftMm(element) > 0 && borderReset && paddingReset && marginsReset;
}

function childElements(element) {
  return [...(element?.children || [])];
}

function isProtected(element) {
  return (
    element?.getAttribute?.('contenteditable') === 'false' ||
    element?.classList?.contains?.('book-chapter-title') ||
    ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(element?.tagName)
  );
}

function hasBlockChildren(element) {
  return childElements(element).some((child) => blockTags.has(child.tagName) || listTags.has(child.tagName) || child.matches?.(IMAGE_FIGURE_SELECTOR));
}

function inlineStyle(node, style = {}) {
  if (node.nodeType !== 1) return style;
  const tag = node.tagName;
  const css = node.style || {};
  const next = { ...style };
  const weight = fontWeightOverride(css.fontWeight);
  if (weight !== undefined) next.bold = weight;
  else if (['B', 'STRONG'].includes(tag)) next.bold = true;
  if (['I', 'EM'].includes(tag) || css.fontStyle === 'italic' || css.fontStyle === 'oblique') next.italic = true;
  if (tag === 'U' || css.textDecorationLine?.includes('underline') || css.textDecoration?.includes('underline'))
    next.underline = true;
  if (
    ['S', 'STRIKE', 'DEL'].includes(tag) ||
    css.textDecorationLine?.includes('line-through') ||
    css.textDecoration?.includes('line-through')
  )
    next.strike = true;
  if (tag === 'SUP') next.script = 'super';
  if (tag === 'SUB') next.script = 'sub';
  const family = safeFontFamily(css.fontFamily || (tag === 'FONT' ? node.getAttribute('face') : ''));
  if (family) next.fontFamily = family;
  const size = fontSizePt(css.fontSize);
  if (size !== undefined) next.fontSize = size;
  if (node.getAttribute?.('data-draftbound-caret-style')?.startsWith('draftbound-caret-')) next._caretMarker = true;
  return next;
}

export function characterStyleAt(node, root) {
  const chain = [];
  for (let current = node?.nodeType === 1 ? node : node?.parentElement; current && current !== root; current = current.parentElement)
    chain.push(current);
  return chain.reverse().reduce((style, element) => inlineStyle(element, style), {});
}

function listMeta(context) {
  if (!context?.list) return {};
  return { list: context.list, ...(context.level > 0 ? { listLevel: context.level } : {}), ...orderedListProperties(context) };
}

function roundIndent(value) {
  const mm = Math.round(safeIndent(value) * 1000) / 1000;
  return mm > 0 ? mm : undefined;
}

function createDecoder() {
  const blocks = [];

  function paragraphMeta(element, inherited, context, kind = null) {
    const meta = { ...inherited, ...listMeta(context) };
    delete meta.heading;
    delete meta.kind;
    if (element.getAttribute?.('data-draftbound-rule-below') === 'true') meta.ruleBelow = true;
    const match = /^H([2-6])$/.exec(element.tagName);
    if (!context?.list && match) meta.heading = Number(match[1]);
    const paragraphKind = context?.list || meta.heading ? null : kind || inherited.kind;
    if (paragraphKind) meta.kind = paragraphKind;
    if (['left', 'center', 'right', 'justify'].includes(element.style?.textAlign)) meta.align = element.style.textAlign;
    const lineHeight = Number(element.style?.lineHeight);
    if (isParagraphLineHeight(lineHeight)) meta.lineHeight = lineHeight;
    const indent = roundIndent((inherited.indent || 0) + marginLeftMm(element));
    if (indent === undefined) delete meta.indent;
    else meta.indent = indent;
    return meta;
  }

  function pushBlock(meta, runs) {
    blocks.push({ ...meta, runs: runs.length ? runs : [{ text: '' }] });
  }

  function parseInlineSegment(nodes, inheritedStyle = {}, { blockBoundaries = false } = {}) {
    const runs = [];
    let sawBreak = false;
    let hasInlineContent = false;
    const add = (value, style) => {
      let text = String(value ?? '');
      if (style._caretMarker) text = text.replaceAll('\u2060', '');
      if (!text) return;
      hasInlineContent = true;
      const previous = runs.at(-1);
      const same =
        previous &&
        previous.bold === style.bold &&
        flags.every((flag) => !!previous[flag] === !!style[flag]) &&
        previous.script === style.script &&
        previous.fontFamily === style.fontFamily &&
        previous.fontSize === style.fontSize;
      if (same) previous.text += text;
      else
        runs.push({
          text,
          ...(style.bold === undefined ? {} : { bold: style.bold }),
          ...Object.fromEntries(flags.filter((flag) => style[flag]).map((flag) => [flag, true])),
          ...(style.script ? { script: style.script } : {}),
          ...(style.fontFamily ? { fontFamily: style.fontFamily } : {}),
          ...(style.fontSize ? { fontSize: style.fontSize } : {}),
        });
    };
    const visit = (node, style = inheritedStyle) => {
      if (node.nodeType === 3) {
        add(node.textContent, style);
        return;
      }
      if (isPageBreakMarker(node)) {
        add('\f', style);
        return;
      }
      if (node.nodeType !== 1 || isProtected(node)) return;
      const tag = node.tagName;
      if (listTags.has(tag)) return;
      if (tag === 'BR') {
        const inlineSiblings = [...(node.parentNode?.childNodes || [])].filter(
          (child) => child.nodeType !== 1 || !listTags.has(child.tagName)
        );
        const placeholder =
          inlineSiblings.length === 1 || (!node.nextSibling && node.previousSibling?.nodeName === 'BR');
        if (!placeholder) {
          add('\n', style);
          sawBreak = true;
        }
        return;
      }
      const next = inlineStyle(node, style);
      const isChildBlock = blockTags.has(tag) && tag !== 'LI';
      if (isChildBlock && blockBoundaries && (hasInlineContent || runs.length)) add('\n', {});
      for (const child of node.childNodes) visit(child, next);
    };
    for (const node of nodes) visit(node, inheritedStyle, false);
    return { runs, sawBreak, hasInlineContent };
  }

  function parseList(element, baseLevel = 0, inherited = {}, inheritedStyle = {}) {
    const type = element.tagName === 'OL' ? 'number' : 'bullet';
    const listStyle = inlineStyle(element, inheritedStyle);
    const marker = element.getAttribute?.('type');
    const listFormat = type === 'number' ? LIST_FORMATS.find(format => LIST_TYPES[format] === marker) : undefined;
    let start = type === 'number' ? parseListStart(element.getAttribute?.('start')) : undefined;
    for (const child of element.childNodes) {
      if (child.nodeType !== 1) continue;
      if (child.tagName === 'LI') {
        const listStart = parseListStart(child.getAttribute?.('value')) ?? start;
        parseListItem(child, { list: type, level: baseLevel, listStart, listFormat }, inherited, listStyle);
        start = undefined;
      } else if (listTags.has(child.tagName)) parseList(child, Math.min(8, baseLevel + 1), inherited, listStyle);
      else processNode(child, inherited, { list: type, level: baseLevel }, listStyle);
    }
  }

  function parseListItem(element, context, inherited = {}, inheritedStyle = {}) {
    const nestedLists = [];
    const segments = [];
    let nodes = [];
    for (const child of element.childNodes) {
      if (child.nodeType === 1 && listTags.has(child.tagName)) {
        if (nodes.length) segments.push(nodes);
        else segments.push([]);
        nestedLists.push(child);
        nodes = [];
      } else nodes.push(child);
    }
    segments.push(nodes);
    const meta = paragraphMeta(element, inherited, context);
    const itemStyle = inlineStyle(element, inheritedStyle);
    for (let index = 0; index < segments.length; index++) {
      const segment = parseInlineSegment(segments[index], itemStyle, { blockBoundaries: true });
      const hasRuns = segment.runs.some((run) => run.text.length > 0);
      const hasFollowingList = index < nestedLists.length;
      const hasPlaceholder = (nodes) =>
        nodes.some(
          (node) =>
            node.nodeType === 1 &&
            (node.tagName === 'BR' || (!listTags.has(node.tagName) && hasPlaceholder([...node.childNodes])))
        );
      if (hasRuns || segment.sawBreak || hasPlaceholder(segments[index]) || (!nestedLists.length && index === 0)) {
        pushBlock(meta, segment.runs);
        delete meta.listStart;
      }
      if (hasFollowingList) {
        const childList = nestedLists[index];
        parseList(childList, Math.min(8, context.level + 1), inherited, itemStyle);
      }
    }
  }

  function processParagraph(element, inherited, context, inheritedStyle = {}, kind = null) {
    const meta = paragraphMeta(element, inherited, context, kind);
    const blockStyle = inlineStyle(element, inheritedStyle);
    let nodes = [];
    let emitted = false;
    const flush = (force) => {
      const segment = parseInlineSegment(nodes, blockStyle, { blockBoundaries: true });
      const hasRuns = segment.runs.some((run) => run.text.length > 0);
      if (hasRuns || segment.sawBreak || force) {
        pushBlock(meta, segment.runs);
        emitted = true;
      }
      nodes = [];
    };
    for (const child of element.childNodes) {
      if (child.nodeType === 1 && listTags.has(child.tagName)) {
        flush(false);
        parseList(child, context?.list ? Math.min(8, context.level + 1) : 0, inherited, blockStyle);
      } else nodes.push(child);
    }
    flush(!emitted && !hasBlockChildren(element));
  }

  function processGroup(element, inherited, context, inheritedStyle = {}, kind = null, indentWrapper = false) {
    const wrapperIndent = marginLeftMm(element);
    const groupStyle = inlineStyle(element, inheritedStyle);
    const nextInherited = {
      ...inherited,
      ...(wrapperIndent > 0 ? { indent: roundIndent((inherited.indent || 0) + wrapperIndent) } : {}),
    };
    const groupKind = kind || (!indentWrapper && element.tagName === 'BLOCKQUOTE' ? 'quote' : null);
    const groupContext = {
      ...nextInherited,
      ...(groupKind ? { kind: groupKind } : {}),
      ...(context?.list ? { list: context.list, ...(context.level ? { listLevel: context.level } : {}) } : {}),
    };
    if (['left', 'center', 'right', 'justify'].includes(element.style?.textAlign))
      groupContext.align = element.style.textAlign;
    const groupLineHeight = Number(element.style?.lineHeight);
    if (isParagraphLineHeight(groupLineHeight)) groupContext.lineHeight = groupLineHeight;
    let direct = [];
    const flushDirect = () => {
      if (!direct.length) return;
      const segment = parseInlineSegment(direct, groupStyle, { blockBoundaries: true });
      if (segment.runs.some((run) => run.text.length > 0) || segment.sawBreak) {
        const meta = { ...groupContext };
        delete meta.kind;
        delete meta.heading;
        const directKind = groupKind || groupContext.kind;
        if (directKind) meta.kind = directKind;
        pushBlock(meta, segment.runs);
      }
      direct = [];
    };
    for (const child of element.childNodes) {
      if (child.nodeType === 1 && (blockTags.has(child.tagName) || listTags.has(child.tagName) || child.matches?.(IMAGE_FIGURE_SELECTOR))) {
        flushDirect();
        processNode(child, groupContext, context, groupStyle);
      } else direct.push(child);
    }
    flushDirect();
  }

  function processNode(node, inherited = {}, context = null, inheritedStyle = {}) {
    if (node.matches?.(IMAGE_FIGURE_SELECTOR)) {
      const image = readImageBlock(node);
      if (image) blocks.push(image);
      return;
    }
    if (isPageBreakMarker(node)) {
      pushBlock({ ...listMeta(context), ...inherited }, [{ text: '\f' }]);
      return;
    }
    if (node.nodeType === 3) {
      const segment = parseInlineSegment([node], inheritedStyle);
      if (segment.runs.length) pushBlock({ ...listMeta(context), ...inherited }, segment.runs);
      return;
    }
    if (node.nodeType !== 1 || isProtected(node)) return;
    const tag = node.tagName;
    if (listTags.has(tag)) {
      const baseLevel = context?.list ? Math.min(8, context.level + 1) : 0;
      parseList(node, baseLevel, inherited, inheritedStyle);
      return;
    }
    if (tag === 'LI') {
      parseListItem(node, context || { list: 'bullet', level: 0 }, inherited, inheritedStyle);
      return;
    }
    if (!blockTags.has(tag)) {
      const nextStyle = inlineStyle(node, inheritedStyle);
      for (const child of node.childNodes) processNode(child, inherited, context, nextStyle);
      return;
    }
    if (tag === 'BLOCKQUOTE' && isChromiumIndentWrapper(node)) {
      processGroup(node, inherited, context, inheritedStyle, null, true);
      return;
    }
    const kind = tag === 'BLOCKQUOTE' ? 'quote' : null;
    if ((tag === 'DIV' || tag === 'BLOCKQUOTE') && hasBlockChildren(node))
      processGroup(node, inherited, context, inheritedStyle, kind);
    else processParagraph(node, inherited, context, inheritedStyle, kind);
  }

  return { processNode, blocks };
}

/** Decode only text and recognized formatting. Imported HTML is never retained. */
export function readBlocks(root = document.querySelector('#editor')) {
  const decoder = createDecoder();
  for (const node of root.childNodes) decoder.processNode(node);
  return decoder.blocks.length ? decoder.blocks : [{ runs: [{ text: '' }] }];
}

/**
 * Decode one direct child of an editor root with the same canonical codec as readBlocks.
 * readBlocks(root) equals the concatenation of readTopLevelBlocks(child) over root.childNodes,
 * plus the single empty-paragraph fallback when that concatenation is empty.
 */
export function readTopLevelBlocks(node) {
  const decoder = createDecoder();
  decoder.processNode(node);
  return decoder.blocks;
}

/** Rebuild clipboard markup with only the formats that the manuscript can store. */
export function prepareClipboardHtml(doc, html) {
  if (!html) return '';
  const startMarker = '<!--StartFragment-->';
  const start = html.indexOf(startMarker);
  const end = html.lastIndexOf('<!--EndFragment-->');
  // Template content stays inert while the block codec reads it.
  const template = doc.createElement('template');
  template.innerHTML = start >= 0 && end >= start + startMarker.length ? html.slice(start + startMarker.length, end) : html;
  const fragment = template.content;
  for (const node of fragment.querySelectorAll('title, script, style, template, noscript, iframe, object, svg, math, [hidden]'))
    node.remove();
  for (const node of fragment.querySelectorAll('[style]')) {
    if (node.style.display === 'none' || node.style.visibility === 'hidden' ||
        /(?:^|;)\s*mso-hide\s*:\s*all\s*(?:!important\s*)?(?:;|$)/iu.test(node.getAttribute('style'))) node.remove();
  }
  for (const node of fragment.querySelectorAll('[contenteditable]')) node.removeAttribute('contenteditable');
  for (const node of fragment.querySelectorAll('[data-draftbound-manuscript-image]')) node.removeAttribute('data-draftbound-manuscript-image');
  // Two independent lists copied together each have an implicit first item.
  for (const list of fragment.querySelectorAll('ol + ol:not([start])')) list.setAttribute('start', '1');
  for (const node of fragment.querySelectorAll('section, article, main, header, footer, aside, figure, figcaption')) {
    const group = fragment.ownerDocument.createElement('div');
    if (node.hasAttribute('style')) group.setAttribute('style', node.getAttribute('style'));
    while (node.firstChild) group.append(node.firstChild);
    node.replaceWith(group);
  }

  const isBlock = (node) => blockTags.has(node?.tagName) || listTags.has(node?.tagName);
  const hasBlocks = !!fragment.querySelector('p, div, h1, h2, h3, h4, h5, h6, li, blockquote, ul, ol');
  // Structural whitespace belongs to the HTML wrapper. Keep actual blank
  // paragraphs and spaces within inline runs.
  for (const group of [fragment, ...fragment.querySelectorAll('div, blockquote, ol, ul')]) {
    for (const node of [...group.childNodes]) {
      if (node.nodeType === 3 && !node.data.trim() &&
          (isBlock(node.previousElementSibling) || isBlock(node.nextElementSibling))) node.remove();
    }
  }
  const grouping = fragment.ownerDocument.createElement('div');
  grouping.append(fragment);
  const blocks = readTopLevelBlocks(grouping);
  if (!blocks.length || (!hasBlocks && !blocks.some(block => block.runs.some(run => run.text)))) return '';
  const output = doc.createElement('div');
  appendBlocks(output, blocks);
  return hasBlocks ? output.innerHTML : output.firstElementChild?.innerHTML || '';
}

export const INCREMENTAL_INPUT_TYPES = new Set([
  'insertText',
  'insertCompositionText',
  'insertReplacementText',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
  'insertParagraph',
  'insertLineBreak',
  'formatBold',
  'formatItalic',
  'formatUnderline',
  'formatStrikeThrough',
  'formatSuperscript',
  'formatSubscript',
]);

const MAX_TOP_LEVEL_STEPS = 10000;
let generationCounter = 0;

function topLevelOf(node, root) {
  let current = node;
  for (let steps = 0; current && steps < MAX_TOP_LEVEL_STEPS; steps++) {
    if (current.parentNode === root) return current;
    current = current.parentNode;
  }
  return undefined;
}

function cloneBlock(block) {
  return { ...block, ...(block.image ? { image: { ...block.image } } : {}), runs: block.runs.map((run) => ({ ...run })) };
}

function deepEqualBlocks(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isParagraphChild(node, root) {
  return node.nodeType === 1 && node.tagName === 'P' && node.parentNode === root;
}

/**
 * Per-root cache of decoded top-level blocks. Every result equals readBlocks(root):
 * the incremental path re-decodes only changed direct children, and anything it cannot
 * prove falls back to the full codec. The cache never writes to the DOM and never hands
 * out its own objects.
 */
export function createEditorInputCache({
  decodeNode = readTopLevelBlocks,
  decodeAll = readBlocks,
  MutationObserverImpl = globalThis.MutationObserver,
  requestIdle = typeof globalThis.requestIdleCallback === 'function'
    ? globalThis.requestIdleCallback.bind(globalThis)
    : undefined,
  cancelIdle = typeof globalThis.cancelIdleCallback === 'function'
    ? globalThis.cancelIdleCallback.bind(globalThis)
    : undefined,
  setTimer = globalThis.setTimeout.bind(globalThis),
  clearTimer = globalThis.clearTimeout.bind(globalThis),
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  onMetric,
  maxIncrementalNodes = 2,
  primeBatch = 256,
  verify = false,
} = {}) {
  const states = new Map();
  const emitMetric = typeof onMetric === 'function' ? onMetric : undefined;
  const batch = Math.max(1, Math.floor(primeBatch) || 1);
  let disposedAll = false;

  function consumeRecords(state, records) {
    if (!records?.length || state.disposed || states.get(state.root) !== state) return;
    const { ownedRecords } = state.ownedMutations.consume(records, {
      isTargetOwned: (node, root) => node?.tagName === 'P' && node.parentNode === root && node.isConnected,
    });
    let changed = false;
    for (const record of records) {
      if (ownedRecords.has(record)) continue;
      if (record.target === state.root) {
        if (record.type !== 'childList') continue;
        for (const node of record.addedNodes || []) {
          state.dirty.add(node);
          changed = true;
        }
        for (const node of record.removedNodes || []) {
          state.cache.delete(node);
          state.dirty.delete(node);
          changed = true;
        }
        continue;
      }
      const top = topLevelOf(record.target, state.root);
      if (top) {
        state.dirty.add(top);
        changed = true;
      }
    }
    if (changed) state.snapshot = undefined;
  }

  // Browser callback delivery and synchronous takeRecords() both use the same consumer.
  // The retained state is coalesced to dirty top-level nodes, never a queue of MutationRecords.
  function drain(state) {
    consumeRecords(state, state.observer.takeRecords());
  }

  // Drops everything the cache knows. Callers decide whether priming is scheduled again.
  function invalidate(state) {
    state.ownedMutations?.clear();
    state.snapshot = undefined;
    state.cache.clear();
    state.dirty.clear();
    state.primeIndex = 0;
  }

  function drainOrInvalidate(state) {
    try {
      drain(state);
      return true;
    } catch {
      invalidate(state);
      return false;
    }
  }

  function schedulePrime(state) {
    if (state.primeJob || state.disposed || states.get(state.root) !== state) return;
    const job = { kind: typeof requestIdle === 'function' ? 'idle' : 'timeout', id: undefined };
    const run = () => {
      if (state.primeJob !== job) return; // cancelled or superseded
      state.primeJob = undefined;
      primeStep(state);
    };
    state.primeJob = job;
    job.id = job.kind === 'idle' ? requestIdle(run, { timeout: 1000 }) : setTimer(run, 0);
  }

  function cancelPrime(state) {
    const job = state.primeJob;
    state.primeJob = undefined;
    if (!job) return;
    if (job.kind === 'idle') {
      if (typeof cancelIdle === 'function') cancelIdle(job.id);
    } else {
      clearTimer(job.id);
    }
  }

  function primeStep(state) {
    const live = states.get(state.root);
    if (state.disposed || live !== state || live.generation !== state.generation) return;
    if (!drainOrInvalidate(state)) return;
    const { root, cache, dirty } = state;

    // Repair first: changed direct children are decoded before the walk continues.
    let decodedThisStep = 0;
    for (const node of [...dirty]) {
      if (node.parentNode !== root) {
        dirty.delete(node);
        continue;
      }
      if (decodedThisStep >= batch) break;
      cache.set(node, decodeNode(node));
      dirty.delete(node);
      decodedThisStep++;
    }

    const children = [...root.childNodes];
    const end = Math.min(children.length, state.primeIndex + batch);
    for (; state.primeIndex < end; state.primeIndex++) {
      const child = children[state.primeIndex];
      if (!cache.has(child) || dirty.has(child)) {
        cache.set(child, decodeNode(child));
        dirty.delete(child);
      }
    }

    // A removal ahead of the walk shifts an unvisited child behind it. Restart the walk so
    // that every child gets cached before priming reports completion.
    if (state.primeIndex >= children.length && children.some((child) => !cache.has(child))) state.primeIndex = 0;
    if (state.primeIndex < children.length || dirty.size > 0) {
      schedulePrime(state);
      return;
    }
    emitMetric?.({ type: 'primed', sceneId: state.sceneId, nodes: children.length });
  }

  // Incremental decision and decode. Returns {reason} for a fallback, otherwise the result.
  function prepare(state, root, inputType) {
    drain(state);
    const children = [...root.childNodes];
    const uncachedClean = children.filter((child) => !state.cache.has(child) && !state.dirty.has(child)).length;
    if (!INCREMENTAL_INPUT_TYPES.has(inputType)) return { reason: 'input-type' };
    if (state.dirty.size > maxIncrementalNodes) return { reason: 'too-many-changed-nodes' };
    for (const node of state.dirty) {
      if (!isParagraphChild(node, root)) return { reason: 'non-paragraph-change' };
    }
    if (uncachedClean > 0) return { reason: 'cache-cold' };

    const blocks = [];
    let decoded = 0;
    for (const child of children) {
      let childBlocks;
      if (state.dirty.has(child) || !state.cache.has(child)) {
        childBlocks = decodeNode(child);
        state.cache.set(child, childBlocks);
        decoded++;
      } else {
        childBlocks = state.cache.get(child);
      }
      for (const block of childBlocks) blocks.push(cloneBlock(block));
    }
    state.dirty.clear();
    if (state.cache.size > children.length) {
      for (const key of [...state.cache.keys()]) {
        if (key.parentNode !== root) state.cache.delete(key);
      }
    }
    return { blocks: blocks.length ? blocks : [{ runs: [{ text: '' }] }], decoded, total: children.length };
  }

  function record(state, sceneId, mode, reason, result, decodedNodes, totalNodes, t0) {
    const metric = { mode, reason, decodedNodes, totalNodes };
    if (emitMetric) metric.ms = now() - t0;
    if (state) state.lastRead = metric;
    emitMetric?.({ type: 'read', sceneId, ...metric });
    return result;
  }

  function fallback(root, state, sceneId, reason, t0) {
    const result = decodeAll(root);
    const total = root.childNodes.length;
    if (state && ([...root.childNodes].some((child) => !state.cache.has(child)) || state.dirty.size > 0)) {
      schedulePrime(state);
    }
    return record(state, sceneId, 'fallback', reason, result, total, total, t0);
  }

  function read(root, { owner, sceneId } = {}, { inputType } = {}) {
    const t0 = emitMetric ? now() : undefined;
    const state = states.get(root);
    if (!state || state.disposed || state.owner !== owner || state.sceneId !== sceneId) {
      const live = state && !state.disposed ? state : undefined;
      if (live) drainOrInvalidate(live);
      return fallback(root, live, sceneId, 'unbound-or-key-mismatch', t0);
    }

    let plan;
    try {
      plan = prepare(state, root, inputType);
    } catch {
      invalidate(state);
      return fallback(root, state, sceneId, 'error', t0);
    }
    if (plan.reason) return fallback(root, state, sceneId, plan.reason, t0);

    if (verify) {
      const full = decodeAll(root);
      if (!deepEqualBlocks(full, plan.blocks)) {
        emitMetric?.({ type: 'verify-mismatch', sceneId });
        invalidate(state);
        schedulePrime(state);
        return record(state, sceneId, 'fallback', 'verify-mismatch', full, plan.total, plan.total, t0);
      }
    }
    return record(state, sceneId, 'incremental', null, plan.blocks, plan.decoded, plan.total, t0);
  }

  // Read-only snapshot for selection mapping: the plain text (block runs joined without separator, blocks joined by
  // '\n\n', exactly plain(readBlocks(root))) of a bound, connected, warm and clean root whose owner and scene match.
  // Otherwise undefined, and the caller takes its full path. Observer records are consumed exactly as read() consumes
  // them: they only add dirty marks, so nothing is lost and the next read() still decodes every change. peekText never
  // decodes, never clears dirty marks, never schedules work, never reports a metric and never writes to the DOM. The
  // memoized string is dropped whenever a record arrives, on invalidate and on unbind; no DOM reference is kept.
  function peekText(root, { owner, sceneId } = {}) {
    const state = states.get(root);
    if (!state || state.disposed || state.owner !== owner || state.sceneId !== sceneId || !root.isConnected)
      return undefined;
    if (!drainOrInvalidate(state) || state.dirty.size > 0) return undefined;
    if (state.snapshot !== undefined) return state.snapshot;
    const parts = [];
    for (const child of root.childNodes) {
      const blocks = state.cache.get(child);
      if (!blocks) return undefined;
      for (const block of blocks) parts.push(block.runs.map((run) => run.text).join(''));
    }
    state.snapshot = parts.join('\n\n');
    return state.snapshot;
  }

  function bind(root, { owner, sceneId } = {}) {
    const skip = (reason) => {
      emitMetric?.({ type: 'bind-skipped', reason });
      return false;
    };
    if (disposedAll) return skip('disposed');
    if (!root) return skip('no-root');
    if (owner == null) return skip('no-owner');
    if (!sceneId) return skip('no-scene');
    if (typeof MutationObserverImpl !== 'function') return skip('no-observer');
    if (states.has(root)) unbind(root, 'rebind');

    const state = {
      root,
      owner,
      sceneId,
      generation: ++generationCounter,
      observer: undefined,
      cache: new Map(),
      dirty: new Set(),
      primeJob: undefined,
      primeIndex: 0,
      lastRead: null,
      snapshot: undefined,
      disposed: false,
    };
    state.ownedMutations = createOwnedVisualMutationJournal({ root, generation: state.generation });
    state.observer = new MutationObserverImpl((records) => {
      if (state.disposed || states.get(root) !== state) return;
      try {
        consumeRecords(state, records);
      } catch {
        invalidate(state);
      }
    });
    state.observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
    });
    states.set(root, state);
    schedulePrime(state);
    emitMetric?.({ type: 'bound', sceneId, generation: state.generation });
    return true;
  }

  function unbind(root, reason = 'unbind') {
    const state = states.get(root);
    if (!state) return false;
    state.disposed = true;
    state.observer.disconnect();
    cancelPrime(state);
    state.ownedMutations.clear();
    state.cache.clear();
    state.dirty.clear();
    state.snapshot = undefined;
    states.delete(root);
    state.observer = undefined;
    emitMetric?.({ type: 'unbound', reason, sceneId: state.sceneId });
    return true;
  }

  function unbindAll(reason = 'unbind-all') {
    for (const root of [...states.keys()]) unbind(root, reason);
  }

  function dispose() {
    unbindAll('disposed');
    disposedAll = true;
  }

  function stats(root) {
    const state = states.get(root);
    if (!state) return { bound: false };
    return {
      bound: true,
      generation: state.generation,
      cached: state.cache.size,
      dirty: state.dirty.size,
      lastRead: state.lastRead && { ...state.lastRead },
    };
  }

  function withOwnedVisualChange(root, node, attributeName, write, getAuthorStyleSignature) {
    if (typeof write !== 'function') throw new TypeError('write must be a function');
    const name = String(attributeName || '').toLowerCase();
    const state = states.get(root);
    const owned =
      !!state &&
      !state.disposed &&
      states.get(root) === state &&
      node?.tagName === 'P' &&
      node.parentNode === root &&
      node.isConnected &&
      (name === OWNED_LAYOUT_MARKER || name === 'style');
    if (!owned) return write();

    let before, authorSignatureBefore;
    try {
      before = node.getAttribute(name);
      if (name === 'style') authorSignatureBefore = getAuthorStyleSignature?.(node);
    } catch {
      /* An unavailable signature leaves the resulting record dirty. */
    }
    let result, thrown;
    try {
      result = write();
    } catch (error) {
      thrown = error;
    }
    try {
      const after = node.getAttribute(name);
      const authorSignatureAfter = name === 'style' ? getAuthorStyleSignature?.(node) : undefined;
      if (states.get(root) === state && !state.disposed && node.parentNode === root && node.isConnected) {
        state.ownedMutations.register({
          target: node,
          attributeName: name,
          before,
          after,
          authorSignatureBefore,
          authorSignatureAfter,
          getAuthorStyleSignature,
        });
      }
    } catch {
      /* Any unjournaled observer record is conservatively treated as author-owned. */
    }
    if (thrown) throw thrown;
    return result;
  }

  return { bind, read, peekText, unbind, unbindAll, dispose, stats, withOwnedVisualChange };
}
