// W7-GrammatikEngine: Messtest je Bereich auf den dev-Romanen (Owner Paket D, M5-A3), vorbehaltlich C0. Nur mit dem
// Cargo-Feature `profil`. Aufruf (Release, ignoriert):
//   cargo test --release --features profil --lib -- --ignored profil_roman_messung --nocapture
// Umgebung: M5A3_DS (Datensatz-Wurzel; Standard E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz) und
// M5A3_AUSGABE (optional: Datei für den JSON-Bericht). Die Ausgabe enthält Summen, Anteile und die Byte-Offsets der
// teuersten Sätze, keinen Text. Median aus fünf Läufen nach einem Aufwärmlauf. Lexik wie in der Laufzeitmessung M3-A
// (morphology-de, Reviewed-Zeilen kasus). Nur die Ebene DS\dev\*.txt wird gelesen.
use super::profil;
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use std::collections::BTreeMap;
use std::time::Instant;

const LAEUFE: usize = 5;
const TOP_SAETZE: usize = 20;

fn lexikon() -> CoreLexicon {
    let wurzel = env!("CARGO_MANIFEST_DIR");
    let lexik = format!("{wurzel}/../../../lexicon/runtime/morphology-de");
    let dict = std::fs::read(format!("{lexik}/german.dict")).expect("german.dict lesen");
    let synth =
        std::fs::read(format!("{lexik}/german_synth.dict")).expect("german_synth.dict lesen");
    let reviewed = std::fs::read(format!(
        "{wurzel}/../../../tests/fixtures/w7-ge/kasus-reviewed.txt"
    ))
    .expect("kasus-reviewed.txt lesen");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Absätze mit Byte-Offset im Originaltext; eine Zeile ohne Inhalt trennt Absätze. Die Absätze sind zusammenhängende
/// Ausschnitte des Textes, damit Satz-Offsets auf die Datei umgerechnet werden können.
fn paragraphs(text: &str) -> Vec<(usize, &str)> {
    let mut out: Vec<(usize, &str)> = Vec::new();
    let mut start: Option<usize> = None;
    let mut pos = 0usize;
    for line in text.split_inclusive('\n') {
        if line.trim().is_empty() {
            if let Some(s) = start.take() {
                out.push((s, text.get(s..pos).unwrap_or("")));
            }
        } else if start.is_none() {
            start = Some(pos);
        }
        pos += line.len();
    }
    if let Some(s) = start {
        out.push((s, text.get(s..).unwrap_or("")));
    }
    out.retain(|(_, a)| !a.trim().is_empty());
    out
}

fn median(mut values: Vec<u64>) -> u64 {
    values.sort_unstable();
    values.get(values.len() / 2).copied().unwrap_or(0)
}

#[test]
#[ignore]
fn profil_roman_messung() {
    let ds = std::env::var("M5A3_DS")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let mut names: Vec<String> = std::fs::read_dir(format!("{ds}/dev"))
        .expect("DS\\dev lesen")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "txt"))
        .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        .collect();
    names.sort();
    let texte: Vec<String> = names
        .iter()
        .map(|n| std::fs::read_to_string(format!("{ds}/dev/{n}")).expect("Roman lesen"))
        .collect();
    let mut paragraphs_alle: Vec<(usize, usize, &str)> = Vec::new();
    let mut words = 0usize;
    for (di, text) in texte.iter().enumerate() {
        words += text.split_whitespace().count();
        for (off, paragraph) in paragraphs(text) {
            paragraphs_alle.push((di, off, paragraph));
        }
    }
    let lex = lexikon();
    let mut sums_runs: Vec<[u64; profil::BEREICHE]> = Vec::new();
    let mut under_runs: Vec<[u64; profil::UNTER_ANZAHL]> = Vec::new();
    let mut total_runs: Vec<u64> = Vec::new();
    let mut satz_runs: BTreeMap<(usize, usize, usize), Vec<u64>> = BTreeMap::new();
    let mut saetze_je_run = 0usize;
    for run in 0..=LAEUFE {
        let _ = profil::entnehmen();
        let mut sums = [0u64; profil::BEREICHE];
        let mut under = [0u64; profil::UNTER_ANZAHL];
        let mut zeiten: Vec<((usize, usize, usize), u64)> = Vec::new();
        let t0 = Instant::now();
        for &(di, off, absatz) in &paragraphs_alle {
            let _ = crate::check_text(absatz, Region::De, &lex, 0);
            let e = profil::entnehmen();
            for (k, v) in e.summen.iter().enumerate() {
                sums[k] = sums[k].saturating_add(*v);
            }
            for (k, v) in e.unter.iter().enumerate() {
                under[k] = under[k].saturating_add(*v);
            }
            for s in e.saetze {
                zeiten.push(((di, off + s.start as usize, off + s.end as usize), s.ns));
            }
        }
        let total = u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX);
        if run == 0 {
            continue; // Aufwärmlauf, verworfen
        }
        saetze_je_run = zeiten.len();
        sums_runs.push(sums);
        under_runs.push(under);
        total_runs.push(total);
        for (key, ns) in zeiten {
            satz_runs.entry(key).or_default().push(ns);
        }
    }

    let mediane: Vec<u64> = (0..profil::BEREICHE)
        .map(|k| median(sums_runs.iter().map(|s| s[k]).collect()))
        .collect();
    let summe_alle: u64 = mediane.iter().sum();
    let d1 = mediane[profil::D1].max(1);
    let mut ranges = String::new();
    for (k, ns) in mediane.iter().enumerate() {
        let anteil = *ns as f64 / summe_alle.max(1) as f64 * 100.0;
        let relativ = *ns as f64 / d1 as f64 * 100.0;
        let komma = if k + 1 < mediane.len() { "," } else { "" };
        ranges.push_str(&format!(
            "    {{\"name\": \"{}\", \"summe_median_ms\": {:.3}, \"anteil_an_summe_pct\": {:.2}, \"relativ_zu_d1_pct\": {:.2}}}{komma}\n",
            profil::NAMEN[k],
            *ns as f64 / 1e6,
            anteil,
            relativ
        ));
    }

    let mut under_json = String::new();
    for k in 0..profil::UNTER_NAMEN.len() {
        let ns = median(under_runs.iter().map(|u| u[k]).collect());
        let komma = if k + 1 < profil::UNTER_NAMEN.len() {
            ","
        } else {
            ""
        };
        under_json.push_str(&format!(
            "    {{\"name\": \"{}\", \"summe_median_ms\": {:.3}, \"relativ_zu_d1_pct\": {:.2}}}{komma}\n",
            profil::UNTER_NAMEN[k],
            ns as f64 / 1e6,
            ns as f64 / d1 as f64 * 100.0
        ));
    }

    let mut rang: Vec<((usize, usize, usize), u64)> =
        satz_runs.into_iter().map(|(k, v)| (k, median(v))).collect();
    rang.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    rang.truncate(TOP_SAETZE);
    let mut top = String::new();
    for (i, ((di, start, ende), ns)) in rang.iter().enumerate() {
        let komma = if i + 1 < rang.len() { "," } else { "" };
        top.push_str(&format!("    {{\"datei\": {di}, \"start\": {start}, \"ende\": {ende}, \"median_us\": {:.1}}}{komma}\n", *ns as f64 / 1000.0));
    }

    let names_json = names
        .iter()
        .map(|n| format!("\"{n}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let json = format!(
        "{{\n  \"format\": \"w7-m5a3-profil\",\n  \"formatVersion\": 1,\n  \"region\": \"de-DE\",\n  \"regeln\": \"alle\",\n  \"reviewed\": \"kasus\",\n  \"laeufe\": {LAEUFE},\n  \"aufwaermlauf\": 1,\n  \"dateien\": [{names_json}],\n  \"absaetze\": {},\n  \"woerter\": {words},\n  \"saetze\": {saetze_je_run},\n  \"gesamt_median_ms\": {:.3},\n  \"bereiche\": [\n{ranges}  ],\n  \"unterbereiche\": [\n{under_json}  ],\n  \"teuerste_saetze\": [\n{top}  ]\n}}\n",
        paragraphs_alle.len(),
        median(total_runs) as f64 / 1e6,
    );
    println!("{json}");
    println!("SYNTH_ZAEHLER {:?}", lex.synth_stats());
    if let Ok(pfad) = std::env::var("M5A3_AUSGABE") {
        std::fs::write(&pfad, &json).expect("Ausgabe schreiben");
    }
}

