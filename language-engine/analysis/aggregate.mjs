// Aggregation over scene indexes: scope resolution, word selection by filters, form counts, ordering and paging.
// Chapter and project figures are always summed from the scene indexes, never from a second full text.

import { FLAG } from './token-index.mjs';
import { EXCLUSION_MASK, articleConjunctionBit, articleContextBits, excludeArticleConjunction } from './article-conjunctions.mjs';
import {
  FUNCTION_CLASS_BIT,
  UNCLEAR_CLASS_BIT,
  VERB_CLASS_BIT,
  classBitOfCapitalizedFunctionWord,
  classBitOfFlags,
  isInitialArticleBeforeNoun,
  mayBeginSentence,
  wordClassMask,
} from './word-class.mjs';
import { speakerMaskOf } from './speakers/speaker-filter.mjs';

/** UTF-16 code unit order, never `localeCompare`: same input, same order on every machine (H2). */
export const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @typedef {Object} SceneRow       structure of a scene as the session knows it
 * @property {string} sceneId @property {string} chapterId @property {number} order
 * @property {boolean} include @property {boolean} chapterInclude @property {boolean} pseudo
 * @property {string} contentHash   hash announced for the scene (the index may still be older)
 */
/**
 * @typedef {SceneRow & {index:import('./token-index.mjs').TokenIndex, text:string, range?:{start:number,end:number}}} SceneView
 */

/**
 * Scenes of a scope in manuscript order. `manuscriptOnly` keeps scenes whose own and whose chapter's include flag is not false.
 * @param {SceneRow[]} rows ordered by `order`
 * @param {import('./contracts.mjs').AnalysisScope} scope
 * @param {import('./contracts.mjs').AnalysisFilters} filters
 * @returns {{rows:SceneRow[], range?:{sceneId:string,start:number,end:number}}}
 */
export function selectScenes(rows, scope, filters = {}) {
  const ids = scope.ids ? new Set(scope.ids) : null;
  let selected = rows;
  if (scope.kind === 'chapter') selected = rows.filter((r) => ids.has(r.chapterId));
  else if (scope.kind === 'scene') selected = rows.filter((r) => ids.has(r.sceneId));
  else if (scope.kind === 'selection') selected = rows.filter((r) => r.sceneId === scope.range.sceneId);
  if (filters.manuscriptOnly) selected = selected.filter((r) => r.include && r.chapterInclude);
  return { rows: selected, range: scope.kind === 'selection' ? scope.range : undefined };
}

/** Bits of the exclusion table: the form is a function word (case rule applies) / a word of the project (always). */
export const EXCLUDE_FUNCTION = 1;
export const EXCLUDE_PROJECT = 2;

/**
 * Per-form exclusion table for the word filters (bits `EXCLUDE_FUNCTION`, `EXCLUDE_PROJECT`). `null` when no filter needs one.
 * @param {import('./string-interner.mjs').StringInterner} interner
 * @param {import('./contracts.mjs').AnalysisFilters} filters
 * @param {{functionWords?:Set<string>, projectWords?:Set<string>}} sources
 */
export function buildExclusionTable(interner, filters, { functionWords, projectWords } = {}) {
  const useFunction = filters.excludeFunctionWords && functionWords;
  const useProject = filters.excludeProjectWords && projectWords;
  const useNarrow = filters.excludeArticleConjunctions === true;
  if (!useFunction && !useProject && !useNarrow) return null;
  const table = useNarrow ? new Uint16Array(interner.size) : new Uint8Array(interner.size);
  for (let id = 1; id < interner.size; id++) {
    const form = interner.get(id);
    if (useFunction && functionWords.has(form)) table[id] |= EXCLUDE_FUNCTION;
    if (useProject && projectWords.has(form)) table[id] |= EXCLUDE_PROJECT;
    if (useNarrow) table[id] |= articleConjunctionBit(form) | articleContextBits(form);
  }
  return table;
}

/**
 * The word class of a word of a view (`word-class.mjs`): the bit of its sure class, or `UNCLEAR_CLASS_BIT`. Sure when all readings of
 * the form share one class; at a place where a sentence may begin also at its start. `lookupClass(surface, sentenceInitial)` gives the
 * class bit that all readings of a form share, `undefined` while that answer is not loaded (`onMissing` is told); without it only
 * the flags of the index are used. The answers of one function are remembered, so a function belongs to one request.
 * @param {(surface:string, sentenceInitial:boolean)=>(number|undefined)} [lookupClass]
 * @param {()=>void} [onMissing] called when a form has no answer yet (the lookup has queued it)
 * @returns {(view:{index:import('./token-index.mjs').TokenIndex, text:string}, i:number)=>number}
 */
