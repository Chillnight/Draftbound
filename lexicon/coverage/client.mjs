import {Worker} from 'node:worker_threads';
import path from 'node:path';

/** Offline development API. The master database remains owned by its worker. */
export async function openCoverageApi(database,{onProgress,timeoutMs=60000}={}){
 if(typeof database!=='string'||!path.isAbsolute(database))throw new TypeError('Absolute development DB path required');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)throw new TypeError('Invalid coverage timeout');
 const worker=new Worker(new URL('./worker.mjs',import.meta.url),{
  // The development worker needs no eval/test-runner flags from its caller.
  workerData:{database},execArgv:[]
 });
 const pending=new Map();let next=0,closed=false,closing=false,terminalError,readyResolve,readyReject,terminationPromise;
 const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
 function fail(error){
  terminalError??=error;readyReject(error);
  for(const request of pending.values()){clearTimeout(request.timer);request.reject(error);}
  pending.clear();
 }
 function terminate(error){closed=true;fail(error);terminationPromise??=worker.terminate();}
 worker.on('message',message=>{
  if(message.type==='ready'){readyResolve(message);return;}
  if(message.type==='failed'){terminate(Error(message.error));return;}
  const request=pending.get(message.id);if(!request)return;
  pending.delete(message.id);clearTimeout(request.timer);
  if(message.error)request.reject(Object.assign(Error(message.error.message),{code:message.error.code}));
  else request.resolve(message.result);
 });
 worker.on('error',error=>terminate(error));
 worker.on('exit',code=>{if(!closed&&!closing)terminate(Error('Coverage worker exited '+code));});
 const startupTimer=setTimeout(()=>terminate(Error('Coverage startup timed out')),timeoutMs);
 try{await ready;}catch(error){closed=true;await worker.terminate();throw error;}finally{clearTimeout(startupTimer);}
 function call(operation,payload){
  return new Promise((resolve,reject)=>{
   if(closed||closing){reject(terminalError??Error('Coverage API closed'));return;}
   if(pending.size>=4){reject(Error('Coverage queue full'));return;}
   const id=++next;
   const timer=setTimeout(()=>terminate(Error('Coverage call timed out')),timeoutMs);
   pending.set(id,{resolve,reject,timer});
   try{worker.postMessage({id,operation,payload});}catch(error){terminate(error);}
  });
 }
 return Object.freeze({
  check:async(candidate,language)=>(await call('batch',{candidates:[candidate],language}))[0],
  batch:async(candidates,language)=>{const result=await call('batch',{candidates,language});onProgress?.({language,completed:result.length});return result;},
  summary:()=>call('summary'),
  close:async()=>{
   if(closed){await terminationPromise;return;}if(closing)return;
   // Queue the close request before marking closing, while rejecting later calls.
   const completion=call('close');closing=true;
   try{await completion;}finally{closed=true;fail(Error('Coverage API closed'));await worker.terminate();}
  }
 });
}
