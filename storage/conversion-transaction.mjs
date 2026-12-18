import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {assertNoSymlinkComponents} from '../series.mjs';
import {CURRENT_PROJECT_SCHEMA_VERSION, projectFileSha256} from '../migrations.mjs';
import {validateProject} from '../project.mjs';
import {ProjectLibrary} from '../library.mjs';
import {WRITER_LOCK_FILE, acquireWriterLock, assertWriterOwner, ownerState} from './ownership.mjs';
import {StorageError, renameWithRetry, writeFileAtomic} from './storage-error.mjs';
import {recoverCorkboardActivation} from './corkboard-activation.mjs';
import {readConversionFile, syncConversionDirectory} from './conversion-files.mjs';
import {upgradeStagedProject} from './conversion-upgrade.mjs';
import {checkedBytes,checkProjectPartStamps,isUnifiedProject,MODULE_ROOT_BYTES,verifyProjectStorage} from './project-modules.mjs';
import {publishConversionModules,stageConversionModules,verifyConversionModules} from './conversion-modules.mjs';
import {checkProjectCapacity,decodeProjectText,isProjectCapacityError,projectCapacityError} from './project-capacity.mjs';
import {
  conversionCheckpointId, createConversionCheckpoint, materializeConversionCheckpoint, verifyConversionCheckpoint,
} from './conversion-checkpoint.mjs';
import {hasPendingLibraryCopy, libraryCopyLocation} from './conversion-copy.mjs';
import {assertSnapshotReadersReleased,classifyConversionSchema,fullProjectMigrationId,inspectConversion} from './conversion-inspect.mjs';
import {checkConversionVolume,unsafeConversionVolume,UNSAFE_CONVERSION_VOLUME} from './conversion-volume.mjs';

const conflict = () => new StorageError('E_STORAGE_CONFLICT','The project changed. Inspect it again before converting.');
const corrupt = () => new StorageError('E_STORAGE_CORRUPT','Conversion recovery requires the verified pre-conversion backup.');
const hash = value => createHash('sha256').update(value).digest('hex');
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const filename = 'project.json';
const previousIntentFormat = 'draftbound-project-conversion-1';
const intentFormat = 'draftbound-project-conversion-2';
const fullIntentFormat = 'draftbound-project-conversion-3';
const moduleDigest = /^[a-f0-9]{96}$/;
const checkedPath = dir => process.platform==='win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir);
const statIfPresent = file => fs.lstat(file).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
function cancelled(signal) {
  if(signal?.aborted)throw new StorageError('E_STORAGE_CANCELLED','Conversion cancelled before commit.');
}

async function requireFixedVolume({directory,signal,volumePolicy}) {
  if(!await checkConversionVolume(directory,{...volumePolicy,signal}))throw unsafeConversionVolume();
}

function coordinator(directory) {
  return path.join(path.dirname(directory),'.draftbound-conversions',hash(checkedPath(directory)).slice(0,24));
}

