// QG2 (Roman-Quercheck): Tests der Änderungen an OG-DE-GROSS-0015 (Absatzgrenze, Adjektivreihe), OG-DE-ORTHO-0060, OG-DE-ZEICHEN-0017
// und -0049 (Apostroph statt U+201A), OG-DE-KOMMA-0024 und -0046 (Schaltsatz), OG-DE-KASUS-0005 (Maßakkusativ), OG-DE-KOMMA-0070
// (Verneinung) und OG-DE-KONGRUENZ-0025 („gehen“ im Perfekt). Alle Sätze sind synthetisch. Jeder Stillfall hat einen harten Gegenfall.
use super::silent_support::{allow, assert_gap, assert_only, assert_silent};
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
            .any(|(i, k, m, v)| *i == id && *k == Kind::Error && m == marked && v == suggestion),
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
fn qg2_registration_and_versions() {
    for (id, version) in [
        ("OG-DE-GROSS-0015", 5), // F5b: numeral adjectives of § 58 (5)
        ("OG-DE-ORTHO-0060", 2),
        ("OG-DE-ZEICHEN-0017", 9), // F11: 9 (wrong closing glyph as a hint); F8b: 8 (Zollregel des Rede-Laufs); QG3: Version 5 (falsches Schließzeichen, Vorschlag am geraden Hochkomma); QG5: Version 6; F5b: 7
        ("OG-DE-ZEICHEN-0049", 2), // F5b: third form (U+201A inside a word)
        ("OG-DE-KOMMA-0024", 2),
        ("OG-DE-KOMMA-0046", 2),
        ("OG-DE-KASUS-0005", 2),
        ("OG-DE-KOMMA-0070", 3),
        ("OG-DE-KONGRUENZ-0025", 4), // F14-K: a pronoun of a comparison in the Vorfeld
    ] {
        let idx = rule_index(id).unwrap_or_else(|| panic!("{id}: nicht in RULES"));
        assert_eq!(RULES[idx as usize].version, version, "{id}: Version");
    }
    // Die Regeltabelle wird nur ergänzt: die neue Regel steht am Ende.
    // QG3 hängt OG-DE-ORTHO-0093 dahinter an, QG4 OG-DE-KOMMA-0097.
    assert_eq!(
        RULES.get(RULES.len() - 3).map(|r| r.id),
        Some("OG-DE-ZEICHEN-0049"),
        "QG2-Regel am Tabellenende (vor der QG3-Regel)"
    );
}

/// Punkt 1: Live (Absatz allein) und F7 (Fenster mit Absätzen davor) liefern dasselbe, und zwar keine Meldung.
#[test]
fn qg2_gross_0015_alone_and_after_a_paragraph() {
    // „langen“ ist Verb und Adjektiv (rot gegen QG1); der erste Satz hat dieselbe Konstruktion ohne Homograph.
    for paragraph in [
        "mit einem kurzen prüfenden Blick sah sie hin.",
        "mit einem leisen langen Seufzer sah sie hin.",
    ] {
        let window = format!("Der Mann ging.\n\nSeite 16\n\n{paragraph}");
        let window_page_only = format!("Seite 16\n\n{paragraph}");
        for text in [paragraph.to_string(), window, window_page_only] {
            assert_silent(&text, &[]);
        }
    }
    // Gegenfall: ein echtes substantiviertes Adjektiv ohne Großschreibung bleibt gemeldet, allein und im Fenster.
    reports(
        "Er mochte das schöne.",
        "OG-DE-GROSS-0015",
        "schöne",
        "Schöne",
    );
    reports(
        "Der Mann ging.\n\nSeite 16\n\nEr mochte das schöne.",
        "OG-DE-GROSS-0015",
        "schöne",
        "Schöne",
    );
}

