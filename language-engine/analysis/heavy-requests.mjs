// Which requests of the analysis lane are heavy and compute in one synchronous pass (package M2-1, Nacharbeit 7). The sliced heavy
// runs (word groups, clusters, hints, gestures) already go one after the other through the queue of the session (`heavy-queue.mjs`).
// The figures with places of the rhythm and style boards, their places, and the word list by word class do not yield: they run to
// the end between two slices of a run, so their tables and their short lived garbage lay on the heap next to the tables of a
// running heavy run. They join the same queue: at most one heavy request works at a time, in the order the requests arrived, and
// the light requests (status, figures, lists without a word class, scene updates, the readings) never wait for it.
//
// Pure functions, no state.

import { isBookMetric } from './book-profile-contract.mjs';

const hasSpeaker = (payload) => payload.filters?.speaker !== undefined;

/**
 * @param {string} type the message type @param {object} payload the validated payload
 * @param {{isHeavyMetric:(metricId:string)=>boolean}} provider the rules provider of the session
 * @returns {boolean} true: the request joins the queue of the heavy requests
 */
export function isHeavyRequest(type, payload, provider) {
  if (type === 'analysis:metric') return isBookMetric(payload.metricId) || provider.isHeavyMetric(payload.metricId);
  if (type === 'analysis:occurrences') {
    const metricId = payload.source?.metricId;
    if (metricId === undefined) return false; // the places of a cluster are queued by the cluster runtime
    // The filter "Sprecher" (package M3-4) makes the word forms heavy like the word class filter does.
    const byClass = payload.filters?.pos?.length > 0;
    return provider.isHeavyMetric(metricId) || (metricId.startsWith('words.') && (byClass || hasSpeaker(payload)));
  }
  if (type === 'analysis:list')
    return payload.kind === 'words' && (payload.filters?.pos?.length > 0 || hasSpeaker(payload));
  // The speakers of the spans of speech (package M3-1): one scene at a time is cheap, a project, a chapter or many scenes queue.
  if (type === 'analysis:speakers')
    return payload.scope.kind === 'chapter' || payload.scope.kind === 'project' || (payload.scope.ids?.length ?? 0) > 3;
  // The voice profiles and their places (package M3-5) always queue: they walk the words of many scenes.
  return type === 'analysis:voices';
}
