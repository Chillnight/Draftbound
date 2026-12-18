// Segmentation port (E1): paragraphs, sentence starts and speech regions of a scene. Stage 1 uses the pure
// JavaScript rules; a kernel-backed provider (package M1-K) returns the same shape without a contract change.

import { findSentenceBreaks, SENTENCE_RULE_VERSION } from './sentence-rule.mjs';
import { classifySpeechRegions, SPEECH_RULE_VERSION } from './speech-spans.mjs';

/**
 * @typedef {Object} SceneSegmentation
 * @property {number[]} paragraphStarts  char offsets where a paragraph begins (always includes 0)
 * @property {number[]} sentenceBreaks   char offsets where a sentence begins after the first one
 * @property {{start:number,end:number,state:'speech'|'unknown'}[]} speech  ascending, disjoint, end exclusive
 */
/**
 * @typedef {Object} SegmentationProvider
 * @property {string} id
 * @property {string} sentenceRule  e.g. 'analysis-sentence-1'
 * @property {string} speechRule    e.g. 'speech-spans-2'
 * @property {(text:string)=>SceneSegmentation|Promise<SceneSegmentation>} segmentScene
 */

/** @param {string} text */
export function findParagraphStarts(text) {
  const starts = [0];
  let from = 0;
  for (;;) {
    const at = text.indexOf('\n\n', from);
    if (at < 0) return starts;
    starts.push(at + 2);
    from = at + 2;
  }
}

/** @implements {SegmentationProvider} */
export class JsSegmentationProvider {
  id = 'js';
  sentenceRule = SENTENCE_RULE_VERSION;
  speechRule = SPEECH_RULE_VERSION;

  /** @param {string} text @returns {SceneSegmentation} */
  segmentScene(text) {
    return {
      paragraphStarts: findParagraphStarts(text),
      sentenceBreaks: findSentenceBreaks(text),
      speech: classifySpeechRegions(text),
    };
  }
}
