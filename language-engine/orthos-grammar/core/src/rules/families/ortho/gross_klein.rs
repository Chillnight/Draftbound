// W7-GrammatikEngine B-D1 (Katalog Teil D, Groß- und Kleinschreibung, Kernregeln), vorbehaltlich C0.
// Regeln OG-DE-ORTHO-0018 bis 0047; Zuordnung RK-ID je Regel in tools/w7-rk-d1/zuordnung.json (Herkunft je Regel: Katalogzeile
// RK-D-…, Norm RW2024 Teil D §§ 52–66 bzw. Fachurteil G27; GLE-21 für die festen Fügungen OG-DE-ORTHO-0044).
// Befundart: E nur bei geschlossenen Listen oder eindeutigem Muster; H bei unsicherer Bedeutung (0043). Epochensperre: diese
// Datei läuft nur aus ortho::check, dort schweigt die Familie in den Schreibungen 1996 und 1901 (wie OG-DE-ORTHO-0001…0017).
// Lesen: Satzsicht (Wörter, Teilsätze), Rohtext zwischen den Wörtern (Leerzeichen, Zeichen vor dem Wort) und Lexikonanalysen
// über lex.analyze. Keine eigene Tokenisierung, kein Satzschnitt, keine Valenz- oder Historikdaten (N-9).
use super::numeral_adjective::is_numeral_adjective;
use super::{befund, eine_lesart, gross, hinweis, klein, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Konfidenz eines wahrscheinlichen Fehlers (G34, Sicherheit „likely“, 800 bis 899); sicher sind 900 und mehr.
const KONF_WAHRSCHEINLICH: u16 = 850;
/// Regel 0040 (RK-D-020) ist zurückgestellt: die Stichprobe in den Romanen zeigte überwiegend Fehlalarme (Lexik-Flexion, unbekannte Formen
/// wie „paar“, „obern“). Der Präzisionsgate verlangt 0 Fehlalarme; deshalb meldet die Regel vorerst nichts.
const AKTIV_0040: bool = false;

const R_0018: &str = "OG-DE-ORTHO-0018";
const R_0019: &str = "OG-DE-ORTHO-0019";
const R_0020: &str = "OG-DE-ORTHO-0020";
const R_0021: &str = "OG-DE-ORTHO-0021";
const R_0022: &str = "OG-DE-ORTHO-0022";
const R_0023: &str = "OG-DE-ORTHO-0023";
const R_0024: &str = "OG-DE-ORTHO-0024";
const R_0025: &str = "OG-DE-ORTHO-0025";
const R_0026: &str = "OG-DE-ORTHO-0026";
const R_0027: &str = "OG-DE-ORTHO-0027";
const R_0028: &str = "OG-DE-ORTHO-0028";
const R_0029: &str = "OG-DE-ORTHO-0029";
const R_0030: &str = "OG-DE-ORTHO-0030";
const R_0031: &str = "OG-DE-ORTHO-0031";
const R_0032: &str = "OG-DE-ORTHO-0032";
const R_0033: &str = "OG-DE-ORTHO-0033";
const R_0034: &str = "OG-DE-ORTHO-0034";
const R_0035: &str = "OG-DE-ORTHO-0035";
const R_0036: &str = "OG-DE-ORTHO-0036";
const R_0037: &str = "OG-DE-ORTHO-0037";
const R_0038: &str = "OG-DE-ORTHO-0038";
const R_0039: &str = "OG-DE-ORTHO-0039";
const R_0040: &str = "OG-DE-ORTHO-0040";
const R_0041: &str = "OG-DE-ORTHO-0041";
const R_0042: &str = "OG-DE-ORTHO-0042";
const R_0043: &str = "OG-DE-ORTHO-0043";
const R_0044: &str = "OG-DE-ORTHO-0044";
const R_0045: &str = "OG-DE-ORTHO-0045";
const R_0046: &str = "OG-DE-ORTHO-0046";
const R_0047: &str = "OG-DE-ORTHO-0047";

/// Wortlisten (alle kleingeschrieben; Vergleich über die Kleinschreibung des Wortes).
const ZEITWORT_VOR_TAGESZEIT: &[&str] = &["heute", "gestern", "vorgestern", "übermorgen", "morgen"];
const TAGESZEIT_NACH_ZEITWORT: &[&str] = &[
    "abend",
    "nacht",
    "mittag",
    "vormittag",
    "nachmittag",
    "mitternacht",
];
const MORGEN_VORWORT: &[&str] = &[
    "guten",
    "schönen",
    "heute",
    "jeden",
    "jedem",
    "jeder",
    "nächsten",
    "letzten",
    "vergangenen",
    "kommenden",
    "frühen",
];
const JEDEN_VORWORT: &[&str] = &[
    "jeden",
    "jedem",
    "jeder",
    "nächsten",
    "letzten",
    "vergangenen",
    "kommenden",
];
const GENITIV_VORWORT: &[&str] = &["eines", "dieses", "jenes"];
const ADVERB_TAGESZEIT: &[&str] = &["abends", "morgens", "mittags", "nachts"];
const ADVERB_GROSS: &[&str] = &[
    "Abends", "Morgens", "Mittags", "Nachts", "Anfangs", "Eingangs",
];
/// Artikel, Possessiv-, Demonstrativ- und Mengenwörter vor einem Nomen (Nomenlesart, kein Adverb).
const ARTIKEL_WORT: &[&str] = &[
    "der", "die", "das", "dem", "den", "des", "ein", "eine", "einem", "einen", "einer", "eines",
    "mein", "meine", "meinem", "meinen", "meiner", "dein", "deine", "deinem", "deinen", "deiner",
    "sein", "seine", "seinem", "seinen", "seiner", "ihr", "ihre", "ihrem", "ihren", "ihrer",
    "unser", "unsere", "unserem", "unseren", "unserer", "euer", "eure", "kein", "keine", "keinem",
    "keinen", "keiner", "jeder", "jede", "jedes", "jedem", "jeden", "diese", "dieser", "dieses",
    "diesem", "diesen", "welche", "am", "vom", "zum", "im", "zu", "von", "bis", "seit", "ab",
    "jenes", "jener",
];
/// Präpositionen, die auch Nomen sind, bleiben nur mit eindeutigem Kontext (Verb oder Komma davor). „Kraft“ und „Laut“ sind hier
/// bewusst nicht enthalten: in „mit aller Kraft“ oder „ein Laut“ sind sie Nomen (Präzisionsgate).
const PRAEP_GROSS: &[&str] = &[
    "Trotz",
    "Dank",
    "Mangels",
    "Angesichts",
    "Seitens",
    "Namens",
    "Inmitten",
    "Betreffs",
    "Bezüglich",
    "Zwecks",
    "Behufs",
];
const PRAEP_VORWORT: &[&str] = &[
    "mit", "aus", "für", "in", "an", "auf", "bei", "von", "zu", "nach", "ohne", "um", "durch",
    "gegen", "vor", "unter", "über", "hinter", "neben", "zwischen", "bis", "seit", "ab", "wegen",
    "aufgrund", "infolge", "anstatt", "statt", "während",
];
/// Fortsetzung eines Präpositionalkasus-Ausdrucks: Artikel oder Pronomen, nach denen eine Präposition folgt (Genitiv/Dativ).
const NP_BEGINN: &[&str] = &[
    "der", "die", "das", "dem", "den", "des", "deiner", "deines", "deinem", "seiner", "seines",
    "seinem", "ihrer", "ihres", "ihrem", "meiner", "meines", "meinem", "unserer", "unseres",
    "unserem", "eurer", "dieser", "dieses", "diesem", "diesen", "allem", "allen", "jeder", "jedes",
    "jedem", "jeden", "einer", "eines", "einem", "einen", "ein", "eine", "keiner", "keines",
    "keinem", "keinen",
];
const PAAR_ZEIT: &[&str] = &[
    "Tage", "Tagen", "Wochen", "Monate", "Monaten", "Jahre", "Jahren", "Stunden", "Minuten",
    "Sekunden", "Momente",
];
/// Paare Nomen klein + Verb getrennt (Katalog RK-D-030, Beispiele der Zeile).
const NOMEN_VERB_PAARE: &[(&str, &str, &str)] = &[
    ("rad", "fahren", "Rad"),
    ("auto", "fahren", "Auto"),
    ("ski", "laufen", "Ski"),
    ("schlange", "stehen", "Schlange"),
    ("klavier", "spielen", "Klavier"),
    ("fuß", "fassen", "Fuß"),
    ("angst", "haben", "Angst"),
];
const PRAEDIKATIV: &[&str] = &["Schuld", "Angst", "Pleite", "Leid", "Bange", "Gram"];
const SEIN_FORM: &[&str] = &[
    "ist", "bin", "bist", "sind", "seid", "war", "waren", "wird", "werden", "wirst", "bleibt",
    "bleiben", "blieb", "blieben", "sei", "seien", "wäre", "wären",
];
const DATIV_PRON: &[&str] = &["mir", "dir", "ihm", "ihr", "uns", "euch", "ihnen"];
const MENGE_NEUTRUM: &[&str] = &[
    "etwas", "nichts", "viel", "wenig", "allerlei", "genug", "mehr", "alles",
];
/// F5b: forms that OG-DE-ORTHO-0025 keeps silent besides the numeral adjectives of § 58 (5) (numeral_adjective.rs). They are
/// the rest of the former list of that rule; „übrig-“ is capitalised by § 57 (1) and is no member of the class, the exception
/// stays here so that no verdict of this rule changes. Other rules do not ask this list.
const ORTHO_0025_KEPT_SILENT: &[&str] = &["anders", "übrige", "übrigen", "übriges", "übrigem"];
const POSSESSIV_SUP: &[&str] = &["ihr", "sein", "dein", "mein", "unser", "euer"];
const ZAHL_VORWORT: &[&str] = &[
    "ein", "eine", "einem", "einen", "einer", "eines", "zwei", "drei", "vier", "fünf", "sechs",
    "sieben", "acht", "neun", "zehn", "elf", "zwölf", "viele", "mehrere", "einige",
];
const ZAHL_SUBST: &[&str] = &["million", "millionen", "milliarde", "milliarden", "dutzend"];
const MONAT_JAHRESZEIT: &[&str] = &[
    "januar",
    "februar",
    "märz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
    "frühling",
    "sommer",
    "herbst",
    "winter",
];
const WOCHENTAG: &[&str] = &[
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonnabend",
    "sonntag",
];
const NATION_KLEIN: &[&str] = &[
    "österreicher",
    "franzosen",
    "engländer",
    "italiener",
    "spanier",
    "russen",
    "chinesen",
    "japaner",
    "amerikaner",
    "schweizer",
    "deutschen",
];
const NATION_VORWORT: &[&str] = &[
    "die", "ein", "eine", "viele", "alle", "einige", "wenige", "mehrere", "zwei", "drei",
];
/// Anrede-Formen der zweiten Person (Einzahl). Die Pluralformen „euch/euer“ sind hier nicht enthalten: im Literaturkorpus steht
/// großgeschriebenes „Euch“ in feierlicher Anrede („Gehabt Euch wohl“), das bleibt ohne Befund (Präzisionsgate, Gegenfall literarisch-1).
const DU_GROSS: &[&str] = &[
    "Dir", "Dich", "Dein", "Deine", "Deinen", "Deinem", "Deiner", "Deines", "Du",
];
const GEO_ER: &[&str] = &[
    "wiener",
    "schweizer",
    "kölner",
    "münchner",
    "pariser",
    "londoner",
    "dresdner",
    "leipziger",
];
const INDEF_ARTIKEL: &[&str] = &["ein", "eine", "einem", "einen", "einer", "eines"];
const REDE_BEGINN: &[&str] = &[
    "komm", "geh", "bleib", "hör", "sieh", "lass", "nimm", "gib", "mach", "warte", "ich", "du",
    "er", "sie", "es", "wir", "ihr", "das", "dies", "bitte", "kommst", "kommt", "gehen", "bist",
    "ist", "sind", "war", "hab", "habe", "hast", "will", "kann", "soll", "muss", "darf", "mag",
    "möchte", "dort", "hier", "jetzt", "heute", "morgen", "nein", "ja", "gut", "schön", "hallo",
    "danke", "kommen",
];
const BRIEF_NACH_KOMMA: &[&str] = &[
    "Ich", "Wir", "Es", "Das", "Hier", "Heute", "Leider", "Bitte", "Gerne", "Ja", "Nein", "Also",
    "Dann", "Doch", "Jetzt", "Vielen",
];
const ANREDE_START: &[&str] = &["liebe", "lieber", "liebes", "liebste", "hallo", "sehr"];
const NAME_KEIN: &[&str] = &[
    "Herr",
    "Frau",
    "Damen",
    "Herren",
    "Kollegen",
    "Kolleginnen",
    "Team",
    "Kunden",
    "Mitarbeiter",
];
const ARTIKEL_NOMEN: &[&str] = &[
    "der", "die", "das", "dem", "den", "des", "ein", "eine", "einem", "einen", "einer", "eines",
    "mein", "meine", "meinem", "meinen", "meiner", "dein", "deine", "deinem", "deinen", "deiner",
    "sein", "seine", "seinem", "seinen", "seiner", "ihr", "ihre", "ihrem", "ihren", "ihrer",
    "unser", "unsere", "unserem", "unseren", "unserer", "euer", "eure", "kein", "keine", "keinem",
    "keinen", "keiner", "jeder", "jede", "jedes", "jedem", "jeden", "diese", "dieser", "dieses",
    "diesem", "diesen",
];
const ABEND_TAG: &[&str] = &[
    "montagabend",
    "dienstagabend",
    "mittwochabend",
    "donnerstagabend",
    "freitagabend",
    "samstagabend",
    "sonntagabend",
];
const DETERMINIERER: &[&str] = &[
    "der", "die", "das", "dem", "den", "des", "ein", "eine", "einem", "einen", "einer", "eines",
    "dieses", "jenes", "jedes", "jeden", "jedem", "jeder", "diesen", "diesem", "dieser", "kein",
    "keinen", "keinem", "keiner", "keine", "mein", "dein", "sein", "ihr", "unser", "euer", "am",
    "im", "vom", "zum", "beim", "fürs",
];

/// Wahrscheinlicher Fehler (G34): Befundart Fehler mit Sicherheit „likely“. Er wird als „wahrscheinlicher Fehler“ angezeigt und nie
/// automatisch angewendet (Ersatz nur als Vorschlag, EditSafety wie bei sicheren Befunden).
pub(super) fn wahrscheinlich(
    regel: u16,
    start: u32,
    end: u32,
    replacement: &str,
    safety: EditSafety,
    evidence: Vec<(String, String)>,
) -> Fund {
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: replacement.to_string(),
            safety,
        }],
        konfidenz: KONF_WAHRSCHEINLICH,
        evidence,
    };
    (b, Kind::Error)
}

