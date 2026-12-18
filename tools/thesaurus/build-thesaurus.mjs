#!/usr/bin/env node
// Deterministic builder: OpenThesaurus text export -> candidate/lexicon/runtime/thesaurus/openthesaurus-de.json (+ manifest.json).
// Usage:
//   node tools/thesaurus/build-thesaurus.mjs [--source <openthesaurus.txt>] [--out <dir>] [--verify]
//   --verify  rebuilds in memory and fails (exit 1) unless the written data file and manifest match byte for byte.
// Inputs are untrusted data: the export is read as text only; nothing in it is executed.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createMorphologyDictionary } from '../../candidate/language-engine/morphology-fsa.mjs';
import { loadOrthosArtifact } from '../../candidate/desktop/orthos-loader.mjs';
import { REGISTER_LABELS, THESAURUS_REVISION, validateThesaurusData, posOfTag } from '../../candidate/language-engine/thesaurus.mjs';
import { registerOfLabel } from './registers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const DEFAULT_SOURCE = path.join(root, 'data/external/openthesaurus/unzipped/openthesaurus.txt');
const DEFAULT_OUT = path.join(root, 'candidate/lexicon/runtime/thesaurus');
const MORPH_DIR = path.join(root, 'candidate/lexicon/runtime/morphology-de');
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TERM_LENGTH = 40, MAX_WORDS = 3;
const WORD = /^\p{L}+(?:-\p{L}+)*$/u;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** Cleans one raw term: parenthetical groups become register marks (or are dropped), the rest must be letters. */
export function cleanTerm(raw) {
  const marks = new Set();
  const text = raw.replace(/\(([^()]*)\)/g, (_, inner) => {
    for (const part of inner.split(',')) {
      const name = registerOfLabel(part);
      if (name) marks.add(name);
    }
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_TERM_LENGTH) return null;
  const words = text.split(' ');
  if (words.length > MAX_WORDS || !words.every(w => WORD.test(w))) return null;
  let mask = 0;
  for (const name of marks) mask |= 1 << REGISTER_LABELS.indexOf(name);
  return { term: text, mask, phrase: words.length > 1 };
}

/** Parses the export into synsets: [{ entries: Map(term -> {mask, phrase}) }] with at least two distinct terms each. */
export function parseSynsets(text) {
  const synsets = [];
  let lines = 0, skipped = 0, rawTerms = 0, kept = 0;
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    lines++;
    const entries = new Map();
    for (const raw of line.split(';')) {
      rawTerms++;
      if (!raw.trim()) continue;
      const cleaned = cleanTerm(raw);
      if (!cleaned) continue;
      const previous = entries.get(cleaned.term);
      if (previous) previous.mask |= cleaned.mask;
      else entries.set(cleaned.term, { mask: cleaned.mask, phrase: cleaned.phrase });
    }
    if (entries.size < 2) { skipped++; continue; }
    kept += entries.size;
    synsets.push(entries);
  }
  return { synsets, stats: { lines, rawTerms, keptOccurrences: kept, skippedSynsets: skipped } };
}

