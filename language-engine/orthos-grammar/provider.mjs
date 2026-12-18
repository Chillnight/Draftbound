// W7-GrammatikEngine: Engine-Anbieter orthosGrammar (Owner Paket G, Aufgabe PG-2) – vorbehaltlich C0.
// Bindet den JS-WASM-Adapter kernel.mjs in die Anbieterliste der Engine ein (SCHNITTSTELLEN.md §1). Geprüft wird nur mit
// vollständiger Quellidentität und vollständigem Konfigurationseigentümer (fail-closed, F2-R01). Englisch liefert not-applicable
// ohne Prüfung (G4b). Befunde erhalten ihre Erklärung aus explain.mjs und werden an der Grenze erneut validiert (DATENVERTRAG §2.4).
// Es gibt keinen Rückfall auf LanguageTool oder Hunspell: der Status nennt den Grund.
import { mergeSpans } from '../chat-context.mjs';
import { AUTO_FIX_SAFETY, createUnifiedIssue } from '../model.mjs';
import { adressSpannen, inAdresse, maskiereAdressen } from '../speller-adressen.mjs'; // RK24-2 (T3): Web-Adressen sind für den Kern ein Wort
import { CONFIDENCE_CODE, istQuellidentitaet, validateFinding } from '../context/contract.mjs';
import { explain as erklaere } from './explain.mjs';
import { ORTHOS_GRAMMAR_PROVIDER } from './gleichwertig.mjs';
import { RULE_IDS, getRuleMetadata } from './rules-metadata.mjs';

/** W7 Paket 6a (G38): Stilregeln des Kerns (Kategorie STYLE). Sie laufen nicht, solange Stilhinweise aus sind; die Regeln bleiben in der Tabelle. */
export const KERN_STIL_IDS = Object.freeze(RULE_IDS.filter((id) => getRuleMetadata(id)?.category === 'STYLE'));
/** W7 Paket 6a (Beurteilung DB-DE-COMMA-0002/-0006): im Orthos-Modus abgeschaltet; alle Befunde der Beurteilung waren falsch, und die Messung zeigt keinen
 * gemessenen Verlust bei den I2/I3-Klassen. DB-DE-COMMA-0007 bleibt aktiv (Klasse K5 stützt sich darauf; Fehlalarm repariert). */
/** P13R reactivates ORTHO-0060 and GROSS-0010/-0011/-0012/-0013/-0015 after repairs for their false-positive constructs.
 * Historical spelling is handled by the kernel's evidence-based epoch detection, not a global provider exception. */
// RK24-Review: Bewegung mit bringen/schicken erzwingt keinen Akkusativ in einer weiteren Präpositionalgruppe.
// Transportbehälter, Begleitumstand und Ortslesart sind gültig. KASUS-0053 bleibt bis zur allgemeinen Reparatur aus.
/* RK24-REST reactivates ORTHO-0081/-0084/-0085 for modern spelling; the kernel disables them for a strongly evidenced historical epoch.
 * ORTHO-0090 remains disabled pending precision review. */
/* W7.5 P1b: OG-DE-KONGRUENZ-0060 (Subjekt-Verb-Kongruenz auf dem Satzgerüst, alle Lesarten widersprechen) ist Schattenregel und im Produkt abgeschaltet,
 * bis Präzision (Testbank, MERLIN) und 0 neue Befunde in Autorentext belegt sind. */
export const ORTHOS_MODUS_AUS = Object.freeze([
  'DB-DE-COMMA-0002',
  'DB-DE-COMMA-0006',
  'OG-DE-KASUS-0053',
  'OG-DE-ORTHO-0090',
  'OG-DE-KONGRUENZ-0060',
]);

/** Abschaltliste für den Kern: Einstellungen, Stilregeln bei aus Stilhinweisen und die Orthos-Modus-Abschaltung. */
export function orthosDisabledRules(settings = {}) {
  const basis = Array.isArray(settings.disabledRules) ? settings.disabledRules : [];
  const stilAus =
    settings.styleChecks === false ||
    (Array.isArray(settings.disabledCategories) && settings.disabledCategories.includes('STYLE'));
  return [...new Set([...basis, ...ORTHOS_MODUS_AUS, ...(stilAus ? KERN_STIL_IDS : [])])];
}

