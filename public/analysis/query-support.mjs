// Helpers shared by the view models: a request sequence that lets only the newest answer through, and readers for the
// replies of the analysis client (a page, a statistic, or a status). Pure functions and one small class; no DOM.

/**
 * Only the newest request of a kind may change a view model. An answer to an older request is dropped, so a slow answer
 * never overwrites a newer state (M1 rule, architecture 7.1).
 */
export class RequestSequence {
  #latest = 0;

  /** Starts a request and returns its token. */
  begin() {
    this.#latest += 1;
    return this.#latest;
  }

  /** @param {number} token @returns {boolean} true while no newer request has started */
  isCurrent(token) {
    return token === this.#latest;
  }

  /** Drops every answer that is still on its way. */
  cancel() {
    this.#latest += 1;
  }
}

/** Does a reply carry a page of items (`analysis:list`, `analysis:occurrences`)? */
export const isPageReply = (reply) => Array.isArray(reply?.items);

/** Does a reply carry a statistic (`analysis:metric`)? */
export const isStatisticReply = (reply) => typeof reply?.metricId === 'string';

/** Does a reply carry the status of the scope (`analysis:status`)? */
export const isStatusReply = (reply) => reply?.revisions !== undefined;

/**
 * Status and reason of any reply, whatever its kind. A reply without a status counts as `current`.
 * @param {any} reply
 * @returns {{status: string, reason: string|undefined}}
 */
export function replyStatus(reply) {
  return { status: typeof reply?.status === 'string' ? reply.status : 'current', reason: reply?.reason };
}

/** Message keys for the reasons the analysis reports (the view shows the translated text). */
export const REASON_KEYS = Object.freeze({
  'distribution.missing': 'distribution.missing',
  'worker-lost': 'reason.worker-lost',
  closed: 'reason.closed',
  invalid: 'reason.invalid',
  'open-refused': 'reason.open-refused',
  'sync-failed': 'reason.sync-failed',
  'budget-limited': 'reason.budget-limited',
  'corrupt-index': 'reason.corrupt-index',
  language: 'reason.language',
  'lemma-unavailable': 'reason.lemma-unavailable',
  'readings-limit': 'reason.readings-limit',
  'readings-loading': 'reason.readings-loading',
  'readings-pending': 'reason.readings-pending',
  'verb-forms-unavailable': 'reason.verb-forms-unavailable',
  'filter-pos': 'reason.filter-pos',
  'empty-scope': 'reason.empty-scope',
  busy: 'reason.busy',
  refused: 'reason.refused',
  lost: 'reason.lost',
  'send-failed': 'reason.send-failed',
  superseded: 'reason.superseded',
  'older-version': 'reason.older-version',
});

/**
 * Reason key for a reason string, with a fallback for unknown reasons.
 * @param {string|undefined} reason
 */
export const reasonKey = (reason) => REASON_KEYS[reason] ?? 'reason.unknown';

/** Short form of a revision for display (the first eight hex digits). */
export const shortRevision = (revision) => (typeof revision === 'string' ? revision.slice(0, 8) : '');
