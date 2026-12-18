// Draftbound Orthos: suggestions for misspelled German words (PURE: no fs, no Node-only APIs).
//
// createSuggester({ isValid, analyze, dafsa, payloads, meta, regionalLinkers }) → { suggest(word, region, { limit, signal, budgetMs }), lastCallStats(),
//   prewarm({ signal, sliceMs, onProgress }) → Promise (background build of the walk index), indexStatus() }
//   isValid(word, region) → boolean and analyze(word, region) → { status, form, ... } come from the engine.
//   regionalLinkers (default []): linking-s pairs { stem, linkingForm, regions? }, e.g. { stem: "Fabrik", linkingForm:
//      "Fabriks", regions: ["AT"] }, the same shape as engine.mjs normalizeLinkers. regions: where the linking form is the
//      usual one. Used by the regional twin rule (step 6b).
//   dafsa:    reader from createDafsa() (dafsa.mjs); payloads: Uint32Array, index = DAFSA value (payload.mjs bits).
//   meta:     per region, keyed by code ({ DE: {...}, AT: {...}, CH: {...} }) or an array indexed by the region index.
//             Per region: rep [[from, to]...], map [[a, b]...], try (string; only its lower-case letters are used),
//             keyboard ('qwertz-de' | 'qwertz-ch', or a table), knownMisspellings { word: canonical }, checkSharps.
//
// Pipeline:
//   1  known misspelling (analyze status 'known_misspelling' and a meta entry) or historical spelling (status 'historical'
//      and meta.historicalSpellings, "Fluß" → "Fluss"): suggestion #1, whatever the cost
//   2  whole-word case variants (lower, init-cap; sharp-s variants for DE and AT), cost 0.1. For mixed-case input
//      ("HausTür") a variant may also be a compound that isValid accepts ("Haustür"). Lower-case input: the init-cap
//      whole word is a compound candidate too (isValid, cost 0.5: "haustürschlüssel" to "Haustürschlüssel"; OT3 round 2: cost 1.0 when the compound's
//      last part is no noun of its own, so that the lower-case suggestion of the same distance leads: "rücksichtlose" to "rücksichtslose").
//   2b whole word with every ß written ss: cost 0.3 (DE, AT) or 0.2 (CH, no ß there); a compound is judged by isValid.
//   3  A. standalone dictionary forms from ONE weighted Damerau walk over the automaton (no isValid calls).
//      Variants of the input for the walk: the input (for ALL-CAPS input also its init-cap form, cost 0: ALL-CAPS is
//      case-free) and their REP (0.5) / MAP (0.4) rewrites (ß → ss: 0.3 in DE and AT, 0.2 in CH). In DE and AT also one
//      written s for ß at cost SINGLE_SHARP_COST (0.5): "Strase" → "Straße", "Fus" → "Fuß" (not at the word start, not
//      inside "ss", not in CH; at most SINGLE_SHARP_VARIANT_CAP of them, in addition to the VARIANT_CAP other variants).
//      Operation costs: deletion 1.0 (0.6 for one letter of a double letter), transposition 0.7, keyboard neighbour 0.8,
//      try letter 1.0 (the umlaut substitution "a" → "ä" included), insertion of a try letter 1.0 (0.7 when it doubles the
//      previous letter), case-only letter difference 0.1. A hit costs its weight when the weight is <= 1.0 (one operation)
//      and weight + 0.2 otherwise (two or more). A hit is kept when validForm(payload, r, form) holds and the form is not
//      NOSUGGEST / FORBIDDEN / KNOWN_MISSPELLING / HISTORICAL.
//   4  split into two words: "left right" (1.2; both parts standalone dictionary forms, as they are or init-capped),
//      "left-right" (1.25; both parts standalone, judged by isValid)
//   5  B. compounds from the structure, without generate-and-test: at each boundary p, the prefix is an exact BEGIN
//      part (or a walked BEGIN correction), the rest is an exact END part (or a walked END correction), and the linking
//      element at the boundary is kept or edited (s, es, n, en, e, er; an edit costs 1.0). Only these few candidates
//      are validated with isValid. A part longer than COMPOUND_WALK_MAX_PART_UNITS is not walked: it counts only as it
//      is (exact, or valid by isValid). A valid part is walked as well: its corrections cost 0.5 more (budget 1.0),
//      so a valid verb form ("karrte") does not hide the part it corrupts. A right part that is a compound only in its
//      init-cap form ("gartenplatz" as "Gartenplatz") counts as valid; the whole candidate is judged by isValid.
//      Middle step (5c): runs when no candidate of cost <= MIDDLE_GATE_COST exists (see below).
//      Long words (LONG_WORD_UNITS = 14): with no compound found, the middle step runs before the two-operation walks.
//   6  ranking: cost; then standalone dictionary form; diacritic guard (the form equals the input after umlaut/ß folding,
//      "Ökologie" for "Okologie", "Ärzte" for "arzte"); non-inflected; valid in all regions; ALL-CAPS SS before ẞ;
//      same initial case as the input; same first letter; symmetric n-gram sim() (higher first); code-unit order.
//      The guard comes before the inflected key: "Ärzte" (plural, inflected) must beat "arte" and "Arzt" at equal cost.
//   6b regional twins (only with regionalLinkers): a ranked candidate that starts with a linking pair's linkingForm or
//      stem plus a rest ("Raumschiffskapitän", "Raumschiffkapitän") has the other spelling as its twin, kept when the
//      twin is valid in some region and not excluded in the primary region r. The twins stay adjacent at the place of the
//      better-ranked one. Order: when the pair names its regions and r is one of them, the linking-form twin comes first,
//      else the stem twin comes first. Without regions the order follows validity: the twin valid in r comes first, and of
//      two valid in r the one not valid in every region. Without a pair the list is unchanged. The limit cuts the list
//      after this step, so a pair is never split with its second member kept.
//   6c frequency prior (W6-K, only with the engine's rank table `ranks`): the top FREQ_POOL forms are re-ordered by the
//      wordfreq rank class with a margin rule (promotion only, within FREQ_DELTA of the best cost; see rankScore). It helps
//      typos of frequent words in running text (V3 typo-frequent +10 pt) at a small cost on rare-word lists.
//   7  output: unique, never the input, at most limit. No candidate starts or ends with '-'; a hyphen joins two
//      standalone words only. The case shape of the input is kept: ALL-CAPS input gets ALL-CAPS suggestions only;
//      other input gets an upper-case letter only at the start of a word (start, after '-' or ' ').
//      INITCAP input (SN, W6.3): a lower-case candidate is shown capitalised in its place when the capital form is valid
//      (a dictionary form, or isValid); the output is deduplicated (the first form wins). The ranking is unchanged.
//   8  budget: stop generating when the work budget (budgetMs nominal ms x WORK_UNITS_PER_MS units, no clock) is used up; signal.aborted throws AbortError; at
//      most VALIDATION_CAP isValid calls per suggest().

import {
  REGIONS,
  regionIndex,
  has,
  validForm,
  compoundRole,
  isOfficial,
  STANDALONE,
  INFLECTED,
  BEGIN,
  MIDDLE,
  END,
  NOSUGGEST,
  FORBIDDEN,
  KNOWN_MISSPELLING,
  HISTORICAL,
  REVIEWED,
} from './payload.mjs';
import {
  caseClass,
  lowerChar,
  upperChar,
  lowerString,
  initCap,
  sharpVariants,
  NOCAP,
  INITCAP,
  ALLCAP,
  HUHCAP,
} from './casing.mjs';
import { keyboardNeighbours, defaultKeyboardFor } from './keyboard.mjs';
// W7 RP-S: Ablaut im Partizip II (gelofen → gelaufen).
import { ablautPartizipStellen } from './rps-regeln.mjs';
import { istAdjektivEndglied } from './compound.mjs';
import { lowerCaseNameAdjective } from './name-adjective.mjs';

export const DEFAULT_LIMIT = 8;
// Measured on the shared sample (reviews/S/suggest-eval-run-b100-*): 100 ms keeps the budget-hit rate near 3 %,
// with mean ~37 ms and p95 ~69 ms, against Hunspell's mean 100-120 ms and p95 185-202 ms.
export const DEFAULT_BUDGET_MS = 100;
// The budget option keeps its name budgetMs but is a NOMINAL time: milliseconds on the reference machine. suggest() converts it once into work units
// (WORK_UNITS_PER_MS) and then counts work, not time. Calibrated in work/determinismus-werkzeuge (vorschlag-messung.mjs, vorschlag-modell.mjs):
// the walk costs about 0.33 microseconds per visited node on the reference machine (R2 0.82 over 3000 words); isValid calls add nothing measurable, so
// both count one unit. 1000 units per nominal ms keep the interactive cap (100 ms = 100000 units) under 100 ms even at one third of the reference
// speed (100000 units x 0.33 us x 3 = 98 ms). On the reference machine 2.1 % of the sample words reach that cap (p97 92000 units, p99 123000).
export const WORK_UNITS_PER_MS = 1000;
export const MAX_WORD_UNITS = 100;
export const VALIDATION_CAP = 30000;
export const MIN_PART_UNITS = 2;
export const DEFAULT_TRY = 'enisratdhulcgmobwfkzpvjyxqäöüß';
// Linking elements between the parts of a compound (the empty string is "no linker").
export const LINKERS = Object.freeze(['s', 'es', 'n', 'en', 'e', 'er']);
export const WALK_BUDGET = 2.0;
// The extended walk (three or more edits) runs only when no candidate with weight <= WALK_BUDGET was found.
export const EXTENDED_WALK_BUDGET = 2.5;
export const COMPOUND_WALK_BUDGET = 2.0;
// Step 5c (middle step) runs when no candidate with cost <= MIDDLE_GATE_COST exists; its MIDDLE part is walked with
// MIDDLE_WALK_BUDGET (one edit). A gate at 2.2 let a poor candidate of cost 1.0 to 2.0 hide the true compound, and a walk
// at budget 2.0 for every word exhausted the time budget (fugen budget hits rose from 1 % to 14 % and more).
export const MIDDLE_GATE_COST = 1.0;
export const MIDDLE_WALK_BUDGET = 1.0;
export const COMPOUND_WALK_MAX_HITS = 30;
export const COMPOUND_WALK_MAX_PART_UNITS = 16;
export const MIDDLE_MAX_UNITS = 12;
// Words of this length or more run the middle step before the two-operation walks when no compound was found.
export const LONG_WORD_UNITS = 14;
export const VARIANT_CAP = 12;
// Single s → ß (DE and AT): one written s for ß costs this much as a walk variant ("Strase" → "Straße", "Fus" → "Fuß").
// Measured on the shared sample (0.4 and 0.5 both neutral; 0.5 keeps "Masse" first for "Mase"). CH writes no ß.
export const SINGLE_SHARP_COST = 0.5;
// At most this many single s → ß walk variants per word, in addition to VARIANT_CAP (so they never displace the others).
export const SINGLE_SHARP_VARIANT_CAP = 6;
// W7 GL-7a: at most this many variants from the graphem overlay (meta.graphem), in addition to VARIANT_CAP. The overlay
// pairs are cheap (0.4 and 0.5), so without their own cap they would push the REP / MAP variants out of VARIANT_CAP.
export const GRAPHEM_VARIANT_CAP = 6;
// W7 GL-7a Runde 2: second grapheme stage (two grapheme rewrites in a row), at most this many variants of its own.
export const GRAPHEM2_VARIANT_CAP = 4;

