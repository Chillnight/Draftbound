// Texts of the analysis panel for the area "gestures" of the repetitions (package M2-G): the area, its switch, the rows, the definition
// of the count (version `gesture-1`) and the notes in German and English. The definition names the same numbers as the engine
// (`language-engine/analysis/clusters/gesture-lexicon.mjs`, `gesture-detect.mjs`, `strategies/gesture.mjs`); the test
// `analysis-gesture-definition.test.mjs` keeps both in step. The table is part of the one catalogue of `analysis-i18n.mjs`, which
// spreads it. The area describes the text and judges nothing: a gesture that returns often is an observation, not a flaw.

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const GESTURE_ENTRIES = Object.freeze({
  'rep.areas': ['Bereich der Wiederholungen', 'Area of the repetitions'],
  'rep.area.repetition': ['Wiederholungen', 'Repetitions'],
  'rep.area.gesture': ['Gesten', 'Gestures'],
  'rep.kind.gesture': ['Geste', 'gesture'],
  'gesture.heading': ['Gesten im Umfang', 'Gestures in this scope'],
  'gesture.note': [
    'Wie oft eine Geste vorkommt (Nicken, Schulterzucken, Seufzen …), je 1.000 Wörter, je Szene und neben Rede. Die Zahlen beschreiben den Text; eine häufige Geste ist eine Beobachtung, kein Urteil.',
    'How often a gesture occurs (nodding, shrugging, sighing …), per 1,000 words, per scene and beside speech. The figures describe the text; a gesture that returns often is an observation, not a verdict.',
  ],
  'gesture.switch': ['Gesten berechnen', 'Calculate gestures'],
  'gesture.off': [
    'Gesten sind ausgeschaltet. Es wird nichts berechnet und nichts gelesen.',
    'Gestures are switched off. Nothing is calculated and nothing is read.',
  ],
  'gesture.empty': [
    'Keine Geste kommt in diesem Umfang oft genug vor.',
    'No gesture occurs often enough in this scope.',
  ],
  'gesture.definition.title': ['Was gezählt wird (gesture-1)', 'What is counted (gesture-1)'],
  'gesture.definition': [
    'Gesten (Definition gesture-1): Gezählt werden Körperhandlungen, die der Erzähltext nennt: ein Nicken, ein Schulterzucken, hochgezogene Brauen, verschränkte Arme, ein Seufzen, ein abgewandter Blick. Grundlage ist ein eigenes Gestenlexikon (Grundform des Verbs, bei Paaren das Körperteil, sieben Kategorien: Kopf, Gesicht, Blick, Hände, Schultern, Atem, Haltung). Das Verb zählt nur, wenn seine Lesart die Grundform sicher bestimmt. Ein Paar („den Kopf schütteln“, „mit den Schultern zucken“) braucht das Körperteil im selben Teilsatz, höchstens 6 Wörter vom Verb entfernt; ein Teilsatz ist hier die Wortfolge ohne Satzzeichen, an einer Konjunktion wie „und“ endet er für das Verb. Dasselbe Verb mit einem anderen Objekt zählt nicht („ein Blitz zuckte“, „die Last auf die Schultern heben“, „den Kopf verlieren“), ein Körperteil ohne Geste auch nicht. Ein Verb, das durch eine Partikel am Ende des Teilsatzes zu einem anderen Verb wird („er nickte ein“), zählt nicht. Perfekt und Plusquamperfekt zählen („sie hatte genickt“), wenn im selben Teilsatz das Hilfsverb des Verbs steht („haben“, bei sinken, sacken, wandern, schweifen und stocken „sein“) und die Form das Partizip II des Verbs ist; ohne dieses Hilfsverb zählt ein Partizip nicht („der genickte Gruß“, „sein Kopf war gesenkt“, Passiv mit „werden“). Verneinte Gesten zählen nicht („er nickte nicht“, „ohne zu nicken“). Eine Geste in direkter Rede zählt nicht, und ein Wort mit unentschiedener Rede enthält sich. Eine Geste erscheint, wenn sie mindestens 3-mal vorkommt (oder so oft, wie die Mindestzahl der Einstellungen verlangt, wenn sie höher ist). Die Zahl je 1.000 Wörter bezieht sich auf alle Wörter des Umfangs. Das Umfeld nennt, ob der Absatz Rede enthält (Rede-Umfeld), keine Rede enthält (Erzähltext) oder die Zuordnung nicht sicher ist. Rede ohne Anführungszeichen wird nur teilweise erkannt (siehe die Erklärung zum Anteil Rede); dort ist das Umfeld „Erzähltext“ nicht sicher. Verben, die auch von Dingen gesagt werden („der Wind seufzte“), zählen mit; die Stellen zeigen es. Aufgeführt sind je Geste die 50 Szenen mit den meisten Stellen. Nichts davon bewertet: Es ist keine Aussage, ob eine Geste zu oft vorkommt.',
    'Gestures (definition gesture-1): counted are bodily acts that the narration names: a nod, a shrug, raised eyebrows, folded arms, a sigh, a glance turned away. The basis is a lexicon of our own (base form of the verb, for pairs the body part, seven categories: head, face, gaze, hands, shoulders, breath, posture). A verb counts only when its reading settles the base form for sure. A pair (“den Kopf schütteln”, “mit den Schultern zucken”) needs the body part in the same clause, at most 6 words from the verb; a clause here is the run of words without punctuation, and for the verb it ends at a conjunction such as “und”. The same verb with another object does not count (“a flash twitched”, “lift the load onto the shoulders”, “lose one’s head”), nor does a body part without a gesture. A verb that a particle at the end of the clause makes another verb (“er nickte ein”) does not count. Perfect and past perfect count (“sie hatte genickt”) when the clause has the auxiliary of the verb (“haben”, for sinken, sacken, wandern, schweifen and stocken “sein”) and the form is the participle II of the verb; without that auxiliary a participle does not count (“der genickte Gruß”, “sein Kopf war gesenkt”, passive with “werden”). Negated gestures do not count (“er nickte nicht”, “ohne zu nicken”). A gesture inside direct speech does not count, and a word whose register is undecided abstains. A gesture is listed when it occurs at least 3 times (or as often as the minimum count of the settings asks, when that is higher). The figure per 1,000 words refers to all words of the scope. The surrounding says whether the paragraph holds speech (speech surrounding), holds no speech (narration) or the assignment is not sure. Speech without quotation marks is recognised only in part (see the explanation of the share of dialogue); there the surrounding “narration” is not sure. Verbs that are also said of things (“der Wind seufzte”) count too; the places show it. Per gesture the 50 scenes with the most places are listed. None of this judges: it does not say whether a gesture occurs too often.',
  ],
  'gesture.rate': ['{value} je 1.000 Wörter', '{value} per 1,000 words'],
  'gesture.category.head': ['Kopf', 'head'],
  'gesture.category.face': ['Gesicht', 'face'],
  'gesture.category.gaze': ['Blick', 'gaze'],
  'gesture.category.hands': ['Hände', 'hands'],
  'gesture.category.shoulders': ['Schultern', 'shoulders'],
  'gesture.category.breath': ['Atem', 'breath'],
  'gesture.category.posture': ['Haltung', 'posture'],
  'gesture.surroundings': [
    'Rede-Umfeld {dialog} · Erzähltext {narration} · nicht zuordenbar {unclear}',
    'speech surrounding {dialog} · narration {narration} · not assignable {unclear}',
  ],
  'gesture.scenes.heading': ['Je Szene', 'Per scene'],
  'gesture.scene': ['{scene}: {count} ({value} je 1.000 Wörter)', '{scene}: {count} ({value} per 1,000 words)'],
  'gesture.scenes.more': [
    'Weitere Szenen mit dieser Geste stehen in den Stellen.',
    'More scenes with this gesture are in the places.',
  ],
  'gesture.wordNotAllowed': [
    'Eine Geste ist kein Wort: Sie lässt sich an dieser Stelle, in der Szene oder im Projekt zulassen.',
    'A gesture is not a word: allow it at this place, in the scene or in the project.',
  ],
  'gesture.select': [
    'Eine Geste wählen, um ihre Szenen und Stellen zu sehen.',
    'Choose a gesture to see its scenes and places.',
  ],
});
