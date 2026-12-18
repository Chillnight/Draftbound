// Dialekt in wörtlicher Rede tolerieren (W6.3, agent H). A project setting, OFF by default, per project.
//   settings.dialectInDialogue: boolean
// With the setting on, inside a direct-speech span only, common dialect and colloquial words (curated list with region
// tags) and apostrophe elisions are not spelling findings. Outside direct speech nothing changes, except the clitic rule of RK24b N1 (klitikonEntscheidung).
//
// Direct speech: the one speech run of this module (F8, see speechRun below). Its spans and its state are two views of the same run; every
// check that asks "is this position speech" reads it.
//
// Automatic rule (optional, needs the caller's dialectCheck): an unknown token inside speech that carries an apostrophe
// is accepted when an expansion is a valid word (hab' -> habe, geht's -> geht es) and the apostrophe-free stem is either
// valid itself or has no frequent valid neighbour (rank >= FREQUENT_RANK, one edit away, not an expansion base). This keeps
// typos of frequent words outside the rule's reach. Curated elisions in the data skip the neighbour check.
import DIALECT_DATA from '../lexicon/runtime/dialect/dialect-words.mjs';
import { atSentenceStart } from './chat-context.mjs';
import {
  HIGH_SINGLE_QUOTATION_MARK,
  LOW_SINGLE_QUOTATION_MARK,
  isApostropheSubstitute,
  isLowMarkApostrophe,
} from './context/position-map.mjs'; // F8 (L7): the apostrophe questions the adapter asks as well
import { umgangsformMuster, PARTIKELN } from './umgangsformen.mjs'; // RK24-2 (T1): Bildungsmuster mit Lexikonprüfung

export const DIALECT_REGIONS = Object.freeze({
  AT: 'Bairisch und Österreichisch',
  CH: 'Schweizerdeutsch',
  N: 'Norddeutsch',
  B: 'Berlinerisch',
});
export const FREQUENT_RANK = 5;
const APOSTROPHES = "'’";
// The pairs of double quotation marks (L2), a named closed class: the opening mark and the marks that close its speech. RW 2024 § 79 names
// no form of the marks; the class is the stock of this module since W6.3 (the same pairs as additional-rules.mjs).
const OPENERS = { '„': ['“', '”', '"'], '»': ['«'], '«': ['»'], '“': ['”', '"'], '"': ['"'] };
/** The typographic apostrophe (U+2019). Behind a low single mark it can also be the closing mark of the pair (‚…’). */
const TYPOGRAPHIC_APOSTROPHE = '\u2019';

export function normalizeDialectSetting(value) {
  return value === true;
}

function lowerKey(word) {
  return String(word).normalize('NFC').replace(/’/g, "'").toLocaleLowerCase('de-DE');
}

const DIALECT_WORDS = new Map(
  DIALECT_DATA.words.map(([word, regions, orthos, source]) => [
    lowerKey(word),
    {
      word,
      regions: regions.split(','),
      orthos,
      source,
    },
  ])
);
const ELISIONS = new Map(DIALECT_DATA.elisions.map((row) => [lowerKey(row.form), row]));
// W7 SP-FA (2026-10-18): zusätzliche gängige Elisionen und Apokopen in wörtlicher Rede. Geschlossene Liste (Fachurteil der
// Bearbeitung, Belege: Vorkommen in den acht Romanen, siehe reports/sp-fa/BERICHT.txt). Keine Freigabe beliebiger Wörter.
// Gilt wie die übrige Liste nur in wörtlicher Rede und nur mit settings.dialectInDialogue.
const ZUSATZ_ELISIONEN = Object.freeze([{ form: "hab's", base: 'habe es', regions: ['AT', 'CH', 'N', 'B'] }]);
for (const row of ZUSATZ_ELISIONEN) ELISIONS.set(lowerKey(row.form), row);
/** Apokope-Formen der Umgangssprache (ohne Endungs-e) mit Vollform: möcht → möchte. Nur in wörtlicher Rede.
 *  W7 Paket 6b (G35-Umfeld): erwisch (erwische ich), hab (habe) und die Interjektion tz. */
