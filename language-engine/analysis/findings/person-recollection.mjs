// Sentence-opening recollections, read only from consecutive narration tokens.
import { formAt } from './person-markers.mjs';

const TEMPORAL_FRAMES = new Set(['damals', 'früher']);
const BLANKS = /^[^\S\r\n]+$/u;
const COMMA = /^[^\S\r\n]*,[^\S\r\n]*$/u;

export function opensRecollection(text, index, narration, from) {
  if (narration[0] !== from) return false;
  const form = (offset) => formAt(text, index, from + offset);
  const connected = (length, commaAt = -1) => {
    if (narration.length < length) return false;
    for (let offset = 1; offset < length; offset++) {
      const word = from + offset;
      if (narration[offset] !== word) return false;
      const separator = offset === commaAt ? COMMA : BLANKS;
      if (!separator.test(text.slice(index.end[word - 1], index.start[word]))) return false;
    }
    return true;
  };
  const first = form(0);
  if (TEMPORAL_FRAMES.has(first)) {
    // Comparative clauses ("früher als ich ...") do not introduce recalled narration.
    return connected(3) && form(1) !== 'als' && form(2) === 'ich';
  }
  if (first === 'in') {
    return connected(5) && form(1) === 'meiner' && form(2) === 'erinnerung' && form(4) === 'ich';
  }
  if (first === 'soweit') {
    return connected(6, 4) && form(1) === 'ich' && form(2) === 'mich' &&
      (form(3) === 'erinnere' || form(3) === 'erinnerte') && form(5) === 'ich';
  }
  return false;
}
