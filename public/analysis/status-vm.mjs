// Status line of the panel: `aktuell`, `wird aktualisiert`, `veraltet (Revision x)`, `unvollständig (n Szenen)` and the
// states that switch the analysis off or stop it. It names the scope and the filters in use, so every number on the
// panel can be read against what was counted (EX-UI05, A-02). Pure: the host passes the service status and the
// `analysis:status` reply; nothing is counted here.

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { REASON_KEYS, reasonKey, shortRevision } from './query-support.mjs';

const KNOWN_REASONS = new Set(Object.values(REASON_KEYS));
const SPEAKER_REASONS = new Map([
  ['not-indexed', 'dialogs.notIndexed'],
  ['distribution', 'voices.reason.distribution'],
  ['too-many', 'voices.reason.too-many'],
  ['scene-changed', 'voices.reason.scene-changed'],
  ['indexing', 'voices.reason.indexing'],
]);
const localizedReason = (reason) =>
  KNOWN_REASONS.has(reason) ? reason : (SPEAKER_REASONS.get(reason) ?? reasonKey(reason));

/**
 * Precedence of the states (first match wins): disabled, closed, unavailable, updating, empty, unsupported, partial, stale,
 * current. A stale figure is only shown when nothing is being recomputed.
 */

/**
 * @typedef {Object} StatusInput
 * @property {{state:string, reason?:string, progress?:{done:number,total:number}}} service the status of the service
 * @property {{status?:string, revision?:string, scenes?:{total:number, indexed:number, pending:number, limited:number}}} [reply]
 *   the latest `analysis:status` reply of this scope
 * @property {Array<string|{status:string, reason?:string, revision?:string}>} [resultStates] visible query outcomes
 * @property {string} [unsupported] a reason text when the language does not support the figures
 * @property {{scope:object, filters:object, settings?:object}} [context] scope and filters in use
 */

/**
 * The state the panel shows, with the values its text needs.
 * @param {StatusInput} input
 * @returns {{state:string, reason?:string, revision?:string, count?:number, progress?:{done:number,total:number}}}
 */
export function statusOf(input) {
  const service = input.service ?? { state: 'closed' };
  const reply = input.reply;
  if (service.state === 'disabled') return { state: 'disabled' };
  if (service.state === 'closed') return { state: 'closed' };
  if (service.state === 'unavailable') return { state: 'unavailable', reason: reasonKey(service.reason) };
  // The service could not deliver its changes: answers are not trusted until the panel asks again (retry).
  if (service.state === 'stale') return { state: 'serviceStale', reason: reasonKey(service.reason), retry: true };
  const outcomes = (input.resultStates ?? []).map((item) => (typeof item === 'string' ? { status: item } : item));
  if (reply) outcomes.push(reply);
  const find = (status) => outcomes.find((item) => item.status === status);
  const failed = outcomes.find(
    (item) => item.status === 'unavailable' && localizedReason(item.reason) !== 'reason.empty-scope'
  );
  if (failed) return { state: 'unavailable', reason: localizedReason(failed.reason) };
  if (service.state === 'updating' || find('updating')) {
    return { state: 'updating', progress: service.progress, revision: shortRevision(reply?.revision) };
  }
  if (input.empty || find('unavailable')) return { state: 'empty' };
  const unsupported = find('unsupported');
  if (unsupported || input.unsupported)
    return { state: 'unsupported', reason: localizedReason(unsupported?.reason ?? input.unsupported) };
  const count = reply?.scenes?.limited ?? 0;
  const partial = find('partial');
  if (count > 0 || partial) {
    return {
      state: 'partial',
      count,
      reason: localizedReason(partial?.reason),
      revision: shortRevision(reply?.revision),
    };
  }
  const stale = find('stale');
  if (stale) return { state: 'stale', revision: shortRevision(stale.revision ?? reply?.revision), retry: true };
  return { state: 'current', revision: shortRevision(reply?.revision) };
}

/**
 * Text of a status for the line, in the given language.
 * @param {ReturnType<typeof statusOf>} status
 * @param {'de'|'en'} language
 */
export function statusTextOf(status, language) {
  switch (status.state) {
    case 'disabled':
      return analysisText('status.disabled', language);
    case 'closed':
      return analysisText('status.closed', language);
    case 'unavailable':
      return analysisText('status.unavailable', language, {
        reason: analysisText(status.reason ?? 'reason.unknown', language),
      });
    case 'serviceStale':
      return analysisText('status.serviceStale', language, {
        reason: analysisText(status.reason ?? 'reason.unknown', language),
      });
    case 'empty':
      return analysisText('status.empty', language);
    case 'updating':
      return status.progress && status.progress.total > 0
        ? analysisText('status.updatingProgress', language, {
            done: formatNumber(status.progress.done, language),
            total: formatNumber(status.progress.total, language),
          })
        : analysisText('status.updating', language);
    case 'partial': {
      const label =
        status.count > 0
          ? analysisText('status.partial', language, { count: formatNumber(status.count, language) })
          : analysisText('status.partialUnknown', language);
      return status.reason && status.reason !== 'reason.unknown'
        ? label + ' · ' + analysisText(status.reason, language)
        : label;
    }
    case 'stale':
      return analysisText('status.stale', language, { revision: status.revision || '–' });
    case 'unsupported':
      if (status.reason && !['reason.unknown', 'reason.language'].includes(status.reason)) {
        return analysisText('status.unavailable', language, { reason: analysisText(status.reason, language) });
      }
      return analysisText('status.unsupported', language);
    default:
      return analysisText('status.current', language);
  }
}

/**
 * Names of the scope and the filters in use, e.g. `Projekt · nur Rede · ohne Funktionswörter`.
 * @param {{scope:object, filters:object, scopeName?:string, speakerName?:string, showInclusion?:boolean}} context
 * @param {'de'|'en'} language
 */
export function describeContext(context, language) {
  const scope = context.scope ?? { kind: 'project' };
  const kindText =
    scope.kind === 'scene'
      ? analysisText('scope.scene', language)
      : scope.kind === 'chapter'
        ? analysisText('scope.chapter', language)
        : analysisText('scope.project', language);
  // The chapter or scene in use is named after the scope kind; the names come from the directory (review A6).
  const scopeText = context.scopeName ? `${kindText} „${context.scopeName}“` : kindText;
  const filters = context.filters ?? {};
  const parts = [];
  if (filters.dialog === 'speech') parts.push(analysisText('words.dialogSpeech', language));
  if (filters.dialog === 'narration') parts.push(analysisText('words.dialogNarration', language));
  if (context.speakerName) parts.push(analysisText('words.speaker.active', language, { name: context.speakerName }));
  if (filters.minLength > 1) parts.push(analysisText('work.minLength', language, { length: filters.minLength }));
  if (filters.pos?.length) parts.push(...filters.pos.map((pos) => analysisText(`words.pos.${pos}`, language)));
  if (filters.excludeFunctionWords) parts.push(analysisText('words.excludeFunctionWords', language));
  if (filters.excludeArticleConjunctions) parts.push(analysisText('work.narrow', language));
  if (filters.excludeProjectWords) parts.push(analysisText('words.excludeProjectWords', language));
  if (filters.manuscriptOnly) parts.push(analysisText('words.manuscriptOnly', language));
  else if (context.showInclusion) parts.push(analysisText('work.includeExcluded', language));
  return {
    scope: analysisText('status.scope', language, { scope: scopeText }),
    filters:
      parts.length > 0
        ? analysisText('status.filters', language, { filters: parts.join(' · ') })
        : analysisText('status.noFilters', language),
  };
}
