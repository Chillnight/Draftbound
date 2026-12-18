// W7-GrammatikEngine: Segmentierung, Hilfsfunktionen (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Zeichen- und Textzugriffe ohne Panik: ungueltige Grenzen ergeben None bzw. "" (kein unwrap, keine ungeprueften Indizes).
use crate::contract::{Token, TokenKind};
use crate::unicode::{is_letter, is_upper};

/// Zeichen ab Byteposition `i`, sonst None (Textende oder keine Zeichengrenze). Komplexitaet O(1).
pub fn char_at(src: &str, i: usize) -> Option<char> {
    src.get(i..)?.chars().next()
}

/// Laenge in UTF-16-Einheiten (wie JS String.length). Komplexitaet O(Laenge).
pub fn utf16_len(s: &str) -> usize {
    s.chars()
        .map(|c| if (c as u32) > 0xFFFF { 2usize } else { 1usize })
        .sum::<usize>()
}

/// Text eines Tokens; ungueltige Grenzen ergeben "". Komplexitaet O(1).
pub fn tok_text<'a>(src: &'a str, t: &Token) -> &'a str {
    src.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// U+201A, the low single quotation mark, and U+2018, the high single quotation mark that closes it in German text.
const LOW_SINGLE_MARK: &str = "\u{201A}";
const HIGH_SINGLE_MARK: &str = "\u{2018}";

/// The token `i` is a low single quotation mark directly between two letters („sagt‚s“, „rief‚Halt‘“). Komplexitaet O(1).
fn low_mark_between_letters(tokens: &[Token], src: &str, i: usize) -> bool {
    let Some(t) = tokens.get(i) else {
        return false;
    };
    if tok_text(src, t) != LOW_SINGLE_MARK {
        return false;
    }
    let before = src
        .get(..t.start as usize)
        .and_then(|head| head.chars().next_back());
    let after = char_at(src, t.end as usize);
    before.is_some_and(is_letter) && after.is_some_and(is_letter)
}

/// F5b: the token `i` is a low single quotation mark (U+201A) that stands for an apostrophe: it stands directly between two
/// letters („sagt‚s“; RW 2024 § 80 (3) and (4): omitted letters, contractions), the word goes on in lower case behind it,
/// and no closing mark follows in the paragraph that it could form a pair with. A capital letter behind the mark starts a
/// new word, and with a closing mark behind it the mark opens a pair: both are a real half quotation mark behind a missing
/// space („rief‚Halt‘ und lief“, „nannte es‚gut‘“; § 79 E2) and are left to the rules for quotation marks. The closing
/// mark is U+2018 that no letter follows directly (between two letters U+2018 stands for an apostrophe itself: „war‘s“). A
/// low mark at the start of a word on the way opens a pair of its own and takes the next U+2018 as its closing mark, as the
/// segmentation reads it; a further low mark between two letters takes none. Only the text behind the mark is read, up to
/// the end of the paragraph.
/// The segmentation of direct speech, OG-DE-ZEICHEN-0017 and OG-DE-ZEICHEN-0049 ask this one function; the adapter reads
/// the mark the same way (isLowMarkApostrophe in kernel.mjs), so that a finding does not depend on where the text is cut.
/// Komplexitaet O(1) for any other token, O(rest of the paragraph) for a low mark between two letters.
pub fn low_mark_as_apostrophe(tokens: &[Token], src: &str, i: usize) -> bool {
    if !low_mark_between_letters(tokens, src, i) {
        return false;
    }
    let capital_behind = tokens
        .get(i)
        .and_then(|t| char_at(src, t.end as usize))
        .is_some_and(is_upper);
    if capital_behind {
        return false;
    }
    let mut open_pairs = 0usize;
    for (j, t) in tokens.iter().enumerate().skip(i + 1) {
        match t.kind {
            TokenKind::BlockBreak => break,
            TokenKind::Punct => {}
            _ => continue,
        }
        let mark = tok_text(src, t);
        if mark == LOW_SINGLE_MARK {
            if !low_mark_between_letters(tokens, src, j) {
                open_pairs += 1;
            }
        } else if mark == HIGH_SINGLE_MARK {
            if open_pairs > 0 {
                open_pairs -= 1;
            } else if !char_at(src, t.end as usize).is_some_and(is_letter) {
                return false;
            }
        }
    }
    true
}

/// Umbruchtoken (einzelnes Zeilenende oder Folge ab zwei Zeilenenden).
pub fn is_break(k: TokenKind) -> bool {
    matches!(k, TokenKind::SoftBreak | TokenKind::BlockBreak)
}

/// Index des naechsten Tokens links von `i`, das kein Leerraum ist. Komplexitaet O(Leerraumlauf).
pub fn prev_ns(tokens: &[Token], i: usize) -> Option<usize> {
    let mut j = i;
    while j > 0 {
        j -= 1;
        match tokens.get(j) {
            Some(t) if t.kind != TokenKind::Space => return Some(j),
            Some(_) => {}
            None => return None,
        }
    }
    None
}

/// Index des naechsten Tokens rechts von `i`, das kein Leerraum ist. Komplexitaet O(Leerraumlauf).
pub fn next_ns(tokens: &[Token], i: usize) -> Option<usize> {
    let mut j = i.checked_add(1)?;
    while let Some(t) = tokens.get(j) {
        if t.kind != TokenKind::Space {
            return Some(j);
        }
        j += 1;
    }
    None
}
