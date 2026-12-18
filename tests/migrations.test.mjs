import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProject, validateProject } from '../project.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, PURE_MIGRATION_TARGET, migrateProject, preserveMigrationFile } from '../migrations.mjs';

async function sandbox(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-migrations-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('schema v1 migration is deterministic, preserves stable IDs and all existing project content', () => {
  const old = createProject();
  old.schemaVersion = 1;
  for (const field of ['comments', 'collections', 'statistics', 'workspace']) delete old[field];
  old.chapters[0].scenes[0].blocks = [{ heading: 2, runs: [{ text: 'Alte Szene', bold: true }] }];
  old.chapters[0].blocks = structuredClone(old.chapters[0].scenes[0].blocks);
  old.world.push({ id: 'world-legacy', title: 'Femuzi', category: 'character', aliases: 'Ely', links: [] });
  old.relationships.push({ id: 'relationship-legacy', fromId: 'world-legacy', toId: 'missing', type: 'Freundschaft', description: '' });
  old.timeline.push({ id: 'timeline-legacy', title: 'Winterfest', date: 'Jahr 4, Winter', description: '', links: [] });
  old.dictionaries.push({ id: 'dictionary-legacy', name: 'Eigene Wörter', words: ['Sternenwyrm'] });
  const before = structuredClone(old);

  const first = migrateProject(old), second = migrateProject(old);
  assert.deepEqual(first, second);
  assert.deepEqual(old, before, 'migration must not mutate its source object');
  // W7-BackupRecovery: pure migration ends at schema 2; schema 3 needs the snapshot externalization transaction.
  assert.equal(first.schemaVersion, PURE_MIGRATION_TARGET);
  assert.equal(first.id, old.id);
  assert.equal(first.chapters[0].id, old.chapters[0].id);
  assert.equal(first.chapters[0].scenes[0].id, old.chapters[0].scenes[0].id);
  assert.deepEqual(first.chapters[0].scenes[0].blocks, old.chapters[0].scenes[0].blocks);
  assert.deepEqual(first.dictionaries, old.dictionaries);
  assert.deepEqual(first.comments, []);
  assert.deepEqual(first.collections, []);
  assert.deepEqual(first.statistics, { days: {} });
  assert.deepEqual(first.workspace, { outliner: { columns: ['order','chapter','title','synopsis','pov','place','status','storyline','tags','wordCount','wordGoal','include','modifiedAt'], widths: {} } });
  assert.equal(first.world[0].scope, 'book');
  assert.equal(first.relationships[0].directed, false);
  assert.equal(first.relationships[0].scope, 'book');
  assert.equal(first.timeline[0].label, 'Jahr 4, Winter');
  assert.equal(first.timeline[0].timeModel, 'fictional');
  assert.equal(first.timeline[0].sortKey, null);
  assert.deepEqual(validateProject(first), validateProject(second));
});

test('current projects migrate idempotently and future or unversioned schemas are rejected', () => {
  const current = createProject();
  assert.deepEqual(migrateProject(current), current);
  assert.throws(() => migrateProject({ ...current, schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION + 1 }), /neuer als/);
  assert.throws(() => migrateProject({ ...current, schemaVersion: undefined }), /Schema-Version/);
});

test('preserves the original project before migration without overwriting a prior copy', async t => {
  const directory = await sandbox(t), filename = path.join(directory, 'project.json');
  const raw = '{ "version": 7, "project": { "schemaVersion": 1, "title": "Alt" } }\n';
  await fs.writeFile(filename, raw, 'utf8');
  const originalBefore = await fs.readFile(filename, 'utf8');
  const saved = await preserveMigrationFile(filename, raw);
  assert.equal(path.basename(saved.path), 'project.pre-migration-v1.json');
  assert.equal(await fs.readFile(saved.path, 'utf8'), raw);
  assert.equal(await fs.readFile(filename, 'utf8'), originalBefore);
  const repeated = await preserveMigrationFile(filename, raw);
  assert.deepEqual(repeated, { path: saved.path, existing: true });
  assert.equal(await fs.readFile(saved.path, 'utf8'), raw);
});

test('a different existing migration copy is left intact and receives a unique preserved copy', async t => {
  const directory = await sandbox(t), filename = path.join(directory, 'project.json');
  const prior = '{"older":"backup"}', current = '{"current":"source"}';
  await fs.writeFile(filename, current, 'utf8');
  const preferred = path.join(directory, 'project.pre-migration-v1.json');
  await fs.writeFile(preferred, prior, 'utf8');
  const saved = await preserveMigrationFile(filename, current);
  assert.notEqual(saved.path, preferred);
  assert.equal(saved.existing, false);
  assert.equal(await fs.readFile(preferred, 'utf8'), prior);
  assert.equal(await fs.readFile(saved.path, 'utf8'), current);
  assert.equal(await fs.readFile(filename, 'utf8'), current);
  assert.deepEqual(await preserveMigrationFile(filename, current), { path: saved.path, existing: true });
});
