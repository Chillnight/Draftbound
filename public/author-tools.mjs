import { findMentions } from './text-tools.mjs';
import { moveScene as moveSceneInProject } from './project-tools.mjs';
import { WORD_PATTERN } from '../language-engine/analysis/word-pattern.mjs';
import { canonicalSceneText } from '../language-engine/analysis/text-source.mjs';
import { imageAnchorOffset } from './manuscript-image-anchors.mjs';

const TIMELINE_MODELS = new Set(['real', 'relative', 'fictional']);
const TRACKED_SOURCES = new Set(['typing', 'deletion', 'paste']);
const IGNORED_SOURCES = new Set(['import', 'restore', 'migration', 'reorder']);
const MAX_REBASE_CELLS = 1_000_000;

const clone = (value) => structuredClone(value);
const recordId = () => globalThis.crypto.randomUUID();
/** Canonical scene text: run newlines remain newlines; paragraphs use two newlines. */
export function sceneText(scene) {
  return canonicalSceneText(scene?.blocks);
}

function blocksText(blocks) {
  return canonicalSceneText(blocks);
}

function wordCount(text) {
  return (String(text).match(WORD_PATTERN) || []).length;
}

function sceneRecords(project) {
  const records = [];
  for (const [chapterIndex, chapter] of (project?.chapters || []).entries()) {
    const scenes =
      Array.isArray(chapter.scenes) && chapter.scenes.length
        ? chapter.scenes
        : [{ id: chapter.id, title: chapter.title, blocks: chapter.blocks || [] }];
    for (const [sceneIndex, scene] of scenes.entries()) {
      records.push({
        chapter,
        scene,
        chapterId: chapter.id,
        sceneId: scene.id,
        chapterIndex,
        sceneIndex,
        manuscriptIndex: records.length,
        wordCount: wordCount(sceneText(scene)),
      });
    }
  }
  return records;
}

function normalizeText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return blocksText(value);
  if (value && Array.isArray(value.blocks)) return blocksText(value.blocks);
  throw new TypeError('Manuskripttext muss eine Zeichenkette oder eine Absatzliste sein.');
}

function findScene(project, sceneId) {
  for (const chapter of project?.chapters || []) {
    const scene = (chapter.scenes || []).find((item) => item.id === sceneId);
    if (scene) return { chapter, scene };
  }
  return undefined;
}

function projectIds(project) {
  const ids = new Set();
  const add = (record) => {
    if (record && typeof record.id === 'string') ids.add(record.id);
  };
  add(project);
  for (const chapter of project?.chapters || []) {
    add(chapter);
    for (const scene of chapter.scenes || []) add(scene);
  }
  // W7-BackupRecovery: snapshots live in the snapshot store, so project.snapshots contributes no IDs.
  for (const key of [
    'notes',
    'world',
    'dictionaries',
    'relationships',
    'timeline',
    'research',
    'trash',
    'comments',
    'collections',
  ]) {
    for (const item of project?.[key] || []) add(item);
  }
  if (project?.series && !Array.isArray(project.series)) add(project.series);
  for (const book of project?.books || []) add(book);
  for (const record of project?.trash || []) {
    add(record.item);
    if (record.type === 'chapter') {
      for (const scene of record.item.scenes || []) add(scene);
    }
  }
  return ids;
}

function uniqueId(project, requested) {
  const used = projectIds(project);
  if (requested !== undefined) {
    if (typeof requested !== 'string' || !/^[\w-]{1,100}$/.test(requested) || used.has(requested)) {
      throw new Error('Die neue ID ist ungültig oder wird bereits verwendet.');
    }
    return requested;
  }
  let id = recordId();
  while (used.has(id)) id = recordId();
  return id;
}

function normalized(value, language = 'de-AT') {
  return String(value ?? '')
    .trim()
    .toLocaleLowerCase(language);
}

function fieldValue(row, field) {
  const aliases = {
    chapter: 'chapterTitle',
    scene: 'sceneTitle',
    title: 'sceneTitle',
    export: 'include',
    exportStatus: 'include',
    wordCount: 'wordCount',
    wordGoal: 'wordGoal',
    modifiedAt: 'modifiedAt',
    changedAt: 'modifiedAt',
    tag: 'tags',
  };
  const name = aliases[field] || field;
  if (name === 'chapterTitle') return row.chapter.title;
  if (name === 'sceneTitle') return row.scene.title;
  if (name === 'include') return row.chapter.include !== false && row.scene.include !== false;
  if (name === 'wordCount') return row.wordCount;
  if (name === 'wordGoal') return row.scene.wordGoal ?? row.chapter.wordGoal ?? null;
  if (name === 'modifiedAt') return row.scene.modifiedAt ?? row.chapter.modifiedAt ?? null;
  if (name === 'chapterId') return row.chapterId;
  if (name === 'tags') return [row.scene.tags, row.chapter.tags].filter(Boolean).join(', ');
  return row.scene[name] ?? row.chapter[name] ?? null;
}

function matchesCondition(row, condition, language) {
  if (!condition || typeof condition.field !== 'string' || typeof condition.operator !== 'string') return false;
  const actual = fieldValue(row, condition.field);
  const expected = condition.value;
  switch (condition.operator) {
    case 'eq':
      return typeof actual === 'number' && typeof expected === 'number'
        ? actual === expected
        : typeof actual === 'boolean' && typeof expected === 'boolean'
          ? actual === expected
          : normalized(actual, language) === normalized(expected, language);
    case 'ne':
      return typeof actual === 'number' && typeof expected === 'number'
        ? actual !== expected
        : typeof actual === 'boolean' && typeof expected === 'boolean'
          ? actual !== expected
          : normalized(actual, language) !== normalized(expected, language);
    case 'contains': {
      if (actual === null || actual === undefined) return false;
      const needle = normalized(expected, language);
      if (!needle) return false;
      if (condition.field === 'tags' || condition.field === 'tag') {
        return String(actual)
          .split(/[,;\n]/)
          .some((tag) => normalized(tag, language) === needle);
      }
      return normalized(actual, language).includes(needle);
    }
    case 'gte':
    case 'lte': {
      let left = actual,
        right = expected;
      if (typeof left === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(left)) left = Date.parse(left);
      if (typeof right === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(right)) right = Date.parse(right);
      if (typeof left !== 'number' || typeof right !== 'number' || !Number.isFinite(left) || !Number.isFinite(right))
        return false;
      return condition.operator === 'gte' ? left >= right : left <= right;
    }
    default:
      return false;
  }
}

