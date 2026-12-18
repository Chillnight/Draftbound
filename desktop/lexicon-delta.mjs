// Utility-owned only. Never import this Node module into the renderer.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { MORPHOLOGY } from '../language-engine/lexicon-runtime.mjs';
import { createMetadataLookup } from './lexicon-metadata.mjs';
// 2026.10.3: phase-7 records plus the language expansion 2026-10-09 (LEXICON-REVIEW.json); interjections allowed
// 2026.10.4: corrections 2026-10-09 (review R5): Feber DE+AT, leiwand deferred (dialect-only attestation)
// for spelling acceptance only (they never enter agreement/morphology rules).
// 2026.10.5 (W6 agent X): 1,778 new reviewed records (German Wiktionary and german-pos-dict facts, CC BY-SA 4.0) on top of
// the 77 records of 2026.10.4 (1,855 entries, 5,429 forms); the delta and this version move together.
const VERSION = '2026.10.5',
  MAX_BYTES = 2_000_000,
  MAX_RECORDS = 5000,
  MAX_FORMS = 50000;
const normalizeWord = (word) => word.normalize('NFC');
const seedMetadata = createMetadataLookup(MORPHOLOGY).metadata;
async function boundedRead(file, limit) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw Error('LIMIT');
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw Error('LIMIT');
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}
export async function loadLexiconDelta(directory = new URL('../lexicon/runtime/', import.meta.url)) {
  const fallback = (code) => ({
    status: code,
    runtimeVersion: 'seed-only',
    lookup: [],
    morphology: [],
    metadata: seedMetadata,
  });
  try {
    const manifestFile = new URL('delta-manifest.json', directory),
      file = new URL('delta.json', directory);
    const manifest = JSON.parse((await boundedRead(manifestFile, 4096)).toString('utf8'));
    if (manifest.schemaVersion !== 1 || manifest.runtimeVersion !== VERSION || manifest.file !== 'delta.json')
      throw Error('VERSION');
    const bytes = await boundedRead(file, MAX_BYTES);
    if (bytes.length !== manifest.bytes || createHash('sha256').update(bytes).digest('hex') !== manifest.sha256)
      throw Error('HASH');
    const data = JSON.parse(bytes.toString('utf8'));
    if (
      data.schemaVersion !== 1 ||
      data.runtimeVersion !== VERSION ||
      !Array.isArray(data.records) ||
      data.records.length > MAX_RECORDS ||
      data.records.length !== manifest.entries
    )
      throw Error('SCHEMA');
    const lookup = [],
      ids = new Set();
    let analyses = 0;
    const enums = {
      number: ['singular', 'plural'],
      case: ['nominative', 'genitive', 'dative', 'accusative'],
      gender: ['masculine', 'feminine', 'neuter'],
      person: ['first', 'second', 'third'],
      tense: ['present', 'preterite', 'perfect', 'pluperfect', 'future', 'future-perfect'],
      mood: ['indicative', 'subjunctive-i', 'subjunctive-ii', 'imperative', 'participle'],
      degree: ['positive', 'comparative', 'superlative'],
    };
    for (const record of data.records) {
      if (
        !record ||
        typeof record.id !== 'string' ||
        record.id.length > 160 ||
        ids.has(record.id) ||
        typeof record.lemma !== 'string' ||
        record.lemma.length > 100 ||
        !['noun', 'verb', 'adjective', 'adverb', 'interjection'].includes(record.pos) ||
        !['A', 'B'].includes(record.confidence) ||
        !['accepted', 'technical', 'regional', 'genre-specific'].includes(record.status) ||
        !Array.isArray(record.regions) ||
        !record.regions.length ||
        record.regions.some((region) => !['AT', 'DE', 'CH'].includes(region)) ||
        !Array.isArray(record.forms) ||
        !record.forms.length ||
        record.forms.length > 100
      )
        throw Error('SCHEMA');
      ids.add(record.id);
      for (const form of record.forms) {
        if (
          ++analyses > MAX_FORMS ||
          !form ||
          typeof form.surface !== 'string' ||
          form.surface.length > 100 ||
          !form.surface ||
          form.surface !== normalizeWord(form.surface) ||
          Object.keys(form).some((key) => key !== 'surface' && (!enums[key] || !enums[key].includes(form[key])))
        )
          throw Error('SCHEMA');
        lookup.push({ surface: form.surface, id: record.id, regions: record.regions, status: record.status });
      }
    }
    if (analyses !== manifest.analyses) throw Error('SCHEMA');
    const metadata = createMetadataLookup(MORPHOLOGY, data.records).metadata;
    return { status: 'ok', runtimeVersion: VERSION, lookup, morphology: data.records, metadata };
  } catch (error) {
    return fallback(error.code === 'ENOENT' ? 'missing' : error.message === 'VERSION' ? 'incompatible' : 'corrupt');
  }
}
