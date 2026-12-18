// Paket 19 Teil B: Tests der Regeln OG-DE-ZEICHEN-0040 bis 0045, OG-DE-KOMMA-0046 bis 0049, OG-DE-KONTEXT-0049, OG-DE-ORTHO-0055 bis 0058, OG-DE-GROSS-0003 bis 0005.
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

fn hinweis(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().any(|(i, k, _, _)| *i == id && *k == Kind::Hint),
        "{text}: Hinweis von {id} erwartet, gefunden {b:?}"
    );
    assert!(
        b.iter()
            .all(|(i, k, _, _)| !(*i == id && *k == Kind::Error)),
        "{text}: kein Fehler von {id} erwartet, gefunden {b:?}"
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
fn p19b_zeichen_0040_question_with_point() {
    reports(
        "Willst du mit mir schwimmen.",
        "OG-DE-ZEICHEN-0040",
        ".",
        "?",
    );
    // Bitten in Frageform und W-Fragen (Vorgabe D12b) melden nur einen Hinweis, nie einen Fehler.
    hinweis(
        "Können Sie bitte meine Katze füttern.",
        "OG-DE-ZEICHEN-0040",
    );
    hinweis("Wo lebt ihre Freundin.", "OG-DE-ZEICHEN-0040");
    hinweis("Kannst du mir helfen.", "OG-DE-ZEICHEN-0040");
    // Zeilentext: die Zeile ist ein eigener Teil
    reports(
        "Ich bin zwei Tage nicht zu Hause
Willst du bitte meine Katze füttern.",
        "OG-DE-ZEICHEN-0040",
        ".",
        "?",
    );
    for s in [
        "Gehen Sie bitte weiter.",
        "Wer weiß.",
        "Wie schön ist das.",
        "Das kannst du vergessen.",
        "Wie dem auch sei.",
        "Willst du mit mir schwimmen?",
        "Hast du schon gegessen.",
    ] {
        is_silent(s, "OG-DE-ZEICHEN-0040");
    }
}

#[test]
fn p19b_zeichen_0041_to_0045() {
    reports("Wie geht´s dir?", "OG-DE-ZEICHEN-0041", "´", "’");
    is_silent("Das ist D´Artagnan.", "OG-DE-ZEICHEN-0041");
    is_silent("Wie geht’s dir?", "OG-DE-ZEICHEN-0041");
    reports(
        "Ich habe es (nicht,) gesehen.",
        "OG-DE-ZEICHEN-0042",
        ",",
        "",
    );
    reports("Er kam (leider zu spät.).", "OG-DE-ZEICHEN-0042", ".", "");
    is_silent(
        "Ich komme (am Montag), aber nicht lange.",
        "OG-DE-ZEICHEN-0042",
    );
    reports("Wir treffen uns am 5 Mai.", "OG-DE-ZEICHEN-0043", "5", "5.");
    is_silent("Wir treffen uns am 5. Mai.", "OG-DE-ZEICHEN-0043");
    is_silent("Es waren 12 Mai-Käfer da.", "OG-DE-ZEICHEN-0043");
    reports("Das ist Hans Auto.", "OG-DE-ZEICHEN-0044", "Hans", "Hans’");
    is_silent("Das ist Annas Auto.", "OG-DE-ZEICHEN-0044");
    is_silent("Das ist Hans Müller.", "OG-DE-ZEICHEN-0044");
    reports(
        "Die Strecke verläuft West - Ost.",
        "OG-DE-ZEICHEN-0045",
        "West - Ost",
        "West-Ost",
    );
}

#[test]
fn p19b_komma_0046_to_0049() {
    reports(
        "Nach meinem Geburtstag, habe ich frei.",
        "OG-DE-KOMMA-0046",
        ",",
        "",
    );
    reports(
        "Im Sommer, fahren wir ans Meer.",
        "OG-DE-KOMMA-0046",
        ",",
        "",
    );
    reports("Wir, gehen nach Hause.", "OG-DE-KOMMA-0046", ",", "");
    for s in [
        "Plötzlich, ohne Vorwarnung, stürzte er.",
        "Ganz gerührt von diesem Bekenntnis, wollte er sie küssen.",
        "Ja, ich komme.",
        "Hallo Anna, kommst du?",
        "In der Schule, sagte er, ist es schön.",
    ] {
        is_silent(s, "OG-DE-KOMMA-0046");
    }
    reports(
        "Ich warte auf ihre Antwort, und bin bereit ab Mai nach Deutschland abzureisen.",
        "OG-DE-KOMMA-0047",
        ",",
        "",
    );
    is_silent(
        "Ich muss die Kinder abholen, oder muss ich ins Büro gehen.",
        "OG-DE-KOMMA-0047",
    );
    is_silent(
        "Ich weiß, dass er kommt, und bleibe hier.",
        "OG-DE-KOMMA-0047",
    );
    reports(
        "Berlin den 5. Mai 2020",
        "OG-DE-KOMMA-0048",
        "Berlin",
        "Berlin,",
    );
    is_silent("Berlin, den 5. Mai 2020", "OG-DE-KOMMA-0048");
    reports(
        "Mein Bruder Peter, der Lehrer kommt morgen.",
        "OG-DE-KOMMA-0049",
        "Lehrer",
        "Lehrer,",
    );
    reports(
        "Viele Städte, z. B. Paris sind schön.",
        "OG-DE-KOMMA-0049",
        "Paris",
        "Paris,",
    );
    is_silent(
        "Mein Bruder Peter, der Lehrer, kommt morgen.",
        "OG-DE-KOMMA-0049",
    );
}

#[test]
fn p19b_kontext_ortho_gross() {
    reports(
        "Ich finde schön das er hat ein Haus.",
        "OG-DE-KONTEXT-0049",
        "das",
        "dass",
    );
    // Dieselbe Stelle meldet KONTEXT-0001 schon (Verb am Ende): kein zweiter Befund.
    is_silent("Es ist schade das ich muss gehen.", "OG-DE-KONTEXT-0049");
    for s in [
        "Das Buch das ich gelesen habe war gut.",
        "Ich sehe das Haus.",
        "Wir haben das alles gesehen.",
        "Das Haus, in das wir ziehen, ist alt.",
    ] {
        is_silent(s, "OG-DE-KONTEXT-0049");
    }
    reports(
        "Ich arbeite bei der Au-pair Agentur.",
        "OG-DE-ORTHO-0055",
        "Au-pair Agentur",
        "Au-pair-Agentur",
    );
    reports(
        "Das ist der Kfz Mechaniker.",
        "OG-DE-ORTHO-0055",
        "Kfz Mechaniker",
        "Kfz-Mechaniker",
    );
    reports(
        "Er wohnt in der Albert Schweitzer Straße im Zentrum.",
        "OG-DE-ORTHO-0055",
        "Albert Schweitzer Straße",
        "Albert-Schweitzer-Straße",
    );
    reports(
        "Die Pkw-versicherung ist teuer.",
        "OG-DE-ORTHO-0055",
        "Pkw-versicherung",
        "Pkw-Versicherung",
    );
    for s in [
        "Das ist Hans-Peter Müller.",
        "Die Arthas-artige Gestalt kam.",
        "Er ist Computer-Spezialist Berlin.",
        "ICH HABE DIE ANZEIGE GELESEN.",
    ] {
        is_silent(s, "OG-DE-ORTHO-0055");
    }
    reports(
        "Wir haben das selbe Problem.",
        "OG-DE-ORTHO-0056",
        "das selbe",
        "dasselbe",
    );
    is_silent("Wir sind im selben Haus.", "OG-DE-ORTHO-0056");
    is_silent("Ich wünsche dir das Selbe.", "OG-DE-ORTHO-0056");
    reports(
        "Beim Rad fahren hatte er Spaß.",
        "OG-DE-ORTHO-0057",
        "Rad fahren",
        "Radfahren",
    );
    is_silent("Er ist auf gut Glück hin gefahren.", "OG-DE-ORTHO-0057");
    reports(
        "Ich glaube, dasist richtig.",
        "OG-DE-ORTHO-0058",
        "dasist",
        "das ist",
    );
    reports(
        "Wir treffen uns montag abend im Park.",
        "OG-DE-GROSS-0003",
        "montag abend",
        "Montagabend",
    );
    reports(
        "Wir gehen zum berliner Fernsehturm.",
        "OG-DE-GROSS-0004",
        "berliner",
        "Berliner",
    );
    is_silent("Er ist ein kleiner Mann.", "OG-DE-GROSS-0004");
    reports(
        "„komm hierher“, sagte er.",
        "OG-DE-GROSS-0005",
        "komm",
        "Komm",
    );
    is_silent("„ein“ ist ein Artikel.", "OG-DE-GROSS-0005");
}

#[test]
fn p19b_regeltabelle_und_versionen() {
    let new = [
        "OG-DE-ZEICHEN-0040",
        "OG-DE-ZEICHEN-0041",
        "OG-DE-ZEICHEN-0042",
        "OG-DE-KOMMA-0046",
        "OG-DE-ORTHO-0055",
        "OG-DE-ORTHO-0056",
        "OG-DE-ORTHO-0057",
        "OG-DE-GROSS-0003",
        "OG-DE-GROSS-0004",
        "OG-DE-KOMMA-0047",
        "OG-DE-KONTEXT-0049",
        "OG-DE-ZEICHEN-0043",
        "OG-DE-ZEICHEN-0044",
        "OG-DE-KOMMA-0048",
        "OG-DE-GROSS-0005",
        "OG-DE-KOMMA-0049",
        "OG-DE-ZEICHEN-0045",
        "OG-DE-ORTHO-0058",
    ];
    let mut indices: Vec<u16> = new
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(
        indices,
        (322..340).collect::<Vec<u16>>(),
        "append-only: die achtzehn Teil-B-Regeln stehen lückenlos hinter VERB-0031 (Index 321)"
    );
    for id in new {
        // GENRE: GROSS-0005 is version 2 (chat style and consistent lower case writing). QG2: KOMMA-0046 is version 2 (Schaltsatz).
        // QG4: KOMMA-0047 and ZEICHEN-0044 are version 2, ORTHO-0055 version 3.
        let should = match id {
            "OG-DE-GROSS-0005" | "OG-DE-KOMMA-0046" => 2,
            // QG4 R1/R2: KOMMA-0047 and ZEICHEN-0044 are version 4, ORTHO-0055 version 4.
            "OG-DE-KOMMA-0047" => 5, // F11
            "OG-DE-ZEICHEN-0044" => 4,
            "OG-DE-ORTHO-0055" => 4,
            _ => 1,
        };
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            should,
            "{id}"
        );
    }
    assert_eq!(
        RULES[rule_index("OG-DE-KOMMA-0045").unwrap_or(0) as usize].version,
        2
    );
    assert_eq!(
        RULES[rule_index("OG-DE-ZEICHEN-0024").unwrap_or(0) as usize].version,
        3
    );
    assert_eq!(RULES.len(), 472); // QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an; Paket 19: Teil B 18 Regeln, Teil A 30 Regeln; RK24-P6: ZEICHEN-0046 bis 0048; RK24-P1: KOMMA-0050/-0051, GROSS-0006, KONTEXT-0056/-0057; RK24-P10: KASUS-0050 bis -0053
}

#[test]
fn p19b_debug_ausgabe() {
    if std::env::var("P19B_DEBUG").is_err() {
        return;
    }
    let lex = lexikon();
    for text in std::env::var("P19B_DEBUG").unwrap_or_default().split('|') {
        let (seg, _) = crate::check_text(text, Region::De, &lex, 0);
        println!("TEXT {text:?}");
        for s in &seg.sentences {
            println!(
                "  Satz tok {}..{} start {} end {} terminal {}",
                s.tok_start, s.tok_end, s.start, s.end, s.terminal
            );
        }
        for (i, t) in seg.tokens.iter().enumerate() {
            println!(
                "  tok {i}: {:?} {:?} {}..{} flags {}",
                t.kind,
                &text[t.start as usize..t.end as usize],
                t.start,
                t.end,
                t.flags
            );
        }
        for b in alle(text) {
            println!("  Befund {b:?}");
        }
    }
}
