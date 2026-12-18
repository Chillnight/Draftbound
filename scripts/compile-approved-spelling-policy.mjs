import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {bindApprovedImportPlan,createApprovedSpellingImportPlan} from '../lexicon/development/enrichment-import-plan.mjs';
import {reviewedSourceFactSha256} from '../lexicon/storage/evidence-policy.mjs';
import {assertStorageDatabase,configureLexiconDatabase} from '../lexicon/storage/store.mjs';
import {verifyEnrichmentData} from '../lexicon/storage/enrichment-verify.mjs';

export const SPELLING_POLICY_ARTIFACT_VERSION='2026-10-07-v1';
export const SPELLING_POLICY_ARTIFACT_LIMITS=Object.freeze({
 maxPolicies:26,maxSources:11,maxPoliciesBytes:65536,maxNoticeBytes:16384,maxManifestBytes:16384,maxTotalBytes:98304
});

const EXPECTED_APPROVAL_SHA256='e9d98551ac003ecc6a413aaa88dd2430781294c97a9a504b37881565a9126884';
const EXPECTED_MANIFEST_ID='enrichment-spelling-policy-approval-20261006-v1';
const EXPECTED_SCHEMA_VERSION=7;
const OUTPUT_FILES=Object.freeze(['policies.json','source-notice.txt']);
const SOURCE_NOTICE='Provider references and attribution are retained for source audit. Provider-page reuse licensing was not assessed; this notice does not grant rights to provider material. No provider article text, definitions, examples, or PDFs are included.';
const hash=value=>createHash('sha256').update(value).digest('hex');
const jsonBytes=value=>Buffer.from(`${JSON.stringify(value,null,2)}\n`,'utf8');
const shaPattern=/^[a-f0-9]{64}$/u;

function canonical(value){
 if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
 if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
 return JSON.stringify(value);
}
function same(left,right){return canonical(left)===canonical(right);}
function assertSha(value,label){if(typeof value!=='string'||!shaPattern.test(value.toLowerCase()))throw new Error(`Invalid ${label} SHA-256`);return value.toLowerCase();}
function insideWorkspace(value,label,root){
 if(typeof value!=='string'||!value.trim())throw new Error(`Missing ${label} path`);
 const absolute=path.isAbsolute(value)?path.resolve(value):path.resolve(root,value);
 const prefix=root.endsWith(path.sep)?root:`${root}${path.sep}`;
 if(absolute===root||!absolute.startsWith(prefix))throw new Error(`${label} path must stay inside the workspace`);
 return absolute;
}
async function hashFile(file){
 const digest=createHash('sha256');
 for await(const chunk of createReadStream(file))digest.update(chunk);
 return digest.digest('hex');
}
async function readManifestInputs(manifestPath,root){
 const manifestBytes=await fs.readFile(manifestPath);
 const manifest=JSON.parse(manifestBytes.toString('utf8'));
 const artifactBytesByPath=new Map();
 for(const artifact of manifest.inputArtifacts??[]){
  const file=insideWorkspace(artifact.path,'approval input artifact',root);
  artifactBytesByPath.set(artifact.path,await fs.readFile(file));
 }
 return {manifestBytes,manifest,artifactBytesByPath};
}
async function acquireReadLock(database){
 const lockPath=`${database}.lock`,token=randomUUID();
 const handle=await fs.open(lockPath,'wx');
 try{await handle.writeFile(JSON.stringify({pid:process.pid,token,operation:'offline-spelling-policy-compile'}));await handle.sync();}
 catch(error){await handle.close();await fs.unlink(lockPath).catch(()=>{});throw error;}
 return async()=>{
  await handle.close();
  const saved=JSON.parse(await fs.readFile(lockPath,'utf8').catch(()=>'{"token":""}'));
  if(saved.token===token)await fs.unlink(lockPath).catch(()=>{});
 };
}
function assertIntegrity(db){
 const integrity=db.prepare('PRAGMA integrity_check').all().map(row=>row.integrity_check);
 if(integrity.length!==1||integrity[0]!=='ok')throw new Error('Master failed SQLite integrity_check');
 if(db.prepare('PRAGMA foreign_key_check').all().length!==0)throw new Error('Master has foreign-key violations');
 if(db.prepare('PRAGMA user_version').get().user_version!==EXPECTED_SCHEMA_VERSION)throw new Error('Spelling-policy compiler requires schema 7');
}
function rowsEqual(actual,expected,label){if(!same(actual,expected))throw new Error(`${label} differs from the pinned approval/import`);}
function parseJson(text,label){try{return JSON.parse(text);}catch{throw new Error(`Invalid ${label} JSON in master`);}}
function buildSourceNotice(sources){
 return Buffer.from(`${SOURCE_NOTICE}\n\nSource references and attribution for the exact imported facts:\n${sources.map(source=>
  `${source.provider} | ${source.sourceFactId} | ${source.url} | retrieved ${source.retrieved} | ${source.attribution} | source fact SHA-256 ${source.sourceFactSha256}\n`).join('')}`,'utf8');
}

