import { stableHash } from './model.mjs';

export function createIgnoreState() {
  return { once: [], scenes: {}, projects: {}, disabledRuleIds: [] };
}

export function issueIgnoreKey(issue) {
  return stableHash(
    [
      issue?.ruleId ?? '',
      issue?.startOffset ?? '',
      issue?.endOffset ?? '',
      issue?.expected ?? '',
      issue?.contextBefore ?? '',
      issue?.contextAfter ?? '',
    ].join('\u001f')
  );
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter((value) => typeof value === 'string'))];
}

/** Return an updated immutable ignore state. Supported scopes: once, scene, project, rule. */
export function ignoreIssue(
  state,
  issue,
  { scope = 'once', sceneId = issue?.sceneId, projectId = issue?.projectId } = {}
) {
  const current = {
    ...createIgnoreState(),
    ...(state && typeof state === 'object' ? state : {}),
    scenes: { ...(state?.scenes ?? {}) },
    projects: { ...(state?.projects ?? {}) },
    once: unique(state?.once),
    disabledRuleIds: unique(state?.disabledRuleIds),
  };
  if (!issue || typeof issue.ruleId !== 'string') return current;
  if (scope === 'once') current.once = unique([...current.once, issue.id].filter(Boolean));
  else if (scope === 'scene' && typeof sceneId === 'string' && sceneId) {
    current.scenes[sceneId] = unique([...(current.scenes[sceneId] ?? []), issueIgnoreKey(issue)]);
  } else if (scope === 'project' && typeof projectId === 'string' && projectId) {
    current.projects[projectId] = unique([...(current.projects[projectId] ?? []), issueIgnoreKey(issue)]);
  } else if (scope === 'rule') current.disabledRuleIds = unique([...current.disabledRuleIds, issue.ruleId]);
  else throw new TypeError(`Invalid ignore scope: ${String(scope)}`);
  return current;
}

export function consumeIgnoreOnce(state, issue) {
  const current = { ...createIgnoreState(), ...(state ?? {}) };
  current.once = unique(state?.once).filter((id) => id !== issue?.id);
  current.scenes = { ...(state?.scenes ?? {}) };
  current.projects = { ...(state?.projects ?? {}) };
  current.disabledRuleIds = unique(state?.disabledRuleIds);
  return current;
}

function persistedIgnoreMatches(issue, entry, { sceneId, projectId } = {}) {
  if (!entry || typeof entry !== 'object' || entry.ruleId !== issue.ruleId) return false;
  if (typeof entry.expected === 'string' && entry.expected !== issue.expected) return false;
  if (typeof entry.contextBefore === 'string' && !issue.contextBefore.endsWith(entry.contextBefore)) return false;
  if (typeof entry.contextAfter === 'string' && !issue.contextAfter.startsWith(entry.contextAfter)) return false;
  if (entry.scope === 'scene' && entry.sceneId !== sceneId) return false;
  if (entry.scope === 'project' && entry.projectId && entry.projectId !== projectId) return false;
  return entry.scope === 'scene' || entry.scope === 'project';
}

/** Apply transient, scene, project, disabled-rule, and persisted Draftbound ignores. */
export function filterIgnoredIssues(
  issues,
  { state = createIgnoreState(), sceneId = null, projectId = null, ignoredIssues = [], ignoreOnce = [] } = {}
) {
  const once = new Set([...unique(state?.once), ...unique(ignoreOnce)]);
  const disabled = new Set(unique(state?.disabledRuleIds));
  const sceneKeys = new Set(unique(state?.scenes?.[sceneId]));
  const projectKeys = new Set(unique(state?.projects?.[projectId]));
  const persisted = Array.isArray(ignoredIssues) ? ignoredIssues : [];
  return (Array.isArray(issues) ? issues : []).filter((issue) => {
    if (once.has(issue.id) || disabled.has(issue.ruleId)) return false;
    const key = issueIgnoreKey(issue);
    if (sceneKeys.has(key) || projectKeys.has(key)) return false;
    return !persisted.some((entry) => persistedIgnoreMatches(issue, entry, { sceneId, projectId }));
  });
}
