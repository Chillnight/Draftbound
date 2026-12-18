// The context of a word for the alternatives (package M2-A, definition `alternatives-1`): where the word stands in the scene
// text. Pure functions on the canonical text of a scene and the offsets of the word; no DOM, no state.
//
//   - speech state: inside a region of speech or quotation, inside a region that cannot be judged, or in the narration
//     (`speech-spans-2`; a quotation and speech look the same to it, so a quotation is treated as speech: no alternative);
//   - names: the word lies inside a name or an alias of the project (the author's own names);
//   - sentence: the sentence around the word, for the preview of a replacement in the whole sentence;
//   - dialog tag: the word is the verb of a dialog tag after or before speech, with the evidence for the context of a reply
//     (the speech before ends with a question mark) and for a question (a question mark in the speech of the tag), and a word of
//     accompaniment that follows the subject ("sagte er leise"). The construct is the one of `dialog-tag-2`: after speech the verb
//     is the first narration word after the closing mark and a comma, followed by its subject; before speech it stands after a
//     subject and before a colon and the opening mark.
// The place is never moved: all offsets are those of the text it is given, and the caller checks the text before it uses them.

import { MONTHS } from '../../typography-data.mjs';
import { FINITE_CLAUSE_FORMS } from '../../finite-clause-forms.mjs';
import { SPEECH_VERB_FORMS } from '../clusters/speech-verbs.mjs';
import { THOUGHT_VERB_FORMS } from '../findings/person-thought-verbs.mjs';
import { CONJUNCTIONS, FRONTED } from '../dialog-tag-clause.mjs';
import { DETERMINERS, SUBJECT_PRONOUNS, dialogTagAt, isPlainWord } from '../dialog-tags.mjs';
import { singleQuoteSpans } from '../single-quote-spans.mjs';
import { classifySpeechRegions } from '../speech-spans.mjs';

// The word test and the dialog tag are defined in `../dialog-tags.mjs` (one definition for the clusters and the alternatives);
// they are exported here as before.
export { dialogTagAt, isPlainWord };

export const ALTERNATIVES_DEFINITION_VERSION = 'alternatives-1';

/** The longest stretch of text shown on each side of the word in a preview. */
export const PREVIEW_UNITS = 300;
const CLOSERS = '“”«»‹›"\'‘’)]';
const QUOTE_CLOSERS = '“”«»‹›"\'‘’';
const TERMINATORS = '.!?…';
// Abbreviation checks match complete tokens or matched spans, never a suffix such as the M in IBM.
const ABBREVIATION_ENDINGS =
  /(?:^|[^\p{L}])(?:dr|prof|med|mr|mrs|ms|z\.\s*b|u\.\s*a|d\.\s*h|p\.\s*ex|e\.\s*g|i\.\s*e|mme|mlle|pr)\.$/iu;
const MULTI_WORD_ABBREVIATIONS = /(?:^|[^\p{L}])((?:z\.\s*b|u\.\s*a|d\.\s*h|p\.\s*ex|e\.\s*g|i\.\s*e)\.)/giu;
const INITIALS_SEQUENCE = /(?:^|[^\p{L}])(\p{Lu}\.(?:[^\S\r\n]*\p{Lu}\.)+)/gu;
const SINGLE_INITIAL_WITH_NAME = /(?:^|[^\p{L}])(\p{Lu}\.)[^\S\r\n]+(?:(?:de|du|von|van)[^\S\r\n]+)?\p{Lu}\p{Ll}/gu;
const CALENDAR_MONTHS = new Set([...MONTHS, 'Jänner', 'Feber']);
const DAY_ORDINAL = String.raw`(?:0?[1-9]|[12]\d|3[01])\.`;
const HORIZONTAL_SPACE = String.raw`[^\S\r\n]+`;
const OPTIONAL_SPACE = String.raw`[^\S\r\n]*`;
const INCLUSIVE = `(?:${HORIZONTAL_SPACE}einschlie(?:ß|ss)lich)?`;
const MONTH_NAME = [...CALENDAR_MONTHS].join('|');
// A named month may instead be the subject of the next sentence after a number.
const CALENDAR_DAY = new RegExp(
  String.raw`(?:^|[\n:;„»«"([{]|[.!?,]${HORIZONTAL_SPACE}|(?<![\p{L}\p{M}])(?:am|vom|zum|den|der|dem|des|ab|bis${INCLUSIVE}|seit|gegen|für)[^\S\r\n])[^\S\r\n]*${DAY_ORDINAL}$`,
  'iu'
);
const CARDINAL_RANGE = new RegExp(
  String.raw`\d${HORIZONTAL_SPACE}bis${INCLUSIVE}${HORIZONTAL_SPACE}${DAY_ORDINAL}$`,
  'iu'
);
const FOLLOWING_MONTH = /^[^\S\r\n]+(\p{Lu}[\p{L}\p{M}]*)(?![\p{L}\p{M}-])/u;

