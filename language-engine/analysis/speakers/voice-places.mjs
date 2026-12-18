// The places behind a number of a voice profile (package M3-5, EX-G02): every number leads to the places it counted. A place is
// `{sceneId, start, end}` (UTF-16 offsets, end exclusive) plus the words or the length where that is the number. The request carries the
// spans of one figure only; the places are found by the same rules as the numbers (the words of the spans, the same exclusions), in the
// order scene, start - the sentences with the longest first. A page has VOICE_LIMITS.pageSize places, the list reaches VOICE_LIMITS.reachable.
// The places of a style figure come from the places of the style board for the same figure (the same strategy and the same ranges).
// Pure apart from the calls to the provider.

import { CONTRACT_VERSION } from '../contracts.mjs';
import { addressFormAt } from '../findings/address-switch.mjs';
import { iterateGramPlaces } from '../ngrams.mjs';
import { speakerMaskOf } from './speaker-filter.mjs';
import { rangesOfSlot } from './voice-scenes.mjs';
import { speakerFilterOf } from './voice-indicators.mjs';
import { VOICE_LIMITS } from './voice-minimum.mjs';

const placeOf = (view, start, end, extra = {}) => ({ sceneId: view.sceneId, start, end, ...extra });

/** Calls `visit(view, i, isFirst)` for every word of the spans of the entries, in order. */
function eachWord(entries, visit) {
  for (const { view, spans } of entries)
    for (const span of spans) for (let i = span.first; i < span.stop; i++) visit(view, i, i === span.first);
}

/** The sentences of the figure: the words of the figure in a sentence form one place, from its first to its last word. */
function sentencePlaces(entries) {
  const places = [];
  for (const { view, spans } of entries) {
    const { index } = view;
    let run = null;
    const flush = () => {
      if (run !== null) places.push(placeOf(view, index.start[run.first], index.end[run.last], { length: run.length }));
      run = null;
    };
    for (const span of spans) {
      for (let i = span.first; i < span.stop; i++) {
        if (run !== null && run.sentence !== index.sentence[i]) flush();
        if (run === null) run = { sentence: index.sentence[i], first: i, last: i, length: 0 };
        run.last = i;
        run.length += 1;
      }
    }
    flush();
  }
  // Longest first; equal lengths keep the order of the text (the sort is stable).
  return places.sort((a, b) => b.length - a.length);
}

/**
 * @param {{kind:string, key?:string, from:number}} places the request
 * @param {import('./voice-scenes.mjs').VoiceEntry[]} entries the spans are all of slot 0
 * @param {{interner:object, passes:(view:object, i:number)=>boolean, provider:object, epoch:number, language:string}} context
 *   passes: the selection of the counted words (`voice-words.mjs`), the same as the one of the typical words
 * @returns {Promise<{status:'current', items:object[], total:number, nextFrom:number|null}|{status:string, reason?:string}>}
 */
export async function voicePlacesOf(places, entries, { interner, passes, provider, epoch, language }) {
  const { kind, key, from } = places;
  let list = [];
  if (kind === 'indicator') {
    const scope = {
      kind: 'scene',
      ids: entries.filter((entry) => entry.spans.length > 0).map((entry) => entry.view.sceneId),
    };
    const filters = speakerFilterOf('figure', rangesOfSlot(entries, 0));
    const base = { contract: CONTRACT_VERSION, epoch, requestId: 'voices', language, scope, filters };
    const counted = await provider.analyse({ ...base, features: [key], params: {} });
    if (counted.result?.status !== 'current')
      return { status: counted.result?.status ?? 'unavailable', reason: counted.result?.reason };
    const page = await provider.occurrences({
      epoch,
      revision: counted.revision,
      source: { metricId: key },
      scope,
      filters,
      limit: Math.min(VOICE_LIMITS.reachable, from + VOICE_LIMITS.pageSize),
    });
    if (page.status !== 'current') return { status: page.status, reason: page.reason };
    list = page.items.map((item) => ({ sceneId: item.sceneId, start: item.start, end: item.end }));
    const items = list.slice(from, from + VOICE_LIMITS.pageSize);
    const next = from + items.length;
    return {
      status: 'current',
      items,
      total: page.total,
      nextFrom: next < Math.min(page.total, VOICE_LIMITS.reachable) ? next : null,
    };
  }
  if (kind === 'spans' || kind === 'author') {
    // the contributions of the figure; "author": only those that the author assigned (the words of "davon zugewiesen")
    for (const { view, spans } of entries)
      for (const span of spans.filter((entry) => kind === 'spans' || entry.stage === 'author'))
        list.push(placeOf(view, span.start, span.end, { words: span.stop - span.first }));
  } else if (kind === 'words') {
    const id = interner.lookup(key);
    if (id !== 0)
      // exactly the tokens that were counted: the same selection as the typical words (a capitalised "Sie" inside a sentence is not a "sie")
      eachWord(entries, (view, i) =>
        view.index.formId[i] === id && passes(view, i)
          ? list.push(placeOf(view, view.index.start[i], view.index.end[i]))
          : 0
      );
  } else if (kind === 'address') {
    eachWord(entries, (view, i, isFirst) => {
      if (addressFormAt(view.text, view.index, i, isFirst)?.family === key)
        list.push(placeOf(view, view.index.start[i], view.index.end[i]));
    });
  } else if (kind === 'phrase') {
    const tuple = key.split(' ').map((form) => interner.lookup(form));
    if (!tuple.includes(0)) {
      const maskOf = speakerMaskOf({ ranges: rangesOfSlot(entries, 0) });
      for (const { view, first, last } of iterateGramPlaces(
        entries.map((entry) => entry.view),
        tuple,
        (v, i) => maskOf(v)[i] === 1
      ))
        list.push(placeOf(view, view.index.start[first], view.index.end[last]));
    }
  } else list = sentencePlaces(entries);
  const total = list.length;
  const reachable = Math.min(total, VOICE_LIMITS.reachable);
  const items = list.slice(from, Math.min(from + VOICE_LIMITS.pageSize, reachable));
  const next = from + items.length;
  return { status: 'current', items, total, nextFrom: next < reachable ? next : null };
}
