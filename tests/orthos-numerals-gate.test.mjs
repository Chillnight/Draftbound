// W6-Nacharbeit R3: the first-letter gate of the number word reader. The accepted set is unchanged (checked against the
// frozen W6 reader on 4.9 million inputs: tools/nacharbeit/numeral-equivalence.mjs); here the gate's edges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numeralRegions, isNumeral } from '../language-engine/orthos/numerals.mjs';

test('every number start letter still reaches the reader', () => {
  const cases = {
    einundzwanzig: 0b111, erste: 0b111, elf: 0b111, zweiundzwanzigtausend: 0b111, zwölfte: 0b111, zehnfach: 0b111,
    dreihundert: 0b111, dritte: 0b111, dreißig: 0b011, dreissig: 0b100, vierzig: 0b111, fünfmal: 0b111, sechzehn: 0b111,
    siebte: 0b111, achtzig: 0b111, neunhundertneunundneunzigtausendneunhundertneunundneunzigste: 0b111,
    hunderteins: 0b111, tausendste: 0b111,
  };
  for (const [word, mask] of Object.entries(cases)) assert.equal(numeralRegions(word), mask, word);
});

test('words that cannot start a number word are rejected before the letter test', () => {
  for (const word of ['qxabcdef', 'Zweiundzwanzig', 'Haus', 'gemannt', 'über', 'ß', 'x', '', 'einundeins', 'zweizwanzig', 'tausendhundert', 'einsmal']) {
    assert.equal(numeralRegions(word), 0, JSON.stringify(word));
  }
  assert.equal(numeralRegions(42), 0);
  assert.equal(isNumeral('dreißig', 2), false, 'ß spelling is not CH');
  assert.equal(isNumeral('dreissig', 2), true);
});
