// W7-GrammatikEngine RK24-P20 HINWEISE: Tests und Entwicklungshilfe (Fälle synthetisch, Testcode).
// p20_debug_datei ist ignoriert (nur mit --ignored): Sätze aus der Datei P20_SAETZE (eine Zeile je Satz) laufen durch den Kern;
// Ausgabe je Satz „S“ und je Befund „B“ mit Regel, Befundart, Spanne (Text) und Ersatzvorschlägen.
use crate::contract::{Kind, Region};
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

#[test]
#[ignore]
fn p20_debug_file() {
    let Ok(file) = std::env::var("P20_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    let lex = lexikon();
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("S\t{z}");
        let (_seg, raw) =
            crate::check_text_epoche(z, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        for b in raw.iter() {
            let Some(r) = RULES.get(b.rule as usize) else {
                continue;
            };
            if r.id.contains("SPELL") {
                continue;
            }
            let span = z.get(b.start as usize..b.end as usize).unwrap_or("?");
            let replacement: Vec<&str> = b.replacements.iter().map(|x| x.value.as_str()).collect();
            println!(
                "B\t{}\t{:?}\t{}\t{}\t{}\t{}",
                r.id,
                b.kind,
                b.start,
                b.end,
                span,
                replacement.join("|")
            );
        }
    }
}

/// Befunde einer Regel (Befundart, markierter Text, erster Ersatz) je Satz.
fn findings_from(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    roh.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let ersatz = b
                .replacements
                .first()
                .map(|r| r.value.clone())
                .unwrap_or_default();
            (b.kind, marked, ersatz)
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

fn hinweis(text: &str, regel: &str, markiert: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter().any(|(k, m, _)| *k == Kind::Hint && m == markiert),
        "{text}: Hinweis von {regel} auf {markiert:?} erwartet, gefunden {b:?}"
    );
}

fn silent(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.is_empty(),
        "{text}: kein Befund von {regel} erwartet, gefunden {b:?}"
    );
}

fn no_error(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter().all(|(k, _, _)| *k != Kind::Error),
        "{text}: kein Fehler von {regel} erwartet, gefunden {b:?}"
    );
}

// ---- CTX-T-009: „wider“ vor Verb (nur Hinweis) ----
#[test]
fn p20_wider_vor_verb_ist_hinweis() {
    hinweis(
        "Wir hoffen, dass wir uns bald wider treffen.",
        "OG-DE-KONTEXT-0048",
        "wider",
    );
    hinweis(
        "Die Preise sind im Mai wider gestiegen.",
        "OG-DE-KONTEXT-0048",
        "wider",
    );
    no_error(
        "Die Preise sind im Mai wider gestiegen.",
        "OG-DE-KONTEXT-0048",
    );
    // bestehender Befund vor Präposition bleibt
    reports(
        "Der Drache kehrte nach hundert Jahren wider nach Duskholm zurück.",
        "OG-DE-KONTEXT-0048",
        "wider",
        "wieder",
    );
}

#[test]
fn p20_wider_bleibt_still() {
    for s in [
        "Sie tat es wider besseres Wissen.",
        "Die Mauern hallten wider.",
        "Das Bild spiegelt sich wider.",
        "Er widerspricht ihm nicht.",
        "Der Vertrag wurde widerrufen.",
        "Er kämpfte wider den Strom.",
        "Wir sehen uns bald wieder.",
        "„Wir hoffen, dass wir uns bald wider treffen“, sagte Tom.",
    ] {
        silent(s, "OG-DE-KONTEXT-0048");
    }
}
