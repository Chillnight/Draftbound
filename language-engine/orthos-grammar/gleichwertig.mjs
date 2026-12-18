// W7-GrammatikEngine: fachliche Gleichwertigkeit für die Deduplizierung (Owner Paket G, Aufgabe PG-2, Runde 2) – vorbehaltlich C0.
// Bestandsregeln und Orthos-Regeln gelten nur dann als gleichwertig, wenn das Paar in GLEICHWERTIG steht, der Ort überlappt
// und beide Befunde dasselbe findingKind tragen (DATENVERTRAG.md §2.4, SCHNITTSTELLEN.md §1). Ausnahme nach Abnahme PG2-01
// (reports/pg-2/ABNAHME.md): Ein Paar mit ueberArten: true beschreibt dasselbe Fehlerbild. Dort ersetzt der Orthos-Befund den
// Bestandsbefund am gleichen Ort auch bei anderer Befundart, nur wenn orthosGrammar aktiv ist (Orthos-Befunde entstehen nur dann).
// Die Tabelle ist die einzige Quelle für solche Paare; im Code steht keine Sonderregel. Gleiche Kommas (gleicher Einfügepunkt)
// prüft engine.mjs unabhängig davon. Nicht gelistete Paare bleiben bei der allgemeinen Regel „nie über findingKind“ (PG2-03).
export const ORTHOS_GRAMMAR_PROVIDER = 'orthos-grammar';

// Ausdrücklich gelistete Paare. Jedes Paar ist von der technischen Leitung entschieden; Grundlage ist die Überschneidungsmessung
// in reports/pg-2/ueberschneidung.md (Paarnummern dort). Stand: zehn Paare (sieben aus Runde 3, dazu GL-P2, GL-7b und das Speller-Paar
// RK24-P19). Die Paare 12 und 15 bis 21 sind „nein“ und stehen bewusst nicht in der Tabelle. Neue Paare nur nach Entscheidung der
// technischen Leitung. Jede Bestandsregel hat hier höchstens eine Orthos-Regel: Die Tabelle ist auch die Grundlage der Migration gespeicherter
// Einstellungen (migration/). Trifft eine Bestandsregel mehrere Kernregeln, steht sie als Zeile in responsibility.mjs.
export const GLEICHWERTIG = Object.freeze([
  Object.freeze({
    bestand: 'DB-DE-GRAMMAR-0021',
    orthos: 'OG-DE-VERB-0006',
    thema: 'Ersatzinfinitiv nach Modalverb im Perfekt',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-DE-CTX-0002',
    orthos: 'OG-DE-STELLUNG-0002',
    thema: 'Verbstellung im Nebensatz',
    ueberArten: true,
  }),
  Object.freeze({
    bestand: 'DB-DE-DIALOG-0001',
    orthos: 'OG-DE-KOMMA-0006',
    thema: 'Komma nach wörtlicher Rede vor dem Begleitsatz (Paar 01)',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-DE-GRAMMAR-0001',
    orthos: 'OG-DE-KONTEXT-0001',
    thema: 'das statt dass vor einem Nebensatz (Paar 10)',
    ueberArten: true,
  }),
  Object.freeze({
    bestand: 'DB-TYPO-0011',
    orthos: 'OG-DE-ZEICHEN-0001',
    thema: 'Bindestrich mit Leerzeichen statt Gedankenstrich (GL-P2 Runde 2, Entscheidung Opus)',
    ueberArten: true,
  }),
  Object.freeze({
    bestand: 'DB-DE-ORTHO-0022',
    orthos: 'OG-DE-ORTHO-0009',
    thema: 'Großschreibung in festen Verbindungen/substantiviertes Adjektiv (GL-7b, Entscheidung Opus)',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-DE-COMMA-0007',
    orthos: 'OG-DE-KOMMA-0001',
    thema: 'Komma vor einem Relativsatz (Paar 11)',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-DE-GRAMMAR-0019',
    orthos: 'OG-DE-KASUS-0001',
    thema: 'Dativobjekt nach Verben wie schadet (Paar 13)',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-DE-GRAMMAR-0030',
    orthos: 'OG-DE-VERB-0002',
    thema: 'Hilfsverbwahl sein bei gegangen (Paar 14)',
    ueberArten: false,
  }),
  Object.freeze({
    bestand: 'DB-LEX-SPELL-0001',
    orthos: 'OG-DE-VERB-0008',
    thema:
      'Unbekannte Praeteritum- oder Partizipform (RK24-P19, Speller-Vorrang; Auflage Opus). Seit RK24e entscheidet für Paare mit dem Speller das Fehlerbild (FEHLERBILD_KLASSEN), nicht das Paar; der Eintrag bleibt als Verweis.',
    ueberArten: true,
  }),
]);

