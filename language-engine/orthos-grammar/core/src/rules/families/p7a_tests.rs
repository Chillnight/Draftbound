// W7-GrammatikEngine P7a: Tests der Regeln KASUS-0025, VERB-0025, KONGRUENZ-0026 und KONGRUENZ-0027 (Nur Testcode).
// Ende-zu-Ende über crate::check_text_epoche mit der Produktlexik (lexicon/runtime/morphology-de, nur lesend).
use crate::contract::Region;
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

/// Befunde einer Regel: Ersatzwerte je Befund (leer, wenn die Regel nichts meldet).
fn replacement(text: &str, regel: &str) -> Vec<Vec<String>> {
    let lex = lexikon();
    let (_seg, findings) = crate::check_text_epoche(text, Region::De, &lex, 0, EPOCHE_MODERN);
    findings
        .iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| b.replacements.iter().map(|r| r.value.clone()).collect())
        .collect()
}

#[test]
fn p7a_kasus_0025_pronomen_after_praeposition() {
    assert_eq!(
        replacement(
            "Er wartete rings um er herum im Garten.",
            "OG-DE-KASUS-0025"
        ),
        vec![vec!["ihn".to_string()]]
    );
    assert_eq!(
        replacement("Sie kam mit du zurück.", "OG-DE-KASUS-0025"),
        vec![vec!["dir".to_string()]]
    );
    assert!(
        replacement(
            "Er wartete rings um ihn herum im Garten.",
            "OG-DE-KASUS-0025"
        )
        .is_empty(),
        "korrekter Akkusativ"
    );
    assert!(
        replacement("Sie kam mit ihm zurück, und er blieb.", "OG-DE-KASUS-0025").is_empty(),
        "Konjunktionslesart bleibt ausgenommen"
    );
}

#[test]
fn p7a_verb_0025_schwache_partizip_form_starker_verben() {
    assert_eq!(
        replacement("Er hat gesingt, und sie hat gesehen.", "OG-DE-VERB-0025"),
        vec![vec!["gesungen".to_string()]]
    );
    assert!(
        replacement("Er hat gewinkt und gelobt.", "OG-DE-VERB-0025").is_empty(),
        "gewinkt und gelobt sind korrekt"
    );
    assert!(
        replacement("Er hat gesungen.", "OG-DE-VERB-0025").is_empty(),
        "starke Form"
    );
}

#[test]
fn p7a_kongruenz_0026_relativpronomen_genus() {
    let v = replacement(
        "Das Gesicht, der nie wiederkam, war weiß.",
        "OG-DE-KONGRUENZ-0026",
    );
    assert_eq!(v.len(), 1);
    assert!(
        v[0].iter().any(|s| s == "das"),
        "das ist eine Ersatzform: {v:?}"
    );
    assert!(
        replacement(
            "Das Gesicht, das nie wiederkam, war weiß.",
            "OG-DE-KONGRUENZ-0026"
        )
        .is_empty(),
        "korrektes Genus"
    );
    assert!(
        replacement("Der Mann, der kam, war weiß.", "OG-DE-KONGRUENZ-0026").is_empty(),
        "korrektes Genus"
    );
    assert!(
        replacement(
            "Aus altem Holz, die Windräder bauten.",
            "OG-DE-KONGRUENZ-0026"
        )
        .is_empty(),
        "kein sicherer Bezug in der Präpositionalgruppe"
    );
}

#[test]
fn p7a_kongruenz_0027_praedikativer_komparativ() {
    assert_eq!(
        replacement(
            "Die Lage ist leichtere, weicher und beweglicher.",
            "OG-DE-KONGRUENZ-0027"
        ),
        vec![vec!["leichter".to_string()]]
    );
    assert!(
        replacement("Die Lage ist leichter.", "OG-DE-KONGRUENZ-0027").is_empty(),
        "korrekte Form"
    );
    assert!(
        replacement(
            "Sie sind leichtere Aufgaben gewohnt.",
            "OG-DE-KONGRUENZ-0027"
        )
        .is_empty(),
        "attributiv vor einem Nomen"
    );
}
