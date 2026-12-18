// Undo support is intentionally finite: 16 tickets, 1 MiB per ticket, 4 MiB
// total retained payload, and up to 2048 affected comments per correction.
// retainedBytes estimates cloned ticket payload; owner/scene/comment identity
// references are project-owned objects and are excluded from that estimate.
const DEFAULT_MAX_ENTRIES = 16;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_ENTRY_BYTES = 1024 * 1024;
const DEFAULT_MAX_ANCHORS = 2048;
const HASH_CHUNK_CODE_UNITS = 65536;
const yieldToEventLoop = () => new Promise((resolve) => setTimeout(resolve, 0));
function checkCurrent(check) {
  try {
    return typeof check !== 'function' || check();
  } catch {
    return false;
  }
}

export async function fingerprintSceneText(
  text,
  cryptoApi = globalThis.crypto,
  isCurrentCheck = () => true,
  yieldControl = yieldToEventLoop
) {
  if (typeof text !== 'string' || !cryptoApi?.subtle?.digest)
    throw new TypeError('WebCrypto SHA-256 is required for grammar correction history.');
  if (!checkCurrent(isCurrentCheck)) return undefined;
  const utf16le = new Uint8Array(text.length * 2);
  for (let start = 0; start < text.length; start += HASH_CHUNK_CODE_UNITS) {
    const end = Math.min(text.length, start + HASH_CHUNK_CODE_UNITS);
    for (let index = start; index < end; index++) {
      const code = text.charCodeAt(index),
        offset = index * 2;
      utf16le[offset] = code & 0xff;
      utf16le[offset + 1] = code >>> 8;
    }
    if (end < text.length) {
      if (!checkCurrent(isCurrentCheck)) return undefined;
      await yieldControl();
      if (!checkCurrent(isCurrentCheck)) return undefined;
    }
  }
  if (!checkCurrent(isCurrentCheck)) return undefined;
  const digest = await cryptoApi.subtle.digest('SHA-256', utf16le);
  if (!checkCurrent(isCurrentCheck)) return undefined;
  return Object.freeze({
    utf16Length: text.length,
    sha256: Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(''),
  });
}

export function sameSceneFingerprint(left, right) {
  return (
    !!left &&
    !!right &&
    left.utf16Length === right.utf16Length &&
    typeof left.sha256 === 'string' &&
    left.sha256 === right.sha256
  );
}

function cloneValue(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
  return value;
}

function valuesEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const leftArray = Array.isArray(left),
    rightArray = Array.isArray(right);
  if (leftArray !== rightArray) return false;
  const leftKeys = Object.keys(left),
    rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) if (!Object.hasOwn(right, key) || !valuesEqual(left[key], right[key])) return false;
  return true;
}

function ownsDocument(entry, { owner, projectId, scene, sceneId } = {}) {
  return entry.owner === owner && entry.projectId === projectId && entry.scene === scene && entry.sceneId === sceneId;
}

function commentAnchorOverlaps(anchor, start, end) {
  if (!anchor || anchor.state !== 'attached') return false;
  const anchorStart = anchor.start,
    anchorEnd = anchor.end;
  if (!Number.isSafeInteger(anchorStart) || !Number.isSafeInteger(anchorEnd)) return false;
  if (anchor.kind === 'cursor' || anchorStart === anchorEnd) return start <= anchorStart && anchorStart < end;
  return Math.max(start, anchorStart) < Math.min(end, anchorEnd);
}

function commentAnchorShifts(anchor, end) {
  if (!anchor || anchor.state !== 'attached' || !Number.isSafeInteger(anchor.start) || !Number.isSafeInteger(anchor.end)) return false;
  return anchor.start >= end;
}

/** Snapshot comments overlapped by a correction and, when requested, comments shifted after it. */
export function snapshotCorrectionAnchors(comments, { sceneId, start, end, includeShifted = false, maxAnchors = DEFAULT_MAX_ANCHORS } = {}) {
  if (
    typeof sceneId !== 'string' ||
    !sceneId ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start
  )
    return undefined;
  const matches = (comments || []).filter(
    (comment) => comment?.sceneId === sceneId && (commentAnchorOverlaps(comment.anchor, start, end) || (includeShifted && commentAnchorShifts(comment.anchor, end)))
  );
  if (matches.length > maxAnchors) return undefined;
  return matches.map((comment) => ({
    id: comment.id,
    commentRef: comment,
    anchor: cloneValue(comment.anchor),
    modifiedAt: comment.modifiedAt,
  }));
}

