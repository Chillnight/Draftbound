// W7-GrammatikEngine: JS-WASM-Adapter des Orthos-Grammatikkerns, ABI 2 (Owner Paket G, Aufgabe PG-1) – vorbehaltlich C0.
// Lädt den Kern fail-closed (SCHNITTSTELLEN.md §2b). Jeder Prüfauftrag wird in begrenzte Kernaufrufe zerlegt (§2d):
// Segmentierung an Absatz- und Satzgrenzen des Kerns, Aufrufgrenzen 16.000 Byte UTF-8 und 4.096 Token, weiche
// Abschnittsgröße 2.048 Byte (Arbeitseinheit; hängt nur vom Text ab, nie von Uhr oder Last), Rückgabe an den Eventloop nach jedem Aufruf, Notfallregel F2-R02 für
// überlange Sätze und Satzlängenregel (2.000 UTF-16). Jeder Abschnitt erhält Satzkontext (bis 64 Tokens je Seite, mindestens einen
// Nachbarsatz, den Absatz bis zu CALL_LIMITS.contextParagraphBytes je Seite) und die Epochenevidenz der ganzen Szene (set_document_evidence; ohne Angabe des Aufrufers die des Auftragstextes) und
// übernimmt nur Befunde mit Anker im eigenen Abschnitt; so bleiben satzübergreifende und dokumentweite Regeln schnittinvariant.
// Jeder Kernaufruf ist eine atomare Zustandsfolge ohne await (§2c). Befunde werden nach DATENVERTRAG §2.4 validiert,
// Kernpositionen genau einmal nach Szene-UTF-16 umgerechnet (CONTEXT-DATENVERTRAG §2.5) und nach der Kernbereichsregel
// (windows.mjs) dem Fenster zugeordnet. Es gibt keinen Rückfall auf LanguageTool oder Hunspell: der Status nennt den Grund.
import {
  ANALYSIS_FLAGS,
  CORE_CONTRACT_VERSION,
  FINDING_CONTRACT_VERSION,
  REGION_CODE,
  decodeAnalysis,
  decodeFindings,
  decodeSegmentation,
  epochCode,
  sameSource,
  validateFinding,
} from '../context/contract.mjs';
import {
  HIGH_SINGLE_QUOTATION_MARK,
  LOW_SINGLE_QUOTATION_MARK,
  isApostropheSubstitute,
  isLowMarkApostrophe,
  utf16ToUtf8,
  utf16ToUtf8Table,
  utf8ToUtf16,
} from '../context/position-map.mjs'; // F8: the apostrophe questions live there, shared with the speech run
import { ownsFinding } from '../context/windows.mjs';
import { RULE_IDS, RULE_TABLE_HASH, RULE_TABLE_TEXT, fnv1a64HexBytes, getRuleMetadata } from './rules-metadata.mjs';
import { evidenceFlags, normalizeOldSpellingEvidence, oldSpellingEvidence } from '../old-spelling-evidence.mjs';

// GLE-23 (Runde 2, Koordinator): Bestandsregeln mit Befundklasse likely werden als Hinweis angezeigt, solange ihre
// Romanstichprobe nicht mindestens 80 % echte Treffer zeigt (Messung Runde 2: keine Regel erreicht die Schwelle).
export const LIKELY_ALS_HINWEIS = new Set([
  'OG-DE-KONGRUENZ-0001',
  'OG-DE-KONGRUENZ-0002',
  'OG-DE-KONGRUENZ-0004',
  'DB-DE-AGREE-0001',
  'DB-DE-AGREE-0002',
  'DB-DE-AGREE-0003',
]);
/** Anzeigeart eines Rohbefunds: likely-Fehler dieser Regeln erscheinen als Hinweis, alles andere unverändert. */
export function anzeigeArt(f) {
  return f.kind === 'error' && f.certainty === 'likely' && LIKELY_ALS_HINWEIS.has(RULE_IDS[f.rule]) ? 'hint' : f.kind;
}

/** ABI-Version, die dieser Adapter verlangt (SCHNITTSTELLEN.md §2a). */
export const KERNEL_ABI = 2;

/**
 * Fähigkeiten, die dieser Adapter verlangt (fail-closed). Bit 3 DECLARED_V2 fehlt im Kern-Build bis Paket C; der Adapter
 * verlangt es deshalb noch nicht und verwendet das vorhandene Deklarationsformat (pruefliste PL-01).
 */
export const REQUIRED_FEATURES = Object.freeze([
  Object.freeze({ name: 'SET_DECLARED', bit: 0 }),
  Object.freeze({ name: 'SET_EPOCH', bit: 1 }),
  Object.freeze({ name: 'RULE_MASK_V2', bit: 2 }),
  Object.freeze({ name: 'STATE_SERIAL', bit: 4 }),
  Object.freeze({ name: 'BUILD_REVISION', bit: 5 }),
  Object.freeze({ name: 'RULE_TABLE', bit: 6 }),
  // DETERMINISMUS: document context of the spelling epoch (set_document_evidence). Without it the result would depend on the section size.
  Object.freeze({ name: 'DOCUMENT_EVIDENCE', bit: 8 }),
]);
/**
 * CODE-STANDARD D: Bit der optionalen Fähigkeit CHAT_SPANS (Export set_chat_spans). Der Kern erkennt keine Chat-Zeilen selbst; der Adapter reicht die Zeilen,
 * die das JavaScript (speller-genre.mjs, chatLines) bestimmt hat, je Kernaufruf mit. Fehlt die Fähigkeit, wird nichts übergeben und nichts als Chat befreit.
 */
export const CHAT_SPANS_BIT = 9;
/**
 * FEHLALARM-RK24N: bit of the optional capability ABBREVIATION_SPANS (export set_abbreviation_spans). The core recognises only abbreviations of an unpronounceable
 * shape itself; the evidence from the dictionary (the word is the beginning of a longer word) comes from the JavaScript side (abbreviation-evidence.mjs) with each core
 * call. Without the capability nothing is handed over and the shape rule alone applies.
 */
export const ABBREVIATION_SPANS_BIT = 10;
/**
 * F8b: bit of the optional capability SPEECH_SPANS (exports set_speech_spans and clear_speech_spans). The spans of direct speech come from the one speech run
 * (dialect-dialogue.mjs) through the context decision (speechSpans); with them the core sets its speech flag from the run. A job without the field, and a core
 * without the capability, are judged as before: the core pairs the quotation marks itself.
 */
export const SPEECH_SPANS_BIT = 11;
/** Bit der Fähigkeit DECLARED_V2 (noch nicht verlangt, siehe REQUIRED_FEATURES). */
// PRUEFLISTE PL-01 (angenommen, offen bis Paket C, TL 2026-10-15): DECLARED_V2 fehlt im Kern-Build (Bit 3 = 0). Der Adapter verlangt es bis Paket C nicht.
export const DECLARED_V2_BIT = 3;

/** Harte Schutzgrenze des Textes je Prüfauftrag in Bytes (SCHNITTSTELLEN.md §2d; CORE_LIMITS.text_bytes). */
export const TEXT_BYTE_LIMIT = 48_000;

/** Aufrufgrenzen und Messziele (SCHNITTSTELLEN.md §2d, CONTEXT-DATENVERTRAG §11, §11a; vorläufig, M4 misst). */
// PRUEFLISTE PL-15 (an M4 übergeben): Messziel 8 ms und Grenzen sind vorläufig; Messung am Candidate steht aus.
export const CALL_LIMITS = Object.freeze({
  bytes: 16_000,
  tokens: 4_096,
  // Deterministische Arbeitseinheit (DETERMINISMUS, Stufe B): UTF-8-Bytes des Kernbereichs eines Aufrufs. Der Schnitt hängt nur vom Text ab,
  // nie von Uhr oder Last. Gemessen: rund 1,7 ms je KB Kontext, also Ziel 8 ms bei etwa 2 KB Kern plus Überlappung (STUFE-A.md).
  softBytes: 2_048,
  // Kontextrand je Seite über die Überlappung hinaus: der Absatz des Kernbereichs wird bis zum Absatzanfang bzw. -ende mitgegeben, soweit dieser
  // Abstand zum Kernrand höchstens so viele Bytes beträgt. Absatzweite Regeln (Anführungszeichen, Absatzende, Nahbereich) sehen dann den ganzen Absatz.
  contextParagraphBytes: 2_048,
  targetMs: 8,
  sentenceUtf16: 2_000,
  resultBytes: 1_048_576,
  findingsPerCall: 2_000,
  findingsPerWindow: 512,
  declaredBytes: 16_777_216,
});

/** W8 M1-K (analyzeWords): word buffer in the core in bytes (80 UTF-16 units are at most 240 bytes), longest word in UTF-16 units (the view of the lexicon cuts at 80) and words per slice. */
const LEXICAL_WORD_BUFFER_BYTES = 512;
const LEXICAL_WORD_UTF16 = 80;
const LEXICAL_SLICE_WORDS = 256;

/** Überlappung je Seite eines Prüfabschnitts in Tokens (F2-R02 c; SCHNITTSTELLEN.md §2d). */
// PRUEFLISTE PL-14 (angenommen, offen, TL 2026-10-15): Schnittinvarianz nur für die geprüften Fälle belegt (Fixtures, Blöcke bis 2.500 Byte).
const OVERLAP_TOKENS = 64;

const MASKE_MAGIE = 'OGM2';
const BUILD_REVISION_RX = /^ogc\/([^/]+)\/([0-9a-f]{16})\/rules:(\d+)\/table:([0-9a-f]{16})$/u;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true });
const EPOCHEN = new Set([0, 1, 2]);
const EPOCHE_NACH_SCHREIBUNG = Object.freeze({ off: 0, 1996: 1, 1901: 2 });
/** Rohe Befundarten, die zugestellt werden (DATENVERTRAG §2.5, §2.6; GL-5 Schritt 0): Fehler, Option, Hinweis und Stil. */
const ZUGESTELLT = new Set(['error', 'option', 'hint', 'style']);

/** Fehler eines Setters, eines Kernaufrufs oder eines Auftrags; `status` ist das Ergebnis für den Auftrag. */
export class KernFehler extends Error {
  constructor(reason, status = 'unavailable') {
    super(reason);
    this.name = 'KernFehler';
    this.reason = reason;
    this.status = status;
  }
}

/**
 * A core call that threw anything but a KernFehler, for example a WebAssembly.RuntimeError after a panic (the core is built with panic = "abort").
 * The state of the instance is unknown from then on: it is discarded and built again (GrammarKernel recovery), never used further.
 */
