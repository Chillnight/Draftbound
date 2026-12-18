// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0007 (Doppelpunkt vor einer Reihungskonjunktion), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.22, Ergänzung). Normbezug: Q-N01 RW2024 § 75 E1 (Z. 14893–14895: „Der Doppelpunkt steht nicht, wenn
// vollständige grammatische Abhängigkeit zwischen den Einheiten besteht.“), Beispiel „Er sagte, er komme morgen.“ (Z. 14896–14899).
// Auslösung: genau ein Doppelpunkt im Satz, vor dem ein finites Verb steht; unmittelbar danach folgt die Konjunktion „und“, „oder“
// oder „sowie“ (nicht „und zwar“); bis zum Satzende steht kein finites Wort (eine Wortgruppe wird fortgesetzt, eine Reihung).
// Befund am Doppelpunkt mit Löschvorschlag (SuggestOnly). Mehrdeutigkeit (Konjunktion vor einem Hauptsatz, Überschrift ohne finites
// Verb, direkte Rede, Erwähnung) führt zu keinem Befund. Epoche: nur modern. Komplexität je Satz O(T + W).
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Anführungszeichen (Rede, Zitat, Erwähnung): ein Satz mit einem dieser Zeichen bleibt ohne Befund.
const ANFUEHRUNG: &[&str] = &["„", "“", "”", "«", "»", "\"", "‚", "‘", "’", "‹", "›"];
/// Konfidenz (Tausendstel): Certain (900), GL-P2: Setzt sich die Konjunktion mit einem Nomen fort, ist der Doppelpunkt nach
/// § 75 E1 (vollständige grammatische Abhängigkeit) entbehrlich.
const KONF_0007: u16 = 900;
/// Hinweis (GL-P2): ohne nominale Fortsetzung (Ellipse) entscheidet die Bedeutung; Befundart Hinweis, Konfidenz unter 900.
const KONF_HINWEIS_0007: u16 = 820;

/// Prüft einen Satz auf einen Doppelpunkt vor einer Reihungskonjunktion. O(T + W).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0007") else {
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
    let Some(after) = s.afterwards(k) else { return };
    if s.toks[after].kind != TokenKind::Word {
        return;
    }
    let Some(kon) = s.wort(after) else { return };
    if kon.declared || !matches!(kon.lower().as_ref(), "und" | "oder" | "sowie") {
        return;
    }
    // „und zwar“ leitet eine Erläuterung ein und ist keine Reihung.
    if s.afterwards(after)
        .and_then(|j| s.wort(j))
        .is_some_and(|w| w.lower() == "zwar")
    {
        return;
    }
    // Hinter der Konjunktion steht kein finites Wort: nur dann setzt sich eine Wortgruppe fort.
    let sequence: Vec<usize> = s.worte().into_iter().filter(|&j| j > after).collect();
    if sequence.is_empty() {
        return;
    }
    for &j in &sequence {
        let Some(w) = s.wort(j) else { return };
        if w.declared || clearly_finite(w) {
            return;
        }
    }
    // Vor dem Doppelpunkt steht ein finites Verb: die Ankündigung ist ein Satz, keine Überschriftenzeile.
    if !s
        .worte()
        .iter()
        .filter(|&&j| j < k)
        .any(|&j| s.wort(j).is_some_and(|w| clearly_finite(w)))
    {
        return;
    }
    let Some(doppelpunkt) = s.toks.get(k) else {
        return;
    };
    // GL-P2: Setzt sich die Konjunktion mit einem Nomen fort („Äpfel: und Birnen“), ist der Doppelpunkt entbehrlich (§ 75 E1).
    let nominal = s
        .afterwards(after)
        .and_then(|j| s.wort(j))
        .is_some_and(|w| w.has_tag(|t| t.starts_with("SUB")));
    let mut finding = Finding {
        rule: regel,
        start: doppelpunkt.start,
        end: doppelpunkt.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: String::new(),
            safety: EditSafety::SuggestOnly,
        }],
        konfidenz: if nominal {
            KONF_0007
        } else {
            KONF_HINWEIS_0007
        },
        evidence: vec![
            ev("anchor", kon.text),
            ev("structure", "colon-series"),
            ev("expected", "no-colon"),
        ],
    };
    if nominal {
        ctx.push(finding);
    } else {
        finding.evidence.push(ev("bedeutung", "offen"));
        ctx.push_with_kind(finding, Kind::Hint);
    }
}
