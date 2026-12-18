// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Lesende Lexiksicht des Kerns (M1-C1).
// Ersetzt den Platzhalter. Öffentlich: CoreLexicon (from_buffers, impl Lexicon), features(tag) → Features.
// Analysen (Vorbild language-engine/german-syntax.mjs Z. 147-160 mit Satzanfang-Kleinschreibung):
//   1. exakte Oberfläche gegen das Wörterbuch (german_pos_dict, Quelle Morphology, höchstens 64 Treffer),
//   2. bei sentence_initial und Großbuchstabe am Anfang (Kategorie Lu): zusätzlich die kleingeschriebene Form
//      (Flag FROM_LOWERCASED); beide Lesarten vorhanden ⇒ CAPITALISATION_AMBIGUOUS an allen Kandidaten,
//   3. Seed/Delta (Quelle Reviewed) exakt nach Oberfläche, Regionsfilter wie JS (Region nur, wenn Regionsmaske ≠ 0).
// Reihenfolge wie die JS-Referenz: Wörterbuch, kleingeschrieben, reviewed. Keine Deduplizierung (wie JS).
// Begrenzungen: Token über 80 UTF-16-Einheiten ⇒ keine Kandidaten, TOO_LONG|UNKNOWN_WORD; über 64 Kandidaten ⇒
// auf 64 gekürzt, TRUNCATED. Ohne Kandidaten ⇒ UNKNOWN_WORD. Keine Valenz- und historischen Daten (PM N-9).
// Komplexität: Analyse O(L + k·T) je Lesart (k ≤ 64, T Tiefe), Cache O(1) im Mittel; Speicher je Eintrag siehe cache.rs.
mod cache;
mod case_tables;
pub mod cfsa2;
pub mod declared;
mod derived;
mod ergaenzung;
pub mod features;
mod fold;
mod kompositum;
mod morph;
pub(crate) mod nfc;
mod nfc_tables;
mod reviewed;
mod synth_cache;
#[cfg(test)]
mod synth_cache_tests;
mod unicode_lu;

#[cfg(test)]
mod declared_tests;
#[cfg(test)]
mod tests;

pub use features::{features, Features};

use crate::contract::{
    analysis_flags, candidate_flags, Candidate, Lexicon, Region, Source, WordAnalysis, CORE_LIMITS,
};
/// PERF-1b (nur Messung, Feature profil): Anzahl der Fehlgriffe des Analysespeichers und ihre Rechenzeit (ns).
#[cfg(feature = "profil")]
pub static PROFIL_FEHLGRIFFE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[cfg(feature = "profil")]
pub static PROFIL_COMPUTE_NS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::rc::Rc;

/// Lexikform eines Wortes (GL-C1, N1, GLE-10): NFC, sofern der Text Zeichen ab U+0300 enthält. Text unter U+0300 ist unter
/// NFC unverändert (Test gl_c1_text_unter_u0300_ist_nfc_invariant), reines ASCII erst recht. Positionen bleiben beim
/// Aufrufer im Originaltext (CONTEXT-DATENVERTRAG §2.4); diese Form dient nur Lexikabfragen.
pub(crate) fn lookup_form(word: &str) -> Cow<'_, str> {
    // Zeichen ab U+0300 beginnen mit einem Leitbyte ab 0xCC; Fortsetzungsbytes liegen unter 0xC0, alle übrigen Zeichen
    // haben kein solches Byte. Der Bytetest ist deshalb gleichwertig zur Zeichenprüfung und läuft ohne Dekodierung.
    if word.as_bytes().iter().any(|&b| b >= 0xCC) {
        Cow::Owned(nfc::nfc(word))
    } else {
        Cow::Borrowed(word)
    }
}

/// FNV-1a 32-Bit über Bytes mit wählbarer Ausgangsbasis (Kennung und Paritätsprüfung; kein Sicherheitszweck).
pub fn fnv1a32(bytes: &[u8], base: u32) -> u32 {
    let mut h = base;
    for &b in bytes {
        h ^= b as u32;
        h = h.wrapping_mul(16_777_619);
    }
    h
}

