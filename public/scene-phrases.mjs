import { MANUSCRIPT_RUN_LIMITS } from './format-tools.mjs';

export const encoder = new TextEncoder();
const simpleText = /^[\x20-\x21\x23-\x5b\x5d-\x7e]*$/;
const groupLimit = 8 * 1024 * 1024;
const blockOverhead = '{"runs":[{"text":""}]}'.length;
const firstCode = 35, maxEntries = 8192;
const requireValue = ok => { if (!ok) throw new Error('Invalid project phrase dictionary.'); };

// Each boundary ends with an ASCII space. UTF-16 lengths, encoded JSON
// lengths and words add exactly, including marks and isolated surrogates.
export function contentBytes(text) {
  return simpleText.test(text) ? text.length : encoder.encode(JSON.stringify(text)).length - 2;
}

function encode(bodies, width, sample) {
  const phrases = [], indices = new Map(), rows = [];
  let size = 0, plain = 0;
  for (const body of bodies) {
    const row = [];
    for (const block of body) {
      const text = block.runs[0].text;
      let codes = '', begin = 0, end = 0;
      // Do not split words, surrogate pairs or combining sequences.
      while (begin < text.length) {
        for (let n = 0; n < width; n++) {
          end = text.indexOf(' ', end) + 1;
          if (!end) break;
        }
        if (!end) break;
        const phrase = text.slice(begin, end);
        let code = indices.get(phrase);
        if (code === undefined) {
          if (phrases.length === maxEntries) break;
          code = firstCode + phrases.length;
          phrases.push(phrase);
          indices.set(phrase, code);
          size += contentBytes(phrase) + 3;
        }
        codes += String.fromCharCode(code);
        begin = end;
      }
      const tail = text.slice(begin);
      plain += text.length;
      size += contentBytes(codes) + contentBytes(tail) + 8;
      if (sample && plain >= 32 * 1024) return size / plain;
      row.push([codes, tail]);
    }
    rows.push(row);
  }
  if (sample) return size / plain;
  return phrases.length && size < plain / 3 ? {phrases, rows} : null;
}

// Select a phrase size using a bounded sample. Prose with little repetition
// and all styled content keep the existing literal, lossless representation.
export function packPhrases(bodies) {
  let total = 0;
  for (const body of bodies) {
    for (const block of body) {
      const run = block?.runs?.[0];
      if (!Array.isArray(block?.runs) || block.runs.length !== 1 || typeof run?.text !== 'string' ||
          Object.keys(block).length !== 1 || Object.keys(run).length !== 1) return null;
      total += run.text.length;
    }
  }
  if (total < 8192) return null;
  let best = 1 / 3, width;
  for (let size = 4; size <= 32; ++size) {
    const score = encode(bodies, size, true);
    if (score < best) { best = score; width = size; }
  }
  return width ? encode(bodies, width, false) : null;
}

export function expandPhrases(group, maxLogicalBytes, onBody, countWords) {
  const measure = typeof countWords === 'function';
  const {phrases, rows} = group;
  requireValue(Object.keys(group).length === 2 && Array.isArray(phrases) &&
    phrases.length > 0 && phrases.length <= maxEntries && Array.isArray(rows) &&
    rows.length > 0 && rows.length <= 256 && Number.isSafeInteger(maxLogicalBytes) && maxLogicalBytes > 0);
  const bytes = [], words = [], bodies = [];
  let dictionarySize = 0, room = groupLimit;
  for (const phrase of phrases) {
    requireValue(typeof phrase === 'string' && phrase.endsWith(' ') && phrase.length <= MANUSCRIPT_RUN_LIMITS.text);
    const length = contentBytes(phrase);
    dictionarySize += length;
    requireValue(dictionarySize <= groupLimit);
    bytes.push(length);
    words.push(measure ? countWords(phrase) : 0);
  }
  // Adjacent references in small dictionaries recur often. Share pairs
  // locally instead of allocating a long chain per paragraph. The table
  // holds only string references and never escapes the group decoder.
  const width = phrases.length;
  const pairs = width <= 64 ? new Array(width * width) : undefined;
  for (const row of rows) {
    requireValue(Array.isArray(row) && row.length > 0 && row.length <= 256);
    let size = 1 + row.length * (blockOverhead + 1);
    let length = 2 * (row.length - 1), totalWords = 0, preview = '';
    const body = [];
    for (const entry of row) {
      requireValue(Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' &&
        typeof entry[1] === 'string');
      const [codes, tail] = entry;
      let chars = tail.length;
      requireValue(chars + codes.length <= MANUSCRIPT_RUN_LIMITS.text);
      size += contentBytes(tail);
      for (let i = 0; i < codes.length; ++i) {
        const index = codes.charCodeAt(i) - firstCode;
        if (index < 0 || index >= phrases.length) throw new Error('Invalid phrase reference.');
        chars += phrases[index].length;
        size += bytes[index];
        totalWords += words[index];
      }
      requireValue(chars <= MANUSCRIPT_RUN_LIMITS.text && size <= room && size - 2 <= maxLogicalBytes);
      length += chars;
      let text = '';
      let i = 0;
      if (pairs) {
        for (; i + 1 < codes.length; i += 2) {
          const left = codes.charCodeAt(i) - firstCode, right = codes.charCodeAt(i + 1) - firstCode;
          text += pairs[left * width + right] ??= phrases[left] + phrases[right];
        }
      }
      for (; i < codes.length; ++i) text += phrases[codes.charCodeAt(i) - firstCode];
      text += tail;
      if (measure) {
        totalWords += countWords(tail);
        if (preview.length < 64) preview += (body.length ? '\n\n' : '') + text.slice(0, 64);
      }
      body.push({runs:[{text}]});
    }
    room -= size;
    maxLogicalBytes -= size - 2;
    const end = /[\uD800-\uDBFF]/.test(preview[63] ?? '') ? 63 : 64;
    onBody?.(body, size, bodies.length, {length, words:totalWords, preview:preview.slice(0, end)});
    bodies.push(body);
  }
  return bodies;
}