/** Return canonical scene references in manuscript order, with computed word counts. */
export function sceneRows(project, { conditions = [], sort = null } = {}) {
  let rows = sceneRecords(project);
  if (conditions?.length) {
    rows = rows.filter((row) => conditions.every((condition) => matchesCondition(row, condition, project.language)));
  }
  return sort ? sortSceneRows(rows, sort) : rows;
}

/** Evaluate a virtual collection without making or sorting scene copies. */
export function evaluateSmartCollection(project, collection) {
  const conditions = Array.isArray(collection?.conditions) ? collection.conditions : [];
  return sceneRows(project, { conditions });
}

/** Sort a view-only copy; references inside each row still point at the source project. */
export function sortSceneRows(rows, { field = 'manuscriptIndex', direction = 'asc' } = {}) {
  const sign = direction === 'desc' ? -1 : 1;
  const valueFor = (row) => fieldValue(row, field);
  return [...rows].sort((left, right) => {
    const a = valueFor(left),
      b = valueFor(right);
    if (a === null || a === undefined || a === '')
      return b === null || b === undefined || b === '' ? left.manuscriptIndex - right.manuscriptIndex : 1;
    if (b === null || b === undefined || b === '') return -1;
    let result;
    if (typeof a === 'number' && typeof b === 'number') result = a - b;
    else if (typeof a === 'boolean' && typeof b === 'boolean') result = Number(a) - Number(b);
    else if (/At$/.test(field) && typeof a === 'string' && typeof b === 'string')
      result = (Date.parse(a) || 0) - (Date.parse(b) || 0);
    else result = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare(String(a), String(b));
    return result ? result * sign : left.manuscriptIndex - right.manuscriptIndex;
  });
}

export function canReorderInView({ sort = null, filter = null, conditions = null, manuscriptOrder = true } = {}) {
  const field = typeof sort === 'object' && sort ? sort.field : sort;
  const hasSort =
    field !== null && field !== undefined && field !== '' && !['manuscript', 'manuscriptIndex'].includes(field);
  const hasFilter = Boolean(filter) || (Array.isArray(conditions) && conditions.length > 0);
  return manuscriptOrder && !hasSort && !hasFilter;
}

/** Reorder the canonical scene arrays only when the view is explicitly in manuscript order. */
export function reorderScene(project, sceneId, targetChapterId, targetIndex, viewState = {}) {
  if (!canReorderInView(viewState)) throw new Error('Wechsle zur Manuskriptreihenfolge, bevor du Szenen verschiebst.');
  return moveSceneInProject(project, sceneId, targetChapterId, targetIndex);
}

function validateTimestamp(value, name) {
  const stamp = value === undefined ? new Date().toISOString() : value;
  if (typeof stamp !== 'string' || Number.isNaN(Date.parse(stamp))) throw new Error(`Ungültiger Zeitstempel: ${name}`);
  return stamp;
}

function captureAnchorContext(anchor, text) {
  const start = Math.max(0, Math.min(anchor.start, text.length));
  const end = Math.max(start, Math.min(anchor.end, text.length));
  anchor.quote = text.slice(start, end);
  anchor.prefix = text.slice(Math.max(0, start - 32), start);
  anchor.suffix = text.slice(end, Math.min(text.length, end + 32));
  anchor.state = 'attached';
  delete anchor.reason;
  delete anchor.orphanedAt;
  return anchor;
}

/** Create a scene-local comment or annotation without changing any manuscript block. */
export function createComment(project, input) {
  if (!project || !input || typeof input !== 'object') throw new TypeError('Kommentarangaben fehlen.');
  const selected = findScene(project, input.sceneId);
  if (!selected) throw new Error('Szene für den Kommentar nicht gefunden.');
  if (typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > 100000)
    throw new Error('Der Kommentartext muss zwischen 1 und 100.000 Zeichen lang sein.');
  const start = input.start,
    end = input.end;
  const text = sceneText(selected.scene);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length)
    throw new Error('Der Textanker liegt außerhalb der Szene.');
  const kind = input.kind ?? 'comment';
  if (!['comment', 'annotation'].includes(kind)) throw new Error('Ungültige Art der Autorenanmerkung.');
  const status = input.status ?? 'open';
  if (!['open', 'resolved'].includes(status)) throw new Error('Ungültiger Kommentarstatus.');
  const priority = input.priority ?? 'normal';
  if (!['low', 'normal', 'high'].includes(priority)) throw new Error('Ungültige Kommentarpriorität.');
  const at = validateTimestamp(input.at, 'Erstellt am');
  const anchor = captureAnchorContext({ kind: start === end ? 'cursor' : 'range', start, end }, text);
  const comment = {
    id: uniqueId(project, input.id),
    kind,
    sceneId: selected.scene.id,
    anchor,
    text: input.text,
    status,
    ...(input.category === undefined ? {} : { category: String(input.category).slice(0, 100) }),
    ...(input.color === undefined ? {} : { color: String(input.color).slice(0, 40) }),
    priority,
    createdAt: at,
    modifiedAt: at,
  };
  project.comments ||= [];
  project.comments.push(comment);
  return comment;
}

