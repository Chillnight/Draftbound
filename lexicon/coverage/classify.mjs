// Development coverage classification. It never promotes candidate correctness.
export const COVERAGE_STATUSES=Object.freeze(['EXACT_SOURCE_ENTRY','AFFIX_DERIVED','COMPOUND_ACCEPTED','OTHER_HUNSPELL_ACCEPTED','DRAFTBOUND_EXISTING','HUNSPELL_ACCEPTED_UNKNOWN_DERIVATION','NOT_COVERED','ERROR','AMBIGUOUS']);
export function normalizeCandidate(original){
 if(typeof original!=='string'||original.length>2000)throw new TypeError('Candidate must be a bounded string');
 return original.normalize('NFC').trim().replace(/\s+/gu,' ');
}
export function classifyCoverage({original,language,entries=[],hunspellAccepted,draftboundMatch,oracleError}){
 const normalized=normalizeCandidate(original);
 const base={original,normalized,language,sourceEntries:entries.map(entry=>({sourceId:entry.sourceId??entry.source_id,lineNumber:entry.lineNumber??entry.line_number,flags:entry.flags??entry.rawFlagSignature??entry.raw_flags,forbidden:Boolean(entry.forbidden??entry.forbiddenWord??entry.forbidden_word),needsAffix:Boolean(entry.needsAffix??entry.needs_affix),onlyInCompound:Boolean(entry.onlyInCompound??entry.only_in_compound)})),correctnessVerified:false};
 if(!['de-AT','de-DE','de-CH'].includes(language))return {...base,status:'ERROR',reason:'Unsupported locale'};
 if(!normalized||normalized.length>100||!/^[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*$/u.test(normalized))return {...base,status:'AMBIGUOUS',reason:'Production single-word oracle does not support this phrase/token; no acceptance inferred'};
 if(oracleError)return {...base,status:'ERROR',reason:String(oracleError.code??oracleError.message??oracleError).slice(0,160)};
 if(hunspellAccepted===true){
  const direct=base.sourceEntries.some(entry=>!entry.forbidden&&!entry.needsAffix&&!entry.onlyInCompound);
  return {...base,status:direct?'EXACT_SOURCE_ENTRY':'HUNSPELL_ACCEPTED_UNKNOWN_DERIVATION',reason:direct?'Exact eligible stored source observation and production Hunspell acceptance':'Production Hunspell accepts; current WASM API does not identify affix/compound derivation'};
 }
 if(hunspellAccepted!==false)return {...base,status:'ERROR',reason:'No reliable production oracle result'};
 if(draftboundMatch)return {...base,status:'DRAFTBOUND_EXISTING',reason:'Current production overlay resolves this exact candidate',overlaySource:draftboundMatch.source,overlaySurface:draftboundMatch.word??draftboundMatch.surface};
 return {...base,status:'NOT_COVERED',reason:'Production Hunspell and existing overlay reject; lexical validity remains unverified'};
}
