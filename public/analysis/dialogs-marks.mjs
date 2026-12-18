// The places of the dialogue section for the marks of the text (package M3-3 on `text-marks.mjs` of package M2-M): the speech contributions
// of the scene on screen, as the places the navigator checks against the text. Nothing is marked while the section is off, while its
// answer is on its way (the marks that stand keep their ranges until the answer is there) or when the scene has no contribution. The
// marks take the places as they are; they never move a place.

/** The source of the marks of this section; the marks ask again when the scene (the key) changes. */
export const DIALOG_MARK_SOURCE = 'dialogs.scene';

const IDLE_STATE = Object.freeze({
  source: null,
  phase: 'off',
  status: 'none',
  items: Object.freeze([]),
  total: 0,
  selected: -1,
});

/**
 * The state the marks read, for one state of the section.
 * @param {{phase: string, sceneId: string|null, rows: {place: object}[], selected: number}} state
 * @returns {{source: object|null, phase: string, status: string, items: object[], total: number, selected: number}}
 */
export function marksStateOf(state) {
  if (state.phase === 'ready') {
    return {
      source: { metricId: DIALOG_MARK_SOURCE, key: state.sceneId },
      phase: 'ready',
      status: 'current',
      items: state.rows.map((row) => row.place),
      total: state.rows.length,
      selected: state.selected,
    };
  }
  if (state.phase === 'loading') {
    return {
      source: { metricId: DIALOG_MARK_SOURCE, key: state.sceneId },
      phase: 'loading',
      status: 'pending',
      items: [],
      total: 0,
      selected: -1,
    };
  }
  return IDLE_STATE;
}

/**
 * Adapts the view model of the section to what `text-marks.mjs` reads (`state`, `subscribe`). The marks state is built once per state of
 * the model.
 * @param {{state: object, subscribe: (listener: (state: object) => void) => () => void}} model
 */
export function dialogMarksOf(model) {
  let seen = null;
  let marks = IDLE_STATE;
  const read = () => {
    if (model.state !== seen) {
      seen = model.state;
      marks = marksStateOf(seen);
    }
    return marks;
  };
  return {
    get state() {
      return read();
    },
    subscribe(listener) {
      return model.subscribe(() => listener(read()));
    },
  };
}

/** The marks of a session without the section: never on, never changing. */
export const IDLE_DIALOG_MARKS = Object.freeze({
  state: IDLE_STATE,
  subscribe: () => () => {},
});
