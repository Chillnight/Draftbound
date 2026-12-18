// One scene at a time in the analysis worker. Counts are tied to the immutable index object; the
// cache cannot retain its text and a changed index cannot reuse an old contribution.
import { AUDIT_FIELDS, BOOK_FILTER, BOOK_METHOD, BOOK_SCOPE, BOOK_WORD_METHOD, LIMITED_MULTILINE, REPORTING_FORMS,
  UNSUPPORTED_TYPOGRAPHY, isSingleWord, validBookReply } from './book-profile-contract.mjs';
import { findDialogTags, DIALOG_TAGS_VERSION } from './dialog-tags-reader.mjs';
import { histogramOfViews } from './metrics/sentence-length.mjs';
import { SpeechShareMetric } from './metrics/speech-share.mjs';
import { missingStatistic, statisticResult } from './results.mjs';
import { foldForm } from './scene-indexer.mjs';
import { JsSegmentationProvider } from './segmentation-provider.mjs';
import { classifySpeechRegions, multilineQuoteRanges } from './speech-spans.mjs';
import { DEFAULT_SLICE_WORDS, SliceCancelled } from './slicing.mjs';
import { RHYTHM_DEFINITION_VERSION, bandOf } from './style/definitions.mjs';

const js = new JsSegmentationProvider();
const definitionsCurrent = js.sentenceRule === BOOK_METHOD.sentenceRule && js.speechRule === BOOK_METHOD.speechRule &&
  DIALOG_TAGS_VERSION === BOOK_METHOD.tagRule && RHYTHM_DEFINITION_VERSION === BOOK_METHOD.bands &&
  new SpeechShareMetric().definitionVersion === BOOK_METHOD.speechShareRule;
const countsOf = (keys) => Object.fromEntries(keys.map((key) => [key, 0]));
const totals = ['scenes', 'words', 'sentences', 'speechWords', 'narrationWords', 'unknownWords', 'speechSegments'];
const strategies = {
  wholeBookProfile: { id: 'wholeBookProfile', definitionVersion: 'whole-book-profile-1', unit: 'words' },
  exactWordFrequency: { id: 'exactWordFrequency', definitionVersion: 'exact-word-frequency-1', unit: 'share of all words' },
};

function emptyProfile(language) {
  return { ...BOOK_METHOD, language, ...countsOf(totals), counts: [0, 0, 0, 0, 0],
    formCounts: countsOf(REPORTING_FORMS), tagFormCounts: countsOf(REPORTING_FORMS),
    quoteAudit: countsOf(AUDIT_FIELDS), speechComparisonStatus: 'measured', speechComparisonReason: null };
}

function lowerBound(starts, offset) {
  let low = 0, high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] < offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

// For another active segmentation provider project the reference's actual JS breaks onto the
// shared JS word offsets. Like SceneIndexer, multiple breaks before one token begin just one sentence.
function referenceBands(index, segmented, profile) {
  let first = 0, paragraph = 0, sentence = 0;
  const { paragraphStarts, sentenceBreaks } = segmented;
  while (paragraph < paragraphStarts.length || sentence < sentenceBreaks.length) {
    const nextParagraph = paragraphStarts[paragraph] ?? Infinity;
    const nextSentence = sentenceBreaks[sentence] ?? Infinity;
    const offset = Math.min(nextParagraph, nextSentence);
    if (offset === nextParagraph) paragraph++;
    if (offset === nextSentence) sentence++;
    const next = lowerBound(index.start, offset);
    if (next > first) profile.counts[bandOf(next - first)]++;
    first = next;
  }
  if (index.count > first) profile.counts[bandOf(index.count - first)]++;
}

