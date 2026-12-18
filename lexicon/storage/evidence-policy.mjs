import { createHash } from 'node:crypto';

const NONEMPTY = (value) => typeof value === 'string' && value.trim().length > 0;
const SHA256_HEX = /^[a-f0-9]{64}$/iu;
const FIXTURE_REVISION = /^fixture:evidence\[([^\]\r\n]+)\]$/u;
const SOURCE_FACT_FIELDS = new Set(['id', 'kind', 'strength', 'independenceGroup', 'reference', 'notes']);
export const CANONICAL_SOURCE_FACT_HASH_METHOD = 'SHA-256 of UTF-8 canonical JSON; recursively sorted object keys; array order preserved.';

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new TypeError('Source fact is not canonical JSON');
  return encoded;
}

/** Hash a typed source observation with recursively sorted object keys. */
export function canonicalSourceFactSha256(sourceFact) {
  return createHash('sha256').update(canonicalJson(sourceFact), 'utf8').digest('hex');
}

/**
 * Stable fixture-only evidence pin. The checksum is over JSON.stringify(sourceFact),
 * preserving the canonical record source object serialized by the writer.
 */
export function reviewedSourceFactSha256(sourceFact) {
  return createHash('sha256').update(JSON.stringify(sourceFact), 'utf8').digest('hex');
}

/**
 * Pure provenance and mirror-fact gate shared by the verifier and development writer.
 * It deliberately does not read files, query SQLite, or infer source trust.
 */
export function assertReviewedSourceEvidence(source, metadata, { confidence } = {}) {
  if (source === null || Array.isArray(source) || typeof source !== 'object') {
    throw new TypeError('record source must be an object');
  }
  if (metadata === null || Array.isArray(metadata) || typeof metadata !== 'object') {
    throw new Error(`evidence metadata for ${source.id ?? '(unknown)'} must be an object`);
  }
  // A targeted reference does not establish independence from another dictionary.
  // Carry the review ceiling through both writes and later corruption audits.
  if (metadata.maxConfidence !== undefined) {
    const ranks = { D: 0, C: 1, B: 2, A: 3 };
    if (!Object.hasOwn(ranks, metadata.maxConfidence)) throw new Error(`Invalid confidence ceiling for ${source.id}`);
    if (confidence !== undefined && (!Object.hasOwn(ranks, confidence)
      || ranks[confidence] > ranks[metadata.maxConfidence])) {
      throw new Error(`Record confidence exceeds reviewed source ceiling for ${source.id}`);
    }
  }

  const sourceFact = metadata.sourceFact;
  if (sourceFact === null || Array.isArray(sourceFact) || typeof sourceFact !== 'object'
    || Object.keys(sourceFact).some((key) => !SOURCE_FACT_FIELDS.has(key))) {
    throw new Error(`evidence metadata sourceFact for ${source.id ?? '(unknown)'} must contain only typed source fields`);
  }
  for (const field of ['id', 'kind', 'strength', 'reference']) {
    if (!NONEMPTY(sourceFact[field]) || sourceFact[field] !== source[field]) {
      throw new Error(`evidence metadata sourceFact disagrees with record_json source ${source.id ?? '(unknown)'}`);
    }
  }
  if (sourceFact.independenceGroup !== undefined && sourceFact.independenceGroup !== null
    && typeof sourceFact.independenceGroup !== 'string') {
    throw new Error(`evidence metadata sourceFact independenceGroup must be a string or null for ${source.id}`);
  }
  if (sourceFact.notes !== undefined && typeof sourceFact.notes !== 'string') {
    throw new Error(`evidence metadata sourceFact notes must be a string for ${source.id}`);
  }
  if ((sourceFact.independenceGroup ?? null) !== (source.independenceGroup ?? null)
    || (sourceFact.notes ?? '') !== (source.notes ?? '')) {
    throw new Error(`evidence metadata sourceFact disagrees with record_json source ${source.id}`);
  }

  if (metadata.sourceObservation !== undefined) {
    const observation = metadata.sourceObservation;
    if (observation === null || Array.isArray(observation) || typeof observation !== 'object'
      || !NONEMPTY(observation.inputArtifact) || !NONEMPTY(observation.sourceLookupId)
      || observation.factId !== source.id || observation.fact?.id !== source.id
      || observation.sourceLookupId !== (observation.fact.sourceLookupId ?? observation.fact.sourceId)
      || !SHA256_HEX.test(observation.inputArtifactSha256 ?? '')
      || !SHA256_HEX.test(metadata.sourceFactSha256 ?? '')
      || reviewedSourceFactSha256(observation.fact) !== metadata.sourceFactSha256.toLowerCase()) {
      throw new Error(`source observation fact or artifact pin differs for ${source.id}`);
    }
    if (observation.canonicalFactSha256 !== undefined) {
      if (observation.canonicalFactHashMethod !== CANONICAL_SOURCE_FACT_HASH_METHOD
        || !SHA256_HEX.test(observation.canonicalFactSha256)
        || canonicalSourceFactSha256(observation.fact) !== observation.canonicalFactSha256.toLowerCase()) {
        throw new Error(`canonical source observation fact hash differs for ${source.id}`);
      }
    }
  }

  const revision = metadata.sourceRevision ?? metadata.revision ?? metadata.retrieved;
  const checksum = metadata.checksum ?? metadata.sha256;
  const hasRevision = NONEMPTY(revision) || (Number.isSafeInteger(revision) && revision > 0);
  if (!hasRevision) throw new Error(`evidence metadata for ${source.id} lacks a revision or retrieval pin`);
  if (!NONEMPTY(metadata.attribution)) throw new Error(`evidence metadata for ${source.id} lacks attribution`);

  const fixtureMatch = typeof revision === 'string' ? FIXTURE_REVISION.exec(revision) : null;
  if (typeof revision === 'string' && revision.startsWith('fixture:') && !fixtureMatch) {
    throw new Error(`fixture evidence revision for ${source.id} must use fixture:evidence[${source.id}]`);
  }
  if (fixtureMatch) {
    if (fixtureMatch[1] !== source.id) {
      throw new Error(`fixture evidence revision must identify source ${source.id}`);
    }
    if (!NONEMPTY(metadata.license)) throw new Error(`fixture evidence metadata for ${source.id} lacks license`);
    if (typeof checksum !== 'string' || !SHA256_HEX.test(checksum)) {
      throw new Error(`fixture evidence metadata for ${source.id} needs a 64-hex SHA-256 checksum`);
    }
    if (checksum.toLowerCase() !== reviewedSourceFactSha256(sourceFact)) {
      throw new Error(`fixture evidence checksum does not match serialized sourceFact for ${source.id}`);
    }
    return true;
  }

  const referenceOnly = metadata.referenceOnly === true
    && (source.kind === 'reference' || metadata.allowTargetedFactEvidence === true);
  if (referenceOnly) return true;

  if (typeof checksum !== 'string' || !SHA256_HEX.test(checksum)) {
    throw new Error(`evidence metadata for ${source.id} needs a 64-hex SHA-256 checksum`);
  }
  if (!NONEMPTY(metadata.license)) throw new Error(`evidence metadata for ${source.id} lacks license`);
  return true;
}
