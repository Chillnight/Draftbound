// This small browser-safe module mirrors the engine's existing issue cap without importing the engine graph.
export const MAX_STYLE_OMITTED_ISSUES = 2_000;
// W6-Stressfix F4: mirror of the engine cap language-engine/engine.mjs MAX_ISSUES_PER_CHECK (the F4 lower-bound test keeps them equal).
export const ENGINE_MAX_ISSUES_PER_CHECK = 2_000;

export function sanitizeStyleIssueTransport(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.truncated !== 'boolean' ||
    !Number.isSafeInteger(value.omittedIssues) ||
    value.omittedIssues < 0 ||
    value.omittedIssues > MAX_STYLE_OMITTED_ISSUES
  )
    return undefined;
  return { truncated: value.truncated, omittedIssues: value.omittedIssues };
}
