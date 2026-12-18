// W7-GrammatikEngine package NAMES (stage B), subject to C0. Rebuilt with own rules (G36).
//   OG-DE-GROSS-0023 (version 3, hint, G41): institution name with a lower-case adjective at the start ("die technische Universität
//        München", "der deutsche Bundestag"). Names of three or more words from Wikidata (Q-W01, names_data.rs) and a curated list
//        of unambiguous two-word names (tools/names/curated-two-word-institutions.txt, one reason per line). The adjective may carry
//        any ending. With an indefinite article before it the literal reading is possible: no finding.
//   OG-DE-GROSS-0024 (E): epithet after a personal name ("Karl der große" becomes "Karl der Große"): name (capitalised, proper
//        noun in the lexicon, project word or unknown capitalised word) + "der" or "die" + small epithet from a list (große, kühne,
//        zweite ...), followed by neither a noun nor an adjective and without a comma. Plus fixed epithets without a name from a
//        small curated list ("der schwarze Prinz"): E?.
// Complexity per sentence: O(w * log N) for the institutions, O(w) for the epithets.
use super::names_data::{CURATED_TWO_WORD, INSTITUTIONS_THREE_PLUS};
use super::{gross, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const CONFIDENCE_CERTAIN: u16 = 900;
const CONFIDENCE_LIKELY: u16 = 850;
const INDEFINITE: &[&str] = &[
    "ein", "eine", "einen", "einem", "einer", "eines", "kein", "keine", "keinen", "keinem",
    "keiner", "keines",
];
const ENDINGS: &[&str] = &["en", "em", "er", "es", "e"];

/// Epithets after personal names (Wikidata nobility names with 8 or more sitelinks, plus ordinal numbers), lower case,
/// nominative singular.
const EPITHETS: &[&str] = &[
    "ältere", "bärtige", "blinde", "dritte", "fromme", "große", "jüngere", "kahle", "kühne",
    "lange", "reiche", "schwarze", "stolze", "tapfere", "weise", "zweite", "vierte", "fünfte",
    "sechste", "siebte", "achte", "neunte", "zehnte",
];
/// Fixed epithets without a preceding name: (lower-case adjective, noun). Only this combination.
const FIXED_EPITHETS: &[(&str, &str)] = &[("schwarze", "Prinz")];

fn finding(
    id: &str,
    word: &Wd,
    confidence: u16,
    replacement: &str,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    let rule = rule_index(id)?;
    Some((
        Finding {
            rule,
            start: word.start,
            end: word.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: confidence,
            evidence,
        },
        Kind::Error,
    ))
}

fn adjacent(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|gap| !gap.is_empty() && gap.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

fn already_reported(out: &[Fund], word: &Wd) -> bool {
    out.iter()
        .any(|(b, _)| b.start < word.end && word.start < b.end)
}

/// Entries of the sorted list for one stem.
fn entries_for<'a>(list: &'a [(&'a str, &'a str)], stem: &str) -> &'a [(&'a str, &'a str)] {
    let from = list.partition_point(|(s, _)| *s < stem);
    let to = list.partition_point(|(s, _)| *s <= stem);
    &list[from..to]
}

/// Stems that fit the lower-case word (word = stem + ending).
fn stems(lower: &str) -> Vec<&str> {
    ENDINGS
        .iter()
        .filter_map(|e| lower.strip_suffix(e))
        .filter(|s| s.chars().count() >= 3)
        .collect()
}

/// The words from index `from` on equal the rest of the name, separated by single spaces only.
fn rest_matches(text: &str, s: &Sicht, from: usize, rest: &str) -> bool {
    for (k, part) in rest.split(' ').enumerate() {
        let (Some(word), Some(before)) = (s.worte.get(from + k), s.worte.get(from + k - 1)) else {
            return false;
        };
        if word.wd.text != part || !adjacent(text, before.wd, word.wd) {
            return false;
        }
    }
    true
}

