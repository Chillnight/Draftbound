// The figures, the scenes and the choices of the dialogue section (package M3-3): pure helpers over the project object and the scene directory.
// They read the project and write nothing. The figures are the characters of the world (`category` character) with a valid id, bounded in count
// as the worker message bounds them.

import { shortHash } from '../../language-engine/analysis/hash.mjs';
import { SPEAKER_HEURISTIC_VERSION } from '../../language-engine/analysis/speakers/heuristic.mjs';
import { SPEAKERS_LIMITS } from '../../language-engine/analysis/speakers/schema.mjs';

/** The most figures one request carries (the limit of the worker message). */
export const CHARACTER_LIMIT = 5000;
/** Figures listed for the pronouns; the rest is counted, not shown. */
export const CHARACTER_LIST_LIMIT = 200;
/** The pronouns the author can state, `null` takes the statement back. */
export const PRONOUN_CHOICES = Object.freeze(['er', 'sie', 'es', 'they']);
/** A figure's id as the worker accepts it. */
const WORLD_ID = /^[\w-]{1,100}$/u;

/**
 * The figures of a project as the analysis reads them: `{id, title, aliases, forms}`; a title that is missing is the id.
 * @param {object|undefined} project
 * @returns {{id:string, title:string, aliases:string, forms:string[]}[]}
 */
export function characterEntriesOf(project) {
  const world = project?.world;
  if (!Array.isArray(world)) return [];
  const list = [];
  for (const entry of world) {
    if (entry?.category !== 'character' || typeof entry.id !== 'string' || !WORLD_ID.test(entry.id)) continue;
    list.push({
      id: entry.id,
      title: typeof entry.title === 'string' && entry.title !== '' ? entry.title : entry.id,
      aliases: typeof entry.aliases === 'string' ? entry.aliases : '',
      forms: Array.isArray(entry.forms) ? entry.forms.filter((form) => typeof form === 'string') : [],
    });
    if (list.length === CHARACTER_LIMIT) break;
  }
  return list;
}

/**
 * A speaker the author chose, validated: a figure of the project, "no figure", or a label for "other".
 * @param {unknown} speaker
 * @param {Set<string>} characterIds
 * @returns {{kind:'character', worldId:string}|{kind:'none'}|{kind:'other', label:string}|null}
 */
export function normalizeSpeaker(speaker, characterIds) {
  if (speaker?.kind === 'character') {
    return characterIds.has(speaker.worldId) ? { kind: 'character', worldId: speaker.worldId } : null;
  }
  if (speaker?.kind === 'none') return { kind: 'none' };
  if (speaker?.kind === 'other' && typeof speaker.label === 'string') {
    const label = speaker.label.trim();
    return label.length > 0 && label.length <= SPEAKERS_LIMITS.label ? { kind: 'other', label } : null;
  }
  return null;
}

/** The ids of all scenes of a directory, in manuscript order. */
export function sceneIdsOf(directory) {
  return directory.chapters.flatMap((chapter) => chapter.sceneIds);
}

/**
 * The scenes to choose from, by chapter: `[{chapterId, chapterTitle, scenes: [{sceneId, title}]}]`.
 * @param {{chapters: {chapterId:string, title?:string, sceneIds:string[]}[], scene: Function}} directory
 */
export function sceneGroupsOf(directory) {
  return directory.chapters.map((chapter) => ({
    chapterId: chapter.chapterId,
    chapterTitle: chapter.title ?? '',
    scenes: chapter.sceneIds.map((sceneId) => ({ sceneId, title: directory.scene(sceneId)?.title ?? '' })),
  }));
}

/**
 * The scene to show: the one the author chose while it exists, else the scene of the editor, else the first scene of the project.
 * @returns {string|null} null when the project has no scene
 */
export function pickSceneOf({ directory, chosen, editor }) {
  const ids = sceneIdsOf(directory);
  if (ids.length === 0) return null;
  if (chosen !== null && directory.scene(chosen) !== undefined) return chosen;
  if (typeof editor === 'string' && directory.scene(editor) !== undefined) return editor;
  return ids[0];
}

/**
 * The first figures with their pronoun statement, and the number of all figures.
 * @param {{id:string, title:string}[]} characters
 * @param {Record<string, string|null>} pronouns the statements of the field
 */
export function pronounRowsOf(characters, pronouns) {
  const rows = characters.slice(0, CHARACTER_LIST_LIMIT).map((entry) => ({
    id: entry.id,
    title: entry.title,
    pronoun: Object.hasOwn(pronouns, entry.id) ? pronouns[entry.id] : null,
  }));
  return { rows, total: characters.length };
}

/**
 * The figures as a question carries them: id, title, aliases and forms (the worker validates exactly these).
 * @param {object|undefined} project
 */
export function payloadCharactersOf(project) {
  return characterEntriesOf(project).map((entry) => ({
    id: entry.id,
    title: entry.title,
    aliases: entry.aliases,
    forms: entry.forms,
  }));
}

/**
 * The question to the analysis for one scene: the scope, the figures, the pronouns and the assignments of the field (the worker keeps nothing).
 * @param {{sceneId:string, seq:number, project:object|undefined, field:{pronouns:object, assignments:object[]}, heuristic?:boolean}} input
 */
export function requestPayloadOf({ sceneId, seq, project, field, heuristic = false }) {
  return {
    scope: { kind: 'scene', ids: [sceneId] },
    seq,
    characters: payloadCharactersOf(project),
    pronouns: field.pronouns,
    assignments: field.assignments,
    ...(heuristic ? { heuristic: true } : {}),
  };
}

/**
 * The revision of the inputs of a request: the figures, the pronouns and the assignments. The worker stamps every answer with the same
 * value (`attribution-handler.mjs`), so a held answer is shown only while it was asked with the inputs that a question would carry now.
 * @param {{characters: unknown, pronouns: unknown, assignments: unknown, heuristic?:boolean}} payload
 * @returns {string}
 */
export function inputRevisionOf(payload) {
  const inputs = [payload.characters, payload.pronouns, payload.assignments];
  if (payload.heuristic) inputs.push(SPEAKER_HEURISTIC_VERSION);
  return shortHash(inputs);
}
