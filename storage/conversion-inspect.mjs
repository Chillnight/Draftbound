import fs from 'node:fs/promises';
import path from 'node:path';
import { checkedBytes, isUnifiedProject, readUnifiedModel, verifyProjectStorage } from './project-modules.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { hasConflictingManuscriptViews, validateProject } from '../project.mjs';
import { validateSeries, safeId } from '../series.mjs';
import { canonicalJson, SnapshotStore } from './snapshot-store.mjs';
import { readProjectSource } from './project-file.mjs';
import { isProjectCapacityError, projectCapacityError } from './project-capacity.mjs';
import { externalizeSnapshots } from './snapshot-migration.mjs';
import { isProcessAliveDefault, WRITER_LOCK_FILE } from './ownership.mjs';
import { RecoveryStore } from './recovery-store.mjs';
import { inspectPendingCorkboardActivation } from './corkboard-activation.mjs';
import { StorageError, toStorageError } from './storage-error.mjs';
import {
  changedSource, checkAbort, pathKey, readConversionFile, safeConversionPath, sameFile, sha256,
  statOrMissing, unsafePath, validSegment, walkConversionTree,
} from './conversion-files.mjs';

const seriesLimit = 32 * 1024 * 1024;
const attachmentPattern = /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const projectIdPattern = /^[\w-]{1,100}$/;
const writerPaths = new Set([WRITER_LOCK_FILE, `${WRITER_LOCK_FILE}.claim`]);
const snapshotTransientDirectories = new Set(['snapshots/tmp', 'snapshots/objects/tmp', 'snapshots/leases']);
const snapshotLockPaths = new Set(['snapshots/lock', 'snapshots/objects/tmp/lock.claim']);
const pendingPaths = new Set(['snapshots/embedded-restore.pending', '.draftbound-corkboard-upgrade/pending.json']);
const seriesLocks = new Set(['series.lock', 'series.acquire.lock']);
const seriesTemp = /^series(?:\.previous)?\.json\.[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.tmp$/i;

export async function assertSnapshotReadersReleased(snapshotRoot) {
  const leases=path.join(snapshotRoot,'leases');
  await safeConversionPath(leases,{allowMissing:true});
  if(await statOrMissing(leases) && (await fs.readdir(leases)).length) throw condition('E_STORAGE_BUSY','snapshot-reader-active');
}

function condition(code, reason) {
  return new StorageError(code, 'The project is unavailable for conversion.', { detail: { reason } });
}

async function assertNoMarker(filename, code, reason) {
  const stat = await statOrMissing(filename);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isFile()) throw unsafePath();
  throw condition(code, reason);
}

/** Only explicit internal locks and ephemeral work directories are excluded. Other authored/local evidence is retained. */
export function classifyConversionBookPath(relative, stat, { ignoreWriterLock = false } = {}) {
  const name = relative.toLowerCase();
  if (writerPaths.has(name) || snapshotLockPaths.has(name)) {
    if (!stat.isFile()) throw unsafePath();
    if (writerPaths.has(name) && ignoreWriterLock) return 'exclude';
    throw condition('E_STORAGE_BUSY', 'writer-active');
  }
  if (pendingPaths.has(name)) throw condition('E_STORAGE_CONFLICT', 'recovery-pending');
  if (snapshotTransientDirectories.has(name)) {
    if (!stat.isDirectory()) throw unsafePath();
    return 'exclude';
  }
  return 'include';
}

function classifySeriesPath(relative, stat) {
  if (seriesLocks.has(relative.toLowerCase())) {
    if (!stat.isFile()) throw unsafePath();
    throw condition('E_STORAGE_BUSY', 'series-writer-active');
  }
  if (seriesTemp.test(relative)) {
    if (!stat.isFile()) throw unsafePath();
    return 'exclude';
  }
  return 'include';
}