export const COST = Object.freeze({
  CASE: 0.1,
  MAP: 0.4,
  REP: 0.5,
  DELETE_DOUBLE: 0.6,
  TRANSPOSE: 0.7,
  INSERT_DOUBLE: 0.7,
  NEIGHBOUR: 0.8,
  TRY: 1.0,
  DELETE: 1.0,
  INSERT: 1.0,
  LINK: 1.0,
  SPLIT_SPACE: 1.2,
  // Every candidate with a hyphen costs at least this: above SPLIT_SPACE, so "zum Beispiel" ranks before "zum-Beispiel".
  SPLIT_HYPHEN: 1.25,
  DISTANCE2_EXTRA: 0.2,
  // ß → ss (the reform: ß is written as ss after a short vowel, Regelwerk § 25): cheaper than the other rewrites in
  // DE and AT; in CH every ß is written ss (no ß forms in the Swiss lexicon), so the rewrite is cheapest there.
  SHARP_TO_SS: 0.3,
  SHARP_TO_SS_CH: 0.2,
  // Init-cap whole word of a lower-case input that is a compound (judged by isValid): "haustürschlüssel" to "Haustürschlüssel".
  // OT3 round 2 (S3): 0.5 as in 2026.10.6 for a compound with a noun head ("abendbrot" to "Abendbrot", "sonnenbrile" to "Sonnenbrille"). A compound whose last
  // part is no noun of its own ("Rücksichtlose": Rück + sichtlose, an adjective form read as a noun) costs CAP_COMPOUND_ADJECTIVE, one operation like the lower-case
  // correction "rücksichtslose": at that equal cost the lower-case suggestion leads (rank step "same initial case as the input").
  CAP_COMPOUND: 0.5,
  CAP_COMPOUND_ADJECTIVE: 1.0,
  // A correction of a part that is itself valid ("karrte", "kabbel", "kür"): costs this much more. Without it, such
  // corrections (cost 0.6 to 1.0) tie with the linker edits of the true compound (1.0) and win the tie-break.
  VALID_PART_EXTRA: 0.5,
});

const SEP_LABEL = 0;
const ONE_OP_LIMIT = 1.0;
const NO_NEIGHBOURS = Object.freeze([]);
const EMPTY_SET = new Set();
// W6-P: tolerance of the walk band. Costs are multiples of 0.1, so a cell above (limit + 1e-6) cannot reach a hit (its
// weight would be at least 0.05 above the budget), and float noise (1e-15) is far below it.
const WALK_BAND_TOL = 1e-6;
// Scratch rows of the weighted walk, shared by all calls (a walk never runs inside another walk).
let walkRowBuffer = new Float64Array(0);
function walkRowScratch(size) {
  if (walkRowBuffer.length < size) walkRowBuffer = new Float64Array(Math.max(size, 2 * walkRowBuffer.length));
  return walkRowBuffer;
}
// A split "left right" is not a dictionary form: no payload flags.
const PHRASE_FLAGS = Object.freeze({ standalone: false, inflected: false, universal: false });
const COMPOUND_FLAGS = Object.freeze({ standalone: false, inflected: false, universal: false });

// Lower-case code unit of a code unit (cached; casing.mjs maps single code points and keeps the length).
// W6-Nacharbeit: a typed table over all code units (0 = not computed yet; no code unit lower-cases to 0). The walk asks
// once per automaton transition, and the Map lookup it replaces was about a tenth of the suggestion time.
const LOWER_CODE = new Uint16Array(0x10000);
function lowerCodeOf(code) {
  const value = LOWER_CODE[code];
  if (value !== 0) return value;
  const computed = lowerChar(String.fromCharCode(code)).charCodeAt(0);
  LOWER_CODE[code] = computed;
  return computed;
}

// Substitution rows of one walk, by dictionary label (W6-Nacharbeit: replaces a Map per walk). A label's row is valid
// when its stamp is the current walk's; rows live in a pool reused by every walk (walks never nest).
const SUB_STAMP = new Uint32Array(0x10000);
const SUB_SLOT = new Int32Array(0x10000);
let subWalkStamp = 0;
let subPool = [];
function nextSubWalk() {
  subWalkStamp += 1;
  if (subWalkStamp === 0xffffffff) {
    SUB_STAMP.fill(0);
    subWalkStamp = 1;
  }
  return subWalkStamp;
}

function abortError() {
  const error = new Error('Draftbound Orthos: suggest aborted');
  error.name = 'AbortError';
  return error;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function compareUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const isUpperCh = (ch) => ch !== ch.toLowerCase();
const isLowerCh = (ch) => ch !== ch.toUpperCase();

function upperString(word) {
  let out = '';
  for (const ch of word) out += upperChar(ch);
  return out;
}

// Upper-cases the first code unit only (ß stays ß, as in casing.mjs).
function capitalise(word) {
  return upperChar(word.charAt(0)) + word.slice(1);
}

function isLowerLetter(ch) {
  return ch.length === 1 && isLowerCh(ch) && !isUpperCh(ch);
}

// Case-aware replacement of one matched segment: all-caps segment → upper-case replacement, capitalised → capitalised.
function caseLikeSegment(segment, replacement) {
  if (segment === lowerString(segment)) return replacement;
  if (segment.length >= 2 && segment === upperString(segment)) return upperString(replacement);
  if (isUpperCh(segment.charAt(0))) return capitalise(replacement);
  return replacement;
}

function pairsOf(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const pair of list) {
    if (
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === 'string' &&
      typeof pair[1] === 'string' &&
      pair[0].length > 0
    ) {
      out.push([pair[0], pair[1]]);
    }
  }
  return out;
}

// Regional linking pairs (regionalLinkers option); validated like engine.mjs normalizeLinkers.
function linkerPairsOf(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list))
    throw new TypeError('createSuggester: regionalLinkers must be an array of { stem, linkingForm }');
  return list.map((entry) => {
    if (
      !entry ||
      typeof entry.stem !== 'string' ||
      typeof entry.linkingForm !== 'string' ||
      !entry.stem ||
      !entry.linkingForm
    ) {
      throw new TypeError('createSuggester: regionalLinkers entries need a non-empty stem and linkingForm');
    }
    // regions (optional): the regions in which the linking form is the usual one (e.g. AT, CH for Raumschiffs).
    if (
      entry.regions !== undefined &&
      entry.regions !== null &&
      (!Array.isArray(entry.regions) || entry.regions.some((code) => !REGIONS.includes(code)))
    ) {
      throw new TypeError('createSuggester: regionalLinkers regions must be a list of DE, AT or CH');
    }
    return Object.freeze({
      stem: entry.stem.normalize('NFC'),
      linkingForm: entry.linkingForm.normalize('NFC'),
      regions: entry.regions === undefined || entry.regions === null ? null : Object.freeze([...entry.regions]),
    });
  });
}

// The form starts with the prefix, compared case-insensitively, and has something after it.
const startsWithCi = (form, prefix) =>
  form.length > prefix.length && lowerString(form.slice(0, prefix.length)) === lowerString(prefix);
const lowerFirstOf = (text) => lowerChar(text.charAt(0)) + text.slice(1);

// The other spelling of a linking pair for a form that starts with the pair's linking form or stem (checked on the linking
// form first: a form that starts with the linking form is never read as stem + rest). Returns { twin, cIsLinking,
// linkingFirst } or null. No validity check here (the caller decides). linkingFirst: true/false when the pair names its
// regions (the linking form comes first when r is one of them), null otherwise.
function pairSpellingOf(form, { stem, linkingForm, regions }, allCaps, r) {
  let from;
  let to;
  if (startsWithCi(form, linkingForm)) {
    from = linkingForm;
    to = stem;
  } else if (startsWithCi(form, stem)) {
    from = stem;
    to = linkingForm;
  } else {
    return null;
  }
  const rest = form.slice(from.length);
  if (Array.from(rest).length < MIN_PART_UNITS) return null;
  // The case of the first letter is kept; an all-caps form gives an all-caps twin.
  const head = allCaps ? upperString(to) : isUpperCh(form.charAt(0)) ? capitalise(to) : lowerFirstOf(to);
  return {
    twin: head + rest,
    cIsLinking: from === linkingForm,
    linkingFirst: regions === null ? null : regions.includes(REGIONS[r]),
  };
}

function knownOf(value) {
  if (value instanceof Map) return new Map(value);
  if (value !== null && typeof value === 'object')
    return new Map(Object.entries(value).filter(([, v]) => typeof v === 'string'));
  return new Map();
}

function buildRegionConfig(code, r, meta) {
  const source = (Array.isArray(meta) ? meta[r] : meta?.[code]) ?? {};
  const tryString = typeof source.try === 'string' ? source.try : DEFAULT_TRY;
  // Only lower-case letters are typed in by a substitution or an insertion. The artifact's TRY string also holds
  // '-' and '.', which would create hyphens at the ends of words.
  const tryChars = [...new Set(Array.from(tryString).filter((ch) => ch.length === 1 && /^\p{Ll}$/u.test(ch)))];
  const keyboard = keyboardNeighbours(source.keyboard ?? defaultKeyboardFor(code));
  const checkSharps = (source.checkSharps ?? meta?.checkSharps ?? true) !== false && r !== 2;
  return {
    code,
    rep: pairsOf(source.rep),
    map: pairsOf(source.map),
    graphem: {
      rep: pairsOf(source.graphem?.rep),
      map: pairsOf(source.graphem?.map),
      map1: pairsOf(source.graphem?.map1),
      start1: pairsOf(source.graphem?.start1),
      end1: pairsOf(source.graphem?.end1),
    },
    tryChars,
    tryLower: new Set(tryChars.map(lowerChar)),
    keyboard,
    known: knownOf(source.knownMisspellings),
    historical: knownOf(source.historicalSpellings),
    sharpToSs: r === 2 ? COST.SHARP_TO_SS_CH : COST.SHARP_TO_SS,
    checkSharps,
  };
}

// Deterministic work budget (DETERMINISMUS): the cut-off counts work, never time, so the same word gives the same list on every machine and
// under every load. One unit is one isValid call or one visited automaton node; `done()` reports the units spent so far and `extra` the nodes of
// the walk in progress. Returns { alive(extra), budgetHit() }.
function makeBudget(maxWork, signal, done) {
  let expired = false;
  return {
    // Throws AbortError when the signal is aborted. False once the budget is used up (sticky).
    alive(extra = 0) {
      if (signal?.aborted) throw abortError();
      if (!expired && done() + extra >= maxWork) expired = true;
      return !expired;
    },
    budgetHit: () => expired,
  };
}

