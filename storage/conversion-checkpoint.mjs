import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson } from './snapshot-store.mjs';
import { projectCapacityError } from './project-capacity.mjs';
import { bookConversionIdentity, fullProjectMigrationId, inspectConversion, inspectConversionCheckpointSource } from './conversion-inspect.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { checkFreeSpace } from './free-space.mjs';
import { StorageError, renameWithRetry, toStorageError, writeFileAtomic } from './storage-error.mjs';
import {
  CONVERSION_CHECKPOINT_FOLDER, SHA256, changedSource, checkAbort, isWithin, overlaps, pathKey, readConversionFile, safeConversionPath, sha256,
  statOrMissing, syncConversionDirectory, unsafePath, validSegment, walkConversionTree,
} from './conversion-files.mjs';

const name = 'pre-conversion';
const format = 'draftbound-raw-conversion-checkpoint';
const formatVersion = 1;
const manifestName = 'manifest.json';
const payloadName = 'payload';
const maxManifestBytes = 32 * 1024 * 1024;
const idPattern = /^[\w-]{1,100}$/;
const seriesFolder = '.draftbound-series';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const validId = value => typeof value === 'string' && idPattern.test(value);
const validHash = value => typeof value === 'string' && SHA256.test(value);
const posInt = value => Number.isSafeInteger(value) && value >= 1;
const corrupt = () => new StorageError('E_STORAGE_CORRUPT', 'The pre-conversion checkpoint does not match its manifest.');
const emptyDestinationError = () => new StorageError('E_STORAGE_CONFLICT', 'The restore location must be empty.', { detail: { reason: 'restore-destination-not-empty' } });
const invalidInput = () => new StorageError('E_STORAGE_INVALID_INPUT', 'Invalid pre-conversion checkpoint request.');

export const conversionCheckpointId = (identity, migrationId) => sha256(canonicalJson([identity, migrationId]));

function summary(manifest, checkpointPath) {
  const { id, createdAt, projectId, title, sourceSchema, targetSchema, migrationId, identity, sourceKind } = manifest;
  const projectBytes = sourceKind === 'book' ? manifest.inventory.find(entry => entry.area === 'book' && entry.path.toLowerCase() === 'project.json')?.size : undefined;
  return { id, name, createdAt, projectId, title, sourceSchema, targetSchema, migrationId, identity, sourceKind, checkpointPath,
    ...storageTransition(manifest), ...(projectBytes === undefined ? {} : {projectBytes}),
    ...(manifest.targetStorage === 'full-v2' ? { originalBookPath: path.join(checkpointPath, payloadName, manifest.sourceName) } : {}) };
}

function storageTransition({ sourceStorage, targetStorage }) {
  return targetStorage === 'full-v2' ? { sourceStorage, targetStorage } : {};
}

function validTransition(manifest) {
  if (manifest.targetStorage === undefined && manifest.sourceStorage === undefined) {
    return manifest.sourceSchema < manifest.targetSchema;
  }
  if (manifest.sourceKind !== 'book' || manifest.targetStorage !== 'full-v2' ||
      !['single', 'modular-v1', 'full-v2'].includes(manifest.sourceStorage) ||
      manifest.sourceSchema > manifest.targetSchema || manifest.targetSchema !== CURRENT_PROJECT_SCHEMA_VERSION ||
      manifest.sourceSchema === manifest.targetSchema && manifest.sourceStorage === manifest.targetStorage) return false;
  return ['legacy', 'mixed'].some(kind => manifest.migrationId === fullProjectMigrationId({ ...manifest, kind }));
}

function checkSpace(result) {
  if (!result.ok) throw new StorageError('E_STORAGE_NO_SPACE', 'There is insufficient space for pre-conversion recovery.');
}

function keyFor(entry) { return `${entry.area}/${entry.path}`; }
function entryPath(base, relative) { return path.join(base, ...relative.split('/')); }

