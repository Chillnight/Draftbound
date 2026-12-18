// Texts of the analysis panel for the marking of places in the text (package M2-M), German and English. The table is part of the one
// catalogue of `analysis-i18n.mjs`, which spreads it. The marking only shows; no sentence here judges a place.

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const MARKS_ENTRIES = Object.freeze({
  'marks.label': ['Fundstellen im Text markieren', 'Mark the places in the text'],
  'marks.hint': [
    'Markiert Fundstellen im Manuskript. Die Liste führt zur Originalstelle.',
    'Highlights places in the manuscript. Use the list to jump to the original text.',
  ],
  'marks.none': [
    'Keine Auswahl: Wähle Fundstellen oder eine Wiederholung.',
    'No selection: choose places or a repetition.',
  ],
  'marks.count': ['{marked} von {total} Stellen markiert.', '{marked} of {total} places marked.'],
  'marks.more': [
    'Weitere Stellen sind nicht markiert: Szene nicht angezeigt, Stelle veraltet oder mehr als {limit} Stellen.',
    'Further places are not marked: scene not shown, place out of date or more than {limit} places.',
  ],
  'marks.failed': ['Die Markierung ist gerade nicht möglich.', 'Marking is not possible right now.'],
  'marks.unsupported': [
    'Dieses Fenster kann Fundstellen nicht im Text markieren.',
    'This window cannot mark places in the text.',
  ],
});
