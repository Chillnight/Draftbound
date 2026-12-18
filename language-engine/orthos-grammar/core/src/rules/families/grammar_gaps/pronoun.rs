// Pronoun constructs: case of an unambiguous personal pronoun after a preposition (KASUS-0065) and indefinite pronoun plus nominalised
// adjective (KONGRUENZ-0062).
use super::{has_reading, low, usable, CONFIDENCE_CERTAIN, CONFIDENCE_LIKELY};
use crate::contract::{EditSafety, Replacement};
use crate::rules::ev;
use crate::rules::families::p18a::report_silent;
use crate::rules::words::{Wd, TB_PRP};

pub(crate) const ID_PREPOSITION_PRONOUN: &str = "OG-DE-KASUS-0065";
pub(crate) const ID_INDEFINITE_ADJECTIVE: &str = "OG-DE-KONGRUENZ-0062";

/// Prepositions with a fixed accusative / dative that the older rule KASUS-0003 does not decide when a verb follows the pronoun.
const ACCUSATIVE_PREPOSITIONS: &[&str] = &["ohne", "für", "durch", "gegen", "wider"];
const DATIVE_PREPOSITIONS: &[&str] = &["mit", "von", "bei", "aus", "nach", "zu", "seit", "außer"];

/// Pronoun forms that exist in one case only, with the form the other case requires.
fn accusative_for(dative_only: &str) -> Option<&'static str> {
    match dative_only {
        "mir" => Some("mich"),
        "dir" => Some("dich"),
        "ihm" => Some("ihn"),
        "ihnen" => Some("sie"),
        _ => None,
    }
}

fn dative_for(accusative_only: &str) -> Option<&'static str> {
    match accusative_only {
        "mich" => Some("mir"),
        "dich" => Some("dir"),
        "ihn" => Some("ihm"),
        _ => None,
    }
}

