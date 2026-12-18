// Orthos number words written together (SN, W6.3; numerals.mjs): 200 valid forms (TA's examples included) and 100 malformed
// forms, the region rule for the tens word 30 (dreißig in DE and AT, dreissig in CH), a reference generator that writes
// every value of the range, and the engine path (check, verdict, analyze) on the candidate artifact (read only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { numeralRegions, isNumeral } from '../language-engine/orthos/numerals.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';

const ARTIFACT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lexicon', 'runtime', 'orthos-de');
const DE = 0, AT = 1, CH = 2;

// Valid (all regions unless the word has the tens word 30 in ß form).
const VALID_EXPLICIT = [
  // TA's examples and the rejected cases of the sample
  'achthunderttausend', 'zweiundzwanzigtausend', 'viertausendster', 'sechstausend', 'sechstausendster', 'dreihunderteinundzwanzig',
  'zweitausendsechzehn', 'zweiundzwanzigtausendster', 'sechstausendsiebenhundertsiebenundsiebzig',
  // cardinals up to the thousands
  'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn',
  'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn', 'zwanzig', 'einundzwanzig', 'zweiundzwanzig', 'dreiundzwanzig',
  'vierundzwanzig', 'fünfundzwanzig', 'sechsundzwanzig', 'siebenundzwanzig', 'achtundzwanzig', 'neunundzwanzig', 'dreißig',
  'einunddreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig', 'neunundneunzig', 'hundert', 'einhundert',
  'zweihundert', 'dreihundert', 'vierhundert', 'fünfhundert', 'sechshundert', 'siebenhundert', 'achthundert', 'neunhundert',
  'hunderteins', 'hundertzwei', 'hundertelf', 'hundertzwanzig', 'hundertzweiundzwanzig', 'einhunderteins',
  'hunderteinundzwanzig', 'zweihundertdreiundvierzig', 'fünfhundertfünfundfünfzig', 'neunhundertneunundneunzig',
  'tausend', 'eintausend', 'zweitausend', 'dreitausend', 'viertausend', 'fünftausend', 'sechstausend', 'siebentausend',
  'achttausend', 'neuntausend', 'zehntausend', 'elftausend', 'zwölftausend', 'dreizehntausend', 'zwanzigtausend',
  'einundzwanzigtausend', 'dreißigtausend', 'hunderttausend', 'einhunderttausend', 'zweihunderttausend',
  'neunhunderttausend', 'hunderttausendeins', 'tausendeins', 'tausendzwei', 'tausendelf', 'tausendeinhundert',
  'tausenddreihundertelf', 'tausendzweihundert', 'zweitausendeins', 'zweitausendzwanzig',
  'zweiundzwanzigtausendvierhundertzweiundzwanzig', 'dreihunderttausenddreihundertdreiundzwanzig',
  'neunhundertneunundneunzigtausendneunhundertneunundneunzig', 'siebzehntausendsiebenhundertsiebenundsiebzig',
  'zweihunderteinundzwanzigtausend', 'hunderteinundzwanzigtausend', 'achtzigtausend', 'zweiundachtzigtausend',
  // ordinals
  'erste', 'zweite', 'dritte', 'vierte', 'fünfte', 'sechste', 'siebte', 'achte', 'neunte', 'zehnte', 'elfte', 'zwölfte',
  'dreizehnte', 'zwanzigste', 'einundzwanzigste', 'dreißigste', 'hundertste', 'hunderterste', 'hundertzwölfte',
  'dreihundertelfte', 'tausendste', 'tausenderste', 'zweitausendste', 'zweitausendsechzehnte', 'viertausendster',
  'sechstausendster', 'achttausendachthundertachtundachtzigste', 'hunderttausendste', 'zweiundzwanzigtausendste',
  'einhunderttausendeins', 'zweihundertvierundachtzigtausendsechshundertvierundvierzigste', 'achtzigtausendsechshundertvierundvierzigste',
  'zwölftausendfünfzigste', 'zwölftausenddreiundvierzigste', 'einhunderteinundzwanzigtausendzweihundertdreiundzwanzig',
  'zweihundertdreiundfünfzigtausendvierhundertsechsundsiebzig', 'siebentausendsiebenhundertsiebenundsiebzigste',
  'zwanzigtausendfünfhundertfünfzig', 'vierzehntausendvierhundertvierzehnte', 'fünftausendfünfhundertfünfzigster',
  'ersten', 'erster', 'erstes', 'erstem', 'zweiten', 'zweiter', 'zweites', 'zweitem', 'zehnten', 'zehnter', 'zehntes', 'zehntem',
  'hundertsten', 'hundertster', 'tausendsten', 'tausendster', 'zwanzigsten', 'zwanzigster', 'achtzigsten',
  // more cardinals (years, large values) and ordinals
  'zwölfhundert', 'dreizehnhundert', 'neunzehnhundert', 'zweiundzwanzighundertelf', 'eintausendeinhundert', 'tausendzweiundzwanzig',
  'dreitausendvierhundertfünfzig', 'achtzigtausendachthundertachtundachtzig', 'einhundertfünfzig', 'zweihundertfünfzig',
  'hunderttausendzwanzig', 'vierhunderttausendvierhundertvierundvierzig', 'siebenhunderttausend', 'siebenundzwanzigste',
  'einundzwanzigtausendeins', 'zweiundachtzigste', 'dreiundachtzigste', 'zweitausenderste', 'dreihunderterste', 'siebenhunderttausendste', 'neunhundertneunundneunzigtausend',
  'zweitausendzweihundertzweiundzwanzig', 'zweihundertzweiundzwanzig', 'dreitausenddreihundertdreiundzwanzigste',
  // multiplicatives
  'einmal', 'zweimal', 'dreimal', 'zehnmal', 'hundertmal', 'tausendmal', 'zweiundzwanzigmal', 'hunderteinmal',
  'einfach', 'zweifach', 'dreifach', 'zehnfach', 'hundertfach', 'tausendfach', 'zweiundzwanzigfach', 'siebenfach',
];

