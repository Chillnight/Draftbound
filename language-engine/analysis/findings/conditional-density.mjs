// W8 Teil A, A-3 (rule DB-ANALYSIS-0003): density of würde constructions per narration paragraph.
//
// Finding: a narration paragraph (no speech, no chat) with at least MIN_FORMS counted forms of würde, and at most
// MAX_SENTENCES_PER_FORM narration sentences per counted form. One hint per paragraph, with the forms and the counts.
// Precision before recall: whenever the reading is unclear, the detector abstains (see the rules below). The word lists
// are the closed form set of werden, Konjunktiv II, and three single words: "wenn" opens a conditional clause, "Sie" is
// the polite address. Everything else comes from the index flags, the index sentences (rule analysis-sentence-1),
// punctuation and the layout. No readings are needed: the lemma provider is not used.
// Pure module: no DOM, no filesystem, no Electron, no import of model.mjs. The speech and flag codes come from
// contracts.mjs and the fingerprint from hash.mjs (addendum 1.2: detectors define no codes of their own).

import { CAPITALIZED, SENTENCE_INITIAL, SPEECH_MASK, SPEECH_STATE } from '../contracts.mjs';
import { stableHash } from '../hash.mjs';

export const WUERDE_RULE_ID = 'DB-ANALYSIS-0003';
export const WUERDE_RULE_VERSION = 1;
export const WUERDE_RATIONALE_KEY = 'conditional-density.dense-paragraph';

// Threshold of the rule. A paragraph is a hint when it has at least MIN_FORMS counted forms and at most
// MAX_SENTENCES_PER_FORM narration sentences per counted form (sentences <= forms * MAX_SENTENCES_PER_FORM).
export const MIN_FORMS = 3;
export const MAX_SENTENCES_PER_FORM = 3;

// The closed form set of werden, Konjunktiv II. No other word list.
const WUERDE_FORMS = new Set(['würde', 'würdest', 'würden', 'würdet']);
// The polite address (Ich würde Sie bitten): only the two forms würde and würden take it.
const POLITE_FORMS = new Set(['würde', 'würden']);
const POLITE_PRONOUN = 'Sie';
// The conjunction that opens a conditional clause (Protasis).
const CONDITIONAL_OPENER = 'wenn';

