// W7-GrammatikEngine: Positionsabbildung (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Abbildungen nach CONTEXT-DATENVERTRAG.md §2.4 und CONTEXT-SCHNITTSTELLEN.md §2 Frage 2. Browser- und nodefaehig,
// keine Node-APIs. Positionen sind UTF-16-Einheiten (Szene, Fenster, Projekt) bzw. UTF-8-Bytes (WASM-Kern).
// Komplexitaet je Funktion im Kommentar; Tabellen sind Uint32Array mit n+1 Eintraegen (n = UTF-16-Laenge).

/** Kennzeichnung der Mitte eines Surrogatpaars (keine Zeichengrenze in UTF-8). */
export const UTF8_MID = 0xffffffff;

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

function requireInt(value, name) {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${name} muss eine ganze Zahl sein`);
}

/** Prueft eine Spanne gegen einen Text: ganzzahlig, 0 <= start <= end <= Laenge, keine Surrogatpaar-Trennung. O(1). */
export function assertSpan(span, text) {
  if (!span || typeof span !== 'object') throw new TypeError('span erforderlich');
  if (typeof text !== 'string') throw new TypeError('text erforderlich');
  requireInt(span.start, 'span.start');
  requireInt(span.end, 'span.end');
  if (span.start < 0 || span.end < span.start || span.end > text.length)
    throw new RangeError('span ausserhalb des Textes');
  for (const i of [span.start, span.end]) {
    if (i > 0 && i < text.length && isHigh(text.charCodeAt(i - 1)) && isLow(text.charCodeAt(i))) {
      throw new RangeError('span trennt ein Surrogatpaar');
    }
  }
  return span;
}

/** Fenster-Koordinaten in Szenen-Koordinaten (windowBase = Startoffset des Fensters in der Szene). O(1). */
export function windowToScene(span, windowBase) {
  requireInt(windowBase, 'windowBase');
  if (windowBase < 0 || span.start < 0 || span.end < span.start) throw new RangeError('ungueltige Fensterspanne');
  return { start: span.start + windowBase, end: span.end + windowBase };
}

/**
 * Szenen-Koordinaten in Fenster-Koordinaten. Liefert null, wenn die Spanne nicht vollstaendig im Fenster liegt
 * (windowLength optional; ohne Angabe gilt nur die untere Grenze). O(1).
 */
export function sceneToWindow(span, windowBase, windowLength = Infinity) {
  requireInt(windowBase, 'windowBase');
  if (span.start < windowBase || span.end - windowBase > windowLength) return null;
  return { start: span.start - windowBase, end: span.end - windowBase };
}

/** Laenge eines Blocks in Einheiten (Summe der Laufinhalte). O(Laeufe). */
function blockLength(block) {
  let n = 0;
  for (const run of block.runs ?? []) n += run.text.length;
  return n;
}

/**
 * Szenen-Span auf Bloecke abbilden. Trenner zwischen Bloecken sind zwei Einheiten („\n\n“), wie beim Szenentext
 * (language-client.mjs textOf). Liefert je beruehrtem Block {blockIndex, start, end} mit blockrelativen Offsets.
 * Komplexitaet O(Blocklaengen-Summe).
 */
export function sceneToBlocks(span, blocks) {
  if (!Array.isArray(blocks)) throw new TypeError('blocks erforderlich');
  const out = [];
  let cursor = 0;
  let total = 0;
  blocks.forEach((block, blockIndex) => {
    const limit = cursor + blockLength(block);
    if (span.start === span.end) {
      if (span.start >= cursor && span.start <= limit)
        out.push({ blockIndex, start: span.start - cursor, end: span.start - cursor });
    } else {
      const from = Math.max(span.start, cursor);
      const to = Math.min(span.end, limit);
      if (from < to) out.push({ blockIndex, start: from - cursor, end: to - cursor });
    }
    total = limit;
    cursor = limit + 2;
  });
  if (span.end > total || span.start < 0 || span.end < span.start) throw new RangeError('span ausserhalb der Bloecke');
  return out;
}

/**
 * Szenen-Span in Projekt-Koordinaten. documentOrder = [{documentId, length}] in Projektreihenfolge; Szenen werden ohne
 * Trenner aneinandergereiht (CONTEXT-DATENVERTRAG.md §2.4). O(Anzahl Dokumente).
 */
export function sceneToProject(span, documentId, documentOrder) {
  if (!Array.isArray(documentOrder)) throw new TypeError('documentOrder erforderlich');
  let offset = 0;
  for (const entry of documentOrder) {
    requireInt(entry.length, 'length');
    if (entry.length < 0) throw new RangeError('length negativ');
    if (entry.documentId === documentId) {
      if (span.start < 0 || span.end < span.start || span.end > entry.length)
        throw new RangeError('span ausserhalb des Dokuments');
      return { start: span.start + offset, end: span.end + offset };
    }
    offset += entry.length;
  }
  throw new RangeError('documentId nicht in documentOrder');
}

/**
 * Tabelle UTF-16-Index -> UTF-8-Byteoffset (Laenge n+1). Mitte eines Surrogatpaars: UTF8_MID. Lone Surrogate werden
 * wie TextEncoder als U+FFFD mit drei Bytes gezaehlt. Komplexitaet O(n).
 */
export function utf16ToUtf8Table(text) {
  if (typeof text !== 'string') throw new TypeError('text erforderlich');
  const n = text.length;
  const table = new Uint32Array(n + 1);
  let bytes = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isLow(c) && i > 0 && isHigh(text.charCodeAt(i - 1))) {
      table[i] = UTF8_MID;
      continue;
    }
    table[i] = bytes;
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (isHigh(c) && i + 1 < n && isLow(text.charCodeAt(i + 1))) bytes += 4;
    else bytes += 3;
  }
  table[n] = bytes;
  return table;
}

/** UTF-16-Index -> UTF-8-Byteoffset ueber die Tabelle. Mitte eines Surrogatpaars und Bereichsfehler: RangeError. O(1). */
export function utf16ToUtf8(unit, table) {
  requireInt(unit, 'unit');
  if (unit < 0 || unit >= table.length) throw new RangeError('UTF-16-Position ausserhalb');
  const value = table[unit];
  if (value === UTF8_MID) throw new RangeError('UTF-16-Position liegt inmitten eines Surrogatpaars');
  return value;
}

/**
 * UTF-8-Byteoffset -> UTF-16-Index ueber die Tabelle (binaere Suche, O(log n)). Byteoffsets, die keine Zeichengrenze
 * sind, werden mit RangeError abgelehnt.
 */
export function utf8ToUtf16(byteOffset, table) {
  requireInt(byteOffset, 'byteOffset');
  if (byteOffset < 0 || byteOffset === UTF8_MID) throw new RangeError('Byteoffset ungueltig');
  const n = table.length - 1;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    // Mitte eines Surrogatpaars zaehlt mit dem Wert der fuehrenden Einheit (monotone Vergleichswerte).
    const value = table[mid] === UTF8_MID ? table[mid - 1] : table[mid];
    if (value < byteOffset) lo = mid + 1;
    else hi = mid;
  }
  if (lo > n || table[lo] !== byteOffset) throw new RangeError('Byteoffset liegt nicht auf einer Zeichengrenze');
  return lo;
}

// ---- single quotation marks at a position: quotation mark or apostrophe ----------------------------------------------------
// F8: moved here unchanged from orthos-grammar/kernel.mjs, so that the cut of the adapter (klammerOffen) and the speech run of the engine
// (dialect-dialogue.mjs) ask the same two questions. "The core" below is the grammar core.

/** The low (U+201A, opening) and the high (U+2018, closing) single quotation mark of German text. */
export const LOW_SINGLE_QUOTATION_MARK = '\u201A';
export const HIGH_SINGLE_QUOTATION_MARK = '\u2018';
const LETTER_RX = /^\p{L}$/u;
const CAPITAL_LETTER_RX = /^\p{Lu}$/u;

/** A letter ends directly before the UTF-16 position k (a letter outside the BMP is read as one code point). */
function letterBefore(text, k) {
  if (k <= 0) return false;
  const unit = text.charCodeAt(k - 1);
  const start = unit >= 0xdc00 && unit <= 0xdfff && k >= 2 ? k - 2 : k - 1;
  return LETTER_RX.test(String.fromCodePoint(text.codePointAt(start)));
}

/** A letter starts directly after the UTF-16 unit at position k. */
function letterAfter(text, k) {
  return k + 1 < text.length && LETTER_RX.test(String.fromCodePoint(text.codePointAt(k + 1)));
}

/**
 * A high single quotation mark between two letters, with no low single mark open: it stands for an apostrophe (typed or converted that way, as in
 * „geht‘s“) and closes no bracket and no other quotation. The core reads it the same way (wrong apostrophe character, OG-DE-ZEICHEN-0049).
 * While a low single mark is open the core reads every high mark as its closing mark, also between two letters; klammerOffen follows that.
 * The cut must follow the reading of the core; otherwise a finding would depend on where the text is cut.
 */
export function isApostropheSubstitute(text, k) {
  return text[k] === HIGH_SINGLE_QUOTATION_MARK && letterBefore(text, k) && letterAfter(text, k);
}

/** A low single quotation mark (U+201A) directly between two letters („sagt‚s“, „rief‚Halt‘“). */
function isLowMarkBetweenLetters(text, k) {
  return text[k] === LOW_SINGLE_QUOTATION_MARK && letterBefore(text, k) && letterAfter(text, k);
}

/**
 * A low single quotation mark between two letters that stands for an apostrophe („sagt‚s“): the word goes on in lower case behind it and no
 * closing mark follows in the paragraph that it could form a pair with, so it opens no quotation. A capital letter behind the mark starts a new
 * word, and with a closing mark behind it the mark opens a pair: both are a real half quotation mark behind a missing space („rief‚Halt‘ und
 * lief“) and open as any other. The closing mark is a high mark that no letter follows directly; a low mark at the start of a word on the way
 * opens a pair of its own and takes the next high mark, a further low mark between two letters takes none. Only the text behind the mark is read,
 * so the answer does not depend on where a section starts. The core reads the mark the same way (low_mark_as_apostrophe in segment/util.rs:
 * segmentation of direct speech, OG-DE-ZEICHEN-0017; reported as a wrong apostrophe character by OG-DE-ZEICHEN-0049).
 */
export function isLowMarkApostrophe(text, k) {
  if (!isLowMarkBetweenLetters(text, k)) return false;
  if (CAPITAL_LETTER_RX.test(String.fromCodePoint(text.codePointAt(k + 1)))) return false;
  let openPairs = 0;
  for (let j = k + 1; j < text.length; j += 1) {
    const c = text[j];
    if (c === '\n' && text[j - 1] === '\n') break;
    if (c === LOW_SINGLE_QUOTATION_MARK) {
      if (!isLowMarkBetweenLetters(text, j)) openPairs += 1;
    } else if (c === HIGH_SINGLE_QUOTATION_MARK) {
      if (openPairs > 0) openPairs -= 1;
      else if (!letterAfter(text, j)) return false;
    }
  }
  return true;
}