function assertNoFixtureSource(metadata,sourceId){
 const revision=String(metadata.sourceRevision??metadata.revision??metadata.retrieved??'');
 if(revision.startsWith('fixture:')||/TEST-FIXTURE/iu.test(String(metadata.license??'')))throw new Error(`Fixture evidence cannot compile: ${sourceId}`);
}

function buildSourceIndex(db,plan,bound,artifactHashes){
 const sourceIds=[...new Set(plan.policies.flatMap(policy=>policy.sourceIds))].sort();
 const lookupsById=new Map(bound.checks.map(check=>[check.id,check]));
 const artifactHashByPath=new Map(artifactHashes.map(artifact=>[artifact.path,artifact.sha256]));
 const result=[];
 for(const sourceFactId of sourceIds){
  const saved=db.prepare('SELECT evidence_id,reference,metadata_json FROM evidence_records WHERE evidence_id=?').get(sourceFactId);
  if(!saved)throw new Error(`Approved spelling source evidence is missing: ${sourceFactId}`);
  const metadata=parseJson(saved.metadata_json,`evidence metadata ${sourceFactId}`);
  assertNoFixtureSource(metadata,sourceFactId);
  const observation=metadata.sourceObservation,fact=observation?.fact;
  if(metadata.referenceOnly!==true||metadata.maxConfidence!=='B'||!observation||!fact)throw new Error(`Approved spelling source is not a bounded reference observation: ${sourceFactId}`);
  const sourceFactSha256=assertSha(metadata.sourceFactSha256,`source fact ${sourceFactId}`);
  if(reviewedSourceFactSha256(fact)!==sourceFactSha256||fact.id!==sourceFactId||observation.factId!==sourceFactId)throw new Error(`Source fact hash or identity differs: ${sourceFactId}`);
  if(observation.sourceLookupId!==(fact.sourceLookupId??fact.sourceId))throw new Error(`Source lookup identity differs: ${sourceFactId}`);
  const inputArtifactSha256=artifactHashByPath.get(observation.inputArtifact);
  if(!inputArtifactSha256||observation.inputArtifactSha256!==inputArtifactSha256)throw new Error(`Source input artifact pin differs: ${sourceFactId}`);
  if(typeof fact.sourceURL!=='string'||typeof fact.retrieved!=='string')throw new Error(`Source reference metadata is incomplete: ${sourceFactId}`);
  const expectedLookup=lookupsById.get(observation.sourceLookupId);
  if(!expectedLookup||expectedLookup.reference!==fact.sourceURL)throw new Error(`Source fact is not bound to an approved lookup: ${sourceFactId}`);
  const lookup=db.prepare('SELECT lookup_id,reference_source,reference_url,retrieved_at,result,lookup_json FROM reference_lookup_cache WHERE lookup_id=?').get(observation.sourceLookupId);
  if(!lookup||lookup.reference_url!==fact.sourceURL||lookup.result!=='CONFIRMED'||!same(parseJson(lookup.lookup_json,`lookup ${lookup.lookup_id}`),expectedLookup))throw new Error(`Source lookup differs from the pinned input: ${observation.sourceLookupId}`);
  const attribution=typeof fact.attribution==='string'&&fact.attribution.trim()?fact.attribution:metadata.attribution;
  if(typeof attribution!=='string'||!attribution.trim())throw new Error(`Source attribution is missing: ${sourceFactId}`);
  result.push({sourceFactId,sourceFactSha256,sourceLookupId:observation.sourceLookupId,
   provider:lookup.reference_source,url:fact.sourceURL,retrieved:fact.retrieved,attribution,
   referenceOnly:true,inputArtifact:observation.inputArtifact,inputArtifactSha256,
   reuseLicenseStatus:fact.reuseLicenseStatus??'NOT_ASSESSED'});
 }
 if(sourceIds.length!==11)throw new Error(`Expected exactly 11 approved source facts; got ${sourceIds.length}`);
 return result;
}

