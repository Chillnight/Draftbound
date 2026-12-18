// Historische Schreibung erlauben (W6.3, agent H). A project setting, OFF by default, per project.
//   settings.historicalSpelling: 'off' | '1996' | '1901'
//   '1996' accepts the spellings before the 1996 reform that are attested in the shipped data (ß after a short vowel,
//          triple-consonant reductions such as Schiffahrt). '1901' also accepts the pre-1901 spellings (th, c, y), which are
//          a curated attested list only. The 1901 level includes the 1996 level.
// Pure module: no file system access. The data modules are generated offline (reviews/H/work/build-historical-data.mjs)
// from data/derived/wiktionary (Alte Schreibweise marker, CC BY-SA 4.0 facts) and the Orthos artifact.
// Suggestions: with a mode other than 'off', an accepted old form one edit away from the input is offered first (ties go
// to the old form; Orthos order is otherwise kept). Decision documented in reviews/H/report.txt.
import HISTORICAL_1996 from '../lexicon/runtime/historical/historical-1996.mjs';
import HISTORICAL_1901 from '../lexicon/runtime/historical/historical-1901.mjs';

export const HISTORICAL_SPELLING_MODES = Object.freeze(['off', '1996', '1901']);
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüß';

export function normalizeHistoricalSpelling(value) {
  return HISTORICAL_SPELLING_MODES.includes(value) ? value : 'off';
}

let sets = null;
// Built once per process: old form (NFC, exact) -> modern counterpart; lower-case index for neighbour lookups.
function loadSets() {
  if (sets) return sets;
  const forms1996 = new Map();
  for (const old of HISTORICAL_1996.forms.split('\n')) if (old) forms1996.set(old.normalize('NFC'), { level: '1996' });
  const forms1901 = new Map();
  for (const old of HISTORICAL_1901.forms.split('\n')) {
    const key = old.normalize('NFC');
    if (key && !forms1996.has(key)) forms1901.set(key, { level: '1901' });
  }
  const lower = new Map();
  for (const key of [...forms1996.keys(), ...forms1901.keys()]) {
    const low = key.toLocaleLowerCase('de-DE');
    if (!lower.has(low)) lower.set(low, []);
    lower.get(low).push(key);
  }
  sets = Object.freeze({
    forms1996,
    forms1901,
    lower,
    revision: `historical-spelling/1.0.0;1996:${forms1996.size};1901:${forms1901.size}`,
    counts: Object.freeze({ 1996: forms1996.size, 1901: forms1901.size }),
  });
  return sets;
}

/** Revision string for cache keys and provider revisions (changes when the data changes). */
export function historicalSpellingRevision() {
  return loadSets().revision;
}

/** Exact accepted old form for the mode. Only exact matches: no rule is applied at runtime. */
export function historicalAccepts(word, mode) {
  const level = normalizeHistoricalSpelling(mode);
  if (level === 'off' || typeof word !== 'string' || !word) return false;
  const key = word.normalize('NFC');
  const data = loadSets();
  if (data.forms1996.has(key)) return true;
  return level === '1901' && data.forms1901.has(key);
}

/** Level of an accepted old form ('1996' | '1901') or null. */
export function historicalLevelOf(word) {
  const key = String(word ?? '').normalize('NFC');
  const data = loadSets();
  return data.forms1996.has(key) ? '1996' : data.forms1901.has(key) ? '1901' : null;
}

function singleEdits(word) {
  const out = new Set();
  for (let i = 0; i <= word.length; i++) {
    for (const ch of ALPHABET) {
      if (i < word.length) out.add(word.slice(0, i) + ch + word.slice(i + 1));
      out.add(word.slice(0, i) + ch + word.slice(i));
    }
    if (i < word.length) out.add(word.slice(0, i) + word.slice(i + 1));
  }
  out.delete(word);
  return out;
}

/** Accepted old forms (for the mode) at edit distance one from the input, case-insensitive, input case not required. */
export function historicalNeighbours(word, mode) {
  const level = normalizeHistoricalSpelling(mode);
  if (level === 'off' || typeof word !== 'string' || !word || word.length > 80) return [];
  const data = loadSets();
  const low = word.normalize('NFC').toLocaleLowerCase('de-DE');
  const found = new Set();
  for (const candidate of singleEdits(low)) {
    for (const old of data.lower.get(candidate) ?? []) {
      if (historicalAccepts(old, level)) found.add(old);
    }
  }
  // An exact old form of the same letters but other case (Fluß for fluß) is one case change away, not an edit.
  return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Suggestion order for the mode: accepted old forms one edit away come first (ties go to the old form), followed by the
 * Orthos / provider order. With mode 'off' the list is returned unchanged (same array content).
 */
export function orderHistoricalSuggestions(word, suggestions, mode) {
  const list = Array.isArray(suggestions) ? suggestions : [];
  const neighbours = historicalNeighbours(word, mode);
  if (!neighbours.length) return list;
  const out = [];
  const seen = new Set();
  for (const value of [...neighbours, ...list]) {
    if (typeof value !== 'string' || !value || value === String(word) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Counts per level, for diagnostics and the report. */
export function historicalSpellingCounts() {
  return loadSets().counts;
}
