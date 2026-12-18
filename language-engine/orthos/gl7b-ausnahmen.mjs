// W7-GrammatikEngine GL-7b (MERLIN, Restpaket „Speller-Präzision“): feste Ausnahmen vor dem Speller-Urteil. Gilt in allen Regionen.
// GL-7c: Abkürzungen mit Punkt und Straßen-Kürzel sind nicht mehr hier (gl7c-regeln.mjs); sie gelten nur mit Punkt.
// Die Grammatik-Regel OG-DE-ORTHO-0010 und OG-DE-ZEICHEN-0012 prüfen Punkte im Satzkontext weiterhin.
// Belege: Abkürzungen mit Punkt RW2024 § 82(1) und Kürzungsliste GL-2a; „Au-pair“ und „sri-lankisch“ Fachurteil Q-O01 (G27).
// Duden-Einzelnachweis (G11) für Au-pair und sri-lankisch: nicht durchgeführt; offen für Opus (siehe reports/gl-7b/BERICHT.txt).

/** Wörter, die der Speller als gültig annimmt (exakte Schreibung). */
export const GL7B_AUSNAHMEN = Object.freeze(
  new Set([
    'Au-pair',
    'Au-pairs',
    'Au-pair-Stelle',
    'Au-pair-Stellen',
    'Aupair',
    'Aupairs',
    'Aupair-Stelle',
    'Aupair-Stellen',
    'sri-lankisch',
    'sri-lankische',
    'sri-lankischen',
    'sri-lankischer',
    'sri-lankisches',
    'sri-lankischem',
    // GL-7c: Kürzel mit Punkt (Dr., Nr., Std., Abs., …) und Straßen-Kürzel („Bahnhofstr.“, „Hauptstr.“) stehen NICHT mehr hier.
    // Sie gelten nur mit folgendem Punkt (gl7c-regeln.mjs, Engine periodFormOk). Ohne Punkt bleiben sie Befunde.
  ])
);

/**
 * Gilt das Wort nach der GL-7b-Ausnahme? Nur die feste Liste zählt. Die frühere allgemeine „…str“-Regel ist entfernt: Sie machte
 * Tippfehler wie „Brustr“ gültig (neighbours-Gate der Orthos-QA). Region und Prüffunktion werden nicht mehr benötigt.
 */
export function gl7bAusnahme(word) {
  return GL7B_AUSNAHMEN.has(word);
}
