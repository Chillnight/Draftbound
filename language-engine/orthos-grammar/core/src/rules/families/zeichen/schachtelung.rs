// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0011 (Anführung in Anführung: einfache Anführungszeichen), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.30). Normbezug: Q-N01 RW2024 § 79 E2 (steht innerhalb einer Anführung eine weitere Anführung, steht die
// weitere in der Regel in halben Anführungszeichen; Textauszug Z. 15998–16006, Beispiel mit ‚…‘ in der Anführung).
// Auslösung: innerhalb eines Satzes öffnet ein „ innerhalb eines noch offenen „.
// QG5 (Version 2): Die offene äußere Anführung endet an jedem schließend STEHENDEN Zeichen (quote_role.rs: Stellung, nicht nur U+201C);
// ein falsch gesetztes Schlusszeichen (U+0022, U+201D) meldet ZEICHEN-0017 und schließt trotzdem, sodass eine folgende neue Rede im
// selben Satz keine Verschachtelung ist. Befund am inneren Öffnungszeichen (Vorschlag ‚) und
// am zugehörigen inneren schließenden Zeichen (Vorschlag ‘). GL-P2: Option (kein Fehler), weil die Norm „in der Regel“ sagt (§ 79 E2).
// Epoche: nur modern. Komplexität je Satz O(T) mit einem Zähler für die Schachtelungstiefe.
use super::quote_role::{quote_role, QuoteRole};
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Option (GL-P2, § 79 E2 „in der Regel“): Konfidenz unter 900, Befundart Option, kein Fehler.
const KONF_HINWEIS_0011: u16 = 820;

/// Prüft einen Satz auf ein doppeltes Anführungszeichen innerhalb eines doppelten. O(T).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0011") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    // Stapel der offenen Anführungen: true = deutsches „ (zählt für die Schachtelung), false = anderes öffnendes Zeichen.
    let mut open: Vec<bool> = Vec::new();
    for k in 0..s.toks.len() {
        let t = &s.toks[k];
        // Mehrabsätzige wörtliche Rede bleibt über den Absatzwechsel offen (legal): Schachtelung nur innerhalb eines Absatzes.
        if t.kind == TokenKind::BlockBreak {
            open.clear();
            continue;
        }
        if t.kind != TokenKind::Punct {
            continue;
        }
        match quote_role(s, k) {
            QuoteRole::Opening => {
                if t.text == "„" && open.iter().any(|&german| german) {
                    // Inneres Öffnungszeichen: halbes Anführungszeichen. Das zugehörige innere Schlusszeichen suchen.
                    ctx.push_with_kind(
                        Finding {
                            rule: regel,
                            start: t.start,
                            end: t.end,
                            insertion: NO_INSERTION,
                            related: Vec::new(),
                            repl: vec![Replacement {
                                value: "‚".to_string(),
                                safety: EditSafety::SingleToken,
                            }],
                            konfidenz: KONF_HINWEIS_0011,
                            evidence: vec![
                                ev("structure", "nested-quote"),
                                ev("expected", "single-quote"),
                                ev("bedeutung", "offen"),
                            ],
                        },
                        Kind::Hint,
                    );
                    if let Some(schliesst) = innerer_schluss(s, k) {
                        let c = &s.toks[schliesst];
                        ctx.push_with_kind(
                            Finding {
                                rule: regel,
                                start: c.start,
                                end: c.end,
                                insertion: NO_INSERTION,
                                related: Vec::new(),
                                repl: vec![Replacement {
                                    value: "‘".to_string(),
                                    safety: EditSafety::SingleToken,
                                }],
                                konfidenz: KONF_HINWEIS_0011,
                                evidence: vec![
                                    ev("structure", "nested-quote"),
                                    ev("expected", "single-quote"),
                                    ev("bedeutung", "offen"),
                                ],
                            },
                            Kind::Hint,
                        );
                    }
                }
                open.push(t.text == "„");
            }
            QuoteRole::Closing => {
                open.pop();
            }
            QuoteRole::Unclear => {}
        }
    }
}

/// Index des schließenden Zeichens, das das innere Öffnungszeichen bei `k` schließt (gleiche Tiefe). None, wenn es fehlt.
fn innerer_schluss(s: &Sicht, k: usize) -> Option<usize> {
    let mut depth = 0usize;
    for j in k..s.toks.len() {
        let t = &s.toks[j];
        if t.kind == TokenKind::BlockBreak {
            return None;
        }
        if t.kind != TokenKind::Punct {
            continue;
        }
        match quote_role(s, j) {
            QuoteRole::Opening => depth += 1,
            QuoteRole::Closing => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(j);
                }
            }
            QuoteRole::Unclear => {}
        }
    }
    None
}
