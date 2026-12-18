// Build the NSIS uninstaller without running its generated helper executable.
// electron-builder already provides this binary reader for builds without Wine.
// This also works when Windows application control blocks unsigned build helpers;
// it does not change any policy or try to execute a blocked file.
const path=require('node:path');
const fs=require('node:fs/promises');
const {WineVmManager}=require('app-builder-lib/out/vm/WineVm');
const {UninstallerReader}=require('app-builder-lib/out/targets/nsis/nsisUtil');
if(require('app-builder-lib/package.json').version!=='26.15.3')throw Error('Recheck the NSIS binary-reader integration before updating electron-builder.');
const exec=WineVmManager.prototype.exec;
WineVmManager.prototype.exec=function(file,args,options,...extra){
  if(process.platform==='win32'&&options?.env?.__COMPAT_LAYER==='RunAsInvoker'){
    if(!/^Draftbound-\d+(?:\.\d+){2,3}-Setup\.exe$/.test(path.basename(file)))throw Error('Unexpected NSIS helper name. No generated helper was executed.');
    const uninstaller=path.join(path.dirname(file),path.basename(file,'exe')+'__uninstaller.exe');
    return Promise.resolve(UninstallerReader.exec(file,uninstaller)).then(async result=>{
      const evidenceDirectory=path.resolve(__dirname,'..','test-output','uninstaller-artifacts');
      await fs.mkdir(evidenceDirectory,{recursive:true});
      await fs.copyFile(uninstaller,path.join(evidenceDirectory,'Uninstall-'+path.basename(file).replace('-Setup','')));
      return result;
    });
  }
  return exec.call(this,file,args,options,...extra);
};

// Build-run receipt. The build runs through the same steps as electron-builder's own `build`
// command (normalizeOptions + app-builder-lib build with a Packager) so that completion can be
// awaited. Observers are installed only inside buildWithReceipt, never on import or --help.
const receipt=require('./release-build-receipt.cjs');
// In-process reservation (H1): set synchronously as the very first statement of buildWithReceipt,
// before any await, normalization or packager construction. A unique owner token ensures that only
// the reserving call can clear it.
let activeReservation=null;
function reserveBuild(){
  if(activeReservation)throw Object.assign(Error('RECEIPT_BUILD_ALREADY_ACTIVE'),{code:'RECEIPT_BUILD_ALREADY_ACTIVE'});
  const token=Symbol('draftbound.receiptBuild');
  activeReservation=token;
  return token;
}
function releaseBuild(token){
  if(activeReservation===token)activeReservation=null;
}

