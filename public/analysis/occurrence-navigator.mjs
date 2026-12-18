// Jumps from a place (an occurrence of the analysis) to the editor. Before any movement the place is checked against the
// current text of its scene: a place whose text or context changed is `stale` and nothing moves (architecture 3.5, 4.2).
// The navigator never repairs a place (no re-anchoring) and never changes the project itself; opening a scene is the
// host's job (`openScene`, the same route as the existing jumps). The editor selection is the host's `selectRange`. A scene
// that is opened but does not show up in the editor within a few ticks is reported to the host (`onUnreachable`, H6).

import { verifyOccurrence } from '../../language-engine/analysis/anchors.mjs';

/** Ticks to wait for an opened scene to render before the place counts as not visible. */
export const MAX_RENDER_TICKS = 3;

/**
 * @typedef {Object} OccurrenceLike
 * @property {string} sceneId @property {string} quote @property {string} prefix @property {string} suffix
 * @property {number} start @property {number} end
 */

/** @typedef {'current'|'stale'|'missing'|'unreachable'} PlaceState */

export class OccurrenceNavigator {
  #jumpVersion = 0;
  #beginNavigation;
  #readSceneText;
  #isSceneRendered;
  #openScene;
  #selectRange;
  #chapterIdOf;
  #schedule;
  #onUnreachable;
  #onReachable;

  /**
   * @param {object} deps
   * @param {()=>()=>boolean} [deps.beginNavigation] lifetime shared with other navigation commands
   * @param {(sceneId:string)=>string|null} deps.readSceneText canonical text of the scene, null if it does not exist
   * @param {(sceneId:string)=>boolean} deps.isSceneRendered true when the editor shows the scene
   * @param {(chapterId:string, sceneId:string)=>void} deps.openScene opens the scene in the editor
   * @param {(sceneId:string, start:number, end:number, place:OccurrenceLike, isCurrent:()=>boolean)=>boolean} deps.selectRange selects the span; false if not possible
   * @param {(sceneId:string)=>string} deps.chapterIdOf
   * @param {(task:()=>void)=>void} [deps.schedule] runs the next check after a scene was opened (default: a timeout)
   * @param {(place:OccurrenceLike, state:PlaceState)=>void} [deps.onUnreachable] called when a deferred jump cannot finish
   * @param {(place:OccurrenceLike)=>void} [deps.onReachable] called after the editor successfully selects a place
   */
  constructor({
    beginNavigation = () => () => true,
    readSceneText,
    isSceneRendered,
    openScene,
    selectRange,
    chapterIdOf,
    schedule = (task) => setTimeout(task, 0),
    onUnreachable = () => {},
    onReachable = () => {},
  }) {
    this.#beginNavigation = beginNavigation;
    this.#readSceneText = readSceneText;
    this.#isSceneRendered = isSceneRendered;
    this.#openScene = openScene;
    this.#selectRange = selectRange;
    this.#chapterIdOf = chapterIdOf;
    this.#schedule = schedule;
    this.#onUnreachable = onUnreachable;
    this.#onReachable = onReachable;
  }

  /**
   * State of a place now. Exactly the stored span and its context must still stand in the text.
   * @param {OccurrenceLike} place
   * @returns {{state: PlaceState, start?: number, end?: number}}
   */
  check(place) {
    const text = this.#readSceneText(place.sceneId);
    if (typeof text !== 'string') return { state: 'missing' };
    if (verifyOccurrence(text, place) !== 'current') return { state: 'stale' };
    return {
      state: this.#isSceneRendered(place.sceneId) ? 'current' : 'unreachable',
      start: place.start,
      end: place.end,
    };
  }

  /**
   * Moves the editor to a place. A stale or missing place moves nothing. A place in a scene that is not shown is opened
   * first; the selection follows once the scene is rendered.
   * @param {OccurrenceLike} place
   * @returns {{state: PlaceState, opened: boolean}}
   */
  jump(place) {
    const version = ++this.#jumpVersion;
    const checked = this.check(place);
    if (checked.state === 'stale' || checked.state === 'missing') return { state: checked.state, opened: false };
    const ownsNavigation = this.#beginNavigation();
    const isCurrent = () => version === this.#jumpVersion && ownsNavigation();
    if (checked.state === 'current') return { state: this.#select(place, isCurrent), opened: false };

    this.#openScene(this.#chapterIdOf(place.sceneId), place.sceneId);
    const state = this.#afterOpen(place, isCurrent, 0);
    return { state: state ?? 'current', opened: true };
  }

  /** Drop pending navigation when its panel or project is closed. */
  cancelPending() {
    this.#jumpVersion++;
  }

  #select(place, isCurrent) {
    if (!this.#selectRange(place.sceneId, place.start, place.end, place, isCurrent)) return 'unreachable';
    this.#onReachable(place);
    return 'current';
  }

  #afterOpen(place, isCurrent, tick) {
    if (!isCurrent()) return;
    let { state } = this.check(place);
    if (state === 'current') state = this.#select(place, isCurrent);
    else if (state === 'unreachable' && tick < MAX_RENDER_TICKS) {
      this.#schedule(() => this.#afterOpen(place, isCurrent, tick + 1));
      return;
    }
    if (tick > 0 && state !== 'current') this.#onUnreachable(place, state);
    return state;
  }
}
