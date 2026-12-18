// W7-BackupRecovery (M3 P-9): main-process side of the storage IPC (SCHNITTSTELLEN §13, §14a). No Electron import, so the
// logic is testable; desktop/main.mjs registers the handlers and supplies the native confirmation dialog.
// Errors cross IPC as Error('E_STORAGE_<CODE>: <text>') (§14a); paths never come from the renderer.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const CONFIRM_KINDS = Object.freeze([
  'discard-recovery',
  'replace-project',
  'replace-series',
  'legacy-convert',
  'legacy-cleanup',
  'release-lock',
]);

/** W7-BackupRecovery: wraps any failure into the IPC error format of SCHNITTSTELLEN §14a. */
export function ipcError(error) {
  const code =
    typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code) ? error.code : 'E_STORAGE_UNAVAILABLE';
  const wrapped = new Error(
    `${code}: ${typeof error?.message === 'string' ? error.message.slice(0, 300) : 'Speicherfehler'}`
  );
  wrapped.code = code;
  return wrapped;
}

const invalid = (message) => Object.assign(new Error(message), { code: 'E_STORAGE_INVALID_INPUT' });

/**
 * W7-BackupRecovery: one-time confirmation tokens. A token is issued only after the native dialog was confirmed, is bound to
 * its kind and subject, expires after ttlMs and can be consumed once.
 */
export function createConfirmTokens({ now = Date.now, ttlMs = 120_000 } = {}) {
  const tokens = new Map();
  const sweep = () => {
    for (const [token, entry] of tokens) if (entry.expiresAt <= now()) tokens.delete(token);
  };
  return {
    issue(kind, subject = '') {
      if (!CONFIRM_KINDS.includes(kind)) throw invalid('Unknown confirmation kind.');
      sweep();
      const token = randomBytes(24).toString('hex');
      tokens.set(token, { kind, subject: String(subject).slice(0, 500), expiresAt: now() + ttlMs });
      return token;
    },
    consume(token, kind) {
      sweep();
      const entry = typeof token === 'string' ? tokens.get(token) : undefined;
      if (!entry || entry.kind !== kind) return false;
      tokens.delete(token);
      return true;
    },
    size: () => {
      sweep();
      return tokens.size;
    },
  };
}

/**
 * W7-BackupRecovery: confirm({ kind, subject }) → { confirmToken } | null. `showDialog({ kind, subject })` is the native
 * dialog (main.mjs) and resolves true only on an explicit confirmation.
 */
export function createConfirm({ tokens, showDialog }) {
  return async ({ kind, subject } = {}) => {
    if (!CONFIRM_KINDS.includes(kind)) throw ipcError(invalid('Unknown confirmation kind.'));
    const confirmed = await showDialog({ kind, subject: typeof subject === 'string' ? subject.slice(0, 500) : '' });
    return confirmed === true ? { confirmToken: tokens.issue(kind, subject) } : null;
  };
}

const RECOVERY_ID_RE = /^[\w-]{1,100}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// W7-BackupRecovery (N-R1): the source series id as the recovery store writes it; a target world id as the series library accepts it.
const SOURCE_SERIES_ID_RE = /^[\w.-]{1,200}$/;
const WORLD_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const checkSourceSeriesId = (seriesId) => {
  if (typeof seriesId !== 'string' || !SOURCE_SERIES_ID_RE.test(seriesId)) throw invalid('seriesId is invalid.');
  return seriesId;
};
const checkWorldId = (seriesId) => {
  if (typeof seriesId !== 'string' || !WORLD_ID_RE.test(seriesId)) throw invalid('targetSeriesId is invalid.');
  return seriesId;
};

function isPending(summary) {
  if (!summary || typeof summary !== 'object') return false;
  if (summary.integrity !== 'ok') return true;
  const tracks = summary.tracks ?? {};
  return (
    tracks.project === 'open' ||
    tracks.form === 'open' ||
    (Array.isArray(tracks.series) && tracks.series.some((entry) => entry?.state === 'open'))
  );
}

