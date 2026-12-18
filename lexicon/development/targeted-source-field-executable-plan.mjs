import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CANONICAL_SOURCE_FACT_HASH_METHOD, canonicalSourceFactSha256, reviewedSourceFactSha256 } from '../storage/evidence-policy.mjs';

const root = path.resolve('.');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

export const EXECUTABLE_DIR = 'Writing/lexicon/review/targeted-source-field-executable-20261007-v1';
export const EXECUTABLE_PLAN_ID = 'targeted-source-field-executable-20261007-v1';
export const V2_PLAN_PATH = 'Writing/lexicon/review/targeted-source-field-import-20261007-v2/plan.json';
export const V2_MANIFEST_PATH = 'Writing/lexicon/review/targeted-source-field-import-20261007-v2/manifest.json';
export const V2_PLAN_SHA256 = '36fe0ed73b4fe38b6f75feba0988c6f3559d53d9a8ea0ff88ca7868baa434555';
export const V2_MANIFEST_SHA256 = '1172232510ff0e50022649549d9a257016d6165178e54ea39ec4086f12ebb4aa';
export const SOURCE_JSON_PATH = 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.json';
export const SOURCE_MD_PATH = 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.md';
export const SOURCE_JSON_SHA256 = '5c9a4dc22872d9adbd3cfcdb59429c8e1a65c9df37409874e7e312afe9dfdb13';
export const SOURCE_MD_SHA256 = '672f8d8358d77c144cc58200fa4486beb601fbccc0784d6326686596bc3a43ce';
export const MASTER_SHA256 = '3cc147dffb24cc961597ee372a73e63fb0a475866c2b98a34967604370bc025d';
export const SOURCE_RECORD_HASH_SCOPE = 'SHA-256 pins the authored minimal source observation record in the pinned crosscheck artifact (UTF-8 JSON.stringify with property insertion order preserved); it does not hash raw provider-page bytes, fetched response bodies, or page history.';

const SOURCE_USE_LABELS = new Map([
  ['parkieren', { label: 'schweizerisch', contextOnly: true }],
  ['Rüebli', { label: 'schweizerisch', contextOnly: true }],
  ['Zvieri', { label: 'schweizerisch', contextOnly: true }]
]);
const SOURCE_DOMAIN_LABELS = new Map([
  ['Deepfake', { label: 'EDV', contextOnly: true }],
  ['Promptengineering', { label: 'EDV', contextOnly: true }]
]);

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function scalarMembers(group) {
  const proposal = group;
  if (proposal.fieldPath === 'gender' && Array.isArray(proposal.proposedValue)) {
    const groupInfo = proposal.alternativeGroup;
    if (!groupInfo || groupInfo.relation !== 'SOURCE_ALTERNATIVES' || !same(groupInfo.listedValues, proposal.proposedValue)) {
      throw new Error(`Gender alternatives lost their shared source group: ${proposal.proposalId}`);
    }
    return proposal.proposedValue.map((value) => ({ value, memberKey: `gender:${value}`, alternativeGroup: clone(groupInfo), sourceRole: 'listed-alternative' }));
  }
  if (proposal.fieldPath === 'spelling' && proposal.proposedValue && typeof proposal.proposedValue === 'object') {
    const groupInfo = proposal.alternativeGroup;
    if (!groupInfo || groupInfo.relation !== 'SOURCE_RECOMMENDED_AND_ALTERNATIVE_SPELLING'
      || groupInfo.recommended !== proposal.proposedValue.recommended || groupInfo.alternative !== proposal.proposedValue.alternative) {
      throw new Error(`Spelling relation lost its recommended/alternative roles: ${proposal.proposalId}`);
    }
    return [
      { value: proposal.proposedValue.recommended, memberKey: 'spelling:recommended', alternativeGroup: clone(groupInfo), sourceRole: 'recommended' },
      { value: proposal.proposedValue.alternative, memberKey: 'spelling:alternative', alternativeGroup: clone(groupInfo), sourceRole: 'alternative' }
    ];
  }
  return [{ value: clone(proposal.proposedValue), memberKey: 'single', alternativeGroup: null, sourceRole: 'single-source-value' }];
}

