// W7-GrammatikEngine: Fensterplanung (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// planWindows bildet dieselben Schnitte wie public/language-chunks.mjs languageChunks (Satz- und Absatzgrenzen,
// Ueberlappung, keine Surrogatpaar-Trennung). Ausgabe in Szenen-Koordinaten: { windowBase, text, coreStart, coreEnd }.
// ownsFinding wendet die Kernbereich-Regel an (CONTEXT-SCHNITTSTELLEN.md §2 Frage 5, G-54): Ein Befund gehoert dem
// Fenster, dessen Kernbereich seinen Primaerspan-Start enthaelt. Browser- und nodefaehig, keine Node-APIs.

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

/**
 * Planung der Fenster. Komplexitaet O(n) ueber die Textlaenge n: je Fenster ein begrenzter Rueckblick (2000 Einheiten)
 * und eine Suche im Fensterende; die Fensterzahl ist n / size.
 */
export function planWindows(text, { size = 10000, overlap = 600 } = {}) {
  if (
    typeof text !== 'string' ||
    !Number.isInteger(size) ||
    size < 1000 ||
    size > 12000 ||
    !Number.isInteger(overlap) ||
    overlap < 0 ||
    overlap > 1000 ||
    size + 2 * overlap + 2 > 12000
  ) {
    throw new TypeError('Ungueltige Fensterplanung');
  }
  // PG-5 Runde 2 (CONTEXT-DATENVERTRAG §2.5): Eine leere Szene hat genau ein Fenster [0,0) mit dem Anker 0; wie languageChunks.
  if (text.length === 0) return [{ windowBase: 0, text: '', coreStart: 0, coreEnd: 0 }];
  const windows = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(Math.max(start + Math.floor(size * 0.6), end - 2000), end);
      const matches = [...window.matchAll(/(?:\n\n|[.!?][”’»“"']?\s+)/gu)];
      if (matches.length) {
        const last = matches.at(-1);
        end = end - window.length + last.index + last[0].length;
      }
      if (end > start && isHigh(text.charCodeAt(end - 1)) && isLow(text.charCodeAt(end))) end--;
    }
    let contextStart = Math.max(0, start - overlap);
    let contextEnd = Math.min(text.length, end + overlap);
    if (contextStart > 0 && isLow(text.charCodeAt(contextStart))) contextStart--;
    if (contextEnd < text.length && isHigh(text.charCodeAt(contextEnd - 1))) contextEnd++;
    windows.push({
      windowBase: contextStart,
      text: text.slice(contextStart, contextEnd),
      coreStart: start,
      coreEnd: end,
    });
    start = end;
  }
  return windows;
}

/**
 * Kernbereich-Regel: Gehoert der Befund (Primaerspan in Szenen-Koordinaten) zu diesem Fenster? Der letzte Kern endet
 * am Dokumentende und nimmt alle Befunde ab seinem Start auf. Komplexitaet O(1).
 */
export function ownsFinding(window, span, { isLastWindow = false } = {}) {
  const start = span.start;
  if (!Number.isSafeInteger(start) || start < 0) return false;
  if (start < window.coreStart) return false;
  if (isLastWindow) return start <= window.coreEnd;
  return start < window.coreEnd;
}
