// The speakers of an open panel session (package M3-0a): the store of the project field `authorSpeakers`, bound to the project the
// session was made for. Split out of the controller so that it does not grow (it takes no line of its own yet: no area uses it until
// package M3-3). Nothing here listens to the editor: a change of the text, a restore or an import never changes this field.
//
// The access belongs to one project object (like the review session and the compass): a write that comes after the project was
// replaced is refused with `E_PROJECT_CHANGED` and dropped, so the field of another project is never touched.

import { SpeakersStore } from '../../language-engine/analysis/speakers/store.mjs';
import { PROJECT_CHANGED } from './field-access.mjs';

/** The unit of the journal and of the state split that carries the field (`core:<field>`). */
export const SPEAKERS_UNIT_KEY = 'core:authorSpeakers';

/**
 * @param {{getProject:()=>object|undefined, markChanged:Function}} deps
 * @param {object|undefined} [project] the project object the access is made for (default: the open project now)
 * @returns {{read:()=>unknown, write:(value:object)=>void}}
 */
export function createSpeakersAccess(deps, project = deps.getProject()) {
  return {
    read: () => project?.authorSpeakers,
    write(value) {
      if (!project || deps.getProject() !== project) throw new Error(PROJECT_CHANGED);
      project.authorSpeakers = value;
      deps.markChanged('author-analysis', undefined, { keys: [SPEAKERS_UNIT_KEY] });
    },
  };
}

/** The store of the speakers of the open project; it writes into that project object only. */
export function createSpeakers({ deps }) {
  return new SpeakersStore({ access: createSpeakersAccess(deps) });
}
