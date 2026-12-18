// Same-part frame of OG-DE-KONGRUENZ-0065: singular noun phrase | prepositional or genitive attribute | plural verb.
use super::super::agreement_guards::{
    finite_verb_conflict, quantity_or_collective, report_agreement_mismatch,
};
use super::super::p18a::{after_komma, with_line_break, Subjekt};
use super::super::subject_phrase::{extended_attribute_end, nominative_phrase};
use super::frame::copula_with_predicate_noun;
use super::opening::{is_coordinator, is_subjunction};
use super::{CONFIDENCE, ID_ATTRIBUTE};
use crate::rules::words::Wd;
use crate::rules::Ctx;

pub(super) fn check(ctx: &mut Ctx, words: &[Wd]) {
    if words.len() < 4 || after_komma(ctx, words) || with_line_break(ctx, words) {
        return;
    }
    if is_subjunction(&words[0]) {
        return;
    }
    let start = usize::from(is_coordinator(&words[0]));
    let Some((subject_end, singular, plural)) = nominative_phrase(words, start) else {
        return;
    };
    if !singular || plural || words.get(start).is_some_and(|w| w.lower() == "ihr") {
        return;
    }
    if words
        .get(subject_end - 1)
        .is_some_and(quantity_or_collective)
    {
        return;
    }
    let Some(verb_at) = extended_attribute_end(words, subject_end) else {
        return;
    };
    if words.get(verb_at).is_none() {
        return;
    }
    let subject = &Subjekt {
        ende: verb_at,
        person: b'3',
        zahl: "SIN",
    };
    let Some(fin) = finite_verb_conflict(ctx, words, verb_at, start, subject, "distance-main")
    else {
        return;
    };
    if copula_with_predicate_noun(&words[verb_at], &words[verb_at + 1..]) {
        return;
    }
    let subject_text = ctx
        .text
        .get(words[start].start as usize..words[verb_at - 1].end as usize)
        .unwrap_or("")
        .to_string();
    report_agreement_mismatch(
        ctx,
        &words[verb_at],
        &fin,
        &subject_text,
        subject,
        "attribute",
        ID_ATTRIBUTE,
        CONFIDENCE,
        &[("insertion", "attribute")],
    );
}
