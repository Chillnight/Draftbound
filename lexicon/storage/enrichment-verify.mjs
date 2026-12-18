import {digest,sha,validateAssertion,assertFieldEvidence,validateSpellingPolicy,assertSpellingPolicyEvidence} from '../development/enrichment-policy.mjs';
import {assertReviewedSourceEvidence} from './evidence-policy.mjs';
import {projectOfficialSurfaceEntry} from './official-surface-projection.mjs';
export function verifyEnrichmentData(db){
 const errors=[];
 const inspect=(type,id,fn)=>{try{fn();}catch(error){errors.push({type,id,message:error.message});}};
 for(const row of db.prepare('SELECT * FROM official_documents').iterate())inspect('official-document',row.document_id,()=>{
  const doc=JSON.parse(row.document_json);sha(doc.sha256);sha(doc.parserSha256);
  if(doc.documentId!==row.document_id||doc.sourceUrl!==row.source_url||doc.sha256!==row.source_sha256||doc.bytes!==row.source_bytes||doc.parserSha256!==row.parser_sha256||
    doc.license!=='CC-BY-4.0'||doc.license!==row.license||doc.licenseReference!==row.license_reference)throw Error('Official document projection differs from its provenance');
 });
 for(const row of db.prepare('SELECT * FROM official_rule_references').iterate())inspect('official-rule',row.reference_id,()=>{
  const rule=JSON.parse(row.reference_json);
  if(rule.id!==row.reference_id||String(rule.ruleNumber)!==row.rule_number||rule.implemented!==false||row.implemented!==0||rule.rawText!==row.raw_text||JSON.stringify(rule.pdfPages)!==row.pdf_pages_json)throw Error('Official rule reference differs or implies implementation');
 });
 for(const row of db.prepare('SELECT * FROM official_wordlist_entries').iterate())inspect('official-entry',row.entry_id,()=>{
  const entry=JSON.parse(row.entry_json);
  const raw=typeof entry.rawRepresentation==='string'?entry.rawRepresentation:entry.rawRepresentation?.displayText;
  if(entry.id!==row.entry_id||entry.headword!==row.headword||entry.headword.normalize('NFC')!==row.headword_nfc||entry.kind!==row.entry_kind||raw!==row.raw_representation||Number(entry.needsReview)!==row.needs_review||JSON.stringify(entry.pdfPages)!==row.pdf_pages_json)throw Error('Canonical entry projection differs from source representation');
 });
 for(const row of db.prepare('SELECT * FROM official_unresolved_fragments').iterate())inspect('official-unresolved',row.entry_id,()=>{
  const entry=JSON.parse(row.entry_json),raw=typeof entry.rawRepresentation==='string'?entry.rawRepresentation:entry.rawRepresentation?.displayText;
  if(entry.id!==row.entry_id||entry.headword!==null||entry.needsReview!==true||(entry.surfaceKeys??[]).length||raw!==row.raw_representation||JSON.stringify(entry.pdfPages)!==row.pdf_pages_json)throw Error('Unresolved fragment has acquired a lexical interpretation');
 });
 const expectedSurfaces=new Map(),expectedSurfaceReviews=new Map();
 for(const row of db.prepare('SELECT entry_id,entry_json FROM official_wordlist_entries ORDER BY entry_id').iterate())inspect('official-surface-source',row.entry_id,()=>{
  const entry=JSON.parse(row.entry_json),projection=projectOfficialSurfaceEntry(entry);
  for(const surface of projection.surfaces){
   const key=JSON.stringify([surface.entryId,surface.surfaceNfc,surface.role]);
   expectedSurfaces.set(key,surface.state);
  }
  for(const review of projection.reviews){
   const key=JSON.stringify([review.entryId,review.keyIndex]);
   expectedSurfaceReviews.set(key,{entryId:review.entryId,keyIndex:review.keyIndex,rawSurface:review.rawSurface,sourceRole:review.sourceRole,
    reason:review.reason,sourceKeyJson:JSON.stringify(review.sourceKey),sourceScopeJson:JSON.stringify(review.sourceScope)});
  }
 });
 const actualSurfaces=new Map();
 for(const row of db.prepare('SELECT entry_id,surface_nfc,surface_role,reference_state FROM official_entry_surfaces ORDER BY entry_id,surface_nfc,surface_role').iterate()){
  const key=JSON.stringify([row.entry_id,row.surface_nfc,row.surface_role]);
  actualSurfaces.set(key,row.reference_state);
 }
 for(const [key,state] of expectedSurfaces)if(actualSurfaces.get(key)!==state)errors.push({type:'official-surface-index',id:key,message:actualSurfaces.has(key)?'Source surface eligibility state differs from canonical JSON':'Canonical exact source surface is missing from index'});
 for(const key of actualSurfaces.keys())if(!expectedSurfaces.has(key))errors.push({type:'official-surface-index',id:key,message:'Surface index contains a value absent from canonical sourceKeys'});
 const actualSurfaceReviews=new Map();
 for(const row of db.prepare(`SELECT entry_id,key_index,raw_surface,source_role,reason,source_key_json,source_scope_json
  FROM official_surface_projection_reviews ORDER BY entry_id,key_index`).iterate()){
  const key=JSON.stringify([row.entry_id,row.key_index]);
  actualSurfaceReviews.set(key,{entryId:row.entry_id,keyIndex:row.key_index,rawSurface:row.raw_surface,sourceRole:row.source_role,
   reason:row.reason,sourceKeyJson:row.source_key_json,sourceScopeJson:row.source_scope_json});
 }
 for(const [key,expected] of expectedSurfaceReviews){
  const actual=actualSurfaceReviews.get(key);
  if(!actual)errors.push({type:'official-surface-review',id:key,message:'Unindexed canonical sourceKey and reason are missing'});
  else if(JSON.stringify(actual)!==JSON.stringify(expected))errors.push({type:'official-surface-review',id:key,message:'Unindexed sourceKey provenance or reason differs from canonical JSON'});
 }
 for(const key of actualSurfaceReviews.keys())if(!expectedSurfaceReviews.has(key))errors.push({type:'official-surface-review',id:key,message:'Unindexed sourceKey review is absent from canonical JSON'});
 for(const row of db.prepare('SELECT * FROM reference_lookup_cache').iterate())inspect('targeted-lookup',row.lookup_id,()=>{
  const check=JSON.parse(row.lookup_json);
  if(digest(row.lookup_json)!==row.lookup_sha256||check.id!==row.lookup_id||check.candidateId!==row.candidate_id||check.source!==row.reference_source||check.lookupKey!==row.lookup_key||check.reference!==row.reference_url||check.result!==row.result||check.referenceOnly!==true)throw Error('Targeted lookup provenance differs');
 });
 const fieldSources=db.prepare('SELECT e.evidence_id,e.metadata_json,l.evidence_role FROM field_assertion_evidence l JOIN evidence_records e USING(evidence_id) WHERE l.assertion_id=? ORDER BY e.evidence_id');
 for(const row of db.prepare('SELECT * FROM lexical_field_assertions').iterate())inspect('field-assertion',row.assertion_id,()=>{
  const assertion=validateAssertion(JSON.parse(row.assertion_json));
  if(digest(row.assertion_json)!==row.assertion_sha256||assertion.id!==row.assertion_id||assertion.subjectKey!==row.subject_key||assertion.fieldPath!==row.field_path||
    assertion.verificationState!==row.verification_state||assertion.confidence!==row.confidence||assertion.origin!==row.origin_type||
    JSON.stringify(assertion.value)!==row.value_json||JSON.stringify(assertion.regions)!==row.regions_json||
    (assertion.candidateId??null)!==row.candidate_id||(assertion.reviewedEntryId??null)!==row.reviewed_entry_id)throw Error('Field assertion projection/hash differs');
  const linked=fieldSources.all(row.assertion_id);
  if(linked.length!==assertion.sourceIds.length||linked.some(source=>!assertion.sourceIds.includes(source.evidence_id)||source.evidence_role!==(assertion.sourceRoles?.[source.evidence_id]??'supports')))throw Error('Field evidence links differ from assertions');
  for(const source of linked){const metadata=JSON.parse(source.metadata_json);assertReviewedSourceEvidence(metadata.sourceFact,metadata,{confidence:assertion.confidence});assertFieldEvidence(assertion,metadata.sourceFact,metadata);}
  for(const id of assertion.lookupIds??[])if(!db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(id))throw Error('Field assertion lookup is missing');
 });
 for(const row of db.prepare('SELECT * FROM spelling_policies').iterate())inspect('spelling-policy',row.policy_id,()=>{
  const policy=validateSpellingPolicy(JSON.parse(row.policy_json));
  if(policy.id!==row.policy_id||policy.surface!==row.surface_nfc||policy.region!==row.region||policy.status!==row.orthographic_status||policy.runtimePolicy!==row.runtime_policy||policy.verificationState!==row.verification_state||policy.confidence!==row.confidence||JSON.stringify(policy.targets)!==row.targets_json||JSON.stringify(policy.sourceIds)!==row.evidence_ids_json)throw Error('Spelling policy projection differs');
  for(const id of policy.lookupIds??[])if(!db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(id))throw Error('Spelling policy lookup is missing');
  for(const id of policy.sourceIds){const source=db.prepare('SELECT metadata_json FROM evidence_records WHERE evidence_id=?').get(id);if(!source)throw Error('Spelling evidence missing');const metadata=JSON.parse(source.metadata_json);assertSpellingPolicyEvidence(policy,metadata.sourceFact,metadata);}
  if(policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING'){
   const mirror=db.prepare('SELECT * FROM known_misspellings WHERE misspelling_id=?').get(policy.id);
   if(!mirror||mirror.misspelling_nfc!==policy.surface||mirror.region!==policy.region||mirror.canonical_surface!==policy.targets[0]||mirror.status!=='reviewed'||!policy.sourceIds.includes(mirror.source_evidence_id))throw Error('Known misspelling mirror differs');
  }
 });
 return {ok:errors.length===0,errors};
}
