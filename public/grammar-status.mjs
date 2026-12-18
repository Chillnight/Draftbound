// Neutral grammar status of the renderer (M5). Grammar comes from the Orthos core only; its provider status key is `orthosGrammar`.
// The old LanguageTool key is deliberately not read: a status that is not `orthosGrammar` never means a grammar state.
// Pure functions without imports, shared by the editor status line, the F7 line, the paragraph cache and the settings dialog.

/** Values of providerStatus.orthosGrammar that may cross into the UI. */
export const GRAMMAR_STATUS_VALUES = Object.freeze(['ok', 'disabled', 'pending', 'unavailable', 'not-applicable']);

/**
 * Reads the grammar state from a provider status.
 * @param {unknown} providerStatus
 * @returns {'ok'|'disabled'|'pending'|'unavailable'|'not-applicable'|'unknown'}
 */
export function grammarStatusOf(providerStatus) {
  const value =
    providerStatus && typeof providerStatus === 'object' && !Array.isArray(providerStatus)
      ? providerStatus.orthosGrammar
      : undefined;
  return GRAMMAR_STATUS_VALUES.includes(value) ? value : 'unknown';
}

/**
 * F8 (F-C): the provider status of the last accepted inline step per scene, bounded. An inline step that checks nothing because every
 * visible paragraph has an entry sends this status again without the partial mark: it invents no field and clears none.
 * `scope` names owner and configuration (primitive values); a status of another owner or configuration is never recalled.
 * @param {number} limit Largest number of scenes kept.
 */
export function createInlineStatusMemory(limit = 32) {
  const rows = new Map();
  const sameScope = (row, scope) =>
    row.ownerToken === scope?.ownerToken &&
    row.configurationId === scope?.configurationId &&
    row.configurationVersion === scope?.configurationVersion;
  return {
    remember(sceneId, scope, providerStatus) {
      if (typeof sceneId !== 'string' || !providerStatus || typeof providerStatus !== 'object') return;
      rows.delete(sceneId);
      rows.set(sceneId, {
        ownerToken: scope?.ownerToken,
        configurationId: scope?.configurationId,
        configurationVersion: scope?.configurationVersion,
        providerStatus,
      });
      while (rows.size > limit) rows.delete(rows.keys().next().value);
    },
    recall(sceneId, scope) {
      const row = rows.get(sceneId);
      return row && sameScope(row, scope) ? row.providerStatus : undefined;
    },
  };
}

/** Visible message when the grammar core failed to load or run. Other findings stay visible; the result is incomplete. */
export function grammarUnavailableText(language = 'de') {
  return language === 'en'
    ? 'Only spelling and basic rules are active. A matching Orthos grammar module is required for a full check.'
    : 'Nur Rechtschreibung und einfache Regeln sind aktiv. Für die vollständige Prüfung braucht Draftbound das passende Orthos-Grammatikmodul.';
}

/** Hint for projects whose language has no grammar check (English projects keep spelling only). */
export function grammarNotApplicableHint(language = 'de') {
  return language === 'en' ? 'Grammar check for German only' : 'Grammatikprüfung nur für Deutsch';
}

/** Removes the grammar-unavailable sentence from a diagnostics warning (the F7 line says it in its own words). */
export function withoutGrammarUnavailableText(warning, language = 'de') {
  return typeof warning === 'string' ? warning.replace(grammarUnavailableText(language), '').trim() : '';
}

/** The status tooltip must describe the actual state, including partial checks with a healthy service. */
export function inlineStatusTitle({ unavailable = false, partial = false, warning = '' } = {}, language = 'de') {
  if (unavailable) return language === 'en'
    ? 'Writing and local spelling remain available. Check the language service in Language & checking.'
    : 'Schreiben und lokale Rechtschreibung bleiben verfügbar. Prüfe den Sprachdienst unter Sprache & Prüfung.';
  if (partial) return language === 'en'
    ? 'The current inline check covers only the visible text area.'
    : 'Die laufende Prüfung umfasst derzeit nur den sichtbaren Textbereich.';
  return typeof warning === 'string' ? warning : '';
}