fn in_list(liste: &[&str], word: &str) -> bool {
    liste.contains(&word)
}

/// Kleinschreibung des Wortes (wie der Kern sie vergleicht). Ohne Kopie: die Wortsicht hält die Kleinform schon vor und leiht sie aus.
fn klein_from<'a>(w: &'a Wd) -> std::borrow::Cow<'a, str> {
    w.lower()
}

/// Wort ist Nomen (mindestens eine Substantivlesart).
fn nomen(w: &Wd) -> bool {
    eine_lesart(w, |t| t.starts_with("SUB:"))
}

/// Wort ist Adjektiv (attributiv oder prädikativ), ohne Substantivlesart.
fn adjektiv(w: &Wd) -> bool {
    eine_lesart(w, |t| t.starts_with("ADJ")) && !nomen(w)
}

/// Das Wort an Position i ist ein Nomen (Wort mit Substantivlesart); fehlt es, falsch.
fn follows_nomen(s: &Sicht, i: usize) -> bool {
    s.worte.get(i).is_some_and(|x| nomen(x.wd))
}

/// Zwischen den Wörtern a und b liegen nur Leerzeichen (keine Satzzeichen).
fn direct(text: &str, a: &Wd, b: &Wd) -> bool {
    let zw = text.get(a.end as usize..b.start as usize).unwrap_or("x");
    !zw.is_empty() && zw.chars().all(|c| c == ' ' || c == '\u{a0}')
}

