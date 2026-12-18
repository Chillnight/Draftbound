import { normalizeLanguage } from './lexicons.mjs';

export const ENGINE_VERSION = '0.3.2';
export const AUTO_FIX_SAFETY = Object.freeze({
  SAFE: 'SAFE',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  NO_AUTOFIX: 'NO_AUTOFIX',
});
export const ISSUE_CATEGORIES = Object.freeze([
  'SPELLING',
  'GRAMMAR',
  'ORTHOGRAPHY',
  'PUNCTUATION',
  'TYPOGRAPHY',
  'STYLE',
  'FICTION_STYLE',
  'CONSISTENCY',
]);

// Option A (G81 contract v2 experiment): on-demand suggestion mode.
// Only the live inline caller (checkScope 'inline', not legacy) runs in the on-demand mode. The host derives it (desktop/language-utility.mjs) and hands it
// to the engine as `suggestionMode`. Every other value, or none, is the eager mode: the contract of before, with the replacement lists in the answer.
// In the on-demand mode a spelling finding whose list the engine did not calculate carries `replacementState: 'pending'` next to an empty `replacements`
// array. The field is additive and optional: a consumer that does not know it must never show the empty list as a complete one; the list comes from the
// suggestion request (operation 'suggest'). Kept in this module because model.mjs is already part of the browser delivery (server.mjs).
export const SUGGESTION_MODE_EAGER = 'eager';
export const SUGGESTION_MODE_ON_DEMAND = 'on-demand';
export const REPLACEMENT_STATE_PENDING = 'pending';

/** Fail-closed: only the exact value selects the on-demand mode. */
export function normalizeSuggestionMode(value) {
  return value === SUGGESTION_MODE_ON_DEMAND ? SUGGESTION_MODE_ON_DEMAND : SUGGESTION_MODE_EAGER;
}

/** The finding is a spelling finding whose replacement list has not been calculated (open, not "empty"). */
export function hasPendingReplacements(issue) {
  return issue?.replacementState === REPLACEMENT_STATE_PENDING;
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value instanceof Set) return stableStringify([...value].sort());
  if (value instanceof Map)
    return stableStringify([...value.entries()].sort(([a], [b]) => String(a).localeCompare(String(b))));
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
}

/** Stable bounded fingerprint for issue IDs and cache keys. It hashes UTF-16 units consistently in Node and browsers. */
export function stableHash(value) {
  const input = typeof value === 'string' ? value : stableStringify(value);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  let c = 0x85ebca6b;
  let d = 0xc2b2ae35;
  for (let index = 0; index < input.length; index++) {
    const unit = input.charCodeAt(index);
    a = Math.imul(a ^ unit, 0x01000193);
    b = Math.imul(b ^ (unit + index), 0x27d4eb2d);
    c = Math.imul(c ^ (unit + (index >>> 1)), 0x165667b1);
    d = Math.imul(d ^ (unit ^ index), 0x9e3779b1);
  }
  return [a, b, c, d].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

function normalizeSafety(raw) {
  if (Object.values(AUTO_FIX_SAFETY).includes(raw)) return raw;
  if (raw === true) return AUTO_FIX_SAFETY.SAFE;
  return AUTO_FIX_SAFETY.NO_AUTOFIX;
}

function normalizeReplacements(replacements) {
  const values = Array.isArray(replacements) ? replacements : replacements == null ? [] : [replacements];
  const seen = new Set();
  const result = [];
  for (const item of values) {
    const value = typeof item === 'string' ? item : item?.value;
    if (typeof value !== 'string' || value.length > 500 || seen.has(value)) continue;
    seen.add(value);
    result.push({ value });
    if (result.length >= 10) break;
  }
  return result;
}

export function createUnifiedIssue(raw, { text, language, sceneId = null, revision = null, projectId = null } = {}) {
  const normalizedLanguage = normalizeLanguage(language ?? raw.language ?? 'de-AT');
  const startOffset = Number.isInteger(raw.startOffset) ? raw.startOffset : 0;
  const endOffset = Number.isInteger(raw.endOffset) ? raw.endOffset : startOffset;
  const safeStart = Math.max(0, Math.min(String(text ?? '').length, startOffset));
  const safeEnd = Math.max(safeStart, Math.min(String(text ?? '').length, endOffset));
  const excerpt = String(text ?? '').slice(safeStart, safeEnd);
  const ruleId = String(raw.ruleId ?? 'DB-UNKNOWN').slice(0, 120);
  const provider = String(raw.provider ?? 'draftbound').slice(0, 40);
  const safety = normalizeSafety(raw.autoFixSafety ?? raw.safety ?? raw.isAutoFixSafe);
  const message = String(raw.message ?? 'Language finding').slice(0, 500);
  const shortMessage = String(raw.shortMessage ?? message).slice(0, 160);
  const idSeed = [sceneId ?? '', ruleId, provider, safeStart, safeEnd, excerpt, raw.idSeed ?? ''].join('\u001f');
  const issue = {
    id: `dbi_${stableHash(idSeed)}`,
    ruleId,
    provider,
    category: ISSUE_CATEGORIES.includes(raw.category) ? raw.category : 'STYLE',
    severity: ['error', 'warning', 'suggestion', 'info'].includes(raw.severity) ? raw.severity : 'suggestion',
    message,
    shortMessage,
    startOffset: safeStart,
    endOffset: safeEnd,
    replacements: normalizeReplacements(raw.replacements),
    language: normalizedLanguage,
    confidence: Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.5,
    source: String(raw.source ?? provider).slice(0, 120),
    safety,
    autoFixSafety: safety,
    isAutoFixSafe: safety === AUTO_FIX_SAFETY.SAFE,
    canIgnore: raw.canIgnore !== false,
    canDisableRule: raw.canDisableRule !== false,
    documentationId: String(raw.documentationId ?? ruleId).slice(0, 160),
    sceneId,
    revision,
    projectId,
    expected: excerpt,
    // A missing punctuation mark is reported on a non-empty anchor word (replacement "word,"). The true error
    // position is kept for diagnostics/deduplication; it never replaces the anchor-based apply contract.
    insertion:
      raw.insertion &&
      Number.isInteger(raw.insertion.offset) &&
      raw.insertion.offset >= safeStart &&
      raw.insertion.offset <= safeEnd &&
      [',', ';', ':'].includes(raw.insertion.text)
        ? { offset: raw.insertion.offset, text: raw.insertion.text }
        : null,
    contextBefore: String(text ?? '').slice(Math.max(0, safeStart - 24), safeStart),
    contextAfter: String(text ?? '').slice(safeEnd, Math.min(String(text ?? '').length, safeEnd + 24)),
  };
  return issue;
}