async function folderDigest(root, excluded=new Set()) {
  await assertNoSymlinkComponents(root);
  if(!await statIfPresent(root))return null;
  const digest=createHash('sha256');
  async function visit(directory,relative) {
    for(const entry of (await fs.readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
      const child=path.join(directory,entry.name), key=relative+entry.name;
      if(excluded.has(key))continue;
      await assertNoSymlinkComponents(child,{allowMissing:false});
      if(entry.isDirectory()) {digest.update(JSON.stringify(['dir',key]));await visit(child,key+'/');}
      else if(entry.isFile())digest.update(JSON.stringify(['file',key,await projectFileSha256(child)]));
      else throw corrupt();
    }
  }
  await visit(root,'');
  return digest.digest('hex');
}

const unchangedFiles=new Set([filename,'snapshots',WRITER_LOCK_FILE,WRITER_LOCK_FILE+'.claim']);
const unchangedFullFiles=new Set([...unchangedFiles,'project.modules']);
const transientHistory=new Set(['leases','tmp','objects/tmp','lock']);
async function readIntent(directory) {
  const file=path.join(coordinator(directory),'intent.json');
  await assertNoSymlinkComponents(file);
  const info=await statIfPresent(file);
  if(!info)return null;
  if(!info.isFile()||info.size>8192)throw corrupt();
  let data;
  try { data=JSON.parse(await fs.readFile(file,'utf8')); } catch { throw corrupt(); }
  if(!data || typeof data!=='object' || ![previousIntentFormat,intentFormat,fullIntentFormat].includes(data.format))throw corrupt();
  const historical=data.format===previousIntentFormat;
  const full=data.format===fullIntentFormat;
  const targetSchema=historical?3:data.targetSchema;
  if(full && (targetSchema!==CURRENT_PROJECT_SCHEMA_VERSION || !['single','modular-v1','full-v2'].includes(data.sourceStorage) ||
      data.sourceSchema===targetSchema && data.sourceStorage==='full-v2' ||
      !Number.isSafeInteger(data.revision) || data.revision<0 ||
      data.oldModules!==null && !moduleDigest.test(data.oldModules) || !moduleDigest.test(data.newModules)))throw corrupt();
  if(data.directory!==checkedPath(directory)||
    !uuid.test(data.transactionId)||![data.before,data.after,data.otherFiles].every(x=>hex.test(x))||
    ![data.oldHistory,data.newHistory].every(x=>x===null||hex.test(x))||
    !Number.isSafeInteger(data.sourceSchema)||!Number.isSafeInteger(targetSchema)||
    data.sourceSchema<1||data.sourceSchema>targetSchema||!full&&data.sourceSchema===targetSchema||targetSchema<3||targetSchema>CURRENT_PROJECT_SCHEMA_VERSION||
    typeof data.keepHistory!=='boolean'||data.keepHistory&&data.oldHistory!==data.newHistory||
    data.sourceSchema>=3&&!data.keepHistory||(data.seriesId===null ? data.seriesDigest!==null :
      typeof data.seriesId!=='string'||!/^([\w-]{1,100})$/.test(data.seriesId)||!hex.test(data.seriesDigest))||
    typeof data.projectId!=='string'||!hex.test(data.checkpointId)||!hex.test(data.identity))throw corrupt();
  return {...data,targetSchema};
}

export async function assertNoPendingConversion(directory) {
  if (await readIntent(directory)) throw corrupt();
}

async function verifyConvertedFile(file, directory, intent, stamps) {
  const stat=await statIfPresent(file);
  const full = intent.format === fullIntentFormat;
  if(!stat?.isFile() || full && stat.size > MODULE_ROOT_BYTES)throw corrupt();
  checkProjectCapacity(stat.size);
  const bytes=await checkedBytes(file,stat.size,fs);
  if(hash(bytes)!==intent.after)throw corrupt();
  try {
    const physical=decodeProjectText(bytes);
    if(full&&!isUnifiedProject(physical))throw corrupt();
    const saved=JSON.parse(full ? await verifyProjectStorage(directory,physical,{stamps}) : physical);
    if(!Number.isSafeInteger(saved.version)||saved.version<0||saved.project.id!==intent.projectId||
      full&&saved.version!==intent.revision||
      saved.project.schemaVersion!==intent.targetSchema||validateProject(saved.project).schemaVersion!==intent.targetSchema)throw corrupt();
  } catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    throw corrupt();
  }
}

// A process exit leaves the durable intent for replay. A caught publication error
// restores the original trees when all affected bytes still belong to this transaction.
async function undoUnpublishedCommit(directory, intent, checkpoint) {
  const home=coordinator(directory), task=path.join(home,intent.transactionId);
  const current=path.join(directory,'snapshots'), old=path.join(task,'previous-history'), staged=path.join(task,'next-history');
  for(const name of [current,old,staged,path.join(directory,filename)])await assertNoSymlinkComponents(name);
  if(await projectFileSha256(path.join(directory,filename))!==intent.before)return;
  if(!intent.keepHistory){
    const active=await folderDigest(current);
    if(active!==intent.oldHistory){
      await assertSnapshotReadersReleased(current);
      if(intent.oldHistory!==null&&await folderDigest(old)!==intent.oldHistory)throw conflict();
      if(active!==null){
        if(active!==intent.newHistory||await statIfPresent(staged))throw conflict();
        await renameWithRetry(current,staged);
      }
      if(intent.oldHistory!==null)await renameWithRetry(old,current);
      await syncConversionDirectory(task);
      await syncConversionDirectory(directory);
    }
    if(await folderDigest(current)!==intent.oldHistory)throw conflict();
  }
  await publishConversionModules({directory,task,intent,checkpoint,rollback:true});
  await verifyConversionModules(directory,intent.oldModules);
  if(await projectFileSha256(path.join(directory,filename))!==intent.before)throw conflict();
  if((await readIntent(directory))?.transactionId!==intent.transactionId)throw conflict();
  await fs.unlink(path.join(home,'intent.json'));
  await syncConversionDirectory(home);
  await fs.rm(task,{recursive:true,force:true}).catch(()=>{});
}