/// Erstes Zeichen vor der Position, Leerzeichen und Tabs übersprungen (None am Textanfang).
fn zeichen_before(text: &str, pos: u32) -> Option<char> {
    text.get(..pos as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t'])
        .chars()
        .last()
}

/// Wort beginnt einen Satz oder eine Äußerung (Satzanfang, nach Satzzeichen, Anführung oder Absatzwechsel).
fn satzbeginn(text: &str, pos: u32) -> bool {
    match zeichen_before(text, pos) {
        None => true,
        Some(c) => matches!(
            c,
            '.' | '!'
                | '?'
                | ':'
                | ';'
                | '„'
                | '"'
                | '“'
                | '«'
                | '»'
                | '('
                | '['
                | '–'
                | '—'
                | '\n'
                | '‚'
                | '‘'
                | '\''
        ),
    }
}

/// Wort beginnt einen Absatz (nur Leerzeichen oder Absatzwechsel davor).
fn absatzbeginn(text: &str, pos: u32) -> bool {
    match zeichen_before(text, pos) {
        None => true,
        Some(c) => c == '\n',
    }
}

/// Briefkontext des Textes: eine Zeile beginnt mit einer Anrede (Liebe …, Lieber …, Sehr geehrte …, Hallo …). Dann ist Großschreibung
/// nach „Sie/Du“ in Briefen zulässig (RK-D-072: Option im Brief, Fehler außerhalb).
fn letter_kontext(text: &str) -> bool {
    text.split('\n').any(|z| {
        let t = z.trim_start();
        t.starts_with("Liebe ")
            || t.starts_with("Lieber ")
            || t.starts_with("Sehr geehrte")
            || t.starts_with("Hallo ")
    })
}

/// Hilfsfunktion: die Wörter in Reihenfolge (Position, Wort) ab Index i ohne Abbruch.
fn wd_at<'a, 's, 't>(s: &'a Sicht<'s, 't>, i: usize) -> Option<&'a Wd<'t>> {
    s.worte.get(i).map(|x| x.wd)
}

/// Regelindex der Regel OG-DE-ORTHO-00NN (NN = 18 bis 47). Die Indizes löst die Regeltabelle einmal je Prozess auf (Laufzeit).
fn ix(nr: usize) -> Option<u16> {
    static INDIZES: std::sync::OnceLock<[Option<u16>; 30]> = std::sync::OnceLock::new();
    INDIZES.get_or_init(|| {
        let ids: [&str; 30] = [
            R_0018, R_0019, R_0020, R_0021, R_0022, R_0023, R_0024, R_0025, R_0026, R_0027, R_0028,
            R_0029, R_0030, R_0031, R_0032, R_0033, R_0034, R_0035, R_0036, R_0037, R_0038, R_0039,
            R_0040, R_0041, R_0042, R_0043, R_0044, R_0045, R_0046, R_0047,
        ];
        let mut tab: [Option<u16>; 30] = [None; 30];
        for (k, id) in ids.iter().enumerate() {
            tab[k] = rule_index(id);
        }
        tab
    })[nr - 18]
}

/// Prüft einen Satz mit den Regeln OG-DE-ORTHO-0018 bis 0047 (Aufruf aus ortho::check, nach den Regeln 0001 bis 0017).
/// Klassenbit je Wortliste (Vorfilter, einmal je Satz). Ein Bit steht für eine Liste, die eine Regel als notwendige Bedingung
/// prüft: fehlt die Klasse im Satz, kann die Regel keinen Befund erzeugen und wird übersprungen (Laufzeit).
const K_TN: u64 = 1 << 0;
const K_ZV: u64 = 1 << 1;
const K_TA: u64 = 1 << 2;
const K_AG: u64 = 1 << 3;
const K_PG: u64 = 1 << 4;
const K_PAAR: u64 = 1 << 5;
const K_EIN: u64 = 1 << 6;
const K_NV: u64 = 1 << 7;
const K_PRAED: u64 = 1 << 8;
const K_MG: u64 = 1 << 9;
const K_BM: u64 = 1 << 10;
const K_POSS: u64 = 1 << 11;
const K_AM: u64 = 1 << 12;
const K_ST: u64 = 1 << 13;
const K_ALS: u64 = 1 << 14;
const K_ORD: u64 = 1 << 15;
const K_ZS: u64 = 1 << 16;
const K_ZV2: u64 = 1 << 17;
const K_VI: u64 = 1 << 18;
const K_MW: u64 = 1 << 19;
const K_DE: u64 = 1 << 20;
const K_AUF: u64 = 1 << 21;
const K_PA: u64 = 1 << 22;
const K_UND: u64 = 1 << 23;
const K_FU: u64 = 1 << 24;
const K_GE: u64 = 1 << 25;
const K_TI: u64 = 1 << 26;
const K_TI1: u64 = 1 << 27;
const K_NA: u64 = 1 << 28;
const K_DU: u64 = 1 << 29;
const K_IN: u64 = 1 << 30;
const K_FF: u64 = 1 << 31;
const K_AB: u64 = 1 << 32;
const K_WE: u64 = 1 << 33;
const K_WN: u64 = 1 << 34;
const K_REDE: u64 = 1 << 35;
const K_Q: u64 = 1 << 36;

/// Klassen mit ihren Wörtern (kleingeschrieben). Jede Liste spiegelt die Wortliste der Regel, die sie vorfiltert.
const KLASSENLISTEN: &[(u64, &[&str])] = &[
    (
        K_TN,
        &[
            "abend",
            "nacht",
            "mittag",
            "vormittag",
            "nachmittag",
            "mitternacht",
        ],
    ),
    (
        K_ZV,
        &["heute", "gestern", "vorgestern", "übermorgen", "morgen"],
    ),
    (
        K_TA,
        &[
            "morgen",
            "mittag",
            "abend",
            "nacht",
            "vormittag",
            "nachmittag",
            "mitternacht",
            "abends",
            "morgens",
            "mittags",
            "nachts",
        ],
    ),
    (
        K_AG,
        &[
            "abends", "morgens", "mittags", "nachts", "anfangs", "eingangs",
        ],
    ),
    (
        K_PG,
        &[
            "trotz",
            "dank",
            "mangels",
            "angesichts",
            "seitens",
            "namens",
            "inmitten",
            "betreffs",
            "bezüglich",
            "zwecks",
            "behufs",
        ],
    ),
    (K_PAAR, &["paar"]),
    (K_EIN, &["ein"]),
    (
        K_NV,
        &["rad", "auto", "ski", "schlange", "klavier", "fuß", "angst"],
    ),
    (
        K_PRAED,
        &["schuld", "angst", "pleite", "leid", "bange", "gram"],
    ),
    (
        K_MG,
        &[
            "etwas", "nichts", "viel", "wenig", "allerlei", "genug", "mehr", "alles",
        ],
    ),
    (K_BM, &["bestes", "möglichstes"]),
    (K_POSS, &["ihr", "sein", "dein", "mein", "unser", "euer"]),
    (K_AM, &["am"]),
    (K_ALS, &["als", "fürs"]),
    (
        K_ORD,
        &[
            "erste",
            "erstes",
            "letzte",
            "letztes",
            "zweites",
            "drittes",
            "nächstes",
        ],
    ),
    (
        K_ZS,
        &["million", "millionen", "milliarde", "milliarden", "dutzend"],
    ),
    (
        K_ZV2,
        &[
            "ein", "eine", "einem", "einen", "einer", "eines", "zwei", "drei", "vier", "fünf",
            "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "viele", "mehrere",
            "einige",
        ],
    ),
    (K_VI, &["viertel"]),
    (
        K_MW,
        &[
            "januar",
            "februar",
            "märz",
            "april",
            "mai",
            "juni",
            "juli",
            "august",
            "september",
            "oktober",
            "november",
            "dezember",
            "frühling",
            "sommer",
            "herbst",
            "winter",
            "montag",
            "dienstag",
            "mittwoch",
            "donnerstag",
            "freitag",
            "samstag",
            "sonnabend",
            "sonntag",
        ],
    ),
    (K_DE, &["deutsch"]),
    (K_AUF, &["auf"]),
    (K_PA, &["jung", "arm", "groß"]),
    (K_UND, &["und"]),
    (K_FU, &["her", "wider", "aber", "o"]),
    (
        K_GE,
        &[
            "wiener",
            "schweizer",
            "kölner",
            "münchner",
            "pariser",
            "londoner",
            "dresdner",
            "leipziger",
        ],
    ),
    (
        K_TI,
        &["abend", "sonntag", "bürgermeister", "majestät", "vater"],
    ),
    (K_TI1, &["heilige", "weiße", "regierende", "seine"]),
    (
        K_NA,
        &[
            "österreicher",
            "franzosen",
            "engländer",
            "italiener",
            "spanier",
            "russen",
            "chinesen",
            "japaner",
            "amerikaner",
            "schweizer",
            "deutschen",
        ],
    ),
    (
        K_DU,
        &[
            "dir", "dich", "dein", "deine", "deinen", "deinem", "deiner", "deines", "du",
        ],
    ),
    (K_IN, &["ein", "eine", "einem", "einen", "einer", "eines"]),
    (K_FF, &["anzeige", "höchste", "bedenken", "essen"]),
    (
        K_AB,
        &[
            "montagabend",
            "dienstagabend",
            "mittwochabend",
            "donnerstagabend",
            "freitagabend",
            "samstagabend",
            "sonntagabend",
        ],
    ),
    (
        K_WE,
        &[
            "bezug", "acht", "ende", "fuß", "kraft", "grunde", "abruf", "hilfe",
        ],
    ),
    (
        K_WN,
        &[
            "folgenden",
            "allgemeinen",
            "übrigen",
            "neue",
            "reine",
            "besten",
            "laufenden",
        ],
    ),
    (
        K_REDE,
        &[
            "komm", "geh", "bleib", "hör", "sieh", "lass", "nimm", "gib", "mach", "warte", "ich",
            "du", "er", "sie", "es", "wir", "ihr", "das", "dies", "bitte", "kommst", "kommt",
            "gehen", "bist", "ist", "sind", "war", "hab", "habe", "hast", "will", "kann", "soll",
            "muss", "darf", "mag", "möchte", "dort", "hier", "jetzt", "heute", "morgen", "nein",
            "ja", "gut", "schön", "hallo", "danke", "kommen",
        ],
    ),
];

