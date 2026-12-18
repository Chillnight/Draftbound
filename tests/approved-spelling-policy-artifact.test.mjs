import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {bindApprovedImportPlan,createApprovedSpellingImportPlan} from '../lexicon/development/enrichment-import-plan.mjs';
import {openDevelopmentMaster} from '../lexicon/development/master-writer.mjs';
import {applyStorageMigrations} from '../lexicon/storage/store.mjs';
import {reviewedSourceFactSha256} from '../lexicon/storage/evidence-policy.mjs';
import {compileApprovedSpellingPolicyArtifact,SPELLING_POLICY_ARTIFACT_LIMITS,SPELLING_POLICY_ARTIFACT_VERSION,
 verifySpellingPolicyArtifactDirectory} from '../scripts/compile-approved-spelling-policy.mjs';

const root=path.resolve('.');
const manifestPath='lexicon/review/enrichment-spelling-policy-approval-20261006-v1.json';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function hashFile(file){return hash(await fs.readFile(file));}

async function pinnedPlan(){
 const manifestBytes=await fs.readFile(path.join(root,manifestPath));
 const manifest=JSON.parse(manifestBytes.toString('utf8'));
 const artifacts=new Map();
 for(const artifact of manifest.inputArtifacts)artifacts.set(artifact.path,await fs.readFile(path.join(root,artifact.path)));
 return createApprovedSpellingImportPlan({manifestBytes,expectedApprovalSha256:hash(manifestBytes),artifactBytesByPath:artifacts});
}

async function tempDirectory(){
 const parent=path.join(root,'test-output/phase23');await fs.mkdir(parent,{recursive:true});
 return fs.mkdtemp(path.join(parent,'approved-spelling-policy-artifact-'));
}

async function seedDatabase(file,plan){
 const initial=new DatabaseSync(file);try{applyStorageMigrations(initial);}finally{initial.close();}
 const writer=await openDevelopmentMaster(file,{licensedSources:plan.licensedSources});
 try{
  const candidateResult=writer.importCandidateBatch(plan.candidateBatch);
  const bound=bindApprovedImportPlan(plan,candidateResult);
  writer.importApprovedEnrichmentBatch(bound,{reviewer:'root'});
 }finally{await writer.close();}
}

async function fixture(plan){
 const directory=await tempDirectory(),file=path.join(directory,'master.sqlite');
 try{await seedDatabase(file,plan);return {directory,file,async cleanup(){await fs.rm(directory,{recursive:true,force:true});}};}
 catch(error){await fs.rm(directory,{recursive:true,force:true});throw error;}
}

async function compile(fixtureValue,plan,output=path.join(fixtureValue.directory,'artifact')){
 return compileApprovedSpellingPolicyArtifact({database:fixtureValue.file,approvalManifestPath:path.join(root,manifestPath),
  expectedApprovalSha256:plan.manifestSha256,expectedMasterSha256:await hashFile(fixtureValue.file),output});
}

async function mutateDatabase(file,callback){
 const db=new DatabaseSync(file);
 try{return await callback(db);}finally{db.close();}
}

async function cloneDatabase(source,destination){await fs.copyFile(source,destination);return destination;}

async function runtimeDeltaSnapshot(){
 const runtime=path.join(root,'lexicon/runtime');
 const names=['delta.json','delta-manifest.json','delta-sources.txt'];
 const manifest=JSON.parse(await fs.readFile(path.join(runtime,'delta-manifest.json'),'utf8'));
 return {version:manifest.runtimeVersion,entries:manifest.entries,analyses:manifest.analyses,
  hashes:Object.fromEntries(await Promise.all(names.map(async name=>[name,await hashFile(path.join(runtime,name))])))};
}

