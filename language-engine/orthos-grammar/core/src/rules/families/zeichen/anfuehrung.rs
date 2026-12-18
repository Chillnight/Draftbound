// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0010 (Anführungszeichen fehlen bei direkter Rede nach dem Trägersatz), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.28). Normbezug: Q-N01 RW2024 § 79 E1 (1) (der Trägersatz vor der angeführten Einheit steht mit Doppelpunkt;
// Textauszug Z. 15890–15895) und § 79 (Anführungszeichen markieren die wörtliche Rede, paarig; Z. 15674–15688).
// Auslösung: ein Trägersatz mit einem Verb des Sagens (Liste unten), dann genau ein Doppelpunkt, danach ein großgeschriebenes Wort
// mit einem finiten Verb und ein Satzende (. ! ?) ohne jedes Anführungszeichen im Satz. Befund: die wörtliche Rede wird in
// Anführungszeichen gesetzt, das Satzschlusszeichen steht innerhalb (Vorschlag „…!“, Q-N01 § 79 E1, Z. 15938–15939). Mehrdeutig bleiben Sätze mit Anführungszeichen (paarig oder ungepaart über Absätze),
// Erwähnungen und Sätze ohne finites Verb nach dem Doppelpunkt. GL-P2: Konfidenz 900 (certain), weil § 79 E1 (1) die
// Anführungszeichen nach dem Trägersatz mit Doppelpunkt verlangt. Epoche: nur modern.
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::tags;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Ein Wort des Satzes ist nur im Konjunktiv I oder II lesbar (indirekte oder irreale Rede). Formen mit Indikativlesart
/// (etwa „komme“) zählen nicht; so bleibt wörtliche Rede („Ich komme gleich“) erhalten.
fn konjunktiv(s: &Sicht) -> bool {
    let words = s.worte();
    // Nur im Konjunktiv lesbar (etwa „wäre“).
    let only_konjunktiv = words.iter().any(|&j| {
        s.wort(j).is_some_and(|w| {
            let finit: Vec<_> = w.an.iter().filter_map(|a| tags::finite(&a.tag)).collect();
            !finit.is_empty() && finit.iter().all(|f| f.tense == "KJ1" || f.tense == "KJ2")
        })
    });
    // Konjunktiv I in dritter Person Singular nach einem Subjekt „es“, „er“, „sie“ oder „man“ („Es denke …“).
    let third_person_kj1 = words.windows(2).any(|p| {
        let subjekt = s
            .wort(p[0])
            .is_some_and(|w| matches!(w.lower().as_ref(), "es" | "er" | "sie" | "man"));
        subjekt
            && s.wort(p[1]).is_some_and(|w| {
                w.an.iter()
                    .filter_map(|a| tags::finite(&a.tag))
                    .any(|f| f.person == b'3' && f.number == "SIN" && f.tense == "KJ1")
            })
    });
    only_konjunktiv || third_person_kj1
}

/// Anführungszeichen (Rede, Zitat, Erwähnung): ein Satz mit einem dieser Zeichen bleibt ohne Befund.
const ANFUEHRUNG: &[&str] = &["„", "“", "”", "«", "»", "\"", "‚", "‘", "’", "‹", "›"];
/// Verben des Sagens als Trägerverb (Lemma). Eigene Liste; Normbezug § 79 E1 (Trägersatz mit Verb des Sagens).
const SPRECHVERBEN: &[&str] = &[
    "antworten",
    "bemerken",
    "entgegnen",
    "erklären",
    "erwidern",
    "fragen",
    "flüstern",
    "fügen",
    "meinen",
    "murmeln",
    "rufen",
    "sagen",
    "schreien",
    "seufzen",
    "versichern",
    "wiederholen",
];
/// Konfidenz (Tausendstel): Certain (900), GL-P2 (§ 79 E1 (1)).
const KONF_0010: u16 = 900;
/// Hinweis (GL-P2): wörtliche Rede nicht sicher (Partizip, Präsens, Gedankenbericht oder Aussage in dritter Person); Konfidenz unter 900.
const KONF_HINWEIS_0010: u16 = 850;