function orphanAnchor(comment, reason, at) {
  const anchor = comment.anchor;
  if (anchor.state === 'orphaned') return false;
  anchor.state = 'orphaned';
  anchor.reason = reason;
  anchor.orphanedAt = at;
  comment.modifiedAt = at;
  return true;
}

/** Apply one editor text edit to scene-local anchor offsets. Deleting anchored text orphans it. */
export function transformCommentAnchors(
  project,
  sceneId,
  { start, deletedLength = 0, insertedText = '', textAfter, at } = {}
) {
  if (
    !Number.isInteger(start) ||
    start < 0 ||
    !Number.isInteger(deletedLength) ||
    deletedLength < 0 ||
    typeof insertedText !== 'string'
  ) {
    throw new TypeError('Ungültige Textänderung für Kommentaranker.');
  }
  const after = typeof textAfter === 'string' ? textAfter : undefined;
  const stamp = validateTimestamp(at, 'Geändert am');
  const deleteEnd = start + deletedLength,
    shift = insertedText.length - deletedLength;
  let shifted = 0,
    orphaned = 0;
  for (const comment of project?.comments || []) {
    const anchor = comment.anchor;
    if (comment.sceneId !== sceneId || !anchor || anchor.state === 'orphaned') continue;
    if (anchor.kind === 'cursor' || anchor.start === anchor.end) {
      const position = anchor.start;
      if (deletedLength && start <= position && position < deleteEnd) {
        if (orphanAnchor(comment, 'cursor-deleted', stamp)) orphaned += 1;
        continue;
      }
      if (deleteEnd <= position && deletedLength) anchor.start = anchor.end = position + shift;
      else if (!deletedLength && start < position) anchor.start = anchor.end = position + insertedText.length;
      if (after !== undefined) captureAnchorContext(anchor, after);
      comment.modifiedAt = stamp;
      shifted += 1;
      continue;
    }
    const overlaps = deletedLength > 0 && Math.max(anchor.start, start) < Math.min(anchor.end, deleteEnd);
    if (overlaps) {
      if (orphanAnchor(comment, 'anchored-text-deleted', stamp)) orphaned += 1;
      continue;
    }
    if (deletedLength && deleteEnd <= anchor.start) {
      anchor.start += shift;
      anchor.end += shift;
    } else if (!deletedLength && start <= anchor.start) {
      anchor.start += insertedText.length;
      anchor.end += insertedText.length;
    } else if (!deletedLength && anchor.start < start && start < anchor.end) {
      anchor.end += insertedText.length;
    }
    if (after !== undefined) captureAnchorContext(anchor, after);
    comment.modifiedAt = stamp;
    shifted += 1;
  }
  return { shifted, orphaned };
}

function commonPrefixLength(a, b) {
  let index = 0;
  const limit = Math.min(a.length, b.length);
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1;
  if (
    index > 0 &&
    index < a.length &&
    index < b.length &&
    /[\uD800-\uDBFF]/.test(a[index - 1]) &&
    /[\uDC00-\uDFFF]/.test(a[index])
  )
    index -= 1;
  return index;
}

function commonSuffixLength(a, b, prefix) {
  let length = 0;
  const limit = Math.min(a.length - prefix, b.length - prefix);
  while (length < limit && a.charCodeAt(a.length - 1 - length) === b.charCodeAt(b.length - 1 - length)) length += 1;
  if (length > 0 && length < a.length - prefix && length < b.length - prefix) {
    const aAt = a.length - length;
    const bAt = b.length - length;
    if (/[\uD800-\uDBFF]/.test(a[aAt - 1]) && /[\uDC00-\uDFFF]/.test(a[aAt])) length -= 1;
    if (/[\uD800-\uDBFF]/.test(b[bAt - 1]) && /[\uDC00-\uDFFF]/.test(b[bAt])) length -= 1;
  }
  return length;
}

function editHunks(a, b) {
  const prefix = commonPrefixLength(a, b);
  const suffix = commonSuffixLength(a, b, prefix);
  const left = a.slice(prefix, a.length - suffix);
  const right = b.slice(prefix, b.length - suffix);
  if (!left.length && !right.length) return [];
  if (!left.length || !right.length) return [{ start: prefix, deletedLength: left.length, insertedText: right }];
  if ((left.length + 1) * (right.length + 1) > MAX_REBASE_CELLS || left.length + right.length > 4000) return undefined;

  const rows = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      rows[i][j] = left[i] === right[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    }
  }
  const hunks = [];
  let i = 0,
    j = 0,
    active;
  const flush = () => {
    if (!active) return;
    hunks.push({ start: prefix + active.leftStart, deletedLength: active.leftLength, insertedText: active.inserted });
    active = undefined;
  };
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      flush();
      i += 1;
      j += 1;
      continue;
    }
    active ||= { leftStart: i, leftLength: 0, inserted: '' };
    if (j < right.length && (i === left.length || rows[i][j + 1] > rows[i + 1][j])) active.inserted += right[j++];
    else if (i < left.length) {
      active.leftLength += 1;
      i += 1;
    } else active.inserted += right[j++];
  }
  flush();
  return hunks;
}

function hasExactAnchorText(anchor, before) {
  if (
    !Number.isSafeInteger(anchor?.start) ||
    !Number.isSafeInteger(anchor?.end) ||
    anchor.start < 0 ||
    anchor.end < anchor.start ||
    anchor.end > before.length
  )
    return false;
  if (anchor.kind === 'cursor' || anchor.start === anchor.end)
    return anchor.start === anchor.end && anchor.quote === '';
  return anchor.end > anchor.start && typeof anchor.quote === 'string' && before.slice(anchor.start, anchor.end) === anchor.quote;
}