function sourceNotation(proposal, member) {
  if (typeof member.value === 'string' && member.value.includes('[s]')) {
    return { kind: 'BRACKETED_OPTIONAL_ENDING_AS_RECORDED', raw: member.value, expansion: 'NONE' };
  }
  if (proposal.fieldPath === 'forms') {
    return {
      kind: 'SOURCE_FORM_LABELS_AS_RECORDED',
      finiteMood: 'indicative',
      participleLabel: 'Partizip II',
      participleType: 'II',
      generalParadigmInferred: false
    };
  }
  return null;
}

function representationKind(proposal, member) {
  if (proposal.fieldPath === 'gender') return 'SOURCE_GENDER_ALTERNATIVE';
  if (proposal.fieldPath === 'spelling') return member.sourceRole === 'recommended' ? 'SOURCE_RECOMMENDED_SPELLING' : 'SOURCE_ALTERNATIVE_SPELLING';
  if (proposal.fieldPath === 'forms') return 'SOURCE_SCOPED_FORM_RECORDS';
  if (proposal.fieldPath === 'genitive' && typeof member.value === 'string' && member.value.includes('[s]')) return 'RAW_SOURCE_GENITIVE_NOTATION';
  if (proposal.fieldPath === 'plural' && typeof member.value === 'string' && member.value.includes('[s]')) return 'RAW_SOURCE_PLURAL_NOTATION';
  return 'DIRECT_SOURCE_FIELD_VALUE';
}

function candidateRegionScope(proposal) {
  const source = proposal.regionScope;
  if (proposal.regions.length !== 0 || source.kind !== 'UNSPECIFIED_SOURCE_APPLICABILITY'
    || source.sourceDeclaredRegions !== null || source.regionalSpellingAcceptance !== false) {
    throw new Error(`Field region scope is not the approved empty-region contract: ${proposal.proposalId}`);
  }
  return clone(source);
}

