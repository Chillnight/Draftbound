// Tests for the Draftbound Orthos suggester (candidate/language-engine/orthos/suggest.mjs) with a fake dictionary.
// The DAFSA is built in memory with tools/speller/dafsa-build.mjs. isValid/analyze are a small fake (word list and a
// naive compound rule); the integration test at the end uses the real engine core (createOrthos) for them.
// Run: node --test candidate/tests/speller-suggest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDafsa } from './helpers/orthos-dafsa-build.mjs';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';
import { createSuggester, COST, sim } from '../language-engine/orthos/suggest.mjs';
import { keyboardNeighbours, KEYBOARD_LAYOUTS } from '../language-engine/orthos/keyboard.mjs';
import { initCap, upperChar } from '../language-engine/orthos/casing.mjs';
import {
  set as setBit, setOfficial, validForm, regionIndex,
  STANDALONE, BEGIN, MIDDLE, END, FORBIDDEN, NOSUGGEST, KNOWN_MISSPELLING, HISTORICAL, REVIEWED, compoundRole, has,
} from '../language-engine/orthos/payload.mjs';

const REGION_BIT = { D: 0, A: 1, C: 2 };

// Payload from a compact spec: letters D/A/C name the regions; `official` sets the single OFFICIAL bit.
function payloadOf(spec = {}) {
  let p = 0;
  const add = (base, letters = '') => {
    for (const ch of letters) p = setBit(p, base, REGION_BIT[ch]);
  };
  add(STANDALONE, spec.std);
  add(BEGIN, spec.begin);
  add(MIDDLE, spec.middle);
  add(END, spec.end);
  add(FORBIDDEN, spec.forbidden);
  add(NOSUGGEST, spec.nosuggest);
  add(KNOWN_MISSPELLING, spec.known);
  add(HISTORICAL, spec.hist);
  add(REVIEWED, spec.rev);
  if (spec.official) p = setOfficial(p);
  return p >>> 0;
}

// Fake artifact: entries are [word, spec]. Returns the reader, the payload table and the fake engine functions.
function fakeEngine(entries, { knownMisspellings = {} } = {}) {
  const { bytes } = buildDafsa(entries.map(([word], index) => [word, index]));
  const dafsa = createDafsa(bytes);
  const payloads = new Uint32Array(entries.length);
  entries.forEach(([, spec], index) => { payloads[index] = payloadOf(spec); });
  const standaloneAt = (w, r) => {
    const value = dafsa.lookup(w);
    return value >= 0 && validForm(payloads[value], r, w);
  };
  const isValid = (w, region) => {
    const r = regionIndex(region);
    const value = dafsa.lookup(w);
    if (value >= 0) return validForm(payloads[value], r, w);
    // Naive compound rule: BEGIN part + linking element + END part (no hyphen, no capital at the seam).
    for (const link of ['', 's', 'es', 'n', 'en', 'e', 'er']) {
      for (let p = 2; p <= w.length - link.length - 2; p++) {
        if (w.slice(p, p + link.length) !== link) continue;
        const left = dafsa.lookup(w.slice(0, p));
        const right = dafsa.lookup(w.slice(p + link.length));
        if (left >= 0 && right >= 0 && compoundRole(payloads[left], BEGIN, r) && compoundRole(payloads[right], END, r)) return true;
      }
    }
    // All-caps input: like the engine (casing.mjs candidatesFor), the lower-case and init-cap variants count.
    // Upper-casing is per code point (ß stays ß, unlike String.prototype.toUpperCase).
    if (w.length >= 2 && w === [...w].map(upperChar).join('') && w !== w.toLowerCase()) {
      const lower = w.toLowerCase();
      return standaloneAt(lower, r) || standaloneAt(initCap(lower), r);
    }
    if (w.includes('-')) {
      const parts = w.split('-');
      return parts.length >= 2 && parts.every(part => part.length >= 2 && standaloneAt(part, r));
    }
    return false;
  };
  const analyze = (w) => {
    if (Object.prototype.hasOwnProperty.call(knownMisspellings, w)) return { valid: false, status: 'known_misspelling', form: w };
    const value = dafsa.lookup(w);
    if (value >= 0 && has(payloads[value], HISTORICAL, 0)) return { valid: false, status: 'historical', form: w };
    return { valid: false, status: 'misspelled', form: w };
  };
  return { dafsa, payloads, isValid, analyze };
}

