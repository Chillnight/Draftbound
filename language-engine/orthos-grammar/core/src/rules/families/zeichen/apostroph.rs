// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0009 (Apostroph: unzulässiges Genitivapostroph und fehlendes Auslassungsapostroph),
// vorbehaltlich C0. GL-2a (Glossarzeile 14.26). Normbezug: Q-N01 RW2024 § 80 E1 (das Apostroph zur Abgrenzung des Genitiv-s bei
// Eigennamen ist nur möglich, wenn die Gesamtkonstruktion ein Eigenname ist; „Evas Mutter“, „Peters Brille“ ohne Apostroph,
// Textauszug Z. 16124–16141) und § 80 (3) und (4) (Apostroph markiert fehlende Buchstaben und Verschmelzungsformen, Z. 16079–16115).
// Muster A (Deppenapostroph): artikelloser Eigenname, dessen Stamm nicht auf s, ß, x, z oder ce endet, mit Genitivapostroph, vor einem
// Besitz- oder Personennomen aus geschlossener Liste. Befund: Apostroph entfällt (Ersatz „Annas“). Gesamtkonstruktionen mit
// Firmen- oder Ortsbezeichnungen liegen außerhalb der Liste und bleiben ohne Befund (§ 80 E1).
// Muster B (Verschmelzung): ein eigenständiges „s“ nach einem finiten Verb („ist s“) steht für die Verschmelzung „’s“ (es);
// Befund mit Vorschlag „’s“ (Löschbereich: Leerzeichen und s). GL-P2: Konfidenz 900, wenn ein Wort auf das s folgt
// („ist s schade“); bei Satzzeichen danach (Formel „ist s.“) nur Hinweis. Epoche: nur modern.
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Besitz- und Personennomen, vor denen ein Genitivapostroph bei artikellosen Eigennamen nicht zulässig ist (§ 80 E1). Eigene Liste.
const BESITZNOMEN: &[&str] = &[
    "Auto",
    "Bruder",
    "Buch",
    "Brille",
    "Fahrrad",
    "Frau",
    "Freund",
    "Freundin",
    "Geburtstag",
    "Haus",
    "Hund",
    "Hut",
    "Idee",
    "Katze",
    "Kind",
    "Kinder",
    "Mann",
    "Mutter",
    "Oma",
    "Onkel",
    "Opa",
    "Schwester",
    "Sohn",
    "Tante",
    "Tochter",
    "Vater",
];

/// Konfidenz (Tausendstel): Certain (900), GL-P2 (§ 80 E1: „Evas Mutter“, „Peters Brille“ ohne Apostroph; Muster B mit folgendem Wort).
const KONF_0009: u16 = 900;
/// Hinweis (GL-P2): Muster B ohne folgendes Wort; Befundart Hinweis, Konfidenz unter 900.
const KONF_HINWEIS_0009: u16 = 850;

/// Stamm eines Eigennamens mit Genitivapostroph („Anna’s“ → „Anna“), wenn der Stamm nicht auf s-Laut endet.
fn deppen_stamm(text: &str) -> Option<&str> {
    let stem = text
        .strip_suffix("’s")
        .or_else(|| text.strip_suffix("'s"))?;
    let first = stem.chars().next()?;
    if !first.is_uppercase() || stem.ends_with(['s', 'ß', 'x', 'z']) || stem.ends_with("ce") {
        return None;
    }
    Some(stem)
}

/// Prüft einen Satz auf ein unzulässiges Genitivapostroph oder ein fehlendes Verschmelzungsapostroph. O(T).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0009") else {
        return;
    };
    if !epoche_modern(ctx) || s.rede_or_mention() {
        return;
    }
    for k in 0..s.toks.len() {
        let Some(w) = s.wort(k) else { continue };
        if w.declared {
            continue;
        }
        if let Some(stamm) = deppen_stamm(w.text) {
            let follows_possession = s
                .afterwards(k)
                .and_then(|j| s.wort(j))
                .is_some_and(|n| BESITZNOMEN.contains(&n.text));
            if follows_possession {
                let t = &s.toks[k];
                // B-E2 (Katalog RK-E-112): „Peter's“ ist eine Option (zulässige Variante), kein Fehler.
                ctx.push_with_kind(
                    Finding {
                        rule: regel,
                        start: t.start,
                        end: t.end,
                        insertion: NO_INSERTION,
                        related: Vec::new(),
                        repl: vec![Replacement {
                            value: format!("{stamm}s"),
                            safety: EditSafety::SingleToken,
                        }],
                        konfidenz: KONF_0009,
                        evidence: vec![
                            ev("anchor", w.text),
                            ev("structure", "genitive-apostrophe"),
                            ev("expected", "no-apostrophe"),
                        ],
                    },
                    Kind::Option,
                );
                continue;
            }
        }
        // Muster B: eigenständiges s nach einem finiten Verb.
        if w.text != "s" {
            continue;
        }
        let Some(before) = s.before(k) else { continue };
        if s.toks[before].kind != TokenKind::Word {
            continue;
        }
        let Some(verb) = s.wort(before) else { continue };
        if verb.declared || !clearly_finite(verb) {
            continue;
        }
        let t = &s.toks[k];
        // GL-P2: Folgt ein Wort auf das „s“, ist „’s“ eindeutig; folgt Satzzeichen (Formel „ist s.“), bleibt es ein Hinweis.
        let follows_word = s
            .afterwards(k)
            .is_some_and(|j| s.toks[j].kind == TokenKind::Word);
        let mut finding = Finding {
            rule: regel,
            start: s.toks[before].end,
            end: t.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: "’s".to_string(),
                safety: EditSafety::SuggestOnly,
            }],
            konfidenz: if follows_word {
                KONF_0009
            } else {
                KONF_HINWEIS_0009
            },
            evidence: vec![
                ev("anchor", verb.text),
                ev("structure", "contraction"),
                ev("expected", "apostrophe"),
            ],
        };
        if follows_word {
            ctx.push(finding);
        } else {
            finding.evidence.push(ev("bedeutung", "offen"));
            ctx.push_with_kind(finding, Kind::Hint);
        }
    }
}
