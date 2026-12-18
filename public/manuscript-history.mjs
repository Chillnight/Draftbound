import { requireSavableManuscriptRuns,transformSelectionFormat } from './manuscript-selection-format.mjs';
import { createDerivedMemo, estimateCopyBytes } from './editor-memory.mjs';

const texts = createDerivedMemo();
function blockText(block) {
  if (block.runs.length === 1) return block.runs[0].text;
  const cached = texts.get(block);
  if (cached !== undefined) return cached;
  const text = block.runs.map(run => run.text).join('');
  texts.set(block, text, 96 + 2 * text.length);
  return text;
}

function equal(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

function historyError(code, message) {
  return Object.assign(new Error(message), { code });
}

function freshSpans(length, allocation) {
  if (!length) return [];
  if (!allocation) return [{ origin: Symbol(), start: 0, length }];
  const start = allocation.next;
  allocation.next += length;
  return [{ origin: allocation.origin, start, length }];
}

function compactSpans(spans) {
  const result = [];
  for (const span of spans) {
    const previous = result.at(-1);
    if (previous?.origin === span.origin && previous.start + previous.length === span.start)
      result[result.length - 1] = { ...previous, length: previous.length + span.length };
    else result.push(span);
  }
  return result;
}

function newVersion(blocks) {
  return { blocks, origins: blocks.map(block => ({ paragraph: Symbol(), spans: freshSpans(blockText(block).length) })) };
}

function sliceSpans(spans, start, end = Infinity) {
  const selected = [];
  let offset = 0;
  for (const span of spans) {
    const from = Math.max(0, start - offset), to = Math.min(span.length, end - offset);
    if (to > from) selected.push({ origin: span.origin, start: span.start + from, length: to - from });
    offset += span.length;
    if (offset >= end) break;
  }
  return selected;
}

function validPoint(blocks, point) {
  return Number.isInteger(point?.index) && point.index >= 0 && point.index < blocks.length &&
    Number.isInteger(point.offset) && point.offset >= 0 && point.offset <= blockText(blocks[point.index]).length;
}

function validSpan(blocks, span) {
  return validPoint(blocks, span?.start) && validPoint(blocks, span?.end) &&
    (span.start.index < span.end.index || (span.start.index === span.end.index && span.start.offset <= span.end.offset));
}

// Blink may exchange spaces and NBSP at the edge of a native edit. The
// canonical arrays retain the exact code units on either side of the edit.
function sameOutsideEdge(original, actual, trailing) {
  if (original === actual) return true;
  if (original.length !== actual.length) return false;
  const spaces = trailing ? /[ \u00a0]+$/ : /^[ \u00a0]+/;
  return original.replace(spaces, '') === actual.replace(spaces, '') &&
    (original.match(spaces)?.[0].length || 0) === (actual.match(spaces)?.[0].length || 0);
}

function mappedSplice(before, afterBlocks, span, allocation) {
  const old = before.blocks;
  if (!validSpan(old, span)) return null;
  const { start, end } = span;
  const last = afterBlocks.length - (old.length - end.index);
  if (last < start.index) return null;
  for (let index = 0; index < start.index; index++) {
    if (blockText(old[index]) !== blockText(afterBlocks[index])) return null;
  }
  for (let index = end.index + 1; index < old.length; index++) {
    if (blockText(old[index]) !== blockText(afterBlocks[last + index - end.index])) return null;
  }
  // Removing complete leading blocks can leave the following paragraph object
  // unchanged. Keep its original paragraph identity for later formatting.
  if (start.offset === 0 && end.offset === 0 && start.index < end.index && last === start.index &&
      afterBlocks.every((block,index) => block === old[index < start.index ? index : index + end.index - start.index])) {
    return before.origins.slice(0,start.index).concat(before.origins.slice(end.index));
  }
  const prefix = blockText(old[start.index]).slice(0, start.offset);
  const suffix = blockText(old[end.index]).slice(end.offset);
  const firstText = blockText(afterBlocks[start.index]), lastText = blockText(afterBlocks[last]);
  if (!sameOutsideEdge(prefix, firstText.slice(0, prefix.length), true) ||
      !sameOutsideEdge(suffix, lastText.slice(lastText.length - suffix.length), false)) return null;
  const origins = before.origins.slice(0, start.index);
  for (let index = start.index; index <= last; index++) {
    const first = index === start.index, final = index === last;
    const inserted = blockText(afterBlocks[index]).length - (first ? prefix.length : 0) - (final ? suffix.length : 0);
    if (inserted < 0) return null;
    origins.push({
      paragraph: first ? before.origins[start.index].paragraph : Symbol(),
      spans: compactSpans([
        ...(first ? sliceSpans(before.origins[start.index].spans, 0, start.offset) : []),
        ...freshSpans(inserted, allocation),
        ...(final ? sliceSpans(before.origins[end.index].spans, end.offset) : []),
      ]),
    });
  }
  return origins.concat(before.origins.slice(end.index + 1));
}

/** Multiple worker corrections expressed in the original block's UTF-16 coordinates. */
function mappedCorrections(before, after, edits) {
  if (!Array.isArray(edits) || before.blocks.length !== after.length) return null;
  const byIndex = new Map();
  for (const edit of edits) {
    if (!validSpan(before.blocks, edit) || edit.start.index !== edit.end.index || typeof edit.replacement !== 'string')
      return null;
    const index = edit.start.index;
    if (!byIndex.has(index)) byIndex.set(index, []);
    byIndex.get(index).push(edit);
  }
  const origins = before.origins.slice();
  for (let index = 0; index < after.length; index++) {
    const text = blockText(before.blocks[index]), replacements = byIndex.get(index);
    if (!replacements) {
      if (text !== blockText(after[index])) return null;
      continue;
    }
    replacements.sort((a, b) => a.start.offset - b.start.offset || a.end.offset - b.end.offset);
    const expected = [], spans = [], original = before.origins[index];
    let cursor = 0;
    for (const edit of replacements) {
      if (edit.start.offset < cursor || (edit.expected !== undefined &&
          text.slice(edit.start.offset, edit.end.offset) !== edit.expected)) return null;
      expected.push(text.slice(cursor, edit.start.offset), edit.replacement);
      spans.push(...sliceSpans(original.spans, cursor, edit.start.offset), ...freshSpans(edit.replacement.length));
      cursor = edit.end.offset;
    }
    expected.push(text.slice(cursor));
    if (expected.join('') !== blockText(after[index])) return null;
    spans.push(...sliceSpans(original.spans, cursor));
    origins[index] = { paragraph: original.paragraph, spans };
  }
  return origins;
}

function derive(before, change, allocation) {
  const { afterBlocks, span, edits } = change;
  let origins;
  if (before.blocks.length === afterBlocks.length &&
      before.blocks.every((block, index) => blockText(block) === blockText(afterBlocks[index]))) origins = before.origins;
  else {
    const owned = range => [range?.start, range?.end].every(point => !point?.sceneId || point.sceneId === change.sceneId);
    if (edits && Array.isArray(edits) && edits.every(owned)) origins = mappedCorrections(before, afterBlocks, edits);
    else if (!edits && owned(span)) origins = mappedSplice(before, afterBlocks, span, allocation);
  }
  return { sceneId: change.sceneId, before, after: origins ? { blocks: afterBlocks, origins } : newVersion(afterBlocks),
    opaque: !origins };
}

function selectionOrigins(version, slice, paragraphIndices) {
  const paragraphs = new Set(paragraphIndices.map(index => version.origins[index].paragraph)), characters = new Map();
  for (let index = slice.start.index; index <= slice.end.index; index++) {
    const start = index === slice.start.index ? slice.start.offset : 0;
    const end = index === slice.end.index ? slice.end.offset : blockText(version.blocks[index]).length;
    for (const span of sliceSpans(version.origins[index].spans, start, end)) {
      if (!characters.has(span.origin)) characters.set(span.origin, []);
      characters.get(span.origin).push({ start: span.start, end: span.start + span.length });
    }
  }
  for (const ranges of characters.values()) ranges.sort((left, right) => left.start - right.start);
  return { paragraphs, characters };
}

function projectedRanges(spans, selected) {
  const ranges = [];
  let offset = 0;
  for (const span of spans) {
    const intervals = selected.get(span.origin) || [];
    let low = 0, high = intervals.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (intervals[middle].end <= span.start) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < intervals.length && intervals[index].start < span.start + span.length; index++) {
      const range = intervals[index];
      const start = Math.max(range.start, span.start), end = Math.min(range.end, span.start + span.length);
      if (end <= start) continue;
      const from = offset + start - span.start, to = offset + end - span.start;
      if (ranges.at(-1)?.end === from) ranges.at(-1).end = to;
      else ranges.push({ start: from, end: to });
    }
    offset += span.length;
  }
  return ranges;
}