// Shared lexicon for the tests. Standard spellings: DE, AT and CH unless the spec says otherwise.
const LEXICON = [
  ['Baum', { std: 'DAC' }],
  ['Bär', { std: 'DAC' }],
  ['Das', { std: 'DAC' }],
  ['Fase', { std: 'DAC' }],
  ['Garten', { std: 'DAC' }],
  ['Haus', { std: 'DAC' }],
  ['Hund', { std: 'DAC' }],
  ['Hunt', { std: 'DAC', nosuggest: 'DAC' }],
  ['Jahr', { std: 'DAC' }],
  ['Maus', { std: 'DAC' }],
  ['Schule', { std: 'DAC' }],
  ['Tear', { std: 'DAC', forbidden: 'DAC' }],
  ['Tür', { std: 'DAC' }],
  ['Straße', { std: 'DA' }],
  ['Strasse', { std: 'C' }],
  ['das', { std: 'DAC' }],
  ['separat', { std: 'DAC' }],
  ['seperat', { known: 'DAC' }],
  ['Schön', { std: 'DAC' }],
  ['Hans', { std: 'DAC' }],
  ['Hut', { std: 'DAC' }],
  ['Tag', { std: 'DAC' }],
];

const KNOWN = { seperat: 'separat' };

function makeSuggester({ extraEntries = [], meta = {}, knownMisspellings = KNOWN } = {}) {
  const engine = fakeEngine([...LEXICON, ...extraEntries], { knownMisspellings });
  const suggester = createSuggester({
    isValid: engine.isValid,
    analyze: engine.analyze,
    dafsa: engine.dafsa,
    payloads: engine.payloads,
    meta,
  });
  return { suggester, engine };
}

const DE_META = {
  DE: {
    rep: [['ph', 'f']], map: [['ae', 'ä'], ['ss', 'ß']], try: 'enisratdhulcgmobwfkzpvjyxqäöüß', knownMisspellings: KNOWN, keyboard: 'qwertz-de',
    historicalSpellings: { 'Fluß': 'Fluss' },
  },
  AT: { rep: [], map: [['ae', 'ä'], ['ss', 'ß']], try: 'enisratdhulcgmobwfkzpvjyxqäöüß', knownMisspellings: KNOWN, keyboard: 'qwertz-de' },
  CH: { rep: [], map: [['ae', 'ä']], try: 'enisratdhulcgmobwfkzpvjyxqäöü', knownMisspellings: KNOWN, keyboard: 'qwertz-ch' },
};

test('compound: a linking element inserted at the boundary (fugen) gives Liebesbrief for Liebebrief', () => {
  const { suggester } = makeSuggester({
    meta: DE_META,
    extraEntries: [['Liebe', { std: 'DAC', begin: 'DAC' }], ['brief', { end: 'DAC' }]],
  });
  const out = suggester.suggest('Liebebrief', 'DE', { limit: 8 });
  assert.ok(out.includes('Liebesbrief'), out.join(', '));
});

test('keyboard: DE neighbour table matches the bench corpus table', () => {
  // Snapshot of runs/speller-bench/corpus-summary.json keyboardNeighbours (QWERTZ, lower-case letters).
  const snapshot = [
    'a: q s w y', 'b: g h n v', 'c: d f v x', 'd: c e f r s x', 'e: d r s w', 'f: c d g r t v',
    'g: b f h t v z', 'h: b g j n u z', 'i: j k o u', 'j: h i k m n u', 'k: i j l m o', 'l: k o p ö',
    'm: j k n', 'n: b h j m', 'o: i k l p', 'p: l o ö ü', 'q: a w', 'r: d e f t', 's: a d e w x y',
    't: f g r z', 'u: h i j z', 'v: b c f g', 'w: a e q s', 'x: c d s y', 'y: a s x', 'z: g h t u',
    'ä: ö ü', 'ö: l p ä ü', 'ü: p ä ö',
  ];
  const table = keyboardNeighbours('qwertz-de');
  const text = [...table.keys()].sort().map(k => `${k}: ${table.get(k).join(' ') || '-'}`);
  assert.deepEqual(text, [...snapshot].sort());
});

