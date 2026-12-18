import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createProject, validateProject, blocksText, wordCount } from '../project.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, migrateProject } from '../migrations.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, MANUSCRIPT_IMAGE_SCHEMA } from '../public/manuscript-image-model.mjs';
import { readBoardCollection } from '../public/corkboard-creative-model.mjs';
import { syncChapterFromScenes, trashScenes, restoreTrash } from '../public/project-tools.mjs';
import { splitProjectUnits } from '../public/recovery-journal-client.mjs';
import { RecoveryStore } from '../storage/recovery-store.mjs';
import { SnapshotStore } from '../storage/snapshot-store.mjs';
import { validateManifest } from '../storage/state-manifest.mjs';
import { previewArchiveV2 } from '../archive-v2.mjs';
import { createFileLibrary, runRestoreTransaction, stageRestore } from '../storage/restore-transaction.mjs';
import { ownerRecord } from '../storage/ownership.mjs';
import { enc, unitsRecord, writeProject } from './fixtures/w7/recovery-fixtures.mjs';
import { SeriesLibrary } from '../series.mjs';

const run = promisify(execFile);
const tempParent = path.resolve(os.tmpdir());
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=';
const image = { src: pixel, widthPx: 1, heightPx: 1, widthPct: 47, layout: 'wrap-right', align: 'right', alt: 'Synthetic figure' };
const paragraph = text => ({ runs: [{ text }] });
const imageBlock = () => ({ ...paragraph(''), image: { ...image } });
const relevantBlocks = project => project.chapters[0].scenes[0].blocks;
const findImage = blocks => blocks.find(block => block.image)?.image;
const stamp = '2026-12-03T05:30:00.000Z';

async function tempDirectory(t) {
  const directory = await fs.mkdtemp(path.join(tempParent, 'draftbound-image-storage-'));
  t.after(async () => {
    const relative = path.relative(tempParent, path.resolve(directory));
    assert.match(relative, /^draftbound-image-storage-[A-Za-z0-9]+$/);
    await fs.rm(directory, { recursive: true, force: true });
  });
  return directory;
}

function sourceProject(schemaVersion = 3) {
  const project = createProject();
  project.schemaVersion = schemaVersion;
  project.title = 'Isolated image storage fixture';
  const chapter = project.chapters[0];
  chapter.scenes[0].blocks = [paragraph('Text 😀 davor'), paragraph('Anker danach')];
  syncChapterFromScenes(chapter);
  return validateProject(project);
}

function withImage(project) {
  const result = structuredClone(project);
  result.schemaVersion = Math.max(project.schemaVersion, MANUSCRIPT_IMAGE_SCHEMA);
  const chapter = result.chapters[0], scene = chapter.scenes[0];
  scene.blocks.splice(1, 0, imageBlock());
  syncChapterFromScenes(chapter);
  const text = blocksText(scene.blocks);
  const offset = text.indexOf('Anker');
  result.comments = [{
    id: 'image-storage-comment', sceneId: scene.id, anchor: { kind: 'range', start: offset, end: offset + 5, quote: 'Anker' },
    text: 'Private note, not image alt', createdAt: stamp, modifiedAt: stamp,
  }];
  return result;
}

const env = data => ({
  ...process.env, WRITING_DATA_DIR: data, WRITING_PORT: '0',
  DRAFTBOUND_CONFIG_DIR: '', WRITING_BACKUP_DIR: '', WRITING_RECOVERY_DIR: '',
  DRAFTBOUND_PROJECT_ROOT: '',
});
const serverUrl = new URL('../server.mjs', import.meta.url).href;
const runtimeUrl = new URL('../storage/runtime.mjs', import.meta.url).href;

