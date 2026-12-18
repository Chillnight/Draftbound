// The rhythm and style boards of an open panel session (package M2-K): the two view models, their switches, the asking of the
// visible board and the follow-up when the readings of word forms arrive. Split out of the controller so that it does not grow.
//
// The readings are loaded only while a board that reads them is on screen and on (or the places of such a figure are): the bridge
// to the language core is started and stopped by `readings-wiring.mjs` according to `wantsReadings`. A figure that needs readings
// says `updating` (words are queued) or `unavailable` (no bridge yet); when the bridge reports that everything it was asked for is
// there, the board is asked again once (once per state of the readings, so an idle bridge that reports the same counts again
// every few seconds causes no loop). A report that comes while an ask is on its way is handled by `readings-retry.mjs`.

import { withSectionSwitch } from './panel-settings.mjs';
import { createReadingsRetry, isReadingsReason } from './readings-retry.mjs';
import { BOARD_NAMES, StyleBoardViewModel, isBoard } from './style-board-vm.mjs';

/**
 * @param {object} options
 * @param {{request:Function}} options.client the analysis client
 * @param {{readField:()=>object, writeField:(field:object)=>void}} options.field the validated project field of the project the session
 *   belongs to, and the store for it (a stored field is marked for the journal)
 * @param {(error:unknown)=>void} options.onError
 * @param {()=>boolean} [options.isActive] false while another view than the manuscript view is shown: nothing is asked then
 */
export function createStyleBoards({ client, field, onError, isActive = () => true }) {
  // A section is on when the main switch is on and its own switch is not off (a project without the entry has it on).
  const switchOn = (name) => {
    const current = field.readField();
    return current.switches.enabled === true && current.switches.sections[name] !== false;
  };
  const models = Object.fromEntries(
    BOARD_NAMES.map((name) => [
      name,
      new StyleBoardViewModel({ analysis: client, board: name, switchOn: () => switchOn(name) }),
    ])
  );
  const inputs = new Map();
  // Sections that work like a board but are not one (the style compass, package M2-S): `{isOn, state:{waiting}, refresh(input), reset()}`.
  // A participant that reads no readings says `needsReadings: false` (the dialogue section, package M3-3); the others need them.
  const participants = new Map();
  let lastKey = '';
  // An ask that a report of the readings overtook is asked once more when it ends waiting (see `readings-retry.mjs`).
  const retry = createReadingsRetry({ isActive, onError });
  const sectionOf = (name) => (participants.has(name) ? participants.get(name) : models[name]);
  const track = (name, run) =>
    retry.track(name, run, {
      isWaiting: () => sectionOf(name)?.state.waiting === true,
      canRetry: () => sectionOf(name)?.isOn === true,
    });

  const ask = (name, input = inputs.get(name)) => {
    inputs.set(name, input);
    return track(name, () => models[name].refresh(inputs.get(name)).catch(onError));
  };

  const refreshParticipant = (name, input) => track(name, () => participants.get(name).refresh(input));

  return {
    models,
    has: (name) => isBoard(name) || participants.has(name),
    isOn: (name) => sectionOf(name)?.isOn === true,
    /** Registers a section that is asked, reads the readings and follows them like a board does. */
    addParticipant(name, model) {
      participants.set(name, model);
    },
    /** Whether the open section needs the readings: a board that is on, or the places of a figure that reads them. */
    wantsReadings(section, places) {
      if (participants.has(section)) {
        const participant = participants.get(section);
        return participant.isOn === true && participant.needsReadings !== false;
      }
      if (isBoard(section)) return models[section].isOn;
      return false;
    },
    /** Asks a board (when it is the visible one the panel asks it; a switch asks it itself). */
    refresh: ask,
    /** Asks the board of the visible section; other sections are left alone. */
    refreshVisible(section, input) {
      if (participants.has(section)) return refreshParticipant(section, input);
      return isBoard(section) ? ask(section, input) : undefined;
    },
    /** Switches a section on or off: stored in the field, the board is asked again (off: its answers are dropped). */
    async setSwitch(name, on) {
      if (participants.has(name)) return participants.get(name).setSwitch(on);
      if (!isBoard(name)) return;
      try {
        field.writeField(withSectionSwitch(field.readField(), name, on));
      } catch (error) {
        onError(error);
        return;
      }
      await ask(name);
    },
    /**
     * An event of the bridge. The board on screen is asked again when the readings it waited for are complete (`pending` is 0) or the
     * bridge became idle; the places of a figure that waited for them are asked again too.
     * @param {{type:string, cached?:number, pending?:number, status?:string}} event
     * @param {{state:object, refresh:()=>Promise<unknown>}} [places]
     * @param {(name:string)=>boolean} [isVisible]
     */
    followReadings(event, places, isVisible = () => true) {
      if (!isActive()) return;
      if (event.type === 'progress') {
        if (event.pending > 0) {
          lastKey = '';
          return;
        }
        const key = `${event.cached}:${event.pending}`;
        if (key === lastKey) return;
        lastKey = key;
      } else if (event.status !== 'idle') return;
      for (const name of BOARD_NAMES) {
        if (models[name].state.waiting && isVisible(name)) ask(name);
        else retry.overtake(name);
      }
      for (const [name, model] of participants) {
        if (model.state.waiting && isVisible(name)) refreshParticipant(name, inputs.get(name)).catch(onError);
        else retry.overtake(name);
      }
      const placesState = places?.state;
      if (placesState?.status === 'updating' && isReadingsReason(placesState.reason)) places.refresh().catch(onError);
      else places?.readingsOvertaken?.(onError);
    },
    subscribe(listener) {
      const stops = Object.values(models).map((model) => model.subscribe(listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    dispose() {
      retry.dispose();
      for (const model of Object.values(models)) model.reset();
      for (const model of participants.values()) model.reset();
      participants.clear();
      inputs.clear();
    },
  };
}
