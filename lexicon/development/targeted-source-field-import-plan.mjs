import { createHash } from 'node:crypto';

export const TARGETED_SOURCE_FIELD_PLAN_ID = 'targeted-source-field-import-20261007-v1';
export const TARGETED_SOURCE_FIELD_PLAN_PATH = 'lexicon/review/targeted-source-field-import-20261007-v1';
export const TARGETED_SOURCE_REVIEW_JSON_PATH = 'lexicon/review/targeted-crosscheck-results-20261007-v1.json';
export const TARGETED_SOURCE_REVIEW_MD_PATH = 'lexicon/review/targeted-crosscheck-results-20261007-v1.md';
export const TARGETED_SOURCE_REVIEW_JSON_SHA256 = '5c9a4dc22872d9adbd3cfcdb59429c8e1a65c9df37409874e7e312afe9dfdb13';
export const TARGETED_SOURCE_REVIEW_MD_SHA256 = '672f8d8358d77c144cc58200fa4486beb601fbccc0784d6326686596bc3a43ce';
export const TARGETED_SOURCE_MASTER_SHA256 = '3cc147dffb24cc961597ee372a73e63fb0a475866c2b98a34967604370bc025d';
export const TARGETED_SOURCE_BACKUP_PATH = 'backups/targeted-source-field-import-20261007-v1/frami-master.sqlite';
export const TARGETED_SOURCE_SCOPE = 'UNSPECIFIED_SOURCE_APPLICABILITY';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
const asArray = (value) => Array.isArray(value) ? value : [];
const canonicalEqual = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const REQUIRED_CASE_SURFACES = Object.freeze([
  'parkieren', 'Rüebli', 'Zvieri', 'Deepfake', 'Deepfakes', 'Promptengineering', 'Amphibium'
]);

function pinnedInput(inputBytesByPath, path, expectedHash) {
  const bytes = inputBytesByPath?.get(path);
  if (!(bytes instanceof Uint8Array)) throw Error('Pinned source-review input is missing: ' + path);
  const actualHash = sha256(bytes);
  if (actualHash !== expectedHash) throw Error('Pinned source-review input hash differs: ' + path);
  return { bytes, sha256: actualHash };
}

function parseJson(bytes, label) {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw Error('Invalid ' + label + ' JSON');
  }
}

function sourceRecordHash(sourceFact) {
  return sha256(Buffer.from(JSON.stringify(sourceFact), 'utf8'));
}

function sourceRef(review, caseRow, sourceFact) {
  const caseIndex = review.cases.indexOf(caseRow);
  const sourceIndex = caseRow.sourceFacts.indexOf(sourceFact);
  if (caseIndex < 0 || sourceIndex < 0) throw Error('Source fact is detached from its exact review case');
  const factId = review.artifactId + ':case-' + String(caseIndex + 1).padStart(2, '0')
    + ':source-' + String(sourceIndex + 1).padStart(2, '0');
  return {
    factId,
    caseSurface: caseRow.surface,
    provider: sourceFact.provider,
    status: sourceFact.status,
    url: sourceFact.url ?? null,
    urls: sourceFact.urls ?? [],
    query: sourceFact.query ?? null,
    retrievedAt: sourceFact.retrievedAt,
    locator: sourceFact.locator ?? null,
    sourceRecordSha256: sourceRecordHash(sourceFact),
    hashMethod: 'SHA-256 of UTF-8 JSON.stringify(exact sourceFacts record; property insertion order preserved)'
  };
}

function findSource(caseRow, predicate, label) {
  const matches = caseRow.sourceFacts.filter(predicate);
  if (matches.length !== 1) throw Error('Expected one exact ' + label + ' source record for ' + caseRow.surface);
  return matches[0];
}

function directDudenSource(caseRow) {
  return findSource(caseRow, (fact) => fact.provider === 'Duden'
    && typeof fact.status === 'string' && fact.status.startsWith('direct')
    && typeof fact.url === 'string', 'direct Duden');
}

function requireFactText(sourceFact, exactText) {
  if (!asArray(sourceFact.facts).includes(exactText)) {
    throw Error('Exact source fact text changed for ' + (sourceFact.url ?? sourceFact.provider));
  }
}

