import { manuscriptRunsFitProject } from './format-tools.mjs';
import { advanceListTail, compactListTail } from './section-list.mjs';
import { blocksWordCount } from './project-tools.mjs';

const MiB = 1024 * 1024;
const encoder = new TextEncoder();
const encodedBytes = (value) => encoder.encode(JSON.stringify(value)).byteLength;
const textOf = (block) => block.runs.map((run) => run.text).join('');
const lengthOf = (blocks) =>
  blocks.reduce((sum, block) => sum + textOf(block).length, 2 * Math.max(0, blocks.length - 1));
const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};

function equal(left, right) {
  if (Object.is(left, right)) return true;
  if (
    !left ||
    !right ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]))
  );
}

// Diff the rendered projection. Keep untouched canonical blocks byte-for-byte, including
// presentation details that Blink may normalize. Include a witness for an empty side
// so a later undo always identifies a real target after section splits or deletions.
export function sectionDelta(before, after, canonical = before) {
  if (before.length !== canonical.length || !before.length || !after.length) fail('E_SECTION_SHAPE');
  let start = 0,
    end = before.length,
    next = after.length;
  while (start < end && start < next && equal(before[start], after[start])) start++;
  if (start === end && start === next) return null;
  while (end > start && next > start && equal(before[end - 1], after[next - 1])) {
    end--;
    next--;
  }
  const replacement = after.slice(start, next);
  if (start === end || start === next) {
    if (start > 0) replacement.unshift(canonical[--start]);
    else replacement.push(canonical[end++]);
  }
  return { start, before: canonical.slice(start, end), after: replacement };
}

function createIndex(catalog) {
  if (!catalog?.projectId || !catalog.rootHash || !catalog.sections?.length) fail('E_SECTION_CATALOG');
  const rows = [],
    byId = new Map(),
    scenes = new Map();
  let listBefore = null;
  let words = 0,
    weight = 0;
  for (const entry of catalog.sections) {
    const { id, sceneId, blockCount, textLength } = entry;
    if (
      byId.has(id) ||
      !id ||
      !sceneId ||
      !Number.isSafeInteger(blockCount) ||
      blockCount < 1 ||
      !Number.isSafeInteger(textLength) ||
      textLength < 0 ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 1
    )
      fail('E_SECTION_CATALOG');
    const scene = scenes.get(sceneId) || { first: rows.length, end: rows.length, blocks: 0, length: 0 };
    if (scene.end !== rows.length) fail('E_SECTION_CATALOG');
    if (scene.first === rows.length) listBefore = null;
    const row = { ...entry, index: rows.length, start: scene.blocks, offset: scene.length, weight, listBefore };
    listBefore = advanceListTail(listBefore, entry.listTail);
    weight += textLength + 28 * blockCount;
    words += entry.words || 0;
    scene.blocks += blockCount;
    scene.length += textLength + 2;
    scene.end++;
    rows.push(row);
    byId.set(id, row);
    scenes.set(sceneId, scene);
  }
  return { catalog, rows, byId, scenes, words, weight, cache: new Map(), dirty: new Map() };
}

function position(index, row) {
  let start = row.start,
    offset = row.offset;
  for (const item of index.dirty.values()) {
    if (item.row.sceneId !== row.sceneId || item.row.index >= row.index) continue;
    start += item.blocks.length - item.row.blockCount;
    offset += item.length - item.row.textLength;
  }
  return { start, offset };
}

function resolve(index, sceneId, value, field) {
  const scene = index.scenes.get(sceneId);
  if (!scene || !Number.isSafeInteger(value) || value < 0) fail('E_SECTION_POSITION');
  let first = scene.first,
    end = scene.end;
  while (first + 1 < end) {
    const mid = (first + end) >>> 1;
    if (position(index, index.rows[mid])[field] <= value) first = mid;
    else end = mid;
  }
  while (first > scene.first && index.dirty.get(index.rows[first].id)?.blocks.length === 0) first--;
  return index.rows[first];
}

function cached(index, row) {
  return index.dirty.get(row.id) || index.cache.get(row.id);
}

function resident(bytes, count) {
  return bytes * 6 + count * 768 + 1024;
}

function cache(index, row, blocks) {
  if (row.blockCount !== blocks.length || row.textLength !== lengthOf(blocks)) fail('E_SECTION_SHAPE');
  index.cache.set(row.id, { blocks, size: resident(row.bytes, row.blockCount) });
}