/**
 * RK24o: core rules about the capital letter at the start of a message (OG-DE-ZEICHEN-0006: capital letter after a colon before a whole sentence). The core
 * does not apply the chat spans to them; the adapter drops their findings inside a chat span of the context decision (spelling-context.mjs). Outside chat
 * spans they stay active. Append-only list of rule ids, no change of the rule table.
 */
const CHAT_SILENT_RULES = Object.freeze(new Set(['OG-DE-ZEICHEN-0006']));

/** The offset lies in one of the spans ({ start, end }, half-open); no spans: false. */
/** Membership test over the union of the spans: sorted and merged once (overlaps allowed), then a binary search per offset. */
function createSpanLookup(spans) {
  const merged = Array.isArray(spans) ? mergeSpans(spans) : [];
  return (offset) => {
    let low = 0;
    let high = merged.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (offset < merged[middle].start) high = middle - 1;
      else if (offset >= merged[middle].end) low = middle + 1;
      else return true;
    }
    return false;
  };
}

const REGIONEN = Object.freeze({ 'de-DE': 'de-DE', 'de-AT': 'de-AT', 'de-CH': 'de-CH' });
const KONFIG_REVISION_RX = /^[A-Za-z0-9:_-]{1,80}$/u;
const UTILITY_RX = /^[A-Za-z0-9-]{1,64}$/u;

/** Region des Kerns zu einer Sprache; null für Sprachen ohne Orthos-Prüfung (Englisch, G4b). */
export function regionOfLanguage(language) {
  return Object.hasOwn(REGIONEN, language) ? REGIONEN[language] : null;
}

/** Vollständigkeit von Quellidentität und Konfigurationseigentümer (DATENVERTRAG §2.4, F2-R01). */
export function eigentuemerVollstaendig({
  sourceIdentity,
  configurationId,
  configurationRevision,
  utilityIncarnation,
}) {
  return (
    istQuellidentitaet(sourceIdentity) &&
    typeof configurationId === 'string' &&
    configurationId.length >= 1 &&
    configurationId.length <= 100 &&
    typeof configurationRevision === 'string' &&
    KONFIG_REVISION_RX.test(configurationRevision) &&
    typeof utilityIncarnation === 'string' &&
    UTILITY_RX.test(utilityIncarnation)
  );
}

/** Schweregrad nach DATENVERTRAG §3: Fehler als warning, nur Rechtschreibung (SPELLING) als error. */
export function orthosSeverity(befund) {
  switch (befund.findingKind) {
    case 'error':
      return befund.taxonomy?.sub === 'SPELLING' ? 'error' : 'warning';
    case 'option':
      return 'info';
    default:
      return 'suggestion';
  }
}

