// The panel's scene directory and the local hint decisions that follow project text.
import { buildSceneDirectory } from './scene-directory.mjs';
import { bindAmbiguousHintDecisionsInProject } from './review-decisions.mjs';

/** Caches the current project's directory and binds old hint decisions when their scene becomes ambiguous. */
export function createPanelProjectState({ getProject, uiLanguage, readField, writeField, getSession, report }) {
  let cachedDirectory = null;

  function directory() {
    const project = getProject();
    if (!project) return buildSceneDirectory(undefined);
    if (!cachedDirectory || cachedDirectory.project !== project) {
      cachedDirectory = { project, directory: buildSceneDirectory(project, { language: uiLanguage() }) };
    }
    return cachedDirectory.directory;
  }

  function invalidate() { cachedDirectory = null; }

  function bindAmbiguousDecisionsAfterTextChange(sceneIds) {
    const project = getProject();
    if (!project || !Array.isArray(sceneIds) || sceneIds.length === 0) return false;
    const field = readField();
    const result = bindAmbiguousHintDecisionsInProject(field, project, sceneIds);
    if (!result.changed) return false;
    writeField({ ...field, decisions: result.decisions });
    getSession()?.review?.decisions.synchronize(result.decisions).catch(report);
    return true;
  }

  function textChanged(sceneId) {
    try { bindAmbiguousDecisionsAfterTextChange(typeof sceneId === 'string' ? [sceneId] : []); }
    catch (error) { report(error); }
    invalidate();
    const session = getSession();
    session?.places.invalidateStates();
    session?.comparison?.invalidate();
    session?.overview.markStale();
    session?.words.markStale();
    session?.ngrams.markStale();
    session?.alternatives.noteChange();
  }

  return {
    directory,
    bindAmbiguousDecisionsAfterTextChange,
    textChanged,
    invalidate,
  };
}
