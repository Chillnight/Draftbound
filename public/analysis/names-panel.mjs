// The names section's share of the panel (A-4): while the section is the visible one, it asks the name check for the
// hints of the project's scenes, groups them (NameHintsView) and hands the places to the section. Places go through the
// navigator, which checks each place against the text first. It keeps nothing between two paints.

import { NAME_HINT_RULE_ID, NameHintsView } from '../../language-engine/analysis/findings/name-hints-view.mjs';
import { analysisText } from './analysis-i18n.mjs';
import { DIALOGS_SECTION } from './dialogs-vm.mjs';
import { isBoard } from './style-board-vm.mjs';
import { VOICES_SECTION } from './voices-vm.mjs';

/**
 * A section is shown unless its switch is off. The names section also needs the switch of its rule
 * (DB-NAME-0001), which stays off until the acceptance of Teil A. The rhythm and style sections (M2-K) keep their tab when their
 * switch is off: the switch is in the section itself, so it can be turned on again. The style compass (M2-S) does the same.
 * The dialogue section (M3-3) does the same, with its switch off at the start.
 * @param {string} name
 * @param {{switches: {sections: Record<string, boolean>, rules: Record<string, boolean>}}} field
 */
export function sectionShown(name, field) {
  if (isBoard(name) || name === 'compass' || name === DIALOGS_SECTION) return true;
  if (name === VOICES_SECTION) return true; // the tab of the voices (M3-5) keeps its tab when its switch is off
  if (field.switches.sections[name] === false) return false;
  return name !== 'names' || field.switches.rules[NAME_HINT_RULE_ID] === true;
}

/**
 * @param {object} options
 * @param {{getNameHints?: (sceneId: string) => Array<object>}} options.deps the panel's dependencies (getNameHints)
 * @param {{uiLanguage: () => 'de'|'en'}} options.services the app's services (uiLanguage)
 * @param {() => {chapters: {sceneIds: string[]}[], scene: (sceneId: string) => object|undefined, textOf: (sceneId: string) => string|null}} options.directory
 * @param {{jump: (place: object) => {state: string}}} options.navigator the editor navigator of the panel
 * @param {(message: string) => void} options.toast
 */
export function createNamesPanel({ deps, services, directory, navigator, toast }) {
  const view = new NameHintsView({
    source: { getNameHints: (sceneId) => deps.getNameHints?.(sceneId) ?? [] },
    readSceneText: (sceneId) => directory().textOf(sceneId) ?? null,
  });
  return {
    /** Callbacks of the section: a place is jumped to (a changed place moves nothing) and the scenes are labelled. */
    sectionOptions: {
      onJump(anchor) {
        const result = navigator.jump(anchor);
        if (result.state !== 'current') toast(analysisText(`occ.state.${result.state}`, services.uiLanguage()));
      },
      describeScene: (sceneId) => directory().scene(sceneId),
    },
    /**
     * Paints the section of an open session when it is the visible section; other sections are left alone. `status` is the
     * state of the analysis service: while its index is being built and no hint is there yet, the section says that the names
     * are checked instead of showing an empty answer (M2-0). The cache itself is not changed here.
     * @param {object} session the open session
     * @param {{state?: string}} [status] the analysis service status
     */
    paint(session, status) {
      const section = session?.sections.get('names');
      if (!section || session.view.section !== 'names') return;
      const result = view.build(directory().chapters.flatMap((chapter) => chapter.sceneIds));
      const pending = result.groups.length === 0 && status?.state === 'updating';
      section.render(pending ? { ...result, status: 'pending' } : result);
    },
  };
}