async function checkedJson(filename, { signal, project = false, maxProjectBytes, limit = seriesLimit, label, onEditorPreflight }) {
  checkAbort(signal);
  const stat = await statOrMissing(filename);
  if (!stat) throw condition('E_STORAGE_INCOMPLETE', `${label}-missing`);
  if (stat.isSymbolicLink() || !stat.isFile()) throw unsafePath();
  if (!project && stat.size > limit) throw condition('E_STORAGE_LIMIT', `${label}-too-large`);
  const source = project ? await readProjectSource(filename, stat, { signal, maxProjectBytes }) : null;
  const bytes = project ? source.bytes : await checkedBytes(filename, stat.size, fs);
  checkAbort(signal);
  if (!sameFile(stat, await statOrMissing(filename))) throw changedSource();
  try {
    const physical = source?.text ?? utf8.decode(bytes);
    if (project && isUnifiedProject(physical)) {
      const value = await readUnifiedModel(path.dirname(filename), physical, { signal, maxProjectBytes, metadataOnly: true, onEditorPreflight });
      return { value, digest: sha256(bytes), stat, storage: 'full-v2' };
    }
    const text = project ? await verifyProjectStorage(path.dirname(filename), physical, { signal, maxProjectBytes }) : physical;
    const storage = text === physical ? 'single' : 'modular-v1';
    return { value: JSON.parse(text), digest: source?.identity ?? sha256(bytes), stat, storage };
  } catch (error) {
    if (error?.code?.startsWith('E_STORAGE_') || signal?.aborted) throw error;
    throw condition('E_STORAGE_CORRUPT', `${label}-invalid`);
  }
}

function projectDetails(envelope) {
  const project = envelope?.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) throw condition('E_STORAGE_CORRUPT', 'project-invalid');
  if (!Number.isSafeInteger(project.schemaVersion) || project.schemaVersion < 1) throw condition('E_STORAGE_CORRUPT', 'project-schema-invalid');
  return { sourceSchema: project.schemaVersion,
    title: typeof project.title === 'string' ? project.title.slice(0, 500) : null,
    projectId: projectIdPattern.test(project.id ?? '') && typeof project.id === 'string' ? project.id : null,
    revision: Number.isSafeInteger(envelope.version) && envelope.version >= 0 ? envelope.version : null };
}

// A historical reference has no digest. Check the required container markers before
// converting it. Some readers accept trailing data, so a valid trailer may precede EOF.
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const pngTrailer = Buffer.from('0000000049454e44ae426082', 'hex');
const jpegTrailer = Buffer.from([0xff, 0xd9]);
async function containsTrailer(file, size, marker, signal) {
  const buffer = Buffer.allocUnsafe(Math.min(size, 16 * 1024));
  for (let end = size; end >= marker.length;) {
    checkAbort(signal);
    const start = Math.max(0, end - buffer.length);
    const { bytesRead } = await file.read(buffer, 0, end - start, start);
    if (bytesRead !== end - start) throw changedSource();
    if (buffer.subarray(0, bytesRead).includes(marker)) return true;
    if (!start) break;
    end = start + marker.length - 1;
  }
  return false;
}

async function checkAttachmentContainer(filename, stat, signal) {
  const file = await fs.open(filename, 'r');
  try {
    if (!sameFile(stat, await file.stat())) throw changedSource();
    const prefix = Buffer.alloc(Math.min(1024, stat.size));
    if ((await file.read(prefix, 0, prefix.length, 0)).bytesRead !== prefix.length) throw changedSource();
    let intact = false;
    switch (path.extname(filename).toLowerCase()) {
      case '.png':
        intact = stat.size >= 57 && prefix.subarray(0, 16).equals(pngHeader) &&
          prefix.readUInt32BE(16) > 0 && prefix.readUInt32BE(20) > 0 && await containsTrailer(file, stat.size, pngTrailer, signal);
        break;
      case '.jpg':
      case '.jpeg':
        intact = stat.size >= 12 && prefix.readUInt16BE(0) === 0xffd8 && prefix[2] === 0xff &&
          await containsTrailer(file, stat.size, jpegTrailer, signal);
        break;
      case '.gif':
        intact = stat.size >= 14 && ['GIF87a', 'GIF89a'].includes(prefix.toString('ascii', 0, 6)) &&
          prefix.readUInt16LE(6) > 0 && prefix.readUInt16LE(8) > 0 && await containsTrailer(file, stat.size, Buffer.from([0x3b]), signal);
        break;
      case '.webp':
        intact = stat.size >= 20 && prefix.toString('latin1', 0, 4) === 'RIFF' && prefix.toString('latin1', 8, 12) === 'WEBP' &&
          prefix.readUInt32LE(4) >= 12 && 8 + prefix.readUInt32LE(4) <= stat.size && 20 + prefix.readUInt32LE(16) <= stat.size;
        break;
      case '.pdf':
        intact = prefix.includes('%PDF-') && await containsTrailer(file, stat.size, Buffer.from('%%EOF'), signal);
        break;
    }
    if (!sameFile(stat, await file.stat()) || !sameFile(stat, await statOrMissing(filename))) throw changedSource();
    if (!intact) throw condition('E_STORAGE_CORRUPT', 'attachment-damaged');
  } finally {
    await file.close();
  }
}

