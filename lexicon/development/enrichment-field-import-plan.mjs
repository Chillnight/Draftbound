import {createHash} from 'node:crypto';
import {CANONICAL_SOURCE_FACT_HASH_METHOD,canonicalSourceFactSha256,reviewedSourceFactSha256} from '../storage/evidence-policy.mjs';
import {FIELDS,UNSPECIFIED_SOURCE_APPLICABILITY,validateAssertion} from './enrichment-policy.mjs';

export const FIELD_IMPORT_MANIFEST_ID='enrichment-field-scope-import-20261007-v1';
export const FIELD_IMPORT_PLAN_TYPE='draftbound.enrichment-field-import-plan';
export const FIELD_IMPORT_MANIFEST_TYPE='draftbound.enrichment-field-import-manifest';
export const FIELD_IMPORT_LIMITS=Object.freeze({approvedFacts:144,heldFacts:8,excludedDerivedFacts:212,candidateMappings:46,
 lookups:46,aiCandidateAssertions:390,maxPlanBytes:2000000,maxManifestBytes:65536});
export const FIELD_IMPORT_OUTPUT_PATH='lexicon/review/enrichment-field-scope-import-20261007-v1';
export const FIELD_IMPORT_INPUT_PINS=Object.freeze([
 Object.freeze({path:'lexicon/review/enrichment-b-field-release-20261006-v1.json',sha256:'86866dae37c7ce0c9d13b9e497a940b795ba5b8875888f161ac89c874c9c6f58'}),
 Object.freeze({path:'lexicon/review/enrichment-b-field-release-20261006-v1-manifest.json',sha256:'82528b6a51eff5c199d19d8edda95640351233620fc19ef84997e2173df155ba'}),
 Object.freeze({path:'lexicon/review/enrichment-b-field-release-20261006-v1-report.md',sha256:'6fe2d359c1588656c9c0a37baddfe82f06b5303d1a1a3c5b1c56ed8d9ae259b9'}),
 Object.freeze({path:'lexicon/review/enrichment-grammar-20261006-v1-sourcefacts.json',sha256:'063f3b5507b0193c7495ad55cd536499793fcb94e26814348b2d1583e9f0f379'}),
 Object.freeze({path:'lexicon/review/enrichment-grammar-20261006-v1-manifest.json',sha256:'bd8f2bf6d6df86d2a6619caa1d6d6852db1704655493c3a1dec7b5abc38671e9'}),
 Object.freeze({path:'lexicon/candidates/enrichment-grammar-20261006-v1.json',sha256:'57b40d1aa13039d30889c2b5f5a2f25e5dfa1fb93b2f24a55214de0d97950396'})
]);

const hash=value=>createHash('sha256').update(value).digest('hex');
const jsonBytes=value=>Buffer.from(`${JSON.stringify(value,null,2)}\n`,'utf8');
const same=(left,right)=>canonical(left)===canonical(right);
const regionNames=new Set(['AT','DE','CH']);
const EXPECTED_PROPOSAL_HASH_METHOD='Each factHash is SHA-256 over canonical JSON of the exact original confirmedFacts record; object keys sorted recursively, arrays preserved, UTF-8, no BOM.';