test('keyboard: CH layout adds the è key after ü and has no ß', () => {
  assert.deepEqual([...KEYBOARD_LAYOUTS], ['qwertz-de', 'qwertz-ch']);
  const ch = keyboardNeighbours('qwertz-ch');
  assert.ok(ch.get('ü').includes('è'));
  assert.ok(!ch.has('ß'));
  assert.throws(() => keyboardNeighbours('qwertz-xx'), RangeError);
});

test('known misspelling is suggestion 1, whatever the cost', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('seperat', 'DE', { limit: 4 });
  assert.equal(out[0], 'separat');
});

test('known misspelling without a meta entry gets no forced suggestion', () => {
  const { suggester } = makeSuggester({ meta: { DE: { try: 'enisratdhulcgmobwfkzpvjyxqäöüß' } }, knownMisspellings: {} });
  const out = suggester.suggest('seperat', 'DE', { limit: 8 });
  assert.ok(!out.includes('seperat'));
});

test('case fix: lower-case input gets its init-cap variant first (cost 0.1)', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  assert.equal(suggester.suggest('haus', 'DE')[0], 'Haus');
  // ALL-CAPS input is valid here: its suggestions stay upper-case (no 'Haus' for 'HAUS').
  assert.ok(suggester.suggest('HAUS', 'DE', { limit: 8 }).every(w => w === w.toUpperCase()));
});

test('ALLCAP input: candidates are upper-cased when the upper-case form is valid', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('HAUSS', 'DE', { limit: 8 });
  assert.equal(out[0], 'HAUS');
  assert.ok(out.every(w => w === w.toUpperCase()), `all upper-case: ${out.join(', ')}`);
});

test('INITCAP input keeps the capital and gets the expected correction', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('Hous', 'DE', { limit: 8 });
  assert.equal(out[0], 'Haus');
  assert.equal(out[0][0], 'H');
});

test('cost order: doubled-letter deletion (0.6) before a try substitution', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  // Hauss -> Haus by deleting one letter of the double ss (0.6); every other candidate costs at least 0.7.
  const out = suggester.suggest('Hauss', 'DE', { limit: 8 });
  assert.equal(out[0], 'Haus');
});

test('transposition (0.7) suggests the swapped word first', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  assert.equal(suggester.suggest('Hasu', 'DE')[0], 'Haus');
});

test('keyboard neighbour substitution (0.8) beats a plain try substitution (1.0)', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  // 'Hunf': f is a QWERTZ neighbour of d and t. Hund (neighbour, 0.8) is a standalone word; Hunt is NOSUGGEST.
  const out = suggester.suggest('Hunf', 'DE', { limit: 8 });
  assert.equal(out[0], 'Hund');
  assert.ok(!out.includes('Hunt'), 'NOSUGGEST form excluded');
});

test('NOSUGGEST and FORBIDDEN forms are never suggested', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('Tar', 'DE', { limit: 8 });
  assert.ok(!out.includes('Tear'), 'FORBIDDEN form excluded');
  const out2 = suggester.suggest('Hunx', 'DE', { limit: 8 });
  assert.ok(!out2.includes('Hunt'), 'NOSUGGEST form excluded');
  assert.ok(out2.includes('Hund'));
});

test('REP replacement (0.5) at every occurrence', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  assert.equal(suggester.suggest('Phase', 'DE')[0], 'Fase');
});

test('MAP equivalence (0.4): ae -> ä and ss -> ß, in both directions', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  assert.equal(suggester.suggest('Baer', 'DE')[0], 'Bär');
  assert.equal(suggester.suggest('Strasse', 'DE')[0], 'Straße');
});

test('sharp-s variants are not offered in CH (no ß there)', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('Strase', 'CH', { limit: 8 });
  assert.ok(!out.includes('Straße'), 'Straße is not valid in CH');
});

