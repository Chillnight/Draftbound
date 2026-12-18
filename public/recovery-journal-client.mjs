// W7-BackupRecovery: renderer side of the crash-recovery journal (SCHNITTSTELLEN §7; DATENVERTRAG §6.3, §6.5, §6.8).
// W7-BackupRecovery: Pure module: no Node APIs, no hashes and no serialization of large data. Records and blob descriptors arrive as finished
// W7-BackupRecovery: bytes from the background worker (`collect`, `postBlob`); this module only schedules, sends, retries and clears them.
// W7-BackupRecovery: The same module provides the unit split of a project, which the storage worker uses as well (one key format).

import { requiredScrapSchema } from './scraps-model.mjs';
import { requiredBoardSchema } from './corkboard-creative-model.mjs';
import { requiredManuscriptImageSchema } from './manuscript-image-model.mjs';

export const RECOVERY_CLIENT_LIMITS = Object.freeze({
  idleMs: 750,
  maxWaitMs: 4000,
  retryDelaysMs: Object.freeze([500, 1000, 2000, 4000]),
  retryIntervalMs: 5000,
  unavailableAfterMs: 15000,
  // Larger changes use one pending project state instead of expanding the ordinary delta map.
  maxKeysPerRecord: 65_536,
  inlineCandidates: 8,
});

// W7-BackupRecovery: project fields that are not journaled as `core:` units (DATENVERTRAG §6.3). `snapshots` belongs to the
// W7-BackupRecovery: snapshot store and is kept from the base; `chapters` is split into `structure` and `scene:<id>`.
export const SKIPPED_PROJECT_FIELDS = Object.freeze(['id', 'schemaVersion', 'chapters', 'snapshots']);

const FIELD_RE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const SCENE_ID_RE = /^[\w.-]{1,200}$/;
const SKIPPED = new Set(SKIPPED_PROJECT_FIELDS);
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const transientStartupErrors = new Set(['E_STORAGE_BUSY', 'E_STORAGE_TIMEOUT', 'E_STORAGE_UNAVAILABLE', 'connection']);

