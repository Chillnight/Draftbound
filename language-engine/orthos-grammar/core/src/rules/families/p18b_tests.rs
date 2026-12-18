// Paket 18 Teil B: Tests der Regeln OG-DE-KOMMA-0040 bis 0045, OG-DE-KONTEXT-0047, -0048, OG-DE-ORTHO-0053, -0054, OG-DE-GROSS-0001, -0002 und OG-DE-ZEICHEN-0039.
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

/// Alle Befunde des Kerns mit Regel, Befundart, markiertem Text und erstem Vorschlag (UTF-8-sicher).
fn alle(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let lex = lexikon();
    // Wie der Orthos-Modus: die D1-Regeln DB-DE-COMMA-0001 bis 0006 sind aus (sonst belegen sie die Einfügestelle).
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, maske);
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

fn is_silent(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, _, _, _)| *i != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

#[test]
fn p18b_komma_0040_subjunktion_without_verbletzt() {
    // Lernerwortstellung nach "weil" (Verb nicht am Ende) ist trotzdem ein Nebensatz.
    reports(
        "Ich bleibe heute zu Hause weil ich habe Husten.",
        "OG-DE-KOMMA-0040",
        "Hause",
        "Hause,",
    );
    reports(
        "Ich weiß dass du sehr wenig Zeit hast und ich bin dankbar.",
        "OG-DE-KOMMA-0040",
        "weiß",
        "weiß,",
    );
    // Fokuswort, Koordination, feste Fügung, Komma vorhanden, "dass" ohne Satz (verwechseltes "das").
    for s in [
        "Ich bleibe nur weil er kommt.",
        "Er kam und weil es regnete blieb er.",
        "Das ist egal ob es regnet.",
        "Ich habe dass gestern gesehen.",
        "Ich bleibe, weil es regnet.",
        "Weil es regnet bleibe ich hier, aber nicht lange.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0040");
    }
    is_silent(
        "Er wollte die Sache sobald als möglich erledigen.",
        "OG-DE-KOMMA-0040",
    );
}

#[test]
fn p18b_komma_0041_bis_waehrend_seit_wo() {
    reports(
        "Sie schläft in Berlin während er arbeitet.",
        "OG-DE-KOMMA-0041",
        "Berlin",
        "Berlin,",
    );
    reports(
        "Wir warten bis sie fertig ist.",
        "OG-DE-KOMMA-0041",
        "warten",
        "warten,",
    );
    reports(
        "Das ist die Stadt wo ich wohne.",
        "OG-DE-KOMMA-0041",
        "Stadt",
        "Stadt,",
    );
    for s in [
        "Ich bleibe bis Montag.",
        "Während des Films schlief er ein.",
        "Er arbeitet von Montag bis Freitag.",
        "Er schläft während der Arbeit.",
        "Er ist größer als sein Bruder.",
        "Wo wohnst du?",
    ] {
        is_silent(s, "OG-DE-KOMMA-0041");
    }
    // "wie" mit Nebensatz ist ein Hinweis, kein Fehler.
    let b = alle("Schreib mir so schnell wie du kannst.");
    assert!(
        b.iter()
            .any(|(i, k, _, _)| *i == "OG-DE-KOMMA-0041" && *k == Kind::Hint),
        "{b:?}"
    );
}

#[test]
fn p18b_komma_0042_infinitivgruppe() {
    reports(
        "Er arbeitet viel um Geld zu verdienen.",
        "OG-DE-KOMMA-0042",
        "viel",
        "viel,",
    );
    reports(
        "Sie lief vorbei ohne mich zu grüßen.",
        "OG-DE-KOMMA-0042",
        "vorbei",
        "vorbei,",
    );
    reports(
        "Ich bin hier um Deutsch zu lernen.",
        "OG-DE-KOMMA-0042",
        "hier",
        "hier,",
    );
    for s in [
        "Wir kommen um acht Uhr.",
        "Er bat sie um Hilfe.",
        "Hieb um Hieb fiel der Baum.",
        "Ich habe vor zu gehen.",
        "Er fängt an zu arbeiten.",
        "Sie gewann um Haaresbreite.",
        "Er ist um 5 Uhr zu Hause.",
        "Ich gehe in die Stadt, um Brot zu kaufen.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0042");
    }
}