function validateCandidateSnapshots(review, snapshots) {
  const byId = new Map(asArray(snapshots).map((row) => [row.candidateId, row]));
  if (byId.size !== REQUIRED_CASE_SURFACES.length || byId.size !== asArray(snapshots).length) {
    throw Error('Candidate snapshots must cover each of the seven review rows exactly once');
  }
  const result = [];
  for (const caseRow of review.cases) {
    const row = byId.get(caseRow.candidateId);
    if (!row || row.surface !== caseRow.surface || row.lemma !== (caseRow.proposedLemma ?? caseRow.surface)
      || row.pos !== caseRow.proposedPos || row.confidence !== 'C' || row.verified !== false
      || row.reviewStatus !== 'candidate' || !canonicalEqual(row.proposedRegions, caseRow.proposedRegions)) {
      throw Error('Exact unaccepted candidate snapshot differs: ' + caseRow.surface);
    }
    result.push({
      candidateId: row.candidateId,
      surface: row.surface,
      proposedLemma: row.lemma,
      proposedPos: row.pos,
      confidence: row.confidence,
      verified: row.verified,
      reviewStatus: row.reviewStatus,
      proposedRegions: [...row.proposedRegions],
      mappingMethod: 'EXACT_CANDIDATE_ID_AND_SURFACE'
    });
  }
  return result;
}

function regionScope(candidateSnapshot) {
  return {
    kind: TARGETED_SOURCE_SCOPE,
    candidateProposedRegions: [...candidateSnapshot.proposedRegions],
    sourceDeclaredRegions: null,
    regionalSpellingAcceptance: false
  };
}

