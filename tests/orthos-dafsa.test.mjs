// Tests for the DAFSA reader (candidate/language-engine/orthos/dafsa.mjs) with the builder as the writer.
// Run: node --test candidate/tests/speller-dafsa.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildDafsa } from './helpers/orthos-dafsa-build.mjs';
import { createDafsa, crc32, HEADER_BYTES } from '../language-engine/orthos/dafsa.mjs';

const READER_SOURCE = fileURLToPath(new URL('../language-engine/orthos/dafsa.mjs', import.meta.url));
const BUILD_SOURCE = fileURLToPath(new URL('../../tools/speller/dafsa-build.mjs', import.meta.url));
const BUILD_COPY = fileURLToPath(new URL('./helpers/orthos-dafsa-build.mjs', import.meta.url));

// Digest of the original W5 builder in the independently archived source bundle (UTF-8, LF).
const W5_BUILDER_SHA256 = '9bdb5121b213045280097139f3c1b21cd78840bc5a91d5f09719f66499ed1532';

test('the test DAFSA builder reproduces the reviewed W5 tool', () => {
  const copy = readFileSync(BUILD_COPY, 'utf8').replaceAll('\r\n', '\n');
  const headerEnd = copy.indexOf('\n');
  assert.match(copy.slice(0, headerEnd), /^\/\/ Test-only copy of tools\/speller\/dafsa-build\.mjs/);
  const localImport = "from '../../language-engine/orthos/dafsa.mjs';";
  const originalImport = "from '../../candidate/language-engine/orthos/dafsa.mjs';";
  const body = copy.slice(headerEnd + 1);
  assert.ok(body.includes(localImport));
  const original = body.replace(localImport, originalImport);
  assert.equal(createHash('sha256').update(original).digest('hex'), W5_BUILDER_SHA256);
  if (existsSync(BUILD_SOURCE)) assert.equal(readFileSync(BUILD_SOURCE, 'utf8').replaceAll('\r\n', '\n'), original);
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüßÄÖÜẞ-\'';

function randomWord(rng, minLength, maxLength) {
  const length = minLength + Math.floor(rng() * (maxLength - minLength + 1));
  let word = '';
  for (let i = 0; i < length; i++) word += ALPHABET[Math.floor(rng() * ALPHABET.length)];
  return word;
}

// Random set of distinct words with values 0 .. 2^30-1 (seeded).
function randomDictionary(seed, count, minLength = 1, maxLength = 16) {
  const rng = mulberry32(seed);
  const map = new Map();
  while (map.size < count) {
    const word = randomWord(rng, minLength, maxLength);
    if (!map.has(word)) map.set(word, Math.floor(rng() * (2 ** 30)));
  }
  return map;
}

function bruteForcePrefixValues(map, word, start = 0) {
  const out = [];
  for (let end = start + 1; end <= word.length; end++) {
    const prefix = word.slice(start, end);
    if (map.has(prefix)) out.push({ end, value: map.get(prefix) });
  }
  return out;
}

function refreshCrc(bytes) {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(32, crc32(bytes.subarray(HEADER_BYTES)), true);
  return bytes;
}

function headerView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, HEADER_BYTES);
}

function layout(bytes) {
  const view = headerView(bytes);
  const nodes = view.getUint32(12, true);
  const transitions = view.getUint32(16, true);
  const labelsAt = HEADER_BYTES + (nodes + 1) * 4;
  const targetsAt = labelsAt + ((transitions * 2 + 3) & ~3);
  return { nodes, transitions, labelsAt, targetsAt, root: view.getUint32(24, true) };
}

function nodeRange(bytes, node) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const first = view.getUint32(HEADER_BYTES + node * 4, true) & 0x7FFFFFFF;
  const next = view.getUint32(HEADER_BYTES + (node + 1) * 4, true) & 0x7FFFFFFF;
  return { first, next, final: (view.getUint32(HEADER_BYTES + node * 4, true) & 0x80000000) !== 0 };
}

function assertCorrupt(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /^DAFSA_CORRUPT: /);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const SMALL = [['Haus', 1], ['Hauses', 2], ['Häuser', 3], ['Maus', 4], ['Mäuse', 5], ['Ur-Haus', 6], ['tap', 7], ['taps', 0]];

