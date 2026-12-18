// F11 (bundled kernel package, F11\STUFE-A.md and the release F11\FREIGABE-STUFE-A.md): OG-DE-KOMMA-0047, OG-DE-ORTHO-0025, OG-DE-KASUS-0036,
// OG-DE-ZEICHEN-0017 and -0028, the replacement lists of the case rules, OG-DE-KONGRUENZ-0032 and -0033, OG-DE-KASUS-0008.
// One block per step. All sentences are synthetic; the only name is the placeholder „Herr Muster“. A test named "stays" or "keeps" was
// green before the step as well; the others name how many of their sentences were red.
use super::silent_support::{levels_of, replacements_of};
use crate::contract::{Certainty, Kind};

const KOMMA_0047: &str = "OG-DE-KOMMA-0047";
const ORTHO_0025: &str = "OG-DE-ORTHO-0025";
const KASUS_0002: &str = "OG-DE-KASUS-0002";
const KASUS_0003: &str = "OG-DE-KASUS-0003";
const KASUS_0008: &str = "OG-DE-KASUS-0008";
const KASUS_0036: &str = "OG-DE-KASUS-0036";
const KONGRUENZ_0032: &str = "OG-DE-KONGRUENZ-0032";
const KONGRUENZ_0033: &str = "OG-DE-KONGRUENZ-0033";
const ZEICHEN_0017: &str = "OG-DE-ZEICHEN-0017";
const ZEICHEN_0028: &str = "OG-DE-ZEICHEN-0028";

/// The rule gives exactly one finding of this kind and certainty with this first replacement.
fn assert_one(rule: &str, text: &str, kind: Kind, certainty: Certainty, first: &str) {
    assert_eq!(
        levels_of(text, rule),
        vec![(kind, certainty, first.to_string())],
        "{rule}: {text}"
    );
}

fn assert_none(rule: &str, texts: &[&str]) {
    for text in texts {
        assert_eq!(levels_of(text, rule), Vec::new(), "{rule}: {text}");
    }
}

// ---------------------------------------------------------------- OG-DE-KASUS-0036 at „gab es“

/// Red before in every group: the clause shows that „es“ is the object (or the subject) of a giving, so its dative group is right.
#[test]
fn f5d_es_next_to_a_subject_of_its_own_is_the_object_of_geben() {
    // the form of „geben“ is not the third person singular
    assert_none(
        KASUS_0036,
        &["Wir gaben es dem Mann.", "Die Kinder gaben es dem Mann."],
    );
    // a subject that cannot be anything else in front of the verb
    assert_none(
        KASUS_0036,
        &[
            "Er gab es dem Mann.",
            "Sie gab es dem Kind.",
            "Sie gab es der Frau.",
            "Ich gab es dem Mann.",
            "Man gab es dem Mann.",
            "Er gab es dem Mann nicht.",
            "Der Wirt gab es dem Gast.",
            "Ein Mann gab es dem Kind.",
            "Herr Muster gab es dem Gast.",
            "Das Geld lag bereit, und er gab es dem Mann.",
        ],
    );
    // the same subject in front of a chain of predicates
    assert_none(
        KASUS_0036,
        &[
            "Sie nahm das Buch vom Tisch und gab es dem Mann.",
            "Sie wog das Buch in der Hand, zögerte und gab es dem Mann.",
        ],
    );
    // a nominative group right behind „es“ and a dative constituent beside it
    assert_none(
        KASUS_0036,
        &[
            "Am Abend gab es der Vater dem Sohn.",
            "Dann gab es der Wirt dem Gast zurück.",
            "Dem Mann gab es der Wirt.",
            "Wem gab es der Mann?",
            "Gab es der Wirt dem Gast?",
        ],
    );
    // „Es“ as the subject: a dative group and right behind it a group in the accusative
    assert_none(
        KASUS_0036,
        &[
            "Es gab dem Kind einen Namen.",
            "Es gab dem Abend einen Sinn.",
            "Es gab der Frau den Mut zurück.",
            "Es gab dem Mann die Hand.",
        ],
    );
}

