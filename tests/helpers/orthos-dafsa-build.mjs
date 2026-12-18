// Test-only copy of tools/speller/dafsa-build.mjs (W5 build tool), used to build fixture automata. candidate/tests/orthos-dafsa.test.mjs checks that the copy stays in sync.
// Draftbound speller: DAFSA builder (binary format version 1, reader: candidate/language-engine/orthos/dafsa.mjs).
//
// buildDafsa(entries) -> { bytes: Uint8Array, stats }
//   entries: array or iterable of [word, value]; word is a JS string, value an integer 0 .. 2^30 - 1.
//   Keys are word + U+0000 + two value units. Words must be non-empty, at most 200 UTF-16 code units,
//   free of U+0000, and in NFC. Duplicate words are rejected (callers merge beforehand).
//
// Construction: keys are sorted in UTF-16 code-unit order (for words without U+0000 this equals the key
// order), then the minimal acyclic DFA is built incrementally (Daciuk, Mihov, Watson, Watson 2000).
// Only states on the current path are mutable. Every finished state is registered by its signature
// ('1'/'0' for final, then label:childId, ) and never changes again. Children get smaller ids than
// their parents, which the reader checks.
//
// Output is deterministic: no Map iteration, no timestamps, no randomness.

import {
  DAFSA_FORMAT_VERSION,
  DAFSA_MAGIC,
  HEADER_BYTES,
  MAX_KEY_UNITS,
  MAX_VALUE,
  MAX_WORD_UNITS,
  SEP_UNIT,
  crc32,
  payloadBytes,
} from '../../language-engine/orthos/dafsa.mjs';

const FINAL_BIT = 0x80000000;
const SEP_CHAR = '\u0000';
const NON_ASCII = /[^\u0000-\u007f]/;
const MAX_REPORTED_PROBLEMS = 20;
const HEAP_SAMPLE_EVERY = 65536;

function wordProblem(word) {
  if (typeof word !== 'string') return 'word is not a string';
  if (word.length < 1 || word.length > MAX_WORD_UNITS) return `word length ${word.length} outside 1..${MAX_WORD_UNITS}`;
  if (word.indexOf(SEP_CHAR) !== -1) return 'word contains U+0000';
  if (NON_ASCII.test(word) && word.normalize('NFC') !== word) return 'word is not NFC';
  return null;
}

function valueProblem(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_VALUE) {
    return `value ${String(value)} is not an integer in 0..${MAX_VALUE}`;
  }
  return null;
}

function growTyped(array, needed) {
  if (needed <= array.length) return array;
  let capacity = Math.max(array.length * 2, 1024);
  while (capacity < needed) capacity *= 2;
  const grown = new array.constructor(capacity);
  grown.set(array);
  return grown;
}

