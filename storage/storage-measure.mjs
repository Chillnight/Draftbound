// W7-BackupRecovery: storage measurement (Original §7, R-70, R-71, R-73; SCHNITTSTELLE §10; DATENVERTRAG §4.1, §5.1, §6.2).
// The real bytes of the five areas are summed from lstat results, never from file contents. The walk is iterative (explicit
// stack), looks at no more than MEASURE_PIECE_ENTRIES directory entries per piece and yields to the event loop after each piece,
// so a cancel signal takes effect within one piece. Links (symbolic links and junctions) are never followed and never counted.
// Within one location an object file counts once by file identity and once by object id; the snapshot folder of a project is
// measured as its own area and left out of the project value. A location inside another location is skipped in the outer walk.
// Only sizes are read; no file content is opened for reading.
import fs from 'node:fs/promises';
import path from 'node:path';
import { StorageError } from './storage-error.mjs';

// W7-BackupRecovery: the five areas in measurement order (SCHNITTSTELLE §10).
export const MEASURE_AREAS = Object.freeze(['project', 'snapshots', 'primary', 'secondary', 'recovery']);
export const MEASURE_STATES = Object.freeze(['ok', 'missing', 'unreachable', 'measuring', 'disabled']);
// W7-BackupRecovery: directory entries handled per piece; the thread yields after each piece (R-73).
export const MEASURE_PIECE_ENTRIES = 256;
// W7-BackupRecovery: depth bound of the walk; deeper trees are refused with E_STORAGE_LIMIT instead of being walked endlessly.
export const MEASURE_MAX_DEPTH = 64;
// W7-BackupRecovery: at most one measurement of one location per window (R-73, SCHNITTSTELLE §10).
export const MEASURE_MIN_INTERVAL_MS = 30_000;

const SNAPSHOT_DIRECTORY = 'snapshots';
const OBJECTS_DIRECTORY = 'objects';
// W7-BackupRecovery: inside objects/ the isolated copies are visited last, so a canonical object wins an id collision.
const LAST_IN_OBJECTS = new Set(['damaged', 'tmp']);
const OBJECT_FILE_RE = /^([0-9a-f]{64})(?:\..+)?\.dbo$/;
const CODE_RE = /^E_STORAGE_[A-Z_]+$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DEFAULT_FS = Object.freeze({ lstat: fs.lstat, readdir: fs.readdir, statfs: fs.statfs });
const RETHROW_CODES = new Set(['E_STORAGE_CANCELLED', 'E_STORAGE_LIMIT', 'E_STORAGE_UNSAFE_PATH']);

const invalid = reason => new StorageError('E_STORAGE_INVALID_INPUT', 'The measurement input is invalid.', { detail: { reason } });
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isIso = value => typeof value === 'string' && value.length <= 40 && ISO_RE.test(value) && !Number.isNaN(Date.parse(value));
const yieldTurn = () => new Promise(resolve => setImmediate(resolve));
const codeOf = error => (typeof error?.code === 'string' && CODE_RE.test(error.code) ? error.code : 'E_STORAGE_UNAVAILABLE');
const withFree = (value, freeBytes) => ({ ...value, freeBytes });
const validAreaValue = value => isPlainObject(value) && MEASURE_STATES.includes(value.state) && (value.state !== 'ok' || isCount(value.bytes));

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The measurement was cancelled.', { detail: { reason: 'signal' } });
}

// W7-BackupRecovery: areas are absolute folder paths or null (not configured / switched off). Paths never appear in messages.
function pathsOf(value) {
  if (!isPlainObject(value)) throw invalid('areas');
  for (const key of Object.keys(value)) if (!MEASURE_AREAS.includes(key)) throw invalid('unknown-area');
  const out = {};
  for (const key of MEASURE_AREAS) {
    const item = value[key] ?? null;
    if (item === null) {
      out[key] = null;
    } else if (typeof item === 'string' && item.length > 0 && item.length <= 4096 && !item.includes('\0') && path.isAbsolute(item)) {
      out[key] = path.resolve(item);
    } else {
      throw invalid('area-path');
    }
  }
  return out;
}