function payloadEntries(manifest) {
  const entries = [];
  if (manifest.sourceKind === 'book') entries.push({ kind: 'directory', path: manifest.sourceName });
  if (manifest.seriesId) entries.push({ kind: 'directory', path: seriesFolder }, { kind: 'directory', path: `${seriesFolder}/${manifest.seriesId}` });
  for (const { area, path: file, ...entry } of manifest.inventory) {
    const root = area === 'book' ? manifest.sourceName : area === 'series' ? `${seriesFolder}/${manifest.seriesId}` : '';
    entries.push({ ...entry, path: root ? `${root}/${file}` : file });
  }
  return entries;
}

function validateManifest(manifest, id) {
  if (manifest?.format !== format || manifest.formatVersion !== formatVersion || manifest.name !== name || manifest.id !== id ||
      !validId(manifest.projectId) || typeof manifest.title !== 'string' || manifest.title.length > 500 ||
      !posInt(manifest.sourceSchema) || !posInt(manifest.targetSchema) || !validTransition(manifest) ||
      manifest.targetSchema > CURRENT_PROJECT_SCHEMA_VERSION || !validId(manifest.migrationId) ||
      !validHash(manifest.identity) || conversionCheckpointId(manifest.identity, manifest.migrationId) !== id ||
      !validHash(manifest.contentIdentity) || !validHash(manifest.projectSha256) ||
      !['book', 'archive'].includes(manifest.sourceKind) || !validSegment(manifest.sourceName) ||
      manifest.sourceName.toLowerCase() === seriesFolder || !path.isAbsolute(manifest.sourcePath ?? '') || path.basename(manifest.sourcePath) !== manifest.sourceName ||
      !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.inventory) ||
      manifest.seriesId !== null && (!validId(manifest.seriesId) || !validSegment(manifest.seriesId) || manifest.sourceKind !== 'book')) throw corrupt();
  if (manifest.seriesId === null ? manifest.sourceSeriesPath !== null :
    !path.isAbsolute(manifest.sourceSeriesPath ?? '') || path.basename(manifest.sourceSeriesPath) !== manifest.seriesId) throw corrupt();
  const expectedIdentity = manifest.sourceKind === 'book' ? bookConversionIdentity(manifest.sourcePath, manifest.sourceSeriesPath, manifest.contentIdentity) :
    sha256(canonicalJson([pathKey(manifest.sourcePath), manifest.contentIdentity]));
  if (expectedIdentity !== manifest.identity) throw corrupt();
  const entries = new Map();
  let total = 0;
  for (const entry of manifest.inventory) {
    const allowedArea = manifest.sourceKind === 'book' ? entry?.area === 'book' || entry?.area === 'series' && manifest.seriesId : entry?.area === 'archive';
    if (!allowedArea || typeof entry.path !== 'string' || !entry.path.split('/').every(validSegment) ||
        !['file', 'directory'].includes(entry.kind)) throw corrupt();
    const key = keyFor(entry).toLowerCase();
    if (entries.has(key)) throw corrupt();
    entries.set(key, entry);
    if (entry.kind === 'directory') {
      if (Object.keys(entry).length !== 3) throw corrupt();
    } else {
      if (Object.keys(entry).length !== 5 || !Number.isSafeInteger(entry.size) || entry.size < 0 || !validHash(entry.sha256)) throw corrupt();
      total += entry.size;
    }
  }
  const rawProject = manifest.sourceKind === 'book' ? entries.get('book/project.json') : entries.get(`archive/${manifest.sourceName.toLowerCase()}`);
  if (!rawProject || rawProject.kind !== 'file' || rawProject.sha256 !== manifest.projectSha256 ||
      manifest.sourceKind === 'archive' && entries.size !== 1 ||
      manifest.seriesId && entries.get('series/series.json')?.kind !== 'file' ||
      !Number.isSafeInteger(total) || total !== manifest.totalBytes ||
      sha256(canonicalJson(manifest.inventory)) !== manifest.contentIdentity) throw corrupt();
  return manifest;
}

