// QG5 M3: Verberst-Aussage mit ausgelassenem Vorfeld (Vorfeldellipse, Typ „Hatte er oft.“, „Weiß man doch.“) für OG-DE-KOMMA-0070.
// Allgemeine Bedingung (Valenz und Anapher), alle drei müssen gelten, dann ist der Satz keine Entscheidungsfrage mit falschem Punkt:
//   1. Das Subjekt ist keine Anrede in der 2. Person (du, Höflichkeits-Sie); das prüft der Aufrufer.
//   2. Dem finiten Verb fehlt eine Ergänzung, die sein Valenzrahmen verlangt: jeder Rahmen des Verbs in der eigenen Valenzliste
//      (kasus/valenz, dieselben Daten wie ZEICHEN-0044) verlangt ein Akkusativobjekt, ein Prädikativ oder eine Satzergänzung, und hinter
//      dem Subjekt steht nur noch Adverbiales. Das Vorfeld wäre „das“ oder „es“ („Das hatte er oft.“). Ohne Rahmen für das Verb gilt das
//      bisherige Verhalten.
//   3. Der vorangehende Satz liefert den Bezug: er liegt im selben Absatz und endet nicht mit einem Fragezeichen.
use super::super::kasus::valenz::{frame_tokens, VERBEN};
use crate::contract::{Segmentation, TokenKind};
use crate::rules::words::Wd;
use crate::rules::Ctx;

/// Ergänzungen, die ein Valenzrahmen verlangen kann und die im Vorfeld als „das“ oder „es“ gedacht werden können
/// (Akkusativobjekt, Prädikativ, Satzergänzung).
const FOREFIELD_COMPLEMENTS: &[&str] = &["akk", "präd", "dass", "ob", "w-satz"];

/// Verlangt jeder Rahmen jedes finiten Verbs des Wortes mindestens eine der Ergänzungen? Ohne Eintrag in der Valenzliste: false.
fn every_frame_requires_complement(verb: &Wd) -> bool {
    let mut found = false;
    for a in verb.an.iter().filter(|a| a.tag.starts_with("VER:")) {
        let Some(entry) = VERBEN
            .binary_search_by(|e| e.lemma.cmp(&*a.lemma))
            .ok()
            .and_then(|i| VERBEN.get(i))
        else {
            continue;
        };
        found = true;
        let all_require = !entry.rahmen.is_empty()
            && entry.rahmen.iter().all(|r| {
                let (required, _) = frame_tokens(r);
                required.iter().any(|t| FOREFIELD_COMPLEMENTS.contains(t))
            });
        if !all_require {
            return false;
        }
    }
    found
}

/// Hinter dem Subjekt steht nur Adverbiales (keine Nominal-, Pronomen- oder Verbform, die eine Ergänzung sein könnte).
fn only_adverbials_follow(rest: &[Wd]) -> bool {
    rest.iter()
        .all(|w| !w.declared && !w.an.is_empty() && w.an.iter().all(|a| a.tag.starts_with("ADV")))
}

/// Anführungszeichen, die zwischen Satzende und nächstem Satzanfang stehen können.
fn is_quote(s: &str) -> bool {
    matches!(
        s,
        "„" | "“" | "”" | "»" | "«" | "‚" | "‘" | "’" | "‹" | "›" | "\"" | "'"
    )
}

/// Liegt vor dem Satz ab `start` im selben Absatz ein Satz, der nicht mit einem Fragezeichen endet (Bezug für das fehlende Vorfeld)?
fn antecedent_statement(ctx: &Ctx, seg: &Segmentation, start: u32) -> bool {
    let mut j = seg.tokens.partition_point(|t| t.start < start);
    while j > 0 {
        j -= 1;
        let t = &seg.tokens[j];
        match t.kind {
            TokenKind::Space | TokenKind::SoftBreak => {}
            TokenKind::BlockBreak => return false,
            TokenKind::Punct => {
                let text = ctx.text.get(t.start as usize..t.end as usize).unwrap_or("");
                if is_quote(text) {
                    continue;
                }
                return matches!(text, "." | "!" | "…");
            }
            _ => return false,
        }
    }
    false
}

/// Vorfeldellipse: `verb` ist das finite Verb am Satzanfang, `rest` die Wörter hinter dem Subjekt, `start` der Satzanfang.
/// Das Subjekt darf keine Anrede in der 2. Person sein (Aufrufer).
pub(super) fn is_forefield_ellipsis(
    ctx: &Ctx,
    seg: &Segmentation,
    verb: &Wd,
    rest: &[Wd],
    start: u32,
) -> bool {
    every_frame_requires_complement(verb)
        && only_adverbials_follow(rest)
        && antecedent_statement(ctx, seg, start)
}
