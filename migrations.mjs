import fs from 'node:fs/promises';
import { constants as fsConstants, createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CURRENT_PROJECT_SCHEMA_VERSION } from './public/project-format.mjs';

export { CURRENT_PROJECT_SCHEMA_VERSION };
// W7-BackupRecovery: pure migrations end at schema 2; 2 -> 3 externalizes snapshots and needs file access (DATENVERTRAG §1.4).
export const PURE_MIGRATION_TARGET = 2;

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} muss ein Objekt sein.`);
  return value;
}

function defaultIfMissing(target, key, value) {
  if (!Object.hasOwn(target, key)) target[key] = value;
}

function migrateV1ToV2(source) {
  const project = structuredClone(source);
  project.schemaVersion = 2;
  defaultIfMissing(project, 'comments', []);
  defaultIfMissing(project, 'collections', []);
  defaultIfMissing(project, 'statistics', { days: {} });
  defaultIfMissing(project, 'workspace', { outliner: { columns: ['order','chapter','title','synopsis','pov','place','status','storyline','tags','wordCount','wordGoal','include','modifiedAt'], widths: {} } });

  if (Array.isArray(project.world)) {
    for (const entry of project.world) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) defaultIfMissing(entry, 'scope', 'book');
    }
  }
  if (Array.isArray(project.relationships)) {
    for (const relationship of project.relationships) {
      if (relationship && typeof relationship === 'object' && !Array.isArray(relationship)) {
        defaultIfMissing(relationship, 'directed', false);
        defaultIfMissing(relationship, 'scope', 'book');
      }
    }
  }
  if (Array.isArray(project.timeline)) {
    for (const event of project.timeline) {
      if (event && typeof event === 'object' && !Array.isArray(event)) {
        defaultIfMissing(event, 'label', typeof event.date === 'string' ? event.date : '');
        defaultIfMissing(event, 'timeModel', 'fictional');
        defaultIfMissing(event, 'start', '');
        defaultIfMissing(event, 'end', '');
        defaultIfMissing(event, 'sortKey', null);
      }
    }
  }
  return project;
}

const migrations = new Map([[1, migrateV1ToV2]]);

/** Apply explicit, deterministic project-schema migrations without mutating the input. */
export function migrateProject(rawProject) {
  object(rawProject, 'Projekt');
  if (!Number.isSafeInteger(rawProject.schemaVersion) || rawProject.schemaVersion < 1) {
    throw new Error('Das Projekt hat keine unterstützte Schema-Version.');
  }
  if (rawProject.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new Error(`Projekt-Schema ${rawProject.schemaVersion} ist neuer als diese Draftbound-Version.`);
  }
  let project = structuredClone(rawProject);
  while (project.schemaVersion < PURE_MIGRATION_TARGET) {
    const migration = migrations.get(project.schemaVersion);
    if (!migration) throw new Error(`Für Projekt-Schema ${project.schemaVersion} gibt es keine Migration.`);
    project = migration(project);
  }
  return project;
}

async function assertRegularProjectPath(filename) {
  if (typeof filename !== 'string' || !filename || filename.includes('\0') || path.basename(filename) !== 'project.json') {
    throw new Error('Die Migrationssicherung benötigt den Pfad zu project.json.');
  }
  const absolute = path.resolve(filename);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error('Ein symbolischer Link im Projektpfad wurde abgewiesen.');
    if (current !== absolute && !stat.isDirectory()) throw new Error('Ein übergeordneter Projektpfad ist kein Ordner.');
  }
  const stat = await fs.lstat(absolute);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('project.json muss eine normale Datei sein.');
  return absolute;
}

function sourceBytes(rawEnvelope) {
  if (Buffer.isBuffer(rawEnvelope)) return Buffer.from(rawEnvelope);
  if (typeof rawEnvelope === 'string') return Buffer.from(rawEnvelope, 'utf8');
  object(rawEnvelope, 'Ursprünglicher Speicherstand');
  return Buffer.from(JSON.stringify(rawEnvelope, null, 2), 'utf8');
}

/** Hash the original bytes without loading a potentially large, indented legacy file into memory. */
export async function projectFileSha256(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function publishExclusive(temporary, filename) {
  try {
    await fs.link(temporary, filename);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
    try {
      await fs.copyFile(temporary, filename, fsConstants.COPYFILE_EXCL);
      return true;
    } catch (copyError) {
      if (copyError.code === 'EEXIST') return false;
      throw copyError;
    }
  }
}

/** Preserve the original bytes once. File-backed callers pass the digest of the copy they validated. */
export async function preserveMigrationFile(filename, rawEnvelope, { sourceVersion = 1, expectedSha256 } = {}) {
  if (sourceVersion !== 1 && sourceVersion !== 2) throw new Error('Ungültige Quellversion für die Migrationssicherung.');
  const sourcePath = await assertRegularProjectPath(filename);
  const directory = path.dirname(sourcePath);
  const stem = `project.pre-migration-v${sourceVersion}`;
  const temporary = path.join(directory, `${stem}.${randomUUID()}.tmp`);
  try {
    if (rawEnvelope === undefined) {
      await fs.copyFile(sourcePath, temporary, fsConstants.COPYFILE_EXCL);
      await fs.chmod(temporary, 0o600);
    } else {
      await fs.writeFile(temporary, sourceBytes(rawEnvelope), { flag: 'wx', mode: 0o600 });
    }
    const handle = await fs.open(temporary, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
    const digest = await projectFileSha256(temporary);
    if (expectedSha256 !== undefined && digest !== expectedSha256) {
      throw new Error('Die Projektdatei wurde während der Migration geändert.');
    }
    for (let attempt = 0; attempt < 32; attempt++) {
      const suffix = attempt === 0 ? '' : '-' + digest.slice(0, 20) + (attempt === 1 ? '' : '-' + randomUUID());
      const candidate = path.join(directory, stem + suffix + '.json');
      if (await publishExclusive(temporary, candidate)) return { path: candidate, existing: false };
      try {
        const stat = await fs.lstat(candidate);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Eine vorhandene Migrationssicherung ist keine normale Datei.');
        if (await projectFileSha256(candidate) === digest) return { path: candidate, existing: true };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    throw new Error('Für die unveränderliche Migrationssicherung konnte kein freier Dateiname gefunden werden.');
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}
