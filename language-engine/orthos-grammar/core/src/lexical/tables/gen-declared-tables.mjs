// W7-GrammatikEngine: Generator der Tabellen für Kleinschreibung (languageFold) und NFC im Rust-Kern (Owner Paket C,
// Aufgabe M2-C2), vorbehaltlich C0. Quelle sind ausschließlich die Unicode-Funktionen der laufenden V8-Engine
// (String.prototype.normalize, toLocaleLowerCase, Unicode-Eigenschaftsklassen); keine Dateien aus dem Netz, keine Crates.
// Aufruf: node src/lexical/tables/gen-declared-tables.mjs   (schreibt ../case_tables.rs und ../nfc_tables.rs)
// Kanonische Klassen (ccc) werden nur als Rangfolge gespeichert: NFC/NFD entscheiden nur über Vergleiche und die Null.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MAX = 0x10ffff;
const LOCALES = ['de-AT', 'de-DE', 'de-CH'];
const str = (c) => String.fromCodePoint(c);
const isSurrogate = (c) => c >= 0xd800 && c <= 0xdfff;
const isHangulSyllable = (c) => c >= 0xac00 && c <= 0xd7a3;
const isHangulJamo = (c) =>
  (c >= 0x1100 && c <= 0x11ff) || (c >= 0xa960 && c <= 0xa97c) || (c >= 0xd7b0 && c <= 0xd7fb);
const hex = (c) => '0x' + c.toString(16).padStart(4, '0');
const cps = (s) => [...s].map((x) => x.codePointAt(0));

// 1. Kanonische Zerlegung (vollständig rekursiv), ohne Hangul-Silben (algorithmisch im Kern).
const decomp = new Map();
for (let c = 0; c <= MAX; c++) {
  if (isSurrogate(c) || isHangulSyllable(c)) continue;
  const s = str(c);
  const d = s.normalize('NFD');
  if (d !== s) decomp.set(c, cps(d));
}

// 2. Nicht-Starter (ccc > 0) unter den unzerlegbaren Codepunkten. Testprinzip: NFD ordnet zwei Nicht-Starter um,
//    wenn ccc(a) > ccc(b) > 0. U+0345 (ccc 240) und U+0301 (ccc 230) decken alle Werte 1–240 ab.
const A = str(0x345),
  B = str(0x301);
const reorders = (x, y) => (str(x) + str(y)).normalize('NFD') !== str(x) + str(y);
const isNonStarterAtom = (c) => reorders(0x345, c) || reorders(c, 0x301);
const atoms = [];
for (let c = 0; c <= MAX; c++) {
  if (isSurrogate(c) || isHangulSyllable(c) || decomp.has(c)) continue;
  if (isNonStarterAtom(c)) atoms.push(c);
}
const ATOMS_NS = new Set(atoms);
void A;
void B;

// 3. Rangfolge der kanonischen Klassen (ohne absolute Werte). rel(a, b): a und b tauschen bei NFD die Plätze.
const rel = (a, b) => a !== b && (str(a) + str(b)).normalize('NFD') === str(b) + str(a);
const cmp = (a, b) => (rel(a, b) ? 1 : rel(b, a) ? -1 : 0);
atoms.sort((a, b) => cmp(a, b) || a - b);
const ccc = new Map();
let rank = 0;
let prev = null;
for (const c of atoms) {
  if (prev === null || cmp(prev, c) !== 0) rank++;
  ccc.set(c, rank);
  prev = c;
}
// Prüfung: Rangfolge stimmt mit V8 für alle Paare überein.
let rankErrors = 0;
for (let i = 0; i < atoms.length; i++) {
  for (let j = 0; j < atoms.length; j++) {
    const a = atoms[i],
      b = atoms[j];
    const sign = Math.sign(ccc.get(a) - ccc.get(b));
    if (sign !== cmp(a, b)) rankErrors++;
  }
}
if (rankErrors !== 0) throw new Error(`ccc-Rangfolge widerspricht V8 in ${rankErrors} Paaren`);

const isStarter = (c) => {
  const d = decomp.has(c) ? decomp.get(c)[0] : c;
  return !ATOMS_NS.has(d);
};

// 4. Kompositionspaare (Starter, zweites Atom) → Komposit, aus V8-NFC einzelner Paare. Das zweite Atom ist ein
//    Nicht-Starter oder ein Starter mit Mc-Charakter (z. B. U+09BE nach U+09C7 ergibt U+09CB); beide Fälle zählen.
const lSet = new Set();
const cSet = new Set(atoms);
for (const [c, parts] of decomp) {
  lSet.add(c);
  lSet.add(parts[0]);
  for (const p of parts) if (!isHangulJamo(p)) cSet.add(p);
}
const composeTable = [];
for (const l of [...lSet].sort((x, y) => x - y)) {
  if (isHangulJamo(l) || isHangulSyllable(l) || !isStarter(l)) continue;
  for (const m of [...cSet].sort((x, y) => x - y)) {
    const s = str(l) + str(m);
    const n = s.normalize('NFC');
    const nc = cps(n);
    if (nc.length === 1 && n !== s) composeTable.push([l, m, nc[0]]);
  }
}
composeTable.sort((x, y) => x[0] - y[0] || x[1] - y[1]);

