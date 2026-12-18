// Scene text as the author analysis sees it. `canonicalSceneText` is the single text builder (moved out of
// `public/author-tools.mjs` without a change of behaviour); `listSceneDescriptors` lists the scenes of a project
// with the same rule as the writing statistics (`sceneRecords`): a chapter without scenes counts as one scene.

const EMPTY_BLOCKS = Object.freeze([]);
const blockText = (block) => (block?.runs || []).map((run) => run.text).join('');

/**
 * Canonical scene text: run line breaks stay line breaks, paragraphs are joined by two line breaks.
 * @param {{runs?:{text?:string}[]}[]|undefined|null} blocks
 */
export function canonicalSceneText(blocks) {
  return (blocks || []).map(blockText).join('\n\n');
}

/**
 * @typedef {Object} SceneDescriptor
 * @property {string} sceneId @property {string} chapterId @property {number} order position in the manuscript
 * @property {boolean} include scene include flag (not false) @property {boolean} chapterInclude chapter include flag
 * @property {boolean} pseudo chapter without scenes: its own blocks count as one scene with sceneId = chapter id
 * @property {object[]} blocks reference to the block list (identity is used for cheap change detection)
 */

/**
 * @param {{chapters?:object[]}|null|undefined} project
 * @returns {SceneDescriptor[]}
 */
export function listSceneDescriptors(project) {
  const descriptors = [];
  for (const chapter of project?.chapters || []) {
    const hasScenes = Array.isArray(chapter.scenes) && chapter.scenes.length > 0;
    const scenes = hasScenes ? chapter.scenes : [{ id: chapter.id, blocks: chapter.blocks || EMPTY_BLOCKS }];
    for (const scene of scenes) {
      descriptors.push({
        sceneId: scene.id,
        chapterId: chapter.id,
        order: descriptors.length,
        include: scene.include !== false,
        chapterInclude: chapter.include !== false,
        pseudo: !hasScenes,
        blocks: scene.blocks || EMPTY_BLOCKS,
      });
    }
  }
  return descriptors;
}
