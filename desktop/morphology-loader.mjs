// Utility-owned only. Loads and verifies the German morphology artifact (lexicon/runtime/morphology-de) used by the
// comma/agreement rules. The renderer never receives the dictionaries; it only sees issues and a status.
// Missing, corrupt or unsupported data never break checking: the morphology-backed rules are simply not run and the
// status ('missing' | 'corrupt' | 'incompatible') is reported in diagnostics.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createMorphologyDictionary, createSynthesisDictionary } from '../language-engine/morphology-fsa.mjs';
import { createGermanSyntaxChecker, GERMAN_SYNTAX_REVISION } from '../language-engine/german-syntax.mjs';
import { createGermanVerbCasingChecker, GERMAN_VERB_CASING_REVISION } from '../language-engine/german-verb-casing.mjs';
import { createContextRuleRunner, CONTEXT_RULE_REVISION } from '../language-engine/context-rules.mjs';
import { CLAUSE_ANALYSIS_REVISION } from '../language-engine/clause-analysis.mjs';

export const MORPHOLOGY_ARTIFACT_PINS = Object.freeze({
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

/** @returns {{status:'ok'|'missing'|'corrupt'|'incompatible', revision:string, checker?:object}} */
export async function loadMorphologyArtifact({
  directory = new URL('../lexicon/runtime/morphology-de/', import.meta.url),
  reviewedRecords = [],
  pins = MORPHOLOGY_ARTIFACT_PINS,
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
    )
      return { status: 'incompatible', revision: 'unavailable' };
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
    const morphology = createMorphologyDictionary(files['german.dict']);
    const synthesis = createSynthesisDictionary(files['german_synth.dict']);
    const syntax = createGermanSyntaxChecker({
      morphology,
      synthesis,
      reviewedRecords,
    });
    const casing = createGermanVerbCasingChecker({ morphology });
    // DB-DE-CTX-0001/0002 (agent SA): clause analysis over the same injected dictionaries.
    const context = createContextRuleRunner({ morphology, synthesis });
    // One checker for the engine: both modules filter by the same allowedRules set and never share rule ids.
    const run = (text, options) => [
      ...syntax.run(text, options),
      ...casing.run(text, options),
      ...context(text, options),
    ];
    const revision = `${manifest.artifactVersion}|${GERMAN_SYNTAX_REVISION}|${GERMAN_VERB_CASING_REVISION}|${CONTEXT_RULE_REVISION}|${CLAUSE_ANALYSIS_REVISION}`;
    return { status: 'ok', revision, checker: Object.freeze({ run, revision }), morphology, synthesis };
  } catch (error) {
    return { status: error?.code === 'ENOENT' ? 'missing' : 'corrupt', revision: 'unavailable' };
  }
}
