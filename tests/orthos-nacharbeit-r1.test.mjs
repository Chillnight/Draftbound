// W6-Nacharbeit R1 and R1-2 (2026-10-12, A1): the corrected classification on the candidate artifact (orthos-de-2026.10.6).
//   Standard forms that the first R1 wrongly rejected stay valid: besäen/besäte (Duden), Nichtse (Plural von Nichts, Duden),
//     windeln and typen (Verben), Haustein and its inflections (Duden standalone entry, not via the -tein end part).
//   Forms with a reviewed decision are rejected only by the decision (reject-dialect, reject-obsolete, reject-invalid):
//     hagte, tonnte, wöllen, katten, seelen, brücken, Lichtein (tein end part removed) and Mensches (dialect list only).
//   valid-hint forms are valid with an advisory hint to the frequent word (gemannt -> genannt, kunden -> Kunden).
//   Regional decisions only in their regions (bullen: DE).
// Not covered here: the spelling of the context rules (capitalisation in sentences) belongs to the grammar/context tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOrthos } from '../language-engine/orthos/engine.mjs';
import { acceptedDialectWord } from '../language-engine/dialect-dialogue.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const artifact = join(here, '..', 'lexicon', 'runtime', 'orthos-de');
const read = name => new Uint8Array(readFileSync(join(artifact, name)));
const orthos = createOrthos({
  dafsaBytes: read('orthos-de.dafsa'),
  payloadBytes: read('orthos-de.payloads.bin'),
  rankBytes: read('orthos-de.ranks.bin'),
  meta: JSON.parse(readFileSync(join(artifact, 'orthos-de.meta.json'), 'utf8')),
});
const REGIONS = ['DE', 'AT', 'CH'];
const ok = (word, r) => orthos.analyze(word, r).valid;

// rejected by the reviewed decisions (or the -tein end part exclusion)
const HARD_NEGATIVES = [
  'Lichtein', 'Lichteins', 'Lichteine', 'Bergtein', 'Grüntein', 'Schwarztein', 'Orktein',
  'hagte', 'hagten', 'tonnte', 'tonnten', 'wöllen', 'wöllst', 'katten', 'klengt', 'seelen', 'brücken',
];
// valid standard forms (the first R1 wrongly rejected some of them; Haustein and its inflections come from Duden)
const STANDARD = [
  'besäen', 'besäte', 'besäe', 'besäten', 'Nichtse', 'windeln', 'typen', 'Haustein', 'Hausteine', 'Hausteinen', 'Hausteins',
  'harft', 'netzen', 'netzten', 'containern', 'flügeln', 'mängeln', 'schraffen', 'sennen', 'Mehrs', 'Verstehern', 'Warums',
];
// valid-hint: valid, with an advisory hint to a frequent neighbour (not a rejection)
const HINT_VALID = ['gemannt', 'mannen', 'kunden', 'Aloen', 'Sepien', 'Mehrern', 'Kauzen', 'Groppen'];
const NEAR_VALID = [
  'Licht', 'Lichtlein', 'Lichtstein', 'Lich', 'Lichs', 'Liche', 'Lichen', 'Lichkönig', 'Lichkönigs', 'Tein', 'Protein',
  'Stein', 'Edelstein', 'Grünstein', 'genannt', 'bemannt', 'Mannen', 'mannte', 'glaubt', 'hatten', 'konnte', 'wollen',
  'Kunden', 'Seelen', 'Sternen', 'Windeln', 'Brücken', 'Socken', 'gekundet', 'pixeln', 'alltags',
  'Mensch', 'Menschen', 'Hostel', 'Shit', 'Sire', 'verrucht', 'Hirt', 'Prof',
];

test('hard negatives are rejected in DE, AT and CH', () => {
  for (const r of REGIONS) for (const w of HARD_NEGATIVES) assert.equal(ok(w, r), false, `${w} (${r})`);
});

test('standard forms and the valid-hint forms are valid in DE, AT and CH', () => {
  for (const r of REGIONS) for (const w of [...STANDARD, ...HINT_VALID]) assert.equal(ok(w, r), true, `${w} (${r})`);
});

test('Haustein is a standalone word: no analysis through the tein end part, the compound parts stay as before', () => {
  for (const w of ['Haustein', 'Hausteine']) {
    const a = orthos.analyze(w, 'DE');
    assert.equal(a.valid, true, w);
    assert.equal(a.via === 'compound' ? a.parts?.at(-1) : null, null, `${w}: standalone, not a compound`);
  }
  assert.deepEqual(orthos.analyze('Lichkönig', 'DE').parts, ['Lich', 'könig']);
  assert.deepEqual(orthos.analyze('Edelstein', 'DE').parts, ['Edel', 'stein']);
  assert.equal(orthos.analyze('Lichtein', 'DE').via, null);
});

test('tein end part: the W6.3 compounds X+tein (typos such as Übertein, Übersetzerinnentein) are no longer accepted; the lexicalised Ortstein family is standalone', () => {
  for (const w of ['Übertein', 'Überteine', 'Übersetzerinnentein', 'Übungsteins', 'Gastein', 'Wolfstein', 'Reichstein', 'Hofgastein']) {
    for (const r of REGIONS) assert.equal(ok(w, r), false, `${w} (${r})`);
  }
  for (const w of ['Ortstein', 'Ortsteine', 'Ortsteines', 'Ortsteins', 'Ortsteinen']) {
    for (const r of REGIONS) assert.equal(ok(w, r), true, `${w} (${r})`);
  }
});

test('near valid counterparts stay valid in DE, AT and CH', () => {
  for (const r of REGIONS) for (const w of NEAR_VALID) assert.equal(ok(w, r), true, `${w} (${r})`);
});

test('regions unchanged: ß/ss, the regional nouns and the Genitiv Strasses', () => {
  assert.equal(ok('Straße', 'DE'), true);
  assert.equal(ok('Strasse', 'DE'), false);
  assert.equal(ok('Strasse', 'CH'), true);
  assert.equal(ok('Straße', 'CH'), false);
  assert.equal(ok('Jänner', 'AT'), true);
  assert.equal(ok('Strasses', 'CH'), true, 'Genitiv von Strass');
  assert.equal(ok('Strasses', 'DE'), true, 'Strass is an entry of all regions; the DE form was not masked');
  assert.equal(ok('bullen', 'DE'), true, 'norddeutsch: DE only');
  assert.equal(ok('bullen', 'AT'), false, 'norddeutsch: DE only');
});

test('Mensches: tolerated in direct speech through the dialect list (setting on), not by Orthos', () => {
  for (const w of ['Mensches', 'Menschs', 'Menscher', 'Menschern']) assert.equal(acceptedDialectWord(w), 'dialect-list', w);
});
