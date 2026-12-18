// Texts of the tab "Figurenstimmen" of the analysis panel (package M3-5, R-07, EX-R07, EX-R10), German and English. The table is part of the
// one catalogue of `analysis-i18n.mjs`, which spreads it. The texts count and describe: no word grades a voice, no ideal and no "standard
// voice" is named, no trait of a person is stated. The limits (the minimum data, the sources, the stage of the contributions) are said in words.

import { PHASES_ENTRIES } from './analysis-i18n-phases.mjs';

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const VOICES_ENTRIES = Object.freeze({
  ...PHASES_ENTRIES,
  'section.voices': ['Figurenstimmen', 'Character voices'],
  'voices.heading': ['Figurenstimmen', 'Character voices'],
  'voices.switch': ['Figurenstimmen vergleichen', 'Compare character voices'],
  'voices.switchHint': [
    'Ausgeschaltet gibt es keine Anfrage an den Hintergrund und keinen Speicher für diesen Bereich.',
    'Switched off, nothing is asked of the background process and nothing is kept for this area.',
  ],
  'voices.note': [
    'Die Rede von einer bis vier Figuren, nebeneinander gezählt: Redebeiträge, Wörter, Satzlängen, Anreden, Stilfiguren, häufige Wörter und wiederkehrende Wendungen. Es wird nur gezählt, nichts wird bewertet.',
    'The speech of one to four figures, counted side by side: speech contributions, words, sentence lengths, forms of address, style figures, frequent words and recurring phrases. Things are counted, nothing is judged.',
  ],
  'voices.source': [
    'Die Zahlen beruhen auf sicher erkannten Sprechern und deinen Zuweisungen. Manuell zugewiesene Wörter sind gesondert ausgewiesen. Unbekannte und vermutete Sprecher bleiben unberücksichtigt.',
    'The figures use confirmed speakers and your assignments. Manually assigned words are also shown separately. Unknown and suggested speakers are excluded.',
  ],
  'voices.off': ['Der Bereich ist ausgeschaltet.', 'The area is switched off.'],
  'voices.needsDialogs': [
    'Reiter „Dialoge“ einschalten: Die Redebeiträge kommen von dort.',
    'Switch on the tab "Dialogue": the speech contributions come from there.',
  ],
  'voices.figures': ['Figuren wählen (eine bis vier)', 'Choose figures (one to four)'],
  'voices.figures.none': [
    'Noch keine Figur mit zugeordneten Beiträgen. „Berechnen“ rechnet zuerst die Verteilung im Reiter „Dialoge“.',
    'No figure with attributed contributions yet. "Calculate" first calculates the distribution in the tab "Dialogue".',
  ],
  'voices.calculate': ['Berechnen', 'Calculate'],
  'voices.recalculate': ['Neu berechnen', 'Calculate again'],
  'voices.idle': [
    'Wähle Figuren und berechne. Nichts wird von selbst gerechnet.',
    'Choose figures and calculate. Nothing is calculated on its own.',
  ],
  'voices.noFigure': ['Wähle mindestens eine Figur.', 'Choose at least one figure.'],
  'voices.loading': ['Die Stimmen werden gezählt …', 'The voices are being counted …'],
  'voices.waiting': ['Die Stilzahlen warten auf die Wortlesarten …', 'The style figures wait for the word readings …'],
  'voices.outdated': [
    'Text, Figuren, Pronomen oder Zuweisungen haben sich geändert. Die Zahlen gelten für den früheren Stand; berechne neu.',
    'Text, figures, pronouns or assignments have changed. The numbers are for the earlier state; calculate again.',
  ],
  'voices.reason.too-many': [
    'Zu viele Redebeiträge für einen Vergleich (mehr als 40.000).',
    'Too many speech contributions for one comparison (more than 40,000).',
  ],
  'voices.reason.distribution': [
    'Die Verteilung im Reiter „Dialoge“ konnte nicht berechnet werden oder ist unvollständig.',
    'The distribution in the tab "Dialogue" could not be calculated or is incomplete.',
  ],
  'voices.reason.scene-changed': [
    'Eine Szene hat sich während der Zählung geändert. Berechne neu.',
    'A scene changed during the count. Calculate again.',
  ],
  'voices.reason.indexing': [
    'Szenen werden noch indexiert. Versuche es gleich noch einmal.',
    'Scenes are still being indexed. Try again in a moment.',
  ],
  'voices.reason.budget-limited': ['Eine Szene ist zu groß für die Zählung.', 'A scene is too large to be counted.'],
  'voices.reason.unknown': ['Die Zählung ist nicht möglich.', 'The count is not possible.'],
  'voices.table.caption': ['Vergleich der gewählten Figuren', 'Comparison of the chosen figures'],
  'voices.col.figure': ['Kennzahl', 'Measure'],
  'voices.group.sample': ['Stichprobe', 'Sample'],
  'voices.group.sentences': [
    'Satzlänge in der Rede (Wörter je Satz)',
    'Sentence length in speech (words per sentence)',
  ],
  'voices.group.address': ['Anreden', 'Forms of address'],
  'voices.group.indicators': ['Stilfiguren je 1.000 Wörter', 'Style figures per 1,000 words'],
  'voices.row.contributions': ['Redebeiträge', 'Speech contributions'],
  'voices.row.words': ['Wörter', 'Words'],
  'voices.row.scenes': ['Szenen', 'Scenes'],
  'voices.row.authorWords': ['davon von dir zugewiesen (Wörter)', 'of which assigned by you (words)'],
  'voices.row.sentenceCount': ['Sätze', 'Sentences'],
  'voices.row.sentenceMedian': ['Median', 'Median'],
  'voices.row.sentenceP90': ['90. Perzentil', '90th percentile'],
  'voices.row.sentenceMean': ['Mittelwert', 'Mean'],
  'voices.row.sentenceLongest': ['längster Satz', 'longest sentence'],
  'voices.row.du': ['du-Formen', 'du forms'],
  'voices.row.duPerThousand': ['du-Formen je 1.000 Wörter', 'du forms per 1,000 words'],
  'voices.row.sie': ['Sie-Formen', 'Sie forms'],
  'voices.row.siePerThousand': ['Sie-Formen je 1.000 Wörter', 'Sie forms per 1,000 words'],
  'voices.row.passive': ['Passiv', 'Passive'],
  'voices.row.functionVerb': ['Funktionsverbgefüge', 'Function verb constructions'],
  'voices.row.nominal': ['Nominalstil', 'Nominal style'],
  'voices.row.filler': ['Füllwörter', 'Fillers'],
  'voices.sentences.note': [
    'Satzlänge in der Rede: Gezählt werden nur die Wörter der Figur im Satz, ohne Begleitsatz. Das unterscheidet sie von der Satzlänge im Reiter „Rhythmus“, die den ganzen Satz zählt.',
    'Sentence length in speech: only the words of the figure in the sentence are counted, without the dialogue tag. That differs from the sentence length in the tab "Rhythm", which counts the whole sentence.',
  ],
  'voices.address.note': [
    'Anreden nach der Regel der Prüfung auf Anredewechsel: nur sichere Formen. Ein großes „Sie“ am Satzanfang zählt nicht, weil es auch „sie“ (dritte Person) sein kann.',
    'Forms of address by the rule of the check for a change of address: sure forms only. A capital "Sie" at the start of a sentence is not counted, because it may be "sie" (third person).',
  ],
  'voices.indicators.waiting': [
    'Die Stilzahlen warten auf die Wortlesarten.',
    'The style figures wait for the word readings.',
  ],
  'voices.indicators.unavailable': ['Die Stilzahlen sind nicht verfügbar.', 'The style figures are not available.'],
  'voices.noData': ['zu wenig Daten', 'not enough data'],
  'voices.noData.detail': [
    '{figure}: zu wenig Daten für ein Profil. Vorhanden sind {words} von {minWords} Wörtern, {contributions} von {minContributions} Beiträgen und {scenes} von {minScenes} Szenen (sichere und zugewiesene Redebeiträge).',
    '{figure}: not enough data for a profile. There are {words} of {minWords} words, {contributions} of {minContributions} contributions and {scenes} of {minScenes} scenes (sure and assigned speech contributions).',
  ],
  'voices.sample': [
    '{figure}: Stichprobe {words} Wörter in {contributions} Beiträgen aus {scenes} Szenen',
    '{figure}: sample of {words} words in {contributions} contributions from {scenes} scenes',
  ],
  'voices.typical.heading': ['Häufiger als bei den anderen Figuren', 'More often than with the other figures'],
  'voices.typical.note': [
    'Wörter, die diese Figur je 1.000 Wörter mindestens doppelt so oft sagt wie die übrigen Figuren, mindestens 5-mal in mindestens 2 Szenen; ohne Funktionswörter und Namen des Projekts.',
    'Words that this figure says at least twice as often per 1,000 words as the other figures, at least 5 times in at least 2 scenes; without function words and names of the project.',
  ],
  'voices.typical.row': [
    '{form}: häufiger als bei den anderen Figuren (×{ratio}; {count}-mal)',
    '{form}: more often than with the other figures (×{ratio}; {count} times)',
  ],
  'voices.typical.none': ['Kein Wort erfüllt die Bedingungen.', 'No word meets the conditions.'],
  'voices.typical.small': [
    'Zu wenig Vergleichsdaten: Die übrigen Figuren haben {words} von {min} Wörtern.',
    'Not enough comparison data: the other figures have {words} of {min} words.',
  ],
  'voices.phrases.heading': ['Wiederkehrende Wendungen', 'Recurring phrases'],
  'voices.phrases.note': [
    'Wortgruppen aus 3 oder 4 Wörtern, mindestens 3-mal in mindestens 2 Szenen, mit mindestens einem Wort, das kein Funktionswort ist.',
    'Groups of 3 or 4 words, at least 3 times in at least 2 scenes, with at least one word that is not a function word.',
  ],
  'voices.phrases.row': ['„{key}“: {count}-mal in {scenes} Szenen', '"{key}": {count} times in {scenes} scenes'],
  'voices.phrases.none': ['Keine Wendung erfüllt die Bedingungen.', 'No phrase meets the conditions.'],
  'voices.places': ['Fundstellen', 'Places'],
  'voices.places.hide': ['Fundstellen ausblenden', 'Hide places'],
  'voices.places.label': ['Fundstellen: {row}, {figure}', 'Places: {row}, {figure}'],
  'voices.places.loading': ['Die Fundstellen werden gesucht …', 'Looking for the places …'],
  'voices.places.none': ['Keine Fundstelle.', 'No place.'],
  'voices.places.error': ['Die Fundstellen sind nicht verfügbar.', 'The places are not available.'],
  'voices.places.count': ['{shown} von {total} Fundstellen', '{shown} of {total} places'],
  'voices.places.more': ['Weitere Fundstellen', 'More places'],
  'voices.place.jump': ['Im Text zeigen', 'Show in the text'],
  'voices.place.label': ['Fundstelle {n} in {scene}', 'Place {n} in {scene}'],
});
