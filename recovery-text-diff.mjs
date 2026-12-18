// Bounded, read-only line comparison for saved and recovered manuscript text.

const MAX_INPUT_CHARS = 4_000_000;
const MAX_INPUT_LINES = 4_000;
const MAX_GAP_LINES = 128;
const MAX_GAP_CELLS = 16_384;
const MAX_HUNKS = 40;
const MAX_ROW_CHARS = 1_200;
const INLINE_CONTEXT_CHARS = 180;
const INLINE_CHANGE_CHARS = 800;

function codePointWidthAt(text, index) {
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return 2;
  }
  return 1;
}

function codePointStartBefore(text, end) {
  const index = end - 1;
  const code = text.charCodeAt(index);
  if (code >= 0xdc00 && code <= 0xdfff && index > 0) {
    const previous = text.charCodeAt(index - 1);
    if (previous >= 0xd800 && previous <= 0xdbff) return index - 1;
  }
  return index;
}

function safePrefixEnd(text, start, maxChars) {
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length && end > start) {
    const previous = text.charCodeAt(end - 1);
    const next = text.charCodeAt(end);
    if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1;
  }
  return end;
}

function safeSuffixStart(text, end, maxChars) {
  let start = Math.max(0, end - maxChars);
  if (start > 0 && start < end) {
    const current = text.charCodeAt(start);
    const previous = text.charCodeAt(start - 1);
    if (current >= 0xdc00 && current <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) start += 1;
  }
  return start;
}

function tokenize(text) {
  const lines = [];
  let offset = 0;
  let lineNumber = 1;
  let limited = false;

  while (offset < text.length) {
    if (lines.length >= MAX_INPUT_LINES || offset >= MAX_INPUT_CHARS) {
      limited = true;
      break;
    }
    const newline = text.indexOf('\n', offset);
    const end = newline < 0 ? text.length : newline + 1;
    if (end > MAX_INPUT_CHARS) {
      limited = true;
      break;
    }
    lines.push({ value: text.slice(offset, end), line: lineNumber });
    offset = end;
    lineNumber += 1;
  }

  return { lines, limited };
}

function commonEdges(before, after) {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length) {
    const beforeWidth = codePointWidthAt(before, prefix);
    const afterWidth = codePointWidthAt(after, prefix);
    if (beforeWidth !== afterWidth || before.codePointAt(prefix) !== after.codePointAt(prefix)) break;
    prefix += beforeWidth;
  }

  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > prefix && afterEnd > prefix) {
    const beforeStart = codePointStartBefore(before, beforeEnd);
    const afterStart = codePointStartBefore(after, afterEnd);
    if (beforeStart < prefix || afterStart < prefix || before.codePointAt(beforeStart) !== after.codePointAt(afterStart)) break;
    beforeEnd = beforeStart;
    afterEnd = afterStart;
  }

  return { prefix, beforeEnd, afterEnd };
}

function shortMiddle(text, maxChars) {
  if (text.length <= maxChars) return { text, shortened: false };
  const leftBudget = Math.floor((maxChars - 1) / 2);
  const rightBudget = maxChars - leftBudget - 1;
  const leftEnd = safePrefixEnd(text, 0, leftBudget);
  const rightStart = safeSuffixStart(text, text.length, rightBudget);
  return { text: `${text.slice(0, leftEnd)}…${text.slice(rightStart)}`, shortened: true };
}

function changedRow(beforeToken, afterToken) {
  const before = beforeToken.value;
  const after = afterToken.value;
  const edges = commonEdges(before, after);
  const prefixStart = safeSuffixStart(before, edges.prefix, INLINE_CONTEXT_CHARS);
  const prefixOmitted = prefixStart > 0;
  const suffixLimit = INLINE_CONTEXT_CHARS;
  const beforePrefix = before.slice(prefixStart, edges.prefix);
  const afterPrefix = after.slice(prefixStart, edges.prefix);
  const beforeMiddle = shortMiddle(before.slice(edges.prefix, edges.beforeEnd), INLINE_CHANGE_CHARS);
  const afterMiddle = shortMiddle(after.slice(edges.prefix, edges.afterEnd), INLINE_CHANGE_CHARS);
  const beforeSuffixEnd = safePrefixEnd(before, edges.beforeEnd, suffixLimit);
  const afterSuffixEnd = safePrefixEnd(after, edges.afterEnd, suffixLimit);
  const beforeSuffix = before.slice(edges.beforeEnd, beforeSuffixEnd);
  const afterSuffix = after.slice(edges.afterEnd, afterSuffixEnd);
  const suffixOmitted = beforeSuffixEnd < before.length || afterSuffixEnd < after.length;
  const segments = [];

  if (prefixOmitted) segments.push({ kind: 'equal', text: '…' });
  if (beforePrefix) segments.push({ kind: 'equal', text: beforePrefix });
  if (beforeMiddle.text) segments.push({ kind: 'removed', text: beforeMiddle.text });
  if (afterMiddle.text) segments.push({ kind: 'added', text: afterMiddle.text });
  if (beforeSuffix) segments.push({ kind: 'equal', text: beforeSuffix });
  if (suffixOmitted) segments.push({ kind: 'equal', text: '…' });

  const beforeText = segments.filter(segment => segment.kind !== 'added').map(segment => segment.text).join('');
  const afterText = segments.filter(segment => segment.kind !== 'removed').map(segment => segment.text).join('');
  return {
    before: beforeText,
    after: afterText,
    segments,
    excerptLimited: prefixOmitted || suffixOmitted || beforeMiddle.shortened || afterMiddle.shortened,
  };
}

