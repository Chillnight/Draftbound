import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertNoSymlinkComponents } from '../series.mjs';
import { projectFileSha256 } from '../migrations.mjs';
import { StorageError } from './storage-error.mjs';
import { writeDurable } from './project-save.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const conflict = () => new StorageError('E_STORAGE_CONFLICT', 'Die Migrationssicherung stimmt nicht mit dem Projektstand überein.');

async function fileDigest(filename) {
  await assertNoSymlinkComponents(filename, { allowMissing: false });
  if (!(await fs.lstat(filename)).isFile()) throw conflict();
  return projectFileSha256(filename);
}

async function verifyCheckpoint(folder, identity) {
  const receiptFile = path.join(folder, 'receipt.json');
  await assertNoSymlinkComponents(receiptFile, { allowMissing: false });
  const stat = await fs.lstat(receiptFile);
  if (!stat.isFile() || stat.size > 4096) throw conflict();
  const receipt = JSON.parse(await fs.readFile(receiptFile, 'utf8'));
  if (!receipt || !Object.keys(identity).every(key => receipt[key] === identity[key]) ||
      !/^[0-9a-f]{64}$/.test(receipt.archiveSha256) ||
      await fileDigest(path.join(folder, 'project.json')) !== identity.projectSha256 ||
      await fileDigest(path.join(folder, 'Before-Migration.draftbound')) !== receipt.archiveSha256) throw conflict();
}

// Called while the project writer lock and save queue protect the opening revision.
// All published files belong to one revision and stay independent of rotating backups.
export async function preserveSchemaCheckpoint(capture, sourceSchema, writeArchive) {
  const { projectDirectory, projectBytes, projectRevision, snapshots, series } = capture;
  const root = path.join(projectDirectory, '.draftbound-schema-upgrades');
  const identity = {
    projectId: capture.projectId, schemaVersion: sourceSchema, revision: projectRevision,
    projectSha256: digest(projectBytes), snapshotStoreId: snapshots?.storeId ?? null,
    snapshotGeneration: snapshots?.generation ?? null, seriesSha256: series?.bytes ? digest(series.bytes) : null,
  };
  if (series && !series.bytes) throw new StorageError('E_STORAGE_INCOMPLETE', 'Die Serienwelt fehlt in der Migrationssicherung.');
  await assertNoSymlinkComponents(root);
  await fs.mkdir(root, { recursive: true });
  await assertNoSymlinkComponents(root, { allowMissing: false });
  const folder = path.join(root, 'v' + sourceSchema + '-r' + projectRevision + '-' + digest(JSON.stringify(identity)).slice(0, 20));
  const existing = await fs.lstat(folder).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw conflict();
    await verifyCheckpoint(folder, identity);
  } else {
    const staging = await fs.mkdtemp(path.join(root, '.preparing-'));
    try {
      await writeDurable(path.join(staging, 'project.json'), projectBytes);
      const archive = path.join(staging, 'Before-Migration.draftbound');
      const result = await writeArchive(archive);
      if (!result?.missingAreas || Object.values(result.missingAreas).some(Boolean))
        throw new StorageError('E_STORAGE_INCOMPLETE', 'Das vollständige Rückfallarchiv konnte nicht erstellt werden.');
      await writeDurable(path.join(staging, 'receipt.json'), JSON.stringify({ ...identity, archiveSha256: await fileDigest(archive) }));
      await verifyCheckpoint(staging, identity);
      await fs.rename(staging, folder);
    } finally {
      // Only remove files from the unique directory allocated for this attempt.
      for (const name of ['project.json', 'Before-Migration.draftbound', 'receipt.json'])
        await fs.unlink(path.join(staging, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await fs.rmdir(staging).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  if (await fileDigest(path.join(projectDirectory, 'project.json')) !== (capture.physicalSha256 ?? identity.projectSha256)) throw conflict();
  return folder;
}