/// KASUS-0065: "Ohne dir wäre ich verloren", "Mit mich wollte niemand reden". The pronoun form exists in one case only, so a following verb
/// does not make it a subject. "ohne ihm zu helfen" (zu-infinitive) is correct and skipped.
fn preposition_pronoun(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    for i in 0..words.len().saturating_sub(1) {
        let preposition = &words[i];
        let pronoun = &words[i + 1];
        let p_lower = low(preposition);
        let accusative = ACCUSATIVE_PREPOSITIONS.contains(&p_lower.as_ref());
        let dative = DATIVE_PREPOSITIONS.contains(&p_lower.as_ref());
        if !(accusative || dative)
            || preposition.tb() & TB_PRP == 0
            || !usable(preposition)
            || !usable(pronoun)
            || pronoun.first_upper()
        {
            continue;
        }
        let expected = if accusative {
            accusative_for(low(pronoun).as_ref())
        } else {
            dative_for(low(pronoun).as_ref())
        };
        let Some(expected) = expected else { continue };
        // The pronoun opens a larger phrase: an attributive adjective or participle follows ("durch ihm nahestehende Personen").
        if words.get(i + 2).is_some_and(|w| {
            !w.first_upper()
                && w.an.iter().any(|a| {
                    a.tag.starts_with("ADJ:")
                        || a.tag.starts_with("PA1")
                        || a.tag.starts_with("PA2")
                })
        }) {
            continue;
        }
        // The word is also a subjunction (seit, ohne) and a finite verb follows the pronoun: a subordinate clause ("Seit ihn die Polizei sucht, ist er weg").
        let verb_follows_directly = words
            .get(i + 2)
            .is_some_and(|w| !w.first_upper() && w.any_finite());
        if has_reading(preposition, "KON")
            && !verb_follows_directly
            && words[i + 2..]
                .iter()
                .any(|w| !w.first_upper() && w.any_finite())
        {
            continue;
        }
        // „ohne … zu“ und „ohne … einzukaufen“: ein späterer zu-Infinitiv (getrennt „zu helfen“ oder zusammen mit Partikel
        // „zuzuwinken“, Lesart VER:EIZ) leitet eine Infinitivgruppe ein; „ohne“ regiert dann keinen Kasus (QG3).
        if p_lower == "ohne"
            && words[i + 2..]
                .iter()
                .any(|w| low(w) == "zu" || w.an.iter().any(|a| a.tag.starts_with("VER:EIZ")))
        {
            continue;
        }
        report_silent(
            ctx,
            ID_PREPOSITION_PRONOUN,
            pronoun.start,
            pronoun.end,
            vec![Replacement {
                value: expected.to_string(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("conjunction", preposition.text),
                ev("anchor", pronoun.text),
                ev("expected", expected),
                ev(
                    "structure",
                    if accusative {
                        "praeposition-akkusativ-pronomen"
                    } else {
                        "praeposition-dativ-pronomen"
                    },
                ),
            ],
            CONFIDENCE_LIKELY,
        );
        return;
    }
}

/// Indefinite pronouns that take the neuter ending of a nominalised adjective: "nichts Neues", "etwas Besonderes".
const INDEFINITE_PRONOUNS: &[&str] = &["etwas", "nichts", "viel", "wenig"];
/// Frequent adjectives that are nominalised after these pronouns. The list is closed on purpose: nouns on -e with the same shape
/// (Liebe, Treue, Weite, Tiefe, Stille) are correct after etwas, viel and wenig and must not be touched.
const NOMINALISED_ADJECTIVES: &[&str] = &[
    "Neue",
    "Gute",
    "Schöne",
    "Besondere",
    "Wichtige",
    "Interessante",
    "Seltsame",
    "Merkwürdige",
    "Böse",
    "Schlimme",
    "Verrückte",
    "Unmögliche",
    "Unerwartete",
    "Ungewöhnliche",
    "Ähnliche",
    "Andere",
    "Gleiche",
    "Falsche",
    "Richtige",
    "Schwierige",
    "Komische",
    "Dumme",
    "Dunkle",
    "Helle",
    "Fremde",
    "Unheimliche",
    "Grausame",
    "Furchtbare",
    "Schreckliche",
    "Wunderbare",
    "Großartige",
    "Tolle",
    "Verdächtige",
    "Lustige",
    "Praktische",
    "Eigenartige",
    "Auffällige",
    "Aufregende",
    "Überraschende",
    "Spannende",
    "Nützliche",
    "Brauchbare",
    "Persönliche",
    "Private",
    "Konkrete",
    "Genaue",
    "Bestimmte",
];

/// Word whose finite readings all have the given number ("SIN": kam, "PLU": kamen).
fn finite_only(word: &Wd, number: &str) -> bool {
    let numbers: Vec<&str> = word
        .an
        .iter()
        .filter_map(|a| crate::rules::tags::finite(&a.tag).map(|f| f.number))
        .collect();
    !numbers.is_empty() && numbers.iter().all(|n| *n == number)
}

/// Word that is a finite form of "geben" (es gibt, es gab): the verb of an impersonal clause does not agree with the object.
fn is_geben(word: &Wd) -> bool {
    word.an.iter().any(|a| &*a.lemma == "geben")
}

/// KONGRUENZ-0062: "Es gibt nichts Neue unter der Sonne" → "nichts Neues".
fn indefinite_adjective(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    for i in 0..words.len().saturating_sub(1) {
        let pronoun = &words[i];
        let adjective = &words[i + 1];
        if !usable(pronoun)
            || !usable(adjective)
            || !INDEFINITE_PRONOUNS.contains(&low(pronoun).as_ref())
            || !NOMINALISED_ADJECTIVES.contains(&adjective.text)
        {
            continue;
        }
        // viel/wenig stays unflected before a plural (wenig Verdächtige = few suspects, standard language). The singular ending is only certain
        // when the nominalised adjective is the subject of a verb that is singular only (Wenig Neue kam → Wenig Neues kam).
        if matches!(low(pronoun).as_ref(), "viel" | "wenig")
            && !words
                .get(i + 2)
                .is_some_and(|verb| finite_only(verb, "SIN") && !is_geben(verb))
        {
            continue;
        }
        // A noun after the adjective makes it an attribute (nichts Neue Welt is no case here, but stay silent).
        if words
            .get(i + 2)
            .is_some_and(|w| w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")))
        {
            continue;
        }
        let expected = format!("{}s", adjective.text);
        report_silent(
            ctx,
            ID_INDEFINITE_ADJECTIVE,
            adjective.start,
            adjective.end,
            vec![Replacement {
                value: expected.clone(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("pronoun", pronoun.text),
                ev("anchor", adjective.text),
                ev("expected", &expected),
                ev("structure", "indefinitpronomen-adjektiv"),
            ],
            CONFIDENCE_CERTAIN,
        );
        return;
    }
}

pub(super) fn check(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    preposition_pronoun(ctx, words);
    indefinite_adjective(ctx, words);
}
