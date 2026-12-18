// The minimum data of a voice profile (package M3-5, guide §4.5, EX-R10) and the limits of the figures of the voices. One place for the
// numbers: the worker decides with them, the panel shows them, and a test pins them. A figure with less data gets no profile, only the
// three numbers it has and the three it would need ("zu wenig Daten"). Pure functions and constants, no state.

import { PROFILE_STAGE_NAMES } from './profile-stages.mjs';

/** The least a figure needs for a profile: sure or author-assigned words, contributions and scenes. */
export const VOICE_MINIMUM = Object.freeze({ words: 600, contributions: 15, scenes: 3 });
/** The words the rest of the speech needs, so that "more often than the other figures" says something. */
export const VOICE_REFERENCE_MINIMUM_WORDS = 600;
/**
 * The stage names of a contribution that a profile may count: the stages of `PROFILE_STAGES` (the speaker is named in the dialogue tag or
 * the sender, `sure`) and `author` (the author assigned it; its stage is `sure`, its rule `author-character`). Every other stage
 * (`heuristic`, `likely`, `unknown`) is refused at the boundary. Derived from the one list of `profile-stages.mjs`.
 */
export const VOICE_STAGES = PROFILE_STAGE_NAMES;

/** The kinds of a place that a number can lead to. */
export const VOICE_PLACE_KINDS = Object.freeze([
  'spans',
  'words',
  'phrase',
  'sentences',
  'address',
  'indicator',
  'author',
]);
/** The style figures a profile reports (metric ids of package M2-K). */
export const VOICE_INDICATORS = Object.freeze(['style.passive', 'style.functionVerb', 'style.nominal', 'style.filler']);

export const VOICE_LIMITS = Object.freeze({
  figures: 4,
  scenes: 5000,
  /** Spans of a profile request (all figures and the rest of the speech together). */
  profileSpans: 40_000,
  /** Spans of a request for places: the spans of one figure. */
  placeSpans: 20_000,
  /** Words of a figure's lists (typical words) and of the lists of phrases, per length. */
  typicalRows: 15,
  phraseRows: 20,
  /** Places of one answer. */
  pageSize: 50,
  /** Places one list reaches. */
  reachable: 5000,
});

/**
 * Does a figure have enough data for a profile?
 * @param {{words:number, contributions:number, scenes:number}} sample
 * @returns {{enough:boolean, minimum:typeof VOICE_MINIMUM, short:{words:boolean, contributions:boolean, scenes:boolean}}}
 */
export function voiceMinimumOf(sample) {
  const short = {
    words: sample.words < VOICE_MINIMUM.words,
    contributions: sample.contributions < VOICE_MINIMUM.contributions,
    scenes: sample.scenes < VOICE_MINIMUM.scenes,
  };
  return { enough: !short.words && !short.contributions && !short.scenes, minimum: VOICE_MINIMUM, short };
}