function transformBlock(block, start, end, paragraph, setters) {
  const result = transformSelectionFormat([block], {
    start: { index: 0, offset: start }, end: { index: 0, offset: end }, paragraphIndices: paragraph ? [0] : [],
  }, setters);
  return result.afterBlocks[0];
}

// Isolate each selected run fragment for a fragmented historical interval, so
// one long block is never rescanned in full for every disjoint selection.
function transformFragments(block, ranges, setters) {
  const runs = [];
  let offset = 0, rangeIndex = 0, changed = false;
  for (const run of block.runs) {
    const last = offset + run.text.length;
    let cursor = offset;
    while (cursor < last) {
      while (rangeIndex < ranges.length && ranges[rangeIndex].end <= cursor) rangeIndex++;
      const range = ranges[rangeIndex], selected = range && range.start <= cursor;
      const end = Math.min(last, selected ? range.end : range?.start ?? last);
      const piece = cursor === offset && end === last ? run : { ...run, text: run.text.slice(cursor - offset, end - offset) };
      if (selected) {
        const part = { runs: [piece] }, next = transformBlock(part, 0, piece.text.length, false, setters);
        changed ||= next !== part;
        runs.push(...next.runs);
      } else runs.push(piece);
      cursor = end;
    }
    if (!run.text.length) runs.push(run);
    offset = last;
  }
  if (changed) requireSavableManuscriptRuns(runs);
  return changed ? { ...block, runs } : block;
}

