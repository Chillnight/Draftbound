// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Zwischenspeicher der Synthese (M5-A5): Ergebnisse von
// Lexicon::synthesize je Lemma und Tag, gültig für eine Kerninstanz. Die Synthese hängt nur vom Lemma, vom Tag und dem
// Syntheseverzeichnis ab (keine Region, keine Epoche, keine Deklarationen). Deklarationen (set_declared) und ein
// Wechsel der Region leeren den Speicher trotzdem, wie vorgegeben; init erzeugt eine neue Kerninstanz mit leerem
// Speicher. Grenzen: SYNTH_CACHE_ENTRIES Einträge und SYNTH_CACHE_BYTES geschätzte Bytes. Beim Erreichen einer Grenze
// wird der Speicher vollständig geleert, nicht verdrängt. Bytes je Eintrag (Schätzung des Heap-Bedarfs):
//   SYNTH_ENTRY_BYTES (96) + Länge lemma + Länge tag + Σ je Form (SYNTH_FORM_BYTES (24) + Länge der Form).
// Zähler (Treffer, Fehlgriffe, Leerungen, Spitzen) nur mit dem Cargo-Feature profil; sonst kein Messcode.
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// FNV-1a (64 Bit) für die kurzen Schlüssel Lemma und Tag. Der Standard-Hash ist für diese Länge langsamer. Der Speicher
/// sucht und fügt nur ein, er iteriert nie über seine Tabellen, daher hängt kein Ergebnis von der Hash-Reihenfolge ab.
#[derive(Clone, Copy)]
pub struct FnvHasher(u64);

impl Default for FnvHasher {
    fn default() -> Self {
        FnvHasher(0xcbf2_9ce4_8422_2325)
    }
}

impl Hasher for FnvHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 ^= b as u64;
            self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
}

type Fnv = BuildHasherDefault<FnvHasher>;

/// Höchstzahl der Einträge je Kerninstanz.
pub const SYNTH_CACHE_ENTRIES: usize = 32_768;
/// Höchstzahl der geschätzten Bytes je Kerninstanz.
pub const SYNTH_CACHE_BYTES: usize = 8 * 1024 * 1024;
/// Konstanter Aufwand je Eintrag (Hash-Einträge, Schlüsselköpfe, Ergebnisvektor).
pub const SYNTH_ENTRY_BYTES: usize = 96;
/// Konstanter Aufwand je Form (String-Kopf).
pub const SYNTH_FORM_BYTES: usize = 24;

/// Zähler des Zwischenspeichers (nur Messung).
#[cfg(feature = "profil")]
#[derive(Default, Clone, Copy, Debug)]
pub struct SynthStat {
    pub hit: u64,
    pub fehlgriffe: u64,
    pub leerungen: u64,
    pub nicht_gespeichert: u64,
    pub spitze_eintraege: usize,
    pub spitze_bytes: usize,
    pub eintraege_jetzt: usize,
    pub bytes_jetzt: usize,
}

/// Zwischenspeicher: Lemma → Tag → Formen. Zweistufig, damit die Suche ohne Schlüsselkopie auskommt.
#[derive(Default)]
pub struct SynthCache {
    map: HashMap<String, HashMap<String, Vec<String>, Fnv>, Fnv>,
    entries: usize,
    bytes: usize,
    #[cfg(feature = "profil")]
    stat: SynthStat,
}

impl SynthCache {
    /// Leerer Speicher.
    pub fn new() -> SynthCache {
        SynthCache::default()
    }

    /// Gespeicherte Formen zu Lemma und Tag (Kopie), oder None. Zählt Treffer und Fehlgriffe (nur Messung).
    pub fn get(&mut self, lemma: &str, tag: &str) -> Option<Vec<String>> {
        let treffer = self.map.get(lemma).and_then(|tags| tags.get(tag)).cloned();
        self.zaehle_zugriff(treffer.is_some());
        treffer
    }

    /// Speichert die Formen zu Lemma und Tag. Würde der Eintrag eine Grenze überschreiten, wird vorher vollständig geleert.
    /// Ein Eintrag, der allein die Bytegrenze sprengt, wird nicht gespeichert. Ein bereits vorhandener Schlüssel bleibt
    /// unverändert (die Synthese ist rein, der Wert wäre derselbe).
    pub fn insert(&mut self, lemma: &str, tag: &str, forms: &[String]) {
        if self
            .map
            .get(lemma)
            .is_some_and(|tags| tags.contains_key(tag))
        {
            return;
        }
        let groesse = SYNTH_ENTRY_BYTES
            + lemma.len()
            + tag.len()
            + forms
                .iter()
                .map(|f| SYNTH_FORM_BYTES + f.len())
                .sum::<usize>();
        if groesse > SYNTH_CACHE_BYTES {
            self.zaehle_nicht_gespeichert();
            return;
        }
        if self.entries + 1 > SYNTH_CACHE_ENTRIES || self.bytes + groesse > SYNTH_CACHE_BYTES {
            self.leeren();
        }
        let kopie = forms.to_vec();
        match self.map.get_mut(lemma) {
            Some(tags) => {
                tags.insert(tag.to_string(), kopie);
            }
            None => {
                let mut tags: HashMap<String, Vec<String>, Fnv> = HashMap::default();
                tags.insert(tag.to_string(), kopie);
                self.map.insert(lemma.to_string(), tags);
            }
        }
        self.entries += 1;
        self.bytes += groesse;
        self.zaehle_spitze();
    }

    /// Leert den Speicher vollständig (Deklarationen, Regionswechsel und Grenzen). Ein leerer Speicher bleibt unverändert.
    pub fn leeren(&mut self) {
        if self.entries > 0 {
            self.zaehle_leerung();
        }
        self.map.clear();
        self.entries = 0;
        self.bytes = 0;
    }

    /// Stand (Einträge, geschätzte Bytes); nur für Tests.
    #[cfg(test)]
    pub fn state(&self) -> (usize, usize) {
        (self.entries, self.bytes)
    }

    /// Zählerstand (nur Messung).
    #[cfg(feature = "profil")]
    pub fn stat(&self) -> SynthStat {
        SynthStat {
            eintraege_jetzt: self.entries,
            bytes_jetzt: self.bytes,
            ..self.stat
        }
    }

    #[cfg(feature = "profil")]
    fn zaehle_zugriff(&mut self, treffer: bool) {
        if treffer {
            self.stat.hit += 1;
        } else {
            self.stat.fehlgriffe += 1;
        }
    }

    #[cfg(not(feature = "profil"))]
    fn zaehle_zugriff(&mut self, _treffer: bool) {}

    #[cfg(feature = "profil")]
    fn zaehle_leerung(&mut self) {
        self.stat.leerungen += 1;
    }

    #[cfg(not(feature = "profil"))]
    fn zaehle_leerung(&mut self) {}

    #[cfg(feature = "profil")]
    fn zaehle_nicht_gespeichert(&mut self) {
        self.stat.nicht_gespeichert += 1;
    }

    #[cfg(not(feature = "profil"))]
    fn zaehle_nicht_gespeichert(&mut self) {}

    #[cfg(feature = "profil")]
    fn zaehle_spitze(&mut self) {
        self.stat.spitze_eintraege = self.stat.spitze_eintraege.max(self.entries);
        self.stat.spitze_bytes = self.stat.spitze_bytes.max(self.bytes);
    }

    #[cfg(not(feature = "profil"))]
    fn zaehle_spitze(&mut self) {}
}
