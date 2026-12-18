// Wires the review models (package M1b-B) into an open panel session: the decisions in the project field, the members
// model of the repetition view, the repetition and hints view models and the rule switches. The controller forwards the
// section changes and keeps no review state of its own.

import { FINDING_REGISTRY } from '../../language-engine/analysis/findings/registry.mjs';
import { NAME_HINT_RULE_ID } from '../../language-engine/analysis/findings/name-hints-view.mjs';
import { FindingsViewModel } from './findings-vm.mjs';
import { OccurrencesViewModel } from './occurrences-vm.mjs';
import { withDecisions, withRuleSwitch, withSectionSwitch } from './panel-settings.mjs';
import { RepetitionViewModel } from './repetition-vm.mjs';
import { ReviewDecisions } from './review-decisions.mjs';

/**
 * @param {object} options
 * @param {{request:Function, configure:()=>Promise<unknown>}} options.client the analysis client
 * @param {{jump:Function}} options.navigator the occurrence navigator of the editor bridge
 * @param {(sceneId:string)=>{chapterTitle:string,title:string}} options.describeScene
 * @param {() => object} options.readField the validated project field
 * @param {(field: object) => void} options.writeField stores a field and marks the change for the journal
 * @param {(section: string) => boolean} options.switchOn the main switch and the section's own switch
 * @param {(error: unknown) => void} options.onError
 * @param {(section: string) => boolean} [options.isVisible] whether a section is the one on screen (hints are asked only then)
 * @param {() => void} [options.onSectionsChanged] a rule that adds or removes a section was switched (the names rule)
 */
export function createReviewSession({
  client,
  navigator,
  describeScene,
  readField,
  writeField,
  switchOn,
  onError,
  isVisible = () => true,
  onSectionsChanged = () => {},
}) {
  const decisions = new ReviewDecisions({
    readDecisions: () => readField().decisions,
    writeDecisions: (list) => writeField(withDecisions(readField(), list)),
    onChanged: () => client.configure(),
    onError,
  });
  // The members of a cluster are shown in the repetitions section only: they are asked again only while it is on screen.
  const places = new OccurrencesViewModel({
    analysis: client,
    navigator,
    describeScene,
    isVisible: () => isVisible('repetition'),
  });
  const repetition = new RepetitionViewModel({
    analysis: client,
    decisions,
    places,
    onError,
    switchOn: () => switchOn('repetition'),
    // The gestures are an area of the repetitions with a switch of their own (`switches.sections.gestures`, on with the main switch).
    gestureSwitchOn: () => switchOn('repetition') && switchOn('gestures'),
    storeGestureSwitch: (on) => writeField(withSectionSwitch(readField(), 'gestures', on)),
  });
  const findings = new FindingsViewModel({
    analysis: client,
    decisions,
    navigator,
    rules: [
      ...FINDING_REGISTRY.map((entry) => ({ ruleId: entry.detector.ruleId, texts: entry.texts })),
      // The names rule is switched here (default off) and works in its own section "Names": the worker is not asked for it.
      { ruleId: NAME_HINT_RULE_ID, texts: { de: {}, en: {} }, local: true },
    ],
    readSwitches: () => readField().switches.rules,
    switchOn: () => switchOn('findings'),
    visible: () => isVisible('findings'),
    onError,
  });
  return {
    decisions,
    repetition,
    places,
    findings,
    /**
     * A status event for the places of any source (word list, word groups, figures, cluster). The places are shown in the
     * places tab and in the repetitions section (their members), so they catch up only while one of the two is on screen.
     */
    followPlaces(serviceStatus) {
      if (!isVisible('repetition')) return Promise.resolve();
      // A list that is being asked again follows its members itself once it is answered (repetition.followStatus).
      if (repetition.state.phase === 'loading') return Promise.resolve();
      return places.followStatus(serviceStatus).catch(onError);
    },
    /** Switches a hint rule on or off: stored in the field, the worker is configured, the hints are asked again. */
    async setRuleSwitch(ruleId, on) {
      writeField(withRuleSwitch(readField(), ruleId, on));
      await client.configure();
      if (ruleId === NAME_HINT_RULE_ID) {
        onSectionsChanged(); // the tab "Names" appears or goes
        return findings.state;
      }
      return findings.refresh();
    },
    /**
     * A status event of the service. Only while the repetitions are on screen (`isVisible`: the section is shown and the
     * manuscript view is active, H7) do the open lists catch up; otherwise the return to the section does (refreshVisible).
     */
    followStatus(serviceStatus) {
      if (!isVisible('repetition')) return Promise.resolve();
      return repetition.followStatus(serviceStatus).catch(onError);
    },
    /** Asks the visible review section again; the other one keeps its state. */
    refreshVisible(section, { scope, filters }) {
      if (section === 'repetition') return repetition.refresh({ scope, filters }).catch(onError);
      if (section === 'findings') return findings.refresh({ scope, filters }).catch(onError);
      return undefined;
    },
    subscribe(listener) {
      const stopRepetition = repetition.subscribe(listener);
      const stopFindings = findings.subscribe(listener);
      return () => {
        stopRepetition();
        stopFindings();
      };
    },
    /** The bridge reports its loading: the open gesture area and the hints are asked again when the readings are complete. */
    followReadings(event) {
      const asks = [];
      if (isVisible('repetition')) asks.push(repetition.followReadings(event));
      if (isVisible('findings')) asks.push(findings.followReadings(event));
      return Promise.all(asks.map((ask) => ask.catch(onError)));
    },
    /** Saves a waiting change and releases the store; a failed save is reported and dropped. Resolves when done. */
    dispose() {
      repetition.dispose();
      findings.dispose();
      places.dispose();
      return decisions.dispose().catch(onError);
    },
  };
}
