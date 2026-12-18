// RK24o part R2: the evidence for lower case writing as a genre convention, as small pure functions on text and spans (UTF-16 offsets).
// Pure file: no dictionary, no input or output, no Node APIs, no chat word list of its own (the chat words are handed in by the caller; only the weak word "ok" is named here).
//
// Three kinds of evidence, all of them bounded to the place they stand at (never a whole paragraph just because a marker occurs somewhere in it):
//   - an unquoted utterance (a line, or the rest of a line after ": ") whose sentence starts are ALL lower case (at least two) and that carries an
//     independent chat feature (a chat word, an emoticon or emoji; "ok" or doubled "!!" / "??" only together): lowercaseChatUtterances;
//   - a quotation („...“ or »...«) whose sentence starts are all lower case (at least two): lowercaseQuoteSpans (no chat feature needed, like the core);
//   - an emoticon inside a chat span: emoticonRanges.
// The decision itself (which spans, handed to which check) is composed in spelling-context.mjs.

const SENTENCE_END = /[.!?]/u;
// A line is cut into at most this many candidate utterances (its start and the first colons): bounded work on a line full of colons. Later colons give no evidence.
const MAX_UTTERANCES_PER_LINE = 16;
const QUOTE_CHARACTERS = /[„“”»«]/u;

// Emoticons at a word boundary (xDrive and a URL are no emoticons); a run of closing or opening brackets is one emoticon (":)))").
const EMOTICON_SOURCE = String.raw`(?<![^\s(])(?::-?[)(]+|:-?[DPpOo/]|;-?[)D]+|xD|XD|<3)(?=$|[\s.,!?;:])`;
const EMOTICON = new RegExp(EMOTICON_SOURCE, 'gu');
const EMOTICON_PROBE = new RegExp(EMOTICON_SOURCE, 'u');
// An emoji is a pictograph; the copyright, registered and trademark signs and the double exclamation or question mark are pictographic, but no emoji.
const EMOJI = /(?![©®™‼⁉])\p{Extended_Pictographic}/u;

// The prefix of a chat message: a time stamp and/or a sender ("12:31 ", "[12:31] Anna: ", "Mama: "). The two parts are kept as sources, so that
// the pattern of the speller and the one of the analysis (`chatLinePrefix`) share them. `LEADING_PREFIX` is composed of them and is the very same
// pattern as before (same source and flags, checked against the file of the base), so nothing of the spelling path changes.
const CLOCK = String.raw`(?:[01]?\d|2[0-3])[:.][0-5]\d(?::[0-5]\d)?`;
const TIME_PREFIX = String.raw`(?:(?:[[(]\s*)?${CLOCK}(?:\s*[\])])?\s+)?`;
const SENDER_NAME = String.raw`\p{Lu}[\p{L}_.-]{0,19}(?: \p{Lu}[\p{L}_.-]{0,19})?`;
const LEADING_PREFIX = new RegExp(String.raw`^\s*${TIME_PREFIX}(?:${SENDER_NAME}:\s+)?`, 'u');
/** For the analysis only: the same time stamp, and a sender in the formats "Anna:", "Anna (18:42):" and "<Anna>"; the sender is the one group. */
const SENDER_PREFIX = new RegExp(
  String.raw`^\s*${TIME_PREFIX}(?:<?(${SENDER_NAME})(?:\s*\(${CLOCK}\))?[:>]\s+)?`,
  'du'
);
// The analysis allows longer directory surfaces; the speller's two-part name grammar above stays unchanged.
// Start after the timestamp already consumed by SENDER_PREFIX. Spaces before
// a parenthesized time stay in the captured name and are trimmed below.
const DIRECTORY_SENDER_PREFIX = new RegExp(String.raw`<?([^\r\n:<>]+?)(?:\(${CLOCK}\))?[:>]\s+`, 'duy');

/**
 * The prefix of one line as a chat message has it, for the analysis: where the message starts and the sender ("Anna: ...", "[12:31] Anna: ...",
 * "Anna (18:42): ...", "<Anna> ..."), if there is one. The line is not checked for chat evidence here: that is the decision of the caller (a
 * sender that is a known name, a chat feature, ...). A sender in angle brackets needs the closing bracket, one with a colon does not take one.
 * No other function of this file uses it: the spelling is not touched.
 * @param {string} line one line of text (no line break)
 * @param {{isKnownSender?:(surface:string)=>boolean}} [options] enables longer senders when the full surface is in the directory
 * @returns {{ end: number, sender: { start: number, end: number } | null }} `end`: offset in the line where the message starts
 */
