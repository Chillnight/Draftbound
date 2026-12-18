// W7-GrammatikEngine: Regel KONTEXT-0006 (war/wahr), M4-D11, GL-P3 (Präzision), vorbehaltlich C0.
// Zwei Befundzweige, jeweils nur bei eindeutiger Satzstruktur:
//   (a) „war“ statt „wahr“: „war“ ist das letzte Wort seines Teilsatzes. Davor steht als einzige finite Verbform im
//       Teilsatz eine Kopula (sein, werden, bleiben, scheinen), und direkt vor „war“ steht die Kopula oder „nicht“/„nie“
//       nach der Kopula. Dann ist „war“ ein Prädikatsadjektiv, also „wahr“. Ersatz „wahr“ (SingleToken), Konfidenz 900
//       (GL-P3, vorher 850): Auf eine Kopula folgt keine zweite finite Form von „sein“, daher ist „war“ hier nie Verbform.
//   (b) „wahr“ statt „war“: „wahr“ steht direkt nach einem Personalpronomen am Teilsatzanfang, im Teilsatz gibt es keine
//       andere finite Verbform, und danach folgt eine Ergänzung (Adjektiv, Adverb, Präposition, Artikel oder Substantiv).
//       Dann ist „wahr“ die Verbform von „sein“. Ersatz „war“ (SingleToken), Konfidenz 900 (GL-P3, vorher 850): Nach
//       einem Personalpronomen hat „wahr“ als Adjektiv keine Stelle ohne Kopula.
// P4b (K12, Modus P, DIREKTE-REDE §2): direkte Rede ist nicht ausgenommen (beide Zweige wie im Erzähltext). Ausschlüsse:
// unbekannte, deklarierte und abgeschnittene Wörter, Lesarten außerhalb der geprüften Wortarten. Zweig b zählt nach einer
// nebenordnenden Konjunktion am Teilsatzanfang (aber, und, doch, oder, sondern, denn) das zweite Wort als Subjekt.
// Komplexität je Satz: O(W · K) mit W Wörtern und K Lesarten je Wort.
use super::satz::{lesart_any, personal, unknown, SentenceView, Wort};
use super::Fund;
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::tags;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „war“/„wahr“.
pub const REGEL_WAHR: &str = "OG-DE-KONTEXT-0006";
/// Konfidenz Zweig (a) „war“ statt „wahr“ (GL-P3: eindeutig).
pub const KONF_WAR_STATT_WAHR_PRAED: u16 = 900;
/// Konfidenz Zweig (b) „wahr“ statt „war“ (GL-P3: eindeutig).
pub const KONF_WAHR_STATT_WAR: u16 = 900;

/// Prüft die Wörter „war“ und „wahr“ eines Satzes. Komplexität O(W · K).
pub fn check(s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_WAHR) else {
        return;
    };
    for (f, w) in s.worte.iter().enumerate() {
        match w.wd.text {
            "war" => true_instead_war(s, f, regel, out),
            "wahr" => war_instead_true(s, f, regel, out),
            _ => {}
        }
    }
}