function buildFieldProposals(review, snapshots) {
  const caseBySurface = new Map(review.cases.map((row) => [row.surface, row]));
  const snapshotById = new Map(snapshots.map((row) => [row.candidateId, row]));
  const proposals = [];
  const add = ({ surface, fieldPath, value, valueEncoding, sourceFact, exactSourceFactText, surfaceScope }) => {
    const caseRow = caseBySurface.get(surface);
    const candidate = snapshotById.get(caseRow.candidateId);
    requireFactText(sourceFact, exactSourceFactText);
    const ref = sourceRef(review, caseRow, sourceFact);
    proposals.push({
      proposalId: TARGETED_SOURCE_FIELD_PLAN_ID + ':proposal:' + String(proposals.length + 1).padStart(2, '0'),
      candidateId: candidate.candidateId,
      subjectKey: caseRow.proposedLemma ?? caseRow.surface,
      candidateSurface: caseRow.surface,
      fieldPath,
      proposedValue: value,
      valueEncoding,
      regions: [],
      regionScope: regionScope(candidate),
      surfaceScope,
      sourceFactRef: ref,
      reviewState: 'PENDING_ROOT_FIELD_REVIEW'
    });
  };

  const parkieren = caseBySurface.get('parkieren');
  const parkierenDuden = directDudenSource(parkieren);
  add({
    surface: 'parkieren', fieldPath: 'verbClass', value: 'weak', valueEncoding: 'SOURCE_ENUM',
    sourceFact: parkierenDuden,
    exactSourceFactText: 'The page identifies parkieren as a weak verb and labels its use schweizerisch.',
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'parkieren' }
  });
  add({
    surface: 'parkieren', fieldPath: 'forms',
    value: [
      { surface: 'parkiert', tense: 'present', person: 'third', number: 'singular' },
      { surface: 'parkierte', tense: 'preterite', person: 'third', number: 'singular' },
      { surface: 'hat parkiert', tense: 'perfect', person: 'third', number: 'singular' },
      { surface: 'parkiert', form: 'participle' }
    ],
    valueEncoding: 'SOURCE_SCOPED_FORM_RECORDS',
    sourceFact: parkierenDuden,
    exactSourceFactText: 'Listed forms include 3rd-person singular present parkiert, 3rd-person singular preterite parkierte, and perfect hat parkiert; the participle shown is parkiert.',
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'parkieren', keepThirdPersonSingular: true }
  });

  const rueebli = caseBySurface.get('Rüebli');
  const rueebliDuden = directDudenSource(rueebli);
  const rueebliMorphology = 'It lists neuter gender and the forms das Rüebli; genitive des Rüebli[s]; plural die Rüebli.';
  add({
    surface: 'Rüebli', fieldPath: 'gender', value: 'neuter', valueEncoding: 'SOURCE_ENUM',
    sourceFact: rueebliDuden, exactSourceFactText: rueebliMorphology,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Rüebli' }
  });
  add({
    surface: 'Rüebli', fieldPath: 'genitive', value: 'des Rüebli[s]', valueEncoding: 'RAW_SOURCE_NOTATION',
    sourceFact: rueebliDuden, exactSourceFactText: rueebliMorphology,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Rüebli' }
  });
  add({
    surface: 'Rüebli', fieldPath: 'plural', value: 'die Rüebli', valueEncoding: 'RAW_SOURCE_FORM',
    sourceFact: rueebliDuden, exactSourceFactText: rueebliMorphology,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Rüebli' }
  });

  const zvieri = caseBySurface.get('Zvieri');
  const zvieriDuden = directDudenSource(zvieri);
  const zvieriFacts = 'It lists der oder das Zvieri; genitive des Zvieri[s]; plural die Zvieri[s].';
  add({
    surface: 'Zvieri', fieldPath: 'gender', value: ['masculine', 'neuter'],
    valueEncoding: 'SOURCE_ALTERNATIVES_PRESERVED_AS_A_GROUP',
    sourceFact: zvieriDuden, exactSourceFactText: zvieriFacts,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Zvieri', alternativesRemainGrouped: true }
  });
  add({
    surface: 'Zvieri', fieldPath: 'genitive', value: 'des Zvieri[s]', valueEncoding: 'RAW_SOURCE_NOTATION',
    sourceFact: zvieriDuden, exactSourceFactText: zvieriFacts,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Zvieri' }
  });
  add({
    surface: 'Zvieri', fieldPath: 'plural', value: 'die Zvieri[s]', valueEncoding: 'RAW_SOURCE_NOTATION',
    sourceFact: zvieriDuden, exactSourceFactText: zvieriFacts,
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Zvieri' }
  });

  const deepfake = caseBySurface.get('Deepfake');
  const deepfakeDuden = directDudenSource(deepfake);
  add({
    surface: 'Deepfake', fieldPath: 'spelling',
    value: { recommended: 'Deepfake', alternative: 'Deep Fake' },
    valueEncoding: 'SOURCE_RECOMMENDED_AND_ALTERNATIVE_FORMS',
    sourceFact: deepfakeDuden,
    exactSourceFactText: 'Recommended spelling: Deepfake; alternative spelling: Deep Fake.',
    surfaceScope: { kind: 'EXACT_ENTRY_SPELLING_RELATION', headword: 'Deepfake' }
  });
  add({
    surface: 'Deepfake', fieldPath: 'gender', value: ['masculine', 'neuter'],
    valueEncoding: 'SOURCE_ALTERNATIVES_PRESERVED_AS_A_GROUP',
    sourceFact: deepfakeDuden,
    exactSourceFactText: 'Gender: masculine or neuter; usage label: EDV.',
    surfaceScope: { kind: 'EXACT_ENTRY_HEADWORD', surface: 'Deepfake', alternativesRemainGrouped: true }
  });
  add({
    surface: 'Deepfake', fieldPath: 'genitive', value: 'des Deepfakes',
    valueEncoding: 'RAW_SOURCE_FORM',
    sourceFact: deepfakeDuden,
    exactSourceFactText: 'For the joined form the entry lists genitive des Deepfakes and plural die Deepfakes.',
    surfaceScope: { kind: 'JOINED_FORM_ONLY', surface: 'Deepfake' }
  });
  add({
    surface: 'Deepfake', fieldPath: 'plural', value: 'die Deepfakes',
    valueEncoding: 'RAW_SOURCE_FORM',
    sourceFact: deepfakeDuden,
    exactSourceFactText: 'For the joined form the entry lists genitive des Deepfakes and plural die Deepfakes.',
    surfaceScope: { kind: 'JOINED_FORM_ONLY', surface: 'Deepfake' }
  });

  const promptengineering = caseBySurface.get('Promptengineering');
  const promptDuden = directDudenSource(promptengineering);
  add({
    surface: 'Promptengineering', fieldPath: 'spelling',
    value: { recommended: 'Prompt-Engineering', alternative: 'Promptengineering' },
    valueEncoding: 'SOURCE_RECOMMENDED_AND_ALTERNATIVE_FORMS',
    sourceFact: promptDuden,
    exactSourceFactText: 'Recommended spelling: Prompt-Engineering; alternative spelling: Promptengineering.',
    surfaceScope: { kind: 'EXACT_ENTRY_SPELLING_RELATION', headword: 'Prompt-Engineering', candidateIsAlternative: true }
  });

  return proposals;
}

