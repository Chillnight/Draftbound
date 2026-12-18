const CHUNK_SIZE = 16_384;
const SEARCH_TASK_MS = 8;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const nonAscii = /[^\x00-\x7f]/u;
const wordCharacter = /[\p{L}\p{M}\p{N}]/u;
const wordJoiner = /[’'\u2010\u2011-]/u;
const wordFormat = /[\u00AD\u200B-\u200D\u2060\uFEFF]/u;
const variationSelector = /\p{Variation_Selector}/u;

function comparisonText(text, caseSensitive) {
  const cased = caseSensitive ? text : text.toLowerCase().replaceAll('ς', 'σ');
  return cased.replaceAll('\u00a0', ' ');
}

export function foldSearchText(text) {
  return comparisonText(text, false).normalize('NFC');
}

function accentFold(text) {
  if (!nonAscii.test(text)) return text;
  return text.normalize('NFD').replace(/((?=\p{L})\p{Script=Latin})(\p{M}+)/gu, (_, letter, marks) =>
    letter + marks.replace(/\p{M}/gu, (mark) => variationSelector.test(mark) ? mark : '')
  ).normalize('NFC');
}

function matchesGraphemeBoundary(text, offset, segments) {
  if (offset === 0 || offset === text.length) return true;
  const before = text.charCodeAt(offset - 1), after = text.charCodeAt(offset);
  if (before < 128 && after < 128) return before !== 13 || after !== 10;
  return (segments ?? segmenter.segment(text)).containing(offset)?.index === offset;
}

export function hasSearchGraphemeRange(text, start, end) {
  return typeof text === 'string' && Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && start < end && end <= text.length &&
    matchesGraphemeBoundary(text, start) && matchesGraphemeBoundary(text, end);
}

// Composition can reorder accents as well as combine them. Equal decomposed
// characters keep their order, so each can be traced back to its source range.
function mapChangedChunk(chunk, folded, sourceStart, output, starts, ends, caseSensitive) {
  const origins = new Map();
  let source = sourceStart;
  for (const character of chunk) {
    const range = { start: source, end: source + character.length };
    for (const part of comparisonText(character, caseSensitive).normalize('NFD')) {
      if (!origins.has(part)) origins.set(part, { ranges: [], next: 0 });
      origins.get(part).ranges.push(range);
    }
    source = range.end;
  }
  for (const character of folded) {
    let first = Infinity;
    let last = 0;
    for (const part of character.normalize('NFD')) {
      const origin = origins.get(part);
      const range = origin.ranges[origin.next++];
      first = Math.min(first, range.start);
      last = Math.max(last, range.end);
    }
    starts.fill(first, output, output + character.length);
    ends.fill(last, output, output + character.length);
    output += character.length;
  }
}

function canonicalOffsets(text, length, caseSensitive) {
  const starts = new Uint32Array(length);
  const ends = new Uint32Array(length);
  let source = 0;
  let output = 0;
  function copyUntil(end) {
    while (source < end) {
      starts[output] = source++;
      ends[output++] = source;
    }
  }
  // A following ASCII character starts a new normalization sequence. Include
  // the ASCII base immediately before non-ASCII text (e.g. a + diaeresis).
  for (const match of text.matchAll(/[\x00-\x7f]?[^\x00-\x7f]+/gu)) {
    const chunk = match[0];
    const lower = comparisonText(chunk, caseSensitive);
    const folded = lower.normalize('NFC');
    if (lower.length === chunk.length && folded === lower) continue;
    copyUntil(match.index);
    mapChangedChunk(chunk, folded, source, output, starts, ends, caseSensitive);
    source += chunk.length;
    output += folded.length;
  }
  copyUntil(text.length);
  return { starts, ends };
}

function originalInterval(start, end, offsets) {
  if (!offsets) return [start, end];
  let first = offsets.starts[start];
  let last = offsets.ends[start];
  for (let index = start + 1; index < end; index++) {
    first = Math.min(first, offsets.starts[index]);
    last = Math.max(last, offsets.ends[index]);
  }
  return [first, last];
}

function accentOffsets(text, length, caseSensitive) {
  const starts = new Uint32Array(length), ends = new Uint32Array(length);
  const interior = new Uint8Array(length + 1);
  let output = 0;
  for (const { segment, index } of segmenter.segment(text)) {
    const compared = comparisonText(segment, caseSensitive);
    const canonical = compared.normalize('NFC');
    const folded = accentFold(canonical);
    if (folded !== canonical) {
      starts.fill(index, output, output + folded.length);
      ends.fill(index + segment.length, output, output + folded.length);
      interior.fill(1, output + 1, output + folded.length);
    } else {
      const offsets = compared.length !== segment.length || compared !== canonical
        ? canonicalOffsets(segment, canonical.length, caseSensitive) : undefined;
      for (let unit = 0; unit < folded.length; unit++) {
        starts[output + unit] = index + (offsets ? offsets.starts[unit] : unit);
        ends[output + unit] = index + (offsets ? offsets.ends[unit] : unit + 1);
      }
    }
    output += folded.length;
  }
  return { starts, ends, interior };
}

function projectChunk(text, start, end, options) {
  const source = text.slice(start, end);
  // Compose before changing case so a canonical spelling such as I + dot
  // retains the same source coverage as a single capital dotted I.
  const spelling = source.normalize('NFC');
  const compared = comparisonText(spelling, options.caseSensitive);
  const canonical = compared.normalize('NFC');
  const folded = options.ignoreAccents ? accentFold(canonical) : canonical;
  const needsProjectionCoverage = spelling !== source || compared !== canonical;
  let offsets, spellingOffsets, foldedSegments, comparisonOffsets;
  function prepareOffsets() {
    if (offsets !== undefined) return;
    if (folded !== canonical) offsets = accentOffsets(spelling, folded.length, options.caseSensitive);
    else if (compared.length !== spelling.length || compared !== canonical)
      offsets = canonicalOffsets(spelling, folded.length, options.caseSensitive);
    else offsets = null;
    spellingOffsets = spelling !== source ? canonicalOffsets(source, spelling.length, true) : null;
  }
  function originalUnit(index) {
    const [first, last] = originalInterval(index, index + 1, offsets);
    const [sourceStart, sourceEnd] = originalInterval(first, last, spellingOffsets);
    return [start + sourceStart, start + sourceEnd];
  }
  function sameLowercaseOrigin(first, second) {
    if (options.caseSensitive || options.ignoreAccents) return false;
    comparisonOffsets ??= canonicalOffsets(spelling, canonical.length, false);
    const [firstStart, firstEnd] = originalInterval(first, first + 1, comparisonOffsets);
    const [secondStart, secondEnd] = originalInterval(second, second + 1, comparisonOffsets);
    return firstStart === secondStart && firstEnd === secondEnd;
  }
  return {
    folded,
    original(from, to) {
      prepareOffsets();
      if (offsets?.interior?.[from] || offsets?.interior?.[to]) return null;
      const [first, last] = originalInterval(from, to, offsets);
      const [sourceStart, sourceEnd] = originalInterval(first, last, spellingOffsets);
      return [start + sourceStart, start + sourceEnd];
    },
    coversAllMatchedSource(from, to, interval) {
      if (!needsProjectionCoverage) return true;
      prepareOffsets();
      foldedSegments ??= segmenter.segment(folded);
      if (matchesGraphemeBoundary(folded, from, foldedSegments) &&
        matchesGraphemeBoundary(folded, to, foldedSegments)) return true;
      const firstMatched = originalUnit(from);
      const lastMatched = originalUnit(to - 1);
      const hasUnmatchedSourceUnit = (index, edgeIndex, edge) => {
        const [unitStart, unitEnd] = originalUnit(index);
        return unitStart >= interval[0] && unitEnd <= interval[1] &&
          !(unitStart === edge[0] && unitEnd === edge[1] && sameLowercaseOrigin(index, edgeIndex));
      };
      const firstSegment = foldedSegments.containing(from);
      if (firstSegment && firstSegment.index < from) {
        for (let index = firstSegment.index; index < from; index++) {
          if (hasUnmatchedSourceUnit(index, from, firstMatched)) return false;
        }
      }
      const lastSegment = foldedSegments.containing(to - 1);
      const lastSegmentEnd = lastSegment.index + lastSegment.segment.length;
      for (let index = to; index < lastSegmentEnd; index++) {
        if (hasUnmatchedSourceUnit(index, to - 1, lastMatched)) return false;
      }
      return true;
    },
  };
}

function previousCharacter(text, offset) {
  if (!offset) return '';
  const trail = text.charCodeAt(offset - 1);
  const lead = text.charCodeAt(offset - 2);
  return text.slice(offset - (trail >= 0xdc00 && trail <= 0xdfff && lead >= 0xd800 && lead <= 0xdbff ? 2 : 1), offset);
}

function nextCharacter(text, offset) {
  return offset < text.length ? String.fromCodePoint(text.codePointAt(offset)) : '';
}

function canonicalEdgeCharacter(text, offset, side, getSegments) {
  if (side === 'left') {
    if (!offset) return '';
    const raw = previousCharacter(text, offset);
    if (raw.length === 1 && raw.charCodeAt(0) < 0x80) return raw;
    const segment = getSegments().containing(offset - 1);
    const canonical = segment?.segment.slice(0, offset - segment.index).normalize('NFC') ?? '';
    return previousCharacter(canonical, canonical.length);
  }
  if (offset >= text.length) return '';
  const raw = nextCharacter(text, offset);
  if (raw.length === 1 && raw.charCodeAt(0) < 0x80) return raw;
  const segment = getSegments().containing(offset);
  const canonical = segment?.segment.slice(offset - segment.index).normalize('NFC') ?? '';
  return nextCharacter(canonical, 0);
}

function wordContinuesAcross(text, offset, getSegments) {
  let leftRaw = previousCharacter(text, offset), rightRaw = nextCharacter(text, offset);
  let left = canonicalEdgeCharacter(text, offset, 'left', getSegments);
  let right = canonicalEdgeCharacter(text, offset, 'right', getSegments);
  if (wordCharacter.test(left)) {
    if (wordJoiner.test(rightRaw)) {
      const nextOffset = offset + rightRaw.length;
      right = canonicalEdgeCharacter(text, nextOffset, 'right', getSegments);
    }
    else {
      let index = offset, skippedFormat = false;
      while (wordFormat.test(rightRaw)) {
        index += rightRaw.length;
        rightRaw = nextCharacter(text, index);
        skippedFormat = true;
      }
      if (skippedFormat) right = canonicalEdgeCharacter(text, index, 'right', getSegments);
    }
  } else if (wordCharacter.test(right)) {
    if (wordJoiner.test(leftRaw)) {
      const previousOffset = offset - leftRaw.length;
      left = canonicalEdgeCharacter(text, previousOffset, 'left', getSegments);
    }
    else {
      let index = offset, skippedFormat = false;
      while (wordFormat.test(leftRaw)) {
        index -= leftRaw.length;
        leftRaw = previousCharacter(text, index);
        skippedFormat = true;
      }
      if (skippedFormat) left = canonicalEdgeCharacter(text, index, 'left', getSegments);
    }
  }
  return wordCharacter.test(left) && wordCharacter.test(right);
}

function isWholeSearchWordRange(text, start, end, getSegments) {
  const matched = text.slice(start, end);
  return (wordCharacter.test(matched) || wordCharacter.test(matched.normalize('NFC'))) &&
    !wordContinuesAcross(text, start, getSegments) && !wordContinuesAcross(text, end, getSegments);
}

export function isWholeSearchWord(text, start, end, segments) {
  let cachedSegments = segments;
  const getSegments = () => cachedSegments ??= segmenter.segment(text);
  return isWholeSearchWordRange(text, start, end, getSegments);
}

export function createWholeSearchWordTest(text) {
  let segments;
  const getSegments = () => segments ??= segmenter.segment(text);
  return (start, end) => isWholeSearchWordRange(text, start, end, getSegments);
}

/** Project literals using independent case and Latin-accent options. */
export function prepareSearchQuery(query, { caseSensitive = false, ignoreAccents = false } = {}) {
  if (typeof query !== 'string') return '';
  const canonical = comparisonText(query.normalize('NFC'), caseSensitive).normalize('NFC');
  return ignoreAccents ? accentFold(canonical) : canonical;
}

/**
 * Iterate exact original UTF-16 matches, with null checkpoints between bounded
 * chunks. An overlap in comparison coordinates joins matches across chunks.
 */
export function* scanSearchRanges(text, target, options = {}) {
  if (typeof text !== 'string' || !target || (options.wholeWord && !wordCharacter.test(target))) return;
  const segments = segmenter.segment(text);
  const safe = options.graphemeSafe !== false;
  let projectedEnd = 0, next = 0, carry = '', previousEnd = 0;
  let chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + CHUNK_SIZE);
    if (!matchesGraphemeBoundary(text, end, segments)) {
      const segment = segments.containing(end);
      end = segment.index > start ? segment.index : segment.index + segment.segment.length;
    }
    const chunk = projectChunk(text, start, end, options);
    chunk.projectedStart = projectedEnd;
    chunks.push(chunk);
    const windowStart = projectedEnd - carry.length;
    const haystack = carry + chunk.folded;
    projectedEnd += chunk.folded.length;
    for (let at = haystack.indexOf(target, next - windowStart); at !== -1;
      at = haystack.indexOf(target, next - windowStart)) {
      const from = windowStart + at, to = from + target.length;
      let first = Infinity, last = 0, valid = true;
      for (const part of chunks) {
        const low = Math.max(0, from - part.projectedStart);
        const high = Math.min(part.folded.length, to - part.projectedStart);
        if (low >= high) continue;
        const interval = part.original(low, high);
        const aligned = interval && (!safe ||
          (matchesGraphemeBoundary(text, interval[0], segments) && matchesGraphemeBoundary(text, interval[1], segments)));
        if (!aligned || (safe && !part.coversAllMatchedSource(low, high, interval))) {
          valid = false;
          break;
        }
        first = Math.min(first, interval[0]);
        last = Math.max(last, interval[1]);
      }
      if (valid && first >= previousEnd && (!options.wholeWord || isWholeSearchWord(text, first, last, segments))) {
        yield [first, last];
        next = to;
        previousEnd = last;
      } else next = from + 1;
    }
    next = Math.max(next, projectedEnd - target.length + 1);
    const overlap = Math.min(haystack.length, projectedEnd - next);
    carry = overlap > 0 ? haystack.slice(-overlap) : '';
    chunks = overlap > 0
      ? chunks.filter((part) => part.projectedStart + part.folded.length > projectedEnd - overlap) : [];
    start = end;
    yield null;
  }
}

