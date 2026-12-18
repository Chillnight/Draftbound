import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('.');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const readJson = async (relative) => JSON.parse((await fs.readFile(path.join(root, relative))).toString('utf8'));

export const V1_DIR = 'Writing/lexicon/review/targeted-source-field-import-20261007-v1';
export const V2_DIR = 'Writing/lexicon/review/targeted-source-field-import-20261007-v2';
export const V1_PLAN_SHA256 = 'b4864f6d22185515ac2fc2c978555cf72a5412f804ebbb457eca83ccf89ea96c';
export const REVIEW_JSON_SHA256 = '5c9a4dc22872d9adbd3cfcdb59429c8e1a65c9df37409874e7e312afe9dfdb13';
export const REVIEW_MD_SHA256 = '672f8d8358d77c144cc58200fa4486beb601fbccc0784d6326686596bc3a43ce';
export const MASTER_SHA256 = '3cc147dffb24cc961597ee372a73e63fb0a475866c2b98a34967604370bc025d';
export const SOURCE_RECORD_HASH_SCOPE = 'SHA-256 pins the authored minimal source observation record in the pinned crosscheck artifact (UTF-8 JSON.stringify with property insertion order preserved); it does not hash raw provider-page bytes, fetched response bodies, or page history.';

const locatorByProposal = new Map([
  ['01', 'Wortart'],
  ['02', 'Konjugationstabellen > Indikativ > 3. Person Singular > Präsens; Präteritum; Perfekt; Infinite Formen > Partizip II'],
  ['03', 'Wortart'],
  ['04', 'Grammatik > Genitiv'],
  ['05', 'Grammatik > Plural'],
  ['06', 'Wortart'],
  ['07', 'Grammatik > Genitiv'],
  ['08', 'Grammatik > Plural'],
  ['09', 'Rechtschreibung'],
  ['10', 'Wortart'],
  ['11', 'Grammatik > Genitiv'],
  ['12', 'Grammatik > Plural'],
  ['13', 'Rechtschreibung']
]);

const refLocatorByFactId = new Map([
  ['targeted-crosscheck-results-20261007-v1:case-01:source-02', 'Wortart; Konjugationstabellen > Indikativ > 3. Person Singular; Infinite Formen > Partizip II'],
  ['targeted-crosscheck-results-20261007-v1:case-02:source-02', 'Wortart; Grammatik > Genitiv; Grammatik > Plural'],
  ['targeted-crosscheck-results-20261007-v1:case-03:source-01', 'Wortart; Grammatik > Genitiv; Grammatik > Plural'],
  ['targeted-crosscheck-results-20261007-v1:case-04:source-01', 'Rechtschreibung; Wortart; Grammatik > Genitiv; Grammatik > Plural'],
  ['targeted-crosscheck-results-20261007-v1:case-05:source-01', 'Grammatik > Plural'],
  ['targeted-crosscheck-results-20261007-v1:case-06:source-01', 'Rechtschreibung']
]);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function v2ProposalId(oldId) { return oldId.replace('-v1:', '-v2:'); }
function v2LookupId(oldId) { return oldId.replace('-v1:', '-v2:'); }

function updateRef(ref, locator) {
  const updated = {
    ...ref,
    locator: locator ?? refLocatorByFactId.get(ref.factId) ?? ref.locator ?? null,
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
    hashMethod: SOURCE_RECORD_HASH_SCOPE
  };
  return updated;
}

