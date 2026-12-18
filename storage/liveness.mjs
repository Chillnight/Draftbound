// W7-BackupRecovery: liveness of lock owners for the storage worker (SCHNITTSTELLEN §4; A1 Abnahme Punkt 4).
// isProcessAlive() is synchronous and reads only the cache: it never starts a process and never waits.
// refresh(pids) is asynchronous: it checks whether a pid exists (process.kill with signal 0) and reads the start time of
// the existing ones with execFile (PowerShell on Windows). Unknown or unreadable start times count as alive, so an
// orphaned lock is taken over only when its owner is gone or was replaced by another process with the same pid.
import { execFile as nodeExecFile } from 'node:child_process';

export const LIVENESS_LIMITS = Object.freeze({ maxPids: 256, startTimeToleranceMs: 5_000, queryTimeoutMs: 5_000, maxOutputBytes: 64 * 1024 });

const isPid = value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
const isIsoTime = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));

// W7-BackupRecovery: only integers reach the command line; no caller text is interpolated.
function startTimesScript(pids) {
  return `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1}' -f $_.Id, $_.StartTime.ToUniversalTime().ToString('o') }`;
}

function parseStartTimes(text) {
  const times = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^(\d{1,10}) (\S{10,40})$/.exec(line.trim());
    if (!match) continue;
    const ms = Date.parse(match[2]);
    if (!Number.isNaN(ms)) times.set(Number(match[1]), ms);
  }
  return times;
}

// W7-BackupRecovery: asynchronous start-time query; any failure yields an empty map (every start time unknown).
function queryStartTimes(pids, execFileImpl) {
  if (process.platform !== 'win32') return Promise.resolve(new Map());
  return new Promise(resolve => {
    let done = false;
    const finish = times => {
      if (done) return;
      done = true;
      resolve(times);
    };
    try {
      execFileImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', startTimesScript(pids)], {
        encoding: 'utf8', timeout: LIVENESS_LIMITS.queryTimeoutMs, maxBuffer: LIVENESS_LIMITS.maxOutputBytes, windowsHide: true,
      }, (error, stdout) => finish(error ? new Map() : parseStartTimes(String(stdout ?? ''))));
    } catch {
      finish(new Map());
    }
  });
}

/**
 * W7-BackupRecovery: creates a liveness checker with a per-pid cache. `ownProcessStartedAt` is the start time of the
 * process that owns this checker (an optional addition to the SCHNITTSTELLEN §4 signature): an owner with this pid
 * is alive only with that start time. Without it, an owner with this pid counts as alive.
 */
export function createLivenessChecker({
  refreshIntervalMs = 10_000,
  execFileImpl = nodeExecFile,
  ownProcessStartedAt = undefined,
  now = Date.now,
  killImpl = (pid, signal) => process.kill(pid, signal),
} = {}) {
  if (!Number.isSafeInteger(refreshIntervalMs) || refreshIntervalMs < 0) throw new TypeError('refreshIntervalMs must be a non-negative integer.');
  if (typeof execFileImpl !== 'function') throw new TypeError('execFileImpl must be a function.');
  if (ownProcessStartedAt !== undefined && !isIsoTime(ownProcessStartedAt)) throw new TypeError('ownProcessStartedAt must be an ISO time.');
  const entries = new Map(); // pid -> { exists, startedMs | null, checkedAt }

  // Synchronous and non-blocking: answers from the cache only.
  function isProcessAlive(owner) {
    if (owner === null || typeof owner !== 'object' || !isPid(owner.pid)) return true;
    if (owner.pid === process.pid) return ownProcessStartedAt === undefined || owner.processStartedAt === ownProcessStartedAt;
    const entry = entries.get(owner.pid);
    if (entry === undefined) return true;
    if (!entry.exists) return false;
    if (entry.startedMs === null) return true;
    const recorded = Date.parse(owner.processStartedAt);
    if (Number.isNaN(recorded)) return true;
    return Math.abs(entry.startedMs - recorded) <= LIVENESS_LIMITS.startTimeToleranceMs;
  }

  // Asynchronous: refreshes the cache for the given pids; entries younger than refreshIntervalMs are kept.
  async function refresh(pids) {
    if (!Array.isArray(pids)) throw new TypeError('pids must be an array.');
    const wanted = [...new Set(pids.filter(pid => isPid(pid) && pid !== process.pid))].slice(0, LIVENESS_LIMITS.maxPids);
    const checkedAt = now();
    const due = wanted.filter(pid => {
      const entry = entries.get(pid);
      return entry === undefined || checkedAt - entry.checkedAt >= refreshIntervalMs;
    });
    const existing = [];
    for (const pid of due) {
      let exists = true;
      try {
        killImpl(pid, 0);
      } catch (error) {
        exists = error?.code !== 'ESRCH';
      }
      if (exists) existing.push(pid);
      else entries.set(pid, { exists: false, startedMs: null, checkedAt });
    }
    if (existing.length === 0) return { checked: due.length, queried: 0 };
    const times = await queryStartTimes(existing, execFileImpl);
    const doneAt = now();
    for (const pid of existing) entries.set(pid, { exists: true, startedMs: times.get(pid) ?? null, checkedAt: doneAt });
    return { checked: due.length, queried: existing.length };
  }

  return Object.freeze({ isProcessAlive, refresh });
}