test('image migration is opt-in; schema 6 survives missing, legacy, and creative corkboards and trash round-trip', () => {
  const original = sourceProject();
  assert.ok(CURRENT_PROJECT_SCHEMA_VERSION >= FREE_MANUSCRIPT_IMAGE_SCHEMA);
  assert.equal(validateProject(migrateProject(original)).schemaVersion, 3);
  assert.throws(() => migrateProject({ ...original, schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION + 1 }), /neuer als/);
  const raw = withImage(original);
  for (const board of [
    undefined,
    { version: 1, placements: [{ sceneId: raw.chapters[0].scenes[0].id, x: -25, y: 30 }], links: [] },
    readBoardCollection(raw),
  ]) {
    const candidate = structuredClone(raw);
    if (board) candidate.workspace.corkboard = board;
    const project = validateProject(candidate);
    assert.deepEqual(findImage(relevantBlocks(project)), image);
    assert.deepEqual(findImage(project.chapters[0].blocks), image);
    assert.deepEqual(project.workspace.corkboard, board);
    const comment = project.comments[0], text = blocksText(relevantBlocks(project));
    assert.equal(text.slice(comment.anchor.start, comment.anchor.end), 'Anker');
    assert.equal(wordCount(text), wordCount(blocksText(relevantBlocks(original))));
  }
  assert.throws(() => validateProject({ ...raw, schemaVersion: 3 }));
  const project = validateProject(raw);
  const sceneId = project.chapters[0].scenes[0].id;
  trashScenes(project, [sceneId]);
  let reread = validateProject(project);
  const trash = reread.trash.find(item => item.targetId === sceneId);
  assert.deepEqual(findImage(trash.item.blocks), image);
  restoreTrash(reread, trash.id, reread.chapters[0].id);
  reread = validateProject(reread);
  assert.deepEqual(findImage(reread.chapters[0].scenes.find(scene => scene.id === sceneId).blocks), image);
});

test('first unsaved image can be replayed from the recovery journal over unchanged schema 3', async t => {
  const temporary = await tempDirectory(t);
  const original = sourceProject(), next = validateProject(withImage(original));
  const file = await writeProject(path.join(temporary, 'project'), original);
  const projectId = original.id, sessionKey = randomUUID();
  const recoveryId = projectId + '/' + sessionKey;
  const store = new RecoveryStore(path.join(temporary, 'recovery'), { isProcessAlive: () => true });
  await store.ensureBase({ projectId, sessionKey, projectFile: file, expectedVersion: 0, projectTitle: original.title });
  const sceneKey = 'scene:' + next.chapters[0].scenes[0].id;
  const units = splitProjectUnits(next);
  await store.append({ projectId, sessionKey, clientSeq: 1, record: enc(unitsRecord({
    generation: 1, units: { [sceneKey]: units[sceneKey], 'core:comments': units['core:comments'] },
  })) });
  const recovered = validateProject((await store.materialize(recoveryId)).envelope.project);
  assert.deepEqual(recovered, next);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).project.schemaVersion, 3);
});

