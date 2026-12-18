import { foldForm } from '../../language-engine/analysis/scene-indexer.mjs';
import { isSingleWord, REPORTING_FORMS } from '../../language-engine/analysis/book-profile-contract.mjs';
import { WORK_REFERENCE_EDITIONS, PENDING_REFERENCE_EDITIONS } from './work-reference-editions.mjs';

export { REPORTING_FORMS };
export const BAND_LABELS = Object.freeze(['1–3', '4–7', '8–14', '15–24', '25+']);
export const EDITIONS = Object.freeze([...WORK_REFERENCE_EDITIONS, ...PENDING_REFERENCE_EDITIONS]);
export const editionById = (id) => EDITIONS.find((edition) => edition.id === id);
export const baseLanguage = (locale) => String(locale ?? '').toLowerCase().split(/[-_]/)[0];
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const boundedCounts = (object, maximum) => object && Object.values(object).every((n) => count(n) && n <= maximum);

export function exactKey(input) {
  const text = String(input ?? '').trim().normalize('NFC');
  if (!isSingleWord(text)) return '';
  return foldForm(text);
}

/** The shipped edition schema pins tokenization, selection and folding in this profile revision. */
export function hasWordProfile(book) {
  return book?.schemaVersion === 1 && book.profileRevision === 'eltec-deu-whole-book-1' &&
    book.indexVersion === 3 && book.provider === 'js' && book.language === 'de' &&
    /^[a-f\d]{64}$/.test(book.sourceSha256) && count(book.words) && book.words > 0 &&
    boundedCounts(book.formCounts, book.words);
}

export function hasRhythm(book) {
  if (book?.indexVersion !== 3 || book.provider !== 'js' || book.sentenceRule !== 'analysis-sentence-1' ||
      book.bands !== 'rhythm-2' || !count(book.words) || !count(book.sentences) ||
      !Array.isArray(book.counts) || book.counts.length !== BAND_LABELS.length ||
      !book.counts.every(count) || book.counts.reduce((sum, n) => sum + n, 0) !== book.sentences) return false;
  const [veryShort, short, medium, long, veryLong] = book.counts;
  const minimumWords = veryShort + 4 * short + 8 * medium + 15 * long + 25 * veryLong;
  const maximumWords = veryLong ? Infinity : 3 * veryShort + 7 * short + 14 * medium + 24 * long;
  return book.words >= minimumWords && book.words <= maximumWords;
}

export function speechState(book) {
  if (!book || book.speechRule !== 'speech-spans-4' || book.speechShareRule !== 'speech-share-1' ||
      book.speechSegmentRule !== 'token-bearing-speech-region-1' || book.speechComparisonStatus === 'unsupported' ||
      ![book.speechWords, book.narrationWords, book.unknownWords, book.speechSegments].every(count) ||
      book.speechWords + book.narrationWords + book.unknownWords !== book.words) return 'unavailable';
  if (book.speechComparisonStatus === 'limited' ||
      book.quoteAudit?.narrationWordsInsideMultilineQuotes / book.words >= 0.05) return 'limited';
  return book.speechComparisonStatus === 'measured' ? 'measured' : 'unavailable';
}

export function overlap(left, right) {
  if (!hasRhythm(left) || !hasRhythm(right) || baseLanguage(left.language) !== baseLanguage(right.language) ||
      left.sentences < 100 || right.sentences < 100) return null;
  return 100 * left.counts.reduce((sum, n, index) =>
    sum + Math.min(n / left.sentences, right.counts[index] / right.sentences), 0);
}

export function quotient(numerator, denominator, scale = 1) {
  return count(numerator) && count(denominator) && denominator > 0 ? scale * numerator / denominator : null;
}

/** Keep rare counts and differences distinguishable from measured zero. */
export function numberText(value, language, digits = 4, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const formatter = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { maximumFractionDigits: digits });
  const absolute = Math.abs(value);
  const step = 10 ** -digits;
  const magnitude = absolute > 0 && absolute < step ? '< ' + formatter.format(step) : formatter.format(absolute);
  return (value < 0 ? '−' : signed && value > 0 ? '+' : '') + magnitude;
}