export function createClassOfWord(lookupClass, onMissing, lookupCandidateMask) {
  const memo = new Map();
  const candidateMasks = new Map();
  const lookedUp = (surface, initial) => {
    const key = initial ? `^${surface}` : surface;
    let bit = memo.get(key);
    if (bit === undefined) {
      const found = lookupClass?.(surface, initial);
      if (found === undefined && lookupClass) onMissing?.();
      bit = found || UNCLEAR_CLASS_BIT;
      memo.set(key, bit);
    }
    return bit;
  };
  const candidateMaskOf = (surface, initial) => {
    const key = initial ? `^${surface}` : surface;
    let mask = candidateMasks.get(key);
    if (mask === undefined) {
      const found = lookupCandidateMask?.(surface, initial);
      if (found === undefined && lookupCandidateMask) onMissing?.();
      mask = found || 0;
      candidateMasks.set(key, mask);
    }
    return mask;
  };
  return (view, i) => {
    const { index } = view;
    const flags = index.flags[i];
    let own = classBitOfFlags(flags);
    const capitalised = (flags & FLAG.CAPITALIZED) !== 0;
    const initial = (flags & FLAG.SENTENCE_INITIAL) !== 0;
    if (isClearlyModalParticleHalt(view, i)) return FUNCTION_CLASS_BIT;
    if (isClearlyImperativeHalt(view, i)) return VERB_CLASS_BIT;
    if (!lookupClass) return own;
    const sentenceInitial = initial && capitalised;
    const form = view.text.slice(index.start[i], index.end[i]);
    if (sentenceInitial) {
      const initialClass = lookedUp(form, true);
      if (initialClass !== UNCLEAR_CLASS_BIT) return initialClass;
      const candidateMask = candidateMaskOf(form, true);
      const functionWord = classBitOfCapitalizedFunctionWord(form, candidateMask);
      if (functionWord) return functionWord;
      if (i + 1 < index.count && isInitialArticleBeforeNoun(
        form,
        candidateMask,
        lookedUp(view.text.slice(index.start[i + 1], index.end[i + 1]), false),
      )) return FUNCTION_CLASS_BIT;
      return UNCLEAR_CLASS_BIT;
    }
    if (own === UNCLEAR_CLASS_BIT) {
      own = lookedUp(form, false);
    }
    if (own === UNCLEAR_CLASS_BIT || !capitalised || !mayBeginSentence(view.text, index.start[i]))
      return own;
    return lookedUp(form, true) === own ? own : UNCLEAR_CLASS_BIT;
  };
}

const HALT_COPULAS = new Set(['bin', 'bist', 'ist', 'sind', 'war', 'warst', 'waren', 'wäre', 'wären', 'sei', 'seien', 'wird', 'wurde']);
const HALT_SUBJECTS = new Set(['das', 'es', 'sie', 'er', 'ich', 'du', 'man', 'dies', 'diese', 'dieser', 'der', 'die']);
const HALT_PARTICLE_FOLLOWERS = new Set(['irgendwie', 'eben', 'wohl', 'doch', 'einfach', 'klar', 'so', 'später']);

/** Distinguishes the established modal-particle phrase from the sentence-initial imperative "Halt ...!". */
function isClearlyModalParticleHalt(view, i) {
  const { index, text } = view;
  if (i < 2 || i + 1 >= index.count || text.slice(index.start[i], index.end[i]) !== 'halt') return false;
  const formAt = (at) => text.slice(index.start[at], index.end[at]).normalize('NFC').toLowerCase();
  const subject = formAt(i - 2);
  const previousVerb = formAt(i - 1);
  return HALT_SUBJECTS.has(subject)
    && (HALT_COPULAS.has(previousVerb) || classBitOfFlags(index.flags[i - 1]) === VERB_CLASS_BIT)
    && HALT_PARTICLE_FOLLOWERS.has(formAt(i + 1));
}

const HALT_OBJECTS = new Set(['den', 'die', 'das', 'einen', 'eine', 'ein', 'ihn', 'sie', 'es']);

