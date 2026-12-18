// Texts of the analysis panel for the rhythm and style sections (package M2-K): the section texts, the labels of the figures and
// the explanation of every figure in German and English. The explanations name the same numbers as the definitions in
// `language-engine/analysis/style/definitions.mjs` (the bands, the minimum of a series, the suffixes); the test
// `analysis-style-definitions.test.mjs` keeps both in step. The table is part of the one catalogue of `analysis-i18n.mjs`,
// which spreads it. Every figure is a description of the text, never a verdict.

const REGISTER_DE =
  'Die Art eines Satzes richtet sich nach seinen Wörtern: Ein Satz mit direkter Rede, auch samt Begleitsatz, zählt als Rede; ein Satz, dessen Rede sich nicht entscheiden lässt, steht in keiner der beiden Spalten und wird als nicht klassifiziert gezählt.';
const REGISTER_EN =
  'The kind of a sentence follows its words: a sentence with direct speech, tag included, counts as dialogue; a sentence whose speech cannot be decided is in neither column and is counted as not classified.';
const PER_THOUSAND_DE =
  'Gezählt wird je 1.000 Wörter der gewählten Art (Erzähltext oder Rede) im ganzen Projekt. Die Zahl wertet nicht; jede Stelle ist über „Stellen“ erreichbar.';
const PER_THOUSAND_EN =
  'Counted per 1,000 words of the chosen kind (narration or dialogue) in the whole project. The figure judges nothing; every place is reachable through “Places”.';
const NEEDS_READINGS_DE =
  'Die Zahl nutzt die Lesarten der Wörter aus dem Sprachkern; ohne sie fehlt sie, es wird nichts geraten. Wörter, die ihre Lesart nicht entscheidet, werden nicht mitgezählt und stehen als nicht klassifiziert daneben.';
