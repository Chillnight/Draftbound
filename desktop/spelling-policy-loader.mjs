// Utility-owned only. The renderer receives issues and suggestions, never the
// reviewed policy bundle or its source index.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const SPELLING_POLICY_ARTIFACT_VERSION = '2026-10-07-v1';
export const SPELLING_POLICY_BUNDLE_PINS = Object.freeze({
  manifestSha256: '5223739915a11e0adea7fcb7d8bdeb42ca54aec7c1a99806b150a3564f325520',
  policiesSha256: 'e7a8cfe1c08ed5796da2613ac30b32f7f450075c568243c4873bec152865b328',
  noticeSha256: '3bd23ebe59cfa9bee28dc2445b9c1eac8cc6db72799c562617756c9152cbae68',
  policySetId: 'enrichment-spelling-policy-approval-20261006-v1',
  approvalManifestSha256: 'e9d98551ac003ecc6a413aaa88dd2430781294c97a9a504b37881565a9126884',
  importMetadataSha256: '6cb5a14b447a8f1075d40312cf4abdb89fdc14affdc38396e1e0e03686778f19',
  sourceMasterSha256: 'a58a3100d234ca4334008629a1ff5976bb2056bfb6fd98df3388902f97f9284d',
});

const LIMITS = Object.freeze({
  manifest: 16_384,
  policies: 65_536,
  notice: 16_384,
  total: 98_304,
  rows: 26,
  sources: 11,
});
const expectedRuntimePolicies = Object.freeze({
  KNOWN_MISSPELLING: 'FORBIDDEN_STANDARD_SPELLING',
  FORMER_STANDARD: 'WARN',
});
const regions = new Set(['AT', 'DE', 'CH']);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const plainString = (value, max = 500) => typeof value === 'string' && value.length > 0 && value.length <= max;

async function boundedRead(file, limit) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('LIMIT');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw new Error('LIMIT');
    return bytes.subarray(0, length);
  } finally {
    await handle.close();
  }
}

function validateRow(row, sourcesByFactId) {
  if (
    !isRecord(row) ||
    !plainString(row.id, 200) ||
    !plainString(row.surface, 100) ||
    row.surface !== row.surface.normalize('NFC') ||
    !regions.has(row.region) ||
    !Array.isArray(row.regions) ||
    row.regions.length !== 1 ||
    row.regions[0] !== row.region ||
    !Object.hasOwn(expectedRuntimePolicies, row.status) ||
    row.runtimePolicy !== expectedRuntimePolicies[row.status] ||
    row.verificationState !== 'VERIFIED' ||
    row.confidence !== 'B' ||
    !Array.isArray(row.targets) ||
    row.targets.length !== 1 ||
    !plainString(row.targets[0], 100) ||
    row.targets[0] !== row.targets[0].normalize('NFC') ||
    row.targets[0] === row.surface ||
    !Array.isArray(row.sourceIds) ||
    !row.sourceIds.length ||
    row.sourceIds.some((id) => !plainString(id, 200) || !sourcesByFactId.has(id)) ||
    !isRecord(row.sourceFactHashes) ||
    !Array.isArray(row.lookupIds) ||
    !row.lookupIds.length ||
    !isRecord(row.surfaceScope) ||
    row.surfaceScope.exactSurface !== row.surface ||
    !plainString(row.databasePolicyJsonSha256, 64) ||
    !/^[a-f0-9]{64}$/u.test(row.databasePolicyJsonSha256)
  )
    throw new Error('SCHEMA');
  for (const sourceId of row.sourceIds) {
    const source = sourcesByFactId.get(sourceId);
    if (row.sourceFactHashes[sourceId] !== source.sourceFactSha256 || !row.lookupIds.includes(source.sourceLookupId))
      throw new Error('SCHEMA');
  }
}

function validateSources(sources) {
  if (!Array.isArray(sources) || sources.length !== LIMITS.sources) throw new Error('SCHEMA');
  const byFactId = new Map();
  for (const source of sources) {
    if (
      !isRecord(source) ||
      !plainString(source.sourceFactId, 200) ||
      byFactId.has(source.sourceFactId) ||
      !/^[a-f0-9]{64}$/u.test(source.sourceFactSha256 ?? '') ||
      !plainString(source.sourceLookupId, 200) ||
      !plainString(source.provider, 80) ||
      !plainString(source.url, 2048) ||
      !plainString(source.retrieved, 30) ||
      !plainString(source.attribution, 500) ||
      source.referenceOnly !== true ||
      !plainString(source.inputArtifact, 300) ||
      !/^[a-f0-9]{64}$/u.test(source.inputArtifactSha256 ?? '') ||
      source.reuseLicenseStatus !== 'NOT_ASSESSED'
    )
      throw new Error('SCHEMA');
    byFactId.set(source.sourceFactId, source);
  }
  return byFactId;
}

