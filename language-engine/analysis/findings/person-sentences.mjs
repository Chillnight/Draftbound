// W8 M3-7 (rule DB-ANALYSIS-0004): the label of every sentence of a scene, for the narrator-person rule. A sentence is
//   - `speech`: no narration word at all (a line of dialogue): transparent, it neither breaks a run nor counts;
//   - `blocked`: not readable (letter, diary, chat line, quotation block, the rest of a speech without quotation marks, a word of
//     unknown speech state or in a chat span): it
//     breaks every run and never counts, so no hint can reach across it (precision before recall);
//   - `first`, `we`, `third`, `other`: by the pronouns in the narration words of the sentence (`person-markers.mjs`).
// The words of speech, of a quotation or of a chat never count: only words in the speech state `narration` are read.
// Pure module: no DOM, no filesystem, no Electron.
import { CAPITALIZED, SPEECH_MASK, SPEECH_STATE } from '../contracts.mjs';
import {
  formAt,
  isAddress,
  isFirstPlural,
  isFirstSingular,
  isGeneralMan,
  isPreteriteAuxiliary,
  isPresentAdverbOrParticle,
  isPresentAuxiliary,
  isReflexive,
  isSpeechVerb,
  figureReferenceKind,
  isTagWithOtherSubject,
  isThirdPerson,
} from './person-markers.mjs';
import {
  hasNominalAttribution,
  isEllipticalCausalAnswer,
  isPositiveCausalQuestion,
  rememberNominalReporter,
} from './person-attribution.mjs';
import { opensRecollection } from './person-recollection.mjs';
import { hasThoughtIdiom } from './person-thought-verbs.mjs';
import { singleQuoteSpans } from '../single-quote-spans.mjs';

