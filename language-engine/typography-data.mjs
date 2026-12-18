// Data tables for typography.mjs (German book typesetting for export). Pure data, no I/O.
// The lists are written for this module from the German orthography and typography conventions (Duden, DIN 5008,
// Swiss typography practice). No word list was copied from a proprietary or LPPL source.

// Abbreviations that take a narrow no-break space (U+202F) between their parts.
export const SPACED_ABBREVIATIONS = Object.freeze([
  'z. B.',
  'd. h.',
  'u. a.',
  'u. Ä.',
  'u. U.',
  'o. Ä.',
  's. o.',
  'v. a.',
  'd. i.',
  'i. d. R.',
]);

// Reference words that take a no-break space (U+00A0) before the number that follows. "S." takes U+202F (see typography.mjs).
export const REFERENCE_WORDS = Object.freeze([
  'Nr.',
  'Abs.',
  'Art.',
  'Kap.',
  'Ziff.',
  'Anh.',
  'Abb.',
  'Tab.',
  '§§',
  '§',
]);

// Units and currency signs that take a no-break space before them when a number precedes (5 km, 3 €, 20 °C).
export const UNITS = Object.freeze([
  'km/h',
  'km²',
  'm²',
  'm³',
  'km',
  'cm',
  'mm',
  'kg',
  'mg',
  'ml',
  'min',
  'Min.',
  'Std.',
  'Sek.',
  'ms',
  'h',
  's',
  'g',
  't',
  'l',
  'm',
  '°C',
  '°F',
  '°',
  '%',
  '€',
  'EUR',
  'CHF',
  'Euro',
  'Cent',
  'Prozent',
  'Tage',
  'Tagen',
  'Jahre',
  'Jahren',
  'Mio.',
  'Mrd.',
  'Stück',
  'Liter',
  'Meter',
  'Kilometer',
  'Kilogramm',
  'Gramm',
]);

export const MONTHS = Object.freeze([
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
]);

// Words in front of a number that mark an identifier, not a quantity (lower case, no dot): no digit grouping.
export const ID_GUARD_WORDS = Object.freeze([
  'nr',
  'isbn',
  'issn',
  'plz',
  'tel',
  'telefon',
  'fax',
  'mobil',
  'handy',
  'iban',
  'bic',
  'konto',
  'kto',
  'postfach',
  'version',
  'ausgabe',
  'artikel',
  'bestellnummer',
  'id',
  'code',
  'pin',
  'tan',
  'seite',
  'ziff',
  'abs',
  'art',
  'kap',
]);

// Letters after an f that may start a new morpheme: between f and one of these a ZWNJ keeps the ligature apart
// (f|f, f|i, f|l, f|t, f|b, f|h, f|k, f|j).
export const LIGATURE_NEXT = Object.freeze(['f', 'i', 'l', 't', 'b', 'h', 'k', 'j']);

// Verb and noun prefixes that end in f and carry a morpheme boundary before the next letter (auf|fallen, Auf|lage).
// A prefix boundary is used only when the rest of the word is a valid word in Orthos (see typography.mjs).
export const LIGATURE_PREFIXES = Object.freeze(['auf', 'herauf', 'hinauf', 'darauf', 'drauf', 'vorauf']);

// Quotation mark styles: outer and inner opening and closing marks (German: „…“ and ‚…‘).
export const QUOTE_STYLES = Object.freeze({
  german: Object.freeze({ outerOpen: '„', outerClose: '“', innerOpen: '‚', innerClose: '‘' }),
  guillemets: Object.freeze({ outerOpen: '»', outerClose: '«', innerOpen: '›', innerClose: '‹' }),
  swiss: Object.freeze({ outerOpen: '«', outerClose: '»', innerOpen: '‹', innerClose: '›' }),
});
