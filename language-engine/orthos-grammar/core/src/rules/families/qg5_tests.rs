// QG5: tests of the general mechanisms M1 (quotation marks by position), M2 (related spans for follow-up findings) and M3 (forefield ellipsis).
// All sentences are synthetic. Every silent case has a hard counter-case that is still reported.
use super::silent_support::{assert_only, assert_silent};
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relative: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relative)
}

fn lexicon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("dictionary readable");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("synthesis readable");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("seed/delta rows readable");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("load lexicon")
}

type Found = (&'static str, Kind, String, String, Vec<String>);

/// The evidence entries (key, value) of every finding of one rule.
fn evidence_of(text: &str, id: &str) -> Vec<Vec<(String, String)>> {
    let lex = lexicon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == id))
        .map(|b| b.evidence.clone())
        .collect()
}

/// All kernel findings: rule, kind, marked text, first suggestion and the marked text of the related spans.
fn all(text: &str) -> Vec<Found> {
    let lex = lexicon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            let cut = |s: u32, e: u32| text.get(s as usize..e as usize).unwrap_or("?").to_string();
            Some((
                id,
                b.kind,
                cut(b.start, b.end),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
                b.related.iter().map(|(s, e)| cut(*s, *e)).collect(),
            ))
        })
        .collect()
}

fn count(text: &str, id: &str) -> usize {
    all(text).iter().filter(|f| f.0 == id).count()
}

fn reports(text: &str, id: &str) {
    assert!(
        count(text, id) > 0,
        "{text}: expected {id}: {:?}",
        all(text)
    );
}

#[test]
fn qg5_registration_and_versions() {
    for (id, version) in [
        ("OG-DE-ZEICHEN-0011", 2),
        ("OG-DE-ZEICHEN-0017", 9), // F11: 9 (wrong closing glyph as a hint); F5b: low mark inside a word; F8b: the inch rule of the speech run
        ("OG-DE-KOMMA-0010", 4),
        ("OG-DE-KOMMA-0018", 4), // F14-K: the hint of case B only where the part ends
        ("OG-DE-HINWEIS-0007", 2),
        ("OG-DE-KOMMA-0070", 3),
    ] {
        let idx = rule_index(id).unwrap_or_else(|| panic!("{id}: not in RULES"));
        assert_eq!(RULES[idx as usize].version, version, "{id}: version");
    }
    // the table stays append-only: no rule was added
    assert_eq!(RULES.last().map(|r| r.id), Some("OG-DE-KOMMA-0097"));
}

#[test]
fn qg5_m1_a_wrong_closing_mark_closes_the_outer_quotation() {
    // U+201D and U+0022 behind a German opening mark are reported by ZEICHEN-0017; a new speech in the same sentence is no nesting
    // besides the wrong closing mark only what is really wrong too: the straight mark as an option, the comma inside the quotation
    for (text, also) in [
        ("„Ja”, sagte sie, „und nein.“", &[][..]),
        ("„Ja\", sagte sie, „und nein.“", &["OG-DE-ZEICHEN-0030"][..]),
        (
            "„Er kam,” sagte sie, „und ging.“",
            &["OG-DE-KOMMA-0013"][..],
        ),
        (
            "Sie sagte „Ja\" und „Nein“ zugleich.",
            &["OG-DE-ZEICHEN-0030"][..],
        ),
    ] {
        let expected = [&["OG-DE-ZEICHEN-0017"][..], also].concat();
        assert_only(text, &expected, &[]);
    }
    assert_silent("„Ja“, sagte sie, „und nein.“", &[]);
    assert_silent("„Wer?“ „Der Nachbar.“", &[]);
    assert_silent("„Er sagte: ‚Komm‘“", &[]);
}

#[test]
fn qg5_m1_real_nesting_stays_reported() {
    for text in [
        "„Er sagte: „Komm““",
        "„Er sagte: „Komm”“",
        "„Er sagte: „Komm\"“",
        "„Er sagte: \"Komm\" und „ging“ weg.“",
    ] {
        assert!(
            count(text, "OG-DE-ZEICHEN-0011") >= 1,
            "{text}: {:?}",
            all(text)
        );
    }
    // an English pair in an English paragraph is still not checked; since F5c (OG-DE-ZEICHEN-0023 version 2) the space before
    // the second opening mark is no longer read as a space inside a quotation
    assert_silent("“He said so.” “And then?”", &[]);
}

#[test]
fn qg5_m1_position_gives_the_suggestion() {
    let first = |text: &str| {
        all(text)
            .into_iter()
            .find(|f| f.0 == "OG-DE-ZEICHEN-0017")
            .map(|f| f.3)
    };
    // a straight mark in closing position without an open mark is a closer: U+201C, not an opener
    assert_eq!(
        first("Er sagte: Komm\" und ging.").as_deref(),
        Some("\u{201C}")
    );
    assert_eq!(
        first("Er sagte, er komme\". Dann ging er.").as_deref(),
        Some("\u{201C}")
    );
    // in opening position it stays an opener: U+201E
    assert_eq!(
        first("Er sagte \"Komm und ging.").as_deref(),
        Some("\u{201E}")
    );
    // a correct straight pair stays silent
    assert_eq!(first("Das ist \"gut\" oder nicht."), None);
}

