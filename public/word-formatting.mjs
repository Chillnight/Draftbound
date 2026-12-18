import { isParagraphLineHeight, runStyleKey, styleRun, withoutList } from './format-tools.mjs';

const paragraphKeys = ['align', 'indent', 'lineHeight', 'ruleBelow'];
const textOf = (block) => block.runs.map(run => run.text).join('');
const collapsed = (range) => range.start.index === range.end.index && range.start.offset === range.end.offset;

export function sliceRuns(runs, start, end = Infinity) {
  const output = [];
  let offset = 0;
  for (const run of runs) {
    const localStart = Math.max(0, start - offset), localEnd = Math.min(run.text.length, end - offset);
    if (localStart < localEnd) output.push({ ...run, text: run.text.slice(localStart, localEnd) });
    offset += run.text.length;
  }
  return output;
}

function normalizedRuns(runs) {
  const next = [];
  for (const run of runs) {
    if (!run.text) continue;
    const previous = next.at(-1);
    if (previous && runStyleKey(previous) === runStyleKey(run)) previous.text += run.text;
    else next.push({ ...run });
  }
  return next.length ? next : [{ text: '' }];
}

function runAttributes(run) {
  const { text, ...attributes } = styleRun(run);
  return attributes;
}

export function captureFormatting(blocks, range, caretStyle) {
  let paragraph = blocks[range.start.index];
  let run = caretStyle;
  if (!collapsed(range)) {
    run = undefined;
    for (let index = range.start.index; index <= range.end.index; index++) {
      const start = index === range.start.index ? range.start.offset : 0;
      const end = index === range.end.index ? range.end.offset : Infinity;
      const selected = sliceRuns(blocks[index].runs, start, end);
      if (selected.length) {
        paragraph = blocks[index];
        run = selected[0];
        break;
      }
    }
  }
  return { character: runAttributes(run || {}), paragraph: Object.fromEntries(paragraphKeys
    .filter(key => paragraph[key] !== undefined).map(key => [key, paragraph[key]])) };
}

function touchedEnd(range) {
  return range.end.offset === 0 && range.end.index > range.start.index ? range.end.index - 1 : range.end.index;
}

export function toggleParagraphRule(blocks, range) {
  const first = range.start.index, last = touchedEnd(range);
  const clear = blocks.slice(first, last + 1).every(block => block.ruleBelow === true);
  return blocks.map((block, index) => {
    if (index < first || index > last) return block;
    if (!clear) return block.ruleBelow === true ? block : { ...block, ruleBelow: true };
    const { ruleBelow, ...remaining } = block;
    return remaining;
  });
}

/** Move selected list subtrees together so Blink cannot merge a child into its parent. */
export function indentFormattedList(blocks, range, command) {
  const next = blocks.slice(), direction = command === 'indent' ? 1 : -1;
  const last = touchedEnd(range);
  for (let index = range.start.index; index <= last; index++) {
    const block = blocks[index];
    if (!block.list) {
      // Native Chromium indent uses 40 CSS px in a prose paragraph.
      const indent = Math.min(50,Math.max(0,Math.round(((block.indent || 0) + direction * 40 * 25.4 / 96) * 1000) / 1000));
      next[index] = { ...block, indent };
      if (!indent) delete next[index].indent;
      continue;
    }
    const level = block.listLevel || 0;
    let end = index + 1;
    while (end < blocks.length && blocks[end].list && (blocks[end].listLevel || 0) > level) end++;
    if (direction < 0 || blocks.slice(index,end).every(row => (row.listLevel || 0) < 8)) {
      for (let at = index; at < end; at++) {
        const row = blocks[at], newLevel = (row.listLevel || 0) + direction;
        next[at] = { ...row };
        if (newLevel > 0) next[at].listLevel = newLevel;
        else delete next[at].listLevel;
        if (newLevel < 0) next[at] = withoutList(row);
      }
    }
    index = end - 1;
  }
  return next;
}

export function setParagraphSpacing(blocks, range, value) {
  if (!isParagraphLineHeight(value)) return null;
  const last = touchedEnd(range);
  return blocks.map((block, index) => index >= range.start.index && index <= last && block.lineHeight !== value
    ? { ...block, lineHeight: value } : block);
}