function buildMember({ proposal, member, rowIndex, lookupId, sourceInput }) {
  const evidenceId = `${EXECUTABLE_PLAN_ID}:evidence:${String(rowIndex).padStart(2, '0')}`;
  const assertionId = `${EXECUTABLE_PLAN_ID}:assertion:${String(rowIndex).padStart(2, '0')}`;
  const regionScope = candidateRegionScope(proposal);
  const surfaceScope = clone(proposal.surfaceScope);
  const sourceUse = SOURCE_USE_LABELS.get(proposal.candidateSurface) ?? null;
  const sourceDomain = SOURCE_DOMAIN_LABELS.get(proposal.candidateSurface) ?? null;
  const sourceScope = {
    sourceId: evidenceId,
    lookupId,
    lookupResult: 'CONFIRMED',
    source: 'DUDEN',
    sourceURL: proposal.sourceFactRef.url,
    retrieved: proposal.sourceFactRef.retrievedAt,
    sourceRecordFactId: proposal.sourceFactRef.factId,
    sourceRecordSha256: proposal.sourceFactRef.sourceRecordSha256,
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
    sourceLocator: proposal.sourceLocator,
    sourceDeclaredRegions: null,
    candidateProposedRegions: [...regionScope.candidateProposedRegions],
    localeTagsDeclaredBySource: null,
    ...(sourceUse ? { sourceUseLabel: sourceUse.label, sourceUseLabelContextOnly: true } : {}),
    ...(sourceDomain ? { sourceDomainLabel: sourceDomain.label, sourceDomainLabelContextOnly: true } : {}),
    ...(proposal.sourceHeadword ? { sourceHeadword: proposal.sourceHeadword } : {})
  };
  const qualifiers = {
    sourceFieldGroupId: proposal.proposalId,
    fieldGroupMemberKey: member.memberKey,
    valueEncoding: proposal.valueEncoding,
    surfaceScope,
    regionScope,
    sourceScope,
    sourceLocator: proposal.sourceLocator,
    sourceRecordRef: {
      factId: proposal.sourceFactRef.factId,
      sha256: proposal.sourceFactRef.sourceRecordSha256,
      hashScope: SOURCE_RECORD_HASH_SCOPE
    },
    sourceUseLabelContext: sourceUse,
    sourceDomainLabelContext: sourceDomain,
    alternativeGroup: member.alternativeGroup,
    sourceRole: member.sourceRole,
    sourceNotation: sourceNotation(proposal, member),
    formScope: proposal.formScope ? {
      ...proposal.formScope,
      perfectFormIsExactThirdPersonSingular: true,
      generalizedAuxiliaryPromise: false,
      senseClaims: false
    } : null,
    importedRegionalScope: 'UNSPECIFIED_SOURCE_APPLICABILITY',
    licenseStatus: 'NOT_ASSESSED',
    pageBodyCopied: false
  };
  const sourceSurface = typeof member.value === 'string' ? member.value : proposal.candidateSurface;
  const fact = {
    id: evidenceId,
    sourceId: evidenceId,
    sourceLookupId: lookupId,
    source: 'DUDEN',
    sourceURL: proposal.sourceFactRef.url,
    retrieved: proposal.sourceFactRef.retrievedAt,
    candidateId: proposal.candidateId,
    subjectKey: proposal.subjectKey,
    fieldPath: proposal.fieldPath,
    value: member.value,
    surface: sourceSurface,
    valueEncoding: proposal.valueEncoding,
    sourceFieldGroupId: proposal.proposalId,
    fieldGroupMemberKey: member.memberKey,
    sourceRecordFactId: proposal.sourceFactRef.factId,
    sourceRecordSha256: proposal.sourceFactRef.sourceRecordSha256,
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
    sourceLocator: proposal.sourceLocator,
    verificationState: 'UNVERIFIED',
    confidence: 'C'
  };
  const sourceFactSha256 = reviewedSourceFactSha256(fact);
  const canonicalFactSha256 = canonicalSourceFactSha256(fact);
  const representation = representationKind(proposal, member);
  const alternativeGroupKey = member.alternativeGroup?.id;
  const assertion = {
    id: assertionId,
    candidateId: proposal.candidateId,
    sourceCandidateId: proposal.candidateId,
    subjectKey: proposal.subjectKey,
    fieldPath: proposal.fieldPath,
    value: clone(member.value),
    regions: [],
    regionScope,
    origin: 'DUDEN_REFERENCE',
    verificationState: 'VERIFIED',
    confidence: 'B',
    sourceIds: [evidenceId],
    sourceRoles: { [evidenceId]: 'supports' },
    sourceFactHashes: { [evidenceId]: sourceFactSha256 },
    canonicalFactHashes: { [evidenceId]: canonicalFactSha256 },
    canonicalFactHashMethod: CANONICAL_SOURCE_FACT_HASH_METHOD,
    lookupIds: [lookupId],
    surface: sourceSurface,
    representationKind: representation,
    qualifiers,
    surfaceScope,
    sourceScope
  };
  if (alternativeGroupKey) assertion.alternativeGroupKey = alternativeGroupKey;
  const source = {
    id: evidenceId,
    kind: 'reference',
    strength: 'medium',
    reference: proposal.sourceFactRef.url,
    notes: 'Targeted Duden reference field evidence; provider page body excluded.'
  };
  const assertionProjection = {
    subjectKey: assertion.subjectKey,
    fieldPath: assertion.fieldPath,
    value: assertion.value,
    regions: assertion.regions,
    regionScope: assertion.regionScope,
    qualifiers: assertion.qualifiers,
    surfaceScope: assertion.surfaceScope,
    sourceScope: assertion.sourceScope,
    representationKind: assertion.representationKind,
    surface: assertion.surface,
    canonicalFactHashes: assertion.canonicalFactHashes,
    canonicalFactHashMethod: assertion.canonicalFactHashMethod,
    ...(assertion.alternativeGroupKey ? { alternativeGroupKey: assertion.alternativeGroupKey } : {})
  };
  const licensedSource = {
    evidenceId,
    reference: proposal.sourceFactRef.url,
    referenceOnly: true,
    maxConfidence: 'B',
    attribution: 'Duden reference; exact URL and retrieval date are preserved in the authored minimal observation record.',
    retrieved: proposal.sourceFactRef.retrievedAt,
    sourceFactSha256,
    reuseLicenseStatus: 'NOT_ASSESSED',
    fieldAssertions: [assertionProjection],
    sourceObservation: {
      sourceLookupId: lookupId,
      inputArtifact: sourceInput.path,
      inputArtifactSha256: sourceInput.sha256,
      factId: evidenceId,
      fact,
      canonicalFactSha256,
      canonicalFactHashMethod: CANONICAL_SOURCE_FACT_HASH_METHOD,
      regionScope,
      surfaceScope,
      sourceScope,
      representationKind: representation,
      ...(alternativeGroupKey ? { alternativeGroupKey } : {}),
      surface: sourceSurface,
      qualifiers
    }
  };
  return { assertion, source, licensedSource, groupMember: {
    fieldGroupId: proposal.proposalId,
    assertionId,
    evidenceId,
    memberKey: member.memberKey,
    value: member.value,
    sourceRole: member.sourceRole,
    alternativeGroupId: alternativeGroupKey ?? null
  } };
}

