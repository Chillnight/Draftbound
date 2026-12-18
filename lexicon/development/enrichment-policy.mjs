import {createHash} from 'node:crypto';
import {assertReviewedSourceEvidence,CANONICAL_SOURCE_FACT_HASH_METHOD} from '../storage/evidence-policy.mjs';
export function assertJsonSafe(value,label='JSON value',stack=new Set()){
 const visit=(item,path)=>{
  if(item===null||typeof item==='string'||typeof item==='boolean')return;
  if(typeof item==='number'){if(!Number.isFinite(item))throw TypeError(`Non-finite ${label} at ${path}`);return;}
  if(typeof item!=='object')throw TypeError(`Non-JSON ${label} value at ${path}`);
  if(stack.has(item))throw TypeError(`Cyclic ${label} at ${path}`);
  const prototype=Object.getPrototypeOf(item);
  if(Array.isArray(item)){
   if(prototype!==Array.prototype)throw TypeError(`Non-plain array in ${label} at ${path}`);
   const keys=Reflect.ownKeys(item);
   if(keys.some(key=>typeof key==='symbol'||(key!=='length'&&!/^(0|[1-9][0-9]*)$/u.test(key))))throw TypeError(`Array has non-index properties in ${label} at ${path}`);
   if(keys.length!==item.length+1)throw TypeError(`Sparse array in ${label} at ${path}`);
   stack.add(item);
   for(let index=0;index<item.length;index++){
    const descriptor=Object.getOwnPropertyDescriptor(item,String(index));
    if(!descriptor||!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw TypeError(`Hidden or accessor array value in ${label} at ${path}[${index}]`);
    visit(descriptor.value,`${path}[${index}]`);
   }
   stack.delete(item);
   return;
  }
  if(prototype!==Object.prototype&&prototype!==null)throw TypeError(`Non-plain object in ${label} at ${path}`);
  const keys=Reflect.ownKeys(item);
  if(keys.some(key=>typeof key==='symbol'))throw TypeError(`Symbol key in ${label} at ${path}`);
  stack.add(item);
  for(const key of keys){
   const descriptor=Object.getOwnPropertyDescriptor(item,key);
   if(!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw TypeError(`Hidden or accessor property in ${label} at ${path}.${key}`);
   visit(descriptor.value,`${path}.${key}`);
  }
  stack.delete(item);
 };
 visit(value,'$');
 return value;
}
export const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(assertJsonSafe(value,'digest input',new Set()))).digest('hex');
export const FIELDS=new Set(['spelling','lemma','pos','gender','number','case','finite','person','tense','mood',
 'infinitive','presentStem','thirdPersonSingular','preterite','pastParticiple','imperative','auxiliary','separablePrefix',
 'verbClass','comparative','superlative','indeclinable','register','status','regions','domain','plural','genitive','forms','declension','governmentCase']);
export const ORIGINS=new Set(['AI_CANDIDATE','RFDR_OFFICIAL','HUNSPELL_FRAMI','IDS_REFERENCE','DUDEN_REFERENCE','DRAFTBOUND_VALIDATED','DRAFTBOUND_AUTHORED','OPEN_REFERENCE']);
export const STATES=new Set(['UNVERIFIED','PARTIALLY_VERIFIED','VERIFIED','CONFLICTING']);
export const DIRECT_REFERENCE_ORIGINS=new Set(['IDS_REFERENCE','DUDEN_REFERENCE','OPEN_REFERENCE']);
export const ORTHOGRAPHIC_STATUSES=new Set(['CURRENT_STANDARD','ALLOWED_VARIANT','REGIONAL_STANDARD','COLLOQUIAL','HISTORICAL',
 'FORMER_STANDARD','NONSTANDARD','KNOWN_MISSPELLING','PROPER_NAME','GENRE_SPECIFIC','TECHNICAL','UNCERTAIN']);
export function text(value,label,max=2000){if(typeof value!=='string'||!value.trim()||value.length>max)throw TypeError(`Invalid ${label}`);return value;}
function denseArray(value,label,max,{allowEmpty=false}={}){
 if(!Array.isArray(value)||value.length>max||(!allowEmpty&&!value.length)||Reflect.ownKeys(value).length!==value.length+1)throw TypeError(`Invalid ${label}`);
 for(let index=0;index<value.length;index++){
  const descriptor=Object.getOwnPropertyDescriptor(value,String(index));
  if(!descriptor||!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw TypeError(`Invalid ${label}`);
 }
 return value;
}
function boundedUniqueIds(value,label,maxCount,maxLength=160,{allowEmpty=false}={}){
 denseArray(value,label,maxCount,{allowEmpty});
 value.forEach(id=>text(id,label,maxLength));
 if(new Set(value).size!==value.length)throw TypeError(`Duplicate ${label}`);
 return value;
}
function sourceFactHashMap(value,sourceIds,label,{required=false}={}){
 if(value===undefined){if(required)throw Error(`${label} are required for verified direct-source facts`);return;}
 json(value,label,8000);
 if(!value||Array.isArray(value)||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)throw TypeError(`Invalid ${label}`);
 const keys=Object.keys(value);
 if(keys.length!==sourceIds.length||keys.some(id=>!sourceIds.includes(id)))throw Error(`${label} must bind exactly the listed source IDs`);
 for(const id of keys)sha(value[id],`${label} hash for ${id}`);
}
const exactOptionalScope=(assertion,fact,key)=>Object.hasOwn(assertion,key)===Object.hasOwn(fact,key)&&
 (!Object.hasOwn(assertion,key)||JSON.stringify(assertion[key])===JSON.stringify(fact[key]));
export function regions(value){denseArray(value,'regions',3);if(value.some(v=>!['AT','DE','CH'].includes(v))||new Set(value).size!==value.length)throw TypeError('Invalid regions');return value;}
export function sha(value,label='checksum'){if(typeof value!=='string'||!/^[a-f0-9]{64}$/iu.test(value))throw TypeError(`Invalid ${label}`);return value.toLowerCase();}
export function json(value,label,max=16000){assertJsonSafe(value,label,new Set());const result=JSON.stringify(value);if(typeof result!=='string'||Buffer.byteLength(result)>max)throw TypeError(`Invalid bounded ${label}`);return result;}
export const UNSPECIFIED_SOURCE_APPLICABILITY='UNSPECIFIED_SOURCE_APPLICABILITY';
function validateAssertionRegionScope(input){
 if(!Array.isArray(input.regions))throw TypeError('Invalid regions');
 if(input.regions.length){regions(input.regions);if(Object.hasOwn(input,'regionScope'))throw Error('Explicit regionScope is reserved for unspecified source applicability');return;}
 const scope=input.regionScope;
 if(!scope||Array.isArray(scope)||typeof scope!=='object'||Object.getPrototypeOf(scope)!==Object.prototype||
  !exactKeys(scope,['kind','candidateProposedRegions','sourceDeclaredRegions','regionalSpellingAcceptance'])||
  scope.kind!==UNSPECIFIED_SOURCE_APPLICABILITY||scope.sourceDeclaredRegions!==null||scope.regionalSpellingAcceptance!==false)
  throw Error('Empty regions require the exact unspecified source-applicability scope contract');
 regions(scope.candidateProposedRegions);
 if(!DIRECT_REFERENCE_ORIGINS.has(input.origin)||input.verificationState!=='VERIFIED'||input.confidence!=='B'||
  input.sourceIds?.length!==1||input.lookupIds?.length!==1)
  throw Error('Empty regions are limited to exact B/VERIFIED single-source reference-field observations');
}
function exactKeys(value,keys){const actual=Object.keys(value).sort();return actual.length===keys.length&&actual.every((key,index)=>key===keys.slice().sort()[index]);}
export function validateAssertion(input){
 json(input,'field assertion',32000);
 text(input.id,'assertion id',200);text(input.subjectKey,'assertion subject',200);
 if(!FIELDS.has(input.fieldPath)||!ORIGINS.has(input.origin)||!STATES.has(input.verificationState)||!['A','B','C','D'].includes(input.confidence))throw Error('Invalid assertion classification');
 validateAssertionRegionScope(input);
 if(!Object.hasOwn(input,'value'))throw Error('Unknown field values must remain absent, not verified null');
 json(input.value,'assertion value');
 if(input.value===null)throw Error('Unknown values must remain absent, not verified null');
 if(input.fieldPath==='pos'&&input.value==='unknown'&&input.verificationState==='VERIFIED')throw Error('Unknown POS cannot be stored as a verified grammatical fact');
 if(['finite','indeclinable'].includes(input.fieldPath)&&typeof input.value!=='boolean')throw Error('Boolean field requires a boolean');
 const enums={pos:['noun','verb','adjective','adverb','pronoun','determiner','preposition','conjunction','particle','interjection','numeral','abbreviation','proper-name','foreign-expression','phrase','unknown'],
  gender:['masculine','feminine','neuter'],number:['singular','plural'],case:['nominative','genitive','dative','accusative'],person:['first','second','third'],
  tense:['present','preterite','perfect','pluperfect','future','future-perfect'],mood:['indicative','subjunctive-i','subjunctive-ii','imperative','participle'],verbClass:['strong','weak','mixed'],auxiliary:['haben','sein']};
 if(enums[input.fieldPath]&&!enums[input.fieldPath].includes(input.value))throw Error('Invalid typed assertion value');
 if(input.fieldPath==='governmentCase'){
  const values=typeof input.value==='string'?[input.value]:Array.isArray(input.value)?input.value:[];
  if(!values.length||values.length>4||values.some(value=>!enums.case.includes(value)))throw Error('Invalid government case');
 }
 if(input.origin==='AI_CANDIDATE'&&(input.verificationState!=='UNVERIFIED'||input.confidence!=='C'))throw Error('AI proposals cannot certify their own assertions');
 if(input.verificationState==='VERIFIED'&&!['A','B'].includes(input.confidence))throw Error('Verified assertions require A/B confidence');
 boundedUniqueIds(input.sourceIds,'assertion source IDs',30,160,{allowEmpty:true});
 for(const scope of ['qualifiers','senseScope','surfaceScope','regionScope','sourceScope','proposalScopeModel'])if(Object.hasOwn(input,scope))json(input[scope],`assertion ${scope}`,6000);
 if(Object.hasOwn(input,'representationKind'))text(input.representationKind,'assertion representation kind',100);
 if(Object.hasOwn(input,'alternativeGroupKey')&&input.alternativeGroupKey!==null)text(input.alternativeGroupKey,'assertion alternative group',300);
 if(Object.hasOwn(input,'surface')&&input.surface!==null)text(input.surface,'assertion source surface',300);
 sourceFactHashMap(input.sourceFactHashes,input.sourceIds,'assertion source-fact hashes',{
  required:input.verificationState==='VERIFIED'&&DIRECT_REFERENCE_ORIGINS.has(input.origin)
 });
 sourceFactHashMap(input.canonicalFactHashes,input.sourceIds,'assertion canonical source-fact hashes',{
  required:input.regions.length===0
 });
 if(input.regions.length===0&&input.canonicalFactHashMethod!==CANONICAL_SOURCE_FACT_HASH_METHOD)
  throw Error('Empty-region assertion must preserve the canonical source-fact hash method separately');
 if(input.sourceRoles!==undefined){
  json(input.sourceRoles,'assertion source roles',6000);
  if(!input.sourceRoles||Array.isArray(input.sourceRoles)||typeof input.sourceRoles!=='object'||
   Object.entries(input.sourceRoles).some(([id,role])=>!input.sourceIds.includes(id)||!['supports','contradicts','context'].includes(role)))throw Error('Invalid source evidence roles');
  if(input.verificationState==='VERIFIED'&&Object.values(input.sourceRoles).some(role=>role!=='supports'))throw Error('Conflicting evidence cannot certify a field assertion');
 }
 if(input.verificationState==='VERIFIED'&&!input.sourceIds.length)throw Error('Verified assertions require field-specific evidence');
 if(input.lookupIds!==undefined)boundedUniqueIds(input.lookupIds,'assertion lookup IDs',30,200,{allowEmpty:true});
 return input;
}
export function assertFieldEvidence(assertion,source,metadata){
 if(assertion.verificationState!=='VERIFIED')return;
 assertReviewedSourceEvidence(source,metadata,{confidence:assertion.confidence});
 const observation=metadata.sourceObservation;
 if(observation&&['regionScope','sourceScope','proposalScopeModel','representationKind','alternativeGroupKey','surface']
  .some(key=>!exactOptionalScope(assertion,observation,key)))
  throw Error(`Source ${source.id} does not retain its exact field representation and source scope`);
 if(assertion.regions.length===0){
  if(!observation||JSON.stringify(observation.regionScope)!==JSON.stringify(assertion.regionScope))
   throw Error(`Source ${source.id} does not retain the exact empty-region scope contract`);
  if(observation.canonicalFactHashMethod!==assertion.canonicalFactHashMethod||
    observation.canonicalFactSha256!==assertion.canonicalFactHashes?.[source.id])
   throw Error(`Source ${source.id} canonical hash does not match the assertion's separate canonical pin`);
 }
 const facts=metadata.fieldAssertions;
 if(DIRECT_REFERENCE_ORIGINS.has(assertion.origin)){
  const pinned=assertion.sourceFactHashes?.[source.id];
  if(!pinned||pinned!==metadata.sourceFactSha256)throw Error(`Source ${source.id} does not match the approved source-fact hash`);
 }
 if(!Array.isArray(facts)||!facts.some(fact=>fact.subjectKey===assertion.subjectKey&&fact.fieldPath===assertion.fieldPath&&
   JSON.stringify(fact.value)===JSON.stringify(assertion.value)&&JSON.stringify(fact.regions)===JSON.stringify(assertion.regions)&&
   ['qualifiers','senseScope','surfaceScope','regionScope','sourceScope','proposalScopeModel','representationKind','alternativeGroupKey','surface','canonicalFactHashes','canonicalFactHashMethod']
    .every(key=>exactOptionalScope(assertion,fact,key))))
  throw Error(`Source ${source.id} does not confirm this exact field/value/region assertion`);
 if(assertion.confidence==='A'&&metadata.maxConfidence==='B')throw Error('Field assertion exceeds reference confidence ceiling');
 if(metadata.referenceOnly===true&&assertion.origin==='RFDR_OFFICIAL')throw Error('A reference-only lookup cannot become normative official evidence');
}
export function validateSpellingPolicy(input){
 json(input,'spelling policy',32000);
 text(input.id,'spelling policy id',200);text(input.surface,'spelling surface',100);
 if(input.surface!==input.surface.normalize('NFC'))throw Error('Spelling surface requires NFC');
 if(!['AT','DE','CH'].includes(input.region)||!ORTHOGRAPHIC_STATUSES.has(input.status)||!['ACCEPT','WARN','FORBIDDEN_STANDARD_SPELLING','REVIEW'].includes(input.runtimePolicy)||
  !STATES.has(input.verificationState)||!['A','B','C','D'].includes(input.confidence))throw Error('Invalid spelling policy classification');
 if(input.regions!==undefined&&(regions(input.regions).length!==1||input.regions[0]!==input.region))throw Error('Spelling policy region list must name exactly its policy region');
 denseArray(input.targets,'correction targets',12,{allowEmpty:true});
 if(input.targets.some(target=>typeof target!=='string'||!target||target.length>100||target!==target.normalize('NFC')||target===input.surface))throw Error('Invalid correction targets');
 boundedUniqueIds(input.sourceIds,'spelling source IDs',30,160,{allowEmpty:true});
 if(input.lookupIds!==undefined)boundedUniqueIds(input.lookupIds,'spelling policy lookup IDs',30,200,{allowEmpty:true});
 for(const scope of ['qualifiers','senseScope','surfaceScope'])if(Object.hasOwn(input,scope))json(input[scope],`spelling policy ${scope}`,6000);
 sourceFactHashMap(input.sourceFactHashes,input.sourceIds,'spelling-policy source-fact hashes',{
  required:input.verificationState==='VERIFIED'&&input.sourceIds.length>0
 });
 const globallyValidHomographs=new Set(['seid','seit','das','dass','wider','wieder']);
 if(input.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING'&&globallyValidHomographs.has(input.surface.toLocaleLowerCase('de-DE')))throw Error('A valid homograph cannot be globally forbidden as a spelling error');
 if(input.runtimePolicy!=='REVIEW'&&(input.verificationState!=='VERIFIED'||!['A','B'].includes(input.confidence)||!input.sourceIds.length))throw Error('Operational spelling policies require verified A/B evidence');
 if(['FORMER_STANDARD','HISTORICAL'].includes(input.status)&&!['WARN','REVIEW'].includes(input.runtimePolicy))throw Error('Historical spelling is not a global misspelling');
 if(input.status==='KNOWN_MISSPELLING'&&!['FORBIDDEN_STANDARD_SPELLING','REVIEW'].includes(input.runtimePolicy))throw Error('A known misspelling is not accepted vocabulary');
 if(input.status==='NONSTANDARD'&&input.runtimePolicy==='ACCEPT')throw Error('Nonstandard spelling is not current standard acceptance');
 if(input.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING'&&(input.status!=='KNOWN_MISSPELLING'||!input.targets.length))throw Error('Forbidden current-standard spelling requires a known error and correction targets');
 return input;
}
export function assertSpellingPolicyEvidence(policy,source,metadata){
 assertReviewedSourceEvidence(source,metadata,{confidence:policy.confidence});
 if(policy.verificationState==='VERIFIED'){
  const pinned=policy.sourceFactHashes?.[source.id];
  if(!pinned||pinned!==metadata.sourceFactSha256)throw Error(`Source ${source.id} does not match the approved source-fact hash`);
 }
 if(policy.runtimePolicy!=='REVIEW'){
  const match=metadata.spellingPolicies?.some(fact=>fact.surface===policy.surface&&fact.region===policy.region&&
   fact.status===policy.status&&fact.runtimePolicy===policy.runtimePolicy&&JSON.stringify(fact.targets)===JSON.stringify(policy.targets)&&
   ['qualifiers','senseScope','surfaceScope'].every(key=>exactOptionalScope(policy,fact,key)));
  if(!match)throw Error('Source does not confirm this exact spelling policy and scope');
  if(policy.confidence==='A'&&metadata.maxConfidence==='B')throw Error('Spelling policy exceeds source confidence ceiling');
 }
 if(metadata.referenceOnly===true&&policy.origin==='RFDR_OFFICIAL')throw Error('A reference-only lookup cannot become normative official evidence');
}
