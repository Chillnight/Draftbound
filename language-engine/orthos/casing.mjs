// Draftbound Orthos: capitalisation classes and candidate spellings (PURE: no fs, no Node-only APIs).
//
// Letters decide the class. Case mapping is per code point and only single-code-point results are used
// (ß -> SS is ignored). Capital sharp s (U+1E9E) lower-cases to U+00DF (JS toLowerCase), so the lower-case and init-cap
// candidates of an ALL-CAPS word are written with ß: "STRAẞE" gives "straße" and "Straße" (Amtliches Regelwerk 2024
// § 25 E3). Outside ALL-CAPS words U+1E9E is not standard; the engine rejects it there (engine.mjs).

export const NOCAP = 'NOCAP';
export const INITCAP = 'INITCAP';
export const ALLCAP = 'ALLCAP';
export const HUHCAP = 'HUHCAP';

const LETTER = /\p{L}/u;

function mapCodePoint(ch, mapped) {
  return mapped.length === ch.length ? mapped : ch;
}

/** Lower-case mapping of one code point (U+1E9E gives U+00DF, § 25 E3). */
export function lowerChar(ch) {
  return mapCodePoint(ch, ch.toLowerCase());
}

/** Upper-case mapping of one code point (ß stays ß, because SS would change the length). */
export function upperChar(ch) {
  return mapCodePoint(ch, ch.toUpperCase());
}

export function lowerString(word) {
  let out = '';
  for (const ch of word) out += lowerChar(ch);
  return out;
}

/** Lower-cases the first code point, leaves everything else unchanged (Hunspell: the first character). */
export function lowerFirst(word) {
  if (word.length === 0) return word;
  const head = String.fromCodePoint(word.codePointAt(0));
  return lowerChar(head) + word.slice(head.length);
}

/**
 * Upper-cases the first code point and lower-cases the rest (Hunspell mkinitcap on the lower-cased word).
 * A head that has no upper-case form (for example "-") stays as it is, so "-TÜR" gives "-tür", not "-Tür".
 */
export function initCap(word) {
  if (word.length === 0) return word;
  const head = String.fromCodePoint(word.codePointAt(0));
  return upperChar(head) + lowerString(word.slice(head.length));
}

// A code unit with an upper-case form that differs from itself (ß has none of its own: SS changes the length).
function isUpperUnit(unit) {
  return unit !== unit.toLowerCase();
}

/**
 * Class of a word, decided by its letters only (Hunspell captype):
 * NOCAP (no upper-case letter); ALLCAP (no lower-case letter and at least two cased letters);
 * INITCAP (exactly one upper-case letter, and it is the FIRST CODE UNIT of the word); HUHCAP (anything else).
 * Caseless letters (no upper and lower form) and the German ß (its upper form is SS) do not count as lower case,
 * so "STRAßE" is ALLCAP while "-Tür" is HUHCAP (not INITCAP: its first code unit "-" is not upper case).
 */
export function caseClass(word) {
  let cased = 0;
  let upper = 0;
  let lower = 0;
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdfff) return caseClassByCodePoint(word);
    const flags = unitFlags(code);
    if (flags & FLAG_CASED) cased += 1;
    if (flags & FLAG_UPPER) upper += 1;
    if (flags & FLAG_LOWER) lower += 1;
  }
  if (upper === 0) return NOCAP;
  if (lower === 0 && cased >= 2) return ALLCAP;
  if (upper === 1 && word.length > 0 && isUpperUnit(word[0])) return INITCAP;
  return HUHCAP;
}

// Case flags of one BMP code unit, computed once per unit: letters with an upper or lower form, "ß" and non-letters are 0.
const FLAG_CASED = 1;
const FLAG_UPPER = 2;
const FLAG_LOWER = 4;
const FLAG_KNOWN = 8;
const unitFlagTable = new Uint8Array(0x10000);
function unitFlags(code) {
  let flags = unitFlagTable[code];
  if ((flags & FLAG_KNOWN) === 0) {
    const ch = String.fromCharCode(code);
    flags = FLAG_KNOWN;
    if (ch !== 'ß' && LETTER.test(ch)) {
      const isUpper = ch !== ch.toLowerCase();
      const isLower = ch !== ch.toUpperCase();
      if (isUpper || isLower) flags |= FLAG_CASED;
      if (isUpper) flags |= FLAG_UPPER;
      if (isLower) flags |= FLAG_LOWER;
    }
    unitFlagTable[code] = flags;
  }
  return flags;
}

