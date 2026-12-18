export const LEXICON_SCHEMA_VERSION = 1;
export const LEXICON_VERSION = '2026.10.1';

export const LEXICON_STATUSES = Object.freeze([
  'accepted',
  'regional',
  'historical',
  'obsolete',
  'colloquial',
  'technical',
  'genre-specific',
  'proper-name',
  'foreign-expression',
  'common-misspelling',
  'rejected',
  'needs-review'
]);

export const PROMOTABLE_STATUSES = Object.freeze([
  'accepted',
  'regional',
  'technical',
  'genre-specific'
]);

export const LEXICON_POS = Object.freeze([
  'noun',
  'verb',
  'adjective',
  'adverb',
  'pronoun',
  'determiner',
  'preposition',
  'conjunction',
  'particle',
  'interjection',
  'numeral',
  'abbreviation',
  'proper-name',
  'foreign-expression',
  'phrase',
  'unknown'
]);

export const FORM_ENUMS = Object.freeze({
  number: Object.freeze(['singular', 'plural']),
  case: Object.freeze(['nominative', 'genitive', 'dative', 'accusative']),
  gender: Object.freeze(['masculine', 'feminine', 'neuter']),
  person: Object.freeze(['first', 'second', 'third']),
  tense: Object.freeze(['present', 'preterite', 'perfect', 'pluperfect', 'future', 'future-perfect']),
  mood: Object.freeze(['indicative', 'subjunctive-i', 'subjunctive-ii', 'imperative', 'participle']),
  degree: Object.freeze(['positive', 'comparative', 'superlative'])
});

const CONFIDENCE = new Set(['A', 'B', 'C', 'D']);
const REGIONS = new Set(['DE', 'AT', 'CH']);
const EVIDENCE_STATES = new Set(['verified', 'generated', 'uncertain']);
const SOURCE_KINDS = new Set(['official', 'dictionary', 'corpus', 'reference', 'authored', 'ai', 'other']);
const SOURCE_STRENGTHS = new Set(['strong', 'medium', 'weak']);
const FORM_FIELDS = new Set([
  'surface', 'evidenceState', 'sourceIds', 'number', 'case', 'gender', 'person', 'tense', 'mood', 'degree'
]);
const SOURCE_FIELDS = new Set(['id', 'kind', 'strength', 'independenceGroup', 'reference', 'notes']);
const RECORD_FIELDS = new Set([
  'schemaVersion', 'lexiconVersion', 'id', 'lemma', 'pos', 'forms', 'regions', 'domain', 'status', 'sources',
  'confidence', 'verified', 'notes'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function addError(errors, path, code, message) {
  errors.push({ path, code, message });
}

function normalizeText(value) {
  return typeof value === 'string' ? value.normalize('NFC') : value;
}

function checkString(value, path, errors, { nonempty = true, noOuterWhitespace = false, pattern = null } = {}) {
  if (typeof value !== 'string') {
    addError(errors, path, 'type', 'must be a string');
    return;
  }
  if (nonempty && value.length === 0) addError(errors, path, 'empty', 'must not be empty');
  if (noOuterWhitespace && value !== value.trim()) addError(errors, path, 'whitespace', 'must not have surrounding whitespace');
  if (pattern && value && !pattern.test(value)) addError(errors, path, 'format', 'has an invalid format');
}

function checkOnlyKnownFields(value, allowed, path, errors) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) addError(errors, `${path}.${key}`, 'unknown_field', 'is not defined by schema version 1');
  }
}

function sourceByIdMap(record) {
  return new Map((Array.isArray(record.sources) ? record.sources : [])
    .filter((source) => isPlainObject(source) && typeof source.id === 'string')
    .map((source) => [source.id, source]));
}

function normalizeRecord(record) {
  const forms = Array.isArray(record.forms) ? record.forms.map((form) => {
    if (!isPlainObject(form)) return form;
    return {
      ...form,
      surface: normalizeText(form.surface),
      ...(Array.isArray(form.sourceIds) ? { sourceIds: form.sourceIds.map(normalizeText) } : {})
    };
  }) : record.forms;
  const sources = Array.isArray(record.sources) ? record.sources.map((source) => {
    if (!isPlainObject(source)) return source;
    return {
      ...source,
      id: normalizeText(source.id),
      ...(source.independenceGroup === undefined ? {} : { independenceGroup: normalizeText(source.independenceGroup) }),
      ...(source.reference === undefined ? {} : { reference: normalizeText(source.reference) }),
      ...(source.notes === undefined ? {} : { notes: normalizeText(source.notes) })
    };
  }) : record.sources;
  const normalized = {
    ...record,
    id: normalizeText(record.id),
    lemma: normalizeText(record.lemma),
    notes: normalizeText(record.notes),
    forms,
    regions: Array.isArray(record.regions) ? [...record.regions] : record.regions,
    domain: Array.isArray(record.domain) ? record.domain.map(normalizeText) : record.domain,
    sources
  };

  for (const form of Array.isArray(normalized.forms) ? normalized.forms : []) {
    if (!isPlainObject(form)) continue;
    for (const field of Object.keys(FORM_ENUMS)) {
      if (form[field] !== undefined) form[field] = normalizeText(form[field]);
    }
  }
  return normalized;
}

