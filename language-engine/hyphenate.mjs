// Draftbound hyphenation (Silbentrennung) for export and print. Soft hyphens (U+00AD) are inserted by the caller.
//
// hyphenate(word, { region, minLeft, minRight, patterns, orthos, morphGuard, exceptions, prefixes, prefixCheck })
//   -> sorted array of break offsets (UTF-16 code units) in `word`. A break at offset i: a line may end after
//      word.slice(0, i); the next line starts with word.slice(i).
//
// Default path (patterns not given): the German patterns of hyph-de-1996.tex (TeX format, MIT, see hyphen-de-1996.mjs)
// with Liang's algorithm:
//  - the word is lower-cased and padded with "." at both ends; each matching pattern gives its digits as gap values,
//    the maximum per gap wins, an odd value allows a break (trie lookup; pure, no I/O);
//  - minimum 2 letters before and 2 after a break (the file's own hyphenmins);
//  - region CH: the word is hyphenated as ss (ß -> ss); a break that would fall inside an expanded ß is dropped.
// With orthos (the Orthos engine): the compound parts from orthos.analyze are always allowed breaks, and a pattern
// break that runs over a part boundary is dropped (with parts Urin + stinkt the pattern break Ur|instinkt would go; the
// tests use these synthetic parts to show the mechanism). morphGuard: false turns the guard off. Words that Orthos reads as
// one entry have no parts: the real Urinstinkt (Ur + Instinkt) is one entry, and the patterns give the right Ur|instinkt
// (Duden Ur|in|stinkt; the formally allowed Urin|stinkt misleads and is not set).
// Fallback (patterns: null): the rules of this module (vowel nuclei, digraphs ch, sch, ck, ph, th, qu kept together,
// diphthongs kept together, consonant-cluster rules, prefixes from short hand-written lists). Used only when no
// patterns are loaded.
// Exceptions (optional): a Map or object of word -> division string (a middle dot marks a break) replaces the other
// steps for listed words. None are shipped.
// Hyphens already in the word are break opportunities and are always kept.
// Words with digits, apostrophes or other symbols, and all-capital words (two letters or more), get no breaks.
//
// PURE: no fs and no Node-only APIs. The pattern data is a module (hyphen-de-1996.mjs); nothing is read at run time.

import { PATTERNS_FRONT_CODED } from './hyphen-de-1996.mjs';

export const DEFAULT_MIN_LEFT = 2;
export const DEFAULT_MIN_RIGHT = 2;
export const DIVISION_MARK = '·';

const VOWEL_CHARS = 'aeiouyäöüàáâèéêëíìîïóòôòúùûœæ';
const VOWELS = new Set([...VOWEL_CHARS]);

// Vowel pairs that form one syllable nucleus (diphthongs and doubled long vowels) and the consonant
// cluster table are generated from the dev split by tools/hyphen/build-tables.mjs.
// Fallback tables (used only when no Liang patterns are passed or loaded). Round 2: hand-written, not derived from the
// Wiktionary gold (CC BY-SA), so the shipped module stays MIT-only. The derived tables of round 1 are kept in
// tools/hyphen/build-tables.mjs and need --derived-tables to be written (not for shipping).
const NUCLEUS_PAIRS = new Set(['aa', 'ee', 'oo', 'ai', 'au', 'ei', 'eu', 'ie', 'äu', 'ui', 'oi']);
const PREFIX_SPLIT_C = ['be', 'ge', 'ver', 'zer', 'ent', 'miss', 'er'];
const PREFIX_SPLIT_V = ['ver', 'ent'];
const CLUSTER_BREAK = new Map();
// END GENERATED TABLES

// Consonant clusters that may begin a syllable inside a word (medial onsets). Other clusters split (Kis-te, Hun-ger).
const MEDIAL_ONSETS = new Set([
  'br',
  'bl',
  'dr',
  'fl',
  'fr',
  'gl',
  'gr',
  'kl',
  'kr',
  'pl',
  'pr',
  'tr',
  'schl',
  'schm',
  'schn',
  'schr',
  'schw',
  'spl',
  'spr',
  'str',
  'chr',
]);

// Prefix tables (generated from the dev split). Callers may pass an array of prefixes instead.
export const DEFAULT_PREFIXES = Object.freeze({
  consonant: Object.freeze([...PREFIX_SPLIT_C]),
  vowel: Object.freeze([...PREFIX_SPLIT_V]),
});

const MIN_MORPH_PART = 2;

function fail(message) {
  throw new TypeError(message);
}

// --- tokenisation -----------------------------------------------------------------------------------------------

