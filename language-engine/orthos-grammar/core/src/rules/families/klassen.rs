// W7-GrammatikEngine: Wortklassen je Satz für die Familien STIL und HINWEIS (GL-5 Runde 2, Laufzeit), vorbehaltlich C0.
// Ein Speicherblock mit den kleingeschriebenen Wortformen eines Satzes und je Wort ein Bitfeld der Listen. Die Tabelle der
// Listen ist ein Hash-Index (gl5index.rs) und wird einmal je Prozess gebaut (OnceLock). Je Wort genau ein Nachschlagen; danach prüft
// jede Regel nur noch Bits statt eine Liste je Regel zu durchsuchen. Die Listen selbst bleiben in stil.rs, stil_gl5.rs und
// hinweis_gl5.rs (eigenformuliert, Fachurteil G27). Die Bedeutung der Prüfungen ist unverändert.
use super::super::words::Wd;
use super::gl5index::{Karte, Prefilter};
use super::hinweis_gl5::{HOMOPHONE, MINIMALPAARE};
use super::stil::{
    ARCHAISMEN, BEGLEITER, DIALEKTWOERTER, ELATIV_BEGLEITER, ELATIV_NOMEN, FUELLWOERTER,
    FUNKTIONSVERBGEFUEGE, FUNKTIONSWOERTER, HYPERBELN, KONJUNKTIONEN, LITOTES, MODALPARTIKELN,
    UMGANGSSPRACHE, WUERDE_FORMEN,
};
use super::stil_gl5::ANGLIZISMEN;
use std::sync::OnceLock;

pub const F_FUNKTION: u32 = 1 << 0;
pub const F_WUERDE: u32 = 1 << 1;
pub const F_FUELL: u32 = 1 << 2;
pub const F_MODAL: u32 = 1 << 3;
pub const F_ELATIV_BEG: u32 = 1 << 4;
pub const F_ELATIV_NOMEN: u32 = 1 << 5;
pub const F_HYPERBEL: u32 = 1 << 6;
pub const F_ARCHAISMUS: u32 = 1 << 7;
pub const F_DIALEKT: u32 = 1 << 8;
pub const F_UMGANG: u32 = 1 << 9;
pub const F_KONJ: u32 = 1 << 10;
pub const F_BEGLEITER: u32 = 1 << 11;
pub const F_ANGLI: u32 = 1 << 12;
/// Erstes Wort einer Funktionsverbgefüge-Folge.
pub const F_FV_START: u32 = 1 << 13;
/// Erstes Wort einer Litotes-Folge.
pub const F_LITOTES_START: u32 = 1 << 14;
/// Falsches Wort eines Minimalpaares (HINWEIS-0004).
pub const F_PAAR_MIN: u32 = 1 << 15;
/// Falsches Wort eines Homophons (HINWEIS-0005).
pub const F_PAAR_HOM: u32 = 1 << 16;

/// Tabelle (Wort, Bitfeld). Gleiche Wörter aus mehreren Listen werden verodert.
fn karte() -> &'static Karte<u32> {
    static KARTE: OnceLock<Karte<u32>> = OnceLock::new();
    KARTE.get_or_init(|| {
        let mut v: Vec<(&'static str, u32)> = Vec::new();
        for &w in FUNKTIONSWOERTER {
            v.push((w, F_FUNKTION));
        }
        for &w in WUERDE_FORMEN {
            v.push((w, F_WUERDE));
        }
        for &w in FUELLWOERTER {
            v.push((w, F_FUELL));
        }
        for &w in MODALPARTIKELN {
            v.push((w, F_MODAL));
        }
        for &w in ELATIV_BEGLEITER {
            v.push((w, F_ELATIV_BEG));
        }
        for &w in ELATIV_NOMEN {
            v.push((w, F_ELATIV_NOMEN));
        }
        for &w in HYPERBELN {
            v.push((w, F_HYPERBEL));
        }
        for &w in ARCHAISMEN {
            v.push((w, F_ARCHAISMUS));
        }
        for &w in DIALEKTWOERTER {
            v.push((w, F_DIALEKT));
        }
        for &w in UMGANGSSPRACHE {
            v.push((w, F_UMGANG));
        }
        for &w in KONJUNKTIONEN {
            v.push((w, F_KONJ));
        }
        for &w in BEGLEITER {
            v.push((w, F_BEGLEITER));
        }
        for &(w, _) in ANGLIZISMEN {
            v.push((w, F_ANGLI));
        }
        for &(sequence, _) in FUNKTIONSVERBGEFUEGE {
            v.push((sequence[0], F_FV_START));
        }
        for &folge in LITOTES {
            v.push((folge[0], F_LITOTES_START));
        }
        for p in MINIMALPAARE {
            v.push((p.wrong, F_PAAR_MIN));
        }
        for p in HOMOPHONE {
            v.push((p.wrong, F_PAAR_HOM));
        }
        let mut k: Karte<u32> = Karte::default();
        for (w, bits) in v {
            *k.entry(w).or_insert(0) |= bits;
        }
        k
    })
}

/// Vorfilter der Wortklassen-Tabelle (einmal je Prozess).
fn flags_prefilter() -> &'static Prefilter {
    static VORFILTER: OnceLock<Prefilter> = OnceLock::new();
    VORFILTER.get_or_init(|| Prefilter::aus(karte().keys().copied()))
}

/// Wortklassen eines Satzes: kleingeschriebene Wortformen und je Wort das Bitfeld der Listen.
pub struct Klassen {
    text: String,
    spans: Vec<(usize, usize)>,
    flags: Vec<u32>,
}

impl Klassen {
    /// Baut die Klassen der Wörter `ws` (eine Reservierung für den Text, eine für Spannen und Bitfelder).
    pub fn from(ws: &[Wd]) -> Klassen {
        let t = karte();
        let before = flags_prefilter();
        let mut text = String::with_capacity(ws.iter().map(|w| w.text.len()).sum());
        let mut spans = Vec::with_capacity(ws.len());
        let mut flags = Vec::with_capacity(ws.len());
        for w in ws {
            let start = text.len();
            for c in w.text.chars() {
                if c.is_ascii() {
                    text.push(c.to_ascii_lowercase());
                } else {
                    text.extend(c.to_lowercase());
                }
            }
            let end = text.len();
            spans.push((start, end));
            let word = &text[start..end];
            let bits = if before.fits(word) {
                t.get(word).copied().unwrap_or(0)
            } else {
                0
            };
            flags.push(bits);
        }
        Klassen { text, spans, flags }
    }

    /// Anzahl der Wörter.
    pub fn len(&self) -> usize {
        self.spans.len()
    }

    /// Kleingeschriebenes Wort an der Stelle `i` (leer bei ungültigem Index).
    pub fn wort(&self, i: usize) -> &str {
        self.spans
            .get(i)
            .and_then(|&(a, b)| self.text.get(a..b))
            .unwrap_or("")
    }

    /// Hat das Wort an der Stelle `i` das Merkmal `bit`?
    pub fn has(&self, i: usize, bit: u32) -> bool {
        self.flags.get(i).is_some_and(|f| f & bit != 0)
    }

    /// Enthält der Satz ein Wort aus `liste` (kleingeschrieben)?
    pub fn enthaelt(&self, liste: &[&str]) -> bool {
        (0..self.len()).any(|i| liste.contains(&self.wort(i)))
    }
}
