// Relative clause construct: relative pronoun after a preposition does not fit the antecedent (KONGRUENZ-0063):
// "der Mann, mit der ich sprach" → "mit dem". Norm: Duden-Grammatik, Relativpronomen (Genus und Numerus nach dem Bezugswort,
// Kasus nach der Präposition). The antecedent comes from the same strict search as KONGRUENZ-0032 (noun directly before the comma,
// no genitive or prepositional attribute); nouns with a natural gender (Mädchen, Weib) are skipped.
use super::{low, usable, CONFIDENCE_CERTAIN};
use crate::contract::{EditSafety, Replacement};
use crate::rules::ev;
use crate::rules::families::p18a::report_silent;
use crate::rules::families::p19a_fw::{
    number_from_begleiter, reference_lesarten, reference_nomen, rel_akkusativ, rel_dativ,
};
use crate::rules::words::Wd;

pub(crate) const ID_PREPOSITION_RELATIVE: &str = "OG-DE-KONGRUENZ-0063";

const DATIVE_PREPOSITIONS: &[&str] = &["mit", "von", "bei", "aus", "nach", "zu", "seit", "außer"];
const ACCUSATIVE_PREPOSITIONS: &[&str] = &["für", "durch", "gegen", "ohne", "wider"];
/// Two-way prepositions: the accusative and the dative form are both allowed (the verb decides, which this rule does not read).
const TWO_WAY_PREPOSITIONS: &[&str] = &[
    "in", "an", "auf", "über", "unter", "vor", "hinter", "neben", "zwischen",
];
const RELATIVE_FORMS: &[&str] = &["der", "die", "das", "dem", "den", "denen"];
/// Nouns whose relative pronoun follows the natural gender or has several variants.
const NATURAL_GENDER_NOUNS: &[&str] = &[
    "weib",
    "mädchen",
    "fräulein",
    "weiblein",
    "frauenzimmer",
    "männlein",
    "kind",
    "mensch",
    "opfer",
    "mitglied",
    "individuum",
    "geschöpf",
    "wesen",
    "genie",
    "oberhaupt",
];

/// The word after the relative pronoun starts a clause (pronoun subject, finite verb, adverb or negation), not a noun phrase:
/// "mit der ich sprach", "in dem steht" but not "mit der Frau sprach".
fn clause_follows(word: &Wd) -> bool {
    if !usable(word) {
        return false;
    }
    let lower = low(word);
    if !word.first_upper()
        && matches!(
            lower.as_ref(),
            "ich" | "du" | "er" | "wir" | "man" | "es" | "sie" | "ihr"
        )
    {
        return true;
    }
    !word.first_upper()
        && word.any_finite()
        && !word.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("ADJ:")
                || a.tag.starts_with("SUB:")
                || a.tag.starts_with("PA1")
                || a.tag.starts_with("PA2")
        })
}

pub(super) fn check(ctx: &mut crate::rules::Ctx, all_words: &[Wd], clause: &[Wd], start: usize) {
    let (Some(preposition), Some(relative)) = (clause.first(), clause.get(1)) else {
        return;
    };
    if clause.len() < 3
        || start == 0
        || !usable(preposition)
        || !usable(relative)
        || relative.first_upper()
        || preposition.first_upper()
    {
        return;
    }
    let p = low(preposition);
    let r = low(relative);
    let (dative, accusative) = (
        DATIVE_PREPOSITIONS.contains(&p.as_ref()),
        ACCUSATIVE_PREPOSITIONS.contains(&p.as_ref()),
    );
    let two_way = TWO_WAY_PREPOSITIONS.contains(&p.as_ref());
    if !(dative || accusative || two_way)
        || !RELATIVE_FORMS.contains(&r.as_ref())
        || !clause_follows(&clause[2])
    {
        return;
    }
    let Some(noun) = reference_nomen(ctx, all_words, start, preposition) else {
        return;
    };
    if noun
        .an
        .iter()
        .any(|a| NATURAL_GENDER_NOUNS.contains(&a.lemma.to_lowercase().as_str()))
    {
        return;
    }
    let readings = number_from_begleiter(reference_lesarten(noun), all_words, start);
    // A neuter antecedent may take the relative pronoun of its natural gender (das Baby, der ...; das Mädchen, die ...; Duden: Kongruenz nach
    // dem natürlichen Geschlecht). Diminutives on -chen and -lein are always neuter. The rule stays silent for neuters in general.
    if !readings.is_empty()
        && readings
            .iter()
            .all(|(gender, plural)| *gender == 2 && !*plural)
    {
        return;
    }
    if readings.is_empty()
        || !crate::rules::families::p19a::smooth(ctx, preposition.start, relative.end)
    {
        return;
    }
    let mut allowed: Vec<&str> = Vec::new();
    for (gender, plural) in &readings {
        if dative || two_way {
            allowed.push(rel_dativ(*gender, *plural));
        }
        if accusative || two_way {
            allowed.push(rel_akkusativ(*gender, *plural));
        }
    }
    allowed.sort_unstable();
    allowed.dedup();
    if allowed.contains(&r.as_ref()) {
        return;
    }
    let replacements: Vec<Replacement> = allowed
        .iter()
        .map(|form| Replacement {
            value: crate::rules::families::p18a::gross_like(relative.text, form),
            safety: EditSafety::SingleToken,
        })
        .collect();
    report_silent(
        ctx,
        ID_PREPOSITION_RELATIVE,
        relative.start,
        relative.end,
        replacements,
        vec![
            ev("conjunction", preposition.text),
            ev("noun", noun.text),
            ev("anchor", relative.text),
            ev("expected", allowed[0]),
            ev("structure", "praeposition-relativpronomen"),
        ],
        CONFIDENCE_CERTAIN,
    );
}