export function applyFormattingStamp(blocks, range, stamp) {
  const last = touchedEnd(range);
  return blocks.map((block, index) => {
    if (index < range.start.index || index > last) return block;
    const next = { ...block };
    for (const key of paragraphKeys) {
      if (stamp.paragraph[key] === undefined) delete next[key];
      else next[key] = stamp.paragraph[key];
    }
    if (!collapsed(range)) {
      const start = index === range.start.index ? range.start.offset : 0;
      const end = index === range.end.index ? range.end.offset : Infinity;
      const selected = sliceRuns(block.runs, start, end);
      if (selected.length) next.runs = normalizedRuns([...sliceRuns(block.runs, 0, start),
        { ...stamp.character, text: selected.map(run => run.text).join('') }, ...sliceRuns(block.runs, end)]);
    }
    return next;
  });
}

const cased = /\p{Cased}/u;
function convertedWord(word, mode, locale) {
  if (mode === 'upper') return word.toLocaleUpperCase(locale);
  const lower = word.toLocaleLowerCase(locale);
  return mode === 'title' ? lower.replace(cased, (first) => first.toLocaleUpperCase(locale)) : lower;
}

function cyclePlan(source, words, locale) {
  const segments = [...words.segment(source)];
  const transform = (mode) => segments.map(({segment,isWordLike}) =>
    isWordLike ? convertedWord(segment, mode, locale) : segment).join('');
  const lower = transform('lower'), upper = transform('upper'), title = transform('title');
  if (lower === upper) return null;
  const mode = source === upper ? 'lower' : source === title ? 'upper' : source === lower ? 'title' : 'lower';
  const output = mode === 'lower' ? lower : mode === 'upper' ? upper : title;
  if (source === output) return null;
  // The whole token supplies contextual letters such as final sigma. Each source
  // scalar contributes its converted UTF-16 width under the supported project locales.
  const offsets = new Uint32Array(source.length + 1);
  let inputIndex = 0, outputIndex = 0;
  for (const {segment,isWordLike} of segments) {
    let firstCased = true;
    for (const scalar of segment) {
      let converted = scalar;
      if (isWordLike) {
        const letterMode = mode === 'title' ? (firstCased && cased.test(scalar) ? 'title' : 'lower') : mode;
        if (scalar.charCodeAt(0) > 127 && cased.test(scalar)) converted = convertedWord(scalar, letterMode, locale);
        if (cased.test(scalar)) firstCased = false;
      }
      for (let index = 1; index < scalar.length; index++) offsets[inputIndex + index] = outputIndex + Math.min(index, converted.length);
      inputIndex += scalar.length;
      outputIndex += converted.length;
      offsets[inputIndex] = outputIndex;
    }
  }
  return outputIndex === output.length ? { output, offsets } : null;
}

export function cycleSelectionCase(blocks, selection, locale = 'de-AT') {
  const words = new Intl.Segmenter(locale, { granularity: 'word' });
  const wasCaret = collapsed(selection);
  let { start, end } = selection;
  if (wasCaret) {
    const segments = words.segment(textOf(blocks[start.index]));
    let word = segments.containing(start.offset);
    if (!word?.isWordLike && start.offset > 0) word = segments.containing(start.offset - 1);
    if (!word?.isWordLike) return null;
    start = { index: start.index, offset: word.index };
    end = { index: start.index, offset: word.index + word.segment.length };
  }
  const portions = [];
  for (let index = start.index; index <= end.index; index++) {
    const from = index === start.index ? start.offset : 0;
    const to = index === end.index ? end.offset : Infinity;
    portions.push(sliceRuns(blocks[index].runs, from, to));
  }
  const source = portions.map(runs => runs.map(run => run.text).join('')).join('\n\n');
  const plan = cyclePlan(source, words, locale);
  if (!plan) return null;
  const next = blocks.slice();
  let cursor = 0, endOffset = end.offset;
  for (const [partIndex, runs] of portions.entries()) {
    const index = start.index + partIndex, block = blocks[index], from = partIndex === 0 ? start.offset : 0;
    const to = index === end.index ? end.offset : Infinity;
    const partStart = cursor;
    const replaced = runs.map(run => {
      const left = plan.offsets[cursor];
      cursor += run.text.length;
      return { ...run, text: plan.output.slice(left, plan.offsets[cursor]) };
    });
    if (index === end.index) endOffset = from + plan.offsets[cursor] - plan.offsets[partStart];
    if (replaced.some((run, runIndex) => run.text !== runs[runIndex].text)) {
      next[index] = { ...block, runs: normalizedRuns([...sliceRuns(block.runs, 0, from), ...replaced, ...sliceRuns(block.runs, to)]) };
    }
    cursor += 2;
  }
  const caret = wasCaret ? { index:start.index, offset:start.offset + plan.offsets[selection.start.offset - start.offset] } : undefined;
  return { blocks: next, range: caret ? {start:caret,end:caret} : {start,end:{index:end.index,offset:endOffset}} };
}
