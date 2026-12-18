// W7-GrammatikEngine: Context-Core-Vertrag, JS-Seite (Owner Paket A, technische Leitung), Fassung 1.1 – vorbehaltlich C0.
// Konstanten und Validatoren aus CONTEXT-DATENVERTRAG.md / DATENVERTRAG.md und Dekoder der Kern-Binärformate
// (Rust: language-engine/orthos-grammar/core/src/contract.rs). Browser- und nodefähig: keine Node-APIs.
// Änderungen nur durch Paket A.

export const CONTEXT_CONTRACT_VERSION = 1;
/** Befundvertragsversion (DATENVERTRAG.md §1.2, Fassung 2.x): trägt jeder Befund aus orthos-grammar (`contract: 2`). Entscheidung PL-03 (TL, 2026-10-15). */
export const FINDING_CONTRACT_VERSION = 2;
/** ABI-Version des Kerns (contract_version). ABI 2 seit GL-A1: Regelmaske OGM2 und check_v2 (SCHNITTSTELLEN.md §2a). */
export const CORE_CONTRACT_VERSION = 2;

export const LAYER_NAMES = Object.freeze([
  'segmentation',
  'lexical',
  'sentence',
  'dialogue',
  'project-refs',
  'windows',
]);
export const LAYER_STATUS = Object.freeze([
  'current',
  'pending',
  'partial',
  'stale',
  'unavailable',
  'unsupported',
  'disabled',
  'budget-limited',
  'corrupt',
]);
export const PROVENANCE = Object.freeze(['author_confirmed', 'text_explicit', 'rule_derived', 'heuristic', 'unknown']);
export const CERTAINTY = Object.freeze(['certain', 'likely', 'ambiguous', 'unknown']);
export const FINDING_KIND = Object.freeze(['error', 'option', 'hint', 'style']);
export const EDIT_SAFETY = Object.freeze(['minimal-insert', 'single-token', 'multi-token', 'suggest-only']);
export const TOKEN_KIND = Object.freeze(['word', 'number', 'punct', 'space', 'softbreak', 'blockbreak']);
export const BOUNDARY = Object.freeze([
  'none',
  'comma',
  'semicolon',
  'colon',
  'dash',
  'bracket',
  'quote',
  'sentence-end',
  'other',
]);
export const SOURCE = Object.freeze([
  'morphology',
  'reviewed',
  'project-word',
  'personal-word',
  'world-entry',
  'heuristic',
]);
export const TOKEN_FLAGS = Object.freeze({
  ELIDED: 1,
  ABBREVIATION: 2,
  SENTENCE_INITIAL: 4,
  MENTION: 8,
  IN_SPEECH: 16,
});
export const ANALYSIS_FLAGS = Object.freeze({
  UNKNOWN_WORD: 1,
  DECLARED: 2,
  TRUNCATED: 4,
  CONFLICTING_SOURCES: 8,
  TOO_LONG: 16,
});
export const PRIORITY = Object.freeze(['live', 'interactive', 'bulk']);
export const SPAN_SYSTEMS = Object.freeze(['scene-utf16', 'window-utf16', 'project-utf16']);
/** Ordnungskode für das Kompatibilitätsfeld confidence (CONTEXT-DATENVERTRAG.md §6) – keine Wahrscheinlichkeit. */
export const CONFIDENCE_CODE = Object.freeze({ certain: 0.95, likely: 0.8, ambiguous: 0.5, unknown: 0.3 });
/** Regionscodes des Kerns (contract.rs Region). Englisch hat keinen Code und erreicht den Kern nie (G4b). */
export const REGION_CODE = Object.freeze({ 'de-DE': 0, 'de-AT': 1, 'de-CH': 2 });
/** Vertragsgrenze persönlicher Wörter (CONTEXT-DATENVERTRAG.md §8 Fassung 1.1). */
export const PERSONAL_WORDS_LIMIT = Object.freeze({ entries: 20_000, unitsPerEntry: 100 });

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0; nicht Teil von Fassung 1.1.
/**
 * Reine Abbildung der Projekteinstellung settings.historicalSpelling ('off' | '1996' | '1901') auf den Epochenkode des
 * Kerns für set_epoch: 0 modern, 1 = 1996, 2 = 1901. 'off' und jeder unbekannte Wert ergeben 0. Keine Host-Anbindung
 * (Paket G): die Funktion ruft nichts auf und liest keine gemeinsamen Dateien.
 */
