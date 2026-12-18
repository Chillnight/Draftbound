// Draftbound speller: DAFSA reader, binary format version 1.
// PURE module: no fs, no Node-only APIs. Input is a Uint8Array with the layout below.
// The writer is tools/speller/dafsa-build.mjs (it imports the shared constants and crc32 from here).
//
// Layout, all integers little-endian:
//   offset size  field
//   0      8     magic 'DBSPDAFS' (ASCII)
//   8      4     format version = 1
//   12     4     node count N (>= 1)
//   16     4     transition count T
//   20     4     max key length in code units (word + SEP + 2 value units); 0 iff T = 0
//   24     4     root node id (< N)
//   28     4     payload byte length P = 4*(N+1) + pad4(2*T) + 4*T
//   32     4     CRC-32 (IEEE 802.3, reflected, init and final xor 0xFFFFFFFF) over the P payload bytes
//   36     4     reserved, must be 0
//   40     P     payload:
//                nodeFirst[0..N]  uint32. nodeFirst[i] = index of the first transition of node i;
//                                 bit 31 set when node i is final (a complete key ends there).
//                                 nodeFirst[N] = T (sentinel, bit 31 clear).
//                labels[0..T-1]   uint16 code units, strictly increasing within a node. 0 = SEP.
//                                 Zero padding up to a multiple of 4 bytes.
//                targets[0..T-1]  uint32 node ids. Every target id is smaller than the id of its source node.
//
// Keys are word + SEP + two value units; value = (hi - 1) * 0x8000 + (lo - 1) with hi, lo in 1..0x8000.
// Every SEP transition leads to a value state with exactly one transition (hi), to a state with exactly
// one transition (lo), to a final node without transitions. All of this is checked once in createDafsa().

export const DAFSA_FORMAT_VERSION = 1;
export const DAFSA_MAGIC = 'DBSPDAFS';
export const HEADER_BYTES = 40;
export const SEP_UNIT = 0;
export const VALUE_UNIT_MAX = 0x8000;
export const MAX_VALUE = 0x3fffffff;
export const MAX_WORD_UNITS = 200;
export const MAX_KEY_UNITS = MAX_WORD_UNITS + 3;

const FINAL_BIT = 0x80000000;
const INDEX_MASK = 0x7fffffff;
const MAX_NODES = 0x7ffffffe;
// Typed-array views read the host byte order, the format is little-endian.
const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

// CRC tables for slicing-by-8 (W6-P): table k holds the CRC of a byte followed by k zero bytes. The result is the same
// IEEE 802.3 CRC as the byte-wise loop; only the number of table lookups per input byte changes.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  for (let k = 1; k < 8; k++) {
    for (let n = 0; n < 256; n++) {
      const previous = table[(k - 1) * 256 + n];
      table[k * 256 + n] = ((previous >>> 8) ^ table[previous & 0xff]) >>> 0;
    }
  }
  return table;
})();

