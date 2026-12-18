// Light, deterministic fingerprints for keys, revisions and cursors. Same algorithm and same output as `stableHash` and
// `stableStringify` in `language-engine/model.mjs`, but without importing that module: it pulls in the lexicon runtime,
// which would cost load time in the worker. `tests/analysis-contracts.test.mjs` pins fixed values and the equality with
// model.mjs. A fingerprint is only a filter and a key; equality of texts is always decided by comparing the texts (N5).

/** JSON-like serialisation with sorted object keys; sets and maps are sorted by code unit order. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value instanceof Set) return stableStringify([...value].sort());
  if (value instanceof Map)
    return stableStringify(
      [...value.entries()].sort(([a], [b]) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
    );
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
}

/** 128-bit fingerprint as 32 hexadecimal characters; hashes UTF-16 code units, equal in Node and browsers. */
export function stableHash(value) {
  const input = typeof value === 'string' ? value : stableStringify(value);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  let c = 0x85ebca6b;
  let d = 0xc2b2ae35;
  for (let index = 0; index < input.length; index++) {
    const unit = input.charCodeAt(index);
    a = Math.imul(a ^ unit, 0x01000193);
    b = Math.imul(b ^ (unit + index), 0x27d4eb2d);
    c = Math.imul(c ^ (unit + (index >>> 1)), 0x165667b1);
    d = Math.imul(d ^ (unit ^ index), 0x9e3779b1);
  }
  return [a, b, c, d].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

/** First `length` hexadecimal characters of the fingerprint. */
export const shortHash = (value, length = 16) => stableHash(value).slice(0, length);