/// Punkt 1: Das bisher vom vorigen Absatz abhängige Verdikt hängt nicht mehr vom Kontext davor ab.
#[test]
fn qg2_gross_0015_paragraph_boundary_is_hard() {
    let alone = alle("Er mochte das schöne.");
    let after_paragraph = alle("Der Mann ging.\n\nEr mochte das schöne.");
    let hit = |v: &[(&str, Kind, String, String)]| {
        v.iter()
            .filter(|(i, _, _, _)| *i == "OG-DE-GROSS-0015")
            .count()
    };
    assert_eq!(hit(&alone), 1);
    assert_eq!(
        hit(&after_paragraph),
        1,
        "gleiches Verdikt nach einem Absatz mit Nomen"
    );
    // Innerhalb eines Absatzes bleibt das Bezugsnomen des vorigen Satzes eine Ellipse.
    assert_silent("Der Mann ging. Er mochte das schöne.", &[]);
}

/// Punkt 2: U+201A als Apostroph.
#[test]
fn qg2_zeichen_0049_apostrophe_for_u201a() {
    reports(
        "Hast du \u{201A}ne Bohrmaschine?",
        "OG-DE-ZEICHEN-0049",
        "\u{201A}ne",
        "\u{2019}ne",
    );
    reports(
        "Gib mir \u{201A}n Bier.",
        "OG-DE-ZEICHEN-0049",
        "\u{201A}n",
        "\u{2019}n",
    );
    reports(
        "Wollt ihr \u{201A}s haben?",
        "OG-DE-ZEICHEN-0049",
        "\u{201A}s",
        "\u{2019}s",
    );
    // The wrong apostrophe is the one real error of each sentence: no open quotation mark is reported besides it.
    for text in [
        "Hast du \u{201A}ne Bohrmaschine?",
        "Gib mir \u{201A}n Bier.",
    ] {
        assert_only(text, &["OG-DE-ZEICHEN-0049"], &[]);
    }
}

/// Punkt 2, harte Gegenfälle: echte halbe Anführungszeichen bleiben unberührt, ein offener Öffner bleibt ein Befund.
#[test]
fn qg2_zeichen_0049_real_single_quotes_stay() {
    // Echtes Zitat im Zitat: kein Apostroph, auch wenn ein Klitikon folgt.
    assert_silent("\u{201E}Er sagte: \u{201A}Komm.\u{2018}\u{201C}", &[]);
    // Detection gap: the inner mark stands for an apostrophe (the real error, OG-DE-ZEICHEN-0049), but it cannot be told apart
    // from an opening mark. ZEICHEN-0017 is reported instead, for the wrong reason; that finding is known, not expected.
    assert_gap(
        "Er sagte: \u{201A}Gib mir \u{201A}n Bier.\u{2018}",
        &[allow(
            "OG-DE-ZEICHEN-0017",
            "entwurf",
            "reported for the wrong reason: the inner mark is read as an opening quotation mark",
        )],
        "entwurf",
        "the wrong apostrophe (OG-DE-ZEICHEN-0049) is missed inside single quotation marks",
    );
    // Kein Klitikon: ein offenes halbes Anführungszeichen bleibt ein Befund von ZEICHEN-0017.
    assert_only(
        "Er sagte: \u{201A}Komm mit mir und ging.",
        &["OG-DE-ZEICHEN-0017"],
        &[],
    );
}

/// Punkt 3: Ein Schaltsatz mit Komma auf beiden Seiten ist richtig; ein fehlendes zweites Komma meldet nur die Komma-Regel.
#[test]
fn qg2_schaltsatz_is_silent() {
    for text in [
        "Hier, denke ich, ist es schön.",
        "Hier, finde ich, ist es schön.",
        "Im Zimmer, meine ich, war es dunkel.",
        "Im Zimmer, sagt sie, war es dunkel.",
    ] {
        assert_silent(text, &[]);
    }
    // Harte Gegenfälle: ein echtes Komma vor dem Verb des Satzes bleibt gemeldet.
    reports_any("Leider, ist er krank.", "OG-DE-KOMMA-0024");
    reports_any("Im Sommer, fahren wir ans Meer.", "OG-DE-KOMMA-0046");
}