#[test]
fn qg5_m2_related_spans_carry_the_deciding_word() {
    let f = all("Anna komm her!");
    let hit = f.iter().find(|x| x.0 == "OG-DE-KOMMA-0010").expect("0010");
    assert_eq!(hit.4, vec!["komm".to_string()]);
    // KOMMA-0018 hint: the words of the comparison part that can hide a verb (capitalised in the middle of the sentence)
    let f = all("Sie lief schneller, als Fuhr er zuvor.");
    let hit = f.iter().find(|x| x.0 == "OG-DE-KOMMA-0018").expect("0018");
    assert!(hit.4.contains(&"Fuhr".to_string()), "{hit:?}");
    // a comparison part without a verb: the capitalised words are listed, nothing hides a finite reading elsewhere
    let f = all("Er lief schneller, als Hund und Katze.");
    let hit = f.iter().find(|x| x.0 == "OG-DE-KOMMA-0018").expect("0018");
    assert_eq!(hit.4, vec!["Hund".to_string(), "Katze".to_string()]);
}

#[test]
fn qg5_m3_forefield_ellipsis_is_no_question() {
    for text in [
        "Er suchte das Buch. Hatte er oft.",
        "Er suchte das Buch. Hat man hier.",
        "Er suchte das Buch. Hatte der Mann oft.",
        "Er schwieg. „Hatte er oft.“ Er nickte.",
        "Er schwieg. Hatte sie oft. Dann ging er.",
        "Er nickte. Hatte man nie.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg5_m3_questions_and_full_sentences_stay_reported() {
    for text in [
        // real questions with a full stop (2nd person address)
        "„Kommst du morgen.“ Er nickte.",
        "„Hast du das Paket.“ Er nickte.",
        "Er schwieg. „Kommst du morgen.“ Er nickte.",
        "Haben Sie bereits ein Abo bei uns. Dann loggen Sie sich hier ein.",
        // object present: complete sentence
        "Er suchte das Buch. Hatte er das Buch.",
        "Sie sah ihn an. Hat er das Paket gefunden.",
        // no antecedent: question before, other paragraph, or the first sentence of the text
        "Wer kam? Hatte er oft.",
        "Er ging.\n\nHatte er oft.",
        "Hatte er oft.",
    ] {
        reports(text, "OG-DE-KOMMA-0070");
    }
}

#[test]
fn qg5_r1_1_only_findings_that_state_the_dependency_carry_the_reading_key() {
    let has_key = |text: &str, id: &str| {
        let all = evidence_of(text, id);
        assert!(!all.is_empty(), "{text}: no {id}");
        all.iter()
            .all(|e| e.iter().any(|(k, v)| k == "reading" && v == "related"))
    };
    assert!(has_key("Anna komm her!", "OG-DE-KOMMA-0010"));
    assert!(has_key(
        "Sie lief schneller, als Fuhr er zuvor.",
        "OG-DE-KOMMA-0018"
    ));
    // KOMMA-0001/-0002 use related for the partner of the comma pair: no dependency on a reading, no key
    for (text, id) in [
        ("Das haus das ich kaufte ist alt.", "OG-DE-KOMMA-0002"),
        ("Das haus das ich kaufte ist alt.", "OG-DE-KOMMA-0001"),
    ] {
        for e in evidence_of(text, id) {
            assert!(e.iter().all(|(k, _)| k != "reading"), "{text} {id}: {e:?}");
        }
    }
    // no related word, no key (the dependency would point nowhere)
    for e in evidence_of("Er lief schneller, als sie dachte.", "OG-DE-KOMMA-0018") {
        assert!(e.iter().all(|(k, _)| k != "reading"), "{e:?}");
    }
}

#[test]
fn qg5_r1_5_a_listed_phraseme_is_no_coordinate_adjective_pair() {
    // the fixed chain in any inflected form
    for text in [
        "Er arbeitete den lieben langen Tag.",
        "Der liebe lange Tag verging nur langsam.",
        "Sie wartete an dem lieben langen Tag.",
    ] {
        assert_silent(text, &[]);
    }
    // the same classes in other chains stay reported (hard counter-cases)
    for text in [
        "Sie hatte einen langen breiten Weg.",
        "Es war ein schönes langes Wochenende.",
        "Sie hatte einen lieben guten Freund.",
        "Er arbeitete den lieben langen Winter.",
        "Er trug einen roten blauen Mantel.",
    ] {
        reports(text, "OG-DE-HINWEIS-0007");
    }
    // every table entry carries a source
    for p in super::hinweis_phraseme::ADJECTIVE_CHAIN_PHRASEMES {
        assert!(p.source.starts_with("https://"), "{}", p.first);
        assert!(!p.first.is_empty() && !p.second.is_empty() && !p.noun.is_empty());
    }
}
