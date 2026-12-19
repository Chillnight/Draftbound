import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAnnotations} from '../public/annotations.js';

// Exercise the real annotation lifecycle, including creation of its visual
// records. Testing only the range helpers cannot catch a missing owner field.
function setup(){
 const saved=new Map(['document','window','Node','NodeFilter','CSS','Highlight','setTimeout','clearTimeout','requestAnimationFrame'].map(k=>[k,globalThis[k]]));
 const highlights=new Map(),timers=new Map();let serial=0;
 class Range{setStart(n,o){this.startContainer=n;this.startOffset=o;}setEnd(n,o){this.endContainer=n;this.endOffset=o;}get collapsed(){return this.startContainer===this.endContainer&&this.startOffset===this.endOffset;}}
 const doc={querySelector(selector){return selector==='#spell-status'?{}:null;},addEventListener(){},createRange(){return new Range();},createTreeWalker(root){const nodes=[];function walk(n){if(n.nodeType===3)nodes.push(n);else n.childNodes.forEach(walk);}walk(root);let i=0;return{nextNode:()=>nodes[i++]};}};
 function element(tag,children=[]){const n={nodeType:1,tagName:tag,nodeName:tag,childNodes:children,style:{},dataset:{},ownerDocument:doc,isConnected:true,classList:{contains(){return false;}},getAttribute(){return null;},addEventListener(){},contains(target){for(let c=target;c;c=c.parentNode)if(c===this)return true;return false;},closest(selector){if(selector==='p,div,h1,h2,h3,h4,h5,h6,blockquote')return this;return null;},getBoundingClientRect(){return{top:100,bottom:130,height:30};}};Object.defineProperties(n,{children:{get(){return n.childNodes.filter(c=>c.nodeType===1);}},firstChild:{get(){return n.childNodes[0];}}});for(const c of children){c.parentNode=n;c.parentElement=n;}return n;}
 const text={nodeType:3,data:'schnel',get length(){return this.data.length;},get textContent(){return this.data;}};
 const p=element('P',[text]),editor=element('DIV',[p]),popover=element('DIV');
 const scene={id:'scene',blocks:[{runs:[{text:'schnel'}]}]},owner={id:'project',writingMode:'scenes',language:'de-DE',world:[],chapters:[{scenes:[scene]}]};
 globalThis.document=doc;globalThis.window={innerHeight:1000,addEventListener(){}};globalThis.Node={TEXT_NODE:3,ELEMENT_NODE:1};globalThis.NodeFilter={SHOW_TEXT:4};
 globalThis.CSS={highlights};globalThis.Highlight=class extends Array{constructor(...ranges){super(...ranges);}};
 globalThis.setTimeout=(fn)=>{timers.set(++serial,fn);return serial;};globalThis.clearTimeout=id=>timers.delete(id);
 const listeners = new Map(), menus = [];
 editor.addEventListener = (name, listener) => listeners.set(name, listener);
 const rect = { left: 10, top: 100, bottom: 130, right: 80 };
 Range.prototype.getClientRects = () => [rect];
 Range.prototype.cloneRange = function () { return Object.assign(new Range(), this); };
 Range.prototype.comparePoint = function (node, offset) {
   return this.startContainer === node && this.startOffset <= offset && offset <= this.endOffset ? 0 : 1;
 };
 doc.caretRangeFromPoint = () => {
   const caret = new Range();
   caret.setStart(text, 3);
   caret.setEnd(text, 3);
   return caret;
 };
 window.getSelection = () => null;
 globalThis.requestAnimationFrame = () => {};
 doc.createElement = tag => Object.assign(element(tag), {
   setAttribute() {},
   append(child) { this.childNodes.push(child); },
   remove() { this.isConnected = false; },
   querySelector() { return null; },
 });
 doc.body = { append(menu) { menus.push(menu); } };
 const checks = { count: 0, matched: true, pause: undefined };
 const api = createAnnotations({
   editor, popover, getOwner: () => owner, getProject: () => owner, getChapter: () => scene,
   isEnabled: () => true, onComment() {},
   languageClient: { available: true, spellBatch: async () => ({misspelled: checks.matched ? ['schnel'] : []}) },
   background: { async run(op) {
     if (op === 'annotations') {
       checks.count++;
       await checks.pause;
       return {unique:['schnel'], mentionOffsets:{starts:[],ends:[],groups:[],entryGroups:[]}, spellCandidateOffsets:[]};
     }
     return checks.matched ? { starts:[0], ends:[6], count:1 } : { starts:[], ends:[], count:0 };
   } },
 });
 return {api,scene,owner,editor,text,p,highlights,checks,timers,
   rightClick() {
     const event = {button:2,clientX:25,clientY:115,preventDefault() { this.defaultPrevented = true; }};
     const done = listeners.get('contextmenu')(event);
     assert.equal(event.defaultPrevented, true);
     return done;
   },
   groups() {
     return menus.filter(menu => menu.isConnected).flatMap(menu => menu.childNodes.map(group => group.dataset.contextGroup).filter(Boolean));
   },
   async initial(){api.refresh(true);const [id,fn]=[...timers][0];timers.delete(id);await fn();assert.equal(highlights.get('writing-spelling').length,1);},edit(value='schnel\n\n'){const beforeBlocks=scene.blocks;scene.blocks=[...beforeBlocks,{runs:[{text:''}]}];api.refresh(false,{sceneId:scene.id,scene,beforeBlocks,afterBlocks:scene.blocks,beforeText:'schnel',afterText:value,inputType:'insertParagraph'});},restore(){for(const[k,v]of saved)globalThis[k]=v;}};
}
test('spelling underline survives Enter before the debounce, with the same scene and unchanged token',async()=>{const h=setup();try{await h.initial();h.edit();assert.equal(h.highlights.get('writing-spelling').length,1);assert.equal(h.highlights.get('writing-spelling')[0].startContainer,h.text);}finally{h.restore();}});
test('corrected token loses its retained underline immediately',async()=>{const h=setup();try{await h.initial();h.text.data='schnell';h.edit('schnell\n\n');assert.equal(h.highlights.get('writing-spelling').length,0);}finally{h.restore();}});
test('a replaced scene object cannot inherit old visual marks',async()=>{const h=setup();try{await h.initial();h.owner.chapters[0].scenes=[{...h.scene}];h.edit();assert.equal(h.highlights.get('writing-spelling').length,0);}finally{h.restore();}});

