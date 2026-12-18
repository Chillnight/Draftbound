// Finds out which scenes changed and what the worker must be told (architecture 2.2). Pure bookkeeping, no DOM:
// the host passes the scene list and the block lists in. Three stages, from cheap to thorough:
//   1. an editor change with a known scene reads only that scene (the editor path can change `blocks` in place);
//   2. any other change compares the identity of every scene's block list with the one read last (no text built);
//   3. `collectAll` builds the text of every scene in slices and compares it (opening the panel, restore, project replacement).
// A scene text counts as unchanged only if hash, length and the text itself are equal (N5): the hash is a filter, the
// comparison decides. The last sent text is kept for that, one string per scene.

import { stableHash } from './hash.mjs';
import { LIMITS } from './contracts.mjs';
import { canonicalSceneText } from './text-source.mjs';

/**
 * @typedef {Object} SceneUpdate
 * @property {string} sceneId @property {string} chapterId @property {number} order @property {boolean} include
 * @property {boolean} chapterInclude @property {boolean} pseudo @property {number} contentVersion
 * @property {string} contentHash @property {string} text
 */
/** @typedef {{chapters:{chapterId:string, include:boolean, sceneIds:string[], sceneIncludes:boolean[]}[]}} OrderUpdate */

export class SceneSynchronizer {
  #getScenes;
  #hash;
  #last = new Map();
  #versions = new Map();
  #signature = null;

  /** @param {{getScenes:()=>import('./text-source.mjs').SceneDescriptor[], hashText?:(text:string)=>string}} deps */
  constructor({ getScenes, hashText = stableHash }) {
    this.#getScenes = getScenes;
    this.#hash = hashText;
  }

  /** Forget everything sent: the next collection sends all scenes again (new session, lost lane). */
  reset() {
    this.#last.clear();
    this.#versions.clear();
    this.#signature = null;
  }

  /** Length of the text last read for a scene (0 if unknown); the service uses it to lengthen the debounce for large scenes. */
  knownLength(sceneId) {
    return this.#last.get(sceneId)?.text.length ?? 0;
  }

  /**
   * Forget the text of one scene (its message was not delivered): the next collection reads and sends it again. The
   * version counter of the scene is kept, so the second sending carries a younger version and is not dropped as older (N8).
   */
  invalidate(sceneId) {
    this.#last.delete(sceneId);
  }

  /** The structure message (order, include flags, removals) was not delivered: the next collection sends it again. */
  invalidateStructure() {
    this.#signature = null;
  }

  #read(scene, last) {
    const text = canonicalSceneText(scene.blocks);
    const hash = this.#hash(text);
    if (last && last.hash === hash && last.text.length === text.length && last.text === text) {
      last.blocks = scene.blocks;
      return null;
    }
    const version = (this.#versions.get(scene.sceneId) ?? 0) + 1;
    this.#versions.set(scene.sceneId, version);
    this.#last.set(scene.sceneId, { blocks: scene.blocks, text, hash });
    return version;
  }

  #update(scene, version) {
    const last = this.#last.get(scene.sceneId);
    return {
      sceneId: scene.sceneId,
      chapterId: scene.chapterId,
      order: scene.order,
      include: scene.include,
      chapterInclude: scene.chapterInclude,
      pseudo: scene.pseudo,
      contentVersion: version,
      contentHash: last.hash,
      text: last.text,
    };
  }

  #structure(scenes) {
    const signature = scenes
      .map((s) => `${s.chapterId}\u0000${s.sceneId}\u0000${s.include ? 1 : 0}${s.chapterInclude ? 1 : 0}`)
      .join('\u0001');
    if (signature === this.#signature) return null;
    this.#signature = signature;
    const chapters = [];
    for (const scene of scenes) {
      let chapter = chapters[chapters.length - 1];
      if (!chapter || chapter.chapterId !== scene.chapterId) {
        chapter = { chapterId: scene.chapterId, include: scene.chapterInclude, sceneIds: [], sceneIncludes: [] };
        chapters.push(chapter);
      }
      chapter.sceneIds.push(scene.sceneId);
      chapter.sceneIncludes.push(scene.include);
    }
    return { chapters };
  }

  #removed(scenes) {
    const present = new Set(scenes.map((s) => s.sceneId));
    const removed = [];
    for (const id of this.#last.keys()) if (!present.has(id)) removed.push(id);
    for (const id of removed) this.#last.delete(id);
    return removed;
  }

  /**
   * Stage 1 and 2: cheap collection.
   * @param {{sceneId?:string}} [hint] scene of an editor change
   * @returns {{updates:SceneUpdate[], removed:string[], order:OrderUpdate|null}}
   */
  collect({ sceneId } = {}) {
    const scenes = this.#getScenes();
    const updates = [];
    for (const scene of scenes) {
      const last = this.#last.get(scene.sceneId);
      if (last && last.blocks === scene.blocks && scene.sceneId !== sceneId) continue;
      const version = this.#read(scene, last);
      if (version !== null) updates.push(this.#update(scene, version));
    }
    return { updates, removed: this.#removed(scenes), order: this.#structure(scenes) };
  }

  /**
   * Stage 3: compare every scene by text, in slices of about `sliceChars` characters, so the host stays responsive.
   * @param {{sliceChars?:number, yieldFn:()=>Promise<void>, isCancelled?:()=>boolean}} options
   * @returns {Promise<{updates:SceneUpdate[], removed:string[], order:OrderUpdate|null}|null>} null if cancelled
   */
  async collectAll({ sliceChars = 400_000, yieldFn, isCancelled = () => false }) {
    const scenes = this.#getScenes();
    const updates = [];
    let used = 0;
    for (const scene of scenes) {
      if (isCancelled()) return null;
      const version = this.#read(scene, this.#last.get(scene.sceneId));
      if (version !== null) updates.push(this.#update(scene, version));
      used += this.#last.get(scene.sceneId).text.length;
      if (used >= sliceChars) {
        used = 0;
        await yieldFn();
      }
    }
    if (isCancelled()) return null;
    return { updates, removed: this.#removed(scenes), order: this.#structure(scenes) };
  }
}

/**
 * Splits the text of an update into worker messages: one message up to the message limit, else parts in order. A scene
 * beyond the scene limit is announced with the largest series of parts; the worker refuses it as too large (never truncated silently).
 * @param {SceneUpdate} update
 * @returns {object[]} payloads of `analysis:index-scene` without `epoch`
 */
export function sceneMessages(update) {
  const { text, ...fields } = update;
  if (text.length <= LIMITS.messageUnits) return [{ ...fields, text }];
  const count = Math.min(Math.ceil(text.length / LIMITS.messageUnits), LIMITS.sceneParts);
  return Array.from({ length: count }, (_, index) => ({
    ...fields,
    part: { index, count, text: text.slice(index * LIMITS.messageUnits, (index + 1) * LIMITS.messageUnits) },
  }));
}
