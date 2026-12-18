// Development-only writer. CLI/worker ownership, never app/renderer IPC.
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {assertStorageDatabase,configureLexiconDatabase,withTransaction} from '../storage/store.mjs';
import {validateLexiconRecord,isRuntimeEligible} from '../schema.mjs';
import {normalizeCandidate,COVERAGE_STATUSES} from '../coverage/classify.mjs';
import {assertReviewedSourceEvidence} from '../storage/evidence-policy.mjs';
import {createEnrichmentOperations} from './enrichment-store.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const serialize=value=>JSON.stringify(value);
const bounded=(value,name,max=2000)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw new TypeError('Invalid '+name);return value;};
export async function openDevelopmentMaster(file,{licensedSources=[]}={}){
 if(typeof file!=='string'||!path.isAbsolute(file))throw new TypeError('Absolute master path required');
 const stat=await fs.stat(file);if(!stat.isFile())throw new TypeError('Existing master file required');
 const registry=new Map();for(const source of licensedSources){
  bounded(source.reference,'source reference');
  const key=source.evidenceId===undefined?'reference:'+source.reference:'evidence:'+bounded(source.evidenceId,'evidence id',200);
  if(registry.has(key))throw Error('Duplicate approved source registry key');registry.set(key,source);
 }
 const lockPath=file+'.lock',token=randomUUID();let lock,db,closed=false;
 try{lock=await fs.open(lockPath,'wx');await lock.writeFile(serialize({pid:process.pid,token,operation:'development-review'}));await lock.sync();db=new DatabaseSync(file);configureLexiconDatabase(db);assertStorageDatabase(db);}catch(error){await lock?.close();if(lock)await fs.unlink(lockPath).catch(()=>{});db?.close();throw error;}
 const ensure=()=>{if(closed)throw Error('Master writer closed');};
 function evidence(source,now,confidence){
  const approved=registry.get('evidence:'+source.id)??registry.get('reference:'+source.reference);if(!approved)throw Error('Source has not passed license/provenance review: '+source.id);
  if(approved.referenceOnly&&source.kind!=='reference'&&approved.allowTargetedFactEvidence!==true)throw Error('Reference-only source cannot become a systematically ingested dictionary');
  if(!approved.referenceOnly&&!approved.license)throw Error('Redistributed source has no license');
  const metadata={...approved,sourceFact:source};
  assertReviewedSourceEvidence(source,metadata,{confidence});
  const previous=db.prepare('SELECT kind,strength,independence_group AS independenceGroup,reference,notes,metadata_json AS metadataJson FROM evidence_records WHERE evidence_id=?').get(source.id);
  const values={kind:source.kind,strength:source.strength,independenceGroup:source.independenceGroup??null,reference:source.reference,notes:source.notes??'',metadataJson:serialize(metadata)};
  if(previous){if(Object.keys(values).some(key=>previous[key]!==values[key]))throw Error('Evidence identity collision: '+source.id);return;}
  db.prepare('INSERT INTO evidence_records(evidence_id,kind,strength,independence_group,reference,notes,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)').run(source.id,values.kind,values.strength,values.independenceGroup,values.reference,values.notes,values.metadataJson,now);
 }
 function history(type,id,action,reviewer,notes,payload,now){const table=['official_document','field_assertion','spelling_policy'].includes(type)?'enrichment_review_history':'review_history';db.prepare(`INSERT INTO ${table}(target_type,target_id,action,reviewer,notes,payload_json,created_at) VALUES(?,?,?,?,?,?,?)`).run(type,id,action,reviewer,notes,serialize(payload),now);}
 return Object.freeze({
  ...createEnrichmentOperations(db,{ensure,evidence,history,registry}),
  importCandidateBatch(batch){
   ensure();bounded(batch.batchId,'batch id',200);bounded(batch.model,'model',200);if(!Array.isArray(batch.candidates)||batch.candidates.length>20000)throw Error('Invalid candidate batch');
   const origin=batch.provenanceKind??'ai-hypothesis';
   if(!['ai-hypothesis','source-extraction'].includes(origin))throw Error('Invalid candidate provenance kind');
   if(origin==='source-extraction'){
    const source=batch.sourceSnapshot;
    if(!source||typeof source.reference!=='string'||!source.reference.startsWith('https://')||
      !/^[a-f0-9]{64}$/u.test(source.sha256??'')||source.license!=='CC-BY-4.0'||
      source.licenseReference!=='https://creativecommons.org/licenses/by/4.0/'||
      typeof source.scope!=='string'||!source.scope.trim()||source.scope.length>2000||
      !/^[a-f0-9]{64}$/u.test(source.extractionSha256??'')||
      !Number.isInteger(source.wordlistPdfPages?.first)||!Number.isInteger(source.wordlistPdfPages?.last)||
      source.wordlistPdfPages.first<1||source.wordlistPdfPages.last<source.wordlistPdfPages.first||source.wordlistPdfPages.last>10000||
      typeof source.attribution!=='string'||!source.attribution.trim()||
      batch.lexicalApproval!==false||batch.runtimeEligible!==false)throw Error('Unreviewed candidate extraction provenance');
    for(const candidate of batch.candidates){
     if(candidate.pos!=='unknown'||candidate.gender!=null||!Array.isArray(candidate.forms??[])||(candidate.forms??[]).length||
       !Array.isArray(candidate.sourceLocations)||!candidate.sourceLocations.length||candidate.sourceLocations.length>256||
       candidate.sourceLocations.some(location=>!Number.isInteger(location.pdfPage)||
         location.pdfPage<source.wordlistPdfPages.first||location.pdfPage>source.wordlistPdfPages.last||
         ![1,2].includes(location.column)||!Number.isFinite(location.top)||location.top<0||location.top>2000||
         !Number.isFinite(location.left)||location.left<0||location.left>2000))
      throw Error('Source fragments require unknown POS, no morphology and bounded source locations');
    }
   }
   const payload=serialize(batch),digest=hash(payload),now=batch.createdAt??batch.createdAtISO??new Date().toISOString();
   if(typeof now!=='string'||!Number.isFinite(Date.parse(now)))throw Error('Invalid candidate generation date');
   return withTransaction(db,()=>{
    const previous=db.prepare('SELECT criteria_json AS criteria FROM candidate_batches WHERE batch_id=?').get(batch.batchId);
    if(previous){if(JSON.parse(previous.criteria).sha256!==digest)throw Error('Batch identity collision');const saved=db.prepare('SELECT value_json AS json FROM build_metadata WHERE build_id=? AND key=?').get(batch.batchId,'candidate-import');if(!saved)throw Error('Batch import metadata missing');return {idempotent:true,...JSON.parse(saved.json)};}
    db.prepare('INSERT INTO candidate_batches(batch_id,name,criteria_json,status,created_at,created_by) VALUES(?,?,?,?,?,?)').run(batch.batchId,batch.name??batch.batchId,serialize({sha256:digest,originalBatch:batch}),'draft',now,batch.model);
    let inserted=0,duplicates=0;const mappings=[];
    for(const candidate of batch.candidates){
     const original=candidate.surface??candidate.lemma,normalized=normalizeCandidate(original);if(!normalized)throw Error('Empty candidate');
     const pos=candidate.pos??candidate.partOfSpeech??'unknown';
     const previousCandidate=db.prepare("SELECT candidate_id AS id FROM candidates WHERE surface_nfc=? COLLATE BINARY AND COALESCE(proposed_pos,'unknown')=? ORDER BY candidate_id LIMIT 1").get(normalized,pos);
     if(previousCandidate){duplicates++;mappings.push({original,id:previousCandidate.id,duplicate:true});continue;}
     const id=batch.batchId+':'+hash(normalized+'\0'+pos).slice(0,24);
     const regions=candidate.regions??['AT','DE','CH'];if(!Array.isArray(regions)||!regions.length||regions.some(region=>!['AT','DE','CH'].includes(region)))throw Error('Invalid proposed regions');
     const domains=candidate.domains??candidate.domain??[];
     const notes=origin==='source-extraction'?'Source typography fragment only; lexical role, morphology and regional applicability unverified':'AI hypotheses only; lexical correctness/morphology unverified';
     db.prepare('INSERT INTO candidates(candidate_id,batch_id,surface_text,surface_nfc,proposed_lemma,proposed_pos,proposed_gender,proposed_regions_json,proposed_domain_json,proposed_forms_json,generation_model,generation_notes,confidence,verified,review_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,batch.batchId,original,normalized,candidate.lemma??normalized,pos,candidate.gender??null,serialize(regions),serialize(domains),serialize(candidate.forms??[]),batch.model,notes,'C',0,'candidate',now);
     history('candidate',id,origin==='source-extraction'?'extracted':'generated',batch.model,'No lexical approval',{inputId:candidate.id??null,...(origin==='source-extraction'?{provenanceKind:origin,sourceSnapshot:batch.sourceSnapshot,sourceLocations:candidate.sourceLocations}: {})},now);inserted++;mappings.push({original,id,duplicate:false});
    }
    db.prepare('INSERT INTO build_metadata(build_id,key,value_json,created_at) VALUES(?,?,?,?)').run(batch.batchId,'candidate-import',serialize({inserted,duplicates,mappings}),now);
    return {idempotent:false,inserted,duplicates,mappings};
   });
  },
  storeCoverage(candidateId,rows){
   ensure();if(!Array.isArray(rows)||rows.length!==3||new Set(rows.map(row=>row.language)).size!==3)throw Error('Coverage needs all three distinct locales');
   return withTransaction(db,()=>{
    const candidate=db.prepare('SELECT surface_nfc AS surface FROM candidates WHERE candidate_id=?').get(candidateId);if(!candidate)throw Error('Unknown candidate');
    for(const row of rows){if(!['de-AT','de-DE','de-CH'].includes(row.language)||row.normalized!==candidate.surface||!COVERAGE_STATUSES.includes(row.status)||row.correctnessVerified!==false)throw Error('Invalid coverage observation');
     db.prepare('INSERT INTO candidate_coverage(candidate_id,region,coverage_status,coverage_oracle,checked_at,observed_forms_json,observation_json,source_observations_json,overlay_observations_json) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(candidate_id,region) DO UPDATE SET coverage_status=excluded.coverage_status,coverage_oracle=excluded.coverage_oracle,checked_at=excluded.checked_at,observed_forms_json=excluded.observed_forms_json,observation_json=excluded.observation_json,source_observations_json=excluded.source_observations_json,overlay_observations_json=excluded.overlay_observations_json').run(candidateId,row.language.slice(3),row.status,'production_hunspell',new Date().toISOString(),'[]',serialize(row),serialize({entries:row.sourceEntries??[]}),serialize({source:row.overlaySource??null,surface:row.overlaySurface??null,accepted:row.status==='DRAFTBOUND_EXISTING'}));
    }
   });
  },
  stageRecord(input,{candidateId=null,reviewer='root',reason='Source facts staged; linguistic gate pending'}={}){
   ensure();const record=validateLexiconRecord(input);
   if(record.status!=='needs-review'||record.confidence!=='C'||record.verified!==false||!record.sources.length)throw Error('Staging requires unverified C needs-review data with sources');
   bounded(reviewer,'reviewer',200);bounded(reason,'staging reason');
   return withTransaction(db,()=>{
    const now=new Date().toISOString();for(const source of record.sources)evidence(source,now,record.confidence);
    const recordJson=serialize(record),previous=db.prepare('SELECT record_json AS json,decision,candidate_id AS candidateId FROM reviewed_entries WHERE reviewed_entry_id=?').get(record.id);
    if(previous){if(previous.decision==='pending'&&previous.json===recordJson&&previous.candidateId===candidateId)return {idempotent:true,id:record.id};throw Error('Staged review identity collision; preserve previous facts');}
    let hypothesis;
    if(candidateId){hypothesis=db.prepare('SELECT surface_nfc AS surface,proposed_lemma AS lemma,proposed_pos AS pos,review_status AS status FROM candidates WHERE candidate_id=?').get(candidateId);if(!hypothesis||hypothesis.status==='rejected'||!record.forms.some(form=>form.surface===hypothesis.surface&&form.evidenceState==='verified'))throw Error('Staged record does not match candidate identity');}
    const gender=record.forms.map(form=>form.gender).find(Boolean)??null;
    db.prepare('INSERT INTO reviewed_entries(reviewed_entry_id,candidate_id,surface_text,surface_nfc,lemma,pos,gender,regions_json,domain_json,confidence,verified,source_classification,record_json,decision,reviewed_at,reviewer) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(record.id,candidateId,record.lemma,record.lemma.normalize('NFC'),record.lemma,record.pos,gender,serialize(record.regions),serialize(record.domain),'C',0,'DRAFTBOUND_NEEDS_REVIEW',recordJson,'pending',now,reviewer);
    for(const source of record.sources)db.prepare('INSERT INTO reviewed_entry_evidence(reviewed_entry_id,evidence_id,evidence_role) VALUES(?,?,?)').run(record.id,source.id,'supports');
    if(candidateId)db.prepare("UPDATE candidates SET review_status='in_review' WHERE candidate_id=? AND review_status='candidate'").run(candidateId);
    history('reviewed_entry',record.id,'staged',reviewer,reason,{recordSha256:hash(recordJson),candidateHypothesis:hypothesis?{surface:hypothesis.surface,lemma:hypothesis.lemma,pos:hypothesis.pos}:null,canonicalIdentity:{lemma:record.lemma,pos:record.pos}},now);
    return {idempotent:false,id:record.id};
   });
  },
  promoteStagedRecord(input,{expectedRecordSha256,reviewer='root',reason}={}){
   ensure();const record=validateLexiconRecord(input);
   if(!isRuntimeEligible(record))throw Error('Promotion requires verified A/B data passing the shipping gate');
   if(typeof expectedRecordSha256!=='string'||!/^[a-f0-9]{64}$/i.test(expectedRecordSha256))throw Error('Expected staged-record checksum required');
   bounded(reviewer,'reviewer',200);bounded(reason,'explicit promotion reason');
   return withTransaction(db,()=>{
    const previous=db.prepare('SELECT record_json AS json,decision,candidate_id AS candidateId,lemma,pos,confidence,verified,source_classification AS classification FROM reviewed_entries WHERE reviewed_entry_id=?').get(record.id);
    if(!previous||previous.decision!=='pending'||previous.confidence!=='C'||previous.verified!==0||previous.classification!=='DRAFTBOUND_NEEDS_REVIEW')throw Error('Only a pending C review record can be promoted');
    if(hash(previous.json)!==expectedRecordSha256.toLowerCase())throw Error('Staged record changed after review');
    const before=validateLexiconRecord(JSON.parse(previous.json));
    if(before.status!=='needs-review'||before.verified||before.confidence!=='C'||before.id!==record.id||
       before.lemma!==record.lemma||before.pos!==record.pos||previous.lemma!==before.lemma||previous.pos!==before.pos)throw Error('Promotion cannot change staged lexical identity');
    if(previous.candidateId){
     const candidate=db.prepare('SELECT surface_nfc AS surface,proposed_pos AS pos,review_status AS status,confidence FROM candidates WHERE candidate_id=?').get(previous.candidateId);
     if(!candidate||!record.forms.some(form=>form.surface===candidate.surface&&form.evidenceState==='verified')||candidate.confidence==='D'||!['candidate','in_review'].includes(candidate.status))throw Error('Candidate is not eligible for this promotion');
    }
    const now=new Date().toISOString();for(const source of record.sources)evidence(source,now,record.confidence);
    const recordJson=serialize(record),gender=record.forms.map(form=>form.gender).find(Boolean)??null;
    // Preserve the reviewed staging snapshot before replacing its pending projection.
    history('reviewed_entry',record.id,'promotion-review',reviewer,reason,{previousRecord:before,previousRecordSha256:hash(previous.json),newRecordSha256:hash(recordJson)},now);
    db.prepare('DELETE FROM reviewed_entry_evidence WHERE reviewed_entry_id=?').run(record.id);
    db.prepare("UPDATE reviewed_entries SET gender=?,regions_json=?,domain_json=?,confidence=?,verified=1,source_classification='DRAFTBOUND_VALIDATED',record_json=?,reviewed_at=?,reviewer=? WHERE reviewed_entry_id=? AND decision='pending'").run(gender,serialize(record.regions),serialize(record.domain),record.confidence,recordJson,now,reviewer,record.id);
    for(const source of record.sources)db.prepare('INSERT INTO reviewed_entry_evidence(reviewed_entry_id,evidence_id,evidence_role) VALUES(?,?,?)').run(record.id,source.id,'supports');
    db.prepare("UPDATE reviewed_entries SET decision='accepted' WHERE reviewed_entry_id=?").run(record.id);
    if(previous.candidateId)db.prepare("UPDATE candidates SET review_status='reviewed' WHERE candidate_id=?").run(previous.candidateId);
    history('reviewed_entry',record.id,'accepted',reviewer,reason,{recordSha256:hash(recordJson),promotedFromSha256:hash(previous.json)},now);
    return {id:record.id,accepted:true};
   });
  },
  acceptRecord(input,{candidateId=null,reviewer='root',reason='Reviewed lexical evidence'}={}){
   ensure();const record=validateLexiconRecord(input);if(!isRuntimeEligible(record))throw Error('Record does not pass shipping gate');bounded(reviewer,'reviewer',200);
   return withTransaction(db,()=>{
    const now=new Date().toISOString();for(const source of record.sources)evidence(source,now,record.confidence);
    const previous=db.prepare('SELECT record_json AS json,decision FROM reviewed_entries WHERE reviewed_entry_id=?').get(record.id);
    const recordJson=serialize(record);if(previous){if(previous.decision==='accepted'&&previous.json===recordJson)return {idempotent:true};throw Error('Reviewed identity already exists; retain history and use an explicit new revision');}
    const gender=record.forms.map(form=>form.gender).find(Boolean)??null;
    db.prepare('INSERT INTO reviewed_entries(reviewed_entry_id,candidate_id,surface_text,surface_nfc,lemma,pos,gender,regions_json,domain_json,confidence,verified,source_classification,record_json,decision,reviewed_at,reviewer) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(record.id,candidateId,record.lemma,record.lemma.normalize('NFC'),record.lemma,record.pos,gender,serialize(record.regions),serialize(record.domain),record.confidence,1,'DRAFTBOUND_VALIDATED',recordJson,'pending',now,reviewer);
    for(const source of record.sources)db.prepare('INSERT INTO reviewed_entry_evidence(reviewed_entry_id,evidence_id,evidence_role) VALUES(?,?,?)').run(record.id,source.id,'supports');
    db.prepare("UPDATE reviewed_entries SET decision='accepted' WHERE reviewed_entry_id=?").run(record.id);
    if(candidateId)db.prepare("UPDATE candidates SET review_status='reviewed' WHERE candidate_id=?").run(candidateId);
    history('reviewed_entry',record.id,'accepted',reviewer,reason,{recordSha256:hash(recordJson)},now);return {idempotent:false,id:record.id};
   });
  },
  rejectCandidate(candidateId,{reason,reviewer='root'}={}){ensure();bounded(reason,'rejection reason');return withTransaction(db,()=>{const result=db.prepare("UPDATE candidates SET review_status='rejected',confidence='D',verified=0 WHERE candidate_id=?").run(candidateId);if(result.changes!==1)throw Error('Unknown candidate');history('candidate',candidateId,'rejected',reviewer,reason,{},new Date().toISOString());});},
  readAcceptedRecords(){ensure();return db.prepare('SELECT record_json AS json FROM accepted_lexicon_records ORDER BY reviewed_entry_id').all().map(row=>validateLexiconRecord(JSON.parse(row.json)));},
  async close(){if(closed)return;closed=true;try{db.close();}finally{await lock.close();const saved=JSON.parse(await fs.readFile(lockPath,'utf8'));if(saved.token===token)await fs.unlink(lockPath);}}
 });
}
