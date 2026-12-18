// W7-GrammatikEngine PERF-1: Profilmessung je Bereich mit Profilmaske und Produktionslexik (nur Test mit Feature profil).
// Anders als profil_roman_messung (ALLE, Lexik kasus-reviewed) läuft hier die Maske der Produktion (abgeschaltete Regeln
// aus PERF_MASKE) und die Lexikdateien, die der Produktpfad lädt (PERF_LEXIK: german.dict, german_synth.dict, reviewed.txt).
// Ausgabe je Bereich: Summe (Median über die Läufe), Anteil, Speicheranforderungen (Zählallokator) und Aufrufe des Lexikons.
// Aufruf: cargo test --release --features profil --lib -- --ignored perf_profil_messung --nocapture
// Umgebung: PERF_LEXIK (Ordner), PERF_MASKE (Datei: abgeschaltete Regelindizes, durch Komma getrennt; fehlt sie, gilt ALLE),
// PERF_DS (Datensatz-Wurzel, Standard E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz), PERF_AUSGABE (JSON-Datei).
// Nur Lesen von dev/*.txt. Die Messung verändert weder Befunde noch Regeln.
use super::profil;
use crate::contract::{Lexicon, Region, WordAnalysis};
use crate::lexical::CoreLexicon;
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::Ordering;
use std::time::Instant;

/// Zählender Allokator: jede Speicheranforderung erhöht profil::ALLOKATIONEN (nur in dieser Testbinärdatei).
struct Zaehlend;

unsafe impl GlobalAlloc for Zaehlend {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        profil::ALLOKATIONEN.fetch_add(1, Ordering::Relaxed);
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, neu: usize) -> *mut u8 {
        profil::ALLOKATIONEN.fetch_add(1, Ordering::Relaxed);
        System.realloc(ptr, layout, neu)
    }
}

#[global_allocator]
static GLOBAL: Zaehlend = Zaehlend;

const LAEUFE: usize = 5;

/// Simulierter FIFO-Zwischenspeicher (nur Zählung, gleiche Verdrängung wie lexical/cache.rs; ohne Byte-Grenze).
/// Dient der Abschätzung der Trefferquote bei anderen Einträgegrenzen (Vorschlag, keine Änderung der Konstanten).
#[allow(
    dead_code,
    reason = "measurement helper for manual cache-size estimates; not every field is read in every run"
)]
struct FifoSim {
    kapazitaet: usize,
    key: std::collections::HashSet<String>,
    reihenfolge: std::collections::VecDeque<String>,
    hit: u64,
    missing: u64,
}

impl FifoSim {
    fn neu(kapazitaet: usize) -> FifoSim {
        FifoSim {
            kapazitaet,
            key: Default::default(),
            reihenfolge: Default::default(),
            hit: 0,
            missing: 0,
        }
    }
    #[allow(
        dead_code,
        reason = "measurement helper for manual cache-size estimates"
    )]
    fn zugriff(&mut self, schluessel: String) {
        if self.key.contains(&schluessel) {
            self.hit += 1;
            return;
        }
        self.missing += 1;
        while self.key.len() + 1 > self.kapazitaet {
            match self.reihenfolge.pop_front() {
                Some(old) => {
                    self.key.remove(&old);
                }
                None => break,
            }
        }
        self.reihenfolge.push_back(schluessel.clone());
        self.key.insert(schluessel);
    }
}

/// Zählt die Aufrufe von Lexicon::analyze und Lexicon::synthesize, misst die Zeit im Lexikon (Analyse und Synthese) und
/// simuliert die Trefferquote des Analysecaches (Diagnose; die Befunde bleiben unverändert).
struct Zaehler<'a> {
    inner: &'a CoreLexicon,
    analysis: std::cell::Cell<u64>,
    synthese: std::cell::Cell<u64>,
    lexik_ns: std::cell::Cell<u64>,
    words: std::cell::RefCell<std::collections::HashSet<String>>,
    sim: std::cell::RefCell<Vec<FifoSim>>,
}

impl Lexicon for Zaehler<'_> {
    fn analyze(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis {
        self.analysis.set(self.analysis.get() + 1);
        let t0 = Instant::now();
        let result = self.inner.analyze(word, sentence_initial, region);
        self.lexik_ns
            .set(self.lexik_ns.get() + u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX));
        // PERF-1b: ohne Simulation und Wortzählung im Aufruf (sie würden Allokationen der Messhülle zählen).
        result
    }
    fn synthesize(&self, lemma: &str, tag: &str) -> Vec<String> {
        self.synthese.set(self.synthese.get() + 1);
        let t0 = Instant::now();
        let ergebnis = self.inner.synthesize(lemma, tag);
        self.lexik_ns
            .set(self.lexik_ns.get() + u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX));
        ergebnis
    }
    fn revision(&self) -> &str {
        self.inner.revision()
    }
}

