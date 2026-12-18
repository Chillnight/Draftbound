// W7-GrammatikEngine RK24-P19 VERB-MODUS: Entwicklungs- und Regressionstests (synthetische Sätze, keine Textstellen aus Autorentext).
// p19_debug_datei und p19_debug_lexik sind ignoriert (nur mit --ignored): Satzdatei P19_SAETZE (eine Zeile je Satz) und
// Wortdatei P19_WOERTER (durch Leerzeichen getrennt). Ausgabe je Satz „S“, je Befund „B“ und je Wort „W“/„Y“.
use crate::contract::{Kind, Lexicon, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn lexikon() -> CoreLexicon {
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

/// Befunde einer Regel (Befundart, markierter Text, erster Ersatz) je Satz.
fn findings_from(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let replacement = b
                .replacements
                .first()
                .map(|r| r.value.clone())
                .unwrap_or_default();
            (b.kind, marked, replacement)
        })
        .collect()
}

fn reports(text: &str, regel: &str, markiert: &str, ersatz: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter()
            .any(|(k, m, e)| *k == Kind::Error && m == markiert && e == ersatz),
        "{text}: {regel} auf {markiert:?} -> {ersatz:?} erwartet, gefunden {b:?}"
    );
}

/// Irgendeine Regel meldet einen Fehler auf der Stelle mit dem Vorschlag (eine ältere Regel darf den Befund schon liefern).
fn meldet_irgendwo(text: &str, markiert: &str, ersatz: &str) {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    let found = roh.iter().any(|b| {
        text.get(b.start as usize..b.end as usize) == Some(markiert)
            && b.kind == Kind::Error
            && b.replacements.iter().any(|r| r.value == ersatz)
    });
    assert!(
        found,
        "{text}: Fehler auf {markiert:?} mit {ersatz:?} erwartet"
    );
}

fn silent(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.is_empty(),
        "{text}: {regel} soll still bleiben, gefunden {b:?}"
    );
}

#[test]
fn p19_verb0060_imperativ_ihr_mit_anrede() {
    reports(
        "Kommen her, ihr beiden!",
        "OG-DE-VERB-0060",
        "Kommen",
        "Kommt",
    );
    reports(
        "Komme her, ihr beiden!",
        "OG-DE-VERB-0060",
        "Komme",
        "Kommt",
    );
    silent("Kommt her, ihr beiden!", "OG-DE-VERB-0060");
    silent("Kommen her!", "OG-DE-VERB-0060");
    silent("Kommen Sie her, ihr Kinder!", "OG-DE-VERB-0060");
    silent("Kommen wir her, ihr beiden!", "OG-DE-VERB-0060");
}

#[test]
fn p19_verb0012_sind_sie_bitte_und_sei_sie() {
    reports("Sei Sie leise!", "OG-DE-VERB-0012", "Sei", "Seien");
    reports("Sind Sie bitte leise!", "OG-DE-VERB-0012", "Sind", "Seien");
    silent("Sind Sie müde?", "OG-DE-VERB-0012");
    silent("Sind Sie bitte leise?", "OG-DE-VERB-0012");
}

#[test]
fn p19_verb0007_lese_allein_und_ich_bleibt_still() {
    reports("Lese!", "OG-DE-VERB-0007", "Lese", "Lies");
    reports("Gebe mir das!", "OG-DE-VERB-0007", "Gebe", "Gib");
    silent("Ich gebe dir das!", "OG-DE-VERB-0007");
    silent("Gebe Gott, dass alles gut wird!", "OG-DE-VERB-0007");
    silent("Lese ich richtig?", "OG-DE-VERB-0007");
}

