// F12 (F12\STUFE-A.md and the release F12\FREIGABE-STUFE-A.md): OG-DE-VERB-0040, OG-DE-ORTHO-0025, OG-DE-KASUS-0036, OG-DE-KONGRUENZ-0024,
// OG-DE-KOMMA-0043, OG-DE-KOMMA-0040, and the case a place asks for in OG-DE-KONGRUENZ-0001, -0002, OG-DE-KASUS-0003, -0009 and -0012.
// One block per step. All sentences are synthetic; the only name is the placeholder „Herr Muster“. "Red" names what the kernel before F12
// reported or missed; a test named "stays", "stay" or "keeps" was green before its step as well.
use super::adverb_classes::{MANNER_ADJECTIVES, VORFELD_ADV};
use super::silent_support::{product_findings, Reported};
use crate::contract::{Certainty, Kind};

const KASUS_0003: &str = "OG-DE-KASUS-0003";
const KASUS_0009: &str = "OG-DE-KASUS-0009";
const KASUS_0012: &str = "OG-DE-KASUS-0012";
const KASUS_0036: &str = "OG-DE-KASUS-0036";
const KOMMA_0040: &str = "OG-DE-KOMMA-0040";
const KOMMA_0043: &str = "OG-DE-KOMMA-0043";
const KOMMA_0065: &str = "OG-DE-KOMMA-0065";
const KONGRUENZ_0001: &str = "OG-DE-KONGRUENZ-0001";
const KONGRUENZ_0002: &str = "OG-DE-KONGRUENZ-0002";
const KONGRUENZ_0024: &str = "OG-DE-KONGRUENZ-0024";
const KONTEXT_0004: &str = "OG-DE-KONTEXT-0004";
const ORTHO_0025: &str = "OG-DE-ORTHO-0025";
const VERB_0040: &str = "OG-DE-VERB-0040";

/// The rule gives exactly one finding of this kind and certainty with this first replacement.
fn assert_one(rule: &str, text: &str, kind: Kind, certainty: Certainty, first: &str) {
    let found = product_findings(text, rule);
    let levels: Vec<(Kind, Certainty, &str)> = found
        .iter()
        .map(|f| {
            (
                f.kind,
                f.certainty,
                f.values.first().map_or("", String::as_str),
            )
        })
        .collect();
    assert_eq!(levels, vec![(kind, certainty, first)], "{rule}: {text}");
}

fn assert_none(rule: &str, texts: &[&str]) {
    for text in texts {
        assert_eq!(product_findings(text, rule), Vec::new(), "{rule}: {text}");
    }
}

