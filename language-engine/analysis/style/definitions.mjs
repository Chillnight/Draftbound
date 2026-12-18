// Definitions of the figures on sentence rhythm and on style indicators (package M2-K). Every definition has its own
// version; a change of a band, a threshold or a rule gets a new version (`rhythm-2`, ...), never a silent edit. The versions
// are part of the revision of the metric results (`STYLE_DEFINITIONS_ID` in `revision.mjs`), so no cache can answer under a
// changed definition. The explanation texts (German and English) are in `public/analysis/analysis-i18n-style.mjs` and name
// the same numbers; `tests/analysis-style-definitions.test.mjs` keeps both in step.
//
// All figures are descriptive statistics (`descriptive_statistic`): they count what the rule names and give no verdict.

export const RHYTHM_DEFINITION_VERSION = 'rhythm-2';
export const PASSIVE_DEFINITION_VERSION = 'passive-2';
export const FUNCTION_VERB_DEFINITION_VERSION = 'function-verb-2';
export const NOMINAL_DEFINITION_VERSION = 'nominal-1';
export const FILLER_DEFINITION_VERSION = 'filler-1';
/** Version of the lists in `style-data.mjs` (filler forms, function verbs, suffixes, forms of werden). */
export const STYLE_DATA_VERSION = 'style-data-2';

/** One string for the revision of the metrics: all versions that decide what a style or rhythm figure counts. */
export const STYLE_DEFINITIONS_ID = [
  RHYTHM_DEFINITION_VERSION,
  PASSIVE_DEFINITION_VERSION,
  FUNCTION_VERB_DEFINITION_VERSION,
  NOMINAL_DEFINITION_VERSION,
  FILLER_DEFINITION_VERSION,
  STYLE_DATA_VERSION,
].join('/');

/**
 * Length bands of a sentence in words (`rhythm-2`). A sentence belongs to exactly one band. The bands are fixed numbers, not
 * relative to the text, so a figure of one scene can be compared with a figure of another.
 */
export const LENGTH_BANDS = Object.freeze([
  Object.freeze({ id: 'veryShort', min: 1, max: 3 }),
  Object.freeze({ id: 'short', min: 4, max: 7 }),
  Object.freeze({ id: 'medium', min: 8, max: 14 }),
  Object.freeze({ id: 'long', min: 15, max: 24 }),
  Object.freeze({ id: 'veryLong', min: 25, max: Number.POSITIVE_INFINITY }),
]);

/** Index of the band of a sentence length (0 = very short). A length below 1 has no band (-1). */
export function bandOf(length) {
  if (!(length >= 1)) return -1;
  for (let band = 0; band < LENGTH_BANDS.length; band++) if (length <= LENGTH_BANDS[band].max) return band;
  return LENGTH_BANDS.length - 1;
}

/** A series: at least this many sentences in a row in the same band, same register, in one scene. */
export const SERIES_MIN_SENTENCES = 4;
/** A contrast: a sentence of the very short band directly after a sentence of at least the "long" band. */
export const CONTRAST_SHORT_BAND = 0;
export const CONTRAST_LONG_BAND = 3;

/** The registers of a sentence or paragraph; the codes are the codes of the speech state of the index. */
export const REGISTER_KEYS = Object.freeze(['narration', 'speech', 'unknown']);

/** Classes of the word a sentence begins with: the classes of the word class filter (`word-class-3`). */
export const START_CLASSES = Object.freeze(['noun', 'verb', 'adjective', 'adverb', 'function', 'unclear']);

/** How far (in words) a function verb may stand from the prepositional phrase of a function verb construction. */
export const FUNCTION_VERB_REACH = 4;