// A sentence mark (a full stop, question or exclamation mark). Inside a sentence it means that the sentence rule kept a
// lower-case continuation together: the reading is unclear.
const SENTENCE_MARK = /[.!?]/u;
// Clause separators: a comma, a semicolon, a colon, a dash or an ellipsis (a pause, not a boundary of its own).
const SEPARATOR = /[,;:–—―…]/u;
// Between a conditional opener and its form: no separator and no sentence mark.
const CLAUSE_CHARS = /[,;:.!?–—―…]/u;
// After a protasis, the conditional clause ends with a comma or a sentence mark.
const PROTASIS_END = /^[^\S\n]*[,.!?]/u;
// After a form, these mark a clause end: the form is elliptic or ends a verb-final subordinate clause.
const CLAUSE_END = /[,;:.!?…–—―)\n]/u;
// Between the last word of a sentence and its terminator: closing marks and blanks.
const CLOSING_OR_BLANK = /[\s“”"’'‘»«)\]}]/u;
// Before the first letter of a paragraph: opening marks, dashes and blanks.
const OPENING_OR_BLANK = /[\s„“"‚‘»«([–—―-]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const UPPERCASE_FIRST = /^\p{Lu}/u;
const LOWERCASE_FIRST = /^\p{Ll}/u;
// A chat message starts a line: a sender name with a colon, or a time stamp.
const CHAT_SENDER_LINE = /^[^\S\n]*\p{Lu}[\p{L}\p{M}_.-]{0,19}(?: \p{Lu}[\p{L}\p{M}_.-]{0,19})?:[^\S\n]/mu;
const CHAT_TIME_LINE = /^[^\S\n]*\[?\d{1,2}[:.]\d{2}(?::\d{2})?\]?(?:[^\S\n]|$)/mu;
// A sentence longer than this many characters is not read: its clause structure cannot be checked from the text.
const SENTENCE_MAX_LENGTH = 1000;

const invalid = (field) => new Error(`E_ANALYSIS_INVALID:${field}`);

/** Boundary check of the detector input. It names the first missing or mistyped field and never any text. */
function assertContext(ctx) {
  if (!ctx || typeof ctx !== 'object') throw invalid('context');
  for (const field of ['sceneId', 'text', 'revision']) {
    if (typeof ctx[field] !== 'string') throw invalid(field);
  }
  if (typeof ctx.anchorAt !== 'function') throw invalid('anchorAt');
  const { index } = ctx;
  if (!index || typeof index !== 'object') throw invalid('index');
  if (typeof index.status !== 'string') throw invalid('index.status');
  if (!Number.isSafeInteger(index.count) || index.count < 0) throw invalid('index.count');
  for (const field of ['start', 'end', 'flags', 'sentence']) {
    if (!ArrayBuffer.isView(index[field]) || index[field].length < index.count) throw invalid(`index.${field}`);
  }
  assertStarts(index, index.sentenceStarts, 'index.sentenceStarts');
  assertStarts(index, index.paragraphStarts, 'index.paragraphStarts');
  if (ctx.config !== undefined && (ctx.config === null || typeof ctx.config !== 'object')) throw invalid('config');
  if (ctx.chatStatus !== undefined && ctx.chatStatus !== 'current' && ctx.chatStatus !== 'unavailable') {
    throw invalid('chatStatus');
  }
  if (ctx.chatSpans !== undefined) assertSpans(ctx.chatSpans, ctx.text.length);
}

/** Sentence or paragraph starts: ascending word indices, the first one at word 0 when the index has words. */
function assertStarts(index, starts, field) {
  if (!ArrayBuffer.isView(starts) && !Array.isArray(starts)) throw invalid(field);
  if (index.count === 0) return;
  if (starts[0] !== 0) throw invalid(field);
  for (let s = 1; s < starts.length; s++) {
    if (!Number.isSafeInteger(starts[s]) || starts[s] < starts[s - 1] || starts[s] > index.count) throw invalid(field);
  }
}

/** Chat spans: whole-number ranges inside the text. */
function assertSpans(spans, textLength) {
  if (!Array.isArray(spans)) throw invalid('chatSpans');
  for (const span of spans) {
    const valid =
      span !== null &&
      typeof span === 'object' &&
      Number.isSafeInteger(span.start) &&
      Number.isSafeInteger(span.end) &&
      span.start >= 0 &&
      span.end >= span.start &&
      span.end <= textLength;
    if (!valid) throw invalid('chatSpans');
  }
}

const speechStateOf = (index, i) => index.flags[i] & SPEECH_MASK;
const isFlaggedSentenceStart = (index, i) => (index.flags[i] & SENTENCE_INITIAL) !== 0;
const surfaceOf = (text, index, i) => text.slice(index.start[i], index.end[i]);
const formOf = (surface) => surface.normalize('NFC').toLowerCase();

/** Capitalised: the index flag, or an upper-case first letter where the flag is missing. */
const isCapitalized = (text, index, i) =>
  (index.flags[i] & CAPITALIZED) !== 0 || UPPERCASE_FIRST.test(surfaceOf(text, index, i));

const overlaps = (spans, from, to) => (spans ?? []).some((span) => span.start < to && span.end > from);

/** Word ranges [from, to) of the paragraphs in text order; empty paragraphs are left out. */
function paragraphRanges(index) {
  const ranges = [];
  const starts = index.paragraphStarts;
  for (let p = 0; p < starts.length; p++) {
    const from = starts[p];
    const to = p + 1 < starts.length ? starts[p + 1] : index.count;
    if (to > from) ranges.push([from, to]);
  }
  return ranges;
}

/** Word range [from, to) of the sentence that holds word i, from the index sentence numbers and sentence starts. */
function sentenceRange(index, i) {
  const number = index.sentence[i];
  const from = index.sentenceStarts[number];
  const to = number + 1 < index.sentenceStarts.length ? index.sentenceStarts[number + 1] : index.count;
  return [from, to];
}

/** The form is followed by a clause end, or it is the last word of the text: elliptic, or the end of a subordinate clause. */
function endsClause(text, index, i) {
  if (i + 1 >= index.count) return true;
  return CLAUSE_END.test(text.slice(index.end[i], index.start[i + 1]));
}

/** The gap behind the form starts with a comma or a sentence mark: the end of a conditional clause (Protasis). */
function endsProtasis(text, index, i) {
  return PROTASIS_END.test(text.slice(index.end[i], i + 1 < index.count ? index.start[i + 1] : text.length));
}

/** The sentence ends with a question mark: inverted questions and reported thoughts. */
function endsWithQuestion(text, index, sentenceTo) {
  for (let k = index.end[sentenceTo - 1]; k < text.length; k++) {
    if (text[k] === '?') return true;
    if (!CLOSING_OR_BLANK.test(text[k])) return false;
  }
  return false;
}

/**
 * The conditional opener "wenn" of the sentence that holds the form (Protasis): the nearest "wenn" before the form, with
 * no separator and no sentence mark between it and the form. Returns its word index, or -1.
 */
function conditionalOpenerOf(text, index, i, sentenceFrom) {
  for (let j = i - 1; j >= sentenceFrom; j--) {
    if (formOf(surfaceOf(text, index, j)) !== CONDITIONAL_OPENER) continue;
    return CLAUSE_CHARS.test(text.slice(index.end[j], index.start[i])) ? -1 : j;
  }
  return -1;
}

/**
 * A clause separator (, ; : a dash or an ellipsis) stands before the form in its sentence. The one exception is a single
 * comma directly before the form: a main clause after a subordinate clause. Any other separator marks a subordinate or
 * reported clause (indirect speech, Futur in der Vergangenheit) or a pause that leaves the reading open. A sentence mark
 * inside the sentence leaves it open as well: the sentence rule kept the parts together (see SENTENCE_MARK).
 */
function separatedBefore(text, index, i, sentenceFrom) {
  const formStart = index.start[i];
  const floor = index.start[sentenceFrom];
  let separators = 0;
  let nearest = -1;
  for (let k = formStart - 1; k >= floor; k--) {
    if (SENTENCE_MARK.test(text[k])) return true;
    if (SEPARATOR.test(text[k])) {
      separators += 1;
      if (nearest < 0) nearest = k;
    }
  }
  if (separators === 0) return false;
  const direct = separators === 1 && text[nearest] === ',' && !LETTER_OR_DIGIT.test(text.slice(nearest + 1, formStart));
  return !direct;
}

/**
 * A polite address in the same sentence: a capitalised "Sie" that does not start the sentence (Ich würde Sie bitten).
 * Politeness is mostly in speech, which is not counted anyway; the rule keeps the narrated polite request out.
 */
function addressedPolitely(text, index, i, sentenceFrom, sentenceTo) {
  if (!POLITE_FORMS.has(formOf(surfaceOf(text, index, i)))) return false;
  for (let j = sentenceFrom + 1; j < sentenceTo; j++) {
    if (j !== i && !isFlaggedSentenceStart(index, j) && surfaceOf(text, index, j) === POLITE_PRONOUN) return true;
  }
  return false;
}

/**
 * A counted form of würde: a lower-case word of the closed set in a narration sentence, and no abstention rule applies.
 * A form in a conditional clause (Protasis) counts together with the main clause (Apodosis) of the same sentence.
 */
function isCountedForm(text, index, i) {
  if (!WUERDE_FORMS.has(formOf(surfaceOf(text, index, i)))) return false;
  if (isCapitalized(text, index, i) || isFlaggedSentenceStart(index, i)) return false;
  const [sentenceFrom, sentenceTo] = sentenceRange(index, i);
  if (index.end[sentenceTo - 1] - index.start[sentenceFrom] > SENTENCE_MAX_LENGTH) return false;
  if (endsWithQuestion(text, index, sentenceTo) || addressedPolitely(text, index, i, sentenceFrom, sentenceTo)) {
    return false;
  }
  if (conditionalOpenerOf(text, index, i, sentenceFrom) >= 0) return endsProtasis(text, index, i);
  if (endsClause(text, index, i)) return false;
  return !separatedBefore(text, index, i, sentenceFrom);
}

/** The paragraph ends with a sentence mark (. ! ?), after closing quotation marks, brackets and blanks. */
function endsWithSentenceMark(text, index, to) {
  const after = text.slice(index.end[to - 1], to < index.count ? index.start[to] : text.length);
  const tail = after.split(/\n\s*\n/u)[0].trimEnd();
  for (let k = tail.length - 1; k >= 0; k--) {
    if (SENTENCE_MARK.test(tail[k])) return true;
    if (!CLOSING_OR_BLANK.test(tail[k])) return false;
  }
  return false;
}

/** The paragraph starts with a lower-case letter, after opening quotation marks, dashes and blanks. */
function startsLowerCase(text, index, from) {
  const gap = text.slice(from === 0 ? 0 : index.end[from - 1], index.start[from]);
  const lead = `${gap.split('\n').at(-1)}${surfaceOf(text, index, from)}`;
  for (const character of lead) {
    if (!OPENING_OR_BLANK.test(character)) return LOWERCASE_FIRST.test(character);
  }
  return false;
}

/**
 * Chat in a paragraph: chat spans and chat lines (sender with colon, time stamp) abstain. Where the context has no chat
 * information (chatStatus 'unavailable', the JavaScript provider of stage 1), a paragraph without a closing sentence mark
 * or with a lower-case start is not read as well: that is how chat without markers looks. Chat without markers and with
 * closing sentence marks is read as narration (a documented limit).
 */
function abstainsOnChat(ctx, from, to) {
  const { text, index } = ctx;
  const first = index.start[from];
  const last = index.end[to - 1];
  if (overlaps(ctx.chatSpans, first, last)) return true;
  const paragraph = text.slice(first, last);
  if (CHAT_SENDER_LINE.test(paragraph) || CHAT_TIME_LINE.test(paragraph)) return true;
  if (ctx.chatStatus !== 'unavailable') return false;
  return !endsWithSentenceMark(text, index, to) || startsLowerCase(text, index, from);
}

/** Reads one paragraph [from, to): its counted forms and its narration sentences; null when it is not read. */
function readParagraph(ctx, from, to) {
  const { text, index } = ctx;
  for (let i = from; i < to; i++) {
    const state = speechStateOf(index, i);
    if (state !== SPEECH_STATE.NARRATION && state !== SPEECH_STATE.SPEECH) return null;
  }
  const sentences = new Set();
  const forms = [];
  for (let i = from; i < to; i++) {
    if (speechStateOf(index, i) !== SPEECH_STATE.NARRATION) continue;
    sentences.add(index.sentence[i]);
    if (isCountedForm(text, index, i)) forms.push(i);
  }
  if (forms.length === 0 || abstainsOnChat(ctx, from, to)) return null;
  return { forms, sentences: sentences.size };
}

/**
 * The paragraphs of one scene that are read, in text order: the counted forms (word indices) and the number of narration
 * sentences. Paragraphs that are not read are left out. Used by detect and by the threshold calibration.
 * @param {import('../contracts.mjs').DetectorContext} ctx
 * @returns {{from:number, to:number, forms:number[], sentences:number}[]}
 */
export function readDensityParagraphs(ctx) {
  assertContext(ctx);
  const readings = [];
  for (const [from, to] of paragraphRanges(ctx.index)) {
    const reading = readParagraph(ctx, from, to);
    if (reading) readings.push({ from, to, ...reading });
  }
  return readings;
}

/**
 * The threshold decision for one paragraph: enough counted forms, and not too many narration sentences per counted form.
 * The defaults are the threshold of the rule; the calibration passes other values.
 */
export function isDenseParagraph(
  forms,
  sentences,
  { minForms = MIN_FORMS, maxSentencesPerForm = MAX_SENTENCES_PER_FORM } = {}
) {
  return forms >= minForms && sentences <= forms * maxSentencesPerForm;
}

/**
 * A-3 detector (FindingDetector, architecture 3.7). Stateless: one call reads one scene. Off unless
 * config.ruleSwitches[DB-ANALYSIS-0003] is true (Teil A stays off until its acceptance).
 * @implements {import('../contracts.mjs').FindingDetector}
 */
export class ConditionalDensityDetector {
  id = 'conditional-density';
  ruleId = WUERDE_RULE_ID;
  ruleVersion = WUERDE_RULE_VERSION;
  requires = Object.freeze(['speech', 'sentence']);

  /**
   * @param {import('../contracts.mjs').DetectorContext} ctx
   * @returns {object[]} AnalysisFinding-shaped hints in paragraph order; [] when the rule is off, the index is not
   *   current, or no paragraph reads clearly.
   */
  detect(ctx) {
    assertContext(ctx);
    if (ctx.config?.ruleSwitches?.[WUERDE_RULE_ID] !== true) return [];
    if (ctx.index.status !== 'current') return [];
    return readDensityParagraphs(ctx)
      .filter((reading) => isDenseParagraph(reading.forms.length, reading.sentences))
      .map((reading) => this.#buildFinding(ctx, reading));
  }

  /** One hint per paragraph: anchors from the context, evidence as spans, counts and forms; no text beyond the forms. */
  #buildFinding(ctx, { forms, sentences }) {
    const { text, index, sceneId } = ctx;
    const first = forms[0];
    const anchor = ctx.anchorAt(first);
    const distinctForms = [...new Set(forms.map((i) => surfaceOf(text, index, i)))];
    return {
      findingId: stableHash([
        WUERDE_RULE_ID,
        WUERDE_RULE_VERSION,
        sceneId,
        anchor.quote,
        anchor.prefix,
        anchor.suffix,
        anchor.ordinal,
      ]),
      engineId: 'analysis',
      ruleId: WUERDE_RULE_ID,
      ruleVersion: WUERDE_RULE_VERSION,
      kind: 'editorial_hint',
      revision: ctx.revision,
      primarySpan: { ...anchor, start: index.start[first], end: index.end[first] },
      relatedSpans: forms.slice(1).map((i) => ctx.anchorAt(i)),
      evidenceSpans: forms.map((i) => ({
        quote: surfaceOf(text, index, i),
        start: index.start[i],
        end: index.end[i],
      })),
      evidence: { counts: { wuerde: forms.length, sentences }, forms: distinctForms },
      rationaleKey: WUERDE_RATIONALE_KEY,
      params: { count: forms.length, sentences, forms: distinctForms.join(', ') },
      source: 'rules',
      confidenceKind: 'heuristic',
      status: 'computed',
      candidates: [],
    };
  }
}