fn lexikon_aus_ordner(ordner: &str) -> CoreLexicon {
    let dict = std::fs::read(format!("{ordner}/german.dict")).expect("german.dict lesen");
    let synth =
        std::fs::read(format!("{ordner}/german_synth.dict")).expect("german_synth.dict lesen");
    let reviewed = std::fs::read(format!("{ordner}/reviewed.txt")).expect("reviewed.txt lesen");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Abschaltmaske aus PERF_MASKE (Regelindizes, durch Komma getrennt). Fehlt die Datei, gilt ALLE (keine Abschaltung).
fn maske() -> (crate::rules::SwitchOff, usize) {
    let text = std::env::var("PERF_MASKE")
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .unwrap_or_default();
    let mut woerter = vec![0u32; crate::rules::RULES.len().div_ceil(32)];
    let mut anzahl = 0usize;
    for part in text.split(',').map(str::trim).filter(|t| !t.is_empty()) {
        let i: usize = part.parse().expect("Regelindex");
        woerter[i / 32] |= 1 << (i % 32);
        anzahl += 1;
    }
    (crate::rules::SwitchOff::aus_woertern(woerter), anzahl)
}

/// Absätze mit Byte-Offset im Originaltext (wie profil_tests.rs).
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
fn perf_profil_messung() {
    let ds = std::env::var("PERF_DS")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let lexik = std::env::var("PERF_LEXIK")
        .expect("PERF_LEXIK setzen (Ordner mit german.dict, german_synth.dict, reviewed.txt)");
    let (switch_off, abgeschaltet) = maske();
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
    let mut paragraphs_alle: Vec<&str> = Vec::new();
    for text in &texte {
        for (_, paragraph) in paragraphs(text) {
            paragraphs_alle.push(paragraph);
        }
    }
    let woerter: usize = texte.iter().map(|t| t.split_whitespace().count()).sum();
    let lex = lexikon_aus_ordner(&lexik);
    let mut sums_runs: Vec<[u64; profil::BEREICHE]> = Vec::new();
    let mut allok_laeufe: Vec<[u64; profil::BEREICHE]> = Vec::new();
    let mut under_runs: Vec<[u64; profil::UNTER_ANZAHL]> = Vec::new();
    let mut total_runs: Vec<u64> = Vec::new();
    let mut allok_gesamt_laeufe: Vec<u64> = Vec::new();
    let mut findings_runs: Vec<u64> = Vec::new();
    let mut lex_runs: Vec<(u64, u64)> = Vec::new();
    let mut sim_last: Vec<(usize, u64, u64)> = Vec::new();
    let mut distinkt = 0usize;
    // PERF-1b: Fehlgriffe des Analysespeichers und ihre Rechenzeit im letzten Lauf (Zähler der Lexik, Feature profil).
    let mut lex_missing_last: (u64, u64) = (0, 0);
    for lauf in 0..=LAEUFE {
        let _ = profil::entnehmen();
        let fehl0 = crate::lexical::PROFIL_FEHLGRIFFE.load(Ordering::Relaxed);
        let compute0 = crate::lexical::PROFIL_COMPUTE_NS.load(Ordering::Relaxed);
        let counter = Zaehler {
            inner: &lex,
            analysis: std::cell::Cell::new(0),
            synthese: std::cell::Cell::new(0),
            lexik_ns: std::cell::Cell::new(0),
            words: Default::default(),
            sim: std::cell::RefCell::new(vec![
                FifoSim::neu(20_000),
                FifoSim::neu(40_000),
                FifoSim::neu(80_000),
            ]),
        };
        let mut sums = [0u64; profil::BEREICHE];
        let mut allok = [0u64; profil::BEREICHE];
        let mut under = [0u64; profil::UNTER_ANZAHL];
        let mut befunde = 0u64;
        let allok0 = profil::allokationen();
        let t0 = Instant::now();
        for absatz in &paragraphs_alle {
            let (_seg, findings) = crate::check_text_with(
                absatz,
                Region::De,
                &counter,
                &switch_off,
                crate::rules::EPOCHE_MODERN,
            );
            befunde += findings.len() as u64;
            let e = profil::entnehmen();
            for (k, v) in e.summen.iter().enumerate() {
                sums[k] = sums[k].saturating_add(*v);
            }
            for (k, v) in e.allok.iter().enumerate() {
                allok[k] = allok[k].saturating_add(*v);
            }
            for (k, v) in e.unter.iter().enumerate() {
                under[k] = under[k].saturating_add(*v);
            }
        }
        let total = u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX);
        let allok_gesamt = profil::allokationen().wrapping_sub(allok0);
        if lauf == 0 {
            continue; // Aufwärmlauf, verworfen
        }
        sums[profil::LEXIK] = counter.lexik_ns.get();
        sums_runs.push(sums);
        allok_laeufe.push(allok);
        under_runs.push(under);
        total_runs.push(total);
        allok_gesamt_laeufe.push(allok_gesamt);
        findings_runs.push(befunde);
        lex_runs.push((counter.analysis.get(), counter.synthese.get()));
        lex_missing_last = (
            crate::lexical::PROFIL_FEHLGRIFFE.load(Ordering::Relaxed) - fehl0,
            (crate::lexical::PROFIL_COMPUTE_NS.load(Ordering::Relaxed) - compute0) / 1000,
        );
        sim_last = counter
            .sim
            .borrow()
            .iter()
            .map(|s| (s.kapazitaet, s.hit, s.missing))
            .collect();
        distinkt = counter.words.borrow().len();
    }

    let mediane: Vec<u64> = (0..profil::BEREICHE)
        .map(|k| median(sums_runs.iter().map(|s| s[k]).collect()))
        .collect();
    let summe_alle: u64 = mediane.iter().sum();
    let d1 = mediane[profil::D1].max(1);
    let mut ranges = String::new();
    for (k, ns) in mediane.iter().enumerate() {
        let anteil = *ns as f64 / summe_alle.max(1) as f64 * 100.0;
        let allok_k = median(allok_laeufe.iter().map(|s| s[k]).collect());
        let komma = if k + 1 < mediane.len() { "," } else { "" };
        ranges.push_str(&format!(
            "    {{\"name\": \"{}\", \"summe_median_ms\": {:.3}, \"anteil_an_summe_pct\": {:.2}, \"relativ_zu_d1_pct\": {:.2}, \"allokationen_median\": {allok_k}}}{komma}\n",
            profil::NAMEN[k],
            *ns as f64 / 1e6,
            anteil,
            *ns as f64 / d1 as f64 * 100.0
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
    let (analyse, synthese) = lex_runs.last().copied().unwrap_or((0, 0));
    let (missing_n, missing_us) = lex_missing_last;
    let mut sim_json = String::new();
    for (i, (kap, treffer, fehl)) in sim_last.iter().enumerate() {
        let komma = if i + 1 < sim_last.len() { "," } else { "" };
        let quote = *treffer as f64 / (*treffer + *fehl).max(1) as f64 * 100.0;
        sim_json.push_str(&format!("    {{\"kapazitaet\": {kap}, \"treffer\": {treffer}, \"fehl\": {fehl}, \"trefferquote_pct\": {quote:.2}}}{komma}\n"));
    }
    let json = format!(
        "{{\n  \"format\": \"w7-perf-1-profil\",\n  \"formatVersion\": 2,\n  \"maske_abgeschaltet\": {abgeschaltet},\n  \"regeln\": {},\n  \"laeufe\": {LAEUFE},\n  \"absaetze\": {},\n  \"woerter\": {woerter},\n  \"distinkte_woerter\": {distinkt},\n  \"befunde_median\": {},\n  \"gesamt_median_ms\": {:.3},\n  \"allokationen_gesamt_median\": {},\n  \"lexik_analyse_aufrufe\": {analyse},\n  \"lexik_synthese_aufrufe\": {synthese},\n  \"lexik_fehlgriffe_letzter_lauf\": {missing_n},\n  \"lexik_fehlgriff_rechenzeit_us_letzter_lauf\": {missing_us},\n  \"cache_simulation\": [\n{sim_json}  ],\n  \"bereiche\": [\n{ranges}  ],\n  \"unterbereiche\": [\n{under_json}  ]\n}}\n",
        crate::rules::RULES.len(),
        paragraphs_alle.len(),
        median(findings_runs),
        median(total_runs) as f64 / 1e6,
        median(allok_gesamt_laeufe),
    );
    println!("{json}");
    if let Ok(pfad) = std::env::var("PERF_AUSGABE") {
        std::fs::write(&pfad, &json).expect("Ausgabe schreiben");
    }
}

/// Diagnose (PERF-1): Zeit der Segmentierung (Eingangsnormalisierung und Satz-/Teilsatzschnitt) über den Korpus, getrennt
/// von der Befundprüfung. Aufruf: cargo test --release --features profil_unter --lib -- --ignored perf_segment_messung --nocapture
#[test]
#[ignore]
fn perf_segment_messung() {
    let ds = std::env::var("PERF_DS")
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
    let mut absaetze_alle: Vec<&str> = Vec::new();
    for text in &texte {
        for (_, absatz) in paragraphs(text) {
            absaetze_alle.push(absatz);
        }
    }
    let mut runs: Vec<u64> = Vec::new();
    let mut nfc_runs: Vec<u64> = Vec::new();
    for lauf in 0..=LAEUFE {
        let t0 = Instant::now();
        let mut n = 0usize;
        for absatz in &absaetze_alle {
            n += crate::segmentiere(absatz).tokens.len();
        }
        let ns = u64::try_from(t0.elapsed().as_nanos()).unwrap_or(u64::MAX);
        let t1 = Instant::now();
        let mut m = 0usize;
        for absatz in &absaetze_alle {
            m += usize::from(crate::lexical::nfc::eingang(absatz).is_some());
        }
        let ns2 = u64::try_from(t1.elapsed().as_nanos()).unwrap_or(u64::MAX);
        if lauf > 0 {
            runs.push(ns);
            nfc_runs.push(ns2);
        }
        let _ = (n, m);
    }
    println!("SEGMENT_MEDIAN_MS {:.3}", median(runs) as f64 / 1e6);
    println!("NFC_EINGANG_MEDIAN_MS {:.3}", median(nfc_runs) as f64 / 1e6);
}