// Reuse the key if a reply was lost after the server had already created the base.
// Only the current project may retry. A conflicting or unverified revision is never accepted.
export async function requestRecoveryBase(identity, { isCurrent, fetchImpl = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const body = JSON.stringify(identity);
  for (let attempt = 0; ; attempt++) {
    let code;
    try {
      const response = await fetchImpl('/api/recovery/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      });
      const result = await response.json();
      if (response.ok) {
        // A replay of this key may return an existing base, but never a used journal.
        if (typeof result?.created !== 'boolean' || result.seq !== 1 || !isCount(result.baseVersion))
          code = 'invalid-response';
        else if (identity.expectedVersion !== undefined && result.baseVersion !== identity.expectedVersion)
          code = 'E_STORAGE_CONFLICT';
        else return result.baseVersion;
      } else {
        code = result?.reason === 'memory-pressure' ? 'memory-pressure' : result?.code;
      }
    } catch (error) {
      code = error instanceof TypeError ? 'connection' : 'invalid-response';
    }
    if (attempt || !isCurrent() || !transientStartupErrors.has(code))
      throw Object.assign(new Error('Recovery base unavailable.'), { code });
    await wait(RECOVERY_CLIENT_LIMITS.retryDelaysMs[0]);
    if (!isCurrent()) throw new Error('Recovery session changed.');
  }
}

/** W7-BackupRecovery: true for the unit keys of DATENVERTRAG §6.3: `core:<Feld>`, `structure`, `scene:<sceneId>`. */
export function isUnitKey(key) {
  if (typeof key !== 'string') return false;
  if (key === 'structure') return true;
  if (key.startsWith('scene:')) return SCENE_ID_RE.test(key.slice(6));
  if (!key.startsWith('core:')) return false;
  const field = key.slice(5);
  return FIELD_RE.test(field) && !SKIPPED.has(field);
}

/** W7-BackupRecovery: the area of the summary (SCHNITTSTELLE §7) a unit key belongs to. */
export function areaOfUnitKey(key) {
  if (key === 'structure' || key.startsWith('scene:')) return 'manuscript';
  if (key === 'core:world' || key === 'core:relationships' || key === 'core:timeline') return 'world';
  if (key === 'core:notes' || key === 'core:research' || key === 'core:scraps') return 'notes';
  if (key === 'core:comments') return 'comments';
  return 'settings';
}

/**
 * W7-BackupRecovery: splits a project into journal units (DATENVERTRAG §6.3). Every field except the skipped ones becomes a
 * `core:` unit, the chapter structure becomes `structure` (chapters without scenes, plus `sceneIds`), every scene becomes
 * `scene:<id>`. Values are returned as they are; the caller serializes them in the background.
 */
export function splitProjectUnits(project) {
  if (!isPlainObject(project)) throw new TypeError('project must be an object.');
  const units = {};
  for (const [field, value] of Object.entries(project)) {
    if (!SKIPPED.has(field)) units[`core:${field}`] = value;
  }
  const chapters = Array.isArray(project.chapters) ? project.chapters : [];
  // W7-BackupRecovery (Opus, after acceptance A5): chapters[].blocks is derived from the scenes (project.mjs flattenScenes,
  // DATENVERTRAG §3.2) and is never journaled; a stale copy would win over a changed single scene in validateProject.
  units.structure = chapters.map(({ scenes, blocks: _derived, ...chapter }) => ({
    ...chapter,
    sceneIds: (Array.isArray(scenes) ? scenes : []).map((scene) => scene.id),
  }));
  for (const chapter of chapters) {
    for (const scene of Array.isArray(chapter.scenes) ? chapter.scenes : []) units[`scene:${scene.id}`] = scene;
  }
  return units;
}

/** A small delta cannot require a full checkpoint in the worker. Freeze only the units it needs. */
export function recoveryJobSource(project, request) {
  if (request.kind !== 'units') return {};
  if (request.full || request.keys.length > RECOVERY_CLIENT_LIMITS.inlineCandidates) return { project };
  const units = splitProjectUnits(project);
  return { selected: Object.fromEntries(request.keys.map(key => [key, units[key] ?? null])) };
}

/**
 * W7-BackupRecovery: joins units back into a project. `base` supplies the skipped fields (id, schemaVersion, snapshots);
 * `units` is a Map (or object) from unit key to value; `null` values delete the unit. A structure entry that names a scene
 * without a `scene:` unit raises an error, because the journal never writes such a state.
 */
export function joinProjectUnits(base, units) {
  const map = units instanceof Map ? units : new Map(Object.entries(units));
  const project = {};
  for (const field of SKIPPED_PROJECT_FIELDS) {
    if (base && Object.hasOwn(base, field)) project[field] = base[field];
  }
  for (const [key, value] of map) {
    if (key.startsWith('core:') && value !== null) project[key.slice(5)] = value;
  }
  for (const key of [...map.keys()]) {
    if (key.startsWith('core:') && map.get(key) === null) delete project[key.slice(5)];
  }
  const structure = map.get('structure');
  const chapters = Array.isArray(structure) ? structure : [];
  project.chapters = chapters.map(({ sceneIds, blocks: _derived, ...chapter }) => {
    const ids = Array.isArray(sceneIds) ? sceneIds : [];
    const scenes = ids.map((id) => {
      const scene = map.get(`scene:${id}`);
      if (scene === undefined || scene === null)
        throw new Error('W7-BackupRecovery: structure names a scene without a unit.');
      return scene;
    });
    return { ...chapter, scenes };
  });
  // The first board edit can reach the journal before project.json has been upgraded.
  if (Object.hasOwn(project.workspace ?? {}, 'corkboard')) {
    project.schemaVersion = Math.max(project.schemaVersion, requiredBoardSchema(project.workspace));
  }
  project.schemaVersion = Math.max(project.schemaVersion, requiredScrapSchema(project));
  project.schemaVersion = Math.max(project.schemaVersion, requiredManuscriptImageSchema(project));
  return project;
}

const MAX_JOB_TIMER_MS = 60 * 60 * 1000;

function fail(message) {
  throw new TypeError(`W7-BackupRecovery: ${message}`);
}

// Older unit senders only return a sequence. A full checkpoint requires explicit durability.
function acknowledged(answer, full) {
  return isPlainObject(answer) && isCount(answer.seq) && answer.seq > 0 &&
    (answer.durable === true || (!full && answer.durable === undefined));
}

/**
 * W7-BackupRecovery: creates the renderer journal client (SCHNITTSTELLE §7). Options:
 *   post(record: Uint8Array, { clientSeq }) -> { seq, durable, duplicate }   resolves only after the server's sync
 *   postBlob(bytes: Uint8Array, { kind, size, sha256 }) -> { blob }  sends one blob before the record that names it
 *   collect(request) -> { record: Uint8Array, blobs: [{ bytes, kind, size, sha256 }], full?: true }  built by the background worker
 *       request: { kind: 'units', keys, generation, full?: true } | { kind: 'series', seriesId, seriesGeneration, baseSeriesVersion }
 *                | { kind: 'form', formGeneration, form: object|null }
 * Returns { noteChange, noteSeries, noteForm, noteSaved, flush, dispose, stats }.
 * Every commit keeps its bytes and clientSeq until the server has answered, so a repeated send after a lost answer is
 * a duplicate and never a different record (DATENVERTRAG §6.3, B6).
 * Events (onEvent): 'recovery-unavailable' after 15 s of failures, 'recovery-available' after a recovery, and
 * 'recovery-session-lost' once when the server answers E_STORAGE_NOT_FOUND (the session was discarded): the open items
 * stay in this client (keys, seriesIds, form in the event), nothing more is sent, and the wiring starts a new session.
 */
export function createRecoveryJournal(options = {}) {
  const { post, postBlob, collect } = options;
  if (typeof post !== 'function' || typeof postBlob !== 'function' || typeof collect !== 'function')
    fail('post, postBlob and collect are required.');
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? setTimeout;
  const clearTimer = options.clearTimer ?? clearTimeout;
  const idleMs = options.idleMs ?? RECOVERY_CLIENT_LIMITS.idleMs;
  const maxWaitMs = options.maxWaitMs ?? RECOVERY_CLIENT_LIMITS.maxWaitMs;
  const retryDelaysMs = options.retryDelaysMs ?? RECOVERY_CLIENT_LIMITS.retryDelaysMs;
  const retryIntervalMs = options.retryIntervalMs ?? RECOVERY_CLIENT_LIMITS.retryIntervalMs;
  const unavailableAfterMs = options.unavailableAfterMs ?? RECOVERY_CLIENT_LIMITS.unavailableAfterMs;
  const onEvent = options.onEvent ?? (() => {});
  if (typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function')
    fail('clock and timer functions are required.');
  if (![idleMs, maxWaitMs, retryIntervalMs, unavailableAfterMs].every(isCount))
    fail('timing values must be non-negative integers.');
  const firstClientSeq = options.firstClientSeq ?? 1;
  if (!Number.isSafeInteger(firstClientSeq) || firstClientSeq < 1) fail('firstClientSeq must be a positive integer.');

  const units = new Map(); // key -> { generation, at } (not yet durable)
  let fullState = null; // A token survives retries. A later full edit gets its own token.
  const series = new Map(); // seriesId -> { seriesGeneration, baseSeriesVersion, at }
  let form = null; // { formGeneration, form, at } (not yet durable)
  let formCounter = 0;
  let unitGeneration = 0;
  let lastChangeAt = null;
  let durableGeneration = 0;
  let savedVersion = null;
  let savedGeneration = 0;
  let nextClientSeq = firstClientSeq;
  let job = null; // prepared commit, kept until the server has answered
  // Only the last fully acknowledged board set in this session can be reused.
  const acknowledgedBoards = new Set();
  let running = null; // promise of the attempt in progress
  let timer = null;
  let timerAt = null;
  let disposed = false;
  let flushing = false;
  let attempt = 0;
  let nextRetryAt = null;
  let failingSince = null;
  let unavailableNotified = false;
  let lastFailed = false;
  let currentCovers = null; // items of the commit in preparation or in flight; changes to them start a new epoch
  // W7-BackupRecovery: the server answered E_STORAGE_NOT_FOUND, so the session was discarded. Nothing is sent to it any more;
  // the open changes stay in this client, and the wiring starts a new session (SCHNITTSTELLE §7, DATENVERTRAG §6.7).
  let sessionLost = false;
  const counters = { commits: 0, retries: 0, lastCommitAt: null, lastLatencyMs: null, lastErrorCode: null };

  const hasPending = () => fullState !== null || units.size > 0 || series.size > 0 || form !== null;

  function oldestPendingAt() {
    let oldest = fullState?.at ?? Infinity;
    for (const entry of units.values()) oldest = Math.min(oldest, entry.at);
    for (const entry of series.values()) oldest = Math.min(oldest, entry.at);
    if (form) oldest = Math.min(oldest, form.at);
    return oldest;
  }

  function nextDeadline() {
    if (!hasPending()) return null;
    if (nextRetryAt !== null) return nextRetryAt;
    return Math.min(lastChangeAt + idleMs, oldestPendingAt() + maxWaitMs);
  }

  function clearScheduled() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    timerAt = null;
  }

  function armTimer(deadline) {
    if (timer !== null && timerAt <= deadline) return;
    clearScheduled();
    const delay = Math.min(MAX_JOB_TIMER_MS, Math.max(0, deadline - now()));
    timerAt = deadline;
    timer = setTimer(onTimer, delay);
  }

  function schedule() {
    if (disposed || running !== null) return;
    if (sessionLost) {
      clearScheduled();
      return;
    }
    const deadline = nextDeadline();
    if (deadline === null) {
      clearScheduled();
      return;
    }
    armTimer(deadline);
  }

  function onTimer() {
    timer = null;
    timerAt = null;
    if (disposed || sessionLost || running !== null) return;
    const deadline = nextDeadline();
    if (deadline === null) return;
    if (deadline > now()) {
      armTimer(deadline);
      return;
    }
    runAttempt().catch(() => {});
  }

  // W7-BackupRecovery: Takes the pending items that one record will cover. Units first, then one series, then the form.
  function takeCovers() {
    if (fullState) {
      return {
        kind: 'units', fullState, keys: [], map: new Map(),
        generation: fullState.generation, oldestAt: fullState.at,
        request: { kind: 'units', keys: [], generation: fullState.generation, full: true },
      };
    }
    if (units.size > 0) {
      const keys = [];
      let generation = 0;
      let oldest = Infinity;
      for (const [key, entry] of units) {
        keys.push([key, entry.generation]);
        generation = Math.max(generation, entry.generation);
        oldest = Math.min(oldest, entry.at);
      }
      return {
        kind: 'units',
        keys,
        map: new Map(keys),
        generation,
        oldestAt: oldest,
        request: { kind: 'units', keys: keys.map(([key]) => key), generation },
      };
    }
    if (series.size > 0) {
      const [seriesId, entry] = series.entries().next().value;
      return {
        kind: 'series',
        seriesId,
        seriesGeneration: entry.seriesGeneration,
        oldestAt: entry.at,
        request: {
          kind: 'series',
          seriesId,
          seriesGeneration: entry.seriesGeneration,
          baseSeriesVersion: entry.baseSeriesVersion,
        },
      };
    }
    if (form) {
      return {
        kind: 'form',
        formGeneration: form.formGeneration,
        oldestAt: form.at,
        request: { kind: 'form', formGeneration: form.formGeneration, form: form.form },
      };
    }
    return null;
  }

  async function sendJob(prepared) {
    for (const blob of prepared.blobs) {
      if (blob.board && acknowledgedBoards.has(blob.sha256)) continue;
      const stored = await postBlob(blob.bytes, { kind: blob.kind, size: blob.size, sha256: blob.sha256 });
      if (
        !isPlainObject(stored) ||
        !isPlainObject(stored.blob) ||
        stored.blob.size !== blob.size ||
        stored.blob.sha256 !== blob.sha256
      ) {
        const error = new Error('The server stored a different blob.');
        error.code = 'E_STORAGE_CORRUPT';
        throw error;
      }
    }
    const answer = await post(prepared.record, { clientSeq: prepared.clientSeq });
    if (!acknowledged(answer, prepared.full)) {
      const error = new Error('The server did not confirm the record.');
      error.code = 'E_STORAGE_UNAVAILABLE';
      throw error;
    }
    return answer;
  }

  function onSuccess(current) {
    const { covers } = current;
    if (covers.kind === 'units') {
      if (covers.fullState && covers.fullState === fullState) fullState = null;
      if (current.full || covers.map.has('core:workspace')) {
        acknowledgedBoards.clear();
        for (const blob of current.blobs) if (blob.board) acknowledgedBoards.add(blob.sha256);
      }
      for (const [key, generation] of covers.keys) {
        const entry = units.get(key);
        if (entry && entry.generation <= generation) units.delete(key);
      }
      durableGeneration = Math.max(durableGeneration, covers.generation);
    } else if (covers.kind === 'series') {
      const entry = series.get(covers.seriesId);
      if (entry && entry.seriesGeneration <= covers.seriesGeneration) series.delete(covers.seriesId);
    } else if (form && form.formGeneration <= covers.formGeneration) {
      form = null;
    }
    counters.commits += 1;
    counters.lastCommitAt = now();
    counters.lastLatencyMs = counters.lastCommitAt - covers.oldestAt;
    counters.lastErrorCode = null;
    if (unavailableNotified) onEvent({ type: 'recovery-available' });
    attempt = 0;
    nextRetryAt = null;
    failingSince = null;
    unavailableNotified = false;
    lastFailed = false;
    job = null;
    currentCovers = null;
  }

  // W7-BackupRecovery: the session is gone. The open items stay pending here, one event tells the wiring, and no timer or
  // retry runs against the lost session. The prepared bytes belong to that session and are dropped.
  function markSessionLost() {
    sessionLost = true;
    job = null;
    currentCovers = null;
    nextRetryAt = null;
    clearScheduled();
    onEvent({
      type: 'recovery-session-lost',
      at: now(),
      keys: [...units.keys()],
      full: fullState !== null,
      seriesIds: [...series.keys()],
      form: form !== null,
    });
  }

  function onFailure(error) {
    // On retry resend all the prepared blobs. The record and clientSeq never change.
    acknowledgedBoards.clear();
    lastFailed = true;
    counters.retries += 1;
    counters.lastErrorCode = typeof error?.code === 'string' ? error.code : 'unknown';
    if (counters.lastErrorCode === 'E_STORAGE_NOT_FOUND') {
      markSessionLost();
      return;
    }
    if (failingSince === null) failingSince = now();
    const delay = retryDelaysMs[attempt] ?? retryIntervalMs;
    attempt += 1;
    nextRetryAt = now() + delay;
    if (!unavailableNotified && now() - failingSince >= unavailableAfterMs) {
      unavailableNotified = true;
      onEvent({ type: 'recovery-unavailable', since: failingSince, code: counters.lastErrorCode });
    }
  }

  // W7-BackupRecovery: One attempt: prepare the record (once per commit), send it, and clear the covered items on success.
  async function doAttempt() {
    lastFailed = false;
    if (job === null) {
      const covers = takeCovers();
      if (covers === null) return true;
      currentCovers = covers;
      let prepared;
      try {
        prepared = await collect(covers.request);
        if (!isPlainObject(prepared) || !(prepared.record instanceof Uint8Array))
          fail('collect must return { record: Uint8Array, blobs }.');
      } catch (error) {
        onFailure(error);
        return false;
      }
      job = {
        covers,
        clientSeq: nextClientSeq,
        record: prepared.record,
        full: prepared.full === true,
        blobs: Array.isArray(prepared.blobs) ? prepared.blobs : [],
      };
      nextClientSeq += 1;
    }
    const current = job;
    try {
      await sendJob(current);
    } catch (error) {
      onFailure(error);
      return false;
    }
    onSuccess(current);
    return true;
  }

  function runAttempt() {
    if (disposed || sessionLost) return Promise.resolve(false);
    if (running !== null) return running;
    running = (async () => {
      try {
        return await doAttempt();
      } finally {
        running = null;
        if (!disposed) schedule();
      }
    })();
    return running;
  }

  function resolveFlush() {
    flushing = false;
  }

  return Object.freeze({
    noteChange({ keys, generation, full = false } = {}) {
      if (disposed) return;
      if (!Array.isArray(keys) || keys.length === 0) fail('keys must be a non-empty array.');
      if (!isCount(generation)) fail('generation must be a non-negative integer.');
      if (!keys.every(isUnitKey)) fail('keys must be unit keys.');
      const at = now();
      const max = RECOVERY_CLIENT_LIMITS.maxKeysPerRecord;
      const coalesceFull = fullState !== null && currentCovers?.fullState !== fullState;
      if (full || coalesceFull || keys.length > max ||
          (units.size + keys.length > max && new Set([...units.keys(), ...keys]).size > max)) {
        let oldest = coalesceFull ? fullState.at : at;
        for (const entry of units.values()) oldest = Math.min(oldest, entry.at);
        units.clear();
        unitGeneration = Math.max(unitGeneration, generation);
        fullState = { generation: unitGeneration, at: oldest };
        lastChangeAt = at;
        schedule();
        return;
      }
      for (const key of keys) {
        const previous = units.get(key);
        // W7-BackupRecovery: A change to an item of the commit in flight starts a new unsaved epoch (its own first-change time).
        const fresh =
          previous === undefined ||
          (currentCovers !== null && currentCovers.kind === 'units' && currentCovers.map.has(key));
        units.set(key, { generation: Math.max(generation, previous?.generation ?? 0), at: fresh ? at : previous.at });
      }
      unitGeneration = Math.max(unitGeneration, generation);
      lastChangeAt = at;
      schedule();
    },

    noteSeries({ seriesId, seriesGeneration, baseSeriesVersion } = {}) {
      if (disposed) return;
      if (typeof seriesId !== 'string' || seriesId.length === 0 || seriesId.length > 200) fail('seriesId is invalid.');
      if (!isCount(seriesGeneration)) fail('seriesGeneration must be a non-negative integer.');
      const previous = series.get(seriesId);
      const at = now();
      const fresh =
        previous === undefined ||
        (currentCovers !== null && currentCovers.kind === 'series' && currentCovers.seriesId === seriesId);
      series.set(seriesId, {
        seriesGeneration: Math.max(seriesGeneration, previous?.seriesGeneration ?? 0),
        baseSeriesVersion: baseSeriesVersion ?? null,
        at: fresh ? at : previous.at,
      });
      lastChangeAt = at;
      schedule();
    },

    noteForm(value) {
      if (disposed) return;
      if (value !== null && !isPlainObject(value)) fail('form must be an object or null.');
      formCounter += 1;
      const at = now();
      const fresh = form === null || (currentCovers !== null && currentCovers.kind === 'form');
      form = { formGeneration: formCounter, form: value, at: fresh ? at : form.at };
      lastChangeAt = at;
      schedule();
    },

    // W7-BackupRecovery: Local display only: the saved mark of the journal comes from the server's `saved` record (DATENVERTRAG §6.4).
    noteSaved({ version, generation } = {}) {
      if (!isCount(version) || !isCount(generation)) fail('noteSaved needs version and generation.');
      savedVersion = version;
      savedGeneration = Math.max(savedGeneration, generation);
    },

    async flush() {
      if (disposed) return;
      flushing = true;
      try {
        for (let rounds = 0; hasPending() && !disposed && !sessionLost && rounds < 10_000; rounds += 1) {
          await (running ?? runAttempt());
          if (lastFailed || sessionLost) break;
        }
      } finally {
        resolveFlush();
      }
    },

    dispose() {
      disposed = true;
      acknowledgedBoards.clear();
      clearScheduled();
    },

    stats() {
      return {
        pendingKeys: units.size + (fullState ? 1 : 0),
        pendingFull: fullState !== null || job?.full === true,
        pendingSeries: series.size,
        pendingForm: form !== null,
        formGeneration: formCounter, // W7-BackupRecovery (N-R3): newest form generation given to noteForm (0 before the first)
        unitGeneration,
        durableGeneration,
        savedVersion,
        savedGeneration,
        lastCommitAt: counters.lastCommitAt,
        lastLatencyMs: counters.lastLatencyMs,
        commits: counters.commits,
        retries: counters.retries,
        failingSince,
        lastErrorCode: counters.lastErrorCode,
        sessionLost,
        flushing,
      };
    },
  });
}

/**
 * W7-BackupRecovery: one-time migration of the browser draft (IndexedDB `draftbound-recovery`, localStorage) into a journal
 * session (DATENVERTRAG §6.9, R-18; SCHNITTSTELLE §7). The legacy entry is removed only after the server has confirmed the
 * record as durable. A draft whose revision differs from the saved one goes to its own session with a notice.
 * Injected: readRecovery(key), removeRecovery(key, expected), readLocal(key), removeLocal(key, expected), convertLegacy(text) ->
 * { baseVersion, record, blobs }, openSession({ sessionKey, baseVersion, notice }), post(record, { clientSeq }),
 * postBlob(bytes, meta), and sessionKey/currentVersion/key.
 */
export async function migrateLegacyDraft({
  key,
  currentVersion,
  sessionKey,
  readRecovery,
  removeRecovery,
  readLocal,
  removeLocal,
  convertLegacy,
  openSession,
  post,
  postBlob,
} = {}) {
  for (const fn of [readRecovery, removeRecovery, readLocal, removeLocal, convertLegacy, openSession, post, postBlob]) {
    if (typeof fn !== 'function') fail('migration dependencies are incomplete.');
  }
  if (typeof key !== 'string' || key.length === 0) fail('key is required.');
  if (!isCount(currentVersion)) fail('currentVersion must be a non-negative integer.');
  if (typeof sessionKey !== 'string' || sessionKey.length === 0) fail('sessionKey is required.');

  let stored;
  try {
    stored = await readRecovery(key);
  } catch {
    stored = undefined;
  }
  if (stored === undefined || stored === null) stored = readLocal(key) ?? null;
  if (stored === null || stored === undefined) return { migrated: false, reason: 'none' };

  let converted;
  try {
    converted = await convertLegacy(stored);
  } catch {
    return { migrated: false, reason: 'unreadable' };
  }
  if (!isPlainObject(converted) || !(converted.record instanceof Uint8Array))
    return { migrated: false, reason: 'unreadable' };
  const notice = converted.baseVersion === currentVersion ? null : 'legacy-revision-differs';

  await openSession({ sessionKey, baseVersion: currentVersion, notice });
  for (const blob of Array.isArray(converted.blobs) ? converted.blobs : []) {
    const confirmation = await postBlob(blob.bytes, { kind: blob.kind, size: blob.size, sha256: blob.sha256 });
    if (
      !isPlainObject(confirmation) ||
      !isPlainObject(confirmation.blob) ||
      confirmation.blob.sha256 !== blob.sha256 ||
      confirmation.blob.size !== blob.size
    ) {
      return { migrated: false, reason: 'blob-mismatch' };
    }
  }
  const answer = await post(converted.record, { clientSeq: 1 });
  if (!acknowledged(answer, converted.full)) return { migrated: false, reason: 'not-durable' };

  await removeRecovery(key, stored);
  removeLocal(key, stored);
  return { migrated: true, sessionKey, notice, seq: answer.seq };
}
