// Draftbound Orthos: German spelling engine core (PURE: no fs, no Node-only APIs; the caller supplies the bytes).
//
// analyze(word, region) follows the engine steps of agents/K-ENGINE-CORE-INSTRUCTIONS.md, with the Hunspell corrections of
// the engine correction round (agents/F-ENGINE-FIX-INSTRUCTIONS.md):
//   0 input guard and NFC, 1 capitalisation class, 2 candidate spellings, 3 exact lookup (a FORBIDDEN spelling stops the
//   analysis; a FORBIDDEN case variant only blocks itself; an ALL-CAPS word whose INITCAP form is FORBIDDEN stops unless a
//   sharp-s variant is valid), 3b ALL-CAPS input: upper-case homonyms of mixed-case dictionary forms, 4 compound split,
//   5 status of a valid result, 6 hyphen breaks (and the trailing period), 7 invalid classification, 8 apostrophes.
// Capital sharp s (Amtliches Regelwerk 2024 § 25 E3, DE and AT; CH has no ß forms): an ALL-CAPS word may contain the
// capital letter U+1E9E ("STRAẞE"), an ALL-CAPS word with the lower-case ß is invalid in every region
// (CAPS_LOWER_SHARP_S_HIT), and U+1E9E outside an ALL-CAPS word is invalid (see matchCandidates).
// Apostrophes (step 8): "<Name>’sch<ending>" is valid when the name is a valid capitalised word (see nameAdjectiveMatch); every other form with an
// apostrophe is judged by the dictionary alone. Such a result has status 'compound' and via 'name-adjective'.
// Hyphen rules (step 6): a break character p is usable when it is not the first or last unit and neither neighbour is the
// same break character; both sides are analysed fully (recursively, at most MAX_HYPHEN_DEPTH nested splits). A part made
// only of ASCII digits is valid ("8-mal"). Hyphen results get status 'compound' and via 'hyphen'.
// OT3 S1 (Regelwerk 2024 § 40 (2): Zusammensetzungen mit Abkürzungen): the first part of a hyphen word may be an abbreviation in capital letters (2 to 5
// letters, digits allowed: CEE, OK, MP3) when the rest, which must begin with a capital letter, is valid ("CEE-Kabel", "OK-Zeichen"). The abbreviation is
// not looked up; lower case ("abc-Kabel"), a single letter and an invalid rest stay invalid.
// Dot ("." as break character and trailing period) is active only when the artifact meta lists "." in breakChars.
// Primary-region verdict (W6-R): verdict(word, primary) and verdictMany(words, primary) return 'ok' | 'info' | 'error' with
// the valid regions; 'info' is a soft hint for a word valid only in another region; see verdictNormalized for the rules.
// A-R1 (W6-Nacharbeit-2): meta.rareNeighbourHints ({ schemaVersion: 1, entries: [[form, preferred, regionMask], ...] },
// regionMask bit 0 DE, 1 AT, 2 CH) adds an advisory 'info' reason 'rare-word' for a word that is valid in the primary
// region but has a more usual neighbour there (see rareHintFor). It never changes ok/error of a word.
// check, analyze and checkMany are unchanged.

import { createDafsa, SEP_UNIT } from './dafsa.mjs';
import {
  REGIONS,
  regionIndex,
  has,
  isOfficial,
  isMorphology,
  validForm,
  STANDALONE,
  BEGIN,
  MIDDLE,
  END,
  FORBIDDEN,
  INFLECTED,
  HISTORICAL,
  KNOWN_MISSPELLING,
  REVIEWED,
} from './payload.mjs';
import { caseClass, candidatesFor, isNfcStable, sharpVariants, ALLCAP, NOCAP, HUHCAP } from './casing.mjs';
import {
  compoundAnalyze,
  compoundSplit,
  fugenVarianten,
  refusedFirstParts,
  tippNachbarn,
  TIPP_NACHBAR_RANG,
} from './compound.mjs';
import { isNumeral, numeralRegions } from './numerals.mjs';
import { createSuggester } from './suggest.mjs';
import { orderCorrections } from './suggestion-order.mjs';
import { gl7bAusnahme } from './gl7b-ausnahmen.mjs';
// W7 GL-7c: Kürzel mit Punkt, Straßen-Stämme und die Fugen-s-Pflicht nach „Bahnhof“ (gl7c-regeln.mjs).
import {
  kuerzelBasis,
  lowerCaseAbbreviationOf,
  strasseStammOf,
  fugenSVerletzt,
  KUERZEL_MIT_PUNKT,
  STRASSE_STAMM,
} from './gl7c-regeln.mjs';
import { parseNameAdjective } from './name-adjective.mjs';

const MAX_WORD_UNITS = 100;
const CACHE_LIMIT = 50000;
// W6-Nacharbeit R3: the analyze result cache holds fewer entries (a miss there costs a core-cache hit and a little object
// building). The core cache (the expensive lookup with compounds) and the verdict cache (the editor path, verdictMany)
// keep CACHE_LIMIT: with 20,000 the editor path was slower than W6 on a text with 25,000 distinct words.
const RESULT_CACHE_LIMIT = 20000;
const MAX_HYPHEN_DEPTH = 10;
const HYPHEN_STEP_BUDGET = 1000000;
const HOMONYM_STEP_BUDGET = 20000;
const SOURCE_ORDER = ['frami', 'morphology', 'official', 'reviewed', 'project'];
const FRAMI_BASES = [STANDALONE, BEGIN, MIDDLE, END, INFLECTED];
const REGION_COUNT = REGIONS.length;
const DOT = 46;
const HYPHEN = 45;
const SHARP_S_UNIT = 0xdf;
const SHARP_S = 'ß';
const CAPITAL_SHARP_S = 'ẞ';
// F7b R1: suggestLastStats() of a call that needed no suggester work (same fields as suggest.mjs lastCallStats).
const NO_WORK_STATS = Object.freeze({ budgetHit: false, isValidCalls: 0, walkNodes: 0 });

const UNCHECKED_RESULTS = REGIONS.map((code) =>
  Object.freeze({
    valid: false,
    status: 'unchecked',
    form: null,
    via: null,
    region: code,
    sources: Object.freeze([]),
  })
);

// Core result of a word that a FORBIDDEN form blocks: the whole analysis stops (no split, no other candidate).
const FORBIDDEN_HIT = Object.freeze({ forbidden: true });

// W6-N2 project overlay: an accepted project form (a DAFSA miss) is valid in every region (the STANDALONE bits of
// payload.mjs) and reports the source 'project'. A project BEGIN part is a compound part with the BEGIN bit (compound.mjs).
const PROJECT_EXACT_BITS = 0b111;
const PROJECT_SOURCES = Object.freeze(['project']);

// INTENTIONAL_REJECTION (deviates from Hunspell, which accepts "STRAßE", and from the F-round compatibility choice):
// Amtliches Regelwerk 2024 § 25 E3 allows "STRAẞE" (capital sharp s) and "STRASSE" for capitals, never the lower-case ß
// inside capitals. An ALL-CAPS word with the lower-case ß is therefore misspelled in every region, before any lookup,
// and it is a stop like FORBIDDEN_HIT (no split, no hyphen parts, no other candidate). Via label: 'caps-lower-sharp-s'.
const CAPS_LOWER_SHARP_S_HIT = Object.freeze({ capsLowerSharpS: true });

// § 25 E3: a match of an ALL-CAPS word that contains the capital sharp s is labelled 'capital-sharp-s' (its form is the
// lower-case or init-cap spelling with ß, e.g. "STRAẞE" -> "Straße"). The exact spelling keeps 'exact'.
function capitalLabel(word, via) {
  return via !== 'exact' && word.includes(CAPITAL_SHARP_S) ? 'capital-sharp-s' : via;
}

// Upper-case form of one code unit (labels of the DAFSA are code units). 'ß' -> 'SS'.
const upperUnitCache = new Map();
function upperOfUnit(code) {
  let upper = upperUnitCache.get(code);
  if (upper === undefined) {
    upper = String.fromCharCode(code).toUpperCase();
    upperUnitCache.set(code, upper);
  }
  return upper;
}

