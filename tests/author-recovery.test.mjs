import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createProject,validateProject} from '../project.mjs';
import {addScene,createSnapshot,restoreSnapshot} from '../public/project-tools.mjs';
import {createComment} from '../public/author-tools.mjs';
import {ProjectLibrary} from '../library.mjs';
import {SeriesLibrary} from '../series.mjs';
test('chapter restoration retains notes for removed scenes as orphaned and restores historical anchors',()=>{
 // W7-BackupRecovery (M2, P-1): embedded snapshots are schema-2 behaviour.
 const p={...createProject(),schemaVersion:2,snapshots:[]},chapter=p.chapters[0],first=chapter.scenes[0];first.blocks=[{runs:[{text:'old passage'}]}];const old=createComment(p,{sceneId:first.id,start:0,end:3,text:'historical'}),snapshot=createSnapshot(p,chapter.id);const extra=addScene(p,chapter.id,{blocks:[{runs:[{text:'new scene'}]}]});const added=createComment(p,{sceneId:extra.id,start:0,end:3,text:'preserve after restore'});old.anchor.start=1;restoreSnapshot(p,snapshot.id);assert.equal(p.comments.find(c=>c.id===old.id).anchor.start,0);assert.equal(p.comments.find(c=>c.id===added.id).anchor.state,'orphaned');assert.equal(validateProject(p).comments.length,2);
});
test('conflicting historical comment identities abort snapshot restore before modifying text',()=>{
 const p=createProject(),chapter=p.chapters[0],first=chapter.scenes[0];first.blocks=[{runs:[{text:'old'}]}];const c=createComment(p,{sceneId:first.id,start:0,end:3,text:'historical'}),snapshot=createSnapshot(p,first.id);const extra=addScene(p,chapter.id,{blocks:[{runs:[{text:'other'}]}]});p.comments=[];createComment(p,{id:c.id,sceneId:extra.id,start:0,end:3,text:'new owner'});first.blocks=[{runs:[{text:'current'}]}];assert.throws(()=>restoreSnapshot(p,snapshot.id),/Kommentar-ID/);assert.equal(first.blocks[0].runs[0].text,'current');
});
test('recovery of a damaged series book clones shared data and preserves the original Bible',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'draftbound-series-recovery-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const library=new ProjectLibrary(root),entry=await library.create({title:'Damaged book'}),p=(await library.open(entry.id)).state.project,store=new SeriesLibrary(root),series=await store.create('Original world',{world:[{id:'hero',title:'Hero',category:'character',links:[]}],relationships:[]});p.series={id:series.id,bookId:p.id,overrides:{hero:{age:'20'}}};await store.addBook(series.id,{id:p.id,projectId:p.id,title:p.title,directory:entry.id});const original=await store.get(series.id);await fs.writeFile(path.join(entry.directory,'project.previous.json'),JSON.stringify({version:1,project:p}));await fs.writeFile(path.join(entry.directory,'project.json'),'{broken');const restored=await library.recoverExisting(entry.id,'project.previous.json');assert.notEqual(restored.projectId,p.id);assert.notEqual(restored.seriesId,series.id);assert.deepEqual(await store.get(series.id),original);const recovered=(await library.open(restored.id)).state.project;assert.equal(recovered.series.bookId,recovered.id);assert.deepEqual(recovered.series.overrides,p.series.overrides);assert.equal((await store.get(restored.seriesId)).world[0].id,'hero');
});
