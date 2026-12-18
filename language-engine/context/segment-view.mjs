// W7-GrammatikEngine: Segmentierungs-View (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// createSegmenter laedt den WASM-Kern (Rust: orthos-grammar/core, Funktion segment) und liefert Token, Saetze,
// Teilsaetze, Dialogsegmente mit UTF-16-Spannen (Originaltext, G-41). Dekodierung ueber contract.mjs, Rueckabbildung
// ueber position-map.mjs. Browser- und nodefaehig: keine Node-APIs in diesem Modul.
import { CORE_CONTRACT_VERSION, decodeSegmentation } from './contract.mjs';
import { utf16ToUtf8Table, utf8ToUtf16 } from './position-map.mjs';

/** Grenze des Kerns in UTF-8-Bytes (CORE_LIMITS.text_bytes in contract.rs). */
export const CORE_TEXT_BYTES = 48000;

const encoder = new TextEncoder();

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

/**
 * Laengste Teilzeichenkette mit hoechstens `limit` UTF-8-Bytes (keine Surrogatpaar-Trennung; lone Surrogate zaehlen drei
 * Bytes wie TextEncoder). Komplexitaet O(limit).
 */
export function cutForBytes(text, limit) {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    let units = 1;
    let size = 3;
    if (c < 0x80) size = 1;
    else if (c < 0x800) size = 2;
    else if (isHigh(c) && i + 1 < text.length && isLow(text.charCodeAt(i + 1))) {
      units = 2;
      size = 4;
    }
    if (bytes + size > limit) break;
    bytes += size;
    i += units;
  }
  return i;
}

/**
 * Laedt den Segmentierungskern. Liefert { segment(text) }. Fehler des Kerns werden als Error mit Code geworfen; Texte
 * selbst erscheinen in keiner Fehlermeldung.
 */
export async function createSegmenter({ wasmBytes }) {
  if (!wasmBytes) throw new TypeError('wasmBytes erforderlich');
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports;
  if (ex.contract_version() !== CORE_CONTRACT_VERSION) throw new Error('Vertragsversion des Kerns passt nicht');
  return {
    /**
     * Segmentiert einen Text. Ergebnis: { tokens, sentences, clauses, dialogues, truncated } mit UTF-16-Spannen.
     * Komplexitaet O(n) (Kernlauf) plus O(T log n) fuer die Rueckabbildung von T Tokens.
     */
    segment(text) {
      if (typeof text !== 'string') throw new TypeError('text erforderlich');
      let source = text;
      let truncated = false;
      let bytes = encoder.encode(source);
      if (bytes.length > CORE_TEXT_BYTES) {
        source = text.slice(0, cutForBytes(text, CORE_TEXT_BYTES));
        bytes = encoder.encode(source);
        truncated = true;
      }
      const table = utf16ToUtf8Table(source);
      const ptr = ex.alloc(bytes.length);
      let seg;
      try {
        new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
        const count = ex.segment(ptr, bytes.length);
        if (count < 0) throw new Error(`Segmentierung abgelehnt (Code ${count})`);
        seg = decodeSegmentation(new Uint8Array(ex.memory.buffer, ex.result_ptr(), ex.result_len()).slice());
      } finally {
        ex.dealloc(ptr, bytes.length);
      }
      const u = (byte) => utf8ToUtf16(byte, table);
      return {
        tokens: seg.tokens.map((t) => ({ kind: t.kind, start: u(t.start), end: u(t.end), flags: t.flags })),
        sentences: seg.sentences.map((s) => ({
          tokStart: s.tokStart,
          tokEnd: s.tokEnd,
          start: u(s.start),
          end: u(s.end),
          terminal: s.terminal,
        })),
        clauses: seg.clauses.map((c) => ({
          sentence: c.sentence,
          endBoundary: c.endBoundary,
          endToken: c.endToken,
          words: c.words,
        })),
        dialogues: seg.dialogues.map((d) => ({
          quoteStart: u(d.quoteStart),
          quoteEnd: u(d.quoteEnd),
          carrierStart: u(d.carrierStart),
          carrierEnd: u(d.carrierEnd),
        })),
        truncated: truncated || seg.truncated,
      };
    },
  };
}