/// The rule reports exactly the words `marked` with these values in this order (an error; the level is not part of the test).
fn assert_list(rule: &str, text: &str, marked: &str, values: &[&str]) {
    let found = product_findings(text, rule);
    let lists: Vec<(&str, Vec<&str>)> = found
        .iter()
        .map(|f| {
            (
                f.marked.as_str(),
                f.values.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(lists, vec![(marked, values.to_vec())], "{rule}: {text}");
}

/// The rule reports exactly the word `anchor` with the comma behind it, at this certainty and with this structure.
fn assert_comma(rule: &str, text: &str, certainty: Certainty, anchor: &str, structure: &str) {
    assert_eq!(
        product_findings(text, rule),
        vec![Reported {
            kind: Kind::Error,
            certainty,
            marked: anchor.to_string(),
            values: vec![format!("{anchor},")],
            structure: structure.to_string(),
        }],
        "{rule}: {text}"
    );
}

// ---------------------------------------------------------------- OG-DE-VERB-0040: the finite verb of an inverted clause

/// Red before: each sentence had a second card with the participle („geregnet“) beside „Seit“ or alone.
#[test]
fn f12_verb_before_its_subject_is_no_participle() {
    assert_none(
        VERB_0040,
        &[
            "Seid gestern regnet es.",
            "Seid heute arbeitet er dort.",
            "Seid gestern regnet es ohne Pause.",
            "Seid wann kennt ihr euch?",
            "„Seid wann kennt ihr euch?“, fragte sie.",
        ],
    );
    for text in [
        "Seid gestern regnet es.",
        "Seid heute arbeitet er dort.",
        "Seid gestern regnet es ohne Pause.",
    ] {
        assert_one(KONTEXT_0004, text, Kind::Error, Certainty::Certain, "Seit");
    }
}

/// Red before: the word that OG-DE-KONTEXT-0004 reports as „Seit“ was the auxiliary of the participle finding.
#[test]
fn f12_auxiliary_reported_as_seit() {
    for text in [
        "Seid heute arbeitet der Wirt dort.",
        "Seid gestern kocht die Wirtin wieder.",
        "Seid gestern regnet und stürmt es.",
    ] {
        assert_none(VERB_0040, &[text]);
        assert_one(KONTEXT_0004, text, Kind::Error, Certainty::Certain, "Seit");
    }
}

/// A finite form behind a real auxiliary: no subject pronoun of its own behind it, or a pronoun in front of it.
#[test]
fn f12_participle_findings_stay() {
    for (text, participle) in [
        ("Er ist gestern regnet.", "geregnet"),
        ("Ihr seid gestern ankommt.", "angekommen"),
        ("Ihr seid gestern spät ankommt.", "angekommen"),
        ("Sie hat das Brot isst.", "gegessen"),
        ("Er hat lange wartet.", "gewartet"),
        ("Gestern hat sie wartet.", "gewartet"),
        ("Er ist gestern nach Hause kommt.", "gekommen"),
        // the pronoun behind the form does not agree with it
        ("Er hat gestern wartet ich weiß.", "gewartet"),
    ] {
        assert_one(VERB_0040, text, Kind::Error, Certainty::Certain, participle);
    }
}

// ---------------------------------------------------------------- OG-DE-ORTHO-0025: a referent the dictionary does not know

/// Red before: an unknown capitalised word in front of the group counted for a plural group only.
#[test]
fn f12_unknown_noun_is_a_referent_for_a_singular_group() {
    assert_none(
        ORTHO_0025,
        &[
            "Der Zwergenhammer lag bereit. Er war der einzige, der noch taugte.",
            "Die Nebelklinge hing dort. Sie war die einzige, die nie rostete.",
            "Das Runenbrett war der einzige, der fehlte.",
            "Im Saal stand die Nebelharfe. Sie war die einzige, die nie verstummte.",
        ],
    );
    // stays: the unknown word stands behind the group, or there is none
    for text in [
        "Er war der einzige, der den Zwergenhammer trug.",
        "Herr Muster war der einzige, der noch lachte.",
        "Er war der einzige, der noch lachte.",
        "Es regnete. Er war der einzige, der noch draußen saß.",
    ] {
        assert_one(ORTHO_0025, text, Kind::Error, Certainty::Likely, "Einzige");
    }
}

// ---------------------------------------------------------------- OG-DE-KASUS-0036: „es“ is given

/// Red before: the question pronoun fills the subject or the object of the giving, or a second object stands behind the dative.
#[test]
fn f12_es_is_given_to_a_question_pronoun_or_beside_a_second_object() {
    assert_none(
        KASUS_0036,
        &[
            "Wer gab es dem Kind?",
            "Was gab es dem Kind?",
            "Wen gab es dem Kind?",
            "Und wer gab es dem Kind?",
            "Damit gab es dem Streit ein Ende.",
            "Heute gab es dem Gast den Schlüssel.",
        ],
    );
    // stays: no question pronoun and no second object
    assert_one(
        KASUS_0036,
        "Gestern gab es einem Sturm.",
        Kind::Error,
        Certainty::Certain,
        "einen",
    );
}

// ---------------------------------------------------------------- OG-DE-KONGRUENZ-0024: the head in front of a genitive group

/// Red before: the number of the noun before the comma decided alone.
#[test]
fn f12_head_of_a_genitive_group_licenses_the_relative_clause() {
    assert_none(
        KONGRUENZ_0024,
        &[
            // a pronoun, a numeral or an adjective as the head
            "Jede der Frauen, die klagte, bekam Recht.",
            "Keine der Frauen, die klagte, bekam Recht.",
            "Eine der Frauen, die klagte, bekam Recht.",
            "Die jüngste der Frauen, die klagte, bekam Recht.",
            // a noun as the head
            "Die Mutter der Kinder, die weinte, ging hinaus.",
            "Die Mutter der kleinen Kinder, die weinte, ging hinaus.",
            "Die Söhne des Mannes, die klagten, bekamen Recht.",
        ],
    );
    // stays: no genitive group, so the noun itself is the head
    assert_one(
        KONGRUENZ_0024,
        "Die Frauen, die klagte, bekamen Recht.",
        Kind::Error,
        Certainty::Certain,
        "klagten",
    );
    // stays: the head in front of the genitive group does not fit the relative form
    assert_one(
        KONGRUENZ_0024,
        "Der Vater der Kinder, die weinte, ging hinaus.",
        Kind::Error,
        Certainty::Certain,
        "weinten",
    );
}

// ---------------------------------------------------------------- OG-DE-KOMMA-0043: the word in front of „aber“ and „jedoch“

/// Red before: an adverb of time, place, cause or stance counted as the first member of a pair. It belongs to the sentence, the word
/// behind „aber“ is the predicate, and „aber“ is a particle of the middle field.
#[test]
fn f12_sentence_adverb_before_aber_is_no_pair() {
    assert_none(
        KOMMA_0043,
        &[
            "Sie ist jetzt aber oben.",
            "Das Wetter ist hier aber besser.",
            "Der Dackel war damals aber jung.",
            "Sie wohnt jetzt aber dort.",
            "Er kommt morgen aber später.",
            "Das war vorher aber schöner.",
            "Das Zimmer war abends aber kühl.",
            "Das ist neuerdings aber anders.",
            "Er ist meistens aber pünktlich.",
            "Er ist leider aber krank.",
            "Sie ist vielleicht aber müde.",
            "Er ist normalerweise aber höflich.",
            "Das war früher aber besser.",
            "Das ist tatsächlich aber wahr.",
            "Die Straße war später aber leer.",
            "Er kommt oft aber ungern.",
            "„Das ist heute aber kalt“, sagte Herr Muster.",
            "„Du bist jetzt aber still!“, rief sie.",
            "„Das ging dann aber schnell“, murmelte er.",
            "Die Nacht war dort aber ruhig.",
            "Der Wein schmeckt mir hier aber besser.",
            "Das Feuer brannte zuletzt jedoch schwächer.",
            "Sie klang diesmal aber ernst.",
            "Der Saal war mittags aber voll.",
            "Das Messer war angeblich aber stumpf.",
            "Das ist jetzt aber schön.",
            "Der Kaffee ist heute aber stark.",
            "Das ging dann aber schnell.",
            "Das Essen war gestern aber besser.",
            "Der Laden ist momentan aber leer.",
            "Das Bild ist ursprünglich aber größer.",
            "Die Tür ist vermutlich aber offen.",
            "Er ist bestimmt aber wach.",
            "Das Dorf ist gegenwärtig aber still.",
            "Das war damals aber üblich.",
            "Die Suppe ist heute aber salzig.",
            "Das Kind ist jetzt aber müde.",
            "Das war gestern aber anders.",
            "Der Zug ist meistens aber pünktlich.",
            "Das klingt zunächst aber seltsam.",
            "Sie war dort aber glücklich.",
            "Das ist vielleicht aber falsch.",
            "Er wirkte anfangs aber freundlich.",
            "Er war früher aber ärmer.",
            "Das ist wahrscheinlich aber teuer.",
            "Das war tatsächlich aber falsch.",
            "Er ist hoffentlich aber gesund.",
            "Das Angebot ist gelegentlich aber günstig.",
            "Sein Ton war gewiss aber freundlich.",
            "Das Kind ist heute aber brav.",
            "Er ist gewiss aber müde.",
        ],
    );
}

/// OG-DE-KOMMA-0065 runs behind OG-DE-KOMMA-0043 and knows the same pair: it must not report what that rule leaves. Red before: the last
/// sentence, which only OG-DE-KOMMA-0065 reads (no clearly finite verb in front).
#[test]
fn f12_sentence_adverb_is_no_pair_for_the_second_rule() {
    assert_none(
        KOMMA_0065,
        &[
            "Das Messer war angeblich aber stumpf.",
            "Das Bild ist ursprünglich aber größer.",
            "Das Angebot ist gelegentlich aber günstig.",
            "Sein Ton war gewiss aber freundlich.",
            "Die Preise steigen momentan aber merklich.",
        ],
    );
    // stays
    assert_one(
        KOMMA_0065,
        "Die Preise steigen nicht stark aber stetig.",
        Kind::Error,
        Certainty::Likely,
        "stark,",
    );
}

/// The manner words of VORFELD_ADV are exactly these four, and every one of them stands in that list.
#[test]
fn f12_manner_adjectives_are_closed() {
    assert_eq!(MANNER_ADJECTIVES, ["langsam", "laut", "leise", "schnell"]);
    for word in MANNER_ADJECTIVES {
        assert!(VORFELD_ADV.contains(word), "{word}");
    }
}

/// A pair has one finding: where OG-DE-KOMMA-0043 reports, at either level, OG-DE-KOMMA-0065 is silent.
#[test]
fn f12_pair_has_one_finding_of_the_two_rules() {
    for text in [
        "Das ist sicher aber teuer.",
        "Er singt selten aber gern.",
        "Der Regen kam plötzlich aber leise.",
        "Das ging schnell aber gut.",
        "Der Weg war lang aber schön.",
    ] {
        assert_eq!(product_findings(text, KOMMA_0043).len(), 1, "{text}");
        assert_eq!(product_findings(text, KOMMA_0065), Vec::new(), "{text}");
    }
}

/// Red before: certain. An adjective that is an adverbial of the sentence as well leaves both readings open („Das ist sicher aber teuer.“).
#[test]
fn f12_adjective_that_is_also_an_adverbial_is_likely() {
    for (text, anchor) in [
        ("Das ist natürlich aber falsch.", "natürlich"),
        ("Das ist wirklich aber schön.", "wirklich"),
        ("Das ist sicher aber teuer.", "sicher"),
        ("Er ist gewöhnlich aber pünktlich.", "gewöhnlich"),
        ("Die Gasse war plötzlich aber still.", "plötzlich"),
        ("Das war endlich aber gut.", "endlich"),
        ("Er singt selten aber gern.", "selten"),
        ("Sein Schritt wurde allmählich aber schwerer.", "allmählich"),
        ("Der Teich ist rund aber klein.", "rund"),
        ("Die Vase war heil aber schmutzig.", "heil"),
        ("Solche Pilze sind rar aber teuer.", "rar"),
        ("Er ist willkommen aber müde.", "willkommen"),
        ("Seine Antwort war direkt aber freundlich.", "direkt"),
        ("Der Satz ist komplett aber falsch.", "komplett"),
        ("Das Ende war plötzlich aber sanft.", "plötzlich"),
        ("Sein Lachen war natürlich aber laut.", "natürlich"),
        ("Die Besuche waren häufig aber kurz.", "häufig"),
        ("Das Treffen war zufällig aber schön.", "zufällig"),
        ("Der Anstieg war allmählich aber steil.", "allmählich"),
        ("Er antwortete direkt aber leise.", "direkt"),
        ("Sie schwimmt regelmäßig aber langsam.", "regelmäßig"),
        ("Das ist zweifellos aber schwer.", "zweifellos"),
        ("Er ist häufig aber müde.", "häufig"),
        ("Der Saal ist meist aber voll.", "meist"),
        ("Er war plötzlich aber still.", "plötzlich"),
        ("Das Auto ist sicher aber teuer.", "sicher"),
        ("Er übt täglich aber kurz.", "täglich"),
        ("Die Lösung ist vorläufig aber brauchbar.", "vorläufig"),
        ("Er kommt regelmäßig aber spät.", "regelmäßig"),
        ("Der Lärm war ständig aber leise.", "ständig"),
        ("Der Fund war selten aber schön.", "selten"),
        ("Sie lachte selten aber herzlich.", "selten"),
        ("Der Regen kam plötzlich aber leise.", "plötzlich"),
    ] {
        assert_comma(KOMMA_0043, text, Certainty::Likely, anchor, "adjektivpaar");
    }
}

/// Two predicates or two adverbs of manner: the comma stays due, certain as before.
#[test]
fn f12_predicate_pair_keeps_the_comma() {
    for (text, anchor) in [
        ("Das ging schnell aber gut.", "schnell"),
        ("Ich komme gern aber spät.", "gern"),
        ("Er war müde aber sehr zufrieden.", "müde"),
        ("Er war müde aber nicht traurig.", "müde"),
        ("Das ist schön aber zu teuer.", "schön"),
        ("Der Pfad war steil aber kürzer.", "steil"),
        ("Die Tür ist alt jedoch stabil.", "alt"),
        ("Sie arbeitet langsam aber gründlich.", "langsam"),
        ("Der Saal war groß aber leer.", "groß"),
        ("Sein Lachen klang laut aber freudlos.", "laut"),
        ("Sie half ihm gern aber selten.", "gern"),
        ("Sie war müde aber zufrieden.", "müde"),
        ("Der Weg war lang aber schön.", "lang"),
        ("Das Haus ist alt aber gemütlich.", "alt"),
        ("Der Weg war steil aber kurz.", "steil"),
        ("Sie sprach leise aber deutlich.", "leise"),
        ("Er arbeitet langsam aber gründlich.", "langsam"),
        ("Das Zimmer ist klein aber hell.", "klein"),
        ("Der Plan ist einfach aber wirksam.", "einfach"),
        ("Das Essen war billig aber gut.", "billig"),
        ("Der Tag war lang jedoch schön.", "lang"),
        ("Das Wasser war kalt aber klar.", "kalt"),
        ("Die Antwort war richtig aber unvollständig.", "richtig"),
        ("Er arbeitet schnell aber ungenau.", "schnell"),
        ("Er spricht laut aber undeutlich.", "laut"),
    ] {
        assert_comma(KOMMA_0043, text, Certainty::Certain, anchor, "adjektivpaar");
    }
}

/// Red before: silent. Two attributes of one noun with „aber“ between them are members of one series.
#[test]
fn f12_attributive_pair_needs_the_comma() {
    for (text, anchor) in [
        ("Das war ein kleines aber feines Haus.", "kleines"),
        ("Er trug einen alten aber sauberen Mantel.", "alten"),
        ("Ein kurzer aber heftiger Regen fiel.", "kurzer"),
        (
            "Er führte ein einfaches aber zufriedenes Leben.",
            "einfaches",
        ),
        ("Sie trug ein altes jedoch sauberes Kleid.", "altes"),
        ("Es war ein langer aber nicht mühsamer Weg.", "langer"),
        ("Der kleine aber kluge Knecht schwieg.", "kleine"),
        ("Sie kaufte ein altes aber schönes Haus.", "altes"),
        ("Er trug einen warmen aber leichten Mantel.", "warmen"),
        ("Das war eine kurze aber heftige Antwort.", "kurze"),
        (
            "Mit einem kleinen aber scharfen Messer schnitt er das Brot.",
            "kleinen",
        ),
        ("Ein kurzer aber heftiger Kampf.", "kurzer"),
        (
            "Sie fand ein verlassenes aber sauberes Zimmer.",
            "verlassenes",
        ),
        ("Er wohnte in seinem alten aber gemütlichen Haus.", "alten"),
        ("Kaufte er ein altes aber schönes Haus?", "altes"),
        // the group opens the clause, has a subject beside it, or cannot be split
        ("Und die alte aber stabile Kiste hielt.", "alte"),
        ("Er öffnete die alte aber stabile Kiste.", "alte"),
        ("Mir gefällt das kleine aber feine Haus.", "kleine"),
        ("Dann folgte eine kurze aber heftige Debatte.", "kurze"),
        (
            "„Das war ein kurzer aber heftiger Kampf“, sagte Herr Muster.",
            "kurzer",
        ),
    ] {
        assert_comma(KOMMA_0043, text, Certainty::Certain, anchor, "attributpaar");
    }
}

/// Green before: „aber“ inside a clause, behind a comma, or behind an adjective whose noun is left out („die anderen aber“).
#[test]
fn f12_aber_inside_a_clause_stays_silent() {
    assert_none(
        KOMMA_0043,
        &[
            "Das Bier war danach aber warm.",
            "Er ist sonst aber nett.",
            "Er ist eigentlich aber nett.",
            "Das finde ich aber schön.",
            "Heute war der Weg aber schön.",
            "Er blieb daheim, weil er heute aber müde war.",
            "Sie wohnte in einer engen aber hellen Kammer.",
            "Das war ein anderes aber Haus.",
            "Der Wirt war sonst immer laut, heute war er aber still.",
            "Der alte Turm stand noch, oben war er jedoch leer.",
            "Er sprach leise aber bestimmt.",
            "Die Suppe war dünn aber heiß.",
            "Er kaufte das kleine, aber feine Haus.",
            "Der Kleine aber lachte.",
            "Das alte Haus aber stand leer.",
            "Herr Muster kam spät, hatte dann aber noch Zeit.",
            "Das Haus war alt, die Fenster waren aber neu.",
            "Er wollte gehen, blieb aber doch sitzen.",
            "Sie hatte dann aber keine Lust mehr.",
            "Das stimmt so aber nicht.",
            "Er hat nun aber wirklich genug gearbeitet.",
            "Das Buch war gut, der Film aber schlecht.",
            "Die Suppe war heiß, schmeckte aber fade.",
            "Der Hund war klein, bellte aber laut.",
            "Das Zimmer war klein, dafür aber hell.",
            "Viel Zeit hatte er nicht, wohl aber Geduld.",
            "Die Arbeit war schwer, wurde aber gut bezahlt.",
            "Das Wetter war schön, kalt war es aber trotzdem.",
            "Er war zwar müde, aber zufrieden.",
            "Er war müde, aber zufrieden.",
            "Draußen war es kalt, drinnen aber warm.",
            "Früher war er dick, heute aber schlank.",
            "Das Haus ist alt, innen aber modern.",
            "Reich war er nicht, glücklich aber schon.",
            "Leicht war es nicht, möglich aber durchaus.",
            "Du bist heute aber früh dran.",
            "Er ist schnell, sie ist aber schneller.",
            "Der Vater war streng, die Mutter aber sanft.",
            "Er blieb trotzdem aber freundlich.",
            "Sie sprach leise, deutlich aber dennoch.",
            "Der Tag war lang, schön aber auch.",
            "Billig war das Auto nicht, zuverlässig aber sehr.",
            "Er lief schnell, nicht aber weit.",
            "Sie war jung, jedoch erfahren.",
            "Die Idee war gut, die Umsetzung jedoch schlecht.",
            "Er wollte helfen, konnte jedoch nicht.",
            "Sie rief laut, er hörte sie jedoch nicht.",
            "Sie hatte keine Zeit, kam aber dennoch.",
            "Es regnete, wir gingen aber trotzdem hinaus.",
            "Er sagte nichts, dachte aber doch daran.",
            "Das war teuer, hat sich aber dennoch gelohnt.",
            "Sie war krank, arbeitete aber trotzdem weiter.",
            "Viel war es nicht, aber doch genug.",
            "Er wollte zwar kommen, hatte aber doch keine Zeit.",
            "Das ist aber doch seltsam.",
            "Er ist klein, aber dennoch stark.",
            "Das Zimmer war dunkel, jedoch nicht kalt.",
            "Er war alt und dennoch aber rüstig.",
            "Das ist grundsätzlich aber erlaubt.",
            "Die Straße ist kürzlich aber neu geworden.",
            "Das ist eigentlich aber verboten.",
            "Er antwortete höflich aber bestimmt.",
            "Sie ist jung jedoch erfahren.",
            "Er kam spät aber gern.",
            "Sie zahlt pünktlich aber ungern.",
            "Die langen aber ruhigen Tage vergingen.",
            "Er fand einen billigen jedoch guten Wein.",
            "Sie schrieb einen langen aber sehr klaren Brief.",
            "Der alte aber sagte nichts.",
            "Die Großen aber lachten nur.",
            "Den kleinen aber störte der Lärm nicht.",
            "Dem alten aber treue Freunde halfen.",
            "Am nächsten Tag aber kam er wieder.",
            "Einige waren alt, andere aber junge Leute.",
            "Er mochte die roten, sie aber grüne Äpfel.",
            "Manche lieben kalte, manche aber warme Farben.",
            "Die einen wollten kurze, die anderen aber lange Pausen.",
            "Früher gab es kleine, heute aber große Läden.",
            "Sie kaufte ein altes, aber schönes Haus.",
            "Die einen trinken Tee, die anderen aber starken Kaffee.",
            "Den armen gab er Brot, den reichen aber guten Wein.",
            "Den einen gab er Brot, den anderen aber guten Wein.",
            "Die alte trank Tee, die junge aber frische Milch.",
            "Die eine trank Tee, eine andere aber frische Milch.",
            "Die kleinen aber lieben Hunde.",
            "Die alten aber hassen neue Wege.",
            "Die kleine Katze blieb ruhig. Nun hatte die alte aber große Angst.",
            "Im Winter trug die ältere aber dicke Wolle.",
            "Sie mochte rote Kleider, die blauen aber trug sie nie.",
        ],
    );
}

// ---------------------------------------------------------------- OG-DE-KOMMA-0040: the unreal comparison

/// Red before: silent. „als“ and right behind it a finite subjunctive with a subject that agrees: a subordinate clause (RW 2024 § 73 E1).
#[test]
fn f12_subjunctive_clause_behind_als_needs_the_comma() {
    for (text, anchor) in [
        ("Der Wagen klang als hätte er ein Loch im Auspuff.", "klang"),
        ("Die Alte sah mich an als wäre ich verrückt.", "an"),
        ("Er redet als wüsste er alles.", "redet"),
        (
            "Sie ging an mir vorbei als kennte sie mich nicht.",
            "vorbei",
        ),
        ("Es roch als brenne irgendwo ein Feuer.", "roch"),
        ("Er tat als habe er nichts gehört.", "tat"),
        ("Der Hund bellte als käme ein Fremder.", "bellte"),
        ("Sie hielten sich fest als ginge die Welt unter.", "fest"),
        ("Das Haus sah aus als lebte dort niemand mehr.", "aus"),
        ("Wir fühlten uns als hätten wir gewonnen.", "uns"),
        ("Ihr benehmt euch als wärt ihr allein.", "euch"),
        (
            "Der Mann, der aussah als hätte er Fieber, setzte sich.",
            "aussah",
        ),
        ("Er wischte den Tisch ab als sei nichts gewesen.", "ab"),
        ("Es war als hielte die Zeit an.", "war"),
        ("Er tat so als wäre er krank.", "so"),
        ("Es war fast als hätte sie geweint.", "fast"),
        (
            "„Er sieht aus als hätte er Hunger“, sagte Herr Muster.",
            "aus",
        ),
        (
            "Sie lief schneller als wäre der Teufel hinter ihr her.",
            "schneller",
        ),
        ("Er tat als wäre es leicht zu schaffen.", "tat"),
        (
            "Sie tat als müsste sie den Brief noch einmal lesen und lachte.",
            "tat",
        ),
        (
            "Er sprach als hätte er nichts gesehen und nichts gehört.",
            "sprach",
        ),
        (
            "Sie sah ihn an als sähe sie ihn zum ersten Mal und schwieg.",
            "an",
        ),
        ("Die Kinder schrien als gäbe es kein Morgen.", "schrien"),
        ("Er verdient mehr als müsste er nicht sparen.", "mehr"),
        (
            "Er hielt sie für klüger als wären alle anderen dumm.",
            "klüger",
        ),
        ("Er gab sich als gäbe er nach.", "sich"),
        ("Sie stellte sich vor als habe sie ihn nie gesehen.", "vor"),
        (
            "Hochhäuser sehen aus als hätten Riesen Bauklötze gestapelt.",
            "aus",
        ),
        ("Er tat als wäre nichts geschehen.", "tat"),
        ("Es sah aus als würde es bald regnen.", "aus"),
        ("Sie lachte als hätte sie alles vergessen.", "lachte"),
        ("Er rannte als ginge es um sein Leben.", "rannte"),
        (
            "„Du tust ja als wüsstest du nichts“, sagte Herr Muster.",
            "ja",
        ),
        ("Er sah mich an als wäre ich ein Fremder.", "an"),
        (
            "Sie redete als hätte sie nie etwas anderes getan.",
            "redete",
        ),
        ("Das Kind schrie als ginge die Welt unter.", "schrie"),
        ("Er nickte als habe er alles verstanden.", "nickte"),
        ("Es war als stünde die Zeit still.", "war"),
        ("Mir war als hörte ich Schritte.", "war"),
        ("Sie lächelte als wüsste sie mehr.", "lächelte"),
        ("Er behandelte ihn als wäre er Luft.", "ihn"),
        (
            "„Du schaust als hättest du ein Gespenst gesehen“, sagte Herr Muster.",
            "schaust",
        ),
        ("Sie benahm sich als wäre das Haus ihr eigenes.", "sich"),
        ("„Er tut als hätte er Fieber“, flüsterte sie.", "tut"),
        ("Er schwieg als hätte man ihn nie gefragt.", "schwieg"),
        ("Das Pferd scheute als stünde dort ein Wolf.", "scheute"),
        ("Er hob den Arm als wollte er zuschlagen.", "Arm"),
        ("Ihr tut als wüsstet ihr von nichts.", "tut"),
        ("Wir taten als sei alles in Ordnung.", "taten"),
    ] {
        assert_comma(
            KOMMA_0040,
            text,
            Certainty::Likely,
            anchor,
            "als-subjunctive",
        );
    }
}

/// Red before: silent in speech and behind „so“.
#[test]
fn f12_als_ob_in_speech_and_behind_so() {
    for (text, anchor) in [
        ("Sie tat so als ob sie nichts wüsste.", "so"),
        (
            "„Tu nicht so als ob du mich nicht kennst“, sagte sie.",
            "so",
        ),
        ("„Es klingt als wenn es regnet“, sagte sie.", "klingt"),
        ("Sie tat so als ob sie schliefe.", "so"),
    ] {
        assert_comma(KOMMA_0040, text, Certainty::Likely, anchor, "als-ob");
    }
}

/// The places the rule found before, with one finding each.
#[test]
fn f12_als_ob_findings_stay() {
    for (text, anchor) in [
        ("Er tat als ob er schliefe.", "tat"),
        (
            "Der Alte lachte als ob er den Witz verstanden hätte.",
            "lachte",
        ),
        ("Er sah so blass aus als ob er krank wäre.", "aus"),
        ("Es klang als wenn jemand weinte.", "klang"),
        ("Er sah aus wie wenn er krank wäre.", "aus"),
        ("Er benahm sich als ob nichts gewesen wäre.", "sich"),
        ("Sie zitterte als wenn sie fröre.", "zitterte"),
        ("Sie redete mit ihm als ob er taub wäre.", "ihm"),
        ("Es roch wie wenn jemand Laub verbrannte.", "roch"),
    ] {
        assert_comma(KOMMA_0040, text, Certainty::Likely, anchor, "als-ob");
    }
}

/// Green before: „als“ in front of a participle, an adjective, an infinitive or a noun group is the particle of a comparison.
#[test]
fn f12_als_before_a_participle_or_adjective_stays_silent() {
    assert_none(
        KOMMA_0040,
        &[
            "Er kam schneller als gedacht.",
            "Das Essen war besser als erwartet.",
            "Sie kaufte mehr als nötig.",
            "Er tat nichts als schlafen.",
            "Das ist alles andere als bequem.",
            "Sie arbeitet als Lehrerin.",
            "Er war früher da als sonst.",
            "Sowohl er als auch sie schwiegen.",
            "Sie kam als Erste ins Ziel und lachte.",
            "Er ist jünger als seine Frau.",
            "Das war schlimmer als befürchtet.",
            "Er hat länger als geplant gearbeitet.",
            "Man nahm ihn als Geisel.",
            "Das gilt als sicher.",
            "Er blieb länger als er wollte.",
            "Besser als reden ist schweigen.",
            // a named limit: „gehörte“ is an adjective form as well
            "Er fuhr als gehörte ihm die Straße.",
            "Sie war alles andere als begeistert.",
            "Es war heller als am Tag zuvor.",
            "Niemand als er hätte das gewusst.",
            "Kein anderer als sie wäre gekommen.",
            "Lieber heute als morgen käme er zurück.",
            "Er wollte nichts weiter als leben.",
            "Wer anders als Herr Muster könnte das wissen?",
            "Der Vater sprach leiser als gewohnt.",
            "Das Kleid passte besser als gedacht und saß gut.",
            "Es ging so schnell als möglich.",
            "Er sah aus wie ein Bär.",
            "Sie gilt als kluge Frau.",
            "Er ist größer als gedacht.",
            "Das dauerte länger als geplant.",
            "Sie kam früher als erwartet nach Hause.",
            "Er galt als verschollen.",
            "Nichts als Ärger hatte er davon.",
            "Er wollte mehr als nur Geld.",
            "Er war kaum eingeschlafen, als es klopfte.",
            "Sowohl er als auch sie kamen.",
            "Er tat nichts anderes als schlafen.",
            "Sie hatte keine andere Wahl als zu gehen.",
            "Das ist besser als nichts.",
            "Er lief schneller als sonst.",
            "Das war mehr als reichte.",
            "Er gab mehr als hatte.",
            "Sie wusste mehr als sagte.",
            "Er war klüger als gedacht und älter als vermutet.",
            "Sie blieb länger als üblich.",
            "Er sang lauter als alle anderen und lachte dabei.",
            "Sie wollte mehr als reden.",
            "Er kam eher als Bittsteller denn als Gast.",
            "Nichts wäre schöner als ein freier Tag.",
        ],
    );
}

/// Green before: the clause opens the sentence, stands behind a coordinator, or has its comma one word earlier.
#[test]
fn f12_unreal_comparison_in_front_or_behind_a_mark_stays_silent() {
    assert_none(
        KOMMA_0040,
        &[
            "Und als hätte er es geahnt, blieb er im Bett.",
            "Das klang, als ob jemand riefe.",
            "Als käme er vom Mond, sah er sich um.",
            "Hochhäuser sehen aus, als hätten Riesen Bauklötze gestapelt.",
            "Es sah aus, als würde es bald regnen.",
            "Doch als wäre das nicht genug, fiel auch der Strom aus.",
            "Er lächelte, fast als hätte er es geahnt.",
            "Er lief, so als ob es um sein Leben ginge.",
            "Er tat, als habe er nichts gehört.",
            "Als sei nichts geschehen, aß er weiter.",
            "Fast als hätte er es geahnt, blieb er im Bett.",
            "Er nickte, als verstünde er alles.",
            "Er tat, als wäre nichts geschehen.",
            "Sie tat so, als ob sie schliefe.",
            "Als hätte er es geahnt, blieb er zu Hause.",
            "Als wäre das nicht genug, begann es zu regnen.",
            "Sie sah aus, als wäre sie krank.",
            "Als wäre nichts geschehen, setzte er sich.",
            "Er kann nicht so tun als ob.",
            "Aber als wäre das noch zu wenig, regnete es.",
            "Er zögerte, ganz als hätte er Angst.",
            "Das ist mehr, als ich hätte sagen dürfen.",
            "Er sagte „ja“, als hätte er verstanden.",
            "Er wirkte wie ein Mann, der viel gesehen hat.",
            "Er wäre lieber Maler als Lehrer geworden.",
        ],
    );
}

// ---------------------------------------------------------------- the case a place asks for: OG-DE-KONGRUENZ-0001, -0002, OG-DE-KASUS-0003, -0009, -0012

/// Red before: the finding marked the adjective and offered the form for the determiner as written („alter“ in „Er sah ein alten Mann.“).
/// Adjective and noun agree in another case, so the determiner can be the wrong word; the governor of the place orders the values.
#[test]
fn f12_determiner_is_repaired_by_the_governor() {
    for (text, marked, values) in [
        (
            "Er sah ein alten Mann.",
            "ein alten Mann",
            &["einen alten Mann", "einem alten Mann", "ein alter Mann"],
        ),
        (
            "Sie kaufte ein roten Apfel.",
            "ein roten Apfel",
            &["einen roten Apfel", "einem roten Apfel", "ein roter Apfel"],
        ),
        (
            "Er hat ein alten Dackel.",
            "ein alten Dackel",
            &[
                "einen alten Dackel",
                "einem alten Dackel",
                "ein alter Dackel",
            ],
        ),
        (
            "Sie nahm ein kleinen Koffer mit.",
            "ein kleinen Koffer",
            &[
                "einen kleinen Koffer",
                "einem kleinen Koffer",
                "ein kleiner Koffer",
            ],
        ),
        (
            "Er trinkt kein guten Wein.",
            "kein guten Wein",
            &["keinen guten Wein", "keinem guten Wein", "kein guter Wein"],
        ),
        (
            "Er half mein alten Freund.",
            "mein alten Freund",
            &[
                "meinem alten Freund",
                "meinen alten Freund",
                "mein alter Freund",
            ],
        ),
        (
            "Er half das kleinen Kind.",
            "das kleinen Kind",
            &["dem kleinen Kind", "das kleine Kind"],
        ),
        (
            "Sie begegnete die alten Frau.",
            "die alten Frau",
            &["der alten Frau", "die alte Frau"],
        ),
        (
            "Er gab das kleinen Kind einen Apfel.",
            "das kleinen Kind",
            &["dem kleinen Kind", "das kleine Kind"],
        ),
        (
            "Sie wohnt in ein kleinen Haus.",
            "ein kleinen Haus",
            &["einem kleinen Haus", "ein kleines Haus"],
        ),
        (
            "Er kam mit ein alten Koffer.",
            "ein alten Koffer",
            &["einem alten Koffer"],
        ),
        (
            "Sie sprach mit das kleinen Kind.",
            "das kleinen Kind",
            &["dem kleinen Kind"],
        ),
        (
            "Er ging durch ein dunklen Wald.",
            "ein dunklen Wald",
            &["einen dunklen Wald"],
        ),
        (
            "Sie tat es für ein guten Freund.",
            "ein guten Freund",
            &["einen guten Freund"],
        ),
        (
            "Er saß neben ein fremden Mann.",
            "ein fremden Mann",
            &["einem fremden Mann", "einen fremden Mann"],
        ),
        (
            "Ein alten Mann kam herein.",
            "Ein alten Mann",
            &["Ein alter Mann", "Einen alten Mann", "Einem alten Mann"],
        ),
        (
            "Dort steht ein alten Haus.",
            "ein alten Haus",
            &["ein altes Haus", "einem alten Haus"],
        ),
        (
            "Ihn besuchte ein alten Freund.",
            "ein alten Freund",
            &[
                "ein alter Freund",
                "einen alten Freund",
                "einem alten Freund",
            ],
        ),
        (
            "Das kleinen Kind schlief.",
            "Das kleinen Kind",
            &["Das kleine Kind", "Dem kleinen Kind"],
        ),
        (
            "Sie sah das kleinen Kind.",
            "das kleinen Kind",
            &["das kleine Kind", "dem kleinen Kind"],
        ),
        (
            "Sie gab ein alten Freund ein Buch.",
            "ein alten Freund",
            &[
                "einem alten Freund",
                "einen alten Freund",
                "ein alter Freund",
            ],
        ),
        (
            "Sie zeigte ein fremden Mann den Weg.",
            "ein fremden Mann",
            &[
                "einem fremden Mann",
                "einen fremden Mann",
                "ein fremder Mann",
            ],
        ),
        (
            "Er schickte ein alten Freund zum Bäcker.",
            "ein alten Freund",
            &[
                "einen alten Freund",
                "einem alten Freund",
                "ein alter Freund",
            ],
        ),
        (
            "Er wartete ein ganzen Tag.",
            "ein ganzen Tag",
            &["einen ganzen Tag", "ein ganzes Tag", "einem ganzen Tag"],
        ),
        (
            "Er half ein ganzen Tag im Stall.",
            "ein ganzen Tag",
            &["einen ganzen Tag", "ein ganzes Tag", "einem ganzen Tag"],
        ),
        (
            "Sie trug ein schweren Korb ins Haus.",
            "ein schweren Korb",
            &[
                "einen schweren Korb",
                "einem schweren Korb",
                "ein schwerer Korb",
            ],
        ),
        (
            "Der Wirt gab ein fremden Gast den Schlüssel.",
            "ein fremden Gast",
            &[
                "einem fremden Gast",
                "einen fremden Gast",
                "ein fremder Gast",
            ],
        ),
        (
            "Am Tor stand ein alten Wächter.",
            "ein alten Wächter",
            &[
                "ein alter Wächter",
                "einen alten Wächter",
                "einem alten Wächter",
            ],
        ),
        (
            "Im Hof bellte ein großen Hund.",
            "ein großen Hund",
            &["ein großer Hund", "einen großen Hund", "einem großen Hund"],
        ),
        (
            "Er war mit sein alten Freund unterwegs.",
            "sein alten Freund",
            &["seinem alten Freund"],
        ),
        (
            "Sie sprach über ein alten Streit.",
            "ein alten Streit",
            &["einen alten Streit", "einem alten Streit"],
        ),
        (
            "Sie lief in ein dunklen Wald.",
            "ein dunklen Wald",
            &["einen dunklen Wald", "einem dunklen Wald"],
        ),
        (
            "Das ist ein alten Mann nicht zuzumuten.",
            "ein alten Mann",
            &["einen alten Mann", "einem alten Mann", "ein alter Mann"],
        ),
        (
            "Er half ein alten Mann.",
            "ein alten Mann",
            &["einem alten Mann", "einen alten Mann", "ein alter Mann"],
        ),
        (
            "Er folgte ein kleinen Kind.",
            "ein kleinen Kind",
            &["einem kleinen Kind", "ein kleines Kind"],
        ),
        (
            "Sie gab ein alten Freund das Buch.",
            "ein alten Freund",
            &[
                "einem alten Freund",
                "einen alten Freund",
                "ein alter Freund",
            ],
        ),
        (
            "Sie vertraute ein fremden Mann.",
            "ein fremden Mann",
            &[
                "einem fremden Mann",
                "einen fremden Mann",
                "ein fremder Mann",
            ],
        ),
        (
            "Mit ein alten Freund ging er spazieren.",
            "ein alten Freund",
            &["einem alten Freund"],
        ),
        // two verbs, a name in front, a degree word, two adjectives, speech
        (
            "Er will ein alten Mann helfen.",
            "ein alten Mann",
            &["einem alten Mann", "einen alten Mann", "ein alter Mann"],
        ),
        (
            "Zwergenrath half ein alten Mann.",
            "ein alten Mann",
            &["einem alten Mann", "einen alten Mann", "ein alter Mann"],
        ),
        (
            "Wir sprachen mit ein sehr alten Mann.",
            "ein sehr alten Mann",
            &["einem sehr alten Mann"],
        ),
        (
            "Er sah ein kleinen alten Mann.",
            "ein kleinen alten Mann",
            &[
                "einen kleinen alten Mann",
                "einem kleinen alten Mann",
                "ein kleiner alter Mann",
            ],
        ),
        (
            "„Er hat ein alten Dackel“, sagte Herr Muster.",
            "ein alten Dackel",
            &[
                "einen alten Dackel",
                "einem alten Dackel",
                "ein alter Dackel",
            ],
        ),
        (
            "In der Nacht stand ein alten Mann vor der Tür.",
            "ein alten Mann",
            &["ein alter Mann", "einen alten Mann", "einem alten Mann"],
        ),
        (
            "Ohne ein guten Grund blieb er fort.",
            "ein guten Grund",
            &["einen guten Grund"],
        ),
    ] as [(&str, &str, &[&str]); 45]
    {
        assert_list(KONGRUENZ_0002, text, marked, values);
    }
    // one value can be applied as a whole, a list is to be read
    let one = product_findings("Er ging durch ein dunklen Wald.", KONGRUENZ_0002);
    assert_eq!(one[0].structure, "begleiter");
}

/// Red before: the list of OG-DE-KONGRUENZ-0001 held the case of the determiner as written only.
#[test]
fn f12_determiner_repairs_join_the_list_of_the_head() {
    for (text, marked, values) in [
        (
            "Er half ein alten Frau.",
            "ein alten Frau",
            &["einer alten Frau", "eine alte Frau"],
        ),
        (
            "Sie sah ein alten Frau.",
            "ein alten Frau",
            &["eine alte Frau", "einer alten Frau"],
        ),
        (
            "Der Knecht folgte sein alten Herrn.",
            "sein alten Herrn",
            &[
                "seinem alten Herrn",
                "seinen alten Herrn",
                "sein alter Herr",
                "sein alten Herren",
            ],
        ),
        (
            "Sie dankte ein netten Frau.",
            "ein netten Frau",
            &["einer netten Frau", "eine nette Frau"],
        ),
        (
            "Er schrieb ein guten Kollegen einen Brief.",
            "ein guten Kollegen",
            &[
                "einem guten Kollegen",
                "einen guten Kollegen",
                "ein guter Kollege",
            ],
        ),
        (
            "Er begegnete ein jungen Frau.",
            "ein jungen Frau",
            &["einer jungen Frau", "eine junge Frau"],
        ),
    ] as [(&str, &str, &[&str]); 6]
    {
        assert_list(KONGRUENZ_0001, text, marked, values);
    }
}

/// Green before: no determiner repair fits the place, so the finding is the one of before (the adjective, or the list of the rule).
#[test]
fn f12_adjective_repair_stays_where_only_the_adjective_is_wrong() {
    for (text, marked, values) in [
        ("Das ist ein alten Mann.", "alten", &["alter"]),
        ("Er ist ein guten Mensch.", "guten", &["guter"]),
        ("Er wurde ein guten Arzt.", "guten", &["guter"]),
        ("Das ist ein neue Auto.", "neue", &["neues"]),
        ("Die alte Männer lachten.", "alte", &["alten"]),
        ("Er half dem alte Mann.", "alte", &["alten"]),
        ("Er sah den alte Mann.", "alte", &["alten"]),
        // „die Hut“ is another noun: no repair into another gender
        ("Er trug ein neue Hut.", "neue", &["neuer"]),
    ] as [(&str, &str, &[&str]); 8]
    {
        assert_list(KONGRUENZ_0002, text, marked, values);
    }
    for (rule, text, marked, values) in [
        (
            KONGRUENZ_0001,
            "Sie kaufte ein rote Rose.",
            "ein rote Rose",
            &["eine rote Rose"],
        ),
        (
            KONGRUENZ_0001,
            "Er folgte ein fremder Frau.",
            "ein fremder Frau",
            &["eine fremde Frau"],
        ),
        (
            KONGRUENZ_0001,
            "Das alte Mann schlief.",
            "Das alte Mann",
            &["Der alte Mann", "Den alten Mann"],
        ),
        (
            KASUS_0009,
            "Er hängte das Bild an der Haken.",
            "der Haken",
            &["dem Haken", "den Haken", "die Haken", "das Haken"],
        ),
        (
            KASUS_0009,
            "Sie wohnte in der Turm.",
            "der Turm",
            &["dem Turm", "den Turm"],
        ),
        (
            KASUS_0009,
            "Sie wartete in der Garten.",
            "der Garten",
            &["dem Garten", "den Garten"],
        ),
    ] as [(&str, &str, &str, &[&str]); 6]
    {
        assert_list(rule, text, marked, values);
    }
}

/// Red before: the preposition rules had a card of their own on the determiner of the same group.
#[test]
fn f12_one_finding_for_preposition_and_agreement() {
    for text in [
        "Sie wohnt in ein kleinen Haus.",
        "Er kam mit ein alten Koffer.",
        "Sie sprach mit das kleinen Kind.",
        "Er saß neben ein fremden Mann.",
        "Er war mit sein alten Freund unterwegs.",
        "Mit ein alten Freund ging er spazieren.",
        "Er erzählte von sein alten Freund.",
    ] {
        assert_none(KASUS_0003, &[text]);
        assert_none(KASUS_0012, &[text]);
        assert_eq!(product_findings(text, KONGRUENZ_0002).len(), 1, "{text}");
    }
    // stays: without an agreement finding the preposition rules speak
    assert_one(
        KASUS_0003,
        "Er kam mit den Hund.",
        Kind::Error,
        Certainty::Certain,
        "dem Hund",
    );
    assert_eq!(
        product_findings("Er wohnt in die Stadt.", KASUS_0012).len(),
        1
    );
}

/// Red before: the dative stood first wherever the preposition allows both cases.
#[test]
fn f12_two_way_order_follows_the_verb() {
    for (rule, text, marked, values) in [
        (
            KASUS_0009,
            "Er setzte sich auf ein breiten Stein.",
            "ein breiten Stein",
            &["einen breiten Stein", "einem breiten Stein"],
        ),
        (
            KASUS_0009,
            "Sie trat in der Saal.",
            "der Saal",
            &["den Saal", "dem Saal"],
        ),
        (
            KASUS_0009,
            "Er stieg auf der Turm.",
            "der Turm",
            &["den Turm", "dem Turm"],
        ),
        (
            KASUS_0009,
            "Er sprang in der Fluss.",
            "der Fluss",
            &["den Fluss", "dem Fluss"],
        ),
        (
            KASUS_0009,
            "Er stellte die Vase auf der Tisch.",
            "der Tisch",
            &["den Tisch", "dem Tisch"],
        ),
        (
            KASUS_0009,
            "Sie ging in der Garten.",
            "der Garten",
            &["den Garten", "dem Garten"],
        ),
        (
            KASUS_0009,
            "Sie setzte sich auf der Stuhl.",
            "der Stuhl",
            &["den Stuhl", "dem Stuhl"],
        ),
        (
            KONGRUENZ_0001,
            "Er lief in die Wald.",
            "die Wald",
            &["den Wald", "die Wälder", "dem Wald"],
        ),
        (
            KONGRUENZ_0001,
            "Er legte das Buch in die Schrank.",
            "die Schrank",
            &["den Schrank", "die Schränke", "dem Schrank"],
        ),
        (
            KONGRUENZ_0001,
            "Sie fuhr in dem Stadt.",
            "dem Stadt",
            &["der Stadt", "die Stadt"],
        ),
    ] as [(&str, &str, &str, &[&str]); 10]
    {
        assert_list(rule, text, marked, values);
    }
}

/// Red before: the adjective behind „mehrere“ and „etliche“ had the weak form, and a comparative lost its degree.
#[test]
fn f12_quantity_words_and_degree_in_values() {
    for (text, first) in [
        ("Er kam ohne mehreren alten Büchern.", "mehrere alte Bücher"),
        (
            "Er kam ohne etlichen neuen Gesetzen.",
            "etliche neue Gesetze",
        ),
        (
            "Sie sorgte für mehreren alten Frauen.",
            "mehrere alte Frauen",
        ),
        ("Er kam aus ein kleineres Dorf.", "einem kleineren Dorf"),
        ("Er kam mit einen älteren Mann.", "einem älteren Mann"),
    ] {
        assert_one(KASUS_0003, text, Kind::Error, Certainty::Certain, first);
    }
    // stays
    assert_one(
        KASUS_0009,
        "Er saß in diesen dunklen Zimmer.",
        Kind::Error,
        Certainty::Certain,
        "diesem dunklen Zimmer",
    );
}
