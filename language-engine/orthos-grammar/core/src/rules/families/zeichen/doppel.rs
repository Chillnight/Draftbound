// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0004 (Doppelpunkt vor Aufzählung fehlt), vorbehaltlich C0.
// Norm: Q-N01 RW2024 § 75 E1 (der Doppelpunkt zeigt eine Ankündigung an; kein Doppelpunkt bei vollständiger grammatischer
// Abhängigkeit; Z. 14853–15010), § 75 E2 (ankündigende Einheiten), Vorlage „Folgende Termine bitte wahrnehmen:“.
// Ausgelöst nur, wenn der Satz mit „Folgendes“ oder „wie folgt“ endet und der nächste Satz im selben Absatz eine
// Aufzählung ist (keine finite Lesart, Komma oder „und“/„oder“). Direkte Rede nach der Ankündigung bleibt ausgenommen
// (Bestandsregel DB-DE-DIALOG-0002). Ohne eindeutige Ankündigung keine Meldung.
// Komplexität O(T + W · K) je Satz (der Folgesatz wird einmal aufgebaut).
// GL-P2: Sicher (900) nur, wenn der Folgesatz eine Nomen-Aufzählung ist, die mit einem Punkt endet (§ 75 E2); sonst Hinweis (850).
use super::sicht::{Sicht, AUSSCHLUSS, STRICH};
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz (Tausendstel): Certain (900), GL-P2: Ankündigung „Folgendes“ oder „wie folgt“ mit nominaler Aufzählung (§ 75 E2).
const KONF_0004: u16 = 900;
/// Hinweis (GL-P2): Folgesatz ist keine sichere Nomen-Aufzählung; Befundart Hinweis, Konfidenz unter 900.
const KONF_HINWEIS_0004: u16 = 850;

/// Prüft einen Satz auf einen fehlenden Doppelpunkt nach einer Ankündigung.
pub fn check(ctx: &mut Ctx, seg: &Segmentation, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0004") else {
        return;
    };
    if s.satz.terminal != u32::from('.')
        || s.rede_or_mention()
        || s.has_zeichen(AUSSCHLUSS)
        || s.has_zeichen(STRICH)
        || s.has_zeichen(&["-", "\u{2011}", "\u{2010}"])
    {
        return;
    }
    let Some(ende) = s.last() else { return };
    if s.toks[ende].kind != TokenKind::Punct || s.toks[ende].text != "." {
        return;
    }
    let Some(before) = s.before(ende) else { return };
    if s.toks[before].kind != TokenKind::Word {
        return;
    }
    let Some(last_word) = s.wort(before) else {
        return;
    };
    let lw = last_word.lower();
    let anker: String = if lw == "folgendes" {
        last_word.text.to_string()
    } else if lw == "folgt" {
        let Some(before_before) = s.before(before) else {
            return;
        };
        match s.wort(before_before) {
            Some(like) if like.lower() == "wie" => format!("{} {}", like.text, last_word.text),
            _ => return,
        }
    } else {
        return;
    };
    // Der nächste Satz muss im selben Absatz liegen (nur Leerraum und einzelne Zeilenenden dazwischen).
    let idx = seg
        .sentences
        .partition_point(|x| x.tok_start < s.satz.tok_start);
    let Some(sequence) = seg.sentences.get(idx + 1) else {
        return;
    };
    let Some(between) = seg
        .tokens
        .get(s.satz.tok_end as usize..sequence.tok_start as usize)
    else {
        return;
    };
    if between.iter().any(|t| t.kind == TokenKind::BlockBreak) {
        return;
    }
    // Folgesatz: keine gemeinsame Sicht dieses Satzes; Analyse wie bisher (quelle = None).
    let Some(s2) = Sicht::build(ctx.text, seg, sequence, ctx.lex, ctx.region, None) else {
        return;
    };
    if s2.rede_or_mention()
        || s2.has_zeichen(AUSSCHLUSS)
        || s2.has_zeichen(STRICH)
        || s2.has_zeichen(&["-", "\u{2011}", "\u{2010}"])
    {
        return;
    }
    let Some(first) = s2.erstes() else { return };
    if !matches!(s2.toks[first].kind, TokenKind::Word | TokenKind::Number) {
        return;
    }
    let worte2 = s2.worte();
    if worte2.is_empty() {
        return;
    }
    for &k in &worte2 {
        let Some(w) = s2.wort(k) else { return };
        if w.any_finite() {
            return;
        }
    }
    let has_komma = s2
        .toks
        .iter()
        .any(|t| t.kind == TokenKind::Punct && t.text == ",");
    let has_and_or = worte2.iter().any(|&k| {
        s2.wort(k)
            .is_some_and(|w| matches!(w.lower().as_ref(), "und" | "oder"))
    });
    if !has_komma && !has_and_or {
        return;
    }
    // GL-P2: Sicher nur, wenn der Folgesatz mit einem Nomen beginnt und mit einem Punkt endet; sonst Hinweis.
    let nomen_am_start = s2
        .wort(first)
        .is_some_and(|w| w.has_tag(|t| t.starts_with("SUB")));
    let sicher = sequence.terminal == u32::from('.') && nomen_am_start;
    let point = &s.toks[ende];
    let mut finding = Finding {
        rule: regel,
        start: point.start,
        end: point.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ":".to_string(),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: if sicher { KONF_0004 } else { KONF_HINWEIS_0004 },
        evidence: vec![
            ev("anchor", &anker),
            ev("structure", "doppelpunkt"),
            ev("expected", ":"),
        ],
    };
    if sicher {
        ctx.push(finding);
    } else {
        finding.evidence.push(ev("bedeutung", "offen"));
        ctx.push_with_kind(finding, Kind::Hint);
    }
}
