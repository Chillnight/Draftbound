// Payload bit layout of the Draftbound German speller artifact (see agents/SPELLER-CONTRACT.md in the W5 work folder).
// One uint32 per word form; per-region flags use bit = base + regionIndex (DE = 0, AT = 1, CH = 2).
export const REGIONS = Object.freeze(['DE', 'AT', 'CH']);
export const STANDALONE = 0,
  BEGIN = 3,
  MIDDLE = 6,
  END = 9,
  FORBIDDEN = 12,
  NOSUGGEST = 15,
  INFLECTED = 18,
  KNOWN_MISSPELLING = 21,
  HISTORICAL = 24,
  REVIEWED = 27;
export const OFFICIAL_BIT = 30;
// Region-independent provenance flag (W6 morphology overlay): the form was added or extended by the german-pos-dict
// morphology overlay (tools/speller/morph-overlay.mjs). Set only together with a new region validity (STANDALONE and
// INFLECTED of that region). Bit 31 is the last free bit of the uint32.
export const MORPHOLOGY_BIT = 31;

/** 'de-DE' | 'DE' → 0, 'de-AT' | 'AT' → 1, 'de-CH' | 'CH' → 2; anything else throws. */
export function regionIndex(region) {
  const code = String(region).length > 2 ? String(region).slice(3) : String(region);
  const index = REGIONS.indexOf(code);
  if (index < 0) throw new RangeError(`Unsupported speller region: ${region}`);
  return index;
}
export const has = (payload, base, r) => ((payload >>> (base + r)) & 1) === 1;
export const set = (payload, base, r) => (payload | (1 << (base + r))) >>> 0;
export const isOfficial = (payload) => ((payload >>> OFFICIAL_BIT) & 1) === 1;
export const setOfficial = (payload) => (payload | (1 << OFFICIAL_BIT)) >>> 0;
export const isMorphology = (payload) => ((payload >>> MORPHOLOGY_BIT) & 1) === 1;
export const setMorphology = (payload) => (payload | (1 << MORPHOLOGY_BIT)) >>> 0;
/**
 * OT3 compound-free marker: MORPHOLOGY + NOSUGGEST in region r marks a form that is a word of the speller only (the K5/K6 morphology classes and the
 * non-base forms of the reviewed R3 entries). compound.mjs reads such a form without its STANDALONE bit; the suggester never offers it. The artifact build
 * (tools/speller/morph-overlay.mjs markCompoundFree, assertCompoundFreeMarkers) is the only writer and asserts the set of marked forms.
 */
export const isCompoundFreeMarked = (payload, r) => isMorphology(payload) && has(payload, NOSUGGEST, r);

/** Exact-form validity in region r (contract rule). `form` is needed for the Swiss "no ß" exception of OFFICIAL. */
export function validForm(payload, r, form) {
  if (has(payload, FORBIDDEN, r) || has(payload, KNOWN_MISSPELLING, r) || has(payload, HISTORICAL, r)) return false;
  if (has(payload, STANDALONE, r) || has(payload, REVIEWED, r)) return true;
  return isOfficial(payload) && !(r === 2 && form.includes('ß'));
}
/** May this form be used as a compound part with the given role base (BEGIN/MIDDLE/END) in region r?
 * Historical spellings are excluded as well ("Fluß" must not make "Flußufer" valid). */
export function compoundRole(payload, role, r) {
  return (
    has(payload, role, r) &&
    !has(payload, FORBIDDEN, r) &&
    !has(payload, KNOWN_MISSPELLING, r) &&
    !has(payload, HISTORICAL, r)
  );
}
