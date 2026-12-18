// W7-GrammatikEngine RK24-P5-P11 GROSS-NAMEN: Regressionstests der Regeln OG-DE-GROSS-0020 bis 0023 (families/ortho/p11gross.rs).
// Nur Testcode; die Sätze sind generisch formuliert und stammen nicht aus dem Romankorpus. Falllisten stehen unter R\reports\rk24-p11\falllisten.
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
fn p11_tabelle_hat_den_anhang_ab_409() {
    let ids = [
        "OG-DE-GROSS-0020",
        "OG-DE-GROSS-0021",
        "OG-DE-GROSS-0022",
        "OG-DE-GROSS-0023",
    ];
    assert_eq!(
        RULES.len(),
        472,
        "append-only (QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093 an): vier P11-Regeln (417 bis 420) hinter den P5-Regeln"
    );
    for (k, id) in ids.iter().enumerate() {
        assert_eq!(RULES[417 + k].id, *id);
    }
}

#[test]
fn p11_anrede_possessiv_klein_before_title() {
    let b = findings(
        "Der Bote verneigte sich vor ihrer Hoheit und überreichte den Brief.",
        "OG-DE-GROSS-0020",
    );
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].2, "Ihrer");
    assert_eq!(b[0].1, Certainty::Certain);
    assert_eq!(
        findings("Man sagt, seine Majestät sei erkrankt.", "OG-DE-GROSS-0020").len(),
        1
    );
    assert_eq!(
        findings("Eure Hoheit, die Tore sind gefallen.", "OG-DE-GROSS-0020").len(),
        0
    );
    assert_eq!(
        findings("Man sagt, Seine Majestät sei erkrankt.", "OG-DE-GROSS-0020").len(),
        0
    );
    // Kein Titel: Gewöhnliche Nomen wie „Königin“ oder „Frau“ bleiben still.
    assert_eq!(
        findings(
            "Der Bote verneigte sich vor seiner Königin.",
            "OG-DE-GROSS-0020"
        )
        .len(),
        0
    );
    assert_eq!(
        findings("Der Pfarrer dankte seiner Frau.", "OG-DE-GROSS-0020").len(),
        0
    );
}

#[test]
fn p11_farbe_nach_unbestimmtem_artikel() {
    let b = findings(
        "Das Modell ist mit einem Grünen Gehäuse erhältlich.",
        "OG-DE-GROSS-0021",
    );
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].2, "grünen");
    assert_eq!(b[0].1, Certainty::Likely);
    assert_eq!(
        findings(
            "Der Täter trug eine Schwarze Jacke und eine rote Mütze.",
            "OG-DE-GROSS-0021"
        )
        .len(),
        1
    );
    assert_eq!(
        findings(
            "Das Modell ist mit einem grünen Gehäuse erhältlich.",
            "OG-DE-GROSS-0021"
        )
        .len(),
        0
    );
    // Bestimmter Artikel: Namen wie „Das Rote Rathaus“ bleiben still.
    assert_eq!(
        findings(
            "Das Rote Rathaus ist ein beliebtes Fotomotiv.",
            "OG-DE-GROSS-0021"
        )
        .len(),
        0
    );
    assert_eq!(
        findings("Die Karawane mied den Schwarzen Forst.", "OG-DE-GROSS-0021").len(),
        0
    );
}

#[test]
fn p11_feste_fuegung_adjektiv_klein() {
    let b = findings(
        "Der Verdächtige reiste als Blinder Passagier nach Dänemark.",
        "OG-DE-GROSS-0022",
    );
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].2, "blinder");
    assert_eq!(
        findings(
            "Der Verdächtige reiste als blinder Passagier nach Dänemark.",
            "OG-DE-GROSS-0022"
        )
        .len(),
        0
    );
    assert_eq!(
        findings(
            "Die Gilde erwies dem Toten die Letzte Ehre.",
            "OG-DE-GROSS-0022"
        )
        .len(),
        1
    );
    assert_eq!(
        findings(
            "„Der Rote Faden fehlt in deinem Text“, sagte Hanna.",
            "OG-DE-GROSS-0022"
        )
        .len(),
        1
    );
    // Nicht in der Liste: „Rote Karte“ bleibt still (klein oder groß).
    assert_eq!(
        findings(
            "Der Schiedsrichter zeigte die Rote Karte.",
            "OG-DE-GROSS-0022"
        )
        .len(),
        0
    );
    assert_eq!(
        findings(
            "Der Schiedsrichter zeigte die rote Karte.",
            "OG-DE-GROSS-0022"
        )
        .len(),
        0
    );
}

#[test]
fn p11_eigenname_adjektiv_klein() {
    let b = findings(
        "Die Schiffe überquerten den atlantischen Ozean in acht Tagen.",
        "OG-DE-GROSS-0023",
    );
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].2, "Atlantischen");
    assert_eq!(
        findings(
            "Das Opfer hatte für die vereinten Nationen gearbeitet.",
            "OG-DE-GROSS-0023"
        )
        .len(),
        1
    );
    // Ohne Namen bleibt das Adjektiv klein; Adjektive aus Namen (Halleysche) bleiben still.
    assert_eq!(
        findings(
            "Die atlantische Küste war felsig und rau.",
            "OG-DE-GROSS-0023"
        )
        .len(),
        0
    );
    assert_eq!(
        findings(
            "Der Halleysche Komet kehrt 2061 zurück.",
            "OG-DE-GROSS-0023"
        )
        .len(),
        0
    );
    assert_eq!(
        findings(
            "Die Vereinten Nationen verurteilten den Angriff.",
            "OG-DE-GROSS-0023"
        )
        .len(),
        0
    );
}