fn institutions(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let a = s.worte[i].wd;
        if a.first_upper() || a.number || a.declared {
            continue;
        }
        let lower = a.lower();
        if i > 0 {
            let before = s.worte[i - 1].wd;
            if INDEFINITE.contains(&before.lower().as_ref()) && adjacent(text, before, a) {
                continue;
            }
        }
        for stem in stems(&lower) {
            let mut structure: Option<&str> = None;
            for (list, label) in [
                (INSTITUTIONS_THREE_PLUS, "institution"),
                (CURATED_TWO_WORD, "institution-curated"),
            ] {
                if entries_for(list, stem)
                    .iter()
                    .any(|(_, rest)| rest_matches(text, s, i + 1, rest))
                {
                    structure = Some(label);
                    break;
                }
            }
            if let Some(label) = structure {
                if !already_reported(out, a) {
                    let replacement = gross(a.text);
                    let evidence = vec![
                        ev("word", a.text),
                        ev("expected", &replacement),
                        ev("structure", label),
                    ];
                    if let Some(f) = finding(
                        "OG-DE-GROSS-0023",
                        a,
                        CONFIDENCE_CERTAIN,
                        &replacement,
                        evidence,
                    ) {
                        out.push(f);
                    }
                }
                break;
            }
        }
    }
}

/// The word can be a proper name: proper noun in the lexicon, project word or unknown capitalised word (no mere noun).
fn proper_name(w: &Wd) -> bool {
    w.first_upper()
        && !w.number
        && (w.declared || w.an.is_empty() || w.an.iter().any(|a| a.tag.starts_with("EIG:")))
}

/// What follows the epithet continues the noun phrase (a noun, an adjective, an article ...).
fn continues_phrase(text: &str, epithet: &Wd, following: &Wd) -> bool {
    let gap = text
        .get(epithet.end as usize..following.start as usize)
        .unwrap_or("?");
    if gap.chars().any(|c| !(c == ' ' || c == '\u{a0}')) {
        return false;
    }
    let finite = !following.an.is_empty()
        && following
            .an
            .iter()
            .any(|x| crate::rules::tags::finite(&x.tag).is_some())
        && !following.an.iter().any(|x| {
            x.tag.starts_with("ADJ") || x.tag.starts_with("SUB") || x.tag.starts_with("ART")
        });
    let conjunction =
        !following.an.is_empty() && following.an.iter().all(|x| x.tag.starts_with("KON"));
    following.first_upper() || !(finite || conjunction)
}

fn epithets(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n.saturating_sub(1) {
        let (name, article, epithet) = (s.worte[i - 1].wd, s.worte[i].wd, s.worte[i + 1].wd);
        let article_lower = article.lower();
        if (article_lower != "der" && article_lower != "die")
            || epithet.first_upper()
            || !adjacent(text, article, epithet)
        {
            continue;
        }
        let lower = epithet.lower();
        let fixed = FIXED_EPITHETS.iter().any(|(adjective, noun)| {
            *adjective == lower.as_ref()
                && s.worte
                    .get(i + 2)
                    .is_some_and(|f| f.wd.text == *noun && adjacent(text, epithet, f.wd))
        });
        let with_name = adjacent(text, name, article)
            && proper_name(name)
            && EPITHETS.contains(&lower.as_ref());
        if !with_name && !fixed {
            continue;
        }
        if with_name {
            if s.worte
                .get(i + 2)
                .is_some_and(|f| continues_phrase(text, epithet, f.wd))
            {
                continue;
            }
        } else if s
            .worte
            .get(i + 3)
            .is_some_and(|x| x.wd.lower() == "von" && adjacent(text, s.worte[i + 2].wd, x.wd))
        {
            // "der schwarze Prinz von nebenan": addition after the name, so the ordinary reading: no finding.
            continue;
        }
        if already_reported(out, epithet) {
            continue;
        }
        let replacement = gross(epithet.text);
        let (confidence, structure) = if with_name {
            (CONFIDENCE_CERTAIN, "epithet")
        } else {
            (CONFIDENCE_LIKELY, "epithet-fixed")
        };
        let evidence = vec![
            ev("anchor", name.text),
            ev("word", epithet.text),
            ev("expected", &replacement),
            ev("structure", structure),
        ];
        if let Some(f) = finding(
            "OG-DE-GROSS-0024",
            epithet,
            confidence,
            &replacement,
            evidence,
        ) {
            out.push(f);
        }
    }
}

pub(super) fn check(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    institutions(text, s, out);
    epithets(text, s, out);
}
