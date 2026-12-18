// Builds the input of a hint detector from a scene index (addendum 1.2). The context carries the revision (required), the
// review decisions of the configuration, the lemma access (none without a provider) and, where the provider delivers them,
// the chat spans. The JavaScript provider of stage 1 delivers none: `chatSpans` is empty and `chatStatus` 'unavailable'.

import { AnalysisContractError, REVISION_PATTERN } from './contracts.mjs';
import { captureAnchor } from './anchors.mjs';

const NO_LEMMAS = Object.freeze({ lemma: () => null });

/**
 * @param {{sceneId:string, text:string, index:import('./token-index.mjs').TokenIndex, revision:string,
 *          config:{settings:object, ruleSwitches?:Record<string,boolean>, decisions?:object[]},
 *          lemmas?:object, chatSpans?:{start:number,end:number}[]}} input
 * @returns {import('./contracts.mjs').DetectorContext}
 */
export function createDetectorContext({ sceneId, text, index, revision, config, lemmas = NO_LEMMAS, chatSpans }) {
  if (typeof revision !== 'string' || !REVISION_PATTERN.test(revision)) throw new AnalysisContractError('revision');
  return {
    sceneId,
    text,
    revision,
    index,
    lemmas,
    chatSpans: chatSpans ?? [],
    chatStatus: chatSpans ? 'current' : 'unavailable',
    config: { settings: config.settings, ruleSwitches: config.ruleSwitches ?? {}, decisions: config.decisions ?? [] },
    anchorAt: (i) => {
      const { start, end, ...anchor } = captureAnchor(text, sceneId, index.start[i], index.end[i]);
      return anchor;
    },
  };
}