async function verifyAttachments(directory, project, signal, checkContainers, allowMissing = false) {
  const sources = new Set(project.research.map(item => item.source).filter(source => source?.startsWith('research/')));
  for (const source of sources) {
    checkAbort(signal);
    if (!attachmentPattern.test(source)) throw condition('E_STORAGE_UNSAFE_PATH', 'attachment-path-unsafe');
    const filename = path.join(directory, ...source.split('/'));
    await safeConversionPath(filename, { file: true, allowMissing: true });
    const stat = await statOrMissing(filename);
    if (!stat && allowMissing && !checkContainers) continue;
    if (!stat || stat.size === 0) throw condition('E_STORAGE_INCOMPLETE', 'attachment-missing');
    if (checkContainers) await checkAttachmentContainer(filename, stat, signal);
  }
}

async function linkedSeries(libraryRoot, project, signal) {
  const id = project.series?.id;
  if (!id) return null;
  if (!libraryRoot) throw condition('E_STORAGE_INCOMPLETE', 'series-library-missing');
  safeId(id);
  const directory = await safeConversionPath(path.join(libraryRoot, '.draftbound-series', id), { allowMissing: true });
  for (const name of seriesLocks) await assertNoMarker(path.join(directory, name), 'E_STORAGE_BUSY', 'series-writer-active');
  const files = [];
  for (const name of ['series.json', 'series.previous.json']) {
    const filename = path.join(directory, name);
    if (name === 'series.previous.json' && !await statOrMissing(filename)) continue;
    const file = await checkedJson(filename, { signal, label: 'series' });
    if (Number.isSafeInteger(file.value?.schemaVersion) && file.value.schemaVersion > 1) {
      throw condition('E_STORAGE_UNSUPPORTED_VERSION', 'series-schema-newer');
    }
    try { validateSeries(file.value, id); }
    catch { throw condition('E_STORAGE_CORRUPT', 'series-invalid'); }
    files.push({ name, digest: file.digest });
  }
  return { id, directory, files };
}

async function inspectSnapshotPaths(directory, options) {
  const snapshotRoot = path.join(directory, 'snapshots');
  const stat = await statOrMissing(snapshotRoot);
  if (!stat) return new Map();
  await safeConversionPath(snapshotRoot);
  const files = new Map();
  for await (const entry of walkConversionTree(snapshotRoot, {
    signal: options.signal,
    prefix: 'snapshots',
    classify: (relative, info) => classifyConversionBookPath(relative, info, options),
  })) {
    if (entry.kind === 'file') files.set(entry.path, entry.stat);
  }
  const claim = await safeConversionPath(path.join(snapshotRoot, 'objects', 'tmp', 'lock.claim'), { file: true, allowMissing: true });
  await assertNoMarker(claim, 'E_STORAGE_BUSY', 'writer-active');
  return files;
}

/** Fingerprint all durable files and empty folders, including the exact shared-series source. */
export async function collectConversionInventory({ directory, series, signal, ignoreWriterLock }) {
  const sources = [{ area: 'book', root: directory, classify: (relative, stat) => classifyConversionBookPath(relative, stat, { ignoreWriterLock }) }];
  if (series) sources.push({ area: 'series', root: series.directory, classify: classifySeriesPath });
  const entries = [];
  for (const { area, root, classify } of sources) {
    for await (const entry of walkConversionTree(root, { classify, signal })) {
      const { path: relative, kind, filename, stat } = entry;
      const file = kind === 'file' ? await readConversionFile(filename, { signal }) : {};
      if (kind === 'file' && !sameFile(stat, await statOrMissing(filename))) throw changedSource();
      entries.push({ area, path: relative, kind, ...file });
    }
  }
  return entries;
}

