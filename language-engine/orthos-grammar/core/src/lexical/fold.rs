// W7-GrammatikEngine: Schlüssel der Deklarationen im Lexikkern (Owner Paket C, Aufgabe M2-C2), vorbehaltlich C0.
// Port von language-engine/lexicons.mjs languageFold(value, language) = NFC(value).toLocaleLowerCase(language) für die
// Regionen de-DE, de-AT, de-CH. Die drei Regionen haben dieselbe Kleinschreibung; der Test prüft jede Region einzeln.
// Umsetzung: NFC (nfc.rs), dann Kleinschreibung je Codepunkt (case_tables.rs, aus V8 erzeugt) und die Kontextregel
// Final_Sigma für Σ (Unicode SpecialCasing: vor Σ ein Cased-Buchstabe, danach kein Cased-Buchstabe).
use super::case_tables::{CASED, CASE_IGNORABLE, LOWER};
use super::nfc::nfc;
use std::cmp::Ordering;

const CAPITAL_SIGMA: char = '\u{3a3}';
const SMALL_SIGMA: char = '\u{3c3}';
const FINAL_SIGMA: char = '\u{3c2}';

fn in_ranges(table: &[(u32, u32)], c: u32) -> bool {
    table
        .binary_search_by(|&(a, b)| {
            if c < a {
                Ordering::Greater
            } else if c > b {
                Ordering::Less
            } else {
                Ordering::Equal
            }
        })
        .is_ok()
}

fn is_cased(c: char) -> bool {
    in_ranges(CASED, c as u32)
}

fn is_case_ignorable(c: char) -> bool {
    in_ranges(CASE_IGNORABLE, c as u32)
}

/// Final_Sigma nach Unicode: vor dem Zeichen steht (nach überspringbaren Zeichen) ein Cased-Buchstabe, danach nicht.
fn is_final_sigma(chars: &[char], i: usize) -> bool {
    let mut before = false;
    let mut j = i;
    while j > 0 {
        j -= 1;
        if is_case_ignorable(chars[j]) {
            continue;
        }
        before = is_cased(chars[j]);
        break;
    }
    if !before {
        return false;
    }
    for &c in &chars[i + 1..] {
        if is_case_ignorable(c) {
            continue;
        }
        return !is_cased(c);
    }
    true
}

/// Schlüssel eines Wortes für die Deklarationssuche (languageFold der Referenz).
pub(crate) fn language_fold(word: &str) -> String {
    let n = nfc(word);
    if n.is_ascii() {
        return n.to_ascii_lowercase();
    }
    let chars: Vec<char> = n.chars().collect();
    let mut out = String::with_capacity(n.len());
    for (i, &c) in chars.iter().enumerate() {
        if c == CAPITAL_SIGMA {
            out.push(if is_final_sigma(&chars, i) {
                FINAL_SIGMA
            } else {
                SMALL_SIGMA
            });
            continue;
        }
        match LOWER.binary_search_by_key(&(c as u32), |&(k, _)| k) {
            Ok(idx) => {
                for &m in LOWER[idx].1.iter() {
                    if m == 0 {
                        break;
                    }
                    if let Some(ch) = char::from_u32(m) {
                        out.push(ch);
                    }
                }
            }
            Err(_) => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::language_fold;

    #[test]
    fn kleinschreibung_mit_deutschen_sonderfaellen() {
        assert_eq!(language_fold("GUVUIN"), "guvuin");
        assert_eq!(language_fold("\u{c4}pfel"), "\u{e4}pfel", "Umlaut");
        assert_eq!(
            language_fold("\u{130}"),
            "i\u{307}",
            "türkisches İ ohne Türkisch-Regel"
        );
        assert_eq!(language_fold("\u{1e9e}"), "\u{df}", "großes Eszett");
        assert_eq!(language_fold("\u{17f}"), "\u{17f}", "langes s bleibt");
        assert_eq!(language_fold("\u{fb01}"), "\u{fb01}", "Ligatur bleibt");
    }

    #[test]
    fn final_sigma_nur_am_wortende() {
        assert_eq!(language_fold("\u{3a3}"), "\u{3c3}", "allein");
        assert_eq!(
            language_fold("\u{391}\u{3a3}"),
            "\u{3b1}\u{3c2}",
            "Wortende"
        );
        assert_eq!(
            language_fold("\u{3a3}\u{391}"),
            "\u{3c3}\u{3b1}",
            "Wortanfang"
        );
        assert_eq!(
            language_fold("\u{391}\u{3a3}\u{391}"),
            "\u{3b1}\u{3c3}\u{3b1}",
            "Wortmitte"
        );
    }
}
