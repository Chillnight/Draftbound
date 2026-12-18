// W7-GrammatikEngine: kanonische Konfiguration und prozesslokale configurationRevision (Owner Paket G, Aufgabe PG-3),
// vorbehaltlich C0. CONTEXT-DATENVERTRAG.md §10: cfg-<n> ist nur innerhalb einer utilityIncarnation eindeutig. Eine Kennung
// wird nur bei vollständig gleicher kanonischer Serialisierung wiederverwendet; ein Hash dient nie als Gleichheit. Gehalten
// werden höchstens zwei kanonische Formen (aktuelle und vorige Konfiguration), damit der Speicher begrenzt bleibt.

/** Kanonische JSON-Form: Objektschlüssel sortiert, undefinierte Felder fehlen, Arrays in gegebener Reihenfolge. */
export function stableStringify(value) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const schluessel = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${schluessel.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/**
 * Interniert kanonische Konfigurationen. revisionOf(canonical) liefert die bekannte Kennung bei vollständiger Gleichheit,
 * sonst eine neue `cfg-<n>`. Zähler und Liste gehören zur Utility-Inkarnation; ein Neustart beginnt bei cfg-1.
 */
export function createConfigurationInterner({ keep = 2 } = {}) {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new TypeError('keep');
  let zaehler = 0;
  const bekannt = [];
  return Object.freeze({
    revisionOf(canonical) {
      if (typeof canonical !== 'string') throw new TypeError('canonical');
      const treffer = bekannt.find((eintrag) => eintrag.canonical === canonical);
      if (treffer) return treffer.revision;
      zaehler += 1;
      const revision = `cfg-${zaehler}`;
      bekannt.push({ canonical, revision });
      while (bekannt.length > keep) bekannt.shift();
      return revision;
    },
    get size() {
      return bekannt.length;
    },
  });
}
