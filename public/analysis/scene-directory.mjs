// Directory of the scenes of a project for the panel: titles, chapter membership and the text as the analysis sees it.
// Built from the same scene list (`listSceneDescriptors`) and the same text builder (`canonicalSceneText`) as the worker
// input, so a place found by the analysis is compared against exactly the text the analysis indexed. Each scene text is
// built once per directory (one directory per project state). Pure: it reads the project it is given and writes nothing.

import { analysisText } from './analysis-i18n.mjs';
import { canonicalSceneText, listSceneDescriptors } from '../../language-engine/analysis/text-source.mjs';

/**
 * @typedef {Object} SceneEntry
 * @property {string} sceneId @property {string} chapterId @property {string} chapterTitle @property {string} title
 * @property {number} order @property {boolean} include @property {boolean} pseudo @property {object[]} blocks
 */

/**
 * @typedef {Object} SceneDirectory
 * @property {{chapterId:string, title:string, sceneIds:string[]}[]} chapters
 * @property {(sceneId:string) => SceneEntry|undefined} scene
 * @property {(sceneId:string) => string|null} textOf canonical text, or null for an unknown scene
 * @property {(sceneId:string) => string} chapterIdOf
 */

/**
 * Titles of the scenes that have their own scenes; a scene without a title gets its position, in the language asked for.
 * A chapter without scenes is one scene and takes the chapter's title (see `listSceneDescriptors`).
 * @param {object} project
 * @param {'de'|'en'} language
 * @returns {Map<string, string>}
 */
function sceneTitles(project, language) {
  const titles = new Map();
  for (const chapter of project?.chapters ?? []) {
    if (!Array.isArray(chapter.scenes) || chapter.scenes.length === 0) continue;
    chapter.scenes.forEach((scene, index) => {
      const title =
        typeof scene.title === 'string' && scene.title.trim()
          ? scene.title
          : analysisText('scene.untitled', language, { n: index + 1 });
      titles.set(scene.id, title);
    });
  }
  return titles;
}

/**
 * @param {{chapters?: object[]}|null|undefined} project
 * @param {{language?: 'de'|'en'}} [options] the language of the fallback titles of untitled scenes
 * @returns {SceneDirectory}
 */
export function buildSceneDirectory(project, { language = 'de' } = {}) {
  const chapterTitles = new Map((project?.chapters ?? []).map((chapter) => [chapter.id, chapter.title ?? '']));
  const titles = sceneTitles(project, language);
  const entries = new Map();
  const chapters = new Map();
  const texts = new Map();
  for (const descriptor of listSceneDescriptors(project)) {
    const chapterTitle = chapterTitles.get(descriptor.chapterId) ?? '';
    entries.set(descriptor.sceneId, {
      sceneId: descriptor.sceneId,
      chapterId: descriptor.chapterId,
      chapterTitle,
      title: descriptor.pseudo ? chapterTitle : (titles.get(descriptor.sceneId) ?? ''),
      order: descriptor.order,
      include: descriptor.include,
      pseudo: descriptor.pseudo,
      blocks: descriptor.blocks,
    });
    if (!chapters.has(descriptor.chapterId)) {
      chapters.set(descriptor.chapterId, { chapterId: descriptor.chapterId, title: chapterTitle, sceneIds: [] });
    }
    chapters.get(descriptor.chapterId).sceneIds.push(descriptor.sceneId);
  }
  return {
    chapters: [...chapters.values()],
    scene: (sceneId) => entries.get(sceneId),
    textOf: (sceneId) => {
      const entry = entries.get(sceneId);
      if (!entry) return null;
      if (!texts.has(sceneId)) texts.set(sceneId, canonicalSceneText(entry.blocks));
      return texts.get(sceneId);
    },
    chapterIdOf: (sceneId) => entries.get(sceneId)?.chapterId ?? '',
  };
}
