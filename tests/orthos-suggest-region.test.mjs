// Regional twins (regionalLinkers, step 6b) of the Orthos suggester, and the ß/ss and ort/ork checks on the artifact.
// Fixture tests use a small dictionary (built in memory with the test-only DAFSA builder) and explicit validity sets per
// region for the compounds. The artifact tests read the candidate artifact (read only).
// Run: node --test reviews/RS/work/tests/orthos-suggest-region.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDafsa } from './helpers/orthos-dafsa-build.mjs';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';
import { createSuggester } from '../language-engine/orthos/suggest.mjs';
import {
  set as setBit, setOfficial, validForm, regionIndex, REGIONS,
  STANDALONE, BEGIN, END,
} from '../language-engine/orthos/payload.mjs';

// As in tools/speller/data/regional-linkers.json: regions = where the linking form is the usual one.
const LINKERS = [
  { stem: 'Fabrik', linkingForm: 'Fabriks', regions: ['AT'] },
  { stem: 'Raumschiff', linkingForm: 'Raumschiffs', regions: ['AT', 'CH'] },
  { stem: 'Ausnahme', linkingForm: 'Ausnahms', regions: ['AT'] },
];
const LINKERS_NO_REGIONS = LINKERS.map(({ stem, linkingForm }) => ({ stem, linkingForm }));
const ARTIFACT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lexicon', 'runtime', 'orthos-de');

// Region letters: D = DE, A = AT, C = CH; `official` sets the OFFICIAL bit (valid in all regions except the Swiss ß rule).
const REGION_BIT = { D: 0, A: 1, C: 2 };
function payloadOf(spec = {}) {
  let p = 0;
  const add = (base, letters = '') => { for (const ch of letters) p = setBit(p, base, REGION_BIT[ch]); };
  add(STANDALONE, spec.std);
  add(BEGIN, spec.begin);
  add(END, spec.end);
  if (spec.official) p = setOfficial(p);
  return p >>> 0;
}

// Fixture: a dictionary (entries [word, spec]) and explicit compound validity per region ({ DE: [...], AT: [...], CH: [...] }).
function fixture({ entries, compounds = {}, knownMisspellings = {} }) {
  const { bytes } = buildDafsa(entries.map(([word], index) => [word, index]));
  const dafsa = createDafsa(bytes);
  const payloads = new Uint32Array(entries.length);
  entries.forEach(([, spec], index) => { payloads[index] = payloadOf(spec); });
  const sets = Object.fromEntries(REGIONS.map(code => [code, new Set(compounds[code] ?? [])]));
  const isValid = (w, region) => {
    const r = regionIndex(region);
    if (sets[REGIONS[r]].has(w)) return true;
    const value = dafsa.lookup(w);
    return value >= 0 && validForm(payloads[value], r, w);
  };
  const analyze = (w) => (Object.prototype.hasOwnProperty.call(knownMisspellings, w)
    ? { valid: false, status: 'known_misspelling', form: knownMisspellings[w] }
    : { valid: false, status: 'misspelled', form: null });
  const make = (options = {}) => createSuggester({
    isValid, analyze, dafsa, payloads, meta: {}, ...options,
  });
  return { make, isValid };
}

// Common dictionary: nouns that the compound steps use, and the ß / ss pair (Straße: DE and AT; Strasse: CH only).
const ENTRIES = [
  ['Fabrik', { std: 'DAC', begin: 'DAC' }],
  ['gelände', { std: 'DAC', end: 'DAC' }],
  ['Raumschiff', { std: 'DAC', begin: 'DAC' }],
  ['kapitän', { std: 'DAC', end: 'DAC' }],
  ['Straße', { std: 'DA' }],
  ['Strasse', { std: 'C' }],
  ['Jänner', { std: 'A' }],
  ['Jahr', { std: 'DAC' }],
];

// Both Raumschiffkapitän and Raumschiffskapitän are valid in every region (base compounding, coordinator correction 2026-10-11).
const RAUMSCHIFF = {
  DE: ['Raumschiffkapitän', 'Raumschiffskapitän'],
  AT: ['Raumschiffkapitän', 'Raumschiffskapitän'],
  CH: ['Raumschiffkapitän', 'Raumschiffskapitän'],
};
const FABRIK = {
  DE: ['Fabrikgelände'],
  AT: ['Fabrikgelände', 'Fabriksgelände'],
  CH: ['Fabrikgelände'],
};

