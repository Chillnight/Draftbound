// Orthos suggester, case of the suggestions (SN, W6.3): INITCAP input (a capital, then lower case) gets its lower-case
// candidates capitalised in their place ("Ihc" → "Ich"), the capital form is judged as a dictionary form or by isValid, an
// existing capitalised entry is the same entry (no duplicate), and ALL-CAPS and lower-case input are unchanged. Fixture
// tests use a small dictionary; artifact tests read the candidate artifact (read only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDafsa } from './helpers/orthos-dafsa-build.mjs';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';
import { createSuggester } from '../language-engine/orthos/suggest.mjs';
import { set as setBit, validForm, regionIndex, STANDALONE } from '../language-engine/orthos/payload.mjs';

const ARTIFACT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lexicon', 'runtime', 'orthos-de');
const isUpperFirst = (w) => w.charAt(0) !== w.charAt(0).toLowerCase();
const isLowerFirst = (w) => w.charAt(0) !== w.charAt(0).toUpperCase();

function artifactEngine() {
  const read = (name) => readFileSync(join(ARTIFACT_DIR, name));
  const bytes = (buffer) => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const meta = JSON.parse(readFileSync(join(ARTIFACT_DIR, 'orthos-de.meta.json'), 'utf8'));
  return createOrthos({
    dafsaBytes: bytes(read('orthos-de.dafsa')),
    payloadBytes: bytes(read('orthos-de.payloads.bin')),
    rankBytes: bytes(read('orthos-de.ranks.bin')),
    meta,
  });
}

// Fixture: lower-case dictionary keys with standalone flags in every region; isValid reads a capital first letter through
// the lower-case key, as the engine does (candidatesFor: exact, then lower-case).
function fixture(words, { capitalFallback = true } = {}) {
  const { bytes } = buildDafsa(words.map((word, index) => [word, index]));
  const dafsa = createDafsa(bytes);
  const payloads = new Uint32Array(words.length);
  words.forEach((_, index) => {
    let p = 0;
    for (let r = 0; r < 3; r++) p = setBit(p, STANDALONE, r);
    payloads[index] = p >>> 0;
  });
  const lookupValid = (w, region) => {
    const value = dafsa.lookup(w);
    return value >= 0 && validForm(payloads[value], regionIndex(region), w);
  };
  const isValid = (w, region) => {
    if (lookupValid(w, region)) return true;
    if (capitalFallback && isUpperFirst(w)) return lookupValid(w.charAt(0).toLowerCase() + w.slice(1), region);
    return false;
  };
  const analyze = () => ({ valid: false, status: 'misspelled', form: null });
  return createSuggester({ isValid, analyze, dafsa, payloads, meta: {} });
}

test('case: INITCAP input "Ihc" gets "Ich" first, capitalised, and no lower-case "ich" (fixture)', () => {
  const s = fixture(['ich', 'ihm', 'ihn', 'ihr', 'ach', 'inch', 'noch']);
  const out = s.suggest('Ihc', 'DE', { limit: 8, budgetMs: 5000 });
  assert.equal(out[0], 'Ich');
  assert.ok(!out.includes('ich'));
  assert.ok(out.every(isUpperFirst), `all suggestions capitalised: ${out.join(', ')}`);
});

test('case: a capital that is not valid keeps the lower-case form (fixture without the capital reading)', () => {
  const s = fixture(['ich', 'ihm'], { capitalFallback: false });
  const out = s.suggest('Ihc', 'DE', { limit: 8, budgetMs: 5000 });
  assert.equal(out[0], 'ich');
  assert.ok(!out.includes('Ich'));
});

test('case: lower-case input is unchanged ("ihc" gives "ich" first, no capitalised "Ich")', () => {
  const engine = artifactEngine();
  const out = engine.suggest('ihc', 'DE', { limit: 8, budgetMs: 5000 });
  assert.equal(out[0], 'ich');
  assert.ok(!out.includes('Ich'), out.join(', '));
});

test('case: artifact INITCAP inputs give capitalised suggestions, unique, never the input (Ihc, Ioch, Ichh, Mnsch, Hasu)', () => {
  const engine = artifactEngine();
  // Ioch: "Ich" is a two-operation candidate (the walk for those runs only below limit cheap forms), so "Noch" leads at limit 8.
  const expectFirst = { Ihc: 'Ich', Ioch: 'Noch', Ichh: 'Ich', Mnsch: 'Mensch', Hasu: 'Haus' };
  for (const [word, first] of Object.entries(expectFirst)) {
    const out = engine.suggest(word, 'DE', { limit: 8, budgetMs: 5000 });
    assert.equal(out[0], first, `${word}: ${out.join(', ')}`);
    assert.equal(new Set(out).size, out.length, `${word}: unique`);
    assert.ok(!out.includes(word), `${word}: never the input`);
    assert.ok(out.every(isUpperFirst), `${word}: every suggestion capitalised: ${out.join(', ')}`);
  }
});

test('case: "Ich" (a valid sentence-start word) is never suggested for itself, and no lower-case duplicate appears', () => {
  const engine = artifactEngine();
  const out = engine.suggest('Ichh', 'DE', { limit: 8, budgetMs: 5000 });
  assert.ok(!out.includes('Ichh'));
  assert.ok(!out.includes('ich'));
  assert.equal(out.filter(w => w === 'Ich').length, 1);
});

test('case: a capitalised dictionary noun is the same entry as its lower-case form (dedupe, "Arm")', () => {
  const engine = artifactEngine();
  const out = engine.suggest('Arn', 'DE', { limit: 8, budgetMs: 5000 });
  assert.equal(new Set(out).size, out.length, `unique: ${out.join(', ')}`);
  assert.ok(!(out.includes('arm') && out.includes('Arm')), `no duplicate of Arm: ${out.join(', ')}`);
});

test('case: a forbidden capital keeps the lower-case form ("Premirre": "Prämiere" is forbidden, "prämiere" stays)', () => {
  const engine = artifactEngine();
  assert.equal(engine.check('Prämiere', 'DE'), false);
  assert.equal(engine.check('prämiere', 'DE'), true);
  const out = engine.suggest('Premirre', 'DE', { limit: 8, budgetMs: 5000 });
  assert.equal(out[0], 'Premiere');
  assert.ok(!out.includes('Prämiere'));
});

test('case: ALL-CAPS input keeps ALL-CAPS suggestions', () => {
  const engine = artifactEngine();
  const out = engine.suggest('IHC', 'DE', { limit: 8, budgetMs: 5000 });
  assert.ok(out.length > 0);
  assert.ok(out.every(w => w === w.toUpperCase()), `all upper: ${out.join(', ')}`);
});
