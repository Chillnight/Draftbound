import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { createProject, validateProject } from '../project.mjs';
import { createSnapshot, deleteScene, updateSceneBlocks } from '../public/project-tools.mjs';
import { archiveLimits, createProjectArchive, crc32, parseProjectArchive, writeProjectArchive } from '../archive.mjs';

async function sandbox(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-archive-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function zipFile(files) {
  const local = [], central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8'), input = Buffer.from(file.data), body = deflateRawSync(input);
    const sum = crc32(input), flags = 0x0800;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(8, 8); header.writeUInt32LE(sum, 14); header.writeUInt32LE(body.length, 18); header.writeUInt32LE(input.length, 22);
    header.writeUInt16LE(name.length, 26); local.push(header, name, body);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6);
    record.writeUInt16LE(flags, 8); record.writeUInt16LE(8, 10); record.writeUInt32LE(sum, 16);
    record.writeUInt32LE(body.length, 20); record.writeUInt32LE(input.length, 24); record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42); central.push(record, name);
    offset += header.length + name.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

function memberDataOffset(zip, targetName) {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let cursor = zip.readUInt32LE(endAt + 16), end = cursor + zip.readUInt32LE(endAt + 12);
  while (cursor < end) {
    const nameLength = zip.readUInt16LE(cursor + 28), extraLength = zip.readUInt16LE(cursor + 30), commentLength = zip.readUInt16LE(cursor + 32);
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (name === targetName) {
      const localOffset = zip.readUInt32LE(cursor + 42), localNameLength = zip.readUInt16LE(localOffset + 26), localExtraLength = zip.readUInt16LE(localOffset + 28);
      return localOffset + 30 + localNameLength + localExtraLength;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`Missing ZIP member ${targetName}`);
}

function validManifest(overrides = {}) {
  return { formatVersion: 1, draftboundVersion: '0.2.0', projectType: 'draftbound-project', projectId: 'project-id',
    projectName: 'Roman', projectSchemaVersion: 2, createdAt: '2026-10-04T00:00:00.000Z',
    files: [{ path: 'project.json', size: 1, sha256: '0'.repeat(64) }], ...overrides };
}

function projectWithAuthorData() {
  // W7-BackupRecovery (M2, P-1): archive v1 with embedded snapshots is schema-2 behaviour.
  const project = { ...createProject(), schemaVersion: 2, snapshots: [] }, scene = project.chapters[0].scenes[0];
  updateSceneBlocks(project.chapters[0], scene.id, [{ runs: [{ text: 'Femuzi wartet.', bold: true }] }]);
  project.comments.push({ id: randomUUID(), sceneId: scene.id, kind: 'comment',
    anchor: { kind: 'range', start: 0, end: 6, quote: 'Femuzi', prefix: '', suffix: ' wartet.', state: 'attached' },
    text: 'Foreshadowing hier stärker machen.', createdAt: '2026-10-04T00:00:00.000Z', modifiedAt: '2026-10-04T00:00:00.000Z',
    status: 'open', category: 'TODO', priority: 'high', color: '#d99b4a' });
  project.collections.push({ id: randomUUID(), title: 'Femuzi POV', conditions: [{ field: 'pov', operator: 'eq', value: 'Femuzi' }] });
  project.dictionaries.push({ id: randomUUID(), name: 'Fantasywörter', words: ['Sternenwyrm'] });
  project.world.push({ id: 'world-femuzi', title: 'Femuzi', category: 'character', summary: 'Kartografin', details: 'Gemeinsame Planung.',
    tags: '', aliases: 'Ely', appearance: '', age: '19', role: 'Prinzessin', traits: '', links: [], scope: 'book' });
  project.timeline.push({ id: randomUUID(), title: 'Nachtwache', date: 'Tag 1 Nacht', description: 'Nur Planungsdaten.', links: [],
    label: 'Tag 1 Nacht', timeModel: 'fictional', sortKey: 10 });
  project.statistics.days['2026-10-04'] = { written: 10, deleted: 1, pasted: 0, net: 9 };
  project.workspace = { outliner: { columns: ['order', 'title'], widths: { title: 260 } } };
  createSnapshot(project, scene.id, 'Vor der Überarbeitung');
  deleteScene(project, project.chapters[0].id, scene.id);
  return project;
}

test('complete project archive round-trips manuscript, formatting, comments, dictionaries, snapshots, trash, and a shared Bible', async t => {
  const directory = await sandbox(t), project = projectWithAuthorData(), seriesId = 'series-liziwog';
  project.series = { id: seriesId, bookId: project.id, overrides: { 'world-femuzi': { age: '20', role: 'Queen' } } };
  const bible = { schemaVersion: 1, sourceSeriesId: seriesId, title: 'Liziwog',
    world: [{ id: 'series-femuzi', title: 'Femuzi', category: 'character', aliases: 'Ely', links: [], scope: 'series' }],
    relationships: [] };
  const bytes = await createProjectArchive(project, directory, { seriesBible: bible });
  const parsed = parseProjectArchive(bytes);
  assert.deepEqual(parsed.project, validateProject(project));
  assert.equal(parsed.project.comments[0].text, 'Foreshadowing hier stärker machen.');
  assert.equal(parsed.project.dictionaries[0].words[0], 'Sternenwyrm');
  assert.equal(parsed.project.snapshots.length, 1);
  assert.equal(parsed.project.trash.length, 1);
  assert.equal(parsed.seriesBible.title, 'Liziwog');
  assert.equal(parsed.seriesBible.world[0].id, 'series-femuzi');
  assert.equal(parsed.attachments.size, 0);
});

test('research attachment bytes are embedded and returned under their validated project-relative path', async t => {
  const directory = await sandbox(t), project = createProject(), source = 'research/7e11c6de-4a10-4f66-a1c8-7302d8910022.pdf';
  const attachment = Buffer.from('%PDF-1.7\nlocal research evidence\n');
  await fs.mkdir(path.join(directory, 'research'));
  await fs.writeFile(path.join(directory, source), attachment);
  project.research.push({ id: randomUUID(), title: 'Quelle', content: 'Privates Recherchematerial', source, tags: 'PDF' });
  const bytes = await createProjectArchive(project, directory);
  const parsed = parseProjectArchive(bytes);
  assert.deepEqual(parsed.attachments.get(source), attachment);
  assert.deepEqual(parsed.project.research, validateProject(project).research);
});

test('archive output can be saved atomically to a local destination', async t => {
  const directory = await sandbox(t), project = createProject();
  const bytes = await createProjectArchive(project, directory);
  const output = path.join(directory, 'Backup.draftbound');
  assert.equal(await writeProjectArchive(output, bytes), output);
  assert.deepEqual(await fs.readFile(output), bytes);
  assert.equal(parseProjectArchive(await fs.readFile(output)).project.id, project.id);
});

test('rejects path traversal, duplicate names, and unknown archive versions before returning project data', () => {
  const manifest = JSON.stringify(validManifest({ files: [{ path: '../outside.txt', size: 1, sha256: '0'.repeat(64) }] }));
  const traversal = zipFile([{ name: 'manifest.json', data: manifest }, { name: '../outside.txt', data: 'x' }]);
  assert.throws(() => parseProjectArchive(traversal), /unsicheren Pfad/);
  const duplicate = zipFile([{ name: 'manifest.json', data: manifest }, { name: 'project.json', data: '{}' }, { name: 'project.json', data: '{}' }]);
  assert.throws(() => parseProjectArchive(duplicate), /doppelte Dateinamen/);

  const future = zipFile([{ name: 'manifest.json', data: JSON.stringify(validManifest({ formatVersion: 99 })) }, { name: 'project.json', data: '{}' }]);
  assert.throws(() => parseProjectArchive(future), /wird nicht unterstützt/);
});

test('rejects an archive whose compressed project bytes are damaged', async t => {
  const directory = await sandbox(t), source = await createProjectArchive(createProject(), directory);
  const damaged = Buffer.from(source), offset = memberDataOffset(damaged, 'project.json');
  damaged[offset + 3] ^= 0xff;
  assert.throws(() => parseProjectArchive(damaged), /beschädigt|CRC|Manifest/);
});

test('rejects a tampered manifest checksum and entries that exceed declared expansion limits', () => {
  const manifest = JSON.stringify(validManifest({ files: [{ path: 'project.json', size: 1, sha256: 'f'.repeat(64) }] }));
  const badHash = zipFile([{ name: 'manifest.json', data: manifest }, { name: 'project.json', data: '{}' }]);
  assert.throws(() => parseProjectArchive(badHash), /stimmt nicht mit dem Manifest überein/);

  const bombManifest = validManifest({ files: [{ path: 'project.json', size: 1, sha256: '0'.repeat(64) }] });
  const bomb = zipFile([{ name: 'manifest.json', data: JSON.stringify(bombManifest) }, { name: 'project.json', data: '{}' }]);
  const endAt = bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const centralOffset = bomb.readUInt32LE(endAt + 16);
  bomb.writeUInt32LE(archiveLimits.expandedBytes + 1, centralOffset + 24);
  assert.throws(() => parseProjectArchive(bomb), /1 GB|Größenlimit/);
});