const raumschiff = fixture({ entries: ENTRIES, compounds: RAUMSCHIFF });
const fabrik = fixture({ entries: ENTRIES, compounds: FABRIK });
const LINKS = LINKERS.filter(entry => entry.stem !== 'Ausnahme');
const suggestA = raumschiff.make();
const suggestB0 = raumschiff.make({ regionalLinkers: LINKS });

// ---- twins (B0) ----------------------------------------------------------------------------------------------------

test('B0 Raumschifgkapitän in DE: Raumschiffkapitän first, the Austrian linking form second', () => {
  const out = suggestB0.suggest('Raumschifgkapitän', 'DE', { limit: 8 });
  assert.equal(out[0], 'Raumschiffkapitän', out.join(', '));
  assert.equal(out[1], 'Raumschiffskapitän', out.join(', '));
});

test('B0 Raumschifgkapitän in AT: Raumschiffskapitän first, Raumschiffkapitän second', () => {
  const out = suggestB0.suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  assert.equal(out[0], 'Raumschiffskapitän', out.join(', '));
  assert.equal(out[1], 'Raumschiffkapitän', out.join(', '));
});

test('B0 Raumschifgkapitän in CH: Raumschiffskapitän first (CH is a linking-form region), Raumschiffkapitän second', () => {
  const out = suggestB0.suggest('Raumschifgkapitän', 'CH', { limit: 8 });
  assert.equal(out[0], 'Raumschiffskapitän', out.join(', '));
  assert.equal(out[1], 'Raumschiffkapitän', out.join(', '));
});

test('B0 without regions in the entry: the order follows validity (both valid everywhere keeps the ranked order)', () => {
  const noRegions = raumschiff.make({ regionalLinkers: LINKERS_NO_REGIONS });
  const ranked = suggestA.suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  const out = noRegions.suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  assert.equal(new Set(out).size, out.length, out.join(', '));
  assert.ok(out.includes('Raumschiffskapitän') && out.includes('Raumschiffkapitän'), out.join(', '));
  assert.equal(out[0], ranked[0], `${out.join(', ')} | A: ${ranked.join(', ')}`);
});

test('B0 without regions: the twin valid only in AT goes first in AT and second in DE (validity rule)', () => {
  const at = fabrik.make({ regionalLinkers: LINKERS_NO_REGIONS }).suggest('Fabrigelände', 'AT', { limit: 8 });
  const de = fabrik.make({ regionalLinkers: LINKERS_NO_REGIONS }).suggest('Fabrigelände', 'DE', { limit: 8 });
  assert.equal(at[0], 'Fabriksgelände', at.join(', '));
  assert.equal(de[0], 'Fabrikgelände', de.join(', '));
});

test('regionalLinkers regions are validated when given', () => {
  const base = { isValid: () => false, analyze: () => ({}), dafsa: createDafsa(buildDafsa([['a', 0]]).bytes), payloads: new Uint32Array([0]) };
  assert.throws(() => createSuggester({ ...base, regionalLinkers: [{ stem: 'Fabrik', linkingForm: 'Fabriks', regions: ['AT', 'XX'] }] }), TypeError);
  assert.throws(() => createSuggester({ ...base, regionalLinkers: [{ stem: 'Fabrik', linkingForm: 'Fabriks', regions: 'AT' }] }), TypeError);
  assert.doesNotThrow(() => createSuggester({ ...base, regionalLinkers: LINKERS }));
});

test('B0 without a twin in the list the output equals variant A (Raumschifgkapitän with the twin invalid everywhere)', () => {
  const none = fixture({ entries: ENTRIES, compounds: { DE: ['Raumschiffkapitän'], AT: ['Raumschiffkapitän'], CH: ['Raumschiffkapitän'] } });
  const a = none.make().suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  const b0 = none.make({ regionalLinkers: LINKS }).suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  assert.deepEqual(b0, a);
  assert.ok(!b0.includes('Raumschiffskapitän'));
});