export async function assertRecoveryResolved(recoveryRoot, projectId, projectFile, signal, sectionOwner = null,
  { requireSavedGeneration = false } = {}) {
  if (!recoveryRoot || !validSegment(projectId)) return;
  const root = await safeConversionPath(recoveryRoot, { allowMissing: true });
  const store = new RecoveryStore(root, { owner: sectionOwner, isProcessAlive: isProcessAliveDefault });
  const projectRecovery = path.join(root, projectId);
  const pending = await store.hasPendingConversionRecovery({ projectId, projectFile, signal, acknowledgeSaved: !!sectionOwner,
    requireSavedGeneration,
    async checkDirectory(directory, options) {
      await safeConversionPath(directory, options);
      if (directory === projectRecovery) return;
      // Journal readers resolve blob identifiers under this session. Refuse links before following any journal paths.
      for await (const entry of walkConversionTree(directory, { signal })) {
        if (entry.path === 'lock' || entry.path === 'objects/tmp/lock.claim') throw condition('E_STORAGE_BUSY', 'recovery-writer-active');
      }
    },
  });
  if (pending) throw condition('E_STORAGE_CONFLICT', 'recovery-pending');
}

export const bookConversionIdentity = (directory, seriesDirectory, contentIdentity) => sha256(canonicalJson([
  pathKey(directory), seriesDirectory ? pathKey(seriesDirectory) : null, contentIdentity,
]));

const mixedSchema = (sourceSchema, historyMinimumSchema) => historyMinimumSchema > Math.max(3, sourceSchema);

function classifySchema(sourceSchema, historyMinimumSchema, targetSchema) {
  if (sourceSchema > targetSchema || historyMinimumSchema > targetSchema) {
    return { kind: 'future', targetSchema: Math.max(sourceSchema, historyMinimumSchema), migrationId: null };
  }
  if (mixedSchema(sourceSchema, historyMinimumSchema)) {
    return { kind: 'mixed', targetSchema, migrationId: 'protected-copy-schema-' + sourceSchema + '-to-' + targetSchema };
  }
  if (sourceSchema < targetSchema) {
    return { kind: 'legacy', targetSchema, migrationId: 'schema-' + sourceSchema + '-to-' + targetSchema };
  }
  return { kind: 'ready', targetSchema, migrationId: null };
}

export function classifyConversionSchema(sourceSchema, historyMinimumSchema = 0) {
  return classifySchema(sourceSchema, historyMinimumSchema, CURRENT_PROJECT_SCHEMA_VERSION);
}

/** Storage-only changes still require consent and a distinct, restorable checkpoint. */
export function fullProjectMigrationId({ sourceStorage, sourceSchema, targetSchema, kind }) {
  return `${kind === 'mixed' ? 'protected-copy-' : ''}${sourceStorage}-schema-${sourceSchema}-to-full-v2-schema-${targetSchema}`;
}

function classifyFullProject(sourceSchema, history, sourceStorage) {
  const plan = classifyConversionSchema(sourceSchema, history);
  if (plan.kind === 'future' || sourceStorage === 'full-v2' && plan.kind === 'ready') return plan;
  const kind = plan.kind === 'mixed' ? 'mixed' : 'legacy';
  return { ...plan, kind, migrationId: fullProjectMigrationId({ ...plan, kind, sourceStorage, sourceSchema }) };
}

function classifyHistoricalSchema(sourceSchema, historyMinimumSchema) {
  const targetSchema = Math.max(3, sourceSchema, historyMinimumSchema);
  if (mixedSchema(sourceSchema, historyMinimumSchema)) return { kind: 'mixed', targetSchema, migrationId: 'protected-copy' };
  if (sourceSchema < 3) return { kind: 'legacy', targetSchema, migrationId: 'schema-' + sourceSchema + '-to-3' };
  return { kind: 'ready', targetSchema, migrationId: null };
}

