// Texts of the phases of a figure in the tab "Figurenstimmen" (package M3-6, EX-R08), German and English. The table is part of the one catalogue
// of `analysis-i18n.mjs`, which spreads it. The numbers of the profile use the texts of the figure voices (`voices.row.*`, `voices.typical.*`,
// `voices.phrases.*`, `voices.places.*`). The texts count and describe: no word grades a phase, no ideal and no "standard" is named, no trait
// of a person is stated. The emotion is named as not available: no emotion data is recorded.

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const PHASES_ENTRIES = Object.freeze({
  'phases.heading': ['Entwicklung', 'Development'],
  'phases.switch': ['Entwicklungsphasen vergleichen', 'Compare development phases'],
  'phases.switchHint': [
    'Ausgeschaltet gibt es keine Anfrage an den Hintergrund und keinen Speicher für diesen Bereich.',
    'Switched off, nothing is asked of the background process and nothing is kept for this area.',
  ],
  'phases.note': [
    'Eine Phase ist ein Bereich von Kapiteln in Textreihenfolge. Gezählt wird die Rede der Figur innerhalb des Bereichs. Die Vergleichsgruppe ist die Rede der übrigen Figuren im ganzen Buch, wie bei den Figurenstimmen. Kapitel mit ausgeschaltetem Einschluss zählen so, wie die Verteilung des Dialogreiters sie zählt.',
    'A phase is a range of chapters in the order of the text. The speech of the figure inside the range is counted. The reference group is the speech of the other figures in the whole book, as in the character voices. Chapters with inclusion switched off count as the distribution of the Dialogue tab counts them.',
  ],
  'phases.emotion': [
    'Vergleich nach Emotionslage: nicht verfügbar. Es werden keine Emotionsdaten erfasst.',
    'Comparison by emotional state: not available. No emotion data is recorded.',
  ],
  'phases.needDialogs': [
    'Reiter „Dialoge“ einschalten, dann gibt es die Phasen und ihre Berechnung.',
    'Turn on the tab "Dialoge" first; then the phases and their calculation are there.',
  ],
  'phases.figure': ['Figur', 'Figure'],
  'phases.figure.none': [
    'Keine Figur mit sicherer oder zugewiesener Rede in der Verteilung.',
    'No figure with sure or assigned speech in the distribution.',
  ],
  'phases.figure.choose': ['Zuerst eine Figur wählen.', 'Choose a figure first.'],
  'phases.list': ['Phasen dieser Figur', 'Phases of this figure'],
  'phases.list.none': ['Noch keine Phase für diese Figur.', 'No phase for this figure yet.'],
  'phases.range': ['Kapitel {from} bis {to}', 'Chapters {from} to {to}'],
  'phases.range.open': ['Kapitel {from} bis zum Ende', 'Chapters {from} to the end'],
  'phases.add.heading': ['Neue Phase', 'New phase'],
  'phases.add.label': ['Name der Phase', 'Name of the phase'],
  'phases.add.from': ['Erstes Kapitel', 'First chapter'],
  'phases.add.to': ['Letztes Kapitel', 'Last chapter'],
  'phases.add.toEnd': ['bis zum Ende des Buches', 'to the end of the book'],
  'phases.add.submit': ['Phase anlegen', 'Add phase'],
  'phases.rename': ['Umbenennen', 'Rename'],
  'phases.range.change': ['Bereich ändern', 'Change range'],
  'phases.remove': ['Löschen', 'Delete'],
  'phases.save': ['Speichern', 'Save'],
  'phases.cancel': ['Abbrechen', 'Cancel'],
  'phases.compare': ['In den Vergleich', 'Into the comparison'],
  'phases.compare.limit': ['Höchstens vier Phasen im Vergleich.', 'At most four phases in the comparison.'],
  'phases.compare.none': [
    'Phasen in den Vergleich nehmen, dann „Berechnen“.',
    'Put phases into the comparison, then "Calculate".',
  ],
  'phases.calculate': ['Berechnen', 'Calculate'],
  'phases.col.phase': ['Kennzahl', 'Measure'],
  'phases.status.missing': ['Kapitel fehlt: nicht berechnet', 'Chapter missing: not computed'],
  'phases.status.trashed': ['Kapitel im Papierkorb: nicht berechnet', 'Chapter in the trash: not computed'],
  'phases.status.inverted': [
    'Bereich umgekehrt, die Kapitelfolge hat sich geändert: nicht berechnet',
    'Range reversed, the chapter order has changed: not computed',
  ],
  'phases.status.overlap': [
    'überschneidet sich mit einer anderen Phase: nicht berechnet',
    'overlaps another phase: not computed',
  ],
  'phases.error.label-empty': ['Der Name fehlt.', 'The name is missing.'],
  'phases.error.label-too-long': [
    'Der Name ist zu lang (höchstens 80 Zeichen).',
    'The name is too long (at most 80 characters).',
  ],
  'phases.error.overlap': [
    'Die Phase überschneidet sich mit einer anderen Phase dieser Figur.',
    'The phase overlaps another phase of this figure.',
  ],
  'phases.error.inverted': ['Das letzte Kapitel liegt vor dem ersten.', 'The last chapter comes before the first.'],
  'phases.error.missing': ['Ein Kapitel ist nicht (mehr) im Buch.', 'A chapter is no longer in the book.'],
  'phases.error.trashed': ['Ein Kapitel liegt im Papierkorb.', 'A chapter is in the trash.'],
  'phases.error.no-figure': ['Zuerst eine Figur wählen.', 'Choose a figure first.'],
  'phases.error.locked': [
    'Das Feld ist gesperrt; Phasen lassen sich nicht ändern.',
    'The field is locked; phases cannot be changed.',
  ],
  'phases.error.store': ['Die Phase konnte nicht gespeichert werden.', 'The phase could not be saved.'],
  'phases.error.unknown': ['Diese Phase gibt es nicht mehr.', 'This phase no longer exists.'],
  'phases.result.none': ['Noch nicht berechnet.', 'Not calculated yet.'],
  'phases.result.loading': ['wird berechnet', 'being calculated'],
  'phases.result.outdated': [
    'veraltet: Text, Figur, Zuweisung oder Kapitelfolge haben sich geändert; nicht angezeigt',
    'outdated: text, figure, assignment or chapter order has changed; not shown',
  ],
  'phases.result.notComputed': ['nicht berechnet', 'not computed'],
  'phases.result.unavailable': ['nicht verfügbar', 'not available'],
  'phases.result.tooMany': ['zu viele Spannen für eine Anfrage', 'too many spans for one request'],
  'phases.result.error': ['Die Anfrage ist fehlgeschlagen.', 'The request failed.'],
  'phases.result.failed': [
    'Die Verteilung konnte nicht berechnet werden.',
    'The distribution could not be calculated.',
  ],
  'phases.row.sentenceP90': ['Satzlänge, 90. Perzentil', 'Sentence length, 90th percentile'],
  'phases.table.caption': ['Phasen dieser Figur nebeneinander', 'Phases of this figure side by side'],
  'phases.reason.distribution': ['Die Verteilung ist nicht verfügbar.', 'The distribution is not available.'],
});
