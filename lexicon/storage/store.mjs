import { DatabaseSync } from 'node:sqlite';
import {
  STORAGE_APPLICATION_ID,
  STORAGE_MIGRATIONS,
  STORAGE_SCHEMA_VERSION
} from './migrations.mjs';
import { isRuntimeEligible, validateLexiconRecord } from '../schema.mjs';
import {verifyEnrichmentData} from './enrichment-verify.mjs';
import { verifySourceProjections } from './projections.mjs';
import { assertReviewedSourceEvidence } from './evidence-policy.mjs';

const REGION_CODES = Object.freeze(['DE', 'AT', 'CH']);

function readPragmaInteger(db, pragma) {
  const row = db.prepare(`PRAGMA ${pragma}`).get();
  const value = row?.[pragma];
  if (!Number.isInteger(value)) throw new Error(`SQLite did not return a valid ${pragma}`);
  return value;
}

function hasUserObjects(db) {
  return db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type IN ('table', 'index', 'view', 'trigger') AND name NOT LIKE 'sqlite_%'").get().count > 0;
}

export function configureLexiconDatabase(db, { writable = true } = {}) {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF;');
  if (!writable) db.exec('PRAGMA query_only = ON;');
}

export function applyStorageMigrations(db) {
  configureLexiconDatabase(db);
  const applicationId = readPragmaInteger(db, 'application_id');
  let currentVersion = readPragmaInteger(db, 'user_version');

  if (applicationId !== 0 && applicationId !== STORAGE_APPLICATION_ID) {
    throw new Error(`Incompatible SQLite application_id ${applicationId}`);
  }
  if (currentVersion > STORAGE_SCHEMA_VERSION) {
    throw new Error(`Database schema ${currentVersion} is newer than supported schema ${STORAGE_SCHEMA_VERSION}`);
  }
  if (currentVersion === 0 && hasUserObjects(db)) {
    throw new Error('Refusing to migrate a nonempty SQLite database with no Draftbound storage version');
  }

  for (const migration of STORAGE_MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    if (migration.version !== currentVersion + 1) throw new Error(`Missing storage migration ${currentVersion + 1}`);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      if (migration.applyData) {
        const result = migration.applyData(db);
        if (result !== null && (typeof result === 'object' || typeof result === 'function')
          && typeof result.then === 'function') {
          throw new TypeError(`Migration ${migration.version} data hook must be synchronous`);
        }
      }
      db.prepare('INSERT INTO schema_migrations(version, description, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.description, new Date().toISOString());
      db.exec(`PRAGMA application_id = ${STORAGE_APPLICATION_ID};`);
      db.exec(`PRAGMA user_version = ${migration.version};`);
      db.exec('COMMIT');
      currentVersion = migration.version;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }

  assertStorageDatabase(db);
  return STORAGE_SCHEMA_VERSION;
}

export function assertStorageDatabase(db) {
  const applicationId = readPragmaInteger(db, 'application_id');
  const version = readPragmaInteger(db, 'user_version');
  if (applicationId !== STORAGE_APPLICATION_ID) throw new Error('Not a Draftbound lexicon SQLite database');
  if (version > STORAGE_SCHEMA_VERSION) throw new Error(`Database schema ${version} is newer than supported schema ${STORAGE_SCHEMA_VERSION}`);
  if (version !== STORAGE_SCHEMA_VERSION) throw new Error(`Unsupported Draftbound lexicon database schema ${version}`);
  const ledger = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((row) => row.version);
  if (ledger.length !== version || ledger.some((item, index) => item !== index + 1)) {
    throw new Error('Database migration ledger does not match PRAGMA user_version');
  }
  return { applicationId, version };
}

export function openLexiconReader(filePath) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    configureLexiconDatabase(db, { writable: false });
    assertStorageDatabase(db);
    return createLexiconReader(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Narrow query surface for offline tooling. It intentionally exposes no SQL entry point.
 * The synchronous reader belongs in CLI/worker processes, never an Electron app or renderer.
 */
export function createLexiconReader(db) {
  assertStorageDatabase(db);
  const sourcesQuery = db.prepare(`
    SELECT source_id AS sourceId, region, dictionary_file AS dictionaryFile, affix_file AS affixFile,
      dictionary_sha256 AS dictionarySha256, affix_sha256 AS affixSha256,
      upstream_revision AS upstreamRevision, license_expression AS licenseExpression,
      attribution, attribution_reference AS attributionReference, imported_at AS importedAt
    FROM sources ORDER BY region
  `);
  const sourceCoverageQuery = db.prepare(`
    SELECT s.source_id AS sourceId, s.region,
      COUNT(e.entry_id) AS rawEntryObservations,
      COALESCE(SUM(e.direct_entry_eligible), 0) AS directEntryEligible,
      COALESCE(SUM(e.forbidden_word), 0) AS forbiddenWord,
      COALESCE(SUM(e.needs_affix), 0) AS needsAffix,
      COALESCE(SUM(e.only_in_compound), 0) AS onlyInCompound,
      COUNT(DISTINCT e.base_nfc COLLATE BINARY) AS distinctCaseSensitiveNfcBases
    FROM sources s
    JOIN source_files f ON f.source_id = s.source_id AND f.kind = 'dic'
    LEFT JOIN dictionary_entries e ON e.file_id = f.file_id
    GROUP BY s.source_id, s.region ORDER BY s.region
  `);
  const exactEntriesQuery = db.prepare(`
    SELECT s.source_id AS sourceId, s.region, e.entry_id AS entryId, e.line_number AS lineNumber,
      e.raw_entry_token AS rawEntryToken, e.raw_base_token AS rawBaseToken, e.base_text AS baseText,
      e.base_nfc AS baseNfc, e.raw_flag_signature AS rawFlagSignature, e.trailing_data AS trailingData,
      e.forbidden_word AS forbiddenWord, e.needs_affix AS needsAffix,
      e.only_in_compound AS onlyInCompound, e.direct_entry_eligible AS directEntryEligible,
      (SELECT json_group_array(json_object(
         'position', ordered_flags.flag_position, 'flag', ordered_flags.flag,
         'specialDirective', ordered_flags.special_directive
       )) FROM (
         SELECT ef.flag_position, ef.flag, ef.special_directive
         FROM dictionary_entry_flags ef WHERE ef.entry_id = e.entry_id ORDER BY ef.flag_position
       ) AS ordered_flags) AS flagEvidence
    FROM dictionary_entries e
    JOIN source_files f ON f.file_id = e.file_id AND f.kind = 'dic'
    JOIN sources s ON s.source_id = f.source_id
    WHERE e.base_nfc = ? COLLATE BINARY
      AND (? IS NULL OR s.region = ?)
    ORDER BY s.region, e.line_number
  `);
  const affixEvidenceQuery = db.prepare(`
    SELECT s.source_id AS sourceId, s.region, d.directive_name AS directiveName,
      d.raw_arguments AS rawArguments, d.semantic_handling AS semanticHandling,
      d.line_number AS lineNumber
    FROM sources s
    JOIN source_files f ON f.source_id = s.source_id AND f.kind = 'aff'
    JOIN affix_directives d ON d.file_id = f.file_id
    WHERE s.source_id = ?
    ORDER BY d.line_number
  `);
  const affixClassesQuery = db.prepare(`
    SELECT c.class_id AS classId, c.directive, c.flag, c.cross_product AS crossProduct,
      c.declared_rule_count AS declaredRuleCount, c.observed_rule_count AS observedRuleCount,
      c.declaration_line_number AS declarationLineNumber
    FROM affix_classes c JOIN source_files f ON f.file_id = c.file_id
    WHERE f.source_id = ?
    ORDER BY c.directive, c.flag
  `);
  const affixRulesQuery = db.prepare(`
    SELECT r.rule_id AS ruleId, c.directive, c.flag, r.rule_order AS ruleOrder,
      r.remove_text AS removeText, r.add_text AS addText, r.condition_text AS conditionText,
      r.raw_rule_text AS rawRuleText, r.line_number AS lineNumber
    FROM affix_rules r JOIN affix_classes c ON c.class_id = r.class_id
    JOIN source_files f ON f.file_id = r.file_id
    WHERE f.source_id = ?
    ORDER BY c.directive, c.flag, r.rule_order
  `);

  return Object.freeze({
    schemaVersion: STORAGE_SCHEMA_VERSION,
    reviewedLookup() {
      const lookup=[];
      for(const row of db.prepare('SELECT record_json FROM accepted_lexicon_records ORDER BY reviewed_entry_id').iterate()){
        const record=validateLexiconRecord(JSON.parse(row.record_json));
        for(const form of record.forms)lookup.push({surface:form.surface,id:record.id,regions:record.regions,status:record.status});
        if(lookup.length>50000)throw Error('Offline reviewed lookup exceeds its bounded index');
      }
      return lookup;
    },
    findOfficialReferences(surface) {
      if(typeof surface!=='string'||surface.length>100)throw TypeError('Bounded official surface required');
      return db.prepare(`SELECT s.entry_id AS entryId,s.surface_role AS role,s.reference_state AS referenceState,
        e.headword,e.entry_kind AS kind,e.pdf_pages_json AS pages,e.entry_json AS entryJson,
        d.document_id AS documentId,d.source_url AS reference,d.source_sha256 AS sourceSha256
        FROM official_entry_surfaces s JOIN official_wordlist_entries e USING(entry_id)
        JOIN official_documents d USING(document_id) WHERE s.surface_nfc=? ORDER BY s.entry_id LIMIT 12`)
        .all(surface.normalize('NFC')).map(({entryJson,pages,...row})=>({ ...row,pdfPages:JSON.parse(pages),
          regionalAnnotations:JSON.parse(entryJson).regionalAnnotations??[],
          normativeSpellingReference:row.referenceState==='SOURCE_LISTED',
          lexicalMorphologyVerified:false }));
    },
    listSources() { return sourcesQuery.all(); },
    getCoverage({ region } = {}) {
      if (region !== undefined && !REGION_CODES.includes(region)) throw new TypeError(`Unsupported region: ${region}`);
      const rows = sourceCoverageQuery.all();
      return region === undefined ? rows : rows.filter((row) => row.region === region);
    },
    findRawEntriesByExactSurface(surface, { region } = {}) {
      if (typeof surface !== 'string' || surface.length === 0) throw new TypeError('surface must be a nonempty string');
      if (region !== undefined && !REGION_CODES.includes(region)) throw new TypeError(`Unsupported region: ${region}`);
      const nfcSurface = surface.normalize('NFC');
      return exactEntriesQuery.all(nfcSurface, region ?? null, region ?? null).map((row) => ({
        ...row,
        flagEvidence: JSON.parse(row.flagEvidence ?? '[]')
      }));
    },
    getAffixEvidence(sourceId) {
      if (typeof sourceId !== 'string' || sourceId.length === 0) throw new TypeError('sourceId must be a nonempty string');
      return {
        sourceId,
        derivationOracle: 'production_hunspell',
        directives: affixEvidenceQuery.all(sourceId),
        classes: affixClassesQuery.all(sourceId),
        rules: affixRulesQuery.all(sourceId)
      };
    },
    close() { db.close(); }
  });
}

export function withTransaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    if (result !== null && (typeof result === 'object' || typeof result === 'function')
      && typeof result.then === 'function') {
      throw new TypeError('withTransaction callback must be synchronous');
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function verifyLexiconDatabase(db) {
  const header = assertStorageDatabase(db);
  const integrity = db.prepare('PRAGMA integrity_check').all().map((row) => row.integrity_check);
  const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all();
  const sources = db.prepare('SELECT source_id AS sourceId, region FROM sources ORDER BY region').all();
  const coverage = createLexiconReader(db).getCoverage();
  const sourceProjections = verifySourceProjections(db);
  const invalidAcceptedRecords = [];
  const acceptedEvidence = db.prepare(`
    SELECT re.evidence_id AS evidenceId, re.evidence_role AS evidenceRole,
      ev.kind, ev.strength, ev.independence_group AS independenceGroup,
      ev.reference, ev.notes, ev.metadata_json AS metadataJson
    FROM reviewed_entry_evidence re JOIN evidence_records ev ON ev.evidence_id = re.evidence_id
    WHERE re.reviewed_entry_id = ? ORDER BY re.evidence_id, re.evidence_role
  `);
  for (const row of db.prepare(`
    SELECT reviewed_entry_id AS reviewedEntryId, surface_text AS surfaceText,
      surface_nfc AS surfaceNfc, lemma, pos, gender, regions_json AS regionsJson,
      domain_json AS domainJson, confidence, verified, source_classification AS sourceClassification,
      record_json AS recordJson
    FROM reviewed_entries WHERE decision = 'accepted'
  `).iterate()) {
    try {
      const record = validateLexiconRecord(JSON.parse(row.recordJson));
      if (!isRuntimeEligible(record)
        || record.id !== row.reviewedEntryId
        || row.surfaceText !== record.lemma
        || row.surfaceNfc !== row.surfaceText.normalize('NFC')
        || row.surfaceNfc !== record.lemma.normalize('NFC')
        || row.sourceClassification !== 'DRAFTBOUND_VALIDATED'
        || row.gender !== (record.forms.map((form) => form.gender).find(Boolean) ?? null)
        || record.lemma !== row.lemma || record.pos !== row.pos
        || record.confidence !== row.confidence || Number(record.verified) !== row.verified
        || JSON.stringify(record.regions) !== row.regionsJson
        || JSON.stringify(record.domain) !== row.domainJson
        || !record.forms.some((form) => form.surface === row.surfaceText)) {
        throw new Error('record_json does not agree with the reviewed-entry projection columns');
      }

      const expectedSources = new Map(record.sources.map((source) => [source.id, source]));
      const linkedSources = acceptedEvidence.all(row.reviewedEntryId);
      if (linkedSources.length !== expectedSources.size
        || linkedSources.some((linked) => linked.evidenceRole !== 'supports' || !expectedSources.has(linked.evidenceId))) {
        throw new Error('reviewed_entry_evidence does not exactly match record_json.sources');
      }
      for (const linked of linkedSources) {
        const source = expectedSources.get(linked.evidenceId);
        if (linked.kind !== source.kind || linked.strength !== source.strength
          || linked.independenceGroup !== (source.independenceGroup ?? null)
          || linked.reference !== source.reference || linked.notes !== (source.notes ?? '')) {
          throw new Error(`evidence_records facts disagree with record_json source ${source.id}`);
        }
        const metadata = JSON.parse(linked.metadataJson);
        assertReviewedSourceEvidence(source, metadata, { confidence: record.confidence });
      }
    } catch (error) {
      invalidAcceptedRecords.push({ reviewedEntryId: row.reviewedEntryId, message: error.message });
    }
  }
  const enrichment = verifyEnrichmentData(db);
  return {
    ...header,
    integrity,
    foreignKeyViolations,
    sources,
    coverage,
    sourceProjections,
    invalidAcceptedRecords,
    enrichment,
    ok: integrity.length === 1 && integrity[0] === 'ok' && foreignKeyViolations.length === 0
      && sourceProjections.ok && invalidAcceptedRecords.length === 0 && enrichment.ok
  };
}