/** Engine-Befund aus einem validierten Kernbefund und seiner Erklärung. Schutzfelder bleiben vollständig erhalten. */
export function orthosIssue(befund, erklaerung, { text, language, sceneId = null, revision = null, projectId = null }) {
  const artPerWert = new Map(befund.replacements.map((r) => [r.value, r.editSafety]));
  const basis = createUnifiedIssue(
    {
      ruleId: befund.ruleId,
      provider: ORTHOS_GRAMMAR_PROVIDER,
      category: befund.category,
      severity: orthosSeverity(befund),
      message: erklaerung.message,
      shortMessage: erklaerung.shortMessage,
      startOffset: befund.startOffset,
      endOffset: befund.endOffset,
      replacements: befund.replacements.map((r) => r.value),
      language,
      // PRUEFLISTE PG2-05 (an GL-P/Paket D): Kernregeln mit certainty „likely“ (z. B. DB-DE-COMMA-0001) werden unverändert übernommen, nicht abgeschaltet; G24 verlangt dafür Nachschärfen oder Schweigen.
      confidence: CONFIDENCE_CODE[befund.certainty] ?? CONFIDENCE_CODE.unknown,
      source: ORTHOS_GRAMMAR_PROVIDER,
      safety: AUTO_FIX_SAFETY.NO_AUTOFIX,
      documentationId: befund.documentationId ?? befund.ruleId,
    },
    { text, language, sceneId, revision, projectId }
  );
  // Zweite Prüfung an der Grenze: canApply wird aus den Schutzfeldern neu berechnet, nicht übernommen (DATENVERTRAG §2.4).
  const geprueft = validateFinding({
    ...befund,
    explanation: { templateId: erklaerung.templateId, de: erklaerung.de, en: erklaerung.en },
    replacements: befund.replacements,
    startOffset: basis.startOffset,
    endOffset: basis.endOffset,
  });
  const f = geprueft.finding;
  return {
    ...basis,
    replacements: basis.replacements.map((r) => ({
      value: r.value,
      editSafety: artPerWert.get(r.value) ?? 'suggest-only',
    })),
    contract: f.contract,
    engine: f.engine,
    ruleVersion: f.ruleVersion,
    sourceIdentity: f.sourceIdentity,
    configurationId: f.configurationId,
    configurationRevision: f.configurationRevision,
    utilityIncarnation: f.utilityIncarnation,
    providerRevision: f.providerRevision,
    relatedSpans: f.relatedSpans ?? [],
    taxonomy: f.taxonomy,
    findingKind: f.findingKind,
    certainty: f.certainty,
    provenance: f.provenance,
    evidence: f.evidence,
    explanation: f.explanation,
    region: f.region,
    status: f.status,
    origin: f.origin,
    anchor: f.anchor,
    canApply: geprueft.canApply,
  };
}

function abbruch() {
  const error = new Error('Language check cancelled.');
  error.name = 'AbortError';
  return error;
}

function nichtVerfuegbar(reason) {
  return { status: 'unavailable', reason, partial: false, issues: [], missing: [], erklaerungFehlt: 0 };
}

/**
 * Anbieter orthosGrammar für die Engine. `kernel` ist ein Kernobjekt aus createGrammarKernel (kernel.mjs). Ergebnis:
 * { status: ok | unavailable | not-applicable, reason, partial, issues, missing, erklaerungFehlt }. Abbruch wirft AbortError.
 * Eigenschaften: revision (Buildrevision mit Regeltabellen-Hash, Teil des Cache-Schlüssels) und ruleTableHash.
 */
