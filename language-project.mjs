import { migriereRegelEinstellungen } from './language-engine/orthos-grammar/migration/lt-rule-migration.mjs';
// W7 Paket 6a (G38): Stilhinweise sind standardmäßig aus (alle Profile); Code bleibt, im Profil wählbar.
export const DEFAULT_LANGUAGE_SETTINGS = Object.freeze({profile:'FICTION',spelling:true,advancedGrammar:true,orthosGrammar:true,fantasyLexicon:true,styleChecks:false,fictionChecks:false,inlineChecks:true,authorStyle:false,historicalSpelling:'off',dialectInDialogue:false,smartQuotes:true,smartTypography:true,quoteStyle:'regional',ignoredSpellingWords:[],ignoredRegionalWords:[],disabledCategories:[],disabledRules:[],ignoredIssues:[]});
// M5 (LanguageTool removal): grammar comes from Orthos only. Both fields stay in the stored format and are set to constants on
// read: orthosGrammar is always true (a stored false was the default of the LanguageTool era, not a user choice); advancedGrammar
// is deprecated (it only steered LanguageTool) and stays constant true. The engine layer still evaluates both fields as before.
export const DEPRECATED_LANGUAGE_SETTING_KEYS = Object.freeze(['advancedGrammar']);
const READ_BOUNDARY_CONSTANTS = Object.freeze({ advancedGrammar: true, orthosGrammar: true });
export const MAX_LANGUAGE_CONFIGURATION_UNITS=24*1024*1024;
export const LANGUAGE_CONFIGURATION_CHUNK_UNITS=128000;
export function validateLanguageLexicons(value){
 if(!value||typeof value!=='object'||!Array.isArray(value.world)||value.world.length>20000)throw Error('Invalid lexicons');
 for(const [key,max]of [['projectWords',70000],['personalWords',20000]])if(!Array.isArray(value[key])||value[key].length>max||value[key].some(word=>typeof word!=='string'||word.length>100))throw Error('Invalid words');
 if(value.world.some(entry=>!entry||typeof entry.title!=='string'||entry.title.length>500||typeof entry.aliases!=='string'||entry.aliases.length>5000))throw Error('Invalid aliases');
 return value;
}
const boundedString=(value,max)=>typeof value==='string'&&value.length<=max;
const exactNfcWords=(value,label)=>{
  if(!Array.isArray(value)||value.length>10000)throw Error(`Invalid ${label}`);
  return value.map(word=>{
    if(typeof word!=='string'||word.length>100)throw Error(`Invalid ${label}`);
    const normalized=word.normalize('NFC');
    if(normalized.length>100)throw Error(`Invalid ${label}`);
    return normalized;
  });
};
export const STYLE_DEFAULTS_VERSION = 1;
export function normalizeLanguageSettings(input={}, { migrateStyleDefaults = false } = {}) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid language settings');
  const profile=input.profile??'FICTION';
  if(!['FICTION','STANDARD','STRICT','CUSTOM'].includes(profile))throw Error('Invalid language profile');
  const styleDefaultsVersion=input.styleDefaultsVersion??0;
  if(!Number.isSafeInteger(styleDefaultsVersion)||styleDefaultsVersion<0||styleDefaultsVersion>STYLE_DEFAULTS_VERSION)throw Error('Invalid style defaults version');
  const result={profile,styleDefaultsVersion:STYLE_DEFAULTS_VERSION};
  for(const key of ['spelling','advancedGrammar','orthosGrammar','fantasyLexicon','styleChecks','fictionChecks','inlineChecks','authorStyle']){
    const value=input[key]??DEFAULT_LANGUAGE_SETTINGS[key];if(typeof value!=='boolean')throw Error('Invalid language preference');
    // G38: only the project read boundary migrates old defaults. Explicit later opt-ins survive all normalizations.
    result[key]=key in READ_BOUNDARY_CONSTANTS?READ_BOUNDARY_CONSTANTS[key]:migrateStyleDefaults&&styleDefaultsVersion<STYLE_DEFAULTS_VERSION&&['styleChecks','fictionChecks'].includes(key)?false:value;
  }
  // W6.3: project settings for historical spelling ('off' | '1996' | '1901') and dialect in direct speech (boolean).
  const historicalSpelling=input.historicalSpelling??'off';
  if(!['off','1996','1901'].includes(historicalSpelling))throw Error('Invalid historical spelling setting');
  result.historicalSpelling=historicalSpelling;
  // W7 Paket 6b (G35): standardmäßig an im Profil Belletristik (FICTION), sonst aus; eine gesetzte Einstellung gilt.
  const dialectInDialogue=input.dialectInDialogue??(profile==='FICTION');
  if(typeof dialectInDialogue!=='boolean')throw Error('Invalid dialect setting');
  result.dialectInDialogue=dialectInDialogue;
  const smartQuotes=input.smartQuotes??true;
  if(typeof smartQuotes!=='boolean')throw Error('Invalid smart quote setting');
  result.smartQuotes=smartQuotes;
  const smartTypography=input.smartTypography??true;
  if(typeof smartTypography!=='boolean')throw Error('Invalid smart typography setting');
  result.smartTypography=smartTypography;
  const quoteStyle=input.quoteStyle??'regional';
  if(!['regional','guillemets'].includes(quoteStyle))throw Error('Invalid quote style setting');
  result.quoteStyle=quoteStyle;
  result.ignoredSpellingWords=exactNfcWords(input.ignoredSpellingWords??[],'ignored spelling words');
  result.ignoredRegionalWords=exactNfcWords(input.ignoredRegionalWords??[],'ignored regional words');
  const disabled=input.disabledRules??[];
  if(!Array.isArray(disabled)||disabled.length>2000||disabled.some(v=>!boundedString(v,150)||!v))throw Error('Invalid disabled language rules');
  result.disabledRules=[...new Set(disabled)];
  const categories=input.disabledCategories??[];
  if(!Array.isArray(categories)||categories.length>8||categories.some(value=>!['SPELLING','GRAMMAR','ORTHOGRAPHY','PUNCTUATION','TYPOGRAPHY','STYLE','FICTION_STYLE','CONSISTENCY'].includes(value)))throw Error('Invalid language categories');
  result.disabledCategories=[...new Set(categories)];
  const ignored=input.ignoredIssues??[];
  if(!Array.isArray(ignored)||ignored.length>10000)throw Error('Invalid ignored language issues');
  result.ignoredIssues=ignored.map(value=>{
    if(!value||typeof value!=='object'||!boundedString(value.ruleId,150)||!value.ruleId||!['scene','project'].includes(value.scope)||!boundedString(value.expected,500))throw Error('Invalid language exception');
    if(value.scope==='scene'&&(!boundedString(value.sceneId,200)||!value.sceneId))throw Error('Invalid language exception scene');
    return {ruleId:value.ruleId,scope:value.scope,expected:value.expected,...(value.scope==='scene'?{sceneId:value.sceneId}:{})};
  });
  // PG-6 (DATENVERTRAG §8, GLE-11): Regel-ID-Migration beim Lesen; idempotent, nur equivalent wird ersetzt.
  const migriert=migriereRegelEinstellungen({disabledRules:result.disabledRules,ignoredIssues:result.ignoredIssues});
  result.disabledRules=migriert.disabledRules;
  result.ignoredIssues=migriert.ignoredIssues;
  return result;
}
export function projectLanguageLexicons(project, personalWords=[]) {
  return {world:project.world??[],projectWords:[...(project.personalWords??[]),...(project.dictionaries??[]).flatMap(d=>d.words??[])],personalWords};
}
