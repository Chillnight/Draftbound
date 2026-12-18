// W7-GrammatikEngine: Tests der Epochenregeln (F2-10a umgesetzt, Arbeitskopie – vorbehaltlich C0). End-zu-Ende über
// crate::check_text_epoche und den Export set_epoch mit einer echten CoreLexicon: Wörterbuch und Synthese aus
// lexicon/runtime/morphology-de (nur lesend), Seed- und Delta-Zeilen aus tests/fixtures/w7-ge/komma-reviewed.json.
// Je epochenabhängiger Regel (OG-DE-KOMMA-0006 Zweig „!“/„?“, OG-DE-KOMMA-0012, OG-DE-VERB-0005): Positivfälle mit Befund
// in der Epoche modern und ohne Befund in 1996 und 1901, Gegenfälle ohne Befund in jeder Epoche, alle Fälle in allen drei
// Regionen. Die übrigen Befunde bleiben in jeder Epoche unverändert; neue Befunde entstehen nie.
use crate::check_text;
use crate::check_text_epoche;
use crate::contract::{RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_1901, EPOCHE_1996, EPOCHE_MODERN, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];
const EPOCHEN_HISTORISCH: [u8; 2] = [EPOCHE_1996, EPOCHE_1901];
/// Die drei epochenabhängigen Regeln: KOMMA-0006 (Zweig „!“/„?“, F2-10) sowie KOMMA-0012 und VERB-0005 (F2-10a).
const EPOCHENREGELN: [&str; 3] = ["OG-DE-KOMMA-0006", "OG-DE-KOMMA-0012", "OG-DE-VERB-0005"];

/// Erwartung je Fall. `anker`: Ankertext des Befunds der Regel in der Epoche modern (None = kein Befund dieser Regel).
/// `schweigt`: die Regel schweigt in 1996 und 1901 (false: dort gleiches Ergebnis wie in modern).
struct Fall {
    text: &'static str,
    regel: &'static str,
    anchor: Option<&'static str>,
    is_silent: bool,
}

const FAELLE: &[Fall] = &[
    // OG-DE-KOMMA-0006, Zweig „!“/„?“ (F2-10): schweigt in 1996 und 1901.
    Fall {
        text: "„Komm herein!“ rief die Wirtin.",
        regel: "OG-DE-KOMMA-0006",
        anchor: Some("“"),
        is_silent: true,
    },
    Fall {
        text: "«Wer ist da?» fragte der Knecht.",
        regel: "OG-DE-KOMMA-0006",
        anchor: Some("»"),
        is_silent: true,
    },
    Fall {
        text: "„Kommst du?“ fragte er.",
        regel: "OG-DE-KOMMA-0006",
        anchor: Some("“"),
        is_silent: true,
    },
    Fall {
        text: "„Bring mir Brot!“ rief der Wirt.",
        regel: "OG-DE-KOMMA-0006",
        anchor: Some("“"),
        is_silent: true,
    },
    // Gegenfall: Komma nach dem Redeende gesetzt, kein Befund in jeder Epoche.
    Fall {
        text: "„Komm herein!“, rief die Wirtin.",
        regel: "OG-DE-KOMMA-0006",
        anchor: None,
        is_silent: true,
    },
    // Zweig Wort (nicht epochenabhängig): bleibt in jeder Epoche.
    Fall {
        text: "„Ich hole nur schnell den Schlüssel“ versicherte der Hausmeister.",
        regel: "OG-DE-KOMMA-0006",
        anchor: Some("“"),
        is_silent: false,
    },
    // OG-DE-KOMMA-0012 (F2-10a): schweigt in 1996 und 1901.
    Fall {
        text: "Der Mann, kommt morgen.",
        regel: "OG-DE-KOMMA-0012",
        anchor: Some(","),
        is_silent: true,
    },
    Fall {
        text: "Die Kinder, spielen draußen.",
        regel: "OG-DE-KOMMA-0012",
        anchor: Some(","),
        is_silent: true,
    },
    Fall {
        text: "Der Hund, bellt laut.",
        regel: "OG-DE-KOMMA-0012",
        anchor: Some(","),
        is_silent: true,
    },
    // Gegenfälle ohne Befund.
    Fall {
        text: "Der Mann kommt morgen.",
        regel: "OG-DE-KOMMA-0012",
        anchor: None,
        is_silent: true,
    },
    Fall {
        text: "Ich habe Kaffee, Tee und Saft.",
        regel: "OG-DE-KOMMA-0012",
        anchor: None,
        is_silent: true,
    },
    // OG-DE-VERB-0005 (F2-10a): schweigt in 1996 und 1901.
    Fall {
        text: "Um ihn los zu werden, log er.",
        regel: "OG-DE-VERB-0005",
        anchor: Some("los zu werden"),
        is_silent: true,
    },
    Fall {
        text: "Er hat vor, morgen an zu kommen.",
        regel: "OG-DE-VERB-0005",
        anchor: Some("an zu kommen"),
        is_silent: true,
    },
    Fall {
        text: "Er wollte früh auf zu stehen.",
        regel: "OG-DE-VERB-0005",
        anchor: Some("auf zu stehen"),
        is_silent: true,
    },
    // Gegenfall: ein finites Verb mit derselben Partikel lässt sie getrennt.
    Fall {
        text: "Er fing an zu malen.",
        regel: "OG-DE-VERB-0005",
        anchor: None,
        is_silent: true,
    },
];

