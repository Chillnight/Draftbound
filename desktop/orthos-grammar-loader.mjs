// W7-GrammatikEngine: Lader des Orthos-Grammatikkerns für die Sprach-Utility (Owner Paket G, Aufgabe PG-3), vorbehaltlich C0.
// Liest die WASM-Datei per fs.readFile aus dem Anwendungspfad (ASAR-kompatibel), die Lexikdaten über den Lexik-Lader
// (Pins wie morphology-loader). Die Prüfung von Pin, ABI, Fähigkeiten, Regeltabelle und Selbsttest liegt im Kern-Adapter
// (kernel.mjs) und läuft vor init, fail-closed. Ergebnis ohne Ausnahme: { status, reason, kernel }. Es gibt keinen Rückfall
// auf LanguageTool oder Hunspell; der Grund steht im Ergebnis.
import { promises as fs } from 'node:fs';
import { createGrammarKernel } from '../language-engine/orthos-grammar/kernel.mjs';
import { loadLexicalData } from '../language-engine/context/lexical-data.mjs';

/** Pin der ausgelieferten Kern-WASM-Datei (SCHNITTSTELLEN.md §2b). Bei jedem Neubau des Kerns neu zu setzen. */
export const ORTHOS_GRAMMAR_PINS = Object.freeze({
  sha256: 'e3a79ad161a341d6139b0306cd8e56720ff3b1b878a712b73165857c0f719386',
  buildRevision: 'ogc/0.1.0/e37c57c7a08c97fe/rules:472/table:71bdad5be2f7f837',
});
export const ORTHOS_GRAMMAR_WASM = new URL(
  '../language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm',
  import.meta.url
);

/**
 * Lädt den Kern einmal je Prozess (der Aufrufer hält das Ergebnis). Ergebnis: { status: 'ok', reason: null, kernel }
 * oder { status: 'missing' | 'corrupt' | 'unavailable', reason, kernel: null } mit dem Grund (z. B. pin:sha256).
 */
export async function loadOrthosGrammarKernel({
  wasmFile = ORTHOS_GRAMMAR_WASM,
  pins = ORTHOS_GRAMMAR_PINS,
  lexicalDirectory,
  reviewedBytes,
  zeitstrategie,
  clock,
} = {}) {
  let wasmBytes;
  try {
    wasmBytes = new Uint8Array(await fs.readFile(wasmFile));
  } catch (error) {
    return { status: error?.code === 'ENOENT' ? 'missing' : 'corrupt', reason: 'wasm-datei', kernel: null };
  }
  const lexical = await loadLexicalData(lexicalDirectory ? { directory: lexicalDirectory } : undefined);
  if (lexical.status !== 'ok') return { status: 'unavailable', reason: `lexikdaten:${lexical.status}`, kernel: null };
  let kernel;
  try {
    kernel = await createGrammarKernel({
      wasmBytes,
      dictBytes: lexical.dictBytes,
      synthBytes: lexical.synthBytes,
      reviewedBytes: reviewedBytes ?? new Uint8Array(0),
      pin: pins,
      ...(zeitstrategie === undefined ? {} : { zeitstrategie }), // beide Werte liefern dieselben Abschnitte und Befunde (Schnitt hängt nur vom Text ab)
      ...(clock === undefined ? {} : { clock }), // nur Tests und Messungen: eingespeiste Uhr (Diagnose, ohne Einfluss auf das Ergebnis)
    });
  } catch {
    return { status: 'unavailable', reason: 'kern-initialisierung', kernel: null };
  }
  if (!kernel.status.ready) {
    const reason = kernel.status.reason ?? 'kernel';
    kernel.dispose();
    return { status: 'unavailable', reason, kernel: null };
  }
  return { status: 'ok', reason: null, kernel };
}
