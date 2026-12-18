// The bridge side of the form lookup (package M1-K): the request to the language core for a list of forms and the
// translation of its answer into the entries of `analysis:set-forms`. Pure functions, no transport: the bridge in
// `public/analysis/` carries the messages. The answer of the core is untrusted input and is checked here.

import { READINGS_LIMITS } from './contracts.mjs';
import { candidateFromContext } from './readings.mjs';

/** The scope of a form list request and the limits of one request. Pinned equal to `context/forms-view.mjs` by the bridge test. */
export const FORMS_SCOPE_KIND = 'word-forms';
export const FORMS_REQUEST_LIMITS = Object.freeze({ forms: READINGS_LIMITS.batch, textUnits: 11_000 });
const INITIAL_MARK = '^';

/**
 * The text of a request: one form per line, a leading `^` marks a form at the start of a sentence.
 * @param {{form:string, sentenceInitial?:boolean}[]} forms
 */
export function encodeFormsText(forms) {
  return forms.map(({ form, sentenceInitial }) => (sentenceInitial ? INITIAL_MARK : '') + form).join('\n');
}

/**
 * The `ContextRequest` for a list of forms. The owner fields are placeholders that satisfy the form check of the contract:
 * the scope is independent of the configuration (the utility skips the owner check for it).
 * @param {{forms:{form:string, sentenceInitial?:boolean}[], requestId:string, owner:{projectId:string, sessionEpoch:string, projectIncarnation:string},
 *          language:string, deadlineMs?:number}} input
 */
export function buildFormsRequest({ forms, requestId, owner, language, deadlineMs = 20_000 }) {
  return {
    contract: 2,
    requestId,
    consumer: 'style',
    sourceIdentity: {
      projectId: owner.projectId,
      sessionEpoch: owner.sessionEpoch,
      projectIncarnation: owner.projectIncarnation,
      documentId: 'scene:analysis-forms',
      textGeneration: 0,
    },
    text: encodeFormsText(forms),
    scope: { kind: FORMS_SCOPE_KIND },
    language,
    profile: 'FICTION',
    configurationId: 'analysis-forms',
    configurationRevision: 'analysis',
    utilityIncarnation: 'analysis',
    layers: ['lexical'],
    window: { unit: 'document', maxUnits: 1 },
    priority: 'bulk',
    deadlineMs,
  };
}

const REVISION = /^[A-Za-z0-9|:._/+-]{1,200}$/u;
/** A reason of the core as a short lower-case code (the state of the bridge only carries such codes). */
const cleanReason = (reason) => {
  const code = typeof reason === 'string' ? reason.toLowerCase() : '';
  return /^[a-z0-9:_-]{1,60}$/u.test(code) ? code : 'layer';
};
const LAYER_STATES = ['unavailable', 'unsupported', 'budget-limited', 'stale', 'partial', 'pending'];

/**
 * Splits pending forms into requests that fit the limits of one request (forms, text units).
 * @param {import('./contracts.mjs').FormRequest[]} forms
 * @returns {import('./contracts.mjs').FormRequest[][]}
 */
export function batchForms(forms) {
  const batches = [];
  let current = [];
  let units = 0;
  for (const item of forms) {
    const cost = item.form.length + 2;
    if (current.length >= READINGS_LIMITS.batch || units + cost > FORMS_REQUEST_LIMITS.textUnits) {
      batches.push(current);
      current = [];
      units = 0;
    }
    current.push(item);
    units += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}

/**
 * @param {import('./contracts.mjs').FormRequest[]} forms the forms of the request in the order of its text
 * @param {unknown} response `ContextResponse` of the core
 * @returns {{ok:true, entries:import('./contracts.mjs').FormEntry[], revision:string}
 *   | {ok:false, status:string, reason:string}} not ok: the layer was not delivered or the answer has the wrong shape
 */
export function entriesFromContextResponse(forms, response) {
  const bad = (reason) => ({ ok: false, status: 'invalid', reason });
  if (!response || typeof response !== 'object' || response.contract !== 2) return bad('contract');
  const layer = response.layers?.lexical;
  if (!layer || typeof layer.status !== 'string') return bad('layer');
  if (layer.status !== 'current')
    return {
      ok: false,
      status: LAYER_STATES.includes(layer.status) ? layer.status : 'unavailable',
      reason: cleanReason(layer.reason),
    };
  const view = response.views?.lexical;
  const revision = response.builds?.lexical;
  if (!Array.isArray(view) || view.length !== forms.length) return bad('view');
  if (typeof revision !== 'string' || !REVISION.test(revision)) return bad('revision');
  const entries = [];
  for (let i = 0; i < forms.length; i++) {
    const item = view[i];
    const flags = Array.isArray(item?.flags) ? item.flags : null;
    if (!flags || !Array.isArray(item.candidates) || item.candidates.length > READINGS_LIMITS.candidates)
      return bad('entry');
    const entry = { form: forms[i].form, status: 'unknown' };
    if (forms[i].sentenceInitial) entry.sentenceInitial = true;
    const blocked = flags.includes('declared') || flags.includes('too-long') || flags.includes('invalid');
    if (!blocked && item.candidates.length > 0) {
      for (const candidate of item.candidates) {
        if (!candidate || typeof candidate.lemma !== 'string' || candidate.lemma.length === 0) return bad('candidate');
      }
      // A lemma the protocol would refuse (longer than 100 units) makes the form unreadable, not the whole answer invalid.
      const fits = item.candidates.every((candidate) => candidate.lemma.length <= READINGS_LIMITS.lemmaUnits);
      entry.status = fits ? 'ok' : 'unknown';
      if (fits) entry.candidates = item.candidates.map(candidateFromContext);
      if (flags.includes('truncated') || flags.includes('conflicting-sources')) entry.incomplete = true;
    }
    entries.push(entry);
  }
  return { ok: true, entries, revision };
}
