// W7-GrammatikEngine GL-7b: Regeln OG-DE-ORTHO-0009 bis 0015 (Glossarzeilen 03.24, 04.02, 04.16, 04.23, 04.25, 04.29, 04.31).
// Kind-Modul der Familie ORTHO: nutzt Sicht, befund, hinweis und die Hilfsfunktionen der Familie. Gelesen werden die Wortsicht
// des Satzes, die Satzgrenzen und der Rohtext zwischen den Wörtern (Leerzeichen, Punkte). Keine eigene Tokenisierung.
// Sicherheit (G24): sichtbare Fehler nur mit eindeutiger Form und Kontext (900); unklare Lesarten nur als Hinweis (850) ohne
// Wahrscheinlichkeitswort. Fehler, deren Ersatz mehrdeutig ist, bleiben Fehler mit mehreren Vorschlägen (Opus, Runde 2).
// Die Wortlisten mit Belegen stehen in gl7b_daten.rs.
use super::gl7b_daten::*;
use super::{befund, eine_lesart, gross, hinweis, Fund, Sicht, KONF_ORTHO};
use crate::contract::{EditSafety, Kind, Replacement, Sentence};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

pub(super) const REGEL_0009: &str = "OG-DE-ORTHO-0009";
pub(super) const REGEL_0010: &str = "OG-DE-ORTHO-0010";
pub(super) const REGEL_0011: &str = "OG-DE-ORTHO-0011";
pub(super) const REGEL_0012: &str = "OG-DE-ORTHO-0012";
pub(super) const REGEL_0013: &str = "OG-DE-ORTHO-0013";
pub(super) const REGEL_0014: &str = "OG-DE-ORTHO-0014";
pub(super) const REGEL_0015: &str = "OG-DE-ORTHO-0015";

/// Prüft einen Satz mit den GL-7b-Regeln (Aufruf aus ortho::check, nach den Regeln 0001 bis 0008).
pub(super) fn pruefe(text: &str, satz: &Sentence, s: &Sicht, out: &mut Vec<Fund>) {
    fixed_phrases(text, s, out);
    abkuerzungen_leerzeichen(text, satz, out);
    units(text, satz, out);
    zahlwoerter(text, s, out);
    partikelkette_hinterher(text, s, out);
    mehrteilige_namen(text, s, out);
    bett_beet(text, s, out);
}