export function epochCode(historicalSpelling) {
  if (historicalSpelling === '1996') return 1;
  if (historicalSpelling === '1901') return 2;
  return 0;
}

const ID_RX = /^[\w-]{1,200}$/u;
const EPOCH_RX = /^[A-Za-z0-9-]{1,64}$/u;

/** Prüft eine Quellidentität (CONTEXT-DATENVERTRAG.md §1); wirft TypeError mit Feldnamen. */
export function assertSourceIdentity(id) {
  if (!id || typeof id !== 'object') throw new TypeError('source identity required');
  if (typeof id.projectId !== 'string' || !ID_RX.test(id.projectId)) throw new TypeError('source.projectId');
  if (typeof id.sessionEpoch !== 'string' || !EPOCH_RX.test(id.sessionEpoch))
    throw new TypeError('source.sessionEpoch');
  if (typeof id.documentId !== 'string' || !/^scene:[\w-]{1,200}$/u.test(id.documentId))
    throw new TypeError('source.documentId');
  if (!Number.isSafeInteger(id.textGeneration) || id.textGeneration < 0) throw new TypeError('source.textGeneration');
  if (id.spanSystem !== undefined && !SPAN_SYSTEMS.includes(id.spanSystem)) throw new TypeError('source.spanSystem');
  return id;
}

/**
 * Gleichheit zweier Quellidentitäten für die Ergebnisannahme: projectId, sessionEpoch, projectIncarnation, documentId und
 * textGeneration (CONTEXT-DATENVERTRAG §1, C0-K01). Entscheidung PL-04 (TL, 2026-10-15).
 */
export function sameSource(a, b) {
  return (
    !!a &&
    !!b &&
    a.projectId === b.projectId &&
    a.sessionEpoch === b.sessionEpoch &&
    a.projectIncarnation === b.projectIncarnation &&
    a.documentId === b.documentId &&
    a.textGeneration === b.textGeneration
  );
}

// ------------------------------------------------------------------ Binärdekoder (Formate siehe contract.rs)
const utf8 = new TextDecoder('utf-8', { fatal: true });

function reader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  const need = (n) => {
    if (off + n > bytes.byteLength) throw new RangeError('core buffer truncated');
  };
  return {
    u8() {
      need(1);
      return view.getUint8(off++);
    },
    u16() {
      need(2);
      const v = view.getUint16(off, true);
      off += 2;
      return v;
    },
    u32() {
      need(4);
      const v = view.getUint32(off, true);
      off += 4;
      return v;
    },
    str() {
      const n = this.u32();
      need(n);
      const s = utf8.decode(bytes.subarray(off, off + n));
      off += n;
      return s;
    },
    magic(m) {
      need(4);
      const s = String.fromCharCode(...bytes.subarray(off, off + 4));
      off += 4;
      if (s !== m) throw new TypeError(`core buffer magic ${s} != ${m}`);
    },
    end() {
      if (off !== bytes.byteLength) throw new RangeError('core buffer has trailing bytes');
    },
  };
}
const NONE = 0xffffffff;

/** Dekodiert einen Befundpuffer ("OGF1"). Positionen bleiben UTF-8-Byteoffsets (Rückabbildung: position-map). */
export function decodeFindings(bytes) {
  const r = reader(bytes);
  r.magic('OGF1');
  const n = r.u32(),
    out = [];
  for (let i = 0; i < n; i++) {
    const f = { rule: r.u16(), start: r.u32(), end: r.u32() };
    const ins = r.u32();
    f.insertion = ins === NONE ? null : ins;
    f.kind = FINDING_KIND[r.u8()];
    f.certainty = CERTAINTY[r.u8()];
    f.related = [];
    for (let k = r.u16(); k > 0; k--) f.related.push([r.u32(), r.u32()]);
    f.replacements = [];
    for (let k = r.u16(); k > 0; k--) {
      const safety = EDIT_SAFETY[r.u8()];
      f.replacements.push({ value: r.str(), editSafety: safety });
    }
    f.evidence = [];
    for (let k = r.u16(); k > 0; k--) f.evidence.push([r.str(), r.str()]);
    out.push(f);
  }
  r.end();
  return out;
}

