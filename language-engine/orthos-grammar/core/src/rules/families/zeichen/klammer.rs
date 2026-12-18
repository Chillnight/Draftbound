// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0003 (ungepaarte Klammer im Absatz), vorbehaltlich C0.
// J-1 (Gruppe B, UNPAIRED_BRACKETS): erweitert um eckige und geschweifte Klammern; je Klammerpaar eigener Stapel.
// Herkunft der Erweiterung: LT UNPAIRED_BRACKETS (GenericUnpairedBracketsRule, LGPL-2.1, G30). Versionsnummer unverändert 1.
// Norm: Q-N01 RW2024 § 76 („Die Klammer ist ein stets paariges Zeichen“, Z. 15112–15200). Klammern dürfen über Satzgrenzen
// innerhalb eines Absatzes reichen (§ 76 E1, eingeklammerte Texte), daher läuft die Prüfung je Absatz (BlockBreak-Grenzen).
// Ausgenommen: Aufzählungszeichen „a)“, „1)“, „iv)“ und Smileys „:)“, „;)“, „:-(“ (unmittelbar angrenzende Zeichen).
// Nicht gemeldet werden Klammern in der Rede (IN_SPEECH) sowie Befunde an Absätzen, die als Fortsetzung eines Satzes im
// PDF-Text erkennbar sind (Kleinwort, Satzzeichen oder Anführung am Absatzbeginn bzw. -ende). Die Position der fehlenden
// Klammer wird nicht geraten; ohne Ersatz, nur die Meldung (M4-D12d). Komplexität O(L) je Absatz mit L Tokens.
use super::sicht::starts_continuation;
use crate::contract::{token_flags, EditSafety, Replacement, Segmentation, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Klammerpaare (öffnend, schließend) in fester Reihenfolge: runde, eckige, geschweifte Klammern.
const KLAMMERN: [(&str, &str); 3] = [("(", ")"), ("[", "]"), ("{", "}")];

/// Beginnt der Satz am Token tok_start einen Absatz? Davor stehen nur Leerraum, einzelne Zeilenenden oder der Textanfang
/// nach einem Absatzumbruch (BlockBreak).
pub fn paragraph_starts(seg: &Segmentation, tok_start: usize) -> bool {
    let mut j = tok_start;
    while j > 0 {
        j -= 1;
        match seg.tokens.get(j).map(|t| t.kind) {
            Some(TokenKind::Space) | Some(TokenKind::SoftBreak) => continue,
            Some(TokenKind::BlockBreak) => return true,
            _ => return false,
        }
    }
    true
}

/// Ist das Token k ein Zeichen unmittelbar nach einem Smiley-Zeichen (":", ";", "=", "-") ohne Leerraum?
fn an_smiley(seg: &Segmentation, text: &str, k: usize) -> bool {
    k >= 1
        && seg.tokens.get(k - 1).is_some_and(|p| {
            p.kind == TokenKind::Punct
                && matches!(
                    text.get(p.start as usize..p.end as usize),
                    Some(":")
                        | Some(";")
                        | Some("=")
                        | Some("-")
                        | Some("\u{2011}")
                        | Some("\u{2010}")
                )
        })
}

/// Ist die Klammer bei k eine Aufzählungsklammer („a)“, „1)“, „iv)“)? Das davorstehende Token ist dann eine Ziffer oder ein
/// einzelner Buchstabe bzw. eine kleine römische Zahl, unmittelbar vor der Klammer.
fn aufzaehlung(seg: &Segmentation, text: &str, k: usize) -> bool {
    let Some(p) = k.checked_sub(1).and_then(|j| seg.tokens.get(j)) else {
        return false;
    };
    let word = text.get(p.start as usize..p.end as usize).unwrap_or("");
    match p.kind {
        TokenKind::Number => word.chars().count() <= 3,
        TokenKind::Word => {
            let n = word.chars().count();
            n == 1 || (n <= 4 && word.chars().all(|c| "ivxlcdmIVXLCDM".contains(c)))
        }
        _ => false,
    }
}

/// Prüft die Klammern des Absatzes ab Token `start` (bis zum nächsten Absatzumbruch) und meldet ungepaarte Klammern.
pub fn check_paragraph(ctx: &mut Ctx, seg: &Segmentation, start: usize) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0003") else {
        return;
    };
    // Abgeschaltete Regel rechnet nichts (Laufzeit, Runde 2; die Befunde würden ohnehin verworfen).
    if ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    // Je Klammerpaar ein eigener Stapel (offene Öffner) und eine Liste überzähliger Schließer.
    let mut open: [Vec<usize>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut ueberzaehlig: [Vec<usize>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut k = start;
    while let Some(t) = seg.tokens.get(k) {
        if t.kind == TokenKind::BlockBreak {
            break;
        }
        if t.kind == TokenKind::Punct {
            if let Some(z) = text.get(t.start as usize..t.end as usize) {
                for (p, (opening, closing)) in KLAMMERN.iter().enumerate() {
                    if z == *opening {
                        if !an_smiley(seg, text, k) {
                            open[p].push(k);
                        }
                    } else if z == *closing {
                        // Eine Klammer, die eine offene schließt, ist stets paarig; Aufzählungsklammern gelten nur ohne Öffner.
                        if !an_smiley(seg, text, k)
                            && open[p].pop().is_none()
                            && !aufzaehlung(seg, text, k)
                        {
                            ueberzaehlig[p].push(k);
                        }
                    }
                }
            }
        }
        k += 1;
    }
    // Ungepaarte Klammern in direkter Rede oder Anführung sind Zitate des Zeichens („(“): nicht melden. Die Paarigkeit
    // selbst zählt auch in der Rede, damit eine Klammer, die außerhalb der Rede geschlossen wird, nicht als Fehler gilt.
    // Im PDF-Text kann der Öffner oder Schließer im benachbarten Absatzblock stehen (Fortsetzung): dann nicht melden.
    let ende = (start..seg.tokens.len())
        .find(|&j| seg.tokens[j].kind == TokenKind::BlockBreak)
        .unwrap_or(seg.tokens.len());
    // Eine Anführung, die über den Absatzumbruch läuft, beginnt im Absatz mit dem schließenden Zeichen: die Klammer des
    // Zitats steht dann im vorherigen Absatz.
    let first_quotation = (start..ende).find_map(|j| {
        let t = seg.tokens.get(j)?;
        if t.kind != TokenKind::Punct {
            return None;
        }
        match text.get(t.start as usize..t.end as usize)? {
            z @ ("„" | "“" | "”") => Some(z),
            _ => None,
        }
    });
    let quotation_continuation = matches!(first_quotation, Some("“" | "”"));
    let vorne_fortsetzung = quotation_continuation || starts_continuation(text, seg, start);
    let hinten_fortsetzung = starts_continuation(text, seg, ende);
    for (p, (oeffnend, schliessend)) in KLAMMERN.iter().enumerate() {
        for &j in open[p]
            .iter()
            .filter(|_| !hinten_fortsetzung && !quotation_continuation)
        {
            let Some(t) = seg.tokens.get(j) else { continue };
            if t.flags & token_flags::IN_SPEECH != 0 {
                continue;
            }
            ctx.push(Finding {
                rule: regel,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: Vec::new(),
                konfidenz: 950,
                evidence: vec![
                    ev("anchor", oeffnend),
                    ev("structure", "klammer"),
                    ev("expected", schliessend),
                ],
            });
        }
        for &j in ueberzaehlig[p].iter().filter(|_| !vorne_fortsetzung) {
            let Some(t) = seg.tokens.get(j) else { continue };
            if t.flags & token_flags::IN_SPEECH != 0 {
                continue;
            }
            ctx.push(Finding {
                rule: regel,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                // P6 (E-032): Ein überzähliges Schlusszeichen wird gelöscht („Prozent) im“ → „Prozent im“).
                repl: vec![Replacement {
                    value: String::new(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: 950,
                evidence: vec![
                    ev("anchor", schliessend),
                    ev("structure", "klammer"),
                    ev("expected", oeffnend),
                ],
            });
        }
    }
}
