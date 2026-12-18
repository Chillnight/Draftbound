// W7-GrammatikEngine: Grenzen und Form des ContextRequest (Owner Paket G, Aufgabe PG-3), vorbehaltlich C0.
// CONTEXT-DATENVERTRAG.md §5 und §11a. Die Bytegrenze gilt am HTTP-Eingang beim Lesen, also vor dem Parsen (server.mjs);
// diese Formprüfung läuft vor jeder Weiterleitung an die Utility. Fehlergründe sind Feldnamen, nie Textauszüge (§13).
import { LAYER_NAMES, PRIORITY, istQuellidentitaet } from './contract.mjs';

export const CONTEXT_REQUEST_LIMITS = Object.freeze({
  bytes: 1_048_576,
  textUnits: 12_000,
  scopeIds: 64,
  layers: 6,
  windows: 64,
  deadlineMs: Object.freeze({ live: 1_000, interactive: 5_000, bulk: 60_000 }),
});
const CONSUMERS = Object.freeze(['orthos-grammar', 'orthos-spelling-adapter', 'style', 'test-consumer']);
const LANGUAGES = Object.freeze(['de-DE', 'de-AT', 'de-CH', 'en', 'en-US']);
const PROFILES = Object.freeze(['FICTION', 'STANDARD', 'STRICT', 'CUSTOM']);
const WINDOW_UNITS = Object.freeze(['sentence', 'paragraph', 'neighbour-paragraph', 'document', 'chapter', 'project']);
const REQUEST_ID_RX = /^[A-Za-z0-9:_-]{1,100}$/u;
const CONFIGURATION_REVISION_RX = /^[A-Za-z0-9:_-]{1,80}$/u;
const INCARNATION_RX = /^[A-Za-z0-9-]{1,64}$/u;

/** Prüft die Form und die Gesamtgrenzen einer Anfrage. Rückgabe: { ok, reason } (reason nennt das Feld). */
export function validateContextRequest(input) {
  const fehler = (reason) => ({ ok: false, reason });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fehler('request');
  if (input.contract !== 2) return fehler('contract');
  if (typeof input.requestId !== 'string' || !REQUEST_ID_RX.test(input.requestId)) return fehler('requestId');
  if (!CONSUMERS.includes(input.consumer)) return fehler('consumer');
  if (!istQuellidentitaet(input.sourceIdentity)) return fehler('sourceIdentity');
  if (typeof input.text !== 'string' || input.text.length > CONTEXT_REQUEST_LIMITS.textUnits) return fehler('text');
  const scope = input.scope;
  if (
    !scope ||
    typeof scope !== 'object' ||
    Array.isArray(scope) ||
    typeof scope.kind !== 'string' ||
    scope.kind.length > 40
  )
    return fehler('scope');
  for (const key of ['spans', 'documentIds']) {
    if (scope[key] !== undefined && (!Array.isArray(scope[key]) || scope[key].length > CONTEXT_REQUEST_LIMITS.scopeIds))
      return fehler('scope');
  }
  if (!LANGUAGES.includes(input.language)) return fehler('language');
  if (!PROFILES.includes(input.profile)) return fehler('profile');
  if (
    typeof input.configurationId !== 'string' ||
    input.configurationId.length < 1 ||
    input.configurationId.length > 100
  )
    return fehler('configurationId');
  if (typeof input.configurationRevision !== 'string' || !CONFIGURATION_REVISION_RX.test(input.configurationRevision))
    return fehler('configurationRevision');
  if (typeof input.utilityIncarnation !== 'string' || !INCARNATION_RX.test(input.utilityIncarnation))
    return fehler('utilityIncarnation');
  if (
    !Array.isArray(input.layers) ||
    input.layers.length > CONTEXT_REQUEST_LIMITS.layers ||
    new Set(input.layers).size !== input.layers.length ||
    input.layers.some((layer) => !LAYER_NAMES.includes(layer))
  )
    return fehler('layers');
  const window = input.window;
  if (!window || typeof window !== 'object' || Array.isArray(window) || !WINDOW_UNITS.includes(window.unit))
    return fehler('window');
  if (
    window.maxUnits !== undefined &&
    (!Number.isSafeInteger(window.maxUnits) || window.maxUnits < 1 || window.maxUnits > CONTEXT_REQUEST_LIMITS.windows)
  )
    return fehler('window');
  if (!PRIORITY.includes(input.priority)) return fehler('priority');
  if (
    input.deadlineMs !== undefined &&
    (!Number.isSafeInteger(input.deadlineMs) ||
      input.deadlineMs < 1 ||
      input.deadlineMs > CONTEXT_REQUEST_LIMITS.deadlineMs[input.priority])
  )
    return fehler('deadlineMs');
  return { ok: true, reason: null };
}
