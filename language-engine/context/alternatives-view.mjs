// W8 M2-A: the alternatives of the context contract ("alternatives"). A `context-request` of the scope `alternatives` asks for the
// material behind the alternatives of ONE word of the manuscript: the readings of the language core for the word (and for up to
// three words next to it), the synonyms of the thesaurus with their sense evidence and their inflected forms, and the inflected
// forms of a few more lemmas that the analysis names (the verbs of its own dialog data). Browser- and node-capable, no Node APIs.
//
// What this module decides and what it does not. It looks things up and inflects; it never decides what an alternative is. The
// decision (which candidate is the same meaning, whether the place is speech, a name or a quotation) lies in the analysis
// (`language-engine/analysis/alternatives/`), which must not be imported here (this file is served to the utility, not to the
// renderer). The two ends of the wire format therefore exist on both sides; `tests/analysis-alternatives-protocol.test.mjs` pins that
// they read the same lines the same way.
//
// Rules of the scope, all enforced here (fail closed: a request that breaks one is refused as a whole, not answered in part):
//   (a) read only: nothing of the configuration, the engine or the project changes. The answer holds no text of the manuscript
//       beyond the words that were asked for, and it does not echo identity or configuration of the request.
//   (b) the request holds nothing but words in lines of a fixed shape: at most 1 + 24 + 3 lines, 60 UTF-16 units a line, letters
//       and inner hyphens only, no further scope fields. The first line is the word (a leading `^` marks a word at the start of a
//       sentence), a line `+lemma` asks for the inflected forms of that lemma like the word, a line `?form` asks for the readings
//       of a neighbouring word.
//   (c) the thesaurus is loaded on the first request of this scope and not before (the opt-in of the author-style check does not
//       matter); a missing, corrupt or incompatible thesaurus gives the state of the loader and no candidates.
// The sources are named in `builds`: the language core and the dictionary (`lexical`), the thesaurus revision (`thesaurus`).

import { ANALYSIS_FLAGS } from './contract.mjs';
import { tagFeatures } from './lexical.mjs';

export const ALTERNATIVES_SCOPE_KIND = 'alternatives';
export const ALTERNATIVES_VIEW_VERSION = 1;
/** Limits of one request. */
export const ALTERNATIVES_LIMITS = Object.freeze({
  lemmas: 24,
  neighbours: 3,
  lineUnits: 60,
  textUnits: 2000,
  readings: 16,
  candidates: 24,
  forms: 4,
});
const INITIAL_MARK = '^';
const LEMMA_MARK = '+';
const NEIGHBOUR_MARK = '?';
const SCOPE_KEYS = ['kind'];
const WORD_SHAPE = /^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*$/u;
const FLAG_NAMES = Object.freeze([
  [ANALYSIS_FLAGS.UNKNOWN_WORD, 'unknown-word'],
  [ANALYSIS_FLAGS.DECLARED, 'declared'],
  [ANALYSIS_FLAGS.TRUNCATED, 'truncated'],
  [ANALYSIS_FLAGS.CONFLICTING_SOURCES, 'conflicting-sources'],
  [ANALYSIS_FLAGS.TOO_LONG, 'too-long'],
]);

/** Is this request an alternatives request? (Only the scope decides; the rest is checked when answering.) */
export const isAlternativesRequest = (request) => request?.scope?.kind === ALTERNATIVES_SCOPE_KIND;

/**
 * Splits the text of a request into the word, the lemmas to inflect and the neighbours. A text that breaks the shape gives
 * `null` (the whole request is refused).
 * @param {string} text
 * @returns {{word:string, sentenceInitial:boolean, lemmas:string[], neighbours:string[]}|null}
 */
export function decodeAlternativesText(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > ALTERNATIVES_LIMITS.textUnits) return null;
  const lines = text.split('\n');
  const fits = (value) =>
    value.length > 0 && value.length <= ALTERNATIVES_LIMITS.lineUnits && WORD_SHAPE.test(value) && /\p{L}/u.test(value);
  const first = lines[0].startsWith(INITIAL_MARK) ? lines[0].slice(1) : lines[0];
  if (!fits(first)) return null;
  const lemmas = [];
  const neighbours = [];
  for (const line of lines.slice(1)) {
    const mark = line[0];
    const value = line.slice(1);
    if (mark === LEMMA_MARK && fits(value)) lemmas.push(value);
    else if (mark === NEIGHBOUR_MARK && fits(value)) neighbours.push(value);
    else return null;
  }
  if (lemmas.length > ALTERNATIVES_LIMITS.lemmas || neighbours.length > ALTERNATIVES_LIMITS.neighbours) return null;
  return { word: first, sentenceInitial: lines[0].startsWith(INITIAL_MARK), lemmas, neighbours };
}

