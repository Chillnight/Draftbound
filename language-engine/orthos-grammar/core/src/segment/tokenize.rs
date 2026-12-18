// W7-GrammatikEngine: Segmentierung, Tokenisierung (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Abbild von german-syntax.mjs tokenize() (Z. 56–75). Wort = \p{L}[\p{L}\p{M}]* gefolgt von Gruppen [’'\-U+2011][\p{L}\p{M}]+
// (U+2011 und U+2010 als Bindestriche, GL-C1 N3 und Runde 2: verhalten sich in Komposita wie U+002D; U+2013 und U+2212 bleiben Grenzen);
// Zahl = Folge von BMP-Ziffern (\p{N}); jedes andere Zeichen ist ein Satzzeichentoken (ausserhalb der BMP zwei Einheiten).
// Neu gegenueber der Referenz: Leerraum ohne Zeilenende (Space), einzelnes Zeilenende (SoftBreak), Folge ab zwei
// Zeilenenden (BlockBreak). Pruefreihenfolge wie in der Referenz: Wort, Zeilenende, Leerraum, Zahl, Satzzeichen.
// Komplexitaet: O(n) ueber den Text; jedes Zeichen wird hoechstens einmal als Tokenanfang betrachtet.
use super::util::char_at;
use crate::contract::{token_flags, Token, TokenKind};
use crate::unicode::{is_js_space, is_letter, is_mark, is_number};

/// Ende der Laufmenge [\p{L}\p{M}]* ab Byteposition `j`. Komplexitaet O(Lauflaenge).
fn scan_letters(src: &str, mut j: usize) -> usize {
    while let Some(x) = char_at(src, j) {
        if is_letter(x) || is_mark(x) {
            j += x.len_utf8();
        } else {
            break;
        }
    }
    j
}

/// Wortende fuer ein Wort, das bei `i` mit dem Buchstaben `first` beginnt. Komplexitaet O(Wortlaenge).
fn word_end(src: &str, i: usize, first: char) -> usize {
    let mut j = scan_letters(src, i + first.len_utf8());
    loop {
        let sep = match char_at(src, j) {
            Some(s)
                if s == '\u{2019}'
                    || s == '\''
                    || s == '-'
                    || s == '\u{2011}'
                    || s == '\u{2010}' =>
            {
                s
            }
            _ => break,
        };
        let k = j + sep.len_utf8();
        match char_at(src, k) {
            Some(x) if is_letter(x) || is_mark(x) => j = scan_letters(src, k),
            _ => break,
        }
    }
    j
}

/// Baut ein Token aus Byteoffsets. Komplexitaet O(1).
fn make(kind: TokenKind, start: usize, end: usize, flags: u16) -> Token {
    Token {
        kind,
        start: start as u32,
        end: end as u32,
        flags,
    }
}

/// Tokenisiert den Text (UTF-8-Byteoffsets). Komplexitaet O(n).
pub fn tokenize(src: &str) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::new();
    let len = src.len();
    let mut i = 0usize;
    while i < len {
        let c = match char_at(src, i) {
            Some(c) => c,
            None => break,
        };
        let clen = c.len_utf8();
        if is_letter(c) {
            let j = word_end(src, i, c);
            let elided = matches!(char_at(src, j), Some('\'') | Some('\u{2019}'));
            let flags = if elided { token_flags::ELIDED } else { 0 };
            out.push(make(TokenKind::Word, i, j, flags));
            i = j;
            continue;
        }
        if c == '\n' {
            let mut j = i + 1;
            while char_at(src, j) == Some('\n') {
                j += 1;
            }
            let kind = if j - i >= 2 {
                TokenKind::BlockBreak
            } else {
                TokenKind::SoftBreak
            };
            out.push(make(kind, i, j, 0));
            i = j;
            continue;
        }
        if is_js_space(c) {
            let mut j = i + clen;
            while let Some(x) = char_at(src, j) {
                if x == '\n' || !is_js_space(x) {
                    break;
                }
                j += x.len_utf8();
            }
            out.push(make(TokenKind::Space, i, j, 0));
            i = j;
            continue;
        }
        if (c as u32) <= 0xFFFF && is_number(c) {
            let mut j = i;
            while let Some(x) = char_at(src, j) {
                if (x as u32) <= 0xFFFF && is_number(x) {
                    j += x.len_utf8();
                } else {
                    break;
                }
            }
            out.push(make(TokenKind::Number, i, j, 0));
            i = j;
            continue;
        }
        out.push(make(TokenKind::Punct, i, i + clen, 0));
        i += clen;
    }
    out
}
