import { wordPositions, entryNames } from './text-tools.mjs';
import { findingLabel, isProbableError } from './language-chunks.mjs'; // PG-5 Runde 2 (P5-03) und PG-7: Befundart und wahrscheinlicher Fehler im Kontextmenü
import { editorMapping } from './editor-mapping.mjs';
import { buildEditorContextGroups, canClickGrammarReplacement, chooseContextRange, clientRectsContainPoint, editorSpellingSuggestionRequest, isContextSnapshotCurrent, previousCodePointOffset, regionalHintDescription, SPELLING_SUGGESTION_TEXTS, spellingSuggestionOutcome } from './annotations-context.mjs';
import { registerTranslation, uiLanguage } from './i18n.mjs';
import {matchShortcut} from './shortcut-registry.mjs';
import {editorTextNode} from './editor-text.mjs';
import {minimalReplacement} from './review-tools.mjs';
import {getRuleMetadata} from '../language-engine/index.mjs';
import {orthosMessage,translatedRuleExplanation,translatedRuleTitle} from './language-i18n.mjs';
import {boundedParagraphText,liveBoundaryText,mapSpanAcrossLineBreak,mapSpanToParagraphText,mentionVisualStillSafe,safeRangeText,singleLineBreakChange,spellingVisualStillSafe} from './visual-continuity.mjs';
import {addApprovedNamePair,addProjectIgnoredWord,createOnceIgnoreAnchor,filterOffsetsByExceptions,onceIgnoreSpanKey,projectIgnoredWordSet,rebaseOnceIgnoreAnchors,regionalRangesFromCandidates,exactWord} from './spelling-exceptions.mjs';