test('compiler emits only the exact 26 verified rows and leaves the existing 12/67 delta untouched',async()=>{
 const plan=await pinnedPlan(),beforeDelta=await runtimeDeltaSnapshot(),fixtureValue=await fixture(plan);
 try{
  const beforeMaster=await hashFile(fixtureValue.file);
  const result=await compile(fixtureValue,plan);
  assert.equal(await hashFile(fixtureValue.file),beforeMaster,'compiler must not write to the master database');
  assert.equal(result.policyCount,26);assert.equal(result.sourceCount,11);assert.equal(result.acceptedLexicalRecords,0);assert.equal(result.runtimeEligiblePromotions,0);
  assert.equal(result.totalBytes<=SPELLING_POLICY_ARTIFACT_LIMITS.maxTotalBytes,true);
  const verified=await verifySpellingPolicyArtifactDirectory(path.join(fixtureValue.directory,'artifact'));
  assert.equal(verified.ok,true);assert.equal(verified.manifest.artifactVersion,SPELLING_POLICY_ARTIFACT_VERSION);
  assert.equal(verified.manifest.sourceMasterSha256,beforeMaster);
  const directoryNames=(await fs.readdir(path.join(fixtureValue.directory,'artifact'))).sort();
  assert.deepEqual(directoryNames,['manifest.json','policies.json','source-notice.txt']);
  const payload=JSON.parse(await fs.readFile(path.join(fixtureValue.directory,'artifact','policies.json'),'utf8'));
  assert.deepEqual(payload.policies.map(row=>row.id).sort(),plan.policies.map(row=>row.id).sort());
  assert.equal(payload.policies.filter(row=>row.status==='KNOWN_MISSPELLING'&&row.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING').length,18);
  assert.equal(payload.policies.filter(row=>row.status==='FORMER_STANDARD'&&row.runtimePolicy==='WARN').length,8);
  assert.equal(payload.policies.some(row=>row.surface==='Interresse'),false);
  assert.equal(payload.policies.some(row=>Object.hasOwn(row,'originalCandidateId')||Object.hasOwn(row,'originalAiAssertionIds')||Object.hasOwn(row,'sourceFact')),false);
  assert.equal(payload.sources.length,11);
  assert.equal(Object.hasOwn(payload,'records'),false);
  assert.deepEqual(await runtimeDeltaSnapshot(),beforeDelta);
 }finally{await fixtureValue.cleanup();}
});

test('compiler rejects stale master and approval pins before creating output or leaving a lock',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan),output=path.join(fixtureValue.directory,'stale-artifact');
 try{
  await assert.rejects(compileApprovedSpellingPolicyArtifact({database:fixtureValue.file,approvalManifestPath:path.join(root,manifestPath),
   expectedApprovalSha256:plan.manifestSha256,expectedMasterSha256:'0'.repeat(64),output}),/differs from the explicitly supplied baseline/);
  await assert.rejects(fs.stat(`${fixtureValue.file}.lock`),{code:'ENOENT'});
  await assert.rejects(fs.stat(output),{code:'ENOENT'});
  await assert.rejects(compileApprovedSpellingPolicyArtifact({database:fixtureValue.file,approvalManifestPath:path.join(root,manifestPath),
   expectedApprovalSha256:'0'.repeat(64),expectedMasterSha256:await hashFile(fixtureValue.file),output}),/Unexpected spelling approval SHA-256/);
  await assert.rejects(fs.stat(output),{code:'ENOENT'});
 }finally{await fixtureValue.cleanup();}
});

test('compiler rejects changed approved import metadata',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await mutateDatabase(fixtureValue.file,db=>{
   const row=db.prepare("SELECT value_json FROM build_metadata WHERE build_id=? AND key='approved-enrichment-import'").get(plan.manifest.manifestId);
   const metadata=JSON.parse(row.value_json);metadata.manifestSha256='0'.repeat(64);
   db.prepare("UPDATE build_metadata SET value_json=? WHERE build_id=? AND key='approved-enrichment-import'").run(JSON.stringify(metadata),plan.manifest.manifestId);
  });
  await assert.rejects(compile(fixtureValue,plan),/Approved spelling import metadata differs/);
 }finally{await fixtureValue.cleanup();}
});

test('compiler rejects a tampered stored source fact hash',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await mutateDatabase(fixtureValue.file,db=>{
   db.exec('DROP TRIGGER verified_spelling_evidence_immutable_update; DROP TRIGGER verified_field_evidence_immutable_update;');
   const row=db.prepare('SELECT evidence_id,metadata_json FROM evidence_records ORDER BY evidence_id LIMIT 1').get();
   const metadata=JSON.parse(row.metadata_json);metadata.sourceFactSha256='0'.repeat(64);
   db.prepare('UPDATE evidence_records SET metadata_json=? WHERE evidence_id=?').run(JSON.stringify(metadata),row.evidence_id);
  });
  await assert.rejects(compile(fixtureValue,plan),/Master enrichment verifier failed/);
 }finally{await fixtureValue.cleanup();}
});