/// Ausgangsbasis der Kennung (FNV-1a Standard).
pub const FNV_BASIS_STANDARD: u32 = 0x811c_9dc5;

/// Kennwert „keine Region“ des Synthesespeichers vor der ersten Analyse (M5-A5).
const REGION_KEINE: u8 = u8::MAX;

/// Lexik des Kerns: Wörterbuch (CFSA2), Synthese (CFSA2), Seed/Delta-Index und Analyse-Cache.
pub struct CoreLexicon {
    dict: cfsa2::Cfsa2,
    synth: cfsa2::Cfsa2,
    reviewed: reviewed::ReviewedIndex,
    /// Basisrevision (Wörterbuch, Synthese, Seed/Delta) ohne Deklarationen.
    base_revision: String,
    /// Gesamtrevision: Basisrevision plus Inhaltshash der Deklarationen (M2-C2, Auflage A1).
    revision: String,
    /// Deklarierte Wörter (M2-C2, F2-03); leer, solange nichts übergeben wurde.
    declared: declared::DeclaredSet,
    cache: RefCell<cache::AnalysisCache>,
    /// Zwischenspeicher der Synthese (M5-A5): je Lemma und Tag, geleert bei set_declared und bei einem Regionswechsel.
    synth_cache: RefCell<synth_cache::SynthCache>,
    /// Region der letzten Analyse (M5-A5); REGION_KEINE vor der ersten Analyse. Ein Wechsel leert den Synthesespeicher.
    synth_region: Cell<u8>,
}

impl CoreLexicon {
    /// Lädt die Lexik einmal. Die Puffer gehen in den Besitz des Kerns über.
    /// Fehlercodes: −1 Wörterbuch (Kopf/Format), −2 Synthese, −3 Seed/Delta-Zeilen.
    pub fn from_buffers(dict: Vec<u8>, synth: Vec<u8>, reviewed: Vec<u8>) -> Result<Self, i32> {
        let base_revision = format!(
            "w7-lexical-1|{:08x}|{:08x}|{:08x}",
            fnv1a32(&dict, FNV_BASIS_STANDARD),
            fnv1a32(&synth, FNV_BASIS_STANDARD),
            fnv1a32(&reviewed, FNV_BASIS_STANDARD)
        );
        let dict_fsa = cfsa2::Cfsa2::new(dict).map_err(|_| -1)?;
        let synth_fsa = cfsa2::Cfsa2::new(synth).map_err(|_| -2)?;
        let reviewed_index = reviewed::parse(&reviewed).map_err(|_| -3)?;
        let declared = declared::DeclaredSet::empty();
        let revision = format!("{}|decl:{}", base_revision, declared.revision());
        Ok(CoreLexicon {
            dict: dict_fsa,
            synth: synth_fsa,
            reviewed: reviewed_index,
            base_revision,
            revision,
            declared,
            cache: RefCell::new(cache::AnalysisCache::new()),
            synth_cache: RefCell::new(synth_cache::SynthCache::new()),
            synth_region: Cell::new(REGION_KEINE),
        })
    }

    /// Setzt die deklarierten Wörter (Zeilenpuffer, siehe declared.rs). Der Analysecache wird geleert.
    /// Bei einem Fehler bleibt der bisherige Stand aktiv (Rückgabe: negativer Code aus declared::codes).
    pub fn set_declared(&mut self, buf: &[u8]) -> Result<(), i32> {
        let set = declared::DeclaredSet::parse(buf)?;
        self.revision = format!("{}|decl:{}", self.base_revision, set.revision());
        self.declared = set;
        self.cache.borrow_mut().clear();
        self.synth_cache.borrow_mut().leeren();
        Ok(())
    }

    /// Inhaltsrevision der Deklarationen (16 Hex-Zeichen).
    pub fn declared_revision(&self) -> &str {
        self.declared.revision()
    }

    /// Anzahl deklarierter Schlüssel (Diagnose).
    pub fn declared_len(&self) -> usize {
        self.declared.len()
    }

    /// Anzahl der Seed/Delta-Zeilen (Diagnose).
    pub fn reviewed_rows(&self) -> usize {
        self.reviewed.rows()
    }