// CRC-32 (IEEE 802.3). crc32(bytes) for the ASCII string "123456789" is 0xCBF43926.
export function crc32(bytes) {
  const T = CRC_TABLE;
  let crc = 0xffffffff;
  const n = bytes.length;
  let i = 0;
  for (; i + 8 <= n; i += 8) {
    const low = crc ^ (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24));
    crc =
      T[1792 + (low & 0xff)] ^
      T[1536 + ((low >>> 8) & 0xff)] ^
      T[1280 + ((low >>> 16) & 0xff)] ^
      T[1024 + (low >>> 24)] ^
      T[768 + bytes[i + 4]] ^
      T[512 + bytes[i + 5]] ^
      T[256 + bytes[i + 6]] ^
      T[bytes[i + 7]];
  }
  for (; i < n; i++) crc = T[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Value -> the two code units that follow SEP in a key. Caller guarantees 0 <= value <= MAX_VALUE.
export function encodeValueUnits(value) {
  return [(value >>> 15) + 1, (value & 0x7fff) + 1];
}

export function decodeValueUnits(hi, lo) {
  return (hi - 1) * VALUE_UNIT_MAX + (lo - 1);
}

export function pad4(n) {
  return (n + 3) & ~3;
}

// Payload size in bytes for N nodes and T transitions.
export function payloadBytes(nodeCount, transitionCount) {
  return (nodeCount + 1) * 4 + pad4(transitionCount * 2) + transitionCount * 4;
}

function corrupt(reason) {
  throw new Error(`DAFSA_CORRUPT: ${reason}`);
}

// Validates the whole buffer once and returns a read-only automaton.
export function createDafsa(input) {
  if (!LITTLE_ENDIAN_HOST) throw new Error('DAFSA_UNSUPPORTED: big-endian host');
  if (Object.prototype.toString.call(input) !== '[object Uint8Array]') corrupt('input is not a Uint8Array');
  if (input.length < HEADER_BYTES) corrupt('truncated header');
  for (let i = 0; i < DAFSA_MAGIC.length; i++) {
    if (input[i] !== DAFSA_MAGIC.charCodeAt(i)) corrupt('wrong magic');
  }
  const header = new DataView(input.buffer, input.byteOffset, HEADER_BYTES);
  const version = header.getUint32(8, true);
  if (version !== DAFSA_FORMAT_VERSION) corrupt(`unsupported format version ${version}`);
  const nodeCount = header.getUint32(12, true);
  const transCount = header.getUint32(16, true);
  const maxKeyLength = header.getUint32(20, true);
  const root = header.getUint32(24, true);
  const payloadLength = header.getUint32(28, true);
  const storedCrc = header.getUint32(32, true);
  const reserved = header.getUint32(36, true);
  if (reserved !== 0) corrupt('reserved header field is not zero');
  if (input.length !== HEADER_BYTES + payloadLength) corrupt('byte length does not match header');
  if (nodeCount < 1 || nodeCount > MAX_NODES) corrupt(`node count ${nodeCount} out of range`);
  if (transCount > INDEX_MASK) corrupt(`transition count ${transCount} out of range`);
  if (payloadLength !== payloadBytes(nodeCount, transCount)) corrupt('payload length does not match counts');
  if (root >= nodeCount) corrupt('root id out of range');
  if (crc32(input.subarray(HEADER_BYTES)) !== storedCrc) corrupt('checksum mismatch');

  // Typed-array views need an offset that is a multiple of 4 inside the ArrayBuffer.
  const bytes = input.byteOffset % 4 === 0 ? input : new Uint8Array(input);
  const buffer = bytes.buffer;
  const base = bytes.byteOffset + HEADER_BYTES;
  const nodeFirst = new Uint32Array(buffer, base, nodeCount + 1);
  const labels = new Uint16Array(buffer, base + (nodeCount + 1) * 4, transCount);
  const targets = new Uint32Array(buffer, base + (nodeCount + 1) * 4 + pad4(transCount * 2), transCount);

  if (transCount === 0) {
    if (nodeCount !== 1 || root !== 0 || maxKeyLength !== 0 || (nodeFirst[0] & FINAL_BIT) !== 0) {
      corrupt('empty automaton has an invalid shape');
    }
    return makeDafsa(bytes, nodeFirst, labels, targets, nodeCount, transCount, root, 0, -1);
  }
  if (maxKeyLength < 4 || maxKeyLength > MAX_KEY_UNITS) corrupt(`max key length ${maxKeyLength} out of range`);
  if (nodeFirst[nodeCount] >>> 0 !== transCount) corrupt('sentinel does not match transition count');

  // depth[i] = length of the longest path from node i to a final node; children have smaller ids.
  const depth = new Uint32Array(nodeCount);
  let expectedFirst = 0;
  let maxValue = -1;
  for (let i = 0; i < nodeCount; i++) {
    const first = nodeFirst[i] & INDEX_MASK;
    const next = nodeFirst[i + 1] & INDEX_MASK;
    if (first !== expectedFirst) corrupt(`node ${i} transition range is not contiguous`);
    if (next < first || next > transCount) corrupt(`node ${i} transition range outside the table`);
    expectedFirst = next;
    const isFinal = (nodeFirst[i] & FINAL_BIT) !== 0;
    if (isFinal && next !== first) corrupt(`final node ${i} has transitions`);
    if (!isFinal && next === first) corrupt(`node ${i} is a dead end`);
    let previousLabel = -1;
    let longest = 0;
    for (let j = first; j < next; j++) {
      const label = labels[j];
      const target = targets[j];
      if (label <= previousLabel) corrupt(`labels of node ${i} are not strictly increasing`);
      previousLabel = label;
      if (target >= i) corrupt(`node ${i} points to node ${target}, which is not a smaller id`);
      if (depth[target] + 1 > longest) longest = depth[target] + 1;
      if (label === SEP_UNIT) {
        const value = validateValueState(nodeFirst, labels, targets, target, transCount);
        if (value > maxValue) maxValue = value;
      }
    }
    depth[i] = longest;
  }
  if (expectedFirst !== transCount) corrupt('transition table is not fully covered');
  if (depth[root] !== maxKeyLength) corrupt('max key length does not match the automaton');
  return makeDafsa(bytes, nodeFirst, labels, targets, nodeCount, transCount, root, maxKeyLength, maxValue);
}

// The state s reached by SEP must start a value path: s -hi-> t -lo-> final leaf.
function validateValueState(nodeFirst, labels, targets, s, transCount) {
  const sFirst = nodeFirst[s] & INDEX_MASK;
  if ((nodeFirst[s + 1] & INDEX_MASK) - sFirst !== 1) corrupt(`value state ${s} must have exactly one transition`);
  const hi = labels[sFirst];
  if (hi < 1 || hi > VALUE_UNIT_MAX) corrupt(`value unit ${hi} out of range`);
  const t = targets[sFirst];
  const tFirst = nodeFirst[t] & INDEX_MASK;
  if (tFirst >= transCount || (nodeFirst[t + 1] & INDEX_MASK) - tFirst !== 1) {
    corrupt(`value state ${t} must have exactly one transition`);
  }
  const lo = labels[tFirst];
  if (lo < 1 || lo > VALUE_UNIT_MAX) corrupt(`value unit ${lo} out of range`);
  const leaf = targets[tFirst];
  if ((nodeFirst[leaf] & FINAL_BIT) === 0 || (nodeFirst[leaf + 1] & INDEX_MASK) !== (nodeFirst[leaf] & INDEX_MASK)) {
    corrupt(`value of node ${s} is not terminated by a final node`);
  }
  return decodeValueUnits(hi, lo);
}

function makeDafsa(bytes, nodeFirst, labels, targets, nodeCount, transCount, root, maxKeyLength, maxValue) {
  // Index of the first transition of node n, and one past its last.
  function step(node, codeUnit) {
    if (node < 0 || node >= nodeCount) return -1;
    let lo = nodeFirst[node] & INDEX_MASK;
    let hi = (nodeFirst[node + 1] & INDEX_MASK) - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const label = labels[mid];
      if (label === codeUnit) return targets[mid];
      if (label < codeUnit) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  // s is a SEP target that passed validation: decode the two value units.
  function valueFrom(s) {
    const first = nodeFirst[s] & INDEX_MASK;
    const t = targets[first];
    const tFirst = nodeFirst[t] & INDEX_MASK;
    return decodeValueUnits(labels[first], labels[tFirst]);
  }

  function lookup(word) {
    if (typeof word !== 'string') return -1;
    const n = word.length;
    if (n === 0) return -1;
    let node = root;
    for (let i = 0; i < n; i++) {
      const c = word.charCodeAt(i);
      if (c === SEP_UNIT) return -1;
      node = step(node, c);
      if (node < 0) return -1;
    }
    const s = step(node, SEP_UNIT);
    return s < 0 ? -1 : valueFrom(s);
  }

  function prefixValues(word, start = 0, out = []) {
    const n = word.length;
    if (!(start >= 0) || start > n) return out;
    let node = root;
    for (let i = start; i < n; i++) {
      const c = word.charCodeAt(i);
      if (c === SEP_UNIT) break;
      node = step(node, c);
      if (node < 0) break;
      const s = step(node, SEP_UNIT);
      if (s >= 0) out.push({ end: i + 1, value: valueFrom(s) });
    }
    return out;
  }

  // Allocation-free variant: writes ends[k] and values[k] and returns the count.
  // ends and values must each have room for word.length - start entries.
  function prefixScan(word, start, ends, values) {
    const n = word.length;
    if (!(start >= 0) || start > n) return 0;
    if (ends.length < n - start || values.length < n - start) {
      throw new RangeError('prefixScan: output arrays are shorter than word.length - start');
    }
    let node = root;
    let count = 0;
    for (let i = start; i < n; i++) {
      const c = word.charCodeAt(i);
      if (c === SEP_UNIT) break;
      node = step(node, c);
      if (node < 0) break;
      const s = step(node, SEP_UNIT);
      if (s >= 0) {
        ends[count] = i + 1;
        values[count] = valueFrom(s);
        count++;
      }
    }
    return count;
  }

  // The SEP label (0) is the smallest label of a node, so it can only be the first transition: O(1), same result as step().
  function sepTarget(node) {
    if (node < 0 || node >= nodeCount) return -1;
    const first = nodeFirst[node] & INDEX_MASK;
    if (first >= (nodeFirst[node + 1] & INDEX_MASK) || labels[first] !== SEP_UNIT) return -1;
    return targets[first];
  }

  function valueAtNode(node) {
    const s = sepTarget(node);
    return s < 0 ? -1 : valueFrom(s);
  }

  function isWordEnd(node) {
    return sepTarget(node) >= 0;
  }

  function isFinal(node) {
    return node >= 0 && node < nodeCount && (nodeFirst[node] & FINAL_BIT) !== 0;
  }

  function firstTransition(node) {
    return nodeFirst[node] & INDEX_MASK;
  }

  function endTransition(node) {
    return nodeFirst[node + 1] & INDEX_MASK;
  }

  function* transitions(node) {
    const end = nodeFirst[node + 1] & INDEX_MASK;
    for (let j = nodeFirst[node] & INDEX_MASK; j < end; j++) yield [labels[j], targets[j]];
  }

  const stats = Object.freeze({
    nodes: nodeCount,
    transitions: transCount,
    bytes: bytes.length,
    maxKeyLength,
    version: DAFSA_FORMAT_VERSION,
  });

  return Object.freeze({
    root,
    stats,
    lookup,
    // Largest value of any key (-1 without keys): the loader checks it against the payload count.
    maxValue,
    contains: (word) => lookup(word) >= 0,
    prefixValues,
    prefixScan,
    step,
    transitions,
    firstTransition,
    endTransition,
    transitionLabel: (j) => labels[j],
    transitionTarget: (j) => targets[j],
    valueAtNode,
    isWordEnd,
    isFinal,
  });
}
