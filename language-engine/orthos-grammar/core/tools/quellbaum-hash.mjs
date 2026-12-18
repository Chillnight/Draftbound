// W7-GrammatikEngine: Quellbaum-Hash des Orthos-Grammatikkerns für build_revision (GL-A1, vorbehaltlich C0).
// Aufruf: node tools/quellbaum-hash.mjs <Crate-Wurzel>. Hash: FNV-1a 64 über alle Dateien unter src/ sowie Cargo.toml und
// Cargo.lock, sortiert nach relativem Pfad (/), je Datei: Pfad, NUL, Inhalt, NUL. Ausgabe: 16 Hex-Ziffern ohne Zeilenende.
// Keine Abhängigkeiten, nur Node-Standardbibliothek.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const wurzel = path.resolve(process.argv[2] ?? '.');

function sammle(relVerzeichnis) {
  const dateien = [];
  for (const eintrag of readdirSync(path.join(wurzel, relVerzeichnis), { withFileTypes: true })) {
    const rel = `${relVerzeichnis}/${eintrag.name}`;
    if (eintrag.isDirectory()) dateien.push(...sammle(rel));
    else if (eintrag.isFile()) dateien.push(rel);
  }
  return dateien;
}

const liste = [...sammle('src'), 'Cargo.toml', 'Cargo.lock'].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const PRIMZAHL = 0x100000001b3n;
const MASKE64 = (1n << 64n) - 1n;
let h = 0xcbf29ce484222325n;

function mische(bytes) {
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * PRIMZAHL) & MASKE64;
  }
}

for (const rel of liste) {
  mische(Buffer.from(rel, 'utf8'));
  mische([0]);
  mische(readFileSync(path.join(wurzel, rel)));
  mische([0]);
}

process.stdout.write(h.toString(16).padStart(16, '0'));
