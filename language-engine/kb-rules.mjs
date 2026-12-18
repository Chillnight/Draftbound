import { FINITE_CLAUSE_FORMS as KB_ASIDE_FINITE } from './finite-clause-forms.mjs';
// W6 GR5 (agent GR5, knowledge catalogue gaps from reviews/KB/gaps.json): narrow German rules.
// Every rule is a closed list or a closed pattern with explicit exclusions. Precision is measured on Tatoeba and on the
// clean Wiktionary sentences (reviews/GR5/precision). Rules learned from references are written in own words.
// Offsets are UTF-16. runKbRules is called from runAdditionalRules inside the German branch; the definitions are
// spread into ADDITIONAL_RULES so that the add() helper finds their metadata.
import { redeZustandBei } from './dialect-dialogue.mjs'; // F8: the one speech run
const KB_PROFILES = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
const kbDefinition = (id, category, description, explanation, extra = {}) => ({
  id,
  version: 1,
  language: 'de',
  category,
  severity: 'warning',
  profiles: KB_PROFILES,
  description,
  explanation,
  source: 'Draftbound closed-list heuristic (agent GR5, KB gap)',
  documentationId: id,
  autoFixSafety: 'REVIEW_REQUIRED',
  ...extra,
});
const RFDR = 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf';

export const KB_RULE_DEFINITIONS = [
  kbDefinition(
    'DB-DE-GRAMMAR-0019',
    'GRAMMAR',
    'Akkusativpronomen nach Dativverb',
    'Nach einem Verb mit Dativobjekt steht die Dativform. „ihn“ ist Akkusativ; das Dativobjekt heißt „ihm“ („Ich helfe ihm.“). Die Regel meldet nur „ihn“ direkt nach einer festen Liste von Dativverben.',
    { source: 'Draftbound closed-list rule (Kasusrektion der Dativverben; kein Paragraf im Amtlichen Regelwerk 2024)' }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0020',
    'GRAMMAR',
    'zu nach Modalverb',
    'Nach einem Modalverb (kann, muss, soll, will, darf, mag, möchte und ihren Formen) steht der reine Infinitiv ohne „zu“: „Ich kann schwimmen.“ Die Regel meldet nur ein Modalverb, „zu“ und einen Infinitiv auf -en, der nicht zu einem vorangehenden Verb gehört.',
    {
      source: 'Draftbound closed-list rule (Modalverb mit reinem Infinitiv; kein Paragraf im Amtlichen Regelwerk 2024)',
    }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0021',
    'GRAMMAR',
    'Partizip statt Ersatzinfinitiv',
    'Nach einem Modalverb im Perfekt mit abhängigem Infinitiv steht der Infinitiv, nicht das Partizip: „habe arbeiten müssen“ statt „habe gemusst arbeiten“. Die Regel meldet nur Hilfsverb, Partizip eines Modalverbs und einen folgenden Infinitiv im selben Satz ohne Komma.',
    { source: 'Draftbound closed-list rule (Ersatzinfinitiv; kein Paragraf im Amtlichen Regelwerk 2024)' }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0022',
    'GRAMMAR',
    'Dativform nach Akkusativpräposition',
    'Die Präpositionen durch, für, gegen, ohne und um verlangen den Akkusativ. „dem“ und „einem“ sind Dativformen; richtig ist „den“ bzw. „einen“ („durch den Park“). Infinitivgruppen mit „um … zu“ und feste Wendungen mit „willen“ bleiben unberührt.',
    { source: 'Draftbound closed-list rule (Kasus nach Präpositionen; kein Paragraf im Amtlichen Regelwerk 2024)' }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0023',
    'GRAMMAR',
    'als oder wie beim Vergleich',
    'Nach einem Komparativ steht „als“ („größer als“). „wie“ gehört zur Gleichheit mit „so“ („so groß wie“). Die Regel meldet nur „größer wie“-artige Verbindungen, „als wie“ und „so groß als“ aus engen Mustern.',
    {
      source:
        'Draftbound closed-list rule (Vergleichsgefüge; Duden-Hinweis zu als/wie, kein Paragraf im Amtlichen Regelwerk 2024)',
    }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0024',
    'GRAMMAR',
    'Präpositionaladverb statt „es“ für Sachen',
    'Bezieht sich eine Präposition auf eine Sache, steht das Präpositionaladverb: „daran“ statt „an es“. Bei Personen bleibt das Pronomen („an ihn“), und „es“ als Objekt eines folgenden zu-Infinitivs bleibt ebenfalls. Die Regel meldet „es“ nur nach einer festen Präpositionsliste.',
    {
      source:
        'Draftbound closed-list rule (Präpositionaladverb; Grammatik-Hinweis, kein Paragraf im Amtlichen Regelwerk 2024)',
    }
  ),
  kbDefinition(
    'DB-DE-ORTHO-0022',
    'ORTHOGRAPHY',
    'Substantiviertes Adjektiv nach etwas, nichts, viel, wenig, alles',
    'Ein Adjektiv, das nach etwas, nichts, viel, wenig, alles oder genug allein steht und wie ein Substantiv wirkt, wird großgeschrieben: „etwas Gutes“, „nichts Neues“. Steht ein Substantiv danach, bleibt das Adjektiv klein („etwas gutes Essen“). „anderes“ bleibt unberührt. Feste Wendungen wie „im Allgemeinen“ werden ebenfalls großgeschrieben.',
    {
      source:
        'Amtliches Regelwerk 2024 § 58 (substantivierte Adjektive; Beispiele „alles Gute“, „Er hat nichts/wenig/etwas/viel Bedeutendes geschrieben“)',
      reference: RFDR,
    }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0025',
    'GRAMMAR',
    'dessen oder deren nach dem Genus des Bezugsworts',
    'Das Relativpronomen richtet sich nach dem Genus des Bezugsworts: Bei Maskulinum und Neutrum steht „dessen“, bei Femininum und Plural „deren“ („die Frau, deren Hund“). Die Regel prüft nur Bezugsworte aus einer festen Liste mit eindeutigem Genus, die unmittelbar vor dem Komma stehen.',
    {
      source:
        'Draftbound closed-list rule (Genus des Bezugsworts; Grammatik-Hinweis, kein Paragraf im Amtlichen Regelwerk 2024)',
    }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0026',
    'GRAMMAR',
    'Dativ Plural ohne -n',
    'Im Dativ Plural erhält das Substantiv die Endung -n, wenn es nicht schon auf -n oder -s endet: „mit den Kindern“, „von den Häusern“. Die Regel meldet nur Plurale aus einer festen Tabelle nach Dativpräpositionen oder Dativverben.',
    { source: 'Draftbound closed-list rule (Dativ Plural; Flexionshinweis, kein Paragraf im Amtlichen Regelwerk 2024)' }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0027',
    'GRAMMAR',
    'Akkusativ nach Präpositionalobjekt-Verb',
    'Manche Verben verlangen mit ihrer Präposition einen festen Fall: „warten auf den Bus“, „hoffen auf den Sieg“. Die Regel meldet „dem“ oder „einem“ nur nach einer festen Verb-Präposition-Verbindung und vor einem Substantiv aus einer engen Liste, bei der keine Ortsangabe gemeint sein kann.',
    { source: 'Draftbound closed-list rule (Präpositionalobjekt; Rektion, kein Paragraf im Amtlichen Regelwerk 2024)' }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0028',
    'GRAMMAR',
    'Reflexivpronomen fehlt',
    'Einige Verben sind mit dem Reflexivpronomen fest verbunden: „sich freuen auf“, „sich kümmern um“, „sich bedanken für“. Die Regel meldet nur diese Verben, wenn direkt nach dem Subjekt die Präposition ohne Pronomen folgt. „erinnern an“ bleibt unberührt, weil es auch ohne Pronomen gebraucht wird.',
    {
      source:
        'Draftbound closed-list rule (reflexive Verben; Grammatik-Hinweis, kein Paragraf im Amtlichen Regelwerk 2024)',
    }
  ),
  kbDefinition(
    'DB-TYPO-0014',
    'TYPOGRAPHY',
    'Verschachtelte Anführung mit doppelten Zeichen',
    'Innerhalb einer wörtlichen Rede stehen Anführungen in einfachen Anführungszeichen („‚…‘“), nicht in doppelten. Die Regel meldet ein doppeltes Anführungszeichen, das nach einem Begleitsatz mit Doppelpunkt eine zweite wörtliche Rede einleitet.',
    {
      source: 'Amtliches Regelwerk 2024 § 79 E2 (halbe Anführungszeichen für verschachtelte Anführungen)',
      reference: RFDR,
      severity: 'suggestion',
    }
  ),
  kbDefinition(
    'DB-TYPO-0015',
    'TYPOGRAPHY',
    'Ungepaarter Gedankenstrich',
    'Eine Einschaltung mit Gedankenstrich wird durch einen zweiten Gedankenstrich geschlossen. Die Regel meldet nur einen einzelnen Gedankenstrich, der eine Einschaltung mit eigenem Verb und Komma eröffnet; ein Gedankenstrich, der einen Nachsatz ankündigt, bleibt unberührt.',
    {
      source: 'Amtliches Regelwerk 2024 § 77 (Gedankenstrich als Paar bei Einschaltungen)',
      reference: RFDR,
      severity: 'suggestion',
    }
  ),
  kbDefinition(
    'DB-DE-ORTHO-0023',
    'ORTHOGRAPHY',
    'Apostroph beim Genitiv von Namen auf s-Laut',
    'Bei Namen, die auf einen s-Laut enden, steht im Genitiv nur ein Apostroph: „Lukas’ Auto“, nicht „Lukas’s Auto“. Die Regel meldet nur Vornamen aus einer engen Liste.',
    { source: 'Amtliches Regelwerk 2024 § 80 (Apostroph; Genitiv von Namen auf s-Laut)', reference: RFDR }
  ),
  kbDefinition(
    'DB-DE-GRAMMAR-0029',
    'STYLE',
    'wegen, trotz, während mit Dativ (Stilhinweis)',
    'Die Präpositionen wegen, trotz, während und innerhalb verlangen im Standard den Genitiv („wegen des Regens“). Der Dativ mit „dem“ gilt als umgangssprachlich und ist in wörtlicher Rede unauffällig. Die Regel gibt nur einen Stilhinweis außerhalb wörtlicher Rede.',
    {
      source:
        'Duden-Grammatik zu den Genitivpräpositionen (Dativ umgangssprachlich); kein Paragraf im Amtlichen Regelwerk 2024',
      severity: 'suggestion',
      autoFixSafety: 'NO_AUTOFIX',
    }
  ),
];

