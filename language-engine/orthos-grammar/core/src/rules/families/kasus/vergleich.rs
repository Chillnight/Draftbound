// OG-DE-KASUS-0001, -0002 and -0027: comparison phrases (Vergleichsphrasen).
// A comparison particle directly before a nominal group introduces a comparison phrase („Er schwamm wie ein Fisch.“). The
// phrase takes the case of the expression it is compared with: the subject, an accusative object or a dative object
// (grammis, comparison phrase). It is not the object slot of the verb. The object rules of the family skip adverbs between
// the verb and the object, and „wie“ has an adverb reading, so they would read the phrase as the object; they ask
// `fits_antecedent` first.
// A comparison phrase whose case fits no possible antecedent („Er half wie einen Freund.“) is still an error; the calling
// rule then reports it as before.
// Complexity per call: O(w * (phrase 6 + readings 64)) with w words of the clause.
use super::np::{self, Kasus, Np};
use crate::rules::words::Wd;

/// Comparison particles (Vergleichspartikeln, lower case; closed class).
const VERGLEICHSPARTIKELN: &[&str] = &["wie", "als"];

/// The nominal group follows a comparison particle directly („wie ein Fisch“). An adverb between particle and group
/// („wie immer ein Hund“) belongs to the particle; the group after it is not a comparison phrase.
fn follows_particle(ws: &[Wd], phrase: &Np) -> bool {
    phrase
        .start
        .checked_sub(1)
        .and_then(|i| ws.get(i))
        .is_some_and(|w| VERGLEICHSPARTIKELN.contains(&w.lower().as_ref()))
}

/// Cases of every other nominal group of the clause outside a prepositional group, one entry per group.
fn other_groups(ws: &[Wd], phrase: &Np) -> Vec<Vec<Kasus>> {
    let mut groups: Vec<Vec<Kasus>> = Vec::new();
    let mut j = 0;
    while j < ws.len() {
        if j == phrase.start {
            j = phrase.end;
            continue;
        }
        match np::np_at(ws, j) {
            Some(other) if !np::in_pp(ws, j) => {
                groups.push(np::lesarten(ws, &other).iter().map(|l| l.kasus).collect());
                j = other.end.max(j + 1);
            }
            _ => j += 1,
        }
    }
    groups
}

/// `phrase` is a comparison phrase and its case fits a possible antecedent in the clause `ws`:
///  - it has a nominative reading (the subject of the finite verb is always a possible antecedent), or
///  - it shares an accusative or dative reading with another nominal group of the clause, a possible object. That group
///    must not be the only group that can be the subject: in „Sie dankte wie einen Fremden.“ the pronoun is the subject,
///    although its form is also accusative, and the phrase has no antecedent.
///
/// The object rules that call this require an overt subject in the clause.
pub(super) fn fits_antecedent(ws: &[Wd], phrase: &Np) -> bool {
    if !follows_particle(ws, phrase) {
        return false;
    }
    let ls = np::lesarten(ws, phrase);
    if ls.iter().any(|l| l.kasus == Kasus::Nom) {
        return true;
    }
    let object_case =
        |k: &Kasus| matches!(k, Kasus::Akk | Kasus::Dat) && ls.iter().any(|l| l.kasus == *k);
    let groups = other_groups(ws, phrase);
    groups.iter().enumerate().any(|(i, object)| {
        object.iter().any(object_case)
            && groups
                .iter()
                .enumerate()
                .any(|(s, subject)| s != i && subject.contains(&Kasus::Nom))
    })
}
