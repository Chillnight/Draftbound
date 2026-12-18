// Orthos suggester, fixed behaviour of the W6 follow-up: single s → ß in DE and AT (SINGLE_SHARP_COST), the umlaut guard
// before the inflected key in the ranking, and the single-s variant cap. Fixture tests use a small dictionary; artifact
// tests read the candidate artifact (read only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDafsa } from './helpers/orthos-dafsa-build.mjs';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';
import { createSuggester, SINGLE_SHARP_COST, SINGLE_SHARP_VARIANT_CAP } from '../language-engine/orthos/suggest.mjs';
import { set as setBit, validForm, regionIndex, REGIONS, STANDALONE, BEGIN, END } from '../language-engine/orthos/payload.mjs';

const ARTIFACT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lexicon', 'runtime', 'orthos-de');

const REGION_BIT = { D: 0, A: 1, C: 2 };
function payloadOf(spec = {}) {
  let p = 0;
  const add = (base, letters = '') => { for (const ch of letters) p = setBit(p, base, REGION_BIT[ch]); };
  add(STANDALONE, spec.std);
  add(BEGIN, spec.begin);
  add(END, spec.end);
  return p >>> 0;
}

// Fixture: entries [word, spec] (region letters D, A, C); the isValid of the engine is replaced by the dictionary lookup.
function fixture(entries) {
  const { bytes } = buildDafsa(entries.map(([word], index) => [word, index]));
  const dafsa = createDafsa(bytes);
  const payloads = new Uint32Array(entries.length);
  entries.forEach(([, spec], index) => { payloads[index] = payloadOf(spec); });
  const isValid = (w, region) => {
    const r = regionIndex(region);
    const value = dafsa.lookup(w);
    return value >= 0 && validForm(payloads[value], r, w);
  };
  const analyze = () => ({ valid: false, status: 'misspelled', form: null });
  return createSuggester({ isValid, analyze, dafsa, payloads, meta: {} });
}

// Straße (DE, AT), Strasse (CH only), and the usual DE candidates of "Strase": Strass (a letter off) and Strafe.
const SHARP = fixture([
  ['Straße', { std: 'DA' }],
  ['Strasse', { std: 'C' }],
  ['Strass', { std: 'DAC' }],
  ['Strafe', { std: 'DAC' }],
  ['Fuß', { std: 'DA' }],
]);

test('single s: DE "Strase" gives Straße first (the rewrite costs SINGLE_SHARP_COST, below the letter substitution)', () => {
  assert.equal(SINGLE_SHARP_COST, 0.5);
  assert.equal(SHARP.suggest('Strase', 'DE', { limit: 8 })[0], 'Straße');
});

test('single s: AT takes the same rewrite; CH never gets a ß form and gives Strasse first', () => {
  assert.equal(SHARP.suggest('Strase', 'AT', { limit: 8 })[0], 'Straße');
  const ch = SHARP.suggest('Strase', 'CH', { limit: 8 });
  assert.equal(ch[0], 'Strasse', ch.join(', '));
  assert.ok(ch.every(f => !f.includes('ß')), ch.join(', '));
});

test('single s: no rewrite at the word start and none inside "ss"', () => {
  const start = SHARP.suggest('Sase', 'DE', { limit: 8 });
  assert.ok(start.every(f => !f.startsWith('ß')), start.join(', '));
  const ss = SHARP.suggest('Strasse', 'DE', { limit: 8 });
  assert.ok(ss.every(f => !f.includes('ßs') && !f.includes('sß')), ss.join(', '));
});

test('single s: the variant cap is a fixed small number (6), separate from the other walk variants', () => {
  assert.equal(SINGLE_SHARP_VARIANT_CAP, 6);
});

// ---- the candidate artifact (read only) ----------------------------------------------------------------------------