// 5. Kleinschreibung je Codepunkt (ohne Kontext) und Gleichheit der drei deutschen Regionen.
const lower = [];
for (let c = 0; c <= MAX; c++) {
  if (isSurrogate(c)) continue;
  const s = str(c);
  const variants = LOCALES.map((loc) => s.toLocaleLowerCase(loc));
  if (variants.some((v) => v !== variants[0])) throw new Error(`Regionen unterscheiden sich bei ${hex(c)}`);
  if (variants[0] !== s) {
    const m = cps(variants[0]);
    if (m.length > 3) throw new Error(`Kleinschreibung von ${hex(c)} hat mehr als drei Codepunkte`);
    lower.push([c, m]);
  }
}

// 6. Eigenschaften für Final_Sigma (Cased, Case_Ignorable) als sortierte Bereiche.
const ranges = (re) => {
  const out = [];
  let start = -1;
  for (let c = 0; c <= MAX + 1; c++) {
    const inSet = c <= MAX && !isSurrogate(c) && re.test(str(c));
    if (inSet && start < 0) start = c;
    if (!inSet && start >= 0) {
      out.push([start, c - 1]);
      start = -1;
    }
  }
  return out;
};
const cased = ranges(/\p{Cased}/u);
const caseIgnorable = ranges(/\p{Case_Ignorable}/u);

// 7. Ausgabe.
const decompList = [...decomp.entries()].sort((x, y) => x[0] - y[0]);
const cccList = [...ccc.entries()].sort((x, y) => x[0] - y[0]);
const header = (what) =>
  `// W7-GrammatikEngine: ${what} – GENERIERT durch src/lexical/tables/gen-declared-tables.mjs aus den Unicode-Funktionen von V8\n` +
  `// (Node ${process.version}, Unicode ${process.versions.unicode}, ICU ${process.versions.icu}). Nicht von Hand ändern.\n` +
  `// Vorbehaltlich C0; Bestandteil der M2-C2-Aufgabe (Kleinschreibung nach toLocaleLowerCase, NFC ohne Crate).\n`;

const caseRs =
  header('Tabellen der Kleinschreibung') +
  `\n/// Kleinschreibung je Codepunkt ohne Kontext (wie toLocaleLowerCase für de-AT, de-DE, de-CH). Null-Einträge: Ende.\n` +
  `pub static LOWER: &[(u32, [u32; 3])] = &[\n` +
  lower.map(([c, m]) => `    (${hex(c)}, [${[...m, 0, 0, 0].slice(0, 3).map(hex).join(', ')}]),`).join('\n') +
  `\n];\n` +
  `\n/// Bereiche [von, bis] mit der Eigenschaft Cased (für Final_Sigma).\n` +
  `pub static CASED: &[(u32, u32)] = &[\n` +
  cased.map(([a, b]) => `    (${hex(a)}, ${hex(b)}),`).join('\n') +
  `\n];\n` +
  `\n/// Bereiche [von, bis] mit der Eigenschaft Case_Ignorable (für Final_Sigma).\n` +
  `pub static CASE_IGNORABLE: &[(u32, u32)] = &[\n` +
  caseIgnorable.map(([a, b]) => `    (${hex(a)}, ${hex(b)}),`).join('\n') +
  `\n];\n`;

const nfcRs =
  header('Tabellen der Normalisierung NFC') +
  `\n/// Vollständige kanonische Zerlegung je Codepunkt (ohne Hangul-Silben). Sortiert nach Codepunkt.\n` +
  `pub static DECOMP: &[(u32, &[u32])] = &[\n` +
  decompList.map(([c, parts]) => `    (${hex(c)}, &[${parts.map(hex).join(', ')}]),`).join('\n') +
  `\n];\n` +
  `\n/// Rang der kanonischen Klasse je unzerlegbarem Nicht-Starter (1 = niedrigste Klasse). Starter: nicht enthalten.\n` +
  `pub static CCC: &[(u32, u8)] = &[\n` +
  cccList.map(([c, r]) => `    (${hex(c)}, ${r}),`).join('\n') +
  `\n];\n` +
  `\n/// Kompositionspaare (Starter, Nicht-Starter) → Komposit. Sortiert nach (Starter, Nicht-Starter).\n` +
  `pub static COMP: &[(u32, u32, u32)] = &[\n` +
  composeTable.map(([l, m, p]) => `    (${hex(l)}, ${hex(m)}, ${hex(p)}),`).join('\n') +
  `\n];\n`;

writeFileSync(join(here, '..', 'case_tables.rs'), caseRs, 'utf8');
writeFileSync(join(here, '..', 'nfc_tables.rs'), nfcRs, 'utf8');
console.log(
  JSON.stringify(
    {
      v8Unicode: process.versions.unicode,
      icu: process.versions.icu,
      decompositions: decompList.length,
      nonStarterAtoms: atoms.length,
      cccRanks: rank,
      compositionPairs: composeTable.length,
      lowerEntries: lower.length,
      casedRanges: cased.length,
      caseIgnorableRanges: caseIgnorable.length,
      rankErrors,
    },
    null,
    2
  )
);