/// Prüft einen Satz auf fehlende Anführungszeichen bei wörtlicher Rede nach einem Trägersatz mit Doppelpunkt. O(T + W).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0010") else {
        return;
    };
    if !epoche_modern(ctx)
        || s.rede_or_mention()
        || s.toks.iter().any(|t| ANFUEHRUNG.contains(&t.text))
    {
        return;
    }
    let doppel: Vec<usize> = (0..s.toks.len())
        .filter(|&k| s.toks[k].kind == TokenKind::Punct && s.toks[k].text == ":")
        .collect();
    let [k] = doppel.as_slice() else { return };
    let k = *k;
    let Some(before) = s.before(k) else { return };
    if s.toks[before].kind != TokenKind::Word {
        return;
    }
    let Some(verb) = s.wort(before) else { return };
    if verb.declared || !verb.an.iter().any(|a| SPRECHVERBEN.contains(&&*a.lemma)) {
        return;
    }
    let Some(first) = s.afterwards(k) else { return };
    if s.toks[first].kind != TokenKind::Word {
        return;
    }
    let Some(w1) = s.wort(first) else { return };
    if !w1.first_upper() || w1.declared {
        return;
    }
    let Some(ende) = s.last() else { return };
    if s.toks[ende].kind != TokenKind::Punct || !matches!(s.toks[ende].text, "." | "!" | "?") {
        return;
    }
    let Some(last_word) = s.before(ende) else {
        return;
    };
    if s.toks[last_word].kind != TokenKind::Word || last_word <= first {
        return;
    }
    // Das erste Wort darf selbst das finite Verb sein (Fragesatz: „Kommst du mit?“).
    let finit_afterwards = s
        .worte()
        .into_iter()
        .any(|j| j >= first && j < ende && s.wort(j).is_some_and(|w| clearly_finite(w)));
    if !finit_afterwards {
        return;
    }
    // Konjunktiv I oder II im Satz: indirekte oder irreale Rede, keine wörtliche Rede (kein Befund).
    if konjunktiv(s) {
        return;
    }
    let start = s.toks[first].start;
    let content_end = s.toks[last_word].end;
    let text: &str = ctx.text;
    let Some(content) = text.get(start as usize..content_end as usize) else {
        return;
    };
    let satzzeichen = s.toks[ende].text;
    // GL-P2: Sicher ist die wörtliche Rede nur mit einem finiten Präteritum des Sagens (kein Partizip), mit einer Frage oder einem
    // Ausruf oder einer ersten oder zweiten Person im angeführten Satz, und ohne Gedankenbericht im Satz. Sonst entscheidet die
    // Bedeutung (Gedankenmonolog, indirekte Wiedergabe): Hinweis.
    let praeteritum = verb
        .an
        .iter()
        .any(|a| tags::finite(&a.tag).is_some_and(|f| f.tense == "PRT"));
    let content_words: Vec<usize> = s
        .worte()
        .into_iter()
        .filter(|&j| j >= first && j < ende)
        .collect();
    let erste_zweite_person = content_words.iter().any(|&j| {
        s.wort(j).is_some_and(|w| {
            w.an.iter()
                .any(|a| tags::finite(&a.tag).is_some_and(|f| f.person == b'1' || f.person == b'2'))
        })
    });
    let question_or_ausruf = matches!(s.toks[ende].text, "?" | "!");
    let gedankenbericht = s.worte().into_iter().any(|j| {
        s.wort(j).is_some_and(|w| {
            w.an.iter()
                .any(|a| &*a.lemma == "denken" || &*a.lemma == "Gedanke")
        })
    });
    let sicher = praeteritum && !gedankenbericht && (question_or_ausruf || erste_zweite_person);
    let mut finding = Finding {
        rule: regel,
        start,
        end: s.toks[ende].end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: format!("„{content}{satzzeichen}“"),
            safety: EditSafety::SuggestOnly,
        }],
        konfidenz: if sicher { KONF_0010 } else { KONF_HINWEIS_0010 },
        evidence: vec![
            ev("anchor", verb.text),
            ev("structure", "speech-colon"),
            ev("expected", "quotes"),
        ],
    };
    if sicher {
        ctx.push(finding);
    } else {
        finding.evidence.push(ev("bedeutung", "offen"));
        ctx.push_with_kind(finding, Kind::Hint);
    }
}