function assignPatch(index, patch) {
  const { sceneId, start, before, after } = patch;
  if (!before?.length || !after?.length || !after.every((block) => manuscriptRunsFitProject(block.runs)))
    fail('E_SECTION_LIMIT');
  const first = resolve(index, sceneId, start, 'start');
  const last = resolve(index, sceneId, start + before.length - 1, 'start');
  const from = start - position(index, first).start;
  const to = start + before.length - position(index, last).start;
  const actual = [],
    changes = new Map(index.dirty);
  for (let cursor = first.index; cursor <= last.index; cursor++) {
    const row = index.rows[cursor];
    const blocks = cached(index, row)?.blocks;
    if (!blocks || row.sceneId !== sceneId) fail('E_SECTION_STALE');
    const left = row === first ? from : 0,
      right = row === last ? to : blocks.length;
    actual.push(...blocks.slice(left, right));
    const next = blocks.slice(0, left).concat(row === first ? after : [], blocks.slice(right));
    if (equal(next, blocks)) continue;
    if (equal(index.cache.get(row.id)?.blocks, next)) changes.delete(row.id);
    else {
      const bytes = encodedBytes(next);
      if (next.length > 8192 || bytes > 8 * MiB) fail('E_SECTION_LIMIT');
      const words = blocksWordCount(next);
      changes.set(row.id, {
        row,
        blocks: next,
        listTail: compactListTail(next),
        bytes,
        size: resident(bytes, next.length),
        words,
        length: next.length ? lengthOf(next) : -2,
      });
    }
  }
  if (!equal(actual, before)) fail('E_SECTION_STALE');
  if (changes.size > 512 || [...changes.values()].reduce((sum, item) => sum + item.bytes + 512, 0) > 16 * MiB - 1024)
    fail('E_SECTION_LIMIT');
  index.dirty = changes;
  // Only a list structure change can propagate beyond the edited records.
  // Advance over bounded metadata until the first unchanged continuation.
  let prior = first.listBefore;
  for (let cursor = first.index; cursor < index.scenes.get(sceneId).end; cursor++) {
    const row = index.rows[cursor];
    if (cursor > last.index && equal(row.listBefore, prior)) break;
    row.listBefore = prior;
    const item = changes.get(row.id);
    if (item?.blocks.length === 0) continue;
    prior = advanceListTail(prior, item ? item.listTail : row.listTail);
  }
}

// Acknowledgment can split a section into fresh IDs. Seed the committed cache from
// the submitted immutable arrays. Subsequent local patches use logical positions.
function acknowledge(index, catalog, submitted, tail) {
  const next = createIndex(catalog);
  if (catalog.projectId !== index.catalog.projectId || catalog.rootHash === index.catalog.rootHash)
    fail('E_SECTION_STALE');
  let cursor = 0;
  for (const previous of index.rows) {
    const change = submitted.get(previous.id);
    if (change && !change.blocks.length) continue;
    const row = next.rows[cursor++];
    if (row?.id !== previous.id || row.sceneId !== previous.sceneId || row.chapterId !== previous.chapterId)
      fail('E_SECTION_STALE');
    if (!change) {
      if (
        row.hash !== previous.hash ||
        row.blockCount !== previous.blockCount ||
        row.textLength !== previous.textLength
      )
        fail('E_SECTION_STALE');
      continue;
    }
    let remaining = change.blocks.length - row.blockCount;
    while (remaining > 0) {
      const suffix = next.rows[cursor++];
      if (
        !suffix ||
        suffix.sceneId !== previous.sceneId ||
        suffix.chapterId !== previous.chapterId ||
        index.byId.has(suffix.id)
      )
        fail('E_SECTION_STALE');
      remaining -= suffix.blockCount;
    }
    if (remaining !== 0) fail('E_SECTION_STALE');
  }
  if (cursor !== next.rows.length) fail('E_SECTION_STALE');
  for (const [id, item] of index.cache) {
    if (next.byId.get(id)?.hash === index.byId.get(id).hash && !submitted.has(id)) next.cache.set(id, item);
  }
  for (const [id, item] of submitted) {
    const row = next.byId.get(id);
    if (!item.blocks.length) {
      if (row) fail('E_SECTION_STALE');
      continue;
    }
    if (!row) fail('E_SECTION_STALE');
    let cursor = row.index,
      used = 0;
    while (used < item.blocks.length) {
      const part = next.rows[cursor++];
      if (!part || part.sceneId !== item.row.sceneId) fail('E_SECTION_STALE');
      cache(next, part, item.blocks.slice(used, used + part.blockCount));
      used += part.blockCount;
    }
  }
  for (const patch of tail) assignPatch(next, patch);
  return next;
}

