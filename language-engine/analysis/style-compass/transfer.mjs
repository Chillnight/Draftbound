// Export and import of the preferences of the style compass (package M2-S, EX-ST10). The export holds the preferences only: the
// observed profile is derived, signals and exceptions belong to the scenes of one project. An import is a decision of the author
// about preferences, never a learning signal. The raw export keeps a field that cannot be read, exactly as it is stored.

import { COMPASS_LIMITS, STYLE_COMPASS_VERSION, validatePreference } from './schema.mjs';

export const EXPORT_FORMAT = 'draftbound-style-compass';
export const RAW_EXPORT_FORMAT = 'draftbound-style-compass-raw';

/** @param {{preferences:object[]}} field @returns {string} */
export function exportCompass(field) {
  const preferences = field.preferences.map(({ id: _id, from: _from, ...rest }) => rest);
  return `${JSON.stringify({ format: EXPORT_FORMAT, version: STYLE_COMPASS_VERSION, preferences }, null, 2)}\n`;
}

/** The stored value of a locked field, unchanged. */
export const exportRaw = (raw) => `${JSON.stringify({ format: RAW_EXPORT_FORMAT, raw }, null, 2)}\n`;

/**
 * Reads an export. Anything that is not exactly this format and version is an error with a short code; nothing is changed by a
 * failed read.
 * @param {string} source
 * @returns {object[]} the preferences, validated
 */
export function parseCompassExport(source) {
  if (typeof source !== 'string' || source.length > COMPASS_LIMITS.importBytes)
    throw new Error('E_COMPASS_IMPORT:size');
  let data;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('E_COMPASS_IMPORT:json');
  }
  if (!data || typeof data !== 'object' || data.format !== EXPORT_FORMAT) throw new Error('E_COMPASS_IMPORT:format');
  if (data.version !== STYLE_COMPASS_VERSION) throw new Error('E_COMPASS_IMPORT:version');
  if (!Array.isArray(data.preferences) || data.preferences.length > COMPASS_LIMITS.preferences)
    throw new Error('E_COMPASS_IMPORT:preferences');
  try {
    return data.preferences.map((entry, i) => {
      const { id: _id, ...rest } = entry ?? {};
      return validatePreference({ ...rest, id: 'p-1' }, `preferences.${i}`);
    });
  } catch (error) {
    throw new Error(`E_COMPASS_IMPORT:${error.field ?? 'preferences'}`);
  }
}
