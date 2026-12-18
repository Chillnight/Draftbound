// Development master only. This schema is never loaded by Electron runtime.
export const ENRICHMENT_HISTORY_MIGRATION = Object.freeze({
 version:6,
 description:'Dedicated enrichment audit history preserving legacy review history constraints',
 sql:`
 CREATE TABLE enrichment_review_history (
  history_id INTEGER PRIMARY KEY, target_type TEXT NOT NULL CHECK(target_type IN ('official_document','field_assertion','spelling_policy')),
  target_id TEXT NOT NULL, action TEXT NOT NULL, reviewer TEXT NOT NULL, notes TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), created_at TEXT NOT NULL
 ) STRICT;
 CREATE INDEX enrichment_history_target ON enrichment_review_history(target_type,target_id);
 CREATE TRIGGER verified_field_link_immutable_delete BEFORE DELETE ON field_assertion_evidence
 WHEN EXISTS(SELECT 1 FROM lexical_field_assertions a WHERE a.assertion_id=OLD.assertion_id AND a.verification_state='VERIFIED')
 BEGIN SELECT RAISE(ABORT,'Verified field evidence links require a new reviewed revision'); END;
 CREATE TRIGGER verified_field_link_immutable_update BEFORE UPDATE ON field_assertion_evidence
 WHEN EXISTS(SELECT 1 FROM lexical_field_assertions a WHERE a.assertion_id=OLD.assertion_id AND a.verification_state='VERIFIED')
 BEGIN SELECT RAISE(ABORT,'Verified field evidence links require a new reviewed revision'); END;
 CREATE TRIGGER verified_spelling_policy_immutable_update BEFORE UPDATE ON spelling_policies
 WHEN OLD.verification_state='VERIFIED' BEGIN SELECT RAISE(ABORT,'Verified spelling policies require a new reviewed revision'); END;
 CREATE TRIGGER verified_spelling_policy_immutable_delete BEFORE DELETE ON spelling_policies
 WHEN OLD.verification_state='VERIFIED' BEGIN SELECT RAISE(ABORT,'Verified spelling policies require a new reviewed revision'); END;
 `
});
export const ENRICHMENT_INTEGRITY_MIGRATION = Object.freeze({
 version:7,
 description:'Rebuild exact official source surfaces and protect verified spelling evidence',
 sql:`
 CREATE TABLE official_surface_projection_reviews (
  entry_id TEXT NOT NULL REFERENCES official_wordlist_entries(entry_id) ON DELETE CASCADE,
  key_index INTEGER NOT NULL CHECK(key_index>=0), raw_surface TEXT NOT NULL, source_role TEXT NOT NULL,
  reason TEXT NOT NULL, source_key_json TEXT NOT NULL CHECK(json_valid(source_key_json)),
  source_scope_json TEXT NOT NULL CHECK(json_valid(source_scope_json)),
  PRIMARY KEY(entry_id,key_index)
 ) STRICT, WITHOUT ROWID;
 CREATE INDEX official_surface_review_reason ON official_surface_projection_reviews(reason,entry_id);
 CREATE TRIGGER verified_spelling_evidence_immutable_update BEFORE UPDATE ON evidence_records
 WHEN EXISTS(SELECT 1 FROM spelling_policies p WHERE p.verification_state='VERIFIED'
  AND EXISTS(SELECT 1 FROM json_each(p.evidence_ids_json) e WHERE e.type='text' AND e.value=OLD.evidence_id))
 BEGIN SELECT RAISE(ABORT,'Evidence attached to a verified spelling policy is immutable'); END;
 CREATE TRIGGER verified_spelling_evidence_immutable_delete BEFORE DELETE ON evidence_records
 WHEN EXISTS(SELECT 1 FROM spelling_policies p WHERE p.verification_state='VERIFIED'
  AND EXISTS(SELECT 1 FROM json_each(p.evidence_ids_json) e WHERE e.type='text' AND e.value=OLD.evidence_id))
 BEGIN SELECT RAISE(ABORT,'Evidence attached to a verified spelling policy is immutable'); END;
 `
});
export const OFFICIAL_HOLD_MIGRATION = Object.freeze({
 version:5,
 description:'Preserve unresolved official fragments without inventing lexical headwords',
 sql:`
 CREATE TABLE official_unresolved_fragments (
  entry_id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES official_documents(document_id),
  pdf_pages_json TEXT NOT NULL CHECK(json_valid(pdf_pages_json)), raw_representation TEXT NOT NULL,
  entry_json TEXT NOT NULL CHECK(json_valid(entry_json))
 ) STRICT;
 `
});
export const ENRICHMENT_MIGRATION = Object.freeze({
 version:3,
 description:'Pinned official references, field-level linguistic evidence and spelling policy',
 sql:`
 CREATE TABLE official_documents (
  document_id TEXT PRIMARY KEY, source_url TEXT NOT NULL, title TEXT NOT NULL,
  edition TEXT NOT NULL, authority TEXT NOT NULL, license TEXT NOT NULL,
  license_reference TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  source_bytes INTEGER NOT NULL CHECK(source_bytes>0), source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
  parser_version TEXT NOT NULL, parser_sha256 TEXT NOT NULL CHECK(length(parser_sha256)=64),
  document_json TEXT NOT NULL CHECK(json_valid(document_json)), imported_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE official_source_pages (
  document_id TEXT NOT NULL REFERENCES official_documents(document_id), pdf_page INTEGER NOT NULL CHECK(pdf_page>0),
  section TEXT NOT NULL CHECK(section IN ('rules','wordlist','reference')),
  raw_text TEXT NOT NULL, page_json TEXT NOT NULL CHECK(json_valid(page_json)),
  PRIMARY KEY(document_id,pdf_page)
 ) STRICT, WITHOUT ROWID;
 CREATE TABLE official_rule_references (
  reference_id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES official_documents(document_id),
  rule_number TEXT NOT NULL, pdf_pages_json TEXT NOT NULL CHECK(json_valid(pdf_pages_json)),
  raw_text TEXT NOT NULL, implemented INTEGER NOT NULL DEFAULT 0 CHECK(implemented=0),
  reference_json TEXT NOT NULL CHECK(json_valid(reference_json))
 ) STRICT;
 CREATE TABLE official_wordlist_entries (
  entry_id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES official_documents(document_id),
  headword TEXT NOT NULL, headword_nfc TEXT NOT NULL,
  entry_kind TEXT NOT NULL CHECK(entry_kind IN ('headword','prefix','phrase','cross-reference','uncertain')),
  pdf_pages_json TEXT NOT NULL CHECK(json_valid(pdf_pages_json)),
  raw_representation TEXT NOT NULL, needs_review INTEGER NOT NULL CHECK(needs_review IN (0,1)),
  entry_json TEXT NOT NULL CHECK(json_valid(entry_json))
 ) STRICT;
 CREATE INDEX official_wordlist_surface ON official_wordlist_entries(headword_nfc);
 CREATE TABLE official_candidate_reconciliation (
  document_id TEXT NOT NULL REFERENCES official_documents(document_id), candidate_key TEXT NOT NULL,
  candidate_id TEXT REFERENCES candidates(candidate_id),
  status TEXT NOT NULL CHECK(status IN ('CONFIRMED','DUPLICATE','PARSER_DIFFERENCE','NOT_FOUND','PREVIOUS_EXTRACTION_ERROR','NEEDS_REVIEW')),
  entry_ids_json TEXT NOT NULL CHECK(json_valid(entry_ids_json)),
  reason TEXT NOT NULL, reconciliation_json TEXT NOT NULL CHECK(json_valid(reconciliation_json)),
  PRIMARY KEY(document_id,candidate_key)
 ) STRICT, WITHOUT ROWID;
 CREATE TABLE reference_lookup_cache (
  lookup_id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id),
  reference_source TEXT NOT NULL CHECK(reference_source IN ('IDS','DUDEN','OPEN')),
  lookup_key TEXT NOT NULL, reference_url TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK(result IN ('CONFIRMED','PARTIALLY_CONFIRMED','CONFLICTING','NOT_FOUND','UNAVAILABLE','NEEDS_REVIEW')),
  lookup_json TEXT NOT NULL CHECK(json_valid(lookup_json)), lookup_sha256 TEXT NOT NULL CHECK(length(lookup_sha256)=64),
  UNIQUE(reference_source,lookup_key)
 ) STRICT;
 CREATE TABLE lexical_field_assertions (
  assertion_id TEXT PRIMARY KEY, candidate_id TEXT REFERENCES candidates(candidate_id),
  reviewed_entry_id TEXT REFERENCES reviewed_entries(reviewed_entry_id),
  subject_key TEXT NOT NULL, field_path TEXT NOT NULL, value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  regions_json TEXT NOT NULL CHECK(json_valid(regions_json)),
  origin_type TEXT NOT NULL CHECK(origin_type IN ('AI_CANDIDATE','RFDR_OFFICIAL','HUNSPELL_FRAMI','IDS_REFERENCE','DUDEN_REFERENCE','DRAFTBOUND_VALIDATED','DRAFTBOUND_AUTHORED','OPEN_REFERENCE')),
  verification_state TEXT NOT NULL CHECK(verification_state IN ('UNVERIFIED','PARTIALLY_VERIFIED','VERIFIED','CONFLICTING')),
  confidence TEXT NOT NULL CHECK(confidence IN ('A','B','C','D')),
  assertion_json TEXT NOT NULL CHECK(json_valid(assertion_json)), assertion_sha256 TEXT NOT NULL CHECK(length(assertion_sha256)=64),
  reviewer TEXT NOT NULL, created_at TEXT NOT NULL,
  CHECK(verification_state<>'VERIFIED' OR confidence IN ('A','B')),
  CHECK(origin_type<>'AI_CANDIDATE' OR verification_state='UNVERIFIED')
 ) STRICT;
 CREATE INDEX field_assertion_subject ON lexical_field_assertions(subject_key,field_path);
 CREATE TABLE field_assertion_evidence (
  assertion_id TEXT NOT NULL REFERENCES lexical_field_assertions(assertion_id),
  evidence_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
  evidence_role TEXT NOT NULL CHECK(evidence_role IN ('supports','contradicts','context')),
  PRIMARY KEY(assertion_id,evidence_id,evidence_role)
 ) STRICT, WITHOUT ROWID;
 CREATE TABLE spelling_policies (
  policy_id TEXT PRIMARY KEY, surface_nfc TEXT NOT NULL, region TEXT NOT NULL CHECK(region IN ('AT','DE','CH')),
  orthographic_status TEXT NOT NULL CHECK(orthographic_status IN ('CURRENT_STANDARD','ALLOWED_VARIANT','REGIONAL_STANDARD','COLLOQUIAL','HISTORICAL','FORMER_STANDARD','NONSTANDARD','KNOWN_MISSPELLING','PROPER_NAME','GENRE_SPECIFIC','TECHNICAL','UNCERTAIN')),
  runtime_policy TEXT NOT NULL CHECK(runtime_policy IN ('ACCEPT','WARN','FORBIDDEN_STANDARD_SPELLING','REVIEW')),
  verification_state TEXT NOT NULL CHECK(verification_state IN ('UNVERIFIED','PARTIALLY_VERIFIED','VERIFIED','CONFLICTING')),
  confidence TEXT NOT NULL CHECK(confidence IN ('A','B','C','D')),
  targets_json TEXT NOT NULL CHECK(json_valid(targets_json)), evidence_ids_json TEXT NOT NULL CHECK(json_valid(evidence_ids_json)),
  policy_json TEXT NOT NULL CHECK(json_valid(policy_json)), created_at TEXT NOT NULL,
  CHECK(runtime_policy='REVIEW' OR (verification_state='VERIFIED' AND confidence IN ('A','B'))),
  CHECK(runtime_policy<>'FORBIDDEN_STANDARD_SPELLING' OR orthographic_status='KNOWN_MISSPELLING'),
  CHECK(orthographic_status NOT IN ('HISTORICAL','FORMER_STANDARD') OR runtime_policy IN ('WARN','REVIEW'))
 ) STRICT;
 CREATE INDEX spelling_policy_surface ON spelling_policies(surface_nfc,region);
 CREATE TRIGGER verified_field_assertion_immutable_update BEFORE UPDATE ON lexical_field_assertions
 WHEN OLD.verification_state='VERIFIED' BEGIN SELECT RAISE(ABORT,'Verified field assertions require a new reviewed revision'); END;
 CREATE TRIGGER verified_field_assertion_immutable_delete BEFORE DELETE ON lexical_field_assertions
 WHEN OLD.verification_state='VERIFIED' BEGIN SELECT RAISE(ABORT,'Verified field assertions require a new reviewed revision'); END;
 CREATE TRIGGER verified_field_evidence_immutable_update BEFORE UPDATE ON evidence_records
 WHEN EXISTS(SELECT 1 FROM field_assertion_evidence e JOIN lexical_field_assertions a USING(assertion_id)
  WHERE e.evidence_id=OLD.evidence_id AND a.verification_state='VERIFIED')
 BEGIN SELECT RAISE(ABORT,'Evidence attached to a verified field assertion is immutable'); END;
 CREATE TRIGGER verified_field_evidence_immutable_delete BEFORE DELETE ON evidence_records
 WHEN EXISTS(SELECT 1 FROM field_assertion_evidence e JOIN lexical_field_assertions a USING(assertion_id)
  WHERE e.evidence_id=OLD.evidence_id AND a.verification_state='VERIFIED')
 BEGIN SELECT RAISE(ABORT,'Evidence attached to a verified field assertion is immutable'); END;
 `
});
export const OFFICIAL_SURFACE_MIGRATION = Object.freeze({version:4,description:'Indexed exact official surfaces for offline gap analysis',sql:`
 CREATE TABLE official_entry_surfaces (
  entry_id TEXT NOT NULL REFERENCES official_wordlist_entries(entry_id), surface_nfc TEXT NOT NULL,
  surface_role TEXT NOT NULL CHECK(surface_role IN ('headword','variant')),
  reference_state TEXT NOT NULL CHECK(reference_state IN ('SOURCE_LISTED','NEEDS_REVIEW')),
  PRIMARY KEY(entry_id,surface_nfc,surface_role)
 ) STRICT, WITHOUT ROWID;
 CREATE INDEX official_surface_lookup ON official_entry_surfaces(surface_nfc,reference_state);
`});