async function readManifest(checkpointPath, id) {
  const filename = path.join(checkpointPath, manifestName);
  await safeConversionPath(filename, { file: true });
  if ((await fs.lstat(filename)).size > maxManifestBytes) throw corrupt();
  try { return validateManifest(JSON.parse(utf8.decode(await fs.readFile(filename))), id); }
  catch (error) { throw error instanceof StorageError ? error : corrupt(); }
}

async function checkpointRoot(backupRoot, { create = false, forbidden = [] } = {}) {
  const base = await safeConversionPath(backupRoot, { allowMissing: true });
  const root = path.join(base, CONVERSION_CHECKPOINT_FOLDER);
  if (forbidden.some(value => isWithin(value, root))) throw unsafePath();
  await safeConversionPath(root, { allowMissing: true });
  if (create) {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    await safeConversionPath(root);
  }
  return root;
}

async function verifyPayload(payload, manifest, { signal, onProgress } = {}) {
  await safeConversionPath(payload);
  const expected = new Map(payloadEntries(manifest).map(entry => [entry.path, entry]));
  let bytesDone = 0;
  for await (const actual of walkConversionTree(payload, { signal })) {
    const part = expected.get(actual.path);
    if (!part || actual.kind !== part.kind) throw corrupt();
    if (actual.kind === 'file') {
      const result = await readConversionFile(actual.filename, { signal });
      if (result.size !== part.size || result.sha256 !== part.sha256) throw corrupt();
      bytesDone += part.size;
      onProgress?.({ phase: 'verify', bytesDone, bytesTotal: manifest.totalBytes });
    }
    expected.delete(actual.path);
  }
  if (expected.size !== 0) throw corrupt();
}

async function verifyBook(payload, manifest, signal) {
  if (manifest.sourceKind !== 'book') return;
  const plan = await inspectConversionCheckpointSource({
    directory: path.join(payload, manifest.sourceName), libraryRoot: payload, signal, fingerprint: false,
  }, manifest);
  if (plan.reason === 'memory-pressure') throw projectCapacityError();
  if ((plan.kind !== 'legacy' && plan.kind !== 'mixed') || plan.sourceSchema !== manifest.sourceSchema ||
      plan.targetSchema !== manifest.targetSchema || plan.migrationId !== manifest.migrationId || plan.projectId !== manifest.projectId ||
      plan.sourceStorage !== manifest.sourceStorage || plan.targetStorage !== manifest.targetStorage ||
      plan.title !== manifest.title || plan.projectSha256 !== manifest.projectSha256 || (plan.seriesId ?? null) !== manifest.seriesId) throw corrupt();
}

async function writePayload(payload, manifest, resolveSource, { phase = 'backup', signal, onProgress } = {}) {
  const dirs = [payload];
  await fs.mkdir(payload, { mode: 0o700 });
  let bytesDone = 0;
  for (const part of payloadEntries(manifest)) {
    checkAbort(signal);
    const output = entryPath(payload, part.path);
    if (part.kind === 'directory') {
      await fs.mkdir(output, { mode: 0o700 });
      dirs.push(output);
      continue;
    }
    const source = await safeConversionPath(resolveSource(part.path), { file: true });
    const result = await readConversionFile(source, { copyTo: output, signal });
    if (result.size !== part.size || result.sha256 !== part.sha256) {
      if (phase === 'backup') throw changedSource();
      throw corrupt();
    }
    bytesDone += part.size;
    onProgress?.({ phase, bytesDone, bytesTotal: manifest.totalBytes });
  }
  for (const directory of dirs.reverse()) await syncConversionDirectory(directory);
}

