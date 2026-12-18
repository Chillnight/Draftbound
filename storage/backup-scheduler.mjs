// W7-BackupRecovery: backup trigger policy (DATENVERTRAG §3.1 E1, D20, PLAN E1): an unsaved change starts a backup after 15 min,
// explicit triggers (close, project switch, before update, …) start one at once, at least 60 s apart. Triggers that arrive while
// a run is in flight or inside the gap are merged into one follow-up run; at most one run is in flight at any time (no job storm).
// The scheduler knows nothing about projects or files: it calls runBackup(reason) and records the result.

const INTERVAL_MS = 15 * 60_000;
const MIN_GAP_MS = 60_000;

/**
 * W7-BackupRecovery: creates the scheduler. noteSaved(version) reports a saved revision; trigger(reason, { wait }) requests a run
 * (returns a Promise of the run result when wait is true, otherwise undefined); dispose() stops all timers and new runs.
 * A run whose result has status 'failed' is not counted as backed up, so the next change or the next interval retries it.
 */
export function createBackupScheduler({
  runBackup,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  intervalMs = INTERVAL_MS,
  minGapMs = MIN_GAP_MS,
} = {}) {
  if (typeof runBackup !== 'function') throw new TypeError('runBackup must be a function.');
  if (typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') throw new TypeError('Clock functions are required.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || !Number.isSafeInteger(minGapMs) || minGapMs < 0) {
    throw new TypeError('intervalMs and minGapMs must be integers.');
  }

  let disposed = false;
  let currentVersion = null;   // latest saved revision reported by noteSaved
  let backedVersion = null;    // revision covered by the last successful run
  let lastStartedAt = null;    // time the last run started (minimum gap is measured from here)
  let timer = null;
  let timerDue = null;
  let timerReason = null;
  let inFlight = null;
  let pendingReason = null;    // reason of the next run, set while a run is in flight or inside the gap
  let waiters = [];            // { resolve, reject } of trigger(…, { wait: true }) calls served by the next run
  let runs = 0;

  const dirty = () => currentVersion !== null && currentVersion !== backedVersion;
  const allowedAt = () => (lastStartedAt === null ? 0 : lastStartedAt + minGapMs);

  function clearArmed() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    timerDue = null;
    timerReason = null;
  }

  function arm(delayMs, reason) {
    if (disposed) return;
    const due = now() + Math.max(0, delayMs);
    if (timer !== null && timerDue <= due) return; // the earlier timer already covers this request
    clearArmed();
    timerDue = due;
    timerReason = reason;
    timer = setTimer(() => {
      const armedReason = timerReason;
      timer = null;
      timerDue = null;
      timerReason = null;
      fire(armedReason);
    }, Math.max(0, delayMs));
  }

  function fire(reason) {
    if (disposed) return;
    if (inFlight !== null) {
      pendingReason = pendingReason ?? reason;
      return;
    }
    const wait = allowedAt() - now();
    if (wait > 0) {
      arm(wait, reason);
      return;
    }
    start(reason);
  }

  function start(reason) {
    clearArmed();
    lastStartedAt = now();
    runs += 1;
    const served = waiters;
    waiters = [];
    pendingReason = null;
    const version = currentVersion;
    const run = Promise.resolve().then(() => runBackup(reason));
    inFlight = run;
    run.then(
      result => {
        if (result === undefined || result === null || result.status !== 'failed') backedVersion = version;
        finish(served, null, result);
      },
      error => finish(served, error, undefined),
    );
  }

  function finish(served, error, result) {
    inFlight = null;
    for (const waiter of served) {
      if (error) waiter.reject(error);
      else waiter.resolve(result);
    }
    if (disposed) return;
    if (pendingReason !== null || waiters.length > 0) {
      arm(allowedAt() - now(), pendingReason ?? 'interval');
      pendingReason = null;
    } else if (dirty()) {
      arm(intervalMs, 'interval');
    }
  }

  function noteSaved(version) {
    if (disposed) return;
    currentVersion = version;
    if (inFlight === null && timer === null && dirty()) arm(intervalMs, 'interval');
  }

  function trigger(reason, { wait = false } = {}) {
    if (typeof reason !== 'string' || reason.length === 0) throw new TypeError('reason must be a non-empty string.');
    if (disposed) return wait ? Promise.resolve(null) : undefined;
    const promise = wait ? new Promise((resolve, reject) => waiters.push({ resolve, reject })) : undefined;
    if (inFlight !== null) {
      pendingReason = reason;
      return promise;
    }
    const delay = allowedAt() - now();
    if (delay > 0) arm(delay, reason);
    else start(reason);
    return promise;
  }

  function dispose() {
    disposed = true;
    clearArmed();
    const open = waiters;
    waiters = [];
    pendingReason = null;
    for (const waiter of open) waiter.resolve(null);
  }

  function stats() {
    return { runs, inFlight: inFlight !== null, dirty: dirty(), timerDue, lastStartedAt };
  }

  return Object.freeze({ noteSaved, trigger, dispose, stats });
}
