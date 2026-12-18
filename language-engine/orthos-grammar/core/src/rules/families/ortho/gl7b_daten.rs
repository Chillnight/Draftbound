// W7-GrammatikEngine GL-7b (Glossarzeilen 03.24, 04.02, 04.16, 04.23, 04.25, 04.29, 04.31): Wortlisten der Familie ORTHO.
// Jede Liste trägt ihren Beleg als Kommentar: Q-N01 RW2024 (lokaler Textauszug, Zeilenangabe in extracted-text-2024.txt),
// Wörterverzeichnis (Zeile) oder Fachurteil Q-O01 (G27, Opus prüft). Fehler- und Gegenfälle: tests/w7-ge-gl-7b-faelle.mjs.
// Keine Wortliste wird im Regelcode verstreut; Änderungen nur mit neuem Beleg.

/// 03.24 Feste Wendungen mit substantiviertem Adjektiv oder Adverb (Großschreibung nach RW2024 § 57(1)).
/// Belege: § 57(1) (Z. 10216–10330: „im Allgemeinen“, „des Langen und Breiten“, „im Großen und Ganzen“, „des Näheren“);
/// Wörterverzeichnis „des Öfteren, des Weiteren § 57(1)“ (Z. 22149), „im/des Weiteren … § 57(1)“ (Z. 42797),
/// „Voraus, zum Voraus § 57(1)“ (Z. 42074), „im Stillen § 57(1)“ (Z. 39224), „im Nachhinein § 57(5)“ (Z. 33231).
/// Nicht in dieser Liste: „im/beim/vom/zum allgemeinen, folgenden, übrigen, ganzen, einzelnen, wesentlichen“ (Bestand
/// DB-DE-ORTHO-0022 in kb-rules.mjs, Überschneidung benannt). Ein Eintrag gilt nur, wenn danach Satzende, Satzzeichen oder ein Verb folgt.
pub(super) const FESTE_WENDUNGEN: &[(&[&str], &[&str])] = &[
    (&["des", "weiteren"], &["des", "Weiteren"]),
    (&["im", "voraus"], &["im", "Voraus"]),
    (&["zum", "voraus"], &["zum", "Voraus"]),
    (&["im", "nachhinein"], &["im", "Nachhinein"]),
    (&["im", "stillen"], &["im", "Stillen"]),
    (&["des", "öfteren"], &["des", "Öfteren"]),
    (&["des", "näheren"], &["des", "Näheren"]),
    (
        &["des", "langen", "und", "breiten"],
        &["des", "Langen", "und", "Breiten"],
    ),
    (
        &["im", "großen", "und", "ganzen"],
        &["im", "Großen", "und", "Ganzen"],
    ),
    (&["im", "argen"], &["im", "Argen"]),
];

/// 04.25 Wortgruppen-Kürzungen mit Punkt und Leerzeichen: (Schreibung im Text, richtige Schreibung, Beleg, Option).
/// Fehler (Option = false): falscher Buchstabe („z.b.“), fehlender Schlusspunkt („z.B“), „u.s.w.“ statt „usw.“.
/// Option (Option = true): nur das Leerzeichen zwischen den Punkten fehlt („z.B.“, „d.h.“) – Typografie, kein Fehler (Opus GL7B-001).
/// Beleg „z. B.“ und „usw.“: RW2024 § 82(1) (konventionalisierte Wortgruppen-Kürzungen, Z. 16320–16345). „d. h.“, „u. a.“,
/// „o. Ä.“, „s. o.“, „s. u.“: Fachurteil Q-O01 (G27), im Textauszug nicht gefunden.
pub(super) const ABKUERZUNGEN: &[(&str, &str, &str, bool)] = &[
    ("z.b.", "z. B.", "RW2024 § 82(1)", false),
    ("z.b", "z. B.", "RW2024 § 82(1)", false),
    ("z.B", "z. B.", "RW2024 § 82(1)", false),
    (
        "z.B.",
        "z. B.",
        "RW2024 § 82(1); Leerzeichen ist Typografie",
        true,
    ),
    ("u.s.w.", "usw.", "RW2024 § 82(1)", false),
    (
        "d.h.",
        "d. h.",
        "Fachurteil Q-O01 (G27); Leerzeichen ist Typografie",
        true,
    ),
    ("d.h", "d. h.", "Fachurteil Q-O01 (G27)", false),
    (
        "u.a.",
        "u. a.",
        "Fachurteil Q-O01 (G27); Leerzeichen ist Typografie",
        true,
    ),
    ("u.a", "u. a.", "Fachurteil Q-O01 (G27)", false),
    (
        "o.ä.",
        "o. Ä.",
        "Fachurteil Q-O01 (G27); Leerzeichen ist Typografie",
        true,
    ),
    ("o.ä", "o. Ä.", "Fachurteil Q-O01 (G27)", false),
    (
        "s.o.",
        "s. o.",
        "Fachurteil Q-O01 (G27); Leerzeichen ist Typografie",
        true,
    ),
    ("s.o", "s. o.", "Fachurteil Q-O01 (G27)", false),
    (
        "s.u.",
        "s. u.",
        "Fachurteil Q-O01 (G27); Leerzeichen ist Typografie",
        true,
    ),
    ("s.u", "s. u.", "Fachurteil Q-O01 (G27)", false),
];

