// The distribution of the speech over the figures (package M3-4, guide §4.5, R-06, EX-R05, definition `speaker-distribution-1`): the rows of
// each figure, split by stage ("sure": named in the dialogue tag or the sender; "author": assigned by the author), the rows "none" (the author
// said: no figure or another one), "unknown" (no sure speaker, or a conflict of the author) and "unclassified" (words of quotations that the
// rule cannot judge: no span, so no contribution). Each row has its contributions, its words and its share of all speech words.
//
// The input is the answer of `analysis:speakers` for a set of scenes: `{sceneId, chapterId, unclassifiedWords, spans}`, where a span has
// `start`, `end`, `speakerId`, `stage`, `rule` and `words` (the words of the token index that start in the span, `span-words.mjs`) and
// `chat` (true for a line of its own, "Name: text"). Chat lines count as speech of their figure: the attribution reads them so, the index does
// not, so `speech.share` and `speechWordsOutsideChat` leave them out. Heuristic speakers (package M3-2, not built yet) are no row and no span
// here; they never enter a distribution or a filter.
//
// Shares are words of the row divided by all speech words of the scenes (the spans, chat included, and the unclassified words). They are
// exact in thousandths: the largest remainders get the rounding, so the shares of the rows add up to exactly 1 (review K3). Without any word a
// share is `null`. Pure functions, no state, no clock: the same scenes give the same rows in any order of the figures.

/** The key of the row of the words of undecidable quotations. */
export const UNCLASSIFIED_KEY = 'unclassified';
/** The key of the row "keine Figur": the author said that a speech belongs to no figure or to another one. */
export const NONE_KEY = 'none';
/** The key of the row "unbekannt": a speech without a sure speaker, and a conflict of the author. */
export const UNKNOWN_KEY = 'unknown';

/** The rule of a span that the author assigned to a figure; its stage is "author" (every other sure span is "sure"). */
const AUTHOR_RULE = 'author-character';
/** The rules of a span that the author assigned to no figure. */
const NONE_RULES = new Set(['author-none', 'author-other']);

/** The row a span counts into: `{key, kind, worldId, stage}`; `kind` is 'figure', 'none' or 'unknown'. */
function rowOf(span) {
  if (span.stage === 'sure' && typeof span.speakerId === 'string') {
    const stage = span.rule === AUTHOR_RULE ? 'author' : 'sure';
    return { key: `figure:${span.speakerId}:${stage}`, kind: 'figure', worldId: span.speakerId, stage };
  }
  if (span.stage === 'sure' && NONE_RULES.has(span.rule))
    return { key: NONE_KEY, kind: 'none', worldId: null, stage: null };
  return { key: UNKNOWN_KEY, kind: 'unknown', worldId: null, stage: null };
}

/** Order of the figure rows: the figure id (code unit order), then "sure" before "author". */
function figureOrder(a, b) {
  if (a.worldId !== b.worldId) return a.worldId < b.worldId ? -1 : 1;
  return a.stage === b.stage ? 0 : a.stage === 'sure' ? -1 : 1;
}

/**
 * The shares of the rows in thousandths: the floor of every share, then one thousandth more to each of the largest remainders (on a tie in
 * the order of the rows), so that the shares add up to exactly 1000. `null` for every row when no word counts.
 * @param {number[]} words the words of the rows, in the order of the rows
 * @param {number} total the words of all rows together
 * @returns {(number|null)[]}
 */
function thousandthsOf(words, total) {
  if (total === 0) return words.map(() => null);
  const floors = words.map((value) => Math.floor((1000 * value) / total));
  const remainders = words.map((value) => (1000 * value) % total);
  let missing = 1000 - floors.reduce((sum, value) => sum + value, 0);
  const order = words.map((_, index) => index).sort((a, b) => remainders[b] - remainders[a] || a - b);
  for (const index of order) {
    if (missing === 0) break;
    floors[index] += 1;
    missing -= 1;
  }
  return floors;
}

/**
 * The distribution of the scenes: the rows, and the totals the shares refer to.
 * @param {{sceneId:string, chapterId:string, unclassifiedWords:number, spans:object[]}[]} scenes
 * @returns {{rows: {key:string, kind:string, worldId:string|null, stage:string|null, beitraege:number, woerter:number, anteil:number|null}[],
 *   speechWords:number, unclassifiedWords:number, totalWords:number, excluded:{contributions:number, words:number}}}
 */
