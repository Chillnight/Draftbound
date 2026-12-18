import { MANUSCRIPT_RUN_LIMITS } from './format-tools.mjs';
import { contentBytes, encoder, expandPhrases } from './scene-phrases.mjs';

const groupLimit = 8 * 1024 * 1024;
const blockOverhead = '{"runs":[{"text":""}]}'.length;
const requireValue = ok => { if (!ok) throw new Error('Invalid project text dictionary.'); };
const single = (value, key) => value && typeof value === 'object' &&
  Object.keys(value).length === 1 && Object.hasOwn(value, key);

/** Compress only exact plain paragraphs. A one-element array escapes a full
 * paragraph that differs at its start, including an edit at the first caret. */
export function packPrefixes(bodies) {
  const starts = new Map(), texts = [];
  for (const body of bodies) {
    for (const block of body) {
      if (!single(block, 'runs') || !Array.isArray(block.runs) || block.runs.length !== 1 ||
          !single(block.runs[0], 'text') || typeof block.runs[0].text !== 'string') return null;
      const {text} = block.runs[0];
      texts.push(text);
      if (text.length < 64) continue;
      const start = text.slice(0, 64);
      starts.set(start, (starts.get(start) ?? 0) + 1);
    }
  }
  const winner = Array.from(starts).find(([,count]) => count > texts.length / 2);
  if (!winner || texts.length < 2) return null;
  const sample = texts.find(value => value.startsWith(winner[0]));
  // A minority of substitutions in the middle must not erase the savings of
  // every other line. Find the longest prefix shared by a majority.
  let low = 64, high = sample.length;
  while (low < high) {
    const size = Math.ceil((low + high) / 2), candidate = sample.slice(0, size);
    let matches = 0;
    for (const value of texts) if (value.startsWith(candidate)) matches++;
    if (matches > texts.length / 2) low = size;
    else high = size - 1;
  }
  const length = sample.lastIndexOf(' ', low - 1) + 1;
  if (length < 64) return null;
  const prefix = sample.slice(0, length);
  const rows = bodies.map(body => body.map(({runs:[{text}]}) =>
    text.startsWith(prefix) ? text.slice(length) : [text]));
  return {prefix, rows};
}

/** Validate the expanded representation before allocating each paragraph.
 * The callback receives exact body sizes, including JSON punctuation. */
export function expandPrefixGroups(groups, logicalBytes = groupLimit, onBody, countWords) {
  requireValue(Array.isArray(groups) && groups.length > 0 && groups.length <= 100_000 &&
    Number.isSafeInteger(logicalBytes) && logicalBytes > 0);
  const result = [];
  // Each body's brackets replace scene punctuation. Count its inner bytes,
  // even when a dictionary entry is used by several scenes.
  let available = logicalBytes;
  for (const group of groups) {
    let remaining = groupLimit;
    const literal = single(group, 'bodies');
    const rows = literal ? group.bodies : group?.rows;
    requireValue(Array.isArray(rows) && rows.length > 0 && rows.length <= 256 &&
      result.length + rows.length <= 100_000);
    if (Object.hasOwn(group, 'phrases')) {
      const start = result.length;
      const bodies = expandPhrases(group, available, (body, bytes, index, metrics) => {
        available -= bytes - 2;
        requireValue(available >= 0);
        onBody?.(body, bytes, start + index, metrics);
      }, countWords);
      result.push(...bodies);
      continue;
    }
    let prefixBytes;
    if (!literal) {
      requireValue(Object.keys(group).length === 2 && typeof group.prefix === 'string' &&
        group.prefix.length >= 64 && group.prefix.length <= MANUSCRIPT_RUN_LIMITS.text && group.prefix.endsWith(' '));
      prefixBytes = contentBytes(group.prefix);
    }
    for (const row of rows) {
      requireValue(Array.isArray(row) && row.length > 0 && row.length <= 256);
      let bytes;
      if (literal) {
        bytes = encoder.encode(JSON.stringify(row)).length;
      } else {
        bytes = 1 + row.length * (blockOverhead + 1);
        for (const entry of row) {
          const suffix = typeof entry === 'string';
          requireValue(suffix || Array.isArray(entry) && entry.length === 1 && typeof entry[0] === 'string');
          const text = suffix ? entry : entry[0];
          requireValue(text.length + (suffix ? group.prefix.length : 0) <= MANUSCRIPT_RUN_LIMITS.text);
          bytes += contentBytes(text) + (suffix ? prefixBytes : 0);
        }
      }
      remaining -= bytes;
      available -= bytes - 2;
      requireValue(remaining >= 0 && available >= 0);
      const body = literal ? row : row.map(value => ({
        runs:[{ text:typeof value === 'string' ? group.prefix + value : value[0] }],
      }));
      onBody?.(body, bytes, result.length);
      result.push(body);
    }
  }
  return result;
}

export function expandPrefixes(group, logicalBytes = groupLimit) {
  return expandPrefixGroups([group], logicalBytes);
}
