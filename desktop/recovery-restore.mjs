// W7-BackupRecovery (M3 P-9): restore of a crash-recovery session from the start-up dialog (SCHNITTSTELLEN §13/§14a,
// DATENVERTRAG §6.7, §6.9). Runs in the main process as a job: progress and the final state go out as events of kind
// 'restore'; result(jobId) returns { state, projectId, missingAreas, mode }. No Electron import (testable).
//  - replace: the materialized project becomes the next revision of its own project (backup before, normal save path).
//  - copy: a new library project from the materialized project; research files and the snapshot store of the original
//    folder are carried over when it still exists, otherwise they are reported as missing.
// After success the recovery session is removed (R-16: restore + confirmed commit). Form drafts are never applied (R-18).
import fs from 'node:fs/promises';
import path from 'node:path';
import { readProjectFile, serializeProjectFile } from '../storage/project-file.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, SINGLE_FILE_PROJECT_BYTES } from '../public/project-format.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { backendJobs } from '../backend-jobs.mjs';
import { SeriesLibrary } from '../series.mjs';
import { writeFileAtomic } from '../storage/storage-error.mjs';

const RESEARCH_SOURCE_RE = /^research\/[\w-]+\.(pdf|png|jpg|jpeg|gif|webp)$/;
const storageError = (code, message) => Object.assign(new Error(message), { code });

async function prepareRecoveredCopy(directory, envelope, modular = false, full = false) {
  const unified = full && envelope.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION;
  if (!modular && !unified) {
    const text = await serializeProjectFile(envelope);
    if (envelope.project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION || Buffer.byteLength(text) <= SINGLE_FILE_PROJECT_BYTES)
      return text;
  }
  const prepared = await backendJobs.run('project-stage-modules', { directory, envelope, formatVersion: unified ? 2 : 1 });
  return prepared.physicalText;
}

// Only called for an already materialized, compatible recovery copy. The original
// journal retains the exact research references, even when their files are missing.
export async function detachMissingRecoveredFiles(staging, full = false) {
  const filename = path.join(staging, 'project.json');
  const source = await readProjectFile(filename);
  const envelope = await backendJobs.run('json-parse', { text: source.text });
  let detached = 0;
  for (const item of envelope.project.research ?? []) {
    if (!RESEARCH_SOURCE_RE.test(item?.source ?? '')) continue;
    try { await fs.lstat(path.join(staging, ...item.source.split('/'))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      delete item.source;
      detached++;
    }
  }
  if (detached) {
    const formatted = await prepareRecoveredCopy(staging, envelope, source.modular, full);
    await writeFileAtomic(filename, Buffer.from(formatted));
  }
  return detached;
}

async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch {
    return false;
  }
}

async function copyTree(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const source = path.join(from, entry.name),
      target = path.join(to, entry.name);
    if (entry.isDirectory()) await copyTree(source, target);
    else if (entry.isFile()) await fs.copyFile(source, target);
  }
}