function buildLookupPlan(review, fieldProposals, context) {
  const grouped = new Map();
  for (const caseRow of review.cases) {
    let sourceFact;
    try {
      sourceFact = directDudenSource(caseRow);
    } catch {
      continue;
    }
    const url = new URL(sourceFact.url);
    const normalizedPath = url.pathname.normalize('NFC').toLocaleLowerCase('de-DE');
    const lookupKey = 'DUDEN:' + normalizedPath;
    let group = grouped.get(url.href);
    if (!group) {
      group = { url: url.href, lookupKey, sourceFact, caseRow, surfaces: [], candidateIds: [], sourceFactRefs: [] };
      grouped.set(url.href, group);
    }
    if (group.lookupKey !== lookupKey) throw Error('One source URL produced multiple normalized lookup keys');
    if (!group.surfaces.includes(caseRow.surface)) group.surfaces.push(caseRow.surface);
    if (!group.candidateIds.includes(caseRow.candidateId)) group.candidateIds.push(caseRow.candidateId);
    group.sourceFactRefs.push(sourceRef(review, caseRow, sourceFact));
  }
  return [...grouped.values()].map((group, index) => {
    const lookupId = TARGETED_SOURCE_FIELD_PLAN_ID + ':lookup:' + String(index + 1).padStart(2, '0');
    const minimalFactLinks = [];
    for (const proposal of fieldProposals) {
      if (proposal.sourceFactRef.url === group.url) {
        minimalFactLinks.push({
          proposalId: proposal.proposalId,
          fieldPath: proposal.fieldPath,
          proposedValue: proposal.proposedValue,
          valueEncoding: proposal.valueEncoding,
          surfaceScope: proposal.surfaceScope
        });
      }
    }
    for (const listName of ['sourceRegionLabels', 'sourceDomainLabels', 'sourceNotation', 'headwordScopedGrammar', 'surfaceRelations']) {
      for (const fact of context[listName]) {
        if (fact.sourceFactRef.url === group.url) {
          minimalFactLinks.push({ contextKind: listName, fact });
        }
      }
    }
    const sourceRecordHashes = [...new Set(group.sourceFactRefs.map((ref) => ref.sourceRecordSha256))];
    return {
      lookupId,
      referenceSource: 'DUDEN',
      lookupKey: group.lookupKey,
      referenceUrl: group.url,
      retrievedAt: group.sourceFact.retrievedAt,
      result: 'CONFIRMED',
      referenceOnly: true,
      candidateId: group.caseRow.candidateId,
      linkedCandidateIds: group.candidateIds,
      linkedSurfaces: group.surfaces,
      sourceFactRefs: group.sourceFactRefs,
      proposedLookupCheck: {
        id: lookupId,
        candidateId: group.caseRow.candidateId,
        source: 'DUDEN',
        lookupKey: group.lookupKey,
        reference: group.url,
        retrieved: group.sourceFact.retrievedAt,
        result: 'CONFIRMED',
        referenceOnly: true,
        minimalFactLinks,
        sourceRecordHashes,
        reuseLicenseStatus: 'NOT_ASSESSED'
      },
      cacheWriteState: 'PENDING_ROOT_FIELD_REVIEW',
      licenseStatus: 'NOT_ASSESSED',
      pageBodyCopied: false
    };
  });
}