/// Green before and after: the formal subject „es“ with a wrong case behind it.
#[test]
fn f5d_es_gibt_with_a_wrong_case_stays_reported() {
    for (text, first) in [
        ("Es gibt keinem Grund zur Sorge.", "keinen"),
        ("Es gibt der Hund.", "den"),
        ("Gibt es einem Ausweg?", "einen"),
        ("Dort gab es der Wein nicht mehr.", "den"),
        ("Es gibt einem Unterschied.", "einen"),
        ("Früher gab es dem Brauch noch.", "den"),
        ("Und dann gab es der Streit.", "den"),
        ("Sie kam ins Dorf, und dort gab es einem Streit.", "einen"),
        ("Sie kam ins Dorf und dort gab es einem Streit.", "einen"),
        ("Es gibt einem Mann im Dorf.", "einen"),
        ("Es gibt der Mann im Mond.", "den"),
        ("Gab es der Wein noch?", "den"),
        ("Diese Woche gab es einem Streit.", "einen"),
        ("Letztes Jahr gab es einem Streit.", "einen"),
        ("Jeden Tag gab es einem Streit.", "einen"),
        ("Es gibt einem Sack Mehl.", "einen"),
        ("Es gibt einem Sack Mehl im Keller.", "einen"),
        ("Gab es Streit und gab es einem Grund dafür?", "einen"),
    ] {
        assert_one(KASUS_0036, text, Kind::Error, Certainty::Certain, first);
    }
}

/// Named remainders with the verdict of the base: the forefield has the form of an accusative of time, the second noun the form of a
/// measure („einem Sack Mehl“), or a postposition stands behind the dative group.
#[test]
fn f5d_es_gibt_named_remainders_keep_the_verdict_of_the_base() {
    for text in [
        "Die alte Frau gab es dem Kind.",
        "Das Kind gab es der Frau.",
        "Es gab der Frau Mut.",
        "Es gab dem Mann recht.",
        "Es gibt dem Haus gegenüber einen Laden.",
        "Es gibt dem Bericht zufolge keinen Grund.",
    ] {
        assert_eq!(levels_of(text, KASUS_0036).len(), 1, "{text}");
    }
}

// ---------------------------------------------------------------- OG-DE-ZEICHEN-0017 and -0028

/// Red before (3 of 3, the level was certain): the quotation is closed, only the glyph is another one.
#[test]
fn f11_wrong_closing_glyph_is_a_hint() {
    for (text, first) in [
        ("„Komm bitte her\", sagte Herr Muster leise.", "“"),
        ("„Komm bitte her”, sagte Herr Muster leise.", "“"),
        ("‚Komm bitte her\", dachte Herr Muster.", "‘"),
    ] {
        let levels = levels_of(text, ZEICHEN_0017);
        assert_eq!(levels.len(), 1, "{text}");
        assert_eq!(levels[0].0, Kind::Hint, "{text}");
        assert_eq!(levels[0].2, first, "{text}");
    }
    // The missing closing mark keeps its level.
    let levels = levels_of("„Komm bitte her, sagte Herr Muster leise.", ZEICHEN_0017);
    assert_eq!(levels.len(), 1);
    assert_eq!(levels[0].0, Kind::Error);
}

/// Red before (4 of 4 forms): the apostrophe stands for omitted letters (RW 2024 § 80(4), „auf’m Berg“). The fusions with „’s“ and
/// the forms that are one word (im, am, beim, vom, zum, zur) stay errors.
#[test]
fn f11_preposition_dem_fusion_keeps_its_apostrophe() {
    assert_none(
        ZEICHEN_0028,
        &[
            "Er saß unter'm Baum.",
            "Der Hut lag hinter'm Schrank.",
            "Er stand vor’m Haus.",
            "Das Bild hing über’m Sofa.",
        ],
    );
    for (text, first) in [
        ("Wir gehen heute in's Kino.", "ins"),
        ("Er stieg auf's Dach.", "aufs"),
        ("Sie lief durch's Tor.", "durchs"),
        ("Er kam zu'm Essen.", "zum"),
    ] {
        assert_one(ZEICHEN_0028, text, Kind::Error, Certainty::Certain, first);
    }
}

// ---------------------------------------------------------------- OG-DE-KONGRUENZ-0032 and -0033 behind a genitive attribute