const NEEDS_READINGS_EN =
  'The figure uses the readings of the words from the language core; without them it is missing and nothing is guessed. Words whose reading does not settle the case are not counted and are shown next to it as not classified.';

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const STYLE_ENTRIES = Object.freeze({
  'section.rhythm': ['Rhythmus', 'Rhythm'],
  'section.style': ['Stil', 'Style'],
  'board.rhythm.heading': ['Satzrhythmus', 'Sentence rhythm'],
  'board.style.heading': ['Stilindikatoren', 'Style indicators'],
  'board.rhythm.note': [
    'Beschreibende Zahlen zum Satzbau, getrennt nach Erzähltext und Rede. Sie bewerten nichts: Eine Serie kurzer Sätze oder ein langer Absatz kann gewollt sein.',
    'Descriptive figures on sentence structure, separated into narration and dialogue. They judge nothing: a series of short sentences or a long paragraph can be intended.',
  ],
  'board.style.note': [
    'Wie oft ein Muster vorkommt, getrennt nach Erzähltext und Rede. Die Zahlen bewerten nichts; die Stellen zeigen, was gezählt wurde.',
    'How often a pattern occurs, separated into narration and dialogue. The figures judge nothing; the places show what was counted.',
  ],
  'board.switch': ['Diesen Bereich berechnen', 'Calculate this section'],
  'board.off': [
    'Dieser Bereich ist ausgeschaltet. Es wird nichts berechnet.',
    'This section is switched off. Nothing is calculated.',
  ],
  'board.col.narration': ['Erzähltext', 'Narration'],
  'board.col.speech': ['Rede', 'Dialogue'],
  'board.group.series': ['Serien und Kontraste', 'Series and contrasts'],
  'board.group.paragraphs': ['Absatzlängen (Wörter je Absatz)', 'Paragraph lengths (words per paragraph)'],
  'board.group.starts': [
    'Satzanfänge nach Wortart (Anteil der Sätze)',
    'Sentence beginnings by word class (share of sentences)',
  ],
  'board.group.indicators': ['Muster je 1.000 Wörter', 'Patterns per 1,000 words'],
  'board.places': ['Stellen ({count})', 'Places ({count})'],
  'board.placesFor': ['Stellen: {label}, {register}', 'Places: {label}, {register}'],
  'board.unclassified': ['{count} nicht klassifiziert', '{count} not classified'],
  'board.loading': ['Wird berechnet …', 'Calculating …'],
  'board.reading': ['Die Wörter werden gelesen …', 'Reading the words …'],
  'board.noReadings': [
    'Die Lesarten der Wörter sind nicht verfügbar; Zahlen, die sie brauchen, fehlen.',
    'The readings of the words are not available; figures that need them are missing.',
  ],
  'board.noVerbForms': [
    'Das Passiv braucht die Verbform (Partizip II) aus den Lesarten; diese Fassung liefert sie noch nicht. Es wird nichts geraten.',
    'The passive needs the verb form (participle II) from the readings; this version does not deliver it yet. Nothing is guessed.',
  ],
  'value.reading': ['liest Wörter …', 'reading words …'],
  'value.readingsOff': ['Lesarten fehlen', 'readings missing'],
  'reason.readings-pending': ['Wörter werden noch gelesen', 'words are still being read'],
  'reason.verb-forms-unavailable': [
    'Verbformen (Partizip II) fehlen in den Lesarten',
    'verb forms (participle II) are missing in the readings',
  ],
  'metric.rhythm.runs': ['Serien gleicher Satzlänge', 'Series of equal sentence length'],
  'metric.rhythm.contrasts': [
    'Kontraste (sehr kurzer Satz nach langem)',
    'Contrasts (very short after a long sentence)',
  ],
  'metric.rhythm.paragraphMedian': ['Median', 'Median'],
  'metric.rhythm.paragraphP90': ['90. Perzentil', '90th percentile'],
  'metric.rhythm.paragraphLongest': ['Längster Absatz', 'Longest paragraph'],
  'metric.rhythm.starts.noun': ['Substantiv oder Name', 'noun or name'],
  'metric.rhythm.starts.verb': ['Verb', 'verb'],
  'metric.rhythm.starts.adjective': ['Adjektiv', 'adjective'],
  'metric.rhythm.starts.adverb': ['Adverb', 'adverb'],
  'metric.rhythm.starts.function': ['Artikel, Pronomen, Präposition u. a.', 'article, pronoun, preposition and more'],
  'metric.rhythm.starts.unclear': ['unklar (mehrdeutig oder unbekannt)', 'unclear (ambiguous or unknown)'],
  'metric.style.passive': ['Passiv mit „werden“', 'Passive with “werden”'],
  'metric.style.functionVerb': ['Funktionsverbgefüge', 'Function verb constructions'],
  'metric.style.nominal': ['Abstrakta (Nominalstil)', 'Abstract nouns (nominal style)'],
  'metric.style.filler': ['Füllwörter', 'Fillers'],
  'def.rhythm.runs': [
    `Serien (Definition rhythm-2): Gezählt werden Folgen von mindestens 4 Sätzen, die hintereinander im selben Längenband liegen. Die Bänder sind fest: 1–3, 4–7, 8–14, 15–24 und ab 25 Wörter je Satz. Eine Serie bleibt in einer Szene und in einer Art (Erzähltext oder Rede); ein Satz der anderen Art oder eine Szenengrenze unterbricht sie, ein Absatzwechsel nicht. ${REGISTER_DE} Die Zahl nennt die Serien, im Nenner stehen die Sätze der gewählten Art. Gleichförmigkeit kann Absicht sein; die Zahl wertet nicht.`,
    `Series (definition rhythm-2): counted are runs of at least 4 sentences in a row in the same length band. The bands are fixed: 1–3, 4–7, 8–14, 15–24 and 25 or more words per sentence. A series stays within one scene and one kind (narration or dialogue); a sentence of the other kind or a scene boundary ends it, a paragraph break does not. ${REGISTER_EN} The figure counts the series, the denominator is the sentences of the chosen kind. Uniformity can be intended; the figure judges nothing.`,
  ],
  'def.rhythm.contrasts': [
    `Kontraste (Definition rhythm-2): Gezählt werden Sätze mit 1–3 Wörtern, die direkt auf einen Satz mit mindestens 15 Wörtern folgen, in derselben Szene und Art. ${REGISTER_DE} Die Stelle ist der kurze Satz. Ein Kontrast kann ein bewusst gesetzter Einschnitt sein; die Zahl wertet nicht.`,
    `Contrasts (definition rhythm-2): counted are sentences of 1–3 words that directly follow a sentence of at least 15 words, in the same scene and kind. ${REGISTER_EN} The place is the short sentence. A contrast can be a deliberate cut; the figure judges nothing.`,
  ],
  'def.rhythm.paragraphMedian': [
    'Absatzlänge, Median (Definition rhythm-2): Wörter je Absatz, getrennt nach Erzähltext und Rede. Ein Absatz mit direkter Rede zählt als Rede, ein Absatz mit nicht entscheidbarer Rede in keiner Spalte. Bei einer geraden Zahl von Absätzen ist der Median der Mittelwert der beiden mittleren Werte.',
    'Paragraph length, median (definition rhythm-2): words per paragraph, separated into narration and dialogue. A paragraph with direct speech counts as dialogue, a paragraph with undecidable speech is in neither column. With an even number of paragraphs the median is the mean of the two middle values.',
  ],
  'def.rhythm.paragraphP90': [
    'Absatzlänge, 90. Perzentil (Definition rhythm-2): 90 % der Absätze der gewählten Art sind höchstens so lang (nächster Rang). Wörter je Absatz.',
    'Paragraph length, 90th percentile (definition rhythm-2): 90 % of the paragraphs of the chosen kind are at most this long (nearest rank). Words per paragraph.',
  ],
  'def.rhythm.paragraphLongest': [
    'Längster Absatz (Definition rhythm-2): die Wörter des längsten Absatzes der gewählten Art; bei gleicher Länge der erste. Die Stelle ist der Absatz.',
    'Longest paragraph (definition rhythm-2): the words of the longest paragraph of the chosen kind; the first of equal length. The place is the paragraph.',
  ],
  'def.rhythm.starts.noun': [
    `Satzanfänge, Substantiv oder Name (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem Wort dieser Wortart beginnen. Die Wortart zählt nur, wenn sie sicher ist: Alle Lesarten der Form stehen in derselben Wortart. ${REGISTER_DE} Die Stelle ist das erste Wort des Satzes.`,
    `Sentence beginnings, noun or name (definition rhythm-2, word class by word-class-3): share of the sentences that begin with a word of this class. The class counts only when it is sure: all readings of the form are of the same class. ${REGISTER_EN} The place is the first word of the sentence.`,
  ],
  'def.rhythm.starts.verb': [
    `Satzanfänge, Verb (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem Verb beginnen (Hilfs- und Modalverben eingeschlossen), bei sicherer Wortart. ${REGISTER_DE}`,
    `Sentence beginnings, verb (definition rhythm-2, word class by word-class-3): share of the sentences that begin with a verb (auxiliary and modal verbs included), when the class is sure. ${REGISTER_EN}`,
  ],
  'def.rhythm.starts.adjective': [
    `Satzanfänge, Adjektiv (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem Adjektiv beginnen, bei sicherer Wortart. ${REGISTER_DE}`,
    `Sentence beginnings, adjective (definition rhythm-2, word class by word-class-3): share of the sentences that begin with an adjective, when the class is sure. ${REGISTER_EN}`,
  ],
  'def.rhythm.starts.adverb': [
    `Satzanfänge, Adverb (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem Adverb beginnen, bei sicherer Wortart. ${REGISTER_DE}`,
    `Sentence beginnings, adverb (definition rhythm-2, word class by word-class-3): share of the sentences that begin with an adverb, when the class is sure. ${REGISTER_EN}`,
  ],
  'def.rhythm.starts.function': [
    `Satzanfänge, Artikel, Pronomen, Präposition und andere Funktionswörter (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem solchen Wort beginnen, bei sicherer Wortart. ${REGISTER_DE}`,
    `Sentence beginnings, article, pronoun, preposition and other function words (definition rhythm-2, word class by word-class-3): share of the sentences that begin with such a word, when the class is sure. ${REGISTER_EN}`,
  ],
  'def.rhythm.starts.unclear': [
    `Satzanfänge, unklar (Definition rhythm-2, Wortart nach word-class-3): Anteil der Sätze, die mit einem Wort beginnen, dessen Wortart nicht sicher ist (mehrdeutig, unbekannt oder aus dem Projektlexikon). Diese Sätze stehen in keiner anderen Gruppe. ${REGISTER_DE}`,
    `Sentence beginnings, unclear (definition rhythm-2, word class by word-class-3): share of the sentences that begin with a word whose class is not sure (ambiguous, unknown or from the project lexicon). These sentences are in no other group. ${REGISTER_EN}`,
  ],
  'def.style.passive': [
    `Passiv mit „werden“ (Definition passive-2): Ein Teilsatz hat eine Form von „werden“ und ein Partizip II eines Verbs („wird gebaut“, „gebaut wurde“, „muss gebaut werden“, „ist gebaut worden“). Ein Teilsatz ist hier die Wortfolge ohne Satzzeichen dazwischen; eine Konstruktion über ein Komma hinweg wird nicht erkannt. Nicht gezählt werden das Zustandspassiv mit „sein“, „werden“ als Futur („wird kommen“) und als Kopula („wird müde“, „wurde berühmt“), das Futur II („wird gekommen sein“) und „geworden“. Nicht entscheidbar sind zwei Fälle: die Form nach „werden“ ist zugleich Infinitiv (verlassen, vergessen, bekommen: „Sie wird den Raum verlassen“ ist ein Futur, „Der Raum wird verlassen“ ein Passiv) oder zugleich ein gewöhnliches Adjektiv („Er wurde bekannt“). Steht dann weder „worden“ noch „von“ oder „durch“ im Teilsatz, wird der Fall nicht gezählt, sondern als nicht klassifiziert daneben ausgewiesen: „sicher“ und „nicht klassifiziert“ stehen getrennt. Ein Partizip, das das Lexikon nur als Partizipialadjektiv führt (gebaut, verrückt, betrunken), ist von einem Verbpartizip nicht zu trennen und zählt als mögliches Passiv. ${PER_THOUSAND_DE} Die Verbform kommt aus den Lesarten; fehlt sie, ist die Zahl nicht verfügbar.`,
    `Passive with “werden” (definition passive-2): a clause has a form of “werden” and a participle II of a verb (“wird gebaut”, “gebaut wurde”, “muss gebaut werden”, “ist gebaut worden”). A clause here is the run of words without punctuation between them; a construction across a comma is not recognised. Not counted are the state passive with “sein”, “werden” as a future (“wird kommen”) and as a copula (“wird müde”, “wurde berühmt”), the future II (“wird gekommen sein”) and “geworden”. Two cases cannot be decided: the form after “werden” is also an infinitive (verlassen, vergessen, bekommen: “Sie wird den Raum verlassen” is a future, “Der Raum wird verlassen” a passive) or also a plain adjective (“Er wurde bekannt”). Without “worden” and without “von” or “durch” in the clause the case is not counted but shown next to it as not classified: “sure” and “not classified” are kept apart. A participle that the lexicon lists only as a participial adjective (gebaut, verrückt, betrunken) cannot be told from a verb participle and counts as a possible passive. ${PER_THOUSAND_EN} The verb form comes from the readings; without it the figure is not available.`,
  ],
  'def.style.functionVerb': [
    `Funktionsverbgefüge (Definition function-verb-2): Gezählt wird nur ein Paar aus Substantiv und Verb einer festen Liste („zur Anwendung kommen“ oder „bringen“, „in Erwägung ziehen“, „zur Verfügung stellen“ oder „stehen“, „zur Diskussion stellen“ u. a.): eine Präposition steht direkt vor dem Substantiv (ohne eigenen Artikel), und im selben Teilsatz steht höchstens 4 Wörter davor oder dahinter das Verb des Paars. Eine Präposition und ein Verb allein reichen nie („ging zur Universität“ zählt nicht). Gefüge, die nicht in der Liste stehen („in Betracht ziehen“), werden nicht erkannt. Ist das Verb ein Partizip, das zugleich Adjektiv ist, oder hat es eine zweite Lesart („stand“), steht der Fall als nicht klassifiziert daneben. ${PER_THOUSAND_DE} ${NEEDS_READINGS_DE}`,
    `Function verb constructions (definition function-verb-2): only a pair of a noun and a verb of a fixed list is counted (“zur Anwendung kommen” or “bringen”, “in Erwägung ziehen”, “zur Verfügung stellen” or “stehen”, “zur Diskussion stellen” and others): a preposition stands directly before the noun (without an article of its own), and in the same clause, at most 4 words before or after it, stands the verb of the pair. A preposition and a verb alone are never enough (“ging zur Universität” does not count). Constructions that are not in the list (“in Betracht ziehen”) are not recognised. If the verb is a participle that is also an adjective, or has a second reading (“stand”), the case is shown next to it as not classified. ${PER_THOUSAND_EN} ${NEEDS_READINGS_EN}`,
  ],
  'def.style.nominal': [
    `Abstrakta, Nominalstil (Definition nominal-1): Gezählt werden sichere Substantive, deren Grundform auf -ung, -heit, -keit, -ion, -ität, -ismus oder -nis endet. Die Endung sagt nichts darüber, ob das Substantiv eine Handlung nennt; auch konkrete Wörter wie „Zeitung“ zählen mit, deshalb zeigt „Stellen“ jedes Wort. Namen aus den Lesarten und Wörter aus dem Projektlexikon zählen nicht. ${PER_THOUSAND_DE} ${NEEDS_READINGS_DE}`,
    `Abstract nouns, nominal style (definition nominal-1): counted are sure nouns whose base form ends in -ung, -heit, -keit, -ion, -ität, -ismus or -nis. The ending does not say whether the noun names an action; concrete words such as “Zeitung” count too, which is why “Places” shows every word. Names from the readings and words of the project lexicon do not count. ${PER_THOUSAND_EN} ${NEEDS_READINGS_EN}`,
  ],
  'def.style.filler': [
    `Füllwörter (Definition filler-1): Gezählt werden Wörter einer kleinen Liste (eigentlich, irgendwie, sozusagen, gewissermaßen, quasi, wirklich, halt, ziemlich), die als Adverb gelesen werden. Ein Wort, das auch Adjektiv sein kann (wirklich, eigentlich, ziemlich), zählt nicht am Ende seines Teilsatzes nach anderen Wörtern: „Das war wirklich.“ ist das Adjektiv. Ein Wort der Liste ohne Adverb-Lesart wird nicht gezählt und steht als nicht klassifiziert daneben. ${PER_THOUSAND_DE} ${NEEDS_READINGS_DE}`,
    `Fillers (definition filler-1): counted are words of a short list (eigentlich, irgendwie, sozusagen, gewissermaßen, quasi, wirklich, halt, ziemlich) that are read as an adverb. A word that can be an adjective as well (wirklich, eigentlich, ziemlich) does not count at the end of its clause after other words of it: “Das war wirklich.” is the adjective. A word of the list without an adverb reading is not counted and is shown next to it as not classified. ${PER_THOUSAND_EN} ${NEEDS_READINGS_EN}`,
  ],
});