const COPY_PROJECT_HASH = Symbol('recovery-copy-project-hash');
const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');
// BKR-N1: identity covers only the materialized book and explicit series choice. Independent form/series journal changes
// must not produce another copy while a committed book copy is being acknowledged.
function copyKeyOf(recoveryId, projectHash, choice = null) {
  return sha256Hex(`${recoveryId}\0${projectHash}\0${choice ?? ''}`);
}
// BKR-N1: the stored world of a series-bound book is read from the library root that holds the series library, never from the
// staging parent. A missing stored world gives null; any other unreadable state is an error before anything is written.
async function savedWorldExists(libraryRoot, seriesId) {
  if (!libraryRoot) throw storageError('E_STORAGE_UNAVAILABLE', 'The project library is not available.');
  if (typeof seriesId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(seriesId))
    throw storageError('E_STORAGE_UNAVAILABLE', 'The series reference is invalid.');
  const seriesRoot = path.join(libraryRoot, '.draftbound-series');
  const seriesDirectory = path.join(seriesRoot, seriesId);
  let rootStat;
  try {
    rootStat = await fs.lstat(seriesRoot);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
    throw storageError('E_STORAGE_UNAVAILABLE', 'The saved series library is not a safe directory.');
  let directoryStat;
  try {
    directoryStat = await fs.lstat(seriesDirectory);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink())
    throw storageError('E_STORAGE_UNAVAILABLE', 'The saved series world is not a safe directory.');
  let fileStat;
  try {
    fileStat = await fs.lstat(path.join(seriesDirectory, 'series.json'));
  } catch (error) {
    if (error?.code === 'ENOENT')
      throw storageError(
        'E_STORAGE_UNAVAILABLE',
        'The saved series world exists but its series file is missing or corrupt.'
      );
    throw error;
  }
  if (!fileStat.isFile() || fileStat.isSymbolicLink())
    throw storageError('E_STORAGE_UNAVAILABLE', 'The saved series world file is not a normal file.');
  return true;
}
async function savedWorldBible(libraryRoot, seriesId) {
  if (!(await savedWorldExists(libraryRoot, seriesId))) return null;
  try {
    return await new SeriesLibrary(libraryRoot).exportBible(seriesId);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw storageError(
      'E_STORAGE_UNAVAILABLE',
      'The saved series world exists but is unreadable or corrupt; no copy was created.'
    );
  }
}

function pendingTracksOf(materialized) {
  const series = Array.isArray(materialized?.series) ? materialized.series : [];
  const openSeriesTracks = Array.isArray(materialized?.tracks?.series)
    ? materialized.tracks.series.filter((entry) => entry?.state === 'open')
    : [];
  const seriesIds = [
    ...new Set(
      [...series, ...openSeriesTracks]
        .map((entry) => entry?.seriesId)
        .filter((seriesId) => typeof seriesId === 'string')
    ),
  ];
  const formOpen =
    (materialized?.form !== null && materialized?.form !== undefined) || materialized?.tracks?.form === 'open';
  return {
    hasOpenTracks: series.length > 0 || openSeriesTracks.length > 0 || formOpen,
    metadata: { series: seriesIds, form: formOpen },
  };
}

/**
 * W7-BackupRecovery: deps = { jobs, getRoot, getLibraryRoot(), getBackupRoot(), getProjectFiles, parseJson(bytes), emit(event),
 * openProject(directory), currentDirectory(), backupBeforeReplace(), replaceProjectState(project),
 * importAsNewProject(stagingDirectory, title, { seriesBible, recoveryCopyKey }), stagingParent, isOpenProjectSeries(seriesId), requireBackupBeforeSeriesReplace(seriesId) }.
 * getLibraryRoot() gives the project library root that holds the series library; getBackupRoot() the managed backup root of the
 * library (safety copies of replaced series worlds go into its own folder). isOpenProjectSeries resolves true when the open project
 * is linked to the series; requireBackupBeforeSeriesReplace rejects unless the engine backup is published/unchanged and complete.
 */
export function createRecoveryRestore(deps) {
  const results = new Map();
  async function materialize(recoveryId) {
    const root = deps.getRoot();
    if (!root) throw storageError('E_STORAGE_UNAVAILABLE', 'Recovery is not set up.');
    // N-R1: the series values stay in the worker; this job needs the envelope, the form, the tracks and the series ids.
    const reply = await deps.jobs.run('recovery.materializeProject', { root, recoveryId }, { lane: 'bulk' });
    const materialized = await deps.parseJson(Buffer.from(reply.bytes));
    if (materialized?.envelope?.project && typeof materialized.envelope.project === 'object') {
      // Do not recursively serialize a potentially large manuscript on the Electron main thread.
      const json = await backendJobs.run('json-stringify', { value: materialized.envelope.project, space: 0 });
      Object.defineProperty(materialized, COPY_PROJECT_HASH, { value: sha256Hex(json) });
    }
    return materialized;
  }
  async function discard(materialized) {
    // The main process discards on its own authority after a committed restore (DATENVERTRAG §6.7); the token only satisfies the store.
    await deps.jobs
      .run(
        'recovery.discard',
        {
          root: deps.getRoot(),
          projectId: materialized.projectId,
          sessionKey: materialized.sessionKey,
          uptoSeq: materialized.lastSeq,
          confirmToken: `restored-${randomUUID()}`,
        },
        { lane: 'bulk' }
      )
      .catch(() => {});
  }
  async function replace(materialized) {
    const files = await deps.getProjectFiles();
    const file = files[materialized.projectId];
    if (!file || !(await exists(file)))
      throw storageError(
        'E_STORAGE_NOT_FOUND',
        'The project folder of this recovery is missing; restore it as a copy.'
      );
    const directory = path.dirname(file);
    await deps.checkReplaceFormat?.(directory, materialized.envelope.project.schemaVersion);
    const current = deps.currentDirectory();
    if (!current || path.resolve(current).toLowerCase() !== path.resolve(directory).toLowerCase())
      await deps.openProject(directory);
    await deps.backupBeforeReplace();
    const saved = await deps.replaceProjectState(materialized.envelope.project);
    return { projectId: saved.projectId, version: saved.version, missingAreas: [] };
  }
  // BKR-N1: the backup-root receipt preserves the finished result; ProjectLibrary's import marker is the commit authority.
  const receiptDirectory = () => {
    const root = typeof deps.getBackupRoot === 'function' ? (deps.getBackupRoot() ?? null) : null;
    return root ? path.join(root, 'wiederherstellungs-kopien') : null;
  };
  async function readCopyReceipt(key) {
    const directory = receiptDirectory();
    if (!directory) return null;
    try {
      const receipt = JSON.parse(await fs.readFile(path.join(directory, `${key}.json`), 'utf8'));
      return receipt?.format === 'draftbound-recovery-copy' &&
        receipt.key === key &&
        typeof receipt.projectId === 'string' &&
        Array.isArray(receipt.missingAreas)
        ? receipt
        : null;
    } catch {
      return null;
    }
  }
  async function writeCopyReceipt(key, receipt) {
    const directory = receiptDirectory();
    if (!directory) return;
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, `${key}.json`);
    const temporary = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(
      temporary,
      JSON.stringify({ format: 'draftbound-recovery-copy', version: 1, key, ...receipt }, null, 2),
      { flag: 'wx' }
    );
    await fs.rename(temporary, file);
  }
  async function copy(materialized, recoveryId, choice) {
    const files = await deps.getProjectFiles();
    const originalFile = files[materialized.projectId];
    const original = originalFile && (await exists(originalFile)) ? path.dirname(originalFile) : null;
    // BKR-N1 (Runde 1): a book with a series link is copied only after the author chose its series world explicitly. Nothing is written before.
    const sourceSeriesId =
      typeof materialized.envelope.project.series?.id === 'string' ? materialized.envelope.project.series.id : null;
    if (sourceSeriesId && choice !== 'own-world' && choice !== 'detached') {
      throw storageError('E_STORAGE_INVALID_INPUT', 'The choice of the series world is missing.');
    }
    const projectHash =
      materialized[COPY_PROJECT_HASH] ??
      sha256Hex(await backendJobs.run('json-stringify', { value: materialized.envelope.project, space: 0 }));
    const key = copyKeyOf(recoveryId, projectHash, sourceSeriesId ? choice : null);
    const staging = path.join(deps.stagingParent, `.draftbound-recovery-copy-${randomUUID()}`);
    const missing = new Set(['attachments', 'snapshots', 'series-saved']);
    let operationError = null;
    try {
      await fs.mkdir(staging, { recursive: true });
      const sourceProject = materialized.envelope.project;
      let project = sourceProject;
      // BKR-N1 (Runde 1): the author's choice decides. own-world: the stored world is the explicit source of a new world of the copy; detached:
      // the copy has no series reference. A stored world that does not exist is named as missing in both cases; no broken reference stays.
      let seriesBible = null,
        seriesCopy = null;
      if (sourceSeriesId) {
        const savedWorldPresent = await savedWorldExists(libraryRoot(), sourceSeriesId);
        // Validate an existing world even when the author chose detachment so a corrupt world is not reported as healthy/present.
        const savedBible = savedWorldPresent ? await savedWorldBible(libraryRoot(), sourceSeriesId) : null;
        if (choice === 'own-world') {
          seriesBible = savedBible;
          if (seriesBible) {
            missing.delete('series-saved');
            seriesCopy = {
              status: 'own-world',
              reason: null,
              choice,
              sourceSeriesId,
              seriesId: null,
              savedWorldPresent: true,
            };
          } else {
            project = { ...sourceProject };
            delete project.series;
            seriesCopy = {
              status: 'detached',
              reason: 'saved-world-missing',
              choice,
              sourceSeriesId,
              seriesId: null,
              savedWorldPresent: false,
            };
          }
        } else {
          project = { ...sourceProject };
          delete project.series;
          if (savedWorldPresent) missing.delete('series-saved');
          seriesCopy = {
            status: 'detached',
            reason: 'chosen-without-series',
            choice,
            sourceSeriesId,
            seriesId: null,
            savedWorldPresent,
          };
        }
      }
      const stagedProject = await prepareRecoveredCopy(staging, { version: 0, project }, false, deps.enforceFullProject);
      await fs.writeFile(path.join(staging, 'project.json'), stagedProject, { flag: 'wx' });
      if (original) {
        const sources = [
          ...new Set(
            (project.research ?? [])
              .map((item) => item?.source)
              .filter((source) => typeof source === 'string' && RESEARCH_SOURCE_RE.test(source))
          ),
        ];
        let copied = 0;
        for (const source of sources) {
          const from = path.join(original, ...source.split('/'));
          if (!(await exists(from))) continue;
          await fs.mkdir(path.join(staging, 'research'), { recursive: true });
          await fs.copyFile(from, path.join(staging, ...source.split('/')));
          copied += 1;
        }
        if (copied === sources.length) missing.delete('attachments');
        if (await exists(path.join(original, 'snapshots'))) {
          await copyTree(path.join(original, 'snapshots'), path.join(staging, 'snapshots'));
          missing.delete('snapshots');
        } else missing.delete('snapshots');
      }
      const title = typeof project.title === 'string' && project.title ? project.title : 'Wiederhergestellt';
      const imported = await deps.importAsNewProject(staging, `${title} (wiederhergestellt)`, {
        ...(seriesBible ? { seriesBible } : {}),
        recoveryCopyKey: key,
        missingAttachments: missing.has('attachments'),
        journalDirectory: path.join(deps.getRoot(), materialized.projectId, materialized.sessionKey),
      });
      if (seriesCopy?.status === 'own-world') {
        if (typeof imported.seriesId !== 'string' || !imported.seriesId)
          throw storageError('E_STORAGE_UNAVAILABLE', 'The copied series world was not linked to the imported book.');
        seriesCopy.seriesId = imported.seriesId;
      }
      const outcome = {
        projectId: imported.projectId,
        directory: imported.directory,
        missingAreas: [...missing],
        ...(imported.checkpointId ? {checkpointId: imported.checkpointId} : {}),
        ...(imported.detachedResearchFiles ? {detachedResearchFiles: imported.detachedResearchFiles} : {}),
        ...(seriesCopy ? { seriesCopy } : {}),
        ...(imported.alreadyImported ? { alreadyCopied: true } : {}),
      };
      const identityKey = imported.recoveryCopyKey ?? key;
      const receipt = await readCopyReceipt(identityKey);
      if (receipt && receipt.projectId !== imported.projectId) {
        const oldFile = (await deps.getProjectFiles())[receipt.projectId];
        if (oldFile && (await exists(oldFile)))
          throw storageError(
            'E_STORAGE_UNAVAILABLE',
            'The saved recovery-copy receipt does not match the verified library copy.'
          );
        await fs.rm(path.join(receiptDirectory(), `${identityKey}.json`), { force: true });
      }
      if (receipt?.projectId === imported.projectId) {
        outcome.missingAreas = receipt.missingAreas;
        if (receipt.seriesCopy) outcome.seriesCopy = receipt.seriesCopy;
      } else {
        await writeCopyReceipt(identityKey, {
          projectId: imported.projectId,
          missingAreas: outcome.missingAreas,
          ...(outcome.seriesCopy ? { seriesCopy: outcome.seriesCopy } : {}),
        });
      }
      return outcome;
    } catch (error) {
      operationError = error;
      throw error;
    } finally {
      try {
        await fs.rm(staging, { recursive: true, force: true });
      } catch (cleanupError) {
        if (operationError)
          operationError.message = `${operationError.message} Recovery staging cleanup failed at ${staging}: ${cleanupError.message}`;
        else throw cleanupError;
      }
    }
  }
  // W7-BackupRecovery (N-R1, SCHNITTSTELLE §13): series drafts. Each draft is restored by its own job; project and form tracks are
  // not touched. A repeated request (same requestId) answers with the same job while it runs or after it completed. A failed or
  // cancelled request is released again; its repetition finds a world written before (worker side).
  const seriesRequests = new Map(); // recoveryId + requestId -> jobId
  // BKR-N1 (Runde 1): a copy request is identified by recovery, the chosen series world and the request id (same logic as the series requests).
  const copyRequests = new Map(); // recoveryId + choice + requestId -> jobId
  const seriesControllers = new Map(); // jobId -> AbortController while the job runs
  const libraryRoot = () => (typeof deps.getLibraryRoot === 'function' ? (deps.getLibraryRoot() ?? null) : null);
  const backupRoot = () => (typeof deps.getBackupRoot === 'function' ? (deps.getBackupRoot() ?? null) : null);
  // W7-BackupRecovery (N-R1, O-6): the link button is offered only for the book that is open in the editor; any other book gets a hint.
  async function isOpenBook(projectId) {
    try {
      return typeof deps.isOpenProjectBook === 'function' ? (await deps.isOpenProjectBook(projectId)) === true : false;
    } catch {
      return false;
    }
  }
  // BKR-N2 (Weg 1): the link offer is made only for the open book without a series link. A book that already belongs to a series stays
  // there and is explained; an unknown state offers nothing. The link handler checks the same facts again before it writes anything.
  async function linkStateOf(bookProjectId, targetSeriesId) {
    if (!bookProjectId) return { open: false, state: null };
    if (typeof deps.openBookSeries !== 'function') {
      const open = await isOpenBook(bookProjectId);
      return { open, state: open ? 'unknown' : 'not-open' };
    }
    try {
      const book = await deps.openBookSeries(bookProjectId);
      if (!book || book.open !== true) return { open: false, state: 'not-open' };
      if (!book.seriesId) return { open: true, state: 'offer' };
      return { open: true, state: book.seriesId === targetSeriesId ? 'linked-same' : 'linked-other' };
    } catch {
      return { open: false, state: 'unknown' };
    }
  }
  const sessionParts = (recoveryId) => {
    const slash = recoveryId.indexOf('/');
    return { projectId: recoveryId.slice(0, slash), sessionKey: recoveryId.slice(slash + 1) };
  };
  async function previewSeries({ recoveryId, seriesId, offset = 0, limit = 50, targetSeriesId = null }) {
    const root = deps.getRoot();
    if (!root) throw storageError('E_STORAGE_UNAVAILABLE', 'Recovery is not set up.');
    const reply = await deps.jobs.run(
      'recovery.previewSeries',
      {
        root,
        libraryRoot: libraryRoot(),
        recoveryId,
        seriesId,
        offset,
        limit,
        targetSeriesId,
      },
      { lane: 'bulk' }
    );
    return JSON.parse(Buffer.from(reply.bytes).toString('utf8'));
  }
  // Cancellation (O-4): the job's own signal. A cancelled job before its commit writes nothing; after the commit the step is atomic.
  function cancelSeries(jobId) {
    const controller = seriesControllers.get(jobId);
    if (!controller) return { cancelled: false };
    controller.abort();
    return { cancelled: true };
  }
  async function pauseBackupForOpenProject(targetSeriesId) {
    const open =
      typeof deps.isOpenProjectSeries === 'function' ? await deps.isOpenProjectSeries(targetSeriesId) : false;
    if (!open) return null;
    // review point 3 (O-2): the world belongs to the open project; the engine backup must be published/unchanged and complete first.
    if (typeof deps.requireBackupBeforeSeriesReplace !== 'function')
      throw storageError('E_STORAGE_UNAVAILABLE', 'The required backup is not available.');
    return deps.requireBackupBeforeSeriesReplace(targetSeriesId);
  }
  function startSeries({
    recoveryId,
    seriesId,
    journalGeneration,
    baseSeriesVersion = null,
    contentHash,
    mode,
    targetSeriesId = null,
    bookProjectId = null,
    confirmed = false,
    requestId,
  }) {
    const key = `${recoveryId}\n${requestId}`;
    if (seriesRequests.has(key)) return { jobId: seriesRequests.get(key) };
    const jobId = randomUUID();
    seriesRequests.set(key, jobId);
    const controller = new AbortController();
    seriesControllers.set(jobId, controller);
    const emit = (state, extra = {}) => deps.emit({ jobId, kind: 'restore', state, phase: state, ...extra });
    results.set(jobId, { state: 'running' });
    emit('running');
    (async () => {
      const { projectId, sessionKey } = sessionParts(recoveryId);
      let committed = null;
      try {
        const root = deps.getRoot();
        if (!root) throw storageError('E_STORAGE_UNAVAILABLE', 'Recovery is not set up.');
        if (mode === 'merge-into') await pauseBackupForOpenProject(targetSeriesId);
        committed = await deps.jobs.run(
          'recovery.restoreSeries',
          {
            root,
            libraryRoot: libraryRoot(),
            safetyRoot: backupRoot(),
            recoveryId,
            seriesId,
            journalGeneration,
            baseSeriesVersion,
            contentHash,
            mode,
            targetSeriesId,
            confirmed: confirmed === true,
            requestId,
          },
          { lane: 'bulk', signal: controller.signal }
        );
        // Quittung (DATENVERTRAG §6.3, §6.4; O-1). The origin world itself was written: its real version goes into the saved mark.
        // Any other world was written: the track is acknowledged by the journal record series-restored, which names the world.
        let acknowledgement;
        if (mode === 'merge-into' && targetSeriesId === seriesId) {
          await deps.jobs.run(
            'recovery.markSeriesSaved',
            {
              root,
              projectId,
              sessionKey,
              seriesId,
              version: committed.version,
              seriesGeneration: committed.seriesGeneration,
            },
            { lane: 'interactive' }
          );
          acknowledgement = 'saved';
        } else {
          await deps.jobs.run(
            'recovery.markSeriesRestored',
            {
              root,
              projectId,
              sessionKey,
              seriesId,
              seriesGeneration: committed.seriesGeneration,
              restoredAs: committed.targetSeriesId,
              contentHash: committed.contentHash,
            },
            { lane: 'interactive' }
          );
          acknowledgement = 'restored';
        }
        // The session is removed only when every track is saved and the project track is saved as well (DATENVERTRAG §6.7).
        const after = await materialize(recoveryId).catch(() => null);
        const open = after
          ? after.tracks.series.filter((entry) => entry.state === 'open').map((entry) => entry.seriesId)
          : [seriesId];
        const retained =
          after === null ||
          after.integrity !== 'ok' ||
          after.tracks.project !== 'saved' ||
          after.tracks.form !== 'none' ||
          open.length > 0;
        if (after !== null && !retained) await discard(after);
        const link = await linkStateOf(bookProjectId, committed.targetSeriesId);
        results.set(jobId, {
          state: 'completed',
          mode,
          targetSeriesId: committed.targetSeriesId,
          created: committed.created,
          version: committed.version,
          safetyCopy: committed.safetyCopy ?? null,
          acknowledgement,
          seriesAcknowledged: true,
          linkOffered: bookProjectId ? { bookProjectId, seriesId: committed.targetSeriesId, open: link.open } : null,
          linkState: link.state,
          recoveryRetained: retained,
          pendingTracks: { series: open, form: after ? after.tracks.form === 'open' : false },
          cancelRequestedAfterCommit: controller.signal.aborted,
        });
        emit('completed');
      } catch (error) {
        const code =
          typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code)
            ? error.code
            : 'E_STORAGE_UNAVAILABLE';
        const state = code === 'E_STORAGE_CANCELLED' ? 'cancelled' : 'failed';
        // A failed or cancelled request is released again: the same requestId may run again and finds a world written before.
        seriesRequests.delete(key);
        results.set(jobId, {
          state,
          mode,
          errorCode: code,
          targetSeriesId: committed?.targetSeriesId ?? null,
          created: committed?.created ?? false,
          version: committed?.version ?? null,
          committed: committed !== null,
          safetyCopy: committed?.safetyCopy ?? null,
          seriesAcknowledged: false,
          linkOffered: null,
        });
        emit(state, { errorCode: code });
      } finally {
        seriesControllers.delete(jobId);
      }
    })();
    return { jobId };
  }
  return {
    get restoring() {
      for (const result of results.values()) if (result.state === 'running') return true;
      return false;
    },
    previewSeries,
    startSeries,
    cancelSeries,
    start({ recoveryId, mode, completeFrom = null, seriesCopy = null, requestId = null }) {
      if (completeFrom !== null)
        throw storageError(
          'E_STORAGE_INVALID_INPUT',
          'Supplementing recovery from a separate backup is not supported by this restore path.'
        );
      if (seriesCopy !== null && seriesCopy !== 'own-world' && seriesCopy !== 'detached')
        throw storageError('E_STORAGE_INVALID_INPUT', 'The choice of the series world is invalid.');
      if (requestId !== null && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)))
        throw storageError('E_STORAGE_INVALID_INPUT', 'The request id is invalid.');
      // A repeated copy request with the same identity answers with the same job while it runs or after it completed; a failed one is released.
      const requestKey =
        mode === 'copy' && requestId !== null ? `${recoveryId}\n${seriesCopy ?? ''}\n${requestId}` : null;
      if (requestKey !== null && copyRequests.has(requestKey)) return { jobId: copyRequests.get(requestKey) };
      const jobId = randomUUID();
      if (requestKey !== null) copyRequests.set(requestKey, jobId);
      const emit = (state, extra = {}) => deps.emit({ jobId, kind: 'restore', state, phase: state, ...extra });
      results.set(jobId, { state: 'running' });
      emit('running');
      (async () => {
        try {
          const materialized = await materialize(recoveryId);
          const outcome =
            mode === 'replace' ? await replace(materialized) : await copy(materialized, recoveryId, seriesCopy);
          // A project commit does not acknowledge independent series or form generations (§6.4/§6.7).
          // This adapter cannot safely apply those drafts, so keep the whole session for a later explicit action.
          const pending = pendingTracksOf(materialized);
          const retainJournal = pending.hasOpenTracks || Boolean(outcome.checkpointId || outcome.detachedResearchFiles);
          if (!retainJournal) await discard(materialized);
          results.set(jobId, {
            state: 'completed',
            mode,
            ...outcome,
            recoveryRetained: retainJournal,
            pendingTracks: pending.metadata,
          });
          emit('completed');
        } catch (error) {
          const code =
            typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code)
              ? error.code
              : 'E_STORAGE_UNAVAILABLE';
          if (requestKey !== null) copyRequests.delete(requestKey);
          const state = code === 'E_STORAGE_CANCELLED' ? 'cancelled' : 'failed';
          results.set(jobId, { state, mode, errorCode: code, projectId: null, missingAreas: [] });
          emit(state, { errorCode: code });
        }
      })();
      return { jobId };
    },
    result(jobId) {
      const value = results.get(jobId);
      if (!value) throw storageError('E_STORAGE_NOT_FOUND', 'Unknown restore job.');
      return value;
    },
  };
}