/// Red before (7 of 9): the relative clause can belong to the head of the group, so its singular verb or its pronoun is right.
#[test]
fn f11_relative_clause_can_belong_to_the_head() {
    let texts = [
        "Sie war die erste der Frauen, die kam.",
        "Sie war eine der Frauen, die blieb.",
        "Sie war die älteste der Schwestern, die lachte.",
        "Er half einer der Frauen, die lachte.",
        // Named loss: „einer“ is the nominative here, so the plural is the only reading; its genitive and dative feminine reading
        // lets the singular pass.
        "Er war einer der Gäste, die kam.",
        "Er war einer der Gäste, der kam.",
        "Er war der erste der Gäste, der kam.",
        // silent before as well: a preposition in front of the group, a plural verb
        "Er sprach mit einer der Frauen, die lachte.",
        "Sie war die erste der Frauen, die kamen.",
        "Er sah die meisten des Volkes, die kamen.",
    ];
    assert_none(KONGRUENZ_0033, &texts);
    assert_none(KONGRUENZ_0032, &texts);
}

/// Green before and after: the pronoun does not fit the head, or the head is plural, or there is no genitive attribute.
#[test]
fn f11_relative_clause_of_the_attribute_only_stays_reported() {
    for (text, first) in [
        ("Er war der erste der Gäste, die kam.", "kamen"),
        ("Das war eines der Häuser, die brannte.", "brannten"),
        ("Es war das älteste der Bilder, die fehlte.", "fehlten"),
        ("Er sah die meisten der Gäste, die kam.", "kamen"),
        ("Er kannte alle diese Frauen, die kam.", "kamen"),
    ] {
        assert_one(KONGRUENZ_0033, text, Kind::Error, Certainty::Certain, first);
    }
}

// ---------------------------------------------------------------- the replacement lists of the case rules

/// All replacement values of the one finding of the rule.
fn assert_values(rule: &str, text: &str, values: &[&str]) {
    assert_eq!(
        replacements_of(text, rule),
        vec![values.to_vec()],
        "{rule}: {text}"
    );
}

/// Red before (5 of 5, with „eines Brett“, „keines Kind“, …): a determiner in front of its noun takes no stand-alone form.
#[test]
fn f11_determiner_replacement_takes_no_stand_alone_form() {
    assert_values(
        KASUS_0008,
        "Sie stellt den Topf auf einem Brett.",
        &["ein Brett"],
    );
    for (text, values) in [
        ("Er kommt ohne einem Auto.", &["ein Auto"]),
        ("Er geht durch einem Tor.", &["ein Tor"]),
        ("Er tat es für keinem Kind.", &["kein Kind"]),
        ("Sie lief um meinem Haus.", &["mein Haus"]),
        // as before: one form from every reading
        ("Er kommt ohne einem Hut.", &["einen Hut"]),
        ("Er geht durch einer Tür.", &["eine Tür"]),
    ] {
        assert_values(KASUS_0003, text, values);
    }
}

/// Red before (in the first value or behind it): the adjective follows the declension of its determiner: weak behind „das“, mixed
/// behind „ein“, strong without one.
#[test]
fn f11_adjective_replacement_follows_the_determiner() {
    assert_values(
        KASUS_0002,
        "Er sieht einem kleinen Kind.",
        &["ein kleines Kind"],
    );
    assert_values(
        KASUS_0002,
        "Er sieht dem kleinen Kind.",
        &["das kleine Kind"],
    );
    assert_values(
        KASUS_0008,
        "Sie stellt den Topf auf einem alten Brett.",
        &["ein altes Brett"],
    );
    for (text, values) in [
        ("Er kommt ohne einem kleinen Auto.", &["ein kleines Auto"]),
        ("Er geht durch dem alten Tor.", &["das alte Tor"]),
        // „jeder“ and „mancher“ are indefinite pronouns with the weak adjective behind them
        ("Er geht durch jedem alten Tor.", &["jedes alte Tor"]),
        ("Er geht durch manchem alten Tor.", &["manches alte Tor"]),
        // as before
        ("Er kommt ohne seinem neuen Hut.", &["seinen neuen Hut"]),
    ] {
        assert_values(KASUS_0003, text, values);
    }
}