/** Word class per term from the morphology dictionary: the most frequent class among analyses whose lemma is the term. */
export function assignPos(terms, morphology) {
  const codes = [];
  for (const { term, phrase } of terms) {
    if (phrase) { codes.push('x'); continue; }
    const counts = new Map();
    for (const analysis of morphology.lookup(term)) {
      if (analysis.lemma !== term) continue;
      const pos = posOfTag(analysis.tag);
      counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
    let best = 'u', bestCount = 0;
    for (const [pos, count] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (count > bestCount) { best = pos; bestCount = count; }
    }
    codes.push(best);
  }
  return codes.join('');
}

/** Builds the compact data object (deterministic: input order is kept, no timestamps). */
export function buildData(synsets, morphology, { ranks = null } = {}) {
  const termIndex = new Map(), termList = [];
  const occurrence = new Map(); // term -> { phrase }
  for (const entries of synsets) {
    for (const [term, info] of entries) {
      if (!termIndex.has(term)) { termIndex.set(term, termList.length); termList.push(term); occurrence.set(term, { term, phrase: info.phrase }); }
    }
  }
  const pos = assignPos(termList.map(t => occurrence.get(t)), morphology);
  let kept = synsets;
  if (ranks) {
    // Size cut (documented in the report): keep a synset only when one of its single words has a frequency class >= 3.
    kept = synsets.filter(entries => [...entries.keys()].some(t => !entries.get(t).phrase && ranks(t) >= 3));
  }
  const data = { schemaVersion: 1, dictionary: 'openthesaurus-de', terms: [], pos: '', synsets: [] };
  const used = new Map();
  const list = [];
  for (const entries of kept) {
    const flat = [];
    for (const [term, info] of entries) {
      let ti = used.get(term);
      if (ti === undefined) { ti = list.length; used.set(term, ti); list.push(term); }
      flat.push(ti, info.mask);
    }
    data.synsets.push(flat);
  }
  data.terms = list;
  data.pos = list.map(t => pos[termIndex.get(t)]).join('');
  validateThesaurusData(data);
  return data;
}

function sizeOf(data) { return Buffer.byteLength(JSON.stringify(data), 'utf8'); }

export async function main(argv = process.argv.slice(2)) {
  const args = { source: DEFAULT_SOURCE, out: DEFAULT_OUT, verify: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') args.source = path.resolve(argv[++i]);
    else if (argv[i] === '--out') args.out = path.resolve(argv[++i]);
    else if (argv[i] === '--verify') args.verify = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const sourceBytes = fs.readFileSync(args.source);
  const sourceText = sourceBytes.toString('utf8');
  const { synsets, stats } = parseSynsets(sourceText);

  const morphManifest = JSON.parse(fs.readFileSync(path.join(MORPH_DIR, 'manifest.json'), 'utf8'));
  const morphology = createMorphologyDictionary(new Uint8Array(fs.readFileSync(path.join(MORPH_DIR, 'german.dict'))));

  let data = buildData(synsets, morphology);
  let cut = null;
  if (sizeOf(data) > MAX_BYTES) {
    const orthos = (await loadOrthosArtifact()).engine;
    if (!orthos) throw new Error('Orthos artifact unavailable: cannot apply the rank cut');
    const before = sizeOf(data);
    data = buildData(synsets, morphology, { ranks: t => orthos.rankOf(t) });
    cut = { rule: 'keep synsets with a single word of Orthos rank >= 3', bytesBefore: before, bytesAfter: sizeOf(data) };
    if (sizeOf(data) > MAX_BYTES) throw new Error(`still ${sizeOf(data)} bytes after the rank cut`);
  }
  const json = JSON.stringify(data);
  const dataBytes = Buffer.from(json, 'utf8');
  const manifest = {
    schemaVersion: 1,
    product: 'Draftbound thesaurus',
    dictionary: 'openthesaurus-de',
    revision: THESAURUS_REVISION,
    source: {
      name: 'OpenThesaurus-Textversion.zip (openthesaurus.txt)',
      url: 'https://openthesaurus.de/export/OpenThesaurus-Textversion.zip',
      sha256: sha256(sourceBytes),
      bytes: sourceBytes.length,
      generated: (sourceText.match(/Automatically generated ([^\n]+)/u) ?? [])[1] ?? null,
    },
    licence: 'LGPL-2.1 or CC-BY-SA-4.0 (licensee chooses); attribution OpenThesaurus.de (Daniel Naber). See LICENSE-openthesaurus.txt.',
    builder: { path: 'tools/thesaurus/build-thesaurus.mjs', revision: THESAURUS_REVISION },
    morphology: { artifactVersion: morphManifest.artifactVersion, dictionarySha256: morphManifest.files?.['german.dict']?.sha256 ?? null },
    counts: {
      sourceLines: stats.lines,
      sourceTerms: stats.rawTerms,
      keptSynsets: data.synsets.length,
      keptOccurrences: data.synsets.reduce((n, s) => n + s.length / 2, 0),
      uniqueTerms: data.terms.length,
      singleWords: data.terms.filter(t => !t.includes(' ')).length,
      phrases: data.terms.filter(t => t.includes(' ')).length,
      cut,
    },
    file: { name: 'openthesaurus-de.json', bytes: dataBytes.length, sha256: sha256(dataBytes) },
  };
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';

  if (args.verify) {
    const dataPath = path.join(args.out, 'openthesaurus-de.json');
    const manifestPath = path.join(args.out, 'manifest.json');
    const storedData = fs.readFileSync(dataPath);
    const storedManifest = fs.readFileSync(manifestPath, 'utf8');
    const ok = Buffer.compare(storedData, dataBytes) === 0 && storedManifest === manifestText;
    console.log(JSON.stringify({ verify: ok ? 'match' : 'MISMATCH', bytes: dataBytes.length, sha256: manifest.file.sha256 }));
    if (!ok) process.exitCode = 1;
    return manifest;
  }
  fs.mkdirSync(args.out, { recursive: true });
  fs.writeFileSync(path.join(args.out, 'openthesaurus-de.json'), dataBytes);
  fs.writeFileSync(path.join(args.out, 'manifest.json'), manifestText);
  console.log(JSON.stringify(manifest.counts) + ' ' + dataBytes.length + ' bytes');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
