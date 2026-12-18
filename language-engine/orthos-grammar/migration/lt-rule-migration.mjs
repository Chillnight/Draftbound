// W7-GrammatikEngine, Paket G (PG-6, G-6): Regel-ID-Migration nach DATENVERTRAG.md §8 (Owner Paket G, vorbehaltlich C0).
// Die Tabelle lt-rule-map.json (formatVersion 2) ordnet jede LT-Regel-ID und die portierten DB-DE-IDs einem Status zu.
// - LT-IDs: Nur `equivalent` wird automatisch ersetzt (disabledRules und ignoredIssues[].ruleId; scope, sceneId und expected
//   bleiben). Alle übrigen LT-Einträge bleiben unverändert, inert und einzeln sichtbar. Ihre Wirkung wird nicht auf eine neue
//   OG-Regel übertragen. Für LT-IDs ist derzeit kein Eintrag als equivalent geführt.
// - DB-IDs mit `equivalent` sind Gleichwertigkeitspaare (GLE-11, Befund N2; PG-2 gleichwertig.mjs). Wird eine Seite des Paares
//   abgeschaltet oder ignoriert, gilt das auch für die andere. Die DB-Regel läuft unter ihrer ID weiter, deshalb wird die ID
//   ergänzt und nicht ersetzt. Ein Eintrag mit gleicher ID (unverändert portiert) ist keine Ersetzung.
// Idempotent: zweimal angewendet ergibt dasselbe wie einmal. Es wird nichts gelöscht; die Eingaben bleiben unverändert.
import { readFileSync } from 'node:fs';

export const LT_RULE_MAP_FORMAT = 'orthos-grammar-lt-map';
export const LT_RULE_MAP_FORMAT_VERSION = 2;
/** Grenzen der bestehenden Validatoren in language-project.mjs (DATENVERTRAG §8): Ergänzungen halten sie ein. */
export const DISABLED_RULES_GRENZE = 2000;
export const IGNORED_ISSUES_GRENZE = 10000;

const STATUS = new Set(['equivalent', 'broader', 'narrower', 'merged', 'retired']);
const ZIEL_STATUS = new Set(['equivalent', 'broader', 'narrower', 'merged']);
const ZIEL_RX = /^(OG-DE-[A-Z]+-\d{4}|DB-[A-Z0-9-]+)$/u;

/** Prüft Format, Felder und Eindeutigkeit der Tabelle. Fehler wirft die Funktion, sie gibt sonst die Tabelle zurück. */
export function pruefeRegelTabelle(tabelle) {
  if (
    !tabelle ||
    typeof tabelle !== 'object' ||
    tabelle.format !== LT_RULE_MAP_FORMAT ||
    tabelle.formatVersion !== LT_RULE_MAP_FORMAT_VERSION ||
    !Array.isArray(tabelle.entries)
  ) {
    throw new Error('Regel-Migrationstabelle: Format oder Version unbekannt');
  }
  const gesehen = new Set();
  for (const e of tabelle.entries) {
    if (!e || typeof e !== 'object') throw new Error('Regel-Migrationstabelle: Eintrag ist kein Objekt');
    const hatLt = typeof e.lt === 'string';
    const hatDb = typeof e.db === 'string';
    if (hatLt === hatDb) throw new Error('Regel-Migrationstabelle: Eintrag braucht genau einen Schlüssel lt oder db');
    const wert = hatLt ? e.lt : e.db;
    if (wert.length < 4 || wert.length > 150) throw new Error(`Regel-Migrationstabelle: Schlüssel ungültig: ${wert}`);
    if (hatLt && !wert.startsWith('LT.')) throw new Error(`Regel-Migrationstabelle: lt ohne Präfix LT.: ${wert}`);
    if (hatDb && !wert.startsWith('DB-')) throw new Error(`Regel-Migrationstabelle: db ohne Präfix DB-: ${wert}`);
    if (!STATUS.has(e.status)) throw new Error(`Regel-Migrationstabelle: Status ungültig bei ${wert}`);
    if (typeof e.note !== 'string' || !e.note || e.note.length > 500)
      throw new Error(`Regel-Migrationstabelle: Begründung fehlt bei ${wert}`);
    if (hatDb && e.status !== 'equivalent')
      throw new Error(`Regel-Migrationstabelle: db-Eintrag nur als equivalent: ${wert}`);
    if (ZIEL_STATUS.has(e.status)) {
      if (typeof e.target !== 'string' || !ZIEL_RX.test(e.target))
        throw new Error(`Regel-Migrationstabelle: Ziel fehlt oder ungültig bei ${wert}`);
    } else if (e.target !== undefined) {
      throw new Error(`Regel-Migrationstabelle: retired ohne Ziel erwartet: ${wert}`);
    }
    if (e.pruefen !== undefined && typeof e.pruefen !== 'boolean')
      throw new Error(`Regel-Migrationstabelle: pruefen ist kein Wahrheitswert: ${wert}`);
    if (e.praefix !== undefined && (typeof e.praefix !== 'boolean' || !hatLt || !wert.endsWith('_'))) {
      throw new Error(`Regel-Migrationstabelle: Präfixeintrag ungültig: ${wert}`);
    }
    const schluessel = `${e.praefix ? 'P:' : ''}${wert}`;
    if (gesehen.has(schluessel)) throw new Error(`Regel-Migrationstabelle: doppelter Eintrag: ${wert}`);
    gesehen.add(schluessel);
  }
  return tabelle;
}

