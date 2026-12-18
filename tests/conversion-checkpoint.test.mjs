import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createProject } from '../project.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { readBoardCollection } from '../public/corkboard-creative-model.mjs';
import { buildSnapshotRecord, syncChapterFromScenes } from '../public/project-tools.mjs';
import { ownerRecord, WRITER_LOCK_FILE } from '../storage/ownership.mjs';
import { canonicalJson, SnapshotStore } from '../storage/snapshot-store.mjs';
import { RecoveryStore } from '../storage/recovery-store.mjs';
import { inspectConversion } from '../storage/conversion-inspect.mjs';
import {
  createArchiveConversionCheckpoint, createConversionCheckpoint, listConversionCheckpoints,
  materializeConversionCheckpoint, restoreConversionCheckpoint, verifyConversionCheckpoint,
} from '../storage/conversion-checkpoint.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const owner = ownerRecord({ hostId: randomUUID(), appInstanceId: randomUUID() });
const image = {
  src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=',
  widthPx: 1, heightPx: 1, widthPct: 45, layout: 'block', align: 'left', alt: 'Synthetic figure', position: { x: 123, y: 45 },
};

async function setup(t, schemaVersion, { linked = false, embedded = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-conversion-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const libraryRoot = path.join(root, 'library');
  const directory = path.join(libraryRoot, 'source-book');
  const backupRoot = path.join(libraryRoot, '.draftbound-backups');
  const filename = path.join(directory, 'project.json');
  await fs.mkdir(directory, { recursive: true });
  const project = createProject();
  project.title = 'Archive fixture';
  project.schemaVersion = schemaVersion;
  if (schemaVersion === 5) project.workspace.corkboard = readBoardCollection({});
  const scene = project.chapters[0].scenes[0];
  scene.blocks = [{ runs: [{ text: 'Repeated prose 🙂 ' }, { text: 'Repeated prose', bold: true }] }];
  syncChapterFromScenes(project.chapters[0]);
  const record = buildSnapshotRecord(project, scene.id);
  if (embedded) project.snapshots = [record];
  let seriesPath;
  if (linked) {
    project.series = { id: 'linked-series', bookId: project.id, overrides: {} };
    const series = { schemaVersion: 1, id: project.series.id, title: 'Linked series', version: 3, world: [], relationships: [],
      books: [{ id: project.id, projectId: project.id, title: project.title, directory: path.basename(directory) }] };
    seriesPath = path.join(libraryRoot, '.draftbound-series', project.series.id);
    await fs.mkdir(seriesPath, { recursive: true });
    await fs.writeFile(path.join(seriesPath, 'series.json'), `${JSON.stringify(series, null, 2)}\n`);
    await fs.writeFile(path.join(seriesPath, 'series.previous.json'), JSON.stringify({ ...series, version: 2 }));
  }
  const write = async (version = 824) => fs.writeFile(filename, `${JSON.stringify({ version, project }, null, 2)}\n`);
  await write();
  return { root, directory, libraryRoot, backupRoot, filename, project, scene, record, seriesPath, write };
}

async function tree(root) {
  const data = {};
  async function walk(directory, prefix = '') {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      const relative = prefix + entry.name;
      data[relative] = entry.isDirectory() ? 'directory' : hash(await fs.readFile(filename));
      if (entry.isDirectory()) await walk(filename, `${relative}/`);
    }
  }
  await walk(root);
  return data;
}

test('admission uses the stored schema and prompts for every older format regardless of revision', async t => {
  for (let schema = 1; schema <= CURRENT_PROJECT_SCHEMA_VERSION; schema++) {
    const fixture = await setup(t, schema);
    const expectedKind = schema < CURRENT_PROJECT_SCHEMA_VERSION ? 'legacy' : 'ready';
    const first = await inspectConversion(fixture);
    assert.equal(first.kind, expectedKind);
    assert.equal(first.targetSchema, CURRENT_PROJECT_SCHEMA_VERSION);
    await fixture.write(0);
    assert.equal((await inspectConversion(fixture)).kind, expectedKind);
    await assert.rejects(fs.stat(fixture.backupRoot), { code: 'ENOENT' });
  }
});

