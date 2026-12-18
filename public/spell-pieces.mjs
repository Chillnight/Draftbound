// RK24-Nacharbeit R2L: begrenzte Prüfstücke für lange Absätze der Live-Rechtschreibung.
//
// Die Live-Unterstreichung lässt Absätze mit Treffern von derselben Funktion wie F7 urteilen (runHunspellProvider). Ein Absatz über der
// Anfragegrenze (12000 UTF-16-Einheiten) wird nicht als Ganzes gesendet, sondern je Treffer (bzw. je Gruppe naher Treffer) als Prüfstück:
//   - Rand: mindestens MARGIN Einheiten beiderseits jedes Treffers (Adressen und Zusammensetzungen sind Wörter ohne Leerraum und
//     liegen deshalb ganz im Stück, das an Leerraum nach einem Satzende schneidet; eine Rede, die vor dem Stück öffnet, trägt der
//     Startzustand, F8: ohne Längengrenze);
//   - das Stück beginnt und endet an Satzgrenzen (Satzende [.!?…], danach höchstens schließende Zeichen, dann Leerraum);
//   - der Rede-Zustand an seinem Anfang wird durch einen linearen Lauf über den Absatz ermittelt (dialect-dialogue.redeZustandBei, die
//     Redeerkennung von F7) und dem Stück als Startzustand mitgegeben;
//   - jeder Treffer gehört genau einem Stück (owned); nur dessen Urteil zählt, auch wenn ein anderes Stück ihn im Randbereich enthält.
// Treffer, für die kein Stück mit höchstens MAX_UNITS Einheiten gebildet werden kann (kein Satzende in Reichweite), bleiben ungeprüft
// und werden vom Aufrufer als kontextBegrenzt gezählt (konservativ: der Wortbefund bleibt stehen).
// Pure Datei: keine Ein- und Ausgabe.
import { redeZustandBei, redeStartFuer } from '../language-engine/dialect-dialogue.mjs';

export const SPELL_PIECE_MARGIN = 1000;
export const SPELL_PIECE_MAX_UNITS = 8000;

const SATZENDE = /[.!?…]["“”»«'’)\]]*(\s+)(?=\S)/gu;

/** Schnittstellen eines Absatzes: { ende, naechster } je Satzgrenze (ende: hinter den Schlusszeichen, naechster: erstes Zeichen des nächsten Satzes). */
export function satzGrenzen(line) {
  const out = [];
  for (const match of String(line).matchAll(SATZENDE)) {
    const naechster = match.index + match[0].length;
    out.push({ ende: naechster - match[1].length, naechster });
  }
  return out;
}

function letzteGrenzeVor(grenzen, ziel) {
  let lo = 0,
    hi = grenzen.length - 1,
    gefunden = 0;
  while (lo <= hi) {
    const mitte = (lo + hi) >> 1;
    if (grenzen[mitte].naechster <= ziel) {
      gefunden = grenzen[mitte].naechster;
      lo = mitte + 1;
    } else hi = mitte - 1;
  }
  return gefunden;
}
function ersteGrenzeAb(grenzen, ziel, laenge) {
  let lo = 0,
    hi = grenzen.length - 1,
    gefunden = laenge;
  while (lo <= hi) {
    const mitte = (lo + hi) >> 1;
    if (grenzen[mitte].ende >= ziel) {
      gefunden = grenzen[mitte].ende;
      hi = mitte - 1;
    } else lo = mitte + 1;
  }
  return gefunden;
}

/**
 * Prüfstücke für die Treffer eines langen Absatzes.
 * hits: [[start, end], …] aufsteigend (Stellen im Absatz). Rückgabe:
 *   pieces: [{ start, end, redeStart, owned: [[start, end], …] }] (alle Stellen absolut im Absatz; redeStart relativ zum Stückanfang oder null),
 *   unbuilt: Treffer ohne Prüfstück.
 */
export function buildSpellPieces(line, hits, { margin = SPELL_PIECE_MARGIN, maxUnits = SPELL_PIECE_MAX_UNITS } = {}) {
  const text = String(line);
  const grenzen = satzGrenzen(text);
  const pieces = [],
    unbuilt = [];
  let current = null;
  for (const hit of hits) {
    const a = letzteGrenzeVor(grenzen, hit[0] - margin);
    const b = ersteGrenzeAb(grenzen, hit[1] + margin, text.length);
    if (b - a > maxUnits) {
      unbuilt.push(hit);
      continue;
    }
    if (current && a <= current.end && Math.max(current.end, b) - current.start <= maxUnits) {
      current.end = Math.max(current.end, b);
      current.owned.push(hit);
    } else {
      if (current) pieces.push(current);
      current = { start: a, end: b, owned: [hit] };
    }
  }
  if (current) pieces.push(current);
  let redePos = 0,
    zustand = null;
  for (const piece of pieces) {
    // Prüfstücke sind aufsteigend: den vorhandenen Redezustand fortführen,
    // statt für jedes Stück erneut den gesamten Absatzanfang zu lesen.
    zustand = redeZustandBei(text, piece.start, { von: redePos, zustand });
    redePos = piece.start;
    // F8: redeStartFuer schreibt den Zustand ohne Abstand (start -1): gleicher Rede-Zustand, gleicher Schlüssel im Urteilsspeicher.
    piece.redeStart = redeStartFuer(zustand, piece.start);
  }
  return { pieces, unbuilt };
}