/// Rework F2: Der Schaltsatz verlangt das schließende Komma nach dem Pronomen („, meine ich,“). Ohne zweites Komma bleibt das
/// Komma vor dem Verb ein Befund, auch bei einem Verb des Meinens oder Wissens mit Subjektpronomen.
#[test]
fn qg2_schaltsatz_needs_the_closing_comma() {
    reports_any("Gestern, wusste er alles.", "OG-DE-KOMMA-0024");
    reports_any("Heute, finden wir schön.", "OG-DE-KOMMA-0046");
    reports_any("Im Zimmer, meine ich war es dunkel.", "OG-DE-KOMMA-0046");
    // Mit beiden Kommas bleiben dieselben Verben still.
    assert_silent("Gestern, wusste er, alles.", &[]);
    assert_silent("Heute, finden wir, schön.", &[]);
}

/// Rework F3: Jedes Klitikon eines Satzes wird einzeln beurteilt; ein U+201A mit schließendem Zeichen später im Satz ist ein
/// echtes Paar und kein Apostroph.
#[test]
fn qg2_zeichen_0049_every_clitic_and_quote_pairs() {
    let text = "Gib mir \u{201A}nen Kaffee, \u{201A}ne Zeitung und \u{201A}s Geld.";
    let hits = alle(text)
        .into_iter()
        .filter(|(i, _, _, _)| *i == "OG-DE-ZEICHEN-0049")
        .collect::<Vec<_>>();
    assert_eq!(hits.len(), 3, "{text}: {hits:?}");
    assert_eq!(
        hits.iter().map(|h| h.3.as_str()).collect::<Vec<_>>(),
        ["\u{2019}nen", "\u{2019}ne", "\u{2019}s"]
    );
    assert_only(text, &["OG-DE-ZEICHEN-0049"], &[]);
    // Ein typisches Paar mit Klitikon am Anfang: kein Apostroph, keine Ersetzung.
    for pair in [
        "Er sagte: \u{201A}s ist gut\u{2018}.",
        "Er sagte: \u{201A}ne Tasse, bitte\u{2018}.",
    ] {
        assert_silent(pair, &[]);
    }
    // U+2019 is no closing mark for U+201A: no apostrophe case, the wrong closing mark stays reported.
    assert_only(
        "Er sagte: \u{201A}s ist gut\u{2019}.",
        &["OG-DE-ZEICHEN-0017"],
        &[],
    );
}

/// Rework F6: Gleichrangigkeit nach der Begleiterklasse (nur bestimmt oder possessiv plus unbestimmt ist still).
#[test]
fn qg2_komma_0037_adjunct_group_only_definite_or_possessive_then_indefinite() {
    for text in [
        "Sie hob das Kinn, die Stimme eine Herausforderung.",
        "Er lachte leise, seine Stimme ein Raspeln.",
        "Er stand am Fenster, der Rücken eine gerade Linie.",
    ] {
        assert_silent(text, &[]);
    }
    // Unbestimmt plus bestimmt ist keine Zusatzgruppe: weiter gemeldet.
    reports(
        "Auf dem Tisch lagen Hemden, eine Feder die Schere.",
        "OG-DE-KOMMA-0037",
        "Feder",
        "Feder,",
    );
    reports_any(
        "Auf dem Tisch lagen Hemden, die Tasse die Vase.",
        "OG-DE-KOMMA-0037",
    );
    reports_any(
        "Sie kaufte einen Apfel, eine Birne eine Kirsche.",
        "OG-DE-KOMMA-0037",
    );
}

/// Punkt 5: adverbialer Akkusativ des Maßes.
#[test]
fn qg2_kasus_0005_measure_accusative() {
    for text in [
        "Sie wich einen Schritt zurück.",
        "Sie wich einen Meter zurück.",
        "Sie wich zwei Schritte zurück.",
    ] {
        assert_silent(text, &[]);
    }
    // Harter Gegenfall: ein echtes Objekt im Akkusativ bei einem Dativverb bleibt gemeldet.
    reports_any("Sie wich den Mann.", "OG-DE-KASUS-0005");
    reports_any("Er half den Mann.", "OG-DE-KASUS-0001");
}

