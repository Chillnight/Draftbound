// German verb valency lexicon (Verbvalenz) for context rules. Pure module: the caller supplies the generated data
// (candidate/lexicon/runtime/valency/valency-de.mjs, schema valency-de/1) and, optionally, the morphology dictionary.
//   data        VALENCY_ENTRIES (or {entries}) from valency-de.mjs
//   morphology  createMorphologyDictionary(german.dict) from ./morphology-fsa.mjs (lemmatises finite forms: hilft -> helfen)
// Nothing here rewrites text. Without morphology only lemmas are looked up.
// Case names: 'acc' | 'dat' | 'gen' (also the codes 'A' | 'D' | 'G').

const AUX_NAMES = { h: 'haben', s: 'sein', hs: 'both' };
const REFL_NAMES = ['no', 'optional', 'obligatory'];
const CASE_CODES = { acc: 'A', dat: 'D', gen: 'G', A: 'A', D: 'D', G: 'G' };
const EVIDENCE_FIELDS = ['aux', 'refl', 'frames', 'sep'];

export const VALENCY_LIMITS = Object.freeze({ maxFormLength: 80 });

function frameOf(token) {
  const obligatory = token.startsWith('!');
  const raw = obligatory ? token.slice(1) : token;
  if (raw.startsWith('pp:')) {
    const m = /^pp:([^+]+)\+([AGD])$/.exec(raw);
    return { type: 'pp', prep: m[1], case: { A: 'acc', D: 'dat', G: 'gen' }[m[2]], obligatory, token: raw };
  }
  return { type: raw, obligatory, token: raw };
}

export function createValency(data, { morphology = null } = {}) {
  const entries = data && data.entries ? data.entries : data || {};
  const has = (lemma) => typeof lemma === 'string' && Object.prototype.hasOwnProperty.call(entries, lemma);

  function lemmatise(form) {
    if (typeof form !== 'string' || !form || form.length > VALENCY_LIMITS.maxFormLength) return null;
    if (has(form)) return form;
    if (!morphology || typeof morphology.lookup !== 'function') return null;
    const seen = new Set();
    for (const a of morphology.lookup(form)) {
      if (!a.tag || !a.tag.startsWith('VER:')) continue;
      if (has(a.lemma) && !seen.has(a.lemma)) seen.add(a.lemma);
    }
    return seen.size === 1 ? [...seen][0] : null; // ambiguous lemma: no answer
  }

  function resolve(lemmaOrForm) {
    const lemma = lemmatise(lemmaOrForm);
    return lemma === null ? null : entries[lemma];
  }

  function entry(lemmaOrForm) {
    const lemma = lemmatise(lemmaOrForm);
    if (lemma === null) return null;
    const [aux, refl, frames, sep, ev, note] = entries[lemma];
    return {
      lemma,
      aux: AUX_NAMES[aux] ?? null,
      reflexive: REFL_NAMES[refl] ?? null,
      frames: frames ? frames.split(',').map(frameOf) : [],
      // 'both:<particle>' = the verb is separable in one reading and inseparable in another (round 2)
      separable: sep === '-' ? null : sep.startsWith('both:') ? sep.slice(5) : sep,
      separableInSomeReadings: sep.startsWith('both:'),
      evidence: Object.fromEntries(EVIDENCE_FIELDS.map((f, i) => [f, ev[i]])),
      note: note || '',
    };
  }

  return {
    has: (lemma) => has(lemma),
    lemmatise,
    entry,
    framesOf: (lemmaOrForm) => entry(lemmaOrForm)?.frames ?? null,
    governs(lemmaOrForm, grammaticalCase) {
      const code = CASE_CODES[grammaticalCase];
      const e = entry(lemmaOrForm);
      if (!e || !code) return null;
      return e.frames.some((f) => f.type === code);
    },
    auxOf: (lemmaOrForm) => entry(lemmaOrForm)?.aux ?? null,
    isReflexive(lemmaOrForm) {
      const e = entry(lemmaOrForm);
      return e ? e.reflexive : null;
    },
    prepObject(lemmaOrForm) {
      const e = entry(lemmaOrForm);
      return e
        ? e.frames.filter((f) => f.type === 'pp').map((f) => ({ prep: f.prep, case: f.case, obligatory: f.obligatory }))
        : null;
    },
    // knows the verb's entry at all (for context rules that should stay silent on unknown verbs)
    isKnown: (lemmaOrForm) => resolve(lemmaOrForm) !== null,
  };
}
