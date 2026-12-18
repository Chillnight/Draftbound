// W7-GrammatikEngine: Anwendungsschutz verifyBeforeApply (Owner Paket G, Aufgabe PG-5, Runde 2) – vorbehaltlich C0.
// CONTEXT-SCHNITTSTELLEN.md Frage 10, CONTEXT-DATENVERTRAG.md §1.4, DATENVERTRAG.md §2.4. Browser-sicher, keine Node-APIs.
// F7 und Kontextmenü verwenden diese eine Funktion. Ein Befundvorschlag wird nur angewendet, wenn Quellidentität,
// Konfigurationseigentümer, Befundstatus, Anbieter- und Regelrevision sowie der Text an der Stelle noch stimmen.
// Eine vom Autor frei eingetippte Ersetzung hat die Edit-Klasse "user" (P5-02): Sie braucht nur Quellidentität,
// Konfigurationseigentümer und den Text an der Spanne; Befundstatus und Besitz bleiben Voraussetzung.
// Befunde ohne Vertragsversion 2 (Bestandsbefunde) prüfen Identität, Eigentümer und Text; die Felder der neuen Regeln
// (providerRevision, ruleVersion, editSafety) gelten nur für Befunde mit contract === 2 (fail-closed).
// PG-7 (G34, Z3): Der Vorschlag eines wahrscheinlichen Fehlers (findingKind error, certainty likely) wird nie per Klick
// angewendet. In der F7-Ansicht gilt die bewusst bestätigte Auswahl (authored) als Autorenhandlung.
import { EDIT_SAFETY, istQuellidentitaet } from './contract.mjs';

export const APPLY_REASONS = Object.freeze([
  'stale-identity',
  'stale-incarnation',
  'configuration-changed',
  'provider-changed',
  'rule-version-changed',
  'span-text-changed',
  'not-applicable',
  'superseded',
]);

/** Edit-Klasse einer frei eingetippten Ersetzung (kein Befundvorschlag). */
export const USER_EDIT_CLASS = 'user';
/** Obergrenze einer Ersetzung; entspricht dem Eingabefeld der F7-Ansicht. */
export const USER_REPLACEMENT_MAX = 10_000;

/** PG-7 (G34, Z3): wahrscheinlicher Fehler = Fehlerbefund mit certainty „likely“. Seine Vorschläge gelten nicht als Klick-Anwendung. */
export function isProbableError(finding) {
  return finding?.findingKind === 'error' && finding?.certainty === 'likely';
}

const OWNER_FIELDS = Object.freeze(['configurationId', 'configurationRevision', 'utilityIncarnation']);

/** Ersetzungen als Eintraege {value, editSafety}; unterstuetzt Zeichenketten und Objekte sowie die parallele Liste replacementEditSafety. */
export function replacementEntries(finding) {
  const list = Array.isArray(finding?.replacements) ? finding.replacements : [];
  const parallel = Array.isArray(finding?.replacementEditSafety) ? finding.replacementEditSafety : [];
  return list.map((item, index) =>
    typeof item === 'string'
      ? { value: item, editSafety: parallel[index] }
      : { value: item?.value, editSafety: item?.editSafety ?? parallel[index] }
  );
}

/**
 * F12: the part of step (1) that judges the chosen replacement: a value of the finding's own list by its edit class, any other text as the
 * author's own. verifyBeforeApply asks it before an edit, oneCardPerCorrection (orthos-grammar/responsibility.mjs) asks it which of two
 * cards the client can apply. Pure; the status and the owner of the finding are not read here.
 * @param {object} finding
 * @param {unknown} replacement
 * @param {{ authored?: boolean }} [options] authored: the choice confirmed in the review view (a likely error needs it)
 * @returns {{ ok: boolean, editClass: string | null, authorText: boolean }}
 */
export function replacementVerdict(finding, replacement, { authored = false } = {}) {
  const refused = { ok: false, editClass: null, authorText: false };
  if (
    typeof replacement !== 'string' ||
    replacement.length === 0 ||
    replacement.length > USER_REPLACEMENT_MAX ||
    /[\r\n]/u.test(replacement)
  ) {
    return refused;
  }
  const entry = replacementEntries(finding).find((item) => item.value === replacement);
  if (entry && isProbableError(finding)) {
    // PG-7 (Z3): Der Vorschlag eines wahrscheinlichen Fehlers wird nie per Klick angewendet. Nur die in der F7-Ansicht
    // bestätigte Auswahl (authored) gilt als Autorenhandlung; die Anbieter- und Regelprüfung in verifyBeforeApply bleibt aktiv.
    return authored ? { ok: true, editClass: USER_EDIT_CLASS, authorText: false } : refused;
  }
  if (entry) {
    const newContract = finding?.contract === 2;
    if (newContract && (!EDIT_SAFETY.includes(entry.editSafety) || entry.editSafety === 'suggest-only')) return refused;
    return { ok: true, editClass: entry.editSafety ?? null, authorText: false };
  }
  // Eigener Text des Autors (P5-02): keine Vorschlagsklasse; er hängt nicht vom Anbieter ab.
  if (replacement === finding?.expected) return refused;
  return { ok: true, editClass: USER_EDIT_CLASS, authorText: true };
}