/// Zählt die Aufrufe von Lexicon::analyze und Lexicon::synthesize und misst die Zeit der Synthese (Diagnose, nicht Teil
/// der Hauptmessung). Die Befunde werden unverändert durchgereicht.
struct Zaehler<'a> {
    inner: &'a CoreLexicon,
    analysis: std::cell::Cell<u64>,
    synthese: std::cell::Cell<u64>,
    synth_ns: std::cell::Cell<u64>,
}

impl crate::contract::Lexicon for Zaehler<'_> {
    fn analyze(
        &self,
        word: &str,
        sentence_initial: bool,
        region: Region,
    ) -> crate::contract::WordAnalysis {
        self.analysis.set(self.analysis.get() + 1);
        self.inner.analyze(word, sentence_initial, region)
    }
    fn synthesize(&self, lemma: &str, tag: &str) -> Vec<String> {
        self.synthese.set(self.synthese.get() + 1);
        let t0 = Instant::now();
        let forms = self.inner.synthesize(lemma, tag);
        self.synth_ns
            .set(self.synth_ns.get() + u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX));
        forms
    }
    fn revision(&self) -> &str {
        self.inner.revision()
    }
}

/// Diagnose (manuell, #[ignore]): Lexikaufrufe, Synthesezeit und Befunde je Regelfamilie über die dev-Romane, ein Lauf.
/// Aufruf: cargo test --release --features profil --lib -- --ignored profil_lexik_zaehlung --nocapture
#[test]
#[ignore]
fn profil_lexik_zaehlung() {
    let ds = std::env::var("M5A3_DS")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let mut namen: Vec<String> = std::fs::read_dir(format!("{ds}/dev"))
        .expect("Ordner dev lesen")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "txt"))
        .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        .collect();
    namen.sort();
    let texte: Vec<String> = namen
        .iter()
        .map(|n| std::fs::read_to_string(format!("{ds}/dev/{n}")).expect("Roman lesen"))
        .collect();
    let lex = lexikon();
    let counter = Zaehler {
        inner: &lex,
        analysis: std::cell::Cell::new(0),
        synthese: std::cell::Cell::new(0),
        synth_ns: std::cell::Cell::new(0),
    };
    let mut findings_je_family: BTreeMap<String, u64> = BTreeMap::new();
    let t0 = Instant::now();
    for text in &texte {
        for (_, absatz) in paragraphs(text) {
            let (_, findings) = crate::check_text(absatz, Region::De, &counter, 0);
            for b in &findings {
                let familie = crate::rules::RULES
                    .get(b.rule as usize)
                    .map_or("?", |r| r.family);
                *findings_je_family.entry(familie.to_string()).or_insert(0) += 1;
            }
        }
    }
    let total_ns = u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX);
    let befunde: Vec<String> = findings_je_family
        .iter()
        .map(|(f, n)| format!("\"{f}\": {n}"))
        .collect();
    println!(
        "{{\"format\": \"w7-m5a3-lexik-zaehlung\", \"analyse_aufrufe\": {}, \"synthese_aufrufe\": {}, \"synthese_ms\": {:.1}, \"gesamt_ms\": {:.1}, \"befunde_je_familie\": {{{}}}}}",
        counter.analysis.get(),
        counter.synthese.get(),
        counter.synth_ns.get() as f64 / 1e6,
        total_ns as f64 / 1e6,
        befunde.join(", ")
    );
}