// ---------------------------------------------------------------- word lists (closed)
const W = '[\\p{L}\\p{M}]';
// Capitalised and lowercase form of each word of a |-separated list (sentence-initial prepositions).
const kbCaseVariants = (list) =>
  list
    .split('|')
    .flatMap((w) => [w, w[0].toUpperCase() + w.slice(1)])
    .join('|');
const KB_DAT_VERBS =
  'helfe|hilfst|hilft|helfen|half|halfen|danke|dankst|dankt|danken|dankte|dankten|folge|folgst|folgt|folgen|folgte|folgten|gefalle|gefällst|gefällt|gefallen|gefiel|gefielen|gehöre|gehörst|gehört|gehören|gehörte|gehörten|gratuliere|gratulierst|gratuliert|gratulieren|gratulierte|gratulierten|diene|dienst|dient|dienen|diente|dienten|schadet|schaden|schadete|schadeten|ähnele|ähnelst|ähnelt|ähneln|ähnelte|ähnelten|misstraue|misstraust|misstraut|misstrauen|misstraute|misstrauten|nütze|nützt|nützen|nützte|nützten|antworte|antwortest|antwortet|antworten|antwortete|antworteten';
const KB_MODALS =
  'kann|kannst|können|könnt|muss|musst|müssen|müsst|soll|sollst|sollen|sollt|will|willst|wollen|wollt|darf|darfst|dürfen|dürft|mag|magst|mögen|mögt|möchte|möchtest|möchten|könnte|könntest|könnten|müsste|müssten|sollte|sollten|wollte|wolltest|wollten|dürfte|dürften';