test('server keeps image schema across save, Corkboard activation, snapshot, backup, archive copy and restart', { timeout: 60000 }, async t => {
  const temporary = await tempDirectory(t);
  const data = path.join(temporary, 'project'), backup = path.join(temporary, 'backups'), library = path.join(temporary, 'library');
  const archive = path.join(temporary, 'Image storage.draftbound');
  const original = sourceProject(CURRENT_PROJECT_SCHEMA_VERSION);
  const series = await new SeriesLibrary(temporary).create('Synthetic image series');
  original.series = { id: series.id, bookId: original.id, overrides: {} };
  const stateFile = await writeProject(data, original);
  await fs.mkdir(backup);
  await fs.mkdir(library);
  const candidate = validateProject(withImage(original));
  const graph = readBoardCollection(candidate);
  graph.nextId = 3;
  graph.boards[0].nodes.push({ id: 2, kind: 'reference', x: -40, y: 120,
    ref: { owner: 'series', kind: 'world', id: 'synthetic-world-entry', seriesId: series.id } });
  const script = [
    "import assert from 'node:assert/strict';",
    'const { serverReady, runBackup, exportArchiveV2 } = await import(' + JSON.stringify(serverUrl) + ');',
    'const { storageRuntime } = await import(' + JSON.stringify(runtimeUrl) + ');',
    'const backend = await serverReady;',
    'const read = () => fetch(backend.url + "/api/project").then(r => r.json());',
    'const put = (route, method, content) => fetch(backend.url + route, {method, headers:{"Content-Type":"application/json"}, body:JSON.stringify(content)});',
    'const candidate = ' + JSON.stringify(candidate) + ';',
    'const graph = ' + JSON.stringify(graph) + ';',
    'for (const name of ["manuscript-image-model.mjs", "manuscript-image-input.mjs", "manuscript-image-controls.mjs", "manuscript-images.css"]) {',
    '  const asset = await fetch(backend.url + "/" + name);',
    '  assert.equal(asset.status, 200, name);',
    '  assert.match(asset.headers.get("content-type"), name.endsWith(".css") ? /css/ : /javascript/);',
    '}',
    'const original = await read();',
    'assert.equal(original.project.schemaVersion, candidate.schemaVersion);',
    'const { version, sessionId } = original;',
    'const save = await put("/api/project","PUT",{project:candidate, version, sessionId});',
    'assert.equal(save.status, 200, await save.text());',
    'const opened = await read();',
    'assert.equal(opened.project.schemaVersion, candidate.schemaVersion);',
    'const imageScene = opened.project.chapters[0].scenes[0];',
    'assert.deepEqual(imageScene.blocks, candidate.chapters[0].scenes[0].blocks);',
    'const staleSave = await put("/api/project","PUT",{project:original.project, version:original.version, sessionId});',
    'assert.equal(staleSave.status, 409);',
    'const mutation = { ...opened.project, workspace: { ...opened.project.workspace, corkboard: graph } };',
    'const unconfirmed = await put("/api/project","PUT",{project:mutation, version:opened.version, sessionId});',
    'assert.equal(unconfirmed.status, 409);',
    'const activation = { version:opened.version, sessionId, id:crypto.randomUUID(), graph };',
    'const activate = await put("/api/corkboard/activate","POST",activation);',
    'assert.equal(activate.status, 200, await activate.text());',
    'const replay = await put("/api/corkboard/activate","POST",activation);',
    'assert.equal(replay.status, 200, await replay.text());',
    'const after = await read();',
    'assert.equal(after.project.schemaVersion, candidate.schemaVersion);',
    'assert.deepEqual(after.project.workspace.corkboard, graph);',
    'assert.deepEqual(after.project.chapters[0].scenes[0].blocks, imageScene.blocks);',
    'const resetBoard = await put("/api/project","PUT",{project:opened.project, version:after.version, sessionId});',
    'assert.equal(resetBoard.status, 409);',
    'const record = { id:crypto.randomUUID(), createdAt:new Date().toISOString(), label:"Image snapshot", targetType:"scene", targetId:imageScene.id, chapterId:after.project.chapters[0].id, title:imageScene.title, blocks:imageScene.blocks, comments:after.project.comments };',
    'const snap = await put("/api/snapshots","POST",{sessionId, projectId:after.project.id, storeId:after.snapshotSummary.storeId, record, origin:"user"});',
    'assert.equal(snap.status,200,await snap.text());',
    'const backup = await runBackup("manual"); assert.equal(backup.status,"published"); assert.equal(backup.completeness,"complete");',
    'const targetFile = ' + JSON.stringify(archive) + ';',
    'await exportArchiveV2(targetFile, { version:after.version, includeProfile:false });',
    'const storage = await storageRuntime();',
    'const imported = await storage.jobs.run("archive.importProject",{file:targetFile,libraryRoot:' + JSON.stringify(library) + ',owner:storage.owner},{lane:"bulk"});',
    'assert.equal(imported.state,"completed");',
    'console.log("RESULT " + JSON.stringify({ imported, snapshotId:record.id }));',
    'await backend.close();',
  ].join('\n');
  const execution = await run(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...env(data), WRITING_BACKUP_DIR: backup, DRAFTBOUND_PROJECT_ROOT: temporary }, timeout: 50000, windowsHide: true,
  });
  const line = execution.stdout.split('\n').find(row => row.startsWith('RESULT '));
  assert.ok(line, execution.stderr);
  const { imported, snapshotId } = JSON.parse(line.slice(7));
  assert.notEqual(imported.projectId, original.id);
  const snapshot = await new SnapshotStore(imported.projectDirectory).get(snapshotId);
  assert.deepEqual(findImage(snapshot.blocks), image);
  const copied = JSON.parse(await fs.readFile(path.join(imported.projectDirectory, 'project.json'), 'utf8')).project;
  assert.equal(copied.schemaVersion, CURRENT_PROJECT_SCHEMA_VERSION);
  assert.deepEqual(findImage(relevantBlocks(copied)), image);
  assert.deepEqual(copied.comments, candidate.comments);
  assert.notEqual(copied.series.id, series.id);
  assert.equal(copied.workspace.corkboard.boards[0].nodes[0].ref.seriesId, copied.series.id);
  const versions = path.join(backup, original.id, 'states');
  const stateNames = (await fs.readdir(versions)).filter(name => name.endsWith('.state.json'));
  assert.ok(stateNames.length);
  const savedManifest = validateManifest(JSON.parse(await fs.readFile(path.join(versions, stateNames[0]), 'utf8')));
  assert.equal(savedManifest.source.schemaVersion, CURRENT_PROJECT_SCHEMA_VERSION);
  assert.equal((await previewArchiveV2(archive)).manifest.source.schemaVersion, CURRENT_PROJECT_SCHEMA_VERSION);
  const owner = ownerRecord({ hostId: randomUUID(), appInstanceId: randomUUID() });
  const stagedBackup = await stageRestore({ source: { root: backup, projectId: original.id, stateId: savedManifest.stateId },
    stagingParent: library, owner });
  const backupCopy = await runRestoreTransaction({ journalFile: stagedBackup.journalFile, mode: 'copy',
    library: createFileLibrary({ projectsRoot: library }), owner });
  assert.equal(backupCopy.state, 'completed', JSON.stringify(backupCopy));
  const recoveredBackup = JSON.parse(await fs.readFile(path.join(backupCopy.projectDirectory, 'project.json'), 'utf8')).project;
  assert.equal(recoveredBackup.schemaVersion, CURRENT_PROJECT_SCHEMA_VERSION);
  assert.deepEqual(findImage(relevantBlocks(recoveredBackup)), image);
  assert.notEqual(recoveredBackup.series.id, series.id);
  assert.equal(recoveredBackup.workspace.corkboard.boards[0].nodes[0].ref.seriesId, recoveredBackup.series.id);
  const recoveredSnapshot = await new SnapshotStore(backupCopy.projectDirectory).get(snapshotId);
  assert.deepEqual(findImage(recoveredSnapshot.blocks), image);
  const before = await fs.readFile(stateFile, 'utf8');
  const restartPath = path.join(temporary, 'restart-copy');
  await fs.mkdir(restartPath);
  await fs.copyFile(stateFile, path.join(restartPath, 'project.json'));
  const reopened = await run(process.execPath, ['--input-type=module', '-e', [
    'const { serverReady } = await import(' + JSON.stringify(serverUrl) + ');',
    'const backend = await serverReady;',
    'const saved = await fetch(backend.url + "/api/project").then(r => r.json());',
    'console.log("REOPENED " + JSON.stringify(saved.project));',
    'const read = () => fetch(backend.url + "/api/project").then(r => r.json());',
    'const restore = (project, version, id) => fetch(backend.url + "/api/project", {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify({project,version,sessionId:saved.sessionId,restoreProject:true,creativeActivationId:id})});',
    'const old = ' + JSON.stringify(original) + ';',
    'const first = await restore(old, saved.version);',
    'if (first.status !== 200) throw Error(await first.text());',
    'const afterTextOnlyRestore = await read();',
    'if (afterTextOnlyRestore.project.schemaVersion !== saved.project.schemaVersion || afterTextOnlyRestore.project.workspace.corkboard) throw Error("explicit restore must retain schema and may remove the newer board");',
    'const second = await restore({...old, workspace:{...old.workspace,corkboard:saved.project.workspace.corkboard}}, afterTextOnlyRestore.version, crypto.randomUUID());',
    'if (second.status !== 200) throw Error(await second.text());',
    'const afterCreativeRestore = await read();',
    'if (afterCreativeRestore.project.schemaVersion !== saved.project.schemaVersion || afterCreativeRestore.project.workspace.corkboard?.version !== 2) throw Error("explicit Creative restore must retain the current schema and v2 Corkboard");',
    'await backend.close();',
  ].join('\n')], { env: { ...env(restartPath), DRAFTBOUND_PROJECT_ROOT: temporary }, timeout: 20000, windowsHide: true });
  const reopenJson = reopened.stdout.split('\n').find(row => row.startsWith('REOPENED '));
  assert.ok(reopenJson, reopened.stderr);
  assert.deepEqual(findImage(relevantBlocks(JSON.parse(reopenJson.slice(9)))), image);
  assert.equal(await fs.readFile(stateFile, 'utf8'), before, 'restore/restart must not rewrite the separate source project');
});
