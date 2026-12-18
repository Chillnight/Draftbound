import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankTypoSuggestions,runHunspellProvider} from '../language-engine/providers.mjs';
import {rankSpellingSuggestions} from '../language-engine/spelling-policy.mjs';
import {buildLexicon} from '../language-engine/lexicons.mjs';
test('Orthos ranked sharp-s replacement survives generic edit-distance sorting',()=>{
 const input=['nass','maß','nah','saß'];
 assert.notEqual(rankTypoSuggestions('naß',input,null,'de-DE')[0],'nass');
 assert.deepEqual(rankTypoSuggestions('naß',input,null,'de-DE',{preserveProviderOrder:true}),input);
 assert.deepEqual(rankSpellingSuggestions('naß',[],input,null,'de-DE',{preserveProviderOrder:true}),input);
});
test('exact reviewed targets remain first and spelling suggestions remain bounded',()=>{
 assert.deepEqual(rankSpellingSuggestions('naß',['nass'],['maß','nass','nah'],null,'de-DE',{preserveProviderOrder:true,limit:2}),['nass','maß']);
});
test('author names remain available with Orthos order preservation',()=>{
 const lexicon=buildLexicon({world:[{title:'Zyrkonia'}]},{language:'de-DE'});
 const ranked=rankTypoSuggestions('Zyrkonai',['Zyklon','Zyklen'],lexicon,'de-DE',{preserveProviderOrder:true});
 assert.ok(ranked.includes('Zyrkonia'));
 assert.ok(ranked.indexOf('Zyklon')<ranked.indexOf('Zyklen'));
});
test('F7 provider retains Orthos order, while the legacy English path keeps its ranking',async()=>{
 const result=await runHunspellProvider('naß',{language:'de-DE',hunspell:async()=>({engine:'Draftbound Orthos',misspelled:['naß']}),suggest:async()=>({suggestions:['nass','maß','nah']})});
 assert.equal(result.issues[0].replacements[0].value,'nass');
 assert.equal(result.issues[0].source,'Draftbound Orthos');
 assert.equal(rankTypoSuggestions('recieve',['received','receive'],null,'en')[0],'receive');
});