async function projectHistorical(version, target, setters, checkpoint) {
  if (target.cache.has(version)) return target.cache.get(version);
  let result;
  const character = setters.fontFamily !== undefined || setters.fontSize !== undefined;
  const paragraph = setters.alignment !== undefined || setters.lineHeight !== undefined;
  for (let index = 0; index < version.blocks.length; index++) {
    const pause = checkpoint();
    if (pause) await pause;
    const block = version.blocks[index], origin = version.origins[index];
    const ranges = character ? projectedRanges(origin.spans, target.characters) : [];
    const touch = paragraph && target.paragraphs.has(origin.paragraph);
    let next = block;
    if (ranges.length > 1) {
      next = transformFragments(block, ranges, setters);
      if (touch) next = transformBlock(next, 0, 0, true, setters);
    } else if (ranges.length || touch) next = transformBlock(block, ranges[0]?.start || 0, ranges[0]?.end || 0, touch, setters);
    if (next !== block) {
      result ||= version.blocks.slice();
      result[index] = next;
    }
  }
  const projected = result ? { blocks: result, origins: version.origins } : version;
  target.cache.set(version, projected);
  return projected;
}

const publicChange = (sceneId, before, after) => ({ sceneId, beforeBlocks: before.blocks, afterBlocks: after.blocks });

