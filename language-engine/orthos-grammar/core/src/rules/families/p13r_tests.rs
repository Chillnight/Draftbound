// RK24-P13R (Überarbeitung Substantivierung, ORTH-D-013): Konstrukte statt Wortausnahmen. Nur Testcode; Lexikon wie in p13_tests.rs.
// Falllisten mit Befund- und Gegenfällen stehen in tests/fixtures/w7-rk24-p13r/faelle.tsv (Sammlung rk24-p13r).
use crate::contract::{Kind, Region};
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

/// Anker der Befunde einer Regel (Moderne-Epoche, alle Regeln an, auch die im Produkt abgeschalteten).
fn anchor(text: &str, regel: &str) -> Vec<String> {
    let lex = lexikon();
    let (_seg, b) = crate::check_text_epoche(text, Region::De, &lex, 0, EPOCHE_MODERN);
    b.iter()
        .filter(|f| {
            RULES.get(f.rule as usize).is_some_and(|r| r.id == regel) && f.kind == Kind::Error
        })
        .map(|f| {
            text.get(f.start as usize..f.end as usize)
                .unwrap_or("?")
                .to_string()
        })
        .collect()
}

#[test]
fn d013_adverbial_gross_enge_form() {
    for (satz, word) in [
        (
            "„Sprich Leise, die Wachen hören uns“, sagte Mirelle.",
            "Leise",
        ),
        ("Der Motor läuft Ruhig und verbraucht wenig Strom.", "Ruhig"),
        ("Der Motor ist Ruhig.", "Ruhig"),
        (
            "„Fahr bitte Langsam, es ist glatt“, sagte Hanna.",
            "Langsam",
        ),
    ] {
        assert_eq!(
            anchor(satz, "OG-DE-GROSS-0016"),
            vec![word.to_string()],
            "{satz}"
        );
    }
    for satz in [
        "„Sprich leise, die Wachen hören uns“, sagte Mirelle.",
        "Sie sprach Englisch mit den Gästen.",
        "Er sprach Deutsch mit leichtem Akzent.",
        "Die Ampel schaltete auf Rot, und alle hielten an.",
        "Die Heilerin sprach nur Gutes über den Gefangenen von Hohenmark.",
        "Skarn lachte Laut, als die Tore brachen.",
        "Ruhig bleibt der See.",
        "Er kennt Peter Groß seit Jahren.",
        "Ich bin aufmerksam geworden Darum bewerbe ich mich.",
        "Ich bin nach Nürnberg gefahren Sehr geehrte Damen und Herren.",
        "Ich kaufte die Karte Leider kann ich nicht fahren.",
    ] {
        assert!(anchor(satz, "OG-DE-GROSS-0016").is_empty(), "{satz}");
    }
}

#[test]
fn ortho0060_nur_mit_nominalem_folgewort() {
    // Demonstrativpronomen + finites Verb (V2) und Objekt im Verbalkomplex bleiben still.
    for satz in [
        "Das sehen die Mädchen ganz gut ein.",
        "Und das nennen die Menschen Freiheit!",
        "Das machen die Diplomaten untereinander aus.",
        "Ich kann das zugeben und doch auch wieder nicht.",
        "Er hatte sich das leisten können.",
    ] {
        assert!(anchor(satz, "OG-DE-ORTHO-0060").is_empty(), "{satz}");
    }
    assert_eq!(
        anchor("Er hasst das warten am Bahnhof.", "OG-DE-ORTHO-0060"),
        vec!["warten".to_string()]
    );
    assert!(anchor(
        "Sie sind verwundert, mich das sagen zu hören.",
        "OG-DE-ORTHO-0060"
    )
    .is_empty());
    assert!(anchor(
        "Mag Sahib dem Mädchen das bestellen von mir.",
        "OG-DE-ORTHO-0060"
    )
    .is_empty());
}

#[test]
fn gross0010_0011_without_partizip_koordination_ellipse() {
    assert!(anchor(
        "Dort stand eine schwarz gekleidete Frau.",
        "OG-DE-GROSS-0010"
    )
    .is_empty());
    assert!(anchor(
        "Die Fliesen waren mit weiß und schwarzen Mustern bedeckt.",
        "OG-DE-GROSS-0010"
    )
    .is_empty());
    assert_eq!(
        anchor("Das Gerät gibt es in blau.", "OG-DE-GROSS-0010"),
        vec!["blau".to_string()]
    );
    assert!(anchor("Die Blume war lila mit gelb gemustert.", "OG-DE-GROSS-0010").is_empty());
    assert!(anchor(
        "Das dänisch redende Nordschleswig gehört dazu.",
        "OG-DE-GROSS-0011"
    )
    .is_empty());
    assert!(anchor(
        "Er verwechselte den englischen Millais mit dem französischen verwechselt.",
        "OG-DE-GROSS-0011"
    )
    .is_empty());
    assert_eq!(
        anchor("Er schreibt im deutschen sehr gut.", "OG-DE-GROSS-0011"),
        vec!["deutschen".to_string()]
    );
}

#[test]
fn gross0012_nur_unbestimmter_artikel_ohne_bindestrich() {
    assert_eq!(
        anchor("Er würfelte eine drei.", "OG-DE-GROSS-0012"),
        vec!["drei".to_string()]
    );
    assert!(anchor(
        "Er nahm einen vier- oder sechswöchentlichen Urlaub.",
        "OG-DE-GROSS-0012"
    )
    .is_empty());
    assert!(anchor(
        "Es kamen die zwei, auch wohl drei Tage.",
        "OG-DE-GROSS-0012"
    )
    .is_empty());
    assert!(anchor("Ich sah auf die vier.", "OG-DE-GROSS-0012").is_empty());
}

#[test]
fn epoche_nur_bei_starker_evidenz_und_nur_fuer_0013_und_0015() {
    // Moderner Text: Befund.
    assert_eq!(
        anchor("Er liebt das hier und jetzt.", "OG-DE-GROSS-0013"),
        vec!["hier und jetzt".to_string()]
    );
    // Eine einzelne Altform genügt nicht.
    assert_eq!(
        anchor(
            "Er sagte, daß er das hier und jetzt liebt.",
            "OG-DE-GROSS-0013"
        ),
        vec!["hier und jetzt".to_string()]
    );
    // Mehrere eindeutige Altformen (verschiedene Wörter, mindestens drei Vorkommen): still.
    assert!(anchor(
        "Er wußte, daß er das hier und jetzt liebt, und daß es muß.",
        "OG-DE-GROSS-0013"
    )
    .is_empty());
    // Regeln ohne Altschreibungsabweichung bleiben auch dort aktiv (Farbe nach Präposition).
    assert_eq!(
        anchor(
            "Er wußte, daß das Gerät in blau kam, und daß es muß.",
            "OG-DE-GROSS-0010"
        ),
        vec!["blau".to_string()]
    );
}

#[test]
#[ignore]
fn p13r_debug_ausgabe() {
    let lex = lexikon();
    for satz in std::env::var("P13R_SAETZE")
        .unwrap_or_default()
        .split('|')
        .filter(|s| !s.is_empty())
    {
        let (_seg, b) = crate::check_text_epoche(satz, Region::De, &lex, 0, EPOCHE_MODERN);
        let l: Vec<String> = b
            .iter()
            .map(|f| {
                format!(
                    "{}:{:?}@{}",
                    RULES[f.rule as usize].id.replace("OG-DE-", ""),
                    f.kind,
                    satz.get(f.start as usize..f.end as usize).unwrap_or("?")
                )
            })
            .collect();
        println!("{satz} => {}", l.join(", "));
    }
}
