// KONGRUENZ-ABSTAND: noun phrases in the nominative and their attributes, shared by OG-DE-KONGRUENZ-0038/-0039 (p4kas.rs) and the distance rules
// (agreement_distance/). Moved from p4kas.rs without a change of behaviour; identifiers renamed to English.
use super::kasus::np::{self, Kasus, Lesart, Np};
use super::p18a::{is_begleiter, word_ok};
use crate::rules::words::Wd;

fn preposition_word(w: &Wd) -> bool {
    word_ok(w) && w.an.iter().any(|a| a.tag.starts_with("PRP"))
}

pub(super) fn noun_phrase_at(ws: &[Wd], j: usize) -> Option<Np> {
    np::np_at(ws, j).filter(|n| {
        n.start == j
            && !n.pron
            && ws
                .get(j)
                .is_some_and(|w| w.an.iter().any(|a| np::is_det(&a.tag)))
    })
}

/// Nominalgruppe ab s mit Nominativlesart: (Ende, nur Singular, nur Plural); Genitiv Plural neben dem Nominativ (der Richter) zählt nicht.
pub(super) fn nominative_phrase(ws: &[Wd], s: usize) -> Option<(usize, bool, bool)> {
    let n = noun_phrase_at(ws, s)?;
    let ls = np::lesarten(ws, &n);
    let nom: Vec<&Lesart> = ls.iter().filter(|l| l.kasus == Kasus::Nom).collect();
    if nom.is_empty() {
        return None;
    }
    let sg = nom.iter().any(|l| !l.plural);
    let pl = nom.iter().any(|l| l.plural);
    Some((n.end, sg && !pl, pl && !sg))
}

/// Ende (exklusiv) eines Attributs hinter einem Nomen ab Index `e`: Präposition + Nominalwörter oder Genitivgruppe; None, wenn keines folgt.
/// The genitive group opens with "der" or "des" (behaviour of KONGRUENZ-0038/-0039, unchanged).
pub(super) fn attribute_end(ws: &[Wd], e: usize) -> Option<usize> {
    attribute_end_with(ws, e, false)
}

/// Like `attribute_end`, but a genitive group may also open with a possessive or other determiner that has a genitive reading ("meines Bruders",
/// "seiner Kinder"). Used by the distance rules only.
pub(super) fn extended_attribute_end(ws: &[Wd], e: usize) -> Option<usize> {
    attribute_end_with(ws, e, true)
}

fn attribute_end_with(ws: &[Wd], e: usize, extended: bool) -> Option<usize> {
    let w = ws.get(e)?;
    if preposition_word(w) {
        let mut x = e + 1;
        while x < ws.len() && x < e + 5 {
            let v = &ws[x];
            if !(v.declared
                || (v.first_upper() && v.an.is_empty())
                || (word_ok(v)
                    && (v.number
                        || v.an.iter().any(|a| a.tag.starts_with("ZAL"))
                        || is_begleiter(v)
                        || v.an.iter().all(|a| a.tag.starts_with("ADJ:"))
                        || (v.first_upper()
                            && v.an
                                .iter()
                                .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))))))
            {
                break;
            }
            x += 1;
        }
        return (x > e + 1).then_some(x);
    }
    let genitive_opening = matches!(w.lower().as_ref(), "der" | "des")
        || (extended
            && word_ok(w)
            && w.an
                .iter()
                .any(|a| np::is_det(&a.tag) && a.tag.contains(":GEN")));
    if genitive_opening {
        let n = noun_phrase_at(ws, e)?;
        let ls = np::lesarten(ws, &n);
        return (!ls.is_empty()
            && ls.iter().any(|l| l.kasus == Kasus::Gen)
            && ls
                .iter()
                .all(|l| l.kasus == Kasus::Gen || l.kasus == Kasus::Dat))
        .then_some(n.end);
    }
    None
}