// Malformed: no number word may be accepted.
const INVALID = [
  // connectives and unit or tens parts
  'zweizwanzig', 'dreizwanzig', 'einundeins', 'zweiundeins', 'einsundzwanzig', 'zweiundzwanzigund', 'undzwanzig',
  'zwanzigeins', 'zwanzigzwei', 'zehnelf', 'zwölfzehn', 'achtzehnzehn', 'dreiundzehn', 'einsundzwei', 'zehnundzwanzig',
  'zwanzigundzehn', 'siebenundsieben', 'neunzehnundzwanzig', 'siebenundsiebenzig', 'achtundachtzich', 'zweiundzweiundzwanzig',
  'einsundhundert', 'einundtausend', 'zweiundtausend', 'zwoundzwanzig', 'neunzigsechs', 'fünfzehnundachtzig',
  'sechzehnundsechzig', 'sechsundzweihundert', 'zehnundmal',
  // hundreds, thousands and their repeats
  'hunderthundert', 'zweihunderthundert', 'tausendtausend', 'zweitausendtausend', 'tausendhundert', 'zweitausendhundert',
  'zweiundzwanzigtausendhundert', 'einhunderteinhundert', 'dreihundertdreihundert', 'tausendeintausend', 'hundertzwanzigzwanzig',
  'zweiundzwanzigtausendtausend', 'hundertundeins', 'zweihundertundzwei', 'zweiundzwanzighundertund', 'zehntausendundzehn',
  'neunundzwanzigtausendundsiebzig', 'zweiundzwanzigtausendundmal', 'hunderteinsundzwanzigtausend', 'zweitausendzweitausend',
  'tausendzwanzigtausend', 'hundertundzwanzigtausendundeins', 'zehnhundertundeins', 'dreihunderteinsundzwanzig',
  'zweiundtausendundzwanzig', 'tausendeinsundzwanzig', 'zweitausendeinsundzwanzig', 'hunderteinsundzwanzig',
  'vierhundertdreizehntausendzweizehn', 'zweihundertfünfzigtausendhundertfünfzigtausend', 'tausendtausendste',
  // not number words (articles, zero, fragments, separated words)
  'ein', 'null', 'eins eins', 'zwei zwanzig', 'hunder', 'tausen', 'hundertzwei zwanzig', 'zwöf', 'dreizehnn', 'vierzehnn',
  'zwanzigg', 'dreißiig', 'achtzigg', 'achtzigtauseend', 'dreissigtausendxxx', 'hundertzwoelf',
  // ordinals with a wrong stem or ending
  'siebente', 'zweiste', 'zehnste', 'achtste', 'sechtste', 'neuente', 'hundertte', 'tausendte', 'zwanzigte',
  'einundzwanzigte', 'dreizehnste', 'erstste', 'zweitee', 'drittte', 'vierteste', 'hunderterzweite', 'zweitausendste-',
  // multiplicatives with a wrong stem or a suffix
  'einsmal', 'zweimalmal', 'zweifachmal', 'tausendsmal', 'dreiein', 'einfachmal', 'zweimalig', 'dreifachig', 'tausendsfach',
  'hunderteinsmal', 'sechzehnundsechzig',
];

