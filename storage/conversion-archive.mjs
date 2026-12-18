import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {archiveLimits,parseProjectArchive} from '../archive.mjs';
import { serializeProjectPayload } from '../public/project-format.mjs';
import { checkedProjectText, readProjectFile } from './project-file.mjs';
import {detectArchiveFormat,extractArchiveV2,previewArchiveV2,writeArchiveV2} from '../archive-v2.mjs';
import {projectFileSha256} from '../migrations.mjs';
import {requiredSnapshotImageSchema} from '../public/manuscript-image-model.mjs';
import {assertNoSymlinkComponents} from '../series.mjs';
import {ObjectStore} from './object-store.mjs';
import {StorageError} from './storage-error.mjs';
import {createFileLibrary,findState,restoreManifestIdentity} from './restore-transaction.mjs';
import {buildManifest} from './state-manifest.mjs';
import {conversionCheckpointId,createArchiveConversionCheckpoint,materializeConversionCheckpoint,verifyConversionCheckpoint} from './conversion-checkpoint.mjs';
import {hasPendingLibraryCopy,libraryCopyLocation} from './conversion-copy.mjs';
import {backendJobs} from '../backend-jobs.mjs';
import {ProjectLibrary} from '../library.mjs';
import {importArchive} from './project-archive.mjs';
import {writeFileAtomic} from './storage-error.mjs';
import { classifyConversionSchema } from './conversion-inspect.mjs';
import { upgradeStagedProject } from './conversion-upgrade.mjs';

async function historySchema(store,manifest,signal) {
  let minimum=0;
  for(const part of manifest.parts.filter(item=>item.kind==='snapshot-body')){
    if(part.size>20*1024*1024)throw new StorageError('E_STORAGE_LIMIT','Snapshot body exceeds limit.');
    const chunks=[];
    for await(const chunk of store.readBlob(part,{kind:'snapshot-body',signal}))chunks.push(chunk);
    const record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if(!Array.isArray(record.blocks))throw new StorageError('E_STORAGE_CORRUPT','Invalid snapshot body in backup.');
    minimum=Math.max(minimum,requiredSnapshotImageSchema(record));
  }
  return minimum;
}

// Engine states already contain the original immutable project parts and snapshot bodies.
// Repackage those exact parts for the independent checkpoint without restoring them into a book.
export async function inspectConversionBackup(options,{checkpoint=false}={}) {
  const {root,projectId,stateId,owner,signal,onProgress}=options;
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)||!/^[a-f0-9-]{36}$/.test(stateId))throw new StorageError('E_STORAGE_INVALID_INPUT','Invalid backup identity.');
  const unit=path.join(root,projectId);
  await assertNoSymlinkComponents(unit,{allowMissing:false});
  const manifest=await findState(unit,stateId);
  if(manifest.source.projectId!==projectId)throw new StorageError('E_STORAGE_CORRUPT','Backup project identity differs.');
  const store=new ObjectStore(unit,{create:false,hostId:owner.hostId});
  const {schemaVersion:sourceSchema,projectTitle:title}=manifest.source;
  const minimum=sourceSchema<7?await historySchema(store,manifest,signal):0;
  const classification=classifyConversionSchema(sourceSchema,minimum);
  const result={...classification,title,projectId,sourceSchema,identity:restoreManifestIdentity(manifest)};
  if(!checkpoint)return result;
  if(options.plan?.identity!==result.identity||options.plan?.kind!==result.kind||!['legacy','mixed'].includes(result.kind))throw new StorageError('E_STORAGE_CONFLICT','The selected backup changed.');
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'draftbound-backup-source-'));
  try{
    const archivePath=path.join(temporary,'original-state-'+stateId+'.draftbound');
    const archive=buildManifest({...manifest,kind:'archive',reason:'archive'});
    await writeArchiveV2(archivePath,{manifest:archive,app:manifest.app,store},{createdAt:manifest.createdAt,signal,onProgress});
    return await createArchiveConversionCheckpoint({...options,...result,archivePath,logicalOriginDirectory:unit,expectedSha256:await projectFileSha256(archivePath)});
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
}

