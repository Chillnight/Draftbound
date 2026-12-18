// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Begrenzter Analyse-Cache (G-56: Grenzen nach Einträgen
// UND Bytes, Befund M0-G1A 6.5). Verdrängung FIFO (ältester Eintrag zuerst). Grenzen: CORE_LIMITS.lexical_cache_entries
// und CORE_LIMITS.lexical_cache_bytes. Bytes sind eine Schätzung des Heap-Bedarfs je Eintrag:
//   ENTRY_OVERHEAD_BYTES (96) + Schlüssellänge + Σ je Kandidat (CANDIDATE_OVERHEAD_BYTES (48) + Länge lemma + Länge tag).
// Ein Eintrag, der allein die Bytegrenze sprengen würde, wird nicht gespeichert (Rückgabe false).
// Komplexität: get O(|Schlüssel|) im Mittel; insert O(|Schlüssel| + verdrängte Einträge) (amortisiert O(1)).
use super::synth_cache::FnvHasher;
use crate::contract::{WordAnalysis, CORE_LIMITS};
use std::collections::{HashMap, VecDeque};
use std::hash::BuildHasherDefault;

/// OPT-1: FNV-1a statt des Standard-Hashs (SipHash) für die kurzen Wortschlüssel. Der Zwischenspeicher sucht nur nach einzelnen
/// Schlüsseln und iteriert nie über die Tabelle; die Verdrängung läuft über die FIFO-Reihenfolge (order). Das Ergebnis hängt
/// daher nicht von der Hash-Funktion ab.
type Fnv = BuildHasherDefault<FnvHasher>;

/// Konstanter Aufwand je Eintrag (Hash-Eintrag, Warteschlangenplatz, Rc-Kopf, Ergebnisstruktur).
pub const ENTRY_OVERHEAD_BYTES: usize = 96;
/// Konstanter Aufwand je Kandidat (Candidate-Struktur, Rc-Köpfe von lemma und tag).
pub const CANDIDATE_OVERHEAD_BYTES: usize = 48;

/// Geschätzte Bytes eines Eintrags (siehe Kopfkommentar).
pub fn entry_bytes(key_len: usize, value: &WordAnalysis) -> usize {
    let cands: usize = value
        .candidates
        .iter()
        .map(|c| CANDIDATE_OVERHEAD_BYTES + c.lemma.len() + c.tag.len())
        .sum();
    ENTRY_OVERHEAD_BYTES + key_len + cands
}

#[derive(Default)]
pub struct AnalysisCache {
    map: HashMap<Vec<u8>, (WordAnalysis, usize), Fnv>,
    order: VecDeque<Vec<u8>>,
    bytes: usize,
}

impl AnalysisCache {
    pub fn new() -> AnalysisCache {
        AnalysisCache::default()
    }

    /// Kopie des Ergebnisses (WordAnalysis teilt die Kandidatenliste über Rc).
    pub fn get(&self, key: &[u8]) -> Option<WordAnalysis> {
        self.map.get(key).map(|(value, _)| value.clone())
    }

    /// Speichert mit den Grenzen aus CORE_LIMITS.
    pub fn insert(&mut self, key: Vec<u8>, value: WordAnalysis) -> bool {
        self.insert_with_limits(
            key,
            value,
            CORE_LIMITS.lexical_cache_entries,
            CORE_LIMITS.lexical_cache_bytes,
        )
    }

    /// Speichert und verdrängt FIFO, bis beide Grenzen eingehalten sind.
    pub fn insert_with_limits(
        &mut self,
        key: Vec<u8>,
        value: WordAnalysis,
        max_entries: usize,
        max_bytes: usize,
    ) -> bool {
        let size = entry_bytes(key.len(), &value);
        if max_entries == 0 || size > max_bytes {
            return false;
        }
        if self.map.contains_key(&key) {
            return true;
        }
        while self.map.len() + 1 > max_entries || self.bytes.saturating_add(size) > max_bytes {
            match self.order.pop_front() {
                Some(old) => {
                    if let Some((_, old_bytes)) = self.map.remove(&old) {
                        self.bytes = self.bytes.saturating_sub(old_bytes);
                    }
                }
                None => break,
            }
        }
        self.bytes = self.bytes.saturating_add(size);
        self.order.push_back(key.clone());
        self.map.insert(key, (value, size));
        true
    }

    /// Leert den Cache (bei jeder Änderung der Deklarationen, M2-C2).
    pub fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.bytes = 0;
    }

    /// Anzahl gespeicherter Einträge (Prüfung in Tests).
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.map.len()
    }

    /// Geschätzte Bytes aller gespeicherten Einträge (Prüfung in Tests).
    #[cfg(test)]
    pub fn bytes(&self) -> usize {
        self.bytes
    }
}
