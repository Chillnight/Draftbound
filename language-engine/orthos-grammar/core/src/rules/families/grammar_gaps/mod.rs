// W7 GRAMMATIK-LUECKEN (stage B): constructs of the classes PRON, REFL, RELPRON and SATZBAU that the earlier rules missed.
// New rules (append-only; table in rules/mod.rs, explanations in explain.mjs, metadata in rules-metadata.mjs):
//  OG-DE-KASUS-0062  dative reflexive missing: mich/dich instead of mir/dir before an accusative object (Ich wasche mich die Hände).
//  OG-DE-KASUS-0063  mir/dir instead of mich/dich with a verb that is only used reflexively (Ich habe mir erkältet).
//  OG-DE-KASUS-0064  reflexive pronoun of the wrong person for the subject (Ich schäme dich, Er hat mich erkältet).
//  OG-DE-KASUS-0065  unambiguous pronoun in the wrong case after a preposition that the older rule skips (Ohne dir wäre ich verloren).
//  OG-DE-KONGRUENZ-0062  indefinite pronoun with a nominalised adjective on -e (nichts Neue → nichts Neues).
//  OG-DE-KONGRUENZ-0063  relative pronoun after a preposition does not fit the antecedent (der Mann, mit der ich sprach).
//  OG-DE-STELLUNG-0022  main clause with the finite auxiliary at the end (Er das Buch gelesen hat).
// Speech: the decision is made per construct (G35/G40). Constructs without a colloquial or dialect variant also run in direct speech
// from this module (wrong person of the reflexive pronoun, finite verb at the end); the number of the relative pronoun in speech lives in
// p19a_fw.rs. Constructs with an attested variant (mir/mich, case after a preposition, viel/wenig plus adjective) stay silent there.
pub(crate) mod adverbial_accusative;
mod clause;
mod pronoun;
mod reflexive;
mod relative;

use super::p18a::word_ok;
use crate::contract::{Segmentation, Sentence};
use crate::rules::sicht::ViewCell;
use crate::rules::words::Wd;
use crate::rules::Ctx;

/// Confidence of the closed-pattern findings (error, "certain" tier).
pub(super) const CONFIDENCE_CERTAIN: u16 = 900;
/// Confidence of constructs whose context is checked locally only (error, "likely" tier).
pub(super) const CONFIDENCE_LIKELY: u16 = 880;

/// Lower-case form of a word.
pub(super) fn low<'a>(word: &'a Wd) -> std::borrow::Cow<'a, str> {
    word.lower()
}

/// Word that rule decisions may rely on: no declaration, no truncation, no elision, at least one analysis.
pub(super) fn usable(word: &Wd) -> bool {
    word_ok(word)
}

/// Word with a reading whose tag starts with `prefix`.
pub(super) fn has_reading(word: &Wd, prefix: &str) -> bool {
    word.an.iter().any(|a| a.tag.starts_with(prefix))
}

pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _sentence: &Sentence,
    part_indexes: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(view) = cell.fetch(ctx, seg, part_indexes) else {
        return;
    };
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    for (index, part) in view.parts.iter().enumerate() {
        let words = view.word_range(part);
        if words.len() < 2 {
            continue;
        }
        if part.rede {
            reflexive::check_speech(ctx, words);
            clause::check_speech(ctx, words, index);
            continue;
        }
        if super::p18a::with_line_break(ctx, words) {
            continue;
        }
        reflexive::check(ctx, words);
        pronoun::check(ctx, words);
        clause::check(ctx, words, index);
        relative::check(ctx, &view.worte, words, part.start);
    }
}
