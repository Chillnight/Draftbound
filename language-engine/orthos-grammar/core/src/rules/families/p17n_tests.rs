// W7-GrammatikEngine Paket 17N (Kasus-Nacharbeit nach der Abnahme von Paket 16/17): Regressionstests für KASUS-0024 (Version 3).
//  - R1: „in“ vor Zahl/„ein paar“ und Zeitnomen ist nur bei sicher temporaler Lesart ein Dativfall; bei Akkusativrektion (Einteilung,
//    Verwandlung, Richtung) oder unbestimmtem Regenten bleibt der Befund aus.
//  - R2: „bis zu“ ist Gradpartikel und regiert nicht; ein Dativregens davor („mit bis zu ...“) bleibt maßgeblich.
// Alle Sätze sind synthetisch. Positivfälle prüfen Regel, Spanne und ersten Vorschlag; Negativfälle prüfen, dass KASUS-0024 keinen
// Fehlerbefund liefert (und damit keine Dativersetzung). Lexikon wie in p17_tests.rs.
use crate::contract::{Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

const ID: &str = "OG-DE-KASUS-0024";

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

/// Fehlerbefunde von KASUS-0024: (Spanne, erster Vorschlag).
fn error(lex: &CoreLexicon, text: &str) -> Vec<(String, Option<String>)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == ID && f.kind == Kind::Error)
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

/// (Satz, erwartete Spanne, erster Vorschlag)
const POSITIV: &[(&str, &str, &str)] = &[
    // R1: sicher temporales „in“ und „vor“
    ("In drei Tage ist sie fertig.", "Tage", "Tagen"),
    ("Wir sind vor 3 Jahre umgezogen.", "Jahre", "Jahren"),
    ("Er ist vor ein paar Tage angekommen.", "Tage", "Tagen"),
    ("Das Fest beginnt in drei Tage.", "Tage", "Tagen"),
    ("Der Kurs endet in 4 Monate.", "Monate", "Monaten"),
    ("Ich bin in ein paar Tage fertig.", "Tage", "Tagen"),
    (
        "Das Haus wurde vor fünf Monate verkauft.",
        "Monate",
        "Monaten",
    ),
    // Paket 17R (Regentenklassen): reine Bewegungsverben stillen vor Zahl und Zeitnomen nicht (vorher Negativfall P17N).
    ("Er fährt in zwei Tage nach Berlin.", "Tage", "Tagen"),
    // R2: Dativregens vor „bis zu“ und Dativpräpositionen
    (
        "Mit bis zu ein paar Tage Arbeit rechnen wir.",
        "Tage",
        "Tagen",
    ),
    ("Mit bis zu drei Kinder spielen wir.", "Kinder", "Kindern"),
    ("Mit bis zu 3 Kinder spielen wir.", "Kinder", "Kindern"),
    (
        "Von bis zu zwei Jahre Haft ist die Rede.",
        "Jahre",
        "Jahren",
    ),
    ("Mit ein paar Freunde spiele ich.", "Freunde", "Freunden"),
    ("Sie wohnt seit ein paar Jahre hier.", "Jahre", "Jahren"),
];

const NEGATIV: &[&str] = &[
    // R1: Einteilung, Verwandlung, Richtung; finit, Passiv, Infinitiv, Partikel am Satzende, Verbalnomen, unbestimmter Regent
    "Wir teilen die Woche in sieben Tage.",
    "Ein Jahr wird in zwölf Monate eingeteilt.",
    "Die Arbeit wird in drei Tage aufgeteilt.",
    "Man gliedert das Jahr in zwölf Monate.",
    "Wir müssen das Jahr in zwölf Monate einteilen.",
    "Es ist sinnvoll, das Jahr in zwölf Monate zu unterteilen.",
    "Wir teilen die Woche in sieben Tage ein.",
    "Er wandelt die Wochen in 7 Tage um.",
    "Sie legt das Fest in drei Tage.",
    "Wir teilen das Jahr in 12 Monate.",
    "Wir teilen das Jahr in ein paar Monate.",
    "Die Einteilung in sieben Tage ist logisch.",
    "Das Jahr in zwölf Monate.",
    "Wir schlumpfen das Jahr in zwölf Monate.",
    // R2: „bis zu“ als Gradpartikel
    "Das dauert bis zu ein paar Tage.",
    "Für bis zu ein paar Tage reicht der Vorrat.",
    "Ich bleibe bis zu zwei Jahre hier.",
    "Ich bleibe bis zu 2 Jahre hier.",
    "Bis zu ein paar Tage dauert die Reise.",
    "Mit bis zu ein paar Tagen Arbeit rechnen wir.",
    "Mit bis zu drei Kindern spielen wir.",
    // korrekte Fassungen
    "In drei Tagen ist sie fertig.",
    "Wir sind vor 3 Jahren umgezogen.",
    "Er ist vor ein paar Tagen angekommen.",
];

#[test]
fn p17n_positive_faelle_melden_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut deviations: Vec<String> = Vec::new();
    for (satz, span, suggestion) in POSITIV {
        let hit = error(&lex, satz);
        if hit.len() != 1 || hit[0].0 != *span || hit[0].1.as_deref() != Some(*suggestion) {
            deviations.push(format!("{satz:?}: erwartet genau einen Befund {span:?} -> {suggestion:?}, gefunden {hit:?}"));
        }
    }
    assert!(
        deviations.is_empty(),
        "{} Abweichungen:\n{}",
        deviations.len(),
        deviations.join("\n")
    );
}

#[test]
fn p17n_negative_cases_stay_silent() {
    let lex = lexikon();
    let mut abweichungen: Vec<String> = Vec::new();
    for satz in NEGATIV {
        let treffer = error(&lex, satz);
        if !treffer.is_empty() {
            abweichungen.push(format!("{satz:?}: unerwartet {treffer:?}"));
        }
    }
    assert!(
        abweichungen.is_empty(),
        "{} Abweichungen:\n{}",
        abweichungen.len(),
        abweichungen.join("\n")
    );
}

#[test]
fn p17n_versionen_und_regeltabelle() {
    // Regelversionen laut Paket 17N (Rust und JS gleich); Regeltabelle append-only unverändert.
    let version = |id: &str| RULES[crate::rules::rule_index(id).expect("Regel") as usize].version;
    assert_eq!(version("OG-DE-KONGRUENZ-0004"), 6); // Paket 17R; RK24-P14: Version 4; QG3: Version 5 (Verb-Homograph nach Dativpräposition); QG4 R1: Version 6
    assert_eq!(version("OG-DE-KONGRUENZ-0028"), 2);
    assert_eq!(version("OG-DE-KASUS-0022"), 3); // Paket 17R
    assert_eq!(version("OG-DE-KASUS-0024"), 4); // Paket 17R
                                                // Paket 18 Teil B hängt 13 Regeln an (Index 303 bis 315); die ersten 303 Einträge und die Lage von KASUS-0027 (Index 302) bleiben.
    assert!(RULES.len() >= 303);
    assert_eq!(RULES.get(302).map(|r| r.id), Some("OG-DE-KASUS-0027"));
}