function assertCandidateAndAssertionLineage(db,plan,bound,candidateImport){
 if(!Array.isArray(candidateImport.mappings)||candidateImport.mappings.length!==10||candidateImport.inserted!==10||candidateImport.duplicates!==0)throw new Error('Spelling candidate import mapping is not the exact ten-row batch');
 const mappedIds=candidateImport.mappings.map(row=>row.id);
 if(new Set(mappedIds).size!==10)throw new Error('Spelling candidate mapping is not one-to-one');
 for(let index=0;index<plan.candidateBatch.candidates.length;index++){
  const proposal=plan.candidateBatch.candidates[index],mapping=candidateImport.mappings[index];
  if(mapping.original!==proposal.surface||mapping.duplicate===true)throw new Error('Spelling candidate mapping differs from exact proposal order');
  const candidate=db.prepare('SELECT surface_text,proposed_pos,confidence,verified,review_status FROM candidates WHERE candidate_id=?').get(mapping.id);
  if(!candidate||candidate.surface_text!==proposal.surface||candidate.proposed_pos!=='unknown'||candidate.confidence!=='C'||candidate.verified!==0||candidate.review_status!=='candidate')throw new Error(`Spelling candidate is not preserved as C: ${mapping.id}`);
 }
 if(bound.assertions.length!==31||plan.aiAssertions.length!==20||plan.fieldAssertions.length!==11)throw new Error('Spelling assertion inventory differs from the pinned plan');
 for(const assertion of bound.assertions){
  const saved=db.prepare('SELECT assertion_json,confidence,verification_state,origin_type FROM lexical_field_assertions WHERE assertion_id=?').get(assertion.id);
  if(!saved||!same(parseJson(saved.assertion_json,`assertion ${assertion.id}`),assertion)||saved.origin_type!==assertion.origin)throw new Error(`Imported spelling assertion differs: ${assertion.id}`);
  const isAi=assertion.origin==='AI_CANDIDATE';
  if(isAi?(saved.confidence!=='C'||saved.verification_state!=='UNVERIFIED'):(saved.confidence!=='B'||saved.verification_state!=='VERIFIED'))throw new Error(`Spelling assertion approval state differs: ${assertion.id}`);
 }
}

function sourceFactHashMap(policy){
 const sourceIds=[...policy.sourceIds].sort(),hashIds=Object.keys(policy.sourceFactHashes??{}).sort();
 if(!same(sourceIds,hashIds))throw new Error(`Policy source fact hashes differ from evidence IDs: ${policy.id}`);
 return policy.sourceFactHashes;
}

