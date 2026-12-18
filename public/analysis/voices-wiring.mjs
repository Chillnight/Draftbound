// The tab "Figurenstimmen" of an open panel session (package M3-5): the view model, bound to the project the session was made for, its switch in
// the field `authorAnalysis`, the editor navigator, and the distribution of the dialogue section whose held spans it reads (it asks nothing
// of it on its own). Split out of the controller like the dialogue wiring. Nothing here listens to the editor or to the text: the boards ask the
// section when it is shown and after changes, and the distribution tells it when a text, a figure or an assignment may have changed.
//
// The access belongs to one project object: a write that comes after the project was replaced is refused with `E_PROJECT_CHANGED` and dropped.

import { DIALOGS_SECTION } from './dialogs-vm.mjs';
import { PROJECT_CHANGED } from './field-access.mjs';
import { withSectionSwitch } from './panel-settings.mjs';
import { VOICES_SECTION, VoicesViewModel } from './voices-vm.mjs';

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined}} options.deps
 * @param {{request:Function}} options.client the analysis client
 * @param {()=>object} options.directory the scene directory of the panel
 * @param {{boards?:{addParticipant:Function}}} options.session the open session
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session
 * @param {{navigator:{jump:Function}}} options.bridge the editor bridge of the panel
 * @param {object} options.distribution the distribution view model of the dialogue section
 * @param {(error:unknown)=>void} options.onError
 * @returns {VoicesViewModel}
 */
export function createVoices({ deps, client, directory, session, field, bridge, distribution, onError, onReadingsDemandChange = () => {} }) {
  const project = deps.getProject();
  const report = (error) => {
    if (!(error instanceof Error) || error.message !== PROJECT_CHANGED) onError(error);
  };
  const sectionOn = (name) => {
    const current = field.readField();
    return current.switches.enabled === true && current.switches.sections[name] === true;
  };
  const model = new VoicesViewModel({
    analysis: client,
    distribution,
    directory,
    project: () => project,
    switchOn: () => sectionOn(VOICES_SECTION),
    dialogsOn: () => sectionOn(DIALOGS_SECTION),
    storeSwitch: (on) => field.writeField(withSectionSwitch(field.readField(), VOICES_SECTION, on)),
    navigator: bridge.navigator,
    onError: report,
  });
  let needsReadings = model.needsReadings;
  model.subscribe(() => {
    if (needsReadings === model.needsReadings) return;
    needsReadings = model.needsReadings;
    onReadingsDemandChange();
  });
  // The boards ask a participant when its section is shown and after every change of the text; it asks the analysis only to bring back
  // the style figures that waited for the readings (`needsReadings`).
  session.boards?.addParticipant(VOICES_SECTION, {
    get isOn() { return model.isOn; },
    get needsReadings() { return model.needsReadings; },
    get state() {
      return {
        ...model.state,
        waiting: model.state.waiting || model.placesWaitingForReadings || model.placesNeedReadings,
      };
    },
    refresh: () => model.placesNeedReadings ? model.refreshPlaces() : model.refresh(),
    setSwitch: (on) => model.setSwitch(on),
    reset: () => model.reset(),
  });
  return model;
}