test('legacy inspection and verified checkpoint are read-only; exact restore is independent of the source', async t => {
  for (const schema of [1, 2]) {
    const fixture = await setup(t, schema, { linked: true, embedded: true });
    const { directory, backupRoot, libraryRoot, seriesPath, root, filename } = fixture;
    await fs.mkdir(path.join(directory, 'research', 'empty folder'), { recursive: true });
    await fs.writeFile(path.join(directory, 'research', 'referenced.png'), Buffer.from(image.src.split(',')[1], 'base64'));
    await fs.writeFile(path.join(directory, 'research', 'unreferenced.png'), 'unknown original attachment');
    fixture.project.research.push({ id: randomUUID(), title: 'Research', source: 'research/referenced.png' });
    await fixture.write();
    await fs.copyFile(filename, path.join(directory, 'project.previous.json'));
    await fs.mkdir(path.join(directory, '.draftbound-schema-upgrades'));
    await fs.writeFile(path.join(directory, '.draftbound-schema-upgrades', 'old.receipt'), 'previous evidence');
    await fs.mkdir(path.join(directory, 'backups'));
    await fs.writeFile(path.join(directory, 'backups', 'old.json'), 'earlier backup');
    await fs.writeFile(path.join(directory, 'user-owned.tmp'), 'deliberately preserved');
    const bytes = await tree(directory), series = await tree(seriesPath);
    const plan = await inspectConversion(fixture);
    assert.equal(plan.kind, 'legacy');
    assert.equal(plan.targetSchema, CURRENT_PROJECT_SCHEMA_VERSION);
    assert.equal(plan.projectSha256, hash(await fs.readFile(filename)));
    assert.deepEqual(await tree(directory), bytes);
    const result = await createConversionCheckpoint({ ...fixture, plan });
    assert.equal(result.name, 'pre-conversion');
    assert.equal((await createConversionCheckpoint({ ...fixture, plan })).id, result.id);
    assert.equal((await listConversionCheckpoints({ backupRoot })).length, 1);
    assert.deepEqual(await tree(directory), bytes);
    assert.deepEqual(await tree(seriesPath), series);
    await fs.rename(directory, path.join(root, 'unavailable'));
    await assert.rejects(restoreConversionCheckpoint({ backupRoot, id: result.id, libraryRoot, destination: path.join(libraryRoot, 'copy') }), { code: 'E_STORAGE_UNSAFE_PATH' });
    const destination = path.join(root, 'isolated');
    await fs.mkdir(destination);
    const restored = await restoreConversionCheckpoint({ backupRoot, id: result.id, libraryRoot, destination });
    assert.deepEqual(await tree(restored.projectDirectory), bytes);
    assert.deepEqual(await tree(path.join(destination, '.draftbound-series', fixture.project.series.id)), series);
    assert.deepEqual(await tree(seriesPath), series);
    const restoredPlan = await inspectConversion({ directory: restored.projectDirectory, libraryRoot: restored.libraryRoot });
    assert.equal(restoredPlan.kind, 'legacy');
    assert.equal(restoredPlan.projectSha256, plan.projectSha256);
    assert.notEqual(restoredPlan.identity, plan.identity);
  }
});

for (const schema of [2, 3, 8]) test('format ' + schema + ' rejects truncated referenced research media before conversion', async t => {
  const fixture = await setup(t, schema);
  const research = path.join(fixture.directory, 'research');
  await fs.mkdir(research);
  const png = Buffer.from(image.src.split(',')[1], 'base64');
  const webp = Buffer.from('5249464620000000574542505650384c14000000', 'hex');
  const truncated = [
    ['png', png.subarray(0, 8)], ['png', png.subarray(0, -1)],
    ['jpg', Buffer.from('ffd8ffe000104a46494600010100', 'hex')],
    ['gif', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00\x2c', 'latin1')],
    ['webp', webp], ['pdf', Buffer.from('%PDF-1.7\ntrailer\n')],
  ];
  for (const [extension, bytes] of truncated) {
    const source = 'research/figure.' + extension;
    await fs.writeFile(path.join(fixture.directory, source), bytes);
    fixture.project.research = [{ id: 'media', title: 'Figure', source }];
    await fixture.write();
    const original = await tree(fixture.directory);
    const result = await inspectConversion(fixture);
    assert.equal(result.reason, 'attachment-damaged', extension);
    assert.equal(result.code, 'E_STORAGE_CORRUPT', extension);
    assert.deepEqual(await tree(fixture.directory), original);
    assert.deepEqual(await listConversionCheckpoints(fixture), []);
  }
});

test('stale consent after series, envelope or unknown file changes fails without a published checkpoint', async t => {
  const fixture = await setup(t, 2, { linked: true });
  const { directory, seriesPath, backupRoot } = fixture;
  let plan = await inspectConversion(fixture);
  await fs.appendFile(path.join(seriesPath, 'series.previous.json'), '\n');
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan }), { code: 'E_STORAGE_CONFLICT' });
  plan = await inspectConversion(fixture);
  await fs.writeFile(path.join(directory, 'user-owned.bin'), 'original');
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan }), { code: 'E_STORAGE_CONFLICT' });
  plan = await inspectConversion(fixture);
  await fixture.write(825);
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan }), { code: 'E_STORAGE_CONFLICT' });
  assert.deepEqual(await listConversionCheckpoints({ backupRoot }), []);
});

