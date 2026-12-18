// W7-GrammatikEngine: Nachschlagen der GL-5-Wortlisten (Runde 3, Laufzeit), vorbehaltlich C0. Je Wort genau ein Nachschlagen in
// einer Hash-Tabelle; die Kleinform liegt im Stackpuffer, ohne Kopie auf dem Heap. Die Listen selbst bleiben in ihren Modulen
// (Fachurteil G27). Die Bedeutung der Prüfungen ist unverändert: gleiche Schlüssel, gleiche Ketten (erste Liste gewinnt).
use super::hinweis_gl5::{HOMOPHONE, MINIMALPAARE, PARONYME};
use super::semantik::equal_klein;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::sync::OnceLock;

/// FNV-1a für kurze Wortschlüssel (ohne Crate). Die Tabellen sind klein und fest.
#[derive(Default)]
pub(super) struct FnvHasher(u64);

impl Hasher for FnvHasher {
    fn finish(&self) -> u64 {
        // Abschlussmischung, damit auch kurze Schlüssel die Tabelle gleichmäßig belegen.
        let h = self.0 ^ (self.0 >> 29);
        h.wrapping_mul(0xbf58_476d_1ce4_e5b9) ^ (h >> 32)
    }

    fn write(&mut self, bytes: &[u8]) {
        // Achtbytestücke: je Stück eine Multiplikation statt einer je Byte (die Schlüssel sind kurze Wörter).
        let mut h = self.0 ^ 0x9e37_79b9_7f4a_7c15;
        let mut parts = bytes.chunks_exact(8);
        for part in &mut parts {
            let mut acht = [0u8; 8];
            acht.copy_from_slice(part);
            h = (h ^ u64::from_le_bytes(acht))
                .wrapping_mul(0x0000_0100_0000_01b3)
                .rotate_left(23);
        }
        for &b in parts.remainder() {
            h = (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
        }
        self.0 = h;
    }
}

/// Tabelle mit kleingeschriebenen Wörtern aus den statischen Listen als Schlüssel.
pub(super) type Karte<V> = HashMap<&'static str, V, BuildHasherDefault<FnvHasher>>;

/// Größe des Stackpuffers für die Kleinform. Kein Listeneintrag ist so lang; längere Wörter stehen in keiner Liste.
const PUFFER: usize = 64;

/// Ruft `f` mit der Kleinform von `s` auf, ohne Kopie auf dem Heap. None, wenn die Kleinform länger als der Puffer ist.
pub(super) fn with_klein<R>(s: &str, f: impl FnOnce(&str) -> R) -> Option<R> {
    if s.is_ascii() {
        if s.len() > PUFFER {
            return None;
        }
        let mut buf = [0u8; PUFFER];
        for (k, b) in s.bytes().enumerate() {
            buf[k] = b.to_ascii_lowercase();
        }
        return std::str::from_utf8(&buf[..s.len()]).ok().map(f);
    }
    if s.contains('Σ') {
        // str::to_lowercase setzt am Wortende ein ς; diesen Sonderfall rechnet der Puffer nicht nach.
        let kleinform = s.to_lowercase();
        return (kleinform.len() <= PUFFER).then(|| f(&kleinform));
    }
    let mut buf = [0u8; PUFFER];
    let mut n = 0usize;
    for c in s.chars() {
        for lc in c.to_lowercase() {
            let len = lc.len_utf8();
            if n + len > PUFFER {
                return None;
            }
            let _ = lc.encode_utf8(&mut buf[n..n + len]);
            n += len;
        }
    }
    std::str::from_utf8(&buf[..n]).ok().map(f)
}

/// Verwechslungsbit: das Wort steht als falsche Form in MINIMALPAARE.
pub(super) const PAAR_MIN: u8 = 1;
/// Verwechslungsbit: das Wort steht als falsche Form in HOMOPHONE.
pub(super) const PAAR_HOM: u8 = 2;
/// Verwechslungsbit: das Wort steht als falsche Form (Stamm) in PARONYME.
pub(super) const PAAR_PAR: u8 = 4;

/// Vorfilter für Schlüsseltabellen: je Anfangsbyte die Längen der Schlüssel als Bitfeld. Ein Wort, für das kein Schlüssel mit
/// gleichem Anfangsbyte und gleicher Länge existiert, wird nicht nachgeschlagen. Der Filter ist exakt in dem Sinn, dass er nie
/// einen passenden Schlüssel ausschließt; Schlüssel ab 32 Bytes lassen alle Längen zu.
pub(super) struct Prefilter {
    laengen: [u32; 256],
}

impl Prefilter {
    pub(super) fn aus<'a>(key: impl Iterator<Item = &'a str>) -> Prefilter {
        let mut laengen = [0u32; 256];
        for s in key {
            let Some(&f) = s.as_bytes().first() else {
                continue;
            };
            laengen[usize::from(f)] |= if s.len() < 32 {
                1u32 << s.len()
            } else {
                u32::MAX
            };
        }
        Prefilter { laengen }
    }