async function publishCheckpoint({ root, manifest, resolveSource, revalidate, signal, onProgress, hooks }) {
  const checkpointPath = path.join(root, manifest.id);
  const verifyExisting = async () => {
    await safeConversionPath(checkpointPath);
    const previous = await readManifest(checkpointPath, manifest.id);
    if (previous.identity !== manifest.identity || previous.contentIdentity !== manifest.contentIdentity ||
        pathKey(previous.sourcePath) !== pathKey(manifest.sourcePath)) throw corrupt();
    const payload = path.join(checkpointPath, payloadName);
    await verifyPayload(payload, previous, { signal, onProgress });
    await verifyBook(payload, previous, signal);
    await revalidate();
    return summary(previous, checkpointPath);
  };
  if (await statOrMissing(checkpointPath)) return verifyExisting();
  const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
  if (manifestBytes.length > maxManifestBytes) throw new StorageError('E_STORAGE_LIMIT', 'The conversion checkpoint manifest is too large.');
  checkSpace(await checkFreeSpace(root, manifest.totalBytes + manifestBytes.length));
  checkAbort(signal);
  const staging = path.join(root, `.preparing-${randomUUID()}`);
  await fs.mkdir(staging, { mode: 0o700 });
  try {
    const payload = path.join(staging, payloadName);
    await writePayload(payload, manifest, resolveSource, { signal, onProgress });
    await hooks?.afterCopy?.(staging);
    await writeFileAtomic(path.join(staging, manifestName), manifestBytes);
    await verifyPayload(payload, manifest, { signal, onProgress });
    await verifyBook(payload, manifest, signal);
    await syncConversionDirectory(staging);
    await hooks?.beforePublish?.();
    await revalidate();
    checkAbort(signal);
    try { await renameWithRetry(staging, checkpointPath); }
    catch (error) {
      if (!await statOrMissing(checkpointPath)) throw error;
      return verifyExisting();
    }
    await syncConversionDirectory(root);
    return summary(manifest, checkpointPath);
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

function buildManifest(fields) {
  const id = conversionCheckpointId(fields.identity, fields.migrationId);
  const totalBytes = fields.inventory.reduce((total, entry) => total + (entry.size ?? 0), 0);
  return validateManifest({ format, formatVersion, id, name, createdAt: new Date().toISOString(), totalBytes, ...fields }, id);
}

/** Record an unchanged book and its series before any project write. */
export async function createConversionCheckpoint({ directory, logicalBookDirectory, libraryRoot, recoveryRoot, backupRoot, plan, signal, onProgress, ignoreWriterLock = false, hooks, enforceFullProject = false, maxProjectBytes } = {}) {
  try {
    const inspect = () => inspectConversion({
      directory, libraryRoot, recoveryRoot, signal, ignoreWriterLock, enforceFullProject, includeInventory: true, maxProjectBytes,
    });
    const source = await inspect();
    if (source.kind === 'invalid' || source.kind === 'future') {
      throw new StorageError(source.code, 'The pre-conversion source is unavailable.', { detail: { reason: source.reason } });
    }
    if (!plan || !['legacy', 'mixed'].includes(source.kind) || source.identity !== plan.identity || source.kind !== plan.kind ||
        source.sourceSchema !== plan.sourceSchema || source.targetSchema !== plan.targetSchema || source.migrationId !== plan.migrationId || source.projectId !== plan.projectId ||
        source.sourceStorage !== plan.sourceStorage || source.targetStorage !== plan.targetStorage) throw changedSource();
    const sourcePath = logicalBookDirectory ? await safeConversionPath(logicalBookDirectory) : source.sourceDirectory;
    const identity = bookConversionIdentity(sourcePath,source.seriesDirectory,source.contentIdentity);
    const root = await checkpointRoot(backupRoot, { create: true, forbidden: [source.sourceDirectory, sourcePath, source.seriesDirectory].filter(Boolean) });
    const manifest = buildManifest({ sourceKind: 'book', sourceName: path.basename(sourcePath), sourcePath,
      sourceSeriesPath: source.seriesDirectory,
      seriesId: source.seriesId ?? null, title: source.title, projectId: source.projectId,
      sourceSchema: source.sourceSchema, targetSchema: source.targetSchema, migrationId: source.migrationId, ...storageTransition(source),
      projectSha256: source.projectSha256, identity, contentIdentity: source.contentIdentity, inventory: source.inventory });
    return await publishCheckpoint({ root, manifest, signal, onProgress, hooks,
      resolveSource(relative) {
        const [area, ...parts] = relative.split('/');
        return area === seriesFolder ? path.join(source.seriesDirectory, ...parts.slice(1)) : path.join(source.sourceDirectory, ...parts);
      },
      async revalidate() {
        const current = await inspect();
        if (current.identity !== source.identity || current.kind !== source.kind || current.targetSchema !== manifest.targetSchema) throw changedSource();
      },
    });
  } catch (error) { throw toStorageError(error, 'pre-conversion-checkpoint'); }
}

/** Preserve the original container of an inspected archive import (including whatever history the container supplies). */
export async function createArchiveConversionCheckpoint({ archivePath, logicalOriginDirectory, backupRoot, projectId, title, sourceSchema, targetSchema,
  expectedSha256, migrationId = `archive-schema-${sourceSchema}-to-${targetSchema}`, signal, onProgress, hooks } = {}) {
  if (!validHash(expectedSha256)) throw invalidInput();
  try {
    const physicalFile = await safeConversionPath(archivePath, { file: true });
    const sourcePath = logicalOriginDirectory ? path.join(await safeConversionPath(logicalOriginDirectory),path.basename(physicalFile)) : physicalFile;
    if (!validId(projectId) || typeof title !== 'string' || title.length > 500 || !posInt(sourceSchema) ||
        !posInt(targetSchema) || targetSchema <= sourceSchema || targetSchema > CURRENT_PROJECT_SCHEMA_VERSION || !validId(migrationId)) throw invalidInput();
    const bytes = await readConversionFile(physicalFile, { signal });
    if (bytes.sha256 !== expectedSha256) throw changedSource();
    const sourceName = path.basename(sourcePath);
    const inventory = [{ area: 'archive', path: sourceName, kind: 'file', ...bytes }];
    const contentIdentity = sha256(canonicalJson(inventory));
    const identity = sha256(canonicalJson([pathKey(sourcePath), contentIdentity]));
    const manifest = buildManifest({ sourceKind: 'archive', sourceName, sourcePath, sourceSeriesPath: null, seriesId: null, title, projectId,
      sourceSchema, targetSchema, projectSha256: bytes.sha256, identity, contentIdentity, inventory, migrationId });
    const root = await checkpointRoot(backupRoot, { create: true, forbidden: [sourcePath] });
    return await publishCheckpoint({ root, manifest, signal, onProgress, hooks, resolveSource: () => physicalFile,
      async revalidate() {
        await safeConversionPath(physicalFile, { file: true });
        if ((await readConversionFile(physicalFile, { signal })).sha256 !== expectedSha256) throw changedSource();
      },
    });
  } catch (error) { throw toStorageError(error, 'pre-conversion-archive-checkpoint'); }
}

/** Conversion checkpoints are independent of scene snapshots and automatic-backup retention. */
export async function listConversionCheckpoints({ backupRoot, projectId } = {}) {
  try {
    const root = await checkpointRoot(backupRoot);
    if (!await statOrMissing(root)) return [];
    const checkpoints = [];
    for (const id of await fs.readdir(root)) {
      if (!validHash(id)) continue;
      const checkpointPath = path.join(root, id);
      let manifest;
      try { manifest = await readManifest(checkpointPath, id); }
      catch { continue; }
      if (!projectId || projectId === manifest.projectId) checkpoints.push(summary(manifest, checkpointPath));
    }
    return checkpoints.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) { throw toStorageError(error, 'list-pre-conversion-checkpoints'); }
}

/** Prove that a published checkpoint can be used without creating a working or restored copy. */
export async function verifyConversionCheckpoint({ backupRoot, id, signal, onProgress } = {}) {
  try {
    if (!validHash(id)) throw invalidInput();
    const root = await checkpointRoot(backupRoot);
    const checkpointPath = await safeConversionPath(path.join(root, id));
    const manifest = await readManifest(checkpointPath, id);
    const payload = path.join(checkpointPath, payloadName);
    await verifyPayload(payload, manifest, { signal, onProgress });
    await verifyBook(payload, manifest, signal);
    return summary(manifest, checkpointPath);
  } catch (error) { throw toStorageError(error, 'verify-pre-conversion-checkpoint'); }
}

async function emptyDestination(destination) {
  await safeConversionPath(destination, { allowMissing: true });
  const exists = Boolean(await statOrMissing(destination));
  if (exists && (await fs.readdir(destination)).length) throw emptyDestinationError();
  return exists;
}

async function restore({ backupRoot, id, destination, libraryRoot, signal, onProgress }, { workingCopy }) {
  try {
    if (!validHash(id)) throw invalidInput();
    const root = await checkpointRoot(backupRoot);
    const checkpointPath = await safeConversionPath(path.join(root, id));
    const manifest = await readManifest(checkpointPath, id);
    destination = await safeConversionPath(destination, { allowMissing: true });
    const backupBase = await safeConversionPath(backupRoot, { allowMissing: true });
    const library = libraryRoot ? await safeConversionPath(libraryRoot, { allowMissing: true }) : null;
    if (overlaps(backupBase, destination) || overlaps(manifest.sourcePath, destination) ||
        manifest.sourceSeriesPath && overlaps(manifest.sourceSeriesPath,destination) ||
        !workingCopy && library && overlaps(library, destination)) throw unsafePath();
    if (workingCopy && await statOrMissing(destination)) throw emptyDestinationError();
    await emptyDestination(destination);
    const parent = await safeConversionPath(path.dirname(destination));
    checkSpace(await checkFreeSpace(parent, manifest.totalBytes));
    checkAbort(signal);
    const staging = path.join(parent, `.restore-${randomUUID()}`);
    await fs.mkdir(staging, { mode: 0o700 });
    try {
      const source = path.join(checkpointPath, payloadName);
      const payload = path.join(staging, payloadName);
      await verifyPayload(source, manifest, { signal });
      await writePayload(payload, manifest, relative => entryPath(source, relative), { phase: 'restore', signal, onProgress });
      await verifyPayload(payload, manifest, { signal, onProgress });
      await verifyBook(payload, manifest, signal);
      checkAbort(signal);
      const replaceEmpty = await emptyDestination(destination);
      if (replaceEmpty) {
        if (workingCopy) throw emptyDestinationError();
        await fs.rmdir(destination);
      }
      try { await renameWithRetry(payload, destination); }
      catch (error) {
        if (replaceEmpty) await fs.mkdir(destination).catch(() => {});
        throw error;
      }
      await syncConversionDirectory(parent);
      return { id, destination, libraryRoot: destination, ...(workingCopy ? {checkpoint: summary(manifest, checkpointPath)} : {}),
        projectDirectory: manifest.sourceKind === 'book' ? path.join(destination, manifest.sourceName) : null,
        archivePath: manifest.sourceKind === 'archive' ? path.join(destination, manifest.sourceName) : null };
    } finally {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  } catch (error) { throw toStorageError(error, 'restore-pre-conversion-checkpoint'); }
}

/** Restore original files into an isolated location without opening or attaching them. */
export function restoreConversionCheckpoint(options) { return restore(options, { workingCopy: false }); }

/** Materialize an unchanged checkpoint inside the transaction's private, previously unused work area. */
export function materializeConversionCheckpoint(options) { return restore(options, { workingCopy: true }); }
