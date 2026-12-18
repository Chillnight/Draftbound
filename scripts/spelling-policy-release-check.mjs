import { createHash } from 'node:crypto';

export const SPELLING_POLICY_RELEASE_PINS = Object.freeze({
  artifactVersion: '2026-10-07-v1',
  policySetId: 'enrichment-spelling-policy-approval-20261006-v1',
  manifestSha256: '5223739915a11e0adea7fcb7d8bdeb42ca54aec7c1a99806b150a3564f325520',
  policiesSha256: 'e7a8cfe1c08ed5796da2613ac30b32f7f450075c568243c4873bec152865b328',
  noticeSha256: '3bd23ebe59cfa9bee28dc2445b9c1eac8cc6db72799c562617756c9152cbae68',
  approvalManifestSha256: 'e9d98551ac003ecc6a413aaa88dd2430781294c97a9a504b37881565a9126884',
  importMetadataSha256: '6cb5a14b447a8f1075d40312cf4abdb89fdc14affdc38396e1e0e03686778f19',
  sourceMasterSha256: 'a58a3100d234ca4334008629a1ff5976bb2056bfb6fd98df3388902f97f9284d',
  policyCount: 26,
  sourceCount: 11,
  maxPoliciesBytes: 65_536,
  maxNoticeBytes: 16_384,
  maxManifestBytes: 16_384,
  maxTotalBytes: 98_304
});

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const record = value => value && typeof value === 'object' && !Array.isArray(value);

export function verifySpellingPolicyBundleBuffers({ manifestBytes, policiesBytes, noticeBytes }) {
  const pins = SPELLING_POLICY_RELEASE_PINS;
  if (!Buffer.isBuffer(manifestBytes) || !Buffer.isBuffer(policiesBytes) || !Buffer.isBuffer(noticeBytes)) throw new TypeError('Bundle inputs must be Buffers');
  if (manifestBytes.length > pins.maxManifestBytes || policiesBytes.length > pins.maxPoliciesBytes || noticeBytes.length > pins.maxNoticeBytes
    || manifestBytes.length + policiesBytes.length + noticeBytes.length > pins.maxTotalBytes) throw new Error('Bundle size limit exceeded');
  if (hash(manifestBytes) !== pins.manifestSha256 || hash(policiesBytes) !== pins.policiesSha256 || hash(noticeBytes) !== pins.noticeSha256) throw new Error('Bundle SHA-256 pin mismatch');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const payload = JSON.parse(policiesBytes.toString('utf8'));
  if (!record(manifest) || manifest.schemaVersion !== 1 || manifest.artifactType !== 'draftbound.spelling-policy'
    || manifest.artifactVersion !== pins.artifactVersion || manifest.policySetId !== pins.policySetId
    || manifest.policyCount !== pins.policyCount || manifest.sourceCount !== pins.sourceCount
    || manifest.sourceMasterSha256 !== pins.sourceMasterSha256
    || manifest.approvedImport?.manifestSha256 !== pins.approvalManifestSha256
    || manifest.approvedImport?.importMetadataSha256 !== pins.importMetadataSha256
    || manifest.approvedImport?.acceptedLexicalRecords !== 0 || manifest.approvedImport?.runtimeEligiblePromotions !== 0) throw new Error('Bundle manifest identity mismatch');
  if (!record(manifest.limits) || manifest.limits.maxPolicies !== pins.policyCount || manifest.limits.maxSources !== pins.sourceCount
    || manifest.limits.maxPoliciesBytes !== pins.maxPoliciesBytes || manifest.limits.maxNoticeBytes !== pins.maxNoticeBytes
    || manifest.limits.maxManifestBytes !== pins.maxManifestBytes || manifest.limits.maxTotalBytes !== pins.maxTotalBytes) throw new Error('Bundle caps mismatch');
  const fileEntries = new Map((manifest.files ?? []).map(item => [item?.file, item]));
  if (fileEntries.size !== 2 || fileEntries.get('policies.json')?.bytes !== policiesBytes.length
    || fileEntries.get('policies.json')?.sha256 !== pins.policiesSha256
    || fileEntries.get('source-notice.txt')?.bytes !== noticeBytes.length
    || fileEntries.get('source-notice.txt')?.sha256 !== pins.noticeSha256) throw new Error('Bundle file index mismatch');
  if (!record(payload) || payload.schemaVersion !== 1 || payload.policySetId !== pins.policySetId
    || payload.policySetVersion !== pins.artifactVersion || payload.sourceApproval?.manifestSha256 !== pins.approvalManifestSha256
    || payload.sourceApproval?.importMetadataSha256 !== pins.importMetadataSha256
    || !Array.isArray(payload.policies) || payload.policies.length !== pins.policyCount
    || !Array.isArray(payload.sources) || payload.sources.length !== pins.sourceCount) throw new Error('Bundle payload identity mismatch');
  const sources = new Map(payload.sources.map(item => [item?.sourceFactId, item]));
  if (sources.size !== pins.sourceCount || sources.has(undefined)) throw new Error('Source index is malformed');
  const referenced = new Set();
  const counts = { KNOWN_MISSPELLING: 0, FORMER_STANDARD: 0 };
  for (const row of payload.policies) {
    if (!record(row) || !['AT', 'DE', 'CH'].includes(row.region) || !Array.isArray(row.regions)
      || row.regions.length !== 1 || row.regions[0] !== row.region || !Array.isArray(row.targets) || row.targets.length !== 1
      || !Array.isArray(row.sourceIds) || !row.sourceIds.length || !record(row.sourceFactHashes)) throw new Error('Policy row scope or provenance is malformed');
    if (row.status === 'KNOWN_MISSPELLING' && row.runtimePolicy === 'FORBIDDEN_STANDARD_SPELLING') counts.KNOWN_MISSPELLING++;
    else if (row.status === 'FORMER_STANDARD' && row.runtimePolicy === 'WARN' && ['AT', 'DE'].includes(row.region)) counts.FORMER_STANDARD++;
    else throw new Error('Unsupported spelling-policy disposition or region');
    for (const sourceId of row.sourceIds) {
      const source = sources.get(sourceId);
      if (!source || row.sourceFactHashes[sourceId] !== source.sourceFactSha256 || !row.lookupIds?.includes(source.sourceLookupId)) throw new Error('Policy source evidence mismatch');
      referenced.add(sourceId);
    }
  }
  if (counts.KNOWN_MISSPELLING !== 18 || counts.FORMER_STANDARD !== 8
    || referenced.size !== sources.size || [...sources.keys()].some(sourceId => !referenced.has(sourceId))) throw new Error('Policy/source counts mismatch');
  const notice = noticeBytes.toString('utf8');
  if (!notice.includes('reuse licensing was not assessed') || !notice.includes('does not grant rights')) throw new Error('Source notice missing licensing boundary');
  return { policyCount: payload.policies.length, sourceCount: payload.sources.length, counts, totalBytes: manifestBytes.length + policiesBytes.length + noticeBytes.length };
}