export function speakerDistribution(scenes) {
  const counts = new Map();
  let speechWords = 0;
  let unclassifiedWords = 0;
  const excluded = { contributions: 0, words: 0 };
  for (const scene of scenes) {
    unclassifiedWords += scene.unclassifiedWords;
    for (const span of scene.spans) {
      if (span.rule === 'author-written') {
        excluded.contributions += 1;
        excluded.words += span.words;
        continue;
      }
      const row = rowOf(span);
      speechWords += span.words;
      const entry = counts.get(row.key) ?? { ...row, beitraege: 0, woerter: 0 };
      entry.beitraege += 1;
      entry.woerter += span.words;
      counts.set(row.key, entry);
    }
  }
  const totalWords = speechWords + unclassifiedWords;
  const empty = (key, kind) => ({ key, kind, worldId: null, stage: null, beitraege: 0, woerter: 0 });
  const figures = [...counts.values()].filter((entry) => entry.kind === 'figure').sort(figureOrder);
  const ordered = [
    ...figures,
    counts.get(NONE_KEY) ?? empty(NONE_KEY, 'none'),
    counts.get(UNKNOWN_KEY) ?? empty(UNKNOWN_KEY, 'unknown'),
    { ...empty(UNCLASSIFIED_KEY, 'unclassified'), woerter: unclassifiedWords },
  ];
  const thousandths = thousandthsOf(
    ordered.map((row) => row.woerter),
    totalWords
  );
  const rows = ordered.map(({ key, kind, worldId, stage, beitraege, woerter }, index) => ({
    key,
    kind,
    worldId,
    stage,
    beitraege,
    woerter,
    anteil: thousandths[index] === null ? null : thousandths[index] / 1000,
  }));
  return { rows, speechWords, unclassifiedWords, totalWords, excluded };
}

/**
 * The words of the spans that are not a line of chat: the sum that `speech.share` counts (the index flags exactly these words as speech).
 * @param {{spans: {words:number, chat?: boolean}[]}[]} scenes
 * @returns {number}
 */
export function speechWordsOutsideChat(scenes) {
  let words = 0;
  for (const scene of scenes) for (const span of scene.spans) if (span.chat !== true) words += span.words;
  return words;
}

/**
 * The places of a row: its spans in the order of the scenes given, each with its scene and its offsets (end exclusive).
 * @param {{sceneId:string, chapterId:string, spans:object[]}[]} scenes
 * @param {string} key a row key (`figure:<id>:<stage>`, `none`, `unknown`); the unclassified row has no spans
 * @returns {{sceneId:string, chapterId:string, start:number, end:number, words:number}[]}
 */
export function fundstellenOf(scenes, key) {
  const places = [];
  for (const scene of scenes) {
    for (const span of scene.spans) {
      if (span.rule === 'author-written' || rowOf(span).key !== key) continue;
      places.push({
        sceneId: scene.sceneId,
        chapterId: scene.chapterId,
        start: span.start,
        end: span.end,
        words: span.words,
      });
    }
  }
  return places;
}

/**
 * The ranges of one figure for the filter "Sprecher": its sure and author spans only (never another figure, never an unknown span).
 * @param {{sceneId:string, spans:object[]}[]} scenes
 * @param {string} worldId
 * @returns {[string, number, number, 'sure'|'author'][]} `[sceneId, start, end, stage]` in the order of the scenes
 */
export function figureRangesOf(scenes, worldId) {
  const ranges = [];
  for (const scene of scenes) {
    for (const span of scene.spans) {
      if (span.speakerId !== worldId || span.stage !== 'sure') continue;
      ranges.push([scene.sceneId, span.start, span.end, span.rule === AUTHOR_RULE ? 'author' : 'sure']);
    }
  }
  return ranges;
}

/**
 * The figures that the filter "Sprecher" can offer: those with a sure or author span in the scenes.
 * @param {{spans: object[]}[]} scenes
 * @returns {string[]} the figure ids, in code unit order
 */
export function figuresWithSpeech(scenes) {
  const ids = new Set();
  for (const scene of scenes)
    for (const span of scene.spans)
      if (span.stage === 'sure' && typeof span.speakerId === 'string') ids.add(span.speakerId);
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