// Reference generator (value → written form) for the range 1 to 999,999: an independent statement of the rules in the header
// of numerals.mjs, used to test the reader on values it has never seen.
const UNIT = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'];
const TEEN = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const TEN = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
const ORD_OF_CARD = { eins: 'erst', zwei: 'zweit', drei: 'dritt', vier: 'viert', fünf: 'fünft', sechs: 'sechst', sieben: 'siebt', acht: 'acht', neun: 'neunt', zehn: 'zehnt', elf: 'elft', zwölf: 'zwölft', dreizehn: 'dreizehnt', vierzehn: 'vierzehnt', fünfzehn: 'fünfzehnt', sechzehn: 'sechzehnt', siebzehn: 'siebzehnt', achtzehn: 'achtzehnt', neunzehn: 'neunzehnt', zwanzig: 'zwanzigst', dreißig: 'dreißigst', vierzig: 'vierzigst', fünfzig: 'fünfzigst', sechzig: 'sechzigst', siebzig: 'siebzigst', achtzig: 'achtzigst', neunzig: 'neunzigst', hundert: 'hundertst', tausend: 'tausendst' };

// Below 100; standalone: a single 1 is "eins" (as the last part after hundert or tausend, or alone).
function under100(n, standalone) {
  if (n === 1) return standalone ? 'eins' : 'ein';
  if (n < 10) return UNIT[n];
  if (n < 20) return TEEN[n - 10];
  const t = Math.floor(n / 10), u = n % 10;
  if (u === 0) return TEN[t];
  return `${UNIT[u]}und${TEN[t]}`;
}
// Below 1000. bare: "hundert" without a multiplier (the first part of a number word only).
function under1000(n, standalone, bare) {
  const h = Math.floor(n / 100), rest = n % 100;
  if (h === 0) return under100(rest, standalone);
  let s = h === 1 && bare ? 'hundert' : `${UNIT[h]}hundert`;
  if (rest) s += under100(rest, true);
  return s;
}
export function cardinalWriting(n) {
  if (n < 1000) return under1000(n, true, true);
  const th = Math.floor(n / 1000), rest = n % 1000;
  let s = th === 1 ? 'ein' : under1000(th, false, true);
  s += 'tausend';
  if (rest) s += under1000(rest, true, false);
  return s;
}
// Ordinal: the last part of the cardinal gets the ordinal stem, then an ending.
export function ordinalWriting(n, ending) {
  const card = cardinalWriting(n);
  for (const key of Object.keys(ORD_OF_CARD).sort((a, b) => b.length - a.length)) {
    if (card.endsWith(key)) return card.slice(0, card.length - key.length) + ORD_OF_CARD[key] + ending;
  }
  throw new Error(`no ordinal for ${card}`);
}

// Deterministic values: a fixed spread over the whole range.
function sampleValues(count, seed) {
  const out = [];
  let x = seed >>> 0;
  for (let i = 0; i < count; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out.push(1 + (x % 999999));
  }
  return out;
}