// Words ending in -en after "zu" that are determiners, pronouns or adjective forms, not infinitives.
const KB_NOT_INF = new Set([
  'den',
  'dem',
  'allen',
  'vielen',
  'einen',
  'einem',
  'keinen',
  'keinem',
  'meinen',
  'deinen',
  'seinen',
  'ihren',
  'ihnen',
  'denen',
  'unseren',
  'euren',
  'jenen',
  'diesen',
  'solchen',
  'guten',
  'anderen',
  'großen',
  'kleinen',
  'beiden',
  'wenigen',
  'sämtlichen',
  'mehreren',
  'einigen',
  'welchen',
  'besten',
  'letzten',
  'ersten',
  'neuen',
  'alten',
  'langen',
  'hohen',
  'ganzen',
  'schönen',
  'teuren',
]);
// Words with the shape of a comparative that are not comparatives.
const KB_NOT_COMPARATIVE = new Set([
  'jeder',
  'jener',
  'dieser',
  'immer',
  'unter',
  'hinter',
  'über',
  'aber',
  'oder',
  'leider',
  'wieder',
  'weder',
  'munter',
  'sicher',
  'heiter',
  'teuer',
  'leer',
  'bitter',
  'locker',
  'außer',
  'hier',
  'dort',
  'daher',
  'einer',
  'keiner',
  'unser',
  'euer',
  'selber',
  'wer',
  'anders',
  'fern',
  'eher',
]);
// Closed list of comparatives followed by "wie" in standard German (GAP-08). "mehr" is left out: "nicht mehr wie früher" is no comparison.
const KB_COMPARATIVES =
  'größer|kleiner|schneller|langsamer|besser|höher|tiefer|länger|kürzer|jünger|älter|stärker|schwächer|leichter|schwerer|wärmer|kälter|lauter|leiser|näher|schöner|hässlicher|billiger|teurer|dünner|dicker|breiter|schmaler|reicher|ärmer|klüger|dümmer|lieber|härter|weicher|heller|dunkler|netter|lustiger|ernster|trauriger|müder|frecher|mutiger|fleißiger|glücklicher|intelligenter|wichtiger|interessanter|gesünder|sauberer|ruhiger|ähnlicher';
// Not listed on purpose: früher, später ("wie früher" means "as before") and weniger, mehr ("weniger wie" is often "like").
const KB_PARTICIPLE_TO_MODAL = {
  gemusst: 'müssen',
  gekonnt: 'können',
  gewollt: 'wollen',
  gedurft: 'dürfen',
  gesollt: 'sollen',
  gemocht: 'mögen',
};
// Adverbs that turn a modal participle into an adjective or adverb ("das sehr gekonnt hinbekommen").
const KB_MODAL_PARTICIPLE_ADVERBS = new Set([
  'sehr',
  'so',
  'gut',
  'ganz',
  'richtig',
  'wirklich',
  'besonders',
  'bestens',
  'toll',
  'schön',
  'perfekt',
  'prima',
  'super',
  'schnell',
  'gern',
  'leicht',
  'gewandt',
  'elegant',
]);
const KB_DATIVE_PREP = 'mit|aus|bei|von|zu|nach|seit|gegenüber';
const KB_DATIVE_ARTICLES =
  'den|diesen|allen|vielen|keinen|meinen|deinen|seinen|ihren|unseren|euren|einigen|mehreren|wenigen|beiden|jenen|welchen|sämtlichen';
// Plural nouns that need -n in the dative plural: plural form -> dative plural. Nouns ending in -n or -s are not listed.
const KB_DAT_PLURAL = {
  Kinder: 'Kindern',
  Häuser: 'Häusern',
  Männer: 'Männern',
  Freunde: 'Freunden',
  Bücher: 'Büchern',
  Tage: 'Tagen',
  Brüder: 'Brüdern',
  Hunde: 'Hunden',
  Bäume: 'Bäumen',
  Städte: 'Städten',
  Länder: 'Ländern',
  Dörfer: 'Dörfern',
  Wälder: 'Wäldern',
  Leute: 'Leuten',
  Schiffe: 'Schiffen',
  Wege: 'Wegen',
  Berge: 'Bergen',
  Dinge: 'Dingen',
  Tiere: 'Tieren',
  Pferde: 'Pferden',
  Söhne: 'Söhnen',
  Kühe: 'Kühen',
  Schuhe: 'Schuhen',
  Hände: 'Händen',
  Bilder: 'Bildern',
  Briefe: 'Briefen',
  Ärzte: 'Ärzten',
  Lehrer: 'Lehrern',
  Schüler: 'Schülern',
  Tische: 'Tischen',
  Stühle: 'Stühlen',
  Blätter: 'Blättern',
  Vögel: 'Vögeln',
  Gäste: 'Gästen',
  Tücher: 'Tüchern',
  Bäder: 'Bädern',
};
const KB_DAT_PLURAL_ALT = Object.keys(KB_DAT_PLURAL)
  .sort((a, b) => b.length - a.length)
  .join('|');
// Nouns for which a locative reading is not possible after the verb (GAP-24).
const KB_ABSTRACT_NOUNS = [
  'Sieg',
  'Erfolg',
  'Urlaub',
  'Frieden',
  'Ergebnis',
  'Ende',
  'Termin',
  'Anruf',
  'Brief',
  'Bescheid',
  'Besuch',
  'Ankunft',
  'Ausgang',
  'Abschluss',
  'Moment',
  'Geschenk',
  'Anfang',
  'Krieg',
  'Gewinn',
  'Abend',
  'Sommer',
  'Winter',
  'Bus',
  'Zug',
  'Taxi',
  'Flug',
];
const KB_ABSTRACT_ALT = KB_ABSTRACT_NOUNS.join('|');
// Verb forms with the fixed preposition and case (GAP-24). reflexive: a reflexive pronoun may stand between verb and preposition.
const KB_PREP_VERBS = [
  { verbs: 'warte|wartest|wartet|warten|wartete|warteten', prep: 'auf', reflexive: false },
  { verbs: 'hoffe|hoffst|hofft|hoffen|hoffte|hofften', prep: 'auf', reflexive: false },
  { verbs: 'denke|denkst|denkt|denken|dachte|dachten', prep: 'an', reflexive: false },
  { verbs: 'freue|freust|freut|freuen|freute|freuten', prep: 'über', reflexive: true },
  { verbs: 'kämpfe|kämpfst|kämpft|kämpfen|kämpfte|kämpften', prep: 'für', reflexive: false },
  { verbs: 'bedanke|bedankst|bedankt|bedanken|bedankte|bedankten', prep: 'für', reflexive: true },
];
// Reflexive-only verbs (GAP-02). Forms per subject: 3rd person singular needs "sich"; ich/du/wir need mich/dich/uns.
const KB_REFLEXIVE = {
  freut: { prep: ['auf', 'über'], forms: { ich: 'freue', du: 'freust', wir: 'freuen' } },
  bedankt: { prep: ['bei', 'für'], forms: { ich: 'bedanke', du: 'bedankst', wir: 'bedanken' } },
  kümmert: { prep: ['um'], forms: { ich: 'kümmere', du: 'kümmerst', wir: 'kümmern' } },
  wundert: { prep: ['über'], forms: { ich: 'wundere', du: 'wunderst', wir: 'wundern' } },
  schämt: { prep: ['für'], forms: { ich: 'schäme', du: 'schämst', wir: 'schämen' } },
  fürchtet: { prep: ['vor'], forms: { ich: 'fürchte', du: 'fürchtest', wir: 'fürchten' } },
};
// RK24-P18: Stämme, deren Reflexivrahmen (Verb und Präpositionen) Q-S02 / OG-DE-KASUS-0054 vollständig abdeckt.
const KB_KERN_GEDECKT = new Set(['bedankt', 'kümmert', 'schämt']);
const KB_REFLEXIVE_BY_SUBJECT = { ich: 'mich', du: 'dich', wir: 'uns' };
// Verb form -> stem and subject (GAP-02 lookups).
const KB_REFLEXIVE_FORMS = new Map();
for (const [stem, spec] of Object.entries(KB_REFLEXIVE))
  for (const [subject, form] of Object.entries(spec.forms)) KB_REFLEXIVE_FORMS.set(form, { stem, subject });
