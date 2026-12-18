// Clause structure: main clause with the finite auxiliary at the end (STELLUNG-0022): "Er das Buch gelesen hat" → "Er hat das Buch gelesen".
// Norm: Duden-Grammatik, Satzbau (Verbzweitstellung im Aussagehauptsatz; die Satzklammer umschließt das Mittelfeld).
use super::{has_reading, low, usable, CONFIDENCE_CERTAIN};
use crate::contract::{EditSafety, Replacement};
use crate::rules::clause::clearly_finite;
use crate::rules::ev;
use crate::rules::families::p18a::report_silent;
use crate::rules::words::Wd;

pub(crate) const ID_FINITE_LAST_MAIN_CLAUSE: &str = "OG-DE-STELLUNG-0022";

const SUBJECT_PRONOUNS: &[&str] = &["er", "sie", "es", "wir", "ich", "man", "du"];
/// Finite forms of haben, sein and werden that close a perfect or passive clause.
const FINAL_AUXILIARIES: &[&str] = &[
    "hat", "ist", "sind", "haben", "war", "waren", "wurde", "wurden", "hatte", "hatten", "bin",
    "bist", "seid", "habe", "hast", "habt", "wird", "werden", "wirst",
];

/// First part of a sentence: pronoun subject, participle, auxiliary at the end, and no other finite verb.
fn finite_last(ctx: &mut crate::rules::Ctx, words: &[Wd], index: usize) {
    if index != 0 || words.len() < 4 {
        return;
    }
    let first = &words[0];
    let last = &words[words.len() - 1];
    let participle = &words[words.len() - 2];
    if !usable(first)
        || !usable(last)
        || !usable(participle)
        || !first.first_upper()
        || !SUBJECT_PRONOUNS.contains(&low(first).as_ref())
    {
        return;
    }
    if !FINAL_AUXILIARIES.contains(&low(last).as_ref())
        || last.first_upper()
        || !(has_reading(participle, "PA2") || low(participle) == "worden")
    {
        return;
    }
    // The middle field holds no finite verb, no subjunction or relative pronoun, no zu-infinitive and no coordination.
    let middle = &words[1..words.len() - 1];
    if middle.iter().any(|w| {
        clearly_finite(w)
            || w.an
                .iter()
                .any(|a| &*a.tag == "KON:UNT" || a.tag.starts_with("PRO:REL"))
            || matches!(
                low(w).as_ref(),
                "und" | "oder" | "aber" | "denn" | "sondern" | "zu"
            )
    }) {
        return;
    }
    // The second word is not a finite verb (then it would be an ordinary verb-second clause).
    if words[1].any_finite() && !words[1].an.iter().any(|a| a.tag.starts_with("ADV")) {
        return;
    }
    // No punctuation inside the clause (a comma, colon or line break changes the reading).
    if !super::super::p19a::smooth(ctx, first.start, last.end) {
        return;
    }
    let inner = ctx
        .text
        .get(words[1].start as usize..participle.end as usize)
        .unwrap_or("")
        .to_string();
    if inner.is_empty() {
        return;
    }
    let suggestion = format!("{} {} {}", first.text, last.text, inner);
    report_silent(
        ctx,
        ID_FINITE_LAST_MAIN_CLAUSE,
        first.start,
        last.end,
        vec![Replacement {
            value: suggestion.clone(),
            safety: EditSafety::MultiToken,
        }],
        vec![
            ev("verb", last.text),
            ev("anchor", first.text),
            ev("expected", &suggestion),
            ev("structure", "hauptsatz-finitum-ende"),
        ],
        CONFIDENCE_CERTAIN,
    );
}

pub(super) fn check(ctx: &mut crate::rules::Ctx, words: &[Wd], index: usize) {
    finite_last(ctx, words, index);
}

/// Direct speech: the construct has no colloquial variant in German, so it runs there as well.
pub(super) fn check_speech(ctx: &mut crate::rules::Ctx, words: &[Wd], index: usize) {
    finite_last(ctx, words, index);
}