test('numerals: the explicit valid list (over 200 forms) is read as a number word in DE, AT and CH', () => {
  assert.ok(new Set(VALID_EXPLICIT).size >= 200, `list has ${new Set(VALID_EXPLICIT).size} distinct forms`);
  for (const word of VALID_EXPLICIT) {
    const mask = numeralRegions(word);
    assert.ok(mask !== 0, `${word} is a number word`);
    assert.ok(mask === 0b111 || (mask & 0b011) !== 0, `${word} is valid in a region`);
    if (!word.includes('ß')) assert.equal(mask, 0b111, `${word} is valid in all regions`);
  }
});

test('numerals: the 100 malformed forms are not number words in any region', () => {
  assert.ok(INVALID.length >= 100, `list has ${INVALID.length} forms`);
  for (const word of INVALID) {
    assert.equal(numeralRegions(word), 0, `${word} must be rejected`);
  }
});

test('numerals: the reference generator writes 200 values of the range, cardinal and ordinal, all accepted', () => {
  const values = [...sampleValues(120, 20261011), 1, 2, 10, 11, 20, 21, 100, 101, 110, 121, 999, 1000, 1001, 1100, 1121, 2000,
    21000, 22000, 100000, 101000, 800000, 999999, 999000, 123456, 987654];
  let count = 0;
  for (const n of values) {
    const card = cardinalWriting(n);
    assert.ok(isNumeral(card, DE), `cardinal ${n} = ${card}`);
    assert.ok(isNumeral(card.replaceAll('ß', 'ss'), CH), `cardinal ${n} in CH spelling: ${card}`);
    assert.equal(isNumeral(card, CH), !card.includes('ß'), `cardinal ${n} is not written with ß in CH: ${card}`);
    count++;
    const ord = ordinalWriting(n, 'e');
    assert.ok(isNumeral(ord, DE), `ordinal ${n} = ${ord}`);
    count++;
  }
  assert.ok(count >= 200, `${count} forms checked`);
});

test('numerals: the reference generator agrees with the explicit valid forms (spot check)', () => {
  assert.equal(cardinalWriting(22000), 'zweiundzwanzigtausend');
  assert.equal(cardinalWriting(800000), 'achthunderttausend');
  assert.equal(cardinalWriting(321), 'dreihunderteinundzwanzig');
  assert.equal(ordinalWriting(4000, 'er'), 'viertausendster');
  assert.equal(ordinalWriting(6000, 'er'), 'sechstausendster');
  assert.equal(ordinalWriting(101, 'e'), 'hunderterste');
});

test('numerals: malformed variants of valid values are rejected (generated)', () => {
  for (const n of sampleValues(60, 7)) {
    const card = cardinalWriting(n);
    // a needed connective removed ("einundzwanzig" to "einzwanzig"), a second thousand word, or a second thousand
    // written in front of the first
    const connective = card.match(/(ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)und/);
    if (connective) assert.equal(numeralRegions(card.replace(connective[0], connective[1])), 0, `${card} without und`);
    if (card.includes('tausend')) {
      assert.equal(numeralRegions(`${card}tausend`), 0, `${card} with a second thousand`);
      assert.equal(numeralRegions(card.replace('tausend', 'tausendtausend')), 0, `${card} doubled thousand`);
    }
  }
  assert.equal(numeralRegions('zweiundzwanzigtausendund'), 0);
  assert.equal(numeralRegions('undzweiundzwanzig'), 0);
});

test('numerals: the tens word 30 is dreißig in DE and AT, dreissig in CH', () => {
  assert.equal(numeralRegions('dreißig'), 0b011);
  assert.equal(numeralRegions('dreißigtausend'), 0b011);
  assert.equal(numeralRegions('dreißigste'), 0b011);
  assert.equal(numeralRegions('dreissig'), 0b100);
  assert.equal(numeralRegions('dreissigtausend'), 0b100);
  assert.equal(numeralRegions('dreissigste'), 0b100);
  assert.equal(numeralRegions('zweiundzwanzig'), 0b111);
  assert.equal(numeralRegions('einunddreißig'), 0b011);
  assert.equal(numeralRegions('einunddreissig'), 0b100);
});

