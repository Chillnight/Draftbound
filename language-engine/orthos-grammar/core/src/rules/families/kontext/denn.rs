// W7-GrammatikEngine: Regel KONTEXT-0005 (den/denn), M4-D11 mit Nachbesserung M4-D11b, GL-P3 (Präzision), vorbehaltlich C0.
// Zwei Befundzweige, jeweils nur bei eindeutiger Satzstruktur (Mehrdeutigkeit ergibt keinen Befund):
//   (a) „den“ statt „denn“: „den“ steht nach einem Komma und direkt vor einem Personalpronomen als Subjekt; das Verb
//       steht an zweiter Stelle, und der Teilsatz endet nicht finit. Ein Relativsatz endet mit dem finiten Verb, deshalb
//       ist „den“ hier kein Relativpronomen. Ersatz „denn“ (SingleToken), Konfidenz 900 (GL-P3, vorher 870).
//       M4-D11b: Vor dem Komma muss ein Teilsatz mit finitem Verb stehen, und nach „den“ darf kein zweites finites Verb
//       folgen. Sonst handelt es sich um einen Relativsatz ohne schließendes Komma (der Fehler ist dann das Komma).
//   (b) „denn“ statt „den“: „denn“ folgt ohne Komma auf eine finite Verbform (nicht am Satzanfang), danach folgt ein
//       maskulines Substantiv im Singular, das im Akkusativ stehen kann, und im Teilsatz gibt es kein finites Verb.
//       Ersatz „den“ nur als Vorschlag (SuggestOnly), weil der Kasus des Verbs nicht geprüft wird; Konfidenz 900
//       (GL-P3, vorher 850): Ohne Komma ist „denn“ als Konjunktion nie mit einem Nomen verbindbar, und die Lexik kennt
//       für „denn“ keine Modalpartikel-Lesart, die ein Nomen zuließe.
// Ausschlüsse: direkte Rede (IN_SPEECH), Fragesatz (Satzschlusszeichen „?“) bei Zweig (b), unbekannte, deklarierte und
// abgeschnittene Wörter, Lesarten außerhalb der geprüften Wortarten. Komplexität je Satz: O(W · K) mit W Wörtern und
// K Lesarten je Wort (höchstens 64).
use super::satz::{
    finit_verb_form, lesart_any, lesarten_alle, lookahead, personal, unknown, Lookahead,
    SentenceView,
};
use super::Fund;
use crate::contract::{token_flags, EditSafety, Kind, Replacement};
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „den“/„denn“.
pub const REGEL_DENN: &str = "OG-DE-KONTEXT-0005";
/// Konfidenz Zweig (a) „den“ statt „denn“ (GL-P3: eindeutig, Relativsatz endet finit).
pub const KONF_DEN_STATT_DENN: u16 = 900;
/// Konfidenz Zweig (b) „denn“ statt „den“ (GL-P3: ohne Komma kein Konjunktionssatz mit Nomen).
pub const KONF_DENN_STATT_DEN: u16 = 900;

/// Prüft die Wörter „den“ und „denn“ eines Satzes. `satzzeichen`: Satzschlusszeichen (0 = keins).
/// Komplexität O(W · (L + K)) mit W Wörtern des Satzes und L Wörtern je Teilsatz.
pub fn check(text: &str, s: &SentenceView, satzzeichen: u32, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_DENN) else {
        return;
    };
    for f in 0..s.worte.len() {
        let Some(w) = s.worte.get(f) else { continue };
        if w.flags & token_flags::IN_SPEECH != 0 {
            continue;
        }
        match w.wd.text {
            "den" => the_instead_because(text, s, f, regel, out),
            "denn" => because_instead_the(text, s, f, satzzeichen, regel, out),
            _ => {}
        }
    }
}

