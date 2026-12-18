// The handlers of the analysis lane as the author worker runs them (integration module of W8 stage 1). It joins the parts
// the packages deliver separately:
//   - the built-in handlers (metrics, lists, places) of `worker-handlers.mjs`,
//   - the form lookup of M1-K (`forms-handlers.mjs`): the readings the bridge in the renderer carries over,
//   - the clusters and the hints of M1b-A (`clusters/handlers.mjs`) with the ordered registry of the hint detectors.
// The hint detectors that need readings (none in stage 1) get them through the resolver of the form lookup; while the bridge
// reports nothing, such a detector is reported as unavailable and gives no hint. Clusters group words by their sure base form
// (M2-1, `lemmaLabel`) only when `groupByLemma` is set AND the readings of all forms are there. The option is off: the path is
// wired and tested, but the clusters count word forms exactly as in stage 1, also after all readings were loaded (cluster keys
// and stored exceptions must not change because of a word list filter). A switch of its own and the compatibility of the
// keys of exceptions follow later. Stored terms stay word forms.
// The area "gestures" (M2-G) is different: it reads the base forms in any case, once the readings of all forms are there, and groups
// no repetition (its keys come from the gesture lexicon and do not depend on the grouping).
//
// `public/author-job-engine.mjs` loads this module on the first `analysis:` message and does nothing else with the lane.

import { createClusterHandlers } from './clusters/handlers.mjs';
import { FINDING_REGISTRY } from './findings/registry.mjs';
import { createReadingsAnalysisHandlers } from './forms-handlers.mjs';
import { FormLemmaResolver, createLemmaAccess, notInnerCapitalized } from './lemma-resolver.mjs';
import { createSpeakerHandlers } from './speakers/attribution-handler.mjs';
import { createVoiceHandlers } from './speakers/voice-handler.mjs';
import { createReadingsPort } from './style/readings-handle.mjs';

/**
 * @param {Parameters<typeof createReadingsAnalysisHandlers>[0] & {clusterOptions?:Parameters<typeof createClusterHandlers>[0]}} [options]
 *   the options of `createReadingsAnalysisHandlers` (resolver, limits, `waitMs`, ...); `clusterOptions` and `speakerOptions` are for tests
 * @returns {ReturnType<typeof createReadingsAnalysisHandlers>}
 */
export function createAuthorAnalysisHandlers({
  clusterOptions,
  speakerOptions,
  voiceOptions,
  groupByLemma = false,
  ...options
} = {}) {
  const resolver = options.resolver ?? new FormLemmaResolver(options.resolverLimits);
  const readingsPort = createReadingsPort(resolver);
  const clusters = createClusterHandlers({
    registry: FINDING_REGISTRY,
    // Readings of the words that are not capitalised inside a sentence: nouns and names do not need a reading for a verb tense.
    lemmasFor: (view) => createLemmaAccess(resolver, view, { needs: notInnerCapitalized(view.index) }),
    lemmaReady: () => resolver.available,
    lemmaLabel: (id) => resolver.lemmaText(id) || undefined,
    lemmaGroups: () => groupByLemma === true && resolver.complete,
    // The area "gestures" (M2-G) reads the base forms and needs the readings of ALL words (never a part of them). `token` changes with
    // their content, so the answers of the area are valid for one state of the readings.
    readings: () => ({
      ready: resolver.complete,
      reason: resolver.overflowed ? 'readings-limit' : resolver.available ? 'readings-pending' : 'lemma-unavailable',
      token: resolver.contentToken,
      label: (id) => resolver.lemmaText(id) || undefined,
      port: readingsPort,
    }),
    ...clusterOptions,
  });
  return createReadingsAnalysisHandlers({
    ...options,
    resolver,
    groupClusters: groupByLemma === true,
    extraHandlers: { ...clusters, ...createSpeakerHandlers(speakerOptions), ...createVoiceHandlers(voiceOptions) },
  });
}
