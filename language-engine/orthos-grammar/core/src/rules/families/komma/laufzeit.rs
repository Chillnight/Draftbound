// W7-GrammatikEngine: Laufzeitmessung der Familie KOMMA (Owner M2-D4), vorbehaltlich C0. Nicht Teil des Standardlaufs
// (#[ignore]). Aufruf: cargo test --release --lib -- --ignored komma_laufzeit --nocapture
// Misst check_text je Absatz über den größten Romantext des Entwicklungssatzes (5 Läufe, Median). Der Pfad ist über
// W7_DATENSATZ überschreibbar; Ausgabe: eine JSON-Zeile mit Gesamtzeit (Median), maximale Absatzzeit (Median je Absatz).
// Komplexität je Lauf O(N) über alle Absätze, N Bytes des Textes.
use super::tests::lexikon;
use crate::check_text;
use crate::contract::Region;
use std::time::Instant;

const LAEUFE: usize = 5;

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    match v.len() {
        0 => 0.0,
        n => v[n / 2],
    }
}

#[test]
#[ignore]
fn komma_laufzeit() {
    let base = std::env::var("W7_DATENSATZ")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let path = format!("{base}/dev/at-suttner-die-waffen-nieder-1889.txt");
    let text = std::fs::read_to_string(&path).expect("Entwicklungstext lesen");
    let paragraphs: Vec<&str> = text.split('\n').filter(|l| !l.trim().is_empty()).collect();
    let lex = lexikon();
    let mut total: Vec<f64> = Vec::new();
    let mut je_paragraph: Vec<Vec<f64>> = vec![Vec::new(); paragraphs.len()];
    for _ in 0..LAEUFE {
        let start = Instant::now();
        for (i, a) in paragraphs.iter().enumerate() {
            let t0 = Instant::now();
            let _ = check_text(a, Region::De, &lex, 0);
            if let Some(slot) = je_paragraph.get_mut(i) {
                slot.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
        }
        total.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    let max_paragraph = je_paragraph.into_iter().map(median).fold(0.0_f64, f64::max);
    println!(
        "{{\"messung\":\"komma_laufzeit\",\"datei\":\"at-suttner-die-waffen-nieder-1889.txt\",\"bytes\":{},\"absaetze\":{},\"laeufe\":{},\"gesamt_median_ms\":{:.3},\"max_absatz_median_ms\":{:.4}}}",
        text.len(),
        paragraphs.len(),
        LAEUFE,
        median(total),
        max_paragraph
    );
}
