// W7-GrammatikEngine: Regel KONTEXT-0007 (wenn/wen), M4-D11, vorbehaltlich C0.
// Befund: „wenn“ (nur Konjunktionslesart) steht direkt vor einer finiten Verbform desselben Teilsatzes. Eine
// Konjunktion wird im Deutschen nicht unmittelbar vor dem finiten Verb einer Frage gesetzt; dort steht ein Fragewort.
// Gemeint ist „wen“ (Akkusativ, Frage nach einer Person) oder „wann“ (Frage nach der Zeit). Beide Ersatzwörter sind
// nur Vorschläge (SuggestOnly), weil die Wahl Semantik und Valenz verlangt, die der Kern nicht liest (PM N-9).
// Ausschlüsse: direkte Rede (IN_SPEECH), Konjunktiv und Partizip als nächstes Wort, Kopula „sein“ und „werden“ als
// nächstes Wort, unbekannte, deklarierte und abgeschnittene Wörter. Die Regel prüft nur Wortart und Verbform, keine
// Bedeutung. Konfidenz 930 (Fehler sicher), Ersatz nur als Vorschlag.
// Komplexität je Satz: O(W · K) mit W Wörtern und K Lesarten je Wort.
use super::satz::{
    finit_verb_form, lesart_any, lesarten_alle, lookahead, personal, unknown, Lookahead,
    SentenceView,
};
use super::Fund;
use crate::contract::{Boundary, EditSafety, Kind, Replacement};
use crate::rules::tags;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „wenn“/„wen“.
pub const REGEL_WENN: &str = "OG-DE-KONTEXT-0007";
/// Konfidenz: „wenn“ direkt vor einer finiten Indikativform.
pub const KONF_WENN_VOR_VERB: u16 = 930;
/// Konfidenz (P4b, K12): „wen“ statt „wenn“ am Nebensatzanfang in einem Aussagesatz (Zweig d).
pub const KONF_WEN_STATT_WENN: u16 = 900;
/// Korrelate im Hauptsatz nach einem Nebensatz mit „wen“ (den, dem, der, die, das, denen, dessen, deren).
const KORRELAT: &[&str] = &[
    "den", "dem", "der", "die", "das", "denen", "dessen", "deren",
];
/// Fragewörter: steht eines davor im Satz, ist „wen“ in einer indirekten Frage („was er bezahlte, wen er grüßte“) korrekt.
const FRAGEWORT: &[&str] = &[
    "wer", "was", "wie", "wo", "wann", "warum", "wem", "wen", "wessen", "wohin", "woher", "wieso",
    "weshalb", "wozu", "wodurch", "womit", "wofür", "worauf", "woran", "wovon", "welche",
    "welcher", "welches", "welchen", "welchem",
];