/// Zweig (a): „war“ als Prädikatsadjektiv am Teilsatzende nach einer Kopula. Komplexität O(L) mit L Wörtern im Teilsatz.
fn true_instead_war(s: &SentenceView, f: usize, regel: u16, out: &mut Vec<Fund>) {
    let Some(w) = s.worte.get(f) else { return };
    // „war“ nur als Präteritum Singular von „sein“: alle Lesarten sind finit, Präteritum, Singular, Lemma „sein“.
    let praeteritum_sein = !w.wd.an.is_empty()
        && w.wd.an.iter().all(|a| {
            &*a.lemma == "sein"
                && tags::finite(&a.tag).is_some_and(|fi| fi.tense == "PRT" && fi.number == "SIN")
        });
    if w.wd.declared || !praeteritum_sein {
        return;
    }
    let Some(teil) = s.teile.get(w.part) else {
        return;
    };
    // „war“ ist das letzte Wort seines Teilsatzes, und davor steht ein weiteres Wort im Teilsatz.
    if f + 1 != teil.end || f < teil.start + 1 {
        return;
    }
    // Im Teilsatz vor „war“ gibt es genau eine finite Verbform: die Kopula.
    let mut finit = (teil.start..f).filter(|&k| s.worte.get(k).is_some_and(|x| x.wd.any_finite()));
    let (Some(k_kopula), None) = (finit.next(), finit.next()) else {
        return;
    };
    let Some(kopula) = s.worte.get(k_kopula) else {
        return;
    };
    if kopula.wd.an.is_empty()
        || !kopula
            .wd
            .an
            .iter()
            .all(|a| matches!(&*a.lemma, "sein" | "werden" | "bleiben" | "scheinen"))
    {
        return;
    }
    // Zwischen Kopula und „war“ höchstens „nicht“ oder „nie“.
    let between = f - 1 - k_kopula;
    let preface = match between {
        0 => s.worte.get(k_kopula),
        1 => s
            .worte
            .get(f - 1)
            .filter(|x| matches!(x.wd.text, "nicht" | "nie")),
        _ => None,
    };
    let Some(vorwort) = preface else { return };
    out.push((
        Finding {
            rule: regel,
            start: w.wd.start,
            end: w.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: "wahr".to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_WAR_STATT_WAHR_PRAED,
            evidence: vec![
                ev("anchor", vorwort.wd.text),
                ev("verb", kopula.wd.text),
                ev("structure", "praedikativ"),
                ev("expected", "wahr"),
            ],
        },
        Kind::Error,
    ));
}

/// Zweig (b): „wahr“ als Verbform nach einem Subjekt am Teilsatzanfang. Komplexität O(L) mit L Wörtern im Teilsatz.
fn war_instead_true(s: &SentenceView, f: usize, regel: u16, out: &mut Vec<Fund>) {
    let Some(w) = s.worte.get(f) else { return };
    // „wahr“ hat keine finite Lesart, aber mindestens eine Adjektivlesart.
    if w.wd.declared
        || w.wd.number
        || w.wd.any_finite()
        || !lesart_any(w.wd, |x| x.starts_with("ADJ"))
    {
        return;
    }
    let Some(teil) = s.teile.get(w.part) else {
        return;
    };
    // P4b: Das Subjekt ist das erste Wort des Teilsatzes, nach einer nebenordnenden Konjunktion am Teilsatzanfang das zweite
    // (Aber er war da). Es ist ein Personalpronomen, und „wahr“ folgt direkt darauf.
    let head = if s.worte.get(teil.start).is_some_and(|x| {
        matches!(
            x.wd.text,
            "aber"
                | "und"
                | "doch"
                | "oder"
                | "sondern"
                | "denn"
                | "Aber"
                | "Und"
                | "Doch"
                | "Oder"
                | "Sondern"
                | "Denn"
        )
    }) {
        teil.start + 1
    } else {
        teil.start
    };
    if f != head + 1 {
        return;
    }
    let Some(subjekt) = s.worte.get(head) else {
        return;
    };
    if !personal(subjekt.wd) || subjekt.wd.declared || subjekt.wd.number {
        return;
    }
    // Nach „wahr“ folgt eine Ergänzung im selben Teilsatz.
    if f + 1 >= teil.end {
        return;
    }
    let Some(sequence) = s.worte.get(f + 1) else {
        return;
    };
    if sequence.wd.any_finite()
        || sequence.wd.declared
        || sequence.wd.number
        || unknown(sequence.wd)
    {
        return;
    }
    if !lesart_any(sequence.wd, |x| {
        x.starts_with("ADJ")
            || x.starts_with("ADV")
            || x.starts_with("PRP")
            || x.starts_with("ART")
            || x.starts_with("SUB")
    }) {
        return;
    }
    // Im ganzen Teilsatz gibt es keine andere finite Verbform.
    if s.worte
        .get(teil.start..teil.end)
        .unwrap_or(&[])
        .iter()
        .any(|x: &Wort<'_, '_>| x.wd.any_finite())
    {
        return;
    }
    out.push((
        Finding {
            rule: regel,
            start: w.wd.start,
            end: w.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: "war".to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_WAHR_STATT_WAR,
            evidence: vec![
                ev("subject", subjekt.wd.text),
                ev("structure", "verbform"),
                ev("expected", "war"),
            ],
        },
        Kind::Error,
    ));
}