// Both endpoints must belong to one explicit range. The first month may be elided ("vom 3. bis 7. Juni").
const rangeDay = (name) => `(?:dem${HORIZONTAL_SPACE})?(?<${name}>${DAY_ORDINAL})`;
const CALENDAR_RANGE = new RegExp(
  String.raw`(?<![\p{L}\p{M}])(?<opener>zwischen|am|von|vom)${HORIZONTAL_SPACE}${rangeDay('firstDay')}` +
    String.raw`(?:${HORIZONTAL_SPACE}(?<firstMonth>${MONTH_NAME})(?:${HORIZONTAL_SPACE}\d{4})?)?` +
    `(?:${HORIZONTAL_SPACE}(?<join>und|oder|bis${INCLUSIVE}(?:${HORIZONTAL_SPACE}zum)?)${HORIZONTAL_SPACE}|${OPTIONAL_SPACE}[–-]${OPTIONAL_SPACE})` +
    String.raw`${rangeDay('lastDay')}${HORIZONTAL_SPACE}(?<lastMonth>${MONTH_NAME})(?![\p{L}\p{M}-])`,
  'dgiu'
);

function calendarRangeAt(text, index) {
  const start = Math.max(0, index - 120);
  const context = text.slice(start, index + 120);
  for (const match of context.matchAll(CALENDAR_RANGE)) {
    if (match.index === 0 && start > 0 && /[\p{L}\p{M}]/u.test(text[start - 1])) continue;
    if (/[\p{L}\p{M}-]/u.test(text.charAt(start + match.index + match[0].length))) continue;
    const { opener, firstMonth, join, lastMonth } = match.groups;
    if (firstMonth && !CALENDAR_MONTHS.has(firstMonth)) continue;
    if (!CALENDAR_MONTHS.has(lastMonth)) continue;
    const conjunct = join?.toLowerCase();
    const introducer = opener.toLowerCase();
    if (introducer === 'zwischen' && conjunct !== 'und') continue;
    if (introducer === 'am' && conjunct && !['oder', 'und'].includes(conjunct)) continue;
    if ((introducer === 'von' || introducer === 'vom') && conjunct && !conjunct.startsWith('bis')) continue;
    const { firstDay, lastDay } = match.indices.groups;
    if (start + firstDay[1] - 1 === index || start + lastDay[1] - 1 === index) return true;
  }
  return false;
}
const isSpace = (char) => char === undefined || /\s/u.test(char);

/** A confirmed pair on this line, including quotations nested inside other punctuation. */
export function insideSingleQuotes(text, start, end) {
  const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', start);
  const line = text.slice(from, nextBreak < 0 ? text.length : nextBreak);
  return singleQuoteSpans(line).some((span) => from + span.start <= start && from + span.end >= end);
}

/**
 * State of a span against the regions of speech: `speech` when it touches a region of speech, `unknown` when it touches a region
 * the scan could not judge, else `narration`.
 * @param {{start:number,end:number,state:string}[]} regions
 * @returns {'speech'|'unknown'|'narration'}
 */
export function speechStateAt(regions, start, end) {
  let state = 'narration';
  for (const region of regions) {
    if (region.start >= end) break;
    if (region.end <= start) continue;
    if (region.state === 'speech') return 'speech';
    state = 'unknown';
  }
  return state;
}

/**
 * Whether the span lies inside a name or an alias of the project: the name is looked for in the text around the span and must
 * cover it completely. A name matches as written (case sensitive) and only at word borders.
 * @param {string[]} names names and aliases of the project (the caller folds nothing)
 */
