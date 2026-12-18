// Rule W of the stage "heuristic" (package M3-2, guide §4.4): an exchange of exactly two characters without dialog tags, held at both ends by
// sure attributions. Pure functions; nothing is stored.
//
// The sequence runs from a sure span of A to the next sure span of B (A is not B) with only spans in between that have no tag at all (rule
// `no-tag`). It holds when:
//   - it has at most MAX_CONTRIBUTIONS contributions, both anchors included;
//   - the distance of the anchors is odd: A, B, A, B alternate, so the second anchor has to be on the other side. A distance that is even, or
//     two anchors that are the same character, contradicts the exchange of two: nothing is read;
//   - every contribution stands in a paragraph of its own: between two spans there is a line break and, apart from the tail of the first
//     anchor and the head of the last, nothing but marks and blanks (no narration);
//   - no third character is named between the first and the last span;
//   - (rework 1) no third person is in the scene around the sequence: no address of a person that is none of the two (a name or a word of a
//     role next to a comma in the speech of any span, a listed third character named in it), and in the narration from the paragraph in front of
//     the first anchor to the paragraph behind the last no sign of another person (`person-signs.mjs`: an article and a noun, a possessive, a
//     capitalised word without an article, an indefinite pronoun, a first word that is neither a function word nor an article).
// A span that carries a tag (even a tag that is not read), a chat line, an assignment of the author for "no figure" or "other", or a
// heuristic result breaks the sequence: only sure spans of a character are anchors. The rule cannot take the person spoken to for the
// speaker: it looks at no tag, only at the order of the paragraphs between two anchors.

import { firstEndingAfter, mentionsBetween } from './mentions.mjs';
import { personSign, thirdPersonAddress } from './person-signs.mjs';

export const MAX_CONTRIBUTIONS = 6;
const MARKS_ONLY = /^[\p{P}\p{S}\s]*$/u;

const isAnchor = (result) => result.stage === 'sure' && result.speakerId !== null && !result.rule.startsWith('chat');
const hasNoTag = (result) => result.stage === 'unknown' && result.rule === 'no-tag';

/** Whether the text between two spans keeps the exchange: a line break, marks only inside, no third character. */
function gapKeeps(env, results, k, last, pair) {
  const gap = env.text.slice(results[k].end, results[k + 1].start);
  const firstBreak = gap.indexOf('\n');
  if (firstBreak < 0) return false;
  const lastBreak = gap.lastIndexOf('\n');
  if (!MARKS_ONLY.test(gap.slice(firstBreak, lastBreak + 1))) return false;
  // The tail of a span that has no tag, and the head of one: marks only (only the first and the last span of the sequence have narration).
  if (k > pair.first && !MARKS_ONLY.test(gap.slice(0, firstBreak))) return false;
  if (k + 1 < last && !MARKS_ONLY.test(gap.slice(lastBreak + 1))) return false;
  for (const mention of mentionsBetween(env.mentions, results[k].end, results[k + 1].start))
    for (const id of mention.ids) if (id !== pair.a && id !== pair.b) return false;
  return true;
}

/** The start of the paragraph in front of the paragraph that holds an offset (or of that paragraph itself at the start of the text). */
function previousParagraphStart(text, offset) {
  let at = text.lastIndexOf('\n', offset - 1) + 1;
  if (at === 0) return 0;
  while (at > 0 && text[at - 1] === '\n') at--;
  return at === 0 ? 0 : text.lastIndexOf('\n', at - 2) + 1;
}

/** The end of the paragraph behind the paragraph that holds an offset (or the end of the text). */
function nextParagraphEnd(text, offset) {
  let at = text.indexOf('\n', offset);
  if (at < 0) return text.length;
  while (at < text.length && text[at] === '\n') at++;
  const end = text.indexOf('\n', at);
  return end < 0 ? text.length : end;
}

/** Whether no third person is in the speech of the sequence or in the narration around it. */
function alone(env, results, first, last, ids) {
  const { text, regions, mentions } = env;
  const own = (mention) => mention.ids.every((id) => ids.has(id));
  for (let k = first; k <= last; k++)
    if (mentionsBetween(mentions, results[k].start, results[k].end).some((mention) => !own(mention))) return false;
  const from = previousParagraphStart(text, results[first].start);
  const to = nextParagraphEnd(text, results[last].end);
  const exempt = mentionsBetween(mentions, from, to).filter(own);
  const isOwn = (start) => exempt.some((mention) => start >= mention.start && start < mention.end);
  for (let k = first; k <= last; k++)
    if (thirdPersonAddress(text, results[k].start, results[k].end, isOwn)) return false;
  let at = from;
  const pieces = [];
  for (let k = firstEndingAfter(regions, from); k < regions.length && regions[k].start < to; k++) {
    if (regions[k].start > at) pieces.push([at, regions[k].start]);
    at = Math.max(at, regions[k].end);
  }
  if (at < to) pieces.push([at, to]);
  return pieces.every(([start, end]) => personSign(text, start, end, { genus: null, exempt: isOwn }) === null);
}

/**
 * The speakers of the spans without a tag between two anchors.
 * @param {{text:string, regions:{start:number,end:number}[], mentions:object[]}} env
 * @param {{start:number, end:number, stage:string, speakerId:string|null, rule:string}[]} results the sure stage, in the order of the text
 * @returns {Map<number, {speakerId:string, evidence:object}>} span index to proposal
 */
export function proposeAlternation(env, results) {
  const proposals = new Map();
  for (let first = 0; first < results.length; first++) {
    if (!isAnchor(results[first])) continue;
    let last = first + 1;
    while (last < results.length && hasNoTag(results[last])) last++;
    if (last === first + 1 || last >= results.length || !isAnchor(results[last])) continue;
    const a = results[first].speakerId;
    const b = results[last].speakerId;
    const distance = last - first;
    if (distance + 1 > MAX_CONTRIBUTIONS || a === b || distance % 2 === 0) continue;
    const pair = { first, a, b };
    let keeps = true;
    for (let k = first; k < last && keeps; k++) keeps = gapKeeps(env, results, k, last, pair);
    if (!keeps || !alone(env, results, first, last, new Set([a, b]))) continue;
    for (let k = first + 1; k < last; k++)
      proposals.set(k, {
        speakerId: (k - first) % 2 === 0 ? a : b,
        evidence: {
          kind: 'alternation',
          anchorBefore: first,
          anchorAfter: last,
          pair: [a, b],
          position: k - first,
        },
      });
  }
  return proposals;
}