// W7-BackupRecovery: optional subset of areas to refresh; the others keep their previous values (see measureStorage).
function keysOf(value) {
  if (value === undefined || value === null) return MEASURE_AREAS;
  if (!Array.isArray(value) || value.length > MEASURE_AREAS.length || !value.every(key => MEASURE_AREAS.includes(key))) throw invalid('keys');
  return MEASURE_AREAS.filter(key => value.includes(key));
}

// W7-BackupRecovery: the previous result gives the last known values of unreachable locations (R-71); an invalid one is ignored.
function previousOf(value) {
  if (value === undefined || value === null) return { measuredAt: null, areas: {} };
  if (!isPlainObject(value) || (value.areas !== undefined && !isPlainObject(value.areas))) throw invalid('previous');
  return { measuredAt: isIso(value.measuredAt) ? value.measuredAt : null, areas: value.areas ?? {} };
}

function signalOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || typeof value.aborted !== 'boolean') throw invalid('signal');
  return value;
}

// W7-BackupRecovery: last known value of a location for an unreachable or measuring result; needs a byte count and a valid time.
function lastKnownOf(previous, key) {
  const old = previous.areas[key];
  if (!isPlainObject(old)) return null;
  if (old.state === 'ok' && isCount(old.bytes) && previous.measuredAt !== null) return { lastKnownBytes: old.bytes, lastKnownAt: previous.measuredAt };
  if ((old.state === 'unreachable' || old.state === 'measuring') && isCount(old.lastKnownBytes) && isIso(old.lastKnownAt)) {
    return { lastKnownBytes: old.lastKnownBytes, lastKnownAt: old.lastKnownAt };
  }
  return null;
}

// W7-BackupRecovery: total of the disjoint locations. Missing and disabled locations add nothing. An unreachable or measuring location
// makes the total unreachable or measuring; its last known total is given only when every part has a last known value (the oldest time wins).
function totalOf(areas) {
  const values = MEASURE_AREAS.map(key => areas[key]);
  const measuring = values.some(value => value.state === 'measuring');
  const unreachable = values.some(value => value.state === 'unreachable');
  let sum = 0, complete = true, oldest = null;
  for (const value of values) {
    if (value.state === 'ok') {
      sum += value.bytes;
    } else if (value.state !== 'missing' && value.state !== 'disabled') {
      if (isCount(value.lastKnownBytes) && isIso(value.lastKnownAt)) {
        sum += value.lastKnownBytes;
        if (oldest === null || Date.parse(value.lastKnownAt) < Date.parse(oldest)) oldest = value.lastKnownAt;
      } else {
        complete = false;
      }
    }
  }
  if (!measuring && !unreachable) return { state: 'ok', bytes: sum };
  const total = { state: measuring ? 'measuring' : 'unreachable', bytes: null };
  if (complete && oldest !== null) {
    total.lastKnownBytes = sum;
    total.lastKnownAt = oldest;
  }
  return total;
}

