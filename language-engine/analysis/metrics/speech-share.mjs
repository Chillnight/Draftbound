// Share of direct speech in the words (EX-S12: never a fictitious 100 % certainty). Words in quotations the rule cannot
// decide (state `unknown`) are neither speech nor narration; they are reported as `unclassifiedCount`.

import { FLAG } from '../token-index.mjs';
import { round3 } from '../aggregate.mjs';

/** @implements {import('./registry.mjs').MetricStrategy} */
export class SpeechShareMetric {
  id = 'speech.share';
  definitionVersion = 'speech-share-1';
  unit = 'share of classified words';
  languageIndependent = false;
  dialogAware = false;
  needsKey = false;

  compute({ views, selectors }) {
    let speech = 0;
    let narration = 0;
    let unknown = 0;
    const perScene = [];
    for (const view of views) {
      let sceneSpeech = 0;
      let sceneNarration = 0;
      for (let i = 0; i < view.index.count; i++) {
        if (!selectors.inScope(view, i)) continue;
        const state = view.index.flags[i] & FLAG.SPEECH_MASK;
        if (state === FLAG.SPEECH_SPEECH) sceneSpeech++;
        else if (state === FLAG.SPEECH_NARRATION) sceneNarration++;
        else unknown++;
      }
      speech += sceneSpeech;
      narration += sceneNarration;
      if (sceneSpeech + sceneNarration > 0)
        perScene.push({ sceneId: view.sceneId, value: round3(sceneSpeech / (sceneSpeech + sceneNarration)) });
    }
    const classified = speech + narration;
    if (classified === 0)
      return { value: null, status: 'unavailable', reason: 'no-classified-words', unclassifiedCount: unknown };
    return {
      value: round3(speech / classified),
      numerator: speech,
      denominator: classified,
      classifiedCount: classified,
      unclassifiedCount: unknown,
      sampleSize: classified + unknown,
      perScene,
    };
  }
}