function updateProposal(proposal) {
  const sequence = proposal.proposalId.slice(-2);
  const sourceLocator = locatorByProposal.get(sequence);
  if (!sourceLocator) throw new Error(`No reviewed source locator for proposal ${sequence}`);
  const updated = {
    ...proposal,
    proposalId: v2ProposalId(proposal.proposalId),
    sourceLocator,
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
    sourceFactRef: updateRef(proposal.sourceFactRef, sourceLocator),
    reviewState: 'ROOT_REVIEWED_FACT_SCOPE_PENDING_EXECUTABLE_PLAN_PIN'
  };
  if (sequence === '02') {
    updated.proposedValue = [
      { surface: 'parkiert', tense: 'present', mood: 'indicative', person: 'third', number: 'singular' },
      { surface: 'parkierte', tense: 'preterite', mood: 'indicative', person: 'third', number: 'singular' },
      { surface: 'hat parkiert', tense: 'perfect', mood: 'indicative', person: 'third', number: 'singular' },
      { surface: 'parkiert', form: 'Partizip II', participleType: 'II', englishLabel: 'past participle' }
    ];
    updated.valueEncoding = 'SOURCE_SCOPED_FORM_RECORDS_WITH_MOOD_AND_PARTICIPLE_TYPE';
    updated.formScope = {
      finiteMood: 'indicative',
      finiteFormsAreThirdPersonSingular: true,
      participleIdentity: 'Partizip II',
      participleType: 'II',
      generalizedParadigmInferred: false
    };
  }
  if (sequence === '06' || sequence === '10') {
    const alternatives = [...proposal.proposedValue];
    updated.alternativeGroup = {
      id: `targeted-source-field-import-20261007-v2:${sequence === '06' ? 'zvieri' : 'deepfake'}:gender`,
      relation: 'SOURCE_ALTERNATIVES',
      listedValues: alternatives,
      interpretation: 'Both genders are listed by the source; this is not a conflict and does not select a sole gender.'
    };
  }
  if (sequence === '09' || sequence === '13') {
    const group = sequence === '09' ? 'deepfake' : 'prompt-engineering';
    updated.alternativeGroup = {
      id: `targeted-source-field-import-20261007-v2:${group}:spelling`,
      relation: 'SOURCE_RECOMMENDED_AND_ALTERNATIVE_SPELLING',
      recommended: proposal.proposedValue.recommended,
      alternative: proposal.proposedValue.alternative,
      interpretation: 'Source spelling roles are descriptive metadata; no global spelling policy, prohibition, or forced rendering preference is created.'
    };
  }
  return updated;
}

function updateLookupRow(row, proposalsById) {
  const lookupId = v2LookupId(row.lookupId);
  const minimalFactLinks = row.proposedLookupCheck.minimalFactLinks.map((link) => {
    if (link.proposalId) {
      const proposal = proposalsById.get(v2ProposalId(link.proposalId));
      if (!proposal) throw new Error(`Lookup fact link has no V2 group: ${link.proposalId}`);
      return {
        proposalId: proposal.proposalId,
        fieldGroupId: proposal.proposalId,
        fieldPath: proposal.fieldPath,
        proposedValue: proposal.proposedValue,
        valueEncoding: proposal.valueEncoding,
        sourceLocator: proposal.sourceLocator,
        sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
        surfaceScope: proposal.surfaceScope,
        regionScope: proposal.regionScope,
        regions: [],
        qualifiers: {
          valueEncoding: proposal.valueEncoding,
          surfaceScope: proposal.surfaceScope,
          regionScope: proposal.regionScope,
          sourceLocator: proposal.sourceLocator,
          sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
          alternativeGroup: proposal.alternativeGroup ?? null,
          formScope: proposal.formScope ?? null
        }
      };
    }
    const updated = clone(link);
    if (updated.fact?.sourceFactRef) updated.fact.sourceFactRef = updateRef(updated.fact.sourceFactRef);
    return updated;
  });
  const sourceFactRefs = row.sourceFactRefs.map((ref) => updateRef(ref));
  const lookupCheck = {
    ...row.proposedLookupCheck,
    id: lookupId,
    minimalFactLinks,
    sourceRecordHashes: sourceFactRefs.map((ref) => ref.sourceRecordSha256),
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE,
    pageBodyCopied: false,
    definitionsCopied: false,
    examplesCopied: false,
    fullPdfCopied: false,
    reuseLicenseStatus: 'NOT_ASSESSED'
  };
  return {
    ...row,
    lookupId,
    sourceFactRefs,
    proposedLookupCheck: lookupCheck,
    cacheWriteState: 'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',
    pageBodyCopied: false,
    definitionsCopied: false,
    examplesCopied: false,
    fullPdfCopied: false,
    licenseStatus: 'NOT_ASSESSED'
  };
}