/// 04.29 Einheitensymbole mit falscher Großschreibung direkt nach einer Zahl (ein Leerzeichen): (Schreibung, Symbol).
/// Beleg: RW2024 § 82 E2 („cm, km, g, kg“ stehen ohne Abkürzungspunkt; Z. 16416–16450; „80 km / h“ Z. 16549).
/// Wörterverzeichnis „Kilogramm (Abk. kg § 82 E2)“ (Z. 30201–30204).
pub(super) const EINHEITEN: &[(&str, &str)] = &[
    ("Kg", "kg"),
    ("KG", "kg"),
    ("kG", "kg"),
    ("Km", "km"),
    ("KM", "km"),
    ("Cm", "cm"),
    ("CM", "cm"),
    ("KM/H", "km/h"),
    ("KM/h", "km/h"),
    ("Km/h", "km/h"),
    ("Km/H", "km/h"),
];

/// 04.31 Zahlwörter 13 bis 19: (erstes Glied, zweites Glied, zusammengeschriebenes Zahlwort).
/// Beleg: RW2024 § 36(1.6) (Z. 6378–6395: mehrteilige Kardinalzahlen unter einer Million, „dreizehn“); Wörterverzeichnis „sechzehn“ (Z. 17774).
pub(super) const ZAHLEN_TEENS: &[(&str, &str, &str)] = &[
    ("drei", "zehn", "dreizehn"),
    ("vier", "zehn", "vierzehn"),
    ("fünf", "zehn", "fünfzehn"),
    ("sechs", "zehn", "sechzehn"),
    ("sieben", "zehn", "siebzehn"),
    ("acht", "zehn", "achtzehn"),
    ("neun", "zehn", "neunzehn"),
];

/// Grundzahlen vor „-fach“: Zusammenschreibung ohne Leerzeichen, Endung des Adjektivs bleibt („vierfache“).
/// Beleg: Wörterverzeichnis „zweifach“ (Z. 44291), „dreifach“ (Z. 22770).
pub(super) const ZAHLEN_FACH: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn",
];

/// Endungen des Adjektivs auf „-fach“ (leer, e, en, er, em, es).
pub(super) const FACH_ENDUNGEN: &[&str] = &["", "e", "en", "er", "em", "es"];

/// 04.16 Partikelkette: „hinter her“ ist das Adverb „hinterher“ (zusammengeschrieben) – vor einem Partizip oder Infinitiv
/// zusammen mit dem Verb („hinter her gelaufen“ wird „hinterhergelaufen“). Beleg: Wörterverzeichnis „hinterher“ (Z. 28240–28247:
/// „hinterher sein § 35“, „hinterher (später) aufräumen“); RW2024 § 34 (Verbzusatz).
pub(super) const HINTER_HER: (&str, &str, &str) = ("hinter", "her", "hinterher");

