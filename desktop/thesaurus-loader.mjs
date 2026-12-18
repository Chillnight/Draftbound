// Utility-owned OpenThesaurus loader. The renderer only receives bounded advisory strings;
// it never receives the dictionary or an object capable of looking up terms.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createThesaurus } from '../language-engine/thesaurus.mjs';

export const THESAURUS_ARTIFACT_PINS = Object.freeze({
  revision: 'openthesaurus-de-module-2026.10.11-1',
  manifestSha256: 'e36eabf0c73746b83da540d575e63d5edfba1070b62b16dfd16d606a49174581',
  sourceSha256: '7053fb04783895e522564ec56abe3142bcb805fda5b551c702f2cc9724506819',
  dataSha256: 'af24a2f8a5765c38ed74c9079274bde85d5b72ddfb7c9fc3548594175d3907af',
});

const LIMITS = Object.freeze({ manifest: 64 * 1024, data: 3 * 1024 * 1024 });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unavailable = (status) => ({ status, revision: 'unavailable' });

async function boundedRead(file, limit) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw Object.assign(new Error('LIMIT'), { code: 'LIMIT' });
    const bytes = Buffer.alloc(stat.size);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw Object.assign(new Error('LIMIT'), { code: 'LIMIT' });
    return bytes;
  } finally {
    await handle.close();
  }
}

/**
 * Loads one pinned runtime dictionary and reuses the already loaded host morphology and Orthos engines.
 * Missing or invalid optional data never stops spelling or grammar checks.
 */
export async function loadThesaurusArtifact({
  directory = new URL('../lexicon/runtime/thesaurus/', import.meta.url),
  pins = THESAURUS_ARTIFACT_PINS,
  morphology = null,
  synthesis = null,
  orthos = null,
} = {}) {
  const at = (name) => new URL(name, directory);
  let manifestBytes;
  try {
    manifestBytes = await boundedRead(at('manifest.json'), LIMITS.manifest);
  } catch (error) {
    return unavailable(error?.code === 'ENOENT' ? 'missing' : 'corrupt');
  }
  if (sha256(manifestBytes) !== pins.manifestSha256) return unavailable('incompatible');
  try {
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (
      manifest?.schemaVersion !== 1 ||
      manifest.product !== 'Draftbound thesaurus' ||
      manifest.dictionary !== 'openthesaurus-de' ||
      manifest.revision !== pins.revision ||
      manifest.source?.sha256 !== pins.sourceSha256 ||
      manifest.file?.name !== 'openthesaurus-de.json' ||
      manifest.file?.sha256 !== pins.dataSha256 ||
      !Number.isSafeInteger(manifest.file.bytes) ||
      manifest.file.bytes < 1 ||
      manifest.file.bytes > LIMITS.data
    )
      return unavailable('incompatible');

    const bytes = await boundedRead(at('openthesaurus-de.json'), Math.min(LIMITS.data, manifest.file.bytes));
    if (bytes.length !== manifest.file.bytes || sha256(bytes) !== pins.dataSha256) return unavailable('corrupt');
    const data = JSON.parse(bytes.toString('utf8'));
    if (
      data?.schemaVersion !== 1 ||
      data.dictionary !== 'openthesaurus-de' ||
      !Array.isArray(data.terms) ||
      !Array.isArray(data.synsets) ||
      data.terms.length !== manifest.counts?.uniqueTerms ||
      data.synsets.length !== manifest.counts?.keptSynsets
    )
      return unavailable('corrupt');

    const thesaurus = createThesaurus({ data, morphology, synthesis, orthos });
    return { status: 'ok', revision: pins.revision, thesaurus };
  } catch (error) {
    return unavailable(error?.code === 'ENOENT' ? 'missing' : 'corrupt');
  }
}

export const THESAURUS_ARTIFACT_LIMITS = LIMITS;