/// Eine Lexikondatei aus dem Repository (nur lesend).
fn lexikon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(&path).expect("Lexikondatei des Repositorys")
}

/// Seed- und Delta-Zeilen aus der Fixture (Schlüssel "zeilen").
fn reviewed_lines() -> Vec<u8> {
    let pfad = format!(
        "{}/../../../tests/fixtures/w7-ge/komma-reviewed.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let json = std::fs::read_to_string(&pfad).expect("Fixture komma-reviewed.json");
    json_zeichenkette(&json, "zeilen").into_bytes()
}

/// Liest den String-Wert eines Schlüssels aus einer JSON-Datei (nur die Escapes, die JSON.stringify erzeugt; wie komma/tests.rs).
fn json_zeichenkette(json: &str, key: &str) -> String {
    let mark = format!("\"{key}\":");
    let Some(start) = json.find(&mark) else {
        return String::new();
    };
    let rest = &json[start + mark.len()..];
    let Some(q) = rest.find('"') else {
        return String::new();
    };
    let mut out = String::new();
    let mut zeichen = rest[q + 1..].chars();
    while let Some(c) = zeichen.next() {
        match c {
            '"' => break,
            '\\' => match zeichen.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some(other) => out.push(other),
                None => break,
            },
            _ => out.push(c),
        }
    }
    out
}

fn lexikon() -> CoreLexicon {
    CoreLexicon::from_buffers(
        lexikon_file("german.dict"),
        lexikon_file("german_synth.dict"),
        reviewed_lines(),
    )
    .expect("Wörterbuch, Synthese und Seed/Delta laden")
}

fn findings(lex: &CoreLexicon, text: &str, region: Region, epoche: u8) -> Vec<RawFinding> {
    check_text_epoche(text, region, lex, 0, epoche).1
}

fn rule_id(index: u16) -> &'static str {
    RULES.get(index as usize).map_or("", |r| r.id)
}

/// Ankertexte der Befunde einer Regel (Byte-Spanne im Text).
fn anchor_the_rule(text: &str, matches: &[RawFinding], regel: &str) -> Vec<String> {
    matches
        .iter()
        .filter(|f| rule_id(f.rule) == regel)
        .filter_map(|f| {
            text.get(f.start as usize..f.end as usize)
                .map(str::to_string)
        })
        .collect()
}

/// Kopiert Bytes in einen Puffer des Kerns (alloc); der Kern übernimmt den Puffer bei init oder check.
fn buffer(bytes: &[u8]) -> (*mut u8, usize) {
    let ptr = crate::alloc(bytes.len());
    // SAFETY: alloc liefert einen Puffer mit genau bytes.len() Bytes, der nur hier geschrieben wird.
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()) };
    (ptr, bytes.len())
}