test('compiler rejects a tampered reference lookup row',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await mutateDatabase(fixtureValue.file,db=>{
   db.prepare('UPDATE reference_lookup_cache SET reference_url=? WHERE lookup_id=(SELECT lookup_id FROM reference_lookup_cache ORDER BY lookup_id LIMIT 1)')
    .run('https://example.invalid/tampered-source');
  });
  await assert.rejects(compile(fixtureValue,plan),/Master enrichment verifier failed/);
 }finally{await fixtureValue.cleanup();}
});

test('compiler refuses evidence explicitly relabeled as a fixture',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await mutateDatabase(fixtureValue.file,db=>{
   db.exec('DROP TRIGGER verified_spelling_evidence_immutable_update; DROP TRIGGER verified_field_evidence_immutable_update;');
   const row=db.prepare('SELECT evidence_id,metadata_json FROM evidence_records ORDER BY evidence_id LIMIT 1').get();
   const metadata=JSON.parse(row.metadata_json);metadata.sourceRevision=`fixture:evidence[${row.evidence_id}]`;
   metadata.license='CC0-1.0';metadata.sha256=reviewedSourceFactSha256(metadata.sourceFact);
   db.prepare('UPDATE evidence_records SET metadata_json=? WHERE evidence_id=?').run(JSON.stringify(metadata),row.evidence_id);
  });
  await assert.rejects(compile(fixtureValue,plan),/Fixture evidence cannot compile/);
 }finally{await fixtureValue.cleanup();}
});

test('compiler rejects missing and extra policy rows',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  const missing=path.join(fixtureValue.directory,'missing.sqlite');await cloneDatabase(fixtureValue.file,missing);
  await mutateDatabase(missing,db=>{
   db.exec('DROP TRIGGER verified_spelling_policy_immutable_delete;');
   const row=db.prepare("SELECT policy_id FROM spelling_policies WHERE runtime_policy='WARN' ORDER BY policy_id LIMIT 1").get();
   db.prepare('DELETE FROM spelling_policies WHERE policy_id=?').run(row.policy_id);
  });
  await assert.rejects(compile({...fixtureValue,file:missing},plan,path.join(fixtureValue.directory,'missing-output')),/Expected exactly 26 approved spelling policies; got 25/);

  const extra=path.join(fixtureValue.directory,'extra.sqlite');await cloneDatabase(fixtureValue.file,extra);
  await mutateDatabase(extra,db=>{
   db.prepare('INSERT INTO spelling_policies VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run('unapproved-extra','unapproved-extra','DE','CURRENT_STANDARD','REVIEW','UNVERIFIED','C','[]','[]','{}','2026-10-07T00:00:00.000Z');
  });
  await assert.rejects(compile({...fixtureValue,file:extra},plan,path.join(fixtureValue.directory,'extra-output')),/Expected exactly 26 approved spelling policies; got 27/);
 }finally{await fixtureValue.cleanup();}
});