test('every key of a random 10,000-word set is found with its value', () => {
  const map = randomDictionary(101, 10000);
  const dafsa = createDafsa(buildDafsa(map).bytes);
  for (const [word, value] of map) assert.equal(dafsa.lookup(word), value, word);
  assert.equal(dafsa.stats.nodes > 1, true);
});

test('10,000 random non-keys (prefixes, extensions, random strings) are not found', () => {
  const map = randomDictionary(202, 10000);
  const dafsa = createDafsa(buildDafsa(map).bytes);
  const keys = [...map.keys()];
  const rng = mulberry32(303);
  const nonKeys = [];
  while (nonKeys.length < 10000) {
    const kind = nonKeys.length % 3;
    let candidate;
    if (kind === 0) {
      const key = keys[Math.floor(rng() * keys.length)];
      candidate = key.slice(0, 1 + Math.floor(rng() * Math.max(1, key.length - 1)));
    } else if (kind === 1) {
      candidate = keys[Math.floor(rng() * keys.length)] + ALPHABET[Math.floor(rng() * ALPHABET.length)];
    } else {
      candidate = randomWord(rng, 1, 18);
    }
    if (!map.has(candidate)) nonKeys.push(candidate);
  }
  for (const word of nonKeys) {
    assert.equal(dafsa.lookup(word), -1, JSON.stringify(word));
    assert.equal(dafsa.contains(word), false);
  }
  for (const word of ['', 'a\u0000', '\u0000', 'Haus\u0000']) assert.equal(dafsa.lookup(word), -1);
});

test('prefixValues equals brute force for 1,000 compound-like words (3 to 6 roots joined)', () => {
  const map = randomDictionary(404, 3000, 2, 9);
  const dafsa = createDafsa(buildDafsa(map).bytes);
  const roots = [...map.keys()];
  const rng = mulberry32(505);
  for (let i = 0; i < 1000; i++) {
    const parts = 3 + Math.floor(rng() * 4);
    let word = '';
    for (let p = 0; p < parts; p++) word += roots[Math.floor(rng() * roots.length)];
    const expected = bruteForcePrefixValues(map, word);
    assert.deepEqual(dafsa.prefixValues(word), expected, word);
    const ends = new Int32Array(word.length);
    const values = new Int32Array(word.length);
    const count = dafsa.prefixScan(word, 0, ends, values);
    assert.equal(count, expected.length);
    for (let k = 0; k < count; k++) {
      assert.equal(ends[k], expected[k].end);
      assert.equal(values[k], expected[k].value);
    }
  }
});

test('prefixValues with a start offset equals brute force from that offset', () => {
  const map = randomDictionary(606, 2000, 2, 8);
  const dafsa = createDafsa(buildDafsa(map).bytes);
  const roots = [...map.keys()];
  const rng = mulberry32(707);
  for (let i = 0; i < 300; i++) {
    const word = roots[Math.floor(rng() * roots.length)] + roots[Math.floor(rng() * roots.length)];
    const start = Math.floor(rng() * word.length);
    assert.deepEqual(dafsa.prefixValues(word, start, []), bruteForcePrefixValues(map, word, start), `${word} @${start}`);
  }
  const out = [{ stale: true }];
  assert.equal(dafsa.prefixValues('tap', 0, out), out);
});

test('prefixValues reports every complete prefix, including the whole word', () => {
  const dafsa = createDafsa(buildDafsa(SMALL).bytes);
  assert.deepEqual(dafsa.prefixValues('HausMaus'), [{ end: 4, value: 1 }]);
  assert.deepEqual(dafsa.prefixValues('Maus'), [{ end: 4, value: 4 }]);
  assert.deepEqual(dafsa.prefixValues('Mausi'), [{ end: 4, value: 4 }]);
  assert.deepEqual(dafsa.prefixValues('Hau'), []);
  assert.deepEqual(dafsa.prefixValues('Haus'), [{ end: 4, value: 1 }]);
  assert.deepEqual(dafsa.prefixValues('Ur-Haus'), [{ end: 7, value: 6 }]);
  assert.deepEqual(dafsa.prefixValues('tapstap'), [{ end: 3, value: 7 }, { end: 4, value: 0 }]);
  assert.deepEqual(dafsa.prefixValues('Häuser', 1), []);
});

