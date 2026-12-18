// W7-GrammatikEngine: RK24-P6 (Paket ZEICHEN), vorbehaltlich C0. Neue Regeln OG-DE-ZEICHEN-0046 bis 0048 (am Ende der Regeltabelle).
// 0046 (E-033): Gedankenstrich mit Leerraum öffnet einen Einschub, der zweite Strich fehlt (wahrscheinlicher Fehler). Der Einschub
//      endet vor dem ersten eindeutig finiten Verb; ein Erwartungswechsel („– und stand“, „– der Mann ging“) ist kein Einschub.
// 0047 (E-038): Maßeinheit mit überflüssigem Punkt, wenn der Satz danach mit einem Kleinwort weitergeht („5 km. bis“ → „5 km bis“).
// 0048 (E-024): Interjektion oder Antwortpartikel am Satzanfang ohne Komma vor einem Teilsatz (wahrscheinlicher Fehler).
// Präzision vor Recall: jede Regel meldet nur bei vollständig erkannter Konstruktion; sonst bleibt der Fall ohne Befund.
#![allow(dead_code)]

use super::sicht::Sicht;
use crate::contract::{EditSafety, Replacement, Segmentation, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz (Tausendstel): 850 = wahrscheinlicher Fehler, 900 = sicherer Fehler.
const KONF_0046: u16 = 850;
const KONF_0047: u16 = 900;
const KONF_0048: u16 = 850;

/// Wörter, mit denen ein Erwartungswechsel beginnt (kein Einschub).
const KEIN_EINSCHUB_BEGINN: &[&str] = &["und", "oder", "aber", "sondern", "denn", "doch"];
/// Artikel und Personalpronomen am Anfang des Teilsatzes (neuer Teilsatz statt Einschub).
const TEILSATZ_BEGINN: &[&str] = &[
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines",
    "er", "sie", "es", "wir", "ihr", "ich", "du", "man",
];
/// Grundeinheiten ohne Punkt (geschlossene Liste).
const MASSEINHEITEN: &[&str] = &[
    "m", "km", "cm", "mm", "g", "kg", "mg", "t", "l", "ml", "h", "s",
];
/// Interjektionen und Antwortpartikel, die am Satzanfang mit Komma vom Teilsatz getrennt werden.
const INTERJEKTIONEN: &[&str] = &[
    "ach", "oh", "ah", "hm", "ja", "nein", "na", "ei", "hey", "nun",
];
/// Erster Wortteil des Teilsatzes nach einer Interjektion (Artikel, Pronomen, Demonstrativ).
const TEILSATZ_NACH_INTERJEKTION: &[&str] = &[
    "der", "die", "das", "dieser", "diese", "dieses", "ich", "du", "er", "sie", "es", "wir", "ihr",
    "man", "ein", "eine", "einer",
];
/// Öffnende Anführungszeichen vor dem ersten Wort des Satzes.
const OEFFNENDE_ANFUEHRUNG: &[&str] = &["„", "\"", "»", "‚", "'"];

/// Präpositionen, die im Einschub eine Präpositionalgruppe eröffnen: dann ist es ein Erwartungswechsel mit neuem Teilsatz, kein Einschub.
const PRAEPOSITIONEN: &[&str] = &[
    "in", "im", "an", "am", "auf", "aus", "bei", "mit", "nach", "von", "vor", "zu", "zum", "zur",
    "über", "unter", "durch", "für", "gegen", "ohne", "um", "bis", "seit", "hinter", "neben",
    "zwischen", "wegen",
];

/// Text eines Tokens; leer, wenn außerhalb des Satzes.
fn tx<'s>(s: &'s Sicht<'_>, k: usize) -> &'s str {
    s.toks.get(k).map_or("", |t| t.text)
}

/// Token ist eine Zahl (Zahltoken oder Wort aus Ziffern).
fn is_number(s: &Sicht, k: usize) -> bool {
    s.toks.get(k).is_some_and(|t| {
        t.kind == TokenKind::Number
            || (t.kind == TokenKind::Word
                && !t.text.is_empty()
                && t.text.chars().all(|c| c.is_ascii_digit()))
    })
}

/// OG-DE-ZEICHEN-0046 (P6, E-033): Gedankenstrich mit Leerraum öffnet einen Einschub, dessen Schlussstrich fehlt.
pub fn check_insertion_closing(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0046") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    for k in 2..s.toks.len() {
        if s.toks[k].kind != TokenKind::Punct || s.toks[k].text != "–" {
            continue;
        }
        let before_empty = s.toks[k - 1].kind == TokenKind::Space;
        let after_empty = s
            .toks
            .get(k + 1)
            .is_some_and(|x| x.kind == TokenKind::Space);
        if !(before_empty && after_empty && s.toks[k - 2].kind == TokenKind::Word) {
            continue;
        }
        let Some(first) = s.toks.get(k + 2) else {
            continue;
        };
        if first.kind != TokenKind::Word {
            continue;
        }
        let kleinwort = first.text.to_lowercase();
        if KEIN_EINSCHUB_BEGINN.contains(&kleinwort.as_str())
            || TEILSATZ_BEGINN.contains(&kleinwort.as_str())
        {
            continue;
        }
        // Der Einschub endet vor dem ersten eindeutig finiten Verb. Ein Satzzeichen davor (Komma, zweiter Strich, Punkt) beendet
        // die Suche ohne Befund: dann ist das Paar vollständig oder der Einschub nicht eindeutig.
        let mut words = 0usize;
        let mut verb = None;
        for j in (k + 2)..s.toks.len().min(k + 16) {
            let tk = &s.toks[j];
            if tk.kind == TokenKind::Punct {
                break;
            }
            if tk.kind == TokenKind::Word {
                if s.wort(j).is_some_and(|w| clearly_finite(w)) {
                    // Kopula oder Hilfsverb des Seins nach dem Strich eröffnet einen neuen Teilsatz („– still war es“): kein Einschub.
                    if !s.wort(j).is_some_and(|w| {
                        w.an.iter().any(|a| matches!(&*a.lemma, "sein" | "werden"))
                    }) {
                        verb = Some(j);
                    }
                    break;
                }
                if PRAEPOSITIONEN.contains(&tk.text.to_lowercase().as_str()) {
                    break;
                }
                words += 1;
            }
        }
        let Some(v) = verb else { continue };
        if words == 0 || words > 6 || v < 2 || s.toks[v - 1].kind != TokenKind::Space {
            continue;
        }
        let vt = &s.toks[v];
        ctx.push(Finding {
            rule: regel,
            start: vt.start,
            end: vt.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("– {}", vt.text),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_0046,
            evidence: vec![
                ev("anchor", "–"),
                ev("structure", "einschub-schluss"),
                ev("expected", "–"),
            ],
        });
    }
}