async function finishCommit(options,intent,checkpoint,hooks={}) {
  try { await publishCommit(options,intent,checkpoint,hooks); }
  catch(error) {
    if(intent.format===fullIntentFormat){
      await assertWriterOwner(path.join(options.directory,WRITER_LOCK_FILE),options.owner);
      await verifyConversionModules(checkpoint.originalBookPath,intent.oldModules);
      await undoUnpublishedCommit(options.directory,intent,checkpoint);
    }
    throw error;
  }
}

async function publishCommit({directory,libraryRoot,owner,backupRoot},intent,checkpoint,hooks) {
  const home=coordinator(directory), task=path.join(home,intent.transactionId);
  const full=intent.format===fullIntentFormat;
  const excluded=full?unchangedFullFiles:unchangedFiles;
  const stamps=new Map();
  const input=path.join(directory,filename), prepared=path.join(task,'converted.json');
  const currentHistory=path.join(directory,'snapshots'), old=path.join(task,'previous-history'), staged=path.join(task,'next-history');
  for(const name of [input,task,prepared,currentHistory,old,staged])await assertNoSymlinkComponents(name);
  const checkSeries = async () => {
    if(intent.seriesId && (!libraryRoot || await folderDigest(path.join(libraryRoot,'.draftbound-series',intent.seriesId))!==intent.seriesDigest))throw conflict();
  };
  if(await folderDigest(directory,excluded)!==intent.otherFiles)throw conflict();
  const currentHash=await projectFileSha256(input);
  if(currentHash!==intent.before && currentHash!==intent.after)throw conflict();
  const alreadyPublished=currentHash===intent.after;
  if(!alreadyPublished)await checkSeries();
  if(full){
    await assertWriterOwner(path.join(directory,WRITER_LOCK_FILE),owner);
    if(alreadyPublished)await verifyConversionModules(directory,intent.newModules);
    else await publishConversionModules({directory,task,intent,checkpoint});
    await hooks.afterStep?.('modules');
  }
  await verifyConvertedFile(alreadyPublished?input:prepared,directory,intent,stamps);
  const exclusions=intent.keepHistory?transientHistory:undefined;
  const active=await folderDigest(currentHistory,exclusions);
  if(intent.keepHistory && active!==intent.oldHistory)throw conflict();
  if(active!==intent.newHistory){
    await assertSnapshotReadersReleased(currentHistory);
    if(currentHash!==intent.before || await folderDigest(staged)!==intent.newHistory)throw corrupt();
    if(active!==null){
      if(active!==intent.oldHistory||await statIfPresent(old))throw conflict();
      await renameWithRetry(currentHistory,old);
      await syncConversionDirectory(task);
      await syncConversionDirectory(directory);
      try {
        await assertSnapshotReadersReleased(old);
        if(await folderDigest(old)!==intent.oldHistory)throw conflict();
      } catch(error) {
        if(!await statIfPresent(currentHistory)){
          await renameWithRetry(old,currentHistory);
          await syncConversionDirectory(directory);
          await syncConversionDirectory(task);
        }
        throw error;
      }
      await hooks.afterStep?.('old-history');
    } else if(intent.oldHistory!==null && (await folderDigest(old))!==intent.oldHistory)throw corrupt();
    if(intent.newHistory!==null){
      await renameWithRetry(staged,currentHistory);
      await syncConversionDirectory(directory);
      await syncConversionDirectory(task);
    }
  }
  if(await folderDigest(currentHistory,exclusions)!==intent.newHistory)throw corrupt();
  await hooks.afterStep?.('new-history');
  if(currentHash!==intent.after){
    await hooks.beforeRootPublish?.();
    if(full){
      const verified=await verifyConversionCheckpoint({backupRoot,id:intent.checkpointId});
      if(verified.identity!==checkpoint.identity||verified.migrationId!==checkpoint.migrationId)throw corrupt();
    }
    // Sharing violations on Windows may delay replacement. Renew every guard before each retry.
    await renameWithRetry(prepared,input,{rename:async(from,to)=>{
      if(full){
        if(await folderDigest(directory,excluded)!==intent.otherFiles ||
            await folderDigest(currentHistory,exclusions)!==intent.newHistory)throw conflict();
        await verifyConversionModules(directory,intent.newModules);
      }
      await checkSeries();
      if((await readConversionFile(from)).sha256!==intent.after||(await readConversionFile(to)).sha256!==intent.before)throw conflict();
      if(full){
        await checkProjectPartStamps(stamps);
        await assertWriterOwner(path.join(directory,WRITER_LOCK_FILE),owner);
      }
      return fs.rename(from,to);
    }});
    await syncConversionDirectory(directory);
    await syncConversionDirectory(task);
  }
  await hooks.afterStep?.('project-published');
  if(await projectFileSha256(input)!==intent.after)throw corrupt();
  // An interruption after clearing the intent can leave only an unlisted private staging tree.
  await fs.unlink(path.join(home,'intent.json'));
  await syncConversionDirectory(home);
  await fs.rm(task,{recursive:true,force:true}).catch(()=>{});
}

