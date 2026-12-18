// W7-GrammatikEngine: Laufzeitmessung für die Familie KASUS/VERB (Owner M2-D6), vorbehaltlich C0. Nur Testcode.
// Aufruf (nur bei Bedarf, nicht im Standardlauf): W7_KASUS_LAUF_TEXT=<Textdatei> cargo test --release --lib -- --ignored
// laufzeit_absaetze --nocapture. Misst check_text je Absatz (Trennung an Leerzeilen), alle Regeln aktiv (Maske 0),
// Lexik jeweils frisch geladen; 5 Läufe, Ausgabe: Gesamtzeiten, Median und größte Einzelzeit eines Absatzes.
use crate::contract::Region;
use crate::lexical::CoreLexicon;

fn lexicon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(path).unwrap_or_default()
}

fn lexikon() -> CoreLexicon {
    let lines = format!(
        "{}/../../../tests/fixtures/w7-ge/kasus-reviewed.txt",
        env!("CARGO_MANIFEST_DIR")
    );
    let rows = std::fs::read(lines).unwrap_or_default();
    CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        rows,
    )
    .expect("Wörterbuch, Synthese und Zeilen laden")
}

#[test]
#[ignore]
fn laufzeit_absaetze() {
    let Ok(pfad) = std::env::var("W7_KASUS_LAUF_TEXT") else {
        return;
    };
    let text = std::fs::read_to_string(pfad).expect("Messtext lesbar");
    let paragraphs: Vec<&str> = text
        .split("\n\n")
        .filter(|a| !a.trim().is_empty())
        .collect();
    let mut total_ms: Vec<f64> = Vec::new();
    let mut max_us: u128 = 0;
    let mut max_index: usize = 0;
    for _run in 0..5 {
        let lex = lexikon();
        let start = std::time::Instant::now();
        for (i, paragraph) in paragraphs.iter().enumerate() {
            let t0 = std::time::Instant::now();
            let _ = crate::check_text(paragraph, Region::De, &lex, 0);
            let dt = t0.elapsed().as_micros();
            if dt > max_us {
                max_us = dt;
                max_index = i;
            }
        }
        total_ms.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    let mut sorted = total_ms.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let median = sorted.get(2).copied().unwrap_or(0.0);
    println!(
        "LAUF absaetze={} gesamt_ms={:?} median_ms={:.1} max_absatz_us={} max_absatz_index={}",
        paragraphs.len(),
        total_ms,
        median,
        max_us,
        max_index
    );
}