test('split into two words: "Das Jahr" (1.2) ranks before the hyphen join "Das-Jahr" (at least 1.25)', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('Dasjahr', 'DE', { limit: 8 });
  assert.ok(out.includes('Das Jahr'), `split with space in ${out.join(', ')}`);
  assert.ok(out.includes('Das-Jahr'), `split with hyphen in ${out.join(', ')}`);
  assert.ok(out.indexOf('Das Jahr') < out.indexOf('Das-Jahr'));
});

test('hyphens: never at the start or end of a suggestion, never in an edit unless both parts are standalone words', () => {
  const { suggester } = makeSuggester({
    meta: { DE: { try: 'enisratdhulcgmobwfkzpvjyxqäöüß-.', keyboard: 'qwertz-de' } },
  });
  // "Haus-" and "-Tag" would be insertions of '-' next to Haus / Tag; they are not suggestions.
  const out = suggester.suggest('Hauss', 'DE', { limit: 8 });
  assert.ok(out.every(w => !w.startsWith('-') && !w.endsWith('-')), out.join(', '));
  const out2 = suggester.suggest('Tagx', 'DE', { limit: 8 });
  assert.ok(out2.every(w => !w.startsWith('-') && !w.endsWith('-')), out2.join(', '));
});

test('case shape: no upper-case letter inside a word for a Strasse-type input (no "STRASSE" for "Strasse")', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const out = suggester.suggest('Strasse', 'DE', { limit: 8 });
  assert.ok(!out.includes('STRASSE'), out.join(', '));
  assert.ok(out.every(w => w !== w.toUpperCase() || w.length === 1), out.join(', '));
});

test('distance 2 is used when the cheap candidates do not fill the list', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  // Two substitutions away from Haus (x -> a and x -> u is not a neighbour, so both are try substitutions).
  const out = suggester.suggest('Hxxs', 'DE', { limit: 8 });
  assert.ok(out.includes('Haus'), `distance-2 candidate in ${out.join(', ')}`);
});

// Reference weighted distance, full matrix, same operation costs as suggest.mjs (lower-case letters only).
function referenceWeight(word, dictWord, tryChars, neighbours) {
  const W = [...word];
  const P = [...dictWord];
  const n = W.length;
  const m = P.length;
  const del = (j) => ((j > 0 && W[j] === W[j - 1]) || (j < n - 1 && W[j] === W[j + 1]) ? 0.6 : 1.0);
  const ins = (c, prev) => (tryChars.has(c) ? (prev === c ? COST.INSERT_DOUBLE : COST.INSERT) : Infinity);
  const sub = (wc, dc) => {
    if (wc === dc) return 0;
    if (neighbours.get(wc)?.includes(dc)) return 0.8;
    return tryChars.has(dc) ? 1.0 : Infinity;
  };
  const D = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(Infinity));
  D[0][0] = 0;
  for (let j = 1; j <= n; j++) D[0][j] = D[0][j - 1] + del(j - 1);
  for (let i = 1; i <= m; i++) {
    D[i][0] = D[i - 1][0] + ins(P[i - 1], P[i - 2]);
    for (let j = 1; j <= n; j++) {
      let v = Math.min(
        D[i - 1][j - 1] + sub(W[j - 1], P[i - 1]),
        D[i - 1][j] + ins(P[i - 1], P[i - 2]),
        D[i][j - 1] + del(j - 1),
      );
      if (i >= 2 && j >= 2 && P[i - 1] === W[j - 2] && P[i - 2] === W[j - 1]) v = Math.min(v, D[i - 2][j - 2] + 0.7);
      D[i][j] = v;
    }
  }
  return D[m][n];
}