export function chatLinePrefix(line, { isKnownSender } = {}) {
  const match = SENDER_PREFIX.exec(line);
  if (match === null) return { end: 0, sender: null };
  const prefix = match[0];
  if (match[1] !== undefined) {
    const [start, end] = match.indices[1];
    const bracketed = line[start - 1] === '<';
    const closed = prefix.trimEnd().endsWith('>');
    return { end: prefix.length, sender: bracketed === closed ? { start, end } : null };
  }

  const legacy = { end: prefix.length, sender: null };
  if (typeof isKnownSender !== 'function') return legacy;
  DIRECTORY_SENDER_PREFIX.lastIndex = prefix.length;
  const expanded = DIRECTORY_SENDER_PREFIX.exec(line);
  if (!expanded) return legacy;
  const [rawStart, rawEnd] = expanded.indices[1];
  const bracketed = line[rawStart - 1] === '<';
  if (bracketed !== expanded[0].trimEnd().endsWith('>')) return legacy;
  const surface = expanded[1].trim();
  if (!surface || !isKnownSender(surface)) return legacy;
  const start = rawEnd - expanded[1].trimStart().length;
  return { end: expanded.indices[0][1], sender: { start, end: start + surface.length } };
}

/**
 * Sentence starts of a text: how many, and whether every one begins in lower case. The first letter of the text counts as a start, every letter
 * after a full stop, an exclamation mark or a question mark as well. Emoticons are skipped (":D" is no capital letter).
 * @returns {{ starts: number, allLower: boolean }}
 */
export function sentenceStartCase(text) {
  const cleaned = String(text ?? '').replace(EMOTICON, ' ');
  let starts = 0;
  let fresh = true;
  for (const character of cleaned) {
    if (fresh && /\p{L}/u.test(character)) {
      if (character !== character.toLocaleLowerCase('de-DE')) return { starts, allLower: false };
      starts++;
      fresh = false;
    } else if (SENTENCE_END.test(character)) fresh = true;
  }
  return { starts, allLower: true };
}

// A chat word that narration uses as well ("Er sagte ok."): it is a weak feature, like doubled "!!" or "??" (punctuation of excited narration, too).
const WEAK_CHAT_WORDS = new Set(['ok']);

/**
 * Independent chat evidence of a text. Lower case alone is no evidence, and neither is one weak feature alone:
 *   - strong: an emoticon, an emoji, a chat word (not a weak one);
 *   - weak: the chat word "ok", doubled "!!" or "??". Two different weak features together count (a second, independent feature).
 * isChatWord(lowerCaseWord) decides the chat words (the list belongs to the speller, speller-genre.mjs).
 */
export function hasChatFeature(text, isChatWord) {
  const value = String(text ?? '');
  if (EMOTICON_PROBE.test(value) || EMOJI.test(value)) return true;
  let weakOk = false;
  for (const word of value.split(/[^\p{L}\p{N}]+/u)) {
    const lowered = word.toLocaleLowerCase('de-DE');
    if (word === '' || !isChatWord(lowered)) continue;
    if (!WEAK_CHAT_WORDS.has(lowered)) return true;
    weakOk = true;
  }
  return weakOk && (value.includes('!!') || value.includes('??'));
}

/** Sorted, non-overlapping spans: the union of the lists (touching spans are joined). */
export function mergeSpans(...lists) {
  const sorted = lists
    .flat()
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ start: span.start, end: span.end });
  }
  return merged;
}

/**
 * Spans of the unquoted utterances whose lower case writing is a chat style: from the start of a line, or from behind a ": " inside the line, up to
 * the end of the line. A segment is a chat utterance when every sentence start in it is lower case (at least two) and it carries a chat feature.
 * A segment with a quotation mark is left to the quotation rule (unclear reading). lineStart false: the text begins in the middle of a line of the
 * source, so the first segment of the first line is a fragment whose first letter proves nothing, and it is not a candidate.
 * @param {string} text
 * @param {{ lineStart?: boolean, isChatWord?: (word: string) => boolean }} [options]
 * @returns {{ start: number, end: number }[]}
 */
export function lowercaseChatUtterances(text, { lineStart = true, isChatWord = () => false } = {}) {
  const value = String(text ?? '');
  const spans = [];
  let lineBegin = 0;
  let first = true;
  while (lineBegin <= value.length) {
    let lineEnd = value.indexOf('\n', lineBegin);
    if (lineEnd < 0) lineEnd = value.length;
    const line = value.slice(lineBegin, lineEnd);
    const starts = [first && !lineStart ? null : 0];
    for (
      let at = line.indexOf(': ');
      at >= 0 && starts.length < MAX_UTTERANCES_PER_LINE;
      at = line.indexOf(': ', at + 1)
    )
      starts.push(at + 2);
    for (const segmentStart of starts) {
      if (segmentStart === null) continue;
      const segment = line.slice(segmentStart);
      if (QUOTE_CHARACTERS.test(segment)) continue;
      const { starts: count, allLower } = sentenceStartCase(segment);
      if (count >= 2 && allLower && hasChatFeature(segment, isChatWord))
        spans.push({ start: lineBegin + segmentStart, end: lineEnd });
    }
    first = false;
    if (lineEnd >= value.length) break;
    lineBegin = lineEnd + 1;
  }
  // The segments of one line overlap (each runs to the end of the line): the union is the exempt place.
  return mergeSpans(spans);
}

