// QG3 (Roman-Quercheck): Tests der Änderungen A1 bis A10, B1, B2, C1, C3 und C5. Alle Sätze sind synthetisch. Jeder Stillfall hat einen harten
// Gegenfall, der weiter gemeldet wird.
use super::silent_support::{assert_only, assert_silent};
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Alle Befunde des Kerns mit Regel, Befundart, markiertem Text und erstem Vorschlag.
fn alle(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let lex = lexikon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            Some((
                id,
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            ))
        })
        .collect()
}

fn reports(text: &str, id: &str, marked: &str, suggestion: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, _, m, v)| *i == id && m == marked && v == suggestion),
        "{text}: {id} auf {marked:?} -> {suggestion:?} erwartet, gefunden {b:?}"
    );
}

fn reports_any(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().any(|(i, _, _, _)| *i == id),
        "{text}: Befund von {id} erwartet, gefunden {b:?}"
    );
}

#[test]
fn qg3_registration_and_versions() {
    for (id, version) in [
        ("OG-DE-GROSS-0012", 3), // F5c: numeral inside an attribute
        ("OG-DE-ORTHO-0055", 4),
        ("OG-DE-ORTHO-0081", 2),
        ("OG-DE-ORTHO-0048", 4),
        ("OG-DE-HINWEIS-0013", 2),
        ("OG-DE-KASUS-0065", 2),
        ("OG-DE-KASUS-0006", 2),
        ("OG-DE-VERB-0040", 8), // F12: no auxiliary reported as „Seit“; F9-DE K1-5: no auxiliary in a seit clause
        ("OG-DE-ZEICHEN-0017", 9), // F11: 9 (wrong closing glyph as a hint); F5b: low mark inside a word; F8b: the inch rule of the speech run
        ("OG-DE-KOMMA-0011", 3),
        ("OG-DE-ORTHO-0093", 1),
        ("OG-DE-KONGRUENZ-0004", 6),
    ] {
        let idx = rule_index(id).unwrap_or_else(|| panic!("{id}: nicht in RULES"));
        assert_eq!(RULES[idx as usize].version, version, "{id}: Version");
    }
    assert_eq!(
        RULES.get(RULES.len() - 2).map(|r| r.id),
        Some("OG-DE-ORTHO-0093"),
        "neue Regel am Tabellenende (vor der QG4-Regel)"
    );
}

/// A1: Ein großgeschriebenes Wort direkt nach dem Zahlwort ist ein Nomen; das Zahlwort ist attributiv.
#[test]
fn qg3_a1_numeral_before_capitalised_word_stays_lower_case() {
    assert_silent("Sie sah eine vier Gigabyte große Datei.", &[]);
    assert_silent("Er trug eine drei Kilo schwere Last.", &[]);
    reports(
        "Sie bekam eine vier in Mathe.",
        "OG-DE-GROSS-0012",
        "vier",
        "Vier",
    );
}

/// A2: Der Bindestrich wird nicht über die Grenze zwischen gebeugtem Adjektiv und Nomen gezogen.
#[test]
fn qg3_a2_hyphen_never_across_adjective_noun_boundary() {
    assert_silent("Das war eine Meter-hohe Hecke.", &[]);
    assert_silent("Die Hand-gemachte Suppe schmeckte.", &[]);
    // Echte Durchkopplung bleibt: Abkürzung plus Nomen.
    reports_any("Er kaufte einen E Mail Server.", "OG-DE-ORTHO-0081");
}

/// A3: Apostroph vor dem Einzelbuchstaben: verkürzter Artikel.
#[test]
fn qg3_a3_apostrophe_before_letter_is_shortened_article() {
    for text in ["\u{2019}N Hund lief vorbei.", "\u{2018}N Kerl stand da."] {
        assert_silent(text, &[]);
    }
    reports_any("Der X Träger war kaputt.", "OG-DE-ORTHO-0081");
}

/// A4: Ein folgendes großgeschriebenes Nicht-Nomen macht das Wort zum Teil eines Namens.
#[test]
fn qg3_a4_multiword_name_is_not_a_verb() {
    assert_silent("Sie Hörte Green Day.", &[]);
    reports_any("Sie Hörte zu.", "OG-DE-ORTHO-0048");
    reports_any("Er Ging nach Hause.", "OG-DE-ORTHO-0048");
}

/// A6: Eine Rede, die selbst als Frage beginnt, darf ein „?“ am Ende haben.
#[test]
fn qg3_a6_question_with_indirect_question_keeps_question_mark() {
    assert_silent(
        "\u{201E}Weißt du, ob er morgen kommt?\u{201C}, fragte sie.",
        &[],
    );
    assert_silent("\u{201E}Kannst du sehen, wohin es geht?\u{201C}", &[]);
    reports_any(
        "\u{201E}Ich weiß nicht, ob er kommt?\u{201C}",
        "OG-DE-HINWEIS-0013",
    );
}

/// A7: „ohne“ mit späterem zu-Infinitiv (auch zusammen mit Partikel) regiert keinen Kasus.
#[test]
fn qg3_a7_ohne_with_zu_infinitive() {
    assert_silent("Er ging, ohne ihnen noch einmal zuzuwinken.", &[]);
    reports_any("Er kam ohne ihnen.", "OG-DE-KASUS-0065");
}

/// A8: Eine temporale Präpositionalgruppe ist eine Angabe.
#[test]
fn qg3_a8_temporal_prepositional_group() {
    assert_silent("Die Räder drehten für einen kurzen Moment durch.", &[]);
    assert_silent("Er schwieg für eine Weile.", &[]);
}