// CLOCK cache (W6-Nacharbeit R3; replaces the two-generation cache of W6-P, which replaced the doubly linked LRU of W5).
// The two-generation cache held only limit/2 to limit entries, so a working set between the two (a novel with 30,000
// distinct words) was evicted again and again. CLOCK keeps up to limit entries: a hit is one Map lookup plus setting a
// bit; when full, the hand clears set bits until it finds an entry without one and replaces it (second chance). New
// entries start without the bit, so a one-time sweep over many words evicts its own entries first. The slot arrays grow
// with use (no allocation of limit slots up front: project overlay sessions create their own caches). Cached values are
// pure functions of their keys, so the eviction policy cannot change any result.
function createClockCache(limit) {
  const capacity = Math.max(1, limit);
  const index = new Map(); // key -> slot
  const keys = [];
  const values = [];
  const used = [];
  let hand = 0;
  return {
    get(key) {
      const slot = index.get(key);
      if (slot === undefined) return undefined;
      used[slot] = 1;
      return values[slot];
    },
    set(key, value) {
      const existing = index.get(key);
      if (existing !== undefined) {
        values[existing] = value;
        used[existing] = 1;
        return;
      }
      let slot;
      if (keys.length < capacity) {
        slot = keys.length;
        keys.push(key);
        values.push(value);
        used.push(0);
      } else {
        while (used[hand] === 1) {
          used[hand] = 0;
          hand = hand + 1 === capacity ? 0 : hand + 1;
        }
        slot = hand;
        hand = hand + 1 === capacity ? 0 : hand + 1;
        index.delete(keys[slot]);
        keys[slot] = key;
        values[slot] = value;
        used[slot] = 0;
      }
      index.set(key, slot);
    },
  };
}

// Morphology imports (MORPHOLOGY bit) set STANDALONE and INFLECTED like frami does, and they never set compound roles.
// So a form with the MORPHOLOGY bit is reported as 'frami' only when it also carries a compound role of frami.
// Known limit: a frami form that a morphology import extends to a further region is reported as 'morphology' only.
function sourcesOf(payload, r) {
  const out = [];
  const morphology = isMorphology(payload);
  const frami =
    FRAMI_BASES.some((base) => has(payload, base, r)) &&
    (!morphology || [BEGIN, MIDDLE, END].some((base) => has(payload, base, r)));
  if (frami) out.push('frami');
  if (morphology) out.push('morphology');
  if (isOfficial(payload)) out.push('official');
  if (has(payload, REVIEWED, r)) out.push('reviewed');
  return out;
}

function unionSources(lists) {
  const seen = new Set();
  for (const list of lists) for (const s of list) seen.add(s);
  return SOURCE_ORDER.filter((s) => seen.has(s));
}

// Region lookup for the public calls: the common codes without the string handling of regionIndex.
const REGION_FAST = new Map([
  ['DE', 0],
  ['AT', 1],
  ['CH', 2],
  ['de-DE', 0],
  ['de-AT', 1],
  ['de-CH', 2],
]);
function regionOf(region) {
  const r = REGION_FAST.get(region);
  return r !== undefined ? r : regionIndex(region);
}

// True when a code unit after the first one is an upper-case letter ("DVDs", "IfSG"; not "Meutererin").
function hasUpperAfterFirst(text) {
  for (let i = 1; i < text.length; i++) {
    const ch = text[i];
    if (ch !== ch.toLowerCase()) return true;
  }
  return false;
}

// OT3 S1: an abbreviation in capital letters: 2 to 5 letters and at most 3 digits, a letter first ("CEE", "OK", "MP3", "UV").
const ABBREVIATION_HEAD = /^\p{Lu}[\p{Lu}\d]*$/u;
function isCapitalAbbreviation(text) {
  if (text.length < 2 || text.length > 8 || !ABBREVIATION_HEAD.test(text)) return false;
  const letters = text.replace(/\d/g, '').length;
  return letters >= 2 && letters <= 5;
}

// A part made only of ASCII digits ("8" in "8-mal").
function isDigits(text) {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

function abortError(what = 'checkMany') {
  const error = new Error(`Draftbound Orthos: ${what} aborted`);
  error.name = 'AbortError';
  return error;
}

// Verdict helpers (primary-region mode). A word with sharp s has a ss spelling: ß -> ss, capital sharp s -> SS.
const CHAR_SHARP = /[ßẞ]/u;
const UNCHECKED_VERDICT = Object.freeze({ verdict: 'ok', validRegions: Object.freeze([]), reason: 'unchecked' });
function ssFormOf(word) {
  if (!CHAR_SHARP.test(word)) return null;
  return word.replaceAll(CAPITAL_SHARP_S, 'SS').replaceAll(SHARP_S, 'ss');
}
function sharpCount(text) {
  let count = 0;
  for (const ch of text) if (ch === SHARP_S) count += 1;
  return count;
}
// ss -> ß variants of a lower-case-ss word, the most sharp s first (the all-replaced spelling comes first).
function sharpFormsOf(word) {
  return sharpVariants(word).sort((a, b) => sharpCount(b) - sharpCount(a));
}
function normalizeLinkers(list) {
  if (list === null || list === undefined) return Object.freeze([]);
  if (!Array.isArray(list))
    throw new TypeError('createOrthos: regionalLinkers must be an array of { stem, linkingForm }');
  return Object.freeze(
    list.map((entry) => {
      if (
        !entry ||
        typeof entry.stem !== 'string' ||
        typeof entry.linkingForm !== 'string' ||
        !entry.stem ||
        !entry.linkingForm
      ) {
        throw new TypeError('createOrthos: regionalLinkers entries need a non-empty stem and linkingForm');
      }
      // regions (optional, W6-RS): where the linking form is the usual one; the suggester orders regional twins by it.
      const regions = Array.isArray(entry.regions)
        ? Object.freeze(entry.regions.filter((code) => REGIONS.includes(code)))
        : null;
      return Object.freeze({
        stem: entry.stem.normalize('NFC'),
        linkingForm: entry.linkingForm.normalize('NFC'),
        regions,
      });
    })
  );
}

function readPayloads(bytes) {
  if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]') {
    throw new TypeError('createOrthos: payloadBytes must be a Uint8Array');
  }
  if (bytes.byteLength % 4 !== 0) throw new RangeError('createOrthos: payloadBytes length is not a multiple of 4');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const table = new Uint32Array(bytes.byteLength / 4);
  for (let i = 0; i < table.length; i++) table[i] = view.getUint32(i * 4, true);
  return table;
}

// Rank table (W6-F, optional): one uint8 per value index, parallel to the payload table. Missing = all ranks 0.
function readRanks(bytes, count) {
  if (bytes === null || bytes === undefined) return new Uint8Array(count);
  if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]') {
    throw new TypeError('createOrthos: rankBytes must be a Uint8Array');
  }
  if (bytes.byteLength !== count) {
    throw new RangeError(`createOrthos: rankBytes has ${bytes.byteLength} entries, the payload table has ${count}`);
  }
  return bytes;
}

function readMeta(meta) {
  const compoundMin = meta.compoundMin ?? 2;
  const maxParts = meta.maxCompoundParts ?? 12;
  const breakChars = meta.breakChars ?? ['-'];
  if (!Number.isInteger(compoundMin) || compoundMin < 1)
    throw new RangeError('createOrthos: compoundMin must be an integer >= 1');
  if (!Number.isInteger(maxParts) || maxParts < 2)
    throw new RangeError('createOrthos: maxCompoundParts must be an integer >= 2');
  const breakCodes = new Set();
  for (const ch of breakChars) {
    if (typeof ch !== 'string' || ch.length !== 1)
      throw new RangeError('createOrthos: breakChars must be single characters');
    breakCodes.add(ch.charCodeAt(0));
  }
  return {
    compoundMin,
    maxParts,
    breakCodes,
    checkSharps: meta.checkSharps !== false,
    revision: meta.artifactVersion ?? null,
  };
}