class KernelTrap extends KernFehler {
  constructor(cause) {
    super('trap');
    this.name = 'KernelTrap';
    this.cause = cause;
  }
}

/** Traps in a row after which the core stays closed (fail-closed). A completed check call resets the count. */
const TRAP_LIMIT = 3;

/**
 * Baut die Regelmaske OGM2 (little-endian): Magie, u32 ruleCount, u64 ruleTableHash, je ⌈n/32⌉ u32-Wörter.
 * disabledIndexes: Indizes abgeschalteter Regeln (0 bis ruleCount − 1). Füllbits bleiben 0.
 */
export function encodeRuleMask({ ruleCount, ruleTableHash, disabledIndexes = [] }) {
  if (!Number.isSafeInteger(ruleCount) || ruleCount < 0 || ruleCount > 0xffffffff) throw new TypeError('ruleCount');
  if (typeof ruleTableHash !== 'string' || !/^[0-9a-f]{16}$/u.test(ruleTableHash)) throw new TypeError('ruleTableHash');
  const out = new Uint8Array(16 + 4 * Math.ceil(ruleCount / 32));
  const sicht = new DataView(out.buffer);
  out.set(ENCODER.encode(MASKE_MAGIE), 0);
  sicht.setUint32(4, ruleCount, true);
  sicht.setBigUint64(8, BigInt(`0x${ruleTableHash}`), true);
  for (const i of disabledIndexes) {
    if (!Number.isInteger(i) || i < 0 || i >= ruleCount) throw new RangeError(`Regelindex außerhalb der Tabelle: ${i}`);
    const o = 16 + 4 * Math.floor(i / 32);
    sicht.setUint32(o, (sicht.getUint32(o, true) | (1 << (i % 32))) >>> 0, true);
  }
  return out;
}

/** Liest eine Maske OGM2 und liefert die abgeschalteten Indizes; Format, Anzahl, Hash und Füllbits werden geprüft. */
function maskeLesen(bytes, anzahl, hashHex) {
  const laenge = 16 + 4 * Math.ceil(anzahl / 32);
  if (bytes.length !== laenge || String.fromCharCode(...bytes.subarray(0, 4)) !== MASKE_MAGIE)
    throw new KernFehler('ruleMask:format');
  const sicht = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (sicht.getUint32(4, true) !== anzahl) throw new KernFehler('ruleMask:count');
  if (sicht.getBigUint64(8, true) !== BigInt(`0x${hashHex}`)) throw new KernFehler('ruleMask:hash');
  const aus = [];
  for (let i = 0; i < anzahl; i++) {
    if (((sicht.getUint32(16 + 4 * Math.floor(i / 32), true) >>> (i % 32)) & 1) === 1) aus.push(i);
  }
  for (let i = anzahl; i < 32 * Math.ceil(anzahl / 32); i++) {
    if (((sicht.getUint32(16 + 4 * Math.floor(i / 32), true) >>> (i % 32)) & 1) === 1)
      throw new KernFehler('ruleMask:fill');
  }
  return aus;
}

/** Ergebnispuffer des Kerns als Kopie (vor jedem weiteren Kernaufruf zu lesen). */
function kopieErgebnis(ex) {
  return new Uint8Array(ex.memory.buffer, ex.result_ptr(), ex.result_len()).slice();
}

/**
 * Spans of one core call (chat lines, abbreviation words): the byte spans of the job text, clipped to the section [from, to) and relative to its start, as pairs
 * of u32 little endian (format of set_chat_spans and set_abbreviation_spans). A span that the section contains only in part stays valid for the part it contains.
 */
function clipSpanBuffer(spans, from, to) {
  const values = [];
  for (const [start, end] of spans) {
    const a = Math.max(start, from);
    const b = Math.min(end, to);
    if (a < b) values.push(a - from, b - from);
  }
  const buffer = new Uint8Array(values.length * 4);
  const view = new DataView(buffer.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value, true));
  return buffer;
}

/** Spans handed over by the caller (UTF-16): not empty, ascending, without overlap, inside the text. */
function spansAreValid(spans, textLength) {
  let end = 0;
  for (const span of spans) {
    if (
      !Number.isSafeInteger(span?.start) ||
      !Number.isSafeInteger(span?.end) ||
      span.start < end ||
      span.start >= span.end ||
      span.end > textLength
    ) {
      return false;
    }
    end = span.end;
  }
  return true;
}

/** Legt Bytes in den Kernspeicher; leere Puffer werden als (0, 0) übergeben, der Kern nimmt sie als leer an. */
function einlegen(ex, bytes) {
  if (bytes.length === 0) return [0, 0];
  const ptr = ex.alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  return [ptr, bytes.length];
}