function readingsEntry(analysis) {
  if (!analysis) return { status: 'unknown', flags: [], candidates: [] };
  const flags = FLAG_NAMES.filter(([bit]) => (analysis.flags & bit) !== 0).map(([, name]) => name);
  // One entry per distinct reading (a form has one candidate for every tag of its paradigm; the analysis reads the base form, the word
  // class and the few features below), so the limit cuts only forms with an unusual number of different readings.
  const distinct = new Map();
  for (const candidate of analysis.candidates ?? []) {
    const { pos, features } = tagFeatures(candidate.tagRaw);
    const entry = { lemma: String(candidate.lemma), pos, features: slimFeatures(features) };
    distinct.set(JSON.stringify(entry), entry);
  }
  const candidates = [...distinct.values()];
  if (candidates.length > ALTERNATIVES_LIMITS.readings && !flags.includes('truncated')) flags.push('truncated');
  return { status: 'ok', flags, candidates: candidates.slice(0, ALTERNATIVES_LIMITS.readings) };
}

/** The features the analysis reads of a reading (the rest of the tag stays in the core). */
function slimFeatures(features) {
  const kept = {};
  for (const key of ['mood', 'tense', 'person', 'number', 'verbForm'])
    if (features?.[key] !== undefined) kept[key] = features[key];
  return kept;
}

const lowerFirst = (word) => word.charAt(0).toLocaleLowerCase('de') + word.slice(1);

function thesaurusEntry(thesaurus, word, { sentenceInitial, lowered }) {
  const surface = lowered ? lowerFirst(word) : word;
  const found = thesaurus.senseSynonyms(surface, {
    max: ALTERNATIVES_LIMITS.candidates,
    register: 'broad',
    sentenceInitial,
  });
  if (!found) return { status: 'no-lemma', candidates: [] };
  return {
    status: 'ok',
    lemma: found.lemma,
    pos: found.pos,
    senseCount: found.senseCount,
    candidates: found.candidates.map((candidate) => {
      const inflected = thesaurus.inflectAcross(surface, candidate.term);
      return {
        term: candidate.term,
        registers: candidate.registers,
        rank: candidate.rank,
        senses: candidate.senses,
        candidateSenses: candidate.candidateSenses,
        forms: inflected.forms.slice(0, ALTERNATIVES_LIMITS.forms),
        complete: inflected.complete,
      };
    }),
  };
}

function response(request, { lexical, view = null, builds = {}, counts = {}, timingsMs = {} }) {
  return {
    contract: 2,
    requestId: request.requestId,
    // Constants of the scope, not the request's own values: the answer carries nothing of the project (rule a above).
    configurationId: 'analysis-alternatives',
    configurationRevision: 'analysis',
    utilityIncarnation: 'analysis',
    builds: { alternativesView: ALTERNATIVES_VIEW_VERSION, ...builds },
    scope: { requested: request.scope.kind, delivered: view ? 1 : 0 },
    layers: { lexical },
    views: view ? { alternatives: view } : {},
    diagnostics: { counts, timingsMs },
  };
}

/**
 * Answers an alternatives request.
 * @param {object} request a request that passed `validateContextRequest` and `isAlternativesRequest`
 * @param {{loadThesaurus:()=>Promise<{status:string, revision?:string, thesaurus?:object}>, kernel?:object|null,
 *   lexicalRevision?:string, signal?:AbortSignal, yieldPoint?:()=>Promise<void>, now?:()=>number}} deps
 *   `loadThesaurus` is the loader of the host (called once per request, memoised by the host); `kernel` is the language core of the
 *   utility (its `analyzeWords`); both are optional and a missing one is reported as the state of its part, not as a failure.
 * @returns {Promise<object>} a `ContextResponse`; failures are layer states, not exceptions
 */