function plainRowText(text) {
  if (text.length <= MAX_ROW_CHARS) return { text, shortened: false };
  const leftBudget = Math.floor((MAX_ROW_CHARS - 1) / 2);
  const rightBudget = MAX_ROW_CHARS - leftBudget - 1;
  const leftEnd = safePrefixEnd(text, 0, leftBudget);
  const rightStart = safeSuffixStart(text, text.length, rightBudget);
  return { text: `${text.slice(0, leftEnd)}…${text.slice(rightStart)}`, shortened: true };
}

function addedOrDeletedRow(kind, token) {
  const excerpt = plainRowText(token.value);
  const added = kind === 'added';
  const text = excerpt.text;
  return {
    kind,
    before: added ? '' : text,
    after: added ? text : '',
    beforeLine: added ? null : token.line,
    afterLine: added ? token.line : null,
    segments: text ? [{ kind: added ? 'added' : 'removed', text }] : [],
    excerptLimited: excerpt.shortened,
  };
}

function unchangedRows(left, right) {
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix].value === right[prefix].value) prefix += 1;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (leftEnd > prefix && rightEnd > prefix && left[leftEnd - 1].value === right[rightEnd - 1].value) {
    leftEnd -= 1;
    rightEnd -= 1;
  }
  return { prefix, leftEnd, rightEnd };
}

function diffGap(left, right) {
  const { prefix, leftEnd, rightEnd } = unchangedRows(left, right);
  const leftMiddle = left.slice(prefix, leftEnd);
  const rightMiddle = right.slice(prefix, rightEnd);
  const rows = [];
  let limited = false;

  if (leftMiddle.length === 0 || rightMiddle.length === 0) {
    for (const token of leftMiddle) rows.push(addedOrDeletedRow('deleted', token));
    for (const token of rightMiddle) rows.push(addedOrDeletedRow('added', token));
  } else if (leftMiddle.length <= MAX_GAP_LINES && rightMiddle.length <= MAX_GAP_LINES
    && leftMiddle.length * rightMiddle.length <= MAX_GAP_CELLS) {
    const columns = rightMiddle.length + 1;
    const table = new Uint16Array((leftMiddle.length + 1) * columns);
    for (let i = leftMiddle.length - 1; i >= 0; i -= 1) {
      for (let j = rightMiddle.length - 1; j >= 0; j -= 1) {
        const cell = i * columns + j;
        table[cell] = leftMiddle[i].value === rightMiddle[j].value
          ? table[(i + 1) * columns + j + 1] + 1
          : Math.max(table[(i + 1) * columns + j], table[cell + 1]);
      }
    }

    let leftIndex = 0;
    let rightIndex = 0;
    let deleted = [];
    let added = [];
    const flush = () => {
      const paired = Math.min(deleted.length, added.length);
      for (let index = 0; index < paired; index += 1) rows.push({ kind: 'changed', beforeToken: deleted[index], afterToken: added[index] });
      for (let index = paired; index < deleted.length; index += 1) rows.push(addedOrDeletedRow('deleted', deleted[index]));
      for (let index = paired; index < added.length; index += 1) rows.push(addedOrDeletedRow('added', added[index]));
      deleted = [];
      added = [];
    };

    while (leftIndex < leftMiddle.length && rightIndex < rightMiddle.length) {
      if (leftMiddle[leftIndex].value === rightMiddle[rightIndex].value) {
        flush();
        leftIndex += 1;
        rightIndex += 1;
      } else if (table[(leftIndex + 1) * columns + rightIndex] >= table[leftIndex * columns + rightIndex + 1]) {
        deleted.push(leftMiddle[leftIndex]);
        leftIndex += 1;
      } else {
        added.push(rightMiddle[rightIndex]);
        rightIndex += 1;
      }
    }
    while (leftIndex < leftMiddle.length) deleted.push(leftMiddle[leftIndex++]);
    while (rightIndex < rightMiddle.length) added.push(rightMiddle[rightIndex++]);
    flush();
  } else {
    // An ambiguous repeated-line block is omitted rather than guessed; counts remain lower bounds.
    limited = true;
  }

  return { rows, limited };
}