/** Dekodiert einen Segmentierungspuffer ("OGS1"). */
export function decodeSegmentation(bytes) {
  const r = reader(bytes);
  r.magic('OGS1');
  const truncated = r.u8() === 1;
  const tokens = [];
  for (let k = r.u32(); k > 0; k--)
    tokens.push({ kind: TOKEN_KIND[r.u8()], start: r.u32(), end: r.u32(), flags: r.u16() });
  const sentences = [];
  for (let k = r.u32(); k > 0; k--)
    sentences.push({ tokStart: r.u32(), tokEnd: r.u32(), start: r.u32(), end: r.u32(), terminal: r.u32() });
  const clauses = [];
  for (let k = r.u32(); k > 0; k--) {
    const c = { sentence: r.u32(), endBoundary: BOUNDARY[r.u8()] };
    const et = r.u32();
    c.endToken = et === NONE ? null : et;
    c.words = [];
    for (let w = r.u32(); w > 0; w--) c.words.push(r.u32());
    clauses.push(c);
  }
  const dialogues = [];
  for (let k = r.u32(); k > 0; k--)
    dialogues.push({ quoteStart: r.u32(), quoteEnd: r.u32(), carrierStart: r.u32(), carrierEnd: r.u32() });
  r.end();
  return { truncated, tokens, sentences, clauses, dialogues };
}

/** Dekodiert einen Wortanalysepuffer ("OGA1"). */
export function decodeAnalysis(bytes) {
  const r = reader(bytes);
  r.magic('OGA1');
  const flags = r.u16(),
    candidates = [];
  for (let k = r.u16(); k > 0; k--)
    candidates.push({ source: SOURCE[r.u8()], regions: r.u8(), flags: r.u16(), lemma: r.str(), tagRaw: r.str() });
  r.end();
  return { flags, candidates };
}

// ------------------------------------------------------------------ Satzgerüst (W7.5 Phase 1a, Schattenbetrieb; Format "OGK1", siehe contract.rs)
export const SATZ_TYP = Object.freeze(['statement', 'question', 'imperative', 'exclamation', 'fragment', 'unknown']);
export const TEIL_KIND = Object.freeze([
  'main',
  'subordinate',
  'relative',
  'infinitive',
  'insertion',
  'direct-speech',
  'quote',
]);
export const STELLUNG = Object.freeze(['none', 'verb-first', 'verb-second', 'verb-final']);
export const FELD = Object.freeze(['vorfeld', 'mittelfeld', 'nachfeld']);
export const SATZ_ABBRUCH = Object.freeze([
  null,
  'sentence-length',
  'view',
  'budget',
  'alternatives',
  'depth',
  'structure',
]);
export const GRUPPEN_ART = Object.freeze(['NP', 'PP', 'VP']);
export const ROLLE = Object.freeze([
  'subject',
  'accusative',
  'dative',
  'genitive',
  'predicative',
  'prepositional',
  'complement',
  'adjunct',
  'attribute',
  'open',
  'reflexive',
]);
export const KOMPLEMENT = Object.freeze(['dass', 'ob', 'w', 'zu-infinitive', 'bare-infinitive', 'speech']);
export const ZIEL_ART = Object.freeze(['group', 'word', 'clause']);
export const PASSUNG = Object.freeze(['agrees', 'disagrees', 'open']);
export const KASUS_MASKE = Object.freeze({ nom: 1, gen: 2, dat: 4, acc: 8 });
/** Fähigkeitsbit 7 von core_features: Satzgerüst im Schattenbetrieb (nicht verlangt). */
export const SATZ_KONTEXT_FEATURE_BIT = 7;