/**
 * Prüft vor jeder Anwendung eines Befunds. Liefert { ok: true, editClass } oder { ok: false, reason } mit einem Grund aus APPLY_REASONS.
 * editClass ist die Edit-Klasse der gewählten Ersetzung: die editSafety des Vorschlags, "user" für einen freien Text, sonst null.
 * Reihenfolge: (1) Befund gültig, Status current, canApply, Ersetzung (Vorschlag mit editSafety ungleich suggest-only,
 * oder freier Text der Klasse user); (2) Quellidentität ist die aktuelle Fassung der Szene; (3) Konfigurationseigentümer
 * ist vollständig und gleich dem aktuellen; (4) providerRevision und ruleVersion gleich den aktuellen (nur Vorschläge neuer
 * Befunde); (5) der Spantext ist noch der erwartete Text. Ergänzt nie fehlende Werte aus dem aktuellen Zustand.
 */
export function verifyBeforeApply(
  finding,
  {
    tracker,
    project,
    scene,
    sceneText,
    current = {},
    providerRevision,
    ruleVersions,
    replacement,
    isSuperseded,
    authored = false,
  } = {}
) {
  const verdict = (reason) => ({ ok: false, reason });
  if (!finding || typeof finding !== 'object' || !tracker || !project || !scene || typeof sceneText !== 'string')
    return verdict('not-applicable');
  const newContract = finding.contract === 2;

  // (1) Befund, Status, Ersetzung
  if (finding.canApply !== true) return verdict('not-applicable');
  if (newContract ? finding.status !== 'current' : finding.status !== undefined && finding.status !== 'current')
    return verdict('not-applicable');
  let editClass = null;
  let authorText = false;
  if (replacement !== undefined) {
    const chosen = replacementVerdict(finding, replacement, { authored });
    if (!chosen.ok) return verdict('not-applicable');
    ({ editClass, authorText } = chosen);
  }
  if (typeof isSuperseded === 'function' && isSuperseded(finding)) return verdict('superseded');

  // (2) Quellidentität
  const identity = finding.sourceIdentity;
  if (!istQuellidentitaet(identity)) return verdict('not-applicable');
  if (!tracker.isCurrent(identity, project, scene)) {
    let now;
    try {
      now = tracker.identityFor(project, scene);
    } catch {
      return verdict('stale-identity');
    }
    return verdict(
      now.sessionEpoch !== identity.sessionEpoch || now.projectIncarnation !== identity.projectIncarnation
        ? 'stale-incarnation'
        : 'stale-identity'
    );
  }

  // (3) Konfigurationseigentümer: nur die mitgeführten Werte, nie aus dem aktuellen Zustand ergänzt
  for (const field of OWNER_FIELDS) {
    if (typeof finding[field] !== 'string' || finding[field].length === 0) return verdict('not-applicable');
  }
  for (const field of OWNER_FIELDS) {
    if (typeof current[field] !== 'string' || current[field] !== finding[field])
      return verdict('configuration-changed');
  }

  // (4) Anbieter- und Regelrevision (Vorschläge neuer Befunde; ein freier Text hängt nicht vom Anbieter ab)
  if (newContract && !authorText) {
    if (typeof finding.providerRevision !== 'string' || finding.providerRevision.length === 0)
      return verdict('not-applicable');
    if (typeof providerRevision !== 'string' || providerRevision !== finding.providerRevision)
      return verdict('provider-changed');
    if (!Number.isSafeInteger(finding.ruleVersion) || finding.ruleVersion < 1) return verdict('not-applicable');
    if (ruleVersions !== undefined && ruleVersions?.[finding.ruleId] !== finding.ruleVersion)
      return verdict('rule-version-changed');
  }

  // (5) Text an der Stelle
  const start = finding.startOffset;
  const end = finding.endOffset;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > sceneText.length
  ) {
    return verdict('span-text-changed');
  }
  if (typeof finding.expected !== 'string' || sceneText.slice(start, end) !== finding.expected)
    return verdict('span-text-changed');
  return { ok: true, editClass };
}