// Units of a lower-case segment: vowels (one letter each) and consonant units (single letters or ch, sch, ck, ph, th, qu).
export function unitsOf(lw) {
  const out = [];
  const n = lw.length;
  let i = 0;
  while (i < n) {
    const ch = lw[i];
    const isQu = ch === 'u' && i > 0 && lw[i - 1] === 'q';
    if (VOWELS.has(ch) && !isQu) {
      out.push({ vowel: true, start: i, end: i + 1, text: ch });
      i += 1;
      continue;
    }
    let len = 1;
    if (ch === 's' && lw.startsWith('sch', i)) len = 3;
    else if ((ch === 'c' || ch === 'p' || ch === 't') && lw[i + 1] === 'h') len = 2;
    else if (ch === 'c' && lw[i + 1] === 'k') len = 2;
    else if (ch === 'q' && lw[i + 1] === 'u') len = 2;
    out.push({ vowel: false, start: i, end: i + len, text: lw.slice(i, i + len) });
    i += len;
  }
  return out;
}

// Syllable nuclei: runs of vowel units, split between vowels unless the pair is a diphthong or long vowel.
export function nucleiOf(units) {
  const nuclei = [];
  let k = 0;
  while (k < units.length) {
    if (!units[k].vowel) {
      k += 1;
      continue;
    }
    const cur = { start: units[k].start, end: units[k].end, firstUnit: k, lastUnit: k };
    k += 1;
    // a nucleus holds one vowel or one diphthong pair; a third vowel starts a new syllable (frei-er, Ei-er).
    // Plural endings -ien and -een at the end of a word are split before the final n (Fa-mi-li-en, Ar-me-en).
    const finalEn = k + 2 === units.length && units[k + 1].text === 'n';
    const pairKey = k < units.length && units[k].vowel ? units[cur.lastUnit].text + units[k].text : '';
    if (pairKey !== '' && NUCLEUS_PAIRS.has(pairKey) && !(finalEn && (pairKey === 'ie' || pairKey === 'ee'))) {
      cur.end = units[k].end;
      cur.lastUnit = k;
      k += 1;
    }
    nuclei.push(cur);
  }
  return nuclei;
}

// --- rule-based syllable boundaries (offsets within a lower-case segment) --------------------------------------

export function syllableBreaks(lw) {
  const units = unitsOf(lw);
  const nuclei = nucleiOf(units);
  const out = [];
  for (let j = 1; j < nuclei.length; j++) {
    const a = nuclei[j - 1];
    const b = nuclei[j];
    const cons = units.slice(a.lastUnit + 1, b.firstUnit);
    const m = cons.length;
    if (m === 0) {
      out.push(b.start); // hiatus: two nuclei side by side (Po-e-sie)
    } else if (CLUSTER_BREAK.has(cons.map((u) => u.text).join('|'))) {
      // generated from the dev split: how many units of this cluster start the next syllable
      const k = CLUSTER_BREAK.get(cons.map((u) => u.text).join('|'));
      out.push(k < m ? cons[k].start : cons[m - 1].end);
    } else if (m === 1) {
      out.push(cons[0].start); // V-CV (Ta-sche, Ko-ffer)
    } else {
      // consonant cluster: if the last two units form a medial onset they start the next syllable (Ma-tro-se),
      // otherwise only the last unit does (Hun-ger, Kis-te, Hoff-nung)
      const x = cons[m - 2];
      const y = cons[m - 1];
      out.push(MEDIAL_ONSETS.has(x.text + y.text) ? x.start : y.start);
    }
  }
  return out;
}

// Units of the lower-case segment that must not be broken inside (digraph units and diphthongs).
export function forbiddenBreakSet(lw) {
  const forbidden = new Set();
  const units = unitsOf(lw);
  for (const u of units) {
    if (u.end - u.start > 1 && !u.vowel) for (let i = u.start + 1; i < u.end; i++) forbidden.add(i);
  }
  for (const nucleus of nucleiOf(units)) {
    for (let i = nucleus.start + 1; i < nucleus.end; i++) forbidden.add(i);
  }
  return forbidden;
}

// --- Orthos morphology -------------------------------------------------------------------------------------------