function reattachUniqueQuote(comment, before, after, at) {
  const anchor = comment.anchor;
  const quote = anchor?.quote;
  if (!quote || !hasExactAnchorText(anchor, before)) return false;
  const firstBefore = before.indexOf(quote);
  if (firstBefore < 0 || before.indexOf(quote, firstBefore + 1) >= 0) return false;
  const first = after.indexOf(quote);
  if (first < 0 || after.indexOf(quote, first + 1) >= 0) return false;
  anchor.start = first;
  anchor.end = first + quote.length;
  captureAnchorContext(anchor, after);
  comment.modifiedAt = at;
  return true;
}

function preserveExactAnchor(comment, after, stamp, shift = 0) {
  const anchor = comment.anchor;
  const start = anchor.start + shift;
  const end = anchor.end + shift;
  const quote = after.slice(start, end);
  const prefix = after.slice(Math.max(0, start - 32), start);
  const suffix = after.slice(end, Math.min(after.length, end + 32));
  const changed =
    start !== anchor.start ||
    end !== anchor.end ||
    quote !== anchor.quote ||
    prefix !== anchor.prefix ||
    suffix !== anchor.suffix ||
    anchor.state !== 'attached' ||
    Object.hasOwn(anchor, 'reason') ||
    Object.hasOwn(anchor, 'orphanedAt');
  if (!changed) return;
  anchor.start = start;
  anchor.end = end;
  captureAnchorContext(anchor, after);
  comment.modifiedAt = stamp;
}

function exactReplacementHunk(before, after, edit) {
  const { start, end, expected, replacement } = edit || {};
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    typeof expected !== 'string' ||
    typeof replacement !== 'string' ||
    end - start !== expected.length ||
    before.slice(start, end) !== expected ||
    after.length !== before.length - expected.length + replacement.length
  )
    return undefined;
  if (
    before.slice(0, start) !== after.slice(0, start) ||
    after.slice(start, start + replacement.length) !== replacement ||
    before.slice(end) !== after.slice(start + replacement.length)
  )
    return undefined;
  return { start, deletedLength: expected.length, insertedText: replacement };
}

/** Rebase arbitrary edits conservatively; use supplied exact replacement coordinates only when they match both texts fully. */
export function rebaseSceneComments(project, sceneId, beforeValue, afterValue, { at, edit, imageParagraphs } = {}) {
  const before = normalizeText(beforeValue),
    after = normalizeText(afterValue);
  if (before === after && !imageParagraphs) return { shifted: 0, orphaned: 0, reattached: 0, edits: 0 };
  const stamp = validateTimestamp(at, 'Geändert am');
  const comments = (project?.comments || []).filter(
    (comment) => comment.sceneId === sceneId && comment.anchor?.state !== 'orphaned'
  );
  if (!comments.length) return { shifted: 0, orphaned: 0, reattached: 0, edits: 0 };
  if (imageParagraphs) {
    let shifted = 0;
    for (const comment of comments) {
      const { anchor } = comment;
      if (!hasExactAnchorText(anchor, before)) continue;
      const start = imageAnchorOffset(anchor.start, imageParagraphs, after.length);
      const end = imageAnchorOffset(anchor.end, imageParagraphs, after.length);
      const next = captureAnchorContext({ ...anchor, start, end }, after);
      if (start === anchor.start && end === anchor.end && next.quote === anchor.quote &&
          next.prefix === anchor.prefix && next.suffix === anchor.suffix) continue;
      comment.anchor = next;
      comment.modifiedAt = stamp;
      shifted++;
    }
    return { shifted, orphaned: 0, reattached: 0, edits: 1 };
  }
  const exact = exactReplacementHunk(before, after, edit);
  if (exact) {
    const result = transformCommentAnchors(project, sceneId, { ...exact, textAfter: after, at: stamp });
    return { ...result, reattached: 0, edits: 1 };
  }
  const hunks = editHunks(before, after);
  if (hunks?.length === 1) {
    const result = transformCommentAnchors(project, sceneId, { ...hunks[0], textAfter: after, at: stamp });
    return { ...result, reattached: 0, edits: 1 };
  }
  let reattached = 0,
    orphaned = 0;
  const prefix = commonPrefixLength(before, after);
  const suffix = commonSuffixLength(before, after, prefix);
  const changedEnd = before.length - suffix;
  const delta = after.length - before.length;
  for (const comment of comments) {
    const anchor = comment.anchor;
    if (hasExactAnchorText(anchor, before)) {
      const cursor = anchor.kind === 'cursor' || anchor.start === anchor.end;
      if (cursor) {
        const position = anchor.start;
        if (position < prefix || (position === prefix && changedEnd === prefix)) {
          preserveExactAnchor(comment, after, stamp);
          reattached += 1;
          continue;
        }
        if (position > prefix && position >= changedEnd) {
          preserveExactAnchor(comment, after, stamp, delta);
          reattached += 1;
          continue;
        }
      } else if (anchor.end <= prefix) {
        preserveExactAnchor(comment, after, stamp);
        reattached += 1;
        continue;
      } else if (anchor.start >= changedEnd) {
        preserveExactAnchor(comment, after, stamp, delta);
        reattached += 1;
        continue;
      }
    }
    if (reattachUniqueQuote(comment, before, after, stamp)) reattached += 1;
    else if (orphanAnchor(comment, 'ambiguous-rebase', stamp)) orphaned += 1;
  }
  return { shifted: 0, orphaned, reattached, edits: hunks?.length ?? 2 };
}

/** Preserve all scene author records when the scene itself is removed. */
export function orphanSceneComments(project, sceneId, reason = 'scene-deleted', at) {
  const stamp = validateTimestamp(at, 'Geändert am');
  let orphaned = 0;
  for (const comment of project?.comments || []) {
    if (comment.sceneId === sceneId && orphanAnchor(comment, reason, stamp)) orphaned += 1;
  }
  return orphaned;
}