export function insideName(text, start, end, names) {
  const from = Math.max(0, start - 80);
  const around = text.slice(from, Math.min(text.length, end + 80));
  for (const name of names) {
    if (typeof name !== 'string' || name.length < 2 || name.length > 80) continue;
    for (let at = around.indexOf(name); at >= 0; at = around.indexOf(name, at + 1)) {
      const first = from + at;
      const last = first + name.length;
      if (first > start || last < end) continue;
      const before = text[first - 1];
      const after = text[last];
      if ((before && /\p{L}/u.test(before)) || (after && /\p{L}/u.test(after))) continue;
      return true;
    }
  }
  return false;
}

// A terminal abbreviation dot can also close its sentence. Only separate dotted initials when
// a subject pronoun or an unambiguous fronted word opens a plausible new clause on the same line.
const TEMPORAL_ADVERBS = new Set(
  'anschließend anschliessend daraufhin währenddessen unterdessen zuvor nachher vorher hinterher seither zunächst zugleich'.split(
    ' '
  )
);
const knownFinite = (form) =>
  FINITE_CLAUSE_FORMS.has(form) || THOUGHT_VERB_FORMS.has(form) || SPEECH_VERB_FORMS.has(form);

function startsClauseAfterInitials(text, offset, initialsStart, finiteAt) {
  // A bare initialled subject immediately after a subordinator can still have a polite object
  // and a finite verb at the end of its clause ("als A. B. Sie sah").
  const lead = text.slice(Math.max(0, initialsStart - 64), initialsStart);
  // With no preceding clause, the initials and the apparent opener can be the subject's full name.
  if (/(?:^|[.!?;:\n])[\s“”«»"')\]]*$/u.test(lead)) return false;
  const connector = /(?:^|[,;.!?\n])\s*(\p{L}+)(?:[^\S\r\n]+[\p{L}\p{M}-]+)*[^\S\r\n]+$/u.exec(lead)?.[1].toLowerCase();
  if (connector && CONJUNCTIONS.has(connector) && !FRONTED.has(connector)) return false;
  const tail = text.slice(offset, offset + 120);
  const clause =
    /^[^\S\r\n]+(\p{Lu}[\p{Ll}\p{M}]+)[^\S\r\n]+(\p{Ll}[\p{Ll}\p{M}]+)(?![\p{L}\p{M}])(?:[^\S\r\n]+(\p{L}[\p{L}\p{M}]*))?/u.exec(
      tail
    );
  if (!clause) return false;
  const opener = clause[1].toLowerCase();
  const predicate = clause[2];
  const subject = clause[3];
  const plausible =
    SUBJECT_PRONOUNS.has(opener) ||
    ((FRONTED.has(opener) || TEMPORAL_ADVERBS.has(opener)) &&
      !CONJUNCTIONS.has(opener) &&
      !!subject &&
      (/^\p{Lu}/u.test(subject) || SUBJECT_PRONOUNS.has(subject) || DETERMINERS.has(subject)));
  return plausible && (knownFinite(predicate) || finiteAt?.(predicate, offset) === true);
}

// An elliptical day can end a complete clause before a month name functioning
// as the subject of a second one ("den 3. August nickte."). Require a predicate
// on both sides. An initial date or an unfinished noun phrase stays together.
function monthStartsClause(text, monthEnd, beforeDay, finiteAt) {
  const predicate = /^[^\S\r\n]+(\p{Ll}[\p{Ll}\p{M}]+)(?![\p{L}\p{M}-])/u.exec(
    text.slice(monthEnd, monthEnd + 80)
  )?.[1];
  if (!predicate) return false;
  const clause = beforeDay.split(/[.!?…,:;\n]/u).at(-1);
  const words = [...clause.matchAll(/[\p{L}\p{M}]+/gu)].map((match) => match[0]);
  if (words.length < 2) return false;
  let leftFinite = words.some((word) => /^\p{Ll}/u.test(word) && knownFinite(word));
  if (!leftFinite) {
    // Ask about the candidate directly after a subject. The existing shared
    // neighbour budget applies to both sides of this boundary.
    const subject = words.findIndex((word) => SUBJECT_PRONOUNS.has(word.toLowerCase()) || /^\p{Lu}/u.test(word));
    const candidate = words[subject + 1];
    if (subject < 0 || !candidate || !/^\p{Ll}/u.test(candidate)) return false;
    leftFinite = finiteAt?.(candidate, monthEnd) === true;
  }
  const rightFinite = finiteAt?.(predicate, monthEnd, true) === true;
  return leftFinite && rightFinite;
}

// Both scans test the same boundary after the complete punctuation and closing marks.
function endsSentenceAt(text, offset, finiteAt, names) {
  if (!isSpace(text[offset])) return false;
  let index = offset - 1;
  let hasQuoteClosingMark = false;
  while (index >= 0 && CLOSERS.includes(text[index])) {
    if (QUOTE_CLOSERS.includes(text[index])) hasQuoteClosingMark = true;
    index--;
  }
  if (text[index] === '.') {
    const recent = text.slice(Math.max(0, index - 24), index + 1);
    const contextStart = Math.max(0, index - 24);
    const context = text.slice(contextStart, Math.min(text.length, index + 12));
    const spanAtPeriod = (pattern) => {
      for (const match of context.matchAll(pattern)) {
        const start = contextStart + match.index + match[0].indexOf(match[1]);
        const end = start + match[1].length;
        if (index >= start && index < end) return { start, end };
      }
      return null;
    };
    // A quote that closes immediately after the period makes it sentence-final; inner abbreviations remain non-final.
    if (!hasQuoteClosingMark) {
      if (index === offset - 1 && /\d/u.test(text[index - 1])) {
        const following = FOLLOWING_MONTH.exec(text.slice(offset, offset + 40));
        const monthFollows =
          following &&
          CALENDAR_MONTHS.has(following[1]) &&
          !/[\p{L}\p{M}-]/u.test(text.charAt(offset + following[0].length));
        const contextStart = Math.max(0, index - 64);
        // Keep a clipped lookbehind from posing as the beginning of a date.
        const lead = (contextStart > 0 ? 'x' : '') + text.slice(contextStart, index + 1);
        if (
          (monthFollows || /^[^\S\r\n]*(?:[–-]|(?:und|oder|bis)\b)/iu.test(text.slice(offset, offset + 24))) &&
          calendarRangeAt(text, index)
        )
          return false;
        const day = monthFollows && CALENDAR_DAY.exec(lead);
        if (day && !CARDINAL_RANGE.test(lead))
          return monthStartsClause(text, offset + following[0].length, lead.slice(0, day.index), finiteAt);
      }
      if (ABBREVIATION_ENDINGS.test(recent) || spanAtPeriod(MULTI_WORD_ABBREVIATIONS)) return false;
      const initials = spanAtPeriod(INITIALS_SEQUENCE);
      if (initials) {
        if (index !== initials.end - 1 || (names.length && insideName(text, index, offset + 1, names))) return false;
        return startsClauseAfterInitials(text, offset, initials.start, finiteAt);
      }
      if (spanAtPeriod(SINGLE_INITIAL_WITH_NAME)) return false;
    }
  }
  return index >= 0 && TERMINATORS.includes(text[index]);
}

function splitsSurrogatePair(text, offset) {
  return /[\uD800-\uDBFF]/u.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/u.test(text.charAt(offset));
}

/**
 * The sentence around a span, cut at most PREVIEW_UNITS before and after it: `{start, end, cutBefore, cutAfter}`. A sentence end
 * is a terminator followed by closing marks and white space, so the question mark of speech that a tag follows
 * (`"Kommst du?", fragte sie`) does not end the sentence; a line break always does.
 */
export function sentenceAround(text, start, end, maxUnits = PREVIEW_UNITS, finiteAt, names = []) {
  let from = start;
  const lowerBound = Math.max(0, start - maxUnits);
  while (from > lowerBound && text[from - 1] !== '\n' && !endsSentenceAt(text, from, finiteAt, names)) from--;
  const cutBefore = from > 0 && text[from - 1] !== '\n' && !endsSentenceAt(text, from, finiteAt, names);
  if (cutBefore && splitsSurrogatePair(text, from)) from++;
  while (from < start && /\s/u.test(text[from])) from++;

  let to = end;
  const upperBound = Math.min(text.length, end + maxUnits);
  while (to < upperBound && text[to] !== '\n' && !endsSentenceAt(text, to, finiteAt, names)) to++;
  const cutAfter = to < text.length && text[to] !== '\n' && !endsSentenceAt(text, to, finiteAt, names);
  if (cutAfter && splitsSurrogatePair(text, to)) to--;
  return { start: from, end: to, cutBefore, cutAfter };
}

/** The regions of speech of a text (a cached call of `classifySpeechRegions` stays with the caller). */
export const speechRegionsOf = (text) => classifySpeechRegions(text);