// Relative pronoun gender by antecedent (GAP-13). Only nouns whose form is never a singular oblique case (no Menschen, Hunde, Katzen).
const KB_FEM_PL = [
  'Frau',
  'Mutter',
  'Tochter',
  'Schwester',
  'Stadt',
  'Straße',
  'Tür',
  'Wohnung',
  'Familie',
  'Lampe',
  'Frage',
  'Firma',
  'Geschichte',
  'Insel',
  'Welt',
  'Kirche',
  'Schule',
  'Stimme',
  'Burg',
  'Brücke',
  'Küche',
  'Hütte',
  'Wand',
  'Kinder',
  'Eltern',
  'Leute',
  'Häuser',
  'Frauen',
  'Männer',
  'Straßen',
  'Städte',
  'Dörfer',
  'Bücher',
  'Tiere',
  'Autos',
  'Wälder',
];
const KB_MASC_NEUT = [
  'Mann',
  'Vater',
  'Bruder',
  'Sohn',
  'Lehrer',
  'Junge',
  'Herr',
  'Tisch',
  'Wagen',
  'Bahnhof',
  'Kapitän',
  'Priester',
  'Garten',
  'Weg',
  'Berg',
  'Fluss',
  'Himmel',
  'Wald',
  'Park',
  'Ort',
  'Mädchen',
  'Kind',
  'Haus',
  'Dorf',
  'Auto',
  'Buch',
  'Land',
  'Schiff',
  'Zimmer',
  'Tier',
  'Pferd',
  'Kleid',
  'Leben',
  'Herz',
  'Fenster',
  'Bett',
  'Gebäude',
  'Schloss',
  'Boot',
];
const KB_FEM_PL_ALT = KB_FEM_PL.join('|');
const KB_MASC_NEUT_ALT = KB_MASC_NEUT.join('|');
// Given names that end in an s-sound (GAP-17).
const KB_NAMES =
  'Lukas|Hans|Klaus|Max|Felix|Franz|Fritz|Thomas|Marcus|Markus|Jonas|Lars|Moritz|Alex|Boris|Louis|Tobias|Matthias|Mathias|Elias|Andreas|Doris|Iris|Agnes|Luis|Julius|Niklas|Nikolas|Chris|Dennis|Denis|Lenz|Jens';
// Genitive prepositions that are often used with dative (GAP-07).
const KB_WEGEN_ALT = kbCaseVariants(
  'wegen|trotz|während|innerhalb|außerhalb|oberhalb|unterhalb|aufgrund|statt|anstatt'
);
// Adjectives after "so ... als" that take "wie" (GAP-08).
// Marken älterer Schreibung wie komma::p3 (RK24-P14): in solchen Texten meldet die so-als-Regel nichts.
const KB_ALTE_MARKEN = new Set([
  'daß',
  'muß',
  'mußte',
  'mußten',
  'müßte',
  'wußte',
  'wußten',
  'gewußt',
  'läßt',
  'laß',
  'faßte',
  'ißt',
  'naß',
  'blaß',
  'paßt',
  'paßte',
  'Thür',
  'Thüre',
  'Thal',
  'Theil',
  'Thier',
  'Thränen',
  'thun',
  'giebt',
  'Rath',
  'Muth',
  'Noth',
  'sey',
  'gieng',
  'Cigarre',
  'Cigarren',
  'Kaiserthum',
  'Thurm',
  'Thaten',
  'That',
  'Daß',
  'Muß',
]);
const KB_SO_ADJ =
  'groß|klein|alt|jung|schnell|langsam|hoch|tief|weit|lang|kurz|schwer|leicht|gut|schlecht|schön|hässlich|stark|schwach|reich|arm|dick|dünn|breit|schmal|warm|kalt|hell|dunkel|laut|leise|früh|spät|nah|fern|sicher|klar|müde|viel|wenig|gern|oft|teuer|wichtig|interessant|nett|lustig|ernst|glücklich|traurig|frech|mutig|fleißig';
const KB_SO_ADJ_NEU =
  'blöd|schwarz|weiß|rot|blau|grün|gelb|hart|weich|still|bitter|süß|sauer|eng|scharf|zäh|fit|rein|nass|trocken|blass|rund|gerade|faul|klug|dumm|ehrlich|höflich|geduldig|bekannt|beliebt|erfolgreich|kühl|schmutzig';
const KB_SO_ADJ_ALL = KB_SO_ADJ + '|' + KB_SO_ADJ_NEU;
// Preposition + es (thing) -> Präpositionaladverb (GAP-16). um, ohne and bis are not listed: "um es zu tun" keeps the pronoun.
const KB_ES_DA = {
  an: 'daran',
  auf: 'darauf',
  mit: 'damit',
  über: 'darüber',
  von: 'davon',
  nach: 'danach',
  bei: 'dabei',
  zu: 'dazu',
  für: 'dafür',
  gegen: 'dagegen',
  vor: 'davor',
  in: 'darin',
  aus: 'daraus',
  durch: 'dadurch',
};
const KB_ES_ALT = kbCaseVariants(Object.keys(KB_ES_DA).join('|'));
const KB_DETERMINERS_BEFORE_INDEF = new Set(['ein', 'kein', 'mein', 'dein', 'sein', 'ihr', 'unser', 'euer']);
const KB_SUBST_EXCLUDED = new Set([
  'anderes',
  'andres',
  'alles',
  'dies',
  'des',
  'bis',
  'es',
  'was',
  'eines',
  'keines',
  'dieses',
  'jenes',
  'welches',
]);
// Words that start a clause-like aside that is not a Gedankenstrich aside (GAP-21 exclusions).
const KB_ASIDE_STOP = new Set([
  'denn',
  'und',
  'oder',
  'aber',
  'sondern',
  'weil',
  'dass',
  'nur',
  'auch',
  'also',
  'zwar',
  'bzw',
  'eben',
  'etwa',
  'wie',
  'ob',
  'ja',
  'doch',
  'da',
  'wenn',
  'als',
  'sowie',
  'nicht',
  'nein',
  'ach',
  'na',
  'oh',
  'jein',
  'richtiger',
  'genauer',
  'besser',
  'eigentlich',
  'kurz',
  'nämlich',
  'sogar',
  'übrigens',
  'vielmehr',
  'allerdings',
  'gut',
  'wieso',
  'warum',
  'ok',
]);
// Coordinating or prepositional words before a noun that is not the antecedent of a relative pronoun (GAP-13).
const KB_NOT_ANTECEDENT_PREFIX =
  /(?:\b(?:oder|und|sowie|bzw|ohne|mit|von|bei|aus|für|an|auf|in|zu|nach|vor|um|bis|durch|gegen|unter|über|hinter|neben|zwischen|seit|wegen|trotz|wie|als|statt)\s+(?:(?:dem|der|den|einem|einer|einen|seinem|seiner|seinen|ihrem|ihrer|ihren|diesem|dieser|diesen|jenem|jener)\s+)?)$/iu;