async function withWriter(options,operation) {
  const {directory,owner,isProcessAlive}=options;
  await assertNoSymlinkComponents(directory,{allowMissing:false});
  await options.refreshWriter?.(directory);
  const lock=await acquireWriterLock(directory,owner,{isProcessAlive});
  try {return await operation();} finally {await lock.release();}
}

async function resumeCommit(options,intent) {
  await requireFixedVolume(options);
  if(!options.backupRoot)throw new StorageError('E_STORAGE_CONFLICT','Reopen this project from the desktop to verify its conversion backup.');
  const checkpoint=await verifyConversionCheckpoint({backupRoot:options.backupRoot,id:intent.checkpointId,signal:options.signal});
  const full=intent.format===fullIntentFormat;
  const migrationId=full?fullProjectMigrationId({...intent,kind:'legacy'}):`schema-${intent.sourceSchema}-to-${intent.targetSchema}`;
  if(checkpoint.sourceKind!=='book'||checkpoint.projectId!==intent.projectId||checkpoint.identity!==intent.identity||
    checkpoint.sourceSchema!==intent.sourceSchema||checkpoint.targetSchema!==intent.targetSchema||
    full && (checkpoint.targetStorage!=='full-v2'||checkpoint.sourceStorage!==intent.sourceStorage)||
    checkpoint.migrationId!==migrationId)throw corrupt();
  if(full){
    if((await readConversionFile(path.join(checkpoint.originalBookPath,filename))).sha256!==intent.before)throw corrupt();
    await verifyConversionModules(checkpoint.originalBookPath,intent.oldModules);
  }
  await requireFixedVolume(options);
  await finishCommit(options,intent,checkpoint);
}

async function inspectSelected(options) {
  const {directory,signal}=options;
  cancelled(signal);
  const selected=await inspectConversion(options);
  if(selected.reason!=='writer-active'||!options.owner)return selected;
  const marker=path.join(directory,WRITER_LOCK_FILE);
  await assertNoSymlinkComponents(marker);
  const info=await statIfPresent(marker);
  if(!info?.isFile()||info.size>8192)return selected;
  let lock;
  try { lock=JSON.parse(await fs.readFile(marker,'utf8')); } catch { return selected; }
  await options.refreshWriter?.(directory);
  if(lock.format!=='draftbound-writer-lock'||ownerState(lock.owner,{hostId:options.owner.hostId,isProcessAlive:options.isProcessAlive})!=='dead-local')return selected;
  // Merely inspecting a dead owner's book must not claim or delete its lock.
  return inspectConversion({...options,ignoreWriterLock:true});
}

export async function inspectOpening(options) {
  let selected;
  try {
    if(await readIntent(options.directory)){
      if(options.mode==='import-copy')return {kind:'invalid',code:'E_STORAGE_CONFLICT',reason:'conversion-pending'};
      await requireFixedVolume(options);
      await withWriter(options,async()=>{
        const intent=await readIntent(options.directory);
        if(intent)await resumeCommit(options,intent);
      });
    }
    selected=await inspectSelected(options);
    if(selected.reason==='corkboard-activation-pending'&&options.mode!=='import-copy'&&options.owner){
      await requireFixedVolume(options);
      await withWriter(options,()=>inspectAndResolveCorkboard({...options,fingerprint:false}));
      selected=await inspectSelected(options);
    }
    if(options.mode==='in-place'&&selected.kind==='legacy')await requireFixedVolume(options);
    return selected;
  } catch(error) {
    if(error.detail?.reason!==UNSAFE_CONVERSION_VOLUME)throw error;
    return {...selected,kind:'invalid',code:error.code,reason:UNSAFE_CONVERSION_VOLUME};
  }
}

