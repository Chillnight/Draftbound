// W8 M1-K: the form list of the context contract ("word-forms"). A `context-request` of the scope `word-forms` asks the
// lexical layer for single word forms without a document: the text carries one form per line, the answer carries the
// candidates of the lexicon per line (CONTEXT-DATENVERTRAG §3, view `lexical`). Browser- and node-capable, no Node APIs.
//
// Why a scope of its own, and why it needs no owner check. The analysis needs the readings of the forms of a project (tens of
// thousands of forms, no context). The scope is a pure read of the lexicon, and it stays one by these rules, all enforced
// here and pinned by tests:
//   (a) read only: it asks the lexicon about single forms and changes nothing of the configuration, the engine or the
//       project; the kernel is asked without declared words (see `analyzeWords`), so the answer never depends on them;
//   (b) the request holds nothing but word forms with fixed bounds: at most 1,000 lines, 80 UTF-16 units a line, no white
//       space, one layer, no further scope fields (no spans, no document ids). A request that holds anything else is refused
//       as a whole (layer `unsupported`), not answered in part. Identity and configuration fields of the request are only
//       checked in shape (they are needed by the browser route, which checks session and project) and never read here;
//   (c) the answer holds nothing of the project: lexicon candidates of the forms asked for, counts, and the revision of the
//       core and the dictionary. It does not echo the identity or the configuration of the request, only its request id.
// The revision of the source (`builds.lexical`: kernel build and dictionary version) replaces the configuration owner.
//
// The kernel instance is the one of the utility (`kernel.analyzeWords`); this module creates none.
//
// The other end of the wire format (encoding the text, building the request) is `language-engine/analysis/forms-protocol.mjs`,
// served to the renderer. This file is not served to it and must not import from `analysis/`, so the few lines of the format
// exist on both sides; `tests/analysis-bridge.test.mjs` pins that both read the same lines the same way.

import { ANALYSIS_FLAGS } from './contract.mjs';
import { tagFeatures } from './lexical.mjs';

export const FORMS_SCOPE_KIND = 'word-forms';
export const FORMS_VIEW_VERSION = 1;
/** Limits of one request. The text limit stays under the 12,000 units of `CONTEXT_REQUEST_LIMITS`. */
export const FORMS_REQUEST_LIMITS = Object.freeze({ forms: 1000, formUnits: 80, textUnits: 11_000 });
const INITIAL_MARK = '^';
const FLAG_NAMES = Object.freeze([
  [ANALYSIS_FLAGS.UNKNOWN_WORD, 'unknown-word'],
  [ANALYSIS_FLAGS.DECLARED, 'declared'],
  [ANALYSIS_FLAGS.TRUNCATED, 'truncated'],
  [ANALYSIS_FLAGS.CONFLICTING_SOURCES, 'conflicting-sources'],
  [ANALYSIS_FLAGS.TOO_LONG, 'too-long'],
]);
/** Keys a form list request may have in its scope: no spans, no document ids. */
const SCOPE_KEYS = ['kind'];
const FORM_LINE = /^\^?[^\s\u0000-\u001f^]+$/u;

/** Is this request a form list request? (Only the scope decides; the rest is checked when answering.) */
export const isFormsRequest = (request) => request?.scope?.kind === FORMS_SCOPE_KIND;

/**
 * Splits the text of a request into lines with their position; a line that is no form is marked `valid: false`.
 * @returns {{start:number, end:number, form:string, sentenceInitial:boolean, valid:boolean}[]}
 */
export function decodeFormsText(text) {
  const lines = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf('\n', from);
    const to = at < 0 ? text.length : at;
    const raw = text.slice(from, to);
    const initial = raw.startsWith(INITIAL_MARK);
    const valid = FORM_LINE.test(raw) && raw.length - (initial ? 1 : 0) <= FORMS_REQUEST_LIMITS.formUnits;
    lines.push({
      start: from + (initial ? 1 : 0),
      end: to,
      form: initial ? raw.slice(1) : raw,
      sentenceInitial: initial,
      valid,
    });
    if (at < 0) return lines;
    from = at + 1;
  }
}