/** At a sentence boundary, an object after "halt" is a verb frame ("Halt den Korb!") rather than a particle. */
function isClearlyImperativeHalt(view, i) {
  const { index, text } = view;
  if (text.slice(index.start[i], index.end[i]).normalize('NFC').toLowerCase() !== 'halt' || i + 2 >= index.count)
    return false;
  const isInitial = (index.flags[i] & FLAG.SENTENCE_INITIAL) !== 0;
  if (!isInitial && !mayBeginSentence(text, index.start[i])) return false;
  const object = text.slice(index.start[i + 1], index.end[i + 1]).normalize('NFC').toLowerCase();
  return HALT_OBJECTS.has(object);
}

/**
 * Predicates over the words of a view: `inScope` (speech filter and selection range; the denominator of "per 1,000
 * words"), `passes` (minimum length, excluded forms and the word class filter `pos`, see `word-class.mjs`) and `selected`
 * (both). A `pos` filter that names no class selects nothing; the callers check it before they ask.
 * `classBitOf(surface, sentenceInitial)` gives the class bit that all readings of a form share, `undefined` while that answer is
 * not loaded: the flags of the index only know a settled reading (one base form), the other words are looked up there.
 * @param {import('./contracts.mjs').AnalysisFilters} filters
 * @param {Uint8Array|Uint16Array|null} exclusion
 * @param {{classBitOf?:(surface:string, sentenceInitial:boolean)=>(number|undefined),
 *          classCandidateMaskOf?:(surface:string, sentenceInitial:boolean)=>(number|undefined)}} [lookup]
 */
export function createWordSelectors(filters, exclusion, { classBitOf: lookupClass, classCandidateMaskOf: lookupCandidateMask } = {}) {
  const dialog = filters.dialog ?? 'all';
  const minLength = filters.minLength ?? 0;
  const byClass = Array.isArray(filters.pos) && filters.pos.length > 0;
  const classMask = byClass ? wordClassMask(filters.pos) : 0;
  const classOfWord = createClassOfWord(lookupClass, undefined, lookupCandidateMask);
  // The filter "Sprecher" (package M3-4): only the words whose start lies in a span of the figure. The mask of a scene is built once and
  // kept for the last view (the words of one view are asked one after the other).
  const speakerMask = filters.speaker ? speakerMaskOf(filters.speaker) : null;
  let maskedView = null;
  let mask = null;
  const inScope = (view, i) => {
    const { index } = view;
    const state = index.flags[i] & FLAG.SPEECH_MASK;
    if (dialog === 'speech' && state !== FLAG.SPEECH_SPEECH) return false;
    if (dialog === 'narration' && state !== FLAG.SPEECH_NARRATION) return false;
    if (speakerMask !== null) {
      if (view !== maskedView) {
        maskedView = view;
        mask = speakerMask(view);
      }
      if (mask[i] === 0) return false;
    }
    const range = view.range;
    return !range || (index.start[i] >= range.start && index.end[i] <= range.end);
  };
  const passes = (view, i) => {
    const { index } = view;
    if (minLength > 0 && index.end[i] - index.start[i] < minLength) return false;
    if (byClass && (classOfWord(view, i) & classMask) === 0) return false;
    const bits = exclusion ? exclusion[index.formId[i]] & EXCLUSION_MASK : 0;
    if (bits === 0) return true;
    if (bits & EXCLUDE_PROJECT) return false;
    if (filters.excludeArticleConjunctions) return !excludeArticleConjunction(view, i, bits, exclusion);
    // Function word: lower case, or capitalised only at a sentence start. A capitalised word inside a sentence is a noun or name.
    const flags = index.flags[i];
    return (flags & FLAG.CAPITALIZED) !== 0 && (flags & FLAG.SENTENCE_INITIAL) === 0;
  };
  return { inScope, passes, selected: (view, i) => inScope(view, i) && passes(view, i) };
}

/**
 * Counts word forms over scene views.
 * @param {SceneView[]} views
 * @param {{inScope:Function, passes:Function}} selectors
 * @param {import('./string-interner.mjs').StringInterner} interner
 */
export function countForms(views, selectors, interner) {
  const counts = new Uint32Array(interner.size);
  const scenesWith = new Uint32Array(interner.size);
  const lastScene = new Int32Array(interner.size).fill(-1);
  let scopeWords = 0;
  let selectedWords = 0;
  for (let s = 0; s < views.length; s++) {
    const view = views[s];
    const { index } = view;
    for (let i = 0; i < index.count; i++) {
      if (!selectors.inScope(view, i)) continue;
      scopeWords++;
      if (!selectors.passes(view, i)) continue;
      selectedWords++;
      const id = index.formId[i];
      counts[id]++;
      if (lastScene[id] !== s) {
        lastScene[id] = s;
        scenesWith[id]++;
      }
    }
  }
  return { counts, scenesWith, scopeWords, selectedWords };
}