/// Punkt 7: Verneinung in Verberststellung ohne Fragezeichen ist keine Frage.
#[test]
fn qg2_komma_0070_negation_is_statement() {
    assert_silent("Kann man nicht meckern.", &[]);
    // Harte Gegenfälle: die echte Frage mit Punkt bleibt dort gemeldet, wo die Regel sie heute findet.
    reports_any("Kann man hier rauchen.", "OG-DE-KOMMA-0070");
    reports_any("Hast du den Schlüssel gefunden.", "OG-DE-ZEICHEN-0002");
}

/// Punkt 9: „gehen“ im Perfekt mit blankem Infinitiv nach Pronomen in der Inversion.
#[test]
fn qg2_kongruenz_0025_gehen_perfect() {
    for text in [
        "Dann ist er nachsehen gegangen.",
        "Später ist sie einkaufen gegangen.",
        "Dann bin ich einkaufen gegangen.",
        "Da ist er suchen gegangen.",
    ] {
        assert_silent(text, &[]);
    }
    // Harter Gegenfall: eine echte Kongruenzverletzung ohne „gegangen“ bleibt gemeldet.
    reports_any("Dann er gehen.", "OG-DE-KONGRUENZ-0025");
}

/// Rework: U+2018 unmittelbar hinter einem Buchstaben ist ein Apostroph (Vorschlag U+2019 an derselben Stelle), solange kein
/// öffnendes U+201A früher im Satz steht.
#[test]
fn qg2_zeichen_0049_u2018_after_letter_is_apostrophe() {
    reports(
        "Lass\u{2018} das.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    reports(
        "Das ist Jonas\u{2018} Haus.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    reports(
        "Gib\u{2019}s her, sonst hol\u{2018} ich es.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    reports(
        "Es geht\u{2018}s gut.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    // Harte Gegenfälle: echte halbe Anführungszeichen mit Öffner, und die richtige Schreibung.
    for text in [
        "\u{201E}Er sagte: \u{201A}Komm\u{2018} und ging.\u{201C}",
        "\u{201A}Nein\u{2018}, sagte sie.",
        "Lass\u{2019} das.",
        "Er sagte \u{2018}no\u{2019} und ging.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Runde 2: Das schließende Ende eines Schaltsatzes am Satzende ist das Satzende (auch mit schließendem Anführungszeichen).
#[test]
fn qg2_schaltsatz_sentence_final_is_silent() {
    for text in [
        "Das war das Offensichtliche, meine ich.",
        "Das war das Offensichtliche, meine ich!",
        "\u{201E}Das war falsch, glaube ich\u{201C}, sagte sie.",
        "Hier, finde ich.",
    ] {
        assert_silent(text, &[]);
    }
    // Ein Wort nach dem Pronomen schließt nichts: das Komma vor dem Verb bleibt ein Befund.
    reports_any("Gestern, wusste er alles.", "OG-DE-KOMMA-0024");
    reports_any("Heute, finden wir schön.", "OG-DE-KOMMA-0046");
}

/// Runde 2: Ein U+2018 an Öffnerstellung früher im Satz öffnet ebenfalls; ein späteres U+2018 hinter einem Buchstaben ist sein
/// Schließer und kein Apostroph.
#[test]
fn qg2_zeichen_0049_u2018_opener_pairs_with_later_u2018() {
    for text in [
        "Er fragte: \u{2018}Wieder wer\u{2018}?",
        "\u{201E}\u{2018}Man\u{2018}?\u{201C}, fragte sie.",
    ] {
        assert_silent(text, &[]);
    }
    // Bleibt: Apostroph hinter dem Buchstaben ohne Öffner davor.
    reports(
        "Lass\u{2018} das.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    reports(
        "Das ist Jonas\u{2018} Haus.",
        "OG-DE-ZEICHEN-0049",
        "\u{2018}",
        "\u{2019}",
    );
    assert_silent("\u{201A}Nein\u{2018}, sagte sie.", &[]);
}
