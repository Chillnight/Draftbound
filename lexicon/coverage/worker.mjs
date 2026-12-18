import {parentPort,workerData} from 'node:worker_threads';
import {openLexiconReader} from '../storage/store.mjs';import {normalizeCandidate,classifyCoverage} from './classify.mjs';import {createLazyGermanSpelling} from '../../desktop/german-spelling.mjs';import {buildLexicon,resolveLexiconEntry} from '../../language-engine/lexicons.mjs';
// Oracle: this worker only handles German locales (de-AT/de-DE/de-CH), which are checked by the production German speller
// (Draftbound Orthos, same adapter as the utility; loaded lazily). The field name hunspellAccepted (classify.mjs, the
// coverage DB CHECK constraints and the stored oracle label 'production_hunspell') is kept for compatibility: for German it
// means "accepted by the production German speller (Orthos)". Renaming it is a schema change, not done here.
const germanSpelling=createLazyGermanSpelling();
let reader,reviewedLookup=[];const overlay=new Map(),cache=new Map(),reviewedSurfaces=new Map();
function boundedSet(map,key,value,max=2048){if(map.has(key))map.delete(key);map.set(key,value);while(map.size>max)map.delete(map.keys().next().value);}
async function batch({candidates,language}){
 if(!Array.isArray(candidates)||candidates.length>1000||!['de-AT','de-DE','de-CH'].includes(language))throw new TypeError('Coverage expects at most1000candidates and German locale');
 const normalized=candidates.map(normalizeCandidate),supported=normalized.filter(word=>word.length<=100&&/^[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*$/u.test(word));
 const supportedSet=new Set(supported);
 let misspelled,oracleError;try{const german=await germanSpelling();if(german.mode==='orthos'&&!german.available)throw Object.assign(new Error('German oracle unavailable: '+german.status),{code:'ORACLE_UNAVAILABLE'});misspelled=new Set((await german.checkSpelling(supported,{language,strict:true})).misspelled);}catch(error){oracleError=error;}
 if(!overlay.has(language))overlay.set(language,buildLexicon({},{language,reviewedLookup}));
 return normalized.map((word,index)=>{
  const key=language+'\0'+word;let metadata=cache.get(key);if(!metadata){metadata=supportedSet.has(word)?reader.findRawEntriesByExactSurface(word,{region:language.slice(3)}):[];boundedSet(cache,key,metadata);}
  const result=classifyCoverage({original:candidates[index],language,entries:metadata,hunspellAccepted:misspelled?!misspelled.has(word):undefined,draftboundMatch:resolveLexiconEntry(word,overlay.get(language),language),oracleError});
  return {...result,officialReferences:word.length<=100?reader.findOfficialReferences(word):[],masterReviewedMatch:reviewedSurfaces.get(word)?.has(language.slice(3))??false};
 });
}
try{reader=openLexiconReader(workerData.database);reviewedLookup=reader.reviewedLookup();for(const item of reviewedLookup){if(!reviewedSurfaces.has(item.surface))reviewedSurfaces.set(item.surface,new Set());for(const region of item.regions)reviewedSurfaces.get(item.surface).add(region);}parentPort.postMessage({type:'ready',schemaVersion:reader.schemaVersion});}catch(error){parentPort.postMessage({type:'failed',error:error.message});}
let queue=Promise.resolve();
parentPort.on('message',message=>{queue=queue.then(async()=>{try{let result;if(message.operation==='batch')result=await batch(message.payload);else if(message.operation==='summary')result={sources:reader.listSources(),coverage:reader.getCoverage()};else if(message.operation==='close'){reader?.close();parentPort.postMessage({id:message.id,result:{closed:true}});parentPort.close();return;}else throw Error('Unknown typed coverage operation');parentPort.postMessage({id:message.id,result});}catch(error){parentPort.postMessage({id:message.id,error:{code:error.code??'COVERAGE_FAILED',message:error.message}});}});});