#[test]
fn p19_verb0008_unregelmaessige_formen() {
    reports("Er laufte nach Hause.", "OG-DE-VERB-0008", "laufte", "lief");
    reports(
        "Sie denkte lange nach.",
        "OG-DE-VERB-0008",
        "denkte",
        "dachte",
    );
    // Der Vorschlag „gebracht“ kommt bereits von OG-DE-VERB-0003; die neue Regel bleibt an derselben Stelle stumm (melde_k).
    meldet_irgendwo("Er hat das Glas gebringt.", "gebringt", "gebracht");
    silent("Er lief nach Hause.", "OG-DE-VERB-0008");
    silent("Er hat das Glas gebracht.", "OG-DE-VERB-0008");
}

#[test]
fn p19_verb0010_regelmaessige_formen() {
    reports(
        "Er arbeitte bis spät.",
        "OG-DE-VERB-0010",
        "arbeitte",
        "arbeitete",
    );
    reports(
        "Er hat viel geredt.",
        "OG-DE-VERB-0010",
        "geredt",
        "geredet",
    );
    silent("Er arbeitete bis spät.", "OG-DE-VERB-0010");
    silent("Er hat viel geredet.", "OG-DE-VERB-0010");
}

#[test]
fn p19_schwankende_verben_bleiben_still() {
    silent("Er backte Brot.", "OG-DE-VERB-0008");
    silent("Er wendete das Blatt.", "OG-DE-VERB-0010");
    silent("Sie sandte den Brief.", "OG-DE-VERB-0008");
    silent("Er klimmte den Hang hinauf.", "OG-DE-VERB-0008");
    silent("Der Mann erbleichte vor Schreck.", "OG-DE-VERB-0008");
}

/// Entwicklungshilfe: Befunde je Satz aus der Satzdatei P19_SAETZE, ohne Rechtschreibbefunde (SPELL).
#[test]
#[ignore]
fn p19_debug_file() {
    let Ok(file) = std::env::var("P19_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    let lex = lexikon();
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("S\t{z}");
        let (_seg, roh) =
            crate::check_text_epoche(z, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        for b in roh.iter() {
            let Some(r) = RULES.get(b.rule as usize) else {
                continue;
            };
            // Rechtschreibbefunde (SPELL) als eigene Zeilen „BS“: die Auswertung zählt nur „B“ (Speller zuständig, siehe BERICHT).
            let mark = if r.id.contains("SPELL") { "BS" } else { "B" };
            let span = z.get(b.start as usize..b.end as usize).unwrap_or("?");
            let ersatz: Vec<&str> = b.replacements.iter().map(|x| x.value.as_str()).collect();
            println!(
                "{mark}\t{}\t{:?}\t{}\t{}\t{}\t{}",
                r.id,
                b.kind,
                b.start,
                b.end,
                span,
                ersatz.join("|")
            );
        }
    }
}

/// Entwicklungshilfe: Lexikonanalyse je Wort aus der Datei P19_WOERTER plus Synthesen (Partizip II, Präteritum, 2. Person Plural).
#[test]
#[ignore]
fn p19_debug_lexik() {
    let Ok(datei) = std::env::var("P19_WOERTER") else {
        return;
    };
    let inhalt = std::fs::read_to_string(datei).expect("Datei lesbar");
    let lex = lexikon();
    for w in inhalt.split_whitespace() {
        let wa = lex.analyze(w, false, Region::De);
        let kand: Vec<String> = wa
            .candidates
            .iter()
            .map(|c| format!("{}|{}", c.lemma, c.tag))
            .collect();
        println!("W\t{w}\tflags={}\t{}", wa.flags, kand.join(" ; "));
        for tag in [
            "VER:PA2:NON",
            "VER:PA2:SFT",
            "VER:3:SIN:PRT:NON",
            "VER:3:SIN:PRT:SFT",
            "VER:3:PLU:PRT:NON",
            "VER:3:PLU:PRT:SFT",
            "VER:2:PLU:PRÄ:NON",
            "VER:2:PLU:PRÄ:SFT",
        ] {
            let s = lex.synthesize(w, tag);
            if !s.is_empty() {
                println!("Y\t{w}\t{tag}\t{}", s.join("|"));
            }
        }
    }
}
