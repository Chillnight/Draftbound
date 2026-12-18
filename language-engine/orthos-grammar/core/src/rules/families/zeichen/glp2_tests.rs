// W7-GrammatikEngine GL-P2 (ZEICHEN, Präzisionsrunde): Tests je Zweig über die echte CoreLexicon (wie tests.rs).
// Prüft je Zweig die Befundart (Fehler, Hinweis, Option), die Sicherheitsklasse und die Ausnahmen (Briefteile wie Gruß,
// Namenszeile, Anschrift und Datum; Gedankenbericht; Ausrufe-Idiome). Dazu ein Konfidenz-Inventar der Familien ZEICHEN und ORTHO.
use crate::contract::{Certainty, Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie in tests.rs: Wörterbuch, Synthese und Seed-/Delta-Zeilen der Familie ZEICHEN.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Ein Befund einer Regel der Familie: Regel-ID, Befundart, Sicherheitsklasse und markierter Text.
#[derive(Debug)]
struct Bef {
    id: &'static str,
    art: Kind,
    sicher: Certainty,
    marked: String,
}

/// Alle Befunde der Familien-Regeln (Präfix der Regel-ID) für einen Text in der Region de-DE.
fn findings(text: &str) -> Vec<Bef> {
    let lex = lexikon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !id.starts_with("OG-DE-ZEICHEN-") {
                return None;
            }
            Some(Bef {
                id,
                art: b.kind,
                sicher: b.certainty,
                marked: text
                    .get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
            })
        })
        .collect()
}

/// Die Familie meldet genau einen Befund: Regel, Befundart und Sicherheitsklasse wie erwartet.
fn exact_one(text: &str, id: &str, art: Kind, sicher: Certainty) -> Bef {
    let b = findings(text);
    assert_eq!(
        b.len(),
        1,
        "{text}: genau ein Befund der Familie, gefunden {b:?}"
    );
    assert_eq!(b[0].id, id, "{text}: Regel");
    assert_eq!(b[0].art, art, "{text}: Befundart");
    assert_eq!(b[0].sicher, sicher, "{text}: Sicherheitsklasse");
    b.into_iter().next().unwrap_or_else(|| unreachable!())
}