/// Red before: the same lists in the other rules that build them (the verdict diff of the probe sentences shows these three).
#[test]
fn f11_replacement_lists_of_the_other_case_rules_agree_as_well() {
    for (rule, text, values) in [
        (
            "OG-DE-KASUS-0004",
            "Das kostet viel pro einem kleinen Kind.",
            vec!["ein kleines Kind"],
        ),
        (
            "OG-DE-KASUS-0028",
            "Ich denke zu einem Kind.",
            vec!["an ein Kind", "über ein Kind"],
        ),
        (
            "OG-DE-KASUS-0040",
            "Dem kleinen Mädchen erhält danach einen Brief.",
            vec!["Das kleine Mädchen"],
        ),
    ] {
        assert_values(rule, text, &values);
    }
}

// ---------------------------------------------------------------- OG-DE-KASUS-0008: postposition, second predicate, second goal

fn assert_placement(text: &str) {
    let levels = levels_of(text, KASUS_0008);
    assert_eq!(levels.len(), 1, "{text}");
    assert_eq!(
        (levels[0].0, levels[0].1),
        (Kind::Error, Certainty::Likely),
        "{text}"
    );
}

/// Red before (7 of 7): „nach“ behind a dative group, „über“ and „durch“ behind a time expression are postpositions.
#[test]
fn f11_postposition_is_no_verb_particle() {
    for text in [
        "Er legte die Briefe auf dem Tisch der Größe nach.",
        "Sie stellte die Blumen auf dem Balkon den ganzen Sommer über.",
        "Er hängte die Jacke an dem Haken seiner Gewohnheit nach.",
        "Herr Muster stellte die Gläser in dem Regal der Reihe nach.",
        "Herr Muster steckte die Zettel in dem Kasten die ganze Woche über.",
        "Herr Muster stellte das Rad in dem Hof die ganze Nacht durch.",
        // Named loss: „nachlegen“ with a dative object is right here.
        "Herr Muster legte das Fleisch auf dem Teller dem Gast nach.",
    ] {
        assert_placement(text);
    }
}

/// Green before and after: the last word is the particle of the verb.
#[test]
fn f11_verb_particle_at_the_end_stays_silent() {
    assert_none(
        KASUS_0008,
        &[
            "Herr Muster legte das Holz in dem Ofen nach.",
            "Herr Muster stellte die Vase auf dem Tisch um.",
            "Herr Muster stellte die Möbel in dem Zimmer jeden Abend um.",
            "Herr Muster stellte die Truppen auf dem Hügel dem Feind entgegen.",
            "Herr Muster stellte die Stühle in dem Saal dem Fenster gegenüber.",
            // Named remainder: „Zeit“ is no noun of a time expression for the kernel.
            "Herr Muster stellte die Blumen auf dem Balkon die ganze Zeit über.",
            // Named remainder: the noun „Weg“ reads as the particle.
            "Herr Muster legte die Steine auf dem Weg der Länge nach.",
        ],
    );
}

/// Red before (7 of 7): the second predicate with its particle or direction says nothing about the first one.
#[test]
fn f11_second_predicate_ends_the_reading() {
    for text in [
        "Sie legte den Mantel auf dem Stuhl und drehte sich um.",
        "Herr Muster stellte die Tasche auf dem Schemel und ging hinaus.",
        "Herr Muster legte den Schal auf dem Klavier und sah sich um.",
        "Herr Muster legte den Löffel auf dem Podest und die Katze sah sich um.",
        "Herr Muster legte den Löffel auf dem Teller und dann drehte er sich um.",
        "Sie legte die Decke auf dem Bett und ging ins Bad.",
        "Sie legen den Mantel auf dem Stuhl und gehen hinaus.",
    ] {
        assert_placement(text);
    }
}

/// Green before and after: some reading of the first predicate holds the particle: every coordinator in front of the second finite
/// verb is a possible end of it, not a certain one (release, decision 1).
#[test]
fn f11_shared_particle_keeps_the_silence_in_every_reading() {
    assert_none(
        KASUS_0008,
        &[
            "Herr Muster legte den Mantel auf dem Schemel ab und ging.",
            "Herr Muster legte das Buch auf dem Tisch und die Brille auf dem Stuhl ab.",
            "Herr Muster stellte die Möbel in dem Zimmer und im Flur um.",
            // the infinitive at the end belongs to the first verb
            "Herr Muster legte die Kinder in dem Zimmer und im Flur schlafen.",
            // lead cases: the particle behind the joined groups, the shared pure particle, a joined subject of the second clause
            "Herr Muster stellte die Möbel in dem Zimmer und im Flur um und ging.",
            "Herr Muster stellte den Korb auf dem Tisch und die Tasche auf dem Stuhl ab und ging hinaus.",
            "Herr Muster stellte die Möbel in dem Zimmer um und sein Sohn und seine Tochter halfen ihm.",
        ],
    );
}

