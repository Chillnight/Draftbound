// Worker side of the form lookup (package M1-K): the handlers `analysis:pending-forms` and `analysis:set-forms` and the
// factory that wires the resolver into the handlers of the analysis lane. The renderer cannot ask the language core
// from the worker, so the bridge there carries the questions and answers (architecture 4.3); this module keeps the books:
// which forms wait, which readings arrived, and what the arrival of readings changes in the session.
//
// Both messages carry the epoch like every message (checked by the lane before a handler runs). An answer with a wrong
// shape is refused as a whole (`E_ANALYSIS_INVALID:<field>`) before anything is stored; a failure of the core is no
// error but a state of the bridge (`bridge: {state:'unavailable', reason}`), which the detectors see as "not readable".
//
// New readings change the session: the lemma columns of the indexes that are built are filled (or cleared when the
// readings are gone), the revisions of the families that read them (`metrics`, `findings`) get the part "readings" and the
// cached lists of these families are dropped. Every cursor and every result of the old state is then stale.

import { READINGS_LIMITS, READINGS_PROVIDER_ID, contractCheck as check } from './contracts.mjs';
import { clearReadings, refillReadings } from './index-readings.mjs';
import { FormLemmaResolver } from './lemma-resolver.mjs';
import { normalizeFormEntry } from './readings.mjs';
import { READINGS_FAMILIES, configRevisions, withReadings } from './revision.mjs';
import { foldForm } from './scene-indexer.mjs';
import { createAnalysisWorkerHandlers } from './worker-handlers.mjs';

const summary = (resolver) => {
  const { state, reason, revision, version, cached, pending, limited } = resolver.stats();
  return { state, ...(reason ? { reason } : {}), revision, version, cached, pending, limited };
};

/**
 * Brings the session in line with the readings: columns of the built indexes, readings part of the revisions, cached lists.
 * Cheap when nothing changed (one token compare). `accepted`: folded forms that just arrived, so only their words are
 * written; without it (or after a change of the source or of the availability) every word is.
 * @param {FormLemmaResolver} resolver
 * @param {{session:object, provider:{invalidate:(families?:string[])=>void}}} context
 * @param {WeakMap<object, {token:string, source:string|null, revisions:object}>} applied
 * @param {string[]|null} [accepted]
 */
function syncReadings(resolver, { session, provider }, applied, accepted = null, groupClusters = false) {
  const token = resolver.contentToken;
  const grouped = groupClusters && token !== 'none' && resolver.complete;
  const known = applied.get(session) ?? { token: 'none', source: null, revisions: null, grouped: false };
  if (token === known.token && known.revisions === session.revisions && grouped === known.grouped) return;
  if (token === known.token && known.revisions === session.revisions) {
    // Only the grouping of the clusters changed (the readings are complete now, or no longer): no word is written again.
    session.revisions = withReadings(configRevisions(session.config), token, grouped);
    applied.set(session, { ...known, revisions: session.revisions, grouped });
    return;
  }
  const entries = [...session.cache.values()];
  if (token === 'none') clearReadings(entries);
  else if (known.token === 'none' || known.source !== resolver.revision || !accepted)
    refillReadings(entries, session.interner, resolver);
  else refillReadings(entries, session.interner, resolver, accepted);
  session.revisions = withReadings(configRevisions(session.config), token, grouped);
  provider.invalidate([...READINGS_FAMILIES]);
  applied.set(session, { token, source: resolver.revision, revisions: session.revisions, grouped });
}

/**
 * @param {FormLemmaResolver} resolver
 * @returns {{handlers:Record<string,(payload:object, context:object)=>object>, onMessage:(context:object)=>void}}
 *   `handlers` go into `extraHandlers`, `onMessage` into the option of the same name of `createAnalysisWorkerHandlers`
 */
