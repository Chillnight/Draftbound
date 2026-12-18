// W6.3 (agent RV): regional vocabulary hints. The table (tools/speller/data/regional-equivalents.json) is built into the
// artifact meta (meta.regionalEquivalents) by tools/speller/build-artifact.mjs; this test reads only the candidate artifact,
// so it runs in the product tree without the build tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOrthos } from '../language-engine/orthos/engine.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const artifact = join(here, '..', 'lexicon', 'runtime', 'orthos-de');

const meta = JSON.parse(readFileSync(join(artifact, 'orthos-de.meta.json'), 'utf8'));
assert.ok(meta.regionalEquivalents && Array.isArray(meta.regionalEquivalents.entries), 'artifact meta carries the regional table');
const orthos = createOrthos({
  dafsaBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.dafsa'))),
  payloadBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.payloads.bin'))),
  rankBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.ranks.bin'))),
  meta,
});
const { regionalEquivalents: omitted, ...withoutTable } = meta; // plain engine: artifact meta without the table
const plain = createOrthos({
  dafsaBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.dafsa'))),
  payloadBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.payloads.bin'))),
  rankBytes: new Uint8Array(readFileSync(join(artifact, 'orthos-de.ranks.bin'))),
  meta: withoutTable,
});

test('Jänner in de-DE is info with preferred Januar; in de-AT and de-CH the same rule applies', () => {
  const v = orthos.verdict('Jänner', 'DE');
  assert.equal(v.verdict, 'info');
  assert.equal(v.preferred, 'Januar');
  assert.equal(orthos.verdict('Jänner', 'AT').verdict, 'ok');
  assert.equal(orthos.verdict('Jänner', 'CH').preferred, 'Januar');
});

test('inflected form Jännern in de-DE is info with the slot form Januaren (Dativ Plural of Januar)', () => {
  const v = orthos.verdict('Jännern', 'DE');
  assert.equal(v.verdict, 'info');
  assert.equal(v.preferred, 'Januaren');
});

test('Januar in de-AT is ok (no hint: Januar is usual in AT)', () => {
  const v = orthos.verdict('Januar', 'AT');
  assert.equal(v.verdict, 'ok');
  assert.equal(v.preferred, undefined);
});

test('Paradeiser in de-DE is info with preferred Tomate; Paradeisern gives the slot form Tomaten', () => {
  const v = orthos.verdict('Paradeiser', 'DE');
  assert.equal(v.verdict, 'info');
  assert.equal(v.preferred, 'Tomate');
  assert.equal(orthos.verdict('Paradeisern', 'DE').preferred, 'Tomaten');
});

test('Tomate is never a hint in de-AT (usual there)', () => {
  const v = orthos.verdict('Tomate', 'AT');
  assert.equal(v.verdict, 'ok');
  assert.equal(v.preferred, undefined);
});

test('Brötchen in de-AT is info with preferred Semmel (Teutonismus; Brötchen is not AT-usual in the table)', () => {
  const v = orthos.verdict('Brötchen', 'AT');
  assert.equal(v.verdict, 'info');
  assert.equal(v.preferred, 'Semmel');
});

test('Velo in de-DE is info with preferred Fahrrad', () => {
  const v = orthos.verdict('Velo', 'DE');
  assert.equal(v.verdict, 'info');
  assert.equal(v.preferred, 'Fahrrad');
});

test('no error decision changes: words with a table entry keep their validity, only ok -> info and preferred change', () => {
  const words = ['Jänner', 'Januar', 'Paradeiser', 'Tomate', 'Brötchen', 'Semmel', 'Velo', 'Fahrrad', 'Kartoffel', 'Erdäpfel', 'Haus'];
  for (const region of ['DE', 'AT', 'CH']) {
    for (const w of words) {
      const a = plain.verdict(w, region);
      const b = orthos.verdict(w, region);
      assert.equal(b.verdict === 'error', a.verdict === 'error', `${w} ${region}: error decision changed`);
      assert.deepEqual([...b.validRegions], [...a.validRegions], `${w} ${region}: validRegions changed`);
      if (a.verdict !== 'ok' || b.verdict !== 'info') assert.equal(b.verdict, a.verdict, `${w} ${region}: verdict changed`);
    }
  }
});

test('words without a table entry get no preferred field', () => {
  for (const w of ['Haus', 'Fenster', 'Baum']) {
    assert.deepEqual(orthos.verdict(w, 'DE'), plain.verdict(w, 'DE'));
  }
});

test('without meta.regionalEquivalents the engine is unchanged', () => {
  assert.equal(plain.verdict('Jänner', 'DE').verdict, 'info');
  assert.equal(plain.verdict('Jänner', 'DE').preferred, undefined);
});

// Southern usage (coordinator follow-up): a regional form with a southern-German label is usual in de-DE too, so no hint.
test('southern usage: Semmel, Erdapfel and Topfen are ok in de-DE (Bavaria and Baden-Württemberg use them)', () => {
  for (const word of ['Semmel', 'Erdapfel', 'Topfen']) {
    const v = orthos.verdict(word, 'DE');
    assert.equal(v.verdict, 'ok', `${word} in de-DE`);
    assert.equal(v.preferred, undefined, `${word} in de-DE has no preferred form`);
  }
});

test('southern usage: Brötchen in de-AT is still info with preferred Semmel after the move', () => {
  assert.equal(orthos.verdict('Brötchen', 'AT').preferred, 'Semmel');
});
