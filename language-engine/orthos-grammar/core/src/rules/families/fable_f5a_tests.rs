// F5a: false alarms of the case rules (OG-DE-KASUS-0018, -0028, -0027, with -0001 and -0002) and the case after a preposition
// in direct speech (OG-DE-KASUS-0003, -0011, -0025). All sentences are synthetic.
// Every test asserts over all rules of the kernel in de-DE and de-AT (silent_support): a counter-case is silent as a whole,
// a reported sentence carries exactly the named rules. Sentences marked "red before" failed on the base before the change.
use super::silent_support::{allow, assert_gap, assert_only, assert_silent, kinds_of};
use crate::contract::Kind;

const KASUS_0001: &str = "OG-DE-KASUS-0001";
const KASUS_0002: &str = "OG-DE-KASUS-0002";
const KASUS_0003: &str = "OG-DE-KASUS-0003";
const KASUS_0011: &str = "OG-DE-KASUS-0011";
const KASUS_0018: &str = "OG-DE-KASUS-0018";
const KASUS_0025: &str = "OG-DE-KASUS-0025";
const KASUS_0027: &str = "OG-DE-KASUS-0027";
const KASUS_0028: &str = "OG-DE-KASUS-0028";

// ---- D1: location reading after a two-way preposition (OG-DE-KASUS-0018, -0028) ----