export function verifySpellingPolicyPackagePaths(paths) {
  const entries = new Set(paths.map(value => `/${String(value).replaceAll('\\', '/').replace(/^\/+/, '')}`));
  const required = [
    '/desktop/lexicon-delta.mjs', '/desktop/spelling-policy-loader.mjs',
    '/desktop/spelling-batch.mjs', '/desktop/language-diagnostics.mjs',
    '/language-engine/spelling-policy.mjs',
    '/lexicon/runtime/spelling-policy-v1/manifest.json', '/lexicon/runtime/spelling-policy-v1/policies.json',
    '/lexicon/runtime/spelling-policy-v1/source-notice.txt'
  ];
  const missing = required.filter(entry => !entries.has(entry));
  const policyPrefix = '/lexicon/runtime/spelling-policy-v1/';
  const expectedPolicyFiles = new Set(required.filter(entry => entry.startsWith(policyPrefix)));
  const unexpectedPolicyFiles = [...entries].filter(entry => entry.startsWith(policyPrefix) && !expectedPolicyFiles.has(entry));
  // Directory entries count too, so an empty excluded branch is still reported.
  const excluded = [...entries].filter(entry => /^\/lexicon\/(?:generated|candidates?|verified|review|rejected|raw|storage|coverage|development|tests)(?:\/|$)/u.test(entry)
    || /^\/lexicon\/sources\/phase23-targeted(?:\/|$)/u.test(entry)
    || /(?:frami-master\.(?:sqlite|jsonl)|official-rulebook-2024\.pdf|provider-page\.(?:html|pdf))$/iu.test(entry));
  return { passed: missing.length === 0 && excluded.length === 0 && unexpectedPolicyFiles.length === 0, missing, excluded, unexpectedPolicyFiles };
}
