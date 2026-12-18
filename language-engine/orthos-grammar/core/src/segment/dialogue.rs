// W7-GrammatikEngine: Segmentierung, Dialogsegmente (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Direkte Rede = aeusserstes Anfuehrungspaar innerhalb eines Absatzes. Oeffnende und schliessende Zeichen folgen der
// deutschen, franzoesischen und schweizerischen Setzung: „…“, ‚…‘, »…«, «…», ‹…›, "…" (Stapel mit begrenzter Tiefe).
// Unpaarige Oeffner enden mit dem Absatz (BlockBreak) und ergeben kein Dialogsegment.
// Begleitsatz (carrier): Satz des oeffnenden Zeichens, sofern er ausser der Rede mindestens ein Wort enthaelt; Ende ist
// der Satz des schliessenden Zeichens, bei unmittelbar folgendem Komma, Semikolon oder Doppelpunkt der Satz dieses
// Zeichens. Ohne Wort ausserhalb der Rede gilt carrier = 0,0. Die Saetze stammen aus sentences().
// Komplexitaet: O(n) (ein Stapeldurchlauf, Satzzuordnung und Praefixzaehlung je einmal, IN_SPEECH je Token einmal).
use super::sentences::Sent;
use super::util::{low_mark_as_apostrophe, next_ns, tok_text};
use crate::contract::{token_flags, Dialogue, Token, TokenKind};

/// Hoechste Verschachtelungstiefe der Anfuehrungszeichen (darueber hinaus werden Oeffner ignoriert).
const MAX_DEPTH: usize = 16;

/// Kennzeichnung fehlender Zuordnung.
const NONE: u32 = u32::MAX;

/// Zulaessige schliessende Zeichen zu einem oeffnenden Anfuehrungszeichen (None: kein oeffnendes Zeichen). Komplexitaet O(1).
fn closers_for(s: &str) -> Option<&'static [&'static str]> {
    match s {
        "„" => Some(&["“", "”"][..]),
        "»" => Some(&["«"][..]),
        "«" => Some(&["»"][..]),
        "‚" => Some(&["‘", "’"][..]),
        "‹" => Some(&["›"][..]),
        "\"" => Some(&["\""][..]),
        _ => None,
    }
}

/// Aeussere Anfuehrungspaare (Index oeffnend, Index schliessend) je Absatz, in Textreihenfolge. Komplexitaet O(n).
pub fn pairs(tokens: &[Token], src: &str) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut stack: Vec<(&'static [&'static str], usize)> = Vec::new();
    let mut outer = 0usize;
    for (i, t) in tokens.iter().enumerate() {
        if t.kind == TokenKind::BlockBreak {
            stack.clear();
            continue;
        }
        if t.kind != TokenKind::Punct {
            continue;
        }
        let txt = tok_text(src, t);
        let top = stack.last().map(|entry| entry.0);
        if let Some(expected) = top {
            if expected.contains(&txt) {
                stack.pop();
                if stack.is_empty() {
                    out.push((outer, i));
                }
                continue;
            }
        }
        // F5b: a low single mark between two letters without a closing mark behind it stands for an apostrophe and opens no speech.
        if low_mark_as_apostrophe(tokens, src, i) {
            continue;
        }
        if let Some(expected) = closers_for(txt) {
            if stack.len() < MAX_DEPTH {
                if stack.is_empty() {
                    outer = i;
                }
                stack.push((expected, i));
            }
        }
    }
    out
}

/// Satzzuordnung je Token (NONE fuer Leerraum und Umbruch) sowie Praefixzaehlung der Wort- und Zahltoken.
/// Komplexitaet O(n + Saetze).
fn sentence_map(tokens: &[Token], sents: &[Sent]) -> (Vec<u32>, Vec<u32>) {
    let mut sent_of = vec![NONE; tokens.len()];
    for (si, s) in sents.iter().enumerate() {
        for &k in &s.toks {
            if let Some(slot) = sent_of.get_mut(k as usize) {
                *slot = si as u32;
            }
        }
    }
    let mut prefix: Vec<u32> = Vec::with_capacity(tokens.len() + 1);
    let mut acc = 0u32;
    prefix.push(0);
    for t in tokens {
        if matches!(t.kind, TokenKind::Word | TokenKind::Number) {
            acc += 1;
        }
        prefix.push(acc);
    }
    (sent_of, prefix)
}

/// Anzahl der Wort- und Zahltoken im Bereich [from, to) ueber das Praefixfeld. Komplexitaet O(1).
fn words_between(prefix: &[u32], from: usize, to: usize) -> bool {
    match (prefix.get(to), prefix.get(from)) {
        (Some(end), Some(begin)) => end > begin,
        _ => false,
    }
}

/// Bildet die Dialogsegmente, setzt Begleitsatz-Bereiche und das Flag IN_SPEECH. Komplexitaet O(n).
pub fn finish(
    tokens: &mut [Token],
    src: &str,
    sents: &[Sent],
    pairs: &[(usize, usize)],
) -> Vec<Dialogue> {
    let (sent_of, prefix) = sentence_map(tokens, sents);
    let mut out: Vec<Dialogue> = Vec::with_capacity(pairs.len());
    for &(oi, ci) in pairs {
        let (open_tok, close_tok) = match (tokens.get(oi), tokens.get(ci)) {
            (Some(a), Some(b)) => (*a, *b),
            _ => continue,
        };
        let quote_start = open_tok.start;
        let quote_end = close_tok.end;
        let open_sent = sent_of.get(oi).and_then(|s| sents.get(*s as usize));
        let first_open = open_sent.and_then(|s| s.toks.first()).map(|k| *k as usize);
        let (first_open, open_ok) = match first_open {
            Some(first) => (first, true),
            None => (oi, false),
        };
        if !open_ok {
            out.push(Dialogue {
                quote_start,
                quote_end,
                carrier_start: 0,
                carrier_end: 0,
            });
            continue;
        }
        let before = words_between(&prefix, first_open, oi);
        let carrier_start = if before {
            tokens.get(first_open).map_or(quote_start, |t| t.start)
        } else {
            quote_start
        };
        // Folgt unmittelbar ein Komma, Semikolon oder Doppelpunkt, reicht der Begleitsatz bis zum Satz dieses Zeichens.
        let continues = next_ns(tokens, ci).filter(|&j| {
            matches!(tokens.get(j), Some(t) if t.kind == TokenKind::Punct && matches!(tok_text(src, t), "," | ";" | ":"))
        });
        let end_idx = continues.unwrap_or(ci);
        let end_sent = sent_of.get(end_idx).and_then(|s| sents.get(*s as usize));
        let last = end_sent
            .and_then(|s| s.toks.last())
            .map_or(ci, |k| *k as usize);
        let after = words_between(&prefix, ci + 1, last + 1);
        let carrier_end = tokens.get(last).map_or(quote_end, |t| t.end);
        let (carrier_start, carrier_end) = if before || after {
            (carrier_start, carrier_end)
        } else {
            (0, 0)
        };
        out.push(Dialogue {
            quote_start,
            quote_end,
            carrier_start,
            carrier_end,
        });
    }
    for &(oi, ci) in pairs {
        for k in (oi + 1)..ci {
            if let Some(t) = tokens.get_mut(k) {
                t.flags |= token_flags::IN_SPEECH;
            }
        }
    }
    out
}
