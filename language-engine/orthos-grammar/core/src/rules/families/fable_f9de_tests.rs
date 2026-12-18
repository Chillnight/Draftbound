// F9-DE (rework of the German QA of F9), kernel part K-1, K-2 and K-3 (stage A of the kernel part, F9-DE\STUFE-A-KERN.md, and
// the releases of the lead): OG-DE-KASUS-0008 with a direction elsewhere in the clause, a particle at the clause end and the verbs
// whose direction is optional, at most a likely error, silent on a time expression; OG-DE-KOMMA-0032 only where „z. B.“ or „u. a.“
// opens an addition; „seid“ before a subject pronoun read once as a seit clause (OG-DE-KONTEXT-0004 alone). Expected verdicts from the plan files
// k2-plan.txt and k3-plan.txt of the stage A. All sentences are synthetic; the only name is the placeholder „Herr Muster“. Counter-
// cases assert over all rules of the kernel in de-DE and de-AT (silent_support); a reported sentence carries the named rule.
use super::silent_support::{assert_only, assert_silent, levels_of, spans_of, with_first_view};
use crate::contract::{Certainty, Kind};
use crate::rules::clause::{seit_clause, SeitClause};

const KASUS_0008: &str = "OG-DE-KASUS-0008";
const KOMMA_0032: &str = "OG-DE-KOMMA-0032";

/// K8 reports error/likely (K2-4) with the accusative group as its first replacement.
fn assert_k8(text: &str, first: &str) {
    assert_eq!(
        levels_of(text, KASUS_0008),
        vec![(Kind::Error, Certainty::Likely, first.to_string())],
        "{text}"
    );
}

