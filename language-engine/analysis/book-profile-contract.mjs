// Small, browser-safe contract shared by the client and the worker. No scene text or open-ended maps in a profile.
import { ANALYSIS_INDEX_VERSION, LANGUAGES, REVISION_PATTERN } from './contracts.mjs';
import { createWordRegExp } from './word-pattern.mjs';

export const REPORTING_FORMS = Object.freeze(['sagte', 'fragte', 'antwortete', 'rief', 'flüsterte', 'erwiderte']);
export const BOOK_WORD_METHOD = Object.freeze({
  indexVersion: ANALYSIS_INDEX_VERSION, provider: 'js', wordRule: 'word-pattern-1',
  normalizationVersion: 'fold-form-1', selectionPolicy: 'included-manuscript-all-registers-1',
});
export const BOOK_METHOD = Object.freeze({
  ...BOOK_WORD_METHOD, sentenceRule: 'analysis-sentence-1', bands: 'rhythm-2',
  speechRule: 'speech-spans-4', speechShareRule: 'speech-share-1',
  speechSegmentRule: 'token-bearing-speech-region-1', tagRule: 'dialog-tags-1',
});
export const AUDIT_FIELDS = Object.freeze(['crossLinePairs', 'wordsInsideMultilineQuotes', 'speechWordsInsideMultilineQuotes',
  'narrationWordsInsideMultilineQuotes', 'unknownWordsInsideMultilineQuotes']);
export const BOOK_SCOPE = Object.freeze({ kind: 'project' });
export const BOOK_FILTER = Object.freeze({ manuscriptOnly: true });
export const LIMITED_MULTILINE = 'multiline-narration-at-least-five-percent-of-words';
export const UNSUPPORTED_TYPOGRAPHY = 'unsupported-quotation-convention';
export const isBookMetric = (id) => id === 'wholeBookProfile' || id === 'exactWordFrequency';
export const isSingleWord = (key) => typeof key === 'string' && key.length > 0 && key.length <= 100 &&
  createWordRegExp().exec(key)?.[0] === key;
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const matches = (value, version) => Object.entries(version).every(([key, item]) => value[key] === item);
const namedCounts = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key) && integer(value[key]));
const PROFILE_KEYS = Object.freeze([...Object.keys(BOOK_METHOD), 'language', 'scenes', 'words', 'sentences', 'counts',
  'formCounts', 'tagFormCounts', 'speechWords', 'narrationWords', 'unknownWords', 'speechSegments', 'quoteAudit',
  'speechComparisonStatus', 'speechComparisonReason']);

export function validBookProfile(p) {
  if (!record(p) || Object.keys(p).some((key) => !PROFILE_KEYS.includes(key)) || !matches(p, BOOK_METHOD) ||
      !LANGUAGES.includes(p.language) || p.language === 'en' || !integer(p.scenes) || !integer(p.words) ||
      !integer(p.sentences) || p.sentences > p.words || !Array.isArray(p.counts) || p.counts.length !== 5 ||
      !p.counts.every(integer) || p.counts.reduce((sum, n) => sum + n, 0) !== p.sentences ||
      (p.scenes === 0 && p.words !== 0)) return false;
  const [a, b, c, d, e] = p.counts;
  if (p.words < a + 4*b + 8*c + 15*d + 25*e || (!e && p.words > 3*a + 7*b + 14*c + 24*d)) return false;
  if (!namedCounts(p.formCounts, REPORTING_FORMS) || !namedCounts(p.tagFormCounts, REPORTING_FORMS) ||
      !REPORTING_FORMS.every((key) => p.tagFormCounts[key] <= p.formCounts[key]) ||
      REPORTING_FORMS.reduce((sum, key) => sum + p.formCounts[key], 0) > p.words) return false;
  if (![p.speechWords, p.narrationWords, p.unknownWords, p.speechSegments].every(integer) ||
      p.speechWords + p.narrationWords + p.unknownWords !== p.words || p.speechSegments > p.speechWords ||
      (p.speechWords > 0 && !p.speechSegments)) return false;
  const audit = p.quoteAudit;
  if (!namedCounts(audit, AUDIT_FIELDS) || audit.speechWordsInsideMultilineQuotes > p.speechWords ||
      audit.narrationWordsInsideMultilineQuotes > p.narrationWords || audit.unknownWordsInsideMultilineQuotes > p.unknownWords ||
      audit.wordsInsideMultilineQuotes !== audit.speechWordsInsideMultilineQuotes + audit.narrationWordsInsideMultilineQuotes +
        audit.unknownWordsInsideMultilineQuotes) return false;
  if (p.speechComparisonStatus === 'unsupported') return p.speechComparisonReason === UNSUPPORTED_TYPOGRAPHY;
  const limited = p.words > 0 && 20 * audit.narrationWordsInsideMultilineQuotes >= p.words;
  return p.speechComparisonStatus === (limited ? 'limited' : 'measured') &&
    p.speechComparisonReason === (limited ? LIMITED_MULTILINE : null);
}

export function validBookReply(result, metricId, key) {
  if (!record(result) || !REVISION_PATTERN.test(result.revision) || !integer(result.epoch) ||
      result.metricId !== metricId || result.scope?.kind !== 'project' || !LANGUAGES.includes(result.language)) return false;
  if (metricId === 'wholeBookProfile') return result.definitionVersion === 'whole-book-profile-1' &&
    validBookProfile(result.profile) && result.profile.language === result.language && result.value === result.profile.words;
  return result.definitionVersion === 'exact-word-frequency-1' && matches(result, BOOK_WORD_METHOD) &&
    isSingleWord(key) && result.key === key && integer(result.numerator) && integer(result.denominator) &&
    result.numerator <= result.denominator &&
    result.value === (result.denominator ? result.numerator / result.denominator : null);
}
