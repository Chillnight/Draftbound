// Connection of the clusters and the hints to the analysis lane through the `extraHandlers` of the worker handlers (M1-A).
// The integrator passes the result to `createAnalysisWorkerHandlers({ extraHandlers })`.
//
// `extraHandlers` replace the built-in handler of a message type completely, so each handler here answers its own part
// (kind 'clusters', source.clusterKey) and hands every other question to the provider it is given: the lists of word forms
// and word groups, and the places of figures, are unchanged. `analysis:findings` is answered here only when a registry of
// hint detectors is given; without one the built-in answer (`no-detectors`) stays.
//
// All heavy runs of a session (word groups, clusters, hints) go through one queue, the one of the word group runs
// (`provider.serial`), so their tables never exist at the same time. A provider without `serial` is an integration
// error and is reported as `E_ANALYSIS_INVALID:provider.serial`; there is no silent replacement.

import { AnalysisContractError } from '../contracts.mjs';
import { macrotaskYield } from '../slicing.mjs';
import { ClusterEngine } from './cluster-engine.mjs';
import { ClusterRuntime } from './cluster-runtime.mjs';
import { FindingsRuntime } from './findings-runtime.mjs';
import { RunScheduler } from './run-scheduler.mjs';

/**
 * @param {{engine?:ClusterEngine, waitMs?:number, sliceWords?:number, yieldFn?:()=>Promise<void>,
 *          lemmaLabel?:(lemmaId:number)=>string|undefined, lemmaGroups?:()=>boolean,
 *          registry?:readonly {detector:import('../contracts.mjs').FindingDetector}[],
 *          lemmasFor?:(view:object)=>object|undefined, lemmaReady?:()=>boolean,
 *          readings?:()=>{ready:boolean, reason?:string, token:string, label:Function, port:object|null}}} [options]
 *   waitMs: how long a question waits for a run before it answers `updating` (Infinity waits for ever, for tests).
 *   lemmaLabel: text of a base form; with it, sure base forms group words (M1-K), without it only the word form counts.
 *   lemmaGroups: whether they group now (M2-1: only when the readings of all forms are there); default: always with a label.
 *   readings (M2-G): the state of the readings of all words for the areas (gestures); see `ClusterRuntime`.
 *   registry: the ordered hint detectors (`findings/registry.mjs`, owned by the integrator); lemmasFor: lemma access of a
 *   scene for detectors that need readings (M1-K); lemmaReady: whether those readings can be read now (else such a detector is
 *   reported as unavailable).
 * @returns {Record<string,(payload:object, context:{session:object, provider:object})=>any>}
 */
export function createClusterHandlers({
  engine = new ClusterEngine(),
  waitMs = 25,
  sliceWords,
  yieldFn = macrotaskYield,
  lemmaLabel,
  lemmaGroups,
  registry,
  lemmasFor,
  lemmaReady,
  readings,
} = {}) {
  const parts = new WeakMap();
  const partsOf = (session, provider) => {
    let found = parts.get(session);
    if (!found) {
      // Integration error, not a state of the project: without the shared queue the heavy runs would overlap. The message is
      // `E_ANALYSIS_INVALID:provider.serial`, which the service does not retry.
      if (typeof provider?.serial !== 'function') throw new AnalysisContractError('provider.serial');
      const scheduler = new RunScheduler({ waitMs, serial: (task, kind) => provider.serial(task, kind) });
      found = {
        clusters: new ClusterRuntime({
          session,
          engine,
          scheduler,
          sliceWords,
          yieldFn,
          lemmaLabel,
          lemmaGroups,
          readings,
        }),
        findings: registry
          ? new FindingsRuntime({ session, registry, scheduler, sliceWords, yieldFn, lemmasFor, lemmaReady })
          : null,
      };
      provider.registerHeavy?.('clusters', () => found.clusters.releaseCaches());
      if (found.findings) provider.registerHeavy?.('findings', () => found.findings.releaseCaches());
      parts.set(session, found);
    }
    return found;
  };
  const handlers = {
    'analysis:list': (payload, { session, provider }) =>
      payload.kind === 'clusters' ? partsOf(session, provider).clusters.list(payload) : provider.list(payload),
    'analysis:occurrences': (payload, { session, provider }) =>
      payload.source.clusterKey !== undefined
        ? partsOf(session, provider).clusters.occurrences(payload)
        : provider.occurrences(payload),
  };
  if (registry) {
    handlers['analysis:findings'] = (payload, { session, provider }) =>
      partsOf(session, provider).findings.page(payload);
  }
  return handlers;
}