// Break offsets at the starts of the compound parts reported by Orthos, or null.
function morphologyBreaks(seg, lw, region, orthos) {
  if (!orthos || typeof orthos.analyze !== 'function' || lw.length < 2 * MIN_MORPH_PART + 1) return null;
  let result;
  try {
    result = orthos.analyze(seg, region);
  } catch (error) {
    return null;
  }
  if (!result || !result.valid || !Array.isArray(result.parts) || result.parts.length < 2) return null;
  const out = [];
  let cursor = 0;
  for (let p = 0; p < result.parts.length; p++) {
    const entry = result.parts[p];
    const part = typeof entry === 'string' ? entry : entry && entry.form; // Orthos reports parts as strings
    if (typeof part !== 'string' || part.length === 0) return null;
    const at = lw.indexOf(part.toLowerCase(), cursor);
    if (at < 0) return null; // parts do not align with the spelling: trust the rules only
    if (p > 0 && at > 0) out.push(at); // break before the part (a linker such as s stays with the part before)
    cursor = at + part.length;
  }
  if (cursor !== lw.length) return null;
  return out;
}

// Break after a prefix (longest match first) when at least three letters follow. With ctx.prefixCheck and Orthos,
// the remainder must also be accepted by Orthos.
function prefixBreaks(lw, ctx) {
  const table = ctx.prefixes;
  if (!table) return [];
  // a plain array applies to every remainder; the default table is split by the first letter of the remainder
  const list = Array.isArray(table) ? table : [...table.consonant, ...table.vowel];
  for (const prefix of [...list].sort((a, b) => b.length - a.length)) {
    if (!lw.startsWith(prefix)) continue;
    const rest = lw.slice(prefix.length);
    if (rest.length < 3) continue;
    if (![...rest].some((ch) => VOWELS.has(ch))) continue; // a remainder without a vowel is no syllable (Er-nst is not split)
    if (
      !Array.isArray(table) &&
      (VOWELS.has(rest[0]) ? !table.vowel.includes(prefix) : !table.consonant.includes(prefix))
    )
      continue;
    if (ctx.prefixCheck && ctx.orthos && typeof ctx.orthos.check === 'function') {
      let ok = false;
      try {
        ok = ctx.orthos.check(rest, ctx.region) === true;
      } catch (error) {
        ok = false;
      }
      if (!ok) continue;
    }
    return [prefix.length];
  }
  return [];
}

// --- public API ----------------------------------------------------------------------------------------------------

function regionOf(region) {
  return region === 'AT' || region === 'CH' ? region : 'DE';
}

// Division string -> break offsets. Returns null when the string does not spell `word` once the dots are removed.
export function parseDivision(word, division) {
  if (typeof division !== 'string' || typeof word !== 'string') return null;
  const parts = division.normalize('NFC').split(DIVISION_MARK);
  if (parts.join('') !== word) return null;
  const out = [];
  let pos = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    pos += parts[i].length;
    out.push(pos);
  }
  return out;
}

// Accepts a plain object or a Map; values are division strings. Invalid entries are ignored.
function exceptionFor(word, exceptions) {
  if (!exceptions) return null;
  const division =
    exceptions instanceof Map
      ? exceptions.get(word)
      : Object.prototype.hasOwnProperty.call(exceptions, word)
        ? exceptions[word]
        : undefined;
  if (division === undefined) return null;
  return parseDivision(word, division);
}

// Builds a lookup from a list of [word, division] pairs or an object; invalid pairs are dropped and counted.
export function buildExceptionMap(entries) {
  const map = new Map();
  let dropped = 0;
  const list = Array.isArray(entries) ? entries : Object.entries(entries || {});
  for (const [word, division] of list) {
    if (parseDivision(word, division) === null) {
      dropped++;
      continue;
    }
    map.set(word, division);
  }
  map.droppedCount = dropped;
  return map;
}

// Breaks for one segment (letters only), offsets relative to the segment.
// With Orthos parts, each part is syllabified on its own, so a linker such as s cannot pull a break into a part.
function segmentBreaks(seg, ctx) {
  const lw = seg.toLowerCase();
  const found = new Set();
  // morphology first (Orthos parts), then a prefix inside each part; every part is syllabified on its own
  const morph = morphologyBreaks(seg, lw, ctx.region, ctx.orthos) || [];
  const parts = [0, ...morph, lw.length];
  for (let i = 0; i < parts.length - 1; i++) {
    const from = parts[i];
    const to = parts[i + 1];
    if (i > 0) found.add(from);
    const sub = lw.slice(from, to);
    const pre = prefixBreaks(sub, ctx);
    const subStarts = [0, ...pre, sub.length];
    for (let j = 0; j < subStarts.length - 1; j++) {
      const a = subStarts[j];
      const b = subStarts[j + 1];
      if (j > 0) found.add(from + a);
      for (const p of syllableBreaks(sub.slice(a, b))) {
        // a syllable inside a part keeps the minimum letters on each side of its break (no Berufs-a-kademie)
        if (p >= ctx.minLeft && b - a - p >= ctx.minRight) found.add(from + a + p);
      }
    }
  }
  const forbidden = forbiddenBreakSet(lw);
  return [...found].filter((p) => p > 0 && p < seg.length && !forbidden.has(p)).sort((a, b) => a - b);
}

