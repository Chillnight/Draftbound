// W7-GrammatikEngine: OG-DE-VERB-0007 (Imperativform mit e/i-Wechsel), RA (Restpaket Grammatik, Punkt 2 Recall-Ausbau,
// Fachurteil G27), vorbehaltlich C0. Muster: Der einzige Teilsatz des Satzes beginnt mit der e-Form eines Verbs mit e/i-Wechsel
// (gebe, nehme, helfe, lese, esse, vergesse, sehe), das Satzschlusszeichen ist „!“ und danach folgt ein Wort, das kein Subjekt ist
// (Akkusativ- oder Dativpronomen, Artikel, Negation, Adverb). Ersatz: die Imperativform (gib, nimm, hilf, lies, iss, vergiss, sieh).
// Satzart Imperativ aus der Satzschicht: Satzanfang, Satzschlusszeichen „!“, kein Subjekt nach dem Verb. Anrede-Konstruktionen
// („Peter, gib …!“) sind nicht erfasst.
// Gegenfälle: „Ich gebe dir das!“ (Subjekt davor), „Gebe Gott, dass …!“ (Gott ist Subjekt, Optativ), „Lese ich richtig?“ (Frage).
// RK24-P19 (G2-019, Version 2): Befund als wahrscheinlicher Fehler (E?, Konfidenz 800). Neu: „Lese!“ (ohne weiteres Wort) mit „!“;
// mit „.“ nur mit Objekt direkt danach („Lese das Buch.“). Kein Befund bei ich/du im Teilsatz und bei einer Anrede „ihr“ im Satz
// (dann OG-DE-VERB-0060). Komplexität: O(1) je Satz (erstes Wort und zweites Wort).
use crate::contract::{Boundary, EditSafety, Replacement, Sentence};
use crate::rules::families::rk24p19::ihr_anrede_folgt;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub(crate) const ID_VERB_0007: &str = "OG-DE-VERB-0007";

/// Verben mit e/i-Wechsel im Imperativ: (e-Form der 1. Person Singular, i-Form des Imperativs, Grundform).
const E_I_VERBEN: [(&str, &str, &str); 7] = [
    ("gebe", "gib", "geben"),
    ("nehme", "nimm", "nehmen"),
    ("helfe", "hilf", "helfen"),
    ("lese", "lies", "lesen"),
    ("esse", "iss", "essen"),
    ("vergesse", "vergiss", "vergessen"),
    ("sehe", "sieh", "sehen"),
];

/// Satzschlusszeichen „!“ als Unicode-Skalar.
const AUSRUF: u32 = '!' as u32;

/// Satzschlusszeichen „.“ als Unicode-Skalar (RK24-P19: mit „.“ nur mit Objekt direkt danach).
const PUNKT: u32 = '.' as u32;

