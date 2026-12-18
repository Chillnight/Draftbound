import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLanguageClient} from '../public/language-client.mjs';
import { uniqueReviewSpacingEdits } from '../public/language-chunks.mjs';

test('F7 keeps the guarded option for an identical manual spacing edit and preserves independent choices', () => {
  const format = { ruleId: 'DB-TYPO-0001', kind: 'formatting', sceneId: 'scene', sceneStartOffset: 5,
    sceneEndOffset: 7, sourceExpected: '  ', suggestions: [' '], replacement: ' ', safeAutoApply: false, canApply: true };
  const option = { ...format, ruleId: 'OG-DE-ZEICHEN-0013', kind: 'option', provider: 'orthos-grammar', contract: 2 };
  assert.deepEqual(uniqueReviewSpacingEdits([format, option]), [option]);
  assert.deepEqual(uniqueReviewSpacingEdits([option, format]), [option]);
  assert.deepEqual(uniqueReviewSpacingEdits([format]), [format]);
  assert.deepEqual(uniqueReviewSpacingEdits([option]), [option]);
  for (const difference of [{ sceneId: 'other' }, { sceneStartOffset: 4 }, { sceneEndOffset: 8 },
    { sourceExpected: '\u00a0 ' }, { replacement: '' }, { suggestions: [' ', ''] },
    { ruleId: 'independent' }, { safeAutoApply: true }]) {
    const distinct = { ...format, ...difference };
    assert.deepEqual(uniqueReviewSpacingEdits([distinct, option]), [distinct, option]);
  }
  for (const difference of [{ canApply: false }, { kind: 'hint' }, { suggestions: [' ', ''] }]) {
    const distinct = { ...option, ...difference };
    assert.deepEqual(uniqueReviewSpacingEdits([format, distinct]), [format, distinct]);
  }
});


test('F7 rejects language and checking-setting changes while retaining normal editing support',async()=>{
  const previous=globalThis.window;
  try{
    for(const change of ['language','settings','typing']){
      let resolveCheck,checkStarted;
      const started=new Promise(resolve=>{checkStarted=resolve;});
      globalThis.window={writingDesktop:{language:{status:async()=>({preferences:{personalDictionary:[]}}),configure:async()=>{},check:()=>{checkStarted();return new Promise(resolve=>{resolveCheck=resolve;});},cancel:async()=>{}}}};
      const scene={id:'scene',title:'Scene',blocks:[{runs:[{text:'Ich gehen heim.'}]}]},project={language:'de-AT',chapters:[{id:'chapter',title:'Chapter',scenes:[scene]}]};
      const client=createLanguageClient({background:{run:async(_operation,value)=>JSON.stringify(value)},getProject:()=>project,getGeneration:()=>1,getScene:()=>scene,getWorld:()=>[],editor:null});
      const result=client.review();
      await started;
      if(change==='language')project.language='en-US';
      else if(change==='settings')client.invalidate();
      else scene.blocks=[{runs:[{text:'Ich gehe jetzt heim.'}]}];
      resolveCheck({issues:[],providerStatus:{languagetool:'ok'}});
      if(change==='typing')assert.equal((await result).summary.skippedScenes,1);
      else await assert.rejects(result,/Prüfeinstellungen|Checking settings/);
      client.cancelAll();
    }
  }finally{globalThis.window=previous;}
});

test('F7 aggregates reviewed-component health once and keeps a degraded status across healthy chunks',async()=>{
  const previous=globalThis.window;
  try{
    let statusCalls=0,checks=0;
    const scenes=[{id:'one',title:'One',blocks:[{runs:[{text:'Ein erster Satz.'}]}]},{id:'two',title:'Two',blocks:[{runs:[{text:'Ein zweiter Satz.'}]}]}];
    const project={language:'de-DE',chapters:[{id:'chapter',title:'Chapter',scenes}]};
    globalThis.window={writingDesktop:{language:{
      status:async()=>{statusCalls++;return{preferences:{personalDictionary:[]}};},
      configure:async()=>{},
      check:async()=>{checks++;return{issues:[],providerStatus:checks===1?{reviewedLexicon:'missing',spellingPolicy:'corrupt',orthosGrammar:'ok'}:{reviewedLexicon:'ok',spellingPolicy:'ok',orthosGrammar:'ok'}};},
      cancel:async()=>{}
    }}};
    const client=createLanguageClient({background:{run:async(_operation,value)=>JSON.stringify(value)},getProject:()=>project,getGeneration:()=>1,getScene:()=>scenes[0],getWorld:()=>[],editor:null});
    const result=await client.review();
    // Two chunks plus one whole-scene style pass per scene (W6-Nacharbeit-2, Teil 3).
    assert.equal(checks,4);
    assert.equal(statusCalls,1,'F7 reuses the existing startup status read instead of polling status for each chunk');
    assert.equal(result.providerStatus.reviewedLexicon,'missing');
    assert.equal(result.providerStatus.spellingPolicy,'corrupt');
    assert.match(result.diagnostics.warning,/Grundwortschatz bleibt aktiv/u);
    assert.match(result.diagnostics.warning,/geprüfte Rechtschreibbasis ist beschädigt/u);
  }finally{globalThis.window=previous;}
});

