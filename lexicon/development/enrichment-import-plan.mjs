import {createHash} from 'node:crypto';
import {assertJsonSafe,digest,FIELDS,sha,text,validateAssertion,validateSpellingPolicy} from './enrichment-policy.mjs';

export const ROOT_APPROVED_SPELLING_PAIRS=Object.freeze([
 Object.freeze({surface:'nähmlich',target:'nämlich',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'seperat',target:'separat',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'Maschiene',target:'Maschine',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'Terasse',target:'Terrasse',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'Intresse',target:'Interesse',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'Reperatur',target:'Reparatur',status:'KNOWN_MISSPELLING',runtimePolicy:'FORBIDDEN_STANDARD_SPELLING',regions:Object.freeze(['DE','AT','CH'])}),
 Object.freeze({surface:'Fluß',target:'Fluss',status:'FORMER_STANDARD',runtimePolicy:'WARN',regions:Object.freeze(['DE','AT'])}),
 Object.freeze({surface:'Schloß',target:'Schloss',status:'FORMER_STANDARD',runtimePolicy:'WARN',regions:Object.freeze(['DE','AT'])}),
 Object.freeze({surface:'muß',target:'muss',status:'FORMER_STANDARD',runtimePolicy:'WARN',regions:Object.freeze(['DE','AT'])}),
 Object.freeze({surface:'Kuß',target:'Kuss',status:'FORMER_STANDARD',runtimePolicy:'WARN',regions:Object.freeze(['DE','AT'])})
]);

const fileSha=bytes=>createHash('sha256').update(bytes).digest('hex');
const factSha=fact=>createHash('sha256').update(JSON.stringify(assertJsonSafe(fact,'source fact',new Set())),'utf8').digest('hex');
const same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
function requiredArray(value,label,max){if(!Array.isArray(value)||value.length>max)throw TypeError(`Invalid ${label}`);return value;}
function uniqueMap(rows,key,label){const result=new Map();for(const row of rows){if(!row||typeof row!=='object'||typeof row[key]!=='string'||result.has(row[key]))throw Error(`Invalid or duplicate ${label}`);result.set(row[key],row);}return result;}
function regionList(value){return Array.isArray(value)&&value.length>0&&value.length<=3&&new Set(value).size===value.length&&value.every(region=>['DE','AT','CH'].includes(region));}

