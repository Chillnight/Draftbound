// W7-GrammatikEngine: Generator fuer orthos-grammar-g1\src\unicode_tables.rs (Aufgabe M0-G1B, Variante b; Uebernahme M1-B1 vorbehaltlich C0, unveraendert).
// Erzeugt inklusive Bereichstabellen fuer \p{L}, \p{M}, \p{N}, \p{Lu} aus der Unicode-Regex-Engine von Node selbst.
// Damit hat der Rust-Kern exakt den Zeichenbestand, den die JavaScript-Variante (a) bei denselben Regeln nutzt.
// Kein Download, keine Fremddaten. Aufruf: node gen-unicode-tables.mjs <Ausgabedatei.rs>
import fs from 'node:fs';
import process from 'node:process';

const outFile = process.argv[2];
if (!outFile) {
  console.error('Ausgabedatei fehlt');
  process.exit(2);
}

const PROPS = [
  ['LETTER', 'L', /\p{L}/u],
  ['MARK', 'M', /\p{M}/u],
  ['NUMBER', 'N', /\p{N}/u],
  ['UPPER', 'Lu', /\p{Lu}/u],
];

const MAX_CP = 0x10ffff;
const lines = [];
lines.push(
  '// W7-GrammatikEngine: GENERIERT von messung\\g1\\wasm\\tools\\gen-unicode-tables.mjs - nicht von Hand aendern.'
);
lines.push(
  `// Quelle: Node ${process.version}, ICU ${process.versions.icu}, Unicode ${process.versions.unicode} (Regex \\p{..} mit Flag u).`
);
lines.push('// Bereiche sind inklusive [lo, hi], aufsteigend und disjunkt. Abfrage per binaerer Suche in unicode.rs.');
lines.push(`pub const NODE_UNICODE_VERSION: &str = "${process.versions.unicode}";`);
lines.push(`pub const NODE_ICU_VERSION: &str = "${process.versions.icu}";`);
lines.push('');

const counts = {};
for (const [name, label, re] of PROPS) {
  const ranges = [];
  let start = -1;
  for (let cp = 0; cp <= MAX_CP; cp++) {
    const hit = re.test(String.fromCodePoint(cp));
    if (hit && start < 0) start = cp;
    if (!hit && start >= 0) {
      ranges.push([start, cp - 1]);
      start = -1;
    }
  }
  if (start >= 0) ranges.push([start, MAX_CP]);
  counts[label] = { ranges: ranges.length, codepoints: ranges.reduce((s, [a, b]) => s + (b - a + 1), 0) };
  lines.push(`// \\p{${label}}: ${ranges.length} Bereiche, ${counts[label].codepoints} Codepunkte.`);
  lines.push(`pub static ${name}: &[(u32, u32)] = &[`);
  for (let i = 0; i < ranges.length; i += 6) {
    const chunk = ranges
      .slice(i, i + 6)
      .map(
        ([a, b]) =>
          `(0x${a.toString(16).toUpperCase().padStart(4, '0')}, 0x${b.toString(16).toUpperCase().padStart(4, '0')})`
      );
    lines.push(`    ${chunk.join(', ')},`);
  }
  lines.push('];');
  lines.push('');
}

fs.writeFileSync(outFile, lines.join('\n') + '\n', 'utf8');
console.log(
  JSON.stringify({
    out: outFile,
    node: process.version,
    icu: process.versions.icu,
    unicode: process.versions.unicode,
    counts,
  })
);
