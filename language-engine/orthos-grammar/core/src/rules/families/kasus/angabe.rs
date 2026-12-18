// OG-DE-KASUS-0018 and OG-DE-KASUS-0028: free adverbials (Angaben) after a preposition.
// A verb, noun or adjective with a fixed prepositional object does not own every group with that preposition in its clause.
// The group can be a free adverbial; whether it is the object or an adverbial depends on meaning, which the kernel does not
// know. The two prepositional-object rules ask this module before they correct a group:
//  - Lage (location): a two-way preposition (Wechselpräposition) with a group that is dative in every reading the preposition
//    allows („Sie wartete auf der Terrasse.“). Neither rule reports it, neither as an error nor as a hint.
//  - Art und Weise (manner): „auf“ with an accusative group whose head is a manner noun („Er lachte auf seine Art.“).
//    OG-DE-KASUS-0028 does not report it.
//  - „auf“ with an accusative group and any other head is too often a free group („auf den ersten Blick“): OG-DE-KASUS-0028
//    reports it as a hint at most.
// Each decision lives in exactly one function here, so that it can later be driven by data instead of by case alone.
// No noun list decides in these branches. Complexity: O(r) with r readings of the group (<= 64) plus one binary search.
use super::np::{Kasus, Lesart};
use super::valenz::{self, PraepEntry};

/// Type name of a two-way preposition in the valency table (accusative for direction, dative for location).
const TWO_WAY: &str = "wechselpräposition";

/// Manner nouns (lower case): with „auf“ and the accusative they form a manner adverbial („auf diese Art“, „auf ihre Weise“).
/// Closed class of the two general manner nouns of German; grammis documents the pattern only by examples, so the class
/// serves precision (unclear role, no correction) and is not a norm statement.
const MANNER_NOUNS: &[&str] = &["art", "weise"];

/// Entry of the preposition (lower case) in the valency table.
fn entry(praep: &str) -> Option<&'static PraepEntry> {
    valenz::PRAEPOSITIONEN
        .binary_search_by(|e| e.lemma.cmp(praep))
        .ok()
        .and_then(|i| valenz::PRAEPOSITIONEN.get(i))
}

/// The preposition governs this case according to the valency table. Nominative is never governed.
fn governs(entry: &PraepEntry, kasus: Kasus) -> bool {
    let token = match kasus {
        Kasus::Akk => "akk",
        Kasus::Dat => "dat",
        Kasus::Gen => "gen",
        Kasus::Nom => return false,
    };
    entry.kasus.contains(&token)
}

/// Cases of the group readings `ls`, restricted to the cases the preposition (lower case) can govern, without duplicates.
/// A reading the preposition cannot govern („der Terrasse“ as genitive after „auf“) is not a reading of the group in this
/// position. Empty for a preposition outside the table and for a group without a governed reading („an der Freund“).
pub(super) fn governed_cases(praep: &str, ls: &[Lesart]) -> Vec<Kasus> {
    let Some(entry) = entry(praep) else {
        return Vec::new();
    };
    let mut cases: Vec<Kasus> = Vec::new();
    for l in ls {
        if governs(entry, l.kasus) && !cases.contains(&l.kasus) {
            cases.push(l.kasus);
        }
    }
    cases
}

/// Lage: the preposition is a two-way preposition and every governed reading of the group (`cases`, see `governed_cases`) is
/// dative. Such a group is a possible location adverbial, whatever its head noun is.
pub(super) fn is_lage(praep: &str, cases: &[Kasus]) -> bool {
    !cases.is_empty()
        && cases.iter().all(|k| *k == Kasus::Dat)
        && entry(praep).is_some_and(|e| e.ty == TWO_WAY)
}

/// „auf“ with a group that can be accusative (`cases`, see `governed_cases`): direction, manner or a fixed adverbial.
pub(super) fn is_auf_akkusativ(praep: &str, cases: &[Kasus]) -> bool {
    praep == "auf" && cases.contains(&Kasus::Akk)
}

/// Art und Weise: „auf“ with a group that can be accusative and whose head (lower case) is a manner noun.
pub(super) fn is_manner(praep: &str, cases: &[Kasus], head: &str) -> bool {
    is_auf_akkusativ(praep, cases) && MANNER_NOUNS.contains(&head)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lesart(kasus: Kasus) -> Lesart {
        Lesart {
            kasus,
            plural: false,
            genus: None,
        }
    }

    #[test]
    fn governed_cases_drop_readings_the_preposition_cannot_take() {
        let dat_gen = [lesart(Kasus::Dat), lesart(Kasus::Gen)];
        assert_eq!(governed_cases("auf", &dat_gen), vec![Kasus::Dat]);
        assert_eq!(governed_cases("auf", &[lesart(Kasus::Nom)]), Vec::new());
        assert_eq!(
            governed_cases("für", &dat_gen),
            Vec::new(),
            "für governs the accusative only"
        );
        assert_eq!(
            governed_cases("nichtinderliste", &dat_gen),
            Vec::new(),
            "unknown preposition: no governed reading"
        );
    }

    #[test]
    fn lage_needs_a_two_way_preposition_and_only_dative_readings() {
        assert!(is_lage("auf", &[Kasus::Dat]));
        assert!(is_lage("zwischen", &[Kasus::Dat]));
        assert!(
            !is_lage("auf", &[Kasus::Dat, Kasus::Akk]),
            "an accusative reading leaves the direction open"
        );
        assert!(
            !is_lage("auf", &[]),
            "no governed reading is not a location"
        );
        assert!(
            !is_lage("mit", &[Kasus::Dat]),
            "mit is not a two-way preposition"
        );
        assert!(
            !is_lage("zu", &[Kasus::Dat]),
            "zu is not a two-way preposition"
        );
    }

    #[test]
    fn manner_needs_auf_an_accusative_reading_and_a_manner_noun() {
        assert!(is_manner("auf", &[Kasus::Akk], "weise"));
        assert!(is_manner("auf", &[Kasus::Akk, Kasus::Dat], "art"));
        assert!(!is_manner("auf", &[Kasus::Dat], "art"));
        assert!(!is_manner("über", &[Kasus::Akk], "art"));
        assert!(!is_manner("auf", &[Kasus::Akk], "frage"));
        assert!(is_auf_akkusativ("auf", &[Kasus::Akk]));
        assert!(!is_auf_akkusativ("an", &[Kasus::Akk]));
    }
}