const artifactBytes = new Uint8Array(readFileSync(join(ARTIFACT_DIR, 'orthos-de.dafsa')));
const artifactPayloadBytes = new Uint8Array(readFileSync(join(ARTIFACT_DIR, 'orthos-de.payloads.bin')));
const artifactMeta = JSON.parse(readFileSync(join(ARTIFACT_DIR, 'orthos-de.meta.json'), 'utf8'));
const artifactOrthos = createOrthos({ dafsaBytes: artifactBytes, payloadBytes: artifactPayloadBytes, meta: artifactMeta });
const artifactPayloads = (() => {
  const view = new DataView(artifactPayloadBytes.buffer, artifactPayloadBytes.byteOffset, artifactPayloadBytes.byteLength);
  const out = new Uint32Array(artifactPayloadBytes.byteLength / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getUint32(i * 4, true);
  return out;
})();
const artifact = createSuggester({
  isValid: (w, region) => artifactOrthos.check(w, region),
  analyze: (w, region) => artifactOrthos.analyze(w, region),
  dafsa: createDafsa(artifactBytes),
  payloads: artifactPayloads,
  meta: artifactMeta,
  regionalLinkers: [
    { stem: 'Fabrik', linkingForm: 'Fabriks', regions: ['AT'] },
    { stem: 'Raumschiff', linkingForm: 'Raumschiffs', regions: ['AT', 'CH'] },
    { stem: 'Ausnahme', linkingForm: 'Ausnahms', regions: ['AT'] },
  ],
});
const first = (word, region) => artifact.suggest(word, region, { limit: 8, budgetMs: 5000 })[0];

test('artifact: single s gives Straße, Fuß, große and heißen first in DE; Straßen too; CH unchanged', () => {
  assert.equal(first('Strase', 'DE'), 'Straße');
  assert.equal(first('Fus', 'DE'), 'Fuß');
  assert.equal(first('grose', 'DE'), 'große');
  assert.equal(first('heisen', 'DE'), 'heißen');
  assert.equal(first('Strasen', 'DE'), 'Straßen');
  assert.equal(first('Strase', 'CH'), 'Strasse');
  const ch = artifact.suggest('Strase', 'CH', { limit: 8, budgetMs: 5000 });
  assert.ok(ch.every(f => !f.includes('ß')), ch.join(', '));
});

test('artifact: the single-s variants do not displace the other walk variants (Inkassostelle, kristallografisch stay)', () => {
  // Regression of the first version: the new variants pushed the REP / MAP variant out of the cap of 12.
  assert.ok(artifact.suggest('Inskasostelvle', 'DE', { limit: 8, budgetMs: 5000 }).includes('Inkassostelle'));
  assert.ok(artifact.suggest('kristllographisch', 'DE', { limit: 8, budgetMs: 5000 }).includes('kristallografisch'));
});

test('artifact: "ort" and "ork" keep their first suggestion in every region', () => {
  assert.equal(first('ort', 'DE'), 'Ort');
  assert.equal(first('ork', 'DE'), 'Ork');
  assert.equal(first('ort', 'AT'), 'Ort');
  assert.equal(first('ork', 'CH'), 'Ork');
});

test('artifact: the umlaut guard puts the diacritic-equal form first at equal cost ("arzte" → "Ärzte")', () => {
  // "Ärzte" is a plural (inflected) at cost 1.0, like "arte" and "harzte": the guard comes before the inflected key.
  for (const region of REGIONS) assert.equal(first('arzte', region), 'Ärzte', `arzte ${region}`);
  assert.equal(first('Arzte', 'DE'), 'Ärzte');
});

test('artifact: the umlaut guard keeps "ernahren" → "ernähren" and gives "Ökologie" for "Okologie"', () => {
  assert.equal(first('ernahren', 'DE'), 'ernähren');
  assert.equal(first('Okologie', 'DE'), 'Ökologie');
});

test('artifact: the Raumschiff twin order is kept (AT linking form first, DE stem form first)', () => {
  assert.equal(first('Raumschifgkapitän', 'AT'), 'Raumschiffskapitän');
  assert.equal(first('Raumschifgkapitän', 'DE'), 'Raumschiffkapitän');
});
