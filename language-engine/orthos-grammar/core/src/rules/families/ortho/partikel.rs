// W7-GrammatikEngine Paket 3a (K16, Leitfaden PAKET3-LEITFADEN „Paket 3a“; Katalog RK-B-002, RK-B-007, RK-B-014): Getrennt- und
// Zusammenschreibung außerhalb des Verbletzt- und Infinitivkontexts (dort: ORTHO-0005 und ORTHO-0006 in ortho.rs).
// Regeln:
//   OG-DE-ORTHO-0049: Verbpartikel direkt vor Partizip II oder finitem Präteritum wird zusammengeschrieben
//                     („durch zogen“ wird „durchzogen“, „ein gefroren“ wird „eingefroren“, „aus probiert“ wird „ausprobiert“).
//   OG-DE-ORTHO-0050: „irgend“ vor einem Pronomen, Adverb oder Zahlwort wird zusammengeschrieben („irgend wann“ wird „irgendwann“).
// Befund: Fehler (Art E, Konfidenz 900) nur, wenn die zusammengeschriebene Form im Lexikon mit passender Lesart belegt ist
// (Lexicon::analyze). Ausschlüsse (kein Befund): Partikeln mit eigener Adverb- oder Adjektivlesart (zu, zusammen, wieder, fest,
// frei, hoch, vorbei, weiter), Koordination („auf und ab gegangen“), „von … an“, „hinter … her“ (feste Verbindungen mit
// Getrenntschreibung) und „hin gerichtet“ (Adjektivgefüge). Direkte Rede wird geprüft (Modus P, DIREKTE-REDE-LEITFADEN §2).
// Lesen: Satzsicht (Wörter, Analysen) und Lexicon::analyze. Keine eigene Tokenisierung.
use super::{befund, gross, together_attested, Fund, Sicht};
use crate::contract::{EditSafety, Lexicon, Region};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index};

const REGEL_0049: &str = "OG-DE-ORTHO-0049";
const REGEL_0050: &str = "OG-DE-ORTHO-0050";

/// Verbpartikeln für Partizip II und finites Präteritum (RK-B-002, RK-B-014). „zu“, „zusammen“, „wieder“, „fest“, „frei“, „hoch“,
/// „vorbei“, „weiter“ sind nicht enthalten: sie haben eigene Adverb- oder Adjektivlesarten oder gleichen dem Infinitiv.
const PARTIKEL_0049: &[&str] = &[
    "ab", "an", "auf", "aus", "bei", "dar", "durch", "ein", "empor", "fort", "heim", "her",
    "herab", "heraus", "herein", "hinauf", "hinunter", "los", "mit", "nach", "nieder", "um", "vor",
    "weg", "zurück",
];

/// Folgewörter von „irgend“, die zusammengeschrieben werden (RK-B-007; wie ORTHO-0052 im Paket B-BC1).
const IRGEND_0050: &[&str] = &[
    "etwas", "jemand", "jemanden", "jemandem", "jemandes", "wer", "wen", "wem", "wessen", "was",
    "wann", "wo", "wie", "welche", "welcher", "welches", "welchen", "welchem", "ein", "eine",
    "einen", "einem", "einer", "eines",
];

/// Die beiden Wörter stehen mit genau einem Leerzeichen getrennt im Text (keine Zwischenzeichen, kein Umbruch).
fn trennt_leer(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Ausschlüsse der Partikelverbindung (Koordination, feste Verbindungen mit eigener Lesart).
fn excluded(s: &Sicht, i: usize) -> bool {
    let a = s.worte[i].wd;
    let b = s.worte[i + 1].wd;
    if i > 0 && matches!(s.worte[i - 1].wd.lower().as_ref(), "und" | "oder" | "bis") {
        return true;
    }
    if s.worte[i.saturating_sub(6)..i]
        .iter()
        .any(|x| matches!(x.wd.lower().as_ref(), "von" | "vom" | "seit"))
    {
        return true;
    }
    if matches!(a.text, "her" | "hin")
        && s.worte[i.saturating_sub(3)..i]
            .iter()
            .any(|x| x.wd.lower().as_ref() == "hinter")
    {
        return true;
    }
    if i > 0 && s.worte[i - 1].wd.lower().as_ref() == "außen" && a.text == "vor" {
        return true;
    }
    // „mit gefühlt 20 Litern“ (Adjektivgefüge, kein Partizip von „umfühlen“), „um gebrochen zu werden“ (um … zu).
    if b.text == "gefühlt"
        || (a.text == "um"
            && s.worte
                .get(i + 2)
                .is_some_and(|x| x.wd.lower().as_ref() == "zu"))
    {
        return true;
    }
    a.text == "hin" && b.text == "gerichtet"
}

/// Regel OG-DE-ORTHO-0049: Verbpartikel + Partizip II oder finites Präteritum, dessen zusammengeschriebene Form im Lexikon
/// als Partizip II mit gleichem Verb belegt ist. Die Prüfung gilt für jedes Wortpaar des Satzes, auch im Hauptsatz und im Satzinneren.
pub fn check_partizip(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    let Some(r) = rule_index(REGEL_0049) else {
        return;
    };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared || b.declared || a.number || b.number || !PARTIKEL_0049.contains(&a.text) {
            continue;
        }
        if !trennt_leer(text, a, b) || excluded(s, i) {
            continue;
        }
        let pa2 = b.an.iter().any(|x| x.tag.starts_with("VER:PA2"));
        let prt =
            b.an.iter()
                .any(|x| tags::finite(&x.tag).is_some_and(|f| f.tense == "PRT"));
        if !(pa2 || prt) {
            continue;
        }
        let form = format!("{}{}", a.text, b.text);
        if !together_attested(lex, region, &form, b, a.text, |t| t.starts_with("VER:PA2")) {
            continue;
        }
        out.push(befund(
            r,
            a.start,
            b.end,
            &form,
            EditSafety::MultiToken,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("verb", b.text),
                ev("expected", &form),
                ev("structure", "partizip"),
            ],
        ));
    }
}

/// Regel OG-DE-ORTHO-0050: „irgend“ + Folgewort aus der Liste wird zusammengeschrieben („irgend wann“ wird „irgendwann“).
pub fn pruefe_irgend(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0050) else {
        return;
    };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared || b.declared || a.lower().as_ref() != "irgend" || !trennt_leer(text, a, b) {
            continue;
        }
        let sequence = b.lower();
        if !IRGEND_0050.contains(&sequence.as_ref()) {
            continue;
        }
        let form = format!("irgend{}", sequence);
        let replacement = if a.first_upper() {
            gross(&form)
        } else {
            form.clone()
        };
        out.push(befund(
            r,
            a.start,
            b.end,
            &replacement,
            EditSafety::MultiToken,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &replacement),
                ev("structure", "irgend"),
            ],
        ));
    }
}