// Inspect only a selected archive. Temporary extraction never writes to the source file or a library.
export async function inspectConversionArchive({archivePath,owner,signal,onProgress}) {
  await assertNoSymlinkComponents(archivePath,{allowMissing:false});
  const stat=await fs.lstat(archivePath);
  if(!stat.isFile())throw new StorageError('E_STORAGE_INVALID_INPUT','Expected a regular project archive.');
  const identity=await projectFileSha256(archivePath);
  let formatVersion;
  try { ({formatVersion}=await detectArchiveFormat(archivePath)); }
  catch(error) {
    if(error.code!=='E_STORAGE_CORRUPT' && !(error.code==='E_STORAGE_UNSUPPORTED_VERSION'&&error.detail?.reason==='no-marker') &&
        !(error.code==='E_STORAGE_LIMIT'&&error.detail?.reason==='member-size'))throw error;
    formatVersion=1; // The complete v1 parser also accepts historical ZIP comments and descriptors.
  }
  let title, projectId, sourceSchema, minimum=0;
  if(formatVersion===1){
    if(stat.size>archiveLimits.inputBytes)throw new StorageError('E_STORAGE_LIMIT','Archive exceeds the input limit.');
    const data=parseProjectArchive(await fs.readFile(archivePath));
    title=data.project.title;projectId=data.project.id;sourceSchema=data.sourceSchema;
  } else {
    const preview=await previewArchiveV2(archivePath,{signal});
    ({projectTitle:title,projectId,schemaVersion:sourceSchema}=preview.manifest.source);
    if(sourceSchema<7 && preview.manifest.source.snapshotGeneration!==null){
      const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'draftbound-archive-format-'));
      let lease;
      try{
        const store=new ObjectStore(temporary,{create:true,hostId:owner.hostId});
        const data=await extractArchiveV2(archivePath,store,{signal,onProgress,expectedPreviewIdentity:preview.previewIdentity});
        lease=data.protect;
        minimum=await historySchema(store,data.manifest,signal);
      }finally{try {await lease?.release();} finally {await fs.rm(temporary,{recursive:true,force:true});}}
    }
  }
  if(await projectFileSha256(archivePath)!==identity)throw new StorageError('E_STORAGE_CONFLICT','Archive changed during inspection.');
  return {...classifyConversionSchema(sourceSchema,minimum),sourceSchema,historyMinimumSchema:minimum,title,projectId,identity,formatVersion};
}

/** Reconstruct an admitted historical archive in private, then publish one verified library copy. */
export async function importCheckpointArchive({backupRoot,id,plan,title,libraryRoot,owner,signal,onProgress,enforceFullProject=false,maxProjectBytes}) {
  const task=await fs.mkdtemp(path.join(os.tmpdir(),'db-archive-'));
  try {
    const restored=await materializeConversionCheckpoint({backupRoot,id,destination:path.join(task,'raw'),signal});
    const file=restored.archivePath, checkpoint=restored.checkpoint;
    if(!file || await projectFileSha256(file)!==plan.identity || checkpoint.projectId!==plan.projectId ||
       checkpoint.sourceSchema!==plan.sourceSchema || checkpoint.targetSchema!==plan.targetSchema) {
      throw new StorageError('E_STORAGE_CONFLICT','The selected archive changed.');
    }
    let book,seriesBible;
    let stagedSourceSchema=plan.sourceSchema;
    const workspace=path.join(task,'library');
    await fs.mkdir(workspace);
    if(plan.formatVersion===1) {
      book=path.join(workspace,'book');
      await fs.mkdir(book);
      const archive=await backendJobs.run('archive-extract',{sourceFile:file,directory:book});
      seriesBible=archive.seriesBible;
      stagedSourceSchema=archive.project.schemaVersion;
      await writeFileAtomic(path.join(book,'project.json'),Buffer.from(checkedProjectText(serializeProjectPayload({version:0,project:archive.project}),maxProjectBytes)));
    } else {
      const result=await importArchive({file,owner,signal,onProgress,library:createFileLibrary({projectsRoot:workspace})});
      if(result.state!=='completed' || !result.projectDirectory)throw new StorageError('E_STORAGE_CORRUPT','The archive could not be reconstructed.');
      book=result.projectDirectory;
      const restoredEnvelope=JSON.parse((await readProjectFile(path.join(book,'project.json'), undefined, {signal,maxProjectBytes})).text);
      stagedSourceSchema=restoredEnvelope.project?.schemaVersion;
    }
    if(!Number.isSafeInteger(stagedSourceSchema)||stagedSourceSchema<plan.sourceSchema||stagedSourceSchema>plan.targetSchema) {
      throw new StorageError('E_STORAGE_CONFLICT','The reconstructed archive format differs from the inspected source.');
    }
    await upgradeStagedProject(book,{sourceSchema:stagedSourceSchema,targetSchema:plan.targetSchema,owner,signal,enforceFullProject,maxProjectBytes});
    const library=new ProjectLibrary(libraryRoot,{enforceFullProject});
    signal?.throwIfAborted();
    // Archive imports in 0.3.25 used the original archive checkpoint ID as the publication key.
    const historicalTarget = Math.max(3,plan.sourceSchema,plan.historyMinimumSchema ?? 0);
    if (historicalTarget > plan.sourceSchema && historicalTarget < plan.targetSchema) {
      const migration = 'archive-schema-' + plan.sourceSchema + '-to-' + historicalTarget;
      const previousId = conversionCheckpointId(checkpoint.identity,migration);
      if (await hasPendingLibraryCopy(libraryCopyLocation(libraryRoot,previousId))) {
        const previous = await verifyConversionCheckpoint({backupRoot,id:previousId,signal});
        if (previous.sourceKind !== 'archive' || previous.identity !== checkpoint.identity ||
            previous.projectId !== plan.projectId || previous.sourceSchema !== plan.sourceSchema ||
            previous.targetSchema !== historicalTarget || previous.migrationId !== migration) {
          throw new StorageError('E_STORAGE_CONFLICT','The previous archive import does not match the confirmed source.');
        }
        await library.resumePendingConversionCopy(previousId,historicalTarget);
      }
    }
    const entry=await library.importExisting(book,{title,seriesBible,conversionCopyKey:id});
    return {directory:entry.directory};
  } finally { await fs.rm(task,{recursive:true,force:true}); }
}