test('snapshot history conflicts, malformed tails and missing bodies are refused without modifying history', async t => {
  const fixture = await setup(t, 2, { embedded: true });
  const store = new SnapshotStore(fixture.directory, { owner });
  await store.create(fixture.record);
  assert.equal((await inspectConversion(fixture)).kind, 'legacy', 'identical embedded and external records are recoverable');
  fixture.project.snapshots[0].title = 'Conflicting snapshot';
  await fixture.write();
  assert.equal((await inspectConversion(fixture)).reason, 'snapshot-id-conflict');
  fixture.project.snapshots = [];
  await fixture.write();
  const snapshotRoot = path.join(fixture.directory, 'snapshots');
  const log = path.join(snapshotRoot, 'index-0.log');
  const original = await fs.readFile(log);
  await fs.appendFile(log, 'torn tail');
  const damaged = await tree(fixture.directory);
  assert.equal((await inspectConversion(fixture)).reason, 'snapshot-log-damaged');
  assert.deepEqual(await tree(fixture.directory), damaged);
  await fs.writeFile(log, original);
  const bodies = path.join(snapshotRoot, 'objects');
  const objectName = Object.keys(await tree(bodies)).find(relative => relative.endsWith('.dbo'));
  await fs.unlink(path.join(bodies, objectName));
  assert.equal((await inspectConversion(fixture)).kind, 'invalid');
});

test('a later ready inspection rejects a changed image object even with its former size and timestamp', async t => {
  const fixture = await setup(t, CURRENT_PROJECT_SCHEMA_VERSION);
  const store = new SnapshotStore(fixture.directory, { owner });
  await store.create({ ...fixture.record, blocks: [...fixture.record.blocks, { image, runs: [{ text: '' }] }] });
  assert.equal((await inspectConversion(fixture)).kind, 'ready');
  const objects = path.join(fixture.directory, 'snapshots', 'objects');
  const relative = Object.keys(await tree(objects)).find(name => name.endsWith('.dbo'));
  const file = path.join(objects, relative);
  const stat = await fs.stat(file);
  const data = await fs.readFile(file);
  data[data.length - 1] ^= 1;
  await fs.writeFile(file, data);
  await fs.utimes(file, stat.atime, stat.mtime);
  const outcome = await inspectConversion(fixture);
  assert.equal(outcome.kind, 'invalid');
  assert.deepEqual(await fs.readFile(file), data);
});

test('future and incomplete stores, pending recovery and conflicting writers remain distinct', async t => {
  const fixture = await setup(t, 3);
  const { directory, project, write } = fixture;
  project.schemaVersion = 10;
  await write();
  assert.equal((await inspectConversion(fixture)).reason, 'project-schema-newer');
  delete project.schemaVersion;
  await write();
  assert.equal((await inspectConversion(fixture)).reason, 'project-schema-invalid');
  project.schemaVersion = 3;
  await write();
  const marker = path.join(directory, 'snapshots', 'store.json');
  await fs.mkdir(path.dirname(marker));
  await fs.writeFile(marker, JSON.stringify({ format: 'draftbound-snapshot-store', formatVersion: 2 }));
  assert.equal((await inspectConversion(fixture)).kind, 'future');
  await fs.writeFile(marker, JSON.stringify({ format: 'draftbound-snapshot-store', formatVersion: 1, storeId: randomUUID(), createdAt: new Date().toISOString() }));
  assert.equal((await inspectConversion(fixture)).code, 'E_STORAGE_INCOMPLETE');
  const pending = path.join(path.dirname(marker), 'embedded-restore.pending');
  await fs.writeFile(pending, 'unresolved');
  assert.equal((await inspectConversion(fixture)).reason, 'recovery-pending');
  await fs.writeFile(path.join(directory, WRITER_LOCK_FILE), 'another writer');
  assert.equal((await inspectConversion(fixture)).reason, 'writer-active');
});