// The full-v2 catalog carries validated metadata without scene bodies. Use
// the same admission checks as a full open without assembling a large book.
export async function assertSectionProjectReady(directory, libraryRoot, catalog, signal) {
  const { project, projectId } = catalog;
  if (catalog.profile !== 'full' || projectId !== project.id || project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION)
    throw condition('E_STORAGE_UNSUPPORTED_VERSION', 'project-conversion-required');
  await inspectSnapshotPaths(directory, { signal, ignoreWriterLock: true });
  const history = await new SnapshotStore(directory, { projectId }).inspectConversionHistory({ signal });
  if (classifyFullProject(project.schemaVersion, history.minimumSchema, 'full-v2').kind !== 'ready')
    throw condition('E_STORAGE_UNSUPPORTED_VERSION', 'snapshot-history-schema-newer');
  await verifyAttachments(directory, project, signal, false);
  await linkedSeries(libraryRoot, project, signal);
}

/** Inspect one selected project without any writes. Internal checkpoint callers may request the durable inventory. */
export function inspectConversion(options) {
  return inspectBook(options, options?.enforceFullProject === true ? classifyFullProject : classifyConversionSchema);
}

/** Check a recorded migration without using the target policy of a later release. */
export function inspectConversionCheckpointSource(options, { migrationId, sourceSchema, targetSchema, targetStorage }) {
  if (targetStorage === 'full-v2') return inspectBook(options, classifyFullProject);
  const historical = migrationId === 'protected-copy' ||
    sourceSchema < 3 && targetSchema === 3 && migrationId === 'schema-' + sourceSchema + '-to-3';
  const classifier = historical ? classifyHistoricalSchema : (source, history) => classifySchema(source, history, targetSchema);
  return inspectBook(options, classifier);
}

