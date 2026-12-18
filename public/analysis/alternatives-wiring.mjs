// The alternatives of an open panel session (package M2-A): the two view models (one for the places list, one for the places of a
// cluster), their switch and their ties to the host: the transport of the language utility, the scene text, the navigator of the editor
// and the hook that takes a replacement into the text. Split out of the controller so that it does not grow. Without the hook of the
// host (`deps.analysisEdits`) the alternatives are shown and nothing can be taken over.

import { detectTransport } from './form-transports.mjs';
import { AlternativesViewModel, namesOfProject } from './alternatives-vm.mjs';
import { withSectionSwitch } from './panel-settings.mjs';

/** The section switch of the alternatives in the project field. */
export const ALTERNATIVES_SECTION = 'alternatives';

/**
 * @param {object} options
 * @param {{getProject:()=>object|undefined, getProjectIncarnation:()=>string|number, getSessionEpoch:()=>string|number,
 *   analysisEdits?:object}} options.deps
 * @param {Document} options.doc its window (or `deps.host`) decides the transport
 * @param {()=>{textOf:(sceneId:string)=>string|null}} options.directory the scene directory of the panel
 * @param {{navigator:object}} options.bridge the editor bridge (its occurrence navigator)
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session
 * @param {(error:unknown)=>void} options.onError
 */
export function createAlternatives({ deps, doc, directory, bridge, field, onError }) {
  const host = deps.host ?? doc.defaultView ?? globalThis;
  const readSceneText = (sceneId) => directory().textOf(sceneId);
  const adopted = new Set();
  const switchOn = () => {
    const current = field.readField();
    return current.switches.enabled === true && current.switches.sections[ALTERNATIVES_SECTION] !== false;
  };
  let transport;
  const make = () =>
    new AlternativesViewModel({
      readSceneText,
      navigator: bridge.navigator,
      transport: () => (transport ??= detectTransport(host)),
      getOwner: () => ({
        projectId: String(deps.getProject()?.id ?? ''),
        projectIncarnation: String(deps.getProjectIncarnation()),
        sessionEpoch: String(deps.getSessionEpoch()),
      }),
      getLanguage: () => deps.getProject()?.language ?? 'de-DE',
      getNames: () => namesOfProject(deps.getProject()),
      switchOn,
      edits: deps.analysisEdits,
      onApplied: (event) => {
        for (const listener of adopted) listener(event);
      },
    });
  const places = make();
  const repetition = make();
  const all = [places, repetition];
  return {
    places,
    repetition,
    switchOn,
    /** Tells a listener about every alternative the author takes into the text (`{sceneId, word, replacement}`); returns the way to stop. */
    onAdopted(listener) {
      adopted.add(listener);
      return () => adopted.delete(listener);
    },
    /** Switches the alternatives on or off: stored in the field; what is on screen is dropped. */
    onSwitch(on) {
      try {
        field.writeField(withSectionSwitch(field.readField(), ALTERNATIVES_SECTION, on));
      } catch (error) {
        onError(error);
      }
      for (const model of all) {
        model.reset();
        model.touch();
      }
    },
    noteChange() {
      for (const model of all) model.noteChange();
    },
    /** Repaints cards when the project-wide analysis switch changes. */
    refreshSwitch() {
      for (const model of all) model.touch();
    },
    dispose() {
      for (const model of all) model.reset();
    },
  };
}