/** Dekodiert einen Satzgerüstpuffer ("OGK1"). Positionen sind Wortindizes; `woerter` trägt die UTF-8-Byteoffsets je Wort. */
export function decodeSatzKontext(bytes) {
  const r = reader(bytes);
  r.magic('OGK1');
  const i16 = () => {
    const v = r.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  };
  const bereich = () => {
    const von = r.u16(),
      bis = r.u16();
    return von === 0xffff ? null : { von, bis };
  };
  const ziel = () => {
    const art = ZIEL_ART[r.u8()];
    return { art, index: r.u16() };
  };
  const saetze = [];
  for (let n = r.u32(); n > 0; n--) {
    const s = { satz: r.u32(), typ: SATZ_TYP[r.u8()] };
    s.abbruch = SATZ_ABBRUCH[r.u8()];
    s.tiefe = r.u8();
    s.abgeschnitten = (r.u8() & 1) === 1;
    s.lesartenMax = r.u8();
    s.woerter = [];
    for (let k = r.u16(); k > 0; k--) s.woerter.push({ start: r.u32(), end: r.u32() });
    s.teilsaetze = [];
    for (let k = r.u8(); k > 0; k--) {
      const t = { id: r.u8(), kind: TEIL_KIND[r.u8()], stellung: STELLUNG[r.u8()], certainty: CERTAINTY[r.u8()] };
      const ab = r.u8();
      t.abbruch = SATZ_ABBRUCH[ab] ?? null;
      const fl = r.u8();
      t.abgeschnitten = (fl & 1) === 1;
      t.rede = (fl & 2) === 2;
      t.heuristik = r.u8();
      const einl = i16(),
        fin = i16();
      t.einleiter = einl < 0 ? null : einl;
      t.finit = fin < 0 ? null : fin;
      const hat = r.u8(),
        pid = r.u8(),
        pf = r.u8();
      t.eltern = hat === 1 ? { teilsatz: pid, feld: FELD[pf] } : null;
      const links = i16();
      t.klammer = { links: links < 0 ? null : links, rechts: [] };
      for (let m = r.u8(); m > 0; m--) t.klammer.rechts.push(r.u16());
      t.felder = { vorfeld: bereich(), mittelfeld: bereich(), nachfeld: bereich() };
      t.bereiche = [];
      for (let m = r.u8(); m > 0; m--) t.bereiche.push({ von: r.u16(), bis: r.u16() });
      t.lesarten = [];
      for (let m = r.u8(); m > 0; m--) {
        const l = {
          certainty: CERTAINTY[r.u8()],
          finit: r.u16(),
          frameId: r.str(),
          konflikte: r.u8(),
          grund: r.u8(),
          rollen: [],
        };
        for (let q = r.u8(); q > 0; q--) {
          const z = ziel();
          const rolle = r.u8(),
            komp = r.u8();
          l.rollen.push({
            ziel: z,
            rolle: ROLLE[rolle],
            komplement: rolle === 6 ? KOMPLEMENT[komp] : null,
            erwartet: r.u8(),
            konflikt: r.u8() === 1,
          });
        }
        t.lesarten.push(l);
      }
      s.teilsaetze.push(t);
    }
    s.gruppen = [];
    for (let k = r.u16(); k > 0; k--) {
      const g = { art: GRUPPEN_ART[r.u8()], teilsatz: r.u8(), von: r.u16(), bis: r.u16(), kopf: r.u16() };
      const pr = i16();
      g.praep = pr < 0 ? null : pr;
      g.kasus = r.u8();
      g.numerus = r.u8();
      g.genus = r.u8();
      g.person = r.u8();
      g.koordiniert = r.u8() === 1;
      g.certainty = CERTAINTY[r.u8()];
      s.gruppen.push(g);
    }
    s.agreement = [];
    for (let k = r.u16(); k > 0; k--)
      s.agreement.push({
        teilsatz: r.u8(),
        lesart: r.u8(),
        subjekt: r.u16(),
        finit: r.u16(),
        person: r.u8(),
        numerus: r.u8(),
        ergebnis: PASSUNG[r.u8()],
        certainty: CERTAINTY[r.u8()],
      });
    s.government = [];
    for (let k = r.u16(); k > 0; k--) {
      const g = {
        teilsatz: r.u8(),
        lesart: r.u8(),
        kopf: r.u16(),
        abhaengig: ziel(),
        expectedCase: r.u8(),
        frameId: r.str(),
        certainty: CERTAINTY[r.u8()],
      };
      s.government.push(g);
    }
    s.markers = {};
    for (const name of ['negation', 'subjunctive', 'coordination', 'hypothesis']) {
      s.markers[name] = [];
      for (let k = r.u16(); k > 0; k--) s.markers[name].push(r.u16());
    }
    saetze.push(s);
  }
  r.end();
  return saetze;
}

// ------------------------------------------------------------------ Befundvertrag (DATENVERTRAG.md §2.2, §2.4; Fassung 2.2)
// Befundvertragsversion ist FINDING_CONTRACT_VERSION (oben). PL-03 entschieden (TL, 2026-10-15): eine Konstante, eine Quelle.

/**
 * Bekannte Befundfelder: DATENVERTRAG §2.1 und §2.2 sowie `anchor` (§2.3). `kind` ist der bestehende Review-Kanal
 * (`sceneIssueToReview`) und gehört nicht hierher; ein Rohfeld `kind` wird deshalb verworfen.
 */
