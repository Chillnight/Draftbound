// Loads and verifies the German spelling artifact Draftbound Orthos (lexicon/runtime/orthos-de).
// Used by the utility process (desktop/language-utility.mjs), the backend worker thread (backend-worker.mjs) and the
// lexicon coverage worker (lexicon/coverage/worker.mjs), always through desktop/german-spelling.mjs. Never by the renderer.
// A missing, corrupt or incompatible artifact never throws: the status is returned (and shown in diagnostics),
// German spelling is then unavailable. There is no Hunspell fallback here.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createDafsa } from '../language-engine/orthos/dafsa.mjs';
import { createOrthos } from '../language-engine/orthos/engine.mjs';

// Pins of the artifact version this build expects. manifestSha256 is the SHA-256 of manifest.json itself.
export const ORTHOS_ARTIFACT_PINS = Object.freeze({
  artifactVersion: 'orthos-de-2026.12.1',
  manifestSha256: '3392068c2a9745f0dc509132cd5d042531bebcf5c7a00c7426dba78b2c2228da',
});
const REGIONS = Object.freeze(['DE', 'AT', 'CH']);
// Hard size caps per file. The manifest supplies the exact byte count, the cap only bounds what a manifest may demand.
const LIMITS = Object.freeze({
  'manifest.json': 65_536,
  'orthos-de.dafsa': 16 * 1024 * 1024,
  'orthos-de.payloads.bin': 1024 * 1024,
  'orthos-de.ranks.bin': 1024 * 1024,
  'orthos-de.meta.json': 1024 * 1024,
  'NOTICE.txt': 64 * 1024,
});
// W6-X: the frequency classes (orthos-de.ranks.bin, one byte per payload index) are read, verified and passed to the engine.
const ARTIFACT_FILES = Object.freeze([
  'orthos-de.dafsa',
  'orthos-de.payloads.bin',
  'orthos-de.ranks.bin',
  'orthos-de.meta.json',
  'NOTICE.txt',
]);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unavailable = (status) => ({ status, revision: 'unavailable' });

function limitError() {
  return Object.assign(new Error('LIMIT'), { code: 'LIMIT' });
}

async function boundedRead(file, limit) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw limitError();
    const bytes = Buffer.alloc(stat.size);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw limitError();
    return bytes;
  } finally {
    await handle.close();
  }
}

// Every value of the DAFSA must index an existing payload. The reader validates the structure, not the value range.
// W6-P: the reader keeps the largest value of its validation pass (the same maximum as a walk over all nodes).
function maxValueOf(dafsa) {
  return dafsa.maxValue;
}

/**
 * @param {{ directory?: URL|string, pins?: object }} [options]
 * @returns {Promise<{status: 'ok', revision: string, engine: object} | {status: 'missing'|'corrupt'|'incompatible', revision: 'unavailable'}>}
 */
export async function loadOrthosArtifact({
  directory = new URL('../lexicon/runtime/orthos-de/', import.meta.url),
  pins = ORTHOS_ARTIFACT_PINS,
} = {}) {
  const at = (name) => new URL(name, directory);
  let manifestBytes;
  try {
    manifestBytes = await boundedRead(at('manifest.json'), LIMITS['manifest.json']);
  } catch (error) {
    return unavailable(error?.code === 'ENOENT' ? 'missing' : 'corrupt');
  }
  if (sha256(manifestBytes) !== pins.manifestSha256) return unavailable('incompatible');
  try {
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (
      manifest?.schemaVersion !== 1 ||
      manifest.product !== 'Draftbound Orthos' ||
      manifest.dictionary !== 'orthos-de' ||
      manifest.artifactVersion !== pins.artifactVersion
    )
      return unavailable('incompatible');
    const listed = new Map((Array.isArray(manifest.files) ? manifest.files : []).map((entry) => [entry?.name, entry]));
    const data = {};
    for (const name of ARTIFACT_FILES) {
      const expected = listed.get(name);
      if (!expected || !Number.isSafeInteger(expected.bytes) || typeof expected.sha256 !== 'string')
        return unavailable('corrupt');
      const bytes = await boundedRead(at(name), Math.min(LIMITS[name], expected.bytes));
      if (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256) return unavailable('corrupt');
      data[name] = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    const meta = JSON.parse(Buffer.from(data['orthos-de.meta.json']).toString('utf8'));
    if (
      meta?.schemaVersion !== 1 ||
      meta.artifactVersion !== pins.artifactVersion ||
      meta.dictionary !== 'orthos-de' ||
      JSON.stringify(meta.regions) !== JSON.stringify(REGIONS)
    )
      return unavailable('incompatible');
    const payloads = data['orthos-de.payloads.bin'];
    if (payloads.length % 4 !== 0 || payloads.length / 4 !== meta.payloadCount) return unavailable('corrupt');
    const dafsa = createDafsa(data['orthos-de.dafsa']);
    if (maxValueOf(dafsa) >= meta.payloadCount) return unavailable('corrupt');
    const ranks = data['orthos-de.ranks.bin'];
    if (ranks.length !== meta.payloadCount) return unavailable('corrupt');
    // W6-P: the engine takes the reader created (and validated) above instead of validating the automaton a second time.
    const engine = createOrthos({
      dafsaBytes: data['orthos-de.dafsa'],
      dafsa,
      payloadBytes: payloads,
      rankBytes: ranks,
      meta,
    });
    return { status: 'ok', revision: pins.artifactVersion, engine };
  } catch (error) {
    if (error?.code === 'ENOENT') return unavailable('missing');
    return unavailable(String(error?.message ?? '').startsWith('DAFSA_UNSUPPORTED') ? 'incompatible' : 'corrupt');
  }
}
