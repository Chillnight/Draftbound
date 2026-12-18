// W7-GrammatikEngine Paket 17 (Ziel B, Runde 2): Regressionstests der neuen und erweiterten Muster. Alle Sätze sind synthetisch (keine Texte aus
// Projekten). Positivfälle prüfen Regel, Spanne und ersten Vorschlag; Negativfälle prüfen, dass die genannte Regel keinen Fehlerbefund liefert.
// Lexikon wie in p16_tests.rs (Wörterbuch, Synthese; die Ergänzungen des Pakets 17 sind Teil des Kerns).
use crate::contract::{Kind, Lexicon, RawFinding, Region};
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

/// Fehlerbefunde der Regel `id`: (Spanne, erster Vorschlag).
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

/// (Satz, Regel, erwartete Spanne, erster Vorschlag; leer = nicht geprüft)
const POSITIV: &[(&str, &str, &str, &str)] = &[
    // Pluralbegleiter vor Dativ-Plural-Nomen (KONGRUENZ-0001)
    (
        "Ich kenne diese Leuten nicht.",
        "OG-DE-KONGRUENZ-0001",
        "diese Leuten",
        "diese Leute",
    ),
    (
        "Am Anfang hatte ich viele Problemen mit dem Essen.",
        "OG-DE-KONGRUENZ-0001",
        "viele Problemen",
        "viele Probleme",
    ),
    (
        "Wir haben alle Freunden eingeladen.",
        "OG-DE-KONGRUENZ-0001",
        "alle Freunden",
        "alle Freunde",
    ),
    (
        "Er hat einige Freunden.",
        "OG-DE-KONGRUENZ-0001",
        "einige Freunden",
        "einige Freunde",
    ),
    // Lexikon: bekannte Komposita und Korrektur von „Interesse“
    (
        "Ich suche eine Schlafzimmer in Berlin.",
        "OG-DE-KONGRUENZ-0001",
        "eine Schlafzimmer",
        "",
    ),
    (
        "Ich suche ein Gastfamilie in Berlin.",
        "OG-DE-KONGRUENZ-0001",
        "ein Gastfamilie",
        "",
    ),
    (
        "Das hat meine Interesse geweckt.",
        "OG-DE-KONGRUENZ-0001",
        "meine Interesse",
        "mein Interesse",
    ),
    // Zeitangaben (KASUS-0024)
    (
        "Wir sind vor 3 Jahre umgezogen.",
        "OG-DE-KASUS-0024",
        "Jahre",
        "Jahren",
    ),
    (
        "Das war in 2 Tage fertig.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Er ist vor ein paar Tage angekommen.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Sie wohnt seit ein paar Jahre hier.",
        "OG-DE-KASUS-0024",
        "Jahre",
        "Jahren",
    ),
    // Nominativ als Akkusativobjekt (KASUS-0027)
    (
        "Du musst ein Bikini mitbringen.",
        "OG-DE-KASUS-0027",
        "ein Bikini",
        "einen Bikini",
    ),
    (
        "Ich möchte ein Tisch kaufen.",
        "OG-DE-KASUS-0027",
        "ein Tisch",
        "einen Tisch",
    ),
    (
        "Ich habe ein Hund aber ich habe wenig Geld.",
        "OG-DE-KASUS-0027",
        "ein Hund",
        "einen Hund",
    ),
    (
        "Ich habe ein Hund Ich bin heute müde.",
        "OG-DE-KASUS-0027",
        "ein Hund",
        "einen Hund",
    ),
    // Kleinschreibsicht
    (
        "Ich habe Kein Balkon.",
        "OG-DE-KASUS-0027",
        "Kein Balkon",
        "keinen Balkon",
    ),
    // Getrennt geschriebene gesicherte Komposita und Au-pair (ORTHO-0052)
    (
        "Wir suchen ein Kinder Zimmer in der Nähe.",
        "OG-DE-ORTHO-0052",
        "Kinder Zimmer",
        "Kinderzimmer",
    ),
    (
        "Ich möchte einen Deutsch Kurs besuchen.",
        "OG-DE-ORTHO-0052",
        "Deutsch Kurs",
        "Deutschkurs",
    ),
    (
        "Sie sucht ein Au-pair Mädchen in Hamburg.",
        "OG-DE-ORTHO-0052",
        "Au-pair Mädchen",
        "Au-pair-Mädchen",
    ),
    (
        "Ich bewerbe mich für die Praktikum Stelle.",
        "OG-DE-ORTHO-0052",
        "Praktikum Stelle",
        "Praktikumsstelle",
    ),
    // Briefanrede (KOMMA-0036) und Grußformel (KOMMA-0035)
    (
        "Sehr geehrte Damen und Herren\nIch schreibe Ihnen wegen der Anzeige.",
        "OG-DE-KOMMA-0036",
        "",
        ",",
    ),
    ("Mit freundlichen Grüßen.", "OG-DE-KOMMA-0035", ".", ""),
];