/** Validate byte-pinned inputs and construct a side-effect-free import plan. */
export function createApprovedSpellingImportPlan({manifestBytes,expectedApprovalSha256,artifactBytesByPath}){
 if(!(manifestBytes instanceof Uint8Array))throw TypeError('Approval manifest bytes are required');
 const approvalSha=fileSha(manifestBytes);sha(expectedApprovalSha256,'expected approval manifest SHA-256');
 if(approvalSha!==expectedApprovalSha256.toLowerCase())throw Error('Approval manifest SHA-256 does not match the explicitly approved hash');
 const manifest=JSON.parse(Buffer.from(manifestBytes).toString('utf8'));assertJsonSafe(manifest,'approval manifest',new Set());
 if(manifest.schemaVersion!==1||manifest.manifestType!=='draftbound-root-spelling-policy-approval'||
  manifest.manifestId!=='enrichment-spelling-policy-approval-20261006-v1')throw Error('Unsupported spelling approval manifest');
 if(!(artifactBytesByPath instanceof Map)||!Array.isArray(manifest.inputArtifacts)||manifest.inputArtifacts.length!==4)throw Error('Approval manifest must pin its four frozen/source-review inputs');
 const artifacts=new Map();
 for(const item of manifest.inputArtifacts){
  text(item.path,'approval artifact path',400);sha(item.sha256,'approval artifact SHA-256');
  if(artifacts.has(item.path))throw Error('Duplicate approval artifact path');
  const bytes=artifactBytesByPath.get(item.path);if(!(bytes instanceof Uint8Array))throw Error(`Approval artifact is missing: ${item.path}`);
  if(fileSha(bytes)!==item.sha256)throw Error(`Approval artifact hash mismatch: ${item.path}`);
  if(item.bytes!==bytes.byteLength)throw Error(`Approval artifact size mismatch: ${item.path}`);
  artifacts.set(item.path,{bytes,sha256:item.sha256});
 }
 if(artifactBytesByPath.size!==artifacts.size)throw Error('Unmanifested approval artifact supplied');
 const candidatePath=manifest.preservedAiProposalPackage?.path;
 const sourcePath=manifest.inputArtifacts.find(item=>item.path.includes('-sourcefacts.json')&&!item.path.includes('intresse-web'))?.path;
 const webPath=manifest.inputArtifacts.find(item=>item.path.includes('intresse-web-sourcefacts'))?.path;
 if(!candidatePath||!sourcePath||!webPath||!artifacts.has(candidatePath)||!artifacts.has(sourcePath)||!artifacts.has(webPath))throw Error('Approval manifest lacks the spelling candidate, sourcefacts, or Intresse web addendum');
 if(manifest.preservedAiProposalPackage.sha256!==artifacts.get(candidatePath).sha256)throw Error('AI package hash differs from the pinned candidate artifact');
 const candidate=JSON.parse(Buffer.from(artifacts.get(candidatePath).bytes).toString('utf8'));
 const sourcefacts=JSON.parse(Buffer.from(artifacts.get(sourcePath).bytes).toString('utf8'));
 const webAddendum=JSON.parse(Buffer.from(artifacts.get(webPath).bytes).toString('utf8'));
 const proposals=requiredArray(candidate.proposals,'source candidate proposals',20000);
 const aiRows=requiredArray(candidate.assertions,'source AI assertions',50000);
 const factsById=new Map();
 for(const fact of [...requiredArray(sourcefacts.confirmedFacts,'confirmed source facts',50000),...requiredArray(webAddendum.confirmedFacts,'Intresse web facts',5000)]){
  if(!fact||typeof fact.id!=='string'||factsById.has(fact.id))throw Error('Duplicate or malformed source-fact id');
  factsById.set(fact.id,fact);
 }
 const lookupsById=uniqueMap([...requiredArray(sourcefacts.lookups,'source lookups',50000),...requiredArray(webAddendum.lookups,'web lookups',5000)],'id','source lookup id');
 const proposalsById=uniqueMap(proposals,'id','candidate id');
 const aiById=uniqueMap(aiRows,'id','original AI assertion id');
 const expectedPairs=new Map(ROOT_APPROVED_SPELLING_PAIRS.map(pair=>[pair.surface,pair]));
 const pairBySurface=uniqueMap(requiredArray(sourcefacts.policyPairs,'frozen spelling pairs',100),'surface','frozen policy pair');
 const inputHashByPath=new Map([...artifacts].map(([file,artifact])=>[file,artifact.sha256]));
 if(manifest.counts?.spellingPolicyRows!==26||manifest.approvedSpellingPolicies?.length!==26||
   manifest.approvedFieldAssertions?.length!==11||manifest.approvedSourceObservations?.length!==11)throw Error('Approval row counts do not match the reviewed scope');
 if(candidate.proposals.length!==manifest.counts.aiCandidateProposals||candidate.assertions.length!==manifest.counts.aiAssertionsPreserved||
   manifest.runtimeEligibilityGranted!==false||manifest.wholeWordAcceptanceChanged!==false)throw Error('AI preservation or no-acceptance guard differs');

 const observations=manifest.approvedSourceObservations;
 const observationByFact=new Map();
 for(const observation of observations){
  const fact=factsById.get(observation.sourceFactId);if(!fact||observationByFact.has(observation.sourceFactId))throw Error('Approved source fact is missing or duplicated');
  const hash=factSha(fact);
  if(observation.sourceFactSha256!==hash||!inputHashByPath.has(observation.inputArtifact))throw Error('Approved source-fact hash or artifact pin differs');
  if(observation.subjectKey!==fact.subjectKey||observation.fieldPath!==fact.fieldPath||!same(observation.value,fact.value)||
   observation.sourceURL!==fact.sourceURL||observation.retrieved!==fact.retrieved||observation.evidence!==fact.evidence||
   observation.sourceLookupId!==(fact.sourceLookupId??fact.sourceId)||observation.candidateId!==fact.candidateId||
   !regionList(observation.regions)||!['IDS_REFERENCE','DUDEN_REFERENCE','OPEN_REFERENCE'].includes(observation.origin)||
   observation.verificationState!=='VERIFIED'||observation.confidence!=='B')throw Error(`Approved source observation differs from its exact source fact: ${observation.sourceFactId}`);
  if(inputHashByPath.get(observation.inputArtifact)!==artifacts.get(observation.inputArtifact)?.sha256)throw Error('Source observation artifact is not pinned');
  observationByFact.set(observation.sourceFactId,{observation,fact});
  const lookup=lookupsById.get(observation.sourceLookupId);
  if(!lookup||lookup.candidateId!==observation.candidateId||lookup.reference!==fact.sourceURL||lookup.result!=='CONFIRMED')throw Error('Approved source observation lookup mapping differs');
  const originalAiIds=requiredArray(observation.originalAiAssertionIds,'original AI assertion IDs',20);
  const originalAiClaims=requiredArray(observation.originalAiClaims,'original AI claims',20);
  if(!originalAiIds.length||!same(originalAiClaims.map(claim=>claim.id),originalAiIds)||
   originalAiClaims.some(claim=>{const ai=aiById.get(claim.id);return !ai||ai.candidateId!==observation.candidateId||
    !same(claim,{id:ai.id,subjectKey:ai.subjectKey,fieldPath:ai.fieldPath,value:ai.value,regions:ai.regions,
     origin:ai.origin,verificationState:ai.verificationState,confidence:ai.confidence})||
    ai.origin!=='AI_CANDIDATE'||ai.verificationState!=='UNVERIFIED'||ai.confidence!=='C';})||
   typeof observation.originalAiLinkage!=='string'||!observation.originalAiLinkage.includes('Candidate lineage only'))
   throw Error('Approved source observation does not retain the original C AI claim separately');
 }
 const fieldAssertions=requiredArray(manifest.approvedFieldAssertions,'approved source field assertions',100);
 const fieldBySourceId=new Map();
 for(const assertion of fieldAssertions){
  const sourceId=assertion.sourceIds?.[0],matched=observationByFact.get(sourceId);
  if(!matched||fieldBySourceId.has(sourceId)||assertion.sourceIds.length!==1)throw Error('Approved direct field assertion must bind one exact source fact');
  const {observation}=matched;
  if(assertion.originalCandidateId!==observation.candidateId||assertion.subjectKey!==observation.subjectKey||assertion.fieldPath!==observation.fieldPath||
   !same(assertion.value,observation.value)||!same(assertion.regions,observation.regions)||assertion.origin!==observation.origin||
   assertion.verificationState!=='VERIFIED'||assertion.confidence!=='B'||assertion.sourceFactHashes?.[sourceId]!==observation.sourceFactSha256||
   !same(assertion.lookupIds,[observation.sourceLookupId])||!same(assertion.originalAiAssertionIds,observation.originalAiAssertionIds)||
   !same(assertion.originalAiClaims,observation.originalAiClaims)||assertion.originalAiLinkage!==observation.originalAiLinkage)throw Error('Approved field assertion is not an exact projection of its source observation');
  if(observation.qualifiers){if(!same(assertion.qualifiers,observation.qualifiers))throw Error('Approved field assertion lost source qualifiers');}
  else if(Object.hasOwn(assertion,'qualifiers'))throw Error('Approved field assertion added unsupported qualifiers');
  if(!same(assertion.surfaceScope,{exactSurface:observation.subjectKey,scopeMeaning:'exact source-observed spelling item'}))throw Error('Approved field assertion lost exact surface scope');
  validateAssertion(assertion);fieldBySourceId.set(sourceId,assertion);
 }
 if(fieldBySourceId.size!==observationByFact.size)throw Error('Every direct source observation requires its own field assertion');

 const approvedPolicies=requiredArray(manifest.approvedSpellingPolicies,'approved spelling policies',100);
 const actualRows=new Map();
 for(const policy of approvedPolicies){
  const base=expectedPairs.get(policy.surface),staged=pairBySurface.get(policy.surface),proposal=staged&&proposalsById.get(staged.candidateId);
  if(!base||!staged||!proposal||actualRows.has(`${policy.surface}\0${policy.region}`))throw Error('Unexpected or duplicate root-approved spelling row');
  if(!same(policy.regions,[policy.region]))throw Error('Spelling row region list is inconsistent');
  if(policy.status!==base.status||policy.runtimePolicy!==base.runtimePolicy||!same(policy.targets,[base.target])||
    !base.regions.includes(policy.region)||policy.originalCandidateId!==staged.candidateId||
    !same(policy.originalAiAssertionIds,aiRows.filter(row=>row.candidateId===staged.candidateId).map(row=>row.id)))throw Error(`Spelling policy differs from exact Root approval: ${policy.surface}/${policy.region}`);
  const expectedFacts=[...factsById.values()].filter(fact=>fact.candidateId===staged.candidateId&&fact.subjectKey===policy.surface&&fact.fieldPath==='status'&&fact.value===policy.status);
  if(policy.surface==='Intresse'){
   const web=factsById.get('enrichment-spelling-policy-20261006-v1:lookup:duden-intresse-interresse-variant:fact:wrong-variant-target');
   if(!web||web.mainErrorHeadword!=='Interresse'||web.otherIncorrectVariant!=='Intresse'||web.correctionTarget!=='Interesse'||web.sourceSection!=='Weitere falsche Varianten'||
    !expectedFacts.some(fact=>fact.id===web.id))throw Error('Intresse web observation relation is not retained exactly');
   if(expectedFacts.some(fact=>fact.id===web.id)){}else expectedFacts.push(web);
  }
  const expectedSourceIds=expectedFacts.map(fact=>fact.id).sort();
  if(!same([...policy.sourceIds].sort(),expectedSourceIds)||!same(Object.keys(policy.sourceFactHashes??{}).sort(),expectedSourceIds))throw Error(`Spelling policy source list differs: ${policy.surface}`);
  for(const fact of expectedFacts)if(policy.sourceFactHashes[fact.id]!==factSha(fact))throw Error(`Spelling policy source-fact hash differs: ${fact.id}`);
  if(!same(policy.lookupIds,expectedFacts.map(fact=>fact.sourceLookupId??fact.sourceId)))throw Error(`Spelling policy lookup list differs: ${policy.surface}`);
  if(!same(policy.surfaceScope,{exactSurface:policy.surface,scopeMeaning:'exact source-observed spelling item'}))throw Error('Spelling policy lost exact surface scope');
  validateSpellingPolicy(policy);actualRows.set(`${policy.surface}\0${policy.region}`,policy);
 }
 const expectedRowCount=ROOT_APPROVED_SPELLING_PAIRS.reduce((count,pair)=>count+pair.regions.length,0);
 if(actualRows.size!==expectedRowCount||expectedRowCount!==26)throw Error('The import must contain exactly the 26 approved regional policy rows');
 for(const pair of ROOT_APPROVED_SPELLING_PAIRS)for(const region of pair.regions)if(!actualRows.has(`${pair.surface}\0${region}`))throw Error(`Missing Root-approved row ${pair.surface}/${region}`);
 if(actualRows.size!==26||actualRows.has('Interresse\0DE')||actualRows.has('Interresse\0AT')||actualRows.has('Interresse\0CH'))throw Error('Unapproved spelling policy included');

 const candidateBatch={batchId:candidate.batchId,name:candidate.name??candidate.batchId,model:candidate.model,
  createdAt:candidate.generatedAt,provenanceKind:'ai-hypothesis',lexicalApproval:false,runtimeEligible:false,
  candidates:proposals,inputArtifact:{path:candidatePath,sha256:artifacts.get(candidatePath).sha256},sourceArtifact:candidate};
 const sourceRecords=[],licensedSources=[];
 for(const {observation,fact} of observationByFact.values()){
  const source={id:fact.id,kind:'reference',strength:'medium',reference:fact.sourceURL,notes:fact.evidence};
  const matchingAssertions=fieldAssertions.filter(assertion=>assertion.sourceIds.includes(fact.id)).map(assertion=>({
   subjectKey:assertion.subjectKey,fieldPath:assertion.fieldPath,value:assertion.value,regions:assertion.regions,
   ...(Object.hasOwn(assertion,'qualifiers')?{qualifiers:assertion.qualifiers}:{}),
   ...(Object.hasOwn(assertion,'senseScope')?{senseScope:assertion.senseScope}:{}),
   ...(Object.hasOwn(assertion,'surfaceScope')?{surfaceScope:assertion.surfaceScope}:{})
  }));
  const matchingPolicies=approvedPolicies.filter(policy=>policy.sourceIds.includes(fact.id)).map(policy=>({
   surface:policy.surface,region:policy.region,status:policy.status,runtimePolicy:policy.runtimePolicy,targets:policy.targets,
   ...(Object.hasOwn(policy,'qualifiers')?{qualifiers:policy.qualifiers}:{}),
   ...(Object.hasOwn(policy,'senseScope')?{senseScope:policy.senseScope}:{}),
   ...(Object.hasOwn(policy,'surfaceScope')?{surfaceScope:policy.surfaceScope}:{})
  }));
  sourceRecords.push(source);
  licensedSources.push({evidenceId:fact.id,reference:fact.sourceURL,referenceOnly:true,maxConfidence:'B',
   attribution:'Duden candidate-driven reference observation reviewed for this exact lexical field only',
   sourceRevision:`${observation.sourceLookupId}:${observation.sourceFactSha256}`,
   sourceFactSha256:observation.sourceFactSha256,fieldAssertions:matchingAssertions,spellingPolicies:matchingPolicies,
   sourceObservation:{sourceLookupId:observation.sourceLookupId,inputArtifact:observation.inputArtifact,
    inputArtifactSha256:inputHashByPath.get(observation.inputArtifact),factId:fact.id,fact}});
 }
 const checks=[];
 for(const lookup of lookupsById.values()){
  const inputArtifact=lookup.id===webAddendum.lookups[0].id?webPath:sourcePath;
  const originalLookupKey=lookup.lookupKey;
  const scopeHash=digest({source:lookup.source,lookupKey:originalLookupKey,reference:lookup.reference,inputArtifactSha256:inputHashByPath.get(inputArtifact)}).slice(0,32);
  checks.push({...lookup,id:lookup.id,candidateId:lookup.candidateId,source:lookup.source,
   lookupKey:`${lookup.source}:enrichment:${scopeHash}`,originalLookupKey,reference:lookup.reference,
   retrieved:lookup.retrieved,result:lookup.result,referenceOnly:true,inputArtifact,inputArtifactSha256:inputHashByPath.get(inputArtifact)});
 }
 const supportedAiAssertions=aiRows.filter(assertion=>FIELDS.has(assertion.fieldPath)).map(assertion=>{
  const proposal=proposalsById.get(assertion.candidateId);if(!proposal)throw Error(`AI assertion candidate is missing: ${assertion.id}`);
  const input={...assertion,origin:'AI_CANDIDATE',verificationState:'UNVERIFIED',confidence:'C',sourceIds:[],
   candidateId:proposal.id,originalCandidateId:proposal.id,originalAssertionId:assertion.id};
  validateAssertion(input);return input;
 });
 if(supportedAiAssertions.some(assertion=>assertion.origin!=='AI_CANDIDATE'||assertion.verificationState!=='UNVERIFIED'||assertion.confidence!=='C'||assertion.sourceIds.length))throw Error('AI proposals cannot certify themselves');
 return {manifest,manifestSha256:approvalSha,artifactHashes:manifest.inputArtifacts.map(({path,sha256})=>({path,sha256})),
  candidateBatch,checks,sourceRecords,licensedSources,
  originalCandidateIds:proposals.map(proposal=>proposal.id),
  aiAssertions:supportedAiAssertions,fieldAssertions,policies:approvedPolicies};
}

