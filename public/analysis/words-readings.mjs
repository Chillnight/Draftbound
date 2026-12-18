// The loading of the readings for the word class filter (package M2-1), the panel's side. The filter is switched on by choosing a
// class in the word list; the bridge then loads the readings of all forms (`readings-wiring.mjs`), shows its progress in the
// list and fills the list when the last form has its reading. Choosing "all words" or cancelling gives the readings back.
// This module only connects the three: it decides whether the word list wants readings and follows the bridge for the list.

import { needsReadings } from './readings-wiring.mjs';

/** True while the word list of the open panel is filtered by a word class (and so needs the readings of all forms). */
export const wordClassWanted = (session) => (session?.words?.state.filters.pos?.length ?? 0) > 0;

/** True while a rhythm or style section that reads the readings is on screen and on, or the places of such a figure are (M2-K). */
export const boardsWanted = (session) => {
  const section = session?.view.section;
  return (
    session?.boards?.wantsReadings(section, session.places) === true ||
    (section === 'voices' && session.boards?.wantsReadings('phases', session.places) === true)
  );
};

/** True while the gesture area of the repetitions is on screen and on (M2-G): it reads the base forms of all words. */
export const gesturesWanted = (session) =>
  session?.view?.section === 'repetition' && session.review?.repetition?.wantsReadings === true;

/**
 * The function that starts or stops the bridge to match the need: a hint rule that reads the readings is on, the word list is
 * filtered by class, or a rhythm, style or gesture section needs them; the panel must be open and its session started. Cheap when
 * nothing changes.
 * It also connects the bridge to the word list (`followReadings`).
 * @param {{readings:object, session:()=>object|null, started:()=>boolean, field:()=>object, registry:()=>object[]|undefined, scheduleStatus:()=>void}} deps
 */
export function createReadingsSync({ readings, session, started, field, registry, scheduleStatus }) {
  followReadings({ readings, session, scheduleStatus });
  return () => {
    const wanted =
      needsReadings(field(), registry()) ||
      wordClassWanted(session()) ||
      boardsWanted(session()) ||
      gesturesWanted(session());
    readings.sync(session() !== null && started() && wanted);
  };
}

/**
 * Follows the bridge for the word list: the counts of the worker become the progress of the list, a bridge that fails becomes
 * a state of the list, and the list is asked again once, when the readings are complete.
 * @param {{readings:{subscribe:(listener:(event:object)=>void)=>()=>void}, session:()=>object|null, scheduleStatus:()=>void}} deps
 * @returns {()=>void} unsubscribe
 */
function followReadings({ readings, session, scheduleStatus }) {
  return readings.subscribe((event) => {
    const current = session();
    current?.boards?.followReadings(
      event,
      current.places,
      (name) => current.view.section === name || (current.view.section === 'voices' && name === 'phases')
    );
    current?.review?.followReadings(event);
    if (!wordClassWanted(current)) return;
    const words = current.words;
    if (event.type === 'status') {
      if (event.status === 'unavailable') words.setReadings({ phase: 'failed', reason: event.reason });
      return;
    }
    const total = event.cached + event.pending;
    if (event.pending > 0) {
      words.setReadings({ phase: 'loading', done: event.cached, total });
      return;
    }
    // Complete: the list is asked again once (the bridge reports the same counts every few seconds while it is idle).
    // (also when the list itself waited for readings that only it asked for, such as the ones at a sentence start)
    const reload = words.state.readings.phase !== 'ready' || words.state.status === 'updating';
    words.setReadings({ phase: 'ready', done: event.cached, total });
    if (reload) words.reload().then(scheduleStatus);
  });
}