// RK24e R2 (Nacharbeit zu RK24c/d): Fehlerbild-Klassen. Das Zusammenführen von Rechtschreib- und Grammatikbefund folgt dem Fehlerbild, nicht dem
// Wort: Ein Orthos-Befund aus einer der Klassen, dessen Spanne das vom Speller markierte Wort enthält und dessen Ersetzungen dieses Wort nicht
// mehr enthalten, korrigiert das Wort mit (laufte → lief, am gutesten → am besten). Es entsteht ein gemeinsamer Befund: der Grammatikvorschlag
// bleibt mit seiner Spanne, die Speller-Vorschläge für dieses Wort entfallen. Nicht zusammengeführt wird bei bloßer Überlappung, bei einem
// Nachbarfehler (ein zweites markiertes Wort in der Spanne, das die Ersetzung unverändert übernimmt) und wenn die Grammatikregel nicht
// meldet (Modus aus, Grammatik deaktiviert). Neue Fälle kommen als Klasse oder Regel in diese Tabelle, nie als Wortpaar.
export const SPELLER_REGEL = 'DB-LEX-SPELL-0001';
export const FEHLERBILD_KLASSEN = Object.freeze([
  Object.freeze({
    klasse: 'verbform',
    thema:
      'Falsche Verbform aus geschlossenen Stammformentabellen: schwache statt starke Flexion oder falsches Partizip (laufte, kommte, gegangt, seie, habte)',
    // Nicht in dieser Klasse: VERB-0003 (eigene Klasse partizip-ge, nur ge…t) und VERB-0010. Sie arbeiten nach Lexikonform ohne Tabelle (arbeitte, breitte, gebringt); dieselbe unbekannte Form
    // kann dort ein Tippfehler eines anderen Wortes sein (breitte: breite). Die Speller-Vorschläge bleiben dann stehen (Messung e4: Verlust bei Zusammenführung).
    regeln: Object.freeze(['OG-DE-VERB-0008', 'OG-DE-VERB-0014', 'OG-DE-VERB-0025']),
  }),
  Object.freeze({
    klasse: 'partizip-ge',
    thema:
      'Falsches Partizip II aus ge- plus Stamm der 3. Person (gebringt, gedenkt, gerennt statt gebracht): RK24-REST. VERB-0003 arbeitet nach Lexikonform; die Klasse gilt nur für Wörter der Form ge… auf -t, die Ersetzung korrigiert das Wort.',
    regeln: Object.freeze(['OG-DE-VERB-0003']),
    wortmuster: /^ge\p{L}+t$/u,
  }),
  Object.freeze({
    klasse: 'steigerung',
    thema:
      'Falsche Steigerung, auch suppletiver Adjektive (gut, besser, best-: am gutesten, am bestesten, gerner, guteres)',
    regeln: Object.freeze(['OG-DE-KONGRUENZ-0050', 'OG-DE-KONGRUENZ-0051']),
  }),
]);

/** Wörter eines Textes (Buchstaben, Ziffern und Kombinationszeichen), als Menge für den Vergleich. */
function wortMenge(text) {
  return new Set(
    String(text ?? '')
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter(Boolean)
  );
}

/**
 * Klasse des Fehlerbilds, in der ein Orthos-Befund mit Ersetzung das vom Speller markierte Wort mitkorrigiert, sonst null.
 * grammatik: { ruleId, start, end, replacements: string[] } (Spanne und Ersetzungen des Grammatikbefunds, Offsets wie beim Wort);
 * wort: { start, end, word } (vom Speller markiertes Wort). Reine Funktion ohne Text- und Lexikonzugriff.
 */