export async function answerAlternativesRequest(
  request,
  { loadThesaurus, kernel = null, lexicalRevision = 'none', signal, yieldPoint, now = () => Date.now() } = {}
) {
  const builds = { lexical: lexicalRevision };
  const refuse = (reason, status = 'unsupported') => response(request, { lexical: { status, reason }, builds });
  if (!Array.isArray(request.layers) || request.layers.length !== 1 || request.layers[0] !== 'lexical')
    return refuse('layers');
  if (Object.keys(request.scope).some((key) => !SCOPE_KEYS.includes(key))) return refuse('scope');
  if (typeof request.language !== 'string' || !request.language.startsWith('de')) return refuse('language');
  const decoded = decodeAlternativesText(request.text);
  if (!decoded) return refuse('form');

  const started = now();
  // Readings of the language core first: they decide the word class and whether the word is lowered for the thesaurus.
  let readings = { status: 'unavailable', flags: [], candidates: [] };
  const extras = [];
  if (kernel?.status?.ready && typeof kernel.analyzeWords === 'function') {
    const asked = [
      { word: decoded.word, sentenceInitial: decoded.sentenceInitial },
      ...decoded.neighbours.map((word) => ({ word, sentenceInitial: false })),
    ];
    const answer = await kernel.analyzeWords(asked, { region: request.language, signal, yieldPoint });
    if (answer.status === 'ok' && Array.isArray(answer.results) && answer.results.length === asked.length) {
      readings = readingsEntry(answer.results[0]);
      decoded.neighbours.forEach((form, i) => extras.push({ form, ...readingsEntry(answer.results[i + 1]) }));
    } else if (answer.status === 'aborted') {
      return refuse('aborted', 'stale');
    } else {
      readings = {
        status: answer.status === 'not-applicable' ? 'unsupported' : 'unavailable',
        flags: [],
        candidates: [],
      };
    }
  }
  const nominal = readings.candidates.some((candidate) => candidate.pos === 'NOUN' || candidate.pos === 'PROPN');
  const lowered = decoded.sentenceInitial && readings.status === 'ok' && readings.candidates.length > 0 && !nominal;

  let thesaurusPart = { status: 'unavailable', candidates: [] };
  const loadStarted = now();
  let loaded;
  try {
    loaded = await loadThesaurus();
  } catch {
    loaded = { status: 'unavailable' };
  }
  const thesaurusLoaded = now() - loadStarted;
  const thesaurus =
    loaded?.status === 'ok' && typeof loaded.thesaurus?.senseSynonyms === 'function' ? loaded.thesaurus : null;
  if (thesaurus) {
    thesaurusPart = {
      ...thesaurusEntry(thesaurus, decoded.word, { sentenceInitial: decoded.sentenceInitial, lowered }),
      revision: typeof loaded.revision === 'string' ? loaded.revision.slice(0, 200) : 'unknown',
    };
  } else {
    thesaurusPart = {
      status: ['missing', 'corrupt', 'incompatible'].includes(loaded?.status) ? loaded.status : 'unavailable',
      candidates: [],
    };
  }
  const surface = lowered ? lowerFirst(decoded.word) : decoded.word;
  const inflections = decoded.lemmas.map((lemma) => {
    if (!thesaurus) return { lemma, forms: [], complete: false, reason: 'no thesaurus' };
    const inflected = thesaurus.inflectAcross(surface, lemma);
    return {
      lemma,
      forms: inflected.forms.slice(0, ALTERNATIVES_LIMITS.forms),
      complete: inflected.complete,
      reason: inflected.reason,
    };
  });
  const view = {
    word: decoded.word,
    lowered,
    readings,
    extras,
    thesaurus: thesaurusPart,
    inflections,
  };
  const bundled =
    typeof loaded?.revision === 'string' ? loaded.revision.replace(/[^A-Za-z0-9|:._/+-]/gu, '_').slice(0, 200) : 'none';
  return response(request, {
    lexical: { status: 'current' },
    view,
    builds: { ...builds, thesaurus: bundled },
    counts: {
      candidates: thesaurusPart.candidates.length,
      readings: readings.candidates.length,
      lemmas: inflections.length,
    },
    timingsMs: { thesaurusLoad: thesaurusLoaded, total: now() - started },
  });
}
