import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createProject, validateProject } from '../project.mjs';
import { buildSnapshotRecord, syncChapterFromScenes } from '../public/project-tools.mjs';
import { requiredSnapshotImageSchema } from '../public/manuscript-image-model.mjs';
import { ProjectLibrary } from '../library.mjs';
import { SnapshotStore } from '../storage/snapshot-store.mjs';
import { requireSnapshotSchema } from '../storage/snapshot-schema.mjs';
import { inspectOpening, runConversion } from '../storage/conversion-transaction.mjs';
import { listConversionCheckpoints } from '../storage/conversion-checkpoint.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../migrations.mjs';
import { ownerRecord } from '../storage/ownership.mjs';

const image = {
  src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=',
  widthPx:1, heightPx:1, widthPct:50, layout:'block', align:'left', alt:'Sample', position:{x:123,y:45},
};
const figure = { image, runs:[{text:''}] };
test('snapshot schema covers both chapter blocks and nested scene blocks', () => {
  assert.equal(requiredSnapshotImageSchema({blocks:[],scenes:[{blocks:[figure]}]}),7);
  const { position, ...anchored } = image;
  assert.equal(requiredSnapshotImageSchema({blocks:[{...figure,image:anchored}]}),6);
  assert.equal(requiredSnapshotImageSchema({blocks:[{runs:[{text:'A'}]}]}),0);
});

test('direct writes respect durable schema, mixed stores fail closed, and copied folders protect the retained pixels', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'draftbound-snapshot-schema-'));
  t.after(() => fs.rm(temp,{recursive:true,force:true}));
  const directory = path.join(temp,'original'), previous = validateProject(createProject());
  await fs.mkdir(directory);
  const original = JSON.stringify({version:1,project:previous});
  const projectFile = path.join(directory,'project.json');
  await fs.writeFile(projectFile,original);
  Object.assign(process.env,{WRITING_DATA_DIR:directory,WRITING_PORT:'0',WRITING_BACKUP_DIR:path.join(temp,'backups'),WRITING_RECOVERY_DIR:'',DRAFTBOUND_PROJECT_ROOT:'',DRAFTBOUND_CONFIG_DIR:''});
  const { serverReady } = await import('../server.mjs');
  const server = await serverReady;
  try {
    const read = () => fetch(server.url+'/api/project').then(r=>r.json());
    const opened = await read(), project = structuredClone(opened.project);
    const bound = {projectId:project.id,sessionId:opened.sessionId,storeId:opened.snapshotSummary.storeId};
    const request = (url,method,body) => fetch(server.url+url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const first = project.chapters[0], scene = first.scenes[0];
    const plain = buildSnapshotRecord(previous,scene.id);
    assert.equal((await request('/api/snapshots','POST',{...bound,record:plain})).status,200);
    scene.blocks.push(structuredClone(figure));syncChapterFromScenes(first);
    const record = buildSnapshotRecord(project,scene.id);
    const post = () => request('/api/snapshots','POST',{...bound,origin:'user',record,projectSchema:9});
    assert.throws(()=>requireSnapshotSchema(record,3),{code:'E_STORAGE_CONFLICT'});
    assert.equal((await post()).status,200);
    const legacy = { ...structuredClone(previous), schemaVersion:2, snapshots:[record] };
    delete legacy.scraps;
    const embedded = await request('/api/project','PUT',{version:opened.version,sessionId:opened.sessionId,project:legacy});
    assert.equal(embedded.status,400,'a legacy embedded restore must not create an image snapshot under schema 3');
    const chapterRecord = buildSnapshotRecord(project,first.id);
    chapterRecord.blocks = [];
    assert.throws(()=>requireSnapshotSchema(chapterRecord,3),{code:'E_STORAGE_CONFLICT'});
    assert.equal((await request('/api/snapshots/validate-restore','POST',{...bound,project:previous})).status,200);
    const invalid = structuredClone(previous); invalid.chapters.push(structuredClone(invalid.chapters[0]));
    assert.equal((await request('/api/snapshots/validate-restore','POST',{...bound,project:invalid})).status,400);
    assert.equal((await request('/api/snapshots/validate-restore','POST',{...bound,project})).status,200);
    assert.equal((await request('/api/snapshots/validate-restore','POST',{...bound,sessionId:'stale',project:previous})).status,409);
    assert.equal((await read()).version,opened.version);
    assert.equal(await fs.readFile(projectFile,'utf8'),original);
    // Construct a historical mixed folder explicitly. The current HTTP writer refuses to manufacture it.
    const owner=ownerRecord({hostId:randomUUID(),appInstanceId:randomUUID()});
    const mixedDirectory=path.join(temp,'historical-mixed');
    await fs.mkdir(mixedDirectory);
    const mixedProject={...previous,schemaVersion:3};
    delete mixedProject.scraps;
    const mixedBytes=Buffer.from(JSON.stringify({version:1,project:mixedProject}));
    await fs.writeFile(path.join(mixedDirectory,'project.json'),mixedBytes);
    const store = new SnapshotStore(mixedDirectory,{owner,projectId:previous.id});
    await store.create(record);
    await assert.rejects(server.switchProject(mixedDirectory),{code:'E_STORAGE_CONFLICT'});
    assert.equal((await read()).sessionId,opened.sessionId);
    assert.deepEqual((await store.get(record.id)).blocks.at(-1),figure);
    const options={directory:mixedDirectory,libraryRoot:temp,backupRoot:path.join(temp,'checkpoints'),destinationLibraryRoot:path.join(temp,'copies'),owner,mode:'import-copy'};
    const plan=await inspectOpening(options);
    assert.equal(plan.kind,'mixed');
    const copy=await runConversion({...options,plan});
    assert.equal((await listConversionCheckpoints(options)).length,1);
    const library = new ProjectLibrary(options.destinationLibraryRoot);
    const reopened = (await library.open(copy.directory)).state.project;
    assert.equal(reopened.schemaVersion,CURRENT_PROJECT_SCHEMA_VERSION);
    assert.deepEqual(reopened.chapters,previous.chapters);
    assert.deepEqual((await new SnapshotStore(copy.directory).get(record.id)).blocks.at(-1),figure);
    const repair = await server.switchProject(copy.directory);
    assert.equal(repair.project.schemaVersion,CURRENT_PROJECT_SCHEMA_VERSION);
    const fresh=await read();
    assert.equal((await request('/api/snapshots','POST',{projectId:copy.projectId,sessionId:fresh.sessionId,storeId:fresh.snapshotSummary.storeId,record:{...record,id:randomUUID()}})).status,200);
    assert.equal(await fs.readFile(projectFile,'utf8'),original);
    assert.deepEqual(await fs.readFile(path.join(mixedDirectory,'project.json')),mixedBytes);
  } finally { await server.close(); }
});
