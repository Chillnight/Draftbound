// W7-GrammatikEngine: Unicode-Klassen fuer den Rust-Kern (Aufgabe M0-G1B, Variante b; Uebernahme M1-B1 vorbehaltlich C0, unveraendert).
// Die Kategorien \p{L}, \p{M}, \p{N}, \p{Lu} stammen aus unicode_tables.rs (von Node-ICU erzeugt), damit sie
// buchstabengleich zur JavaScript-Variante (a) sind. Die Rust-Methoden char::is_alphabetic/is_numeric/is_uppercase/
// is_whitespace werden NICHT verwendet: sie weichen von den Kategorien ab (z. B. U+0085 ist Whitespace in Rust,
// nicht in JS; Roemische Ziffern U+2160.. sind alphabetisch in Rust, aber keine Buchstaben in JS).
// Komplexitaet je Abfrage: O(1) fuer ASCII, O(log n) fuer Nicht-ASCII (binaere Suche).
use crate::unicode_tables as t;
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
    in_table(t::LETTER, cp)
}

/// \p{M}
pub fn is_mark(c: char) -> bool {
    let cp = c as u32;
    if cp < 0x80 {
        return false;
    }
    in_table(t::MARK, cp)
}

/// \p{N} (Nd, Nl, No)
pub fn is_number(c: char) -> bool {
    let cp = c as u32;
    if cp < 0x80 {
        return c.is_ascii_digit();
    }
    in_table(t::NUMBER, cp)
}

/// \p{Lu} (nur General Category Uppercase_Letter, nicht Other_Uppercase)
pub fn is_upper(c: char) -> bool {
    let cp = c as u32;
    if cp < 0x80 {
        return c.is_ascii_uppercase();
    }
    in_table(t::UPPER, cp)
}

/// ECMAScript-\s: WhiteSpace und LineTerminator (ohne U+0085, mit U+FEFF).
pub fn is_js_space(c: char) -> bool {
    matches!(
        c as u32,
        0x09 | 0x0A | 0x0B | 0x0C | 0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000
            ..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF
    )
}

/// \w (ASCII-Wortzeichen, fuer \b in JS ohne Flag i)
pub fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Versionsangabe der Rust-Standardbibliothek fuer den Build-Bericht.
pub fn rust_unicode_version() -> String {
    let (a, b, c) = std::char::UNICODE_VERSION;
    format!("{}.{}.{}", a, b, c)
}