// W7-BackupRecovery: identity of a folder for comparisons (Windows paths compare case-insensitively).
function keyOf(directory) {
  const resolved = path.resolve(directory);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// W7-BackupRecovery: a location inside another location's folder; the outer walk skips it (it is measured on its own).
function nestedKeysFor(paths, key) {
  const nested = new Set();
  if (paths[key] === null) return nested;
  for (const other of MEASURE_AREAS) {
    if (other === key || paths[other] === null) continue;
    const relative = path.relative(paths[key], paths[other]);
    const first = relative.split(path.sep)[0];
    if (relative !== '' && first !== '..' && !path.isAbsolute(relative)) nested.add(keyOf(paths[other]));
  }
  return nested;
}

// W7-BackupRecovery: two locations on the same folder would count the same bytes twice; the configuration is refused.
function assertDisjointRoots(paths) {
  const seen = new Map();
  for (const key of MEASURE_AREAS) {
    if (paths[key] === null) continue;
    const id = keyOf(paths[key]);
    if (seen.has(id)) throw new StorageError('E_STORAGE_SAME_TARGET', 'Two locations use the same folder.', { detail: { areas: [seen.get(id), key] } });
    seen.set(id, key);
  }
}

// W7-BackupRecovery: a result from per-area values (SCHNITTSTELLE §10); `total` is always derived from the areas.
export function combineMeasureResult({ measuredAt = null, areas } = {}) {
  if (measuredAt !== null && !isIso(measuredAt)) throw invalid('measuredAt');
  if (!isPlainObject(areas)) throw invalid('areas');
  const out = {};
  for (const key of MEASURE_AREAS) {
    if (!validAreaValue(areas[key])) throw invalid('area-value');
    out[key] = { ...areas[key] };
  }
  return { measuredAt, areas: out, total: totalOf(out) };
}

// W7-BackupRecovery: the overview while a measurement runs (SCHNITTSTELLE §14a): every location reads 'measuring' and keeps its last
// known value; locations that are switched off stay 'disabled'. jobId is the id of the running job.
export function measuringResult({ previous = null, jobId } = {}) {
  if (typeof jobId !== 'string' || jobId.length === 0 || jobId.length > 100) throw invalid('jobId');
  const before = previousOf(previous);
  const areas = {};
  for (const key of MEASURE_AREAS) {
    const old = before.areas[key];
    if (isPlainObject(old) && old.state === 'disabled') {
      areas[key] = { state: 'disabled', bytes: null };
    } else {
      areas[key] = { state: 'measuring', bytes: null, ...(lastKnownOf(before, key) ?? {}) };
    }
  }
  return { ...combineMeasureResult({ measuredAt: before.measuredAt, areas }), jobId };
}

// W7-BackupRecovery: nearest existing ancestor of a missing folder. Nothing existing up to the volume root means unreachable.
async function existingAncestor(ops, directory) {
  let current = directory;
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
    try {
      const info = await ops.lstat(current, { bigint: true });
      return info.isDirectory() ? current : null;
    } catch (error) {
      if (error?.code !== 'ENOENT') return null;
    }
  }
}

// W7-BackupRecovery: free space for the user (bavail, as in free-space.mjs); null when the volume cannot be asked.
async function freeSpaceOf(ops, directory) {
  try {
    const stats = await ops.statfs(directory, { bigint: true });
    const free = Number(stats.bavail * stats.bsize);
    return Number.isSafeInteger(free) ? free : null;
  } catch {
    return null;
  }
}

// W7-BackupRecovery: names of one folder, sorted for a deterministic walk. The project's snapshot folder is left out here.
async function readNames(ops, entry, area) {
  let names;
  try {
    names = await ops.readdir(entry.directory);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  if (area === 'project' && entry.depth === 0) names = names.filter(name => name !== SNAPSHOT_DIRECTORY);
  const inObjects = path.basename(entry.directory) === OBJECTS_DIRECTORY;
  return names.sort((a, b) => (inObjects ? Number(LAST_IN_OBJECTS.has(a)) - Number(LAST_IN_OBJECTS.has(b)) : 0)
    || (a < b ? -1 : a > b ? 1 : 0));
}

// W7-BackupRecovery: one location, walked with an explicit stack. `run` carries the signal, the progress callback, the file identities
// seen in this measurement (shared by all areas, so overlapping locations never double count) and the bytes of finished areas.
async function walk(ops, area, root, run, counts) {
  const objectIds = new Set();
  const stack = [{ directory: root, depth: 0, inObjects: false, names: null, index: 0 }];
  while (stack.length > 0) {
    throwIfCancelled(run.signal);
    let budget = MEASURE_PIECE_ENTRIES;
    while (budget > 0 && stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.names === null) {
        top.names = await readNames(ops, top, area);
        budget -= 1;
      } else if (top.index >= top.names.length) {
        stack.pop();
      } else {
        const name = top.names[top.index];
        top.index += 1;
        budget -= 1;
        let info;
        try {
          info = await ops.lstat(path.join(top.directory, name), { bigint: true });
        } catch (error) {
          if (error?.code === 'ENOENT') continue;
          throw error;
        }
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          if (run.skip.has(keyOf(path.join(top.directory, name)))) continue;
          if (top.depth + 1 > MEASURE_MAX_DEPTH) {
            throw new StorageError('E_STORAGE_LIMIT', 'The folder tree is deeper than the measurement allows.', { detail: { depth: MEASURE_MAX_DEPTH } });
          }
          stack.push({ directory: path.join(top.directory, name), depth: top.depth + 1, inObjects: top.inObjects || name === OBJECTS_DIRECTORY, names: null, index: 0 });
          continue;
        }
        if (!info.isFile()) continue;
        if (info.ino !== 0n) {
          const identity = `${info.dev}:${info.ino}`;
          if (run.inodes.has(identity)) continue;
          run.inodes.add(identity);
        }
        if (top.inObjects) {
          const match = OBJECT_FILE_RE.exec(name);
          if (match !== null) {
            if (objectIds.has(match[1])) continue;
            objectIds.add(match[1]);
          }
        }
        counts.bytes += Number(info.size);
        counts.items += 1;
      }
    }
    if (run.onProgress !== null) {
      try {
        run.onProgress({
          phase: `measure-${area}`, bytesDone: run.base.bytes + counts.bytes, itemsDone: run.base.items + counts.items, bytesTotal: null, itemsTotal: null,
        });
      } catch {
        // A failing listener must not stop the measurement.
      }
    }
    await yieldTurn();
  }
}

