import { mapFlatBlockToScene } from './project-tools.mjs';

export const MANUAL_REVIEW_EDIT_INTENT = 'manual-author-edit';
export const MAX_MANUAL_REVIEW_REPLACEMENT_LENGTH = 10000;

function blockText(block) {
  return Array.isArray(block?.runs) ? block.runs.map((run) => run?.text ?? '').join('') : undefined;
}

function isUtf16Boundary(text, offset) {
  if (offset <= 0 || offset >= text.length) return true;
  const before = text.charCodeAt(offset - 1),
    after = text.charCodeAt(offset);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

function isWellFormedUtf16(text) {
  for (let index = 0; index < text.length; index++) {
    const value = text.charCodeAt(index);
    if (value >= 0xd800 && value <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index++;
    } else if (value >= 0xdc00 && value <= 0xdfff) return false;
  }
  return true;
}

/** Validate an explicitly selected author edit without changing or restamping the finding. */
export function validateManualReviewEdit(issue, { replacement, intent, project } = {}) {
  if (intent !== MANUAL_REVIEW_EDIT_INTENT) return { ok: false, reason: 'manual-intent-required' };
  if (issue?.kind !== 'hint' || issue?.canApply !== false) return { ok: false, reason: 'not-advisory-hint' };

  const expected = issue.expected,
    sourceExpected = issue.sourceExpected,
    start = issue.start,
    end = issue.end,
    sceneStart = issue.sceneStartOffset,
    sceneEnd = issue.sceneEndOffset;
  if (
    typeof expected !== 'string' ||
    !expected.length ||
    expected.length > MAX_MANUAL_REVIEW_REPLACEMENT_LENGTH ||
    /[\r\n\u0000]/u.test(expected) ||
    !isWellFormedUtf16(expected) ||
    sourceExpected !== expected ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end - start !== expected.length ||
    !Number.isSafeInteger(sceneStart) ||
    !Number.isSafeInteger(sceneEnd) ||
    sceneStart < 0 ||
    sceneEnd - sceneStart !== expected.length
  )
    return { ok: false, reason: 'invalid-anchor' };

  if (
    typeof replacement !== 'string' ||
    replacement.length === 0 ||
    replacement.length > MAX_MANUAL_REVIEW_REPLACEMENT_LENGTH ||
    replacement === expected ||
    /[\r\n\u0000]/u.test(replacement) ||
    !isWellFormedUtf16(replacement)
  )
    return { ok: false, reason: 'invalid-replacement' };

  const chapter = project?.chapters?.find((item) => item.id === issue.chapterId),
    scene = chapter?.scenes?.find((item) => item.id === issue.sceneId),
    sceneBlockIndex = issue.sceneBlockIndex,
    flatBlockIndex = issue.blockIndex;
  if (
    !chapter ||
    !scene ||
    !Number.isSafeInteger(sceneBlockIndex) ||
    !Number.isSafeInteger(flatBlockIndex) ||
    sceneBlockIndex < 0 ||
    flatBlockIndex < 0
  )
    return { ok: false, reason: 'stale-identity' };

  const mapping = mapFlatBlockToScene(chapter, flatBlockIndex),
    sceneBlock = scene.blocks?.[sceneBlockIndex],
    text = blockText(sceneBlock),
    flatText = blockText(chapter.blocks?.[flatBlockIndex]);
  if (
    !mapping ||
    mapping.isSeparator ||
    mapping.sceneId !== scene.id ||
    mapping.sceneBlockIndex !== sceneBlockIndex ||
    typeof text !== 'string' ||
    text !== flatText ||
    end > text.length ||
    text.slice(start, end) !== expected ||
    !isUtf16Boundary(text, start) ||
    !isUtf16Boundary(text, end)
  )
    return { ok: false, reason: 'span-text-changed' };

  if (
    (issue.contextBefore !== undefined &&
      (typeof issue.contextBefore !== 'string' ||
        text.slice(Math.max(0, start - 16), start) !== issue.contextBefore)) ||
    (issue.contextAfter !== undefined &&
      (typeof issue.contextAfter !== 'string' || text.slice(end, end + 16) !== issue.contextAfter))
  )
    return { ok: false, reason: 'span-text-changed' };

  let sceneBlockStart = 0;
  for (let index = 0; index < sceneBlockIndex; index++) {
    const previous = blockText(scene.blocks[index]);
    if (typeof previous !== 'string') return { ok: false, reason: 'invalid-anchor' };
    sceneBlockStart += previous.length + 2;
  }
  const sceneText = scene.blocks.map(blockText).join('\n\n');
  if (
    sceneStart !== sceneBlockStart + start ||
    sceneEnd !== sceneBlockStart + end ||
    sceneText.slice(sceneStart, sceneEnd) !== expected ||
    !isUtf16Boundary(sceneText, sceneStart) ||
    !isUtf16Boundary(sceneText, sceneEnd)
  )
    return { ok: false, reason: 'invalid-anchor' };

  return { ok: true, chapter, scene, sceneBlock, text };
}
