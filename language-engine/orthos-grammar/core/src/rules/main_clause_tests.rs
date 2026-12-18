// NN-K: Kongruenz im Hauptsatz vor einem Nebensatz ohne Komma. Eine eindeutige Subjunktion hinter dem Verb schließt den Hauptsatz für die
// Kongruenzprüfung ab, wie es ein Komma täte (clause::main_clause_close). Betroffen: DB-DE-AGREE-0001 (Version 3), OG-DE-KONGRUENZ-0003 und
// OG-DE-KONGRUENZ-0029 (je Version 2). Alle Sätze sind synthetisch. Lexikon wie in families/p18a_tests.rs.
use crate::contract::{RawFinding, Region};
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
    crate::check_text_epoche(text, Region::De, lex, 0, EPOCHE_MODERN).1
}

/// Kennungen der Subjekt-Verb-Regeln dieser Konstruktion.
const SUBJEKT_VERB: [&str; 3] = [
    "DB-DE-AGREE-0001",
    "OG-DE-KONGRUENZ-0003",
    "OG-DE-KONGRUENZ-0029",
];

/// Befunde der Subjekt-Verb-Regeln: (Regelkennung, Spanne).
fn subjekt_verb(lex: &CoreLexicon, text: &str) -> Vec<(String, String)> {
    alle(lex, text)
        .into_iter()
        .filter_map(|f| {
            let id = RULES.get(f.rule as usize)?.id;
            SUBJEKT_VERB.contains(&id).then(|| {
                (
                    id.to_string(),
                    text.get(f.start as usize..f.end as usize)
                        .unwrap_or("")
                        .to_string(),
                )
            })
        })
        .collect()
}

/// (Subjekt, falsche Verbform, Rest des Hauptsatzes)
const FALSCH: &[(&str, &str, &str)] = &[
    ("Die Kinder", "läuft", "heim"),
    ("Die Frauen", "kommt", "früh an"),
    ("Meine Schwestern", "wohnt", "in der Stadt"),
    ("Die Männer", "singt", "ein Lied"),
    ("Der Lehrer und die Schüler", "geht", "hinaus"),
    ("Das Kind", "spielen", "im Garten"),
    ("Er", "laufen", "heim"),
    ("Der Hund", "bellen", "laut"),
];

/// Eindeutige Subjunktionen (sichere und geschützte der Kommaregel), jede mit vollständigem Nebensatz.
const NEBENSAETZE: &[&str] = &[
    "weil es regnet",
    "obwohl es regnet",
    "dass es regnet",
    "wenn es regnet",
    "nachdem die Sonne untergeht",
    "bevor die Nacht kommt",
    "falls es regnet",
    "sobald es regnet",
];

#[test]
fn falsche_kongruenz_vor_nebensatz_mit_und_ohne_komma() {
    let lex = lexikon();
    let mut luecken = Vec::new();
    for (subjekt, falsch, rest) in FALSCH {
        for nebensatz in NEBENSAETZE {
            for komma in [",", ""] {
                let text = format!("{subjekt} {falsch} {rest}{komma} {nebensatz}.");
                let treffer = subjekt_verb(&lex, &text);
                if !treffer.iter().any(|(_, spanne)| spanne == falsch) {
                    luecken.push(text);
                }
            }
        }
    }
    assert!(luecken.is_empty(), "ohne Befund am Verb: {luecken:?}");
}

