// W7-GrammatikEngine: Lexik-Provider (JS-Seite, Owner Paket C), vorbehaltlich C0. Browser- und nodefähig (keine Node-APIs).
// Lesende Lexiksicht über den WASM-Kern (orthos-grammar/core, CoreLexicon): Morphologie-Kandidaten je Wort mit
// Herkunft, Regionen, Merkmalen und Mehrdeutigkeit (parallel, nie erzwungen). Englisch erreicht den Kern nie (G4b).
// Projektwörter: withProjectWords() übergibt nur deklarierte Formen an den Kern (set_declared, F2-03; Welteinträge: Titel,
// forms, plural; Projekt- und persönliche Wörter: genau die Zeichenkette). Keine erfundene Flexion (anders als
// language-engine/project-forms.mjs). Der Kern hält nur einen Deklarationsstand: jede Sicht setzt ihren Stand vor der
// Analyse, wenn ein anderer aktiv ist.
// Merkmalsabbildung tagFeatures() spiegelt Rust lexical::features() (DATENVERTRAG §6.2); der Abgleich aller Tags
// des Wörterbuchs erfolgt im Paritätslauf. Komplexität je Analyse: ein WASM-Aufruf, O(Ergebnisgröße ≤ 8 Kandidaten).
import { ANALYSIS_FLAGS, PERSONAL_WORDS_LIMIT, REGION_CODE, decodeAnalysis } from './contract.mjs';
import {
  assertDeclaredBufferSize,
  collectDeclaredEntries,
  declaredBuffer,
  declaredCandidate,
  declaredKey,
  declaredRevision,
  DECLARED_KERNEL_ERRORS,
  DECLARED_LIMITS,
} from './declared.mjs';

export const LEXICAL_CONTRACT_VERSION = 1;
/** Grenzen (CORE_LIMITS des Kerns und CONTEXT-DATENVERTRAG §8/§11). Antwort an JS: höchstens 8 Kandidaten. */
export const LEXICAL_LIMITS = Object.freeze({
  wordUtf16: 80,
  candidatesPerWord: 64,
  candidatesReturned: 8,
  formsPerSynthesis: 16,
  personalWords: PERSONAL_WORDS_LIMIT.entries,
  personalWordUnits: PERSONAL_WORDS_LIMIT.unitsPerEntry,
});
/** Kandidatenflags (Rust lexical::candidate_flags). */
export const CANDIDATE_FLAGS = Object.freeze({ CAPITALISATION_AMBIGUOUS: 1, FROM_LOWERCASED: 2 });
/** Feste Größe des Wortpuffers im WASM-Speicher: höchstens 100 UTF-16-Einheiten (deklarierbare Länge) ≤ 400 Byte UTF-8. */
const WORD_BUFFER_BYTES = 512;
const INIT_ERRORS = Object.freeze({
  '-1': 'LEXICAL_DICTIONARY_INVALID',
  '-2': 'LEXICAL_SYNTH_INVALID',
  '-3': 'LEXICAL_REVIEWED_INVALID',
});
const FNV_BASIS = 0x811c9dc5;

const encoder = new TextEncoder();

