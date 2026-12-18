// Limits and small helpers shared by the provider modules (language-engine/providers/).
export const MAX_HUNSPELL_WORDS_PER_BATCH = 15000;
export const MAX_HUNSPELL_SUGGESTION_WORDS = 100;
// W6-Stressfix F3: a word over this many UTF-16 units is left out before the provider, for every language (counted, not checked).
export const MAX_HUNSPELL_WORD_UNITS = 100;
export const GERMAN_ARTIFACT_STATES = new Set(['missing', 'corrupt', 'incompatible']);
export const ORTHOS_ENGINE_LABELS = new Set(['Draftbound Orthos']);

/**
 * The key of a word in the word sets and maps of the spelling provider: its exact spelling, in NFC. Upper and lower case are part of the spelling
 * ("Dach" is valid, "dach" is not), so the verdict and the suggestions of one spelling never stand in for another one.
 * @param {string} word a word of the text or of a plan (any value is read as a string)
 * @returns {string} the key: the word in Unicode normalisation form C, case unchanged
 */
export function spellingKey(word) {
  return String(word).normalize('NFC');
}

export function assertNotAborted(signal) {
  if (signal?.aborted) {
    const error = new Error('Language check cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

/** The words a spelling adapter reported, as a set (the answer is a list of strings or of { word } objects). */
export function wordsFromResult(result) {
  const items = Array.isArray(result) ? result : Array.isArray(result?.misspelled) ? result.misspelled : [];
  return new Set(
    items.map((item) => (typeof item === 'string' ? item : item?.word)).filter((value) => typeof value === 'string')
  );
}