    /// Analyse ohne Cache (Kern der Regeln; siehe Kopfkommentar).
    /// Rest von analyze für eine feste Lexikform (GL-C1, N1): Deklarationen, Längengrenze der Rohform, Zwischenspeicher.
    /// `word` ist das Original (für die Längengrenze), `form` die Lexikform (NFC).
    #[inline(always)]
    fn analyze_form(
        &self,
        word: &str,
        form: &str,
        sentence_initial: bool,
        region: Region,
        checked: bool,
    ) -> WordAnalysis {
        // M2-C2: Deklarationen zuerst (wie resolveLexiconEntry in der JS-Referenz); deklarierte Wörter haben keine Kandidaten.
        if self.declared.lookup(form).is_some() {
            return WordAnalysis {
                candidates: Rc::from(Vec::new()),
                flags: analysis_flags::DECLARED,
            };
        }
        // Die UTF-16-Länge ist höchstens die UTF-8-Länge; unter der Grenze in Bytes entfällt die Zählung (Ergebnis gleich).
        if word.len() > CORE_LIMITS.word_utf16 && morph::utf16_len(word) > CORE_LIMITS.word_utf16 {
            return WordAnalysis {
                candidates: Rc::from(Vec::new()),
                flags: analysis_flags::TOO_LONG | analysis_flags::UNKNOWN_WORD,
            };
        }
        let mut key: Vec<u8> = Vec::with_capacity(form.len() + 1);
        key.extend_from_slice(form.as_bytes());
        key.push((sentence_initial as u8) | ((region as u8) << 1));
        if !checked {
            if let Some(hit) = self.cache.borrow().get(&key) {
                return hit;
            }
        }
        #[cfg(feature = "profil")]
        let t0 = std::time::Instant::now();
        let value = self.compute(form, sentence_initial, region);
        #[cfg(feature = "profil")]
        {
            PROFIL_FEHLGRIFFE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            PROFIL_COMPUTE_NS.fetch_add(
                t0.elapsed().as_nanos() as u64,
                std::sync::atomic::Ordering::Relaxed,
            );
        }
        self.cache.borrow_mut().insert(key, value.clone());
        value
    }