/// Prüft „wenn“ und „Wenn“ eines Satzes. `satzzeichen`: Satzschlusszeichen (0 = keins). Zweig a (Frage): nur Fragesätze
/// mit „?“ („wenn kommt, was kommen muß.“ ist keine Frage nach Person oder Zeit). Zweig d (P4b, K12): „wen“ statt „wenn“ in
/// Aussagesätzen. Rede ist nicht ausgenommen (Modus P). Komplexität je Satz: O(W · K).
pub fn check(text: &str, s: &SentenceView, satzzeichen: u32, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_WENN) else {
        return;
    };
    if satzzeichen != u32::from('?') {
        for (f, w) in s.worte.iter().enumerate() {
            if matches!(w.wd.text, "wen" | "Wen") {
                wen_statt_wenn(text, s, f, regel, out);
            }
        }
        return;
    }
    for (f, w) in s.worte.iter().enumerate() {
        if !matches!(w.wd.text, "wenn" | "Wenn") {
            continue;
        }
        // Nur die Konjunktion „wenn“ (alle Lesarten KON:UNT).
        if !lesarten_alle(w.wd, |x| x.starts_with("KON:UNT")) {
            continue;
        }
        let Some(teil) = s.teile.get(w.part) else {
            continue;
        };
        if f + 1 >= teil.end {
            continue;
        }
        let Some(sequence) = s.worte.get(f + 1) else {
            continue;
        };
        if sequence.wd.declared || sequence.wd.number || unknown(sequence.wd) {
            continue;
        }
        // Das nächste Wort ist eine finite Verbform ohne nominale Lesart.
        if !finit_verb_form(sequence.wd) {
            continue;
        }
        // Danach folgt das Subjekt (Personalpronomen oder Nomen im Nominativ). Bei „wenn kommt, was kommen muß“ folgt
        // dagegen das Relativpronomen „was“, und die Wortfolge ist eine Konzessivfügung, keine Frage.
        if f + 2 >= teil.end {
            continue;
        }
        let Some(subjekt) = s.worte.get(f + 2) else {
            continue;
        };
        if subjekt.wd.declared || subjekt.wd.number || unknown(subjekt.wd) {
            continue;
        }
        if !personal(subjekt.wd)
            && !lesart_any(subjekt.wd, |t| {
                t.contains(":NOM")
                    && (t.starts_with("SUB") || t.starts_with("EIG") || t.starts_with("ART"))
            })
        {
            continue;
        }
        // Mindestens eine finite Lesart ist Indikativ Präsens oder Präteritum (Konjunktiv-Homographen wie „suchte“ und
        // nicht finite Lesarten wie die Imperativform „liebt“ stören nicht). Die Kopulaformen „sein“ und „werden“ als
        // finite Lesart bleiben außen vor („wenn ist es so“ ist mehrdeutig zu „wann“).
        let indikativ =
            sequence.wd.an.iter().any(|a| {
                tags::finite(&a.tag).is_some_and(|fi| fi.tense == "PRÄ" || fi.tense == "PRT")
            });
        let kopula = sequence
            .wd
            .an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some() && matches!(&*a.lemma, "sein" | "werden"));
        if !indikativ || kopula {
            continue;
        }
        out.push((
            Finding {
                rule: regel,
                start: w.wd.start,
                end: w.wd.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![
                    Replacement {
                        value: "wen".to_string(),
                        safety: EditSafety::SuggestOnly,
                    },
                    Replacement {
                        value: "wann".to_string(),
                        safety: EditSafety::SuggestOnly,
                    },
                ],
                konfidenz: KONF_WENN_VOR_VERB,
                evidence: vec![
                    ev("conjunction", w.wd.text),
                    ev("verb", sequence.wd.text),
                    ev("expected", "wen"),
                ],
            },
            Kind::Error,
        ));
    }
}

/// Zweig d (P4b, K12): „wen“ statt „wenn“ am Anfang eines Nebensatzes (Satzanfang oder direkt nach Komma) mit einem
/// Personalpronomen als Subjekt. Das finite Verb steht am Teilsatzende vor einem Komma, und der Hauptsatz danach beginnt
/// nicht mit einem Korrelat. „wen“ ist hier weder Fragewort (Aussagesatz) noch Relativpronomen mit Bezugswort. Ersatz
/// „wenn“ (Konfidenz 900). Komplexität O(L) mit L Wörtern des Teilsatzes.
fn wen_statt_wenn(text: &str, s: &SentenceView, f: usize, regel: u16, out: &mut Vec<Fund>) {
    let Some(w) = s.worte.get(f) else { return };
    // Großschreibung am Satzanfang („Wen du kommst …“): die Wortform zählt, auch wenn das Lexikon sie nicht kennt.
    if w.wd.declared {
        return;
    }
    let Some(teil) = s.teile.get(w.part) else {
        return;
    };
    if f != teil.start
        || !matches!(
            lookahead(text, s, f),
            Some(Lookahead::Anfang) | Some(Lookahead::Komma)
        )
    {
        return;
    }
    if s.worte
        .get(..f)
        .is_some_and(|before| before.iter().any(|x| FRAGEWORT.contains(&&*x.wd.lower())))
    {
        return;
    }
    if teil.boundary != Boundary::Comma || f + 3 > teil.end {
        return;
    }
    let Some(subjekt) = s.worte.get(f + 1) else {
        return;
    };
    if !personal(subjekt.wd) || subjekt.wd.declared || subjekt.wd.number || unknown(subjekt.wd) {
        return;
    }
    let Some(last) = s.worte.get(teil.end - 1) else {
        return;
    };
    if teil.end - 1 <= f + 1 || last.wd.declared || !finit_verb_form(last.wd) {
        return;
    }
    if let Some(folge) = s.teile.get(w.part + 1).and_then(|t| s.worte.get(t.start)) {
        if KORRELAT.contains(&&*folge.wd.lower()) {
            return;
        }
    }
    let replacement = if w.wd.text == "Wen" { "Wenn" } else { "wenn" };
    out.push((
        Finding {
            rule: regel,
            start: w.wd.start,
            end: w.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_WEN_STATT_WENN,
            evidence: vec![
                ev("conjunction", w.wd.text),
                ev("subject", subjekt.wd.text),
                ev("expected", replacement),
            ],
        },
        Kind::Error,
    ));
}