/**
 * W7-BackupRecovery: window.writingDesktop.recovery (SCHNITTSTELLEN §13). `getRoot()` returns the checked recovery root or
 * null; `getProjectFiles()` the map projectId → project.json (library projects and Session3); `getOwnSessionKey()` the key
 * of the running editor session (never offered); `restore` is injected (restore transaction, M3).
 */
export function createRecoveryIpc({
  jobs,
  getRoot,
  getProjectFiles,
  getOwnSessionKey = () => null,
  tokens,
  restore = null,
  result = null,
  seriesPreview = null,
  seriesRestore = null,
  seriesCancel = null,
}) {
  const later = new Set();
  async function discover(pendingOnly = false) {
    const root = getRoot();
    if (!root) return [];
    return jobs.run('recovery.discover', { root, projectFiles: await getProjectFiles(), ...(pendingOnly && {pendingOnly:true}) }, { lane: 'bulk' });
  }
  function checkId(recoveryId) {
    if (typeof recoveryId !== 'string' || !RECOVERY_ID_RE.test(recoveryId)) throw invalid('recoveryId is invalid.');
    return recoveryId;
  }
  const guard =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (error) {
        throw ipcError(error);
      }
    };
  return {
    listPending: guard(async () => {
      const own = getOwnSessionKey();
      return (await discover(true)).filter(
        (entry) => isPending(entry) && !later.has(entry.recoveryId) && entry.sessionKey !== own
      );
    }),
    preview: guard(async (recoveryId) => {
      const root = getRoot();
      if (!root) throw Object.assign(new Error('Recovery is not set up.'), { code: 'E_STORAGE_UNAVAILABLE' });
      const reply = await jobs.run('recovery.preview', { root, recoveryId: checkId(recoveryId) }, { lane: 'bulk' });
      return JSON.parse(Buffer.from(reply.bytes).toString('utf8'));
    }),
    later: guard(async (recoveryId) => {
      later.add(checkId(recoveryId));
      return { kept: true };
    }),
    discard: guard(async ({ recoveryId, confirmToken } = {}) => {
      checkId(recoveryId);
      if (!tokens.consume(confirmToken, 'discard-recovery')) throw invalid('A confirmed discard is required.');
      const entry = (await discover()).find((item) => item.recoveryId === recoveryId);
      if (!entry)
        throw Object.assign(new Error('The recovery session does not exist.'), { code: 'E_STORAGE_NOT_FOUND' });
      return jobs.run(
        'recovery.discard',
        {
          root: getRoot(),
          projectId: entry.projectId,
          sessionKey: entry.sessionKey,
          uptoSeq: entry.lastSeq,
          confirmToken,
        },
        { lane: 'bulk' }
      );
    }),
    restore: guard(async ({ recoveryId, mode, completeFrom, confirmToken, seriesCopy, requestId } = {}) => {
      checkId(recoveryId);
      if (mode !== 'copy' && mode !== 'replace') throw invalid('mode must be copy or replace.');
      const copyChoice = seriesCopy ?? null;
      const copyRequestId = requestId ?? null;
      if (mode === 'replace') {
        if (copyChoice !== null || copyRequestId !== null)
          throw invalid('Series-copy options are only valid for copy mode.');
      } else {
        if (copyChoice !== null && copyChoice !== 'own-world' && copyChoice !== 'detached')
          throw invalid('seriesCopy is invalid.');
        if (
          copyRequestId !== null &&
          (typeof copyRequestId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(copyRequestId))
        )
          throw invalid('requestId is invalid.');
        if (copyChoice !== null && copyRequestId === null) throw invalid('A series-copy choice needs a requestId.');
      }
      if (mode === 'replace' && !tokens.consume(confirmToken, 'replace-project'))
        throw invalid('Replacing the project needs a confirmation.');
      if (typeof restore !== 'function')
        throw Object.assign(new Error('Restore is not available yet.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return restore({
        recoveryId,
        mode,
        completeFrom: completeFrom ?? null,
        seriesCopy: copyChoice,
        requestId: copyRequestId,
      });
    }),
    // W7-BackupRecovery (N-R1, SCHNITTSTELLE §13): series drafts. previewSeries is read only. restoreSeries refuses the session of the
    // running editor, and merge-into needs the confirmation 'replace-series' (consumed once, before the job starts).
    previewSeries: guard(async ({ recoveryId, seriesId, offset = 0, limit = 50, targetSeriesId = null } = {}) => {
      checkId(recoveryId);
      checkSourceSeriesId(seriesId);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw invalid('offset is invalid.');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw invalid('limit is invalid.');
      if (targetSeriesId !== null) checkWorldId(targetSeriesId);
      if (typeof seriesPreview !== 'function')
        throw Object.assign(new Error('Series preview is not available yet.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return seriesPreview({ recoveryId, seriesId, offset, limit, targetSeriesId });
    }),
    restoreSeries: guard(async (options = {}) => {
      const {
        recoveryId,
        seriesId,
        journalGeneration,
        baseSeriesVersion = null,
        contentHash,
        mode,
        targetSeriesId = null,
        confirmToken,
        requestId,
        bookProjectId = null,
      } = options ?? {};
      checkId(recoveryId);
      checkSourceSeriesId(seriesId);
      if (!Number.isSafeInteger(journalGeneration) || journalGeneration < 0)
        throw invalid('journalGeneration is invalid.');
      if (baseSeriesVersion !== null && (!Number.isSafeInteger(baseSeriesVersion) || baseSeriesVersion < 0))
        throw invalid('baseSeriesVersion is invalid.');
      if (typeof contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(contentHash))
        throw invalid('contentHash is invalid.');
      if (mode !== 'new-world' && mode !== 'merge-into') throw invalid('mode must be new-world or merge-into.');
      if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId))
        throw invalid('requestId is invalid.');
      if (bookProjectId !== null && (typeof bookProjectId !== 'string' || !/^[\w-]{1,100}$/.test(bookProjectId)))
        throw invalid('bookProjectId is invalid.');
      if (recoveryId.slice(recoveryId.indexOf('/') + 1) === getOwnSessionKey()) {
        throw Object.assign(new Error('The running editor session cannot be restored from the start-up dialog.'), {
          code: 'E_STORAGE_CONFLICT',
        });
      }
      if (mode === 'merge-into') {
        checkWorldId(targetSeriesId);
        if (!Number.isSafeInteger(baseSeriesVersion) || baseSeriesVersion < 0)
          throw invalid('merge-into needs the current version of the target.');
        if (!tokens.consume(confirmToken, 'replace-series')) throw invalid('Replacing a series needs a confirmation.');
      } else if (targetSeriesId !== null) {
        throw invalid('targetSeriesId is only used with merge-into.');
      }
      if (typeof seriesRestore !== 'function')
        throw Object.assign(new Error('Series restore is not available yet.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return seriesRestore({
        recoveryId,
        seriesId,
        journalGeneration,
        baseSeriesVersion,
        contentHash,
        mode,
        targetSeriesId,
        requestId,
        bookProjectId,
        confirmed: mode === 'merge-into',
      });
    }),
    // N-R1 (O-4): cancels a running series restore by its job id. Before the commit nothing is written; after it the step is atomic.
    cancelRestoreSeries: guard(async (jobId) => {
      if (typeof jobId !== 'string' || !/^[0-9a-f-]{36}$/.test(jobId)) throw invalid('jobId is invalid.');
      if (typeof seriesCancel !== 'function')
        throw Object.assign(new Error('Series restore is not available yet.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return seriesCancel(jobId);
    }),
    result: guard(async (jobId) => {
      if (typeof result !== 'function')
        throw Object.assign(new Error('Restore is not available yet.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return result(jobId);
    }),
    // W7-BackupRecovery (N-R2, recovery.readFormDraft v1 / recovery.clearFormDraft): the complete values of the open form draft
    // on the user's request (bytes as JSON, like preview), and the closing of its track after a confirmed save.
    readFormDraft: guard(async (recoveryId) => {
      const root = getRoot();
      if (!root) throw Object.assign(new Error('Recovery is not set up.'), { code: 'E_STORAGE_UNAVAILABLE' });
      const reply = await jobs.run(
        'recovery.readFormDraft',
        { root, recoveryId: checkId(recoveryId) },
        { lane: 'bulk' }
      );
      return JSON.parse(Buffer.from(reply.bytes).toString('utf8'));
    }),
    clearFormDraft: guard(async ({ recoveryId, formGeneration } = {}) => {
      checkId(recoveryId);
      if (!Number.isSafeInteger(formGeneration) || formGeneration < 0)
        throw invalid('formGeneration must be a non-negative integer.');
      const root = getRoot();
      if (!root) throw Object.assign(new Error('Recovery is not set up.'), { code: 'E_STORAGE_UNAVAILABLE' });
      return jobs.run('recovery.clearFormDraft', { root, recoveryId, formGeneration }, { lane: 'interactive' });
    }),
  };
}

/**
 * W7-BackupRecovery (M3 P-9): window.writingDesktop.backup (SCHNITTSTELLEN §13). Paths stay in the main process; the renderer
 * only sees state ids and inventory ids. deps = { jobs, owner, tokens, getContext, runBackup(reason, { required }), emit,
 * releaseProject(directory), reopenProject(directory), legacySources() }.
 * getContext() → { projectId, projectDirectory, primaryRoot, secondaryRoot, statusFile, libraryRoot } of the open project.
 */
export function createBackupIpc(deps) {
  const results = new Map();
  let runningRestores = 0;
  const conversionPlans = new Map();
  const sameState = (a,b) => a.root===b.root && a.projectId===b.projectId && a.stateId===b.stateId &&
    a.backupRoot===b.backupRoot && a.libraryRoot===b.libraryRoot && a.projectDirectory===b.projectDirectory;
  const selectedState = (ctx,location,stateId) => ({
    root:location==='secondary' ? ctx.secondaryRoot : ctx.primaryRoot,projectId:ctx.projectId,stateId,
    backupRoot:deps.getBackupRoot?.()??ctx.primaryRoot,libraryRoot:ctx.libraryRoot,projectDirectory:ctx.projectDirectory,
  });
  async function inspectState(selected) {
    if(!selected.root || !/^[0-9a-f-]{36}$/.test(selected.stateId))throw invalid('Invalid backup selection.');
    return deps.jobs.run('conversion.inspectBackup',{root:selected.root,projectId:selected.projectId,stateId:selected.stateId,owner:deps.owner},{lane:'bulk'});
  }
  let inventory = new Map();
  const guard =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (error) {
        throw ipcError(error);
      }
    };
  const engineFields = (ctx) => ({
    primaryRoot: ctx.primaryRoot,
    secondaryRoot: ctx.secondaryRoot ?? null,
    statusFile: ctx.statusFile,
    owner: deps.owner,
  });
  async function restoreJob(jobId, { location, stateId, mode, restoreSeries, restoreProfile, admitted, ctx }) {
    const emit = (state, extra = {}) => deps.emit({ jobId, kind: 'restore', state, phase: state, ...extra });
    let reopened = false,
      leaseId = null;
    let released = false;
    let conversion = null;
    try {
      emit('running');
      const root = location === 'secondary' ? ctx.secondaryRoot : ctx.primaryRoot;
      if (!root)
        throw Object.assign(new Error('This backup location is not set up.'), { code: 'E_STORAGE_UNAVAILABLE' });
      if (admitted) {
        const selected=selectedState(ctx,location,stateId);
        const checkpoint=await deps.jobs.run('conversion.backupCheckpoint',{root,projectId:ctx.projectId,stateId,plan:admitted,
          backupRoot:selected.backupRoot,owner:deps.owner},{lane:'bulk'});
        if(checkpoint.sourceSchema!==admitted.sourceSchema||checkpoint.targetSchema!==admitted.targetSchema||checkpoint.projectId!==ctx.projectId||
            typeof checkpoint.identity!=='string'||typeof checkpoint.id!=='string')throw Object.assign(new Error('The pre-conversion checkpoint does not match the selected backup.'),{code:'E_STORAGE_CONFLICT'});
        conversion={backupRoot:selected.backupRoot,checkpointId:checkpoint.id,checkpointIdentity:checkpoint.identity,
          sourceIdentity:admitted.identity,sourceSchema:admitted.sourceSchema,targetSchema:admitted.targetSchema};
        if(!sameState(selected,selectedState(await deps.getContext(),location,stateId)))throw Object.assign(new Error('The active project changed.'),{code:'E_STORAGE_CONFLICT'});
      }
      let safety = null;
      if (mode === 'replace') {
        const made = await deps.runBackup('before-restore', { required: true });
        if (!made?.backupId || typeof made.safetyProjectSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(made.safetyProjectSha256))
          throw Object.assign(new Error('The required safety backup has no verified project identity.'), { code: 'E_STORAGE_INCOMPLETE' });
        safety = { backupId: made.backupId, safetyProjectSha256: made.safetyProjectSha256 };
        await deps.releaseProject(ctx.projectDirectory);
        released = true;
      } else if (!ctx.libraryRoot) {
        throw Object.assign(new Error('A project folder is needed for a copy.'), { code: 'E_STORAGE_UNAVAILABLE' });
      }
      const stagingParent = mode === 'replace' ? path.dirname(ctx.projectDirectory) : ctx.libraryRoot;
      const staged = await deps.jobs.run(
        'restore.stage',
        { root, projectId: ctx.projectId, stateId, stagingParent, owner: deps.owner, profileOnly: true, ...(admitted?{expectedManifestIdentity:admitted.identity}:{}) },
        { lane: 'bulk' }
      );
      leaseId = staged.leaseId ?? null;
      const ran = await deps.jobs.run(
        'restore.run',
        {
          journalFile: staged.journalFile,
          ...(deps.enforceFullProject ? {enforceFullProject:true} : {}),
          mode,
          libraryRoot: ctx.libraryRoot ?? path.dirname(ctx.projectDirectory),
          owner: deps.owner,
          ...(conversion ? { conversion } : {}),
          ...(mode === 'replace'
            ? { target: { projectId: ctx.projectId, directory: ctx.projectDirectory }, safety }
            : {}),
          seriesFromBackup: restoreSeries === true,
        },
        { lane: 'bulk' }
      );
      if (mode === 'replace') {
        await deps.reopenProject(ctx.projectDirectory);
        reopened = true;
      }
      // R-04: the profile area is applied only on request, and only its permitted keys (DATENVERTRAG §8).
      let profileApplied = false;
      if (ran.state === 'completed' && restoreProfile === true && typeof deps.applyProfile === 'function') {
        const extra = JSON.parse(Buffer.from(staged.bytes).toString('utf8'));
        if (extra?.profile && typeof extra.profile === 'object') {
          await deps.applyProfile(extra.profile);
          profileApplied = true;
        }
      }
      results.set(jobId, {
        state: ran.state,
        ...(ran.errorCode ? { errorCode: ran.errorCode } : {}),
        ...(ran.reason === 'modular-conversion-required' ? { reason: ran.reason } : {}),
        projectId: ran.projectId ?? null,
        incomplete: staged.incomplete,
        missingAreas: ran.missingAreas ?? [],
        preservedSnapshots: ran.preservedSnapshots ?? null,
        safetyBackupId: ran.safetyBackupId ?? null,
        profileApplied,
      });
      emit(ran.state === 'completed' ? 'completed' : ran.state, ran.errorCode ? { errorCode: ran.errorCode } : {});
    } catch (error) {
      if (released && !reopened) await deps.reopenProject(ctx.projectDirectory).catch(() => {});
      const wrapped = ipcError(error);
      results.set(jobId, { state: 'failed', errorCode: wrapped.code, projectId: null, missingAreas: [] });
      emit('failed', { errorCode: wrapped.code });
    } finally {
      // M6 befund F2: a restore that did not commit must not keep the backup state's read contract until the app exits.
      if (leaseId) await deps.jobs.run('restore.release', { leaseId }, { lane: 'bulk' }).catch(() => {});
    }
  }
  return {
    get restoring() { return runningRestores > 0; },
    inspectConversion: guard(async ({location='primary',stateId}={}) => {
      const selected=selectedState(await deps.getContext(),location,stateId);
      const plan=await inspectState(selected);
      const {kind,title,sourceSchema,targetSchema,reason,code}=plan;
      if(!['legacy','mixed'].includes(kind))return {kind,title,sourceSchema,targetSchema,reason,code};
      const now=Date.now();
      for(const [key,value] of conversionPlans) if(value.expires<=now)conversionPlans.delete(key);
      const planToken=randomBytes(24).toString('hex');
      conversionPlans.set(planToken,{selected,plan,expires:now+15*60*1000});
      return {kind,title,sourceSchema,targetSchema,planToken};
    }),
    list: guard(async ({ location = 'primary' } = {}) => {
      const ctx = await deps.getContext();
      if (location === 'secondary' && !ctx.secondaryRoot) return [];
      return deps.jobs.run(
        'backup.list',
        {
          ...engineFields(ctx),
          projectId: ctx.projectId,
          location: location === 'secondary' ? 'secondary' : 'primary',
        },
        { lane: 'bulk' }
      );
    }),
    runNow: guard(async () => deps.runBackup('manual', { required: false })),
    status: guard(async () => {
      const ctx = await deps.getContext();
      return deps.jobs.run('backup.status', { ...engineFields(ctx), projectId: ctx.projectId }, { lane: 'bulk' });
    }),
    restore: guard(
      async ({
        location = 'primary',
        stateId,
        mode = 'copy',
        confirmToken,
        conversionPlanToken,
        restoreSeries = false,
        restoreProfile = false,
      } = {}) => {
        if (typeof stateId !== 'string' || !/^[0-9a-f-]{36}$/.test(stateId)) throw invalid('stateId is invalid.');
        if (mode !== 'copy' && mode !== 'replace') throw invalid('mode must be copy or replace.');
        if (mode === 'replace' && !deps.tokens.consume(confirmToken, 'replace-project'))
          throw invalid('Replacing the project needs a confirmation.');
        const ctx=await deps.getContext();
        let admitted;
        {
          const selected=selectedState(ctx,location,stateId);
          const plan=await inspectState(selected);
          if(plan.kind!=='ready') {
            if(plan.kind==='future'||plan.kind==='invalid')throw Object.assign(new Error('This backup cannot be opened.'),{code:plan.code||'E_STORAGE_CORRUPT'});
            if(!selected.backupRoot)throw Object.assign(new Error('A pre-conversion backup location is not available.'),{code:'E_STORAGE_UNAVAILABLE'});
            const consent=conversionPlans.get(conversionPlanToken);
            conversionPlans.delete(conversionPlanToken);
            if(!consent||consent.expires<=Date.now()||!sameState(consent.selected,selected)||consent.plan.identity!==plan.identity||
                consent.plan.kind!==plan.kind||!['legacy','mixed'].includes(plan.kind)||plan.kind==='mixed'&&mode==='replace') {
              throw Object.assign(new Error('A confirmed protected copy is required.'),{code:'E_STORAGE_CONFLICT'});
            }
            admitted=plan;
          } else if(conversionPlanToken)throw Object.assign(new Error('The selected state changed.'),{code:'E_STORAGE_CONFLICT'});
        }
        const jobId = randomBytes(16)
          .toString('hex')
          .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        results.set(jobId, { state: 'running' });
        runningRestores++;
        void restoreJob(jobId, { location, stateId, mode, restoreSeries, restoreProfile, admitted, ctx })
          .finally(() => { runningRestores--; });
        return { jobId };
      }
    ),
    result: guard(async (jobId) => {
      const value = results.get(jobId);
      if (!value) throw Object.assign(new Error('Unknown restore job.'), { code: 'E_STORAGE_NOT_FOUND' });
      return value;
    }),
    legacyInventory: guard(async () => {
      const sources = await deps.legacySources();
      const items = await deps.jobs.run(
        'legacy.inventory',
        { projectDirectories: sources.projectDirectories, sessionDirectories: sources.sessionDirectories },
        { lane: 'bulk' }
      );
      inventory = new Map(items.map((item) => [item.id, item]));
      // M7, P-17: items already transferred (a valid legacy/ entry with the same SHA-256) carry their legacyId, so export and
      // clean-up work in later sessions too. A location that cannot be read leaves `transfer: null` (nothing is offered).
      const transferred = new Map();
      for (const item of items) {
        if (!item.projectId || !item.sha256) {
          item.transfer = null;
          continue;
        }
        try {
          const backupRoot = await deps.legacyBackupRoot(item);
          const key = `${backupRoot}\n${item.projectId}`;
          if (!transferred.has(key))
            transferred.set(
              key,
              await deps.jobs
                .run('legacy.list', { backupRoot, projectId: item.projectId }, { lane: 'bulk' })
                .catch(() => [])
            );
          const match = transferred.get(key).find((entry) => entry.valid && entry.sha256 === item.sha256);
          item.transfer = match ? { legacyId: match.legacyId, importedAt: match.importedAt ?? null } : null;
        } catch {
          item.transfer = null;
        }
      }
      return items.map(({ file: _file, ...item }) => item);
    }),
    legacyConvert: guard(async ({ id, confirmToken } = {}) => {
      if (!deps.tokens.consume(confirmToken, 'legacy-convert')) throw invalid('A confirmed import is required.');
      const item = inventory.get(id);
      if (!item) throw Object.assign(new Error('Unknown old backup.'), { code: 'E_STORAGE_NOT_FOUND' });
      const backupRoot = await deps.legacyBackupRoot(item);
      return deps.jobs.run(
        'legacy.transfer',
        { file: item.file, backupRoot, owner: deps.owner, confirmToken },
        { lane: 'bulk' }
      );
    }),
    // R-95 / D13: an original is removed only after a second confirmation, only when a valid transferred copy with the same
    // hash exists in the backup location, and only when the file is still byte-identical to the inventoried one.
    legacyCleanup: guard(async ({ id, confirmToken } = {}) => {
      if (!deps.tokens.consume(confirmToken, 'legacy-cleanup')) throw invalid('A confirmed clean-up is required.');
      const item = inventory.get(id);
      if (!item || !item.projectId)
        throw Object.assign(new Error('Unknown old backup.'), { code: 'E_STORAGE_NOT_FOUND' });
      const backupRoot = await deps.legacyBackupRoot(item);
      const transferred = await deps.jobs.run(
        'legacy.list',
        { backupRoot, projectId: item.projectId },
        { lane: 'bulk' }
      );
      if (!transferred.some((entry) => entry.valid && entry.sha256 === item.sha256))
        throw Object.assign(new Error('The old backup has not been transferred and checked yet.'), {
          code: 'E_STORAGE_CONFLICT',
        });
      const bytes = await fs.readFile(item.file);
      if (createHash('sha256').update(bytes).digest('hex') !== item.sha256)
        throw Object.assign(new Error('The old backup changed since the inventory.'), { code: 'E_STORAGE_CONFLICT' });
      await fs.unlink(item.file);
      inventory.delete(id);
      return { removed: 1 };
    }),
    legacyExport: guard(async ({ projectId, legacyId, location = 'project' } = {}) => {
      const outputFile = await deps.chooseSavePath?.({ kind: 'legacy-export', name: `${legacyId}.json` });
      if (!outputFile) return null;
      const backupRoot = await deps.legacyBackupRoot({ location, projectId });
      await deps.checkDirectories?.([backupRoot,path.dirname(outputFile)]);
      return deps.jobs.run('legacy.exportOriginal', { backupRoot, projectId, legacyId, outputFile, ...(deps.programRoots && {programRoots:deps.programRoots}) }, { lane: 'bulk' });
    }),
  };
}
