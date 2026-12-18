// W7-GrammatikEngine: Unicode-Klassen der Regeln (Owner Paket D), vorbehaltlich C0.
// \p{L} und \p{Lu} werden ueber die Node-ICU-Tabellen (unicode_tables.rs) abgefragt, damit sie buchstabengleich zur
// JavaScript-Referenz sind. char::is_uppercase/is_alphabetic werden NICHT verwendet (sie enthalten Other_Uppercase und
// Other_Alphabetic, z. B. roemische Ziffern). Komplexitaet je Abfrage: O(1) fuer ASCII, O(log n) sonst (binaere Suche).
// Abnahme M2-D2 (F2-05): Tabellen aus crate::unicode_tables (eine Quelle mit der Segmentierung), Funktionen bleiben hier.
use crate::unicode_tables::{LETTER, UPPER};
use std::cmp::Ordering;

fn in_table(table: &[(u32, u32)], cp: u32) -> bool {
    table
        .binary_search_by(|&(lo, hi)| {
            if cp < lo {
                Ordering::Greater
            } else if cp > hi {
                Ordering::Less
            } else {
                Ordering::Equal
            }
        })
        .is_ok()
}

/// \p{L}
pub fn is_letter(c: char) -> bool {
    let cp = c as u32;
    if cp < 0x80 {
        return c.is_ascii_alphabetic();
    }
    in_table(LETTER, cp)
}

/// \p{Lu} (General Category Uppercase_Letter)
pub fn is_upper(c: char) -> bool {
    let cp = c as u32;
    if cp < 0x80 {
        return c.is_ascii_uppercase();
    }
    in_table(UPPER, cp)
}

/// OPT-1: Kleinschreibung wie `s.to_lowercase()`, ohne Kopie wenn sie nichts ändert (reines ASCII ohne Großbuchstaben). Für
/// reines ASCII ist to_lowercase() die ASCII-Kleinschreibung; alles andere geht unverändert über str::to_lowercase.
pub fn klein(s: &str) -> std::borrow::Cow<'_, str> {
    if s.is_ascii() {
        if s.bytes().any(|b| b.is_ascii_uppercase()) {
            std::borrow::Cow::Owned(s.to_ascii_lowercase())
        } else {
            std::borrow::Cow::Borrowed(s)
        }
    } else if s.chars().all(|c| c.to_lowercase().eq(std::iter::once(c))) {
        // PERF-1b: Ändert kein Zeichen die Schreibung, ist str::to_lowercase() gleich s (kein Σ, dessen Kleinform sich von Σ
        // unterscheidet); dann ohne Kopie.
        std::borrow::Cow::Borrowed(s)
    } else {
        std::borrow::Cow::Owned(s.to_lowercase())
    }
}

/// PERF-1b: `as_str` für eine Kleinschreibung als Cow (wie String::as_str an den Aufrufstellen der Familie ZEICHEN).
pub trait CowAsStr {
    fn as_str(&self) -> &str;
}

impl CowAsStr for std::borrow::Cow<'_, str> {
    fn as_str(&self) -> &str {
        self
    }
}

/// \w der JavaScript-Regex ohne Flag i (ASCII-Wortzeichen), fuer \b.
pub fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}
