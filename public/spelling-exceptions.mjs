import { stripWordFormatCharacters } from '../language-engine/lexicons.mjs';

const WORD_LIST_BY_KIND = Object.freeze({
  spelling: 'ignoredSpellingWords',
  regional: 'ignoredRegionalWords',
});
const MAX_PROJECT_WORDS = 10000;
const MAX_APPROVED_NAME_PAIRS = 10000;
const MAX_WORD_LENGTH = 100;
const MAX_REBASE_TEXT_LENGTH = 2_000_000;
const CONTEXT_LENGTH = 40;
const WORD_POINT = /[\p{L}\p{M}]/u;
const SPELLING_JOINER = /[’'\-]/u;

export function exactWord(value) {
  return typeof value === 'string' && value ? value.normalize('NFC') : '';
}

export function projectIgnoredWordSet(owner, kind) {
  const key = WORD_LIST_BY_KIND[kind];
  if (!key) return new Set();
  const values = owner?.languageSettings?.[key];
  return new Set((Array.isArray(values) ? values : []).map(exactWord).filter(Boolean));
}

/** Mutates only the supplied real project owner. Returns true only for a persisted change. */
export function addProjectIgnoredWord(owner, kind, value) {
  const key = WORD_LIST_BY_KIND[kind],
    word = exactWord(value);
  if (!owner || !key || !word || word.length > MAX_WORD_LENGTH) return false;
  owner.languageSettings ??= {};
  const current = owner.languageSettings[key];
  const values = Array.isArray(current) ? current : [];
  if (values.some((item) => exactWord(item) === word) || values.length >= MAX_PROJECT_WORDS) return false;
  values.push(word);
  owner.languageSettings[key] = values;
  return true;
}

/** Adds an NFC-normalized, bounded name pair to the real project owner. */
export function addApprovedNamePair(owner, firstValue, secondValue) {
  const first = exactWord(firstValue),
    second = exactWord(secondValue);
  if (
    !owner ||
    !first ||
    !second ||
    first === second ||
    first.length > MAX_WORD_LENGTH ||
    second.length > MAX_WORD_LENGTH
  )
    return false;
  const pairs = owner.approvedNamePairs;
  const current = Array.isArray(pairs) ? pairs : [];
  if (current.length >= MAX_APPROVED_NAME_PAIRS) return false;
  const key = (pair) =>
    Array.isArray(pair) && pair.length === 2 && pair.every((value) => typeof value === 'string')
      ? JSON.stringify([...pair.map(exactWord)].sort())
      : '';
  const candidate = [first, second],
    candidateKey = key(candidate);
  if (current.some((pair) => key(pair) === candidateKey)) return false;
  current.push(candidate);
  owner.approvedNamePairs = current;
  return true;
}

export function regionalRangesFromCandidates(text, candidateRanges, regionalHints, excludedWords = []) {
  if (
    typeof text !== 'string' ||
    !candidateRanges ||
    !Number.isSafeInteger(candidateRanges.count) ||
    candidateRanges.count < 0 ||
    !candidateRanges.starts ||
    !candidateRanges.ends ||
    !Array.isArray(regionalHints)
  )
    return { count: 0, starts: [], ends: [], hints: [] };
  const excluded = new Set(excludedWords.map(exactWord).filter(Boolean));
  const byWord = new Map();
  for (const row of regionalHints) {
    const word = exactWord(row?.word);
    if (!word || excluded.has(word)) continue;
    const regions = [
      ...new Set(
        (Array.isArray(row.regions) ? row.regions : []).filter(
          (value) => typeof value === 'string' && value.length <= 12
        )
      ),
    ];
    if (!regions.length) continue;
    // W6-Nacharbeit-2 (A2): kind 'rare-word' = valid but rare word next to a much more frequent one (advisory hint);
    // without kind the hint is a regional variant, which wins over a rare-word hint of the same word.
    const rare = row?.kind === 'rare-word';
    const prior = byWord.get(word);
    if (prior) {
      prior.regions = [...new Set([...prior.regions, ...regions])];
      if (!prior.preferred && typeof row.preferred === 'string' && row.preferred)
        prior.preferred = exactWord(row.preferred);
      if (!rare) delete prior.kind;
    } else {
      byWord.set(word, {
        word,
        regions,
        ...(typeof row.preferred === 'string' && row.preferred ? { preferred: exactWord(row.preferred) } : {}),
        ...(rare ? { kind: 'rare-word' } : {}),
      });
    }
  }
  const starts = [],
    ends = [],
    hints = [];
  for (let index = 0; index < candidateRanges.count; index++) {
    const start = candidateRanges.starts[index],
      end = candidateRanges.ends[index];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length)
      continue;
    const hint = byWord.get(exactWord(stripWordFormatCharacters(text.slice(start, end))));
    if (!hint) continue;
    starts.push(start);
    ends.push(end);
    hints.push(hint);
  }
  return { count: starts.length, starts, ends, hints };
}

export function onceIgnoreSpanKey(kind, start, end, word) {
  const normalized = exactWord(word);
  return kind && Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && normalized
    ? `${kind}\u0000${start}\u0000${end}\u0000${normalized}`
    : '';
}