/// A10 und C1: „Dass er da ist hilft.“ ist ein fehlendes Komma, keine falsche Verbform.
#[test]
fn qg3_a10_c1_subordinate_clause_then_main_verb() {
    assert_only("Dass er da ist hilft.", &["OG-DE-KOMMA-0005"], &[]);
    // Harter Gegenfall: ein echter Partizipfehler nach einem Hilfsverb bleibt gemeldet.
    reports_any("Er hat gestern lange wartet.", "OG-DE-VERB-0040");
}

/// B1: Falsch gesetztes Schließzeichen eines deutschen „ bekommt U+201C; das gerade Hochkomma bekommt das deutsche Zeichen.
#[test]
fn qg3_b1_wrong_closer_suggestion() {
    reports(
        "Er sagte \u{201E}Komm mit\".",
        "OG-DE-ZEICHEN-0017",
        "\"",
        "\u{201C}",
    );
    reports(
        "Er sagte \u{201E}Komm mit\u{201D}.",
        "OG-DE-ZEICHEN-0017",
        "\u{201D}",
        "\u{201C}",
    );
    // Gegenfall: ein richtig gesetztes Paar bleibt ohne Befund, ein offener Öffner bleibt gemeldet (ohne Ersatztext).
    // The closing mark is right; what stays is the missing colon after the reporting clause.
    assert_only(
        "Er sagte \u{201E}Komm mit\u{201C}.",
        &["OG-DE-ZEICHEN-0035"],
        &[],
    );
    let offen = alle("Er sagte: \u{201E}Komm mit mir und ging.");
    assert!(
        offen
            .iter()
            .any(|(i, _, _, v)| *i == "OG-DE-ZEICHEN-0017" && v.is_empty()),
        "{offen:?}"
    );
}

/// B1 (Runde 2): Ein gerades Hochkomma, das ein mit U+201A geöffnetes halbes Anführungszeichen schließt, bekommt U+2018.
#[test]
fn qg3_b1_straight_closer_of_half_quote_gets_u2018() {
    reports(
        "Er sagte \u{201A}Komm mit\".",
        "OG-DE-ZEICHEN-0017",
        "\"",
        "\u{2018}",
    );
    assert_silent("Er sagte \u{201A}Komm mit\u{2018}.", &[]);
}

/// A10 (Runde 2): Eine Absatzgrenze ist eine Satzgrenze: das Verdikt ist im Absatz allein und im Fenster nach einem Seitenzahl-Absatz gleich.
#[test]
fn qg3_a10_paragraph_break_is_sentence_boundary() {
    // The missing comma is the one real error; no wrong verb form is reported, alone and after a page-number paragraph.
    for (satz, comma_rule) in [
        ("Dass er da ist hilft.", "OG-DE-KOMMA-0005"),
        ("Wenn er da ist kommt sie.", "DB-DE-COMMA-0005"),
    ] {
        for text in [
            satz.to_string(),
            format!("Seite 16\n\n{satz}"),
            format!("Er ging.\n\nSeite 16\n\n{satz}"),
        ] {
            assert_only(&text, &[comma_rule], &[]);
        }
    }
}

/// B2: „Wehe“ + Nebensatz: der Vorschlag steht nach „Wehe“.
#[test]
fn qg3_b2_wehe_comma_after_wehe() {
    reports(
        "Wehe ich lache ich gehe.",
        "OG-DE-KOMMA-0011",
        "Wehe",
        "Wehe,",
    );
}

/// C3: Starke Adjektivdeklination nach Dativpräposition, auch wenn das Adjektiv ein Verb-Homograph ist.
#[test]
fn qg3_c3_strong_adjective_after_dative_preposition() {
    reports(
        "Er kam mit klaren Kopf nach Hause.",
        "OG-DE-KONGRUENZ-0004",
        "klaren Kopf",
        "klarem Kopf",
    );
    // Harte Gegenfälle: richtige Form, mehrdeutiges Nomen (Herz) und Plural bleiben still.
    for text in [
        "Er kam mit klarem Kopf nach Hause.",
        "Er sprach mit warmen Herzen.",
        "Er kam mit klaren Köpfen nach Hause.",
    ] {
        assert_silent(text, &[]);
    }
}

/// C5: Großgeschriebener Infinitiv in der zu-Infinitivgruppe.
#[test]
fn qg3_c5_capitalised_infinitive_in_zu_group() {
    reports("Hör auf zu Lachen!", "OG-DE-ORTHO-0093", "Lachen", "lachen");
    reports(
        "Er ging, um Einzukaufen.",
        "OG-DE-ORTHO-0093",
        "Einzukaufen",
        "einzukaufen",
    );
    reports(
        "Er versuchte zu Schlafen.",
        "OG-DE-ORTHO-0093",
        "Schlafen",
        "schlafen",
    );
    reports(
        "Er kam ohne zu Lachen.",
        "OG-DE-ORTHO-0093",
        "Lachen",
        "lachen",
    );
    // Harte Gegenfälle: Substantive bleiben still.
    for text in [
        "Er hörte mit dem Lachen auf.",
        "Zum Lachen war es nicht.",
        "Er ging zu Lachen und Pfützen.",
        "Er hörte auf zu lachen.",
        "Er sprach, um zu Ehren seines Gastes ein Lied zu singen.",
    ] {
        assert_silent(text, &[]);
    }
}
