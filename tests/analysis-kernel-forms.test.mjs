// W8 M1-K: contract test of the new kernel function `analyzeWords` of the adapter (language-engine/orthos-grammar/kernel.mjs).
// `bitgleich-all` compares two WASM builds and does not call the adapter, so it is no evidence for this function. This file
// pins what the function promises: inputs and outputs, the failure cases, and that it uses the instance the adapter already holds
// (the exports it was given), asks it only through `analyze_word`, creates no second instance and no per-call memory.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { ORTHOS_GRAMMAR_PINS } from '../desktop/orthos-grammar-loader.mjs';
import { loadLexicalData } from '../language-engine/context/lexical-data.mjs';
import { createGrammarKernel } from '../language-engine/orthos-grammar/kernel.mjs';

const WASM = new URL('../language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm', import.meta.url);
const wasmBytes = new Uint8Array(await readFile(WASM));
const data = await loadLexicalData();
assert.equal(data.status, 'ok');
const microtask = () => Promise.resolve();

/** A kernel on an instance whose exports are observed; `replace` swaps single exports (failure injection). */
async function observedKernel(replace = {}) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const real = instance.exports;
  const calls = { analyze_word: 0, alloc: 0, set_declared: [], init: 0 };
  const exports = {
    ...real,
    init: (...args) => (calls.init++, real.init(...args)),
    alloc: (len) => (calls.alloc++, real.alloc(len)),
    set_declared: (ptr, len) => (calls.set_declared.push(len), real.set_declared(ptr, len)),
    analyze_word: (...args) => (calls.analyze_word++, real.analyze_word(...args)),
    ...replace,
  };
  const kernel = await createGrammarKernel({
    wasmBytes,
    dictBytes: data.dictBytes,
    synthBytes: data.synthBytes,
    reviewedBytes: new Uint8Array(0),
    pin: { buildRevision: ORTHOS_GRAMMAR_PINS.buildRevision }, // with given exports the file hash is not checkable
    exports,
  });
  assert.equal(kernel.status.ready, true, kernel.status.reason);
  return { kernel, calls, real };
}
const ask = (kernel, words, options = {}) => kernel.analyzeWords(words, { region: 'de-DE', yieldPoint: microtask, ...options });

describe('analyzeWords: inputs and outputs', () => {
  test('one result per word in the order of the words; a result has the flags (a number) and the candidates of the lexicon', async () => {
    const { kernel } = await observedKernel();
    const answer = await ask(kernel, [{ word: 'ging' }, { word: 'xyzzyqq' }, { word: 'Haus', sentenceInitial: true }]);
    assert.equal(answer.status, 'ok');
    assert.deepEqual(Object.keys(answer).sort(), ['results', 'status']);
    assert.equal(answer.results.length, 3);
    for (const result of answer.results) {
      assert.deepEqual(Object.keys(result).sort(), ['candidates', 'flags']);
      assert.equal(Number.isInteger(result.flags) && result.flags >= 0 && result.flags <= 0xffff, true);
      for (const candidate of result.candidates) {
        assert.deepEqual(Object.keys(candidate).sort(), ['flags', 'lemma', 'regions', 'source', 'tagRaw']);
        assert.equal(typeof candidate.lemma, 'string');
        assert.equal(typeof candidate.tagRaw, 'string');
      }
    }
    assert.deepEqual(answer.results[0].candidates.map((c) => c.lemma), ['gehen', 'gehen']);
    assert.deepEqual(answer.results[1].candidates, []);
    assert.ok(answer.results[2].candidates.length >= 2, 'a capitalised word at the start of a sentence is read in both spellings');
  });

  test('sentenceInitial defaults to false and changes the result of a capitalised word; an empty list is a valid question', async () => {
    const { kernel } = await observedKernel();
    const [inside, initial, byDefault] = (await ask(kernel, [{ word: 'Haus', sentenceInitial: false }, { word: 'Haus', sentenceInitial: true }, { word: 'Haus' }])).results;
    assert.deepEqual(byDefault, inside);
    assert.notDeepEqual(initial, inside);
    assert.deepEqual(await ask(kernel, []), { status: 'ok', results: [] });
  });

  test('the region is passed to the core (de-AT, de-CH, de-DE); the answer for the same form is deterministic', async () => {
    const { kernel } = await observedKernel();
    for (const region of ['de-DE', 'de-AT', 'de-CH']) {
      const answer = await kernel.analyzeWords([{ word: 'ging' }], { region, yieldPoint: microtask });
      assert.equal(answer.status, 'ok', region);
    }
    const a = await ask(kernel, [{ word: 'sah' }]);
    const b = await ask(kernel, [{ word: 'sah' }]);
    assert.deepEqual(a, b);
  });

  test('the words are not changed by the call, and a word with more than 80 units is flagged too long instead of being analysed', async () => {
    const { kernel, calls } = await observedKernel();
    const words = [{ word: 'ging' }, { word: 'x'.repeat(81) }];
    const copy = structuredClone(words);
    const answer = await ask(kernel, words);
    assert.deepEqual(words, copy);
    assert.equal(answer.results[1].flags & 16, 16);
    assert.equal(calls.analyze_word, 1, 'only the first word reached the core');
  });
});