/// Genau ein Leerzeichen zwischen zwei aufeinanderfolgenden Wörtern.
fn leerzeichen_zwischen(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Vor dem Wort steht kein Buchstabe, keine Ziffer und kein Bindestrich; nach dem Wort ebenso (kein Teil eines Kompositums).
fn ohne_anschluss(text: &str, a: &Wd, b: &Wd) -> bool {
    let before = text
        .get(..a.start as usize)
        .and_then(|t| t.chars().next_back());
    let afterwards = text.get(b.end as usize..).and_then(|t| t.chars().next());
    !before.is_some_and(|c| c.is_alphanumeric() || c == '-')
        && !afterwards.is_some_and(|c| c.is_alphanumeric() || c == '-')
}

/// Satzende oder Satzzeichen (nach Leerraum) folgt auf die Stelle `ende`.
fn satzende_or_zeichen(text: &str, ende: usize) -> bool {
    let rest = text.get(ende..).unwrap_or("").trim_start();
    rest.is_empty() || rest.starts_with(|c: char| ",.;:!?)»“”\"'’".contains(c))
}

/// Ein finites Verb oder ein Infinitiv, das kein Substantiv ist (Prädikat). Partizipien bleiben außen vor: sie können attributiv stehen.
fn verbal(w: &Wd) -> bool {
    !w.declared
        && (w.any_finite() || eine_lesart(w, tags::ver_inf))
        && !eine_lesart(w, |t| t.starts_with("SUB"))
}

/// Die Wendung endet: danach Satzende, Satzzeichen oder ein Verb. Ein folgendes Nomen macht das Wort zum Attribut („im voraus
/// bezahlten Betrag“) und bleibt ohne Befund.
fn wendungsende(text: &str, s: &Sicht, last: usize) -> bool {
    let ende = s.worte[last].wd.end as usize;
    let rest = text.get(ende..).unwrap_or("");
    let getrimmt = rest.trim_start();
    // Nach dem Komma ein Adjektiv: Reihung im Attribut („im stillen, leuchtenden Abend“), keine feste Wendung.
    if getrimmt.starts_with(',')
        && s.worte.get(last + 1).is_some_and(|x| {
            eine_lesart(x.wd, |t| {
                t.starts_with("ADJ")
                    || t.starts_with("PA1")
                    || t.starts_with("PA2")
                    || t.starts_with("VER:PA")
            })
        })
    {
        return false;
    }
    if getrimmt.is_empty() || getrimmt.starts_with(|c: char| ",.;:!?)»“”\"'’".contains(c)) {
        return true;
    }
    let offset = ende + (rest.len() - getrimmt.len());
    match s.worte.get(last + 1) {
        // Gleichlautende finite Form („bezahlten“) vor einem Nomen ist Partizip-Attribut („einen im voraus bezahlten Betrag“).
        Some(w) => {
            let nomen_afterwards = s
                .worte
                .get(last + 2)
                .is_some_and(|x| eine_lesart(x.wd, |t| t.starts_with("SUB")));
            w.wd.start as usize == offset && verbal(w.wd) && !nomen_afterwards
        }
        None => false,
    }
}

/// Regel 0009 (RW2024 § 57(1)): Feste Wendungen mit substantiviertem Adjektiv oder Adverb werden großgeschrieben.
fn fixed_phrases(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    let Some(r) = rule_index(REGEL_0009) else {
        return;
    };
    for i in 0..n {
        for (klein, gross_form) in FESTE_WENDUNGEN {
            let k = klein.len();
            if i + k > n {
                continue;
            }
            let sequence = (0..k).all(|j| {
                let w = &s.worte[i + j].wd;
                w.text == klein[j]
                    && !w.declared
                    && !w.number
                    && (j == 0 || leerzeichen_zwischen(text, s.worte[i + j - 1].wd, w))
            });
            if !sequence {
                continue;
            }
            let letztes = i + k - 1;
            if !wendungsende(text, s, letztes) {
                continue;
            }
            let start = s.worte[i].wd.start;
            let end = s.worte[letztes].wd.end;
            let replacement = gross_form.join(" ");
            let anker = text.get(start as usize..end as usize).unwrap_or("");
            out.push(befund(
                r,
                start,
                end,
                &replacement,
                EditSafety::MultiToken,
                vec![
                    ev("anchor", anker),
                    ev("expected", &replacement),
                    ev("structure", "feste-wendung"),
                ],
            ));
        }
    }
}

/// Regel 0010 (RW2024 § 82(1)): Wortgruppen-Kürzungen mit Punkt und Leerzeichen („z. B.“, „usw.“). Falscher Buchstabe oder fehlender
/// Schlusspunkt ist ein Fehler; nur das Leerzeichen zwischen den Punkten ist Typografie und ergibt eine Option (kein Fehler).
fn abkuerzungen_leerzeichen(text: &str, satz: &Sentence, out: &mut Vec<Fund>) {
    let (Some(r), Some(excerpt)) = (
        rule_index(REGEL_0010),
        text.get(satz.start as usize..satz.end as usize),
    ) else {
        return;
    };
    // Vorprüfung (Laufzeit, Opus Runde 2): jede Kürzung hat einen Punkt, dem ein Nicht-Leerzeichen folgt; sonst keine Suche.
    if !excerpt
        .as_bytes()
        .windows(2)
        .any(|w| w[0] == b'.' && !w[1].is_ascii_whitespace())
    {
        return;
    }
    for (wrong, correct, _beleg, option) in ABKUERZUNGEN {
        // Ohne Schlusspunkt im Muster darf kein Punkt folgen: „z.B.“ gehört zur Kürzung mit Schlusspunkt.
        let ohne_schlusspunkt = !wrong.ends_with('.');
        for (idx, _) in excerpt.match_indices(wrong) {
            let start = satz.start as usize + idx;
            let end = start + wrong.len();
            let davor = text.get(..start).and_then(|t| t.chars().next_back());
            let danach = text.get(end..).and_then(|t| t.chars().next());
            // Kein Teil eines Wortes: davor und danach kein Buchstabe und keine Ziffer.
            if davor.is_some_and(|c| c.is_alphanumeric())
                || danach.is_some_and(|c| c.is_alphanumeric())
            {
                continue;
            }
            if ohne_schlusspunkt && danach == Some('.') {
                continue;
            }
            let merkmal = if *option {
                "abkuerzung-typografie"
            } else {
                "abkuerzung-leerzeichen"
            };
            let (b, _) = befund(
                r,
                start as u32,
                end as u32,
                correct,
                EditSafety::SingleToken,
                vec![
                    ev("anchor", wrong),
                    ev("expected", correct),
                    ev("structure", merkmal),
                ],
            );
            out.push((b, if *option { Kind::Option } else { Kind::Error }));
        }
    }
}

/// Regel 0011 (RW2024 § 82 E2): Einheitensymbole nach einer Zahl mit einem Leerzeichen: „2 kg“, „5 km“, „80 km/h“.
fn units(text: &str, satz: &Sentence, out: &mut Vec<Fund>) {
    let (Some(r), Some(ausschnitt)) = (
        rule_index(REGEL_0011),
        text.get(satz.start as usize..satz.end as usize),
    ) else {
        return;
    };
    // Vorprüfung (Laufzeit, Opus Runde 2): ein Symbol steht nur nach einer Ziffer und einem Leerzeichen; sonst keine Suche.
    if !ausschnitt
        .as_bytes()
        .windows(2)
        .any(|w| w[0].is_ascii_digit() && w[1] == b' ')
    {
        return;
    }
    for (falsch, richtig) in EINHEITEN {
        for (idx, _) in ausschnitt.match_indices(falsch) {
            let start = satz.start as usize + idx;
            let end = start + falsch.len();
            let Some(vor) = text.get(..start) else {
                continue;
            };
            let Some(digit) = vor.strip_suffix(' ').and_then(|v| v.chars().next_back()) else {
                continue;
            };
            if !digit.is_ascii_digit() {
                continue;
            }
            // Kein Buchstabe, keine Ziffer und kein Schrägstrich direkt nach dem Symbol (sonst ist es ein längeres Wort oder „KM/H“).
            if text
                .get(end..)
                .and_then(|t| t.chars().next())
                .is_some_and(|c| c.is_alphanumeric() || c == '/')
            {
                continue;
            }
            out.push(befund(
                r,
                start as u32,
                end as u32,
                richtig,
                EditSafety::SingleToken,
                vec![
                    ev("anchor", falsch),
                    ev("expected", richtig),
                    ev("structure", "einheit"),
                ],
            ));
        }
    }
}

/// Regel 0012 (RW2024 § 36(1.6)): Zahlwörter 13 bis 19 werden zusammengeschrieben („sechzehn“); „vier fache“ wird „vierfache“.
fn zahlwoerter(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0012) else {
        return;
    };
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let a = &s.worte[i].wd;
        let b = &s.worte[i + 1].wd;
        if a.declared
            || b.declared
            || a.number
            || b.number
            || !leerzeichen_zwischen(text, a, b)
            || !ohne_anschluss(text, a, b)
        {
            continue;
        }
        let ersatz = if let Some(t) = ZAHLEN_TEENS.iter().find(|t| a.text == t.0 && b.text == t.1) {
            Some(t.2.to_string())
        } else if ZAHLEN_FACH.contains(&a.text) {
            b.text
                .strip_prefix("fach")
                .filter(|e| FACH_ENDUNGEN.contains(e))
                .map(|e| format!("{}fach{}", a.text, e))
        } else {
            None
        };
        let Some(ersatz) = ersatz else { continue };
        let anker = text.get(a.start as usize..b.end as usize).unwrap_or("");
        out.push(befund(
            r,
            a.start,
            b.end,
            &ersatz,
            EditSafety::MultiToken,
            vec![
                ev("anchor", anker),
                ev("expected", &ersatz),
                ev("structure", "zahlwort"),
            ],
        ));
    }
}