// Symmetric n-gram similarity of an input word and a candidate (higher = closer). Used ONLY as a tie-break between
// candidates of equal cost (step 6), after the semantic tie-breaks and the diacritic guard. Both words are case-folded
// (lowerString; ß is kept), code points are the units.
//   dice_n     = 2 * (multiset intersection of the n-grams of input and candidate) / (n-grams of input + n-grams of
//                candidate), n = 2 and 3; 0 when both have no n-grams of that size.
//   prefix     = common leading units, capped at 2 (SIM_PREFIX_CAP); suffix = common trailing units, capped at 4.
//   sim        = 0.5 * dice_2 + 0.5 * dice_3 + 0.05 * (min(prefix, 2) + min(suffix, 4))
//                - 0.05 * |len(input) - len(candidate)|        (rounded to 3 decimals)
// Symmetric: a candidate that keeps the input's own extra letters gains no more than one that drops them.
// Pure and deterministic; it runs only on the final candidate list (at most ~40 forms per call).
const SIM_DICE_WEIGHT = Object.freeze({ 2: 0.5, 3: 0.5 });
const SIM_AFFIX_STEP = 0.05;
const SIM_AFFIX_CAP = 4;
// The prefix bonus counts at most two shared leading units (A3): see the note above sim().
const SIM_PREFIX_CAP = 2;
const SIM_LENGTH_PENALTY = 0.05;