export function bindApprovedImportPlan(plan,candidateBatchResult){
 const mappings=candidateBatchResult?.mappings;
 if(!Array.isArray(mappings)||mappings.length!==plan.originalCandidateIds.length)throw Error('Candidate import mapping count differs from the pinned AI proposal batch');
 const candidateIds=new Map();
 for(let index=0;index<plan.originalCandidateIds.length;index++){
  const originalId=plan.originalCandidateIds[index],mapping=mappings[index];
  if(!mapping||typeof mapping.id!=='string'||mapping.original!==plan.candidateBatch.candidates[index].surface)throw Error('Candidate ID mapping does not match original package order');
  candidateIds.set(originalId,mapping.id);
 }
 const remapAssertion=assertion=>({...assertion,candidateId:candidateIds.get(assertion.originalCandidateId??assertion.candidateId)});
 const checks=plan.checks.map(check=>({...check,candidateId:candidateIds.get(check.candidateId)}));
 if(checks.some(check=>!check.candidateId))throw Error('Reference check candidate mapping is missing');
 const assertions=[...plan.aiAssertions.map(remapAssertion),...plan.fieldAssertions.map(remapAssertion)];
 if(assertions.some(assertion=>!assertion.candidateId))throw Error('Field assertion candidate mapping is missing');
 return {manifestId:plan.manifest.manifestId,manifestSha256:plan.manifestSha256,artifactHashes:plan.artifactHashes,
  checks,assertions,policies:plan.policies,sources:plan.sourceRecords,candidateIds:Object.fromEntries(candidateIds)};
}
