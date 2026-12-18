// Lemma port (E1): base forms and parts of speech. Stage 1 has no provider; readings come with package M1-K
// through the language utility. Without a provider the analysis abstains: no `lemmaId`, certainty stays unknown.

/**
 * @typedef {Object} LemmaReading
 * @property {number} lemmaId        > 0
 * @property {'sure'|'ambiguous'|'unknown'} certainty
 * @property {number} [pos]          part of speech code 0..31
 */
/**
 * @typedef {Object} LemmaProvider
 * @property {string} id
 * @property {boolean} available     false: the indexer never calls `resolve`
 * @property {(foldedForm:string)=>LemmaReading|null} resolve
 * @property {()=>({done:number,total:number}|null)} [loading]  optional: how far the readings of all forms are
 * @property {(surface:string, sentenceInitial?:boolean)=>(number|undefined)} [wordClassBit]  optional: the word class bit all readings of a form share (word class filter)
 * @property {(surface:string, sentenceInitial?:boolean)=>(number|undefined)} [wordClassCandidateMask] classes in observed candidates, even for an incomplete list
 * @property {boolean} [overflowed]                              optional: readings were dropped or could not be queued
 */

/** @implements {LemmaProvider} */
export class NullLemmaProvider {
  id = 'none';
  available = false;

  resolve() {
    return null;
  }
}