export function createOrthosGrammarProvider({ kernel, explain = erklaere, uiLanguage = 'de' } = {}) {
  if (!kernel || typeof kernel.checkWindow !== 'function') throw new TypeError('kernel: checkWindow erforderlich');
  async function orthosGrammar(input = {}) {
    // PG-3 (G-3): declared ist der Deklarationspuffer v1 des aktuellen Konfigurationsstands (declared.mjs); fehlt er, bleibt der Kern leer.
    const {
      text,
      language,
      settings = {},
      signal,
      windowBase = 0,
      sceneId = null,
      revision = null,
      projectId = null,
      declared,
      oldSpellingEvidence,
      chatSpans,
      abbreviationSpans,
      speechSpans,
    } = input;
    if (typeof text !== 'string') throw new TypeError('orthosGrammar: text');
    const region = regionOfLanguage(language);
    if (region === null)
      return {
        status: 'not-applicable',
        reason: 'language',
        partial: false,
        issues: [],
        missing: [],
        erklaerungFehlt: 0,
      };
    if (!kernel.status?.ready) return nichtVerfuegbar(kernel.status?.reason ?? 'kernel');
    if (!eigentuemerVollstaendig(input)) return nichtVerfuegbar('source-identity');
    // RK24-2 (T3): Adressen (beispiel.org, info@firma.de, bericht.pdf) gehen als gleich langes Wort an den Kern; Offsets bleiben gleich.
    const adressen = adressSpannen(text);
    const kernText = adressen.length ? maskiereAdressen(text, adressen) : text;
    const ergebnis = await kernel.checkWindow(
      {
        text: kernText,
        region,
        historicalSpelling: settings.historicalSpelling,
        disabledRules: orthosDisabledRules(settings),
        windowBase,
        core: { start: 0, end: text.length },
        isLastWindow: true,
        sceneId: sceneId ?? undefined,
        sourceIdentity: input.sourceIdentity,
        configurationId: input.configurationId,
        configurationRevision: input.configurationRevision,
        utilityIncarnation: input.utilityIncarnation,
        declared,
        ...(oldSpellingEvidence === undefined ? {} : { oldSpellingEvidence }), // Epochenevidenz der Szene (old-spelling-evidence.mjs); ohne Angabe gilt die des Textes
        ...(Array.isArray(abbreviationSpans) ? { abbreviationSpans } : {}), // FEHLALARM-RK24N: abbreviation words (UTF-16 spans) from abbreviation-evidence.mjs; without them the shape rule of the core alone applies
        ...(Array.isArray(speechSpans) ? { speechSpans } : {}), // F8b: the speech spans (UTF-16) of the one speech run from the context decision; without them the core pairs the quotation marks itself
        ...(Array.isArray(chatSpans) ? { chatSpans } : {}), // CODE-STANDARD D: Chat-Zeilen (UTF-16-Spannen) aus speller-genre.mjs, vom Aufrufer bestimmt; ohne Angabe befreit der Kern nichts
      },
      { signal }
    );
    if (ergebnis.status === 'aborted') throw abbruch();
    if (ergebnis.status === 'stale') return nichtVerfuegbar('stale');
    if (ergebnis.status === 'unavailable') return nichtVerfuegbar(ergebnis.reason ?? 'unavailable');
    if (ergebnis.status === 'not-applicable')
      return {
        status: 'not-applicable',
        reason: ergebnis.reason ?? 'language',
        partial: false,
        issues: [],
        missing: [],
        erklaerungFehlt: 0,
      };
    const issues = [];
    let erklaerungFehlt = 0;
    const inChatSpan = createSpanLookup(chatSpans);
    // RK24-2 (T3): ein Befund, der ganz innerhalb einer Adresse liegt, ist kein Befund (Absicherung neben der Maskierung).
    for (const befund of ergebnis.befunde ?? []) {
      if (adressen.length && inAdresse(adressen, befund.startOffset, befund.endOffset)) continue;
      // RK24o: a capital letter demanded at the start of a message is no finding inside a chat span of the context decision (the core's rule does not know the spans).
      if (CHAT_SILENT_RULES.has(befund.ruleId) && inChatSpan(befund.startOffset)) continue;
      let erklaerung;
      try {
        erklaerung = explain(befund, { uiLanguage });
      } catch {
        // Ohne Erklärung wird der Befund nicht gezeigt; die Zahl steht im Status (keine stille Auslassung).
        erklaerungFehlt += 1;
        continue;
      }
      issues.push(orthosIssue(befund, erklaerung, { text, language, sceneId, revision, projectId }));
    }
    const partial = ergebnis.partial === true || ergebnis.status === 'budget-limited';
    const reason = partial ? (ergebnis.missing?.[0]?.reason ?? ergebnis.reason ?? 'partial') : null;
    return { status: 'ok', reason, partial, issues, missing: ergebnis.missing ?? [], erklaerungFehlt };
  }
  Object.defineProperties(orthosGrammar, {
    revision: { enumerable: true, get: () => kernel.revision ?? null },
    ruleTableHash: { enumerable: true, get: () => kernel.status?.ruleTable?.hash ?? null },
    // PG2-12 (Runde 3): bereit ist der Anbieter, wenn der Kern bereit ist. ruleIds ist die Regeltabelle des Kerns (leer ohne Bereitschaft).
    ready: { enumerable: true, get: () => kernel.status?.ready === true },
    ruleIds: { enumerable: true, get: () => (Array.isArray(kernel.ruleIds) ? kernel.ruleIds : []) },
  });
  return orthosGrammar;
}