async function measureProjectedHistory(groups,cursor,checkpoint) {
  const versionSizes = new WeakMap(), blockSizes = new WeakMap(), scenes = new Map();
  const encoder = new TextEncoder();
  async function size(version) {
    const remembered = versionSizes.get(version);
    if (remembered !== undefined) return remembered;
    let serializedBlocks = 0, textUnits = 2 * Math.max(0, version.blocks.length - 1);
    for (const block of version.blocks) {
      const pause = checkpoint(); if (pause) await pause;
      let bytes = blockSizes.get(block);
      if (bytes === undefined) {
        bytes = encoder.encode(JSON.stringify(block)).length;
        blockSizes.set(block,bytes);
      }
      serializedBlocks += bytes;
      textUnits += blockText(block).length;
    }
    // Scenes are stored once in their own array and again in chapter.blocks.
    // Count array brackets and separators, including the empty-array case.
    const match = {
      payload: 2 + serializedBlocks * 2 + Math.max(0,version.blocks.length - 1) + version.blocks.length,
      serializedBlocks, textUnits,
    };
    versionSizes.set(version,match);
    return match;
  }
  async function groupDelta(group) {
    let result = 0;
    for (const change of group.changes) {
      const before = await size(change.before), after = await size(change.after);
      result += after.payload - before.payload;
      const textChanged = change.before.blocks.length !== change.after.blocks.length ||
        change.before.blocks.some((block,index) => {
          const other = change.after.blocks[index];
          return block !== other && blockText(block) !== blockText(other);
        });
      if (textChanged) {
        const scene = scenes.get(change.sceneId) || { serializedBlocks:0, quoteGrowth:0, mayRestoreQuote:false };
        scene.serializedBlocks = Math.max(scene.serializedBlocks,before.serializedBlocks,after.serializedBlocks);
        // An ordinary rebase only lengthens a range for an insertion inside it.
        // Its inverse intersects that same range and orphans it.
        scene.quoteGrowth += Math.abs(after.textUnits - before.textUnits);
        scene.mayRestoreQuote ||= group.kind === 'review' || group.kind === 'replace-all' || group.kind === 'spelling-correction';
        scenes.set(change.sceneId,scene);
      }
    }
    return result;
  }
  let growth = 0, cumulative = 0;
  for (let index = cursor - 1; index >= 0; index--) {
    cumulative -= await groupDelta(groups[index]);
    growth = Math.max(growth,cumulative);
  }
  cumulative = 0;
  for (let index = cursor; index < groups.length; index++) {
    cumulative += await groupDelta(groups[index]);
    growth = Math.max(growth,cumulative);
  }
  return { growth,scenes,hasHistory:groups.length > 0 };
}

