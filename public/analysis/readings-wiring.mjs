// The panel's share of the readings of word forms (package M1-K, wired by the integration): it owns the LanguageBridge and
// starts it only while something needs readings: a hint rule of the registry that reads them (its detector `requires`
// `lemma`) is switched on in a project whose main switch is on, the panel is open and the manuscript view is visible, or (M2-1)
// the word list is filtered by word class. In stage 1 no rule of the registry reads readings (the tense hint is not part of
// it), so without the word class filter the bridge never starts and nothing is asked of the language utility. Without a need
// there is no bridge object, no timer and no call to the language utility (guide section 8: the feature off means nothing
// runs). When the need ends the bridge is released: the worker gives the readings back, so nothing stays in memory.
//
// The bridge talks to the worker over the same lane as the analysis client and to the utility over the transport of the
// host (preload on the desktop, `/api/language/context` in the browser). It sends only when the editor has been quiet and
// the utility has nothing else to do (decision E1a); the panel tells it about typing and about new indexes.

import { FINDING_REGISTRY } from '../../language-engine/analysis/findings/registry.mjs';
import { detectTransport } from './form-transports.mjs';
import { LanguageBridge } from './language-bridge.mjs';

/** The rules of a registry that read the readings of word forms. */
export const rulesThatNeedReadings = (registry = FINDING_REGISTRY) =>
  registry.filter((entry) => entry.detector.requires?.includes('lemma')).map((entry) => entry.detector.ruleId);

/**
 * Whether the project field asks for readings: the main switch is on and a rule that reads them is on.
 * @param {{switches:{enabled:boolean, rules:Record<string,boolean>}}} field a validated `authorAnalysis` field
 * @param {Array<{detector:{ruleId:string, requires?:string[]}}>} [registry] the hint registry (tests pass their own)
 */
export const needsReadings = (field, registry = FINDING_REGISTRY) =>
  field.switches.enabled === true &&
  rulesThatNeedReadings(registry).some((ruleId) => field.switches.rules[ruleId] === true);

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined, getProjectIncarnation:()=>string|number, getSessionEpoch:()=>string|number}} options.deps
 * @param {{run:(type:string, payload:object)=>Promise<any>}} options.background the lane of the analysis
 * @param {{status:{epoch:number}}} options.client the analysis client (its epoch is the one of the open session)
 * @param {object} [options.host] `window` or a stand-in; decides the transport
 * @param {()=>boolean} options.isActive the panel is open and the manuscript view is visible
 * @param {(deps:object)=>LanguageBridge} [options.createBridge] replaces the real bridge (tests)
 */
export function createReadingsWiring({
  deps,
  background,
  client,
  host,
  isActive,
  createBridge = (d) => new LanguageBridge(d),
}) {
  let bridge = null;
  let running = false;
  const listeners = new Set();
  const emit = (event) => {
    for (const listener of listeners) listener(event);
  };

  const make = () => {
    const made = createBridge({
      send: (type, payload) => background.run(type, payload),
      getEpoch: () => client.status.epoch,
      getOwner: () => ({
        projectId: String(deps.getProject()?.id ?? ''),
        projectIncarnation: String(deps.getProjectIncarnation()),
        sessionEpoch: String(deps.getSessionEpoch()),
      }),
      getLanguage: () => deps.getProject()?.language ?? 'de-DE',
      transport: detectTransport(host),
      isActive,
    });
    made.onProgress?.((progress) => running && emit({ type: 'progress', ...progress }));
    made.onStatus?.((status) => running && emit({ type: 'status', status: status.status, reason: status.reason }));
    return made;
  };

  return {
    /** Starts or stops the bridge to match the need. Cheap when nothing changes. */
    sync(needed) {
      if (needed && !running) {
        bridge ??= make();
        bridge.start();
        running = true;
      } else if (!needed && running) {
        running = false;
        // Stops at once; the worker is told to give the readings back (an answer that fails changes nothing here).
        Promise.resolve(bridge.release ? bridge.release() : bridge.stop()).catch(() => undefined);
      }
    },
    /**
     * Progress of the loading and state of the bridge: `{type:'progress', cached, pending, limited}` after each answer of the
     * worker, `{type:'status', status, reason?}` when the bridge changes its state. Nothing arrives after `sync(false)`.
     * @param {(event:object)=>void} listener @returns {()=>void}
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Typing or other live work: the bridge waits for a quiet moment. */
    noteActivity() {
      if (running) bridge.noteActivity();
    },
    /** A scene was indexed: new forms may wait. */
    notify() {
      if (running) bridge.notify();
    },
    stop() {
      this.sync(false);
    },
    /** State of the bridge for the status line, or null while it is not running. */
    get status() {
      return running ? bridge.status : null;
    },
  };
}