/// GENRE: the subject after "den" is a noun phrase: possessive pronoun or definite article followed by a capitalised noun without a
/// verb reading. Only unambiguous forms (ihr, sein, mein, dein, unser, euer with an ending; der, die, das).
fn noun_phrase_subject(sub: &[super::satz::Wort]) -> bool {
    let (Some(det), Some(noun)) = (sub.first(), sub.get(1)) else {
        return false;
    };
    let lower = det.wd.text.to_lowercase();
    let possessive = ["ihr", "sein", "mein", "dein", "unser", "euer", "eur"]
        .iter()
        .any(|stem| {
            lower
                .strip_prefix(stem)
                .is_some_and(|rest| matches!(rest, "" | "e" | "en" | "em" | "er" | "es"))
        });
    let article = matches!(lower.as_str(), "der" | "die" | "das");
    if !(possessive || article) || det.wd.declared || noun.wd.declared || noun.wd.number {
        return false;
    }
    noun.wd.text.chars().next().is_some_and(char::is_uppercase)
        && !noun.wd.any_finite()
        && lesarten_alle(noun.wd, |x| x.starts_with("SUB"))
}

/// Zweig (a): „den“ statt „denn“ (Konjunktion nach Komma, Subjekt-Verbzweit-Satz, Teilsatz endet nicht finit).
/// Komplexität O(L) mit L Wörtern des Teilsatzes.
fn the_instead_because(text: &str, s: &SentenceView, f: usize, regel: u16, out: &mut Vec<Fund>) {
    let Some(w) = s.worte.get(f) else { return };
    // „den“ nur als Artikel oder Pronomen (alle Lesarten), nie als Konjunktion.
    if !lesarten_alle(w.wd, |x| x.starts_with("ART") || x.starts_with("PRO")) {
        return;
    }
    if lookahead(text, s, f) != Some(Lookahead::Komma) {
        return;
    }
    let Some(part) = s.teile.get(w.part) else {
        return;
    };
    // Vor dem Komma steht ein Teilsatz mit einem finiten Verb (M4-D11b). Ein bloßes Bezugsnomen wie „Der Film,“ genügt
    // nicht: „denn“ verbindet zwei Hauptsätze, und hier fehlt das schließende Komma eines Relativsatzes.
    let before_finit = w
        .part
        .checked_sub(1)
        .and_then(|k| s.teile.get(k))
        .is_some_and(|before| {
            s.worte
                .get(before.start..before.end)
                .unwrap_or(&[])
                .iter()
                .any(|x| finit_verb_form(x.wd))
        });
    if !before_finit {
        return;
    }
    let Some(sub) = s.worte.get(f + 1..part.end) else {
        return;
    };
    if sub.len() < 3
        || sub.iter().any(|x| {
            x.flags & token_flags::IN_SPEECH != 0
                || unknown(x.wd)
                || x.wd.declared
                || x.wd.truncated
        })
    {
        return;
    }
    let (Some(subjekt), Some(letztes)) = (sub.first(), sub.last()) else {
        return;
    };
    // Subjekt ist ein Personalpronomen; Nomen und Eigennamen bleiben außen vor („den Hans kennt er“ ist korrekt).
    // GENRE: or a noun phrase made of a possessive pronoun or article and a noun ("den ihr Herz ..."); then the verb is the third word.
    let pronoun_subject = personal(subjekt.wd)
        && !subjekt.wd.number
        && !subjekt.wd.declared
        && sub.get(1).is_some_and(|v| finit_verb_form(v.wd));
    let verb_index = if pronoun_subject {
        1
    } else if sub.len() >= 4 && noun_phrase_subject(sub) {
        2
    } else {
        return;
    };
    let Some(verb) = sub.get(verb_index) else {
        return;
    };
    // Verbzweit: direkt nach dem Subjekt steht eine finite Verbform ohne nominale Lesart.
    if !finit_verb_form(verb.wd) {
        return;
    }
    // Relativsätze enden mit dem finiten Verb. Endet der Teilsatz nicht finit, ist „den“ kein Relativpronomen.
    if letztes.wd.any_finite() {
        return;
    }
    // Ein zweites finites Verb nach „den“ (M4-D11b): „den wir sahen war langweilig“ ist ein Relativsatz ohne schließendes
    // Komma, gefolgt vom Hauptsatz. Dann ist „den“ Relativpronomen, und der Fehler liegt im Komma.
    if sub.iter().skip(verb_index + 1).any(|x| x.wd.any_finite()) {
        return;
    }
    let anker = f
        .checked_sub(1)
        .and_then(|k| s.worte.get(k))
        .map_or("", |v| v.wd.text);
    out.push((
        Finding {
            rule: regel,
            start: w.wd.start,
            end: w.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: "denn".to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_DEN_STATT_DENN,
            evidence: vec![
                ev("anchor", anker),
                ev("conjunction", "den"),
                ev("subject", subjekt.wd.text),
                ev("verb", verb.wd.text),
                ev("expected", "denn"),
            ],
        },
        Kind::Error,
    ));
}