test('empty F7 reviews and legacy partial provider statuses do not claim artifact degradation',async()=>{
  const previous=globalThis.window;
  try{
    const project={language:'de-DE',chapters:[]};
    globalThis.window={writingDesktop:{language:{status:async()=>({preferences:{personalDictionary:[]}}),configure:async()=>{}}}};
    const client=createLanguageClient({background:{run:async(_operation,value)=>JSON.stringify(value)},getProject:()=>project,getGeneration:()=>1,getScene:()=>undefined,getWorld:()=>[],editor:null});
    const result=await client.review();
    assert.deepEqual(result.providerStatus,{});
    assert.deepEqual(result.diagnostics.providerStatus,{reviewedLexicon:'unknown',spellingPolicy:'unknown',seedFallback:false});
    assert.equal(result.diagnostics.warning,'');
  }finally{globalThis.window=previous;}
});

test('browser F7 checks bounded route windows and presents thesaurus alternatives as advisory only',async()=>{
  const previous=globalThis.window;
  try{
    const text='Das leuchtende Licht fiel auf die dunkle Mauer.',start=text.indexOf('dunkle'),scene={id:'scene-browser',title:'Browser scene',blocks:[{runs:[{text}]}]};
    const project={id:'book-browser-review',language:'de-DE',languageSettings:{profile:'FICTION',advancedGrammar:false,spelling:false,authorStyle:true},chapters:[{id:'chapter-browser',title:'Chapter',scenes:[scene]}]};
    const requests=[];
    globalThis.window={};
    const client=createLanguageClient({browserLanguage:true,background:{run:async(_operation,value)=>JSON.stringify(value)},getProject:()=>project,getGeneration:()=>3,getScene:()=>scene,getWorld:()=>[],getSession:()=> 'session-browser',getVersion:()=>8,editor:null,
      fetcher:async(url,options)=>{
        assert.equal(url,'/api/language/paragraph-check');
        const body=JSON.parse(options.body);requests.push(body);
        return {ok:true,json:async()=>({sessionId:body.sessionId,projectId:body.projectId,version:body.version,configurationId:body.configurationId,projectRevision:body.projectRevision,
          jobs:body.jobs.map(job=>({jobId:job.id,status:'ok',providerStatus:{orthosGrammar:'disabled',thesaurus:'ok'},issues:[{ruleId:'DB-AUTHOR-STYLE-X',category:'STYLE',severity:'suggestion',provider:'draftbound',message:'Consider another word',startOffset:start-job.offset,endOffset:start-job.offset+6,expected:'dunkle',alternatives:['finstere','schattige','nächtliche','tiefe','finstere','abendliche'],replacements:[]}]}))})};
      }});
    const result=await client.review();
    const issue=result.chapters[0].issues[0];
    // One review window plus one whole-scene style pass (W6-Nacharbeit-2, Teil 3).
    assert.equal(requests.length,2);
    assert.deepEqual(requests.map(body=>body.checkScope),['review','style']);
    assert.equal(requests[0].sessionId,'session-browser');
    assert.equal(requests[0].version,8);
    assert.equal(requests[0].settings.authorStyle,true);
    assert.equal(requests[0].jobs.length,1);
    assert.ok(requests.every(body=>body.jobs.length<=12&&body.jobs.every(job=>job.text.length<=11_000)));
    assert.deepEqual(issue.alternatives,['finstere','schattige','nächtliche','tiefe']);
    assert.deepEqual(issue.suggestions,[]);
    assert.equal(issue.replacement,undefined);
    assert.equal(result.providerStatus.thesaurus,'ok');
    assert.equal(result.summary.style,1);
  }finally{globalThis.window=previous;}
});