/** Nachschlagewerte: exakte LT-Einträge, Präfixe, automatische Ersetzungen (LT, equivalent) und Gleichwertigkeitspaare (DB). */
export function baueRegelIndex(tabelle) {
  const exakt = new Map();
  const praefixe = [];
  const ersatz = new Map();
  const paare = new Map();
  const paarHinzu = (a, b) => {
    if (!paare.has(a)) paare.set(a, new Set());
    paare.get(a).add(b);
  };
  for (const e of tabelle.entries) {
    if (e.db !== undefined) {
      if (e.target !== e.db) {
        paarHinzu(e.db, e.target);
        paarHinzu(e.target, e.db);
      }
      continue;
    }
    if (e.praefix) {
      praefixe.push(e);
      continue;
    }
    exakt.set(e.lt, e);
    if (e.status === 'equivalent') ersatz.set(e.lt, e.target);
  }
  return { exakt, praefixe, ersatz, paare };
}

/** Tabelleneintrag einer LT- oder DB-ID (exakt, sonst über Präfix), sonst null. Für die Anzeige inerter Regeln. */
export function regelEintrag(id, index) {
  const exakt = index.exakt.get(id);
  if (exakt) return exakt;
  return index.praefixe.find((p) => id.startsWith(p.lt)) ?? null;
}

const schluessel = (item) =>
  JSON.stringify([item.ruleId, item.scope, item.expected, item.scope === 'scene' ? (item.sceneId ?? null) : null]);

/**
 * Regel-ID-Migration beim Lesen. Liefert neue Arrays; die Eingaben bleiben unverändert.
 * disabledRules: LT-Ersetzungen (equivalent), danach Gleichwertigkeitspaare ergänzen (bis zur Grenze).
 * ignoredIssues: LT-Ersetzungen am ruleId, danach für Gleichwertigkeitspaare gleichlautende Ausnahmen ergänzen.
 */
export function migriereRegelEinstellungen({ disabledRules = [], ignoredIssues = [] } = {}, index = REGEL_INDEX) {
  const dis = [];
  const gesehen = new Set();
  for (const id of disabledRules) {
    const ziel = index.ersatz.get(id) ?? id;
    if (!gesehen.has(ziel)) {
      gesehen.add(ziel);
      dis.push(ziel);
    }
  }
  const warteDis = [...dis];
  for (let i = 0; i < warteDis.length; i++) {
    for (const partner of index.paare.get(warteDis[i]) ?? []) {
      if (!gesehen.has(partner) && dis.length < DISABLED_RULES_GRENZE) {
        gesehen.add(partner);
        dis.push(partner);
        warteDis.push(partner);
      }
    }
  }

  const ign = ignoredIssues.map((item) => {
    const ziel = index.ersatz.get(item.ruleId);
    return ziel ? { ...item, ruleId: ziel } : item;
  });
  const ignSchluessel = new Set(ign.map(schluessel));
  const ergaenzt = [];
  const warteIgn = [...ign];
  for (let i = 0; i < warteIgn.length; i++) {
    for (const partner of index.paare.get(warteIgn[i].ruleId) ?? []) {
      const kopie = { ...warteIgn[i], ruleId: partner };
      const k = schluessel(kopie);
      if (!ignSchluessel.has(k) && ign.length + ergaenzt.length < IGNORED_ISSUES_GRENZE) {
        ignSchluessel.add(k);
        ergaenzt.push(kopie);
        warteIgn.push(kopie);
      }
    }
  }
  return { disabledRules: dis, ignoredIssues: [...ign, ...ergaenzt] };
}

const TABELLE_DATEI = new URL('./lt-rule-map.json', import.meta.url);
/** Geprüfte Tabelle (fail-closed beim Laden). */
export const LT_RULE_MAP = pruefeRegelTabelle(JSON.parse(readFileSync(TABELLE_DATEI, 'utf8')));
/** Nachschlagewerte der ausgelieferten Tabelle. */
export const REGEL_INDEX = baueRegelIndex(LT_RULE_MAP);