test('positioned external image routes to a protected copy and raw restoration keeps the original schema', async t => {
  const fixture = await setup(t, 3);
  const store = new SnapshotStore(fixture.directory, { owner });
  await store.create({ ...fixture.record, blocks: [...fixture.record.blocks, { image, runs: [{ text: '' }] }] });
  const plan = await inspectConversion(fixture);
  assert.equal(plan.kind, 'mixed');
  assert.equal(plan.targetSchema, CURRENT_PROJECT_SCHEMA_VERSION);
  assert.equal(plan.migrationId, 'protected-copy-schema-3-to-' + CURRENT_PROJECT_SCHEMA_VERSION);
  const before = await fs.readFile(fixture.filename);
  const backup = await createConversionCheckpoint({ ...fixture, plan });
  const restored = await materializeConversionCheckpoint({ backupRoot: fixture.backupRoot, id: backup.id,
    destination: path.join(fixture.libraryRoot, '.private-stage') });
  assert.deepEqual(await fs.readFile(path.join(restored.projectDirectory, 'project.json')), before);
  assert.deepEqual((await new SnapshotStore(restored.projectDirectory).get(fixture.record.id)).blocks.at(-1).image, image);
  assert.deepEqual(await fs.readFile(fixture.filename), before);
});

test('a historical mixed checkpoint verifies and restores under its recorded protected-copy target', async t => {
  const fixture = await setup(t, 3);
  const store = new SnapshotStore(fixture.directory, { owner });
  await store.create({ ...fixture.record, blocks: [...fixture.record.blocks, { image, runs: [{ text: '' }] }] });
  const plan = await inspectConversion(fixture);
  const modern = await createConversionCheckpoint({ ...fixture, plan });
  const manifestFile = path.join(modern.checkpointPath, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  manifest.targetSchema = 7;
  manifest.migrationId = 'protected-copy';
  manifest.id = hash(canonicalJson([manifest.identity, manifest.migrationId]));
  await fs.writeFile(manifestFile, JSON.stringify(manifest));
  const historicalPath = path.join(path.dirname(modern.checkpointPath), manifest.id);
  await fs.rename(modern.checkpointPath, historicalPath);

  const verified = await verifyConversionCheckpoint({ ...fixture, id: manifest.id });
  assert.equal(verified.targetSchema, 7);
  assert.equal(verified.migrationId, 'protected-copy');
  const restored = await restoreConversionCheckpoint({ ...fixture, id: manifest.id, destination: path.join(fixture.root, 'restored') });
  assert.deepEqual(await fs.readFile(path.join(restored.projectDirectory, 'project.json')), await fs.readFile(fixture.filename));
  assert.equal((await inspectConversion({ directory: restored.projectDirectory, libraryRoot: restored.libraryRoot })).targetSchema,
    CURRENT_PROJECT_SCHEMA_VERSION);
  const current = await createConversionCheckpoint({ ...fixture, plan });
  assert.notEqual(current.id, verified.id);
  assert.equal((await listConversionCheckpoints(fixture)).length, 2);
});

test('capture failure, cancellation and damaged checkpoint leave source and selected restore directory intact', async t => {
  const fixture = await setup(t, 2);
  const plan = await inspectConversion(fixture);
  const before = await tree(fixture.directory);
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan, hooks: { afterCopy: async staging => {
    await fs.appendFile(path.join(staging, 'payload', path.basename(fixture.directory), 'project.json'), 'bad bytes');
  } } }), { code: 'E_STORAGE_CORRUPT' });
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan, hooks: { afterCopy: async () => {
    throw Object.assign(new Error('Injected disk-full error'), { code: 'ENOSPC' });
  } } }), { code: 'E_STORAGE_NO_SPACE' });
  const controller = new AbortController();
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan, signal: controller.signal,
    onProgress: () => controller.abort() }), { code: 'E_STORAGE_CANCELLED' });
  assert.deepEqual(await tree(fixture.directory), before);
  assert.deepEqual(await listConversionCheckpoints(fixture), []);
  const backup = await createConversionCheckpoint({ ...fixture, plan });
  assert.equal((await verifyConversionCheckpoint({ backupRoot: fixture.backupRoot, id: backup.id })).identity, plan.identity);
  await fs.appendFile(path.join(backup.checkpointPath, 'payload', path.basename(fixture.directory), 'project.json'), 'tampering');
  const destination = path.join(fixture.root, 'empty');
  await fs.mkdir(destination);
  await assert.rejects(restoreConversionCheckpoint({ ...fixture, id: backup.id, destination }), { code: 'E_STORAGE_CORRUPT' });
  await assert.rejects(verifyConversionCheckpoint({ backupRoot: fixture.backupRoot, id: backup.id }), { code: 'E_STORAGE_CORRUPT' });
  assert.deepEqual(await fs.readdir(destination), []);
  assert.deepEqual(await tree(fixture.directory), before);
});