// PRUEFLISTE PL-20 (an Paket A zur Bestätigung übergeben): anchor ist als Feld aufgenommen; region all entspricht §2.2.
export const FINDING_FIELDS = Object.freeze([
  'id',
  'ruleId',
  'provider',
  'category',
  'severity',
  'message',
  'shortMessage',
  'startOffset',
  'endOffset',
  'replacements',
  'language',
  'confidence',
  'source',
  'safety',
  'autoFixSafety',
  'isAutoFixSafe',
  'canIgnore',
  'canDisableRule',
  'documentationId',
  'sceneId',
  'revision',
  'projectId',
  'expected',
  'insertion',
  'contextBefore',
  'contextAfter',
  'alternatives',
  'contract',
  'engine',
  'ruleVersion',
  'sourceIdentity',
  'configurationId',
  'configurationRevision',
  'utilityIncarnation',
  'providerRevision',
  'relatedSpans',
  'taxonomy',
  'findingKind',
  'certainty',
  'provenance',
  'evidence',
  'explanation',
  'region',
  'status',
  'canApply',
  'origin',
  'anchor',
]);
/** Felder einer Quellidentität, die in einen Befund übernommen werden. */
const QUELL_FELDER = Object.freeze([
  'projectId',
  'sessionEpoch',
  'projectIncarnation',
  'documentId',
  'textGeneration',
  'spanSystem',
]);
/**
 * The fields of a source identity that a finding carries, as a new object; unknown fields are dropped. Used where a finding is bound to a source:
 * at validation and where a cached finding is handed out for the current request (engine.mjs).
 * @param {object} id source identity (CONTEXT-DATENVERTRAG §1)
 * @returns {object}
 */
export function sourceIdentityFields(id) {
  return Object.fromEntries(QUELL_FELDER.filter((k) => id[k] !== undefined).map((k) => [k, id[k]]));
}
const KONFIG_REVISION_RX = /^[A-Za-z0-9:_-]{1,80}$/u;
const UTILITY_RX = /^[A-Za-z0-9-]{1,64}$/u;
/** Grenzen je Befund (DATENVERTRAG §2.1, §2.2; CONTEXT-DATENVERTRAG §11). */
export const FINDING_LIMITS = Object.freeze({ replacements: 10, replacementUnits: 500, relatedSpans: 4 });
/** Schweregrad je Befundart ohne Fehler (DATENVERTRAG §3, GL-5): option → info, hint und style → suggestion. */
export const SCHWEREGRAD_OHNE_FEHLER = Object.freeze({ option: 'info', hint: 'suggestion', style: 'suggestion' });
/** Ersetzungen, die ein Klick anwenden darf (DATENVERTRAG §2.1 editSafety). suggest-only wird nur angezeigt. */
const SICHER_ANWENDBAR = Object.freeze(['minimal-insert', 'single-token']);

/** Prüft eine Quellidentität strukturell, ohne zu werfen. projectIncarnation ist Pflicht (CONTEXT-DATENVERTRAG §1.1). */
export function istQuellidentitaet(id) {
  return (
    !!id &&
    typeof id === 'object' &&
    typeof id.projectId === 'string' &&
    ID_RX.test(id.projectId) &&
    typeof id.sessionEpoch === 'string' &&
    EPOCH_RX.test(id.sessionEpoch) &&
    typeof id.projectIncarnation === 'string' &&
    EPOCH_RX.test(id.projectIncarnation) &&
    typeof id.documentId === 'string' &&
    /^scene:[\w-]{1,200}$/u.test(id.documentId) &&
    Number.isSafeInteger(id.textGeneration) &&
    id.textGeneration >= 0 &&
    (id.spanSystem === undefined || SPAN_SYSTEMS.includes(id.spanSystem))
  );
}

function spanGueltig(span) {
  return (
    !!span &&
    typeof span === 'object' &&
    Number.isSafeInteger(span.start) &&
    Number.isSafeInteger(span.end) &&
    span.start >= 0 &&
    span.start <= span.end
  );
}

