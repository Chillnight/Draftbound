// Measuring net: normalised finding lists and their comparison. Pure functions, no input or output.
// A finding is { ruleId, start, end, kind, certainty, category, provider, suggestions, editSafety, safety, autoFixSafety, isAutoFixSafe, canApply,
// safeAutoApply, confidence } with UTF-16 scene positions (client-session.mjs). The fields from editSafety on say how safely the editor may apply
// the correction; a change in one of them is a change the user can feel (a finding that becomes applicable without confirmation).
// Not part of the normal form: message texts (message, shortMessage, explanation). They are wording, not verdict, they repeat words of the checked
// text, and a wording change would bury the verdict changes the net is built to show. ruleVersion, canIgnore and insertion are not compared either.
import { createHash } from 'node:crypto';

/** Identity of a finding inside one text: the rule and the marked place. */
export const findingKey = (finding) => `${finding.ruleId}\u0000${finding.start}\u0000${finding.end}`;
/** The verdict a user sees for that place: rule, span, kind and certainty. */
export const verdictKey = (finding) => `${findingKey(finding)}\u0000${finding.kind}\u0000${finding.certainty ?? ''}`;

/** Fields the correction safety consists of (same names as in the product's issue). */
export const SAFETY_FIELDS = Object.freeze(['safety', 'autoFixSafety', 'isAutoFixSafe', 'canApply', 'safeAutoApply', 'confidence', 'editSafety']);
export const COMPARED_FIELDS = Object.freeze(['kind', 'certainty', 'category', 'provider', 'suggestions', ...SAFETY_FIELDS]);
const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]) : a === b);

/** Digest of a suggestion list. With a salt that only lives in the memory of one run the digest says "equal or not" and nothing else. */
export function suggestionsDigest(suggestions, salt = '') {
  return createHash('sha256')
    .update(salt, 'utf8')
    .update(JSON.stringify(suggestions ?? []), 'utf8')
    .digest('hex')
    .slice(0, 32);
}

/**
 * The finding without any string that is derived from the checked text: the suggestion list becomes a digest. Used for private corpora and
 * counts-only runs, where nothing derived from a word of the corpus may reach a file.
 */
export function withoutText(finding, salt) {
  const { suggestions, ...rest } = finding;
  return { ...rest, suggestionsDigest: suggestionsDigest(suggestions, salt) };
}

/** The value two findings are compared by for one field; suggestion lists compare by digest as soon as one side holds only the digest. */
function comparable(finding, other, field) {
  if (field === 'suggestions' && (finding.suggestionsDigest !== undefined || other.suggestionsDigest !== undefined))
    return finding.suggestionsDigest ?? null;
  return finding[field] ?? null;
}
const differingFields = (prior, finding) => COMPARED_FIELDS.filter((field) => !same(comparable(prior, finding, field), comparable(finding, prior, field)));
/** Fixed order of the findings that share one key, so that the n-th of the one list meets the n-th of the other. */
const fieldOrder = (finding) => JSON.stringify(COMPARED_FIELDS.map((field) => (field === 'suggestions' ? (finding.suggestionsDigest ?? finding.suggestions ?? null) : (finding[field] ?? null))));

export function sortFindings(findings) {
  return [...findings].sort(
    (a, b) => a.start - b.start || a.end - b.end || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0)
  );
}

function groupByKey(findings, keyOf) {
  const groups = new Map();
  for (const finding of findings) {
    const key = keyOf(finding);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(finding);
  }
  return groups;
}

/**
 * Findings of `list` that `other` does not hold, counted: a key that `list` holds three times and `other` once gives two rows. A rule that starts
 * to report the same finding twice is a difference, not the same list.
 */
export function surplus(list, other, keyOf = findingKey) {
  const counts = new Map();
  for (const finding of other) counts.set(keyOf(finding), (counts.get(keyOf(finding)) ?? 0) + 1);
  return list.filter((finding) => {
    const left = counts.get(keyOf(finding)) ?? 0;
    if (left > 0) counts.set(keyOf(finding), left - 1);
    return left === 0;
  });
}

/**
 * Compares two finding lists of the same text. Findings with the same key are paired in a fixed order; what one list holds more often than the
 * other counts as added or removed.
 * @returns {{added: object[], removed: object[], changed: {before: object, after: object, fields: string[]}[]}}
 */
export function diffFindings(before, after) {
  const old = groupByKey(before, findingKey);
  const now = groupByKey(after, findingKey);
  const added = [];
  const removed = [];
  const changed = [];
  const order = (a, b) => (fieldOrder(a) < fieldOrder(b) ? -1 : fieldOrder(a) > fieldOrder(b) ? 1 : 0);
  for (const [key, list] of now) {
    const prior = old.get(key) ?? [];
    if (prior.length === 1 && list.length === 1) {
      const fields = differingFields(prior[0], list[0]);
      if (fields.length) changed.push({ before: prior[0], after: list[0], fields });
      continue;
    }
    // Several findings on one key: equal ones cancel first, the rest is paired in a fixed order.
    const restOld = surplus(prior, list, fieldOrder).sort(order);
    const restNew = surplus(list, prior, fieldOrder).sort(order);
    const pairs = Math.min(restOld.length, restNew.length);
    for (let index = 0; index < pairs; index++)
      changed.push({ before: restOld[index], after: restNew[index], fields: differingFields(restOld[index], restNew[index]) });
    added.push(...restNew.slice(pairs));
    removed.push(...restOld.slice(pairs));
  }
  for (const [key, list] of old) if (!now.has(key)) removed.push(...list);
  return { added: sortFindings(added), removed: sortFindings(removed), changed };
}

/** Marks of the F7 summary that say the list is not the whole truth (cut, scenes left out, total only a lower bound). */
export const SUMMARY_FLAGS = Object.freeze(['truncated', 'omittedIssues', 'skippedScenes', 'lowerBound']);
/** @returns {string[]} the summary marks that differ between two runs of the same text */
export function diffSummaryFlags(before, after) {
  return SUMMARY_FLAGS.filter((flag) => (before?.[flag] ?? null) !== (after?.[flag] ?? null));
}

/** Adds `amount` to counts[key]; returns counts (keys are sorted when the object is written). */
export function tally(counts, key, amount = 1) {
  counts[key] = (counts[key] ?? 0) + amount;
  return counts;
}

/** Object with sorted keys (recursively), so that JSON output does not depend on insertion order. */
export function sortedObject(value) {
  if (Array.isArray(value)) return value.map(sortedObject);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedObject(value[key])])
  );
}

/** The text of a finding entry for the tester: the marked place and a short context. Never used with counts-only output. */
export function excerptOf(text, finding, margin = 60) {
  return {
    marked: text.slice(finding.start, finding.end),
    context: text.slice(Math.max(0, finding.start - margin), Math.min(text.length, finding.end + margin)),
  };
}
