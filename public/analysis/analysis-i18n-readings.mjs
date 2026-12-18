// Texts of the analysis panel for the readings of word forms (package M2-1): the word class filter of the word list, its
// loading, and the note on clusters grouped by base form. They are part of the one catalogue of `analysis-i18n.mjs`, which
// spreads this table; keys keep their German and English text side by side.

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const READINGS_ENTRIES = Object.freeze({
  'words.pos.all': ['alle Wörter', 'all words'],
  'words.pos.noun': ['Substantive und Namen', 'nouns and names'],
  'words.pos.verb': ['Verben', 'verbs'],
  'words.pos.adjective': ['Adjektive', 'adjectives'],
  'words.pos.adverb': ['Adverbien', 'adverbs'],
  'words.pos.function': [
    'Artikel, Pronomen, Präpositionen, Konjunktionen u. a.',
    'articles, pronouns, prepositions, conjunctions and more',
  ],
  'words.pos.unclear': ['unklar (mehrdeutig oder unbekannt)', 'unclear (ambiguous or unknown)'],
  'def.list.wordClass': [
    'Wortart: Ein Wort zählt nur zu einer Wortart, wenn ihre Wortart sicher ist: Alle Lesarten, die der Kern für die Form liefert, haben dieselbe Wortart (mehrere Grundformen derselben Wortart sind in Ordnung; eine Liste, die der Kern abgeschnitten hat, ist nie sicher), und zwar für die Form, wie sie im Text steht (Groß- und Kleinschreibung und Satzanfang zählen mit; ein großgeschriebenes Wort hinter Doppelpunkt, Klammer, Anführungszeichen oder Gedankenstrich zählt nur, wenn es auch am Satzanfang dieselbe Wortart hat). Formen mit Lesarten verschiedener Wortarten, unbekannte Formen und Wörter aus dem Projektlexikon stehen unter „unklar“. Die Wortarten werden erst geladen, wenn Sie eine Wortart wählen, und wieder freigegeben, wenn Sie „alle Wörter“ wählen.',
    'Part of speech: a word belongs to a part of speech only when its part of speech is sure: all readings that the core gives for the form have the same part of speech (several base forms of one part of speech are fine; a list that the core cut off is never sure), for the form as it stands in the text (capitalisation and the start of a sentence count; a capitalised word after a colon, a bracket, a quotation mark or a dash counts only when it has the same part of speech at the start of a sentence too). Forms with readings of different parts of speech, unknown forms and words of the project lexicon are listed under “unclear”. The parts of speech are loaded only when you choose one, and given back when you choose “all words”.',
  ],
  'words.posNote': [
    'Gezählt werden nur Wörter mit sicherer Wortart. Wörter mit nicht eindeutiger Wortart und unbekannte Formen stehen unter „unklar“, nie in einer anderen Gruppe.',
    'Only words with a sure part of speech are counted. Words with an ambiguous part of speech and unknown forms are listed under “unclear”, never in another group.',
  ],
  'words.posWaiting': ['Wortarten werden geladen …', 'Loading parts of speech …'],
  'words.posLoading': [
    'Wortarten werden geladen: {done} von {total} Formen',
    'Loading parts of speech: {done} of {total} forms',
  ],
  'words.posCancel': ['Laden abbrechen', 'Cancel loading'],
  'words.posFailed': ['Wortarten sind nicht verfügbar ({reason}).', 'Parts of speech are not available ({reason}).'],
  'reason.readings-limit': [
    'zu viele verschiedene Formen für die Wortarten',
    'too many different forms for the parts of speech',
  ],
  'reason.filter-pos': ['Filter nach Wortart hier nicht möglich', 'filter by part of speech not possible here'],
  'reason.readings-loading': ['Wortarten werden geladen', 'parts of speech are loading'],
  'rep.byLemma': [
    'Formen werden nach Grundform zusammengefasst, soweit Grundform und Wortart sicher sind.',
    'Word forms are grouped by base form where the base form and part of speech are sure.',
  ],
});