    fn compute(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis {
        if morph::utf16_len(word) > CORE_LIMITS.word_utf16 {
            return WordAnalysis {
                candidates: Rc::from(Vec::new()),
                flags: analysis_flags::TOO_LONG | analysis_flags::UNKNOWN_WORD,
            };
        }
        let mut cands: Vec<Candidate> = Vec::new();
        let exact = morph::lookup(&self.dict, word);
        let exact_readings = exact.len();
        for a in exact {
            cands.push(Candidate {
                lemma: a.lemma,
                tag: a.tag,
                source: Source::Morphology,
                regions: 0,
                flags: 0,
            });
        }
        let mut lowered_readings = 0usize;
        if sentence_initial {
            if let Some(first) = word.chars().next() {
                if unicode_lu::is_lu(first) {
                    let mut lowered = String::with_capacity(word.len());
                    lowered.extend(first.to_lowercase());
                    lowered.push_str(&word[first.len_utf8()..]);
                    let found = morph::lookup(&self.dict, &lowered);
                    lowered_readings = found.len();
                    for a in found {
                        cands.push(Candidate {
                            lemma: a.lemma,
                            tag: a.tag,
                            source: Source::Morphology,
                            regions: 0,
                            flags: candidate_flags::FROM_LOWERCASED,
                        });
                    }
                }
            }
        }
        let mut reviewed_readings = 0usize;
        for e in self.reviewed.get(word) {
            if e.regions != 0 && (e.regions & region.bit()) == 0 {
                continue;
            }
            reviewed_readings += 1;
            cands.push(Candidate {
                lemma: e.lemma.clone(),
                tag: e.tag.clone(),
                source: Source::Reviewed,
                regions: e.regions,
                flags: 0,
            });
        }
        // Paket 17 (Lexikon): bekannte Komposita des Alltags, die das Wörterbuch nicht führt (ergaenzung.rs); Lesarten des Grundworts.
        if cands.is_empty() {
            for (lemma, tag) in ergaenzung::bekannte_komposita(&self.dict, word) {
                cands.push(Candidate {
                    lemma: Rc::from(lemma.as_str()),
                    tag: Rc::from(tag.as_str()),
                    source: Source::Morphology,
                    regions: 0,
                    flags: 0,
                });
            }
        }
        // Paket 17 (Lexikon): fälschlich geführte Lesarten streichen (ergaenzung.rs).
        ergaenzung::streiche_lesarten(word, &mut cands);
        // Paket 10 (Punkt 7, Schweizer Schreibung): In der Region Schweiz steht „ss“ für „ß“ (liess = ließ, hiess, stiess).
        // Ein Wort ohne Lexikonanalyse wird zusätzlich mit „ß“ an einer oder mehreren ss-Stellen nachgeschlagen; gezählt
        // werden nur Wörterbuchtreffer dieser Schreibung. Andere Regionen und Wörter mit Analyse bleiben unverändert.
        if region == Region::Ch && cands.is_empty() && word.contains("ss") {
            let mut formen = ch_ss_varianten(word);
            if sentence_initial {
                if let Some(first) = word.chars().next() {
                    if unicode_lu::is_lu(first) {
                        let mut lowered = String::with_capacity(word.len());
                        lowered.extend(first.to_lowercase());
                        lowered.push_str(&word[first.len_utf8()..]);
                        formen.extend(ch_ss_varianten(&lowered));
                    }
                }
            }
            for v in formen {
                for a in morph::lookup(&self.dict, &v) {
                    cands.push(Candidate {
                        lemma: a.lemma,
                        tag: a.tag,
                        source: Source::Morphology,
                        regions: 0,
                        flags: 0,
                    });
                }
            }
        }
        let mut flags = 0u16;
        if sentence_initial && lowered_readings > 0 && exact_readings + reviewed_readings > 0 {
            for c in cands.iter_mut() {
                c.flags |= candidate_flags::CAPITALISATION_AMBIGUOUS;
            }
        }
        if cands.len() > CORE_LIMITS.candidates_per_word {
            cands.truncate(CORE_LIMITS.candidates_per_word);
            flags |= analysis_flags::TRUNCATED;
        }
        if cands.is_empty() {
            flags |= analysis_flags::UNKNOWN_WORD;
        }
        WordAnalysis {
            candidates: Rc::from(cands),
            flags,
        }
    }

    /// Stand des Synthesespeichers (Einträge, geschätzte Bytes); nur für Tests (M5-A5).
    #[cfg(test)]
    pub(crate) fn synth_cache_state(&self) -> (usize, usize) {
        self.synth_cache.borrow().state()
    }

    /// Zähler des Synthesespeichers (M5-A5, nur Messung; Cargo-Feature profil).
    #[cfg(feature = "profil")]
    pub fn synth_stats(&self) -> synth_cache::SynthStat {
        self.synth_cache.borrow().stat()
    }

    /// Cache-Stand (Einträge, geschätzte Bytes); nur für Tests und Speicherprüfung.
    #[cfg(test)]
    pub(crate) fn cache_stats(&self) -> (usize, usize) {
        let c = self.cache.borrow();
        (c.len(), c.bytes())
    }
}

/// Größe des Schlüsselpuffers auf dem Stapel für den Zwischenspeicher-Treffer ohne Heap-Schlüssel (GL-C1, Runde 2).
const ANALYSE_SCHLUESSEL_STAPEL: usize = 64;

/// Paket 10 (Punkt 7): Schreibvarianten mit „ß“ zur Schweizer Schreibung „ss“. Jede nichtleere Teilmenge der ss-Stellen (höchstens
/// vier) wird durch „ß“ ersetzt; ob die Form gilt, entscheidet allein die Wörterbuchabfrage des Aufrufers.
fn ch_ss_varianten(wort: &str) -> Vec<String> {
    let stellen: Vec<usize> = wort.match_indices("ss").map(|(i, _)| i).take(4).collect();
    let mut out = Vec::new();
    for maske in 1u32..(1u32 << stellen.len()) {
        let mut s = String::with_capacity(wort.len() + 2);
        let mut von = 0usize;
        for (k, &i) in stellen.iter().enumerate() {
            if maske & (1 << k) != 0 {
                s.push_str(&wort[von..i]);
                s.push('ß');
                von = i + 2;
            }
        }
        s.push_str(&wort[von..]);
        out.push(s);
    }
    out
}

impl Lexicon for CoreLexicon {
    fn analyze(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis {
        // M5-A5: Ein Wechsel der Region leert den Synthesespeicher, bevor eine Regel die neue Region synthetisiert (Analysen
        // gehen jeder Synthese einer Prüfung voraus).
        if self.synth_region.get() != region as u8 {
            self.synth_region.set(region as u8);
            self.synth_cache.borrow_mut().leeren();
        }
        // GL-C1 (N1, Runde 2): Wörter ohne Zeichen ab U+0300 haben die NFC-Form = Wort. Kurze Wörter fragen den Zwischenspeicher
        // zuerst mit dem Schlüssel auf dem Stapel ab (kein Heap-Schlüssel, keine Deklarationsabfrage bei Treffern). Deklarierte
        // Wörter stehen nie im Zwischenspeicher, weil set_declared ihn leert. Ohne Treffer läuft der volle Weg wie bisher.
        let bytes = word.as_bytes();
        if bytes.len() < ANALYSE_SCHLUESSEL_STAPEL - 1 && !bytes.iter().any(|&b| b >= 0xCC) {
            let mut schluessel = [0u8; ANALYSE_SCHLUESSEL_STAPEL];
            schluessel[..bytes.len()].copy_from_slice(bytes);
            schluessel[bytes.len()] = (sentence_initial as u8) | ((region as u8) << 1);
            if let Some(hit) = self.cache.borrow().get(&schluessel[..bytes.len() + 1]) {
                return hit;
            }
            return self.analyze_form(word, word, sentence_initial, region, true);
        }
        // Die übrigen Wörter: mit Zeichen ab U+0300 über die NFC-Form; die Längengrenze gilt zusätzlich für die Rohform (§11a).
        if bytes.iter().any(|&b| b >= 0xCC) {
            let norm = nfc::nfc(word);
            return self.analyze_form(word, &norm, sentence_initial, region, false);
        }
        self.analyze_form(word, word, sentence_initial, region, false)
    }

    fn synthesize(&self, lemma: &str, tag: &str) -> Vec<String> {
        // M5-A5: Zwischenspeicher je Lemma und Tag. Die Synthese ist rein; Treffer und Fehlgriff liefern dieselbe Liste.
        if let Some(treffer) = self.synth_cache.borrow_mut().get(lemma, tag) {
            return treffer;
        }
        let mut formen = morph::forms(&self.synth, lemma, tag);
        if formen.is_empty() {
            // Paket 17: Nomen der Ergänzungstabelle (ergaenzung.rs), dann Grundwort eines unbekannten Kompositums.
            formen = ergaenzung::nomen_forms(lemma, tag);
        }
        if formen.is_empty() {
            formen = kompositum::formen(&self.dict, &self.synth, lemma, tag);
        }
        if formen.is_empty() {
            formen = derived::forms(&self.dict, &self.synth, lemma, tag);
        }
        self.synth_cache.borrow_mut().insert(lemma, tag, &formen);
        formen
    }

    fn revision(&self) -> &str {
        &self.revision
    }

    fn kompositum_lesarten(&self, word: &str) -> Vec<(String, String)> {
        kompositum::lesarten(&self.dict, word)
    }

    fn lemma_secured(&self, lemma: &str) -> bool {
        ergaenzung::lemma_secured(lemma)
    }

    fn derived_lesarten(&self, word: &str) -> Vec<(String, String)> {
        derived::readings(&self.dict, word)
    }

    fn dictionary_tags(&self, form: &str) -> Vec<Rc<str>> {
        // F4: the dictionary alone. Neither the declared words nor the analysis cache (whose content follows the declared
        // words and the region) are read, so the answer is the same in every state of the instance.
        morph::lookup(&self.dict, form)
            .into_iter()
            .map(|analysis| analysis.tag)
            .collect()
    }
}