function buildChecks(v2Plan, assertionsByGroup) {
  return v2Plan.sourceCachePlan.rows.map((row) => {
    const directLinks = (row.proposedLookupCheck.minimalFactLinks ?? []).filter((link) => link.fieldGroupId);
    const assertionLinks = directLinks.flatMap((link) => assertionsByGroup.get(link.fieldGroupId) ?? []);
    const sourceLabels = [];
    for (const surface of row.linkedSurfaces) {
      const region = SOURCE_USE_LABELS.get(surface);
      const domain = SOURCE_DOMAIN_LABELS.get(surface);
      if (region) sourceLabels.push({ surface, sourceUseLabel: region.label, contextOnly: true, exclusiveRegionClaim: false, negativeATOrDEClaim: false, importedRegions: [] });
      if (domain) sourceLabels.push({ surface, sourceDomainLabel: domain.label, contextOnly: true, localeInferred: false, importedAsPolicy: false });
    }
    return {
      id: row.lookupId,
      candidateId: row.candidateId,
      source: 'DUDEN',
      lookupKey: row.lookupKey,
      reference: row.referenceUrl,
      retrieved: row.retrievedAt,
      result: 'CONFIRMED',
      referenceOnly: true,
      linkedCandidateIds: [...row.linkedCandidateIds],
      linkedSurfaces: [...row.linkedSurfaces],
      sourceFactRefs: row.sourceFactRefs.map((ref) => ({
        factId: ref.factId,
        caseSurface: ref.caseSurface,
        url: ref.url,
        retrievedAt: ref.retrievedAt,
        locator: ref.locator,
        sourceRecordSha256: ref.sourceRecordSha256,
        sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE
      })),
      minimalFactLinks: assertionLinks.map(({ assertion, groupMember }) => ({
        fieldGroupId: groupMember.fieldGroupId,
        assertionId: assertion.id,
        fieldPath: assertion.fieldPath,
        value: assertion.value,
        valueEncoding: assertion.qualifiers.valueEncoding,
        sourceLocator: assertion.qualifiers.sourceLocator,
        sourceRecordRef: assertion.qualifiers.sourceRecordRef,
        surfaceScope: assertion.surfaceScope,
        regionScope: assertion.regionScope,
        qualifiers: assertion.qualifiers
      })),
      sourceLabelContext: sourceLabels,
      sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
      reuseLicenseStatus: 'NOT_ASSESSED',
      pageBodyCopied: false,
      definitionsCopied: false,
      examplesCopied: false,
      fullPdfCopied: false
    };
  });
}

function assertionProjectionForAssertions(assertion) {
  return {
    subjectKey: assertion.subjectKey,
    fieldPath: assertion.fieldPath,
    value: assertion.value,
    regions: assertion.regions,
    regionScope: assertion.regionScope,
    qualifiers: assertion.qualifiers,
    surfaceScope: assertion.surfaceScope,
    sourceScope: assertion.sourceScope,
    representationKind: assertion.representationKind,
    surface: assertion.surface,
    canonicalFactHashes: assertion.canonicalFactHashes,
    canonicalFactHashMethod: assertion.canonicalFactHashMethod,
    ...(assertion.alternativeGroupKey ? { alternativeGroupKey: assertion.alternativeGroupKey } : {})
  };
}