/**
 * Draftbound Orthos (German). Pure: pass the artifact bytes and the parsed meta object.
 * @param {{ dafsaBytes: Uint8Array, payloadBytes: Uint8Array, rankBytes?: Uint8Array, meta?: object, regionalLinkers?: Array<{stem: string, linkingForm: string}> }} input
 *   rankBytes (optional, W6-F): one uint8 rank class per payload table entry; missing = every rank 0.
 *   regionalLinkers (optional, W6-R): linking-s pairs such as { stem: "Fabrik", linkingForm: "Fabriks" }, used only to name
 *   a preferred spelling. The default pairs and restrictions on productive compounds come from the artifact metadata.
 */
// W6-P: an already created reader of the same bytes (createDafsa(dafsaBytes)) may be passed as `dafsa`; the loader does
// this so that the automaton is validated once. createDafsa is a pure function of its bytes, so the engine is the same.
// RV (W6.3): regional vocabulary table, meta.regionalEquivalents (compact copy of tools/speller/data/regional-equivalents.json).
// entries[i] = { id, forms: { AT, DE, CH } (usual lemmas per region), inflect, std: { lemma: { slot: [forms] } }, regional: [{ form, lemma, slot }] }.
// A lemma or an inflected form (regional[]) is a vocabulary hint in primary region P when it is not usual in P (not in
// forms[P]) and is usual in another region. The preferred form is forms[P][0], or for an inflected form the form of that
// lemma in the same slot (std), falling back to the lemma.
function buildVocabulary(table) {
  if (table === null || typeof table !== 'object' || !Array.isArray(table.entries)) return null;
  const lemmas = new Map();
  const forms = new Map();
  const entries = table.entries.map((entry, i) => {
    const lists = { AT: entry.forms?.AT ?? [], DE: entry.forms?.DE ?? [], CH: entry.forms?.CH ?? [] };
    for (const region of REGIONS)
      for (const lemma of lists[region]) {
        if (!lemmas.has(lemma)) lemmas.set(lemma, []);
        lemmas.get(lemma).push(i);
      }
    for (const row of entry.regional ?? []) {
      if (!forms.has(row.form)) forms.set(row.form, []);
      forms.get(row.form).push({ i, lemma: row.lemma, slot: row.slot });
    }
    return { lists, std: entry.std ?? {} };
  });
  return { entries, lemmas, forms };
}

// A-R1 (W6-Nacharbeit-2): advisory rare-neighbour hints, meta.rareNeighbourHints = { schemaVersion: 1, entries: [[form,
// preferred, regionMask], ...] }; regionMask bit 0 DE, 1 AT, 2 CH. The whole value is ignored (null, no hints) unless it has
// schemaVersion 1 and an entries array. Inside it, every entry is checked strictly and a malformed entry is skipped: a
// two-element row, a non-string, a mask outside 1..7, a word that is not letters (with ' ’ or - between them), form equal
// to preferred, or a duplicate form (the first entry wins). Keys and values are NFC. Never throws.
const RARE_WORD = /^[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*$/u;
function readRareHints(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value.schemaVersion !== 1 || !Array.isArray(value.entries)) return null;
    const hints = new Map();
    for (const row of value.entries) {
      if (!Array.isArray(row) || row.length !== 3) continue;
      const [form, preferred, mask] = row;
      if (typeof form !== 'string' || typeof preferred !== 'string') continue;
      if (!Number.isInteger(mask) || mask < 1 || mask > 7) continue;
      const key = form.normalize('NFC');
      const target = preferred.normalize('NFC');
      if (!RARE_WORD.test(key) || !RARE_WORD.test(target) || key === target) continue;
      if (key.length > MAX_WORD_UNITS || target.length > MAX_WORD_UNITS) continue;
      if (!hints.has(key)) hints.set(key, { preferred: target, mask });
    }
    return hints.size > 0 ? hints : null;
  } catch {
    return null;
  }
}
function firstCodePoint(text) {
  return String.fromCodePoint(text.codePointAt(0));
}
// Sentence-initial capital: first letter upper case, the rest lower case ("Gemannt"). Used only for the hint lookup.
function isInitialCapital(word) {
  const first = firstCodePoint(word);
  const rest = word.slice(first.length);
  return first !== first.toLowerCase() && rest === rest.toLowerCase();
}
function lowerFirst(word) {
  const first = firstCodePoint(word);
  return first.toLowerCase() + word.slice(first.length);
}
function upperFirst(word) {
  const first = firstCodePoint(word);
  return first.toUpperCase() + word.slice(first.length);
}

