// The token index of one scene (architecture 3.4): a structure of typed columns instead of one object per word.
// 22 bytes per word: start 4, end 4, formId 4, flags 2, sentence 4, lemmaId 4.

/** @typedef {import('./contracts.mjs').RunStatus} RunStatus */

import { CAPITALIZED, SENTENCE_INITIAL, SPEECH_MASK, SPEECH_STATE } from './contracts.mjs';

// The codes live in contracts.mjs (one definition); they are re-exported here for the modules that read flags.
export { CAPITALIZED, SENTENCE_INITIAL, SPEECH_MASK, SPEECH_STATE };

/** Flags (16 bit). Bits 0-1 speech state, 2 sentence initial, 3 capitalised, 4-5 lemma certainty, 6-10 part of speech, 11 group break. */
export const FLAG = Object.freeze({
  SPEECH_MASK,
  SPEECH_UNKNOWN: SPEECH_STATE.UNKNOWN,
  SPEECH_NARRATION: SPEECH_STATE.NARRATION,
  SPEECH_SPEECH: SPEECH_STATE.SPEECH,
  SENTENCE_INITIAL,
  CAPITALIZED,
  LEMMA_SHIFT: 4,
  LEMMA_MASK: 0b11,
  LEMMA_UNKNOWN: 0,
  LEMMA_SURE: 1,
  LEMMA_AMBIGUOUS: 2,
  POS_SHIFT: 6,
  POS_MASK: 0b11111,
  /** The word does not continue a run of plain-spaced words: first word, new paragraph, or punctuation or a line break before it. */
  BREAK_BEFORE: 1 << 11,
});

export const speechStateOf = (flags) => flags & FLAG.SPEECH_MASK;
export const isSentenceInitial = (flags) => (flags & FLAG.SENTENCE_INITIAL) !== 0;
export const isCapitalized = (flags) => (flags & FLAG.CAPITALIZED) !== 0;
export const breaksBefore = (flags) => (flags & FLAG.BREAK_BEFORE) !== 0;

/**
 * @typedef {Object} TokenIndex
 * @property {string} sceneId
 * @property {string} contentHash        hash of the text the index was built from
 * @property {number} indexVersion
 * @property {number} count               words
 * @property {Int32Array} start           UTF-16 offsets in the scene text
 * @property {Int32Array} end
 * @property {Uint32Array} formId         folded form (NFC, lower case); original spelling through the span
 * @property {Uint32Array} lemmaId        0 = no sure base form
 * @property {Uint16Array} flags
 * @property {Uint32Array} sentence       sentence number within the scene
 * @property {Uint32Array} sentenceStarts index of the first word of each sentence
 * @property {Uint32Array} paragraphStarts index of the first word of each paragraph with words
 * @property {number} wordCount @property {number} characters @property {number} charactersNoSpaces
 * @property {number} unclassifiedSpeech  words with speech state 'unknown'
 * @property {{sentenceRule:string, speechRule:string, lemma:string}} providers
 * @property {RunStatus} status
 */

/** Bytes held by an index (typed columns and arrays), without the scene text. */
export function indexBytes(index) {
  return (
    index.start.byteLength +
    index.end.byteLength +
    index.formId.byteLength +
    index.lemmaId.byteLength +
    index.flags.byteLength +
    index.sentence.byteLength +
    index.sentenceStarts.byteLength +
    index.paragraphStarts.byteLength +
    256
  );
}

/**
 * Structural self check; a failing index has status 'corrupt' and is never aggregated.
 * @param {TokenIndex} index
 */
export function verifyIndexIntegrity(index) {
  const n = index.count;
  for (const column of [index.start, index.end, index.formId, index.lemmaId, index.flags, index.sentence]) {
    if (column.length !== n) return false;
  }
  let previousEnd = 0;
  let previousSentence = 0;
  for (let i = 0; i < n; i++) {
    if (index.start[i] < previousEnd || index.end[i] <= index.start[i] || index.formId[i] === 0) return false;
    if (index.sentence[i] < previousSentence) return false;
    previousEnd = index.end[i];
    previousSentence = index.sentence[i];
  }
  if (n > 0 && (index.sentenceStarts.length === 0 || index.sentenceStarts[0] !== 0 || index.paragraphStarts[0] !== 0))
    return false;
  return index.sentenceStarts.length === (n > 0 ? index.sentence[n - 1] + 1 : 0);
}

/** Number of code points and of non-white-space code points in a text, without line breaks. */
export function countCharacters(text) {
  let all = 0;
  let noSpaces = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13) continue;
    if (
      code >= 0xdc00 &&
      code <= 0xdfff &&
      i > 0 &&
      text.charCodeAt(i - 1) >= 0xd800 &&
      text.charCodeAt(i - 1) <= 0xdbff
    )
      continue;
    all++;
    const space = code === 32 || code === 9 || code === 160 || code === 0x202f || (code >= 0x2000 && code <= 0x200a);
    if (!space) noSpaces++;
  }
  return { all, noSpaces };
}
