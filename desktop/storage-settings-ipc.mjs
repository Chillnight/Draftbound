// W7-BackupRecovery (M5, P-9 rest): main-process side of window.writingDesktop.storage (SCHNITTSTELLEN §13, §14a): storage
// locations, location changes through the C1 migration engine, second copies, the measurement overview (R-70 … R-73) and foreign
// locks (E19). No Electron import, so the logic is testable; desktop/main.mjs supplies dialogs, the area hold and the reload.
// Paths reach planChange only when the main-process folder dialog returned them (R-94). Errors cross IPC as 'E_STORAGE_<CODE>: …'.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ipcError } from './storage-ipc.mjs';
import {
  readPreferencesFile,
  resolveStorageSettings,
  updatePreferencesAtomic,
  writeInstallerDisplayMirror,
  STORAGE_AREAS,
} from './storage-preferences.mjs';
import { assertProgramBoundary } from '../storage/program-boundary.mjs';
import { readJournal } from '../storage/location-migration.mjs';
import { createMeasureScheduler, measuringResult } from '../storage/storage-measure.mjs';

const PLAN_TTL_MS = 15 * 60 * 1000;
const CHOICE_TTL_MS = 15 * 60 * 1000;
const PROJECT_ID_RE = /^[\w-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_LOCK_UNITS = 2000;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

const fail = (code, message, detail) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
const invalid = (message) => fail('E_STORAGE_INVALID_INPUT', message);

/** W7-BackupRecovery (M5): keys of preferences.json that only their own patches write (storage locations, C1 §4). */
export const STORAGE_OWNED_KEYS = Object.freeze(['storage', 'projectRoot']);

// The main process removes these keys when closing a project or resetting its update reminder.
// Absence of any other key may simply mean that this in-memory
// snapshot predates a newer writer, so it is preserved from the current file.
const MAIN_REMOVABLE_PREFERENCE_KEYS = Object.freeze(['activeDirectory', 'updateSnoozedVersion', 'updateSnoozedUntil']);

/**
 * W7-BackupRecovery (M5, B7, C1 §4): writes the main process's preferences as an atomic merge. Keys in `ownedKeys` are never taken
 * from `value` (a stale copy in memory cannot undo a location change the storage worker switched); they are refreshed in `value`
 * from the merged file instead. Only explicitly known main-process removals are applied; other file keys stay when absent from
 * `value`, because a concurrent or newer writer may have added them after this in-memory snapshot was created.
 */
export async function persistPreferencesMerged(file, value, ownedKeys = STORAGE_OWNED_KEYS, { fsOps = {} } = {}) {
  const owned = new Set(ownedKeys);
  const merged = await updatePreferencesAtomic(
    file,
    (current) => {
      const patch = {};
      for (const [key, entry] of Object.entries(value)) if (!owned.has(key)) patch[key] = entry;
      for (const key of MAIN_REMOVABLE_PREFERENCE_KEYS) {
        if (!owned.has(key) && Object.hasOwn(current, key) && !Object.hasOwn(value, key)) patch[key] = undefined;
      }
      return patch;
    },
    { fsOps }
  );
  for (const key of owned) {
    if (merged[key] === undefined) delete value[key];
    else value[key] = merged[key];
  }
  return merged;
}

function checkArea(area) {
  if (!STORAGE_AREAS.includes(area)) throw invalid('Unknown storage area.');
  return area;
}

function samePath(a, b) {
  return (
    typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  );
}

async function directories(root) {
  try {
    return (await fs.readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * W7-BackupRecovery: window.writingDesktop.storage. deps = {
 *   jobs, owner, tokens, configDir, preferencesFile, journalFile,
 *   resolveOptions() → { documentsDir, localAppData, installDir, tmpDir, libraryRoot, removableRoots },
 *   chooseDirectory({ area, defaultPath }) → path | null           (native dialog)
 *   backupStatus() → backup.status() of the open project (for status.secondary),
 *   beforePlan(area)   → optional; throws when the area cannot be planned now (projects: a library project is open),
 *   beforeChange(area) → required engine backup before a relocation (R-91; throws to stop),
 *   holdArea(area) → release(outcome)                              (no new work in the area while the job runs, C1 §5)
 *   afterChange(area, outcome)                                     (re-read preferences, apply the locations, reopen)
 *   measurePaths() → { project, snapshots, primary, secondary, recovery } (paths or null)
 *   emit(event)                                                    (storage progress, SCHNITTSTELLEN §2)
 *   now }
 */
export function createStorageSettingsIpc(deps) {
  const now = deps.now ?? Date.now;
  const plans = new Map();
  const chosen = new Map();
  const lockTargets = new Map();
  let change = null; // the running location change: { jobId, area, workerJobId, cancelled, state }
  let measureCache = null,
    measureJobId = null,
    measureError = null;

  const guard =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (error) {
        throw ipcError(error);
      }
    };
  async function preferences() {
    return readPreferencesFile(deps.preferencesFile);
  }
  async function resolved(prefs = null) {
    return resolveStorageSettings(prefs ?? (await preferences()), {
      configDir: deps.configDir,
      ...deps.resolveOptions(),
    });
  }
  function workerResolve() {
    const options = deps.resolveOptions();
    const out = {};
    for (const key of ['documentsDir', 'localAppData', 'installDir', 'libraryRoot'])
      if (typeof options[key] === 'string') out[key] = options[key];
    if (options.programRoots) out.programRoots = options.programRoots;
    if (Array.isArray(options.removableRoots)) out.removableRoots = options.removableRoots;
    return out;
  }
  function locationFields(settings) {
    const options = deps.resolveOptions();
    return {
      owner: deps.owner,
      journalFile: deps.journalFile,
      resolve: workerResolve(),
      primaryRoot: settings.backups.path,
      secondaryRoot: settings.secondary.enabled ? settings.secondary.path : null,
      installDir: options.installDir ?? null,
      removableRoots: options.removableRoots ?? [],
    };
  }
  function sweep() {
    const t = now();
    for (const [id, plan] of plans) if (plan.expiresAt <= t) plans.delete(id);
    for (const [key, at] of chosen) if (at + CHOICE_TTL_MS <= t) chosen.delete(key);
  }

  async function migrationStatus() {
    if (change && !TERMINAL.has(change.state))
      return { migrationId: change.jobId, state: 'running', area: change.area, step: change.phase ?? 'start' };
    try {
      const journal = await readJournal(deps.journalFile);
      if (!journal) return null;
      const index = Math.max(
        0,
        journal.steps.findIndex((step) => step.state !== 'cleaned')
      );
      const step = journal.steps[index];
      return { migrationId: journal.migrationId, state: step.state, area: step.area, step: index };
    } catch (error) {
      return { migrationId: null, state: 'failed', area: null, step: error?.code ?? 'unreadable' };
    }
  }

  // Lock units per area (the folders whose writer lock and leases are listed): project folders of the library, backup units
  // <root>/<projectId>, recovery sessions <root>/<projectId>/<sessionId>.
  async function lockUnits(area, settings) {
    const units = [];
    if (area === 'projects') {
      for (const name of await directories(settings.projects.path)) {
        if (name.startsWith('.')) continue;
        const dir = path.join(settings.projects.path, name);
        try {
          await fs.access(path.join(dir, 'project.json'));
          units.push({ dir, label: name });
        } catch {
          /* not a project */
        }
      }
    } else if (area === 'recovery') {
      for (const name of (await directories(settings.recovery.path)).filter((entry) => PROJECT_ID_RE.test(entry))) {
        for (const session of (await directories(path.join(settings.recovery.path, name))).filter((entry) =>
          UUID_RE.test(entry)
        )) {
          units.push({ dir: path.join(settings.recovery.path, name, session), label: `${name}/${session}` });
        }
      }
    } else {
      const root = area === 'backups' ? settings.backups.path : settings.secondary.path;
      if (root)
        for (const name of (await directories(root)).filter((entry) => PROJECT_ID_RE.test(entry)))
          units.push({ dir: path.join(root, name), label: name });
    }
    return units.slice(0, MAX_LOCK_UNITS);
  }
  async function locksOf(area, settings) {
    const entries = [];
    for (const unit of await lockUnits(area, settings)) {
      let listed = [];
      try {
        listed = await deps.jobs.run('locks.list', { root: unit.dir, hostId: deps.owner.hostId }, { lane: 'bulk' });
      } catch {
        continue;
      }
      for (const lock of listed) {
        const lockId = `${area}-${randomUUID()}`;
        lockTargets.set(lockId, { root: unit.dir, lockId: lock.lockId, at: now() });
        entries.push({ ...lock, lockId, unit: unit.label });
      }
    }
    return entries;
  }

  // ---- measurement (R-70 … R-73): one scheduler, events only, at most every 30 s per location ----
  const scheduler = createMeasureScheduler({
    measure: async ({ areas, signal }) => {
      const promise = deps.jobs.run(
        'storage.measure',
        { areas: deps.measurePaths(), previous: measureCache, keys: areas },
        { lane: 'bulk', signal, onProgress: deps.emit }
      );
      measureJobId = promise.jobId;
      try {
        measureCache = await promise;
        measureError = null;
      } catch (error) {
        measureError = error;
        throw error;
      } finally {
        measureJobId = null;
      }
    },
  });

  async function runChange(entry, plan, mode) {
    const emit = (state, extra = {}) =>
      deps.emit({
        jobId: entry.jobId,
        kind: 'migration',
        state,
        phase: extra.phase ?? state,
        bytesDone: extra.bytesDone ?? 0,
        bytesTotal: extra.bytesTotal ?? null,
        itemsDone: extra.itemsDone ?? 0,
        itemsTotal: extra.itemsTotal ?? null,
        updatedAt: new Date(now()).toISOString(),
        ...extra,
      });
    let outcome = null,
      release = null;
    try {
      emit('running', { phase: 'prepare' });
      await deps.beforeChange(plan.area);
      if (entry.cancelled) throw fail('E_STORAGE_CANCELLED', 'The change was cancelled.');
      release = await deps.holdArea(plan.area);
      if (entry.cancelled) throw fail('E_STORAGE_CANCELLED', 'The change was cancelled.');
      const settings = await resolved();
      const promise = deps.jobs.run(
        'migration.execute',
        {
          plan: { planId: plan.planId, area: plan.area, from: plan.from, to: plan.to, expiresAt: plan.expiresAtIso },
          mode,
          preferencesFile: deps.preferencesFile,
          ...locationFields(settings),
        },
        {
          lane: 'bulk',
          onProgress: (event) => {
            entry.phase = event.phase;
            emit(event.state === 'running' || !event.state ? 'running' : event.state, {
              ...event,
              jobId: entry.jobId,
              kind: 'migration',
            });
          },
        }
      );
      entry.workerJobId = promise.jobId;
      outcome = await promise;
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'E_STORAGE_UNAVAILABLE';
      outcome = {
        state: code === 'E_STORAGE_CANCELLED' ? 'cancelled' : 'failed',
        errorCode: code,
        detail: {
          step: entry.phase ?? 'prepare',
          area: plan.area,
          keptOld: true,
          ...(error?.detail?.reason ? { reason: String(error.detail.reason).slice(0, 40) } : {}),
        },
      };
    }
    // The new locations are applied before the area is released, so held work resumes at the right place.
    try {
      await deps.afterChange(plan.area, outcome);
    } catch {
      /* the result below still reports the change itself */
    }
    if (release) await Promise.resolve(release(outcome)).catch(() => {});
    scheduler.note('all', 'settings-changed');
    entry.state = outcome.state;
    const errorCode =
      outcome.errorCode ?? (outcome.state === 'failed' ? (outcome.detail?.code ?? 'E_STORAGE_UNAVAILABLE') : undefined);
    emit(outcome.state, {
      phase: outcome.state,
      ...(errorCode ? { errorCode } : {}),
      ...(outcome.state !== 'completed'
        ? { detail: outcome.detail ?? { step: 'unknown', area: plan.area, keptOld: true } }
        : {}),
    });
    return outcome;
  }

  return {
    note: (area, reason) => {
      try {
        scheduler.note(area, reason);
      } catch {
        /* unknown area: ignored */
      }
    },
    dispose: () => scheduler.dispose(),
    get running() {
      return change && !TERMINAL.has(change.state) ? { jobId: change.jobId, area: change.area } : null;
    },

    getSettings: guard(async () => {
      const settings = await resolved();
      let secondary = { state: settings.secondary.enabled ? 'ok' : 'disabled' };
      try {
        const status = await deps.backupStatus();
        if (status?.secondary?.state) secondary = status.secondary;
      } catch {
        /* keep the derived state */
      }
      if (!settings.secondary.enabled) secondary = { state: 'disabled' };
      let foreignLocks = 0;
      for (const area of STORAGE_AREAS) {
        if (area === 'secondary' && !settings.secondary.path) continue;
        foreignLocks += (await locksOf(area, settings)).filter(
          (lock) => lock.ownerState === 'foreign' || lock.ownerState === 'unknown'
        ).length;
      }
      return { ...settings, status: { secondary, migration: await migrationStatus(), foreignLocks } };
    }),

    chooseFolder: guard(async (area) => {
      checkArea(area);
      const settings = await resolved();
      const current = area === 'secondary' ? settings.secondary.path : settings[area].path;
      const picked = await deps.chooseDirectory({ area, defaultPath: current ?? undefined });
      if (typeof picked !== 'string' || !path.isAbsolute(picked)) return null;
      sweep();
      chosen.set(`${area}\n${path.resolve(picked).toLowerCase()}`, now());
      return { path: picked };
    }),

    planChange: guard(async ({ area, path: target } = {}) => {
      checkArea(area);
      sweep();
      if (typeof target !== 'string' || !chosen.has(`${area}\n${path.resolve(target).toLowerCase()}`))
        throw invalid('The folder must be chosen in the folder dialog.');
      if (change && !TERMINAL.has(change.state)) throw fail('E_STORAGE_BUSY', 'A location change is running.');
      await deps.beforePlan?.(area);
      const settings = await resolved();
      const from = area === 'secondary' ? settings.secondary.path : settings[area].path;
      const plan = await deps.jobs.run(
        'migration.plan',
        { area, from: from ?? null, to: target, ...locationFields(settings) },
        { lane: 'bulk' }
      );
      plans.set(plan.planId, {
        planId: plan.planId,
        area: plan.area,
        from: plan.from,
        to: plan.to,
        expiresAtIso: plan.expiresAt,
        expiresAt: Math.min(Date.parse(plan.expiresAt), now() + PLAN_TTL_MS),
      });
      return plan;
    }),

    applyChange: guard(async ({ planId, mode } = {}) => {
      sweep();
      if (mode !== 'move' && mode !== 'keep') throw invalid('mode must be move or keep.');
      const plan = typeof planId === 'string' ? plans.get(planId) : undefined;
      if (!plan)
        throw fail('E_STORAGE_CONFLICT', 'The plan expired. Plan the change again.', { reason: 'plan-expired' });
      if (change && !TERMINAL.has(change.state)) throw fail('E_STORAGE_BUSY', 'A location change is running.');
      plans.delete(planId);
      const entry = {
        jobId: randomUUID(),
        area: plan.area,
        workerJobId: null,
        cancelled: false,
        state: 'running',
        phase: 'prepare',
        done: null,
      };
      change = entry;
      entry.done = runChange(entry, plan, mode);
      return { jobId: entry.jobId };
    }),

    setSecondary: guard(async (request) => {
      if (
        !request ||
        typeof request !== 'object' ||
        Object.keys(request).some((key) => key !== 'enabled') ||
        typeof request.enabled !== 'boolean'
      )
        throw invalid('setSecondary takes { enabled } only.');
      if (change && !TERMINAL.has(change.state)) throw fail('E_STORAGE_BUSY', 'A location change is running.');
      const merged = await updatePreferencesAtomic(deps.preferencesFile, async (current) => {
        const settings = await resolved(current);
        if (request.enabled && !settings.secondary.path)
          throw invalid('Choose a target folder for the second copies first.');
        const options = deps.resolveOptions();
        if (request.enabled) await assertProgramBoundary(options.programRoots ?? options.installDir, [settings.secondary.path]);
        return { storage: { secondary: { enabled: request.enabled, root: settings.secondary.path } } };
      });
      const next = await resolved(merged);
      await writeInstallerDisplayMirror(deps.configDir, next).catch(() => {});
      await deps.afterChange('secondary', { state: 'completed' });
      scheduler.note('all', 'settings-changed');
      return next;
    }),

    cancelJob: guard(async (jobId) => {
      if (typeof jobId !== 'string') return false;
      if (change && change.jobId === jobId && !TERMINAL.has(change.state)) {
        change.cancelled = true;
        if (change.workerJobId) deps.jobs.cancel(change.workerJobId);
        return true;
      }
      return deps.jobs.cancel(jobId) === true;
    }),

    overview: guard(async () => {
      if (measureJobId) return measuringResult({ previous: measureCache, jobId: measureJobId });
      if (measureCache) return measureCache;
      if (measureError) {
        const error = measureError;
        measureError = null;
        throw error;
      }
      scheduler.note('all', 'overview-open');
      if (measureJobId) return measuringResult({ previous: null, jobId: measureJobId });
      throw fail('E_STORAGE_BUSY', 'The measurement starts shortly.');
    }),

    listLocks: guard(async ({ area } = {}) => {
      checkArea(area);
      const settings = await resolved();
      if (area === 'secondary' && !settings.secondary.path) return [];
      for (const [id, target] of lockTargets) if (target.at + PLAN_TTL_MS <= now()) lockTargets.delete(id);
      return locksOf(area, settings);
    }),

    releaseLock: guard(async ({ lockId, expectedOwner, expectedHeartbeatAt, confirmToken } = {}) => {
      if (!deps.tokens.consume(confirmToken, 'release-lock')) throw invalid('Releasing a lock needs a confirmation.');
      const target = typeof lockId === 'string' ? lockTargets.get(lockId) : undefined;
      if (!target) throw fail('E_STORAGE_NOT_FOUND', 'The lock is no longer listed. Refresh the list.');
      const result = await deps.jobs.run(
        'locks.forceRelease',
        {
          root: target.root,
          lockId: target.lockId,
          expectedOwner,
          expectedHeartbeatAt,
          reason: 'user-confirmed release (settings)',
          actor: deps.owner,
        },
        { lane: 'bulk' }
      );
      lockTargets.delete(lockId);
      return { released: result.released === true };
    }),

    /** Waits for the running location change (tests and shutdown). */
    settle: async () => {
      await change?.done;
    },
    samePath,
  };
}