/// Zweig (b): „denn“ statt „den“ (Artikel vor einem maskulinen Substantiv im Akkusativ, ohne Verb danach).
/// Komplexität O(L) mit L Wörtern des Teilsatzes.
fn because_instead_the(
    text: &str,
    s: &SentenceView,
    f: usize,
    satzzeichen: u32,
    regel: u16,
    out: &mut Vec<Fund>,
) {
    let Some(w) = s.worte.get(f) else { return };
    // „denn“ nur mit Konjunktionslesarten; die Lexik kennt keine Modalpartikel-Lesart.
    if !lesarten_alle(w.wd, |x| x.starts_with("KON")) {
        return;
    }
    // Kein Komma davor, nicht am Satzanfang und nicht in einer Frage (dort kann „denn“ Modalpartikel sein).
    if f < 2 || lookahead(text, s, f) != Some(Lookahead::Leer) || satzzeichen == u32::from('?') {
        return;
    }
    let Some(preface) = s.worte.get(f - 1) else {
        return;
    };
    // Das Vorwort ist eine finite Verbform außer einer Kopula (bei „sein“ steht das Nomen im Nominativ).
    if !preface.wd.any_finite() || preface.flags & token_flags::IN_SPEECH != 0 {
        return;
    }
    if preface
        .wd
        .an
        .iter()
        .all(|a| matches!(&*a.lemma, "sein" | "werden" | "bleiben" | "scheinen"))
    {
        return;
    }
    let Some(teil) = s.teile.get(w.part) else {
        return;
    };
    let Some(sub) = s.worte.get(f + 1..teil.end) else {
        return;
    };
    let Some(nomen) = sub.first() else { return };
    // Das folgende Wort ist ein maskulines Substantiv im Singular mit einer Akkusativlesart.
    if nomen.wd.declared
        || nomen.wd.number
        || !lesarten_alle(nomen.wd, |x| x.starts_with("SUB") && x.contains(":SIN:MAS"))
    {
        return;
    }
    if !lesart_any(nomen.wd, |x| x.starts_with("SUB:AKK:SIN:MAS")) {
        return;
    }
    // Im Rest des Teilsatzes gibt es kein finites Verb und nichts Unbekanntes (sonst Konjunktionssatz mit Subjekt).
    if sub.iter().any(|x| {
        x.wd.any_finite()
            || x.flags & token_flags::IN_SPEECH != 0
            || unknown(x.wd)
            || x.wd.declared
            || x.wd.truncated
    }) {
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
                value: "den".to_string(),
                safety: EditSafety::SuggestOnly,
            }],
            konfidenz: KONF_DENN_STATT_DEN,
            evidence: vec![
                ev("anchor", preface.wd.text),
                ev("conjunction", "denn"),
                ev("subject", nomen.wd.text),
                ev("verb", preface.wd.text),
                ev("expected", "den"),
            ],
        },
        Kind::Error,
    ));
}
