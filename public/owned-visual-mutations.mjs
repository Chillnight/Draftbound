// A deliberately narrow journal for the layout controller's visual-only writes.
// Anything that cannot be matched exactly stays visible to the editor input cache.
export const OWNED_LAYOUT_MARKER = 'data-draftbound-large-prose-block';
export const OWNED_LAYOUT_SIZE_PROPERTY = '--draftbound-large-prose-intrinsic-block-size';

const ALLOWED_ATTRIBUTES = new Set([OWNED_LAYOUT_MARKER, 'style']);
const defaultScheduleMicrotask = (callback) => {
  if (typeof globalThis.queueMicrotask === 'function') globalThis.queueMicrotask(callback);
  else Promise.resolve().then(callback);
};

function attributeValue(target, name) {
  const value = target?.getAttribute?.(name);
  return value == null ? null : String(value);
}

function groupsFor(records) {
  const groups = new Map();
  for (const record of records || []) {
    if (record?.type !== 'attributes' || !record.target) continue;
    const name = String(record.attributeName || '').toLowerCase();
    if (!ALLOWED_ATTRIBUTES.has(name)) continue;
    let byName = groups.get(record.target);
    if (!byName) groups.set(record.target, (byName = new Map()));
    let list = byName.get(name);
    if (!list) byName.set(name, (list = []));
    list.push(record);
  }
  return groups;
}

/**
 * Tracks only layout marker and intrinsic-size transitions for one cache root generation.
 * Journal entries expire at the end of the microtask epoch in which the writes occur.
 */
export function createOwnedVisualMutationJournal({
  root,
  generation,
  maxEntries = 4096,
  scheduleMicrotask = defaultScheduleMicrotask,
} = {}) {
  const limit = Math.max(1, Math.floor(maxEntries) || 1);
  const byTarget = new Map();
  let size = 0;
  let overflowed = false;
  let epoch = 0;
  let expireScheduled = false;

  function clearGroup(target, name) {
    const byName = byTarget.get(target);
    if (!byName) return;
    const entries = byName.get(name);
    if (entries) {
      size -= entries.length;
      byName.delete(name);
    }
    if (!byName.size) byTarget.delete(target);
  }

  function scheduleExpiry() {
    if (expireScheduled) return;
    expireScheduled = true;
    const scheduledEpoch = epoch;
    scheduleMicrotask(() => {
      if (scheduledEpoch !== epoch) return;
      byTarget.clear();
      size = 0;
      overflowed = false;
      expireScheduled = false;
    });
  }

  function register({
    target,
    attributeName,
    before,
    after,
    authorSignatureBefore,
    authorSignatureAfter,
    getAuthorStyleSignature,
  } = {}) {
    const name = String(attributeName || '').toLowerCase();
    if (!target || !root || !ALLOWED_ATTRIBUTES.has(name) || Object.is(before, after)) return false;
    if (name === 'style' && (authorSignatureBefore === undefined || authorSignatureBefore !== authorSignatureAfter))
      return false;
    scheduleExpiry();
    if (overflowed) return false;
    if (size >= limit) {
      byTarget.clear();
      size = 0;
      overflowed = true;
      return false;
    }
    let byName = byTarget.get(target);
    if (!byName) byTarget.set(target, (byName = new Map()));
    let entries = byName.get(name);
    if (!entries) byName.set(name, (entries = []));
    entries.push({ root, generation, target, name, before, after, authorSignatureAfter, getAuthorStyleSignature });
    size++;
    return true;
  }

  function consume(records, { isTargetOwned = () => false, getAttribute = attributeValue } = {}) {
    const ownedRecords = new Set();
    const dirtyTargets = new Set();
    const groups = groupsFor(records);
    for (const [target, byName] of groups) {
      for (const [name, recordGroup] of byName) {
        const expected = byTarget.get(target)?.get(name) || [];
        let matches =
          !overflowed &&
          expected.length > 0 &&
          expected.length === recordGroup.length &&
          isTargetOwned(target, root, generation);
        if (matches) {
          for (let index = 0; index < expected.length; index++) {
            const entry = expected[index];
            const record = recordGroup[index];
            if (
              entry.root !== root ||
              entry.generation !== generation ||
              entry.target !== target ||
              entry.name !== name ||
              record.oldValue === undefined ||
              record.oldValue !== entry.before ||
              (index > 0 && expected[index - 1].after !== entry.before)
            ) {
              matches = false;
              break;
            }
          }
        }
        if (matches && getAttribute(target, name) !== expected.at(-1).after) matches = false;
        if (matches && name === 'style') {
          let finalSignature;
          try {
            finalSignature = expected.at(-1).getAuthorStyleSignature?.(target);
          } catch {
            finalSignature = undefined;
          }
          if (finalSignature === undefined || finalSignature !== expected.at(-1).authorSignatureAfter) matches = false;
        }
        if (matches) {
          for (const record of recordGroup) ownedRecords.add(record);
        } else dirtyTargets.add(target);
        clearGroup(target, name);
      }
    }
    return { ownedRecords, dirtyTargets };
  }

  function clear() {
    epoch++;
    byTarget.clear();
    size = 0;
    overflowed = false;
    expireScheduled = false;
  }

  function stats() {
    return { entries: size, overflowed };
  }

  return { register, consume, clear, stats };
}