/// OG-DE-ZEICHEN-0047 (P6, E-038): Maßeinheit mit überflüssigem Punkt; der Satz geht danach mit einem Kleinwort weiter.
pub fn pruefe_masseinheit(ctx: &mut Ctx, seg: &Segmentation, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0047") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    for k in 3..s.toks.len() {
        let t = &s.toks[k];
        if t.kind != TokenKind::Punct || t.text != "." {
            continue;
        }
        let einheit = &s.toks[k - 1];
        if einheit.kind != TokenKind::Word
            || einheit.end != t.start
            || !MASSEINHEITEN.contains(&einheit.text)
        {
            continue;
        }
        if s.toks[k - 2].kind != TokenKind::Space || !is_number(s, k - 3) {
            continue;
        }
        // Die Satzgrenze liegt nach dem Punkt: das Folgewort steht im Segment, nicht mehr im Satz.
        let g = s.satz.tok_start as usize + k;
        let Some(sequence) = seg.tokens.get(g + 1) else {
            continue;
        };
        let Some(word) = (g + 2..seg.tokens.len())
            .find(|&j| seg.tokens[j].kind != TokenKind::Space)
            .map(|j| &seg.tokens[j])
        else {
            continue;
        };
        let kleinwort = ctx
            .text
            .get(word.start as usize..word.end as usize)
            .is_some_and(|w| w.chars().next().is_some_and(|c| c.is_lowercase()));
        if sequence.kind != TokenKind::Space || word.kind != TokenKind::Word || !kleinwort {
            continue;
        }
        ctx.push(Finding {
            rule: regel,
            start: t.start,
            end: t.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: String::new(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_0047,
            evidence: vec![
                ev("anchor", "."),
                ev("structure", "masseinheit"),
                ev("expected", ""),
            ],
        });
    }
}

/// OG-DE-ZEICHEN-0048 (P6, E-024): Interjektion oder Antwortpartikel am Satzanfang ohne Komma vor einem Teilsatz.
pub fn pruefe_interjektion(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0048") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    // Erstes Wort des Satzes; öffnende Anführungszeichen davor zählen nicht.
    let Some(k) = (0..s.toks.len()).find(|&j| {
        let t = &s.toks[j];
        !(t.kind == TokenKind::Space
            || (t.kind == TokenKind::Punct && OEFFNENDE_ANFUEHRUNG.contains(&t.text)))
    }) else {
        return;
    };
    let head = &s.toks[k];
    if head.kind != TokenKind::Word || !INTERJEKTIONEN.contains(&head.text.to_lowercase().as_str())
    {
        return;
    }
    if s.toks.get(k + 1).is_none_or(|x| x.kind != TokenKind::Space) {
        return;
    }
    let Some(erstes) = s.toks.get(k + 2) else {
        return;
    };
    if erstes.kind != TokenKind::Word
        || !TEILSATZ_NACH_INTERJEKTION.contains(&erstes.text.to_lowercase().as_str())
    {
        return;
    }
    // Ein eindeutig finites Verb nach höchstens drei Wörtern (Teilsatz mit Subjekt), kein Satzzeichen davor.
    let mut woerter = 0usize;
    let mut teilsatz = false;
    for j in (k + 2)..s.toks.len().min(k + 12) {
        let tk = &s.toks[j];
        if tk.kind == TokenKind::Punct {
            break;
        }
        if tk.kind == TokenKind::Word {
            if s.wort(j).is_some_and(|w| clearly_finite(w)) {
                teilsatz = woerter >= 1;
                break;
            }
            woerter += 1;
            if woerter > 3 {
                break;
            }
        }
    }
    if !teilsatz {
        return;
    }
    ctx.push(Finding {
        rule: regel,
        start: head.start,
        end: head.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: format!("{},", head.text),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: KONF_0048,
        evidence: vec![
            ev("anchor", head.text),
            ev("structure", "interjektion"),
            ev("expected", ","),
        ],
    });
}