test('value and word-end helpers and the low-level walk enumerate exactly the stored words', () => {
  const map = randomDictionary(808, 500, 1, 7);
  const dafsa = createDafsa(buildDafsa(map).bytes);
  const found = new Map();
  const walk = (node, prefix) => {
    if (dafsa.isWordEnd(node)) found.set(prefix, dafsa.valueAtNode(node));
    for (const [label, target] of dafsa.transitions(node)) {
      if (label === 0) continue;
      walk(target, prefix + String.fromCharCode(label));
    }
  };
  walk(dafsa.root, '');
  assert.equal(found.size, map.size);
  for (const [word, value] of map) assert.equal(found.get(word), value, word);
  const small = createDafsa(buildDafsa(SMALL).bytes);
  let node = small.root;
  for (const ch of 'Haus') node = small.step(node, ch.charCodeAt(0));
  assert.ok(small.isWordEnd(node));
  assert.equal(small.valueAtNode(node), 1);
  assert.equal(small.step(node, 0x7A), -1);
  assert.equal(dafsa.step(-1, 0x41), -1);
});

test('stats are reported and the reader accepts a view at an odd byte offset', () => {
  const { bytes, stats } = buildDafsa(SMALL);
  const dafsa = createDafsa(bytes);
  assert.equal(dafsa.stats.nodes, stats.nodes);
  assert.equal(dafsa.stats.transitions, stats.transitions);
  assert.equal(dafsa.stats.maxKeyLength, stats.maxKeyLength);
  assert.equal(dafsa.stats.bytes, bytes.length);
  const shifted = new Uint8Array(bytes.length + 3);
  shifted.set(bytes, 3);
  const view = createDafsa(shifted.subarray(3));
  for (const [word, value] of SMALL) assert.equal(view.lookup(word), value);
});

test('empty automaton loads and finds nothing', () => {
  const dafsa = createDafsa(buildDafsa([]).bytes);
  assert.equal(dafsa.lookup('a'), -1);
  assert.deepEqual(dafsa.prefixValues('abc'), []);
  assert.equal(dafsa.stats.transitions, 0);
});

test('corruption: truncated buffer, too short, wrong magic, wrong version, length mismatch', () => {
  const { bytes } = buildDafsa(SMALL);
  assertCorrupt(() => createDafsa(bytes.slice(0, bytes.length - 1)), /byte length/);
  assertCorrupt(() => createDafsa(bytes.slice(0, 20)), /truncated header/);
  const magic = bytes.slice();
  magic[0] = 0x58;
  assertCorrupt(() => createDafsa(magic), /magic/);
  const version = refreshCrc(bytes.slice());
  new DataView(version.buffer).setUint32(8, 2, true);
  assertCorrupt(() => createDafsa(refreshCrc(version)), /version/);
  const longer = new Uint8Array(bytes.length + 4);
  longer.set(bytes);
  assertCorrupt(() => createDafsa(longer), /byte length/);
});

test('corruption: checksum mismatch', () => {
  const bytes = buildDafsa(SMALL).bytes.slice();
  bytes[bytes.length - 1] ^= 0x10;
  assertCorrupt(() => createDafsa(bytes), /checksum mismatch/);
});

test('corruption: out-of-range target, unsorted labels, bad root, reserved field, bad sentinel', () => {
  const base = buildDafsa(SMALL).bytes;
  const info = layout(base);

  const target = base.slice();
  const dv = new DataView(target.buffer);
  dv.setUint32(info.targetsAt, info.nodes + 5, true);
  assertCorrupt(() => createDafsa(refreshCrc(target)));

  // A node with at least two transitions (the root of SMALL has several).
  let multi = -1;
  for (let node = 0; node < info.nodes; node++) {
    const range = nodeRange(base, node);
    if (range.next - range.first >= 2) { multi = node; break; }
  }
  assert.ok(multi >= 0);
  const range = nodeRange(base, multi);
  const unsorted = base.slice();
  const udv = new DataView(unsorted.buffer);
  const a = info.labelsAt + range.first * 2;
  const b = a + 2;
  const labelA = udv.getUint16(a, true);
  udv.setUint16(a, udv.getUint16(b, true), true);
  udv.setUint16(b, labelA, true);
  assertCorrupt(() => createDafsa(refreshCrc(unsorted)), /strictly increasing/);

  const root = base.slice();
  new DataView(root.buffer).setUint32(24, info.nodes, true);
  assertCorrupt(() => createDafsa(refreshCrc(root)), /root/);

  const reserved = base.slice();
  new DataView(reserved.buffer).setUint32(36, 1, true);
  assertCorrupt(() => createDafsa(refreshCrc(reserved)), /reserved/);

  const sentinel = base.slice();
  new DataView(sentinel.buffer).setUint32(HEADER_BYTES + info.nodes * 4, info.transitions + 1, true);
  assertCorrupt(() => createDafsa(refreshCrc(sentinel)), /sentinel/);
});