/// Prüft den ersten Teilsatz eines Satzes auf eine Imperativform mit e/i-Wechsel. `ti`: Index des Teilsatzes im Satz,
/// `boundary`: Grenze am Teilsatzende, `satz`: Satzschlusszeichen.
pub fn check(ctx: &mut Ctx, ws: &[Wd], ti: usize, boundary: Boundary, satz: &Sentence) {
    if satz.terminal != AUSRUF && satz.terminal != PUNKT {
        return;
    }
    let Some(regel) = rule_index(ID_VERB_0007) else {
        return;
    };
    // RK24-REST (G2-019): Steht ein Doppelpunkt im Teilsatz („Tipp: Vergesse nicht“), gilt der Teil dahinter als Satzanfang.
    let ws = match (0..ws.len().saturating_sub(1)).rev().find(|&c| {
        ctx.text
            .get(ws[c].end as usize..ws[c + 1].start as usize)
            .is_some_and(|g| g.contains(':'))
    }) {
        Some(c) => &ws[c + 1..],
        None => ws,
    };
    let Some(v) = ws.first() else { return };
    // RK24-REST (G2-019): auch der Teilsatz hinter einem Doppelpunkt („Tipp: Vergesse nicht“, „stand eingeritzt: Lese und verstehe“) und
    // der kurze Imperativsatz vor einem Komma („Vergesse nicht, …“).
    let after_doppelpunkt = ctx
        .text
        .get(..v.start as usize)
        .is_some_and(|t| t.trim_end().ends_with(':'));
    let short_before_komma =
        boundary == Boundary::Comma && ws.len() <= 3 && (ti == 0 || after_doppelpunkt);
    if !((ti == 0 || after_doppelpunkt) && boundary == Boundary::SentenceEnd) && !short_before_komma
    {
        return;
    }
    if v.declared || v.truncated || v.elided {
        return;
    }
    let klein = v.lower();
    let Some(&(_, imp, lemma)) = E_I_VERBEN.iter().find(|(e, _, _)| *e == klein.as_ref()) else {
        return;
    };
    // Die Form muss eine Verblesart der Grundform sein (aus der Lexik, keine Nomen- oder Adjektivlesart).
    // Hinter einem Doppelpunkt trägt das großgeschriebene Wort die Lesarten der Kleinform nicht („Tipp: Vergesse nicht“): Nachschlagen.
    let verb_lesart =
        v.an.iter()
            .any(|a| a.tag.starts_with("VER:") && &*a.lemma == lemma)
            || (after_doppelpunkt
                && v.first_upper()
                && ctx
                    .lex
                    .analyze(&klein, false, ctx.region)
                    .candidates
                    .iter()
                    .any(|c| c.tag.starts_with("VER:") && &*c.lemma == lemma));
    if !verb_lesart {
        return;
    }
    // RK24-P19: Ein Subjekt ich/du im Teilsatz oder eine Anrede „ihr“ im Satz (dann OG-DE-VERB-0060) lässt die Regel schweigen.
    if ws.iter().any(|w| matches!(&*w.lower(), "ich" | "du")) || ihr_anrede_folgt(ctx.text, v.end) {
        return;
    }
    // Das zweite Wort muss ein Objekt, Artikel, Negation oder Adverb sein; ein Subjekt (er, Gott, der Mann) bleibt ohne Befund.
    let n = ws.get(1);
    if n.is_some_and(|n| n.declared || n.truncated) {
        return;
    }
    let objekt_follows = n.is_some_and(|n| {
        n.has_tag(|t| {
            (t.starts_with("PRO:PER") && (t.contains(":AKK") || t.contains(":DAT")))
                || tags::any_prefix(t, &["ART", "PRO:DEM", "PRO:IND", "ADV", "NEG"])
        }) || tags::negation(&n.lower())
    });
    // Mit „!“ genügt auch ein einzelnes Wort („Lese!“); mit „.“ nur ein Objekt direkt danach.
    let without_word = n.is_none() && satz.terminal == AUSRUF;
    // RK24-REST: „Lese und verstehe.“: zweites Wort „und“, danach eine e-Form mit Verblesart (Koordination zweier Imperative).
    let and_verb = n.is_some_and(|n| &*n.lower() == "und")
        && ws.get(2).is_some_and(|x| {
            x.lower().ends_with('e')
                && x.an.iter().any(|a| a.tag.starts_with("VER:"))
                && !x.first_upper()
        });
    if !(objekt_follows || without_word || and_verb) {
        return;
    }
    let value = grossschreiben_wie(v.text, imp);
    let evidence = vec![
        ev("verb", v.text),
        ev("expected", &value),
        ev("verb2", lemma),
        ev("structure", "imperativ"),
    ];
    ctx.push(Finding {
        rule: regel,
        start: v.start,
        end: v.end,
        insertion: NO_INSERTION,
        related: n.map(|n| vec![(n.start, n.end)]).unwrap_or_default(),
        repl: vec![Replacement {
            value,
            safety: EditSafety::SingleToken,
        }],
        // RK24-P19 (G2-019): wahrscheinlicher Fehler (E?).
        konfidenz: 800,
        evidence,
    });
}

/// Die Imperativform in der Schreibung des Originals: großgeschrieben, wenn das Ausgangswort großgeschrieben ist.
fn grossschreiben_wie(original: &str, imp: &str) -> String {
    if original.chars().next().is_some_and(char::is_uppercase) {
        let mut zeichen = imp.chars();
        match zeichen.next() {
            Some(erster) => format!("{}{}", erster.to_uppercase(), zeichen.as_str()),
            None => String::new(),
        }
    } else {
        imp.to_string()
    }
}
