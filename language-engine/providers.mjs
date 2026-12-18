// Facade of the provider modules (language-engine/providers/): the callers keep importing from here.
export {
  MAX_HUNSPELL_SUGGESTION_WORDS,
  MAX_HUNSPELL_WORD_UNITS,
  MAX_HUNSPELL_WORDS_PER_BATCH,
} from './providers/common.mjs';
export { completePendingDuplicates, levenshteinDistance, rankTypoSuggestions } from './providers/suggestions.mjs';
export { runHunspellProvider } from './providers/spelling.mjs';