function viewEntry(line, analysis) {
  const flags = FLAG_NAMES.filter(([bit]) => (analysis.flags & bit) !== 0).map(([, name]) => name);
  return {
    start: line.start,
    end: line.end,
    flags,
    candidates: analysis.candidates.map((candidate) => {
      const { pos, features } = tagFeatures(candidate.tagRaw);
      return { lemma: candidate.lemma, tagRaw: candidate.tagRaw, pos, features, source: candidate.source };
    }),
  };
}

function response(request, { lexical, entries = [], delivered = 0, builds = {}, counts = {} }) {
  return {
    contract: 2,
    requestId: request.requestId,
    // Constants of the scope, not the request's own values: the answer carries nothing of the project (rule c above).
    configurationId: 'analysis-forms',
    configurationRevision: 'analysis',
    utilityIncarnation: 'analysis',
    builds: { formsView: FORMS_VIEW_VERSION, ...builds },
    scope: { requested: request.scope.kind, delivered },
    layers: { lexical },
    views: lexical.status === 'current' ? { lexical: entries } : {},
    diagnostics: { counts, timingsMs: {} },
  };
}

/**
 * Answers a form list request from the kernel of the utility.
 * @param {object} request a request that passed `validateContextRequest` and `isFormsRequest`
 * @param {{kernel:object|null, lexicalRevision:string, signal?:AbortSignal, yieldPoint?:()=>Promise<void>}} deps
 *   `lexicalRevision` identifies core build and dictionary; the caller forms it.
 * @returns {Promise<object>} a `ContextResponse`; failures are layer states, not exceptions
 */
export async function answerFormsRequest(request, { kernel, lexicalRevision, signal, yieldPoint }) {
  const builds = { lexical: lexicalRevision };
  const reply = (lexical, extra = {}) => response(request, { lexical, builds, ...extra });
  if (request.layers.length !== 1 || request.layers[0] !== 'lexical')
    return reply({ status: 'unsupported', reason: 'layers' });
  if (Object.keys(request.scope).some((key) => !SCOPE_KEYS.includes(key)))
    return reply({ status: 'unsupported', reason: 'scope' });
  if (request.language.startsWith('en')) return reply({ status: 'unsupported', reason: 'language' });
  if (request.text.length > FORMS_REQUEST_LIMITS.textUnits) return reply({ status: 'budget-limited', reason: 'forms' });
  const lines = decodeFormsText(request.text);
  if (lines.length > FORMS_REQUEST_LIMITS.forms)
    return reply({ status: 'budget-limited', reason: 'forms' }, { counts: { forms: lines.length } });
  // Anything that is no word form (white space, control characters, an over-long line) refuses the whole request.
  if (lines.some((line) => !line.valid)) return reply({ status: 'unsupported', reason: 'form' });
  if (!kernel?.status?.ready || typeof kernel.analyzeWords !== 'function')
    return reply({ status: 'unavailable', reason: kernel?.status?.reason ?? 'kernel' });
  const answer = await kernel.analyzeWords(
    lines.map((line) => ({ word: line.form, sentenceInitial: line.sentenceInitial })),
    { region: request.language, signal, yieldPoint }
  );
  if (answer.status !== 'ok') {
    const status = answer.status === 'not-applicable' ? 'unsupported' : answer.status;
    return reply({ status: status === 'aborted' ? 'stale' : status, reason: answer.reason ?? 'kernel' });
  }
  let candidates = 0;
  const entries = lines.map((line, i) => {
    const entry = viewEntry(line, answer.results[i]);
    candidates += entry.candidates.length;
    return entry;
  });
  return reply(
    { status: 'current' },
    { entries, delivered: entries.length, counts: { forms: entries.length, candidates } }
  );
}
