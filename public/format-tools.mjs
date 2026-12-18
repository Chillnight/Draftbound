import { fonts } from './font-catalog.mjs';

export const DEFAULT_EDITOR_SETTINGS = Object.freeze({
  fontSize: 11,
  lineHeight: 1.4,
  paragraphSpacing: 0,
  firstLineIndent: 5,
  textWidth: 120,
  textWidthMode: 'auto',
  paragraphMode: 'book',
});

export const MANUSCRIPT_RUN_LIMITS = Object.freeze({ segments:10000, text:1000000 });

const TITLE_TOGGLES = { bold:'bold', italic:'italic', underline:'underline', strikeThrough:'strike' };
const TITLE_ALIGNMENTS = { justifyLeft:'left', justifyCenter:'center', justifyRight:'right', justifyFull:'justify' };

export function normalizeChapterTitleFormat(value) {
  const format = {};
  for (const field of Object.values(TITLE_TOGGLES)) {
    if (typeof value?.[field] === 'boolean') format[field] = value[field];
  }
  if (fonts.includes(value?.fontFamily)) format.fontFamily = value.fontFamily;
  if (Number.isFinite(value?.fontSize) && value.fontSize >= 6 && value.fontSize <= 72) format.fontSize = value.fontSize;
  if (Object.values(TITLE_ALIGNMENTS).includes(value?.align)) format.align = value.align;
  return Object.keys(format).length ? format : undefined;
}

export function isChapterTitleFormatCommand(command) {
  return Object.hasOwn(TITLE_TOGGLES,command) || Object.hasOwn(TITLE_ALIGNMENTS,command) ||
    command === 'character-font' || command === 'removeFormat';
}

export function chapterTitleToggleState(style) {
  const decoration = style.textDecorationLine || '';
  return { bold:style.fontWeight === 'bold' || Number(style.fontWeight) >= 600,
    italic:['italic','oblique'].includes(style.fontStyle),
    underline:decoration.includes('underline'), strike:decoration.includes('line-through') };
}

/** Apply an existing toolbar command to the entire dedicated chapter title. */
export function changeChapterTitleFormat(format, command, value, computed) {
  if (command === 'removeFormat') return undefined;
  const toggle = Object.hasOwn(TITLE_TOGGLES,command) ? TITLE_TOGGLES[command] : undefined;
  const alignment = Object.hasOwn(TITLE_ALIGNMENTS,command) ? TITLE_ALIGNMENTS[command] : undefined;
  if (toggle) return normalizeChapterTitleFormat({...format,[toggle]:!computed[toggle]});
  if (alignment) return normalizeChapterTitleFormat({...format,align:alignment});
  return normalizeChapterTitleFormat({...format,...normalizeChapterTitleFormat(value)});
}

export function chapterTitleCss(value) {
  const format = normalizeChapterTitleFormat(value) || {};
  const decoration = [format.underline && 'underline',format.strike && 'line-through'].filter(Boolean).join(' ');
  return {
    'font-family':format.fontFamily ? JSON.stringify(format.fontFamily) : '',
    'font-size':format.fontSize ? format.fontSize + 'pt' : '',
    'font-weight':format.bold === undefined ? '' : format.bold ? 'bold' : 'normal',
    'font-style':format.italic === undefined ? '' : format.italic ? 'italic' : 'normal',
    'text-decoration-line':decoration || (format.underline === false || format.strike === false ? 'none' : ''),
    'text-align':format.align || '',
  };
}

export function applyChapterTitleStyle(element, format) {
  for (const [property,value] of Object.entries(chapterTitleCss(format))) element.style.setProperty(property,value);
}

export function manuscriptRunsFitProject(runs) {
  if (runs.length > MANUSCRIPT_RUN_LIMITS.segments) return false;
  let lastStyle, length = 0;
  for (const run of runs) {
    const style = runStyleKey(run);
    length = run.text.length + (style === lastStyle ? length : 0);
    if (length > MANUSCRIPT_RUN_LIMITS.text) return false;
    lastStyle = style;
  }
  return true;
}

export function defaultEditorSettings() {
  return { ...DEFAULT_EDITOR_SETTINGS };
}

export function isParagraphLineHeight(value) {
  return Number.isFinite(value) && value >= 1 && value <= 3;
}

