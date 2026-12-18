// W7-GrammatikEngine: Segmentierung, Teilsaetze (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Abbild von german-syntax.mjs clauses() (Z. 101–125). Teilsaetze enden an Satzzeichen (CLAUSE_BREAK, Bindestrich,
// Satzende) und an Anfuehrungszeichen. Kurze Anfuehrungen (1 bis 3 Woerter, kein Satzende darin, schliessendes
// Zeichen vorhanden) sind Erwaehnungen: ihre Woerter und Zahlen fallen aus der Analyse (Flag MENTION).
// Komplexitaet: je Satz O(n); die Vorausschau je Anfuehrungszeichen reicht bis zum naechsten Anfuehrungszeichen,
// nach einer Erwaehnung wird dieser Bereich uebersprungen (insgesamt O(n) je Satz).
use super::lists::{in_list, is_quote_mark, SENTENCE_END};
use super::sentences::Sent;
use super::util::tok_text;
use crate::contract::{Boundary, Clause, Token, TokenKind};

/// Kennzeichnung fehlender Tokenindizes (Endtoken ohne Satzzeichen).
pub const NO_TOKEN: u32 = u32::MAX;

/// Grenze am Ende eines Teilsatzes zu einem Satzzeichen (Text des Tokens). Komplexitaet O(1).
fn boundary_of(txt: &str) -> Boundary {
    match txt {
        "," => Boundary::Comma,
        ";" => Boundary::Semicolon,
        ":" => Boundary::Colon,
        "–" | "—" | "-" | "\u{2011}" | "\u{2010}" => Boundary::Dash,
        "(" | ")" | "[" | "]" => Boundary::Bracket,
        "." | "!" | "?" | "…" => Boundary::SentenceEnd,
        // Uebrige Satzzeichen (auch Schrägstrich und Zeichen ausserhalb der Listen) sind „Sonstiges“.
        _ => Boundary::Other,
    }
}

/// Schliesst den laufenden Teilsatz ab (leere Teilsaetze entfallen). Komplexitaet O(1) (Umlagerung per mem::take).
fn flush(
    out: &mut Vec<Clause>,
    current: &mut Vec<u32>,
    sentence: u32,
    end_boundary: Boundary,
    end_token: u32,
) {
    if !current.is_empty() {
        out.push(Clause {
            sentence,
            words: std::mem::take(current),
            end_boundary,
            end_token,
        });
    }
}

/// Bildet die Teilsaetze aller Saetze. Liefert die Teilsaetze und die Indizes der Erwaehnungs-Token (MENTION).
/// Komplexitaet O(n) ueber alle Saetze (siehe Modulkopf).
pub fn build(tokens: &[Token], src: &str, sents: &[Sent]) -> (Vec<Clause>, Vec<u32>) {
    let mut clauses: Vec<Clause> = Vec::new();
    let mut marks: Vec<u32> = Vec::new();
    for (si, sent) in sents.iter().enumerate() {
        clauses_of(tokens, src, &sent.toks, si as u32, &mut clauses, &mut marks);
    }
    (clauses, marks)
}

/// Teilsaetze eines Satzes; `st` sind die Tokenindizes der Wort-, Zahl- und Satzzeichentoken dieses Satzes.
fn clauses_of(
    tokens: &[Token],
    src: &str,
    st: &[u32],
    si: u32,
    out: &mut Vec<Clause>,
    marks: &mut Vec<u32>,
) {
    let n = st.len();
    let mut current: Vec<u32> = Vec::new();
    let mut i = 0usize;
    while i < n {
        let k = match st.get(i) {
            Some(k) => *k,
            None => break,
        };
        let t = match tokens.get(k as usize) {
            Some(t) => *t,
            None => break,
        };
        if matches!(t.kind, TokenKind::Word | TokenKind::Number) {
            current.push(k);
            i += 1;
            continue;
        }
        let txt = tok_text(src, &t);
        if is_quote_mark(txt) {
            // Vorausschau bis zum naechsten Anfuehrungszeichen (JS: words zaehlt nur Woerter, nicht Zahlen).
            let mut j = i + 1;
            let mut words = 0usize;
            while j < n {
                let tj = match st.get(j).and_then(|x| tokens.get(*x as usize)) {
                    Some(x) => *x,
                    None => break,
                };
                if tj.kind == TokenKind::Punct && is_quote_mark(tok_text(src, &tj)) {
                    break;
                }
                if tj.kind == TokenKind::Word {
                    words += 1;
                }
                j += 1;
            }
            let mut sentence_end_inside = false;
            for m in (i + 1)..j {
                if let Some(tm) = st.get(m).and_then(|x| tokens.get(*x as usize)) {
                    if tm.kind == TokenKind::Punct && in_list(SENTENCE_END, tok_text(src, tm)) {
                        sentence_end_inside = true;
                        break;
                    }
                }
            }
            if j < n && (1..=3).contains(&words) && !sentence_end_inside {
                flush(out, &mut current, si, Boundary::Quote, k);
                for m in (i + 1)..j {
                    if let Some(x) = st.get(m) {
                        if let Some(tm) = tokens.get(*x as usize) {
                            if matches!(tm.kind, TokenKind::Word | TokenKind::Number) {
                                marks.push(*x);
                            }
                        }
                    }
                }
                // Das schliessende Anfuehrungszeichen (Index j) wird uebersprungen (JS: i = j; continue).
                i = j + 1;
                continue;
            }
            flush(out, &mut current, si, Boundary::Quote, k);
            i += 1;
            continue;
        }
        // Teilsatzgrenzen, Bindestrich, Satzende und uebrige Satzzeichen beenden den Teilsatz.
        flush(out, &mut current, si, boundary_of(txt), k);
        i += 1;
    }
    flush(out, &mut current, si, Boundary::None, NO_TOKEN);
}