async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Rückgabe an den Eventloop als Makrotask (Standard, wenn der Aufrufer keinen yieldPoint übergibt). */
function naechsterMakrotask() {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/** Prüft ABI, Fähigkeiten, Buildrevision, Regeltabelle, Pin und Selbsttest. Ohne Seiteneffekt auf den Instanzzustand. */
function pruefeKern(ex, { erwartet, pin, wasmSha256 }) {
  const fehler = (reason, teil = {}) => ({
    ready: false,
    reason,
    abi: null,
    features: null,
    buildRevision: null,
    ruleTable: null,
    ...teil,
  });
  const abi = ex.contract_version();
  if (abi !== KERNEL_ABI) return fehler(`abi:${abi}`);
  const features = ex.core_features() >>> 0;
  const fehlend = REQUIRED_FEATURES.find((f) => ((features >>> f.bit) & 1) !== 1);
  if (fehlend) return fehler(`feature:${fehlend.name}`, { abi, features });
  if (ex.build_revision() < 0) return fehler('build-revision:code', { abi, features });
  const buildRevision = DECODER.decode(kopieErgebnis(ex));
  const rev = BUILD_REVISION_RX.exec(buildRevision);
  if (!rev) return fehler('build-revision:format', { abi, features, buildRevision });
  const anzahl = ex.rule_table();
  if (anzahl < 0) return fehler('rule-table:code', { abi, features, buildRevision });
  const tabellenText = DECODER.decode(kopieErgebnis(ex));
  const ids = tabellenText === '' ? [] : tabellenText.split('\n');
  const hash = fnv1a64HexBytes(ENCODER.encode(tabellenText));
  const teil = {
    abi,
    features,
    buildRevision,
    ruleTable: { count: anzahl, hash },
    declaredV2: ((features >>> DECLARED_V2_BIT) & 1) === 1,
  };
  if (ids.length !== anzahl) return fehler('rule-table:count', teil);
  if (ids.length !== erwartet.ids.length || ids.some((id, i) => id !== erwartet.ids[i]))
    return fehler('rule-table:ids', teil);
  if (hash !== erwartet.hash) return fehler('rule-table:hash', teil);
  if (Number(rev[3]) !== anzahl) return fehler('build-revision:rules', teil);
  if (rev[4] !== erwartet.hash) return fehler('build-revision:table', teil);
  if (pin.buildRevision !== undefined && pin.buildRevision !== buildRevision) return fehler('pin:build-revision', teil);
  if (pin.sha256 !== undefined) {
    if (wasmSha256 === null) return fehler('pin:sha256-nicht-pruefbar', teil);
    if (wasmSha256 !== String(pin.sha256).toLowerCase()) return fehler('pin:sha256', teil);
  }
  for (const which of [0, 1, 2]) {
    if (ex.contract_selftest(which) < 0) return fehler(`selftest:${which}`, teil);
    try {
      const bytes = kopieErgebnis(ex);
      if (which === 0) decodeFindings(bytes);
      else if (which === 1) decodeSegmentation(bytes);
      else decodeAnalysis(bytes);
    } catch {
      return fehler(`selftest:${which}`, teil);
    }
  }
  return { ready: true, reason: null, ...teil };
}

/** Ergebnis eines Auftrags ohne Befunde (Abbruch, Grenze, Nichtverfügbarkeit). */
function ergebnisLeer(status, reason, extra = {}) {
  return {
    status,
    reason,
    findings: [],
    befunde: [],
    missing: [],
    partial: false,
    stateSerial: null,
    configurationRevision: extra.configurationRevision ?? null,
    sourceIdentity: extra.sourceIdentity ?? null,
    configurationId: extra.configurationId ?? null,
    utilityIncarnation: extra.utilityIncarnation ?? null,
    spanSystem: 'scene-utf16',
    eingeschraenkteVollstaendigkeit: false, // veraltet: konstant false (der Schnitt folgt keiner Uhr mehr); bleibt, weil der Vertrag öffentlich ist
    diagnostics: extra.diagnostics ?? null,
  };
}

/** Anzahl der Einträge in der sortierten Liste, die kleiner als x sind (untere Grenze). */
function untereGrenze(liste, x) {
  let lo = 0;
  let hi = liste.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (liste[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Absatzblöcke an „\n\n“ (Absatzende ist eine Satzgrenze, CONTEXT-DATENVERTRAG §2.1). Ausgabe: UTF-16- und Byte-Grenzen. */
function absatzBloecke(text, tabelle) {
  const grenzen = [];
  let von = 0;
  const rx = /\n\n/gu;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const bis = m.index + 2;
    grenzen.push([von, bis]);
    von = bis;
  }
  if (von < text.length) grenzen.push([von, text.length]);
  return grenzen.map(([u0, u1]) => ({ u0, u1, b0: tabelle[u0], b1: tabelle[u1] }));
}

/**
 * Je Einheit: beginnt sie einen Absatz? Die Lücke vor einer Einheit enthält ein „\n\n“ genau dann, wenn ein Absatzblock zwischen dem Ende der
 * vorigen Einheit und dem Satzanfang der Einheit endet (Byte-Positionen). Die erste Einheit beginnt immer einen Absatz.
 */
function absatzAnfaenge(einheiten, bloecke) {
  const anfang = new Array(einheiten.length).fill(false);
  let b = 0;
  for (let k = 0; k < einheiten.length; k += 1) {
    if (k === 0) {
      anfang[k] = true;
      continue;
    }
    while (b < bloecke.length && bloecke[b].b1 < einheiten[k - 1].end) b += 1;
    anfang[k] = b < bloecke.length && bloecke[b].b1 <= einheiten[k].sStart;
  }
  return anfang;
}

/** Verschiebt ein Merkmal „a-b“ (Byte-Positionen relativ zum Kernaufruf) um den Aufrufbeginn; andere Werte bleiben. */
function verschiebePaar(wert, versatz) {
  const m = /^(\d+)-(\d+)$/u.exec(wert);
  return m ? `${Number(m[1]) + versatz}-${Number(m[2]) + versatz}` : wert;
}

/** Eine Einheit ist ein Satz samt vorangehender Lücke. overlong: nicht prüfbar (F2-R02); langSatz: über 2.000 UTF-16. */
function baueEinheit(start, end, satz, tokStarts, tabelle, { limit, tokenLimit, schwelle }) {
  const tokens = untereGrenze(tokStarts, end) - untereGrenze(tokStarts, start);
  const overlong = satz?.overlong === true || end - start > limit || tokens > tokenLimit;
  const langSatz =
    !overlong && satz !== null && utf8ToUtf16(satz.end, tabelle) - utf8ToUtf16(satz.start, tabelle) > schwelle;
  return { start, end, sStart: satz?.start ?? start, sEnd: satz?.end ?? end, satz, tokens, overlong, langSatz };
}

/**
 * Bildet aus den Sätzen (absolute Byte-Spannen) die Einheiten, die die Lücken vor jedem Satz einschließen. Die letzte
 * Einheit reicht bis zum Textende. tokStarts: sortierte Tokenanfänge (absolut) für die Tokenzählung je Einheit.
 */
function einheitenAusSaetzen(saetze, tokStarts, textBytes, tabelle, optionen) {
  const einheiten = [];
  let von = 0;
  for (let i = 0; i < saetze.length; i++) {
    const s = saetze[i];
    if (s.end <= von) continue;
    const bis = i === saetze.length - 1 ? textBytes : s.end;
    einheiten.push(baueEinheit(von, bis, s, tokStarts, tabelle, optionen));
    von = bis;
  }
  if (einheiten.length === 0) return [baueEinheit(0, textBytes, null, tokStarts, tabelle, optionen)];
  if (von < textBytes) {
    const letzte = einheiten.pop();
    einheiten.push(baueEinheit(letzte.start, textBytes, letzte.satz, tokStarts, tabelle, optionen));
  }
  return einheiten;
}

/**
 * Offene Klammern und Anführungszeichen je Zeichenposition (UTF-16) des Auftragstextes; Absatzgrenzen („\n\n“) setzen den
 * Zustand zurück, weil Klammer- und Anführungsregeln absatzweit wirken („Klammer im Absatz“, explain.mjs).
 * Ausgabe: Uint8Array der Länge n+1, Wert 1 = offen nach den ersten k Zeichen.
 */
// PRUEFLISTE PL-13 (angenommen, offen): ASCII-Anführungszeichen als Umschalter (Heuristik); Stichprobe an dialoglastigen Romanen in M4.
function klammerOffen(text) {
  const offen = new Uint8Array(text.length + 1);
  let tiefe = 0;
  let ascii = false;
  // Low single marks of the paragraph that no high mark has closed yet.
  let lowSingleOpen = 0;
  for (let k = 0; k < text.length; k += 1) {
    const c = text[k];
    if (c === '\n' && k > 0 && text[k - 1] === '\n') {
      tiefe = 0;
      ascii = false;
      lowSingleOpen = 0;
    } else if (c === LOW_SINGLE_QUOTATION_MARK) {
      if (!isLowMarkApostrophe(text, k)) {
        tiefe += 1;
        lowSingleOpen += 1;
      }
    } else if (c === HIGH_SINGLE_QUOTATION_MARK) {
      if (lowSingleOpen > 0) {
        lowSingleOpen -= 1;
        tiefe = Math.max(0, tiefe - 1);
      } else if (!isApostropheSubstitute(text, k)) {
        tiefe = Math.max(0, tiefe - 1);
      }
    } else if ('([„»'.includes(c)) {
      tiefe += 1;
    } else if (')]“«'.includes(c)) {
      tiefe = Math.max(0, tiefe - 1);
    } else if (c === '"') {
      ascii = !ascii;
    }
    offen[k + 1] = tiefe > 0 || ascii ? 1 : 0;
  }
  return offen;
}

/**
 * Wählt den nächsten Kernabschnitt ab Einheit i. Normale Abschnitte fassen Einheiten zusammen, solange die weiche
 * Bytegrenze (CALL_LIMITS.softBytes, konstant) und die Tokengrenze gelten; überlange und langsätzige Einheiten stehen allein. Ein Abschnitt endet
 * nur an einer sicheren Schnittstelle (sicher[j]: Klammern und Anführungszeichen im Absatz geschlossen, oder Textende).
 * Gibt es im weichen Umfang keine, wird der harte Umfang genutzt; sonst gilt der offene Bereich bis zur nächsten sicheren
 * Stelle als nicht prüfbar (sentence-call-limit). Der Prüftext erhält je einen Nachbarsatz als Kontext (bis 64 Tokens je
 * Seite) innerhalb der harten Grenzen; übernommen werden nur Befunde mit Anker im Kern (CONTEXT-DATENVERTRAG §2.5, F2-R02 c).
 */
function naechsterAbschnitt(
  einheiten,
  i,
  sicher,
  {
    kern,
    kernTokens,
    kernVoll,
    kernTokensVoll,
    bytes: byteLimit,
    tokens: tokenLimit,
    textBytes,
    restTokens,
    absatzAnfang,
  }
) {
  const u = einheiten[i];
  // PRUEFLISTE PL-02 (angenommen, TL 2026-10-15): F2-R02 Buchstabe c entfällt, solange keine rein tokenbezogene Regel existiert. Buchstabe d ist umgesetzt.
  if (u.overlong)
    return {
      art: 'partial',
      grund: 'sentence-call-limit',
      start: u.start,
      end: u.end,
      ctxStart: u.start,
      ctxEnd: u.end,
      sStart: u.sStart,
      sEnd: u.sEnd,
      next: i + 1,
    };
  if (u.langSatz)
    return {
      art: 'langsatz',
      start: u.start,
      end: u.end,
      ctxStart: u.start,
      ctxEnd: u.end,
      sStart: u.sStart,
      sEnd: u.sEnd,
      next: i + 1,
    };
  const normal = (e) => !e.overlong && !e.langSatz;
  // Passt der ganze Rest in einen Aufruf, entfällt die Kontextreserve; sonst bleibt sie vorbehalten.
  const ganzRest = textBytes - u.start <= kernVoll && restTokens[i] <= kernTokensVoll;
  const weichBytes = ganzRest ? kernVoll : kern;
  const weichTokens = ganzRest ? kernTokensVoll : kernTokens;
  const laufe = (bisBytes, bisTokens) => {
    let e = i;
    let tok = u.tokens;
    while (
      e + 1 < einheiten.length &&
      normal(einheiten[e + 1]) &&
      einheiten[e + 1].end - u.start <= bisBytes &&
      tok + einheiten[e + 1].tokens <= bisTokens
    ) {
      e += 1;
      tok += einheiten[e].tokens;
    }
    return e;
  };
  const sichereLetzte = (von, bis) => {
    for (let k = bis; k >= von; k -= 1) if (sicher[k]) return k;
    return -1;
  };
  let j = sichereLetzte(i, laufe(weichBytes, weichTokens));
  if (j < 0) j = sichereLetzte(i, laufe(byteLimit, tokenLimit));
  // PL-08 entschieden (TL 2026-10-15): eigener Grund open-bracket für offene Klammer- oder Anführungsbereiche im Absatz.
  if (j < 0) {
    // Offener Bereich ohne sichere Schnittstelle im harten Umfang: bis zur nächsten sicheren Stelle nicht prüfbar.
    let m = i;
    while (m < einheiten.length - 1 && !sicher[m]) m += 1;
    return {
      art: 'partial',
      grund: 'open-bracket',
      start: u.start,
      end: einheiten[m].end,
      ctxStart: u.start,
      ctxEnd: einheiten[m].end,
      sStart: u.sStart,
      sEnd: einheiten[m].sEnd,
      next: m + 1,
    };
  }
  const end = einheiten[j].end;
  let kernTok = 0;
  for (let k = i; k <= j; k += 1) kernTok += einheiten[k].tokens;
  // Überlappung je Seite bis OVERLAP_TOKENS Tokens (F2-R02 c); die harte Grenze gilt, nicht die weiche Zielgröße.
  let ctxStart = u.start;
  let ctxEnd = end;
  let vorTok = 0;
  let nachTok = 0;
  let s = i;
  while (
    s > 0 &&
    normal(einheiten[s - 1]) &&
    vorTok + einheiten[s - 1].tokens <= OVERLAP_TOKENS &&
    ctxEnd - einheiten[s - 1].start <= byteLimit &&
    kernTok + vorTok + nachTok + einheiten[s - 1].tokens <= tokenLimit
  ) {
    s -= 1;
    vorTok += einheiten[s].tokens;
    ctxStart = einheiten[s].start;
  }
  let t = j;
  while (
    t + 1 < einheiten.length &&
    normal(einheiten[t + 1]) &&
    nachTok + einheiten[t + 1].tokens <= OVERLAP_TOKENS &&
    einheiten[t + 1].end - ctxStart <= byteLimit &&
    kernTok + vorTok + nachTok + einheiten[t + 1].tokens <= tokenLimit
  ) {
    t += 1;
    nachTok += einheiten[t].tokens;
    ctxEnd = einheiten[t].end;
  }
  // Kontextrand (DETERMINISMUS): mindestens ein Nachbarsatz je Seite, auch wenn er länger als OVERLAP_TOKENS ist (sonst endet der Kontext mitten im
  // Absatz, und Randregeln wie "Satz bricht ab" sehen ein Textende), und der Absatz bis zum Absatzanfang bzw. -ende (contextParagraphBytes).
  const passt = (von, bis) =>
    einheiten[bis].end - einheiten[von].start <= byteLimit &&
    einheiten.slice(von, bis + 1).reduce((summe, e) => summe + e.tokens, 0) <= tokenLimit;
  const absatzGrenze = CALL_LIMITS.contextParagraphBytes;
  while (
    s > 0 &&
    normal(einheiten[s - 1]) &&
    ((s === i && !absatzAnfang[s]) || (!absatzAnfang[s] && u.start - einheiten[s - 1].start <= absatzGrenze)) &&
    passt(s - 1, t)
  ) {
    s -= 1;
    ctxStart = einheiten[s].start;
  }
  if (s === i && s > 0 && normal(einheiten[s - 1]) && passt(s - 1, t)) {
    s -= 1;
    ctxStart = einheiten[s].start;
  }
  while (
    t + 1 < einheiten.length &&
    normal(einheiten[t + 1]) &&
    ((t === j && !absatzAnfang[t + 1]) || (!absatzAnfang[t + 1] && einheiten[t + 1].end - end <= absatzGrenze)) &&
    passt(s, t + 1)
  ) {
    t += 1;
    ctxEnd = einheiten[t].end;
  }
  if (t === j && t + 1 < einheiten.length && normal(einheiten[t + 1]) && passt(s, t + 1)) {
    t += 1;
    ctxEnd = einheiten[t].end;
  }
  return { art: 'normal', start: u.start, end, ctxStart, ctxEnd, next: j + 1 };
}

/** Gleichheit von Befund und aktuellem Zustand für Annahme und Anwendung (nur Hilfe; die Anwendung prüft G-5). */
// PL-04 entschieden (TL 2026-10-15): sameSource prüft projectIncarnation (contract.mjs); die Zusatzprüfung hier entfällt.
export function eigentuemerGleich(befund, aktuell) {
  return (
    !!befund &&
    !!aktuell &&
    befund.canApply === true &&
    sameSource(befund.sourceIdentity, aktuell.sourceIdentity) &&
    befund.configurationId === aktuell.configurationId &&
    befund.configurationRevision === aktuell.configurationRevision &&
    befund.utilityIncarnation === aktuell.utilityIncarnation
  );
}

class GrammarKernel {
  #ex;
  #erwartet;
  #bytes;
  #status;
  #bekannt = false;
  #soll = null;
  #queue = Promise.resolve();
  #ids;
  #index;
  #tokenOnly;
  #satzAbhaengig;
  #grenzen;
  #uhr;
  // Zeitstrategie: nur noch Namensschutz der Schnittstelle. Beide Werte liefern dieselben Abschnitte (Schnitt nach CALL_LIMITS.softBytes, unabhängig
  // von Uhr, Last und früheren Aufträgen). Die Uhr dient ausschließlich der Diagnose (diagnostics.maxMsJeAufruf).
  #zeitstrategie;
  #deklariertBytes = 0;
  #abgedeckt = Object.freeze([]);
  #wordBuffer = 0;
  #pin;
  #wasmSha256;
  // Builds fresh exports of the same module after a trap; null when the kernel was created from injected exports without a factory.
  #instantiate;
  #consecutiveTraps = 0;
  // A trap outside a queued job (releaseDeclared): the instance is rebuilt before the next job runs.
  #trapPending = false;

  constructor(
    ex,
    {
      erwartet,
      pin,
      wasmSha256,
      dictBytes,
      synthBytes,
      reviewedBytes,
      grenzen,
      uhr,
      zeitstrategie = 'adaptiv',
      instantiate = null,
    }
  ) {
    this.#erwartet = erwartet;
    this.#pin = pin;
    this.#wasmSha256 = wasmSha256;
    this.#instantiate = instantiate;
    this.#bytes = { dictBytes, synthBytes, reviewedBytes };
    this.#grenzen = grenzen;
    this.#uhr = uhr;
    this.#zeitstrategie = zeitstrategie;
    this.#ids = erwartet.ids;
    this.#index = new Map(erwartet.ids.map((id, i) => [id, i]));
    const abhaengig = erwartet.ids.map((id) => getRuleMetadata(id)?.dependsOn ?? ['token', 'sentence']);
    this.#tokenOnly = erwartet.ids.flatMap((_, i) =>
      abhaengig[i].length === 1 && abhaengig[i][0] === 'token' ? [i] : []
    );
    this.#satzAbhaengig = erwartet.ids.flatMap((_, i) =>
      abhaengig[i].length === 1 && abhaengig[i][0] === 'token' ? [] : [i]
    );
    this.#adopt(ex);
  }

  /**
   * Takes over an instance as at load: checks ABI, capabilities, build revision, rule table, pin and self-test, then initialises it (fail-closed:
   * the status names the first deviation). Used for the first instance and for the one built after a trap.
   */
  #adopt(ex) {
    this.#ex = ex;
    this.#bekannt = false;
    this.#soll = null;
    this.#wordBuffer = 0;
    this.#deklariertBytes = 0;
    this.#status = pruefeKern(ex, { erwartet: this.#erwartet, pin: this.#pin, wasmSha256: this.#wasmSha256 });
    if (this.#status.ready) {
      try {
        this.#initialisieren();
      } catch (err) {
        if (!(err instanceof KernFehler)) throw err;
        this.#status = { ...this.#status, ready: false, reason: err.reason };
      }
    }
    this.#abgedeckt = this.#status.ready ? Object.freeze([...this.#ids]) : Object.freeze([]);
  }

  /**
   * Runs a synchronous sequence of core calls. Anything thrown that is no KernFehler is a trap: the state of the instance is unknown. An instance with
   * a pending trap (releaseDeclared between two calls of a job) is not called again; the running job ends as trapped and recovers.
   */
  #guarded(coreCalls) {
    if (this.#trapPending) throw new KernelTrap(null);
    try {
      return coreCalls();
    } catch (err) {
      if (err instanceof KernFehler) throw err;
      this.#bekannt = false;
      this.#trapPending = true;
      throw new KernelTrap(err);
    }
  }

  /**
   * After a trap: the instance is discarded and built again from the module (or the injected factory) and taken over as at load; the setters run
   * again with the next call, because the target state starts empty. Fail-closed when there is nothing to build from, when the new instance does not
   * pass the load checks, or after TRAP_LIMIT traps in a row. Runs inside the job queue, so no other job sees the instance in between.
   */
  async #recoverFromTrap() {
    this.#trapPending = false;
    this.#consecutiveTraps += 1;
    this.#bekannt = false;
    if (this.#consecutiveTraps >= TRAP_LIMIT) return this.#close('trap-limit');
    if (this.#instantiate === null) return this.#close('trap');
    let ex;
    try {
      ex = await this.#instantiate();
    } catch {
      return this.#close('trap:instantiate');
    }
    if (this.#ex === null) return undefined; // disposed while the new instance was built
    // A factory that delivers no exports object delivers no instance: the old one stays discarded and the core is closed.
    if (ex === null || typeof ex !== 'object') return this.#close('trap:instantiate');
    try {
      this.#adopt(ex);
    } catch {
      return this.#close('trap:reload');
    }
    return undefined;
  }

  /** Closes the core for good; every later job is answered with `unavailable` and this reason. The instance is not called again. */
  #close(reason) {
    if (this.#ex === null) return;
    this.#bekannt = false;
    this.#status = { ...this.#status, ready: false, reason };
  }

  /** Status des Kerns: ready, reason (Grund bei Abweichung), abi, features, buildRevision, ruleTable, declaredV2. */
  get status() {
    return this.#status;
  }

  /** Revision für Cache-Schlüssel (Buildrevision mit Regeltabellen-Hash); null, wenn der Kern nicht bereit ist. */
  get revision() {
    return this.#status.ready ? this.#status.buildRevision : null;
  }

  /**
   * Regel-IDs der Regeltabelle des Kerns in Indexreihenfolge (PG2-12, Runde 3). Leer, solange der Kern nicht bereit ist.
   * Die Bestandsengine schaltet die Bestandsregeln mit genau diesen IDs ab, solange der Kern bereit ist.
   */
  get ruleIds() {
    return this.#status.ready ? this.#abgedeckt : Object.freeze([]);
  }

  /** true nach dispose(). */
  get disposed() {
    return this.#ex === null;
  }

  memory() {
    return { wasmBytes: this.#ex?.memory?.buffer?.byteLength ?? null, declaredBytes: this.#deklariertBytes };
  }

  /**
   * Prüft einen Textabschnitt. Aufträge laufen nacheinander. Ergebnis: { status, reason, findings (Rohbefunde, Byte-
   * Offsets im Auftragstext), befunde (validierte Befunde, Szene-UTF-16), missing, partial, stateSerial, Eigentümerfelder,
   * diagnostics }. Status: ok | unavailable | stale | aborted | budget-limited | not-applicable.
   */
  checkWindow(job, { signal, yieldPoint } = {}) {
    const lauf = this.#queue.then(() => this.#auftrag(job, signal, yieldPoint ?? naechsterMakrotask));
    this.#queue = lauf.then(
      () => undefined,
      () => undefined
    );
    return lauf;
  }

  /**
   * Gibt den Deklarationspuffer im Kern frei (Projektwechsel, SCHNITTSTELLEN.md Speicher): set_declared mit leerem Puffer
   * und Zähler 0. Ohne Initialisierung oder ohne gesetzten Puffer ein No-op. Ein Setterfehler verwirft die Instanz-
   * kenntnis; der nächste Auftrag initialisiert neu (wie bei den Setzern des Auftragsablaufs).
   */
  releaseDeclared() {
    if (this.#ex === null) return;
    this.#deklariertBytes = 0;
    if (!this.#bekannt || this.#soll === null || this.#soll.deklariert === null || this.#soll.deklariert === '') return;
    let code;
    try {
      code = this.#guarded(() => this.#ex.set_declared(0, 0));
    } catch {
      return; // a trap: the instance is rebuilt before the next job (#trapPending)
    }
    if (code !== 0) this.#bekannt = false;
    else this.#soll.deklariert = '';
  }

  /**
   * W8 M1-K: lexical readings of single word forms from the instance that is already loaded (no second instance): per form
   * the candidates of the lexicon with the analysis flags, as the lexical provider delivers them. The call waits in the queue
   * of the checks, so it never runs between two sections of a check. The answer must not depend on the project, so the call
   * first releases the declaration (project words, world entries) like `releaseDeclared()`: the lexicon is asked without
   * declared words. The next check binds its declaration again (it passes it with every job; the bookkeeping of the adapter
   * knows that the core holds none). The work runs in slices with a hand-back to the event loop in between.
   * @param {{word:string, sentenceInitial?:boolean}[]} words
   * @param {{region:string, signal?:AbortSignal, yieldPoint?:()=>Promise<void>}} options
   * @returns {Promise<{status:'ok'|'unavailable'|'aborted'|'not-applicable', reason?:string, results:{flags:number, candidates:object[]}[]}>}
   */
  analyzeWords(words, { region, signal, yieldPoint } = {}) {
    const run = this.#queue.then(() =>
      this.#analyzeWordsQueued(words, region, signal, yieldPoint ?? naechsterMakrotask)
    );
    this.#queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async #analyzeWordsQueued(words, region, signal, yieldPoint) {
    const none = (status, reason) => ({ status, reason, results: [] });
    if (this.#trapPending) await this.#recoverFromTrap();
    const ex = this.#ex;
    if (ex === null || !this.#status.ready) return none('unavailable', this.#status.reason ?? 'disposed');
    if (!Array.isArray(words) || words.some((entry) => typeof entry?.word !== 'string')) throw new TypeError('words');
    if (signal?.aborted) return none('aborted', 'aborted');
    this.releaseDeclared();
    if (this.#trapPending) {
      await this.#recoverFromTrap();
      return none('unavailable', 'trap');
    }
    const regionCode = REGION_CODE[region];
    if (regionCode === undefined)
      return none(typeof region === 'string' && region.startsWith('en') ? 'not-applicable' : 'unavailable', 'region');
    if (typeof ex.analyze_word !== 'function' || typeof ex.result_ptr !== 'function')
      return none('unavailable', 'lexical-unsupported');
    const results = [];
    try {
      this.#wordBuffer ||= this.#guarded(() => ex.alloc(LEXICAL_WORD_BUFFER_BYTES));
      for (let i = 0; i < words.length; i++) {
        if (i > 0 && i % LEXICAL_SLICE_WORDS === 0) {
          await yieldPoint();
          if (signal?.aborted) return none('aborted', 'aborted');
          if (this.#ex === null) return none('unavailable', 'disposed');
        }
        const { word, sentenceInitial = false } = words[i];
        const bytes = ENCODER.encode(String(word));
        if (word.length > LEXICAL_WORD_UTF16) {
          results.push({ flags: ANALYSIS_FLAGS.TOO_LONG | ANALYSIS_FLAGS.UNKNOWN_WORD, candidates: [] });
          continue;
        }
        // The call, the copy of the result buffer and its decoding are one core call: a failure in any of them is a trap.
        const analysis = this.#guarded(() => {
          new Uint8Array(ex.memory.buffer, this.#wordBuffer, bytes.length).set(bytes);
          const n = ex.analyze_word(this.#wordBuffer, bytes.length, sentenceInitial ? 1 : 0, regionCode);
          return n < 0 ? n : decodeAnalysis(kopieErgebnis(ex));
        });
        if (typeof analysis === 'number') return none('unavailable', `lexical:${analysis}`);
        results.push(analysis);
      }
    } catch (err) {
      if (!(err instanceof KernelTrap)) throw err;
      await this.#recoverFromTrap();
      return none('unavailable', err.reason);
    }
    return { status: 'ok', results };
  }

  dispose() {
    this.#ex = null;
    this.#bekannt = false;
    this.#status = { ...this.#status, ready: false, reason: 'disposed' };
  }

  #initialisieren() {
    const ex = this.#ex;
    const [dictPtr, dictLen] = einlegen(ex, this.#bytes.dictBytes);
    const [synthPtr, synthLen] = einlegen(ex, this.#bytes.synthBytes);
    const [revPtr, revLen] = einlegen(ex, this.#bytes.reviewedBytes);
    const code = ex.init(dictPtr, dictLen, synthPtr, synthLen, revPtr, revLen);
    if (code !== 0) throw new KernFehler(`init:${code}`);
    this.#soll = {
      deklariert: null,
      epoche: null,
      maske: null,
      documentEvidence: null,
      chatSpans: null,
      abbreviationSpans: null,
      speechSpans: 'unset', // init leaves the speech spans unset
    };
    this.#bekannt = true;
  }

  /** Normalisiert den Auftrag; Fehler der Eingabeform werfen TypeError, Zustände ergeben { ok: false, status, reason }. */
  #normalisiere(job) {
    if (!job || typeof job !== 'object') throw new TypeError('job');
    if (typeof job.text !== 'string') throw new TypeError('job.text');
    const regionCode = REGION_CODE[job.region];
    if (regionCode === undefined) {
      // Englisch erreicht den Kern nie (G4b): defensive Antwort, keine Prüfung.
      const status = typeof job.region === 'string' && job.region.startsWith('en') ? 'not-applicable' : 'unavailable';
      return { ok: false, status, reason: 'region' };
    }
    let epoche;
    if (job.historicalSpelling !== undefined) {
      if (!Object.hasOwn(EPOCHE_NACH_SCHREIBUNG, job.historicalSpelling))
        return { ok: false, status: 'unavailable', reason: 'invalid-configuration' };
      epoche = epochCode(job.historicalSpelling);
    } else {
      epoche = job.epoch ?? 0;
      if (!EPOCHEN.has(epoche)) return { ok: false, status: 'unavailable', reason: 'epoch' };
    }
    const bytes = ENCODER.encode(job.text);
    if (bytes.length > TEXT_BYTE_LIMIT) return { ok: false, status: 'budget-limited', reason: 'text-bytes' };
    const deklariert = job.declared ?? new Uint8Array(0);
    if (!(deklariert instanceof Uint8Array)) throw new TypeError('job.declared');
    // PRUEFLISTE PL-10 (angenommen, offen bis Paket C): fensterrelevante Deklarationsteilmenge (CONTEXT-DATENVERTRAG §16.1) folgt mit Paket C; bis dahin nur Obergrenze 16 MiB.
    if (deklariert.length > CALL_LIMITS.declaredBytes)
      return { ok: false, status: 'budget-limited', reason: 'declared-bytes' };
    if (job.ruleMask !== undefined && !(job.ruleMask instanceof Uint8Array)) throw new TypeError('job.ruleMask');
    if (job.disabledRules !== undefined && !Array.isArray(job.disabledRules)) throw new TypeError('job.disabledRules');
    const d0 = new Set();
    let inert = 0;
    for (const id of job.disabledRules ?? []) {
      const i = this.#index.get(id);
      if (i === undefined) inert += 1;
      else d0.add(i);
    }
    if (job.ruleMask !== undefined) {
      try {
        for (const i of maskeLesen(job.ruleMask, this.#ids.length, this.#erwartet.hash)) d0.add(i);
      } catch (err) {
        if (err instanceof KernFehler) return { ok: false, status: 'unavailable', reason: err.reason };
        throw err;
      }
    }
    // Epochenevidenz der Szene (Kontextwert des Aufrufers wie redeStart); ein Aufrufer ohne Angabe bekommt die Evidenz des Auftragstextes, wie bisher.
    let evidence;
    if (job.oldSpellingEvidence === undefined) evidence = oldSpellingEvidence(job.text);
    else {
      evidence = normalizeOldSpellingEvidence(job.oldSpellingEvidence);
      if (evidence === null) return { ok: false, status: 'unavailable', reason: 'invalid-configuration' };
    }
    // Chat-Zeilen des Auftragstextes (UTF-16-Spannen aus speller-genre.mjs chatLines): aufsteigend, ohne Überlappung, im Text.
    const chatSpans = job.chatSpans ?? [];
    if (!Array.isArray(chatSpans)) throw new TypeError('job.chatSpans');
    // Abbreviation words of the job text (UTF-16 spans from abbreviation-evidence.mjs): same rules as for the chat lines.
    const abbreviationSpans = job.abbreviationSpans ?? [];
    if (!Array.isArray(abbreviationSpans)) throw new TypeError('job.abbreviationSpans');
    if (!spansAreValid(chatSpans, job.text.length) || !spansAreValid(abbreviationSpans, job.text.length)) {
      return { ok: false, status: 'unavailable', reason: 'invalid-configuration' };
    }
    // F8b: the speech spans of the job text (UTF-16 spans of the one speech run, from the context decision). An array, also an empty one, is set; without
    // the field the core pairs the quotation marks itself, as for every caller before F8b.
    const speechSpans = job.speechSpans;
    if (speechSpans !== undefined) {
      if (!Array.isArray(speechSpans)) throw new TypeError('job.speechSpans');
      if (!spansAreValid(speechSpans, job.text.length)) return { ok: false, status: 'unavailable', reason: 'invalid-configuration' };
    }
    const windowBase = job.windowBase ?? 0;
    if (!Number.isSafeInteger(windowBase) || windowBase < 0) throw new TypeError('job.windowBase');
    const core = job.core ?? { start: 0, end: job.text.length };
    if (
      !Number.isSafeInteger(core.start) ||
      !Number.isSafeInteger(core.end) ||
      core.start < 0 ||
      core.start > core.end ||
      core.end > job.text.length
    ) {
      throw new TypeError('job.core');
    }
    return {
      ok: true,
      text: job.text,
      bytes,
      regionCode,
      epoche,
      deklariert,
      documentEvidenceFlags: evidenceFlags(evidence),
      chatSpans,
      abbreviationSpans,
      speechSpans,
      d0,
      inert,
      windowBase,
      core,
      isLast: Boolean(job.isLastWindow ?? job.core === undefined),
      sceneId: job.sceneId,
      id: {
        sourceIdentity: job.sourceIdentity,
        configurationId: job.configurationId,
        configurationRevision: job.configurationRevision,
        utilityIncarnation: job.utilityIncarnation,
      },
    };
  }

  async #auftrag(job, signal, yieldPoint) {
    if (this.#trapPending) await this.#recoverFromTrap();
    if (this.#ex === null || !this.#status.ready) return ergebnisLeer('unavailable', this.#status.reason);
    if (signal?.aborted) return ergebnisLeer('aborted', 'signal');
    const p = this.#normalisiere(job);
    if (!p.ok) return ergebnisLeer(p.status, p.reason);
    const id = p.id;
    const diag = {
      aufrufe: 0,
      segmentAufrufe: 0,
      maxBytesJeAufruf: 0,
      maxMsJeAufruf: 0,
      abschnitte: 0,
      verworfenArt: { option: 0, hint: 0, style: 0 },
      nichtBesessen: 0,
      ungueltigeSpans: 0,
      inerteRegelIds: p.inert,
      langSaetze: 0,
      ueberlang: 0,
      offeneKlammer: 0,
      zeitstrategie: this.#zeitstrategie,
    };
    const extra = {
      configurationRevision: id.configurationRevision,
      sourceIdentity: id.sourceIdentity,
      configurationId: id.configurationId,
      utilityIncarnation: id.utilityIncarnation,
      diagnostics: diag,
    };
    const tabelle = utf16ToUtf8Table(p.text);
    // Chat-Zeilen als UTF-8-Bytespannen des Auftragstextes; je Aufruf werden sie auf den Abschnitt zugeschnitten (chatSpanBuffer).
    const chatBytes = p.chatSpans.map((span) => [utf16ToUtf8(span.start, tabelle), utf16ToUtf8(span.end, tabelle)]);
    const abbreviationBytes = p.abbreviationSpans.map((span) => [
      utf16ToUtf8(span.start, tabelle),
      utf16ToUtf8(span.end, tabelle),
    ]);
    // F8b: the speech spans as byte spans of the job text (converted exactly once); null when the caller handed none over.
    const speechBytes =
      p.speechSpans === undefined ? null : p.speechSpans.map((span) => [utf16ToUtf8(span.start, tabelle), utf16ToUtf8(span.end, tabelle)]);
    const fenster = { coreStart: p.windowBase + p.core.start, coreEnd: p.windowBase + p.core.end };
    const roh = [];
    const befunde = [];
    const fehlend = [];
    let letzteSerie = null;
    try {
      const einheiten = await this.#einheiten(p, tabelle, signal, yieldPoint, diag);
      if (einheiten === null) return ergebnisLeer('aborted', 'signal', extra);
      diag.abschnitte = einheiten.length;
      // Tokens des Restes ab Einheit k; ∞, wenn der Rest eine nicht prüfbare Einheit enthält.
      const restTokens = new Array(einheiten.length + 1).fill(0);
      for (let k = einheiten.length - 1; k >= 0; k -= 1) {
        restTokens[k] =
          einheiten[k].overlong || einheiten[k].langSatz ? Infinity : restTokens[k + 1] + einheiten[k].tokens;
      }
      // Sichere Schnittstellen: nach der Einheit sind Klammern und Anführungszeichen im Absatz geschlossen (oder Textende).
      const absatzAnfang = absatzAnfaenge(einheiten, absatzBloecke(p.text, tabelle));
      const offen = klammerOffen(p.text);
      const sicher = einheiten.map((u, k) => k === einheiten.length - 1 || offen[utf8ToUtf16(u.end, tabelle)] === 0);
      let i = 0;
      while (i < einheiten.length) {
        if (signal?.aborted) return ergebnisLeer('aborted', 'signal', extra);
        // Platz für den Satzkontext vorbehalten: Kernabschnitte füllen die harte Grenze nicht vollständig.
        const harteBytes = this.#grenzen.bytes;
        const harteTokens = this.#grenzen.tokens;
        const reserveBytes = Math.min(2_048, Math.floor(harteBytes / 4));
        const reserveTokens = Math.min(2 * OVERLAP_TOKENS, Math.floor(harteTokens / 8));
        const softBytes = Math.min(CALL_LIMITS.softBytes, harteBytes);
        const schnittOptionen = (budget) => ({
          kern: Math.max(1, Math.min(budget, harteBytes - reserveBytes)),
          kernTokens: harteTokens - reserveTokens,
          kernVoll: Math.max(1, Math.min(budget, harteBytes)),
          kernTokensVoll: harteTokens,
          bytes: harteBytes,
          tokens: harteTokens,
          textBytes: p.bytes.length,
          restTokens,
          absatzAnfang,
        });
        const ab = naechsterAbschnitt(einheiten, i, sicher, schnittOptionen(softBytes));
        i = ab.next;
        if (ab.art === 'partial') {
          if (ab.grund === 'open-bracket') diag.offeneKlammer += 1;
          else diag.ueberlang += 1;
          fehlend.push({
            start: p.windowBase + utf8ToUtf16(ab.sStart, tabelle),
            end: p.windowBase + utf8ToUtf16(ab.sEnd, tabelle),
            reason: ab.grund,
          });
          continue;
        }
        // PRUEFLISTE PL-12 (an Paket D übergeben): Pfad Satzlängenregel mit Teilaufruf ist ohne token-only Regel nicht getestet.
        if (ab.art === 'langsatz') {
          diag.langSaetze += 1;
          fehlend.push({
            start: p.windowBase + utf8ToUtf16(ab.sStart, tabelle),
            end: p.windowBase + utf8ToUtf16(ab.sEnd, tabelle),
            reason: 'sentence-length',
          });
          if (this.#tokenOnly.length === 0) continue;
        }
        const maske = this.#maske(p, ab.art === 'langsatz');
        const t0 = this.#uhr();
        const res = this.#aufrufSync({
          text: p.bytes.subarray(ab.ctxStart, ab.ctxEnd),
          regionCode: p.regionCode,
          epoche: p.epoche,
          deklariert: p.deklariert,
          maske,
          documentEvidenceFlags: p.documentEvidenceFlags,
          chatSpans: clipSpanBuffer(chatBytes, ab.ctxStart, ab.ctxEnd),
          abbreviationSpans: clipSpanBuffer(abbreviationBytes, ab.ctxStart, ab.ctxEnd),
          speechSpans: speechBytes === null ? null : clipSpanBuffer(speechBytes, ab.ctxStart, ab.ctxEnd),
        });
        const ms = this.#uhr() - t0;
        letzteSerie = res.serial;
        diag.aufrufe += 1;
        diag.maxBytesJeAufruf = Math.max(diag.maxBytesJeAufruf, ab.ctxEnd - ab.ctxStart);
        diag.maxMsJeAufruf = Math.max(diag.maxMsJeAufruf, ms);
        const cb = ab.ctxStart;
        const cl = ab.ctxEnd - ab.ctxStart;
        for (const f of res.raw) {
          if (
            !(f.start <= f.end && f.end <= cl) ||
            (f.insertion !== null && f.insertion > cl) ||
            f.related.some(([a, b]) => !(a <= b && b <= cl))
          ) {
            diag.ungueltigeSpans += 1;
            continue;
          }
          if (!ZUGESTELLT.has(f.kind)) {
            // GL-P3 (Zählung, keine Befundänderung): Verworfene Arten nur im besitzenden Abschnitt zählen. Überlappende
            // Fenster liefern denselben Hinweis mehrfach; ohne diese Prüfung zählt die Diagnose ihn je Fenster neu.
            const ankerArt = cb + (f.insertion === null ? f.start : f.insertion);
            if (
              (ankerArt >= ab.start && ankerArt < ab.end) ||
              (ankerArt === p.bytes.length && ab.end === p.bytes.length)
            ) {
              diag.verworfenArt[f.kind] = (diag.verworfenArt[f.kind] ?? 0) + 1;
            }
            continue;
          }
          // Ankerbesitz im Abschnitt (Kernbereich): Befunde im Kontext gehören dem Nachbarabschnitt.
          const ankerAuftrag = cb + (f.insertion === null ? f.start : f.insertion);
          const eigen =
            (ankerAuftrag >= ab.start && ankerAuftrag < ab.end) ||
            (ankerAuftrag === p.bytes.length && ab.end === p.bytes.length);
          if (!eigen) {
            diag.nichtBesessen += 1;
            continue;
          }
          let sU;
          let eU;
          let iU;
          let relU;
          try {
            sU = utf8ToUtf16(cb + f.start, tabelle);
            eU = utf8ToUtf16(cb + f.end, tabelle);
            iU = f.insertion === null ? null : utf8ToUtf16(cb + f.insertion, tabelle);
            relU = f.related.map(([a, b]) => [utf8ToUtf16(cb + a, tabelle), utf8ToUtf16(cb + b, tabelle)]);
          } catch (err) {
            if (!(err instanceof RangeError)) throw err;
            diag.ungueltigeSpans += 1;
            continue;
          }
          const szS = p.windowBase + sU;
          const szE = p.windowBase + eU;
          const szI = iU === null ? null : p.windowBase + iU;
          const anker = szI ?? szS;
          // PL-18 umgesetzt (TL 2026-10-15): Einfüge- und EOF-Besitz über windows.mjs; Test „EOF-Besitz“ in w7-ge-pg1-kernel.test.mjs.
          if (!ownsFinding(fenster, { start: anker }, { isLastWindow: p.isLast })) {
            diag.nichtBesessen += 1;
            continue;
          }
          // Merkmal „pair“ trägt Byte-Positionen relativ zum Kernaufruf (komma/relativ.rs): auf Auftragsbyte verschieben.
          // Merkmal „reading“ (QG5 R1-1, additiv): die Regel erklärt, dass ihr Urteil auf der Lesart der verwandten Wörter beruht. Nur der Wert „related“
          // und nur mit mindestens einer verwandten Stelle ist gültig; sonst wird das Merkmal verworfen (Folgefehler-Auflösung, responsibility.mjs).
          const evidenz = f.evidence
            .filter(([k, v]) => k !== 'reading' || (v === 'related' && f.related.length > 0))
            .map(([k, v]) => [k, k === 'pair' ? verschiebePaar(v, cb) : v]);
          roh.push({
            rule: f.rule,
            start: cb + f.start,
            end: cb + f.end,
            insertion: f.insertion === null ? null : cb + f.insertion,
            kind: anzeigeArt(f),
            certainty: f.certainty,
            related: f.related.map(([a, b]) => [cb + a, cb + b]),
            replacements: f.replacements,
            evidence: evidenz,
          });
          const szenePaar = (v) => {
            const m = /^(\d+)-(\d+)$/u.exec(v);
            if (!m) return v;
            try {
              return `${p.windowBase + utf8ToUtf16(Number(m[1]), tabelle)}-${p.windowBase + utf8ToUtf16(Number(m[2]), tabelle)}`;
            } catch (err) {
              if (!(err instanceof RangeError)) throw err;
              return null;
            }
          };
          befunde.push(this.#befund(p, f, { szS, szE, szI, anker, relU, evidenz, szenePaar }));
        }
        if (signal?.aborted) return ergebnisLeer('aborted', 'signal', extra);
        await (yieldPoint ?? naechsterMakrotask)();
        if (signal?.aborted) return ergebnisLeer('aborted', 'signal', extra);
      }
    } catch (err) {
      // A trap leaves the instance in an unknown state: it is rebuilt (or the core is closed) before this job answers; the job itself is not available.
      if (err instanceof KernelTrap) await this.#recoverFromTrap();
      if (err instanceof KernFehler) {
        return ergebnisLeer(err.status, err.reason, extra);
      }
      throw err;
    }
    const kernbereich = { start: p.windowBase + p.core.start, end: p.windowBase + p.core.end };
    const fehlendImKern = fehlend.filter((m) => m.start < kernbereich.end && m.end > kernbereich.start);
    if (befunde.length > CALL_LIMITS.findingsPerWindow) {
      return {
        ...ergebnisLeer('budget-limited', 'findings-per-window', extra),
        missing: [{ ...kernbereich, reason: 'budget-limited' }],
        partial: true,
        stateSerial: letzteSerie,
      };
    }
    return {
      status: 'ok',
      reason: null,
      findings: roh,
      befunde,
      missing: fehlendImKern,
      partial: fehlendImKern.length > 0,
      stateSerial: letzteSerie,
      configurationRevision: id.configurationRevision,
      sourceIdentity: id.sourceIdentity,
      configurationId: id.configurationId,
      utilityIncarnation: id.utilityIncarnation,
      spanSystem: 'scene-utf16',
      eingeschraenkteVollstaendigkeit: false, // veraltet: konstant false (siehe ergebnisLeer)
      diagnostics: diag,
    };
  }

  /** Maske je Aufruf: abgeschaltete Regeln des Auftrags, bei Sätzen mit Längenregel zusätzlich alle satzabhängigen Regeln. */
  #maske(p, langsatz) {
    const idx = langsatz ? new Set([...p.d0, ...this.#satzAbhaengig]) : p.d0;
    return encodeRuleMask({
      ruleCount: this.#ids.length,
      ruleTableHash: this.#erwartet.hash,
      disabledIndexes: [...idx],
    });
  }

  /** Eine Segmentierung (zustandslos). Liefert die Segmentierung mit Spannen relativ zur Eingabe. */
  #segmentSync(bytes, b0, b1) {
    const ex = this.#ex;
    // The call, the copy of the result buffer and its decoding are one core call: a failure in any of them is a trap.
    return this.#guarded(() => {
      const [ptr, len] = einlegen(ex, bytes.subarray(b0, b1));
      let n;
      try {
        n = ex.segment(ptr, len);
      } finally {
        if (len > 0) ex.dealloc(ptr, len);
      }
      if (n < 0) throw new KernFehler(`segment:${n}`);
      return decodeSegmentation(kopieErgebnis(ex));
    });
  }

  async #segAufruf(bytes, b0, b1, diag, yp, signal) {
    if (signal?.aborted) return null;
    const seg = this.#segmentSync(bytes, b0, b1);
    diag.segmentAufrufe += 1;
    await yp();
    if (signal?.aborted) return null;
    return seg;
  }

  /** Sätze des Auftragstextes mit absoluten Byte-Spannen und Tokenanfängen (sortiert). */
  async #einheiten(p, tabelle, signal, yp, diag) {
    const limit = this.#grenzen.bytes;
    const tokenLimit = this.#grenzen.tokens;
    const optionen = { limit, tokenLimit, schwelle: CALL_LIMITS.sentenceUtf16 };
    const saetze = [];
    const tokStarts = [];
    if (p.bytes.length <= limit) {
      const seg = await this.#segAufruf(p.bytes, 0, p.bytes.length, diag, yp, signal);
      if (seg === null) return null;
      for (const t of seg.tokens) tokStarts.push(t.start);
      for (const s of seg.sentences) saetze.push({ start: s.start, end: s.end, overlong: false });
    } else {
      for (const blk of absatzBloecke(p.text, tabelle)) {
        if (signal?.aborted) return null;
        if (blk.b1 - blk.b0 <= limit) {
          const seg = await this.#segAufruf(p.bytes, blk.b0, blk.b1, diag, yp, signal);
          if (seg === null) return null;
          for (const t of seg.tokens) tokStarts.push(blk.b0 + t.start);
          for (const s of seg.sentences) saetze.push({ start: blk.b0 + s.start, end: blk.b0 + s.end, overlong: false });
        } else {
          const teil = await this.#langerBlock(p, tabelle, blk, tokStarts, signal, yp, diag);
          if (teil === null) return null;
          saetze.push(...teil);
        }
      }
    }
    return einheitenAusSaetzen(saetze, tokStarts, p.bytes.length, tabelle, optionen);
  }

  /**
   * Block über der Aufrufgrenze: Zerlegung an Satzende-Kandidaten (Satzzeichen und Leerraum). Pro Teilstück werden nur
   * Sätze übernommen, denen im Teilstück ein weiterer Satz folgt; der letzte Satz wird im nächsten Teilstück neu
   * segmentiert. Kein Fortschritt möglich: der Rest des Blocks gilt als überlanger Satz (F2-R02, nicht prüfbar).
   */
  // PRUEFLISTE PL-09 (angenommen, offen, konservativ): Block über 16.000 Byte wird nur an bestätigten Satzgrenzen zerlegt; ohne Fortschritt gilt der Rest als überlanger Satz.
  async #langerBlock(p, tabelle, blk, tokStarts, signal, yp, diag) {
    const limit = this.#grenzen.bytes;
    const kand = [];
    for (const m of p.text.slice(blk.u0, blk.u1).matchAll(/[.!?…][”“"'»«)\]]*\s/gu))
      kand.push(blk.u0 + m.index + m[0].length);
    const saetze = [];
    let pos = blk.u0;
    while (pos < blk.u1) {
      if (signal?.aborted) return null;
      if (tabelle[blk.u1] - tabelle[pos] <= limit) {
        const seg = await this.#segAufruf(p.bytes, tabelle[pos], tabelle[blk.u1], diag, yp, signal);
        if (seg === null) return null;
        for (const t of seg.tokens) tokStarts.push(tabelle[pos] + t.start);
        for (const s of seg.sentences)
          saetze.push({ start: tabelle[pos] + s.start, end: tabelle[pos] + s.end, overlong: false });
        break;
      }
      let c = -1;
      for (const k of kand) if (k > pos && k < blk.u1 && tabelle[k] - tabelle[pos] <= limit) c = k;
      if (c < 0) {
        saetze.push({ start: tabelle[pos], end: tabelle[blk.u1], overlong: true });
        diag.ueberlang += 1;
        break;
      }
      const seg = await this.#segAufruf(p.bytes, tabelle[pos], tabelle[c], diag, yp, signal);
      if (seg === null) return null;
      const n = seg.sentences.length;
      const grenze = n >= 2 ? tabelle[pos] + seg.sentences[n - 2].end : tabelle[pos];
      if (n < 2 || utf8ToUtf16(grenze, tabelle) <= pos) {
        saetze.push({ start: tabelle[pos], end: tabelle[blk.u1], overlong: true });
        diag.ueberlang += 1;
        break;
      }
      for (const t of seg.tokens) if (tabelle[pos] + t.start < grenze) tokStarts.push(tabelle[pos] + t.start);
      for (let i = 0; i < n - 1; i++) {
        const s = seg.sentences[i];
        saetze.push({ start: tabelle[pos] + s.start, end: tabelle[pos] + s.end, overlong: false });
      }
      pos = utf8ToUtf16(grenze, tabelle);
    }
    return saetze;
  }

  /**
   * Sets the spans of the caller (chat lines, abbreviation words): only with the capability and only on change (key = hash of the buffer, empty = ''). A setter
   * error throws KernFehler (the instance is initialised again before the next job).
   */
  #setSpanSet({ bit, exportName, stateKey, spans }) {
    if (((this.#status.features >>> bit) & 1) !== 1) return;
    const key = spans.length === 0 ? '' : fnv1a64HexBytes(spans);
    if (this.#soll[stateKey] === key) return;
    const [ptr, len] = einlegen(this.#ex, spans);
    const code = this.#ex[exportName](ptr, len);
    if (code !== 0) {
      this.#bekannt = false;
      throw new KernFehler(`setter:${exportName}:${code}`);
    }
    this.#soll[stateKey] = key;
  }

  /**
   * F8b: sets the speech spans of the core or unsets them (capability SPEECH_SPANS; without it nothing happens and the core pairs the quotation marks itself).
   * `spans` is the buffer of the call; null means the caller handed no spans over: the core goes back to "not set" (clear_speech_spans). An empty buffer is
   * set: it says that the text holds no speech of the run. Only on change (state key: 'unset', '' for the empty buffer, else the hash of the buffer). A
   * setter error throws KernFehler (the instance is initialised again before the next job).
   */
  #setSpeechSpans(spans) {
    if (((this.#status.features >>> SPEECH_SPANS_BIT) & 1) !== 1) return;
    const key = spans === null ? 'unset' : spans.length === 0 ? '' : fnv1a64HexBytes(spans);
    if (this.#soll.speechSpans === key) return;
    let exportName = 'clear_speech_spans';
    let code;
    if (spans === null) code = this.#ex.clear_speech_spans();
    else {
      exportName = 'set_speech_spans';
      const [ptr, len] = einlegen(this.#ex, spans);
      code = this.#ex.set_speech_spans(ptr, len);
    }
    if (code !== 0) {
      this.#bekannt = false;
      throw new KernFehler(`setter:${exportName}:${code}`);
    }
    this.#soll.speechSpans = key;
  }

  /**
   * Ein Kernaufruf als atomare Zustandsfolge (SCHNITTSTELLEN.md §2c): init (falls neu) → set_declared → set_epoch →
   * set_rule_mask → set_document_evidence (jeweils nur bei Abweichung) → state_serial → check_v2 → kopieren/dekodieren → state_serial erneut.
   * Ohne await. Setterfehler ⇒ KernFehler (Instanz wird vor dem nächsten Auftrag neu initialisiert).
   * Anything else thrown inside the sequence is a trap (KernelTrap); a completed call resets the count of traps in a row.
   */
  #aufrufSync(call) {
    const result = this.#guarded(() => this.#stateSequence(call));
    this.#consecutiveTraps = 0;
    return result;
  }

  #stateSequence({ text, regionCode, epoche, deklariert, maske, documentEvidenceFlags, chatSpans, abbreviationSpans, speechSpans = null }) {
    const ex = this.#ex;
    if (!this.#bekannt) this.#initialisieren();
    const deklKey = deklariert.length === 0 ? '' : fnv1a64HexBytes(deklariert);
    if (this.#soll.deklariert !== deklKey) {
      const [ptr, len] = einlegen(ex, deklariert);
      const code = ex.set_declared(ptr, len);
      if (code !== 0) {
        this.#bekannt = false;
        throw new KernFehler(`setter:set_declared:${code}`);
      }
      this.#soll.deklariert = deklKey;
      this.#deklariertBytes = deklariert.length;
    }
    if (this.#soll.epoche !== epoche) {
      const code = ex.set_epoch(epoche);
      if (code !== 0) {
        this.#bekannt = false;
        throw new KernFehler(`setter:set_epoch:${code}`);
      }
      this.#soll.epoche = epoche;
    }
    const maskKey = fnv1a64HexBytes(maske);
    if (this.#soll.maske !== maskKey) {
      const [ptr, len] = einlegen(ex, maske);
      const code = ex.set_rule_mask(ptr, len);
      if (code !== 0) {
        this.#bekannt = false;
        throw new KernFehler(`setter:set_rule_mask:${code}`);
      }
      this.#soll.maske = maskKey;
    }
    if (this.#soll.documentEvidence !== documentEvidenceFlags) {
      const code = ex.set_document_evidence(documentEvidenceFlags);
      if (code !== 0) {
        this.#bekannt = false;
        throw new KernFehler(`setter:set_document_evidence:${code}`);
      }
      this.#soll.documentEvidence = documentEvidenceFlags;
    }
    // Chat-Zeilen dieses Aufrufs (nur mit der Fähigkeit CHAT_SPANS; sonst befreit der Kern nichts). Sie gehören zum Text und werden vor jeder Prüfung gesetzt.
    this.#setSpanSet({ bit: CHAT_SPANS_BIT, exportName: 'set_chat_spans', stateKey: 'chatSpans', spans: chatSpans });
    // Abbreviation words of this call (only with the capability ABBREVIATION_SPANS; otherwise the shape rule of the core alone applies).
    this.#setSpanSet({
      bit: ABBREVIATION_SPANS_BIT,
      exportName: 'set_abbreviation_spans',
      stateKey: 'abbreviationSpans',
      spans: abbreviationSpans,
    });
    // F8b: the speech spans of this call, or back to "not set" when the caller handed none over.
    this.#setSpeechSpans(speechSpans);
    const serialVorher = ex.state_serial();
    const [textPtr, textLen] = einlegen(ex, text);
    let n;
    try {
      n = ex.check_v2(textPtr, textLen, regionCode);
    } finally {
      if (textLen > 0) ex.dealloc(textPtr, textLen);
    }
    if (n < 0) {
      this.#bekannt = false;
      throw new KernFehler(`check:${n}`);
    }
    if (ex.result_len() > CALL_LIMITS.resultBytes) throw new KernFehler('budget:result-bytes', 'budget-limited');
    let raw;
    try {
      raw = decodeFindings(kopieErgebnis(ex));
    } catch {
      this.#bekannt = false;
      throw new KernFehler('decode');
    }
    if (raw.length > CALL_LIMITS.findingsPerCall) throw new KernFehler('budget:findings-per-call', 'budget-limited');
    const anzahlRegeln = this.#ids.length;
    if (
      raw.some(
        (f) =>
          f.kind === undefined ||
          f.certainty === undefined ||
          f.replacements.some((r) => r.editSafety === undefined) ||
          !Number.isInteger(f.rule) ||
          f.rule < 0 ||
          f.rule >= anzahlRegeln
      )
    ) {
      this.#bekannt = false;
      throw new KernFehler('decode:wert');
    }
    if (ex.state_serial() !== serialVorher) {
      // Der Kernzustand hat sich während der Prüfung geändert: Ergebnis verwerfen, Sollzustand ist unbekannt.
      this.#bekannt = false;
      throw new KernFehler('state-serial', 'stale');
    }
    return { raw, serial: serialVorher };
  }

  /** Validierter Befund aus einem Rohbefund (DATENVERTRAG §2.2, §2.4). */
  #befund(p, f, { szS, szE, szI, anker, relU, evidenz, szenePaar }) {
    const ruleId = this.#ids[f.rule];
    const meta = getRuleMetadata(ruleId);
    const roh = {
      contract: FINDING_CONTRACT_VERSION,
      engine: 'orthos-grammar',
      ruleId,
      documentationId: ruleId,
      // PL-16 (angenommen, Information): fehlende Regelmetadaten ergeben ruleVersion 0 und damit canApply false.
      ruleVersion: meta?.version ?? 0,
      providerRevision: this.revision ?? '',
      sourceIdentity: p.id.sourceIdentity,
      configurationId: p.id.configurationId,
      configurationRevision: p.id.configurationRevision,
      utilityIncarnation: p.id.utilityIncarnation,
      taxonomy: meta ? { main: meta.taxonomy.main, sub: meta.taxonomy.sub } : undefined,
      category: meta?.category,
      findingKind: f.kind,
      certainty: f.certainty,
      // PRUEFLISTE PL-07 (an Paket D übergeben): provenance ist pauschal rule_derived; heuristische Regeln sind nicht unterscheidbar.
      provenance: 'rule_derived',
      // PRUEFLISTE PL-05 (an Paket A und D übergeben): evidence als flaches Objekt, weil explain.mjs es liest; DATENVERTRAG §2.2 nennt {normRef, features, tokens}.
      evidence: Object.fromEntries(
        evidenz.flatMap(([k, v]) => {
          if (k !== 'pair') return [[k, v]];
          const umger = szenePaar(v);
          return umger === null ? [] : [[k, umger]];
        })
      ),
      region: 'all',
      status: 'current',
      origin: null,
      replacements: f.replacements.map((r) => ({ value: r.value, editSafety: r.editSafety })),
      relatedSpans: relU.map(([a, b]) => ({ start: p.windowBase + a, end: p.windowBase + b })),
      startOffset: szS,
      endOffset: szE,
      // PRUEFLISTE PL-06 (an Paket D übergeben): insertion enthält nur {offset}; der Kern liefert keinen Einfügetext.
      insertion: szI === null ? null : { offset: szI },
      anchor: anker,
    };
    if (p.sceneId !== undefined) roh.sceneId = p.sceneId;
    return validateFinding(roh).finding;
  }
}

/**
 * Lädt den Kern fail-closed (SCHNITTSTELLEN.md §2b). Gibt immer ein Kernobjekt zurück: `status.ready` ist false, wenn
 * ABI, Fähigkeiten, Buildrevision, Regeltabelle, Pin, Selbsttest oder die Initialisierung nicht passen; `status.reason`
 * nennt den ersten Grund. Falsche Parametertypen werfen TypeError.
 *
 * @param {object} options
 * @param {Uint8Array} [options.wasmBytes] Modul-Bytes; alternativ options.exports (Testinjektion).
 * @param {() => (object | Promise<object>)} [options.instantiate] Only with options.exports: builds fresh exports after a trap. With wasmBytes the
 *   kernel holds the compiled module and builds the new instance itself; with exports and no factory the first trap closes the core (fail-closed).
 * @param {Uint8Array} options.dictBytes Wörterbuch (german.dict).
 * @param {Uint8Array} options.synthBytes Synthesewörterbuch (german_synth.dict).
 * @param {Uint8Array} [options.reviewedBytes] Seed-/Delta-Zeilen; leer, wenn nicht angegeben.
 * @param {{ buildRevision?: string, sha256?: string }} [options.pin] Pin der Auslieferung.
 * @param {{ ids: string[], hash: string }} [options.ruleTable] Erwartete Regeltabelle; Standard: rules-metadata.mjs.
 * @param {{ bytes?: number, tokens?: number }} [options.grenzen] Nur Absenkung der Aufrufgrenzen (Tests, Messungen).
 * @param {() => number} [options.clock] Uhr in Millisekunden, nur für die Diagnose (diagnostics.maxMsJeAufruf); sie beeinflusst nie Schnitt oder Ergebnis.
 * @param {'adaptiv'|'fest'} [options.zeitstrategie] Nur aus Gründen der Schnittstelle erhalten (Gates und Tests setzen 'fest'): beide Werte liefern dieselben Abschnitte und Befunde.
 */
// PRUEFLISTE PL-11 (an Paket G übergeben): eine Kerninstanz je Prozess nur über kernelJeProzess; createGrammarKernel erzwingt es nicht.
export async function createGrammarKernel(options = {}) {
  const {
    dictBytes,
    synthBytes,
    reviewedBytes = new Uint8Array(0),
    pin = {},
    grenzen = {},
    clock,
    zeitstrategie = 'adaptiv',
  } = options;
  if (!(dictBytes instanceof Uint8Array) || !(synthBytes instanceof Uint8Array)) {
    throw new TypeError('dictBytes und synthBytes: Uint8Array');
  }
  if (!(reviewedBytes instanceof Uint8Array)) throw new TypeError('reviewedBytes: Uint8Array');
  if (clock !== undefined && typeof clock !== 'function') throw new TypeError('clock: Funktion');
  if (zeitstrategie !== 'adaptiv' && zeitstrategie !== 'fest') throw new TypeError('zeitstrategie: adaptiv oder fest');
  const absenkung = (wert, grenze, name) => {
    if (wert === undefined) return grenze;
    if (!Number.isSafeInteger(wert) || wert < 1) throw new TypeError(name);
    return Math.min(wert, grenze);
  };
  const begrenzung = {
    bytes: absenkung(grenzen.bytes, CALL_LIMITS.bytes, 'grenzen.bytes'),
    tokens: absenkung(grenzen.tokens, CALL_LIMITS.tokens, 'grenzen.tokens'),
  };
  const erwartet = options.ruleTable ?? { ids: RULE_TABLE_TEXT.split('\n'), hash: RULE_TABLE_HASH };
  if (options.instantiate !== undefined && typeof options.instantiate !== 'function') {
    throw new TypeError('instantiate: function');
  }
  let ex;
  let wasmSha256 = null;
  let instantiate = null;
  if (options.exports) {
    ex = options.exports;
    instantiate = options.instantiate ?? null;
  } else {
    if (!(options.wasmBytes instanceof Uint8Array)) throw new TypeError('wasmBytes: Uint8Array oder exports');
    // The compiled module is kept: after a trap a new instance comes from it without reading or compiling the bytes again.
    const module = await WebAssembly.compile(options.wasmBytes);
    instantiate = async () => (await WebAssembly.instantiate(module, {})).exports;
    ex = await instantiate();
    if (pin.sha256 !== undefined) wasmSha256 = await sha256Hex(options.wasmBytes);
  }
  return new GrammarKernel(ex, {
    erwartet,
    pin,
    wasmSha256,
    instantiate,
    dictBytes,
    synthBytes,
    reviewedBytes,
    grenzen: begrenzung,
    uhr: clock ?? (() => globalThis.performance.now()),
    zeitstrategie,
  });
}

let prozessInstanz = null;

/**
 * Eine Kerninstanz je Prozess: liefert dieselbe Instanz bei jedem Aufruf, bis beendeKernelJeProzess() sie freigibt.
 * Optionen wirken nur beim ersten Aufruf.
 */
export function kernelJeProzess(options = {}) {
  if (!prozessInstanz) prozessInstanz = createGrammarKernel(options);
  return prozessInstanz;
}

/** Gibt die Prozessinstanz frei (dispose); der nächste Aufruf von kernelJeProzess erzeugt eine neue Instanz. */
export async function beendeKernelJeProzess() {
  const instanz = prozessInstanz;
  prozessInstanz = null;
  if (instanz) (await instanz).dispose();
}
