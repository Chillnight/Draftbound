// F5c: further false alarms and gaps of the grammar kernel (guide F5c-FEHLALARME-KERN-REST.md, stage A, both releases).
// All sentences are synthetic; the only name is the placeholder „Herr Muster“.
// Every test asserts over all rules of the kernel in de-DE and de-AT (silent_support): a counter-case is silent as a whole,
// a reported sentence carries exactly the named rules. Kept false alarms carry an allow entry, named gaps an assert_gap.
use super::silent_support::{allow, assert_gap, assert_only, assert_silent, levels_of};
use crate::contract::{Certainty, Kind};
use crate::rules::RULES;

const AGREE_0001: &str = "DB-DE-AGREE-0001";
const KONGRUENZ_0029: &str = "OG-DE-KONGRUENZ-0029";
const KONGRUENZ_0038: &str = "OG-DE-KONGRUENZ-0038";
const KONGRUENZ_0039: &str = "OG-DE-KONGRUENZ-0039";
const ZEICHEN_0017: &str = "OG-DE-ZEICHEN-0017";
const ZEICHEN_0023: &str = "OG-DE-ZEICHEN-0023";

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// The level (kind, certainty) of the one finding the rule reports for the sentence in de-DE.
fn level(text: &str, rule: &str) -> (Kind, Certainty) {
    let levels = levels_of(text, rule);
    assert_eq!(levels.len(), 1, "{text}: {rule} {levels:?}");
    (levels[0].0, levels[0].1)
}

/// The sentence carries one subject-verb finding (DB-DE-AGREE-0001 or OG-DE-KONGRUENZ-0029) and nothing else; returns
/// the rule and the level of the finding.
fn agreement_finding(text: &str) -> (&'static str, Kind, Certainty) {
    let rule = if levels_of(text, AGREE_0001).is_empty() {
        KONGRUENZ_0029
    } else {
        AGREE_0001
    };
    assert_only(text, &[rule], &[]);
    let (kind, certainty) = level(text, rule);
    (rule, kind, certainty)
}

const CERTAIN: (Kind, Certainty) = (Kind::Error, Certainty::Certain);
const LIKELY: (Kind, Certainty) = (Kind::Error, Certainty::Likely);

#[test]
fn f5c_versions_of_the_changed_rules() {
    assert_eq!(version(ZEICHEN_0023), 3); // F14-K: content behind the mark
    assert_eq!(version(AGREE_0001), 5);
    assert_eq!(version(KONGRUENZ_0029), 4);
    assert_eq!(version(KONGRUENZ_0038), 2);
    assert_eq!(version(KONGRUENZ_0039), 2);
}

// ---- Section 1: OG-DE-ZEICHEN-0023, space before a mark in opening position ----

/// Red before: the space before „«“, „““ or „”“ in opening position (a word, a number or an opening mark directly behind
/// it) is the ordinary space between words; the rule has no finding there.
#[test]
fn f5c_space_before_an_opening_mark_is_no_space_inside_the_quotation() {
    for text in [
        "Er sagte: «Komm her», und ging.",
        "Er rief «Halt» und lief.",
        "Er sagte: “Komm her”, und ging.",
        "Er nannte es “Glück” und schwieg.",
        "Sie sagte: „Er rief “Halt” und lief.“",
        "Er rief ”Halt” und lief.",
        "Er sagte: “Komm her“, und ging.",
        "„Komm her“, sagte er.\n\nSie rief «Nein» und ging.",
        "Er sagte: “(Komm) her”, und ging.",
        "Sie rief “«Halt»” und lief.",
        "Er sagte “Komm”.",
        "Er zahlte “20 Euro” und ging.",
    ] {
        assert!(levels_of(text, ZEICHEN_0023).is_empty(), "{text}");
        assert_silent(text, &[]);
    }
}

/// Counter-cases: the space on the inner side of a mark stays a certain error.
#[test]
fn f5c_space_on_the_inner_side_stays_reported() {
    for text in [
        "Er sagte: „Komm her “, und ging.",
        "Er sagte: „ Komm her“, und ging.",
        "Er sagte: „Ich weiß nicht … “ Dann ging er.",
        "Er sagte: „Aber – “ Dann schwieg er.",
        "Er rief “Halt “ und lief.",
        "Er schrieb „Glück “.",
    ] {
        assert_only(text, &[ZEICHEN_0023], &[]);
        assert_eq!(level(text, ZEICHEN_0023), CERTAIN, "{text}");
    }
    // Both spaces of a quotation with a space on either side.
    assert_eq!(
        levels_of("Er sagte: „ Komm her “, und ging.", ZEICHEN_0023).len(),
        2
    );
    // A wrong closing form keeps its own finding next to the space.
    for text in [
        "Er sagte: „Komm her ”, und ging.",
        "Er sagte: »Komm her «, und ging.",
    ] {
        assert_only(text, &[ZEICHEN_0023, ZEICHEN_0017], &[]);
    }
    // A mark between two spaces keeps the verdict of the base (class D; the addition "pair state" is not built).
    assert_eq!(
        levels_of("Er rief “ Halt “ und lief.", ZEICHEN_0023).len(),
        2
    );
}