/**
 * Validiert einen Befund (DATENVERTRAG §2.4). Übernommen werden nur bekannte Felder; Quellidentität und Ersetzungen
 * werden auf ihre Felder reduziert. `canApply` wird aus den Schutzfeldern neu berechnet: fehlt oder ist ungültig
 * `sourceIdentity`, `configurationId`, `configurationRevision`, `utilityIncarnation`, `findingKind`, `status`
 * (nur `current`), `providerRevision`, `ruleVersion`, `contract`, ein Ersetzungs-`editSafety` oder die Span-Grenzen,
 * ist `canApply` false; der Befund bleibt anzeigbar. Unbekannte Felder und ein vorgegebenes `canApply` haben keinen
 * Einfluss. Bei Option, Hinweis und Stil (GL-5) kommt die Bedingung hinzu, dass eine sichere Ersetzung vorliegt.
 * Rückgabe: { finding, canApply }; finding ist null, wenn raw kein Objekt ist.
 */
export function validateFinding(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { finding: null, canApply: false };
  const finding = {};
  for (const feld of FINDING_FIELDS) if (raw[feld] !== undefined) finding[feld] = raw[feld];
  if (raw.sourceIdentity && typeof raw.sourceIdentity === 'object') {
    finding.sourceIdentity = sourceIdentityFields(raw.sourceIdentity);
  }
  const ersatzRoh = raw.replacements === undefined ? [] : raw.replacements;
  const ersatzListe = Array.isArray(ersatzRoh);
  finding.replacements = ersatzListe
    ? ersatzRoh.map((r) =>
        r && typeof r === 'object'
          ? { value: r.value, editSafety: r.editSafety }
          : { value: undefined, editSafety: undefined }
      )
    : [];
  if (raw.relatedSpans !== undefined && Array.isArray(raw.relatedSpans)) {
    finding.relatedSpans = raw.relatedSpans.map((s) =>
      s && typeof s === 'object' ? { start: s.start, end: s.end } : s
    );
  }
  const ersatzOk =
    ersatzListe &&
    ersatzRoh.length <= FINDING_LIMITS.replacements &&
    ersatzRoh.every(
      (r) =>
        r &&
        typeof r === 'object' &&
        typeof r.value === 'string' &&
        r.value.length <= FINDING_LIMITS.replacementUnits &&
        EDIT_SAFETY.includes(r.editSafety)
    );
  const bezugOk =
    raw.relatedSpans === undefined ||
    (Array.isArray(raw.relatedSpans) &&
      raw.relatedSpans.length <= FINDING_LIMITS.relatedSpans &&
      raw.relatedSpans.every(spanGueltig));
  const schutzOk =
    istQuellidentitaet(finding.sourceIdentity) &&
    typeof raw.configurationId === 'string' &&
    raw.configurationId.length >= 1 &&
    raw.configurationId.length <= 100 &&
    typeof raw.configurationRevision === 'string' &&
    KONFIG_REVISION_RX.test(raw.configurationRevision) &&
    typeof raw.utilityIncarnation === 'string' &&
    UTILITY_RX.test(raw.utilityIncarnation) &&
    FINDING_KIND.includes(raw.findingKind) &&
    raw.status === 'current' &&
    typeof raw.providerRevision === 'string' &&
    raw.providerRevision.length >= 1 &&
    raw.providerRevision.length <= 200 &&
    Number.isSafeInteger(raw.ruleVersion) &&
    raw.ruleVersion >= 1 &&
    raw.contract === FINDING_CONTRACT_VERSION &&
    ersatzOk &&
    bezugOk &&
    spanGueltig({ start: raw.startOffset, end: raw.endOffset });
  // GL-5 (DATENVERTRAG §2.6, §3): Option, Hinweis und Stil werden nie automatisch angewendet. Schweregrad folgt der Art.
  // Anwendbar sind diese Arten nur mit einer sicheren Ersetzung (minimal-insert oder single-token); Stilvorschläge sind
  // in der Regel suggest-only und bleiben deshalb nur Anzeige. Fehler behalten die bisherige Prüfung unverändert.
  if (raw.findingKind !== 'error' && FINDING_KIND.includes(raw.findingKind)) {
    finding.severity = SCHWEREGRAD_OHNE_FEHLER[raw.findingKind];
  }
  const ohneFehlerOk =
    raw.findingKind === 'error' || finding.replacements.some((r) => SICHER_ANWENDBAR.includes(r.editSafety));
  // PRUEFLISTE PL-17 (an Paket A übergeben): Ersetzungen bleiben bei canApply false zur Anzeige erhalten; Wortlaut von DATENVERTRAG §2.4 klären.
  finding.canApply = schutzOk && ohneFehlerOk;
  return { finding, canApply: finding.canApply };
}