describe('analyzeWords: failure cases', () => {
  test('wrong input is a TypeError (rejection) and does not poison the queue of the adapter', async () => {
    const { kernel } = await observedKernel();
    for (const bad of ['ging', null, undefined, [{}], [{ word: 5 }], [null], [{ word: 'ging' }, { sentenceInitial: true }]])
      await assert.rejects(ask(kernel, bad), { name: 'TypeError', message: 'words' });
    assert.equal((await ask(kernel, [{ word: 'ging' }])).status, 'ok', 'the next call works');
  });

  test('English is not applicable, an unknown region unavailable; neither reaches the core', async () => {
    const { kernel, calls } = await observedKernel();
    assert.deepEqual(await kernel.analyzeWords([{ word: 'ging' }], { region: 'en' }), { status: 'not-applicable', reason: 'region', results: [] });
    assert.deepEqual(await kernel.analyzeWords([{ word: 'ging' }], { region: 'xx' }), { status: 'unavailable', reason: 'region', results: [] });
    assert.deepEqual(await kernel.analyzeWords([{ word: 'ging' }], {}), { status: 'unavailable', reason: 'region', results: [] });
    assert.equal(calls.analyze_word, 0);
  });

  test('a disposed adapter is unavailable with the reason; an abort before the start and between slices is honoured', async () => {
    const { kernel } = await observedKernel();
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(await ask(kernel, [{ word: 'ging' }], { signal: controller.signal }), { status: 'aborted', reason: 'aborted', results: [] });
    const later = new AbortController();
    const many = Array.from({ length: 600 }, () => ({ word: 'ging' }));
    const aborted = await ask(kernel, many, { signal: later.signal, yieldPoint: async () => later.abort() });
    assert.equal(aborted.status, 'aborted');
    assert.deepEqual(aborted.results, [], 'no partial answer is delivered');
    kernel.dispose();
    assert.deepEqual(await ask(kernel, [{ word: 'ging' }]), { status: 'unavailable', reason: 'disposed', results: [] });
  });

  test('a core without the export, or one that reports an error code, makes the answer unavailable, not an exception', async () => {
    const without = await observedKernel({ analyze_word: undefined });
    assert.deepEqual(await ask(without.kernel, [{ word: 'ging' }]), { status: 'unavailable', reason: 'lexical-unsupported', results: [] });
    const failing = await observedKernel({ analyze_word: () => -5 });
    assert.deepEqual(await ask(failing.kernel, [{ word: 'ging' }]), { status: 'unavailable', reason: 'lexical:-5', results: [] });
    assert.equal((await failing.kernel.checkWindow({ text: 'Er kam.', region: 'de-DE', epoch: 0, ...ID })).status, 'ok', 'the checks still work');
  });
});

const ID = {
  sourceIdentity: { projectId: 'p', sessionEpoch: 's', projectIncarnation: 'i', documentId: 'scene:a', textGeneration: 1 },
  configurationId: 'c', configurationRevision: 'r', utilityIncarnation: 'u',
};

describe('analyzeWords: the instance of the adapter', () => {
  test('it asks the exports the adapter was given, and nothing else: no second instance, one word buffer for all calls', async () => {
    const { kernel, calls, real } = await observedKernel();
    const instantiate = WebAssembly.instantiate;
    let instances = 0;
    WebAssembly.instantiate = (...args) => (instances++, instantiate.apply(WebAssembly, args));
    try {
      const allocBefore = calls.alloc;
      await ask(kernel, [{ word: 'ging' }, { word: 'lief' }]);
      const first = calls.alloc - allocBefore;
      await ask(kernel, Array.from({ length: 300 }, () => ({ word: 'sah' })));
      await ask(kernel, [{ word: 'nahm' }]);
      assert.equal(first, 1, 'the word buffer is allocated once');
      assert.equal(calls.alloc - allocBefore, 1, 'and never again');
    } finally {
      WebAssembly.instantiate = instantiate;
    }
    assert.equal(instances, 0, 'no WebAssembly.instantiate');
    assert.equal(calls.analyze_word, 303, 'one core call per word, all through the exports of the adapter');
    assert.equal(calls.init, 1, 'the lexicon was loaded once, at the start of the adapter');
    assert.equal(kernel.memory().wasmBytes, real.memory.buffer.byteLength, 'the memory is the one of the instance the adapter holds');
  });

  test('it shares the instance with the checks: a check after a lookup gives the findings it gave before; a declaration held by a check is released by the lookup and bound again by the next check', async () => {
    const { kernel, calls } = await observedKernel();
    const { collectDeclaredEntries, declaredBuffer } = await import('../language-engine/context/declared.mjs');
    const declared = declaredBuffer(collectDeclaredEntries({ projectWords: ['Xyzzyqq'] }));
    const job = { text: 'Das Buch das ich suche liegt hier. Er kam nicht denn er war krank.', region: 'de-DE', epoch: 0, declared, ...ID };
    const before = await kernel.checkWindow(job);
    assert.equal(before.status, 'ok');
    assert.deepEqual(calls.set_declared.map((len) => len > 0), [true]);
    await ask(kernel, [{ word: 'ging' }]);
    assert.deepEqual(calls.set_declared.map((len) => len > 0), [true, false], 'released with an empty buffer');
    await ask(kernel, [{ word: 'lief' }]);
    assert.equal(calls.set_declared.length, 2, 'nothing to release the second time');
    const after = await kernel.checkWindow(job);
    assert.deepEqual(after.findings, before.findings);
    assert.deepEqual(calls.set_declared.map((len) => len > 0), [true, false, true], 'the check bound its declaration again');
  });
});