/// Die Regel meldet für den Text keinen Befund (weder Fehler noch Hinweis).
fn none(text: &str, id: &str) {
    let b = findings(text);
    assert!(
        b.iter().all(|x| x.id != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

// ---------------------------------------------------------------- ZEICHEN-0005 (Schlusszeichen am Absatzende)

#[test]
fn schluss_gruss_und_namenszeile_bleiben_ohne_befund() {
    none(
        "Ich freue mich auf Ihre Antwort und danke Ihnen herzlich Mit freundlichen Grüßen",
        "OG-DE-ZEICHEN-0005",
    );
    none(
        "Ich freue mich auf Ihre Antwort und danke Ihnen herzlich Max Mustermann",
        "OG-DE-ZEICHEN-0005",
    );
}

#[test]
fn schluss_anschrift_und_datum_bleiben_ohne_befund() {
    none(
        "Ich wohne seit langem in der Bahnhofstr. 101",
        "OG-DE-ZEICHEN-0005",
    );
    none("Stadt X, den 14.05.11", "OG-DE-ZEICHEN-0005");
}

#[test]
fn schluss_prosa_ohne_punkt_ist_fehler() {
    exact_one(
        "Sie wartete am Morgen lange auf den Bus in der Stadt",
        "OG-DE-ZEICHEN-0005",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn closing_two_saetze_im_paragraph_is_error() {
    exact_one(
        "Er kam spät nach Hause. Sie wartete am Morgen lange auf den Bus in der Stadt",
        "OG-DE-ZEICHEN-0005",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn schluss_langer_einzelsatz_ist_option() {
    let text = format!("Er ging am Morgen {}weiter", "langsam ".repeat(40));
    exact_one(&text, "OG-DE-ZEICHEN-0005", Kind::Option, Certainty::Likely);
}

#[test]
fn schluss_strukturen_bleiben_ohne_befund() {
    for text in [
        "1. Er kam am Morgen zu spät nach Hause und ging dann schlafen",
        "Der Mond ist aufgegangen\nDie goldnen Sternlein prangen",
        "– Komm sofort her und bring die Akten mit, sagte er",
        "Die Reise nach Berlin und zurück durch das Tal der Schatten und Wälder",
        "Ich danke Ihnen für Ihre Hilfe und hoffe auf eine baldige Antwort Mit freundlichen Grüßen",
    ] {
        let schluss: Vec<Bef> = findings(text)
            .into_iter()
            .filter(|b| b.id == "OG-DE-ZEICHEN-0005")
            .collect();
        assert!(
            schluss.is_empty(),
            "{text}: kein Schlusszeichen-Befund erwartet, gefunden {schluss:?}"
        );
    }
}

// ---------------------------------------------------------------- ZEICHEN-0010 (wörtliche Rede nach Doppelpunkt)

#[test]
fn rede_mit_praeteritum_und_ich_ist_sicher() {
    exact_one(
        "Er sagte: Ich komme gleich.",
        "OG-DE-ZEICHEN-0010",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn indirekte_wiedergabe_in_dritter_person_ist_hinweis() {
    exact_one(
        "So viel konnten sie mir sagen: Friedrich war bis jetzt unversehrt.",
        "OG-DE-ZEICHEN-0010",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn gedankenbericht_mit_doppelpunkt_ist_hinweis() {
    exact_one(
        "Mit einem sorgenden Gedanken fragte: Was soll aus ihr werden?",
        "OG-DE-ZEICHEN-0010",
        Kind::Hint,
        Certainty::Likely,
    );
}

// ---------------------------------------------------------------- ZEICHEN-0002 (Fragezeichen), ZEICHEN-0006, -0007, -0009, -0012

#[test]
fn ausrufe_idiom_in_frageform_ist_hinweis() {
    exact_one(
        "Bist du verrückt.",
        "OG-DE-ZEICHEN-0002",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn question_with_point_is_certain() {
    exact_one(
        "Kommst du morgen.",
        "OG-DE-ZEICHEN-0002",
        Kind::Error,
        Certainty::Certain,
    );
}

// RK-D-003 (B-D1): Ganzsatz nach dem Doppelpunkt ist ein Hinweis (H), kein Fehler; der Fehler gehört zur direkten Rede.
#[test]
fn grossschreibung_after_doppelpunkt_before_satz_is_hint() {
    exact_one(
        "Er hatte nur einen Wunsch: er wollte Arzt werden.",
        "OG-DE-ZEICHEN-0006",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn doppelpunkt_before_konjunktion_with_nomen_is_certain() {
    exact_one(
        "Er kauft Äpfel: und Birnen.",
        "OG-DE-ZEICHEN-0007",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn eigenname_genitiv_is_option_certain() {
    exact_one(
        "Anna’s Mutter kam heute an.",
        "OG-DE-ZEICHEN-0009",
        Kind::Option,
        Certainty::Certain,
    );
}

#[test]
fn verschmelzungsapostroph_ohne_folgewort_ist_hinweis() {
    exact_one(
        "Der Weg ist s.",
        "OG-DE-ZEICHEN-0009",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn abkuerzung_ohne_punkt_ist_sicher() {
    exact_one(
        "Das ist ca Mitternacht.",
        "OG-DE-ZEICHEN-0012",
        Kind::Error,
        Certainty::Certain,
    );
}

// ---------------------------------------------------------------- ZEICHEN-0001, -0011

#[test]
fn bindestrich_zwischen_woertern_ist_sicherer_gedankenstrich() {
    let b: Vec<Bef> = findings("Er kam - wie immer - zu spät.")
        .into_iter()
        .filter(|x| x.id == "OG-DE-ZEICHEN-0001")
        .collect();
    assert_eq!(b.len(), 2, "zwei Bindestriche mit Leerraum: {b:?}");
    assert!(
        b.iter()
            .all(|x| x.art == Kind::Option && x.sicher == Certainty::Certain && x.marked == "-"),
        "{b:?}"
    );
    none("Er kam – wie immer – zu spät.", "OG-DE-ZEICHEN-0001");
    none("Die Summe 5 - 3 ergibt 2.", "OG-DE-ZEICHEN-0001");
}

#[test]
fn gedankenstrich_einschub_ist_hinweis() {
    exact_one(
        "Er kam – gestern an.",
        "OG-DE-ZEICHEN-0001",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn schachtelung_in_doppelten_anfuehrungszeichen_ist_hinweis() {
    let b = findings("Er sagte: „Das ist wohl unangebracht, „Eile mit Weile“ zu verlangen.“");
    let schachtel: Vec<&Bef> = b.iter().filter(|x| x.id == "OG-DE-ZEICHEN-0011").collect();
    assert_eq!(
        schachtel.len(),
        2,
        "zwei Stellen der Schachtelung, gefunden {b:?}"
    );
    assert!(
        schachtel.iter().all(|x| x.art == Kind::Hint),
        "Befundart Hinweis (Katalog RK-E-093): {b:?}"
    );
}

// ---------------------------------------------------------------- Konfidenz-Inventar der Familien ZEICHEN und ORTHO

/// Jede Konstante unter 900 trägt das Präfix KONF_HINWEIS_ (nur Hinweis oder Option), jede andere Befundkonstante ist 900 oder mehr.
/// Literale Konfidenzen in den Befundbausteinen sind nicht zulässig (GL-P2, G24).
#[test]
fn konfidenz_inventar_unter_900_nur_als_hinweis() {
    let dateien = [
        "zeichen/abkuerzung.rs",
        "zeichen/anfuehrung.rs",
        "zeichen/apostroph.rs",
        "zeichen/doppel.rs",
        "zeichen/doppel_gross.rs",
        "zeichen/doppel_konj.rs",
        "zeichen/ergaenzung.rs",
        "zeichen/frage.rs",
        "zeichen/gedanken.rs",
        "zeichen/schachtelung.rs",
        "zeichen/schluss.rs",
        "ortho.rs",
    ];
    let mut checked = 0;
    for file in dateien {
        let content = std::fs::read_to_string(format!(
            "{}/src/rules/families/{}",
            env!("CARGO_MANIFEST_DIR"),
            file
        ))
        .expect("Datei lesbar");
        for line in content.lines() {
            if let Some(p) = line.find("konfidenz: ") {
                let rest = &line[p + "konfidenz: ".len()..];
                assert!(
                    !rest.starts_with(|c: char| c.is_ascii_digit()),
                    "{file}: Konfidenz als Literal: {line}"
                );
            }
        }
        for zeile in content
            .lines()
            .filter(|z| z.trim_start().starts_with("const KONF"))
        {
            let name = zeile
                .trim_start()
                .trim_start_matches("const ")
                .split(':')
                .next()
                .unwrap_or("")
                .trim();
            let value: u16 = zeile
                .split('=')
                .nth(1)
                .unwrap_or("")
                .trim()
                .trim_end_matches(';')
                .trim()
                .parse()
                .unwrap_or(0);
            checked += 1;
            if name.starts_with("KONF_HINWEIS_") {
                assert!(value < 900, "{file}: {name} = {value}: Hinweis unter 900");
            } else if name.starts_with("KONF_WAHRSCHEINLICH") {
                // G34: wahrscheinlicher Fehler (800 bis 899) wird als solcher angezeigt, nie automatisch angewendet (P2a, K10 und K9).
                assert!(
                    (800..900).contains(&value),
                    "{file}: {name} = {value}: wahrscheinlicher Fehler muss 800 bis 899 sein"
                );
            } else {
                assert!(
                    value >= 900,
                    "{file}: {name} = {value}: Fehlerkonfidenz unter 900 ohne Hinweis-Präfix"
                );
            }
        }
    }
    assert!(checked >= 12, "Konstanten geprüft: {checked}");
}
