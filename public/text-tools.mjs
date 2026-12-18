import { tokenizeWords } from '../language-engine/lexicons.mjs';

export function entryNames(entry) {
  if (!entry || typeof entry !== 'object') return [];
  const aliases = typeof entry.aliases === 'string' ? entry.aliases.split(/[,;\n]/) : [];
  return [
    ...new Set(
      [entry.title, ...aliases]
        .filter((value) => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ];
}

export function foldAuthorText(value, language) {
  const normalized = String(value).normalize('NFC');
  try {
    return language ? normalized.toLocaleLowerCase(language) : normalized.toLocaleLowerCase();
  } catch {
    return normalized.toLocaleLowerCase();
  }
}

function normalizedTextOffsets(text, normalized) {
  if (normalized === text) return { text, starts: null, ends: null };
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let capacity = Math.max(16, text.length),
    length = 0;
  let starts = new Uint32Array(capacity),
    ends = new Uint32Array(capacity);
  for (const { segment, index } of segmenter.segment(text)) {
    const part = segment.normalize('NFC');
    const needed = length + part.length;
    if (needed > capacity) {
      capacity = Math.max(needed, capacity * 2);
      const nextStarts = new Uint32Array(capacity),
        nextEnds = new Uint32Array(capacity);
      nextStarts.set(starts);
      nextEnds.set(ends);
      starts = nextStarts;
      ends = nextEnds;
    }
    const end = index + segment.length;
    for (let offset = 0; offset < part.length; offset++) {
      starts[length] = index;
      ends[length] = end;
      length++;
    }
  }
  return { text: normalized, starts: starts.slice(0, length), ends: ends.slice(0, length) };
}

export function* mentionMatches(text, world, language) {
  const sourceText = String(text ?? '');
  const index = new Map(),
    patterns = new Map();
  for (const entry of Array.isArray(world) ? world : [])
    for (const name of entryNames(entry)) {
      const normalizedName = name
        .normalize('NFC')
        .trim()
        .replace(/[ \t]+/g, ' ');
      if (!normalizedName) continue;
      const key = foldAuthorText(normalizedName, language).replace(/[ \t]+/g, ' ');
      if (!index.has(key)) index.set(key, []);
      if (!index.get(key).some((e) => e.id === entry.id)) index.get(key).push(entry);
      patterns.set(key, normalizedName);
    }
  const names = [...patterns.values()].sort((a, b) => b.length - a.length);
  if (!names.length) return;
  const escaped = names.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '[ \\t]+'));
  const expression = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${escaped.join('|')})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu');
  const mapped = normalizedTextOffsets(sourceText, sourceText.normalize('NFC'));
  for (const match of mapped.text.matchAll(expression)) {
    const normalizedStart = match.index,
      normalizedEnd = normalizedStart + match[0].length;
    const start = mapped.starts ? mapped.starts[normalizedStart] : normalizedStart;
    const end = mapped.ends ? mapped.ends[normalizedEnd - 1] : normalizedEnd;
    const key = foldAuthorText(match[0], language).replace(/[ \t]+/g, ' ');
    yield { start, end, matched: sourceText.slice(start, end), entries: index.get(key) ?? [] };
  }
}
export function findMentions(text, world, language) {
  return [...mentionMatches(text, world, language)];
}
export function* wordMatches(text) {
  for (const token of tokenizeWords(text))
    yield { word: token.word, start: token.startOffset, end: token.endOffset };
}
export function wordPositions(text) {
  return [...wordMatches(text)];
}
export function approvedWords(project) {
  const personal = Array.isArray(project?.personalWords) ? project.personalWords : [];
  const dictionaries = Array.isArray(project?.dictionaries)
    ? project.dictionaries.flatMap((dictionary) => (Array.isArray(dictionary?.words) ? dictionary.words : []))
    : [];
  const world = Array.isArray(project?.world) ? project.world : [];
  const words = [
    ...personal,
    ...dictionaries,
    ...world.flatMap((entry) => entryNames(entry).flatMap((name) => wordPositions(name).map((word) => word.word))),
  ];
  return new Set(
    words.filter((word) => typeof word === 'string').map((word) => foldAuthorText(word, project?.language))
  );
}
