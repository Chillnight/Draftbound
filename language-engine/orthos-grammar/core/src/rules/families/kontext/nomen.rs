// W7-GrammatikEngine P1 (Paket 1 „Drei Grundfälle“, R3, Leitfaden PAKET1-GRUNDFAELLE-LEITFADEN §2), vorbehaltlich C0.
// Regel OG-DE-KONTEXT-0043: „dass“ (Konjunktion) vor einem Nomen ohne Verbletztsatz wird „das“ („Das“ am Satzanfang).
// Muster: „dass“ + höchstens Adjektive + genau ein Nomen, dessen Lesarten alle Neutrum Singular sind; im Teilsatz bis zum
// nächsten Komma oder Satzende kein finites Verb und kein unbekanntes Wort (ein unbekanntes Wort könnte ein Verb sein).
// Beispiel: „spürte dass Gewicht dieser Stunde“ → „das Gewicht dieser Stunde“. Gegenfälle (kein Befund): „dass Wasser kocht“
// (finites Verb), „dass Kinder spielen“ (Nomen im Plural), Artikel oder Pronomen vor dem Nomen (kein Adjektiv-Nomen-Muster).
// Die direkte Rede wird geprüft (Modus P, Leitfaden DIREKTE-REDE §2). Art E, Konfidenz 900.
// Verhältnis zu KONTEXT-0002 (Artikelzweig „dass“ statt „das“): ein sicherer Befund dieser Regel an derselben Stelle bleibt
// erhalten (kein Doppelbefund); ein Hinweis oder unsicherer Befund von KONTEXT-0002 an derselben Stelle weicht dieser Regel.
// Komplexität je Kandidat: O(L) mit L Wörtern im Teilsatz.
use super::satz::{lesarten_alle, SentenceView};
use super::Fund;
use crate::contract::{Boundary, EditSafety, Kind, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „das“ statt „dass“ vor einem Nomen ohne Verbletztsatz (P1, R3).
pub const REGEL_DAS_NOMEN: &str = "OG-DE-KONTEXT-0043";
/// Regel-ID „dass“ statt „das“ (KONTEXT-0002): an derselben Stelle wird ihr unsicherer Befund ersetzt, ihr sicherer bleibt.
const REGEL_DASS: &str = "OG-DE-KONTEXT-0002";
/// Konfidenz des Befunds (sicher: certain).
const KONF_DAS_NOMEN: u16 = 900;

/// Adjektiv ohne weitere Lesart (kein Nomen, keine Konjunktion); deklarierte Wörter zählen nicht.
fn adjektiv(w: &Wd) -> bool {
    !w.declared && !w.an.is_empty() && lesarten_alle(w, |t| t.starts_with("ADJ"))
}

/// Nomen, dessen Lesarten alle Neutrum Singular sind; deklarierte Wörter zählen nicht (ihr Genus ist nicht belegt).
fn neutrum_sin_nomen(w: &Wd) -> bool {
    !w.declared
        && !w.an.is_empty()
        && lesarten_alle(w, |t| {
            t.starts_with("SUB") && t.contains(":NEU") && t.contains(":SIN")
        })
}

/// Prüft die Wörter einer Satzsicht auf „dass“ vor einem Nomen ohne Verbletztsatz (OG-DE-KONTEXT-0043). `out` sind die
/// Befunde der Familie KONTEXT dieses Satzes; die Regel verdrängt darin den unsicheren Befund von KONTEXT-0002 an derselben Stelle.
pub fn check(s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_DAS_NOMEN) else {
        return;
    };
    let Some(verdraengt) = rule_index(REGEL_DASS) else {
        return;
    };
    for (f, w) in s.worte.iter().enumerate() {
        let t = w.wd.text;
        let satzanfang = f == 0 && (t == "Dass" || t == "Daß");
        if !(matches!(t, "dass" | "daß") || satzanfang) {
            continue;
        }
        if !lesarten_alle(w.wd, |x| x.starts_with("KON:UNT")) {
            continue;
        }
        let Some(part) = s.teile.get(w.part) else {
            continue;
        };
        // Komma vor „dass“: eine Verbellipse bleibt möglich, die Bedeutung entscheidet (KONTEXT-0002 gibt dort einen Hinweis).
        let komma_before = w.pos == 0
            && w.part > 0
            && s.teile
                .get(w.part - 1)
                .is_some_and(|v| v.boundary == Boundary::Comma);
        if komma_before {
            continue;
        }
        let Some(sub) = s.worte.get(f + 1..part.end) else {
            continue;
        };
        // Höchstens Adjektive davor, dann genau ein Nomen im Neutrum Singular.
        let k = sub.iter().take_while(|x| adjektiv(x.wd)).count();
        let Some(nomen) = sub.get(k) else { continue };
        if !neutrum_sin_nomen(nomen.wd) {
            continue;
        }
        // Im Teilsatz bis zum Komma oder Satzende kein finites Verb und kein unbekanntes kleingeschriebenes Wort (könnte ein
        // Verb sein); unbekannte großgeschriebene Wörter sind Nomen im Satzinneren und blockieren nicht.
        if sub
            .iter()
            .any(|x| x.wd.any_finite() || (x.wd.an.is_empty() && !x.wd.first_upper()))
        {
            continue;
        }
        let target = if satzanfang { "Das" } else { "das" };
        // Ein sicherer KONTEXT-0002-Befund an derselben Stelle bleibt; sonst ersetzt er unsichere Befunde dieser Stelle.
        if out.iter().any(|(b, kind)| {
            b.start == w.wd.start
                && b.rule == verdraengt
                && *kind == Kind::Error
                && b.konfidenz >= 900
        }) {
            continue;
        }
        out.retain(|(b, _)| !(b.start == w.wd.start && b.rule == verdraengt));
        out.push((
            Finding {
                rule: regel,
                start: w.wd.start,
                end: w.wd.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: target.to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_DAS_NOMEN,
                evidence: vec![
                    ev("anchor", t),
                    ev("conjunction", t),
                    ev("subject", nomen.wd.text),
                    ev("expected", target),
                    ev("structure", "nomen"),
                ],
            },
            Kind::Error,
        ));
    }
}