export function filterOffsetsByExceptions(offsets, text, ignoredWords = [], onceSpans = []) {
  if (!offsets || typeof text !== 'string') return offsets;
  const ignored = ignoredWords instanceof Set ? ignoredWords : new Set(ignoredWords.map(exactWord).filter(Boolean));
  const once =
    onceSpans instanceof Set
      ? onceSpans
      : new Set(onceSpans.map((row) => onceIgnoreSpanKey(row?.kind, row?.start, row?.end, row?.word)).filter(Boolean));
  const starts = [],
    ends = [],
    hints = [];
  let changed = false;
  for (let index = 0; index < offsets.count; index++) {
    const start = offsets.starts[index],
      end = offsets.ends[index];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length) {
      changed = true;
      continue;
    }
    const word = text.slice(start, end),
      normalized = exactWord(word);
    if (
      ignored.has(normalized) ||
      once.has(onceIgnoreSpanKey(offsets.hints ? 'regional' : 'spelling', start, end, normalized))
    ) {
      changed = true;
      continue;
    }
    starts.push(start);
    ends.push(end);
    if (offsets.hints) hints.push(offsets.hints[index]);
  }
  if (!changed && starts.length === offsets.count) return offsets;
  return { ...offsets, count: starts.length, starts, ends, ...(offsets.hints ? { hints } : {}) };
}

export function createOnceIgnoreAnchor({ ownerIdentity, projectId, sceneId, start, end, word, text, kind }) {
  if (
    !ownerIdentity ||
    typeof projectId !== 'string' ||
    !projectId ||
    typeof sceneId !== 'string' ||
    !sceneId ||
    !['spelling', 'regional'].includes(kind) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    typeof text !== 'string' ||
    end > text.length
  )
    return undefined;
  const rawWord = text.slice(start, end);
  if (!rawWord || rawWord !== word || rawWord.length > MAX_WORD_LENGTH) return undefined;
  return {
    ownerIdentity,
    projectId,
    sceneId,
    start,
    end,
    kind,
    word: exactWord(rawWord),
    rawWord,
    prefix: text.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: text.slice(end, Math.min(text.length, end + CONTEXT_LENGTH)),
  };
}

function codePointBoundary(text, offset) {
  return !(
    offset > 0 &&
    offset < text.length &&
    text.charCodeAt(offset - 1) >= 0xd800 &&
    text.charCodeAt(offset - 1) <= 0xdbff &&
    text.charCodeAt(offset) >= 0xdc00 &&
    text.charCodeAt(offset) <= 0xdfff
  );
}

function tokenContinuesLeft(text, start) {
  const before = Array.from(text.slice(Math.max(0, start - 4), start));
  const last = before.at(-1) || '',
    prior = before.at(-2) || '';
  return WORD_POINT.test(last) || (SPELLING_JOINER.test(last) && WORD_POINT.test(prior));
}

function tokenContinuesRight(text, end) {
  const after = Array.from(text.slice(end, Math.min(text.length, end + 4)));
  const first = after[0] || '',
    next = after[1] || '';
  return WORD_POINT.test(first) || (SPELLING_JOINER.test(first) && WORD_POINT.test(next));
}

export function describeTextEdit(beforeText, afterText) {
  if (
    typeof beforeText !== 'string' ||
    typeof afterText !== 'string' ||
    beforeText.length > MAX_REBASE_TEXT_LENGTH ||
    afterText.length > MAX_REBASE_TEXT_LENGTH
  )
    return undefined;
  if (beforeText === afterText) return { start: 0, oldEnd: 0, newEnd: 0, delta: 0, unchanged: true };
  let start = 0;
  while (start < beforeText.length && start < afterText.length && beforeText[start] === afterText[start]) start++;
  let oldEnd = beforeText.length,
    newEnd = afterText.length;
  while (oldEnd > start && newEnd > start && beforeText[oldEnd - 1] === afterText[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  if (
    !codePointBoundary(beforeText, start) ||
    !codePointBoundary(afterText, start) ||
    !codePointBoundary(beforeText, oldEnd) ||
    !codePointBoundary(afterText, newEnd)
  )
    return undefined;
  return { start, oldEnd, newEnd, delta: newEnd - oldEnd, unchanged: false };
}

export function rebaseOnceIgnoreAnchors(anchors, { ownerIdentity, projectId, evidence } = {}) {
  const rebased = [];
  const hasSceneEdit =
    !!evidence &&
    typeof evidence.sceneId === 'string' &&
    typeof evidence.beforeText === 'string' &&
    typeof evidence.afterText === 'string';
  const change = hasSceneEdit ? describeTextEdit(evidence.beforeText, evidence.afterText) : undefined;
  for (const anchor of Array.isArray(anchors) ? anchors : []) {
    if (anchor?.ownerIdentity !== ownerIdentity || anchor?.projectId !== projectId) continue;
    if (!evidence || evidence.sceneId !== anchor.sceneId) {
      rebased.push(anchor);
      continue;
    }
    const { beforeText, afterText } = evidence;
    if (!hasSceneEdit || !change || beforeText.slice(anchor.start, anchor.end) !== anchor.rawWord) continue;
    let start = anchor.start,
      end = anchor.end;
    if (!change.unchanged) {
      if (change.oldEnd <= anchor.start) {
        start += change.delta;
        end += change.delta;
      } else if (change.start < anchor.end) continue;
    }
    if (
      start < 0 ||
      end > afterText.length ||
      afterText.slice(start, end) !== anchor.rawWord ||
      tokenContinuesLeft(afterText, start) ||
      tokenContinuesRight(afterText, end)
    )
      continue;
    rebased.push({
      ...anchor,
      start,
      end,
      prefix: afterText.slice(Math.max(0, start - CONTEXT_LENGTH), start),
      suffix: afterText.slice(end, Math.min(afterText.length, end + CONTEXT_LENGTH)),
    });
  }
  return rebased;
}