// The backend already owns the target writer lock. It must not initialize or recover a
// lower-schema project before the desktop consent gate has finished.
export async function inspectLockedOpening(options) {
  const intent=await readIntent(options.directory);
  if(intent)await resumeCommit(options,intent);
  return inspectAndResolveCorkboard(options);
}

async function inspectAndResolveCorkboard(options) {
  const locked={...options,ignoreWriterLock:true};
  const selected=await inspectConversion(locked);
  if(selected.reason!=='corkboard-activation-pending')return selected;
  cancelled(options.signal);
  await recoverCorkboardActivation(path.join(options.directory,filename));
  return inspectConversion(locked);
}

function verifyChoice(current,plan) {
  if (current.reason === 'memory-pressure') throw projectCapacityError();
  if(!plan||!['legacy','mixed'].includes(plan.kind)||current.kind!==plan.kind||!hex.test(plan.identity)||
    current.identity!==plan.identity||current.projectId!==plan.projectId||current.sourceSchema!==plan.sourceSchema||
    current.sourceStorage!==plan.sourceStorage || current.targetStorage!==plan.targetStorage ||
    current.targetSchema!==plan.targetSchema||current.migrationId!==plan.migrationId)throw conflict();
}

async function verifyHistoricalCopies(destination, current, checkpoint, {backupRoot, signal}) {
  const candidates=[];
  if(current.kind==='mixed'||current.sourceSchema<3){
    candidates.push({key:checkpoint.identity, targetSchema:current.kind==='mixed'?current.historyMinimumSchema:3,
      migrationId:current.kind==='mixed'?'protected-copy':`schema-${current.sourceSchema}-to-3`});
  }
  // Schema-only releases keyed the destination by their own checkpoint ID.
  if(current.targetStorage==='full-v2'){
    const previous=classifyConversionSchema(current.sourceSchema,current.historyMinimumSchema);
    if(previous.migrationId)candidates.push({...previous,key:conversionCheckpointId(checkpoint.identity,previous.migrationId)});
  }
  const pending=[];
  for(const {key,targetSchema,migrationId} of candidates){
    if(!await hasPendingLibraryCopy(libraryCopyLocation(destination.root,key)))continue;
    const id=conversionCheckpointId(checkpoint.identity,migrationId);
    const old=await verifyConversionCheckpoint({backupRoot,id,signal});
    if(old.sourceKind!=='book'||old.identity!==checkpoint.identity||old.projectId!==current.projectId||
        old.sourceSchema!==current.sourceSchema||old.targetSchema!==targetSchema||old.migrationId!==migrationId)throw corrupt();
    pending.push({key,targetSchema});
  }
  return pending;
}

