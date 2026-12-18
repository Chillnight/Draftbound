// W7-GrammatikEngine: Segmentierung, Saetze (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Abbild von german-syntax.mjs sentences() (Z. 79–97) auf die Segmentierungstoken. Satzgrenzen und Satzinhalt
// (Wort-, Zahl- und Satzzeichentoken) sind ergebnisgleich zur Referenz. Leerraum zaehlt nicht als Nachbar; ein einzelnes
// Zeilenende beendet nur dann einen Satz, wenn ihm (ohne Leerraum) ein weiteres Zeilenende benachbart ist.
// Komplexitaet O(n): jedes Token wird einmal als Kandidat betrachtet, Nachbarsuchen ueberspringen nur Leerraum.
// F4: whether the stop behind a number, a single letter or a listed abbreviation ends the sentence is decided in
// boundary.rs (with the readings of the word behind the stop, where a dictionary is given).
use super::boundary;
use super::lists::{in_list, SENTENCE_CLOSERS, SENTENCE_END};
use super::util::{is_break, next_ns, prev_ns, tok_text};
use crate::contract::{token_flags, Lexicon, Token, TokenKind};

/// Satz vor der Ausgabe: Tokenindizes der Wort-, Zahl- und Satzzeichentoken, Satzschlusszeichen (0 = keins).
pub struct Sent {
    pub toks: Vec<u32>,
    pub terminal: u32,
}

/// Erstes Zeichen eines Textes als Unicode-Skalar, 0 bei leerem Text. Komplexitaet O(1).
fn scalar_of(txt: &str) -> u32 {
    txt.chars().next().map_or(0, |c| c as u32)
}

/// Schliesst den laufenden Satz ab (leere Saetze entfallen). Komplexitaet O(1) (Umlagerung per mem::take).
fn flush(out: &mut Vec<Sent>, current: &mut Vec<u32>, terminal: u32) {
    if !current.is_empty() {
        out.push(Sent {
            toks: std::mem::take(current),
            terminal,
        });
    }
}

/// Teilt die Tokenliste in Saetze (setzt ABBREVIATION an Abkuerzungswoertern). Komplexitaet O(n).
/// F4: `dictionary` gives the readings for the boundary behind a dotted token; None reads every word as unknown.
pub fn split(tokens: &mut [Token], src: &str, dictionary: Option<&dyn Lexicon>) -> Vec<Sent> {
    let mut out: Vec<Sent> = Vec::new();
    let mut current: Vec<u32> = Vec::new();
    let n = tokens.len();
    let mut i = 0usize;
    while i < n {
        let t = match tokens.get(i) {
            Some(t) => *t,
            None => break,
        };
        match t.kind {
            TokenKind::Space => {
                i += 1;
                continue;
            }
            TokenKind::BlockBreak => {
                flush(&mut out, &mut current, 0);
                i += 1;
                continue;
            }
            TokenKind::SoftBreak => {
                let before = prev_ns(tokens, i)
                    .and_then(|j| tokens.get(j))
                    .is_some_and(|x| is_break(x.kind));
                let after = next_ns(tokens, i)
                    .and_then(|j| tokens.get(j))
                    .is_some_and(|x| is_break(x.kind));
                if before || after {
                    flush(&mut out, &mut current, 0);
                }
                i += 1;
                continue;
            }
            _ => {}
        }
        current.push(i as u32);
        if t.kind == TokenKind::Punct {
            let txt = tok_text(src, &t);
            if in_list(SENTENCE_END, txt) {
                // Ein Punkt nach Zahl, Abkuerzung oder Einzelbuchstabe beendet den Satz nur, wo boundary.rs es entscheidet.
                // The flag ABBREVIATION stays on every listed word and single letter before a stop, as before F4.
                let mut keeps_open = false;
                if txt == "." {
                    if let Some(p) = prev_ns(tokens, i) {
                        if let Some(pt) = tokens.get(p).copied() {
                            if let Some(kind) = boundary::dotted_token(&pt, tok_text(src, &pt)) {
                                if pt.kind == TokenKind::Word {
                                    if let Some(w) = tokens.get_mut(p) {
                                        w.flags |= token_flags::ABBREVIATION;
                                    }
                                }
                                keeps_open = !boundary::ends_sentence(
                                    tokens, src, i, p, kind, &current, dictionary,
                                );
                            }
                        }
                    }
                }
                if keeps_open {
                    i += 1;
                    continue;
                }
                // Schliessende Zeichen direkt nach dem Satzende gehoeren noch zum Satz (Leerraum wird uebersprungen).
                let mut last = i;
                while let Some(nx) = next_ns(tokens, last) {
                    let closes = match tokens.get(nx) {
                        Some(x) => {
                            x.kind == TokenKind::Punct
                                && (in_list(SENTENCE_END, tok_text(src, x))
                                    || in_list(SENTENCE_CLOSERS, tok_text(src, x)))
                        }
                        None => false,
                    };
                    if !closes {
                        break;
                    }
                    current.push(nx as u32);
                    last = nx;
                }
                flush(&mut out, &mut current, scalar_of(txt));
                i = last + 1;
                continue;
            }
        }
        i += 1;
    }
    flush(&mut out, &mut current, 0);
    out
}