// Maps offsets of the CH spelling (ß -> ss) back to the original word; positions inside an expansion are dropped.
function mapBack(word, breaks) {
  const map = new Map();
  let t = 0;
  for (let i = 0; i < word.length; i++) {
    map.set(t, i);
    t += word[i] === 'ß' ? 2 : 1;
  }
  map.set(t, word.length);
  return breaks.map((b) => map.get(b)).filter((b) => b !== undefined);
}

// --- Liang patterns (TeX format, German reformed orthography 2006; data in hyphen-de-1996.mjs) -----------------------

function newTrieNode() {
  return { c: new Map(), v: null };
}

// Pattern strings such as "a1b", ".ab3a" -> trie. A digit gives the value of the gap before the letter that follows it
// (gap k = after k letters). Equal patterns keep the larger value per gap, as TeX does.
export function compilePatterns(list) {
  const root = newTrieNode();
  for (const p of list) {
    const letters = [];
    const vals = [0];
    for (const ch of p) {
      if (ch >= '0' && ch <= '9') {
        const g = letters.length;
        const d = ch.charCodeAt(0) - 48;
        if (d > vals[g]) vals[g] = d;
      } else {
        letters.push(ch);
        vals.push(0);
      }
    }
    let node = root;
    for (const ch of letters) {
      let next = node.c.get(ch);
      if (next === undefined) {
        next = newTrieNode();
        node.c.set(ch, next);
      }
      node = next;
    }
    if (node.v === null) node.v = vals;
    else for (let g = 0; g < vals.length; g++) if (vals[g] > node.v[g]) node.v[g] = vals[g];
  }
  return root;
}

// Inverse of the front coding written by tools/hyphen/build-patterns.mjs.
export function decodePatterns(coded) {
  const out = [];
  let prev = '';
  for (const entry of coded.split('\n')) {
    const k = entry.charCodeAt(0) - 0x40;
    const p = prev.slice(0, k) + entry.slice(1);
    out.push(p);
    prev = p;
  }
  return out;
}

let shipped = null;
// The compiled German patterns of hyph-de-1996.tex (compiled once, on first use).
export function shippedPatterns() {
  if (shipped === null) {
    const patterns = decodePatterns(PATTERNS_FRONT_CODED);
    // The month permits Ap-ril. Anchor both noun forms so other words beginning with apr- keep their own breaks.
    patterns.push('.ap9ril.', '.ap9rils.');
    shipped = compilePatterns(patterns);
  }
  return shipped;
}

// Liang's algorithm on a lower-case segment: break offsets p (break before lw[p]) with an odd pattern value,
// p in [minLeft, length - minRight].
export function liangBreaks(lw, trie, minLeft = DEFAULT_MIN_LEFT, minRight = DEFAULT_MIN_RIGHT) {
  const padded = '.' + lw + '.';
  const n = padded.length;
  const best = new Uint8Array(n + 1);
  for (let i = 0; i < n; i++) {
    let node = trie;
    for (let j = i; j < n; j++) {
      node = node.c.get(padded[j]);
      if (node === undefined) break;
      const v = node.v;
      if (v !== null) {
        for (let g = 0; g < v.length; g++) {
          const pos = i + g;
          if (v[g] > best[pos]) best[pos] = v[g];
        }
      }
    }
  }
  const out = [];
  for (let p = minLeft; p <= lw.length - minRight; p++) {
    if (best[p + 1] % 2 === 1) out.push(p); // padded index p+1 is the letter after the break
  }
  return out;
}

// Patterns with compound parts (Orthos): the part boundaries are always allowed. A pattern break p inside a part
// is dropped when the syllable it starts runs over the part's end e and no pattern break lies in (p, e]:
// that is the misleading kind (with the synthetic parts Urin + stinkt of the tests: Urin|stinkt is kept, Ur|instinkt is
// dropped). The last part is never guarded.
function patternSegmentBreaks(seg, ctx) {
  const lw = seg.toLowerCase();
  const len = lw.length;
  const liang = liangBreaks(lw, ctx.trie, ctx.minLeft, ctx.minRight);
  const morph = (morphologyBreaks(seg, lw, ctx.region, ctx.orthos) || []).filter(
    (p) => p >= ctx.minLeft && p <= len - ctx.minRight
  );
  if (morph.length === 0) return liang;
  const parts = [0, ...morph, len];
  const pattern = new Set(liang);
  const misleading = (p) => {
    if (!ctx.guard) return false;
    for (let k = 0; k + 1 < parts.length; k++) {
      if (parts[k] < p && p < parts[k + 1]) {
        const e = parts[k + 1];
        if (e >= len) return false;
        for (let q = p + 1; q <= e; q++) if (pattern.has(q)) return false;
        return true;
      }
    }
    return false;
  };
  const kept = liang.filter((p) => !misleading(p));
  return [...new Set([...kept, ...morph])].sort((a, b) => a - b);
}

