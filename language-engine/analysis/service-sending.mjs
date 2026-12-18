// How the service delivers a collected set of changes to the worker, and how it remembers what changed since the last
// delivery. Separate from the service so that the rules stay readable: everything that is not delivered is forgotten by the
// synchronizer, so the next collection reads and sends it again (A1).

import { sceneMessages } from './scene-sync.mjs';

/**
 * Sends the structure, the removals and the scenes of a collection.
 * @param {{changes:{updates:object[], removed:string[], order:object|null}, priorityIds?:string[],
 *          send:(type:string, payload:object)=>Promise<{ok:boolean, kind?:string, value?:any}>,
 *          sync:import('./scene-sync.mjs').SceneSynchronizer, isCurrent:()=>boolean,
 *          onStart:(total:number)=>void, onDelivered:()=>void}} input
 * @returns {Promise<{ok:boolean, failure:string|null}>} failure: the kind of the last failed send
 */
export async function sendChanges({ changes, priorityIds = [], send, sync, isCurrent, onStart, onDelivered }) {
  let ok = true;
  let failure = null;
  const failed = (result) => {
    ok = false;
    failure = result.ok ? 'refused' : result.kind === 'stale' ? failure : result.kind;
  };
  if (changes.order) {
    const result = await send('analysis:order', changes.order);
    if (!result.ok) {
      sync.invalidateStructure();
      failed(result);
    }
  }
  for (const sceneId of changes.removed) {
    // The next structure message lists the scenes that exist and the worker drops the others: a lost removal is repaired by it.
    const result = await send('analysis:remove-scene', { sceneId });
    if (!result.ok) {
      sync.invalidateStructure();
      failed(result);
    }
  }
  const ranked = [...changes.updates].sort(
    (a, b) => Number(priorityIds.includes(b.sceneId)) - Number(priorityIds.includes(a.sceneId))
  );
  onStart(ranked.length);
  await Promise.all(
    ranked.map(async (update) => {
      for (const message of sceneMessages(update)) {
        const result = await send('analysis:index-scene', message);
        if (!isCurrent()) return;
        const answer = result.ok ? result.value : null;
        if (!result.ok || (answer.status === 'stale' && answer.reason !== 'superseded')) {
          sync.invalidate(update.sceneId);
          failed(result);
          return;
        }
        if (answer.state === 'budget-limited') break; // the worker refused the scene; the other parts are not sent
      }
      onDelivered();
    })
  );
  return { ok, failure };
}

/**
 * What changed since the last collection (A2). One editor change with a scene reads only that scene, because the editor
 * path can change `blocks` in place and that scene is known. Anything else compares the text of every scene.
 */
export class ChangeWindow {
  #scenes = new Set();
  #general = false;
  #forced = false;

  /** @param {string} source @param {string} [sceneId] */
  note(source, sceneId) {
    if (source === 'editor' && typeof sceneId === 'string') this.#scenes.add(sceneId);
    else this.#general = true;
    if (['restore', 'import', 'migration'].includes(source)) this.#forced = true;
  }

  force() {
    this.#forced = true;
  }

  /** @returns {{full:boolean, sceneId?:string}} and starts a new window */
  take() {
    const full = this.#forced || this.#general || this.#scenes.size !== 1;
    const sceneId = this.#scenes.size === 1 ? [...this.#scenes][0] : undefined;
    this.clear();
    return { full, sceneId };
  }

  clear() {
    this.#scenes.clear();
    this.#general = false;
    this.#forced = false;
  }
}
