// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0012 (Abkürzungspunkt fehlt bei konventionalisierter Kürzung), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.33). Normbezug: Q-N01 RW2024 § 82 (1) und (2) (konventionalisierte Kürzungen mit Abkürzungspunkt, z. B.
// „usw.“, „usf.“, „z. B.“, „a. D.“, „bzw.“, „Bsp.“, „bzgl.“, „Nr.“, „Str.“, „Abb.“, „ca.“, „vgl.“, „Bd.“, „Bde.“; Textauszug
// Z. 16316–16393) und § 67 E4 (Beispiel „etc.“, Z. 12241–12252). Die Liste ist eine eigene, geschlossene Auswahl dieser Norm-
// beispiele; sie übernimmt keine fremde Liste. Befund: Abkürzungspunkt nach dem Kürzel, wenn kein Punkt folgt (Einfügung).
// GL-P2: Alle Kürzungen beider Listen erhalten Konfidenz 900 (certain): § 82 (1) und (2) verlangen den Abkürzungspunkt für
// diese konventionalisierten Kürzungen. Ausgenommen sind Kürzel, die unmittelbar an einen Bindestrich grenzen (Zusammensetzung).
// Maßeinheiten und Ländernamen (§ 82 E2) stehen ohne Punkt und sind nicht in der Liste. Epoche: nur modern.
use super::sicht::Sicht;
use crate::contract::{EditSafety, Replacement, TokenKind};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Eindeutige Kürzungen (Norm § 82 (1) und (2), § 67 E4): Konfidenz 900 (certain).
const SICHER: &[&str] = &["usw", "usf", "etc", "bzw", "bzgl", "Bde"];
/// Weitere konventionalisierte Kürzungen (Norm § 82 (2)): Konfidenz 900 wie SICHER (GL-P2).
const KONVENTIONELL: &[&str] = &["Abb", "Bd", "Bsp", "ca", "Nr", "Str", "vgl"];

/// Konfidenz (Tausendstel) aller Befunde dieser Regel (GL-P2, § 82 (1) und (2)): Certain.
const KONF_0012: u16 = 900;

/// Grenzt ein Bindestrich unmittelbar (ohne Leerraum) an die Kürzung an, vor dem ersten oder nach dem letzten Token?
fn bindestrich_angrenzend(s: &Sicht, first: usize, last: usize) -> bool {
    let dash = |j: usize| {
        s.toks.get(j).is_some_and(|t| {
            t.kind == TokenKind::Punct && matches!(t.text, "-" | "\u{2010}" | "\u{2011}")
        })
    };
    let before = first.checked_sub(1).is_some_and(&dash);
    before || dash(last + 1)
}

/// P6 (E-034, E-039): Ist das Wort eine konventionalisierte Kürzung (mit Abkürzungspunkt)?
pub(super) fn ist_kuerzung(word: &str) -> bool {
    SICHER.contains(&word) || KONVENTIONELL.contains(&word)
}

/// Prüft einen Satz auf eine konventionalisierte Kürzung ohne Abkürzungspunkt. O(T).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0012") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    for k in 0..s.toks.len() {
        let Some(w) = s.wort(k) else { continue };
        if w.declared {
            continue;
        }
        let sicher = SICHER.contains(&w.text);
        let konventionell = KONVENTIONELL.contains(&w.text);
        // Mehrwort-Kürzung „z. B.“ und „a. D.“: zwei Einzelbuchstaben, der zweite Buchstabe wird geprüft.
        let (anchor_token, kuerzung) = if w.text == "z" || w.text == "a" {
            let Some(after) = s.afterwards(k) else {
                continue;
            };
            let Some(second) = s.wort(after) else {
                continue;
            };
            let fits =
                (w.text == "z" && second.text == "B") || (w.text == "a" && second.text == "D");
            if !fits {
                continue;
            }
            (after, format!("{} {}", w.text, second.text))
        } else if sicher || konventionell {
            (k, w.text.to_string())
        } else {
            continue;
        };
        let follows_point = s
            .afterwards(anchor_token)
            .is_some_and(|j| s.toks[j].kind == TokenKind::Punct && s.toks[j].text == ".");
        if follows_point {
            continue;
        }
        let t = &s.toks[anchor_token];
        // GL-P2: Ein Bindestrich unmittelbar neben dem Kürzel macht daraus eine Zusammensetzung, keine Kürzung.
        if bindestrich_angrenzend(s, k, anchor_token) {
            continue;
        }
        // P6 (E-037): Die Mehrwort-Kürzung „z. B.“ ohne Punkte wird als Ganzes ersetzt, nicht nur mit einem Punkt ergänzt.
        let (start, end, insertion, value, safety) = if anchor_token != k {
            (
                s.toks[k].start,
                t.end,
                NO_INSERTION,
                format!("{}. {}.", s.toks[k].text, t.text),
                EditSafety::SingleToken,
            )
        } else {
            (
                t.end,
                t.end,
                t.end,
                ".".to_string(),
                EditSafety::MinimalInsert,
            )
        };
        ctx.push(Finding {
            rule: regel,
            start,
            end,
            insertion,
            related: Vec::new(),
            repl: vec![Replacement { value, safety }],
            konfidenz: KONF_0012,
            evidence: vec![
                ev("anchor", &kuerzung),
                ev("structure", "abbreviation"),
                ev("expected", "."),
            ],
        });
    }
}