/** Preserve the existing case-insensitive match and cached text contract by default. */
export function findTextMatches(text, query, options = {}) {
  if (typeof text !== 'string' || typeof query !== 'string' || !query.length) return [];
  const { foldedText, limit = Infinity, caseSensitive, ignoreAccents, wholeWord, graphemeSafe } = options;
  const matches = [];
  if (!(limit > 0)) return matches;
  if (caseSensitive || ignoreAccents || wholeWord || graphemeSafe) {
    for (const range of scanSearchRanges(text, prepareSearchQuery(query, options), options)) {
      if (!range) continue;
      matches.push({ start: range[0], end: range[1] });
      if (matches.length >= limit) break;
    }
    return matches;
  }
  const target = foldSearchText(query);
  const compared = comparisonText(text, false);
  const haystack = foldedText ?? compared.normalize('NFC');
  let offsets;
  for (let start = haystack.indexOf(target); start !== -1; start = haystack.indexOf(target, start + target.length)) {
    if (offsets === undefined) {
      offsets = compared.length !== text.length || haystack !== compared
        ? canonicalOffsets(text, haystack.length, false) : null;
    }
    const [first, last] = originalInterval(start, start + target.length, offsets);
    matches.push({ start: first, end: last });
    if (matches.length >= limit) break;
  }
  return matches;
}

