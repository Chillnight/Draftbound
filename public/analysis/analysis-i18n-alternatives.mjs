// Texts of the analysis panel for the alternatives of a place (package M2-A) in German and English: the card, the four depths, the
// reasons why there is no safe alternative, the nuance groups of the verbs of saying (`dialog-nuance-1`) and the states of taking a
// replacement into the text. The table is part of the one catalogue of `analysis-i18n.mjs`, which spreads it. The alternatives
// describe possibilities and judge nothing: a prompt names a direction, never a flaw.

/** @type {Readonly<Record<string, readonly [string, string]>>} */
export const ALTERNATIVES_ENTRIES = Object.freeze({
  'alt.heading': ['Alternativen zur gewählten Stelle', 'Alternatives for the selected place'],
  'alt.note': [
    'Zeigt, was an dieser Stelle stehen könnte, nach Eingriffstiefe. Nur „Gleichbedeutend“ kann übernommen werden, einzeln und mit Vorschau im ganzen Satz. Der Text ändert sich nie ohne deine Handlung.',
    'Shows what could stand at this place, by depth of intervention. Only "Same meaning" can be taken over, one place at a time and with a preview in the whole sentence. The text never changes without your action.',
  ],
  'alt.switch': ['Alternativen anbieten', 'Offer alternatives'],
  'alt.off': [
    'Alternativen sind ausgeschaltet. Es wird nichts gefragt.',
    'Alternatives are switched off. Nothing is asked.',
  ],
  'alt.show': ['Alternativen für diese Stelle suchen', 'Look for alternatives for this place'],
  'alt.select': ['Wähle zuerst eine Stelle in der Liste.', 'First choose a place in the list.'],
  'alt.loading': ['Alternativen werden gesucht …', 'Looking for alternatives …'],
  'alt.stale': ['Die Stelle hat sich geändert. Wähle sie noch einmal.', 'The place has changed. Choose it again.'],
  'alt.error.unavailable': [
    'Der Sprachdienst antwortet nicht. Es wurde nichts verändert.',
    'The language service does not answer. Nothing was changed.',
  ],
  'alt.error.unsupported': [
    'Für diese Sprache gibt es keine Alternativen.',
    'There are no alternatives for this language.',
  ],
  'alt.error.invalid': [
    'Die Antwort des Sprachdienstes war nicht lesbar. Es wurde nichts verändert.',
    'The answer of the language service was not readable. Nothing was changed.',
  ],
  'alt.none': ['Keine sichere Alternative.', 'No safe alternative.'],
  'alt.reason.not-a-word': ['Die Stelle ist kein einzelnes Wort.', 'The place is not a single word.'],
  'alt.reason.in-speech': [
    'In Figurenrede wird nichts als gleichbedeutend übernommen.',
    'In character speech nothing is taken over as the same meaning.',
  ],
  'alt.speech.hint': [
    'In Figurenrede: nur als Anregung – die Stimme der Figur kann absichtlich so klingen.',
    "In character speech: a prompt only – the character's voice may sound this way on purpose.",
  ],
  'alt.reason.speech-unclear': [
    'Ob das Wort in Rede steht, lässt sich nicht entscheiden.',
    'It cannot be decided whether the word stands in speech.',
  ],
  'alt.reason.name': ['Das Wort gehört zu einem Namen des Projekts.', 'The word belongs to a name of the project.'],
  'alt.reason.no-readings': [
    'Der Sprachkern liefert keine Lesart für das Wort.',
    'The language core gives no reading for the word.',
  ],
  'alt.reason.unknown-word': ['Das Wort ist dem Sprachkern unbekannt.', 'The word is unknown to the language core.'],
  'alt.reason.unclear-class': ['Die Wortart ist nicht sicher.', 'The word class is not sure.'],
  'alt.reason.function-word': ['Funktionswörter bekommen keine Alternative.', 'Function words get no alternative.'],
  'alt.reason.participle': [
    'Ein Partizip als Adjektiv bekommt keine Alternative.',
    'A participle as an adjective gets no alternative.',
  ],
  'alt.reason.lemma-unclear': ['Die Grundform ist nicht eindeutig.', 'The base form is not unambiguous.'],
  'alt.reason.lemma-mismatch': [
    'Sprachkern und Thesaurus lesen die Grundform verschieden.',
    'The language core and the thesaurus read the base form differently.',
  ],
  'alt.reason.unavailable': ['Der Thesaurus ist nicht verfügbar.', 'The thesaurus is not available.'],
  'alt.reason.no-equivalent': ['Keine gleichbedeutende Alternative bekannt.', 'No equivalent alternative is known.'],
  'alt.reason.separable': [
    'Das Verb ist trennbar, der Zusatz steht im Satz.',
    'The verb is separable, its particle stands in the sentence.',
  ],
  'alt.reason.no-data': [
    'Zu diesem Verb gibt es keine Nuancen in den Daten.',
    'The data holds no nuances for this verb.',
  ],
  'alt.reason.no-answer-context': [
    'Eine Antwort braucht vorhergehende Rede mit einer Frage; sie ist hier nicht belegt.',
    'A reply needs speech before it with a question; it is not found here.',
  ],
  'alt.tier.a': ['Gleichbedeutend', 'Same meaning'],
  'alt.tier.a.note': ['Kann einzeln übernommen werden.', 'Can be taken over, one at a time.'],
  'alt.tier.b': ['Verwandte Wörter und Nuance', 'Related words and nuance'],
  'alt.tier.b.note': ['Nur Anzeige. Der Satz wird anders gelesen.', 'Display only. The sentence reads differently.'],
  'alt.tier.c': ['Begleitung weglassen', 'Leave the accompaniment out'],
  'alt.tier.c.note': ['Nur Anzeige, ohne Übernahme.', 'Display only, no takeover.'],
  'alt.tier.d': ['Anregung', 'Prompt'],
  'alt.take': ['Übernehmen', 'Take over'],
  'alt.take.label': ['„{word}“ durch „{replacement}“ ersetzen', 'Replace "{word}" with "{replacement}"'],
  'alt.preview': ['Vorschau im Satz', 'Preview in the sentence'],
  'alt.cut': ['…', '…'],
  'alt.b.register': ['Registermarke: {labels}', 'Register mark: {labels}'],
  'alt.b.related': ['Verwandtes Wort – die Bedeutung kann abweichen', 'Related word – the meaning can differ'],
  'alt.b.nuance': ['Nuance: {group}', 'Nuance: {group}'],
  'alt.group.neutral': ['sagt nur', 'only says'],
  'alt.group.answer': ['als Antwort', 'as a reply'],
  'alt.group.question': ['als Frage', 'as a question'],
  'alt.group.loud': ['laut', 'loud'],
  'alt.group.low': ['leise', 'low'],
  'alt.group.feeling': ['mit Gefühl oder Laut', 'with a feeling or a sound'],
  'alt.group.stance': ['mit Haltung zum Gesagten', 'with a stance towards what is said'],
  'alt.c.drop': ['Ohne „{form}“', 'Without "{form}"'],
  'alt.d.dialog.show': [
    'Eine Handlung oder Wahrnehmung kann zeigen, was die Begleitung benennt.',
    'An action or a perception can show what the accompaniment names.',
  ],
  'alt.d.dialog.speech': [
    'Der Ton kann auch in der Rede selbst liegen, in Wortwahl und Satzbau.',
    'The tone can also lie in the speech itself, in wording and sentence structure.',
  ],
  'alt.d.dialog.skip': [
    'Bei klarem Sprecherwechsel kommt die Rede auch ohne Begleitsatz aus.',
    'With a clear change of speaker the speech can do without a tag.',
  ],
  'alt.d.general.exact': [
    'Ein genaueres Wort oder ein Bild kann die Stelle ebenfalls tragen.',
    'A more exact word or an image can also carry the place.',
  ],
  'alt.apply.unavailable': ['Übernahme nicht verfügbar.', 'Taking over is not available.'],
  'alt.apply.opened': [
    'Die Szene ist jetzt geöffnet. Bitte noch einmal übernehmen.',
    'The scene is open now. Please take over once more.',
  ],
  'alt.apply.stale': [
    'Die Stelle hatte sich geändert und wurde neu geprüft. Prüfe die Vorschau und übernimm erneut.',
    'The place had changed and was checked again. Check the preview and take over again.',
  ],
  'alt.applied': [
    '„{word}“ wurde durch „{replacement}“ ersetzt. Mit Strg+Z lässt es sich zurücknehmen.',
    '"{word}" was replaced by "{replacement}". Ctrl+Z takes it back.',
  ],
});