/// init des Kerns mit den Lexikonpuffern (wie der Host; Puffer gehen in den Besitz des Kerns über).
fn init_mit_lexik() -> i32 {
    let (dp, dl) = buffer(&lexikon_file("german.dict"));
    let (sp, sl) = buffer(&lexikon_file("german_synth.dict"));
    let (rp, rl) = buffer(&reviewed_lines());
    // SAFETY: die Zeiger stammen aus alloc mit den angegebenen Längen.
    unsafe { crate::init(dp, dl, sp, sl, rp, rl) }
}

/// Befundzahl des Exports check (Region de-DE, ohne Regelmaske) für einen Text.
fn export_zahl(text: &str) -> i32 {
    let (tp, tl) = buffer(text.as_bytes());
    // SAFETY: der Textpuffer stammt aus alloc mit der angegebenen Länge.
    // GL-2b: ab 65 Regeln liefert der Bestandsexport check −4 (SCHNITTSTELLEN.md §2a); der Host nutzt check_v2.
    unsafe { crate::check_v2(tp, tl, 0) }
}

#[test]
fn epochen_konstanten_und_check_text_bleibt_modern() {
    assert_eq!((EPOCHE_MODERN, EPOCHE_1996, EPOCHE_1901), (0, 1, 2));
    let lex = lexikon();
    for case in FAELLE {
        for region in REGIONEN {
            let (_, old) = check_text(case.text, region, &lex, 0);
            let (_, neu) = check_text_epoche(case.text, region, &lex, 0, EPOCHE_MODERN);
            assert_eq!(
                old, neu,
                "check_text und Epoche modern unterscheiden sich: {}",
                case.text
            );
        }
    }
}

#[test]
fn epochenregeln_melden_nur_in_modern_und_gegenfaelle_bleiben_still() {
    let lex = lexikon();
    for fall in FAELLE {
        for region in REGIONEN {
            let modern = findings(&lex, fall.text, region, EPOCHE_MODERN);
            let expected: Vec<String> =
                fall.anchor.map(|a| vec![a.to_string()]).unwrap_or_default();
            assert_eq!(
                anchor_the_rule(fall.text, &modern, fall.regel),
                expected,
                "modern, {region:?}: {}",
                fall.text
            );
            for epoche in EPOCHEN_HISTORISCH {
                let spaeter = findings(&lex, fall.text, region, epoche);
                let should = if fall.is_silent {
                    Vec::new()
                } else {
                    expected.clone()
                };
                assert_eq!(
                    anchor_the_rule(fall.text, &spaeter, fall.regel),
                    should,
                    "Epoche {epoche}, {region:?}: {}",
                    fall.text
                );
            }
        }
    }
}

#[test]
fn andere_befunde_bleiben_in_jeder_epoche_unveraendert() {
    let lex = lexikon();
    let ohne_epochenregeln = |funde: Vec<RawFinding>| -> Vec<RawFinding> {
        funde
            .into_iter()
            .filter(|f| !EPOCHENREGELN.contains(&rule_id(f.rule)))
            .collect()
    };
    for fall in FAELLE {
        for region in REGIONEN {
            let modern = findings(&lex, fall.text, region, EPOCHE_MODERN);
            let base = ohne_epochenregeln(modern.clone());
            for epoche in EPOCHEN_HISTORISCH {
                let spaeter = findings(&lex, fall.text, region, epoche);
                assert!(
                    spaeter.iter().all(|f| modern.contains(f)),
                    "Epoche {epoche} erzeugt einen neuen Befund: {}",
                    fall.text
                );
                assert_eq!(
                    ohne_epochenregeln(spaeter),
                    base,
                    "Epoche {epoche}, {region:?}: {}",
                    fall.text
                );
            }
        }
    }
}

