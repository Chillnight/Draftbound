// Near window: a content word that returns within a few words (EX-W02). `window-2`.
//
// A window is `settings.windowWords` consecutive words of one scene (50 to 300, default 100). A word is reported when it
// stands at least the minimum count of times in one window. The members are all places that belong to such a window;
// windows that overlap form one run. Content words only: no function words, no words of the project (names), at least
// seven letters (and at least the length set by the author). The minimum count is the larger of 4 and the setting of the
// author. Measured on the author text and the eight novels of the dev set (counts per 10,000 words): six letters gave 4.83 and
// 2.75 clusters, seven letters 3.19 and 1.64, so seven letters keep the default under 5 on the author text, like the legacy
// rule DB-FICTION-0004 (seven letters).
// Scenes are never joined: a window ends with the scene.
//
// Grouping is by word form; sure base forms group when a lemma provider exists (grouping.mjs).

export const WINDOW_VERSION = 'window-2';
export const WINDOW_MIN_LENGTH = 7;
export const WINDOW_MIN_COUNT = 4;

/**
 * Members of the dense windows over ascending word positions of one scene.
 * @param {ArrayLike<number>} positions word indexes of the occurrences, ascending
 * @param {number} windowWords @param {number} minCount
 * @returns {{indexes:number[], peak:number}} indexes into `positions` of every member; peak = most hits in one window
 */
export function denseWindows(positions, windowWords, minCount) {
  const indexes = [];
  let left = 0;
  let marked = -1;
  let peak = 0;
  for (let right = 0; right < positions.length; right++) {
    while (positions[right] - positions[left] >= windowWords) left++;
    const count = right - left + 1;
    if (count < minCount) continue;
    peak = Math.max(peak, count);
    for (let k = Math.max(left, marked + 1); k <= right; k++) indexes.push(k);
    marked = right;
  }
  return { indexes, peak };
}

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The thresholds are parameters so that the measurement tool can sweep them; the engine uses the defaults. */
export function createWindowStrategy({
  minLength: floorLength = WINDOW_MIN_LENGTH,
  minCount: floorCount = WINDOW_MIN_COUNT,
} = {}) {
  return {
    kind: 'window',
    definitionVersion: WINDOW_VERSION,
    confidenceKind: 'count',

    applicable(ctx) {
      return ctx.language === 'en' ? { ok: false, reason: 'language' } : { ok: true };
    },

    async collect(ctx) {
      const minLength = Math.max(floorLength, ctx.minLength);
      const need = Math.max(floorCount, ctx.settings.minCount);
      const { words, grouping, inScope } = ctx;
      const counts = new Map();
      const isHit = (view, i) => inScope(view, i) && words.isContent(view, i, minLength);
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
      const windowWords = ctx.settings.windowWords;
      const need = Math.max(floorCount, ctx.settings.minCount);
      const members = [];
      let density = 0;
      for (let from = 0; from < hits.length; ) {
        let to = from;
        while (to < hits.length && hits[to].v === hits[from].v) to++;
        const scene = hits.slice(from, to);
        const run = denseWindows(
          scene.map((hit) => hit.a),
          windowWords,
          need
        );
        for (const k of run.indexes) members.push(scene[k]);
        density = Math.max(density, run.peak);
        from = to;
      }
      return members.length > 0 ? { members, density, windowWords } : null;
    },
  };
}

export const windowStrategy = createWindowStrategy();