// W7-BackupRecovery: one location. A missing folder is 'missing' while its volume answers, 'unreachable' otherwise; a folder that
// cannot be read is 'unreachable' as well. A link at the location itself is refused (E_STORAGE_UNSAFE_PATH), never followed.
async function measureArea(ops, area, root, run) {
  const unreachable = { value: { state: 'unreachable', bytes: null }, bytes: 0, items: 0 };
  if (root === null) return { value: { state: 'disabled', bytes: null }, bytes: 0, items: 0 };
  let info;
  try {
    info = await ops.lstat(root, { bigint: true });
  } catch (error) {
    if (typeof error?.code !== 'string') throw error;
    if (error.code !== 'ENOENT') return unreachable;
    const ancestor = await existingAncestor(ops, root);
    if (ancestor === null) return unreachable;
    return { value: withFree({ state: 'missing', bytes: null }, await freeSpaceOf(ops, ancestor)), bytes: 0, items: 0 };
  }
  if (info.isSymbolicLink()) throw new StorageError('E_STORAGE_UNSAFE_PATH', 'The folder is a link and cannot be measured.', { detail: { area } });
  if (!info.isDirectory()) return unreachable;
  const counts = { bytes: 0, items: 0 };
  try {
    await walk(ops, area, root, run, counts);
  } catch (error) {
    if (error instanceof StorageError && RETHROW_CODES.has(error.code)) throw error;
    if (typeof error?.code !== 'string') throw error;
    return unreachable;
  }
  return { value: withFree({ state: 'ok', bytes: counts.bytes }, await freeSpaceOf(ops, root)), bytes: counts.bytes, items: counts.items };
}

/**
 * W7-BackupRecovery: measures the storage areas (SCHNITTSTELLE §10). `areas` maps each area to an absolute folder or null.
 * `keys` (optional) limits the refresh to some areas; the others are taken from `previous` when it holds a valid value for them.
 * Returns { measuredAt, areas, total }. Errors are StorageError; a cancelled signal raises E_STORAGE_CANCELLED within one piece.
 */
export async function measureStorage({
  areas, previous = null, signal, onProgress, keys, fsOps = {},
} = {}) {
  const paths = pathsOf(areas);
  const requested = keysOf(keys);
  const before = previousOf(previous);
  if (!isPlainObject(fsOps)) throw invalid('fsOps');
  if (onProgress !== undefined && onProgress !== null && typeof onProgress !== 'function') throw invalid('onProgress');
  const liveSignal = signalOf(signal);
  const ops = { ...DEFAULT_FS, ...fsOps };
  assertDisjointRoots(paths);
  throwIfCancelled(liveSignal);
  const run = {
    signal: liveSignal, inodes: new Set(), onProgress: typeof onProgress === 'function' ? onProgress : null, base: { bytes: 0, items: 0 }, skip: new Set(),
  };
  const values = {};
  for (const key of MEASURE_AREAS) {
    if (!requested.includes(key) && validAreaValue(before.areas[key])) {
      values[key] = { ...before.areas[key] };
      continue;
    }
    throwIfCancelled(liveSignal);
    run.skip = nestedKeysFor(paths, key);
    const measured = await measureArea(ops, key, paths[key], run);
    run.base.bytes += measured.bytes;
    run.base.items += measured.items;
    values[key] = measured.value.state === 'unreachable' ? { ...measured.value, ...(lastKnownOf(before, key) ?? {}) } : measured.value;
  }
  return combineMeasureResult({ measuredAt: new Date().toISOString(), areas: values });
}