test('recursive backup inside the source is rejected', async t => {
  const fixture = await setup(t, 2);
  const plan = await inspectConversion(fixture);
  const nested = path.join(fixture.directory, 'nested');
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan, backupRoot: nested }), { code: 'E_STORAGE_UNSAFE_PATH' });
  await assert.rejects(fs.stat(nested), { code: 'ENOENT' });
});

test('backups cannot follow a directory junction into the source', async t => {
  const fixture = await setup(t, 2);
  const plan = await inspectConversion(fixture);
  const linked = path.join(fixture.root, 'junction');
  try { await fs.symlink(fixture.directory, linked, 'junction'); }
  catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    return t.skip('The test filesystem does not permit creating junctions.');
  }
  await assert.rejects(createConversionCheckpoint({ ...fixture, plan, backupRoot: linked }), { code: 'E_STORAGE_UNSAFE_PATH' });
});

test('an unsaved session blocks conversion and remains discoverable', async t => {
  const fixture = await setup(t, 3);
  const recoveryRoot = path.join(fixture.root, 'recovery');
  const sessionKey = randomUUID(), projectId = fixture.project.id;
  const store = new RecoveryStore(recoveryRoot, { owner, isProcessAlive: () => true });
  await store.ensureBase({ projectId, sessionKey, projectFile: fixture.filename, expectedVersion: 824, projectDirectory: fixture.directory });
  assert.equal((await inspectConversion({ ...fixture, recoveryRoot })).kind, 'legacy', 'a completely saved session is compatible with conversion');
  const record = Buffer.from(JSON.stringify({ t: 'form', formGeneration: 1, form: { kind: 'note', label: 'Pending note', fields: { title: 'Unsaved' } } }));
  await store.append({ projectId, sessionKey, clientSeq: 1, record });
  const before = await tree(recoveryRoot);
  assert.equal((await inspectConversion({ ...fixture, recoveryRoot })).reason, 'recovery-pending');
  assert.deepEqual(await tree(recoveryRoot), before);
});

test('the original selected container survives an archive conversion checkpoint byte-for-byte', async t => {
  const fixture = await setup(t, 2);
  const archivePath = path.join(fixture.root, 'Old book.draftbound');
  const bytes = Buffer.from([0, 0x7f, 0xe9, 0xff, 42]);
  await fs.writeFile(archivePath, bytes);
  const options = { ...fixture, archivePath, projectId: fixture.project.id, title: fixture.project.title, sourceSchema: 2, targetSchema: 3 };
  await assert.rejects(createArchiveConversionCheckpoint({ ...options, expectedSha256: hash('other') }), { code: 'E_STORAGE_CONFLICT' });
  const backup = await createArchiveConversionCheckpoint({ ...options, expectedSha256: hash(bytes) });
  assert.equal(backup.sourceKind, 'archive');
  assert.equal((await listConversionCheckpoints(fixture))[0].id, backup.id);
  await fs.unlink(archivePath);
  const restored = await restoreConversionCheckpoint({ ...fixture, id: backup.id, destination: path.join(fixture.root, 'recovered-archive') });
  assert.equal(restored.projectDirectory, null);
  assert.equal(path.basename(restored.archivePath), path.basename(archivePath));
  assert.deepEqual(await fs.readFile(restored.archivePath), bytes);
});
