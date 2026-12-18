// W7-GrammatikEngine P9 WORT-LISTEN (RK24-P9-P14-P15-P19-LEITFADEN, Abschnitt P9): Regressionstests für
//   T-007 (OG-DE-KONTEXT-0003 Zweig Fragewort „Wo seit ihr?“; OG-DE-KONTEXT-0004 Satzanfang ohne Verb „Seid gestern.“),
//   D-014 (OG-DE-ORTHO-0027, Version 2: Fehler statt Hinweis, Nomenlesart im Lexikon bleibt still) und
//   D-018 (OG-DE-ORTHO-0090, Adjektiv auf -isch/-sch aus einem Personennamen).
// Jeder Fall ist ein synthetischer Satz. Gezählt werden nur die vier Regel-IDs; Lexikon wie in glp3_tests.rs.
use crate::contract::{Certainty, Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

const IDS: [&str; 4] = [
    "OG-DE-KONTEXT-0003",
    "OG-DE-KONTEXT-0004",
    "OG-DE-ORTHO-0027",
    "OG-DE-ORTHO-0090",
];

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie in glp3_tests.rs (Wörterbuch, Synthese, Seed/Delta).
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

#[derive(Debug)]
struct Bef {
    id: &'static str,
    art: Kind,
    sicher: Certainty,
    marked: String,
    replacement: Vec<String>,
}

/// Befunde der vier P9-Regeln für einen Text (Region de-DE, Epoche modern).
fn findings(text: &str) -> Vec<Bef> {
    let lex = lexikon();
    let (_seg, raw) = crate::check_text_epoche(text, Region::De, &lex, 0, EPOCHE_MODERN);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !IDS.contains(&id) {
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
                replacement: b.replacements.iter().map(|r| r.value.clone()).collect(),
            })
        })
        .collect()
}

fn none(text: &str) {
    let b = findings(text);
    assert!(b.is_empty(), "{text}: kein Befund erwartet, gefunden {b:?}");
}

/// Genau ein Befund der Regel mit Befundart, markiertem Text und erstem Ersatz.
fn exact_one(text: &str, id: &str, art: Kind, markiert: &str, ersatz: &str) -> Bef {
    let b = findings(text);
    assert_eq!(b.len(), 1, "{text}: genau ein Befund, gefunden {b:?}");
    assert_eq!(b[0].id, id, "{text}: Regel");
    assert_eq!(b[0].art, art, "{text}: Befundart");
    assert_eq!(b[0].marked, markiert, "{text}: markierter Text");
    assert_eq!(
        b[0].replacement.first().map(String::as_str),
        Some(ersatz),
        "{text}: erster Ersatz"
    );
    b.into_iter().next().unwrap_or_else(|| unreachable!())
}

// ---------------------------------------------------------------- T-007 (KONTEXT-0003 / 0004)

#[test]
fn t007_fragewort_vor_seit_und_ihr_ist_seid() {
    exact_one(
        "Wo seit ihr?",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        "seit",
        "seid",
    );
    exact_one(
        "Wo seit ihr heute hin?",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        "seit",
        "seid",
    );
    exact_one(
        "„Wann seit ihr hier?“, fragte er.",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        "seit",
        "seid",
    );
}

#[test]
fn t007_fragewort_gegenfaelle_bleiben_still() {
    none("Wo seid ihr jetzt?");
    none("Wo wohnt ihr seit Jahren?");
    none("Wo seid ihr, wenn ihr müde seid?");
    none("Wir wissen, wo ihr seid.");
}

#[test]
fn t007_verbzweit_stays_finding() {
    exact_one(
        "Ihr seit müde.",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        "seit",
        "seid",
    );
    none("Ihr seid müde.");
    none("Seit ihr hier seid, bleibt ihr ruhig.");
}

#[test]
fn t007_satzanfang_seid_with_zeitangabe_without_verb_is_since() {
    let b = exact_one(
        "Seid gestern.",
        "OG-DE-KONTEXT-0004",
        Kind::Error,
        "Seid",
        "Seit",
    );
    assert_eq!(
        b.sicher,
        Certainty::Likely,
        "ohne weiteres Verb wahrscheinlich (850)"
    );
    exact_one(
        "Seid drei Jahren hier.",
        "OG-DE-KONTEXT-0004",
        Kind::Error,
        "Seid",
        "Seit",
    );
}

#[test]
fn t007_imperativ_mit_ausrufezeichen_und_adjektiv_bleibt_still() {
    none("Seid zehn Minuten leise!");
    none("Seid heute nett!");
    none("Seid morgen gesund.");
    none("Seid ihr müde? Seit wann macht ihr das?");
    none("Seit Tagen regnet es.");
}