#[test]
fn p18b_komma_0043_aber_sondern_doch() {
    reports(
        "Das Essen war teuer aber gut.",
        "OG-DE-KOMMA-0043",
        "teuer",
        "teuer,",
    );
    reports(
        "Ich komme gern aber spät.",
        "OG-DE-KOMMA-0043",
        "gern",
        "gern,",
    );
    reports(
        "Er ist nicht dumm sondern faul.",
        "OG-DE-KOMMA-0043",
        "dumm",
        "dumm,",
    );
    reports(
        "Ich wollte kommen doch es regnete.",
        "OG-DE-KOMMA-0043",
        "kommen",
        "kommen,",
    );
    for s in [
        "Das ist aber schön.",
        "Er hat das Buch aber nie gelesen.",
        "Das ist doch klar.",
        "Komm doch mal vorbei.",
        "Du bist aber nett.",
        "Der Weise, der das Rechte vom Falschen zu sondern pflegt, lächelte.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0043");
    }
}

#[test]
fn p18b_komma_0044_asyndetischer_nebensatz() {
    reports(
        "Ich hoffe du gehts ganz gut.",
        "OG-DE-KOMMA-0044",
        "hoffe",
        "hoffe,",
    );
    reports(
        "Ich denke du kanst verreisen.",
        "OG-DE-KOMMA-0044",
        "denke",
        "denke,",
    );
    for s in [
        "Ich glaube ihn nicht.",
        "Ich sage du zu ihm.",
        "Ich hoffe auf dich.",
        "Findet man das nicht seltsam?",
        "Ich hoffe, du kommst.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0044");
    }
}

#[test]
fn p18b_komma_0045_anrede_in_derselben_zeile() {
    reports(
        "Liebe Anna wie geht es dir?",
        "OG-DE-KOMMA-0045",
        "Anna",
        "Anna,",
    );
    reports(
        "Sehr geehrter Herr Schmidt Ihre Nachricht erreichte mich.",
        "OG-DE-KOMMA-0045",
        "Schmidt",
        "Schmidt,",
    );
    reports(
        "Liebe Mama wann kommst du nach Hause?",
        "OG-DE-KOMMA-0045",
        "Mama",
        "Mama,",
    );
    for s in [
        "Liebe Anna kommt morgen.",
        "Hallo Welt.",
        "Liebe Anna, wie geht es dir?",
        "Hallo zusammen.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0045");
    }
}

#[test]
fn p18b_kontext_0047_das_instead_that() {
    reports(
        "Max hat mir gesagt, das er eine Katze haben möchte.",
        "OG-DE-KONTEXT-0047",
        "das",
        "dass",
    );
    for s in [
        "Ich habe ein Buch gelesen, das er geschrieben hat.",
        "Er hat etwas gesagt, das ich nicht verstehe.",
        "Das Haus, das er kaufte, ist alt.",
        "Ich sehe, das Kind schläft.",
        "Das ist etwas, das ich nicht kenne.",
    ] {
        is_silent(s, "OG-DE-KONTEXT-0047");
    }
}

#[test]
fn p18b_kontext_0048_seid_wider() {
    reports(
        "Er ist seid gestern krank.",
        "OG-DE-KONTEXT-0048",
        "seid",
        "seit",
    );
    reports(
        "Seid wann bist du hier?",
        "OG-DE-KONTEXT-0048",
        "Seid",
        "Seit",
    );
    reports(
        "Sie kommt wider nach Hause.",
        "OG-DE-KONTEXT-0048",
        "wider",
        "wieder",
    );
    reports(
        "Er kam wieder Willen zurück.",
        "OG-DE-KONTEXT-0048",
        "wieder",
        "wider",
    );
    for s in [
        "Ihr seid meine Freunde.",
        "Er handelte wider besseres Wissen.",
        "Wider Erwarten kam er.",
        "Er kämpft wider den Strom.",
        "Seit gestern regnet es.",
    ] {
        is_silent(s, "OG-DE-KONTEXT-0048");
    }
}

