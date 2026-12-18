// Immediate doubling: the same word twice in a row, separated by plain spaces only ("und und"). `immediate-1`.
//
// Precision before recall. A pair is not reported when the second word can have another function than the first:
//   - case homographs of articles, relative and demonstrative pronouns and of personal pronouns ("Sie sie", "die die",
//     "dass das das Haus"; the function of each word cannot be decided without a reading, guide 04 section 7, false alarm ORTHO-0017);
//   - reduplication of the closed classes of answer and degree particles and interjections ("ja ja", "sehr sehr");
//   - a capitalised second word, or a capitalised first word that is not a function word at the start of a sentence
//     ("Spinnen spinnen", "Duran Duran", "ein langes Leben leben"): a noun and a verb, or a name. Only a function word
//     may differ in case ("Und und", "Mich mich"): it is no noun;
//   - single letters and words without a letter.
// A run of three or more ("und und und") is one place that spans the whole run.

import { FLAG } from '../../token-index.mjs';

export const IMMEDIATE_VERSION = 'immediate-1';

const words = (list) => new Set(list.split(' '));
/** Articles, relative and demonstrative pronouns, and the personal pronouns whose case forms are equal. */
export const CASE_HOMOGRAPHS = words('der die das den dem des dessen deren denen sie ihr');
/** Answer and degree particles and interjections (closed classes) that German doubles on purpose. */
export const REDUPLICATION_PARTICLES = words(
  'ja nein doch nicht sehr ganz so wohl schon ach oh ah ha hm hmm na eh uh pst'
);

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
export const immediateStrategy = {
  kind: 'immediate',
  definitionVersion: IMMEDIATE_VERSION,
  confidenceKind: 'heuristic',

  async collect(ctx) {
    const { interner, inScope } = ctx;
    const found = new Map();
    let pending = null;
    const flush = () => {
      if (!pending) return;
      const key = interner.get(pending.formId);
      const hits = found.get(key);
      const hit = { v: pending.v, a: pending.a, b: pending.b, s: pending.s };
      if (hits) hits.push(hit);
      else found.set(key, [hit]);
      pending = null;
    };
    const walk = ctx.newWalk();
    await ctx.sliced((budget) => {
      const done = walk.step(budget, (view, v, i) => {
        if (i === 0) return;
        const { index } = view;
        const formId = index.formId[i];
        if (formId !== index.formId[i - 1] || index.flags[i] & FLAG.BREAK_BEFORE) return;
        if ((index.flags[i] ^ index.flags[i - 1]) & FLAG.SPEECH_MASK) return;
        if (!inScope(view, i - 1) || !inScope(view, i)) return;
        const folded = interner.get(formId);
        if (CASE_HOMOGRAPHS.has(folded) || REDUPLICATION_PARTICLES.has(folded)) return;
        if (index.end[i] - index.start[i] === 1 || !ctx.words.hasLetter(formId)) return;
        if (index.flags[i] & FLAG.CAPITALIZED) return;
        const first = index.flags[i - 1];
        if (first & FLAG.CAPITALIZED && !(first & FLAG.SENTENCE_INITIAL && ctx.words.isFunctionWord(view, i - 1)))
          return;
        if (pending && pending.v === v && pending.b === i - 1 && pending.formId === formId) pending.b = i;
        else {
          flush();
          pending = { v, a: i - 1, b: i, s: index.sentence[i - 1], formId };
        }
      });
      if (done) flush();
      return { done, value: true };
    });
    return found;
  },

  evaluate(_key, hits) {
    return hits.length > 0 ? { members: hits } : null;
  },
};