// ---------------------------------------------------------------- regular expressions (built once)
// Lookahead: after the article, at most two lowercase words (adjectives), then a capitalised noun.
const NOUN_AHEAD = `(?=(?:[ \\t]+\\p{Ll}+){0,2}[ \\t]+\\p{Lu})`;
const RX = {
  // "ihn" followed by a separable particle is an accusative verb ("nützten ihn aus": ausnützen), not a dative object.
  ihnAfterDative: new RegExp(
    `(?<!${W})(${KB_DAT_VERBS})([ \\t]+)(ihn)(?!${W})(?![ \\t]+(?:aus|ab|an|auf|ein|um|vor|nach|weg|mit|zu|fest|los)(?!${W}))`,
    'gu'
  ),
  zuAfterModal: new RegExp(`(?<!${W})(${KB_MODALS})([ \\t]+)(zu)([ \\t]+)(\\p{Ll}+en)(?!${W})(?![ \\t]+\\p{Lu})`, 'gu'),
  ersatzInfinitiv: new RegExp(
    `(?<!${W})(habe|hast|hat|haben|habt|hatte|hattest|hatten|hattet|hätte|hättest|hätten|hättet)([ \\t]+)((?:${W}+(?:[’'-]${W}+)*[ \\t]+){0,3}?)(gemusst|gekonnt|gewollt|gedurft|gesollt|gemocht)([ \\t]+)(\\p{Ll}+en)(?!${W})(?=[ \\t]*(?:[.!?;:,)"“”»]|$|\\n|[ \\t]+(?!\\p{Lu})))`,
    'gu'
  ),
  akkusativPrep: new RegExp(
    `(?<!${W})(${kbCaseVariants('durch|für|gegen|ohne|um')})([ \\t]+)(dem|einem)${NOUN_AHEAD}`,
    'gu'
  ),
  comparativeWie: new RegExp(`(?<!${W})(${KB_COMPARATIVES})([ \\t]+)(wie)(?!${W})`, 'gu'),
  alsWie: new RegExp(`(?<!${W})(als)([ \\t]+)(wie)(?!${W})`, 'gu'),
  soAdjAls: new RegExp(
    `(?<!${W})((?:[Gg]enau |[Ee]benso |[Ee]ben )?[Ss]o)([ \\t]+)(${KB_SO_ADJ})([ \\t]+)(als)(?!${W})(?![ \\t]+(?:ob|dass|wenn|wäre|wären|hätte|hätten|würde|würden|sei|seien)(?!${W}))`,
    'gu'
  ),
  soAdjAlsNeuA: new RegExp(
    `(?<!${W})((?:[Gg]enau|[Ee]ben)so)([ \t]+)(${KB_SO_ADJ_ALL})([ \t]+)(als)(?!${W})(?![ \t]+(?:ob|dass|wenn|wäre|wären|hätte|hätten|würde|würden|sei|seien)(?!${W}))`,
    'gu'
  ),
  soAdjAlsNeuB: new RegExp(
    `(?<!${W})([Ss]o)([ \t]+)(${KB_SO_ADJ_NEU})([ \t]+)(als)(?!${W})(?![ \t]+(?:ob|dass|wenn|wäre|wären|hätte|hätten|würde|würden|sei|seien)(?!${W}))`,
    'gu'
  ),
  esPrep: new RegExp(`(?<!${W})(${KB_ES_ALT})([ \\t]+)(es)(?!${W})`, 'gu'),
  imFestAdj: new RegExp(
    `(?<!${W})(im|beim|vom|zum)([ \\t]+)(allgemeinen|folgenden|übrigen|ganzen|einzelnen|wesentlichen)(?!${W})(?![ \\t]+\\p{Lu})`,
    'gu'
  ),
  substantivAdj: new RegExp(
    `(?<!${W})(etwas|nichts|viel|wenig|alles|allerlei|genug)([ \\t]+)(\\p{Ll}+es)(?!${W})(?![ \\t]+\\p{Lu})`,
    'gu'
  ),
  dessenFem: new RegExp(`(?<!${W})(${KB_FEM_PL_ALT})([ \\t]*,[ \\t]+)(dessen)(?=[ \\t]+${W})`, 'gu'),
  derenMascNeut: new RegExp(`(?<!${W})(${KB_MASC_NEUT_ALT})([ \\t]*,[ \\t]+)(deren)(?=[ \\t]+${W})`, 'gu'),
  datPlPrep: new RegExp(
    `(?<!${W})(${KB_DATIVE_PREP})([ \\t]+)(${KB_DATIVE_ARTICLES})([ \\t]+)((?:\\p{Ll}+en[ \\t]+){0,2})(${KB_DAT_PLURAL_ALT})(?!${W})`,
    'gu'
  ),
  datPlVerb: new RegExp(
    `(?<!${W})(${KB_DAT_VERBS})([ \\t]+)(${KB_DATIVE_ARTICLES})([ \\t]+)((?:\\p{Ll}+en[ \\t]+){0,2})(${KB_DAT_PLURAL_ALT})(?!${W})`,
    'gu'
  ),
  reflexive3: new RegExp(
    `(?<!${W})(er|sie|es|Er|Sie|Es)([ \\t]+)(freut|bedankt|kümmert|wundert|schämt|fürchtet)([ \\t]+)(\\p{Ll}+)(?!${W})`,
    'gu'
  ),
  reflexivePersonal: new RegExp(
    `(?<!${W})(ich|Ich|du|Du|wir|Wir)([ \\t]+)(${[...KB_REFLEXIVE_FORMS.keys()].join('|')})([ \\t]+)(\\p{Ll}+)(?!${W})`,
    'gu'
  ),
  genitivName: new RegExp(`(?<!${W})(${KB_NAMES})(['’])s(?!${W})`, 'gu'),
  wegenDem: new RegExp(`(?<!${W})(${KB_WEGEN_ALT})([ \\t]+)(dem|einem)${NOUN_AHEAD}`, 'gu'),
};
// GAP-24: one expression per verb group, so that verb and preposition must match. Named groups, offsets via the d flag.
const RX_PREP_OBJ = KB_PREP_VERBS.map((entry) => ({
  ...entry,
  rx: new RegExp(
    `(?<!${W})(?<verb>${entry.verbs})[ \\t]+(?:(?:nicht|oft|nie|immer|noch|schon|sehr|gerade|jetzt)[ \\t]+)?${entry.reflexive ? '(?:(?:mich|dich|sich|uns|euch)[ \\t]+)?' : ''}${entry.prep}[ \\t]+(?<art>dem|einem)[ \\t]+(?<noun>${KB_ABSTRACT_ALT})(?!${W})`,
    'gud'
  ),
}));