// The measured German editions audit the nearest non-nesting »…« pair across LF. Reverse
// guillemets are also used in manuscripts. Infer their direction from classified speech first
// so that two ordinary Swiss quotations never turn the intervening narration into a quotation.
function auditedRanges(text, regions) {
  if (!text.includes('\n')) return [];
  let german = 0, swiss = 0;
  for (const region of regions) {
    if (region.state !== 'speech') continue;
    const opening = text[region.start - 1], closing = text[region.end];
    if (opening === '»' && closing === '«') german++;
    if (opening === '«' && closing === '»') swiss++;
  }
  const reverse = swiss > german || (!german && !swiss && text.match(/[»«]/u)?.[0] === '«');
  const pairs = reverse ? /«[^»«]*»/gu : /»[^»«]*«/gu;
  const ranges = [];
  for (const pair of text.matchAll(pairs)) {
    if (pair[0].includes('\n')) ranges.push({ start: pair.index + 1, end: pair.index + pair[0].length - 1 });
  }
  if (/[„“"]/u.test(text)) {
    for (const range of multilineQuoteRanges(text, regions)) {
      if (!'«»'.includes(text[range.start])) ranges.push({ start: range.start + 1, end: range.end - 1 });
    }
    ranges.sort((left, right) => left.start - right.start);
  }
  // Count tokens in nested or overlapping ranges only once.
  const merged = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}

function unsupportedQuoteWords(text, index, regions, multiline) {
  // Follow complete outer pairs through paragraph breaks. Ignore embedded quotes, token-internal
  // apostrophes and German elisions. A trailing possessive apostrophe cannot open a pair.
  const partners = { '‹': '›', '›': '‹', '‘': '’', "'": "'" };
  let region = 0, range = 0, words = 0, token = 0, expected = '', firstToken = 0, firstRegion = 0;
  for (const match of text.matchAll(/[›‹‘’']/gu)) {
    const mark = match[0], at = match.index;
    while (region < regions.length && regions[region].end <= at) region++;
    while (range < multiline.length && multiline[range].end <= at) range++;
    const speech = regions[region];
    if ((speech?.state === 'speech' && speech.start <= at) || multiline[range]?.start <= at) continue;
    while (token < index.count && index.end[token] <= at) token++;
    if (index.start[token] < at && index.end[token] > at) continue;
    const wordOnLeft = token > 0 && index.end[token - 1] === at;
    const wordOnRight = index.start[token] === at + 1;
    if (expected === mark && !wordOnRight && token > firstToken) {
      words += token - firstToken;
      // A recognized inner speech region already contributes to the positive evidence.
      for (let i = firstRegion; i < region; i++) {
        if (regions[i].state === 'speech')
          words -= Math.max(0, Math.min(token, lowerBound(index.start, regions[i].end)) -
            Math.max(firstToken, lowerBound(index.start, regions[i].start)));
      }
      expected = '';
      continue;
    }
    if (!partners[mark] || wordOnLeft || !text[at + 1]) continue;
    if (mark === "'" && (!wordOnRight || /^(?:s|n|ne|nen|nem|ner)(?:\s|$)/iu.test(text.slice(at + 1, at + 7)))) continue;
    if (mark === '‘' && /\s/u.test(text[at + 1])) continue; // German ‚…‘ ends at this mark.
    expected = partners[mark];
    firstToken = token;
    firstRegion = region;
  }
  return words;
}

async function measureScene(view, context) {
  const { index, text } = view;
  const { language, interner, jsIndex, sliceWords, checkpoint } = context;
  const profile = emptyProfile(language);
  profile.scenes = 1;
  profile.words = index.count;
  let regions;
  if (jsIndex) {
    for (const [length, count] of histogramOfViews([view])) profile.counts[bandOf(length)] += count;
    regions = classifySpeechRegions(text);
  } else {
    const segmented = js.segmentScene(text);
    referenceBands(index, segmented, profile);
    regions = segmented.speech;
  }
  profile.sentences = profile.counts.reduce((sum, n) => sum + n, 0);
  const audit = profile.quoteAudit, ranges = auditedRanges(text, regions);
  audit.crossLinePairs = ranges.length;
  const forms = new Map(REPORTING_FORMS.map((form) => [interner.lookup(form), form]));
  let region = 0, lastSpoken = -1, range = 0;
  for (let first = 0; first < index.count; first += sliceWords) {
    if (first) await checkpoint();
    const limit = Math.min(first + sliceWords, index.count);
    for (let i = first; i < limit; i++) {
      const start = index.start[i];
      const form = forms.get(index.formId[i]);
      if (form) profile.formCounts[form]++;
      while (region < regions.length && regions[region].end <= start) region++;
      const speech = regions[region];
      const state = speech && speech.start <= start ? speech.state : 'narration';
      if (state === 'speech') {
        profile.speechWords++;
        if (lastSpoken !== region) profile.speechSegments++;
        lastSpoken = region;
      } else if (state === 'unknown') profile.unknownWords++;
      else profile.narrationWords++;
      while (range < ranges.length && ranges[range].end <= start) range++;
      if (range < ranges.length && ranges[range].start <= start) {
        audit.wordsInsideMultilineQuotes++;
        if (state === 'speech') audit.speechWordsInsideMultilineQuotes++;
        else if (state === 'unknown') audit.unknownWordsInsideMultilineQuotes++;
        else audit.narrationWordsInsideMultilineQuotes++;
      }
    }
  }
  if (profile.speechSegments && REPORTING_FORMS.some((key) => profile.formCounts[key])) {
    const seen = new Set();
    for (const { verb } of findDialogTags(text, regions).tags) {
      const i = lowerBound(index.start, verb.start);
      if (index.start[i] !== verb.start || index.end[i] !== verb.end || seen.has(i)) continue;
      const form = forms.get(index.formId[i]);
      if (form) { profile.tagFormCounts[form]++; seen.add(i); }
    }
  }
  return { profile, unsupportedWords: unsupportedQuoteWords(text, index, regions, ranges) };
}

function addScene(profile, part) {
  for (const key of totals) profile[key] += part[key];
  for (let i = 0; i < profile.counts.length; i++) profile.counts[i] += part.counts[i];
  for (const key of REPORTING_FORMS) {
    profile.formCounts[key] += part.formCounts[key];
    profile.tagFormCounts[key] += part.tagFormCounts[key];
  }
  for (const key of AUDIT_FIELDS) profile.quoteAudit[key] += part.quoteAudit[key];
}

/** A worker session owns one cache of scene contributions and up to 32 exact counts of its last revision. */
export function createBookMetrics({ session, segmentation, sliceWords = DEFAULT_SLICE_WORDS, yieldFn }) {
  const parts = new WeakMap(), counts = new Map();
  let generation = 0, lastRevision = '', cachedProfile;
  const invalidate = () => { generation++; counts.clear(); cachedProfile = null; };
  async function measure(request, revision) {
    const { metricId, epoch } = request, scope = BOOK_SCOPE;
    const strategy = strategies[metricId], language = session.languageCode;
    const missing = (status, reason, progress) => missingStatistic({ ...strategy, metricId, scope, epoch, revision, status, reason, progress });
    if (!session.config.switches.enabled) return missing('disabled', 'disabled');
    if (request.scope.kind !== 'project' || request.scope.ids || request.scope.range || request.filters.manuscriptOnly !== true ||
        Object.keys(request.filters).some((key) => key !== 'manuscriptOnly')) return missing('unsupported', 'scope');
    if (request.revision && request.revision !== revision) return missing('stale', 'revision');
    if (metricId === 'wholeBookProfile' && language === 'en') return missing('unsupported', 'language');
    if (!definitionsCurrent) return missing('unsupported', 'definition-version');
    const key = request.params.key && foldForm(request.params.key);
    if (Object.keys(request.params).some((param) => metricId !== 'exactWordFrequency' || param !== 'key'))
      return missing('unsupported', 'params');
    if (metricId === 'exactWordFrequency' && !isSingleWord(key)) return missing('unsupported', 'word-key');
    const state = session.resolve(scope, BOOK_FILTER);
    if (state.corrupt || state.limited) return missing('partial', state.corrupt ? 'corrupt-index' : 'budget-limited');
    if (state.pending) return missing('updating', 'indexing', { done: state.views.length, total: state.rows.length });
    if (lastRevision !== revision) { counts.clear(); cachedProfile = null; lastRevision = revision; }
    const ticket = generation, configRevision = session.revisions.metrics;
    const cancelled = () => session.disposed || !session.config.switches.enabled ||
      generation !== ticket || session.revisions.metrics !== configRevision;
    const checkpoint = async () => { await yieldFn(); if (cancelled()) throw new SliceCancelled(); };
    const context = { language, interner: session.interner, sliceWords, checkpoint,
      jsIndex: segmentation.constructor === JsSegmentationProvider };
    let result;
    try {
      let units = 0;
      if (metricId === 'wholeBookProfile') {
        if (!cachedProfile) {
          const profile = emptyProfile(language);
          let unsupportedWords = 0;
          for (const view of state.views) {
            if (units >= sliceWords) { await checkpoint(); units = 0; }
            let part = parts.get(view.index);
            if (!part) {
              part = await measureScene(view, context);
              if (cancelled()) throw new SliceCancelled();
              parts.set(view.index, part);
            }
            addScene(profile, part.profile);
            unsupportedWords += part.unsupportedWords;
            units += Math.max(100, view.index.count);
          }
          // Classify the primary outer convention across the whole book. A secondary convention
          // in an embedded quotation or a few titles is not evidence that the whole method is unavailable.
          if (unsupportedWords > 0 && unsupportedWords >= profile.speechWords) {
            profile.speechComparisonStatus = 'unsupported';
            profile.speechComparisonReason = UNSUPPORTED_TYPOGRAPHY;
          } else if (profile.words && 20 * profile.quoteAudit.narrationWordsInsideMultilineQuotes >= profile.words) {
            profile.speechComparisonStatus = 'limited';
            profile.speechComparisonReason = LIMITED_MULTILINE;
          }
          cachedProfile = profile;
        }
        result = { ...statisticResult({ epoch, revision, scope, strategy, outcome: { value: cachedProfile.words } }),
          language, profile: cachedProfile };
      } else {
        let measured = counts.get(key);
        if (!measured) {
          const id = session.interner.lookup(key);
          let numerator = 0, denominator = 0;
          for (const { index } of state.views) {
            denominator += index.count;
            if (!id) continue;
            for (let first = 0; first < index.count; first += sliceWords) {
              if (units >= sliceWords) { await checkpoint(); units = 0; }
              const end = Math.min(first + sliceWords, index.count);
              for (let i = first; i < end; i++) if (index.formId[i] === id) numerator++;
              units += end - first;
            }
          }
          measured = { numerator, denominator, value: denominator ? numerator / denominator : null };
          if (counts.size === 32) counts.delete(counts.keys().next().value);
          counts.set(key, measured);
        }
        result = { ...statisticResult({ epoch, revision, scope, strategy, outcome: measured }),
          ...BOOK_WORD_METHOD, key, language };
      }
      if (cancelled()) return missing('stale', 'superseded');
      return validBookReply(result, metricId, key) ? result : missing('corrupt', 'book-profile');
    } catch (error) {
      if (error instanceof SliceCancelled) return missing('stale', 'superseded');
      throw error;
    }
  }
  return { invalidate, measure };
}