// W7-BackupRecovery (R-73): throttles measurements per location. A note marks an area for measurement (for 'all': every area); an area
// starts at once when its last start is at least `minIntervalMs` ago, otherwise one timer waits for the earliest such moment. Only one run
// is active at a time; a note during a run is served after that run. `measure({ areas, reasons, signal })` performs one run.
export function createMeasureScheduler({
  measure, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, minIntervalMs = MEASURE_MIN_INTERVAL_MS,
} = {}) {
  if (typeof measure !== 'function') throw new TypeError('W7-BackupRecovery: the scheduler needs a measure function.');
  if (typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') {
    throw new TypeError('W7-BackupRecovery: the scheduler clock functions must be functions.');
  }
  if (!Number.isSafeInteger(minIntervalMs) || minIntervalMs < 0 || minIntervalMs > 3_600_000) {
    throw new TypeError('W7-BackupRecovery: minIntervalMs must be between 0 and 3600000.');
  }
  const lastStartedAt = new Map();
  const pending = new Set();
  const reasons = new Set();
  let running = null;
  let timer = null, timerAt = null, lastError = null, disposed = false;

  function clearWait() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    timerAt = null;
  }

  function start(areas, startedAt) {
    for (const area of areas) {
      pending.delete(area);
      lastStartedAt.set(area, startedAt);
    }
    const runReasons = [...reasons];
    reasons.clear();
    const run = { areas: [...areas], controller: new AbortController(), done: null };
    running = run;
    let outcome;
    try {
      outcome = Promise.resolve(measure({ areas: [...areas], reasons: runReasons, signal: run.controller.signal }));
    } catch (error) {
      outcome = Promise.reject(error);
    }
    run.done = outcome.then(() => {
      lastError = null;
    }, error => {
      lastError = codeOf(error);
    }).then(() => {
      if (running === run) running = null;
      try {
        if (!disposed) schedule();
      } catch (error) {
        lastError = codeOf(error);
      }
    });
    return run.done;
  }

  function schedule() {
    if (disposed || running !== null) return;
    clearWait();
    if (pending.size === 0) return;
    const current = now();
    const due = [];
    let next = null;
    for (const area of MEASURE_AREAS) {
      if (!pending.has(area)) continue;
      const last = lastStartedAt.get(area);
      const readyAt = last === undefined ? current : last + minIntervalMs;
      if (readyAt <= current) due.push(area);
      else next = next === null ? readyAt : Math.min(next, readyAt);
    }
    if (due.length > 0) {
      start(due, current);
      return;
    }
    timerAt = next;
    timer = setTimer(onTimer, Math.max(0, next - current));
  }

  function onTimer() {
    timer = null;
    timerAt = null;
    schedule();
  }

  function note(target, reason) {
    if (disposed) return;
    let targets;
    if (target === 'all') targets = MEASURE_AREAS;
    else if (MEASURE_AREAS.includes(target)) targets = [target];
    else throw new StorageError('E_STORAGE_INVALID_INPUT', 'The measurement area is unknown.', { detail: { reason: 'area' } });
    for (const area of targets) pending.add(area);
    if (typeof reason === 'string' && reason.length > 0 && reason.length <= 60 && reasons.size < 16) reasons.add(reason);
    schedule();
  }

  function current() {
    return Object.freeze({
      running: running === null ? [] : [...running.areas],
      pending: MEASURE_AREAS.filter(area => pending.has(area)),
      nextAt: timerAt,
      lastError,
      disposed,
    });
  }

  // Stops waiting timers and aborts the active run; the returned promise settles when that run has ended.
  function dispose() {
    if (!disposed) {
      disposed = true;
      clearWait();
      pending.clear();
      reasons.clear();
      if (running !== null) running.controller.abort();
    }
    return running?.done ?? Promise.resolve();
  }

  return Object.freeze({ note, current, dispose });
}
