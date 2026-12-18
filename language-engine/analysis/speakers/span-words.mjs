// The words of the spans of speech (package M3-4, guide §4.5, approach (b)): a word of the token index belongs to a span when its START lies
// in [start, end). That is the rule of the speech flag of the index (`scene-indexer.mjs`), so the sum over the spans of plain speech equals the
// words the index flags as speech (`speech.share`). No column is added to the token index: the counts are computed per request from the word
// starts by binary search (O(spans x log words)), and the order of the spans does not matter.
// Pure functions, no state.

/**
 * The number of the first word whose start is at or after `offset`; the word starts of the index are ascending.
 * @param {{count:number, start:ArrayLike<number>}} index a token index (only `count` and `start` are read)
 * @param {number} offset UTF-16 offset in the scene text
 * @returns {number} a value in [0, count]
 */
export function firstWordAtOrAfter(index, offset) {
  let low = 0;
  let high = index.count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index.start[mid] < offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The number of words per span: the words whose start lies in [span.start, span.end).
 * @param {{count:number, start:ArrayLike<number>}} index
 * @param {{start:number, end:number}[]} spans
 * @returns {number[]} one count per span, in the order of the spans
 */
export function wordsInSpans(index, spans) {
  return spans.map((span) => firstWordAtOrAfter(index, span.end) - firstWordAtOrAfter(index, span.start));
}