export const round3 = (value) => Math.round(value * 1000) / 1000;

/**
 * Index range [lo, hi) of the words of a view that lie completely inside its selection range (all words without a range).
 * @param {{index:import('./token-index.mjs').TokenIndex, range?:{start:number,end:number}}} view
 */
export function wordBounds(view) {
  const { index, range } = view;
  if (!range) return [0, index.count];
  let lo = 0;
  let high = index.count;
  while (lo < high) {
    const mid = (lo + high) >>> 1;
    if (index.start[mid] < range.start) lo = mid + 1;
    else high = mid;
  }
  let hi = lo;
  high = index.count;
  while (hi < high) {
    const mid = (hi + high) >>> 1;
    if (index.end[mid] <= range.end) hi = mid + 1;
    else high = mid;
  }
  return [lo, Math.max(lo, hi)];
}

/**
 * Rows of word forms: count, per 1,000 words of the scope, share of the selected words, number of scenes.
 * Ordering is a pure function of the counts and the forms (count descending, then form in code unit order).
 */
export function buildFormRows(counted, interner, { query = '', sort = { by: 'count', dir: 'desc' } } = {}) {
  const needle = query.normalize('NFC').toLowerCase();
  const rows = [];
  for (let id = 1; id < counted.counts.length; id++) {
    const count = counted.counts[id];
    if (count === 0) continue;
    const key = interner.get(id);
    if (needle && !key.includes(needle)) continue;
    rows.push({
      key,
      formId: id,
      count,
      perThousand: counted.scopeWords ? round3((count * 1000) / counted.scopeWords) : 0,
      share: counted.selectedWords ? round3(count / counted.selectedWords) : 0,
      scenes: counted.scenesWith[id],
    });
  }
  const direction = sort.dir === 'asc' ? 1 : -1;
  if (sort.by === 'key') rows.sort((a, b) => direction * compareCodeUnits(a.key, b.key));
  else rows.sort((a, b) => direction * (a.count - b.count) || compareCodeUnits(a.key, b.key));
  return rows;
}

/**
 * Histogram of sentence lengths (words per sentence) of an index, added into `histogram` (length -> count).
 * @param {Map<number,number>} histogram
 * @param {import('./token-index.mjs').TokenIndex} index
 */
export function addSentenceLengths(histogram, index) {
  const starts = index.sentenceStarts;
  for (let k = 0; k < starts.length; k++) {
    const length = (k + 1 < starts.length ? starts[k + 1] : index.count) - starts[k];
    histogram.set(length, (histogram.get(length) ?? 0) + 1);
  }
}

/** Statistics of a histogram: nearest-rank percentile, median (mean of the two middle values for an even count), mean, deviation. */
export function describeHistogram(histogram) {
  const lengths = [...histogram.keys()].sort((a, b) => a - b);
  let total = 0;
  let sum = 0;
  let squares = 0;
  for (const length of lengths) {
    const n = histogram.get(length);
    total += n;
    sum += length * n;
    squares += length * length * n;
  }
  if (total === 0) return null;
  const at = (rank) => {
    let seen = 0;
    for (const length of lengths) {
      seen += histogram.get(length);
      if (seen >= rank) return length;
    }
    return lengths[lengths.length - 1];
  };
  const mean = sum / total;
  return {
    total,
    median: total % 2 ? at((total + 1) / 2) : (at(total / 2) + at(total / 2 + 1)) / 2,
    p90: at(Math.ceil(0.9 * total)),
    mean: round3(mean),
    deviation: round3(Math.sqrt(Math.max(0, squares / total - mean * mean))),
    longest: lengths[lengths.length - 1],
  };
}

/** A slice of rows plus the paging figures of the contract. `total` is the true number of rows when `rows` was cut. */
export function pageOf(rows, offset, limit, reachableLimit, total = rows.length) {
  const reachable = Math.min(total, reachableLimit, rows.length);
  const items = rows.slice(offset, Math.min(offset + limit, reachable));
  return {
    items,
    total,
    reachable: Math.min(total, reachableLimit),
    truncated: total > Math.min(total, reachableLimit),
    nextOffset: offset + items.length < reachable ? offset + items.length : null,
  };
}