    /// Kann ein Schlüssel mit diesem Anfangsbyte und dieser Länge exakt gleich dem Wort sein?
    pub(super) fn fits_byte(&self, f: u8, length: usize) -> bool {
        let m = self.laengen[usize::from(f)];
        m != 0 && (length >= 32 || m & (1u32 << length) != 0)
    }

    /// Wie passt_byte, für Stämme mit einer Endung (0 bis 2 Bytes).
    pub(super) fn fits_endings_byte(&self, f: u8, laenge: usize) -> bool {
        let m = self.laengen[usize::from(f)];
        m != 0 && (laenge.saturating_sub(2)..=laenge).any(|k| k >= 32 || m & (1u32 << k) != 0)
    }

    /// Kann ein Schlüssel exakt gleich dem Wort sein?
    pub(super) fn fits(&self, word: &str) -> bool {
        word.as_bytes()
            .first()
            .is_some_and(|&f| self.fits_byte(f, word.len()))
    }

    /// Kann ein Stamm mit einer Endung (0 bis 2 Bytes) das Wort bilden?
    pub(super) fn fits_with_endings(&self, wort: &str) -> bool {
        wort.as_bytes()
            .first()
            .is_some_and(|&f| self.fits_endings_byte(f, wort.len()))
    }
}

/// Verwechslungsbits je falscher Form (Schlüssel) über alle Tabellen, mit Vorfilter.
struct PairMap {
    karte: Karte<u8>,
    before: Prefilter,
}

fn pair_map() -> &'static PairMap {
    static KARTE: OnceLock<PairMap> = OnceLock::new();
    KARTE.get_or_init(|| {
        let mut k: Karte<u8> = Karte::default();
        for p in MINIMALPAARE {
            *k.entry(p.wrong).or_insert(0) |= PAAR_MIN;
        }
        for p in HOMOPHONE {
            *k.entry(p.wrong).or_insert(0) |= PAAR_HOM;
        }
        for p in PARONYME {
            *k.entry(p.wrong).or_insert(0) |= PAAR_PAR;
        }
        let vor = Prefilter::aus(k.keys().copied());
        PairMap {
            karte: k,
            before: vor,
        }
    })
}

/// Verwechslungsbits eines kleingeschriebenen Wortes. Bei flektierten Paaren (Paronyme) zählt auch der Stamm, wenn das Wort
/// ihn mit einer Endung aus „“, e, en, em, er, es trägt (wie `flexion_passt` in hinweis_gl5.rs).
pub(super) fn pair_bits(wort: &str, inflected: bool) -> u8 {
    let pk = pair_map();
    let mut bits = if pk.before.fits(wort) {
        pk.karte.get(wort).copied().unwrap_or(0)
    } else {
        0
    };
    if inflected
        && pk.before.fits_with_endings(wort)
        && PARONYME.iter().any(|p| stem_fits(wort, p.wrong))
    {
        bits |= PAAR_PAR;
    }
    bits
}

/// Wie flexion_passt in hinweis_gl5.rs für kleingeschriebene Wörter: der Stamm steht am Anfang, danach nichts oder eine Endung.
fn stem_fits(wort: &str, stem: &str) -> bool {
    let n = stem.len();
    wort.len() >= n
        && wort.is_char_boundary(n)
        && equal_klein(&wort[..n], stem)
        && matches!(&wort[n..], "" | "e" | "en" | "em" | "er" | "es")
}

/// Vorprüfung der Paarregeln auf der Rohform. Für ASCII-Wörter ist die Kleinform gleich lang und das Anfangsbyte kleingeschrieben
/// (ein Byte), also genügt die Prüfung ohne Kopie. Andere Wörter gelten als möglich; dann entscheidet die Kleinform.
pub(super) fn pair_candidate_raw(text: &str) -> bool {
    if !text.is_ascii() {
        return true;
    }
    let laenge = text.len();
    if !(3..=16).contains(&laenge) {
        return false;
    }
    let Some(&erstes) = text.as_bytes().first() else {
        return false;
    };
    let f = erstes.to_ascii_lowercase();
    let vor = &pair_map().before;
    vor.fits_byte(f, laenge) || vor.fits_endings_byte(f, laenge)
}