#[test]
fn export_set_epoch_codes_und_wirkung_auf_check() {
    // Vor init: gültiger Wert −2 (nicht initialisiert), ungültiger Wert −3 (hat Vorrang).
    assert_eq!(crate::set_epoch(0), -2);
    assert_eq!(crate::set_epoch(3), -3);
    assert_eq!(crate::set_epoch(-1), -3);
    assert_eq!(init_mit_lexik(), 0);
    let lex = lexikon();
    let text = "„Komm herein!“ rief die Wirtin.";
    let number = |epoche: u8| findings(&lex, text, Region::De, epoche).len() as i32;
    assert!(
        number(EPOCHE_MODERN) > number(EPOCHE_1996),
        "Fall hat in modern mehr Befunde als in 1996"
    );
    // Nach init gilt modern (Standard).
    assert_eq!(export_zahl(text), number(EPOCHE_MODERN));
    for (code, epoche) in [(1, EPOCHE_1996), (2, EPOCHE_1901)] {
        assert_eq!(crate::set_epoch(code), 0);
        assert_eq!(export_zahl(text), number(epoche), "set_epoch({code})");
    }
    // Ungültiger Wert: −3 und der bisherige Wert (1901) bleibt aktiv.
    assert_eq!(crate::set_epoch(3), -3);
    let (tp, tl) = buffer(text.as_bytes());
    // SAFETY: der Textpuffer stammt aus alloc mit der angegebenen Länge.
    assert_eq!(unsafe { crate::check_v2(tp, tl, 0) }, number(EPOCHE_1901));
    // Ein erneutes init setzt die Epoche auf modern zurück.
    assert_eq!(init_mit_lexik(), 0);
    assert_eq!(export_zahl(text), number(EPOCHE_MODERN));
}

// Paket 3a (Nachrunde, Entscheidung Opus): ORTHO-0005, -0006, -0049, -0050 und ZEICHEN-0017 melden nur in modern. In 1996 und 1901
// schweigen sie: die Familie ORTHO läuft dort nur mit ORTHO-0001 (Gate epoche_modern in ortho::check), und ZEICHEN-0017 prüft den
// Absatz nur in modern (anfuehrung_paar::pruefe_absatz). Je Regel ein Positivfall mit Befund in modern.
#[test]
fn p3a_regeln_melden_nur_in_modern() {
    let lex = lexikon();
    let cases: [(&str, &str, &str); 6] = [
        (
            "Er wusste, dass sie den Vorfall ab stellte.",
            "OG-DE-ORTHO-0005",
            "ab stellte",
        ),
        (
            "Er kann den Vorfall ab stellen.",
            "OG-DE-ORTHO-0006",
            "ab stellen",
        ),
        (
            "Sie wollte den Brief weiter geben.",
            "OG-DE-ORTHO-0006",
            "weiter geben",
        ),
        (
            "Er hat den Vorfall ab gestellt.",
            "OG-DE-ORTHO-0049",
            "ab gestellt",
        ),
        (
            "Er kam irgend wann zurück.",
            "OG-DE-ORTHO-0050",
            "irgend wann",
        ),
        // Paket 4a (K19, Version 3): kurzer Absatz (bis 120 Zeichen) → Markierung vom Öffner bis zum Absatzende.
        (
            "Er sagte: „Ich komme morgen.",
            "OG-DE-ZEICHEN-0017",
            "„Ich komme morgen.",
        ),
    ];
    for (text, regel, anker) in cases {
        let modern = findings(&lex, text, Region::De, EPOCHE_MODERN);
        let anchor_modern = anchor_the_rule(text, &modern, regel);
        assert!(
            anchor_modern.iter().any(|a| a == anker),
            "modern: {regel} an \"{anker}\" fehlt in {text}: {anchor_modern:?}"
        );
        for epoche in EPOCHEN_HISTORISCH {
            let spaeter = findings(&lex, text, Region::De, epoche);
            assert!(
                anchor_the_rule(text, &spaeter, regel).is_empty(),
                "Epoche {epoche}: {regel} muss schweigen: {text}"
            );
        }
    }
}
