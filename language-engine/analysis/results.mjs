// Builders for the result objects of the contract (StatisticResult, Page, responses) and the opaque paging cursor.
// Results contain numbers, word forms and anchors only; never a clock value and never more text than a quote.

import { CONTRACT_VERSION, LIMITS } from './contracts.mjs';
import { stableHash } from './hash.mjs';

/**
 * Cursor = `<epoch>.<revision>.<offset>.<request hash>`. It carries the revision and the epoch, so a cursor from an
 * earlier state is detected and answered with status 'stale' (architecture 3.5).
 */
export const encodeCursor = (epoch, revision, offset, requestKey) =>
  `${epoch}.${revision}.${offset}.${stableHash(requestKey).slice(0, 8)}`;

/** @param {string} cursor a cursor accepted by the protocol check @returns {{epoch:number, revision:string, offset:number, hash:string}} */
export function decodeCursor(cursor) {
  const [epoch, revision, offset, hash] = cursor.split('.');
  return { epoch: Number(epoch), revision, offset: Number(offset), hash };
}

/** Does a decoded cursor belong to this state and this request? */
export const cursorMatches = (decoded, epoch, revision, requestKey) =>
  decoded.epoch === epoch && decoded.revision === revision && decoded.hash === stableHash(requestKey).slice(0, 8);

/** @returns {import('./contracts.mjs').StatisticResult} */
export function statisticResult({ epoch, revision, strategy, scope, outcome, status = 'current', reason, progress }) {
  const result = {
    epoch,
    revision,
    metricId: strategy.id,
    definitionVersion: strategy.definitionVersion,
    scope,
    value: status === 'current' || status === 'partial' ? (outcome?.value ?? null) : null,
    unit: strategy.unit,
    status,
    source: 'rules',
    confidenceKind: 'count',
    kind: 'descriptive_statistic',
  };
  if (reason) result.reason = reason;
  if (progress) result.progress = progress;
  if (outcome && (status === 'current' || status === 'partial')) {
    for (const key of [
      'numerator',
      'denominator',
      'sampleSize',
      'classifiedCount',
      'unclassifiedCount',
      'perScene',
      'firstOccurrence',
    ])
      if (outcome[key] !== undefined) result[key] = outcome[key];
    if (outcome.occurrences) {
      const reachable = Math.min(outcome.occurrences.total, LIMITS.reachable);
      result.occurrences = {
        total: outcome.occurrences.total,
        reachable,
        truncated: outcome.occurrences.total > reachable,
      };
    }
  }
  return result;
}

/** A statistic that could not be computed: the status and its reason replace the number (EX-G03). */
export function missingStatistic({
  epoch,
  revision,
  metricId,
  definitionVersion = 'n/a',
  unit = '',
  scope,
  status,
  reason,
  progress,
}) {
  return statisticResult({
    epoch,
    revision,
    strategy: { id: metricId, definitionVersion, unit },
    scope,
    outcome: null,
    status,
    reason,
    progress,
  });
}

/** @returns {import('./contracts.mjs').Page} */
export function pageResult({
  epoch,
  revision,
  items = [],
  total = 0,
  reachable = 0,
  truncated = false,
  nextCursor,
  status = 'current',
  reason,
  progress,
  meta,
}) {
  const page = { epoch, revision, items, total, reachable, truncated, status };
  if (nextCursor) page.nextCursor = nextCursor;
  if (reason) page.reason = reason;
  if (progress) page.progress = progress;
  if (meta) page.meta = meta;
  return page;
}

/** @returns {import('./contracts.mjs').AnalysisResponse} */
export const response = ({ epoch, status, reason, revision, progress, result }) => ({
  contract: CONTRACT_VERSION,
  status,
  ...(reason ? { reason } : {}),
  epoch,
  ...(revision ? { revision } : {}),
  ...(progress ? { progress } : {}),
  ...(result ? { result } : {}),
});
