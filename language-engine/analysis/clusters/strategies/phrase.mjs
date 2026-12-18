// Frequent word group (EX-W02, EX-S05). `phrase-2`.
//
// Groups of two to four words (the author's setting `minNgram` to `maxNgram`, at most five) that stand at least eight
// times in the scope (the larger of 8 and the minimum count of the author). The groups come from the word indexes, like
// the word group list: punctuation, sentence, paragraph, scene and the change between speech and narration end a group,
// so no group is created or doubled by a piece boundary.
//
// The list is made editorial by three general rules (no word list besides the closed classes of function words):
//   1. the first and the last word are content words of at least six letters (no function word, no word of the project);
//   2. a group that lies inside a longer reported group with the same number of places is dropped;
//   3. the counts are those of the places left after the decisions of the author.
// Thresholds (counts per 10,000 words, author text / dev novels): five letters and three places gave 46.4 / 20.6 clusters,
// six letters and eight places 3.0 / 0.9. A group that returns eight times is a refrain or a motif, which is what the
// author wants to know about; fewer places are ordinary repetition of names and places.
// One length per run (the tables are the largest of the engine): the lengths run one after the other.

import { FLAG } from '../../token-index.mjs';

export const PHRASE_VERSION = 'phrase-2';
export const PHRASE_MIN_LENGTH = 6;
export const PHRASE_MIN_COUNT = 8;

/** 53-bit fingerprint of the form ids of a group; a pre-filter only, the exact tuple decides. */
function tupleHash(ids, last, n) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let k = last - n + 1; k <= last; k++) {
    const value = ids[k];
    h1 = Math.imul(h1 ^ value, 0x01000193);
    h2 = Math.imul(h2 ^ (value + k - last), 0x27d4eb2d);
    h2 ^= h2 >>> 15;
  }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 2097151);
}

/**
 * The groups of one length, as exact lists of places. Two passes: the first counts fingerprints of the groups that pass
 * the edge rule, the second keeps the places of fingerprints that reached the minimum and counts by the exact tuple.
 */
async function collectLength(ctx, n, need, minLength) {
  const { words, inScope, interner } = ctx;
  const edge = (view, i) => words.isContent(view, i, minLength);
  const eachGram = (onGram) => {
    const walk = ctx.newWalk();
    let run = 0;
    let lastView = -1;
    return (budget) => {
      const done = walk.step(budget, (view, v, i) => {
        if (v !== lastView) {
          lastView = v;
          run = 0;
        }
        if (!inScope(view, i)) {
          run = 0;
          return;
        }
        run = run === 0 || view.index.flags[i] & FLAG.BREAK_BEFORE ? 1 : run + 1;
        if (run >= n && edge(view, i) && edge(view, i - n + 1)) onGram(view, v, i);
      });
      return { done, value: true };
    };
  };
  const counts = new Map();
  await ctx.sliced(
    eachGram((view, _v, i) => {
      const hash = tupleHash(view.index.formId, i, n);
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
    })
  );
  const exact = new Map();
  await ctx.sliced(
    eachGram((view, v, i) => {
      const ids = view.index.formId;
      if ((counts.get(tupleHash(ids, i, n)) ?? 0) < need) return;
      let key = ids[i - n + 1];
      for (let k = i - n + 2; k <= i; k++) key += `,${ids[k]}`;
      const hit = { v, a: i - n + 1, b: i, s: view.index.sentence[i - n + 1] };
      const entry = exact.get(key);
      if (entry) entry.hits.push(hit);
      else exact.set(key, { ids: Array.from({ length: n }, (_, k) => ids[i - n + 1 + k]), hits: [hit] });
    })
  );
  const found = new Map();
  for (const { ids, hits } of exact.values()) {
    if (hits.length < need) continue;
    found.set(ids.map((id) => interner.get(id)).join(' '), hits);
  }
  return found;
}

const wordsOf = (key) => key.split(' ');

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The thresholds are parameters so that the measurement tool can sweep them; the engine uses the defaults. */
export function createPhraseStrategy({
  minLength: floorLength = PHRASE_MIN_LENGTH,
  minCount: floorCount = PHRASE_MIN_COUNT,
} = {}) {
  return {
    kind: 'phrase',
    definitionVersion: PHRASE_VERSION,
    confidenceKind: 'count',

    applicable(ctx) {
      return ctx.language === 'en' ? { ok: false, reason: 'language' } : { ok: true };
    },

    async collect(ctx) {
      const need = Math.max(floorCount, ctx.settings.minCount);
      const minLength = Math.max(floorLength, ctx.minLength);
      const found = new Map();
      for (let n = ctx.settings.minNgram; n <= ctx.settings.maxNgram; n++) {
        for (const [key, hits] of await collectLength(ctx, n, need, minLength)) found.set(key, hits);
      }
      return found;
    },

    evaluate(_key, hits, ctx) {
      return hits.length >= Math.max(floorCount, ctx.settings.minCount) ? { members: hits } : null;
    },

    /**
     * Drops every group that lies inside a longer group with the same number of places (rule 2). All places of the shorter
     * group are then places of the longer one, so nothing is lost and the list does not show a phrase twice.
     * @param {{key:string, members:object[]}[]} records
     */
    refine(records) {
      const inside = new Map();
      for (const { key, members } of records) {
        const parts = wordsOf(key);
        for (let length = 2; length < parts.length; length++) {
          for (let from = 0; from + length <= parts.length; from++) {
            const sub = parts.slice(from, from + length).join(' ');
            const counts = inside.get(sub);
            if (counts) counts.add(members.length);
            else inside.set(sub, new Set([members.length]));
          }
        }
      }
      return records.filter(({ key, members }) => !inside.get(key)?.has(members.length));
    },
  };
}

export const phraseStrategy = createPhraseStrategy();