/// Red before (21 of 21): a directional phrase elsewhere in the clause names the goal; the dative group is a place (K2-1).
#[test]
fn f9de_dative_place_beside_a_direction_is_not_reported() {
    for text in [
        "Sie stellt den Krug auf dem Tablett vor die Tür.",
        "Sie legt den Brief in dem Umschlag auf den Tisch.",
        "Er hängte das Bild über dem Sofa an die Wand.",
        "Sie setzte das Kind in dem Wohnzimmer auf den Stuhl.",
        "Er steckt den Schlüssel an dem Bund in die Tasche.",
        "Sie setzt den Hut auf dem Ständer neben den Schirm.",
        "Sie stellt den Topf auf einem Brett zwischen die Gläser.",
        // plan sentence with "Werkbank": the noun is unknown to the lexicon, so the group is not read (named remainder)
        "Er legt den Hammer in einem Kasten hinter die Kiste.",
        "Sie stellt den Krug auf dem Tablett ins Regal.",
        "Er legt den Brief in dem Umschlag aufs Bett.",
        "Sie hängt den Mantel an dem Bügel ans Fenster.",
        "Er stellte den Koffer in dem Flur neben sich.",
        "Sie stellt den Krug auf dem Tablett dorthin.",
        "Sie stellt den Krug auf dem Tablett nach draußen.",
        "Er legt den Brief in dem Umschlag zu den Akten.",
        "Sie stellt den Krug auf dem Tablett zur Seite.",
        "Sie stellt den Krug auf dem Tablett, das sie gekauft hat, vor die Tür.",
        "Stell den Krug auf dem Tablett vor die Tür!",
        "Sie kommt herein und stellt den Krug auf dem Tablett vor die Tür.",
        "Sie stellt den Krug auf dem Tablett und den Teller vor die Tür.",
        "Sie stellt den Krug auf dem Tisch und den Teller auf die Bank.",
        // lead cases of the release
        "Sie stellt den Krug auf dem Tisch in die Mitte.",
        "Er legte das Heft auf dem Tisch zur Seite.",
        "Er stellte den Wagen vor dem Haus in den Schatten.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
}

/// Red before (the level was certain): without a direction in the clause of the verb the finding stays, with its replacement, as
/// a likely error (K2-4).
#[test]
fn f9de_placement_without_direction_stays_a_likely_error() {
    for (text, first) in [
        ("Er legte das Buch hinter dem Schrank.", "den Schrank"),
        ("Sie stellt den Krug auf dem Tisch.", "den Tisch"),
        ("Sie legt den Brief in dem Umschlag.", "den Umschlag"),
        ("Sie setzt das Kind auf dem Stuhl.", "den Stuhl"),
        ("Er steckt den Schlüssel in dem Schloss.", "das Schloss"),
        ("Er hängt das Bild in dem Flur.", "den Flur"),
        ("Stell den Krug auf dem Tisch!", "den Tisch"),
    ] {
        assert_k8(text, first);
    }
    for text in [
        "Sie stellt den Krug auf dem Tisch jeden Abend.",
        "Sie stellt den Krug auf dem Tisch für die Gäste.",
        "Sie stellt den Krug auf dem Tisch vor der Tür.",
        "Sie stellt den Krug auf dem Tisch über den Winter.",
        "Sie stellt den Krug auf dem Tisch, bevor sie vor die Tür geht.",
        "Sie kommt vor die Tür und stellt den Krug auf dem Tisch.",
        "Sie stellt den Krug auf dem Tisch gegen den Abend.",
        "Er legte das Buch auf dem Tisch vor dem Fenster.",
        // lead cases of the release
        "Sie stellt den Krug auf dem Tisch neben der Vase.",
        "Sie stellt den Krug auf dem Tisch über Nacht.",
    ] {
        let levels = levels_of(text, KASUS_0008);
        assert_eq!(levels.len(), 1, "{text}: {levels:?}");
        assert_eq!(
            (levels[0].0, levels[0].1),
            (Kind::Error, Certainty::Likely),
            "{text}"
        );
    }
}

/// Section G of the plan: a time expression as the dative group is no place of the object (K2-4, second part; np::zeitpp_ende).
#[test]
fn f9de_time_expression_as_dative_group_is_not_reported() {
    for text in [
        "Er stellte den Antrag an einem Montag.",
        "Sie stellte die Frage in dem Augenblick.",
        "Er legte die Prüfung in einem Jahr.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
}

/// Red before (2 of 4): a particle at the clause end makes the dative group a place (K2-3); a preposition with its group is no particle.
#[test]
fn f9de_particle_at_the_clause_end_is_a_particle() {
    for text in [
        "Sie stellte die Vase auf dem Tisch um.",
        "Er legte den Bericht in dem Büro vor.",
        "Sie stellte die Vase auf dem Tisch ab.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
    assert_eq!(
        levels_of(
            "Er legte das Buch auf dem Tisch vor dem Fenster.",
            KASUS_0008
        )
        .len(),
        1
    );
}

/// Red before (7 of 7): the verbs whose direction is optional (E-VALBU) left the class of the rule (K2-2).
#[test]
fn f9de_verbs_with_optional_direction_are_not_reported() {
    for text in [
        "Er bringt das Essen auf einem Tablett.",
        "Sie schickt den Brief in einem Umschlag.",
        "Er wirft den Ball auf dem Platz.",
        "Er pflanzt den Baum in dem Garten.",
        "Sie gießt den Tee in dem Garten.",
        "Sie wirft den Ball in dem Garten über den Zaun.",
        "Er bringt den Koffer in dem Flur vor die Treppe.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
}

/// Red before: durch, gegen, um with an accusative group name the direction (release, decision 2); a time noun does not.
#[test]
fn f9de_durch_gegen_um_with_an_accusative_group_are_a_direction() {
    for text in [
        "Er stellt das Rad in dem Hof gegen die Mauer.",
        "Sie legt den Schal in dem Flur um den Hals.",
        "Er steckt den Draht in dem Keller durch das Loch.",
        "Sie legt den Brief in dem Umschlag gegen seinen Willen.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
}

/// Silent before and after.
#[test]
fn f9de_placement_forms_silent_before_stay_silent() {
    for text in [
        "Er legte das Buch hinter den Schrank.",
        "Sie setzte das Kind im Wohnzimmer auf den Stuhl.",
        "Sie legte im Flur den Mantel auf die Bank.",
        "Sie hat den Krug auf dem Tablett vor die Tür gestellt.",
        "Er sagt, dass sie den Krug auf dem Tablett vor die Tür stellt.",
        "Der Krug wird auf dem Tablett vor die Tür gestellt.",
    ] {
        assert!(levels_of(text, KASUS_0008).is_empty(), "{text}");
    }
    // F11: the direction belongs to the second predicate, so it says nothing about the dative of the first one.
    assert_k8(
        "Sie stellt den Krug auf dem Tisch und geht vor die Tür.",
        "den Tisch",
    );
}

/// Red before (35 of 35, raw kernel): the abbreviation is integrated or the reading open; no comma hint (K3-1 to K3-3). Silent over
/// all rules.
#[test]
fn f9de_abbreviation_inside_the_clause_takes_no_comma_hint() {
    for text in [
        "Auf dem Schild steht z. B. eine Nummer.",
        "Im Schrank liegen u. a. alte Briefe.",
        "Er sammelt z. B. Münzen.",
        "Das gilt z. B. für Kinder.",
        "Dort wachsen u. a. Tannen und Fichten.",
        "Auf dem Schild steht z.\u{a0}B. eine Nummer.",
        "Im Schrank liegen u.\u{202f}a. alte Briefe.",
        "Er liest gern z. B. Romane.",
        "Er hat mir z. B. geholfen.",
        "Er schenkt mir z. B. Bücher.",
        "Sie kauft dort z. B. Äpfel.",
        "Er kauft sich z. B. Äpfel.",
        "Heute kaufen die Kinder z. B. Äpfel.",
        "Heute kaufen die Kinder z. B. Äpfel, Birnen und Nüsse.",
        "Sie schenkt ihrer Mutter z. B. Blumen.",
        "Er gibt den Kindern z. B. Äpfel.",
        "Er liest jeden Abend z. B. Romane.",
        "Sie stellt die Vase z. B. auf den Tisch.",
        "Er kauft auf dem Markt z. B. Äpfel.",
        "Er fährt mit dem Zug z. B. nach Wien.",
        "Er geht in der Pause z. B. in den Hof.",
        "Er reist in viele Länder z. B. nach Italien.",
        "Das ist z. B. bei Kindern so.",
        "Das sieht man z. B. an den Farben.",
        "Er ist z. B. Lehrer.",
        "Sie kommt z. B. morgen.",
        "Man denke z. B. an den Winter.",
        "Die Kinder z. B. spielen gern.",
        "Fragen Sie z. B. Ihren Arzt.",
        "Er schrieb u. a. Briefe an die Mutter.",
        "Herr Muster u. a. haben das Buch geschrieben.",
        "Sie kauft Hefte u. Ä. im Laden.",
        "Er hat lange gewartet z. B. auf den Bus.",
        "Das ist wichtig z. B. für uns.",
        // lead case of the release
        "Sie sieht ihren Bruder z. B. sonntags.",
    ] {
        assert!(spans_of(text, KOMMA_0032).is_empty(), "{text}");
    }
}

/// Green before and after: the abbreviation opens an addition; the hint stays with its comma right behind the word before.
#[test]
fn f9de_addition_behind_an_abbreviation_keeps_the_hint() {
    for (text, offset) in [
        (
            "Sie nennt einige Vögel z. B. Amseln und Meisen.",
            "Sie nennt einige Vögel".len(),
        ),
        (
            "Heute kauft sie Obst z. B. Äpfel.",
            "Heute kauft sie Obst".len(),
        ),
        (
            "Im Laden kauft sie Obst z. B. Äpfel.",
            "Im Laden kauft sie Obst".len(),
        ),
        ("Sie kauft Obst z. B. Äpfel.", "Sie kauft Obst".len()),
        (
            "Sie kauft Obst\u{a0}z.\u{a0}B. Äpfel.",
            "Sie kauft Obst".len(),
        ),
        ("Er mag Obst u. a. Birnen.", "Er mag Obst".len()),
        (
            "Wir kennen viele Länder z. B. Italien.",
            "Wir kennen viele Länder".len(),
        ),
        (
            // plan sentence with "Wochenblätter": the noun is unknown to the lexicon (named remainder)
            "Er liest viele Zeitungen u. a. die Zeitschriften.",
            "Er liest viele Zeitungen".len(),
        ),
        (
            "Sie spielt mehrere Instrumente z. B. Geige.",
            "Sie spielt mehrere Instrumente".len(),
        ),
        (
            "Er hat viele Tiere gesehen z. B. Hunde.",
            "Er hat viele Tiere gesehen".len(),
        ),
        (
            "Er wohnt in großen Städten z. B. in Wien.",
            "Er wohnt in großen Städten".len(),
        ),
        ("Viele Städte z. B. Wien, sind schön.", "Viele Städte".len()),
        (
            "Er liest viel d. h. er kennt sich aus.",
            "Er liest viel".len(),
        ),
        ("Er mag Obst d. h. Äpfel.", "Er mag Obst".len()),
        (
            "Er kommt morgen d. h. am Dienstag.",
            "Er kommt morgen".len(),
        ),
        (
            "Er kommt am Dienstag d. i. morgen.",
            "Er kommt am Dienstag".len(),
        ),
        (
            "Das Ganze d. h. die ganze Sache ist erledigt.",
            "Das Ganze".len(),
        ),
        // lead cases of the release; the second is a named remainder (an unknown name behind the abbreviation)
        (
            "Wir brauchen Werkzeug z. B. einen Hammer.",
            "Wir brauchen Werkzeug".len(),
        ),
        (
            "Er nennt seinen Hund z. B. Bello.",
            "Er nennt seinen Hund".len(),
        ),
        // named remainder: a plural noun without a determiner has one form for every case
        (
            "Sie schenkt Frauen z. B. Blumen.",
            "Sie schenkt Frauen".len(),
        ),
    ] {
        assert_eq!(spans_of(text, KOMMA_0032), vec![(offset, offset)], "{text}");
        assert_eq!(levels_of(text, KOMMA_0032)[0].0, Kind::Hint, "{text}");
    }
}

/// Red before: „u. Ä.“ is a coordination with „und“ and never takes the comma (K3-1).
#[test]
fn f9de_und_aehnliches_is_a_coordination() {
    for text in [
        "Sie kauft Hefte u. Ä. im Laden.",
        "Sie kauft Hefte, Stifte u. Ä. im Laden.",
    ] {
        assert!(spans_of(text, KOMMA_0032).is_empty(), "{text}");
    }
}

/// Silent before and after, over all rules.
#[test]
fn f9de_comma_forms_silent_before_stay_silent() {
    for text in [
        "Auf dem Schild steht zum Beispiel eine Nummer.",
        "Sie nennt einige Vögel, z. B. Amseln und Meisen.",
        "Viele Tiere, z. B. Hunde, mögen das.",
        "Z. B. sammelt er Münzen.",
        "Sie weiß, dass er z. B. Münzen sammelt.",
        "Er kann z. B. Münzen sammeln.",
    ] {
        assert_silent(text, &[]);
    }
    for text in [
        "Er sammelt vieles (z. B. Münzen).",
        "Er sammelt vieles – z. B. Münzen.",
        "Er sammelt vieles: z. B. Münzen.",
        "Er sammelt Dinge wie z. B. Münzen.",
        "Einige Vögel z. B. Amseln singen schön.",
        "Sie bringt vieles mit z. B. Kuchen.",
    ] {
        assert!(spans_of(text, KOMMA_0032).is_empty(), "{text}");
    }
    assert_only(
        "Sie nennt einige Vögel z. B. Amseln und Meisen.",
        &[KOMMA_0032],
        &[],
    );
}

const KONTEXT_0004: &str = "OG-DE-KONTEXT-0004";
const AGREE_0002: &str = "DB-DE-AGREE-0002";
const VERB_0060: &str = "OG-DE-VERB-0060";

/// K-1: the one predicate of a seit clause over the shared word view (clause::seit_clause), with its bound: certain with a
/// clearly finite final verb; likely with a final form that is the infinitive too, in a bounded part; otherwise no seit clause.
#[test]
fn f9de_seit_clause_predicate_reads_the_part_and_its_bound() {
    for (text, expected) in [
        (
            "Seid er wieder malt, arbeitet er ruhiger.",
            SeitClause::Certain,
        ),
        (
            "Seid es draußen friert, heizt Herr Muster jeden Abend.",
            SeitClause::Certain,
        ),
        (
            "Es ist viel ruhiger, seid er umgezogen ist.",
            SeitClause::Certain,
        ),
        ("Seid er wieder malt.", SeitClause::Certain),
        ("Seid wir hier wohnen, regnet es oft.", SeitClause::Likely),
        (
            "Seid Sie hier arbeiten, läuft es besser.",
            SeitClause::Likely,
        ),
        (
            "Es regnet häufiger, seid wir hier wohnen.",
            SeitClause::Likely,
        ),
        ("Seid wir hier wohnen.", SeitClause::No),
        ("Seid wir morgen kommen?", SeitClause::No),
        ("Sag mal, seid wir morgen schwimmen?", SeitClause::No),
        ("Seid wir fertig?", SeitClause::No),
        ("Seid ihr hier wohnt, regnet es oft.", SeitClause::No),
        ("Seid dem Sommer wohnt Herr Muster hier.", SeitClause::No),
        ("Wir seid heute müde.", SeitClause::No),
    ] {
        let got = with_first_view(text, |sicht, question| {
            let ti = sicht
                .parts
                .iter()
                .position(|part| {
                    sicht
                        .word_range(part)
                        .first()
                        .is_some_and(|w| w.lower() == "seid")
                })
                .unwrap_or(0);
            seit_clause(sicht, ti, question)
        });
        assert_eq!(got, expected, "{text}");
    }
}

/// Red before (8 of 13): „seid“ opens a verb-final clause with a subject pronoun and a clearly finite final verb: exactly one
/// finding, OG-DE-KONTEXT-0004 error/certain with „Seit“ or „seit“ (K1-2, K1-5; nothing on the final verb).
#[test]
fn f9de_seid_before_a_verb_final_clause_offers_seit_alone() {
    for (text, conjunction) in [
        ("Seid er wieder malt, arbeitet er ruhiger.", "Seit"),
        ("Seid ich das neue Rad habe, fahre ich täglich.", "Seit"),
        ("Seid du hier arbeitest, läuft es besser.", "Seit"),
        ("Seid sie umgezogen ist, schläft sie besser.", "Seit"),
        ("Seid es regnet, bleibt sie im Haus.", "Seit"),
        (
            "Seid es draußen friert, heizt Herr Muster jeden Abend.",
            "Seit",
        ),
        ("Seid man hier baut, ist es laut.", "Seit"),
        ("Seid wir Kinder waren, lebt sie dort.", "Seit"),
        ("Seid Sie hier sind, läuft es besser.", "Seit"),
        ("Seid er wieder malt.", "Seit"),
        ("Es ist viel ruhiger, seid er umgezogen ist.", "seit"),
        ("Sie schläft besser, seid sie umgezogen ist.", "seit"),
        ("Er lacht wieder, seid du da bist.", "seit"),
    ] {
        assert_only(text, &[KONTEXT_0004], &[]);
        assert_eq!(
            levels_of(text, KONTEXT_0004),
            vec![(Kind::Error, Certainty::Certain, conjunction.to_string())],
            "{text}"
        );
    }
}

/// Red before (7 of 7): the final form is a finite form and the infinitive („wohnen“) and a comma bounds the clause: exactly one
/// finding, OG-DE-KONTEXT-0004 error/likely with „Seit“ or „seit“ (K1-1, K1-2, K1-4).
#[test]
fn f9de_seid_before_an_ambiguous_final_verb_is_a_likely_seit() {
    for (text, conjunction) in [
        ("Seid wir hier wohnen, regnet es oft.", "Seit"),
        ("Seid sie hier wohnen, regnet es oft.", "Seit"),
        ("Seid Sie hier arbeiten, läuft es besser.", "Seit"),
        ("Seid wir uns kennen, schreibt er mir.", "Seit"),
        ("Seid wir nicht mehr rauchen, husten wir kaum.", "Seit"),
        ("Es regnet häufiger, seid wir hier wohnen.", "seit"),
        ("Er schreibt mir, seid wir uns kennen.", "seit"),
    ] {
        assert_only(text, &[KONTEXT_0004], &[]);
        assert_eq!(
            levels_of(text, KONTEXT_0004),
            vec![(Kind::Error, Certainty::Likely, conjunction.to_string())],
            "{text}"
        );
    }
}

/// Red before (10 of 11): no seit clause: the wrong verb form keeps its correction, with the capital of the reported form (K1-3).
#[test]
fn f9de_wrong_form_before_a_pronoun_keeps_its_correction_with_the_capital() {
    for (text, form) in [
        ("Seid wir fertig?", "Sind"),
        ("Seid wir hier?", "Sind"),
        ("Seid er schon da?", "Ist"),
        ("Seid ich hier richtig?", "Bin"),
        ("Seid du fertig?", "Bist"),
        ("Seid er der Mann, der hier wohnt?", "Ist"),
        ("Seid wir hier wohnen.", "Sind"),
        ("Seid wir morgen kommen?", "Sind"),
        ("Seid wir doch ehrlich, das war ein Fehler.", "Sind"),
        ("Sag mal, seid wir morgen schwimmen?", "sind"),
        ("Kommst er morgen?", "Kommt"),
    ] {
        assert_only(text, &[AGREE_0002], &[]);
        let levels = levels_of(text, AGREE_0002);
        assert_eq!(levels.len(), 1, "{text}: {levels:?}");
        assert_eq!(levels[0].2, form, "{text}");
    }
}

/// Green before and after: the forms that K-1 does not touch keep their verdict.
#[test]
fn f9de_seid_controls_keep_their_verdict() {
    for (text, form) in [
        ("Er seid heute müde.", "ist"),
        ("Ich seid heute müde.", "bin"),
        ("Du seid heute müde.", "bist"),
        ("Wir seid heute müde.", "sind"),
    ] {
        assert_only(text, &[AGREE_0002], &[]);
        assert_eq!(levels_of(text, AGREE_0002)[0].2, form, "{text}");
    }
    for text in [
        "Seid ihr hier wohnt, regnet es oft.",
        "Seid ihr schon fertig?",
        "Seid morgen bitte pünktlich!",
        "Seid vorsichtig, die Wege sind glatt!",
        "Seid es zufrieden!",
        "Seit er wieder malt, arbeitet er ruhiger.",
    ] {
        assert_silent(text, &[]);
    }
    assert_only(
        "Seid dem Sommer wohnt Herr Muster hier.",
        &[KONTEXT_0004],
        &[],
    );
    assert_eq!(
        levels_of("Seid dem Sommer wohnt Herr Muster hier.", KONTEXT_0004),
        vec![(Kind::Error, Certainty::Certain, "Seit".to_string())]
    );
    for text in ["Seid Sie bereit?", "Seid Sie bitte leise!"] {
        assert_only(text, &[VERB_0060], &[]);
        assert_eq!(levels_of(text, VERB_0060)[0].2, "Sind", "{text}");
    }
}
