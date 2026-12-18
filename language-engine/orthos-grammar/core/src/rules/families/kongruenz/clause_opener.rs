// F5b: the two readings of a „der/die/das“ form that opens a clause part behind a comma or a dash. The form is a relative
// pronoun („…, den Herr Muster traf“: the noun behind it is the subject of the relative clause) or the article of the noun
// behind it („…, die Mutter und dankte“: the end of an enumeration; „…, die Frau dankte“: a new main clause).
// One function gives both answers: OG-DE-KONGRUENZ-0035 (p19a_fw.rs) asks the article reading, OG-DE-KONGRUENZ-0017 and
// -0005 (glb1b.rs, flex.rs) ask the relative reading. The detection of the relative clause itself stays
// `relativ_eingeleitet` (glb1b.rs), which OG-DE-KONGRUENZ-0001 keeps asking directly.
// Norm: grammis, „Erweiterung von Nominalphrasen mit Attributsätzen“ (gender and number of the relative pronoun follow the
// head noun, its case follows its function in the relative clause) and „Ellipse“ (parts of a coordination hold for the
// other part).
use super::super::noun_group::nominative_group;
use super::glb1b::relativ_eingeleitet;
use crate::rules::clause::clearly_finite;
use crate::rules::words::{fin_list, number_is, person_is, Wd};

/// Coordinating conjunctions that can close an enumeration before the last verb (closed class).
const COORDINATORS: [&str; 3] = ["und", "oder", "sowie"];

/// Adjectives allowed between the form and its noun in the article reading.
const MAX_ADJECTIVES: usize = 2;

/// Which readings the form at the start of a clause part can have.
pub(crate) struct OpenerReadings {
    /// The form can be a relative pronoun: an antecedent with fitting gender and number stands before the comma or dash,
    /// the part ends in a finite verb, and the part is not the end of an enumeration.
    pub(crate) relative: bool,
    /// The form can be the article of the noun behind it: the part is the end of an enumeration or a new main clause.
    pub(crate) article: bool,
}

/// The part ends in a conjunction and a verb, and no finite verb stands between the form and the conjunction: the words
/// behind the form close an enumeration, and the verb belongs to the clause before („…, die Mutter und dankte.“).
/// With a finite verb before the conjunction the part is a clause of its own („…, den Herr Muster kannte und schätzte.“).
fn closes_enumeration(part: &[Wd], at: usize) -> bool {
    let len = part.len();
    // form, noun, conjunction, verb
    if len < at + 4 {
        return false;
    }
    COORDINATORS.contains(&part[len - 2].lower().as_ref())
        && part[len - 1].any_finite()
        && !part[at + 1..len - 2].iter().any(clearly_finite)
}

/// The form and the noun behind it share a nominative reading (adjectives may stand between), and a finite verb stands
/// before the part: the part can be a new main clause with its own subject („Er rief den Mann, die Frau dankte.“).
fn opens_main_clause(before: &[Wd], part: &[Wd], at: usize) -> bool {
    if !before.iter().any(clearly_finite) {
        return false;
    }
    let is_noun =
        |word: &Wd| word.first_upper() && word.an.iter().any(|a| a.tag.starts_with("SUB:"));
    let is_adjective =
        |word: &Wd| !word.an.is_empty() && word.an.iter().all(|a| a.tag.starts_with("ADJ:"));
    let Some(head) = (at + 1..part.len().min(at + 2 + MAX_ADJECTIVES))
        .find(|&i| is_noun(&part[i]))
        .filter(|&head| part[at + 1..head].iter().all(is_adjective))
    else {
        return false;
    };
    nominative_group(part, head, at).is_some_and(|(start, _readings)| start == at)
}

/// F5c (OG-DE-KONGRUENZ-0005 version 3): in the relative reading the noun behind the form is the subject of the relative
/// clause, so it must fit the number of the finite verb at the end of the part: one noun is singular, a coordination with a
/// coordinator of the class counts as plural („…, den Präsident und Minister sehen“). „…, den Präsident sehen“ has a plural
/// verb at the end, so the relative reading does not hold. Asked by OG-DE-KONGRUENZ-0005 only; OG-DE-KONGRUENZ-0017 keeps
/// asking `opener_readings` alone.
pub(crate) fn subject_fits_final_verb(part: &[Wd], at: usize) -> bool {
    let Some(verb) = part.last() else {
        return false;
    };
    let between = part
        .get(at + 1..part.len().saturating_sub(1))
        .unwrap_or(&[]);
    let number = if between
        .iter()
        .any(|word| COORDINATORS.contains(&word.lower().as_ref()))
    {
        "PLU"
    } else {
        "SIN"
    };
    fin_list(verb)
        .iter()
        .any(|reading| person_is(reading, b'3') && number_is(reading, number))
}

/// The readings of the form `part[at]`; `before` holds the words of the sentence before the part.
pub(crate) fn opener_readings(text: &str, before: &[Wd], part: &[Wd], at: usize) -> OpenerReadings {
    let enumeration = closes_enumeration(part, at);
    OpenerReadings {
        relative: !enumeration && relativ_eingeleitet(text, before, part, at),
        article: enumeration || opens_main_clause(before, part, at),
    }
}