function compareWords(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

export function buildDafsa(entries) {
  const startedAt = performance.now();
  let peakHeap = process.memoryUsage().heapUsed;
  const sampleHeap = () => {
    const used = process.memoryUsage().heapUsed;
    if (used > peakHeap) peakHeap = used;
  };

  // 1. Collect and validate.
  const rawWords = [];
  const rawValues = [];
  const problems = [];
  let problemCount = 0;
  let index = 0;
  for (const entry of entries) {
    const word = entry === null || typeof entry !== 'object' ? undefined : entry[0];
    const value = entry === null || typeof entry !== 'object' ? undefined : entry[1];
    const reason = entry === null || typeof entry !== 'object'
      ? 'entry is not a [word, value] pair'
      : (wordProblem(word) ?? valueProblem(value));
    if (reason !== null) {
      problemCount++;
      if (problems.length < MAX_REPORTED_PROBLEMS) problems.push(`#${index}: ${reason}`);
    } else {
      rawWords.push(word);
      rawValues.push(value);
    }
    index++;
  }
  if (problemCount > 0) {
    const error = new Error(`DAFSA_BUILD: ${problemCount} invalid entries; first: ${problems.join('; ')}`);
    error.problemCount = problemCount;
    error.problems = problems;
    throw error;
  }
  sampleHeap();

  // 2. Sort by code-unit order (only when needed) and reject duplicates.
  const sortStarted = performance.now();
  let words = rawWords;
  let values = Uint32Array.from(rawValues);
  let sorted = true;
  for (let i = 1; i < words.length; i++) {
    if (words[i - 1] > words[i]) {
      sorted = false;
      break;
    }
  }
  if (!sorted) {
    const order = new Array(words.length);
    for (let i = 0; i < order.length; i++) order[i] = i;
    order.sort((a, b) => compareWords(rawWords[a], rawWords[b]));
    words = new Array(order.length);
    const sortedValues = new Uint32Array(order.length);
    for (let i = 0; i < order.length; i++) {
      words[i] = rawWords[order[i]];
      sortedValues[i] = values[order[i]];
    }
    values = sortedValues;
  }
  const duplicates = [];
  let duplicateCount = 0;
  for (let i = 1; i < words.length; i++) {
    if (words[i - 1] === words[i]) {
      duplicateCount++;
      if (duplicates.length < MAX_REPORTED_PROBLEMS) duplicates.push(words[i]);
    }
  }
  if (duplicateCount > 0) {
    const error = new Error(`DAFSA_BUILD: ${duplicateCount} duplicate words; examples: ${duplicates.join(', ')}`);
    error.duplicateCount = duplicateCount;
    error.duplicates = duplicates;
    throw error;
  }
  const sortMs = performance.now() - sortStarted;
  sampleHeap();

  // 3. Incremental minimal DFA over the keys.
  const pathLabels = [];
  const pathTargets = [];
  for (let d = 0; d <= MAX_KEY_UNITS + 1; d++) {
    pathLabels.push([]);
    pathTargets.push([]);
  }
  const pathFinal = new Uint8Array(MAX_KEY_UNITS + 2);

  let nodeFirst = new Uint32Array(1024);
  let nodeFinal = new Uint8Array(1024);
  let labelArr = new Uint16Array(4096);
  let targetArr = new Uint32Array(4096);
  let nodeCount = 0;
  let transCount = 0;
  const register = new Map();
  let registerHits = 0;
  let maxKeyLength = 0;

  function appendNode(labels, targets, isFinal) {
    const id = nodeCount;
    nodeFirst = growTyped(nodeFirst, id + 1);
    nodeFinal = growTyped(nodeFinal, id + 1);
    nodeFirst[id] = transCount;
    nodeFinal[id] = isFinal;
    const k = labels.length;
    labelArr = growTyped(labelArr, transCount + k);
    targetArr = growTyped(targetArr, transCount + k);
    for (let i = 0; i < k; i++) {
      labelArr[transCount + i] = labels[i];
      targetArr[transCount + i] = targets[i];
    }
    transCount += k;
    nodeCount++;
    return id;
  }

  // Replace-or-register for the path state at depth d. Its children are registered already.
  function replaceOrRegister(d) {
    const labels = pathLabels[d];
    const targets = pathTargets[d];
    let signature = pathFinal[d] ? '1' : '0';
    for (let i = 0; i < labels.length; i++) {
      if (targets[i] < 0) throw new Error('DAFSA_BUILD internal: unfinished path state');
      signature += labels[i] + ':' + targets[i] + ',';
    }
    const known = register.get(signature);
    if (known !== undefined) {
      registerHits++;
      return known;
    }
    const id = appendNode(labels, targets, pathFinal[d]);
    register.set(signature, id);
    return id;
  }

  let prevKey = new Uint16Array(MAX_KEY_UNITS);
  let key = new Uint16Array(MAX_KEY_UNITS);
  let prevLength = 0;
  const count = words.length;
  for (let k = 0; k < count; k++) {
    const word = words[k];
    const value = values[k];
    const wordLength = word.length;
    for (let i = 0; i < wordLength; i++) key[i] = word.charCodeAt(i);
    key[wordLength] = SEP_UNIT;
    key[wordLength + 1] = (value >>> 15) + 1;
    key[wordLength + 2] = (value & 0x7FFF) + 1;
    const keyLength = wordLength + 3;
    if (keyLength > maxKeyLength) maxKeyLength = keyLength;

    if (k > 0) {
      let common = 0;
      const limit = Math.min(prevLength, keyLength);
      while (common < limit && prevKey[common] === key[common]) common++;
      if (common >= prevLength || common >= keyLength) {
        throw new Error('DAFSA_BUILD internal: keys are not prefix-free or not sorted');
      }
      // Finish the states of the previous key below the common prefix, deepest first.
      for (let d = prevLength; d > common; d--) {
        const childId = replaceOrRegister(d);
        const parentTargets = pathTargets[d - 1];
        parentTargets[parentTargets.length - 1] = childId;
      }
      // Extend the path with the new suffix.
      for (let d = common; d < keyLength; d++) {
        pathLabels[d].push(key[d]);
        pathTargets[d].push(-1);
        pathLabels[d + 1].length = 0;
        pathTargets[d + 1].length = 0;
        pathFinal[d + 1] = d + 1 === keyLength ? 1 : 0;
      }
    } else {
      for (let d = 0; d < keyLength; d++) {
        pathLabels[d].push(key[d]);
        pathTargets[d].push(-1);
        pathLabels[d + 1].length = 0;
        pathTargets[d + 1].length = 0;
        pathFinal[d + 1] = d + 1 === keyLength ? 1 : 0;
      }
    }

    const swap = prevKey;
    prevKey = key;
    key = swap;
    prevLength = keyLength;
    if ((k + 1) % HEAP_SAMPLE_EVERY === 0) sampleHeap();
  }

  // Finish the remaining path, then the root.
  for (let d = prevLength; d > 0; d--) {
    const childId = replaceOrRegister(d);
    const parentTargets = pathTargets[d - 1];
    parentTargets[parentTargets.length - 1] = childId;
  }
  const root = replaceOrRegister(0);
  sampleHeap();

  // 4. Serialise.
  const nodes = nodeCount;
  const transitions = transCount;
  if (nodes < 1 || transitions > 0x7FFFFFFF) throw new Error('DAFSA_BUILD internal: size limits');
  const payloadLength = payloadBytes(nodes, transitions);
  const totalLength = HEADER_BYTES + payloadLength;
  const buffer = new ArrayBuffer(totalLength);
  const bytes = new Uint8Array(buffer);
  const header = new DataView(buffer);
  for (let i = 0; i < DAFSA_MAGIC.length; i++) bytes[i] = DAFSA_MAGIC.charCodeAt(i);
  header.setUint32(8, DAFSA_FORMAT_VERSION, true);
  header.setUint32(12, nodes, true);
  header.setUint32(16, transitions, true);
  header.setUint32(20, transitions === 0 ? 0 : maxKeyLength, true);
  header.setUint32(24, root, true);
  header.setUint32(28, payloadLength, true);
  header.setUint32(36, 0, true);

  const nodeView = new Uint32Array(buffer, HEADER_BYTES, nodes + 1);
  for (let i = 0; i < nodes; i++) {
    nodeView[i] = (nodeFirst[i] | (nodeFinal[i] ? FINAL_BIT : 0)) >>> 0;
  }
  nodeView[nodes] = transitions;
  const labelOffset = HEADER_BYTES + (nodes + 1) * 4;
  new Uint16Array(buffer, labelOffset, transitions).set(labelArr.subarray(0, transitions));
  const targetOffset = labelOffset + ((transitions * 2 + 3) & ~3);
  new Uint32Array(buffer, targetOffset, transitions).set(targetArr.subarray(0, transitions));

  header.setUint32(32, crc32(bytes.subarray(HEADER_BYTES)), true);
  sampleHeap();

  const stats = {
    keys: count,
    nodes,
    transitions,
    bytes: totalLength,
    maxKeyLength: transitions === 0 ? 0 : maxKeyLength,
    rootId: root,
    registerEntries: register.size,
    registerHits,
    sortMs: Math.round(sortMs),
    buildMs: Math.round(performance.now() - startedAt),
    peakHeapMB: Math.round((peakHeap / 1048576) * 10) / 10,
  };
  return { bytes, stats };
}
