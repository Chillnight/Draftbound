// QG5 M1: Rolle eines Anführungszeichens nach seiner Stellung im Satz (nicht nur nach dem Codepunkt).
// Öffnend: davor Satzanfang, Leerraum, öffnende Klammer, öffnendes Anführungszeichen oder ein Gedankenstrich, der selbst nach
// Leerraum steht; danach ein Nicht-Leerraumzeichen. Schließend: davor ein Nicht-Leerraumzeichen (auch Satzzeichen oder
// Gedankenstrich), das keine öffnende Stellung bildet; danach Leerraum, Satzzeichen oder Satzende.
// Ein schließend stehendes Zeichen beliebiger Form schließt die offene äußere Anführung. Ob die Form richtig ist (U+201C statt
// U+0022 oder U+201D nach einem deutschen „), meldet OG-DE-ZEICHEN-0017, nicht der Aufrufer dieses Moduls.
use super::sicht::Sicht;
use crate::contract::{Segmentation, TokenKind};

/// Rolle eines Anführungszeichens im Satz.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum QuoteRole {
    /// Öffnet eine Anführung.
    Opening,
    /// Schließt eine Anführung.
    Closing,
    /// Stellung nicht eindeutig (zum Beispiel mitten im Wort): weder öffnend noch schließend gezählt.
    Unclear,
}

/// Leerraum-Token (Leerzeichen, weicher oder harter Umbruch).
fn is_space(kind: TokenKind) -> bool {
    matches!(
        kind,
        TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
    )
}

/// Zugriff auf das Token an Position `i`: Art und Text. Gemeinsame Grundlage für Satzsicht und Segmentierung.
type TokenAt<'a, 'b> = &'b dyn Fn(usize) -> Option<(TokenKind, &'a str)>;

/// Öffnende Klammern und Anführungszeichen jeder Form: vor ihnen beginnt ein angeführter oder eingeklammerter Ausdruck.
const OPENING_MARKS: [&str; 10] = ["(", "[", "„", "‚", "»", "«", "\"", "'", "‹", "›"];

/// Öffnende Stellung: Anfang, Leerraum, öffnende Klammer oder Anführung, oder Gedankenstrich nach Leerraum davor.
fn opening_position(tok: TokenAt, k: usize) -> bool {
    let Some((kind, text)) = k.checked_sub(1).and_then(tok) else {
        return true;
    };
    if is_space(kind) {
        return true;
    }
    if kind != TokenKind::Punct {
        return false;
    }
    match text {
        "—" | "–" | "-" => k
            .checked_sub(2)
            .and_then(tok)
            .is_none_or(|(before_kind, _)| is_space(before_kind)),
        _ => OPENING_MARKS.contains(&text),
    }
}

/// Schließende Stellung: danach Leerraum, Satzzeichen oder Satzende (davor steht ein Nicht-Leerraumzeichen, geprüft vom Aufrufer).
fn closing_follow(tok: TokenAt, k: usize) -> bool {
    tok(k + 1).is_none_or(|(kind, _)| is_space(kind) || kind == TokenKind::Punct)
}

/// Rolle des Anführungszeichens an Position `k`. Nur für „, “, ” und das gerade Anführungszeichen sinnvoll.
/// „ öffnet immer, “ schließt immer (wie bisher); das gerade Zeichen und ” richten sich nach der Stellung.
fn role_of(tok: TokenAt, k: usize) -> QuoteRole {
    match tok(k).map(|(_, text)| text) {
        Some("„") => QuoteRole::Opening,
        Some("“") => QuoteRole::Closing,
        Some("\"") => {
            let next_is_content = tok(k + 1).is_some_and(|(kind, _)| !is_space(kind));
            if opening_position(tok, k) && next_is_content {
                QuoteRole::Opening
            } else if !opening_position(tok, k) && closing_follow(tok, k) {
                QuoteRole::Closing
            } else {
                QuoteRole::Unclear
            }
        }
        Some("”") => {
            if !opening_position(tok, k) && closing_follow(tok, k) {
                QuoteRole::Closing
            } else {
                QuoteRole::Unclear
            }
        }
        _ => QuoteRole::Unclear,
    }
}

