// The observed profile (package M2-S, definition `compass-profile-1`, EX-ST02, EX-ST07). It is derived from the replies of the
// analysis for the whole project and is never stored. For every figure and register it holds the project value, the value of every
// scene and the usual range: the scenes between the lowest tenth and the highest tenth (by rank) of the scenes with enough text of that register. A scene with little
// text is not weighed like a long one (EX-ST07): it takes no part in the range and is compared with nothing. Pure functions.

export const PROFILE_DEFINITION_VERSION = 'compass-profile-1';
/** Scenes with fewer words of the register than this are left out of the range and of every comparison. */
export const MIN_SCENE_WORDS = 300;
/** A range needs at least this many scenes; fewer scenes say "too few scenes", not a range of two points. */
export const MIN_RANGE_SCENES = 5;
/** The usual range leaves out this share of the scenes at each end (by rank). */
export const RANGE_TAIL = 0.1;

/**
 * The figures of the compass. Only figures whose reply carries a value per scene can build a range: the style indicators (per
 * 1,000 words, per register) and the share of dialogue (one value per scene, no register).
 */
export const COMPASS_FIGURES = Object.freeze([
  Object.freeze({ metricId: 'style.passive', registers: Object.freeze(['narration', 'speech']) }),
  Object.freeze({ metricId: 'style.functionVerb', registers: Object.freeze(['narration', 'speech']) }),
  Object.freeze({ metricId: 'style.nominal', registers: Object.freeze(['narration', 'speech']) }),
  Object.freeze({ metricId: 'style.filler', registers: Object.freeze(['narration', 'speech']) }),
  Object.freeze({ metricId: 'speech.share', registers: Object.freeze(['all']) }),
]);

/**
 * The usual range of an ascending list: the value at rank `floor(tail * n)` from below and from above. The same cut on both ends, so
 * the lowest and the highest scenes are outside only when there are at least ten scenes; deterministic, no interpolation.
 * @returns {{low:number, high:number}|null}
 */
export function usualRange(sorted, tail = RANGE_TAIL) {
  if (sorted.length === 0) return null;
  const cut = Math.floor(tail * sorted.length);
  return { low: sorted[cut], high: sorted[sorted.length - 1 - cut] };
}

const isCurrent = (reply) =>
  (reply?.status === 'current' || reply?.status === 'partial') && Array.isArray(reply.perScene);
const mapOf = (perScene) => new Map((perScene ?? []).map((entry) => [entry.sceneId, entry.value]));

/**
 * @param {{figures:Record<string, Record<string, object>>, words:Record<string, object>}} replies the answers of the analysis:
 *   `figures[metricId][register]` is the statistic reply, `words[register]` the reply of `overview.words` for that register
 *   (`all` for no filter)
 * @returns {{rows:ProfileRow[], sceneWords:Record<string, Map<string, number>>}}
 *
 * @typedef {Object} ProfileRow
 * @property {string} metricId @property {string} register
 * @property {'ok'|'few-scenes'|'unavailable'} status
 * @property {string} [reason] why the row is unavailable (the status of the reply)
 * @property {number|null} value the project value
 * @property {Map<string, number>} sceneValues
 * @property {number} eligible scenes with enough text
 * @property {{low:number, high:number}|null} range
 */
export function buildObservedProfile({ figures, words }) {
  const sceneWords = Object.fromEntries(
    Object.entries(words).map(([register, reply]) => [register, mapOf(reply?.perScene)])
  );
  const rows = [];
  for (const { metricId, registers } of COMPASS_FIGURES) {
    for (const register of registers) {
      const reply = figures[metricId]?.[register];
      if (!isCurrent(reply)) {
        rows.push({
          metricId,
          register,
          status: 'unavailable',
          reason: reply?.reason ?? reply?.status ?? 'missing',
          value: null,
          sceneValues: new Map(),
          eligible: 0,
          range: null,
        });
        continue;
      }
      const sceneValues = mapOf(reply.perScene);
      const wordsOf = sceneWords[register] ?? sceneWords.all ?? new Map();
      const eligibleValues = [...sceneValues]
        .filter(([sceneId]) => (wordsOf.get(sceneId) ?? 0) >= MIN_SCENE_WORDS)
        .map(([, value]) => value)
        .sort((a, b) => a - b);
      const enough = eligibleValues.length >= MIN_RANGE_SCENES;
      rows.push({
        metricId,
        register,
        status: enough ? 'ok' : 'few-scenes',
        value: typeof reply.value === 'number' ? reply.value : null,
        sceneValues,
        eligible: eligibleValues.length,
        range: enough ? usualRange(eligibleValues) : null,
      });
    }
  }
  return { rows, sceneWords };
}