const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const labels = { character: 'Figur', place: 'Ort', group: 'Gruppe', lore: 'Wissen & Regeln', event: 'Ereignis' };
const tr = (de, en) => { registerTranslation(de, en); return uiLanguage() === 'en' ? en : de; };
const suggestionText = key => tr(...SPELLING_SUGGESTION_TEXTS[key]); // Option A: one wording for the states of the menu and the popover
const MAX_RETAINED_VISUALS = 512;
const MAX_RETAINED_VISUAL_LENGTH = 2000;
const MAX_VISUAL_TEXT_NODE_LENGTH = 11000;
export function createAnnotations({ editor, popover, getProject, getOwner, getChapter, getGeneration=()=>undefined, languageClient, onApplyCorrection, onWordReplacement, isEnabled, onAddWord, onAddPersonalWord, onLanguageExceptionChange, onCreateName, onEdit, onUsages, onComment, onScrap, onCopyIdea, background }) {
  let mentions = [], errors = [], regionalHits = [], nameHits = [], rawNameHits = [], retainedVisuals = [], timer, hideTimer, epoch = 0, shown, pinned = false, rectsDirty = true;
  let knownRects = [];
  let scheduledCheck;
  let currentGeometry,mentionOffsets,mentionGroups=[],spellingOffsets,rawSpellingOffsets,regionalOffsets,rawRegionalOffsets;
  let contextMenu, activeContext, contextSerial = 0, rightMouseSnapshot, ignoredOwner, ignoredProjectId, onceIgnoreAnchors=[];
  const status = document.querySelector('#spell-status');
  const supported = !!globalThis.CSS?.highlights && typeof Highlight !== 'undefined';
  const ownerIdentity = () => getOwner?.() || getProject()?.id;
  function syncIgnoredOwner() {
    const owner = getOwner?.(), projectId = owner?.id ?? getProject()?.id, identity = owner ?? ownerIdentity();
    if (identity !== ignoredOwner || projectId !== ignoredProjectId) { onceIgnoreAnchors = []; ignoredOwner = identity; ignoredProjectId = projectId; }
  }
  function closeContextMenu({ restoreEditor = false } = {}) {
    const snapshot = activeContext; contextSerial++; contextMenu?.remove(); contextMenu = undefined; activeContext = undefined; rightMouseSnapshot = undefined;
    if (restoreEditor && editor.isConnected) {
      editor.focus({preventScroll:true}); const selection=window.getSelection();
      if (selection && snapshot?.restoreRange) { try { selection.removeAllRanges(); selection.addRange(snapshot.restoreRange.cloneRange()); } catch { /* The editor may have been rerendered. */ } }
    }
  }
  function sceneTextForAnchor(sceneId) {
    const project=getProject();
    for(const chapter of project?.chapters||[]){const scene=chapter.scenes?.find(item=>item.id===sceneId);if(scene)return(scene.blocks||[]).map(block=>(block.runs||[]).map(run=>run.text).join('')).join('\n\n');}
    return undefined;
  }
  function hide(force = false) { if (pinned && !force) return; popover.hidden = true; shown = undefined; pinned = false; }
  function geometry() {
    // Building a growing string and inspecting its last character for every
    // paragraph repeatedly flattened V8 ropes across the entire book. Keep
    // offsets and the trailing character independently, then join once.
    const nodes = [], chunks = [], byNode = new WeakMap(); let length = 0, trailing = '';
    const append = value => { if (!value) return; chunks.push(value); length += value.length; trailing = value.at(-1); };
    const scan = node => {
      if (node.nodeType === Node.TEXT_NODE) { const geometry=editorTextNode(node);if(geometry.text){const point={ node, start: length, end: length + geometry.text.length,geometry };nodes.push(point);byNode.set(node,point);append(geometry.text);} return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.getAttribute('contenteditable') === 'false' || node.classList.contains('book-chapter-title')) return;
      if (node.tagName === 'BR') { append('\n'); return; }
      const block = ['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE'].includes(node.tagName);
      if (block && length && trailing !== '\n') append('\n');
      for (const child of node.childNodes) scan(child);
      if (block) append('\n');
    };
    for (const node of editor.childNodes) scan(node);
    const text = chunks.join('');
    function range(start, end) {
      const at=(offset,endPoint=false)=>{let lo=0,hi=nodes.length;while(lo<hi){const mid=(lo+hi)>>1;if(endPoint?nodes[mid].end<offset:nodes[mid].end<=offset)lo=mid+1;else hi=mid;}const n=nodes[lo];return n&&(endPoint?n.start<offset&&offset<=n.end:n.start<=offset&&offset<n.end)?n:undefined;};
      const a=at(start),b=at(end,true);
      if (!a || !b) return;
      const r = document.createRange(); r.setStart(a.node, a.geometry.toDom(start - a.start)); r.setEnd(b.node, b.geometry.toDom(end - b.start,'end')); return r;
    }
    function intervals(){
      const scroll=editor.closest('.paper-scroll')||document.querySelector('.paper-scroll'),viewport=scroll?.getBoundingClientRect(),bookMode=getProject()?.writingMode==='book',screen=viewport?.height||window.innerHeight;
      const top=bookMode&&viewport?viewport.top-screen:-window.innerHeight,bottom=bookMode&&viewport?viewport.bottom+screen:window.innerHeight*2,rects=new Map(),chapterRects=new Map(),result=[];
      for(const n of nodes){
        const parent=n.node.parentElement?.closest('p,div,h1,h2,h3,h4,h5,h6,blockquote')||n.node.parentElement;if(!parent)continue;
        const chapter=bookMode?parent.closest('.book-chapter'):null;
        // content-visibility can skip a distant chapter. Gate on the chapter's
        // placeholder box before asking for any descendant paragraph geometry.
        if(chapter){let near=chapterRects.get(chapter);if(near===undefined){const box=chapter.getBoundingClientRect();near=box.bottom>=top&&box.top<=bottom;chapterRects.set(chapter,near);}if(!near)continue;}
        let rect=rects.get(parent);if(!rect){rect=parent.getBoundingClientRect();rects.set(parent,rect);}if(rect.bottom<top||rect.top>bottom)continue;
        const height=Math.max(1,rect.height),length=n.end-n.start,start=n.start+Math.floor(Math.max(0,(top-rect.top)/height)*length),end=n.start+Math.ceil(Math.min(1,(bottom-rect.top)/height)*length);result.push({start,end});
      }
      return result;
    }
    function offsetForPoint(node,domOffset){const point=byNode.get(node);if(!point||!Number.isSafeInteger(domOffset)||domOffset<0||domOffset>node.length)return undefined;const local=point.geometry.toText(domOffset);return Number.isSafeInteger(local)&&local>=0&&local<=point.end-point.start?point.start+local:undefined;}
    // speller-genre (A1): the scene of each stretch of the flat text (sections of a multi-scene editor), so the live check takes the epoch evidence of the scene of
    // the finding, as F7 does, and not of the whole editor text.
    function scenes(){const spans=[];for(const n of nodes){const id=n.node.parentElement?.closest('section[data-scene-id]')?.dataset.sceneId;if(!id)continue;const last=spans.at(-1);if(last&&last.sceneId===id)last.end=n.end;else spans.push({start:n.start,end:n.end,sceneId:id});}return spans;}
    return { text, range, intervals, offsetForPoint, scenes };
  }
  function sceneForId(project,sceneId) {
    if(!sceneId)return undefined;
    for(const chapter of project?.chapters||[]){const scene=chapter.scenes?.find(item=>item.id===sceneId);if(scene)return scene;}
    return undefined;
  }
  function visualScope(range,type,expected,textSnapshots,localMappings) {
    if(!range||range.collapsed||!editor.contains(range.startContainer)||!editor.contains(range.endContainer))return undefined;
    const location=sceneRootForNode(range.startContainer),endLocation=sceneRootForNode(range.endContainer);
    if(!location||!endLocation||location.root!==endLocation.root||location.sceneId!==endLocation.sceneId)return undefined;
    const project=getProject(),scene=sceneForId(project,location.sceneId);
    if(!scene)return undefined;
    let textSnapshot,snapshotStart,snapshotEnd;
    const node=range.startContainer;
    if(node===range.endContainer&&node.nodeType===Node.TEXT_NODE&&node.length<=MAX_VISUAL_TEXT_NODE_LENGTH&&
      range.startOffset>=0&&range.endOffset>range.startOffset&&range.endOffset-range.startOffset<=MAX_RETAINED_VISUAL_LENGTH){
      const initial=safeRangeText(location.root,range,MAX_RETAINED_VISUAL_LENGTH,1);
      if(initial===expected){
        textSnapshot=textSnapshots?.get(node);
        if(!textSnapshot){
          const parent=node.parentNode?.tagName==='P'&&node.parentNode.childNodes?.length===1&&node.parentNode.firstChild===node?node.parentNode:undefined;
          textSnapshot={node,data:node.data,parent};textSnapshots?.set(node,textSnapshot);
        }
        snapshotStart=range.startOffset;snapshotEnd=range.endOffset;
      }
    }
    let sceneStart,sceneEnd;
    if(type==='spelling'||type==='regional'){
      let mapping=localMappings?.get(location.root);
      if(!mapping){mapping=editorMapping(location.root);localMappings?.set(location.root,mapping);}
      sceneStart=mapping.position(range.startContainer,range.startOffset);sceneEnd=mapping.position(range.endContainer,range.endOffset);
    }
    return {range,type,expected,root:location.root,scene,sceneId:location.sceneId,sceneStart,sceneEnd,blocks:scene.blocks,
      projectIdentity:ownerIdentity(),projectId:project.id,language:project.language,writingMode:project.writingMode,
      textSnapshot,snapshotStart,snapshotEnd};
  }
  function validEditEvidence(evidence) {
    if(!evidence||typeof evidence.sceneId!=='string'||!evidence.sceneId||!evidence.scene||!Array.isArray(evidence.beforeBlocks)||!Array.isArray(evidence.afterBlocks))return false;
    const project=getProject(),scene=sceneForId(project,evidence.sceneId);
    return scene===evidence.scene&&scene.blocks===evidence.afterBlocks&&typeof evidence.beforeText==='string'&&typeof evidence.afterText==='string';
  }
  function visualRangeConnected(item) {
    const {range,root}=item||{};
    return !!range&&!range.collapsed&&!!root?.isConnected&&editor.contains(root)&&editor.contains(range.startContainer)&&editor.contains(range.endContainer);
  }
  function visualRootConnected(item) {
    const {range,root}=item||{};
    return !!range&&!!root?.isConnected&&editor.contains(root)&&editor.contains(range.startContainer)&&editor.contains(range.endContainer);
  }
  function refreshTextSnapshot(item,validatedSpan,textSnapshots) {
    const range=item?.range,node=range?.startContainer;
    if(node!==range?.endContainer||node?.nodeType!==Node.TEXT_NODE||node.length>MAX_VISUAL_TEXT_NODE_LENGTH||
      range.startOffset<0||range.endOffset<=range.startOffset||range.endOffset-range.startOffset>MAX_RETAINED_VISUAL_LENGTH)return;
    if(validatedSpan!==item.expected)return;
    let snapshot=textSnapshots.get(node);
    if(!snapshot){
      const parent=node.parentNode?.tagName==='P'&&node.parentNode.childNodes?.length===1&&node.parentNode.firstChild===node?node.parentNode:undefined;
      snapshot={node,data:node.data,parent};textSnapshots.set(node,snapshot);
    }
    item.textSnapshot=snapshot;item.snapshotStart=range.startOffset;item.snapshotEnd=range.endOffset;
  }
  function recoverCollapsedLineBreak(item,evidence,deltaCache,paragraphCache,scanBudget) {
    if(!item.range?.collapsed||!['insertLineBreak','insertParagraph'].includes(evidence.inputType))return false;
    const snapshot=item.textSnapshot,node=snapshot?.node;
    if(!snapshot||!node||node.nodeType!==Node.TEXT_NODE||node.length>MAX_VISUAL_TEXT_NODE_LENGTH||snapshot.data.length>MAX_VISUAL_TEXT_NODE_LENGTH||
      item.range.startContainer!==node||item.range.endContainer!==node||!item.root.contains(node)||!editor.contains(node))return false;
    const currentNodeText=node.data;
    const installRange=point=>{
      if(!point||point.endOffset-point.startOffset!==item.expected.length)return false;
      const range=document.createRange();
      try{range.setStart(point.node,point.startOffset);range.setEnd(point.node,point.endOffset);}catch{return false;}
      item.range=range;return true;
    };
    const fromSameNode=()=>{
      let byText=deltaCache.get(node);
      if(!byText){byText=new Map();deltaCache.set(node,byText);}
      let cached=byText.get(snapshot.data);
      if(!cached){
        const cost=snapshot.data.length+currentNodeText.length;
        if(cost>scanBudget.remaining)return undefined;
        scanBudget.remaining-=cost;
        cached={currentText:currentNodeText,change:singleLineBreakChange(snapshot.data,currentNodeText,MAX_VISUAL_TEXT_NODE_LENGTH)};
        byText.set(snapshot.data,cached);
      }
      if(cached.currentText!==currentNodeText||!cached.change)return undefined;
      const mapped=mapSpanAcrossLineBreak(cached.change,item.snapshotStart,item.snapshotEnd);
      return mapped?{node,startOffset:mapped.start,endOffset:mapped.end}:undefined;
    };
    const fromParagraph=()=>{
      const paragraph=snapshot.parent;
      if(!paragraph||paragraph.tagName!=='P'||paragraph.childNodes?.length<2||paragraph.childNodes.length>8||
        !paragraph.isConnected||!item.root.contains(paragraph)||!editor.contains(paragraph)||!paragraph.contains(node))return undefined;
      let byText=paragraphCache.get(paragraph);
      if(!byText){byText=new Map();paragraphCache.set(paragraph,byText);}
      let cached=byText.get(snapshot.data);
      if(!cached){
        cached={flat:undefined,change:undefined};byText.set(snapshot.data,cached);
        const maxCurrentLength=Math.min(MAX_VISUAL_TEXT_NODE_LENGTH,scanBudget.remaining-snapshot.data.length);
        if(maxCurrentLength<0)return undefined;
        const flat=boundedParagraphText(paragraph,maxCurrentLength,8);
        if(!flat)return undefined;
        const cost=snapshot.data.length+flat.text.length;
        if(cost>scanBudget.remaining)return undefined;
        scanBudget.remaining-=cost;
        cached.flat=flat;cached.change=singleLineBreakChange(snapshot.data,flat.text,MAX_VISUAL_TEXT_NODE_LENGTH);
      }
      if(!cached.change||!cached.flat)return undefined;
      const mapped=mapSpanAcrossLineBreak(cached.change,item.snapshotStart,item.snapshotEnd);
      if(!mapped||mapped.end-mapped.start!==item.expected.length)return undefined;
      return mapSpanToParagraphText(cached.flat.segments,mapped.start,mapped.end);
    };
    // Chromium may keep the original Text node as the paragraph tail after a
    // line break. Prefer a paragraph remap when that node's parent now has
    // several direct text/BR children; otherwise preserve the cheaper node path.
    if(snapshot.parent?.childNodes?.length>1&&installRange(fromParagraph()))return true;
    if(installRange(fromSameNode()))return true;
    return installRange(fromParagraph());
  }
  function preserveVisuals(evidence) {
    if(!validEditEvidence(evidence))return [];
    const project=getProject(),owner=ownerIdentity(),output=[];
    const candidates=[...retainedVisuals,...mentions.slice(0,MAX_RETAINED_VISUALS).map(hit=>hit.visual).filter(Boolean),...errors.slice(0,MAX_RETAINED_VISUALS).map(hit=>hit.visual).filter(Boolean),...regionalHits.slice(0,MAX_RETAINED_VISUALS).map(hit=>hit.visual).filter(Boolean)];
    const seen=new Set(),budget={remaining:256},rangeBudget={remaining:2048},deltaCache=new WeakMap(),paragraphCache=new WeakMap(),textSnapshots=new WeakMap(),scanBudget={remaining:100000};
    for(const item of candidates){
      if(output.length>=MAX_RETAINED_VISUALS)break;
      if(!item||typeof item.expected!=='string'||item.expected.length>MAX_RETAINED_VISUAL_LENGTH||seen.has(item))continue;
      seen.add(item);
      if(item.projectIdentity!==owner||item.projectId!==project?.id||item.language!==project?.language||item.writingMode!==project?.writingMode||!visualRootConnected(item))continue;
      const scene=sceneForId(project,item.sceneId),location=sceneRootForNode(item.range.startContainer),endLocation=sceneRootForNode(item.range.endContainer);
      if(scene!==item.scene||location?.root!==item.root||location?.sceneId!==item.sceneId||endLocation?.root!==item.root||endLocation?.sceneId!==item.sceneId)continue;
      if(item.sceneId===evidence.sceneId){if(item.scene!==evidence.scene||item.blocks!==evidence.beforeBlocks)continue;item.blocks=evidence.afterBlocks;}
      else if(item.blocks!==scene.blocks)continue;
      if(item.range.collapsed&&!recoverCollapsedLineBreak(item,evidence,deltaCache,paragraphCache,scanBudget))continue;
      if(!visualRangeConnected(item))continue;
      const before=liveBoundaryText(item.root,item.range,'before',{budget}),after=liveBoundaryText(item.root,item.range,'after',{budget});
      const span=safeRangeText(item.root,item.range,MAX_RETAINED_VISUAL_LENGTH,256,rangeBudget);
      if(before===undefined||after===undefined||span===undefined)continue;
      const safe=item.type==='spelling'||item.type==='regional'
        ? spellingVisualStillSafe({span,expected:item.expected,before,after})
        : mentionVisualStillSafe({span,expected:item.expected,before,after});
      if(safe){refreshTextSnapshot(item,span,textSnapshots);output.push(item);}
    }
    return output;
  }
  function onceIgnoreSpans(kind) {
    if(!currentGeometry)return [];
    const project=getProject(),owner=ownerIdentity(),mappingCache=new WeakMap(),spans=[];
    for(const anchor of onceIgnoreAnchors){
      if(anchor.kind!==kind||anchor.ownerIdentity!==owner||anchor.projectId!==project?.id)continue;
      const root=rootForScene(anchor.sceneId);if(!root)continue;
      let mapping=mappingCache.get(root);if(!mapping){mapping=editorMapping(root);mappingCache.set(root,mapping);}
      if(mapping.text.slice(anchor.start,anchor.end)!==anchor.rawWord)continue;
      const range=mapping.range(anchor.start,anchor.end);if(!range)continue;
      const start=currentGeometry.offsetForPoint(range.startContainer,range.startOffset),end=currentGeometry.offsetForPoint(range.endContainer,range.endOffset);
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||currentGeometry.text.slice(start,end)!==anchor.rawWord)continue;
      spans.push({kind,start,end,word:anchor.word});
    }
    return spans;
  }
  function applyCurrentExceptions(kind,offsets,text) {
    return filterOffsetsByExceptions(offsets,text,projectIgnoredWordSet(getOwner?.(),kind),onceIgnoreSpans(kind));
  }
  function refreshExceptionOffsets() {
    const text=currentGeometry?.text||'';
    spellingOffsets=applyCurrentExceptions('spelling',rawSpellingOffsets,text);
    regionalOffsets=applyCurrentExceptions('regional',rawRegionalOffsets,text);
  }
  function exceptionStatusText(spellingCount,regionalCount) {
    const deParts=[`${spellingCount} ${spellingCount===1?'Prüfhinweis':'Prüfhinweise'}`];
    const enParts=[`${spellingCount} ${spellingCount===1?'finding':'findings'}`];
    if(regionalCount){
      deParts.push(`${regionalCount} regionale ${regionalCount===1?'Variante':'Varianten'}`);
      enParts.push(`${regionalCount} regional ${regionalCount===1?'variant':'variants'}`);
    }
    deParts.push('lokal');enParts.push('local');
    const de=deParts.join(' · '),en=enParts.join(' · ');
    registerTranslation(de,en);
    return uiLanguage()==='en'?en:de;
  }
  function removeRetainedVisuals(type) { retainedVisuals=retainedVisuals.filter(item=>item.type!==type); }
  function visibleMarks(){
    if(!currentGeometry)return;
    const textSnapshots=new WeakMap(),localMappings=new WeakMap();
    // Text nodes arrive in document order. Merge touching ranges so a word spanning
    // formatted runs is painted once, then binary-search this compact visibility map.
    const intervals=[];
    for(const next of currentGeometry.intervals()){const last=intervals.at(-1);if(last&&next.start<=last.end)last.end=Math.max(last.end,next.end);else intervals.push({...next});}
    mentions=[];
    if(mentionOffsets){const{starts,ends,groups}=mentionOffsets;let paintedThrough=-1;for(const interval of intervals){let lo=0,hi=starts.length;while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<interval.start)lo=mid+1;else hi=mid;}for(let i=Math.max(lo,paintedThrough+1);i<starts.length&&starts[i]<=interval.end;i++){paintedThrough=i;const range=currentGeometry.range(starts[i],ends[i]);if(range){const expected=currentGeometry.text.slice(starts[i],ends[i]);mentions.push({start:starts[i],end:ends[i],entries:mentionGroups[groups[i]],range,type:'world',visual:visualScope(range,'world',expected,textSnapshots,localMappings)});}}}}
    errors=[];
    regionalHits=[];
    if(spellingOffsets){const{starts,ends}=spellingOffsets;let paintedThrough=-1;for(const interval of intervals){let lo=0,hi=starts.length;while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<interval.start)lo=mid+1;else hi=mid;}for(let i=Math.max(lo,paintedThrough+1);i<starts.length&&starts[i]<=interval.end;i++){paintedThrough=i;const range=currentGeometry.range(starts[i],ends[i]);if(range){const word=currentGeometry.text.slice(starts[i],ends[i]);errors.push({word,start:starts[i],end:ends[i],range,type:'spelling',visual:visualScope(range,'spelling',word,textSnapshots,localMappings)});}}}}
    if(regionalOffsets){const{starts,ends,hints}=regionalOffsets;let paintedThrough=-1;for(const interval of intervals){let lo=0,hi=starts.length;while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<interval.start)lo=mid+1;else hi=mid;}for(let i=Math.max(lo,paintedThrough+1);i<starts.length&&starts[i]<=interval.end;i++){paintedThrough=i;const range=currentGeometry.range(starts[i],ends[i]);if(range){const word=currentGeometry.text.slice(starts[i],ends[i]);regionalHits.push({word,start:starts[i],end:ends[i],range,type:'regional',hint:hints[i],visual:visualScope(range,'regional',word,textSnapshots,localMappings)});}}}}
    nameHits=rawNameHits.filter(hit=>intervals.some(interval=>hit.start<=interval.end&&hit.end>=interval.start));
    paint();
  }
  function paint() {
    if (supported) {
      const retained=retainedVisuals.filter(visualRangeConnected);
      CSS.highlights.set('world-mention', new Highlight(...mentions.map(m => m.range),...retained.filter(item=>item.type==='world').map(item=>item.range)));
      CSS.highlights.set('writing-spelling', new Highlight(...errors.map(e => e.range),...retained.filter(item=>item.type==='spelling').map(item=>item.range)));
      CSS.highlights.set('writing-regional', new Highlight(...regionalHits.map(hit=>hit.range),...retained.filter(item=>item.type==='regional').map(item=>item.range)));
      CSS.highlights.set('writing-name-consistency', new Highlight(...nameHits.map(hit=>hit.range)));
    }
    rectsDirty = true;
  }
  // RK24-Nacharbeit R2L: Zahl der Treffer des letzten Laufs, die nicht je Textstelle geprüft werden konnten (Anfragegrenze, kein Prüfstück bildbar,
  // Ausfall); sie bleiben beim Wortbefund (rot). 0 = alle Treffer wurden wie in F7 beurteilt. Keine Anzeige, nur Kennzeichen und Protokoll.
  let spellingContextLimited = 0;
  async function refresh() {
    clearTimeout(timer); epoch++; const mine = epoch; syncIgnoredOwner(); hideRegionalTooltip();hide(true); closeContextMenu();
    const p = getProject(), c = getChapter(),owner=ownerIdentity(),revision=getGeneration(); if (!p || !c) return;
    const g = geometry();
    currentGeometry=g;mentionOffsets=undefined;mentionGroups=[];spellingOffsets=undefined;regionalOffsets=undefined;
    rawNameHits=readNameHints(g);nameHits=[];
    let analysed;try{analysed=await background.run('annotations',{text:g.text,project:{language:p.language,world:p.world.map(w=>({id:w.id,title:w.title,aliases:w.aliases})),personalWords:p.personalWords,dictionaries:p.dictionaries}});}catch(e){if(mine===epoch){visibleMarks();status.textContent='Prüfung nicht verfügbar';status.title=e.message;}return;}
    if(mine!==epoch)return;
    const world=new Map(p.world.map(w=>[w.id,w]));mentionOffsets=analysed.mentionOffsets;mentionGroups=mentionOffsets.entryGroups.map(ids=>ids.map(id=>world.get(id)).filter(Boolean));removeRetainedVisuals('world');
    errors = [];visibleMarks();
    if (!isEnabled()||p.languageSettings?.spelling===false) { spellingContextLimited=0;rawSpellingOffsets=undefined;rawRegionalOffsets=undefined;regionalOffsets=undefined;removeRetainedVisuals('spelling');removeRetainedVisuals('regional');visibleMarks();status.textContent = 'Prüfung aus'; return; }
    status.textContent = 'Wörterbuch prüft …';
    const {unique}=analysed;
    const misspelled = new Set(),regionalHintRows=[];
    let germanSpellingUnavailable=false,germanArtifactStatus='incompatible',spellingFailure;
    try {
      for (let i = 0; i < unique.length; i += 5000) {
        let data;
        if(languageClient?.available&&typeof languageClient.spellBatch==='function'){
          // RK24-Nacharbeit R2: Rede-, Adress- und Projektwortform-Ausnahmen entscheidet danach spellContext je Textstelle, nicht die Wortliste.
          data=await languageClient.spellBatch(unique.slice(i,i+5000),{contextual:typeof languageClient.spellContext==='function'});
          if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;
          if(!data)throw new Error('Spelling request became stale');
        }else{
          const response=await fetch('/api/spell',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language:p.language,words:unique.slice(i,i+5000)})});
          data=await response.json();if(!response.ok)throw new Error(data.error);
          if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;
        }
        const germanStatus=data?.germanSpelling?.artifactStatus??data?.germanSpelling?.status??data?.artifactStatus;
        if(p.language?.startsWith('de-')&&(data?.status==='unavailable'||data?.checked===false||['missing','corrupt','incompatible'].includes(germanStatus))){
          germanSpellingUnavailable=true;
          germanArtifactStatus=['missing','corrupt','incompatible'].includes(germanStatus)?germanStatus:'incompatible';
        }
        for(const word of data.misspelled||[])if(typeof word==='string')misspelled.add(word.normalize('NFC'));
        for(const hint of data.regionalHints||[])if(typeof hint?.word==='string'&&hint.word)regionalHintRows.push(hint);
        for(const policy of data.policies||[])if(typeof policy?.word==='string'){
          const word=policy.word.normalize('NFC');
          if(policy.runtimePolicy==='WARN')misspelled.delete(word);
          else if(policy.runtimePolicy==='FORBIDDEN_STANDARD_SPELLING')misspelled.add(word);
        }
      }
    } catch (e) {
      spellingFailure=e;
      if(p.language?.startsWith('de-')&&e?.code==='ORTHOS_UNAVAILABLE'){
        germanSpellingUnavailable=true;
        germanArtifactStatus=['missing','corrupt','incompatible'].includes(e.artifactStatus)?e.artifactStatus:'incompatible';
      }
    }
    if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;
    rawRegionalOffsets=regionalRangesFromCandidates(g.text,analysed.spellCandidateOffsets,regionalHintRows,[...misspelled]);
    try{
      const misspelledList=[...misspelled],contextual=!spellingFailure&&!germanSpellingUnavailable&&p.language?.startsWith('de-')&&languageClient?.available&&typeof languageClient.spellContext==='function';
      let offsets=await background.run('spellingRanges',{text:g.text,misspelled:misspelledList,candidateRanges:analysed.spellCandidateOffsets,lines:contextual});if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;
      // RK24-Nacharbeit R2: Der Wortbefund gilt wortweise. Je Absatz mit Treffern entscheidet die Utility mit der Volltext-Funktion, welche Stellen
      // (Rede, Adresse, Projektwortform) keinen Fehler ergeben; nur diese Stellen entfallen. Schlägt das fehl, bleibt der Wortbefund.
      let limitedNow=0;
      if(contextual&&offsets.lines?.count){
        let exempt=null;try{exempt=await languageClient.spellContext({text:g.text,lines:offsets.lines,words:misspelledList,scenes:g.scenes?.()});}catch{exempt=null;}
        if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;
        limitedNow=exempt===null?offsets.count:(Number.isSafeInteger(exempt.kontextBegrenzt)?exempt.kontextBegrenzt:0);
        if(exempt?.length){offsets=await background.run('spellingRanges',{text:g.text,misspelled:misspelledList,candidateRanges:analysed.spellCandidateOffsets,exemptRanges:exempt});if(mine!==epoch||owner!==ownerIdentity()||revision!==getGeneration())return;}
      }
      spellingContextLimited=limitedNow;
      if(limitedNow>0)console.debug('Rechtschreibung: kontextBegrenzt',limitedNow,'Stellen (Wortbefund, nicht je Textstelle geprüft)');
      rawSpellingOffsets=offsets;refreshExceptionOffsets();removeRetainedVisuals('spelling');removeRetainedVisuals('regional');visibleMarks();
      if(germanSpellingUnavailable){
        status.textContent=tr('Teilweise geprüft · deutsches Wörterbuch nicht verfügbar','Partially checked · German dictionary unavailable');
        status.title=tr(`Das deutsche Wörterbuch ist ${({missing:'nicht verfügbar',corrupt:'beschädigt',incompatible:'nicht kompatibel'})[germanArtifactStatus]}; ungeprüfte Wörter sind nicht verifiziert.`, `The German spelling dictionary is ${germanArtifactStatus}; unchecked words are unverified.`);
      }else if(spellingFailure){
        status.textContent='Wörterbuch nicht verfügbar';status.title=String(spellingFailure.message??spellingFailure).slice(0,240);
      }else{
      status.textContent = exceptionStatusText(spellingOffsets?.count||0,regionalOffsets?.count||0);
        status.title = supported ? tr('Rechtsklick öffnet Vorschläge und Zusatzaktionen. Strg+Klick oder Alt+Enter öffnet eine Infokarte.','Right-click for suggestions and actions. Ctrl-click or Alt+Enter opens an information card.') : tr('Dieser Browser unterstützt keine Textmarkierungen. Verwende einen aktuellen Edge, Chrome oder Firefox.','This browser does not support text highlights. Use a current Edge, Chrome, or Firefox.');
      }
    }catch(e){if(mine===epoch){removeRetainedVisuals('spelling');removeRetainedVisuals('regional');rawSpellingOffsets=undefined;refreshExceptionOffsets();visibleMarks();status.textContent=germanSpellingUnavailable?tr('Teilweise geprüft · deutsches Wörterbuch nicht verfügbar','Partially checked · German dictionary unavailable'):'Wörterbuch nicht verfügbar';status.title=germanSpellingUnavailable?tr('Das deutsche Wörterbuch ist nicht verfügbar; ungeprüfte Wörter sind nicht verifiziert.','The German spelling dictionary is unavailable; unchecked words are unverified.'):String(e.message??e).slice(0,240);}}
  }
  // The timer and an early right-click share one check for the current edit.
  function checkNow() {
    return scheduledCheck ??= refresh();
  }
  function schedule(immediate = false,evidence) {
    clearTimeout(timer); epoch++; rectsDirty = true;hideRegionalTooltip(); hide(true); closeContextMenu();
    scheduledCheck = undefined;
    syncIgnoredOwner();
    const owner=getOwner?.(),projectId=owner?.id??getProject()?.id;
    onceIgnoreAnchors=rebaseOnceIgnoreAnchors(onceIgnoreAnchors,{ownerIdentity:owner??ownerIdentity(),projectId,evidence});
    retainedVisuals=immediate?[]:preserveVisuals(evidence);
    mentions = []; errors = [];regionalHits=[];nameHits=[];rawNameHits=[];mentionOffsets=undefined;mentionGroups=[];spellingOffsets=undefined;rawSpellingOffsets=undefined;regionalOffsets=undefined;rawRegionalOffsets=undefined;currentGeometry=undefined; paint();
    timer = setTimeout(checkNow, immediate ? 0 : 650);
  }
  function locate(x, y) {
    if (rectsDirty) {
      knownRects = [...mentions, ...errors, ...regionalHits,...nameHits].flatMap(hit => [...hit.range.getClientRects()].map(r => ({ hit, r })));
      rectsDirty = false;
    }
    return knownRects.find(({ r }) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)?.hit;
  }
  function elementFor(node) { return node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement; }
  function protectedTarget(node) { const element = elementFor(node); return !!element?.closest('[contenteditable="false"],.book-chapter-title'); }
  function sceneRootForNode(node) {
    if (!editor.contains(node) || protectedTarget(node)) return undefined;
    const element = elementFor(node), section = element?.closest('section[data-scene-id]');
    if (section && editor.contains(section)) return { root: section, sceneId: section.dataset.sceneId };
    const project = getProject(), current = getChapter();
    if (project?.writingMode === 'scenes' && current?.id) return { root: editor, sceneId: current.id };
    if (project?.writingMode === 'chapter' && current?.scenes?.length === 1) return { root: editor, sceneId: current.scenes[0].id };
    return undefined;
  }
  function caretFromPoint(event) {
    const hasPoint = Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && (event.clientX !== 0 || event.clientY !== 0 || event.button === 2);
    if (hasPoint) {
      const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
      if (range) return range;
      const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
      if (point) { const range = document.createRange(); range.setStart(point.offsetNode, point.offset); range.collapse(true); return range; }
    }
    const selection = window.getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
  }
  function pointIsSelected(selectionRange, caret) {
    if (!selectionRange || !caret) return false;
    try { return selectionRange.comparePoint(caret.startContainer, caret.startOffset) === 0; } catch { return false; }
  }
  function anchorForRange(range, root, sceneId, mapping = editorMapping(root)) {
    if (!range || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return undefined;
    const start = mapping.position(range.startContainer, range.startOffset), end = mapping.position(range.endContainer, range.endOffset);
    if (start === undefined || end === undefined || end < start) return undefined;
    return { sceneId, start, end, mapping };
  }
  function hitAtPoint(caret, x, y) {
    const underPointer = Number.isFinite(x) && Number.isFinite(y) ? locate(x, y) : undefined;
    const candidates = underPointer ? [underPointer, ...mentions, ...errors, ...regionalHits,...nameHits] : [...mentions, ...errors, ...regionalHits,...nameHits];
    for (const hit of candidates) {
      try { if (hit.range.comparePoint(caret.startContainer, caret.startOffset) === 0) return hit; } catch { /* A stale or unrelated range is ignored. */ }
    }
    return undefined;
  }
  function grammarHitsAtPoint(sceneId,pointOffset,event,mapping){
    const cached=languageClient?.currentHitsAt;
    if(typeof cached!=='function')return [];
    const hasPointer=event.button===2||Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)&&(event.clientX!==0||event.clientY!==0);
    const intersects=(start,end)=>{
      if(!hasPointer)return true;
      try{return clientRectsContainPoint(mapping.range(start,end)?.getClientRects(),event.clientX,event.clientY);}catch{return false;}
    };
    const grammarOnly=rows=>(rows||[]).filter(hit=>hit?.ruleId!=='DB-NAME-0001');
    const hits=new Set(grammarOnly(cached.call(languageClient,sceneId,pointOffset)).filter(hit=>intersects(hit.start,hit.end)));
    if(hasPointer||event.type==='keydown'){
      const before=previousCodePointOffset(mapping.text,pointOffset);
      if(before!==undefined&&before<pointOffset){
        for(const hit of grammarOnly(cached.call(languageClient,sceneId,before))){
          if(hit.end===pointOffset&&intersects(hit.start,hit.end)&&intersects(before,pointOffset))hits.add(hit);
        }
      }
    }
    return [...hits];
  }
  function nameHintAtPoint(sceneId,pointOffset,event,mapping,paintedHit){
    if(!paintedHit||typeof languageClient?.nameHintsAt!=='function'||!currentNameHint(paintedHit.nameHint))return undefined;
    const offsets=[pointOffset,previousCodePointOffset(mapping.text,pointOffset)].filter(Number.isSafeInteger),current=[];
    for(const offset of offsets){let hints;try{hints=languageClient.nameHintsAt(sceneId,offset);}catch{continue;}for(const hint of hints||[])if(hint?.id===paintedHit.id&&currentNameHint(hint))current.push(hint);}
    if(!current.length)return undefined;
    const hasPointer=Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)&&(event.button===2||event.clientX!==0||event.clientY!==0);
    if(hasPointer&&!clientRectsContainPoint(paintedHit.range.getClientRects(),event.clientX,event.clientY))return undefined;
    return {...paintedHit,nameHint:current[0]};
  }
  function captureContextAt(event) {
    const caret = caretFromPoint(event);
    if (!caret || !editor.contains(caret.startContainer) || protectedTarget(caret.startContainer)) return undefined;
    const location = sceneRootForNode(caret.startContainer);
    if (!location) return undefined;
    const mapping = editorMapping(location.root), pointOffset = mapping.position(caret.startContainer, caret.startOffset);
    if (pointOffset === undefined) return undefined;
    const selection = window.getSelection(), selectedRange = selection?.rangeCount && !selection.isCollapsed && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : undefined;
    const pointInsideSelection = pointIsSelected(selectedRange, caret);
    const word = wordPositions(mapping.text).find(item => item.start <= pointOffset && (pointOffset < item.end || (pointOffset === item.end && item.end === mapping.text.length)));
    const wordRange = word ? mapping.range(word.start, word.end) : undefined;
    const choice = chooseContextRange({ selection: selectedRange, pointInsideSelection, word: wordRange, caret: caret.cloneRange() });
    const targetRange = choice?.range?.cloneRange();
    const anchor = targetRange && choice.source === 'selection' ? anchorForRange(targetRange, location.root, location.sceneId, mapping) : word ? { sceneId: location.sceneId, start: word.start, end: word.end, mapping } : anchorForRange(targetRange, location.root, location.sceneId, mapping);
    const candidateHit = hitAtPoint(caret, event.clientX, event.clientY);
    let nameHit;
    for (const item of nameHits) {
      if (item.sceneId !== location.sceneId || pointOffset < item.sceneStart || pointOffset > item.sceneEnd) continue;
      nameHit = nameHintAtPoint(location.sceneId, pointOffset, event, mapping, item);
      if (nameHit) break;
    }
    const hit = candidateHit?.type === 'name' ? nameHit : candidateHit;
    const grammarHits=grammarHitsAtPoint(location.sceneId,pointOffset,event,mapping);
    let replacementAnchor;
    if (hit?.type === 'spelling'||hit?.type==='regional'||hit?.type==='name') {
      const mapped = anchorForRange(hit.range, location.root, location.sceneId, mapping);
      if (mapped && mapped.end > mapped.start) replacementAnchor = { sceneId: mapped.sceneId, start: mapped.start, end: mapped.end };
    }
    return {
      x: event.clientX, y: event.clientY, projectIdentity: ownerIdentity(), annotationEpoch: epoch,
      caret: caret.cloneRange(), targetRange, preservedSelection: choice?.source === 'selection',
      location, mapping, anchor: anchor && { sceneId: anchor.sceneId, start: anchor.start, end: anchor.end },
      targetAnchor: anchor && { sceneId: anchor.sceneId, start: anchor.start, end: anchor.end },
      rangeText: anchor ? mapping.text.slice(anchor.start, anchor.end) : '',
      hit, replacementAnchor, spellingWord: hit?.type === 'spelling' ? hit.word : undefined,
      regionalHint:hit?.type==='regional'?hit.hint:undefined,
      nameHit, nameHint: nameHit?.nameHint,
      nameAnchor: nameHit && { sceneId: nameHit.sceneId, start: nameHit.sceneStart, end: nameHit.sceneEnd },
      exceptionAnchor:replacementAnchor&&hit&&(hit.type==='spelling'||hit.type==='regional')?{kind:hit.type==='regional'?'regional':'spelling',...replacementAnchor,word:hit.word}:undefined,grammarHits,
      contextRange: targetRange?.cloneRange(), documentRevision:grammarHits.length?undefined:getGeneration(), sceneBlocks:grammarHits[0]?.blocks,
      language:grammarHits[0]?.language, configurationId:grammarHits[0]?.configurationId, configurationVersion:grammarHits[0]?.configurationVersion
    };
  }
  function restoreContextSelection(draft) {
    const selection = window.getSelection(); if (!selection || !draft.targetRange) return;
    try { selection.removeAllRanges(); selection.addRange(draft.targetRange.cloneRange()); } catch { /* The browser may have replaced the editor DOM. */ }
  }
  function currentContext(snapshot) {
    if (activeContext !== snapshot || !contextMenu?.isConnected) return false;
    const anchor = snapshot.contextAnchor;
    const range=snapshot.contextRange;
    if(!range||!editor.contains(range.startContainer)||!editor.contains(range.endContainer))return false;
    if(snapshot.grammarHits?.length&&!snapshot.grammarHits.every(hit=>languageClient?.isCurrentHit?.(hit)))return false;
    if(snapshot.nameHint&&!currentNameHint(snapshot.nameHint))return false;
    const liveAnchor=anchorForRange(range,snapshot.location.root,snapshot.sceneId,snapshot.mapping);
    if(!liveAnchor)return false;
    return isContextSnapshotCurrent(snapshot, {
      projectIdentity: ownerIdentity(), projectId: getProject()?.id, annotationEpoch: epoch, menuEpoch: contextSerial,
      sceneId: anchor?.sceneId || snapshot.sceneId, start: anchor?.start ?? snapshot.start, end: anchor?.end ?? snapshot.end,
      rangeText:snapshot.mapping.text.slice(liveAnchor.start,liveAnchor.end),documentRevision:snapshot.documentRevision===undefined?undefined:getGeneration(),sceneBlocks:snapshot.sceneBlocks,
      language:snapshot.language,configurationId:snapshot.configurationId,configurationVersion:snapshot.configurationVersion
    });
  }
  function setMenuPosition(menu, x, y) {
    const margin = 8; menu.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - margin))}px`;
    menu.style.top = `${Math.max(margin, Math.min(y, window.innerHeight - margin))}px`;
    requestAnimationFrame(() => {
      if (!menu.isConnected) return;
      const rect = menu.getBoundingClientRect(), left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)), top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin));
      menu.style.left = `${left}px`; menu.style.top = `${top}px`;
    });
  }
  let regionalTooltip,regionalTooltipFrame,regionalPointer;
  function hideRegionalTooltip(){if(regionalTooltipFrame){cancelAnimationFrame(regionalTooltipFrame);regionalTooltipFrame=undefined;}regionalPointer=undefined;if(regionalTooltip)regionalTooltip.hidden=true;}
  function updateRegionalTooltip(event){
    if(!regionalOffsets?.count||event.pointerType==='touch'){hideRegionalTooltip();return;}
    regionalPointer={x:event.clientX,y:event.clientY};if(regionalTooltipFrame)return;
    regionalTooltipFrame=requestAnimationFrame(()=>{
      regionalTooltipFrame=undefined;const point=regionalPointer;if(!point)return;
      const hit=locate(point.x,point.y);if(hit?.type!=='regional'){if(regionalTooltip)regionalTooltip.hidden=true;return;}
      regionalTooltip??=make('div','regional-hint-tooltip');regionalTooltip.setAttribute('role','tooltip');
      if(!regionalTooltip.isConnected){const style=getComputedStyle(popover);Object.assign(regionalTooltip.style,{position:'fixed',zIndex:'1400',maxWidth:'360px',padding:'7px 10px',borderRadius:'6px',border:`1px solid ${style.borderColor||'#d4ddda'}`,boxShadow:'0 5px 18px #182b2826',fontSize:'13px',lineHeight:'1.45',pointerEvents:'none',backgroundColor:style.backgroundColor||'#fff',color:style.color||'#243134'});document.body.append(regionalTooltip);}
      regionalTooltip.hidden=false;
      regionalTooltip.textContent=`${hit.word} · ${regionalHintDescription(hit.hint,getProject()?.language,uiLanguage())}`;
      const left=Math.max(8,Math.min(point.x+12,window.innerWidth-380)),top=Math.max(8,Math.min(point.y+16,window.innerHeight-90));
      regionalTooltip.style.left=`${left}px`;regionalTooltip.style.top=`${top}px`;
    });
  }
  function menuActionLabel(item, entry) {
    if (item.action === 'suggestion') return item.value;
    if (item.action === 'grammar-replacement') return tr(`Ersetzen durch „${item.value}“`,`Replace with “${item.value}”`);
    if (item.action === 'regional-replacement') return tr(`Durch „${item.value}“ ersetzen`,`Replace with “${item.value}”`);
    if (item.action === 'name-replacement') return tr(`Durch „${item.value}“ ersetzen`,`Replace with “${item.value}”`);
    if (item.action === 'name-create') return tr('Als eigenen Namen eintragen','Add as a name of your own');
    if (item.action === 'name-approve') return tr('Dieses Namenspaar im Projekt akzeptieren','Accept this name pair in this project');
    if (item.action === 'ignore-once') return tr('Einmal ignorieren','Ignore once');
    if (item.action === 'ignore-project') return tr('Für dieses Projekt ignorieren','Ignore in this project');
    if (item.action === 'add-word') return tr('Zum Projektwörterbuch hinzufügen','Add to project dictionary');
    if (item.action === 'add-personal-word') return tr('Zum persönlichen Wörterbuch hinzufügen','Add to personal dictionary');
    if (item.action === 'copy-idea') return tr('Als Idee kopieren','Copy as idea');
    if (item.action === 'scrap-selection') return tr('Nach Scrapped verschieben','Move to Scrapped');
    if (item.action === 'comment') return tr('Kommentar hinzufügen','Add comment');
    if (item.action === 'open-card') return entry ? tr(`${entry.title} · Infokarte öffnen`,`Open ${entry.title} card`) : tr('Infokarte öffnen','Open information card');
    if (item.action === 'open-entry') return entry ? tr(`${entry.title} öffnen`,`Open ${entry.title}`) : tr('Eintrag öffnen','Open entry');
    if (item.action === 'usages') return entry ? tr(`Verwendungen von ${entry.title} anzeigen`,`Show usages of ${entry.title}`) : tr('Verwendungen anzeigen','Show usages');
    return '';
  }
  function runMenuAction(item, snapshot) {
    if (!currentContext(snapshot)) { closeContextMenu(); return; }
    if(item.action==='grammar-replacement'){
      if(!languageClient?.isCurrentHit?.(item.hit)){closeContextMenu({restoreEditor:true});return;}
      closeContextMenu({restoreEditor:true});
      try{Promise.resolve(onApplyCorrection?.({hit:item.hit,replacement:item.value})).catch(()=>{});}catch{/* A stale or unsupported editor target is safely ignored. */}
      return;
    }
    if(item.action==='name-replacement'||item.action==='name-create'||item.action==='name-approve'){
      const hint=snapshot.nameHint,owner=getOwner?.(),expected=hint?.expected||hint?.variant;
      if(!hint||!currentNameHint(hint)||!owner||owner!==snapshot.projectIdentity||owner.id!==snapshot.projectId){closeContextMenu({restoreEditor:true});return;}
      if(item.action==='name-replacement'){
        const target=snapshot.nameAnchor;
        closeContextMenu({restoreEditor:true});
        if(target&&typeof item.value==='string'&&item.value)replaceWord(target,item.value);
        return;
      }
      if(item.action==='name-create'){
        closeContextMenu({restoreEditor:true});
        if(expected)onCreateName?.(expected);
        return;
      }
      const counterpart=typeof item.value==='string'?item.value:hint.replacement||hint.replacements?.[0]?.value;
      closeContextMenu({restoreEditor:true});
      if(counterpart&&addApprovedNamePair(owner,expected,counterpart)){
        try{onLanguageExceptionChange?.();}catch{/* The project pair is stored; a later refresh can re-read it. */}
      }
      return;
    }
    const spellingWord = snapshot.exceptionAnchor?.word || snapshot.spellingWord;
    closeContextMenu({restoreEditor:true});
    if (item.action === 'copy-idea') { onCopyIdea?.(snapshot); return; }
    if (item.action === 'scrap-selection') { onScrap?.(snapshot); return; }
    if (item.action === 'comment') { if (snapshot.anchor) onComment?.({ ...snapshot.anchor }); return; }
    if (item.action === 'ignore-once') {
      const target=snapshot.exceptionAnchor,owner=getOwner?.();
      if(!target||!owner||owner!==snapshot.projectIdentity||owner.id!==snapshot.projectId)return;
      const text=snapshot.mapping?.text,anchor=createOnceIgnoreAnchor({ownerIdentity:owner,projectId:owner.id,sceneId:target.sceneId,start:target.start,end:target.end,word:target.word,text,kind:target.kind});
      if(!anchor)return;
      syncIgnoredOwner();
      if(!onceIgnoreAnchors.some(existing=>existing.kind===anchor.kind&&existing.sceneId===anchor.sceneId&&existing.start===anchor.start&&existing.end===anchor.end&&existing.word===anchor.word))onceIgnoreAnchors.push(anchor);
      if(onceIgnoreAnchors.length>MAX_RETAINED_VISUALS)onceIgnoreAnchors=onceIgnoreAnchors.slice(-MAX_RETAINED_VISUALS);
      retainedVisuals=retainedVisuals.filter(visual=>!(visual.type===target.kind&&visual.sceneId===target.sceneId&&visual.sceneStart===target.start&&visual.sceneEnd===target.end&&exactWord(visual.expected)===exactWord(target.word)));
      refreshExceptionOffsets();visibleMarks();if(status)status.textContent=exceptionStatusText(spellingOffsets?.count||0,regionalOffsets?.count||0);
      return;
    }
    if (item.action === 'ignore-project') {
      const target=snapshot.exceptionAnchor,owner=getOwner?.();
      if(!target||!owner||owner!==snapshot.projectIdentity||owner.id!==snapshot.projectId)return;
      if(!addProjectIgnoredWord(owner,target.kind,target.word))return;
      retainedVisuals=retainedVisuals.filter(visual=>!(visual.type===target.kind&&exactWord(visual.expected)===exactWord(target.word)));
      refreshExceptionOffsets();visibleMarks();if(status)status.textContent=exceptionStatusText(spellingOffsets?.count||0,regionalOffsets?.count||0);
      try{onLanguageExceptionChange?.();}catch{/* The project mutation is already committed; a later refresh can re-read it. */}
      return;
    }
    if (item.action === 'add-word') { if (spellingWord) { onAddWord?.(spellingWord); schedule(true); } return; }
    if (item.action === 'add-personal-word') { if(spellingWord)Promise.resolve(onAddPersonalWord?.(spellingWord)).then(()=>schedule(true)).catch(()=>{});return; }
    if (item.action === 'suggestion'||item.action==='regional-replacement') { if (snapshot.replacementAnchor) replaceWord(snapshot.replacementAnchor, item.value); return; }
    const entry = item.entry;
    if (item.action === 'open-card' && entry) { const hit = snapshot.worldHit; if (hit) show({ ...hit, entries: [entry] }, true, snapshot.menuPoint); return; }
    if (item.action === 'open-entry' && entry) { onEdit?.(entry.id); return; }
    if (item.action === 'usages' && entry) {
      if (getProject()?.chapters?.some(chapter => chapter.id === entry.id)) onEdit?.(entry.id);
      else (onUsages || onEdit)?.(entry.id);
    }
  }
  function appendMenuItem(menu, item, snapshot) {
    const button = make('button', 'context-menu-item', menuActionLabel(item, item.entry)); button.type = 'button'; button.setAttribute('role','menuitem'); button.dataset.contextAction = item.action;
    if (item.value !== undefined) button.dataset.suggestion = item.value;
    button.addEventListener('pointerdown', event => event.preventDefault()); button.addEventListener('click', event => { event.stopPropagation(); runMenuAction(item, snapshot); }); menu.append(button); return button;
  }
  function renderContextMenu(draft, event, spellingHit, regionalHit, nameHit, worldHit) {
    const grammarFindings=(draft.grammarHits||[]).map(hit=>{
      const metadata=getRuleMetadata(hit.ruleId),category=String(hit.category||'').toUpperCase();
      const categoryLabel=['GRAMMAR','ORTHOGRAPHY'].includes(category)?tr('Grammatik','Grammar'):tr('Satzzeichen & Typografie','Punctuation & typography');
      const title=metadata?translatedRuleTitle(metadata):hit.ruleId;
      const explanation=orthosMessage(hit)||(metadata?translatedRuleExplanation(metadata):hit.message);
      return {hit,label:`${categoryLabel} · ${title||hit.ruleId}`,explanation:explanation||hit.message,
        replacements:hit.canApply?hit.replacements:[]};
    });
    const grammarAnchor=grammarFindings.length?{sceneId:grammarFindings[0].hit.sceneId,start:grammarFindings[0].hit.start,end:grammarFindings[0].hit.end}:undefined;
    const targetAnchor = draft.anchor || draft.targetAnchor || grammarAnchor;
    const project = getProject(), worldEntries = (worldHit?.entries || []).map(entry => project?.chapters?.some(chapter => chapter.id === entry.id) ? { ...entry, showUsages: false } : entry);
    const groups = buildEditorContextGroups({ spelling: !!spellingHit, spellingWord: spellingHit?.word, spellingRange: draft.replacementAnchor, regionalHint:regionalHit?.hint, nameHint:nameHit?.nameHint, grammarFindings, worldEntries, canComment: !!(onComment && draft.anchor) });
    if ((onScrap || onCopyIdea) && draft.preservedSelection && draft.anchor && draft.rangeText?.trim()) {
      const items = [];
      if (onCopyIdea) items.push({action:'copy-idea'});
      if (onScrap) items.push({action:'scrap-selection'});
      groups.unshift({key:'scrapped',items});
    }
    const regionalGroup=groups.find(group=>group.key==='regional-actions');if(regionalGroup)regionalGroup.description=regionalHintDescription(regionalHit.hint,getProject()?.language,uiLanguage());
    const nameGroup=groups.find(group=>group.key==='name-consistency-actions');if(nameGroup)nameGroup.description=nameHit.nameHint.message||nameHit.nameHint.shortMessage||tr('Dieser Name wird an anderer Stelle anders geschrieben.','This name is spelled differently elsewhere.');
    if(spellingHit&&onAddPersonalWord)groups.find(group=>group.key==='spelling-actions').items.push({action:'add-personal-word'});
    if (!groups.some(group => group.items.length||group.description) || !targetAnchor) return false;
    event.preventDefault();
    hide(true); closeContextMenu();
    const menuEpoch = ++contextSerial, owner = getProject();
    const snapshot = {
      projectIdentity: ownerIdentity(), projectId: owner?.id, annotationEpoch: epoch, menuEpoch,
      sceneId: targetAnchor.sceneId, start: targetAnchor.start, end: targetAnchor.end,
      rangeText: draft.mapping.text.slice(targetAnchor.start, targetAnchor.end), contextAnchor: targetAnchor,
      anchor: draft.anchor, replacementAnchor: draft.replacementAnchor, spellingWord: spellingHit?.word,
      exceptionAnchor:draft.exceptionAnchor,regionalHint:draft.regionalHint,nameHint:nameHit?.nameHint||draft.nameHint,nameAnchor:draft.nameAnchor,
      worldHit, hit: draft.hit, grammarHits:draft.grammarHits||[],restoreRange: draft.targetRange?.cloneRange(),
      contextRange:draft.contextRange?.cloneRange(),documentRevision:draft.documentRevision,sceneBlocks:draft.sceneBlocks,
      language:draft.language,configurationId:draft.configurationId,configurationVersion:draft.configurationVersion,
      location:draft.location,mapping:draft.mapping
    };
    activeContext = snapshot;
    const menu = make('div','editor-context-menu'); menu.id = 'editor-context-menu'; menu.setAttribute('role','menu'); menu.setAttribute('aria-label',tr('Editor-Kontextmenü','Editor context menu')); menu.tabIndex = -1;
    contextMenu = menu;
    let hasGroup = false, firstItem;
    for (const group of groups) {
      if (hasGroup) menu.append(make('div','context-menu-separator'));
      hasGroup = true;
      const section = make('div','context-menu-group'); section.dataset.contextGroup = group.key;
      const heading = group.label === 'suggestions' ? tr('Vorschläge','Suggestions') : group.label === 'Grammar' ? tr('Grammatik','Grammar') : group.label === 'Regional variant' ? tr('Regionale Variante','Regional variant') : group.label === 'Rare word' ? tr('Seltenes Wort','Rare word') : group.label === 'Name consistency' ? tr('Namenskonsistenz','Name consistency') : group.label;
      if (heading) section.append(make('div','context-menu-label',heading));
      if(group.description) section.append(make('div','context-menu-status',group.description));
      if(group.findings){
        for(const finding of group.findings){
          { // PG-5 Runde 2 (P5-03): Option, Hinweis oder Stil steht als Text vor der Regel; Fehler bleiben unverändert.
            const kindLabel=findingLabel(finding.hit,uiLanguage()==='en');
            const base=finding.label||finding.hit.ruleId||tr('Grammatiktreffer','Grammar finding');
            section.append(make('div','context-menu-label',kindLabel?`${kindLabel} · ${base}`:base));
          }
          if(finding.explanation) section.append(make('div','context-menu-status',finding.explanation));
          if(!finding.replacements.length)section.append(make('div','context-menu-status',finding.hit.insertion?tr('Das fehlende Satzzeichen kannst du in der Textprüfung (F7) einfügen.','Insert the missing punctuation mark in the full text review (F7).'):tr('Für diesen Treffer ist hier kein passender Ersatz verfügbar.','No replacement is available for this finding.')));
          // PG-7 (Z3): Vorschläge wahrscheinlicher Fehler stehen als Text da und werden nie per Klick angewendet.
          if(finding.replacements.length&&!finding.replacements.some(value=>canClickGrammarReplacement(finding.hit,value)))section.append(make('div','context-menu-status',tr(`Vorschlag (wird nicht automatisch übernommen): ${finding.replacements.join(', ')}`,`Suggestion (not applied automatically): ${finding.replacements.join(', ')}`)));
          else for(const value of finding.replacements.filter(value=>canClickGrammarReplacement(finding.hit,value))){const button=appendMenuItem(section,{action:'grammar-replacement',value,hit:finding.hit},snapshot);firstItem||=button;}
        }
      } else if (group.key === 'spelling-suggestions') {
        const statusLine = make('div','context-menu-status',suggestionText('loading')); statusLine.setAttribute('role','status'); section.append(statusLine);
      } else if (group.items.length && group.items[0].action === 'suggestion') {
        for (const item of group.items) { const button=appendMenuItem(section,item,snapshot); firstItem ||= button; }
      } else if(group.items.length) for (const item of group.items) { const button=appendMenuItem(section,item,snapshot); firstItem ||= button; }
      menu.append(section);
    }
    menu.addEventListener('keydown', event => {
      const items = [...menu.querySelectorAll('[role="menuitem"]')]; if (!items.length) return;
      const current = items.indexOf(document.activeElement); let next;
      if (event.key === 'ArrowDown') next = (current + 1 + items.length) % items.length;
      else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
      else if (event.key === 'Home') next = 0; else if (event.key === 'End') next = items.length - 1;
      else return;
      event.preventDefault(); items[next].focus();
    });
    document.body.append(menu); const bounds=draft.caret?.getBoundingClientRect?.();snapshot.menuPoint={x:Number.isFinite(event.clientX)?event.clientX:bounds?.left||0,y:Number.isFinite(event.clientY)?event.clientY:bounds?.bottom||0};setMenuPosition(menu,snapshot.menuPoint.x,snapshot.menuPoint.y);
    requestAnimationFrame(() => { if (currentContext(snapshot)) (firstItem || menu).focus({ preventScroll: true }); });
    if (spellingHit) loadContextSuggestions(snapshot, spellingHit.word);
    return true;
  }
  async function loadContextSuggestions(snapshot, word) {
    const group = contextMenu?.querySelector('[data-context-group="spelling-suggestions"]'); if (!group) return;
    try {
      const project = getProject(),data = await rankedSpellingSuggestions(word,project,snapshot.mapping,snapshot.replacementAnchor?.start);
      if (!currentContext(snapshot) || !group.isConnected) return;
      group.replaceChildren(make('div','context-menu-label',tr('Vorschläge','Suggestions')));
      const outcome=spellingSuggestionOutcome(data); // Option A: empty, unavailable and work-limited are told apart; an empty list is never shown as the full answer
      if (outcome.kind!=='ready') { const statusLine=make('div','context-menu-status',suggestionText(outcome.kind));statusLine.setAttribute('role','status');group.append(statusLine);return; }
      for (const value of outcome.suggestions.slice(0,8)) appendMenuItem(group,{action:'suggestion',value},snapshot);
      if (outcome.dictionaryUnavailable) { const statusLine=make('div','context-menu-status',suggestionText('dictionary-unavailable'));statusLine.setAttribute('role','status');group.append(statusLine); }
      if (outcome.budgetHit) { const statusLine=make('div','context-menu-status',suggestionText('budget-partial'));statusLine.setAttribute('role','status');group.append(statusLine); }
    } catch {
      if (!currentContext(snapshot) || !group.isConnected) return;
      group.replaceChildren(make('div','context-menu-label',tr('Vorschläge','Suggestions')));const statusLine=make('div','context-menu-status',suggestionText('unavailable'));statusLine.setAttribute('role','status');group.append(statusLine);
    } finally {
      // Suggestions arrive asynchronously and can make the menu much taller.
      // Re-clamp it to the viewport so lower actions stay reachable at any zoom.
      if(currentContext(snapshot)&&snapshot.menuPoint)setMenuPosition(contextMenu,snapshot.menuPoint.x,snapshot.menuPoint.y);
    }
  }
  async function spellingSuggestions(word,language,context={}){
    if(window.writingDesktop?.language?.suggest)return window.writingDesktop.language.suggest({word,language,...context});
    const response=await fetch('/api/suggest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({word,language,...context})});
    const data=await response.json();if(!response.ok)throw Error(data.error||'Suggestions unavailable');return data;
  }
  async function rankedSpellingSuggestions(word,project,mapping,start){
    const utilitySuggest=typeof window.writingDesktop?.language?.suggest==='function';
    const request=editorSpellingSuggestionRequest(mapping?.text,start,word,utilitySuggest);
    const data=await spellingSuggestions(word,project?.language,request.context);
    if(request.rankInRenderer)data.suggestions=await background.run('language-suggest-rank',{word,candidates:data.suggestions,contextualOrder:data.contextualOrder,world:(project?.world||[]).map(entry=>({title:entry.title,aliases:entry.aliases})),words:project?.personalWords||[],language:project?.language,fantasyEnabled:project?.languageSettings?.fantasyLexicon!==false});
    return data;
  }
  function rootForScene(sceneId) {
    const project = getProject();
    if (project?.writingMode === 'scenes' && getChapter()?.id === sceneId) return editor;
    const roots = [...editor.querySelectorAll('section[data-scene-id]')];
    if (roots.length) return roots.find(root => root.dataset.sceneId === sceneId);
    const scenes = getChapter()?.scenes;
    if (project?.writingMode === 'chapter' && scenes?.length === 1 && scenes[0].id === sceneId) return editor;
  }
  function currentNameHint(hint) {
    return !!hint && (typeof languageClient?.isCurrentNameHint !== 'function' || languageClient.isCurrentNameHint(hint));
  }
  function namePreferred(hint) {
    return typeof hint?.replacement==='string'&&hint.replacement?hint.replacement:hint?.replacements?.find(item=>typeof item?.value==='string'&&item.value)?.value;
  }
  function readNameHints(g) {
    if (typeof languageClient?.getNameHints !== 'function') return [];
    const roots=[...editor.querySelectorAll('section[data-scene-id]')].map(root=>({root,sceneId:root.dataset.sceneId}));
    if(!roots.length){const chapter=getChapter(),project=getProject();
      const sceneId=project?.writingMode==='scenes'?chapter?.id:project?.writingMode==='chapter'&&chapter?.scenes?.length===1?chapter.scenes[0].id:undefined;
      if(sceneId)roots.push({root:editor,sceneId});
    }
    const hits=[];
    for(const {root,sceneId} of roots){
      if(!sceneId||!editor.contains(root))continue;
      let rows;try{rows=languageClient.getNameHints(sceneId);}catch{continue;}
      if(!Array.isArray(rows)||!rows.length)continue;
      const mapping=editorMapping(root);
      for(const hint of rows){
        if(hits.length>=2000)break;
        const expected=typeof hint?.expected==='string'?hint.expected:hint?.variant;
        const start=hint?.startOffset,end=hint?.endOffset;
        if(hint?.sceneId!==sceneId||!expected||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>mapping.text.length||mapping.text.slice(start,end)!==expected||!currentNameHint(hint))continue;
        const range=mapping.range(start,end);if(!range)continue;
        const globalStart=g.offsetForPoint(range.startContainer,range.startOffset),globalEnd=g.offsetForPoint(range.endContainer,range.endOffset);
        if(!Number.isSafeInteger(globalStart)||!Number.isSafeInteger(globalEnd)||globalEnd<=globalStart||g.text.slice(globalStart,globalEnd)!==expected)continue;
        hits.push({...hint,expected,word:expected,start:globalStart,end:globalEnd,sceneStart:start,sceneEnd:end,sceneId,range,type:'name',nameHint:hint});
      }
    }
    return hits;
  }
  let namePaintFrame;
  function refreshNameHints(sceneId) {
    if (!currentGeometry || !rootForScene(sceneId) || namePaintFrame) return;
    namePaintFrame = requestAnimationFrame(() => {
      namePaintFrame = undefined;
      if (!currentGeometry) return;
      rawNameHits = readNameHints(currentGeometry);
      visibleMarks();
    });
  }
  function replaceWord(anchor, replacement) {
    const root = rootForScene(anchor.sceneId); if (!root) return;
    const mapping = editorMapping(root);
    // Replace only the changed middle (e.g. "haben" -> "haben," inserts just the comma), so formatting runs inside the
    // anchor word stay untouched. The anchor itself was already validated against the current text by the caller.
    const expected = mapping.text.slice(anchor.start, anchor.end);
    const edit = minimalReplacement(expected, replacement);
    const fullReplacement = replacement;
    const range = mapping.range(anchor.start + edit.start, anchor.start + edit.end); if (!range) return;
    replacement = edit.text;
    const selection = window.getSelection(); if (!selection) return;
    editor.focus({preventScroll:true}); selection.removeAllRanges(); selection.addRange(range);
    // insertText keeps the browser's native undo stack and dispatches the editor input path used by autosave.
    const insert = () => document.execCommand('insertText',false,replacement);
    if (onWordReplacement) onWordReplacement(anchor, expected, fullReplacement, insert);
    else insert();
  }
  function contextMenuForEvent(event) {
    const saved = rightMouseSnapshot; rightMouseSnapshot = undefined;
    if (saved && Math.abs(saved.x-event.clientX)<=2 && Math.abs(saved.y-event.clientY)<=2 && saved.projectIdentity===ownerIdentity() && saved.annotationEpoch===epoch && (saved.documentRevision===undefined||saved.documentRevision===getGeneration()) && (saved.grammarHits||[]).every(hit=>languageClient?.isCurrentHit?.(hit)) && (!saved.nameHint||currentNameHint(saved.nameHint))) return saved;
    return captureContextAt(event);
  }
  function retainedMarkAt(draft) {
    return supported && !draft.hit && retainedVisuals.some(item =>
      item.root === draft.location.root && item.sceneId === draft.location.sceneId &&
      visualRangeConnected(item) && pointIsSelected(item.range, draft.caret));
  }
  async function recheckContext(event, draft) {
    // A retained underline is only a reason to check. It cannot authorize an edit.
    event.preventDefault();
    const revision = getGeneration();
    const check = checkNow();
    const pending = make('div', 'editor-context-menu');
    pending.setAttribute('role', 'status');
    pending.append(make('div', 'context-menu-status', tr('Wird geprüft …', 'Checking…')));
    contextMenu = pending;
    document.body.append(pending);
    setMenuPosition(pending, draft.x, draft.y);
    try {
      await check;
    } catch {
      if (contextMenu === pending) closeContextMenu();
      return;
    }
    // Escape, navigation, another click or another edit can dismiss this request.
    if (contextMenu !== pending) return;
    closeContextMenu();
    if (scheduledCheck !== check || revision !== getGeneration() || draft.projectIdentity !== ownerIdentity()) return;
    const current = captureContextAt(event);
    if (!current || current.location.root !== draft.location.root || current.location.sceneId !== draft.location.sceneId ||
        current.anchor?.start !== draft.anchor?.start || current.anchor?.end !== draft.anchor?.end ||
        current.rangeText !== draft.rangeText) return;
    return current;
  }
  function position(hit, anchor) {
    const fragments=Array.from(hit.range.getClientRects());
    const target=anchor&&fragments.find(rect=>clientRectsContainPoint([rect],anchor.x,anchor.y));
    const r=target||fragments.find(rect=>rect.bottom>=0&&rect.top<=window.innerHeight&&rect.right>=0&&rect.left<=window.innerWidth)
      ||hit.range.getBoundingClientRect();
    const width = Math.min(370, window.innerWidth - 24);
    popover.style.width = `${width}px`;
    const left = Math.min(Math.max(12, r.left), window.innerWidth - width - 12);
    const topInset = document.querySelector('.desktop-titlebar')?.getBoundingClientRect().bottom ?? 0;
    const height = popover.getBoundingClientRect().height;
    const maxTop = window.innerHeight - height - 12;
    const preferred = r.bottom + 9 <= maxTop ? r.bottom + 9 : r.top - height - 9;
    popover.style.left = `${left}px`;
    popover.style.top = `${Math.max(topInset + 12, Math.min(preferred, maxTop))}px`;
  }
  function worldCard(entry, body) {
    body.append(make('div', 'eyebrow', labels[entry.category]), make('h3', '', entry.title));
    if (entry.summary) body.append(make('p', 'reference-summary', entry.summary));
    if (entry.aliases) body.append(make('div', 'reference-aliases', `Auch bekannt als: ${entryNames(entry).slice(1).join(' · ')}`));
    if (entry.appearance) { body.append(make('h4', '', entry.category === 'place' ? 'Erscheinungsbild & Besonderheiten' : 'Aussehen & Kleidung'), make('p', 'reference-details', entry.appearance)); }
    if (entry.details) body.append(make('h4', '', 'Notizen & Hintergrund'), make('p', 'reference-details', entry.details));
    if (!entry.details && !entry.appearance && !entry.summary) body.append(make('p', 'helper', 'Noch keine Notizen hinterlegt.'));
    if (entry.tags) body.append(make('div', 'card-tags', entry.tags));
    const edit = make('button', 'quiet-button', 'Eintrag bearbeiten'); edit.addEventListener('click', () => { hide(true); onEdit(entry.id); }); body.append(edit);
  }
  async function show(hit, pin = false, anchor) {
    clearTimeout(hideTimer); closeContextMenu();
    if (shown === hit && !popover.hidden) { if (pin) pinned = true; position(hit, anchor); return; }
    if (pinned && !pin) return;
    const project = getProject(), location = hit.type === 'spelling'||hit.type==='regional'||hit.type==='name' ? sceneRootForNode(hit.range.startContainer) : undefined;
    const mapped = location && anchorForRange(hit.range,location.root,location.sceneId);
    const request = { epoch, projectIdentity: ownerIdentity(), projectId: project?.id, sceneId: mapped?.sceneId, start: mapped?.start, end: mapped?.end, rangeText: mapped?.mapping.text.slice(mapped.start,mapped.end), word: hit.word };
    const current = () => {
      const text=request.sceneId&&sceneTextForAnchor(request.sceneId);
      return shown === hit && epoch === request.epoch && ownerIdentity() === request.projectIdentity && getProject()?.id === request.projectId && hit.word === request.word &&
        (!request.sceneId || text !== undefined && text.slice(request.start,request.end) === request.rangeText) &&
        (hit.type!=='name'||currentNameHint(hit.nameHint));
    };
    shown = hit; pinned = pin; popover.replaceChildren(); popover.hidden = false;
    const header = make('div', 'reference-toolbar'), hint = make('span', '', pin ? 'Infokarte · angeheftet' : 'Klicken zum Anheften'), close = make('button', 'icon-button', '×');
    close.setAttribute('aria-label', 'Infokarte schließen'); close.addEventListener('click', () => hide(true)); header.append(hint, close); popover.append(header);
    const body = make('div', 'reference-body'); popover.append(body);
    if (hit.type === 'world') {
      if (hit.entries.length === 1) worldCard(hit.entries[0], body);
      else { body.append(make('p', 'helper', 'Dieser Name gehört zu mehreren Einträgen:')); for (const entry of hit.entries) { const b = make('button', 'reference-choice', `${entry.title} · ${labels[entry.category]}`); b.addEventListener('click', () => { body.replaceChildren(); worldCard(entry, body); position(hit, anchor); }); body.append(b); } }
    } else if(hit.type==='regional') {
      body.append(make('div','eyebrow',hit.hint?.kind==='rare-word'?tr('SELTENES WORT','RARE WORD'):tr('REGIONALE VARIANTE','REGIONAL VARIANT')),make('h3','',hit.word),make('p','helper',regionalHintDescription(hit.hint,project?.language,uiLanguage())));
      if(hit.hint?.preferred){const replace=make('button','quiet-button',tr(`Durch „${hit.hint.preferred}“ ersetzen`,`Replace with “${hit.hint.preferred}”`));replace.addEventListener('click',()=>{if(current()&&mapped)replaceWord(mapped,hit.hint.preferred);hide(true);});body.append(replace);}
      const add=make('button','quiet-button',tr('Zum Projektwörterbuch hinzufügen','Add to project dictionary'));add.addEventListener('click',()=>{if(current()){onAddWord?.(hit.word);hide(true);schedule(true);}});body.append(add);
    } else if(hit.type==='name') {
      const preferred=namePreferred(hit.nameHint);
      body.append(make('div','eyebrow',tr('NAMENSKONSISTENZ','NAME CONSISTENCY')),make('h3','',hit.word),make('p','helper',hit.nameHint.message||hit.nameHint.shortMessage||tr('Dieser Name wird an anderer Stelle anders geschrieben.','This name is spelled differently elsewhere.')));
      if(preferred){const replace=make('button','quiet-button',tr(`Durch „${preferred}“ ersetzen`,`Replace with “${preferred}”`));replace.addEventListener('click',()=>{if(current()&&mapped&&currentNameHint(hit.nameHint))replaceWord(mapped,preferred);hide(true);});body.append(replace);}
      const own=make('button','quiet-button',tr('Als eigenen Namen eintragen','Add as a name of your own'));own.addEventListener('click',()=>{if(current()&&currentNameHint(hit.nameHint)){hide(true);onCreateName?.(hit.word);}});body.append(own);
      if(preferred){const approve=make('button','quiet-button',tr('Dieses Namenspaar im Projekt akzeptieren','Accept this name pair in this project'));approve.addEventListener('click',()=>{const owner=getOwner?.();if(current()&&currentNameHint(hit.nameHint)&&owner&&owner.id===project?.id&&addApprovedNamePair(owner,hit.word,preferred)){hide(true);try{onLanguageExceptionChange?.();}catch{/* Pair persisted; refresh may be retried. */}}});body.append(approve);}
    } else {
      body.append(make('div', 'eyebrow', 'LOKALES WÖRTERBUCH'), make('h3', '', hit.word));
      const suggestions = make('div', 'spelling-suggestions'); suggestions.append(make('p', 'helper', suggestionText('loading'))); body.append(suggestions);
      const add = make('button', 'quiet-button', 'Zum eigenen Wörterbuch hinzufügen'); add.addEventListener('click', () => { onAddWord(hit.word); hide(true); schedule(true); }); body.append(add);
      if(onAddPersonalWord){const personal=make('button','quiet-button',tr('Zum persönlichen Wörterbuch hinzufügen','Add to personal dictionary'));personal.addEventListener('click',async()=>{personal.disabled=true;try{await onAddPersonalWord(hit.word);hide(true);schedule(true);}catch{personal.disabled=false;}});body.append(personal);}
      try {
        const data = await rankedSpellingSuggestions(hit.word,project,mapped?.mapping,mapped?.start);
        if (!current() || !suggestions.isConnected) return;
        suggestions.replaceChildren();
        const outcome = spellingSuggestionOutcome(data); // Option A: same states as the context menu
        if (outcome.kind !== 'ready') suggestions.append(make('p', 'helper', suggestionText(outcome.kind)));
        for (const word of outcome.suggestions) { const b = make('button', 'reference-choice', word); b.addEventListener('click', () => { if(current()&&mapped)replaceWord(mapped,word); hide(true); }); suggestions.append(b); }
        if (outcome.kind === 'ready' && outcome.dictionaryUnavailable) suggestions.append(make('p', 'helper', suggestionText('dictionary-unavailable')));
        if (outcome.kind === 'ready' && outcome.budgetHit) suggestions.append(make('p', 'helper', suggestionText('budget-partial')));
        position(hit, anchor);
      } catch { if (current() && suggestions.isConnected) suggestions.replaceChildren(make('p', 'helper', suggestionText('unavailable'))); }
    }
    position(hit, anchor);
  }
  editor.addEventListener('pointermove',updateRegionalTooltip);
  editor.addEventListener('pointerleave',hideRegionalTooltip);
  editor.addEventListener('mousedown', event => { if (event.button === 2) rightMouseSnapshot = captureContextAt(event); });
  editor.addEventListener('contextmenu', async event => {
    hideRegionalTooltip();let draft = contextMenuForEvent(event); closeContextMenu();
    if (!draft || draft.projectIdentity !== ownerIdentity() || draft.annotationEpoch !== epoch) return;
    if (retainedMarkAt(draft)) {
      draft = await recheckContext(event, draft);
      if (!draft || draft.annotationEpoch !== epoch) return;
    }
    restoreContextSelection(draft);
    const hit = draft.hit, spellingHit = hit?.type === 'spelling' && isEnabled() ? hit : undefined, regionalHit=hit?.type==='regional'&&isEnabled()?hit:undefined, nameHit=currentNameHint(draft.nameHit?.nameHint)?draft.nameHit:undefined, worldHit = hit?.type === 'world' ? hit : undefined;
    renderContextMenu(draft,event,spellingHit,regionalHit,nameHit,worldHit);
  });
  editor.addEventListener('click', event => {
    hideRegionalTooltip();closeContextMenu();
    const hit = (event.ctrlKey || event.metaKey) ? locate(event.clientX,event.clientY) : undefined;
    if (hit?.type === 'world'||hit?.type==='regional'||hit?.type==='name') show(hit,true,{x:event.clientX,y:event.clientY}); else hide(true);
  });
  editor.addEventListener('keydown', e => {
    if (matchShortcut(e,'editor')?.id === 'world.card') {
      const selection = window.getSelection(); if (!selection?.rangeCount) return;
      const caret = selection.getRangeAt(0);
      const hit = [...mentions, ...errors, ...regionalHits,...nameHits].find(h => h.range.comparePoint(caret.startContainer, caret.startOffset) === 0);
      if (hit) {
        e.preventDefault();
        const point=caret.cloneRange();point.collapse(true);
        const box=point.getBoundingClientRect();
        show(hit,true,{x:box.left,y:(box.top+box.bottom)/2});
        popover.querySelector('button')?.focus();return;
      }
      // Grammar uses the same current-hit snapshot and menu as a right-click.
      // Capture from the keyboard selection, not a fabricated pointer position.
      const draft = captureContextAt(e);
      if (draft?.grammarHits?.length && draft.projectIdentity === ownerIdentity() && draft.annotationEpoch === epoch) {
        restoreContextSelection(draft);
        renderContextMenu(draft, e, undefined, undefined, undefined, undefined);
      }
    }
  });
  popover.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  popover.addEventListener('mouseleave', () => { if (!pinned) hideTimer = setTimeout(() => hide(), 300); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { hideRegionalTooltip();hide(true); const hadContext=!!(contextMenu||activeContext);closeContextMenu({restoreEditor:hadContext}); } });
  document.addEventListener('click', e => { if (!popover.contains(e.target) && !editor.contains(e.target)) hide(true); });
  document.addEventListener('pointerdown', event => { if (contextMenu && !contextMenu.contains(event.target)) closeContextMenu(); });
  let scrollFrame;document.addEventListener('scroll', e => { if (popover.contains(e.target) || contextMenu?.contains(e.target)) return;hideRegionalTooltip();rectsDirty=true;hide(true);closeContextMenu();if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;visibleMarks();}); }, true);
  window.addEventListener('draftbound-language', () => closeContextMenu());
  window.addEventListener('resize', () => { hideRegionalTooltip();rectsDirty = true; hide(true); closeContextMenu(); });
  return { refresh: schedule, refreshNameHints, contextLimited: () => spellingContextLimited, close: () => { hideRegionalTooltip();hide(true); closeContextMenu(); }, invalidateGeometry: () => { hideRegionalTooltip();rectsDirty = true; hide(true); closeContextMenu(); } };
}
