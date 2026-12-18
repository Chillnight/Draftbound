export {
  createLanguageEngine,
  deduplicateIssues,
  MAX_CACHEABLE_TEXT_LENGTH,
  MAX_CHECK_TEXT_LENGTH,
  MAX_ISSUES_PER_CHECK,
} from './engine.mjs';
export {
  ENGINE_VERSION,
  AUTO_FIX_SAFETY,
  ISSUE_CATEGORIES,
  createUnifiedIssue,
  stableHash,
  stableStringify,
} from './model.mjs';
export {
  PROFILES,
  RULES,
  OFFICIAL_RULE_BASELINE,
  getAllRuleMetadata,
  getProfileMetadata,
  getRuleMetadata,
  runDraftboundRules,
} from './rules.mjs';
export {
  FANTASY_LEXICON,
  FANTASY_LEXICON_METADATA,
  FANTASY_LEXICON_REVISION,
  LANGUAGE_VARIANTS,
  buildLexicon,
  fantasyWords,
  getExactLexiconEntries,
  getExactLexiconWords,
  getLexiconSuggestionCandidates,
  isWordKnown,
  languageFold,
  matchKnownLexiconRanges,
  normalizeLanguage,
  resolveLexiconEntry,
  toHunspellLanguage,
  tokenizeWords,
} from './lexicons.mjs';
export {
  levenshteinDistance,
  rankTypoSuggestions,
  runHunspellProvider,
} from './providers.mjs';
export { createIgnoreState, consumeIgnoreOnce, filterIgnoredIssues, ignoreIssue, issueIgnoreKey } from './ignore.mjs';
export { evaluateLanguageCorpus } from './corpus.mjs';
export { buildVerbAgreementIndex, resolveVerbAgreement } from './agreement-index.mjs';
export { fehlerbildKlasse } from './orthos-grammar/gleichwertig.mjs'; // RK24e R2: Fehlerbild-Klassen für das Kontextmenü (reine Funktion, kein Kern- oder Loader-Zugriff)