export function createFormsHandlers(resolver, { groupClusters = false } = {}) {
  const applied = new WeakMap();
  return {
    onMessage: (context) => syncReadings(resolver, context, applied, null, groupClusters),
    handlers: {
      'analysis:pending-forms': (p, context) => {
        if (p.bridge) resolver.setBridge(p.bridge);
        syncReadings(resolver, context, applied, null, groupClusters);
        const { forms, remaining } = resolver.nextPending(p.limit);
        return { status: 'current', epoch: p.epoch, forms, remaining, readings: summary(resolver) };
      },
      'analysis:set-forms': (p, context) => {
        const entries = check
          .array(p.entries, READINGS_LIMITS.batch, 'entries')
          .map((entry, i) => normalizeFormEntry(entry, `entries.${i}`));
        if (p.bridge) resolver.setBridge(p.bridge);
        const result = resolver.accept(entries);
        const arrived = entries.filter((e) => e.status !== 'unavailable' && e.status !== 'budget-limited');
        syncReadings(
          resolver,
          context,
          applied,
          arrived.map((e) => foldForm(e.form)),
          groupClusters
        );
        return {
          status: 'current',
          epoch: p.epoch,
          ...result,
          remaining: resolver.stats().pending,
          readings: summary(resolver),
        };
      },
      // The built-in handler would restore the revisions without the part "readings"; this one keeps it.
      'analysis:configure': (p, context) => {
        const { session, provider } = context;
        const before = session.revisions;
        session.setConfig(p.config);
        const grouped = groupClusters && resolver.contentToken !== 'none' && resolver.complete;
        session.revisions = withReadings(session.revisions, resolver.contentToken, grouped);
        provider.invalidate(Object.keys(before).filter((family) => before[family] !== session.revisions[family]));
        applied.set(session, {
          token: resolver.contentToken,
          source: resolver.revision,
          revisions: session.revisions,
          grouped,
        });
        return { status: 'current', epoch: p.epoch, configRevision: { ...session.revisions } };
      },
    },
  };
}

/** `analysis:open` that names the lemma provider `none` (or none at all) is read as naming the resolver. */
function withReadingsProvider(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const announced = payload.providers ?? { segmentation: 'js', lemma: 'none' };
  if (!announced || typeof announced !== 'object' || announced.lemma !== 'none') return payload;
  return { ...payload, providers: { ...announced, lemma: READINGS_PROVIDER_ID } };
}

/**
 * The analysis handlers with readings. Same interface as `createAnalysisWorkerHandlers` plus `resolver`.
 *
 * A client that does not know about readings announces the lemma provider `none` in `analysis:open`; the worker accepts
 * that and keeps the resolver, which stays inert (`available: false`) until a bridge reports `ready`. So an integration
 * that wires only one of the two sides cannot break the session.
 * @param {Parameters<typeof createAnalysisWorkerHandlers>[0] & {resolver?:FormLemmaResolver, resolverLimits?:object}} [options]
 */
export function createReadingsAnalysisHandlers({
  resolver,
  resolverLimits,
  groupClusters = false,
  extraHandlers = {},
  onMessage,
  ...options
} = {}) {
  const store = resolver ?? new FormLemmaResolver(resolverLimits);
  const forms = createFormsHandlers(store, { groupClusters });
  const base = createAnalysisWorkerHandlers({
    ...options,
    lemma: store,
    extraHandlers: { ...forms.handlers, ...extraHandlers },
    onMessage: (context, type) => {
      forms.onMessage(context);
      onMessage?.(context, type);
    },
  });
  // The readings belong to a project and a language (the key of a stored answer is the form alone): a session for another
  // project or another language starts without any of them, the `unsupported` answers included.
  let scope = null;
  return {
    ...base,
    resolver: store,
    async handle(type, payload) {
      const result = await base.handle(type, type === 'analysis:open' ? withReadingsProvider(payload) : payload);
      if (type === 'analysis:open' && result?.status === 'current') {
        const next = `${payload.owner.projectId}\u0000${payload.language}`;
        if (scope !== null && scope !== next) store.reset();
        scope = next;
      }
      if (type === 'analysis:release' && result?.status === 'disabled') {
        store.dispose();
        scope = null;
      }
      return result;
    },
    dispose() {
      base.dispose();
      store.dispose();
    },
  };
}
