/** The project-local master setting for live and document spelling checks. Missing data keeps the historical default on. */
export function isProjectSpellingEnabled(project) {
  return project?.languageSettings?.spelling !== false;
}

/** Updates only the current project's spelling master and preserves every other language setting. */
export function setProjectSpellingEnabled(project, enabled) {
  if (!project || typeof enabled !== 'boolean') return false;
  project.languageSettings ??= {};
  project.languageSettings.spelling = enabled;
  return true;
}