/** Interpret an explicit CSS weight. Omission and relative weights still inherit. */
export function fontWeightOverride(value) {
  if (value === 'bold') return true;
  if (value === 'normal') return false;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 1 && numeric <= 1000 ? numeric >= 600 : undefined;
}

// Older default-width projects follow their page format; keep custom widths exact.
export function textWidthMode(settings = {}) {
  if (settings.textWidthMode === 'auto' || settings.textWidthMode === 'manual') return settings.textWidthMode;
  return settings.textWidth === undefined || settings.textWidth === 120 ? 'auto' : 'manual';
}

export function runStyleKey(run = {}) {
  return JSON.stringify([
    typeof run.bold === 'boolean' ? run.bold : null,
    !!run.italic,
    !!run.underline,
    !!run.strike,
    run.script === 'super' || run.script === 'sub' ? run.script : '',
    fonts.includes(run.fontFamily) ? run.fontFamily : '',
    typeof run.fontSize === 'number' && Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72
      ? run.fontSize
      : '',
  ]);
}

export function styleRun(run = {}, text) {
  return {
    text: text === undefined ? run.text : text,
    ...(typeof run.bold === 'boolean' ? { bold: run.bold } : {}),
    ...(run.italic === true ? { italic: true } : {}),
    ...(run.underline === true ? { underline: true } : {}),
    ...(run.strike === true ? { strike: true } : {}),
    ...(run.script === 'super' || run.script === 'sub' ? { script: run.script } : {}),
    ...(fonts.includes(run.fontFamily) ? { fontFamily: run.fontFamily } : {}),
    ...(typeof run.fontSize === 'number' && Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72
      ? { fontSize: run.fontSize }
      : {}),
  };
}

export function blockTag(block = {}) {
  if (Number.isInteger(block.heading) && block.heading >= 2 && block.heading <= 6) return `h${block.heading}`;
  return block.kind === 'quote' ? 'blockquote' : 'p';
}

// Keep list markers out of manuscript runs. The optional paragraph fields are
// a start on a run's first item, and a format repeated on every ordered item.
export const MAX_LIST_START = 2 ** 31 - 1;
export const LIST_TYPES = Object.freeze({ upperRoman: 'I', lowerRoman: 'i', upperLetter: 'A', lowerLetter: 'a' });
export const LIST_FORMATS = Object.freeze(Object.keys(LIST_TYPES));

export function parseListStart(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const start = Number(value);
  return start <= MAX_LIST_START ? start : undefined;
}

export function orderedListProperties(block) {
  if (block?.list !== 'number') return {};
  const { listStart, listFormat } = block;
  return {
    ...(Number.isInteger(listStart) && listStart >= 0 && listStart <= MAX_LIST_START ? { listStart } : {}),
    ...(LIST_FORMATS.includes(listFormat) ? { listFormat } : {}),
  };
}

export function withoutList({ list, listLevel, listStart, listFormat, ...block }) {
  return block;
}

/**
 * Turn the stored flat block sequence into paragraphs and nested list nodes.
 * List markers are presentation data; this function never changes run text.
 * Attach a skipped level to the nearest actual parent. Renderers keep its
 * absolute depth without fabricating missing intermediate paragraphs.
 */
export function blockFlow(blocks = []) {
  const flow = [];
  let lastItems = [];

  for (const block of Array.isArray(blocks) ? blocks : []) {
    const list = block?.list === 'bullet' || block?.list === 'number' ? block.list : null;
    if (!list) {
      flow.push({ type: 'block', block });
      lastItems = [];
      continue;
    }

    const level = Number.isInteger(block.listLevel) ? Math.max(0, Math.min(8, block.listLevel)) : 0;
    let parent = level - 1;
    while (parent >= 0 && !lastItems[parent]) parent--;
    const siblings = lastItems[parent]?.children ?? flow;
    const numbering = orderedListProperties(block);
    let listNode = siblings.at(-1);
    if (listNode?.type !== 'list' || listNode.level !== level || listNode.list !== list ||
        listNode.listFormat !== numbering.listFormat || numbering.listStart !== undefined) {
      listNode = { type: 'list', list, level, ...numbering, items: [] };
      siblings.push(listNode);
    }

    const item = { block, children: [] };
    listNode.items.push(item);
    lastItems.length = level + 1;
    lastItems[level] = item;
  }

  return flow;
}
