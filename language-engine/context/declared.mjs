// W7-GrammatikEngine: Deklarierte Wörter, JS-Seite (Owner Paket C, Aufgabe M2-C2), vorbehaltlich C0.
// F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1.
// Baut aus Welteinträgen (Titel, forms, plural), Projektwörtern und persönlichen Wörtern die Deklarationsmenge, die der
// Kern über set_declared übernimmt (lexical/declared.rs). Semantik wie language-engine/lexicons.mjs resolveLexiconEntry:
// Schlüssel = languageFold(Wort); je Schlüssel gewinnt die höchste Priorität (world-entry > project-word > personal-word),
// bei Gleichstand die erste Angabe. Deklariert wird die Zeichenkette selbst (B6), sofern sie ein einzelnes Wort ist;
// Mehrwortphrasen und Steuerzeichen treffen kein Wort und fallen weg.
// Keine erfundene Flexion: nur Titel, forms und plural der Welteinträge; keine generierten Formen (project-forms.mjs).
// Revision: FNV-1a 32 mit zwei Ausgangsbasen über die sortierten Gewinnerzeilen (siehe declaredRevision).
import { languageFold } from '../lexicons.mjs';

/** FNV-1a 32 Bit (gleiche Funktion wie Rust lexical::fnv1a32; lokal, damit kein Modulzyklus mit lexical.mjs entsteht). */
function fnv1a32(bytes, basis = 0x811c9dc5) {
  let h = basis >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Schlüssel eines Wortes in der Deklarationsmenge (languageFold der Referenz, Region de-AT; de-DE/de-CH gleich). */
export function declaredKey(word) {
  return languageFold(word, 'de-AT');
}

/** Priorität je Quelle (höher gewinnt). */
export const DECLARED_PRIORITY = Object.freeze({ 'world-entry': 3, 'project-word': 2, 'personal-word': 1 });
/** Grenzen (CONTEXT-DATENVERTRAG §8/§11, Vertragsvorschlag F2-03). */
export const DECLARED_LIMITS = Object.freeze({
  entryUtf16: 100,
  personalEntries: 20_000,
  totalEntries: 60_000,
  bytes: 4 * 1024 * 1024,
});
/** Zweite FNV-Ausgangsbasis der 64-Bit-Revision (wie lexical::declared::FNV_BASIS_ALT im Kern). */
export const DECLARED_FNV_BASIS_ALT = 0x9e3779b9;
/** Fehlercodes des Kerns (set_declared) auf Namen. */
export const DECLARED_KERNEL_ERRORS = Object.freeze({
  '-2': 'DECLARED_NOT_INITIALIZED',
  '-10': 'DECLARED_FORMAT',
  '-11': 'DECLARED_SOURCE',
  '-12': 'DECLARED_ENTRY_TOO_LONG',
  '-13': 'PERSONAL_WORDS_LIMIT',
  '-14': 'DECLARED_TOTAL_LIMIT',
  '-15': 'DECLARED_BYTES_LIMIT',
});

const encoder = new TextEncoder();
const CONTROL = /[\u0000-\u001f]/u;

function fail(code, message = code) {
  const err = new RangeError(message);
  err.code = code;
  return err;
}

function cleanPhrase(value) {
  return typeof value === 'string' ? value.normalize('NFC').trim() : '';
}

/**
 * Die Deklarationsform eines Eintrags: die Zeichenkette selbst (B6: „genau die Zeichenkette“), wenn sie ein einzelnes
 * Wort ist (ohne Leerraum und Steuerzeichen). Mehrwortphrasen und Steuerzeichen treffen kein Wort und werden nicht
 * deklariert; der Eintrag bleibt dadurch ohne Wirkung, ohne den Puffer zu verfälschen.
 */
function declaredWord(clean) {
  return /[\s\u0000-\u001f\u007f]/u.test(clean) ? null : clean;
}

/**
 * Gewinner der Deklarationen. Rückgabe: Liste { phrase, lemma, source, key } (je Schlüssel genau einer).
 * Fehler: RangeError mit code DECLARED_ENTRY_TOO_LONG (Wort über 100 Einheiten) bzw. DECLARED_TOTAL_LIMIT.
 */
export function collectDeclaredEntries({ world = [], projectWords = [], personalWords = [] } = {}) {
  const winners = new Map();
  const add = (value, source, lemmaOverride = null) => {
    const clean = cleanPhrase(value);
    if (!clean) return;
    const word = declaredWord(clean);
    if (word === null) return;
    if (word.length > DECLARED_LIMITS.entryUtf16)
      throw fail('DECLARED_ENTRY_TOO_LONG', 'declared entry longer than 100 UTF-16 units');
    const lemmaSource = lemmaOverride ?? clean;
    const lemma = CONTROL.test(lemmaSource) ? word : lemmaSource;
    const key = languageFold(word, 'de-AT');
    const previous = winners.get(key);
    if (previous && DECLARED_PRIORITY[previous.source] >= DECLARED_PRIORITY[source]) return;
    winners.set(key, { phrase: word, lemma, source, key });
  };
  for (const item of world) {
    if (!item || typeof item !== 'object' || typeof item.title !== 'string')
      throw new TypeError('world: Eintrag mit Titel erforderlich');
    const title = cleanPhrase(item.title);
    if (!title) continue;
    add(title, 'world-entry', title);
    for (const form of Array.isArray(item.forms) ? item.forms : []) {
      if (typeof form !== 'string') throw new TypeError('world forms: Text');
      add(form, 'world-entry', title);
    }
    if (typeof item.plural === 'string' && item.plural) add(item.plural, 'world-entry', title);
  }
  for (const word of projectWords) add(word, 'project-word');
  for (const word of personalWords) add(word, 'personal-word');
  const entries = [...winners.values()];
  if (entries.length > DECLARED_LIMITS.totalEntries)
    throw fail('DECLARED_TOTAL_LIMIT', 'more than 60000 declared entries');
  return entries;
}

/** Zeilenpuffer für set_declared: phrase TAB lemma TAB source TAB caseSensitive(0) LF je Eintrag. */
export function declaredBuffer(entries) {
  const text = entries.map((e) => `${e.phrase}\t${e.lemma}\t${e.source}\t0\n`).join('');
  return encoder.encode(text);
}

function compareBytes(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/**
 * Inhaltsrevision: FNV-1a 32 mit zwei Ausgangsbasen über die nach Bytes sortierten Zeilen
 *   source TAB phrase TAB lemma TAB caseSensitive TAB Sprache LF (Sprache fest "de").
 * Ergebnis: 16 Hex-Zeichen (gleich der Revision im Kern, lexical::declared::revision_of).
 */
export function declaredRevision(entries) {
  const lines = entries.map((e) => encoder.encode(`${e.source}\t${e.phrase}\t${e.lemma}\t0\tde\n`)).sort(compareBytes);
  const total = lines.reduce((n, l) => n + l.length, 0);
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const line of lines) {
    bytes.set(line, off);
    off += line.length;
  }
  return (
    fnv1a32(bytes).toString(16).padStart(8, '0') + fnv1a32(bytes, DECLARED_FNV_BASIS_ALT).toString(16).padStart(8, '0')
  );
}

/** Prüft die Grenzen des Puffers (Bytes) vor der Übergabe. */
export function assertDeclaredBufferSize(buffer) {
  if (buffer.length > DECLARED_LIMITS.bytes) throw fail('DECLARED_BYTES_LIMIT', 'declared buffer above 4 MiB');
  return buffer;
}

/** Kandidat-Metadaten eines deklarierten Wortes (Form der Projektwort-Sicht, unverändert). */
export function declaredCandidate(entry) {
  return Object.freeze({
    lemma: entry.lemma,
    tagRaw: '',
    pos: null,
    features: Object.freeze({}),
    source: entry.source,
    regions: Object.freeze({}),
    flags: 0,
  });
}