#[test]
fn t007_middle_im_teilsatz_seid_with_zeitangabe_is_since() {
    let b = exact_one(
        "Ich wohne hier seid drei Jahren.",
        "OG-DE-KONTEXT-0004",
        Kind::Error,
        "seid",
        "seit",
    );
    assert_eq!(b.sicher, Certainty::Certain);
}

#[test]
fn t007_ihr_als_subjekt_macht_seid_richtig() {
    none("Ihr seid zehn Minuten zu spät.");
    none("Wir warten, ihr seid drei Jahre alt.");
}

// ---------------------------------------------------------------- D-014 (OG-DE-ORTHO-0027, Version 2)

#[test]
fn d014_am_und_grossgeschriebener_superlativ_ist_fehler() {
    let b = exact_one(
        "Dieser Weg ist am Steilsten.",
        "OG-DE-ORTHO-0027",
        Kind::Error,
        "Steilsten",
        "steilsten",
    );
    assert_eq!(b.sicher, Certainty::Certain);
    exact_one(
        "Er lief am Schnellsten.",
        "OG-DE-ORTHO-0027",
        Kind::Error,
        "Schnellsten",
        "schnellsten",
    );
    exact_one(
        "Sie tanzte am Häufigsten.",
        "OG-DE-ORTHO-0027",
        Kind::Error,
        "Häufigsten",
        "häufigsten",
    );
    // Adverbiale Verwendung („am Besten wäre …“, RW § 58 (2)): Fehler, auch wenn das Lexikon „Beste“ als substantiviertes Adjektiv führt.
    exact_one(
        "Er kann am Besten reiten.",
        "OG-DE-ORTHO-0027",
        Kind::Error,
        "Besten",
        "besten",
    );
}

#[test]
fn d014_kleingeschrieben_satzanfang_und_nomen_bleiben_still() {
    none("Er lief am schnellsten.");
    none("Am Schnellsten lief er los.");
    none("Man darf nicht am Nötigsten sparen.");
}

// ---------------------------------------------------------------- D-018 (OG-DE-ORTHO-0090)

#[test]
fn d018_namensadjektiv_gross_ohne_apostroph_ist_eher_fehler() {
    let b = exact_one(
        "Die Darwinsche Evolutionstheorie wird im Kurs behandelt.",
        "OG-DE-ORTHO-0090",
        Kind::Error,
        "Darwinsche",
        "darwinsche",
    );
    assert_eq!(b.sicher, Certainty::Likely, "E? (850)");
    assert_eq!(
        b.replacement,
        vec!["darwinsche".to_string(), "Darwin’sche".to_string()],
        "beide zulässigen Vorschläge"
    );
    let g = exact_one(
        "Im Regal standen die Goethischen Werke in Leder.",
        "OG-DE-ORTHO-0090",
        Kind::Error,
        "Goethischen",
        "goethischen",
    );
    assert_eq!(
        g.replacement.get(1).map(String::as_str),
        Some("Goethe’schen")
    );
    exact_one(
        "Die Barden von Silberquell sangen die Homerischen Epen.",
        "OG-DE-ORTHO-0090",
        Kind::Error,
        "Homerischen",
        "homerischen",
    );
    exact_one(
        "Wir laden Sie zu einem Abend mit Mozartschen Klavierwerken ein.",
        "OG-DE-ORTHO-0090",
        Kind::Error,
        "Mozartschen",
        "mozartschen",
    );
    exact_one(
        "„Das ist die Bernoullische Gleichung“, sagte er.",
        "OG-DE-ORTHO-0090",
        Kind::Error,
        "Bernoullische",
        "bernoullische",
    );
}

#[test]
fn d018_apostroph_klein_duden_und_fremde_suffixe_bleiben_still() {
    none("Das Kaldor’sche Gesetz gilt in Hohenmark.");
    none("Die Darwin’sche Evolutionstheorie wird behandelt.");
    none("Die goetheschen Dramen werden im Kurs gelesen.");
    none("Das kopernikanische Weltsystem veränderte den Blick auf den Himmel.");
    none("Die darwinistische Evolutionstheorie wird kritisiert.");
    none("In der Kneipe gab es tschechisches Bier.");
    none("Der Fall wirkte seltsam kafkaesk.");
}

#[test]
fn d018_komposita_und_namen_ohne_adjektivsuffix_bleiben_still() {
    none("Die Schillerstraße ist lang.");
    none("Die Goethe-Gesellschaft tagt im Mai.");
    none("Der Goethe ist schwer zu lesen.");
}
