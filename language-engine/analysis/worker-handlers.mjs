// Handlers of the analysis lane for the author worker (architecture 7). The integrator calls `handle(type, payload)` for
// every message whose type starts with `analysis:`. Nothing here touches the DOM or the filesystem.
//
// Epoch rules (7.1): the worker keeps at most one session. A message with an older epoch is answered `stale`, one with a
// newer epoch (or without a session, e.g. after a restart of the lane) `unavailable` with reason `session-unknown`.
// Both are results, not errors; only an invalid message throws `E_ANALYSIS_INVALID:<field>`. Without `analysis:open`
// nothing runs and nothing is held in memory.

import { ANALYSIS_INDEX_VERSION, CONTRACT_VERSION } from './contracts.mjs';
import { JsSegmentationProvider } from './segmentation-provider.mjs';
import { NullLemmaProvider } from './lemma-provider.mjs';
import { RulesAnalysisProvider } from './providers/rules-analysis-provider.mjs';
import { ProviderRegistry } from './providers/provider-registry.mjs';
import { AnalysisSessionState } from './session.mjs';
import { computeRevision } from './revision.mjs';
import { missingStatistic, pageResult } from './results.mjs';
import { macrotaskYield } from './slicing.mjs';
import { createReadingsPort } from './style/readings-handle.mjs';
import { isHeavyRequest } from './heavy-requests.mjs';
import { createHeavyTurn } from './heavy-turn.mjs';
import { isAnalysisMessage, validateMessage } from './worker-protocol.mjs';
import { createBookMetrics } from './book-profile.mjs';
import { BOOK_FILTER, BOOK_SCOPE, isBookMetric } from './book-profile-contract.mjs';

const stale = (epoch, reason) => ({ status: 'stale', reason, epoch });
const unknownSession = (epoch) => ({ status: 'unavailable', reason: 'session-unknown', epoch });
const FAMILIES = ['metrics', 'ngrams', 'clusters', 'findings'];

/**
 * @param {{segmentation?:object, lemma?:object, extraHandlers?:Record<string,(payload:object, context:object)=>any>,
 *          yieldFn?:()=>Promise<void>, waitMs?:number, onMessage?:(context:object, type:string)=>void}} [options]
 *   extraHandlers: handlers of later packages (hints, forms) by message type; they get the validated payload and
 *   `{ session, provider }` and take precedence over the built-in answers for `analysis:findings` and the forms messages.
 *   onMessage: called with `{ session, provider }` and the type before a handler runs for a message of the open session
 *   (package M1-K keeps the readings part of the revisions current with it).
 */