export async function createTargetedSourceFieldImportV2() {
  const v1PlanPath = `${V1_DIR}/plan.json`;
  const v1ManifestPath = `${V1_DIR}/manifest.json`;
  const reviewJsonPath = 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.json';
  const reviewMdPath = 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.md';
  const [v1PlanBytes, v1ManifestBytes, reviewJsonBytes, reviewMdBytes] = await Promise.all([
    fs.readFile(path.join(root, v1PlanPath)), fs.readFile(path.join(root, v1ManifestPath)),
    fs.readFile(path.join(root, reviewJsonPath)), fs.readFile(path.join(root, reviewMdPath))
  ]);
  if (sha256(v1PlanBytes) !== V1_PLAN_SHA256) throw new Error('V1 plan bytes differ from the preserved reviewed artifact pin');
  if (sha256(reviewJsonBytes) !== REVIEW_JSON_SHA256 || sha256(reviewMdBytes) !== REVIEW_MD_SHA256) {
    throw new Error('Pinned source observation artifact bytes differ');
  }
  const v1Plan = JSON.parse(v1PlanBytes.toString('utf8'));
  const v1Manifest = JSON.parse(v1ManifestBytes.toString('utf8'));
  const plan = clone(v1Plan);
  plan.planId = 'targeted-source-field-import-20261007-v2';
  plan.reviewState = 'ROOT_REVIEWED_SCOPE_PENDING_EXECUTABLE_PLAN_PIN_REVIEW';
  plan.importAuthorized = false;
  plan.sourceArtifacts = [
    ...plan.sourceArtifacts,
    { path: `${V1_DIR}/plan.json`, sha256: V1_PLAN_SHA256, bytes: v1PlanBytes.byteLength, role: 'PRESERVED_V1_INPUT_NOT_OVERWRITTEN' }
  ];
  plan.sourceMaster = { ...plan.sourceMaster, sha256: MASTER_SHA256, immutableUntilExplicitExactShaApproval: true };
  plan.fieldProposals = plan.fieldProposals.map(updateProposal);
  const proposalsById = new Map(plan.fieldProposals.map((proposal) => [proposal.proposalId, proposal]));
  plan.sourceCachePlan = {
    ...plan.sourceCachePlan,
    rows: plan.sourceCachePlan.rows.map((row) => updateLookupRow(row, proposalsById)),
    noDuplicateFetchPerNormalizedKey: true,
    lookupKeyNormalization: 'Uppercase source prefix plus lowercase normalized path; one DUDEN:/rechtschreibung/deepfake record serves Deepfake and its listed Deepfakes plural relation.',
    sourceRecordHashScope: SOURCE_RECORD_HASH_SCOPE
  };
  for (const collectionName of ['contextOnlySourceRecords', 'sourceRegionLabels', 'sourceDomainLabels', 'sourceNotation', 'headwordScopedGrammar', 'surfaceRelations', 'existingOfficialProjection', 'heldCases']) {
    for (const item of plan.sourceScopeContext[collectionName] ?? []) {
      if (item.sourceFactRef) item.sourceFactRef = updateRef(item.sourceFactRef);
      if (item.sourceRecordRef) item.sourceRecordRef = updateRef(item.sourceRecordRef);
      if (item.fact?.sourceFactRef) item.fact.sourceFactRef = updateRef(item.fact.sourceFactRef);
    }
  }
  plan.importLimits = {
    ...plan.importLimits,
    candidateRowsInserted: 0,
    candidateRowsUpdated: 0,
    acceptedLexicalRecords: 0,
    runtimeEligiblePromotions: 0,
    assertionsAssignedB: 0,
    fieldAssertionGroups: 13,
    scalarAssertionRowsAfterApprovedCompilation: 17,
    directLookupRows: 5,
    evidenceRowsAfterApprovedCompilation: 17,
    spellingPolicies: 0,
    wholeWordAcceptanceChanged: false,
    schemaMigration: false
  };
  plan.provenanceHashScope = SOURCE_RECORD_HASH_SCOPE;
  plan.fieldGroupSemantics = {
    genderAlternatives: 'Compile each listed gender to a separate scalar assertion; every scalar repeats the same stable alternativeGroupId, relation SOURCE_ALTERNATIVES, and complete listedValues array.',
    spellingAlternatives: 'Compile recommended and alternative forms as separate scalar assertions; every scalar repeats its stable group ID and source role. These are reference observations, not spelling policies or prohibitions.',
    sourceNotation: 'Preserve bracket and dash notation literally as SOURCE_NOTATION; never expand notation, infer an absent form, or discard parent-headword scope.',
    regionMeaning: 'All 13 field groups use regions=[] and UNSPECIFIED_SOURCE_APPLICABILITY. Candidate proposed regions remain metadata; explicit Duden labels such as schweizerisch are context only, not exclusive-region claims or spelling approval.'
  };
  plan.reviewGates = [
    'V1 is immutable and remains byte-pinned as a historical pending proposal.',
    'This corrected V2 plan has root-reviewed field scope and source facts; the executable manifest and exact serialized qualifiers still require root pin review.',
    'Do not write the Master before root approves the exact executable manifest SHA-256 and the explicitly supplied current Master SHA-256.',
    'Before any later import, make a fresh byte-identical schema-7 backup of the explicitly pinned Master; do not overwrite a prior backup.',
    'Any later import must be a single transaction with atomic rollback, immutable original-table checks, exact idempotence checks, and byte-identical runtime delta checks.',
    'All candidate rows remain C/unverified; no candidate promotion, accepted lexical record, spelling policy, runtime overlay, schema migration, or public/desktop runtime change is allowed.'
  ];
  const v2PlanPath = `${V2_DIR}/plan.json`;
  const planBytes = jsonBytes(plan);
  const planSha256 = sha256(planBytes);
  const sourceArtifacts = [
    { path: 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.json', sha256: REVIEW_JSON_SHA256, bytes: reviewJsonBytes.byteLength },
    { path: 'Writing/lexicon/review/targeted-crosscheck-results-20261007-v1.md', sha256: REVIEW_MD_SHA256, bytes: reviewMdBytes.byteLength },
    { path: `${V1_DIR}/plan.json`, sha256: V1_PLAN_SHA256, bytes: v1PlanBytes.byteLength },
    { path: `${V1_DIR}/manifest.json`, sha256: sha256(v1ManifestBytes), bytes: v1ManifestBytes.byteLength }
  ];
  const manifest = {
    schemaVersion: 1,
    manifestType: 'draftbound.targeted-source-field-review-manifest',
    manifestId: plan.planId,
    reviewState: 'ROOT_REVIEW_PENDING_EXACT_SHA_APPROVAL',
    importAuthorized: false,
    sourceMasterSha256: MASTER_SHA256,
    planArtifact: { path: v2PlanPath, bytes: planBytes.byteLength, sha256: planSha256 },
    sourceArtifacts,
    counts: {
      candidateRowsReviewed: 7,
      approvedFieldGroups: 13,
      compiledScalarAssertionRows: 17,
      directPageLookups: 5,
      evidenceRecordsIfImported: 17,
      contextOnlySourceRecords: 6,
      explicitSwissUseLabels: 3,
      sourceDomainLabels: 2,
      inflectedSurfaceLinks: 1,
      headwordScopedFactsNotTransferred: 1,
      heldCandidates: 1,
      candidateRowsChanged: 0,
      assertionsImported: 0,
      cacheRowsImported: 0,
      runtimeChanges: 0
    },
    exactShaApproval: { required: true, approvedManifestSha256: null, approvedPlanSha256: null },
    rules: {
      allCandidateStatusesRemainC: true,
      all13RegionsEmpty: true,
      regionScope: 'UNSPECIFIED_SOURCE_APPLICABILITY',
      sourceDeclaredRegions: null,
      sourceLabelsAreNotExclusiveOrSpellingApproval: true,
      deepfakesIsLinkedPluralNotLemma: true,
      promptEngineeringGrammarStaysOnHyphenatedHeadword: true,
      amphibiumHeld: true,
      dudenLicenseStatus: 'NOT_ASSESSED',
      noPageBodiesDefinitionsExamplesOrFullPdfs: true,
      sourceRecordSha256HashesAuthoredMinimalObservationNotProviderPage: true,
      noSchemaMigrationOrRuntimePromotion: true
    }
  };
  const manifestBytes = jsonBytes(manifest);
  await fs.mkdir(path.join(root, V2_DIR), { recursive: true });
  await fs.writeFile(path.join(root, v2PlanPath), planBytes, { flag: 'wx' });
  await fs.writeFile(path.join(root, `${V2_DIR}/manifest.json`), manifestBytes, { flag: 'wx' });
  return { plan, planBytes, planSha256, manifest, manifestBytes, manifestSha256: sha256(manifestBytes), v1Manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('Writing/lexicon/development/targeted-source-field-import-v2.mjs')) {
  const result = await createTargetedSourceFieldImportV2();
  console.log(JSON.stringify({
    planPath: `${V2_DIR}/plan.json`,
    planSha256: result.planSha256,
    manifestPath: `${V2_DIR}/manifest.json`,
    manifestSha256: result.manifestSha256,
    fieldGroups: result.plan.fieldProposals.length,
    lookups: result.plan.sourceCachePlan.rows.length,
    imported: false
  }, null, 2));
}