/// F5c: does the quotation mark at position `k` of the sentence view stand in opening position, whatever its form? Before it the
/// opening position of `opening_position` (start, white space, an opening mark), directly behind it a word, a number or an
/// opening mark. Only the position decides: `«` and `“` open here like `„` (the pairs `«…»` and `“…”`, or `“` in the place of
/// `„`). Asked by OG-DE-ZEICHEN-0023 (space inside the quotation); `role_of` and its callers are unchanged.
/// The sentence view can end at the mark (a new sentence starts behind it: „“He said so.” “And then?”“), so the text
/// directly behind the mark decides what follows it.
/// F14-K (OG-DE-ZEICHEN-0023 version 3): content is any character but white space, `, . ; : ! ? ) ] }` and the marks `“` `”` (they are no
/// opening mark, OPENING_MARKS): an ellipsis, a dash, a single mark, an asterisk or a bracket behind the mark open the quotation as a letter
/// does („Er flüsterte “…und dann?”“). Only behind `“` an ellipsis or a dash leaves the mark closing where a German pair is open before it
/// in the line (the nearest of `„ “ ”` before the mark is `„`: „… “– dann brach sie ab“).
pub fn stands_opening(text: &str, s: &Sicht, k: usize) -> bool {
    let tok = |i: usize| s.toks.get(i).map(|t| (t.kind, t.text));
    let Some(mark) = s.toks.get(k) else {
        return false;
    };
    let behind = text
        .get(mark.end as usize..)
        .and_then(|rest| rest.chars().next());
    let content_follows = behind.is_some_and(|next| {
        !next.is_whitespace()
            && !matches!(
                next,
                ',' | '.' | ';' | ':' | '!' | '?' | ')' | ']' | '}' | '“' | '”'
            )
    });
    let sign_in_german_pair = mark.text == "“"
        && behind.is_some_and(|next| matches!(next, '…' | '–' | '—' | '-'))
        && german_pair_open(text, mark.start as usize);
    content_follows && !sign_in_german_pair && opening_position(&tok, k)
}

/// F14-K: the nearest of `„ “ ”` before the byte position `at`, back to the last line break, is the German opening mark `„`. O(line).
fn german_pair_open(text: &str, at: usize) -> bool {
    text.get(..at).is_some_and(|before| {
        before
            .chars()
            .rev()
            .take_while(|&c| c != '\n')
            .find(|c| matches!(c, '„' | '“' | '”'))
            == Some('„')
    })
}

/// Rolle des Anführungszeichens an Position `k` der Satzsicht.
pub fn quote_role(s: &Sicht, k: usize) -> QuoteRole {
    role_of(&|i| s.toks.get(i).map(|t| (t.kind, t.text)), k)
}

/// F14-K (OG-DE-ZEICHEN-0020 version 2): does the double quotation mark at token `j` of the segmentation open a quotation? `„` always,
/// `”` never; `“`, `"`, `«`, `»` where they stand in opening position with a non-space token directly behind them, and close elsewhere.
/// None for any other token. O(1).
pub fn double_mark_opens(text: &str, seg: &Segmentation, j: usize) -> Option<bool> {
    let tok = |i: usize| {
        seg.tokens.get(i).map(|t| {
            (
                t.kind,
                text.get(t.start as usize..t.end as usize).unwrap_or(""),
            )
        })
    };
    let (kind, mark) = tok(j)?;
    if kind != TokenKind::Punct {
        return None;
    }
    match mark {
        "„" => Some(true),
        "”" => Some(false),
        "“" | "\"" | "«" | "»" => {
            Some(opening_position(&tok, j) && tok(j + 1).is_some_and(|(next, _)| !is_space(next)))
        }
        _ => None,
    }
}

/// F14-K (OG-DE-ZEICHEN-0020 version 2): the opening mark of the quotation that the closing mark at token `g` of the segmentation ends.
/// Walks back over the paragraph (a block break ends it): each double mark opens or closes by double_mark_opens, and nested pairs are
/// skipped by their depth. None where no opening mark stands before `g` in the paragraph. Not seg.dialogues: it pairs no English marks.
/// O(g).
pub fn opening_of(text: &str, seg: &Segmentation, g: usize) -> Option<usize> {
    let mut depth = 0usize;
    for j in (0..g).rev() {
        if seg.tokens.get(j)?.kind == TokenKind::BlockBreak {
            return None;
        }
        match double_mark_opens(text, seg, j) {
            Some(true) if depth == 0 => return Some(j),
            Some(true) => depth -= 1,
            Some(false) => depth += 1,
            None => {}
        }
    }
    None
}

/// Rolle des Anführungszeichens am Token `k` der Segmentierung (für Regeln, die je Absatz statt je Satz arbeiten).
pub fn quote_role_in_text(text: &str, seg: &Segmentation, k: usize) -> QuoteRole {
    role_of(
        &|i| {
            seg.tokens.get(i).map(|t| {
                (
                    t.kind,
                    text.get(t.start as usize..t.end as usize).unwrap_or(""),
                )
            })
        },
        k,
    )
}