/** In-memory manuscript history for one active project incarnation. Scene arrays are immutable snapshots. */
export function createManuscriptHistory() {
  let owner, revision = 0, cursor = 0, groups = [], named, groupOpen = false;
  const live = new Map();
  function reset(nextOwner) {
    texts.clear();
    owner = nextOwner; revision++; cursor = 0; groups = []; named = undefined; groupOpen = false; live.clear();
  }
  function availability(candidate) {
    const active = !!owner && owner === candidate;
    return { undo: active && cursor > 0, redo: active && cursor < groups.length,
      namedUndo: active && named?.direction === 'undo', namedRedo: active && named?.direction === 'redo' };
  }
  function invalidateNamed(candidate) {
    if (owner !== candidate) return;
    named = undefined; revision++;
  }
  function boundary() { groupOpen = false; }

  function record({ owner: candidate, changes, kind, beforeSelection, afterSelection, groupable = false, metadata }) {
    if (!owner || candidate !== owner || !Array.isArray(changes) || !changes.length) return false;
    const previous = groups[cursor - 1];
    const joinsPrevious = groupable && groupOpen && cursor === groups.length && previous?.groupable === groupable &&
      previous.kind === kind && changes.length === 1 && previous.changes.length === 1 &&
      previous.changes[0].sceneId === changes[0].sceneId && beforeSelection && equal(previous.afterSelection, beforeSelection);
    const allocation = joinsPrevious ? { ...previous.allocation } : { origin: Symbol(), next: 0 };
    const ids = new Set(), transitions = [], aliases = [];
    for (const change of changes) {
      const { sceneId, beforeBlocks, afterBlocks } = change;
      if (typeof sceneId !== 'string' || !sceneId || ids.has(sceneId) || !Array.isArray(beforeBlocks) || !Array.isArray(afterBlocks))
        throw historyError('E_HISTORY_INPUT', 'Invalid or duplicate manuscript history scene.');
      ids.add(sceneId);
      let before = live.get(sceneId) || newVersion(beforeBlocks);
      if (before.blocks !== beforeBlocks) {
        if (!equal(before.blocks, beforeBlocks)) throw historyError('E_HISTORY_STALE', 'A manuscript scene changed outside its recorded history.');
        before = { blocks: beforeBlocks, origins: before.origins };
      }
      if (equal(beforeBlocks, afterBlocks)) {
        if (live.has(sceneId) && live.get(sceneId).blocks !== afterBlocks)
          aliases.push([sceneId, { blocks: afterBlocks, origins: before.origins }]);
        continue;
      }
      transitions.push(derive(before, change, allocation));
    }
    if (!transitions.length && !aliases.length) return false;
    for (const [id, version] of aliases) live.set(id, version);
    revision++; named = undefined;
    if (!transitions.length) { boundary(); return false; }
    const records = metadata === undefined ? [] : [metadata];
    if (joinsPrevious) {
      const original = previous.changes[0], newest = transitions[0];
      groups[cursor - 1] = { ...previous, afterSelection, allocation, metadata: previous.metadata.concat(records),
        changes: [{ ...newest, before: original.before, opaque: original.opaque || newest.opaque }] };
    } else {
      groups.length = cursor;
      groups.push({ kind, changes: transitions, beforeSelection, afterSelection, groupable, allocation, metadata: records }); cursor++;
    }
    for (const change of transitions) live.set(change.sceneId, change.after);
    groupOpen = !!groupable;
    return true;
  }

  function token(candidate, expectedRevision, info, apply, signal) {
    const isCurrent = () => !!owner && owner === candidate && revision === expectedRevision && !signal?.aborted;
    return { ...info, isCurrent, commit() {
      if (!isCurrent()) return false;
      apply(); revision++; boundary(); return true;
    } };
  }
  function prepareNavigation(candidate, direction) {
    if (!availability(candidate)[direction] || !['undo', 'redo'].includes(direction)) return null;
    const undo = direction === 'undo', group = groups[undo ? cursor - 1 : cursor], changes = [];
    for (const item of group.changes) {
      const current = live.get(item.sceneId), from = undo ? item.after : item.before, to = undo ? item.before : item.after;
      if (!current || (current !== from && (current.origins !== from.origins || !equal(current.blocks, from.blocks)))) return null;
      changes.push(publicChange(item.sceneId, current, to));
    }
    return token(candidate, revision, { kind: group.kind, direction, changes, metadata: group.metadata,
      selection: undo ? group.beforeSelection : group.afterSelection }, () => {
      for (const item of group.changes) live.set(item.sceneId, undo ? item.before : item.after);
      cursor += undo ? -1 : 1; named = undefined;
    });
  }
  function installProjection(snapshot) {
    groups = snapshot.groups;
    for (const [id, version] of snapshot.versions) live.set(id, version);
  }
  function prepareNamed(candidate, direction) {
    if (!owner || candidate !== owner || !named || named.direction !== direction) return null;
    const undo = direction === 'undo', from = undo ? named.after : named.before, to = undo ? named.before : named.after;
    const changes = [];
    for (const [id, version] of from.versions) {
      if (live.get(id) !== version) return null;
      if (to.versions.get(id).blocks !== version.blocks) changes.push(publicChange(id, version, to.versions.get(id)));
    }
    return token(candidate, revision, { kind: 'selection-format', direction, changes, selection: named.selection, metadata: [] }, () => {
      installProjection(to); named.direction = undo ? 'redo' : 'undo';
    });
  }

  async function prepareFormat(candidate, { slices, setters, changes: supplied, selection, signal, yieldControl, workBudget } = {}) {
    if (!owner || candidate !== owner) throw historyError('E_HISTORY_STALE', 'The manuscript history owner changed.');
    // Only the optional format projection is fallible. Never trim existing undo or redo.
    let projectedBytes = groups.length * 128;
    function checkBudget() {
      if (workBudget && projectedBytes > workBudget())
        throw historyError('E_EDITOR_MEMORY', 'Insufficient memory for the history projection.');
    }
    function reserveVersion(blocks) {
      if (!workBudget) return;
      const available = workBudget() - projectedBytes;
      projectedBytes += 2 * estimateCopyBytes(blocks, available / 2) + blocks.length * 192;
      checkBudget();
    }
    checkBudget();
    const startRevision = revision, hold = groups.slice(), startCursor = cursor;
    let deadline = performance.now() + 10;
    const validate = () => {
      if (signal?.aborted) throw new DOMException('Selection formatting was canceled.', 'AbortError');
      if (owner !== candidate || revision !== startRevision) throw historyError('E_HISTORY_STALE', 'The manuscript changed during preparation.');
      checkBudget();
    };
    const checkpoint = () => {
      validate();
      if (performance.now() < deadline) return undefined;
      return Promise.resolve(yieldControl ? yieldControl() : new Promise(resolve => setTimeout(resolve, 0)))
        .then(() => { validate(); deadline = performance.now() + 10; });
    };
    validate();
    if (!Array.isArray(slices) || !slices.length) return null;
    const targets = new Map(), prev = new Map(), next = new Map(), changes = [];
    const suppliedById = supplied && new Map(supplied.map(change => [change.sceneId, change]));
    for (const { sceneId, beforeBlocks, slice } of slices) {
      const pause = checkpoint(); if (pause) await pause;
      if (targets.has(sceneId) || !Array.isArray(beforeBlocks) || !validSpan(beforeBlocks, slice))
        throw historyError('E_HISTORY_INPUT', 'Invalid manuscript selection slice.');
      reserveVersion(beforeBlocks);
      const version = live.get(sceneId) || newVersion(beforeBlocks);
      if (version.blocks !== beforeBlocks) throw historyError('E_HISTORY_STALE', 'The selected scene arrays changed.');
      const transform = transformSelectionFormat(beforeBlocks, slice, setters);
      if (!transform) throw historyError('E_HISTORY_INPUT', 'Invalid manuscript selection formatting.');
      const planned = suppliedById?.get(sceneId);
      if (suppliedById && (Boolean(planned) !== transform.changed || (planned &&
          (planned.beforeBlocks !== beforeBlocks || !equal(planned.afterBlocks, transform.afterBlocks)))))
        throw historyError('E_HISTORY_STALE', 'The formatting and history plans disagree.');
      const after = transform.changed ? { blocks: planned?.afterBlocks || transform.afterBlocks, origins: version.origins } : version;
      if (transform.changed) changes.push(publicChange(sceneId, version, after));
      targets.set(sceneId, { ...selectionOrigins(version, slice, transform.paragraphIndices), cache: new Map([[version, after]]) });
      prev.set(sceneId, version); next.set(sceneId, after);
    }
    if (suppliedById && (supplied.length !== suppliedById.size || suppliedById.size !== changes.length))
      throw historyError('E_HISTORY_INPUT', 'Unexpected scene in the formatting plan.');
    if (!changes.length) return null;
    const projectedGroups = [];
    for (const group of hold) {
      const pause = checkpoint(); if (pause) await pause;
      let replacement;
      for (let index = 0; index < group.changes.length; index++) {
        const item = group.changes[index], target = targets.get(item.sceneId);
        if (!target) continue;
        if (item.opaque) throw historyError('E_HISTORY_PROVENANCE', 'An earlier edit in a selected scene has no verified text mapping.');
        if (!target.cache.has(item.before)) reserveVersion(item.before.blocks);
        const before = await projectHistorical(item.before, target, setters, checkpoint);
        if (!target.cache.has(item.after)) reserveVersion(item.after.blocks);
        const after = await projectHistorical(item.after, target, setters, checkpoint);
        if (before !== item.before || after !== item.after) {
          replacement ||= group.changes.slice();
          replacement[index] = { ...item, before, after };
        }
      }
      projectedGroups.push(replacement ? { ...group, changes: replacement } : group);
    }
    validate();
    const saveRange = await measureProjectedHistory(projectedGroups,startCursor,checkpoint);
    validate();
    const before = { groups: hold, versions: prev }, after = { groups: projectedGroups, versions: next };
    return token(candidate, startRevision, { kind: 'selection-format', changes, selection, metadata: [],saveRange,projectedBytes }, () => {
      installProjection(after); named = { before, after, direction: 'undo', selection };
    }, signal);
  }
  return { reset, record, boundary, availability, invalidateNamed, prepareNavigation, prepareNamed, prepareFormat,
    setTextCacheLimit: texts.setLimit };
}