/// Verb, das nach „hinterher“ nicht zusammengeschrieben wird (Wörterverzeichnis „hinterher sein § 35“).
pub(super) const HINTERHER_GETRENNT: &[&str] = &[
    "sein", "bin", "bist", "ist", "sind", "seid", "war", "waren", "gewesen",
];

/// 04.23 Mehrteilige Eigennamen mit Adjektiv: (Adjektivformen, Substantiv klein, Substantiv groß, Beleg).
/// Die Adjektivform wird großgeschrieben, die Endung bleibt; das Substantiv folgt der großen Schreibung.
/// Beleg: RW2024 § 60 (Z. 11216 ff.; Z. 11243, 11460: „Vereinigte Staaten (von Amerika)“, „Naher Osten, Ferner Osten“);
/// Wörterverzeichnis „Vereinigte Staaten“ (Z. 11460). „Vereinigtes Königreich“: Fachurteil Q-O01 (G27), im Auszug nicht belegt;
/// Opus GL7B-002: Eigenname, „das vereinigte Königreich“ ist Fehler.
pub(super) const MEHRTEILIGE_NAMEN: &[(&[&str], &str, &str, &str)] = &[
    (
        &[
            "vereinigte",
            "vereinigten",
            "vereinigtes",
            "vereinigter",
            "vereinigtem",
        ],
        "staaten",
        "Staaten",
        "RW2024 § 60 (Z. 11243, 11460)",
    ),
    (
        &[
            "vereinigte",
            "vereinigten",
            "vereinigtes",
            "vereinigter",
            "vereinigtem",
        ],
        "königreich",
        "Königreich",
        "Fachurteil Q-O01 (G27)",
    ),
    (
        &["nahe", "nahen", "naher", "nahem", "nahes"],
        "osten",
        "Osten",
        "RW2024 § 60 (Z. 11460, „Naher Osten“)",
    ),
    (
        &["ferne", "fernen", "ferner", "fernem", "fernes"],
        "osten",
        "Osten",
        "RW2024 § 60 (Z. 11460, „Ferner Osten“)",
    ),
];

/// Präpositionen, nach denen ein Eigenname im Akkusativ, Dativ oder Genitiv steht (für die sichere Zweig-Wahl).
pub(super) const PRAEP_NAME: &[&str] = &[
    "in", "nach", "aus", "von", "bei", "zu", "an", "auf", "mit", "durch", "über", "unter", "für",
    "gegen", "um",
];

/// Artikel, die einem Eigennamen mit Präposition vorausgehen („in die“, „in den“, „in dem“).
pub(super) const ARTIKEL_NAME: &[&str] = &["die", "den", "dem"];

/// Kontraktionen aus Präposition und Artikel, die unmittelbar vor dem Eigennamen stehen („im“, „ins“, „vom“).
pub(super) const KONTRAKTION_NAME: &[&str] = &["im", "Im", "ins", "Ins", "vom", "Vom"];

/// Genitivartikel, nach dem ein Eigenname steht („der Regierung der vereinigten Staaten“).
pub(super) const GENITIV_ARTIKEL: &[&str] = &["der", "des"];

/// Neutrum-Artikel: vor einem Neutrum-Eigennamen („das Vereinigte Königreich“) sicher ohne Präposition.
pub(super) const NEUTRUM_ARTIKEL: &[&str] = &["das", "Das", "dem", "Dem"];

/// 04.02 „Bete“ (das Gemüse, „die Rote Bete“, Wörterverzeichnis Z. 19818–19819) ist feminin. Nach „im/ins“ (in dem) und nach
/// „das/dem“ (Neutrum bzw. Dativ) ist das grammatisch ausgeschlossen. Beleg: Wörterverzeichnis „Bett“ (Z. 872, 8297), „Beet“
/// (Z. 3138), „Bete, Beete: Rote Bete/Beete“ (Z. 19818–19819). Welches Wort gemeint ist, bleibt offen: „Bett“ oder „Beet“.
pub(super) const BETT_VORWORT: &[&str] = &["im", "Im", "ins", "Ins", "das", "Das", "dem", "Dem"];
