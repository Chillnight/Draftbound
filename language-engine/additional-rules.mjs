import { tokenizeWords, isWordKnown } from './lexicons.mjs';
import { KB_RULE_DEFINITIONS, runKbRules } from './kb-rules.mjs';
import { VALENCY_RULE_DEFINITIONS, runValencyRules } from './valency-rules.mjs';
import { speltkontextPlan } from './speller-kontext.mjs';
import { kuerzelBasis } from './orthos/gl7c-regeln.mjs';
const profiles = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
// Rules of this module above version 1: the verdict, the level or the place of a finding changed (one line per rule).
const RULE_VERSIONS = Object.freeze({
  'DB-DE-DIALOG-0001': 2, // a quotation that follows a word directly is no speech with a reporting clause
  'DB-DE-DIALOG-0003': 3, // a hint without a verb of saying in the lead-in; the lead-in starts behind a number or an abbreviation that ends a sentence
  'DB-DE-COMMA-0007': 2, // the branch dessen, deren, welch- is a named part the core can lead
  'DB-DE-COMMA-0008': 2, // the announced group without any comma is free
  'DB-DE-COMMA-0009': 2, // the noun frame is a named part; a demonstrative inside a group that um, ohne, statt … opens
  'DB-DE-GRAMMAR-0017': 2, // a directional phrase elsewhere in the clause or a particle at its end; werfen and schieben left the verbs (F9-DE)
  'DB-DE-ORTHO-0017': 2, // a hint after "um" with an hour
  'DB-DE-ORTHO-0018': 2, // a hint after a determiner form
  'DB-DE-ORTHO-0020': 2, // "zu gemacht" left the list
  'DB-DE-ORTHO-0021': 2, // a hint without an article word
  'DB-TYPO-0012': 2, // «…» is no finding in de-DE and de-AT
});
const definition = (id, category, description, explanation, extra = {}) => ({
  id,
  version: RULE_VERSIONS[id] ?? 1,
  language: 'all',
  category,
  severity: 'suggestion',
  profiles,
  description,
  explanation,
  source: 'Draftbound fiction/style heuristic',
  documentationId: id,
  autoFixSafety: 'NO_AUTOFIX',
  ...extra,
});
// Stilwörter (DB-FICTION-0004): ein Treffer erst ab fünf Vorkommen innerhalb von 80 Wörtern; alle übrigen Inhaltswörter
// mit mindestens sieben Buchstaben ab vier. Funktionswörter wie „und“, „der“, „er“ zählen nicht. Die Liste steht auch
// im Regeltext (Metadaten) und wird dort aus dieser Konstante erzeugt, damit Code und Beschreibung übereinstimmen.
const STYLE_WORDS = {
  de: new Set([
    'aber',
    'doch',
    'dann',
    'noch',
    'schon',
    'eben',
    'halt',
    'nur',
    'sehr',
    'ganz',
    'fast',
    'etwa',
    'wohl',
    'gerade',
    'einfach',
    'ziemlich',
    'sofort',
    'total',
    'echt',
    'genau',
    'plötzlich',
    'eigentlich',
    'irgendwie',
    'wirklich',
    'natürlich',
    'sicherlich',
    'vielleicht',
    'tatsächlich',
  ]),
  en: new Set(['but', 'then', 'just', 'very', 'really', 'still', 'only', 'quite']),
};
export const ADDITIONAL_RULES = [
  definition(
    'DB-FICTION-0004',
    'FICTION_STYLE',
    'Häufige Wortwiederholung',
    `Ein Inhaltswort mit mindestens sieben Buchstaben steht mindestens viermal innerhalb von 80 Wörtern. Ein Stilwort aus der Liste (${[...STYLE_WORDS.de].join(', ')}) steht mindestens fünfmal innerhalb von 80 Wörtern. Ein Hinweis je Häufung mit der Anzahl. Absichtliche Motive bleiben zulässig.`,
    { checkScope: 'review' }
  ),
  definition(
    'DB-FICTION-0005',
    'FICTION_STYLE',
    'Viele sehr kurze Sätze',
    'Eine längere Folge sehr kurzer Erzählsätze. Kurze Dialogwechsel und einzelne literarische Fragmente werden ausgelassen.'
  ),
  definition(
    'DB-FICTION-0006',
    'FICTION_STYLE',
    'Wiederholte Dialogbegleiter',
    'Mindestens vier aufeinanderfolgende Dialogbegleiter verwenden dasselbe Verb. Jeder andere erkannte Dialogbegleiter, etwa „erwiderte“ oder „antwortete“, unterbricht die Folge. Ein Hinweis je Folge mit der Anzahl. Keine Empfehlung, ein natürliches „sagte“ überall zu ersetzen.',
    { checkScope: 'review' }
  ),
  definition(
    'DB-STYLE-0007',
    'STYLE',
    'Häufung möglicher Füllwörter',
    'Mehrere mögliche Füllwörter in engem Abstand. Die Wörter sind sprachlich korrekt und können zur Erzählstimme gehören.'
  ),
  definition(
    'DB-FICTION-0008',
    'FICTION_STYLE',
    'Wiederholte Wortgruppe',
    'Eine längere Inhaltswortgruppe wiederholt sich mindestens dreimal. Ein Hinweis je Wortgruppe mit der Anzahl. Bewusste Wiederholungen können sinnvoll sein.',
    { checkScope: 'review' }
  ),
  definition(
    'DB-TYPO-0009',
    'CONSISTENCY',
    'Gemischte Anführungszeichen',
    'Gerade und typografische doppelte Anführungszeichen werden im selben Abschnitt verwendet. Zitate oder verschiedene Sprachen können das rechtfertigen.'
  ),
  definition(
    'DB-DE-ORTHO-0010',
    'ORTHOGRAPHY',
    'Schweizer ss-Schreibung',
    '§ 25 E2 erlaubt ss in der Schweiz und Liechtenstein. Draftbound zeigt einen Variantenhinweis; die Regel behauptet kein amtliches Verbot von ß. Deklarierte Namen und Wörter bleiben ausgenommen.',
    {
      language: 'de-CH',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Schweizer Prüfprofil; Referenz: Amtliches Regelwerk 2024, § 25 E2',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
    }
  ),
  definition(
    'DB-DE-ORTHO-0011',
    'ORTHOGRAPHY',
    'Heutige Schreibung dass',
    'Die historische Konjunktionsschreibung „daß“ entspricht nicht der heutigen Standardschreibung „dass“. Historische Zitate und bewusste Erzählstimmen können sie dennoch benötigen; deshalb keine automatische Änderung.',
    {
      language: 'de',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024, s-Schreibung und Wörterverzeichnis; kontextabhängiger Hinweis',
      reference: 'https://www.rechtschreibrat.com/regeln-und-woerterverzeichnis/',
    }
  ),
  // W6 (agent GR): narrow, high-precision German checks. See runW6GrammarRules below.
  definition(
    'DB-DE-DIALOG-0001',
    'PUNCTUATION',
    'Satzzeichen bei wörtlicher Rede vor Begleitsatz',
    'Steht ein Begleitsatz wie „sagte er“ nach dem Redetext, endet die wörtliche Rede mit einem Komma nach dem Anführungszeichen. Der Punkt am Redeende entfällt dann, und nach Frage- oder Ausrufezeichen steht ebenfalls ein Komma. Die Regel meldet nur Redetexte, die mit einem Anführungszeichen beginnen und enden, und Begleitsätze mit einem Sprechverb.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 79 E1 (2), (4), (5) (Komma nach dem schließenden Anführungszeichen vor dem nachgestellten Begleitsatz; Punkt entfällt); Draftbound dialogue heuristic',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
      profiles: ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'],
    }
  ),
  definition(
    'DB-DE-ORTHO-0012',
    'ORTHOGRAPHY',
    'seid oder seit mit Zeitangabe',
    'Vor einer Zeitangabe mit Dativ-Plural (zum Beispiel „seit Jahren“, „seit langem“) steht „seit“. „seid“ ist die Form des Verbs „sein“ und passt dort nicht. Verbformen wie „Ihr seid gestern gekommen“ bleiben unberührt.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024, Wörterverzeichnis (seid/seit); Draftbound high-precision heuristic',
      reference: 'https://www.rechtschreibrat.com/regeln-und-woerterverzeichnis/',
    }
  ),
  definition(
    'DB-DE-ORTHO-0013',
    'ORTHOGRAPHY',
    'wider oder wieder in klaren Verbindungen',
    '„wider“ bedeutet „gegen“; „wieder“ bedeutet „erneut“. Die Regel meldet nur feste Verbindungen wie „wider Erwarten“, „wider besseres Wissen“ und „wider“ vor Adverbien wie „da“ oder „hier“, bei denen „wieder“ gemeint ist.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024, Wörterverzeichnis (wider/wieder); Draftbound high-precision heuristic',
      reference: 'https://www.rechtschreibrat.com/regeln-und-woerterverzeichnis/',
    }
  ),
  definition(
    'DB-DE-ORTHO-0014',
    'ORTHOGRAPHY',
    'Tageszeit als Substantiv großschreiben',
    'Nach „heute“, „gestern“, „morgen“ oder „übermorgen“ ist „Abend“, „Nacht“ oder „Mittag“ ein Substantiv und wird großgeschrieben („heute Abend“, „gestern Nacht“).',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 55 (6) (Tageszeiten nach gestern, heute u. a.); Draftbound high-precision heuristic',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
    }
  ),
  definition(
    'DB-DE-ORTHO-0015',
    'ORTHOGRAPHY',
    'Apostroph bei deutschem s-Plural',
    'Bei Substantiven mit deutschem s-Plural wie „Auto“, „Foto“ oder „Kino“ steht kein Apostroph. Der Plural lautet „Autos“, „Fotos“, „Kinos“. Die Liste ist bewusst eng gehalten.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 80 (Apostroph; ein s-Plural ist dort nicht als Apostrophfall genannt); Draftbound high-precision list heuristic',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
    }
  ),
  definition(
    'DB-DE-GRAMMAR-0016',
    'GRAMMAR',
    'Schwaches Maskulinum in obliquer Form',
    'Maskulina wie „der Student“ oder „der Herr“ nehmen außer im Nominativ Singular die Endung -en oder -n an („den Studenten“, „dem Herrn“). Die Regel meldet nur feste Artikel- und Nomenkombinationen aus einer engen Liste.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Draftbound limited list heuristic (kein Paragraf des Amtlichen Regelwerks 2024 zur Flexion schwacher Maskulina gefunden)',
    }
  ),
  definition(
    'DB-TYPO-0010',
    'TYPOGRAPHY',
    'Auslassungspunkte ohne Leerzeichen',
    'Auslassungspunkte, die direkt an ein Wort anschließen und vor einem weiteren Wort stehen („Wort...Wort“), werden im Fließtext mit Leerzeichen gesetzt. Die Schreibung ist eine Typografie-Konvention und bleibt zu prüfen.',
    {
      language: 'de',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Draftbound typography convention',
    }
  ),
  definition(
    'DB-TYPO-0011',
    'TYPOGRAPHY',
    'Bindestrich statt Gedankenstrich',
    'Ein Gedankenstrich wird als Gedankenstrich (–) gesetzt, nicht als Bindestrich (-). Die Regel meldet nur Leerzeichen-Bindestrich-Leerzeichen zwischen Wörtern oder Satzzeichen und Wörtern.',
    {
      language: 'de',
      severity: 'info',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 § 77 (Gedankenstrich); Draftbound typography convention',
    }
  ),
  definition(
    'DB-TYPO-0016',
    'TYPOGRAPHY',
    'Drei Punkte statt Auslassungszeichen',
    'Typografische Vereinheitlichung (optional): Drei aufeinanderfolgende Punkte („...“) sind normgerecht; das Auslassungszeichen „…“ ist nur eine Vereinheitlichung. Die Option betrifft nur das Zeichen und ist kein Fehler; Leerzeichen an Auslassungen (Sprechpause „Es… schmeckt“) werden nicht gemeldet.',
    {
      language: 'de',
      severity: 'info',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Typografische Konvention (Auslassungszeichen); W7 Paket 6a (Beurteilung)',
    }
  ),
  definition(
    'DB-DE-ORTHO-0027',
    'ORTHOGRAPHY',
    'Getrennt geschriebenes Kompositum aus zwei Substantiven',
    'Zwei unmittelbar aufeinanderfolgende Substantive (beide groß geschrieben) ergeben eine zusammengeschriebene Zusammensetzung, die der Speller als gültiges Wort annimmt (Nebel Schleier → Nebelschleier). Namen, Titel, Anredewörter und Funktionswörter sind ausgenommen. Die Option betrifft nur die Schreibung. Ein gültiges Kompositum allein beweist nicht, dass es im Satz gemeint ist; die Entscheidung bleibt beim Autor.',
    {
      language: 'de',
      severity: 'info',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk (Getrennt- und Zusammenschreibung von Substantiven); W7 Paket 8b (K34, Blindbeurteilung)',
    }
  ),
  definition(
    'DB-DE-ORTHO-0026',
    'ORTHOGRAPHY',
    '„naja“ wird als „na ja“ geschrieben',
    'Die Interjektion wird getrennt geschrieben: „na ja“. Der Hinweis hat keine Entsprechung im Lektorat außer der Schreibung; die Entscheidung bleibt beim Text.',
    {
      language: 'de',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk (Getrennt- und Zusammenschreibung); W7 Paket 6a (Beurteilung)',
    }
  ),
  definition(
    'DB-TYPO-0012',
    'TYPOGRAPHY',
    'Anführungszeichen nicht deutsch',
    'In deutschem Text öffnet man mit unten stehendem Zeichen („) und schließt mit “. Gerade Anführungszeichen und englische “…” werden zum deutschen Paar „…“ vorgeschlagen; »…« im Buchstil und ‚…‘ bleiben zulässig. In der Schweiz gilt «…». Die Regel meldet jedes Paar einzeln und prüft Absätze, nicht Zeichen allein.',
    {
      language: 'de',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Typografische Konvention (deutsche und schweizerische Anführungszeichen); Draftbound heuristic',
    }
  ),
  definition(
    'DB-DE-DIALOG-0002',
    'PUNCTUATION',
    'Doppelpunkt vor wörtlicher Rede',
    'Steht ein Begleitsatz mit einem Verb des Sagens unmittelbar vor einem öffnenden Anführungszeichen, gehört vor die wörtliche Rede ein Doppelpunkt: „Er sagte: „Ich gehe.““. Titel und einzelne Begriffe werden nicht gemeldet.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 79 E1 (1) (Doppelpunkt vor der angeführten Einheit), § 75 E2–E3; Draftbound dialogue heuristic',
    }
  ),
  definition(
    'DB-DE-DIALOG-0003',
    'PUNCTUATION',
    'Schlusspunkt in der wörtlichen Rede',
    'Nach einer Einleitung mit Doppelpunkt steht der Schlusspunkt des Satzes innerhalb des schließenden Anführungszeichens: „Ich gehe nach Hause.“ statt „Ich gehe nach Hause“. Titel und Begriffe in Anführungszeichen sind davon ausgenommen.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 79 E1 (Satzzeichen der angeführten Einheit stehen vor dem schließenden Anführungszeichen), § 67 E3; Draftbound dialogue heuristic',
    }
  ),
  // W6 GR2 (agent GR2): narrow German rules for gaps that LanguageTool and Draftbound did not cover. See runW6Gr2Rules.
  definition(
    'DB-DE-COMMA-0007',
    'PUNCTUATION',
    'Komma vor Relativsatz',
    'Ein Relativsatz wird vor seinem Relativpronomen durch ein Komma abgetrennt. Die Regel meldet nur eindeutige Fälle: „dessen“, „deren“, „denen“ oder „welche“ direkt nach einem Substantiv, sowie „der“, „die“, „das“, „den“ oder „dem“ nach einem Substantiv, wenn danach ein Personalpronomen (etwa „er“, „sie“, „ich“) oder eine Verschmelzung wie „am“ oder „im“ steht. Im Fließtext wird das Komma auch im Profil FICTION gemeldet, weil es nicht optional ist.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 73 E1 (finite Nebensätze mit einleitendem Ausdruck, Relativsätze); Draftbound narrow pattern rule',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
    }
  ),
  definition(
    'DB-DE-GRAMMAR-0017',
    'GRAMMAR',
    'Akkusativ bei Wechselpräposition mit Richtung',
    'Verben des Stellens oder Legens nennen ein Ziel. Dann steht die Wechselpräposition („auf“, „in“, „an“ …) mit Akkusativ: „Sie legte das Buch auf den Tisch.“ Die Regel meldet nur Verbindungen mit einem festen Verb, einem Artikel im Dativ Singular und einem Substantiv aus einer engen Liste konkreter Gegenstände.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Draftbound narrow list rule (Kasus bei Wechselpräpositionen ist nicht Gegenstand des Amtlichen Regelwerks 2024; kein Paragraf gefunden)',
    }
  ),
  definition(
    'DB-DE-GRAMMAR-0018',
    'GRAMMAR',
    'Dativ bei Wechselpräposition mit Ort',
    'Verben des Liegens, Stehens oder Sitzens nennen einen Ort. Dann steht die Wechselpräposition mit Dativ: „Die Vase steht auf dem Tisch.“ Die Regel meldet nur Verbindungen mit einem festen Verb, einem Artikel im Akkusativ Singular und einem Substantiv aus einer engen Liste konkreter Gegenstände.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Draftbound narrow list rule (Kasus bei Wechselpräpositionen ist nicht Gegenstand des Amtlichen Regelwerks 2024; kein Paragraf gefunden)',
    }
  ),
  definition(
    'DB-DE-ORTHO-0016',
    'ORTHOGRAPHY',
    'tot oder Tod',
    '„tot“ ist das Adjektiv nach „sein“, „werden“ oder „bleiben“ („Er war tot.“). „Tod“ ist das großgeschriebene Substantiv nach Artikel oder Präposition („in den Tod“, „der Tod“). Die Regel meldet nur eindeutige Verbindungen; „tod“ in Kleinschreibung ist nie richtig.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 (Groß- und Kleinschreibung, Substantivierung); Draftbound narrow pattern rule',
    }
  ),
  definition(
    'DB-DE-ORTHO-0017',
    'ORTHOGRAPHY',
    'Zahlwort mit tausend oder hundert zusammenschreiben',
    'Zahlwörter mit „tausend“ oder „hundert“ werden zusammengeschrieben: „zweitausend“, „siebentausend“, „hunderttausend“, „zweihundert“. Die Regel meldet nur kleingeschriebene Zahlwörter aus einer engen Liste.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 (Zusammen- und Getrenntschreibung von Zahlwörtern); Draftbound narrow list rule',
    }
  ),
  definition(
    'DB-DE-ORTHO-0018',
    'ORTHOGRAPHY',
    'Mal großschreiben nach Ordinalzahl',
    'Nach „das erste“, „das letzte“, „jedes“, „dieses“ und ähnlichen Wörtern ist „Mal“ ein Substantiv und wird großgeschrieben: „das erste Mal“, „zum 3. Mal“. Die Regel meldet nur diese festen Verbindungen.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 (Groß- und Kleinschreibung, Substantivierung); Draftbound narrow list rule',
    }
  ),
  definition(
    'DB-DE-ORTHO-0019',
    'ORTHOGRAPHY',
    'Uhr großschreiben nach Zeitangabe',
    '„Uhr“ ist ein Substantiv und wird großgeschrieben: „um 8 Uhr“, „um acht Uhr“. Die Regel meldet die Kleinschreibung nur nach einer Zahl, einem Zahlwort oder einem Artikel.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 (Groß- und Kleinschreibung); Draftbound narrow list rule',
    }
  ),
  definition(
    'DB-DE-ORTHO-0020',
    'ORTHOGRAPHY',
    'Feste Getrennt- und Zusammenschreibung aus einer Liste',
    'Eine kleine Liste häufiger Fehler: „irgendetwas“ (nicht „irgend etwas“), „vor allem“ (nicht „vorallem“), „zu Hause“ und „nach Hause“ (großes H), „gegenüber“ vor einem Artikel, „zurückkommen“, „aufbrechen“, „aufgemacht“ und ähnliche Verbindungen mit Verbzusatz. Verbindungen, die beide Schreibungen zulassen (etwa „kennenlernen“ und „kennen lernen“), bleiben unberührt.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 (Getrennt- und Zusammenschreibung); Draftbound closed list rule',
    }
  ),
  definition(
    'DB-DE-ORTHO-0021',
    'ORTHOGRAPHY',
    'Bindestrich oder Zusammenschreibung bei -jährig und ähnlichen Bildungen',
    'Vor „-jährig“, „-tägig“, „-stündig“, „-monatig“, „-wöchig“ und „-teilig“ steht bei Ziffern ein Bindestrich („12-jährig“). Bei ausgeschriebenen Zahlwörtern werden die Teile zusammengeschrieben („zweijährig“, „dreiteilig“).',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 36 (1.2) und § 40 (3) (Wörterverzeichnis: achtjährig / 8-jährig); Draftbound narrow pattern rule',
    }
  ),
  definition(
    'DB-TYPO-0013',
    'TYPOGRAPHY',
    'Abstand bei Zahl, Einheit und Datum',
    'Zwischen einer Zahl und einer Maßeinheit steht ein Leerzeichen („20 min“, „3,50 €“). Nach einer Tageszahl steht ein Punkt und ein Leerzeichen vor dem Monatsnamen („5. Mai“), und nach einer Ordinalzahl steht ein Leerzeichen vor dem Wort („2. Weltkrieg“). Die Regel meldet nur diese festen Muster.',
    {
      language: 'de',
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Amtliches Regelwerk 2024 (Zahlen, Einheiten, Datum); Draftbound typography convention',
    }
  ),
  // W6 GR3 (agent GR3): obligatory comma around a participle or adjective group announced or resumed by a demonstrative. See runW6Gr3Rules.
  definition(
    'DB-DE-COMMA-0008',
    'PUNCTUATION',
    'Komma bei angekündigter oder wieder aufgenommener Partizipgruppe',
    'Wird eine Partizip- oder Adjektivgruppe durch ein hinweisendes Wort angekündigt („So, vom Lärm geweckt, ging sie …“) oder wieder aufgenommen („Vom Lärm geweckt, so ging sie …“), steht ein Komma. Die Regel meldet nur Sätze, die mit einer solchen Gruppe beginnen und danach direkt ein hinweisendes Wort wie „so“, „damit“, „dadurch“ oder „das“ mit einem Verb haben. Optionale Kommas nach einer Partizipgruppe ohne hinweisendes Wort bleiben unberührt.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 72 E1 (Herausstellungen und Zusätze mit Verweiswort, Komma links und rechts; die angekündigte Variante mit „so“ ist dort nicht wörtlich belegt); Draftbound narrow pattern rule',
    }
  ),
  // W6 RR (agent RR): extended zu-infinitive group that depends on a listed noun or a demonstrative. See runW6RrRules.
  definition(
    'DB-DE-COMMA-0009',
    'PUNCTUATION',
    'Komma bei erweiterter Infinitivgruppe nach Substantiv oder Verweiswort',
    'Eine erweiterte zu-Infinitivgruppe, also eine mit Adverb vor dem „zu“, die von einem Substantiv wie „Plan“, „Absicht“ oder „Versuch“ oder von einem Verweiswort wie „darauf“, „daran“ oder „damit“ abhängt, wird mit Komma abgetrennt. Die Regel meldet nur geschlossene Fälle aus einer Substantivliste, einer Verweiswortliste und einer Adverbliste, und nur Gruppen, die am Satzende oder vor einem Komma enden. Nicht erweiterte zu-Infinitive bleiben unberührt, weil dort das Komma freisteht.',
    {
      language: 'de',
      severity: 'warning',
      autoFixSafety: 'REVIEW_REQUIRED',
      source:
        'Amtliches Regelwerk 2024 § 73 E1 und E2 (erweiterter zu-Infinitiv als infiniter Nebensatz; nicht erweiterte Gruppen freigestellt); Draftbound high-precision heuristic (Substantiv- und Verweiswortliste)',
      reference: 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf',
    }
  ),
  // Host-supplied (agent N1, W6): findings come from the project-wide check in name-consistency.mjs through
  // input.consistencyIssues. No text-only detector emits this id, so runAdditionalRules never reports it.
  definition(
    'DB-NAME-0001',
    'CONSISTENCY',
    'Name uneinheitlich geschrieben',
    'Ein Name kommt im Projekt in mehreren ähnlichen Schreibweisen vor. Der Hinweis ist eine Prüfhilfe: Das Projekt entscheidet, welche Schreibweise gilt. Der Text wird nicht automatisch geändert.',
    {
      hostSupplied: true,
      severity: 'suggestion',
      autoFixSafety: 'REVIEW_REQUIRED',
      source: 'Draftbound project-wide name consistency (agent N1, name-consistency.mjs)',
    }
  ),
  // W6 GR5 (agent GR5, KB gaps): definitions for the rules in kb-rules.mjs (runKbRules).
  ...KB_RULE_DEFINITIONS,
  // W6 VR (agent VR, valency lexicon): definitions for the rules in valency-rules.mjs (runValencyRules).
  ...VALENCY_RULE_DEFINITIONS,
];
// A branch of a rule that is less certain than the rule reports its finding as a hint; the metadata of the rule keep the level of the rule.
const AS_HINT = Object.freeze({ severity: 'suggestion' });
const fill = {
  de: new Set(['eigentlich', 'irgendwie', 'sozusagen', 'gewissermaßen', 'quasi', 'wirklich', 'halt']),
  en: new Set(['really', 'actually', 'somehow', 'basically', 'just']),
};
// W7 Paket 6a (Beurteilung, LT-Auslassungspunkte „drei Punkte statt …“ und LT-Schreibung „naja“): Hinweise, die der Orthos-Pfad bisher nicht
// hatte. Drei Punkte: nur das Zeichen wird vorgeschlagen; die Leerzeichenregel (G37) bleibt aus.
function runP6aTypografie(text, { add, enabled }) {
  if (enabled('DB-TYPO-0016')) {
    // Stellen „Wort...Wort“ meldet DB-TYPO-0010 (Leerzeichen); dieselbe Spanne bleibt dort allein, damit die Befunde nicht zusammenfallen.
    const spacing = new Set([...text.matchAll(W6_ELLIPSIS_RX)].map((m) => m.index));
    for (const m of text.matchAll(/(?<![.…])\.\.\.(?!\.)/gu)) {
      if (spacing.has(m.index)) continue;
      add(
        'DB-TYPO-0016',
        m.index,
        m.index + 3,
        'Typografische Vereinheitlichung (optional): Drei Punkte sind zulässig; das Auslassungszeichen „…“ ist die Empfehlung.',
        ['…'],
        0.8
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0026')) {
    for (const m of text.matchAll(/(?<![\p{L}\p{M}])naja(?![\p{L}\p{M}])/giu)) {
      const wort = m[0],
        ersatz = wort[0] === 'N' ? 'Na ja' : 'na ja';
      add(
        'DB-DE-ORTHO-0026',
        m.index,
        m.index + wort.length,
        'Die Interjektion wird „na ja“ geschrieben.',
        [ersatz],
        0.8
      );
    }
  }
}
/**
 * endsSentenceBehindDottedToken (F4, optional): (stopIndex) => boolean, the sentence cut of the syntax checker for a full stop behind a number
 * or an abbreviation (german-syntax.mjs, dottedSentenceEnds). Without it such a stop is read as before: no sentence end.
 */
export function runAdditionalRules(
  text,
  {
    language,
    profile,
    settings = {},
    lexicon,
    allowedRules,
    endsSentenceBehindDottedToken = null,
    speechSpans = null,
  } = {}
) {
  const issues = [],
    enabled = (id) => !settings.disabledRules?.includes(id) && (!allowedRules || allowedRules.has(id)),
    german = language?.startsWith('de'),
    styleOnly = settings.checkScope === 'style';
  const sharpS = /[ßẞ]/u.test(text);
  const orthographyNeeded =
    sharpS && ((language === 'de-CH' && enabled('DB-DE-ORTHO-0010')) || (german && enabled('DB-DE-ORTHO-0011')));
  const foldedNeeded =
    (settings.styleChecks !== false &&
      (enabled('DB-STYLE-0007') ||
        (settings.fictionChecks !== false && (enabled('DB-FICTION-0004') || enabled('DB-FICTION-0008'))))) ||
    (sharpS && german && enabled('DB-DE-ORTHO-0011'));
  const tokens = orthographyNeeded || foldedNeeded ? tokenizeWords(text) : [],
    words = foldedNeeded ? tokens.map((token) => ({ ...token, key: token.word.toLocaleLowerCase(language) })) : [];
  // severity (optional): the level of this one finding where it differs from the level of its rule (AS_HINT).
  // part (optional): the named part of the rule that made the finding (rulePart on the raw finding). The engine needs it where the Orthos core
  // leads the part and checked only a part of the text (orthos-grammar/responsibility.mjs, withoutLedWhereChecked).
  const add = (id, start, end, message, replacements = [], confidence = 0.55, { severity, part } = {}) => {
    if (!enabled(id)) return;
    const rule = ADDITIONAL_RULES.find((rule) => rule.id === id);
    issues.push({
      ...rule,
      ruleId: id,
      startOffset: start,
      endOffset: end,
      message,
      shortMessage: rule.description,
      replacements,
      confidence,
      ...(severity ? { severity } : {}),
      ...(part ? { rulePart: part } : {}),
    });
  };
  // A named part of a rule that the Orthos core leads in this check (orthos-grammar/responsibility.mjs, set by the engine): the part does not run.
  const coreLeads = (part) => Array.isArray(settings.coreLedParts) && settings.coreLedParts.includes(part);
  if (language === 'de-CH' && enabled('DB-DE-ORTHO-0010'))
    for (const token of tokens) {
      if (!/[ßẞ]/u.test(token.word) || (lexicon && isWordKnown(token.word, lexicon, language))) continue;
      add(
        'DB-DE-ORTHO-0010',
        token.startOffset,
        token.endOffset,
        'Für das Schweizer Prüfprofil ist möglicherweise ss statt ß passend.',
        [token.word.replace(/[ßẞ]/gu, token.word === token.word.toLocaleUpperCase(language) ? 'SS' : 'ss')],
        0.95
      );
    }
  if (german && enabled('DB-DE-ORTHO-0011'))
    for (const token of words) {
      if (token.key !== 'daß' || (lexicon && isWordKnown(token.word, lexicon, language))) continue;
      const replacement = token.word === 'DAẞ' ? 'DASS' : token.word[0] === 'D' ? 'Dass' : 'dass';
      add(
        'DB-DE-ORTHO-0011',
        token.startOffset,
        token.endOffset,
        'Die heutige Standardschreibung der Konjunktion ist „dass“. Historische Zitate können eine Ausnahme sein.',
        [replacement],
        0.99
      );
    }
  // Round 3 precedence: DB-TYPO-0012 reports the non-German quotation marks; DB-TYPO-0009 (mixed quotes) then stays silent.
  let w6Quotes = 0;
  if (german && !styleOnly) {
    runW6GrammarRules(text, { add, enabled, settings });
    w6Quotes = runW6QuoteRule(text, { language, add, enabled });
    runW6SpeechColonRule(text, { add, enabled });
    runW6SpeechPeriodRule(text, { add, enabled, endsSentenceBehindDottedToken });
    runW6Gr2Rules(text, { add, enabled, coreLeads });
    runW6Gr3Rules(text, { add, enabled });
    runW6RrRules(text, { add, enabled, coreLeads });
    runP6aTypografie(text, { add, enabled });
    const kernAktiv = (id) =>
      Array.isArray(settings.orthosKernRegeln) &&
      settings.orthosKernRegeln.includes(id) &&
      !settings.disabledRules?.includes(id);
    runKbRules(text, { add, enabled, language, profile, kernAktiv, speechSpans });
    runValencyRules(text, { add, enabled, language, profile, kernAktiv, speechSpans });
  }
  if (settings.styleChecks === false) return issues;
  if (enabled('DB-STYLE-0007')) {
    const candidates = words.filter((token) => fill[german ? 'de' : 'en'].has(token.key));
    for (let index = 3; index < candidates.length; index++) {
      if (candidates[index].startOffset - candidates[index - 3].startOffset < 400) {
        const token = candidates[index];
        add(
          'DB-STYLE-0007',
          token.startOffset,
          token.endOffset,
          'Mehrere mögliche Füllwörter stehen dicht beieinander. Prüfe die beabsichtigte Erzählstimme.'
        );
        break;
      }
    }
  }
  if (enabled('DB-TYPO-0009') && !w6Quotes) {
    const straight = /"[^"\n]{2,120}"/u.exec(text),
      curved = /[„“«][^„“”«»\n]{2,120}[“”»]/u.exec(text);
    if (straight && curved)
      add(
        'DB-TYPO-0009',
        straight.index,
        straight.index + straight[0].length,
        'Gerade und typografische Anführungszeichen werden gemischt. Prüfe, ob das beabsichtigt ist.'
      );
  }
  if (settings.fictionChecks === false) return issues;
  if (enabled('DB-FICTION-0004')) {
    // W6-Nacharbeit R5: one finding per cluster. A cluster opens when the word reaches its threshold within 80 words and
    // grows while the next occurrence follows within 80 words of the previous one; the finding marks the first occurrence
    // and names the count and the span in words.
    const style = STYLE_WORDS[german ? 'de' : 'en'],
      positions = new Map();
    for (let index = 0; index < words.length; index++) {
      const token = words[index];
      if (token.key.length < 7 && !style.has(token.key)) continue;
      if (!positions.has(token.key)) positions.set(token.key, []);
      positions.get(token.key).push(index);
    }
    const clusters = [];
    for (const [key, list] of positions) {
      const need = style.has(key) ? 5 : 4;
      let i = 0;
      while (i < list.length) {
        let j = i;
        while (j + 1 < list.length && list[j + 1] - list[j] < 80) j++; // a chain of occurrences, gaps below 80 words
        let start = -1;
        for (let a = i, b = i; b <= j; b++) {
          while (list[b] - list[a] >= 80) a++;
          if (b - a + 1 >= need) {
            start = a;
            break;
          }
        } // the first window with enough occurrences
        if (start >= 0) clusters.push({ first: list[start], count: j - start + 1, span: list[j] - list[start] + 1 });
        i = j + 1;
      }
    }
    clusters.sort((a, b) => a.first - b.first);
    for (const cluster of clusters) {
      const token = words[cluster.first];
      add(
        'DB-FICTION-0004',
        token.startOffset,
        token.endOffset,
        `„${token.word}“ steht ${cluster.count}-mal innerhalb von ${cluster.span} Wörtern. Ein bewusstes Motiv ist kein Fehler.`
      );
      if (issues.length >= 30) break;
    }
  }
  if (enabled('DB-FICTION-0005')) {
    const sentences = [...text.matchAll(/[^.!?\n]+[.!?]+/gu)];
    let short = [];
    for (const sentence of sentences) {
      if (/[„“”«»"]/u.test(sentence[0]) || tokenizeWords(sentence[0]).length > 3) {
        short = [];
        continue;
      }
      short.push(sentence);
      if (short.length === (profile === 'FICTION' ? 6 : 5)) {
        const item = short.at(-1);
        add(
          'DB-FICTION-0005',
          item.index,
          item.index + item[0].length,
          'Viele sehr kurze Erzählsätze folgen aufeinander. Rhythmus und Absicht entscheiden.'
        );
        short = [];
      }
    }
  }
  if (enabled('DB-FICTION-0006')) {
    // Every recognized speech tag (W6_SPEECH_TAGS, e.g. erwiderte, antwortete) ends a run of a different verb, so a run never spans another tag.
    const tags = [
      ...text.matchAll(
        german
          ? new RegExp(`[“”»"]\\s*,?\\s*(${W6_SPEECH_TAGS})(?![\\p{L}\\p{M}])`, 'giu')
          : /[”"]\s*,?\s*(said|asked|whispered|shouted|replied|answered|muttered|murmured|added)\b/giu
      ),
    ];
    let sequence = [];
    // W6-Nacharbeit R5: one finding per run of the same verb (at its first tag), with the count.
    const report = (run) => {
      if (run.length < 4) return;
      const first = run[0],
        start = first.index + first[0].lastIndexOf(first[1]);
      add(
        'DB-FICTION-0006',
        start,
        start + first[1].length,
        `${run.length}-mal hintereinander „${first[1].toLowerCase()}“ als Dialogbegleiter. „Sagte“ darf bewusst unauffällig bleiben.`
      );
    };
    for (const tag of tags) {
      if (sequence.length && sequence.at(-1)[1].toLowerCase() !== tag[1].toLowerCase()) {
        report(sequence);
        sequence = [];
      }
      sequence.push(tag);
    }
    report(sequence);
  }
  if (enabled('DB-FICTION-0008')) {
    // W6-Nacharbeit R5: count every occurrence first; one finding per phrase with three or more, at its first occurrence.
    const phrases = new Map();
    for (let index = 0; index + 2 < words.length; index++) {
      const span = words.slice(index, index + 3);
      if (
        !span.some((token) => token.key.length >= 7) ||
        span[2].endOffset - span[0].startOffset > 90 ||
        /[.!?\n]/u.test(text.slice(span[0].startOffset, span[2].endOffset))
      )
        continue;
      const key = span.map((token) => token.key).join(' '),
        seen = phrases.get(key);
      if (seen) seen.count++;
      else phrases.set(key, { count: 1, span });
    }
    for (const { count, span } of phrases.values()) {
      if (count < 3) continue;
      add(
        'DB-FICTION-0008',
        span[0].startOffset,
        span[2].endOffset,
        `Die Wortgruppe „${text.slice(span[0].startOffset, span[2].endOffset)}“ kommt ${count}-mal vor. Prüfe, ob sie als Motiv oder Refrain gewollt ist.`
      );
      if (issues.length >= 40) break;
    }
  }
  return issues;
}

// ---------------------------------------------------------------- W6 (agent GR) high-precision German checks
// Every pattern is narrow on purpose. Known false-positive shapes are excluded in the code, and the precision run
// (reviews/GR/precision-run.mjs) decides whether a rule stays. Offsets are UTF-16.
const W6_SPEECH_TAGS =
  'sagte|fragte|rief|flüsterte|murmelte|antwortete|erwiderte|meinte|erklärte|schrie|raunte|zischte|stammelte|fügte|bemerkte|wiederholte|hauchte|knurrte|seufzte|brummte|befahl|bat|lachte';
const W6_ABBREVIATIONS = new Set([
  'abk',
  'lt',
  'hrsg',
  'usw',
  'etc',
  'bzw',
  'ca',
  'vgl',
  'dr',
  'prof',
  'nr',
  'str',
  'bzgl',
  'evtl',
  'ggf',
  'inkl',
  'bspw',
  'mio',
  'mrd',
  'vs',
  'ff',
  'sog',
  'zb',
  'ua',
]);
const W6_WEAK_MASCULINE = {
  Student: 'Studenten',
  Kollege: 'Kollegen',
  Nachbar: 'Nachbarn',
  Bär: 'Bären',
  Löwe: 'Löwen',
  Mensch: 'Menschen',
  Soldat: 'Soldaten',
  Polizist: 'Polizisten',
  Held: 'Helden',
  Prinz: 'Prinzen',
  Graf: 'Grafen',
  Elefant: 'Elefanten',
  Affe: 'Affen',
  Hase: 'Hasen',
  Riese: 'Riesen',
  Pirat: 'Piraten',
  Kamerad: 'Kameraden',
  Patient: 'Patienten',
  Journalist: 'Journalisten',
  Tourist: 'Touristen',
  Herr: 'Herrn',
  Rabe: 'Raben',
};
const W6_DEPPEN_NOUNS =
  'Auto|Foto|Kino|Video|Handy|Party|Hotel|Taxi|Sofa|Radio|Baby|Oma|Opa|Mama|Papa|Bikini|Kilo|Krimi|Logo|Hobby|Story|Cabrio|Pizza|Disco|Kakao|Bistro|Café|Tablet';
const W6_SPEECH_RX = {
  period: new RegExp(`(\\p{L}[\\p{L}\\p{M}]*)\\.([“”"«])\\s+(${W6_SPEECH_TAGS})(?![\\p{L}\\p{M}])`, 'gu'),
  periodComma: new RegExp(`(\\p{L}[\\p{L}\\p{M}]*)\\.([“”"«]),\\s*(${W6_SPEECH_TAGS})(?![\\p{L}\\p{M}])`, 'gu'),
  markComma: new RegExp(`(\\p{L}[\\p{L}\\p{M}]*)([!?])([“”"«])\\s+(${W6_SPEECH_TAGS})(?![\\p{L}\\p{M}])`, 'gu'),
};
const W6_WEAK_RX = new RegExp(
  `(?<![\\p{L}\\p{M}])(dem|den|des|einem|einen|eines|meinem|meinen|seinem|seinen|ihrem|ihren|unserem|unseren|eurem|euren|jedem|jeden|keinem|keinen)\\s+(${Object.keys(W6_WEAK_MASCULINE).join('|')})(?![\\p{L}\\p{M}\\-])`,
  'gu'
);
const W6_DEPPEN_RX = new RegExp(`(?<![\\p{L}\\p{M}])(${W6_DEPPEN_NOUNS})[’'](s)(?![\\p{L}\\p{M}])`, 'giu');
const W6_SEID_RX =
  /(?<![\p{L}\p{M}-])([Ss])eid(?=\s+(?:(?:(?:zehn|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zwölf|zwanzig|dreißig|vierzig|einige|vielen|mehreren|wenigen)\s+)?(?:Jahren|Monaten|Wochen|Tagen|Stunden|Minuten|Sekunden)|langem)(?![\p{L}\p{M}]))/gu;
const W6_WIDER_LOW_RX =
  /(?<![\p{L}\p{M}])wider(?=\s+(?:da|hier|dort|her|hin|heraus|herein|hinaus|zurück|nach|morgen|heute|gestern|drauf|dabei|weg|oben|unten|drin)(?![\p{L}\p{M}]))/gu;
const W6_WIEDER_FIXED_RX =
  /(?<![\p{L}\p{M}])([Ww])ieder(?=\s+(?:Erwarten|besseres\s+Wissen|besseren\s+Wissens)(?![\p{L}\p{M}]))/gu;
const W6_ABEND_RX =
  /(?<![\p{L}\p{M}])([Hh]eute|[Gg]estern|[Mm]orgen|übermorgen|vorgestern)\s+(abend|nacht|mittag)(?![\p{L}\p{M}])/gu;
const W6_ELLIPSIS_RX = /(?<=\p{L}{3})\.\.\.(?=\p{L})/gu;
const W6_DASH_RX = /(?<=[\p{L}.,!?…“”»«)])( - )(?=[\p{L}„“»«(])/gu;

const W6_SPEECH_BARE_RX = new RegExp(`(\\p{L}[\\p{L}\\p{M}]*)([“”"«])\\s+(${W6_SPEECH_TAGS})(?![\\p{L}\\p{M}])`, 'gu');
// Closing quote check: the opener „ (or ») must be the nearest open quote before the closing character.
function insideDirectSpeech(text, closerIndex) {
  const opener = Math.max(text.lastIndexOf('„', closerIndex), text.lastIndexOf('»', closerIndex));
  if (opener < 0 || closerIndex - opener > 400) return false;
  const closer = Math.max(
    text.lastIndexOf('“', closerIndex - 1),
    text.lastIndexOf('”', closerIndex - 1),
    text.lastIndexOf('"', closerIndex - 1),
    text.lastIndexOf('«', closerIndex - 1)
  );
  if (!(opener > closer)) return false;
  // A guillemet opener inside a German speech is a nested speech only at its own start („»Bravo!«); a quoted term
  // inside the speech („wie er »wir« sagte“) is a mention and stays silent.
  if (text[opener] === '»') {
    const before = text.slice(0, opener);
    if (!(before.trim() === '' || /[.!?:…„]\s*$/u.test(before) || /\n\s*$/u.test(before))) return false;
  }
  return true;
}
// The quotation that closes at closerIndex follows a word directly: it is a part of the running clause ("Wer „Achtung!“ schrie, blieb unklar.",
// "Sein ständiges „Ich habe keine Zeit!“ erklärte nichts."), not a speech with a reporting clause. A speech stands at the start of the text or
// after a punctuation mark ("Er nickte. „Halt!“ rief er.", "…; „Was ist das?“ sagte er.").
function quotationFollowsWord(text, closerIndex) {
  const before = text.slice(0, Math.max(text.lastIndexOf('„', closerIndex), text.lastIndexOf('»', closerIndex)));
  return /[\p{L}\p{M}\p{N}][ \t]*$/u.test(before);
}
function runW6GrammarRules(text, { add, enabled, settings = {} }) {
  if (enabled('DB-DE-DIALOG-0001')) {
    const dialogue = 'Der Punkt am Redeende entfällt vor dem Begleitsatz; das Komma steht nach dem Anführungszeichen.';
    for (const m of text.matchAll(W6_SPEECH_RX.period)) {
      if (W6_ABBREVIATIONS.has(m[1].toLowerCase()) || !insideDirectSpeech(text, m.index + m[1].length + 1)) continue;
      add('DB-DE-DIALOG-0001', m.index, m.index + m[0].length, dialogue, [`${m[1]}${m[2]}, ${m[3]}`], 0.8);
    }
    for (const m of text.matchAll(W6_SPEECH_RX.periodComma)) {
      if (W6_ABBREVIATIONS.has(m[1].toLowerCase()) || !insideDirectSpeech(text, m.index + m[1].length + 1)) continue;
      add('DB-DE-DIALOG-0001', m.index, m.index + m[0].length, dialogue, [`${m[1]}${m[2]}, ${m[3]}`], 0.85);
    }
    // Frage- und Ausrufezeichen am Redeende: nach dem Anführungszeichen steht vor dem Begleitsatz ein Komma
    // („Wer war das?“, fragte Mara.). Round 2 of agent GR: the coordinator's decision, Amtliches Regelwerk 2024 and Duden.
    // Not for a quotation inside the running clause: a quoted exclamation or question can be a part of the sentence ("Dass er „Hilfe!“ rief, …").
    for (const m of text.matchAll(W6_SPEECH_RX.markComma)) {
      const closerIndex = m.index + m[1].length + 1;
      if (!insideDirectSpeech(text, closerIndex) || quotationFollowsWord(text, closerIndex)) continue;
      add(
        'DB-DE-DIALOG-0001',
        m.index,
        m.index + m[0].length,
        'Nach dem Frage- oder Ausrufezeichen der wörtlichen Rede steht vor dem Begleitsatz ein Komma.',
        [`${m[1]}${m[2]}${m[3]}, ${m[4]}`],
        0.8
      );
    }
  }
  if (enabled('DB-DE-DIALOG-0001')) {
    // Speech without any closing punctuation: „Komm her“ sagte sie. Only for a speech that starts a sentence,
    // so a quoted term followed by a verb („Das Wort „Abendrot“ sagte ihr nichts“) stays silent.
    for (const m of text.matchAll(W6_SPEECH_BARE_RX)) {
      const closerIndex = m.index + m[1].length;
      if (!insideDirectSpeech(text, closerIndex)) continue;
      const before = text.slice(0, Math.max(text.lastIndexOf('„', closerIndex), text.lastIndexOf('»', closerIndex)));
      if (!(before.trim() === '' || /[.!?:…]\s*$/u.test(before) || /\n\s*$/u.test(before))) continue;
      add(
        'DB-DE-DIALOG-0001',
        m.index,
        m.index + m[0].length,
        'Nach dem Anführungszeichen der wörtlichen Rede steht vor dem Begleitsatz ein Komma.',
        [`${m[1]}${m[2]}, ${m[3]}`],
        0.75
      );
    }
  }
  // P9 (T-007): Mit dem Orthos-Grammatikkern (settings.orthosGrammar) meldet OG-DE-KONTEXT-0004 seid + Zeitangabe allein. Diese
  // Heuristik greift nur ohne Kern (Korpus-Lauf, Ersatzbetrieb), damit an keiner Stelle zwei Befunde entstehen.
  if (enabled('DB-DE-ORTHO-0012') && !settings.orthosGrammar) {
    for (const m of text.matchAll(W6_SEID_RX))
      add(
        'DB-DE-ORTHO-0012',
        m.index,
        m.index + m[0].length,
        'Vor dieser Zeitangabe steht „seit“ statt „seid“.',
        [m[1] === 'S' ? 'Seit' : 'seit'],
        0.85
      );
  }
  if (enabled('DB-DE-ORTHO-0013')) {
    for (const m of text.matchAll(W6_WIDER_LOW_RX))
      add(
        'DB-DE-ORTHO-0013',
        m.index,
        m.index + m[0].length,
        'In dieser Verbindung ist „wieder“ (erneut) gemeint, nicht „wider“ (gegen).',
        ['wieder'],
        0.85
      );
    for (const m of text.matchAll(W6_WIEDER_FIXED_RX))
      add(
        'DB-DE-ORTHO-0013',
        m.index,
        m.index + m[0].length,
        'Die feste Wendung lautet „wider“ (gegen): „wider Erwarten“, „wider besseres Wissen“.',
        [m[1] === 'W' ? 'Wider' : 'wider'],
        0.9
      );
  }
  if (enabled('DB-DE-ORTHO-0014')) {
    const nouns = { abend: 'Abend', nacht: 'Nacht', mittag: 'Mittag' };
    for (const m of text.matchAll(W6_ABEND_RX))
      add(
        'DB-DE-ORTHO-0014',
        m.index + m[0].indexOf(m[2]),
        m.index + m[0].length,
        `„${nouns[m[2]]}“ ist nach „${m[1]}“ ein Substantiv und wird großgeschrieben.`,
        [nouns[m[2]]],
        0.85
      );
  }
  if (enabled('DB-DE-ORTHO-0015')) {
    for (const m of text.matchAll(W6_DEPPEN_RX))
      add(
        'DB-DE-ORTHO-0015',
        m.index,
        m.index + m[0].length,
        'Im deutschen Plural steht bei diesem Wort kein Apostroph.',
        [`${m[1]}${m[2]}`],
        0.9
      );
  }
  if (enabled('DB-DE-GRAMMAR-0016')) {
    for (const m of text.matchAll(W6_WEAK_RX)) {
      const plural = W6_WEAK_MASCULINE[m[2]];
      add(
        'DB-DE-GRAMMAR-0016',
        m.index + m[0].length - m[2].length,
        m.index + m[0].length,
        `Bei „${m[2]}“ lautet die Form „${plural}“ (schwaches Maskulinum).`,
        [plural],
        0.9
      );
    }
  }
  if (enabled('DB-TYPO-0010')) {
    for (const m of text.matchAll(W6_ELLIPSIS_RX))
      add(
        'DB-TYPO-0010',
        m.index,
        m.index + m[0].length,
        'Auslassungspunkte schließen hier ohne Leerzeichen an ein Wort an. Prüfe die gewünschte Typografie.',
        [' … '],
        0.6
      );
  }
  if (enabled('DB-TYPO-0011')) {
    for (const m of text.matchAll(W6_DASH_RX)) {
      if (dashIsNotProse(text, m.index)) continue;
      add(
        'DB-TYPO-0011',
        m.index,
        m.index + m[0].length,
        'Gedankenstrich: Hier steht ein Bindestrich (-). Eine Gedankenpause wird mit dem Gedankenstrich (–) gesetzt, mit Leerzeichen davor und danach.',
        [' – '],
        0.6
      );
    }
  }
}
// " - " is a dash only in running prose. Skip numbers and ranges (token next to the dash contains a digit), code-like
// tokens or lines (operators, brackets, underscores, slashes, backticks, keywords) and bullet lines.
function dashIsNotProse(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const lineEndIndex = text.indexOf('\n', index);
  const line = text.slice(lineStart, lineEndIndex < 0 ? text.length : lineEndIndex);
  if (/^\s*[-*•]\s/u.test(line)) return true;
  if (/[{}\[\]<>`\\_=]|->|=>|\b(?:function|const|let|var|return|import|export|class)\b/u.test(line)) return true;
  // Foreign-language lines (Czech, Italian, English examples inside German text) carry no German function word.
  if (
    !/\b(?:der|die|das|und|ist|nicht|ein|eine|einen|von|mit|sich|auf|für|zu|den|dem|im|es|er|sie|ich|wir|war|sind|wie|aber|dass|auch|noch|nur|bei|nach|an|um|als|oder|so|mir|dir|ihm|ihr)\b/iu.test(
      line
    )
  )
    return true;
  const before = (text.slice(lineStart, index).match(/\S+$/u) ?? [''])[0];
  const after = (text.slice(index + 3).match(/^\S+/u) ?? [''])[0];
  return /[\p{N}\/]/u.test(before + after);
}

// ---------------------------------------------------------------- W6 round 3 (agent GR): quotation style and speech colon/period
// DB-TYPO-0012 (quotation marks in German text), DB-DE-DIALOG-0002 (colon before direct speech), DB-DE-DIALOG-0003
// (sentence-final period inside the closing quote after a colon-led speech). All patterns are narrow; see the tests.
const W6_QUOTE_OPEN = { '„': 'DE', '»': 'BOOK', '«': 'CH', '“': 'EN', '‚': 'SGL_DE', '›': 'SGL_BOOK', '‹': 'SGL_CH' };
const W6_QUOTE_CLOSE = {
  DE: '“',
  BOOK: '«',
  CH: '»',
  EN: '”',
  STRAIGHT: '"',
  SGL_DE: '‘’',
  SGL_BOOK: '‹',
  SGL_CH: '›',
};
const W6_QUOTE_STYLE = { DE: ['„', '“'], BOOK: ['»', '«'], CH: ['«', '»'] };
const W6_QUOTE_CHARS = '„»«“”‚‘’‹›"';
const W6_GERMAN_RX =
  /\b(?:der|die|das|und|ist|nicht|ein|eine|einen|von|mit|sich|auf|für|zu|den|dem|im|es|er|sie|ich|wir|war|sind|wie|aber|dass|auch|nur|bei|nach|um|als|oder|so|mir|dir|ihm|ihr)\b/iu;
const W6_FINITE_RX =
  /\b(?:ist|bin|bist|sind|war|waren|habe|hast|hat|haben|hatte|gehe|geht|komme|kommt|will|wird|werde|kann|kannst|muss|musst|soll|sollst|sei|seid|können|müssen|wollen|sollen|bleibe|bleib|bleibt|lebe|lebt|kam|kommen|gehen|mache|macht|weiß|weißt|weiss)\b/iu;
const W6_SENTENCE_PRONOUN_RX = /\b(?:ich|du|er|sie|es|wir|ihr|man|dies|dir|mir|mich|dich|uns|euch)\b/iu;
const W6_SAY_WORDS = (
  'sagt sagte gesagt fragt fragte gefragt ruft rief gerufen antwortet antwortete geantwortet ' +
  'flüstert flüsterte geflüstert schreit schrie geschrien murmelt murmelte gemurmelt meint meinte gemeint ' +
  'erwidert erwiderte entgegnet entgegnete brüllt brüllte gebrüllt zischt zischte gezischt seufzt seufzte geseufzt ' +
  'bemerkt bemerkte erklärt erklärte behauptet behauptete wispert wisperte gewispert raunt raunte geraunt ' +
  'haucht hauchte gehaucht knurrt knurrte geknurrt bittet bat gebeten befiehlt befahl befohlen fordert forderte gefordert ' +
  'versichert versicherte stammelt stammelte gestammelt jammert jammerte gejammert gesteht gestand gestanden ' +
  'verkündet verkündete warnt warnte gewarnt drohte droht gedroht wiederholt wiederholte erzählt erzählte ' +
  'bestätigt bestätigte murrt murrte gemurrt faucht fauchte gefaucht keucht keuchte gekeucht stöhnt stöhnte gestöhnt ' +
  'brummt brummte gebrummt fleht flehte gefleht'
).split(' ');
const W6_SAY_RX = new RegExp(`(?<![\\p{L}\\p{M}])(${W6_SAY_WORDS.join('|')})[ \\t]+([„»“"])`, 'gu');
const W6_SAY_WORD_RX = new RegExp(`(?<![\\p{L}\\p{M}])(?:${W6_SAY_WORDS.join('|')})(?![\\p{L}\\p{M}])`, 'u');
const W6_COLON_QUOTE_RX = /:[ \t]*(„)([^„“”"\n]{3,400}?)“\.(?=\s|$)/gu;
const W6_CODE_LIKE_RX = /[{}\[\]<>`\\_=]|->|=>|\b(?:function|const|let|var|return|import|export|class)\b/u;

// Paragraphs: runs of non-empty lines (a blank line separates paragraphs).
function w6Paragraphs(text) {
  const out = [];
  for (const m of text.matchAll(/[^\n]+(?:\n[^\n]+)*/gu)) out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}
// Pairs of quotation marks inside [start,end). Opening and closing marks are matched by a small state machine:
// “ closes a German „…“ pair and opens an English “…” pair when nothing is open. Straight quotes right after a digit
// are inch or second marks (5") and are ignored.
function w6QuotePairs(text, start, end) {
  const pairs = [];
  let open = null;
  for (let i = start; i < end; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (i > start && /\p{N}/u.test(text[i - 1])) continue;
      if (open === null) {
        open = { i, kind: 'STRAIGHT' };
        continue;
      }
      if (open.kind === 'STRAIGHT') {
        pairs.push({ open, close: { i } });
        open = null;
      }
      continue;
    }
    if (!W6_QUOTE_CHARS.includes(ch)) continue;
    if (open === null) {
      const kind = W6_QUOTE_OPEN[ch];
      if (kind) open = { i, kind };
      continue;
    }
    if (W6_QUOTE_CLOSE[open.kind].includes(ch)) {
      pairs.push({ open, close: { i } });
      open = null;
      continue;
    }
    // Paket 8b (Anführungsrichtung, Belege 104, 215, 256): ein deutsches Paar mit englischem Schlusszeichen („…”) oder ein
    // englisches Paar mit deutschem Schlusszeichen (“…“) ist uneinheitlich; es wird wie ein falsches Paar gemeldet.
    const mismatch = { DE: '”', EN: '“' }[open.kind];
    if (mismatch === ch) {
      pairs.push({ open, close: { i }, mismatch: true });
      open = null;
    }
  }
  return pairs;
}
// DB-TYPO-0012. de-DE/de-AT: „…“, »…«, «…», ‚…‘ and ›…‹ are correct (form and direction of the marks are no matter of the official rules, so the
// pair «…» is not reported); straight and English pairs are flagged.
// de-CH: «…» and „…“ are correct; straight, English and »…« are flagged. Returns the number of findings.
function runW6QuoteRule(text, { language, add, enabled }) {
  if (!enabled('DB-TYPO-0012')) return 0;
  const isCH = language === 'de-CH';
  const all = [];
  for (const para of w6Paragraphs(text)) {
    if (W6_CODE_LIKE_RX.test(text.slice(para.start, para.end))) continue;
    for (const pair of w6QuotePairs(text, para.start, para.end)) all.push({ ...pair, para });
  }
  const count = (kind) => all.filter((p) => p.open.kind === kind).length;
  const style = isCH ? 'CH' : count('BOOK') > 0 && count('DE') === 0 && count('CH') === 0 ? 'BOOK' : 'DE';
  let n = 0;
  for (const { open, close, para, mismatch } of all) {
    const kind = open.kind;
    const flagged = isCH ? ['STRAIGHT', 'EN', 'BOOK'].includes(kind) : ['STRAIGHT', 'EN'].includes(kind);
    if (!flagged && !mismatch) continue;
    if (close.i - open.i - 1 > 400) continue;
    const inner = text.slice(open.i + 1, close.i);
    // Paket 8b: ein uneinheitliches Paar gilt nur innerhalb einer Zeile und ohne weitere Anführungszeichen (sonst ist die
    // Paarung unsicher, z. B. über einen Zeilenumbruch oder bei einem Begleitsatz mit eigenem Zeichen).
    if (mismatch && (/\n/u.test(inner) || /[„“”]/u.test(inner))) continue;
    // English passage: no German function word in the quoted span and none in the surrounding paragraph. Ein deutscher
    // Öffner (Paket 8b: uneinheitliches Paar „…”) macht das Paar ohne diese Prüfung deutsch.
    if (
      (!mismatch || kind === 'EN') &&
      !W6_GERMAN_RX.test(inner) &&
      !W6_GERMAN_RX.test(text.slice(para.start, para.end))
    )
      continue;
    const [no, nc] = W6_QUOTE_STYLE[style];
    const reason = mismatch
      ? 'Die Anführungszeichen des Paares sind uneinheitlich.'
      : {
          STRAIGHT: 'Gerade Anführungszeichen (") sind im deutschen Text nicht üblich.',
          EN: 'Die englischen Anführungszeichen (“…”) sind im deutschen Text nicht üblich.',
          BOOK: 'Im Schweizer Text stehen üblicherweise «…» statt »…«.',
        }[kind];
    add(
      'DB-TYPO-0012',
      open.i,
      close.i + 1,
      `Anführungszeichen: ${reason} Üblich ist ${no}…${nc}.`,
      [`${no}${inner}${nc}`],
      0.85
    );
    n++;
  }
  return n;
}
// DB-DE-DIALOG-0002: a Begleitsatz with a verb of saying directly followed by an opening quote, without a colon.
function runW6SpeechColonRule(text, { add, enabled }) {
  if (!enabled('DB-DE-DIALOG-0002')) return;
  for (const m of text.matchAll(W6_SAY_RX)) {
    const verbStart = m.index,
      opener = m[2],
      openerIdx = m.index + m[0].length - 1;
    const sentBefore = text
      .slice(0, verbStart)
      .split(/[.!?:\n]/u)
      .pop();
    if (!/\p{L}/u.test(sentBefore)) continue; // a subject must come before the verb
    if (
      /(?:sogenannt\p{L}*|Wörter|Wort|Titel|Begriff|Stichwort|Motto|Ausdruck|Bezeichnung|Schlagwort|Parole|Namen|Name|genannt)/u.test(
        sentBefore.slice(-60)
      )
    )
      continue;
    const closer = { '„': '“', '»': '«', '“': '”', '"': '"' }[opener];
    const c = text.indexOf(closer, openerIdx + 1);
    if (c < 0 || c - openerIdx > 400) continue;
    const content = text.slice(openerIdx + 1, c);
    if (content.trim().split(/\s+/u).length < 2) continue; // titles and single terms
    if (!(/[.!?…]\s*$/u.test(content) || W6_FINITE_RX.test(content) || W6_SENTENCE_PRONOUN_RX.test(content))) continue;
    add(
      'DB-DE-DIALOG-0002',
      verbStart,
      openerIdx + 1,
      'Vor der wörtlichen Rede steht nach dem Begleitsatz ein Doppelpunkt.',
      [`${m[1]}: ${opener}`],
      0.8
    );
  }
}
// DB-DE-DIALOG-0003: after a colon-led direct speech „…“, the sentence-final period belongs inside the closing quote.
// With a verb of saying in the lead-in before the colon (W6_SAY_WORDS) the finding is an error. Without one it is a hint: the quotation can
// be a title or a mentioned expression, which keeps its full stop outside ("Er nannte nur einen Titel: „Wir sind hier“.").
function runW6SpeechPeriodRule(text, { add, enabled, endsSentenceBehindDottedToken }) {
  if (!enabled('DB-DE-DIALOG-0003')) return;
  // The full stop at stopIndex closes an abbreviation the speller knows: a part of a multi-part abbreviation ("z. B.") or a listed
  // abbreviation with a full stop ("evtl.", "ca."). The ends of the parts are made at the first candidate only.
  let abbreviationPartEnds = null;
  const closesAbbreviation = (stopIndex) => {
    const word = /([\p{L}\p{M}]+)$/u.exec(text.slice(0, stopIndex))?.[1];
    if (word !== undefined && kuerzelBasis(`${word}.`) !== null) return true;
    if (abbreviationPartEnds === null) {
      const tokens = tokenizeWords(text);
      const parts = speltkontextPlan(text, tokens).exempt;
      abbreviationPartEnds = new Set(
        tokens.filter((token) => parts.has(token.startOffset)).map((token) => token.endOffset)
      );
    }
    return abbreviationPartEnds.has(stopIndex);
  };
  // The lead-in: the sentence that ends in the colon. A full stop after a digit (an ordinal or a date: "am 3. Mai") or one that closes an
  // abbreviation is a sentence end only where the syntax checker ends its sentence there (F4, version 3: "Er sagte es um 7. Dann stand auf dem
  // Zettel: …"); without the checker it is none, as before.
  const leadInBefore = (colonIndex) => {
    let start = colonIndex;
    while (start > 0) {
      const mark = text[start - 1];
      if (mark === '\n' || mark === '!' || mark === '?') break;
      if (mark === '.') {
        const dotted = /\p{Nd}/u.test(text[start - 2] ?? '') || closesAbbreviation(start - 1);
        if (!dotted || endsSentenceBehindDottedToken?.(start - 1)) break;
      }
      start--;
    }
    return text.slice(start, colonIndex);
  };
  for (const m of text.matchAll(W6_COLON_QUOTE_RX)) {
    const content = m[2];
    const speechLeadIn = W6_SAY_WORD_RX.test(leadInBefore(m.index));
    if (/[.!?…]\s*$/u.test(content)) continue;
    if (content.trim().split(/\s+/u).length < 2) continue; // titles and single terms
    if (!(W6_FINITE_RX.test(content) || W6_SENTENCE_PRONOUN_RX.test(content))) continue;
    const openIdx = m.index + m[0].indexOf('„');
    add(
      'DB-DE-DIALOG-0003',
      openIdx,
      m.index + m[0].length,
      'Der Schlusspunkt gehört bei wörtlicher Rede vor das schließende Anführungszeichen.',
      [`„${content}.“`],
      0.8,
      speechLeadIn ? undefined : AS_HINT
    );
  }
}

// ---------------------------------------------------------------- W6 GR2 (agent GR2): narrow German rules
// Closed lists or closed patterns only. Precision: reviews/GR2/precision-run.mjs (clean set) and reviews/GR2/suite.json.
// Offsets are UTF-16. Each rule reports only the unambiguous forms named in its explanation (see additional definitions).
// F9-DE J-2: werfen and schieben take the direction as an optional complement (E-VALBU), as in OG-DE-KASUS-0008: they left the list.
const GR2_PLACE_VERBS = 'legte|legten|legt|stellte|stellten|stellt|setzte|setzten|setzt|hängte|hängten';
const GR2_POSITION_VERBS = 'liegt|lag|lagen|liegen|steht|stand|standen|stehen|sitzt|saß|saßen|sitzen|hing|hingen';
const GR2_WECHSEL_PREPS = 'an|auf|hinter|in|neben|über|unter|vor|zwischen';
// Article forms by gender. dat: Dativ Singular -> Akkusativ Singular. acc: Akkusativ Singular -> Dativ Singular.
const GR2_CASE = {
  m: {
    dat: {
      dem: 'den',
      einem: 'einen',
      meinem: 'meinen',
      seinem: 'seinen',
      ihrem: 'ihren',
      unserem: 'unseren',
      diesem: 'diesen',
      keinem: 'keinen',
    },
    acc: {
      den: 'dem',
      einen: 'einem',
      meinen: 'meinem',
      seinen: 'seinem',
      ihren: 'ihrem',
      unseren: 'unserem',
      diesen: 'diesem',
      keinen: 'keinem',
    },
  },
  n: {
    dat: {
      dem: 'das',
      einem: 'ein',
      meinem: 'mein',
      seinem: 'sein',
      ihrem: 'ihr',
      unserem: 'unser',
      diesem: 'dieses',
      keinem: 'kein',
    },
    acc: {
      das: 'dem',
      ein: 'einem',
      mein: 'meinem',
      sein: 'seinem',
      ihr: 'ihrem',
      unser: 'unserem',
      dieses: 'diesem',
      kein: 'keinem',
    },
  },
  f: {
    dat: {
      der: 'die',
      einer: 'eine',
      meiner: 'meine',
      seiner: 'seine',
      ihrer: 'ihre',
      unserer: 'unsere',
      dieser: 'diese',
      keiner: 'keine',
    },
    acc: {
      die: 'der',
      eine: 'einer',
      meine: 'meiner',
      seine: 'seiner',
      ihre: 'ihrer',
      unsere: 'unserer',
      diese: 'dieser',
      keine: 'keiner',
    },
  },
};
// Concrete, unambiguous nouns in the singular with a fixed gender (no plural form that could be read as dative plural).
const GR2_NOUNS = {
  m: [
    'Tisch',
    'Boden',
    'Schrank',
    'Stuhl',
    'Teller',
    'Ofen',
    'Herd',
    'Koffer',
    'Korb',
    'Sack',
    'Balkon',
    'Kasten',
    'Stapel',
    'Haken',
    'Nagel',
    'Teppich',
    'Kühlschrank',
    'Schreibtisch',
    'Nachttisch',
    'Hocker',
    'Rucksack',
    'Sessel',
    'Dachboden',
    'Fußboden',
    'Briefkasten',
    'Sockel',
    'Altar',
    'Tresen',
    'Baum',
    'Ast',
    'Zweig',
    'Felsen',
    'Kopf',
    'Hut',
    'Zaun',
    'Wagen',
    'Hügel',
    'Berg',
    'Fluss',
    'Teich',
    'Strand',
    'Hafen',
    'Markt',
    'Platz',
    'Garten',
    'Hof',
    'Spiegel',
    'Kalender',
    'Zettel',
    'Umschlag',
    'Brief',
    'Schlüssel',
    'Hammer',
    'Apfel',
    'Kuchen',
    'Gürtel',
  ],
  n: [
    'Bett',
    'Sofa',
    'Brett',
    'Fenster',
    'Dach',
    'Kissen',
    'Regal',
    'Blatt',
    'Glas',
    'Buch',
    'Heft',
    'Paket',
    'Bild',
    'Schild',
    'Plakat',
    'Gemälde',
    'Auto',
    'Fahrrad',
    'Tablett',
    'Gefäß',
    'Waschbecken',
    'Knie',
    'Gras',
    'Feld',
    'Papier',
    'Schiff',
    'Boot',
    'Haus',
    'Dorf',
    'Kästchen',
    'Körbchen',
    'Telefon',
    'Handy',
    'Geschirr',
    'Gebäude',
    'Gestell',
    'Pult',
    'Fach',
    'Tuch',
  ],
  f: [
    'Wand',
    'Kommode',
    'Ecke',
    'Tasche',
    'Kiste',
    'Schublade',
    'Vitrine',
    'Tür',
    'Mauer',
    'Decke',
    'Fensterbank',
    'Küche',
    'Nische',
    'Schale',
    'Flasche',
    'Dose',
    'Schachtel',
    'Kanne',
    'Vase',
    'Mappe',
    'Liste',
    'Pinnwand',
    'Ablage',
    'Theke',
    'Bühne',
    'Leiter',
    'Treppe',
    'Straße',
    'Matratze',
    'Couch',
    'Schüssel',
    'Wiese',
    'Stufe',
    'Schwelle',
    'Hütte',
    'Scheune',
    'Kante',
    'Tafel',
    'Zeitung',
    'Lampe',
    'Uhr',
  ],
};
const GR2_GENDER = new Map(Object.entries(GR2_NOUNS).flatMap(([gender, nouns]) => nouns.map((noun) => [noun, gender])));
const GR2_BY_LENGTH = (list) => [...list].sort((a, b) => b.length - a.length).join('|');
const GR2_NOUN_ALT = GR2_BY_LENGTH(GR2_GENDER.keys());
const GR2_DAT_ALT = GR2_BY_LENGTH(new Set(Object.values(GR2_CASE).flatMap((c) => Object.keys(c.dat))));
const GR2_ACC_ALT = GR2_BY_LENGTH(new Set(Object.values(GR2_CASE).flatMap((c) => Object.keys(c.acc))));
const GR2_WORD = "[\\p{L}\\p{M}’'\\-]+";
// Verb of placing (Akkusativ) or of standing/lying (Dativ), then up to six words without punctuation, then prep + article + noun.
const GR2_PLACE_RX = new RegExp(
  `(?<![\\p{L}\\p{M}\\-])(?<verb>${GR2_PLACE_VERBS})(?<between>(?:[ \\t]+${GR2_WORD}){0,6}?)(?<sp1>[ \\t]+)(?<prep>${GR2_WECHSEL_PREPS})(?<sp2>[ \\t]+)(?<art>${GR2_DAT_ALT})(?<sp3>[ \\t]+)(?<noun>${GR2_NOUN_ALT})(?![\\p{L}\\p{M}\\-])`,
  'gu'
);
const GR2_POSITION_RX = new RegExp(
  `(?<![\\p{L}\\p{M}\\-])(?<verb>${GR2_POSITION_VERBS})(?<between>(?:[ \\t]+${GR2_WORD}){0,6}?)(?<sp1>[ \\t]+)(?<prep>${GR2_WECHSEL_PREPS})(?<sp2>[ \\t]+)(?<art>${GR2_ACC_ALT})(?<sp3>[ \\t]+)(?<noun>${GR2_NOUN_ALT})(?![\\p{L}\\p{M}\\-])(?![ \\t]+ge[\\p{L}\\p{M}]+(?:t|en)(?![\\p{L}\\p{M}]))`,
  'gu'
);
const GR2_RELATIVE_EXCLUDED = new Set([
  'Sie',
  'Er',
  'Es',
  'Ich',
  'Wir',
  'Du',
  'Ihr',
  'Man',
  'Ihnen',
  'Dann',
  'Denn',
  'Wenn',
  'Als',
  'Wo',
]);
// Prepositions and contractions: a capitalised one at a sentence start or after a comma is not a noun.
const GR2_FUNCTION_WORDS = new Set([
  'in',
  'an',
  'auf',
  'aus',
  'bei',
  'hinter',
  'mit',
  'nach',
  'neben',
  'über',
  'um',
  'unter',
  'von',
  'vor',
  'zwischen',
  'durch',
  'für',
  'gegen',
  'ohne',
  'wegen',
  'seit',
  'bis',
  'zu',
  'im',
  'am',
]);
// Relative pronoun directly after a noun (no comma): dessen/deren/denen/welch-.
// "dessen"/"deren" need a following noun (capitalised in German): "Statt dessen verschanzt sich" and "im Zuge dessen,
// was" are demonstrative and stay silent. "denen" needs a following subject pronoun. "welch-" forms need a noun before.
const GR2_REL_WORD_RX =
  /(?<![\p{L}\p{M}\-])(?<noun>\p{Lu}[\p{L}\p{M}\-]*)(?<sp>[ \t]+)(?:(?<rel>dessen|deren)(?=[ \t]+\p{Lu})|(?<rel2>denen)(?=[ \t]+(?:er|sie|es|ich|du|wir|man)(?![\p{L}\p{M}]))|(?<rel3>welche[mnrs]?))(?![\p{L}\p{M}\-])/gu;
// Article directly after a noun, then a subject pronoun: "Buch das ich", "Haus in dem sie", "Mann der er". Articles
// followed by a contraction ("der am", "den im") or by a reflexive or possessive ("die sich ändernden", "das ihr") are
// ambiguous (adverbial phrase or attributive participle inside the noun phrase) and stay silent.
const GR2_REL_ART_RX =
  /(?<![\p{L}\p{M}\-])(?<noun>\p{Lu}[\p{L}\p{M}\-]*)(?<sp1>[ \t]+)(?<prep>(?:(?:an|auf|aus|bei|hinter|in|mit|nach|neben|über|um|unter|von|vor|zwischen|durch|für|gegen|ohne|wegen|seit|bis)[ \t]+)?)(?<art>der|die|das|den|dem)[ \t]+(?<pron>er|sie|es|ich|du|wir|man)(?![\p{L}\p{M}\-])/gu;
// tot / Tod
const GR2_TOT_PRED_RX =
  /(?<![\p{L}\p{M}\-])(?:ist|sind|war|waren|bin|bist|sei|seien|wird|werden|wurde|wurden|bleibt|blieb|blieben|bleiben|scheint|scheinen|schien|schienen|wirkt|wirkte|liegt|lag|lagen)(?:[ \t]+(?:schon|nun|jetzt|bereits|längst|ganz|wohl))?[ \t]+(?<w>tod)(?![\p{L}\p{M}\-])/gu;
const GR2_TOT_PRED_CAP_RX =
  /(?<![\p{L}\p{M}\-])(?:ist|war|waren|bin|bist|sei|bleibt|blieb|scheint|schien|wirkt|wirkte|liegt|lag)(?:[ \t]+(?:schon|nun|jetzt|bereits|längst|ganz|wohl))?[ \t]+(?<w>Tod)(?=[ \t]*(?:[.,!?;:)]|\n|$))/gu;
const GR2_TOT_ART_RX =
  /(?<![\p{L}\p{M}\-])(?:in den|in dem|im|zum|vom|vor dem|nach dem|bis zum|bis in den|an den|um den|den)[ \t]+(?<w>tot|tod)(?![\p{L}\p{M}\-])/gu;
const GR2_TOT_SENT_RX = /(?<![\p{L}\p{M}\-])Der[ \t]+(?<w>tot|tod)(?![\p{L}\p{M}\-])/gu;
// Zahlwörter
const GR2_TAUSEND_RX =
  /(?<![\p{L}\p{M}\-])(?<n>zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert)[ \t]+tausend(?![\p{L}\p{M}\-])/gu;
const GR2_HUNDERT_RX =
  /(?<![\p{L}\p{M}\-])(?<n>zwei|drei|vier|fünf|sechs|sieben|acht|neun)[ \t]+hundert(?![\p{L}\p{M}\-])/gu;
const GR2_HYPHEN_DIGIT_RX =
  /(?<![\p{L}\p{M}\d\-])(?<d>\d+)[ \t]+(?<w>(?:jährig|tägig|stündig|monatig|wöchig|teilig)(?:e|en|er|es|em)?)(?![\p{L}\p{M}\-])/gu;
const GR2_HYPHEN_WORD_RX =
  /(?<![\p{L}\p{M}\-])(?<n>zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwanzig)[ \t]+(?<w>(?:jährig|tägig|stündig|monatig|wöchig|teilig)(?:e|en|er|es|em)?)(?![\p{L}\p{M}\-])/gu;
// A number word from two to twelve directly after "um" can name the hour ("um neun"); "tausend" or "hundert" after it then counts what follows
// ("Sie hatte um neun tausend Dinge im Kopf."). "um" opens a measure too ("Der Preis stieg um drei tausend Euro."), and that is the frequent
// case: the finding is a hint there, not silence. The other prepositions of time (vor, nach, seit, bis, ab, gegen) only open a measure
// ("vor drei hundert Jahren"), which is the error DB-DE-ORTHO-0017 is for, so the finding keeps its level after them.
const GR2_CLOCK_HOURS = new Set([
  'zwei',
  'drei',
  'vier',
  'fünf',
  'sechs',
  'sieben',
  'acht',
  'neun',
  'zehn',
  'elf',
  'zwölf',
]);
const GR2_AFTER_CLOCK_PREPOSITION_RX = /(?<![\p{L}\p{M}])um[ \t]+$/iu;
const gr2IsClockHour = (text, index, numberWord) =>
  GR2_CLOCK_HOURS.has(numberWord) && GR2_AFTER_CLOCK_PREPOSITION_RX.test(text.slice(0, index));
// Article words (closed class): the definite article and the determiners that take the endings of "ein" or of "dieser". An article word before the
// number word makes the group one noun phrase ("ein zwei jähriges Kind"), so the number word cannot count the noun.
const GR2_ARTICLE_WORDS = new Set([
  ...['der', 'die', 'das', 'den', 'dem', 'des'],
  ...['ein', 'kein', 'mein', 'dein', 'sein', 'ihr', 'unser', 'euer'].flatMap((stem) =>
    ['', 'e', 'en', 'em', 'er', 'es'].map((ending) => stem + ending)
  ),
  ...['dies', 'jen', 'jed', 'eur'].flatMap((stem) => ['e', 'en', 'em', 'er', 'es'].map((ending) => stem + ending)),
]);
const gr2AfterArticleWord = (text, index) =>
  GR2_ARTICLE_WORDS.has((text.slice(0, index).match(/([\p{L}\p{M}]+)[ \t]+$/u) ?? [])[1]?.toLowerCase());
// Determiner forms after which "mal" can also be the particle ("Nimm dieses mal."): a hint there, an error after an ordinal ("das erste mal").
const GR2_MAL_DETERMINERS = new Set(['jedes', 'jedem', 'dieses', 'diesem', 'manches', 'manchem']);
// Mal and Uhr
const GR2_MAL_WORD_RX =
  /(?<![\p{L}\p{M}\-])(?<lead>erste|ersten|erstem|erstes|zweite|zweiten|dritte|dritten|vierte|vierten|fünfte|fünften|sechste|siebte|achte|neunte|zehnte|letzte|letzten|letztem|letztes|nächste|nächsten|nächstem|nächstes|jedes|jedem|dieses|diesem|manches|manchem|einziges|einzigen|vorige|vorigen)[ \t]+(?<mal>mal)(?![\p{L}\p{M}\-])/gu;
const GR2_MAL_DIGIT_RX = /(?<![\p{L}\p{M}\d.,\-])(?<d>\d{1,3})\.[ \t]*mal(?![\p{L}\p{M}\-])/gu;
const GR2_UHR_RX =
  /(?<![\p{L}\p{M}\-])(?:\d+|ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwanzig|die|der|das|eine|meine|seine|ihre|deine|diese)[ \t]+uhr(?![\p{L}\p{M}\-])/gu;
// Zahl und Einheit, Tageszahl und Monat, Ordinalzahl und Wort
const GR2_UNIT_RX = /(?<![\p{L}\p{M}\d.,])(?<num>\d+(?:,\d+)?)(?<unit>min|km|kg|cm|mm|ml|cl|ct|€)(?![\p{L}\p{M}])/gu;
const GR2_DATE_MONTH_RX =
  /(?<![\p{L}\p{M}\d.,])(?<d>\d{1,2})[ \t]+(?<month>Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?![\p{L}\p{M}])/gu;
const GR2_DATE_DOT_RX = /(?<![\p{L}\p{M}\d.,\-])(?<d>\d{1,2})\.(?<word>\p{Lu}\p{Ll}[\p{L}\p{M}]*)/gu;
// Closed list of separated spellings (Getrennt-/Zusammenschreibung) and capitalisation. [pattern, replacement or function].
const GR2_SEPARABLE_PAIRS = [
  ['auf', 'gemacht'],
  ['zurück', 'gelassen'],
  ['auf', 'gehört'],
  ['auf', 'gestanden'],
  ['auf', 'gegessen'],
  ['an', 'gerufen'],
  ['an', 'gefangen'],
  ['zurück', 'gekommen'],
  ['ab', 'gelegt'],
  ['aus', 'gemacht'],
  ['auf', 'geschrieben'],
  ['mit', 'gekommen'],
  ['an', 'gezogen'],
  ['ein', 'geladen'],
  ['vor', 'gestellt'],
  ['auf', 'geräumt'],
  ['mit', 'genommen'],
  ['auf', 'gepasst'],
  ['auf', 'brechen'],
  ['auf', 'hören'],
  ['auf', 'stehen'],
  ['auf', 'machen'],
  ['auf', 'passen'],
  ['auf', 'räumen'],
  ['zurück', 'kommen'],
  ['zurück', 'geben'],
  ['zurück', 'lassen'],
  ['an', 'rufen'],
  ['an', 'kommen'],
  ['an', 'fangen'],
  ['ab', 'fahren'],
  ['ab', 'legen'],
  ['mit', 'kommen'],
  ['mit', 'nehmen'],
  ['ein', 'laden'],
  ['vor', 'stellen'],
];
const GR2_CLOSED_LIST = [
  [/(?<![\p{L}\p{M}\-])irgend[ \t]+etwas(?![\p{L}\p{M}\-])/gu, 'irgendetwas'],
  [/(?<![\p{L}\p{M}\-])irgend[ \t]+wann(?![\p{L}\p{M}\-])/gu, 'irgendwann'],
  [/(?<![\p{L}\p{M}\-])irgend[ \t]+wie(?![\p{L}\p{M}\-])/gu, 'irgendwie'],
  [/(?<![\p{L}\p{M}\-])irgend[ \t]+wo(?![\p{L}\p{M}\-])/gu, 'irgendwo'],
  [/(?<![\p{L}\p{M}\-])vorallem(?![\p{L}\p{M}\-])/gu, 'vor allem'],
  [/(?<![\p{L}\p{M}\-])Vorallem(?![\p{L}\p{M}\-])/gu, 'Vor allem'],
  [/(?<![\p{L}\p{M}\-])(zu|nach)[ \t]+hause(?![\p{L}\p{M}\-])/gu, (m) => `${m[1]} Hause`],
  [
    /(?<![\p{L}\p{M}\-])gegen[ \t]+über(?=[ \t]+(?:dem|der|den|einem|einer|meinem|meiner|ihrem|ihrer|diesem|dieser|unserem|unserer|seinem|seiner)(?![\p{L}\p{M}]))/gu,
    'gegenüber',
  ],
  [
    /(?<![\p{L}\p{M}\-])(?:fahre|fahren|fährt|fahrt|gefahren|fuhr|fuhren)[ \t]+(?:(?:gern|oft|immer|täglich|nur|manchmal)[ \t]+)?rad(?![\p{L}\p{M}\-])/gu,
    (m) => m[0].replace(/rad$/u, 'Rad'),
  ],
  ...GR2_SEPARABLE_PAIRS.map(([pre, word]) => [
    new RegExp(`(?<![\\p{L}\\p{M}\\-])${pre}[ \\t]+${word}(?![\\p{L}\\p{M}\\-])`, 'gu'),
    `${pre}${word}`,
  ]),
];
const GR2_RELATIVE_NOTE = 'Vor dem Relativsatz fehlt ein Komma.';

// Between the verb and the preposition: no second preposition, conjunction, reflexive or clause word.
const GR2_BETWEEN_BAD =
  /(?:^|\s)(?:in|an|auf|aus|bei|hinter|mit|nach|neben|über|um|unter|von|vor|zwischen|durch|für|gegen|ohne|wegen|seit|bis|zu|im|am|und|oder|aber|sondern|denn|dass|weil|wenn|als|ob|dann|doch|sich)(?=\s|$)/iu;
// After the noun phrase (same clause): a separable particle, a directional adverb or a participle means the phrase is not
// a plain placement or position ("stellte … ab", "hing … herab", "saß … zurückgelehnt", "stellt … dar").
const GR2_REST_BAD =
  /(?:^|\s)(?:ab|aus|an|auf|zurück|zusammen|dar|weg|fest|hin|her|vor|ein|nieder|bereit|runter|rauf|rüber|raus|rein|herunter|hinunter|hinauf|hinab|hinüber|herab|herauf|herum|los|mit|fort|zu|hinaus|hinein|hervor)(?=\s|$)|(?:^|\s)\p{Ll}*ge\p{Ll}+(?:t|en)(?=\s|$)/u;
// F9-DE J-1: a directional phrase elsewhere in the clause names the goal of the placement verb, so the dative phrase of
// DB-DE-GRAMMAR-0017 is a place (the guard of OG-DE-KASUS-0008, kernel step K2-1). Closed classes of prepositions, contractions and
// adverb forms only, no list of nouns: (a) a two-way preposition or (f) durch, gegen, um with an accusative article word or pronoun;
// (b) a two-way preposition fused with "das", and zum, zur; (c) zu with an article word; (d) nach with a local adverb or a capitalised
// word (a name); (e) a directional adverb in -hin or -her. A pronominal adverb (daneben, darauf …) is none of them: it can name the
// place as well as the goal, and behind the noun it can be its attribute ("auf dem Tisch daneben"). A time noun behind (a) or (f) is
// not told apart (this rule has no morphology); where the kernel rule reports the place, its finding stands
// (orthos-grammar/responsibility.mjs, row two-way-preposition).
const GR2_ACC_WORD =
  'den|das|die|einen|eine|ein|meinen|meine|mein|deinen|deine|dein|seinen|seine|sein|ihren|ihre|unseren|unsere|unser|euren|eure|euer|diesen|diese|dieses|jenen|jene|jenes|sich|mich|dich|ihn|uns|euch';
const GR2_DIRECTION_HEAD = [
  `(?:an|auf|hinter|in|neben|über|unter|vor|zwischen|durch|gegen|um)[ \\t]+(?:${GR2_ACC_WORD})`,
  '(?:ans|aufs|hinters|ins|übers|unters|vors|zum|zur)[ \\t]+[\\p{L}\\p{M}]+',
  'zu[ \\t]+(?:den|dem|der|die|das|einem|einer|einen|eine|meinem|meiner|seinem|seiner|ihrem|ihrer|unserem|unserer)',
  'nach[ \\t]+(?:draußen|drinnen|oben|unten|vorn|vorne|hinten|links|rechts|außen|innen|\\p{Lu}[\\p{L}\\p{M}]*)',
  '(?:dorthin|dahin|hierhin|hierher|dorther|irgendwohin|überallhin|nirgendwohin|woandershin)',
].join('|');
const GR2_DIRECTION = new RegExp(`(?<![\\p{L}\\p{M}\\-])(?:${GR2_DIRECTION_HEAD})(?![\\p{L}\\p{M}\\-])`, 'u');
// The part behind an inserted clause ("…, das sie gekauft hat, vor die Tür."): the directional phrase and at most three words, no more.
const GR2_DIRECTION_ONLY = new RegExp(
  `^[ \\t]*(?:${GR2_DIRECTION_HEAD})(?:[ \\t]+[\\p{L}\\p{M}\\-]+){0,3}[ \\t]*$`,
  'u'
);
// F9-DE J-1 with kernel step K2-3: a preposition that ends the clause behind the dative phrase is the particle of the verb ("stellte
// … auf dem Tisch um"), so the phrase is a place; a preposition does not end a clause. Closed class of the prepositions that are verb
// particles and not yet in GR2_REST_BAD; only at the end of the clause.
const GR2_PARTICLE = 'um|über|unter|durch|bei|nach|hinter|wider';
const GR2_PARTICLE_AT_END = new RegExp(`(?:^|\\s)(?:${GR2_PARTICLE})[ \\t]*$`, 'u');
// F9-DE rework 1 to 3: the rest of the clause that the guards above read (J-1 and the particle step; GR2_REST_BAD keeps reading the
// whole rest). Behind a conjunction the predicate can go on, or a new predicate begins whose particle and direction are its own ("… auf
// dem Stuhl und drehte sich um", "… auf dem Stuhl aber drehte sich nicht um"). The conjunctions: the repeatable ones (RW 2024 § 71: und,
// sowie, oder, beziehungsweise, respektive), the adversative ones (§ 72: aber, doch, jedoch, sondern) and denn. This rule has no
// morphology, so it reads the same predicate from closed classes only: behind the conjunction nothing but groups (each an article word,
// a preposition or a contraction, up to two lower-case words and a capitalised word), joined by such conjunctions, and behind them a
// directional phrase, the particle at the end or the end of the clause ("… in dem Zimmer und im Flur um", "… in dem Ofen doch nach",
// "… auf dem Tablett und den Teller vor die Tür"). Anything else behind the conjunction (a verb, a pronoun, an adverb or a particle, a
// name, a number word, a group with more words behind it) opens a new predicate: the rest ends at the conjunction. Where this cannot
// tell a correct sentence from an error ("… aber nicht um"), the rule reports as on the base. In the clause before the verb the last
// conjunction ends the predicate before it ("Er hängte die Jacke an den Haken und legte …").
const GR2_COORDINATOR = 'und|sowie|oder|beziehungsweise|respektive|aber|doch|jedoch|sondern|denn';
const GR2_COORDINATOR_RX = new RegExp(`(?<![\\p{L}\\p{M}\\-])(?:${GR2_COORDINATOR})(?![\\p{L}\\p{M}\\-])`, 'gu');
const GR2_ARTICLE_WORD =
  'der|die|das|den|dem|des|(?:ein|kein|mein|dein|sein|ihr|unser|euer|eur|dies|jen|jed|manch|all)(?:e|en|em|er|es)?';
const GR2_PREPOSITION =
  'an|auf|aus|bei|bis|durch|für|gegen|hinter|in|mit|nach|neben|ohne|seit|über|um|unter|von|vor|zu|zwischen|am|ans|aufs|beim|im|ins|vom|zum|zur|hinterm|hinters|überm|übers|unterm|unters|vorm|vors|durchs|fürs|ums';
const GR2_GROUP = `(?:${GR2_ARTICLE_WORD}|${GR2_PREPOSITION})(?:[ \\t]+(?:${GR2_ARTICLE_WORD}))?(?:[ \\t]+\\p{Ll}[\\p{L}\\p{M}\\-]*){0,2}[ \\t]+\\p{Lu}[\\p{L}\\p{M}\\-]*`;
const GR2_SAME_PREDICATE = new RegExp(
  `^(?:[ \\t]+${GR2_GROUP}(?:[ \\t]+(?:${GR2_COORDINATOR})[ \\t]+${GR2_GROUP})*)?(?:[ \\t]*$|[ \\t]+(?:${GR2_DIRECTION_HEAD})(?![\\p{L}\\p{M}\\-])|[ \\t]+(?:${GR2_PARTICLE})[ \\t]*$)`,
  'u'
);
// F9-DE rework 3: a directional phrase directly behind such a conjunction is a second goal joined to the first ("… auf dem Bett und
// über das Sofa", "… nicht auf dem Stuhl sondern über das Sofa"), not the goal beside a place, so it proves no place for the dative
// group before the conjunction. A coordinated object with its own direction ("… und den Teller vor die Tür") keeps the guard.
const GR2_OWN_DIRECTION = new RegExp(
  `(?<![\\p{L}\\p{M}\\-])(?<!(?<![\\p{L}\\p{M}\\-])(?:${GR2_COORDINATOR})[ \\t]+)(?:${GR2_DIRECTION_HEAD})(?![\\p{L}\\p{M}\\-])`,
  'u'
);
// A clause that starts with a capital letter ("Vor die Tür stellt …") is read with its first letter in lower case.
const gr2LowerFirst = (clause) =>
  clause.replace(/^([ \t]*)(\p{Lu})/u, (_, space, letter) => space + letter.toLowerCase());
const gr2OwnRest = (rest) => {
  for (const m of rest.matchAll(GR2_COORDINATOR_RX))
    if (!GR2_SAME_PREDICATE.test(rest.slice(m.index + m[0].length))) return rest.slice(0, m.index);
  return rest;
};
const gr2OwnClauseBefore = (clause) => clause.split(GR2_COORDINATOR_RX).at(-1);
// F9-DE rework 1: nach, über and durch are the words of the particle class that also stand behind their group as postpositions ("der
// Größe nach", "seiner Gewohnheit nach", "den ganzen Sommer über", "die ganze Nacht durch"). Behind a nominal group of their case (nach
// the dative; über and durch the accusative of a time span) that no preposition opens, the final word ends that group: no particle. A
// group here: an article word of the case, up to two lower-case words and a capitalised word.
const GR2_DATIVE_WORD = 'dem|der|den|allen|(?:ein|kein|mein|dein|sein|ihr|unser|eur|dies|jen|jed|manch)(?:em|er)';
const GR2_SPAN_WORD = 'den|die|das|alle|(?:ein|kein|mein|dein|sein|ihr|unser|eur|dies|jen|jed|manch)(?:en|e|es)?';
const gr2PostpositionGroup = (article, words) =>
  `(?<![\\p{L}\\p{M}\\-])(?<!(?<![\\p{L}\\p{M}\\-])(?:${GR2_PREPOSITION})[ \\t]+)(?:${article})(?:[ \\t]+\\p{Ll}[\\p{L}\\p{M}\\-]*){0,2}[ \\t]+\\p{Lu}[\\p{L}\\p{M}\\-]*[ \\t]+(?:${words})`;
const GR2_POSTPOSITION_AT_END = new RegExp(
  `(?:${gr2PostpositionGroup(GR2_DATIVE_WORD, 'nach')}|${gr2PostpositionGroup(GR2_SPAN_WORD, 'über|durch')})[ \\t]*$`,
  'u'
);
function runW6Gr2Rules(text, { add, enabled, coreLeads = () => false }) {
  const restOf = (end) => text.slice(end).split(/[.!?;:,„“"()\n]/u)[0];
  const clauseBefore = (start) =>
    text
      .slice(0, start)
      .split(/[.!?;:,„“"()\n]/u)
      .at(-1);
  // The words behind an inserted clause that the dative phrase closes: "<phrase>, <insertion>, <part>." with nothing between.
  const behindInsertion = (end) => {
    const parts = text
      .slice(end)
      .split(/[.!?;:\n]/u)[0]
      .split(',');
    return parts.length >= 3 && parts[0].trim() === '' ? parts[2] : null;
  };
  const directionElsewhere = (start, end) =>
    GR2_OWN_DIRECTION.test(gr2OwnRest(restOf(end))) ||
    GR2_DIRECTION.test(gr2LowerFirst(gr2OwnClauseBefore(clauseBefore(start)))) ||
    GR2_DIRECTION_ONLY.test(behindInsertion(end) ?? '-');
  const particleAtEnd = (end) => {
    const rest = gr2OwnRest(restOf(end));
    return GR2_PARTICLE_AT_END.test(rest) && !GR2_POSTPOSITION_AT_END.test(rest);
  };
  if (enabled('DB-DE-GRAMMAR-0017')) {
    for (const m of text.matchAll(GR2_PLACE_RX)) {
      const g = m.groups,
        gender = GR2_GENDER.get(g.noun),
        acc = GR2_CASE[gender].dat[g.art];
      if (!acc || g.between.trim() === '' || GR2_BETWEEN_BAD.test(g.between)) continue;
      const end = m.index + m[0].length;
      if (GR2_REST_BAD.test(restOf(end)) || particleAtEnd(end) || directionElsewhere(m.index, end)) continue;
      const start = m.index + g.verb.length + g.between.length + g.sp1.length;
      add(
        'DB-DE-GRAMMAR-0017',
        start,
        end,
        'Nach einem Verb des Stellens oder Legens mit Ziel steht die Wechselpräposition mit Akkusativ.',
        [`${g.prep} ${acc} ${g.noun}`],
        0.85
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0018')) {
    for (const m of text.matchAll(GR2_POSITION_RX)) {
      const g = m.groups,
        gender = GR2_GENDER.get(g.noun),
        dat = GR2_CASE[gender].acc[g.art];
      // Position verbs take no object: "hing das Bildnis an die Wand" (transitive) is not a position.
      if (!dat || g.between.trim() !== '' || GR2_BETWEEN_BAD.test(g.between)) continue;
      const end = m.index + m[0].length;
      if (GR2_REST_BAD.test(restOf(end))) continue;
      const start = m.index + g.verb.length + g.between.length + g.sp1.length;
      add(
        'DB-DE-GRAMMAR-0018',
        start,
        end,
        'Bei einem Verb des Liegens, Stehens oder Sitzens mit Ort steht die Wechselpräposition mit Dativ.',
        [`${g.prep} ${dat} ${g.noun}`],
        0.85
      );
    }
  }
  if (enabled('DB-DE-COMMA-0007')) {
    // The noun must stand inside a sentence: a capitalised preposition or pronoun at a sentence start is not a noun.
    const midSentence = (index) =>
      index > 0 && /[\p{L}\p{N},;]\s*$/u.test(text.slice(0, index)) && !/\n[ \t]*$/u.test(text.slice(0, index));
    // A preposition directly before the noun ("nach Ablauf welcher", "auf Grund welcher") moves the comma before the
    // preposition, so the word-level rule stays silent there.
    const prevWord = (index) => (text.slice(0, index).match(/(\p{L}+)[ \t]+$/u) ?? [])[1]?.toLowerCase();
    // The branch for dessen, deren and welch- is a named part: the core leads it when its rule runs (responsibility table). "denen" with a
    // subject pronoun stays here.
    const relativeWordLed = coreLeads('DB-DE-COMMA-0007/dessen-deren-welch');
    for (const m of text.matchAll(GR2_REL_WORD_RX)) {
      if (relativeWordLed && (m.groups.rel || m.groups.rel3)) continue;
      const noun = m.groups.noun;
      if (GR2_RELATIVE_EXCLUDED.has(noun) || GR2_FUNCTION_WORDS.has(noun.toLowerCase()) || !midSentence(m.index))
        continue;
      if (GR2_FUNCTION_WORDS.has(prevWord(m.index))) continue;
      // P6a (Beurteilung DB-DE-COMMA-0007): "…fragten, welche Pflanze welche andere …" nach einem Verb des Fragens ist eine indirekte Frage,
      // keine Relativkonstruktion. Eine Relativkette nach einem Nomen (…Halle, welchen Klan welchen …) bleibt geprüft.
      const fragend = (index) => {
        const vor = text
          .slice(0, index)
          .replace(/\s+$/u, '')
          .replace(/\p{L}+$/u, '')
          .replace(/[\s,]+$/u, '');
        return /^(frag|wuss|wiss|überleg|erfuhr|erkund|bedacht|zweifel|erklär|zeig|beschreib|erzähl|verrat|versteh|bestimm|entscheid|herausfind|erfahr|klär|prüf|erläut|schilder|erinner|weiß|weiss|sag)/u.test(
          (vor.match(/\p{L}+$/u) ?? [''])[0].toLowerCase()
        );
      };
      if (/^welch/u.test(prevWord(m.index) ?? '') && fragend(m.index)) continue;
      add(
        'DB-DE-COMMA-0007',
        m.index,
        m.index + m[0].length,
        GR2_RELATIVE_NOTE,
        [`${noun}, ${m[0].slice(noun.length + m.groups.sp.length)}`],
        0.85,
        m.groups.rel || m.groups.rel3 ? { part: 'dessen-deren-welch' } : undefined
      );
    }
    for (const m of text.matchAll(GR2_REL_ART_RX)) {
      const g = m.groups;
      if (GR2_RELATIVE_EXCLUDED.has(g.noun) || GR2_FUNCTION_WORDS.has(g.noun.toLowerCase()) || !midSentence(m.index))
        continue;
      // "der sie umgebenden Luft": article, pronoun and an attributive participle form a noun phrase, not a relative clause.
      if (/^[ \t]+\p{Ll}*nd(?:e|en|er|em|es)?(?![\p{L}\p{M}])/u.test(text.slice(m.index + m[0].length))) continue;
      add(
        'DB-DE-COMMA-0007',
        m.index,
        m.index + m[0].length,
        GR2_RELATIVE_NOTE,
        [`${g.noun}, ${g.prep}${g.art} ${g.pron}`],
        0.85
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0016')) {
    for (const m of text.matchAll(GR2_TOT_PRED_RX))
      add(
        'DB-DE-ORTHO-0016',
        m.index + m[0].length - m.groups.w.length,
        m.index + m[0].length,
        '„tot“ ist das Adjektiv nach „sein“, „werden“ oder „bleiben“.',
        ['tot'],
        0.85
      );
    for (const m of text.matchAll(GR2_TOT_PRED_CAP_RX))
      add(
        'DB-DE-ORTHO-0016',
        m.index + m[0].length - m.groups.w.length,
        m.index + m[0].length,
        '„tot“ ist das Adjektiv und wird kleingeschrieben.',
        ['tot'],
        0.85
      );
    for (const m of text.matchAll(GR2_TOT_ART_RX))
      add(
        'DB-DE-ORTHO-0016',
        m.index + m[0].length - m.groups.w.length,
        m.index + m[0].length,
        '„Tod“ ist hier das Substantiv und wird großgeschrieben.',
        ['Tod'],
        0.85
      );
    for (const m of text.matchAll(GR2_TOT_SENT_RX)) {
      const before = text.slice(0, m.index);
      if (m.index > 0 && !/[.!?…]\s*$/u.test(before) && !/\n[ \t]*$/u.test(before)) continue;
      add(
        'DB-DE-ORTHO-0016',
        m.index + m[0].length - m.groups.w.length,
        m.index + m[0].length,
        '„Tod“ ist hier das Substantiv und wird großgeschrieben.',
        ['Tod'],
        0.85
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0017')) {
    for (const m of text.matchAll(GR2_TAUSEND_RX)) {
      const n = m.groups.n;
      add(
        'DB-DE-ORTHO-0017',
        m.index,
        m.index + m[0].length,
        'Zahlwörter mit „tausend“ werden zusammengeschrieben.',
        [n === 'hundert' ? 'hunderttausend' : `${n}tausend`],
        0.9,
        gr2IsClockHour(text, m.index, n) ? AS_HINT : undefined
      );
    }
    for (const m of text.matchAll(GR2_HUNDERT_RX)) {
      add(
        'DB-DE-ORTHO-0017',
        m.index,
        m.index + m[0].length,
        'Zahlwörter mit „hundert“ werden zusammengeschrieben.',
        [`${m.groups.n}hundert`],
        0.9,
        gr2IsClockHour(text, m.index, m.groups.n) ? AS_HINT : undefined
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0018')) {
    for (const m of text.matchAll(GR2_MAL_WORD_RX)) {
      const particlePossible = GR2_MAL_DETERMINERS.has(m.groups.lead);
      add(
        'DB-DE-ORTHO-0018',
        m.index + m[0].length - m.groups.mal.length,
        m.index + m[0].length,
        particlePossible
          ? '„Mal“ ist nach diesem Wort meist ein Substantiv und wird dann großgeschrieben. Als Partikel („Nimm dieses mal.“) bleibt „mal“ klein.'
          : '„Mal“ ist nach dieser Wortgruppe ein Substantiv und wird großgeschrieben.',
        ['Mal'],
        0.9,
        particlePossible ? AS_HINT : undefined
      );
    }
    for (const m of text.matchAll(GR2_MAL_DIGIT_RX))
      add(
        'DB-DE-ORTHO-0018',
        m.index,
        m.index + m[0].length,
        'Nach der Ordinalzahl ist „Mal“ ein Substantiv und wird großgeschrieben.',
        [`${m.groups.d}. Mal`],
        0.9
      );
  }
  if (enabled('DB-DE-ORTHO-0019')) {
    for (const m of text.matchAll(GR2_UHR_RX))
      add(
        'DB-DE-ORTHO-0019',
        m.index + m[0].length - 3,
        m.index + m[0].length,
        '„Uhr“ ist ein Substantiv und wird großgeschrieben.',
        ['Uhr'],
        0.9
      );
  }
  if (enabled('DB-DE-ORTHO-0020')) {
    for (const [re, to] of GR2_CLOSED_LIST) {
      for (const m of text.matchAll(re))
        add(
          'DB-DE-ORTHO-0020',
          m.index,
          m.index + m[0].length,
          'Für diese Verbindung gilt die übliche Schreibung aus der Liste.',
          [typeof to === 'function' ? to(m) : to],
          0.9
        );
    }
  }
  if (enabled('DB-DE-ORTHO-0021')) {
    for (const m of text.matchAll(GR2_HYPHEN_DIGIT_RX))
      add(
        'DB-DE-ORTHO-0021',
        m.index,
        m.index + m[0].length,
        'Bei einer Ziffer steht vor dieser Endung ein Bindestrich.',
        [`${m.groups.d}-${m.groups.w}`],
        0.9
      );
    for (const m of text.matchAll(GR2_HYPHEN_WORD_RX)) {
      // Without an article word before it the number word can count the noun ("standen zwei jährige Fohlen"): a hint, not an error.
      const onePhrase = gr2AfterArticleWord(text, m.index);
      add(
        'DB-DE-ORTHO-0021',
        m.index,
        m.index + m[0].length,
        onePhrase
          ? 'Ausgeschriebene Zahlwörter werden mit dieser Endung zusammengeschrieben.'
          : 'Nennt das Zahlwort das Alter oder die Dauer, wird es mit dieser Endung zusammengeschrieben („zweijährige Fohlen“). Zählt es das Nomen („zwei jährige Fohlen“), bleibt es getrennt.',
        [`${m.groups.n}${m.groups.w}`],
        0.9,
        onePhrase ? undefined : AS_HINT
      );
    }
  }
  if (enabled('DB-TYPO-0013')) {
    for (const m of text.matchAll(GR2_UNIT_RX))
      add(
        'DB-TYPO-0013',
        m.index,
        m.index + m[0].length,
        'Zwischen Zahl und Einheit steht ein Leerzeichen.',
        [`${m.groups.num} ${m.groups.unit}`],
        0.8
      );
    for (const m of text.matchAll(GR2_DATE_DOT_RX))
      add(
        'DB-TYPO-0013',
        m.index,
        m.index + m[0].length,
        'Nach einer Zahl mit Punkt folgt ein Leerzeichen vor dem Wort.',
        [`${m.groups.d}. ${m.groups.word}`],
        0.8
      );
    for (const m of text.matchAll(GR2_DATE_MONTH_RX)) {
      const d = Number(m.groups.d);
      if (d < 1 || d > 31) continue;
      add(
        'DB-TYPO-0013',
        m.index,
        m.index + m[0].length,
        'Nach der Tageszahl steht ein Punkt vor dem Monatsnamen.',
        [`${d}. ${m.groups.month}`],
        0.85
      );
    }
  }
}

// ---------------------------------------------------------------- W6 GR3 (agent GR3): participle or adjective group with a demonstrative
// Obligatory comma (Amtliches Regelwerk 2024 § 72 E1, see DB-DE-COMMA-0008): a group announced ("So, vom Lärm geweckt, ging …")
// or resumed ("Vom Lärm geweckt, so ging …") by a demonstrative word is set off by commas. This module has no morphology
// access (the injected morphology dictionary is used only by german-syntax.mjs), so the participle test is a shape check
// plus closed exclusions. Narrow on purpose: a sentence start, 2–8 words without comma or sentence break inside the group,
// a closed list of demonstratives, and a closed list of finite verbs directly after the demonstrative. Optional commas
// after an initial participle group without a demonstrative stay silent; so does "So gesehen ist …" (one word, no article).
const GR3_WORD_RX = /[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu;
const GR3_SPACE_ONLY = /^[ \t]+$/u;
const GR3_SENTENCE_SEP = /[.!?…\n„“”«»"]/u;
const GR3_RESUME_WORDS = new Set([
  'so',
  'damit',
  'dadurch',
  'darauf',
  'daran',
  'dazu',
  'deshalb',
  'deswegen',
  'dabei',
  'danach',
  'daraufhin',
  'dafür',
  'dagegen',
  'das',
]);
const GR3_FINITE = new Set([
  'ging',
  'kam',
  'sah',
  'blieb',
  'stand',
  'saß',
  'lief',
  'nahm',
  'setzte',
  'sagte',
  'fragte',
  'wusste',
  'dachte',
  'war',
  'ist',
  'wurde',
  'hatte',
  'hat',
  'wollte',
  'konnte',
  'musste',
  'sprach',
  'schien',
  'zog',
  'fiel',
  'rief',
  'lachte',
  'nickte',
  'schwieg',
  'schaute',
  'öffnete',
  'schloss',
  'griff',
  'trat',
  'stieg',
  'ließ',
  'machte',
  'tat',
  'hob',
  'wandte',
  'drehte',
  'lächelte',
  'seufzte',
  'starrte',
  'folgte',
  'bemerkte',
  'wartete',
  'geht',
  'kommt',
  'sieht',
  'bleibt',
  'steht',
  'sitzt',
  'liegt',
  'sagt',
  'fragt',
  'nimmt',
  'setzt',
  'wird',
  'kann',
  'muss',
  'will',
  'soll',
  'sind',
  'waren',
  'lag',
  'hing',
  'wirkte',
  'klang',
  'roch',
  'blickte',
  'sprang',
  'rannte',
  'flog',
  'zitterte',
  'gab',
  'schrieb',
  'las',
  'verschwand',
  'erschien',
]);
const GR3_GROUP_BAD = new Set([
  'er',
  'sie',
  'es',
  'ich',
  'du',
  'wir',
  'ihr',
  'man',
  'und',
  'oder',
  'aber',
  'dass',
  'weil',
  'wenn',
  'als',
  'ob',
  'denn',
  'sondern',
  'doch',
  'so',
  'damit',
]);
// Words with a participle shape that are finite forms, infinitives, adverbs or inflected ordinals.
const GR3_NOT_PARTICIPLE = new Set([
  'gegen',
  'geben',
  'gehen',
  'gelten',
  'gelingen',
  'gewinnen',
  'geht',
  'gilt',
  'gibt',
  'gerät',
  'gelingt',
  'gehört',
  'geschieht',
  'gefällt',
  'genügt',
  'gesteht',
  'gelangt',
  'genießt',
  'erst',
  'ernst',
  'erneut',
  'ersten',
  'letzten',
  'nächsten',
  'anderen',
  'ganzen',
  'gewissen',
  'bestimmten',
  'verschiedenen',
  'zweiten',
  'dritten',
  'vierten',
  'fünften',
  'sechsten',
  'siebten',
  'achten',
  'neunten',
  'zehnten',
  'bekannten',
  'besten',
  'meisten',
  'einzelnen',
  'beiden',
]);
const GR3_PARTICIPLE_RX =
  /^(?:ge\p{Ll}+(?:t|en)|(?:ver|be|zer|ent|emp|er|durch|über|unter|um)\p{Ll}+(?:t|en)|\p{Ll}{3,}end)$/u;
const GR3_ADJ_HEADS = new Set([
  'müde',
  'verwundert',
  'erschöpft',
  'traurig',
  'glücklich',
  'hungrig',
  'ratlos',
  'stumm',
  'verloren',
  'bereit',
  'froh',
  'wütend',
  'ängstlich',
  'nervös',
  'überrascht',
  'gespannt',
  'besorgt',
  'blass',
  'bleich',
  'nass',
  'erleichtert',
  'enttäuscht',
  'erstaunt',
  'entsetzt',
  'verzweifelt',
  'schweigend',
  'lächelnd',
  'weinend',
  'lachend',
  'zitternd',
  'stolz',
  'dankbar',
  'neugierig',
  'erfreut',
  'gerührt',
  'erschrocken',
  'verängstigt',
  'beschämt',
  'durstig',
  'ohnmächtig',
  'ermüdet',
  'durchnässt',
  'durchfroren',
  'geduldig',
  'gelassen',
]);
// Nominative articles (der, die, das, ein, eine) are left out: "Der Hund bewacht das ist …" starts with a subject.
const GR3_PREP_ART = new Set([
  'vom',
  'von',
  'aus',
  'mit',
  'ohne',
  'in',
  'im',
  'am',
  'an',
  'auf',
  'bei',
  'unter',
  'über',
  'durch',
  'nach',
  'zu',
  'zum',
  'zur',
  'für',
  'gegen',
  'wegen',
  'trotz',
  'den',
  'dem',
  'einem',
  'einen',
  'seinem',
  'seinen',
  'ihrem',
  'ihren',
  'diesem',
  'diesen',
]);
const GR3_NOTE_RESUMED =
  'Nach der Partizip- oder Adjektivgruppe am Satzanfang steht ein Komma, bevor das hinweisende Wort den Satz wieder aufnimmt.';
const GR3_NOTE_ANNOUNCED = 'Die Partizip- oder Adjektivgruppe, die „So“ ankündigt, wird durch Kommas abgetrennt.';
// Only lowercase forms count: a capitalised word in the group tail is a noun ("am bloßen Gedanken daran").
const gr3IsParticiple = (word) => {
  const w = word.toLowerCase();
  return word === w && !GR3_NOT_PARTICIPLE.has(w) && GR3_PARTICIPLE_RX.test(w);
};
function runW6Gr3Rules(text, { add, enabled }) {
  if (!enabled('DB-DE-COMMA-0008')) return;
  const words = [...text.matchAll(GR3_WORD_RX)].map((m) => ({
    w: m[0],
    lower: m[0].toLowerCase(),
    s: m.index,
    e: m.index + m[0].length,
  }));
  const sepBefore = (k) => (k === 0 || k >= words.length ? '' : text.slice(words[k - 1].e, words[k].s));
  const starts = (k) => k === 0 || GR3_SENTENCE_SEP.test(sepBefore(k));
  const spaced = (k) => k > 0 && GR3_SPACE_ONLY.test(sepBefore(k));
  for (let i = 0; i < words.length; i++) {
    if (!starts(i)) continue;
    // Resumed: [group words i..d-1] [demonstrative d] [finite verb d+1], no comma before the demonstrative.
    for (let d = i + 1; d < words.length && d <= i + 8; d++) {
      if (d - 1 > i && !spaced(d - 1)) break;
      if (GR3_GROUP_BAD.has(words[d - 1].lower) || GR3_FINITE.has(words[d - 1].lower)) break;
      if (d + 1 >= words.length || d - i < 2 || !spaced(d) || !spaced(d + 1)) continue;
      if (!GR3_RESUME_WORDS.has(words[d].lower) || !GR3_FINITE.has(words[d + 1].lower)) continue;
      const head = words[i].lower,
        last = words[d - 1];
      if (!(GR3_ADJ_HEADS.has(head) || (GR3_PREP_ART.has(head) && gr3IsParticiple(last.w)))) continue;
      add('DB-DE-COMMA-0008', last.s, words[d].e, GR3_NOTE_RESUMED, [`${last.w}, ${words[d].w}`], 0.85);
    }
    // Announced: "So," [group words i+1..d-1 starting with a preposition or article, ending with a participle] [finite verb d]. Only with the comma
    // after "So" already set: then the group is marked as an insertion and needs its second comma ("So, vom Lärm geweckt ging"). Without any comma
    // ("So von allen verlassen blieb ihm nur die Flucht.") the comma is free (Amtliches Regelwerk 2024 § 72 E3), so nothing is reported.
    if (words[i].w !== 'So' || sepBefore(i + 1) !== ', ') continue;
    const firstOk = (k) => k === i + 1 || spaced(k);
    for (let d = i + 2; d < words.length && d <= i + 8; d++) {
      if (!firstOk(d - 1)) break;
      if (GR3_GROUP_BAD.has(words[d - 1].lower) || GR3_FINITE.has(words[d - 1].lower)) break;
      if (d - 1 - i < 2 || !spaced(d) || !GR3_FINITE.has(words[d].lower)) continue;
      if (!GR3_PREP_ART.has(words[i + 1].lower) || !gr3IsParticiple(words[d - 1].w)) continue;
      add(
        'DB-DE-COMMA-0008',
        words[d - 1].s,
        words[d].e,
        GR3_NOTE_ANNOUNCED,
        [`${words[d - 1].w}, ${words[d].w}`],
        0.85
      );
    }
  }
}

// ---------------------------------------------------------------- W6 RR (agent RR): extended zu-infinitive group, DB-DE-COMMA-0009
// Obligatory comma (Amtliches Regelwerk 2024 § 73 E1): an extended zu-infinitive group that depends on a noun or on a
// demonstrative is set off by a comma. A non-extended group ("den Plan zu reisen") is optional under § 73 E2 and stays
// silent. Frames: (a) a closed noun list plus determiner, then an adverb and the group ("den Plan, morgen zu reisen");
// (b1) a sentence-initial demonstrative plus adverb and group, then a finite verb ("Darauf, endlich anzukommen, hatte …");
// (b2) a mid-sentence demonstrative plus adverb and group that ends the clause ("daran, endlich aufzugeben").
// Closed lists only, no morphology, group must end at a sentence end or a comma: precision first.
const RR9_WORD_RX = /[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu;
const RR9_SPACE_ONLY = /^[ \t]+$/u;
const RR9_SENTENCE_SEP = /[.!?…\n„“”«»"]/u;
const RR9_NOUNS = new Set([
  'Plan',
  'Absicht',
  'Versuch',
  'Wunsch',
  'Mut',
  'Zeit',
  'Lust',
  'Gelegenheit',
  'Möglichkeit',
  'Recht',
  'Pflicht',
  'Angst',
  'Hoffnung',
  'Entschluss',
  'Idee',
  'Gedanke',
  'Vorhaben',
  'Bestreben',
  'Versprechen',
  'Verlangen',
  'Vorsatz',
  'Bereitschaft',
  'Fähigkeit',
  'Entscheidung',
  'Chance',
  'Aussicht',
  'Ziel',
  'Anlass',
  'Erlaubnis',
  'Befehl',
  'Auftrag',
  'Neigung',
  'Drang',
  'Anspruch',
  'Bemühen',
  'Bedürfnis',
  'Aufgabe',
  'Freude',
  'Versuchung',
  'Anstalt',
  'Wille',
]);
const RR9_DET = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'mein',
  'meine',
  'meinen',
  'meinem',
  'dein',
  'deine',
  'deinen',
  'deinem',
  'sein',
  'seine',
  'seinen',
  'seinem',
  'seiner',
  'ihr',
  'ihre',
  'ihren',
  'ihrem',
  'unser',
  'unsere',
  'unseren',
  'unserem',
  'dieser',
  'diese',
  'diesen',
  'diesem',
  'dieses',
  'jeder',
  'jede',
  'jeden',
  'jedem',
  'aus',
  'mit',
  'bei',
]);
const RR9_DEM_ANNOUNCE = new Set(['darauf', 'daran', 'damit', 'dazu', 'darüber', 'davon']);
// Words that open an infinitive group themselves (closed class, Amtliches Regelwerk 2024 § 75 (1)): the comma stands before them, and a demonstrative
// inside their group does not announce a second group ("…, um damit endlich aufzuschließen", "…, ohne darauf weiter zu achten").
const RR9_GROUP_OPENERS = new Set(['um', 'ohne', 'statt', 'anstatt', 'außer', 'als']);
// Personal pronouns that are a subject in every use (closed class: the forms that are nominative only). An infinitive group has no subject, so
// such a pronoun between a first word and the demonstrative shows a clause of its own ("Um Mitternacht dachte er nicht daran …").
const RR9_SUBJECT_PRONOUNS = new Set(['ich', 'du', 'er', 'wir', 'man']);
const RR9_ADV = new Set([
  'morgen',
  'heute',
  'gestern',
  'übermorgen',
  'bald',
  'endlich',
  'sofort',
  'heimlich',
  'selbst',
  'allein',
  'wieder',
  'gern',
  'gerne',
  'ganz',
  'doch',
  'noch',
  'weiter',
  'wirklich',
  'ernsthaft',
  'ehrlich',
  'zumindest',
  'schnell',
  'rechtzeitig',
  'persönlich',
  'allmählich',
  'plötzlich',
  'bewusst',
  'absichtlich',
  'einfach',
  'unbedingt',
  'dort',
  'hier',
  'dann',
  'jetzt',
  'zuerst',
  'erneut',
  'leise',
  'früh',
  'spät',
  'gleich',
  'sicher',
  'gründlich',
  'genau',
  'ruhig',
  'lieber',
  'besser',
  'erst',
  'zusammen',
]);
// Words that look like "zu + -en" but are not infinitives (adjective forms, function words).
const RR9_NOT_INF = new Set([
  'gern',
  'schon',
  'nun',
  'ein',
  'kein',
  'man',
  'den',
  'einen',
  'einem',
  'einer',
  'wenn',
  'dann',
  'denn',
  'eben',
  'wen',
  'wann',
  'guten',
  'vielen',
  'allen',
  'anderen',
  'ersten',
  'letzten',
  'neuen',
  'alten',
  'großen',
  'kleinen',
  'beiden',
  'wenigen',
  'hohen',
  'langen',
  'ganzen',
  'besten',
]);
const RR9_INF_TOKEN = /^\p{Ll}+(?:en|n)$/u;
// Separable verbs in one token ("anzukommen", "aufzugeben", "zurückzukommen").
const RR9_SEP_INF =
  /^(?:an|auf|ab|aus|bei|ein|fest|fort|frei|her|hin|hinzu|los|mit|nach|um|vor|vorbei|weg|zurück|dar|heim|teil|zusammen|statt|dran|drauf|hervor|hinaus|wieder|zurecht)zu\p{Ll}+(?:en|n)$/u;
const RR9_FINITE = new Set([
  'hatte',
  'hat',
  'habe',
  'hatten',
  'haben',
  'war',
  'ist',
  'sind',
  'waren',
  'wird',
  'werden',
  'wurde',
  'bleibt',
  'blieb',
  'kam',
  'kommt',
  'ging',
  'geht',
  'hofft',
  'hoffte',
  'konnte',
  'kann',
  'muss',
  'musste',
  'wollte',
  'will',
  'soll',
  'sollte',
  'würde',
  'wäre',
  'schien',
  'scheint',
  'gelang',
  'gelingt',
  'fiel',
  'dachte',
  'denkt',
  'gab',
  'gibt',
  'fehlte',
  'reichte',
  'bedeutete',
  'lag',
  'liegt',
  'sah',
  'sieht',
  'lief',
  'nahm',
  'nimmt',
  'stand',
  'steht',
  'saß',
  'sitzt',
  'brauchte',
]);
// RK24 P7: Steht vor dem Nomen ein Verb, das selbst einen zu-Infinitiv regiert ("versuchte die Chance sofort zu nutzen"), ist das Nomen Objekt des Infinitivs; kein Befund.
const RR9_REGENT_RX =
  /^(?:versuch|beschl(?:o|ie)ss|beschließ|plan|hoff|wünsch|vergaß|vergess|wag|begann|beginn|fing|fang|bedau|bereu|beabsichtig|erwart|befürcht|ablehn|verlang)/u;
const RR9_NOTE_NOUN =
  'Die erweiterte Infinitivgruppe mit „zu“ hängt vom Substantiv ab und wird durch ein Komma abgetrennt.';
const RR9_NOTE_ANNOUNCED =
  'Die erweiterte Infinitivgruppe nach dem hinweisenden Wort am Satzanfang wird durch Kommas abgetrennt.';
const RR9_NOTE_MID =
  'Die erweiterte Infinitivgruppe, auf die das hinweisende Wort verweist, wird durch ein Komma abgetrennt.';
function runW6RrRules(text, { add, enabled, coreLeads = () => false }) {
  if (!enabled('DB-DE-COMMA-0009')) return;
  const words = [...text.matchAll(RR9_WORD_RX)].map((m) => ({
    w: m[0],
    lower: m[0].toLowerCase(),
    s: m.index,
    e: m.index + m[0].length,
  }));
  const sepBefore = (k) => (k === 0 ? '' : text.slice(words[k - 1].e, words[k].s));
  const starts = (k) => k === 0 || RR9_SENTENCE_SEP.test(sepBefore(k));
  const spaced = (k) => k > 0 && k < words.length && RR9_SPACE_ONLY.test(sepBefore(k));
  const lowerWord = (k) => k < words.length && words[k].w === words[k].lower;
  // Group starting at word k: optional adverb, then "zu" + infinitive (or one separable infinitive token).
  // Returns { adv, end } or null. Only lowercase words count.
  const group = (k) => {
    if (k >= words.length || !lowerWord(k)) return null;
    let j = k,
      adv = false;
    if (RR9_ADV.has(words[j].lower)) {
      if (!spaced(j + 1)) return null;
      adv = true;
      j++;
    }
    if (j >= words.length || !lowerWord(j)) return null;
    let last = null;
    if (words[j].lower === 'zu') {
      if (
        j + 1 < words.length &&
        spaced(j + 1) &&
        lowerWord(j + 1) &&
        RR9_INF_TOKEN.test(words[j + 1].lower) &&
        !RR9_NOT_INF.has(words[j + 1].lower)
      )
        last = j + 1;
    } else if (RR9_SEP_INF.test(words[j].lower)) last = j;
    if (last === null) return null;
    return { adv, end: words[last].e };
  };
  const closes = (end) => /^[ \t]*(?:[.!?;:,)]|$|\n)/u.test(text.slice(end));
  // The demonstrative at word k stands in a group that one of RR9_GROUP_OPENERS opens. The opener is the word directly before it, or the first word
  // of the stretch since the last comma or sentence mark. Such a first word opens a group when the stretch hangs on the clause before it by a comma
  // ("…, um sich damit endlich abzufinden.") or when it starts the sentence and the main clause follows the group after a comma ("Um sich damit
  // endlich abzufinden, …"); "Als Kind dachte er nicht daran endlich aufzugeben." is no such group.
  // The same first word is a preposition or a comparison word when a clause of its own stands between it and the demonstrative ("Um Mitternacht
  // dachte er nicht daran endlich aufzugeben, sondern blieb."): an infinitive group has neither a finite verb nor a subject. The evidence is the
  // one this rule has: a finite form of RR9_FINITE (not after "zu", where it is the infinitive) or a pronoun that is a subject in every use.
  const clauseBetween = (from, to) => {
    for (let j = from; j < to; j++) {
      if (RR9_SUBJECT_PRONOUNS.has(words[j].lower)) return true;
      if (RR9_FINITE.has(words[j].lower) && words[j - 1].lower !== 'zu') return true;
    }
    return false;
  };
  const insideOpenedGroup = (k, groupEnd) => {
    if (RR9_GROUP_OPENERS.has(words[k - 1].lower)) return true;
    let first = k;
    while (first > 0 && spaced(first)) first--;
    if (first === k || !RR9_GROUP_OPENERS.has(words[first].lower)) return false;
    if (clauseBetween(first + 1, k)) return false;
    return sepBefore(first).includes(',') || /^[ \t]*,/u.test(text.slice(groupEnd));
  };
  // (a) noun frame: "den Plan morgen zu reisen" -> "den Plan, morgen zu reisen". A named part: the core leads it when its rules run.
  for (let i = 1; i < words.length && !coreLeads('DB-DE-COMMA-0009/noun-frame'); i++) {
    const n = words[i];
    if (!RR9_NOUNS.has(n.w) || !RR9_DET.has(words[i - 1].lower) || !spaced(i)) continue;
    if (!spaced(i + 1)) continue;
    if ((i >= 2 && RR9_REGENT_RX.test(words[i - 2].lower)) || (i >= 3 && RR9_REGENT_RX.test(words[i - 3].lower)))
      continue;
    const g = group(i + 1);
    if (!g || !g.adv || !closes(g.end)) continue;
    add('DB-DE-COMMA-0009', n.s, words[i + 1].e, RR9_NOTE_NOUN, [`${n.w}, ${words[i + 1].w}`], 0.8, {
      part: 'noun-frame',
    });
  }
  // (b) demonstrative frame
  for (let i = 0; i < words.length; i++) {
    const d = words[i];
    if (!RR9_DEM_ANNOUNCE.has(d.lower)) continue;
    if (starts(i) && d.w !== d.lower) {
      // (b1) "Darauf endlich anzukommen hatte er gehofft" -> "Darauf, endlich anzukommen, hatte er gehofft"
      if (!spaced(i + 1)) continue;
      const g = group(i + 1);
      if (!g || !g.adv) continue;
      const f = words.findIndex((x) => x.e === g.end);
      if (f < 0 || f + 1 >= words.length || !spaced(f + 1) || !RR9_FINITE.has(words[f + 1].lower)) continue;
      add('DB-DE-COMMA-0009', d.s, g.end, RR9_NOTE_ANNOUNCED, [`${d.w}, ${text.slice(words[i + 1].s, g.end)},`], 0.8);
      continue;
    }
    if (i > 0 && spaced(i) && d.w === d.lower) {
      // (b2) "Er dachte nicht daran endlich aufzugeben." -> "daran, endlich aufzugeben"
      if (!spaced(i + 1)) continue;
      const g = group(i + 1);
      if (!g || !g.adv || !closes(g.end) || insideOpenedGroup(i, g.end)) continue;
      add('DB-DE-COMMA-0009', d.s, words[i + 1].e, RR9_NOTE_MID, [`${d.w}, ${words[i + 1].w}`], 0.8);
    }
  }
}
