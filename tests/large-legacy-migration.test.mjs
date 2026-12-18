import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createProject } from '../project.mjs';
import { ProjectLibrary } from '../library.mjs';
import { preserveMigrationFile } from '../migrations.mjs';
import { createSnapshot } from '../public/project-tools.mjs';
import { externalizeProjectFile } from '../storage/project-externalize.mjs';
import { SINGLE_FILE_PROJECT_BYTES } from '../public/project-format.mjs';
import { prepareSession3 } from '../storage/session3.mjs';
import { createStorageJobs } from '../storage-jobs.mjs';
import { ownerRecord } from '../storage/ownership.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('large legacy schema 1 and 2 files retain exact originals across desktop import, session takeover and retry', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-large-legacy-'));
  const jobs = createStorageJobs();
  const owner = ownerRecord({ hostId: randomUUID(), appInstanceId: randomUUID() });
  t.after(async () => { await jobs.close(); await fs.rm(root, { recursive: true, force: true }); });
  const migrate = async projectDirectory => {
    const result = await jobs.run('project.externalize', { projectDirectory, owner }, { lane: 'bulk' });
    return { ...result, envelope: JSON.parse(Buffer.from(result.bytes)) };
  };

  for (const schemaVersion of [1, 2]) {
    await t.test('schema ' + schemaVersion, async () => {
      const configDir = path.join(root, 'config-' + schemaVersion);
      const source = path.join(configDir, 'Session');
      const sourceFile = path.join(source, 'project.json');
      await fs.mkdir(source, { recursive: true });
      const project = { ...createProject(), schemaVersion, snapshots: [] };
      const chapter = project.chapters[0];
      chapter.blocks = chapter.scenes[0].blocks = [{ runs: [{ text: 'Preserved 📖 paragraph.', bold: true }] }];
      createSnapshot(project, chapter.scenes[0].id, 'Retained original');
      const raw = Buffer.concat([Buffer.from('{\n'), Buffer.alloc(SINGLE_FILE_PROJECT_BYTES, 32),
        Buffer.from(JSON.stringify({ version: 9, project }).slice(1) + '\r\n')]);
      const expected = hash(raw);
      const originalName = 'project.pre-migration-v' + schemaVersion + '.json';
      await fs.writeFile(sourceFile, raw);
      const library = new ProjectLibrary(path.join(root, 'library-' + schemaVersion));
      const imported = await library.importExisting(source);
      assert.equal(hash(await fs.readFile(path.join(imported.directory, originalName))), expected);
      const opened = await migrate(imported.directory);
      assert.equal(opened.envelope.project.schemaVersion, 3);
      assert.deepEqual(opened.envelope.project.chapters[0].blocks, chapter.blocks);
      assert.equal(hash(await fs.readFile(path.join(imported.directory, originalName))), expected);
      assert.notEqual(opened.envelope.project.id, project.id);
      const session = await prepareSession3({ configDir, externalize: migrate });
      assert.equal(session.status, 'migrated');
      const current = await migrate(session.directory);
      assert.equal(current.status, 'current');
      assert.equal(current.envelope.version, 9);
      assert.equal(current.envelope.project.id, project.id);
      assert.deepEqual(current.envelope.project.chapters[0].blocks, chapter.blocks);
      assert.equal(hash(await fs.readFile(path.join(session.directory, originalName))), expected);
      assert.equal(JSON.parse(await fs.readFile(path.join(session.directory, 'session-origin.json'))).sourceSha256, expected);
      assert.equal((await prepareSession3({ configDir, externalize: migrate })).divergence, null);
      assert.equal(hash(await fs.readFile(sourceFile)), expected);

      await assert.rejects(externalizeProjectFile(source, { owner, hooks: { afterPreserve() { throw Error('simulated stop'); } } }), /simulated stop/);
      assert.equal(hash(await fs.readFile(sourceFile)), expected);
      const retry = await migrate(source);
      assert.equal(retry.status, 'externalized');
      assert.equal(hash(await fs.readFile(retry.preservedPath)), expected);
      assert.deepEqual((await fs.readdir(source)).filter(n => n.startsWith('project.pre-migration')), [originalName]);
    });
  }
  const changed = path.join(root, 'changed');
  await fs.mkdir(changed);
  const changedFile = path.join(changed, 'project.json');
  await fs.writeFile(changedFile, 'different content');
  await assert.rejects(preserveMigrationFile(changedFile, undefined, { expectedSha256: hash('original content') }), /geändert/);
  assert.deepEqual(await fs.readdir(changed), ['project.json']);
  const overLimit = Buffer.concat([Buffer.from('{"text":"'), Buffer.alloc(64 * 1024, 97), Buffer.from('"}')]);
  await fs.writeFile(changedFile, overLimit);
  await assert.rejects(jobs.run('project.externalize', { projectDirectory: changed, owner, maxProjectBytes: 64 * 1024 }, {lane:'bulk'}), { code: 'E_STORAGE_LIMIT' });
  assert.deepEqual(await fs.readdir(changed), ['project.json']);
});
