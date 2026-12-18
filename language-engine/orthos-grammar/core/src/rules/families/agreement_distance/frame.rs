// Distance frame of OG-DE-KONGRUENZ-0064: subject noun phrase | insertion(s) | verb part.
use super::super::agreement_guards::{finite_verb_conflict, report_agreement_mismatch};
use super::super::p18a::{in_pp, is_begleiter, verb_word, with_line_break, Subjekt};
use super::insertion::{
    insert_kind, opens_relative_clause, opens_with_singular_determiner, InsertKind,
};
use super::opening::{is_coordinator, is_subjunction, opening, Opening, LIST_WORDS};
use super::{CONFIDENCE, ID_INSERTION};
use crate::contract::Boundary;
use crate::rules::clause::clearly_finite;
use crate::rules::sicht::SatzView;
use crate::rules::words::Wd;
use crate::rules::Ctx;

/// More than two insertions in a row are mostly a longer nested construction ("daß der Fürst, der ..., daß der ..., drin die Nachfolger, die ...").
const MAX_INSERT_PARTS: usize = 2;

/// A copula with a noun phrase as predicate noun agrees with the predicate in some uses ("Mein Interesse an diesem Brief waren Information und
/// Kommunikation", "Das Beste waren die Menschen"): no report when another noun or noun phrase stands in the part of the verb outside a
/// prepositional phrase ("bleibt über Nacht" is no predicate noun).
pub(super) fn copula_with_predicate_noun(verb: &Wd, others: &[Wd]) -> bool {
    let copula = verb
        .an
        .iter()
        .any(|a| matches!(&*a.lemma, "sein" | "bleiben" | "heißen"));
    copula
        && others.iter().enumerate().any(|(i, w)| {
            !in_pp(others, i)
                && (is_begleiter(w)
                    || (w.first_upper()
                        && w.an
                            .iter()
                            .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))))
        })
}

/// Verb position of the part after the insertion: the first word for a main clause, the only finite word at the end for a subordinate clause.
fn verb_index(words: &[Wd], subordinate: bool) -> Option<usize> {
    if subordinate {
        let finite: Vec<usize> = words
            .iter()
            .enumerate()
            .filter(|(_, w)| clearly_finite(w))
            .map(|(i, _)| i)
            .collect();
        return match finite.as_slice() {
            [only]
                if *only + 1 == words.len()
                    && !is_subjunction(&words[0])
                    && !opens_relative_clause(words) =>
            {
                Some(*only)
            }
            _ => None,
        };
    }
    words.first().filter(|w| verb_word(w)).map(|_| 0)
}

fn check_frame(ctx: &mut Ctx, view: &SatzView, opening_part: usize, opening: &Opening) {
    let parts = &view.parts;
    let open = &parts[opening_part];
    let delimiter = open.boundary;
    if !matches!(
        delimiter,
        Boundary::Comma | Boundary::Dash | Boundary::Bracket
    ) {
        return;
    }
    let mut kinds: Vec<InsertKind> = Vec::new();
    let mut singular_apposition = false;
    let last_insert_limit = (opening_part + MAX_INSERT_PARTS).min(parts.len().saturating_sub(2));
    for last_insert in (opening_part + 1)..=last_insert_limit {
        let insert = &parts[last_insert];
        // Every part between the opening part and the verb part has the speech level of the opening part.
        if parts[opening_part + 1..=last_insert]
            .iter()
            .any(|p| p.rede != open.rede)
        {
            return;
        }
        let Some(kind) = insert_kind(view.word_range(insert)) else {
            return;
        };
        singular_apposition |= kind == InsertKind::Apposition
            && opens_with_singular_determiner(view.word_range(insert));
        kinds.push(kind);
        let comma_chain = delimiter == Boundary::Comma
            && parts[opening_part + 1..last_insert]
                .iter()
                .all(|p| p.boundary == Boundary::Comma);
        let dash_chain = delimiter != Boundary::Comma;
        if insert.boundary != delimiter || !(comma_chain || dash_chain) {
            continue;
        }
        let verb_part = &parts[last_insert + 1];
        if verb_part.rede != open.rede {
            return;
        }
        let verb_words = view.word_range(verb_part);
        // Two or more noun-phrase insertions are members of a list of subjects ("Mein Vater, ein Lehrer, meine Mutter, eine Ärztin, wohnen ...").
        if kinds
            .iter()
            .filter(|kind| **kind == InsertKind::Apposition)
            .count()
            > 1
        {
            return;
        }
        // Plural subject with a singular apposition: sense agreement with the apposition is possible (names of states, bands and works).
        if singular_apposition && opening.subject.zahl == "PLU" {
            return;
        }
        // An exclamation with a verb form that can be an imperative is an address, not a statement.
        if verb_part.boundary == Boundary::SentenceEnd
            && verb_words.last().is_some_and(|last| {
                ctx.text
                    .get(last.end as usize..)
                    .is_some_and(|rest| rest.trim_start().starts_with('!'))
            })
        {
            return;
        }
        // A coordination in the verb part can add a second subject ("..., dass der Mann, der kam, und die Frau gehen"): no report.
        if verb_words.iter().any(|w| {
            LIST_WORDS.contains(&w.lower().as_ref())
                || is_coordinator(w)
                || w.an.iter().any(|a| a.tag.starts_with("KON:NEB"))
        }) {
            return;
        }
        let Some(fi) = verb_index(verb_words, opening.subordinate) else {
            continue;
        };
        if with_line_break(ctx, &view.worte[open.start..verb_part.end]) {
            return;
        }
        let structure = if opening.subordinate {
            "distance-sub"
        } else {
            "distance-main"
        };
        let subject = &Subjekt {
            ende: 0,
            person: opening.subject.person,
            zahl: opening.subject.zahl,
        };
        let Some(fin) = finite_verb_conflict(ctx, verb_words, fi, 0, subject, structure) else {
            return;
        };
        let others = if opening.subordinate {
            &verb_words[..fi]
        } else {
            &verb_words[fi + 1..]
        };
        if copula_with_predicate_noun(&verb_words[fi], others) {
            return;
        }
        let words = view.word_range(open);
        let subject_text = ctx
            .text
            .get(words[opening.first].start as usize..words[words.len() - 1].end as usize)
            .unwrap_or("")
            .to_string();
        let labels: Vec<&str> = kinds.iter().map(|kind| kind.label()).collect();
        let inserted = labels.join("+");
        report_agreement_mismatch(
            ctx,
            &verb_words[fi],
            &fin,
            &subject_text,
            subject,
            structure,
            ID_INSERTION,
            CONFIDENCE,
            &[("insertion", inserted.as_str())],
        );
        return;
    }
}

pub(super) fn check(ctx: &mut Ctx, view: &SatzView) {
    if view.parts.len() < 3 {
        return;
    }
    for index in 0..view.parts.len() - 2 {
        let words = view.word_range(&view.parts[index]);
        if words.len() < 2 && !words.first().is_some_and(|w| w.first_upper()) {
            continue;
        }
        if let Some(open) = opening(ctx, words) {
            check_frame(ctx, view, index, &open);
        }
    }
}
