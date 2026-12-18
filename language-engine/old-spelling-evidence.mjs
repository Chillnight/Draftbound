// W7-GrammatikEngine DETERMINISMUS: evidence of the spelling epoch of a scene ("Altschreibung": daß, Thür ...). PURE: no Node-only APIs (renderer, utility, kernel).
// Several core rules stay silent in texts in the spelling before 1996. That is a property of the whole scene, not of a checked window, a live paragraph or a
// section of a core call. The caller derives it ONCE per scene from the whole scene text and passes it with every check as the context value
// `oldSpellingEvidence` (like redeStart and lineStart); the kernel hands it to the core (`set_document_evidence`). A caller that does not deliver the value gets
// the evidence of the checked text. The word lists and the rule below mirror core/src/rules/document.rs; a test keeps both in step.
//
// Because the value now applies to a whole scene, it must not be tripped by foreign-language or modern text:
//  - Only forms that are NOT a valid word of another language or of the modern German dictionary are markers. Left out on purpose: "That" (English), "Kaiserthum"
//    (valid modern German in Orthos) and the old nouns that are also current surnames or place names (Thal, Theil, Thier, Rath, Muth, Noth, Thurm).
//    A test checks every marker against the English and the modern German dictionary.
//  - Evidence is strong, as in P13R: at least two different old forms and at least three occurrences in all. A single "daß" does not make a scene old.

/** Unambiguous markers of the spelling before 1996 (core: MARKERS). */
export const OLD_SPELLING_MARKERS = Object.freeze([
  'daß',
  'muß',
  'mußte',
  'mußten',
  'müßte',
  'wußte',
  'wußten',
  'gewußt',
  'läßt',
  'laß',
  'faßte',
  'ißt',
  'naß',
  'blaß',
  'paßt',
  'paßte',
  'Thür',
  'Thüre',
  'Thränen',
  'thun',
  'giebt',
  'sey',
  'gieng',
  'Cigarre',
  'Cigarren',
  'Thaten',
  'Daß',
  'Muß',
]);

/** Markers that do not count for `marksLowercase` (core: CAPITALISED_ONLY). */
export const OLD_SPELLING_CAPITALISED_ONLY = Object.freeze(['Daß', 'Muß']);

/** Unambiguous old forms of the second list (core: STRONG_MARKERS). */
export const OLD_SPELLING_STRONG_MARKERS = Object.freeze([
  'daß',
  'Daß',
  'muß',
  'Muß',
  'mußte',
  'mußten',
  'müßte',
  'müßten',
  'wußte',
  'wußten',
  'gewußt',
  'läßt',
  'faßte',
  'paßte',
  'Thür',
  'Thüre',
  'Thränen',
  'thun',
  'giebt',
  'gieng',
]);

/** Threshold of the evidence (core: MIN_DIFFERENT, MIN_TOTAL). */
export const MIN_DIFFERENT_FORMS = 2;
export const MIN_OCCURRENCES = 3;

/** Bits of the flags word of the core export set_document_evidence (core: rules::document::flag). */
export const EVIDENCE_FLAG = Object.freeze({ MARKS: 1, MARKS_LOWERCASE: 2, STRONG: 4, PRESENT: 8 });

const MARKERS = new Set(OLD_SPELLING_MARKERS);
const CAPITALISED_ONLY = new Set(OLD_SPELLING_CAPITALISED_ONLY);
const STRONG_MARKERS = new Set(OLD_SPELLING_STRONG_MARKERS);
const NOT_ALPHABETIC = /[^\p{Alphabetic}]+/u;

/** Counts markers: { different, total } of the words of `words` found in `set` and accepted by `accept`. */
function Count() {
  const seen = new Set();
  let total = 0;
  return {
    add(word) {
      seen.add(word);
      total += 1;
    },
    met: () => seen.size >= MIN_DIFFERENT_FORMS && total >= MIN_OCCURRENCES,
  };
}

/**
 * Evidence of the spelling epoch of a text: { marks, marksLowercase, strong }, each true only with at least MIN_DIFFERENT_FORMS different markers of its list
 * and MIN_OCCURRENCES occurrences. The text is compared in NFC, like the core, which normalises its input. Complexity O(n).
 */
export function oldSpellingEvidence(text) {
  const marks = Count();
  const lowercase = Count();
  const strong = Count();
  for (const word of String(text).normalize('NFC').split(NOT_ALPHABETIC)) {
    if (MARKERS.has(word)) {
      marks.add(word);
      if (!CAPITALISED_ONLY.has(word)) lowercase.add(word);
    }
    if (STRONG_MARKERS.has(word)) strong.add(word);
  }
  return Object.freeze({ marks: marks.met(), marksLowercase: lowercase.met(), strong: strong.met() });
}

/** Validates a transported evidence value: exactly the three booleans. Returns the frozen value or null (also for undefined). */
export function normalizeOldSpellingEvidence(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 3 || !['marks', 'marksLowercase', 'strong'].every((key) => typeof value[key] === 'boolean'))
    return null;
  return Object.freeze({ marks: value.marks, marksLowercase: value.marksLowercase, strong: value.strong });
}

/** Flags word for the core (PRESENT always set). */
export function evidenceFlags(evidence) {
  return (
    EVIDENCE_FLAG.PRESENT |
    (evidence.marks ? EVIDENCE_FLAG.MARKS : 0) |
    (evidence.marksLowercase ? EVIDENCE_FLAG.MARKS_LOWERCASE : 0) |
    (evidence.strong ? EVIDENCE_FLAG.STRONG : 0)
  );
}

/** Small integer 0 to 7 for cache keys (0: none of the three). */
export function evidenceCode(evidence) {
  return (evidence.marks ? 1 : 0) | (evidence.marksLowercase ? 2 : 0) | (evidence.strong ? 4 : 0);
}

/** The evidence for a code of evidenceCode (a transported scene value of the live path), or null for anything but an integer 0 to 7. */
export function evidenceFromCode(code) {
  if (!Number.isInteger(code) || code < 0 || code > 7) return null;
  return Object.freeze({ marks: (code & 1) !== 0, marksLowercase: (code & 2) !== 0, strong: (code & 4) !== 0 });
}
