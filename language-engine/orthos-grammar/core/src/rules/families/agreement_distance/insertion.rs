// Classification of the parts between the subject and the verb: only a complete insertion lets a frame stand.
use super::super::p18a::is_begleiter;
use super::opening::{is_coordinator, is_subjunction, LIST_WORDS};
use crate::rules::clause::clearly_finite;
use crate::rules::words::Wd;

const MAX_PARENTHESIS_WORDS: usize = 6;
/// An elliptical subordinate part without a verb ("wie immer pünktlich", "wenn nötig") has at most this many words.
const MAX_ELLIPSIS_WORDS: usize = 3;
const RELATIVE_FORMS: &[&str] = &[
    "der", "die", "das", "dem", "den", "dessen", "deren", "denen", "welcher", "welche", "welches",
    "welchem", "welchen",
];
const INDEFINITE_APPOSITION_STARTS: &[&str] =
    &["ein", "kein", "mein", "dein", "sein", "unser", "euer"];

/// Kind of an inserted part (evidence of the finding).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum InsertKind {
    Relative,
    Subordinate,
    Parenthesis,
    Apposition,
}

impl InsertKind {
    pub(super) fn label(self) -> &'static str {
        match self {
            InsertKind::Relative => "relative",
            InsertKind::Subordinate => "subordinate",
            InsertKind::Parenthesis => "parenthesis",
            InsertKind::Apposition => "apposition",
        }
    }
}

/// The part opens a relative clause of its own ("die sich nicht darum drängten"), not the continuation of the outer clause: a relative form that is
/// not followed by a capitalised noun ("die Kinder sah").
pub(super) fn opens_relative_clause(words: &[Wd]) -> bool {
    relative_start(words) && words.get(1).is_some_and(|w| !w.first_upper())
}

fn relative_start(words: &[Wd]) -> bool {
    let Some(first) = words.first() else {
        return false;
    };
    let relative = |w: &Wd| {
        RELATIVE_FORMS.contains(&w.lower().as_ref())
            || w.an.iter().any(|a| a.tag.starts_with("PRO:REL"))
    };
    relative(first)
        || (first.an.iter().any(|a| a.tag.starts_with("PRP")) && words.get(1).is_some_and(relative))
}

/// A part without a finite verb that can stand between commas as an apposition or adverbial phrase, not as a member of a list.
fn phrase_insert(words: &[Wd]) -> bool {
    let first = &words[0];
    if is_coordinator(first) || is_subjunction(first) {
        return false;
    }
    let has_noun = words.iter().any(|w| {
        w.first_upper()
            && w.an
                .iter()
                .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
    });
    let list_like = has_noun
        && words
            .iter()
            .any(|w| LIST_WORDS.contains(&w.lower().as_ref()));
    if list_like {
        return false;
    }
    // A noun phrase of its own in the nominative counts as an apposition only with an indefinite or possessive determiner;
    // with a definite article or a name it may be one more member of a list ("Der Hund, die Katze, die Maus, sind ...").
    let nominal = words
        .iter()
        .any(|w| w.first_upper() && w.an.iter().any(|a| a.tag.contains(":NOM")));
    if nominal && words.len() <= 4 {
        let start = first.lower();
        let indefinite = INDEFINITE_APPOSITION_STARTS
            .iter()
            .any(|p| start.starts_with(p));
        if !indefinite && (is_begleiter(first) || first.first_upper()) {
            return false;
        }
    }
    true
}

/// The apposition opens with a determiner that is only singular ("ein Inselstaat", "eine Band"). A plural subject with such an apposition may take the
/// verb in the singular by sense or attraction ("Die Philippinen, ein Inselstaat, liegt ...", "Die Beatles, eine Band aus Liverpool, ist ...");
/// the lexicon cannot tell names of states, bands and works from ordinary plurals (and often does not know the apposition noun), so this construct
/// decides.
pub(super) fn opens_with_singular_determiner(words: &[Wd]) -> bool {
    words.first().is_some_and(|w| {
        is_begleiter(w)
            && w.an.iter().any(|a| a.tag.contains(":SIN"))
            && !w.an.iter().any(|a| a.tag.contains(":PLU"))
    })
}

pub(super) fn insert_kind(words: &[Wd]) -> Option<InsertKind> {
    if words.is_empty() || words.iter().any(|w| w.declared || w.truncated || w.elided) {
        return None;
    }
    // A relative or subordinate clause is verb-final; a part that opens like one but has no verb of its own is the beginning of a longer
    // (nested) clause and no complete insertion. A verb form may be a homograph of the infinitive ("die zur Straße hinausgehen").
    let relative = relative_start(words) && words.len() > 1;
    let subordinate = is_subjunction(&words[0]);
    if relative || subordinate {
        if words[1..].iter().any(|w| w.any_finite()) {
            return Some(if relative {
                InsertKind::Relative
            } else {
                InsertKind::Subordinate
            });
        }
        // Elliptical comparison or condition without a verb ("wie immer pünktlich").
        return (subordinate && words.len() <= MAX_ELLIPSIS_WORDS)
            .then_some(InsertKind::Apposition);
    }
    if words.iter().any(clearly_finite) {
        return (words.len() <= MAX_PARENTHESIS_WORDS && !is_coordinator(&words[0]))
            .then_some(InsertKind::Parenthesis);
    }
    phrase_insert(words).then_some(InsertKind::Apposition)
}
