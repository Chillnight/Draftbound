import { MAX_ISSUES_PER_CHECK } from '../language-engine/index.mjs';
import { sanitizeStyleIssueTransport } from '../language-engine/style-transport.mjs';
export { sanitizeStyleIssueTransport } from '../language-engine/style-transport.mjs';

export const MAX_STYLE_RESPONSE_BYTES = 4_000_000;
export const MAX_STYLE_EXPECTED_UNITS = 1_024;
const STYLE_EXPECTED_TRUNCATION_MARKER = '…[excerpt truncated for transport]…';

function boundedStyleIssue(issue) {
  if (typeof issue.expected !== 'string' || issue.expected.length <= MAX_STYLE_EXPECTED_UNITS) return issue;
  const remaining = MAX_STYLE_EXPECTED_UNITS - STYLE_EXPECTED_TRUNCATION_MARKER.length;
  const prefixLength = Math.ceil(remaining / 2),
    suffixLength = remaining - prefixLength;
  return {
    ...issue,
    expected:
      issue.expected.slice(0, prefixLength) +
      STYLE_EXPECTED_TRUNCATION_MARKER +
      issue.expected.slice(issue.expected.length - suffixLength),
    expectedTransportTruncated: true,
    expectedTransportLength: issue.expected.length,
  };
}

/** Bounds only STYLE transport excerpts and tail findings; sceneIssueToReview rebuilds expected from validated scene text. */
export function boundStyleResponse(result) {
  const { nameHints: _nameHints, ...styleResult } = result;
  if (
    styleResult.providerStatus &&
    typeof styleResult.providerStatus === 'object' &&
    !Array.isArray(styleResult.providerStatus)
  ) {
    styleResult.providerStatus = { ...styleResult.providerStatus };
    delete styleResult.providerStatus.nameConsistency;
  }
  const sourceIssues = Array.isArray(result.issues) ? result.issues : [];
  const candidates = sourceIssues.slice(0, MAX_ISSUES_PER_CHECK).map(boundedStyleIssue);
  const serialized = candidates.map((issue) => JSON.stringify(issue));
  const serializedBytes = serialized.map((value) => Buffer.byteLength(value, 'utf8'));
  const base = { ...styleResult, issues: [] };
  const baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8');
  const allIssueBytes = serializedBytes.reduce((sum, size) => sum + size, 0) + Math.max(0, serializedBytes.length - 1);
  if (sourceIssues.length === candidates.length && baseBytes + allIssueBytes <= MAX_STYLE_RESPONSE_BYTES)
    return { ...styleResult, issues: candidates };

  const boundedBase = {
    ...styleResult,
    issues: [],
    issueTransport: {
      truncated: true,
      omittedIssues: MAX_ISSUES_PER_CHECK,
      responseByteLimit: MAX_STYLE_RESPONSE_BYTES,
    },
  };
  let usedBytes = Buffer.byteLength(JSON.stringify(boundedBase), 'utf8'),
    retained = 0;
  for (const size of serializedBytes) {
    const next = usedBytes + size + (retained ? 1 : 0);
    if (next > MAX_STYLE_RESPONSE_BYTES) break;
    usedBytes = next;
    retained++;
  }
  const omittedIssues = sourceIssues.length - retained,
    issues = candidates.slice(0, retained),
    counts = {};
  for (const issue of issues) counts[issue.category] = (counts[issue.category] ?? 0) + 1;
  return {
    ...styleResult,
    issues,
    counts,
    issueTransport: { truncated: omittedIssues > 0, omittedIssues, responseByteLimit: MAX_STYLE_RESPONSE_BYTES },
  };
}
