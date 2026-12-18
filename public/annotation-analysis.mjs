import { stripWordFormatCharacters } from '../language-engine/lexicons.mjs';
import { foldAuthorText, mentionMatches, wordMatches } from './text-tools.mjs';
function offsets(columns) {
  let capacity = 1024,
    count = 0,
    arrays = Array.from({ length: columns }, () => new Uint32Array(capacity));
  return {
    push(...values) {
      if (count === capacity) {
        capacity *= 2;
        arrays = arrays.map((a) => {
          const larger = new Uint32Array(capacity);
          larger.set(a);
          return larger;
        });
      }
      values.forEach((n, i) => (arrays[i][count] = n));
      count++;
    },
    finish() {
      return { count, arrays: arrays.map((a) => a.slice(0, count)) };
    },
  };
}
export function analyseAnnotations(text, project) {
  const input = project && typeof project === 'object' ? project : {},
    language = input.language,
    world = Array.isArray(input.world) ? input.world : [];
  const data = offsets(3),
    candidateOffsets = offsets(2),
    groups = [],
    groupIds = new Map(),
    mentioned = new Set(),
    unique = new Set();
  for (const hit of mentionMatches(text, world, language)) {
    let index = groupIds.get(hit.entries);
    if (index === undefined) {
      const ids = hit.entries.map((e) => e.id);
      index = groups.length;
      groupIds.set(hit.entries, index);
      groups.push(ids);
      for (const id of ids) mentioned.add(id);
    }
    data.push(hit.start, hit.end, index);
  }
  const result = data.finish(),
    [starts, ends, group] = result.arrays;
  const personal = Array.isArray(input.personalWords) ? input.personalWords : [],
    dictionaries = Array.isArray(input.dictionaries)
      ? input.dictionaries.flatMap((dictionary) => (Array.isArray(dictionary?.words) ? dictionary.words : []))
      : [];
  const approved = new Set(
    [...personal, ...dictionaries]
      .filter((word) => typeof word === 'string')
      .map((word) => foldAuthorText(word, language))
  );
  let phraseIndex = 0;
  for (const word of wordMatches(text)) {
    while (phraseIndex < result.count && ends[phraseIndex] <= word.start) phraseIndex++;
    const inAuthoredPhrase =
      phraseIndex < result.count && starts[phraseIndex] <= word.start && ends[phraseIndex] >= word.end;
    if (word.word.length <= 100 && !approved.has(foldAuthorText(word.word, language)) && !inAuthoredPhrase) {
      unique.add(word.word.normalize('NFC'));
      candidateOffsets.push(word.start, word.end);
    }
  }
  const candidates = candidateOffsets.finish(),
    [candidateStarts, candidateEnds] = candidates.arrays;
  return {
    unique: [...unique],
    mentionedIds: [...mentioned],
    mentionOffsets: { count: result.count, starts, ends, groups: group, entryGroups: groups },
    spellCandidateOffsets: { count: candidates.count, starts: candidateStarts, ends: candidateEnds },
  };
}
// RK24-Nacharbeit R2: Treffer des Wortspeichers sind wortweise; die Entscheidung je Textstelle (Rede, Adresse, Projektwortform)
// trifft die Utility über die Absätze mit Treffern (options.lines: Absatzgrenzen der Treffer; options.exemptRanges: Stellen,
// an denen dieselbe Rechtschreibentscheidung wie im Volltext keinen Fehler ergibt, als flache Liste start,end,start,end,…).
export function analyseSpellingRanges(text, misspelled, candidateRanges, options) {
  const words = new Set(
      (Array.isArray(misspelled) ? misspelled : [])
        .filter((word) => typeof word === 'string')
        .map((word) => word.normalize('NFC'))
    ),
    data = offsets(2);
  const wantLines = options?.lines === true,
    lineData = offsets(2);
  let lineEnd = -1;
  const exempt = new Map(),
    flat = options?.exemptRanges;
  if (Array.isArray(flat) && flat.length % 2 === 0 && flat.length <= 2000000)
    for (let i = 0; i < flat.length; i += 2) {
      const a = flat[i],
        b = flat[i + 1];
      if (Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b > a) exempt.set(a, b);
    }
  const keep = (start, end) => {
    if (exempt.size && exempt.get(start) === end) return;
    data.push(start, end);
    if (wantLines && start >= lineEnd) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1,
        at = text.indexOf('\n', end);
      lineEnd = at < 0 ? text.length : at;
      lineData.push(lineStart, lineEnd);
    }
  };
  if (
    candidateRanges &&
    Number.isSafeInteger(candidateRanges.count) &&
    candidateRanges.count >= 0 &&
    candidateRanges.count <= 500000 &&
    candidateRanges.starts instanceof Uint32Array &&
    candidateRanges.ends instanceof Uint32Array &&
    candidateRanges.starts.length === candidateRanges.count &&
    candidateRanges.ends.length === candidateRanges.count
  ) {
    for (let index = 0; index < candidateRanges.count; index++) {
      const start = candidateRanges.starts[index],
        end = candidateRanges.ends[index];
      if (start < 0 || end <= start || end > text.length) continue;
      if (words.has(stripWordFormatCharacters(text.slice(start, end)).normalize('NFC'))) keep(start, end);
    }
  } else for (const word of wordMatches(text)) if (words.has(word.word.normalize('NFC'))) keep(word.start, word.end);
  const {
    count,
    arrays: [starts, ends],
  } = data.finish();
  if (!wantLines) return { count, starts, ends };
  const lines = lineData.finish();
  return { count, starts, ends, lines: { count: lines.count, starts: lines.arrays[0], ends: lines.arrays[1] } };
}
