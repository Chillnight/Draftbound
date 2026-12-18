// The worker side of `analysis:voices` (package M3-5, definition `speaker-voices-1`): the voice profile of one to four figures, or the places
// behind one number of it. The host sends the spans of the contributions (stage `sure` or `author`, see `voice-message.mjs`); the worker
// counts what the spans hold and assigns no speaker itself. A figure with less than the minimum data (`voice-minimum.mjs`) gets no profile,
// only its numbers; a profile has the typical words, the lengths of the sentences in the speech, the forms of address du and Sie, the style
// figures and the recurring phrases. Nothing here grades: every number is a count, a rate per 1,000 words or a ratio of two rates.
//
// Answer (profile): { status, epoch, contract, seq, digest, part, scenes, figures: [{ worldId, sample: {words, contributions, scenes,
// authorWords}, enough, minimum, short, profile: null | {typical, sentences, address, indicators, phrases} }] }. Anything else than
// `current` has a `reason`: `scene-changed` (a scene is not the text of the spans; nothing is computed), `indexing` (a scene is not indexed
// yet), `budget-limited`. The style figures may say `updating` (readings of word forms are queued); the rest of the profile is there.
// The request is heavy (the queue of the session, `heavy-requests.mjs`) and yields between scenes. The worker keeps nothing.

import { describeHistogram, round3 } from '../aggregate.mjs';
import { NgramScratch } from '../ngrams.mjs';
import { DEFAULT_SLICE_WORDS, macrotaskYield } from '../slicing.mjs';
import { indicatorsOf, speakerFilterOf } from './voice-indicators.mjs';
import { voiceMinimumOf } from './voice-minimum.mjs';
import { phrasesOf } from './voice-phrases.mjs';
import { voicePlacesOf } from './voice-places.mjs';
import { rangesOfSlot, resolveVoiceScenes, sampleOf, wordsOutside } from './voice-scenes.mjs';
import { scanVoices } from './voice-scan.mjs';
import { typicalWordsOf } from './voice-typical.mjs';
import { createVoiceWordFilter } from './voice-words.mjs';

export const SPEAKER_VOICES_VERSION = 'speaker-voices-1';

/** Gives the event loop a turn after about `sliceWords` words. */
function createPace(yieldFn, sliceWords) {
  let left = sliceWords;
  return (words) => {
    left -= words;
    if (left > 0) return undefined;
    left = sliceWords;
    return yieldFn();
  };
}

/** The figures of the lengths of the sentences: how many, the median, the 90th percentile, the mean, the deviation and the longest. */
const sentenceFiguresOf = ({ total, median, p90, mean, deviation, longest }) => ({
  count: total,
  median,
  p90,
  mean,
  deviation,
  longest,
});
const perThousand = (count, words) => (words > 0 ? round3((count * 1000) / words) : null);

/**
 * @param {{sliceWords?:number, yieldFn?:()=>Promise<void>}} [options]
 * @returns {Record<string,(payload:object, context:{session:object, provider:object})=>Promise<object>>} the entry for `extraHandlers`
 */
export function createVoiceHandlers({ sliceWords = DEFAULT_SLICE_WORDS, yieldFn = macrotaskYield } = {}) {
  const head = (p) => ({
    epoch: p.epoch,
    contract: SPEAKER_VOICES_VERSION,
    seq: p.seq,
    digest: p.digest,
    part: p.part,
  });
  const unavailable = (p, resolved) => ({
    ...head(p),
    status: resolved.status === 'updating' ? 'updating' : 'unavailable',
    reason: resolved.reason,
    scenes: resolved.scenes,
  });

  async function profile(p, { session, provider }, entries) {
    const slots = p.figures.length;
    const interner = session.interner;
    const { passes, notCandidate } = createVoiceWordFilter(interner, session.sources);
    const samples = p.figures.map((_, slot) => sampleOf(entries, slot));
    const checks = samples.map(voiceMinimumOf);
    const pace = createPace(yieldFn, sliceWords);
    const scan = checks.some((check) => check.enough)
      ? await scanVoices(entries, { slots, forms: interner.size, passes, pace })
      : null;
    const scratch = new NgramScratch();
    const figures = [];
    try {
      for (let slot = 0; slot < slots; slot++) {
        const { worldId } = p.figures[slot];
        const sample = samples[slot];
        const { enough, minimum, short } = checks[slot];
        if (!enough) {
          figures.push({ worldId, sample, enough, minimum, short, profile: null });
          continue;
        }
        const own = scan.slots[slot];
        const sentences = describeHistogram(own.histogram);
        const ranges = rangesOfSlot(entries, slot);
        const scope = {
          kind: 'scene',
          ids: entries.filter((e) => e.spans.some((s) => s.slot === slot)).map((e) => e.view.sceneId),
        };
        figures.push({
          worldId,
          sample,
          enough,
          minimum,
          short,
          profile: {
            typical: typicalWordsOf(own, scan.all, {
              figureWords: sample.words,
              restWords: wordsOutside(entries, slot),
              form: (id) => interner.get(id),
            }),
            sentences: sentences === null ? null : sentenceFiguresOf(sentences),
            address: {
              du: own.du,
              sie: own.sie,
              duPerThousand: perThousand(own.du, sample.words),
              siePerThousand: perThousand(own.sie, sample.words),
            },
            indicators: await indicatorsOf(provider, {
              epoch: p.epoch,
              language: session.languageCode,
              scope,
              filters: speakerFilterOf(worldId, ranges),
            }),
            phrases: await phrasesOf(entries, ranges, { interner, notCandidate, scratch, sliceWords, yieldFn }),
          },
        });
      }
    } finally {
      scratch.release();
    }
    return { ...head(p), status: 'current', scenes: { used: entries.length }, figures };
  }

  return {
    'analysis:voices': async (p, context) => {
      const resolved = resolveVoiceScenes(context.session, p.scenes);
      if (resolved.status !== 'current') return unavailable(p, resolved);
      if (p.part === 'profile') return profile(p, context, resolved.entries);
      const { session, provider } = context;
      const found = await voicePlacesOf(p.places, resolved.entries, {
        interner: session.interner,
        passes: createVoiceWordFilter(session.interner, session.sources).passes,
        provider,
        epoch: p.epoch,
        language: session.languageCode,
      });
      return { ...head(p), kind: p.places.kind, ...found };
    },
  };
}
