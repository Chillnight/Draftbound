// W7-BackupRecovery: project archive v2 on project level (A6 + Opus; DATENVERTRAG §3, §7.4; SCHNITTSTELLE §9).
// exportArchive builds one complete state from a capture (the same parts as a backup, kind archive) in a temporary object store
// next to the output file and writes it with writeArchiveV2. importArchive extracts a version 2 archive into a temporary store,
// stages it and restores it as a new project (copy). Archive files are never changed or removed here.
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { archiveLimits, isArchiveAttachmentPath } from '../archive.mjs';
import { assertSafePath } from '../archive-zip-safety.mjs';
import path from 'node:path';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError } from './project-capacity.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError } from './storage-error.mjs';
import { ObjectStore } from './object-store.mjs';
import { SnapshotStore } from './snapshot-store.mjs';
import { checkCapturedSnapshotSchema } from './snapshot-schema.mjs';
import { buildManifest, splitProject } from './state-manifest.mjs';
import { isExternalizedProjectSchema, normalizeProjectTitle, validateProject } from '../project.mjs';
import { validateSeries, validateSeriesBible } from '../series.mjs';
import { archiveMissingAreas, writeArchiveV2, extractArchiveV2 } from '../archive-v2.mjs';
import { isOwnerRecord, isProcessAliveDefault } from './ownership.mjs';
import { stageRestore, runRestoreTransaction } from './restore-transaction.mjs';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const invalid = (message, detail = {}) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const conflictError = (message, detail = {}) => new StorageError('E_STORAGE_CONFLICT', message, { detail });

function checkSignal(signal) {
  if (signal?.aborted) throw new StorageError('E_STORAGE_CANCELLED', 'The archive operation was cancelled.');
}

function requireAbsolute(value, name) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw invalid(`${name} must be an absolute path.`);
}

function bytesOf(value, name) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw invalid(`${name} must be bytes.`);
}

function sameFileState(left, right) {
  return right.isFile() && left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

async function statOrNull(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw toStorageError(error, 'lstat');
  }
}

/** W7-BackupRecovery: the application identity written into the archive marker (package.json of this application). */
async function defaultApp() {
  const pkg = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  return { version: pkg.version, buildRevision: pkg.draftboundBuildRevision };
}

async function addPart(store, rel, kind, bytes, { mediaType, signal } = {}) {
  const blob = await store.putBlob(bytes, { kind, mediaType, signal });
  const part = { path: rel, kind, size: blob.size, sha256: blob.sha256, chunks: blob.chunks };
  if (mediaType !== undefined) part.mediaType = mediaType;
  return part;
}

/**
 * W7-BackupRecovery: exports one captured project as a version 2 archive (kind archive). `capture` holds projectDirectory,
 * projectRevision, projectBytes (the project.json envelope), snapshots ({ generation } or null), series ({ seriesId, version,
 * bytes } or null) and profile ({ included, bytes, profileHash }). The caller keeps its own read contracts; the snapshot lease
 * taken here is released before returning. An existing output file is never replaced (writeArchiveV2 refuses it).
 */