function ngramCounts(units, n) {
  const counts = new Map();
  for (let i = 0; i + n <= units.length; i++) {
    const gram = units.slice(i, i + n).join('');
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

function countTotal(counts) {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}

export function sim(input, candidate) {
  const a = Array.from(lowerString(input));
  const b = Array.from(lowerString(candidate));
  let score = 0;
  for (const n of [2, 3]) {
    const inInput = ngramCounts(a, n);
    const inCandidate = ngramCounts(b, n);
    const denominator = countTotal(inInput) + countTotal(inCandidate);
    if (denominator === 0) continue;
    let matched = 0;
    for (const [gram, count] of inInput) matched += Math.min(count, inCandidate.get(gram) ?? 0);
    score += SIM_DICE_WEIGHT[n] * ((2 * matched) / denominator);
  }
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length && suffix < b.length && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  score += SIM_AFFIX_STEP * (Math.min(prefix, SIM_PREFIX_CAP) + Math.min(suffix, SIM_AFFIX_CAP));
  score -= SIM_LENGTH_PENALTY * Math.abs(a.length - b.length);
  return round3(score);
}

// Diacritic fold for the umlaut guard: lower case, ä/ö/ü to a/o/u, ß to ss (so "Wändler" folds to "wandler", and
// "ernähren" and "ernahren" to the same form). Pure; same length rules do not matter (it is only compared for equality).
function diacriticFold(text) {
  return lowerString(text).replaceAll('ä', 'a').replaceAll('ö', 'o').replaceAll('ü', 'u').replaceAll('ß', 'ss');
}

function readLimit(value) {
  if (value === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 0) throw new RangeError('suggest: limit must be an integer >= 0');
  return value;
}

function readBudget(value) {
  if (value === undefined) return DEFAULT_BUDGET_MS;
  if (typeof value !== 'number' || !(value >= 0)) throw new RangeError('suggest: budgetMs must be a number >= 0');
  return value;
}

// ---- frequency prior from the artifact's rank classes (ROUND 2, K) ---------------------------------------------------
// Step 7 re-ranks the top FREQ_POOL forms of the step-6 list by the rank class of each form (orthos-de.ranks.bin through
// the engine's rankOf; no other data). Margin rule, promotion only:
//   adj(g) = cost(g) - FREQ_LAMBDA * max(0, S(g) - S(best) - FREQ_MARGIN)          (S in nats)
//   S(form) = ln(10) * zipf(class), zipf(class) = 2.00 + 0.36 * (class - 0.5) for class >= 1 (the mid point of the artifact's
//   wordfreq class). Class 0 (no data, rarer than the floor, or a compound that is not a dictionary key) has the fixed value
//   zipf 1.82: a neutral floor. With the promotion-only rule a class-0 form is never demoted, and it is never promoted over a
//   class-0 best. The whole word's rank is used (no min over parts: that broke wiederspiegeln in T2).
// Eligible: groups with cost <= cost(best) + FREQ_DELTA; the others keep their slots. The forced entry is never moved; nothing
// is added or removed; a regional twin pair stays adjacent. Without a rank table (rankOf not given) the list is unchanged.
export const FREQ_POOL = 12;
export const FREQ_DELTA = 0.5;
export const FREQ_LAMBDA = 0.2;
export const FREQ_MARGIN = 2.49;
export const RANK_ZIPF_EDGE = 2.0;
export const RANK_ZIPF_STEP = 0.36;
export const RANK_ZIPF_FLOOR = 1.82;

export function rankScore(cls) {
  if (!(cls >= 1)) return Math.LN10 * RANK_ZIPF_FLOOR;
  return Math.LN10 * (RANK_ZIPF_EDGE + RANK_ZIPF_STEP * (cls - 0.5));
}

// The group that the re-rank takes as its best (the first group with a form other than the forced one).
function bestRepOf(groups, forced) {
  for (const g of groups) {
    const forms = forced === null ? g.forms : g.forms.filter((f) => f !== forced);
    if (forms.length === 0) continue;
    return forms.includes(g.rep) ? g.rep : forms[0];
  }
  return null;
}

// Margin rule: S(best) + max(0, S(form) - S(best) - tau). The best form keeps its own score.
function marginScoreOf(scoreAt, bestRep, tau) {
  if (bestRep === null) return scoreAt;
  const s0 = scoreAt(bestRep);
  return (form) => s0 + Math.max(0, scoreAt(form) - s0 - tau);
}

// Re-ranks the groups of the first `size` forms (whole groups) by adj; returns the new group list (nothing added or removed).
export function rerankGroups(groups, { forced = null, size = FREQ_POOL, lambda, delta, scoreOf }) {
  const cleaned = [];
  for (const g of groups) {
    const forms = forced === null ? g.forms : g.forms.filter((f) => f !== forced);
    if (forms.length === 0) continue;
    const rep = forms.includes(g.rep) ? g.rep : forms[0];
    cleaned.push({ forms, cost: g.cost, rep });
  }
  let count = 0;
  let poolEnd = 0;
  while (poolEnd < cleaned.length && count < size) {
    count += cleaned[poolEnd].forms.length;
    poolEnd++;
  }
  if (poolEnd === 0) return cleaned;
  const pool = cleaned.slice(0, poolEnd);
  const best = pool[0];
  const bestScore = scoreOf(best.rep);
  const eligible = [];
  pool.forEach((g, i) => {
    if (g.cost <= best.cost + delta + 1e-9) eligible.push(i);
  });
  const adjusted = eligible.map((i) => {
    const g = pool[i];
    return { i, adj: g.cost - lambda * (scoreOf(g.rep) - bestScore) };
  });
  adjusted.sort((a, b) => a.adj - b.adj || a.i - b.i);
  const reranked = pool.slice();
  eligible.forEach((slot, n) => {
    reranked[slot] = pool[adjusted[n].i];
  });
  return [...reranked, ...cleaned.slice(poolEnd)];
}

/**
 * @param {{ isValid: Function, analyze: Function, dafsa: object, payloads: Uint32Array, meta?: object }} deps
 */
// useIndex (default true): false walks without the index shortcuts at all, the reference walk for identity tests.
export function createSuggester({
  isValid,
  analyze,
  dafsa,
  payloads,
  meta = {},
  regionalLinkers = [],
  ranks = null,
  useIndex = true,
} = {}) {
  // (ROUND 2) the engine's rankOf: rank class of a form (orthos-de.ranks.bin); null = no rank table, no frequency prior.
  const rankOfForm = typeof ranks === 'function' ? ranks : null;
  if (typeof isValid !== 'function') throw new TypeError('createSuggester: isValid must be a function');
  const linkerPairs = linkerPairsOf(regionalLinkers);
  if (typeof analyze !== 'function') throw new TypeError('createSuggester: analyze must be a function');
  if (!dafsa || typeof dafsa.lookup !== 'function' || typeof dafsa.step !== 'function') {
    throw new TypeError('createSuggester: dafsa must be a reader from createDafsa()');
  }
  if (!payloads || typeof payloads.length !== 'number')
    throw new TypeError('createSuggester: payloads must be a Uint32Array');
  const configs = REGIONS.map((code, r) => buildRegionConfig(code, r, meta ?? {}));
  // Per region: neighbour code units of each letter, and the try letters as code units (for the walk).
  const neighbourCodes = configs.map((cfg) => {
    const table = new Map();
    for (const [ch, list] of cfg.keyboard) table.set(ch.charCodeAt(0), new Set(list.map((x) => x.charCodeAt(0))));
    return table;
  });
  // W6-Nacharbeit: the try letters as a table over code units (1 = may be inserted or substituted), per region.
  const tryCodes = configs.map((cfg) => {
    const table = new Uint8Array(0x10000);
    for (const ch of cfg.tryLower) table[ch.charCodeAt(0)] = 1;
    return table;
  });
  let lastStats = Object.freeze({ budgetHit: false, isValidCalls: 0, walkNodes: 0 });

  // W6-Nacharbeit (suggestion speed): per automaton node, what occurs at or below it: bit 3k + r with k = 0 BEGIN,
  // 1 MIDDLE, 2 END (the role bit of the payload) and bit 9 + r a form the standalone walk can accept (STANDALONE,
  // REVIEWED or OFFICIAL, not NOSUGGEST), r the region. The mask may only say more than the walk's accept, never less
  // (FORBIDDEN, the policy bits and the CH ß rule are judged by accept). A walk accepts only such forms, so a subtree
  // without one holds none of its hits and is skipped. Targets have smaller ids than their sources (format
  // rule of dafsa.mjs), so one pass in id order computes the mask.
  // Also per node, the length of the shortest word below it (0 when a word ends at the node; 255 = none or longer): a
  // child whose shortest word ends below the walk's deepest depth holds no reportable node and is skipped.
  // W6-Nacharbeit-2 (time budget): the index is built in slices of INDEX_SLICE_NODES nodes in id order. Between slices
  // the caller's deadline is checked, so an interrupted build keeps its progress (indexNodes = the nodes 0 .. n-1 that
  // are final; a slice is never cut inside). A walk uses the shortcuts only when the index is complete (indexAdvance
  // returns true); before that it walks without them and reaches the same hits, only with more nodes visited.
  // Memory: roleMask (Uint16Array) and minRest (Uint8Array), 3 bytes per automaton node, allocated on first use.
  const INDEX_SLICE_NODES = 16384;
  let roleMask = null;
  let minRest = null;
  let indexNodes = 0;
  const indexTotal = dafsa.stats.nodes;
  const ROLE_ORDER = [BEGIN, MIDDLE, END];
  function indexInit() {
    if (roleMask === null && indexTotal > 0) {
      roleMask = new Uint16Array(indexTotal);
      minRest = new Uint8Array(indexTotal);
    }
  }
  function indexNode(node) {
    let m = 0;
    let shortest = 255;
    const end = dafsa.endTransition(node);
    for (let t = dafsa.firstTransition(node); t < end; t++) {
      if (dafsa.transitionLabel(t) === SEP_LABEL) {
        shortest = 0;
        const value = dafsa.valueAtNode(node);
        const payload = value >= 0 ? payloads[value] : undefined;
        if (payload !== undefined) {
          for (let k = 0; k < 3; k++)
            for (let r = 0; r < 3; r++) if (has(payload, ROLE_ORDER[k], r)) m |= 1 << (3 * k + r);
          for (let r = 0; r < 3; r++) {
            if (
              (has(payload, STANDALONE, r) || has(payload, REVIEWED, r) || isOfficial(payload)) &&
              !has(payload, NOSUGGEST, r)
            )
              m |= 1 << (9 + r);
          }
        }
      } else {
        const target = dafsa.transitionTarget(t);
        m |= roleMask[target];
        if (minRest[target] + 1 < shortest) shortest = minRest[target] + 1;
      }
    }
    roleMask[node] = m;
    minRest[node] = shortest;
  }
  // One slice of nodes (every node of the slice is final when the slice returns).
  function indexSlice() {
    const end = Math.min(indexTotal, indexNodes + INDEX_SLICE_NODES);
    for (let node = indexNodes; node < end; node++) indexNode(node);
    indexNodes = end;
  }
  // Builds slices while keepGoing() holds (checked before each slice). True when the index is complete.
  function indexAdvance(keepGoing) {
    indexInit();
    while (indexNodes < indexTotal) {
      if (!keepGoing()) return false;
      indexSlice();
    }
    return true;
  }
  const roleBit = (role, r) => 1 << (3 * ROLE_ORDER.indexOf(role) + r);
  const standaloneBit = (r) => 1 << (9 + r);

  function suggest(input, region, options = {}) {
    const opts = options ?? {};
    const limit = readLimit(opts.limit);
    const budgetMs = readBudget(opts.budgetMs);
    const signal = opts.signal;
    if (signal?.aborted) throw abortError();
    const r = regionIndex(region);
    if (typeof input !== 'string') return [];
    const word = input.normalize('NFC');
    if (word.length === 0 || word.length > MAX_WORD_UNITS || limit === 0) return [];

    const cfg = configs[r];
    const nbCodes = neighbourCodes[r];
    const tryCode = tryCodes[r];
    const cls = caseClass(word);
    const len = word.length;
    const verdicts = new Map();
    const compoundVerdicts = new Map();
    const found = new Map();
    let validations = 0;
    let walkNodes = 0;
    let forced = null;
    const clock = makeBudget(Math.round(budgetMs * WORK_UNITS_PER_MS), signal, () => validations + walkNodes);

    // ---- dictionary and shape rules -------------------------------------------------------------------------------

    const excludedBits = (payload) =>
      has(payload, NOSUGGEST, r) ||
      has(payload, FORBIDDEN, r) ||
      has(payload, KNOWN_MISSPELLING, r) ||
      has(payload, HISTORICAL, r);

    // Verdict of a dictionary entry (payload) for its form, no case or hyphen rule: { standalone, inflected, universal }.
    function payloadVerdict(payload, form) {
      if (payload === undefined || excludedBits(payload) || !validForm(payload, r, form)) return null;
      return {
        standalone: has(payload, STANDALONE, r),
        inflected: has(payload, INFLECTED, r),
        universal: REGIONS.every((_, s) => validForm(payload, s, form)),
      };
    }

    // A dictionary form, exact (no case or hyphen rule), or null.
    function dictVerdict(form) {
      const value = dafsa.lookup(form);
      return value < 0 ? null : payloadVerdict(payloads[value], form);
    }

    // ALL-CAPS form X is valid when its init-cap or lower-case dictionary form is valid (as in casing.mjs).
    // The capital sharp s (U+1E9E) is read as ß, and an ss / ß equivalence is tried (STRASSE for Straße).
    function allCapsVerdict(upper) {
      const lower = lowerString(upper.replaceAll('ẞ', 'ß'));
      const readings = [...new Set([lower, lower.replaceAll('ß', 'ss'), lower.replaceAll('ss', 'ß')])];
      for (const reading of readings) {
        const verdict = dictVerdict(initCap(reading)) ?? dictVerdict(reading);
        if (verdict !== null) return verdict;
      }
      return null;
    }

    // The case of a candidate: an upper-case letter only at the start of a word (start, after '-' or ' ').
    // ALL-CAPS input: no lower-case letter at all.
    function caseShapeOk(form) {
      // Regelwerk 2024 § 25 E3: a lower-case ß is not used in all-caps words ("FUß" is invalid, "FUSS" and "FUẞ" are).
      if (cls === ALLCAP) return form === upperString(form) && !form.includes('ß');
      for (let i = 1; i < form.length; i++) {
        if (isUpperCh(form.charAt(i))) {
          const before = form.charAt(i - 1);
          if (before !== '-' && before !== ' ') return false;
        }
      }
      return true;
    }

    // A hyphen is a break only inside a compound: no leading or trailing hyphen, no empty part.
    function hyphenShapeOk(form) {
      return !form.startsWith('-') && !form.endsWith('-') && !form.includes('--');
    }

    // Every part of a hyphen form is a standalone word (as written or init-capitalised), like a split part.
    function hyphenPartsOk(form) {
      return !form.includes('-') || form.split('-').every((part) => partForm(part) !== null);
    }

    // Verdict for a dictionary candidate (no isValid call): { standalone, inflected, universal } or null.
    function judgeForm(form) {
      if (verdicts.has(form)) return verdicts.get(form);
      let verdict = null;
      if (
        form.length > 0 &&
        form.length <= MAX_WORD_UNITS &&
        form !== word &&
        !cfg.known.has(form) &&
        caseShapeOk(form) &&
        hyphenShapeOk(form) &&
        hyphenPartsOk(form)
      ) {
        verdict = dictVerdict(form) ?? (cls === ALLCAP && form === upperString(form) ? allCapsVerdict(form) : null);
      }
      verdicts.set(form, verdict);
      return verdict;
    }

    // Verdict for a compound candidate that is not a standalone dictionary form: isValid (the engine decides).
    function judgeCompound(form) {
      if (compoundVerdicts.has(form)) return compoundVerdicts.get(form);
      let verdict = null;
      if (
        form.length > 0 &&
        form.length <= MAX_WORD_UNITS &&
        form !== word &&
        !cfg.known.has(form) &&
        caseShapeOk(form) &&
        hyphenShapeOk(form) &&
        hyphenPartsOk(form)
      ) {
        const value = dafsa.lookup(form);
        const excluded = value >= 0 && payloads[value] !== undefined && excludedBits(payloads[value]);
        if (!excluded && validations < VALIDATION_CAP && clock.alive()) {
          validations++;
          if (isValid(form, region)) verdict = COMPOUND_FLAGS;
        }
      }
      compoundVerdicts.set(form, verdict);
      return verdict;
    }

    // ---- regional twins (step 6b) ---------------------------------------------------------------------------------

    // Validity of a form in DE, AT and CH (isValid, cached per call; each call counts against VALIDATION_CAP).
    const regionValidityCache = new Map();
    function regionValidity(form) {
      let value = regionValidityCache.get(form);
      if (value === undefined) {
        value = REGIONS.map((code) => {
          if (validations >= VALIDATION_CAP) return false;
          validations++;
          return isValid(form, code) === true;
        });
        regionValidityCache.set(form, value);
      }
      return value;
    }

    // A twin is kept when it is valid in some region, is not excluded (FORBIDDEN, NOSUGGEST, KNOWN_MISSPELLING, HISTORICAL)
    // in the primary region r, and passes the same shape rules as a candidate.
    function twinUsable(twin) {
      if (
        twin.length === 0 ||
        twin.length > MAX_WORD_UNITS ||
        !caseShapeOk(twin) ||
        !hyphenShapeOk(twin) ||
        !hyphenPartsOk(twin)
      ) {
        return false;
      }
      if (cfg.known.has(twin) || cfg.historical.has(twin)) return false;
      const value = dafsa.lookup(twin);
      if (value >= 0 && payloads[value] !== undefined && excludedBits(payloads[value])) return false;
      const status = analyze(twin, REGIONS[r])?.status;
      if (status === 'known_misspelling' || status === 'historical') return false;
      return regionValidity(twin).some(Boolean);
    }

    // The other spelling of a linking pair, or null. The pair is checked on the linking form first; a form that starts
    // with the linking form is never read as stem + rest (that would give a wrong twin).
    // Returns { twin, cIsLinking, linkingFirst } or null: linkingFirst is true/false when the pair names its regions
    // (the linking form comes first when r is one of them), null otherwise (the order then follows validity).
    function twinOf(form) {
      for (const pair of linkerPairs) {
        const spelled = pairSpellingOf(form, pair, cls === ALLCAP, r);
        if (spelled === null || spelled.twin === word || spelled.twin === form) continue;
        if (twinUsable(spelled.twin)) return spelled;
      }
      return null;
    }

    function record(form, cost, flags) {
      const prev = found.get(form);
      if (prev === undefined || cost < prev.cost) found.set(form, { form, cost, ...flags });
    }

    function hyphenFloor(form, cost) {
      return form.includes('-') ? Math.max(cost, COST.SPLIT_HYPHEN) : cost;
    }

    // Case pattern of the input applied to a candidate, as the list of candidate forms to judge.
    // ALL-CAPS input: the upper-case form with SS for ß first, then the form with the capital sharp s (ẞ).
    // INITCAP input: the capitalised form of a lower-case candidate (kept as the candidate when that is not valid).
    function caseForms(raw) {
      if (cls === ALLCAP) {
        const upper = upperString(raw);
        const ss = upper.replaceAll('ß', 'SS');
        const cap = upper.replaceAll('ß', 'ẞ');
        return [...new Set([ss, cap])].filter((form) => judgeForm(form) !== null);
      }
      if (cls === INITCAP && raw.length > 0 && isLowerLetter(raw.charAt(0))) {
        const cap = capitalise(raw);
        if (cap !== raw && judgeForm(cap) !== null) return [cap];
      }
      return [raw];
    }

    // A dictionary candidate. verdictOfRaw: the verdict the walk computed for raw (used when the case does not change).
    // allowCompound: a candidate that is not a dictionary form may still be valid as a compound (isValid decides).
    function offerDict(raw, cost, verdictOfRaw, allowCompound = false) {
      for (const form of caseForms(raw)) {
        if (form === word) continue;
        let verdict;
        if (form === raw && verdictOfRaw !== undefined) {
          verdict = caseShapeOk(form) && hyphenShapeOk(form) && hyphenPartsOk(form) ? verdictOfRaw : null;
        } else {
          verdict = judgeForm(form) ?? (allowCompound ? judgeCompound(form) : null);
        }
        if (verdict !== null) record(form, round3(hyphenFloor(form, cost)), verdict);
      }
    }

    // A compound candidate: a dictionary form if it is one, otherwise validated with isValid.
    function offerCompound(form, cost) {
      if (form === word) return;
      const verdict = judgeForm(form) ?? judgeCompound(form);
      if (verdict !== null) record(form, round3(hyphenFloor(form, cost)), verdict);
    }

    // INITCAP input: the form shown for a lower-case candidate, capitalised when the capital form is valid (step 7). The
    // engine reads a capital first letter through the lower-case key (check("Ihm") is check("ihm")); the capital form is
    // still judged here, as a dictionary form or by isValid. An invalid capital keeps the candidate as it is.
    function initCapShown(form) {
      if (!isLowerLetter(form.charAt(0))) return form;
      const cap = capitalise(form);
      if (cap === form || !caseShapeOk(cap) || !hyphenShapeOk(cap) || !hyphenPartsOk(cap)) return form;
      if (judgeForm(cap) !== null) return cap;
      if (validations >= VALIDATION_CAP) return form;
      validations++;
      return isValid(cap, region) === true ? cap : form;
    }

    // A lower-case form shown in place of a candidate (step 7) must be valid itself: a dictionary form, or valid by isValid.
    function lowerShownValid(form) {
      if (judgeForm(form) !== null) return true;
      if (validations >= VALIDATION_CAP) return false;
      validations++;
      return isValid(form, region) === true;
    }

    // A dictionary form usable as a split part: standalone in the region, not a meta known misspelling.
    function standalonePart(part) {
      if (part.length < MIN_PART_UNITS || part.length > MAX_WORD_UNITS || cfg.known.has(part)) return false;
      const value = dafsa.lookup(part);
      if (value < 0) return false;
      const payload = payloads[value];
      return payload !== undefined && validForm(payload, r, part);
    }

    // The part as it is, or its init-cap form (German nouns are capitalised: "dasjahr" → "das Jahr"); null if neither.
    function partForm(part) {
      if (standalonePart(part)) return part;
      const cap = capitalise(part);
      return cap !== part && standalonePart(cap) ? cap : null;
    }

    // A compound part with the given role (BEGIN or END) or a standalone word.
    function partOk(part, role) {
      if (part.length < MIN_PART_UNITS || part.length > MAX_WORD_UNITS || cfg.known.has(part)) return false;
      const value = dafsa.lookup(part);
      if (value < 0) return false;
      const payload = payloads[value];
      return payload !== undefined && (compoundRole(payload, role, r) || validForm(payload, r, part));
    }

    // ---- the weighted walk (A) ------------------------------------------------------------------------------------

    // Weighted Damerau walk over the automaton. variants: [{ chars, base }] (chars: code units; base: the cost of the
    // variant). Enumerates the dictionary words w with a verdict from accept(payload, w) and base + weight(w) <= budget,
    // visiting only automaton nodes. Rows are kept per variant and dictionary depth. A variant is active below a node
    // while one of the last two rows is within its limit: rows never decrease along a path (two-row bound), so an
    // inactive variant has no hit below. Returns [{ form, weight, verdict }].
    function walkDictionary(variants, budget, accept, needRole = 0) {
      // The shortcuts (role mask, shortest word) need the complete index. The walk without them yields the same hits but visits more nodes, so a
      // half-built index would make the work count (and with it the budget cut-off) depend on earlier calls. The index is therefore always completed
      // here (about 20 ms once per suggester; prewarm() does it in the background beforehand).
      const indexed = useIndex && indexAdvance(() => true);
      const subtree = indexed ? roleMask : null;
      const shortestBelow = indexed ? minRest : null;
      const V = variants.length;
      const codes = variants.map((v) => Array.from(v.chars, (ch) => ch.charCodeAt(0)));
      const lowCodes = codes.map((cs) => cs.map(lowerCodeOf));
      const lengths = codes.map((cs) => cs.length);
      const maxLen = Math.max(0, ...lengths);
      const maxDepth = maxLen + 2;
      const depths = maxDepth + 1;
      const stride = maxLen + 1;
      const limits = variants.map((v) => budget - v.base);
      // Cells above limit + WALK_BAND_TOL cannot reach a hit (see the band note below); the tolerance only keeps float noise.
      const bounds = limits.map((limit) => limit + WALK_BAND_TOL);
      const bases = variants.map((v) => v.base);
      const delCost = codes.map((cs) => {
        const out = new Float64Array(cs.length);
        for (let j = 0; j < cs.length; j++) {
          out[j] =
            (j > 0 && cs[j] === cs[j - 1]) || (j < cs.length - 1 && cs[j] === cs[j + 1])
              ? COST.DELETE_DOUBLE
              : COST.DELETE;
        }
        return out;
      });
      const nbSets = lowCodes.map((lc) => lc.map((c) => nbCodes.get(c) ?? EMPTY_SET));
      // Substitution costs of all variants for one dictionary label, flat: variant v occupies offsets[v] .. + lengths[v].
      const offsets = new Int32Array(V);
      let total = 0;
      for (let v = 0; v < V; v++) {
        offsets[v] = total;
        total += lengths[v];
      }
      const stamp = nextSubWalk();
      let poolUsed = 0;
      const subRowOf = (label, dl, insertable) => {
        if (SUB_STAMP[label] === stamp) return subPool[SUB_SLOT[label]];
        let row = subPool[poolUsed];
        if (row === undefined || row.length !== total) {
          row = new Float64Array(total);
          subPool[poolUsed] = row;
        }
        {
          for (let v = 0; v < V; v++) {
            const cs = codes[v];
            const lc = lowCodes[v];
            const nb = nbSets[v];
            const o = offsets[v];
            for (let j = 0; j < lengths[v]; j++) {
              if (cs[j] === label) row[o + j] = 0;
              else if (lc[j] === dl) row[o + j] = COST.CASE;
              else if (nb[j].has(dl)) row[o + j] = COST.NEIGHBOUR;
              else row[o + j] = insertable ? COST.TRY : Infinity;
            }
          }
          SUB_STAMP[label] = stamp;
          SUB_SLOT[label] = poolUsed;
          poolUsed += 1;
        }
        return row;
      };
      // Rows are flat: the row of variant v at dictionary depth k starts at (v * depths + k) * stride. Only the band of a
      // row is valid: the cells from bandLo to bandHi (inclusive; empty when lo > hi). Every other cell of the row is above
      // its bound (read as Infinity). rowMin is the least computed cell of the row.
      const cells = walkRowScratch(V * depths * stride);
      const rowMin = new Float64Array(V * depths).fill(Infinity);
      const bandLo = new Int32Array(V * depths).fill(1);
      const bandHi = new Int32Array(V * depths);
      for (let v = 0; v < V; v++) {
        const id = v * depths;
        const at = id * stride;
        const dv = delCost[v];
        cells[at] = 0;
        for (let j = 1; j <= lengths[v]; j++) cells[at + j] = cells[at + j - 1] + dv[j - 1];
        let hi = 0;
        for (let j = 1; j <= lengths[v] && cells[at + j] <= bounds[v]; j++) hi = j;
        bandLo[id] = 0;
        bandHi[id] = hi;
        rowMin[id] = 0;
      }
      const dictCodes = [];
      const dictLow = [];
      const hits = [];
      // W6-Nacharbeit: the active variants of each depth as a list. A variant inactive at a node has an Infinity row below
      // it, so it is inactive at every descendant: a child's active variants are among its parent's, and only those rows
      // are computed or read (the walk before set the rows of the inactive variants to Infinity on every transition).
      const actIdx = Array.from({ length: depths }, () => new Int32Array(V));
      const actCnt = new Int32Array(depths);
      let visits = 0;
      let stopped = false;

      const visit = (node, k) => {
        visits++;
        if ((visits & 63) === 0 && !clock.alive(visits)) stopped = true;
        if (stopped) return;
        const idx = actIdx[k];
        let cnt = 0;
        if (k === 0) {
          for (let v = 0; v < V; v++) if (rowMin[v * depths] <= limits[v]) idx[cnt++] = v;
        } else {
          const pIdx = actIdx[k - 1];
          const pCnt = actCnt[k - 1];
          for (let i = 0; i < pCnt; i++) {
            const v = pIdx[i];
            const id = v * depths + k;
            if (rowMin[id] <= limits[v] || rowMin[id - 1] <= limits[v]) idx[cnt++] = v;
          }
        }
        actCnt[k] = cnt;
        if (cnt === 0) return;
        if (k > 0) {
          const value = dafsa.valueAtNode(node);
          const payload = value >= 0 ? payloads[value] : undefined;
          if (payload !== undefined) {
            let best = Infinity;
            for (let i = 0; i < cnt; i++) {
              const v = idx[i];
              const id = v * depths + k;
              if (rowMin[id] <= limits[v]) {
                const n = lengths[v];
                const cell = bandLo[id] <= n && n <= bandHi[id] ? cells[id * stride + n] : Infinity;
                best = Math.min(best, cell + bases[v]);
              }
            }
            const weight = round3(best);
            if (weight <= budget + 1e-9) {
              const form = String.fromCharCode(...dictCodes);
              const verdict = accept(payload, form);
              if (verdict !== null) hits.push({ form, weight, verdict });
            }
          }
        }
        if (k === maxDepth) return;
        const hasPrev = k >= 1;
        const prevCode = hasPrev ? dictCodes[k - 1] : -1;
        const prevLow = hasPrev ? dictLow[k - 1] : -1;
        const nk = k + 1;
        const end = dafsa.endTransition(node);
        for (let t = dafsa.firstTransition(node); t < end; t++) {
          const label = dafsa.transitionLabel(t);
          if (label === SEP_LABEL) continue;
          const target = dafsa.transitionTarget(t);
          if (
            indexed &&
            ((needRole !== 0 && (subtree[target] & needRole) === 0) || k + 1 + shortestBelow[target] > maxDepth)
          )
            continue;
          const dl = lowerCodeOf(label);
          const insertable = tryCode[dl] === 1;
          const insertion = !insertable ? Infinity : hasPrev && prevLow === dl ? COST.INSERT_DOUBLE : COST.INSERT;
          const sub = subRowOf(label, dl, insertable);
          for (let i = 0; i < cnt; i++) {
            const v = idx[i];
            const id = v * depths + k;
            const nid = id + 1;
            // Child row (depth nk) from row k (prev) and, for a transposition, row k - 1. Cell j is computed from the
            // cells j-1 and j of row k, the cell j of row k - 1 (transposition) and its left neighbour; a cell outside a
            // band reads as Infinity. The computed range starts at the first cell that can be finite and runs until the
            // row has left the bound for good.
            const o = offsets[v];
            const cs = codes[v];
            const dv = delCost[v];
            const n = lengths[v];
            const pLo = bandLo[id];
            const pHi = bandHi[id];
            const qLo = hasPrev ? bandLo[id - 1] : 1;
            const qHi = hasPrev ? bandHi[id - 1] : 0;
            const qOk = qLo <= qHi;
            let a = pLo <= pHi ? pLo : n + 1;
            if (qOk && qLo + 2 < a) a = qLo + 2;
            const pBase = id * stride;
            const qBase = (id - 1) * stride;
            const outBase = nid * stride;
            const bound = bounds[v];
            let newLo = -1;
            let newHi = -1;
            let outMin = Infinity;
            let prevOut = Infinity;
            let j = a;
            if (j === 0) {
              const up0 = pLo <= 0 && 0 <= pHi ? cells[pBase] : Infinity;
              const val0 = up0 + insertion;
              cells[outBase] = val0;
              if (val0 < outMin) outMin = val0;
              if (val0 <= bound) {
                newLo = 0;
                newHi = 0;
              }
              prevOut = val0;
              j = 1;
            }
            const reachPrev = pLo <= pHi ? pHi + 1 : -1;
            const reachSwap = qOk ? qHi + 2 : -1;
            const reach = reachPrev > reachSwap ? reachPrev : reachSwap;
            for (; j <= n; j++) {
              if (j > reach && prevOut > bound) break;
              const diag = pLo <= j - 1 && j - 1 <= pHi ? cells[pBase + j - 1] : Infinity;
              const up = pLo <= j && j <= pHi ? cells[pBase + j] : Infinity;
              let val = diag + sub[o + j - 1];
              const ins = up + insertion;
              if (ins < val) val = ins;
              const del = prevOut + dv[j - 1];
              if (del < val) val = del;
              if (hasPrev && j >= 2 && prevCode === cs[j - 1] && label === cs[j - 2]) {
                const x = j - 2;
                const swap = qLo <= x && x <= qHi ? cells[qBase + x] + COST.TRANSPOSE : Infinity;
                if (swap < val) val = swap;
              }
              cells[outBase + j] = val;
              if (val < outMin) outMin = val;
              if (val <= bound) {
                if (newLo < 0) newLo = j;
                newHi = j;
              }
              prevOut = val;
            }
            if (newLo < 0) {
              bandLo[nid] = 1;
              bandHi[nid] = 0;
            } else {
              bandLo[nid] = newLo;
              bandHi[nid] = newHi;
            }
            rowMin[nid] = outMin;
          }
          let childActive = false;
          for (let i = 0; i < cnt && !childActive; i++) {
            const v = idx[i];
            childActive = rowMin[v * depths + nk] <= limits[v] || rowMin[v * depths + k] <= limits[v];
          }
          if (!childActive) continue;
          dictCodes.push(label);
          dictLow.push(dl);
          visit(target, nk);
          dictCodes.pop();
          dictLow.pop();
          if (stopped) return;
        }
      };
      visit(dafsa.root, 0);
      walkNodes += visits;
      return hits;
    }

    // REP and MAP rewrites of a form, one occurrence at a time and all occurrences at once (case of the segment kept).
    function patternForms(form) {
      const out = [];
      const lowered = lowerString(form);
      const emit = (from, to, rewriteBase, grapheme = false) => {
        const base = from === 'ß' && to === 'ss' ? cfg.sharpToSs : rewriteBase;
        const pattern = lowerString(from);
        const at = [];
        for (let p = lowered.indexOf(pattern); p !== -1; p = lowered.indexOf(pattern, p + 1)) at.push(p);
        if (at.length === 0) return;
        for (const p of at) {
          out.push({
            form: form.slice(0, p) + caseLikeSegment(form.slice(p, p + from.length), to) + form.slice(p + from.length),
            base,
            grapheme,
          });
        }
        if (at.length >= 2) {
          let all = '';
          let last = 0;
          for (const p of at) {
            if (p < last) continue;
            all += form.slice(last, p) + caseLikeSegment(form.slice(p, p + from.length), to);
            last = p + from.length;
          }
          out.push({ form: all + form.slice(last), base, grapheme });
        }
      };
      // One written s for ß, one occurrence at a time ("Strase" → "Straße", "Fus" → "Fuß", "grose" → "große"). DE and AT
      // only (CH writes no ß). Not at the word start and not inside an "ss" (the ss → ß rewrite covers that).
      if (r !== 2 && cls !== ALLCAP) {
        for (let p = 1; p < lowered.length; p++) {
          if (lowered.charAt(p) !== 's' || form.charAt(p) !== 's') continue;
          if (lowered.charAt(p - 1) === 's' || lowered.charAt(p + 1) === 's') continue;
          out.push({ form: `${form.slice(0, p)}ß${form.slice(p + 1)}`, base: SINGLE_SHARP_COST, single: true });
        }
      }
      for (const [from, to] of cfg.rep) emit(from, to, COST.REP);
      for (const [a, b] of cfg.map) {
        emit(a, b, COST.MAP);
        emit(b, a, COST.MAP);
      }
      // W7 GL-7a: graphem overlay (meta.graphem); flagged, so walkVariants caps these variants on their own.
      for (const [from, to] of cfg.graphem.rep) emit(from, to, COST.REP, true);
      for (const [a, b] of cfg.graphem.map) {
        emit(a, b, COST.MAP, true);
        emit(b, a, COST.MAP, true);
      }
      // W7 GL-7a: einseitige Graphem-Regeln mit Kosten MAP (nur Eingabe a, Vorschlag b), siehe graphem-gl7a.json (map1).
      for (const [a, b] of cfg.graphem.map1) emit(a, b, COST.MAP, true);
      // W7 GL-7a Runde 2: verankerte Graphemregeln, einseitig. start1 nur am Wortanfang, end1 nur am Wortende.
      for (const [from, to] of cfg.graphem.start1) {
        if (lowered.length > from.length && lowered.startsWith(lowerString(from)))
          out.push({
            form: caseLikeSegment(form.slice(0, from.length), to) + form.slice(from.length),
            base: COST.MAP,
            grapheme: true,
          });
      }
      for (const [from, to] of cfg.graphem.end1) {
        const at = lowered.length - from.length;
        if (at > 0 && lowered.endsWith(lowerString(from)))
          out.push({ form: form.slice(0, at) + caseLikeSegment(form.slice(at), to), base: COST.MAP, grapheme: true });
      }
      // W7 RP-S: Ablaut im Stamm eines Partizips II („gelofen“ → „gelaufen“), eine Graphem-Regel je Ablautstelle.
      for (const { start, end, to } of ablautPartizipStellen(lowered)) {
        out.push({
          form: form.slice(0, start) + caseLikeSegment(form.slice(start, end), to) + form.slice(end),
          base: COST.REP,
          grapheme: true,
        });
      }
      return out;
    }

    // Variants of the input for the walk: the input; for ALL-CAPS input also its init-cap form (cost 0); and the
    // REP / MAP rewrites of each (cost of the rewrite added). Duplicates keep the cheapest base.
    function walkVariants() {
      const seeds = [{ form: word, base: 0 }];
      if (cls === ALLCAP) seeds.push({ form: initCap(lowerString(word)), base: 0 });
      const best = new Map();
      // Single s → ß variants have their own cap, so they never displace the REP / MAP variants (the cap of 12).
      const singles = new Map();
      const graphemes = new Map();
      const put = (map, form, base) => {
        if (form.length === 0) return;
        const prev = map.get(form);
        if (prev === undefined || base < prev) map.set(form, base);
      };
      for (const { form, base } of seeds) {
        put(best, form, base);
        for (const rewrite of patternForms(form)) {
          if (rewrite.single === true) put(singles, rewrite.form, base + rewrite.base);
          else if (rewrite.grapheme === true) put(graphemes, rewrite.form, base + rewrite.base);
          else put(best, rewrite.form, base + rewrite.base);
        }
      }
      const capped = (map, cap) =>
        [...map.entries()]
          .filter(([, base]) => base <= WALK_BUDGET)
          .sort((a, b) => a[1] - b[1] || compareUnits(a[0], b[0]))
          .slice(0, cap);
      const mainVariants = capped(best, VARIANT_CAP);
      const singleVariants = capped(
        new Map([...singles].filter(([form]) => !best.has(form))),
        SINGLE_SHARP_VARIANT_CAP
      );
      const graphemeVariants = capped(new Map([...graphemes].filter(([form]) => !best.has(form))), GRAPHEM_VARIANT_CAP);
      // W7 GL-7a Runde 2: zweite Graphemstufe auf den ersten Graphemvarianten (Kosten addieren sich).
      const graphemeTwo = new Map();
      const graphemeSeeds = capped(graphemes, GRAPHEM_VARIANT_CAP);
      for (const [form1, base1] of graphemeSeeds) {
        for (const rewrite of patternForms(form1)) {
          if (rewrite.grapheme !== true || rewrite.single === true) continue;
          if (best.has(rewrite.form) || graphemes.has(rewrite.form)) continue;
          const cost = base1 + rewrite.base;
          const prev = graphemeTwo.get(rewrite.form);
          if (prev === undefined || cost < prev) graphemeTwo.set(rewrite.form, cost);
        }
      }
      const graphemeTwoVariants = capped(graphemeTwo, GRAPHEM2_VARIANT_CAP);
      return [...mainVariants, ...singleVariants, ...graphemeVariants, ...graphemeTwoVariants].map(([form, base]) => ({
        chars: form.split(''),
        base,
      }));
    }

    // Cost of a walk hit: a one-operation hit costs its weight; a heavier hit is a two-operation form (+0.2).
    const walkCost = (weight) => (weight > ONE_OP_LIMIT ? weight + COST.DISTANCE2_EXTRA : weight);

    // ---- the steps -------------------------------------------------------------------------------------------------

    // Step 1: known misspelling (its policy canonical) and historical spelling (its reformed form, "Fluß" -> "Fluss"),
    // both from the artifact meta; the first is suggestion #1.
    function knownStep() {
      if (!clock.alive()) return;
      const analysis = analyze(word, region);
      const status = analysis?.status;
      const table = status === 'known_misspelling' ? cfg.known : status === 'historical' ? cfg.historical : null;
      if (table === null) return;
      const canonical = table.get(word) ?? (typeof analysis.form === 'string' ? table.get(analysis.form) : undefined);
      if (canonical !== undefined && canonical !== word && judgeForm(canonical) !== null) forced = canonical;
    }

    // Step 2: whole-word case variants (case fixes of cost 0.1). For input with mixed case ("HausTür", "BahnHof") the
    // variant may also be a compound that isValid accepts ("Haustür" is no dictionary entry). Other input keeps the
    // dictionary rule: a compound reading of a lower-case word ("Wiederspiegeln") is a spelling error, not a case error.
    function caseStep() {
      if (!clock.alive()) return;
      const lower = lowerString(word);
      const cap = initCap(word);
      const compound = cls === HUHCAP;
      offerDict(lower, COST.CASE, undefined, compound);
      offerDict(cap, COST.CASE, undefined, compound);
      if (cls === NOCAP) offerCapCompound(cap);
      if (cfg.checkSharps) {
        // ß for ss is a spelling rule, not a case rule: a compound reading ("Fußball" for "Fussball") is judged by isValid.
        for (const variant of sharpVariants(lower)) offerDict(variant, COST.CASE, undefined, true);
        for (const variant of sharpVariants(cap)) offerDict(variant, COST.CASE, undefined, true);
      }
    }

    // Lower-case input: the init-cap whole word is a candidate when it is a compound that isValid accepts (cost CAP_COMPOUND).
    // A dictionary form is handled by caseStep at COST.CASE.
    function offerCapCompound(cap) {
      if (cap === word || judgeForm(cap) !== null) return;
      const verdict = judgeCompound(cap);
      if (verdict !== null) record(cap, nounHeaded(cap) ? COST.CAP_COMPOUND : COST.CAP_COMPOUND_ADJECTIVE, verdict);
    }

    // OT3 round 2: the compound reading has a noun head: its last part (the engine's split) is no adjective element (-los, -lich, -ig ...: istAdjektivEndglied of the
    // compound rules). "Abendbrot", "Sonnenbrille", "Mausfalle" have one; "Rücksichtlose" (Rück + sicht + lose) is an adjective form read as a noun. Without a split the
    // compound keeps the noun cost.
    function nounHeaded(cap) {
      const parts = analyze(cap, region)?.parts;
      if (!Array.isArray(parts) || parts.length < 2) return true;
      const last = String(parts[parts.length - 1] ?? '');
      return last === '' || !istAdjektivEndglied(last);
    }

    // Step 2b: the whole word with every ß written ss (cost SHARP_TO_SS; 0.2 in CH, where ß is never written). Judged
    // as a dictionary form or, for a compound, by isValid: "Maßnahme" → "Massnahme" and "Spaßvogel" → "Spassvogel" in CH.
    function sharpStep() {
      if (!word.includes('ß') || cls === HUHCAP || !clock.alive()) return;
      const form = cls === ALLCAP ? upperString(word).replaceAll('ß', 'SS') : word.replaceAll('ß', 'ss');
      if (form !== word) offerCompound(form, cfg.sharpToSs);
    }

    // Step 3 (A): standalone dictionary forms from the walk, cheapest first. The walk with budget 1.0 is complete for
    // all one-operation forms (cost <= 1.0) and runs first. The walk with budget 2.0 (two-operation forms, cost >= 1.2)
    // runs last, and only when fewer than `limit` candidates cost <= 1.0 exist: the ranking puts every cost <= 1.0
    // candidate first, so it cannot change the output then. NOT exact with the frequency prior (step 6c): a two-operation
    // form (cost 1.3, e.g. "nichts" for "Nichtes") can be promoted above cost-1.0 forms, so the limit can change the first
    // suggestion (W6-Nacharbeit-2 finding, handoff/B/HANDOFF.md; the gate is not changed here).
    const standaloneAccept = (payload, form) => (excludedBits(payload) ? null : payloadVerdict(payload, form));
    // W6-Nacharbeit (suggestion speed): the two walks are one. The walk with budget 2.0 runs here; its hits with weight
    // <= 1.0 (exactly the hits of a walk with budget 1.0: the same cells, see walkDictionary) are offered now, the others
    // are kept for walkFullStep, which offers them in the walk's order when it would have walked (it ran in 96 % of the V2
    // error cases, so the separate 1.0 walk was mostly repeated work). Re-offering a hit already offered changes nothing
    // (record keeps the lower cost), so the candidates are the same; only under a running-out time budget the work order
    // differs (the 2.0 walk now runs before the splits and compounds).
    let walkVariantsCache = null;
    let walkRestHits = null;
    function walkCheapStep() {
      if (!clock.alive()) return;
      walkVariantsCache = walkVariants();
      walkRestHits = [];
      for (const hit of walkDictionary(walkVariantsCache, WALK_BUDGET, standaloneAccept, standaloneBit(r))) {
        if (hit.weight <= ONE_OP_LIMIT + 1e-9) offerDict(hit.form, walkCost(hit.weight), hit.verdict);
        else walkRestHits.push(hit);
      }
    }
    function walkFullStep() {
      if (walkVariantsCache === null || !clock.alive()) return;
      if (cheapCount() + (forced !== null ? 1 : 0) >= limit) return;
      for (const hit of walkRestHits) offerDict(hit.form, walkCost(hit.weight), hit.verdict);
    }

    // Step 3c: only when no candidate with cost <= 2.2 (weight <= 2.0) exists at all, a walk up to weight 2.5 (costs up
    // to 2.7) for words with three or more edits. Otherwise the search is not extended.
    function walkExtendedStep() {
      if (walkVariantsCache === null || !clock.alive()) return;
      for (const c of found.values()) if (c.cost <= WALK_BUDGET + COST.DISTANCE2_EXTRA) return;
      for (const hit of walkDictionary(walkVariantsCache, EXTENDED_WALK_BUDGET, standaloneAccept, standaloneBit(r))) {
        offerDict(hit.form, walkCost(hit.weight), hit.verdict);
      }
    }

    // Number of candidates recorded so far with cost <= 1.0.
    function cheapCount() {
      let count = 0;
      for (const c of found.values()) if (c.cost <= ONE_OP_LIMIT) count++;
      return count;
    }

    // Step 4: split into two words.
    function splitStep() {
      for (let p = MIN_PART_UNITS; p <= len - MIN_PART_UNITS; p++) {
        if (!clock.alive()) return;
        const leftForm = partForm(word.slice(0, p));
        const rightForm = partForm(word.slice(p));
        if (leftForm === null || rightForm === null) continue;
        const phrase = `${leftForm} ${rightForm}`;
        if (phrase !== word) record(phrase, round3(COST.SPLIT_SPACE), PHRASE_FLAGS);
        offerCompound(`${leftForm}-${rightForm}`, COST.SPLIT_HYPHEN);
      }
    }

    // Walk of one part (role BEGIN or END) within a weight budget. Returns [{ form, weight }], the best few.
    // Memoised per call: the same part is walked once, however many linking elements look at it.
    const partWalks = new Map();
    function walkPart(part, role, budget) {
      const key = `${role}|${budget}|${part}`;
      const memo = partWalks.get(key);
      if (memo !== undefined) return memo;
      // A long part is not walked: its walk visits most of the automaton within the budget, for a part that is
      // rarely a single dictionary part of that length. Such a part is judged by isValid or not at all.
      if (part.length > COMPOUND_WALK_MAX_PART_UNITS) return [];
      if (!clock.alive()) return [];
      // Lower-case input: the walk may give a part a capital only as the first letter of the first part (BEGIN): the
      // seam rule forbids a capital at the start of any other part, and a capital inside a part is never right. The
      // capital costs CAP_COMPOUND (as the whole-word capital of caseStep), not the walk's CASE 0.1: "Wieder" for
      // "wieder" in "wiederspiegeln" must not make the lower-case word cost 0.1.
      const result = finishPartHits(
        walkDictionary([{ chars: part.split(''), base: 0 }], budget, partAccept(role), roleBit(role, r)),
        budget
      );
      partWalks.set(key, result);
      return result;
    }
    function partAccept(role) {
      const lowerTail = (form) => form.slice(1) === lowerString(form.slice(1));
      const capitalOk = (form) => (role === BEGIN ? lowerTail(form) : form === lowerString(form));
      return (payload, form) =>
        compoundRole(payload, role, r) && (cls !== NOCAP || capitalOk(form)) ? COMPOUND_FLAGS : null;
    }
    function finishPartHits(walked, budget) {
      let hits = walked;
      if (cls === NOCAP) {
        hits = hits
          .map((hit) =>
            isUpperCh(hit.form.charAt(0)) ? { ...hit, weight: round3(hit.weight + COST.CAP_COMPOUND - COST.CASE) } : hit
          )
          .filter((hit) => hit.weight <= budget + 1e-9);
      }
      hits.sort((a, b) => a.weight - b.weight || compareUnits(a.form, b.form));
      return hits.slice(0, COMPOUND_WALK_MAX_HITS).map((hit) => ({ form: hit.form, weight: hit.weight }));
    }

    // A part that is valid as a whole: a dictionary part (BEGIN or standalone), or a compound that isValid accepts
    // (the prefix or suffix of a long compound is itself a compound). Cached per call; isValid calls are counted.
    const partValidCache = new Map();
    function isValidPart(part) {
      let verdict = partValidCache.get(part);
      if (verdict !== undefined) return verdict;
      verdict = false;
      if (
        part.length >= MIN_PART_UNITS &&
        part.length <= MAX_WORD_UNITS &&
        !cfg.known.has(part) &&
        caseShapeOk(part) &&
        hyphenShapeOk(part) &&
        validations < VALIDATION_CAP &&
        clock.alive()
      ) {
        const value = dafsa.lookup(part);
        const excluded = value >= 0 && payloads[value] !== undefined && excludedBits(payloads[value]);
        if (!excluded) {
          validations++;
          verdict = isValid(part, region) === true;
        }
      }
      partValidCache.set(part, verdict);
      return verdict;
    }
    const prefixValid = (part) => partOk(part, BEGIN) || isValidPart(part);
    // A rest that is a compound only in its init-cap form ("gartenplatz" as "Gartenplatz") is a valid suffix too: the whole
    // candidate is judged by isValid, and the rest keeps its lower-case spelling inside the compound.
    const suffixValid = (part) => partOk(part, END) || isValidPart(part) || isValidPart(capitalise(part));

    // The candidate parts for one side of a boundary: the part itself when it is valid (weight 0), plus its walked
    // corrections (de-duplicated, cheapest weight). A valid part must not stop the walk: "karrte" is a valid verb form,
    // and the right part "karte" of "Netzwerkkarrte" is found only when "karrte" is walked as well.
    function partHits(part, role, exact, budget) {
      // A valid part needs only its one-operation corrections (karrte -> karte, kabbel -> kabel, kür -> tür): budget 1.0.
      const walked = walkPart(part, role, exact ? ONE_OP_LIMIT : budget);
      if (!exact) return walked;
      const byForm = new Map([[part, 0]]);
      for (const hit of walked) {
        if (hit.form === part) continue;
        const weight = round3(hit.weight + COST.VALID_PART_EXTRA);
        if (!byForm.has(hit.form) || weight < byForm.get(hit.form)) byForm.set(hit.form, weight);
      }
      return [...byForm].map(([form, weight]) => ({ form, weight }));
    }

    // Linking elements that the input has at boundary p ('' always included).
    const linkersAt = (p) => ['', ...LINKERS.filter((link) => word.startsWith(link, p))];

    // The seam between the parts, as the engine checks it: neither letter at the seam is an upper-case letter.
    const seamOk = (leftForm, linkOut, rightForm) => {
      const before = (leftForm + linkOut).charAt(leftForm.length + linkOut.length - 1);
      const after = rightForm.charAt(0);
      return !isUpperCh(before) && !isUpperCh(after);
    };

    // Step 5 (B): compounds from the structure. At boundary p: an exact or walked BEGIN prefix, the input's linking
    // element (or none), an exact or walked END rest, and an output linking element (edit cost 1.0 when it differs).
    function compoundStep(maxCost = WALK_BUDGET, partBudget = COMPOUND_WALK_BUDGET) {
      for (let p = MIN_PART_UNITS; p <= len - MIN_PART_UNITS; p++) {
        if (!clock.alive()) return;
        const left = word.slice(0, p);
        const leftExact = prefixValid(left);
        for (const linkIn of linkersAt(p)) {
          const rest = word.slice(p + linkIn.length);
          if (rest.length < MIN_PART_UNITS) continue;
          const rightExact = suffixValid(rest);
          if (!leftExact && !rightExact) continue;
          const leftHits = partHits(left, BEGIN, leftExact, partBudget);
          const rightHits = partHits(rest, END, rightExact, partBudget);
          for (const lh of leftHits) {
            for (const rh of rightHits) {
              for (const linkOut of ['', ...LINKERS]) {
                const cost = round3(lh.weight + rh.weight + (linkOut === linkIn ? 0 : COST.LINK));
                if (cost > maxCost) continue;
                if (!seamOk(lh.form, linkOut, rh.form)) continue;
                offerCompound(lh.form + linkOut + rh.form, cost);
              }
            }
          }
        }
      }
    }

    // Step 5c: compounds whose error lies in a middle part: a valid first part, a walked MIDDLE part (MIDDLE_WALK_BUDGET,
    // at most MIDDLE_MAX_UNITS units) and a valid last part. Only when no candidate with cost <= MIDDLE_GATE_COST exists:
    // a cheaper candidate found earlier ("Zahnartpraxis" for "Zahnartzpraxis") then makes the step unnecessary.
    function middleStep() {
      for (const c of found.values()) if (c.cost <= MIDDLE_GATE_COST) return;
      for (let p1 = MIN_PART_UNITS; p1 <= len - 2 * MIN_PART_UNITS; p1++) {
        if (!clock.alive()) return;
        const first = word.slice(0, p1);
        if (!prefixValid(first)) continue;
        for (let p2 = p1 + MIN_PART_UNITS; p2 <= len - MIN_PART_UNITS && p2 - p1 <= MIDDLE_MAX_UNITS; p2++) {
          const last = word.slice(p2);
          if (!suffixValid(last)) continue;
          for (const mid of walkPart(word.slice(p1, p2), MIDDLE, MIDDLE_WALK_BUDGET)) {
            if (!seamOk(first, '', mid.form) || !seamOk(mid.form, '', last)) continue;
            offerCompound(first + mid.form + last, mid.weight);
          }
        }
      }
    }

    // Order matters under the budget: the complete one-operation walk, the splits and compounds, then the walk for
    // two-operation forms (the least important candidates) takes whatever time is left.
    knownStep();
    caseStep();
    sharpStep();
    walkCheapStep();
    splitStep();
    compoundStep();
    // Long word, no compound found: the middle step (structure, one walked part) runs before the two-operation walks,
    // which otherwise use up the budget first.
    const midFirst = len >= LONG_WORD_UNITS && found.size === 0;
    if (midFirst) middleStep();
    walkFullStep();
    walkExtendedStep();
    if (!midFirst) middleStep();
    // Nothing found at all: compounds up to the extended cost (2.5), as the walks do. Without this, a compound two
    // edits away plus a linker edit is missed although a candidate with cost <= 2.5 exists.
    if (found.size === 0) compoundStep(EXTENDED_WALK_BUDGET, EXTENDED_WALK_BUDGET);

    // Step 6: ranking.
    // At equal cost, the candidate that keeps the input's capital (or lower-case) initial comes first: "beissen" gives
    // "beißen" (verb) before "Beißen" (noun).
    const sameCaseInitial = (form) => isUpperCh(form.charAt(0)) === isUpperCh(word.charAt(0));
    // Same first letter (case-insensitive) as the input: "Feuerwehrauto" before "Querwehrauto" for "Fuerwehrauto".
    const firstLower = lowerChar(word.charAt(0));
    const sameInitial = (form) => lowerChar(form.charAt(0)) === firstLower;
    // Umlaut guard: a candidate that differs from the input only by diacritics (ä/ö/ü, ß and ss) comes before the others
    // of equal cost and standalone status: "Wändler" -> "Wandler", "ernahren" -> "ernähren" (see the ranking below).
    const inputFold = diacriticFold(word);
    const diacriticMatch = (form) => (diacriticFold(form) === inputFold ? 1 : 0);
    // Similarity to the input (sim) as the last semantic tie-break; the code-unit order stays last for determinism.
    const simScores = new Map();
    const simOf = (form) => {
      let value = simScores.get(form);
      if (value === undefined) {
        value = sim(word, form);
        simScores.set(form, value);
      }
      return value;
    };
    const ranked = [...found.values()].sort(
      (a, b) =>
        a.cost - b.cost ||
        Number(b.standalone) - Number(a.standalone) ||
        // Umlaut guard before the inflected key: "arzte" gives "Ärzte" (a plural, cost 1.0 like "arte") before "arte".
        diacriticMatch(b.form) - diacriticMatch(a.form) ||
        Number(a.inflected) - Number(b.inflected) ||
        Number(b.universal) - Number(a.universal) ||
        // All-caps: the SS spelling before the capital sharp s (ẞ), as the Regelwerk 2024 suggestion order.
        Number(a.form.includes('ẞ')) - Number(b.form.includes('ẞ')) ||
        Number(sameCaseInitial(b.form)) - Number(sameCaseInitial(a.form)) ||
        Number(sameInitial(b.form)) - Number(sameInitial(a.form)) ||
        simOf(b.form) - simOf(a.form) ||
        compareUnits(a.form, b.form)
    );

    // Step 6b: regional twins. Without linking pairs the ranked forms are the list, unchanged.
    // A twin stays next to its candidate, at the place of the better-ranked one. Of the pair, the form valid in the
    // primary region comes first; of two forms valid in r, the regional one (not valid in every region) comes first.
    // (ROUND 2) groups: one entry per ranked candidate with its twin (a regional pair moves as one group).
    let listed = [];
    const groups = [];
    if (linkerPairs.length === 0) {
      for (const c of ranked) {
        listed.push(c.form);
        groups.push({ forms: [c.form], cost: c.cost, rep: c.form });
      }
    } else {
      const placed = new Set();
      // 0: valid in r and regional; 1: valid in r and universal; 2: not valid in r.
      const pairRank = (form) => {
        const v = regionValidity(form);
        return v[r] ? (v.every(Boolean) ? 1 : 0) : 2;
      };
      for (const c of ranked) {
        if (placed.has(c.form)) continue;
        placed.add(c.form);
        const pair = twinOf(c.form);
        if (pair === null || placed.has(pair.twin)) {
          listed.push(c.form);
          groups.push({ forms: [c.form], cost: c.cost, rep: c.form });
          continue;
        }
        const { twin } = pair;
        placed.add(twin);
        // The pair entry names its regions: the linking form first when r is one of them, else the stem form first.
        // Without regions the order follows validity (pairRank).
        const cFirst =
          pair.linkingFirst === null ? pairRank(c.form) <= pairRank(twin) : pair.cIsLinking === pair.linkingFirst;
        const forms = cFirst ? [c.form, twin] : [twin, c.form];
        listed.push(...forms);
        groups.push({ forms, cost: c.cost, rep: c.form });
      }
    }

    // (ROUND 2) frequency prior: the rank classes order the top FREQ_POOL forms (see rankScore). No rank table: unchanged.
    if (rankOfForm !== null) {
      const scoreAt = (form) => rankScore(rankOfForm(form));
      const scoreOf = marginScoreOf(scoreAt, bestRepOf(groups, forced), FREQ_MARGIN);
      listed = rerankGroups(groups, {
        forced,
        size: FREQ_POOL,
        lambda: FREQ_LAMBDA,
        delta: FREQ_DELTA,
        scoreOf,
      }).flatMap((group) => group.forms);
    }

    // Step 7: output. INITCAP input (capital, then lower case): a lower-case candidate is shown capitalised in its place, when
    // the capitalised form is valid (sentence start: "Ihc" gives "Ich" before "ihm"-type forms; "Ihm" is valid as check("ihm")
    // is). The ranking is unchanged. A capitalised form that is already in the list is the same entry (dedupe, the first wins).
    // Name + apostrophe + -sch (Regelwerk 2024 § 62, § 80 (2)): the input without its apostrophe is offered in lower case ("mustersche"), which is
    // the other regular spelling; the capitalised form without apostrophe is right only inside a proper name and is not offered.
    const lowerNameAdjective = lowerCaseNameAdjective(word);
    const out = [];
    if (forced !== null) out.push(forced);
    const shown = new Set(out);
    for (const form of listed) {
      if (out.length >= limit) break;
      if (form === forced) continue;
      let text = cls === INITCAP ? initCapShown(form) : form;
      if (lowerNameAdjective !== null && lowerFirstOf(text) === lowerNameAdjective) {
        if (!lowerShownValid(lowerNameAdjective)) continue;
        text = lowerNameAdjective;
      }
      if (text === word || shown.has(text)) continue;
      shown.add(text);
      out.push(text);
    }
    lastStats = Object.freeze({ budgetHit: clock.budgetHit(), isValidCalls: validations, walkNodes });
    return out;
  }

  // Progress of the index: ready (complete, shortcuts in use), builtNodes, totalNodes, bytes (allocated index arrays;
  // 0 before the first build). The index is per suggester.
  function indexStatus() {
    return Object.freeze({
      ready: indexNodes >= indexTotal && (roleMask !== null || indexTotal === 0),
      builtNodes: indexNodes,
      totalNodes: indexTotal,
      bytes: roleMask === null ? 0 : roleMask.byteLength + minRest.byteLength,
    });
  }

  // Background build of the index: no synchronous warm-up. Builds slices for about sliceMs, then yields to the event loop
  // (setImmediate, or setTimeout where setImmediate is missing: browser workers). onProgress({ done, total }) after each
  // slice. Resolves with indexStatus() when the index is complete. An abort (signal) rejects with AbortError; the progress
  // of finished slices is kept, and a later prewarm() or suggest() continues from there.
  function prewarm({ signal, sliceMs = 8, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const yieldTo =
        typeof globalThis.setImmediate === 'function' ? globalThis.setImmediate : (fn) => globalThis.setTimeout(fn, 0);
      const cpuNow =
        typeof globalThis.performance?.now === 'function' ? () => globalThis.performance.now() : () => Date.now();
      const step = () => {
        try {
          if (signal?.aborted) throw abortError();
          indexInit();
          const until = cpuNow() + sliceMs;
          while (indexNodes < indexTotal) {
            indexSlice();
            if (onProgress) onProgress({ done: indexNodes, total: indexTotal });
            if (signal?.aborted) throw abortError();
            if (cpuNow() >= until) break;
          }
        } catch (error) {
          reject(error);
          return;
        }
        if (indexNodes >= indexTotal) resolve(indexStatus());
        else yieldTo(step);
      };
      yieldTo(step);
    });
  }

  return Object.freeze({
    suggest,
    // Statistics of the last suggest() call: budgetHit (the time budget ran out), isValidCalls, walkNodes.
    lastCallStats: () => lastStats,
    prewarm,
    indexStatus,
  });
}
