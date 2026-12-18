// F5b: the numeral adjectives of Rechtschreibung 2024, § 58 (5) with E4 (p. 94): „viel“, „wenig“, „(der, die, das) eine“,
// „(der, die, das) andere“ „mit allen ihren Flexionsformen“ are written lower-case, also where they stand like a noun
// („nichts anderes“, „das wenige“, „die einen und die anderen“); the rule text names „die meisten“ among its examples.
// E4 admits the capital letter as well („etwas ganz Anderes“), so neither spelling is reported.
// Not in the class (§ 57 (1), capitalised): „alles Übrige“, „das Ganze“, „jeder Einzelne“, „Verschiedenes“.
// One class for every rule on the capital letter of a nominalised adjective: OG-DE-GROSS-0015 (p13subst.rs) and
// OG-DE-ORTHO-0025 (gross_klein.rs) ask it.

/// The stems of § 58 (5): a closed class.
const STEMS: [&str; 5] = ["viel", "wenig", "ein", "ander", "meist"];

/// The endings of the adjective inflection.
const ENDINGS: [&str; 6] = ["", "e", "em", "en", "er", "es"];

/// The lower-case word is an inflected form of a numeral adjective of § 58 (5).
pub(in crate::rules::families) fn is_numeral_adjective(lower: &str) -> bool {
    STEMS.iter().any(|stem| {
        lower
            .strip_prefix(stem)
            .is_some_and(|ending| ENDINGS.contains(&ending))
    })
}

#[cfg(test)]
mod tests {
    use super::is_numeral_adjective;

    #[test]
    fn inflected_forms_of_the_four_stems_belong_to_the_class() {
        for form in [
            "viel", "viele", "vielen", "vieles", "wenig", "wenige", "wenigem", "eine", "einen",
            "eines", "andere", "anderes", "anderem", "anderen", "anderer", "meisten", "meiste",
        ] {
            assert!(is_numeral_adjective(form), "{form}");
        }
    }

    #[test]
    fn other_words_do_not_belong_to_the_class() {
        // „übrig“, „ganz“, „einzeln“, „verschieden“ are capitalised by § 57 (1); longer words only share the stem.
        for form in [
            "übrige",
            "ganze",
            "einzelne",
            "verschiedenes",
            "einige",
            "vielfach",
            "anders",
            "neues",
        ] {
            assert!(!is_numeral_adjective(form), "{form}");
        }
    }
}
