// W7-GrammatikEngine: Lexik-Datenlader (Owner Paket C), vorbehaltlich C0. NUR Node, nur im Hintergrundprozess benutzbar
// (liest das Dateisystem). Der Renderer erhält keine Wörterbücher. Prüft Manifest, NOTICE und Dateihashen mit denselben
// Pins wie desktop/morphology-loader.mjs (tests/w7-ge-lexical.test.mjs prüft die Gleichheit). Fehlerstatus wie dort:
// missing (Datei fehlt), corrupt (Größe, Hash, NOTICE), incompatible (Manifest, Version, Pin). Keine Ausnahme nach außen.
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';

/** Gleiche Pins wie desktop/morphology-loader.mjs MORPHOLOGY_ARTIFACT_PINS (Gleichheit im Test geprüft). */
export const LEXICAL_DATA_PINS = Object.freeze({
  artifactVersion: 'german-pos-dict-1.2.4-r1',
  manifestSha256: 'abd217a96ae27467cf3d4892ce8db6306d2355d23062f9b03b57ee7e3cabcab9',
  noticeSha256: '63a9e3fc2eb7bcb0d6e79e440e9c215b35e3cfb223e6cf40dbc992c3dfde8739',
});
const LIMITS = Object.freeze({ manifest: 16_384, notice: 16_384, dict: 4 * 1024 * 1024 });
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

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
 * @returns {Promise<{status:'ok', revision:string, dictBytes:Uint8Array, synthBytes:Uint8Array}
 *   | {status:'missing'|'corrupt'|'incompatible', revision:'unavailable'}>}
 */
export async function loadLexicalData({
  directory = new URL('../../lexicon/runtime/morphology-de/', import.meta.url),
  pins = LEXICAL_DATA_PINS,
} = {}) {
  const at = (name) => new URL(name, directory);
  let manifestBytes;
  try {
    manifestBytes = await boundedRead(at('manifest.json'), LIMITS.manifest);
  } catch (error) {
    return { status: error?.code === 'ENOENT' ? 'missing' : 'corrupt', revision: 'unavailable' };
  }
  try {
    if (hash(manifestBytes) !== pins.manifestSha256) return { status: 'incompatible', revision: 'unavailable' };
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (
      manifest?.schemaVersion !== 1 ||
      manifest.artifactType !== 'draftbound.morphology-de' ||
      manifest.artifactVersion !== pins.artifactVersion
    ) {
      return { status: 'incompatible', revision: 'unavailable' };
    }
    if (hash(await boundedRead(at('NOTICE.txt'), LIMITS.notice)) !== pins.noticeSha256)
      return { status: 'corrupt', revision: 'unavailable' };
    const files = {};
    for (const name of ['german.dict', 'german_synth.dict']) {
      const expected = manifest.files?.[name];
      const bytes = await boundedRead(at(name), LIMITS.dict);
      if (!expected || bytes.length !== expected.bytes || hash(bytes) !== expected.sha256)
        return { status: 'corrupt', revision: 'unavailable' };
      files[name] = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    return {
      status: 'ok',
      revision: manifest.artifactVersion,
      dictBytes: files['german.dict'],
      synthBytes: files['german_synth.dict'],
    };
  } catch (error) {
    return { status: error?.code === 'ENOENT' ? 'missing' : 'corrupt', revision: 'unavailable' };
  }
}