export function createOrthos({
  dafsaBytes,
  payloadBytes,
  rankBytes = null,
  meta = {},
  regionalLinkers = null,
  dafsa: readyDafsa = null,
} = {}) {
  const dafsa = readyDafsa ?? createDafsa(dafsaBytes);
  const payloads = readPayloads(payloadBytes);
  const ranks = readRanks(rankBytes, payloads.length);
  // FEHLALARM-RK24N: part-of-speech readings of a word (tags of the morphology), set by the German adapter with setPartOfSpeech. The compound analysis
  // reads it through this holder, so the sessions that copy `options` see later changes. Without it the variant spellings of compound.mjs are off.
  const partOfSpeech = { tagsOf: null };
  const embeddedLinkers = normalizeLinkers(meta?.regionalLinkers);
  const linkers = regionalLinkers == null ? embeddedLinkers : normalizeLinkers(regionalLinkers);
  const options = {
    ...readMeta(meta ?? {}),
    tagsOf: (word) => partOfSpeech.tagsOf?.(word) ?? null,
    // A generic linking suffix must not reintroduce a reviewed regional form outside its regions.
    // Explicit dictionary compounds and alternative dictionary-backed splits retain precedence.
    excludedProductiveLinkers: REGIONS.map(
      (region) =>
        new Set(
          embeddedLinkers
            .filter((entry) => entry.regions?.length && !entry.regions.includes(region))
            .map((entry) => entry.linkingForm.toLowerCase())
        )
    ),
  };
  // RV (W6.3): regional vocabulary table; null without meta.regionalEquivalents (then no vocabulary hint at all).
  const vocabulary = buildVocabulary(meta?.regionalEquivalents ?? null);
  // A-R1: advisory rare-neighbour hints; null when the artifact meta has none or the value is malformed (then no hint).
  const rareHints = readRareHints(meta?.rareNeighbourHints);
  // CHECKSHARPS applies to DE and AT only (never CH).
  const sharpOn = REGIONS.map((_, r) => options.checkSharps && r !== 2);
  const caches = REGIONS.map(() => ({
    analyze: createClockCache(RESULT_CACHE_LIMIT),
    core: createClockCache(CACHE_LIMIT),
    verdict: createClockCache(CACHE_LIMIT),
  }));

  // W6-N2: one session per project overlay object (its own cache set, its project forms and BEGIN parts). The default
  // session is null: then every lookup is the unchanged code path. Sessions are set only for the duration of one
  // synchronous public call (withOverlay), so no state leaks between calls or projects.
  let session = null;
  const sessions = new WeakMap();
  // W7 6b: suggestions are judged without the locker stage of compound.mjs, with their own cache set (derived from the
  // active session, if any), so the candidates of a typo are not changed by compounds only the check accepts.
  const strictSessions = new WeakMap();
  const STRICT_ROOT = {};
  function strictSessionOf(previous) {
    const key = previous ?? STRICT_ROOT;
    let value = strictSessions.get(key);
    if (value === undefined) {
      value = {
        exact: previous ? previous.exact : new Set(),
        options: { ...(previous ? previous.options : options), noLocker: true, noAlt: true },
        caches: REGIONS.map(() => ({
          analyze: createClockCache(RESULT_CACHE_LIMIT),
          core: createClockCache(CACHE_LIMIT),
          verdict: createClockCache(CACHE_LIMIT),
        })),
      };
      strictSessions.set(key, value);
    }
    return value;
  }
  const cachesNow = () => (session === null ? caches : session.caches);
  const optionsNow = () => (session === null ? options : session.options);
  function sessionFor(overlay) {
    let value = sessions.get(overlay);
    if (value === undefined) {
      value = {
        exact: overlay.exact instanceof Set ? overlay.exact : new Set(),
        options: { ...options, overlayBegin: overlay.begin instanceof Set ? overlay.begin : new Set() },
        caches: REGIONS.map(() => ({
          analyze: createClockCache(RESULT_CACHE_LIMIT),
          core: createClockCache(CACHE_LIMIT),
          verdict: createClockCache(CACHE_LIMIT),
        })),
      };
      sessions.set(overlay, value);
    }
    return value;
  }
  function withOverlay(callOptions, run) {
    const overlay = callOptions?.overlay;
    if (overlay === undefined || overlay === null || typeof overlay !== 'object') return run();
    const previous = session;
    session = sessionFor(overlay);
    try {
      return run();
    } finally {
      session = previous;
    }
  }
  // W7 6b: a compound of the linker or locker stage is not accepted when a one-edit neighbour (sharp s, first-letter case
  // included) is a frequent valid word of the region: "vieleicht" is a typo of "vielleicht", not a compound.
  function frequentNeighbour(word, r) {
    for (const variant of tippNachbarn(word)) {
      const value = dafsa.lookup(variant);
      if (value < 0) continue;
      const payload = payloads[value];
      if (payload === undefined || !validForm(payload, r, variant)) continue;
      if (rankOf(variant) >= TIPP_NACHBAR_RANG) return true;
    }
    // The sharp-s spelling of a word with "ss" is a neighbour when it is a compound of the first stage ("Großmeister").
    const sharp = word.includes('ss') ? word.replaceAll('ss', 'ß') : null;
    if (sharp !== null && compoundAnalyze(dafsa, payloads, sharp, r, optionsNow()) !== null) return true;
    return false;
  }
  // The compound analysis of a spelling (compound.mjs) with the neighbour rule for the linker and locker stages.
  function compoundFor(form, r) {
    const split = compoundAnalyze(dafsa, payloads, form, r, optionsNow());
    if (split === null) return null;
    if (split.modus === 'erst') return split;
    // A word made only of number words is a number-word question (numerals.mjs), not a compound: "zweizwanzig" is malformed.
    if (split.parts.every((part) => numeralRegions(part.form) !== 0)) return null;
    return frequentNeighbour(form, r) ? null : split;
  }
  // The corrections of a linking error of `word` (normal check, not the suggestion session). The word formation rules of compound.mjs do not build
  // the split of a wrong word, so the split is taken without them and the rules then name the missing linking element.
  // A word whose first part the rules refuse ("Diesertisch") is corrected to its two words instead, when both are valid ("Dieser Tisch").
  function fugenVorschlaege(word, region) {
    const r = regionOf(region);
    const current = optionsNow();
    const split = compoundAnalyze(dafsa, payloads, word, r, { ...current, skipBoundaryRules: true });
    if (split === null) return [];
    const linking = fugenVarianten(dafsa, payloads, word, r, split, current);
    if (linking.length > 0) return linking;
    const phrases = [];
    for (const { first, rest } of refusedFirstParts(dafsa, payloads, word, r, current, split)) {
      if (!check(first, region)) continue;
      const capitalRest = rest.charAt(0).toLocaleUpperCase('de-DE') + rest.slice(1);
      const second = [rest, capitalRest].find((form) => check(form, region));
      if (second !== undefined) phrases.push(`${first} ${second}`);
    }
    return phrases;
  }
  // SN (W6.3): a number word (numerals.mjs) is a valid spelling in the regions its reader names; it has no dictionary entry.
  function numeralMatch(form) {
    return { form, via: 'numeral', kind: 'numeral', payload: 0, parts: null, sources: [] };
  }
  function projectExact(form, word, via) {
    return {
      form,
      via: capitalLabel(word, via),
      kind: 'exact',
      payload: PROJECT_EXACT_BITS,
      parts: null,
      sources: [...PROJECT_SOURCES],
    };
  }
  const periodBreak = options.breakCodes.has(DOT);

  const payloadOf = (form) => {
    const value = dafsa.lookup(form);
    return value < 0 ? undefined : payloads[value];
  };

  // ALL-CAPS input: keys whose upper-case form equals the input (Hunspell upper-case homonyms, e.g. "DVDS" -> "DVDs").
  // Hunspell adds the homonym only for forms with an upper-case letter after the first position ("Meutererin" has none).
  // Bounded depth-first walk over the DAFSA; a label matches when its upper-case form occurs at the current input position
  // ("ß" matches "SS" where CHECKSHARPS applies). Only validity counts (STANDALONE, REVIEWED, OFFICIAL). A FORBIDDEN key is
  // a different entry, not a candidate spelling of the input, so it is simply not accepted (no stop).
  function homonymLookup(word, r) {
    const n = word.length;
    const codes = [];
    let steps = 0;
    let found = null;
    const visit = (node, pos) => {
      for (let t = dafsa.firstTransition(node), end = dafsa.endTransition(node); t < end; t++) {
        if (++steps > HOMONYM_STEP_BUDGET) return true;
        const label = dafsa.transitionLabel(t);
        if (label === 0) {
          if (pos === n) {
            const form = String.fromCharCode(...codes);
            const payload = payloads[dafsa.valueAtNode(node)];
            if (form.toUpperCase() === word && hasUpperAfterFirst(form) && validForm(payload, r, form)) {
              found = { form, payload };
              return true;
            }
          }
          continue;
        }
        // "ß" is written "SS" only where CHECKSHARPS applies (DE, AT).
        if (label === SHARP_S_UNIT && !sharpOn[r]) continue;
        const upper = upperOfUnit(label);
        const matches = upper.length === 1 ? word.charCodeAt(pos) === upper.charCodeAt(0) : word.startsWith(upper, pos);
        if (matches) {
          codes.push(label);
          const stop = visit(dafsa.transitionTarget(t), pos + upper.length);
          codes.pop();
          if (stop) return true;
        }
      }
      return false;
    };
    visit(dafsa.root, 0);
    return found;
  }

  // Steps 1-4 (+ 3b for ALL-CAPS): case candidates, exact lookup and compound split. No hyphen handling.
  // Returns a match, FORBIDDEN_HIT or null.
  // Hunspell gives up on an ALL-CAPS word when its INITCAP form is FORBIDDEN and no sharp-s variant is valid:
  // the lower-case form is then not tried either ("PROBST" with the forbidden "Probst" is rejected, "probst" is valid).
  // § 25 E3 (added by H): with a capital sharp s, the lower-case form is the ß spelling of the same word and counts like a
  // sharp-s variant ("VERLIEẞ" as "VERLIESS": "verließ" is valid, the capital "Verließ" is forbidden in DE).
  function blockedByInitCap(word, candidates, r) {
    const initCap = candidates.find((c) => c.via === 'initcap');
    if (initCap === undefined) return false;
    const initPayload = payloadOf(initCap.form);
    if (initPayload === undefined || !has(initPayload, FORBIDDEN, r)) return false;
    const capitalSharpS = word.includes(CAPITAL_SHARP_S);
    for (const c of candidates) {
      if (c.via !== 'sharp-s' && !(capitalSharpS && c.via === 'lowercase')) continue;
      const payload = payloadOf(c.form);
      if (payload !== undefined && has(payload, FORBIDDEN, r)) continue;
      if (payload !== undefined && validForm(payload, r, c.form)) return false;
      if (payload === undefined && session !== null && session.exact.has(c.form)) return false;
      if (compoundFor(c.form, r) !== null) return false;
    }
    return true;
  }

  function matchCandidates(word, r) {
    const cls = caseClass(word);
    // § 25 E3: the lower-case ß is not written inside capitals (checked before any lookup, so no exact key can match).
    if (cls === ALLCAP && word.includes(SHARP_S)) return CAPS_LOWER_SHARP_S_HIT;
    // § 25 E3: the capital sharp s is a capital letter of ALL-CAPS words only; "Straẞe" and "ẞtrasse" are not standard.
    if (cls !== ALLCAP && word.includes(CAPITAL_SHARP_S)) return null;
    if (cls === NOCAP || cls === HUHCAP) {
      // One candidate (the word itself): the general loop below, without building the candidate list.
      const payload = payloadOf(word);
      if (payload !== undefined && has(payload, FORBIDDEN, r)) return FORBIDDEN_HIT;
      if (payload !== undefined && validForm(payload, r, word)) {
        return { form: word, via: 'exact', kind: 'exact', payload, parts: null, sources: sourcesOf(payload, r) };
      }
      if (payload === undefined && session !== null && session.exact.has(word))
        return projectExact(word, word, 'exact');
      if (isNumeral(word, r)) return numeralMatch(word);
      const split = compoundFor(word, r);
      if (split !== null) {
        return {
          form: word,
          via: 'compound',
          kind: 'compound',
          parts: split.parts.map((part) => part.form),
          sources: unionSources(
            split.parts.map((part) => (part.overlay ? PROJECT_SOURCES : sourcesOf(part.payload, r)))
          ),
        };
      }
      return null;
    }
    const candidates = candidatesFor(word, cls, sharpOn[r]);
    let stopChecked = cls !== ALLCAP;
    for (let k = 0; k < candidates.length; k++) {
      const { form, via } = candidates[k];
      if (!stopChecked && k > 0) {
        // Checked once, after the spelling itself and before the first case variant.
        stopChecked = true;
        if (blockedByInitCap(word, candidates, r)) return FORBIDDEN_HIT;
      }
      const payload = payloadOf(form);
      if (payload !== undefined && has(payload, FORBIDDEN, r)) {
        // The spelling itself is forbidden: the whole analysis stops. A forbidden case variant only blocks itself
        // (its exact form and its compound split); the other variants (sharp-s, homonym) are still tried.
        if (form === word) return FORBIDDEN_HIT;
        continue;
      }
      if (payload !== undefined && validForm(payload, r, form)) {
        return {
          form,
          via: capitalLabel(word, via),
          kind: 'exact',
          payload,
          parts: null,
          sources: sourcesOf(payload, r),
        };
      }
      if (payload === undefined && session !== null && session.exact.has(form)) return projectExact(form, word, via);
      if (isNumeral(form, r)) return numeralMatch(form);
      const split = compoundFor(form, r);
      if (split !== null) {
        return {
          form,
          via: 'compound',
          kind: 'compound',
          parts: split.parts.map((part) => part.form),
          sources: unionSources(
            split.parts.map((part) => (part.overlay ? PROJECT_SOURCES : sourcesOf(part.payload, r)))
          ),
        };
      }
    }
    if (cls === ALLCAP) {
      const homonym = homonymLookup(word, r);
      if (homonym === FORBIDDEN_HIT) return FORBIDDEN_HIT;
      if (homonym !== null) {
        return {
          form: homonym.form,
          via: 'homonym',
          kind: 'exact',
          payload: homonym.payload,
          parts: null,
          sources: sourcesOf(homonym.payload, r),
        };
      }
    }
    return null;
  }

  // Step 6: hyphen breaks. Dynamic programme over (start, end, remaining depth); memoised per call.
  // Called only when matchCandidates(word) failed, so the whole word is a known non-match (seeded as null).
  function hyphenMatch(word, r) {
    const n = word.length;
    const isBreak = (code) => options.breakCodes.has(code);
    const breaks = [];
    for (let p = 1; p < n - 1; p++) {
      const code = word.charCodeAt(p);
      // A break character needs non-empty parts and must not be doubled: neither neighbour may be the same character
      // ("Haus--Tür", "Haus..Tür" invalid; "Haus.-Tür", "Haus-.Tür", "ordnen.-schampus" valid, as in Hunspell).
      if (isBreak(code) && word.charCodeAt(p - 1) !== code && word.charCodeAt(p + 1) !== code) {
        breaks.push(p);
      }
    }
    if (breaks.length === 0) return null;

    const width = n + 1;
    const depthSpan = MAX_HYPHEN_DEPTH + 1;
    const decided = new Map(); // key -> -2 (invalid), -1 (leaf), or the break position
    const leaves = new Map(); // i * width + j -> match | null
    leaves.set(n, null);
    let steps = 0;

    // A part is a leaf when it is valid by the case/compound steps, an ASCII digit string, or a valid form plus one
    // trailing period. The period rule applies to the part's own trailing "." only (inner breaks are handled by the DP).
    const leafAt = (i, j) => {
      const key = i * width + j;
      let match = leaves.get(key);
      if (match === undefined) {
        const piece = word.slice(i, j);
        match = matchCandidates(piece, r);
        if (match === FORBIDDEN_HIT || match === CAPS_LOWER_SHARP_S_HIT) match = null;
        if (match === null && isDigits(piece)) {
          match = { form: piece, via: 'number', kind: 'number', parts: null, sources: [] };
        }
        // The last part of a double name carries the derivation ("Muster-Meister’sche", Regelwerk 2024 § 49 with § 62).
        if (match === null && j === n) match = nameAdjectiveMatch(piece, r);
        // OT3 S1: the first part, followed by a hyphen and a capital letter (the rest is judged as a part of its own)
        if (match === null && i === 0 && j < n - 1 && word.charCodeAt(j) === HYPHEN && isCapitalAbbreviation(piece)) {
          const next = word.charAt(j + 1);
          if (next !== next.toLowerCase())
            match = { form: piece, via: 'abbreviation', kind: 'abbreviation', parts: null, sources: [] };
        }
        if (match === null && periodBreak && piece.length >= 2 && word.charCodeAt(j - 1) === DOT) {
          const inner = leafAt(i, j - 1);
          if (inner !== null) {
            match = {
              form: piece,
              via: 'period',
              kind: inner.kind,
              payload: inner.payload,
              parts: inner.parts,
              sources: inner.sources,
            };
          }
        }
        leaves.set(key, match);
      }
      return match;
    };

    const solve = (i, j, depth) => {
      const key = (i * width + j) * depthSpan + depth;
      const known = decided.get(key);
      if (known !== undefined) return known;
      let result = -2;
      if (leafAt(i, j) !== null) {
        result = -1;
      } else if (depth >= 1) {
        for (const p of breaks) {
          if (p <= i) continue;
          if (p >= j - 1) break;
          if (++steps > HYPHEN_STEP_BUDGET) break;
          if (solve(i, p, depth - 1) !== -2 && solve(p + 1, j, depth - 1) !== -2) {
            result = p;
            break;
          }
        }
      }
      decided.set(key, result);
      return result;
    };

    if (solve(0, n, MAX_HYPHEN_DEPTH) === -2) return null;

    const pieces = [];
    const collect = (i, j, depth) => {
      const choice = decided.get((i * width + j) * depthSpan + depth);
      if (choice === -1) {
        pieces.push(leafAt(i, j));
        return;
      }
      collect(i, choice, depth - 1);
      collect(choice + 1, j, depth - 1);
    };
    collect(0, n, MAX_HYPHEN_DEPTH);
    return {
      form: word,
      via: 'hyphen',
      kind: 'hyphen',
      parts: pieces.map((piece) => piece.form),
      sources: unionSources(pieces.map((piece) => piece.sources)),
    };
  }

  // Step 8 (apostrophes): an adjective derived from a name with -sch keeps the capitalised name when an apostrophe marks its end (Amtliches
  // Regelwerk 2024 § 62 and § 80 (2): "Muster’sche Methode" beside "mustersche Methode"). The stem must be valid exactly as it is written: a
  // capitalised dictionary entry, a capitalised compound or a project word. A stem that is valid only through its lower-case entry (an adjective or
  // a verb at a sentence start) is no noun and no name, and an unknown or misspelled stem stays invalid.
  function nameAdjectiveMatch(word, r) {
    const parsed = parseNameAdjective(word);
    if (parsed === null) return null;
    const stem = matchCandidates(parsed.stem, r);
    if (stem === null || stem === FORBIDDEN_HIT || stem === CAPS_LOWER_SHARP_S_HIT) return null;
    if (stem.form !== parsed.stem || (stem.kind !== 'exact' && stem.kind !== 'compound')) return null;
    return {
      form: word,
      via: 'name-adjective',
      kind: 'derived',
      payload: stem.payload,
      parts: [parsed.stem],
      sources: stem.sources,
    };
  }

  // Core analysis of a normalised word in region r: FORBIDDEN_HIT, a match, or false (not valid). Cached per region.
  function coreLookup(word, r) {
    const cache = cachesNow()[r].core;
    const hit = cache.get(word);
    if (hit !== undefined) return hit;
    let value = matchCandidates(word, r);
    if (value === FORBIDDEN_HIT || value === CAPS_LOWER_SHARP_S_HIT) {
      cache.set(word, value);
      return value;
    }
    if (value === null) value = hyphenMatch(word, r);
    if (value === null) value = nameAdjectiveMatch(word, r);
    if (value === null && periodBreak && word.length >= 2 && word.charCodeAt(word.length - 1) === DOT) {
      // Trailing period: "Tür." is valid when "Tür" is (Hunspell); a bare "." is not a word.
      const inner = coreMatch(word.slice(0, -1), r);
      if (inner !== null) {
        value = {
          form: word,
          via: 'period',
          kind: inner.kind,
          payload: inner.payload,
          parts: inner.parts,
          sources: inner.sources,
        };
      }
    }
    if (value === null) value = false;
    cache.set(word, value);
    return value;
  }

  function coreMatch(word, r) {
    // W7 GL-7c: Fugen-s-Pflicht nach „Bahnhof“ (Bahnhofhalle ist kein gültiges Kompositum, Bahnhofshalle schon).
    if (fugenSVerletzt(word)) return null;
    const value = coreLookup(word, r);
    return value === false || value === FORBIDDEN_HIT || value === CAPS_LOWER_SHARP_S_HIT ? null : value;
  }

  // W7 GL-7c: Kürzel mit Punkt („Dr.“, „Bahnhofstr.“). Die Basis gilt, wenn sie in KUERZEL_MIT_PUNKT steht oder ihr Stamm
  // (ohne „str“) gültig ist oder in STRASSE_STAMM steht. Ohne Punkt gilt die Basis wie bisher (kein Kürzel-Ausnahmefall).
  function periodFormOk(base) {
    if (KUERZEL_MIT_PUNKT.has(base)) return true;
    const stamm = strasseStammOf(base);
    if (stamm === null) return false;
    if (STRASSE_STAMM.has(stamm)) return true;
    return REGIONS.some((code, s) => coreMatch(stamm, s) !== null);
  }

  // Step 5: status of a valid match.
  function statusOf(match, r) {
    if (match.kind !== 'exact') return 'compound';
    const payload = match.payload;
    const standalone = has(payload, STANDALONE, r);
    const reviewed = has(payload, REVIEWED, r);
    if (reviewed && !standalone) return 'reviewed';
    if (isOfficial(payload) && !standalone && !reviewed) return 'official';
    for (let s = 0; s < REGION_COUNT; s++) {
      if (s !== r && coreMatch(match.form, s) === null) return 'regional';
    }
    if (has(payload, INFLECTED, r)) return 'inflection';
    return 'correct';
  }

  function makeResult(valid, status, form, via, region, sources, parts) {
    const result = { valid, status, form, via, region, sources: Object.freeze(sources) };
    if (parts) result.parts = Object.freeze(parts);
    return Object.freeze(result);
  }

  // Steps 0-8 for a normalised, non-empty word of at most MAX_WORD_UNITS units.
  function analyzeNormalized(word, r) {
    const code = REGIONS[r];
    // GL-7b (MERLIN): feste Ausnahmen (gl7b-ausnahmen.mjs) sind gültig wie das Wörterbuch; Status „official“ als neutrale Angabe.
    if (gl7bAusnahme(word, r, (form) => coreMatch(form, r) !== null))
      return makeResult(true, 'official', word, 'exact', code, [], null);
    const value = coreLookup(word, r);
    if (value === FORBIDDEN_HIT) return makeResult(false, 'misspelled', word, 'forbidden', code, [], null);
    if (value === CAPS_LOWER_SHARP_S_HIT)
      return makeResult(false, 'misspelled', word, 'caps-lower-sharp-s', code, [], null);
    if (value !== false) {
      return makeResult(true, statusOf(value, r), value.form, value.via, code, value.sources, value.parts);
    }
    // Step 7: invalid. Known misspellings and historical forms first, then "valid elsewhere".
    const candidates = candidatesFor(word, caseClass(word), sharpOn[r]);
    for (const { form } of candidates) {
      const payload = payloadOf(form);
      if (payload !== undefined && has(payload, KNOWN_MISSPELLING, r)) {
        return makeResult(false, 'known_misspelling', form, null, code, [], null);
      }
    }
    for (const { form } of candidates) {
      const payload = payloadOf(form);
      if (payload !== undefined && has(payload, HISTORICAL, r)) {
        return makeResult(false, 'historical', form, null, code, [], null);
      }
    }
    for (let s = 0; s < REGION_COUNT; s++) {
      if (s !== r && coreMatch(word, s) !== null) {
        return makeResult(false, 'other_region', word, null, code, [], null);
      }
    }
    return makeResult(false, 'misspelled', word, null, code, [], null);
  }

  // Input guard and NFC, then the per-region LRU of final results.
  function analyzeInput(input, r) {
    if (typeof input !== 'string') return UNCHECKED_RESULTS[r];
    const word = isNfcStable(input) ? input : input.normalize('NFC');
    if (word.length === 0 || word.length > MAX_WORD_UNITS) return UNCHECKED_RESULTS[r];
    const cache = cachesNow()[r].analyze;
    const hit = cache.get(word);
    if (hit !== undefined) return hit;
    const result = analyzeNormalized(word, r);
    cache.set(word, result);
    return result;
  }

  // Validity only (no status, no other-region classification): 1 valid, 0 invalid, -1 unchecked.
  function verdictOf(input, r) {
    if (typeof input !== 'string') return -1;
    const word = isNfcStable(input) ? input : input.normalize('NFC');
    if (word.length === 0 || word.length > MAX_WORD_UNITS) return -1;
    // W7 GL-7c: Kürzel mit Punkt („Dr.“) nur mit dem Punkt; die Punktform ist die einzige Eingabe mit Satzzeichen.
    // (Die Punktregel fügt nur hinzu: ein Schlüssel im Artefakt mit Punkt, z. B. „Roonstr.“, bleibt gültig.)
    const periodBase = kuerzelBasis(word);
    if (periodBase !== null && periodFormOk(periodBase)) return 1;
    // W6-P: no read of the analyze cache here. Its entry (if any) has valid === (coreMatch(word, r) !== null), so the
    // result is the same without the lookup.
    // GL-7b (MERLIN): feste Ausnahmen für die Au-pair-/sri-lankisch-Schreibungen (die Straßen-Kürzel stehen seit GL-7c in der Punktregel).
    if (gl7bAusnahme(word, r, (form) => coreMatch(form, r) !== null)) return 1;
    return coreMatch(word, r) !== null ? 1 : 0;
  }

  function analyze(word, region, callOptions) {
    return withOverlay(callOptions, () => analyzeInput(word, regionOf(region)));
  }

  function check(word, region, callOptions) {
    return withOverlay(callOptions, () => verdictOf(word, regionOf(region)) === 1);
  }

  function checkMany(words, region, callOptions) {
    return withOverlay(callOptions, () => checkManyCore(words, region, callOptions));
  }

  function checkManyCore(words, region, options) {
    const signal = options?.signal;
    const r = regionOf(region);
    if (words === null || typeof words !== 'object' || typeof words[Symbol.iterator] !== 'function') {
      throw new TypeError('checkMany: words must be an iterable of strings');
    }
    const misspelled = [];
    let index = 0;
    for (const word of words) {
      if ((index & 255) === 0 && signal?.aborted) throw abortError();
      index += 1;
      if (verdictOf(word, r) === 0) misspelled.push(word);
    }
    if (index === 0 && signal?.aborted) throw abortError();
    return misspelled;
  }

  // Primary-region verdict (W6-R). Validity is per region (coreMatch); see verdict() for the rules.
  // A linking-s pair (regionalLinkers) names a preferred spelling only when that spelling is valid in the primary region.
  // RV (W6.3): vocabulary hint for word in primary region r: { preferred } or undefined (no hint). See buildVocabulary.
  function vocabularyHint(word, r) {
    if (vocabulary === null) return undefined;
    const primary = REGIONS[r];
    const hits = [];
    for (const i of vocabulary.lemmas.get(word) ?? []) hits.push({ i, lemma: word, slot: undefined });
    for (const hit of vocabulary.forms.get(word) ?? []) hits.push(hit);
    for (const { i, lemma, slot } of hits) {
      const entry = vocabulary.entries[i];
      if (entry.lists[primary].includes(lemma)) continue;
      if (!REGIONS.some((x) => x !== primary && entry.lists[x].includes(lemma))) continue;
      const lemmaP = entry.lists[primary][0];
      if (lemmaP === undefined) continue;
      const preferred = slot === undefined ? lemmaP : (entry.std[lemmaP]?.[slot]?.[0] ?? lemmaP);
      return { preferred };
    }
    return undefined;
  }

  function linkerPreferred(word, r) {
    for (const { stem, linkingForm } of linkers) {
      let candidate = null;
      if (word.includes(linkingForm)) candidate = word.split(linkingForm).join(stem);
      else if (word.includes(stem)) candidate = word.split(stem).join(linkingForm);
      if (candidate !== null && candidate !== word && coreMatch(candidate, r) !== null) return candidate;
    }
    return undefined;
  }

  // A-R1: advisory rare-word hint for a word valid in the primary region r (see readRareHints). The hint needs an entry whose
  // mask names r and a preferred spelling valid in r. A sentence-initial word is looked up in lower case and its preferred
  // spelling is capitalised the same way. A word of the project overlay (session.exact) never gets a hint.
  function rareHintFor(word, r) {
    if (rareHints === null) return undefined;
    if (session !== null && session.exact.has(word)) return undefined;
    let hit = rareHints.get(word);
    let initial = false;
    if (hit === undefined && isInitialCapital(word)) {
      hit = rareHints.get(lowerFirst(word));
      initial = true;
    }
    if (hit === undefined || (hit.mask & (1 << r)) === 0) return undefined;
    const preferred = initial ? upperFirst(hit.preferred) : hit.preferred;
    return coreMatch(preferred, r) !== null ? preferred : undefined;
  }

  // Follow-up (W6-R): the primary region itself marks a candidate form FORBIDDEN, KNOWN_MISSPELLING or HISTORICAL. Such a
  // form stays an error in that region even when another region allows it. Same candidate forms as analyze (step 7).
  function primaryRejects(word, r) {
    for (const { form } of candidatesFor(word, caseClass(word), sharpOn[r])) {
      const payload = payloadOf(form);
      if (
        payload !== undefined &&
        (has(payload, FORBIDDEN, r) || has(payload, KNOWN_MISSPELLING, r) || has(payload, HISTORICAL, r))
      ) {
        return true;
      }
    }
    return false;
  }

  function verdictResult(level, validRegions, reason, preferred) {
    const result = { verdict: level, validRegions, reason };
    if (preferred !== undefined) result.preferred = preferred;
    return Object.freeze(result);
  }

  // Normalised word (NFC, 1..100 units) in primary region r. Rules, in this order:
  //  1. valid in no region: error 'misspelled'.
  //  2. CH primary: any word with sharp s is an error 'sharp-s-system'; preferred is the ss spelling when valid in CH.
  //  3. valid in the primary region: ok 'valid-primary'; info 'regional-variant' when the vocabulary table marks it as usual
  //     elsewhere; info 'rare-word' (A-R1) when a rare-neighbour hint names a more usual spelling valid in the primary region.
  //  4. DE/AT primary, valid ONLY in CH, and a ß spelling (ss -> ß) valid in the primary region: error 'sharp-s-system'.
  //  5. the primary region marks a candidate FORBIDDEN, KNOWN_MISSPELLING or HISTORICAL (primaryRejects): error
  //     'primary-forbidden', even when another region allows the form (follow-up decision, W6-R).
  //  6. otherwise valid in another region: info 'regional-variant' with the regions; preferred is the ß/ss equivalent valid in
  //     the primary region, else a regionalLinkers equivalent valid in the primary region (no vocabulary equivalents).
  function verdictNormalized(word, r) {
    // W7 GL-7c: Kürzel mit Punkt gelten in allen Regionen oder in keiner (periodFormOk, gl7c-regeln.mjs).
    const periodBase = kuerzelBasis(word);
    if (periodBase !== null && periodFormOk(periodBase))
      return verdictResult('ok', Object.freeze([...REGIONS]), 'abbreviation-period');
    const validRegions = [];
    // GL-7b (MERLIN): feste Ausnahmen gelten in jeder Region (gl7b-ausnahmen.mjs), gleich für Einzel- und Listenprüfung.
    for (let s = 0; s < REGION_COUNT; s++) {
      if (coreMatch(word, s) !== null || gl7bAusnahme(word, s, (form) => coreMatch(form, s) !== null))
        validRegions.push(REGIONS[s]);
    }
    const regions = Object.freeze(validRegions);
    if (validRegions.length === 0) return verdictResult('error', regions, 'misspelled');
    if (r === 2) {
      const ss = ssFormOf(word);
      if (ss !== null)
        return verdictResult('error', regions, 'sharp-s-system', coreMatch(ss, 2) !== null ? ss : undefined);
    }
    if (validRegions.includes(REGIONS[r])) {
      // RV (W6.3): a word valid in the primary region that the table marks as usual only elsewhere is an info hint
      // (ok -> info, no error decision changes). validRegions still lists every region that accepts the word.
      const vocab = vocabularyHint(word, r);
      if (vocab !== undefined) return verdictResult('info', regions, 'regional-variant', vocab.preferred);
      // A-R1: a regional-variant hint has precedence over a rare-word hint; both are advisory only.
      const rare = rareHintFor(word, r);
      if (rare === undefined) return verdictResult('ok', regions, 'valid-primary');
      return verdictResult('info', regions, 'rare-word', rare);
    }
    if (r !== 2 && regions.length === 1 && regions[0] === 'CH') {
      const form = sharpFormsOf(word).find((candidate) => coreMatch(candidate, r) !== null);
      if (form !== undefined) return verdictResult('error', regions, 'sharp-s-system', form);
    }
    if (primaryRejects(word, r)) return verdictResult('error', regions, 'primary-forbidden');
    let preferred;
    const sharp = ssFormOf(word);
    if (sharp !== null) {
      if (coreMatch(sharp, r) !== null) preferred = sharp;
    } else if (r !== 2) {
      preferred = sharpFormsOf(word).find((candidate) => coreMatch(candidate, r) !== null);
    }
    if (preferred === undefined) preferred = linkerPreferred(word, r);
    if (preferred === undefined) preferred = vocabularyHint(word, r)?.preferred;
    return verdictResult('info', regions, 'regional-variant', preferred);
  }

  function verdictOfInput(input, r) {
    if (typeof input !== 'string') return UNCHECKED_VERDICT;
    const word = isNfcStable(input) ? input : input.normalize('NFC');
    if (word.length === 0 || word.length > MAX_WORD_UNITS) return UNCHECKED_VERDICT;
    const cache = cachesNow()[r].verdict;
    const hit = cache.get(word);
    if (hit !== undefined) return hit;
    const result = verdictNormalized(word, r);
    cache.set(word, result);
    return result;
  }

  // Verdict of one word for the primary region (DE, AT or CH, or de-DE/de-AT/de-CH):
  //   { verdict: 'ok' | 'info' | 'error', validRegions: ['DE', ...], reason, preferred? }
  //   'ok': valid in the primary region (reason 'valid-primary'), or unchecked input (reason 'unchecked', never an error).
  //   'info': valid only in other regions (reason 'regional-variant'); soft hint, not an error. A-R1: also 'info' with reason
  //   'rare-word' and a preferred spelling for a word valid in the primary region that has a more usual neighbour there
  //   (meta.rareNeighbourHints); a 'regional-variant' hint takes precedence.
  //   'error': valid nowhere ('misspelled'), a sharp-s rule violation ('sharp-s-system'), or a form the primary region itself
  //   forbids, is a known misspelling of or lists as historical ('primary-forbidden'). See verdictNormalized.
  function verdict(word, primaryRegion, callOptions) {
    return withOverlay(callOptions, () => verdictOfInput(word, regionOf(primaryRegion)));
  }

  // One row per input word, in input order: { word, verdict, validRegions, reason, preferred? }. Duplicates are kept.
  // Rejects with AbortError when the signal aborts (checked every 256 words), like checkMany.
  function verdictMany(words, region, callOptions) {
    return withOverlay(callOptions, () => verdictManyCore(words, region, callOptions));
  }

  function verdictManyCore(words, region, options) {
    const signal = options?.signal;
    const r = regionOf(region);
    if (words === null || typeof words !== 'object' || typeof words[Symbol.iterator] !== 'function') {
      throw new TypeError('verdictMany: words must be an iterable of strings');
    }
    const rows = [];
    let index = 0;
    for (const word of words) {
      if ((index & 255) === 0 && signal?.aborted) throw abortError('verdictMany');
      index += 1;
      rows.push({ word, ...verdictOfInput(word, r) });
    }
    if (index === 0 && signal?.aborted) throw abortError('verdictMany');
    return rows;
  }

  // Rank class (0..15) of a word: the value of its exact DAFSA key, else of its lower-case form, else 0 (W6-F).
  // Every key of one folded lower-case word has the same rank (see build-artifact.mjs), so case variants agree.
  function rankOf(word) {
    if (typeof word !== 'string' || word.length === 0) return 0;
    const exact = isNfcStable(word) ? word : word.normalize('NFC');
    let value = dafsa.lookup(exact);
    if (value < 0) {
      const lower = exact.toLowerCase();
      if (lower !== exact) value = dafsa.lookup(lower.normalize('NFC'));
    }
    return value < 0 ? 0 : (ranks[value] ?? 0);
  }

  // FEHLALARM-RK24N: tagsOf(word) returns the readings (tag strings, e.g. "ADJ:PRD") of a word, or null. Call once after creation, before the first check
  // (results are cached per word).
  function setPartOfSpeech(tagsOf) {
    partOfSpeech.tagsOf = typeof tagsOf === 'function' ? tagsOf : null;
  }

  // FEHLALARM-RK24N: the letters are the beginning of a longer dictionary word (at least `minExtra` more letters, rank class at least `minRank`: a common word,
  // not a rare name or a form listed for other reasons), in the written case or in lower case: "Insp" begins "Inspektor". Evidence that a short unknown word followed
  // by a full stop is an abbreviation (abbreviation-evidence.mjs). The walk is bounded.
  const LONGER_WORD_NODE_BUDGET = 4096;
  function hasLongerWord(prefix, { minExtra = 2, minRank = 2 } = {}) {
    if (typeof prefix !== 'string' || prefix.length === 0 || prefix.length > MAX_WORD_UNITS) return false;
    const exact = isNfcStable(prefix) ? prefix : prefix.normalize('NFC');
    for (const form of new Set([exact, exact.toLowerCase().normalize('NFC')])) {
      let node = dafsa.root;
      for (let i = 0; i < form.length && node >= 0; i++) node = dafsa.step(node, form.charCodeAt(i));
      if (node < 0) continue;
      // Depth-first walk below the prefix node: a node with a word end at depth >= minExtra proves a longer word.
      const stack = [[node, 0]];
      let budget = LONGER_WORD_NODE_BUDGET;
      while (stack.length > 0 && budget-- > 0) {
        const [current, depth] = stack.pop();
        if (depth >= minExtra && dafsa.isWordEnd(current) && (ranks[dafsa.valueAtNode(current)] ?? 0) >= minRank)
          return true;
        if (depth >= minExtra + 12) continue;
        for (const [label, target] of dafsa.transitions(current))
          if (label !== SEP_UNIT) stack.push([target, depth + 1]);
      }
    }
    return false;
  }

  // Suggestions (Agent S, suggest.mjs) share this engine's check/analyze and data; created on first use.
  // The rank accessor is passed as an optional `ranks` option (suggest.mjs does not read it yet).
  let suggester;
  const getSuggester = () =>
    (suggester ??= createSuggester({
      isValid: check,
      analyze,
      dafsa,
      payloads,
      meta: meta ?? {},
      ranks: rankOf,
      regionalLinkers: linkers,
    }));
  // F7b R1: the statistics of the last call when the data abbreviation answered it without the suggester (else null: the suggester's own).
  let ownCallStats = null;
  function suggest(word, region, suggestOptions = {}) {
    // F7b R1: the capitalised spelling of a lower case data abbreviation ("Bzw" of "bzw.") has one correction, the lower case form. The finding marks
    // the word without its full stop, so the stop stays in the text ("Bzw." -> "bzw."). No neighbour word of the dictionary ("Bus", "Exil").
    const abbreviation = lowerCaseAbbreviationOf(word);
    if (abbreviation !== null && suggestOptions?.limit !== 0 && suggestOptions?.signal?.aborted !== true) {
      ownCallStats = NO_WORK_STATS;
      return [abbreviation];
    }
    ownCallStats = null;
    const previous = session;
    // Paket 6b Nachrunde: a linking error puts its lexicon form first (computed in the normal session, before the switch).
    const fugen = typeof word === 'string' && !check(word, region) ? fugenVorschlaege(word, region) : [];
    session = strictSessionOf(previous);
    try {
      const liste = getSuggester().suggest(word, region, suggestOptions);
      if (fugen.length === 0 || !Array.isArray(liste)) return liste;
      // F7b: a dictionary word spelled with the typed letters (one too much or two swapped) comes before a split into two words
      // (suggestion-order.mjs).
      // A word of the dictionary: an entry, or a compound of the first stage (built from the dictionary's own compound roles,
      // "Sonder|angebot"); a compound that only the linker or locker stage accepts is not one.
      const r = regionOf(region);
      const isDictionaryWord = (form) => {
        const match = coreMatch(form, r);
        if (match === null) return false;
        return (
          match.kind === 'exact' ||
          compoundAnalyze(dafsa, payloads, form, r, { ...optionsNow(), noLocker: true })?.modus === 'erst'
        );
      };
      return orderCorrections(word, fugen, liste, isDictionaryWord, Math.max(liste.length, fugen.length));
    } finally {
      session = previous;
    }
  }
  // W6-Nacharbeit-2 (B): background build of the suggestion index in slices (suggest.mjs prewarm); never synchronous at load.
  function prewarmSuggest(options = {}) {
    return getSuggester().prewarm(options);
  }
  function suggestIndexStatus() {
    return getSuggester().indexStatus();
  }
  // P20 (P3): Statistik des letzten Vorschlagsaufrufs (budgetHit: das Arbeitsbudget (gezählte Arbeit, keine Uhr) war aufgebraucht, die Liste kann unvollständig sein); null vor dem ersten Aufruf.
  function suggestLastStats() {
    if (ownCallStats !== null) return ownCallStats;
    return suggester ? suggester.lastCallStats() : null;
  }

  return Object.freeze({
    analyze,
    check,
    checkMany,
    verdict,
    verdictMany,
    suggest,
    prewarmSuggest,
    suggestIndexStatus,
    suggestLastStats,
    rankOf,
    hasLongerWord,
    setPartOfSpeech,
    revision: options.revision,
  });
}
