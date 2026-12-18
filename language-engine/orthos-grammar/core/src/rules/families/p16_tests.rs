// W7-GrammatikEngine Paket 16 (Ziel B: Kongruenz und Kasus auf Lernertexten): Regressionstests der neuen und erweiterten Muster. Alle Sätze
// sind synthetisch (keine Texte aus Projekten). Positivfälle prüfen Regel, Spanne und ersten Vorschlag; Negativfälle prüfen, dass die
// genannte Regel keinen Fehlerbefund liefert. Lexikon wie in p13_tests.rs.
use crate::contract::{Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

fn lexikon() -> CoreLexicon {
    let path_lex = |name: &str| {
        format!(
            "{}/../../../lexicon/runtime/morphology-de/{}",
            env!("CARGO_MANIFEST_DIR"),
            name
        )
    };
    let rows = std::fs::read(format!(
        "{}/../../../tests/fixtures/w7-ge/verb-m4-reviewed.txt",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap_or_default();
    CoreLexicon::from_buffers(
        std::fs::read(path_lex("german.dict")).unwrap_or_default(),
        std::fs::read(path_lex("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

fn alle(lex: &CoreLexicon, text: &str) -> Vec<RawFinding> {
    let mut mask = 0u64;
    for id in ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"] {
        if let Some(i) = crate::rules::rule_index(id) {
            mask |= 1u64 << i;
        }
    }
    crate::check_text_epoche(text, Region::De, lex, mask, EPOCHE_MODERN).1
}

fn rule_from(f: &RawFinding) -> &'static str {
    RULES.get(f.rule as usize).map_or("", |r| r.id)
}

/// Fehlerbefunde der Regel `id`.
fn error(lex: &CoreLexicon, text: &str, id: &str) -> Vec<(String, Option<String>)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| rule_from(f) == id && f.kind == Kind::Error)
        .map(|f| {
            (
                text.get(f.start as usize..f.end as usize)
                    .unwrap_or("")
                    .to_string(),
                f.replacements.first().map(|r| r.value.clone()),
            )
        })
        .collect()
}

/// (Satz, Regel, erwartete Spanne, erster Vorschlag)
const POSITIV: &[(&str, &str, &str, &str)] = &[
    // Formeln (KONGRUENZ-0028 Version 2)
    (
        "Viele Dank für deine Hilfe.",
        "OG-DE-KONGRUENZ-0028",
        "Viele Dank",
        "Vielen Dank",
    ),
    (
        "Vielen Danke für die Einladung.",
        "OG-DE-KONGRUENZ-0028",
        "Vielen Danke",
        "Vielen Dank",
    ),
    (
        "Hallo Maria, viele Danke!",
        "OG-DE-KONGRUENZ-0028",
        "viele Danke",
        "vielen Dank",
    ),
    (
        "Herzlich Grüße, Anna",
        "OG-DE-KONGRUENZ-0028",
        "Herzlich",
        "Herzliche",
    ),
    ("Viel Grüße, Maria", "OG-DE-KONGRUENZ-0028", "Viel", "Viele"),
    (
        "Schön Gruß, Michael",
        "OG-DE-KONGRUENZ-0028",
        "Schön",
        "Schönen",
    ),
    (
        "Ich sende dir viele Grüßen aus Wien.",
        "OG-DE-KONGRUENZ-0028",
        "Grüßen",
        "Grüße",
    ),
    (
        "Liebe Ingo,\nich habe gute Nachrichten.",
        "OG-DE-KONGRUENZ-0028",
        "Liebe",
        "Lieber",
    ),
    (
        "Lieber Silke,\nvielen Dank für deinen Brief.",
        "OG-DE-KONGRUENZ-0028",
        "Lieber",
        "Liebe",
    ),
    // Monate und Uhrzeit (KASUS-0022 Version 2)
    (
        "Ich komme in Mai nach Köln.",
        "OG-DE-KASUS-0022",
        "in Mai",
        "im Mai",
    ),
    (
        "In April fliegen wir nach Spanien.",
        "OG-DE-KASUS-0022",
        "In April",
        "Im April",
    ),
    (
        "Ich gehe im 14 Uhr nach Hause.",
        "OG-DE-KASUS-0022",
        "im",
        "um",
    ),
    (
        "Wir treffen uns im 17:30 am Bahnhof.",
        "OG-DE-KASUS-0022",
        "im",
        "um",
    ),
    // Verschmelzung und Artikel (KASUS-0013)
    (
        "Wir waren am die Silvesternacht zu Hause.",
        "OG-DE-KASUS-0013",
        "am die",
        "",
    ),
    (
        "Er studiert am der Universität.",
        "OG-DE-KASUS-0013",
        "am der",
        "",
    ),
    // Nominativ als Akkusativobjekt (KASUS-0027)
    (
        "Ich habe ein Hund.",
        "OG-DE-KASUS-0027",
        "ein Hund",
        "einen Hund",
    ),
    (
        "Ich habe dein Brief gelesen.",
        "OG-DE-KASUS-0027",
        "dein Brief",
        "deinen Brief",
    ),
    (
        "Mein Bruder sucht kein Job.",
        "OG-DE-KASUS-0027",
        "kein Job",
        "keinen Job",
    ),
    (
        "Ich sehe der Mann.",
        "OG-DE-KASUS-0027",
        "der Mann",
        "den Mann",
    ),
    // Adjektivendung (Leute, Ordnungszahl, Gradadverb, Verschmelzung)
    (
        "Die junge Leute helfen mir sehr.",
        "OG-DE-KONGRUENZ-0002",
        "junge",
        "jungen",
    ),
    (
        "Die erste Schritte sind schwer.",
        "OG-DE-KONGRUENZ-0002",
        "erste",
        "ersten",
    ),
    (
        "Ihre Firma hat ein sehr gute Ruf.",
        "OG-DE-KONGRUENZ-0002",
        "gute",
        "guter",
    ),
    (
        "Man muss die negative Seiten sehen.",
        "OG-DE-KONGRUENZ-0002",
        "negative",
        "negativen",
    ),
    (
        "Wie kann man diese unterschiedliche Kulturen sehen?",
        "OG-DE-KONGRUENZ-0002",
        "unterschiedliche",
        "unterschiedlichen",
    ),
    (
        "Ich sehe die Leuten.",
        "OG-DE-KONGRUENZ-0001",
        "die Leuten",
        "die Leute",
    ),
    // Begleiter ohne den verlangten Kasus (KASUS-0003)
    (
        "Mit Ihre Agentur kann ich gut leben.",
        "OG-DE-KASUS-0003",
        "Ihre Agentur",
        "Ihrer Agentur",
    ),
    (
        "Kannst du bitte jeden Tag zu mein Hause gehen?",
        "OG-DE-KASUS-0003",
        "mein",
        "meinem",
    ),
    (
        "Wenn man nach einen anderen Land umzieht, ist es schwer.",
        "OG-DE-KASUS-0003",
        "einen",
        "einem",
    ),
    // Starke Flexion ohne Begleiter (KONGRUENZ-0004 Version 2)
    (
        "Ich möchte auch große Balkon.",
        "OG-DE-KONGRUENZ-0004",
        "große",
        "großen",
    ),
    (
        "Sie hat schöne Haus gekauft.",
        "OG-DE-KONGRUENZ-0004",
        "schöne",
        "schönes",
    ),
    (
        "Im neue Jahr arbeite ich weniger.",
        "OG-DE-KONGRUENZ-0004",
        "neue",
        "neuen",
    ),
];

/// (Satz, Regel): kein Fehlerbefund der Regel.
const NEGATIV: &[(&str, &str)] = &[
    ("Vielen Dank für deine Hilfe.", "OG-DE-KONGRUENZ-0028"),
    ("Viel Dank für alles.", "OG-DE-KONGRUENZ-0028"),
    ("Herzliche Grüße, Anna", "OG-DE-KONGRUENZ-0028"),
    (
        "Ich sende dir schöne Grüße aus Wien.",
        "OG-DE-KONGRUENZ-0028",
    ),
    ("Mit freundlichen Grüßen", "OG-DE-KONGRUENZ-0028"),
    (
        "Ich besuche lieber Silke als Peter.",
        "OG-DE-KONGRUENZ-0028",
    ),
    ("Liebe Maria, wie geht es dir?", "OG-DE-KONGRUENZ-0028"),
    (
        "Lieber Peter, ich schreibe dir kurz.",
        "OG-DE-KONGRUENZ-0028",
    ),
    ("Ich liebe Ingo sehr.", "OG-DE-KONGRUENZ-0028"),
    ("Ich komme im Mai nach Köln.", "OG-DE-KASUS-0022"),
    ("Das war im 14. Jahrhundert.", "OG-DE-KASUS-0022"),
    ("Er arbeitet in Mai-Tagen kaum.", "OG-DE-KASUS-0022"),
    ("Wir treffen uns um 17:30 am Bahnhof.", "OG-DE-KASUS-0022"),
    ("Zum anderen kommt er später.", "OG-DE-KASUS-0013"),
    ("Wir waren am Tisch und im Garten.", "OG-DE-KASUS-0013"),
    ("Ich habe einen Hund.", "OG-DE-KASUS-0027"),
    ("Ich habe ein Haus.", "OG-DE-KASUS-0027"),
    ("Ich will ein Hund sein.", "OG-DE-KASUS-0027"),
    ("Ich glaube, der Hund ist krank.", "OG-DE-KASUS-0027"),
    (
        "Die Bemerkung hatte mein Freund gemacht.",
        "OG-DE-KASUS-0027",
    ),
    ("Das Buch hat mein Bruder gelesen.", "OG-DE-KASUS-0027"),
    ("Die jungen Leute helfen mir sehr.", "OG-DE-KONGRUENZ-0002"),
    ("Das ist die erste Frau.", "OG-DE-KONGRUENZ-0002"),
    (
        "Ihre Firma hat einen sehr guten Ruf.",
        "OG-DE-KONGRUENZ-0002",
    ),
    (
        "Der darauf folgende Abend verlief ruhig.",
        "OG-DE-KONGRUENZ-0004",
    ),
    ("Er wohnt im ganzen Haus.", "OG-DE-KONGRUENZ-0004"),
    (
        "Zum großen Leidwesen der Tante kam er nicht.",
        "OG-DE-KONGRUENZ-0004",
    ),
    (
        "Ihm war der schneidend kalte Wind unangenehm.",
        "OG-DE-KONGRUENZ-0004",
    ),
    (
        "Er hat schöne und große Haus gekauft.",
        "OG-DE-KONGRUENZ-0004",
    ),
    ("Ich habe schöne Blumen gekauft.", "OG-DE-KONGRUENZ-0004"),
    ("Er trinkt kalten Kaffee.", "OG-DE-KONGRUENZ-0004"),
    ("Er hat große Angst.", "OG-DE-KONGRUENZ-0004"),
    ("Ich möchte einen großen Balkon.", "OG-DE-KONGRUENZ-0004"),
    (
        "Am Ufer stand ein kleines Haus, aus dessen Kamin dünner Rauch aufstieg.",
        "OG-DE-KASUS-0003",
    ),
    (
        "Er sah die Schnelligkeit, mit der Berthold die Zeichnung übertrug.",
        "OG-DE-KASUS-0003",
    ),
    (
        "Außer sie kämen demütig gekrochen, bleibt alles beim Alten.",
        "OG-DE-KASUS-0003",
    ),
    ("Durch des Vaters Haus führt ein Weg.", "OG-DE-KASUS-0003"),
    ("Mit dem neuen Auto kann er fahren.", "OG-DE-KASUS-0003"),
    ("Seit die Frau kam, ist alles anders.", "OG-DE-KASUS-0003"),
];

#[test]
fn p16_positive_faelle_melden_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut error_list: Vec<String> = Vec::new();
    for (satz, id, span, suggestion) in POSITIV {
        let hit = error(&lex, satz, id);
        let ok = hit.iter().any(|(s, v)| {
            s == span && (suggestion.is_empty() || v.as_deref() == Some(*suggestion))
        });
        if !ok {
            error_list.push(format!(
                "{satz:?} {id}: erwartet {span:?} -> {suggestion:?}, gefunden {hit:?}"
            ));
        }
    }
    assert!(
        error_list.is_empty(),
        "{} Abweichungen:\n{}",
        error_list.len(),
        error_list.join("\n")
    );
}

#[test]
fn p16_negative_cases_stay_silent() {
    let lex = lexikon();
    let mut fehler_liste: Vec<String> = Vec::new();
    for (satz, id) in NEGATIV {
        let treffer = error(&lex, satz, id);
        if !treffer.is_empty() {
            fehler_liste.push(format!("{satz:?} {id}: unerwartet {treffer:?}"));
        }
    }
    assert!(
        fehler_liste.is_empty(),
        "{} Abweichungen:\n{}",
        fehler_liste.len(),
        fehler_liste.join("\n")
    );
}

#[test]
fn p16_new_rule_kasus_0027_is_in_the_table() {
    assert!(RULES
        .iter()
        .any(|r| r.id == "OG-DE-KASUS-0027" && r.family == "KASUS"));
    assert_eq!(
        RULES.get(302).map(|r| r.id),
        Some("OG-DE-KASUS-0027"),
        "append-only: die Regel behält ihren Index"
    );
}