/// Klassenmaske des Satzes: Vereinigung der Klassen aller Wörter (Wortliste über die kleingeschriebene Form, dazu die
/// Großschreibung „…sten“ und das öffnende Anführungszeichen vor dem Wort). Einmal je Satz, ohne Allokation.
fn satzmerkmale(text: &str, s: &Sicht) -> u64 {
    let subject = klassenfach();
    let mut bits = 0u64;
    let bytes = text.as_bytes();
    for w in &s.worte {
        let wd = w.wd;
        let key: &str = &wd.klein;
        for (wort, b) in &subject[subject_index(key)] {
            if *wort == key {
                bits |= *b;
                break;
            }
        }
        if wd.first_upper() && wd.klein.ends_with("sten") {
            bits |= K_ST;
        }
        if anfuehrung_before(bytes, wd.start as usize) {
            bits |= K_Q;
        }
    }
    bits
}

/// Fachindex eines Schlüssels: Länge (höchstens 15 Byte) und erstes Byte. Je Fach wenige Wörter, daher kurze Suche (Laufzeit).
fn subject_index(wort: &str) -> usize {
    let b = wort.as_bytes();
    let length = b.len().min(15);
    let erstes = usize::from(b.first().copied().unwrap_or(0));
    length * 256 + erstes
}

/// Klassenfächer: je Fach die Wörter mit gleicher Länge und gleichem Anfangsbyte, mit vereinigten Klassenbits. Einmal je Prozess.
fn klassenfach() -> &'static [Vec<(&'static str, u64)>] {
    static FACH: std::sync::OnceLock<Vec<Vec<(&'static str, u64)>>> = std::sync::OnceLock::new();
    FACH.get_or_init(|| {
        let mut together: std::collections::BTreeMap<&'static str, u64> =
            std::collections::BTreeMap::new();
        for (bits, worte) in KLASSENLISTEN {
            for wort in worte.iter() {
                *together.entry(*wort).or_insert(0u64) |= *bits;
            }
        }
        let mut fach: Vec<Vec<(&'static str, u64)>> = vec![Vec::new(); 16 * 256];
        for (wort, bits) in together {
            fach[subject_index(wort)].push((wort, bits));
        }
        fach
    })
}

/// Vor der Position steht (nach Leerzeichen und Tabs) das öffnende Anführungszeichen „ (UTF-8 E2 80 9E). Dasselbe Ergebnis wie
/// `zeichen_davor(…) == Some('„')`, aber ohne Zerlegung in Zeichen (Laufzeit: diese Prüfung läuft je Wort des Satzes).
fn anfuehrung_before(b: &[u8], pos: usize) -> bool {
    let mut k = pos.min(b.len());
    while k > 0 && (b[k - 1] == b' ' || b[k - 1] == b'\t') {
        k -= 1;
    }
    k >= 3 && b[k - 3..k] == [0xE2, 0x80, 0x9E]
}

/// Prüft einen Satz mit den Regeln OG-DE-ORTHO-0018 bis 0047 (Aufruf aus ortho::check, nach den Regeln 0001 bis 0017).
/// Vorfilter: eine Regel läuft nur, wenn alle Klassen ihres Bedarfs im Satz vorkommen (siehe satzmerkmale). Die Regeln
/// 0040 (abgeschaltet), 0042 und 0043 (nur am Satzanfang) laufen ohne Vorfilter.
pub(super) fn pruefe(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    let m = satzmerkmale(text, s);
    let has = |bedarf: u64| (m & bedarf) == bedarf;
    if has(K_TN | K_ZV) {
        zeitwort_tageszeit(text, s, out);
    }
    if has(K_TA) {
        tageszeit_after_word(text, s, out);
    }
    if has(K_AG) {
        adverb_gross_middle(text, s, out);
    }
    if has(K_PG) {
        praeposition_gross_middle(text, s, out);
    }
    if has(K_PAAR | K_EIN) {
        pair_zeitnomen(text, s, out);
    }
    if has(K_NV) {
        nomen_klein_with_verb(text, s, out);
    }
    if has(K_PRAED) {
        praedikativ_gross(text, s, out);
    }
    if has(K_MG) {
        mengenwort_adjektiv(text, s, out);
    }
    if has(K_BM | K_POSS) {
        possessiv_superlativ(text, s, out);
    }
    if has(K_AM | K_ST) {
        am_superlativ(text, s, lex, region, out);
    }
    if has(K_ALS | K_ORD) {
        ordinal_als_erste(text, s, out);
    }
    if has(K_ZS | K_ZV2) {
        zahlsubstantiv(text, s, out);
    }
    if has(K_VI) {
        ein_viertel(text, s, out);
    }
    if has(K_MW) {
        monat_wochentag(text, s, out);
    }
    if has(K_DE | K_AUF) {
        auf_deutsch(text, s, out);
    }
    if has(K_PA | K_UND) {
        paarformel(text, s, out);
    }
    if has(K_FU | K_UND) {
        feste_substantivgruppe(text, s, out);
    }
    if has(K_GE) {
        geografisch_adjektiv(text, s, out);
    }
    if has(K_TI | K_TI1) {
        fixed_title(text, s, out);
    }
    if has(K_NA) {
        nationalitaet(text, s, out);
    }
    if has(K_DU) {
        anrede_du(text, s, out);
    }
    if has(K_IN) {
        adjektiv_gross_after_artikel(text, s, lex, region, out);
    }
    substantiv_klein_after_artikel(text, s, lex, region, out);
    if has(K_REDE | K_Q) {
        rede_klein(text, s, out);
    }
    letter_anrede_klein(text, s, out);
    letter_anrede_without_title(text, s, out);
    if has(K_FF) {
        feste_fuegung(text, s, out);
    }
    if has(K_AB) {
        abend_zusammen(text, s, out);
    }
    if has(K_WE) {
        praepositional_wendung(text, s, out);
    }
    if has(K_WN) {
        phrase_klein_middle(text, s, out);
    }
}

/// Regel 0018 (RK-D-023): Tageszeit nach „heute/gestern/vorgestern/übermorgen/morgen“ groß (heute Abend, gestern Nacht).
fn zeitwort_tageszeit(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(18) else { return };
    for i in 1..s.worte.len() {
        let (Some(before), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, before, cur)
            || !in_list(ZEITWORT_VOR_TAGESZEIT, &klein_from(before))
            || !in_list(TAGESZEIT_NACH_ZEITWORT, cur.text)
        {
            continue;
        }
        let gross_form = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &gross_form,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &gross_form),
                ev("structure", "tageszeit-nomen"),
            ],
        ));
    }
}