function uniqueAnchors(left, right) {
  const leftOccurrences = new Map();
  const rightOccurrences = new Map();
  for (let index = 0; index < left.length; index += 1) {
    const value = left[index].value;
    const occurrence = leftOccurrences.get(value);
    if (occurrence) occurrence.count += 1;
    else leftOccurrences.set(value, { index, count: 1 });
  }
  for (let index = 0; index < right.length; index += 1) {
    const value = right[index].value;
    const occurrence = rightOccurrences.get(value);
    if (occurrence) occurrence.count += 1;
    else rightOccurrences.set(value, { index, count: 1 });
  }

  const pairs = [];
  for (const [value, occurrence] of leftOccurrences) {
    const other = rightOccurrences.get(value);
    if (occurrence.count === 1 && other?.count === 1) pairs.push({ left: occurrence.index, right: other.index });
  }

  const tails = [];
  const tailPairIndexes = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  for (let index = 0; index < pairs.length; index += 1) {
    const value = pairs[index].right;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tails[middle] < value) low = middle + 1;
      else high = middle;
    }
    tails[low] = value;
    previous[index] = low > 0 ? tailPairIndexes[low - 1] : -1;
    tailPairIndexes[low] = index;
  }

  if (tailPairIndexes.length === 0) return [];
  const anchors = [];
  let index = tailPairIndexes[tailPairIndexes.length - 1];
  while (index >= 0) {
    anchors.push(pairs[index]);
    index = previous[index];
  }
  anchors.reverse();
  return anchors;
}

function makeScenePresenceRow(kind) {
  const added = kind === 'added';
  return {
    kind,
    before: '',
    after: '',
    beforeLine: added ? null : 1,
    afterLine: added ? 1 : null,
    segments: [],
    presenceOnly: true,
    excerptLimited: false,
  };
}

/**
 * Compare a saved scene with its recovered scene using bounded line matching.
 * `null` represents a missing scene; an empty string represents a present empty scene.
 *
 * @param {string|null} savedText
 * @param {string|null} recoveredText
 * @returns {{equal:boolean, limited:boolean, excerptLimited:boolean, counts:{added:number,deleted:number,changed:number}, hunks:Array<object>}}
 */
export function compareRecoveryText(savedText, recoveredText) {
  if (savedText !== null && typeof savedText !== 'string') throw new TypeError('savedText must be a string or null.');
  if (recoveredText !== null && typeof recoveredText !== 'string') throw new TypeError('recoveredText must be a string or null.');

  const equal = savedText === recoveredText;
  if (equal) return { equal: true, limited: false, excerptLimited: false, counts: { added: 0, deleted: 0, changed: 0 }, hunks: [] };

  let limited = false;
  let excerptLimited = false;
  let left;
  let right;
  if (savedText === null || recoveredText === null) {
    const present = savedText === null ? recoveredText : savedText;
    const tokenized = tokenize(present);
    limited = tokenized.limited;
    const rows = tokenized.lines.map(token => addedOrDeletedRow(savedText === null ? 'added' : 'deleted', token));
    if (present === '' && savedText !== recoveredText) rows.push(makeScenePresenceRow(savedText === null ? 'added' : 'deleted'));
    const counts = { added: 0, deleted: 0, changed: 0 };
    const hunks = [];
    for (const row of rows) {
      counts[row.kind] += 1;
      if (row.excerptLimited) excerptLimited = true;
      if (hunks.length < MAX_HUNKS) {
        const { excerptLimited: _excerptLimited, ...hunk } = row;
        hunks.push(hunk);
      } else limited = true;
    }
    return { equal: false, limited, excerptLimited, counts, hunks };
  }

  const tokenizedLeft = tokenize(savedText);
  const tokenizedRight = tokenize(recoveredText);
  left = tokenizedLeft.lines;
  right = tokenizedRight.lines;
  limited = tokenizedLeft.limited || tokenizedRight.limited;

  const anchors = uniqueAnchors(left, right);
  const counts = { added: 0, deleted: 0, changed: 0 };
  const hunks = [];
  let leftOffset = 0;
  let rightOffset = 0;

  const appendRows = rows => {
    for (const row of rows) {
      counts[row.kind] += 1;
      let hunk;
      if (row.kind === 'changed') {
        const inline = changedRow(row.beforeToken, row.afterToken);
        if (inline.excerptLimited) excerptLimited = true;
        hunk = {
          kind: 'changed',
          before: inline.before,
          after: inline.after,
          beforeLine: row.beforeToken.line,
          afterLine: row.afterToken.line,
          segments: inline.segments,
        };
      } else {
        const { excerptLimited: clipped, ...value } = row;
        if (clipped) excerptLimited = true;
        hunk = value;
      }
      if (hunks.length < MAX_HUNKS) hunks.push(hunk);
      else limited = true;
    }
  };

  for (const anchor of [...anchors, { left: left.length, right: right.length }]) {
    const gap = diffGap(left.slice(leftOffset, anchor.left), right.slice(rightOffset, anchor.right));
    if (gap.limited) limited = true;
    appendRows(gap.rows);
    leftOffset = anchor.left + 1;
    rightOffset = anchor.right + 1;
  }

  return { equal: false, limited, excerptLimited, counts, hunks };
}
