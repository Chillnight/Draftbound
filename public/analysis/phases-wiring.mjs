// The phases of a figure in an open panel session (package M3-6): the view model, bound to the project the session was made for, its switch in the
// field `authorAnalysis` (next to the switches of the tab "Figurenstimmen" and of the tab "Dialoge"), the editor navigator, and the distribution of
// the dialogue section whose held spans it reads. Split out of the controller like the figure voices. Nothing here listens to the editor or to
// the text; the model is told by the distribution when a text, a figure or an assignment may have changed, and reads the chapter order itself.
//
// The access belongs to one project object: a write that comes after the project was replaced is refused with `E_PROJECT_CHANGED` and dropped.

import { DIALOGS_SECTION } from './dialogs-vm.mjs';
import { PROJECT_CHANGED } from './field-access.mjs';
import { PHASES_SECTION, PhasesViewModel } from './phases-vm.mjs';
import { createSpeakers } from './speakers-wiring.mjs';
import { withSectionSwitch } from './panel-settings.mjs';
import { VOICES_SECTION } from './voices-vm.mjs';

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined}} options.deps
 * @param {{request:Function}} options.client the analysis client
 * @param {()=>object} options.directory the scene directory of the panel
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session
 * @param {{navigator:object}} options.bridge the editor bridge of the panel
 * @param {object} options.distribution the distribution of the dialogue section (its held spans)
 * @param {(error:unknown)=>void} options.onError
 * @returns {PhasesViewModel}
 */
export function createPhases({ deps, client, directory, field, bridge, distribution, session, onError, onReadingsDemandChange = () => {} }) {
  const project = deps.getProject();
  // Its own store of the same field: the distribution's store listener marks every change of the field as outdated, and the phases are not
  // an input of its chain, so a phase must not reach that listener.
  const store = createSpeakers({ deps });
  const report = (error) => {
    if (!(error instanceof Error) || error.message !== PROJECT_CHANGED) onError(error);
  };
  const sectionOn = (name) => {
    const current = field.readField();
    return current.switches.enabled === true && current.switches.sections[name] === true;
  };
  const model = new PhasesViewModel({
    analysis: client,
    distribution,
    directory,
    project: () => project,
    store,
    switchOn: () => sectionOn(VOICES_SECTION) && sectionOn(PHASES_SECTION),
    dialogsOn: () => sectionOn(DIALOGS_SECTION),
    storeSwitch: (on) => field.writeField(withSectionSwitch(field.readField(), PHASES_SECTION, on)),
    navigator: bridge.navigator,
    onError: report,
  });
  const needsReadings = () => model.needsReadings;
  let readingDemand = needsReadings();
  model.subscribe(() => {
    if (readingDemand === needsReadings()) return;
    readingDemand = needsReadings();
    onReadingsDemandChange();
  });
  session?.boards?.addParticipant(PHASES_SECTION, {
    get isOn() { return model.isOn; },
    get needsReadings() { return needsReadings(); },
    get state() { return { ...model.state, waiting: model.state.phase !== 'loading' && (model.placesWaitingForReadings || needsReadings()) }; },
    refresh: () => model.placesNeedReadings
      ? model.refreshPlaces()
      : needsReadings() && model.state.phase !== 'loading' ? model.calculate() : model.refresh(),
    setSwitch: (on) => model.setSwitch(on),
    reset: () => model.reset(),
  });
  return model;
}
