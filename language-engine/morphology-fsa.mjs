// Read-only reader for Morfologik CFSA2 dictionaries (format version 0xC6), as shipped in LanguageTool's
// german-pos-dict 1.2.4 (CC BY-SA 4.0; see lexicon/runtime/morphology-de/manifest.json for attribution and hashes).
// Pure JavaScript, no dependencies; works on a Uint8Array and never copies or mutates it.
// Entry layout (fsa.dict.separator=_, encoder=SUFFIX): <word bytes> '_' <encoded base> '_' <tag>.
// The SUFFIX encoder stores (byte - 'A') = number of trailing UTF-8 BYTES to cut from the word, followed by the
// bytes to append. 255 means "remove everything".
const MAGIC = [0x5c, 0x66, 0x73, 0x61];
const CFSA2 = 0xc6;
const BIT_TARGET_NEXT = 1 << 7,
  BIT_LAST_ARC = 1 << 6,
  BIT_FINAL_ARC = 1 << 5,
  LABEL_INDEX_MASK = (1 << 5) - 1;
const FLAG_NUMBERS = 1 << 8;
const SEPARATOR = 0x5f; // '_'
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: false });

export function createCfsa2Reader(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('CFSA2 bytes must be a Uint8Array');
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) throw new Error('Not a Morfologik FSA');
  if (bytes[4] !== CFSA2) throw new Error(`Unsupported FSA version ${bytes[4]}`);
  const flags = (bytes[5] << 8) | bytes[6];
  if (flags & FLAG_NUMBERS) throw new Error('CFSA2 with NUMBERS is not supported');
  const mappingSize = bytes[7];
  const labelMapping = bytes.subarray(8, 8 + mappingSize);
  const arcs = bytes.subarray(8 + mappingSize);
  const isLast = (arc) => (arcs[arc] & BIT_LAST_ARC) !== 0;
  const isFinal = (arc) => (arcs[arc] & BIT_FINAL_ARC) !== 0;
  const label = (arc) => {
    const index = arcs[arc] & LABEL_INDEX_MASK;
    return index > 0 ? labelMapping[index] : arcs[arc + 1];
  };
  const readVInt = (offset) => {
    let b = arcs[offset],
      value = b & 0x7f;
    for (let shift = 7; b & 0x80; shift += 7) {
      b = arcs[++offset];
      value |= (b & 0x7f) << shift;
    }
    return value >>> 0;
  };
  const skipVInt = (offset) => {
    while (arcs[offset++] & 0x80);
    return offset;
  };
  const skipArc = (offset) => {
    const flag = arcs[offset++];
    if ((flag & LABEL_INDEX_MASK) === 0) offset++;
    if ((flag & BIT_TARGET_NEXT) === 0) offset = skipVInt(offset);
    return offset;
  };
  const nextArc = (arc) => (isLast(arc) ? 0 : skipArc(arc));
  function destination(arc) {
    if (arcs[arc] & BIT_TARGET_NEXT) {
      while (!isLast(arc)) arc = nextArc(arc);
      return skipArc(arc);
    }
    let offset = arc + 1;
    if ((arcs[arc] & LABEL_INDEX_MASK) === 0) offset++;
    return readVInt(offset);
  }
  const root = destination(0);
  function arcFor(node, value) {
    for (let arc = node; arc !== 0; arc = nextArc(arc)) if (label(arc) === value) return arc;
    return 0;
  }
  /** All byte sequences that complete `prefix` to a full entry (bounded). */
  function completions(prefix, limit = 256) {
    let node = root,
      arc = 0;
    for (const b of prefix) {
      arc = arcFor(node, b);
      if (!arc) return [];
      node = destination(arc);
    }
    const out = [],
      path = [];
    (function walk(start) {
      for (let a = start; a !== 0 && out.length < limit; a = nextArc(a)) {
        path.push(label(a));
        if (isFinal(a)) out.push(Uint8Array.from(path));
        const target = destination(a);
        if (target !== 0 && !(isFinal(a) && isTerminalNode(target))) walk(target);
        path.pop();
      }
    })(node);
    return out;
  }
  // A destination of 0 marks a terminal arc in CFSA2 (no outgoing arcs).
  const isTerminalNode = (node) => node === 0;
  return { completions, root, flags };
}

function decodeSuffix(wordBytes, encoded) {
  const cut = (encoded[0] - 0x41) & 0xff;
  const keep = cut === 255 ? 0 : Math.max(0, wordBytes.length - cut);
  const out = new Uint8Array(keep + encoded.length - 1);
  out.set(wordBytes.subarray(0, keep), 0);
  out.set(encoded.subarray(1), keep);
  return out;
}

/** Morphological lookup: word -> [{lemma, tag}], exact surface (case-sensitive, as the dictionary stores it). */
export function createMorphologyDictionary(bytes, { maxAnalyses = 64 } = {}) {
  const fsa = createCfsa2Reader(bytes);
  const cache = new Map();
  function lookup(word) {
    if (typeof word !== 'string' || !word || word.length > 80) return [];
    const hit = cache.get(word);
    if (hit) return hit;
    const wordBytes = encoder.encode(word);
    const prefix = new Uint8Array(wordBytes.length + 1);
    prefix.set(wordBytes);
    prefix[wordBytes.length] = SEPARATOR;
    const result = [];
    for (const tail of fsa.completions(prefix, maxAnalyses)) {
      const sep = tail.indexOf(SEPARATOR);
      if (sep < 1) continue;
      result.push({
        lemma: decoder.decode(decodeSuffix(wordBytes, tail.subarray(0, sep))),
        tag: decoder.decode(tail.subarray(sep + 1)),
      });
    }
    if (cache.size >= 20000) cache.delete(cache.keys().next().value);
    cache.set(word, result);
    return result;
  }
  return { lookup };
}

/** Synthesis: lemma + exact tag -> inflected surfaces. The synth dictionary stores "<lemma>|<tag>" as the key. */
export function createSynthesisDictionary(bytes, { maxForms = 16 } = {}) {
  const fsa = createCfsa2Reader(bytes);
  function forms(lemma, tag) {
    if (typeof lemma !== 'string' || typeof tag !== 'string' || lemma.length > 80 || tag.length > 80) return [];
    const keyBytes = encoder.encode(`${lemma}|${tag}`);
    const prefix = new Uint8Array(keyBytes.length + 1);
    prefix.set(keyBytes);
    prefix[keyBytes.length] = SEPARATOR;
    const out = [];
    for (const tail of fsa.completions(prefix, maxForms)) {
      const sep = tail.indexOf(SEPARATOR);
      const encoded = sep < 0 ? tail : tail.subarray(0, sep);
      if (!encoded.length) continue;
      // The SUFFIX code is relative to the whole key "<lemma>|<tag>", not to the lemma alone.
      out.push(decoder.decode(decodeSuffix(keyBytes, encoded)));
    }
    return [...new Set(out)];
  }
  return { forms };
}