// A line made only of three or more separator marks ends a section: the next paragraphs are a new text part.
const SECTION_BREAK_LINE = /^[^\S\n]*(?:[*#~=_\-–—·•][^\S\n]*){3,}$/mu;
// The salutation of a letter or a diary entry at the start of a paragraph: a form of address and a name, ending the line.
const SALUTATION =
  /^(?:Liebe[rsmn]?|Liebes|Sehr geehrte[rsmn]?|Werte[rsmn]?|Hallo|Hi|Dear)[^\S\n]+\p{Lu}[^\n]{0,70}[,:!][^\S\n]*(?:\n|$)/u;
// The closing of a letter at the start of a paragraph.
const CLOSING =
  /^(?:Dein|Deine|Deinen|Herzlich|Herzliche|Herzlichst|Liebe Grüße|Viele Grüße|Mit freundlichen|Mit besten|In Liebe|Hochachtungsvoll|Gruß|Grüße|Alles Liebe|Bis bald|Ihr|Euer|Eure|Yours|Your)(?![\p{L}])/u;
// A date at the start of a paragraph: a diary entry or the head of a letter ("3. Mai 1921", "Montag, den 4. März", "12.04.1998",
// "1921-05-03", "Berlin, den 3. Mai"). The block that follows is a written text in the first person, not narration.
const MONTH = '(?:Januar|Jänner|Februar|Feber|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)';
const DATE_LINE = new RegExp(
  `^(?:(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Sonnabend)[,.]?[^\\S\\n]+)?(?:\\p{Lu}[\\p{L}-]+,[^\\S\\n]+)?(?:den[^\\S\\n]+)?(?:\\d{1,2}\\.[^\\S\\n]*(?:\\d{1,2}\\.|${MONTH})|\\d{4}-\\d{2}-\\d{2})`,
  'u'
);
// A chat or script line: an optional time stamp and a speaker label with a colon ("12:31 Anna: ...", "Mama: ...").
const CHAT_LABEL =
  /^(?:[[(]?\d{1,2}[:.]\d{2}(?::\d{2})?[\])]?[^\S\n]+)?\p{Lu}[\p{L}_.-]{0,19}(?:[^\S\n]\p{Lu}[\p{L}_.-]{0,19})?:[^\S\n]/u;
const TIME_STAMP_LINE = /^[[(]\d{1,2}[:.]\d{2}(?::\d{2})?[\])]/u;
const QUOTE_BLOCK = /^[^\S\n]*[>|]/u;
// Marks of a quotation or an emphasis that the speech rule does not read (single quotation marks, guillemets in the
// single form, asterisks and underscores of italic text): a thought or a quoted phrase, never read as narration.
const MARKED_QUOTE = /[‚‘‹›*_]/u;
const EMPTY_REPORTERS = new Set();
// The end of a sentence: closing marks, then a full stop, question mark, exclamation mark or ellipsis. A sentence without one is
// a heading, a label or a fragment of a draft: it is not read.
const TERMINAL = /^["“”»«’')\]]*[.!?…]/u;
/** The longest paragraph that still counts as a closing formula or a place and date line (in words). */
const MAX_CLOSING_WORDS = 6;
const COLON = /(?<!\p{Nd}):|:(?!\p{Nd})/u;
const CLOSING_MARKS = /^["“”»«’')\]]{0,2}:/u;

/** Paragraphs as ranges [from, to) of word indices. */
export function paragraphRanges(index) {
  const ranges = [];
  for (let p = 0; p < index.paragraphStarts.length; p++) {
    const to = p + 1 < index.paragraphStarts.length ? index.paragraphStarts[p + 1] : index.count;
    ranges.push([index.paragraphStarts[p], to]);
  }
  return ranges;
}

/** Section number of every paragraph: a line of separator marks between two paragraphs begins a new section. */
function sectionsOf(text, index, ranges) {
  const sections = [];
  let section = 0;
  for (let p = 0; p < ranges.length; p++) {
    if (p > 0 && SECTION_BREAK_LINE.test(text.slice(index.end[ranges[p - 1][1] - 1], index.start[ranges[p][0]]))) {
      section += 1;
    }
    sections.push(section);
  }
  return sections;
}

/**
 * Why a paragraph is not read, or null: `letter` (from a salutation to the closing or the end of the section), `chat`
 * (speaker label or time stamp), `quote` (a block that starts with > or |), `intro` (the paragraph before ends with a
 * colon: a quoted text or a list follows).
 */
function blockedParagraphs(text, index, ranges, sections) {
  const blocked = [];
  let letterOpen = false;
  for (let p = 0; p < ranges.length; p++) {
    if (p > 0 && sections[p] !== sections[p - 1]) letterOpen = false;
    const start = index.start[ranges[p][0]];
    const head = text.slice(text.lastIndexOf('\n', start - 1) + 1, start + 200);
    let reason = null;
    if (letterOpen) {
      reason = 'letter';
      if (CLOSING.test(head)) letterOpen = false;
    } else if (SALUTATION.test(head) || DATE_LINE.test(head)) {
      reason = 'letter';
      letterOpen = true;
    } else if (CHAT_LABEL.test(head) || TIME_STAMP_LINE.test(head)) {
      reason = 'chat';
    } else if (QUOTE_BLOCK.test(head)) {
      reason = 'quote';
    } else if (p > 0 && blocked[p - 1] === null && endsWithColon(text, index, ranges[p - 1])) {
      reason = 'intro';
    }
    blocked.push(reason);
  }
  blockLettersWithoutHead(text, index, ranges, sections, blocked);
  return blocked;
}

/** The number of words of the paragraph and whether one of its words is a form of the first or second person. */
function personForms(text, index, range) {
  for (let i = range[0]; i < range[1]; i++) {
    if (isFirstSingular(text, index, i, range[1]) || isFirstPlural(text, index, i) || isAddress(text, index, i)) {
      return true;
    }
  }
  return false;
}

/**
 * A letter without a salutation: a short paragraph that is a closing formula ("Dein Paul", "Herzliche Grüße") closes a
 * block; the block reaches back over the paragraphs in the first or second person right before it, and one short line
 * without a stop in front of them (the place and date). The whole block is blocked.
 */
function blockLettersWithoutHead(text, index, ranges, sections, blocked) {
  for (let p = 1; p < ranges.length; p++) {
    const [from, to] = ranges[p];
    if (blocked[p] !== null || to - from > MAX_CLOSING_WORDS) continue;
    const start = index.start[from];
    if (!CLOSING.test(text.slice(text.lastIndexOf('\n', start - 1) + 1, start + 200))) continue;
    // A sign-off has no full stop; a sentence that ends with one is narration ("Ihr Blick fiel auf ihn.").
    if (TERMINAL.test(text.slice(index.end[to - 1], index.end[to - 1] + 4))) continue;
    blocked[p] = 'letter';
    let q = p - 1;
    while (q >= 0 && sections[q] === sections[p] && blocked[q] === null && personForms(text, index, ranges[q])) {
      blocked[q] = 'letter';
      q--;
    }
    const [head, tail] = q >= 0 ? ranges[q] : [0, 0];
    if (q >= 0 && sections[q] === sections[p] && blocked[q] === null && tail - head <= MAX_CLOSING_WORDS)
      blocked[q] = 'letter';
  }
}

function endsWithColon(text, index, range) {
  const last = range[1] - 1;
  return CLOSING_MARKS.test(text.slice(index.end[last], index.end[last] + 3));
}

/** The folded capitalised words that begin a sentence in the scene: the names that are used as subjects. */
function sentenceInitialForms(text, index) {
  const forms = new Set();
  for (let k = 0; k < index.sentenceStarts.length; k++) {
    const i = index.sentenceStarts[k];
    if ((index.flags[i] & CAPITALIZED) !== 0) forms.add(formAt(text, index, i));
  }
  return forms;
}

/** Words that start in a chat span: chat is not read by this rule, so a sentence with such a word is blocked. */
function chatWords(index, spans) {
  const inChat = new Uint8Array(index.count);
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let s = 0;
  for (let i = 0; i < index.count; i++) {
    while (s < sorted.length && sorted[s].end <= index.start[i]) s++;
    if (s < sorted.length && sorted[s].start <= index.start[i]) inChat[i] = 1;
  }
  return inChat;
}

/** The words readable as narration, plus blockers and an unquoted speech introduction. */
function readSentenceWords(text, index, from, to, inChat) {
  const narration = [];
  let blockedBy = null;
  let unquotedIntro = false;
  for (let i = from; i < to; i++) {
    const state = index.flags[i] & SPEECH_MASK;
    if (inChat[i]) blockedBy ??= 'chat';
    else if (state === SPEECH_STATE.UNKNOWN) blockedBy ??= 'unknown';
    else if (state === SPEECH_STATE.NARRATION) narration.push(i);
    if (state !== SPEECH_STATE.NARRATION && charBefore(text, index.start[i]) === ':') unquotedIntro = true;
  }
  return { narration, blockedBy, unquotedIntro };
}

/** A question or exclamation mark right behind a narration word: the sentence is a question or an exclamation. */
function endsLoud(text, index, i, to) {
  const gapEnd = i + 1 < to ? index.start[i + 1] : Math.min(text.length, index.end[i] + 3);
  return /[?!]/u.test(text.slice(index.end[i], gapEnd));
}

/** The nearest character before `position` that is no blank on the same line ('' at the start of the text or line). */
function charBefore(text, position) {
  let k = position - 1;
  while (k >= 0 && (text[k] === ' ' || text[k] === '\t')) k--;
  return k >= 0 ? text[k] : '';
}

/** A colon in front of word i inside its sentence (not a time): what follows is a quotation or a thought. */
function colonBefore(text, index, from, i) {
  return COLON.test(text.slice(index.start[from], index.start[i]));
}

/**
 * Reads the narration words of one sentence.
 * @returns {object} counts and flags; `first` holds the word indices of the first person singular forms
 */
function readNarration(text, index, narration, from, to, initialForms) {
  const span = text.slice(index.start[from], index.end[to - 1]);
  const reading = {
    first: [],
    we: 0,
    third: 0,
    figures: 0,
    reader: false,
    loud: false,
    presentMarker: false,
    presentAuxiliary: false,
    preteriteAuxiliary: false,
    tag: false,
    thoughtMarker: false,
    observer: false,
    quoteIntro: false,
    markedQuote: MARKED_QUOTE.test(text.slice(Math.max(0, index.start[from] - 1), index.end[to - 1] + 2)),
    lineBreak: span.includes('\n'),
    unterminated: !TERMINAL.test(text.slice(index.end[to - 1], index.end[to - 1] + 4)),
  };
  const speechVerbs = [];
  let reflexive = false;
  let descriptiveHead = false;
  let barePrepositionalHead = false;
  for (const i of narration) {
    if (isFirstSingular(text, index, i, to)) {
      reading.first.push(i);
      if (colonBefore(text, index, from, i)) reading.quoteIntro = true;
    } else if (isFirstPlural(text, index, i)) reading.we += 1;
    else if (isThirdPerson(text, index, i)) reading.third += 1;
    if (isAddress(text, index, i) || isGeneralMan(text, index, i)) reading.reader = true;
    if (isPresentAdverbOrParticle(text, index, i)) reading.presentMarker = true;
    if (isPresentAuxiliary(text, index, i)) reading.presentAuxiliary = true;
    if (isPreteriteAuxiliary(text, index, i)) reading.preteriteAuxiliary = true;
    if (isTagWithOtherSubject(text, index, i, from, to)) reading.tag = true;
    if (isTagWithOtherSubject(text, index, i, from, to, true)) reading.thoughtMarker = true;
    if (isSpeechVerb(text, index, i)) speechVerbs.push(i);
    if (isReflexive(text, index, i)) reflexive = true;
    if (endsLoud(text, index, i, to)) reading.loud = true;
    const reference = figureReferenceKind(text, index, i, from, initialForms, to);
    if (reference === 'figure') reading.figures += 1;
    else if (reference === 'description') descriptiveHead = true;
    else if (reference === 'bare-preposition') barePrepositionalHead = true;
  }
  // A verb of saying with `sich` is a thought ("fragte sich"); an idiom of thinking ("ging ihr durch den Kopf") too.
  if (reflexive && speechVerbs.length > 0) reading.thoughtMarker = true;
  if (hasThoughtIdiom(narration.map((i) => formAt(text, index, i)))) reading.thoughtMarker = true;
  reading.observer = reading.first.length > 0 && (reading.figures > 0 || (descriptiveHead && barePrepositionalHead));
  return reading;
}

/**
 * The sentences of a scene with their labels.
 * @param {import('../contracts.mjs').DetectorContext} ctx
 * @returns {{number:number, from:number, to:number, paragraph:number, section:number, label:string,
 *   reading:object|null, blockedBy:string|null}[]}
 */
export function labelSentences(ctx) {
  const { text, index } = ctx;
  const ranges = paragraphRanges(index);
  const sections = sectionsOf(text, index, ranges);
  const blocked = blockedParagraphs(text, index, ranges, sections);
  const inChat = chatWords(index, ctx.chatSpans ?? []);
  const initialForms = sentenceInitialForms(text, index);
  const sentences = [];
  const attributionCandidates = [];
  const reportersBySection = new Map();
  let quoteSpans = null;
  let quoteSpanCursor = 0;
  const closedQuoteSpans = () => {
    quoteSpans ??= singleQuoteSpans(text);
    return quoteSpans;
  };
  const overlapsClosedQuote = (from, to) => {
    const start = index.start[from];
    const end = index.end[to - 1];
    const spans = closedQuoteSpans();
    while (quoteSpanCursor < spans.length && spans[quoteSpanCursor].end <= start) quoteSpanCursor++;
    for (let i = quoteSpanCursor; i < spans.length && spans[i].start < end; i++) {
      if (spans[i].end > start) return true;
    }
    return false;
  };
  let paragraph = 0;
  let speechBlock = -1;
  let previousReadableSentence = null;
  for (let k = 0; k < index.sentenceStarts.length; k++) {
    const from = index.sentenceStarts[k];
    const to = k + 1 < index.sentenceStarts.length ? index.sentenceStarts[k + 1] : index.count;
    while (paragraph + 1 < ranges.length && ranges[paragraph + 1][0] <= from) paragraph++;
    const sentence = { number: k, from, to, paragraph, section: sections[paragraph], label: 'other', reading: null };
    if (sentences.at(-1)?.section !== sentence.section) previousReadableSentence = null;
    sentence.blockedBy = blocked[paragraph];
    if (speechBlock === paragraph) sentence.blockedBy ??= 'speech-block';
    const read = readSentenceWords(text, index, from, to, inChat);
    sentence.blockedBy ??= read.blockedBy;
    const { narration } = read;
    let { unquotedIntro } = read;
    if (sentence.blockedBy) sentence.label = 'blocked';
    else if (narration.length === 0) sentence.label = 'speech';
    else {
      const reading = readNarration(text, index, narration, from, to, initialForms);
      sentence.reading = reading;
      if (reading.quoteIntro) unquotedIntro = true;
      if (reading.we > 0) sentence.label = 'we';
      else if (reading.first.length > 0 && opensRecollection(text, index, narration, from)) {
        sentence.label = 'blocked';
        sentence.blockedBy = 'recollection';
      } else if (reading.first.length > 0) {
        sentence.label = 'first';
        const causalQuestionBefore =
          previousReadableSentence?.section === sentence.section &&
          isEllipticalCausalAnswer(text, index, reading.first, from) &&
          !overlapsClosedQuote(previousReadableSentence.from, previousReadableSentence.to) &&
          isPositiveCausalQuestion(
            text,
            index,
            previousReadableSentence.narration,
            previousReadableSentence.from,
            previousReadableSentence.to
          );
        attributionCandidates.push({ sentence, narration, firstPerson: reading.first, causalQuestionBefore });
      } else if (reading.third > 0) sentence.label = 'third';

      // Reporter evidence must be an unquoted, complete subject-verb sentence.
      // The quote scanner is invoked only after a plausible three-word source is found.
      if (
        !sentence.blockedBy &&
        narration.length === to - from &&
        to - from === 3 &&
        ['der', 'die', 'das'].includes(formAt(text, index, from))
      ) {
        const reporterCandidate = new Set();
        rememberNominalReporter(text, index, narration, from, to, reporterCandidate);
        if (reporterCandidate.size > 0 && !overlapsClosedQuote(from, to)) {
          let knownReporters = reportersBySection.get(sentence.section);
          if (!knownReporters) {
            knownReporters = new Set();
            reportersBySection.set(sentence.section, knownReporters);
          }
          for (const reporter of reporterCandidate) knownReporters.add(reporter);
        }
      }
    }
    previousReadableSentence =
      !sentence.blockedBy &&
      narration.length === to - from &&
      (sentence.label === 'third' || sentence.label === 'other')
        ? { from, to, narration, section: sentence.section }
        : null;
    if (unquotedIntro) speechBlock = paragraph;
    sentences.push(sentence);
  }

  // Resolve only first-person sentences that survived the stronger speech,
  // recollection and group-narration checks, using evidence from the full section.
  for (const candidate of attributionCandidates) {
    const { sentence, narration, firstPerson, causalQuestionBefore } = candidate;
    if (
      hasNominalAttribution(
        text,
        index,
        narration,
        firstPerson,
        sentence.from,
        sentence.to,
        reportersBySection.get(sentence.section) ?? EMPTY_REPORTERS,
        causalQuestionBefore
      )
    ) {
      sentence.label = 'blocked';
      sentence.blockedBy = 'nominal-attribution';
    }
  }
  return sentences;
}
