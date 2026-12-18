// W7-GrammatikEngine GL-P2 (ORTHO-KONTEXT, Präzisionsrunde): Tests je Zweig über die echte CoreLexicon (wie zeichen/tests.rs).
// Prüft je Zweig die Befundart (Fehler oder Hinweis) und die Sicherheitsklasse; Hinweise sind die Zweige mit Erkennungs- oder
// Bedeutungsunsicherheit (Nominalverbindung, Anrede, „tut mir Leid“ ohne „es“/„das“, „wieder“ als Verbzusatz).
use crate::contract::{Certainty, Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie in zeichen/tests.rs: Wörterbuch, Synthese und Seed-/Delta-Zeilen der Familie ZEICHEN.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Ein Befund der Familie ORTHO-KONTEXT: Regel, Befundart, Sicherheitsklasse und markierter Text.
#[derive(Debug)]
#[allow(dead_code)]
struct Bef {
    id: &'static str,
    art: Kind,
    sicher: Certainty,
    marked: String,
}

/// Alle Befunde der Familie ORTHO-KONTEXT für einen Text in der Region de-DE.
fn findings(text: &str) -> Vec<Bef> {
    let lex = lexikon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !id.starts_with("OG-DE-ORTHO-") {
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

/// Die Regel meldet für den Text keinen Befund.
fn none(text: &str, id: &str) {
    let b = findings(text);
    assert!(
        b.iter().all(|x| x.id != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

#[test]
fn satzanfang_kleingeschrieben_ist_sicher() {
    exact_one(
        "Es war spät. gestern hat es geregnet.",
        "OG-DE-ORTHO-0001",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn tageszeit_nomen_after_am_is_certain() {
    exact_one(
        "Ich komme am abend.",
        "OG-DE-ORTHO-0003",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn wochentag_als_adverb_nach_verb_ist_sicher() {
    exact_one(
        "Ich fahre Montags nach Hause.",
        "OG-DE-ORTHO-0003",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn nominalinfinitiv_nach_zum_ist_sicher() {
    exact_one(
        "Ich habe Zeit zum lesen.",
        "OG-DE-ORTHO-0002",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn subjektinfinitiv_mit_das_ist_sicher() {
    exact_one(
        "Das lesen ist schön.",
        "OG-DE-ORTHO-0002",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn nominalverbindung_mit_das_ist_sicher() {
    exact_one(
        "Das Auto fahren kostet Zeit.",
        "OG-DE-ORTHO-0002",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn anrede_mit_kleinem_sie_ist_hinweis() {
    exact_one(
        "Haben sie Ihre Hunde gesehen?",
        "OG-DE-ORTHO-0004",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn verbzusatz_im_nebensatz_is_certain() {
    exact_one(
        "Ich weiß, dass er an kommt.",
        "OG-DE-ORTHO-0005",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn verbzusatz_wieder_im_nebensatz_ist_hinweis() {
    exact_one(
        "Ich weiß, dass er wieder kommt.",
        "OG-DE-ORTHO-0005",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn modalverb_nimmt_kein_verbzusatz_paar_an() {
    none("Ich weiß, dass er fort müsse.", "OG-DE-ORTHO-0005");
}

#[test]
fn verbzusatz_before_infinitiv_after_modal_is_certain() {
    exact_one(
        "Er will zurück fahren.",
        "OG-DE-ORTHO-0006",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn verbzusatz_wieder_vor_infinitiv_ist_hinweis() {
    exact_one(
        "Sie müsste wieder sagen.",
        "OG-DE-ORTHO-0006",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn digit_without_bindestrich_is_certain() {
    exact_one(
        "Er war 30jährig.",
        "OG-DE-ORTHO-0007",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn tut_mir_leid_mit_es_ist_sicher() {
    exact_one(
        "Es tut mir Leid.",
        "OG-DE-ORTHO-0008",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn tut_mir_leid_ohne_es_ist_hinweis() {
    exact_one(
        "Sie tut mir Leid.",
        "OG-DE-ORTHO-0008",
        Kind::Hint,
        Certainty::Likely,
    );
}
