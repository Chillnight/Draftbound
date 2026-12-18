const MAX_RECORDS = 5_000;
const MAX_FORMS = 50_000;
const MAX_FORMS_PER_RECORD = 100;
const MAX_SOURCE_IDS = 100;
const MAX_SOURCES = 100;
const MAX_WORDS = 64;
const MAX_WORD_LENGTH = 100;
const MAX_ANALYSES_PER_WORD = 12;

const REGION_BY_LANGUAGE = Object.freeze({
  'de-AT': 'AT',
  'de-DE': 'DE',
  'de-CH': 'CH',
  'en-US': null,
});
const RECORD_KEYS = new Set([
  'schemaVersion',
  'lexiconVersion',
  'id',
  'lemma',
  'pos',
  'forms',
  'regions',
  'domain',
  'status',
  'sources',
  'confidence',
  'verified',
  'notes',
]);
const FORM_KEYS = new Set([
  'surface',
  'evidenceState',
  'sourceIds',
  'number',
  'case',
  'gender',
  'person',
  'tense',
  'mood',
  'degree',
]);
const SOURCE_KEYS = new Set(['id', 'kind', 'strength', 'independenceGroup', 'reference', 'notes']);
const ENUMS = Object.freeze({
  pos: new Set(['noun', 'verb', 'adjective', 'adverb', 'interjection']),
  status: new Set(['accepted', 'regional', 'technical', 'genre-specific']),
  confidence: new Set(['A', 'B', 'C', 'D']),
  evidenceState: new Set(['verified', 'generated', 'uncertain']),
  number: new Set(['singular', 'plural']),
  case: new Set(['nominative', 'genitive', 'dative', 'accusative']),
  gender: new Set(['masculine', 'feminine', 'neuter']),
  person: new Set(['first', 'second', 'third']),
  tense: new Set(['present', 'preterite', 'perfect', 'pluperfect', 'future', 'future-perfect']),
  mood: new Set(['indicative', 'subjunctive-i', 'subjunctive-ii', 'imperative', 'participle']),
  degree: new Set(['positive', 'comparative', 'superlative']),
});
const FEATURE_KEYS = Object.freeze(['number', 'case', 'gender', 'person', 'tense', 'mood', 'degree']);
const REGIONS = new Set(['AT', 'DE', 'CH']);
const NONEMPTY = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;
const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function hasInvalidItem(items, predicate) {
  for (let index = 0; index < items.length; index++) {
    if (!(index in items) || predicate(items[index])) return true;
  }
  return false;
}

function rejectUnknownKeys(value, allowed, where) {
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown) throw new TypeError(`${where} has unknown field: ${unknown}`);
}

function validateSource(source, where) {
  if (!isPlainObject(source)) throw new TypeError(`${where} must be an object`);
  rejectUnknownKeys(source, SOURCE_KEYS, where);
  if (!NONEMPTY(source.id, 160) || !/^[^\s]+$/u.test(source.id)) throw new TypeError(`${where}.id is invalid`);
  if (!['official', 'dictionary', 'corpus', 'reference', 'authored', 'ai', 'other'].includes(source.kind)) {
    throw new TypeError(`${where}.kind is invalid`);
  }
  if (!['strong', 'medium', 'weak'].includes(source.strength)) throw new TypeError(`${where}.strength is invalid`);
  if (
    (source.kind === 'ai' && source.strength !== 'weak') ||
    (source.kind === 'official' && source.strength !== 'strong')
  ) {
    throw new TypeError(`${where}.strength is inconsistent with source kind`);
  }
  for (const field of ['independenceGroup', 'reference', 'notes']) {
    if (source[field] !== undefined && !NONEMPTY(source[field], 2_000)) {
      throw new TypeError(`${where}.${field} is invalid`);
    }
  }
  if (source.independenceGroup !== undefined && !/^[a-z0-9][a-z0-9._:-]*$/u.test(source.independenceGroup)) {
    throw new TypeError(`${where}.independenceGroup is invalid`);
  }
}

