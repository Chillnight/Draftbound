'use strict';
import { createContinuousBook } from './continuous-book.mjs';
import { captureSceneBaseline, planSceneSave } from './scene-delta.mjs';
import { expandPrefixGroups } from './scene-prefix.mjs';
import { readSceneStream, sceneStreamType, unpackSceneBodies, prefixStreamType, prepareScenePack } from './scene-pack.mjs';
import { inlineStatusTitle } from './grammar-status.mjs';
import { cacheLimits, createDerivedMemo, createEditorMemory, createSceneMetrics, createWritingViews, importFits, needsSectionEditing, pasteFits, projectCopyCost, seedUnbrokenBlocks, writingView } from './editor-memory.mjs';
import {SCRAPS_SCHEMA, buildNoteUpdate, ideaPinCount, planScrap, selectedPassage, prepareScrapArchive, requiredScrapSchema, setScrapIncorporated} from './scraps-model.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, SINGLE_FILE_PROJECT_BYTES } from './project-format.mjs';
import { emergencyBackup, emergencyManuscriptParts, fitsProjectOperation, projectCapacityWarning } from './project-safety.mjs';
import {installScrappedPanel} from './scrapped-panel.mjs';
import { createAnnotations } from './annotations.js';
import './language-i18n.mjs';
import {createEditorToolbar} from './editor-toolbar.mjs';
import {installWorkspaceShell} from './workspace-shell.mjs';
import {installWritingTools} from './writing-tools.mjs';
import {fonts} from './font-catalog.mjs';
import { exportFilenameStem } from './export-filename.mjs';
import { DOCX_MEDIA_TYPE, MANUSCRIPT_FONT, MANUSCRIPT_FONT_SIZE, MANUSCRIPT_DEFAULT_ALIGNMENT, MANUSCRIPT_LIMITS, MANUSCRIPT_PROFILE, manuscriptFilename } from './manuscript-layout.mjs';
import { findMentions } from './text-tools.mjs';
import {minimalReplacement} from './review-tools.mjs';
import { createFeatures } from './features.js';
import { createStudio } from './studio.js';
import * as P from './project-tools.mjs';
import { t, uiLanguage, setUILanguage, watchTranslations, registerTranslation, bookExportSummary } from './i18n.mjs';
import {appendBlocks,readBlocks,readTopLevelBlocks,createEditorInputCache,prepareClipboardHtml} from './editor-dom.mjs';
import { installManuscriptImageControls } from './manuscript-image-controls.mjs';
import { relocateManuscriptImageBlock, transferManuscriptImageBlock } from './manuscript-image-input.mjs';
import { imageParagraphsForMutation } from './manuscript-image-anchors.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, IMAGE_FIGURE_SELECTOR, MANUSCRIPT_IMAGE_SCHEMA, MAX_MANUSCRIPT_IMAGE_DATA_CHARS, manuscriptImageDataChars, sameManuscriptImage } from './manuscript-image-model.mjs';
import {createLargeProseIntegration} from './large-prose-integration.mjs';
import {createEditorOptimizationLifecycle} from './editor-optimization-lifecycle.mjs';
import {applyChapterTitleStyle,chapterTitleToggleState,changeChapterTitleFormat,DEFAULT_EDITOR_SETTINGS,isChapterTitleFormatCommand,isParagraphLineHeight,textWidthMode} from './format-tools.mjs';
import {WorkspaceHistory} from './navigation.mjs';
import {createProStudio} from './pro-studio.js';
import { corkboardSceneIds, PROJECT_SCHEMA_WITH_CORKBOARD, reconcileCorkboardLayout } from './corkboard-model.mjs';
import { CREATIVE_CORKBOARD_SCHEMA, encodeLegacyBoard, reconcileBoardCollection } from './corkboard-creative-model.mjs';
import { corkboardReferenceKey, listCorkboardSources } from './corkboard-sources.mjs';
import { createSnapshotClient } from './snapshot-client.mjs';
import * as A from './author-tools.mjs';
import {createSeriesUI} from './series-ui.js';
import {createVisualPlanning} from './visual-planning.js';
import {createAuthorJobs} from './author-jobs.mjs';
import {readRecovery,removeRecoveryIfEqual,listBrowserDrafts,browserDraftSessionKey,createBrowserDraftSlot} from './recovery-store.mjs';
import {chooseBrowserDraft} from './browser-draft-dialog.mjs';
import {createRecoveryJournal,requestRecoveryBase,migrateLegacyDraft,recoveryJobSource,SKIPPED_PROJECT_FIELDS} from './recovery-journal-client.mjs';
import {createRecoveryDialog} from './recovery-dialog.mjs';
import {createStorageSettings} from './storage-settings.mjs';
import {createStorageOverview} from './storage-overview.mjs';
import {createBackupPanel} from './backup-panel.mjs';
import {createWindowedList} from './windowed-list.mjs';
import {createEditorViewport} from './editor-viewport.mjs';
import {createEditorGuides} from './editor-guides.mjs';
import {bookChapterTitleForFormattingRange,bookChapterTitleForRange,createChapterTitleResizeHandler,normalizeChapterTitleValue,shouldAdvanceChapterTitle} from './chapter-title.mjs';
import {executeEditorCommand,applyCharacterFont,deletePageBreakAtCaret} from './editor-commands.mjs';
import {createManuscriptNavigation} from './manuscript-navigation.mjs';
import {createManuscriptOutline,matchesLiveOutlineHeading,mountedOutlineHeading,openingFlowContinuationId,redundantOpeningChapterId} from './manuscript-outline.mjs';
import {DOCUMENT_LAYOUTS,documentLayout} from './document-layout.mjs';
import {SHORTCUTS,matchShortcut,matchesBinding,shortcutDisplay,shortcutById} from './shortcut-registry.mjs';
import {createHelp} from './help-ui.mjs';
import {layoutFields,layoutOptions} from './layout-controls.mjs';
import {createLanguageClient} from './language-client.mjs';
import {createSourceTracker} from './language-engine/context/source-client.mjs'; // PG-5: Quellidentität je Projektinkarnation
import {createActiveSceneRecheckQueue, installCaretRecheck} from './language-recheck-lifecycle.mjs';
import {editorMapping} from './editor-mapping.mjs';
import {createManuscriptHistory} from './manuscript-history.mjs';
import {manuscriptHistoryBlockOffset,manuscriptHistorySelection,manuscriptHistoryTarget,restoreManuscriptHistorySelection} from './manuscript-history-selection.mjs';
import {bookChapterTitleAtSelection,captureBookTitleSelection,createBookTitleHistory,restoreBookTitleSelection} from './manuscript-book-title-history.mjs';
import {blockShapeMatches,prepareManuscriptPublication,resolveManuscriptSelection} from './manuscript-selection-format.mjs';
import {nativeHeadingBreakEdit,planHeadingEdit,stageHeadingClipboard} from './manuscript-heading-edit.mjs';
import {manuscriptFormatTitle,showManuscriptFormatForm} from './manuscript-selection-format-dialog.mjs';
import {createEditorSearch,createSearchHighlighter,sceneFindingRange} from './search-navigation.mjs';
import {createEditorSearchOverview} from './editor-search-overview.mjs';
import {hasSearchGraphemeRange} from './search-matcher.mjs';
import {readBookSearchField} from './book-search.mjs';
import {createProjectSearch,SEARCH_OPTIONS} from './project-search-dialog.mjs';
import { showReplacementDialog } from './replacement-dialog.mjs';
import { mapReplacementSelection } from './manuscript-replace.mjs';
import { createWritingPosition } from './writing-position.mjs';
import {showLanguageSettings} from './language-settings.mjs';
import {attachFloatingPanel,detachReviewPanel} from './review-panel.mjs';
import {MANUAL_REVIEW_EDIT_INTENT,validateManualReviewEdit} from './manual-review-edit.mjs';
import {fantasyWords} from './language-engine/index.mjs';
import {createGrammarCorrectionHistory,snapshotCorrectionAnchors} from './grammar-correction-history.mjs';
import {installSmartQuoteInput,readSmartQuoteContext} from './smart-quotes.mjs';
import {installSmartTypographyInput} from './smart-typography.mjs';
import {countWords} from '../language-engine/analysis/word-pattern.mjs';
import {createAnalysisPanel} from './analysis/panel-loader.mjs';
import {isProjectSpellingEnabled,setProjectSpellingEnabled} from './project-spelling.mjs';
import {createWorkspacePaneControls} from './workspace-pane-controls.mjs';
registerTranslation('Textbreitenmodus','Text width mode');
registerTranslation('Automatisch – innerhalb der Seitenränder','Automatic – within page margins');
registerTranslation('Manuell – eigene Textbreite','Manual – custom text width');
const $ = selector => document.querySelector(selector);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
for(const pair of [['Navigation','Navigation'],['Navigation ein-/ausblenden','Show/hide navigation'],['Kapitelnotizen','Chapter notes'],['Kapitelnotizen ein-/ausblenden','Show/hide chapter notes'],['Manuskript-Standardschrift','Default manuscript font'],['Umbenennen','Rename'],['Szene','Scene'],['Wörter','words'],['Aragorn, Streicher, Elessar','Aragorn, Strider, Elessar'],['Bruchtal','Rivendell'],['Imladris, Bruchtal','Imladris, Rivendell'],['Im aktuellen Text suchen','Find in current text'],['Treffer','Match'],['Keine Treffer','No matches'],['Vorheriger Treffer','Previous match'],['Nächster Treffer','Next match'],['Suche schließen','Close search'],['Draftbound-Handbuch','Draftbound Guide']])registerTranslation(...pair);
for (const pair of [
  ['Mit Buchroman setzt du kompakte Absätze und 5 mm Erstzeileneinzug. Enter beginnt einen neuen Absatz. Umschalt+Enter bricht die Zeile im selben Absatz um.',
    'The Novel preset uses compact paragraphs and a 5 mm first-line indent. Enter starts a new paragraph. Shift+Enter adds a line break in the same paragraph.'],
  ['Absätze im Export', 'Export paragraphs'],
  ['Projektabsätze verwenden', 'Use project paragraphs'],
  ['Buchabsätze · 5 mm Einzug', 'Book paragraphs · 5 mm indent'],
  ['Normseite (DOCX)', 'Standard manuscript page (DOCX)'],
  ['Zeilen pro Seite', 'Lines per page'],
  ['Zeichen pro Zeile', 'Characters per line'],
  ['Ausrichtung', 'Alignment'],
  ['Standardwerte', 'Reset to defaults'],
  [`Bearbeitbare A4-Datei mit ${MANUSCRIPT_FONT}, ${MANUSCRIPT_FONT_SIZE} pt. Eine Ersatzschrift kann den Umbruch verändern.`,
    `Editable A4 file in ${MANUSCRIPT_FONT}, ${MANUSCRIPT_FONT_SIZE} pt. A substitute font can change line breaks.`],
  ['Der Export konnte nicht erstellt werden.', 'The export could not be created.'],
]) registerTranslation(...pair);
registerTranslation('Standard-Schriftgröße (pt)','Default font size (pt)');
registerTranslation('Schriftgröße der Auswahl oder nächsten Eingabe (6–72 pt)','Font size of selection or next input (6–72 pt)');
registerTranslation('Die Sprachprüfung prüft dein Manuskript lokal mit dem gewählten Wörterbuch. Figuren- und Ortsnamen werden automatisch akzeptiert. Das Dokumentlayout gilt für den Editor und als Vorgabe beim DOCX-/PDF-Export.','The language service checks your manuscript locally with the chosen dictionary. Character and place names are accepted automatically. The document layout controls the editor and defaults for DOCX/PDF exports.');
registerTranslation('Die Sprachprüfung und die Wörterbücher sind lokal installiert. Deine Manuskriptprüfung benötigt keine Internetverbindung. Figuren, Ortsnamen und ihre Aliasnamen aus dem Weltbau gelten automatisch als bekannte Wörter.','The language service and dictionaries are installed locally. Manuscript checking needs no internet connection. Character names, place names and their aliases from worldbuilding are automatically accepted.');
for(const[de,en]of [['Gültigkeit','Scope'],['Nur dieses Buch','This book only'],['Gemeinsame Serienbibel','Shared Series Bible'],['Änderungen nur für dieses Buch','Changes for this book only'],['Gemeinsame Daten bearbeiten','Edit shared data'],['Buchspezifische Abweichung','Book-specific override']])registerTranslation(de,en);
registerTranslation("Verknüpfe Welteinträge oder verwende ihre Namen und Spitznamen im Text. Rechtsklick auf einen markierten Namen bietet Infokarte und Verwendungen; Strg+Klick öffnet die Infokarte direkt.",'Link world entries or use their names and aliases in the text. Right-click a highlighted name for its card and usages; Ctrl+click opens its card directly.');
const statuses = { idea: 'Idee', draft: 'Entwurf', revision: 'Überarbeitung', done: 'Fertig' };
const categories = { character: 'Figur', place: 'Ort', group: 'Gruppe', lore: 'Wissen & Regeln', event: 'Ereignis' };
const fmt = n => new Intl.NumberFormat(uiLanguage()==='en'?'en-GB':'de-AT').format(n);
const words = text => countWords(text);
const editorMemory = createEditorMemory(window.writingDesktop, (sample, pressure) => {
  const status = document.getElementById('save-status');
  if (!status) return;
  if (!sample?.budgetBytes || !sample.usedBytes) {
    status.removeAttribute('title');
    return;
  }
  const mib = value => Math.round(value / 1024 ** 2);
  const reading = 'Draftbound · ' + mib(sample.usedBytes) + ' MiB / ' + mib(sample.budgetBytes) + ' MiB';
  const en = uiLanguage() === 'en';
  const label = en ? 'RAM budget (25% of system RAM)' : 'RAM-Budget (25 % des Arbeitsspeichers)';
  const pause = en ? 'Low memory. Automatic calculations are limited.' : 'Wenig freier RAM. Automatische Berechnungen sind eingeschränkt.';
  status.title = reading + ' · ' + label + (pressure === 'normal' ? '' : '\n' + pause);
});
// block-word-count:start
// The word pattern never matches a line break, so the count for blocks joined by '\n\n' is the sum of the per-block
// counts. Counts are memoized by block text, so a keystroke recounts only the paragraphs whose text changed.
// Memory bound (an ESTIMATE of the retained key size, not a heap measurement): every entry is charged
// text.length*2 bytes (UTF-16 code units) plus an assumed 96 bytes for the Map slot, string header and entry record.
// Limits: 50,000 entries and 16 MiB estimated in total (the largest test scene, 4,000 paragraphs / 1.6M chars, is
// about 3.5 MiB). A paragraph longer than 32,768 code units is counted in full but never cached. Eviction removes
// the oldest entries one at a time through a persistent insertion-order cursor (no sorting); an entry hit while it is
// in the older half is moved to the end, so live paragraphs outlast their stale versions. reset() runs only when a
// project is loaded, replaced or unloaded; stats() returns primitive numbers only (no text).
function createBlockWordCounter(countWords,{maxEntries=50000,maxEstimatedBytes=16*1024*1024,maxEntryChars=32768,entryOverheadBytes=96}={}){if(!(maxEntries>=1&&maxEntryChars>=0&&maxEntryChars*2+entryOverheadBytes<=maxEstimatedBytes))throw new RangeError('word-count cache limits');
  const cost=text=>text.length*2+entryOverheadBytes;let cache=new Map(),cursor=cache.keys(),bytes=0,stamp=0,evictions=0,oversize=0,resets=0;
  const evictOldest=()=>{let next=cursor.next();if(next.done){cursor=cache.keys();next=cursor.next();}if(next.done)return false;cache.delete(next.value);bytes-=cost(next.value);evictions++;return true;};
  const count=texts=>{let total=0;for(const text of texts){const entry=cache.get(text);if(entry){if(stamp-entry.stamp>(cache.size>>1)){cache.delete(text);entry.stamp=stamp++;cache.set(text,entry);}total+=entry.words;continue;}const value=countWords(text);total+=value;if(text.length>maxEntryChars){oversize++;continue;}const size=cost(text);if(size>maxEstimatedBytes){oversize++;continue;}while(cache.size&&(cache.size>=maxEntries||bytes+size>maxEstimatedBytes)&&evictOldest());cache.set(text,{words:value,stamp:stamp++});bytes+=size;}return total;};
  count.setLimit=bytesAllowed=>{maxEstimatedBytes=bytesAllowed;while(bytes>maxEstimatedBytes&&evictOldest());};
  count.reset=()=>{cache.clear();cursor=cache.keys();bytes=0;stamp=0;resets++;};
  count.stats=()=>({entries:cache.size,estimatedBytes:bytes,evictions,oversizeBypasses:oversize,resets,maxEntries,maxEstimatedBytes,maxEntryChars,entryOverheadBytes});
  return count;}
// block-word-count:end
const countBlockWords=createBlockWordCounter(words);
const {metrics, textForBlocks, joined: joinedTexts, seed: seedSceneMetrics} = createSceneMetrics(countBlockWords);
const writingViews = createWritingViews();
const textOf = part => textForBlocks(part?.blocks) ?? '';
let bindAmbiguousAnalysisHints=null,validateAnalysisField=null;
function hasLegacyAnalysisHints(owner){
  const field=owner?.authorAnalysis,decisions=field?.decisions;
  return Array.isArray(decisions)&&decisions.some(decision=>decision?.action==='allowHere'&&decision.scope?.kind==='occurrence'
    &&!Object.hasOwn(decision.scope,'contentHash')&&typeof decision.targetKey==='string'&&decision.targetKey.startsWith('hint:'));
}
function bindAmbiguousAnalysisHintsInProject(owner,sceneIds){
  if(!bindAmbiguousAnalysisHints||!validateAnalysisField||!hasLegacyAnalysisHints(owner))return false;
  try{
    const field=owner.authorAnalysis;
    const result=bindAmbiguousAnalysisHints(field,owner,sceneIds);
    if(!result.changed)return false;
    validateAnalysisField({...field,decisions:result.decisions});
    owner.authorAnalysis={...field,decisions:result.decisions};
    return true;
  }catch(error){
    console.error('Could not bind ambiguous author-analysis decisions before editing:',error);
    return false;
  }
}
async function bindLegacyAnalysisDecisions(owner){
  if(!hasLegacyAnalysisHints(owner))return false;
  try{
    const [{validateAuthorAnalysis},{bindAmbiguousHintDecisionsInProject}]=await Promise.all([
      import('../language-engine/analysis/persist-schema.mjs'),
      import('./analysis/review-decisions.mjs'),
    ]);
    validateAnalysisField=validateAuthorAnalysis;
    bindAmbiguousAnalysisHints=bindAmbiguousHintDecisionsInProject;
    validateAnalysisField(owner.authorAnalysis);
    return bindAmbiguousAnalysisHintsInProject(owner);
  }catch(error){
    console.error('Could not bind legacy author-analysis decisions before editing:',error);
    return false;
  }
}
const chapterWords=c=>c.scenes.reduce((n,s)=>n+metrics(s).words,0);
const totalWords=()=>project.chapters.reduce((n,c)=>n+chapterWords(c),0);
const uid = () => crypto.randomUUID();
let snapshotStoreId = null, recoveryAvailable = false; // W7-BackupRecovery (M2 P-9): store identity and journal availability from GET /api/project
let project, sessionId, version = 0, activeScene, activeChapter, currentView = 'manuscript', category = 'all';
let generation = 0, savedGeneration = 0, saving = false, saveTimer, conflict = false, saveError = '', toastTimer;
let projectStorage = { mode: 'single', requested: false, required: false };
let storedProjectBytes, diskConflict = false, reopenRequest, reopening = false, saveDelayed = false;
const manuscriptHistory = createManuscriptHistory();
const bookTitleHistory = createBookTitleHistory();
const observedManuscriptBlocks = new Map();
// Previous immutable arrays are also the source of truth for comment and grammar rebases.
const sceneTextCache = { get: id => textForBlocks(observedManuscriptBlocks.get(id)) };
let manuscriptInput, manuscriptCommand, manuscriptComposition, manuscriptHistoryPublishing = false;
let manuscriptFormatFrame, foreignHistoryFallback, openingBlankUndo, openingBlankKey;
const manuscriptUiText = (de, en) => { registerTranslation(de, en); return t(de); };
const memoryMessage = () => manuscriptUiText('Zu wenig freier Arbeitsspeicher. Versuche die Aktion später erneut.',
  'Not enough free memory. Try this action again later.');
const projectWork = (owner, allowance = editorMemory.current().operationBytes) =>
  projectCopyCost(owner, storedProjectBytes, allowance);
// PG-5 (CONTEXT-DATENVERTRAG §1.2): Jede vollständige Ersetzung des Rendererprojekts beginnt eine neue Projektinkarnation mit eigenem Quelltracker.
let projectIncarnation, sourceTracker, analysis, workspacePaneControls;
let editorFormatClipboard = {};
function beginProjectIncarnation(){
  clearGrammarCorrectionHistory();
  editorFormatClipboard = {};
  outlineHistoryTargets.clear();
  outlineHistoryKeys = new WeakMap();
  currentOutlineLocation = undefined;
  sourceTracker?.dispose('project-replaced');
  projectIncarnation=crypto.randomUUID();
  analysis?.projectReplaced();
  sourceTracker=createSourceTracker({getSessionEpoch:()=>sessionId,getProjectGeneration:()=>generation,getSavedRevision:()=>version,getProjectIncarnation:()=>projectIncarnation});
}
let findRevealGeneration = 0;
let editorNavigationIntent = 0;
const outlineHistoryTargets = new Map();
let outlineHistoryKeys = new WeakMap(), currentOutlineLocation;
function beginEditorNavigation() {
  currentOutlineLocation = undefined;
  const intent = ++editorNavigationIntent;
  return () => intent === editorNavigationIntent;
}
let modalDirty = false, modalCancel;
let pro, seriesUI, visualPlanning, seriesBible, editorToolbar, editorViewport, editorGuides, currentWorldId, pendingEditSource;
const localDay=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const effectiveWorld=()=>[...(project?.world||[]),...(seriesBible?.world||[]).map(w=>({...w,...project?.series?.overrides?.[w.id],scope:'series'}))];
const effectiveProject=()=>project&&({...project,world:effectiveWorld(),relationships:[...project.relationships,...(seriesBible?.relationships||[])]});
let printPageRule;
const workspaceHistory=new WorkspaceHistory();let restoringNavigation=false,navigationQueued=false,savedSelection,savedSelectionBackwards=false;
let draftKey = 'draftbound-recovery', browserDraftSlot, restoredBrowserDraft;
let recoveryTimer,recoveryEpoch=0;
let pendingComments=Promise.resolve(),commentEpoch=0,pendingGrammarCorrection,editorInputSequence=0,grammarHistoryQueue=Promise.resolve();
const grammarCorrectionHistory=createGrammarCorrectionHistory();
let grammarJournalEpoch=0;
function clearGrammarCorrectionHistory(){grammarJournalEpoch++;grammarCorrectionHistory.clear();features.clearHistory();pendingGrammarCorrection=undefined;}
function clearPendingGrammarCorrection(){pendingGrammarCorrection=undefined;}
async function settleComments(){for(;;){const current=pendingComments;await current;if(current===pendingComments)return;}}
function queueGrammarHistory(work){const result=grammarHistoryQueue.then(work);grammarHistoryQueue=result.catch(()=>undefined);return result;}
function copyAnchor(anchor){return typeof structuredClone==='function'?structuredClone(anchor):JSON.parse(JSON.stringify(anchor));}
async function applyCommentRebase(owner,epoch,sceneId,before,after,edit,commentRefs=new Map(owner.comments.filter(c=>c.sceneId===sceneId).map(c=>[c.id,c])),reviewHistory){
  if(epoch!==commentEpoch||project!==owner)return {applied:false,changes:[]};
  const restored = [];
  const restoredIds = new Set();
  if (reviewHistory?.inverse) {
    const prior = await reviewHistory.inverse;
    if (epoch !== commentEpoch || project !== owner) return {applied:false,changes:[]};
    const liveComments = new Set(owner.comments);
    for (const item of prior?.changes || []) {
      const comment = commentRefs.get(item.id);
      if (!item.beforeAnchor || comment !== item.commentRef || !liveComments.has(comment) ||
          comment.modifiedAt !== item.modifiedAt || JSON.stringify(comment.anchor) !== JSON.stringify(item.anchor)) continue;
      const beforeAnchor = copyAnchor(comment.anchor);
      comment.anchor = copyAnchor(item.beforeAnchor);
      comment.modifiedAt = new Date().toISOString();
      restoredIds.add(item.id);
      restored.push({id:item.id, commentRef:comment, beforeAnchor, anchor:copyAnchor(comment.anchor), modifiedAt:comment.modifiedAt});
    }
  }
  const eligible=owner.comments.filter(comment=>!restoredIds.has(comment.id)&&commentRefs.get(comment.id)===comment&&comment.sceneId===sceneId&&comment.anchor?.state==='attached');
  if(!eligible.length){if(restored.length)pro?.tools();return {applied:true,changes:restored};}
  const reviewStates = reviewHistory && new Map(eligible.map(comment => [comment, {
    anchor:copyAnchor(comment.anchor), modifiedAt:comment.modifiedAt,
  }]));
  try{
    const result=await background.run('rebase-comments',{sceneId,before,after,comments:eligible,...(edit?{edit}:{}),
      ...(reviewHistory?.imageParagraphs ? {imageParagraphs:reviewHistory.imageParagraphs} : {})});
    if(epoch!==commentEpoch||project!==owner)return {applied:false,changes:[]};
    const changes=new Map(result.map(c=>[c.id,c])),applied=restored;
    const currentComments = reviewStates && new Set(owner.comments);
    for(const comment of eligible){
      const value=changes.get(comment.id);if(!value||commentRefs.get(comment.id)!==comment)continue;
      const prior = reviewStates?.get(comment);
      if (prior && (!currentComments.has(comment) || comment.modifiedAt !== prior.modifiedAt || JSON.stringify(comment.anchor) !== JSON.stringify(prior.anchor))) continue;
      const beforeAnchor = prior?.anchor;
      if (reviewHistory?.imageParagraphs && value.modifiedAt === prior.modifiedAt &&
          JSON.stringify(value.anchor) === JSON.stringify(beforeAnchor)) continue;
      comment.anchor=value.anchor;comment.modifiedAt=value.modifiedAt;
      // Disjoint structural edits can be replayed exactly from UTF-16 offsets.
      // Keep inverse snapshots only where a boundary or deletion can lose identity.
      if (!reviewHistory?.headingEdit || beforeAnchor.start <= edit.end && edit.start <= beforeAnchor.end)
        applied.push({id:comment.id,commentRef:comment,anchor:copyAnchor(value.anchor),modifiedAt:value.modifiedAt,...(beforeAnchor?{beforeAnchor}:{})});
    }
    pro?.tools();return {applied:true,changes:applied};
  }catch(error){
    if(epoch===commentEpoch&&project===owner){A.orphanSceneComments(owner,sceneId,'background-rebase-failed');toast(error.message);}
    return {applied:false,changes:[]};
  }
}
function rebaseComments(sceneId,before,after,edit,reviewHistory){
  const owner=project;if(!owner)return Promise.resolve({applied:false,changes:[]});
  const epoch=commentEpoch,commentRefs=new Map(owner.comments.filter(c=>c.sceneId===sceneId).map(c=>[c.id,c]));
  const task=pendingComments.then(()=>applyCommentRebase(owner,epoch,sceneId,before,after,edit,commentRefs,reviewHistory));
  pendingComments=task.catch(()=>({applied:false,changes:[]}));return task;
}
const activeJobs=new Map();
document.querySelector('#background-status')?.remove();
function backgroundStatus(status){const key=status.id||status.jobId;if(!key)return;if(['working','queued','running'].includes(status.state))activeJobs.set(key,status);else activeJobs.delete(key);}
const background=createAuthorJobs({onStatus:backgroundStatus});
background.observeMemory(editorMemory,memoryMessage);
const nativeFetch=window.fetch.bind(window);
window.fetch=async(input,options={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.origin!==location.origin||!/^\/api\/(import|export\/|archive|print|review|project$)/.test(url.pathname)||((options.method||'GET')==='GET'&&!url.pathname.startsWith('/api/export/')))return nativeFetch(input,options);const id=crypto.randomUUID(),headers=new Headers(options.headers);headers.set('X-Draftbound-Job-Id',id);let stopped=false,timer;const poll=async()=>{if(stopped)return;try{const r=await nativeFetch('/api/jobs/'+id);if(r.ok){const status=await r.json();if(!stopped)backgroundStatus(status);}}catch{}if(!stopped)timer=setTimeout(poll,250);};backgroundStatus({id,state:'working'});timer=setTimeout(poll,100);try{return await nativeFetch(input,{...options,headers});}finally{stopped=true;clearTimeout(timer);backgroundStatus({id,state:'done'});}};
window.writingDesktop?.onJobProgress?.(backgroundStatus);
const chapter = () => project?.chapters.find(c => c.id === activeChapter);
const target = () => project?.writingMode!=='scenes'?chapter():scene();
const scene = () => chapter()?.scenes?.find(s => s.id === activeScene) || chapter()?.scenes?.[0];
const languageClient=createLanguageClient({background,getProject:()=>project,getGeneration:()=>generation,getScene:scene,getSceneText:textOf,getWorld:effectiveWorld,getSession:()=>sessionId,getVersion:()=>version,getSourceTracker:()=>sourceTracker,getProjectIncarnation:()=>projectIncarnation,editor:$('#editor'),isInlineTargetVisible:(sceneId,root,owner)=>{const editor=$('#editor'),view=$('#manuscript-view');return owner===project&&sceneId===activeScene&&currentView==='manuscript'&&!!view&&!view.hidden&&!document.body.classList.contains('library-open')&&!!editor?.isConnected&&(root===editor||editor.contains(root));},onInvalidate:clearPendingGrammarCorrection,onNameHintsChanged:sceneId=>annotations.refreshNameHints(sceneId),onStatus:value=>{let status=$('#language-status');if(!status){status=el('span','helper');status.id='language-status';status.setAttribute('role','status');$('.editor-footer-statuses').append(status);}const unavailable=value?.unavailable||value?.grammar==='unavailable',diagnostics=value?.diagnostics||languageClient.diagnosticsFor?.(value)||{},messages=[];if(unavailable)messages.push(uiLanguage()==='en'?'Grammar unavailable':'Grammatik nicht verfügbar');if(value?.partial)messages.push(uiLanguage()==='en'?'Partial check only':'Teilprüfung im sichtbaren Bereich');if(diagnostics.warning)messages.push(diagnostics.warning);status.textContent=messages.join(' · ');status.hidden=messages.length===0;status.title=inlineStatusTitle({unavailable,partial:value?.partial,warning:diagnostics.warning},uiLanguage());}});
const activeSceneRecheck=createActiveSceneRecheckQueue({readState:({ownerOnly=false}={})=>{
  const owner=project;if(ownerOnly)return{owner,projectId:owner?.id};
  const sceneId=activeScene,editor=$('#editor'),view=$('#manuscript-view');let current;
  if(owner&&sceneId)for(const item of owner.chapters||[]){current=item.scenes?.find(candidate=>candidate.id===sceneId);if(current)break;}
  const root=owner?.writingMode==='scenes'?editor:current&&editor?[...editor.querySelectorAll('section[data-scene-id]')].find(node=>node.dataset.sceneId===sceneId):undefined;
  return{owner,projectId:owner?.id,scene:current,sceneId,activeSceneId:activeScene,generation,writingMode:owner?.writingMode,visible:currentView==='manuscript'&&!!view&&!view.hidden&&!document.body.classList.contains('library-open')&&!!editor?.isConnected,inlineChecks:owner?.languageSettings?.inlineChecks!==false,editor,root};
},schedule:(owner,target)=>languageClient.schedule(owner,target)});
function scheduleLanguageRecheck(owner=project){return owner&&owner===project?activeSceneRecheck.request(owner):false;}
installCaretRecheck($('#editor'), {
 read() {
  const editor = $('#editor'), selection = getSelection();
  if (!project || currentView !== 'manuscript' || project.languageSettings?.inlineChecks === false ||
      !selection?.isCollapsed || !editor.contains(selection.anchorNode) || !editor.contains(document.activeElement)) return;
  const block = selection.anchorNode.nodeType === 1 ? selection.anchorNode : selection.anchorNode.parentElement;
  const id = project.writingMode === 'scenes' ? activeScene : block.closest('section[data-scene-id]')?.dataset.sceneId;
  if (!id) return;
  // The initial forward window already covers a short scene. Avoid interrupting its pending result.
  return { owner: project, generation, sceneId: id, get ready() {
    return activeScene === id && !editorComposing && textOf(scene()).length > 800;
  } };
 },
 request: scheduleLanguageRecheck,
});
// PG-5: Ein live Treffer ist nur anwendbar, wenn verifyBeforeApply (Identität, Konfigurationseigentümer, Befundstatus,
// Ersetzung, Text) ihn bestätigt. Bei veraltetem Befund wird neu geprüft statt zu ersetzen.
function isLiveGrammarHit(owner,hit,replacement){
  const found=owner&&P.findScene(owner,hit?.sceneId),record=found?.scene;
  if(!(project===owner&&!!record&&hit.projectIdentity===owner&&hit.projectId===owner.id&&hit.language===owner.language&&record===hit.scene&&record.blocks===hit.blocks&&
    languageClient.isCurrentConfiguration(hit)&&languageClient.isCurrentHit(hit)))return false;
  const verdict=languageClient.verifyFinding(hit,{replacement});
  if(!verdict.ok){if(verdict.reason!=='not-applicable')scheduleLanguageRecheck(owner);return false;}
  return true;
}
async function applyInlineCorrection({hit,replacement}={}){
  if(!hit||typeof replacement!=='string'||!replacement||replacement===hit.expected||!hit.canApply||replacement.length>2000||!Array.isArray(hit.replacements)||!hit.replacements.includes(replacement))return false;
  const owner=project;if(!owner||!isLiveGrammarHit(owner,hit,replacement))return false;
  await settleComments();
  if(!isLiveGrammarHit(owner,hit,replacement))return false;
  const sceneRecord=P.findScene(owner,hit.sceneId)?.scene;
  if(!sceneRecord||!Number.isSafeInteger(hit.start)||!Number.isSafeInteger(hit.end)||hit.start<0||hit.end<=hit.start||!hit.expected||hit.expected.includes('\n\n'))return false;
  const editor=$('#editor'),section=[...editor.querySelectorAll('section[data-scene-id]')].find(node=>node.dataset.sceneId===hit.sceneId);
  const root=section||(owner.writingMode==='scenes'&&scene()?.id===hit.sceneId?editor:undefined);
  if(!root?.isConnected)return false;
  const mapping=editorMapping(root),beforeText=sceneTextCache.get(hit.sceneId);
  if(typeof beforeText!=='string'||mapping.text.slice(hit.start,hit.end)!==hit.expected||beforeText.slice(hit.start,hit.end)!==hit.expected)return false;
  const range=mapping.range(hit.start,hit.end);if(!range||range.toString()!==hit.expected)return false;
  // Narrow the DOM command to the changed middle ("haben" -> "haben," inserts only ","), so formatting runs inside the
  // anchor survive. The full span above stays the validated stale-hit boundary; `pending` below keeps the full
  // start/end/expected/replacement contract for the input handler, comment journal and undo history.
  const edit=minimalReplacement(hit.expected,replacement);
  if(edit.start===edit.end&&!edit.text)return false;
  let commandRange=range,commandText=replacement;
  if(edit.text){
    commandText=edit.text;
    if(edit.start===edit.end&&edit.start>0){
      // Pure insertion: place the caret at the END of the preceding character, so the text joins the preceding run
      // (mapping.range(x,x) would land at the start of the following run). Never split a surrogate pair.
      const back=edit.start>1&&/[\uDC00-\uDFFF]/u.test(hit.expected[edit.start-1])?2:1;
      commandRange=mapping.range(hit.start+edit.start-back,hit.start+edit.start);
      if(!commandRange||commandRange.toString()!==hit.expected.slice(edit.start-back,edit.start))return false;
      commandRange.collapse(false);
    }else{
      commandRange=mapping.range(hit.start+edit.start,hit.start+edit.end);
      if(!commandRange||commandRange.toString()!==hit.expected.slice(edit.start,edit.end))return false;
    }
  }
  // A pure deletion (edit.text==='') keeps the full-span insertText so the browser input stays 'insertText' – the
  // comment-journal path in the input handler only records insertText corrections.
  const selection=window.getSelection();if(!selection)return false;
  const anchors=snapshotCorrectionAnchors(owner.comments,{sceneId:hit.sceneId,start:hit.start,end:hit.end});
  const pending={owner,projectId:owner.id,scene:sceneRecord,sceneId:hit.sceneId,blocks:hit.blocks,configurationId:hit.configurationId,configurationVersion:hit.configurationVersion,
    start:hit.start,end:hit.end,expected:hit.expected,replacement,anchors:anchors||[],hit,journalEpoch:grammarJournalEpoch,token:Symbol('grammar-correction')};
  const before=generation;editor.focus({preventScroll:true});selection.removeAllRanges();selection.addRange(commandRange);pendingGrammarCorrection=pending;
  // The editor input listener commits Rich Text runs, rebases comment anchors, and uses the normal undo/autosave route.
  try{document.execCommand('insertText',false,commandText);}finally{if(pendingGrammarCorrection===pending)pendingGrammarCorrection=undefined;}
  return generation!==before;
}
// W8 M2-A: the hook of the analysis panel for alternatives. The panel asks prepareAnalysisEdit for a ticket for ONE span and hands one chosen
// replacement to applyAnalysisReplacement. It has its own path and touches neither isLiveGrammarHit nor applyInlineCorrection: the same checks
// (project, scene, blocks, configuration, then verifyFinding for identity, owner and text) and the same edit as a correction of the language
// core (minimal change that keeps the runs, comment journal, native insertText for undo). The ticket is no inline finding; without a configured
// language client there is none, and nothing can be taken over.
function prepareAnalysisEdit({sceneId,start,end,expected,replacements}={}){
  const owner=project,scene=owner&&P.findScene(owner,sceneId)?.scene,config=languageClient.configurationSnapshot();
  if(!scene||!sourceTracker||!config.configured||typeof expected!=='string'||!Array.isArray(replacements)||!replacements.length)return undefined;
  let sourceIdentity;try{sourceIdentity=sourceTracker.identityFor(owner,scene);}catch{return undefined;}
  return {analysisEdit:true,sceneId,start,end,startOffset:start,endOffset:end,expected,canApply:true,replacements:[...replacements],sourceIdentity,...config.languageOwner,
    projectIdentity:owner,projectId:owner.id,language:owner.language,scene,blocks:scene.blocks,configurationId:config.configurationId,configurationVersion:config.configurationVersion};
}
async function applyAnalysisReplacement(hit,replacement,signal){
  const no=reason=>({ok:false,reason});
  const cancelled=()=>signal?.aborted===true;
  if(cancelled())return no('superseded');
  if(hit?.analysisEdit!==true||typeof replacement!=='string'||!replacement||replacement===hit.expected||replacement.length>2000||!hit.replacements?.includes?.(replacement))return no('not-applicable');
  const owner=project,check=()=>{const record=owner&&P.findScene(owner,hit.sceneId)?.scene;
    return project===owner&&!!record&&hit.projectIdentity===owner&&hit.projectId===owner.id&&hit.language===owner.language&&record===hit.scene&&record.blocks===hit.blocks&&languageClient.isCurrentConfiguration(hit)?languageClient.verifyFinding(hit,{replacement}):{ok:false,reason:'stale-identity'};};
  let verdict=check();if(!verdict.ok)return no(verdict.reason);
  if(signal){
    let stopWaiting;
    const aborted=new Promise(resolve=>{stopWaiting=()=>resolve(false);if(signal.aborted)resolve(false);else signal.addEventListener('abort',stopWaiting,{once:true});});
    try{await Promise.race([settleComments().then(()=>true),aborted]);}
    finally{signal.removeEventListener('abort',stopWaiting);}
  }else await settleComments();
  if(cancelled())return no('superseded');
  verdict=check();if(!verdict.ok)return no(verdict.reason);
  if(!Number.isSafeInteger(hit.start)||hit.start<0||hit.end<=hit.start||!hit.expected||hit.expected.includes('\n\n'))return no('not-applicable');
  const editor=$('#editor'),section=[...editor.querySelectorAll('section[data-scene-id]')].find(node=>node.dataset.sceneId===hit.sceneId);
  const root=section||(owner.writingMode==='scenes'&&scene()?.id===hit.sceneId?editor:undefined);
  if(!root?.isConnected)return no('not-applicable');
  const mapping=editorMapping(root),beforeText=sceneTextCache.get(hit.sceneId),range=mapping.range(hit.start,hit.end);
  if(typeof beforeText!=='string'||mapping.text.slice(hit.start,hit.end)!==hit.expected||beforeText.slice(hit.start,hit.end)!==hit.expected||!range||range.toString()!==hit.expected)return no('span-text-changed');
  const expectedAfterText=mapping.text.slice(0,hit.start)+replacement+mapping.text.slice(hit.end);
  const edit=minimalReplacement(hit.expected,replacement);if(edit.start===edit.end&&!edit.text)return no('not-applicable');
  let commandRange=range,commandText=replacement;
  if(edit.text){
    commandText=edit.text;
    if(edit.start===edit.end&&edit.start>0){
      const back=edit.start>1&&/[\uDC00-\uDFFF]/u.test(hit.expected[edit.start-1])?2:1;
      commandRange=mapping.range(hit.start+edit.start-back,hit.start+edit.start);
      if(!commandRange||commandRange.toString()!==hit.expected.slice(edit.start-back,edit.start))return no('not-applicable');
      commandRange.collapse(false);
    }else{
      commandRange=mapping.range(hit.start+edit.start,hit.start+edit.end);
      if(!commandRange||commandRange.toString()!==hit.expected.slice(edit.start,edit.end))return no('not-applicable');
    }
  }
  const selection=window.getSelection();if(!selection)return no('not-applicable');
  const anchors=snapshotCorrectionAnchors(owner.comments,{sceneId:hit.sceneId,start:hit.start,end:hit.end,includeShifted:true});
  const pending={owner,projectId:owner.id,scene:hit.scene,sceneId:hit.sceneId,blocks:hit.blocks,configurationId:hit.configurationId,configurationVersion:hit.configurationVersion,
    start:hit.start,end:hit.end,expected:hit.expected,replacement,anchors:anchors||[],hit,journalEpoch:grammarJournalEpoch,token:Symbol('grammar-correction')};
  editor.focus({preventScroll:true});if(cancelled())return no('superseded');
  selection.removeAllRanges();if(cancelled())return no('superseded');
  selection.addRange(commandRange);if(cancelled())return no('superseded');
  pendingGrammarCorrection=pending;
  try{document.execCommand('insertText',false,commandText);}finally{if(pendingGrammarCorrection===pending)pendingGrammarCorrection=undefined;}
  let afterText;try{afterText=editorMapping(root).text;}catch{}
  return afterText===expectedAfterText?{ok:true}:no('not-applicable');
}
function languageSettingsModal(){return showLanguageSettings({getProject:()=>project,client:languageClient,openModal,field,formActions,changed,toast,close:({refreshAnnotations=true}={})=>{modalDirty=false;$('#modal').close();if(project&&refreshAnnotations)annotations.refresh(true);}});}
const annotations = createAnnotations({ background, editor: $('#editor'), popover: $('#reference-popover'), getOwner:()=>project,onCopyIdea:copySelectionAsIdea,onScrap:snapshot=>moveToScrapped(snapshot).catch(err=>toast(err.message)),onComment:anchor=>pro?.commentAt(anchor),onUsages:id=>{const c=project?.chapters.find(c=>c.id===id);if(c)pro?.backlinks(id,openModal(t('Verwendungen')+': '+c.title));else editWorld(id);}, getProject: () => project && ({...project,personalWords:[...project.personalWords,...languageClient.getPersonalWords(),...fantasyWords(project.language,project.language==='en'?project.languageSettings?.fantasyLexicon!==false:true)], world:[...effectiveWorld(),...project.chapters.map(c=>({id:c.id,title:c.title,aliases:'',category:'lore',showUsages:false,summary:c.synopsis,details:c.notes,appearance:'',tags:c.tags,links:[]}))]}), getChapter: target,
  getGeneration:()=>generation,languageClient,onApplyCorrection:applyInlineCorrection,
  onWordReplacement(anchor, expected, replacement, insert) {
    const owner = project, record = owner && P.findScene(owner, anchor.sceneId)?.scene;
    const config = languageClient.configurationSnapshot();
    if (!record || !config.configured) return runManuscriptCommand('spelling-correction',insert);
    const hit = {projectIdentity:owner, projectId:owner.id, language:owner.language,
      configurationId:config.configurationId, configurationVersion:config.configurationVersion};
    const anchors = snapshotCorrectionAnchors(owner.comments, {...anchor, includeShifted:true});
    const pending = {...hit, owner, scene:record, sceneId:anchor.sceneId, blocks:record.blocks,
      start:anchor.start, end:anchor.end, expected, replacement, hit, anchors:anchors || [], journalEpoch:grammarJournalEpoch};
    pendingGrammarCorrection = pending;
    try { return runManuscriptCommand('spelling-correction',insert); } finally { if (pendingGrammarCorrection === pending) pendingGrammarCorrection = undefined; }
  },
  isEnabled: () => isProjectSpellingEnabled(project), onAddWord: word => { const owner=project;if(owner&&!owner.personalWords.includes(word)) { owner.personalWords.push(word); changed(); scheduleLanguageRecheck(owner);toast(`„${word}“ ins Projektwörterbuch aufgenommen.`); } },onAddPersonalWord:window.writingDesktop?async word=>{const owner=project;try{await languageClient.addPersonalWord(word);if(owner!==project)return;annotations.refresh(true);scheduleLanguageRecheck(owner);toast(uiLanguage()==='en'?'Added to personal dictionary.':'Zum persönlichen Wörterbuch hinzugefügt.');}catch(error){toast(error.message);throw error;}}:undefined,
  onLanguageExceptionChange:()=>{const owner=project;if(!owner)return;changed();annotations.refresh(true);scheduleLanguageRecheck(owner);},
  onCreateName:word=>editWorld(undefined,{suggestedName:word}),
  onEdit: id => { if(project.chapters.some(c=>c.id===id)){loadChapter(id);showView('manuscript');} else editWorld(id); } });
// Own manuscript history before Chromium can traverse its independent DOM stack.
document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  const target = event.target;
  const direction = key === 'y' || event.shiftKey ? 'redo' : 'undo';
  const title = currentBookTitleForHistory(target);
  const owned = !title && ownsManuscriptHistory(target);
  const review = !target.closest?.('input,textarea,select') && target.closest?.('.review-toolbar,.review-results');
  if (!title && !owned && (!review || !features.changeHistory(direction, true))) {
    if (isForeignHistoryField(target)) armForeignHistory(target);
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (title) navigateBookTitleHistory(title,direction);
  else if (owned) navigateManuscriptHistory(direction);
}, true);
function applyFont() {
  const font = project.font || 'Georgia';
  document.documentElement.style.setProperty('--prose-font', `"${font}", ${['Arial', 'Calibri', 'Verdana', 'Trebuchet MS', 'Noto Sans'].includes(font) ? 'sans-serif' : 'serif'}`);largeProse.refreshEstimates();
}
let themeChange = 0;
function applyTheme(value, { preview = false, saveToDesktop = false } = {}) {
  const theme = value === 'light' ? 'light' : 'dark';
  const change = ++themeChange;
  const previous=document.documentElement.dataset.theme||'dark';
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark', label = dark ? 'Hellen Modus aktivieren' : 'Dunklen Modus aktivieren';
  $('#theme-toggle').textContent = dark ? '☀' : '☾'; $('#theme-toggle').title = label; $('#theme-toggle').setAttribute('aria-label', label);
  if (!preview) {
    try { localStorage.setItem('writing-theme', theme); } catch { }
  }
  if (saveToDesktop) window.writingDesktop?.setTheme(theme).catch(error => {
    if (change === themeChange) applyTheme(previous);
    toast(error.message);
  });
}
let initialTheme = document.documentElement.dataset.theme;
if (!initialTheme) try { initialTheme = localStorage.getItem('writing-theme'); } catch { }
initialTheme ||= 'dark';
applyTheme(initialTheme);

function mountDesktopTitleBar() {
  const desktop = window.writingDesktop;
  const overlay = navigator.windowControlsOverlay;
  if (!overlay || !desktop?.activateWindowChrome) return;
  const titleBar = el('header', 'desktop-titlebar');
  titleBar.hidden = true;
  const menus = [
    ['file', 'Datei', 'File', 'd', 'f'],
    ['edit', 'Bearbeiten', 'Edit', 'b', 'e'],
    ['view', 'Ansicht', 'View', 'a', 'v'],
    ['help', 'Hilfe', 'Help', 'h', 'h'],
  ];
  const buttons = menus.map(([id]) => {
    const control = el('button', 'desktop-menu-button');
    control.type = 'button';
    control.dataset.nativeMenu = id;
    control.setAttribute('aria-haspopup', 'menu');
    control.setAttribute('aria-expanded', 'false');
    control.addEventListener('pointerdown', (event) => event.preventDefault());
    control.addEventListener('click', async () => {
      if (control.getAttribute('aria-expanded') === 'true') return;
      const bounds = control.getBoundingClientRect();
      control.setAttribute('aria-expanded', 'true');
      try { await desktop.openWindowMenu(id, bounds.left, bounds.bottom); }
      catch { toast(t('Das Fenstermenü konnte nicht geöffnet werden.', 'Could not open the window menu.')); }
      finally { control.setAttribute('aria-expanded', 'false'); }
    });
    titleBar.append(control);
    return control;
  });
  const translate = () => menus.forEach(([, de, en], index) => {
    buttons[index].textContent = uiLanguage() === 'en' ? en : de;
  });
  translate();
  window.addEventListener('draftbound-language', translate);
  titleBar.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); event.target.click(); }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus();
  });
  document.addEventListener('keydown', (event) => {
    if (titleBar.hidden || event.defaultPrevented || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const languageIndex = uiLanguage() === 'en' ? 4 : 3;
    const index = menus.findIndex((entry) => entry[languageIndex] === event.key.toLowerCase());
    if (index < 0) return;
    event.preventDefault();
    buttons[index].click();
  });
  document.body.prepend(titleBar);
  const updateVisibility = () => {
    titleBar.hidden = !overlay.visible;
    document.body.classList.toggle('desktop-window-chrome', overlay.visible);
  };
  desktop.activateWindowChrome().then((active) => {
    if (!active) return titleBar.remove();
    overlay.addEventListener('geometrychange', updateVisibility);
    updateVisibility();
  }).catch(() => titleBar.remove());
}
mountDesktopTitleBar();

function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').hidden = false; toastTimer = setTimeout(() => $('#toast').hidden = true, 4000); }
function navigationState(){return{projectId:project?.id,library:document.body.classList.contains('library-open'),view:currentView,chapterId:activeChapter,sceneId:activeScene,writingMode:project?.writingMode,worldId:currentWorldId,outlineLocation:currentOutlineLocation};}
function updateNavigationButtons(){for(const [selector,enabled]of[['#nav-back',workspaceHistory.canBack],['#nav-forward',workspaceHistory.canForward],['[data-history-direction="back"]',workspaceHistory.canBack&&!!project],['[data-history-direction="forward"]',workspaceHistory.canForward&&!!project]])document.querySelectorAll(selector).forEach(button=>button.disabled=!enabled);}
function scheduleNavigation(){if(restoringNavigation||navigationQueued)return;navigationQueued=true;queueMicrotask(()=>{navigationQueued=false;if(!restoringNavigation)workspaceHistory.record(navigationState());updateNavigationButtons();});}
async function navigateWorkspace(direction){
 if(studio.isOpening())return;
 if($('#modal').open){if(!currentWorldId){closeModal();return;}closeModal();if($('#modal').open)return;}if(restoringNavigation)return;
 const previous=workspaceHistory.index,state=direction<0?workspaceHistory.back():workspaceHistory.forward();if(!state)return;
 restoringNavigation=true;
 try{
  if(state.projectId&&state.projectId!==project?.id)throw Error(t('Dieses Projekt ist nicht mehr geöffnet.'));
  if(state.library)await studio.libraryScreen(true);
  else if(project){
   document.body.classList.remove('library-open');
   const outlineTarget=outlineHistoryTargets.get(state.outlineLocation);
   const element=outlineTarget?.element.deref();
   if(state.writingMode==='book'&&state.view==='manuscript'&&(element||continuousBook&&outlineTarget)&&
       jumpToOutlineHeading({...outlineTarget,element}))return;
   project.writingMode=state.writingMode||project.writingMode;
   loadChapter(state.chapterId,state.sceneId);
   showView(state.view||'manuscript');
   if(state.worldId)editWorld(state.worldId);
   applyEditorSettings();changed();
  }
 }
 catch(e){workspaceHistory.index=previous;toast(e.message);}finally{restoringNavigation=false;updateNavigationButtons();}
}
function applyEditorSettings(settings=project?.editorSettings){if(!project)return;project.editorSettings||={...DEFAULT_EDITOR_SETTINGS};const source=settings||project.editorSettings,value={...DEFAULT_EDITOR_SETTINGS,...source};const style=document.documentElement.style;style.setProperty('--prose-size',`${value.fontSize}pt`);style.setProperty('--prose-line-height',String(value.lineHeight));style.setProperty('--paragraph-space',`${value.paragraphSpacing}pt`);style.setProperty('--paragraph-indent',value.paragraphMode==='book'?`${value.firstLineIndent}mm`:'0mm');style.setProperty('--prose-width',textWidthMode(source)==='auto'?'240mm':`${value.textWidth}mm`);$('#editor').dataset.paragraphMode=value.paragraphMode;$('#font-size').value=value.fontSize;annotations.invalidateGeometry();editorToolbar?.schedule();editorViewport?.projectChanged();editorGuides?.projectChanged();refreshBookChapterEstimates();largeProse.refreshEstimates();}
function layoutModal(focusField){
 if(!project)return;const body=openModal(t('Satz & Abstände')),form=el('form','modal-form');body.append(form);const source={...DEFAULT_EDITOR_SETTINGS,...project.editorSettings},controls={};
 const mode=field(form,t('Absatzmodus'),'select',source.paragraphMode,{book:t('Buch: Einzug und kompakte Absätze'),normal:t('Dokument: Absätze ohne Einzug')});controls.paragraphMode=mode;
 const widthMode=field(form,t('Textbreitenmodus'),'select',textWidthMode(project.editorSettings),{auto:t('Automatisch – innerhalb der Seitenränder'),manual:t('Manuell – eigene Textbreite')});controls.textWidthMode=widthMode;
 for(const[key,label,min,max,step]of[['fontSize','Standard-Schriftgröße (pt)',6,72,.5],['textWidth','Textbreite (mm)',60,240,1],['lineHeight','Zeilenhöhe (Faktor)',1,3,.05],['paragraphSpacing','Abstand nach Absätzen (pt)',0,36,.5],['firstLineIndent','Erstzeileneinzug (mm)',0,15,.5]]){const input=field(form,t(label),'input',source[key]);input.type='number';input.min=min;input.max=max;input.step=step;controls[key]=input;}
 const syncWidthMode=()=>{controls.textWidth.disabled=widthMode.value==='auto';if(controls.textWidth.disabled){const layout=documentLayout(project.trim);controls.textWidth.value=layout.widthMm-layout.margins.left-layout.margins.right;}};syncWidthMode();
 const values=()=>Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,key==='paragraphMode'||key==='textWidthMode'?control.value:Number(control.value)]));const valid=()=>Object.values(controls).every(control=>control.checkValidity()&&control.value!=='');
 const preview=()=>{if(valid())applyEditorSettings(values());};for(const control of Object.values(controls))control.addEventListener('input',preview);
 widthMode.addEventListener('change',()=>{syncWidthMode();preview();});
 mode.addEventListener('change',()=>{controls.paragraphSpacing.value=mode.value==='book'?0:6;controls.firstLineIndent.value=mode.value==='book'?5:0;preview();});
 const presets=el('div','layout-presets');for(const[label,settings]of[['Buchroman',{...DEFAULT_EDITOR_SETTINGS}],['Standarddokument',{...DEFAULT_EDITOR_SETTINGS,fontSize:12,lineHeight:1.5,paragraphMode:'normal',paragraphSpacing:6,firstLineIndent:0,textWidth:160}],['Lektoratsmanuskript',{...DEFAULT_EDITOR_SETTINGS,fontSize:12,lineHeight:2,textWidth:150,textWidthMode:'manual'}]]){const button=el('button','quiet-button',t(label));button.type='button';button.addEventListener('click',()=>{for(const[key,value]of Object.entries(settings))controls[key].value=value;syncWidthMode();modalDirty=true;preview();});presets.append(button);}form.prepend(presets);form.append(el('p','helper',t('Mit Buchroman setzt du kompakte Absätze und 5 mm Erstzeileneinzug. Enter beginnt einen neuen Absatz. Umschalt+Enter bricht die Zeile im selben Absatz um.')));
 modalCancel=()=>applyEditorSettings();formActions(form,()=>{if(!valid())return;project.editorSettings=values();modalCancel=undefined;modalDirty=false;applyEditorSettings();changed();annotations.refresh(true);$('#modal').close();});
 if (typeof focusField === 'string' && Object.hasOwn(controls, focusField)) {
   const target = controls[focusField];
   (target.disabled ? controls.textWidthMode : target).focus();
 }
}
const features = createFeatures({ background, languageClient,getGeneration:()=>generation, getProject: () => project, getChapter: chapter, openModal, changed, toast,
  onGoToFinding: goToFinding,
  onVerifyManualReviewEdit: (finding, { replacement, intent, configuration } = {}) => {
    const owner = project;
    if (intent !== MANUAL_REVIEW_EDIT_INTENT || !owner)
      return { ok: false, reason: 'manual-intent-required' };
    const structural = validateManualReviewEdit(finding, { replacement, intent, project: owner });
    if (!structural.ok) return structural;
    if (
      owner !== project ||
      (finding.projectIdentity !== undefined && finding.projectIdentity !== owner) ||
      (finding.projectId !== undefined && finding.projectId !== owner.id) ||
      !owner.chapters.includes(structural.chapter) ||
      !structural.chapter.scenes.includes(structural.scene)
    )
      return { ok: false, reason: 'project-changed' };
    const source = finding.sourceIdentity;
    if (
      !source ||
      source.projectId !== owner.id ||
      source.projectIncarnation !== projectIncarnation ||
      source.documentId !== `scene:${finding.sceneId}` ||
      source.spanSystem !== 'scene-utf16'
    )
      return { ok: false, reason: 'stale-identity' };
    try {
      if (!sourceTracker?.isCurrent(source, owner, structural.scene))
        return { ok: false, reason: 'stale-identity' };
    } catch {
      return { ok: false, reason: 'stale-identity' };
    }
    const currentConfiguration = languageClient.configurationSnapshot(),
      reviewedOwner = configuration?.languageOwner,
      activeOwner = currentConfiguration.languageOwner;
    if (
      !configuration?.configured ||
      configuration.owner !== owner ||
      !currentConfiguration.configured ||
      currentConfiguration.owner !== owner ||
      currentConfiguration.configurationId !== configuration.configurationId ||
      currentConfiguration.configurationVersion !== configuration.configurationVersion ||
      finding.configurationId !== configuration.configurationId ||
      !reviewedOwner ||
      !activeOwner ||
      typeof finding.configurationRevision !== 'string' ||
      !finding.configurationRevision ||
      typeof finding.utilityIncarnation !== 'string' ||
      !finding.utilityIncarnation ||
      finding.configurationId !== reviewedOwner.configurationId ||
      finding.configurationRevision !== reviewedOwner.configurationRevision ||
      finding.utilityIncarnation !== reviewedOwner.utilityIncarnation ||
      activeOwner.configurationId !== reviewedOwner.configurationId ||
      activeOwner.configurationRevision !== reviewedOwner.configurationRevision ||
      activeOwner.utilityIncarnation !== reviewedOwner.utilityIncarnation ||
      (finding.configurationVersion !== undefined && finding.configurationVersion !== configuration.configurationVersion) ||
      !languageClient.isCurrentConfiguration({
        projectIdentity: owner,
        projectId: owner.id,
        language: owner.language,
        configurationId: configuration.configurationId,
        configurationVersion: configuration.configurationVersion,
      })
    )
      return { ok: false, reason: 'configuration-changed' };
    return { ok: true };
  },
  refresh: id => { refreshProject(); loadChapter(id || activeChapter); if (id) showView('manuscript'); } });
function recoveryStartupMessage() {
  const message = (de, en) => manuscriptUiText(
    'Absturzsicherung nicht verfügbar. ' + de + ' Sichere eine Kopie.',
    'Crash recovery unavailable. ' + en + ' Save a copy.');
  switch (recoveryStartupReason) {
    case 'E_STORAGE_NO_SPACE': return message('Zu wenig Speicherplatz.', 'Not enough disk space.');
    case 'E_STORAGE_PERMISSION': return message('Zugriff verweigert.', 'Access denied.');
    case 'E_STORAGE_CONFLICT': return message('Die Sicherung passt nicht zum aktuellen Stand.', 'Recovery does not match the current state.');
    case 'E_STORAGE_CORRUPT': return message('Die Datenprüfung ist fehlgeschlagen.', 'Data verification failed.');
    case 'memory-pressure': return message('Zu wenig Arbeitsspeicher.', 'Not enough free memory.');
    case 'E_STORAGE_BUSY': return message('Der Speicher ist gerade belegt.', 'Storage is busy.');
    case 'E_STORAGE_TIMEOUT': return message('Die Zeit für die Sicherung ist abgelaufen.', 'The request timed out.');
    case 'connection': return message('Die lokale Verbindung wurde unterbrochen.', 'Local connection interrupted.');
    default: return manuscriptUiText('Absturzsicherung nicht verfügbar. Sichere eine Kopie.',
      'Crash recovery unavailable. Save a copy.');
  }
}
function setSaveStatus() {
  const baseText = conflict ? 'Speicherkonflikt' : saveError ? 'Nicht gespeichert' : saving ? 'Wird gespeichert …' : generation !== savedGeneration ? 'Änderungen …' : 'Auf deinem Computer gespeichert';
  const progressText=bookCalibrationProgressText(),prefix=baseText==='Auf deinem Computer gespeichert'?'':`${baseText} · `,text=progressText?`${prefix}${progressText}`:baseText;
  $('#save-status').textContent = text;
  const english = uiLanguage() === 'en';
  const warning = project && projectCapacityWarning(storedProjectBytes, english, projectStorage.mode);
  const banner = $('#save-banner');
  banner.hidden = !saveError && !conflict && !warning && !saveDelayed && !recoveryStartupFailed;
  if (banner.hidden) return;
  $('#save-banner span').textContent = saveError || (saveDelayed
    ? manuscriptUiText('Speichern dauert länger. Du kannst eine Kopie sichern.', 'Saving is taking longer. You can save a copy.')
    : [recoveryStartupFailed && recoveryStartupMessage(), warning].filter(Boolean).join(' '));
  const retry = $('#retry-save');
  retry.hidden = !saveError && !conflict;
  retry.disabled = reopening;
  retry.textContent = conflict ? manuscriptUiText('Aktuellen Stand laden', 'Reload saved version') : projectStorage.required
    ? manuscriptUiText('Modular speichern …', 'Save as modular …') : manuscriptUiText('Erneut speichern', 'Retry save');
  const restart = $('#restart-recovery');
  restart.hidden = !project || !recoveryStartupFailed || !recoveryAvailable || Boolean(saveError || conflict || saveDelayed);
  const retrying = recoveryRetryEpoch === recoveryStartEpoch;
  restart.disabled = retrying || saving || reopening;
  restart.textContent = retrying ? manuscriptUiText('Sicherung startet …', 'Starting recovery …')
    : manuscriptUiText('Sicherung neu starten', 'Restart recovery');
  restart.title = manuscriptUiText('Startet nur die Absturzsicherung neu. Dein Projekt bleibt geöffnet.',
    'Restart crash recovery while keeping this project open.');
  const json = $('#rescue-backup'), textButton = $('#rescue-text');
  json.hidden = textButton.hidden = !project;
  json.textContent = manuscriptUiText('Kopie als JSON', 'Save JSON copy');
  json.title = manuscriptUiText('Offenes Projekt mit ungespeicherten Änderungen. Ohne Anhänge, Serienwelt und externe Schnappschüsse. Ein Import benötigt ausreichend freien Arbeitsspeicher.',
    'Open project with unsaved edits. Excludes attachments, shared series data and external snapshots. Import requires enough free memory.');
  textButton.textContent = manuscriptUiText('Text retten', 'Rescue text');
  textButton.title = manuscriptUiText('Alle offenen Kapitel und Szenen als TXT sichern, ohne Bilder und Formatierung.',
    'Save every chapter and scene as plain text without images or formatting.');
}
// W7-BackupRecovery (M2 P-9): crash-recovery journal (DATENVERTRAG §6). The browser draft (storeRecovery) stays active in M2 as the
// visible restore path until the startup recovery dialog is wired (M3/M4); the journal runs beside it.
let recoveryJournal=null,recoverySessionKey=null,recoveryJournalOwner=null,recoveryJournalSessionId=null,recoveryStartEpoch=0,recoveryFormRegistration=null,recoveryFormTimer=0,recoveryFormWarningAt=0,recoveryFormSubmission=null;
let recoveryStartupFailed = false;
let recoveryStartupReason, recoveryRetryEpoch;
let recoverySwitchPrepared=null;
const recoverySeriesDrafts=new Map(),recoverySeriesGenerations=new Map();
async function recoveryRequest(endpoint,fields,bytes,sessionKey,identity={sessionId,projectId:project?.id}){
  const header=new TextEncoder().encode(JSON.stringify({sessionId:identity.sessionId,projectId:identity.projectId,sessionKey,...fields})+'\n');
  const body=new Uint8Array(header.length+bytes.length);body.set(header,0);body.set(bytes,header.length);
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(data.error||'Wiederherstellung fehlgeschlagen.'),{code:data.code});
  return data;
}
function allRecoveryKeys(){if(!project)return [];const keys=['structure'];for(const field of Object.keys(project))if(!SKIPPED_PROJECT_FIELDS.includes(field))keys.push('core:'+field);for(const c of project.chapters)for(const s of c.scenes)keys.push('scene:'+s.id);return keys;}
function recoveryKeysForChange(sceneTransitions,source,inputEvidence,editEvidence,mutationHint,allKeys,currentProject){
  const valid=key=>key==='structure'||(typeof key==='string'&&((key.startsWith('core:')&&/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key.slice(5))&&!SKIPPED_PROJECT_FIELDS.includes(key.slice(5)))||(key.startsWith('scene:')&&/^[\w.-]{1,200}$/.test(key.slice(6)))));
  if(Array.isArray(mutationHint?.keys)&&mutationHint.keys.length){const keys=[...new Set(mutationHint.keys.filter(valid))];if(keys.length)return keys;}
  const sceneId=editEvidence?.sceneId||inputEvidence?.sceneId;
  const sceneIsCurrent=source==='editor'&&typeof sceneId==='string'&&valid('scene:'+sceneId)
    &&Array.isArray(currentProject?.chapters)&&currentProject.chapters.some(chapter=>chapter?.scenes?.some(scene=>scene?.id===sceneId&&(!inputEvidence?.scene||scene===inputEvidence.scene)));
  if(sceneIsCurrent&&Array.isArray(inputEvidence?.beforeBlocks)&&typeof inputEvidence.beforeText==='string'){
    const sceneKeys=new Set([sceneId,...(sceneTransitions?.keys?.()||[])]);
    return ['structure',...[...sceneKeys].filter(id=>valid('scene:'+id)).map(id=>'scene:'+id),
      ...(Object.hasOwn(currentProject||{},'writingProgress')?['core:writingProgress']:[]),
      ...(Object.hasOwn(currentProject||{},'statistics')?['core:statistics']:[]),
      ...(sceneTransitions?.size&&Object.hasOwn(currentProject||{},'comments')?['core:comments']:[])];
  }
  return [...allKeys];
}
async function startRecoveryJournal(lostJournal=null){
  const startEpoch=++recoveryStartEpoch,ownerProject=project,ownerSessionId=sessionId;
  let ownerVersion=version;
  // Keep the lost session visible to switch and close guards until its successor owns the pending work.
  if(!lostJournal){recoveryJournal?.dispose();recoveryJournal=null;recoverySessionKey=null;recoveryJournalOwner=null;recoveryJournalSessionId=null;}
  if(!recoveryAvailable||!project)return;
  const sessionKey=crypto.randomUUID();
  const identity={sessionId:ownerSessionId,projectId:ownerProject.id};
  const isCurrent = () => startEpoch === recoveryStartEpoch && project === ownerProject && sessionId === ownerSessionId;
  const reconnect = recoveryStartupFailed;
  if (reconnect) {
    recoveryRetryEpoch = startEpoch;
    setSaveStatus();
  }
  try {
    ownerVersion = await requestRecoveryBase({
      ...identity, sessionKey, ...(lostJournal ? {} : { expectedVersion: ownerVersion }),
    }, { isCurrent: () => isCurrent() && (lostJournal || version === ownerVersion) });
    if (!lostJournal && version !== ownerVersion)
      throw Object.assign(new Error('Project revision changed.'), { code: 'E_STORAGE_CONFLICT' });
  } catch (error) {
    if (isCurrent()) {
      recoveryRetryEpoch = undefined;
      recoveryStartupReason = error.code;
      recoveryStartupFailed = true;
      setSaveStatus();
      if (generation !== savedGeneration) storeRecovery();
    }
    return;
  }
  if (!isCurrent()) return;
  recoveryRetryEpoch = undefined;
  recoveryStartupFailed = false;
  recoverySessionKey=sessionKey;
  let journal;
  journal=createRecoveryJournal({
    post:(bytes,{clientSeq})=>recoveryRequest('/api/recovery/journal',{clientSeq},bytes,sessionKey,identity),
    postBlob:(bytes,{kind,size,sha256})=>recoveryRequest('/api/recovery/blob',{kind,size,sha256},bytes,sessionKey,identity),
    collect:async request=>{
      if((project!==ownerProject||sessionId!==ownerSessionId)&&request?.kind!=='form')throw Error('Recovery project changed during collection.');
      if(request?.kind==='units'){
        // A broad delta may become a full checkpoint in the worker.
        await settleComments();
        if(journal!==recoveryJournal||project!==ownerProject||sessionId!==ownerSessionId)throw Error('Recovery project changed during collection.');
      }
      const seriesDraft=request?.kind==='series'?recoverySeriesDrafts.get(request.seriesId)?.get(request.seriesGeneration):undefined;
      if(request?.kind==='series'&&seriesDraft?.projectId!==ownerProject.id)throw Error('Recovery series draft belongs to another project.');
      return background.run('recovery-units',{request,...recoveryJobSource(writingViews.durable(ownerProject),request),baseVersion:ownerVersion,...(request?.kind==='series'?{series:seriesDraft?.value}:{})});
    },
    onEvent:event=>{
      if(recoveryJournal!==journal)return;
      if(event.type==='recovery-unavailable')toast(uiLanguage()==='en'?'Recovery data cannot be saved right now.':'Wiederherstellungsdaten können gerade nicht gesichert werden.');
      // The session was discarded (E_STORAGE_NOT_FOUND): a new session takes the complete state.
      if(event.type==='recovery-session-lost'&&project===ownerProject&&sessionId===ownerSessionId)restartLostRecoveryJournal(journal);
    },
  });
  if(startEpoch!==recoveryStartEpoch||project!==ownerProject||sessionId!==ownerSessionId){journal.dispose();return;}
  recoveryJournal=journal;recoveryJournalOwner=ownerProject;recoveryJournalSessionId=ownerSessionId;
  if (lostJournal || reconnect) {
    lostJournal?.dispose();
    // Edits made while startup was unavailable were never enqueued as deltas.
    if (lostJournal || generation !== savedGeneration) queueRecoveryChange(allRecoveryKeys(), true);
    for(const[seriesId,generations]of recoverySeriesDrafts){
      const latest=[...generations.keys()].sort((a,b)=>b-a)[0];
      const value=generations.get(latest);
      if(value?.projectId===ownerProject.id)recoveryJournal.noteSeries({seriesId,seriesGeneration:latest,baseSeriesVersion:value.baseSeriesVersion});
    }
    if(recoveryFormRegistration?.ownerProject===ownerProject&&recoveryFormRegistration.ownerSessionId===ownerSessionId)persistRecoveryForm(recoveryFormRegistration);
  }
  if (reconnect) setSaveStatus();
}
const recoveryRestarts = new WeakSet();
function restartLostRecoveryJournal(journal){
  if(recoveryRestarts.has(journal))return;
  recoveryRestarts.add(journal);
  startRecoveryJournal(journal).finally(()=>recoveryRestarts.delete(journal));
}
async function flushRecoveryJournalForSwitch(){
  const journal=recoveryJournal,ownerProject=project,ownerSessionId=sessionId;
  if(!journal){recoverySwitchPrepared=null;return true;}
  if(recoveryJournalOwner!==ownerProject||recoveryJournalSessionId!==ownerSessionId)return false;
  if(journal.stats().sessionLost){
    restartLostRecoveryJournal(journal);
    toast(t('Die Absturzsicherung wird neu verbunden. Bitte versuche es erneut.','Crash recovery is reconnecting. Please try again.'));
    return false;
  }
  const prepared=recoverySwitchPrepared;
  if(!recoveryNeedsFullState.has(journal)&&prepared?.journal===journal&&prepared.ownerProject===ownerProject&&prepared.ownerSessionId===ownerSessionId&&prepared.commits===journal.stats().commits
    &&!recoveryFormTimer&&journal.stats().pendingKeys===0&&journal.stats().pendingSeries===0&&!journal.stats().pendingForm&&!journal.stats().sessionLost)return true;
  const registration=recoveryFormRegistration;
  if(registration?.ownerProject===ownerProject&&registration.ownerSessionId===ownerSessionId){const persisted=await persistRecoveryForm(registration,{flush:true});if(!persisted){recoverySwitchPrepared=null;return false;}}
  await settleComments();
  if(journal!==recoveryJournal||project!==ownerProject||sessionId!==ownerSessionId||recoveryJournalOwner!==ownerProject||recoveryJournalSessionId!==ownerSessionId)return false;
  if(recoveryNeedsFullState.has(journal))queueRecoveryChange([]);
  await journal.flush();
  const stats=journal.stats();
  const clean=journal===recoveryJournal&&project===ownerProject&&sessionId===ownerSessionId&&!recoveryNeedsFullState.has(journal)
    &&stats.pendingKeys===0&&stats.pendingSeries===0&&!stats.pendingForm&&!stats.sessionLost&&!recoveryFormTimer;
  if(!clean){toast(t('Wiederherstellungsdaten konnten nicht vollständig gesichert werden. Bitte warte auf die Verbindung und versuche es erneut.','Recovery data could not be fully saved. Wait for the connection and try again.'));recoverySwitchPrepared=null;return false;}
  recoverySwitchPrepared={journal,ownerProject,ownerSessionId,commits:stats.commits};
  return true;
}
function resetRecoveryProjectContext(){
  clearTimeout(recoveryFormTimer);recoveryFormTimer=0;recoverySwitchPrepared=null;
  if(recoveryFormSubmission?.journal!==recoveryJournal)recoveryJournal?.dispose();recoveryJournal=null;recoverySessionKey=null;recoveryJournalOwner=null;recoveryJournalSessionId=null;recoveryStartEpoch++;
  recoveryFormRegistration=null;recoverySeriesDrafts.clear();recoverySeriesGenerations.clear();
}
async function retireRecoveryProjectContext(){
  const prepared=recoverySwitchPrepared,journal=recoveryJournal;
  const isPrepared=prepared&&!recoveryNeedsFullState.has(journal)&&prepared.journal===journal&&prepared.ownerProject===project&&prepared.ownerSessionId===sessionId
    &&prepared.commits===journal?.stats().commits&&!recoveryFormTimer&&journal.stats().pendingKeys===0&&journal.stats().pendingSeries===0&&!journal.stats().pendingForm&&!journal.stats().sessionLost;
  if(!isPrepared&&!(await flushRecoveryJournalForSwitch()))return false;
  resetRecoveryProjectContext();
  return true;
}
// A rejected journal record must never stop the editor's normal save timer.
// Retry a complete generation before accepting any more partial edits.
const recoveryNeedsFullState = new WeakSet();
function queueRecoveryChange(keys, full = false) {
  const journal = recoveryJournal;
  const retry = recoveryNeedsFullState.has(journal);
  try {
    journal.noteChange({ keys: retry ? allRecoveryKeys() : keys, generation, full: retry || full });
    recoveryNeedsFullState.delete(journal);
  } catch {
    recoveryNeedsFullState.add(journal);
    if (!retry) toast(uiLanguage() === 'en'
      ? 'Crash recovery could not record this change. Check the save status before closing.'
      : 'Die Absturzsicherung konnte diese Änderung nicht erfassen. Prüfe vor dem Schließen den Speicherstatus.');
  }
}
function noteRecoveryChange(sceneTransitions,source,inputEvidence,editEvidence,mutationHint){
  if(!recoveryJournal||!project||recoveryJournalOwner!==project||recoveryJournalSessionId!==sessionId)return;
  // Local editor evidence and explicit mutation hints keep ordinary edits scoped; unknown operations conservatively collect every unit in the worker.
  const keys=recoveryKeysForChange(sceneTransitions,source,inputEvidence,editEvidence,mutationHint,allRecoveryKeys(),project);
  queueRecoveryChange(keys);
}
function noteSeriesDraft(bible,world,relationships,ownerProject=project){
  if(!recoveryJournal||!ownerProject||ownerProject!==project||recoveryJournalOwner!==ownerProject||recoveryJournalSessionId!==sessionId||!bible||typeof bible.id!=='string')return 0;
  const value={title:bible.title,world:structuredClone(world),relationships:structuredClone(relationships)},canonical=JSON.stringify(value);
  let generations=recoverySeriesDrafts.get(bible.id);if(!generations){generations=new Map();recoverySeriesDrafts.set(bible.id,generations);}
  const previousGeneration=recoverySeriesGenerations.get(bible.id)||0,previous=generations.get(previousGeneration);
  const seriesGeneration=previous?.canonical===canonical?previousGeneration:previousGeneration+1;
  recoverySeriesGenerations.set(bible.id,seriesGeneration);
  generations.set(seriesGeneration,{projectId:ownerProject.id,value,canonical,baseSeriesVersion:bible.version});
  recoveryJournal.noteSeries({seriesId:bible.id,seriesGeneration,baseSeriesVersion:bible.version});
  return seriesGeneration;
}
function pruneSeriesRecoveryDrafts(seriesId,throughGeneration){
  const generations=recoverySeriesDrafts.get(seriesId);if(!generations)return;
  for(const generation of generations.keys())if(generation<=throughGeneration)generations.delete(generation);
  if(!generations.size)recoverySeriesDrafts.delete(seriesId);
}
const MAX_RECOVERY_FORM_BYTES=900_000;
function makeRecoveryFormDraft(registration){
  if(!registration||typeof registration.fields!=='function')return null;
  const source=registration.fields();if(!source||typeof source!=='object'||Array.isArray(source))return null;
  const fields={};const entries=Object.entries(source);if(entries.length>200)return null;
  for(const[key,value]of entries){
    if(!/^[A-Za-z0-9_.-]{1,100}$/.test(key)||!(value===null||typeof value==='string'||typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'))return null;
    fields[key]=value;
  }
  const draft={kind:registration.kind,label:registration.label,targetId:registration.targetId??null,fields};
  if(typeof draft.kind!=='string'||draft.kind.length>100||typeof draft.label!=='string'||draft.label.length>500
    ||draft.targetId!==null&&(typeof draft.targetId!=='string'||draft.targetId.length>200))return null;
  if(new TextEncoder().encode(JSON.stringify(draft)).byteLength>MAX_RECOVERY_FORM_BYTES)return null;
  return draft;
}
// W7-BackupRecovery (N-R3): the field values of a form, taken when it is registered; null when they cannot be read.
function recoveryFormValues(fields){try{return fields();}catch{return null;}}
// W7-BackupRecovery (N-R3): true only when the field values equal the values taken at registration (nothing was edited).
function recoveryFormUnchanged(registration){
  const baseline=registration.baseline;if(!baseline)return false;
  try{
    const current=registration.fields(),keys=Object.keys(current).filter(key=>!/^label_\d+$/.test(key)),baselineKeys=Object.keys(baseline).filter(key=>!/^label_\d+$/.test(key));
    // Recovery labels are presentation metadata; only editable values determine whether the form changed.
    return keys.length===baselineKeys.length&&keys.every(key=>Object.hasOwn(baseline,key)&&baseline[key]===current[key]);
  }catch{return false;}
}
function persistRecoveryForm(registration,{flush=false}={}){
  if(!registration||registration!==recoveryFormRegistration||registration.ownerProject!==project||registration.ownerSessionId!==sessionId
    ||recoveryJournalOwner!==registration.ownerProject||recoveryJournalSessionId!==registration.ownerSessionId||!recoveryJournal)return Promise.resolve(false);
  clearTimeout(recoveryFormTimer);recoveryFormTimer=0;
  const journal=recoveryJournal;
  // W7-BackupRecovery (N-R3): a form that is unchanged since its registration and has recorded no draft writes nothing, so
  // opening, closing or saving it cannot create a draft or replace an older open one.
  if(registration.recordedGeneration===undefined&&recoveryFormUnchanged(registration))return flush?journal.flush().then(()=>true):Promise.resolve(true);
  let draft;try{draft=makeRecoveryFormDraft(registration);}catch(error){if(Date.now()-recoveryFormWarningAt>5000){recoveryFormWarningAt=Date.now();toast(error.message);}return Promise.resolve(false);}
  if(!draft){if(Date.now()-recoveryFormWarningAt>5000){recoveryFormWarningAt=Date.now();toast(t('Dieser Formularstand ist zu groß oder enthält zu viele Felder für die Wiederherstellung.','This form is too large or has too many fields to recover.'));}return Promise.resolve(false);}
  try{journal.noteForm(draft);registration.recordedGeneration=journal.stats().formGeneration;registration.onDraft?.(draft);}catch(error){toast(error.message);return Promise.resolve(false);}
  return flush?journal.flush().then(()=>true):Promise.resolve(true);
}
function registerRecoveryForm(form,{kind,label,targetId=null,fields,onDraft}={}){
  const registration={form,kind,label,targetId,fields,onDraft,ownerProject:project,ownerSessionId:sessionId,baseline:recoveryFormValues(fields)};recoveryFormRegistration=registration;recoverySwitchPrepared=null;
  const schedule=()=>{if(registration!==recoveryFormRegistration||registration.ownerProject!==project||registration.ownerSessionId!==sessionId)return;recoverySwitchPrepared=null;clearTimeout(recoveryFormTimer);recoveryFormTimer=setTimeout(()=>{persistRecoveryForm(registration);},250);};
  form.addEventListener('input',schedule);form.addEventListener('change',schedule);
  return registration;
}
async function clearRecoveryForm(registration,{keepRegistration=false}={}){
  if(!registration||registration!==recoveryFormRegistration||registration.ownerProject!==project||registration.ownerSessionId!==sessionId||!recoveryJournal)return;
  clearTimeout(recoveryFormTimer);recoveryFormTimer=0;const journal=recoveryJournal;
  try{journal.noteForm(null);await journal.flush();}catch(error){toast(error.message);}
  if(!keepRegistration&&recoveryFormRegistration===registration)recoveryFormRegistration=null;
}
function recoveryIdForForm(registration,journal){
  if(!registration||!journal||journal!==recoveryJournal||!recoverySessionKey||recoveryJournalOwner!==registration.ownerProject||recoveryJournalSessionId!==registration.ownerSessionId)return null;
  return `${registration.ownerProject.id}/${recoverySessionKey}`;
}
async function clearSubmittedRecoveryForm(submission){
  const registration=submission?.registration,journal=submission?.journal;if(!registration||!journal)return;
  // W7-BackupRecovery (N-R3): only the draft this registration recorded may be acknowledged. The journal holds one form slot, so a
  // registration that never recorded, or whose draft a later one replaced, clears nothing.
  const slot=journal.stats().formGeneration;if(typeof slot==='number'&&registration.recordedGeneration!==slot)return;
  if(journal===recoveryJournal&&registration.ownerProject===project&&registration.ownerSessionId===sessionId
    &&recoveryJournalOwner===registration.ownerProject&&recoveryJournalSessionId===registration.ownerSessionId){
    if(recoveryFormRegistration&&recoveryFormRegistration!==registration&&typeof slot!=='number')return;
    if(recoveryFormRegistration===registration){await clearRecoveryForm(registration,{keepRegistration:submission.form?.isConnected&&$('#modal').open});return;}
  }
  const recovery=globalThis.window?.writingDesktop?.recovery??(typeof window!=='undefined'?window.writingDesktop?.recovery:undefined);
  if(submission.recoveryId&&Number.isSafeInteger(registration.recordedGeneration)&&typeof recovery?.clearFormDraft==='function'){
    const result=await recovery.clearFormDraft({recoveryId:submission.recoveryId,formGeneration:registration.recordedGeneration});
    if(result?.cleared!==true)throw Error('Recovery form clear was not confirmed.');
    return;
  }
  journal.noteForm(null);await journal.flush();
  if(journal.stats().pendingForm)throw Error('Recovery form clear was not confirmed.');
}
function recoveryFormFields(form){
  const fields={},controls=[...form.querySelectorAll('input,textarea,select')].filter(control=>!['button','submit','reset','file','password','hidden'].includes((control.type||'').toLowerCase()));
  if(controls.length>100)throw Error(t('Dieses Formular hat zu viele Eingabefelder für die Wiederherstellung.','This form has too many controls to include in recovery.'));
  controls.forEach((control,index)=>{
    let value=control.type==='checkbox'?control.checked:control.type==='radio'?(control.checked?control.value:undefined):control.multiple?JSON.stringify([...control.selectedOptions].map(option=>option.value)):control.value;
    if(value===undefined)return;
    fields[`label_${index}`]=[...(control.labels||[])].map(label=>label.textContent).join(' ').trim().slice(0,200);
    fields[`value_${index}`]=value;
  });
  return fields;
}
// W7-BackupRecovery (M3 P-9/P-13): in the desktop app with a working journal, the start-up dialog is the only restore path; the
// browser draft of 0.3.2.4 is migrated into a journal session once and no longer written. Browser mode keeps the old path.
const desktopRecovery=window.writingDesktop?.recovery;let startupRecoveryShown=false;
const journalReplacesDraft=()=>Boolean(desktopRecovery&&recoveryAvailable);
async function migrateBrowserDraft(){
  const sessionKey=crypto.randomUUID(),identity={sessionId,projectId:project.id};
  try{
    await migrateLegacyDraft({key:draftKey,currentVersion:version,sessionKey,readRecovery,removeRecovery:removeRecoveryIfEqual,
      readLocal:key=>localStorage.getItem(key),removeLocal:(key,raw)=>{if(localStorage.getItem(key)===raw)localStorage.removeItem(key);},
      convertLegacy:stored=>background.run('recovery-legacy',{stored,projectId:identity.projectId}),
      openSession:async({notice})=>{const response=await fetch('/api/recovery/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...identity,sessionKey,notice})});if(!response.ok)throw new Error('Wiederherstellung nicht verfügbar.');},
      post:(bytes,{clientSeq})=>recoveryRequest('/api/recovery/journal',{clientSeq},bytes,sessionKey,identity),
      postBlob:(bytes,{kind,size,sha256})=>recoveryRequest('/api/recovery/blob',{kind,size,sha256},bytes,sessionKey,identity)});
  }catch{/* The browser draft stays in place and is migrated on the next start. */}
}
// W7-BackupRecovery (N-R2): a stable ID makes retries for the same recovered form generation idempotent.
async function recoveryFormNoteId(recoveryId,formGeneration){
  if(typeof recoveryId!=='string'||!recoveryId||!Number.isSafeInteger(formGeneration)||formGeneration<0)throw Object.assign(new Error('E_STORAGE_CORRUPT'),{code:'E_STORAGE_CORRUPT'});
  const bytes=new TextEncoder().encode(JSON.stringify(['draftbound-recovered-form-v1',recoveryId,formGeneration]));
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return `recovered-form-${[...digest].map(byte=>byte.toString(16).padStart(2,'0')).join('')}`;
}
function recoveryFormOwnerMatches(owner){return Boolean(owner&&project===owner.project&&project?.id===owner.projectId&&sessionId===owner.sessionId);}
async function saveRecoveredFormAsNote({recoveryId,projectId,formGeneration,title,text}={}){
  const owner={project,projectId:project?.id,sessionId};
  if(!owner.project||!Array.isArray(owner.project.notes))throw Object.assign(new Error('E_STORAGE_NOT_FOUND'),{code:'E_STORAGE_NOT_FOUND'});
  if(projectId!==owner.projectId||typeof recoveryId!=='string'||!recoveryId.startsWith(`${owner.projectId}/`))throw Object.assign(new Error('E_STORAGE_CONFLICT'),{code:'E_STORAGE_CONFLICT'});
  if(typeof title!=='string'||typeof text!=='string')throw Object.assign(new Error('E_STORAGE_CORRUPT'),{code:'E_STORAGE_CORRUPT'});
  const noteId=await recoveryFormNoteId(recoveryId,formGeneration);
  if(!recoveryFormOwnerMatches(owner))throw Object.assign(new Error('E_STORAGE_CONFLICT'),{code:'E_STORAGE_CONFLICT'});
  let noteTitle='';for(const point of title.trim()){if(noteTitle.length+point.length>500)break;noteTitle+=point;}
  if(text.length>1_000_000)throw Object.assign(new Error('E_STORAGE_LIMIT'),{code:'E_STORAGE_LIMIT'});
  let note=owner.project.notes.find(entry=>entry?.id===noteId);
  if(note&&note.content!==text)throw Object.assign(new Error('E_STORAGE_CONFLICT'),{code:'E_STORAGE_CONFLICT'});
  if(!note){note={id:noteId,title:noteTitle,content:text};owner.project.notes.push(note);changed('operation',undefined,{keys:['core:notes']});renderNotes();}
  const noteGeneration=generation;
  if(!(await flushSave(owner))||!recoveryFormOwnerMatches(owner)||savedGeneration<noteGeneration)throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'),{code:'E_STORAGE_UNAVAILABLE'});
  const durable=owner.project.notes.some(entry=>entry?.id===noteId&&entry.content===text);
  if(!durable)throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'),{code:'E_STORAGE_UNAVAILABLE'});
  return{confirmed:true,noteId,projectId:owner.projectId,formGeneration};
}
// W7-BackupRecovery (N-R2): a download has no confirmed write, so it keeps the track.
const recoveryFormActions={
  canSaveNote:item=>Boolean(project)&&item.projectId===project.id,
  saveNote:saveRecoveredFormAsNote,
  saveFile:async({suggestedName,text})=>{download(new Blob([text],{type:'text/plain;charset=utf-8'}),suggestedName);return{confirmed:false};},
};
async function showStartupRecovery(){
  let pending=[];try{pending=await desktopRecovery.listPending();}catch{return 'closed';}
  if(!pending.length)return 'closed';
  const dialog=createRecoveryDialog({api:desktopRecovery,confirm:options=>window.writingDesktop.confirm(options),events:listener=>window.writingDesktop.storage?.onProgress?.(listener)??(()=>{}),openModal,closeModal,toast,uiLanguage,formActions:recoveryFormActions,seriesActions:{linkSeries:linkRecoveredSeries}});
  return dialog.show(pending);
}
async function linkRecoveredSeries({bookProjectId,seriesId}={}){
  const link=window.writingDesktop?.linkSeries;
  if(typeof link!=='function')throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'),{code:'E_STORAGE_UNAVAILABLE'});
  await link({id:seriesId,expectedProjectId:bookProjectId});
  await initializeProject();
  if(project?.id!==bookProjectId||project?.series?.id!==seriesId||seriesBible?.id!==seriesId)throw Object.assign(new Error('E_STORAGE_UNAVAILABLE'),{code:'E_STORAGE_UNAVAILABLE'});
  return{linked:true,bookProjectId,seriesId};
}
// W7-BackupRecovery (M5, SCHNITTSTELLEN §13): "Speicher & Sicherungen" in the desktop app: measurement overview and storage locations
// (M4-B2 modules). The page instance lives until the page is opened again; its flows reopen the modal themselves.
let storagePage=null;
// W7-BackupRecovery (M5-B3): the desktop backup page; the instance lives until the app closes, its host moves into each opened modal.
let backupPanel=null,backupPanelHost=null;

function captureReplacementGuard(discardDiskConflict = false) {
  const owner = project, session = sessionId, revision = generation;
  const journal = recoveryJournal, prepared = recoverySwitchPrepared;
  return data => {
    const stats = journal?.stats();
    return project === owner && sessionId === session && generation === revision
      && (discardDiskConflict ? conflict && diskConflict : !conflict && savedGeneration === revision)
      && !saving && !modalDirty && !recoveryFormRegistration && !recoveryFormTimer
      && journal === recoveryJournal && prepared === recoverySwitchPrepared
      && (!journal || (!recoveryNeedsFullState.has(journal) && prepared?.journal === journal && prepared.commits === stats.commits
        && !stats.pendingKeys && !stats.pendingSeries && !stats.pendingForm && !stats.sessionLost))
      && (!data || (data.project?.id === owner?.id && data.sessionId !== session));
  };
}
function storageSettingsModal(){
  const desktopStorage=window.writingDesktop?.storage;if(typeof desktopStorage?.getSettings!=='function')return;
  storagePage?.overview.dispose();storagePage?.settings.dispose();storagePage=null;
  const host=el('div','storage-page'),body=openModal(uiLanguage()==='en'?'Storage & backups':'Speicher & Sicherungen');body.append(host);
  const overview=createStorageOverview({api:desktopStorage,host,uiLanguage});
  const settings=createStorageSettings({storage:desktopStorage,backup:window.writingDesktop.backup,conversion:window.writingDesktop.conversion,host,uiLanguage,openModal,closeModal,toast,confirm:options=>window.writingDesktop.confirm(options),flushProject:async()=>!project||(await save())===true});
  storagePage={overview,settings};settings.render();overview.refresh();
}
// W7-BackupRecovery (M7, B-M56-1): the storage overview in the browser through GET /api/storage/overview. The browser has no progress
// channel, so while the server reports a running measurement this adapter asks again every second and then sends the end event.
let browserOverview=null;
function browserStorageApi(){
  const listeners=new Set();let timer=null;
  const get=async()=>{const response=await fetch('/api/storage/overview',{cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(`${data.code||'E_STORAGE_UNAVAILABLE'}: ${data.error||''}`),{code:data.code||'E_STORAGE_UNAVAILABLE'});return data;};
  const watch=jobId=>{clearTimeout(timer);timer=setTimeout(async()=>{let state='completed';try{const data=await get();if(data.jobId===jobId){watch(jobId);return;}}catch{state='failed';}for(const callback of [...listeners])callback({jobId,kind:'measure',state,phase:state});},1000);};
  return{overview:async()=>{const data=await get();if(typeof data.jobId==='string'&&data.jobId)watch(data.jobId);return data;},cancelJob:async()=>false,onProgress:callback=>{listeners.add(callback);return()=>{listeners.delete(callback);if(!listeners.size)clearTimeout(timer);};}};
}
function storeRecovery() {
  if(journalReplacesDraft() && !recoveryStartupFailed)return;
  // The selected draft already durably holds this generation, including across failed PUTs.
  if (!browserDraftSlot || restoredBrowserDraft?.generation === generation) return;
  clearTimeout(recoveryTimer);
  const epoch = ++recoveryEpoch, slot = browserDraftSlot;
  recoveryTimer = setTimeout(async () => {
    try {
      await settleComments();
      if (epoch !== recoveryEpoch || slot !== browserDraftSlot) return;
      const snapshot = await background.run('serialize-project', {baseVersion:version, project:writingViews.durable(project), savedAt:Date.now()});
      if (epoch === recoveryEpoch && slot === browserDraftSlot) await slot.write(snapshot);
    } catch { /* Server autosave remains active if recovery storage is unavailable. */ }
  }, 120);
}
function corkboardChanged() {
  project.schemaVersion = Math.max(PROJECT_SCHEMA_WITH_CORKBOARD, project.schemaVersion);
  changed('corkboard', undefined, { keys: ['core:workspace'] });
}

let creativeActivationRunning = false;
function corkboardText(de, en) {
  registerTranslation(de, en);
  return t(de);
}
function confirmCorkboardFormat(creative) {
  const dialog = el('dialog', 'freeform-format-dialog');
  dialog.setAttribute('aria-labelledby', 'corkboard-upgrade-title');
  const title = el('h2', '', corkboardText('Projektformat aktualisieren?', 'Update the project format?'));
  title.id = 'corkboard-upgrade-title';
  const description = creative
    ? corkboardText('Draftbound legt eine geprüfte Rückfallsicherung an. Nach dem Speichern braucht dieses Projekt Draftbound 0.3.16 oder neuer.', 'Draftbound first creates a verified rollback archive. After saving, this project requires Draftbound 0.3.16 or later.')
    : corkboardText('Zum Speichern der Freiform-Anordnung braucht dieses Projekt danach Draftbound 0.3.15 oder neuer.', 'After saving the Freeform layout, this project requires Draftbound 0.3.15 or later.');
  const header = el('div', 'modal-header');
  const dismiss = el('button', 'icon-button', '×');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', corkboardText('Schließen', 'Close'));
  dismiss.addEventListener('click', () => dialog.close('cancel'));
  header.append(title, dismiss);
  const form = el('form');
  form.method = 'dialog';
  const actions = el('div', 'modal-actions');
  const cancel = el('button', 'quiet-button', corkboardText('Abbrechen', 'Cancel'));
  cancel.autofocus = true;
  cancel.value = 'cancel';
  const approve = el('button', 'primary-button', corkboardText('Aktualisieren und speichern', 'Update and save'));
  approve.value = 'approve';
  actions.append(cancel, approve);
  form.append(el('p', '', description), actions);
  dialog.append(header, form);
  ((currentView === 'corkboard' && document.querySelector('#corkboard-freeform')) || document.body).append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'approve');
    }, { once: true });
    dialog.showModal();
  });
}

// Measure the stored envelope off the UI thread. Session metadata has its own request allowance.
async function fitsProjectSave(owner, draft, notify = toast) {
  const session = sessionId, revision = generation;
  let allowed;
  try {
    allowed = await fitsProjectOperation(draft, version + 1,
      envelope => background.run('measure-save-payload', envelope), () => editorMemory.current().operationBytes);
  } catch (error) {
    if (owner === project && session === sessionId) notify(error.message);
    return false;
  }
  if (owner !== project || session !== sessionId) return false;
  if (!allowed || projectWork(draft) > editorMemory.current().operationBytes) {
    notify(memoryMessage());
    return false;
  }
  if (conflict) {
    notify(manuscriptUiText('Speicherkonflikt. Prüfe den Projektstand.','Save conflict. Check the project before continuing.'));
    return false;
  }
  if (revision !== generation) {
    notify(manuscriptUiText('Das Projekt hat sich geändert. Wiederhole die Aktion.',
      'The project changed. Please try again.'));
    return false;
  }
  return true;
}

async function commitCreativeCorkboard(graph) {
  const owner = project;
  const boundSession = sessionId;
  if (!owner || creativeActivationRunning || conflict) return false;
  const hasCreative = owner.workspace?.corkboard?.version === 2;
  const legacy = !hasCreative ? encodeLegacyBoard(graph) : null;
  const validSceneIds = legacy && corkboardSceneIds(owner);
  const compatible = legacy && legacy.placements.every(({ sceneId }) => validSceneIds.has(sceneId));
  const layout = compatible ? legacy : graph;
  const currentLayout = owner.workspace.corkboard;
  const draft = { ...owner, workspace: { ...owner.workspace, corkboard:layout },
    schemaVersion:Math.max(owner.schemaVersion,compatible ? PROJECT_SCHEMA_WITH_CORKBOARD : CREATIVE_CORKBOARD_SCHEMA) };
  if (!await fitsProjectSave(owner,draft) || boundSession !== sessionId ||
      owner.workspace.corkboard !== currentLayout || currentView !== 'corkboard') return false;
  if (hasCreative || compatible) {
    if (compatible && owner.schemaVersion < PROJECT_SCHEMA_WITH_CORKBOARD && !await confirmCorkboardFormat(false)) return false;
    if (owner !== project || boundSession !== sessionId) return false;
    owner.workspace.corkboard = layout;
    corkboardChanged();
    return true;
  }
  creativeActivationRunning = true;
  try {
    if (owner.schemaVersion < CREATIVE_CORKBOARD_SCHEMA && !await confirmCorkboardFormat(true)) return false;
    if (owner !== project || boundSession !== sessionId) return false;
    if (!await flushSave() || !await flushRecoveryJournalForSwitch() || owner !== project || boundSession !== sessionId) return false;
    const activationVersion = version;
    const request = JSON.stringify({ id: crypto.randomUUID(), sessionId: boundSession, version: activationVersion, graph });
    saving = true;
    setSaveStatus();
    const activate = () => fetch('/api/corkboard/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: request });
    // Retrying the same id confirms a commit whose response was lost without applying it again.
    const response = await activate().catch(activate);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || corkboardText('Formataktualisierung fehlgeschlagen.', 'The project format could not be updated.'));
    if (owner !== project || boundSession !== sessionId) return false;
    owner.schemaVersion = Math.max(owner.schemaVersion, CREATIVE_CORKBOARD_SCHEMA);
    owner.workspace.corkboard = graph;
    version = result.version;
    if (generation !== savedGeneration) {
      noteRecoveryChange(new Map(), 'corkboard', undefined, undefined, { keys: ['core:workspace'] });
      storeRecovery();
    }
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  } finally {
    creativeActivationRunning = false;
    if (owner === project && boundSession === sessionId) {
      saving = false;
      setSaveStatus();
      if (generation !== savedGeneration) saveTimer = setTimeout(save, 450);
    }
  }
}
function resetManuscriptHistory(owner) {
  scrappedPanel?.close(false);
  manuscriptHistory.reset(owner);
  bookTitleHistory.reset(owner);
  openingBlankUndo = openingBlankKey = undefined;
  manuscriptInput = manuscriptCommand = manuscriptComposition = undefined;
  observedManuscriptBlocks.clear();
  joinedTexts.clear();
  bookBlockSizeStats.clear();
  for (const chapter of owner?.chapters || []) {
    for (const scene of chapter.scenes) observedManuscriptBlocks.set(scene.id, scene.blocks);
  }
}

function captureManuscriptInput(range) {
  if (!project || currentView !== 'manuscript') return undefined;
  const editor = $('#editor');
  const title = currentBookTitleForHistory(editor);
  return {
    owner: project,
    bookTitle: title && { element:title, selection:captureBookTitleSelection(title) },
    selection: manuscriptHistorySelection(editor, project, activeScene),
    span: manuscriptHistoryTarget(editor, project, activeScene, range),
  };
}

function submitManuscriptHistory(capture, changes, kind, metadata, groupable = false) {
  if (!project || (capture && capture.owner !== project) || changes.length === 0) return;
  const editor = $('#editor');
  const afterSelection = manuscriptHistorySelection(editor, project, activeScene);
  manuscriptHistory.record({
    owner: project, changes, kind, metadata,
    beforeSelection: capture?.selection, afterSelection,
    groupable: groupable && sameManuscriptCaret(capture?.selection) && sameManuscriptCaret(afterSelection),
  });
  scheduleManuscriptFormatControls();
}

function sameManuscriptCaret(selection) {
  const anchor = selection?.anchor, focus = selection?.focus;
  return !!anchor && !!focus && anchor.sceneId === focus.sceneId && anchor.index === focus.index && anchor.offset === focus.offset;
}

function collectManuscriptInput(capture, changes) {
  for (const change of changes) {
    const previous = capture.changes.get(change.sceneId);
    capture.changes.set(change.sceneId, previous ? { ...change, beforeBlocks: previous.beforeBlocks, span: previous.span } : change);
  }
}

function finishManuscriptCommand(capture) {
  if (!capture) return;
  submitManuscriptHistory(capture, [...capture.changes.values()], capture.kind, capture.metadata);
}

function runManuscriptCommand(kind, operation, range = getSelection()?.rangeCount ? getSelection().getRangeAt(0) : undefined) {
  const evidence = captureManuscriptInput(range);
  if (!evidence || manuscriptCommand) return operation();
  const capture = { ...evidence, kind, changes: new Map() };
  manuscriptHistory.boundary();
  manuscriptCommand = capture;
  try { return operation(); }
  finally {
    manuscriptCommand = undefined;
    finishManuscriptCommand(capture);
  }
}

function observeManuscriptChanges(liveScenes, sceneTransitions, source, inputEvidence, mutationHint, commentRebases) {
  const capture = manuscriptCommand || manuscriptComposition || inputEvidence?.manuscriptInput;
  const editsByScene = new Map();
  for (const edit of mutationHint?.historyEdits || []) {
    const edits = editsByScene.get(edit.sceneId) || [];
    edits.push(edit);
    editsByScene.set(edit.sceneId, edits);
  }
  const changes = [];
  for (const [sceneId, owner] of liveScenes) {
    const beforeBlocks = observedManuscriptBlocks.get(sceneId);
    if (beforeBlocks === owner.blocks) continue;
    observedManuscriptBlocks.set(sceneId, owner.blocks);
    if (!beforeBlocks) continue;
    const span = capture?.span?.start.sceneId === sceneId ? capture.span : undefined;
    let edits = editsByScene.get(sceneId);
    const correction = inputEvidence?.sceneId === sceneId && inputEvidence.correctionEdit;
    if (!edits && !span && correction) {
      const edit = minimalReplacement(correction.expected,correction.replacement);
      const start = manuscriptHistoryBlockOffset(beforeBlocks,correction.start + edit.start);
      const end = manuscriptHistoryBlockOffset(beforeBlocks,correction.start + edit.end);
      if (start && end && start.index === end.index) edits = [{
        start,end,expected:correction.expected.slice(edit.start,edit.end),replacement:edit.text,
      }];
    }
    changes.push({ sceneId, beforeBlocks, afterBlocks: owner.blocks, span, edits });
  }
  for (const id of observedManuscriptBlocks.keys()) if (!liveScenes.has(id)) observedManuscriptBlocks.delete(id);
  if (manuscriptHistoryPublishing || !project) return;
  manuscriptHistory.invalidateNamed(project);
  scheduleManuscriptFormatControls();
  if (!changes.length) return;
  if (source === 'review' && mutationHint?.historyDirection) {
    const prepared = manuscriptHistory.prepareNavigation(project, mutationHint.historyDirection);
    if (prepared?.kind === 'review' && prepared.changes.length === changes.length && prepared.changes.every(change =>
      changes.some(actual => actual.sceneId === change.sceneId && actual.beforeBlocks === change.beforeBlocks && actual.afterBlocks === change.afterBlocks))) {
      prepared.commit();
      return;
    }
  }
  if (capture === manuscriptCommand || capture === manuscriptComposition) {
    if (capture) {
      collectManuscriptInput(capture, changes);
      return;
    }
  }
  const kind = source === 'review' ? 'review' : inputEvidence?.inputType || source;
  const canJoin = source === 'editor' && changes.length === 1 && sceneTransitions.size === 1 &&
    ['insertText','deleteContentBackward','deleteContentForward'].includes(kind);
  const metadata = inputEvidence?.headingEdit ? { headingEdit:inputEvidence.headingEdit, commentRebases } :
    source === 'review' ? { commentRebases } : undefined;
  submitManuscriptHistory(capture, changes, kind, metadata, canJoin && !inputEvidence?.headingEdit);
}
function changed(source='operation',inputEvidence,mutationHint) {
  if(source==='author-analysis'||source==='corkboard'||source==='scrapped'||source==='scrap-status'){
    if(source!=='scrap-status'){manuscriptHistory.invalidateNamed(project);scheduleManuscriptFormatControls();}
    generation++;noteRecoveryChange(new Map(),source,inputEvidence,undefined,mutationHint);storeRecovery();setSaveStatus();
    clearTimeout(saveTimer);saveTimer=setTimeout(save,450);
    if(source==='author-analysis')analysis?.changed(source,inputEvidence?.sceneId);
    return {sceneTransitions:new Map(),commentRebases:new Map(),editEvidence:undefined};
  }
  const activeCalibration=bookCalibrationActive;
  if(activeCalibration&&(source==='editor'||!sameBookChapterSource(activeCalibration.state,activeCalibration.chapter))){cancelBookCalibration();clearTimeout(bookCalibrationRefreshTimer);bookCalibrationRefreshTimer=setTimeout(()=>{bookCalibrationRefreshTimer=undefined;if(project?.writingMode==='book'&&currentView==='manuscript')refreshBookChapterEstimates();},source==='editor'?700:100);}
  const historyInput=source==='restore'&&inputEvidence?.historyInput===true;
  if(source==='restore'&&!historyInput)commentEpoch++;
  const sceneTransitions=new Map(),commentRebases=new Map(),liveScenes=new Map();
  if(project){const present=new Set();for(const c of project.chapters)for(const s of c.scenes){present.add(s.id);liveScenes.set(s.id,s);if(observedManuscriptBlocks.get(s.id)===s.blocks)continue;const old=sceneTextCache.get(s.id),next=textOf(s);if(old!==undefined&&old!==next){sceneTransitions.set(s.id,{scene:s,beforeText:old,afterText:next,afterBlocks:s.blocks});
    const headingEdit = (inputEvidence?.sceneId === s.id && inputEvidence.headingEdit) || mutationHint?.manuscriptImageEdits?.get(s.id);
    const imageParagraphs = mutationHint?.imageParagraphs?.get(s.id);
    if (imageParagraphs) commentRebases.set(s.id,rebaseComments(s.id,old,next,undefined,{imageParagraphs,inverse:mutationHint?.inverseRebases?.get(s.id)}));
    else if (headingEdit) commentRebases.set(s.id,rebaseComments(s.id,old,next,headingEdit,{headingEdit:true,inverse:mutationHint?.inverseRebases?.get(s.id)}));
    else if(source!=='restore'){const edit=source==='editor'&&inputEvidence?.sceneId===s.id?inputEvidence.correctionEdit:undefined;commentRebases.set(s.id,rebaseComments(s.id,old,next,edit,source==='review'?{inverse:mutationHint?.inverseRebases?.get(s.id)}:undefined));}
    s.modifiedAt=new Date().toISOString();}}for(const id of observedManuscriptBlocks.keys())if(!present.has(id))A.orphanSceneComments(project,id);}
  const transition=inputEvidence?.sceneId?sceneTransitions.get(inputEvidence.sceneId):undefined;
  for (const [id, imageParagraphs] of mutationHint?.imageParagraphs || []) {
    // Moving past an authored empty paragraph can change its location while the entire text stays byte-identical.
    if (!commentRebases.has(id) && imageParagraphs.some(segment => segment.from !== segment.to)) {
      const text = textOf(liveScenes.get(id));
      commentRebases.set(id,rebaseComments(id,text,text,undefined,{imageParagraphs,inverse:mutationHint?.inverseRebases?.get(id)}));
    }
  }
  const editEvidence=source==='editor'&&transition&&transition.scene===inputEvidence.scene&&transition.beforeText===inputEvidence.beforeText&&Array.isArray(inputEvidence.beforeBlocks)
    ?{...transition,sceneId:inputEvidence.sceneId,beforeBlocks:inputEvidence.beforeBlocks,inputType:inputEvidence.inputType}:undefined;
  const analysisDecisionBindingChanged=project&&sceneTransitions.size>0
    ?bindAmbiguousAnalysisHintsInProject(project,[...sceneTransitions.keys()]):false;
  const requestedReviewIds=mutationHint?.sceneIds,
    uniqueReviewIds=Array.isArray(requestedReviewIds)?[...new Set(requestedReviewIds)]:[],
    changedSceneIds=[...sceneTransitions.keys()],
    reviewScopeValid=source==='review'&&Array.isArray(requestedReviewIds)&&requestedReviewIds.length>0&&requestedReviewIds.length<=2000
      &&uniqueReviewIds.length===requestedReviewIds.length&&requestedReviewIds.every(id=>typeof id==='string'&&id.length>0&&id.length<=200)
      &&changedSceneIds.length===uniqueReviewIds.length&&changedSceneIds.every(id=>uniqueReviewIds.includes(id))
      &&uniqueReviewIds.every(id=>{const transition=sceneTransitions.get(id),scene=liveScenes.get(id);return !!scene&&transition?.scene===scene&&transition.afterBlocks===scene.blocks&&transition.beforeText!==transition.afterText;});
  const reviewSceneIds=reviewScopeValid?uniqueReviewIds:undefined;
  const reviewKeys = reviewSceneIds && [
    ...reviewSceneIds.map(id => 'scene:' + id),
    ...['comments','writingProgress','statistics'].filter(field => Object.hasOwn(project,field)).map(field => 'core:' + field),
  ];
  let recoveryMutationHint=reviewKeys?{...mutationHint,keys:reviewKeys}:mutationHint;
  if(analysisDecisionBindingChanged){
    const changedKeys=reviewKeys??recoveryKeysForChange(sceneTransitions,source,inputEvidence,editEvidence,mutationHint,allRecoveryKeys(),project);
    recoveryMutationHint={...(recoveryMutationHint||{}),keys:[...new Set([...changedKeys,'core:authorAnalysis'])]};
  }
  if(source!=='editor'&&project?.workspace?.corkboard){
    const board=project.workspace.corkboard;
    const reconciled=board.version===2 ? reconcileBoardCollection(board,corkboardSceneIds(project)) : reconcileCorkboardLayout(board,corkboardSceneIds(project));
    if(reconciled!==board){
      project.workspace.corkboard=reconciled;
      const keys=recoveryKeysForChange(sceneTransitions,source,inputEvidence,editEvidence,recoveryMutationHint,allRecoveryKeys(),project);
      recoveryMutationHint={...recoveryMutationHint,keys:[...new Set([...keys,'core:workspace'])]};
    }
  }
  // PG-5 (CONTEXT-DATENVERTRAG §1.3): known scene writes advance only that document; scoped F7 applies use the validated changed scenes.
  if((source==='editor'||historyInput)&&typeof inputEvidence?.sceneId==='string')sourceTracker?.noteWrite(`scene:${inputEvidence.sceneId}`,source);
  else if(reviewSceneIds)for(const id of reviewSceneIds)sourceTracker?.noteWrite(`scene:${id}`,source);
  else sourceTracker?.noteWriteAll(source);
  observeManuscriptChanges(liveScenes,sceneTransitions,source,inputEvidence,mutationHint,commentRebases);
  generation++; noteRecoveryChange(sceneTransitions,source,inputEvidence,editEvidence,recoveryMutationHint); storeRecovery(); setSaveStatus();
  if(source==='editor'||historyInput)languageClient.schedule(undefined,undefined,editEvidence);
  else if(reviewSceneIds){activeSceneRecheck.invalidate();languageClient.abortInline();}
  else{languageClient.invalidate();activeSceneRecheck.invalidate();activeSceneRecheck.request(project);}
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 450);
  refreshCounts();
  pro?.changed(source);
  analysis?.changed(source, inputEvidence?.sceneId);
  return {sceneTransitions,commentRebases,editEvidence,...(reviewSceneIds?{reviewSceneIds}: {})};
}
async function flushSave(owner) { while(saving)await new Promise(r=>setTimeout(r,30));if(owner&&!recoveryFormOwnerMatches(owner))return false;return save(owner); }
function makeProjectSavePayload(ownerProject, ownerSessionId = sessionId, includeReceipt = true) {
  return {version,project:writingViews.durable(ownerProject),sessionId:ownerSessionId,
    ...(projectStorage.requested ? {storageMode:'modular'} : {}),
    ...(includeReceipt && recoveryJournal?{sessionKey:recoverySessionKey,recoveryGeneration:recoveryJournal.stats().durableGeneration}:{})};
}
async function save(owner) {
  clearTimeout(saveTimer);
  if(owner&&!recoveryFormOwnerMatches(owner))return false;
  if (!project || saving || conflict || generation === savedGeneration) return generation === savedGeneration;
  const savingProject = project, savingDraftKey = draftKey, savingId = project.id;
  const savingSession = sessionId, savingVersion = version;
  const stillCurrent = () => project === savingProject && project.id === savingId && draftKey === savingDraftKey
    && sessionId === savingSession && version === savingVersion && (!owner || recoveryFormOwnerMatches(owner));
  saving = true; saveError = ''; setSaveStatus();
  const delayNotice = setTimeout(() => {
    if (project === savingProject && draftKey === savingDraftKey) { saveDelayed = true; setSaveStatus(); }
  }, 3000);
  try {
    // Another edit can queue comment work in the microtask between settling and capture.
    let comments;
    do {
      comments = pendingComments;
      await settleComments();
      if (!stillCurrent()) return false;
    } while (comments !== pendingComments);
    const journal = recoveryJournal, key = recoverySessionKey, epoch = recoveryStartEpoch;
    const ownsJournal = () => journal && key && journal === recoveryJournal && key === recoverySessionKey
      && recoveryJournalOwner === savingProject && recoveryJournalSessionId === savingSession && epoch === recoveryStartEpoch
      && !recoveryStartupFailed && !recoveryNeedsFullState.has(journal) && !journal.stats().sessionLost;
    // A normal append may finish during serialization. Never start a competing job or wait for it.
    const sentGeneration = generation;
    const initial = ownsJournal() ? journal.stats() : null;
    const payload = makeProjectSavePayload(savingProject, savingSession, Boolean(initial));
    const plan = initial && projectStorage.baseline ? planSceneSave(payload, projectStorage.baseline) : undefined;
    if (plan?.payload.sceneDelta && initial.unitGeneration === sentGeneration &&
        !initial.pendingFull && initial.failingSince === null) {
      // A small delta can finish serialization before the normal append has even
      // started. The journal must independently confirm durability after commit.
      plan.payload.sceneDelta.sentGeneration = sentGeneration;
    }
    let snapshot = await background.run('serialize-project',plan?.payload ?? payload,{asBlob:true});
    if (!stillCurrent()) return false;
    if (initial) {
      const current = ownsJournal() ? journal.stats() : null;
      const exact = current && Number.isSafeInteger(sentGeneration) && sentGeneration > initial.durableGeneration
        && !initial.pendingFull && initial.failingSince === null && initial.unitGeneration === sentGeneration
        && generation === sentGeneration && comments === pendingComments && current.unitGeneration === sentGeneration
        && current.durableGeneration === sentGeneration && !current.pendingKeys && !current.pendingFull && current.failingSince === null;
      if (!current || exact) {
        // Keep both fields last in makeProjectSavePayload. serialize-project preserves key order
        // even when compacting the project. Replace only this known suffix of the UTF-8 Blob.
        const suffix = recoveryGeneration => ',' + JSON.stringify({sessionKey:key, recoveryGeneration}).slice(1);
        const size = new TextEncoder().encode(suffix(initial.durableGeneration)).byteLength;
        snapshot = new Blob([snapshot.slice(0,-size), current ? suffix(sentGeneration) : '}'], {type:'application/json'});
      }
    }
    const response = await fetch('/api/project', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: snapshot });
    const data = await response.json();
    if (!stillCurrent()) return false;
    if (!response.ok) {
      if (response.status === 409) {
        conflict = true;
        diskConflict = data.code === 'E_STORAGE_CONFLICT' && data.reason === 'disk-changed';
        if (diskConflict) throw new Error(manuscriptUiText('Die Projektdatei oder Schreibsperre hat sich geändert. Sichere erst deine offenen Änderungen als Kopie.',
          'The project file or writer lock has changed. Save a copy of your unsaved edits first.'));
      }
      if (data.reason === 'modular-conversion-required') {
        projectStorage.required = true;
        throw new Error(manuscriptUiText('Dieses Buch passt nicht mehr in eine Einzeldatei. Wähle „Modular speichern“ oder sichere eine Kopie.',
          'This book has outgrown single-file storage. Choose Save as modular or save a copy.'));
      }
      if (response.status === 503 && !data.error) throw new Error(memoryMessage());
      throw new Error(data.error || manuscriptUiText('Speichern fehlgeschlagen.', 'Save failed.'));
    }
    storedProjectBytes = data.projectBytes;
    projectStorage.mode = data.storageMode ?? projectStorage.mode;
    if (projectStorage.mode === 'modular') projectStorage.requested = false;
    projectStorage.required = false;
    projectStorage.baseline = data.containerized === true
      ? plan?.baseline ?? (generation === sentGeneration ? captureSceneBaseline(savingProject) : undefined) : undefined;
    version = data.version; savedGeneration = sentGeneration;
    if (initial && ownsJournal()) journal.noteSaved({version,generation:sentGeneration});
    writingPosition.schedule();
    const restored = restoredBrowserDraft;
    const cleanup = [];
    if (savedGeneration === generation) {
      clearTimeout(recoveryTimer);
      recoveryEpoch++;
      cleanup.push(browserDraftSlot.clear());
    } else storeRecovery();
    if (restored) cleanup.push(restored.remove().then(() => {
      if (restoredBrowserDraft === restored) restoredBrowserDraft = undefined;
    }));
    // A browser storage failure cannot undo the acknowledged server commit.
    try { await Promise.all(cleanup); }
    catch { toast(t('Projekt gespeichert. Ein lokaler Entwurf konnte nicht entfernt werden.', 'Project saved. A local draft could not be removed.')); }
  } catch (e) {
    if (project !== savingProject || draftKey !== savingDraftKey || (owner && !recoveryFormOwnerMatches(owner))) return false;
    saveError = e.message.includes('fetch') ? manuscriptUiText('Draftbound ist nicht erreichbar. Sichere deine offenen Änderungen vor einem Neustart.',
      'Draftbound is unavailable. Save a copy of your unsaved edits before restarting.') : e.message;
    if (restoredBrowserDraft?.generation === generation) {
      try { await restoredBrowserDraft.retain(); }
      catch { saveError += ' ' + t('Der lokale Entwurf konnte nicht zusätzlich gesichert werden.', 'The local draft could not be retained.'); }
    }
    storeRecovery();
  }
  finally { clearTimeout(delayNotice); saveDelayed = false; saving = false; setSaveStatus(); }
  if (!saveError && generation !== savedGeneration) return save(owner);
  return !saveError;
}
function refreshCounts() {
  if (!project) return;
  const total = totalWords();
  $('#total-count').textContent = `${fmt(total)} Wörter`;
  $('#goal-progress').max = project.goal || 1; $('#goal-progress').value = Math.min(total, project.goal || 1);
  $('#goal-caption').textContent = project.goal ? `Ziel: ${fmt(project.goal)} Wörter · ${Math.floor(total / project.goal * 100)} %` : 'Kein Wortziel festgelegt';
  const sceneCount=$('.studio-editor-actions .scene-count');if(sceneCount&&chapter())sceneCount.textContent=t(project.writingMode==='scenes'?`${metrics(scene()).words} Wörter in dieser Szene`:project.writingMode==='book'?`${total} Wörter im Buch`:`${chapterWords(chapter())} Wörter im Kapitel`);
  $('#notes-count').textContent = project.notes.length || '';
  $('#world-count').textContent = effectiveWorld().length || '';
  if(project.writingMode==='book'){const length=project.chapters.reduce((n,c)=>n+c.scenes.reduce((m,s)=>m+metrics(s).length,0)+Math.max(0,c.scenes.length-1)*4,0)+Math.max(0,project.chapters.length-1)*2;$('#chapter-count').textContent=`${fmt(total)} Wörter · ${fmt(length)} Zeichen`;}
  else {const c=target();if(c){const length=metrics(c).length,count=project.writingMode==='chapter'?chapterWords(c):metrics(c).words;$('#chapter-count').textContent=`${fmt(count)} Wörter · ${fmt(length)} Zeichen`;}}
}

function getCreativeBoardSources() { return listCorkboardSources(project, seriesBible); }

async function createCreativeBoardSource(kind) {
  const owner = project;
  if (!owner || !['note', 'world'].includes(kind)) return null;
  let created;
  const onSaved = value => { created = value; };
  if (kind === 'note') editNote(undefined, { onSaved });
  else editWorld(undefined, { onSaved });
  await new Promise(resolve => $('#modal').addEventListener('close', resolve, { once: true }));
  if (!created || project !== owner || !await flushSave() || project !== owner) return null;
  return created;
}

async function outputCreativeBoard(options) {
  const owner = project;
  const boundSession = sessionId;
  const native = window.writingDesktop;
  try {
    if (!owner || !await flushSave() || owner !== project || sessionId !== boundSession) return false;
    const response = await fetch('/api/corkboard/output', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      ...options, sessionId: boundSession, version, browserPreview: !native || options.preview === true,
    }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || corkboardText('Corkboard-Ausgabe fehlgeschlagen.', 'Could not output the Corkboard.'));
    if (owner !== project || sessionId !== boundSession || !/^\/api\/corkboard\/output\/[0-9a-f-]{36}$/i.test(result.path)) return false;
    if (native?.saveCorkboardOutput) {
      const output = await native.saveCorkboardOutput({ path: result.path, format: options.preview === true && options.format !== 'svg' ? 'preview' : options.format });
      if (output.submitted) toast(corkboardText('Druckauftrag übermittelt.', 'Print job submitted.'));
      if (output.saved) toast(corkboardText('Corkboard gespeichert.', 'Corkboard saved.'));
      return output.saved === true || output.submitted === true || output.preview === true;
    }
    if (options.format === 'svg') {
      const link = el('a');
      link.href = result.path;
      link.download = 'Corkboard.svg';
      link.click();
    } else {
      const body = openModal(corkboardText('Corkboard-Druckansicht', 'Corkboard print preview'));
      const link = el('a', 'primary-button', corkboardText('Druckansicht öffnen', 'Open print preview'));
      link.href = result.path;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      body.append(link);
    }
    return true;
  } catch (error) { toast(error.message); return false; }
}

function openCreativeBoardSource(ref) {
  if (!project || !getCreativeBoardSources().some(source => corkboardReferenceKey(source.ref) === corkboardReferenceKey(ref))) return false;
  if (ref.kind === 'scene' || ref.kind === 'chapter') {
    const chapterId = ref.kind === 'scene' ? P.findScene(project, ref.id)?.chapter.id : ref.id;
    project.writingMode = ref.kind === 'chapter' ? 'chapter' : 'scenes';
    loadChapter(chapterId, ref.kind === 'scene' ? ref.id : undefined);
    showView('manuscript');
  } else if (ref.kind === 'world') editWorld(ref.id, { seriesSource: ref.owner === 'series' });
  else if (ref.kind === 'note') editNote(ref.id);
  else if (ref.kind === 'timeline') visualPlanning.editTimeline(ref.id);
  else if (ref.kind === 'research') studio.editResearch?.(project.research.find(entry => entry.id === ref.id));
  return true;
}
function refreshProject({refreshNavigation=true}={}) {
  $('#project-title').textContent = project.title || 'Unbenannter Roman';
  $('#breadcrumb-project').textContent = project.title || 'Unbenannter Roman';
  document.title = `Draftbound · ${project.title || 'Mein Roman'}`;
  // UI language is separate from manuscript language.
  $('#editor').lang = project.language;
  applyFont();applyEditorSettings();
  if(refreshNavigation)renderChapters(); refreshCounts();
}
const mountedLists=new WeakMap();
function mountWindow(container,items,renderItem,options={}){mountedLists.get(container)?.dispose();const result=createWindowedList({container,items,renderItem,keyFor:x=>x.id||x.scene?.id,estimateHeight:64,...options});mountedLists.set(container,result);return result;}
let chapterWindow,sidebarTimer;
const manuscriptOutline = createManuscriptOutline({
 editor: $('#editor'), host: $('#manuscript-outline-list'), translate: t, onJump: jumpToOutlineHeading,
});
registerTranslation('INHALTSVERZEICHNIS', 'TABLE OF CONTENTS');
registerTranslation('Überschrift 2 (Titel)', 'Heading 2 (Title)');
async function renameNavigation({title}){return new Promise(resolve=>{const body=openModal(t('Umbenennen')),form=el('form','modal-form');body.append(form);const input=field(form,t('Titel'),'input',title);input.required=true;input.maxLength=500;modalCancel=()=>resolve(null);formActions(form,()=>{modalCancel=undefined;modalDirty=false;$('#modal').close();resolve(input.value.trim());});input.focus();input.select();});}
const manuscriptNavigation=createManuscriptNavigation({container:$('#chapter-list'),getProject:()=>project,getActive:()=>({chapterId:activeChapter,sceneId:activeScene}),open:(c,s)=>{loadChapter(c,s);showView('manuscript');},beforeMutation:()=>settleComments(),confirm:message=>window.confirm(message),rename:renameNavigation,translate:t,scrollToRow:id=>chapterWindow?.scrollTo(id),commit:()=>{const found=P.findScene(project,activeScene);changed('reorder');loadChapter(found?.chapter.id||activeChapter,found?.scene.id);if(currentView==='trash')studio.render('trash');}});
$('#chapter-list').addEventListener('manuscript-navigation-error',e=>toast(e.detail?.message||String(e.detail)));
function renderChapters(){
 const showOutline = currentView === 'manuscript' && project?.writingMode === 'book' && !document.body.classList.contains('library-open');
 $('#chapter-nav-label').hidden = showOutline;
 $('#chapter-list').hidden = showOutline;
 $('#manuscript-outline-label').hidden = !showOutline;
 $('#manuscript-outline-list').hidden = !showOutline;
 manuscriptOutline.setContext({project, enabled: showOutline});
 if (showOutline || !project) return;
 const items=[];for(const[index,c]of project.chapters.entries()){items.push({id:c.id,c,index});for(const s of c.scenes)items.push({id:s.id,c,s,index});}
 if(chapterWindow&&chapterWindow.projectId===project.id){chapterWindow.update(items);manuscriptNavigation.refresh();return;}
 chapterWindow?.dispose();chapterWindow=createWindowedList({container:$('#chapter-list'),items,keyFor:x=>x.id,estimateHeight:43,maxHeight:undefined,scrollElement:$('#chapter-list'),renderItem:({c,s,index})=>{
  const b=el('button',s?'scene-item':'chapter-item');b.dataset.chapter=c.id;
  if(s){b.dataset.scene=s.id;b.textContent=s.title||t('Szene');b.title=s.synopsis||'';}
  else {
    const name=c.title||t('Unbenannt'), number=String(index+1).padStart(2,'0'), words=chapterWords(c);
    const count=fmt(words)+' '+t(words===1?'Wort':'Wörter'), title=el('span','chapter-item-title',name);
    const amount=el('small','chapter-words',fmt(words));
    amount.title=count;
    b.append(el('span','chapter-index',number),title,amount);
    b.setAttribute('aria-label',[number,name,count].join(', '));
  }
  manuscriptNavigation.decorate(b,{chapterId:c.id,sceneId:s?.id});return b;
 }});chapterWindow.projectId=project.id;manuscriptNavigation.refresh();
}
function updateSceneSynopsisTooltip(sceneId,synopsis){const row=[...$('#chapter-list').querySelectorAll('.scene-item')].find(item=>item.dataset.scene===sceneId);if(row)row.title=synopsis||'';}

const inputCache=createEditorInputCache();
function appendChapterScenes(root,c){for(const [index,s]of c.scenes.entries()){if(index){const br=el('hr','chapter-scene-break');br.contentEditable='false';root.append(br);}const section=el('section','chapter-scene');section.dataset.sceneId=s.id;appendBlocks(section,s.blocks);root.append(section);}}
let renderedBook, continuousBook;
const bookBlockSizeStats=createDerivedMemo(),bookChapterSizeState=new WeakMap(),bookFontWidthCache=new Map(),bookTextWidthCache=new Map();
let glyphCacheEntries = 1024;
let bookSizeCanvas,bookResizeObserver,bookIntersectionObserver,bookObserverScroll,bookActiveSizeSignature,bookFontMetricsEpoch=0;
const observedBookChapters=new Set(),visibleBookChapters=new Set();
document.fonts?.addEventListener?.('loadingdone',()=>{bookFontMetricsEpoch++;bookFontWidthCache.clear();bookTextWidthCache.clear();if(project?.writingMode==='book'&&currentView==='manuscript')refreshBookChapterEstimates();if(project)largeProse.refreshEstimates();});
let bookCalibrationPlan,bookCalibrationQueue=[],bookCalibrationActive,bookCalibrationSchedule,bookCalibrationEditor,bookCalibrationRefreshTimer;
function blockSizeStats(blocks){
 if(!Array.isArray(blocks))return[];let cached=bookBlockSizeStats.get(blocks);if(cached)return cached;
 cached=blocks.map(block=>{const runs=[];let characters=0,lineBreaks=0;for(const run of Array.isArray(block?.runs)?block.runs:[]){const text=String(run?.text??'');if(!text)continue;const length=text.length,breaks=(text.match(/\r\n|\r|\n/g)||[]).length,fontSize=typeof run.fontSize==='number'&&Number.isFinite(run.fontSize)&&run.fontSize>=6&&run.fontSize<=72?run.fontSize:undefined,fontFamily=fonts.includes(run.fontFamily)?run.fontFamily:undefined;characters+=length;lineBreaks+=breaks;runs.push({length,breaks,fontSize,fontFamily,sample:text.replace(/\r\n|\r|\n/g,' ').slice(0,64),bold:!!run.bold,italic:!!run.italic,script:run.script==='super'||run.script==='sub'});}return{runs,characters,lineBreaks,heading:Number.isInteger(block?.heading)&&block.heading>=2&&block.heading<=6?block.heading:0,quote:block?.kind==='quote',list:block?.list==='bullet'||block?.list==='number'};});
 bookBlockSizeStats.set(blocks,cached,cached.reduce((sum,block)=>sum+144+block.runs.length*280,64));return cached;
}
function averageGlyphWidthEm(family){
 const name=fonts.includes(family)?family:(fonts.includes(project?.font)?project.font:'Georgia');let width=bookFontWidthCache.get(name);if(width!==undefined)return width;
 bookSizeCanvas||=document.createElement('canvas').getContext('2d');const sample='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
 if(bookSizeCanvas){bookSizeCanvas.font=`100px "${name.replace(/["\\]/g,'')}"`;width=bookSizeCanvas.measureText(sample).width/sample.length/100;}else width=.5;
 if(!Number.isFinite(width)||width<=0)width=.5;if(glyphCacheEntries)bookFontWidthCache.set(name,width);return width;
}
function averageTextWidthEm(sample,family,bold=false,italic=false){
 const name=fonts.includes(family)?family:(fonts.includes(project?.font)?project.font:'Georgia'),text=String(sample||'').replace(/\s+/g,' ').slice(0,64);if(!text)return averageGlyphWidthEm(name);
 const key=`${name}\u0000${bold?'700':'400'}\u0000${italic?'italic':'normal'}\u0000${text}`;let width=bookTextWidthCache.get(key);if(width!==undefined)return width;
 bookSizeCanvas||=document.createElement('canvas').getContext('2d');if(bookSizeCanvas){bookSizeCanvas.font=`${italic?'italic ':''}${bold?'700 ':'400 '}100px "${name.replace(/["\\]/g,'')}"`;width=bookSizeCanvas.measureText(text).width/(text.length*100);}else width=averageGlyphWidthEm(name);
 if(!Number.isFinite(width)||width<=0)width=averageGlyphWidthEm(name);if(!glyphCacheEntries)return width;if(bookTextWidthCache.size>=glyphCacheEntries)bookTextWidthCache.delete(bookTextWidthCache.keys().next().value);bookTextWidthCache.set(key,width);return width;
}
function bookSizeContext(){
 const settings={...DEFAULT_EDITOR_SETTINGS,...project.editorSettings},layout=documentLayout(project.trim);
 const pageTextWidth=Math.max(1,layout.widthMm-layout.margins.left-layout.margins.right-25.4/48),configuredWidth=textWidthMode(settings)==='auto'?240:Number(settings.textWidth)||120,widthMm=Math.max(1,Math.min(configuredWidth,pageTextWidth));
 const fontSizePt=Number(settings.fontSize)||DEFAULT_EDITOR_SETTINGS.fontSize,lineHeight=Number(settings.lineHeight)||DEFAULT_EDITOR_SETTINGS.lineHeight,fontFamily=fonts.includes(project.font)?project.font:'Georgia';
 return{signature:JSON.stringify([project.id,project.trim,widthMm,fontFamily,fontSizePt,lineHeight,settings.paragraphSpacing,settings.paragraphMode,settings.firstLineIndent,bookFontMetricsEpoch]),widthPx:widthMm*96/25.4,fontSizePt,fontSizePx:fontSizePt*96/72,lineHeight,paragraphSpacingPx:(Number(settings.paragraphSpacing)||0)*96/72,paragraphMode:settings.paragraphMode,firstLineIndentPx:settings.paragraphMode==='book'?(Number(settings.firstLineIndent)||0)*96/25.4:0,fontFamily,owner:project};
}
function largeProseGlyphWidthEm(family,bold=false,italic=false){return averageTextWidthEm('Sie ging langsam die Straße hinunter, und der Wind trug den Duft',family,bold,italic);}
const largeProse=createLargeProseIntegration({getProject:()=>project,getMode:()=>project?.writingMode,getActiveSceneId:()=>scene()?.id,getSceneBlocks:sceneId=>project?P.findScene(project,sceneId)?.scene?.blocks:undefined,getContext:()=>bookSizeContext(),glyphWidthEm:largeProseGlyphWidthEm,withOwnedVisualChange:(root,node,attributeName,write,getAuthorStyleSignature)=>inputCache.withOwnedVisualChange(root,node,attributeName,write,getAuthorStyleSignature)});
const editorOptimization=createEditorOptimizationLifecycle({inputCache,layout:largeProse,getProject:()=>project,getMode:()=>project?.writingMode,getView:()=>currentView,getEditor:()=>$('#editor'),getSceneId:()=>scene()?.id,isPageView:()=>editorViewport?.isPageView()});
function estimateBookChapterSize(chapter,index,context){
 const baseFont=context.fontSizePx,format=chapter.titleFormat,titleFont=format?.fontSize?format.fontSize*96/72:baseFont*1.8,title=String(chapter.title||'');
 const titleEm=format?averageTextWidthEm(title,format.fontFamily||context.fontFamily,format.bold,format.italic):averageGlyphWidthEm('Georgia'),titleWidth=title.length*titleFont*titleEm,titleBreaks=(title.match(/\r\n|\r|\n/g)||[]).length;
 const titleLines=Math.max(1,Math.ceil(titleWidth/context.widthPx))+titleBreaks;let height=titleLines*titleFont*1.25+titleFont*(.9+.7)+1+(index===0?titleFont*1.222222:0);
 const headingScale={2:1.8,3:1.5,4:1.3,5:1.15,6:1};
 for(const [sceneIndex,scene]of chapter.scenes.entries()){
  if(sceneIndex)height+=2.8*baseFont+1;
  const blocks=blockSizeStats(scene.blocks);
  for(let i=0;i<blocks.length;i++){
   const block=blocks[i],scale=headingScale[block.heading]||1,defaultFont=context.fontSizePt*scale;let textWidth=0,fontPixels=0,characters=0;
    for(const run of block.runs){const size=run.fontSize||defaultFont,font=size*96/72*(run.script?.75:1),family=run.fontFamily||context.fontFamily;textWidth+=run.length*font*averageTextWidthEm(run.sample,family,run.bold,run.italic);fontPixels+=run.length*font;characters+=run.length;}
   const averageFont=characters?fontPixels/characters:defaultFont*96/72,unadjustedLines=Math.max(1,Math.ceil(textWidth/context.widthPx)),indent=(!block.heading&&!block.quote&&!block.list&&i>0)?context.firstLineIndentPx:0,effectiveWidth=Math.max(context.widthPx*.75,context.widthPx-indent/Math.max(1,unadjustedLines)),lines=Math.max(1,Math.ceil(textWidth/effectiveWidth))+block.lineBreaks;
   const lineHeight=isParagraphLineHeight(block.lineHeight)?block.lineHeight:(block.heading?1.25:context.lineHeight);
   height+=lines*averageFont*lineHeight;
   if(block.heading)height+=(1.4+.65)*defaultFont*96/72;
   else if(block.quote)height+=1.4*baseFont;
   else if(block.list&&(!blocks[i-1]?.list))height+=2*baseFont;
   else if(!block.list)height+=context.paragraphSpacingPx;
  }
 }
 return Math.max(96,Math.ceil(Number.isFinite(height)?height:96));
}
function sameBookChapterSource(state,chapter){return state&&state.title===chapter.title&&state.titleFormat===chapter.titleFormat&&state.sceneSources.length===chapter.scenes.length&&chapter.scenes.every((scene,index)=>state.sceneSources[index]?.id===scene.id&&state.sceneSources[index]?.blocks===scene.blocks);}
function updateBookChapterEstimate(root,chapter,index,context){
 const previous=bookChapterSizeState.get(root);if(previous?.contextSignature===context.signature&&sameBookChapterSource(previous,chapter))return previous;
 const estimateStartedAt=performance.now(),estimate=estimateBookChapterSize(chapter,index,context);try{if(performance.getEntriesByName('book-chapter-estimate','measure').length>=200)performance.clearMeasures('book-chapter-estimate');performance.measure('book-chapter-estimate',{start:estimateStartedAt,end:performance.now(),detail:{chapterId:chapter.id,sceneCount:chapter.scenes?.length||0,estimatedPx:estimate}});}catch{/* Optional timing evidence only. */}root.style.setProperty('--book-chapter-intrinsic-block-size',`${estimate}px`);
 const state={owner:project,contextSignature:context.signature,sceneSources:chapter.scenes.map(scene=>({id:scene.id,blocks:scene.blocks})),title:chapter.title,titleFormat:chapter.titleFormat,estimate,rememberedSize:undefined,lastObservedSize:undefined,generation:(previous?.generation||0)+1};bookChapterSizeState.set(root,state);return state;
}
function bookCalibrationProgressText(){
 const plan=bookCalibrationPlan;if(!plan||plan.owner!==project||plan.signature!==bookActiveSizeSignature||(!plan.pending.size&&!plan.failed)||currentView!=='manuscript'||project?.writingMode!=='book')return'';
 const label=uiLanguage()==='en'?'Preparing book layout':'Buchlayout wird vorbereitet';
 if(plan.failed)return uiLanguage()==='en'?'Book layout could not be fully measured':'Das Buchlayout konnte nicht vollständig geprüft werden';
 const completed=Math.max(0,plan.total-plan.pending.size);
 return`${label} (${fmt(completed)}/${fmt(plan.total)})`;
}
function restoreBookCalibration(active){
 if(!active||active.restored)return;active.restored=true;clearTimeout(active.timeout);
 try{
  if(active.contentVisibilityValue)active.root.style.setProperty('content-visibility',active.contentVisibilityValue,active.contentVisibilityPriority);else active.root.style.removeProperty('content-visibility');
  if(active.containValue)active.root.style.setProperty('contain',active.containValue,active.containPriority);else active.root.style.removeProperty('contain');
 }finally{if(bookCalibrationActive===active)bookCalibrationActive=undefined;}
}
function cancelBookCalibration({clearPlan=true}={}){
 if(bookCalibrationSchedule){const {kind,id}=bookCalibrationSchedule;bookCalibrationSchedule=undefined;if(kind==='idle')globalThis.cancelIdleCallback?.(id);else if(kind==='frame')cancelAnimationFrame(id);else clearTimeout(id);}
 const active=bookCalibrationActive;if(active)restoreBookCalibration(active);
 bookCalibrationQueue=[];if(clearPlan)bookCalibrationPlan=undefined;
}
function calibrationPlanMatches(roots,context){
 const plan=bookCalibrationPlan;if(!plan||plan.owner!==project||plan.signature!==context.signature||plan.tracked.size!==roots.length)return false;
 return roots.every(root=>plan.tracked.get(root)===bookChapterSizeState.get(root)?.generation);
}
function removeBookCalibrationPending(root,state,{clearFailure=true}={}){
 const plan=bookCalibrationPlan;if(!plan||plan.owner!==project||plan.signature!==state?.contextSignature||plan.tracked.get(root)!==state.generation)return;
 const wasPending=plan.pending.delete(root),wasFailed=clearFailure&&plan.failedRoots?.delete(root);if(!wasPending&&!wasFailed)return;
 plan.failed=plan.failedRoots?.size||0;bookCalibrationQueue=bookCalibrationQueue.filter(item=>item.root!==root);
 if(!plan.pending.size&&!plan.failed)bookCalibrationPlan=undefined;
 setSaveStatus();
}
function recordBookChapterSize(root,state,size){
 if(!Number.isFinite(size)||size<=0)return false;
 const remembered=Math.round(size*100)/100;state.rememberedSize=remembered;state.lastObservedSize=remembered;
 const current=Number.parseFloat(root.style.getPropertyValue('--book-chapter-intrinsic-block-size'));
 if(!Number.isFinite(current)||Math.abs(current-remembered)>.05)root.style.setProperty('--book-chapter-intrinsic-block-size',`${remembered}px`);
 try{const name='book-chapter-size-observed';if(performance.getEntriesByName(name,'measure').length>=500)performance.clearMeasures(name);const at=performance.now();performance.measure(name,{start:at,end:at,detail:{chapterId:root.dataset.chapterId,actualLogicalPx:remembered,sourceEstimatePx:state.estimate,visible:visibleBookChapters.has(root)}});}catch{/* Optional geometry evidence only. */}
 removeBookCalibrationPending(root,state);return true;
}
function calibrationItemIsCurrent(item){
 const{root,chapter,state,context,index}=item,editor=$('#editor');
 return project===context.owner&&project===state.owner&&currentView==='manuscript'&&project?.writingMode==='book'&&bookActiveSizeSignature===context.signature&&root.isConnected&&editor.contains(root)&&bookChapterSizeState.get(root)===state&&state.generation===item.generation&&sameBookChapterSource(state,chapter)&&project.chapters[index]===chapter&&chapter.id===root.dataset.chapterId;
}
function recordCalibrationDuration(active,outcome){
 try{
  const name='book-chapter-calibration';if(performance.getEntriesByName(name,'measure').length>=200)performance.clearMeasures(name);
  performance.measure(name,{start:active.startedAt,end:performance.now(),detail:{chapterId:active.root.dataset.chapterId,outcome}});
 }catch{/* Timing diagnostics are optional; layout behavior does not depend on them. */}
}
function finishBookCalibration(active,{size,outcome='measured'}={}){
 if(!active||bookCalibrationActive!==active)return;
 const current=active.root.isConnected&&project===active.owner&&currentView==='manuscript'&&project?.writingMode==='book'&&bookActiveSizeSignature===active.signature&&bookChapterSizeState.get(active.root)===active.state&&active.state.generation===active.generation;
 try{
  if(current&&Number.isFinite(size)&&size>0){recordBookChapterSize(active.root,active.state,size);recordCalibrationDuration(active,outcome);}
  else if(outcome==='timeout'||outcome==='error')recordCalibrationDuration(active,outcome);
 }finally{
  restoreBookCalibration(active);
  if(current&&bookCalibrationPlan?.pending.has(active.root)){
   if(Number.isFinite(size)&&size>0)removeBookCalibrationPending(active.root,active.state);
   else if(outcome==='timeout'){
    const retry={...active,attempts:(active.attempts||0)+1};
    if(retry.attempts<=1){bookCalibrationQueue.unshift(retry);}
    else{bookCalibrationPlan.failedRoots||=new Set();bookCalibrationPlan.failedRoots.add(active.root);bookCalibrationPlan.failed=bookCalibrationPlan.failedRoots.size;removeBookCalibrationPending(active.root,active.state,{clearFailure:false});}
   }else if(outcome==='error'){bookCalibrationPlan.failedRoots||=new Set();bookCalibrationPlan.failedRoots.add(active.root);bookCalibrationPlan.failed=bookCalibrationPlan.failedRoots.size;removeBookCalibrationPending(active.root,active.state,{clearFailure:false});}
  }
  scheduleBookCalibration();
 }
}
function scheduleBookCalibration(){
 if(!editorMemory.current().idleBytes)return;
 if(bookCalibrationSchedule||bookCalibrationActive||!bookCalibrationPlan?.pending.size||currentView!=='manuscript'||project?.writingMode!=='book'||project!==bookCalibrationPlan.owner||bookActiveSizeSignature!==bookCalibrationPlan.signature)return;
 const run=()=>{bookCalibrationSchedule=undefined;runNextBookCalibration();};
 if(typeof requestIdleCallback==='function')bookCalibrationSchedule={kind:'idle',id:requestIdleCallback(run,{timeout:500})};
 else bookCalibrationSchedule={kind:'frame',id:requestAnimationFrame(run)};
}
function runNextBookCalibration(){
 if(!editorMemory.current().idleBytes)return;
 const plan=bookCalibrationPlan;if(!plan?.pending.size||bookCalibrationActive)return;
 const editor=$('#editor'),focus=editor&&(document.activeElement===editor||editor.contains(document.activeElement));
 if(focus){bookCalibrationSchedule={kind:'timeout',id:setTimeout(()=>{bookCalibrationSchedule=undefined;scheduleBookCalibration();},500)};return;}
 let item;
 while(bookCalibrationQueue.length){const candidate=bookCalibrationQueue.shift();if(plan.pending.has(candidate.root)){item=candidate;break;}}
 if(!item)return;
 const{root,state}=item;
 if(state.rememberedSize!==undefined){removeBookCalibrationPending(root,state);scheduleBookCalibration();return;}
 if(visibleBookChapters.has(root)){
  const active={...item,owner:project,signature:item.context.signature,generation:item.generation,startedAt:performance.now(),contentVisibilityValue:root.style.getPropertyValue('content-visibility'),contentVisibilityPriority:root.style.getPropertyPriority('content-visibility'),containValue:root.style.getPropertyValue('contain'),containPriority:root.style.getPropertyPriority('contain'),restored:false};bookCalibrationActive=active;
  active.timeout=setTimeout(()=>finishBookCalibration(active,{outcome:'timeout'}),1200);
  try{bookResizeObserver?.unobserve(root);bookResizeObserver?.observe(root);}catch{finishBookCalibration(active,{outcome:'error'});}
  return;
 }
 if(!calibrationItemIsCurrent(item)){cancelBookCalibration();clearTimeout(bookCalibrationRefreshTimer);bookCalibrationRefreshTimer=setTimeout(()=>{bookCalibrationRefreshTimer=undefined;refreshBookChapterEstimates();},100);return;}
 const active={...item,owner:project,signature:item.context.signature,generation:item.generation,startedAt:performance.now(),contentVisibilityValue:root.style.getPropertyValue('content-visibility'),contentVisibilityPriority:root.style.getPropertyPriority('content-visibility'),containValue:root.style.getPropertyValue('contain'),containPriority:root.style.getPropertyPriority('contain'),restored:false};
 bookCalibrationActive=active;
 try{
  // Keep the layout/style/paint containment that content-visibility:auto applies
  // so chapter-title margins collapse the same way during and after measurement.
  root.style.setProperty('contain','layout style paint');
  root.style.setProperty('content-visibility','visible');
  bookResizeObserver?.unobserve(root);bookResizeObserver?.observe(root);
  active.timeout=setTimeout(()=>finishBookCalibration(active,{outcome:'timeout'}),1200);
 }catch{finishBookCalibration(active,{outcome:'error'});}
}
function refreshBookCalibrationPlan(roots,chapters,context){
 if(!editorMemory.current().idleBytes)return;
 if(!bookResizeObserver)return;
 if(calibrationPlanMatches(roots,context)){scheduleBookCalibration();return;}
 cancelBookCalibration();
 const tracked=new Map(roots.map(root=>[root,bookChapterSizeState.get(root)?.generation]));
 const pending=new Map();
 for(let index=0;index<roots.length;index++){
  const root=roots[index],chapter=chapters.get(root.dataset.chapterId),state=bookChapterSizeState.get(root);if(!chapter||!state||state.rememberedSize!==undefined)continue;
  const item={root,chapter,state,context,index,generation:state.generation};pending.set(root,item);
 }
 if(!pending.size){setSaveStatus();return;}
 bookCalibrationPlan={owner:project,signature:context.signature,tracked,total:pending.size,pending,failedRoots:new Set(),failed:0};bookCalibrationQueue=[...pending.values()];setSaveStatus();scheduleBookCalibration();
}
function disconnectBookChapterSizeTracking(){cancelBookCalibration();clearTimeout(bookCalibrationRefreshTimer);bookCalibrationRefreshTimer=undefined;bookResizeObserver?.disconnect();bookIntersectionObserver?.disconnect();bookResizeObserver=bookIntersectionObserver=bookObserverScroll=bookActiveSizeSignature=undefined;observedBookChapters.clear();visibleBookChapters.clear();setSaveStatus();}
function observeBookChapterSizes(roots,context){
 const scroll=$('.paper-scroll');if(!scroll)return;
 if(bookObserverScroll!==scroll){disconnectBookChapterSizeTracking();bookObserverScroll=scroll;}
 if(!bookResizeObserver&&typeof ResizeObserver==='function')bookResizeObserver=new ResizeObserver(entries=>{
  for(const entry of entries){const node=entry.target,state=bookChapterSizeState.get(node),active=bookCalibrationActive?.root===node?bookCalibrationActive:undefined;if(!state||state.owner!==project||state.contextSignature!==bookActiveSizeSignature||currentView!=='manuscript'||project?.writingMode!=='book')continue;
   if(active&&(!node.isConnected||active.owner!==project||active.state!==state||active.generation!==state.generation||active.signature!==bookActiveSizeSignature)){finishBookCalibration(active,{outcome:'stale'});cancelBookCalibration();clearTimeout(bookCalibrationRefreshTimer);bookCalibrationRefreshTimer=setTimeout(()=>{bookCalibrationRefreshTimer=undefined;refreshBookChapterEstimates();},100);continue;}
   if(!active&&!visibleBookChapters.has(node))continue;
   const box=Array.isArray(entry.borderBoxSize)?entry.borderBoxSize[0]:entry.borderBoxSize,size=box?.blockSize;if(!Number.isFinite(size)||size<=0)continue;
   const changed=state.lastObservedSize===undefined||Math.abs(state.lastObservedSize-size)>=.05;
   if(changed)recordBookChapterSize(node,state,size);
   if(active)finishBookCalibration(active,{size,outcome:'measured'});
  }
 });
  if(!bookIntersectionObserver&&typeof IntersectionObserver==='function')bookIntersectionObserver=new IntersectionObserver(entries=>{
   for(const entry of entries){const node=entry.target;if(entry.isIntersecting&&entry.intersectionRect.height>0){if(!visibleBookChapters.has(node)){visibleBookChapters.add(node);if(bookResizeObserver){bookResizeObserver.unobserve(node);bookResizeObserver.observe(node);}}}else visibleBookChapters.delete(node);}
 },{root:scroll,rootMargin:'0px',threshold:0});
 const editor=$('#editor');if(editor&&bookCalibrationEditor!==editor){bookCalibrationEditor=editor;editor.addEventListener('focusout',()=>{if(!bookCalibrationSchedule&&!bookCalibrationActive)scheduleBookCalibration();});editor.addEventListener('focusin',()=>{if(!bookCalibrationActive)return;cancelBookCalibration();clearTimeout(bookCalibrationRefreshTimer);bookCalibrationRefreshTimer=setTimeout(()=>{bookCalibrationRefreshTimer=undefined;refreshBookChapterEstimates();},0);});}
 bookActiveSizeSignature=context.signature;const next=new Set(roots);
 for(const node of observedBookChapters)if(!next.has(node)){bookResizeObserver?.unobserve(node);bookIntersectionObserver?.unobserve(node);observedBookChapters.delete(node);visibleBookChapters.delete(node);}
 for(const node of next)if(!observedBookChapters.has(node)){observedBookChapters.add(node);bookResizeObserver?.observe(node);bookIntersectionObserver?.observe(node);}
}
function refreshBookChapterEstimates(){
 if(continuousBook){continuousBook.refresh();return;}
 if(!project||editorViewport?.isPageView())return;const editor=$('#editor'),roots=[...editor.children].filter(node=>node.matches('.book-chapter'));if(!roots.length)return;
 const context=bookSizeContext(),chapters=new Map(project.chapters.map(chapter=>[chapter.id,chapter]));if(bookCalibrationActive&&bookCalibrationActive.signature!==context.signature)cancelBookCalibration();for(let index=0;index<roots.length;index++){const root=roots[index],chapter=chapters.get(root.dataset.chapterId);if(chapter)updateBookChapterEstimate(root,chapter,index,context);}
 observeBookChapterSizes(roots,context);refreshBookCalibrationPlan(roots,chapters,context);
}
function bookState(){return{owner:project,chapters:project.chapters.map(c=>({id:c.id,title:c.title,titleFormat:c.titleFormat,scenes:c.scenes.map(s=>({id:s.id,blocks:s.blocks}))}))};}
function bookUnchanged(){return renderedBook?.owner===project&&renderedBook.chapters.length===project.chapters.length&&project.chapters.every((c,i)=>{const prior=renderedBook.chapters[i];return prior.id===c.id&&prior.title===c.title&&prior.titleFormat===c.titleFormat&&prior.scenes.length===c.scenes.length&&c.scenes.every((s,j)=>prior.scenes[j].id===s.id&&prior.scenes[j].blocks===s.blocks);});}
function placeChildren(root,desired){let cursor=root.firstChild;for(const node of desired){if(node===cursor)cursor=cursor.nextSibling;else root.insertBefore(node,cursor);}while(cursor){const next=cursor.nextSibling;root.removeChild(cursor);cursor=next;}}
function reconcileBook(editor){
 const sameOwner=renderedBook?.owner===project;
 continuousBook?.reconcile();
 const sizeContext=continuousBook||editorViewport?.isPageView()?null:bookSizeContext();
 const duplicateOpeningId=redundantOpeningChapterId(project.chapters);
 const continuationId=openingFlowContinuationId(project.chapters);
 const chapterNodes=new Map(sameOwner?[...editor.children].filter(n=>n.matches('.book-chapter')).map(n=>[n.dataset.chapterId,n]):[]);
 const sceneNodes=new Map(sameOwner?[...editor.querySelectorAll('section[data-scene-id]')].map(n=>[n.dataset.sceneId,n]):[]);
 const priorBlocks=new Map(sameOwner?renderedBook.chapters.flatMap(c=>c.scenes.map(s=>[s.id,s.blocks])):[]);
 const chapters=[];
 for(const chapter of project.chapters){
  const root=chapterNodes.get(chapter.id)||el('section','book-chapter');root.dataset.chapterId=chapter.id;root.hidden=chapter.id===duplicateOpeningId;
  if(continuousBook)root.style.contentVisibility='visible';
  root.classList.toggle('book-opening-title-only',!!continuationId&&chapters.length===0);
  root.classList.toggle('book-opening-continuation',chapter.id===continuationId);
  let title=root.querySelector(':scope > .book-chapter-title');if(!title){title=el('h1','book-chapter-title');title.contentEditable='plaintext-only';title.tabIndex=-1;}
  if(title.textContent!==chapter.title)title.textContent=chapter.title;
  applyChapterTitleStyle(title,chapter.titleFormat);
  const separators=[...root.children].filter(n=>n.matches('.chapter-scene-break')),children=[title];
  for(const[index,scene]of chapter.scenes.entries()){
   if(index){const separator=separators[index-1]||el('hr','chapter-scene-break');separator.contentEditable='false';children.push(separator);}
   if(continuousBook){children.push(continuousBook.node(scene.id));continue;}
   const section=sceneNodes.get(scene.id)||el('section','chapter-scene');section.dataset.sceneId=scene.id;
   if(priorBlocks.get(scene.id)!==scene.blocks){section.replaceChildren();appendBlocks(section,scene.blocks);}
   children.push(section);
  }
  if(sizeContext)updateBookChapterEstimate(root,chapter,chapters.length,sizeContext);
  placeChildren(root,children);chapters.push(root);
 }
 placeChildren(editor,chapters);renderedBook=bookState();if(sizeContext)observeBookChapterSizes(chapters,sizeContext);
}
const chapterTitleField=$('#chapter-title');
let pendingTitleSelection;
function chapterTitleSelection() {
 return {chapterId:activeChapter,start:chapterTitleField.selectionStart,end:chapterTitleField.selectionEnd,
  backwards:chapterTitleField.selectionDirection==='backward'};
}
chapterTitleField.addEventListener('blur', event => {
 pendingTitleSelection = event.relatedTarget?.id === 'writing-mode' ? chapterTitleSelection() : undefined;
});
function resizeChapterTitle(){chapterTitleField.style.height='auto';chapterTitleField.style.height=`${chapterTitleField.scrollHeight}px`;}
const chapterTitleResizeObserver=new ResizeObserver(createChapterTitleResizeHandler(resizeChapterTitle));
chapterTitleResizeObserver.observe(chapterTitleField);
document.fonts?.addEventListener?.('loadingdone',resizeChapterTitle);
function releaseBookWindow(){
 continuousBook?.dispose();
 continuousBook=renderedBook=undefined;
}

function renderManuscript(c) {
 const editor = $('#editor');
 editorOptimization.unbind('render');
 editor.closest('.paper').dataset.writingMode = project.writingMode;
 $('#chapter-title').disabled = project.writingMode === 'book';
 if (continuousBook && (continuousBook.owner !== project || project.writingMode !== 'book')) releaseBookWindow();
 if (project.writingMode === 'book') {
   if (!continuousBook && writingView(project, c, 'book', editorMemory.current().operationBytes) !== 'book') {
     disconnectBookChapterSizeTracking();
     renderedBook = undefined;
     continuousBook = createContinuousBook({
       owner:project, editor, scroll:$('.paper-scroll'), memory:editorMemory, sceneText:textOf,
       busy:() => !!(editorComposing || manuscriptComposition || manuscriptCommand),
       render:scene => {
         const section = el('section','chapter-scene');
         section.dataset.sceneId = scene.id;
         appendBlocks(section,scene.blocks);
         largeProse.prepareBookScene(section,scene.blocks);
         return section;
       },
       onChange:() => {
         editorViewport?.measureBookWindow();
         annotations.invalidateGeometry();
         editorGuides?.refresh();
       },
       onPressure:() => toast(memoryMessage())
     });
   }
   if (!bookUnchanged()) reconcileBook(editor);
   else refreshBookChapterEstimates();
   continuousBook?.ensureScene(activeChapter, activeScene);
   return;
 }
 disconnectBookChapterSizeTracking();
 renderedBook = undefined;
 editor.replaceChildren();
 if (project.writingMode === 'chapter') appendChapterScenes(editor,c);
 else appendBlocks(editor,scene().blocks);
 if (currentView === 'manuscript') editorOptimization.bind();
}

function refreshBookOpeningStructure(editedTitle) {
 if (project?.writingMode!=='book') return false;
 const opening=$('#editor').firstElementChild;
 if (!opening?.matches('.book-chapter')) return false;
 const next=opening.nextElementSibling;
 const wasContinuation=opening.classList.contains('book-opening-title-only');
 // Do not turn the currently edited second heading into a hidden continuation.
 // The first heading's own edits and undo can restore its established flow.
 const updateContinuation=wasContinuation||editedTitle?.parentElement===opening;
 const continuationId=updateContinuation?openingFlowContinuationId(project.chapters):undefined;
 const nextWasContinuation=!!next?.classList.contains('book-opening-continuation');
 const unhide=opening.hidden&&opening.dataset.chapterId!==redundantOpeningChapterId(project.chapters);
 if (unhide) opening.hidden=false;
 const nextIsContinuation=!!continuationId&&next?.dataset.chapterId===continuationId;
 opening.classList.toggle('book-opening-title-only',!!continuationId);
 next?.classList.toggle('book-opening-continuation',nextIsContinuation);
 return unhide||wasContinuation!==!!continuationId||nextWasContinuation!==nextIsContinuation;
}
function focusSceneBoundary(sceneRoot,atEnd){
 const editor=$('#editor'),doc=editor.ownerDocument,selection=doc.getSelection();if(!sceneRoot||!selection)return false;
 const blocks=[...sceneRoot.querySelectorAll('p,h2,h3,h4,h5,h6,blockquote,li')];
 const boundary=(atEnd?blocks.at(-1):blocks[0])||sceneRoot;
 const walker=doc.createTreeWalker(boundary,NodeFilter.SHOW_TEXT);let textNode,node;
 while((node=walker.nextNode())){if(node.parentElement?.closest('[contenteditable="false"],.book-chapter-title'))continue;textNode=node;if(!atEnd)break;}
 editor.focus({preventScroll:true});selection.removeAllRanges();const range=doc.createRange();
 if(textNode){range.setStart(textNode,atEnd?textNode.length:0);}else{range.setStart(boundary,0);}
 range.collapse(true);
 selection.addRange(range);return true;
}
function readChapterInto(c,root){const groups=[...root.children].filter(e=>e.matches('section[data-scene-id]'));if(!groups.length){const blocks=readBlocks(root);c.scenes[0].blocks=blocks;// Preserve other scene texts if browser restructuring removed their wrappers.
}else{for(const s of c.scenes){const group=groups.find(g=>g.dataset.sceneId===s.id);if(group)s.blocks=readBlocks(group);}const loose=[...root.childNodes].filter(node=>!groups.includes(node)&&!(node.nodeType===1&&((node.getAttribute('contenteditable')==='false'&&!node.matches(IMAGE_FIGURE_SELECTOR))||node.classList.contains('book-chapter-title'))));if(loose.some(n=>n.textContent.trim()||n.matches?.(IMAGE_FIGURE_SELECTOR))){const container=el('div');for(const node of loose)container.append(node.cloneNode(true));c.scenes[0].blocks=[...c.scenes[0].blocks,...readBlocks(container)];}}P.syncChapterFromScenes(c);}
let worldLinkEpoch=0,worldLinkTimer;
function refreshWorldLinks(){clearTimeout(worldLinkTimer);const epoch=++worldLinkEpoch;worldLinkTimer=setTimeout(async()=>{const c=chapter();if(!c)return;const world=effectiveWorld();
  const host=$('#chapter-world');
  if (world.length && writingView(project, c, 'chapter', editorMemory.current().idleBytes) === 'scenes') {
    host.replaceChildren(el('p','subtle',manuscriptUiText('Die automatische Verknüpfung pausiert für dieses Kapitel.', 'Automatic links are paused for this chapter.')));
    return;
  }
  try{const result=world.length?await background.run('annotations',{text:c.title+'\n'+textOf(c)+'\n'+c.synopsis,project:{language:project.language,world:world.map(w=>({id:w.id,title:w.title,aliases:w.aliases}))}}):{mentionedIds:[]};if(epoch!==worldLinkEpoch)return;const mentioned=new Set(result.mentionedIds);const found=world.filter(w=>(w.links||[]).includes(c.id)||mentioned.has(w.id));host.replaceChildren();if(!found.length)host.append(el('p','subtle','Verknüpfe Welteinträge oder verwende ihre Namen und Spitznamen im Text. Rechtsklick auf einen markierten Namen bietet Infokarte und Verwendungen; Strg+Klick öffnet die Infokarte direkt.'));else mountWindow(host,found,w=>{const b=el('button','user-content',w.title);b.append(el('small','',categories[w.category]));b.onclick=()=>editWorld(w.id);return b;},{estimateHeight:48,maxHeight:220});}catch(e){toast(e.message);}},300);}

function refreshEditorEmptyState() {
  const hasSceneContent = (scene) => scene?.blocks.some((block) =>
    block.image || block.ruleBelow || block.runs.some((run) => run.text.trim() || run.text.includes('\f')));
  const populated = project.writingMode === 'book'
    ? project.chapters.some((chapter) => chapter.scenes.some(hasSceneContent))
    : project.writingMode === 'chapter' ? chapter().scenes.some(hasSceneContent) : hasSceneContent(scene());
  $('#editor').dataset.empty = String(!populated);
}

function refreshChapterFields(c) {
  const editing = target();
  chapterTitleField.value = c.title; resizeChapterTitle(); $('#chapter-status').value = editing.status;
  $('#chapter-synopsis').value = editing.synopsis; $('#chapter-notes').value = editing.notes; $('#chapter-include').checked = editing.include;
  $('#chapter-number').textContent = `KAPITEL ${String(project.chapters.indexOf(c) + 1).padStart(2, '0')}`;
  refreshEditorEmptyState();
  $('#move-up').disabled = project.chapters.indexOf(c) === 0; $('#move-down').disabled = project.chapters.indexOf(c) === project.chapters.length - 1;
}

function adaptWritingView(c) {
  if (writingViews.prepare(project, c, editorMemory.current().operationBytes)) {
    toast(manuscriptUiText('Für die Bearbeitung wird ein kleinerer Ausschnitt angezeigt. Das gesamte Projekt ist geöffnet.',
      'A smaller writing view is active. The entire project is open.'));
  }
}

function loadChapter(id, sceneId) {
  currentOutlineLocation = undefined;
  ++findRevealGeneration;
  searchHighlighter.clearSearch();searchHighlighter.clearFinding();
  activeSceneRecheck.invalidate();languageClient.abortInline();
  if (!project.chapters.length) { activeChapter = undefined; showView('board'); return; }
  activeChapter = id || project.chapters[0].id;
  if (project.writingMode === 'book' && activeChapter === redundantOpeningChapterId(project.chapters)) {
    activeChapter = project.chapters[1].id;
  }
  const c = chapter(); if (!c) { activeChapter = project.chapters[0].id; return loadChapter(activeChapter); }
  if (!c.scenes?.length) { c.scenes=[{...structuredClone(c),id:c.id+'-scene',title:'Szene 1'}]; delete c.scenes[0].scenes; }
  activeScene = c.scenes.some(s=>s.id===sceneId)?sceneId:(c.scenes.some(s=>s.id===activeScene)?activeScene:c.scenes[0].id);
  adaptWritingView(c);
  refreshChapterFields(c);
  renderManuscript(c);
  if (continuousBook && id) {
    const target = continuousBook.node(activeScene);
    const heading = target?.parentElement;
    (sceneId && sceneId !== c.scenes[0].id ? target : heading)?.scrollIntoView({block:'start'});
  }
  renderChapters(); refreshCounts(); refreshWorldLinks(); studio.sceneTools();
  savedSelection=undefined;if(!findBar.hidden)refreshFindMatches();editorToolbar?.schedule();editorViewport?.refresh();editorGuides?.refresh();annotations.refresh(true);pro?.tools();scheduleNavigation();activeSceneRecheck.request(project);
}

function ownerOfEditorNode(node) {
  const element = node?.nodeType === 1 ? node : node?.parentElement;
  const editor = $('#editor');
  if (!element || !editor.contains(element)) return {};
  const sceneRoot = element.closest('section[data-scene-id]');
  const chapterRoot = element.closest('.book-chapter[data-chapter-id]');
  return { chapterId: chapterRoot?.dataset.chapterId || activeChapter, sceneId: sceneRoot?.dataset.sceneId, sceneRoot };
}

function setMountedBookContext(chapterId, sceneId) {
  if (!chapterId || project?.writingMode !== 'book') return;
  const owner = project.chapters.find(item => item.id === chapterId);
  if (!owner) return;
  const nextScene = owner.scenes.find(item => item.id === (sceneId || activeScene)) || owner.scenes[0];
  if (chapterId === activeChapter && nextScene?.id === activeScene) return;
  activeChapter = chapterId;
  activeScene = nextScene?.id;
  refreshChapterFields(owner);
  refreshCounts();
  refreshWorldLinks();
  studio.sceneTools();
  pro?.tools();
  activeSceneRecheck.request(project);
}

function jumpToOutlineHeading({chapterId, sceneId, blockIndex, level, label, element}) {
  const editor = $('#editor'), owner = project;
  if (continuousBook) {
    const node=continuousBook.ensureScene(chapterId,sceneId);
    if (!node) return false;
    if (Number.isInteger(blockIndex)) {
      const scene=P.findScene(owner,sceneId)?.scene;
      element=mountedOutlineHeading(scene,node,blockIndex);
    } else element=node.parentElement.querySelector(':scope > .book-chapter-title');
  }
  const chapterTitle = element?.matches('.book-chapter-title');
  const isLiveTarget = () => {
    if (currentView !== 'manuscript' || project !== owner || owner?.writingMode !== 'book' || !editor.contains(element)) return false;
    const location = ownerOfEditorNode(element);
    if (location.chapterId !== chapterId) return false;
    const scene = owner.chapters.find(chapter => chapter.id === chapterId)?.scenes.find(item => item.id === sceneId);
    return !!scene && (chapterTitle || (location.sceneId === sceneId &&
      matchesLiveOutlineHeading(scene, {sceneId, blockIndex, level, label, element})));
  };
  if (!isLiveTarget()) return false;
  if (chapterTitle && !element.firstChild) element.append(document.createElement('br'));
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let first = walker.nextNode();
  while (first && !first.data.trim()) first = walker.nextNode();
  const caret = document.createRange();
  caret.setStart(first || element, 0);
  caret.collapse(true);
  const probe = caret.cloneRange();
  if (first) probe.setEnd(first, first.data.codePointAt(0) > 0xffff ? 2 : 1);
  else probe.selectNodeContents(element);
  const isCurrent = beginEditorNavigation();
  ++findRevealGeneration;
  (chapterTitle ? element : editor).focus({preventScroll:true});
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(caret);
  setMountedBookContext(chapterId, sceneId);
  editorSelection();
  workspacePaneControls?.closeNavigationDrawer();
  revealManuscriptRange(probe, () => isCurrent() && isLiveTarget());
  let key = outlineHistoryKeys.get(element);
  if (!key) {
    key = uid();
    outlineHistoryKeys.set(element, key);
  }
  currentOutlineLocation = key;
  outlineHistoryTargets.delete(key);
  outlineHistoryTargets.set(key, {element:new WeakRef(element),chapterId,sceneId,blockIndex,level,label});
  while (outlineHistoryTargets.size > workspaceHistory.limit)
    outlineHistoryTargets.delete(outlineHistoryTargets.keys().next().value);
  scheduleNavigation();
  return true;
}

function changeWritingMode(mode) {
  if (!project || editorComposing || mode === project.writingMode || !['book','chapter','scenes'].includes(mode)) return false;
  if (mode !== 'book' && writingView(project, chapter(), mode, editorMemory.current().operationBytes) !== mode) {
    toast(manuscriptUiText('Diese Ansicht lässt sich derzeit nicht vollständig anzeigen. Wähle eine kleinere Schreibansicht.',
      'This view cannot currently be displayed in full. Choose a smaller writing view.'));
    return false;
  }
  const editor = $('#editor'), selection = window.getSelection();
  const live = selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode);
  const range = live ? selection.getRangeAt(0) : savedSelection;
  let titleSelection = document.activeElement === chapterTitleField ? chapterTitleSelection() : pendingTitleSelection;
  pendingTitleSelection = undefined;
  let location, offsets;
  if (!titleSelection && range && editor.contains(range.startContainer) && editor.contains(range.endContainer)) {
    const backwards = live
      ? selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset && !range.collapsed
      : savedSelectionBackwards;
    const focusNode = backwards ? range.startContainer : range.endContainer;
    const focusOffset = backwards ? range.startOffset : range.endOffset;
    location = ownerOfEditorNode(focusNode);
    const root = project.writingMode === 'scenes' ? editor : location.sceneRoot;
    const title = (focusNode.nodeType === 1 ? focusNode : focusNode.parentElement)?.closest('.book-chapter-title');
    if (title && title.contains(range.startContainer) && title.contains(range.endContainer)) {
      const prefix = document.createRange();
      prefix.selectNodeContents(title);
      prefix.setEnd(range.startContainer, range.startOffset);
      const start = prefix.toString().length;
      prefix.setEnd(range.endContainer, range.endOffset);
      titleSelection = {chapterId:location.chapterId,start,end:prefix.toString().length,backwards};
    } else if (root?.contains(focusNode)) {
      const mapping = editorMapping(root);
      const bothInScene = root.contains(range.startContainer) && root.contains(range.endContainer);
      const start = bothInScene ? mapping.position(range.startContainer, range.startOffset) : mapping.position(focusNode, focusOffset);
      const end = bothInScene ? mapping.position(range.endContainer, range.endOffset) : start;
      if (Number.isInteger(start) && Number.isInteger(end)) offsets = {start, end, backwards: bothInScene && backwards};
    }
  }
  const isCurrent = beginEditorNavigation();
  const owner = project;
  writingViews.select(project, mode);
  changed('operation', undefined, {keys:['core:writingMode']});
  loadChapter(titleSelection?.chapterId || location?.chapterId || activeChapter, location?.sceneId || activeScene);
  if (titleSelection && mode !== 'book') {
    chapterTitleField.focus({preventScroll:true});
    chapterTitleField.setSelectionRange(titleSelection.start,titleSelection.end,titleSelection.backwards?'backward':'forward');
    return true;
  }
  if (titleSelection) {
    const title = $('#editor .book-chapter[data-chapter-id="'+CSS.escape(activeChapter)+'"] > .book-chapter-title');
    const text = title?.firstChild;
    if (text?.nodeType === 3) {
      const start = Math.min(text.length,titleSelection.start), end = Math.min(text.length,titleSelection.end);
      title.focus({preventScroll:true});
      selection.setBaseAndExtent(text,titleSelection.backwards?end:start,text,titleSelection.backwards?start:end);
      editorSelection();
      return true;
    }
  }
  const root = mode === 'scenes' ? editor : [...editor.querySelectorAll('section[data-scene-id]')].find(node => node.dataset.sceneId === activeScene);
  const restored = offsets && root && editorMapping(root).range(offsets.start, offsets.end);
  if (restored) {
    editor.focus({preventScroll:true});
    if (offsets.backwards) selection.setBaseAndExtent(restored.endContainer, restored.endOffset, restored.startContainer, restored.startOffset);
    else {
      selection.removeAllRanges();
      selection.addRange(restored);
    }
    editorSelection();
    revealManuscriptRange(restored, () => project === owner && owner.writingMode === mode && isCurrent() && editor.contains(restored.startContainer));
  } else $('#writing-mode')?.focus({preventScroll:true});
  return true;
}

function showView(view) {
  if (currentView === 'manuscript' && view !== currentView) writingPosition.flush();
  if (!project) return;
  if (view === 'manuscript' && !chapter()) view = 'board';
  if(view!==currentView)++findRevealGeneration;
  if(view!=='manuscript') {
    editorOptimization.unbind('view-hidden');
    if (!findBar.hidden) closeFind({restore:false});
  }
  currentView = view;
  currentWorldId=undefined;
  annotations.close();
  editorToolbar?.schedule();
  for (const section of document.querySelectorAll('#workspace > .view')) {section.hidden=section.id!==view+'-view';section.inert=section.hidden;}
  const tools = $('.editor-toolbar');
  tools.hidden = tools.inert = view !== 'manuscript';
  $('#view-label').hidden = view === 'manuscript';
  if ($('#manuscript-outline-list').hidden === (view === 'manuscript' && project.writingMode === 'book'))
    renderChapters();
  editorViewport?.refresh();
  if(view==='manuscript')editorOptimization.bind();
  for (const button of document.querySelectorAll('[data-view]')) {
    const current = button.dataset.view === view;
    button.classList.toggle('active', current);
    if (button.closest('#mainnav')) {
      if (current) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }
  $('#view-label').textContent = { manuscript: 'Manuskript', board: 'Kapitelübersicht', notes: 'Notizen', world: 'Weltbau',timeline:'Timeline',relationships:'Beziehungen',research:'Recherche',trash:'Papierkorb',corkboard:'Corkboard',outliner:'Outliner',collections:'Collections',statistics:'Statistiken',series:'Serie' }[view]||view;
  $('#focus-button').hidden = view !== 'manuscript';
  $('#inspector-toggle').hidden = view !== 'manuscript';
  if (view !== 'manuscript') setFocusMode(false);
  if(view==='manuscript'&&project.writingMode==='book')refreshBookChapterEstimates();else if(view!=='manuscript')disconnectBookChapterSizeTracking();
  if(view==='manuscript')pro?.paint();
  studio.render(view);visualPlanning?.render(view);if(view==='series')seriesUI?.render().catch(e=>toast(e.message));pro?.render(view); if (view === 'board') renderBoard(); if (view === 'notes') renderNotes(); if (view === 'world') renderWorld();
  workspacePaneControls?.closeNavigationDrawer();scheduleNavigation();
  if(view==='manuscript')activeSceneRecheck.request(project);else{activeSceneRecheck.invalidate();languageClient.abortInline();}
}
function newChapter() {
  if (!project) return;
  const c = { id: uid(), title: `Kapitel ${project.chapters.length + 1}`, status: 'idea', synopsis: '', notes: '', include: true, blocks: [{ runs: [{ text: '' }] }] };
  c.scenes=[{...structuredClone(c),id:uid(),title:'Szene 1',tags:'',pov:'',place:'',storyline:''}]; project.chapters.push(c); changed(); loadChapter(c.id); showView('manuscript'); $('#chapter-title').focus(); $('#chapter-title').select();
}
function empty(container, symbol, title, copy) {
  const n = el('div', 'empty-state'); n.append(el('div', 'empty-symbol', symbol), el('h2', '', title), el('p', '', copy)); container.append(n);
}
function renderBoard() {
  const container = $('#board-cards'); container.replaceChildren();
  if (!project.chapters.length) return empty(container, '▤', 'Dein erstes Kapitel wartet.', 'Füge ein Kapitel hinzu und beginne deine Geschichte.');
  mountWindow(container, project.chapters.map((c,index)=>({id:c.id,c,index})), ({c,index}) => {
    const b = el('button', 'card'); b.dataset.chapter = c.id;
    const bottom = el('div', 'card-bottom'); const badge = el('span', 'status-badge', statuses[c.status]); badge.dataset.status = c.status;
    const scenes=el('div','board-scenes');mountWindow(scenes,c.scenes||[],scene=>el('p','user-content',`${scene.title} · ${scene.synopsis||'—'}`),{maxHeight:180,estimateHeight:44});
    bottom.append(badge, el('span', '', `${fmt(chapterWords(c))} Wörter${c.include ? '' : ' · Nicht im Export'}`));
    b.append(el('div', 'card-kicker', `KAPITEL ${String(index + 1).padStart(2, '0')}`), el('h2', '', c.title || 'Unbenannt'), el('p', '', c.synopsis || 'Noch keine Zusammenfassung.'), scenes, bottom);
    b.draggable = true;
    b.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; });
    b.addEventListener('dragover', e => e.preventDefault());
    b.addEventListener('drop', e => {
      e.preventDefault(); const from = project.chapters.findIndex(x => x.id === e.dataTransfer.getData('text/plain'));
      if (from < 0 || from === index) return;
      project.chapters.splice(index, 0, project.chapters.splice(from, 1)[0]); changed(); loadChapter(activeChapter); renderBoard();
    }); return b;
  },{mode:'grid',estimateHeight:300,columnMinWidth:260,scrollElement:container});
}
function renderNotes() {
  scrappedPanel?.refresh();
  if (currentView === 'manuscript') studio.refreshSplitReference();
  const container = $('#notes-cards'); container.replaceChildren();
  if (!project.notes.length) return empty(container, '✧', 'Halte den nächsten Gedanken fest.', 'Eine Dialogidee, ein Fundstück aus der Recherche oder ein möglicher Wendepunkt.');
  mountWindow(container,project.notes,n=>{const b=el('button','card user-content');b.append(el('div','card-kicker','NOTIZ'),el('h2','',n.title||'Unbenannt'),el('p','',n.content.slice(0,220)||'Noch kein Text.'));b.onclick=()=>editNote(n.id);return b;},{mode:'grid',estimateHeight:190,columnMinWidth:250,scrollElement:container});
}
function renderWorld() {
  if (currentView === 'manuscript') studio.refreshSplitReference();
  const container = $('#world-cards'); container.replaceChildren();
  const entries = effectiveWorld().filter(w => category === 'all' || category === w.category);
  if (!entries.length) return empty(container, '◇', 'Gib deiner Welt Gestalt.', 'Lege Figuren, Orte, Gruppen, Regeln oder Ereignisse an und verknüpfe sie mit Kapiteln.');
  mountWindow(container,entries,w=>{const b=el('button','card user-content');b.append(el('div','card-kicker',categories[w.category].toUpperCase()),el('h2','',w.title||'Unbenannt'),el('p','',w.summary||w.details?.slice(0,160)||'Noch keine Beschreibung.'));if(w.tags)b.append(el('div','card-tags',w.tags));b.onclick=()=>editWorld(w.id);return b;},{mode:'grid',estimateHeight:190,columnMinWidth:250,scrollElement:container});
}
function moveChapter(direction) {
  const i = project.chapters.findIndex(c => c.id === activeChapter), to = i + direction;
  if (i < 0 || to < 0 || to >= project.chapters.length) return;
  [project.chapters[i], project.chapters[to]] = [project.chapters[to], project.chapters[i]]; changed(); loadChapter(activeChapter);
}
function openModal(title,{modeless=false}={}) {
  detachReviewPanel($('#modal'));
  currentWorldId=undefined;
  annotations.close();
  if ($('#modal').open) {if(recoveryFormRegistration){void persistRecoveryForm(recoveryFormRegistration,{flush:true});recoveryFormRegistration=null;}if(modalCancel){modalCancel();modalCancel=undefined;} $('#modal').close();}
  delete $('#modal').dataset.searchSwitch;
  modalDirty = false; const helpTitles=[['Satz & Abstände','paragraphs'],['Dein Roman','layout'],['Notiz bearbeiten','notes'],['Neue Notiz','notes'],['Welteintrag bearbeiten','world'],['Neuer Welteintrag','world'],['In deinem Roman suchen','search'],['Dein Projekt sichern','backups'],['Deine Wörterbücher','dictionaries'],['Sprache & Prüfung','language-engine'],['Deinen Text prüfen','language-rules'],['Neues Projekt','create'],['Optionen','language'],['Kommentar','comments']];$('#modal').dataset.helpTopic=helpTitles.find(([key])=>t(key)===title)?.[1]||''; $('#modal-title').textContent = title; $('#modal-body').replaceChildren();if(modeless)$('#modal').show();else $('#modal').showModal();return $('#modal-body');
}
async function closeModal() {
  if ($('#modal').dataset.searchSwitch) return;
  const recoveryForm=recoveryFormRegistration;
  if(modalCancel){const cancel=modalCancel;await persistRecoveryForm(recoveryForm,{flush:true});const allowed=await cancel();if(allowed===false){modalCancel=cancel;return;}modalCancel=undefined;modalDirty=false;$('#modal').close();if(recoveryFormRegistration===recoveryForm)recoveryFormRegistration=null;return;}
  if (modalDirty && !confirm('Ungespeicherte Änderungen in diesem Fenster verwerfen?')) return;
  await persistRecoveryForm(recoveryForm,{flush:true});modalDirty = false; currentWorldId=undefined; $('#modal').close();if(recoveryFormRegistration===recoveryForm)recoveryFormRegistration=null;scheduleNavigation();
}
function field(form, label, tag = 'input', value = '', options) {
  const l = el('label'), caption = el('span', '', label), control = el(tag);
  caption.id = 'field-label-' + uid();
  control.setAttribute('aria-labelledby', caption.id);
  l.append(caption);
  if (tag === 'select') for (const [key, text] of Object.entries(options)) { const o = el('option', '', text); o.value = key; control.append(o); }
  if (tag === 'input') control.type = 'text';
  control.value = value; control.addEventListener('input', () => modalDirty = true); l.append(control); form.append(l); return control;
}
function formActions(form, onSave, onDelete) {
  if(recoveryFormRegistration?.form!==form){
    const label=$('#modal-title')?.textContent||t('Formularentwurf','Form draft');
    registerRecoveryForm(form,{kind:form.dataset.recoveryKind||'modal-form',label,targetId:form.dataset.recoveryTargetId||project?.id||null,fields:()=>recoveryFormFields(form)});
  }
  const row = el('div', 'modal-actions');
  if (onDelete) { const b = el('button', 'danger-text', 'Löschen'); b.type = 'button'; b.addEventListener('click', async()=>{const recoveryForm=recoveryFormRegistration?.form===form?recoveryFormRegistration:null,recoveryJournalForForm=recoveryForm?recoveryJournal:null,submission={registration:recoveryForm,journal:recoveryJournalForForm,form,recoveryId:recoveryIdForForm(recoveryForm,recoveryJournalForForm)};try{await persistRecoveryForm(recoveryForm,{flush:true});const result=await onDelete();if(recoveryForm&&result!==false&&(!form.isConnected||!$('#modal').open))await clearSubmittedRecoveryForm(submission);}catch(error){toast(error.message);}}); row.append(b); }
  const cancel = el('button', 'quiet-button', 'Abbrechen'); cancel.type = 'button'; cancel.addEventListener('click', closeModal);
  const saveButton = el('button', 'primary-button', 'Speichern'); saveButton.type = 'submit';
  row.append(cancel, saveButton); form.append(row); form.addEventListener('submit', async e => {
    e.preventDefault();if(recoveryFormSubmission){toast(t('Ein anderes Formular wird noch gespeichert. Bitte versuche es danach erneut.','Another form is still saving. Please try again once it finishes.'));return;}
    const recoveryForm=recoveryFormRegistration?.form===form?recoveryFormRegistration:null,submission={registration:recoveryForm,journal:recoveryJournal,form};recoveryFormSubmission=submission;submission.recoveryId=recoveryIdForForm(recoveryForm,recoveryJournal);
    try{
      await persistRecoveryForm(recoveryForm,{flush:true});const result=await onSave();
      if(recoveryForm&&result!==false&&(!$('#modal').open||!form.isConnected))await clearSubmittedRecoveryForm(submission);
    }catch(error){toast(error.message);}
    finally{if(submission.journal&&submission.journal!==recoveryJournal)submission.journal.dispose();if(recoveryFormSubmission===submission)recoveryFormSubmission=null;}
  });
}
function confirmModularStorage() {
  return confirm(manuscriptUiText(
    'Dieses Buch auf modulare Speicherung umstellen? Draftbound sichert zuerst den letzten gespeicherten Stand. Ältere Versionen können das neue Format nicht öffnen. Kopiere künftig immer den ganzen Projektordner oder erstelle ein Projektarchiv.',
    'Switch this book to modular storage? Draftbound first backs up the last saved version. Older versions cannot open the new format. Always copy the entire project folder or create a project archive.'));
}

function storageSettings(form) {
  const size = Number.isFinite(storedProjectBytes) ? (storedProjectBytes / 1048576).toFixed(1) : null;
  const modular = projectStorage.mode === 'modular';
  const label = modular ? manuscriptUiText('Modulare Speicherung', 'Modular storage')
    : manuscriptUiText('Einzeldatei', 'Single file');
  const summary = el('p', 'helper', label + (size ? ' · ' + (uiLanguage() === 'en' ? size : size.replace('.', ',')) + ' MiB' : ''));
  summary.id = 'project-storage-summary';
  form.append(summary);
  if (modular) {
    form.append(el('p', 'helper', manuscriptUiText('Zum Übertragen das ganze Projektverzeichnis kopieren oder ein Projektarchiv erstellen.',
      'To transfer this book, copy the entire project folder or create a project archive.')));
    return null;
  }
  const option = el('label', 'project-storage-option');
  const input = el('input');
  input.id = 'project-modular';
  input.type = 'checkbox';
  input.checked = projectStorage.requested;
  option.append(input, manuscriptUiText(' Modular speichern', ' Use modular storage'));
  form.append(option, el('p', 'helper', manuscriptUiText(
    'Für Bücher über 48 MiB. Draftbound legt vor der Umstellung eine Sicherung an. Ältere Versionen können das neue Format nicht öffnen.',
    'For books over 48 MiB. Draftbound backs up the book before switching. Older versions cannot open this format.')));
  return input;
}

function settings() {
  if (!project) return;
  const owner=project;
  const body = openModal('Dein Roman'), form = el('form', 'modal-form'); body.append(form);
  $('#modal').dataset.helpTopic='layout';
  const title = field(form, 'Romantitel', 'input', project.title); title.required = true; title.maxLength = 500; title.pattern = '.*\\S.*';
  const author = field(form, 'Autor / Pseudonym', 'input', project.author); author.maxLength = 500;
  const goal = field(form, 'Wortziel', 'input', project.goal); goal.type = 'number'; goal.min = 0; goal.max = 10000000; goal.step = 1;
  const language = field(form, t('Bevorzugte Variante','Preferred variety'), 'select', project.language, { 'de-AT': 'Deutsch (Österreich)', 'de-DE': 'Deutsch (Deutschland)', 'de-CH': 'Deutsch (Schweiz)', en: 'Englisch' });
  const trim = layoutFields(form,field,project.trim);
  const font = field(form, t('Manuskript-Standardschrift'), 'select', project.font, Object.fromEntries([...$('#font-family').options].filter(o=>o.value).map(o => [o.value, o.value])));
  form.append(el('p', 'helper', 'Die Sprachprüfung prüft dein Manuskript lokal mit dem gewählten Wörterbuch. Figuren- und Ortsnamen werden automatisch akzeptiert. Das Dokumentlayout gilt für den Editor und als Vorgabe beim DOCX-/PDF-Export.'));
  const storageChoice = storageSettings(form);
  registerRecoveryForm(form,{kind:'project-settings',label:t('Romaneinstellungen','Project settings'),targetId:owner.id,fields:()=>({title:title.value,author:author.value,goal:goal.value,language:language.value,trim:JSON.stringify(trim.value()),font:font.value})});
  formActions(form, async () => { if(project!==owner)return;
    const convert = storageChoice?.checked && projectStorage.mode !== 'modular';
    if (convert && !projectStorage.requested && !confirmModularStorage()) return false;
    if (storageChoice && projectStorage.mode !== 'modular') projectStorage.requested = convert;
    const next={title:title.value.trim(),author:author.value.trim(),goal:Number(goal.value),language:language.value,trim:trim.value(),font:font.value};const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),forceGermanFantasy=next.language!=='en'&&owner.languageSettings?.fantasyLexicon!==true;if(!convert&&Object.keys(next).every(key=>same(owner[key],next[key]))&&!forceGermanFantasy){modalDirty=false;$('#modal').close();return;}Object.assign(owner,next);if(next.language!=='en')owner.languageSettings.fantasyLexicon=true;changed('operation',undefined,{keys:['core:title','core:author','core:goal','core:language','core:trim','core:font','core:languageSettings']});modalDirty = false; $('#modal').close();await new Promise(requestAnimationFrame);if(project!==owner)return;refreshProject({refreshNavigation:false}); annotations.refresh(true);scheduleLanguageRecheck(owner); });
}
function editNote(id, { onSaved, initialTitle = '', initialContent = '', idea = false } = {}) {
  const owner = project, session = sessionId, tr = manuscriptUiText;
  if (!owner) return;
  const note = owner.notes.find(n => n.id === id);
  const stale = () => tr('Die Notiz oder das Projekt hat sich geändert. Öffne die Notiz erneut.',
    'The note or project changed. Open the note again.');
  if (id !== undefined && !note) { toast(stale()); return; }
  const label = idea ? note ? tr('Idee bearbeiten','Edit idea') : tr('Neue Idee','New idea') :
    note ? tr('Notiz bearbeiten','Edit note') : tr('Neue Notiz','New note');
  const body = openModal(label), form = el('form', 'modal-form'); body.append(form);
  if (initialContent) form.append(el('p','helper',tr(
    'Du bearbeitest eine Kopie als Projektnotiz. Das Original behält seine Formatierung.',
    'You are editing a plain-text copy as a project note. The original keeps its formatting.')));
  const title = field(form, tr('Titel','Title'), 'input', note?.title ?? initialTitle);
  title.required = true; title.maxLength = 500;
  const content = field(form, idea ? tr('Deine Idee','Your idea') : tr('Deine Notiz','Your note'), 'textarea', note?.content ?? initialContent);
  content.rows = 12; content.maxLength = 1000000; content.spellcheck = true; content.lang = owner.language;
  const current = () => project === owner && session === sessionId && form.isConnected && $('#modal').open &&
    owner.notes.find(item => item.id === targetId) === note;
  const references=el('div','inline-references');form.append(references);const refPreview=el('p','helper user-content');form.append(refPreview);
  let referenceTimer,referenceEpoch=0;
  const drawRefs=()=>{clearTimeout(referenceTimer);const epoch=++referenceEpoch;referenceTimer=setTimeout(async()=>{if(!current())return;const entries=[...effectiveWorld(),...project.chapters.map(c=>({id:c.id,title:c.title,aliases:'',summary:c.synopsis,appearance:'',details:c.notes}))];try{const result=await background.run('annotations',{text:content.value,project:{language:project.language,world:entries.map(w=>({id:w.id,title:w.title,aliases:w.aliases}))}});if(epoch!==referenceEpoch||!current())return;const ids=new Set(result.mentionedIds);references.replaceChildren();for(const item of entries.filter(e=>ids.has(e.id))){const b=el('button','quiet-button','↗ '+item.title);b.type='button';b.addEventListener('click',()=>{refPreview.textContent=[item.title,item.summary,item.appearance,item.details].filter(Boolean).join('\n\n');});references.append(b);}}catch(e){if(epoch===referenceEpoch&&current())refPreview.textContent=e.message;}},300);};content.addEventListener('input',drawRefs);drawRefs();
  const warning = el('p','helper note-feedback');
  warning.setAttribute('role','alert');
  warning.hidden = true;
  form.append(warning);
  const report = message => {
    if (!form.isConnected || !$('#modal').open) return;
    warning.textContent = message;
    warning.hidden = false;
    warning.scrollIntoView({block:'nearest'});
  };
  form.addEventListener('input',()=>{warning.hidden=true;});
  const targetId=note?.id||uid();
  const registration = registerRecoveryForm(form,{kind:'note',label:note?t('Notiz bearbeiten','Edit note'):t('Neue Notiz','New note'),targetId,fields:()=>({title:title.value,content:content.value})});
  const recoveryInfo = el('p','helper',tr('Der Entwurf ist zu groß für die automatische Wiederherstellung. Speichere die Notiz vor dem Schließen.',
    'This draft exceeds automatic recovery capacity. Save the note before closing.'));
  recoveryInfo.setAttribute('role','status');
  form.append(recoveryInfo);
  const checkDraft = () => {
    recoveryInfo.hidden = (content.value.length < 149000 && title.value.length <= 500) || !!makeRecoveryFormDraft(registration);
  };
  checkDraft();
  let draftTimer;
  form.addEventListener('input',()=>{
    clearTimeout(draftTimer);
    draftTimer=setTimeout(()=>{if (current()) checkDraft();},300);
  });
  async function publish(notes) {
    if (notes !== owner.notes) {
      const previous = owner.notes, submittedTitle = title.value, submittedText = content.value;
      if (!await fitsProjectSave(owner,{...owner,notes},report)) return false;
      if (!current() || owner.notes !== previous || title.value !== submittedTitle || content.value !== submittedText) {
        report(stale());
        return false;
      }
      owner.notes = notes;
      changed('operation',undefined,{keys:['core:notes']});
      renderNotes();
    }
    clearTimeout(draftTimer);
    clearTimeout(referenceTimer);
    modalDirty = false;
    $('#modal').close();
    return true;
  }
  formActions(form, async () => {
    if (!current()) { report(stale()); return false; }
    const result = buildNoteUpdate(owner.notes,note,targetId,title.value,content.value);
    if (result.error) {
      const messages = {
        stale: stale(),
        title: tr('Gib einen Titel mit bis zu 500 Zeichen ein.','Enter a title of up to 500 characters.'),
        content: tr('Eine Notiz darf bis zu 1.000.000 Zeichen enthalten.','A note can contain up to 1,000,000 characters.'),
        full: tr('Das Projekt enthält bereits 10.000 Notizen.','This project already has 10,000 notes.'),
      };
      report(messages[result.error]);
      return false;
    }
    if (!await publish(result.notes)) return false;
    onSaved?.({ owner: 'book', kind: 'note', id: targetId });
    return true;
  }, note ? () => {
    if (!current()) { report(stale()); return false; }
    const count = ideaPinCount(owner.workspace?.corkboard,id);
    const warning = count ? '\n' + tr('Karten ohne Quelle nach dem Löschen','Cards without a source after deletion') + ' · ' + count : '';
    if (!confirm(tr('Diese Projektnotiz und damit die Idee löschen?','Delete this project note and its idea?') + warning)) return false;
    return current() && publish(owner.notes.filter(item => item.id !== id));
  } : undefined);
  return {title, content};
}
function editWorld(id, { suggestedName, seriesSource, onSaved } = {}) {
  if (!project) return;
  const owner=project,ownerBible=seriesBible,entry = effectiveWorld().find(w => w.id === id && (seriesSource === undefined || (w.scope === 'series') === seriesSource));
  const body = openModal(entry ? 'Welteintrag bearbeiten' : 'Neuer Welteintrag'), form = el('form', 'modal-form'); body.append(form);
  currentWorldId=entry?.id;scheduleNavigation();
  const scope=seriesBible?field(form,t('Gültigkeit'),'select',entry?.scope||'book',{book:t('Nur dieses Buch'),series:t('Gemeinsame Serienbibel')}):null;
  const hasBookOverride=entry?.scope==='series'&&Object.hasOwn(project.series?.overrides||{},entry.id);
  const override=entry?.scope==='series'?field(form,t('Änderungen nur für dieses Buch'),'select',hasBookOverride?'true':'false',{false:t('Gemeinsame Daten bearbeiten'),true:t('Buchspezifische Abweichung')}):null;
  const title = field(form, 'Name', 'input', entry?.title || ''); title.required = true; title.maxLength = 500;
  const aliases = field(form, 'Aliasnamen & Spitznamen (mit Komma trennen)', 'input', entry?.aliases || ''); aliases.maxLength = 4000; aliases.placeholder = t('Aragorn, Streicher, Elessar');
  const type = field(form, 'Kategorie', 'select', entry?.category || (suggestedName ? 'character' : category !== 'all' ? category : 'character'), categories);
  const examples=()=>{title.placeholder=type.value==='place'?t('Bruchtal'):'Aragorn';aliases.placeholder=type.value==='place'?t('Imladris, Bruchtal'):t('Aragorn, Streicher, Elessar');};type.addEventListener('change',examples);examples();
  const autoKind=value=>({character:'name',place:'place',group:'people',lore:'noun',event:'noun'}[value]||'noun');
  const kind=field(form,t('Wortart','Word type'),'select',suggestedName?'name':entry?.kind||autoKind(type.value),{
    name:t('Name','Name'),place:t('Ort','Place'),people:t('Volk','People'),noun:t('Nomen','Noun'),adjective:t('Adjektiv','Adjective'),verb:t('Verb','Verb')
  });
  let kindTouched=Boolean(entry?.kind)||Boolean(suggestedName);kind.addEventListener('change',()=>{kindTouched=true;});
  type.addEventListener('change',()=>{if(!kindTouched)kind.value=autoKind(type.value);});
  const plural=field(form,t('Pluralform (optional)','Plural (optional)'),'input',entry?.plural||'');plural.maxLength=100;
  const forms=field(form,t('Weitere Wortformen (eine pro Zeile, optional)','Additional word forms (one per line, optional)'),'textarea',(entry?.forms||[]).join('\n'));forms.rows=4;forms.maxLength=10099;
  const summary = field(form, 'Kurzbeschreibung', 'input', entry?.summary || ''); summary.maxLength = 10000;
  const appearance = field(form, 'Aussehen, Kleidung & Besonderheiten', 'textarea', entry?.appearance || ''); appearance.rows = 4; appearance.maxLength = 30000; appearance.placeholder = 'Zum Beispiel: grüner Mantel, silberne Brosche, Narbe am linken Auge …'; appearance.style.minHeight = '100px';
  const age=field(form,'Alter','input',entry?.age||'');age.maxLength=500;const role=field(form,'Rolle','input',entry?.role||'');role.maxLength=2000;const traits=field(form,'Eigenschaften','textarea',entry?.traits||'');traits.maxLength=30000;
  const details = field(form, 'Details, Hintergrund & Entwicklung', 'textarea', entry?.details || ''); details.rows = 10; details.maxLength = 1000000; details.spellcheck = true; details.lang = project.language;
  const tags = field(form, 'Schlagwörter (mit Komma trennen)', 'input', entry?.tags || ''); tags.maxLength = 2000;
  form.append(el('div', 'helper', 'Mit Kapiteln verknüpfen'));
  const links = el('div', 'link-checkboxes');
  for (const c of project.chapters) { const l = el('label'), check = el('input'); check.type = 'checkbox'; check.value = c.id; check.checked = entry?.links.includes(c.id) || false; check.addEventListener('change', () => modalDirty = true); l.append(check, document.createTextNode(c.title || 'Unbenannt')); links.append(l); } form.append(links);
  const targetId=entry?.id||uid();
  const buildData=()=>{const explicitForms=forms.value.split(/\r?\n/u).filter(value=>value.length>0);if(explicitForms.length>100||explicitForms.some(value=>value.length>100))throw Error(t('Maximal 100 Wortformen mit je 100 Zeichen.','Use at most 100 word forms, each up to 100 characters.'));const data={age:age.value,role:role.value,traits:traits.value,id:targetId,title:title.value.trim()||suggestedName||'',aliases:aliases.value,appearance:appearance.value,category:type.value,kind:kind.value,summary:summary.value,details:details.value,tags:tags.value,links:[...links.querySelectorAll('input:checked')].map(i=>i.value)};if(plural.value.length)data.plural=plural.value;if(explicitForms.length)data.forms=explicitForms;data.scope=scope?.value||'book';return data;};
  registerRecoveryForm(form,{kind:'world-entry',label:entry?t('Welteintrag bearbeiten','Edit world entry'):t('Neuer Welteintrag','New world entry'),targetId,fields:()=>({scope:scope?.value||'book',override:override?.value||'false',title:title.value,aliases:aliases.value,category:type.value,kind:kind.value,plural:plural.value,forms:forms.value,summary:summary.value,appearance:appearance.value,age:age.value,role:role.value,traits:traits.value,details:details.value,tags:tags.value,links:JSON.stringify([...links.querySelectorAll('input:checked')].map(i=>i.value))}),onDraft:()=>{if(!ownerBible||owner!==project||override?.value==='true')return;const data=buildData();if(data.scope==='series'||entry?.scope==='series'){const world=ownerBible.world.filter(w=>w.id!==data.id);if(data.scope==='series')world.push(data);noteSeriesDraft(ownerBible,world,ownerBible.relationships,owner);}}});
  formActions(form, async () => {
    if(owner!==project||ownerBible!==seriesBible)throw Error(t('Das Projekt oder die Serie wurde gewechselt.','The project or series changed.'));
    const data=buildData();
    if(override?.value==='true') {project.series.overrides[data.id]={age:data.age,role:data.role,traits:data.traits,appearance:data.appearance,summary:data.summary,details:data.details,kind:data.kind,...(data.plural===undefined?{}:{plural:data.plural}),...(data.forms===undefined?{}:{forms:data.forms})};}
    else if(data.scope==='series'||entry?.scope==='series'){
      const world=ownerBible.world.filter(w=>w.id!==data.id);if(data.scope==='series')world.push(data);
      await saveSeries(world,ownerBible.relationships,ownerBible,owner);if(owner!==project||ownerBible.id!==seriesBible?.id)throw Error(t('Das Projekt oder die Serie wurde gewechselt.','The project or series changed.'));project.world=project.world.filter(w=>w.id!==data.id);if(data.scope==='book')project.world.push(data);delete project.series.overrides[data.id];
    } else {const stored=project.world.find(w=>w.id===data.id);if(stored){Object.assign(stored,data);if(data.plural===undefined)delete stored.plural;if(data.forms===undefined)delete stored.forms;}else project.world.push(data);}
    changed('operation',undefined,{keys:['core:world','core:series']}); renderWorld(); refreshWorldLinks(); annotations.refresh(true);
    onSaved?.(data.scope === 'series' ? { owner: 'series', kind: 'world', seriesId: ownerBible.id, id: targetId } : { owner: 'book', kind: 'world', id: targetId });
    modalDirty = false; $('#modal').close();
  }, entry ? async () => { if (!confirm(t('Diesen Welteintrag löschen?','Delete this world entry?'))) return;if(owner!==project||ownerBible!==seriesBible)throw Error(t('Das Projekt oder die Serie wurde gewechselt.','The project or series changed.'));if(entry.scope==='series'){await saveSeries(ownerBible.world.filter(w=>w.id!==id),ownerBible.relationships.filter(r=>r.fromId!==id&&r.toId!==id),ownerBible,owner);if(owner!==project||ownerBible.id!==seriesBible?.id)throw Error(t('Das Projekt oder die Serie wurde gewechselt.','The project or series changed.'));}project.world = project.world.filter(w => w.id !== id); changed('operation',undefined,{keys:['core:world','core:series']}); renderWorld(); refreshWorldLinks(); annotations.refresh(true); modalDirty = false; $('#modal').close(); } : undefined);
  if(entry){pro?.backlinks(entry.id,body);seriesUI?.backlinks(entry.id,body).catch(e=>toast(e.message));}
  return {title, aliases, summary, appearance, age, role, traits, details, tags, plural, forms};
}
async function saveSeries(world,relationships,expectedBible=seriesBible,ownerProject=project){
  const journal=recoveryJournal,ownerRecoverySessionKey=recoverySessionKey,ownerProjectId=ownerProject?.id,ownerSessionId=sessionId;let recoverySeriesGeneration=0;
  if(journal&&ownerRecoverySessionKey&&ownerProject===project&&recoveryJournalOwner===ownerProject&&recoveryJournalSessionId===ownerSessionId){
    const before=journal.stats();recoverySeriesGeneration=noteSeriesDraft(expectedBible,world,relationships,ownerProject);await journal.flush();const after=journal.stats();
    if(journal!==recoveryJournal||recoverySessionKey!==ownerRecoverySessionKey||ownerProject!==project||ownerSessionId!==sessionId||expectedBible!==seriesBible
      ||recoverySeriesGenerations.get(expectedBible.id)!==recoverySeriesGeneration||after.pendingSeries>0||after.commits<=before.commits)recoverySeriesGeneration=0;
  }
  const updated=await window.writingDesktop.updateSeries({id:expectedBible.id,version:expectedBible.version,title:expectedBible.title,world,relationships,...(recoverySeriesGeneration?{recoverySeriesGeneration,recoveryProjectId:ownerProjectId,recoverySessionKey:ownerRecoverySessionKey}:{})});
  if(ownerProject!==project||expectedBible!==seriesBible)throw Error(t('Das Projekt oder die Serie wurde gewechselt.','The project or series changed.'));
  const{recoveryMarked,...savedBible}=updated;seriesBible=savedBible;
  if(recoverySeriesGeneration&&recoveryMarked===true)pruneSeriesRecoveryDrafts(expectedBible.id,recoverySeriesGeneration);
  if(recoverySeriesGeneration&&recoveryMarked===false)toast(t('Die Serienänderung ist gespeichert, aber das Wiederherstellungsjournal hat den gespeicherten Stand nicht bestätigt.','The series change was saved, but recovery could not confirm the saved state.'));
  if(journal&&recoverySeriesGeneration===0)toast(t('Die Serienänderung ist gespeichert; das Wiederherstellungsjournal konnte sie nicht bestätigen.','The series change was saved; recovery could not confirm it.'));
  seriesUI?.invalidate();pro?.rebuildIndex();
}
function openManuscriptSearchHit(hit) {
  if(hit.bookId!==project?.id)return;
  if(hit.sceneStartOffset!==undefined){
    return revealSceneLocation(hit,()=>toast(t('Die Fundstelle hat sich geändert. Bitte suche erneut.','The search match changed. Please search again.')));
  }
  loadChapter(hit.chapterId,hit.sceneId);
  showView('manuscript');
}
function focusSearchField(control, hit) {
  control?.focus({ preventScroll: true });
  if (typeof control?.setSelectionRange === 'function' &&
      control.value.slice(hit.start, hit.end) === hit.sourceExpected) control.setSelectionRange(hit.start, hit.end);
}
function matchesBookSearchHit(book, world, hit) {
  if (book?.id !== hit.bookId) return false;
  const source = readBookSearchField(book, hit, world);
  return typeof source === 'string' && source.slice(hit.start, hit.end) === hit.sourceExpected &&
    hasSearchGraphemeRange(source, hit.start, hit.end);
}
function revealBookSearchHit(hit) {
  if (hit.sceneStartOffset !== undefined) return openManuscriptSearchHit(hit);
  let fields;
  if (hit.sourceType === 'chapter' || hit.sourceType === 'scene') {
    loadChapter(hit.chapterId, hit.sceneId);
    showView('manuscript');
    fields = studio.metadata(hit.sourceType === 'chapter');
  } else if (hit.sourceType === 'world') fields = editWorld(hit.sourceId);
  else if (hit.sourceType === 'note') fields = editNote(hit.sourceId);
  else if (hit.sourceType === 'timeline') {
    showView('timeline');
    fields = visualPlanning.editTimeline(hit.sourceId);
  } else if (hit.sourceType === 'research') {
    showView('research');
    studio.revealResearch(hit.sourceId);
  }
  if (fields) focusSearchField(fields[hit.field], hit);
}
function searchLabel(de, en) {
  registerTranslation(de, en);
  return t(de);
}
const projectSearch = createProjectSearch({
  capture: () => ({project, sessionId, revision: generation, bible: seriesBible, chapterId: chapter()?.id, sceneId: scene()?.id}),
  openModal, closeModal, t: searchLabel,
  async refreshSeries(context, isCurrent) {
    const latest = await window.writingDesktop.getSeries(context.bible.id);
    if (!isCurrent()) return context;
    if (latest.id !== context.bible.id || latest.version < context.bible.version ||
        !latest.books.some(book => book.projectId === context.project.id))
      throw Error('The current book is no longer registered in the series.');
    if (latest.version !== seriesBible.version) {
      seriesBible = latest;
      seriesUI.invalidate();
      pro.rebuildIndex();
    }
    return {...context, bible: seriesBible};
  },
  sync: async ({project}) => {
    await pro.syncIndex();
    if (!background.hasProjectIndex(project.id)) {
      const model = effectiveProject();
      if (model?.id === project.id) await background.syncProject(model, model.world);
    }
  },
  page: (request, options) => background.run('search-page', request, options),
  searchSeries: (...args) => seriesUI.scanSearchBooks(...args),
  async openHit(hit, navigation) {
    if (hit.directory) return seriesUI.openSearchHit(hit, navigation);
    if (!navigation.isCurrent() || !matchesBookSearchHit(project, effectiveWorld(), hit)) return 'stale';
    navigation.close();
    return revealBookSearchHit(hit);
  },
});
function search() { projectSearch.show(); }

function download(data, name) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'application/json' }));
  const a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const filename = () => exportFilenameStem(project.title);
async function backup() { if (!project) return; await settleComments(); download(await background.run('serialize-project',{ format: 'writing-backup', version: 1, exportedAt: new Date().toISOString(), project:writingViews.durable(project) },{asBlob:true}), `${filename()}-Draftbound-Sicherung.json`); }
async function backupModal() {
  if (!project) return;
  const owner = { project, projectId: project.id, sessionId };
  const body = openModal('Dein Projekt sichern');
  body.append(el('p', 'helper', 'Die Projektsicherung enthält Manuskript, Notizen und die gesamte Welt. Bewahre eine Kopie an einem weiteren Ort auf.'));
  // W7-BackupRecovery (M5-B3, R-80): the desktop archive includes the profile unless the box is cleared (default on). The browser has no such box.
  const archiveProfile=window.writingDesktop?el('input'):null;if(archiveProfile){archiveProfile.type='checkbox';archiveProfile.checked=true;}
  const archiveProfileLabel=archiveProfile?el('label','backup-panel-option'):null;if(archiveProfileLabel)archiveProfileLabel.append(archiveProfile,el('span','',uiLanguage()==='en'?'Include profile':'Profil einschließen'));
  const archive=el('button','primary-button',uiLanguage()==='en'?'Save complete .draftbound archive':'Vollständiges .draftbound-Archiv speichern');archive.title=uiLanguage()==='en'?'Includes attachments, comments, dictionaries and shared series data.':'Enthält Anhänge, Kommentare, Wörterbücher und gemeinsame Seriendaten.';archive.onclick=async()=>{
    try {
      const options = await prepareBookExport(owner);
      const archiveName = exportFilenameStem(options.title) + '.draftbound';
      if (window.writingDesktop) {
        await window.writingDesktop.saveArchive({ ...options, includeProfile: archiveProfile.checked });
      } else {
        const response = await fetch('/api/archive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options) });
        if (!response.ok) throw Error((await response.json()).error);
        download(await response.blob(), archiveName);
      }
    } catch (error) { toast(error.message); }
  };if(archiveProfileLabel)body.append(archiveProfileLabel);body.append(archive);
  // W7-BackupRecovery (M5-B3, SCHNITTSTELLE §13): the desktop page with backup states, restore and old backups; the browser page below stays unchanged.
  if(!window.writingDesktop){browserOverview?.dispose();const host=el('div','storage-page');body.append(host);browserOverview=createStorageOverview({api:browserStorageApi(),host,uiLanguage});browserOverview.refresh();}
  if(window.writingDesktop?.backup&&window.writingDesktop?.storage){backupPanelHost??=el('div','backup-panel-host');body.append(backupPanelHost);backupPanel??=createBackupPanel({backup:window.writingDesktop.backup,storage:window.writingDesktop.storage,confirm:options=>window.writingDesktop.confirm(options),host:backupPanelHost,uiLanguage,openModal,closeModal,toast,flushProject:async()=>!project||(await flushSave()&&await flushRecoveryJournalForSwitch()),captureReplacementGuard,onProjectReplaced:guard=>initializeProject(guard),onProfileApplied:async()=>{const prefs=await window.writingDesktop.getPreferences();if(prefs.theme==='dark'||prefs.theme==='light')applyTheme(prefs.theme);setUILanguage(prefs.uiLanguage);}});backupPanel.render().catch(e=>toast(e.message));}
  const row = el('div', 'backup-row'), b = el('button', 'primary-button', 'Sicherung herunterladen'), imp = el('button', 'quiet-button', 'Sicherung wiederherstellen');
  if (project?.workspace?.corkboard?.version === 2) {
    const href = '/api/corkboard/rollback?' + new URLSearchParams({ sessionId });
    fetch(href, { method: 'HEAD' }).then(response => {
      if (!response.ok || !body.isConnected) return;
      const link = el('a', 'quiet-button', corkboardText('Corkboard-Rückfallarchiv herunterladen', 'Download Corkboard rollback archive'));
      link.href = href;
      link.download = 'Before-Creative-Corkboard.draftbound';
      row.append(link);
    }).catch(() => {});
  }
  b.addEventListener('click', () => backup().catch(error => toast(error.message)));
  const file = el('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true; imp.addEventListener('click', () => file.click());
  const historicalJsonHelp = el('p', 'helper');
  historicalJsonHelp.hidden = true;
  historicalJsonHelp.setAttribute('role', 'status');
  file.addEventListener('change', async () => {
  let recoveryRetired=false,putAttempted=false,putResponseReceived=false,putCommitted=false;
    if (!file.files[0]) return;
    historicalJsonHelp.hidden = true;
    try {
      if (!importFits(file.files[0].size, editorMemory.current().operationBytes)) throw new Error(memoryMessage());
      const selected = file.files[0];
      const parsed = await background.run('parse', selected.arrayBuffer ? await selected.arrayBuffer() : await selected.text());
      if (file.files[0] !== selected) return;
      const restored = parsed?.project ?? parsed;
      if (!Number.isSafeInteger(restored?.schemaVersion) || restored.schemaVersion < 1 || !Array.isArray(restored.chapters)) throw new Error('Keine gültige Draftbound-Sicherung.');
      if (restored.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) throw new Error(uiLanguage() === 'en' ? 'This backup requires a newer version of Draftbound.' : 'Diese Sicherung benötigt eine neuere Draftbound-Version.');
      if (restored.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION) {
        historicalJsonHelp.textContent = uiLanguage() === 'en'
          ? 'This JSON file uses an older project format. In the Draftbound desktop library, select Import existing project and choose the original project.json from its complete project folder. If this JSON file is your only copy, keep it unchanged. It may be missing attachments, series data or external snapshots.'
          : 'Diese JSON-Datei verwendet ein älteres Projektformat. Wähle in der Bibliothek der Draftbound-Desktop-App „Bestehendes Projekt übernehmen“ und öffne die ursprüngliche project.json aus dem vollständigen Projektordner. Wenn du nur diese JSON-Datei hast, bewahre sie unverändert auf. Anhänge, Seriendaten oder externe Schnappschüsse können fehlen.';
        historicalJsonHelp.hidden = false;
        file.value = '';
        return;
      }
      if (needsSectionEditing(restored, editorMemory.current().operationBytes)) {
        throw new Error(uiLanguage() === 'en'
          ? 'This backup needs section editing. Open the complete project folder in the desktop library. The current book is unchanged.'
          : 'Diese Sicherung benötigt die Abschnittsansicht. Öffne den vollständigen Projektordner in der Desktop-Bibliothek. Der aktuelle Roman bleibt unverändert.');
      }
      restored.id = project.id;
      if (conflict) throw new Error('Lade vor dem Wiederherstellen den aktuellen Stand neu.');
      if (!confirm('Diese Sicherung ersetzt den aktuellen Roman. Zuerst wird eine Sicherung deines offenen Projekts heruntergeladen. Fortfahren?')) return;
      const creativeUpgrade = restored.workspace?.corkboard?.version === 2 && project.workspace?.corkboard?.version !== 2;
      if (creativeUpgrade && project.schemaVersion < CREATIVE_CORKBOARD_SCHEMA && !await confirmCorkboardFormat(true)) return;
      const convert = file.files[0].size > SINGLE_FILE_PROJECT_BYTES && projectStorage.mode !== 'modular';
      if (convert && !confirmModularStorage()) return;
      await backup(); clearTimeout(saveTimer);
      while (saving) await new Promise(r => setTimeout(r, 50));
      const payload=await background.run('serialize-project',{version,project:restored,sessionId,restoreProject:true,...(convert?{storageMode:'modular'}:{}),...(creativeUpgrade?{creativeActivationId:crypto.randomUUID()}:{})},{asBlob:true});
      if (!(await retireRecoveryProjectContext())) throw new Error('Wiederherstellungsdaten konnten vor dem Import nicht gesichert werden.');
      recoveryRetired=true;
      putAttempted=true; const response = await fetch('/api/project', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: payload });
      putResponseReceived=true;
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'Die Sicherung konnte nicht übernommen werden.'); }
      putCommitted=true;
      clearTimeout(recoveryTimer); recoveryEpoch++;
      await browserDraftSlot.clear();
      if (!(await initializeProject())) throw new Error(saveError || 'Die Sicherung wurde gespeichert, aber das Projekt konnte nicht neu geladen werden.');
      showView('manuscript'); $('#modal').close(); toast('Projektsicherung wiederhergestellt.');
    } catch (e) {
      let failureMessage=e.message;
      if (recoveryRetired && putAttempted && !putResponseReceived) {
        if (await initializeProject()) {
          showView('manuscript'); $('#modal').close();
          toast('Die Verbindung wurde während des Imports unterbrochen. Der aktuelle Projektstand wurde neu geladen. Bitte prüfe, ob die Sicherung übernommen wurde.');
          file.value='';
          return;
        }
        failureMessage=saveError || failureMessage;
      } else if (recoveryRetired && !putCommitted) await startRecoveryJournal();
      toast(failureMessage);
      if (!putCommitted && (!putAttempted || putResponseReceived) && generation !== savedGeneration) saveTimer = setTimeout(save, 450);
    } file.value = '';
  }); row.append(b, imp, file); body.append(row, historicalJsonHelp, el('p', 'helper', 'Draftbound behält außerdem den vorherigen Speicherstand und bis zu 40 automatische Sicherungen. Eine Sicherung entsteht beim ersten Speichern und anschließend alle 15 Minuten, wenn du Änderungen speicherst.'));
  const list = el('div', 'backup-list'); body.append(list);
  try { const result = await fetch('/api/backups').then(r => r.json()); for (const name of result.backups) { const a = el('a', '', name.replace('.json', '').replace('T', ' · ')); a.href = `/api/backup?name=${encodeURIComponent(name)}`; a.download = `${filename()}-automatische-Sicherung.json`; list.append(a); } } catch { list.append(el('p', 'helper', 'Automatische Sicherungen derzeit nicht erreichbar.')); }
}
async function prepareBookExport(owner) {
  if (!(await flushSave(owner)) || !recoveryFormOwnerMatches(owner)) {
    throw new Error(saveError || t('Bitte zuerst den aktuellen Roman speichern.', 'Please save the current book first.'));
  }
  return { sessionId: owner.sessionId, version, title: owner.project.title };
}

function appendManuscriptExport(body, owner, chapterCount) {
  const title = t('Normseite (DOCX)');
  const form = el('form', 'modal-form');
  form.setAttribute('aria-label', title);
  const row = el('div', 'form-row');
  function numberField(key, title) {
    const { min, max, standard } = MANUSCRIPT_LIMITS[key];
    const label = el('label');
    const input = el('input');
    input.type = 'number';
    input.id = `manuscript-${key}`;
    input.min = min;
    input.max = max;
    input.step = 1;
    input.required = true;
    input.defaultValue = standard;
    label.append(el('span', '', `${title} (${min}–${max})`), input);
    row.append(label);
    return input;
  }
  const lines = numberField('lines', t('Zeilen pro Seite'));
  const columns = numberField('columns', t('Zeichen pro Zeile'));
  const alignmentLabel = el('label');
  const alignment = el('select');
  alignment.id = 'manuscript-alignment';
  for (const [value, label] of Object.entries({
    justify: t('Blocksatz'),
    left: t('Linksbündig'),
  })) {
    const option = el('option', '', label);
    option.value = value;
    option.defaultSelected = value === MANUSCRIPT_DEFAULT_ALIGNMENT;
    alignment.append(option);
  }
  alignmentLabel.append(el('span', '', t('Ausrichtung')), alignment);
  row.append(alignmentLabel);
  const actions = el('div', 'modal-actions');
  const reset = el('button', 'quiet-button', t('Standardwerte'));
  reset.type = 'reset';
  reset.id = 'manuscript-reset';
  const save = el('button', 'primary-button', title);
  save.type = 'submit';
  save.id = 'manuscript-download';
  save.disabled = chapterCount === 0;
  actions.append(reset, save);
  form.append(row, actions);
  const description = t(`Bearbeitbare A4-Datei mit ${MANUSCRIPT_FONT}, ${MANUSCRIPT_FONT_SIZE} pt. Eine Ersatzschrift kann den Umbruch verändern.`);
  body.append(el('p', 'helper', description), el('p', 'helper', t(
    'Die Grundeinstellung für die Verlagseinreichung ist linksbündig mit 30 Zeilen und etwa 60 Zeichen pro Zeile. Prüfe die Vorgaben deines Verlags.',
    'The manuscript submission preset is left-aligned with 30 lines and about 60 characters per line. Check your publisher’s submission guidelines.',
  )), form);

  const isCurrent = () => form.isConnected && $('#modal').open && recoveryFormOwnerMatches(owner);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled) return;
    const query = new URLSearchParams({ profile: MANUSCRIPT_PROFILE, lines: lines.valueAsNumber, columns: columns.valueAsNumber, alignment: alignment.value });
    save.disabled = true;
    try {
      const options = await prepareBookExport(owner);
      if (!isCurrent()) return;
      query.set('sessionId', options.sessionId);
      query.set('version', options.version);
      const response = await fetch(`/api/export/docx?${query}`);
      if (!response.ok || response.headers.get('Content-Type') !== DOCX_MEDIA_TYPE) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error?.error || t('Der Export konnte nicht erstellt werden.'));
      }
      const length = Number(response.headers.get('Content-Length'));
      if (!Number.isSafeInteger(length) || length <= 0 || length > editorMemory.current().operationBytes) {
        await response.body?.cancel().catch(() => {});
        throw new Error(memoryMessage());
      }
      const file = await response.blob();
      if (!isCurrent()) return;
      download(file, manuscriptFilename(options.title));
      toast(t('Export zum Herunterladen bereit.'));
    } catch (error) {
      if (isCurrent()) toast(error.message);
    } finally {
      save.disabled = false;
    }
  });
}

async function exportModal() {
  if (!project) return;
  const owner = { project, projectId: project.id, sessionId };
  const editor = $('#editor');
  const selection = window.getSelection();
  // Chromium can traverse a full contenteditable book when a modal makes its active selection inert.
  // Keep the real endpoints (including backwards selections) and restore them when the dialog closes.
  if (selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) {
    const { anchorNode, focusNode } = selection;
    const range = selection.getRangeAt(0).cloneRange();
    const backwards = anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
    const returnFocus = document.activeElement;
    const modal = $('#modal');
    savedSelection = range.cloneRange();
    selection.removeAllRanges();
    // The native close event runs on a later frame and could overwrite a new caret or edit.
    const observer = new MutationObserver(records => {
      if (!records.some(record => record.oldValue !== null)) return;
      observer.disconnect();
      if (modal.open || project !== owner.project || !editor.contains(anchorNode) || !editor.contains(focusNode)) return;
      const focused = document.activeElement;
      if (focused !== returnFocus && focused !== editor && focused !== document.body) return;
      if (backwards) selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
      else selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
      if (focused !== editor && focused !== document.body) focused.focus({ preventScroll: true });
    });
    observer.observe(modal, { attributes: true, attributeFilter: ['open'], attributeOldValue: true });
  }
  const body = openModal('Dein Roman als Buch'); studio.compile(body);
  $('#modal').dataset.helpTopic='export';
  const exportLayout=field(body,t('Exportlayout'),'select','project',{project:t('Projektlayout verwenden'),...layoutOptions()});exportLayout.id='export-layout';
  const exportParagraphs = field(body, t('Absätze im Export'), 'select', 'project', {
    project: t('Projektabsätze verwenden'),
    book: t('Buchabsätze · 5 mm Einzug'),
  });
  exportParagraphs.id = 'export-paragraphs';
  for (const control of [exportLayout, exportParagraphs]) {
    control.addEventListener('input', () => { modalDirty = false; });
  }
  const counts = P.bookExportCounts(project, part => metrics(part).words);
  body.append(el('p', 'helper', bookExportSummary(counts)));
  for (const [format, icon, title, copy] of [['docx', 'DOCX', 'Word-Dokument', 'Bearbeitbares Manuskript mit Buchformat, Titelblatt und Kapiteln.'], ['epub', 'EPUB', 'E-Book', 'Für E-Reader mit Inhaltsverzeichnis und anpassbarer Schrift.'], ['print', 'PDF', window.writingDesktop ? 'Buch-PDF' : 'Buchlayout drucken', window.writingDesktop ? 'Deinen Roman direkt als PDF im gewählten Buchformat speichern.' : 'Druckansicht öffnen und im Druckdialog als PDF speichern.'], ['txt', 'TXT', 'Reiner Text', 'Ein einfaches Textmanuskript für andere Schreibprogramme.']]) {
    const b = el('button', 'export-option'), info = el('span'); info.append(el('strong', '', t(title)), el('small', '', t(copy))); b.append(el('span', 'export-icon', icon), info); b.disabled = counts.chapters === 0;
    b.addEventListener('click', async () => {
      const trim = exportLayout.value === 'project' ? owner.project.trim : exportLayout.value;
      const bookParagraphs = exportParagraphs.value === 'book';
      b.disabled = true;
      try {
        const options = await prepareBookExport(owner);
        if (format === 'print') {
          await printBook({ ...options, trim, bookParagraphs });
          return;
        }
        const query = new URLSearchParams({ sessionId: options.sessionId, version: options.version, trim });
        if (bookParagraphs && format !== 'txt') query.set('bookParagraphs', '1');
        const a = el('a'); a.href = `/api/export/${format}?${query}`; a.download = `${exportFilenameStem(options.title)}.${format}`;
        document.body.append(a); a.click(); a.remove(); toast(manuscriptUiText('Export angefordert.', 'Export requested.'));
      } catch (e) { toast(`Export fehlgeschlagen: ${e.message}`); } finally { b.disabled = false; }
    }); body.append(b);
  }
  body.append(el('p', 'helper', t('Das Buchlayout ist eine Ausgangsbasis. Für den Druck prüfe im PDF Seitenumbrüche und die Vorgaben deiner Druckerei. In den Projekteinstellungen wählst du das Seitenformat.')));
  if (['Source Serif 4', 'Literata', 'Lora', 'Noto Sans'].includes(project.font)) {
    const note = `„${project.font}“ wird im EPUB eingebettet. Die DOCX-Datei enthält keine Schriftdateien. Für die gleiche Schrift in Word muss sie auf dem Zielcomputer installiert sein.`;
    registerTranslation(note, `The EPUB embeds “${project.font}”. The DOCX file contains no font files. To use the same font in Word, install it on the destination computer.`);
    body.append(el('p', 'helper', t(note)));
  }
  appendManuscriptExport(body, owner, counts.chapters);
}
function dictionaryModal() {
  if (!project) return;
  const owner=project,body = openModal('Deine Wörterbücher'); studio.dictionaryImport(body); const form = el('form', 'modal-form'); body.append(form);
  const languageOptions=el('button','quiet-button',t('Sprache & Prüfung'));languageOptions.type='button';languageOptions.onclick=languageSettingsModal;body.append(languageOptions);
  form.append(el('p', 'helper', t('Die Sprachprüfung und die Wörterbücher sind lokal installiert. Deine Manuskriptprüfung benötigt keine Internetverbindung. Figuren, Ortsnamen und ihre Aliasnamen aus dem Weltbau gelten automatisch als bekannte Wörter.')));
  const language = field(form, t('Bevorzugte Variante','Preferred variety'), 'select', project.language, { 'de-AT': 'Deutsch · Österreich', 'de-DE': 'Deutsch · Deutschland', 'de-CH': 'Deutsch · Schweiz', en: 'Englisch · USA' });
  const custom = field(form, 'Eigener Wortschatz (ein Wort pro Zeile)', 'textarea', project.personalWords.join('\n')); custom.rows = 9;
  form.append(el('p', 'helper', 'Ein Rechtsklick auf ein rot unterstrichenes Wort zeigt Korrekturen und „Zum eigenen Wörterbuch hinzufügen“. Unter „Text prüfen“ kannst du zusätzlich Formatierung sowie regelbasierte Satzbau- und Stilhinweise gesammelt durchgehen.'));
  formActions(form, () => {
    const entries = [...new Set(custom.value.split(/\s+/).map(s => s.trim()).filter(Boolean))];
    if (entries.length > 20000 || entries.some(w => w.length > 100)) return toast('Maximal 20.000 Wörter mit jeweils höchstens 100 Zeichen.');
    if(project!==owner)return;const sameWords=owner.personalWords.length===entries.length&&owner.personalWords.every((word,index)=>word===entries[index]),sameLanguage=owner.language===language.value,forceGermanFantasy=language.value!=='en'&&owner.languageSettings?.fantasyLexicon!==true;if(sameWords&&sameLanguage&&!forceGermanFantasy){modalDirty=false;$('#modal').close();return;}owner.personalWords=entries; owner.language = language.value;if(language.value!=='en')owner.languageSettings.fantasyLexicon=true;changed(); refreshProject(); annotations.refresh(true); modalDirty = false; $('#modal').close();scheduleLanguageRecheck(owner);
  });
}
async function printBook(options) {
  if (window.writingDesktop) {
    $('#modal').close();
    const result = await window.writingDesktop.savePDF(options);
    if (result.saved) toast('Buch-PDF gespeichert.');
    return;
  }
  const response = await fetch('/api/print', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  const a = el('a'); a.href = data.path; a.target = '_blank'; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  if (sessionId === options.sessionId) $('#modal').close();
  toast(t('Druckansicht geöffnet. Drucke sie mit Strg P.'));
}

function registerDraftboundTools() {
  const context = document.modelContext;
  if (!context?.registerTool) return;
  const lifecycle = new AbortController();
  window.addEventListener('pagehide', () => lifecycle.abort(), { once: true });
  const tools = [
    { name: 'read_writing_outline', title: 'Romanübersicht lesen', description: 'Liest Titel, Kapitelstruktur, Wortzahlen und Namen der lokalen Notizen und Welteinträge. Ändert keine Daten.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute(input) {
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) throw new Error('Keine Eingabefelder erlaubt.');
        return { title: project.title, chapters: project.chapters.map(c => ({ id: c.id, title: c.title, status: c.status, words: words(textOf(c)), included: c.include })), notes: project.notes.map(n => ({ id: n.id, title: n.title })), world: project.world.map(w => ({ id: w.id, title: w.title, category: w.category })) };
      }
    },
    { name: 'open_writing_chapter', title: 'Kapitel öffnen', description: 'Öffnet ein vorhandenes Kapitel im Schreibeditor. Ändert keinen Manuskripttext.',
      inputSchema: { type: 'object', properties: { chapterId: { type: 'string' } }, required: ['chapterId'], additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input) {
        if (!input || typeof input.chapterId !== 'string' || Object.keys(input).some(k => k !== 'chapterId')) throw new Error('chapterId ist erforderlich.');
        if (!project.chapters.some(c => c.id === input.chapterId)) throw new Error('Kapitel nicht gefunden.');
        if ($('#modal').open) throw new Error('Schließe zuerst das offene Fenster.');
        loadChapter(input.chapterId); showView('manuscript'); return { opened: input.chapterId, title: chapter().title };
      }
    }
  ];
  for (const tool of tools) {
    try { Promise.resolve(context.registerTool(tool, { signal: lifecycle.signal })).catch(() => {}); } catch { /* Ordinary browsers need no WebMCP support. */ }
  }
}

document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
$('#board-cards').addEventListener('click', e => { const b = e.target.closest('[data-chapter]'); if (b) { loadChapter(b.dataset.chapter, b.dataset.scene); showView('manuscript'); } });
$('#add-chapter').addEventListener('click', newChapter); $('#board-add').addEventListener('click', newChapter);
function updateChapterTitle(event={}){
 if(event.isComposing)return;
 const normalized=normalizeChapterTitleValue(chapterTitleField.value,chapterTitleField.selectionStart,chapterTitleField.selectionEnd);
 if(normalized.value!==chapterTitleField.value){chapterTitleField.value=normalized.value;chapterTitleField.setSelectionRange(normalized.selectionStart,normalized.selectionEnd);}
 resizeChapterTitle();const current=chapter();if(!current||current.title===chapterTitleField.value)return;
 current.title=chapterTitleField.value;changed();renderChapters();
}
chapterTitleField.addEventListener('input',updateChapterTitle);
chapterTitleField.addEventListener('compositionend',()=>updateChapterTitle());
chapterTitleField.addEventListener('keydown',e=>{if(!shouldAdvanceChapterTitle(e))return;e.preventDefault();$('#editor').focus();});
let editorComposing=false;
function completeEditorComposition(capture) {
  if (!capture || manuscriptComposition !== capture) return;
  try {
    if (capture.owner === project && capture.root.isConnected && capture.lastInput && capture.read() !== capture.original) {
      manuscriptInput = capture;
      commitManuscriptEditorInput(capture.lastInput);
    }
  } finally {
    manuscriptComposition = undefined;
    manuscriptInput = undefined;
    finishManuscriptCommand(capture);
    scheduleManuscriptFormatControls();
  }
}
$('#editor').addEventListener('compositionstart',()=>{
 if (!editorComposing && manuscriptComposition) completeEditorComposition(manuscriptComposition);
 editorComposing=true;
 closeEditorHistoryGroup();
 const editor = $('#editor'), selection = getSelection();
 const capture = captureManuscriptInput(selection?.rangeCount ? selection.getRangeAt(0) : undefined);
 if (!capture) return;
 const title = capture.bookTitle?.element;
 const root = title || ownerOfEditorNode(selection?.focusNode).sceneRoot || editor;
 const read = title ? () => title.textContent : () => JSON.stringify(readBlocks(root));
 manuscriptComposition = { ...capture,kind:'composition',changes:new Map(),root,read,original:read() };
});
$('#editor').addEventListener('compositionend',()=>{
 editorComposing=false;
 const ended = manuscriptComposition;
 // Chromium may deliver the final trusted input after compositionend.
 setTimeout(() => {completeEditorComposition(ended);continuousBook?.refresh();},0);
});
function closeEditorHistoryGroup() { manuscriptHistory.boundary();bookTitleHistory.boundary(); }
$('#editor').addEventListener('pointerdown',()=>{openingBlankUndo=undefined;closeEditorHistoryGroup();});
$('#editor').addEventListener('focusout',closeEditorHistoryGroup);
$('#editor').addEventListener('keydown', (event) => {
 if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Tab'].includes(event.key)) {
  openingBlankUndo=undefined;closeEditorHistoryGroup();
 }
});
$('#editor').addEventListener('keydown',e=>{
 if(editorComposing||e.isComposing||e.keyCode===229)return;
 if (e.repeat && openingBlankKey === e.key) { e.preventDefault();return; }
 if (!e.repeat) openingBlankKey=undefined;
 if (!e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && ['Backspace','Delete'].includes(e.key) && removeBookOpeningBlank(e)) {
  openingBlankKey=e.key;return;
 }
 if(matchesBinding(e,shortcutById('editor.pageBreak').keys[0])){if(e.repeat)e.preventDefault();return;}
 if(continuousBook && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key==='End'||e.key==='Home')){
  e.preventDefault();
  beginEditorNavigation();
  const end=e.key==='End', root=continuousBook.boundary(end);
  if(!root)return;
  const {chapterId,sceneId}=ownerOfEditorNode(root);
  setMountedBookContext(chapterId,sceneId);
  focusSceneBoundary(root,end);
  if(end)root.scrollIntoView({block:'end'});
  else $('.paper-scroll').scrollTop=0;
  return;
 }
 if(project?.writingMode==='book'&&e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&e.key==='End'){
  const lastScene=[...$('#editor').querySelectorAll('section[data-scene-id]')].at(-1);if(!lastScene)return;e.preventDefault();lastScene.scrollIntoView({block:'end'});focusSceneBoundary(lastScene,true);return;
 }
 if(project?.writingMode!=='book'||!shouldAdvanceChapterTitle(e))return;
 const selection=getSelection();
 const title=selection?.rangeCount&&bookChapterTitleForRange(selection.getRangeAt(0),$('#editor'));
 if(title){e.preventDefault();advanceFromBookTitle(title);}
});
document.addEventListener('keyup',event=>{if(event.key===openingBlankKey)openingBlankKey=undefined;});
document.addEventListener('focusin',event=>{if(event.target!==openingBlankUndo?.title)openingBlankUndo=undefined;});
$('#chapter-status').addEventListener('change', e => { if (!chapter()) return; target().status = e.target.value; changed(); });
$('#chapter-synopsis').addEventListener('input', e => { if (!chapter()) return; const current=target();current.synopsis=e.target.value;if(project.writingMode==='scenes')updateSceneSynopsisTooltip(current.id,current.synopsis);changed();studio.refreshSelectedReference();refreshWorldLinks(); });
$('#chapter-notes').addEventListener('input', e => { if (!chapter()) return; target().notes = e.target.value; changed(); studio.refreshSelectedReference(); });
$('#chapter-include').addEventListener('change', e => { if (!chapter()) return; target().include = e.target.checked; changed(); });
function replaceInsertedSmartQuote(expected,replacement){
 const editor=$('#editor'),selection=window.getSelection();if(!selection?.rangeCount||!selection.isCollapsed||!editor.contains(selection.anchorNode))return false;
 const caret=selection.getRangeAt(0).cloneRange(),node=caret.startContainer,offset=caret.startOffset;if(node.nodeType!==3||offset<expected.length||node.data.slice(offset-expected.length,offset)!==expected)return false;
 const range=editor.ownerDocument.createRange();range.setStart(node,offset-expected.length);range.setEnd(node,offset);
 return runManuscriptCommand('smart-quote', () => {
  selection.removeAllRanges();selection.addRange(range);
  try{document.execCommand('insertText',false,replacement);}catch{if(editor.contains(caret.startContainer)){selection.removeAllRanges();selection.addRange(caret);}return false;}
  const after=readSmartQuoteContext(editor,window.getSelection());if(after?.before.endsWith(replacement))return true;
  if(editor.contains(caret.startContainer)){selection.removeAllRanges();selection.addRange(caret);}return false;
 }, range);
}
let typographyIndicatorTimer;
function markTypedTypography(editor, selection, replacement) {
 const registry=globalThis.CSS?.highlights;
 const node=selection.anchorNode, end=selection.anchorOffset;
 if (!registry || !globalThis.Highlight || !selection.isCollapsed || node?.nodeType!==3 ||
     !editor.contains(node) || end<replacement.length || node.data.slice(end-replacement.length,end)!==replacement) return;
 const range=editor.ownerDocument.createRange();
 range.setStart(node,end-replacement.length);
 range.setEnd(node,end);
 registry.set('draftbound-typography',new Highlight(range));
 clearTimeout(typographyIndicatorTimer);
 typographyIndicatorTimer=setTimeout(()=>registry.delete('draftbound-typography'),1000);
}
function replaceTypedTypography(expected, replacement, targetRange) {
 const editor=$('#editor'), selection=window.getSelection();
 if (!selection?.isCollapsed || !editor.contains(selection.anchorNode) ||
     !editor.contains(targetRange.startContainer) || !editor.contains(targetRange.endContainer) ||
     targetRange.toString() !== expected) return false;
 const caret=selection.getRangeAt(0).cloneRange();
 const node=caret.startContainer, offset=caret.startOffset;
 const followsReplacement=targetRange.compareBoundaryPoints(Range.END_TO_END,caret)<0;
 const sameNode=targetRange.endContainer===node;
 return runManuscriptCommand('smart-typography', () => {
 selection.removeAllRanges();
 selection.addRange(targetRange);
 let inserted=false;
 try { inserted=document.execCommand('insertText',false,replacement); } catch {}
 if (inserted) markTypedTypography(editor,selection,replacement);
 if (!inserted || followsReplacement) {
  if (inserted && sameNode && node.nodeType===3 && editor.contains(node)) {
   selection.collapse(node,Math.min(node.length,offset+replacement.length-expected.length));
  } else if (editor.contains(caret.startContainer)) {
   selection.removeAllRanges();
   selection.addRange(caret);
  }
 }
 return inserted;
 }, targetRange);
}
function commitManuscriptEditorInput(e, headingChange) {
 openingBlankUndo=undefined;
 if(!chapter())return;const before=totalWords(),inputSequence=++editorInputSequence,correction=pendingGrammarCorrection;pendingGrammarCorrection=undefined;
 const inputHistory = manuscriptInput; manuscriptInput = undefined;
 const selectionNode=headingChange?.root || getSelection()?.anchorNode;
 const editedOwner=ownerOfEditorNode(selectionNode).sceneRoot || continuousBook?.node(inputHistory?.span?.start.sceneId);
 const editedTitle = !headingChange && currentBookTitleForHistory($('#editor'));
 const titleChapter = editedTitle && project.chapters.find(chapter => chapter.id === editedTitle.closest('[data-chapter-id]')?.dataset.chapterId);
 const titleBefore = titleChapter?.title;
 if (continuousBook && !titleChapter && !continuousBook.isMounted(editedOwner)) {
   // A detached wrapper or a browser-generated loose node is never a scene.
   renderedBook=undefined;
   renderManuscript(chapter());
   return;
 }
 const inputSceneId=editedOwner?.dataset.sceneId||(project.writingMode==='scenes'?scene()?.id:project.writingMode==='chapter'?chapter()?.scenes?.[0]?.id:undefined);
 const inputSceneBefore=inputSceneId?P.findScene(project,inputSceneId)?.scene:undefined,inputBeforeBlocks=inputSceneBefore?.blocks,inputBeforeText=inputSceneId?sceneTextCache.get(inputSceneId):undefined;
 const correctionEdit=correction&&e.inputType==='insertText'&&correction.owner===project&&correction.projectId===project.id&&correction.sceneId===inputSceneId&&correction.scene===inputSceneBefore&&correction.blocks===inputBeforeBlocks&&
  Number.isSafeInteger(correction.start)&&Number.isSafeInteger(correction.end)&&typeof correction.expected==='string'&&typeof correction.replacement==='string'
  ?{start:correction.start,end:correction.end,expected:correction.expected,replacement:correction.replacement}:undefined;
 if (headingChange) {
   const {publication, updateDom, landing} = headingChange;
   for (const [owner, blocks] of publication.scenes) owner.blocks=blocks;
   for (const [owner, mirror] of publication.chapters) owner.blocks=mirror.blocks;
   updateDom();
   const caret = document.createRange();
   caret.selectNodeContents(landing);
   caret.collapse(true);
   const selection = getSelection();
   selection.removeAllRanges();
   selection.addRange(caret);
 } else if(project.writingMode!=='scenes'&&editedOwner){const id=editedOwner.dataset.sceneId;const found=P.findScene(project,id);if(found){found.scene.blocks=project.writingMode==='chapter'?inputCache.read(editedOwner,{owner:project,sceneId:id},{inputType:e.inputType}):readBlocks(editedOwner);P.syncChapterFromScenes(found.chapter,{copy:false});}}else if(titleChapter){titleChapter.title=editedTitle.textContent.slice(0,500);}
 else if(project.writingMode==='book'){const editor=$('#editor'),groups=[...editor.children].filter(e=>e.matches('section[data-chapter-id]'));for(const c of project.chapters){const root=groups.find(g=>g.dataset.chapterId===c.id);if(root){const title=root.querySelector('.book-chapter-title');if(title)c.title=title.textContent.slice(0,500);readChapterInto(c,root);}P.syncChapterFromScenes(c);}if(!groups.length)readChapterInto(project.chapters[0],editor);}
 else if(project.writingMode==='chapter')readChapterInto(chapter(),$('#editor'));else P.updateSceneBlocks(chapter(),scene().id,inputCache.read($('#editor'),{owner:project,sceneId:scene().id},{inputType:e.inputType}),{copy:false});
 if (editedOwner) continuousBook?.edited(editedOwner);
 const openingChanged=refreshBookOpeningStructure(editedTitle);
 if(openingChanged)manuscriptOutline.refresh();
 if(renderedBook?.owner===project){if(editedOwner){const id=editedOwner.dataset.sceneId,found=P.findScene(project,id);const cached=renderedBook.chapters.flatMap(c=>c.scenes).find(s=>s.id===id);if(cached&&found)cached.blocks=found.scene.blocks;else renderedBook=undefined;}else if(editedTitle){const id=editedTitle.closest('[data-chapter-id]')?.dataset.chapterId,cached=renderedBook.chapters.find(c=>c.id===id);if(cached)cached.title=editedTitle.textContent.slice(0,500);else renderedBook=undefined;}else renderedBook=undefined;}
 const after=totalWords(),delta=after-before,source=pendingEditSource||(e.inputType?.startsWith('delete')?'deletion':e.inputType?.startsWith('history')?'restore':e.inputType?.startsWith('format')?'reorder':e.inputType==='insertFromPaste'?'paste':'typing');pendingEditSource=undefined;
 A.recordWritingEdit(project,{date:localDay(),source,addedWords:Math.max(0,delta),deletedWords:Math.max(0,-delta)});
 if(source==='typing'&&delta>0){project.writingProgress||={};project.writingProgress[localDay()]=(project.writingProgress[localDay()]||0)+delta;}
 refreshEditorEmptyState();
 const hasHistoryInput=e.inputType==='historyUndo'||e.inputType==='historyRedo';
 const headingEdit=headingChange?.edit || (inputSceneBefore && inputHistory?.span?.start.sceneId===inputSceneId &&
   ['insertParagraph','insertLineBreak'].includes(e.inputType) && nativeHeadingBreakEdit(inputBeforeBlocks,inputHistory,e.inputType,inputBeforeText,textOf(inputSceneBefore)));
 const commit=changed(hasHistoryInput?'restore':editedTitle?'operation':'editor',{sceneId:inputSceneId,scene:inputSceneBefore,beforeBlocks:inputBeforeBlocks,beforeText:inputBeforeText,inputType:e.inputType,manuscriptInput:inputHistory,...(hasHistoryInput?{historyInput:true}:{}),...(correctionEdit?{correctionEdit}:{}),...(headingEdit?{headingEdit}:{})},editedTitle?{keys:['structure']}:undefined);
 if (titleChapter) {
  const capturedTitle = (inputHistory || manuscriptCommand)?.bookTitle;
  const titleCapture = capturedTitle?.element === editedTitle ? capturedTitle.selection : undefined;
  bookTitleHistory.record(project,titleChapter,titleBefore,titleCapture,captureBookTitleSelection(editedTitle),e.inputType);
 }
 const transition=inputSceneId?commit.sceneTransitions.get(inputSceneId):undefined;
  if(correction&&correction.journalEpoch===grammarJournalEpoch&&e.inputType==='insertText'&&correction.anchors.length&&correction.owner===project&&correction.projectId===project.id&&inputSceneBefore===correction.scene&&inputBeforeBlocks===correction.blocks&&inputBeforeText!==undefined&&
    transition?.scene===correction.scene&&transition.beforeText===inputBeforeText&&transition.beforeText.slice(correction.start,correction.end)===correction.expected&&transition.afterBlocks===correction.scene.blocks&&
    correction.sceneId===inputSceneId&&languageClient.isCurrentConfiguration(correction.hit)){
   const forwardRebase=commit.commentRebases.get(correction.sceneId)||Promise.resolve({applied:true,changes:[]});
   queueGrammarHistory(async()=>{
     const rebased=await forwardRebase;
      const isCurrent=()=>correction.journalEpoch===grammarJournalEpoch&&correction.owner===project&&correction.projectId===project?.id&&P.findScene(correction.owner,correction.sceneId)?.scene===correction.scene;
     if(!rebased.applied||!isCurrent())return;
     const ticket=await grammarCorrectionHistory.recordCorrection({owner:correction.owner,projectId:correction.projectId,scene:correction.scene,sceneId:correction.sceneId,
       configurationId:correction.configurationId,configurationVersion:correction.configurationVersion,beforeText:transition.beforeText,afterText:transition.afterText,
       start:correction.start,end:correction.end,expected:correction.expected,replacement:correction.replacement,anchors:correction.anchors,inputSequence,isCurrent});
     if(!ticket||!isCurrent())return;
     const snapshots=new Map(correction.anchors.map(item=>[item.id,item]));
     const states=rebased.changes.filter(item=>snapshots.get(item.id)?.commentRef===item.commentRef);
     grammarCorrectionHistory.captureForwardPostStates(ticket.id,ticket.activationId,states);
   }).catch(()=>{});
 }
 if(hasHistoryInput) finishManuscriptHistoryComments(e.inputType,inputSequence,inputSceneId,inputSceneBefore,commit);
 clearTimeout(sidebarTimer);sidebarTimer=setTimeout(renderChapters,120);refreshWorldLinks();annotations.refresh(false,commit.editEvidence);largeProse.noteInput();
 editorViewport?.refreshPageContent(openingChanged?undefined:{chapterId:editedOwner?.closest('[data-chapter-id]')?.dataset.chapterId||chapter()?.id,sceneId:inputSceneId});
}
$('#editor').addEventListener('input', (event) => {
  if (manuscriptComposition && manuscriptComposition.owner === project) {
    manuscriptComposition.lastInput = event;
    manuscriptInput = undefined;
    return;
  }
  commitManuscriptEditorInput(event);
});
function finishManuscriptHistoryComments(inputType,inputSequence,inputSceneId,inputSceneBefore,commit) {
 const transition = inputSceneId ? commit.sceneTransitions.get(inputSceneId) : undefined;
 if(transition&&transition.scene===inputSceneBefore){
    const journalEpoch=grammarJournalEpoch,historyCommentEpoch=commentEpoch,owner=project,rebase=commit.commentRebases.get(inputSceneId)||pendingComments;
    const historyCompletion=rebase.then(rebased=>queueGrammarHistory(async()=>{
      const isOwnerCurrent=()=>journalEpoch===grammarJournalEpoch&&historyCommentEpoch===commentEpoch&&project===owner&&P.findScene(project,inputSceneId)?.scene===transition.scene;
     const context={owner,projectId:owner?.id,scene:transition.scene,sceneId:inputSceneId};
     if(!isOwnerCurrent())return;
     const matched=grammarCorrectionHistory.hasForDocument(context)
       ?await grammarCorrectionHistory.matchHistoryTransition({inputType,owner,projectId:owner?.id,scene:transition.scene,sceneId:inputSceneId,
         oldText:transition.beforeText,newText:transition.afterText,inputSequence,allowConfigurationChange:true,isCurrent:isOwnerCurrent})
       :undefined;
     if(!matched){
       const fallback=await applyCommentRebase(owner,historyCommentEpoch,inputSceneId,transition.beforeText,transition.afterText);
       if(isOwnerCurrent()&&fallback.applied&&fallback.changes.length){pro?.tools();changed('editor');}
       return;
     }
     if(!isOwnerCurrent()){
       if(matched.direction==='undo')grammarCorrectionHistory.finishUndo(matched.id,matched.transitionId);
       return;
     }
     if(matched.direction==='undo'){
        if(rebased.applied){
         const transformed=A.transformCommentAnchors(owner,inputSceneId,{start:matched.edit.start,deletedLength:matched.edit.replacement.length,insertedText:matched.edit.expected,textAfter:transition.afterText});
         const restores=grammarCorrectionHistory.anchorRestores(matched.id,matched.transitionId,{owner,projectId:owner.id,scene:transition.scene,sceneId:inputSceneId,
           allowConfigurationChange:true,fingerprint:matched.toFingerprint,comments:owner.comments});
         if(transformed.shifted||transformed.orphaned||restores.length){const modifiedAt=new Date().toISOString();for(const restore of restores){restore.commentRef.anchor=copyAnchor(restore.anchor);restore.commentRef.modifiedAt=modifiedAt;}pro?.tools();changed('editor');}
       }
       grammarCorrectionHistory.finishUndo(matched.id,matched.transitionId);
     }else if(rebased.applied){
       const transformed=A.transformCommentAnchors(owner,inputSceneId,{start:matched.edit.start,deletedLength:matched.edit.end-matched.edit.start,insertedText:matched.edit.replacement,textAfter:transition.afterText});
       const tracked=new Set(matched.anchorIds),states=owner.comments.filter(comment=>tracked.has(comment.id)).map(comment=>({id:comment.id,anchor:copyAnchor(comment.anchor),modifiedAt:comment.modifiedAt}));
       grammarCorrectionHistory.captureForwardPostStates(matched.id,matched.activationId,states);
       if(transformed.shifted||transformed.orphaned){pro?.tools();changed('editor');}
     }
    }));
    // Reserve the undo/redo bookkeeping after this exact input's rebase and before
    // any later input can append another comment diff. Do not await pendingComments
    // here: this promise itself becomes that queue tail.
    pendingComments=historyCompletion.then(()=>({applied:true,changes:[]})).catch(()=>({applied:false,changes:[]}));
    historyCompletion.catch(()=>{});
 }
}
// Commit the typed delimiter before recording its separate typography edit.
installSmartTypographyInput($('#editor'),{
 getSettings:()=>project?{enabled:project.languageSettings?.smartTypography!==false&&pendingEditSource!=='paste'&&!editorComposing&&currentView==='manuscript'}:undefined,
 getContext:()=>readSmartQuoteContext($('#editor'),window.getSelection()),
 replaceTypedText:replaceTypedTypography,
});
// Arm smart quotes after any pre-boundary dash edit has committed.
const smartQuoteInput=installSmartQuoteInput($('#editor'),{
 getSettings:()=>project?{enabled:project.languageSettings?.smartQuotes!==false,language:project.language,quoteStyle:project.languageSettings?.quoteStyle}:undefined,
 getContext:()=>readSmartQuoteContext($('#editor'),window.getSelection()),
 replaceTypedQuote:replaceInsertedSmartQuote,
});
function handleHeadingEdit(event, inputType, nativeRanges = []) {
 const editor=$('#editor'), selection=getSelection();
 if (!event.cancelable || event.defaultPrevented || !project || !selection?.rangeCount || editorComposing ||
     event.isComposing || currentView!=='manuscript' || selection.isCollapsed !== (inputType==='insertParagraph')) return false;
 const range=selection.getRangeAt(0);
 const elementAt=(node, offset)=>node.nodeType===1 ? node.childNodes[offset] || node : node.parentElement;
 const asElement=node=>node?.nodeType===1 ? node : node?.parentElement;
 const first=asElement(elementAt(range.startContainer,range.startOffset))?.closest('h2,h3,h4,h5,h6');
 if (!first || !editor.contains(first) || first.closest('li,[contenteditable="false"],.book-chapter-title')) return false;
 const root=project.writingMode==='scenes' ? editor : first.closest('section[data-scene-id]');
 if (!root || !root.contains(range.endContainer)) return false;
 const capture=captureManuscriptInput(range);
 const sceneId=capture?.span?.start.sceneId, target=sceneId && P.findScene(project,sceneId);
 const blocks=target?.scene.blocks, plan=planHeadingEdit(blocks,capture?.span,selection.isCollapsed,inputType);
 if (!plan) return false;
 event.preventDefault();
 manuscriptInput=undefined;
 const refuse=()=>toast(manuscriptUiText('Die Bearbeitung konnte nicht sicher übernommen werden.',
   'The edit could not be applied safely.'));
 // A standalone beforeinput has no confirmed clipboard payload. Also ensure
 // that a native edit target designates the same logical text as the selection.
 if (inputType==='deleteByCut' && event.type!=='cut') { refuse();return true; }
 if (nativeRanges.length) {
   const native=nativeRanges.length===1 && manuscriptHistoryTarget(editor,project,activeScene,nativeRanges[0]);
   const samePoint=(left,right)=>left.sceneId===right.sceneId && left.index===right.index && left.offset===right.offset;
   if (!native || !samePoint(native.start,capture.span.start) || !samePoint(native.end,capture.span.end)) {
     refuse();return true;
   }
 }
 const publication=prepareManuscriptPublication(project,[{sceneId,beforeBlocks:blocks,afterBlocks:plan.afterBlocks}]);
 if (!publication || publication.chapters.get(target.chapter).blocks.length>50000) { refuse();return true; }
 const live=readBlocks(root);
 if (live.length!==blocks.length || !live.every((block,index)=>blockShapeMatches(block,blocks[index]))) { refuse();return true; }
 let landing,updateDom;
 const directBlocks=root.children.length===blocks.length && first.parentNode===root &&
   root.children[capture.span.start.index]===first;
 const successor=root.children[capture.span.end.index];
 if (directBlocks && inputType==='insertParagraph') {
   landing=document.createElement('p');
   landing.append(document.createElement('br'));
   updateDom=()=>first.after(landing);
 } else if (directBlocks && successor?.matches('p,h2,h3,h4,h5,h6,blockquote') &&
     (successor.contains(range.endContainer) || range.endContainer===root && root.childNodes[range.endOffset]===successor)) {
   landing=successor;
   const removed=[...root.children].slice(capture.span.start.index,capture.span.end.index);
   updateDom=()=>{ for(const node of removed) node.remove(); };
 } else {
   const fragment=document.createDocumentFragment();
   appendBlocks(fragment,plan.afterBlocks);
   const elements=fragment.querySelectorAll('p,h2,h3,h4,h5,h6,blockquote,li');
   if (elements.length!==plan.afterBlocks.length) { refuse();return true; }
   landing=elements[plan.index];
   updateDom=()=>root.replaceChildren(fragment);
 }
 if (event.type==='cut') {
   try {
     if (!stageHeadingClipboard(document,event.clipboardData,plan.selected)) { refuse();return true; }
   } catch { refuse();return true; }
 }
 manuscriptInput=capture;
 commitManuscriptEditorInput({inputType},{publication,root,landing,updateDom,edit:plan.edit});
 return true;
}
$('#editor').addEventListener('copy', event=>{
 if (!continuousBook || !getSelection()?.rangeCount) return;
 const range=getSelection().getRangeAt(0);
 if (!continuousBook.hasGap(range)) return;
 event.preventDefault();
 try {
   const text=continuousBook.copyText(range,textOf);
   if (text!==undefined) event.clipboardData.setData('text/plain',text);
   else toast(memoryMessage());
 } catch {toast(memoryMessage());}
});
$('#editor').addEventListener('cut', event=>{
 if(continuousBook&&protectedSelection()){event.preventDefault();return;}
 if (selectionTouchesManuscriptImage(getSelection()?.rangeCount ? getSelection().getRangeAt(0) : null)) {
  event.preventDefault();notifyImageSelection();return;
 }
 handleHeadingEdit(event,'deleteByCut');
});
$('#editor').addEventListener('beforeinput', e=>{
 const type = e.inputType;
 if (type === 'historyUndo' || type === 'historyRedo') {
  const title = currentBookTitleForHistory(e.target);
  if (e.cancelable && (title || ownsManuscriptHistory(e.target))) {
   e.preventDefault();
   if (foreignHistoryFallback) return;
   const direction = type === 'historyUndo' ? 'undo' : 'redo';
   if (title && title === currentBookTitleForHistory(document.activeElement)) navigateBookTitleHistory(title,direction);
   else if (!title && ownsManuscriptHistory(document.activeElement)) navigateManuscriptHistory(direction);
  }
  return;
 }
 if (e.cancelable && !e.isComposing && !editorComposing &&
     ['deleteContentBackward','deleteContentForward'].includes(type) && removeBookOpeningBlank(e)) return;
 const selectionForHistory = getSelection();
 const selectedRange=selectionForHistory?.rangeCount && selectionForHistory.getRangeAt(0);
 const selectedTitle=project?.writingMode==='book' && bookChapterTitleForRange(selectedRange,$('#editor'));
 if (e.cancelable && selectedTitle && !editorComposing && !e.isComposing) {
  if (type==='insertParagraph'||type==='insertLineBreak') {
   e.preventDefault();advanceFromBookTitle(selectedTitle);return;
  }
  // A whole-element range belongs to the outer editor until it is normalized.
  // Route its text changes through the title value so Chromium cannot edit the scene.
  if (!selectedTitle.contains(selectedRange.startContainer)) {
   const replacement=type==='insertText'||type==='insertReplacementText' ? e.data :
    type?.startsWith('delete') ? '' : undefined;
   if (typeof replacement==='string') {
    e.preventDefault();replaceBookTitleSelection(selectedTitle,replacement,type);return;
   }
  }
 }
 const ranges = e.getTargetRanges?.() || [];
 if (continuousBook && e.cancelable && !selectedTitle) {
   const valid = range => {
     const root=ownerOfEditorNode(range?.startContainer).sceneRoot;
     return continuousBook.isMounted(root) && root.contains(range.endContainer);
   };
   if (!valid(selectedRange) || ranges.some(range=>!valid(range))) {
     e.preventDefault();
     protectedSelection();
     return;
   }
 }
 if (e.cancelable && (type?.startsWith('delete') || type?.startsWith('insert')) &&
     (selectionTouchesManuscriptImage(selectedRange) || ranges.some(range => selectionTouchesManuscriptImage(range)))) {
  e.preventDefault();notifyImageSelection();return;
 }
 const targetForHistory = ranges.length === 1 ? ranges[0] : selectedRange || undefined;
 manuscriptInput = captureManuscriptInput(targetForHistory);
 if (manuscriptComposition && !manuscriptComposition.span && manuscriptInput?.span) manuscriptComposition.span = manuscriptInput.span;
 if(deletePageBreakAtCaret($('#editor'),e))return;
 if (['deleteContentBackward','deleteContentForward','deleteByCut','insertParagraph'].includes(type) &&
     handleHeadingEdit(e,type,ranges)) return;
 if(project?.writingMode==='scenes')return;if(protectedSelection()){e.preventDefault();return;}
 const selection=window.getSelection();if(!selection?.rangeCount||!selection.isCollapsed||!['deleteContentBackward','deleteContentForward'].includes(e.inputType))return;
 const caret=selection.getRangeAt(0),node=caret.startContainer,owner=(node.nodeType===1?node:node.parentElement)?.closest('section[data-scene-id]');if(!owner)return;
 const remaining=document.createRange();remaining.selectNodeContents(owner);if(e.inputType==='deleteContentBackward')remaining.setEnd(caret.startContainer,caret.startOffset);else remaining.setStart(caret.startContainer,caret.startOffset);
 if(remaining.toString())return;
 // Empty paragraphs still provide a deletion boundary even though Range.toString() omits them.
 const blockSelector='p,h2,h3,h4,h5,h6,blockquote,li';
 const block=(node.nodeType===1?node:node.parentElement)?.closest(blockSelector);
 const blocks=owner.querySelectorAll(blockSelector);
 const edge=e.inputType==='deleteContentBackward'?blocks[0]:blocks[blocks.length-1];
 if(!block||!edge||!owner.contains(block)||edge.contains(block)||block.contains(edge))e.preventDefault();
});
$('#editor').addEventListener('paste', event => {
 event.preventDefault();
 if (protectedSelection() || !event.clipboardData) return;
 const text = event.clipboardData.getData('text/plain');
 const selection = getSelection();
 const title = selection?.rangeCount && bookChapterTitleForRange(selection.getRangeAt(0),$('#editor'));
 if (title) {
  if (text && !editorComposing) replaceBookTitleSelection(title,text,'paste');
  return;
 }
 const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
 if (manuscriptImages.paste(event.clipboardData, range)) return;
 if (selectionTouchesManuscriptImage(range)) { notifyImageSelection(); return; }
 const rawHtml = event.clipboardData.getData('text/html');
 if (!pasteFits(text, rawHtml, editorMemory.current().operationBytes)) { toast(memoryMessage()); return; }
 const preparedHtml = prepareClipboardHtml(document, rawHtml);
 const html = preparedHtml && hasReadableClipboardHtml(preparedHtml) ? preparedHtml : '';
 // Chromium's insertText('') deletes the current selection. An image or
 // other unsupported clipboard item must never turn into a deletion.
 const imagePayload = [...(event.clipboardData.files || [])].some(file => file.type?.startsWith('image/')) || [...(event.clipboardData.items || [])].some(item =>
   item.type?.startsWith('image/')) || /<img(?:\s|\/?>)/i.test(rawHtml);
 if (!html && (!text || (imagePayload && !text.trim()))) {
   if (imagePayload) notifyUnsupportedManuscriptImage();
   return;
 }
 pendingEditSource = 'paste';
 try {
  runManuscriptCommand('paste', () => {
   if ((!html || !document.execCommand('insertHTML', false, html)) && text) document.execCommand('insertText', false, text);
  });
 } finally {
  pendingEditSource = undefined;
 }
});
function hasReadableClipboardHtml(html) {
 // Only inspect HTML already rebuilt by prepareClipboardHtml, not the raw clipboard.
 const template = document.createElement('template');
 template.innerHTML = html;
 return !!template.content.textContent.trim();
}
function notifyUnsupportedManuscriptImage() {
 toast(manuscriptUiText('Die Zwischenablage enthält nur einen Bildverweis. Kopiere das Bild selbst oder füge die Datei ein.',
   'The clipboard contains an image reference only. Copy the bitmap itself or insert the file.'));
}
function notifyImageSelection() {
 toast(manuscriptUiText('Entferne ein Bild über seine Bildoptionen, damit der Text daneben erhalten bleibt.',
   'Remove an image through its image options to protect the surrounding text.'));
}
function selectionTouchesManuscriptImage(range) {
 if (!range) return false;
 const editor = $('#editor');
 const inImage = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(IMAGE_FIGURE_SELECTOR);
 if (inImage(range.startContainer) || inImage(range.endContainer)) return true;
 if (range.startContainer === range.endContainer && range.startOffset === range.endOffset) return false;
 // Restrict an ordinary keystroke or deletion to its own block: no book-wide
 // query while typing. Cross-block edits inspect only the live editor figures.
 const first = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
 if (first?.closest('p,h2,h3,h4,h5,h6,blockquote,li')?.contains(range.endContainer)) return false;
 const probe = document.createRange();
 if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return false;
 try { probe.setStart(range.startContainer, range.startOffset); probe.setEnd(range.endContainer, range.endOffset); }
 catch { return false; }
 return [...editor.querySelectorAll(IMAGE_FIGURE_SELECTOR)].some(figure => probe.intersectsNode(figure));
}
function currentImageEditor() {
 return project && currentView === 'manuscript' && !document.body.classList.contains('library-open') &&
   !editorComposing && !conflict && !creativeActivationRunning;
}
function imageEditorRange() {
 const editor = $('#editor'), selection = getSelection();
 if (selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) return selection.getRangeAt(0);
 if (savedSelection && editor.contains(savedSelection.startContainer) && editor.contains(savedSelection.endContainer)) return savedSelection;
 editor.focus({ preventScroll: true });
 if (selection?.rangeCount && editor.contains(selection.focusNode)) return selection.getRangeAt(0);
 const root = project?.writingMode === 'scenes' ? editor :
   [...editor.querySelectorAll('section[data-scene-id]')].find(item => item.dataset.sceneId === activeScene);
 if (!root?.firstElementChild) return null;
 const range = document.createRange();
 range.selectNodeContents(root.firstElementChild);
 range.collapse(true);
 return range;
}
function captureImageContext(node, { method, range, dropY } = {}) {
 if (!currentImageEditor()) return null;
 const editor = $('#editor');
 const owner = project, sceneBefore = activeScene, chapterBefore = activeChapter, sessionBefore = sessionId, generationBefore = generation;
 const location = ownerOfEditorNode(node);
 const sceneId = owner.writingMode === 'scenes' ? activeScene : location.sceneId;
 const root = owner.writingMode === 'scenes' ? editor : location.sceneRoot;
 const found = sceneId && P.findScene(owner, sceneId);
 const element = node?.nodeType === 1 ? node : node?.parentElement;
 if (!found || !root?.contains(node) || element?.closest('.book-chapter-title,[hidden]')) return null;
 const blocks = found.scene.blocks;
 const live = readBlocks(root);
 if (live.length !== blocks.length || live.some((block, index) => !blockShapeMatches(block, blocks[index]))) return null;
 const bookmarked = range && [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
 const selectionBefore = manuscriptHistorySelection(editor, owner, activeScene);
 const current = () => currentImageEditor() && project === owner && sessionId === sessionBefore &&
   generation === generationBefore && (method === 'drag' || activeScene === sceneBefore && activeChapter === chapterBefore) &&
   found.scene.blocks === blocks && root.isConnected && root.contains(node) &&
   (method !== 'paste' || (() => {
     const next = getSelection()?.rangeCount && getSelection().getRangeAt(0);
     return !!next && [next.startContainer, next.startOffset, next.endContainer, next.endOffset]
       .every((value, index) => value === bookmarked[index]);
   })());
 let direct = element;
 while (direct !== root && direct?.parentElement !== root) direct = direct?.parentElement;
 if (direct === root && range?.startContainer === root)
   direct = root.childNodes[range.startOffset] || root.lastElementChild;
 if (!direct || direct === root || direct.parentNode !== root) return null;
 let index = 0;
 for (let sibling = root.firstChild; sibling && sibling !== direct; sibling = sibling.nextSibling)
   index += readTopLevelBlocks(sibling).length;
 if (direct.matches?.('ol,ul')) {
   const offset = manuscriptHistoryTarget(editor, owner, activeScene, range)?.start;
   const length = readTopLevelBlocks(direct).length;
   if (offset?.sceneId === sceneId && offset.index >= index && offset.index < index + length) index = offset.index;
   else index += Math.max(0, length - 1);
 }
 const before = method === 'drop' ? Number.isFinite(dropY) && dropY < (direct.getBoundingClientRect?.().top + direct.getBoundingClientRect?.().bottom) / 2 :
   range?.collapsed && manuscriptHistoryTarget(editor, owner, activeScene, range)?.start.offset === 0;
 return blocks[index] ? { owner, sceneId, root, index, blocks, before, current, selectionBefore } : null;
}
function captureImageInsertion(range, options) {
 if (!range || (options.method !== 'drop' && selectionTouchesManuscriptImage(range))) return null;
 return captureImageContext(range.startContainer, { ...options, range });
}
function publishManuscriptBlocks(target, afterBlocks, landingIndex, kind, transfer, textChange) {
 if (!target.current() || transfer && !transfer.target.current()) return false;
 const { owner, sceneId, blocks, selectionBefore } = target;
 const found = P.findScene(owner, sceneId);
 const changes = [{ sceneId, beforeBlocks: blocks, afterBlocks }];
 if (transfer) changes.push({ sceneId: transfer.target.sceneId, beforeBlocks: transfer.target.blocks, afterBlocks: transfer.blocks });
 const publication = prepareManuscriptPublication(owner, changes);
 if (!publication || !found) return false;
 const refuseSize = () => {
  toast(manuscriptUiText('Das Speicherlimit für Manuskriptbilder oder die Projektdatei ist erreicht. Verkleinere das Bild oder entferne ein anderes.',
    'The manuscript image or project storage limit has been reached. Resize the image or remove another.'));
  return false;
 };
 const schemaVersion = Math.max(owner.schemaVersion, changes.some(change => change.afterBlocks.some(block => block.image?.position)) ?
   FREE_MANUSCRIPT_IMAGE_SCHEMA : MANUSCRIPT_IMAGE_SCHEMA);
 const projected = { ...owner, schemaVersion, ...(textChange ? {scraps:textChange.completedScraps} : {}),
   chapters: owner.chapters.map(chapter => publication.chapters.get(chapter) || chapter) };
 if (kind === 'insert-image' && projectWork(projected) > editorMemory.current().operationBytes) {
   toast(memoryMessage());
   return false;
 }
 if (changes.some(change => change.afterBlocks.length > 50000) || [...publication.chapters.values()].some(chapter => chapter.blocks.length > 50000) ||
     manuscriptImageDataChars(projected) > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) return refuseSize();
 const scroll = $('.paper-scroll'), scrollBefore = { left: scroll.scrollLeft, top: scroll.scrollTop };
 const beforeText = textOf(found.scene);
 closeEditorHistoryGroup();
 const nearSource = { sceneId, index: Math.min(blocks.length - 1, target.index + 1), offset: 0 };
 const capture = { owner, selection: transfer ? { anchor: nearSource, focus: nearSource } : selectionBefore, kind, span:textChange?.span, changes: new Map() };
 const exactEdits = textChange && new Map([[sceneId,textChange.edit]]);
 const imageParagraphs = imageParagraphsForMutation(changes, !textChange);
 const keys = [...changes.map(change => 'scene:' + change.sceneId), 'core:comments'];
 manuscriptCommand = capture;
 try {
  owner.schemaVersion = schemaVersion;
  for (const [scene, next] of publication.scenes) scene.blocks = next;
  for (const [chapter, mirror] of publication.chapters) chapter.blocks = mirror.blocks;
  if (textChange) {
   owner.scraps = textChange.completedScraps;
   keys.push('core:scraps');
  }
  const commit = changed('editor', transfer ? undefined : { sceneId, scene: found.scene, beforeText, beforeBlocks: blocks, inputType: kind },
    { keys, manuscriptImageEdits: exactEdits, imageParagraphs });
  capture.metadata = { manuscriptImageEdits: exactEdits || new Map(), imageOperation: !!imageParagraphs, commentRebases: commit.commentRebases };
  const landingOwner = transfer ? P.findScene(owner, transfer.target.sceneId) : found;
  if (continuousBook) setMountedBookContext(landingOwner.chapter.id, landingOwner.scene.id);
  renderManuscript(chapter());
  if (textChange) renderChapters();
  refreshEditorEmptyState();
  annotations.refresh(true, commit.editEvidence);
  editorViewport?.refreshPageContent({ chapterId: landingOwner.chapter.id, sceneId: landingOwner.scene.id });
  refreshWorldLinks();
  const point = { sceneId: landingOwner.scene.id, index: landingIndex, offset: textChange?.landingOffset || 0 };
  const landing = { anchor: point, focus: point };
  const restore = () => {
   if (project !== owner || found.scene.blocks !== afterBlocks ||
       (transfer && landingOwner.scene.blocks !== transfer.blocks)) return;
   restoreManuscriptHistorySelection($('#editor'), owner, activeScene, landing);
   scroll.scrollLeft = scrollBefore.left;
   scroll.scrollTop = scrollBefore.top;
  };
  if ($('#modal').open) requestAnimationFrame(restore);
  else restore();
 } finally {
  manuscriptCommand = undefined;
  finishManuscriptCommand(capture);
 }
 return true;
}
function moveImageByPointer(source, destination) {
 const editor = $('#editor');
 if (!source.current() || !editor.contains(destination.block) ||
     !destination.paged && !source.root.contains(destination.block)) return false;
 const range = document.createRange();
 range.selectNodeContents(destination.block);
 range.collapse(destination.before);
 const target = captureImageContext(destination.block, { range, method: 'drag' });
 if (!target || target.owner !== source.owner) return false;
 if (source.sceneId !== target.sceneId) {
  if (!destination.paged) return false;
  const transfer = transferManuscriptImageBlock(source.blocks, source.index, target.blocks, target.index, destination.before);
  if (!transfer) return false;
  return publishManuscriptBlocks(source, transfer.sourceBlocks, transfer.landing, 'drag-image', {
    target, blocks: transfer.destinationBlocks,
  });
 }
 if (target.blocks !== source.blocks) return false;
 const current = source.blocks[source.index].image;
 const image = destination.position ? { ...current, position: destination.position } : current;
 const moved = relocateManuscriptImageBlock(source.blocks, source.index, target.index, destination.before, image,
   { preserveParagraphs: destination.paged });
 if (!moved || moved.index === source.index && sameManuscriptImage(current, image)) return false;
 return publishManuscriptBlocks(source, moved.blocks, moved.landing, 'drag-image');
}
const scrappedPanel = installScrappedPanel({
 getProject:()=>project, tr:manuscriptUiText, notify:toast, onSetIncorporated:updateScrapStatus,
 onEditIdea:editIdea, onPinIdea:pinIdea,
});
function editIdea(owner, id, initialContent = '') {
 if (owner !== project || !currentImageEditor() || $('#modal').open) return;
 editNote(id, {
   idea:true, initialContent,
   initialTitle:initialContent ? manuscriptUiText('Idee aus dem Manuskript','Idea from manuscript') : '',
   onSaved:ref=>{if (owner===project) scrappedPanel.revealIdea(ref.id);},
 });
}
async function pinIdea(owner, id) {
 const binding = { project:owner, projectId:owner.id, sessionId };
 const current = () => owner === project && sessionId === binding.sessionId && currentImageEditor() &&
   !$('#modal').open && owner.notes.some(note => note.id === id);
 if (!current()) return false;
 if (!await flushSave(binding)) {
   if (owner === project) toast(manuscriptUiText('Die Notiz konnte nicht gespeichert werden. Sie wurde nicht angeheftet.',
     'Could not save the note. It was not pinned.'));
   return false;
 }
 if (!current()) return false;
 return pro.pinNote({owner:'book', kind:'note', id});
}
let scrapPending = false;
async function updateScrapStatus(owner, entry, incorporated) {
 if (project !== owner || !owner.scraps?.includes(entry)) return;
 if (scrapPending || conflict) {
   toast(manuscriptUiText('Scrapped kann gerade nicht gespeichert werden. Versuche es nach dem Speichern erneut.',
     'Scrapped cannot be saved right now. Try again after saving.'));
   return;
 }
 const next = setScrapIncorporated(owner.scraps, entry.id, incorporated);
 if (!next) return;
 const binding = {project:owner, projectId:owner.id, sessionId};
 scrapPending = true;
 try {
   owner.scraps = next;
   owner.schemaVersion = Math.max(owner.schemaVersion, requiredScrapSchema(owner));
   changed('scrap-status',undefined,{keys:['core:scraps']});
   const saved = await flushSave(binding);
   if (!recoveryFormOwnerMatches(binding)) return;
   if (!saved) {
     toast(manuscriptUiText('Status geändert, aber noch nicht gespeichert. Der Eintrag bleibt erhalten.',
       'Status changed, but not saved yet. The entry is still kept.'));
     return;
   }
   toast(incorporated ? manuscriptUiText('Als eingebaut markiert.','Marked as incorporated.')
     : manuscriptUiText('Der Eintrag ist wieder offen.','The entry is open again.'));
 } finally { scrapPending = false; }
}
function readPassageSelection(snapshot, extract) {
 if (scrapPending || !currentImageEditor()) return;
 const owner = project, session = sessionId, range = snapshot.restoreRange, editor = $('#editor');
 const guard = () => currentImageEditor() && project === owner && sessionId === session;
 const changedSelection = () => toast(manuscriptUiText('Die Auswahl hat sich geändert. Markiere die Stelle erneut.',
   'The selection changed. Select the passage again.'));
 const points = manuscriptHistoryTarget(editor, owner, activeScene, range);
 const found = points && P.findScene(owner, points.start.sceneId);
 if (!found || owner !== snapshot.projectIdentity || snapshot.sceneId !== found.scene.id) return changedSelection();
 const {start,end} = points, sceneId = found.scene.id, blocks = found.scene.blocks;
 const selectionBefore = manuscriptHistorySelection(editor,owner,activeScene);
 const plan = extract(blocks,start,end,snapshot.rangeText);
 if (!plan || selectionTouchesManuscriptImage(range)) return toast(manuscriptUiText(
   'Bitte markiere nur Text innerhalb einer Szene. Bilder und Szenengrenzen bleiben im Manuskript.',
   'Select text within one scene. Images and scene boundaries remain in the manuscript.'));
 if (snapshot.anchor?.sceneId !== sceneId || snapshot.anchor.start !== plan.edit.start || snapshot.anchor.end !== plan.edit.end)
   return changedSelection();
 const binding = {project:owner, projectId:owner.id, sessionId:session};
 const sameSelection = () => {
   const selection = getSelection(), live = selection?.rangeCount && selection.getRangeAt(0);
   return live && !live.collapsed && live.startContainer === range.startContainer && live.startOffset === range.startOffset &&
     live.endContainer === range.endContainer && live.endOffset === range.endOffset;
 };
 if (!sameSelection() || !snapshot.location.root.isConnected ||
     !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return changedSelection();
 return {owner,range,editor,guard,changedSelection,points,found,start,sceneId,blocks,selectionBefore,plan,binding,sameSelection};
}
function copySelectionAsIdea(snapshot) {
 const passage = readPassageSelection(snapshot, selectedPassage);
 if (passage) editIdea(passage.owner, undefined, passage.plan.edit.expected);
}
async function moveToScrapped(snapshot) {
 const passage = readPassageSelection(snapshot, planScrap);
 if (!passage) return;
 const {owner,range,editor,guard,changedSelection,points,found,start,sceneId,blocks,selectionBefore,plan,binding,sameSelection} = passage;
 scrapPending = true;
 try {
   const initialGeneration = generation;
   const archive = await prepareScrapArchive(owner, found.chapter, found.scene, plan);
   if (!guard()) return;
   if (generation !== initialGeneration || found.scene.blocks !== blocks || !sameSelection()) return changedSelection();
   if (!archive) return toast(manuscriptUiText('Die Scrapped-Sammlung ist voll.','The Scrapped collection is full.'));
   // An interrupted move may temporarily leave two copies, never zero. A concurrent edit,
   // project switch, failed disk write or moved caret cancels the destructive half.
   if (archive.pending !== owner.scraps) {
     const schemaVersion = Math.max(owner.schemaVersion,SCRAPS_SCHEMA);
     if (projectWork({...owner,scraps:archive.pending,schemaVersion}) > editorMemory.current().operationBytes)
       return toast(memoryMessage());
     owner.schemaVersion = schemaVersion;
     owner.scraps = archive.pending;
     changed('scrapped',undefined,{keys:['core:scraps']});
     scrappedPanel.refresh();
   }
   const expectedGeneration = generation;
   const saved = await flushSave(binding);
   if (!guard()) return;
   if (!saved) return toast(manuscriptUiText('Speichern fehlgeschlagen. Der Text bleibt im Manuskript.','Could not save. The text remains in the manuscript.'));
   const current = () => guard() && generation === expectedGeneration && owner.scraps === archive.pending && sameSelection() && found.scene.blocks === blocks &&
     snapshot.location.root.isConnected && editor.contains(range.startContainer) && editor.contains(range.endContainer);
   if (!current()) return toast(manuscriptUiText('Kopie in Scrapped gesichert. Die Auswahl hat sich geändert; im Manuskript wurde nichts entfernt.',
     'Copy saved to Scrapped. The selection changed; nothing was removed from the manuscript.'));
   const target = {owner,sceneId,index:start.index,blocks,selectionBefore,current};
   if (!publishManuscriptBlocks(target,plan.remaining,start.index,'move-to-scrapped',undefined,
     {landingOffset:start.offset, edit:plan.edit, span:points, completedScraps:archive.completed})) return;
   scrappedPanel.refresh();
   const complete = await flushSave(binding);
   if (project === owner) toast(complete ? manuscriptUiText('Nach Scrapped verschoben. Strg+Z stellt die Stelle im Manuskript wieder her.',
     'Moved to Scrapped. Ctrl+Z restores the passage in the manuscript.') : manuscriptUiText('Scrapped-Kopie gespeichert. Das Entfernen im Manuskript konnte nicht gespeichert werden.','Scrapped copy saved. Could not save removal from the manuscript.'));
 } finally { scrapPending = false; }
}
const manuscriptImages = installManuscriptImageControls({
 memory: editorMemory, memoryMessage,
 editor: $('#editor'), toolbar: $('.editor-toolbar'), tr: manuscriptUiText, getSelectionRange: imageEditorRange,
 captureTarget: captureImageInsertion, captureFigure: (figure, options) => captureImageContext(figure, options),
 visibleDropPages: () => editorViewport?.visibleImageDropPages?.(),
 commitDrag: moveImageByPointer, mayFreePlace: () => !$('#editor').closest('.is-paginated'),
 publish: publishManuscriptBlocks, notify: toast, openOptions: openModal,
 closeOptions: () => { $('#modal').close(); scheduleNavigation(); },
});
window.addEventListener('draftbound-language', manuscriptImages.localize);
document.execCommand('defaultParagraphSeparator', false, 'p');
function currentBookTitleForHistory(target) {
  if (project?.writingMode !== 'book' || currentView !== 'manuscript' || document.body.classList.contains('library-open')) return null;
  return bookChapterTitleAtSelection($('#editor'),target);
}

function advanceFromBookTitle(title) {
  const headingChapter=title.parentElement;
  const bodyChapter=headingChapter.classList.contains('book-opening-title-only') ? headingChapter.nextElementSibling : headingChapter;
  const chapterId=bodyChapter?.dataset.chapterId;
 const firstScene=continuousBook ?
   continuousBook.ensureScene(chapterId,project.chapters.find(item=>item.id===chapterId)?.scenes[0]?.id) :
   bodyChapter?.querySelector(':scope > section[data-scene-id]');
  if (firstScene) focusSceneBoundary(firstScene,false);
}

function replaceBookTitleSelection(title,replacement,kind) {
  const owner=project?.chapters.find(chapter=>chapter.id===title.parentElement.dataset.chapterId);
  if (!owner || title.textContent!==owner.title) return;
  const before=owner.title;
  const selection=captureBookTitleSelection(title)||{anchor:0,focus:before.length};
  const start=Math.min(selection.anchor,selection.focus),end=Math.max(selection.anchor,selection.focus);
  const available=500-(before.length-(end-start));
  const normalized=normalizeChapterTitleValue(replacement).value;
  const insertedArray=[];
  let insertedLength=0;
  for (const point of normalized) {
    if (insertedLength+point.length>available) break;
    insertedArray.push(point);insertedLength+=point.length;
  }
  const next=before.slice(0,start)+insertedArray.join('')+before.slice(end);
  if (next===before) return;
  const after={anchor:start+insertedLength,focus:start+insertedLength};
  openingBlankUndo=undefined;
  owner.title=next;
  bookTitleHistory.record(project,owner,before,selection,after,kind);
  refreshBookTitleAfterEdit(title,owner,after);
}

function focusBookTitleAfterBlank(title,removed) {
  restoreBookTitleSelection(title);
  openingBlankUndo = removed ? { owner:project,title } : undefined;
}

function removeBookOpeningBlank(event) {
  if (project?.writingMode !== 'book' || currentView !== 'manuscript') return false;
  const editor = $('#editor'), selection=getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed || !editor.contains(selection.focusNode)) return false;
  const node=selection.focusNode, element=node.nodeType===1 ? node : node.parentElement;
  const root=element?.closest('section[data-scene-id]');
  const paragraph=root?.firstElementChild, chapterRoot=root?.parentElement;
  if (!paragraph?.matches('p') || !(paragraph.contains(node) || (node===root && selection.focusOffset===0)) ||
      !chapterRoot?.matches('.book-chapter:not([hidden])') || root!==chapterRoot.querySelector(':scope > section[data-scene-id]')) return false;
  const headingRoot = chapterRoot.matches('.book-opening-continuation') ? chapterRoot.previousElementSibling : chapterRoot;
  const title = headingRoot?.querySelector(':scope > .book-chapter-title');
  if (!title || title.closest('[hidden],.book-opening-continuation')) return false;
  const current=P.findScene(project,root.dataset.sceneId);
  const before=current?.scene.blocks, blank=before?.[0];
  if (!blank || current.sceneIndex !== 0 || current.chapter.id !== chapterRoot.dataset.chapterId ||
      blank.heading || blank.kind || blank.list || blank.ruleBelow || blank.runs.some(run=>run.text!=='') ||
      paragraph.textContent) return false;

  event.preventDefault();
  const removed = before.length > 1;
  if (removed) {
    const sceneId=current.scene.id;
    const position={sceneId,index:0,offset:0};
    const caret={anchor:position,focus:position};
    const after=before.slice(1);
    const beforeText=textOf(current.scene);
    manuscriptHistory.record({
      owner:project,kind:'book-opening-blank',beforeSelection:caret,afterSelection:caret,
      metadata:{chapterId:headingRoot.dataset.chapterId},
      changes:[{sceneId,beforeBlocks:before,afterBlocks:after,span:{start:position,end:{sceneId,index:1,offset:0}}}],
    });
    current.scene.blocks=after;
    P.syncChapterFromScenes(current.chapter,{copy:false});
    paragraph.remove();
    const rendered = renderedBook?.owner === project && renderedBook.chapters.find(chapter=>chapter.id===current.chapter.id)
      ?.scenes.find(scene=>scene.id===sceneId);
    if (rendered) rendered.blocks=after;
    continuousBook?.edited(root);
    manuscriptHistoryPublishing=true;
    try {
      const commit=changed('editor',{sceneId,scene:current.scene,beforeBlocks:before,beforeText,inputType:'deleteContentBackward'});
      annotations.refresh(false,commit.editEvidence);
    } finally { manuscriptHistoryPublishing=false; }
    largeProse.noteInput();
    refreshEditorEmptyState();
    editorViewport?.refreshPageContent({chapterId:current.chapter.id,sceneId});
  }
  manuscriptInput=undefined;
  focusBookTitleAfterBlank(title,removed);
  return true;
}

function refreshBookTitleAfterEdit(title,owner,selection) {
  const chapterId=owner.id;
  if (title.textContent !== owner.title) title.textContent=owner.title;
  applyChapterTitleStyle(title,owner.titleFormat);
  const rendered = renderedBook?.owner === project && renderedBook.chapters.find(chapter => chapter.id === chapterId);
  if (rendered) { rendered.title=owner.title;rendered.titleFormat=owner.titleFormat; }
  const openingChanged=refreshBookOpeningStructure(title);
  changed('operation',undefined,{keys:['structure']});
  if (chapter() === owner) refreshChapterFields(owner);
  renderChapters();
  manuscriptOutline.refresh();
  refreshBookChapterEstimates();
  editorViewport?.refreshPageContent(openingChanged?undefined:{ chapterId });
  restoreBookTitleSelection(title,selection);
  editorToolbar?.refresh();
}

function navigateBookTitleHistory(title,direction) {
  if (!project || editorComposing) return;
  const chapterId = title.closest('[data-chapter-id]')?.dataset.chapterId;
  if (direction === 'undo' && openingBlankUndo?.title === title && openingBlankUndo.owner === project) {
    openingBlankUndo=undefined;
    const step = manuscriptHistory.prepareNavigation(project,'undo');
    if (step?.kind === 'book-opening-blank' && step.metadata[0]?.chapterId === chapterId &&
        publishManuscriptHistory(project,step,step.selection)) return;
  }
  const owner = project.chapters.find(chapter => chapter.id === chapterId);
  const plan = owner && bookTitleHistory.prepare(project,owner,direction);
  if (!plan?.commit()) return;
  owner.title = plan.text;
  if (plan.format) owner.titleFormat=plan.format;
  else delete owner.titleFormat;
  refreshBookTitleAfterEdit(title,owner,plan.selection);
}

function ownsManuscriptHistory(target) {
  if (!project || currentView !== 'manuscript' || document.body.classList.contains('library-open')) return false;
  const editor = $('#editor');
  return (target === editor || editor.contains(target)) && !target.closest?.('input,textarea,select') && !currentBookTitleForHistory(target);
}

function publishManuscriptHistory(owner, prepared, selection, { formatting = false, focus = true } = {}) {
  if (project !== owner) return false;
  const publication = prepareManuscriptPublication(owner, prepared.changes);
  if (!publication || !prepared.isCurrent() || !prepared.commit()) return false;
  const scroll = $('.paper-scroll');
  const scrollBefore = { left: scroll.scrollLeft, top: scroll.scrollTop };
  const wordCountBefore = formatting ? 0 : totalWords();
  for (const [scene, blocks] of publication.scenes) scene.blocks = blocks;
  for (const [chapter, replacement] of publication.chapters) chapter.blocks = replacement.blocks;
  manuscriptHistoryPublishing = true;
  try {
    const ids = prepared.changes.map(change => change.sceneId);
    if (formatting) {
      for (const [scene, blocks] of publication.scenes) observedManuscriptBlocks.set(scene.id, blocks);
      generation++;
      noteRecoveryChange(new Map(),'manuscript-format',undefined,undefined,{keys:ids.map(id => 'scene:' + id)});
      storeRecovery();setSaveStatus();clearTimeout(saveTimer);saveTimer=setTimeout(save,450);
    } else {
      const delta = totalWords() - wordCountBefore;
      A.recordWritingEdit(owner,{date:localDay(),source:'restore',addedWords:Math.max(0,delta),deletedWords:Math.max(0,-delta)});
      if (prepared.kind === 'review' || prepared.kind === 'replace-all') {
        const metadata = Array.isArray(prepared.metadata) ? prepared.metadata : [];
        const inverseRebases = metadata.find(item => item?.commentRebases)?.commentRebases;
        const result = changed('review',undefined,{sceneIds:ids,inverseRebases});
        if (prepared.kind === 'replace-all') metadata[0].commentRebases = result.commentRebases;
      } else {
        const direction = prepared.direction === 'redo' ? 'historyRedo' : 'historyUndo';
        const sequence = ++editorInputSequence;
        const imageMove = prepared.metadata?.find(item => item?.manuscriptImageEdits);
        const heading = prepared.metadata?.find(item=>item?.headingEdit);
        const forward = heading?.headingEdit;
        const edit = forward && (prepared.direction==='redo' ? forward :
          {start:forward.start,end:forward.start+forward.replacement.length,expected:forward.replacement,replacement:forward.expected});
        const imageEdits = imageMove && new Map([...imageMove.manuscriptImageEdits].map(([sceneId, forward]) => [
          sceneId, !forward || prepared.direction === 'redo' ? forward :
            { start: forward.start, end: forward.start + forward.replacement.length, expected: forward.replacement, replacement: forward.expected }
        ]));
        const imageParagraphs = imageParagraphsForMutation(prepared.changes, imageMove?.imageOperation);
        const result = changed('restore',{...(imageMove ? {} : {sceneId:ids[0]}),historyInput:true,inputType:direction,headingEdit:edit},
          {keys:[...ids.map(id => 'scene:' + id),'core:comments','core:writingProgress','core:statistics'],
            inverseRebases:heading?.commentRebases || imageMove?.commentRebases, manuscriptImageEdits:imageEdits, imageParagraphs});
        if (imageMove) imageMove.commentRebases=result.commentRebases;
        else if (heading) heading.commentRebases=result.commentRebases;
        else for (const id of ids) {
          finishManuscriptHistoryComments(direction,sequence,id,P.findScene(owner,id)?.scene,result);
        }
      }
    }
  } finally { manuscriptHistoryPublishing = false; }

  const anchorOwner = selection?.focus && P.findScene(owner, selection.focus.sceneId);
  if (anchorOwner && continuousBook) setMountedBookContext(anchorOwner.chapter.id, anchorOwner.scene.id);
  if (anchorOwner && owner.writingMode !== 'book') {
    activeChapter = anchorOwner.chapter.id;
    activeScene = anchorOwner.scene.id;
    refreshChapterFields(anchorOwner.chapter);
  }
  try { renderManuscript(chapter()); }
  catch { renderedBook = undefined; renderManuscript(chapter()); }
  if (!formatting) renderChapters();
  refreshEditorEmptyState();
  refreshWorldLinks();
  editorViewport?.refreshPageContent({ chapterId:chapter()?.id,sceneId:activeScene });
  if (focus) {
    if (continuousBook && selection?.anchor) {
      const first=P.findScene(owner,selection.anchor.sceneId);
      if (first) continuousBook.ensureScene(first.chapter.id,first.scene.id);
    }
    const restored=restoreManuscriptHistorySelection($('#editor'),owner,activeScene,selection);
    if (!restored) $('#editor').focus({preventScroll:true});
    scroll.scrollLeft = scrollBefore.left;
    scroll.scrollTop = scrollBefore.top;
    if (restored && continuousBook && getSelection()?.rangeCount) {
      const caret=getSelection().getRangeAt(0).cloneRange();
      const bounds=scroll.getBoundingClientRect(), point=caret.getBoundingClientRect();
      if (point.top < bounds.top || point.bottom > bounds.bottom)
        revealManuscriptRange(caret,beginEditorNavigation());
    }
  }
  annotations.refresh(true);
  scheduleManuscriptFormatControls();
  editorToolbar?.refresh();
  return true;
}

function navigateManuscriptHistory(direction) {
  if (editorComposing || !project) return;
  const step = manuscriptHistory.prepareNavigation(project, direction);
  if (!step) return;
  if (step.kind === 'review' && features.changeHistory(direction, true)) return;
  const published = publishManuscriptHistory(project, { ...step, direction }, step.selection);
  if (published && direction === 'redo' && step.kind === 'book-opening-blank') {
    const id = step.metadata[0]?.chapterId;
    const title = id && $('#editor .book-chapter[data-chapter-id="'+CSS.escape(id)+'"] > .book-chapter-title');
    if (title) focusBookTitleAfterBlank(title,true);
  }
}

function restoreNamedManuscriptFormat(direction) {
  if (editorComposing || !project || $('#modal').open) return;
  const step = manuscriptHistory.prepareNamed(project, direction);
  if (step) publishManuscriptHistory(project, step, step.selection, { formatting:true });
}

function manuscriptBatchRange() {
  const editor = $('#editor'), selection = getSelection();
  if (!project || !['book','chapter'].includes(project.writingMode) || editorComposing || currentView !== 'manuscript' ||
      document.body.classList.contains('library-open') || $('#modal').open ||
      !(ownsManuscriptHistory(document.activeElement) || $('.editor-toolbar').contains(document.activeElement))) return null;
  const live = selection?.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode);
  const range = live ? selection.getRangeAt(0) : savedSelection;
  if (!range || range.collapsed || !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
  if (continuousBook?.hasGap(range)) return null;
  return { editor, selection, range, live };
}

function showsManuscriptFormatAction() {
  const candidate = manuscriptBatchRange();
  if (!candidate) return false;
  const { editor, range } = candidate;
  let count = 0;
  for (const sceneRoot of editor.querySelectorAll('section[data-scene-id]')) {
    if (sceneRoot.closest('[hidden],.book-opening-title-only') || !range.intersectsNode(sceneRoot)) continue;
    if (++count === 2) return true;
  }
  return false;
}

function scheduleManuscriptFormatControls() {
  if (manuscriptFormatFrame !== undefined) return;
  manuscriptFormatFrame = requestAnimationFrame(() => {
    manuscriptFormatFrame = undefined;
    const availability = manuscriptHistory.availability(project);
    const open = !!project && currentView === 'manuscript' && !document.body.classList.contains('library-open') && !$('#modal').open;
    manuscriptFormatAction.hidden = !showsManuscriptFormatAction();
    manuscriptFormatUndo.hidden = !open || !availability.namedUndo;
    manuscriptFormatRedo.hidden = !open || !availability.namedRedo;
  });
}

function capturedFormattingSelection(candidate, resolved) {
  const from = resolved.slices[0], to = resolved.slices.at(-1);
  const start = { sceneId:from.sceneId, ...from.slice.start };
  const end = { sceneId:to.sceneId, ...to.slice.end };
  const backward = resolved.direction === 'backward' || (!candidate.live && savedSelectionBackwards);
  return backward ? { anchor:end, focus:start } : { anchor:start, focus:end };
}

function reserveProjectedSaveBytes(owner,payload,saveRange) {
  const project = payload.project;
  const encoder = new TextEncoder();
  const size = value => encoder.encode(JSON.stringify(value)).length;
  const latestTimestamp = '9999-12-31T23:59:59.999Z';
  const titleGrowth = bookTitleHistory.saveGrowth(owner);
  if (!saveRange.hasHistory && !titleGrowth) return 0;
  // JSON counter widths may grow between Apply and an old Undo or Redo.
  const largestCounter = Number.MAX_SAFE_INTEGER;
  let reserve = titleGrowth + size(largestCounter) - size(payload.version);
  if (payload.recoveryGeneration !== undefined) reserve += size(largestCounter) - size(payload.recoveryGeneration);
  for (const sceneId of saveRange.scenes.keys()) {
    const target = P.findScene(project,sceneId);
    if (target) {
      // A history write can update the scene timestamp and the mirror delimiter.
      reserve += 1 + Math.max(0,size({modifiedAt:latestTimestamp}) - size({modifiedAt:target.scene.modifiedAt}));
    }
  }
  // Ordinary rebases can expand the current range only by inserted text.
  // Corrections may restore an earlier anchor, so allow the scene bound there.
  for (const comment of project.comments || []) {
    const scene = saveRange.scenes.get(comment.sceneId);
    if (!scene) continue;
    const anchor = comment.anchor;
    const endpoint = { ...anchor,start:largestCounter,end:largestCounter,quote:'',
      prefix:String.fromCharCode(0).repeat(32),suffix:String.fromCharCode(0).repeat(32),state:'orphaned',
      reason:'background-rebase-failed',orphanedAt:latestTimestamp };
    const sceneQuoteBytes = scene.serializedBlocks + 12;
    // Escaped JSON uses at most six bytes per UTF-16 code unit.
    const ordinaryQuoteBytes = 6 * (Math.max(0,anchor.end - anchor.start) + scene.quoteGrowth);
    const quoteBytes = Math.max(size(anchor.quote) - 2,
      scene.mayRestoreQuote ? sceneQuoteBytes : Math.min(sceneQuoteBytes,ordinaryQuoteBytes));
    reserve += Math.max(0,size(endpoint) + quoteBytes - size(anchor));
    reserve += Math.max(0,size({modifiedAt:latestTimestamp}) - size({modifiedAt:comment.modifiedAt}));
  }
  if (saveRange.scenes.size && hasLegacyAnalysisHints(project)) reserve += size(project.authorAnalysis);
  return reserve;
}

async function openManuscriptFormat() {
  const candidate = manuscriptBatchRange();
  if (!candidate) return;
  const { editor, range, live, selection } = candidate;
  const resolved = resolveManuscriptSelection({ editor, project, range, selection,
    anchorNode:live ? selection.anchorNode : undefined, focusNode:live ? selection.focusNode : undefined,
    activeChapterId:activeChapter, activeSceneId:activeScene });
  if (!resolved || resolved.slices.length < 2) {
    toast(manuscriptUiText('Die Auswahl konnte nicht sicher gelesen werden.', 'The selection could not be read safely.'));
    return;
  }
  const selectionBookmark = capturedFormattingSelection(candidate,resolved);
  const scroll = $('.paper-scroll'), scrollBefore = { left:scroll.scrollLeft,top:scroll.scrollTop };
  const owner = project, startGeneration = generation, startSession = sessionId, scopedChapter = activeChapter;
  const current = () => project === owner && generation === startGeneration && sessionId === startSession &&
    owner.writingMode === resolved.mode && currentView === 'manuscript' &&
    (resolved.mode !== 'chapter' || scopedChapter === activeChapter);
  const stale = () => manuscriptUiText('Die Auswahl hat sich geändert. Wähle den Text erneut aus.', 'The selection has changed. Select the text again.');
  const body = openModal(manuscriptFormatTitle());
  manuscriptHistory.boundary();
  const restore = () => {
    if (project === owner && currentView === 'manuscript' && !$('#modal').open) {
      restoreManuscriptHistorySelection(editor,owner,activeScene,selectionBookmark);
      scroll.scrollLeft = scrollBefore.left;
      scroll.scrollTop = scrollBefore.top;
    }
    scheduleManuscriptFormatControls();
  };
  const abort = showManuscriptFormatForm(body, {
    mode:resolved.mode, sceneCount:resolved.slices.length, summary:resolved.summary,
    cancel:() => closeModal(),
    apply:async (setters,signal,notify) => {
      if (!current()) { notify(stale()); return; }
      let prepared;
      try {
        const copyBytes = projectWork(owner);
        const workBudget = () => editorMemory.current().operationBytes - copyBytes;
        prepared = await manuscriptHistory.prepareFormat(owner,{slices:resolved.slices,setters,selection:selectionBookmark,signal,
          workBudget:window.writingDesktop ? workBudget : undefined});
      } catch (error) {
        if (signal.aborted) return;
        if (error?.code === 'E_EDITOR_MEMORY') { notify(memoryMessage()); return; }
        if (error?.code === 'E_MANUSCRIPT_SEGMENTS') {
          notify(manuscriptUiText('Die Formatierung würde die Textsegmentgrenze eines Absatzes überschreiten.',
            'Formatting would exceed a paragraph’s text segment limit.'));
          return;
        }
        notify(manuscriptUiText('Die Auswahl lässt sich im aktuellen Bearbeitungsverlauf nicht sicher formatieren.',
          'The selection cannot be formatted safely with the current editing history.'));
        return;
      }
      if (signal.aborted) return;
      if (!current() || (prepared && !prepared.isCurrent())) { notify(stale()); return; }
      if (!prepared) { modalCancel=undefined; await closeModal(); restore(); return; }
      const publication = prepareManuscriptPublication(owner,prepared.changes);
      if (!publication) { notify(stale()); return; }
      const draft = { ...owner, chapters:owner.chapters.map(chapter => publication.chapters.get(chapter) || chapter) };
      const payload = makeProjectSavePayload(draft);
      const required = projectWork(draft) + prepared.projectedBytes;
      if (required > editorMemory.current().operationBytes) { notify(memoryMessage()); return; }
      const bytes = await background.run('measure-save-payload',payload);
      if (signal.aborted) return;
      if (required > editorMemory.current().operationBytes) { notify(memoryMessage()); return; }
      const historyBytes = bytes + prepared.saveRange.growth + reserveProjectedSaveBytes(owner,payload,prepared.saveRange);
      if (!Number.isSafeInteger(historyBytes) || historyBytes * 2 + prepared.projectedBytes > editorMemory.current().operationBytes) {
        notify(memoryMessage());
        return;
      }
      if (!current() || !publishManuscriptHistory(owner,prepared,selectionBookmark,{formatting:true,focus:false})) {
        notify(stale()); return;
      }
      modalCancel=undefined;
      await closeModal();
      restore();
    },
  });
  modalCancel = () => { abort(); requestAnimationFrame(restore); };
}
function editorSelection(){
 scheduleManuscriptFormatControls();
 const editor = $('#editor'), selection = window.getSelection();
 if (!selection?.rangeCount || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return;
 savedSelection = selection.getRangeAt(0).cloneRange();
 savedSelectionBackwards = !savedSelection.collapsed && selection.anchorNode === savedSelection.endContainer &&
  selection.anchorOffset === savedSelection.endOffset;
 if (project?.writingMode === 'book' && currentView === 'manuscript' && editor.contains(document.activeElement)) {
  const title = bookChapterTitleForFormattingRange(savedSelection,editor);
  const location = ownerOfEditorNode(title || selection.focusNode);
  setMountedBookContext(location.chapterId, location.sceneId);
  manuscriptOutline.noteSelection(title || selection.focusNode);
 }
}
document.addEventListener('selectionchange',editorSelection);
function restoreEditorSelection(){
 const editor=$('#editor'),selection=window.getSelection();
 // A live editor selection wins over the last asynchronous selectionchange
 // snapshot, particularly when a keyboard command follows a new selection.
 const current=selection?.rangeCount&&editor.contains(selection.anchorNode)&&editor.contains(selection.focusNode)?selection.getRangeAt(0).cloneRange():undefined;
 const backwards=current ? !current.collapsed&&selection.anchorNode===current.endContainer&&selection.anchorOffset===current.endOffset : savedSelectionBackwards;
 const range=current||savedSelection?.cloneRange();
 const title = project?.writingMode==='book' && bookChapterTitleForFormattingRange(range,editor);
 if (title) {
  if (title.contains(range.startContainer) && !title.contains(range.endContainer)) range.setEnd(title,title.childNodes.length);
  title.focus({preventScroll:true});
  if (backwards) selection.setBaseAndExtent(range.endContainer,range.endOffset,range.startContainer,range.startOffset);
  else {selection.removeAllRanges();selection.addRange(range);}
  if (!title.contains(selection.anchorNode) || !title.contains(selection.focusNode)) {
   const end=title.textContent.length;
   restoreBookTitleSelection(title,{anchor:backwards?end:0,focus:backwards?0:end});
  }
  return title;
 }
 editor.focus();
 if(range&&editor.contains(range.startContainer)&&editor.contains(range.endContainer)){
  if(backwards)selection.setBaseAndExtent(range.endContainer,range.endOffset,range.startContainer,range.startOffset);
  else{selection.removeAllRanges();selection.addRange(range);}
 }
}
function formatBookTitle(title,command,value) {
 if (!isChapterTitleFormatCommand(command)) return;
 const owner = project.chapters.find(chapter=>chapter.id===title.parentElement.dataset.chapterId);
 if (!owner) return;
 const before = owner.titleFormat;
 const format = changeChapterTitleFormat(before,command,value,chapterTitleToggleState(getComputedStyle(title)));
 if (JSON.stringify(before)===JSON.stringify(format)) return;
 const selection = captureBookTitleSelection(title);
 openingBlankUndo=undefined;
 if (format) owner.titleFormat=format;
 else delete owner.titleFormat;
 bookTitleHistory.record(project,owner,owner.title,selection,selection,'title-format',{beforeFormat:before});
 refreshBookTitleAfterEdit(title,owner,selection);
}
function protectedSelection(){
 if(project?.writingMode==='scenes')return false;
 const selection=getSelection();
 if(!selection?.rangeCount||selection.isCollapsed)return false;
 const editor=$('#editor'),range=selection.getRangeAt(0);
 const owner=node=>(node.nodeType===1?node:node.parentElement)?.closest('section[data-scene-id]');
 const from=owner(range.startContainer),to=owner(range.endContainer);
 if(project?.writingMode==='book'&&bookChapterTitleForRange(range,editor))return false;
 const crossesTitle=project?.writingMode==='book'&&(!from||from!==to)&&
  [...editor.querySelectorAll('.book-chapter-title')].some(title=>range.intersectsNode(title));
 const crosses=crossesTitle||continuousBook?.hasGap(range)||from!==to&&(from||to)||
  [...editor.querySelectorAll('section[data-scene-id]')].filter(node=>range.intersectsNode(node)).length>1;
 if(crosses)toast(t('Kapitel- und Szenengrenzen bleiben erhalten. Bearbeite den Text innerhalb eines Abschnitts.'));
 return !!crosses;
}
function formatCommand(command,value){
 if(!project||editorComposing)return;
 const title=restoreEditorSelection();
 if(title){formatBookTitle(title,command,value);return;}
 if(protectedSelection())return;
 if (selectionTouchesManuscriptImage(getSelection()?.rangeCount ? getSelection().getRangeAt(0) : null)) {
   notifyImageSelection();return;
 }
 const result=runManuscriptCommand(command, () => command==='character-font'
  ? applyCharacterFont($('#editor'),value)
  : executeEditorCommand($('#editor'),command,value,{locale:project.language,formatClipboard:editorFormatClipboard}));
 if(command==='copyFormatting'&&result)toast(t('Formatierung kopiert','Formatting copied'));
 editorSelection();editorToolbar?.refresh();
}
for(const[command,label,english,icon]of[['insertUnorderedList','Aufzählung','Bulleted list','•'],['insertOrderedList','Nummerierte Liste','Numbered list','1.'],['outdent','Einzug verkleinern','Decrease indent','←'],['indent','Einzug vergrößern','Increase indent','→']]){registerTranslation(label,english);const button=el('button','',icon);button.type='button';button.dataset.format=command;button.title=label;button.setAttribute('aria-label',label);$('.format-controls').append(button);}
document.querySelectorAll('[data-format]').forEach(b=>{b.addEventListener('mousedown',e=>e.preventDefault());b.addEventListener('click',()=>formatCommand(b.dataset.format));});
registerTranslation('Trennlinie unter Absatz', 'Rule below paragraph');
const heading=el('select');heading.id='paragraph-style';heading.setAttribute('aria-label','Absatzformat');
for(const [value,label] of [['p','Text'],['h2','Überschrift 2 (Titel)'],['h3','Untertitel'],['h4','Zwischenüberschrift'],['h5','Kleine Überschrift'],['h6','Abschnittstitel'],['blockquote','Zitat'],['toggleParagraphRule','Trennlinie unter Absatz']]){
  const option=el('option','',t(label));option.value=value;heading.append(option);
}
$('.format-controls').append(heading);
heading.addEventListener('change',()=>{
  if(heading.value!=='toggleParagraphRule'){formatCommand('formatBlock',heading.value);return;}
  formatCommand('toggleParagraphRule');
  editorToolbar?.refresh();
});
function characterFont(values){formatCommand('character-font',values);}
$('#font-size').title=t('Schriftgröße der Auswahl oder nächsten Eingabe (6–72 pt)');
$('#font-size').addEventListener('change',e=>{if(!project)return;const size=Number(e.target.value);if(!Number.isFinite(size)||size<6||size>72){editorToolbar?.refresh();return toast(t('Wähle eine Schriftgröße zwischen 6 und 72 pt.'));}characterFont({fontSize:size});});
function manuscriptFormatButton(id, label, action) {
  const button = el('button','manuscript-format-action',label);
  button.type = 'button';button.id = id;button.hidden = true;
  button.addEventListener('mousedown',event => event.preventDefault());
  button.addEventListener('click',action);
  $('.format-controls').append(button);
  return button;
}
const manuscriptFormatAction = manuscriptFormatButton('manuscript-format-action',manuscriptUiText('Auswahl formatieren …','Format selection …'),openManuscriptFormat);
const manuscriptFormatUndo = manuscriptFormatButton('manuscript-format-undo',
  manuscriptUiText('Auswahlformatierung rückgängig','Undo selection formatting'),() => restoreNamedManuscriptFormat('undo'));
const manuscriptFormatRedo = manuscriptFormatButton('manuscript-format-redo',
  manuscriptUiText('Auswahlformatierung wiederholen','Redo selection formatting'),() => restoreNamedManuscriptFormat('redo'));
document.addEventListener('focusin',scheduleManuscriptFormatControls);
editorToolbar=createEditorToolbar({editor:$('#editor'),toolbar:$('.editor-toolbar'),paragraphSelect:heading,fontFamilySelect:$('#font-family'),fontSizeInput:$('#font-size'),getProject:()=>project});
const marksButton=el('button','','¶');marksButton.type='button';marksButton.id='formatting-marks-toggle';marksButton.setAttribute('aria-label','Formatierungszeichen');registerTranslation('Formatierungszeichen','Formatting marks');$('.format-controls').append(marksButton);
editorGuides=createEditorGuides({editor:$('#editor'),scroll:$('.paper-scroll'),column:$('.editor-column'),button:marksButton,getProject:()=>project,getPageGeometry:()=>editorViewport?.pageGeometry()});
editorViewport=createEditorViewport({
 paper:$('.paper'),scroll:$('.paper-scroll'),editor:$('#editor'),footer:$('.editor-footer'),getProject:()=>project,
 memory:editorMemory, pageToggle:$('#page-view-toggle'),isVisible:()=>currentView==='manuscript'&&!document.body.classList.contains('library-open'),
 onPageModeChange:paged=>{
  editorOptimization.unbind('page-view');
  continuousBook?.refresh();
  if(paged)disconnectBookChapterSizeTracking();
  else if(project?.writingMode==='book')refreshBookChapterEstimates();
  editorOptimization.bind();
  editorGuides?.projectChanged();
 },
 onGeometryChange:()=>{annotations.invalidateGeometry();window.dispatchEvent(new Event('draftbound-editor-geometry'));},
});
window.addEventListener('draftbound-editor-geometry',refreshBookChapterEstimates);
window.addEventListener('resize',refreshBookChapterEstimates,{passive:true});
workspacePaneControls=createWorkspacePaneControls({document,isCompactNavigation:()=>window.matchMedia('(max-width: 940px)').matches,isCompactInspector:()=>window.matchMedia('(max-width: 1110px)').matches,isFocusMode:()=>document.body.classList.contains('focus-mode'),exitFocusMode:()=>setFocusMode(false),panes:[{name:'navigation',hiddenClass:'navigation-hidden',container:$('#sidebar'),toggle:$('#navigation-toggle'),chevron:$('#navigation-toggle .pane-chevron')},{name:'inspector',hiddenClass:'inspector-hidden',container:$('#inspector'),toggle:$('#inspector-toggle'),chevron:$('#inspector-toggle .pane-chevron')}]});
$('#layout-button').addEventListener('click',()=>layoutModal('textWidth'));
$('#font-family').addEventListener('change', e => { if(e.target.value)characterFont({fontFamily:e.target.value}); });
$('#theme-toggle').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', { saveToDesktop: true }));
$('#dictionary-button').addEventListener('click', dictionaryModal);
$('#review-button').addEventListener('click', features.review);
$('#import-button').addEventListener('click', features.importFile);
$('#editor').spellcheck = false;

function bindChapterMove(button, direction) {
  let pointer, keyboard;
  function capture() {
    const source = activeChapter, session = sessionId;
    const index = project?.chapters.findIndex(item => item.id === source) ?? -1;
    const neighbor = project?.chapters[index + direction]?.id;
    if (button.disabled || index < 0 || !neighbor) return () => false;
    const owner = new WeakRef(project);
    return () => owner.deref() === project && session === sessionId && activeChapter === source &&
      project.chapters[index]?.id === source && project.chapters[index + direction]?.id === neighbor;
  }
  button.addEventListener('pointerdown', event => {
    if (event.button === 0 && event.isPrimary !== false) pointer = { id: event.pointerId, valid: capture() };
  });
  button.addEventListener('pointercancel', event => {
    if (pointer?.id === event.pointerId) pointer = undefined;
  });
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || (event.key === ' ' && !event.repeat)) keyboard = capture();
  });
  button.addEventListener('keyup', event => {
    if (!keyboard || (event.key !== 'Enter' && event.key !== ' ')) return;
    // Space activates the button after keyup. Expire an unconsumed key press after the default action.
    const pending = keyboard;
    setTimeout(() => { if (keyboard === pending) keyboard = undefined; }, 0);
  });
  button.addEventListener('blur', () => { pointer = keyboard = undefined; });
  button.addEventListener('click', event => {
    if (!project || button.disabled) return;
    if (event.pointerType || event.detail > 0) {
      const press = pointer;
      pointer = undefined;
      if (!press || (event.pointerId != null && press.id !== event.pointerId) || !press.valid()) return;
    } else if (keyboard) {
      const valid = keyboard;
      keyboard = undefined;
      if (!valid()) return;
    }
    moveChapter(direction);
  });
}
bindChapterMove($('#move-up'), -1);
bindChapterMove($('#move-down'), 1);
$('#delete-chapter').addEventListener('click', () => { const c=chapter();if(!c)return;try{P.deleteChapter(project,c.id);}catch(e){toast(e.message);return;}changed();loadChapter();renderChapters();toast(t('Kapitel im Papierkorb.')); });
function setFocusMode(enabled) {
  document.body.classList.toggle('focus-mode', enabled);
  $('#focus-button').setAttribute('aria-pressed', String(enabled));
  workspacePaneControls?.sync();
}
$('#focus-button').addEventListener('click', () => setFocusMode(!document.body.classList.contains('focus-mode')));
$('#add-note').addEventListener('click', () => editNote()); $('#add-world').addEventListener('click', () => editWorld());
$('#world-filters').addEventListener('click', e => { const b = e.target.closest('[data-category]'); if (!b) return; category = b.dataset.category; document.querySelectorAll('[data-category]').forEach(n => n.classList.toggle('active', n === b)); renderWorld(); });
$('#search-button').addEventListener('click', search); $('#export-button').addEventListener('click', exportModal);
$('#backup-button').addEventListener('click', backupModal);
function rescueOpenProject(asText) {
  if (!project) return;
  const english = uiLanguage() === 'en';
  try {
    const data = asText ? new Blob(emergencyManuscriptParts(project, english), { type:'text/plain;charset=utf-8' }) : emergencyBackup(writingViews.durable(project));
    download(data, `${filename()}-Draftbound-${english ? 'Rescue' : 'Rettung'}.${asText ? 'txt' : 'json'}`);
  } catch {
    toast(asText ? manuscriptUiText('Textrettung fehlgeschlagen. Versuche die JSON-Kopie.', 'Text rescue failed. Try the JSON copy.')
      : manuscriptUiText('JSON-Kopie fehlgeschlagen. Versuche die Textrettung.', 'JSON copy failed. Try rescuing the text.'));
  }
}
$('#restart-recovery').addEventListener('click', () => {
  if (!project || !recoveryAvailable || !recoveryStartupFailed || saving || reopening || conflict || saveError ||
      recoveryRetryEpoch === recoveryStartEpoch) return;
  if (recoveryJournal?.stats().sessionLost) restartLostRecoveryJournal(recoveryJournal);
  else if (!recoveryJournal) void startRecoveryJournal();
});
$('#rescue-backup').addEventListener('click', () => rescueOpenProject(false));
$('#rescue-text').addEventListener('click', () => rescueOpenProject(true));
$('#nav-back').addEventListener('click',()=>navigateWorkspace(-1));$('#nav-forward').addEventListener('click',()=>navigateWorkspace(1));
window.addEventListener('mousedown',e=>{if(e.button===3||e.button===4)e.preventDefault();});window.addEventListener('mouseup',e=>{if(e.button===3||e.button===4){e.preventDefault();if(!window.writingDesktop)navigateWorkspace(e.button===3?-1:1);}});
$('#modal-close').addEventListener('click', closeModal); $('#modal').addEventListener('cancel', e => { e.preventDefault(); closeModal(); });
document.addEventListener('keydown',event=>{if(!event.defaultPrevented&&event.key==='Escape'&&$('#modal').open&&$('#modal').classList.contains('language-review-panel')){event.preventDefault();closeModal();}});
async function reopenDiskProject() {
  const owner = project, session = sessionId, revision = generation;
  const message = manuscriptUiText('Die Datei konnte nicht sicher neu geladen werden. Sichere deine Änderungen als Kopie.',
    'Could not safely reopen the file. Save a copy of your edits.');
  reopening = true;
  const inert = document.body.inert;
  document.body.inert = true;
  setSaveStatus();
  try {
    if (!await flushRecoveryJournalForSwitch()) return;
    const unchanged = captureReplacementGuard(true);
    if (owner !== project || session !== sessionId || revision !== generation || !unchanged()) throw new Error(message);
    // Keep the request ID across missing POST replies and interrupted follow-up GETs.
    reopenRequest ??= crypto.randomUUID();
    const response = await fetch('/api/project/reopen', {
      method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ sessionId:session, projectId:owner.id, requestId:reopenRequest }),
    });
    const result = await response.json();
    if (!response.ok || owner !== project || session !== sessionId || result.projectId !== owner.id ||
        typeof result.sessionId !== 'string' || !result.sessionId || result.sessionId === session) throw new Error(message);
    const guard = data => unchanged(data) && (!data || data.sessionId === result.sessionId);
    if (!await initializeProject(guard, true)) throw new Error(message);
  } catch {
    if (owner === project && session === sessionId) { saveError = message; storeRecovery(); }
  } finally { document.body.inert = inert; reopening = false; setSaveStatus(); }
}
$('#retry-save').addEventListener('click', async () => {
  if (reopening) return;
  if (!conflict) {
    if (projectStorage.required && !projectStorage.requested) {
      if (!confirmModularStorage()) return;
      projectStorage.requested = true;
    }
    await flushSave();
    return;
  }
  if (!confirm(manuscriptUiText('Offene Änderungen verwerfen und den gespeicherten Stand neu laden? Sichere deine Änderungen vorher als Kopie.',
    'Discard unsaved edits and reload the saved version? Save a copy of your edits first.'))) return;
  if (diskConflict) return reopenDiskProject();
  clearTimeout(recoveryTimer);
  recoveryEpoch++;
  const discardedGeneration = generation;
  try {
    await Promise.all([browserDraftSlot.clear(), restoredBrowserDraft?.remove()]);
    if (generation !== discardedGeneration) return;
    generation = savedGeneration;
    location.reload();
  } catch (error) { toast(error.message); }
});
const help=createHelp({getContext:()=>{const focused=document.activeElement?.closest('[data-view]')?.dataset.view;if(focused)return{board:'chapters'}[focused]||focused;if($('#modal').open)return $('#modal').dataset.helpTopic||null;return currentWorldId?'world':({board:'chapters'}[currentView]||currentView);}});
const helpButton=el('button','quiet-button',t('Draftbound-Handbuch'));helpButton.type='button';helpButton.id='help-button';helpButton.addEventListener('click',()=>help.open());$('.sidebar-bottom').append(helpButton);
const findBar = el('div', 'document-find');
findBar.hidden = true;
let findInput = el('input');
const findStatus = el('output'), findControls = el('div','search-options');
findInput.type = 'search';
findStatus.setAttribute('role', 'status');
findStatus.setAttribute('aria-live', 'polite');
findBar.append(findInput, findStatus);
$('.paper-scroll').before(findBar);
const searchHighlighter = createSearchHighlighter({editor:$('#editor')});
const findOptions = {};
let editorSearch, findOrigin, findIndex = 0, findRequest = 0, findTimer, findPromise;
let findOverview;
for (const [key, de, en] of SEARCH_OPTIONS) {
  const label = el('label'), checkbox = el('input');
  checkbox.type = 'checkbox';
  label.append(checkbox, el('span', '', searchLabel(de, en)));
  checkbox.addEventListener('change', () => {
    findOptions[key] = checkbox.checked;
    findIndex = 0;
    refreshFindMatches({reveal: true});
  });
  findControls.append(label);
}
function closeFind({restore = true} = {}) {
  beginEditorNavigation();
  ++findRevealGeneration;
  ++findRequest;
  clearTimeout(findTimer);
  findPromise = undefined;
  findBar.hidden = true;
  editorSearch?.dispose();
  editorSearch = undefined;
  findOverview?.dispose();
  findOverview = undefined;
  const previousFindInput = findInput;
  findInput = previousFindInput.cloneNode(false);
  findInput.value = previousFindInput.value;
  previousFindInput.replaceWith(findInput);
  const editor = $('#editor');
  if (restore) {
    editor.focus({preventScroll: true});
    const origin = findOrigin?.range;
    if (origin && project === findOrigin.project && chapter()?.id === findOrigin.chapterId &&
        scene()?.id === findOrigin.sceneId && editor.contains(origin.startContainer) && editor.contains(origin.endContainer)) {
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(origin);
      savedSelection = origin.cloneRange();
    }
  }
  findOrigin = undefined;
  findIndex = 0;
}
function updateFindStatus() {
  const count = editorSearch?.count ?? 0;
  findStatus.textContent = count ? `${findIndex + 1}/${count} ${searchLabel('Treffer','results')}` :
    findInput.value ? searchLabel('Keine Treffer', 'No matches') : '';
}
function refreshFindMatches({reveal = false, delay = 0} = {}) {
  if (!editorSearch || findBar.hidden) return;
  clearTimeout(findTimer);
  const owner = editorSearch, value = findInput.value, request = ++findRequest;
  owner.cancel();
  findOverview?.update(null);
  const update = async () => {
    try {
      const result = await owner.search(value, {currentIndex: findIndex, options: findOptions});
      if (request !== findRequest || result.stale) return;
      findIndex = Math.max(0, result.currentIndex);
      updateFindStatus();
      if (reveal && result.count) revealFindRange(owner.rangeAt(findIndex));
    } catch {
      if (request === findRequest) findStatus.textContent = searchLabel('Suche fehlgeschlagen', 'Search failed');
    }
  };
  const run = () => {
    findTimer = undefined;
    findPromise = update().finally(() => {
      if (request === findRequest) findPromise = undefined;
    });
  };
  if (delay && value) findTimer = setTimeout(run, delay);
  else run();
}
function revealManuscriptRange(range, isCurrent) {
  const scroller = $('.paper-scroll');
  if (scroller) revealRangeInScroller(range, scroller, {
    isCurrent: () => currentView === 'manuscript' && isCurrent(),
    requestFrame: callback => requestAnimationFrame(callback),
    fragmented: editorViewport?.isPageView(),
  });
}
function revealFindRange(range, isCurrent = beginEditorNavigation()) {
  if (!range) return;
  const generation = ++findRevealGeneration;
  const owner = project;
  revealManuscriptRange(range, () => isCurrent() && generation === findRevealGeneration && owner === project &&
    $('#editor').contains(range.startContainer) && range.startContainer.isConnected);
}
function showFind() {
  if (!project || currentView !== 'manuscript') return;
  beginEditorNavigation();
  if (findBar.hidden || $('#editor').contains(document.activeElement)) {
    editorSelection();
    findOrigin = {range: savedSelection?.cloneRange(), project, chapterId: chapter()?.id, sceneId: scene()?.id,
      selection: manuscriptHistorySelection($('#editor'), project, activeScene)};
  }
  if (!editorSearch) {
    const viewport = $('.paper-scroll');
    findOverview = createEditorSearchOverview(viewport);
    editorSearch = createEditorSearch({
      editor: $('#editor'),
      getContinuousBook: () => continuousBook,
      background,
      viewport,
      getVisibleTextRects: () => editorViewport?.visiblePageTextRects(),
      onInvalidate: () => refreshFindMatches({delay: 90}),
      onMatchState: findOverview.update,
    });
  }
  findBar.hidden = false;
  refreshFindMatches();
  findInput.focus({preventScroll: true});
  findInput.select();
}
async function findInEditor(backward = false) {
  const owner = editorSearch;
  if (!owner || editorComposing) return;
  if (findTimer) refreshFindMatches();
  const request = findRequest;
  await findPromise;
  if (request !== findRequest || owner !== editorSearch || !owner.count) return;
  findIndex = owner.select(findIndex + (backward ? -1 : 1));
  updateFindStatus();
  revealFindRange(owner.rangeAt(findIndex));
  findInput.focus({preventScroll: true});
}
findBar.addEventListener('input', event => {
  if (event.target !== findInput) return;
  if (event.isComposing) return;
  findIndex = 0;
  refreshFindMatches({reveal: true});
});
findBar.addEventListener('compositionend', event => {
  if (event.target !== findInput) return;
  findIndex = 0;
  refreshFindMatches({reveal: true});
});
$('#editor').addEventListener('input', () => searchHighlighter.clearFinding());
function revealSceneLocation(location,onStale){
  if(!project||!location?.chapterId||!location?.sceneId)return false;
  const owner=project,ownerRevision=generation,{chapterId,sceneId,sceneStartOffset,sceneEndOffset,sourceExpected}=location;
  if(!project.chapters.some(chapter=>chapter.id===chapterId&&chapter.scenes.some(scene=>scene.id===sceneId))){
    onStale();
    return false;
  }
  if(chapter()?.id!==chapterId||scene()?.id!==sceneId)loadChapter(chapterId,sceneId);
  if(continuousBook&&!continuousBook.ensureScene(chapterId,sceneId))return false;
  showView('manuscript');
  const request=++findRevealGeneration;
  const isCurrent=beginEditorNavigation();
  requestAnimationFrame(()=>{
    if(!isCurrent()||owner!==project||currentView!=='manuscript'||request!==findRevealGeneration)return;
    if (generation !== ownerRevision) {onStale();return;}
    const renderedSceneId=project.writingMode==='scenes'&&scene()?.id===sceneId?sceneId:undefined;
    const range=sceneFindingRange($('#editor'),sceneId,sceneStartOffset,sceneEndOffset,sourceExpected,{renderedSceneId});
    if(!range){onStale();return;}
    searchHighlighter.applyFinding(range);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    savedSelection = range.cloneRange();
    revealFindRange(range, isCurrent);
  });
  return true;
}
function goToFinding(issue){
  return revealSceneLocation(issue,()=>toast(t('Die Prüfungsstelle hat sich geändert. Bitte starte die Prüfung erneut.','The review location changed. Please run the review again.')));
}
// find-reveal helper:start
// Reveals a find match inside the manuscript scroller (.paper-scroll). Pure helpers: they use parameters only and no
// app globals, so tests/editor-find-reveal.test.mjs evaluates exactly this block in an empty VM sandbox.
function scrollDeltaToReveal(targetRect, viewportRect, { margin = 24, center = true } = {}) {
  // Rects: {top, bottom, left, right} in the same screen coordinate space (getBoundingClientRect).
  // Returns {dy, dx}: the scrollTop/scrollLeft change for the scroller so that the target is visible.
  // Fully visible inside [top+margin, bottom-margin] -> dy = 0. Otherwise center vertically if center && target height <= viewport height - 2*margin,
  // else align the target top to viewport top + margin. Horizontal: 'nearest' with margin (dx = 0 when fully visible).
  // Non-finite inputs -> {dy: 0, dx: 0, invalid: true}.
  const finiteRect = rect => !!rect && [rect.top, rect.bottom, rect.left, rect.right].every(Number.isFinite);
  if (!finiteRect(targetRect) || !finiteRect(viewportRect) || !Number.isFinite(margin)) return { dy: 0, dx: 0, invalid: true };
  let dy = 0, dx = 0;
  const top = viewportRect.top + margin, bottom = viewportRect.bottom - margin;
  if (targetRect.top < top || targetRect.bottom > bottom) {
    const height = targetRect.bottom - targetRect.top, viewHeight = viewportRect.bottom - viewportRect.top;
    const wantedTop = center && height <= viewHeight - 2 * margin ? viewportRect.top + (viewHeight - height) / 2 : top;
    dy = targetRect.top - wantedTop;
  }
  const left = viewportRect.left + margin, right = viewportRect.right - margin;
  if (targetRect.left < left || targetRect.right > right) {
    // Wider than the visible span: show its start, unless it already covers the span.
    if (targetRect.right - targetRect.left > right - left) {
      if (targetRect.left > left || targetRect.right < right) dx = targetRect.left - left;
    }
    else dx = targetRect.left < left ? targetRect.left - left : targetRect.right - right;
  }
  // Chromium can round a scroll offset while text bounds still have subpixel precision.
  return { dy: Math.abs(dy) <= 0.5 ? 0 : dy, dx: Math.abs(dx) <= 0.5 ? 0 : dx };
}
function revealRangeInScroller(range, scroller, { isCurrent = () => true, requestFrame, maxPasses = 2, margin = 24, fragmented = false } = {}) {
  // Zoom: .paper-scroll is not scaled itself (only .paper has a transform), so screen deltas from getBoundingClientRect
  // are in the same units as scroller.scrollTop / scrollLeft. The native QA run checks this at 75, 100 and 150 percent.
  // Pass 1 measures and corrects at once. Pass 2 repeats the same measurement once in the next frame, and only after a
  // scroll, because content-visibility can change the size of an area that has just become visible. Never more than 2 passes.
  const result = { passes: 0, scrolled: false, finalVisible: false, aborted: false };
  const passLimit = Math.min(2, Math.floor(maxPasses));
  const start = range?.startContainer;
  const attached = () => !!start && start.isConnected !== false;
  const usable = rect => !!rect && [rect.top, rect.bottom, rect.left, rect.right].every(Number.isFinite) && (rect.right - rect.left > 0 || rect.bottom - rect.top > 0);
  const measure = () => {
    let rect = fragmented ? Array.from(range.getClientRects?.() || []).find(usable) : undefined;
    if (!rect) rect = range.getBoundingClientRect?.();
    if (!usable(rect)) {
      // Empty range rect (collapsed or without a layout box): measure the nearest block element instead.
      const element = typeof start.closest === 'function' ? start : start.parentElement;
      rect = element?.closest?.('p, li, h1, h2, h3, h4, h5, h6, blockquote')?.getBoundingClientRect?.();
    }
    const bounds = scroller.getBoundingClientRect();
    // The scrollbars and their reserved gutters do not display manuscript text.
    const left = bounds.left + (scroller.clientLeft || 0), top = bounds.top + (scroller.clientTop || 0);
    const viewport = Number.isFinite(scroller.clientWidth) && Number.isFinite(scroller.clientHeight)
      ? { left, top, right: left + scroller.clientWidth, bottom: top + scroller.clientHeight } : bounds;
    return usable(rect) && usable(viewport) ? scrollDeltaToReveal(rect, viewport, { margin }) : null;
  };
  const pass = () => {
    const delta = measure();
    const moves = !!delta && !delta.invalid && (delta.dy !== 0 || delta.dx !== 0);
    result.passes += 1;
    result.finalVisible = !!delta && !delta.invalid && !moves;
    if (moves) {
      scroller.scrollTop += delta.dy;
      scroller.scrollLeft += delta.dx;
      result.scrolled = true;
    }
    return moves;
  };
  return new Promise(resolve => {
    const finish = () => resolve(result);
    if (!(passLimit >= 1)) return finish();
    if (!scroller || !isCurrent() || !attached()) { result.aborted = true; return finish(); }
    const moved = pass();
    if (!moved || passLimit < 2 || typeof requestFrame !== 'function') return finish();
    requestFrame(() => {
      if (!isCurrent() || !attached()) { result.aborted = true; return finish(); }
      pass();
      finish();
    });
  });
}
// find-reveal helper:end
for(const[text,title,fn]of[['↑','Vorheriger Treffer',()=>findInEditor(true)],['↓','Nächster Treffer',()=>findInEditor()],['×','Suche schließen',closeFind]]){const b=el('button','',text);b.type='button';b.title=t(title);b.addEventListener('click',fn);b.dataset.findTitle=title;findBar.append(b);}
function replaceInManuscript() {
  if (!project || currentView !== 'manuscript' || editorComposing || $('#modal').open ||
      document.body.classList.contains('library-open') || help.isOpen()) return;
  const owner = project, session = sessionId, revision = generation;
  const editor = $('#editor');
  const before = manuscriptHistorySelection(editor, project, activeScene) ?? findOrigin?.selection;
  // The dialog stays bound to this revision. Charge the save measurement separately from preview rows.
  const copyBytes = projectWork(owner);
  if (copyBytes > editorMemory.current().operationBytes) { toast(memoryMessage()); return; }
  const selected = editor.contains(getSelection()?.anchorNode) ? getSelection().toString() : '';
  const initialQuery = !findBar.hidden ? findInput.value :
    selected.length <= 10000 && !/[\r\n]/u.test(selected) ? selected : '';
  if (!findBar.hidden) closeFind({ restore: false });
  closeEditorHistoryGroup();
  const body = openModal(searchLabel('Im Manuskript ersetzen', 'Replace in manuscript'));
  $('#modal').dataset.helpTopic = 'search';
  const current = () => owner === project && session === sessionId && generation === revision && !editorComposing;
  showReplacementDialog({
    owner, body, initialQuery, current, options: findOptions, optionLabels: SEARCH_OPTIONS,
    workBudget: () => editorMemory.current().operationBytes - copyBytes, memoryMessage,
    close: closeModal, tr: searchLabel,
    async onApply({ changes, draft }, valid) {
      await settleComments();
      if (!valid()) throw Error('Stale preview');
      let reason;
      if (!await fitsProjectSave(owner, draft, message => { reason = message; }))
        return reason || searchLabel('Bitte öffne die Vorschau erneut.', 'Please reopen the preview.');
      if (!valid()) throw Error('Stale preview');
      const after = mapReplacementSelection(before, changes);
      const metadata = {};
      const prepared = {
        kind: 'replace-all', changes, metadata: [metadata], isCurrent: valid,
        commit() {
          if (!manuscriptHistory.record({ owner, kind: 'replace-all', changes, metadata,
            beforeSelection: before, afterSelection: after })) return false;
          $('#modal').close();
          return true;
        },
      };
      if (!publishManuscriptHistory(owner, prepared, after)) throw Error('Stale preview');
      toast(searchLabel('Ersetzt. Mit Strg+Z machst du alle Änderungen rückgängig.',
        'Replaced. Press Ctrl+Z to undo all changes.'));
    },
  });
}
const replaceButton = el('button', '', searchLabel('Ersetzen …', 'Replace …'));
replaceButton.type = 'button';
replaceButton.id = 'find-replace';
replaceButton.title = searchLabel('Im Manuskript ersetzen · Strg+H', 'Replace in manuscript · Ctrl+H');
replaceButton.addEventListener('click', replaceInManuscript);
findBar.append(findControls, replaceButton);
findBar.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.target === findInput && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    void findInEditor(event.key === 'ArrowUp' || event.key === 'Enter' && event.shiftKey);
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeFind();
  }
});
function zoomAction(action){if(!project||currentView!=='manuscript'||document.body.classList.contains('library-open')||$('#modal').open||help.isOpen())return;const state=editorViewport.getState();editorViewport.setZoom('manual',action==='zoom-reset'?100:state.zoomPercent+(action==='zoom-in'?10:-10));}
document.addEventListener('keydown', e => {
  if(e.defaultPrevented)return;
  const documentBinding=matchShortcut(e,'document');if(documentBinding?.action?.startsWith('zoom-')){e.preventDefault();zoomAction(documentBinding.action);return;}
  const editorBinding=matchShortcut(e,'editor');if(editorBinding?.id==='search.editor'&&project&&currentView==='manuscript'&&!help.isOpen()&&(!$('#modal').open||$('#modal').classList.contains('language-review-panel'))&&!document.body.classList.contains('library-open')){e.preventDefault();showFind();return;}
  const global=matchShortcut(e,'global');
  if (editorBinding?.id === 'search.replace' && project && currentView === 'manuscript' &&
      !$('#modal').open && !help.isOpen() && !document.body.classList.contains('library-open')) {
    e.preventDefault();
    replaceInManuscript();
    return;
  }
  if(global?.id==='help.context'){e.preventDefault();help.context();return;}
  if(global?.id==='help.shortcuts'){e.preventDefault();help.open('shortcuts');return;}
  if(help.isOpen())return;
  if(global&&!global.native){e.preventDefault();if(global.action==='save'){flushSave().catch(err=>toast(err.message));return;}if(global.action==='back'||global.action==='forward'){navigateWorkspace(global.action==='back'?-1:1);return;}if(global.action==='analysis-toggle'){if(!$('#modal').open&&project)analysis?.toggle();return;}if(global.action==='options'){if(!$('#modal').open)studio.options().catch(err=>toast(err.message));return;}if(!$('#modal').open&&project){if(global.action==='search')search();if(global.action==='review')features.review();}return;}
  if(!$('#modal').open&&project&&currentView==='manuscript'&&!document.body.classList.contains('library-open')){
    const inEditor=$('#editor').contains(document.activeElement),entry=(inEditor?matchShortcut(e,'editor'):undefined)||matchShortcut(e,'document');
    if(entry&&!entry.native&&!['world.card','comment.add'].includes(entry.id)){
      e.preventDefault();if(entry.command)formatCommand(entry.command,entry.value);else if(entry.action?.startsWith('zoom-'))zoomAction(entry.action);else if(entry.action==='focus')$('#focus-button').click();else if(entry.id==='search.editor')showFind();else if(entry.id.startsWith('editor.font')){const current=Number($('#font-size').value)||project.editorSettings.fontSize;characterFont({fontSize:Math.max(6,Math.min(72,current+(entry.id==='editor.fontUp'?1:-1)))});}return;
    }
  }
  if(e.key==='Escape'&&!$('#modal').open&&document.body.classList.contains('library-open')&&project){e.preventDefault();document.body.classList.remove('library-open');scheduleNavigation();return;}
  if (e.key === 'Escape' && !$('#modal').open) { setFocusMode(false); workspacePaneControls?.closeNavigationDrawer(); }
});
document.addEventListener('wheel',e=>{if(!e.defaultPrevented&&matchesBinding(e,shortcutById('editor.zoomWheel').keys[0])){e.preventDefault();zoomAction(e.deltaY<0?'zoom-in':'zoom-out');}},{passive:false});
function refreshShortcutTooltips(){for(const button of document.querySelectorAll('[data-format]')){const item=SHORTCUTS.find(s=>s.command===button.dataset.format);if(item){const de=item.labelDE+' · '+shortcutDisplay(item,'de'),en=item.labelEN+' · '+shortcutDisplay(item,'en');registerTranslation(de,en);button.title=t(de);}}findInput.placeholder=t('Im aktuellen Text suchen');findInput.setAttribute('aria-label',t('Im aktuellen Text suchen'));for(const button of findBar.querySelectorAll('[data-find-title]')){button.title=t(button.dataset.findTitle);button.setAttribute('aria-label',button.title);}}
refreshShortcutTooltips();window.addEventListener('draftbound-language',()=>{refreshShortcutTooltips();if(project)renderChapters();});
let reloadingAfterSearchSwitch = false;
window.addEventListener('beforeunload', e => {
  const stats = recoveryJournal?.stats();
  const incompleteRecovery = recoveryNeedsFullState.has(recoveryJournal) || stats?.pendingFull || stats?.sessionLost;
  if (incompleteRecovery || (!reloadingAfterSearchSwitch && (generation !== savedGeneration || modalDirty))) {
    e.preventDefault();
    e.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });

const writingPosition = createWritingPosition({
  editor: $('#editor'), viewport: $('.paper-scroll'), beginNavigation: beginEditorNavigation,
  state: () => ({
    owner: project, session: sessionId, version, chapterId: activeChapter, sceneId: activeScene,
    ready: currentView === 'manuscript' && generation === savedGeneration &&
      !document.body.classList.contains('library-open') && !editorComposing,
  }),
});
async function initializeProject(replacementGuard = null, reopeningFromDisk = false) {
  if (replacementGuard && !replacementGuard()) return false;
  activeSceneRecheck.invalidate();languageClient.cancelAll();languageClient.invalidate();
  clearTimeout(recoveryTimer);recoveryEpoch++;commentEpoch++;seriesUI?.invalidate();
  try {
    if (!replacementGuard && recoveryJournal && !await flushRecoveryJournalForSwitch()) return false;
    const headers = { 'X-Draftbound-Project-View':'scenes-pack-v1' };
    // A first GET completes an admitted switch. Keep its transfer allowance
    // stable, then use current headroom for any additional scene copies.
    const streamBudget = Math.min(Number.MAX_SAFE_INTEGER, editorMemory.current().operationBytes);
    if (globalThis.ReadableStream && globalThis.scheduler?.yield) {
      headers['X-Draftbound-Scene-Encoding'] = 'sections-v1';
      headers['X-Draftbound-Scene-Prefix'] = '1';
      headers['X-Draftbound-Scene-Budget'] = String(streamBudget);
    }
    const r = await fetch('/api/project', { headers });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Projekt konnte nicht geladen werden.');
    const type = r.headers?.get?.('Content-Type');
    let data;
    if (type === prefixStreamType) {
      const length = Number(r.headers.get('Content-Length'));
      if (!Number.isSafeInteger(length) || length <= 0 || length > streamBudget) throw new RangeError(memoryMessage());
      const buffer = await r.arrayBuffer();
      if (buffer.byteLength !== length) throw new Error('Incomplete scene dictionary.');
      data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(buffer));
      if (!Number.isSafeInteger(data.projectBytes) || data.projectBytes <= 0) throw new Error('Invalid project size.');
      data.scenePack.bodies = expandPrefixGroups(data.scenePack.prefixGroups, data.projectBytes);
      prepareScenePack(data, countWords);
      if (!new Uint8Array(buffer).includes(0x5c)) seedUnbrokenBlocks(data.scenePack.bodies);
    } else data = type === sceneStreamType
      ? await readSceneStream(r, streamBudget, replacementGuard)
      : await background.run('parse-project', r.arrayBuffer ? await r.arrayBuffer() : await r.text());
    // A replacement already flushed the outgoing journal before the main process closed its session.
    // Recheck its owner and every pending edit after the GET, immediately before changing the renderer model.
    if (replacementGuard ? !replacementGuard(data) : recoveryJournal && !await flushRecoveryJournalForSwitch()) return false;
    if (data.projectView === 'scenes-pack-v1' || data.projectView === 'scenes-v1') {
      if (data.projectView === 'scenes-pack-v1') unpackSceneBodies(data, editorMemory.current().operationBytes);
      P.restoreSceneProjections(data.project);
      seedSceneMetrics(data.project, data.sceneMetrics);
    }
    writingPosition.detach();
    projectSearch.invalidate();if (!findBar.hidden) closeFind({restore:false});resetRecoveryProjectContext();countBlockWords.reset(); project = data.project; resetManuscriptHistory(project); seriesBible=data.seriesBible;currentWorldId=undefined; sessionId=data.sessionId; snapshotStoreId=data.snapshotSummary?.storeId??null; recoveryAvailable=data.recovery?.available===true; activeChapter=activeScene=undefined; generation=savedGeneration=0; conflict=false;saveError=''; draftKey='draftbound-recovery-'+project.id; project.personalWords ||= []; project.font ||= 'Georgia'; version = data.version;
    storedProjectBytes = data.projectBytes;
    projectStorage = { mode: data.storageMode ?? 'single', requested: false, required: false,
      baseline:data.containerized === true ? captureSceneBaseline(project) : undefined };
    diskConflict = false;
    reopenRequest = undefined;
    recoveryStartupFailed = false;
    let migratedAnalysisDecisions=await bindLegacyAnalysisDecisions(project);
    beginProjectIncarnation();
    if(journalReplacesDraft()){
      await migrateBrowserDraft();
      if(!startupRecoveryShown){startupRecoveryShown=true;const outcome=await showStartupRecovery();if(outcome==='restored')return initializeProject();}
    }
    // A confirmed reload must not automatically reapply the exact local draft it replaced.
    // Leave previous recovery data intact for the next ordinary project open.
    const browserDrafts = reopeningFromDisk ? [] : await listBrowserDrafts(draftKey, project.id, {
      parse: raw => background.run('parse', raw), includeLegacy: !journalReplacesDraft(),
    });
    draftKey = browserDraftSessionKey(draftKey);
    browserDraftSlot = createBrowserDraftSlot(draftKey);
    restoredBrowserDraft = undefined;
    if (browserDrafts.length) {
      const selected = await chooseBrowserDraft({
        entries: browserDrafts, version, dialog: $('#modal'), openModal, create: el, english: uiLanguage() === 'en',
        download: async draft => download(await background.run('serialize-project', { project: draft }), 'Draftbound-Entwurf.json'),
        confirmDiscard: message => confirm(message), reportError: toast,
      });
      if (selected && needsSectionEditing(selected.draft.project, editorMemory.current().operationBytes)) {
        toast(t('Der Entwurf ist zu groß für die aktuelle Ansicht. Er bleibt zur Wiederherstellung erhalten.',
          'This draft is too large for the current view. It remains available for recovery.'));
      } else if (selected) {
        try { await selected.retain(); }
        catch { toast(t('Der lokale Entwurf konnte nicht zusätzlich gesichert werden.', 'The local draft could not be retained.')); }
        project = P.restoreSceneProjections(selected.draft.project); resetManuscriptHistory(project);
        migratedAnalysisDecisions=await bindLegacyAnalysisDecisions(project);
        restoredBrowserDraft = { ...selected, generation: generation + 1 };
        beginProjectIncarnation();
      }
    }
    // The library keeps both editor and sidebar inert until this initializer
    // returns. Prepare the view during the journal write only under that guard
    // and only if activation itself cannot generate edits.
    const overlap = data.containerized === true && !restoredBrowserDraft && !migratedAnalysisDecisions &&
      currentView === 'manuscript' && studio.isOpening() && document.querySelector('body > main')?.inert;
    const pendingBase = startRecoveryJournal();
    if (!overlap) await pendingBase;
    if (restoredBrowserDraft) changed('restore');
    else if(migratedAnalysisDecisions)changed('author-analysis',undefined,{keys:['core:authorAnalysis']});
    project.personalWords ||= []; project.font ||= 'Georgia';project.comments||=[];project.collections||=[];project.statistics||={days:{}};project.workspace||={};
    const resume = !restoredBrowserDraft && !reopeningFromDisk && currentView === 'manuscript'
      ? writingPosition.read(project, version) : undefined;
    adaptWritingView(project.chapters.find(c => c.id === resume?.chapterId) || project.chapters[0]);
    pro?.rebuildIndex({ defer: true });refreshProject(); loadChapter(resume?.chapterId, resume?.sceneId);
    if (overlap) {
      await pendingBase;
      if (project !== data.project || sessionId !== data.sessionId) return false;
    }
    showView(currentView); setSaveStatus();workspaceHistory.reset(window.writingDesktop?{projectId:project.id,library:true}:navigationState()); registerDraftboundTools();scheduleNavigation();help.tipOnce();activeSceneRecheck.request(project);
    writingPosition.restore(resume);
    return true;
  } catch (e) { saveError = `Draftbound konnte nicht geöffnet werden: ${e.message}`; setSaveStatus(); return false; }
}
function setProjectSpellingOption(owner,enabled){if(owner!==project||!setProjectSpellingEnabled(owner,enabled))return false;changed();annotations.refresh(true);toast(enabled?t('Lokale Rechtschreibprüfung aktiv.','Local spelling checks enabled.'):t('Rechtschreibprüfung deaktiviert.','Local spelling checks disabled.'));return true;}
const snapshotClient = createSnapshotClient({ getSession: () => ({ sessionId, projectId: project?.id, storeId: snapshotStoreId }) });
async function prepareUpdateClose(){
  const blocked = () => modalDirty || editorComposing || manuscriptComposition || manuscriptCommand ||
    recoveryFormRegistration || conflict || diskConflict || reopening || creativeActivationRunning;
  if (!window.writingDesktop || blocked()) return false;
  if (!project) return !recoveryJournal && !saving;
  const owner = { project, projectId: project.id, sessionId };
  const journal = recoveryJournal;
  const current = () => journal && journal === recoveryJournal && !recoveryStartupFailed &&
    recoveryJournalOwner === project && recoveryJournalSessionId === sessionId &&
    recoveryFormOwnerMatches(owner) && !blocked();
  if (!current() || !await flushSave(owner) || !current() || generation !== savedGeneration) return false;
  if (!await flushRecoveryJournalForSwitch() || !current()) return false;
  const stats = journal.stats();
  return generation === savedGeneration && !saving && !saveError && !recoveryNeedsFullState.has(journal) &&
    !stats.pendingFull && !stats.sessionLost && !stats.pendingForm && !recoveryFormTimer &&
    stats.pendingKeys === 0 && stats.pendingSeries === 0;
}

const studio = createStudio({ importDocument:()=>features.importFile(), captureReplacementGuard, totalWords, chapterWords, sceneWords:item=>metrics(item).words, snapshotClient, ensureSnapshotSaved:owner=>owner===project && flushSave({project:owner,projectId:owner.id,sessionId}), prepareUpdateClose, changeWritingMode, supportsPageView:()=>editorViewport.supportsPageView(), isPageView:()=>editorViewport.isPageView(), setPageView:value=>editorViewport.setPageView(value), revealInspector:()=>workspacePaneControls.reveal('inspector'), isProjectSpellingEnabled,setProjectSpellingEnabled:setProjectSpellingOption, storageSettings:window.writingDesktop?.storage?.getSettings?storageSettingsModal:null,getSessionId:()=>sessionId,getSnapshotStoreId:()=>snapshotStoreId,languageSettings:languageSettingsModal,background,getGeneration:()=>generation,settleComments,getProject:()=>project,getChapter:chapter,getScene:scene,getWorld:effectiveWorld,unloadProject:()=>{projectStorage.baseline = undefined;releaseBookWindow();projectSearch.invalidate();if (!findBar.hidden) closeFind({restore:false});analysis?.projectClosed();editorOptimization.unbind('project-closed');++findRevealGeneration;countBlockWords.reset();disconnectBookChapterSizeTracking();activeSceneRecheck.invalidate();clearGrammarCorrectionHistory();languageClient.cancelAll();languageClient.invalidate();resetRecoveryProjectContext();project=undefined;resetManuscriptHistory(undefined);manuscriptOutline.setContext({project,enabled:false});editorViewport.projectChanged();clearTimeout(saveTimer);generation=savedGeneration=0;},changed,refresh:refreshProject,load:loadChapter,save,toast,openModal,field,formActions,registerRecoveryForm,applyTheme,editWorld,editNote,showView,initializeProject,prepareProjectSwitch:flushRecoveryJournalForSwitch,closeModal,navigate:navigateWorkspace,navigationChanged:scheduleNavigation,returnToProject:()=>{document.body.classList.remove('library-open');editorViewport.refresh();renderChapters();scheduleNavigation();if(project)activeSceneRecheck.request(project);},isSaving:()=>saving,modalDirty:()=>modalDirty,setModalCancel:fn=>{modalCancel=fn;},clearModalDirty:()=>{modalDirty=false;},annotationsRefresh:()=>annotations.refresh(true) });
pro=createProStudio({memory:editorMemory,snapshotClient,background,peekEditorText:(root,key)=>inputCache.peekText(root,key),getWordCount:s=>metrics(s).words,getTotalWords:totalWords,getIndexProject:effectiveProject,getProject:()=>project,getWorld:effectiveWorld,getScene:scene,changed,corkboardChanged,commitCreativeCorkboard,getCreativeBoardSources,openCreativeBoardSource,createCreativeBoardSource,outputCreativeBoard,setCorkboardFullscreen:window.writingDesktop?.setCorkboardFullscreen,onCorkboardFullscreenChanged:window.writingDesktop?.onCorkboardFullscreenChanged,corkboardSceneIds:()=>corkboardSceneIds(project),refresh:refreshProject,toast,openModal,field,formActions,editWorld,editNote,showView,recordNavigation:scheduleNavigation,clearModalDirty:()=>{modalDirty=false;},closeModalDirect:()=>{modalDirty=false;currentWorldId=undefined;$('#modal').close();},openScene:(chapterId,sceneId)=>{project.writingMode='scenes';loadChapter(chapterId,sceneId);showView('manuscript');},localDay,openChapter:id=>{project.writingMode='chapter';loadChapter(id);showView('manuscript');},openTimeline:id=>visualPlanning.editTimeline(id)});
const sharedContext={background,getProject:effectiveProject,getBookProject:()=>project,getWorld:effectiveWorld,changed,refresh:refreshProject,toast,openModal,closeModal,setModalCancel:fn=>{modalCancel=fn;},field,formActions,registerRecoveryForm,editWorld,clearModalDirty:()=>{modalDirty=false;},closeModalDirect:()=>{modalDirty=false;$('#modal').close();},openScene:(c,s)=>{project.writingMode='scenes';loadChapter(c,s);showView('manuscript');},saveTimeline:next=>{project.timeline=next;changed();refreshProject();},saveRelationships:async next=>{if(!seriesBible&&next.some(r=>r.scope==='series'))throw Error(uiLanguage()==='en'?'Shared relationships require an attached Series Bible.':'Serienbeziehungen benötigen eine verbundene Serienbibel.');if(seriesBible){const ids=new Set(seriesBible.world.map(w=>w.id));for(const rel of next.filter(r=>r.scope==='series')){const old=seriesBible.relationships.find(r=>r.id===rel.id);if((!old||old.fromId!==rel.fromId||old.toId!==rel.toId)&&(!ids.has(rel.fromId)||!ids.has(rel.toId)))throw Error(uiLanguage()==='en'?'Both endpoints of a shared relationship must be shared world entries.':'Beide Endpunkte einer Serienbeziehung müssen gemeinsame Welteinträge sein.');}await saveSeries(seriesBible.world,next.filter(r=>r.scope==='series'));}project.relationships=next.filter(r=>r.scope!=='series');changed();refreshProject();}};
analysis=createAnalysisPanel({admitAnalysis,background,toast,getProject:()=>project,getProjectIncarnation:()=>projectIncarnation,getSessionEpoch:()=>sessionId,getScene:scene,openScene:sharedContext.openScene,showView,markChanged:changed,getNameHints:id=>languageClient.getNameHints(id)??[],analysisEdits:{ensureConfigured:languageClient.ensureConfigured,prepare:prepareAnalysisEdit,apply:applyAnalysisReplacement},services:{attachFloatingPanel,createWindowedList,editorMapping,beginEditorNavigation,revealSelection:revealManuscriptRange,getWritingStats:A.getWritingStats,uiLanguage}});
visualPlanning=createVisualPlanning(sharedContext);
 seriesUI=createSeriesUI({...sharedContext,getProject:()=>project,getBible:()=>seriesBible,save:async()=>{const saved=await flushSave();return saved&&await flushRecoveryJournalForSwitch();},initialize:initializeProject,reloadAfterSearchSwitch:()=>{reloadingAfterSearchSwitch=true;window.location.reload();},showView,close:()=>{modalDirty=false;$('#modal').close();},editNote,openManuscriptSearchHit,openTimeline:id=>visualPlanning.editTimeline(id),matchesSearchHit:hit=>matchesBookSearchHit(project,effectiveWorld(),hit),revealSearchHit:revealBookSearchHit});
installWorkspaceShell({ studio, settings, toast,
  storage:window.writingDesktop?.storage?.getSettings ? storageSettingsModal : null });
installWritingTools({ toolbar:$('.editor-toolbar'), openLayout:layoutModal });
watchTranslations();
function admitAnalysis() {
  const available = editorMemory.current().operationBytes;
  if (project && projectWork(project, available) <= available) return true;
  toast(memoryMessage());
  return false;
}
editorMemory.subscribe((policy, previous) => {
  const limits = cacheLimits(policy);
  countBlockWords.setLimit(limits.words);
  joinedTexts.setLimit(limits.joined);
  manuscriptHistory.setTextCacheLimit(limits.history);
  const glyphBytes = Math.min(512 * 1024, Math.floor(limits.estimates / 4));
  glyphCacheEntries = Math.floor(glyphBytes / 512);
  if (bookTextWidthCache.size > glyphCacheEntries) bookTextWidthCache.clear();
  if (!glyphCacheEntries) bookFontWidthCache.clear();
  bookBlockSizeStats.setLimit(limits.estimates - glyphBytes);
  if (previous?.idleBytes && !policy.idleBytes) {
    cancelBookCalibration();
    clearTimeout(bookCalibrationRefreshTimer);
    setSaveStatus();
  } else if (policy.idleBytes && !previous?.idleBytes && project?.writingMode === 'book' && currentView === 'manuscript') {
    refreshBookChapterEstimates();
  }
});
const disconnectMemory = editorMemory.connect();
window.addEventListener('pagehide', event => { if (!event.persisted) disconnectMemory(); });
studio.ready().then(ready=>{if(ready)initializeProject();}).catch(e=>toast(e.message));
document.addEventListener('beforeinput', (event) => {
  if (!foreignHistoryFallback || !['historyUndo','historyRedo'].includes(event.inputType)) return;
  if (event.target !== foreignHistoryFallback.target || document.activeElement !== foreignHistoryFallback.target) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  foreignHistoryFallback = undefined;
}, true);
function isForeignHistoryField(target) {
  return !!target && (target.matches?.('input:not([type=button]):not([type=checkbox]):not([type=radio]),textarea') || target.isContentEditable);
}
function armForeignHistory(target) {
  const request = { target };
  foreignHistoryFallback = request;
  setTimeout(() => { if (foreignHistoryFallback === request) foreignHistoryFallback = undefined; }, 500);
}
function routeWindowHistoryMenu(direction,requestId) {
  const target = document.activeElement;
  let useNative = false;
  const title = currentBookTitleForHistory(target);
  if (title) navigateBookTitleHistory(title,direction);
  else if (ownsManuscriptHistory(target)) navigateManuscriptHistory(direction);
  else if (!target?.closest('input,textarea,select') && target?.closest('.review-toolbar,.review-results')) {
    features.changeHistory(direction,true);
  } else useNative = isForeignHistoryField(target);
  if (useNative && document.activeElement === target) armForeignHistory(target);
  else useNative = false;
  window.writingDesktop.completeHistoryMenu(requestId,useNative).catch(() => { foreignHistoryFallback = undefined; });
}
window.writingDesktop?.onAction((action,requestId) => {
  if (studio.isOpening()) {
    if (action === 'history-undo' || action === 'history-redo') {
      window.writingDesktop.completeHistoryMenu(requestId,false).catch(() => { foreignHistoryFallback = undefined; });
    }
    return;
  }
  if (action === 'history-undo' || action === 'history-redo') { routeWindowHistoryMenu(action.slice(8),requestId); return; }
  if($('#modal').dataset.searchSwitch)return;
  if(action==='notices'&&!$('#modal').open&&!help.isOpen()){void studio.notices();return;}
  if(action==='help'){help.open();return;}if(action==='shortcuts'){help.open('shortcuts');return;}if(action.startsWith('zoom-')){zoomAction(action);return;}
  if(help.isOpen())return;
  if(action==='back')navigateWorkspace(-1);if(action==='forward')navigateWorkspace(1);if(action==='update'&&!$('#modal').open)studio.updates().catch(e=>toast(e.message));
  if (action === 'library'&&!$('#modal').open) studio.libraryScreen().catch(e=>toast(e.message));
  if (action === 'new-project'&&!$('#modal').open) studio.newProject().catch(e=>toast(e.message));
  if (action === 'options'&&!$('#modal').open) studio.options().catch(e=>toast(e.message));
  if (action === 'review' && !$('#modal').open && project) features.review();
  if (action === 'import' && !$('#modal').open && project) features.importFile();
  if (action === 'save') flushSave().catch(e=>toast(e.message));
  if (action === 'export' && !$('#modal').open && project) exportModal();
  if (action === 'backup' && !$('#modal').open && project) backupModal();
  if (action === 'settings' && !$('#modal').open) settings();
  if (action === 'search' && !$('#modal').open && project) search();
  if (action === 'focus' && !$('#modal').open && project && currentView === 'manuscript') $('#focus-button').click();
  if (action === 'theme' && !$('#modal').open) $('#theme-toggle').click();
});