/// Counter-cases without a kernel finding stay silent.
#[test]
fn f5c_correct_quotations_stay_silent() {
    for text in [
        "Er sagte: „Komm her“, und ging.",
        "Er sagte: »Komm her«, und ging.",
        "Er rief »Halt« und lief.",
        "Das Wort „Glück“ gefiel ihm.",
        "«Komm her», sagte er.",
        "„Komm her“, sagte er. „Setz dich.“",
        "„Komm her“, sagte er.\n\n«Nein», sagte sie.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Named price: the wrong space before „»“ in a pair «…» is not reported by this rule (as on the base); the finding of the
/// base stood at the space before the opening mark, which is correct.
#[test]
fn f5c_space_before_the_closing_mark_of_a_french_pair_is_a_named_gap() {
    let text = "Er sagte: «Komm her », und ging.";
    assert!(levels_of(text, ZEICHEN_0023).is_empty());
    assert_only(text, &[ZEICHEN_0017], &[]);
}

// ---- Section 2 (a): a masculine group behind „ein“ opens a subject group (DB-DE-AGREE-0001 version 5) ----

/// Red before: the object stands first, the subject behind the verb is a masculine group with „ein“.
#[test]
fn f5c_masculine_group_behind_ein_is_a_subject() {
    for text in [
        "Die Kosten hat ein Freund bezahlt.",
        "Die Schulden wird ein Freund bezahlen.",
        "Die Kosten kann ein Freund bezahlen.",
        "Die Kosten trägt ein Freund.",
        "Die Türen öffnete ein Diener.",
        "Die Pferde führte ein Knecht.",
        "Die Kinder holt ein Nachbar ab.",
        "Die Kosten hat ein alter Freund bezahlt.",
        "Die Kosten hat gestern ein Freund bezahlt.",
        "Die Kinder wird ein Freund abholen.",
        "Die Kosten hat ein Freund.",
    ] {
        assert_silent(text, &[]);
    }
    // Silent on the base with the same structure (other determiners).
    for text in [
        "Die Kosten hat der Freund bezahlt.",
        "Die Kosten hat eine Freundin bezahlt.",
        "Die Kosten hat mein Freund bezahlt.",
        "Die Kosten hat kein Freund bezahlt.",
        "Die Kosten hat jeder Gast bezahlt.",
        "Die Kosten hat dieser Mann bezahlt.",
        "Die Kinder wird eine Freundin abholen.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Decision 1 of the release of stage A: a neuter group behind „ein“ can be an accusative and keeps the verdict of the base
/// (kept false alarms, OFFENE-FEHLALARME.md); so the real error with a neuter object stays reported.
#[test]
fn f5c_neuter_group_behind_ein_keeps_the_verdict_of_the_base() {
    for text in [
        "Die Kinder weckte ein Geräusch.",
        "Die Kinder hat ein Lied geweckt.",
    ] {
        assert_silent(
            text,
            &[allow(
                AGREE_0001,
                "entwurf",
                "a neuter group behind „ein“ can be the subject or an accusative object; gender limit of decision 1",
            )],
        );
    }
    assert_eq!(
        agreement_finding("Die Kinder hat ein Lied gesungen."),
        (AGREE_0001, Kind::Error, Certainty::Certain)
    );
}

/// The question of the lead: these sentences are silent on the base for another reason than „ein“. The verb form has a
/// reading as a participle („begrüßte“, „bedeckte“ are also forms of „begrüßt“, „bedeckt“), so it is not clearly finite
/// (rules/clause.rs, clearly_finite) and DB-DE-AGREE-0001 stops at the verb. Verdicts after the build:
#[test]
fn f5c_verb_forms_with_a_participle_reading_stay_silent() {
    for text in [
        "Die Gäste begrüßte ein Diener.",
        "Die Gäste begrüßte ein Mädchen.",
        "Die Hügel bedeckte ein Meer aus Nebel.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of (a): no subject behind the verb, or an object in the dative or accusative.
#[test]
fn f5c_object_groups_behind_the_verb_stay_reported() {
    for text in [
        "Die Kinder hat geschlafen.",
        "Die Kinder hat lange geschlafen.",
        "Die Schulden wird steigen.",
        "Die Kosten hat einem Freund geschadet.",
        "Die Kosten hat einen Freund ruiniert.",
        "Die Kinder hat einen Hund.",
        "Die Kinder hat einem Hund geholfen.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (AGREE_0001, Kind::Error, Certainty::Certain),
            "{text}"
        );
    }
}

// ---- Section 2 (b): singular copula behind a plural first group, narrow frame (OG-DE-KONGRUENZ-0029 version 4) ----

/// Red before (silent on the base): one further nominative group behind the singular copula; a likely error (decision 2).
#[test]
fn f5c_singular_copula_with_one_further_group_is_a_likely_error() {
    for text in [
        "Die Nachbarn war eine Hilfe.",
        "Die Fehler bleibt eine Gefahr.",
        "Die Kinder ist die Zukunft.",
        "Die Kosten war der Grund.",
        "Die Kinder wurde eine Last.",
        "Die Daten ist eine Hilfe.",
        "Die Nachbarn war keine Hilfe.",
        "Die Kinder ist eine Freude.",
        "Die Nachbarn war eine Hilfe gewesen.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (KONGRUENZ_0029, Kind::Error, Certainty::Likely),
            "{text}"
        );
    }
    // The attribute rule and the coordination rule ask the same check (versions 2).
    assert_only(
        "Die Ergebnisse der Studie ist eine Hilfe.",
        &[KONGRUENZ_0038],
        &[],
    );
    assert_eq!(
        level("Die Ergebnisse der Studie ist eine Hilfe.", KONGRUENZ_0038),
        LIKELY
    );
    assert_only(
        "Die Kinder des Lehrers war eine Freude.",
        &[KONGRUENZ_0038],
        &[],
    );
    assert_only(
        "Der Koch und der Kellner ist eine Hilfe.",
        &[KONGRUENZ_0039],
        &[],
    );
    assert_eq!(
        levels_of("Der Koch und der Kellner ist eine Hilfe.", KONGRUENZ_0039)[0].0,
        Kind::Hint
    );
}

/// What the base reports keeps its rule and its level; „ein Freund“ is a subject group since (a), so that sentence moves
/// from certain to likely (stage A, plan 1).
#[test]
fn f5c_singular_copula_findings_of_the_base_keep_their_level() {
    for text in [
        "Die Eltern war ein Vorbild.",
        "Die Schulden bleibt ein Problem.",
        "Die Kinder wird ein Problem.",
        "Die Nachbarn war nett.",
        "Die Kosten ist hoch.",
        "Die Räuber ist ein Drama.",
        "Die Alpen ist ein Gebirge.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (AGREE_0001, Kind::Error, Certainty::Certain),
            "{text}"
        );
    }
    assert_eq!(
        agreement_finding("Die Kinder wird ein Freund."),
        (KONGRUENZ_0029, Kind::Error, Certainty::Likely)
    );
    assert_eq!(
        agreement_finding("Die Männer ist Lehrer."),
        (KONGRUENZ_0029, Kind::Error, Certainty::Certain)
    );
}

/// Limits of release C1 and decision 2: a pronoun of its own, a time or measure group in front, more than one further
/// group, a predicative adjective behind the group, a name, an unknown word, no determiner in front: silent.
#[test]
fn f5c_singular_copula_outside_the_narrow_frame_stays_silent() {
    for text in [
        // a nominative pronoun of its own stands in the clause
        "Die Sorgen war er los.",
        "Die Schulden ist er endlich los.",
        "Die Kinder war sie bald los.",
        "Die Kinder wurde er nicht mehr los.",
        "Die Fragen war sie gewohnt.",
        "Die Schmerzen war er gewohnt.",
        "Die Leute war er leid.",
        "Die Vorwürfe war er müde.",
        "Die Mühen war es wert.",
        "Die Kosten war ihm das wert.",
        "Die Antworten ist er schuldig geblieben.",
        "Die Ferien war er bei den Großeltern.",
        // a time or measure group in front
        "Die letzten Wochen war sie krank.",
        "Die ersten Tage blieb er stumm.",
        "Die meisten Abende war er allein.",
        "Die meisten Nächte war er unterwegs.",
        "Die letzten Tage war er kaum zu Hause.",
        "Die Wochen danach war sie wie verwandelt.",
        "Die Nächte war es kalt.",
        "Die Tage wurde es heller.",
        "Zwei Jahre war er fort.",
        "Drei Tage blieb er im Bett.",
        "Zwei Jahre war sie seine Schülerin.",
        "Die drei Tage war er ein anderer Mensch.",
        "Die ganzen Jahre war er ihr Freund.",
        "Drei Wochen ist eine lange Zeit.",
        "Fünf Jahre ist eine lange Zeit.",
        "Zwei Stunden war eine Ewigkeit.",
        "Die zwei Stunden war eine Qual.",
        // more than one further group
        "Die letzten Monate war das Haus eine Baustelle.",
        "Die ersten Jahre war das ein Problem.",
        "Die Schulden war die Familie endlich los.",
        // a predicative adjective behind the group
        "Die Kinder war eine Lehrerin egal.",
        "Die Kinder bleibt eine Freundin treu.",
        // names and titles in plural form, unknown words
        "Die Drei Eichen war ein Gasthaus.",
        "Die Drei Eichen war eine Schenke.",
        "Die Sieben Schwestern ist eine Felsgruppe.",
        "„Die Räuber“ ist ein Drama.",
        "Die Zwillinge ist ein Sternbild.",
        "Die Niederlande ist ein Königreich.",
        // not a copula clause
        "Die Kinder wird eine Lehrerin unterrichten.",
        "Die Kinder hat die Mutter abgeholt.",
        "Die Kosten muss der Staat tragen.",
        // no mismatch
        "Die Nachbarin war eine Hilfe.",
        "Die Nachbarn waren eine Hilfe.",
    ] {
        assert_silent(text, &[]);
    }
    // Named price of release C1: the time group in front hides the real error.
    assert_gap(
        "Die Jahre war eine Qual.",
        &[],
        "entwurf",
        "singular copula behind a plural time group; the time group can be an adverbial accusative",
    );
}

// ---- Section 2 (c): insertion before the predicative group ----

/// Red before: the plural predicative group stands behind an insertion that two commas or two dashes bound.
#[test]
fn f5c_predicative_group_behind_an_insertion_agrees() {
    for text in [
        "Die Folge waren, wie erwartet, lange Staus.",
        "Der Grund waren, so sagte er, hohe Kosten.",
        "Das Ergebnis waren, wie befürchtet, leere Kassen.",
        "Der Grund waren, kurz gesagt, Schulden.",
        "Der Grund waren, wie gesagt, die Schulden.",
        "Die Folge waren – wie erwartet – lange Staus.",
        "Die Folge waren damals, wie erwartet, lange Staus.",
        "Die Folge waren (wie erwartet) lange Staus.",
    ] {
        assert_silent(text, &[]);
    }
    // Named price of the guide: the group behind the insertion is read as a subject of its own.
    assert_gap(
        "Der Lehrer waren, wie erwartet, krank und die Schüler gesund.",
        &[],
        "entwurf",
        "plural copula behind a singular subject; the plural group behind the insertion is read as a subject of its own",
    );
}

/// Counter-cases of (c): the insertion itself is not searched, and a part that is no insertion is not read.
#[test]
fn f5c_insertion_without_a_predicative_group_stays_reported() {
    for text in [
        "Der Grund waren, wie erwartet, klar.",
        "Die Katze waren, wie erwartet, im Garten.",
        "Der Lehrer waren, wie die Schüler wussten, krank.",
        "Der Grund waren, wie die Kosten zeigten, klar.",
        "Der Lehrer waren, sagten die Schüler, krank.",
        "Der Lehrer waren – wie die Schüler wussten – krank.",
        "Der Lehrer waren krank, die Schüler auch.",
        "Der Lehrer waren krank, die Schüler gesund.",
    ] {
        let (_, kind, certainty) = agreement_finding(text);
        assert_eq!((kind, certainty), CERTAIN, "{text}");
    }
}

// ---- Section 2 (d), (e): bare nouns and time measures behind the plural copula ----

/// Red before: a bare predicative noun before an adverb, and a time measure that is no measure of a predicative.
#[test]
fn f5c_bare_predicative_nouns_and_time_groups_agree() {
    for text in [
        "Der Grund waren Schulden damals.",
        "Die Folge waren Verletzte überall.",
        "Der Grund waren Fehler überall.",
        "Das Ergebnis waren Tote überall.",
        "Die Folge waren Tränen danach.",
        "Der Preis waren Schulden heute.",
        "Die Strafe waren Stunden im Keller.",
        "Die Strafe waren drei Stunden im Keller.",
        "Die Strafe waren drei Stunden.",
        // silent on the base with the same structure
        "Die Folge waren Staus überall.",
        "Die Lösung waren Maschinen damals.",
        "Der Preis waren Jahre im Gefängnis.",
        "Die Strafe waren zwei Jahre in Haft.",
        "Die Folge waren Monate ohne Arbeit.",
        "Der Grund waren Schulden.",
        "Die Folge waren lange Staus.",
        "Der Grund waren damals Schulden.",
        "Der Rest wurden Soldaten.",
        "Die Folge waren Jahre der Not.",
        "Die Folge waren Wochen der Angst.",
        "Die Strafe waren drei Tage Arrest.",
        "Die Folge, ein Stau, waren lange Wartezeiten.",
        "Schuld waren die Kinder allein.",
        "Das Problem waren die Kinder allein.",
        "Das Ergebnis waren zwei Verletzte.",
        "Der Grund waren zwei Fehler gleichzeitig.",
        "Der Grund waren mehrere Fehler zugleich.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Named prices of (e) (guide, open decision 3; the last two named by F5c): a time group that does not stand directly before a
/// predicative adjective or participle counts as a predicative group, so the plural copula behind a singular subject is silent.
#[test]
fn f5c_time_groups_as_predicatives_are_named_gaps() {
    for text in [
        "Der Mann waren drei Stunden im Keller.",
        "Der Mann waren Stunden im Keller.",
        "Der Hund waren Stunden im Garten.",
        "Der Mann waren zwei Jahre in Wien.",
        "Der Mann waren drei Stunden.",
        "Das Kind waren Stunden allein.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "plural copula behind a singular subject; the time group is read as a predicative (duration and predicative differ in meaning only)",
        );
    }
}

/// Red before (silent on the base): a bare noun that measures the predicative behind it is no subject candidate of the
/// broad guard in a plural copula clause; the error at the verb is reported.
#[test]
fn f5c_measure_nouns_before_a_predicative_are_no_subjects() {
    for text in [
        "Der Weg waren Meilen lang.",
        "Das Ziel waren Tage entfernt.",
        "Der Hof waren Schritte entfernt.",
        "Der Fluss waren Schritte breit.",
        "Der Lehrer waren Tage krank.",
        "Der Lehrer waren Wochen krank.",
        "Der Lehrer waren zwei Wochen krank.",
        // reported on the base and after
        "Der Turm waren Meter hoch.",
        "Die Katze waren Kilometer entfernt.",
        "Der Baum waren Meter höher.",
        "Das Seil waren Zentimeter zu kurz.",
        "Der Grund sind klar.",
        "Der Grund waren hoher Kosten.",
    ] {
        let (_, kind, certainty) = agreement_finding(text);
        assert_eq!((kind, certainty), CERTAIN, "{text}");
    }
}

/// Kept false alarms and named gaps of section 2 (guide, price list; OFFENE-FEHLALARME.md).
#[test]
fn f5c_named_prices_and_gaps_of_section_2() {
    assert_silent(
        "Der Grund waren Schulden früher.",
        &[allow(
            KONGRUENZ_0029,
            "entwurf",
            "the comparative behind the bare predicative noun is read as a predicative adjective (measure reading)",
        )],
    );
    for text in [
        "Die Kosten hat Vater bezahlt.",
        "Die Briefe hat Mutter geschrieben.",
    ] {
        assert_silent(
            text,
            &[allow(
                KONGRUENZ_0029,
                "entwurf",
                "a kinship noun without a determiner as the subject; only meaning separates it from an object",
            )],
        );
    }
    for (text, reason) in [
        ("Der Turm waren zwei Meter hoch.", "measure group with a numeral before the predicative; no class of measure nouns"),
        ("Die Katze waren viele Kilometer entfernt.", "measure group with a quantity word before the predicative"),
        ("Der Ort waren Schritte dahinter.", "bare measure noun before a pure adverb reads as a predicative"),
        ("Das Dorf waren Kilometer weg.", "bare measure noun before a pure adverb reads as a predicative (F5c (d))"),
        ("Die Mauer waren Ellen dick.", "the measure noun has a reading as a first name, and a name is a subject candidate of the broad guard"),
        ("Die Kinder hat die Mütter abgeholt.", "both groups plural and the verb singular; F5c does not sharpen this"),
    ] {
        assert_gap(text, &[], "entwurf", reason);
    }
}

// ---- Section 2, C2: a quantity subject led by a numeral ----

/// Red before: the predicative steers the verb (grammis /1626); a quantity word or a singular group with a determiner or a
/// quantity word in front.
#[test]
fn f5c_quantity_subject_with_a_quantity_predicative_is_silent() {
    for text in [
        "Hundert Euro ist viel Geld.",
        "Zehn Euro ist zu wenig.",
        "Drei Meilen ist ein weiter Weg.",
        "Zehn Euro ist genug.",
        "Zwei Liter ist zu viel.",
        "Zwei Männer ist zu wenig.",
        "Fünf Kinder ist viel Arbeit.",
        // silent on the base
        "Hundert Euro ist eine stolze Summe.",
        "Zehn Pfund Fisch ist mir zu viel.",
        "Drei Kilo ist eine Menge.",
        "Hundert Leute ist eine Menge.",
        "Zwei Stunden ist zu lang.",
        "Zwei Kinder ist eine Freude.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Decision 3: a bare singular noun as the predicative is a likely error (the form does not separate „Hundert Euro ist
/// Wucher.“ from „Zwei Männer ist Lehrer.“); an adjective or a prepositional group keeps the certain error.
#[test]
fn f5c_quantity_subject_with_another_predicative() {
    for text in ["Hundert Euro ist Wucher.", "Zwei Männer ist Lehrer."] {
        assert_eq!(
            agreement_finding(text),
            (KONGRUENZ_0029, Kind::Error, Certainty::Likely),
            "{text}"
        );
    }
    for text in [
        "Zwei Kinder ist krank.",
        "Zwei Kinder war krank.",
        "Drei Hunde ist im Garten.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (KONGRUENZ_0029, Kind::Error, Certainty::Certain),
            "{text}"
        );
    }
}

// ---- Section 3: weak masculines as attested data (OG-DE-KONGRUENZ-0005 version 3, -0001 version 7, -0006 version 3) ----

const KONGRUENZ_0001: &str = "OG-DE-KONGRUENZ-0001";
const KONGRUENZ_0005: &str = "OG-DE-KONGRUENZ-0005";
const KONGRUENZ_0006: &str = "OG-DE-KONGRUENZ-0006";
const KONGRUENZ_0017: &str = "OG-DE-KONGRUENZ-0017";

#[test]
fn f5c_versions_of_the_weak_masculine_rules() {
    assert_eq!(version(KONGRUENZ_0005), 3);
    assert_eq!(version(KONGRUENZ_0001), 8); // F12: the determiner joins the list
    assert_eq!(version(KONGRUENZ_0006), 4); // F12: the degree of the adjective in the list
}

/// The sentence carries exactly the finding of OG-DE-KONGRUENZ-0005, error/certain, with the given suggestion.
fn weak_form(text: &str, suggestion: &str) {
    assert_only(text, &[KONGRUENZ_0005], &[]);
    let levels = levels_of(text, KONGRUENZ_0005);
    assert_eq!(levels.len(), 1, "{text}: {levels:?}");
    assert_eq!((levels[0].0, levels[0].1), CERTAIN, "{text}");
    assert_eq!(levels[0].2, suggestion, "{text}");
}

/// Red before (1): an attested strong singular form is a variant behind a dative or accusative determiner.
#[test]
fn f5c_attested_strong_singular_is_a_variant() {
    for text in [
        "Er half dem Nachbar.",
        "Er sah den Nachbar.",
        "Er half einem Nachbar.",
        "Er suchte den Magnet.",
        "Er sah einen Magnet.",
        "Er fütterte den Spatz.",
        "Er half seinem Nachbar.",
    ] {
        assert_silent(text, &[]);
    }
    // Behind a genitive determiner both declensions need an ending.
    weak_form("Das Haus des Nachbar war leer.", "Nachbarn");
    weak_form("Das Gewicht des Magnet war groß.", "Magneten");
}

/// Red before (2): „Herr“ is an entry; KONGRUENZ-0005 suggests „Herrn“ and no form on -en is suggested any more.
#[test]
fn f5c_herr_is_a_weak_masculine_with_herrn() {
    for text in [
        "Er grüßte den Herr freundlich.",
        "Er dankte dem Herr.",
        "Das ist das Haus des Herr.",
        "Sie dankte diesem Herr.",
        "Er rief den Hund, den Herr und die Katze.",
        "Er rief den Hund, den Herr und ging.",
        // C4: behind a possessive (release of stage A, decision 4)
        "Er diente seinem Herr.",
        "Er diente seinem Herr und König.",
    ] {
        weak_form(text, "Herrn");
        assert!(levels_of(text, KONGRUENZ_0001).is_empty(), "{text}");
        assert!(levels_of(text, KONGRUENZ_0006).is_empty(), "{text}");
    }
    // The title before a name stays with OG-DE-KONGRUENZ-0017.
    for text in ["Er sprach mit Herr Muster.", "Sie half dem Herr Muster."] {
        assert_only(text, &[KONGRUENZ_0017], &[]);
        assert_eq!(levels_of(text, KONGRUENZ_0017)[0].2, "Herrn", "{text}");
    }
}

/// Red before (3): the relative reading needs a subject in the number of the final verb.
#[test]
fn f5c_relative_reading_needs_the_number_of_the_final_verb() {
    for text in [
        "Er hatte einen Wunsch, den Präsident sehen.",
        "Das ist der Film, den Präsident sehen wollten.",
    ] {
        weak_form(text, "Präsidenten");
    }
    for text in [
        "Das war der Hund, den Präsident und Minister sehen.",
        "Das war der Hund, den Präsident sehen wollte.",
        "Das ist der Mann, den Präsident Muster empfing.",
        "Es war ein Winter, den Mensch und Tier fürchteten.",
        "Das ist der Kunde, den Kollege Muster empfahl.",
        "Das ist der Mann, den Herr Muster gestern traf.",
    ] {
        assert_silent(text, &[]);
    }
    // Named price of the guide: singular and plural of „Herr“ differ, so the number test gives no finding there.
    assert_gap(
        "Das ist der Hund, den Herr füttern.",
        &[],
        "entwurf",
        "weak noun without its ending (Herrn) or a plural subject (Herren); the two readings need different forms",
    );
}

/// Decision 4 (C4): the determiner by its tags; KONGRUENZ-0006 steps back.
#[test]
fn f5c_determiner_class_by_tags() {
    weak_form("Er half seinem Student.", "Studenten");
    weak_form("Er sah keinen Student.", "Studenten");
    weak_form("Er sah unseren Präsident.", "Präsidenten");
    for text in [
        "Sein Herr Vater kam zu spät.",
        "Er schrieb seinem Herrn Vater.",
        // the title „Herr“ before a capitalised word belongs to OG-DE-KONGRUENZ-0017 (verdict of the base)
        "Er schrieb seinem Herr Vater.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of the guide: still error/certain, or still without a finding of the kernel.
#[test]
fn f5c_weak_masculine_counter_cases() {
    for (text, suggestion) in [
        ("Er half dem Student.", "Studenten"),
        ("Er sah den Präsident.", "Präsidenten"),
        ("Er dankte dem Kollege.", "Kollegen"),
        ("Er fürchtete den Bär.", "Bären"),
        ("Er half dem Mensch.", "Menschen"),
        ("Er sah den Held.", "Helden"),
        ("Das Haus des Student war leer.", "Studenten"),
        ("Er rief den Hund, den Student und ging.", "Studenten"),
        ("Er rief den Hund, den Student und die Katze.", "Studenten"),
        ("Er dankte dem Präsident Muster.", "Präsidenten"),
    ] {
        weak_form(text, suggestion);
    }
    for text in [
        "Er half dem Nachbarn.",
        "Er suchte den Magneten.",
        "Er fütterte den Spatzen.",
        "Das Haus des Nachbars war leer.",
        "Er grüßte den Herrn freundlich.",
        "Er dankte dem Herrn.",
        "Er sprach mit den Herren.",
        "Er rief den Hund, den Herrn und ging.",
        // „Dämon“ declines strongly and has left the data
        "Er half dem Dämon.",
        "Die Macht des Dämons wuchs.",
        // „Bauer“ has a neuter reading (the cage), so no masculine case is certain (as on the base)
        "Er half dem Bauer.",
    ] {
        assert_silent(text, &[]);
    }
}

// ---- Section 4: OG-DE-KOMMA-0006, quotation as a constituent (version 3) ----

const KOMMA_0006: &str = "OG-DE-KOMMA-0006";
const HINT: (Kind, Certainty) = (Kind::Hint, Certainty::Likely);

#[test]
fn f5c_version_of_the_quotation_comma() {
    assert_eq!(version(KOMMA_0006), 5); // F13: full verbs outside the list, ellipsis and dash; F14-K: the seven voice verbs
}

/// Red before (error/certain): the saying is negated, so no speech event is reported and no comma stands.
#[test]
fn f5c_negated_saying_takes_no_comma() {
    for text in [
        "„Danke“ sagt hier niemand.",
        "„Danke“ sagt keiner mehr.",
        "„Danke“ sagt kein Mensch mehr.",
        "„Nein“ sagte keiner.",
        "„Halt“ rief niemand.",
        "„Halt“ rief kein einziger.",
        "„Komm“ sagte keiner der Männer.",
        "„Nein“ sagte niemand außer ihm.",
        "„Danke“ sagte sie nie.",
        "„Nein“ sagte sie nie.",
        "„Nein“ sagte er niemals.",
        "„Nein“ sagen wir nie.",
        "„Nein“ sagte sie nicht.",
        "„Danke“ sagt er nicht mehr.",
        "„Guten Tag“ sagt man hier nicht.",
        "„Nein“ sagte kein Mensch.",
        "„Danke“ sagt hier keiner.",
        "„Halt“ rief keiner von ihnen.",
        "„Nein“ sagte man nie.",
        "„Nein“ sagte sie nicht mehr.",
        "„Nein“ sagte sie nicht, sondern nickte.",
        "„Nein“ sagte niemand, der dabei war.",
        "„Nein“ sagte sie doch nie.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Red before (error/certain): the generic „man“ in the present tense is a hint (G41); decision 5 of the release of stage A.
#[test]
fn f5c_generic_man_in_the_present_tense_is_a_hint() {
    for text in [
        "„Danke“ sagt man hier selten.",
        "„Nein“ sagt man dort selten.",
        "„Servus“ sagt man in Wien.",
        "„Danke“ sagt man.",
        "„Hilfe“ ruft man nur im Notfall.",
        "„Bitte“ sagt man, wenn man etwas will.",
        "„Ich“, sagt man „komme gleich.“",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(level(text, KOMMA_0006), HINT, "{text}");
    }
}

/// Decision 5: in the preterite „man“ keeps the error of the base (named price: „„Danke“ sagte man früher öfter.“).
#[test]
fn f5c_generic_man_in_the_preterite_stays_an_error() {
    for text in [
        "„Danke“ sagte man früher öfter.",
        "„Komm her“ sagte man ihm.",
        "„Halt“ rief man von oben.",
        "„Der König kommt“ rief man.",
        "„Halt!“ rief man.",
        "„Wer da?“ fragte man von drinnen.",
        "„Ich“, sagte man „komme gleich.“",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(level(text, KOMMA_0006), CERTAIN, "{text}");
    }
}

/// Counter-cases: a speech event; „nicht“ before a further word; a negation behind a coordinator; „als“ behind the
/// negating word (release C3); words of the tag class `negation` outside the named class.
#[test]
fn f5c_speech_events_keep_the_comma() {
    for text in [
        "„Komm her“ sagte sie.",
        "„Nein“ sagte sie leise.",
        "„Nein“ sagten wir.",
        "„Das ist mein Sohn“ sagte er nicht ohne Stolz.",
        "„Nein“ sagte er nicht unfreundlich.",
        "„Nein“ sagte sie und kam nie wieder.",
        "„Halt“ riefen zwei Männer.",
        "„Halt“ rief zwei Mal der Wächter.",
        "„Halt!“ rief sie.",
        "„Halt“ rief kein Geringerer als der König.",
        "„Halt“ rief niemand anderes als der König.",
        "„Halt“ rief kein anderer als der König.",
        "„Nein“ sagte keiner lauter als er.",
        "„Niemand kommt“ sagte er.",
        "„Nein“ sagte er nicht nur einmal.",
        "„Nein“ sagte sie nirgends.",
        "„Nein“ sagte weder er noch sie.",
        "„Nein“ sagte nicht einer.",
        "„Nein“ sagte sie nicht mehr so oft.",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(level(text, KOMMA_0006), CERTAIN, "{text}");
    }
    for text in [
        "„Danke“ sagen kostet nichts.",
        "„Ja“ sagt sich leicht.",
        "„Das“ sagt alles.",
        "„Später“ hieß bei ihm nie.",
        "„Nein“ sagte ihm nichts.",
        "„Nein“ sagte nichts über ihn.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Open false alarms of the guide: only meaning (frequency, a statement about everyone) separates mention and speech.
#[test]
fn f5c_quotation_comma_open_false_alarms() {
    for text in [
        "„Nein“ sagt er selten.",
        "„Danke“ sagen wir hier selten.",
        "„Danke“ sagt bei uns jeder.",
    ] {
        assert_silent(
            text,
            &[allow(
                KOMMA_0006,
                "entwurf",
                "a mentioned quotation with a subject of its own; only meaning tells it from a speech event",
            )],
        );
    }
}

// ---- Section 5: OG-DE-GROSS-0012, numeral inside an attribute (version 3) ----

const GROSS_0012: &str = "OG-DE-GROSS-0012";

#[test]
fn f5c_version_of_the_numeral_rule() {
    assert_eq!(version(GROSS_0012), 3);
}

/// Red before: the numeral belongs to an attribute of the noun behind it; the rule has no finding (the error of most of these
/// sentences is the separated spelling, which other checks name).
#[test]
fn f5c_numeral_inside_an_attribute_stays_lower_case() {
    for text in [
        "Das war eine drei tägige Reise.",
        "Nach einer zwei stündigen Fahrt kamen sie an.",
        "Er machte eine vier wöchige Pause.",
        "Er machte eine zwei wöchige Reise.",
        "Nach einer drei monatigen Pause kam er zurück.",
        "Das war eine zwei jährige Arbeit.",
        "Er sah eine zehn köpfige Gruppe.",
    ] {
        assert!(levels_of(text, GROSS_0012).is_empty(), "{text}");
    }
    assert_silent("Das war eine drei bis vier Tage lange Reise.", &[]);
    for text in [
        "Er hatte eine vier Meter lange Leiter.",
        "Er hatte eine drei Meter hohe Mauer.",
        "Das war eine dreitägige Reise.",
        "Er las zwei wichtige Bücher.",
        "Die drei kamen spät.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases: a numeral that names a digit stays a certain error.
#[test]
fn f5c_numeral_as_a_noun_stays_reported() {
    for text in [
        "Er würfelte eine drei.",
        "Er würfelte eine drei und lachte.",
        "Er würfelte eine drei und eine Sechs.",
        "Er würfelte eine drei, dann eine Sechs.",
        "Sie schrieb eine drei in Mathe.",
        "Sie schrieb eine drei statt einer Eins.",
        "Sie zog eine sieben aus dem Stapel.",
        "Sie schrieb eine zwei plus.",
        "Sie hat lauter einsen im Zeugnis.",
        "Sie bekam eine zwei minus.",
        "Er würfelte eine drei oder vier.",
        "Sie schrieb eine drei bis vier.",
        "Sie würfelte eine sechs, er eine Eins.",
    ] {
        let levels = levels_of(text, GROSS_0012);
        assert!(!levels.is_empty(), "{text}");
        assert_eq!((levels[0].0, levels[0].1), CERTAIN, "{text}");
    }
}

// ---- Section 6: OG-DE-KONTEXT-0010, level behind a neuter pronoun (version 2) ----

const KONTEXT_0010: &str = "OG-DE-KONTEXT-0010";

#[test]
fn f5c_version_of_the_tod_rule() {
    assert_eq!(version(KONTEXT_0010), 2);
}

/// Red before (error/certain): behind a neuter pronoun (by its tags) „Tod“ can be a predicative; a likely error.
#[test]
fn f5c_tod_behind_a_neuter_pronoun_is_likely() {
    for text in [
        "Das ist Tod.",
        "Es war Tod.",
        "Dies ist Tod.",
        "Dieses ist Tod.",
        "Das war Tod.",
        "Es blieb Tod.",
        "Alles ist Tod.",
        "Das alles ist Tod.",
    ] {
        assert_only(text, &[KONTEXT_0010], &[]);
        assert_eq!(level(text, KONTEXT_0010), LIKELY, "{text}");
    }
}

/// Counter-cases: a pronoun for a person keeps the certain error; correct sentences stay silent.
#[test]
fn f5c_tod_counter_cases() {
    for text in [
        "Er ist Tod.",
        "Er war Tod.",
        "Sie ist Tod.",
        "Ich bin Tod.",
        "Du bist Tod.",
        "Wir sind Tod.",
        "Sie waren Tod.",
        "Jener ist Tod.",
        "Sie fürchtete den tot.",
    ] {
        assert_only(text, &[KONTEXT_0010], &[]);
        assert_eq!(level(text, KONTEXT_0010), CERTAIN, "{text}");
    }
    for text in [
        "Er ist tot.",
        "Er ist der Tod.",
        "Das war Tod und Verderben.",
        "Das Urteil lautete Tod.",
        "Die Strafe war Tod durch den Strang.",
        "Das ist Mord.",
        "Der Tod kam schnell.",
        "Man ist Tod.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Red before (OG-DE-KASUS-0009 with the suggestion „diesem Herren“): behind a preposition with a demonstrative or possessive
/// determiner OG-DE-KONGRUENZ-0005 reports the noun since the determiner is read by its tags (C4); KASUS-0009 steps back there by
/// the precedence of the consistency check (version 4), so there is one finding with „Herrn“.
#[test]
fn f5c_weak_masculine_behind_a_preposition_and_a_demonstrative() {
    for text in ["Er sprach mit diesem Herr.", "Er sprach mit seinem Herr."] {
        weak_form(text, "Herrn");
    }
    weak_form("Er sprach mit seinem Student.", "Studenten");
    assert_eq!(version("OG-DE-KASUS-0009"), 5); // F12: the verb orders the cases
}

/// Red before (suggestion „den alten Herren“): where an adjective stands between, OG-DE-KONGRUENZ-0005 (which reads the determiner
/// directly before the noun) is silent and KONGRUENZ-0006 or KASUS-0009 report the group; the plural form of „Herr“ is no suggestion
/// for the oblique singular, although the dictionary also reads „Herren“ as a singular.
#[test]
fn f5c_herr_behind_an_adjective_gets_herrn() {
    for (text, rule, suggestion) in [
        (
            "Er grüßte den alten Herr.",
            KONGRUENZ_0006,
            "den alten Herrn",
        ),
        (
            "Er sprach mit dem alten Herr.",
            "OG-DE-KASUS-0009",
            "dem alten Herrn",
        ),
    ] {
        assert_only(text, &[rule], &[]);
        let levels = levels_of(text, rule);
        assert_eq!(levels.len(), 1, "{text}: {levels:?}");
        assert_eq!(levels[0].2, suggestion, "{text}");
    }
}

/// Red before: two rules whose verdict section 3 changes without a change of their own code, so they get a new version as well
/// (guide, point 4). OG-DE-KASUS-0061 steps back wherever OG-DE-KONGRUENZ-0005 reports the same place (precedence of RK24-REST);
/// since the determiner is read by its tags (C4) that holds behind a possessive too. OG-DE-KASUS-0036 stays behind the finding
/// of KONGRUENZ-0005 on the noun of its group (R1-5, test `f5c_r1_case_rule_stays_behind_the_weak_masculine_finding`); on the
/// base it reported its determiner next to that finding.
#[test]
fn f5c_rules_whose_verdict_section_3_changes() {
    for (text, suggestion) in [
        ("Er dankte meinem Kollege.", "Kollegen"),
        ("Er sah meinen Kollege.", "Kollegen"),
    ] {
        assert_only(text, &[KONGRUENZ_0005], &[]);
        assert_eq!(
            levels_of(text, KONGRUENZ_0005),
            vec![(CERTAIN.0, CERTAIN.1, suggestion.to_string())],
            "{text}"
        );
    }
    assert_eq!(version(KASUS_0036), 4); // F11, F12: „es“ as the object of a giving
    assert_eq!(version("OG-DE-KASUS-0061"), 2);
}

// ---- Rework R1 (NACHARBEIT-F5c-R1.md): six items; the versions of the first delivery stay ----

const KASUS_0036: &str = "OG-DE-KASUS-0036";

/// R1-1, red before (`determiner_reading`, kongruenz/flex.rs): „dessen“ is a prenominal genitive attribute (grammis
/// /systematische-grammatik/1640). It stands in its own case and does not show the case of the noun behind it, so a weak
/// masculine in its basic form behind it is no finding of OG-DE-KONGRUENZ-0005.
#[test]
fn f5c_r1_genitive_attribute_does_not_show_the_case_of_the_noun() {
    for text in [
        "Der Hund und dessen Herr gingen spazieren.",
        "Dessen Kollege kam erst am Abend.",
        "Dessen Neffe war Student in Graz.",
        "Der König und dessen Bote ritten durch das Tor.",
        "Dort stand der Wirt, und dessen Kunde lachte laut.",
        "Später wurde dessen Kollege Bürgermeister.",
        "Am Abend kam dessen Knabe mit dem Pferd.",
        "Sie fragte, ob dessen Kollege noch lebe.",
        "Nur dessen Prinz blieb im Schloss.",
        "Weder der Wirt noch dessen Kunde sagte ein Wort.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of R1-1: other attributes and determiners in the nominative stay silent; a determiner that agrees with its
/// noun stays in the class, also one whose pronoun readings carry no mark of their use in the dictionary („demselben“).
#[test]
fn f5c_r1_determiners_that_agree_stay_in_the_class() {
    for text in [
        "Deren Kollege kam später.",
        "Sein Kollege kam später.",
        "Ihr Kollege wartete draußen.",
        "Mein Herr und Gebieter schweigt.",
        "Kein Student kam zur Prüfung.",
        "Welch Narr glaubt das?",
        "Wessen Kollege war das?",
        "Herrn Musters Kollege kam später.",
        "Des Königs Bote ritt voraus.",
        "Der Mann, dessen Neffe Arzt war, lachte.",
    ] {
        assert_silent(text, &[]);
    }
    for (text, suggestion) in [
        ("Er half seinem Student.", "Studenten"),
        ("Sie fragte ihren Kollege.", "Kollegen"),
        ("Er diente seinem Herr und König.", "Herrn"),
        ("Sie folgte jenem Bote.", "Boten"),
        ("Er half demselben Kollege.", "Kollegen"),
        ("Sie dankte jedem Kollege einzeln.", "Kollegen"),
        ("Das Pferd unseres Bote lahmte.", "Boten"),
    ] {
        weak_form(text, suggestion);
    }
}

/// Named price of R1-1: behind a genitive attribute the context alone shows the case, so a weak masculine without its
/// ending in a dative or accusative place has the verdict of the base (silent).
#[test]
fn f5c_r1_weak_noun_behind_a_genitive_attribute_is_a_named_gap() {
    for text in [
        "Sie traf den Mann und dessen Neffe.",
        "Er half dessen Kollege.",
        "Mit dessen Bote sprach niemand.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "weak noun without its ending behind a genitive attribute; the attribute does not show the case of the noun",
        );
    }
}

/// R1-2, red before (`singular_copula_error`, copula.rs): the group behind the singular copula is the subject when something
/// else in the clause can be the predicate; the plural group in front is then an adverbial accusative of time (grammis
/// /systematische-grammatik/949: an accusative group of time is a supplement). The verdict of the base holds.
#[test]
fn f5c_r1_group_behind_the_copula_is_the_subject_next_to_a_predicate() {
    for text in [
        // the predicate behind the group: a prepositional group, an adverb, a predicative adjective, a genitive
        "Die Nächte war der Wächter allein auf dem Turm.",
        "Die Ferien war die Familie am Meer.",
        "Die Wochenenden war der Vater meistens auf der Jagd.",
        "Die Kinder war die Lehrerin von Herzen zugetan.",
        "Die Nächte war der Hund draußen.",
        "Die Wochenenden blieb der Vater daheim.",
        "Die Ferien war der Junge bei der Tante.",
        "Die Nächte war der Wächter unterwegs.",
        "Die Ferien war der Vater guter Laune.",
        // the predicate before the group
        "Die Wochenenden war auf dem Platz ein Markt.",
        "Die Abende war draußen ein Lärm.",
        "Dort ist die Sommer ein Fest.",
        "Dort ist die Wochenenden ein Markt.",
        "Im Dorf ist die Wochenenden ein Markt.",
        // the clause goes on behind an insertion
        "Die Ferien war die Familie, wie jedes Jahr, am Meer.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of R1-2: the further group closes the clause as the predicative, and before it stand only words that are no
/// predicate (a negation, a dative pronoun, an adverb of time); a likely error as built.
#[test]
fn f5c_r1_predicative_group_that_closes_the_clause_stays_a_likely_error() {
    for text in [
        "Die Nachbarn war eine Hilfe.",
        "Die Ferien war eine schöne Zeit.",
        "Meine Freunde ist der Grund.",
        "Die Fehler bleibt eine Gefahr.",
        "Die Briefe war ein Trost.",
        "Seine Worte war ein Segen.",
        "Diese Pläne bleibt ein Traum.",
        "Die Kinder war ihr ganzer Stolz.",
        "Die Nachbarn war nie eine Hilfe.",
        "Die Nachbarn war nicht die Lösung.",
        "Die Briefe war ihm ein Trost.",
        "Die Nachbarn war uns eine Hilfe.",
        "Die Nachbarn war immer eine Hilfe.",
        "Die Nachbarn war wieder eine Hilfe.",
        "Heute ist die Nachbarn eine Hilfe.",
        "Ist die Nachbarn eine Hilfe?",
        "Und die Fehler bleibt eine Gefahr.",
        "Die Nachbarn war eine Hilfe, als es brannte.",
        // The rest of the verb group behind the predicative, read by the lemma of „sein“ or „werden“. The first delivery
        // reported „gewesen“ only: the dictionary also reads „geworden“ as a predicative adjective.
        "Die Nachbarn war eine Hilfe gewesen.",
        "Die Nachbarn ist eine Hilfe geworden.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (KONGRUENZ_0029, Kind::Error, Certainty::Likely),
            "{text}"
        );
    }
    for text in [
        "Die Abende war das Haus voller Gäste.",
        // „bleiben“ is a full verb too: its participle behind the group is no rest of a copula group.
        "Die Wochenenden ist der Vater geblieben.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Named price of R1-2: a real error with a prepositional group, an adverb or a genitive group next to the predicative has
/// the verdict of the base (silent); the form does not separate it from the correct sentences of the test above.
#[test]
fn f5c_r1_singular_copula_next_to_a_possible_predicate_is_a_named_gap() {
    for text in [
        "Die Nachbarn war eine Hilfe für uns.",
        "Die Kinder war die Freude des Hauses.",
        "Die Nachbarn war wirklich eine Plage.",
        "Die Nachbarn war auch eine Hilfe.",
        "Die Nachbarn war eine Hilfe damals.",
        "Am Abend ist die Nachbarn eine Hilfe.",
        "Die Nachbarn ist eine Hilfe geblieben.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "singular copula behind a plural subject; another word of the clause could be the predicate",
        );
    }
}

/// R1-3, red before (`quantity_subject_answer`, copula.rs): a quantity word before another predicative is its degree word,
/// not the predicate; the real error keeps the certain finding of the base.
#[test]
fn f5c_r1_quantity_word_before_another_predicative_is_no_predicate() {
    for text in [
        "Zwei Kinder ist viel zu laut.",
        "Drei Brüder war viel älter als sie.",
        "Zwei Hunde ist wenig erfreulich.",
        "Zwei Schwestern war viel zu müde.",
        "Drei Männer ist viel stärker.",
        "Fünf Soldaten war viel zu jung für den Krieg.",
        "Zwei Brüder ist viel klüger als er.",
        "Zwei Hunde ist viel im Garten.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (KONGRUENZ_0029, Kind::Error, Certainty::Certain),
            "{text}"
        );
    }
}

/// Counter-cases of R1-3: the quantity word closes the clause (also behind „zu“, a dative pronoun, before the rest of the
/// verb group) or measures the noun behind it: silent as built.
#[test]
fn f5c_r1_quantity_word_as_the_predicate_stays_silent() {
    for text in [
        "Zehn Euro ist genug.",
        "Zwei Liter ist zu viel.",
        "Zehn Euro ist viel.",
        "Hundert Euro ist viel Geld.",
        "Zehn Euro ist zu wenig.",
        "Zwanzig Gulden ist viel.",
        "Zwei Brote ist genug.",
        "Fünf Taler ist wenig Geld.",
        "Zehn Euro ist mir zu viel.",
        "Zehn Euro ist viel gewesen.",
        "Hundert Euro ist viel, fand er.",
        "Zehn Euro ist viel, dachte er, und ging weiter.",
    ] {
        assert_silent(text, &[]);
    }
    // Named price: with a prepositional group behind it the quantity word can be the predicate („zu viel für ein Brot“) or
    // an adverb next to the predicate („viel im Garten“); the verdict of the base holds for both.
    for text in [
        "Zehn Euro ist zu viel für ein Brot.",
        "Drei Tage ist wenig für diese Arbeit.",
    ] {
        assert_silent(
            text,
            &[allow(
                KONGRUENZ_0029,
                "entwurf",
                "a quantity word as the predicate with a prepositional group behind it; false alarm of the base",
            )],
        );
    }
}

/// R1-4, red before (`negates_the_saying`, komma/rede.rs): a negating word behind a comparison particle belongs to the
/// standard of the comparison, and a negating subject before „so … wie“ is compared with the one who speaks. The clause
/// reports a speech event; the comma is missing as on the base.
#[test]
fn f5c_r1_negating_word_inside_a_comparison_does_not_negate_the_saying() {
    for text in [
        "„Hilfe!“ schrie sie so laut wie nie zuvor.",
        "„Hurra!“ riefen die Kinder wie nie zuvor.",
        "„Feuer!“ rief keiner so laut wie er.",
        "„Niemals!“ schrie sie wie nie zuvor in ihrem Leben.",
        "„Hinaus!“ rief er wie noch nie.",
        "„Zu den Waffen!“ rief niemand so laut wie der Hauptmann.",
        "„Ruhe!“ rief sie so streng wie niemals zuvor.",
        "„Lauft!“ schrie er so laut wie kein anderer.",
        "„Hilfe!“ rief sie so verzweifelt wie lange nicht mehr.",
        "„Mutter!“ rief das Kind lauter als nie.",
        "„Nein!“ rief kein Kind so laut wie der Kleine.",
        "„Hurra“ riefen die Kinder so laut wie nie.",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(level(text, KOMMA_0006), CERTAIN, "{text}");
    }
}

/// Counter-cases of R1-4: without a comparison, or with the negating adverb before it, the saying is negated: silent as built.
#[test]
fn f5c_r1_negated_saying_outside_a_comparison_stays_silent() {
    for text in [
        "„Nein“ sagte sie nie.",
        "„Nein“ sagte keiner.",
        "„Nein“ sagte zwei Tage lang niemand.",
        "„Danke“ sagte er nie wieder.",
        "„Nein“ sagte keiner wie erwartet.",
        "„Danke“ sagte sie nie so herzlich wie an jenem Tag.",
        "„Halt“ rief an jenem Abend keiner.",
    ] {
        assert_silent(text, &[]);
    }
    // Named price: „nicht“ at the end behind a closed comparison negates the saying; the form does not separate it from „so
    // laut wie lange nicht“, so the verdict of the base holds.
    assert_silent(
        "„Nein“ sagte sie wie immer nicht.",
        &[allow(
            KOMMA_0006,
            "entwurf",
            "a mentioned quotation with „nicht“ behind a comparison; false alarm of the base",
        )],
    );
}

/// R1-5, red before (`es_gibt` in p19a_ks2.rs with `reports_noun` of kongruenz/flex.rs): where OG-DE-KONGRUENZ-0005 reports
/// the noun of a group, OG-DE-KASUS-0036 does not report its determiner in another case; one finding with the weak form.
#[test]
fn f5c_r1_case_rule_stays_behind_the_weak_masculine_finding() {
    for (text, suggestion) in [
        ("Sie gab es dem Herr.", "Herrn"),
        ("Es gab dem Herr nichts.", "Herrn"),
        ("Er gab es seinem Herr.", "Herrn"),
        ("Der Diener gab es dem Herr.", "Herrn"),
        ("Gib es dem Herr!", "Herrn"),
        ("Sie gab es dem Student.", "Studenten"),
        ("Es gab dem Kollege nichts.", "Kollegen"),
        // Named price: in a real „es gibt“ the determiner is wrong as well; the base showed that finding next to the one
        // on the noun („keinen“), now the noun alone is reported.
        ("Dort gibt es keinem Held.", "Helden"),
        ("Es gibt dem Student hier nicht.", "Studenten"),
    ] {
        weak_form(text, suggestion);
    }
    // Without a finding on the noun the rule reports as on the base.
    for text in [
        "Es gibt der Hund im Garten.",
        "Es gibt keinem Grund zur Sorge.",
    ] {
        assert_only(text, &[KASUS_0036], &[]);
    }
    // „geben“ with „es“ as its object was a false alarm of the base (open list M1-7); silent since F11 (KASUS-0036 version 3).
    for text in ["Sie gab es dem Herrn.", "Er gab es dem Mann."] {
        assert_silent(text, &[]);
    }
}

/// R1-6, red before (`article_opens_subject`, rules/morph.rs): a masculine group with „ein“ behind a comparison particle is
/// the standard of the comparison, not the subject; the error of the base is reported again.
#[test]
fn f5c_r1_group_behind_a_comparison_particle_is_no_subject() {
    for text in [
        "Die Kinder spielte wie ein Wirbelwind.",
        "Die Kinder tobte wie ein Sturm.",
        "Die Pferde rannte wie ein Blitz davon.",
    ] {
        assert_eq!(
            agreement_finding(text),
            (AGREE_0001, Kind::Error, Certainty::Certain),
            "{text}"
        );
    }
    // The subject does not stand directly behind the particle: silent as built.
    for text in [
        "Die Pferde führte wie immer ein Knecht.",
        "Die Kosten trug wie stets ein Freund.",
        "Die Kosten trägt ein Freund.",
        "Die Kinder weckte wie ein Blitz der Donner.",
    ] {
        assert_silent(text, &[]);
    }
}
