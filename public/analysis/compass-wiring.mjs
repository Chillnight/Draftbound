// The style compass of an open panel session (package M2-S): the store bound to the project the session was made for, the model, and
// the ties to the review decisions and to the alternatives (the only two sources of learning signals). Split out of the controller so
// that it does not grow. The compass does not watch the editor: nothing here listens to text changes, restores, imports or formats.
//
// The access belongs to one project object (like the review session, H6 and N1): a write that comes after the project was replaced is
// refused with `E_PROJECT_CHANGED` and dropped, so the compass of another project is never touched.

import { StyleCompassStore } from '../../language-engine/analysis/style-compass/store.mjs';
import { CompassViewModel } from './compass-vm.mjs';
import { PROJECT_CHANGED } from './field-access.mjs';
import { withSectionSwitch } from './panel-settings.mjs';

/** The section switch of the compass in the project field `authorAnalysis` (on with the main switch, like the other areas). */
export const COMPASS_SECTION = 'compass';

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined, markChanged:Function}} options.deps
 * @param {{request:Function}} options.client the analysis client
 * @param {()=>{chapters:object[]}} options.directory the scene directory of the panel
 * @param {{review:{decisions:{onAdded:Function}}, alternatives:{onAdopted:Function}, boards?:{addParticipant:Function}}} options.session
 *   the open session: the places of the learning events and the boards the compass joins
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session (`authorAnalysis`, the switches)
 * @param {(error:unknown)=>void} options.onError
 */
export function createCompass({ deps, client, directory, session, field, onError }) {
  const project = deps.getProject();
  const access = {
    read: () => project?.authorStyleCompass,
    write(value) {
      if (!project || deps.getProject() !== project) throw new Error(PROJECT_CHANGED);
      project.authorStyleCompass = value;
      deps.markChanged('author-analysis', undefined, { keys: ['core:authorStyleCompass'] });
    },
  };
  // A save that belongs to a project that is gone is dropped without a word; every other failure is reported.
  const report = (error) => {
    if (!(error instanceof Error) || error.message !== PROJECT_CHANGED) onError(error);
  };
  const store = new StyleCompassStore({ access, onError: report });
  // A section that is switched off learns nothing and writes nothing: the switch is looked at when the event comes, so no signal waits
  // for the switch to be turned on (the model is made below; an event only comes after that).
  const learn = (event) => {
    if (model.isOn) store.learn(event);
  };
  const stops = [
    session.review.decisions.onAdded((decision) => learn({ source: 'review-decision', decision })),
    session.alternatives.onAdopted((event) => learn({ source: 'alternative-adopted', ...event })),
  ];
  const model = new CompassViewModel({
    analysis: client,
    store,
    switchOn: () => {
      const current = field.readField();
      return current.switches.enabled === true && current.switches.sections[COMPASS_SECTION] !== false;
    },
    storeSwitch: (on) => {
      try {
        field.writeField(withSectionSwitch(field.readField(), COMPASS_SECTION, on));
      } catch (error) {
        report(error);
      }
    },
    directory,
    release: () => {
      for (const stop of stops) stop();
    },
  });
  session.boards?.addParticipant(COMPASS_SECTION, model);
  return model;
}