test('artifact validator enforces version, row-count and byte caps',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await compile(fixtureValue,plan);
  const original=path.join(fixtureValue.directory,'artifact');
  const versionPath=path.join(fixtureValue.directory,'version-copy');await fs.cp(original,versionPath,{recursive:true});
  const versionManifest=JSON.parse(await fs.readFile(path.join(versionPath,'manifest.json'),'utf8'));
  versionManifest.artifactVersion='2026-10-08-v1';
  await fs.writeFile(path.join(versionPath,'manifest.json'),`${JSON.stringify(versionManifest,null,2)}\n`);
  await assert.rejects(verifySpellingPolicyArtifactDirectory(versionPath),/Unsupported or unpinned spelling-policy artifact manifest/);

  const countPath=path.join(fixtureValue.directory,'count-copy');await fs.cp(original,countPath,{recursive:true});
  const countPolicyFile=path.join(countPath,'policies.json'),countManifestFile=path.join(countPath,'manifest.json');
  const countPayload=JSON.parse(await fs.readFile(countPolicyFile,'utf8'));countPayload.policies.push(countPayload.policies[0]);
  const countBytes=Buffer.from(`${JSON.stringify(countPayload,null,2)}\n`,'utf8');await fs.writeFile(countPolicyFile,countBytes);
  const countManifest=JSON.parse(await fs.readFile(countManifestFile,'utf8'));
  const countEntry=countManifest.files.find(file=>file.file==='policies.json');countEntry.bytes=countBytes.byteLength;countEntry.sha256=hash(countBytes);
  countManifest.policyCount=27;countManifest.payloadBytes=countBytes.byteLength+countManifest.files.find(file=>file.file==='source-notice.txt').bytes;
  await fs.writeFile(countManifestFile,`${JSON.stringify(countManifest,null,2)}\n`);
  await assert.rejects(verifySpellingPolicyArtifactDirectory(countPath),/count exceeds its exact version cap/);

  const bytesPath=path.join(fixtureValue.directory,'bytes-copy');await fs.cp(original,bytesPath,{recursive:true});
  const noticeFile=path.join(bytesPath,'source-notice.txt'),bytesManifestFile=path.join(bytesPath,'manifest.json');
  const noticeBytes=Buffer.concat([await fs.readFile(noticeFile),Buffer.alloc(SPELLING_POLICY_ARTIFACT_LIMITS.maxNoticeBytes+1,0x20)]);
  await fs.writeFile(noticeFile,noticeBytes);
  const bytesManifest=JSON.parse(await fs.readFile(bytesManifestFile,'utf8'));
  const noticeEntry=bytesManifest.files.find(file=>file.file==='source-notice.txt');noticeEntry.bytes=noticeBytes.byteLength;noticeEntry.sha256=hash(noticeBytes);
  bytesManifest.payloadBytes=noticeBytes.byteLength+bytesManifest.files.find(file=>file.file==='policies.json').bytes;
  await fs.writeFile(bytesManifestFile,`${JSON.stringify(bytesManifest,null,2)}\n`);
  await assert.rejects(verifySpellingPolicyArtifactDirectory(bytesPath),/exceeds its byte cap/);
 }finally{await fixtureValue.cleanup();}
});

test('artifact validator rejects a source index row no policy references',async()=>{
 const plan=await pinnedPlan(),fixtureValue=await fixture(plan);
 try{
  await compile(fixtureValue,plan);
  const directory=path.join(fixtureValue.directory,'unused-source-copy');
  await fs.cp(path.join(fixtureValue.directory,'artifact'),directory,{recursive:true});
  const policiesPath=path.join(directory,'policies.json'),manifestPath=path.join(directory,'manifest.json');
  const payload=JSON.parse(await fs.readFile(policiesPath,'utf8'));
  const usage=new Map();
  for(const policy of payload.policies)for(const sourceId of policy.sourceIds)usage.set(sourceId,(usage.get(sourceId)??0)+1);
  const displacedSource=payload.sources.find(source=>usage.has(source.sourceFactId));
  const replacementSource=payload.sources.find(source=>source.sourceFactId!==displacedSource?.sourceFactId);
  assert.ok(displacedSource,'fixture must have a referenced source fact to displace');
  assert.ok(replacementSource,'fixture must have another valid indexed source fact');
  const sourceById=new Map(payload.sources.map(source=>[source.sourceFactId,source]));
  let displacedPolicyCount=0;
  for(const policy of payload.policies){
   if(!policy.sourceIds.includes(displacedSource.sourceFactId))continue;
   displacedPolicyCount++;
   policy.sourceIds=[...new Set(policy.sourceIds.map(sourceId=>sourceId===displacedSource.sourceFactId?replacementSource.sourceFactId:sourceId))].sort();
   policy.sourceFactHashes=Object.fromEntries(policy.sourceIds.map(sourceId=>[sourceId,sourceById.get(sourceId).sourceFactSha256]));
   policy.lookupIds=[...new Set(policy.sourceIds.map(sourceId=>sourceById.get(sourceId).sourceLookupId))].sort();
  }
  assert.ok(displacedPolicyCount>0,'at least one policy must reference the displaced fact');

  const policyBytes=Buffer.from(`${JSON.stringify(payload,null,2)}\n`,'utf8');
  await fs.writeFile(policiesPath,policyBytes);
  const manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));
  const policyFile=manifest.files.find(file=>file.file==='policies.json');
  policyFile.bytes=policyBytes.byteLength;policyFile.sha256=hash(policyBytes);
  manifest.payloadBytes=policyBytes.byteLength+manifest.files.find(file=>file.file==='source-notice.txt').bytes;
  await fs.writeFile(manifestPath,`${JSON.stringify(manifest,null,2)}\n`,'utf8');

  await assert.rejects(verifySpellingPolicyArtifactDirectory(directory),/unreferenced or missing policy source rows/);
 }finally{await fixtureValue.cleanup();}
});
