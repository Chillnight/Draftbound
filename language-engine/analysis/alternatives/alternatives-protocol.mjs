// The analysis side of the alternatives request (package M2-A): the request to the language utility for ONE word and the check
// of its answer. Pure functions, no transport: the panel carries the messages (the transport of the form lookup is used). The answer
// of the utility is untrusted input; it is copied into a clean shape or refused as a whole.
//
// The format is the one of `language-engine/context/alternatives-view.mjs` (scope `alternatives`); the limits below are pinned equal
// to it by `tests/analysis-alternatives-protocol.test.mjs`. The scope needs no owner of the configuration: the lookup is a read of
// the lexicon and the thesaurus, so the owner fields are placeholders that satisfy the form check of the contract.

import { READING_POS } from '../contracts.mjs';
import { candidateFromContext } from '../readings.mjs';

export const ALTERNATIVES_SCOPE_KIND = 'alternatives';
export const ALTERNATIVES_REQUEST_LIMITS = Object.freeze({ lemmas: 24, neighbours: 3, lineUnits: 60, textUnits: 2000 });
const LIMITS = Object.freeze({ readings: 16, candidates: 24, forms: 4, registers: 12, text: 100 });
const INITIAL_MARK = '^';
const REVISION = /^[A-Za-z0-9|:._/+-]{1,200}$/u;
const LAYER_STATES = ['unavailable', 'unsupported', 'budget-limited', 'stale', 'partial', 'pending'];

/**
 * The text of a request: the word (a leading `^` marks a word at the start of a sentence), then one line `+lemma` for each lemma that
 * is to be inflected like the word and one line `?form` for each neighbouring word whose readings are wanted.
 * @param {{word:string, sentenceInitial?:boolean, lemmas?:string[], neighbours?:string[]}} input
 */
export function encodeAlternativesText({ word, sentenceInitial = false, lemmas = [], neighbours = [] }) {
  return [
    (sentenceInitial ? INITIAL_MARK : '') + word,
    ...lemmas.map((lemma) => `+${lemma}`),
    ...neighbours.map((form) => `?${form}`),
  ].join('\n');
}

/**
 * The `ContextRequest` of an alternatives lookup.
 * @param {{word:string, sentenceInitial?:boolean, lemmas?:string[], neighbours?:string[], requestId:string,
 *   owner:{projectId:string, sessionEpoch:string, projectIncarnation:string}, language:string, deadlineMs?:number}} input
 */
export function buildAlternativesRequest({ requestId, owner, language, deadlineMs = 5000, ...wanted }) {
  return {
    contract: 2,
    requestId,
    consumer: 'style',
    sourceIdentity: {
      projectId: owner.projectId,
      sessionEpoch: owner.sessionEpoch,
      projectIncarnation: owner.projectIncarnation,
      documentId: 'scene:analysis-alternatives',
      textGeneration: 0,
    },
    text: encodeAlternativesText(wanted),
    scope: { kind: ALTERNATIVES_SCOPE_KIND },
    language,
    profile: 'FICTION',
    configurationId: 'analysis-alternatives',
    configurationRevision: 'analysis',
    utilityIncarnation: 'analysis',
    layers: ['lexical'],
    window: { unit: 'document', maxUnits: 1 },
    priority: 'interactive',
    deadlineMs,
  };
}

const text = (value, max = LIMITS.text) => typeof value === 'string' && value.length > 0 && value.length <= max;
const list = (value, max) => Array.isArray(value) && value.length <= max;

function readingsOf(value) {
  if (!value || typeof value !== 'object' || typeof value.status !== 'string' || !list(value.flags, 8)) return null;
  if (!value.flags.every((flag) => text(flag, 40)) || !list(value.candidates, LIMITS.readings)) return null;
  for (const candidate of value.candidates) {
    if (!candidate || !text(candidate.lemma) || typeof candidate.pos !== 'string') return null;
  }
  return {
    status: value.status,
    flags: [...value.flags],
    candidates: value.candidates.map((candidate) =>
      candidateFromContext({
        lemma: candidate.lemma,
        pos: READING_POS.includes(candidate.pos) ? candidate.pos : 'X',
        features: candidate.features && typeof candidate.features === 'object' ? candidate.features : {},
      })
    ),
  };
}

function formsOf(value) {
  return list(value, LIMITS.forms) && value.every((form) => text(form, 80)) ? [...value] : null;
}

function thesaurusOf(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.status !== 'string' ||
    !list(value.candidates, LIMITS.candidates)
  )
    return null;
  const candidates = [];
  for (const item of value.candidates) {
    const forms = formsOf(item?.forms);
    const registers = list(item?.registers, LIMITS.registers) && item.registers.every((r) => text(r, 20));
    if (!item || !text(item.term, 60) || !forms || !registers || typeof item.complete !== 'boolean') return null;
    if (![item.rank, item.senses, item.candidateSenses].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
    candidates.push({
      term: item.term,
      registers: [...item.registers],
      rank: item.rank,
      senses: item.senses,
      candidateSenses: item.candidateSenses,
      forms,
      complete: item.complete,
    });
  }
  const result = { status: value.status, candidates };
  if (value.status === 'ok') {
    if (!text(value.lemma) || typeof value.pos !== 'string' || !Number.isSafeInteger(value.senseCount)) return null;
    Object.assign(result, { lemma: value.lemma, pos: value.pos, senseCount: value.senseCount });
    if (typeof value.revision === 'string' && REVISION.test(value.revision)) result.revision = value.revision;
  }
  return result;
}

/**
 * @param {unknown} response `ContextResponse` of the utility
 * @returns {{ok:true, view:{word:string, lowered:boolean, readings:object, extras:object[], thesaurus:object,
 *   inflections:{lemma:string, forms:string[], complete:boolean}[]}} | {ok:false, status:string, reason:string}}
 */
export function decodeAlternativesResponse(response) {
  const bad = (reason) => ({ ok: false, status: 'invalid', reason });
  if (!response || typeof response !== 'object' || response.contract !== 2) return bad('contract');
  const layer = response.layers?.lexical;
  if (!layer || typeof layer.status !== 'string') return bad('layer');
  if (layer.status !== 'current') {
    const code = typeof layer.reason === 'string' ? layer.reason.toLowerCase() : '';
    return {
      ok: false,
      status: LAYER_STATES.includes(layer.status) ? layer.status : 'unavailable',
      reason: /^[a-z0-9:_-]{1,60}$/u.test(code) ? code : 'layer',
    };
  }
  const view = response.views?.alternatives;
  if (!view || typeof view !== 'object' || !text(view.word, 60) || typeof view.lowered !== 'boolean')
    return bad('view');
  const readings = readingsOf(view.readings);
  const thesaurus = thesaurusOf(view.thesaurus);
  if (!readings || !thesaurus || !list(view.extras, ALTERNATIVES_REQUEST_LIMITS.neighbours)) return bad('entry');
  const extras = [];
  for (const extra of view.extras) {
    const reading = readingsOf(extra);
    if (!reading || !text(extra.form, 60)) return bad('extra');
    extras.push({ form: extra.form, ...reading });
  }
  if (!list(view.inflections, ALTERNATIVES_REQUEST_LIMITS.lemmas)) return bad('inflections');
  const inflections = [];
  for (const item of view.inflections) {
    const forms = formsOf(item?.forms);
    if (!item || !text(item.lemma, 60) || !forms || typeof item.complete !== 'boolean') return bad('inflection');
    inflections.push({ lemma: item.lemma, forms, complete: item.complete });
  }
  return { ok: true, view: { word: view.word, lowered: view.lowered, readings, extras, thesaurus, inflections } };
}