function validateManifest(manifest, manifestBytes, policiesBytes, noticeBytes) {
  if (
    !isRecord(manifest) ||
    manifest.schemaVersion !== 1 ||
    manifest.artifactType !== 'draftbound.spelling-policy' ||
    manifest.artifactVersion !== SPELLING_POLICY_ARTIFACT_VERSION ||
    manifest.policySetId !== SPELLING_POLICY_BUNDLE_PINS.policySetId ||
    manifest.policyCount !== LIMITS.rows ||
    manifest.sourceCount !== LIMITS.sources ||
    manifest.payloadBytes !== policiesBytes.length + noticeBytes.length ||
    manifest.sourceMasterSha256 !== SPELLING_POLICY_BUNDLE_PINS.sourceMasterSha256 ||
    !isRecord(manifest.approvedImport) ||
    manifest.approvedImport.manifestId !== SPELLING_POLICY_BUNDLE_PINS.policySetId ||
    manifest.approvedImport.manifestSha256 !== SPELLING_POLICY_BUNDLE_PINS.approvalManifestSha256 ||
    manifest.approvedImport.importMetadataSha256 !== SPELLING_POLICY_BUNDLE_PINS.importMetadataSha256 ||
    manifest.approvedImport.acceptedLexicalRecords !== 0 ||
    manifest.approvedImport.runtimeEligiblePromotions !== 0 ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== 2 ||
    !isRecord(manifest.limits) ||
    manifest.limits.maxPolicies !== LIMITS.rows ||
    manifest.limits.maxSources !== LIMITS.sources ||
    manifest.limits.maxPoliciesBytes !== LIMITS.policies ||
    manifest.limits.maxNoticeBytes !== LIMITS.notice ||
    manifest.limits.maxManifestBytes !== LIMITS.manifest ||
    manifest.limits.maxTotalBytes !== LIMITS.total ||
    manifestBytes.length + policiesBytes.length + noticeBytes.length > LIMITS.total
  )
    throw new Error('SCHEMA');
  const files = new Map(manifest.files.map((entry) => [entry?.file, entry]));
  const policyEntry = files.get('policies.json'),
    noticeEntry = files.get('source-notice.txt');
  if (
    files.size !== 2 ||
    !policyEntry ||
    !noticeEntry ||
    policyEntry.bytes !== policiesBytes.length ||
    policyEntry.sha256 !== SPELLING_POLICY_BUNDLE_PINS.policiesSha256 ||
    noticeEntry.bytes !== noticeBytes.length ||
    noticeEntry.sha256 !== SPELLING_POLICY_BUNDLE_PINS.noticeSha256
  )
    throw new Error('SCHEMA');
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/** Load the approved, hash-pinned bundle once inside the Utility process. */
export async function loadSpellingPolicyBundle(
  directory = new URL('../lexicon/runtime/spelling-policy-v1/', import.meta.url)
) {
  const fallback = (status) => ({
    status,
    artifactVersion: SPELLING_POLICY_ARTIFACT_VERSION,
    revision: `${status}:${SPELLING_POLICY_ARTIFACT_VERSION}`,
    manifestSha256: null,
    policyCount: 0,
    sourceCount: 0,
    policies: [],
    sources: [],
  });
  try {
    const manifestBytes = await boundedRead(new URL('manifest.json', directory), LIMITS.manifest);
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (manifest?.artifactVersion !== SPELLING_POLICY_ARTIFACT_VERSION) throw new Error('VERSION');
    if (hash(manifestBytes) !== SPELLING_POLICY_BUNDLE_PINS.manifestSha256) throw new Error('HASH');
    const policiesBytes = await boundedRead(new URL('policies.json', directory), LIMITS.policies);
    const noticeBytes = await boundedRead(new URL('source-notice.txt', directory), LIMITS.notice);
    if (
      hash(policiesBytes) !== SPELLING_POLICY_BUNDLE_PINS.policiesSha256 ||
      hash(noticeBytes) !== SPELLING_POLICY_BUNDLE_PINS.noticeSha256
    )
      throw new Error('HASH');
    validateManifest(manifest, manifestBytes, policiesBytes, noticeBytes);
    const payload = JSON.parse(policiesBytes.toString('utf8'));
    if (
      !isRecord(payload) ||
      payload.schemaVersion !== 1 ||
      payload.policySetId !== SPELLING_POLICY_BUNDLE_PINS.policySetId ||
      payload.policySetVersion !== SPELLING_POLICY_ARTIFACT_VERSION ||
      !isRecord(payload.sourceApproval) ||
      payload.sourceApproval.manifestId !== manifest.approvedImport.manifestId ||
      payload.sourceApproval.manifestSha256 !== manifest.approvedImport.manifestSha256 ||
      payload.sourceApproval.importMetadataSha256 !== manifest.approvedImport.importMetadataSha256 ||
      typeof payload.sourceNotice !== 'string' ||
      !payload.sourceNotice.includes('reuse licensing was not assessed') ||
      !payload.sourceNotice.includes('does not grant rights') ||
      !Array.isArray(payload.policies) ||
      payload.policies.length !== LIMITS.rows
    )
      throw new Error('SCHEMA');
    const sourcesByFactId = validateSources(payload.sources);
    const seen = new Set();
    for (const row of payload.policies) {
      validateRow(row, sourcesByFactId);
      const key = `${row.region}\u0000${row.surface}`;
      if (seen.has(key)) throw new Error('SCHEMA');
      seen.add(key);
    }
    const policies = deepFreeze(structuredClone(payload.policies));
    const sources = deepFreeze(structuredClone(payload.sources));
    return {
      status: 'ok',
      artifactVersion: SPELLING_POLICY_ARTIFACT_VERSION,
      policySetVersion: payload.policySetVersion,
      revision: `${SPELLING_POLICY_ARTIFACT_VERSION}:${SPELLING_POLICY_BUNDLE_PINS.manifestSha256}`,
      manifestSha256: SPELLING_POLICY_BUNDLE_PINS.manifestSha256,
      policyCount: policies.length,
      sourceCount: sources.length,
      policies,
      sources,
    };
  } catch (error) {
    const status = error?.code === 'ENOENT' ? 'missing' : error?.message === 'VERSION' ? 'incompatible' : 'corrupt';
    return fallback(status);
  }
}