function buildContextFacts(review) {
  const contextOnlySourceRecords = [];
  const sourceRegionLabels = [];
  const sourceDomainLabels = [];
  const sourceNotation = [];
  const headwordScopedGrammar = [];
  const surfaceRelations = [];
  const existingOfficialProjection = [];
  const heldCases = [];

  for (const caseRow of review.cases) {
    for (const fact of caseRow.sourceFacts) {
      const ref = sourceRef(review, caseRow, fact);
      if (fact.provider === 'Duden' && fact.status.startsWith('direct')) continue;
      if (caseRow.surface === 'Amphibium') continue;
      contextOnlySourceRecords.push({
        sourceFactRef: ref,
        disposition: fact.provider === 'Amtliches Regelwerk 2024 projection'
          ? 'SOURCE_LISTED_ONLY_NO_MORPHOLOGY'
          : fact.provider === 'IDS grammis'
            ? 'CONTEXT_ONLY_NO_DIRECT_MORPHOLOGY_ASSERTION'
            : 'NO_DIRECT_FACT_LOCATED_SEARCH_ABSENCE_IS_NOT_NEGATIVE_EVIDENCE'
      });
    }
  }

  const getCase = (surface) => review.cases.find((row) => row.surface === surface);
  const addRegionLabel = (surface, label, sourceFact) => sourceRegionLabels.push({
    candidateId: getCase(surface).candidateId,
    candidateSurface: surface,
    sourceUseLabel: label,
    normalizedSourceLabel: 'CH',
    sourceFactRef: sourceRef(review, getCase(surface), sourceFact),
    interpretation: 'EXPLICIT_SOURCE_USAGE_LABEL_ONLY',
    exclusiveRegionClaim: false,
    negativeATOrDEClaim: false,
    standardSpellingApproval: false,
    importedRegions: []
  });
  for (const surface of ['parkieren', 'Rüebli', 'Zvieri']) {
    const row = getCase(surface);
    const sourceFact = directDudenSource(row);
    const exact = sourceFact.facts.find((line) => line.includes('schweizerisch'));
    if (!exact) throw Error('Swiss source-use label is missing: ' + surface);
    addRegionLabel(surface, 'schweizerisch', sourceFact);
  }

  for (const surface of ['Deepfake', 'Promptengineering']) {
    const row = getCase(surface);
    const sourceFact = directDudenSource(row);
    if (!sourceFact.facts.some((line) => line.includes('EDV'))) continue;
    sourceDomainLabels.push({
      candidateId: row.candidateId,
      sourceHeadword: surface === 'Promptengineering' ? 'Prompt-Engineering' : 'Deepfake',
      sourceDomainLabel: 'EDV',
      sourceFactRef: sourceRef(review, row, sourceFact),
      importedDomain: false
    });
  }

  const deepfake = getCase('Deepfake');
  const deepfakeSource = directDudenSource(deepfake);
  const deepfakes = getCase('Deepfakes');
  const deepfakesSource = directDudenSource(deepfakes);
  requireFactText(deepfakesSource, 'The Deepfake entry directly lists die Deepfakes as its plural.');
  surfaceRelations.push({
    candidateId: deepfakes.candidateId,
    surface: 'Deepfakes',
    relatedLemma: 'Deepfake',
    relation: 'DIRECTLY_LISTED_PLURAL_FORM',
    sourceFactRef: sourceRef(review, deepfakes, deepfakesSource),
    separateLemmaAssertion: false,
    candidateRowMutation: false
  });
  sourceNotation.push({
    sourceFactRef: sourceRef(review, deepfake, deepfakeSource),
    sourceSurface: 'Deep Fake',
    sourceFields: ['genitive', 'plural'],
    notation: 'DASH_AS_RECORDED',
    interpretation: 'PRESERVE_NOTATION; DO_NOT_EXPAND_TO_FORMS_OR_CLAIM_ABSENCE'
  });

  const prompt = getCase('Promptengineering');
  const promptSource = directDudenSource(prompt);
  const promptGrammar = 'The entry lists genitive des Prompt-Engineering or des Prompt-Engineerings and explicitly says ohne Plural.';
  requireFactText(promptSource, promptGrammar);
  headwordScopedGrammar.push({
    sourceHeadword: 'Prompt-Engineering',
    candidateId: prompt.candidateId,
    candidateSurface: 'Promptengineering',
    sourceFactRef: sourceRef(review, prompt, promptSource),
    facts: {
      gender: 'neuter',
      genitive: ['des Prompt-Engineering', 'des Prompt-Engineerings'],
      plural: 'ohne Plural'
    },
    disposition: 'RETAIN_HEADWORD_SCOPE_ONLY; DO_NOT_TRANSFER_GRAMMATICAL_FACTS_TO_JOINED_CANDIDATE'
  });

  const rueebli = getCase('Rüebli');
  const official = findSource(rueebli, (fact) => fact.provider === 'Amtliches Regelwerk 2024 projection', 'Rüebli official listing');
  existingOfficialProjection.push({
    candidateId: rueebli.candidateId,
    candidateSurface: 'Rüebli',
    sourceFactRef: sourceRef(review, rueebli, official),
    state: 'SOURCE_LISTED',
    locator: 'page 294; entry RfdR-2024-WL-p294-c1-y97.4-003',
    lexicalMorphologyVerified: false,
    regionalAnnotations: [],
    newLookupPlanned: false,
    importDisposition: 'ALREADY_REPRESENTED_BY_OFFICIAL_PROJECTION; NO_MORPHOLOGY_OR_REGION_INFERENCE'
  });

  const amphibium = getCase('Amphibium');
  const preview = findSource(amphibium, (fact) => fact.provider.startsWith('Duden, Das Aussprachewörterbuch'), 'Amphibium preview');
  heldCases.push({
    candidateId: amphibium.candidateId,
    surface: amphibium.surface,
    sourceFactRef: sourceRef(review, amphibium, preview),
    state: 'HELD_C_NO_IMPORT',
    reason: 'Only a search-preview excerpt was available; direct PDF fetch returned HTTP 406. Gender, genitive, and region remain unverified. Do not transfer facts from Amphibie.'
  });

  return { contextOnlySourceRecords, sourceRegionLabels, sourceDomainLabels, sourceNotation, headwordScopedGrammar, surfaceRelations,
    existingOfficialProjection, heldCases };
}