/// Regel 0019 (RK-D-025, RK-D-052): Morgen und Tageszeit-Nomen groß nach Vorwort (guten Morgen, heute Morgen, jeden Abend,
/// eines Abends, zu Mittag). Der Fall „am Morgen“ gehört zu OG-DE-ORTHO-0003.
fn tageszeit_after_word(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(19) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur) {
            continue;
        }
        let v = klein_from(vor);
        let ersatz: Option<String> = if cur.text == "morgen" && in_list(MORGEN_VORWORT, &v) {
            Some("Morgen".to_string())
        } else if (in_list(TAGESZEIT_NACH_ZEITWORT, cur.text) && in_list(JEDEN_VORWORT, &v))
            || (in_list(ADVERB_TAGESZEIT, cur.text) && in_list(GENITIV_VORWORT, &v))
        {
            Some(gross(cur.text))
        } else if cur.text == "mittag" && v == "zu" {
            Some("Mittag".to_string())
        } else {
            None
        };
        let Some(ersatz) = ersatz else { continue };
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "tageszeit-nomen"),
            ],
        ));
    }
}

/// Regel 0020 (RK-D-022): Adverbien aus Substantiven mitten im Satz klein (er kam Abends → abends). Genitiv mit Artikel bleibt groß.
fn adverb_gross_middle(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(20) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        // Genitiv mit Artikel bleibt groß, auch mit einem Adjektiv dazwischen („eines kalten Morgens“). Die Nachbarschaft wird
        // erst geprüft, wenn das Wort selbst ein Adverb aus der Liste ist (Laufzeit: sonst drei Listensuchen je Wort).
        if !in_list(ADVERB_GROSS, cur.text)
            || satzbeginn(text, cur.start)
            || in_list(ARTIKEL_WORT, &klein_from(vor))
        {
            continue;
        }
        let artikel_nahe = (1..=3).any(|k| {
            i >= k && wd_at(s, i - k).is_some_and(|w| in_list(ARTIKEL_WORT, &klein_from(w)))
        });
        if artikel_nahe {
            continue;
        }
        let ersatz = klein(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "adverb-nomen"),
            ],
        ));
    }
}

/// Regel 0021 (RK-D-021): desubstantivierte Präpositionen klein, wenn sie mitten im Satz als Präposition mit Genitiv oder Dativ
/// stehen (Trotz des Regens → trotz des Regens). Vor dem Wort kein Artikel und keine Präposition (sonst Nomen).
fn praeposition_gross_middle(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(21) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !in_list(PRAEP_GROSS, cur.text) || satzbeginn(text, cur.start) {
            continue;
        }
        let v = klein_from(vor);
        if in_list(ARTIKEL_WORT, &v) || in_list(PRAEP_VORWORT, &v) || v == "und" || v == "oder" {
            continue;
        }
        // Präpositionsgebrauch nur nach einem Verb oder einem Komma („Er handelte Trotz …“, „…, Trotz …“); sonst kann es ein Nomen sein.
        if !(eine_lesart(vor, |t| t.starts_with("VER:"))
            || zeichen_before(text, cur.start) == Some(','))
        {
            continue;
        }
        let Some(after) = wd_at(s, i + 1) else {
            continue;
        };
        if !direct(text, cur, after) {
            continue;
        }
        if !(in_list(NP_BEGINN, &klein_from(after)) || after.first_upper()) {
            continue;
        }
        let ersatz = klein(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "praeposition"),
            ],
        ));
    }
}

/// Regel 0022 (RK-D-027): „ein Paar“ mit Zeitnomen ist „ein paar“ (= einige); das Paar (zwei) bleibt bei Dingen wie Schuhe.
fn pair_zeitnomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(22) else { return };
    for i in 1..s.worte.len().saturating_sub(1) {
        let (Some(vor), Some(cur), Some(nach)) = (wd_at(s, i - 1), wd_at(s, i), wd_at(s, i + 1))
        else {
            continue;
        };
        if cur.text != "Paar"
            || klein_from(vor) != "ein"
            || !direct(text, vor, cur)
            || !direct(text, cur, nach)
            || !in_list(PAAR_ZEIT, nach.text)
        {
            continue;
        }
        out.push(befund(
            r,
            cur.start,
            cur.end,
            "paar",
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", "paar"),
                ev("structure", "zeitangabe"),
            ],
        ));
    }
}

/// Regel 0023 (RK-D-030): Nomen klein vor einem getrennten Verb (rad fahren → Rad fahren), aus geschlossener Paarliste.
fn nomen_klein_with_verb(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(23) else { return };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (Some(cur), Some(nach)) = (wd_at(s, i), wd_at(s, i + 1)) else {
            continue;
        };
        if !direct(text, cur, nach) {
            continue;
        }
        for (nomen_klein, verb, ersatz) in NOMEN_VERB_PAARE {
            if cur.text == *nomen_klein && nach.text == *verb {
                out.push(befund(
                    r,
                    cur.start,
                    cur.end,
                    ersatz,
                    EditSafety::SingleToken,
                    vec![
                        ev("anchor", cur.text),
                        ev("expected", ersatz),
                        ev("structure", "nominalverbindung"),
                    ],
                ));
            }
        }
    }
}

/// Regel 0024 (RK-D-026): Prädikative „Schuld, Angst, Pleite, Leid, Bange, Gram“ nach sein/werden/bleiben klein (ich bin schuld).
fn praedikativ_gross(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(24) else { return };
    for i in 1..s.worte.len() {
        let Some(cur) = wd_at(s, i) else { continue };
        if !in_list(PRAEDIKATIV, cur.text) || satzbeginn(text, cur.start) {
            continue;
        }
        let Some(vor) = wd_at(s, i - 1) else { continue };
        if !direct(text, vor, cur) {
            continue;
        }
        let v = klein_from(vor);
        let sein_before = in_list(SEIN_FORM, &v);
        let pronomen_sein = in_list(DATIV_PRON, &v)
            && i >= 2
            && wd_at(s, i - 2).is_some_and(|x| in_list(SEIN_FORM, &klein_from(x)));
        if !(sein_before || pronomen_sein) {
            continue;
        }
        let ersatz = klein(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "praedikativ"),
            ],
        ));
    }
}

/// Regel 0025 (RK-D-040, RK-D-040a, RK-D-041a): Adjektiv nach „etwas/nichts/viel …“ ohne folgendes Nomen wird groß (etwas Neues);
/// nach „viele/alle/einige …“ ebenso bei Pluralendung (viele Abgeordnete).
fn mengenwort_adjektiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(25) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur)
            || cur.text.chars().next().is_none_or(|c| !c.is_lowercase())
            || is_numeral_adjective(cur.text)
            || in_list(ORTHO_0025_KEPT_SILENT, cur.text)
        {
            continue;
        }
        let v = klein_from(vor);
        // Nur neutrale Mengenwörter (etwas, nichts, viel …; alles mit „gute“). Pluralformen (viele, alle, einige) bleiben außen vor:
        // dort sind Adjektive vor unbekannten Nomen und pronominale Verwendungen zu häufig (Stichprobe: alle übrigen, viele kleine).
        let ending_ok = match &*v {
            "alles" => cur.text.ends_with("es") || cur.text.ends_with('e'),
            _ => in_list(MENGE_NEUTRUM, &v) && cur.text.ends_with("es"),
        };
        if !ending_ok || !adjektiv(cur) || follows_nomen(s, i + 1) {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "substantiviert"),
            ],
        ));
    }
}

/// Regel 0026 (RK-D-041b): Possessiv + substantivierter Superlativ groß (ihr Bestes), ohne folgendes Nomen.
fn possessiv_superlativ(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(26) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur)
            || !in_list(POSSESSIV_SUP, &klein_from(vor))
            || cur.text.chars().next().is_none_or(|c| !c.is_lowercase())
        {
            continue;
        }
        // Nur die festen Wendungen „ihr Bestes“, „sein Möglichstes“ (Stichprobe: „sein erstes Ziel“ ist attributiv und bleibt klein).
        let superlativ = matches!(cur.text, "bestes" | "möglichstes");
        if !superlativ || !adjektiv(cur) || follows_nomen(s, i + 1) {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "substantiviert"),
            ],
        ));
    }
}

/// Feste Nomen nach „am“ mit Superlativform (das Nötigste, RK-D-043): im Zweifel still (P9). Kleingeschrieben. „am Besten“ bleibt
/// Fehler: die adverbiale Verwendung („am Besten wäre …“, RW § 58 (2)) ist die übliche, und das Lexikon führt kein eigenes Nomen dazu.
const NOMEN_AM_SUPERLATIV: &[&str] = &["nötigsten"];

