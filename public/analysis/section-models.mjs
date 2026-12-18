// The models of the sections that the panel builds next to its own: the style compass (package M2-S) and the dialogue section (package
// M3-3). Split out of the controller so that the controller does not grow: each model is made as before, and the marks of the text find the
// model of the dialogue section on the session (`session.dialogsMarks`, read by `marks-wiring.mjs`).

import { createCompass } from './compass-wiring.mjs';
import { createDialogs } from './dialogs-wiring.mjs';
import { createPhases } from './phases-wiring.mjs';
import { createVoices } from './voices-wiring.mjs';

/**
 * @param {object} options
 * @param {object} options.deps the panel's dependencies
 * @param {{request:Function}} options.client the analysis client
 * @param {()=>object} options.directory the scene directory of the panel
 * @param {object} options.session the open session (the boards it registers into, and the marks it reads)
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the field access of the session
 * @param {{navigator:object}} options.bridge the editor bridge of the panel
 * @param {(error:unknown)=>void} options.onError
 * @returns {{compass: object, dialogs: object, voices: object, phases: object}} the models of the sections (phases: package M3-6)
 */
export function createSectionModels({ deps, client, directory, session, field, bridge, onError, onReadingsDemandChange = () => {} }) {
  const compass = createCompass({ deps, client, directory, session, field, onError });
  const dialogs = createDialogs({ deps, client, directory, session, field, bridge, onError });
  session.dialogsMarks = dialogs.marks;
  // The word list and the places take the figures of the filter "Sprecher" from the distribution of the dialogue section (package M3-4).
  session.words?.attachSpeakers(dialogs.distribution, () => {
    if (!session.places?.state.source || !session.places.state.filters.speaker) return;
    session.view.hidePlaces({ restoreFocus: false });
    session.places.clear({ lost: false });
  });
  session.places?.attachSpeakers(dialogs.distribution);
  const voices = createVoices({
    deps,
    client,
    directory,
    session,
    field,
    bridge,
    distribution: dialogs.distribution,
    onError,
    onReadingsDemandChange,
  });
  // The development phases of a figure (package M3-6) are drawn in the tab "Figurenstimmen" and keep their own store of the speakers' field (see phases-wiring.mjs).
  const phases = createPhases({
    deps,
    client,
    directory,
    field,
    bridge,
    distribution: dialogs.distribution,
    session,
    onError,
    onReadingsDemandChange,
  });
  return { compass, dialogs: dialogs.model, voices, phases };
}