test('distance 2: the DAFSA walk finds exactly the dictionary words within weight 2.0 (reference DP)', () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzäöü';
  const tryString = alphabet;
  let seed = 20261009;
  const rand = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // A small letter set makes the dictionary dense enough for many distance-2 hits.
  const dictAlphabet = 'aeinrstlküä';
  const randomWord = (min, max) => {
    const len = min + Math.floor(rand() * (max - min + 1));
    let w = '';
    for (let i = 0; i < len; i++) w += dictAlphabet[Math.floor(rand() * dictAlphabet.length)];
    return w;
  };
  const dictWords = new Set();
  while (dictWords.size < 300) dictWords.add(randomWord(4, 8));
  const words = [...dictWords].sort();
  const engine = fakeEngine(words.map(w => [w, { std: 'DAC' }]));
  const meta = { DE: { try: tryString, keyboard: 'qwertz-de' } };
  const suggester = createSuggester({ isValid: engine.isValid, analyze: engine.analyze, dafsa: engine.dafsa, payloads: engine.payloads, meta });
  const tryChars = new Set(tryString);
  const neighbours = keyboardNeighbours('qwertz-de');

  let checkedQueries = 0;
  let expectedTotal = 0;
  for (let q = 0; q < 150; q++) {
    // Query: a dictionary word with 1..3 random edits, length kept in 4..30.
    let query = words[Math.floor(rand() * words.length)];
    const edits = 1 + Math.floor(rand() * 3);
    for (let e = 0; e < edits; e++) {
      const at = Math.floor(rand() * query.length);
      const kind = rand();
      if (kind < 0.4) query = query.slice(0, at) + alphabet[Math.floor(rand() * alphabet.length)] + query.slice(at + 1);
      else if (kind < 0.7) query = query.slice(0, at) + query.slice(at + 1);
      else query = query.slice(0, at) + alphabet[Math.floor(rand() * alphabet.length)] + query.slice(at);
    }
    if (query.length < 4 || query.length > 30 || dictWords.has(query)) continue;
    const expected = words.filter(w => referenceWeight(query, w, tryChars, neighbours) <= 2.0 + 1e-9).sort();
    const out = suggester.suggest(query, 'DE', { limit: 1000, budgetMs: 5000 });
    const dictOut = out.filter(w => dictWords.has(w)).sort();
    assert.deepEqual(dictOut, expected, `query ${query}`);
    checkedQueries++;
    expectedTotal += expected.length;
  }
  assert.ok(checkedQueries >= 30, `checked ${checkedQueries} queries`);
  assert.ok(expectedTotal >= 100, `expected dictionary hits in total: ${expectedTotal}`);
});

test('output: unique, never the input, at most limit, deterministic', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  const a = suggester.suggest('Haus', 'DE', { limit: 5 });
  const b = suggester.suggest('Haus', 'DE', { limit: 5 });
  assert.deepEqual(a, b);
  assert.ok(a.length <= 5);
  assert.equal(new Set(a).size, a.length);
  assert.ok(!a.includes('Haus'));
  const wrong = suggester.suggest('Hauz', 'DE', { limit: 3 });
  assert.ok(wrong.length <= 3);
  assert.equal(new Set(wrong).size, wrong.length);
  assert.ok(!wrong.includes('Hauz'));
});

test('limit 0 and empty / over-long input return nothing', () => {
  const { suggester } = makeSuggester({ meta: DE_META });
  assert.deepEqual(suggester.suggest('Hous', 'DE', { limit: 0 }), []);
  assert.deepEqual(suggester.suggest('', 'DE'), []);
  assert.deepEqual(suggester.suggest('x'.repeat(101), 'DE'), []);
  assert.deepEqual(suggester.suggest(12345, 'DE'), []);
  assert.throws(() => suggester.suggest('Hous', 'DE', { limit: -1 }), RangeError);
});

test('array-shaped meta gives the same result as the keyed form', () => {
  const keyed = makeSuggester({ meta: DE_META }).suggester.suggest('Phase', 'DE', { limit: 8 });
  const arr = makeSuggester({ meta: [DE_META.DE, DE_META.AT, DE_META.CH] }).suggester.suggest('Phase', 'DE', { limit: 8 });
  assert.deepEqual(arr, keyed);
});

test('budget: the work budget stops generation after a fixed number of validations, whatever the speed', () => {
  const engine = fakeEngine(LEXICON);
  let calls = 0;
  const countingIsValid = (w, region) => {
    calls++;
    return engine.isValid(w, region);
  };
  const suggester = createSuggester({ isValid: countingIsValid, analyze: engine.analyze, dafsa: engine.dafsa, payloads: engine.payloads, meta: DE_META });
  const unlimited = suggester.suggest('Hxxsabcdef', 'DE', { limit: 8, budgetMs: 5000 });
  const callsUnlimited = calls;
  calls = 0;
  const out = suggester.suggest('Hxxsabcdef', 'DE', { limit: 8, budgetMs: 0 });
  assert.ok(Array.isArray(out));
  assert.equal(suggester.lastCallStats().budgetHit, true);
  assert.ok(calls < callsUnlimited, `isValid calls ${calls} against ${callsUnlimited} without a budget`);
  assert.deepEqual(suggester.suggest('Hxxsabcdef', 'DE', { limit: 8, budgetMs: 5000 }), unlimited);
});

