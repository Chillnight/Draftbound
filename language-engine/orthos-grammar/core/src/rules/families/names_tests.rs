// W7-GrammatikEngine package NAMES (stage B): regression tests (synthetic sentences, no passages from the author's text).
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn lexicon() -> CoreLexicon {
    let path = |name: &str| {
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
        std::fs::read(path("german.dict")).unwrap_or_default(),
        std::fs::read(path("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("load dictionary, synthesis and seed rows")
}

fn findings_of(text: &str, rule: &str) -> Vec<(Kind, String, String)> {
    let lex = lexicon();
    let (_seg, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == rule))
        .map(|b| {
            (
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            )
        })
        .collect()
}

fn reports(text: &str, rule: &str, marked: &str, replacement: &str) {
    let found = findings_of(text, rule);
    assert!(
        found
            .iter()
            .any(|(k, m, e)| *k == Kind::Error && m == marked && e == replacement),
        "{text}: {rule} on {marked:?} -> {replacement:?} expected, found {found:?}"
    );
}

fn reports_hint(text: &str, rule: &str, marked: &str, replacement: &str) {
    let found = findings_of(text, rule);
    assert!(
        found
            .iter()
            .any(|(k, m, e)| *k == Kind::Hint && m == marked && e == replacement),
        "{text}: {rule} on {marked:?} -> {replacement:?} expected as a hint, found {found:?}"
    );
}

fn stays_silent(text: &str, rule: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.is_empty(),
        "{text}: {rule} should stay silent, found {found:?}"
    );
}

#[test]
fn institutions_with_three_or_more_words_and_curated_two_word_names() {
    reports(
        "Die technische Universität München hat geforscht.",
        "OG-DE-GROSS-0023",
        "technische",
        "Technische",
    );
    reports(
        "Der deutsche Bundestag hat abgestimmt.",
        "OG-DE-GROSS-0023",
        "deutsche",
        "Deutsche",
    );
    reports(
        "Das auswärtige Amt hat reagiert.",
        "OG-DE-GROSS-0023",
        "auswärtige",
        "Auswärtige",
    );
    // FEHLALARM-RK24N (G41): the closed list of two-word names (p11gross.rs) depends on the meaning (name or generic use): a hint, no error.
    reports_hint(
        "Er sprach mit der deutschen Bahn.",
        "OG-DE-GROSS-0023",
        "deutschen",
        "Deutschen",
    );
    stays_silent(
        "Die Technische Universität München hat geforscht.",
        "OG-DE-GROSS-0023",
    );
    // Indefinite article: a literal reading is possible.
    stays_silent(
        "Er studiert an einer technischen Universität München.",
        "OG-DE-GROSS-0023",
    );
    // Literal reading possible: not on the curated list.
    stays_silent("Das rote Kreuz hat geholfen.", "OG-DE-GROSS-0023");
    stays_silent("Der weiße Ring lag auf dem Tisch.", "OG-DE-GROSS-0023");
}

#[test]
fn epithets_after_personal_names() {
    reports(
        "Das war Karl der große.",
        "OG-DE-GROSS-0024",
        "große",
        "Große",
    );
    reports(
        "Das war Friedrich der zweite.",
        "OG-DE-GROSS-0024",
        "zweite",
        "Zweite",
    );
    reports(
        "Das war Aldrun der kühne, und er lachte.",
        "OG-DE-GROSS-0024",
        "kühne",
        "Kühne",
    );
    reports(
        "Das war der schwarze Prinz.",
        "OG-DE-GROSS-0024",
        "schwarze",
        "Schwarze",
    );
    stays_silent("Das war Karl der Große.", "OG-DE-GROSS-0024");
    stays_silent("Das war Karl, der große Held.", "OG-DE-GROSS-0024");
    stays_silent("Peter der große Bruder von Tom war da.", "OG-DE-GROSS-0024");
    stays_silent("Das Haus der große Park lag still.", "OG-DE-GROSS-0024");
    stays_silent(
        "Die Sache der Preußen die gerechte war, wurde bekannt.",
        "OG-DE-GROSS-0024",
    );
    stays_silent("Das war der alte Fritz von nebenan.", "OG-DE-GROSS-0024");
}