function canonical(value){
 if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
 if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
 return JSON.stringify(value);
}
function parse(bytes,label){try{return JSON.parse(Buffer.from(bytes).toString('utf8'));}catch{throw Error(`Invalid ${label} JSON`);}}
function array(value,label,count){if(!Array.isArray(value)||value.length!==count)throw Error(`${label} count differs from the pinned scope`);return value;}
function isRegionList(value){return Array.isArray(value)&&value.length>0&&value.length<=3&&new Set(value).size===value.length&&value.every(region=>regionNames.has(region));}
function requiredInputBytes(inputBytesByPath){
 if(!(inputBytesByPath instanceof Map)||inputBytesByPath.size!==FIELD_IMPORT_INPUT_PINS.length)throw Error('Field import requires the exact six pinned input artifacts');
 const result=new Map();
 for(const pin of FIELD_IMPORT_INPUT_PINS){
  const bytes=inputBytesByPath.get(pin.path);if(!(bytes instanceof Uint8Array))throw Error(`Field import input is missing: ${pin.path}`);
  const actual=hash(bytes);if(actual!==pin.sha256)throw Error(`Field import input hash differs: ${pin.path}`);
  result.set(pin.path,{bytes,sha256:actual});
 }
 if([...inputBytesByPath.keys()].some(key=>!result.has(key)))throw Error('Unpinned field import input was supplied');
 return result;
}
function baselineSnapshot(db){
 const count=table=>db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
 const assertionRows=db.prepare('SELECT origin_type,verification_state,confidence,COUNT(*) AS count FROM lexical_field_assertions GROUP BY origin_type,verification_state,confidence ORDER BY origin_type,verification_state,confidence').all();
 return {schemaVersion:db.prepare('PRAGMA user_version').get().user_version,candidates:count('candidates'),acceptedLexicalRecords:count('accepted_lexicon_records'),
  dictionaryEntries:count('dictionary_entries'),dictionaryFlags:count('dictionary_entry_flags'),affixRules:count('affix_rules'),coverage:count('candidate_coverage'),
  fieldAssertions:count('lexical_field_assertions'),assertionStates:assertionRows.map(row=>({origin:row.origin_type,state:row.verification_state,confidence:row.confidence,count:row.count})),
  spellingPolicies:count('spelling_policies'),knownMisspellings:count('known_misspellings'),lookups:count('reference_lookup_cache'),evidence:count('evidence_records')};
}
function sourceOrigin(source){const map={IDS:'IDS_REFERENCE',DUDEN:'DUDEN_REFERENCE',OPEN:'OPEN_REFERENCE'};const result=map[source];if(!result)throw Error(`Unsupported source origin: ${source}`);return result;}
function regionScopeFor(row){
 const candidateProposedRegions=row.surface===null?row.lemmaRegionsProposal:row.formRegionsProposal;
 if(!isRegionList(candidateProposedRegions))throw Error(`Field-specific candidate region proposal is missing or invalid: ${row.sourceFactId}`);
 if(row.sourceScope?.localeTagsDeclaredBySource!==null)throw Error(`Source locale tags must remain explicitly absent: ${row.sourceFactId}`);
 const result={kind:UNSPECIFIED_SOURCE_APPLICABILITY,candidateProposedRegions:[...candidateProposedRegions],sourceDeclaredRegions:null,regionalSpellingAcceptance:false};
 if(typeof row.value==='string'&&row.value.includes('ß')&&(!same(candidateProposedRegions,['AT','DE'])||!same(row.formRegionsProposal,['AT','DE'])))
  throw Error(`Root's AT/DE source-form constraint differs for ß fact: ${row.sourceFactId}`);
 return result;
}
function candidateMappings(db,candidatePackage,bFacts){
 const sourceCandidates=new Map(candidatePackage.candidates.map(candidate=>[candidate.candidateId,candidate]));
 const ids=[...new Set(bFacts.map(fact=>fact.candidateId))].sort();
 if(ids.length!==FIELD_IMPORT_LIMITS.candidateMappings)throw Error(`Expected exactly ${FIELD_IMPORT_LIMITS.candidateMappings} field-import candidates`);
 const result=[];
 for(const sourceCandidateId of ids){
  const source=sourceCandidates.get(sourceCandidateId);if(!source)throw Error(`Candidate package is missing source candidate ${sourceCandidateId}`);
  const row=db.prepare('SELECT candidate_id,surface_text,surface_nfc,proposed_lemma,proposed_pos,batch_id,confidence,verified,review_status,proposed_regions_json FROM candidates WHERE candidate_id=?').get(sourceCandidateId);
  if(!row||row.candidate_id!==source.candidateId||row.surface_text!==source.surface||row.surface_nfc!==source.surface.normalize('NFC')||
    row.proposed_lemma!==source.lemma||row.proposed_pos!==source.pos||row.batch_id!==source.existingCandidateBatchId||
    row.confidence!=='C'||row.verified!==0||row.review_status==='rejected'||!same(JSON.parse(row.proposed_regions_json),source.regions))
   throw Error(`Exact source-candidate to database mapping differs: ${sourceCandidateId}`);
  result.push({sourceCandidateId,databaseCandidateId:row.candidate_id,mappingMethod:'EXACT_CANDIDATE_ID',surface:row.surface_text,lemma:row.proposed_lemma,
   pos:row.proposed_pos,batchId:row.batch_id,confidence:row.confidence,verified:Boolean(row.verified),reviewStatus:row.review_status,proposedRegions:JSON.parse(row.proposed_regions_json)});
 }
 return result;
}
function assertionProjection(assertion){
 const result={subjectKey:assertion.subjectKey,fieldPath:assertion.fieldPath,value:assertion.value,regions:assertion.regions};
 for(const key of ['regionScope','representationKind','alternativeGroupKey','surface','sourceScope','proposalScopeModel','canonicalFactHashes','canonicalFactHashMethod'])
  if(Object.hasOwn(assertion,key))result[key]=assertion[key];
 return result;
}
function readBatches(inputs){
 const proposalPath=FIELD_IMPORT_INPUT_PINS[0].path,proposalManifestPath=FIELD_IMPORT_INPUT_PINS[1].path,
  reportPath=FIELD_IMPORT_INPUT_PINS[2].path,sourcePath=FIELD_IMPORT_INPUT_PINS[3].path,sourceManifestPath=FIELD_IMPORT_INPUT_PINS[4].path,
  candidatePath=FIELD_IMPORT_INPUT_PINS[5].path;
 const proposal=parse(inputs.get(proposalPath).bytes,'B field proposal'),proposalManifest=parse(inputs.get(proposalManifestPath).bytes,'B field proposal manifest'),
  sourcefacts=parse(inputs.get(sourcePath).bytes,'grammar source facts'),sourceManifest=parse(inputs.get(sourceManifestPath).bytes,'grammar source manifest'),
  candidates=parse(inputs.get(candidatePath).bytes,'grammar candidate package');
 if(proposal.proposalId!=='enrichment-b-field-release-20261006-v1'||proposal.sourceBatchId!=='enrichment-grammar-20261006-v1'||
  proposal.hashMethod!==EXPECTED_PROPOSAL_HASH_METHOD||proposal.sourceFactsInput?.path!==sourcePath||
  proposal.sourceFactsInput?.fileSha256!==inputs.get(sourcePath).sha256||proposal.candidateInput?.path!==candidatePath||
  proposal.candidateInput?.fileSha256!==inputs.get(candidatePath).sha256)
  throw Error('B field proposal is detached from its exact grammar/candidate inputs');
 if(proposalManifest.manifestId!==proposal.proposalId||proposalManifest.sourceFactsInputSha256!==inputs.get(sourcePath).sha256||
  proposalManifest.candidateInputSha256!==inputs.get(candidatePath).sha256||proposalManifest.directFacts!==152||proposalManifest.proposedB!==144||
  proposalManifest.heldC!==8||proposalManifest.excludedDerivedC!==212||
  proposalManifest.artifactHashes?.[proposalPath]!==inputs.get(proposalPath).sha256||
  proposalManifest.artifactHashes?.[reportPath]!==inputs.get(reportPath).sha256)
  throw Error('B field proposal manifest inventory or byte pins differ');
 if(sourceManifest.package!=='grammar-enrichment-only'||sourceManifest.artifactHashes?.[sourcePath]!==inputs.get(sourcePath).sha256||
  sourceManifest.artifactHashes?.[candidatePath]!==inputs.get(candidatePath).sha256||
  sourcefacts.sourceBatchId!==proposal.sourceBatchId||sourcefacts.factCount!==152||sourcefacts.confirmedFacts?.length!==152||
  sourcefacts.derivedFacts?.length!==212||sourcefacts.lookups?.length!==59)
  throw Error('Grammar source package counts or pins differ');
 if(candidates.batchId!==proposal.sourceBatchId||candidates.provenanceKind!=='AI_CANDIDATE'||candidates.candidateCount!==51||
  candidates.assertionCount!==390||candidates.candidates?.length!==51||!Array.isArray(candidates.assertions)||candidates.assertions.length!==162)
  throw Error('Original grammar AI candidate package count differs');
 const nestedAiAssertions=candidates.candidates.flatMap(candidate=>candidate.assertions??[]);
 if(nestedAiAssertions.length!==FIELD_IMPORT_LIMITS.aiCandidateAssertions||nestedAiAssertions.some(assertion=>assertion.origin!=='AI_CANDIDATE'||
  assertion.verificationState!=='UNVERIFIED'||assertion.confidence!=='C'))throw Error('Original 390 AI assertions are not preserved as C/UNVERIFIED');
 if(candidates.assertions.some(assertion=>assertion.origin!=='AI_CANDIDATE'||assertion.verificationState!=='UNVERIFIED'||assertion.confidence!=='C'))
  throw Error('Original top-level AI assertion rows are not preserved as C/UNVERIFIED');
 const factsById=new Map(sourcefacts.confirmedFacts.map(fact=>[fact.id,fact]));
 const lookupsById=new Map(sourcefacts.lookups.map(lookup=>[lookup.id,lookup]));
 if(factsById.size!==sourcefacts.confirmedFacts.length||lookupsById.size!==sourcefacts.lookups.length)throw Error('Duplicate source fact or lookup identity');
 return {proposal,proposalManifest,sourcefacts,sourceManifest,candidates,factsById,lookupsById,nestedAiAssertions,
  aiTopLevelRows:candidates.assertions,artifactPaths:{proposalPath,proposalManifestPath,reportPath,sourcePath,sourceManifestPath,candidatePath}};
}

