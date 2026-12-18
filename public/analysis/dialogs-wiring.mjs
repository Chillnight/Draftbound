// The dialogue section of an open panel session (package M3-3): the speakers of the project field, bound to the project the session was made
// for (`speakers-wiring.mjs`, package M3-0a), the view model, its switch in the field `authorAnalysis`, the editor navigator and the marks of
// the text. Split out of the controller like the compass wiring. Nothing here listens to the editor or to the text: the boards ask the
// section when it is shown and after changes, and a change of the field asks it through the view model.
//
// The access belongs to one project object: a write that comes after the project was replaced is refused with `E_PROJECT_CHANGED` and
// dropped, so the field of another project is never touched.
//
// The distribution of the speech over the figures (package M3-4) is wired here: it uses the same store and switch, it hears every state of
// the view model (a text, a figure, a pronoun or an assignment may have changed: it marks its held result outdated, asks nothing), and it is
// released when the section switches off.

import { AttributionState } from '../../language-engine/analysis/speakers/attribution-state.mjs';
import { dialogMarksOf } from './dialogs-marks.mjs';
import { DialogsDistributionViewModel } from './dialogs-distribution-vm.mjs';
import { DIALOGS_SECTION, DialogsViewModel } from './dialogs-vm.mjs';
import { PROJECT_CHANGED } from './field-access.mjs';
import { withSectionSwitch } from './panel-settings.mjs';
import { createSpeakers } from './speakers-wiring.mjs';

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined, getScene?:()=>({id:string}|undefined), markChanged:Function}} options.deps
 * @param {{request:Function}} options.client the analysis client
 * @param {()=>object} options.directory the scene directory of the panel
 * @param {{boards?:{addParticipant:Function}}} options.session the open session
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session
 * @param {{navigator:{check:Function, jump:Function}}} options.bridge the editor bridge of the panel
 * @param {(error:unknown)=>void} options.onError
 * @returns {{model: DialogsViewModel, marks: {state: object, subscribe: Function}, distribution: object}}
 */
export function createDialogs({ deps, client, directory, session, field, bridge, onError }) {
  const project = deps.getProject();
  // A save that belongs to a project that is gone is dropped without a word; every other failure is reported.
  const report = (error) => {
    if (!(error instanceof Error) || error.message !== PROJECT_CHANGED) onError(error);
  };
  const store = createSpeakers({ deps });
  const switchOn = () => {
    const current = field.readField();
    return current.switches.enabled === true && current.switches.sections[DIALOGS_SECTION] === true;
  };
  const distribution = new DialogsDistributionViewModel({
    analysis: client,
    store,
    directory,
    project: () => project,
    switchOn,
    navigator: bridge.navigator,
    onError: report,
  });
  const model = new DialogsViewModel({
    analysis: client,
    store,
    attribution: new AttributionState(),
    directory,
    project: () => project,
    switchOn,
    storeSwitch: (on) => field.writeField(withSectionSwitch(field.readField(), DIALOGS_SECTION, on)),
    navigator: bridge.navigator,
    defaultScene: () => deps.getScene?.()?.id,
    onError: report,
    distribution,
  });
  // Every state of the view model is heard by the distribution: it marks its held result outdated when a text changed, and it is released
  // when the section is off. Nothing is asked here.
  model.subscribe((state) => {
    distribution.markChanged();
    if (state.phase === 'off') distribution.release();
  });
  // The boards ask a participant when its section is shown and after every change of the text (`refreshVisible`). The section reads no
  // readings, so it does not start the readings bridge (`needsReadings` is false).
  session.boards?.addParticipant(DIALOGS_SECTION, model);
  return { model, marks: dialogMarksOf(model), distribution };
}