/** A growing buffer of packed UTF-16 pairs (or field/start/end triples). */
export class SearchOffsetBuffer {
  #data = new Uint32Array(256);
  length = 0;

  append(start, end, field) {
    if (this.#data.length - this.length < 3) {
      const expanded = new Uint32Array(this.#data.length * 2);
      expanded.set(this.#data);
      this.#data = expanded;
    }
    if (field !== undefined) this.#data[this.length++] = field;
    this.#data[this.length++] = start;
    this.#data[this.length++] = end;
  }

  at(index) {
    return this.#data[index];
  }

  finish() {
    return this.#data.slice(0, this.length);
  }
}

export function findSearchRanges(text, query, options = {}) {
  const locations = new SearchOffsetBuffer();
  for (const range of scanSearchRanges(text, prepareSearchQuery(query, options), options)) {
    if (range) locations.append(...range);
  }
  return locations.finish();
}

/** Give worker messages a task turn even when one scene holds the entire scan. */
export function createSearchTaskBudget(signal, ensureCurrent = () => {}) {
  let deadline = performance.now() + SEARCH_TASK_MS;
  return {
    check() {
      signal?.throwIfAborted();
      ensureCurrent();
    },
    due() {
      return performance.now() >= deadline;
    },
    async yield() {
      await new Promise((resume) => setTimeout(resume, 0));
      this.check();
      deadline = performance.now() + SEARCH_TASK_MS;
    },
  };
}

export async function findSearchRangesAsync(text, query, options = {}, { signal } = {}) {
  const locations = new SearchOffsetBuffer(), budget = createSearchTaskBudget(signal);
  budget.check();
  for (const range of scanSearchRanges(text, prepareSearchQuery(query, options), options)) {
    if (range) locations.append(...range);
    else if (budget.due()) await budget.yield();
  }
  budget.check();
  return locations.finish();
}