// ---------------------------------------------------------------- helpers
// Start of the line that contains index.
const kbLineStart = (text, index) => text.lastIndexOf('\n', index - 1) + 1;
// Lines as [start, end) pairs.
const kbLines = (text) => {
  const out = [];
  let s = 0;
  for (let k = 0; k <= text.length; k++)
    if (k === text.length || text[k] === '\n') {
      out.push([s, k]);
      s = k + 1;
    }
  return out;
};
// True when index lies inside a direct speech that is open in the same line: the state of the one speech run (dialect-dialogue.mjs).
// The run starts at the line start (no state is carried over a line) and sees the whole line, also the closing mark of a single pair.
const kbInsideSpeech = (text, index) => redeZustandBei(text, index, { von: kbLineStart(text, index) }) !== null;
// End of the sentence or clause that starts at index (next . ! ? ; : or line end).
const kbClauseEnd = (text, index) => {
  const m = /[.!?;:\n]/u.exec(text.slice(index));
  return m ? index + m.index : text.length;
};
// The clause after index contains an infinitive with zu, as a separate word or as a separable compound ("beizubringen").
const kbInfinitiveAhead = (text, index) => {
  const tail = text.slice(index, kbClauseEnd(text, index));
  return (
    /(?<![\p{L}\p{M}])zu(?![\p{L}\p{M}])/u.test(tail) ||
    /(?<![\p{L}\p{M}])\p{Ll}+zu\p{Ll}+en(?![\p{L}\p{M}])/u.test(tail)
  );
};
// "um dem Himmel willen" and similar fixed phrases: the word "willen" follows.
const kbWillenFollows = (text, index) =>
  /^[^\n.!?]{0,40}?(?<![\p{L}\p{M}])willen(?![\p{L}\p{M}])/u.test(text.slice(index, index + 60));
