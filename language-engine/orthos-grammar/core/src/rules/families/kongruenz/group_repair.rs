// F12 (OG-DE-KONGRUENZ-0002, rule version 5): the values of a finding where the determiner can be the wrong word of the group. Determiner and noun
// agree as written only in cases the adjective does not have („Er sah ein alten Mann.“); another reading of the noun has the adjective
// as written, and the determiner can be repaired for it. The governor of the place decides which repairs are possible and orders them.
use super::super::governor::{determiner_repairs, governor, Source};
use super::np::{self, Klasse, Merkmal};
use super::{ending_from, spelling_like, MAX_VORSCHLAEGE};
use crate::contract::Lexicon;
use crate::rules::words::Wd;

/// Whole groups in the order of the governor, within one case the repaired determiner before the repaired adjective; where the clause has no other
/// subject the repaired adjective stays first. None when no repair of the determiner fits the place: the finding is the adjective then.
/// `shared`: the readings in which determiner and noun agree as written, `class`: the declension the determiner asks for.
pub(super) fn group_values(
    lex: &dyn Lexicon,
    text: &str,
    w: &[Wd],
    start: usize,
    noun: usize,
    shared: &[Merkmal],
    class: Klasse,
) -> Option<Vec<String>> {
    let governor = governor(w, start, noun + 1);
    let determiners = determiner_repairs(lex, text, w, start, noun, &governor);
    if determiners.is_empty() {
        return None;
    }
    let mut adjectives: Vec<(&'static str, String)> = shared
        .iter()
        .filter(|reading| {
            if governor.only {
                governor.cases.contains(&reading.0)
            } else {
                reading.0 != "GEN"
            }
        })
        .filter_map(|reading| {
            adjective_repair(lex, text, w, start, noun, *reading, class).map(|v| (reading.0, v))
        })
        .collect();
    // Beside another subject the group is no nominative, where it has another reading.
    if !governor.only
        && governor.source != Source::NoOtherSubject
        && adjectives.iter().any(|(case, _)| *case != "NOM")
    {
        adjectives.retain(|(case, _)| *case != "NOM");
    }
    let mut ranked: Vec<(bool, usize, bool, String)> = Vec::new();
    for repair in determiners {
        ranked.push((true, governor.rank(repair.case), false, repair.value));
    }
    for (case, value) in adjectives {
        let behind = governor.source != Source::NoOtherSubject;
        ranked.push((behind, governor.rank(case), true, value));
    }
    ranked.sort_by_key(|(behind, rank, adjective, _)| (*behind, *rank, *adjective));
    let mut out: Vec<String> = Vec::new();
    for (_, _, _, value) in ranked {
        if !out.contains(&value) {
            out.push(value);
        }
    }
    out.truncate(MAX_VORSCHLAEGE);
    Some(out)
}

/// The group with every adjective in the form for this reading. None when an adjective has no such form.
fn adjective_repair(
    lex: &dyn Lexicon,
    text: &str,
    w: &[Wd],
    start: usize,
    noun: usize,
    reading: Merkmal,
    class: Klasse,
) -> Option<String> {
    let mut changed: Vec<(usize, String)> = Vec::new();
    for (index, x) in w.iter().enumerate().take(noun).skip(start + 1) {
        if np::gradadverb(x) {
            continue;
        }
        let form = np::adjektiv_target(lex, &x.an, reading, ending_from(class))?;
        changed.push((index, spelling_like(x.text, &form)));
    }
    np::phrase_ersetzt(text, w, start, noun, &changed)
}
