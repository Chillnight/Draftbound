// W7-GrammatikEngine Paket 13 (Ziel B): Regressionstests der neuen Regeln und Lexikerweiterung. Nur Testcode; Lexikon wie in p6a_tests.rs.
// Die Sätze sind generisch formuliert. Falllisten (je Gruppe mindestens 60 Befunde und 60 Gegenfälle) stehen in tests/w7-ge-p13-faelle.tsv.
use crate::contract::{Certainty, Kind, Region};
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

/// Befunde einer Regel (Art, Sicherheit, Ersatz des ersten Vorschlags) in der Moderne-Epoche, ohne die im Produkt abgeschalteten DB-Regeln.
fn findings(text: &str, regel: &str) -> Vec<(Kind, Certainty, String)> {
    let lex = lexikon();
    let mut mask = 0u64;
    for id in ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"] {
        if let Some(i) = crate::rules::rule_index(id) {
            mask |= 1u64 << i;
        }
    }
    let (_seg, b) = crate::check_text_epoche(text, Region::De, &lex, mask, EPOCHE_MODERN);
    b.iter()
        .filter(|f| RULES.get(f.rule as usize).is_some_and(|r| r.id == regel))
        .map(|f| {
            (
                f.kind,
                f.certainty,
                f.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            )
        })
        .collect()
}

#[test]
fn p13_unbekanntes_kompositum_erhaelt_genus_vom_grundwort() {
    // „Teekanne“ ist weder im Wörterbuch noch in der Liste der bekannten Komposita; das Grundwort „Kanne“ ist feminin (Paket 17: „Handynummer“ ist jetzt ein bekanntes Kompositum).
    assert_eq!(
        findings("Das ist mein Teekanne.", "OG-DE-KONGRUENZ-0001").len(),
        1
    );
    assert!(findings("Das ist meine Teekanne.", "OG-DE-KONGRUENZ-0001").is_empty());
    // Befunde auf Grundwort-Lesart sind Hinweise (Art H, Nachrunde Opus, G34).
    let b = findings("Das ist mein Teekanne.", "OG-DE-KONGRUENZ-0001");
    assert!(b.iter().all(|(k, _, _)| *k == Kind::Hint));
    // Bekannte Wörter werden nie zerlegt; ihr Fehlerbefund bleibt ein Fehler (Paket 15: zuerst nichtleere Trefferliste, dann Art).
    // „Haustür“ erzeugt im echten Lexikon vorher wie nachher keinen Treffer (Erkennungslücke, nicht Teil dieses Tests).
    let known = findings("Das ist mein Mutter.", "OG-DE-KONGRUENZ-0001");
    assert!(!known.is_empty());
    assert!(known.iter().all(|(k, _, _)| *k == Kind::Error));
    // Substantivierter Infinitiv und Diminutiv liefern keine Lesart.
    assert!(findings(
        "Kannst du mir mit meinem Wohnungssuchen helfen?",
        "OG-DE-KONGRUENZ-0001"
    )
    .is_empty());
    assert!(findings("Er setzte ein Tellerchen vor.", "OG-DE-KONGRUENZ-0001").is_empty());
}

#[test]
fn p13_demonstrativ_ist_begleiter() {
    assert_eq!(
        findings(
            "Ich finde diese Thema sehr interessant.",
            "OG-DE-KONGRUENZ-0001"
        )
        .len(),
        1
    );
    assert!(findings(
        "Ich finde dieses Thema sehr interessant.",
        "OG-DE-KONGRUENZ-0001"
    )
    .is_empty());
    // Das unflektierte „dies“ bleibt ohne Befund.
    assert!(findings("Dies Haus gefällt mir.", "OG-DE-KONGRUENZ-0001").is_empty());
    // Der Präpositionsfall bleibt ein sicherer Kasusbefund (KASUS-0009), der unsichere Kopfbefund weicht.
    let b = findings("Ich bin für diese Angebot dankbar.", "OG-DE-KASUS-0009");
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].1, Certainty::Certain);
}

#[test]
fn p13_pluralnomen_ohne_begleiter_nach_dativpraeposition() {
    let b = findings("Ich spiele gern mit Kinder.", "OG-DE-KASUS-0026");
    assert_eq!(
        b,
        vec![(Kind::Error, Certainty::Certain, "Kindern".to_string())]
    );
    assert!(findings("Ich spiele gern mit Kindern.", "OG-DE-KASUS-0026").is_empty());
    assert!(findings("Sie sprachen über Kinder.", "OG-DE-KASUS-0026").is_empty());
    // Erstarrtes Dativ-e und Einzahl.
    for s in [
        "Er saß bei Tische.",
        "Sie ritt zu Pferde.",
        "Er kam mit Kind und Kegel.",
        "Wir sind zu Hause.",
    ] {
        assert!(findings(s, "OG-DE-KASUS-0026").is_empty(), "{s}");
    }
}

#[test]
fn p13_komma_vor_aber_und_infinitivgruppe() {
    assert_eq!(
        findings(
            "Das Wetter ist schön aber ich bin müde.",
            "OG-DE-KOMMA-0038"
        )[0]
        .2,
        "schön,"
    );
    assert!(findings(
        "Das Wetter ist schön, aber ich bin müde.",
        "OG-DE-KOMMA-0038"
    )
    .is_empty());
    for s in [
        "Das ist aber schön.",
        "Er ist müde aber glücklich.",
        "Aber ich weiß es nicht.",
        "Ich komme oder aber ich bleibe hier.",
    ] {
        assert!(findings(s, "OG-DE-KOMMA-0038").is_empty(), "{s}");
    }
    assert_eq!(
        findings(
            "Um die Sprache zu lernen brauche ich Zeit.",
            "OG-DE-KOMMA-0039"
        )[0]
        .2,
        "lernen,"
    );
    assert!(findings(
        "Um die Sprache zu lernen, brauche ich Zeit.",
        "OG-DE-KOMMA-0039"
    )
    .is_empty());
    assert!(findings("Um zehn Uhr kommt er zu Hause an.", "OG-DE-KOMMA-0039").is_empty());
}

#[test]
fn p13_briefformeln() {
    assert_eq!(
        findings("Mit freundliche Grüße", "OG-DE-KONGRUENZ-0028")[0].2,
        "freundlichen Grüßen"
    );
    assert!(findings("Mit freundlichen Grüßen", "OG-DE-KONGRUENZ-0028").is_empty());
    assert!(findings("Mit freundlichem Gruß", "OG-DE-KONGRUENZ-0028").is_empty());
    assert_eq!(
        findings(
            "Sehr geehrter Damen und Herren, ich schreibe Ihnen.",
            "OG-DE-KONGRUENZ-0028"
        )[0]
        .2,
        "geehrte"
    );
    assert!(findings(
        "Meine sehr geehrten Damen und Herren, ich begrüße Sie.",
        "OG-DE-KONGRUENZ-0028"
    )
    .is_empty());
}