test('numerals: -mal and -fach take a cardinal, "einmal" and "einfach" included; "einsmal" is not', () => {
  assert.equal(numeralRegions('einmal'), 0b111);
  assert.equal(numeralRegions('einsmal'), 0);
  assert.equal(numeralRegions('zweimalig'), 0);
  assert.equal(numeralRegions('tausendmal'), 0b111);
  assert.equal(numeralRegions('dreifach'), 0b111);
});

test('numerals: the reader accepts only lower-case letters and short words', () => {
  assert.equal(numeralRegions('Zweiundzwanzigtausend'), 0);
  assert.equal(numeralRegions('ZWEIUNDZWANZIGTAUSEND'), 0);
  assert.equal(numeralRegions('zwei-tausend'), 0);
  assert.equal(numeralRegions(''), 0);
  assert.equal(numeralRegions('x'.repeat(91)), 0);
  assert.equal(numeralRegions(`zweiundzwanzig${'tausend'.repeat(10)}`), 0);
});

// ---- engine path (candidate artifact, read only) ----------------------------------------------------------------------

function artifactEngine() {
  const read = (name) => readFileSync(join(ARTIFACT_DIR, name));
  const bytes = (buffer) => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return createOrthos({
    dafsaBytes: bytes(read('orthos-de.dafsa')),
    payloadBytes: bytes(read('orthos-de.payloads.bin')),
    rankBytes: bytes(read('orthos-de.ranks.bin')),
    meta: JSON.parse(readFileSync(join(ARTIFACT_DIR, 'orthos-de.meta.json'), 'utf8')),
  });
}

test('numerals (engine): check accepts TA examples in every region and rejects the malformed ones', () => {
  const engine = artifactEngine();
  for (const word of ['achthunderttausend', 'zweiundzwanzigtausend', 'viertausendster', 'sechstausend', 'dreihunderteinundzwanzig']) {
    for (const region of ['DE', 'AT', 'CH']) assert.equal(engine.check(word, region), true, `${word} ${region}`);
  }
  for (const word of ['zweizwanzig', 'hunderthundert', 'einundeins', 'tausendhundert']) {
    for (const region of ['DE', 'AT', 'CH']) assert.equal(engine.check(word, region), false, `${word} ${region}`);
  }
});

test('numerals (engine): the tens word 30 follows the regional spelling (ß in DE and AT, ss in CH)', () => {
  const engine = artifactEngine();
  assert.equal(engine.check('dreißigtausend', 'DE'), true);
  assert.equal(engine.check('dreißigtausend', 'AT'), true);
  assert.equal(engine.check('dreissigtausend', 'CH'), true);
  assert.equal(engine.check('dreissigtausend', 'DE'), false);
  assert.equal(engine.check('dreissigtausend', 'AT'), false);
  assert.equal(engine.check('dreißigtausend', 'CH'), false);
  // primary-region verdict: the ß form in CH is a sharp-s error with the ss spelling; the ss form in DE is an error with ß
  assert.equal(engine.verdict('dreißigtausend', 'CH').verdict, 'error');
  assert.equal(engine.verdict('dreißigtausend', 'CH').preferred, 'dreissigtausend');
  assert.equal(engine.verdict('dreissigtausend', 'DE').verdict, 'error');
  assert.equal(engine.verdict('dreissigtausend', 'DE').preferred, 'dreißigtausend');
});

test('numerals (engine): a number word has the compound status (not a dictionary entry); the dictionary is unchanged', () => {
  const engine = artifactEngine();
  const result = engine.analyze('zweiundzwanzigtausend', 'DE');
  assert.equal(result.valid, true);
  assert.equal(result.via, 'numeral');
  assert.equal(result.status, 'compound');
  // a dictionary word keeps its own path
  assert.equal(engine.analyze('sechstausend', 'DE').valid, true);
});

test('numerals (engine): a number word never masks a dictionary misspelling it is one edit from (sample)', () => {
  const engine = artifactEngine();
  // "zweiundzwanzigtausend" is valid; its one-letter misspellings are not number words in any region
  for (const typo of ['zweiundzwanzigtausand', 'zweiundzwanzigtausen', 'zweiundzwanzigtausendd']) {
    assert.equal(engine.check(typo, 'DE'), false, typo);
  }
});
