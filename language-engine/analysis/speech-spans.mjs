// Speech regions of a scene text in three states (architecture 3.4): `speech`, `narration` (everything else) and
// `unknown` (the quotation cannot be decided). The regions are the spans of the one speech run of the grammar engine
// (`directSpeechSpans`, end exclusive, the quotation marks are not part of a region; `tests/analysis-token-index.test.mjs`
// pins this): a closed speech is `speech`, a speech whose closing mark is missing in its line (an open end) is `unknown`,
// so that statistics never count it as narration or as speech (precision before recall). Multi-paragraph speech (opening
// mark in every paragraph, closing mark only in the last) therefore stays `unknown` until its last paragraph.
//
// `speech-spans-2` (package M2-R) added speech without quotation marks (dash dialogue, speech after a colon); see
// `speech-unquoted.mjs`. Those regions lie outside the regions of the quotation marks.
// `speech-spans-3` (F8): the regions follow the one run. A closed speech of any length is `speech` (before: `unknown` beyond
// 400 characters), a single pair ‚…‘ at the top level is `speech`, an inch sign and a mark in closing position open nothing.
// `speech-spans-4` (F8b): a “ with white space on both sides opens nothing (a misplaced mark; before, the rest of its line was an open end).

import { directSpeechSpans } from '../dialect-dialogue.mjs';
import { findUnquotedSpeechRegions } from './speech-unquoted.mjs';

export const SPEECH_RULE_VERSION = 'speech-spans-4';

const CLOSERS_OF = Object.freeze({
  '„': ['“', '”', '"'],
  '»': ['«'],
  '«': ['»'],
  '“': ['”', '"'],
  '"': ['"'],
});

/**
 * Delimited quotations crossing a line break are unsuitable evidence for a new chat sender inside them.
 * This only locates paired marks. A stray opener by itself cannot suppress the rest of a scene.
 * Same-line quotes are already resolved by the speech classifier; skip their delimiters together.
 */
export function multilineQuoteRanges(text, regions) {
  const ranges = [];
  let open = null;
  let region = 0;
  let lastBreak = -1;
  for (let at = 0; at < text.length; at++) {
    const ch = text[at];
    if (ch === '\n') lastBreak = at;
    while (region < regions.length && regions[region].start <= at) region++;
    // A closing guillemet or straight mark may look like a new opener to the line-local classifier.
    // Resolve the open multiline quote first so its range cannot absorb the narration after the mark.
    if (open && CLOSERS_OF[open.mark].includes(ch)) {
      if (open.at < lastBreak) ranges.push({ start: open.at, end: at + 1 });
      open = null;
      continue;
    }
    const next = regions[region];
    if (next?.start === at + 1 && next.state === 'speech' && CLOSERS_OF[ch]?.includes(text[next.end])) {
      at = next.end;
      continue;
    }
    if (open === null && Object.hasOwn(CLOSERS_OF, ch)) open = { mark: ch, at };
  }
  return ranges;
}

/**
 * Regions of `speech` and `unknown` in a text, ascending and disjoint.
 * @param {string} text
 * @returns {{start:number, end:number, state:'speech'|'unknown'}[]}
 */
export function classifySpeechRegions(text) {
  const value = String(text ?? '');
  const regions = directSpeechSpans(value).map((span) => ({
    start: span.start,
    end: span.end,
    state: span.closed ? 'speech' : 'unknown',
  }));
  const unquoted = findUnquotedSpeechRegions(value, regions);
  return unquoted.length === 0 ? regions : [...regions, ...unquoted].sort((a, b) => a.start - b.start);
}
