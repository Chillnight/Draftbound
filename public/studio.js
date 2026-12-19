import { installOffer } from './update-flow.mjs';
import { mountLauncher } from './launcher.mjs';
import { showNotices } from './offline-notices.mjs';
import { beginManuscriptOpening } from './manuscript-opening.mjs';
import { openMainRange } from './main-range-host.mjs';
import { t, setUILanguage, uiLanguage, registerTranslation } from './i18n.mjs';
import * as P from './project-tools.mjs';
import {createWindowedList} from './windowed-list.mjs';
import {layoutFields} from './layout-controls.mjs';
import {createSnapshotClient} from './snapshot-client.mjs';
import {createSnapshotManager} from './snapshot-manager.mjs';
import { mountProjectSpellingControl, commitProjectSpellingDraft } from './project-spelling-control.mjs';
import { corkboardSceneIds } from './corkboard-model.mjs';
import { corkboardRemovalImpact } from './corkboard-creative-model.mjs';
import { runProjectConversion, projectConversionFailure } from './project-conversion-ui.mjs';
import { mountWritingScenes } from './writing-tools.mjs';
const $ = s => document.querySelector(s);
const n=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
const tr=(de,en)=>{registerTranslation(de,en);return uiLanguage()==='en'?en:de;};
const id=()=>crypto.randomUUID();
export function createStudio(ctx) {
 const { getProject:project, getChapter:chapter, getScene:scene, changed, refresh, load, save, toast, openModal, field, formActions, applyTheme, editWorld, editNote }=ctx;
 const desktop=window.writingDesktop;
 let libraryInfo, splitReference, opening;
 let startupUpdateResult, updateStatus, startupSuperseded = false;
 // W7-BackupRecovery: manual snapshots live in the snapshot store and are reached over HTTP (snapshot-client.mjs).
 const snapshotClient=ctx.snapshotClient||createSnapshotClient({getSession:()=>({sessionId:ctx.getSessionId?.(),projectId:project()?.id,storeId:ctx.getSnapshotStoreId?.()})});
 const snapshotManager=createSnapshotManager({client:snapshotClient,background:ctx.background,getProject:project,getChapter:chapter,getScene:scene,
  ensureSaved:ctx.ensureSnapshotSaved,
  changed:kind=>{changed(kind);if(kind==='restore')refreshAll();},settleComments:()=>ctx.settleComments(),getGeneration:()=>ctx.getGeneration(),
  openModal,closeModal:()=>ctx.closeModal?.(),toast,uiLanguage,confirmDialog:confirmInModal});
 function rawButton(label,fn,cls='quiet-button'){const b=n('button',cls);b.append(n('span','user-content',label));b.type='button';b.addEventListener('click',async()=>{try{await fn();}catch(e){toast(e.message);}});return b;}
 function button(de,en,fn,cls='quiet-button'){const b=rawButton(tr(de,en),fn,cls);b.firstChild.className='';return b;}
 function close(){ $('#modal').close(); }
 function refreshAll(){ refresh();load(chapter()?.id,scene()?.id); }
 async function flush(){while(ctx.isSaving())await new Promise(r=>setTimeout(r,30));if(!(await save()))throw new Error(tr('Bitte zuerst speichern.','Please save first.'));}
 let disposeLauncher, libraryRevision=0;
 async function libraryScreen(first=false, initialInfo){
  const revision=++libraryRevision;
  if (opening) return;
  if(!desktop)return toast(tr('Die Projektbibliothek ist in der Windows-App verfügbar.','The project library is available in the Windows app.'));
  if(!first){await flush(); if(ctx.modalDirty()) throw new Error(tr('Speichere oder schließe zuerst das offene Formular.','Save or close the open form first.'));}
  const info=initialInfo ?? await desktop.library();
  if (opening || revision!==libraryRevision) return;
  disposeLauncher?.();
  libraryInfo=info;
  if ($('#startup-update-notice')) showStartupNotice();
  document.body.classList.add('library-open');
  ctx.navigationChanged();
  const host=$('#library-screen')||n('section','library-screen');host.id='library-screen';document.body.append(host);host.replaceChildren();
  const center=n('div','library-panel');host.append(center);
  host.classList.remove('with-launcher');
  if(!libraryInfo.configured){
  const logo=n('img','library-logo');logo.src='/branding-icon.png';logo.alt='Draftbound';center.append(logo,n('h1','','Draftbound'),n('p','library-tagline','Build your world. Shape your story.'));
  const lang=n('select');lang.setAttribute('aria-label','Language / Sprache');for(const [value,label]of[['de','Deutsch'],['en','English']]){const o=n('option','',label);o.value=value;lang.append(o);}lang.value=uiLanguage();lang.addEventListener('change',async()=>{const previous=uiLanguage();try{await desktop.setLanguage(lang.value);setUILanguage(lang.value);await libraryScreen(true);}catch(e){lang.value=previous;toast(e.message);}});center.append(lang);

   center.append(n('h2','',tr('Wo sollen deine Geschichten wohnen?','Where should your stories live?')),n('p','helper',tr('Wähle den Speicherordner für Dokumente, Welten und Projekte. Jedes Projekt erhält einen eigenen Unterordner.','Choose a folder for documents, worlds and projects. Every project gets its own subfolder.')));
   const root=n('input');root.value=libraryInfo.defaultRoot;root.readOnly=true;root.setAttribute('aria-label',tr('Speicherordner','Storage folder'));center.append(root);
   if(ctx.storageSettings)center.append(button('Erweiterte Speicheroptionen …','Advanced storage options …',ctx.storageSettings));
   center.append(button('Ordner auswählen …','Choose folder …',async()=>{const dir=await desktop.chooseFolder();if(dir)root.value=dir;}),button('Diesen Speicherordner verwenden','Use this storage folder',async()=>{await desktop.configureRoot({directory:root.value,moveProjects:false});await libraryScreen(true);},'primary-button'));return;
  }

  const open=async(entry,sectional)=>{
    const future=entry.conversionKind==='future';
    if(future){toast(projectConversionFailure('E_STORAGE_UNSUPPORTED_VERSION',uiLanguage()));return;}
    if(entry.loadError)return recovery(entry);
    if(sectional && entry.directory===libraryInfo.activeDirectory){
     toast(tr('Schließe zuerst das offene Projekt, um es abschnittsweise zu bearbeiten.','Close the open project first to edit it in sections.'));
     return;
    }
    if(opening || !host.isConnected || !host.contains(center))return;
    const finishView = beginManuscriptOpening(desktop,entry,projection => {
      if (project() || $('#scene-bar') || $('#studio-editor-actions')) return;
      sceneTools(projection);
      const bars = [$('#scene-bar'), $('#studio-editor-actions')];
      return committed => { if (!committed) for (const bar of bars) bar?.remove(); };
    });
    const ticket = opening = { finish(committed=false) {
      if (opening !== ticket) return;
      opening = undefined;
      finishView?.(committed);
    }};
    try {
      if (!(await ctx.prepareProjectSwitch())) return;
      const selection={listing:info.listing,projectId:entry.projectId};
      if(sectional && entry.unified && desktop.openRange)return await launchMainRange(entry.id,entry.pendingSections?'pending':'format',selection);
      if(sectional)return await launchManuscript({action:'open',id:entry.id,selection});
      const entered=await openManagedProject(entry.id,selection);
      ticket.finish(entered);
    } finally { ticket.finish(); }
   };

  function choose(title,choices){
    const body=openModal(title);
      const group=n('div','choice-actions');
    for(const [de,en,action] of choices)group.append(button(de,en,async()=>{
      await ctx.closeModal();
      if(!$('#modal').open)await action();
    }));
    body.append(group);
    group.firstChild?.focus();
  }
  disposeLauncher=mountLauncher({host,root:center,info,desktop,language:uiLanguage(),open,toast,isOpening:()=>!!opening,
    liveChapter:entry=>project()?.id===entry.projectId && info.activeDirectory===entry.directory ? chapter()?.title : null,
    actions:{
      new:()=>desktop.openPaged?choose(tr('Neu','New'),[
        ['Neues Projekt','New project',newProject],['Großes Manuskript …','Large manuscript …',largeManuscript]
      ]):newProject(),
      open:async()=>{
        if(!(await ctx.prepareProjectSwitch()))return;
        const result=await desktop.importProject();
        if(result)await openImportedSelection(result);
      },
      import:()=>choose(tr('Importieren','Import'),[
        ['Projektarchiv importieren …','Import archive …',openArchiveImport],
        ...(desktop.openPaged?[['Textdatei als großes Manuskript …','Text file as large manuscript …',()=>largeManuscript('import')]]:[]),
        ...(project()?[['Dokument ins offene Projekt …','Document into open project …',ctx.importDocument]]:[])
      ]),
      settings:options,updates,storage:ctx.storageSettings||options,notices,reload:()=>libraryScreen(true),
      ...(project()&&{back:()=>ctx.navigate(-1),forward:()=>ctx.navigate(1),return:ctx.returnToProject,
        close:async()=>{await flush();if(!(await ctx.prepareProjectSwitch()))return;await desktop.closeProject();location.reload();}})
    }});
  ctx.navigationChanged();
 }
 function availableMessage(result) {
  return 'Draftbound ' + result.latestVersion + tr(' ist verfügbar.', ' is available.');
 }
 function updateHint(result) {
  return availableMessage(result) + (result.source === 'github'
   ? tr(' Das Setup findest du auf GitHub.', ' Download the installer from GitHub.')
   : tr(' Prüfe das Update, um die Installation vorzubereiten.', ' Check for updates to prepare the installation.'));
 }
 function dismissStartupNotice() {
  $('#startup-update-notice')?.remove();
 }
 function clearStartupUpdate() {
  startupSuperseded = true;
  startupUpdateResult = undefined;
  dismissStartupNotice();
 }
 function showStartupNotice() {
  dismissStartupNotice();
  if (updateStatus?.isConnected) {
   updateStatus.textContent = updateHint(startupUpdateResult);
   return;
  }
  const notice = n('aside','startup-update-notice');
  notice.id = 'startup-update-notice';
  notice.setAttribute('role','status');
  const dismiss = button('×','×',dismissStartupNotice,'quiet-button');
  dismiss.setAttribute('aria-label',tr('Hinweis schließen','Dismiss notification'));
  const action = ['signed','github-signed'].includes(startupUpdateResult.source)
   ? button('Update prüfen','Check for updates',()=>updates(true),'quiet-button')
   : button('Details','Details',updates,'quiet-button');
  notice.append(n('span','',availableMessage(startupUpdateResult)),action,dismiss);
  document.body.append(notice);
 }
 async function beginStartupUpdateCheck() {
  if (!desktop?.checkStartupUpdates || libraryInfo?.checkForUpdatesOnStartup !== true) return;
  try {
   const result = await desktop.checkStartupUpdates();
   if (startupSuperseded || result?.status !== 'available' || result.canInstall !== false ||
       result.source !== libraryInfo.updateSource || !libraryInfo.checkForUpdatesOnStartup) return;
   startupUpdateResult = result;
   showStartupNotice();
  } catch {
   // A background check must never interrupt the library or project recovery.
  }
 }
 async function conversionDialog(inspection,start){
  const result=await runProjectConversion({
   inspection,
   start,
   wait:jobId=>desktop.conversion.wait(jobId),
   cancel:jobId=>desktop.conversion.cancel(jobId),
   onProgress:callback=>desktop.conversion.onProgress(callback),
   openModal,
   closeModal:ctx.closeModal,
   setModalCancel:ctx.setModalCancel,
   clearModalDirty:ctx.clearModalDirty,
   uiLanguage,
  });
  if(result?.state==='cancelled')return false;
  if(result?.state!=='completed'){
   toast(projectConversionFailure(result?.errorCode,uiLanguage()));
   return false;
  }
  if(result.opened?.status==='stale'){
   toast(tr('Die Auswahl hat sich geändert. Prüfe das Projekt erneut.','The selection changed. Inspect the project again.'));
   return false;
  }
  if(result.opened?.status!=='opened'){
   toast(tr('Die Konvertierung wurde abgeschlossen, aber das Projekt konnte nicht geöffnet werden. Öffne es erneut aus der Bibliothek.','Conversion completed, but the project could not be opened. Open it again from the library.'));
   return false;
  }
  if (!await enterProject()) return false;
  showConversionSuccess(result.opened.warning);
  return true;
 }
 function showConversionSuccess(warning){
  const body=openModal(tr('Projekt konvertiert','Project converted'));
  body.append(n('p','',tr('Das Projekt wurde konvertiert. Die geprüfte Sicherung „pre-conversion“ ist verfügbar.','The project was converted. The verified “pre-conversion” backup is available.')));
  if(warning)body.append(n('p','warning',tr('Das Projekt ist geöffnet. Die automatische Sicherung oder App-Einstellungen konnten nicht gespeichert werden.','The project is open. Its automatic backup or app preferences could not be saved.')));
  const actions=n('div','modal-actions');
  const done=n('button','quiet-button',tr('Schließen','Close'));
  done.type='button';done.addEventListener('click',()=>close());
  if(ctx.storageSettings){
   const backups=n('button','primary-button',tr('Sicherung anzeigen','Show backup'));
   backups.type='button';backups.addEventListener('click',()=>{close();ctx.storageSettings();});
   actions.append(backups,done);
  }else actions.append(done);
  body.append(actions);
 }
 async function launchMainRange(id,reason,selection){
  const panel=$('.library-actions');
  if(panel?.getAttribute('aria-busy')==='true')return false;
  panel?.setAttribute('aria-busy','true');
  try{
   await openMainRange({desktop,id,reason,selection,language:uiLanguage(),onReady:opening?.finish});
  }finally{
   opening?.finish();
   try { await libraryScreen(true); }
   finally { panel?.removeAttribute('aria-busy'); }
  }
  return false;
 }
 async function launchManuscript(options) {
  const panel=$('.library-actions');
  if(panel?.getAttribute('aria-busy')==='true')return;
  panel?.setAttribute('aria-busy','true');
  try{await desktop.openPaged(options);}
  finally{
   opening?.finish();
   try { await libraryScreen(true); }
   finally { panel?.removeAttribute('aria-busy'); }
  }
 }
 function largeManuscript(source='new'){
  const body=openModal(tr('Großes Manuskript','Large manuscript'));
  const form=n('form','modal-form');
  body.append(n('p','helper',tr(
   'Durchgehend schreiben, Seiten anzeigen und abschnittsweise speichern. Dieses Format benötigt die neue Windows-App. Im eigenen Schreibfenster stehen Suche, Formatierung, TXT-Export und Manuskriptsicherung zur Verfügung.',
   'Write continuously with page view and incremental saves. This format requires the new Windows app. The separate editor includes search, formatting, TXT export and manuscript backups.')),form);
  const projects=libraryInfo.projects.filter(entry=>!entry.loadError&&!entry.paged&&!entry.requiresSectionEditor);
  const action=field(form,tr('Quelle','Source'),'select','new',{
   new:tr('Leeres Manuskript','Blank manuscript'),import:tr('Textdatei öffnen (UTF-8)','Open text file (UTF-8)'),
   ...(projects.length?{copy:tr('Manuskript aus Projekt kopieren','Copy manuscript from project')}:{}),
   restore:tr('Manuskriptsicherung als Kopie öffnen','Open manuscript backup as a copy'),
  });
  action.id='large-source';action.value=source;
  const original=field(form,tr('Originalprojekt','Original project'),'select','',{});
  original.id='large-original';
  for(const entry of projects)original.add(new Option(entry.title+' · '+entry.id,entry.id));
  const title=field(form,tr('Neuer Titel','New title'),'input','');
  title.required=true;title.maxLength=500;title.id='large-title';
  const note=n('p','helper');form.append(note);
  const showSource=()=>{
   original.disabled=action.value!=='copy';
   original.parentElement.hidden=original.disabled;
   note.textContent=action.value==='copy'?tr(
    'Nur die aktiven Kapitel, Szenen, Kommentare und ihre Formatierung werden kopiert. Szenen mit geschützten Ankern sind schreibgeschützt. Weltbau, Recherche, Papierkorb und frühere Stände bleiben im unveränderten Original.',
    'Copies active chapters, scenes, comments and formatting. Scenes with protected anchors are read-only. Worldbuilding, research, trash and older revisions stay in the unchanged original.'):
    action.value==='import'?tr('Jeder Zeilenumbruch beginnt einen Absatz. Die Textdatei bleibt unverändert.','Each line break starts a paragraph. The source stays unchanged.'):
    tr('Sichere immer den ganzen Manuskriptordner mit allen Modulen.','Always back up the entire manuscript folder including its modules.');
  };
  action.addEventListener('change',showSource);showSource();
  formActions(form,async()=>{
   if(!(await ctx.prepareProjectSwitch()))return;
   const options={action:action.value,title:title.value.trim(),id:original.disabled?undefined:original.value};
   ctx.clearModalDirty();close();
   try{await launchManuscript(options);}catch(error){toast(error.message);}
  });
 }
 async function openManagedProject(id,selection){
  ctx.background?.prepareProjectRead?.();
  const opened=await desktop.openProject(id,selection);
  if(opened?.status!=='opened' && opened?.status!=='sections-required')opening?.finish();
  if(opened?.status==='memory-required'){toast(opened.message);return false;}
  if(opened?.status==='sections-required'){
   if(opened.full && desktop.openRange)return launchMainRange(id,opened.reason,selection);
   return launchManuscript({action:'open',id,selection});
  }
  if(opened?.status==='conversion-required')return conversionDialog(opened.inspection,planToken=>desktop.conversion.startProjectOpen({id,planToken}));
  if(opened?.status==='incompatible'){
   toast(tr('Dieses Projekt wurde mit einer neueren Draftbound-Version erstellt. Installiere eine neuere Version, bevor du es öffnest.','This project was created with a newer version of Draftbound. Install a newer version before opening it.'));
   return false;
  }
  if(opened?.status==='recovery-required'){
   const {code,reason}=opened.inspection??{};
   const message=projectConversionFailure(code,uiLanguage(),reason);
   const entry=libraryInfo?.projects?.find(item=>item.id===id);
   if(entry?.unified && ['E_STORAGE_CORRUPT','E_STORAGE_INCOMPLETE'].includes(code) && reason==='project-unavailable'){
    await recovery({...entry,loadError:message});
   }else toast(message);
   return false;
  }
  if(opened?.status==='stale'){
   toast(tr('Die Bibliothek hat sich geändert. Bitte erneut auswählen.','Library changed. Select the book again.'));
   await libraryScreen(true);
   return false;
  }
  if(opened?.status!=='opened')return false;
  if(opened.unchanged && project() && !retryOpen){document.body.classList.remove('library-open');ctx.returnToProject();return true;}
  if (!await enterProject()) return false;
  if(opened.warning)toast(tr('Das Projekt ist geöffnet. Die automatische Sicherung oder App-Einstellungen konnten nicht gespeichert werden.','The project is open. Its automatic backup or app preferences could not be saved.'));
  return true;
 }
 async function openImportedSelection(selection){
  if(selection.managedProjectId)return openManagedProject(selection.managedProjectId);
  const inspection=selection.inspection;
  if(!inspection||typeof selection.selectionToken!=='string'){
   toast(tr('Das ausgewählte Projekt konnte nicht geprüft werden.','The selected project could not be inspected.'));
   return false;
  }
  if(inspection.kind==='legacy'||inspection.kind==='mixed'){
   return conversionDialog(inspection,planToken=>desktop.conversion.startExternal({planToken}));
  }
  if(inspection.kind==='future'){
   toast(tr('Dieses Projekt wurde mit einer neueren Draftbound-Version erstellt. Installiere eine neuere Version, bevor du es importierst.','This project was created with a newer version of Draftbound. Install a newer version before importing it.'));
   return false;
  }
  if(inspection.kind!=='ready'){
   toast(projectConversionFailure(inspection.code,uiLanguage(),inspection.reason));
   return false;
  }
  const result=await desktop.conversion.importExternalReady({planToken:selection.selectionToken});
  if(result?.status==='reinspect'){
   if(result.inspection?.kind==='legacy'||result.inspection?.kind==='mixed'){
    return conversionDialog(result.inspection,planToken=>desktop.conversion.startExternal({planToken}));
   }
   toast(tr('Das ausgewählte Projekt hat sich seit der Prüfung geändert. Wähle es erneut aus.','The selected project changed after inspection. Select it again.'));
   return false;
  }
  if(result?.status==='stale'){
   toast(tr('Die Auswahl hat sich geändert. Wähle das Projekt erneut aus.','The selection changed. Choose the project again.'));
   return false;
  }
  if(result?.status==='opened'){
   if (!await enterProject()) return false;
   if(result.warning)toast(tr('Das Projekt ist geöffnet. Die automatische Sicherung oder App-Einstellungen konnten nicht gespeichert werden.','The project is open. Its automatic backup or app preferences could not be saved.'));
   return true;
  }
  return false;
 }
 async function openArchiveImport(){
  const selected=await desktop.chooseArchive();
  if(!selected)return;
  const plan=selected.conversion;
  if(plan && !['ready','legacy','mixed'].includes(plan.kind)){
   toast(projectConversionFailure(plan.code||'E_STORAGE_CORRUPT',uiLanguage()));
   return;
  }
  const convert=plan?.kind==='legacy'||plan?.kind==='mixed';
  const body=openModal(convert?tr('Alte Projektversion erkannt','Older project format detected'):tr('Archiv als neues Projekt importieren','Import archive as new project'));
  const form=n('form','modal-form');
  if(convert)form.append(n('p','',tr(
   `„${selected.title}“ verwendet Projektformat ${plan.sourceSchema}. Draftbound sichert das vollständige Originalarchiv als „pre-conversion“ und erstellt eine Projektkopie im Format ${plan.targetSchema}.`,
   `“${selected.title}” uses project format ${plan.sourceSchema}. Draftbound will back up the original archive as “pre-conversion” and create a project copy in format ${plan.targetSchema}.`)));
  if(selected.externalSnapshotsUnavailable)form.append(n('p','warning',tr('Dieses ältere Archiv enthält nur die Projektdateien. Separat gespeicherte Schnappschüsse können daraus nicht wiederhergestellt werden.','This older archive contains only project files. Separately stored snapshots cannot be restored from it.')));
  if(selected.missingAreas?.length){
   const warning=n('div','warning');
   warning.append(n('strong','',tr('Dieses Archiv ist unvollständig.','This archive is incomplete.')));
   const list=n('ul');
   for(const label of selected.missingAreas)list.append(n('li','',label));
   warning.append(list,n('div','',tr('Diese Bestandteile fehlen im importierten Projekt.','These parts will be missing from the imported project.')));
   form.append(warning);
  }
  body.append(form);
  const title=field(form,tr('Projektname','Project name'),'input',selected.title);
  title.required=true;
  title.maxLength=500;
  body.append(n('p','helper',tr('Ein neuer Projektordner wird erstellt. Vorhandene Projekte und die Archivdatei bleiben erhalten.','A new project folder will be created. Existing projects and the archive file remain intact.')));
  formActions(form,async()=>{
   if(!(await ctx.prepareProjectSwitch()))return false;
   const result=await desktop.importArchive({token:selected.token,title:title.value,...(convert?{conversionPlanToken:plan.planToken}:{})});
   if(!result || result.stale || result.status && result.status!=='opened')return false;
   ctx.clearModalDirty();
   close();
   await enterProject();
  });
  if(convert){
   const submit=form.querySelector('button[type="submit"]');
   if(submit)submit.textContent=tr('Sichern und als Kopie importieren','Back up and import as copy');
   form.querySelector('button[type="button"]')?.focus();
  }
 }
 async function recovery(entry) {
   const body = openModal(tr('Projekt wiederherstellen','Recover project'));
   const status = n('p', 'helper', tr('Intakte Kapitel werden gesucht …','Checking for intact chapters …'));
   status.id = 'salvage-status';
   status.setAttribute('role','status');
   const backups = n('div'), chapters = n('div');
   body.append(n('p','helper',entry.loadError), n('p','helper',tr(
     'Das Original bleibt erhalten. Eine Sicherung wird als neues Projekt mit allen verfügbaren Recherchedateien übernommen.',
     'The original is preserved. A backup is recovered as a new project with all available research files.')), backups, status, chapters);
   // A bad backup folder must not hide intact chapters, and incomplete chapters must not hide backups.
   const list = desktop.listRecovery(entry.id).then(candidates => {
     if (!candidates.length) backups.append(n('p','helper',tr('Keine gültige Sicherung vorhanden.','No valid backup found.')));
     for (const candidate of candidates) backups.append(rawButton(candidate.name+' · '+candidate.title, async () => {
       if (!await ctx.prepareProjectSwitch()) return;
       const result = await desktop.recoverProject({id:entry.id,name:candidate.name});
       if (result?.cancelled || result?.status === 'stale') return;
       ctx.clearModalDirty();
       await enterProject();
     },'library-project'));
   }).catch(() => backups.append(n('p','helper',tr('Sicherungen konnten nicht geprüft werden.','Could not check the backups.'))));
   try {
     const preview = await desktop.inspectChapters(entry.id);
     if (!preview) {
       status.textContent = tr('Keine vollständig lesbaren Kapitel gefunden.','No complete readable chapters found.');
     } else {
       status.textContent = tr('Intakte Kapitel','Intact chapters') + ' · ' + preview.recovered + ' · ' +
         tr('Übersprungen','Skipped') + ' · ' + preview.skipped;
       if (preview.partial) chapters.append(n('p','helper',tr(
         'Die Datei ist unvollständig oder fehlerhaft. Weitere Kapitel können fehlen.',
         'The file is incomplete or malformed. Additional chapters may be missing.')));
       const detail = tr('Nur lesbare Kapitel und Szenen werden als neues Projekt angelegt. Projektnotizen, Verknüpfungen, Recherche, Planung und Sicherungen bleiben im Original.',
         'Only readable chapters and scenes are copied to a new project. Project notes, links, research, planning and backups stay in the original.');
       const action = button('Kapitel als neues Projekt retten','Recover chapters as a new project',async () => {
         if (action.disabled) return;
         action.disabled = true;
         let copy;
         try {
           copy = await desktop.recoverChapters({ id:entry.id, revision:preview.revision });
         } catch {
           status.textContent = tr('Die Rettung wurde abgebrochen. Prüfe die Datei und öffne die Wiederherstellung erneut.',
             'Recovery stopped. Check the file and reopen recovery.');
           return;
         }
         if (body.contains(chapters) && $('#modal').open) {
           close();
           await libraryScreen(true);
         }
         toast(tr('Neues Projekt angelegt','New project created') + ' · ' + copy.title);
       },'library-project');
       action.id = 'salvage-chapters';
       action.title = detail;
       chapters.append(n('p','helper',detail),action);
     }
   } catch {
     status.textContent = tr('Die Kapitel konnten nicht sicher geprüft werden.', 'Could not safely check the chapters.');
   }
   await list;
 }
 let retryOpen = false;
 async function enterProject(){
  const outgoing = project() && ctx.captureReplacementGuard?.();
  closeSplitReference();close();document.body.classList.remove('library-open');
  retryOpen = await ctx.initializeProject() === false;
  // The backend already switched writers. Never offer an old clean model as the new active book.
  if (retryOpen && outgoing?.()) ctx.unloadProject();
  if (retryOpen && !project()) {
    opening?.finish();
    await libraryScreen(true);
    toast(tr('Das Projekt konnte nicht geladen werden. Versuche es erneut.', 'The project could not be loaded. Please try again.'));
  }
  return !retryOpen;
 }
 async function newProject(){
  if(!desktop)return;
  if(!(libraryInfo ??= await desktop.library()).configured){await libraryScreen(true);return;}
  const body=openModal(tr('Neues Projekt','New project')),form=n('form','modal-form');body.append(form);const title=field(form,tr('Projektname','Project name'),'input','');title.required=true;title.maxLength=500;
  const writingMode = field(form, tr('Schreibansicht', 'Writing view'), 'select', 'book', {
   book: tr('Durchgehendes Manuskript', 'Continuous manuscript'),
   chapter: tr('Einzelne Kapitel', 'Individual chapters'),
   scenes: tr('Einzelne Szenen', 'Individual scenes'),
  });
  writingMode.id = 'new-project-writing-mode';
  const view = field(form, tr('Seitenanzeige', 'Page display'), 'select', 'continuous', {
   continuous: tr('Durchgehende Seite', 'Continuous page'),
   pages: tr('Seitenansicht', 'Page view'),
  });
  view.id = 'new-project-page-display';
  const template=field(form,tr('Projektvorlage','Project template'),'select','novel',{'novel':tr('Roman','Novel'),'short-story':tr('Kurzgeschichte','Short story'),'trilogy':tr('Trilogie','Trilogy'),'screenplay':tr('Drehbuch','Screenplay')});
  const layout=layoutFields(form,field,'a5');let layoutTouched=false;layout.profile.addEventListener('change',()=>layoutTouched=true);layout.book.addEventListener('change',()=>layoutTouched=true);template.addEventListener('change',()=>{if(!layoutTouched){layout.profile.value=template.value==='screenplay'?'a4':'book';layout.profile.dispatchEvent(new Event('change'));layoutTouched=false;}});
  const paragraphs = field(form, tr('Absatzstil', 'Paragraph style'), 'select', 'book', {
   book: tr('Buchabsätze · 5 mm Einzug', 'Book paragraphs · 5 mm indent'),
   default: tr('Passend zum Seitenformat', 'Match page size'),
   normal: tr('Dokumentabsätze · ohne Einzug', 'Document paragraphs · no indent'),
  });
  paragraphs.id = 'new-project-paragraphs';
  formActions(form, async () => {
   try {
    if (!(await ctx.prepareProjectSwitch())) return;
    await desktop.createProject({
     title: title.value.trim(), template: template.value, trim: layout.value(),
     language: uiLanguage() === 'en' ? 'en' : 'de-AT',
     writingMode: writingMode.value,
     paragraphMode: paragraphs.value === 'default' ? undefined : paragraphs.value,
    });
    ctx.clearModalDirty();
    if (await enterProject()) {
     ctx.showView('manuscript');
     ctx.setPageView?.(view.value === 'pages');
    }
   } catch (error) { toast(error.message); }
  });
 }
 const notices = () => showNotices({ desktop, openModal, tr, language:uiLanguage() });
 async function options(){
  const spellingOwner=project();
  if(desktop)libraryInfo??=await desktop.library();
  const originalLanguage=uiLanguage(),originalTheme=document.documentElement.dataset.theme||'dark';
  const body=openModal(tr('Optionen','Settings')),form=n('form','modal-form');body.append(n('p','helper','Draftbound '+(libraryInfo?.appVersion||'0.3.0')),form);
  const language=field(form,tr('Sprache der Oberfläche','Interface language'),'select',uiLanguage(),{de:'Deutsch',en:'English'});
  language.id = 'options-language';
  const theme=field(form,tr('Darstellung','Appearance'),'select',document.documentElement.dataset.theme||'dark',{dark:tr('Dunkel (Standard)','Dark (default)'),light:tr('Hell','Light')});
  const pageView=spellingOwner&&ctx.supportsPageView?.()?field(form,tr('Manuskriptansicht','Manuscript view'),'select',ctx.isPageView()?'pages':'continuous',{
   continuous:tr('Fortlaufend','Continuous'),pages:tr('Einzelne Seiten','Individual pages'),
  }):null;
  let pendingSpelling=spellingOwner?ctx.isProjectSpellingEnabled(spellingOwner):false;
  mountProjectSpellingControl({document,form,project:spellingOwner,enabled:pendingSpelling,onChange:value=>{pendingSpelling=value;},labels:{label:tr('Rechtschreibung für dieses Projekt','Spelling for this project'),projectHint:tr('Steuert die lokale Rechtschreibprüfung im aktuell geöffneten Projekt.','Controls local spelling checks in the currently open project.'),noProjectHint:tr('Öffne ein Projekt, um diese projektbezogene Option zu ändern.','Open a project to change this project-specific option.')}});
  const preview=()=>{setUILanguage(language.value,{preview:true});applyTheme(theme.value,{preview:true});desktop?.previewUI({uiLanguage:language.value,theme:theme.value}).catch(e=>toast(e.message));};language.addEventListener('change',preview);theme.addEventListener('change',preview);ctx.setModalCancel(()=>{setUILanguage(originalLanguage,{preview:true});applyTheme(originalTheme,{preview:true});desktop?.previewUI(null).catch(()=>{});});
  if(desktop){const root=n('p','library-path',libraryInfo.root||libraryInfo.defaultRoot);form.append(n('label','',tr('Speicherordner der Projekte','Project storage folder')),root);
   form.append(button(ctx.storageSettings?'Speicherorte & Sicherungen …':'Speicherordner ändern …',ctx.storageSettings?'Storage & backups …':'Change storage folder …',async()=>{
    if(ctx.storageSettings){ctx.storageSettings();return;} // W7-BackupRecovery (M5, R-53): planned, verified, resumable moves only
    if(project())await flush(); const dir=await desktop.chooseFolder();if(!dir||dir===libraryInfo.root)return;
    const choice=openModal(tr('Projekte mitverschieben?','Move existing projects?'));choice.append(n('p','helper',tr('Sollen alle Projekte aus deinem bisherigen Speicherordner in den neuen Ordner mitverschoben werden?','Move all projects from your current storage folder into the new folder?')),n('p','library-path',dir));
    for(const moveProjects of[true,false])choice.append(button(moveProjects?'Alle Projekte mitverschieben':'Nur Speicherordner ändern',moveProjects?'Move all projects':'Only change folder',async()=>{
      if(!(await save())||!(await ctx.prepareProjectSwitch()))return;await desktop.configureRoot({directory:dir,moveProjects});ctx.unloadProject();ctx.clearModalDirty();close();await libraryScreen(true);
    },moveProjects?'primary-button':'quiet-button'));choice.append(button('Abbrechen','Cancel',options));
   }));
  }
  form.append(n('p','helper',tr('Eigene Wörterbücher gehören zum jeweiligen Projekt und ziehen mit diesem mit. Die Schreibsprache wählst du separat in den Projekteinstellungen.','Custom dictionaries belong to each project and move with it. Manuscript language is chosen separately in project settings.')));
  form.append(button('Updates','Updates',()=>{
   if (spellingOwner && pendingSpelling !== ctx.isProjectSpellingEnabled(spellingOwner)) {
    toast(tr('Speichere zuerst die Einstellungen.', 'Save your settings first.'));
    return;
   }
   return updates();
  }));
  form.append(button('Sprache & Prüfung','Language & checking',()=>ctx.languageSettings()));
  formActions(form,async()=>{try{if(desktop)await desktop.setUI({uiLanguage:language.value,theme:theme.value});if(spellingOwner&&pendingSpelling!==ctx.isProjectSpellingEnabled(spellingOwner))commitProjectSpellingDraft(spellingOwner,project(),pendingSpelling,ctx.setProjectSpellingEnabled);
   if(pageView&&spellingOwner===project())ctx.setPageView(pageView.value==='pages');
   setUILanguage(language.value);applyTheme(theme.value);ctx.setModalCancel(undefined);ctx.clearModalDirty();close();if(document.body.classList.contains('library-open'))libraryScreen(true);}catch(e){toast(e.message);}});
 }
 async function updates(checkNow = false){
  if (ctx.modalDirty()) {
   toast(tr('Speichere oder schließe zuerst das offene Formular.', 'Save or close the open form first.'));
   return;
  }
  const releasesUrl = 'https://github.com/Chillnight/Draftbound/releases';
  const dialog = $('#modal');
  const body = openModal('Updates');
  const host = n('section','update-view');
  body.append(host);
  const version = libraryInfo?.appVersion || '—';
  const installed = n('p','helper',tr('Installierte Version ', 'Installed version ') + version);
  const status = n('p','update-status',tr('Du kannst hier nach einer neuen Version suchen.', 'Check here for a new version.'));
  status.setAttribute('role','status');
  dismissStartupNotice();
  updateStatus = status;
  if (startupUpdateResult) status.textContent = updateHint(startupUpdateResult);
  const check = button('Update prüfen','Check for updates',checkUpdates,'primary-button');
  const install = button('Installieren','Install',installUpdate,'primary-button');
  const manual = button('Manuell herunterladen','Download manually',openReleases);
  const copy = button('Link kopieren','Copy link',copyReleases);
  const progress = n('progress');
  progress.max = 100;
  progress.setAttribute('aria-label', tr('Downloadfortschritt','Download progress'));
  const actions = n('div','update-actions');
  const fallback = n('div','update-fallback');
  actions.append(install,check,button('Schließen','Close',()=>ctx.closeModal()));
  fallback.append(manual,copy);
  host.append(installed,status,progress,actions,fallback);
  if (desktop?.setStartupUpdateCheck && ['github','signed','github-signed'].includes(libraryInfo?.updateSource)) {
   const setting = n('div','startup-update-setting');
   const label = n('label');
   const checkbox = n('input');
   checkbox.type = 'checkbox';
   checkbox.id = 'startup-update-check';
   checkbox.checked = libraryInfo.checkForUpdatesOnStartup === true;
   label.htmlFor = checkbox.id;
   label.append(checkbox,n('span','',tr('Beim Start nach Updates suchen','Check for updates at startup')));
   const explanation = libraryInfo.updateSource === 'signed'
    ? tr('Draftbound prüft beim Start die signierten Update-Informationen. Das Setup wird erst nach deinem Klick auf „Installieren“ geladen.',
        'Draftbound checks signed release information on startup. The installer downloads only when you choose Install.')
    : tr('Draftbound fragt bei GitHub nach der neuesten Version. Es werden keine Projektdaten gesendet. Den Download startest du selbst.',
        'Draftbound checks GitHub for the latest version without sending any project data. You decide when to download it.');
   const feedback = n('p','update-setting-status');
   feedback.setAttribute('role','status');
   setting.append(label,n('p','helper',explanation),feedback);
   host.append(setting);
   checkbox.addEventListener('change',async () => {
    const previous = libraryInfo.checkForUpdatesOnStartup;
    checkbox.disabled = true;
    feedback.textContent = '';
    try {
     const saved = await desktop.setStartupUpdateCheck(checkbox.checked);
     if (typeof saved !== 'boolean') throw new Error('Invalid setting response');
     libraryInfo = { ...libraryInfo, checkForUpdatesOnStartup: saved };
     checkbox.checked = saved;
     if (!saved) clearStartupUpdate();
    } catch {
     checkbox.checked = previous;
     feedback.textContent = tr('Die Einstellung konnte nicht gespeichert werden.','The setting could not be saved.');
    } finally { checkbox.disabled = false; }
   });
  }
  progress.hidden = install.hidden = true;

  let phase = 'idle', offer, disposed = false;
  const active = () => !disposed && dialog.open && host.isConnected;
  const cancel = id => desktop?.cancelUpdate?.(id)?.catch(()=>{});
  function dispose() {
   if (disposed || active()) return;
   disposed = true;
   if (updateStatus === status) updateStatus = undefined;
   observer.disconnect();
   dialog.removeEventListener('close',dispose);
   if (offer || phase === 'check') void cancel(offer?.offerId);
  }
  const observer = new MutationObserver(dispose);
  observer.observe(body,{childList:true});
  dialog.addEventListener('close',dispose);

  function failure(code) {
   switch (code) {
    case 'FEED_NOT_CONFIGURED': return tr('Die Update-Prüfung ist für diese Ausgabe noch nicht eingerichtet.','Update checks are not configured for this edition yet.');
    case 'NO_RELEASE': return tr('Für diese Version ist kein Direktdownload verfügbar. Du kannst auf GitHub nachsehen.','No in-app download is available for this release. You can check GitHub manually.');
    case 'INVALID_RELEASE': return tr('Das Update konnte nicht sicher bestätigt werden.','The update could not be verified.');
    case 'TARGET_UNAVAILABLE': return tr('Bitte lade das Setup für diese Installation manuell herunter.','Download setup manually for this installation.');
    case 'BUSY': return tr('Ein anderer Vorgang läuft. Versuche es gleich noch einmal.','Another operation is in progress. Try again shortly.');
    case 'SAVE_FAILED': return tr('Prüfe, ob dein Projekt gespeichert und die Absturzsicherung verfügbar ist. Draftbound bleibt geöffnet.','Check that your project is saved and crash recovery is available. Draftbound will stay open.');
    case 'BACKUP_FAILED': return tr('Die Sicherung ist fehlgeschlagen. Draftbound bleibt geöffnet.','The backup failed. Draftbound will stay open.');
    case 'LAUNCH_FAILED': return tr('Das Setup konnte nicht starten. Du kannst es manuell herunterladen.','Setup could not start. You can download it manually.');
    case 'ALREADY_LAUNCHED': return tr('Das Setup ist bereits geöffnet.','Setup is already open.');
    case 'DOWNLOAD_FAILED': return tr('Der Download oder die Prüfung ist fehlgeschlagen. Du kannst das Setup manuell herunterladen.','Download or verification failed. You can download setup manually.');
    default: return tr('Die Update-Prüfung ist gerade nicht möglich. Du kannst das Setup manuell herunterladen.','Update checks are unavailable. You can download setup manually.');
   }
  }
  function showActions() {
   check.disabled = install.disabled = manual.disabled = phase !== 'idle';
   check.hidden = !!offer;
   install.hidden = !offer;
   progress.hidden = phase !== 'download';
  }
  async function copyReleases() {
   try {
    await navigator.clipboard.writeText(releasesUrl);
    toast(tr('Link kopiert.','Link copied.'));
   } catch { status.textContent = releasesUrl; }
  }
  async function openReleases() {
   if (phase !== 'idle') return;
   try { if (await desktop.openUpdateReleases()) return; } catch {}
   status.textContent = tr('Öffne diesen Link im Browser. ', 'Open this link in your browser. ') + releasesUrl;
  }
  async function checkUpdates() {
   if (!active() || phase !== 'idle' || offer) return;
   clearStartupUpdate();
   phase = 'check';
   showActions();
   status.textContent = tr('Suche nach Updates …','Checking for updates …');
   try {
    const result = await desktop.checkUpdates();
    if (!active()) {
     if (result?.offerId) void cancel(result.offerId);
     return;
    }
    if (result.status === 'available') {
     const intro = tr('Verfügbar ist Version ', 'Version ') + result.latestVersion + tr('. ', ' is available. ');
     if (result.canInstall === true && result.offerId) {
      offer = result;
      status.textContent = intro + tr('Draftbound lädt das Update, sichert dein Projekt und schließt sich. Bestätige die Installation anschließend im Setup.',
       'Draftbound will download the update, back up your project and close. Confirm the installation in setup.');
     } else {
      if (result.offerId) void cancel(result.offerId);
      status.textContent = result.source === 'github' ? updateHint(result) : intro + failure('TARGET_UNAVAILABLE');
     }
    } else {
     status.textContent = result.status === 'current'
      ? tr('Du verwendest die aktuelle Version.','You are using the latest version.') : failure(result.code);
    }
   } catch { if (active()) status.textContent = failure(); }
   finally { phase = 'idle'; showActions(); }
  }
  async function installUpdate() {
   if (!offer || phase !== 'idle' || !active()) return;
   phase = 'download';
   progress.value = 0;
   status.textContent = tr('Download wird vorbereitet …','Preparing download …');
   showActions();
   const result = await installOffer({ desktop, offer, active, save:ctx.prepareUpdateClose,
    report(step,percent) {
     phase = step;
     showActions();
     if (step === 'download') {
      progress.value = percent;
      status.textContent = percent === 100 ? tr('Download wird geprüft …','Verifying download …') : 'Download · ' + percent + ' %';
     } else {
      status.textContent = step === 'save' ? tr('Projekt wird gespeichert …','Saving project …')
       : tr('Sicherung und Setup werden vorbereitet …','Preparing backup and setup …');
     }
    },
   });
   if (!active()) return;
   if (!result?.opened) void cancel(offer.offerId);
   offer = undefined;
   phase = result?.opened ? 'launched' : 'idle';
   showActions();
   status.textContent = result?.opened ? tr('Das Setup wurde geöffnet.','Setup has opened.') : failure(result?.code);
  }
  if (checkNow === true) await checkUpdates();
 }
 function sceneTools(projection){
  const c=projection?.project?.chapters?.[0] ?? chapter();if(!c)return;
  const book=projection?.project ?? project();
  const slot = $('#writing-scenes');
  const bar = $('#scene-bar') || n('div', 'scene-bar');
  const row = $('#studio-editor-actions') || n('div', 'studio-editor-actions');
  bar.id = 'scene-bar';
  row.id = 'studio-editor-actions';
  const mode = n('select');
  mode.id = 'writing-mode';
  mode.setAttribute('aria-label', tr('Schreibmodus','Writing mode'));
  for (const [value, label] of [
   ['book', tr('Durchgehendes Manuskript', 'Continuous manuscript')],
   ['chapter', tr('Einzelnes Kapitel', 'Selected chapter')],
   ['scenes', tr('Einzelne Szene', 'Selected scene')],
  ]) {
   const option = n('option', '', label);
   option.value = value;
   mode.append(option);
  }
  mode.value = book.writingMode || 'scenes';
  mode.addEventListener('change', () => {
   if (!ctx.changeWritingMode(mode.value)) mode.value = project().writingMode || 'scenes';
  });
  const select = n('select');
  select.id = 'scene-select';
  select.hidden = book.writingMode !== 'scenes';
  select.setAttribute('aria-label', tr('Szene','Scene'));
  for (const item of c.scenes || []) {
   const option = n('option', 'user-content', item.title);
   option.value = item.id;
   select.append(option);
  }
  select.value = (projection ? c.scenes[0] : scene())?.id || '';
  select.addEventListener('change', () => load(c.id, select.value));
  const add = button('+ Szene', '+ Scene', () => {
   const number = (c.scenes || []).length + 1;
   const item = {id:id(),title:tr(`Szene ${number}`,`Scene ${number}`),status:'idea',synopsis:'',notes:'',tags:'',pov:'',place:'',storyline:'',include:true,blocks:[{runs:[{text:''}]}]};
   c.scenes.push(item);
   P.syncChapterFromScenes(c);
   changed('operation', undefined, {keys:['structure','scene:'+item.id]});
   load(c.id, item.id);
  });
  const details = button('Details', 'Details', () => metadata(project().writingMode !== 'scenes'));
  const chapterInfo = button('Kapitelinfos', 'Chapter info', () => metadata(true));
  const snapshot = button('Snapshot', 'Snapshot', () => snapshots());
  const splitButton = button('Split Editor', 'Split editor', splitEditor);
  splitButton.id = 'split-editor-button';
  splitButton.setAttribute('aria-pressed', String(!!splitReference));
  const trash = book.writingMode === 'scenes' ? button('Szene → Papierkorb', 'Scene → trash', () => {
   if (!scene()) return;
   const deletedSceneId = scene().id, oldIds = new Set(c.scenes.map(item => item.id));
   P.deleteScene(project(), c.id, deletedSceneId);
   const added = c.scenes.filter(item => !oldIds.has(item.id)).map(item => 'scene:'+item.id);
   changed('operation', undefined, {keys:['structure','core:trash','core:comments','scene:'+deletedSceneId,...added]});
   load(c.id);
  }) : null;
  if (slot) {
   mountWritingScenes({slot,bar,row,mode,select,add,details,chapterInfo,snapshot,splitButton,trash});
  } else {
   const column = $('.editor-column'), paper = $('.paper-scroll');
   column.insertBefore(bar, paper);
   column.insertBefore(row, paper);
   bar.replaceChildren(mode, select, add, details, chapterInfo);
   row.replaceChildren(snapshot, splitButton);
   if (trash) row.append(trash);
  }
  if (projection && book.writingMode!=='book') return;
  const modeName=book.writingMode==='scenes'?'scene':book.writingMode==='book'?'book':'chapter';
  const total=modeName==='scene'?count(scene()):modeName==='book'?(projection?.summary?.words ?? ctx.totalWords?.() ?? P.projectWordCount(book)):count(c);
  row.append(n('span','scene-count',modeName==='scene'?tr(`${total} Wörter in dieser Szene`,`${total} words in this scene`):modeName==='book'?tr(`${total} Wörter im Buch`,`${total} words in this book`):tr(`${total} Wörter im Kapitel`,`${total} words in this chapter`)));
 }
 function count(item){
  const words = item?.scenes ? ctx.chapterWords?.(item) : ctx.sceneWords?.(item);
  return words ?? P.blocksWordCount(item?.blocks);
 }
 function metadata(isChapter=false){const target=isChapter?chapter():scene();if(!target)return;const body=openModal(tr(isChapter?'Kapitelinformationen':'Szeneninformationen',isChapter?'Chapter details':'Scene details')),form=n('form','modal-form');body.append(form);
  const fields={};for(const[key,de,en,tag]of[['title','Titel','Title','input'],['synopsis','Zusammenfassung','Synopsis','textarea'],['notes','Notizen','Notes','textarea'],['tags','Tags','Tags','input'],['pov','Perspektive / POV','Point of view','input'],['place','Ort','Place','input'],['storyline','Handlungsstrang','Storyline','input']]){fields[key]=field(form,tr(de,en),tag,target[key]||'');fields[key].maxLength=key==='title'?500:key==='notes'?100000:key==='synopsis'?50000:2000;}
  const status=field(form,'Status','select',target.status,{idea:tr('Idee','Idea'),draft:tr('Entwurf','Draft'),revision:tr('Überarbeitung','Revision'),done:tr('Fertig','Done')});
  ctx.registerRecoveryForm?.(form,{kind:isChapter?'chapter-metadata':'scene-metadata',label:tr(isChapter?'Kapitelinformationen':'Szeneninformationen',isChapter?'Chapter details':'Scene details'),targetId:target.id,fields:()=>({...Object.fromEntries(Object.entries(fields).map(([key,control])=>[key,control.value])),status:status.value})});
  formActions(form,()=>{for(const[key,f]of Object.entries(fields))target[key]=f.value;target.status=status.value;changed('operation',undefined,{keys:isChapter?['structure']:['structure','scene:'+target.id]});refreshAll();ctx.clearModalDirty();close();});
  return fields;
 }
 /* W7-BackupRecovery: own confirmation inside the open dialog; closing the dialog counts as "no". */
 function confirmInModal(text){return new Promise(resolve=>{const box=n('section','snapshot-confirm');box.setAttribute('role','alertdialog');const finish=value=>{ctx.setModalCancel(undefined);box.remove();resolve(value);};box.append(n('p','',text),button('Abbrechen','Cancel',()=>finish(false)),button('Löschen','Delete',()=>finish(true),'danger-text'));ctx.setModalCancel(()=>finish(false));$('#modal-body').prepend(box);});}
 /* W7-BackupRecovery: the manager lists, views, compares, restores (with safety copy) and deletes snapshots from the store. */
 function snapshots(){return snapshotManager.open({chapterId:chapter()?.id});}
 function closeSplitReference() {
  if (!splitReference) return;
  splitReference.panel.remove();
  splitReference = undefined;
  $('.inspector').classList.remove('split-active');
  $('#split-editor-button')?.setAttribute('aria-pressed', 'false');
 }

 function referenceEntries(kind) {
  if (kind === 'world') return ctx.getWorld?.() || project().world;
  return kind === 'notes' ? project().notes : project().chapters;
 }

 function refreshSelectedReference() {
  if (!splitReference) return;
  if (splitReference.owner !== project() || splitReference.session !== ctx.getSessionId?.()) {
   closeSplitReference();
   return;
  }
  const { select, content } = splitReference;
  const kind = select.selectedOptions[0]?.dataset.kind;
  const entry = kind && referenceEntries(kind).find(item => item.id === select.value);
  content.textContent = !entry ? '' : kind === 'world' ? [entry.summary, entry.appearance, entry.details].join('\n\n')
   : kind === 'chapters' ? [entry.notes, entry.synopsis].join('\n\n') : entry.content || '';
 }

 function refreshSplitReference() {
  if (!splitReference) return;
  if (splitReference.owner !== project() || splitReference.session !== ctx.getSessionId?.()) return closeSplitReference();
  const { select } = splitReference;
  const selectedId = select.value, selectedKind = select.selectedOptions[0]?.dataset.kind;
  const placeholder = n('option', '', tr('Notiz / Figur / Lore wählen','Choose note / character / lore'));
  placeholder.value = '';
  const options = [placeholder];
  for (const kind of ['world', 'notes', 'chapters']) {
   for (const item of referenceEntries(kind)) {
    const option = n('option', '', item.title);
    option.value = item.id;
    option.dataset.kind = kind;
    option.selected = item.id === selectedId && kind === selectedKind;
    options.push(option);
   }
  }
  select.replaceChildren(...options);
  refreshSelectedReference();
 }

 function splitEditor() {
  if (splitReference) return closeSplitReference();
  ctx.revealInspector();
  const inspector = $('.inspector'), panel = n('div','split-reference'), select = n('select');
  panel.id = 'split-reference';
  select.setAttribute('aria-label', tr('Referenz auswählen','Choose reference'));
  select.addEventListener('change', refreshSelectedReference);
  const content = n('div','user-content');
  panel.append(n('h3','',tr('Referenz neben dem Text','Reference beside your text')), select, content);
  splitReference = { panel, select, content, owner: project(), session: ctx.getSessionId?.() };
  inspector.prepend(panel);
  inspector.classList.add('split-active');
  $('#split-editor-button')?.setAttribute('aria-pressed', 'true');
  refreshSplitReference();
 }
 async function permanentlyDeleteTrashItem(owner, item) {
  const originalTrash = owner.trash;
  const layout = owner.workspace?.corkboard;
  const remainingTrash = originalTrash.filter(record => record.id !== item.id);
  const remainingScenes = corkboardSceneIds({ chapters: owner.chapters, trash: remainingTrash });
  const impact = corkboardRemovalImpact(layout, remainingScenes);
  let message = tr('Diesen Papierkorbeintrag endgültig löschen?', 'Permanently delete this trash item?');
  if (impact.placements || impact.links) {
   message += ' ' + tr(
    'Das entfernt auf dem Szenenboard {positions} verwaltete Positionen und {links} Verbindungen. Manuell platzierte Verweise bleiben erhalten.',
    'This removes {positions} managed placements and {links} connections from the scene board. Manually placed references are preserved.'
   ).replace('{positions}', String(impact.placements)).replace('{links}', String(impact.links));
  }
  const body = openModal(tr('Papierkorbeintrag löschen', 'Delete trash item'));
  const accepted = await confirmInModal(message);
  if ($('#modal').open && body && !body.firstChild) close();
  if (!accepted || project() !== owner || owner.trash !== originalTrash || owner.workspace?.corkboard !== layout) return;
  owner.trash = remainingTrash;
  changed();
  trash();
 }
 function trash(){const p=project(),host=$('#trash-content');host.replaceChildren();host.append(n('h1','',tr('Papierkorb','Trash')),n('p','helper',tr('Gelöschte Kapitel und Szenen bleiben hier, bis du sie wiederherstellst.','Deleted chapters and scenes stay here until you restore them.')));
  for(const item of p.trash||[]){const card=n('article','snapshot-card');card.append(n('strong','',item.item.title),n('small','',new Date(item.deletedAt).toLocaleString(uiLanguage())),button('Wiederherstellen','Restore',()=>{if(item.type==='scene'&&!p.chapters.length)return toast(tr('Stelle zuerst ein Kapitel wieder her oder erstelle eines.','Restore or create a chapter first.'));if(item.type==='scene'&&!p.chapters.some(c=>c.id===item.parentChapterId)){const body=openModal(tr('Zielkapitel wählen','Choose destination chapter')),select=n('select');for(const c of p.chapters){const o=n('option','',c.title);o.value=c.id;select.append(o);}body.append(select,button('Hier wiederherstellen','Restore here',()=>{P.restoreTrash(p,item.id,select.value);changed();refreshAll();close();trash();},'primary-button'));return;}P.restoreTrash(p,item.id);changed();refreshAll();trash();}),button('Endgültig löschen','Delete permanently',()=>permanentlyDeleteTrashItem(p,item),'danger-text'));host.append(card);}
 }
 function timeline(){const p=project(),host=$('#timeline-content');host.replaceChildren();host.append(n('h1','',tr('Timeline','Timeline')),button('+ Ereignis','+ Event',()=>editEvent(),'primary-button'));for(const event of(p.timeline||[]).slice().sort((a,b)=>a.date.localeCompare(b.date))){const card=n('article','snapshot-card');card.append(n('small','',event.date),n('strong','',event.title),n('p','user-content',event.description),button('Bearbeiten','Edit',()=>editEvent(event)));host.append(card);}}
 function editEvent(event){const body=openModal(tr('Ereignis','Event')),form=n('form','modal-form');body.append(form);const title=field(form,tr('Titel','Title'),'input',event?.title||''),date=field(form,tr('Zeitpunkt (sortierbar: 001, 002 oder Jahr-Monat-Tag)','Time (sortable: 001, 002 or year-month-day)'),'input',event?.date||''),description=field(form,tr('Beschreibung','Description'),'textarea',event?.description||'');title.required=true;title.maxLength=500;date.maxLength=100;description.maxLength=100000;
  const targetId=event?.id||id();ctx.registerRecoveryForm?.(form,{kind:'timeline-event',label:tr('Ereignis','Event'),targetId,fields:()=>({title:title.value,date:date.value,description:description.value})});
  formActions(form,()=>{const record={id:targetId,title:title.value,date:date.value,description:description.value,links:event?.links||[]};if(event)Object.assign(event,record);else pPush('timeline',record);changed('operation',undefined,{keys:['core:timeline']});timeline();ctx.clearModalDirty();close();},event?()=>{project().timeline=project().timeline.filter(e=>e.id!==event.id);changed('operation',undefined,{keys:['core:timeline']});timeline();ctx.clearModalDirty();close();}:undefined);
 }
 function pPush(key,record){project()[key]||=[];project()[key].push(record);}
 function relationships(){const p=project(),host=$('#relationships-content');host.replaceChildren();host.append(n('h1','',tr('Beziehungsübersicht','Relationships')),button('+ Beziehung','+ Relationship',()=>editRelationship(),'primary-button'));for(const rel of p.relationships||[]){const from=p.world.find(w=>w.id===rel.fromId),to=p.world.find(w=>w.id===rel.toId),card=n('article','relationship-card');card.append(button(from?.title||'?',from?.title||'?',()=>from&&editWorld(from.id)),n('span','',`← ${rel.type} →`),button(to?.title||'?',to?.title||'?',()=>to&&editWorld(to.id)),n('p','user-content',rel.description),button('Bearbeiten','Edit',()=>editRelationship(rel)));host.append(card);}}
 function editRelationship(rel){const p=project(),body=openModal(tr('Beziehung','Relationship')),form=n('form','modal-form');body.append(form);const choices=Object.fromEntries(p.world.map(w=>[w.id,w.title]));if(!Object.keys(choices).length){form.append(n('p','helper',tr('Lege zuerst Figuren oder Gruppen im Weltbau an.','Create characters or groups in Worldbuilding first.')));return;}
  const from=field(form,tr('Von','From'),'select',rel?.fromId||p.world[0].id,choices),to=field(form,tr('Zu','To'),'select',rel?.toId||p.world[1]?.id||p.world[0].id,choices),type=field(form,tr('Beziehung (Familie, Feinde, Liebe, Fraktion …)','Relationship (family, enemies, love, faction …)'),'input',rel?.type||''),description=field(form,tr('Notizen','Notes'),'textarea',rel?.description||'');type.maxLength=500;description.maxLength=30000;
  const targetId=rel?.id||id();ctx.registerRecoveryForm?.(form,{kind:'relationship',label:tr('Beziehung','Relationship'),targetId,fields:()=>({fromId:from.value,toId:to.value,type:type.value,description:description.value})});
  formActions(form,()=>{const record={id:targetId,fromId:from.value,toId:to.value,type:type.value,description:description.value};if(rel)Object.assign(rel,record);else pPush('relationships',record);changed('operation',undefined,{keys:['core:relationships']});relationships();ctx.clearModalDirty();close();},rel?()=>{p.relationships=p.relationships.filter(r=>r.id!==rel.id);changed('operation',undefined,{keys:['core:relationships']});relationships();ctx.clearModalDirty();close();}:undefined);
 }
 let researchList;
 function research(){researchList?.dispose();const host=$('#research-content');host.replaceChildren();host.append(n('h1','',tr('Recherche','Research')),button('+ Link / Notiz','+ Link / note',()=>editResearch(),'primary-button'));
  if(desktop)host.append(button('Bild / PDF hinzufügen …','Add image / PDF …',async()=>{const owner=project(),file=await desktop.attachResearch();if(owner!==project())return;if(file?.error)return toast(file.error);if(file){pPush('research',{id:id(),...file,content:'',tags:''});changed();research();}}));
  const list=n('div','research-items');host.append(list);researchList=createWindowedList({container:list,items:project().research||[],keyFor:e=>e.id,estimateHeight:190,scrollElement:list,renderItem:entry=>{const card=n('article','snapshot-card');card.dataset.researchId=entry.id;card.append(n('strong','user-content',entry.title),n('p','user-content',entry.content),n('small','user-content',entry.tags));if(/^research\/.*\.(png|jpg|jpeg|webp|gif)$/.test(entry.source)){const img=n('img','research-image');img.src='/api/'+entry.source;img.alt=entry.title;img.loading='lazy';card.append(img);}if(entry.source)card.append(button('Öffnen','Open',()=>desktop?desktop.openResearch(entry.source):window.open(entry.source,'_blank','noopener')));card.append(button('Bearbeiten','Edit',()=>editResearch(entry)));return card;}});
 }
 function revealResearch(entryId) {
  if (!researchList?.scrollTo(entryId, {align:'center'})) return;
  const card = [...$('#research-content').querySelectorAll('[data-research-id]')].find(node=>node.dataset.researchId===entryId);
  if (!card) return;
  card.tabIndex=-1;
  card.focus({preventScroll:true});
  card.scrollIntoView({block:'nearest'});
 }
 function editResearch(entry){const body=openModal(tr('Recherchematerial','Research material')),form=n('form','modal-form');body.append(form);const title=field(form,tr('Titel','Title'),'input',entry?.title||''),source=field(form,tr('HTTPS-Link / Anhang','HTTPS link / attachment'),'input',entry?.source||''),content=field(form,tr('Notizen','Notes'),'textarea',entry?.content||''),tags=field(form,'Tags','input',entry?.tags||'');title.required=true;title.maxLength=500;source.maxLength=2000;content.maxLength=100000;tags.maxLength=2000;if(source.value.startsWith('research/'))source.readOnly=true;
  const targetId=entry?.id||id();ctx.registerRecoveryForm?.(form,{kind:'research-entry',label:tr('Recherchematerial','Research material'),targetId,fields:()=>({title:title.value,source:source.value,content:content.value,tags:tags.value})});
  formActions(form,()=>{if(source.value&&!/^https:\/\//.test(source.value)&&!/^research\/[\w.-]+$/.test(source.value))return toast(tr('Verwende einen HTTPS-Link.','Use an HTTPS link.'));const record={id:targetId,title:title.value,source:source.value,content:content.value,tags:tags.value};if(entry)Object.assign(entry,record);else pPush('research',record);changed('operation',undefined,{keys:['core:research']});research();ctx.clearModalDirty();close();},entry?()=>{project().research=project().research.filter(r=>r.id!==entry.id);changed('operation',undefined,{keys:['core:research']});research();ctx.clearModalDirty();close();}:undefined);
 }
 function compile(body){const form=n('div','compile-settings');const p=project();p.compileSettings||={titlePage:true,chapterHeadings:true,pageBreaks:true,sceneSeparator:'◇'};
  for(const[key,de,en]of[['titlePage','Titelblatt','Title page'],['chapterHeadings','Kapitelüberschriften','Chapter headings'],['pageBreaks','Seitenumbruch vor Kapiteln','Page break before chapters']]){const label=n('label'),check=n('input');check.type='checkbox';check.checked=p.compileSettings[key]!==false;check.addEventListener('change',()=>{p.compileSettings[key]=check.checked;changed();});label.append(check,document.createTextNode(tr(de,en)));form.append(label);}
  const label=n('label','',tr('Szenentrenner','Scene separator')),input=n('input');input.value=p.compileSettings.sceneSeparator??'◇';input.maxLength=100;input.addEventListener('input',()=>{p.compileSettings.sceneSeparator=input.value;changed();});label.append(input);form.append(label);
  if(p.language?.startsWith('de-')){
    for(const[key,de,en]of[['typography','Buchsatz beim Export','Book typography on export'],['hyphenation','Silbentrennung für PDF / Druck','Hyphenation for PDF / print'],['ligatureSuppression','Ligaturen an Wortfugen vermeiden','Avoid ligatures at compound boundaries']]){
      const line=n('label'),check=n('input');check.type='checkbox';check.checked=key==='ligatureSuppression'?p.compileSettings[key]!==false:p.compileSettings[key]===true;
      check.title=key==='hyphenation'?tr('Gilt nur für PDF und Druck. E-Books verwenden automatische Silbentrennung.','Only for PDF and print. E-books use automatic hyphenation.'):tr('Ändert nur die exportierte Ausgabe. Der Manuskripttext bleibt erhalten.','Changes only exported output. Manuscript text stays intact.');
      check.addEventListener('change',()=>{p.compileSettings[key]=check.checked;changed();});line.append(check,document.createTextNode(tr(de,en)));form.append(line);
    }
    for(const[key,de,en,choices]of[['quoteStyle','Anführungszeichen im Export','Export quotation marks',{regional:tr('Landesüblich','Regional'),german:'„…“',guillemets:'»…«',swiss:'«…»'}],['numberGrouping','Zahlengruppen','Digit grouping',{regional:tr('Landesüblich','Regional'),none:tr('Keine','None')}]]){
      const line=n('label','',tr(de,en)),select=n('select');for(const[value,text]of Object.entries(choices)){const option=n('option','',text);option.value=value;select.append(option);}select.value=p.compileSettings[key]??'regional';select.addEventListener('change',()=>{p.compileSettings[key]=select.value;changed();});line.append(select);form.append(line);
    }
  }
  body.prepend(form);
 }
 function dictionaryImport(body){const p=project(),row=n('div','dictionary-import');row.append(n('h3','',tr('Eigene Wörterbücher hinzufügen','Add custom dictionaries')),n('p','helper',tr('TXT oder Hunspell-DIC: ein Wort pro Zeile. DIC-Grundwörter werden ohne Flexionsregeln importiert. Das Wörterbuch wird im Projekt gespeichert.','TXT or Hunspell DIC: one word per line. DIC base words are imported without inflection rules. The dictionary is saved in your project.')));const input=n('input');input.type='file';input.accept='.txt,.dic';input.setAttribute('aria-label',tr('Wörterbuchdatei','Dictionary file'));input.addEventListener('change',async()=>{try{const file=input.files[0];if(!file)return;if(file.size>2*1024*1024)throw new Error(tr('Maximal 2 MB.','Maximum 2 MB.'));const text=await file.text();let words;try{words=await ctx.background.run('dictionary-parse',text);}catch(e){if(e.message==='DICTIONARY_LIMIT')throw new Error(tr('Maximal 20.000 Wörter, je 100 Zeichen, ohne Leerzeichen.','Up to 20,000 words, each 100 characters, without spaces.'));throw e;}if(p!==project()||!input.isConnected||input.files[0]!==file)return;if(!words.length)throw new Error(tr('Die Datei enthält keine Wörter.','The file contains no words.'));if((p.dictionaries?.length||0)>=50||(p.dictionaries||[]).reduce((sum,d)=>sum+d.words.length,0)+words.length>50000)throw new Error(tr('Maximal 50 Wörterbücher und 50.000 Wörter insgesamt.','Up to 50 dictionaries and 50,000 words in total.'));if(words.length>20000||words.some(w=>w.length>100||/\s/.test(w)))throw new Error(tr('Maximal 20.000 Wörter, je 100 Zeichen, ohne Leerzeichen.','Up to 20,000 words, each 100 characters, without spaces.'));pPush('dictionaries',{id:id(),name:file.name.slice(0,200),words});changed();ctx.annotationsRefresh();toast(tr('Wörterbuch im Projekt gespeichert.','Dictionary saved in project.'));input.value='';}catch(e){toast(e.message);}});row.append(input);for(const d of p.dictionaries||[])row.append(n('p','',`${d.name} · ${d.words.length}`));body.append(row);}
 function goals(){const p=project(),body=openModal(tr('Wortzählung & Ziele','Word counts & goals')),form=n('form','modal-form');body.append(form);const daily=field(form,tr('Tagesziel','Daily word goal'),'input',p.dailyGoal||1000);daily.type='number';daily.min=0;daily.max=1000000;const total=field(form,tr('Gesamtziel','Total word goal'),'input',p.goal);total.type='number';total.min=0;total.max=10000000;
  const date=new Date().toLocaleDateString('en-CA');const today=p.writingProgress?.[date]||0;form.append(n('p','helper',tr(`Heute geschrieben: ${today} Wörter (Textzuwachs).`,`Written today: ${today} words (text additions).`)));for(const c of p.chapters){form.append(n('p','',`${c.title}: ${count(c)}`));for(const s of c.scenes||[])form.append(n('small','scene-count',`${s.title}: ${count(s)}`));}
  ctx.registerRecoveryForm?.(form,{kind:'project-goals',label:tr('Wortzählung & Ziele','Word counts & goals'),targetId:p.id,fields:()=>({dailyGoal:daily.value,totalGoal:total.value})});
  formActions(form,()=>{p.dailyGoal=Number(daily.value);p.goal=Number(total.value);changed('operation',undefined,{keys:['core:dailyGoal','core:goal']});refresh();ctx.clearModalDirty();close();});
 }
 function mount(){
  const brand = $('#project-library-brand');
  registerTranslation('Projekte öffnen', 'Open projects');
  const labelBrand = () => brand.setAttribute('aria-label', tr('Projekte öffnen', 'Open projects'));
  labelBrand();
  window.addEventListener('draftbound-language', labelBrand);
  brand.addEventListener('click', () => libraryScreen().catch((error) => toast(error.message)));
  const nav=$('.mainnav');for(const [view,de,en,symbol]of[['timeline','Timeline','Timeline','◷'],['relationships','Beziehungen','Relationships','↔'],['research','Recherche','Research','▧'],['trash','Papierkorb','Trash','♧']]){
   const b=button(`${symbol} ${de}`,`${symbol} ${en}`,()=>ctx.showView(view),'');b.firstChild.className='nav-label';b.dataset.view=view;nav.append(b);const section=n('section','view collection-view');section.id=view+'-view';section.hidden=true;const inner=n('div','studio-content');inner.id=view+'-content';section.append(inner);$('#workspace').append(section);
  }
  const shortcuts = [
   ['studio-projects', button('Projekte', 'Projects', () => libraryScreen())],
   ['studio-options', button('Optionen', 'Settings', options)],
   ['studio-goals', button('Wortziele', 'Word goals', goals)],
   ['studio-updates', button('Über Draftbound', 'About Draftbound', updates)],
  ];
  for (const [name, control] of shortcuts) control.id = name;
  $('.sidebar-bottom').prepend(...shortcuts.map(([,control]) => control));
 }
 async function ready() {
  if (!desktop) {
   document.body.classList.remove('library-open');
   setUILanguage(localStorage.getItem('draftbound-ui-language') || 'de');
   return true;
  }
  const status = $('#library-startup-status');
  const retry = $('#library-startup-retry');
  if (status) {
   setUILanguage(document.documentElement.lang === 'en' ? 'en' : 'de');
   status.hidden = true;
  }
  if (retry) retry.disabled = true;
  try {
   // This reply already contains preferences and the project list.
   const info = await desktop.library();
   setUILanguage(info.uiLanguage || 'de');
   if (info.theme) applyTheme(info.theme);
   await libraryScreen(true, info);
   void beginStartupUpdateCheck();
  } catch (error) {
   if (!status?.isConnected) throw error;
   status.hidden = false;
   status.textContent = tr('Die Projektübersicht konnte nicht geladen werden.', 'The project library could not be loaded.');
   if (retry) retry.disabled = false;
   else {
    const retryButton = button('Erneut versuchen', 'Try again', ready, 'primary-button');
    retryButton.id = 'library-startup-retry';
    status.after(retryButton);
   }
  } finally {
   await desktop.libraryReady?.();
  }
  return false;
 }

  mount();return { notices, isOpening:()=>!!opening, libraryScreen, newProject, options, updates, editResearch, sceneTools, metadata, revealResearch, snapshots, compile, dictionaryImport, refreshSelectedReference, refreshSplitReference, render:view=>({manuscript:refreshSplitReference,timeline,relationships,research,trash}[view]?.()), ready };
}
