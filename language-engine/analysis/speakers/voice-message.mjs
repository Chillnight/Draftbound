// The message `analysis:voices` (package M3-5, guide §4.5, R-07, EX-R07, EX-R10): the request for the voice profiles of one to four figures,
// or for the places behind one number of a profile. The message is additive: `PROTOCOL_VERSION` stays 1, every message that was valid
// stays valid; a worker of an older build answers an unknown type with `E_ANALYSIS_INVALID:type`.
//
// Request:  { epoch, seq?, part: 'profile'|'places', figures: [{worldId}], scenes: [{sceneId, contentHash, spans: [[start, end, slot, stage]]}],
//             places?: {kind, key?, from?} }
//   The host sends what the worker does not know: the spans of the contributions of the figures (it holds them from the distribution of
//   the dialogue section), each scene with the hash of the text the spans were computed from. `slot` is the index in `figures`; -1 is a
//   contribution of another figure (the rest of the speech, the reference group; profile only). `stage` is `sure` or `author`; every other
//   stage is refused here, so a guess never enters a profile. The worker assigns nothing itself.
//   Places: exactly one figure (slot 0), `kind` one of VOICE_PLACE_KINDS, `key` the form, the phrase, 'du' or 'sie', or the style figure.
// The validation is strict (unknown keys, lengths, ranges, order of the spans); the first faulty field is in the error, never any text.

import { AnalysisContractError, LIMITS, contractCheck as check } from '../contracts.mjs';
import { stableHash } from '../hash.mjs';
import { VOICE_INDICATORS, VOICE_LIMITS, VOICE_PLACE_KINDS, VOICE_STAGES } from './voice-minimum.mjs';

const SCENE_ID = /^[^\u0000-\u001f]{1,200}$/u;
const WORLD_ID = /^[\w-]{1,100}$/u;
/** Offsets are read as Int32 in the token index; a larger offset cannot be a position of a scene. */
const MAX_OFFSET = 0x7fffffff;
const WORD_KEY = /^[^\s\u0000-\u001f]{1,100}$/u;
const PHRASE_KEY = /^[^\s\u0000-\u001f]{1,100}( [^\s\u0000-\u001f]{1,100}){2,3}$/u;

const fail = (field) => {
  throw new AnalysisContractError(field);
};

function figuresOf(value) {
  const figures = check.array(value, VOICE_LIMITS.figures, 'figures').map((entry, k) => {
    check.object(entry, `figures.${k}`);
    check.keys(entry, ['worldId'], `figures.${k}`);
    return { worldId: check.string(entry.worldId, 100, `figures.${k}.worldId`, { min: 1, pattern: WORLD_ID }) };
  });
  if (figures.length === 0 || new Set(figures.map((figure) => figure.worldId)).size !== figures.length) fail('figures');
  return figures;
}

function spansOf(value, path, slots, budget) {
  check.array(value, budget.left, path);
  budget.left -= value.length;
  const spans = value.map((span, k) => {
    if (!Array.isArray(span) || span.length !== 4) fail(`${path}.${k}`);
    const [start, end, slot, stage] = span;
    check.int(start, 0, MAX_OFFSET, `${path}.${k}`);
    check.int(end, start + 1, MAX_OFFSET, `${path}.${k}`);
    check.int(slot, slots.min, slots.max, `${path}.${k}`);
    check.oneOf(stage, VOICE_STAGES, `${path}.${k}`);
    return [start, end, slot, stage];
  });
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let k = 1; k < spans.length; k++) if (spans[k][0] < spans[k - 1][1]) fail(`${path}.${k}`);
  return spans;
}

function placesOf(value, figures) {
  check.object(value, 'places');
  check.keys(value, ['kind', 'key', 'from'], 'places');
  if (figures.length !== 1) fail('figures');
  const kind = check.oneOf(value.kind, VOICE_PLACE_KINDS, 'places.kind');
  const keyed = kind !== 'spans' && kind !== 'sentences' && kind !== 'author';
  if (keyed !== (value.key !== undefined)) fail('places.key');
  let key;
  if (keyed) {
    if (kind === 'address') check.oneOf(value.key, ['du', 'sie'], 'places.key');
    else if (kind === 'indicator') check.oneOf(value.key, VOICE_INDICATORS, 'places.key');
    else check.string(value.key, 500, 'places.key', { min: 1, pattern: kind === 'phrase' ? PHRASE_KEY : WORD_KEY });
    key = value.key;
  }
  const from = value.from === undefined ? 0 : check.int(value.from, 0, VOICE_LIMITS.reachable, 'places.from');
  return { kind, ...(key === undefined ? {} : { key }), from };
}

/**
 * @param {object} p the payload
 * @returns {{epoch:number, seq:number, part:'profile'|'places', figures:{worldId:string}[], scenes:{sceneId:string, contentHash:string,
 *   spans:[number, number, number, string][]}[], places?:{kind:string, key?:string, from:number}, digest:string}}
 */
export function validateVoicesMessage(p) {
  check.keys(p, ['epoch', 'seq', 'part', 'figures', 'scenes', 'places'], 'payload');
  const part = check.oneOf(p.part, ['profile', 'places'], 'part');
  const figures = figuresOf(p.figures);
  const places = part === 'places' ? placesOf(p.places, figures) : p.places === undefined ? undefined : fail('places');
  const slots = part === 'places' ? { min: 0, max: 0 } : { min: -1, max: figures.length - 1 };
  const budget = { left: part === 'places' ? VOICE_LIMITS.placeSpans : VOICE_LIMITS.profileSpans };
  const seen = new Set();
  const scenes = check.array(p.scenes, LIMITS.sceneIds, 'scenes').map((scene, k) => {
    check.object(scene, `scenes.${k}`);
    check.keys(scene, ['sceneId', 'contentHash', 'spans'], `scenes.${k}`);
    const sceneId = check.string(scene.sceneId, 200, `scenes.${k}.sceneId`, { min: 1, pattern: SCENE_ID });
    if (seen.has(sceneId)) fail(`scenes.${k}.sceneId`);
    seen.add(sceneId);
    return {
      sceneId,
      contentHash: check.string(scene.contentHash, 100, `scenes.${k}.contentHash`, { min: 1 }),
      spans: spansOf(scene.spans, `scenes.${k}.spans`, slots, budget),
    };
  });
  scenes.sort((a, b) => (a.sceneId < b.sceneId ? -1 : a.sceneId > b.sceneId ? 1 : 0));
  return {
    epoch: check.int(p.epoch, 1, Number.MAX_SAFE_INTEGER, 'epoch'),
    seq: p.seq === undefined ? 0 : check.int(p.seq, 0, Number.MAX_SAFE_INTEGER, 'seq'),
    part,
    figures,
    scenes,
    ...(places === undefined ? {} : { places }),
    digest: stableHash([part, figures, scenes, places ?? null]),
  };
}
