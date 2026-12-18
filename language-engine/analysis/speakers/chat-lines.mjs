// Lines of the form "Name: text" at the start of a line, as a contribution with a sender (package M3-1, Nacharbeit 2 and 3): a chat or a script
// line has no verb of saying and no quotation marks, so the dialog tag has nothing to read; the sender in front of the colon is the speaker.
// The prefix of a chat line (a time stamp and a sender, in the formats "Anna:", "Anna (18:42):", "<Anna>") is read by `chatLinePrefix` of
// `chat-context.mjs`, the one place that knows it; no second pattern is kept here. Whether the sender is a person is decided by the directory of
// the characters, not by a word list: only a sender that is a name, alias or listed form of the characters counts ("Wichtig: ..." and
// "Kapitel 3: ..." are no sender), and only a sender that belongs to exactly ONE character is sure.
//
// A line counts only as part of a BLOCK of at least two such lines one behind the other (empty lines in between do not matter: the paragraphs
// of a scene are joined by a blank line). One line alone is no chat: "Anna Weiß: Eine Biografie" is a heading, not a message.
//
// What becomes a contribution:
//   - the text behind "Name: " up to the end of the line, when no span of speech (nor an undecidable quotation) lies in it;
//   - a quotation that opens right behind "Name: " ("Torben: „Ich fahre morgen ab.“"): it is already a span of speech; the sender is its speaker
//     when the quotation has no dialog tag of its own (the caller decides, it gets the end of the line to see whether a tag follows).
// Pure functions on the text and the regions of `classifySpeechRegions`; offsets are UTF-16 of the text.

import { chatLinePrefix } from '../../chat-context.mjs';
import { singleQuoteSpans } from '../single-quote-spans.mjs';
import { multilineQuoteRanges } from '../speech-spans.mjs';
import { readSender } from './attribution-rules.mjs';

const OPENERS = '„»“"«';

/**
 * @param {string} text the scene text
 * @param {{start:number,end:number,state:string}[]} regions `classifySpeechRegions(text)` (ascending)
 * @param {import('./attribution.mjs').SpeakerContext} context
 * @returns {{chat:{start:number, end:number, reading:object, evidence:object}[],
 *   quoted:Map<number,{reading:object, evidence:object, lineEnd:number}>}}
 *   `chat`: contributions of their own, ascending; `quoted`: the sender of a span of speech by the start of the span, with the end of its line
 */
export function findSenderLines(text, regions, context) {
  // 1. Every non-empty line that has a prefix with a sender who is a character of the directory; `lineNo` counts the non-empty lines.
  const candidates = [];
  const isKnownSender = (surface) => context.directory.lookup(surface).candidates.length > 0;
  let lineNo = 0;
  let lineStart = 0;
  while (lineStart < text.length) {
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd < 0) lineEnd = text.length;
    let contentEnd = lineEnd;
    while (contentEnd > lineStart && /\s/u.test(text[contentEnd - 1])) contentEnd--;
    if (contentEnd > lineStart) {
      lineNo++;
      const line = text.slice(lineStart, lineEnd);
      if (/[:>]/u.test(line)) {
        const prefix = chatLinePrefix(line, { isKnownSender });
        if (prefix.sender !== null && lineStart + prefix.end < contentEnd) {
          const sender = { start: lineStart + prefix.sender.start, end: lineStart + prefix.sender.end };
          const reading = readSender(text, sender, context);
          if (reading !== null)
            candidates.push({ lineNo, contentStart: lineStart + prefix.end, contentEnd, sender, reading });
        }
      }
    }
    lineStart = lineEnd + 1;
  }
  const chat = [];
  const quoted = new Map();
  if (candidates.length < 2) return { chat, quoted };
  // A sender label in a multiline quotation is quoted material (for example a list in a letter).
  // Remove those candidates before looking for neighbors so they cannot corroborate an isolated label.
  const disputed = [...multilineQuoteRanges(text, regions), ...singleQuoteSpans(text, { multilineOnly: true })]
    .sort((a, b) => a.start - b.start);
  let quote = 0;
  const eligible = candidates.filter((line) => {
    while (quote < disputed.length && disputed[quote].end <= line.sender.start) quote++;
    return quote === disputed.length || disputed[quote].start >= line.contentEnd;
  });
  let region = 0;
  eligible.forEach((line, at) => {
    const inBlock = eligible[at - 1]?.lineNo === line.lineNo - 1 || eligible[at + 1]?.lineNo === line.lineNo + 1;
    if (!inBlock) return;
    while (region < regions.length && regions[region].end <= line.contentStart) region++;
    const evidence = { kind: 'chat', senderStart: line.sender.start, senderEnd: line.sender.end };
    const inside = region < regions.length && regions[region].start < line.contentEnd ? regions[region] : null;
    if (inside === null) chat.push({ start: line.contentStart, end: line.contentEnd, reading: line.reading, evidence });
    else if (
      inside.state === 'speech' &&
      inside.start === line.contentStart + 1 &&
      OPENERS.includes(text[line.contentStart])
    )
      quoted.set(inside.start, { reading: line.reading, evidence, lineEnd: line.contentEnd });
  });
  return { chat, quoted };
}