function validateRecord(record, index, runtimeSource) {
  const where = `${runtimeSource} record ${index}`;
  if (!isPlainObject(record)) throw new TypeError(`${where} must be an object`);
  rejectUnknownKeys(record, RECORD_KEYS, where);
  if (!NONEMPTY(record.id, 160) || !/^[^\s]+$/u.test(record.id)) throw new TypeError(`${where}.id is invalid`);
  if (!NONEMPTY(record.lemma, MAX_WORD_LENGTH) || record.lemma !== record.lemma.normalize('NFC')) {
    throw new TypeError(`${where}.lemma must be bounded NFC text`);
  }
  if (!ENUMS.pos.has(record.pos)) throw new TypeError(`${where}.pos is invalid`);
  if (!ENUMS.status.has(record.status)) throw new TypeError(`${where}.status is invalid`);
  if (record.confidence !== undefined && !ENUMS.confidence.has(record.confidence)) {
    throw new TypeError(`${where}.confidence is invalid`);
  }
  if (record.schemaVersion !== undefined && record.schemaVersion !== 1)
    throw new TypeError(`${where}.schemaVersion is invalid`);
  if (record.lexiconVersion !== undefined && !NONEMPTY(record.lexiconVersion, 100))
    throw new TypeError(`${where}.lexiconVersion is invalid`);
  if (record.verified !== undefined && typeof record.verified !== 'boolean')
    throw new TypeError(`${where}.verified is invalid`);
  if (record.notes !== undefined && (typeof record.notes !== 'string' || record.notes.length > 4_000)) {
    throw new TypeError(`${where}.notes is invalid`);
  }
  if (
    record.domain !== undefined &&
    (!Array.isArray(record.domain) ||
      record.domain.length === 0 ||
      record.domain.length > 100 ||
      hasInvalidItem(record.domain, (tag) => !NONEMPTY(tag, 100)))
  )
    throw new TypeError(`${where}.domain is invalid`);
  if (
    !Array.isArray(record.regions) ||
    record.regions.length === 0 ||
    record.regions.length > 3 ||
    hasInvalidItem(record.regions, (region) => !REGIONS.has(region)) ||
    new Set(record.regions).size !== record.regions.length
  ) {
    throw new TypeError(`${where}.regions is invalid`);
  }
  let recordSourceIds;
  if (record.sources !== undefined) {
    if (!Array.isArray(record.sources) || record.sources.length > MAX_SOURCES)
      throw new TypeError(`${where}.sources is invalid`);
    const sourceIds = [];
    for (let sourceIndex = 0; sourceIndex < record.sources.length; sourceIndex++) {
      const source = record.sources[sourceIndex];
      validateSource(source, `${where}.sources[${sourceIndex}]`);
      sourceIds.push(source.id);
    }
    if (new Set(sourceIds).size !== sourceIds.length) throw new TypeError(`${where}.sources has duplicate IDs`);
    recordSourceIds = new Set(sourceIds);
  }
  if (!Array.isArray(record.forms) || record.forms.length === 0 || record.forms.length > MAX_FORMS_PER_RECORD) {
    throw new TypeError(`${where}.forms is invalid`);
  }

  let formCount = 0;
  for (let formIndex = 0; formIndex < record.forms.length; formIndex++) {
    const form = record.forms[formIndex];
    const formWhere = `${where}.forms[${formIndex}]`;
    if (!isPlainObject(form)) throw new TypeError(`${formWhere} must be an object`);
    rejectUnknownKeys(form, FORM_KEYS, formWhere);
    if (!NONEMPTY(form.surface, MAX_WORD_LENGTH) || form.surface !== form.surface.normalize('NFC')) {
      throw new TypeError(`${formWhere}.surface must be bounded NFC text`);
    }
    if (form.evidenceState !== undefined && !ENUMS.evidenceState.has(form.evidenceState)) {
      throw new TypeError(`${formWhere}.evidenceState is invalid`);
    }
    if (form.sourceIds !== undefined) {
      if (
        !Array.isArray(form.sourceIds) ||
        form.sourceIds.length === 0 ||
        form.sourceIds.length > MAX_SOURCE_IDS ||
        hasInvalidItem(form.sourceIds, (id) => !NONEMPTY(id, 160)) ||
        new Set(form.sourceIds).size !== form.sourceIds.length
      ) {
        throw new TypeError(`${formWhere}.sourceIds is invalid`);
      }
      if (recordSourceIds && form.sourceIds.some((id) => !recordSourceIds.has(id))) {
        throw new TypeError(`${formWhere}.sourceIds must reference record.sources`);
      }
    }
    for (const field of FEATURE_KEYS) {
      if (form[field] !== undefined && !ENUMS[field].has(form[field]))
        throw new TypeError(`${formWhere}.${field} is invalid`);
    }
    formCount++;
  }
  return formCount;
}

