// F14-S (speller artifact orthos-de-2026.12.1): the frami flag NOSUGGEST holds per dictionary entry. A form that another frami entry offers
// as a word of its own is suggested again when its rank class is 1 or more (generator: tools/speller/expand.mjs SUGGESTABLE_STANDALONE,
// build-artifact.mjs releasesNosuggest with NOSUGGEST_RELEASE_MIN_RANK = 1 in the source bundle). Rank-0 forms keep the flag (the floor),
// forms whose own entry carries the flag keep it, and so do the forms flagged by the Wiktionary overlay and the OT3 compound-free marker.
// The change touches suggestions only: no word becomes right or wrong. Invented slips of dictionary words only (de-AT, the native path).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadOrthosArtifact } from '../desktop/orthos-loader.mjs';
import { loadMorphologyArtifact } from '../desktop/morphology-loader.mjs';
import { loadLexiconDelta } from '../desktop/lexicon-delta.mjs';
import { createGermanSpelling } from '../desktop/german-spelling.mjs';
import { MORPHOLOGY as SEED_MORPHOLOGY } from '../language-engine/lexicon-runtime.mjs';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { isCompoundFreeMarked, regionIndex } from '../language-engine/orthos/payload.mjs';

const LANGUAGE = 'de-AT';
const ARTIFACT_DIR = fileURLToPath(new URL('../lexicon/runtime/orthos-de/', import.meta.url));

let shared;
// Built the way desktop/language-utility.mjs builds it (artifact, lexicon delta, morphology artifact, German spelling with morphology).
async function native() {
  shared ??= (async () => {
    const loaded = await loadOrthosArtifact();
    assert.equal(loaded.status, 'ok');
    const delta = await loadLexiconDelta();
    const morphologyArtifact = await loadMorphologyArtifact({ reviewedRecords: [...SEED_MORPHOLOGY, ...(delta.morphology ?? [])] });
    const german = createGermanSpelling({
      orthos: loaded.engine,
      status: 'ok',
      artifactVersion: loaded.revision,
      morphology: morphologyArtifact.morphology ?? null,
    });
    return { loaded, german };
  })();
  return shared;
}

async function suggestionsFor(word) {
  const { german } = await native();
  return (await german.spellingSuggestions({ word, language: LANGUAGE })).suggestions ?? [];
}

async function misspelled(words) {
  const { german } = await native();
  return (await german.checkSpelling(words, { language: LANGUAGE })).misspelled;
}

// The plan's slips: the intended form was hidden by a flagged homonym or a flagged compound-only entry of the same spelling.
const RELEASED = [
  ['bschicken', 'schicken'],
  ['warteb', 'warten'],
  ['sonderm', 'sondern'],
  ['dickke', 'dicke'],
  ['Wartne', 'Warten'],
];

for (const [slip, intended] of RELEASED) {
  test(`a form that another entry offers is suggested first again: ${slip} -> ${intended}`, async () => {
    const { loaded } = await native();
    assert.ok(loaded.engine.rankOf(intended) >= 1, `${intended} has a rank class of 1 or more`);
    assert.equal((await suggestionsFor(slip))[0], intended);
  });
}

test('forms the source itself flags, or no frami entry holds, stay as they were (Rahmen, Karten first; frisch not offered)', async () => {
  assert.equal((await suggestionsFor('rahmne'))[0], 'Rahmen');
  assert.equal((await suggestionsFor('kartne'))[0], 'Karten');
  assert.equal((await suggestionsFor('frishc')).includes('frisch'), false);
});

test('the rank floor: a rank-0 form keeps its flag and is not offered (abertausend)', async () => {
  const { loaded } = await native();
  assert.equal(loaded.engine.rankOf('abertausend'), 0);
  assert.deepEqual(await misspelled(['abertausend']), []);
  assert.equal((await suggestionsFor('abertausedn')).includes('abertausend'), false);
});

test('a sample of compound-free marked forms (MORPHOLOGY + NOSUGGEST) is never offered', async () => {
  const bytes = await readFile(`${ARTIFACT_DIR}orthos-de.dafsa`);
  const dafsa = createDafsa(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  const raw = await readFile(`${ARTIFACT_DIR}orthos-de.payloads.bin`);
  const payloads = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const r = regionIndex(LANGUAGE);
  const marked = [];
  const stack = [[dafsa.root, '']];
  while (stack.length) {
    const [node, text] = stack.pop();
    if (dafsa.isWordEnd(node) && /^\p{Ll}{6,}$/u.test(text) && isCompoundFreeMarked(payloads[dafsa.valueAtNode(node)], r)) marked.push(text);
    for (const [label, target] of dafsa.transitions(node)) if (label !== 0) stack.push([target, text + String.fromCharCode(label)]);
  }
  marked.sort();
  assert.ok(marked.length > 1000, 'the artifact holds the marker pairs');
  const sample = Array.from({ length: 12 }, (_, index) => marked[Math.floor((index * marked.length) / 12)]);
  let checked = 0;
  for (const form of sample) {
    // slip: the last two letters swapped (skipped when that is a word of its own or no change)
    const slip = form.slice(0, -2) + form.at(-1) + form.at(-2);
    if (slip === form || (await misspelled([slip])).length === 0) continue;
    assert.equal((await suggestionsFor(slip)).includes(form), false, form);
    checked++;
  }
  assert.ok(checked >= 6, `at least half of the sample was probed (${checked})`);
});

test('verdicts do not move: the intended forms are right, the slips are wrong', async () => {
  const words = [...RELEASED.map(([, intended]) => intended), 'Rahmen', 'Karten', 'frisch', 'abertausend'];
  assert.deepEqual(await misspelled(words), []);
  const slips = [...RELEASED.map(([slip]) => slip), 'rahmne', 'kartne', 'frishc', 'abertausedn'];
  assert.deepEqual((await misspelled(slips)).sort(), [...slips].sort());
});
