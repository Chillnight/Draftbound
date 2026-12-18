// The worker side of `analysis:speakers` (package M3-1): the attribution of speakers for the scenes of a scope, computed from the text the
// session holds. It keeps nothing: no cache, no table next to the index; the characters, pronouns and assignments come with every
// request and the answer is computed again. A scene costs a few milliseconds (spans, tags, directory lookups).
//
// The answer is bounded: it holds the scenes in manuscript order until their text adds up to `maxChars` characters (at least one scene),
// and then says where to go on (`next`, the id of the first scene that is not answered; the caller sends it as `from`). A project of 450,000
// words is read in about sixty requests of a few milliseconds each, so the worker answers other requests between them, the garbage of
// one request is small (a project that is read in one answer raised the peak of the heap of the worker), and no answer (and no reply
// across the lane) is larger than a hundred kilobytes.
//
// Answer: { status, epoch, contract, seq, inputRevision, heuristic, chat, scenes: [{ sceneId, chapterId, contentHash, unclassifiedWords, spans,
// staleAssignments, unplacedAssignments }], pending, next }. `heuristic`: null, or the version of the stage "heuristic" when the request asked
// for it (package M3-2; default off: then no span has the stage `heuristic`). With the option the version of the rules is part of
// `inputRevision`, so an answer of other rules is never taken for the same input; without it the revision is that of M3-1. A span has `words`
// (the words of the token index that start in it, `span-words.mjs`), and a scene `unclassifiedWords` (the words the index flags as unknown
// speech: no span, see `speech-spans.mjs`); package M3-4 adds both. `contentHash` ties every scene to the text it was computed from: the caller keeps a scene only
// while the hash is the one of its scene now (`attribution-state.mjs`). `pending`: scenes of the answered stretch that are not indexed
// (yet, or at all); they have no result. `chat`: 'sender-lines': the JS provider delivers no chat spans, so only lines that
// start with a sender ("Name: text", also behind a time stamp) are told from narration, and only when the sender is a character of the
// directory (`chat-lines.mjs`); any other chat line is no span and has no speaker. `from` that names no scene of the scope is `unavailable` ('cursor'): the
// scenes changed since the caller got it, and it starts again.

import { shortHash } from '../hash.mjs';
import { SPEAKER_ATTRIBUTION_VERSION, attributeScene, createSpeakerContext } from './attribution.mjs';
import { SPEAKER_HEURISTIC_VERSION } from './heuristic.mjs';
import { wordsInSpans } from './span-words.mjs';

/** Characters of scene text that one answer covers (a single larger scene is answered alone). */
export const SPEAKERS_MAX_CHARS = 50_000;

/**
 * @param {{maxChars?:number}} [options]
 * @returns {Record<string,(payload:object, context:{session:object})=>object>} the entry for `extraHandlers`
 */
export function createSpeakerHandlers({ maxChars = SPEAKERS_MAX_CHARS } = {}) {
  return {
    'analysis:speakers': (p, { session }) => {
      const { views, rows } = session.resolve(p.scope, {});
      let at = 0;
      if (p.from !== undefined) {
        at = rows.findIndex((row) => row.sceneId === p.from);
        if (at < 0) return { status: 'unavailable', reason: 'cursor', epoch: p.epoch };
      }
      const viewOf = new Map(views.map((view) => [view.sceneId, view]));
      const context = createSpeakerContext({
        world: p.characters.map((entry) => ({ ...entry, category: 'character' })),
        pronouns: p.pronouns,
      });
      const byScene = new Map();
      for (const assignment of p.assignments) {
        const id = assignment.anchor.sceneId;
        if (!byScene.has(id)) byScene.set(id, []);
        byScene.get(id).push(assignment);
      }
      const scenes = [];
      const pending = [];
      let chars = 0;
      let next = null;
      for (; at < rows.length; at++) {
        const view = viewOf.get(rows[at].sceneId);
        if (view === undefined) {
          pending.push(rows[at].sceneId);
          continue;
        }
        if (chars > 0 && chars + view.text.length > maxChars) {
          next = rows[at].sceneId;
          break;
        }
        chars += view.text.length;
        const attributed = attributeScene(context, {
          text: view.text,
          sceneId: view.sceneId,
          assignments: byScene.get(view.sceneId) ?? [],
          heuristic: p.heuristic === true,
        });
        const words = wordsInSpans(view.index, attributed.spans);
        scenes.push({
          sceneId: view.sceneId,
          chapterId: view.chapterId,
          contentHash: view.contentHash,
          unclassifiedWords: view.index.unclassifiedSpeech,
          spans: attributed.spans.map((span, k) => ({ ...span, words: words[k] })),
          staleAssignments: attributed.staleAssignments,
          unplacedAssignments: attributed.unplacedAssignments,
        });
      }
      return {
        status: 'current',
        epoch: p.epoch,
        contract: SPEAKER_ATTRIBUTION_VERSION,
        seq: p.seq,
        inputRevision: shortHash(
          p.heuristic === true
            ? [p.characters, p.pronouns, p.assignments, SPEAKER_HEURISTIC_VERSION]
            : [p.characters, p.pronouns, p.assignments]
        ),
        heuristic: p.heuristic === true ? SPEAKER_HEURISTIC_VERSION : null,
        chat: 'sender-lines',
        scenes,
        pending,
        next,
      };
    },
  };
}
