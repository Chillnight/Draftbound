import { runStyleKey, styleRun } from './format-tools.mjs';

function blockText(block) {
  return block.runs.map((run) => run.text).join('');
}

function sameStyle(a, b) {
  return runStyleKey(a) === runStyleKey(b);
}

function appendRun(runs, text, style) {
  if (!text) return;
  const run = styleRun(style, text);
  const previous = runs.at(-1);
  if (previous && sameStyle(previous, run)) previous.text += text;
  else runs.push(run);
}

/**
 * Smallest edit that turns `expected` into `replacement`: common prefix and suffix are kept, so formatting of unchanged
 * characters survives (e.g. "haben" -> "haben," only inserts the comma). Never splits a UTF-16 surrogate pair.
 */
export function minimalReplacement(expected, replacement) {
  let prefix = 0;
  while (prefix < expected.length && prefix < replacement.length && expected[prefix] === replacement[prefix]) prefix++;
  if (prefix > 0 && /[\uD800-\uDBFF]/u.test(expected[prefix - 1])) prefix--;
  let suffix = 0;
  while (
    suffix < expected.length - prefix &&
    suffix < replacement.length - prefix &&
    expected[expected.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]
  )
    suffix++;
  if (suffix > 0 && /[\uDC00-\uDFFF]/u.test(expected[expected.length - suffix])) suffix--;
  return { start: prefix, end: expected.length - suffix, text: replacement.slice(prefix, replacement.length - suffix) };
}

function replaceInRuns(block, start, end, expected, replacement) {
  const text = blockText(block);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > text.length ||
    text.slice(start, end) !== expected
  )
    return false;
  // Only the changed middle is rewritten; for a pure insertion the inserted text takes the style of the preceding run.
  const edit = minimalReplacement(expected, replacement);
  if (edit.start === edit.end && edit.text) {
    const at = start + edit.start;
    let offset = 0;
    for (const run of block.runs) {
      const runEnd = offset + run.text.length;
      if (at > offset && at <= runEnd) {
        run.text = run.text.slice(0, at - offset) + edit.text + run.text.slice(at - offset);
        return true;
      }
      offset = runEnd;
    }
  }
  if (edit.start > 0 || edit.end < expected.length) {
    start += edit.start;
    end = start + (edit.end - edit.start);
    expected = expected.slice(edit.start, edit.end);
    replacement = edit.text;
  }

  let offset = 0;
  let insertStyle = block.runs.at(-1) || { text: '' };
  for (const run of block.runs) {
    const runEnd = offset + run.text.length;
    if (start >= offset && start < runEnd) {
      insertStyle = run;
      break;
    }
    offset = runEnd;
  }

  const next = [];
  let cursor = 0;
  let inserted = false;
  for (const run of block.runs) {
    const runStart = cursor,
      runEnd = cursor + run.text.length;
    cursor = runEnd;
    if (runEnd <= start) {
      appendRun(next, run.text, run);
      continue;
    }
    if (runStart >= end && end !== start) {
      if (!inserted) {
        appendRun(next, replacement, insertStyle);
        inserted = true;
      }
      appendRun(next, run.text, run);
      continue;
    }
    const beforeLength = Math.max(0, Math.min(run.text.length, start - runStart));
    appendRun(next, run.text.slice(0, beforeLength), run);
    if (!inserted) {
      appendRun(next, replacement, insertStyle);
      inserted = true;
    }
    const afterOffset = Math.max(0, end - runStart);
    appendRun(next, run.text.slice(afterOffset), run);
  }
  if (!inserted) appendRun(next, replacement, insertStyle);
  block.runs = next.length ? next : [{ text: '' }];
  return true;
}

/**
 * Apply one review choice in place. The paragraph text and its nearby context
 * must still match the report, preventing stale offsets from changing a new edit.
 */
export function applyIssue(project, item, replacement = item?.replacement) {
  if (!item || typeof replacement !== 'string' || !Array.isArray(project?.chapters)) return false;
  const chapter = project.chapters.find((entry) => entry.id === item.chapterId);
  const block = chapter?.blocks?.[item.blockIndex];
  if (!block?.runs || typeof item.expected !== 'string') return false;
  if (!Number.isInteger(item.start) || !Number.isInteger(item.end)) return false;
  const text = blockText(block);
  if (item.start < 0 || item.end > text.length || text.slice(item.start, item.end) !== item.expected) return false;
  if (item.contextBefore !== undefined && text.slice(Math.max(0, item.start - 16), item.start) !== item.contextBefore)
    return false;
  if (item.contextAfter !== undefined && text.slice(item.end, item.end + 16) !== item.contextAfter) return false;
  return replaceInRuns(block, item.start, item.end, item.expected, replacement);
}

/** Apply only the deterministic formatting choices, safely from right to left. */
export function applySafeIssues(project, issues) {
  const positions = new Map(project.chapters.map((chapter, index) => [chapter.id, index]));
  const candidates = issues.filter((item) => item.safeAutoApply && typeof item.replacement === 'string');
  const sourceTexts = new Map();
  for (const item of candidates) {
    const key = `${item.chapterId}\u0000${item.blockIndex}`;
    if (sourceTexts.has(key)) continue;
    const chapter = project.chapters.find((entry) => entry.id === item.chapterId);
    sourceTexts.set(key, chapter?.blocks?.[item.blockIndex] ? blockText(chapter.blocks[item.blockIndex]) : undefined);
  }
  const safeByRange = new Map();
  const preference = (item) =>
    ['leading-space', 'trailing-space'].includes(item.rule) ? 2 : item.rule === 'repeated-space' ? 1 : 0;
  for (const item of candidates) {
    const text = sourceTexts.get(`${item.chapterId}\u0000${item.blockIndex}`);
    if (text === undefined || text.slice(item.start, item.end) !== item.expected) continue;
    if (item.contextBefore !== undefined && text.slice(Math.max(0, item.start - 16), item.start) !== item.contextBefore)
      continue;
    if (item.contextAfter !== undefined && text.slice(item.end, item.end + 16) !== item.contextAfter) continue;
    const key = `${item.chapterId}\u0000${item.blockIndex}\u0000${item.start}\u0000${item.end}`;
    const prior = safeByRange.get(key);
    if (!prior || preference(item) > preference(prior)) safeByRange.set(key, item);
  }
  const safe = [...safeByRange.values()].sort(
    (a, b) =>
      (positions.get(b.chapterId) ?? -1) - (positions.get(a.chapterId) ?? -1) ||
      b.blockIndex - a.blockIndex ||
      b.start - a.start ||
      b.end - a.end
  );
  let applied = 0;
  for (const item of safe) {
    // Validate the full original paragraph above, then allow the right-to-left
    // patches to change nearby context without making earlier offsets stale.
    if (applyIssue(project, { ...item, contextBefore: undefined, contextAfter: undefined })) applied++;
  }
  return applied;
}

export function blockPlainText(block) {
  return blockText(block);
}