export function fehlerbildKlasse(grammatik, wort) {
  const klasse = FEHLERBILD_KLASSEN.find((k) => k.regeln.includes(grammatik?.ruleId));
  if (!klasse || typeof wort?.word !== 'string' || !wort.word) return null;
  if (klasse.wortmuster && !klasse.wortmuster.test(wort.word)) return null;
  if (![grammatik.start, grammatik.end, wort.start, wort.end].every(Number.isSafeInteger)) return null;
  if (!(grammatik.start <= wort.start && wort.end <= grammatik.end)) return null; // Spanne muss das Wort enthalten, Überlappung allein genügt nicht
  const ersetzungen = (grammatik.replacements ?? []).filter((value) => typeof value === 'string' && value);
  if (!ersetzungen.length) return null;
  // Das Wort muss in jeder Ersetzung fehlen; übernimmt eine Ersetzung es unverändert, bleibt es ein eigener (Nachbar-)Fehler.
  if (ersetzungen.some((value) => wortMenge(value).has(wort.word))) return null;
  return klasse.klasse;
}

const FINDING_KINDS = Object.freeze(['error', 'option', 'hint', 'style']);

/**
 * findingKind eines Befunds. Orthos-Befunde tragen es; Bestandsbefunde leiten es aus dem Schweregrad ab (DATENVERTRAG §3):
 * error und warning sind Fehler, info ist eine Option, suggestion ist ein Hinweis, bei Stilkategorien ein Stilbefund.
 * Die Abbildung ist mit ABNAHME PG2-02 bestätigt.
 */
export function findingKindOf(issue) {
  if (FINDING_KINDS.includes(issue?.findingKind)) return issue.findingKind;
  switch (issue?.severity) {
    case 'error':
    case 'warning':
      return 'error';
    case 'info':
      return 'option';
    case 'suggestion':
      return ['STYLE', 'FICTION_STYLE'].includes(issue.category) ? 'style' : 'hint';
    default:
      return 'hint';
  }
}

/** Eintrag der Tabelle für ein Befundpaar (Regel-IDs in beliebiger Reihenfolge), sonst undefined. */
export function paarEintrag(a, b) {
  return GLEICHWERTIG.find(
    (p) => (a?.ruleId === p.bestand && b?.ruleId === p.orthos) || (a?.ruleId === p.orthos && b?.ruleId === p.bestand)
  );
}

/** Befundpaar mit dem Speller (DB-LEX-SPELL-0001): Hier entscheidet das Fehlerbild (Klasse, Spanne enthält das Wort, Ersetzung korrigiert es). */
function istSpellerPaar(a, b) {
  return a?.ruleId === SPELLER_REGEL || b?.ruleId === SPELLER_REGEL;
}

/** Ist das Befundpaar in GLEICHWERTIG geführt? Ort und findingKind prüft der Aufrufer. Paare mit dem Speller gelten nur nach Fehlerbild. */
export function gleichwertigesPaar(a, b) {
  if (istSpellerPaar(a, b)) return fehlerbildPaar(a, b) !== null;
  return paarEintrag(a, b) !== undefined;
}

/** Gelistetes Paar mit ueberArten: true (PG2-01). Ort und Aktivität von orthosGrammar prüft der Aufrufer. Paare mit dem Speller gelten nur nach Fehlerbild. */
export function paarUeberArten(a, b) {
  if (istSpellerPaar(a, b)) return fehlerbildPaar(a, b) !== null;
  return paarEintrag(a, b)?.ueberArten === true;
}

/**
 * RK24e R2: Befundpaar Speller (DB-LEX-SPELL-0001) und Orthos-Grammatik, das dasselbe Fehlerbild beschreibt (Klasse), sonst null.
 * Die Befunde haben die Felder der Engine (ruleId, provider, startOffset, endOffset, expected, replacements als Objekte mit value).
 * Beide Befunde müssen Fehler sein; der Orthos-Befund muss eine Ersetzung tragen, die das markierte Wort nicht mehr enthält.
 */
export function fehlerbildPaar(a, b) {
  const speller = a?.ruleId === SPELLER_REGEL ? a : b?.ruleId === SPELLER_REGEL ? b : null;
  const grammatik = speller === a ? b : a;
  if (!speller || !grammatik || grammatik.provider !== ORTHOS_GRAMMAR_PROVIDER) return null;
  if (findingKindOf(speller) !== 'error' || findingKindOf(grammatik) !== 'error') return null;
  return fehlerbildKlasse(
    {
      ruleId: grammatik.ruleId,
      start: grammatik.startOffset,
      end: grammatik.endOffset,
      replacements: (grammatik.replacements ?? []).map((r) => (typeof r === 'string' ? r : r?.value)),
    },
    { start: speller.startOffset, end: speller.endOffset, word: speller.expected }
  );
}