async function inspectBook({ directory, libraryRoot, recoveryRoot, mode, signal, maxProjectBytes, ignoreWriterLock = false, includeInventory = false, fingerprint = true, allowPartialRecovery = false, editorPreflight = false } = {}, classify) {
  let details = {};
  let area = 'project';
  try {
    checkAbort(signal);
    directory = await safeConversionPath(directory);
    const filename = path.join(directory, 'project.json');
    let deferred = false;
    const onEditorPreflight = editorPreflight && classify === classifyFullProject && !includeInventory &&
      !allowPartialRecovery && (!mode || mode === 'in-place') ? () => { deferred = true; } : undefined;
    const inspectFully = () => inspectBook({ directory, libraryRoot, recoveryRoot, mode, signal, maxProjectBytes,
      ignoreWriterLock, includeInventory, fingerprint, allowPartialRecovery }, classify);
    const file = await checkedJson(filename, { signal, project: true, maxProjectBytes, label: 'project', onEditorPreflight });
    const envelope = file.value;
    details = { ...projectDetails(envelope), projectSha256: file.digest, sourceDirectory: directory };
    const { sourceSchema, projectId, revision } = details;
    if (sourceSchema > CURRENT_PROJECT_SCHEMA_VERSION) return { ...details, kind: 'future', reason: 'project-schema-newer', code: 'E_STORAGE_UNSUPPORTED_VERSION' };
    if (projectId === null || revision === null) throw condition('E_STORAGE_CORRUPT', 'project-envelope-invalid');
    for (const name of writerPaths) {
      const marker = path.join(directory, name);
      if (ignoreWriterLock) await safeConversionPath(marker, { file: true, allowMissing: true });
      else await assertNoMarker(marker, 'E_STORAGE_BUSY', 'writer-active');
    }
    let pendingCorkboardActivation = false;
    const upgrades = path.join(directory, '.draftbound-corkboard-upgrade');
    if (await statOrMissing(upgrades)) {
      await safeConversionPath(upgrades);
      if (await statOrMissing(path.join(upgrades, 'pending.json'))) {
        if (deferred) return inspectFully();
        try {
          if (sourceSchema < 3 || !await inspectPendingCorkboardActivation(filename)) throw changedSource();
          pendingCorkboardActivation = true;
        } catch { throw condition('E_STORAGE_CONFLICT','recovery-pending'); }
      }
    }
    let project, embeddedRecords;
    try {
      if (sourceSchema < 3) {
        const split = externalizeSnapshots(envelope.project);
        project = split.projectV3;
        embeddedRecords = split.records;
      } else {
        project = validateProject(envelope.project);
      }
    } catch (error) {
      if (isProjectCapacityError(error)) throw projectCapacityError();
      throw condition('E_STORAGE_CORRUPT', 'project-invalid');
    }
    area = 'snapshots';
    const snapshotPaths = await inspectSnapshotPaths(directory, { signal, ignoreWriterLock });
    const history = await new SnapshotStore(directory, { projectId }).inspectConversionHistory({ signal, embeddedRecords });
    // A formerly unsupported older modular book must never be downgraded to a single file.
    const policy = classify === classifyConversionSchema && file.storage !== 'single' && sourceSchema < CURRENT_PROJECT_SCHEMA_VERSION
      ? classifyFullProject : classify;
    const { kind, targetSchema, migrationId } = policy(sourceSchema, history.minimumSchema, file.storage);
    if (deferred && kind !== 'ready') return inspectFully();
    if (policy === classifyFullProject) {
      details.sourceStorage = file.storage;
      details.targetStorage = 'full-v2';
    }
    if (file.storage === 'full-v2') {
      const recovery = await safeConversionPath(path.join(directory, 'project.paged-recovery'), { allowMissing: true });
      await assertNoMarker(path.join(recovery, 'pending.json'), 'E_STORAGE_CONFLICT', 'paged-recovery-pending');
    }
    if (kind === 'future') throw condition('E_STORAGE_UNSUPPORTED_VERSION', 'snapshot-history-schema-newer');
    area = 'research';
    await verifyAttachments(directory, project, signal, kind === 'legacy' || kind === 'mixed', allowPartialRecovery);
    area = 'series';
    const series = await linkedSeries(libraryRoot, project, signal);
    if (series) details.seriesId = series.id;
    area = 'project';
    if (pendingCorkboardActivation && (kind !== 'ready' || mode === 'import-copy')) {
      throw condition('E_STORAGE_CONFLICT', 'corkboard-activation-pending');
    }
    if (kind !== 'ready') {
      await assertSnapshotReadersReleased(path.join(directory,'snapshots'));
      if (hasConflictingManuscriptViews(envelope.project)) throw condition('E_STORAGE_CONFLICT','manuscript-views-conflict');
      area = 'recovery';
      await assertRecoveryResolved(recoveryRoot, projectId, filename, signal);
    }
    area = 'project';
    let inventory, contentIdentity, identity;
    const inventoryOptions = { directory, series, signal, ignoreWriterLock };
    if (includeInventory || fingerprint && kind !== 'ready') {
      inventory = await collectConversionInventory(inventoryOptions);
      const observed = new Map(inventory.map(entry => [`${entry.area}/${entry.path}`, entry]));
      if (observed.get('book/project.json')?.sha256 !== file.digest ||
          series?.files.some(item => observed.get(`series/${item.name}`)?.sha256 !== item.digest)) throw changedSource();
      for (const [relative, stat] of snapshotPaths) {
        if (!sameFile(stat, await statOrMissing(path.join(directory, ...relative.split('/'))))) throw changedSource();
      }
      const observedSnapshots = inventory.filter(entry => entry.area === 'book' && entry.path.startsWith('snapshots/') && entry.kind === 'file');
      if (observedSnapshots.length !== snapshotPaths.size) throw changedSource();
      contentIdentity = sha256(canonicalJson(inventory));
      identity = bookConversionIdentity(directory, series?.directory, contentIdentity);
    } else {
      identity = bookConversionIdentity(directory, series?.directory, file.digest);
    }
    if (!sameFile(file.stat, await statOrMissing(filename))) throw changedSource();
    if (!ignoreWriterLock) for (const name of writerPaths) await assertNoMarker(path.join(directory, name), 'E_STORAGE_BUSY', 'writer-active');
    checkAbort(signal);
    return { ...details, kind, targetSchema, migrationId, historyMinimumSchema: history.minimumSchema, identity,
      ...(deferred && { editorPreflight:true }),
      ...(includeInventory ? { inventory, contentIdentity, seriesDirectory: series?.directory ?? null } : {}) };
  } catch (error) {
    checkAbort(signal);
    const issue = isProjectCapacityError(error) ? projectCapacityError() : toStorageError(error, 'inspect-conversion');
    const code = issue.code;
    const reason = issue.detail?.reason ?? (area === 'snapshots' ? 'snapshot-history-unavailable' : `${area}-unavailable`);
    return { ...details, kind: code === 'E_STORAGE_UNSUPPORTED_VERSION' ? 'future' : 'invalid', code, reason };
  }
}