function createRepoEnvLoader(projectRoot,loadEnv){
  if(typeof loadEnv!=='function')throw new TypeError('loadEnv must be a function');
  const envFile=path.join(path.resolve(projectRoot),'electron-builder.env');
  return async()=>{
    let contents;
    try{contents=await fs.readFile(envFile,'utf8');}
    catch(error){
      if(error?.code==='ENOENT')return null;
      throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: repository electron-builder.env could not be inspected (${error?.code??'unknown I/O error'})`),{code:'RECEIPT_BUILD_INPUT_NOT_PINNED',cause:error});
    }
    const parsed=require('dotenv').parse(contents);
    receipt.assertNoBuilderToolPathOverrides(parsed,'repository electron-builder.env');
    return loadEnv(envFile);
  };
}

function loadBuilderDeps(){
  const builder=require('electron-builder/out/builder');
  const appBuilder=require('app-builder-lib');
  const configLoader=require('app-builder-lib/out/util/config/load');
  const {NsisTarget}=require('app-builder-lib/out/targets/nsis/NsisTarget');
  const {AppPackageHelper}=require('app-builder-lib/out/targets/nsis/nsisUtil');
  const {getPath7za}=require('app-builder-lib/out/toolsets/7zip');
  const {Arch}=require('builder-util');
  const projectRoot=path.resolve(__dirname,'..');
  return {
    normalizeOptions:builder.normalizeOptions,Packager:appBuilder.Packager,build:appBuilder.build,NsisTarget,AppPackageHelper,
    loadRepoBuilderEnv:createRepoEnvLoader(projectRoot,configLoader.loadEnv),
    // Called only after electron-builder created the payload with this same 7za; no extra download.
    sevenZipResolver:async()=>({file:await getPath7za()}),
    archName:arch=>{const name=Arch[arch];if(typeof name!=='string')throw Error('RECEIPT_ARCH_UNKNOWN');return name;},
    projectRoot,appBuilderLibVersion:require('app-builder-lib/package.json').version,
  };
}

// Order: reserve (sync) -> validate arguments (sync) -> read-only input preflight -> packager object
// -> cross-process lock -> running record -> observers -> build -> complete -> release in reverse.
// Nothing before the lock writes a file; a rejected call creates no packager, lock, record or hook.
async function buildWithReceipt(rawOptions,depsOverride){
  const reservation=reserveBuild();
  let recorder=null,lock=null,uninstall=null,failure=null;
  try{
    const deps=depsOverride??loadBuilderDeps();
    const options=receipt.validateBuildArguments(rawOptions,{projectRoot:deps.projectRoot});
    receipt.assertNoBuilderToolPathOverrides(process.env,'inherited process environment');
    const inputs=await receipt.verifyBuildInputs({projectRoot:deps.projectRoot});
    if(typeof deps.loadRepoBuilderEnv==='function')await deps.loadRepoBuilderEnv();
    receipt.assertNoBuilderToolPathOverrides(process.env,'repository electron-builder.env');
    const buildOptions=deps.normalizeOptions(options);
    const packager=new deps.Packager(buildOptions);
    if(!receipt.samePath(packager.projectDir,deps.projectRoot))throw Object.assign(Error('RECEIPT_BUILD_INPUT_NOT_PINNED: packager projectDir is not the repository'),{code:'RECEIPT_BUILD_INPUT_NOT_PINNED'});
    const receiptDir=deps.receiptDir??path.join(deps.projectRoot,'release','build-receipts');
    recorder=new receipt.BuildReceiptRecorder({
      projectRoot:deps.projectRoot,version:inputs.version,receiptDir,packager,expectedOutDir:inputs.outputDirectory,
      archName:deps.archName,sevenZipResolver:deps.sevenZipResolver,appBuilderLibVersion:deps.appBuilderLibVersion,
      argv:deps.argv??process.argv.slice(2),...(deps.now?{now:deps.now}:{}),...(deps.buildId?{buildId:deps.buildId}:{}),
      ...(deps.timeoutMs?{timeoutMs:deps.timeoutMs}:{}),...(deps.settleMs?{settleMs:deps.settleMs}:{}),
    });
    lock=await receipt.acquireBuildLock({lockPath:path.join(receiptDir,'build.lock'),buildId:recorder.buildId});
    await recorder.start();
    uninstall=receipt.installBuilderObservers({NsisTarget:deps.NsisTarget,AppPackageHelper:deps.AppPackageHelper,adaptNsis:deps.adaptNsis,getRecorder:target=>recorder.owns(target)?recorder:null});
    packager.onAfterPack(async context=>{
      await receipt.verifyAfterPackBuildInputs(context,{...inputs,projectRoot:deps.projectRoot});
      return recorder.observeAfterPack(context);
    });
    packager.onArtifactCreated(event=>recorder.observeArtifact(event));
    const result=await deps.build(buildOptions,packager);
    const completed=await recorder.complete({cancelled:Boolean(packager.cancellationToken?.cancelled)});
    console.log(`Build receipt: ${completed.receiptPath}\nBuild ID: ${completed.buildId}`);
    return result;
  }catch(error){
    failure=error;
    if(recorder&&(recorder.state==='running'||recorder.state==='invalid')){
      const diagnostic=await recorder.fail(error).catch(()=>null);
      if(diagnostic)console.error(`Build receipt NOT complete. Diagnostic: ${diagnostic}`);
    }
    throw error;
  }finally{
    if(uninstall)uninstall();
    if(lock){
      const released=await lock.release().catch(()=>false);
      if(!released){
        console.error(`Build lock ${lock.lockPath} was not released: its owner token changed. Check owner.json before removing it manually.`);
        if(!failure)process.exitCode=1;
      }
    }
    releaseBuild(reservation);
  }
}

function wrapBuildTask(task){
  return args=>Promise.resolve().then(()=>task(args)).catch(error=>{
    process.exitCode=1;
    process.on('exit',()=>{process.exitCode=1;});
    const {ExecError,InvalidConfigurationError,log}=require('builder-util');
    if(error instanceof InvalidConfigurationError)log.error(null,error.message);
    else if(!(error instanceof ExecError)||!error.alreadyLogged){
      log.error({failedTask:task.name||'buildWithReceipt',stackTrace:error?.stack},error?.message??String(error));
    }
  });
}

function runCli(){
  const {createYargs,configureBuildCommand}=require('electron-builder/out/builder');
  return createYargs().command(['build','*'],'Build with a build-run receipt',configureBuildCommand,wrapBuildTask(args=>buildWithReceipt(args))).help().strict().recommendCommands().argv;
}
if(require.main===module)runCli();
module.exports={buildWithReceipt,loadBuilderDeps,runCli,createRepoEnvLoader,wrapBuildTask};