/// Red before (6 of 6): a direction right behind a coordinator is a second goal of the verb, so the dative group is a wrong goal.
#[test]
fn f11_second_goal_behind_a_coordinator() {
    for text in [
        "Sie legte die Decke auf dem Bett und über das Sofa.",
        "Er stellte den Koffer auf dem Boden oder in den Schrank.",
        "Herr Muster hängte den Kalender an dem Nagel sowie an die Tür.",
        "Sie steckte den Zettel in dem Umschlag beziehungsweise in die Mappe.",
        "Er legte das Messer auf dem Brett und ins Regal.",
        // lead case: the second goal in every reading
        "Sie legte die Decke auf dem Bett und über das Sofa und ging.",
    ] {
        assert_placement(text);
    }
}

/// Green before and after: the direction belongs to a joined object, a word stands between conjunction and direction, or another
/// guard holds.
#[test]
fn f11_own_direction_keeps_the_guard() {
    assert_none(
        KASUS_0008,
        &[
            "Er stellte den Stuhl in dem Zimmer und in die Ecke zurück.",
            "Sie setzte den Hut auf dem Kopf und dann auf den Haken.",
            "Sie legte den Mantel auf dem Stuhl aber nicht über das Sofa.",
            "Sie legte den Mantel nicht auf dem Stuhl sondern über das Sofa.",
            "Sie legte die Decke auf dem Bett und das Kissen über das Sofa.",
            "Er stellte den Teller auf dem Tisch und die Tasse neben die Kanne.",
            "Er legte das Buch auf dem Tisch neben die Lampe.",
            "Er stellte die Möbel in dem Zimmer und im Flur um.",
            // lead case: a direction of its own in the second reading
            "Sie legte die Decke auf dem Bett und das Kissen über das Sofa und ging.",
        ],
    );
}

// ---------------------------------------------------------------- OG-DE-KOMMA-0047: a conjunction between groups, the closing quotation mark

/// Red before (3 of 3): „und“ between two groups behind the finite verb does not split the first predicate.
#[test]
fn f11_und_between_groups_is_no_predicate_split() {
    for text in [
        "Herr Muster stand bei dem Nachbarn und seinem Hund, und lachte laut.",
        "Sie kaufte Brot und Käse, und ging nach Hause.",
        "Er sprach mit dem Wirt und dessen Frau, und trank dabei Tee.",
        // as before: the plain case
        "Herr Muster öffnete das Fenster, und rief nach dem Hund.",
    ] {
        assert_one(KOMMA_0047, text, Kind::Error, Certainty::Likely, "");
    }
}

/// Red before (the first and the last sentence): the comma right behind a closing quotation mark belongs to the carrier clause
/// (RW 2024 § 79 E1).
#[test]
fn f11_comma_behind_a_closing_quotation_is_no_place() {
    assert_none(
        KOMMA_0047,
        &[
            "Sie rief „Komm her“, und lief los.",
            "Er sagte: „Ich komme morgen“, und ging.",
            "Er las „Faust“ und „Hamlet“, und legte die Bücher weg.",
            // Named loss: behind a quoted title the comma is superfluous; the kernel cannot tell a title from an utterance.
            "Herr Muster las „Faust“, und ging dann.",
        ],
    );
    // The comma follows the pronoun of the carrier clause, not the quotation.
    assert_one(
        KOMMA_0047,
        "„Komm“, rief sie, und lief los.",
        Kind::Error,
        Certainty::Likely,
        "",
    );
}