export function createAnalysisWorkerHandlers({
  segmentation = new JsSegmentationProvider(),
  lemma = new NullLemmaProvider(),
  extraHandlers = {},
  onMessage = null,
  yieldFn = macrotaskYield,
  waitMs = 25,
} = {}) {
  /** @type {AnalysisSessionState|null} */
  let session = null;
  let providers = null;
  let rules = null;
  let bookMetrics = null;
  // The event loop turns between two heavy requests, so that the collector works in its own tasks (see `heavy-turn.mjs`).
  const heavyTurn = createHeavyTurn({ timerTurn: yieldFn });

  const access = {
    epoch: () => session.epochNumber,
    language: () => session.languageCode,
    indexVersion: () => session.indexVersionNumber,
    get interner() {
      return session.interner;
    },
    wordSources: () => session.sources,
    configRevisions: () => session.revisions,
    lemmaAvailable: () => session.lemmaAvailable(),
    lemmaLoading: () => session.lemmaLoading(),
    lemmaOverflowed: () => session.lemmaOverflowed(),
    lemmaClassBit: (surface, initial) => session.lemmaClassBit(surface, initial),
    lemmaClassCandidateMask: (surface, initial) => session.lemmaClassCandidateMask(surface, initial),
    // The readings of single words for the style figures (package M2-K): none without a provider that has `readingOf`.
    readingsPort: () => createReadingsPort(lemma),
    resolve: (scope, filters) => session.resolve(scope, filters),
  };

  function release() {
    bookMetrics?.invalidate();
    bookMetrics = null;
    rules?.invalidate();
    session?.dispose();
    session = null;
    providers = null;
    rules = null;
  }

  function open(p) {
    if (session && p.epoch <= session.epochNumber) return stale(p.epoch, 'epoch');
    release();
    if (p.providers.segmentation !== segmentation.id || p.providers.lemma !== lemma.id)
      return { status: 'unsupported', reason: 'provider', epoch: p.epoch };
    if (p.indexVersion !== ANALYSIS_INDEX_VERSION)
      return { status: 'unsupported', reason: 'index-version', epoch: p.epoch };
    session = new AnalysisSessionState({
      epoch: p.epoch,
      owner: p.owner,
      language: p.language,
      indexVersion: p.indexVersion,
      config: p.config,
      limits: p.limits,
      segmentation,
      lemma,
      yieldFn,
    });
    rules = new RulesAnalysisProvider({
      session: access,
      listOptions: { waitMs, sliceWords: p.limits.sliceWords, yieldFn },
    });
    providers = new ProviderRegistry().register(rules);
    bookMetrics = createBookMetrics({ session, segmentation, sliceWords: p.limits.sliceWords, yieldFn });
    return { status: 'current', epoch: p.epoch };
  }

  /** Scene data changed: figures and lists of the old state are void; running word group runs end at the next slice. */
  const sceneDataChanged = () => {
    bookMetrics?.invalidate();
    rules?.invalidate(['metrics', 'ngrams']);
  };

  function revisionOf(family, scope, filters) {
    const state = session.resolve(scope, filters);
    return computeRevision({
      family,
      indexVersion: session.indexVersionNumber,
      language: session.languageCode,
      configRevision: session.revisions[family],
      scope,
      rows: state.rows,
      filters,
    });
  }

  function status(p) {
    const state = session.resolve(p.scope, p.filters);
    const { scenes, bytes, jobs } = session.summary();
    return {
      status: state.pending > 0 ? 'updating' : state.limited + state.corrupt > 0 ? 'partial' : 'current',
      epoch: p.epoch,
      revision: revisionOf('metrics', p.scope, p.filters),
      revisions: Object.fromEntries(FAMILIES.map((family) => [family, revisionOf(family, p.scope, p.filters)])),
      scenes,
      bytes,
      jobs,
    };
  }

  async function metric(p) {
    if (isBookMetric(p.metricId)) return bookMetrics.measure(p, revisionOf('metrics', BOOK_SCOPE, BOOK_FILTER));
    const request = {
      contract: CONTRACT_VERSION,
      epoch: p.epoch,
      requestId: 'metric',
      language: session.languageCode,
      scope: p.scope,
      features: [p.metricId],
      filters: p.filters,
      params: p.params,
      ...(p.revision ? { revision: p.revision } : {}),
    };
    const answer = await providers.forMetric(p.metricId)?.analyse(request);
    return (
      answer?.result ??
      missingStatistic({
        epoch: p.epoch,
        revision: '',
        metricId: p.metricId,
        scope: p.scope,
        status: 'unsupported',
        reason: 'metric',
      })
    );
  }

  const handlers = {
    'analysis:configure': (p) => {
      bookMetrics.invalidate();
      const before = session.setConfig(p.config);
      const changed = FAMILIES.filter((family) => before[family] !== session.revisions[family]);
      rules.invalidate(changed);
      return { status: 'current', epoch: p.epoch, configRevision: { ...session.revisions } };
    },
    'analysis:index-scene': async (p) => {
      const indexing = session.indexScene(p);
      sceneDataChanged();
      const result = await indexing;
      sceneDataChanged();
      return { ...result, epoch: p.epoch };
    },
    'analysis:remove-scene': (p) => {
      session.removeScene(p.sceneId);
      sceneDataChanged();
      return { status: 'current', epoch: p.epoch };
    },
    'analysis:order': (p) => {
      session.applyOrder(p.chapters);
      sceneDataChanged();
      return { status: 'current', epoch: p.epoch, revision: revisionOf('metrics', { kind: 'project' }, {}) };
    },
    'analysis:status': (p) => status(p),
    'analysis:metric': metric,
    'analysis:list': (p) => rules.list(p),
    'analysis:occurrences': (p) => rules.occurrences(p),
    'analysis:findings': (p) =>
      pageResult({ epoch: p.epoch, revision: p.revision, status: 'unsupported', reason: 'no-detectors' }),
    'analysis:pending-forms': (p) => ({ status: 'unsupported', epoch: p.epoch }),
    'analysis:set-forms': (p) => ({ status: 'unsupported', epoch: p.epoch }),
  };

  return {
    /**
     * @param {string} type @param {unknown} payload
     * @returns {Promise<object>}
     */
    async handle(type, payload) {
      if (!isAnalysisMessage(type)) throw new Error('E_ANALYSIS_INVALID:type');
      const p = validateMessage(type, payload);
      if (type === 'analysis:open') return open(p);
      if (type === 'analysis:release') {
        if (session && p.epoch < session.epochNumber) return stale(p.epoch, 'epoch');
        release();
        return { status: 'disabled', epoch: p.epoch };
      }
      if (!session) return unknownSession(p.epoch);
      if (p.epoch < session.epochNumber) return stale(p.epoch, 'epoch');
      if (p.epoch > session.epochNumber) return unknownSession(p.epoch);
      onMessage?.({ session, provider: rules }, type);
      const handler = extraHandlers[type] ?? handlers[type];
      if (!isHeavyRequest(type, p, rules)) return handler(p, { session, provider: rules });
      // A heavy request waits for the heavy requests before it and runs alone (see `heavy-requests.mjs`). It was valid when it arrived;
      // when its turn comes the session may be another one or gone, and then it is answered as every old request is.
      const ticket = session;
      return rules.serial(async () => {
        await heavyTurn();
        if (!session) return unknownSession(p.epoch);
        if (session !== ticket || p.epoch < session.epochNumber) return stale(p.epoch, 'epoch');
        return handler(p, { session, provider: rules });
      });
    },
    /** Frees the session (lane shutdown). */
    dispose: release,
    /** For tests and diagnostics: sizes only, never content. */
    inspect() {
      return session
        ? {
            epoch: session.epochNumber,
            ...session.summary(),
            forms: session.interner.size - 1,
            lists: rules.cacheStats(),
          }
        : null;
    },
  };
}
