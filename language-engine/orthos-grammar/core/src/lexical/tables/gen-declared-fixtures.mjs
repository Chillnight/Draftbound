// W7-GrammatikEngine: Erzeugt die Paritätsfixtures der Kleinschreibung (languageFold) und der NFC-Normalisierung für den
// Rust-Kern (Aufgabe M2-C2), vorbehaltlich C0. Referenz ist die JS-Funktion languageFold aus language-engine/lexicons.mjs
// bzw. String.prototype.normalize('NFC'), beide in der laufenden Node-Version. Geschrieben werden
//   tests/fixtures/w7-ge/declared-fold-paritaet.json und tests/fixtures/w7-ge/declared-nfc-paritaet.json.
// Format: Jeder Fall ist eine Zeichenkette "hex hex>hex hex" (Codepunkte in Hex, durch Leerzeichen getrennt).
// Handfälle sind als Codepunkt-Zahlen geschrieben (keine Escape-Zeichenketten), damit nichts unbemerkt umgedeutet wird.
// Aufruf: node src/lexical/tables/gen-declared-fixtures.mjs   (Ausgabe in den Kernordner der Arbeitskopie)
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { languageFold } from '../../../../../lexicons.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, '..', '..', '..', '..', '..', '..', 'tests', 'fixtures', 'w7-ge');
const REGIONS = ['de-DE', 'de-AT', 'de-CH'];
const MAX = 0x10ffff;
const hex = (c) => c.toString(16).padStart(4, '0');
const seq = (cps) => cps.map(hex).join(' ');
const str = (cps) => String.fromCodePoint(...cps);
const cpsOf = (s) => [...s].map((x) => x.codePointAt(0));
const isSurrogate = (c) => c >= 0xd800 && c <= 0xdfff;
/** Baut eine Zeichenkette aus Codepunkten (Zahlen) und ASCII-Text (Zeichenketten). */
const S = (...parts) => str(parts.flatMap((p) => (typeof p === 'number' ? [p] : cpsOf(p))));