/// Regel 0013 (Wörterverzeichnis „hinterher“): „hinter her“ ist „hinterher“; vor einem Partizip oder Infinitiv bildet es mit dem Verb
/// ein Wort („hinter her gelaufen“ wird „hinterhergelaufen“), am Satzende steht das Adverb allein.
fn partikelkette_hinterher(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0013) else {
        return;
    };
    let (h1, h2, together) = HINTER_HER;
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let a = &s.worte[i].wd;
        let b = &s.worte[i + 1].wd;
        if a.declared
            || b.declared
            || a.text != h1
            || b.text != h2
            || !leerzeichen_zwischen(text, a, b)
            || !ohne_anschluss(text, a, b)
        {
            continue;
        }
        if let Some(c) = s.worte.get(i + 2).map(|x| &x.wd) {
            let verb_form = !c.declared
                && leerzeichen_zwischen(text, b, c)
                && !c.text.starts_with("zu")
                && !HINTERHER_GETRENNT.contains(&c.text)
                && eine_lesart(c, tags::ver_inf_eiz_pa2_or_pa2);
            if verb_form {
                let ersatz = format!("{}{}", together, c.text);
                let anker = text.get(a.start as usize..c.end as usize).unwrap_or("");
                out.push(befund(
                    r,
                    a.start,
                    c.end,
                    &ersatz,
                    EditSafety::MultiToken,
                    vec![
                        ev("anchor", anker),
                        ev("verb", c.text),
                        ev("expected", &ersatz),
                        ev("structure", "partikelkette"),
                    ],
                ));
                continue;
            }
        }
        if satzende_or_zeichen(text, b.end as usize) {
            out.push(befund(
                r,
                a.start,
                b.end,
                together,
                EditSafety::MultiToken,
                vec![
                    ev(
                        "anchor",
                        text.get(a.start as usize..b.end as usize).unwrap_or(""),
                    ),
                    ev("expected", together),
                    ev("structure", "partikelkette"),
                ],
            ));
        }
    }
}

