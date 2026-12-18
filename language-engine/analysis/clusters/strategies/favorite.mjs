// Favourite words: a content word that one chapter uses far more often than the rest of the project (EX-W02,
// guide 04 section 7 "Projektvergleich"). `favorite-2`. A heuristic: the comparison is between chapters of one manuscript, there
// is no reference frequency of the language.
//
// Per content word (at least seven letters, no function word, no word of the project) and per chapter: the rate of the word
// per word of the chapter against its rate in all other chapters. A chapter is reported when
//   - the word stands at least five times in it (the larger of 5 and the minimum count of the author),
//   - its rate is at least five times the rate in the other chapters,
//   - the word stands at least three times in the other chapters, and
//   - the word occurs in at least three chapters (a word that belongs to one episode only is a topic, not a habit).
// Thresholds (clusters per 10,000 words, author text / dev novels): six letters and a factor of three gave 11.0 / 14.8,
// seven letters and a factor of five 1.7 / 4.1.
// Members: all places of the word in the reported chapters. Density: the highest rate of a reported chapter per 1,000
// words. Only for the scope "project" with at least three chapters: the comparison needs the other chapters.

export const FAVORITE_VERSION = 'favorite-2';
export const FAVORITE_MIN_LENGTH = 7;
export const FAVORITE_MIN_IN_CHAPTER = 5;
export const FAVORITE_MIN_ELSEWHERE = 3;
export const FAVORITE_RATIO = 5;
export const FAVORITE_MIN_CHAPTERS = 3;

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The thresholds are parameters so that the measurement tool can sweep them; the engine uses the defaults. */
export function createFavoriteStrategy({
  minLength: floorLength = FAVORITE_MIN_LENGTH,
  minInChapter: floorInChapter = FAVORITE_MIN_IN_CHAPTER,
  minElsewhere = FAVORITE_MIN_ELSEWHERE,
  ratio = FAVORITE_RATIO,
} = {}) {
  return {
    kind: 'favorite',
    definitionVersion: FAVORITE_VERSION,
    confidenceKind: 'heuristic',

    applicable(ctx) {
      if (ctx.language === 'en') return { ok: false, reason: 'language' };
      if (ctx.scopeKind !== 'project') return { ok: false, reason: 'scope' };
      if (ctx.chapters.count < FAVORITE_MIN_CHAPTERS) return { ok: false, reason: 'chapters' };
      return { ok: true };
    },

    async collect(ctx) {
      const minLength = Math.max(floorLength, ctx.minLength);
      const { words, grouping, inScope } = ctx;
      const need = floorInChapter + minElsewhere;
      const isHit = (view, i) => inScope(view, i) && words.isContent(view, i, minLength);
      const counts = new Map();
      let walk = ctx.newWalk();
      await ctx.sliced((budget) => {
        const done = walk.step(budget, (view, _v, i) => {
          if (!isHit(view, i)) return;
          const id = grouping.id(view, i);
          counts.set(id, (counts.get(id) ?? 0) + 1);
        });
        return { done, value: true };
      });
      const found = new Map();
      walk = ctx.newWalk();
      await ctx.sliced((budget) => {
        const done = walk.step(budget, (view, v, i) => {
          if (!isHit(view, i)) return;
          const id = grouping.id(view, i);
          if ((counts.get(id) ?? 0) < need) return;
          const label = grouping.label(id);
          const hit = { v, a: i, b: i, s: view.index.sentence[i] };
          const hits = found.get(label);
          if (hits) hits.push(hit);
          else found.set(label, [hit]);
        });
        return { done, value: true };
      });
      return found;
    },

    evaluate(_key, hits, ctx) {
      const { chapterOf, words: chapterWords, count: chapterCount } = ctx.chapters;
      const perChapter = new Array(chapterCount).fill(0);
      for (const hit of hits) perChapter[chapterOf[hit.v]]++;
      if (perChapter.filter((n) => n > 0).length < FAVORITE_MIN_CHAPTERS) return null;
      const total = hits.length;
      const totalWords = chapterWords.reduce((sum, n) => sum + n, 0);
      const minInChapter = Math.max(floorInChapter, ctx.settings.minCount);
      const flagged = new Set();
      let density = 0;
      for (let c = 0; c < chapterCount; c++) {
        const here = perChapter[c];
        const elsewhere = total - here;
        const otherWords = totalWords - chapterWords[c];
        if (here < minInChapter || elsewhere < minElsewhere || chapterWords[c] === 0 || otherWords === 0) continue;
        if (here / chapterWords[c] < (ratio * elsewhere) / otherWords) continue;
        flagged.add(c);
        density = Math.max(density, Math.round((here * 1_000_000) / chapterWords[c]) / 1000);
      }
      if (flagged.size === 0) return null;
      const members = hits.filter((hit) => flagged.has(chapterOf[hit.v]));
      return { members, density };
    },
  };
}

export const favoriteStrategy = createFavoriteStrategy();