/** Construct a byte-bound, read-only field import plan. The returned plan is never an import authorization. */
export function createFieldScopeImportPlan({inputBytesByPath,db,sourceMasterSha256,planArtifactPath=`${FIELD_IMPORT_OUTPUT_PATH}/plan.json`}){
 if(!db||typeof db.prepare!=='function')throw TypeError('Read-only schema-7 database handle is required');
 if(typeof sourceMasterSha256!=='string'||!/^[a-f0-9]{64}$/iu.test(sourceMasterSha256))throw TypeError('Pinned master SHA-256 is required');
 const inputs=requiredInputBytes(inputBytesByPath),data=readBatches(inputs),{proposal,sourcefacts,candidates,factsById,lookupsById}=data;
 const before=baselineSnapshot(db);
 if(before.schemaVersion!==7)throw Error('Field import requires schema 7');
 if(db.prepare("SELECT 1 FROM build_metadata WHERE build_id=? AND key='approved-enrichment-import'").get(FIELD_IMPORT_MANIFEST_ID))
  throw Error('Field import manifest identity is already present in build metadata');
 const sourceRows=proposal.proposedFacts;
 array(sourceRows,'direct source observations',152);
 const ids=new Set();for(const row of sourceRows){if(ids.has(row.sourceFactId))throw Error(`Duplicate proposed source fact ${row.sourceFactId}`);ids.add(row.sourceFactId);}
 const approvedRows=sourceRows.filter(row=>row.proposedDisposition==='PROPOSE_B_SCOPED');
 const heldRows=sourceRows.filter(row=>row.proposedDisposition==='HOLD_C');
 if(approvedRows.length!==FIELD_IMPORT_LIMITS.approvedFacts||heldRows.length!==FIELD_IMPORT_LIMITS.heldFacts||
  sourceRows.some(row=>!['PROPOSE_B_SCOPED','HOLD_C'].includes(row.proposedDisposition)||row.rootDecision!=='PENDING'||row.importEligibleNow!==false))
  throw Error('B proposal disposition split or pending state differs from the pinned review');
 const candidateMap=candidateMappings(db,candidates,approvedRows);
 const candidateById=new Map(candidateMap.map(row=>[row.sourceCandidateId,row]));
 const artifactHashes=FIELD_IMPORT_INPUT_PINS.map(({path:inputPath,sha256})=>({path:inputPath,sha256,bytes:inputs.get(inputPath).bytes.byteLength}));
 const lookups=[];const sourceRecords=[];const licensedSources=[];const fieldAssertions=[];
 const lookupIds=new Set();const usedFactIds=new Set();
 for(const row of approvedRows){
  const fact=factsById.get(row.sourceFactId),candidate=candidateById.get(row.candidateId);
  if(!fact||!candidate||row.originalFact===undefined||JSON.stringify(row.originalFact)!==JSON.stringify(fact))throw Error(`Frozen source fact or candidate mapping differs: ${row.sourceFactId}`);
  if(row.sourceFactHashAlgorithm!==CANONICAL_SOURCE_FACT_HASH_METHOD||row.factHash!==canonicalSourceFactSha256(fact)||
    fact.id!==row.sourceFactId||fact.candidateId!==row.candidateId||fact.subjectKey!==row.subjectKey||fact.fieldPath!==row.fieldPath||
    !same(fact.value,row.value)||fact.sourceURL!==row.sourceScope.sourceURL||fact.retrieved!==row.sourceScope.retrieved||
    (fact.sourceLookupId??fact.sourceId)!==row.sourceScope.lookupId||row.sourceScope.sourceId!==fact.sourceId||
    row.sourceScope.lookupResult!==lookupsById.get(row.sourceScope.lookupId)?.result||row.sourceScope.source!==fact.source||
    row.sourceScope.localeTagsDeclaredBySource!==null||fact.confidence!=='C'||fact.verificationState!=='UNVERIFIED')
   throw Error(`B field proposal no longer matches its exact C source observation: ${row.sourceFactId}`);
  if(!FIELDS.has(fact.fieldPath))throw Error(`Unsupported direct source field: ${row.sourceFactId}`);
  const lookup=lookupsById.get(row.sourceScope.lookupId);
  if(!lookup||lookup.candidateId!==candidate.databaseCandidateId||lookup.reference!==fact.sourceURL||lookup.retrieved!==fact.retrieved||
    lookup.referenceOnly!==true||!['CONFIRMED','PARTIALLY_CONFIRMED'].includes(lookup.result))throw Error(`Field source lookup does not exactly match: ${row.sourceFactId}`);
  if(!lookupIds.has(lookup.id)){
   lookupIds.add(lookup.id);
   lookups.push({...lookup,inputArtifact:data.artifactPaths.sourcePath,inputArtifactSha256:inputs.get(data.artifactPaths.sourcePath).sha256,
    candidateId:candidate.databaseCandidateId,referenceOnly:true});
  }
  const serializedFactSha256=reviewedSourceFactSha256(fact),canonicalFactSha256=row.factHash;
  const regionScope=regionScopeFor(row),origin=sourceOrigin(fact.source);
  const id=`${FIELD_IMPORT_MANIFEST_ID}:assertion:${fact.id}`;
  const assertion={id,candidateId:candidate.databaseCandidateId,sourceCandidateId:row.candidateId,subjectKey:fact.subjectKey,
   fieldPath:fact.fieldPath,value:fact.value,regions:[],regionScope,origin,verificationState:'VERIFIED',confidence:'B',sourceIds:[fact.id],
   sourceFactHashes:{[fact.id]:serializedFactSha256},canonicalFactHashes:{[fact.id]:canonicalFactSha256},
   canonicalFactHashMethod:CANONICAL_SOURCE_FACT_HASH_METHOD,lookupIds:[lookup.id],surface:row.surface,
   representationKind:row.representationKind,alternativeGroupKey:row.alternativeGroupKey,sourceScope:row.sourceScope,
   proposalScopeModel:row.scopeModel};
  validateAssertion(assertion);
  if(db.prepare('SELECT 1 FROM lexical_field_assertions WHERE assertion_id=?').get(id))throw Error(`Field assertion already exists: ${id}`);
  if(db.prepare('SELECT 1 FROM evidence_records WHERE evidence_id=?').get(fact.id))throw Error(`Field evidence already exists: ${fact.id}`);
  if(db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(lookup.id))throw Error(`Field lookup already exists: ${lookup.id}`);
  const projection=assertionProjection(assertion);
  const source={id:fact.id,kind:'reference',strength:'medium',reference:fact.sourceURL,notes:fact.evidence};
  const sourceMetadata={evidenceId:fact.id,reference:fact.sourceURL,referenceOnly:true,maxConfidence:'B',
   attribution:`${fact.source} source reference; exact URL and retrieval date are preserved in the fact.`,retrieved:fact.retrieved,
   sourceFactSha256:serializedFactSha256,reuseLicenseStatus:'NOT_ASSESSED',fieldAssertions:[projection],
   sourceObservation:{sourceLookupId:lookup.id,inputArtifact:data.artifactPaths.sourcePath,
    inputArtifactSha256:inputs.get(data.artifactPaths.sourcePath).sha256,factId:fact.id,fact,
    canonicalFactSha256,canonicalFactHashMethod:CANONICAL_SOURCE_FACT_HASH_METHOD,regionScope,sourceScope:row.sourceScope,
    proposalScopeModel:row.scopeModel,representationKind:row.representationKind,alternativeGroupKey:row.alternativeGroupKey,surface:row.surface}};
  sourceRecords.push(source);licensedSources.push(sourceMetadata);
  fieldAssertions.push(assertion);usedFactIds.add(fact.id);
 }
 lookups.sort((left,right)=>left.id.localeCompare(right.id));sourceRecords.sort((left,right)=>left.id.localeCompare(right.id));
 licensedSources.sort((left,right)=>left.evidenceId.localeCompare(right.evidenceId));
 fieldAssertions.sort((left,right)=>left.id.localeCompare(right.id));
 if(fieldAssertions.length!==144||lookupIds.size!==46||sourceRecords.length!==144||usedFactIds.size!==144)throw Error('Exact field import row/lookup/evidence counts differ');
 for(const lookup of lookups)if(db.prepare('SELECT 1 FROM reference_lookup_cache WHERE lookup_id=?').get(lookup.id))throw Error(`Field lookup already exists: ${lookup.id}`);
 const held=heldRows.map(row=>({sourceFactId:row.sourceFactId,factHash:row.factHash,fieldPath:row.fieldPath,value:row.value,
  representationKind:row.representationKind,holdReason:row.holdReason})).sort((left,right)=>left.sourceFactId.localeCompare(right.sourceFactId));
 const derivedIds=sourcefacts.derivedFacts.map(fact=>fact.id).sort();
 if(derivedIds.length!==FIELD_IMPORT_LIMITS.excludedDerivedFacts||derivedIds.some(id=>ids.has(id)))throw Error('Derived C observations entered the direct-fact proposal');
 const nestedAiRows=candidates.candidates.flatMap(candidate=>candidate.assertions??[]);
 const candidateAiAssertionsSha256=hash(Buffer.from(JSON.stringify(nestedAiRows),'utf8'));
 const candidateTopLevelAssertionsSha256=hash(Buffer.from(JSON.stringify(candidates.assertions),'utf8'));
 const plan={schemaVersion:1,planType:FIELD_IMPORT_PLAN_TYPE,planId:FIELD_IMPORT_MANIFEST_ID,
  preparationState:'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',sourceMasterSha256:sourceMasterSha256.toLowerCase(),
  sourceApproval:{proposalId:proposal.proposalId,proposalSha256:inputs.get(data.artifactPaths.proposalPath).sha256,
   bManifestSha256:inputs.get(data.artifactPaths.proposalManifestPath).sha256},artifactHashes,
  baseline:before,candidateMappings:candidateMap,lookups,sources:sourceRecords,licensedSources,fieldAssertions,spellingPolicies:[],
  heldC:held,excludedDerivedC:{count:derivedIds.length,sourceFactIds:derivedIds,disposition:'RETAIN_C_UNVERIFIED_NOT_IMPORTED'},
  preservedAiCandidateAssertions:{nestedCount:nestedAiRows.length,nestedSha256:candidateAiAssertionsSha256,
   topLevelCount:candidates.assertions.length,topLevelSha256:candidateTopLevelAssertionsSha256,
   candidatePackageSha256:inputs.get(data.artifactPaths.candidatePath).sha256,importedCount:0,mutated:false},
  scopeContract:{kind:UNSPECIFIED_SOURCE_APPLICABILITY,sourceDeclaredRegions:null,regionalSpellingAcceptance:false,
   regions:[],candidateProposedRegionsSource:'formRegionsProposal when a surface is observed; otherwise lemmaRegionsProposal',
   runtimeLocaleScope:false,regionalPolicyExport:false},
  importEffects:{candidateRowsInserted:0,acceptedLexicalRecords:0,runtimeEligiblePromotions:0,spellingPoliciesInserted:0,
   wholeWordAcceptanceChanged:false,general87PacketImported:false}};
 const planBytes=jsonBytes(plan);
 if(planBytes.byteLength>FIELD_IMPORT_LIMITS.maxPlanBytes)throw Error('Field import plan exceeds its byte limit');
 const manifest={schemaVersion:1,manifestType:FIELD_IMPORT_MANIFEST_TYPE,manifestId:FIELD_IMPORT_MANIFEST_ID,
  reviewState:'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',schemaVersionRequired:7,sourceMasterSha256:sourceMasterSha256.toLowerCase(),
  planArtifact:{path:planArtifactPath,bytes:planBytes.byteLength,sha256:hash(planBytes)},
  inputArtifacts:artifactHashes,counts:{directSourceFacts:152,approvedB:fieldAssertions.length,heldC:held.length,
   excludedDerivedC:derivedIds.length,candidateMappings:candidateMap.length,lookups:lookups.length,evidenceRecords:sourceRecords.length,
   originalAiCandidateAssertions:nestedAiRows.length,originalAiAssertionsImported:0},
  hashes:{originalAiCandidateAssertionsSha256:candidateAiAssertionsSha256,originalAiTopLevelAssertionsSha256:candidateTopLevelAssertionsSha256,
   canonicalFactHashMethod:CANONICAL_SOURCE_FACT_HASH_METHOD,
   storageSourceFactHashMethod:'SHA-256 of UTF-8 JSON.stringify(sourceFact), preserving source property insertion order.'},
  noRuntimeOrLexicalPromotion:true,limits:FIELD_IMPORT_LIMITS};
 const manifestBytes=jsonBytes(manifest);
 if(manifestBytes.byteLength>FIELD_IMPORT_LIMITS.maxManifestBytes)throw Error('Field import manifest exceeds its byte limit');
 return {plan,planBytes,planSha256:hash(planBytes),manifest,manifestBytes,manifestSha256:hash(manifestBytes),inputs,baseline:before};
}

