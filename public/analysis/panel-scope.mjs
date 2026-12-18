// Scope helpers of the panel: a scope of a kind points at the chapter or scene shown now, and the context line names it, so
// a number can be read against what was counted (review A6). Pure functions over the scene directory they are given.

/**
 * @param {'project'|'chapter'|'scene'} kind
 * @param {string|undefined} sceneId the scene shown in the editor
 * @param {{chapterIdOf:(sceneId:string)=>string}} directory
 * @returns {{kind:string, ids?:string[]}}
 */
export function scopeFor(kind, sceneId, directory) {
  if (kind === 'scene') return { kind, ids: sceneId ? [sceneId] : [] };
  if (kind === 'chapter') {
    const chapterId = sceneId ? directory.chapterIdOf(sceneId) : '';
    return { kind, ids: chapterId ? [chapterId] : [] };
  }
  return { kind: 'project' };
}

/**
 * Title of the chapter or scene a scope points to; undefined for the project scope.
 * @param {{kind:string, ids?:string[]}} scope
 * @param {{scene:(sceneId:string)=>{title:string}|undefined, chapters:{chapterId:string, title:string}[]}} directory
 */
export function scopeNameFor(scope, directory) {
  const id = scope.ids?.[0];
  if (scope.kind === 'scene') return directory.scene(id)?.title;
  if (scope.kind === 'chapter') return directory.chapters.find((chapter) => chapter.chapterId === id)?.title;
  return undefined;
}

/**
 * Writing progress from the existing statistics (never counted here); null when they cannot be read.
 * @param {object} project
 * @param {(project:object)=>{progress:{todayWritten:number, goalWords:number|null}}} getWritingStats
 */
export function progressFor(project, getWritingStats) {
  try {
    const stats = getWritingStats(project);
    return { today: stats.progress.todayWritten, goal: stats.progress.goalWords };
  } catch {
    return null;
  }
}
