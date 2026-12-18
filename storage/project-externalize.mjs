// W7-BackupRecovery: file-level transaction schema 2 -> 3 on the first open for editing (DATENVERTRAG §1.5, R-41; M2 P-1).
// Runs inside the storage worker under the project writer lock held by the caller; every step is idempotent, so a crash
// between import and the final write leaves project.json at schema 2 and the next attempt completes it.
import fs from 'node:fs/promises';
import { checkedProjectText, readProjectSource } from './project-file.mjs';
import path from 'node:path';
import { verifyProjectStorage } from './project-modules.mjs';
import { isExternalizedProjectSchema, validateProject } from '../project.mjs';
import { preserveMigrationFile } from '../migrations.mjs';
import { externalizeSnapshots } from './snapshot-migration.mjs';
import { SnapshotStore, canonicalJson } from './snapshot-store.mjs';
import { StorageError, toStorageError, writeFileAtomic } from './storage-error.mjs';
import { isProcessAliveDefault } from './ownership.mjs';

export const MIGRATED_FROM_EMBEDDED = 'embedded-v2';


const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });
const conflict = (message, detail) => new StorageError('E_STORAGE_CONFLICT', message, { detail });
const corrupt = (message, detail) => new StorageError('E_STORAGE_CORRUPT', message, { detail });

/** W7-BackupRecovery: snapshot content without store bookkeeping (origin, migratedFrom), canonical for comparison. */
function snapshotContent(record) {
  const { origin, migratedFrom, ...content } = record;
  return canonicalJson(content);
}

async function existingSnapshot(store, id) {
  try {
    return await store.get(id);
  } catch (error) {
    if (error?.code === 'E_STORAGE_NOT_FOUND') return null;
    throw error;
  }
}

/**
 * W7-BackupRecovery: brings <projectDirectory>/project.json to schema 3.
 * 1. read, migrate and validate; 2. check every embedded snapshot against the store (same id, other content -> abort
 * before any change) and import idempotently; 3. read every migrated snapshot back and compare it semantically;
 * 4. keep the original bytes as project.pre-migration-v<n>.json (exclusive, content-checked, synced) before
 * 5. writing project.json as schema 3 atomically with the same `version`.
 * Returns { status: 'current' | 'externalized', envelope, imported, skipped, preservedPath, sourceVersion }.
 * `hooks.afterImport` / `hooks.afterPreserve` exist for crash tests only.
 */
export async function externalizeProjectFile(projectDirectory, { owner, isProcessAlive = isProcessAliveDefault, now = Date.now, hooks = {}, maxProjectBytes } = {}) {
  if (typeof projectDirectory !== 'string' || !path.isAbsolute(projectDirectory)) throw invalid('An absolute project directory is required.');
  const filename = path.join(projectDirectory, 'project.json');
  let source;
  try {
    const info = await fs.lstat(filename);
    if (!info.isFile()) throw invalid('project.json is not a regular file.');
    source = await readProjectSource(filename, info, { maxProjectBytes });
  } catch (error) {
    throw error instanceof StorageError ? error : toStorageError(error, 'read');
  }
  let envelope;
  try {
    const physical = source.text;
    const logical = await verifyProjectStorage(projectDirectory, physical, { maxProjectBytes });
    envelope = JSON.parse(logical);
    if (logical !== physical && !isExternalizedProjectSchema(envelope.project?.schemaVersion)) throw corrupt('Invalid modular project schema.');
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw corrupt('project.json is not valid JSON.');
  }
  if (!envelope || typeof envelope !== 'object' || !Number.isSafeInteger(envelope.version) || envelope.version < 0) {
    throw corrupt('project.json has no valid version.');
  }
  const sourceVersion = envelope.project?.schemaVersion;
  if (isExternalizedProjectSchema(sourceVersion)) {
    return { status: 'current', envelope: { ...envelope, project: validateProject(envelope.project) }, imported: 0, skipped: 0, preservedPath: null, sourceVersion };
  }
  if (sourceVersion !== 1 && sourceVersion !== 2) throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Unknown project schema version.', { detail: { schemaVersion: sourceVersion ?? null } });

  let split;
  try {
    split = externalizeSnapshots(envelope.project);
  } catch (error) {
    throw invalid(`The project does not validate: ${error?.message ?? 'unknown field'}`);
  }
  const { projectV3, records } = split;
  const next = { ...envelope, project: projectV3 };
  const serialized = checkedProjectText(JSON.stringify(next), maxProjectBytes);
  let imported = 0;
  let skipped = 0;
  if (records.length > 0) {
    const store = new SnapshotStore(projectDirectory, { owner, isProcessAlive, now, projectId: projectV3.id });
    const conflicts = [];
    for (const record of records) {
      const existing = await existingSnapshot(store, record.id);
      if (existing && (existing.origin !== 'user' || snapshotContent(existing) !== snapshotContent(record))) conflicts.push(record.id);
    }
    if (conflicts.length > 0) {
      throw conflict('The snapshot store holds other content under the id of an embedded snapshot; nothing was changed.', { reason: 'migration-content', ids: conflicts.slice(0, 20), count: conflicts.length });
    }
    const result = await store.importRecords(records, { origin: 'user', migratedFrom: MIGRATED_FROM_EMBEDDED });
    if (result.conflicts.length > 0) {
      throw conflict('The snapshot store changed during the migration; project.json stays at its schema.', { reason: 'migration-content', ids: result.conflicts.slice(0, 20), count: result.conflicts.length });
    }
    imported = result.imported;
    skipped = result.skipped;
    for (const record of records) {
      const stored = await existingSnapshot(store, record.id);
      if (stored === null || snapshotContent(stored) !== snapshotContent(record)) {
        throw corrupt('A migrated snapshot reads back different from the original; project.json stays at its schema.', { id: record.id });
      }
    }
  }
  await hooks.afterImport?.();
  let preserved;
  try {
    preserved = await preserveMigrationFile(filename, source.bytes, { sourceVersion, expectedSha256: source.identity });
  } catch (error) {
    throw new StorageError('E_STORAGE_UNAVAILABLE', 'The original project.json could not be preserved; project.json stays at its schema.', { cause: error });
  }
  await hooks.afterPreserve?.();
  await writeFileAtomic(filename, Buffer.from(serialized, 'utf8'));
  return { status: 'externalized', envelope: next, imported, skipped, preservedPath: preserved.path, sourceVersion };
}
