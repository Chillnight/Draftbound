// What the host sends to `analysis:voices` (package M3-5): the spans of the held distribution (answers of `analysis:speakers`), cut to the
// request of `voice-message.mjs`. Only the stages "sure" and "author" go in (the same rule as the distribution: a span with a speaker id
// and the stage `sure`; the rule `author-character` is an assignment of the author), never a guess. A profile request carries the spans of
// the chosen figures (slot 0 to 3) and the spans of every other figure (slot -1, the reference group); a request for places carries the
// spans of one figure. Pure function, no state.

import { PROFILE_STAGES } from './profile-stages.mjs';
import { VOICE_LIMITS } from './voice-minimum.mjs';

const AUTHOR_RULE = 'author-character';

/**
 * @param {{sceneId:string, contentHash:string, spans:{start:number, end:number, speakerId?:string, stage:string, rule?:string}[]}[]} scenes
 *   the held answers of the scenes, in manuscript order
 * @param {string[]} worldIds the chosen figures (one to four, no repeats)
 * @param {'profile'|'places'} part
 * @returns {{figures:{worldId:string}[], scenes:{sceneId:string, contentHash:string, spans:[number, number, number, string][]}[],
 *   spans:number, tooMany:boolean}}
 */
export function voiceInputOf(scenes, worldIds, part) {
  const limit = part === 'places' ? VOICE_LIMITS.placeSpans : VOICE_LIMITS.profileSpans;
  const slotOf = new Map(worldIds.map((worldId, slot) => [worldId, slot]));
  const out = [];
  let spans = 0;
  for (const scene of scenes) {
    const list = [];
    for (const span of scene.spans) {
      if (!PROFILE_STAGES.includes(span.stage) || typeof span.speakerId !== 'string') continue;
      const slot = slotOf.get(span.speakerId) ?? (part === 'profile' ? -1 : null);
      if (slot === null) continue;
      list.push([span.start, span.end, slot, span.rule === AUTHOR_RULE ? 'author' : 'sure']);
    }
    if (list.length === 0) continue;
    spans += list.length;
    out.push({ sceneId: scene.sceneId, contentHash: scene.contentHash, spans: list });
  }
  return {
    figures: worldIds.map((worldId) => ({ worldId })),
    scenes: out,
    spans,
    tooMany: spans > limit || out.length > VOICE_LIMITS.scenes,
  };
}
