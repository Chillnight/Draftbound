// W7.5-Lieferung: Schalter des Satzgerüsts (set_satz_schalter) und P1b-Nachlauf. Standard aus: keine Regel liest das Gerüst, die Befunde sind bitgleich wie ohne W7.5.
// Mit Schalter an gilt P1b (Unterdrücken, Schattenregel OG-DE-KONGRUENZ-0060). Alle Sätze sind synthetisch. w75_debug_datei ist eine ignorierte Entwicklungshilfe.
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use crate::rules::RULES;
use crate::satz::nachlauf::schalter_setzen;

pub(super) fn lexikon() -> CoreLexicon {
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
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

fn regeln(text: &str, an: bool) -> Vec<String> {
    schalter_setzen(an);
    let lex = lexikon();
    let (_seg, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    schalter_setzen(false);
    raw.iter()
        .filter_map(|b| RULES.get(b.rule as usize).map(|r| r.id.to_string()))
        .collect()
}

#[test]
#[ignore]
fn w75_debug_file() {
    let Ok(file) = std::env::var("W75_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!(
            "S\t{z}\n  aus: {:?}\n  an : {:?}",
            regeln(z, false),
            regeln(z, true)
        );
    }
}

// Falscher Alarm von KONGRUENZ-0038 (Genitivattribut, „braucht“ als Finitum-Homograph): P1b-Klasse 6 streicht ihn, aber nur mit Schalter an.
const SATZ: &str = "Die Dornfeste von Hallgrim braucht Gold.";

#[test]
fn w75_schalter_aus_ist_standard_und_laesst_befunde_unveraendert() {
    // Ohne jeden Aufruf von schalter_setzen (frischer Test-Thread) gilt: aus.
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(SATZ, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    let ids: Vec<&str> = roh
        .iter()
        .filter_map(|b| RULES.get(b.rule as usize).map(|r| r.id))
        .collect();
    assert!(ids.contains(&"OG-DE-KONGRUENZ-0038"), "{ids:?}");
    assert!(!ids.contains(&"OG-DE-KONGRUENZ-0060"));
    assert_eq!(
        regeln(SATZ, false),
        ids.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
}

#[test]
fn w75_schalter_an_unterdrueckt_nur_mit_nachlauf() {
    assert!(regeln(SATZ, false)
        .iter()
        .any(|r| r == "OG-DE-KONGRUENZ-0038"));
    assert!(
        !regeln(SATZ, true)
            .iter()
            .any(|r| r == "OG-DE-KONGRUENZ-0038"),
        "P1b-Klasse 6 streicht den falschen Alarm"
    );
    // danach ist der Schalter wieder aus (regeln() setzt zurück)
    assert!(regeln(SATZ, false)
        .iter()
        .any(|r| r == "OG-DE-KONGRUENZ-0038"));
}

#[test]
fn w75_schattenregel_ist_letzte_regel_der_tabelle() {
    // RK24-P13R hängt OG-DE-GROSS-0016 (Index 439) hinter der Schattenregel an (Tabelle append-only).
    // KONGRUENZ-ABSTAND appends OG-DE-KONGRUENZ-0064 and -0065 behind the earlier rules (Tabelle append-only); the positions below count without them.
    // QG2 appends OG-DE-ZEICHEN-0049 behind them and QG3 OG-DE-ORTHO-0093 (Tabelle append-only).
    // QG4 appends OG-DE-KOMMA-0097 as the last rule.
    assert_eq!(RULES[RULES.len() - 5].id, "OG-DE-KONGRUENZ-0064");
    assert_eq!(RULES[RULES.len() - 4].id, "OG-DE-KONGRUENZ-0065");
    assert_eq!(RULES[RULES.len() - 3].id, "OG-DE-ZEICHEN-0049");
    assert_eq!(RULES[RULES.len() - 2].id, "OG-DE-ORTHO-0093");
    assert_eq!(RULES[RULES.len() - 1].id, "OG-DE-KOMMA-0097");
    let n = RULES.len() - 5;
    // RK24-P18 hängt KASUS-0054 bis -0057 (440 bis 443), RK24-P17 danach acht Satzbau-Regeln (444 bis 451) an.
    assert_eq!(n, 467);
    // RK24-REST hängt sieben Regeln (452 bis 458) dahinter an.
    assert_eq!(RULES[n - 8].id, "OG-DE-GROSS-0024"); // Paket NAMEN hängt eine Regel an
                                                     // GRAMMATIK-LUECKEN hängt sieben Regeln (460 bis 466) dahinter an.
    assert_eq!(RULES[n - 7].id, "OG-DE-KASUS-0062");
    assert_eq!(RULES[n - 1].id, "OG-DE-STELLUNG-0022");
    assert_eq!(RULES[n - 9].id, "OG-DE-VERB-0076");
    assert_eq!(RULES[n - 16].id, "OG-DE-VERB-0074");
    assert_eq!(RULES[n - 23].id, "OG-DE-STELLUNG-0020");
    assert_eq!(RULES[n - 24].id, "OG-DE-KASUS-0057");
    assert_eq!(RULES[n - 27].id, "OG-DE-KASUS-0054");
    assert_eq!(RULES[n - 28].id, "OG-DE-GROSS-0016");
    assert_eq!(RULES[n - 29].id, "OG-DE-KONGRUENZ-0060");
    assert_eq!(RULES[n - 29].version, 1);
    assert_eq!(RULES[n - 30].id, "OG-DE-VERB-0060");
    assert_eq!(RULES[n - 31].id, "OG-DE-ORTHO-0090");
}

// The suppression record is a diagnostic of the feature `schatten`: with the feature, the suppressed finding of SATZ is recorded with class 6.
#[cfg(feature = "schatten")]
#[test]
fn w75_suppression_record_lists_the_suppressed_finding() {
    use crate::satz::nachlauf::PROTOKOLL;
    PROTOKOLL.with(|p| *p.borrow_mut() = Some(Vec::new()));
    let _ = regeln(SATZ, true);
    let record = PROTOKOLL.with(|p| p.borrow_mut().take().unwrap_or_default());
    assert!(record.iter().any(|u| u.class == 6 && u.aktiv), "{record:?}");
}