#[test]
fn richtige_kongruenz_vor_nebensatz_bleibt_still() {
    let lex = lexikon();
    let richtig: &[(&str, &str, &str)] = &[
        ("Die Kinder", "laufen", "heim"),
        ("Die Frauen", "kommen", "früh an"),
        ("Meine Schwestern", "wohnen", "in der Stadt"),
        ("Der Lehrer und die Schüler", "gehen", "hinaus"),
        ("Das Kind", "spielt", "im Garten"),
        ("Er", "läuft", "heim"),
        ("Der Hund", "bellt", "laut"),
    ];
    let mut fehlalarme = Vec::new();
    for (subjekt, verb, rest) in richtig {
        for nebensatz in NEBENSAETZE {
            for komma in [",", ""] {
                let text = format!("{subjekt} {verb} {rest}{komma} {nebensatz}.");
                if !subjekt_verb(&lex, &text).is_empty() {
                    fehlalarme.push(text);
                }
            }
        }
    }
    assert!(fehlalarme.is_empty(), "Fehlalarm: {fehlalarme:?}");
}

/// Harte Gegenfälle: Der Hauptsatz ist richtig, auch wenn Subjekt und Verb allein falsch aussähen (Objekt im Vorfeld, Subjekt hinter dem
/// Verb), das Wort ist keine eindeutige Subjunktion (Homograph von Präposition, Adverb, Vergleichspartikel), es folgt eine Koordination,
/// der Nebensatz steht vorn, oder es ist Rede.
const GEGENFAELLE: &[&str] = &[
    "Die Kinder ruft der Lehrer weil es regnet.",
    "Die Kinder ruft der Lehrer, weil es regnet.",
    "Die Kinder ruft er weil es regnet.",
    "Eine Menge Leute kam heim weil es regnete.",
    "Eine Menge Leute kamen heim weil es regnete.",
    "Den ganzen Tag läuft der Hund weil es regnet.",
    "Weil es regnet laufen die Kinder heim.",
    "Wenn die Sonne untergeht kommt die Nacht.",
    "Nachdem die Kinder gegessen haben gehen sie schlafen.",
    "Die Kinder laufen heim bis es dunkel wird.",
    "Die Kinder laufen heim während es regnet.",
    "Die Kinder laufen heim seit es regnet.",
    "Die Kinder laufen schneller als es regnet.",
    "Der Hund bellt laut wie es regnet.",
    "Die Kinder laufen heim da es regnet.",
    "Die Kinder laufen heim und es regnet.",
    "Die Kinder laufen heim denn es regnet.",
    "„Die Kinder laufen heim weil es regnet“, sagte er.",
];

#[test]
fn harte_gegenfaelle_ohne_befund() {
    let lex = lexikon();
    let fehlalarme: Vec<_> = GEGENFAELLE
        .iter()
        .filter(|text| !subjekt_verb(&lex, text).is_empty())
        .collect();
    assert!(fehlalarme.is_empty(), "Fehlalarm: {fehlalarme:?}");
}

/// Mehrdeutige Wörter schließen den Hauptsatz nie ab: ohne Komma bleibt die falsche Kongruenz hier unbeanstandet (Präzision vor Recall).
#[test]
fn mehrdeutige_woerter_schliessen_den_hauptsatz_nicht_ab() {
    let lex = lexikon();
    for text in [
        "Die Kinder läuft heim bis es dunkel wird.",
        "Die Kinder läuft heim während es regnet.",
        "Die Kinder läuft heim seit es regnet.",
        "Die Kinder läuft heim da es regnet.",
        "Die Kinder läuft heim als es regnete.",
        "Die Kinder läuft heim wie es regnet.",
    ] {
        assert!(
            subjekt_verb(&lex, text).is_empty(),
            "kein Befund erwartet: {text}"
        );
    }
}

#[test]
fn regelversionen_der_betroffenen_regeln() {
    let version = |id: &str| RULES.iter().find(|r| r.id == id).map(|r| r.version);
    assert_eq!(version("DB-DE-AGREE-0001"), Some(5)); // F5b: copula with a predicative noun group; F5c: „ein“ group
    assert_eq!(version("OG-DE-KONGRUENZ-0003"), Some(3)); // F4: infinitive group as a sentence equivalent
    assert_eq!(version("OG-DE-KONGRUENZ-0029"), Some(4)); // F5b: copula with a predicative noun group; F5c: copula check
}