export async function createTargetedSourceFieldExecutablePlan() {
  const [v2PlanBytes, v2ManifestBytes, sourceJsonBytes, sourceMdBytes] = await Promise.all([
    fs.readFile(path.join(root, V2_PLAN_PATH)), fs.readFile(path.join(root, V2_MANIFEST_PATH)),
    fs.readFile(path.join(root, SOURCE_JSON_PATH)), fs.readFile(path.join(root, SOURCE_MD_PATH))
  ]);
  if (sha256(v2PlanBytes) !== V2_PLAN_SHA256 || sha256(v2ManifestBytes) !== V2_MANIFEST_SHA256) {
    throw new Error('Corrected V2 plan/manifest bytes differ from the review pins');
  }
  if (sha256(sourceJsonBytes) !== SOURCE_JSON_SHA256 || sha256(sourceMdBytes) !== SOURCE_MD_SHA256) {
    throw new Error('Pinned source observation artifact bytes differ');
  }
  const v2Plan = JSON.parse(v2PlanBytes.toString('utf8'));
  const v2Manifest = JSON.parse(v2ManifestBytes.toString('utf8'));
  if (v2Plan.planId !== 'targeted-source-field-import-20261007-v2' || v2Plan.importAuthorized !== false
    || v2Plan.fieldProposals.length !== 13 || v2Plan.sourceCachePlan.rows.length !== 5
    || v2Manifest.importAuthorized !== false || v2Manifest.sourceMasterSha256 !== MASTER_SHA256) {
    throw new Error('V2 reviewed scope does not match the expected pending 13-group / 5-cache-row contract');
  }

  const sourceInput = { path: SOURCE_JSON_PATH, sha256: SOURCE_JSON_SHA256 };
  const groupMembers = [];
  const assertions = [];
  const sources = [];
  const licensedSources = [];
  const assertionsByGroup = new Map();
  const fieldGroups = [];
  let rowIndex = 0;
  for (const proposal of v2Plan.fieldProposals) {
    const lookup = v2Plan.sourceCachePlan.rows.find((row) => row.referenceUrl === proposal.sourceFactRef.url);
    if (!lookup || lookup.referenceSource !== 'DUDEN') throw new Error(`No unique Duden lookup row for ${proposal.proposalId}`);
    const members = scalarMembers(proposal);
    const compiled = [];
    for (const member of members) {
      rowIndex += 1;
      const built = buildMember({ proposal, member, rowIndex, lookupId: lookup.lookupId, sourceInput });
      assertions.push(built.assertion);
      sources.push(built.source);
      licensedSources.push(built.licensedSource);
      groupMembers.push(built.groupMember);
      compiled.push(built);
    }
    assertionsByGroup.set(proposal.proposalId, compiled);
    fieldGroups.push({
      fieldGroupId: proposal.proposalId,
      candidateId: proposal.candidateId,
      candidateSurface: proposal.candidateSurface,
      subjectKey: proposal.subjectKey,
      fieldPath: proposal.fieldPath,
      sourceFactId: proposal.sourceFactRef.factId,
      sourceRecordSha256: proposal.sourceFactRef.sourceRecordSha256,
      sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
      sourceLocator: proposal.sourceLocator,
      sourceLookupId: lookup.lookupId,
      valueEncoding: proposal.valueEncoding,
      surfaceScope: proposal.surfaceScope,
      regionScope: proposal.regionScope,
      sourceScope: compiled[0].assertion.sourceScope,
      proposedValue: proposal.proposedValue,
      compiledAssertionIds: compiled.map((item) => item.assertion.id),
      members: compiled.map((item) => item.groupMember),
      alternativeGroup: proposal.alternativeGroup ?? null,
      formScope: proposal.formScope ?? null,
      state: 'ROOT_REVIEWED_FACT_SCOPE_PENDING_EXECUTABLE_PIN_REVIEW'
    });
  }
  if (assertions.length !== 17 || fieldGroups.length !== 13 || sources.length !== 17 || licensedSources.length !== 17) {
    throw new Error('Executable plan scalar/evidence/group counts differ from the reviewed scope');
  }
  if (new Set(assertions.map((row) => row.id)).size !== 17 || new Set(sources.map((row) => row.id)).size !== 17) {
    throw new Error('Executable assertion/evidence identifiers are not unique');
  }
  const lookups = buildChecks(v2Plan, assertionsByGroup);
  if (lookups.length !== 5 || new Set(lookups.map((row) => row.lookupKey)).size !== 5) {
    throw new Error('Executable cache row count or normalized lookup uniqueness differs');
  }
  const deepfakeLookup = lookups.find((row) => row.lookupKey === 'DUDEN:/rechtschreibung/deepfake');
  if (!deepfakeLookup || !deepfakeLookup.linkedSurfaces.includes('Deepfake') || !deepfakeLookup.linkedSurfaces.includes('Deepfakes')) {
    throw new Error('Deepfake and direct plural surface must share one normalized cache lookup');
  }
  const artifactHashes = [
    { path: SOURCE_JSON_PATH, sha256: SOURCE_JSON_SHA256, bytes: sourceJsonBytes.byteLength },
    { path: SOURCE_MD_PATH, sha256: SOURCE_MD_SHA256, bytes: sourceMdBytes.byteLength },
    { path: V2_PLAN_PATH, sha256: V2_PLAN_SHA256, bytes: v2PlanBytes.byteLength },
    { path: V2_MANIFEST_PATH, sha256: V2_MANIFEST_SHA256, bytes: v2ManifestBytes.byteLength }
  ];
  const plan = {
    schemaVersion: 1,
    planType: 'draftbound.targeted-source-field-executable-import-plan',
    planId: EXECUTABLE_PLAN_ID,
    preparationState: 'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',
    importAuthorized: false,
    sourceMasterSha256: MASTER_SHA256,
    schemaVersionRequired: 7,
    sourceApproval: {
      reviewedV2PlanPath: V2_PLAN_PATH,
      reviewedV2PlanSha256: V2_PLAN_SHA256,
      reviewedV2ManifestPath: V2_MANIFEST_PATH,
      reviewedV2ManifestSha256: V2_MANIFEST_SHA256,
      sourceObservationJsonPath: SOURCE_JSON_PATH,
      sourceObservationJsonSha256: SOURCE_JSON_SHA256
    },
    artifactHashes,
    baseline: {
      schemaVersion: 7,
      sourceMasterSha256: MASTER_SHA256,
      databaseSnapshotAtPlanPreparation: false,
      exactReadOnlySnapshotRequiredAfterRootShaApproval: true
    },
    candidateMappings: v2Plan.candidateSnapshots.map((candidate) => ({
      sourceCandidateId: candidate.candidateId,
      databaseCandidateId: candidate.candidateId,
      mappingMethod: 'EXACT_CANDIDATE_ID_AND_SURFACE',
      surface: candidate.surface,
      lemma: candidate.proposedLemma,
      pos: candidate.proposedPos,
      confidence: 'C',
      verified: false,
      reviewStatus: 'candidate',
      proposedRegions: [...candidate.proposedRegions],
      mutation: false
    })),
    lookups,
    sources,
    licensedSources,
    fieldGroups,
    fieldAssertions: assertions,
    spellingPolicies: [],
    scalarAssertionMembers: groupMembers,
    heldAndExcluded: {
      Deepfakes: 'Surface relation only: direct plural of Deepfake; no separate lemma assertion and no candidate-row mutation.',
      PromptEngineeringGrammar: 'Gender, genitive forms, and ohne Plural remain scoped to the hyphenated source headword and are not imported to Promptengineering.',
      DeepFakeNotation: 'The alternative Deep Fake dash notation for genitive/plural is preserved in V2 review context and excluded from morphology assertions; no forms are expanded and no absence is claimed.',
      RuebliOfficialProjection: 'Official spelling-list source is already SOURCE_LISTED only; it contributes no morphology or region assertion and no new lookup.',
      Amphibium: 'Held C; preview-only excerpt with HTTP 406 direct fetch; no fields imported and no inference from Amphibie.',
      IDS: 'Context-only corpus illustrations/search absence; no IDS source lookup or field assertion imported.'
    },
    sourceScopeContract: {
      kind: 'UNSPECIFIED_SOURCE_APPLICABILITY',
      sourceDeclaredRegions: null,
      regions: [],
      candidateProposedRegionsPreservedAsMetadata: true,
      explicitSwissLabelsAreContextOnly: true,
      exclusiveRegionClaims: false,
      negativeATOrDEClaims: false,
      regionalSpellingAcceptance: false
    },
    provenanceHashScope: {
      sourceRecordSha256: SOURCE_RECORD_HASH_SCOPE,
      storageSourceFactSha256: 'SHA-256 of UTF-8 JSON.stringify(field-specific minimal sourceObservation.fact; property insertion order preserved).',
      canonicalFactHashMethod: CANONICAL_SOURCE_FACT_HASH_METHOD,
      sourcePageBodiesHashedOrStored: false
    },
    importEffects: {
      candidateRowsInserted: 0,
      candidateRowsUpdated: 0,
      acceptedLexicalRecords: 0,
      runtimeEligiblePromotions: 0,
      spellingPoliciesInserted: 0,
      wholeWordAcceptanceChanged: false,
      schemaMigration: false,
      expectedLookupRowsInserted: 5,
      expectedFieldAssertionsInserted: 17,
      expectedEvidenceRecordsInserted: 17,
      expectedPoliciesInserted: 0,
      transactionalAtomicityRequired: true,
      idempotenceRequired: true,
      originalTablesAndSeedDataMustRemainByteEquivalent: true,
      existingRuntimeDeltaMustRemainByteEquivalent: true
    },
    sourceRecordsOnly: {
      provider: 'DUDEN',
      kind: 'reference',
      strength: 'medium',
      maxConfidence: 'B',
      referenceOnly: true,
      licenseStatus: 'NOT_ASSESSED',
      pageBodyCopied: false,
      definitionsCopied: false,
      examplesCopied: false,
      fullPdfCopied: false
    }
  };
  const planBytes = jsonBytes(plan);
  const planSha256 = sha256(planBytes);
  const planPath = `${EXECUTABLE_DIR}/plan.json`;
  const manifest = {
    schemaVersion: 1,
    manifestType: 'draftbound.targeted-source-field-executable-import-manifest',
    manifestId: EXECUTABLE_PLAN_ID,
    reviewState: 'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',
    importAuthorized: false,
    sourceMasterSha256: MASTER_SHA256,
    schemaVersionRequired: 7,
    planArtifact: { path: planPath, bytes: planBytes.byteLength, sha256: planSha256 },
    inputArtifacts: artifactHashes,
    counts: {
      candidateRowsReviewed: 7,
      fieldAssertionGroups: 13,
      scalarFieldAssertions: 17,
      directDudenLookups: 5,
      sourceEvidenceRecords: 17,
      spellingPolicies: 0,
      candidateRowsChanged: 0,
      acceptedLexicalRecords: 0,
      runtimeEligiblePromotions: 0,
      schemaMigrations: 0
    },
    hashes: {
      sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
      storageSourceFactHashMethod: 'SHA-256 of UTF-8 JSON.stringify(field-specific minimal sourceObservation.fact; property insertion order preserved).',
      canonicalFactHashMethod: CANONICAL_SOURCE_FACT_HASH_METHOD
    },
    approval: {
      exactManifestSha256Required: true,
      exactPlanSha256Required: true,
      exactMasterSha256Required: true,
      rootApprovedManifestSha256: null,
      rootApprovedPlanSha256: null,
      rootApprovedMasterSha256: null
    },
    rules: {
      all17AssertionsOriginDudenReference: true,
      all17AssertionsConfidenceBVerified: true,
      all13RegionsEmptyUnspecified: true,
      noCandidatePromotions: true,
      noRuntimePromotions: true,
      noSchemaMigration: true,
      noGlobalSpellingPolicy: true,
      noPageBodyOrArticleContent: true,
      deepfakeAndDeepfakesShareOneLookup: true,
      dudenLicenseStatus: 'NOT_ASSESSED'
    }
  };
  const manifestBytes = jsonBytes(manifest);
  await fs.mkdir(path.join(root, EXECUTABLE_DIR), { recursive: true });
  await fs.writeFile(path.join(root, planPath), planBytes);
  await fs.writeFile(path.join(root, `${EXECUTABLE_DIR}/manifest.json`), manifestBytes);
  return { plan, planBytes, planSha256, manifest, manifestBytes, manifestSha256: sha256(manifestBytes) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('Writing/lexicon/development/targeted-source-field-executable-plan.mjs')) {
  const result = await createTargetedSourceFieldExecutablePlan();
  console.log(JSON.stringify({
    planPath: `${EXECUTABLE_DIR}/plan.json`,
    planSha256: result.planSha256,
    manifestPath: `${EXECUTABLE_DIR}/manifest.json`,
    manifestSha256: result.manifestSha256,
    fieldGroups: result.plan.fieldGroups.length,
    assertions: result.plan.fieldAssertions.length,
    lookups: result.plan.lookups.length,
    evidenceRecords: result.plan.sources.length,
    imported: false
  }, null, 2));
}