/// Red before: a dative group after a two-way preposition was an error or a hint although it can be a location.
#[test]
fn f5a_location_reading_is_silent() {
    for text in [
        "Sie wartete auf der Terrasse.",
        "Er achtete auf der Leiter darauf, nicht zu fallen.",
        "Sie antwortete auf der Stelle.",
        "Sie träumte an der Küste.",
        // Same verdict for every gender, number and position of the group.
        "Er wartet auf dem Parkplatz.",
        "Sie wartete auf den Stufen.",
        "Sie wartete auf einer alten Terrasse auf den Bus.",
        "Er will auf der Terrasse warten.",
        "Er war stolz auf der Bühne.",
        // The article inside a contraction is dative too.
        "Sie träumte am Tresen.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The sentences of the guide that were silent before stay silent (the place-noun list or another guard covered them).
#[test]
fn f5a_location_sentences_that_were_silent_stay_silent() {
    for text in [
        "Sie wartete auf der Treppe.",
        "Er dachte an der Haltestelle an sein Zuhause.",
        "Sie bestand auf der Sitzung darauf.",
        "Er war auf der Feier stolz auf sie.",
        "Er freute sich auf der Bank über die Sonne.",
        "Sie wartete lange auf der Terrasse.",
    ] {
        assert_silent(text, &[]);
    }
}

/// An error stays where no reading of the group is a case the preposition governs, and in a dative frame with an
/// accusative group.
#[test]
fn f5a_government_errors_without_a_location_reading_stay() {
    for text in [
        "Er dachte an der Freund.",
        "Sie wartete auf des Busses.",
        "Er zweifelte an die Geschichte.",
        "Ich nehme an die Besprechung teil.",
        "Er litt unter die Hitze.",
    ] {
        assert_only(text, &[KASUS_0018], &[]);
        assert_eq!(kinds_of(text, KASUS_0018), vec![Kind::Error], "{text}");
    }
    // A preposition with one case is not a two-way preposition: the rule of the preposition itself still reports.
    assert_only("Sie kaufte das für dem Kind.", &[KASUS_0003], &[]);
    assert_only("Er ging durch dem Wald.", &[KASUS_0003], &[]);
}

/// Detection gaps accepted with D1: the group is meant as the object, but only meaning tells it from a location.
#[test]
fn f5a_dative_object_after_a_two_way_preposition_is_a_detection_gap() {
    for text in [
        "Ich denke an der Mutter.",
        "Ich denke an dem Vater.",
        "Er war stolz auf der Tochter.",
        "Ich denke an dir.",
        "Er nahm auf dem Wettbewerb teil.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "dative instead of the accusative object; only meaning tells the object from a location",
        );
    }
}

/// Outside the location branch the place-noun list still decides (class for the architecture draft): a direction group in
/// a dative frame is silent with a listed noun and an error with another noun.
#[test]
fn f5a_place_noun_list_still_decides_outside_the_location_branch() {
    assert_gap(
        "Er litt unter die Brücke.",
        &[],
        "entwurf",
        "accusative instead of the dative object; the place-noun list blocks the finding",
    );
    assert_only("Er litt unter die Hitze.", &[KASUS_0018], &[]);
    assert_silent("Er träumte über den Garten.", &[]);
    assert_only("Er träumte über den Plan.", &[KASUS_0028], &[]);
    assert_silent("Sie zweifelte zu jener Stunde.", &[]);
    assert_only("Sie zweifelte zu jener Frage.", &[KASUS_0028], &[]);
}

// ---- D4: manner groups and „auf“ with an accusative (OG-DE-KASUS-0028) ----

/// Red before: a manner group with „auf“ was corrected to the prepositional object of the verb.
#[test]
fn f5a_manner_group_is_silent() {
    for text in [
        "Er lachte auf seine stille Weise.",
        "Er lachte auf seine eigene Art.",
        "Sie bedankte sich auf diese Weise.",
        "Er träumte auf diese Art weiter.",
        "Sie war traurig auf ihre stille Art.",
        // „reagieren auf“ is the frame itself.
        "Sie reagierte auf ihre Weise.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Red before (an error): „auf“ with another accusative group is a hint at most. On a correct sentence the hint is a known
/// false alarm left to the architecture draft.
#[test]
fn f5a_auf_with_accusative_is_a_hint_at_most() {
    for text in [
        "Er lachte auf den ersten Blick.",
        "Er lachte auf ihre Kosten.",
        "Er entschuldigte sich auf eigene Faust.",
    ] {
        assert_silent(
            text,
            &[allow(
                KASUS_0028,
                "entwurf",
                "fixed adverbial with auf and the accusative; a hint remains",
            )],
        );
        assert_eq!(kinds_of(text, KASUS_0028), vec![Kind::Hint], "{text}");
    }
    // A real wrong preposition with „auf“ is downgraded with them (lachen über).
    assert_only("Sie lachte auf die Frage.", &[KASUS_0028], &[]);
    assert_eq!(
        kinds_of("Sie lachte auf die Frage.", KASUS_0028),
        vec![Kind::Hint]
    );
}

/// Red before: a contracted wrong preposition was reported although a correct preposition of the verb stands in the clause.
#[test]
fn f5a_contraction_next_to_the_correct_preposition_is_silent() {
    for text in [
        "Er entschuldigte sich zum Schluss bei ihr.",
        "Er erinnerte sich zum Glück an den Termin.",
        "Sie freute sich zum Geburtstag über das Geschenk.",
    ] {
        assert_silent(text, &[]);
    }
}

/// A wrong preposition without a free reading stays an error.
#[test]
fn f5a_wrong_preposition_without_a_free_reading_stays() {
    for text in [
        "Er ist stolz über seinen Sohn.",
        "Er kümmert sich über die Kinder.",
        "Sie erinnert sich über den Urlaub.",
        "Er denkt zu seiner Mutter.",
        "Sie lachte von der Sache.",
    ] {
        assert_only(text, &[KASUS_0028], &[]);
        assert_eq!(kinds_of(text, KASUS_0028), vec![Kind::Error], "{text}");
    }
}

/// Known false alarms that F5a does not solve (classes for the architecture draft): „zu“ with a dative adverbial and a
/// direction group with a contracted preposition.
#[test]
fn f5a_open_false_alarms_of_the_wrong_preposition_rule() {
    assert_silent(
        "Sie zweifelte zu ihrem Ärger.",
        &[allow(
            KASUS_0028,
            "entwurf",
            "zu with a dative adverbial of circumstance",
        )],
    );
    assert_silent(
        "Sie lachte vom Balkon herab.",
        &[allow(
            KASUS_0028,
            "entwurf",
            "direction group with a contracted preposition and a direction adverb",
        )],
    );
    assert_silent(
        "Sie freute sich zum Geburtstag.",
        &[allow(
            KASUS_0028,
            "entwurf",
            "zu with a dative adverbial of occasion",
        )],
    );
}

// ---- D3: comparison phrases (OG-DE-KASUS-0027, -0001, -0002) ----

/// Red before (OG-DE-KASUS-0027): the nominative comparison phrase was read as the accusative object.
#[test]
fn f5a_comparison_phrase_is_not_the_object_of_an_accusative_verb() {
    for text in [
        "Er rannte wie der Wind.",
        "Er schwamm wie ein Fisch.",
        "Er trinkt immer wie ein Fisch.",
        "Er muss wie ein Fisch trinken.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Red before (OG-DE-KASUS-0001): the comparison phrase was read as the object of a dative verb.
#[test]
fn f5a_comparison_phrase_is_not_the_object_of_a_dative_verb() {
    for text in [
        "Er antwortete wie eine Maschine.",
        "Sie half wie eine Mutter.",
        // The same with the phrase in front of the verb and with the subject behind it.
        "Wie eine Maschine antwortete er.",
        "Heute half er wie eine Mutter.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The sentences of the guide that were silent before stay silent.
#[test]
fn f5a_comparison_sentences_that_were_silent_stay_silent() {
    for text in [
        "Sie arbeitete wie ein Pferd.",
        "Er kämpfte wie ein Löwe.",
        "Sie schlief wie ein Stein.",
        "Er sah aus wie ein Gespenst.",
        // The comparison refers to the object or to the subject: both cases are right.
        "Er behandelte ihn wie einen Freund.",
        "Er behandelte ihn wie ein Freund.",
        "Er half ihm wie einem Freund.",
        "Er half ihm wie ein Freund.",
        // „als“ after a comparative, both cases.
        "Er liebt sie mehr als einen Freund.",
        "Er liebt sie mehr als ein Freund.",
    ] {
        assert_silent(text, &[]);
    }
}

/// A comparison phrase is still reported when its case fits no possible antecedent; the calling rule reports it on its usual
/// level, as before. OG-DE-KASUS-0002 keeps its version: no verdict of it changes.
#[test]
fn f5a_comparison_phrase_without_a_possible_antecedent_stays_reported() {
    for text in [
        "Er half wie einen Freund.",
        "Sie dankte wie einen Fremden.",
        "Er antwortete wie einen Roboter.",
        "Wie einen Freund half er.",
        // The subject is no accusative antecedent, although its form can be accusative too.
        "Die Frau half wie einen Freund.",
    ] {
        assert_only(text, &[KASUS_0001], &[]);
        assert_eq!(kinds_of(text, KASUS_0001), vec![Kind::Error], "{text}");
    }
    assert_only("Er sah wie einem Gespenst.", &[KASUS_0002], &[]);
    assert_eq!(
        kinds_of("Er sah wie einem Gespenst.", KASUS_0002),
        vec![Kind::Error]
    );
}

/// Real object errors stay reported, also behind „wie“ with an adverb („wie immer“ is not a comparison phrase).
#[test]
fn f5a_real_object_errors_stay_reported() {
    for text in [
        "Er sah der Hund.",
        "Ich habe ein Hund.",
        "Er hat wie immer ein Hund.",
        "Er braucht wie so oft ein Stuhl.",
    ] {
        assert_only(text, &[KASUS_0027], &[]);
    }
    assert_only("Er half den Mann.", &[KASUS_0001], &[]);
    assert_only("Sie sah dem Hund.", &[KASUS_0002], &[]);
}

/// „als“ as a subjunction without commas is not a comparison phrase; the missing commas are a detection gap of other rules.
#[test]
fn f5a_als_as_a_subjunction_without_comma_is_not_read_as_an_object() {
    assert_gap(
        "Er aß als der Gast kam ein Brot.",
        &[],
        "entwurf",
        "missing commas around the clause with als",
    );
}

// ---- K-25: case after a preposition in direct speech (OG-DE-KASUS-0003, -0011, -0025) ----

/// Red before: a wrong case after a preposition was an error in direct speech.
#[test]
fn f5a_case_after_a_preposition_is_silent_in_direct_speech() {
    for text in [
        "\u{201E}Ich geh mit die Kinder in den Park\u{201C}, sagte sie.",
        "\u{201E}Das ist ein Geschenk für dem Lehrer\u{201C}, sagte sie.",
        "\u{201E}Ich komme gleich aus die Küche\u{201C}, rief er.",
        "Sie sagte: \u{201E}Ich geh mit die Kinder in den Park.\u{201C}",
        // Nominative pronoun after a preposition (OG-DE-KASUS-0025) and the register option (OG-DE-KASUS-0011).
        "\u{201E}Das ist von er\u{201C}, sagte sie.",
        "\u{201E}Wegen dem Regen bleiben wir hier\u{201C}, sagte sie.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The same errors stay reported in narrative text.
#[test]
fn f5a_case_after_a_preposition_stays_reported_in_narrative_text() {
    for text in [
        "Ich gehe mit die Kinder in den Park.",
        "Das ist ein Geschenk für dem Lehrer.",
        "Er kam aus die Küche.",
    ] {
        assert_only(text, &[KASUS_0003], &[]);
        assert_eq!(kinds_of(text, KASUS_0003), vec![Kind::Error], "{text}");
    }
    // The nominative pronoun is reported by the rule of the preposition and by the pronoun rule.
    assert_only("Das ist von er.", &[KASUS_0003, KASUS_0025], &[]);
    assert_only("Wegen dem Regen bleiben wir hier.", &[KASUS_0011], &[]);
    assert_eq!(
        kinds_of("Wegen dem Regen bleiben wir hier.", KASUS_0011),
        vec![Kind::Option]
    );
}

/// Forms without a colloquial variant stay reported in direct speech: gender of the relative pronoun, missing reflexive.
#[test]
fn f5a_forms_without_a_colloquial_variant_stay_reported_in_direct_speech() {
    assert_only(
        "\u{201E}Das ist der Mann, die dort wohnt\u{201C}, sagte sie.",
        &["OG-DE-KONGRUENZ-0032"],
        &[],
    );
    assert_only(
        "\u{201E}Der Mann kümmerte nicht um die Warnung\u{201C}, sagte er.",
        &["OG-DE-KASUS-0054"],
        &[],
    );
    assert_only(
        "\u{201E}Er weigerte ihn, das zu tun\u{201C}, sagte sie.",
        &["OG-DE-KASUS-0055"],
        &[],
    );
}