/** Verify a pending review bundle against exact inputs and the currently pinned database state. */
export function verifyFieldScopeImportBundle({manifestBytes,planBytes,expectedManifestSha256,inputBytesByPath,db,sourceMasterSha256}){
 if(!(manifestBytes instanceof Uint8Array)||!(planBytes instanceof Uint8Array))throw TypeError('Field import manifest and plan bytes are required');
 if(hash(manifestBytes)!==expectedManifestSha256.toLowerCase())throw Error('Field import manifest SHA-256 does not match the explicitly approved hash');
 const manifest=parse(manifestBytes,'field import manifest');
 if(manifest.manifestId!==FIELD_IMPORT_MANIFEST_ID||manifest.manifestType!==FIELD_IMPORT_MANIFEST_TYPE||
  manifest.reviewState!=='ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL'||manifest.planArtifact?.sha256!==hash(planBytes)||
  manifest.planArtifact?.bytes!==planBytes.byteLength||manifest.sourceMasterSha256!==sourceMasterSha256.toLowerCase())
  throw Error('Field import manifest identity, plan pin, or source Master baseline differs');
 if(planBytes.byteLength>FIELD_IMPORT_LIMITS.maxPlanBytes||manifestBytes.byteLength>FIELD_IMPORT_LIMITS.maxManifestBytes)
  throw Error('Field import bundle exceeds its byte limit');
 if(typeof manifest.planArtifact.path!=='string'||pathIsUnsafe(manifest.planArtifact.path))throw Error('Field import plan path must stay within the workspace');
 const recomputed=createFieldScopeImportPlan({inputBytesByPath,db,sourceMasterSha256,planArtifactPath:manifest.planArtifact.path});
 if(!Buffer.from(recomputed.planBytes).equals(Buffer.from(planBytes))||!Buffer.from(recomputed.manifestBytes).equals(Buffer.from(manifestBytes)))
  throw Error('Field import bundle differs from the exact pinned source facts or database mapping');
 return {...recomputed,manifestSha256:hash(manifestBytes),planSha256:hash(planBytes)};
}

function pathIsUnsafe(value){return value.startsWith('/')||/^[A-Za-z]:[\\/]/u.test(value)||value.split(/[\\/]/u).includes('..');}