test('cancellation: a pre-aborted signal throws AbortError, an abort during the call throws too', () => {
  const { suggester, engine } = makeSuggester({ meta: DE_META });
  const pre = new AbortController();
  pre.abort();
  assert.throws(() => suggester.suggest('Hous', 'DE', { signal: pre.signal }), (error) => error.name === 'AbortError');

  // The first analyze() call (step 1 of suggest) aborts; the next step checks the signal and throws.
  const controller = new AbortController();
  const abortingAnalyze = (w, region) => {
    controller.abort();
    return engine.analyze(w, region);
  };
  const live = createSuggester({ isValid: engine.isValid, analyze: abortingAnalyze, dafsa: engine.dafsa, payloads: engine.payloads, meta: DE_META });
  assert.throws(() => live.suggest('Hxxsabc', 'DE', { signal: controller.signal }), (error) => error.name === 'AbortError');
});

test('validation cap and dependencies are checked', () => {
  const engine = fakeEngine(LEXICON);
  assert.throws(() => createSuggester({ analyze: engine.analyze, dafsa: engine.dafsa, payloads: engine.payloads }), TypeError);
  assert.throws(() => createSuggester({ isValid: engine.isValid, dafsa: engine.dafsa, payloads: engine.payloads }), TypeError);
});

test('integration: real engine core (createOrthos) as isValid and analyze', () => {
  const entries = [
    ['Haus', 0], ['Hund', 1], ['Maus', 2], ['Tür', 3], ['Haustür', 4], ['Garten', 5], ['das', 6], ['Jahr', 7],
  ];
  const payloadList = [
    payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }),
    payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }), payloadOf({ std: 'DAC' }),
  ];
  const { bytes } = buildDafsa(entries);
  const payloadBytes = new Uint8Array(payloadList.length * 4);
  const view = new DataView(payloadBytes.buffer);
  payloadList.forEach((p, i) => view.setUint32(i * 4, p, true));
  const orthos = createOrthos({ dafsaBytes: bytes, payloadBytes, meta: { artifactVersion: 'it-1', compoundMin: 2, maxCompoundParts: 12, breakChars: ['-'], checkSharps: true } });
  const dafsa = createDafsa(bytes);
  const payloads = new Uint32Array(payloadList);
  const suggester = createSuggester({
    isValid: (w, region) => orthos.check(w, region),
    analyze: (w, region) => orthos.analyze(w, region),
    dafsa,
    payloads,
    meta: { DE: { rep: [], map: [['ae', 'ä']], try: 'enisratdhulcgmobwfkzpvjyxqäöüß', keyboard: 'qwertz-de' } },
  });
  assert.equal(suggester.suggest('Hous', 'DE')[0], 'Haus');
  assert.equal(suggester.suggest('haus', 'DE')[0], 'Haus');
  // One inserted letter from the dictionary word Haustür (a standalone entry in this artifact).
  assert.ok(suggester.suggest('Hausttür', 'DE').includes('Haustür'));
  assert.ok(suggester.suggest('dasjahr', 'DE', { limit: 8 }).includes('das Jahr'));
  assert.ok(suggester.suggest('Hauss', 'DE').includes('Haus'));
});

test('historical spelling: "Fluß" gets its reformed form "Fluss" as suggestion 1 (meta.historicalSpellings)', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['Fluss', { std: 'DAC' }], ['Fluß', { hist: 'DAC' }]] });
  assert.equal(suggester.suggest('Fluß', 'DE', { limit: 8 })[0], 'Fluss');
});

test('ß written ss (cost 0.3 in DE): "Schloß" gets "Schloss" first', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['Schloss', { std: 'DAC' }]] });
  assert.equal(suggester.suggest('Schloß', 'DE', { limit: 8 })[0], 'Schloss');
});