function rangesEqual(left, leftStart, right, rightStart, length) {
  if (
    length < 0 ||
    leftStart < 0 ||
    rightStart < 0 ||
    leftStart + length > left.length ||
    rightStart + length > right.length
  )
    return false;
  for (let offset = 0; offset < length; offset++)
    if (left.charCodeAt(leftStart + offset) !== right.charCodeAt(rightStart + offset)) return false;
  return true;
}

function isExactReplacement(before, after, { start, end, expected, replacement }) {
  if (
    typeof before !== 'string' ||
    typeof after !== 'string' ||
    before.length !== after.length - replacement.length + expected.length ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > before.length ||
    end - start !== expected.length ||
    before.slice(start, end) !== expected
  )
    return false;
  return (
    rangesEqual(before, 0, after, 0, start) &&
    rangesEqual(before, end, after, start + replacement.length, before.length - end) &&
    rangesEqual(replacement, 0, after, start, replacement.length)
  );
}

function estimateValueBytes(value, seen = new WeakSet()) {
  if (typeof value === 'string') return value.length * 2 + 16;
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return 16;
  if (typeof value !== 'object' || seen.has(value)) return 16;
  seen.add(value);
  let total = Array.isArray(value) ? 32 + value.length * 8 : 48;
  for (const [key, item] of Object.entries(value)) total += key.length * 2 + estimateValueBytes(item, seen);
  return total;
}

function anchorSnapshotBytes(snapshots) {
  return snapshots.reduce(
    (total, item) =>
      total +
      192 +
      String(item.id || '').length * 2 +
      estimateValueBytes(item.anchor) +
      (typeof item.modifiedAt === 'string' ? item.modifiedAt.length * 2 + 16 : 0),
    0
  );
}

function forwardPostStateBytes(states) {
  if (!(states instanceof Map)) return 0;
  let total = 32;
  for (const [id, state] of states) total += forwardPostItemBytes(id, state.anchor, state.modifiedAt);
  return total;
}

function forwardPostItemBytes(id, anchor, modifiedAt) {
  return (
    192 +
    String(id).length * 2 +
    estimateValueBytes(anchor) +
    (typeof modifiedAt === 'string' ? modifiedAt.length * 2 + 16 : 0)
  );
}

function ticketBytes(entry) {
  return (
    320 +
    anchorSnapshotBytes(entry.anchors) +
    forwardPostStateBytes(entry.forwardPostStates) +
    String(entry.projectId).length * 2 +
    String(entry.sceneId).length * 2 +
    entry.expected.length * 2 +
    entry.replacement.length * 2 +
    entry.beforeFingerprint.sha256.length +
    entry.afterFingerprint.sha256.length
  );
}