function appendGrouped(stack, patch, merge) {
  const previous = stack.at(-1);
  if (
    merge &&
    previous &&
    previous.sceneId === patch.sceneId &&
    previous.start === patch.start &&
    previous.kind === patch.kind &&
    equal(previous.after, patch.before) &&
    patch.selectionBefore &&
    equal(previous.selectionAfter, patch.selectionBefore)
  ) {
    stack[stack.length - 1] = { ...patch, before: previous.before, selectionBefore: previous.selectionBefore };
    return;
  }
  stack.push(patch);
}

/** The live model is the committed catalog plus immutable local block replacements. */
export function createSectionBook({
  catalog,
  read,
  commit,
  formatAll,
  restoreRoot,
  getBudget,
  admit = () => true,
  onChange = () => {},
}) {
  let index = createIndex(catalog),
    pins = new Set(),
    loadPins = new Set(),
    generation = 0,
    request = 0;
  let saving,
    tail,
    exclusive = false,
    disposed = false,
    groupTime = 0,
    conflict = false;
  const past = [],
    future = [],
    pending = new Map(),
    savingPins = new Set();
  let historyBytes = 0;
  const budget = () => getBudget?.() || { cacheBytes: 16 * MiB, pressure: 'normal' };
  const bytes = (entries) => [...entries.values()].reduce((sum, item) => sum + item.size, 0);
  const checkActive = () => {
    if (disposed || conflict) fail('E_SECTION_STALE');
  };
  function state() {
    let words = index.words;
    for (const item of index.dirty.values()) words += item.words - (item.row.words || 0);
    return {
      rootHash: index.catalog.rootHash,
      dirty: index.dirty.size > 0,
      busy: !!saving || exclusive,
      canUndo: !!past.length,
      canRedo: !!future.length,
      generation,
      words,
      historyBytes,
      cachedBytes: bytes(index.cache) + bytes(index.dirty),
      cachedSections: index.cache.size,
      conflict,
    };
  }
  const notify = () => {
    if (!disposed) onChange(state());
  };
  function trim() {
    const { cacheBytes, pressure } = budget();
    let used = bytes(index.cache) + bytes(index.dirty);
    for (const [id, item] of index.cache) {
      if (pressure === 'normal' && used <= cacheBytes && index.cache.size <= 16) break;
      if (pins.has(id) || loadPins.has(id) || index.dirty.has(id) || savingPins.has(id)) continue;
      index.cache.delete(id);
      used -= item.size;
    }
  }

  async function load(row, optional = false, current = () => !disposed) {
    const owner = index;
    if (cached(owner, row)) {
      if (owner.cache.has(row.id)) {
        const item = owner.cache.get(row.id);
        owner.cache.delete(row.id);
        owner.cache.set(row.id, item);
      }
      return true;
    }
    if (optional && budget().pressure !== 'normal') return false;
    const key = owner.catalog.rootHash + ':' + row.id;
    if (pending.has(key)) return pending.get(key);
    while (pending.size >= 2) {
      await Promise.race([...pending.values()].map((task) => task.catch(() => false)));
      if (owner !== index || !current()) return false;
      if (pending.has(key)) return pending.get(key);
    }
    const size = resident(row.bytes, row.blockCount);
    trim();
    if (!admit({ bytes: size, purpose: optional ? 'prefetch' : 'visible' })) {
      if (optional) return false;
      fail('E_SECTION_BUDGET');
    }
    const task = (async () => {
      const reply = await read(row.id, owner.catalog.rootHash);
      if (disposed || owner !== index) return false;
      if (
        reply?.rootHash !== owner.catalog.rootHash ||
        reply.id !== row.id ||
        reply.hash !== row.hash ||
        !Array.isArray(reply.blocks)
      )
        fail('E_SECTION_STALE');
      cache(owner, row, reply.blocks);
      return true;
    })();
    pending.set(key, task);
    try {
      return await task;
    } finally {
      pending.delete(key);
      trim();
    }
  }

  function range(first, last) {
    const rows = [];
    for (let cursor = first; cursor <= last; cursor++) {
      const row = index.rows[cursor],
        item = row && cached(index, row);
      if (!item) fail('E_SECTION_STALE');
      if (item.blocks.length) rows.push({ ...row, ...position(index, row), blocks: item.blocks });
    }
    if (!rows.length) fail('E_SECTION_STALE');
    return rows;
  }

  async function windowAt(target, selection = []) {
    checkActive();
    const ticket = ++request,
      owner = index,
      revision = generation;
    const current = () => !disposed && ticket === request && owner === index && generation === revision;
    let first = target,
      last = target;
    for (const { sceneId, index: point } of selection) {
      const row = resolve(index, sceneId, point, 'start');
      first = Math.min(row.index, first);
      last = Math.max(row.index, last);
    }
    if (!index.rows[target] || last - first > 8) fail('E_SECTION_SELECTION');
    const required = Array.from({ length: last - first + 1 }, (_, i) => i + first);
    const keep = new Set(required.map((i) => index.rows[i].id));
    loadPins = keep;
    let total = 0;
    try {
      for (const cursor of required) {
        const row = owner.rows[cursor];
        total += row.bytes;
        await load(row, false, current);
        if (!current()) return null;
      }
      // Overscan remains contiguous. A denied neighbor never becomes a blank paragraph.
      for (let step = 0; step < 3 && last - first < 8; step++) {
        let added = false;
        for (const direction of [1, -1]) {
          const cursor = direction > 0 ? last + 1 : first - 1;
          const row = owner.rows[cursor];
          if (!row || total + row.bytes > 1024 * 1024 || last - first >= 8) continue;
          keep.add(row.id);
          const ready = await load(row, true, current);
          if (!current()) return null;
          if (!ready) continue;
          added = true;
          total += row.bytes;
          if (direction > 0) last++;
          else first--;
        }
        if (!added || last - first >= 4) break;
      }
      const result = range(first, last);
      const paintBytes = result.reduce((sum, row) => sum + row.bytes * 2 + row.blocks.length * 768, 0);
      if (!admit({ bytes: paintBytes, purpose: 'layout' })) fail('E_SECTION_BUDGET');
      pins = keep;
      return result;
    } finally {
      if (loadPins === keep) loadPins = new Set();
      trim();
    }
  }

  function boundary() {
    groupTime = 0;
  }
  function record(patch) {
    checkActive();
    if (exclusive) fail('E_SECTION_BUSY');
    const size = (encodedBytes(patch.before) + encodedBytes(patch.after)) * 3 + 512;
    const now = Date.now();
    const merge = groupTime > 0 && now - groupTime < 1300 && patch.kind === 'insertText';
    const proposed = { ...patch, size };
    const older = past.at(-1);
    const probe = older ? [older] : [];
    appendGrouped(probe, proposed, merge);
    const joined = older && probe.length === 1;
    const replacement = probe.at(-1);
    if (joined) replacement.size = (encodedBytes(replacement.before) + encodedBytes(replacement.after)) * 3 + 512;
    const extra = replacement.size - (joined ? older.size : 0);
    if (extra > 0 && !admit({ bytes: extra, purpose: 'history' })) fail('E_SECTION_BUDGET');
    if (!admit({ bytes: size, purpose: 'edit' })) fail('E_SECTION_BUDGET');
    if (tail) {
      const first = resolve(index, patch.sceneId, patch.start, 'start');
      const last = resolve(index, patch.sceneId, patch.start + patch.before.length - 1, 'start');
      for (let cursor = first.index; cursor <= last.index; cursor++) savingPins.add(index.rows[cursor].id);
    }
    assignPatch(index, patch);
    if (tail) appendGrouped(tail, patch, merge);
    if (joined) past.pop();
    past.push(replacement);
    historyBytes += extra - future.reduce((sum, item) => sum + item.size, 0);
    future.length = 0;
    groupTime = patch.kind === 'insertText' ? now : 0;
    generation++;
    notify();
  }

  async function save() {
    checkActive();
    if (saving) return saving;
    if (!index.dirty.size) return;
    const submitted = index.dirty;
    const changes = [...submitted.values()].map(({ row, blocks }) => ({ id: row.id, hash: row.hash, blocks }));
    const rootHash = index.catalog.rootHash;
    tail = [];
    for (const id of submitted.keys()) savingPins.add(id);
    saving = Promise.resolve()
      .then(() => commit({ rootHash, changes }))
      .then((next) => {
        if (disposed) return;
        const old = index;
        try {
          index = acknowledge(index, next, submitted, tail);
          const updated = new Set();
          for (const id of pins) {
            const row = old.byId.get(id);
            if (!row) continue;
            const first = position(old, row).start;
            const length = cached(old, row)?.blocks.length || 0;
            if (!length) continue;
            const start = resolve(index, row.sceneId, first, 'start').index;
            const end = resolve(index, row.sceneId, first + length - 1, 'start').index;
            for (let cursor = start; cursor <= end; cursor++) updated.add(index.rows[cursor].id);
          }
          pins = updated;
        } catch (error) {
          index = old;
          conflict = true;
          throw error;
        }
        generation++;
      })
      .finally(() => {
        saving = undefined;
        tail = undefined;
        savingPins.clear();
        trim();
        notify();
      });
    notify();
    return saving;
  }

  async function transact(operation) {
    checkActive();
    if (exclusive) fail('E_SECTION_BUSY');
    exclusive = true;
    request++;
    boundary();
    notify();
    try {
      if (saving) await saving;
      return await operation();
    } finally {
      exclusive = false;
      notify();
      trim();
    }
  }

  function replace(next) {
    if (next?.projectId !== index.catalog.projectId) fail('E_SECTION_STALE');
    index = createIndex(next);
    pins.clear();
    generation++;
  }

  async function format(setters, selection) {
    return transact(async () => {
      await save();
      const before = index.catalog.rootHash;
      const next = await formatAll({ rootHash: before, setters });
      if (before === next.rootHash) return;
      replace(next);
      past.push({ revision: true, before, after: next.rootHash, selection, size: 512 });
      historyBytes += 512 - future.reduce((sum, item) => sum + item.size, 0);
      future.length = 0;
    });
  }

  async function navigate(redo) {
    return transact(async () => {
      const stack = redo ? future : past;
      const entry = stack.at(-1);
      if (!entry) return null;
      if (entry.revision) {
        await save();
        replace(await restoreRoot({ rootHash: index.catalog.rootHash, targetHash: redo ? entry.after : entry.before }));
      } else {
        const patch = redo ? entry : { ...entry, before: entry.after, after: entry.before };
        const first = resolve(index, patch.sceneId, patch.start, 'start');
        const last = resolve(index, patch.sceneId, patch.start + patch.before.length - 1, 'start');
        for (let cursor = first.index; cursor <= last.index; cursor++) {
          const row = index.rows[cursor];
          pins.add(row.id);
          await load(row);
        }
        assignPatch(index, patch);
        generation++;
      }
      stack.pop();
      (redo ? past : future).push(entry);
      return (
        entry.selection ||
        (redo ? entry.selectionAfter : entry.selectionBefore) || {
          anchor: { sceneId: entry.sceneId, index: entry.start, offset: 0 },
          focus: { sceneId: entry.sceneId, index: entry.start, offset: 0 },
        }
      );
    });
  }

  return {
    get catalog() {
      return index.catalog;
    },
    get rows() {
      return index.rows;
    },
    get weight() {
      return index.weight;
    },
    byId: (id) => index.byId.get(id),
    locate: (sceneId, offset) => resolve(index, sceneId, offset, 'offset'),
    block: (sceneId, start) => resolve(index, sceneId, start, 'start'),
    position: (row) => position(index, row),
    sceneLength(sceneId) {
      const scene = index.scenes.get(sceneId);
      if (!scene) fail('E_SECTION_POSITION');
      const row = index.rows[scene.end - 1];
      return position(index, row).offset + (index.dirty.get(row.id)?.length ?? row.textLength);
    },
    state,
    windowAt,
    record,
    save,
    navigate,
    format,
    trim,
    boundary,
    cancel() {
      request++;
    },
    dispose() {
      disposed = true;
      request++;
      index.cache.clear();
      index.dirty.clear();
      past.length = future.length = 0;
      pending.clear();
    },
  };
}