test('CH: every ß is written ss (cost 0.2), also inside a compound that isValid accepts ("Spaßvogel" to "Spassvogel")', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['Spass', { std: 'C', begin: 'C' }], ['vogel', { end: 'C' }]] });
  assert.equal(suggester.suggest('Spaßvogel', 'CH', { limit: 8 })[0], 'Spassvogel');
});

test('case fix for mixed-case input: "BahnTür" gets the compound "Bahntür" (isValid), cost 0.1', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['Bahn', { std: 'DAC', begin: 'DAC' }], ['tür', { end: 'DAC' }]] });
  assert.equal(suggester.suggest('BahnTür', 'DE', { limit: 8 })[0], 'Bahntür');
});
test('equal cost: the candidate that keeps the input initial case comes first ("beissen" gives "beißen" before "Beißen")', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['beißen', { std: 'DAC' }], ['Beißen', { std: 'DAC' }]] });
  const out = suggester.suggest('beissen', 'DE', { limit: 8 });
  assert.equal(out[0], 'beißen', out.join(', '));
  assert.equal(out[1], 'Beißen', out.join(', '));
});

test('D1: lower-case compound gets its init-cap whole word first ("bahntür" -> "Bahntür", isValid, cost 0.5)', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['Bahn', { std: 'DAC', begin: 'DAC' }], ['tür', { end: 'DAC' }]] });
  assert.equal(suggester.suggest('bahntür', 'DE', { limit: 8 })[0], 'Bahntür');
});

test('D2: a valid part is walked too ("Netzkarrte" -> "Netzkarte": "karrte" is valid, "karte" is found by its walk)', () => {
  const { suggester } = makeSuggester({
    meta: DE_META,
    extraEntries: [['Netz', { std: 'DAC', begin: 'DAC' }], ['karrte', { std: 'DAC', end: 'DAC' }], ['karte', { std: 'DAC', end: 'DAC' }]],
  });
  // Found, not necessarily first: a correction of a valid part costs 0.5 more (linker insertions at 1.0 come first here).
  const out = suggester.suggest('Netzkarrte', 'DE', { limit: 20 });
  assert.ok(out.includes('Netzkarte'), out.join(', '));
});

// ---- The real orthos-de artifact (D1-D3 need the real lexicon: long compounds and inflected valid parts) ----
const ARTIFACT_DIR = fileURLToPath(new URL('../lexicon/runtime/orthos-de', import.meta.url));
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
const artifactSuggester = createSuggester({
  isValid: (w, region) => artifactOrthos.check(w, region),
  analyze: (w, region) => artifactOrthos.analyze(w, region),
  dafsa: createDafsa(artifactBytes),
  payloads: artifactPayloads,
  meta: artifactMeta,
});

// Budget 5000 ms: the test checks the ranking, not the time (the 100 ms budget is checked by a separate probe run).
const RANK_BUDGET = { limit: 8, budgetMs: 5000 };

test('D1 (artifact): lower-case compounds get the init-cap whole word first; "wiederspiegeln" keeps "widerspiegeln" first', () => {
  assert.equal(artifactSuggester.suggest('haustürschlüssel', 'DE', RANK_BUDGET)[0], 'Haustürschlüssel');
  assert.equal(artifactSuggester.suggest('autobahnraststätte', 'DE', RANK_BUDGET)[0], 'Autobahnraststätte');
  assert.equal(artifactSuggester.suggest('wiederspiegeln', 'DE', RANK_BUDGET)[0], 'widerspiegeln');
});

test('D2 (artifact): a part that is valid (karrte, kabbel, kür) is walked too', () => {
  assert.equal(artifactSuggester.suggest('Netzwerkkarrte', 'DE', RANK_BUDGET)[0], 'Netzwerkkarte');
  assert.equal(artifactSuggester.suggest('Druckerkabbel', 'DE', RANK_BUDGET)[0], 'Druckerkabel');
  assert.equal(artifactSuggester.suggest('Stromkabbel', 'DE', RANK_BUDGET)[0], 'Stromkabel');
  assert.equal(artifactSuggester.suggest('Ladekabbel', 'DE', RANK_BUDGET)[0], 'Ladekabel');
  assert.ok(artifactSuggester.suggest('Kühlschrankkür', 'DE', RANK_BUDGET).includes('Kühlschranktür'));
});