test('corruption: wrong max key length, value unit out of range, cleared final flag, non-byte input', () => {
  const base = buildDafsa(SMALL).bytes;
  const info = layout(base);

  const maxKey = base.slice();
  const maxView = new DataView(maxKey.buffer);
  maxView.setUint32(20, maxView.getUint32(20, true) + 1, true);
  assertCorrupt(() => createDafsa(refreshCrc(maxKey)), /max key length/);

  // Find the SEP transition of some node and corrupt the hi value unit that follows it.
  let sepTarget = -1;
  for (let node = 0; node < info.nodes && sepTarget < 0; node++) {
    const range = nodeRange(base, node);
    for (let j = range.first; j < range.next; j++) {
      const label = new DataView(base.buffer, base.byteOffset).getUint16(info.labelsAt + j * 2, true);
      if (label === 0) {
        sepTarget = new DataView(base.buffer, base.byteOffset).getUint32(info.targetsAt + j * 4, true);
        break;
      }
    }
  }
  assert.ok(sepTarget >= 0);
  const hiIndex = nodeRange(base, sepTarget).first;
  const badHi = base.slice();
  new DataView(badHi.buffer).setUint16(info.labelsAt + hiIndex * 2, 0x8001, true);
  assertCorrupt(() => createDafsa(refreshCrc(badHi)), /value unit/);

  let leaf = -1;
  for (let node = 0; node < info.nodes && leaf < 0; node++) {
    const range = nodeRange(base, node);
    if (range.final) leaf = node;
  }
  const clearFinal = base.slice();
  const cdv = new DataView(clearFinal.buffer);
  cdv.setUint32(HEADER_BYTES + leaf * 4, cdv.getUint32(HEADER_BYTES + leaf * 4, true) & 0x7FFFFFFF, true);
  assertCorrupt(() => createDafsa(refreshCrc(clearFinal)));

  assertCorrupt(() => createDafsa(new Uint16Array(8)), /not a Uint8Array/);
  assertCorrupt(() => createDafsa('DBSPDAFS'), /not a Uint8Array/);
});

test('fuzz: random byte changes with a fixed checksum either load or fail with DAFSA_CORRUPT, never other errors', () => {
  const base = buildDafsa(randomDictionary(909, 300, 1, 10)).bytes;
  const words = [...randomDictionary(909, 300, 1, 10).keys()];
  const rng = mulberry32(1010);
  let loaded = 0;
  let rejected = 0;
  for (let round = 0; round < 3000; round++) {
    const mutated = base.slice();
    const flips = 1 + Math.floor(rng() * 4);
    for (let f = 0; f < flips; f++) {
      const at = HEADER_BYTES + Math.floor(rng() * (mutated.length - HEADER_BYTES));
      mutated[at] = Math.floor(rng() * 256);
    }
    refreshCrc(mutated);
    let dafsa;
    try {
      dafsa = createDafsa(mutated);
    } catch (error) {
      assert.match(error.message, /^DAFSA_CORRUPT: /, error.message);
      rejected++;
      continue;
    }
    loaded++;
    for (let k = 0; k < 20; k++) {
      dafsa.lookup(words[Math.floor(rng() * words.length)]);
      dafsa.prefixValues(words[k] + words[(k * 7) % words.length]);
    }
  }
  assert.ok(rejected > 0);
  assert.equal(loaded + rejected, 3000);
});

test('the reader module is pure: no imports, no Node-only globals', () => {
  const source = readFileSync(READER_SOURCE, 'utf8');
  assert.equal(/^\s*import\s/m.test(source), false);
  assert.equal(/\brequire\s*\(/.test(source), false);
  assert.equal(/\bprocess\./.test(source), false);
  assert.equal(/\bBuffer\b/.test(source), false);
  assert.equal(/globalThis|window\b/.test(source), false);
});