/// (Satz, Regel): kein Fehlerbefund der Regel.
const NEGATIV: &[(&str, &str)] = &[
    ("Sie spricht mit diesen Leuten.", "OG-DE-KONGRUENZ-0001"),
    ("Er hilft vielen Menschen.", "OG-DE-KONGRUENZ-0001"),
    ("Wir danken allen Freunden.", "OG-DE-KONGRUENZ-0001"),
    (
        "Ich fahre mit meinen Freunden nach Köln.",
        "OG-DE-KONGRUENZ-0001",
    ),
    (
        "Manche gehorchen Königen. Manche Fürsten.",
        "OG-DE-KONGRUENZ-0001",
    ),
    (
        "Ich habe großes Interesse an Kunst.",
        "OG-DE-KONGRUENZ-0001",
    ),
    ("Meine Interessen sind vielfältig.", "OG-DE-KONGRUENZ-0001"),
    (
        "Ich suche ein Schlafzimmer in Berlin.",
        "OG-DE-KONGRUENZ-0001",
    ),
    (
        "Ich suche eine Gastfamilie in Berlin.",
        "OG-DE-KONGRUENZ-0001",
    ),
    (
        "Die Kultur des Gastlandes ist mir wichtig.",
        "OG-DE-KONGRUENZ-0001",
    ),
    ("Ich habe vor zwei Jahren geheiratet.", "OG-DE-KASUS-0024"),
    ("Ich bleibe für ein paar Tage in Köln.", "OG-DE-KASUS-0024"),
    ("Wir bleiben 3 Wochen in Wien.", "OG-DE-KASUS-0024"),
    ("Ich will ein Hund sein.", "OG-DE-KASUS-0027"),
    ("Ich möchte ein Arzt sein.", "OG-DE-KASUS-0027"),
    ("Du musst ein guter Lehrer werden.", "OG-DE-KASUS-0027"),
    ("Er will ein Arzt werden.", "OG-DE-KASUS-0027"),
    ("Ich muss ein Auto mieten.", "OG-DE-KASUS-0027"),
    ("Kein Mensch kam.", "OG-DE-KASUS-0027"),
    ("Er sagte: Mein Gott, wie schön.", "OG-DE-KASUS-0027"),
    (
        "Zu des Kleinen Geburtstag kam der Onkel.",
        "OG-DE-KONGRUENZ-0001",
    ),
    (
        "Wir suchen ein Kinderzimmer in der Nähe.",
        "OG-DE-ORTHO-0052",
    ),
    (
        "Sie will im Ausland Erfahrungen sammeln.",
        "OG-DE-ORTHO-0052",
    ),
    (
        "Ich habe an der Universität Stadt Y studiert.",
        "OG-DE-ORTHO-0052",
    ),
    (
        "Sie sucht ein Au-pair-Mädchen in Hamburg.",
        "OG-DE-ORTHO-0052",
    ),
    ("Sie ist Au-pair Hannah genannt.", "OG-DE-ORTHO-0052"),
    ("Mit freundlichen Grüßen", "OG-DE-KOMMA-0035"),
    ("Alles Gute.", "OG-DE-KOMMA-0035"),
    (
        "Sehr geehrte Damen und Herren,\nich schreibe Ihnen.",
        "OG-DE-KOMMA-0036",
    ),
];

#[test]
fn p17_positive_faelle_melden_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut error_list: Vec<String> = Vec::new();
    for (satz, id, span, suggestion) in POSITIV {
        let hit = error(&lex, satz, id);
        let ok = hit.iter().any(|(s, v)| {
            (span.is_empty() || s == span)
                && (suggestion.is_empty() || v.as_deref() == Some(*suggestion))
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
fn p17_negative_cases_stay_silent() {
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
fn p17_lexikon_ergaenzungen_und_streichungen() {
    let lex = lexikon();
    let tags = |w: &str| {
        lex.analyze(w, false, Region::De)
            .candidates
            .iter()
            .map(|c| format!("{}={}", c.lemma, c.tag))
            .collect::<Vec<_>>()
    };
    // bekannte Komposita tragen die Lesarten des Grundworts, auch im Genitiv
    assert!(tags("Schlafzimmer")
        .iter()
        .any(|t| t == "Schlafzimmer=SUB:NOM:SIN:NEU"));
    assert!(tags("Gastlandes")
        .iter()
        .any(|t| t == "Gastland=SUB:GEN:SIN:NEU"));
    assert!(tags("Gastfamilien")
        .iter()
        .any(|t| t == "Gastfamilie=SUB:DAT:PLU:FEM"));
    // unbekannte Komposita bleiben unbekannt
    assert!(tags("Sturmfederhalle").is_empty());
    // Tabelle: Aquarium
    assert!(tags("Aquarium")
        .iter()
        .any(|t| t == "Aquarium=SUB:NOM:SIN:NEU"));
    assert_eq!(
        lex.synthesize("Aquarium", "SUB:DAT:PLU:NEU"),
        vec!["Aquarien".to_string()]
    );
    // Streichungen: „Interesse“ hat keinen Plural auf -e; „Freunden“ und „Preisen“ keine Lesart als substantivierter Infinitiv
    assert!(!tags("Interesse").iter().any(|t| t.contains(":PLU:")));
    assert!(tags("Interessen").iter().any(|t| t.contains(":PLU:")));
    assert!(!tags("Freunden").iter().any(|t| t.ends_with(":INF")));
    assert!(!tags("Preisen").iter().any(|t| t.ends_with(":INF")));
}

#[test]
fn p17_regeltabelle_unveraendert() {
    // Paket 17 erweitert bestehende Regeln; die Regeltabelle bleibt bei 303 Einträgen, die letzte Regel ist weiter KASUS-0027.
    // Paket 18 Teil B hängt 13 Regeln an (Index 303 bis 315); die ersten 303 Einträge und die Lage von KASUS-0027 (Index 302) bleiben.
    assert!(RULES.len() >= 303);
    assert_eq!(RULES.get(302).map(|r| r.id), Some("OG-DE-KASUS-0027"));
}