export async function exportArchive({ capture, outputFile, includeProfile = true, owner, app, signal, onProgress,
  isProcessAlive = isProcessAliveDefault, now = Date.now } = {}) {
  if (!isPlainObject(capture)) throw invalid('capture must be an object.');
  requireAbsolute(capture.projectDirectory, 'capture.projectDirectory');
  requireAbsolute(outputFile, 'outputFile');
  if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
  if (!Number.isSafeInteger(capture.projectRevision) || capture.projectRevision < 0) throw invalid('capture.projectRevision is invalid.');
  checkSignal(signal);
  const envelopeBytes = bytesOf(capture.projectBytes, 'capture.projectBytes');
  checkProjectCapacity(envelopeBytes.length);
  let envelope;
  try {
    envelope = JSON.parse(decodeProjectText(envelopeBytes));
  } catch (error) {
    if (isProjectCapacityError(error)) throw error;
    throw invalid('The captured project file is not valid JSON.');
  }
  if (!isPlainObject(envelope) || envelope.version !== capture.projectRevision || !isPlainObject(envelope.project)) {
    throw conflictError('The project changed since the capture.', { reason: 'revision' });
  }
  let project;
  try {
    project = validateProject(envelope.project);
  } catch {
    throw invalid('The captured project does not validate.');
  }
  if (!capture.snapshots) {
    const existing = await new SnapshotStore(capture.projectDirectory, { owner, projectId: project.id, isProcessAlive, now }).list({ limit: 1 });
    if (existing.storeId !== null) throw conflictError('The snapshot store was not included in the capture.', { reason: 'snapshot-capture' });
  }
  if (!isExternalizedProjectSchema(project.schemaVersion)) throw invalid('The project has an unsupported schema for archiving.');
  const { core, scenes } = splitProject(project);
  const appInfo = app ?? await defaultApp();
  // M6 befund F3: holders of crashed exports into the same folder are removed first (only when untouched for an hour).
  await removeOrphanedExportHolders(path.dirname(outputFile), { now }).catch(() => {});
  const holder = path.join(path.dirname(outputFile), `.draftbound-export-${randomUUID()}`);
  const store = new ObjectStore(holder, { create: true, hostId: owner.hostId, isProcessAlive, now });
  const parts = [];
  const incomplete = [];
  let snapshotLease = null;
  let snapshotGeneration = 0;
  let seriesId;
  let seriesVersion = null;
  let profileState = 'excluded';
  let profileHash = null;
  try {
    await store.init();
    parts.push(await addPart(store, 'project/core.json', 'project-core', core, { signal }));
    for (const scene of scenes) {
      parts.push(await addPart(store, `project/scenes/${scene.sceneId}.blocks.json`, 'scene-blocks', scene.bytes, { signal }));
    }

    const sources = [...new Set((project.research ?? []).map(item => item?.source)
      .filter(source => typeof source === 'string' && source.startsWith('research/')))];
    for (const rel of sources) {
      checkSignal(signal);
      if (!isArchiveAttachmentPath(rel)) throw invalid('Unsupported local attachment path.');
      const file = path.join(capture.projectDirectory, ...rel.split('/'));
      await assertSafePath(path.dirname(file), { allowMissing: true });
      const stat = await statOrNull(file);
      if (stat === null) {
        incomplete.push({ area: 'attachment', path: rel, reason: 'missing' });
        continue;
      }
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > archiveLimits.attachmentBytes) {
        incomplete.push({ area: 'attachment', path: rel, reason: 'unreadable' });
        continue;
      }
      let handle;
      try {
        handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
        const opened = await handle.stat();
        if (!sameFileState(stat, opened)) throw conflictError('The attachment changed while opening.');
        const part = await addPart(store, rel, 'attachment', stat.size === 0 ? Buffer.alloc(0) : handle.createReadStream({ end: stat.size - 1 }), { mediaType: path.extname(rel).slice(1).toLowerCase(), signal });
        if (part.size !== stat.size || !sameFileState(stat, await fs.lstat(file))) throw conflictError('The attachment changed while being read.');
        parts.push(part);
      } catch (error) {
        if (error instanceof StorageError && ['E_STORAGE_LIMIT', 'E_STORAGE_CANCELLED'].includes(error.code)) throw error;
        incomplete.push({ area: 'attachment', path: rel, reason: 'unreadable' });
      } finally {
        await handle?.close();
      }
    }

    if (capture.snapshots) {
      const snapshotStore = new SnapshotStore(capture.projectDirectory, { owner, projectId: project.id, isProcessAlive, now });
      const captured = await snapshotStore.capture({ signal, owner });
      snapshotLease = captured.lease ?? null;
      if (captured.storeId === null) throw conflictError('The captured snapshot store is no longer available.', { reason: 'snapshot-capture' });
      if (captured.storeId !== null) {
        if (capture.snapshots.storeId !== undefined && capture.snapshots.storeId !== captured.storeId) throw conflictError('The snapshot store changed since the capture.', { reason: 'snapshot-capture' });
        if (captured.generation !== capture.snapshots.generation) throw conflictError('The snapshots changed since the capture.', { reason: 'generation' });
        const objects = new ObjectStore(path.join(capture.projectDirectory, 'snapshots'), { create: false, hostId: owner.hostId, isProcessAlive, now });
        const copied = new Set();
        const take = async id => {
          if (copied.has(id)) return;
          copied.add(id);
          await store.copyFrom(objects, id, { signal });
        };
        for (const id of captured.indexBlob.chunks) await take(id);
        parts.push({ path: 'snapshots/index.json', kind: 'snapshot-index', size: captured.indexBlob.size, sha256: captured.indexBlob.sha256, chunks: [...captured.indexBlob.chunks] });
        snapshotGeneration = captured.generation;
        for await (const entry of snapshotStore.iterateEntries({ generation: captured.generation })) {
          checkSignal(signal);
          await checkCapturedSnapshotSchema(objects, entry.body, project.schemaVersion, signal);
          for (const id of entry.body.chunks) await take(id);
          parts.push({ path: `snapshots/${entry.id}.json`, kind: 'snapshot-body', size: entry.body.size, sha256: entry.body.sha256, chunks: [...entry.body.chunks] });
        }
      }
    }

    if (project.series?.id) {
      seriesId = project.series.id;
      seriesVersion = capture.series?.version ?? 0;
      if (capture.series && capture.series.seriesId === seriesId && capture.series.bytes) {
        let raw;
        try {
          raw = JSON.parse(bytesOf(capture.series.bytes, 'capture.series.bytes').toString('utf8'));
        } catch {
          throw invalid('The captured series is not valid JSON.');
        }
        const series = validateSeries(raw, seriesId);
        if (series.version !== capture.series.version) throw conflictError('The series changed since the capture.', { reason: 'series-version' });
        const bible = validateSeriesBible({ schemaVersion: 1, sourceSeriesId: series.id, title: series.title, world: series.world, relationships: series.relationships });
        seriesVersion = series.version;
        parts.push(await addPart(store, 'series/bible.json', 'series-bible',
          Buffer.from(JSON.stringify({ ...bible, seriesVersion }), 'utf8'), { signal }));
      } else {
        incomplete.push({ area: 'series', path: 'series/bible.json', reason: 'missing' });
      }
    }

    if (includeProfile && capture.profile?.included !== false) {
      profileState = 'included';
      if (capture.profile?.bytes) {
        const profileBytes = bytesOf(capture.profile.bytes, 'capture.profile.bytes');
        parts.push(await addPart(store, 'profile/profile.json', 'profile', profileBytes, { signal }));
        profileHash = sha256(profileBytes);
      } else {
        incomplete.push({ area: 'profile', path: 'profile/profile.json', reason: 'missing' });
      }
    }

    const source = {
      projectId: project.id, projectTitle: project.title, projectRevision: capture.projectRevision, schemaVersion: project.schemaVersion,
      seriesVersion, snapshotGeneration, profileHash,
    };
    if (seriesId !== undefined) source.seriesId = seriesId;
    const manifest = buildManifest({
      stateId: randomUUID(), backupId: randomUUID(), kind: 'archive', reason: 'archive', createdAt: iso(now()), app: appInfo,
      source, optionalAreas: { profile: profileState }, parts, incomplete,
    });
    const written = await writeArchiveV2(outputFile, { manifest, store, app: appInfo }, { signal, onProgress });
    return { ...written, missingAreas: archiveMissingAreas(manifest) };
  } finally {
    if (snapshotLease !== null) await snapshotLease.release().catch(() => {});
    await fs.rm(holder, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * W7-BackupRecovery: imports a version 2 archive as a NEW project (copy, SCHNITTSTELLE §9, DATENVERTRAG §7.4). `library` provides
 * projectsRoot and the library functions of createFileLibrary. The temporary object store lives in the projects folder and is
 * removed when staging is done; the archive file itself stays unchanged.
 */
export async function importArchive({ file, library, owner, title, enforceFullProject = false, expectedContentHash, expectedPreviewIdentity, isProcessAlive = isProcessAliveDefault,
  signal, onProgress, now = Date.now } = {}) {
  requireAbsolute(file, 'file');
  if (!isOwnerRecord(owner)) throw invalid('owner must be an owner record.');
  if (!isPlainObject(library) || typeof library.projectsRoot !== 'string') throw invalid('library.projectsRoot is required.');
  let copyTitle;
  if (title !== undefined) {
    try { copyTitle = normalizeProjectTitle(title); }
    catch { throw invalid('The project title must be between 1 and 500 characters.'); }
  }
  const holder = path.join(library.projectsRoot, `.draftbound-archive-${randomUUID()}`);
  const store = new ObjectStore(holder, { create: true, hostId: owner.hostId, isProcessAlive, now });
  let stage;
  let protect = null;
  try {
    const extracted = await extractArchiveV2(file, store, { signal, onProgress, expectedContentHash, expectedPreviewIdentity });
    protect = extracted.protect ?? null;
    stage = await stageRestore({
      source: { stagingStore: store, manifest: extracted.manifest }, stagingParent: library.projectsRoot, owner, isProcessAlive, signal, now,
    });
  } finally {
    if (protect !== null) await protect.release().catch(() => {});
    await fs.rm(holder, { recursive: true, force: true }).catch(() => {});
  }
  const outcome = await runRestoreTransaction({
    journalFile: stage.journalFile, mode: 'copy', copyTitle, enforceFullProject, library, owner, isProcessAlive, signal, onProgress, now,
  });
  return { ...outcome, restoreId: stage.restoreId };
}

/**
 * W7-BackupRecovery (Opus, M5 P-15 d): removes import holders `.draftbound-archive-<uuid>` that a crash during an archive
 * import left in the projects folder. Only real folders (no links) untouched for at least `maxAgeMs` are removed; the archive
 * file itself is never touched. Returns the removed names.
 */
export async function removeOrphanedImportHolders(projectsRoot, { now = Date.now, maxAgeMs = 60 * 60 * 1000 } = {}) {
  return removeOrphanedHolders(projectsRoot, 'draftbound-archive', { now, maxAgeMs });
}

/**
 * W7-BackupRecovery (Opus, M6 befund F3): the same for export holders `.draftbound-export-<uuid>` next to an archive target;
 * exportArchive calls it for its target folder before it starts.
 */
export async function removeOrphanedExportHolders(directory, { now = Date.now, maxAgeMs = 60 * 60 * 1000 } = {}) {
  return removeOrphanedHolders(directory, 'draftbound-export', { now, maxAgeMs });
}

const UUID_SUFFIX = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

// A holder counts as orphaned only when neither it nor anything inside it changed for maxAgeMs (a long export or import of
// another process keeps writing objects deep inside). Links are never followed or removed.
async function changedWithin(directory, limit) {
  const info = await fs.lstat(directory).catch(() => null);
  if (!info || info.isSymbolicLink()) return true;
  if (info.mtimeMs >= limit) return true;
  if (!info.isDirectory()) return false;
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => null);
  if (!entries) return true;
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) return true;
    if (entry.isDirectory()) { if (await changedWithin(full, limit)) return true; continue; }
    const file = await fs.lstat(full).catch(() => null);
    if (!file || file.mtimeMs >= limit) return true;
  }
  return false;
}

async function removeOrphanedHolders(directory, prefix, { now, maxAgeMs }) {
  let names;
  try { names = await fs.readdir(directory); } catch { return []; }
  const pattern = new RegExp(`^\\.${prefix}-${UUID_SUFFIX}$`);
  const removed = [];
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(directory, name);
    const info = await fs.lstat(full).catch(() => null);
    if (!info || !info.isDirectory() || info.isSymbolicLink()) continue;
    if (await changedWithin(full, now() - maxAgeMs)) continue;
    if (await fs.rm(full, { recursive: true, force: true }).then(() => true, () => false)) removed.push(name);
  }
  return removed;
}