function appendRecords(records, runtimeSource, bySurface, seenIds, totalFormCount) {
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    totalFormCount.value += validateRecord(record, index, runtimeSource);
    if (totalFormCount.value > MAX_FORMS) throw new RangeError(`At most ${MAX_FORMS} metadata forms are supported`);
    if (seenIds.has(record.id)) throw new TypeError(`Duplicate metadata record ID: ${record.id}`);
    seenIds.add(record.id);

    for (const form of record.forms) {
      const analysis = {
        lemma: record.lemma,
        pos: record.pos,
        regions: [...record.regions],
        status: record.status,
        surface: form.surface,
        recordId: record.id,
        runtimeSource,
      };
      if (record.confidence !== undefined) analysis.confidence = record.confidence;
      if (form.evidenceState !== undefined) analysis.evidenceState = form.evidenceState;
      if (form.sourceIds !== undefined) analysis.sourceIds = [...form.sourceIds];
      for (const field of FEATURE_KEYS) {
        if (form[field] !== undefined) analysis[field] = form[field];
      }
      if (!bySurface.has(form.surface)) bySurface.set(form.surface, []);
      bySurface.get(form.surface).push(analysis);
    }
  }
}

/** Build bounded, exact-surface metadata from reviewed seed and delta records. */
export function createMetadataLookup(seedRecords, deltaRecords = []) {
  if (!Array.isArray(seedRecords) || !Array.isArray(deltaRecords))
    throw new TypeError('Seed and delta records must be arrays');
  if (seedRecords.length + deltaRecords.length > MAX_RECORDS)
    throw new RangeError(`At most ${MAX_RECORDS} metadata records are supported`);

  const bySurface = new Map();
  const seenIds = new Set();
  const totalFormCount = { value: 0 };
  appendRecords(seedRecords, 'seed', bySurface, seenIds, totalFormCount);
  appendRecords(deltaRecords, 'delta', bySurface, seenIds, totalFormCount);

  return Object.freeze({
    metadata(words, { language = 'de-AT', fantasyEnabled = true } = {}) {
      if (typeof language !== 'string' || !Object.hasOwn(REGION_BY_LANGUAGE, language)) {
        throw new TypeError(`Unsupported metadata language: ${String(language)}`);
      }
      if (typeof fantasyEnabled !== 'boolean') throw new TypeError('fantasyEnabled must be boolean');
      if (
        !Array.isArray(words) ||
        words.length > MAX_WORDS ||
        hasInvalidItem(words, (word) => typeof word !== 'string' || word.length > MAX_WORD_LENGTH)
      ) {
        throw new TypeError(`Metadata requires at most ${MAX_WORDS} bounded string tokens`);
      }
      const region = REGION_BY_LANGUAGE[language];
      return words.map((word) => {
        const rows =
          region === null
            ? []
            : (bySurface.get(word.normalize('NFC')) ?? []).filter(
                (row) => row.regions.includes(region) && (fantasyEnabled || row.status !== 'genre-specific')
              );
        return {
          word,
          analyses: rows.slice(0, MAX_ANALYSES_PER_WORD).map((row) => ({
            ...row,
            regions: [...row.regions],
            ...(row.sourceIds === undefined ? {} : { sourceIds: [...row.sourceIds] }),
          })),
          unknown: rows.length === 0,
          ambiguous: rows.length > 1,
          truncated: rows.length > MAX_ANALYSES_PER_WORD,
        };
      });
    },
  });
}