/** FNV-1a 32 Bit (gleiche Funktion wie Rust lexical::fnv1a32; Kennung und Abgleich). */
export function fnv1a32(bytes, basis = FNV_BASIS) {
  let h = basis >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// ------------------------------------------------------------------ Merkmalsabbildung (DATENVERTRAG §6.2)
const CASE = new Map([
  ['NOM', 'nom'],
  ['GEN', 'gen'],
  ['DAT', 'dat'],
  ['AKK', 'acc'],
]);
const NUMBER = new Map([
  ['SIN', 'sing'],
  ['PLU', 'plur'],
]);
const GENDER = new Map([
  ['MAS', 'masc'],
  ['FEM', 'fem'],
  ['NEU', 'neut'],
]);
const DEGREE = new Map([
  ['GRU', 'pos'],
  ['KOM', 'cmp'],
  ['SUP', 'sup'],
]);
const INFLECTION = new Map([
  ['DEF', 'weak'],
  ['IND', 'mixed'],
  ['SOL', 'strong'],
]);
const PRON_TYPE = new Map([
  ['PER', 'prs'],
  ['REF', 'rfl'],
  ['POS', 'poss'],
  ['DEM', 'dem'],
  ['IND', 'ind'],
]);
const KON_POS = new Map([
  ['UNT', 'SCONJ'],
  ['NEB', 'CCONJ'],
  ['VGL', 'CCONJ'],
  ['PRI', 'PART'],
]);
const SIMPLE_POS = new Map([
  ['ADV', 'ADV'],
  ['ZAL', 'NUM'],
  ['INJ', 'INTJ'],
  ['ABK', 'X'],
]);

function setIf(target, key, value) {
  if (value !== undefined) target[key] = value;
}

function nominal(p, start, f) {
  setIf(f, 'case', CASE.get(p[start]));
  setIf(f, 'number', NUMBER.get(p[start + 1]));
  setIf(f, 'gender', GENDER.get(p[start + 2]));
}

function adjective(p, start, f) {
  if (p[start] === 'PRD') {
    f.predicative = 'yes';
    setIf(f, 'degree', DEGREE.get(p[start + 1]));
    return;
  }
  nominal(p, start, f);
  setIf(f, 'degree', DEGREE.get(p[start + 3]));
  setIf(f, 'inflection', INFLECTION.get(p[start + 4]));
}

function verb(p, f) {
  let pos = 'VERB';
  let i = 1;
  if (p[1] === 'AUX') {
    pos = 'AUX';
    i = 2;
  } else if (p[1] === 'MOD') {
    pos = 'MODAL';
    i = 2;
  }
  const head = p[i] ?? '';
  if (head === '1' || head === '2' || head === '3') {
    f.person = Number(head);
    setIf(f, 'number', NUMBER.get(p[i + 1]));
    const tmp = p[i + 2];
    if (tmp === 'PRÄ') {
      f.tense = 'pres';
      f.mood = 'ind';
    } else if (tmp === 'PRT') {
      f.tense = 'past';
      f.mood = 'ind';
    } else if (tmp === 'KJ1') f.mood = 'subj1';
    else if (tmp === 'KJ2') f.mood = 'subj2';
  } else if (head === 'IMP') {
    f.mood = 'imp';
    setIf(f, 'number', NUMBER.get(p[i + 1]));
  } else if (head === 'INF') f.verbForm = 'inf';
  else if (head === 'EIZ') f.verbForm = 'infzu';
  else if (head === 'PA1') f.verbForm = 'part1';
  else if (head === 'PA2') f.verbForm = 'part2';
  return pos;
}

function pronoun(p, f) {
  const typ = p[1] ?? '';
  const hasBeg = p.slice(5).includes('BEG');
  setIf(f, 'pronType', PRON_TYPE.get(typ));
  nominal(p, 2, f);
  if (typ === 'PER') {
    const found = p.slice(5).find((s) => s === '1' || s === '2' || s === '3');
    if (found !== undefined) f.person = Number(found);
  }
  return hasBeg ? 'DET' : 'PRON';
}

function preposition(p, f) {
  const cases = [];
  for (const part of p.slice(1)) {
    for (const sub of part.split('+')) {
      const c = CASE.get(sub);
      if (c !== undefined && !cases.includes(c)) cases.push(c);
    }
  }
  if (cases.length) f.governedCases = cases;
  return 'ADP';
}

/**
 * Merkmale und Wortart eines Originaltags (Spiegel von Rust lexical::features). Unbekannte Tags: pos null, keine Merkmale.
 * @returns {{ pos: string|null, features: object }}
 */
export function tagFeatures(tag) {
  const f = {};
  const p = String(tag).split(':');
  let pos = null;
  switch (p[0]) {
    case 'SUB':
      pos = 'NOUN';
      nominal(p, 1, f);
      break;
    case 'EIG':
      pos = 'PROPN';
      nominal(p, 1, f);
      break;
    case 'ADJ':
      pos = 'ADJ';
      adjective(p, 1, f);
      break;
    case 'PA1':
      pos = 'ADJ';
      f.verbForm = 'part1';
      adjective(p, 1, f);
      break;
    case 'PA2':
      pos = 'ADJ';
      f.verbForm = 'part2';
      adjective(p, 1, f);
      break;
    case 'ART': {
      pos = 'DET';
      if (p[1] === 'DEF') f.definite = 'def';
      else if (p[1] === 'IND') f.definite = 'ind';
      nominal(p, 2, f);
      break;
    }
    case 'PRO':
      pos = pronoun(p, f);
      break;
    case 'PRP':
      pos = preposition(p, f);
      break;
    case 'KON':
      pos = KON_POS.get(p[1]) ?? null;
      break;
    case 'VER':
      pos = verb(p, f);
      break;
    case 'ZUS':
      pos = 'PART';
      f.separable = 'yes';
      break;
    case 'NEG':
      pos = 'PART';
      f.polarity = 'neg';
      break;
    default:
      pos = SIMPLE_POS.get(p[0]) ?? null;
      break;
  }
  return { pos, features: f };
}

// ------------------------------------------------------------------ Seed/Delta-Zeilen (Tag-Ableitung wie german-syntax.mjs Z. 137-146)
const REVIEW_CASE = new Map([
  ['nominative', 'NOM'],
  ['genitive', 'GEN'],
  ['dative', 'DAT'],
  ['accusative', 'AKK'],
]);
const REVIEW_GENDER = new Map([
  ['masculine', 'MAS'],
  ['feminine', 'FEM'],
  ['neuter', 'NEU'],
]);
const REVIEW_PERSON = new Map([
  ['first', 1],
  ['second', 2],
  ['third', 3],
]);
const REVIEW_TENSE = new Map([
  ['present', 'PRÄ'],
  ['past', 'PRT'],
]);
const REGION_CODES = new Set(['DE', 'AT', 'CH']);

/**
 * Tag einer Seed/Delta-Form (wortgleich zur Ableitung in german-syntax.mjs). Ohne ableitbaren Tag: null.
 * Bekannte Abweichungen der Vorlage (u. a. Zeitform „preterite“ wird als PRÄ geführt) bleiben erhalten, damit der
 * Paritätsabgleich gilt; sie sind im Bericht als Befund aufgeführt.
 */
export function reviewedTag(record, form) {
  if (record.pos === 'noun' && form.number && form.case) {
    return `SUB:${REVIEW_CASE.get(form.case)}:${form.number === 'plural' ? 'PLU' : 'SIN'}:${REVIEW_GENDER.get(form.gender) ?? 'ALG'}`;
  }
  if (record.pos === 'verb' && form.person && form.number && form.tense) {
    return `VER:${REVIEW_PERSON.get(form.person)}:${form.number === 'plural' ? 'PLU' : 'SIN'}:${REVIEW_TENSE.get(form.tense) ?? 'PRÄ'}:REV`;
  }
  return null;
}

function assertField(value, label) {
  if (typeof value !== 'string' || /[\t\r\n]/u.test(value))
    throw new TypeError(`reviewed ${label}: Text ohne Tab/Zeilenumbruch erforderlich`);
  return value;
}

/**
 * Zeilen im Format surface TAB lemma TAB tag TAB status TAB regions LF (in Reihenfolge der Vorlage).
 * @returns {string}
 */
export function buildReviewedRows(reviewedRecords = []) {
  const lines = [];
  for (const record of reviewedRecords) {
    for (const form of record?.forms ?? []) {
      const tag = reviewedTag(record, form);
      if (!tag) continue;
      const surface = assertField(form.surface, 'surface');
      if (!surface) throw new TypeError('reviewed surface: leer');
      const regions = record.regions ?? [];
      for (const code of regions) if (!REGION_CODES.has(code)) throw new TypeError(`reviewed region: ${String(code)}`);
      lines.push(
        `${surface}\t${assertField(record.lemma, 'lemma')}\t${tag}\t${assertField(record.status ?? '', 'status')}\t${regions.join(',')}`
      );
    }
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}

function regionsObject(mask) {
  const out = {};
  if (mask & 1) out['de-DE'] = 'ok';
  if (mask & 2) out['de-AT'] = 'ok';
  if (mask & 4) out['de-CH'] = 'ok';
  return out;
}

/** Dekodiert eine Kandidatenbeschreibung aus dem Kern zur öffentlichen Form. */
function toCandidate(raw) {
  const { pos, features } = tagFeatures(raw.tagRaw);
  return {
    lemma: raw.lemma,
    tagRaw: raw.tagRaw,
    pos,
    features,
    source: raw.source,
    regions: regionsObject(raw.regions),
    flags: raw.flags,
  };
}

/** Sprache → Regionscode (Englisch ausgenommen). */
function regionOf(language) {
  const code = REGION_CODE[language];
  if (code === undefined) throw new TypeError(`unsupported language: ${String(language)}`);
  return code;
}

// ------------------------------------------------------------------ Provider
/**
 * Lädt den WASM-Kern und die Lexik (einmal je Hintergrundprozess). Fehler: Error mit code
 * LEXICAL_DICTIONARY_INVALID / LEXICAL_SYNTH_INVALID / LEXICAL_REVIEWED_INVALID.
 * @returns {Promise<object>} Provider mit analyzeWord, withProjectWords, memory, revision.
 */
export async function createLexicalProvider({ wasmBytes, dictBytes, synthBytes, reviewedRecords = [] } = {}) {
  if (!(dictBytes instanceof Uint8Array) || !(synthBytes instanceof Uint8Array))
    throw new TypeError('dictBytes und synthBytes: Uint8Array');
  if (!Array.isArray(reviewedRecords)) throw new TypeError('reviewedRecords: Array');
  const wasm = wasmBytes instanceof Uint8Array ? wasmBytes : new Uint8Array(wasmBytes);
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const ex = instance.exports;
  const rowsText = buildReviewedRows(reviewedRecords);
  const reviewedBytes = encoder.encode(rowsText);
  const rowCount = rowsText ? rowsText.split('\n').length - 1 : 0;

  const put = (bytes) => {
    const ptr = ex.alloc(bytes.length);
    new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
    return ptr;
  };
  const code = ex.init(
    put(dictBytes),
    dictBytes.length,
    put(synthBytes),
    synthBytes.length,
    put(reviewedBytes),
    reviewedBytes.length
  );
  if (code !== 0) {
    const err = new Error(`lexical init failed (${code})`);
    err.code = INIT_ERRORS[String(code)] ?? 'LEXICAL_INIT_FAILED';
    err.kernelCode = code;
    throw err;
  }
  const wordPtr = ex.alloc(WORD_BUFFER_BYTES);
  const revision = `w7-lexical-1|${fnv1a32(dictBytes).toString(16).padStart(8, '0')}|${fnv1a32(synthBytes).toString(16).padStart(8, '0')}|${fnv1a32(reviewedBytes).toString(16).padStart(8, '0')}`;

  // Deklarationsstand des Kerns (M2-C2). Der Kern hält genau einen Stand; "bound" ist der Stand, den er gerade hält.
  const NO_DECLARATIONS = Object.freeze({ buffer: new Uint8Array(0), index: null });
  let bound = NO_DECLARATIONS;

  function bindDeclared(decl) {
    if (bound === decl) return;
    if (typeof ex.set_declared !== 'function') {
      if (decl.buffer.length === 0) {
        bound = decl;
        return;
      }
      const err = new Error('WASM-Kern ohne set_declared');
      err.code = 'DECLARED_NOT_SUPPORTED';
      throw err;
    }
    const ptr = decl.buffer.length > 0 ? put(decl.buffer) : 0;
    const status = ex.set_declared(ptr, decl.buffer.length);
    if (status !== 0) {
      const err = new Error(`declared kernel error ${status}`);
      err.code = DECLARED_KERNEL_ERRORS[String(status)] ?? 'DECLARED_INVALID';
      err.kernelCode = status;
      throw err;
    }
    bound = decl;
  }

  function kernelAnalyze(word, sentenceInitial, region) {
    const bytes = encoder.encode(word);
    new Uint8Array(ex.memory.buffer, wordPtr, bytes.length).set(bytes);
    const n = ex.analyze_word(wordPtr, bytes.length, sentenceInitial ? 1 : 0, region);
    if (n < 0) throw new Error(`lexical kernel error ${n}`);
    const out = new Uint8Array(ex.memory.buffer, ex.result_ptr(), ex.result_len()).slice();
    return decodeAnalysis(out);
  }

  /** Analyse eines Wortes unter dem Deklarationsstand decl (Projektwort-Sicht) oder ohne Deklarationen. */
  function analyzeWithDeclarations(word, { sentenceInitial = false, language = 'de-AT' } = {}, decl = NO_DECLARATIONS) {
    if (typeof word !== 'string') throw new TypeError('word: string');
    const lang = String(language);
    if (lang.startsWith('en')) return { status: 'unsupported', flags: 0, candidates: [] };
    const region = regionOf(lang);
    if (word.length > DECLARED_LIMITS.entryUtf16) {
      return { status: 'ok', flags: ANALYSIS_FLAGS.TOO_LONG | ANALYSIS_FLAGS.UNKNOWN_WORD, candidates: [] };
    }
    bindDeclared(decl);
    const raw = kernelAnalyze(word, Boolean(sentenceInitial), region);
    if (raw.flags & ANALYSIS_FLAGS.DECLARED) {
      const hit = decl.index?.get(declaredKey(word));
      return { status: 'ok', flags: raw.flags, candidates: hit ? [declaredCandidate(hit)] : [] };
    }
    return { status: 'ok', flags: raw.flags, candidates: raw.candidates.map(toCandidate) };
  }

  function memory() {
    return Object.freeze({
      wasmMemoryBytes: ex.memory.buffer.byteLength,
      dictBytes: dictBytes.length,
      synthBytes: synthBytes.length,
      reviewedBytes: reviewedBytes.length,
      reviewedRows: rowCount,
    });
  }

  return Object.freeze({
    revision,
    analyzeWord: (word, options) => analyzeWithDeclarations(word, options, NO_DECLARATIONS),
    memory,
    withProjectWords: (input) =>
      withProjectWords({ revision, memory, analyze: analyzeWithDeclarations, bind: bindDeclared }, input),
  });
}

// ------------------------------------------------------------------ Projektwörter (nur deklarierte Formen)
/**
 * Projektwort-Sicht über einem Provider. Deklarierte Formen liefern genau einen Kandidaten mit Flag DECLARED (Quelle und
 * Lemma aus der Deklarationsmenge: world-entry > project-word > personal-word; bei Gleichstand die erste Angabe).
 * Der Kern entscheidet das Flag (set_declared, analysis_flags::DECLARED); alle anderen Wörter gehen an die Lexik.
 * Persönliche Wörter: höchstens 20.000 Einträge à 100 UTF-16-Einheiten, sonst Fehler PERSONAL_WORDS_LIMIT.
 * Übergibt den Stand an den Kern; schlägt das fehl (Fehler mit code), bleibt der bisherige Stand aktiv.
 */
export function withProjectWords(base, { world = [], projectWords = [], personalWords = [] } = {}) {
  if (!Array.isArray(world) || !Array.isArray(projectWords) || !Array.isArray(personalWords))
    throw new TypeError('world, projectWords, personalWords: Array');
  if (personalWords.length > LEXICAL_LIMITS.personalWords) {
    const err = new RangeError('PERSONAL_WORDS_LIMIT');
    err.code = 'PERSONAL_WORDS_LIMIT';
    throw err;
  }
  for (const word of personalWords) {
    if (typeof word !== 'string') throw new TypeError('personalWords: Text');
    if (word.length > LEXICAL_LIMITS.personalWordUnits) {
      const err = new RangeError('PERSONAL_WORDS_LIMIT');
      err.code = 'PERSONAL_WORDS_LIMIT';
      throw err;
    }
  }
  for (const word of projectWords) {
    if (typeof word !== 'string') throw new TypeError('projectWords: Text');
  }
  const entries = collectDeclaredEntries({ world, projectWords, personalWords });
  const buffer = assertDeclaredBufferSize(declaredBuffer(entries));
  const decl = Object.freeze({
    buffer,
    index: new Map(entries.map((entry) => [entry.key, entry])),
    count: entries.length,
  });
  base.bind(decl);
  return Object.freeze({
    revision: `${base.revision}|declared:${entries.length}|${declaredRevision(entries)}`,
    declaredCount: entries.length,
    memory: base.memory,
    analyzeWord: (word, options = {}) => base.analyze(word, options, decl),
  });
}