test('D3 (artifact): long compounds (23 units) are found: the middle step runs before the two-operation walks', () => {
  assert.equal(artifactSuggester.suggest('Bundesverfasungsgericht', 'DE', RANK_BUDGET)[0], 'Bundesverfassungsgericht');
  assert.equal(artifactSuggester.suggest('Europameisteschaft', 'DE', RANK_BUDGET)[0], 'Europameisterschaft');
});

test('S4-1 (artifact): a right part that is a compound only in its init-cap form ("gartenplatz" as "Gartenplatz") is valid', () => {
  assert.equal(artifactSuggester.suggest('Kindrgartenplatz', 'DE', RANK_BUDGET)[0], 'Kindergartenplatz');
  assert.equal(artifactSuggester.suggest('Kinedrgartenplatz', 'DE', RANK_BUDGET)[0], 'Kindergartenplatz');
  assert.equal(artifactSuggester.suggest('Lebnsmittelgeschäft', 'DE', RANK_BUDGET)[0], 'Lebensmittelgeschäft');
  assert.equal(artifactSuggester.suggest('Fuerwehrauto', 'DE', RANK_BUDGET)[0], 'Feuerwehrauto');
  assert.equal(artifactSuggester.suggest('Farradhelm', 'DE', RANK_BUDGET)[0], 'Fahrradhelm');
  assert.equal(artifactSuggester.suggest('Wochnendausflug', 'DE', RANK_BUDGET)[0], 'Wochenendausflug');
});

test('S4-2 (artifact): a poor candidate of cost 2.0 does not hide the middle-part compound ("Schreibtichlampe", "Fahradhelm")', () => {
  // Schreibtichlampe: "Schreibschlampe" (cost 2.0) used to close the middle-step gate (cost <= 2.2); the gate is 1.0 now.
  assert.ok(artifactSuggester.suggest('Schreibtichlampe', 'DE', RANK_BUDGET).slice(0, 5).includes('Schreibtischlampe'));
  assert.ok(artifactSuggester.suggest('Scheibtischlampe', 'DE', RANK_BUDGET).slice(0, 5).includes('Schreibtischlampe'));
  assert.ok(artifactSuggester.suggest('Fahradhelm', 'DE', RANK_BUDGET).slice(0, 5).includes('Fahrradhelm'));
});

test('S4-3 (artifact): a correct compound with a missing letter stays first ("Krankenvesicherungskarte")', () => {
  // Guard for S4-1 and S4-2: both rules add candidates; this word must keep its rank 1.
  assert.equal(artifactSuggester.suggest('Krankenvesicherungskarte', 'DE', RANK_BUDGET)[0], 'Krankenversicherungskarte');
});

// ---- T2 (A1-A3): symmetric n-gram similarity, prefix cap 2, umlaut guard, as tie-breaks at equal cost ----
test('A1: sim is symmetric Dice over bigrams and trigrams with a capped prefix and suffix (pinned values)', () => {
  assert.equal(sim('Haus', 'Haus'), 1.3);
  assert.equal(sim('Haus', 'Maus'), 0.733);
  // A candidate that keeps the input's own letters gains no more than the same candidate read the other way round.
  assert.equal(sim('Haus', 'Maus'), sim('Maus', 'Haus'));
});

test('A3: the prefix bonus counts at most two shared units: "Farradhelm" -> "Fahrradhelm" beats "Farbradhelm" on the artifact', () => {
  // The dice of the two candidates are equal; a longer shared prefix ("Far") must not decide it.
  assert.equal(artifactSuggester.suggest('Farradhelm', 'DE', RANK_BUDGET)[0], 'Fahrradhelm');
});

test('A2: umlaut guard: "ernahren" gets "ernähren" before "erfahren" at equal cost (the baseline gives erfahren)', () => {
  const { suggester } = makeSuggester({ meta: DE_META, extraEntries: [['ernähren', { std: 'DAC' }], ['erfahren', { std: 'DAC' }]] });
  const out = suggester.suggest('ernahren', 'DE', { limit: 8 });
  assert.equal(out[0], 'ernähren', out.join(', '));
});