/** Einfache, feste Zufallszahlen (mulberry32), damit die Fixtures reproduzierbar sind. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Testzeichen: deutsche Sonderfälle, Kombinationszeichen, Final_Sigma-Kontext, Ersatzpaare, Hangul, Singletons.
const POOL = [
  0x41, 0x61, 0x5a, 0x7a, 0xc4, 0xe4, 0xd6, 0xf6, 0xdc, 0xfc, 0xdf, 0x1e9e, 0x130, 0x131, 0x17f, 0xfb01, 0xfb02, 0x3a3,
  0x3c3, 0x3c2, 0x391, 0x3b1, 0x410, 0x430, 0x27, 0x2019, 0x2d, 0x301, 0x308, 0x345, 0x307, 0x323, 0x30a, 0x337, 0x1100,
  0x1161, 0x11a8, 0xac00, 0xac01, 0xd7a3, 0x212a, 0x212b, 0x2126, 0x2160, 0x340, 0x341, 0x10400, 0x10428, 0x1f600,
  0x1d15e, 0xe9, 0x65, 0x6f, 0xf8, 0x2000, 0x20, 0x31, 0x2e, 0x1e0b, 0x1e69, 0x1ea1, 0xff21,
];

const HAND_FOLD = [
  'GUVUIN',
  'Guvuin',
  'SS',
  S(0xdf),
  S(0x1e9e),
  S(0x1e9e, 0x1e9e),
  S(0x1e9e, 0x61),
  'Straße',
  'STRASSE',
  S(0x130),
  S(0x130, 'stanbul'),
  S(0x130, 0x307),
  S(0x49, 0x307),
  S(0x17f),
  S(0xfb01, 'nal'),
  S(0xfb01),
  S(0x3a3),
  S(0x3a3, 0x391),
  S(0x391, 0x3a3),
  S(0x391, 0x3a3, 0x391),
  S(0x39f, 0x394, 0x39f, 0x3a3),
  S(0x391, 0x3a3, 0x20, 0x392),
  S(0x391, 0x3a3, 0x2019, 0x392),
  S(0x391, 0x3a3, 0x27, 0x392),
  S(0x391, 0x3a3, 0x308),
  S(0x391, 0x3a3, 0x2e),
  S(0x41, 0x3c3),
  S(0x41, 0x3a3, 0x2e),
  S(0x3a3, 0x3a3),
  S(0xc4),
  S(0xd6),
  S(0xdc),
  S(0xc4, 'PFEL'),
  S(0xfc, 'ber'),
  S(0xdc, 'BER'),
  S(0x55, 0x308, 'BER'),
  S(0x75, 0x308, 'ber'),
  S(0x41, 0x30a),
  S(0xc5),
  S(0x212b),
  S(0x2126),
  S(0x212a),
  S(0x41, 0x307),
  S(0x1c4),
  S(0x1c5),
  S(0x1c6),
  S(0x1c7),
  S(0x216b),
  S(0xa7a0),
  S(0x1e0a),
  S(0x1e68),
  S(0x104, 0x105),
  S(0x1f0),
  S(0x149),
  S(0x390),
  S(0x3b0),
  S(0x1f88),
  S(0x1fbc),
  S(0x65, 0x301, 0x323),
  S(0x65, 0x323, 0x301),
  S(0x78, 0x345, 0x301),
  S(0x345, 0x301),
  S(0x1100, 0x1161, 0x11a8),
  S(0x1100, 0x1161),
  S(0xac00, 0x11a8),
  S(0x10400),
  S(0x10428),
  S(0x10400, 0x301),
  S(0x1f600),
  S(0x1f600, 'A'),
];

const HAND_NFC = [
  S(0x75, 0x308, 'ber'),
  S(0x41, 0x30a),
  S(0x212b),
  S(0x340),
  S(0x345, 0x301),
  S(0x78, 0x345, 0x301),
  S(0x1100, 0x1161, 0x11a8),
  S(0x1100, 0x1161),
  S(0xac00, 0x11a8),
  S(0x65, 0x301, 0x323),
  S(0x65, 0x323, 0x301),
  S(0x61, 0x345),
  S(0x1e0b),
  S(0x1e69),
  S(0x65, 0x304, 0x301),
  S(0x1e0b, 0x323),
  S(0x344),
  S(0xf73),
  S(0x10000, 0x301),
  S(0x1d5),
  S(0xc5),
  S(0x2000),
  S(0x1d15e),
  S(0xfb01),
  S(0x1c5),
  S(0x958),
  S(0x915, 0x93c),
  S(0xb47, 0xb3e),
  S(0x1100),
  S(0x1161),
  S(0x11a8),
  S(0xac00),
  S(0xd7a3),
  S(0x1100, 0x1161, 0x11a8, 0x1100, 0x1161, 0x11a8),
  S(0x6e, 0x303),
  S(0x61, 0x327),
  S(0x6f, 0x338),
  S(0x6f, 0x334),
  S(0x64, 0x334, 0x307),
  S(0x3b1, 0x301, 0x345),
];

function randomString(next, minLen, maxLen, pool) {
  const n = minLen + Math.floor(next() * (maxLen - minLen + 1));
  const out = [];
  for (let i = 0; i < n; i++) out.push(pool[Math.floor(next() * pool.length)]);
  return out;
}

// ---------------------------------------------------------------- Kleinschreibung
const foldSingle = [];
let identityBmp = 0;
for (let c = 0; c <= MAX; c++) {
  if (isSurrogate(c)) continue;
  const s = String.fromCodePoint(c);
  const values = REGIONS.map((r) => languageFold(s, r));
  if (values.some((v) => v !== values[0])) throw new Error(`languageFold unterscheidet Regionen bei ${hex(c)}`);
  if (values[0] !== s) foldSingle.push(`${hex(c)}>${seq(cpsOf(values[0]))}`);
  else if (c <= 0xffff) identityBmp++;
}
const nextFold = rng(20261014);
const foldWords = [];
for (const w of HAND_FOLD) foldWords.push(cpsOf(w));
for (let i = 0; i < 3000; i++) foldWords.push(randomString(nextFold, 1, 8, POOL));
const foldCases = [];
for (const cps of foldWords) {
  for (const r of REGIONS) {
    foldCases.push(`${seq(cps)}>${seq(cpsOf(languageFold(str(cps), r)))}`);
  }
}

// ---------------------------------------------------------------- NFC
const nfcSingle = [];
for (let c = 0; c <= MAX; c++) {
  if (isSurrogate(c)) continue;
  const s = String.fromCodePoint(c);
  const n = s.normalize('NFC');
  if (n !== s) nfcSingle.push(`${hex(c)}>${seq(cpsOf(n))}`);
}
const nextNfc = rng(7319);
const nfcPool = [...POOL, 0x6e, 0x303, 0x327, 0x338, 0x334, 0xd4d, 0xb3e, 0x1161, 0x11c2, 0xac1d, 0xf71, 0xf72];
const nfcWords = [];
for (const w of HAND_NFC) nfcWords.push(cpsOf(w));
for (let i = 0; i < 3000; i++) nfcWords.push(randomString(nextNfc, 1, 10, nfcPool));
const nfcCases = nfcWords.map((cps) => `${seq(cps)}>${seq(cpsOf(str(cps).normalize('NFC')))}`);

const meta = {
  quelle: `Node ${process.version}, Unicode ${process.versions.unicode}, ICU ${process.versions.icu}`,
  erzeugtDurch: 'core/src/lexical/tables/gen-declared-fixtures.mjs',
};
const foldJson = {
  format: 'w7-lexical-declared-fold-paritaet',
  formatVersion: 1,
  referenz: 'language-engine/lexicons.mjs languageFold(value, region)',
  regionen: REGIONS,
  seed: 20261014,
  identitaetBmp: identityBmp,
  ...meta,
  einzel: foldSingle,
  wortfaelle: foldCases,
};
const nfcJson = {
  format: 'w7-lexical-declared-nfc-paritaet',
  formatVersion: 1,
  referenz: 'String.prototype.normalize(NFC)',
  seed: 7319,
  ...meta,
  einzel: nfcSingle,
  zufall: nfcCases,
};
writeFileSync(join(fixtureDir, 'declared-fold-paritaet.json'), JSON.stringify(foldJson, null, 1) + '\n', 'utf8');
writeFileSync(join(fixtureDir, 'declared-nfc-paritaet.json'), JSON.stringify(nfcJson, null, 1) + '\n', 'utf8');
console.log(
  JSON.stringify(
    {
      foldEinzel: foldSingle.length,
      foldWortfaelle: foldCases.length,
      identitaetBmp: identityBmp,
      nfcEinzel: nfcSingle.length,
      nfcZufall: nfcCases.length,
    },
    null,
    2
  )
);