test('right-click starts the deferred check once and uses its confirmed spelling hit', async t => {
  const h = setup();
  t.after(h.restore);
  await h.initial();
  h.edit();
  await h.rightClick();
  assert.equal(h.checks.count, 2);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.groups(), ['spelling-suggestions', 'spelling-actions', 'comment']);
});

test('an underline no longer confirmed in its new context cannot offer a correction', async t => {
  const h = setup();
  t.after(h.restore);
  await h.initial();
  h.edit();
  h.checks.matched = false;
  await h.rightClick();
  assert.deepEqual(h.groups(), ['comment']);
  assert.equal(h.highlights.get('writing-spelling').length, 0);
});

for (const action of ['close', 'edit', 'repeat']) {
  test(`right-click during an active check respects a subsequent ${action}`, async t => {
    const h = setup();
    t.after(h.restore);
    await h.initial();
    h.edit();
    const gate = Promise.withResolvers();
    h.checks.pause = gate.promise;
    const running = [...h.timers.values()][0]();
    const first = h.rightClick();
    assert.deepEqual(h.groups(), []);
    if (action === 'close') h.api.close();
    if (action === 'edit') h.edit();
    const second = action === 'repeat' ? h.rightClick() : undefined;
    gate.resolve();
    await Promise.all([running, first, second]);
    assert.equal(h.checks.count, 2);
    assert.deepEqual(h.groups(), action === 'repeat' ? ['spelling-suggestions', 'spelling-actions', 'comment'] : []);
  });
}