export function createTargetedSourceFieldReviewPlan({
  sourceJsonBytes,
  sourceMarkdownBytes,
  sourceMasterSha256,
  candidateSnapshots,
  existingLookupRows = []
}) {
  if (typeof sourceMasterSha256 !== 'string'
    || sourceMasterSha256.toLowerCase() !== TARGETED_SOURCE_MASTER_SHA256) {
    throw Error('Targeted source field plan requires the exact schema-7 master baseline SHA-256');
  }
  const sourceJson = pinnedInput(new Map([[TARGETED_SOURCE_REVIEW_JSON_PATH, sourceJsonBytes]]),
    TARGETED_SOURCE_REVIEW_JSON_PATH, TARGETED_SOURCE_REVIEW_JSON_SHA256);
  const sourceMarkdown = pinnedInput(new Map([[TARGETED_SOURCE_REVIEW_MD_PATH, sourceMarkdownBytes]]),
    TARGETED_SOURCE_REVIEW_MD_PATH, TARGETED_SOURCE_REVIEW_MD_SHA256);
  const review = parseJson(sourceJson.bytes, 'targeted cross-check');
  if (review.artifactId !== 'targeted-crosscheck-results-20261007-v1'
    || review.state !== 'source-review-facts-only'
    || review.database?.sha256 !== TARGETED_SOURCE_MASTER_SHA256
    || review.database?.access !== 'read-only'
    || review.database?.candidateRowsChanged !== 0
    || review.database?.lookupCacheRowsChanged !== 0
    || review.database?.promotions !== 0
    || review.database?.runtimeChanges !== 0
    || review.cases?.length !== REQUIRED_CASE_SURFACES.length
    || !canonicalEqual(review.cases.map((row) => row.surface), REQUIRED_CASE_SURFACES)) {
    throw Error('Targeted source review identity, baseline, or seven-row scope differs');
  }
  const snapshots = validateCandidateSnapshots(review, candidateSnapshots);
  const fieldProposals = buildFieldProposals(review, snapshots);
  if (fieldProposals.length !== 13) throw Error('Targeted direct field proposal group count differs');
  const context = buildContextFacts(review);
  const lookupPlan = buildLookupPlan(review, fieldProposals, context);
  if (lookupPlan.length !== 5) throw Error('Targeted source review must produce exactly five unique direct Duden page keys');
  const existingKeys = new Set(existingLookupRows.map((row) => row.reference_source + ':' + row.lookup_key));
  const existingUrls = new Set(existingLookupRows.map((row) => row.reference_url));
  for (const lookup of lookupPlan) {
    if (existingKeys.has(lookup.referenceSource + ':' + lookup.lookupKey) || existingUrls.has(lookup.referenceUrl)) {
      throw Error('Existing cache row collides with a planned direct page: ' + lookup.lookupKey);
    }
  }
  const plan = {
    schemaVersion: 1,
    planType: 'draftbound.targeted-source-field-review-plan',
    planId: TARGETED_SOURCE_FIELD_PLAN_ID,
    reviewState: 'ROOT_REVIEW_PENDING_FIELD_APPROVAL',
    importAuthorized: false,
    sourceMaster: {
      path: 'lexicon/generated/frami-master.sqlite',
      schemaVersion: 7,
      sha256: sourceMasterSha256.toLowerCase(),
      access: 'read-only',
      preImportBackup: {
        path: TARGETED_SOURCE_BACKUP_PATH,
        requiredBeforeAnyFutureImport: true,
        byteIdenticalToPinnedMaster: true
      }
    },
    sourceArtifacts: [
      { path: TARGETED_SOURCE_REVIEW_JSON_PATH, sha256: sourceJson.sha256, bytes: sourceJson.bytes.byteLength },
      { path: TARGETED_SOURCE_REVIEW_MD_PATH, sha256: sourceMarkdown.sha256, bytes: sourceMarkdown.bytes.byteLength }
    ],
    candidateSnapshots: snapshots,
    fieldProposals,
    sourceCachePlan: {
      uniqueDirectPages: lookupPlan.length,
      plannedNewLookupRows: lookupPlan.length,
      duplicatePageFetches: 0,
      rows: lookupPlan
    },
    sourceScopeContext: context,
    localCoverageSnapshot: review.localCoverageSnapshot,
    importLimits: {
      candidateRowsInserted: 0,
      candidateRowsUpdated: 0,
      acceptedLexicalRecords: 0,
      runtimeEligiblePromotions: 0,
      spellingPolicies: 0,
      wholeWordAcceptanceChanged: false,
      schemaMigration: false,
      sourceArticleBodiesCopied: false,
      definitionsCopied: false,
      examplesCopied: false,
      fullPdfCopied: false,
      dudenLicenseAssessment: 'NOT_ASSESSED'
    },
    reviewGates: [
      'Root must accept this exact plan and its focused tests before any database write.',
      'All proposed fields remain unassigned to B/VERIFIED until root field approval.',
      'Preserve all candidate rows as C/unverified and preserve proposed regions as metadata only.',
      'Create and SHA-verify a fresh byte-identical schema-7 backup before any later import.',
      'Verify immutable original tables, seed data, spelling policies, and runtime delta remain unchanged after any later import.'
    ]
  };
  const planBytes = jsonBytes(plan);
  const manifest = {
    schemaVersion: 1,
    manifestType: 'draftbound.targeted-source-field-review-manifest',
    manifestId: TARGETED_SOURCE_FIELD_PLAN_ID,
    reviewState: plan.reviewState,
    importAuthorized: false,
    sourceMasterSha256: sourceMasterSha256.toLowerCase(),
    planArtifact: { path: TARGETED_SOURCE_FIELD_PLAN_PATH + '/plan.json', bytes: planBytes.byteLength, sha256: sha256(planBytes) },
    sourceArtifacts: plan.sourceArtifacts,
    counts: {
      candidateRowsReviewed: snapshots.length,
      fieldProposalGroups: fieldProposals.length,
      directPageLookupRows: lookupPlan.length,
      contextOnlySourceRecords: context.contextOnlySourceRecords.length,
      explicitSwissUseLabels: context.sourceRegionLabels.length,
      sourceDomainLabels: context.sourceDomainLabels.length,
      inflectedSurfaceLinks: context.surfaceRelations.length,
      headwordScopedFactsNotTransferred: context.headwordScopedGrammar.length,
      heldCandidates: context.heldCases.length,
      candidateRowsChanged: 0,
      assertionsAssignedB: 0,
      assertionsImported: 0,
      cacheRowsImported: 0,
      runtimeChanges: 0
    },
    rules: {
      allCandidateStatusesRemainC: true,
      regionsForGeneralFacts: [],
      regionScope: TARGETED_SOURCE_SCOPE,
      sourceDeclaredRegions: null,
      sourceLabelsAreNotExclusiveOrSpellingApproval: true,
      deepfakesIsLinkedPluralNotLemma: true,
      promptEngineeringGrammarStaysOnHyphenatedHeadword: true,
      amphibiumHeld: true,
      dudenLicenseStatus: 'NOT_ASSESSED'
    }
  };
  const manifestBytes = jsonBytes(manifest);
  return {
    plan,
    planBytes,
    planSha256: sha256(planBytes),
    manifest,
    manifestBytes,
    manifestSha256: sha256(manifestBytes)
  };
}
