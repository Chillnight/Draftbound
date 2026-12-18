// The panel's access to its project field `authorAnalysis` and the text of its errors (split out of the controller).
// `safeField` reads the validated field (an invalid field is reported and read as the defaults, so no job starts for it);
// Writes validate both the current raw field and its replacement, so display defaults can never overwrite invalid data.
// `storeField` hands the change to the app with the hint for this field only (review A2). The review session
// of an open panel uses `createBoundFieldAccess` instead: its saves belong to the project object it was made for and are
// never written into another project (review H6, N1). `errorText` turns the error codes of the decision store into a
// sentence instead of showing the raw code.

import { analysisText } from './analysis-i18n.mjs';
import { readAuthorAnalysis } from './panel-settings.mjs';

/** The code of the error for a save that belongs to a project that is no longer the open one. */
export const PROJECT_CHANGED = 'E_PROJECT_CHANGED';

/**
 * @param {unknown} error
 * @param {'de'|'en'} language
 * @returns {string} a sentence for the user; other errors keep their own message
 */
export function errorText(error, language) {
  const message = error instanceof Error ? error.message : String(error);
  if (message === PROJECT_CHANGED) return analysisText('error.project.changed', language);
  const match = /^E_DECISION_INVALID:([\w.]+)$/u.exec(message);
  if (!match) return message;
  return analysisText(match[1] === 'limit' ? 'error.decision.limit' : 'error.decision', language, { field: match[1] });
}

/** The validated field of a project; an invalid one is reported and read as the defaults. */
function readField(getProject, report) {
  try {
    return readAuthorAnalysis(getProject());
  } catch (error) {
    report(error);
    return readAuthorAnalysis(undefined);
  }
}

/**
 * @param {{getProject:()=>object|undefined, markChanged:Function}} deps
 * @param {(error:unknown)=>void} report
 */
export function createFieldAccess(deps, report) {
  return {
    safeField() {
      return readField(() => deps.getProject(), report);
    },
    storeField(next) {
      const project = deps.getProject();
      if (!project) return;
      readAuthorAnalysis(project);
      readAuthorAnalysis({ authorAnalysis: next });
      project.authorAnalysis = next;
      deps.markChanged('author-analysis', undefined, { keys: ['core:authorAnalysis'] });
    },
  };
}

/**
 * The access of one review session. The identity of the project object is taken when the session is made, not when a save
 * happens: a save that comes after the project was replaced (the retry of a failed save, the flush on disposal) is refused
 * with `E_PROJECT_CHANGED`. The decision store reports that and drops its list, so the new project is never touched.
 * @param {{getProject:()=>object|undefined, markChanged:Function}} deps
 * @param {object|undefined} project the project object the session is made for
 * @param {(error:unknown)=>void} report
 */
export function createBoundFieldAccess(deps, project, report) {
  return {
    readField: () => readField(() => project, report),
    writeField(next) {
      if (!project || deps.getProject() !== project) throw new Error(PROJECT_CHANGED);
      readAuthorAnalysis(project);
      readAuthorAnalysis({ authorAnalysis: next });
      project.authorAnalysis = next;
      deps.markChanged('author-analysis', undefined, { keys: ['core:authorAnalysis'] });
    },
  };
}
