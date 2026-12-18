// Dialog tags: the verb of "…", sagte er (EX-W02). `dialog-tag-2`.
//
// A tag is a verb of saying in tag position (the closed lexical field in speech-verbs.mjs), directly followed by its subject:
//   - after speech: the first narration word after the closing mark (and a comma), a verb of saying in lower case, directly
//     followed by a subject (a personal pronoun, a determiner, or a capitalised word: a name or a noun):
//     „…“, sagte er  |  „…“, fragte Anna  |  „…“, flüsterte die Frau.
//   - before speech: the word before a colon and the opening mark, a verb of saying in lower case, after a subject:
//     Anna sagte: „…“  |  Er murmelte: „…“.
// Anything else is not counted: adverbs and conjunctions in tag position ("vielleicht er kam", "und Anna ging"), tags with
// the adverb first ("leise sagte er"), and verbs that are not verbs of saying (round 3: precision before recall).
//
// The tags of one verb are counted per scene. A verb is reported for a scene when it is used at least four times as a tag
// there (the larger of 4 and the minimum count of the author). Members: all tags of the verb in the reported scenes.
// The neutral "sagte" is not special-cased; the author can allow a word for the whole project (allowWord).

import { AFTER_SPEECH, BEFORE_SPEECH_GAP, isSubjectForm } from '../../dialog-tags.mjs';
import { FLAG } from '../../token-index.mjs';
import { SPEECH_VERB_FORMS } from '../speech-verbs.mjs';

export const DIALOG_TAG_VERSION = 'dialog-tag-2';
export const DIALOG_TAG_MIN_COUNT = 4;

/** @implements {import('../cluster-engine.mjs').ClusterStrategy} */
/** The minimum count is a parameter so that the measurement tool can sweep it; the engine uses the default. */
export function createDialogTagStrategy({ minCount: floorCount = DIALOG_TAG_MIN_COUNT } = {}) {
  return {
    kind: 'dialogTag',
    definitionVersion: DIALOG_TAG_VERSION,
    confidenceKind: 'heuristic',

    applicable(ctx) {
      return ctx.language === 'en' ? { ok: false, reason: 'language' } : { ok: true };
    },

    async collect(ctx) {
      const { grouping, inScope, interner } = ctx;
      const found = new Map();
      // The classes of subjects and the shapes of the gaps are defined in dialog-tags.mjs (shared with the alternatives).
      const isSubject = (view, j) => {
        const { index } = view;
        return isSubjectForm(interner.get(index.formId[j]), (index.flags[j] & FLAG.CAPITALIZED) !== 0);
      };
      const isSpeechVerb = (view, i) =>
        (view.index.flags[i] & FLAG.CAPITALIZED) === 0 && SPEECH_VERB_FORMS.has(interner.get(view.index.formId[i]));
      const walk = ctx.newWalk();
      await ctx.sliced((budget) => {
        const done = walk.step(budget, (view, v, i) => {
          const { index } = view;
          if (!inScope(view, i) || (index.flags[i] & FLAG.SPEECH_MASK) !== FLAG.SPEECH_NARRATION) return;
          if (!isSpeechVerb(view, i)) return;
          const next = i + 1;
          let tagged = false;
          if (
            i > 0 &&
            (index.flags[i - 1] & FLAG.SPEECH_MASK) === FLAG.SPEECH_SPEECH &&
            index.sentence[i - 1] === index.sentence[i]
          ) {
            const gap = view.text.slice(index.end[i - 1], index.start[i]);
            tagged =
              AFTER_SPEECH.test(gap) &&
              next < index.count &&
              index.sentence[next] === index.sentence[i] &&
              (index.flags[next] & FLAG.BREAK_BEFORE) === 0 &&
              isSubject(view, next);
          }
          if (!tagged && next < index.count && (index.flags[next] & FLAG.SPEECH_MASK) === FLAG.SPEECH_SPEECH) {
            tagged =
              (index.flags[next] & FLAG.SENTENCE_INITIAL) !== 0 &&
              BEFORE_SPEECH_GAP.test(view.text.slice(index.end[i], index.start[next])) &&
              i > 0 &&
              (index.flags[i] & FLAG.BREAK_BEFORE) === 0 &&
              isSubject(view, i - 1);
          }
          if (!tagged) return;
          const label = grouping.label(grouping.id(view, i));
          const hit = { v, a: i, b: i, s: index.sentence[i] };
          const hits = found.get(label);
          if (hits) hits.push(hit);
          else found.set(label, [hit]);
        });
        return { done, value: true };
      });
      return found;
    },

    evaluate(_key, hits, ctx) {
      const need = Math.max(floorCount, ctx.settings.minCount);
      const members = [];
      let density = 0;
      for (let from = 0; from < hits.length; ) {
        let to = from;
        while (to < hits.length && hits[to].v === hits[from].v) to++;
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

export const dialogTagStrategy = createDialogTagStrategy();