function strongEvidenceForForm(record, form) {
  const sources = sourceByIdMap(record);
  const sourceIds = Array.isArray(form.sourceIds) ? form.sourceIds : [];
  const supporting = sourceIds.map((id) => sources.get(id)).filter(Boolean);
  const official = supporting.some((source) => source.kind === 'official' && source.strength === 'strong');
  const independentGroups = new Set(supporting
    .filter((source) => ['dictionary', 'corpus'].includes(source.kind)
      && source.strength === 'strong' && source.independenceGroup)
    .map((source) => source.independenceGroup));
  return { official, independentGroups };
}

function hasConfidenceEvidence(record) {
  const sources = (Array.isArray(record.sources) ? record.sources : []).filter(isPlainObject);
  const official = sources.some((source) => source.kind === 'official' && source.strength === 'strong');
  const independentGroups = new Set(sources
    .filter((source) => ['dictionary', 'corpus'].includes(source.kind)
      && source.strength === 'strong' && source.independenceGroup)
    .map((source) => source.independenceGroup));
  if (record.confidence === 'A') return official || independentGroups.size >= 2;
  if (record.confidence === 'B') return official || independentGroups.size >= 1;
  return false;
}

function validateRecordFields(record, errors) {
  checkOnlyKnownFields(record, RECORD_FIELDS, '$', errors);

  if (record.schemaVersion !== LEXICON_SCHEMA_VERSION) {
    addError(errors, '$.schemaVersion', 'schema_version', `must equal ${LEXICON_SCHEMA_VERSION}`);
  }
  if (record.lexiconVersion !== LEXICON_VERSION) {
    addError(errors, '$.lexiconVersion', 'lexicon_version', `must equal ${LEXICON_VERSION}`);
  }

  checkString(record.id, '$.id', errors, { noOuterWhitespace: true, pattern: /^[^\s]+$/u });
  checkString(record.lemma, '$.lemma', errors, { noOuterWhitespace: true });
  if (typeof record.lemma === 'string' && record.lemma !== record.lemma.normalize('NFC')) {
    addError(errors, '$.lemma', 'unicode_normalization', 'must use NFC Unicode normalization');
  }
  if (typeof record.pos !== 'string' || !LEXICON_POS.includes(record.pos)) {
    addError(errors, '$.pos', 'enum', `must be one of: ${LEXICON_POS.join(', ')}`);
  }

  if (!Array.isArray(record.forms) || record.forms.length === 0) {
    addError(errors, '$.forms', 'array', 'must contain at least one form');
  } else {
    record.forms.forEach((form, index) => {
      const path = `$.forms[${index}]`;
      if (!isPlainObject(form)) {
        addError(errors, path, 'object', 'must be an object');
        return;
      }
      checkOnlyKnownFields(form, FORM_FIELDS, path, errors);
      checkString(form.surface, `${path}.surface`, errors, { noOuterWhitespace: true });
      if (typeof form.surface === 'string' && form.surface !== form.surface.normalize('NFC')) {
        addError(errors, `${path}.surface`, 'unicode_normalization', 'must use NFC Unicode normalization');
      }
      if (!EVIDENCE_STATES.has(form.evidenceState)) {
        addError(errors, `${path}.evidenceState`, 'enum', 'must be verified, generated, or uncertain');
      }
      for (const [field, allowed] of Object.entries(FORM_ENUMS)) {
        if (form[field] !== undefined && !allowed.includes(form[field])) {
          addError(errors, `${path}.${field}`, 'enum', `must be one of: ${allowed.join(', ')}`);
        }
      }
      if (form.sourceIds !== undefined) {
        if (!Array.isArray(form.sourceIds) || form.sourceIds.length === 0) {
          addError(errors, `${path}.sourceIds`, 'array', 'must be a nonempty array when present');
        } else {
          form.sourceIds.forEach((id, sourceIndex) => checkString(id, `${path}.sourceIds[${sourceIndex}]`, errors, { noOuterWhitespace: true }));
          if (new Set(form.sourceIds).size !== form.sourceIds.length) {
            addError(errors, `${path}.sourceIds`, 'duplicate', 'must not repeat a source ID');
          }
        }
      }
    });
  }

  if (!Array.isArray(record.regions) || record.regions.length === 0) {
    addError(errors, '$.regions', 'array', 'must contain at least one region');
  } else {
    record.regions.forEach((region, index) => {
      if (!REGIONS.has(region)) addError(errors, `$.regions[${index}]`, 'enum', 'must be DE, AT, or CH');
    });
    if (new Set(record.regions).size !== record.regions.length) addError(errors, '$.regions', 'duplicate', 'must not repeat regions');
  }

  if (!Array.isArray(record.domain) || record.domain.length === 0) {
    addError(errors, '$.domain', 'array', 'must contain at least one domain tag');
  } else {
    record.domain.forEach((tag, index) => checkString(tag, `$.domain[${index}]`, errors, {
      noOuterWhitespace: true,
      pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
    }));
    if (new Set(record.domain).size !== record.domain.length) addError(errors, '$.domain', 'duplicate', 'must not repeat domain tags');
  }

  if (typeof record.status !== 'string' || !LEXICON_STATUSES.includes(record.status)) {
    addError(errors, '$.status', 'enum', `must be one of: ${LEXICON_STATUSES.join(', ')}`);
  }
  if (!Array.isArray(record.sources)) {
    addError(errors, '$.sources', 'array', 'must be an array');
  } else {
    record.sources.forEach((source, index) => {
      const path = `$.sources[${index}]`;
      if (!isPlainObject(source)) {
        addError(errors, path, 'object', 'must be an object');
        return;
      }
      checkOnlyKnownFields(source, SOURCE_FIELDS, path, errors);
      checkString(source.id, `${path}.id`, errors, { noOuterWhitespace: true, pattern: /^[^\s]+$/u });
      if (typeof source.kind !== 'string' || !SOURCE_KINDS.has(source.kind)) {
        addError(errors, `${path}.kind`, 'enum', `must be one of: ${[...SOURCE_KINDS].join(', ')}`);
      }
      if (typeof source.strength !== 'string' || !SOURCE_STRENGTHS.has(source.strength)) {
        addError(errors, `${path}.strength`, 'enum', `must be one of: ${[...SOURCE_STRENGTHS].join(', ')}`);
      }
      if (source.kind === 'ai' && source.strength !== 'weak') {
        addError(errors, `${path}.strength`, 'ai_strength', 'AI is a candidate source and must be marked weak');
      }
      if (source.kind === 'official' && source.strength !== 'strong') {
        addError(errors, `${path}.strength`, 'official_strength', 'official evidence must be marked strong');
      }
      for (const field of ['independenceGroup', 'reference', 'notes']) {
        if (source[field] !== undefined) checkString(source[field], `${path}.${field}`, errors, { noOuterWhitespace: true });
      }
      if (source.independenceGroup !== undefined && !/^[a-z0-9][a-z0-9._:-]*$/u.test(source.independenceGroup)) {
        addError(errors, `${path}.independenceGroup`, 'format', 'must be a stable lowercase source group ID');
      }
    });
    const ids = record.sources.filter((source) => isPlainObject(source) && typeof source.id === 'string').map((source) => source.id);
    if (new Set(ids).size !== ids.length) addError(errors, '$.sources', 'duplicate', 'source IDs must be unique within the record');
  }

  if (!CONFIDENCE.has(record.confidence)) addError(errors, '$.confidence', 'enum', 'must be A, B, C, or D');
  if (typeof record.verified !== 'boolean') addError(errors, '$.verified', 'type', 'must be a boolean');
  checkString(record.notes, '$.notes', errors, { nonempty: false });

  if (Array.isArray(record.sources) && Array.isArray(record.forms)) {
    const sourceIds = new Set(record.sources.filter((source) => isPlainObject(source)).map((source) => source.id));
    record.forms.forEach((form, index) => {
      if (!isPlainObject(form)) return;
      const path = `$.forms[${index}]`;
      if (form.evidenceState === 'verified') {
        if (!Array.isArray(form.sourceIds) || form.sourceIds.length === 0) {
          addError(errors, `${path}.sourceIds`, 'provenance_required', 'verified forms must cite at least one source ID');
        } else {
          for (const [sourceIndex, id] of form.sourceIds.entries()) {
            if (!sourceIds.has(id)) addError(errors, `${path}.sourceIds[${sourceIndex}]`, 'unknown_source', 'does not match a record source ID');
          }
        }
      }
    });
  }

  if (record.verified === true && Array.isArray(record.forms)) {
    if (record.forms.some((form) => !isPlainObject(form) || form.evidenceState !== 'verified')) {
      addError(errors, '$.forms', 'unverified_form', 'a verified record may contain only individually verified forms');
    }
  }

  if (errors.length===0 && record.verified === true && PROMOTABLE_STATUSES.includes(record.status)) {
    if (!CONFIDENCE.has(record.confidence) || !['A', 'B'].includes(record.confidence)) {
      addError(errors, '$.confidence', 'confidence_required', 'verified runtime statuses require confidence A or B');
    }
    if (!Array.isArray(record.sources) || record.sources.length === 0) {
      addError(errors, '$.sources', 'provenance_required', 'verified runtime statuses require at least one source');
    }
    if (Array.isArray(record.forms) && !record.forms.some((form) => isPlainObject(form) && form.evidenceState === 'verified')) {
      addError(errors, '$.forms', 'verified_form_required', 'verified runtime statuses require at least one verified form');
    }
    if (CONFIDENCE.has(record.confidence) && ['A', 'B'].includes(record.confidence) && Array.isArray(record.sources)) {
      if (!hasConfidenceEvidence(record)) {
        addError(errors, '$.sources', 'confidence_evidence_insufficient', record.confidence === 'A'
          ? 'confidence A requires one strong official source or strong sources from at least two independent groups'
          : 'confidence B requires one strong official source or one strong nonofficial source with an independence group');
      }
    }
    if (Array.isArray(record.forms)) {
      record.forms.forEach((form, index) => {
        if (!isPlainObject(form) || form.evidenceState !== 'verified') return;
        const evidence = strongEvidenceForForm(record, form);
        const sufficient = record.confidence === 'A'
          ? evidence.official || evidence.independentGroups.size >= 2
          : evidence.official || evidence.independentGroups.size >= 1;
        if (!sufficient) {
          addError(errors, `$.forms[${index}].sourceIds`, 'form_evidence_insufficient', record.confidence === 'A'
            ? 'confidence A requires this form to cite an official source or strong sources from at least two independent groups'
            : 'confidence B requires this form to cite a strong official source or a strong nonofficial source with an independence group');
        }
      });
    }
  }
}

