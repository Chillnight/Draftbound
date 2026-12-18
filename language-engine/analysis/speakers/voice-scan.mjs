// One pass over the words of the spans (package M3-5): per figure the counts of the word forms (typical words), the lengths of the
// sentences in its speech (a sentence counts the words of the figure in it, no dialogue tag), and the forms of address du and Sie (rule of
// A-1, `addressFormAt`). The rest of the speech (every span of another figure) is counted per form too, as the reference group.
//
// A word belongs to a span when its start lies in the span (the rule of the distribution), so the words of a figure here are the words
// of its row there. The pass reads the token index only: no column is added, no text is kept. It yields between scenes (`pace`), so the
// light requests of the lane are not held back. Pure apart from the yield; the same entries give the same tables in any order of the spans.

import { addressFormAt } from '../findings/address-switch.mjs';

/**
 * @param {import('./voice-scenes.mjs').VoiceEntry[]} entries
 * @param {{slots:number, forms:number, passes:(view:object, i:number)=>boolean, pace:(words:number)=>Promise<void>|undefined}} options
 *   forms: the size of the form table (ids below it); passes: false for a word that is no candidate (function word, word of the project)
 */
export async function scanVoices(entries, { slots, forms, passes, pace }) {
  const slotList = Array.from({ length: slots }, () => ({
    counts: new Uint32Array(forms),
    scenes: new Uint32Array(forms),
    lastEntry: new Int32Array(forms).fill(-1),
    histogram: new Map(),
    du: 0,
    sie: 0,
  }));
  const all = new Uint32Array(forms);
  for (let e = 0; e < entries.length; e++) {
    const { view, spans } = entries[e];
    const { index, text } = view;
    const runs = Array.from({ length: slots }, () => ({ sentence: -1, words: 0 }));
    const flush = (slot) => {
      const run = runs[slot];
      if (run.words > 0) slotList[slot].histogram.set(run.words, (slotList[slot].histogram.get(run.words) ?? 0) + 1);
      run.words = 0;
      run.sentence = -1;
    };
    for (const span of spans) {
      const { slot } = span;
      for (let i = span.first; i < span.stop; i++) {
        if (passes(view, i)) {
          const id = index.formId[i];
          all[id]++;
          if (slot >= 0) {
            const own = slotList[slot];
            own.counts[id]++;
            if (own.lastEntry[id] !== e) {
              own.lastEntry[id] = e;
              own.scenes[id]++;
            }
          }
        }
        if (slot < 0) continue;
        const run = runs[slot];
        if (run.sentence !== index.sentence[i]) {
          flush(slot);
          run.sentence = index.sentence[i];
        }
        run.words++;
        const form = addressFormAt(text, index, i, i === span.first);
        if (form !== null) slotList[slot][form.family]++;
      }
    }
    for (let slot = 0; slot < slots; slot++) flush(slot);
    await pace(index.count);
  }
  return { slots: slotList, all };
}
