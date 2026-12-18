// The common checks of a question about clusters or hints: language, filters, revision, empty scope, scenes still being
// indexed. Returns a finished page to send, or the prepared state of the scope and its revision.

import { computeRevision } from '../revision.mjs';
import { pageResult } from '../results.mjs';

/**
 * @param {object} session the analysis session (state of the worker)
 * @param {{scope:object, filters?:object, revision?:string}} request
 * @param {'clusters'|'findings'} family
 * @returns {{page:object}|{epoch:number, state:object, revision:string}}
 */
export function prepareRequest(session, request, family) {
  const epoch = session.epochNumber;
  const filters = request.filters ?? {};
  const asked = request.revision;
  if (session.languageCode === 'en')
    return { page: pageResult({ epoch, revision: asked, status: 'unsupported', reason: 'language' }) };
  if (filters.pos?.length) {
    // The word class filter belongs to the word list (`word-class.mjs`); clusters and hints do not count by class and say so.
    const refusal = session.lemmaAvailable()
      ? { status: 'unsupported', reason: 'filter-pos' }
      : { status: 'unavailable', reason: 'lemma-unavailable' };
    return { page: pageResult({ epoch, revision: asked, ...refusal }) };
  }
  const state = session.resolve(request.scope, filters);
  const revision = computeRevision({
    family,
    indexVersion: session.indexVersionNumber,
    language: session.languageCode,
    configRevision: session.revisions[family],
    scope: request.scope,
    rows: state.rows,
  });
  if (asked !== revision) return { page: pageResult({ epoch, revision, status: 'stale', reason: 'revision' }) };
  if (state.rows.length === 0)
    return { page: pageResult({ epoch, revision, status: 'unavailable', reason: 'empty-scope' }) };
  if (state.pending > 0) {
    return {
      page: pageResult({
        epoch,
        revision,
        status: 'updating',
        progress: { done: state.views.length, total: state.rows.length },
      }),
    };
  }
  return { epoch, state, revision };
}