export async function runConversion(options) {
  const {directory,libraryRoot,backupRoot,plan,signal,owner,onProgress,hooks={}}=options;
  const copy=options.mode==='import-copy'||plan?.kind==='mixed';
  // Copy mode uses stable, byte-verified captures and avoids mutating or locking the selected source.
  if(!copy)await requireFixedVolume(options);
  const convert=async()=>{
    if(await readIntent(directory))throw conflict();
    const inspected={...options,ignoreWriterLock:!copy};
    const current=await inspectConversion(inspected);
    verifyChoice(current,plan);
    const full=current.targetStorage==='full-v2';
    cancelled(signal);
    onProgress?.({phase:'backup'});
    const checkpoint=await createConversionCheckpoint({...inspected,plan:current});
    await hooks.afterStep?.('checkpoint');
    const transactionId=randomUUID();
    let task;
    if(copy) task=await fs.mkdtemp(path.join(os.tmpdir(),'draftbound-convert-'));
    else {
      const area=coordinator(directory);
      await assertNoSymlinkComponents(area);
      await fs.mkdir(area,{recursive:true});
      await assertNoSymlinkComponents(area,{allowMissing:false});
      await syncConversionDirectory(path.dirname(area));
      await syncConversionDirectory(path.dirname(directory));
      task=path.join(area,transactionId);
      await fs.mkdir(task);
    }
    let published=false;
    try {
      onProgress?.({phase:'verify'});
      const staged=await materializeConversionCheckpoint({backupRoot,id:checkpoint.id,destination:path.join(task,'working'),signal});
      const book=staged.projectDirectory, stagedFile=path.join(book,filename);
      cancelled(signal);
      onProgress?.({phase:'convert'});
      await upgradeStagedProject(book,{sourceSchema:current.sourceSchema,targetSchema:current.targetSchema,
        maxProjectBytes:options.maxProjectBytes,
        owner,isProcessAlive:options.isProcessAlive,signal,enforceFullProject:full});
      const resultPlan=await inspectConversion({directory:book,libraryRoot:staged.libraryRoot,signal,enforceFullProject:full,
        maxProjectBytes:options.maxProjectBytes});
      if (resultPlan.reason === 'memory-pressure') throw projectCapacityError();
      if(resultPlan.kind!=='ready'||resultPlan.projectId!==current.projectId||resultPlan.sourceSchema!==current.targetSchema||
          resultPlan.revision!==current.revision||resultPlan.seriesId!==current.seriesId||
          full && resultPlan.sourceStorage!=='full-v2')throw corrupt();
      verifyChoice(await inspectConversion(inspected),current);
      cancelled(signal);
      if(copy){
        const destination=new ProjectLibrary(options.destinationLibraryRoot||libraryRoot,{enforceFullProject:full});
        const historical=await verifyHistoricalCopies(destination,current,checkpoint,options);
        if(historical.length)verifyChoice(await inspectConversion(inspected),current);
        cancelled(signal);
        onProgress?.({phase:'commit'});
        for(const {key,targetSchema} of historical)await destination.resumePendingConversionCopy(key,targetSchema);
        const entry=await destination.importExisting(book,{title:options.title,conversionCopyKey:checkpoint.id,
          conversionCopyHooks:options.hooks});
        return {directory:entry.directory,projectId:entry.projectId,seriesId:entry.seriesId??null,
          alreadyImported:entry.alreadyImported===true,checkpointId:checkpoint.id,copied:true};
      }
      const input=path.join(directory,filename), stagedHistory=path.join(book,'snapshots');
      const sourceHistory=path.join(directory,'snapshots');
      const durableOld=await folderDigest(sourceHistory,transientHistory);
      const keepHistory=durableOld===await folderDigest(stagedHistory,transientHistory);
      if(current.sourceSchema>=3&&!keepHistory)throw conflict();
      const intent={format:full?fullIntentFormat:intentFormat,transactionId,directory:checkedPath(directory),
        ...(full?{sourceStorage:current.sourceStorage,revision:current.revision,
          ...await stageConversionModules(directory,book,task)}:{}),
        checkpointId:checkpoint.id,identity:current.identity,projectId:current.projectId,sourceSchema:current.sourceSchema,
        targetSchema:current.targetSchema,
        before:current.projectSha256,after:await projectFileSha256(stagedFile),
        keepHistory,oldHistory:keepHistory?durableOld:await folderDigest(sourceHistory),newHistory:keepHistory?durableOld:await folderDigest(stagedHistory),
        otherFiles:await folderDigest(directory,full?unchangedFullFiles:unchangedFiles),seriesId:current.seriesId??null,
        seriesDigest:current.seriesId ? await folderDigest(path.join(staged.libraryRoot,'.draftbound-series',current.seriesId)) : null};
      await renameWithRetry(stagedFile,path.join(task,'converted.json'));
      if(!keepHistory && intent.newHistory!==null)await renameWithRetry(stagedHistory,path.join(task,'next-history'));
      await syncConversionDirectory(book);
      await syncConversionDirectory(task);
      await syncConversionDirectory(path.dirname(task));
      verifyChoice(await inspectConversion(inspected),current);
      cancelled(signal);
      await requireFixedVolume(options);
      cancelled(signal);
      if(full)await assertWriterOwner(path.join(directory,WRITER_LOCK_FILE),owner);
      onProgress?.({phase:'commit'});
      await writeFileAtomic(path.join(coordinator(directory),'intent.json'),Buffer.from(JSON.stringify(intent)),{exclusive:true});
      published=true;
      await syncConversionDirectory(coordinator(directory));
      await hooks.afterStep?.('journal');
      await finishCommit(options,intent,checkpoint,hooks);
      return {directory,checkpointId:checkpoint.id,copied:false};
    } finally {
      if(!published)await fs.rm(task,{recursive:true,force:true});
    }
  };
  return copy?convert():withWriter(options,convert);
}
