import {ENRICHMENT_MIGRATION,OFFICIAL_SURFACE_MIGRATION,OFFICIAL_HOLD_MIGRATION,ENRICHMENT_HISTORY_MIGRATION,ENRICHMENT_INTEGRITY_MIGRATION} from './enrichment-migration.mjs';
import {rebuildOfficialSurfaceProjection} from './official-surface-projection.mjs';
export const STORAGE_APPLICATION_ID = 0x44524244; // "DRBD"
export const STORAGE_SCHEMA_VERSION = 7;

export const STORAGE_MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    description: 'Raw source inventory and review-ready lexicon storage',
    sql: `
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY CHECK (version > 0),
        description TEXT NOT NULL,
        applied_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE sources (
        source_id TEXT PRIMARY KEY,
        region TEXT NOT NULL UNIQUE CHECK (region IN ('DE', 'AT', 'CH')),
        dictionary_file TEXT NOT NULL,
        affix_file TEXT NOT NULL,
        dictionary_url TEXT NOT NULL,
        affix_url TEXT NOT NULL,
        dictionary_sha256 TEXT NOT NULL CHECK (length(dictionary_sha256) = 64),
        affix_sha256 TEXT NOT NULL CHECK (length(affix_sha256) = 64),
        upstream_revision TEXT NOT NULL,
        license_expression TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64)
      ) STRICT;

      CREATE TABLE source_files (
        file_id INTEGER PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES sources(source_id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('dic', 'aff')),
        file_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
        byte_count INTEGER NOT NULL CHECK (byte_count >= 0),
        encoding TEXT NOT NULL,
        flag_mode TEXT CHECK (flag_mode IS NULL OR flag_mode = 'char'),
        physical_line_count INTEGER NOT NULL DEFAULT 0 CHECK (physical_line_count >= 0),
        declared_entry_count INTEGER CHECK (declared_entry_count IS NULL OR declared_entry_count >= 0),
        entry_line_count INTEGER NOT NULL DEFAULT 0 CHECK (entry_line_count >= 0),
        UNIQUE (source_id, kind)
      ) STRICT;

      CREATE TABLE dictionary_lines (
        file_id INTEGER NOT NULL REFERENCES source_files(file_id) ON DELETE CASCADE,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        raw_line_bytes BLOB NOT NULL,
        line_ending_bytes BLOB NOT NULL CHECK (length(line_ending_bytes) <= 2),
        raw_line_text TEXT NOT NULL,
        line_kind TEXT NOT NULL CHECK (line_kind IN ('blank', 'comment', 'header', 'entry', 'unparsed')),
        PRIMARY KEY (file_id, line_number)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE dictionary_entries (
        entry_id INTEGER PRIMARY KEY,
        file_id INTEGER NOT NULL,
        line_number INTEGER NOT NULL,
        raw_entry_token TEXT NOT NULL,
        raw_base_token TEXT NOT NULL,
        base_text TEXT NOT NULL,
        base_nfc TEXT NOT NULL,
        raw_flag_signature TEXT NOT NULL,
        trailing_data TEXT NOT NULL,
        forbidden_word INTEGER NOT NULL CHECK (forbidden_word IN (0, 1)),
        needs_affix INTEGER NOT NULL CHECK (needs_affix IN (0, 1)),
        only_in_compound INTEGER NOT NULL CHECK (only_in_compound IN (0, 1)),
        direct_entry_eligible INTEGER NOT NULL CHECK (direct_entry_eligible IN (0, 1)),
        FOREIGN KEY (file_id, line_number) REFERENCES dictionary_lines(file_id, line_number) ON DELETE CASCADE,
        UNIQUE (file_id, line_number)
      ) STRICT;

      CREATE TABLE dictionary_entry_flags (
        entry_id INTEGER NOT NULL REFERENCES dictionary_entries(entry_id) ON DELETE CASCADE,
        flag_position INTEGER NOT NULL CHECK (flag_position >= 0),
        flag TEXT NOT NULL,
        special_directive TEXT CHECK (special_directive IN ('FORBIDDENWORD', 'NEEDAFFIX', 'ONLYINCOMPOUND') OR special_directive IS NULL),
        PRIMARY KEY (entry_id, flag_position)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE affix_lines (
        file_id INTEGER NOT NULL REFERENCES source_files(file_id) ON DELETE CASCADE,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        raw_line_bytes BLOB NOT NULL,
        line_ending_bytes BLOB NOT NULL CHECK (length(line_ending_bytes) <= 2),
        raw_line_text TEXT NOT NULL,
        line_kind TEXT NOT NULL CHECK (line_kind IN ('blank', 'comment', 'directive', 'rule', 'unparsed')),
        directive_name TEXT,
        semantic_handling TEXT NOT NULL CHECK (semantic_handling IN ('preserved_delegated_hunspell', 'recognized_metadata', 'recognized_special_flag', 'recognized_affix_storage', 'unsupported')),
        PRIMARY KEY (file_id, line_number)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE affix_directives (
        directive_id INTEGER PRIMARY KEY,
        file_id INTEGER NOT NULL,
        line_number INTEGER NOT NULL,
        directive_name TEXT NOT NULL,
        raw_arguments TEXT NOT NULL,
        semantic_handling TEXT NOT NULL CHECK (semantic_handling IN ('preserved_delegated_hunspell', 'recognized_metadata', 'recognized_special_flag')),
        FOREIGN KEY (file_id, line_number) REFERENCES affix_lines(file_id, line_number) ON DELETE CASCADE,
        UNIQUE (file_id, line_number)
      ) STRICT;

      CREATE TABLE affix_classes (
        class_id INTEGER PRIMARY KEY,
        file_id INTEGER NOT NULL,
        declaration_line_number INTEGER NOT NULL,
        directive TEXT NOT NULL CHECK (directive IN ('PFX', 'SFX')),
        flag TEXT NOT NULL,
        cross_product TEXT NOT NULL CHECK (cross_product IN ('Y', 'N')),
        declared_rule_count INTEGER NOT NULL CHECK (declared_rule_count >= 0),
        observed_rule_count INTEGER NOT NULL DEFAULT 0 CHECK (observed_rule_count >= 0),
        FOREIGN KEY (file_id, declaration_line_number) REFERENCES affix_lines(file_id, line_number) ON DELETE CASCADE,
        UNIQUE (file_id, directive, flag)
      ) STRICT;

      CREATE TABLE affix_rules (
        rule_id INTEGER PRIMARY KEY,
        class_id INTEGER NOT NULL REFERENCES affix_classes(class_id) ON DELETE CASCADE,
        file_id INTEGER NOT NULL,
        line_number INTEGER NOT NULL,
        rule_order INTEGER NOT NULL CHECK (rule_order > 0),
        remove_text TEXT NOT NULL,
        add_text TEXT NOT NULL,
        condition_text TEXT NOT NULL,
        raw_rule_text TEXT NOT NULL,
        FOREIGN KEY (file_id, line_number) REFERENCES affix_lines(file_id, line_number) ON DELETE CASCADE,
        UNIQUE (class_id, rule_order),
        UNIQUE (file_id, line_number)
      ) STRICT;

      CREATE TABLE special_affix_flags (
        source_id TEXT NOT NULL REFERENCES sources(source_id) ON DELETE CASCADE,
        directive_name TEXT NOT NULL CHECK (directive_name IN ('FORBIDDENWORD', 'NEEDAFFIX', 'ONLYINCOMPOUND')),
        flag TEXT NOT NULL,
        affix_line_number INTEGER NOT NULL,
        applicability TEXT NOT NULL CHECK (applicability IN ('forbidden', 'requires_affix', 'compound_only')),
        PRIMARY KEY (source_id, directive_name, flag)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE candidate_batches (
        batch_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        criteria_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL CHECK (status IN ('draft', 'reviewing', 'complete', 'abandoned')),
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'local'
      ) STRICT;

      CREATE TABLE evidence_records (
        evidence_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('dictionary', 'corpus', 'official', 'reference', 'authored', 'other')),
        strength TEXT NOT NULL CHECK (strength IN ('strong', 'medium', 'weak')),
        independence_group TEXT,
        reference TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        CHECK (json_valid(metadata_json))
      ) STRICT;

      CREATE TABLE candidates (
        candidate_id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES candidate_batches(batch_id) ON DELETE CASCADE,
        surface_text TEXT NOT NULL,
        surface_nfc TEXT NOT NULL,
        proposed_lemma TEXT,
        proposed_pos TEXT,
        proposed_gender TEXT,
        proposed_regions_json TEXT NOT NULL DEFAULT '[]',
        proposed_domain_json TEXT NOT NULL DEFAULT '[]',
        proposed_forms_json TEXT NOT NULL DEFAULT '[]',
        generation_model TEXT NOT NULL DEFAULT '',
        generation_notes TEXT NOT NULL DEFAULT '',
        confidence TEXT NOT NULL DEFAULT 'C' CHECK (confidence IN ('A', 'B', 'C', 'D')),
        verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
        review_status TEXT NOT NULL CHECK (review_status IN ('candidate', 'in_review', 'reviewed', 'rejected')),
        source_entry_id INTEGER REFERENCES dictionary_entries(entry_id),
        created_at TEXT NOT NULL,
        CHECK (json_valid(proposed_regions_json)),
        CHECK (json_valid(proposed_domain_json)),
        CHECK (json_valid(proposed_forms_json))
      ) STRICT;

      CREATE TABLE candidate_coverage (
        candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
        region TEXT NOT NULL CHECK (region IN ('DE', 'AT', 'CH')),
        coverage_status TEXT NOT NULL CHECK (coverage_status IN ('not_tested', 'covered', 'not_covered', 'forbidden', 'needs_affix', 'only_in_compound')),
        coverage_oracle TEXT CHECK (coverage_oracle IS NULL OR coverage_oracle = 'production_hunspell'),
        checked_at TEXT,
        observed_forms_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (candidate_id, region),
        CHECK (coverage_status = 'not_tested' OR coverage_oracle IS 'production_hunspell'),
        CHECK (json_valid(observed_forms_json))
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE candidate_evidence (
        candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
        evidence_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
        evidence_role TEXT NOT NULL CHECK (evidence_role IN ('supports', 'contradicts', 'context')),
        PRIMARY KEY (candidate_id, evidence_id, evidence_role)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE coverage_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        batch_id TEXT REFERENCES candidate_batches(batch_id) ON DELETE SET NULL,
        region TEXT NOT NULL CHECK (region IN ('DE', 'AT', 'CH')),
        metric TEXT NOT NULL,
        numerator INTEGER NOT NULL CHECK (numerator >= 0),
        denominator INTEGER CHECK (denominator IS NULL OR denominator >= 0),
        details_json TEXT NOT NULL DEFAULT '{}',
        captured_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE morphology_records (
        morphology_id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
        surface_text TEXT NOT NULL,
        surface_nfc TEXT NOT NULL,
        attributes_json TEXT NOT NULL DEFAULT '{}',
        derivation_status TEXT NOT NULL CHECK (derivation_status IN ('explicit_evidence', 'delegated_to_hunspell', 'unknown')),
        evidence_id TEXT REFERENCES evidence_records(evidence_id),
        created_at TEXT NOT NULL,
        CHECK (derivation_status <> 'explicit_evidence' OR evidence_id IS NOT NULL)
      ) STRICT;

      CREATE TABLE reviewed_entries (
        reviewed_entry_id TEXT PRIMARY KEY,
        candidate_id TEXT UNIQUE REFERENCES candidates(candidate_id) ON DELETE SET NULL,
        surface_text TEXT NOT NULL,
        surface_nfc TEXT NOT NULL,
        lemma TEXT NOT NULL,
        pos TEXT NOT NULL CHECK (pos IN ('noun', 'verb', 'adjective', 'adverb', 'pronoun', 'determiner', 'preposition', 'conjunction', 'particle', 'interjection', 'numeral', 'abbreviation', 'proper-name', 'foreign-expression', 'phrase', 'unknown')),
        gender TEXT CHECK (gender IS NULL OR gender IN ('masculine', 'feminine', 'neuter')),
        regions_json TEXT NOT NULL,
        domain_json TEXT NOT NULL,
        confidence TEXT NOT NULL CHECK (confidence IN ('A', 'B', 'C', 'D')),
        verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
        source_classification TEXT NOT NULL CHECK (source_classification IN ('DRAFTBOUND_VALIDATED', 'DRAFTBOUND_REJECTED', 'DRAFTBOUND_NEEDS_REVIEW')),
        record_json TEXT NOT NULL CHECK (json_valid(record_json)),
        decision TEXT NOT NULL CHECK (decision IN ('pending', 'accepted', 'rejected')),
        reviewed_at TEXT NOT NULL,
        reviewer TEXT NOT NULL,
        CHECK (json_valid(regions_json)),
        CHECK (json_valid(domain_json)),
        CHECK (decision <> 'accepted' OR (confidence IN ('A', 'B') AND verified = 1 AND source_classification = 'DRAFTBOUND_VALIDATED'))
      ) STRICT;

      CREATE TABLE reviewed_entry_evidence (
        reviewed_entry_id TEXT NOT NULL REFERENCES reviewed_entries(reviewed_entry_id) ON DELETE CASCADE,
        evidence_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
        evidence_role TEXT NOT NULL CHECK (evidence_role IN ('supports', 'contradicts', 'context')),
        PRIMARY KEY (reviewed_entry_id, evidence_id, evidence_role)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE review_history (
        history_id INTEGER PRIMARY KEY,
        target_type TEXT NOT NULL CHECK (target_type IN ('candidate', 'reviewed_entry', 'misspelling')),
        target_id TEXT NOT NULL,
        action TEXT NOT NULL,
        reviewer TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE VIEW accepted_lexicon_records AS
      SELECT reviewed_entry_id, record_json
      FROM reviewed_entries
      WHERE decision = 'accepted' AND source_classification = 'DRAFTBOUND_VALIDATED';

      CREATE TABLE known_misspellings (
        misspelling_id TEXT PRIMARY KEY,
        misspelling TEXT NOT NULL,
        misspelling_nfc TEXT NOT NULL,
        region TEXT NOT NULL CHECK (region IN ('DE', 'AT', 'CH')),
        canonical_surface TEXT,
        source_evidence_id TEXT REFERENCES evidence_records(evidence_id),
        status TEXT NOT NULL CHECK (status IN ('candidate', 'reviewed', 'rejected')),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE frequency_evidence (
        frequency_id TEXT PRIMARY KEY,
        surface_text TEXT NOT NULL,
        surface_nfc TEXT NOT NULL,
        region TEXT NOT NULL CHECK (region IN ('DE', 'AT', 'CH')),
        frequency REAL NOT NULL CHECK (frequency >= 0),
        unit TEXT NOT NULL,
        evidence_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
        observed_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE build_metadata (
        metadata_id INTEGER PRIMARY KEY,
        build_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (build_id, key)
      ) STRICT;

      CREATE TRIGGER reviewed_entries_require_evidence_transition
      BEFORE INSERT ON reviewed_entries
      WHEN NEW.decision = 'accepted'
      BEGIN
        SELECT RAISE(ABORT, 'accepted lexical entries must be inserted pending, linked to evidence, then reviewed');
      END;

      CREATE TRIGGER reviewed_entries_require_sufficient_evidence
      BEFORE UPDATE OF decision ON reviewed_entries
      WHEN NEW.decision = 'accepted' AND NOT (
        EXISTS (
          SELECT 1 FROM reviewed_entry_evidence re
          JOIN evidence_records ev ON ev.evidence_id = re.evidence_id
          WHERE re.reviewed_entry_id = NEW.reviewed_entry_id
            AND re.evidence_role = 'supports' AND ev.kind = 'official' AND ev.strength = 'strong'
        )
        OR (NEW.confidence = 'B' AND EXISTS (
          SELECT 1 FROM reviewed_entry_evidence re
          JOIN evidence_records ev ON ev.evidence_id = re.evidence_id
          WHERE re.reviewed_entry_id = NEW.reviewed_entry_id
            AND re.evidence_role = 'supports' AND ev.kind IN ('dictionary', 'corpus')
            AND ev.strength = 'strong' AND ev.independence_group IS NOT NULL
        ))
        OR (NEW.confidence = 'A' AND (
          SELECT COUNT(DISTINCT ev.independence_group)
          FROM reviewed_entry_evidence re
          JOIN evidence_records ev ON ev.evidence_id = re.evidence_id
          WHERE re.reviewed_entry_id = NEW.reviewed_entry_id
            AND re.evidence_role = 'supports' AND ev.kind IN ('dictionary', 'corpus')
            AND ev.strength = 'strong' AND ev.independence_group IS NOT NULL
        ) >= 2)
      )
      BEGIN
        SELECT RAISE(ABORT, 'accepted lexical entries require sufficient supporting A/B evidence');
      END;

      CREATE TRIGGER reviewed_entry_evidence_immutable_after_acceptance_update
      BEFORE UPDATE ON reviewed_entry_evidence
      WHEN EXISTS (SELECT 1 FROM reviewed_entries WHERE reviewed_entry_id = OLD.reviewed_entry_id AND decision = 'accepted')
      BEGIN
        SELECT RAISE(ABORT, 'evidence for an accepted lexical record is immutable');
      END;

      CREATE TRIGGER reviewed_entry_evidence_immutable_after_acceptance_delete
      BEFORE DELETE ON reviewed_entry_evidence
      WHEN EXISTS (SELECT 1 FROM reviewed_entries WHERE reviewed_entry_id = OLD.reviewed_entry_id AND decision = 'accepted')
      BEGIN
        SELECT RAISE(ABORT, 'evidence for an accepted lexical record is immutable');
      END;

      CREATE TRIGGER review_history_append_only_update
      BEFORE UPDATE ON review_history BEGIN
        SELECT RAISE(ABORT, 'review history is append-only');
      END;

      CREATE TRIGGER review_history_append_only_delete
      BEFORE DELETE ON review_history BEGIN
        SELECT RAISE(ABORT, 'review history is append-only');
      END;

      CREATE INDEX idx_dictionary_entries_exact_nfc ON dictionary_entries(base_nfc COLLATE BINARY, file_id);
      CREATE INDEX idx_dictionary_entries_file_flags ON dictionary_entries(file_id, forbidden_word, needs_affix, only_in_compound);
      CREATE INDEX idx_entry_flags_flag ON dictionary_entry_flags(flag, special_directive);
      CREATE INDEX idx_affix_classes_source ON affix_classes(file_id, directive, flag);
      CREATE INDEX idx_affix_directives_name ON affix_directives(file_id, directive_name);
      CREATE INDEX idx_candidates_review_queue ON candidates(review_status, surface_nfc COLLATE BINARY);
      CREATE INDEX idx_candidate_coverage_region_status ON candidate_coverage(region, coverage_status, candidate_id);
      CREATE INDEX idx_evidence_reference ON evidence_records(reference);
      CREATE INDEX idx_morphology_candidate ON morphology_records(candidate_id);
      CREATE INDEX idx_reviewed_entries_surface ON reviewed_entries(surface_nfc COLLATE BINARY, decision);
      CREATE INDEX idx_reviewed_entry_evidence_lookup ON reviewed_entry_evidence(evidence_id, evidence_role);
      CREATE INDEX idx_review_history_target ON review_history(target_type, target_id, created_at);
      CREATE INDEX idx_misspellings_exact_nfc ON known_misspellings(misspelling_nfc COLLATE BINARY, region);
      CREATE INDEX idx_frequency_exact_nfc ON frequency_evidence(surface_nfc COLLATE BINARY, region);
    `
  }),
  Object.freeze({
    version: 2,
    description: 'Classified Hunspell coverage and provenance-separated observations',
    sql: `
      ALTER TABLE sources ADD COLUMN attribution TEXT NOT NULL DEFAULT '';
      ALTER TABLE sources ADD COLUMN attribution_reference TEXT NOT NULL DEFAULT '';

      DROP INDEX idx_candidate_coverage_region_status;
      ALTER TABLE candidate_coverage RENAME TO candidate_coverage_v1;

      CREATE TABLE candidate_coverage (
        candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
        region TEXT NOT NULL CHECK (region IN ('DE', 'AT', 'CH')),
        coverage_status TEXT NOT NULL CHECK (coverage_status IN (
          'not_tested', 'EXACT_SOURCE_ENTRY', 'AFFIX_DERIVED', 'COMPOUND_ACCEPTED',
          'OTHER_HUNSPELL_ACCEPTED', 'DRAFTBOUND_EXISTING',
          'HUNSPELL_ACCEPTED_UNKNOWN_DERIVATION', 'NOT_COVERED', 'ERROR', 'AMBIGUOUS'
        )),
        coverage_oracle TEXT CHECK (coverage_oracle IS NULL OR coverage_oracle = 'production_hunspell'),
        checked_at TEXT,
        observed_forms_json TEXT NOT NULL DEFAULT '[]',
        observation_json TEXT NOT NULL DEFAULT '{}',
        source_observations_json TEXT NOT NULL DEFAULT '{}',
        overlay_observations_json TEXT NOT NULL DEFAULT '{}',
        PRIMARY KEY (candidate_id, region),
        CHECK ((coverage_status = 'not_tested' AND coverage_oracle IS NULL AND checked_at IS NULL)
          OR (coverage_status <> 'not_tested' AND coverage_oracle = 'production_hunspell' AND checked_at IS NOT NULL)),
        CHECK (json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'),
        CHECK (json_valid(observation_json) AND json_type(observation_json) = 'object'),
        CHECK (json_valid(source_observations_json) AND json_type(source_observations_json) = 'object'),
        CHECK (json_valid(overlay_observations_json) AND json_type(overlay_observations_json) = 'object')
      ) STRICT, WITHOUT ROWID;

      INSERT INTO candidate_coverage(
        candidate_id, region, coverage_status, coverage_oracle, checked_at,
        observed_forms_json, observation_json, source_observations_json, overlay_observations_json
      )
      SELECT candidate_id, region,
        CASE coverage_status
          WHEN 'covered' THEN CASE
            WHEN coverage_oracle = 'production_hunspell' AND checked_at IS NOT NULL
              AND json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'
            THEN 'HUNSPELL_ACCEPTED_UNKNOWN_DERIVATION' ELSE 'not_tested' END
          WHEN 'not_covered' THEN CASE
            WHEN coverage_oracle = 'production_hunspell' AND checked_at IS NOT NULL
              AND json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'
            THEN 'NOT_COVERED' ELSE 'not_tested' END
          ELSE 'not_tested'
        END,
        CASE WHEN coverage_status IN ('covered', 'not_covered') AND coverage_oracle = 'production_hunspell'
          AND checked_at IS NOT NULL AND json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'
          THEN coverage_oracle ELSE NULL END,
        CASE WHEN coverage_status IN ('covered', 'not_covered') AND coverage_oracle = 'production_hunspell'
          AND checked_at IS NOT NULL AND json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'
          THEN checked_at ELSE NULL END,
        CASE WHEN json_valid(observed_forms_json) AND json_type(observed_forms_json) = 'array'
          THEN observed_forms_json ELSE '[]' END,
        json_object(
          'migratedFromSchema', 1,
          'legacyCoverageStatus', coverage_status,
          'legacyCoverageOracle', coverage_oracle,
          'legacyCheckedAt', checked_at,
          'legacyObservedFormsJson', observed_forms_json,
          'provenanceLimit', 'Legacy coverage rows did not retain a structured oracle/source observation.'
        ),
        CASE WHEN coverage_status IN ('forbidden', 'needs_affix', 'only_in_compound')
          THEN json_object('legacyRawSourceApplicability', coverage_status)
          ELSE '{}'
        END,
        '{}'
      FROM candidate_coverage_v1;

      DROP TABLE candidate_coverage_v1;
      CREATE INDEX idx_candidate_coverage_region_status ON candidate_coverage(region, coverage_status, candidate_id);

      CREATE TRIGGER accepted_evidence_record_immutable_update
      BEFORE UPDATE ON evidence_records
      WHEN EXISTS (
        SELECT 1 FROM reviewed_entry_evidence re
        JOIN reviewed_entries r ON r.reviewed_entry_id = re.reviewed_entry_id
        WHERE re.evidence_id = OLD.evidence_id AND r.decision = 'accepted'
      )
      BEGIN
        SELECT RAISE(ABORT, 'evidence attached to an accepted lexical record is immutable');
      END;

      CREATE TRIGGER accepted_evidence_record_immutable_delete
      BEFORE DELETE ON evidence_records
      WHEN EXISTS (
        SELECT 1 FROM reviewed_entry_evidence re
        JOIN reviewed_entries r ON r.reviewed_entry_id = re.reviewed_entry_id
        WHERE re.evidence_id = OLD.evidence_id AND r.decision = 'accepted'
      )
      BEGIN
        SELECT RAISE(ABORT, 'evidence attached to an accepted lexical record is immutable');
      END;
    `
  }),
 ENRICHMENT_MIGRATION,
 OFFICIAL_SURFACE_MIGRATION,
 OFFICIAL_HOLD_MIGRATION,
 ENRICHMENT_HISTORY_MIGRATION,
 Object.freeze({...ENRICHMENT_INTEGRITY_MIGRATION,applyData:rebuildOfficialSurfaceProjection})
]);