// Previous word before index (letters, apostrophes and hyphens), or ''.
const kbPrevWord = (text, index) => {
  const m = /(\p{L}[\p{L}\p{M}’'-]*)[ \t]+$/u.exec(text.slice(Math.max(0, index - 40), index));
  return m ? m[1] : '';
};

// ---------------------------------------------------------------- rules
export function runKbRules(text, { add, enabled = () => true, language, kernAktiv = null, speechSpans = null } = {}) {
  if (!add || !String(language ?? '').startsWith('de')) return;
  const t = String(text);

  if (enabled('DB-DE-GRAMMAR-0019')) {
    for (const m of t.matchAll(RX.ihnAfterDative)) {
      const end = m.index + m[0].length;
      add(
        'DB-DE-GRAMMAR-0019',
        end - 3,
        end,
        `Nach „${m[1]}“ steht ein Dativobjekt; das Pronomen lautet „ihm“, nicht „ihn“.`,
        ['ihm'],
        0.85
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0020')) {
    for (const m of t.matchAll(RX.zuAfterModal)) {
      const infinitive = m[5];
      if (KB_NOT_INF.has(infinitive.toLowerCase())) continue;
      if (/(?:enden|lichen)$/u.test(infinitive)) continue; // adjective forms (gravierenden, gesundheitlichen)
      if (/^[ \t]*,/u.test(t.slice(m.index + m[0].length))) continue; // "zu" plus adjective in a list
      if (/^[ \t]+(?:sein|haben|geben|werden)(?![\p{L}\p{M}])/u.test(t.slice(m.index + m[0].length))) continue; // zu sehen sein, zu leiden haben, zu bedenken geben
      if (/en$/u.test(kbPrevWord(t, m.index))) continue; // "aufhören soll zu trinken": the zu belongs to the verb before the modal
      if (
        /^[ \t]+(?:versuchen?|versucht|suchen|beginnen|anfangen|aufhören|vergessen|hoffen|wagen|drohen|pflegen|scheinen|vorhaben)(?![\p{L}\p{M}])/u.test(
          t.slice(m.index + m[0].length)
        )
      )
        continue; // "kann zu erklären versuchen": the zu belongs to the following verb
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-GRAMMAR-0020',
        start,
        m.index + m[0].length,
        `Nach dem Modalverb „${m[1]}“ steht der Infinitiv ohne „zu“.`,
        [infinitive],
        0.9
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0021')) {
    for (const m of t.matchAll(RX.ersatzInfinitiv)) {
      const participle = m[4],
        modal = KB_PARTICIPLE_TO_MODAL[participle];
      if (!modal) continue;
      const lastBetween =
        m[3]
          .trim()
          .split(/[ \t]+/u)
          .filter(Boolean)
          .pop() ?? '';
      if (participle === 'gekonnt' && KB_MODAL_PARTICIPLE_ADVERBS.has(lastBetween)) continue; // adverb "gekonnt"
      const end = m.index + m[0].length;
      const start = end - (m[6].length + m[5].length + participle.length);
      add(
        'DB-DE-GRAMMAR-0021',
        start,
        end,
        `Nach „${m[1]}“ steht bei diesem Modalverb der Infinitiv statt des Partizips („${m[6]} ${modal}“).`,
        [`${m[6]} ${modal}`],
        0.85
      );
    }
  }
  // Article positions of accusative prepositions with dem/einem (GAP-23). GAP-24 skips these positions (no double report).
  const akkusativStarts = new Set();
  const akkusativSkip = (m, start) => {
    const article = m[3];
    if (kbWillenFollows(t, start + article.length)) return true;
    if (/(?<![\p{L}\p{M}])was[ \t]+$/iu.test(t.slice(0, m.index)) && m[1].toLowerCase() === 'für') return true; // "in was für einem Haus"
    if (kbInfinitiveAhead(t, start + article.length)) return true; // "um dem Stau zu entgehen": the article belongs to the infinitive
    return false;
  };
  for (const m of t.matchAll(RX.akkusativPrep)) {
    const start = m.index + m[1].length + m[2].length;
    if (!akkusativSkip(m, start)) akkusativStarts.add(start);
  }
  if (enabled('DB-DE-GRAMMAR-0022')) {
    for (const m of t.matchAll(RX.akkusativPrep)) {
      const article = m[3];
      const start = m.index + m[1].length + m[2].length;
      if (!akkusativStarts.has(start)) continue;
      const replacement = article.toLowerCase() === 'dem' ? 'den' : 'einen';
      add(
        'DB-DE-GRAMMAR-0022',
        start,
        start + article.length,
        `Nach „${m[1]}“ steht der Akkusativ: „${replacement}“, nicht „${article}“.`,
        [replacement],
        0.9
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0023')) {
    for (const m of t.matchAll(RX.comparativeWie)) {
      if (KB_NOT_COMPARATIVE.has(m[1])) continue;
      if (kbPrevWord(t, m.index) === 'oder') continue; // "mehr oder weniger wie du meinst" is an idiom
      if (['nicht', 'nie', 'kaum', 'kein'].includes(kbPrevWord(t, m.index).toLowerCase())) continue; // "nicht länger wie ein Fremder": "wie" means "like"
      if (/^[ \t]*(?:je|nie|zuvor|sonst)(?!\p{L})/u.test(t.slice(m.index + m[0].length))) continue;
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-GRAMMAR-0023',
        start,
        m.index + m[0].length,
        `Nach dem Komparativ „${m[1]}“ steht „als“, nicht „wie“.`,
        ['als'],
        0.85
      );
    }
    for (const m of t.matchAll(RX.alsWie)) {
      add('DB-DE-GRAMMAR-0023', m.index, m.index + m[0].length, 'Im Vergleich steht „als“ ohne „wie“.', ['als'], 0.8);
    }
    const kbAlteSchreibung = [...t.matchAll(/[\p{L}]+/gu)].some((x) => KB_ALTE_MARKEN.has(x[0]));
    for (const m of t.matchAll(RX.soAdjAls)) {
      const start = m.index + m[1].length + m[2].length + m[3].length + m[4].length;
      add(
        'DB-DE-GRAMMAR-0023',
        start,
        start + 3,
        `Bei „${m[1]} ${m[3]}“ wird der Gleichheitsvergleich mit „wie“ gebildet.`,
        ['wie'],
        0.85
      );
    }
    if (!kbAlteSchreibung) {
      for (const re of [RX.soAdjAlsNeuA, RX.soAdjAlsNeuB]) {
        for (const m of t.matchAll(re)) {
          const start = m.index + m[1].length + m[2].length + m[3].length + m[4].length;
          add(
            'DB-DE-GRAMMAR-0023',
            start,
            start + 3,
            `Bei „${m[1]} ${m[3]}“ wird der Gleichheitsvergleich mit „wie“ gebildet.`,
            ['wie'],
            0.85
          );
        }
      }
    }
  }
  if (enabled('DB-DE-GRAMMAR-0024')) {
    for (const m of t.matchAll(RX.esPrep)) {
      const prep = m[1].toLowerCase();
      const replacement = KB_ES_DA[prep];
      if (!replacement) continue;
      add(
        'DB-DE-GRAMMAR-0024',
        m.index,
        m.index + m[0].length,
        `Bezieht sich „${prep}“ auf eine Sache, steht das Präpositionaladverb „${replacement}“.`,
        [replacement],
        0.75
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0022')) {
    for (const m of t.matchAll(RX.imFestAdj)) {
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-ORTHO-0022',
        start,
        start + m[3].length,
        'Dieses Adjektiv ist Teil einer festen Wendung mit Substantivierung und wird großgeschrieben.',
        [m[3][0].toUpperCase() + m[3].slice(1)],
        0.85
      );
    }
    for (const m of t.matchAll(RX.substantivAdj)) {
      const word = m[3];
      if (KB_SUBST_EXCLUDED.has(word)) continue;
      // "ein wenig geneigtes Dach", "ein viel regelmäßigeres Aussehen": the adjective is attributive.
      if (KB_DETERMINERS_BEFORE_INDEF.has(kbPrevWord(t, m.index).toLowerCase())) continue;
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-ORTHO-0022',
        start,
        start + word.length,
        'Das Adjektiv steht hier für ein Substantiv und wird großgeschrieben.',
        [word[0].toUpperCase() + word.slice(1)],
        0.85
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0025')) {
    const antecedentOk = (index) => !KB_NOT_ANTECEDENT_PREFIX.test(t.slice(Math.max(0, index - 40), index));
    for (const m of t.matchAll(RX.dessenFem)) {
      if (!antecedentOk(m.index)) continue;
      const end = m.index + m[0].length;
      add(
        'DB-DE-GRAMMAR-0025',
        end - 6,
        end,
        `Das Bezugswort „${m[1]}“ ist feminin oder Plural; dafür steht „deren“.`,
        ['deren'],
        0.9
      );
    }
    for (const m of t.matchAll(RX.derenMascNeut)) {
      if (!antecedentOk(m.index)) continue;
      const end = m.index + m[0].length;
      add(
        'DB-DE-GRAMMAR-0025',
        end - 5,
        end,
        `Das Bezugswort „${m[1]}“ ist maskulin oder neutral; dafür steht „dessen“.`,
        ['dessen'],
        0.9
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0026')) {
    const report = (m) => {
      const noun = m[6],
        end = m.index + m[0].length;
      add(
        'DB-DE-GRAMMAR-0026',
        end - noun.length,
        end,
        `Im Dativ Plural steht „${KB_DAT_PLURAL[noun]}“ mit -n.`,
        [KB_DAT_PLURAL[noun]],
        0.9
      );
    };
    for (const m of t.matchAll(RX.datPlPrep)) report(m);
    for (const m of t.matchAll(RX.datPlVerb)) report(m);
  }
  if (enabled('DB-DE-GRAMMAR-0027')) {
    for (const entry of RX_PREP_OBJ) {
      for (const m of t.matchAll(entry.rx)) {
        const [start, end] = m.indices.groups.art;
        if (akkusativStarts.has(start) && enabled('DB-DE-GRAMMAR-0022')) continue; // reported by DB-DE-GRAMMAR-0022 already
        const article = m.groups.art,
          noun = m.groups.noun;
        const replacement = article === 'dem' ? 'den' : 'einen';
        add(
          'DB-DE-GRAMMAR-0027',
          start,
          end,
          `Das Verb „${m.groups.verb}“ mit „${entry.prep}“ verlangt den Akkusativ: „${entry.prep} ${replacement} ${noun}“.`,
          [replacement],
          0.8
        );
      }
    }
  }
  if (enabled('DB-DE-GRAMMAR-0028')) {
    // RK24-P18: Verben der Liste Q-S02 (bedanken, kümmern, schämen), deren Präposition der Kern abdeckt, meldet OG-DE-KASUS-0054; keine Dublette.
    const kernDeckt = (stem) =>
      KB_KERN_GEDECKT.has(stem) && typeof kernAktiv === 'function' && kernAktiv('OG-DE-KASUS-0054');
    for (const m of t.matchAll(RX.reflexive3)) {
      const spec = KB_REFLEXIVE[m[3]];
      if (!spec || !spec.prep.includes(m[5]) || kernDeckt(m[3])) continue;
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-GRAMMAR-0028',
        start,
        start + m[3].length,
        `Das Verb „${m[3]}“ braucht das Reflexivpronomen „sich“: „${m[3]} sich“.`,
        [`${m[3]} sich`],
        0.85
      );
    }
    for (const m of t.matchAll(RX.reflexivePersonal)) {
      const found = KB_REFLEXIVE_FORMS.get(m[3]);
      const subject = m[1].toLowerCase();
      if (!found || found.subject !== subject || !KB_REFLEXIVE[found.stem].prep.includes(m[5]) || kernDeckt(found.stem))
        continue;
      const pronoun = KB_REFLEXIVE_BY_SUBJECT[subject];
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-GRAMMAR-0028',
        start,
        start + m[3].length,
        `Zu „${m[3]}“ gehört das Reflexivpronomen „${pronoun}“.`,
        [`${m[3]} ${pronoun}`],
        0.85
      );
    }
  }
  if (enabled('DB-TYPO-0014')) {
    // A „ opened while another „ of the same line is still open is nested. Only a nested speech that follows a colon
    // (Begleitsatz: „Er rief: „Halt!““) is reported; the inner pair becomes ‚…‘. Closers: “, ” and a straight quote.
    for (const [ps, pe] of kbLines(t)) {
      const stack = [];
      for (let k = ps; k < pe; k++) {
        if (t[k] === '„') stack.push({ at: k, nested: stack.length > 0 });
        else if ((t[k] === '“' || t[k] === '”' || t[k] === '"') && stack.length) {
          const open = stack.pop();
          if (open.nested && k - open.at <= 400 && /:[ \t]*$/u.test(t.slice(ps, open.at))) {
            add(
              'DB-TYPO-0014',
              open.at,
              k + 1,
              'Ein Zitat innerhalb der wörtlichen Rede steht in einfachen Anführungszeichen (‚…‘).',
              [`‚${t.slice(open.at + 1, k)}‘`],
              0.85
            );
          }
        }
      }
    }
  }
  if (enabled('DB-TYPO-0015')) {
    // Gedankenstrich pairs: every spaced en dash that is not a dialogue dash, a number range or an interruption at the end
    // of speech counts. An odd count leaves one open; it is reported only when it opens an aside with its own verb and
    // a comma ("Der Zug – er war pünktlich, kam nicht."), so single dashes that introduce a follow-up stay silent.
    for (const [ps, pe] of kbLines(t)) {
      const line = t.slice(ps, pe);
      const dashes = [];
      // En dash with a space before it (or a line start) and a space, comma or sentence mark after it: " – ", " –,", " –."
      for (const m of line.matchAll(/(?<=\s)–(?=\s|[,.;:!?)])/gu)) {
        const before = line.slice(0, m.index).trimEnd(),
          after = line.slice(m.index + 1).trimStart();
        if (/^$/u.test(before)) continue; // dialogue line that starts with a dash
        if (/\p{N}$/u.test(before) && /^\p{N}/u.test(after)) continue; // number range with spaces
        if (/^(?:“|”|»|$)/u.test(after)) continue; // interruption at the end of speech or line
        dashes.push(m.index);
      }
      if (dashes.length % 2 === 0) continue;
      const last = dashes.at(-1);
      const after = line.slice(last + 1).trimStart();
      if (/^["„»“‚”«]/u.test(after)) continue; // dash between two speeches (dialogue turn), not an aside
      // An aside interrupts a clause: a short noun phrase (1–3 words, no comma, no finite verb) stands before the dash.
      // A dash after a complete clause ("Sie zögerte – das war typisch …") is an explanatory dash and stays silent.
      const pre = line.slice(0, last).trim();
      const preWords = pre
        .split(/\s+/u)
        .filter(Boolean)
        .map((w) => w.toLowerCase());
      if (!preWords.length || preWords.length > 3 || /,/u.test(pre) || preWords.some((w) => KB_ASIDE_FINITE.has(w)))
        continue;
      const comma = /^([^,.!?;:]*),/u.exec(after);
      if (!comma) continue;
      const words = comma[1]
        .trim()
        .split(/\s+/u)
        .filter(Boolean)
        .map((w) => w.toLowerCase());
      if (!words.length || KB_ASIDE_STOP.has(words[0])) continue;
      if (/["„“”«»‚‘]/u.test(comma[1])) continue; // quoted speech inside the candidate aside
      // The main clause resumes after the comma: a finite verb among the first three words after it.
      const restText = after.slice(comma[0].length).split(/[.!?;:\n]/u)[0];
      const restWords = restText
        .trim()
        .split(/\s+/u)
        .slice(0, 3)
        .map((w) => w.toLowerCase());
      if (!restWords.some((w) => KB_ASIDE_FINITE.has(w))) continue;
      const at = ps + last;
      add(
        'DB-TYPO-0015',
        at,
        at + 1,
        'Dieser Gedankenstrich öffnet eine Einschaltung, die nicht geschlossen wird. Ein zweiter Gedankenstrich schließt sie.',
        [],
        0.6
      );
    }
  }
  if (enabled('DB-DE-ORTHO-0023')) {
    for (const m of t.matchAll(RX.genitivName)) {
      const start = m.index + m[1].length;
      add(
        'DB-DE-ORTHO-0023',
        start,
        m.index + m[0].length,
        `Im Genitiv steht bei „${m[1]}“ nur der Apostroph.`,
        ['’'],
        0.9
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0029')) {
    for (const m of t.matchAll(RX.wegenDem)) {
      // F8: the speech spans of the context decision where the caller has one, else the state of the one run in the line.
      if (
        speechSpans
          ? speechSpans.some((span) => m.index >= span.start && m.index < span.end)
          : kbInsideSpeech(t, m.index)
      )
        continue;
      const start = m.index + m[1].length + m[2].length;
      add(
        'DB-DE-GRAMMAR-0029',
        start,
        start + m[3].length,
        `Nach „${m[1]}“ steht im Standard der Genitiv. Der Dativ mit „${m[3]}“ ist umgangssprachlich.`,
        [],
        0.6
      );
    }
  }
}
