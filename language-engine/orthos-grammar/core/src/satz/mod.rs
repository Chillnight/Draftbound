// W7.5 Phase 1a: Satzgerüst im Schattenbetrieb (CONTEXT-DATENVERTRAG §4, SentenceContext). Das Gerüst wird nur auf Anforderung
// berechnet (Export satz_kontext, Laufzeitschalter set_satz_schalter, Standard aus); keine Regel liest es. Jede Fehlerlage
// ergibt Abbruch mit Grund, nie eine geratene Struktur. Leitfaden: W75-P1A-SATZGERUEST-SCHATTEN-LEITFADEN.md.
mod bau;
mod gruppen;
#[cfg(test)]
mod konflikte;
pub(crate) mod nachlauf;
pub mod rahmen;
mod rahmen_daten;
#[cfg(test)]
mod tests;
mod typen;
mod zuordnung;

pub use typen::*;

use crate::contract::{Lexicon, Region, Segmentation};
use crate::rules::families::kasus::np;
use crate::rules::sicht::SatzView;

/// Gerüst aller Sätze der Segmentierung. `text` muss derselbe (NFC-)Text sein, aus dem `seg` gebildet wurde.
pub fn analysiere(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
) -> Vec<SatzKontext> {
    let mut je_satz: Vec<Vec<usize>> = vec![Vec::new(); seg.sentences.len()];
    for (ci, c) in seg.clauses.iter().enumerate() {
        if let Some(l) = je_satz.get_mut(c.sentence as usize) {
            l.push(ci);
        }
    }
    let mut out = Vec::with_capacity(seg.sentences.len());
    for (si, satz) in seg.sentences.iter().enumerate() {
        let si32 = si as u32;
        let part_idx = &je_satz[si];
        if part_idx.is_empty() {
            continue;
        }
        let Some(stuck) = text.get(satz.start as usize..satz.end as usize) else {
            out.push(SatzKontext::leer(si32, Abort::Sicht));
            continue;
        };
        if stuck.encode_utf16().count() > MAX_UTF16 {
            out.push(SatzKontext::leer(si32, Abort::Length));
            continue;
        }
        let wortzahl: usize = part_idx.iter().map(|&ci| seg.clauses[ci].words.len()).sum();
        if wortzahl == 0 {
            continue;
        }
        if wortzahl > MAX_WOERTER {
            out.push(SatzKontext::leer(si32, Abort::Length));
            continue;
        }
        let Some(sicht) = SatzView::build(text, seg, part_idx, lex, region) else {
            out.push(SatzKontext::leer(si32, Abort::Sicht));
            continue;
        };
        let _store = np::satz_speicher_beginnen();
        out.push(bau::Bauer::neu(&sicht).build(si32, satz.terminal));
    }
    out
}