// The same classification by code point (words with surrogates).
function caseClassByCodePoint(word) {
  let cased = 0;
  let upper = 0;
  let lower = 0;
  for (const ch of word) {
    if (ch === 'ß' || !LETTER.test(ch)) continue;
    const isUpper = ch !== ch.toLowerCase();
    const isLower = ch !== ch.toUpperCase();
    if (isUpper || isLower) cased += 1;
    if (isUpper) upper += 1;
    if (isLower) lower += 1;
  }
  if (upper === 0) return NOCAP;
  if (lower === 0 && cased >= 2) return ALLCAP;
  if (upper === 1 && word.length > 0 && isUpperUnit(word[0])) return INITCAP;
  return HUHCAP;
}

/** True when every code unit is below U+0300: such strings are unchanged by NFC (all German letters are). */
export function isNfcStable(text) {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) >= 0x300) return false;
  }
  return true;
}

// Start positions of "ss" (lower case) in base; overlapping occurrences are all listed.
function ssPositions(base) {
  const positions = [];
  for (let p = 0; p + 1 < base.length; p++) {
    if (base[p] === 's' && base[p + 1] === 's') positions.push(p);
  }
  return positions;
}

// base with every chosen "ss" (sorted, non-overlapping start positions) replaced by "ß".
function replaceSsAt(base, positions) {
  let out = '';
  let last = 0;
  for (const p of positions) {
    out += base.slice(last, p) + 'ß';
    last = p + 2;
  }
  return out + base.slice(last);
}

/**
 * Sharp-s variants of base (CHECKSHARPS, DE/AT only). With up to 4 "ss" occurrences every non-empty
 * combination of non-overlapping occurrences is produced; with more, only the all-replaced variant
 * (greedy from the left, non-overlapping). The unchanged base is NOT included.
 */
export function sharpVariants(base) {
  const positions = ssPositions(base);
  if (positions.length === 0) return [];
  const variants = [];
  if (positions.length <= 4) {
    const total = 2 ** positions.length;
    for (let mask = 1; mask < total; mask++) {
      const chosen = [];
      let overlapping = false;
      for (let k = 0; k < positions.length; k++) {
        if ((mask & (1 << k)) === 0) continue;
        const p = positions[k];
        if (chosen.length > 0 && p < chosen[chosen.length - 1] + 2) {
          overlapping = true;
          break;
        }
        chosen.push(p);
      }
      if (!overlapping) variants.push(replaceSsAt(base, chosen));
    }
  } else {
    const chosen = [];
    for (const p of positions) {
      if (chosen.length === 0 || p >= chosen[chosen.length - 1] + 2) chosen.push(p);
    }
    variants.push(replaceSsAt(base, chosen));
  }
  return variants;
}

/**
 * Candidate spellings in the order they are tried, each with its `via` label.
 * NOCAP and HUHCAP: the word only. INITCAP: word, lowerFirst(word).
 * ALLCAP: word, lower(word), initCap(word), then (if sharpS) the sharp-s variants of lower and initCap.
 * Duplicates are dropped (first occurrence wins).
 */
export function candidatesFor(word, cls, sharpS) {
  const list = [];
  const add = (form, via) => {
    for (const c of list) if (c.form === form) return;
    list.push({ form, via });
  };
  if (cls === NOCAP || cls === HUHCAP) {
    add(word, 'exact');
  } else if (cls === INITCAP) {
    add(word, 'exact');
    add(lowerFirst(word), 'lowercase');
  } else {
    const lower = lowerString(word);
    const capital = initCap(word);
    add(word, 'exact');
    add(lower, 'lowercase');
    add(capital, 'initcap');
    if (sharpS) {
      for (const v of sharpVariants(lower)) add(v, 'sharp-s');
      for (const v of sharpVariants(capital)) add(v, 'sharp-s');
    }
  }
  return list;
}