test('B0 Fabrigelände: DE puts Fabrikgelände first, AT puts the Austrian Fabriksgelände first', () => {
  const de = fabrik.make({ regionalLinkers: LINKS }).suggest('Fabrigelände', 'DE', { limit: 8 });
  const at = fabrik.make({ regionalLinkers: LINKS }).suggest('Fabrigelände', 'AT', { limit: 8 });
  assert.equal(de[0], 'Fabrikgelände', de.join(', '));
  assert.equal(at[0], 'Fabriksgelände', at.join(', '));
  assert.ok(de.indexOf('Fabrikgelände') < de.indexOf('Fabriksgelände') || !de.includes('Fabriksgelände'), de.join(', '));
});

test('B0 twins are never duplicated and never equal the input', () => {
  for (const [word, region] of [['Raumschifgkapitän', 'DE'], ['Raumschifgkapitän', 'AT'], ['Fabrigelände', 'AT'], ['Fabrigelände', 'DE']]) {
    const out = suggestB0.suggest(word, region, { limit: 8 });
    assert.equal(new Set(out).size, out.length, out.join(', '));
    assert.ok(!out.includes(word));
  }
});

test('B0 limit never splits a pair: the output for every limit is a prefix of the full list', () => {
  const full = suggestB0.suggest('Raumschifgkapitän', 'AT', { limit: 8 });
  for (let limit = 1; limit <= full.length; limit++) {
    assert.deepEqual(suggestB0.suggest('Raumschifgkapitän', 'AT', { limit }), full.slice(0, limit));
  }
  // A cut between the two twins keeps the first one only, never the second one alone.
  const cut = suggestB0.suggest('Raumschifgkapitän', 'AT', { limit: 1 });
  assert.equal(cut[0], full[0]);
});

test('B0 with no linking pairs the output equals the default (variant A)', () => {
  const explicit = raumschiff.make({ regionalLinkers: [] });
  for (const word of ['Raumschifgkapitän', 'Fabrigelände', 'Strase', 'Jänne', 'ort', 'ork']) {
    for (const region of REGIONS) {
      assert.deepEqual(explicit.suggest(word, region, { limit: 8 }), suggestA.suggest(word, region, { limit: 8 }), `${word} ${region}`);
    }
  }
});

// ---- option checks ------------------------------------------------------------------------------------------------

test('regionalLinkers are validated', () => {
  const base = { isValid: () => false, analyze: () => ({}), dafsa: createDafsa(buildDafsa([['a', 0]]).bytes), payloads: new Uint32Array([0]) };
  assert.throws(() => createSuggester({ ...base, regionalLinkers: 'Fabrik' }), TypeError);
  assert.throws(() => createSuggester({ ...base, regionalLinkers: [{ stem: '', linkingForm: 'Fabriks' }] }), TypeError);
  assert.throws(() => createSuggester({ ...base, regionalLinkers: [{ stem: 'Fabrik', linkingForm: 'Fabriks', regions: ['XX'] }] }), TypeError);
  assert.doesNotThrow(() => createSuggester({ ...base, regionalLinkers: LINKS }));
});

// ---- the real candidate artifact (read only) ----------------------------------------------------------------------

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
const artifactDeps = {
  isValid: (w, region) => artifactOrthos.check(w, region),
  analyze: (w, region) => artifactOrthos.analyze(w, region),
  dafsa: createDafsa(artifactBytes),
  payloads: artifactPayloads,
  meta: artifactMeta,
};
const artifactA = createSuggester(artifactDeps);
const artifactB0 = createSuggester({ ...artifactDeps, regionalLinkers: LINKS });

test('artifact: "ort" is unchanged by the twin rule in every region ("Ort" first in DE)', () => {
  for (const region of REGIONS) {
    assert.deepEqual(
      artifactB0.suggest('ort', region, { limit: 8, budgetMs: 5000 }),
      artifactA.suggest('ort', region, { limit: 8, budgetMs: 5000 }),
      `B0 ort ${region}`,
    );
  }
  assert.equal(artifactA.suggest('ort', 'DE', { limit: 8, budgetMs: 5000 })[0], 'Ort');
});

test('artifact: ß/ss system holds for Strase in DE and CH (no Strasse in DE, no ß in CH)', () => {
  const de = artifactB0.suggest('Strase', 'DE', { limit: 8, budgetMs: 5000 });
  const ch = artifactB0.suggest('Strase', 'CH', { limit: 8, budgetMs: 5000 });
  assert.ok(!de.includes('Strasse'), de.join(', '));
  assert.ok(ch.every(f => !f.includes('ß')), ch.join(', '));
});
