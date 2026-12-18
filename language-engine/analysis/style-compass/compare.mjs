// The comparison of a scene with the profile (package M2-S, EX-ST03, EX-ST07, EX-ST09). The result is a relation, never a grade:
// `above`, `below` or `within` the usual range of the author's scenes, or against a range the author fixed. A scene the author
// marked as a deliberate departure, and a scene with little text, are reported as such and compared with nothing.

import { MIN_SCENE_WORDS } from './profile.mjs';

/** The exception that covers a scene for a figure and register, if any (the scene's own, then its chapter's). */
export function exceptionFor(exceptions, { sceneId, chapterId, metricId, register }) {
  return exceptions.find(
    (e) =>
      (e.metricId === '*' || e.metricId === metricId) &&
      (e.register === '*' || e.register === register) &&
      ((e.scopeKind === 'scene' && e.scopeId === sceneId) || (e.scopeKind === 'chapter' && e.scopeId === chapterId))
  );
}

/** The range the author fixed for a figure and register, if any. */
export const authorRangeFor = (preferences, metricId, register) =>
  preferences.find((p) => p.kind === 'range' && p.metricId === metricId && p.register === register);

/**
 * @param {{rows:object[], sceneWords:Record<string, Map<string, number>>}} profile
 * @param {{sceneId:string, chapterId?:string}} scene
 * @param {{preferences:object[], exceptions:object[]}} field
 * @returns {{metricId:string, register:string, relation:'above'|'below'|'within'|'exception'|'little-text'|'no-range'|'no-value',
 *   basis:'observed'|'author-range'|null, value:number|null, low:number|null, high:number|null}[]}
 */
export function compareScene(profile, scene, field) {
  return profile.rows.map((row) => {
    const { metricId, register } = row;
    const base = { metricId, register, basis: null, value: null, low: null, high: null };
    const value = row.sceneValues.get(scene.sceneId);
    if (exceptionFor(field.exceptions, { ...scene, metricId, register }))
      return { ...base, relation: 'exception', value: value ?? null };
    const words = (profile.sceneWords[register] ?? profile.sceneWords.all)?.get(scene.sceneId) ?? 0;
    if (value === undefined) return { ...base, relation: 'no-value' };
    if (words < MIN_SCENE_WORDS) return { ...base, relation: 'little-text', value };
    const fixed = authorRangeFor(field.preferences, metricId, register);
    const range = fixed ? { low: fixed.min, high: fixed.max } : row.range;
    if (!range) return { ...base, relation: 'no-range', value };
    const relation = value > range.high ? 'above' : value < range.low ? 'below' : 'within';
    return { ...base, relation, basis: fixed ? 'author-range' : 'observed', value, low: range.low, high: range.high };
  });
}

/**
 * The scenes outside the range, per figure and register: the list the panel offers ("where does this differ").
 * @returns {Map<string, {above:{sceneId:string, value:number}[], below:{sceneId:string, value:number}[]}>} key `metricId|register`
 */
export function scenesOutsideRange(profile, scenes, field) {
  const result = new Map();
  for (const row of profile.rows) result.set(`${row.metricId}|${row.register}`, { above: [], below: [] });
  for (const scene of scenes) {
    for (const entry of compareScene(profile, scene, field)) {
      if (entry.relation !== 'above' && entry.relation !== 'below') continue;
      result
        .get(`${entry.metricId}|${entry.register}`)
        [entry.relation].push({ sceneId: scene.sceneId, value: entry.value });
    }
  }
  return result;
}