/// Green before and after: the comma closes an inserted clause or group, or the clause behind „und“ has its own subject.
#[test]
fn f11_closing_comma_before_und_stays_silent() {
    assert_none(
        KOMMA_0047,
        &[
            "Sie wusste, dass Herr Muster das Fenster öffnete, und ging nach Hause.",
            "Er sagte, dass er am Montag komme, und verabschiedete sich rasch.",
            "Herr Muster saß schon am Tisch, als sie anrief, und war darum kurz angebunden.",
            "Sie wusste, dass er kam, und der Hund bellte.",
            "Sie wusste, dass er kam, und das Fenster klirrte.",
            "Sie fragte, ob er kam, und wann er wieder ging.",
            "Weil er sah, dass sie kam, und deshalb schwieg, blieb es still.",
            "Er versuchte, das Fenster zu öffnen, und rief nach dem Hund.",
            "Sie wusste, dass er kam, und ging.",
            "Er merkte, dass sie lachte, und hat dann selbst gelacht.",
            "Ich glaube, dass es regnet, und so viel steht fest.",
            "Er wusste, dass sie kam, und ihre Schwester wusste es auch.",
            "Er kaufte Brot und sie trank Kaffee, und dann gingen beide.",
            "Er stand bei dem Nachbarn und sie bei der Tür, und beide lachten.",
            "Er sprach mit dem Wirt und die Gäste hörten zu, und dann ging er.",
            "Herr Muster öffnete das Fenster, das klemmte, und rief nach dem Hund.",
            "Sie hat es gelesen, dieses Buch, und würde es wieder lesen.",
            "Herr Muster, ein großer Tierfreund, und seine Katzen wohnen am Fluss.",
            "Herr Muster, der müde war, öffnete das Fenster, und sie rief nach dem Hund.",
            "Am Abend, als es dunkel wurde, öffnete Herr Muster das Fenster, und der Hund lief hinaus.",
        ],
    );
}

// ---------------------------------------------------------------- OG-DE-ORTHO-0025: „der einzige, der …“

/// Red before (8 of 8): „einzig-“ as a noun, with its relative clause right behind it (RW 2024 § 57(1)).
#[test]
fn f11_einzig_behind_article_with_relative_clause() {
    for (text, first) in [
        ("Er war der einzige, der pünktlich kam.", "Einzige"),
        ("Sie waren die einzigen, die blieben.", "Einzigen"),
        ("Das war das einzige, was Herr Muster wusste.", "Einzige"),
        ("Er war der einzige, dem Herr Muster vertraute.", "Einzige"),
        ("Er war der einzige, der lange blieb.", "Einzige"),
        ("Sie war die einzige, die ihn verstand damals.", "Einzige"),
        ("Sie war die einzige, die andere Pläne hatte.", "Einzige"),
        // A noun in the paragraph before is no referent the rule sees.
        (
            "Der Gast kam spät.\n\nEr war der einzige, der blieb.",
            "Einzige",
        ),
    ] {
        assert_one(ORTHO_0025, text, Kind::Error, Certainty::Likely, first);
    }
}

/// Green before and after: a noun in front that the word can refer to (RW 2024 § 58(1)), an article of the next group instead of a
/// relative form, an ordinal, a noun behind the adjective.
#[test]
fn f11_einzig_with_a_noun_or_no_relative_form_stays_silent() {
    assert_none(
        ORTHO_0025,
        &[
            "Am Morgen war Herr Muster der einzige, der schon wach war.",
            "Die Frau war die einzige, die lachte.",
            "Herr Muster kaufte einen Hut, den einzigen, den es noch gab.",
            "Von allen Gästen war Herr Muster der einzige, der pünktlich kam.",
            "Von den Gästen waren sie die einzigen, die blieben.",
            "Herr Muster hatte drei Schwestern; die einzige, die noch zu Hause lebte, schrieb ihm oft.",
            "Die Gäste kamen spät. Der einzige, der pünktlich war, wartete draußen.",
            "Es gab zwei Wege, und der einzige, der trocken blieb, führte am Fluss entlang.",
            "Sie war die einzige, die Zeit hatte.",
            "Herr Muster nahm den einzigen, der Rest blieb liegen.",
            "Er war der einzige, der Kollege des Chefs, mit dem er sprach.",
            "Er war nicht der einzige, der andere wartete auch.",
            "Sie war die erste, die kam.",
            "Er war der einzige Gast, der kam.",
            "Er war der einzige von ihnen, der blieb.",
            "Der Einzige, der kam, war Herr Muster.",
        ],
    );
}

/// Green before and red without the gate: a text in the spelling before 1996 wrote „der einzige, der …“ in lower case.
#[test]
fn f11_einzig_silent_under_old_spelling() {
    assert_none(
        ORTHO_0025,
        &["Er muß wissen, daß sie kam und daß sie blieb. Er war der einzige, der pünktlich kam."],
    );
}