/// Regel 0027 (RK-D-043, Version 2 in P9): „am“ + Superlativ klein (am Besten → am besten); nicht am Satzanfang. Gemeldet wird eine
/// großgeschriebene Form auf -sten nach „am“ mitten im Satz ohne Nomenlesart im Lexikon („am Steilsten“, „am Schnellsten“) als Fehler.
/// Im Zweifel still: Nomenlesart im Lexikon („das Beste“, „das Nötigste“), Satzanfang (Überschriften eingeschlossen).
fn am_superlativ(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    let Some(r) = ix(27) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if klein_from(vor) != "am"
            || !direct(text, vor, cur)
            || satzbeginn(text, vor.start)
            || !cur.text.ends_with("sten")
            || !cur.first_upper()
        {
            continue;
        }
        let klein_form = klein(cur.text);
        let adjektiv_lesart = lex
            .analyze(&klein_form, false, region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("ADJ"));
        if !adjektiv_lesart {
            continue;
        }
        // P9: ein lexikalisches Nomen (SUB ohne Endung „:ADJ“) macht die Form zum Nomen; dann bleibt die Regel still. Das Lexikon
        // führt jede großgeschriebene Adjektivform als substantiviertes Adjektiv („SUB:…:ADJ“); das zählt nicht als Nomen. Die feste
        // Liste NOMEN_AM_SUPERLATIV schützt die lexikalisierten Nomen, die das Lexikon nicht getrennt führt (im Zweifel still).
        let lexikalisch = lex
            .analyze(cur.text, false, region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("SUB") && !c.tag.ends_with(":ADJ"));
        if lexikalisch || NOMEN_AM_SUPERLATIV.contains(&klein_form.as_str()) {
            continue;
        }
        let ersatz = klein_form;
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "superlativ"),
            ],
        ));
    }
}

/// Regel 0028 (RK-D-045): „als erstes“, „fürs erste“ (substantiviertes Ordinalzahlwort) groß, ohne folgendes Nomen.
fn ordinal_als_erste(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(28) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        let v = klein_from(vor);
        // Ein großgeschriebenes Folgewort ist ein Nomen („als erste Viertelfinalistin“): dann bleibt das Ordinalzahlwort klein.
        if !(v == "als" || v == "fürs")
            || !direct(text, vor, cur)
            || follows_nomen(s, i + 1)
            || s.worte.get(i + 1).is_some_and(|x| x.wd.first_upper())
        {
            continue;
        }
        if !in_list(
            &[
                "erste",
                "erstes",
                "letzte",
                "letztes",
                "zweites",
                "drittes",
                "nächstes",
            ],
            cur.text,
        ) {
            continue;
        }
        // Hinweis (H): auf dem Silberstandard (Reddit dev) lag die Trefferquote bei rund 57 %; sicher erst nach Nachschärfung.
        let ersatz = gross(cur.text);
        out.push(hinweis(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "ordinal"),
            ],
        ));
    }
}

/// Regel 0029 (RK-D-050): Zahlsubstantive Million, Milliarde, Dutzend groß (eine Million, zwei Millionen).
fn zahlsubstantiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(29) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !in_list(ZAHL_SUBST, cur.text)
            || !in_list(ZAHL_VORWORT, &klein_from(vor))
            || !direct(text, vor, cur)
        {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "zahlsubstantiv"),
            ],
        ));
    }
}

/// Regel 0030 (RK-D-051): „ein Viertel“ als Nomen vor einer Genitiv- oder Präpositionalergänzung groß (ein viertel der …).
fn ein_viertel(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(30) else { return };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (Some(cur), Some(nach)) = (wd_at(s, i), wd_at(s, i + 1)) else {
            continue;
        };
        if cur.text != "viertel" || i == 0 {
            continue;
        }
        let vor = wd_at(s, i - 1).map(klein_from).unwrap_or_default();
        if vor != "ein"
            || !direct(text, cur, nach)
            || !in_list(&["der", "des", "den", "dem", "von", "vom"], nach.text)
        {
            continue;
        }
        out.push(befund(
            r,
            cur.start,
            cur.end,
            "Viertel",
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", "Viertel"),
                ev("structure", "bruchzahl"),
            ],
        ));
    }
}

/// Regel 0031 (RK-D-068): Monate und Jahreszeiten nach im/vom/seit/bis groß (im Mai); Wochentage nach jeden/nächsten groß
/// (jeden Montag). Wochentage nach am/vom sind OG-DE-ORTHO-0003.
fn monat_wochentag(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(31) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur) {
            continue;
        }
        let v = klein_from(vor);
        let trifft = (in_list(MONAT_JAHRESZEIT, cur.text)
            && in_list(&["im", "vom", "seit", "bis", "ab"], &v))
            || (in_list(WOCHENTAG, cur.text) && in_list(JEDEN_VORWORT, &v));
        if !trifft {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "monat-wochentag"),
            ],
        ));
    }
}

/// Regel 0032 (RK-D-049): „auf Deutsch“ (Präpositionalfügung) groß; „auf deutsche Art“ bleibt Attribut.
fn auf_deutsch(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(32) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if cur.text != "deutsch"
            || klein_from(vor) != "auf"
            || !direct(text, vor, cur)
            || follows_nomen(s, i + 1)
        {
            continue;
        }
        out.push(befund(
            r,
            cur.start,
            cur.end,
            "Deutsch",
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", "Deutsch"),
                ev("structure", "sprache"),
            ],
        ));
    }
}

/// Regel 0033 (RK-D-046): Paarformeln für Personen groß (jung und alt, arm und reich, groß und klein) nach Präposition oder Komma.
fn paarformel(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(33) else { return };
    const PAARE: &[(&str, &str, &str, &str)] = &[
        ("jung", "und", "alt", "Jung und Alt"),
        ("arm", "und", "reich", "Arm und Reich"),
        ("groß", "und", "klein", "Groß und Klein"),
    ];
    for i in 1..s.worte.len().saturating_sub(2) {
        let (Some(vor), Some(a), Some(b), Some(c)) = (
            wd_at(s, i - 1),
            wd_at(s, i),
            wd_at(s, i + 1),
            wd_at(s, i + 2),
        ) else {
            continue;
        };
        for (x, y, z, ersatz) in PAARE {
            if a.text != *x
                || b.text != *y
                || c.text != *z
                || !direct(text, a, b)
                || !direct(text, b, c)
            {
                continue;
            }
            let praep = in_list(PRAEP_VORWORT, &klein_from(vor))
                || text
                    .get(vor.end as usize..a.start as usize)
                    .is_some_and(|zw| zw.contains(','));
            if !praep || follows_nomen(s, i + 3) {
                continue;
            }
            out.push(befund(
                r,
                a.start,
                c.end,
                ersatz,
                EditSafety::MultiToken,
                vec![
                    ev(
                        "anchor",
                        text.get(a.start as usize..c.end as usize).unwrap_or(""),
                    ),
                    ev("expected", ersatz),
                    ev("structure", "paarformel"),
                ],
            ));
        }
    }
}

/// Regel 0034 (RK-D-048): feste substantivierte Fügungen groß (das Hin und Her, das Für und Wider, ohne Wenn und Aber, das A und O).
fn feste_substantivgruppe(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(34) else { return };
    const FUEGUNGEN: &[(&str, &str, &str, &str, &str)] = &[
        ("das", "hin", "und", "her", "Hin und Her"),
        ("das", "für", "und", "wider", "Für und Wider"),
        ("ohne", "wenn", "und", "aber", "Wenn und Aber"),
        ("das", "a", "und", "o", "A und O"),
    ];
    for i in 1..s.worte.len().saturating_sub(2) {
        let vor = match wd_at(s, i - 1) {
            Some(v) => klein_from(v),
            None => continue,
        };
        let (Some(a), Some(b), Some(c)) = (wd_at(s, i), wd_at(s, i + 1), wd_at(s, i + 2)) else {
            continue;
        };
        for (kind, x, y, z, ersatz) in FUEGUNGEN {
            if vor != *kind
                || a.text != *x
                || b.text != *y
                || c.text != *z
                || !direct(text, a, b)
                || !direct(text, b, c)
            {
                continue;
            }
            out.push(befund(
                r,
                a.start,
                c.end,
                ersatz,
                EditSafety::MultiToken,
                vec![
                    ev(
                        "anchor",
                        text.get(a.start as usize..c.end as usize).unwrap_or(""),
                    ),
                    ev("expected", ersatz),
                    ev("structure", "festes-nomen"),
                ],
            ));
        }
    }
}

