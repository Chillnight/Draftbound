// W7-GrammatikEngine Paket 6a (Präzision nach der Blindbeurteilung): Regressionstests für die Reparaturen falscher sicherer
// Befunde. Die Sätze sind generisch formuliert (keine Passagen aus dem Manuskript). Vorher-Stand: jeder Satz löste den genannten
// Befund aus; nachher bleibt er ohne diesen Befund. Nur Testcode; Lexikon wie in kasus/tests_glp4.rs (nur lesend).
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

/// Befunde einer Regel in der Moderne-Epoche (Befundart, Sicherheitsklasse); andere Regeln bleiben außen vor.
fn findings(text: &str, regel: &str) -> Vec<(Kind, Certainty)> {
    let lex = lexikon();
    let (_seg, befunde) = crate::check_text_epoche(text, Region::De, &lex, 0, EPOCHE_MODERN);
    befunde
        .iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| (b.kind, b.certainty))
        .collect()
}

#[test]
fn p6a_relativsatz_mit_praeposition_nach_komma_ohne_kasusfehler() {
    // Relativpronomen nach Präposition und Komma; das Nomen danach ist Subjekt des Teilsatzes (vorher KASUS-0009 bzw. KONGRUENZ-0001).
    assert!(findings(
        "Die Stadt lag in einem Tal, in der Männer schwer arbeiten.",
        "OG-DE-KASUS-0009"
    )
    .is_empty());
    assert!(findings(
        "Am Ufer stand ein Haus, an dem Kinder spielten.",
        "OG-DE-KONGRUENZ-0001"
    )
    .is_empty());
}

#[test]
fn p6a_praedikatsnomen_nach_nennen_und_weltplural() {
    // „das“ als Objekt vor einem Prädikatsnomen ohne Artikel nach einem Benennungsverb (vorher KONGRUENZ-0001).
    assert!(findings(
        "Viele nennen das Diebstahl, solange sie nicht selbst profitieren.",
        "OG-DE-KONGRUENZ-0001"
    )
    .is_empty());
    // Zulässiger Weltplural „Grenzlande“ (vorher KONGRUENZ-0001 mit Vorschlag Grenzländer).
    assert!(findings(
        "Die Grenzlande wurden oft angegriffen.",
        "OG-DE-KONGRUENZ-0001"
    )
    .is_empty());
    assert!(findings(
        "Die Grenzlande wurden oft angegriffen.",
        "OG-DE-KONGRUENZ-0006"
    )
    .is_empty());
}

#[test]
fn p6a_bloss_zu_infinitiv_ohne_kommapflicht() {
    // Adjektiv mit bloßem zu + Infinitiv (vorher KOMMA-0003 an Verb bzw. Adjektiv).
    assert!(findings(
        "Sie wirken leicht zu täuschen, weil sie lächeln.",
        "OG-DE-KOMMA-0003"
    )
    .is_empty());
    assert!(findings(
        "Das Ziel ist schwer eindeutig zu bestimmen.",
        "OG-DE-KOMMA-0003"
    )
    .is_empty());
    // Erweiterte Gruppe bleibt Befund (Regression): „Es ist schwer den Weg zu finden.“ (Bestandstest in komma/m3_tests.rs).
}

#[test]
fn p6a_pronomenpaar_und_schlusszeichen() {
    // Pronomenpaar mit zwei Satzfunktionen ist keine Doppelung (vorher ORTHO-0017).
    assert!(findings("Dann halten sie sie für Feinde.", "OG-DE-ORTHO-0017").is_empty());
    // Drei Auslassungspunkte vor der schließenden Anführung sind kein Schlusspunkt (vorher ZEICHEN-0019).
    assert!(findings("„Huhopal...“, flüsterte sie leise.", "OG-DE-ZEICHEN-0019").is_empty());
    // Der Schlusspunkt gehört zum wörtlichen Satz in doppelter Rede; das innere Einzelzitat ist kein Wortzitat (vorher HINWEIS-0012).
    assert!(findings(
        "„Es kommt darauf an, wie man ‚Stadt‘ definiert.“",
        "OG-DE-HINWEIS-0012"
    )
    .is_empty());
}

#[test]
fn p6a_unflektierte_mengenangabe_und_reihung() {
    // Unflektierte Mengenangabe vor Nomen ist keine Kongruenzlücke (vorher KONGRUENZ-0006, hier nur als Gegenprobe ohne Befund).
    assert!(findings(
        "Die Hütten hatten ausreichend Taschen für Messer.",
        "OG-DE-KONGRUENZ-0006"
    )
    .is_empty());
    // Komma nach einem Komparativ in einer Adjektivreihung vor „wie“ ist kein Vergleichskomma (vorher KOMMA-0018).
    assert!(findings(
        "Er wurde lauter, schneller, wie ein Feuer.",
        "OG-DE-KOMMA-0018"
    )
    .is_empty());
}

#[test]
fn p6a_relativsatz_after_artikel_is_no_verbletzt() {
    // „dem Betreten“ ist ein Nomen; der Relativsatz endet erst beim finiten Verb (vorher KOMMA-0002).
    assert!(findings(
        "Unterschätze keine Frau, die einen Saal vor dem Eintreten vermisst.",
        "OG-DE-KOMMA-0002"
    )
    .is_empty());
}