/// Regel 0014 (RW2024 § 60): Mehrteilige Eigennamen mit Adjektiv („in die Vereinigten Staaten“, „im Nahen Osten“, „das Vereinigte
/// Königreich“). Sicher mit Präposition oder Kontraktion davor, mit „der/des“ (Genitiv) oder beim Neutrum „das/dem“; sonst
/// (Satzanfang, Subjekt) nur ein Hinweis.
fn mehrteilige_namen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let a = &s.worte[i].wd;
        let b = &s.worte[i + 1].wd;
        if a.declared || b.declared || a.number || b.number || !leerzeichen_zwischen(text, a, b) {
            continue;
        }
        for (adjektive, noun_klein, noun_gross, _beleg) in MEHRTEILIGE_NAMEN {
            if !adjektive.contains(&a.text) || b.lower() != *noun_klein {
                continue;
            }
            // Eine Großschreibung ändert nur den Anfang des Adjektivs; Endung und Substantiv folgen der Namensform.
            let Some(r) = rule_index(REGEL_0014) else {
                return;
            };
            let ersatz = format!("{} {}", gross(a.text), noun_gross);
            let vor1 = if i >= 1 {
                Some(s.worte[i - 1].wd.text)
            } else {
                None
            };
            let vor2 = if i >= 2 {
                Some(s.worte[i - 2].wd.text)
            } else {
                None
            };
            let neutrum = *noun_klein == "königreich";
            let sicher = match vor1 {
                Some(w) if KONTRAKTION_NAME.contains(&w) || GENITIV_ARTIKEL.contains(&w) => true,
                Some(w) if neutrum && NEUTRUM_ARTIKEL.contains(&w) => true,
                Some(w) if ARTIKEL_NAME.contains(&w) => {
                    vor2.is_some_and(|p| PRAEP_NAME.contains(&p))
                }
                _ => false,
            };
            let anker = text.get(a.start as usize..b.end as usize).unwrap_or("");
            let features = vec![
                ev("anchor", anker),
                ev("expected", &ersatz),
                ev("structure", "mehrteiliger-eigenname"),
            ];
            if sicher {
                out.push(befund(
                    r,
                    a.start,
                    b.end,
                    &ersatz,
                    EditSafety::MultiToken,
                    features,
                ));
            } else {
                out.push(hinweis(
                    r,
                    a.start,
                    b.end,
                    &ersatz,
                    EditSafety::MultiToken,
                    features,
                ));
            }
            break;
        }
    }
}

/// Regel 0015 (Wörterverzeichnis „Bett“, „Beet“, „Bete“): „Bete“ (Gemüse) ist feminin und passt nicht nach „im/ins/das/dem“. Der Fehler
/// ist sicher; welches Wort gemeint ist, bleibt offen. Beide Schreibungen werden als Vorschläge angeboten, ohne automatische Ersetzung.
fn bett_beet(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0015) else {
        return;
    };
    for i in 1..s.worte.len() {
        let w = &s.worte[i].wd;
        if w.text != "Bete" || w.declared {
            continue;
        }
        let vor = &s.worte[i - 1].wd;
        if !BETT_VORWORT.contains(&vor.text) || !leerzeichen_zwischen(text, vor, w) {
            continue;
        }
        let anker = text.get(vor.start as usize..w.end as usize).unwrap_or("");
        let b = Finding {
            rule: r,
            start: vor.start,
            end: w.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![
                Replacement {
                    value: format!("{} Bett", vor.text),
                    safety: EditSafety::SuggestOnly,
                },
                Replacement {
                    value: format!("{} Beet", vor.text),
                    safety: EditSafety::SuggestOnly,
                },
            ],
            konfidenz: KONF_ORTHO,
            evidence: vec![
                ev("anchor", anker),
                ev("expected", "Bett oder Beet"),
                ev("structure", "bett-kontext"),
            ],
        };
        out.push((b, Kind::Error));
    }
}