const APOKOPE = new Set(
  [
    'is',
    'möcht',
    'hätt',
    'wär',
    'heut',
    'bitt',
    'grad',
    'nu',
    'seh',
    'stehn',
    'gesehn',
    'kenn',
    'erwisch',
    'hab',
    'tz',
  ].map(lowerKey)
);
/** Paket 8b (Speller-Präzision, Vorgabe „Apostroph-Regel trifft Dir’s/Wenn’s“): Pronomen-, Konjunktions- und Verbformen, die in
 *  gesprochener Rede mit folgendem „es“ zu „X’s“ verschmelzen (dir’s, wenn’s, hol’s, gibt’s), sind keine Genitive. In wörtlicher
 *  Rede gilt die Elision (DIREKTE-REDE-LEITFADEN §3.1); außerhalb der Rede bleibt die Regel unverändert. Die Liste ist geschlossen
 *  und enthält keine Nomen und Namen (K20-Fälle wie „Welche’s“, „Nicht’s“ bleiben Befunde). */
const KLITIKUM_STAMM = new Set(
  ['dir', 'mir', 'wenn', 'sie', 'hol', 'was', 'wie', 'gibt', 'gib', 'ist', 'hat', 'war'].map(lowerKey)
);
/** Stamm eines Klitikums mit ’s (ohne Apostroph-Großschreibung geprüft): true für „Dir’s“, „Wenn’s“, „hol’s“, nicht für „Liziwog’s“. */
function klitikumStamm(word) {
  const wort = String(word).normalize('NFC');
  const stamm = wort.replace(/['’]s$/u, '');
  return stamm !== wort && KLITIKUM_STAMM.has(lowerKey(stamm));
}
/** g’ für ge- vor Partizip oder Verb (g’sagt, g’wesen): Elision nur, wenn die Vollform ge+Rest gültig ist. */
function gPraefix(form, { valid }) {
  const m = /^g'(\p{L}{3,})$/u.exec(form);
  return m !== null && valid(`ge${m[1]}`);
}

// ---- the one speech run (F8) ---------------------------------------------------------------------------------------------------------
// One run over a text answers "is this position direct speech". Its spans and its state are two views of the same run: a position lies in
// a span exactly when a speech is open before it.
//   L1  The unit is the line: every line end ends the state. No state is carried over a line.
//   L2  Pairs of double marks: OPENERS. A “ with white space on both sides opens nothing (F8b): it is a misplaced mark.
//   L3  No length limit; the line limits.
//   L4  From an opening double mark the text is speech until its closing mark or the end of the line (an open end counts as speech; the
//       missing mark is reported by OG-DE-ZEICHEN-0017). A further opening mark inside an open speech opens nothing.
//   L5  A mark that can open and close (straight mark, “, », «) does not open in closing position: a character that is no white space
//       before it and white space, punctuation or the line end behind it. „ always opens. A mark that closes the open speech closes it in
//       every position.
//   L6  A straight double mark directly behind a digit closes only a speech that a straight mark opened; otherwise it is an inch sign,
//       neither opening nor closing.
//   L7  The low single mark ‚ with ‘ or ’ is speech outside a double speech, only as a closed pair in the same line, only in opening
//       position and never where a mark stands for an apostrophe. Inside a double speech the single mark has no effect. The pair has no
//       start state (speechStartFor): a text that begins inside it reads the rest of the pair as narration.
// State before a position: null, or { ch, start } with the opening mark and its offset (start is negative when the speech opened before the
// text). Inside a single pair with no double speech open, ch is the low single mark. `singleEnd` (the offset of the closing single mark) is
// carried for resuming the run and is no part of a start state.

const DIGIT = /\p{Nd}/u;
const WHITE_SPACE = /\s/u;
const WHITE_SPACE_OR_PUNCTUATION = /[\s\p{P}]/u;
const LETTER = /\p{L}/u;

/** L5: the mark at `at` stands in closing position (behind a character that is no white space, before white space, punctuation or the line end). */
function inClosingPosition(value, at) {
  const before = value[at - 1];
  if (before === undefined || WHITE_SPACE.test(before)) return false;
  const behind = value[at + 1];
  return behind === undefined || WHITE_SPACE_OR_PUNCTUATION.test(behind);
}

/**
 * L2 (F8b): the mark at `at` stands between two white spaces. A “ in this place is a misplaced mark (OG-DE-ZEICHEN-0023 reports it), not the
 * start of a speech: as an opening mark it would turn the rest of the line into speech.
 */
function betweenWhiteSpace(value, at) {
  const before = value[at - 1];
  const behind = value[at + 1];
  return before !== undefined && WHITE_SPACE.test(before) && behind !== undefined && WHITE_SPACE.test(behind);
}

/** L2, L5, L6: the double mark at `at` opens a speech (none is open). */
function opensSpeech(value, at) {
  const mark = value[at];
  if (!Object.hasOwn(OPENERS, mark)) return false;
  if (mark === '„') return true;
  if (mark === '“' && betweenWhiteSpace(value, at)) return false;
  if (mark === '"' && at > 0 && DIGIT.test(value[at - 1])) return false;
  return !inClosingPosition(value, at);
}

/** L2, L6: the mark at `at` closes the speech that `opener` opened. */
function closesSpeech(value, at, opener) {
  const mark = value[at];
  if (!OPENERS[opener].includes(mark)) return false;
  return !(mark === '"' && opener !== '"' && at > 0 && DIGIT.test(value[at - 1]));
}

/**
 * L7: the offset of the mark that closes the single pair opened by the low single mark at `at`, or -1 when the mark opens no pair. The mark
 * opens only in opening position (no letter or digit before it, no white space behind it) and where it does not stand for an apostrophe
 * (isLowMarkApostrophe). The closing mark is the first one in the same line that is no apostrophe: a high mark ‘ that does not stand between
 * two letters (isApostropheSubstitute), or the typographic apostrophe ’ where it cannot be the apostrophe of a word (no letter behind it, and
 * punctuation or the line end behind it or no letter before it: „hab’ ich“ and „Peters’ Hut“ close nothing).
 */
function singlePairEnd(value, at) {
  const before = value[at - 1];
  const behind = value[at + 1];
  if (before !== undefined && (LETTER.test(before) || DIGIT.test(before))) return -1;
  if (behind === undefined || WHITE_SPACE.test(behind) || isLowMarkApostrophe(value, at)) return -1;
  for (let k = at + 1; k < value.length && value[k] !== '\n'; k++) {
    const mark = value[k];
    if (mark === HIGH_SINGLE_QUOTATION_MARK) {
      if (!isApostropheSubstitute(value, k)) return k;
    } else if (mark === TYPOGRAPHIC_APOSTROPHE) {
      const next = value[k + 1];
      if (next !== undefined && LETTER.test(next)) continue;
      const lineEnds = next === undefined || next === '\n';
      if (lineEnds || !WHITE_SPACE.test(next) || !LETTER.test(value[k - 1])) return k;
    }
  }
  return -1;
}

/**
 * The one run: reads `value` from `from` to `until`, starting in `state`, and returns the state before `until`. With `spans` it collects the
 * speech spans ({ start, end, closed }: end exclusive, the marks are no part of a span; closed false for an open end).
 */
function speechRun(value, from, until, state, spans) {
  let open = state && state.ch !== LOW_SINGLE_QUOTATION_MARK ? { ch: state.ch, start: state.start } : null;
  let singleStart = state?.ch === LOW_SINGLE_QUOTATION_MARK ? state.start : (state?.singleStart ?? -1);
  let singleEnd = Number.isSafeInteger(state?.singleEnd) && state.singleEnd >= from ? state.singleEnd : -1;
  const endOpen = (at) => {
    if (spans && open) spans.push({ start: Math.max(0, open.start + 1), end: at, closed: false });
    open = null;
  };
  for (let i = from; i < until; i++) {
    const mark = value[i];
    if (mark === '\n') {
      endOpen(i);
      singleEnd = -1;
    } else if (i === singleEnd) singleEnd = -1;
    else if (open) {
      if (closesSpeech(value, i, open.ch)) {
        if (spans) spans.push({ start: Math.max(0, open.start + 1), end: i, closed: true });
        open = null;
      }
    } else if (mark === LOW_SINGLE_QUOTATION_MARK) {
      if (singleEnd < 0) {
        const end = singlePairEnd(value, i);
        if (end >= 0) {
          if (spans) spans.push({ start: i + 1, end, closed: true });
          singleStart = i;
          singleEnd = end;
        }
      }
    } else if (opensSpeech(value, i)) open = { ch: mark, start: i };
  }
  if (spans && until >= value.length) endOpen(value.length);
  if (open) return singleEnd >= 0 ? { ...open, singleStart, singleEnd } : open;
  return singleEnd >= 0 ? { ch: LOW_SINGLE_QUOTATION_MARK, start: singleStart, singleStart, singleEnd } : null;
}

/** Joins spans that overlap (a single pair and a double speech that opens inside it): ascending, disjoint; open when a part is open. */
function joinSpeechSpans(spans) {
  const joined = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (last && span.start <= last.end) {
      if (span.end > last.end) {
        last.end = span.end;
        last.closed = span.closed;
      }
    } else if (span.end > span.start) joined.push({ ...span });
  }
  return joined;
}

/**
 * Normalises a start state (a text that begins inside a double speech): { ch, start } with start < 0, or null. The single mark is no start
 * state (L7). Without a length limit the distance `start` has no meaning; redeStartFuer writes it as -1.
 */
export function normalizeRedeStart(zustand) {
  if (
    !zustand ||
    typeof zustand !== 'object' ||
    !Object.hasOwn(OPENERS, zustand.ch) ||
    !Number.isSafeInteger(zustand.start) ||
    zustand.start >= 0
  )
    return null;
  return { ch: zustand.ch, start: zustand.start };
}

/**
 * The speech spans of a text, from the one run: [{ start, end, closed }] (end exclusive, the marks are no part of a span), ascending and
 * disjoint. `closed` is false for a speech whose closing mark is missing in its line (an open end). redeStart is the state at the start of
 * the text (see redeZustandBei); without it the text begins outside speech.
 */
export function directSpeechSpans(text, { redeStart = null } = {}) {
  const value = String(text ?? '');
  const spans = [];
  speechRun(value, 0, value.length, normalizeRedeStart(redeStart), spans);
  return joinSpeechSpans(spans);
}

/**
 * The state of the one run before offset `offset` of a text: { ch, start } (start absolute in the text) or null. A run can be resumed:
 * `zustand` is the state before `von` from an earlier call on the same text, so ascending offsets are read in one pass.
 */
export function redeZustandBei(text, offset, { von = 0, zustand = null } = {}) {
  const value = String(text ?? '');
  const bis = Math.max(0, Math.min(offset, value.length));
  return von > bis ? speechRun(value, 0, bis, null, null) : speechRun(value, Math.max(0, von), bis, zustand, null);
}

/**
 * The start state for a text that begins at the place of `zustand` (redeZustandBei): { ch, start: -1 } inside a double speech, else null.
 * The distance to the opening mark is written as -1 for every place (the same speech state, the same cache key). The single pair has no
 * start state (L7): the host accepts double marks only, and the pair counts as a closed pair in one line.
 */
export function redeStartFuer(zustand) {
  return normalizeRedeStart(zustand ? { ch: zustand.ch, start: -1 } : null);
}

/**
 * The start state for a text that begins at `offset` of `text`, for every caller that checks a part of a text which can begin inside a line.
 * The run starts at the line of `offset` (L1: no state is carried over a line), so the work of a call is bounded by that line.
 */
export function redeStartAt(text, offset) {
  const value = String(text ?? '');
  const at = Math.max(0, Math.min(Number.isSafeInteger(offset) ? offset : 0, value.length));
  return redeStartFuer(speechRun(value, value.lastIndexOf('\n', at - 1) + 1, at, null, null));
}

// RK24b N1 (Entscheidung Opus, 2026-10-27): Klitikon-Entscheidung nach RW § 97. Gilt für Rede und Erzähltext gleich und
// unabhängig von Profil und Schalter dialectInDialogue. X’s (’s für „es“) ist kein Apostrophfehler, wenn X einen Träger hat,
// an den „es“ treten kann: finite Verbform, Personalpronomen, Fragewort oder unterordnende Konjunktion, Adjektiv oder Adverb.
// Keine Träger: Negation (nicht), Artikelwörter und determinative bzw. relative Pronomen (welch-, dies-, jen-, jed-, manch-,
// kein-, all-, solch-). Ist der Träger unklar (der Stamm hat sowohl Träger- als auch Nicht-Träger-Lesart), bleibt es still.
// Rückgabe: 'traeger' und 'unklar' (still), 'kein-traeger' (Befund), 'unbekannt' (keine Aussage, die übrigen Regeln entscheiden), null (kein X’s).
const KEIN_TRAEGER = new Set(
  [
    'nicht',
    'des',
    'ein',
    'eine',
    'einer',
    'eines',
    'einen',
    'einem',
    'welch',
    'welche',
    'welcher',
    'welches',
    'welchen',
    'welchem',
    'dies',
    'diese',
    'dieser',
    'dieses',
    'diesen',
    'diesem',
    'jen',
    'jene',
    'jener',
    'jenes',
    'jenen',
    'jenem',
    'jed',
    'jede',
    'jeder',
    'jedes',
    'jeden',
    'jedem',
    'manch',
    'manche',
    'mancher',
    'manches',
    'manchen',
    'manchem',
    'kein',
    'keine',
    'keiner',
    'keines',
    'keinen',
    'keinem',
    'all',
    'alle',
    'aller',
    'alles',
    'allen',
    'allem',
    'solch',
    'solche',
    'solcher',
    'solches',
    'solchen',
    'solchem',
  ].map(lowerKey)
);
// RK24b N3a (Opus): Artikel, die zugleich Demonstrativ- oder Relativpronomen sind: die Lesart ist unklar, deshalb still.
const UNKLAR_WORT = new Set(['der', 'die', 'das', 'dem', 'den', 'denen'].map(lowerKey));
const TRAEGER_WORT = new Set(
  [
    // Fragewörter
    'wer',
    'wen',
    'wem',
    'was',
    'wie',
    'wo',
    'wann',
    'warum',
    'wieso',
    'weshalb',
    'wohin',
    'woher',
    'wozu',
    'womit',
    'wodurch',
    'wobei',
    'wonach',
    'wovon',
    'worauf',
    'woran',
    'wofür',
    'wogegen',
    // Indefinitpronomen (RK24b N3a: man trägt das es-Klitikon)
    'man',
    // Personalpronomen
    'ich',
    'du',
    'er',
    'sie',
    'es',
    'wir',
    'ihr',
    'mich',
    'dich',
    'ihn',
    'uns',
    'euch',
    'mir',
    'dir',
    'ihm',
    'ihnen',
    // unterordnende Konjunktionen
    'wenn',
    'ob',
    'als',
    'dass',
    'weil',
    'obwohl',
    'obgleich',
    'damit',
    'falls',
    'sofern',
    'sobald',
    'solange',
    'während',
    'nachdem',
    'bevor',
    'bis',
    'seit',
    'seitdem',
    'ehe',
    'indem',
    'sodass',
    'soweit',
    'zumal',
    'da',
  ].map(lowerKey)
);
// Lesartentags mit Träger: finite Verbformen (Person, Imperativ oder Hilfsverb), Personal- und Reflexivpronomen, Adjektive,
// Adverbien und unterordnende Konjunktionen. Nomen (SUB, EIG), Negation (NEG), Präpositionen (PRP), Partikeln und
// nebenordnende Konjunktionen (KON:NEB) tragen kein es-Klitikon.
const TRAEGER_TAG = /^(?:VER:(?!INF|PA)|PRO:(?:PER|REF)|ADJ|ADV|KON:UNT)/u;
const NICHT_TRAEGER_TAG = /^(?:SUB|EIG|NEG|ART)/u;
export function klitikonEntscheidung(word, dialectCheck = null) {
  const wort = String(word).normalize('NFC');
  // Speller-genre package (KLITIK-S): preposition + 'm for "dem" (mit'm, bei'm, zu'm). The base form is checked: only a preposition carries the clitic.
  const mDem = /^(\p{Ll}[\p{L}\p{M}-]*)['’]m$/u.exec(wort);
  if (mDem) return praepositionMitDem(mDem[1], dialectCheck) ? 'traeger' : 'unbekannt';
  const m = /^(\p{L}[\p{L}\p{M}-]*)['’]s$/u.exec(wort);
  if (!m) return null;
  const stamm = m[1];
  const klein = stamm.toLocaleLowerCase('de-DE');
  if (KEIN_TRAEGER.has(klein)) return 'kein-traeger';
  if (UNKLAR_WORT.has(klein)) return 'unklar';
  if (typeof dialectCheck?.lesarten !== 'function' || typeof dialectCheck?.valid !== 'function') return 'unbekannt';
  if (!dialectCheck.valid(klein)) return 'unbekannt';
  if (TRAEGER_WORT.has(klein)) return 'traeger';
  if (PARTIKELN.has(klein)) return 'unklar'; // RK24b N3c (Opus): Partikeln sind still
  const tags = dialectCheck.lesarten(stamm);
  if (!Array.isArray(tags) || tags.length === 0) return 'unbekannt';
  if (tags.some((tag) => TRAEGER_TAG.test(String(tag)))) return 'traeger';
  // Nur Nomen, Negation und Artikel ohne Trägerlesart sind kein Träger. Alle übrigen Lesarten (Präposition, Partikel,
  // Indefinitpronomen u. a.) sind in den Opus-Listen nicht geregelt und bleiben beim bisherigen Verhalten (unbekannt).
  return tags.every((tag) => NICHT_TRAEGER_TAG.test(String(tag))) ? 'kein-traeger' : 'unbekannt';
}
/** The base form of X'm is a valid preposition (readings of the morphology; without them nothing is known and the finding stays). */
function praepositionMitDem(stamm, dialectCheck) {
  if (typeof dialectCheck?.lesarten !== 'function' || typeof dialectCheck?.valid !== 'function') return false;
  if (stamm.length < 2 || !dialectCheck.valid(stamm)) return false;
  const tags = dialectCheck.lesarten(stamm);
  return Array.isArray(tags) && tags.length > 0 && tags.some((tag) => /^PRP/u.test(String(tag)));
}

/** Kompatibilität: true, wenn X’s als Genitiv-Apostroph-Befund bleibt (großgeschriebener Stamm ohne Träger). */
export function genitivApostroph(text, token, dialectCheck = null) {
  const wort = String(token.word).normalize('NFC');
  const stamm = wort.replace(/['’]s$/u, '');
  if (stamm === wort || !/^\p{Lu}/u.test(stamm)) return false;
  return !['traeger', 'unklar'].includes(klitikonEntscheidung(wort, dialectCheck));
}

/**
 * speller-genre (GEN-MUND): personal pronouns in phonetic spelling (mi, di, ea, eam ...), a closed class with the standard pronoun of each. Such a short form
 * is also a typo of a common word (mi for mit), so it is admitted only in a sentence that holds another colloquial form (a cluster), never alone.
 */
const LAUTSCHRIFT_PRONOMEN = Object.freeze(
  new Map([
    ['mi', 'mich'],
    ['di', 'dich'],
    ['si', 'sich'],
    ['ea', 'er'],
    ['eam', 'ihm'],
    ['eana', 'ihnen'],
    ['ihna', 'ihnen'],
    ['mia', 'wir'],
    ['enk', 'euch'],
  ])
);

/** Token start offsets inside direct speech, by span index. */
function inSpan(spans, offset) {
  return spans.some((span) => offset >= span.start && offset < span.end);
}

// Frequent valid neighbour of an apostrophe stem (one edit away), not an expansion base.
function frequentNeighbour(stem, bases, { valid, rank }) {
  const low = stem.toLocaleLowerCase('de-DE');
  const alphabet = 'abcdefghijklmnopqrstuvwxyzäöüß';
  const tries = new Set();
  for (let i = 0; i <= low.length; i++) {
    for (const ch of alphabet) {
      if (i < low.length) tries.add(low.slice(0, i) + ch + low.slice(i + 1));
      tries.add(low.slice(0, i) + ch + low.slice(i));
    }
    if (i < low.length) tries.add(low.slice(0, i) + low.slice(i + 1));
  }
  tries.delete(low);
  for (const candidate of tries) {
    if (bases.includes(candidate)) continue;
    if (rank(candidate) >= FREQUENT_RANK && valid(candidate)) return candidate;
  }
  return null;
}

// Automatic apostrophe rule for one token (word, optional trailing apostrophe in the text, or a clitic 's).
function automaticElision(form, { valid, rank }) {
  const apostrophe = form.lastIndexOf("'");
  if (apostrophe < 0) return null;
  const stem = form.slice(0, apostrophe);
  const clitic = form.slice(apostrophe + 1);
  if (clitic && clitic !== 's') return null;
  if (!stem) return null;
  const bases = clitic ? [stem] : [`${stem}e`, `${stem}en`, `${stem}st`, `${stem}t`, stem];
  const baseOk = bases.some((base) => valid(base));
  if (!baseOk) return null;
  if (valid(stem)) return 'elision-auto';
  return frequentNeighbour(stem, bases, { valid, rank }) ? null : 'elision-auto';
}

/**
 * Accepted token offsets inside direct speech with the reason. Tokens are tokenizeWords() results (word, startOffset,
 * endOffset). Returns a Map: startOffset -> 'dialect-list' | 'elision-curated' | 'elision-auto'.
 * dialectCheck = { valid(word) -> boolean, rank(word) -> number } enables the automatic rule only.
 * speechSpans: the speech spans of the context decision of this text (spelling-context.mjs); without them the one run is asked with redeStart.
 */
export function acceptedDialectTokens(
  text,
  tokens,
  { enabled = false, dialectCheck = null, redeStart = null, speechSpans = null } = {}
) {
  const accepted = new Map();
  if (!normalizeDialectSetting(enabled)) return accepted;
  const value = String(text ?? '');
  const spans = speechSpans ?? directSpeechSpans(value, { redeStart });
  const tokenListe = Array.isArray(tokens) ? tokens : [];
  for (let index = 0; index < tokenListe.length; index++) {
    const token = tokenListe[index];
    if (!inSpan(spans, token.startOffset)) continue; // RK24b N1: Klitikon außerhalb der Rede entscheidet klitikonEntscheidung
    const key = lowerKey(token.word);
    if (DIALECT_WORDS.has(key)) {
      accepted.set(token.startOffset, 'dialect-list');
      continue;
    }
    if (APOKOPE.has(key)) {
      accepted.set(token.startOffset, 'elision-curated');
      continue;
    }
    // Apostrophe after the token (hab', is', ham'): the elision is written after the word.
    const after = value[token.endOffset];
    const afterNext = value[token.endOffset + 1];
    if (APOSTROPHES.includes(after) && !/\p{L}/u.test(afterNext ?? '')) {
      const form = `${key}'`;
      if (ELISIONS.has(form)) {
        accepted.set(token.startOffset, 'elision-curated');
        continue;
      }
      if (dialectCheck && automaticElision(form, dialectCheck)) {
        accepted.set(token.startOffset, 'elision-auto');
        continue;
      }
    }
    // Clitic 's after the token: the token itself is "'s" (leading apostrophe) or the word carries it (geht's).
    const before = value[token.startOffset - 1];
    if (key === 's' && APOSTROPHES.includes(before)) {
      accepted.set(token.startOffset, 'elision-curated');
      continue;
    }
    if (token.word.includes("'") || token.word.includes('’')) {
      // Paket 8b: Klitikum mit „es“ in wörtlicher Rede (Dir’s, Wenn’s) ist eine Elision wie die übrigen der Liste.
      if (klitikumStamm(token.word)) {
        accepted.set(token.startOffset, 'elision-curated');
        continue;
      }
      // RK24b N1: Klitikon-Entscheidung (klitikonEntscheidung) wirkt über runHunspellProvider und acceptedDialectWord.
      if (ELISIONS.has(key)) {
        accepted.set(token.startOffset, 'elision-curated');
        continue;
      }
      if (/'s$/.test(key) && APOKOPE.has(key.slice(0, -2))) {
        accepted.set(token.startOffset, 'elision-curated');
        continue;
      }
      if (dialectCheck && gPraefix(key, dialectCheck)) {
        accepted.set(token.startOffset, 'elision-auto');
        continue;
      }
      if (dialectCheck && automaticElision(key, dialectCheck)) {
        accepted.set(token.startOffset, 'elision-auto');
        continue;
      }
    }
    // RK24-2 (T1): Umgangsform eines bekannten Wortes über ein Bildungsmuster (kommste, holn, ne, aufm …); nur mit Lexikonprüfung.
    if (dialectCheck && typeof dialectCheck.valid === 'function') {
      const muster = umgangsformMuster(token.word, {
        valid: dialectCheck.valid,
        rank: dialectCheck.rank,
        satzanfang: atSentenceStart(value, token.startOffset),
        prev: nachbarWort(value, token, tokenListe[index - 1], spans),
        next: nachbarWort(value, token, tokenListe[index + 1], spans),
      });
      if (muster !== null) accepted.set(token.startOffset, `umgangsform-${muster}`);
    }
  }
  // GEN-MUND: pronoun forms in phonetic spelling, only in a sentence that holds another admitted colloquial form. The sentence (not the whole speech) is the
  // unit, so the verdict does not depend on how much of a long speech a live piece or an F7 window sees.
  if (dialectCheck && typeof dialectCheck.valid === 'function') {
    const sentenceKey = (offset) => {
      const index = spans.findIndex((span) => offset >= span.start && offset < span.end);
      if (index < 0) return null;
      let start = offset;
      while (start > spans[index].start && !/[.!?…]/u.test(value[start - 1])) start--;
      return `${index}:${start}`;
    };
    const clustered = new Set();
    for (const token of tokenListe) {
      if (!accepted.has(token.startOffset)) continue;
      const key = sentenceKey(token.startOffset);
      if (key !== null) clustered.add(key);
    }
    for (const token of tokenListe) {
      if (accepted.has(token.startOffset)) continue;
      const standard = LAUTSCHRIFT_PRONOMEN.get(lowerKey(token.word));
      if (standard === undefined || !dialectCheck.valid(standard)) continue;
      if (/^\p{Lu}/u.test(token.word) && !atSentenceStart(value, token.startOffset)) continue;
      const key = sentenceKey(token.startOffset);
      if (key !== null && clustered.has(key)) accepted.set(token.startOffset, 'pronomen-laut');
    }
  }
  return accepted;
}

// RK24-2: Nachbarwort für die Pronomenposition (Se, de): dieselbe Rede, nur Leerraum dazwischen; sonst null.
function nachbarWort(text, anker, nachbar, spans) {
  if (!anker || !nachbar) return null;
  const [links, rechts] = anker.startOffset < nachbar.startOffset ? [anker, nachbar] : [nachbar, anker];
  if (!/^\s+$/u.test(text.slice(links.endOffset, rechts.startOffset))) return null;
  if (!inSpan(spans, nachbar.startOffset)) return null;
  return nachbar.word;
}

/**
 * Word-level variant for callers without token offsets (spelling batch): the curated word, the curated elision or, with
 * dialectCheck, the automatic apostrophe rule. The caller decides that the word occurs inside direct speech only.
 */
export function acceptedDialectWord(word, { dialectCheck = null } = {}) {
  const entscheidung = klitikonEntscheidung(word, dialectCheck); // RK24b N1
  if (entscheidung === 'traeger' || entscheidung === 'unklar') return 'klitikon';
  if (entscheidung === 'kein-traeger') return null;
  const key = lowerKey(word);
  if (DIALECT_WORDS.has(key)) return 'dialect-list';
  if (ELISIONS.has(key) || APOKOPE.has(key)) return 'elision-curated';
  if ((key.includes("'") || key.includes('’')) && dialectCheck && gPraefix(key, dialectCheck)) return 'elision-auto';
  if ((key.includes("'") || key.includes('’')) && dialectCheck) {
    const auto = automaticElision(key, dialectCheck);
    if (auto) return auto;
  }
  // RK24-2 (T1): Bildungsmuster ohne Kontext (Pronomen Se/de brauchen den Satz und bleiben hier außen vor).
  if (dialectCheck && typeof dialectCheck.valid === 'function') {
    const muster = umgangsformMuster(word, {
      valid: dialectCheck.valid,
      rank: dialectCheck.rank,
      satzanfang: /^\p{Lu}/u.test(String(word)),
      prev: null,
      next: null,
    });
    if (muster !== null && muster !== 'pronomen') return `umgangsform-${muster}`;
  }
  return null;
}

/** Region tags of a curated dialect word, or null. */
export function dialectRegionsOf(word) {
  return DIALECT_WORDS.get(lowerKey(word))?.regions ?? null;
}

/** Curated dialect words and elisions, with counts per region (for the report and the settings UI text). */
export function dialectListSummary() {
  const perRegion = Object.fromEntries(Object.keys(DIALECT_REGIONS).map((region) => [region, 0]));
  for (const row of DIALECT_WORDS.values())
    for (const region of row.regions) perRegion[region] = (perRegion[region] ?? 0) + 1;
  return Object.freeze({
    words: DIALECT_WORDS.size,
    notValidInOrthos: [...DIALECT_WORDS.values()].filter((row) => row.orthos === 'not-valid').length,
    elisions: ELISIONS.size,
    perRegion: Object.freeze(perRegion),
  });
}