let graphemeSegmenter;

// Breaks are calculated in NFC. A caller inserts them into the original UTF-16 string.
function originalBreakOffsets(word, breaks) {
  graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const boundaries = new Set(breaks);
  const offsets = [];
  let normalizedEnd = 0;
  for (const { index, segment } of graphemeSegmenter.segment(word)) {
    normalizedEnd += segment.normalize('NFC').length;
    if (boundaries.has(normalizedEnd)) offsets.push(index + segment.length);
  }
  return offsets;
}

export function hyphenate(word, options = {}) {
  if (typeof word !== 'string') fail('hyphenate: word must be a string');
  const region = regionOf(options.region);
  const minLeft = Number.isInteger(options.minLeft) && options.minLeft >= 1 ? options.minLeft : DEFAULT_MIN_LEFT;
  const minRight = Number.isInteger(options.minRight) && options.minRight >= 1 ? options.minRight : DEFAULT_MIN_RIGHT;
  const orthos = options.orthos || null;
  const prefixes = options.prefixes === undefined ? DEFAULT_PREFIXES : options.prefixes;
  // patterns: default = the shipped German patterns; an array of pattern strings or a compiled trie; null = rules only
  let trie = options.patterns === undefined ? shippedPatterns() : options.patterns;
  if (Array.isArray(trie)) trie = compilePatterns(trie);
  const ctx = {
    region,
    orthos,
    prefixes,
    prefixCheck: options.prefixCheck === true,
    minLeft,
    minRight,
    trie: trie || null,
    guard: options.morphGuard !== false,
  };
  const text = word.normalize('NFC');
  if (text.length < minLeft + minRight) return [];

  let breaks;
  const fromTable = exceptionFor(text, options.exceptions);
  if (fromTable !== null) {
    breaks = fromTable;
  } else {
    breaks = computeBreaks(text, ctx);
  }
  const bounded = breaks.filter((p) => p >= minLeft && p <= text.length - minRight);
  return word === text || bounded.length === 0 ? bounded : originalBreakOffsets(word, bounded);
}

function computeBreaks(text, ctx) {
  // Only letters, optional hyphens between letter groups; all other characters block hyphenation.
  if (/[^\p{L}\-]/u.test(text)) return [];
  if (/^\p{L}+$/u.test(text) && text === text.toUpperCase() && text.length >= 2 && text !== text.toLowerCase())
    return [];
  if (text.toLowerCase().length !== text.length) return [];
  const isCh = ctx.region === 'CH';
  const work = isCh ? text.replace(/ß/g, 'ss') : text;
  const out = [];
  const segments = [];
  let pos = 0;
  for (const piece of work.split('-')) {
    segments.push({ text: piece, start: pos });
    pos += piece.length + 1; // the hyphen
  }
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    if (seg.text.length === 0) continue;
    if (s > 0) out.push(seg.start); // the hyphen itself: a break after it
    const inner = ctx.trie ? patternSegmentBreaks(seg.text, ctx) : segmentBreaks(seg.text, ctx);
    for (const p of inner) out.push(seg.start + p);
  }
  const unique = [...new Set(out)].sort((a, b) => a - b);
  return isCh ? mapBack(text, unique) : unique;
}

export const SOFT_HYPHEN = '­';

// The word with a soft hyphen (U+00AD) at each break, for export and print. The word itself is unchanged otherwise.
export function withSoftHyphens(word, options = {}) {
  const breaks = hyphenate(word, options);
  let out = '';
  let last = 0;
  for (const b of breaks) {
    out += word.slice(last, b) + SOFT_HYPHEN;
    last = b;
  }
  return out + word.slice(last);
}

// Shared helper for the tools and tests: the division string with the dots at the given breaks.
export function divisionOf(word, breaks) {
  let out = '';
  let last = 0;
  for (const b of [...breaks].sort((x, y) => x - y)) {
    out += word.slice(last, b) + DIVISION_MARK;
    last = b;
  }
  return out + word.slice(last);
}
