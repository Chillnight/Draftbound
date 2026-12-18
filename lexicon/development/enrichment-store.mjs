// Transactional CLI/worker operations; never imported by the app or Renderer.
import {withTransaction} from '../storage/store.mjs';
import {assertReviewedSourceEvidence} from '../storage/evidence-policy.mjs';
import {digest,text,regions,sha,json,validateAssertion,assertFieldEvidence,validateSpellingPolicy,assertSpellingPolicyEvidence} from './enrichment-policy.mjs';
import {projectOfficialSurfaceEntry} from '../storage/official-surface-projection.mjs';
const array=(value,label,max)=>{if(!Array.isArray(value)||value.length>max)throw Error('Invalid '+label);return value;};
const transaction=(db,callback)=>db.isTransaction?callback():withTransaction(db,callback);
function immutable(db,table,idColumn,id,jsonColumn,serialized){
 const row=db.prepare(`SELECT ${jsonColumn} value FROM ${table} WHERE ${idColumn}=?`).get(id);
 if(row&&row.value!==serialized)throw Error(`Immutable ${table} identity collision: ${id}`);
 return !!row;
}
export function createEnrichmentOperations(db,{ensure,evidence,history,registry}){
 return {
  importOfficialCanonical(data){
   ensure();const doc=data.document;
   text(doc.documentId,'official document id',200);text(doc.sourceUrl,'official URL');text(doc.title,'official title');
   text(doc.edition,'official edition',50);text(doc.authority,'official authority');text(doc.parserVersion,'parser version',100);
   sha(doc.sha256);sha(doc.parserSha256);
   if(doc.license!=='CC-BY-4.0'||doc.licenseReference!=='https://creativecommons.org/licenses/by/4.0/'||
     !Number.isInteger(doc.bytes)||doc.bytes<=0||!Number.isFinite(Date.parse(doc.retrieved)))throw Error('Invalid official document provenance');
   const approved=registry.get('reference:'+doc.sourceUrl);
   if(!approved||approved.license!==doc.license||approved.checksum?.toLowerCase()!==doc.sha256.toLowerCase()||approved.referenceOnly)throw Error('Official document has not passed pinned source/license review');
   const pages=array(data.pages,'official pages',500),rules=array(data.rules,'official rules',1000),entries=array(data.entries,'official entries',15000),reconciliations=array(data.reconciliations??[],'official reconciliation',20000);
   const pageNumbers=new Set(),pageKinds=new Map();for(const page of pages){if(!Number.isInteger(page.pdfPage)||page.pdfPage<1||pageNumbers.has(page.pdfPage)||!['rules','wordlist','reference'].includes(page.section)||typeof page.rawText!=='string')throw Error('Invalid official page');pageNumbers.add(page.pdfPage);pageKinds.set(page.pdfPage,page.section);}
   const entryIds=new Set();for(const entry of entries){text(entry.id,'official entry id',200);if(entry.headword===null){if(entry.needsReview!==true||(entry.surfaceKeys??[]).length)throw Error('Headword-less source fragments must remain unresolved');}else text(entry.headword,'official headword',300);if(entryIds.has(entry.id))throw Error('Duplicate official entry id');entryIds.add(entry.id);}
   const validatePages=value=>{if(!Array.isArray(value)||!value.length||value.some(number=>!pageNumbers.has(number)))throw Error('Entry refers to an absent official page');};
   return withTransaction(db,()=>{
    const serialized=json(doc,'official document',32000);
    if(immutable(db,'official_documents','document_id',doc.documentId,'document_json',serialized)){
     const saved=db.prepare("SELECT value_json FROM build_metadata WHERE build_id=? AND key='official-import'").get(doc.documentId);
     if(!saved||JSON.parse(saved.value_json).payloadSha256!==digest(data))throw Error('Official import payload differs from its immutable source');
     return {idempotent:true,...JSON.parse(saved.value_json)};
    }
    const now=new Date().toISOString();
    db.prepare('INSERT INTO official_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(doc.documentId,doc.sourceUrl,doc.title,doc.edition,doc.authority,doc.license,doc.licenseReference,doc.retrieved,doc.bytes,doc.sha256,doc.parserVersion,doc.parserSha256,serialized,now);
    const pageInsert=db.prepare('INSERT INTO official_source_pages VALUES(?,?,?,?,?)');
    for(const page of pages)pageInsert.run(doc.documentId,page.pdfPage,page.section,page.rawText,json(page,'official page',250000));
    const ruleInsert=db.prepare('INSERT INTO official_rule_references VALUES(?,?,?,?,?,?,?)');
    for(const rule of rules){text(rule.id,'official rule id',200);const number=String(rule.ruleNumber);text(number,'official rule number',100);validatePages(rule.pdfPages);if(rule.pdfPages.some(page=>pageKinds.get(page)!=='rules')||rule.implemented!==false||typeof rule.rawText!=='string')throw Error('Source references cannot claim implemented rules or use non-rule pages');ruleInsert.run(rule.id,doc.documentId,number,JSON.stringify(rule.pdfPages),rule.rawText,0,json(rule,'official rule',100000));}
    const entryInsert=db.prepare('INSERT INTO official_wordlist_entries VALUES(?,?,?,?,?,?,?,?,?)');
    const surfaceInsert=db.prepare('INSERT INTO official_entry_surfaces(entry_id,surface_nfc,surface_role,reference_state) VALUES(?,?,?,?)');
    const surfaceReviewInsert=db.prepare(`INSERT INTO official_surface_projection_reviews
     (entry_id,key_index,raw_surface,source_role,reason,source_key_json,source_scope_json) VALUES(?,?,?,?,?,?,?)`);
    for(const entry of entries){
     const raw=typeof entry.rawRepresentation==='string'?entry.rawRepresentation:entry.rawRepresentation?.displayText;
     validatePages(entry.pdfPages);if(entry.pdfPages.some(page=>pageKinds.get(page)!=='wordlist')||!['headword','prefix','phrase','cross-reference','uncertain'].includes(entry.kind)||typeof raw!=='string'||typeof entry.needsReview!=='boolean')throw Error('Invalid canonical entry');
     if(entry.headword===null){db.prepare('INSERT INTO official_unresolved_fragments VALUES(?,?,?,?,?)').run(entry.id,doc.documentId,JSON.stringify(entry.pdfPages),raw,json(entry,'official fragment',40000));continue;}
     const projection=projectOfficialSurfaceEntry(entry);
     entryInsert.run(entry.id,doc.documentId,entry.headword,entry.headword.normalize('NFC'),entry.kind,JSON.stringify(entry.pdfPages),raw,Number(entry.needsReview),json(entry,'official entry',40000));
     for(const surface of projection.surfaces)surfaceInsert.run(surface.entryId,surface.surfaceNfc,surface.role,surface.state);
     for(const review of projection.reviews)surfaceReviewInsert.run(review.entryId,review.keyIndex,review.rawSurface,review.sourceRole,review.reason,JSON.stringify(review.sourceKey),JSON.stringify(review.sourceScope));
    }
    const reconciliationInsert=db.prepare('INSERT INTO official_candidate_reconciliation VALUES(?,?,?,?,?,?,?)');
    for(const row of reconciliations){
     const candidateKey=row.candidateKey??row.candidateSurface; text(candidateKey,'reconciliation key',300);
     if(!['CONFIRMED','DUPLICATE','PARSER_DIFFERENCE','NOT_FOUND','PREVIOUS_EXTRACTION_ERROR','NEEDS_REVIEW'].includes(row.status)||!Array.isArray(row.entryIds)||row.entryIds.some(id=>!entryIds.has(id)))throw Error('Invalid official reconciliation');
     reconciliationInsert.run(doc.documentId,candidateKey,row.candidateId??null,row.status,JSON.stringify(row.entryIds),text(row.reason,'reconciliation reason',4000),json(row,'reconciliation',16000));
    }
    const result={payloadSha256:digest(data),pages:pages.length,rules:rules.length,entries:entries.length,unresolvedFragments:entries.filter(entry=>entry.headword===null).length,reconciliations:reconciliations.length,acceptedLexicalAdditions:0};
    db.prepare('INSERT INTO build_metadata(build_id,key,value_json,created_at) VALUES(?,?,?,?)').run(doc.documentId,'official-import',JSON.stringify(result),now);
    history('official_document',doc.documentId,'imported','root','Official references are separate from implemented rules and reviewed lexical additions',result,now);
    return {idempotent:false,...result};
   });
  },
  storeReferenceChecks(checks){
   ensure();array(checks,'targeted reference checks',5000);
   return transaction(db,()=>{let inserted=0,reused=0;
    for(const check of checks){
     text(check.id,'lookup id',200);text(check.candidateId,'lookup candidate id',200);text(check.lookupKey,'lookup key',500);text(check.reference,'lookup reference');
     if(!['IDS','DUDEN','OPEN'].includes(check.source)||!['CONFIRMED','PARTIALLY_CONFIRMED','CONFLICTING','NOT_FOUND','UNAVAILABLE','NEEDS_REVIEW'].includes(check.result)||!Number.isFinite(Date.parse(check.retrieved))||check.referenceOnly!==true)throw Error('Invalid candidate-driven reference check');
     if(!db.prepare('SELECT 1 FROM candidates WHERE candidate_id=?').get(check.candidateId))throw Error('Lookup requires a local candidate before external verification');
     if(check.contentHash!==undefined)sha(check.contentHash);
     const serialized=json(check,'targeted reference facts',32000),previous=db.prepare('SELECT lookup_id,lookup_json FROM reference_lookup_cache WHERE reference_source=? AND lookup_key=?').get(check.source,check.lookupKey);
     if(previous){if(previous.lookup_id!==check.id||previous.lookup_json!==serialized)throw Error('Reference cache collision; retain original observation and version explicit refresh');reused++;continue;}
     db.prepare('INSERT INTO reference_lookup_cache VALUES(?,?,?,?,?,?,?,?,?)').run(check.id,check.candidateId,check.source,check.lookupKey,check.reference,check.retrieved,check.result,serialized,digest(serialized));inserted++;
    }
    return {inserted,reused};
   });
  },
  storeFieldAssertions(inputs,{sources=[],reviewer='root'}={}){
   ensure();array(inputs,'field assertions',10000);text(reviewer,'assertion reviewer',200);
   return transaction(db,()=>{const now=new Date().toISOString();let inserted=0,reused=0;
    for(const assertion of inputs){
     validateAssertion(assertion);const serialized=json(assertion,'field assertion',32000);
     if(immutable(db,'lexical_field_assertions','assertion_id',assertion.id,'assertion_json',serialized)){reused++;continue;}
     for(const sourceId of assertion.sourceIds){
      const source=sources.find(item=>item.id===sourceId);
      if(source)evidence(source,now,assertion.confidence);
      const saved=db.prepare('SELECT metadata_json FROM evidence_records WHERE evidence_id=?').get(sourceId);if(!saved)throw Error('Unknown field assertion evidence');
      const metadata=JSON.parse(saved.metadata_json);assertFieldEvidence(assertion,metadata.sourceFact,metadata);
     }
     for(const id of assertion.lookupIds??[]){if(!db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(id))throw Error('Unknown targeted lookup');}
     db.prepare('INSERT INTO lexical_field_assertions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(assertion.id,assertion.candidateId??null,assertion.reviewedEntryId??null,assertion.subjectKey,assertion.fieldPath,JSON.stringify(assertion.value),JSON.stringify(assertion.regions),assertion.origin,assertion.verificationState,assertion.confidence,serialized,digest(serialized),reviewer,now);
     for(const id of assertion.sourceIds)db.prepare('INSERT INTO field_assertion_evidence VALUES(?,?,?)').run(assertion.id,id,assertion.sourceRoles?.[id]??'supports');
     history('field_assertion',assertion.id,'asserted',reviewer,assertion.notes??'Field-specific linguistic assertion',{verificationState:assertion.verificationState,sourceIds:assertion.sourceIds},now);inserted++;
    }
    return {inserted,reused};
   });
  },
  storeSpellingPolicies(inputs,{sources=[],reviewer='root'}={}){
   ensure();array(inputs,'spelling policies',5000);text(reviewer,'policy reviewer',200);
   return transaction(db,()=>{const now=new Date().toISOString();let inserted=0,reused=0;
    for(const policy of inputs){
     validateSpellingPolicy(policy);const serialized=json(policy,'spelling policy',32000);
     if(immutable(db,'spelling_policies','policy_id',policy.id,'policy_json',serialized)){reused++;continue;}
     for(const lookupId of policy.lookupIds??[])if(!db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(lookupId))throw Error('Unknown spelling policy lookup');
     for(const id of policy.sourceIds){
      const source=sources.find(item=>item.id===id);if(source)evidence(source,now,policy.confidence);
      const stored=db.prepare('SELECT metadata_json FROM evidence_records WHERE evidence_id=?').get(id);if(!stored)throw Error('Unknown spelling policy evidence');
      const metadata=JSON.parse(stored.metadata_json);
      assertSpellingPolicyEvidence(policy,metadata.sourceFact,metadata);
     }
     db.prepare('INSERT INTO spelling_policies VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(policy.id,policy.surface,policy.region,policy.status,policy.runtimePolicy,policy.verificationState,policy.confidence,JSON.stringify(policy.targets),JSON.stringify(policy.sourceIds),serialized,now);
     if(policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING')db.prepare('INSERT INTO known_misspellings VALUES(?,?,?,?,?,?,?,?,?)').run(policy.id,policy.surface,policy.surface,policy.region,policy.targets[0],policy.sourceIds[0],'reviewed',policy.notes??'Verified current-standard exclusion',now);
     history('spelling_policy',policy.id,'classified',reviewer,policy.notes??'Source-backed orthographic classification',{runtimePolicy:policy.runtimePolicy},now);inserted++;
    }
    return {inserted,reused};
   });
  },
  importApprovedEnrichmentBatch(input,{reviewer='root',preCommitCheck}={}){
   ensure();text(input.manifestId,'approved enrichment manifest id',200);sha(input.manifestSha256,'approved manifest SHA-256');
   if(preCommitCheck!==undefined&&typeof preCommitCheck!=='function')throw TypeError('Pre-commit import check must be a function');
   if(!Array.isArray(input.artifactHashes)||!input.artifactHashes.length||input.artifactHashes.length>20)throw Error('Approved import must pin its input artifacts');
   const artifactNames=new Set();for(const artifact of input.artifactHashes){text(artifact.path,'approved artifact path',400);sha(artifact.sha256,'approved artifact SHA-256');if(artifactNames.has(artifact.path))throw Error('Duplicate approved artifact path');artifactNames.add(artifact.path);}
   array(input.checks,'approved source lookups',5000);array(input.assertions,'approved field assertions',10000);array(input.policies,'approved spelling policies',5000);array(input.sources??[],'approved source evidence',1000);
   text(reviewer,'approved import reviewer',200);
   return withTransaction(db,()=>{
    const saved=db.prepare("SELECT value_json FROM build_metadata WHERE build_id=? AND key='approved-enrichment-import'").get(input.manifestId);
    if(saved){const previous=JSON.parse(saved.value_json);if(previous.manifestSha256!==input.manifestSha256)throw Error('Approved manifest identity collision');return {idempotent:true,...previous};}
    const lookups=this.storeReferenceChecks(input.checks);
    const assertions=this.storeFieldAssertions(input.assertions,{sources:input.sources??[],reviewer});
    const policies=this.storeSpellingPolicies(input.policies,{sources:input.sources??[],reviewer});
    const result={manifestId:input.manifestId,manifestSha256:input.manifestSha256,artifactHashes:input.artifactHashes,
     lookups,assertions,policies,acceptedLexicalRecords:0,runtimeEligiblePromotions:0};
    db.prepare('INSERT INTO build_metadata(build_id,key,value_json,created_at) VALUES(?,?,?,?)')
     .run(input.manifestId,'approved-enrichment-import',JSON.stringify(result),new Date().toISOString());
    preCommitCheck?.({db,result});
    return {idempotent:false,...result};
   });
  }
 };
}
