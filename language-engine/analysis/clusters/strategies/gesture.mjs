// Gestures: the cluster area "gestures" (package M2-G, EX-W05). `gesture-1`.
//
// A gesture is a bodily act the narrator names (a nod, a shrug, folded arms, a sigh), found through the base form of its verb and,
// for pairs, through the body part in the same clause (`gesture-lexicon.mjs`, `gesture-detect.mjs`). The area describes: how
// often a gesture stands per 1,000 words, in which scenes, and whether it stands beside speech. It makes no judgement: a gesture
// that returns often is an observation, and nothing here calls it filler.
//
// One cluster per entry of the lexicon, when the entry stands at least the minimum count of times in the scope (the larger of 3
// and the minimum count of the author). Members: all places of the entry. Density: places per 1,000 words of the scope (all words
// that are in scope, narration and dialogue together). `detail` carries what the panel shows besides: the category, the rate per
// scene (the scenes with the most places, at most GESTURE_SCENE_LIMIT) and the surrounding of the places (dialog, narration,
// unclear: only a sure assignment is named, see `gesture-detect.mjs`).
//
// The strategy needs the readings of the words (the base forms): it says `lemma-unavailable` while no bridge delivers them and
// `readings-pending` while forms are still being read, and never counts on part of the readings. It runs only when it is asked for
// by name (`CLUSTER_AREAS`), so the list of the repetitions and the places of a repetition never wait for it.

import { round3 } from '../../aggregate.mjs';
import { createReadingsHandle } from '../../style/readings-handle.mjs';
import { GESTURE_BY_KEY, GESTURE_LEXICON_VERSION } from '../gesture-lexicon.mjs';
import { GESTURE_SURROUNDINGS, createGestureLookup, detectGestures } from '../gesture-detect.mjs';

export const GESTURE_VERSION = GESTURE_LEXICON_VERSION;
export const GESTURE_MIN_COUNT = 3;
/** Scenes named in the detail of a cluster (the ones with the most places, in manuscript order among equals). */
export const GESTURE_SCENE_LIMIT = 50;

/** Words in scope per scene view, once per run. */
const sceneWords = new WeakMap();
function wordsPerView(ctx) {
  let counts = sceneWords.get(ctx);
  if (!counts) {
    counts = ctx.views.map((view) => {
      let words = 0;
      for (let i = 0; i < view.index.count; i++) if (ctx.inScope(view, i)) words++;
      return words;
    });
    sceneWords.set(ctx, counts);
  }
  return counts;
}

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The minimum count is a parameter so that the measurement tool can sweep it; the engine uses the default. */
export function createGestureStrategy({ minCount: floorCount = GESTURE_MIN_COUNT } = {}) {
  return {
    kind: 'gesture',
    definitionVersion: GESTURE_VERSION,
    confidenceKind: 'heuristic',
    findingKind: 'descriptive_statistic',

    applicable(ctx) {
      if (ctx.language === 'en') return { ok: false, reason: 'language' };
      if (!ctx.readings?.ready) return { ok: false, reason: ctx.readings?.reason ?? 'lemma-unavailable' };
      return { ok: true };
    },

    async collect(ctx) {
      const { interner, inScope } = ctx;
      const { readings } = ctx;
      const handle = createReadingsHandle(readings.port, interner);
      const lookup = createGestureLookup({ label: readings.label });
      const env = {
        lookup,
        inScope,
        readings: handle,
        foldedOf: (view, i) => interner.get(view.index.formId[i]),
      };
      const found = new Map();
      let v = 0;
      await ctx.sliced((budget) => {
        let units = 0;
        while (v < ctx.views.length && units < budget) {
          const view = ctx.views[v];
          for (const place of detectGestures(view, env)) {
            const hit = { v, a: place.first, b: place.last, s: view.index.sentence[place.first], e: place.surrounding };
            const key = place.entry.key;
            const hits = found.get(key);
            if (hits) hits.push(hit);
            else found.set(key, [hit]);
          }
          units += view.index.count;
          v++;
        }
        return { done: v >= ctx.views.length, value: true, units };
      });
      // A word that had no reading yet was asked for (the bridge delivers it): the run does not judge on part of the readings.
      if (handle.missing > 0) return new Map();
      return found;
    },

    evaluate(key, hits, ctx) {
      const need = Math.max(floorCount, ctx.settings.minCount);
      if (hits.length < need) return null;
      const perView = wordsPerView(ctx);
      const total = perView.reduce((sum, words) => sum + words, 0);
      const counts = new Map();
      const surroundings = [0, 0, 0];
      for (const hit of hits) {
        counts.set(hit.v, (counts.get(hit.v) ?? 0) + 1);
        surroundings[hit.e]++;
      }
      const scenes = [...counts]
        .sort((x, y) => y[1] - x[1] || x[0] - y[0])
        .slice(0, GESTURE_SCENE_LIMIT)
        .map(([view, count]) => ({
          sceneId: ctx.views[view].sceneId,
          count,
          perThousand: perView[view] > 0 ? round3((count * 1000) / perView[view]) : null,
        }));
      const perThousand = total > 0 ? round3((hits.length * 1000) / total) : null;
      return {
        members: hits,
        density: perThousand ?? undefined,
        detail: {
          category: GESTURE_BY_KEY.get(key)?.category ?? null,
          perThousand,
          words: total,
          scenes,
          scenesTruncated: counts.size > scenes.length,
          surroundings: Object.fromEntries(GESTURE_SURROUNDINGS.map((name, k) => [name, surroundings[k]])),
        },
      };
    },
  };
}

export const gestureStrategy = createGestureStrategy();