/**
 * Validate and return a cloned record with text normalized to NFC.
 * Lexical casing is never changed. Invalid data throws a TypeError with an `errors` array.
 */
export function validateLexiconRecord(input) {
  if (!isPlainObject(input)) {
    const error = new TypeError('Lexicon record must be a plain object');
    error.errors = [{ path: '$', code: 'object', message: 'must be a plain object' }];
    throw error;
  }

  const record = normalizeRecord(input);
  const errors = [];
  validateRecordFields(record, errors);
  if (errors.length > 0) {
    const error = new TypeError(`Invalid lexicon record (${errors.length} error${errors.length === 1 ? '' : 's'})`);
    error.errors = errors;
    throw error;
  }
  return record;
}

/** Validate a record collection and reject duplicate IDs without merging homographs. */
export function validateLexiconRecords(inputs) {
  if (!Array.isArray(inputs)) throw new TypeError('Lexicon records must be an array');
  const records = inputs.map(validateLexiconRecord);
  const seen = new Set();
  const duplicates = [];
  records.forEach((record, index) => {
    if (seen.has(record.id)) duplicates.push({ path: `$[${index}].id`, code: 'duplicate_id', message: `duplicate record ID: ${record.id}` });
    seen.add(record.id);
  });
  if (duplicates.length > 0) {
    const error = new TypeError(`Lexicon record IDs must be unique (${duplicates.length} duplicate${duplicates.length === 1 ? '' : 's'})`);
    error.errors = duplicates;
    throw error;
  }
  return records;
}

/** True only for verified, evidence-backed records intended for the runtime overlay. */
export function isRuntimeEligible(input) {
  let record;
  try {
    record = validateLexiconRecord(input);
  } catch {
    return false;
  }
  return PROMOTABLE_STATUSES.includes(record.status)
    && record.verified === true
    && ['A', 'B'].includes(record.confidence)
    && record.forms.every((form) => form.evidenceState === 'verified');
}