/** Snapshot comments and annotations for a scene or every scene in a chapter. */
export function snapshotAuthorState(project, targetId) {
  const selectedScene = findScene(project, targetId);
  const chapter = selectedScene?.chapter || (project?.chapters || []).find((item) => item.id === targetId);
  if (!chapter) throw new Error('Kapitel oder Szene für den Autorenstand nicht gefunden.');
  const sceneIds = new Set(selectedScene ? [selectedScene.scene.id] : (chapter.scenes || []).map((scene) => scene.id));
  return { comments: clone((project.comments || []).filter((comment) => sceneIds.has(comment.sceneId))) };
}

function tokenize(text, maxTokens) {
  const words = [];
  for (const match of text.matchAll(WORD_PATTERN)) {
    if (words.length >= maxTokens) return undefined;
    words.push({ start: match.index, end: match.index + match[0].length });
  }
  if (!words.length) return text ? [{ text, start: 0, end: text.length }] : [];
  return words.map((word, index) => {
    const start = index === 0 ? 0 : word.start;
    const end = index + 1 < words.length ? words[index + 1].start : text.length;
    return { text: text.slice(start, end), start, end };
  });
}

function wordFrequencies(text) {
  const counts = new Map();
  for (const match of text.matchAll(WORD_PATTERN)) {
    const word = match[0].normalize('NFC').toLocaleLowerCase();
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return counts;
}

function wordDelta(removedText, insertedText) {
  const removed = wordFrequencies(removedText),
    inserted = wordFrequencies(insertedText);
  let addedWords = 0,
    removedWords = 0;
  for (const [word, count] of inserted) addedWords += Math.max(0, count - (removed.get(word) || 0));
  for (const [word, count] of removed) removedWords += Math.max(0, count - (inserted.get(word) || 0));
  return { addedWords, removedWords };
}

function myersOperations(beforeTokens, afterTokens, maxDistance) {
  const n = beforeTokens.length,
    m = afterTokens.length;
  const offset = maxDistance + 1,
    size = 2 * maxDistance + 3;
  let frontier = new Int32Array(size);
  frontier.fill(-1);
  frontier[offset + 1] = 0;
  const trace = [];
  let found = -1;
  const distanceLimit = Math.min(maxDistance, n + m);
  for (let distance = 0; distance <= distanceLimit; distance += 1) {
    trace.push(frontier.slice());
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const slot = offset + diagonal;
      let x;
      if (diagonal === -distance || (diagonal !== distance && frontier[slot - 1] < frontier[slot + 1]))
        x = frontier[slot + 1];
      else x = frontier[slot - 1] + 1;
      let y = x - diagonal;
      while (x < n && y < m && beforeTokens[x].text === afterTokens[y].text) {
        x += 1;
        y += 1;
      }
      frontier[slot] = x;
      if (x >= n && y >= m) {
        found = distance;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return undefined;
  const reversed = [];
  let x = n,
    y = m;
  for (let distance = found; distance > 0; distance -= 1) {
    const prior = trace[distance];
    const diagonal = x - y;
    const slot = offset + diagonal;
    const previousDiagonal =
      diagonal === -distance || (diagonal !== distance && prior[slot - 1] < prior[slot + 1])
        ? diagonal + 1
        : diagonal - 1;
    const previousX = prior[offset + previousDiagonal];
    const previousY = previousX - previousDiagonal;
    while (x > previousX && y > previousY) {
      reversed.push({ type: 'equal', beforeIndex: x - 1, afterIndex: y - 1 });
      x -= 1;
      y -= 1;
    }
    if (x === previousX) {
      reversed.push({ type: 'insert', afterIndex: y - 1 });
      y -= 1;
    } else {
      reversed.push({ type: 'delete', beforeIndex: x - 1 });
      x -= 1;
    }
  }
  while (x > 0 && y > 0) {
    reversed.push({ type: 'equal', beforeIndex: x - 1, afterIndex: y - 1 });
    x -= 1;
    y -= 1;
  }
  while (x > 0) {
    reversed.push({ type: 'delete', beforeIndex: x - 1 });
    x -= 1;
  }
  while (y > 0) {
    reversed.push({ type: 'insert', afterIndex: y - 1 });
    y -= 1;
  }
  return reversed.reverse();
}

function paragraphStarts(text) {
  const starts = [0];
  for (const match of text.matchAll(/\n\n/g)) starts.push(match.index + 2);
  return starts;
}

function paragraphAt(starts, offset) {
  let low = 0,
    high = starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

function fallbackRevision(before, after) {
  const segments = [];
  if (before)
    segments.push({ type: 'delete', text: before, start: 0, end: 0, snapshotStart: 0, snapshotEnd: before.length });
  if (after)
    segments.push({ type: 'insert', text: after, start: 0, end: after.length, snapshotStart: 0, snapshotEnd: 0 });
  return {
    segments,
    ...wordDelta(before, after),
    changedParagraphs: Math.max(1, (after.match(/\n\n/g) || []).length + 1),
  };
}

/** Calculate transient diff decorations; this function never changes either block list. */
export function diffRevision(snapshotBlocks, currentBlocks, { maxTokens = 300000, maxDistance = 256 } = {}) {
  const before = normalizeText(snapshotBlocks),
    after = normalizeText(currentBlocks);
  if (before === after)
    return {
      segments: before
        ? [{ type: 'equal', text: after, start: 0, end: after.length, snapshotStart: 0, snapshotEnd: before.length }]
        : [],
      addedWords: 0,
      removedWords: 0,
      changedParagraphs: 0,
    };
  const oldTokens = tokenize(before, maxTokens),
    newTokens = tokenize(after, maxTokens);
  if (!oldTokens || !newTokens) return fallbackRevision(before, after);
  const operations = myersOperations(oldTokens, newTokens, maxDistance);
  if (!operations) return fallbackRevision(before, after);

  const segments = [];
  const changedParagraphs = new Set();
  const currentParagraphStarts = paragraphStarts(after);
  let insertedText = '',
    deletedText = '',
    beforeCursor = 0,
    afterCursor = 0;
  for (let index = 0; index < operations.length; ) {
    const type = operations[index].type;
    const group = [];
    while (index < operations.length && operations[index].type === type) group.push(operations[index++]);
    if (type === 'equal') {
      const firstOld = oldTokens[group[0].beforeIndex],
        lastOld = oldTokens[group.at(-1).beforeIndex];
      const firstNew = newTokens[group[0].afterIndex],
        lastNew = newTokens[group.at(-1).afterIndex];
      const text = after.slice(firstNew.start, lastNew.end);
      segments.push({
        type,
        text,
        start: firstNew.start,
        end: lastNew.end,
        snapshotStart: firstOld.start,
        snapshotEnd: lastOld.end,
      });
      beforeCursor = lastOld.end;
      afterCursor = lastNew.end;
      continue;
    }
    if (type === 'insert') {
      const first = newTokens[group[0].afterIndex],
        last = newTokens[group.at(-1).afterIndex];
      const text = after.slice(first.start, last.end);
      segments.push({
        type,
        text,
        start: first.start,
        end: last.end,
        snapshotStart: beforeCursor,
        snapshotEnd: beforeCursor,
      });
      insertedText += text;
      const firstParagraph = paragraphAt(currentParagraphStarts, first.start);
      const lastParagraph = paragraphAt(currentParagraphStarts, last.end);
      for (let paragraph = firstParagraph; paragraph <= lastParagraph; paragraph += 1) changedParagraphs.add(paragraph);
      afterCursor = last.end;
      continue;
    }
    const first = oldTokens[group[0].beforeIndex],
      last = oldTokens[group.at(-1).beforeIndex];
    const caret = afterCursor;
    const text = before.slice(first.start, last.end);
    segments.push({ type, text, start: caret, end: caret, snapshotStart: first.start, snapshotEnd: last.end });
    deletedText += text;
    changedParagraphs.add(paragraphAt(currentParagraphStarts, caret));
    beforeCursor = last.end;
  }
  return { segments, ...wordDelta(deletedText, insertedText), changedParagraphs: changedParagraphs.size };
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function dayDate(value) {
  return new Date(`${value}T00:00:00.000Z`);
}
function dayKey(date) {
  return date.toISOString().slice(0, 10);
}
function offsetDay(value, offset) {
  const date = dayDate(value);
  date.setUTCDate(date.getUTCDate() + offset);
  return dayKey(date);
}

function emptyActivity() {
  return { written: 0, deleted: 0, pasted: 0, net: 0 };
}

/** Store only editor-originated activity; imports, restores, migrations, and moves have no achievement count. */
export function recordWritingEdit(
  project,
  { date = new Date().toISOString().slice(0, 10), source, addedWords = 0, deletedWords = 0 } = {}
) {
  if (!TRACKED_SOURCES.has(source) && !IGNORED_SOURCES.has(source))
    throw new Error('Unbekannte Quelle der Textänderung.');
  if (IGNORED_SOURCES.has(source)) return undefined;
  if (!validDay(date)) throw new Error('Ungültiges Schreibdatum.');
  for (const value of [addedWords, deletedWords]) {
    if (!Number.isInteger(value) || value < 0 || value > 10000000)
      throw new Error('Ungültige Anzahl geänderter Wörter.');
  }
  if (!addedWords && !deletedWords) return project.statistics?.days?.[date] || emptyActivity();
  project.statistics ||= {};
  project.statistics.days ||= {};
  const day = (project.statistics.days[date] ||= emptyActivity());
  if (source === 'typing') day.written += addedWords;
  if (source === 'paste') day.pasted += addedWords;
  day.deleted += deletedWords;
  day.net += addedWords - deletedWords;
  return day;
}

function aggregateActivity(days, from, through) {
  const total = emptyActivity();
  for (const [date, values] of Object.entries(days || {})) {
    if (date < from || date > through) continue;
    for (const key of Object.keys(total)) total[key] += Number.isSafeInteger(values?.[key]) ? values[key] : 0;
  }
  return total;
}

function totalProjectWords(project) {
  return sceneRecords(project).reduce((total, row) => total + row.wordCount, 0);
}

function activeDays(days) {
  return Object.entries(days || {})
    .filter(([, values]) => Number(values?.written) > 0)
    .map(([date]) => date)
    .sort();
}

/** Return local project writing summaries. Paste remains separate and never advances the typing streak. */
export function getWritingStats(project, { date = new Date().toISOString().slice(0, 10), currentWords } = {}) {
  if (!validDay(date)) throw new Error('Ungültiges Statistikdatum.');
  const days = project?.statistics?.days || {};
  const today = aggregateActivity(days, date, date);
  const todayDate = dayDate(date),
    weekday = (todayDate.getUTCDay() + 6) % 7;
  const weekStart = offsetDay(date, -weekday);
  const monthStart = `${date.slice(0, 8)}01`;
  const week = aggregateActivity(days, weekStart, date);
  const month = aggregateActivity(days, monthStart, date);
  const allDates = Object.keys(days).filter(validDay).sort();
  const projectActivity = aggregateActivity(days, allDates[0] || date, date);
  const writingDates = activeDays(days).filter((item) => item <= date);
  let streak = 0;
  let probe = today.written > 0 ? date : offsetDay(date, -1);
  const writingSet = new Set(writingDates);
  while (writingSet.has(probe)) {
    streak += 1;
    probe = offsetDay(probe, -1);
  }
  const words = Number.isInteger(currentWords) && currentWords >= 0 ? currentWords : totalProjectWords(project);
  const goal = Number.isInteger(project?.goal) && project.goal > 0 ? project.goal : null;
  const dailyGoal = Number.isInteger(project?.dailyGoal) && project.dailyGoal > 0 ? project.dailyGoal : null;
  const writingDayCount = writingDates.length;
  const average = writingDayCount ? Math.round(projectActivity.written / writingDayCount) : 0;
  const wordsLeft = goal === null ? null : Math.max(0, goal - words);
  const dailyRatio = dailyGoal === null ? null : Math.min(1, today.written / dailyGoal);
  return {
    currentWords: words,
    today,
    week,
    month,
    project: projectActivity,
    average,
    streak,
    progress: {
      currentWords: words,
      goalWords: goal,
      wordsLeft,
      ratio: goal === null ? null : Math.min(1, words / goal),
      todayWritten: today.written,
      dailyGoalWords: dailyGoal,
      dailyRatio,
    },
    daysRemaining: wordsLeft === null || average <= 0 ? null : Math.ceil(wordsLeft / average),
  };
}

function sourceTextRecord(project, entry, sourceType, sourceId, text, extra = {}) {
  return { project, entry, sourceType, sourceId, text: String(text || ''), extra };
}

function snippetAt(text, start, end) {
  const left = Math.max(0, start - 45),
    right = Math.min(text.length, end + 45);
  return text.slice(left, right).replaceAll('\n', ' ').trim();
}

function addBacklink(index, entryId, backlink) {
  if (!index.byEntry.has(entryId)) index.byEntry.set(entryId, []);
  index.byEntry.get(entryId).push(backlink);
}

function recordBase(project, sourceType, sourceId, extra = {}) {
  return {
    sourceType,
    sourceId,
    bookId: project.id,
    bookTitle: project.title,
    ...extra,
  };
}

function indexMentionsForSource(index, source, entries) {
  if (!source.text || !entries.length) return;
  for (const hit of findMentions(source.text, entries)) {
    const candidateIds = [...new Set((hit.entries || []).map((entry) => entry.id))].filter(
      (entryId) => entryId !== source.extra.worldEntryId
    );
    if (!candidateIds.length) continue;
    const common = {
      kind: 'mention',
      ...recordBase(source.project, source.sourceType, source.sourceId, source.extra),
      start: hit.start,
      end: hit.end,
      matched: hit.matched,
      snippet: snippetAt(source.text, hit.start, hit.end),
    };
    if (candidateIds.length === 1) addBacklink(index, candidateIds[0], common);
    else index.ambiguous.push({ ...common, candidateIds });
  }
}

function explicitRecord(project, sourceType, sourceId, extra = {}) {
  return { kind: 'explicit', ...recordBase(project, sourceType, sourceId, extra) };
}

function linkTargets(index, project, links, sourceType, sourceId, extra = {}) {
  for (const entryId of new Set(Array.isArray(links) ? links.filter((item) => typeof item === 'string') : [])) {
    if (index.byEntry.has(entryId)) addBacklink(index, entryId, explicitRecord(project, sourceType, sourceId, extra));
  }
}

function effectiveEntries(project, worldEntries) {
  const entries = worldEntries ?? project?.world ?? [];
  return entries.filter((entry) => entry && typeof entry.id === 'string');
}

function indexScene(index, project, chapter, scene, entries, { mentions = true } = {}) {
  const extra = { chapterId: chapter.id, sceneId: scene.id, snippet: scene.title || '' };
  linkTargets(index, project, scene.links, 'scene', scene.id, extra);
  if (mentions)
    indexMentionsForSource(index, sourceTextRecord(project, null, 'scene', scene.id, sceneText(scene), extra), entries);
}

/** Build explicit and automatic backlink data. Ambiguous aliases stay in `ambiguous`, never assigned to an entry. */
export function buildBacklinkIndex(project, { worldEntries } = {}) {
  const entries = effectiveEntries(project, worldEntries);
  const index = { byEntry: new Map(entries.map((entry) => [entry.id, []])), ambiguous: [] };
  const chaptersById = new Map((project.chapters || []).map((chapter) => [chapter.id, chapter]));
  for (const entry of entries) {
    for (const chapterId of entry.links || []) {
      const chapter = chaptersById.get(chapterId);
      if (chapter)
        addBacklink(
          index,
          entry.id,
          explicitRecord(project, 'chapter', chapterId, { chapterId, snippet: chapter.title || '' })
        );
    }
  }
  for (const chapter of project.chapters || []) {
    const scenes = chapter.scenes?.length
      ? chapter.scenes
      : [{ id: chapter.id, title: chapter.title, blocks: chapter.blocks || [] }];
    for (const scene of scenes) indexScene(index, project, chapter, scene, entries);
  }
  for (const note of project.notes || []) {
    const extra = { snippet: note.title || '' };
    linkTargets(index, project, note.links, 'note', note.id, extra);
    indexMentionsForSource(
      index,
      sourceTextRecord(project, null, 'note', note.id, `${note.title || ''}\n${note.content || ''}`, extra),
      entries
    );
  }
  for (const event of project.timeline || []) {
    const extra = { timelineId: event.id, snippet: event.title || '' };
    const links = [
      ...(event.links || []),
      ...(event.characterIds || []),
      ...(event.groupIds || []),
      ...(event.placeId ? [event.placeId] : []),
      ...(event.eventId ? [event.eventId] : []),
    ];
    linkTargets(index, project, links, 'timeline', event.id, extra);
    indexMentionsForSource(
      index,
      sourceTextRecord(project, null, 'timeline', event.id, `${event.title || ''}\n${event.description || ''}`, extra),
      entries
    );
  }
  for (const relation of project.relationships || []) {
    for (const [entryId, relatedEntryId] of [
      [relation.fromId, relation.toId],
      [relation.toId, relation.fromId],
    ]) {
      if (index.byEntry.has(entryId))
        addBacklink(
          index,
          entryId,
          explicitRecord(project, 'relationship', relation.id, {
            relationshipId: relation.id,
            relatedEntryId,
            snippet: relation.type || '',
          })
        );
    }
  }
  for (const entry of entries) {
    const extra = { worldEntryId: entry.id, snippet: entry.title || '' };
    linkTargets(index, project, entry.links, 'world', entry.id, extra);
    const text = [entry.title, entry.summary, entry.details, entry.appearance, entry.age, entry.role, entry.traits]
      .filter(Boolean)
      .join('\n');
    indexMentionsForSource(index, sourceTextRecord(project, null, 'world', entry.id, text, extra), entries);
  }
  return index;
}

/** Replace one scene's cached mention/explicit records after an edit; other sources remain untouched. */
export function refreshBacklinkScene(index, project, sceneId, { worldEntries } = {}) {
  if (!index || !(index.byEntry instanceof Map)) throw new TypeError('Backlinkindex ist ungültig.');
  for (const [entryId, records] of index.byEntry) {
    index.byEntry.set(
      entryId,
      records.filter((item) => !(item.sourceType === 'scene' && item.sceneId === sceneId))
    );
  }
  index.ambiguous = index.ambiguous.filter((item) => !(item.sourceType === 'scene' && item.sceneId === sceneId));
  const found = findScene(project, sceneId);
  if (!found) return index;
  const entries = effectiveEntries(project, worldEntries);
  for (const entry of entries) if (!index.byEntry.has(entry.id)) index.byEntry.set(entry.id, []);
  indexScene(index, project, found.chapter, found.scene, entries);
  return index;
}

/** Certain explicit/unique mentions for one entry. Ambiguous hits are returned separately by getAmbiguousBacklinks. */
export function getBacklinks(index, worldEntryId) {
  return [...(index?.byEntry?.get(worldEntryId) || [])].sort(
    (a, b) => Number(a.kind !== 'explicit') - Number(b.kind !== 'explicit')
  );
}

export function getAmbiguousBacklinks(index, worldEntryId) {
  return (index?.ambiguous || []).filter((item) => item.candidateIds.includes(worldEntryId));
}

/** Derive graph nodes and edges from the existing world and relationship records only. */
export function buildRelationshipGraph(project, { worldEntries } = {}) {
  const nodes = effectiveEntries(project, worldEntries);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = (project?.relationships || []).map((relationship) => ({
    id: relationship.id,
    relationship,
    fromId: relationship.fromId,
    toId: relationship.toId,
    from: nodeById.get(relationship.fromId) || null,
    to: nodeById.get(relationship.toId) || null,
    directed: relationship.directed === true,
  }));
  return { nodes, edges };
}

function timelineModel(event, fallback = 'real') {
  const model = event?.timeModel ?? fallback;
  return TIMELINE_MODELS.has(model) ? model : fallback;
}

/** Parse only numeric times and ISO real dates. Display labels are never treated as chronology. */
export function timelineValue(value, model = 'real') {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const source = value.trim();
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(source)) {
    const numeric = Number(source);
    return Number.isFinite(numeric) ? numeric : null;
  }
  if (
    model === 'real' &&
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(source)
  ) {
    const date = source.slice(0, 10);
    const midnight = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
    const parsed = Date.parse(source);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function eventSortValue(event, fallbackModel) {
  if (typeof event?.sortKey === 'number' && Number.isFinite(event.sortKey)) return event.sortKey;
  const model = timelineModel(event, fallbackModel);
  const start = timelineValue(event?.start, model);
  if (start !== null) return start;
  return timelineValue(event?.date, model);
}

/** Sort a view copy by known chronology. Unknown labels remain stable at the end. */
export function sortTimelineEvents(events, { timeModel: fallbackModel = 'real' } = {}) {
  return (events || [])
    .map((event, index) => ({ event, index, value: eventSortValue(event, fallbackModel) }))
    .sort((a, b) => {
      if (a.value === null) return b.value === null ? a.index - b.index : 1;
      if (b.value === null) return -1;
      return a.value - b.value || a.index - b.index;
    })
    .map((item) => item.event);
}

/** Warn only when explicit intervals overlap for a shared character at two known places. */
export function findTimelineConflicts(events, { timeModel: fallbackModel = 'real' } = {}) {
  const conflicts = [];
  const source = events || [];
  for (let i = 0; i < source.length; i += 1) {
    const left = source[i],
      leftModel = timelineModel(left, fallbackModel);
    const leftStart = timelineValue(left.start, leftModel),
      leftEnd = timelineValue(left.end, leftModel);
    if (leftStart === null || leftEnd === null || leftStart >= leftEnd || !left.placeId) continue;
    const leftActors = [...new Set((left.characterIds || []).filter((id) => typeof id === 'string' && id))];
    if (!leftActors.length) continue;
    for (let j = i + 1; j < source.length; j += 1) {
      const right = source[j],
        rightModel = timelineModel(right, fallbackModel);
      if (leftModel !== rightModel || !right.placeId || left.placeId === right.placeId) continue;
      const rightStart = timelineValue(right.start, rightModel),
        rightEnd = timelineValue(right.end, rightModel);
      if (rightStart === null || rightEnd === null || rightStart >= rightEnd) continue;
      const overlapStart = Math.max(leftStart, rightStart),
        overlapEnd = Math.min(leftEnd, rightEnd);
      if (overlapStart >= overlapEnd) continue;
      const rightActors = new Set((right.characterIds || []).filter((id) => typeof id === 'string' && id));
      for (const actorId of leftActors) {
        if (!rightActors.has(actorId)) continue;
        conflicts.push({
          type: 'location-overlap',
          actorId,
          eventIds: [left.id, right.id],
          placeIds: [left.placeId, right.placeId],
          start: overlapStart,
          end: overlapEnd,
        });
      }
    }
  }
  return conflicts;
}
