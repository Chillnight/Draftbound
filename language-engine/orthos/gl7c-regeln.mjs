// W7-GrammatikEngine GL-7c (Speller-Präzision): feste Regeln der Speller-Schicht. Rein syntaktisch, ohne Lexikonzugriff,
// damit Engine (engine.mjs, compound.mjs, suggest.mjs) und Adapter (desktop/german-spelling.mjs) dieselben Tabellen nutzen.
//
// 1. Kürzel mit Punkt (Dr., Nr., Std., Abs., Hr., Ges., Mio., Mrd., Jh., Bd., Str.): Der Speller meldet das Wort mit dem Punkt
//    am Ende („Dr.“) nur dann nicht, wenn der Punkt folgt. Ohne Punkt bleibt „Dr“ ein Befund (GL-7b: Kürzel ohne Punkt waren
//    als Speller-Ausnahme gelöst und erzeugten 100 neu gültige Nachbarn, orthos-qa neighbours). Die Punktform ändert den
//    Artefaktbestand nicht; das neighbours-Gate prüft nur Wörter ohne Punkt.
//    Straßen-Abkürzungen „…str.“: Stamm (ohne „str“) muss gültig sein oder in der Liste STRASSE_STAMM stehen.
// 2. Berufs- und Personennomen als Erstglied (GL-7c, MERLIN): Die Rolle BEGIN wird für diese Nomen ergänzt, wenn das Wort in
//    der Region eigenständig gilt. Nur BEGIN, nie MIDDLE oder END.
// 3. Fugen-s-Pflicht (GL-7c, Glossar 05.29): Erstglied „Bahnhof“ mit einem Kopf aus BAHNHOF_KOEPFE ist ohne Fugen-s kein
//    gültiges Kompositum („Bahnhofhalle“ → „Bahnhofshalle“). Andere Köpfe (z. B. „Bahnhofplatz“) bleiben unverändert, weil
//    dafür keine sichere Fachbelegung vorliegt (reports/gl-7c/pruefliste.md).

import { KUERZEL_RPS } from './rps-regeln.mjs';

/** Abkürzungen, die nur mit folgendem Punkt gültig sind (Basis ohne Punkt). RP-S ergänzt usw., bzw., bzgl., … (rps-regeln.mjs). */
export const KUERZEL_MIT_PUNKT = Object.freeze(
  new Set(['Dr', 'Nr', 'Std', 'Abs', 'Hr', 'Ges', 'Mio', 'Mrd', 'Jh', 'Bd', 'Str', ...KUERZEL_RPS])
);

/** Stämme für „…str.“ (feste Liste aus GL-7b, bleibt zusätzlich zur Stammprüfung gültig). */
export const STRASSE_STAMM = Object.freeze(new Set(['Bahnhof', 'Friedrich', 'Regen', 'Haupt', 'Schiller']));

/** Berufs- und Personennomen, die als Erstglied (BEGIN) gelten, wenn sie eigenständig gültig sind (GL-7c). */
export const BERUF_ERSTGLIED = Object.freeze(
  new Set([
    'Müller',
    'Metzger',
    'Schneider',
    'Schmied',
    'Tischler',
    'Schreiner',
    'Gärtner',
    'Fleischer',
    'Maler',
    'Förster',
    'Hebamme',
    'Hebammen',
    'Schäfer',
  ])
);

/**
 * Darf ein Berufs-/Personennomen, das bei `end` endet, Erstglied sein? Der Rest muss mindestens drei Zeichen lang sein und mit
 * einem Konsonanten beginnen. So entstehen keine Scheinkomposita wie „Schmiedei“, „Malerhi“ oder „Malereis“ (gemessen mit
 * orthos-qa neighbours: „ei“, „hi“ und „eis“ sind kurze Substantive, die sonst als Endteil gelten).
 */
export function beginErlaubt(word, end) {
  if (word.length - end < 3) return false;
  return !VOKAL_ANFANG.test(word.charAt(end));
}
const VOKAL_ANFANG = /^[aeiouäöüAEIOUÄÖÜ]/u;

/** Köpfe, die nach „Bahnhof“ ein Fugen-s verlangen (Kleinschreibung). */
export const BAHNHOF_KOEPFE = Object.freeze([
  'halle',
  'gebäude',
  'vorsteher',
  'viertel',
  'uhr',
  'mission',
  'bereich',
  'personal',
]);

const LETTERS = /^\p{L}+$/u;

/**
 * Basis einer Punktform („Dr.“ → „Dr“, „Bahnhofstr.“ → „Bahnhofstr“), sonst null. Rein syntaktisch: die Gültigkeit des
 * Stamms prüft die Engine.
 */
export function kuerzelBasis(word) {
  if (typeof word !== 'string' || word.length < 3 || word.charCodeAt(word.length - 1) !== 46) return null;
  const base = word.slice(0, -1);
  if (KUERZEL_MIT_PUNKT.has(base)) return base;
  if (base.length >= 6 && base.endsWith('str') && LETTERS.test(base)) return base;
  return null;
}

/**
 * OT3 S2: Basis einer großgeschriebenen Punktform („Evtl.“ → „Evtl“), wenn die Kleinform mit Punkt („evtl.“) ein Kürzel der Daten ist, sonst null.
 * Ob die Form an einem Satzanfang steht, entscheidet der Aufrufer (speller-kontext.mjs).
 */
export function kuerzelBasisGross(word) {
  if (typeof word !== 'string' || word.length < 3) return null;
  const first = word.charAt(0);
  if (first === first.toLowerCase() || word.slice(1) !== word.slice(1).toLowerCase()) return null;
  return kuerzelBasis(first.toLowerCase() + word.slice(1)) === null ? null : word.slice(0, -1);
}

/**
 * F7b R1: the lower case abbreviation of the data whose capitalised spelling `word` is, without the full stop ("Bzw" → "bzw", "Inkl" → "inkl"),
 * else null. The class is the abbreviations of KUERZEL_MIT_PUNKT written in lower case (usw., bzw., ggf. …, rps-regeln.mjs); the capitalised ones
 * (Dr., Nr., Prof.) and the street forms (…str.) are not part of it.
 */
export function lowerCaseAbbreviationOf(word) {
  if (typeof word !== 'string' || word.length < 2) return null;
  const first = word.charAt(0);
  const lower = first.toLowerCase();
  if (first === lower || word.slice(1) !== word.slice(1).toLowerCase()) return null;
  const base = lower + word.slice(1);
  return KUERZEL_MIT_PUNKT.has(base) ? base : null;
}

/** Stamm einer „…str“-Basis (ohne die letzten drei Buchstaben), sonst null. */
export function strasseStammOf(base) {
  if (typeof base !== 'string' || !base.endsWith('str') || base.length < 6) return null;
  return base.slice(0, -3);
}

/** Verletzt die Form die Fugen-s-Pflicht nach „Bahnhof“? */
export function fugenSVerletzt(word) {
  // Schneller Ausschluss ohne Kleinschreibung (diese Prüfung läuft bei jeder Gültigkeitsprüfung): nur „b…“ mit mindestens 8 Zeichen.
  if (typeof word !== 'string' || word.length < 8) return false;
  const first = word.charCodeAt(0);
  if (first !== 66 && first !== 98) return false;
  const low = word.toLowerCase();
  if (!low.startsWith('bahnhof')) return false;
  const rest = low.slice(7);
  return BAHNHOF_KOEPFE.some((head) => rest.startsWith(head));
}