function buildPolicyRows(db,plan){
 const savedRows=db.prepare('SELECT policy_id,policy_json FROM spelling_policies ORDER BY policy_id').all();
 if(savedRows.length!==SPELLING_POLICY_ARTIFACT_LIMITS.maxPolicies)throw new Error(`Expected exactly 26 approved spelling policies; got ${savedRows.length}`);
 if(plan.policies.length!==SPELLING_POLICY_ARTIFACT_LIMITS.maxPolicies)throw new Error('Pinned manifest does not contain exactly 26 spelling policies');
 const approvedById=new Map(plan.policies.map(policy=>[policy.id,policy]));
 const mirrors=db.prepare('SELECT misspelling_id,misspelling_nfc,region,canonical_surface,status FROM known_misspellings ORDER BY misspelling_id').all();
 const expectedMirrors=plan.policies.filter(policy=>policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING');
 if(mirrors.length!==expectedMirrors.length||mirrors.length!==18)throw new Error('Known-misspelling mirror is not exactly the 18 approved forbidden rows');
 const mirrorById=new Map(mirrors.map(row=>[row.misspelling_id,row]));
 const output=[];
 for(const row of savedRows){
  const policy=parseJson(row.policy_json,`spelling policy ${row.policy_id}`),approved=approvedById.get(row.policy_id);
  if(!approved)throw new Error(`Unapproved spelling policy is present: ${row.policy_id}`);
  rowsEqual(policy,approved,`Spelling policy ${row.policy_id}`);
  if(policy.id!==row.policy_id||policy.confidence!=='B'||policy.verificationState!=='VERIFIED'||policy.regions?.length!==1||policy.regions[0]!==policy.region||
    policy.surfaceScope?.exactSurface!==policy.surface||policy.surfaceScope?.scopeMeaning!=='exact source-observed spelling item')throw new Error(`Spelling policy scope/state is not exact: ${row.policy_id}`);
  sourceFactHashMap(policy);
  const mirror=mirrorById.get(policy.id);
  if(policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING'){
   if(!mirror||mirror.misspelling_nfc!==policy.surface||mirror.region!==policy.region||mirror.canonical_surface!==policy.targets[0]||mirror.status!=='reviewed')throw new Error(`Known-misspelling mirror differs: ${policy.id}`);
  }else if(mirror)throw new Error(`Non-forbidden spelling policy has a misspelling mirror: ${policy.id}`);
  const {originalCandidateId,originalAiAssertionIds,originalAiClaims,originalAiLinkage,notes,...runtimeFields}=policy;
  if(Object.hasOwn(runtimeFields,'candidateId')||Object.hasOwn(runtimeFields,'sourceFact'))throw new Error('C candidate/source body must not enter the runtime artifact');
  output.push({...runtimeFields,databasePolicyJsonSha256:hash(Buffer.from(row.policy_json,'utf8'))});
 }
 const forbidden=output.filter(row=>row.status==='KNOWN_MISSPELLING'&&row.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING');
 const historical=output.filter(row=>row.status==='FORMER_STANDARD'&&row.runtimePolicy==='WARN');
 if(forbidden.length!==18||historical.length!==8||output.some(row=>row.surface==='Interresse'))throw new Error('Spelling policy classifications differ from the exact Root-approved set');
 return output;
}

function buildArtifactPayload({plan,policyRows,sources,importMetadataSha256}){
 const payload={schemaVersion:1,policySetId:plan.manifest.manifestId,policySetVersion:SPELLING_POLICY_ARTIFACT_VERSION,
  sourceApproval:{manifestId:plan.manifest.manifestId,manifestSha256:plan.manifestSha256,importMetadataSha256},
  policies:policyRows,sources,sourceNotice:SOURCE_NOTICE};
 return payload;
}

function assertArtifactObject(payload,manifest){
 if(payload.schemaVersion!==1||payload.policySetId!==EXPECTED_MANIFEST_ID||payload.policySetVersion!==SPELLING_POLICY_ARTIFACT_VERSION||
  payload.sourceApproval?.manifestId!==EXPECTED_MANIFEST_ID||payload.sourceApproval?.manifestSha256!==EXPECTED_APPROVAL_SHA256||
  payload.sourceApproval?.importMetadataSha256!==manifest.approvedImport.importMetadataSha256||payload.sourceNotice!==SOURCE_NOTICE)
  throw new Error('Unsupported spelling-policy artifact identity or version');
 if(!Array.isArray(payload.policies)||payload.policies.length!==SPELLING_POLICY_ARTIFACT_LIMITS.maxPolicies||
  manifest.policyCount!==SPELLING_POLICY_ARTIFACT_LIMITS.maxPolicies||payload.policies.length>manifest.limits?.maxPolicies)throw new Error('Spelling-policy artifact count exceeds its exact version cap');
 if(!Array.isArray(payload.sources)||payload.sources.length!==SPELLING_POLICY_ARTIFACT_LIMITS.maxSources||
  manifest.sourceCount!==SPELLING_POLICY_ARTIFACT_LIMITS.maxSources||payload.sources.length>manifest.limits?.maxSources)throw new Error('Spelling-policy source count exceeds its exact version cap');
 const ids=new Set(),sourceIds=new Set(payload.sources.map(source=>source.sourceFactId)),referencedSourceIds=new Set();
 const sourceById=new Map(payload.sources.map(source=>[source.sourceFactId,source]));
 const surfaceRegions=new Set();
 let forbidden=0,historical=0;
 for(const policy of payload.policies){
  if(!policy||typeof policy.id!=='string'||ids.has(policy.id))throw new Error('Duplicate/malformed policy id in artifact');
  ids.add(policy.id);
  const surfaceRegion=`${policy.surface}\0${policy.region}`;
  if(surfaceRegions.has(surfaceRegion))throw new Error(`Duplicate exact surface/region policy: ${policy.id}`);
  surfaceRegions.add(surfaceRegion);
  if(policy.confidence!=='B'||policy.verificationState!=='VERIFIED'||!['AT','DE','CH'].includes(policy.region)||
   policy.surfaceScope?.exactSurface!==policy.surface||policy.surfaceScope?.scopeMeaning!=='exact source-observed spelling item'||
   !Array.isArray(policy.targets)||policy.targets.length!==1||!Array.isArray(policy.sourceIds)||!Array.isArray(policy.lookupIds))throw new Error(`Invalid exact-scope policy row: ${policy.id}`);
  if(['candidateId','originalCandidateId','originalAiAssertionIds','originalAiClaims','originalAiLinkage','sourceFact','sourceArtifact','candidateBatch'].some(key=>Object.hasOwn(policy,key)))throw new Error('C candidate lineage/source body must be excluded from runtime rows');
  const hashes=policy.sourceFactHashes;
  if(!hashes||!same([...policy.sourceIds].sort(),Object.keys(hashes).sort())||policy.sourceIds.some(id=>!sourceIds.has(id)||hashes[id]!==sourceById.get(id)?.sourceFactSha256))throw new Error(`Policy source hashes are incomplete: ${policy.id}`);
  for(const sourceId of policy.sourceIds)referencedSourceIds.add(sourceId);
  const sourceLookups=[...new Set(policy.sourceIds.map(id=>sourceById.get(id).sourceLookupId))].sort();
  if(!same(sourceLookups,[...new Set(policy.lookupIds)].sort()))throw new Error(`Policy lookup references differ from source facts: ${policy.id}`);
  if(policy.status==='KNOWN_MISSPELLING'&&policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING')forbidden++;
  else if(policy.status==='FORMER_STANDARD'&&policy.runtimePolicy==='WARN')historical++;
  else throw new Error(`Unsupported policy semantics: ${policy.id}`);
 }
 if(forbidden!==18||historical!==8||payload.policies.some(row=>row.surface==='Interresse'))throw new Error('Unexpected spelling policy row or status');
 const sourceIdSet=new Set();
 for(const source of payload.sources){
  if(!source||typeof source.sourceFactId!=='string'||sourceIdSet.has(source.sourceFactId)||!sourceIds.has(source.sourceFactId)||
   typeof source.sourceLookupId!=='string'||source.referenceOnly!==true||source.provider!=='DUDEN'||typeof source.url!=='string'||typeof source.retrieved!=='string'||typeof source.attribution!=='string'||
   !shaPattern.test(source.sourceFactSha256??'')||!shaPattern.test(source.inputArtifactSha256??''))throw new Error('Invalid approved spelling source index');
  sourceIdSet.add(source.sourceFactId);
 }
 if(sourceIdSet.size!==sourceIds.size)throw new Error('Source index contains unused or missing rows');
 if(!same([...referencedSourceIds].sort(),[...sourceIdSet].sort()))throw new Error('Source index contains unreferenced or missing policy source rows');
}

export async function verifySpellingPolicyArtifactDirectory(directory){
 const entries=(await fs.readdir(directory,{withFileTypes:true})).map(entry=>{
  if(!entry.isFile())throw new Error('Spelling-policy artifact directory may contain only regular files');
  return entry.name;
 }).sort();
 if(!same(entries,['manifest.json',...OUTPUT_FILES].sort()))throw new Error('Spelling-policy artifact directory contains missing or unapproved files');
 const manifestBytes=await fs.readFile(path.join(directory,'manifest.json'));
 const manifest=parseJson(manifestBytes.toString('utf8'),'spelling-policy artifact manifest');
 if(manifest.schemaVersion!==1||manifest.artifactType!=='draftbound.spelling-policy'||manifest.artifactVersion!==SPELLING_POLICY_ARTIFACT_VERSION||
  manifest.policySetId!==EXPECTED_MANIFEST_ID||
  manifest.approvedImport?.manifestId!==EXPECTED_MANIFEST_ID||manifest.approvedImport?.manifestSha256!==EXPECTED_APPROVAL_SHA256||
  !shaPattern.test(manifest.approvedImport?.importMetadataSha256??'')||!shaPattern.test(manifest.sourceMasterSha256??'')||
  manifest.approvedImport?.acceptedLexicalRecords!==0||manifest.approvedImport?.runtimeEligiblePromotions!==0||
  !Array.isArray(manifest.approvedImport?.inputArtifactHashes)||manifest.approvedImport.inputArtifactHashes.length!==4||
  manifest.approvedImport.inputArtifactHashes.some(item=>!item||typeof item.path!=='string'||!shaPattern.test(item.sha256??''))||
  new Set(manifest.approvedImport.inputArtifactHashes.map(item=>item.path)).size!==4)throw new Error('Unsupported or unpinned spelling-policy artifact manifest');
 if(!same(manifest.limits,SPELLING_POLICY_ARTIFACT_LIMITS)||!Array.isArray(manifest.files)||manifest.files.length!==OUTPUT_FILES.length||
  !same(manifest.files.map(file=>file.file).sort(),[...OUTPUT_FILES].sort()))throw new Error('Spelling-policy artifact file set or caps differ');
 if(manifestBytes.byteLength>manifest.limits.maxManifestBytes)throw new Error('Spelling-policy artifact manifest exceeds its byte cap');
 const fileBytes=new Map();
 for(const file of manifest.files){
  if(!Number.isInteger(file.bytes)||file.bytes<1||!shaPattern.test(file.sha256??''))throw new Error(`Invalid artifact file pin: ${file.file}`);
  const bytes=await fs.readFile(path.join(directory,file.file));
  if(bytes.byteLength!==file.bytes||hash(bytes)!==file.sha256)throw new Error(`Spelling-policy artifact file hash/size mismatch: ${file.file}`);
  const max=file.file==='policies.json'?manifest.limits.maxPoliciesBytes:manifest.limits.maxNoticeBytes;
  if(bytes.byteLength>max)throw new Error(`Spelling-policy artifact file exceeds its byte cap: ${file.file}`);
  fileBytes.set(file.file,bytes);
 }
 const total=[...fileBytes.values()].reduce((sum,bytes)=>sum+bytes.byteLength,0);
 const artifactBytes=total+manifestBytes.byteLength;
 if(artifactBytes>manifest.limits.maxTotalBytes||manifest.payloadBytes!==total)throw new Error('Spelling-policy artifact exceeds its total byte cap');
 const payload=parseJson(fileBytes.get('policies.json').toString('utf8'),'spelling-policy artifact');
 assertArtifactObject(payload,manifest);
 const notice=fileBytes.get('source-notice.txt').toString('utf8');
 if(notice!==buildSourceNotice(payload.sources).toString('utf8'))throw new Error('Spelling-policy source notice differs from its source index or source-use boundary');
 return {ok:true,manifest,manifestSha256:hash(manifestBytes),policiesSha256:manifest.files.find(file=>file.file==='policies.json').sha256,
  noticeSha256:manifest.files.find(file=>file.file==='source-notice.txt').sha256,payloadBytes:total,totalBytes:artifactBytes,
  policyCount:payload.policies.length,sourceCount:payload.sources.length};
}

export async function compileApprovedSpellingPolicyArtifact({database=path.resolve('lexicon/generated/frami-master.sqlite'),
 approvalManifestPath=path.resolve('lexicon/review/enrichment-spelling-policy-approval-20261006-v1.json'),
 expectedApprovalSha256,expectedMasterSha256,output=path.resolve('lexicon/runtime/spelling-policy-v1')}={}){
 const root=path.resolve('.');
 const masterPath=insideWorkspace(database,'master database',root);
 const manifestPath=insideWorkspace(approvalManifestPath,'approval manifest',root);
 const outputPath=insideWorkspace(output,'artifact output',root);
 const approvalSha=assertSha(expectedApprovalSha256,'approval manifest');
 const masterShaExpected=assertSha(expectedMasterSha256,'master baseline');
 if(approvalSha!==EXPECTED_APPROVAL_SHA256)throw new Error('Unexpected spelling approval SHA-256');
 const {manifestBytes,manifest,artifactBytesByPath}=await readManifestInputs(manifestPath,root);
 const plan=createApprovedSpellingImportPlan({manifestBytes,expectedApprovalSha256:approvalSha,artifactBytesByPath});
 if(plan.manifest.manifestId!==EXPECTED_MANIFEST_ID||plan.policies.length!==26||plan.fieldAssertions.length!==11||plan.aiAssertions.length!==20)throw new Error('Pinned spelling approval plan inventory differs');

 const releaseLock=await acquireReadLock(masterPath);let db,stagePath;
 try{
  const actualMasterSha=await hashFile(masterPath);
  if(actualMasterSha!==masterShaExpected)throw new Error('Master database SHA-256 differs from the explicitly supplied baseline');
  if(await fs.stat(outputPath).then(()=>true,()=>false))throw new Error('Spelling-policy artifact output already exists; refusing to overwrite');
  db=new DatabaseSync(masterPath,{readOnly:true});
  configureLexiconDatabase(db,{writable:false});assertStorageDatabase(db);db.exec('BEGIN');
  assertIntegrity(db);
  const policyRowCount=db.prepare('SELECT COUNT(*) AS count FROM spelling_policies').get().count;
  if(policyRowCount!==SPELLING_POLICY_ARTIFACT_LIMITS.maxPolicies)throw new Error(`Expected exactly 26 approved spelling policies; got ${policyRowCount}`);
  const verification=verifyEnrichmentData(db);
  if(!verification.ok)throw new Error(`Master enrichment verifier failed: ${JSON.stringify(verification.errors.slice(0,5))}`);
  const importRow=db.prepare("SELECT value_json,created_at FROM build_metadata WHERE build_id=? AND key='approved-enrichment-import'").get(EXPECTED_MANIFEST_ID);
  if(!importRow)throw new Error('Approved spelling import metadata is missing');
  const imported=parseJson(importRow.value_json,'approved spelling import metadata');
  const importMetadataSha256=hash(Buffer.from(importRow.value_json,'utf8'));
  if(imported.manifestId!==EXPECTED_MANIFEST_ID||imported.manifestSha256!==approvalSha||imported.acceptedLexicalRecords!==0||imported.runtimeEligiblePromotions!==0||
   imported.lookups?.inserted!==11||imported.assertions?.inserted!==31||imported.policies?.inserted!==26)throw new Error('Approved spelling import metadata differs from the pinned zero-promotion import');
  rowsEqual(imported.artifactHashes,plan.artifactHashes,'Approved spelling input artifact hashes');
  const candidateRow=db.prepare("SELECT value_json FROM build_metadata WHERE build_id=? AND key='candidate-import'").get(plan.candidateBatch.batchId);
  if(!candidateRow)throw new Error('Spelling candidate import mapping metadata is missing');
  const candidateImport=parseJson(candidateRow.value_json,'spelling candidate import metadata');
  const bound=bindApprovedImportPlan(plan,candidateImport);
  assertCandidateAndAssertionLineage(db,plan,bound,candidateImport);
  const policies=buildPolicyRows(db,plan);
  const sources=buildSourceIndex(db,plan,bound,plan.artifactHashes);
  const payload=buildArtifactPayload({plan,policyRows:policies,sources,importMetadataSha256});
  const policyBytes=jsonBytes(payload);
  const notice=buildSourceNotice(sources);
  if(policyBytes.byteLength>SPELLING_POLICY_ARTIFACT_LIMITS.maxPoliciesBytes||notice.byteLength>SPELLING_POLICY_ARTIFACT_LIMITS.maxNoticeBytes||
   policyBytes.byteLength+notice.byteLength>SPELLING_POLICY_ARTIFACT_LIMITS.maxTotalBytes)throw new Error('Spelling-policy artifact exceeds its byte caps');
  const manifestOut={schemaVersion:1,artifactType:'draftbound.spelling-policy',artifactVersion:SPELLING_POLICY_ARTIFACT_VERSION,
   policySetId:EXPECTED_MANIFEST_ID,policyCount:policies.length,sourceCount:sources.length,payloadBytes:policyBytes.byteLength+notice.byteLength,
   approvedImport:{manifestId:EXPECTED_MANIFEST_ID,manifestSha256:approvalSha,importMetadataSha256,
    importedAt:importRow.created_at,acceptedLexicalRecords:imported.acceptedLexicalRecords,runtimeEligiblePromotions:imported.runtimeEligiblePromotions,
    inputArtifactHashes:plan.artifactHashes},sourceMasterSha256:actualMasterSha,
   files:[{file:'policies.json',bytes:policyBytes.byteLength,sha256:hash(policyBytes)},
    {file:'source-notice.txt',bytes:notice.byteLength,sha256:hash(notice)}],limits:SPELLING_POLICY_ARTIFACT_LIMITS};
  const manifestOutBytes=jsonBytes(manifestOut);
  if(manifestOutBytes.byteLength>SPELLING_POLICY_ARTIFACT_LIMITS.maxManifestBytes||
   manifestOutBytes.byteLength+policyBytes.byteLength+notice.byteLength>SPELLING_POLICY_ARTIFACT_LIMITS.maxTotalBytes)throw new Error('Spelling-policy artifact manifest or total package exceeds its byte cap');
  await fs.mkdir(path.dirname(outputPath),{recursive:true});
  stagePath=await fs.mkdtemp(path.join(path.dirname(outputPath),`.${path.basename(outputPath)}-stage-`));
  await fs.writeFile(path.join(stagePath,'policies.json'),policyBytes,{flag:'wx'});
  await fs.writeFile(path.join(stagePath,'source-notice.txt'),notice,{flag:'wx'});
  await fs.writeFile(path.join(stagePath,'manifest.json'),manifestOutBytes,{flag:'wx'});
  const verified=await verifySpellingPolicyArtifactDirectory(stagePath);
  if(!verified.ok)throw new Error('Spelling-policy artifact failed its output verification');
  await fs.rename(stagePath,outputPath);stagePath=undefined;
  const final=await verifySpellingPolicyArtifactDirectory(outputPath);
  return {outputPath,manifestSha256:final.manifestSha256,policiesSha256:final.policiesSha256,noticeSha256:final.noticeSha256,
   sourceMasterSha256:actualMasterSha,importMetadataSha256,policyCount:final.policyCount,sourceCount:final.sourceCount,totalBytes:final.totalBytes,
   acceptedLexicalRecords:imported.acceptedLexicalRecords,runtimeEligiblePromotions:imported.runtimeEligiblePromotions};
 }finally{
  try{db?.exec('ROLLBACK');}catch{}
  db?.close();
  if(stagePath)await fs.rm(stagePath,{recursive:true,force:true});
  await releaseLock();
 }
}

function parseArgs(argv){
 const result={};
 for(let index=0;index<argv.length;index++){
  const key=argv[index];
  if(!['--master','--approval-manifest','--approval-sha256','--master-sha256','--output'].includes(key)||result[key])throw new Error(`Unexpected or duplicate argument: ${key}`);
  const value=argv[++index];if(!value||value.startsWith('--'))throw new Error(`Missing value for ${key}`);result[key]=value;
 }
 for(const key of ['--master','--approval-manifest','--approval-sha256','--master-sha256','--output'])if(!result[key])throw new Error(`${key} is required`);
 return result;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=parseArgs(process.argv.slice(2));
 const result=await compileApprovedSpellingPolicyArtifact({database:args['--master'],approvalManifestPath:args['--approval-manifest'],
  expectedApprovalSha256:args['--approval-sha256'],expectedMasterSha256:args['--master-sha256'],output:args['--output']});
 console.log(JSON.stringify(result,null,2));
}