export function createGrammarCorrectionHistory({
  maxEntries = DEFAULT_MAX_ENTRIES,
  maxBytes = DEFAULT_MAX_BYTES,
  maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES,
  maxAnchors = DEFAULT_MAX_ANCHORS,
} = {}) {
  maxEntries = Number.isSafeInteger(maxEntries)
    ? Math.max(0, Math.min(DEFAULT_MAX_ENTRIES, maxEntries))
    : DEFAULT_MAX_ENTRIES;
  maxBytes = Number.isSafeInteger(maxBytes) ? Math.max(0, maxBytes) : DEFAULT_MAX_BYTES;
  maxEntryBytes = Number.isSafeInteger(maxEntryBytes)
    ? Math.max(0, Math.min(maxBytes, maxEntryBytes))
    : Math.min(maxBytes, DEFAULT_MAX_ENTRY_BYTES);
  maxAnchors = Number.isSafeInteger(maxAnchors)
    ? Math.max(0, Math.min(DEFAULT_MAX_ANCHORS, maxAnchors))
    : DEFAULT_MAX_ANCHORS;
  const entries = [];
  let nextId = 0,
    nextTransition = 0,
    nextActivation = 0;

  function totalBytes() {
    return entries.reduce((total, entry) => total + ticketBytes(entry), 0);
  }
  function trim() {
    while (entries.length && (entries.length > maxEntries || totalBytes() > maxBytes)) entries.shift();
  }
  function find(id) {
    return entries.find((entry) => entry.id === id);
  }
  function removeEntry(id) {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    entries.splice(index, 1);
    return true;
  }
  function owns(entry, { owner, projectId, scene, sceneId, configurationId, configurationVersion } = {}) {
    return (
      ownsDocument(entry, { owner, projectId, scene, sceneId }) &&
      entry.configurationId === configurationId &&
      entry.configurationVersion === configurationVersion
    );
  }

  return {
    hasFor(context) {
      return entries.some((entry) => owns(entry, context));
    },
    hasForDocument(context) {
      return entries.some((entry) => ownsDocument(entry, context));
    },
    async recordCorrection({
      owner,
      projectId,
      scene,
      sceneId,
      configurationId,
      configurationVersion,
      beforeText,
      afterText,
      start,
      end,
      expected,
      replacement,
      anchors,
      inputSequence,
      isCurrent,
    } = {}) {
      if (
        !maxEntries ||
        !owner ||
        typeof projectId !== 'string' ||
        !scene ||
        typeof sceneId !== 'string' ||
        typeof configurationId !== 'string' ||
        !Number.isSafeInteger(configurationVersion) ||
        typeof beforeText !== 'string' ||
        typeof afterText !== 'string' ||
        typeof expected !== 'string' ||
        !expected ||
        typeof replacement !== 'string' ||
        !replacement ||
        replacement === expected ||
        !Array.isArray(anchors) ||
        !anchors.length ||
        anchors.length > maxAnchors ||
        anchors.some((anchor) => !anchor?.id || !anchor.commentRef || !anchor.anchor) ||
        !isExactReplacement(beforeText, afterText, { start, end, expected, replacement }) ||
        !checkCurrent(isCurrent)
      )
        return undefined;
      const beforeFingerprint = await fingerprintSceneText(beforeText, globalThis.crypto, isCurrent);
      if (!beforeFingerprint || !checkCurrent(isCurrent)) return undefined;
      const afterFingerprint = await fingerprintSceneText(afterText, globalThis.crypto, isCurrent);
      if (!afterFingerprint || !checkCurrent(isCurrent)) return undefined;
      const id = `grammar-${++nextId}`,
        activationId = `activation-${++nextActivation}`;
      const entry = {
        id,
        owner,
        projectId,
        scene,
        sceneId,
        configurationId,
        configurationVersion,
        beforeFingerprint,
        afterFingerprint,
        start,
        end,
        expected,
        replacement,
        anchors: anchors.map((anchor) => ({
          id: anchor.id,
          commentRef: anchor.commentRef,
          anchor: cloneValue(anchor.anchor),
          modifiedAt: anchor.modifiedAt,
        })),
        lastInputSequence: Number.isSafeInteger(inputSequence) ? inputSequence : 0,
        state: 'applied',
        activationId,
        forwardPostStates: undefined,
        pendingUndoId: undefined,
        pendingUndoFingerprint: undefined,
      };
      if (ticketBytes(entry) > maxEntryBytes) return undefined;
      entries.push(entry);
      trim();
      return entries.includes(entry) ? { id, activationId } : undefined;
    },
    async matchHistoryTransition({
      inputType,
      owner,
      projectId,
      scene,
      sceneId,
      configurationId,
      configurationVersion,
      oldText,
      newText,
      inputSequence,
      allowConfigurationChange = false,
      isCurrent,
    } = {}) {
      const direction = inputType === 'historyUndo' ? 'undo' : inputType === 'historyRedo' ? 'redo' : undefined;
      if (
        !direction ||
        !owner ||
        !scene ||
        typeof oldText !== 'string' ||
        typeof newText !== 'string' ||
        !Number.isSafeInteger(inputSequence) ||
        !checkCurrent(isCurrent)
      )
        return undefined;
      const oldFingerprint = await fingerprintSceneText(oldText, globalThis.crypto, isCurrent);
      if (!oldFingerprint || !checkCurrent(isCurrent)) return undefined;
      const newFingerprint = await fingerprintSceneText(newText, globalThis.crypto, isCurrent);
      if (!newFingerprint || !checkCurrent(isCurrent)) return undefined;
      for (let index = entries.length - 1; index >= 0; index--) {
        const entry = entries[index];
        if (
          !(allowConfigurationChange
            ? ownsDocument(entry, { owner, projectId, scene, sceneId })
            : owns(entry, { owner, projectId, scene, sceneId, configurationId, configurationVersion })) ||
          inputSequence <= entry.lastInputSequence
        )
          continue;
        const from = direction === 'undo' ? entry.afterFingerprint : entry.beforeFingerprint,
          to = direction === 'undo' ? entry.beforeFingerprint : entry.afterFingerprint;
        if (!sameSceneFingerprint(oldFingerprint, from) || !sameSceneFingerprint(newFingerprint, to)) continue;
        if ((direction === 'undo' && entry.state !== 'applied') || (direction === 'redo' && entry.state !== 'undone'))
          continue;
        const transitionId = `transition-${++nextTransition}`;
        if (direction === 'undo') {
          entry.state = 'undone';
          entry.pendingUndoId = transitionId;
          entry.pendingUndoFingerprint = newFingerprint;
        } else {
          entry.state = 'applied';
          entry.activationId = `activation-${++nextActivation}`;
          entry.forwardPostStates = undefined;
          entry.pendingUndoId = undefined;
          entry.pendingUndoFingerprint = undefined;
        }
        entry.lastInputSequence = inputSequence;
        return {
          id: entry.id,
          direction,
          transitionId,
          activationId: entry.activationId,
          toFingerprint: to,
          edit: { start: entry.start, end: entry.end, expected: entry.expected, replacement: entry.replacement },
          anchorIds: entry.anchors.map((anchor) => anchor.id),
        };
      }
      return undefined;
    },
    captureForwardPostStates(id, activationId, states) {
      const entry = find(id);
      if (!entry || entry.activationId !== activationId || !Array.isArray(states)) return false;
      const allowed = new Set(entry.anchors.map((anchor) => anchor.id)),
        post = new Map(),
        postItemBytes = new Map();
      const baseBytes = ticketBytes({ ...entry, forwardPostStates: undefined });
      let postBytes = 32;
      for (const state of states) {
        if (!allowed.has(state?.id) || !state.anchor || typeof state.modifiedAt !== 'string') continue;
        const itemBytes = forwardPostItemBytes(state.id, state.anchor, state.modifiedAt),
          previousBytes = postItemBytes.get(state.id) || 0;
        postBytes += itemBytes - previousBytes;
        if (baseBytes + postBytes > maxEntryBytes) {
          removeEntry(id);
          return false;
        }
        const candidate = { anchor: cloneValue(state.anchor), modifiedAt: state.modifiedAt };
        post.set(state.id, candidate);
        postItemBytes.set(state.id, itemBytes);
      }
      entry.forwardPostStates = post;
      trim();
      return entries.includes(entry);
    },
    anchorRestores(
      id,
      transitionId,
      { owner, projectId, scene, sceneId, configurationId, configurationVersion, allowConfigurationChange = false, fingerprint, comments } = {}
    ) {
      const entry = find(id);
      if (
        !entry ||
        entry.state !== 'undone' ||
        entry.pendingUndoId !== transitionId ||
        !(allowConfigurationChange
          ? ownsDocument(entry, { owner, projectId, scene, sceneId })
          : owns(entry, { owner, projectId, scene, sceneId, configurationId, configurationVersion })) ||
        !sameSceneFingerprint(fingerprint, entry.beforeFingerprint) ||
        !sameSceneFingerprint(fingerprint, entry.pendingUndoFingerprint) ||
        !entry.forwardPostStates
      )
        return [];
      const live = new Map((comments || []).map((comment) => [comment.id, comment])),
        restores = [];
      for (const snapshot of entry.anchors) {
        const expected = entry.forwardPostStates.get(snapshot.id),
          comment = live.get(snapshot.id);
        if (
          !expected ||
          expected.anchor.state !== 'orphaned' ||
          comment !== snapshot.commentRef ||
          comment.modifiedAt !== expected.modifiedAt ||
          !valuesEqual(comment.anchor, expected.anchor)
        )
          continue;
        restores.push({ id: snapshot.id, commentRef: comment, anchor: cloneValue(snapshot.anchor) });
      }
      return restores;
    },
    finishUndo(id, transitionId) {
      const entry = find(id);
      if (!entry || entry.state !== 'undone' || entry.pendingUndoId !== transitionId) return false;
      entry.pendingUndoId = undefined;
      entry.pendingUndoFingerprint = undefined;
      return true;
    },
    drop(id) {
      return removeEntry(id);
    },
    clear() {
      entries.length = 0;
    },
    get size() {
      return entries.length;
    },
    get retainedBytes() {
      return totalBytes();
    },
  };
}