/// Regel 0035 (RK-D-061): Adjektive aus Ortsnamen auf -er groß, wenn ein großes Wort folgt (wiener Würstchen → Wiener Würstchen).
fn geografisch_adjektiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(35) else { return };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (Some(cur), Some(nach)) = (wd_at(s, i), wd_at(s, i + 1)) else {
            continue;
        };
        if !in_list(GEO_ER, cur.text) || !direct(text, cur, nach) || !nach.first_upper() {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "geografisch"),
            ],
        ));
    }
}

/// Regel 0036 (RK-D-064): feste Titel und Feiertage groß (der Heilige Abend, Seine Majestät, der Regierende Bürgermeister).
fn fixed_title(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(36) else { return };
    const TITEL: &[(&str, &str, &str)] = &[
        ("heilige", "abend", "Heilige Abend"),
        ("weiße", "sonntag", "Weiße Sonntag"),
        ("regierende", "bürgermeister", "Regierende Bürgermeister"),
        ("seine", "majestät", "Seine Majestät"),
        ("heilige", "vater", "Heilige Vater"),
    ];
    for i in 0..s.worte.len().saturating_sub(1) {
        let (Some(a), Some(b)) = (wd_at(s, i), wd_at(s, i + 1)) else {
            continue;
        };
        for (x, y, ersatz) in TITEL {
            if a.text == *x && b.text == *y && direct(text, a, b) {
                out.push(befund(
                    r,
                    a.start,
                    b.end,
                    ersatz,
                    EditSafety::MultiToken,
                    vec![
                        ev(
                            "anchor",
                            text.get(a.start as usize..b.end as usize).unwrap_or(""),
                        ),
                        ev("expected", ersatz),
                        ev("structure", "festes-nomen"),
                    ],
                ));
            }
        }
    }
}

/// Regel 0037 (RK-D-067): Nationalitätsnomen groß (die Deutschen, ein Österreicher); vor folgendem Nomen bleibt das Adjektiv klein.
fn nationalitaet(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(37) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !in_list(NATION_KLEIN, cur.text)
            || !in_list(NATION_VORWORT, &klein_from(vor))
            || !direct(text, vor, cur)
        {
            continue;
        }
        if follows_nomen(s, i + 1) || s.worte.get(i + 1).is_some_and(|x| x.wd.first_upper()) {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "nationalitaet"),
            ],
        ));
    }
}

/// Regel 0038 (RK-D-072): „du/dir/dich/dein/euch“ mitten im Satz groß sind außerhalb von Briefen Fehler (Dir gut → dir gut).
fn anrede_du(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(38) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !in_list(DU_GROSS, cur.text)
            || satzbeginn(text, cur.start)
            || in_list(DETERMINIERER, &klein_from(vor))
        {
            continue;
        }
        // Briefkontext erst prüfen, wenn ein Kandidat vorliegt (der Textdurchlauf ist teuer und selten nötig).
        if letter_kontext(text) {
            continue;
        }
        let ersatz = klein(cur.text);
        // Wahrscheinlich (E?, G34): Zitate (Vaterunser, Verse) und Gedichtanreden sind möglich; die Stichprobe lag bei rund 86 %.
        out.push(wahrscheinlich(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "anrede-du"),
            ],
        ));
    }
}

/// Regel 0039 (RK-D-031): Adjektiv nach unbestimmtem Artikel und vor Nomen groß (ein Zeitloses Design → ein zeitloses Design).
/// Mit bestimmtem Artikel (das Grüne Gewölbe) keine Meldung, weil dort Eigennamen vorkommen.
fn adjektiv_gross_after_artikel(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    let Some(r) = ix(39) else { return };
    for i in 1..s.worte.len().saturating_sub(1) {
        let (Some(vor), Some(cur), Some(nach)) = (wd_at(s, i - 1), wd_at(s, i), wd_at(s, i + 1))
        else {
            continue;
        };
        if !cur.first_upper()
            || !in_list(INDEF_ARTIKEL, &klein_from(vor))
            || !direct(text, cur, nach)
            || !nomen(nach)
        {
            continue;
        }
        // Die großgeschriebene Form darf keine echte Substantivlesart haben (sonst Name oder Substantiv); Substantivierungen des
        // Adjektivs (SUB … ADJ) blockieren nicht. Die kleine Form muss Adjektiv sein.
        if cur
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") && !a.tag.contains("ADJ"))
        {
            continue;
        }
        let klein_form = klein(cur.text);
        let adjektiv_lesart = lex
            .analyze(&klein_form, false, region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("ADJ"));
        if !adjektiv_lesart {
            continue;
        }
        // Wahrscheinlich (E?, G34): Silberstandard Reddit dev ergibt rund 85 % Trefferquote; sichere Fehler verlangen mehr Belege.
        out.push(wahrscheinlich(
            r,
            cur.start,
            cur.end,
            &klein_form,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &klein_form),
                ev("structure", "attribut"),
            ],
        ));
    }
}

/// Regel 0040 (RK-D-020): Nomen klein nach Artikel (der hund → der Hund), wenn die kleingeschriebene Form in der Lexik fehlt und
/// die großgeschriebene Form nur als Nomen belegt ist.
fn substantiv_klein_after_artikel(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    if !AKTIV_0040 {
        return;
    }
    let Some(r) = ix(40) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        // Die Kleinform darf nur Imperativlesarten haben (oder keine): nach einem Artikel ist ein Imperativ ausgeschlossen (haus zu hausen).
        // Finite Verbformen bleiben ausgeschlossen, weil „das“ auch Pronomen vor einem Verb ist („Das tat ihm Leid“).
        if !direct(text, vor, cur)
            || !in_list(ARTIKEL_NOMEN, &klein_from(vor))
            || cur.an.iter().any(|a| !a.tag.starts_with("VER:IMP"))
        {
            continue;
        }
        // Endung -en: Infinitive (das machen, das lernen: OG-DE-ORTHO-0002 bzw. Verbgebrauch) und flektierte Adjektive (trocknen) bleiben
        // ohne Befund; sonst wäre der Präzisionsgate verletzt (Gegenfälle GL3-0002-N2, N3, N6).
        if cur.text.chars().count() < 3
            || cur.text.ends_with("en")
            || !cur.text.chars().all(|c| c.is_alphabetic())
            || cur.text.chars().next().is_none_or(|c| !c.is_lowercase())
        {
            continue;
        }
        let gross_form = gross(cur.text);
        let kandidaten = lex.analyze(&gross_form, false, region).candidates;
        if kandidaten.is_empty()
            || !kandidaten
                .iter()
                .all(|c| c.tag.starts_with("SUB:") && !c.tag.contains("ADJ"))
        {
            continue;
        }
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &gross_form,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &gross_form),
                ev("structure", "nomen-klein"),
            ],
        ));
    }
}

/// Regel 0041 (RK-D-006): Direkte Rede nach Doppelpunkt beginnt groß (Er sagte: „komm her!“ → „Komm her!“). Wortzitate bleiben.
fn rede_klein(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(41) else { return };
    for i in 0..s.worte.len() {
        let Some(cur) = wd_at(s, i) else { continue };
        if zeichen_before(text, cur.start) != Some('„') || !in_list(REDE_BEGINN, cur.text) {
            continue;
        }
        let before_anfuehrung = text
            .get(..cur.start as usize)
            .unwrap_or("")
            .trim_end_matches([' ', '\t', '„']);
        if !before_anfuehrung.ends_with(':') {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "rede"),
            ],
        ));
    }
}

/// Regel 0042 (RK-D-004): Briefanrede „Liebe Anna,“ mit Komma: der erste Satzanfang danach ist klein (Liebe Anna, ich …).
fn letter_anrede_klein(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(42) else { return };
    // Fall B: die Anredezeile steht als eigener Absatz davor (Satzgrenze am Absatzwechsel); der Satz beginnt mit dem Wort nach dem Komma.
    if let Some(erstes) = wd_at(s, 0) {
        if absatzbeginn(text, erstes.start)
            && erstes.first_upper()
            && in_list(BRIEF_NACH_KOMMA, erstes.text)
        {
            let davor = text.get(..erstes.start as usize).unwrap_or("").trim_end();
            if davor.ends_with(',') {
                let line = davor.rsplit('\n').next().unwrap_or("").trim();
                let z = line.to_lowercase();
                let anrede = z.starts_with("liebe ")
                    || z.starts_with("lieber ")
                    || z.starts_with("hallo ")
                    || z.starts_with("sehr geehrte");
                if anrede && line.chars().count() <= 60 {
                    let ersatz = klein(erstes.text);
                    out.push(befund(
                        r,
                        erstes.start,
                        erstes.end,
                        &ersatz,
                        EditSafety::SingleToken,
                        vec![
                            ev("anchor", erstes.text),
                            ev("expected", &ersatz),
                            ev("structure", "briefanrede"),
                        ],
                    ));
                    return;
                }
            }
        }
    }
    let Some(erstes) = wd_at(s, 0) else { return };
    if !in_list(ANREDE_START, &klein_from(erstes))
        || !absatzbeginn(text, erstes.start)
        || !erstes.first_upper()
    {
        return;
    }
    let boundary = s.worte.len().min(6);
    for c in 1..boundary {
        let (Some(vor), Some(cand)) = (wd_at(s, c - 1), wd_at(s, c)) else {
            break;
        };
        let between = text
            .get(vor.end as usize..cand.start as usize)
            .unwrap_or("");
        if !between.contains(',') {
            continue;
        }
        if !cand.first_upper() || !in_list(BRIEF_NACH_KOMMA, cand.text) {
            return;
        }
        let ersatz = klein(cand.text);
        out.push(befund(
            r,
            cand.start,
            cand.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cand.text),
                ev("expected", &ersatz),
                ev("structure", "briefanrede"),
            ],
        ));
        return;
    }
}