/**
 * Spans of the quotations („...“ or »...«, up to the closing mark or the end of the line) whose sentence starts are all lower case (at least two):
 * consistent lower case writing in a quoted message. No chat feature is needed, like in the core.
 */
export function lowercaseQuoteSpans(text) {
  const value = String(text ?? '');
  const spans = [];
  let lineBegin = 0;
  while (lineBegin <= value.length) {
    let lineEnd = value.indexOf('\n', lineBegin);
    if (lineEnd < 0) lineEnd = value.length;
    const line = value.slice(lineBegin, lineEnd);
    const opener = /[„»]/gu;
    for (let match = opener.exec(line); match !== null; match = opener.exec(line)) {
      const closers = match[0] === '„' ? /[“”]/u : /[«”]/u;
      const from = match.index + 1;
      const length = line.slice(from).search(closers);
      const to = length < 0 ? line.length : from + length;
      const { starts, allLower } = sentenceStartCase(line.slice(from, to));
      if (starts >= 2 && allLower) spans.push({ start: lineBegin + from, end: lineBegin + to });
      opener.lastIndex = to;
    }
    if (lineEnd >= value.length) break;
    lineBegin = lineEnd + 1;
  }
  return mergeSpans(spans);
}

/**
 * The chat spans in which lower case writing is the convention: the sentence starts of the message (behind a time stamp or a sender) are all lower
 * case. A chat line that writes its sentences with capital letters keeps the normal rules for its nouns.
 */
export function lowercaseConventionSpans(text, chatSpans) {
  const value = String(text ?? '');
  return chatSpans.filter((span) => {
    const message = value.slice(span.start, span.end).replace(LEADING_PREFIX, '');
    const { starts, allLower } = sentenceStartCase(message);
    return starts >= 1 && allLower;
  });
}

/** Ranges of the emoticons inside the given spans (ASCII emoticons only; an emoji is no punctuation). */
export function emoticonRanges(text, spans) {
  const value = String(text ?? '');
  const ranges = [];
  for (const span of spans) {
    const part = value.slice(span.start, span.end);
    for (const match of part.matchAll(EMOTICON))
      ranges.push({ start: span.start + match.index, end: span.start + match.index + match[0].length });
  }
  return mergeSpans(ranges);
}

/** The text with every code unit of the ranges replaced by a neutral character (same length, so all offsets stay valid). */
export function maskRanges(text, ranges) {
  const value = String(text ?? '');
  if (!ranges?.length) return value;
  let masked = '';
  let at = 0;
  for (const range of ranges) {
    const start = Math.max(at, Math.min(range.start, value.length));
    const end = Math.min(value.length, Math.max(start, range.end));
    masked += value.slice(at, start) + '⁠'.repeat(end - start);
    at = end;
  }
  return masked + value.slice(at);
}

/** The spans (or parts of spans) inside [start, end), as offsets relative to start. */
export function spansWithin(spans, start, end) {
  const inside = [];
  for (const span of spans) {
    const from = Math.max(span.start, start);
    const to = Math.min(span.end, end);
    if (to > from) inside.push({ start: from - start, end: to - start });
  }
  return inside;
}

// RK24p P1: one answer to "does this word start a sentence?" for the checks that need it (dialect-dialogue.mjs, speller-kompositum.mjs). Only white space and
// opening or closing quotation marks and brackets may stand between the previous sentence end and the word. A line break (paragraph start) is a sentence start
// whatever the previous paragraph ends with: the break has to be seen while the white space is skipped.
const SKIPPED_BEFORE_WORD = /[\s„“”"«»‚‘’(\[]/u;
const SENTENCE_END_MARK = /[.!?…:]/u;

/**
 * @param {string} text
 * @param {number} offset  UTF-16 offset of the first character of the word
 * @returns {boolean}
 */
export function atSentenceStart(text, offset) {
  let i = offset - 1;
  while (i >= 0 && SKIPPED_BEFORE_WORD.test(text[i])) {
    if (text[i] === '\n' || text[i] === '\r') return true;
    i--;
  }
  if (i < 0) return true;
  return SENTENCE_END_MARK.test(text[i]);
}
