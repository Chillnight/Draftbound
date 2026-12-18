// The one list of the stages that count in the profiles of the characters (guide §4.4; packages M3-2, M3-4 and M3-5, put together by M3-G): the
// heuristic stage (`heuristic.mjs`), the speaker filter (`speaker-filter.mjs`) and the voices (`voice-minimum.mjs`, `voice-input.mjs`) hold to it, so
// that a guess never enters a profile or a filter.
// Pure constant, no state.

/** The stages of an attribution whose speaker counts in a profile: the sure ones, including those the author assigned (`author-character`). */
export const PROFILE_STAGES = Object.freeze(['sure']);

/**
 * The stage names that cross the boundary of a request for a counted contribution or range: the stages of `PROFILE_STAGES` and `author` (the
 * author assigned the speaker: its stage is `sure`, its rule `author-character`). `VOICE_STAGES` and `SPEAKER_STAGES` are this list.
 */
export const PROFILE_STAGE_NAMES = Object.freeze([...PROFILE_STAGES, 'author']);
