// Same sentence start in a row (EX-W02). `sentence-start-1`.
//
// Narration sentences of one scene that follow each other and begin with the same word form. A run of at least three
// sentences is reported (the larger of 3 and the minimum count of the author); when the shared first word is a function
// word ("Er", "Sie", "Und"), one more is needed, because such starts are natural in plain narration. Sentences that
// begin in speech or in text of unknown state, and sentences that begin with a number or a sign ("3 Uhr", list items), do
// not count and break a run. All sentences of the scene are known to the
// engine, so the rule is not limited to a neighbouring sentence (the kernel rule OG-DE-STIL-0027 has its
// three-sentence variant switched off for exactly that reason, see ABNAHME-M0). Members: the first word of every
// sentence of a run.

import { FLAG } from '../../token-index.mjs';
import { FUNCTION_WORDS_DE } from '../../function-words.mjs';

export const SENTENCE_START_VERSION = 'sentence-start-1';
export const SENTENCE_START_RUN = 3;

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The run lengths are parameters so that the measurement tool can sweep them; the engine uses the defaults. */
export function createSentenceStartStrategy({
  contentRun = SENTENCE_START_RUN,
  functionRun = SENTENCE_START_RUN + 1,
} = {}) {
  return {
    kind: 'sentenceStart',
    definitionVersion: SENTENCE_START_VERSION,
    confidenceKind: 'count',

    applicable(ctx) {
      if (ctx.language === 'en') return { ok: false, reason: 'language' };
      if (ctx.filters.dialog === 'speech') return { ok: false, reason: 'speech-filter' };
      return { ok: true };
    },

    async collect(ctx) {
      const { views, interner, inScope, words } = ctx;
      const found = new Map();
      let v = 0;
      await ctx.sliced((budget) => {
        let spent = 0;
        while (v < views.length && spent < budget) {
          const view = views[v];
          const { index } = view;
          spent += index.count + 1;
          const starts = index.sentenceStarts;
          const forms = new Uint32Array(starts.length);
          for (let k = 0; k < starts.length; k++) {
            const a = starts[k];
            if (
              (index.flags[a] & FLAG.SPEECH_MASK) === FLAG.SPEECH_NARRATION &&
              inScope(view, a) &&
              words.hasLetter(index.formId[a])
            ) {
              forms[k] = index.formId[a];
            }
          }
          for (let k = 0; k < starts.length; k++) {
            const neighbour =
              (k > 0 && forms[k - 1] === forms[k]) || (k + 1 < forms.length && forms[k + 1] === forms[k]);
            if (forms[k] === 0 || !neighbour) continue;
            const a = starts[k];
            const key = interner.get(forms[k]);
            const hit = { v, a, b: a, s: index.sentence[a] };
            const hits = found.get(key);
            if (hits) hits.push(hit);
            else found.set(key, [hit]);
          }
          v++;
        }
        return { done: v >= views.length, value: true };
      });
      return found;
    },

    evaluate(key, hits, ctx) {
      const base = Math.max(contentRun, ctx.settings.minCount);
      const need = FUNCTION_WORDS_DE.has(key) ? Math.max(functionRun, base) : base;
      const members = [];
      let density = 0;
      for (let from = 0; from < hits.length; ) {
        let to = from + 1;
        while (to < hits.length && hits[to].v === hits[to - 1].v && hits[to].s === hits[to - 1].s + 1) to++;
        if (to - from >= need) {
          for (let k = from; k < to; k++) members.push(hits[k]);
          density = Math.max(density, to - from);
        }
        from = to;
      }
      return members.length > 0 ? { members, density } : null;
    },
  };
}

export const sentenceStartStrategy = createSentenceStartStrategy();