#[test]
fn p18b_ortho_0053_0054_gross_zeichen() {
    reports(
        "Sie sprechen mit einander.",
        "OG-DE-ORTHO-0053",
        "mit einander",
        "miteinander",
    );
    reports(
        "Ich war zwei mal dort.",
        "OG-DE-ORTHO-0053",
        "zwei mal",
        "zweimal",
    );
    reports(
        "Sie hat das Fenster zu gemacht.",
        "OG-DE-ORTHO-0054",
        "zu gemacht",
        "zugemacht",
    );
    reports(
        "Ich will früh auf stehen.",
        "OG-DE-ORTHO-0054",
        "auf stehen",
        "aufstehen",
    );
    is_silent("Ich fange an zu arbeiten.", "OG-DE-ORTHO-0054");
    is_silent("Ich habe vor zu gehen.", "OG-DE-ORTHO-0054");
    // Schreibung vor 1996 (mindestens zwei verschiedene Altformen und drei Vorkommen) und Varianten bleiben still; "wieviel" ist nur ein Hinweis.
    is_silent(
        "Ich wußte, daß sie an einander gereiht lagen und daß er mußte.",
        "OG-DE-ORTHO-0053",
    );
    is_silent(
        "Sie sprechen miteinander und kamen zweimal.",
        "OG-DE-ORTHO-0053",
    );
    let b = alle("Wieviel kostet das?");
    assert!(
        b.iter()
            .any(|(i, k, _, _)| *i == "OG-DE-ORTHO-0053" && *k == Kind::Hint),
        "{b:?}"
    );
    reports(
        "Ich wünsche dir das beste.",
        "OG-DE-GROSS-0001",
        "beste",
        "Beste",
    );
    is_silent("Welches Auto? Das beste.", "OG-DE-GROSS-0001");
    reports("ich komme morgen.", "OG-DE-GROSS-0002", "ich", "Ich");
    reports(
        "„ich komme später“, sagte er.",
        "OG-DE-GROSS-0002",
        "ich",
        "Ich",
    );
    is_silent("Ich komme morgen.", "OG-DE-GROSS-0002");
    reports(
        "Sie fragte: „Kommst du mit“?",
        "OG-DE-ZEICHEN-0039",
        "“?",
        "?“",
    );
    is_silent("Kennst du „Faust“?", "OG-DE-ZEICHEN-0039");
    is_silent("Sie fragte: „Kommst du mit?“", "OG-DE-ZEICHEN-0039");
}

#[test]
fn p18b_regeltabelle_und_versionen() {
    let new = [
        "OG-DE-KOMMA-0040",
        "OG-DE-KOMMA-0041",
        "OG-DE-KOMMA-0042",
        "OG-DE-KOMMA-0043",
        "OG-DE-KOMMA-0044",
        "OG-DE-KOMMA-0045",
        "OG-DE-KONTEXT-0047",
        "OG-DE-KONTEXT-0048",
        "OG-DE-ORTHO-0053",
        "OG-DE-ORTHO-0054",
        "OG-DE-GROSS-0001",
        "OG-DE-GROSS-0002",
        "OG-DE-ZEICHEN-0039",
    ];
    let mut indices: Vec<u16> = new
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(
        indices,
        (303..316).collect::<Vec<u16>>(),
        "append-only: die dreizehn Teil-B-Regeln stehen lückenlos hinter KASUS-0027 (Index 302)"
    );
    for id in new {
        // KOMMA-0045 ist seit Paket 19 Teil B Version 2 (Anrede mit großgeschriebenem „Ich“).
        // RK24 P7: KOMMA-0042 ist Version 2 (Nomen mit Infinitivergänzung vor „zu“: „um“ ist Präposition).
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            // FEHLALARM-RK24N: GROSS-0002 is version 2 (same exemption as ORTHO-0001: chat line, consistent lower case).
            // F12: KOMMA-0040 (unreal comparison) and KOMMA-0043 (adverb of the sentence, attributive pair) are version 2.
            if id == "OG-DE-KOMMA-0045"
                || id == "OG-DE-KOMMA-0040"
                || id == "OG-DE-KOMMA-0043"
                || id == "OG-DE-KOMMA-0042"
                || id == "OG-DE-KONTEXT-0048"
                || id == "OG-DE-GROSS-0002"
            {
                2
            } else {
                1
            },
            "{id}"
        ); // RK24-P20: KONTEXT-0048 Version 2 (wider vor Verb: Hinweis)
    }
    assert!(RULES.len() >= 340); // (Paket 19 Teil B: 18 weitere Regeln) // Teil B (13 Regeln, 303 bis 315) und Teil A (6 Regeln, 316 bis 321) hinter KASUS-0027 (Index 302)
}