/// Regel 0043 (RK-D-004a): Briefanrede „Sehr geehrter Müller,“ ohne Titel: Hinweis (Herr/Frau fehlt).
fn letter_anrede_without_title(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(43) else { return };
    let (Some(a), Some(b), Some(c)) = (wd_at(s, 0), wd_at(s, 1), wd_at(s, 2)) else {
        return;
    };
    if klein_from(a) != "sehr"
        || !absatzbeginn(text, a.start)
        || !matches!(b.text, "geehrter" | "geehrte")
        || !c.first_upper()
    {
        return;
    }
    if in_list(NAME_KEIN, c.text)
        || !text
            .get(c.end as usize..)
            .unwrap_or("")
            .trim_start()
            .starts_with(',')
    {
        return;
    }
    let title = if b.text == "geehrter" { "Herr" } else { "Frau" };
    let ersatz = format!("{title} {}", c.text);
    out.push(hinweis(
        r,
        c.start,
        c.end,
        &ersatz,
        EditSafety::SingleToken,
        vec![
            ev("anchor", c.text),
            ev("expected", &ersatz),
            ev("structure", "anrede-ohne-titel"),
        ],
    ));
}

/// Regel 0044 (RK-D-041c, GLE-21): feste Fügungen nach Opus-Entscheidung: Anzeige gegen Unbekannt, das Höchste der Gefühle,
/// zu Bedenken geben, Essen gehen (Verb klein).
fn feste_fuegung(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(44) else { return };
    for i in 0..s.worte.len() {
        let Some(a) = wd_at(s, i) else { continue };
        // Anzeige gegen unbekannt
        if klein_from(a) == "anzeige" {
            if let (Some(b), Some(c)) = (wd_at(s, i + 1), wd_at(s, i + 2)) {
                if klein_from(b) == "gegen"
                    && c.text == "unbekannt"
                    && direct(text, a, b)
                    && direct(text, b, c)
                {
                    out.push(befund(
                        r,
                        c.start,
                        c.end,
                        "Unbekannt",
                        EditSafety::SingleToken,
                        vec![
                            ev("anchor", c.text),
                            ev("expected", "Unbekannt"),
                            ev("structure", "feste-fuegung"),
                        ],
                    ));
                }
            }
        }
        // das höchste der gefühle
        if a.text == "höchste" && i >= 1 && klein_from(wd_at(s, i - 1).unwrap_or(a)) == "das" {
            if let (Some(b), Some(c)) = (wd_at(s, i + 1), wd_at(s, i + 2)) {
                if b.text == "der"
                    && c.text == "gefühle"
                    && direct(text, a, b)
                    && direct(text, b, c)
                {
                    out.push(befund(
                        r,
                        a.start,
                        c.end,
                        "Höchste der Gefühle",
                        EditSafety::MultiToken,
                        vec![
                            ev(
                                "anchor",
                                text.get(a.start as usize..c.end as usize).unwrap_or(""),
                            ),
                            ev("expected", "Höchste der Gefühle"),
                            ev("structure", "feste-fuegung"),
                        ],
                    ));
                }
            }
        }
        // zu Bedenken geben
        if a.text == "Bedenken" && i >= 1 && klein_from(wd_at(s, i - 1).unwrap_or(a)) == "zu" {
            if let Some(b) = wd_at(s, i + 1) {
                if b.text == "geben" && direct(text, a, b) {
                    out.push(befund(
                        r,
                        a.start,
                        a.end,
                        "bedenken",
                        EditSafety::SingleToken,
                        vec![
                            ev("anchor", a.text),
                            ev("expected", "bedenken"),
                            ev("structure", "feste-fuegung"),
                        ],
                    ));
                }
            }
        }
        // Essen gehen (Verb), nicht zum/beim Essen
        if a.text == "Essen" && i >= 1 {
            if let Some(b) = wd_at(s, i + 1) {
                let vor = klein_from(wd_at(s, i - 1).unwrap_or(a));
                if b.text == "gehen"
                    && direct(text, a, b)
                    && !in_list(ARTIKEL_WORT, &vor)
                    && !in_list(PRAEP_VORWORT, &vor)
                {
                    out.push(befund(
                        r,
                        a.start,
                        a.end,
                        "essen",
                        EditSafety::SingleToken,
                        vec![
                            ev("anchor", a.text),
                            ev("expected", "essen"),
                            ev("structure", "feste-fuegung"),
                        ],
                    ));
                }
            }
        }
    }
}

/// Regel 0045 (RK-D-024): Wochentag mit Tageszeit zusammen und groß (am montagabend → am Montagabend).
fn abend_zusammen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(45) else { return };
    for i in 0..s.worte.len() {
        let Some(cur) = wd_at(s, i) else { continue };
        if !in_list(ABEND_TAG, cur.text) {
            continue;
        }
        let _ = text;
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "zusammen"),
            ],
        ));
    }
}

/// Regel 0046 (RK-D-028): feste Präpositionalfügungen mit Substantiv groß (in Bezug auf, außer Acht, zu Ende, zu Fuß, in Kraft,
/// im Grunde, auf Abruf, zu Hilfe).
fn praepositional_wendung(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(46) else { return };
    const WENDUNGEN: &[(&str, &str)] = &[
        ("in", "bezug"),
        ("außer", "acht"),
        ("zu", "ende"),
        ("zu", "fuß"),
        ("in", "kraft"),
        ("im", "grunde"),
        ("auf", "abruf"),
        ("zu", "hilfe"),
    ];
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur) {
            continue;
        }
        let v = klein_from(vor);
        for (praep, nomen_klein) in WENDUNGEN {
            if v == *praep && cur.text == *nomen_klein {
                let ersatz = gross(cur.text);
                out.push(befund(
                    r,
                    cur.start,
                    cur.end,
                    &ersatz,
                    EditSafety::SingleToken,
                    vec![
                        ev("anchor", cur.text),
                        ev("expected", &ersatz),
                        ev("structure", "praepositionalfuegung"),
                    ],
                ));
            }
        }
    }
}

/// Regel 0047 (RK-D-041): feste Wendungen mit substantiviertem Adjektiv groß (im Folgenden, im Allgemeinen, im Übrigen, aufs Neue,
/// ins Reine, auf dem Laufenden, zum Besten), nur ohne folgendes Nomen (sonst attributiv klein).
fn phrase_klein_middle(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = ix(47) else { return };
    for i in 1..s.worte.len() {
        let (Some(vor), Some(cur)) = (wd_at(s, i - 1), wd_at(s, i)) else {
            continue;
        };
        if !direct(text, vor, cur) {
            continue;
        }
        let v = klein_from(vor);
        let trifft = (v == "im" && in_list(&["folgenden", "allgemeinen", "übrigen"], cur.text))
            || (v == "aufs" && cur.text == "neue")
            || (v == "ins" && cur.text == "reine")
            || (v == "zum" && cur.text == "besten")
            || (v == "dem"
                && cur.text == "laufenden"
                && i >= 2
                && wd_at(s, i - 2).is_some_and(|x| klein_from(x) == "auf"));
        if !trifft || follows_nomen(s, i + 1) {
            continue;
        }
        let ersatz = gross(cur.text);
        out.push(befund(
            r,
            cur.start,
            cur.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &ersatz),
                ev("structure", "feste-wendung"),
            ],
        ));
    }
}
