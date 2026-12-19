// F5b: false alarms of the agreement, capitalisation and comma rules, and the conditions from the acceptance of F5a.
// All sentences are synthetic; the only name is the placeholder „Herr Muster“.
// Every test asserts over all rules of the kernel in de-DE and de-AT (silent_support): a counter-case is silent as a whole,
// a reported sentence carries exactly the named rules. Sentences marked "red before" failed on the base before the change.
use super::silent_support::{allow, assert_gap, assert_only, assert_silent, kinds_of};
use crate::contract::Kind;
use crate::rules::RULES;

const AGREE_0001: &str = "DB-DE-AGREE-0001";
const COMMA_0004: &str = "DB-DE-COMMA-0004";
const GROSS_0015: &str = "OG-DE-GROSS-0015";
const KASUS_0002: &str = "OG-DE-KASUS-0002";
const KASUS_0003: &str = "OG-DE-KASUS-0003";
const KOMMA_0001: &str = "OG-DE-KOMMA-0001";
const KOMMA_0003: &str = "OG-DE-KOMMA-0003";
const KOMMA_0006: &str = "OG-DE-KOMMA-0006";
const KOMMA_0069: &str = "OG-DE-KOMMA-0069";
const KOMMA_0092: &str = "OG-DE-KOMMA-0092";
const KOMMA_0094: &str = "OG-DE-KOMMA-0094";
const KONGRUENZ_0001: &str = "OG-DE-KONGRUENZ-0001";
const KONGRUENZ_0003: &str = "OG-DE-KONGRUENZ-0003";
const KONGRUENZ_0005: &str = "OG-DE-KONGRUENZ-0005";
const KONGRUENZ_0013: &str = "OG-DE-KONGRUENZ-0013";
const KONGRUENZ_0017: &str = "OG-DE-KONGRUENZ-0017";
const KONGRUENZ_0029: &str = "OG-DE-KONGRUENZ-0029";
const KONGRUENZ_0035: &str = "OG-DE-KONGRUENZ-0035";
const KONGRUENZ_0038: &str = "OG-DE-KONGRUENZ-0038";
const KONGRUENZ_0039: &str = "OG-DE-KONGRUENZ-0039";
const ORTHO_0025: &str = "OG-DE-ORTHO-0025";
const ZEICHEN_0017: &str = "OG-DE-ZEICHEN-0017";
const ZEICHEN_0049: &str = "OG-DE-ZEICHEN-0049";

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

// ---- Section 9: conditions from the acceptance of F5a ----

/// The comparison phrase of F5a changed a verdict of OG-DE-KASUS-0002 (an error on the base of F5a, silent since): the dative
/// phrase after „wie“ fits the dative pronoun of the clause. The rule carries version 2 for it.
#[test]
fn f5b_comparison_phrase_with_a_dative_antecedent_is_silent_for_the_accusative_verb() {
    assert_silent("Er sah wie einem Gespenst ihm ins Gesicht.", &[]);
    assert_eq!(version(KASUS_0002), 4); // F11, F12: replacement lists
                                        // Without an antecedent the phrase stays an error of the rule, and so does the plain dative object.
    assert_only("Er sah wie einem Gespenst.", &[KASUS_0002], &[]);
    assert_eq!(
        kinds_of("Er sah wie einem Gespenst.", KASUS_0002),
        vec![Kind::Error]
    );
    assert_only("Sie sah dem Hund.", &[KASUS_0002], &[]);
}

/// Real errors that are silent since F5a (detection gaps, listed in OFFENE-FEHLALARME.md).
#[test]
fn f5b_real_errors_silent_since_f5a_are_detection_gaps() {
    assert_gap(
        "Er hat sich über den Lärm und vom Regen geärgert.",
        &[],
        "entwurf",
        "wrong second preposition (über); the frame of the verb is already filled by the first group",
    );
    assert_gap(
        "Er interessierte sich auf die Art der Musik.",
        &[],
        "entwurf",
        "wrong preposition (für); the head belongs to the manner class, so the group counts as a manner adverbial",
    );
    assert_gap(
        "Er suchte wie ein Hund ein Knochen.",
        &[],
        "entwurf",
        "nominative instead of the accusative object behind a comparison phrase",
    );
}

// ---- Section 1 (D1): copula with a predicative noun group (DB-DE-AGREE-0001, OG-DE-KONGRUENZ-0029/-0038/-0039) ----

/// Red before: with a copula the plural group behind the verb can be the subject; the plural verb was a certain error.
#[test]
fn f5b_copula_with_a_plural_predicative_group_is_silent() {
    for text in [
        // Reported by DB-DE-AGREE-0001 before (adjective and noun without an article).
        "Der Grund waren hohe Kosten.",
        "Das Ergebnis sind lange Schlangen.",
        "Das Ergebnis waren sehr lange Wartezeiten.",
        "Die Folge waren leere Kassen.",
        // The group follows the complement of a preposition („vor allem“, „unter anderem“).
        "Der Grund waren vor allem hohe Kosten.",
        "Der Grund waren unter anderem Schulden.",
        // Reported by OG-DE-KONGRUENZ-0029 before (bare noun that is also a verb form).
        "Der Grund waren Schulden.",
        "Das Thema wurden steigende Mieten.",
    ] {
        assert_silent(text, &[]);
    }
    // F5c: DB-DE-AGREE-0001 version 5, OG-DE-KONGRUENZ-0029 version 4 (section 2).
    assert_eq!(version(AGREE_0001), 5);
    assert_eq!(version(KONGRUENZ_0029), 4);
}

/// The sentences of the class that were silent before stay silent (group with an article, numeral, either order).
#[test]
fn f5b_copula_sentences_that_were_silent_stay_silent() {
    for text in [
        "Sein Fehler waren die vielen Ausreden.",
        "Das Hauptproblem bleiben die Preise.",
        "Das Problem sind fehlende Daten.",
        "Der Auslöser waren zwei Unfälle.",
        "Hohe Kosten waren der Grund.",
        // F5c section 2 (b): „Die Kosten war der Grund.“ is a likely error of OG-DE-KONGRUENZ-0029 since F5c (fable_f5c_tests.rs).
        "Der Grund war hohe Kosten.",
    ] {
        assert_silent(text, &[]);
    }
}

/// No second nominative group in the number of the verb: the error stays. A genitive group, a group inside a
/// prepositional group and a time measure do not count; a full verb is no copula.
#[test]
fn f5b_copula_without_a_fitting_nominative_group_stays_reported() {
    for text in [
        "Der Grund sind klar.",
        "Das Ergebnis sind eindeutig.",
        "Die Kosten ist hoch.",
        "Die Frau sind müde.",
        "Der Lehrer waren krank.",
        // Genitive group: no nominative reading.
        "Der Grund waren hoher Kosten.",
        // The noun stands in a prepositional group.
        "Der Lehrer waren ohne Bücher krank.",
        "Die Frau wurden wegen hoher Schulden entlassen.",
        "Der Mann sind mit seinen Kindern zufrieden.",
        // Accusative of time.
        "Der Lehrer waren letzte Woche krank.",
        // The group has the other number.
        "Die Kinder ist seit Tagen krank.",
        // A full verb with an object is no copula.
        "Die Kinder spielt ein Lied.",
    ] {
        assert_only(text, &[AGREE_0001], &[]);
        assert_eq!(kinds_of(text, AGREE_0001), vec![Kind::Error], "{text}");
    }
    for text in [
        "Das Kind spielen im Hof.",
        "Der Hund bellen laut.",
        "Der Chef haben neue Pläne.",
    ] {
        assert_only(text, &[KONGRUENZ_0003], &[]);
    }
}

/// The same function serves the check with an attribute (OG-DE-KONGRUENZ-0038) and with a coordinated subject
/// (OG-DE-KONGRUENZ-0039). Both rules check a plural subject, so they only ever object to a singular verb, and the function
/// never answers for a singular verb (R1-3): both keep every verdict of the base and their version 1.
#[test]
fn f5b_copula_check_is_shared_by_the_attribute_and_coordination_rules() {
    assert_only("Die Kinder des Lehrers ist krank.", &[KONGRUENZ_0038], &[]);
    assert_only("Der Koch und der Kellner ist müde.", &[KONGRUENZ_0039], &[]);
    assert_eq!(
        kinds_of("Der Koch und der Kellner ist müde.", KONGRUENZ_0039),
        vec![Kind::Hint]
    );
    // Red on the first delivery of F5b (silent there): a singular nominative group behind the singular verb changes nothing.
    assert_only(
        "Der Koch und der Kellner ist ein Paar.",
        &[KONGRUENZ_0039],
        &[],
    );
    assert_only(
        "Die Ergebnisse der Studie ist ein Erfolg.",
        &[KONGRUENZ_0038],
        &[],
    );
    assert_only(
        "Die Ergebnisse der Studie ist heute Abend bekannt.",
        &[KONGRUENZ_0038],
        &[],
    );
    // In the plural direction neither rule reported on the base.
    for text in [
        "Das Ergebnis der Studie waren hohe Kosten.",
        "Der Grund der Krise waren Schulden.",
        "Der Koch oder der Kellner waren Gäste.",
    ] {
        assert_silent(text, &[]);
    }
    // F5c: both rules have version 2, because the narrow frame of the singular copula (section 2 (b)) reaches them.
    assert_eq!(version(KONGRUENZ_0039), 2);
    assert_eq!(version(KONGRUENZ_0038), 2);
}

/// R1-3, red on the first delivery of F5b (silent there): a singular copula with one plural nominative group is wrong
/// whichever group is the subject (grammis 1628), also where the singular group has no definite article. Reported as on the
/// base.
#[test]
fn f5b_r1_singular_copula_with_a_plural_group_stays_reported() {
    for text in [
        "Die Schulden bleibt ein Problem.",
        "Die Eltern war ein Vorbild.",
        "Die Kinder wird ein Problem.",
        "Die Gäste war ein Problem.",
        "Die Preise bleibt ein Rätsel.",
        "Die Kinder wurde ein Team.",
    ] {
        assert_only(text, &[AGREE_0001], &[]);
        assert_eq!(kinds_of(text, AGREE_0001), vec![Kind::Error], "{text}");
    }
    for text in [
        "Die Männer ist Lehrer.",
        "Die Nachbarn ist Zeuge.",
        // A singular noun used as an adverbial behind the singular verb.
        "Die Kinder ist heute Abend müde.",
        "Die Kinder war Montag krank.",
        "Die Wege wurde Schritt für Schritt breiter.",
        "Die Kinder war gestern Nachmittag im Garten.",
        "Die Hunde ist seit gestern Abend krank.",
        "Die Schüler war Dienstag nicht da.",
    ] {
        assert_only(text, &[KONGRUENZ_0029], &[]);
        assert_eq!(kinds_of(text, KONGRUENZ_0029), vec![Kind::Error], "{text}");
    }
    // The name behind the title is no second nominative group; the form of the title is an error of its own.
    assert_only(
        "Die Kinder ist bei Herr Muster.",
        &[KONGRUENZ_0029, KONGRUENZ_0017],
        &[],
    );
}

/// No copula sentences: the object stands first and the verb is an auxiliary. Both were false alarms of the base that the
/// first delivery of F5b closed for „werden“ by accident; F5c section 2 (a) closes them: a masculine group behind „ein“
/// opens a subject group (fable_f5c_tests.rs).
#[test]
fn f5b_r1_object_before_an_auxiliary_is_silent_since_f5c() {
    for text in [
        "Die Schulden wird ein Freund bezahlen.",
        "Die Kosten hat ein Freund bezahlt.",
    ] {
        assert_silent(text, &[]);
    }
}

/// R1-4, red on the first delivery of F5b (silent there): a noun used as an adverbial is no predicative. A bare noun
/// directly before an adjective, a participle or an adverb measures it; a bare noun behind a title noun inside a
/// prepositional group belongs to that group, also across „und“ or „oder“.
#[test]
fn f5b_r1_noun_as_an_adverbial_is_no_predicative_group() {
    for text in [
        "Die Katze waren Kilometer entfernt.",
        "Das Haus waren Meter hoch.",
        "Der Turm waren Meter höher.",
        "Das Dorf waren Kilometer weit weg.",
        "Das Seil waren Zentimeter dick.",
        "Das Brett waren Zentimeter zu kurz.",
        // F5c (d): a bare noun before a pure adverb is a predicative again („Das Dorf waren Kilometer weg.“ is a named gap).
        "Die Katze waren Kilometer gelaufen.",
        "Der Lehrer waren bei Herr und Frau Muster.",
        "Der Lehrer waren bei Frau Muster.",
        "Der Arzt waren mit Kollege Muster zufrieden.",
        "Der Gast waren von Herr oder Frau Muster eingeladen.",
    ] {
        assert_only(text, &[KONGRUENZ_0029], &[]);
        assert_eq!(kinds_of(text, KONGRUENZ_0029), vec![Kind::Error], "{text}");
    }
}

/// Hard counter-cases of R1-4: the plural group is the predicative and the sentence stays silent. A genitive attribute, a
/// comparison or the participle of the copula behind the group, an adverbial between verb and group, a group behind a
/// prepositional group with a noun in another case or number.
#[test]
fn f5b_r1_predicative_groups_next_to_other_nouns_stay_silent() {
    for text in [
        "Die Folge waren Jahre der Not.",
        "Das Problem sind wie immer die Kosten.",
        "Das Ziel bleiben die Berge.",
        "Das Ergebnis waren hohe Kosten.",
        "Sein Hobby sind Bücher.",
        "Der Rest wurden Soldaten.",
        "Der Rest wurden Soldaten wie er.",
        "Der Grund sind Schulden gewesen.",
        "Das Ergebnis waren Schulden, damals wie heute.",
        "Das Ergebnis waren am Ende leere Kassen.",
        "Der Auslöser waren wohl alte Fehler.",
        "Der Grund waren nach dem Krieg die Schulden.",
        "Der Grund waren nach Kriegsende Schulden.",
        "Das Problem waren Kosten und Zinsen.",
        "Der Grund waren Schulden bei der Bank.",
        "Der Grund waren Schulden geworden.",
        "Der Grund sind Schulden geblieben.",
        "Die Ursache waren wohl Fehler im Plan gewesen.",
    ] {
        assert_silent(text, &[]);
    }
    // The genitive group stays an error (condition of D1).
    assert_only("Der Grund waren hoher Kosten.", &[AGREE_0001], &[]);
    // Price of R1-4, closed by F5c (d): a bare noun before a pure adverb is a predicative, not a measure.
    assert_silent("Der Grund waren Schulden damals.", &[]);
}

/// Named gap of R1-4: a title noun with a determiner before the name. The name is read as a group of its own, as a real
/// predicative behind a prepositional group is („nach dem Krieg Schulden“); only meaning tells the two apart.
#[test]
fn f5b_r1_name_behind_a_title_with_a_determiner_is_a_detection_gap() {
    assert_gap(
        "Der Lehrer waren bei dem Kollegen Muster.",
        &[],
        "entwurf",
        "plural copula with a singular subject; the name behind the title noun counts as a plural nominative group",
    );
}

// ---- Sections 2 and 6 (D2, D6): readings of a „der/die/das“ form that opens a clause part ----
// One function (kongruenz/clause_opener.rs) gives both readings: OG-DE-KONGRUENZ-0035 asks the article reading,
// OG-DE-KONGRUENZ-0017 and -0005 ask the relative reading.

/// Red before (OG-DE-KONGRUENZ-0035, error): the form after the comma is the article of the noun behind it. The part is
/// the end of an enumeration (conjunction directly before the last verb, no finite verb before it) or a new main clause
/// (article and noun share a nominative reading, a finite verb stands before the comma).
#[test]
fn f5b_article_after_a_comma_is_not_a_relative_pronoun_in_the_wrong_case() {
    for text in [
        "Er grüßte den Vater, die Mutter und dankte.",
        "Er sah den Vater, die Mutter und winkte.",
        "Er nahm den Koffer, den Schirm und folgte.",
        "Er rief den Mann, die Frau dankte.",
        "Er lobte den Sohn, die Tochter gehorchte.",
        "Sie rief den Arzt, die Schwester half.",
        "Sie suchte den Hund, das Kind half.",
        // An adjective between article and noun.
        "Er rief den Mann, die alte Frau dankte.",
    ] {
        assert_silent(text, &[]);
    }
    assert_eq!(version(KONGRUENZ_0035), 5);
}

/// The sentences of the guide and of the class that were silent before stay silent.
#[test]
fn f5b_article_sentences_that_were_silent_stay_silent() {
    for text in [
        "Er packte den Koffer, den Schirm und fuhr los.",
        "Sie meinte, das Essen sei kalt.",
        "Er traf den Nachbarn, die Nachbarin fehlte.",
        "Sie kannte den Lehrer, die Schüler vertrauten ihm.",
    ] {
        assert_silent(text, &[]);
    }
}

/// A relative pronoun in the wrong case stays an error: with a subject pronoun, with a noun that shares no nominative
/// reading with the form, with a pronoun as subject, and where no finite verb stands before the comma.
#[test]
fn f5b_relative_pronoun_in_the_wrong_case_stays_reported() {
    for text in [
        "Der Mann, den ich half, ist alt.",
        "Die Frau, die ich half, lachte.",
        "Der Händler, den Kinder misstrauten, schwieg.",
        "Der Freund, den die Frau vertraute, kam.",
        "Der Händler, den Frauen misstrauten, schwieg.",
        // Article and noun share a nominative reading, but no finite verb stands before the comma.
        "Der Arzt, die Kinder vertrauten, kam.",
        // A finite verb stands before the comma, but „den Frauen“ is no nominative group.
        "Das ist der Händler, den Frauen misstrauten.",
        "Er kannte den Händler, den niemand vertraute.",
        // The noun behind the form is the subject of the relative clause (no finding of OG-DE-KONGRUENZ-0017 any more).
        "Der Händler, den Herr Muster misstraute, ging.",
    ] {
        assert_only(text, &[KONGRUENZ_0035], &[]);
        assert_eq!(kinds_of(text, KONGRUENZ_0035), vec![Kind::Error], "{text}");
    }
}

/// Price of the new main clause reading (accepted with D2): one real error is silent.
#[test]
fn f5b_relative_clause_that_looks_like_a_main_clause_is_a_detection_gap() {
    assert_gap(
        "Das ist der Arzt, die Kinder vertrauten.",
        &[],
        "entwurf",
        "relative pronoun in the wrong case (dem); article and noun can open a new main clause",
    );
}

/// Red before (OG-DE-KONGRUENZ-0017 and -0005, error): the form before the noun is a relative pronoun and the noun is the
/// subject of the relative clause, also with „dem“, behind a preposition, behind a dash and with two verbs.
#[test]
fn f5b_subject_of_a_relative_clause_keeps_its_nominative_form() {
    for text in [
        "Das ist der Mann, den Herr Muster gestern traf.",
        "Es war ein Winter, den Mensch und Tier fürchteten.",
        "Sie zeigte auf den Hund, den Herr Muster fütterte.",
        "Das war der Brief, den Herr Muster nie abschickte.",
        "Der Zeuge, den Herr Muster nannte, schwieg.",
        "Dort stand der Wagen, den Herr Muster gestern gekauft hatte.",
        "Das ist der Mann, dem Herr Muster half.",
        "Das ist der Freund, mit dem Herr Muster sprach.",
        "Es war der Tag, an dem Herr Muster kam.",
        "Der Mann – den Herr Muster kannte – schwieg.",
        "Das ist der Mann, den Herr Muster kannte und schätzte.",
        "Das ist der Kunde, den Kollege Muster empfahl.",
        "Das ist der Löwe, den Prinz und König jagten.",
        "Das ist der Hund, den Mensch und Tier lieben.",
    ] {
        assert_silent(text, &[]);
    }
    assert_eq!(version(KONGRUENZ_0017), 2);
    // F5c: version 3 (attested data, determiner by its tags, number of the relative clause).
    assert_eq!(version(KONGRUENZ_0005), 3);
}

/// The article reading stays an error: no comma, no antecedent before the comma, no verb at the end of the part, and the
/// end of an enumeration (conjunction directly before the last verb).
#[test]
fn f5b_weak_noun_after_an_article_stays_reported() {
    for text in [
        "Er traf den Herr Muster.",
        "Er sprach mit dem Herr Muster.",
        "Als er kam, grüßte er den Herr Muster.",
        // The word before the comma is a verb: no antecedent.
        "Er kam, den Herr Muster grüßte er nicht.",
        // The part does not end in a verb.
        "Er grüßte den Nachbarn, den Herr Muster und ging weiter.",
        "Sie sah die Frau, den Herr Muster und lachte.",
        // End of an enumeration: the verb belongs to the main clause.
        "Er grüßte den Nachbarn, den Herr Muster und ging.",
    ] {
        assert_only(text, &[KONGRUENZ_0017], &[]);
    }
    for text in ["Sie kannte den Mensch nicht.", "Sie half dem Kollege gern."] {
        assert_only(text, &[KONGRUENZ_0005], &[]);
    }
    // F5c: „Herr“ is an entry of the weak masculines; KONGRUENZ-0005 reports it with „Herrn“ (on the base KONGRUENZ-0006 and
    // -0001 with „Herren“).
    for text in [
        "Er rief den Hund, den Herr und die Katze.",
        "Sie sah den Wagen, den Herr und den Fahrer.",
        "Er grüßte den Herr freundlich.",
    ] {
        assert_only(text, &[KONGRUENZ_0005], &[]);
    }
}

/// An enumeration with the weak noun without its ending and the verb at the end: the false finding of
/// OG-DE-KONGRUENZ-0035 on the article is gone (red before). F5c closes the gap of F5b: „Herr“ is an entry of the weak
/// masculines, so KONGRUENZ-0005 reports the missing ending („Herrn“) as it does with „den Student und ging“.
#[test]
fn f5b_enumeration_with_a_weak_noun_before_the_last_verb_is_reported_since_f5c() {
    for text in [
        "Er rief den Hund, den Herr und ging.",
        "Sie sah den Wagen, den Herr und erschrak.",
    ] {
        assert_only(text, &[KONGRUENZ_0005], &[]);
    }
}

/// OG-DE-KONGRUENZ-0001 keeps asking the detection of the relative clause directly; its verdicts do not change.
#[test]
fn f5b_article_noun_agreement_keeps_its_verdict() {
    for text in [
        "Das ist der Hund, den Kinder lieben.",
        "Er kannte den Mann, den Kinder mochten.",
    ] {
        assert_silent(text, &[]);
    }
    for text in ["Er sah den Kinder zu.", "Sie gab den Kinder das Buch."] {
        assert_only(text, &[KONGRUENZ_0013], &[]);
    }
    // F5c: version 7 (the form of „Herr“ goes to KONGRUENZ-0005).
    assert_eq!(version(KONGRUENZ_0001), 8); // F12: the determiner joins the list
}

// ---- Section 3 (D3): numeral adjectives of § 58 (5) stay lower-case (OG-DE-GROSS-0015, OG-DE-ORTHO-0025) ----

/// Red before (OG-DE-GROSS-0015): „viel“, „wenig“, „eine“, „andere“ in all their forms are lower-case by § 58 (5), also
/// after an article, after „etwas/nichts/alles“ and with an adverb between.
#[test]
fn f5b_numeral_adjectives_stay_lower_case() {
    for text in [
        "Er wollte nichts anderes.",
        "Sie sprach von etwas anderem.",
        "Alles andere war ihm gleich.",
        "Das andere war ihm gleich.",
        "Er tat das eine und ließ das andere.",
        "Er sah ein anderes.",
        "Ein anderes kam nicht in Frage.",
        "Das wenige reichte nicht.",
        "Das viele gefiel ihr.",
        "Er nahm das wenige.",
        "Er liebte beides, das eine wie das andere.",
        "Sie meinte nichts anderes, was er wusste.",
        "Er wollte etwas ganz anderes.",
    ] {
        assert_silent(text, &[]);
    }
    assert_eq!(version(GROSS_0015), 5);
}

/// The sentences of the class that were silent before stay silent.
#[test]
fn f5b_numeral_adjective_sentences_that_were_silent_stay_silent() {
    for text in [
        "Alles andere später.",
        "Die einen kamen, die anderen gingen.",
        "Er hatte viel erlebt.",
        "Das eine schließt das andere aus.",
        "Dieses eine genügte.",
        "Zum einen fehlte Geld, zum anderen Zeit.",
        "Er sagte etwas anderes, das alle hörten.",
        "Die meisten kamen.",
        "Das meiste war fertig.",
    ] {
        assert_silent(text, &[]);
    }
}

/// E4 admits the capital letter: no rule reports it.
#[test]
fn f5b_capitalised_numeral_adjectives_are_not_reported() {
    for text in [
        "Er wollte nichts Anderes.",
        "Das Andere war ihm fremd.",
        "Die Anderen gingen.",
        "Etwas Anderes wollte er nicht.",
        "Er wollte etwas ganz Anderes.",
        "Das Wenige reichte nicht.",
    ] {
        assert_silent(text, &[]);
    }
}

/// A real nominalised adjective stays reported; „übrig-“ is capitalised by § 57 (1) and is no member of the class.
#[test]
fn f5b_nominalised_adjectives_stay_reported() {
    for text in [
        "Sie sah etwas schönes.",
        "Er hörte nichts neues.",
        "Sie wünschte ihm alles gute.",
        "Er tat nichts böses.",
    ] {
        assert_only(text, &[ORTHO_0025], &[]);
    }
    for text in [
        "Das neue gefiel ihm.",
        "Das schöne war vorbei.",
        "Alles übrige kam später.",
        // OG-DE-ORTHO-0025 keeps its own exception for „übrig-“; OG-DE-GROSS-0015 reports the form as before.
        "Er nahm etwas übriges.",
    ] {
        assert_only(text, &[GROSS_0015], &[]);
    }
}

/// Red before (OG-DE-ORTHO-0025, error): the class holds „wenig“ and „ein“ too, which the former list of that rule did not.
#[test]
fn f5b_numeral_adjective_after_a_quantity_word_is_silent_for_both_rules() {
    assert_silent("Er aß etwas weniges.", &[]);
    assert_eq!(version(ORTHO_0025), 5); // F11: „der einzige, der …“; F12: an unknown noun as the referent; F13: not before „was“
}

// ---- Section 4 (D4): comma behind a quotation without a carrier clause (OG-DE-KOMMA-0006) ----

/// Red before (error): the quotation is a constituent of the sentence. The verb behind it has no subject of its own, or it
/// is an infinitive (a finite verb follows before any subject).
#[test]
fn f5b_quotation_as_a_constituent_takes_no_comma() {
    for text in [
        "„Nein“ sagen fiel ihr schwer.",
        "„Danke“ sagen kostet nichts.",
        "„Nein“ sagen ist schwer.",
        "„Hilfe“ rufen half nicht.",
        "„Stopp“ rufen genügt.",
        "„Nein“ sagen und gehen war eins.",
        "„Ja“ sagt sich leicht.",
        "„Bitte“ sagen lernt jedes Kind.",
        "„Nein“ sagen hörte man sie nie.",
        // An indefinite pronoun for a thing is the object of the verb, not the speaker.
        "„Nein“ sagte ihm nichts.",
        "„Nein“ sagte nichts über ihn.",
        "„Nein“ sagte alles.",
    ] {
        assert_silent(text, &[]);
    }
    // F5c: version 3 (negated saying, generic „man“ in the present tense).
    assert_eq!(version(KOMMA_0006), 5); // F13: full verbs outside the list, ellipsis and dash; F14-K: the seven voice verbs
}

/// The sentences of the guide that were silent before stay silent.
#[test]
fn f5b_quotation_sentences_that_were_silent_stay_silent() {
    assert_silent("„Später“ hieß bei ihm nie.", &[]);
    assert_silent("„Gut“, sagte er.", &[]);
}

/// A carrier clause behind the quotation stays an error: pronoun, name or noun group in the nominative behind the speech
/// verb, also with adverbs or a prepositional group between, and with a verb form that is also an infinitive.
#[test]
fn f5b_carrier_clause_behind_a_quotation_stays_reported() {
    for text in [
        "„Komm her“ sagte sie.",
        "„Komm her“ rief der Mann.",
        "„Nein“ antwortete Herr Muster.",
        "„Nein“ sagen sie immer.",
        "„Nein“ sagen die Kinder oft.",
        // F5c: „„Nein“ sagen wir nie.“ and „„Nein“ sagte niemand.“ negate the saying: silent since F5c (fable_f5c_tests.rs).
        "„Nein“ sagen meine Eltern immer.",
        "„Geh!“ rief sie.",
        "„Wirklich?“ fragte er.",
        "„Komm“ sagte leise die Mutter.",
        "„Komm“ sagte da der Vater.",
        "„Komm“ sagte man ihm.",
        "„Halt“ rief es von oben.",
        // The subject follows a prepositional group.
        "„Komm“ sagte zu ihr der Mann.",
        "„Komm“ rief aus dem Haus die Mutter.",
        // The subject stands before the next finite verb: the first verb form is finite.
        "„Nein“ rufen die Leute und er lacht.",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(kinds_of(text, KOMMA_0006), vec![Kind::Error], "{text}");
    }
}

/// Open false alarm (list of open false alarms): a noun group in the nominative behind the verb that is not the speaker.
#[test]
fn f5b_open_false_alarm_of_the_quotation_comma() {
    assert_silent(
        "„Morgen“ meinte bei ihr nächste Woche.",
        &[allow(
            KOMMA_0006,
            "entwurf",
            "the noun group behind the verb is the object, not the speaker; only meaning tells them apart",
        )],
    );
}

// ---- Section 5 (D5): low single mark inside a word (OG-DE-ZEICHEN-0017, OG-DE-ZEICHEN-0049) ----

/// Red before: U+201A between two letters was read as an opening quotation mark without its closing mark
/// (OG-DE-ZEICHEN-0017). It stands for an apostrophe; OG-DE-ZEICHEN-0049 reports the wrong character (third form, new).
#[test]
fn f5b_low_single_mark_inside_a_word_is_an_apostrophe_substitute() {
    for text in [
        "Er sagt‚s nicht.",
        "Sie hat‚s gesehen.",
        "Wie geht‚s dir?",
        "Er sagt‚s nicht und sie hat‚s gesehen.",
    ] {
        assert_only(text, &[ZEICHEN_0049], &[]);
    }
    assert_eq!(
        kinds_of("Er sagt‚s nicht und sie hat‚s gesehen.", ZEICHEN_0049),
        vec![Kind::Error, Kind::Error]
    );
    // The same reading as for U+2018 behind a letter, which was reported before.
    assert_only("Er sagt‘s nicht.", &[ZEICHEN_0049], &[]);
    assert_eq!(version(ZEICHEN_0017), 9); // F8b: the inch rule of the speech run; F11: wrong closing glyph as a hint
    assert_eq!(version(ZEICHEN_0049), 2);
}

/// A real half quotation stays as it is, also behind a low mark inside a word; an opening low mark at the start of a word
/// without its closing mark stays reported.
#[test]
fn f5b_half_quotation_marks_keep_their_verdict() {
    for text in [
        "Sie sagte: ‚Komm‘ und ging.",
        "Er rief: ‚Komm.‘",
        "„Er sagte: ‚Komm‘“, meinte sie.",
    ] {
        assert_silent(text, &[]);
    }
    assert_only("Sie sagte ‚Komm und ging.", &[ZEICHEN_0017], &[]);
    assert_only("Hast du ‚ne Bohrmaschine?", &[ZEICHEN_0049], &[]);
    // Red before (a hint of OG-DE-ZEICHEN-0017 on the mark inside the word): the pair behind it is complete.
    assert_only(
        "Er sagt‚s nicht. Sie sagte: ‚Komm‘ und ging.",
        &[ZEICHEN_0049],
        &[],
    );
}

/// The low mark inside a word opens no direct speech: the text behind it is narrative text, whatever follows in the
/// paragraph. Red before: the closing mark of a later pair ended a "speech" that began inside the word, so the case error
/// between them was silent (direct speech).
#[test]
fn f5b_low_single_mark_inside_a_word_opens_no_direct_speech() {
    assert_only(
        "Er sagt‚s nicht. Er ging mit die Kinder weg. Sie rief: ‚Komm‘ und ging.",
        &[ZEICHEN_0049, KASUS_0003],
        &[],
    );
}

// ---- Section 7 (D7): comma inside a group that is already set off (OG-DE-KOMMA-0003, OG-DE-KOMMA-0001) ----

/// Red before (OG-DE-KOMMA-0003, error): the noun group opens an infinitive group that a comma already sets off and can be
/// the object of the infinitive; no second comma inside the group.
#[test]
fn f5b_object_of_a_separated_infinitive_group_takes_no_comma() {
    for text in [
        "Es gelang ihr, die Aufgabe schnell zu lösen.",
        "Er bat sie, den Plan sofort zu ändern.",
        "Sie bat ihn, den Plan sofort zu ändern.",
        "Er hatte vor, den Plan sofort zu ändern.",
        "Sie zögerte, den Wunsch offen zu äußern.",
        "Er riet ihr, die Absicht nicht zu verraten.",
    ] {
        assert_silent(text, &[]);
    }
    assert_eq!(version(KOMMA_0003), 7);
}

/// The sentences of the class that were silent before stay silent.
#[test]
fn f5b_infinitive_group_sentences_that_were_silent_stay_silent() {
    for text in [
        "Er versprach, den Brief heute zu schreiben.",
        "Sie versuchte, die Tür leise zu öffnen.",
        "Es fiel ihm schwer, die Hoffnung nicht zu verlieren.",
        "Er beschloss, die Idee später zu prüfen.",
        "Er hatte den Plan, sofort abzureisen.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The missing comma behind a noun that governs the group stays reported: without a comma before the group, and where the
/// group cannot be the object of the infinitive (no accusative or dative reading, or the verb does not govern the case).
#[test]
fn f5b_missing_comma_behind_a_governing_noun_stays_reported() {
    for text in [
        "Er hatte den Plan sofort abzureisen.",
        "Sie hatte die Hoffnung bald zurückzukehren.",
    ] {
        assert_only(text, &[KOMMA_0092], &[]);
    }
    for text in [
        "Sie äußerte den Wunsch bald zu gehen.",
        // The verb of the group takes no accusative: the noun governs the group.
        "Das war sein Ziel, die Absicht bald zu gehen.",
        // The group is a nominative: it cannot be an object.
        "Ihn trieb nur eines, der Wunsch bald zu gehen.",
    ] {
        assert_only(text, &[KOMMA_0003], &[]);
        assert_eq!(kinds_of(text, KOMMA_0003), vec![Kind::Error], "{text}");
    }
}

/// Open false alarm: the group is the subject of a finite verb in the same part.
#[test]
fn f5b_open_false_alarm_of_the_infinitive_comma() {
    assert_silent(
        "Er sah, den Plan sofort zu ändern war nötig.",
        &[allow(
            KOMMA_0003,
            "entwurf",
            "infinitive group as the subject of the finite verb behind it; the noun is its object",
        )],
    );
}

/// Red before (OG-DE-KOMMA-0001, error): „welch-“ inside a clause that a subjunction opens and whose only finite verb
/// stands at its end is an indefinite pronoun.
#[test]
fn f5b_indefinite_welch_is_not_a_relative_pronoun() {
    for text in [
        "Sie hoffte, dass die Nachbarin welche hatte.",
        "Er brauchte Nägel und hoffte, dass die Nachbarin welche hatte.",
        "Er fragte, ob die Kinder welche wollten.",
        "Wenn die Nachbarin welche hat, hole ich sie.",
        "Er sah, dass die Leute welche kauften.",
        "Weil die Nachbarin welche hatte, lieh sie ihm zwei.",
        // Silent before.
        "Sie hoffte, dass die Nachbarin noch welche hatte.",
        "Die Nachbarin hatte welche.",
    ] {
        assert_silent(text, &[]);
    }
    assert_eq!(version(KOMMA_0001), 6);
}

/// „welch-“ as a relative pronoun without its comma stays an error.
#[test]
fn f5b_relative_welch_without_a_comma_stays_reported() {
    for text in [
        "Die Frau welche dort stand, lachte.",
        "Er kannte die Frau welche dort wohnte.",
        "Die Kinder welche spielten, lachten.",
        "Er nahm die Äpfel welche reif waren.",
    ] {
        assert_only(text, &[KOMMA_0001], &[]);
        assert_eq!(kinds_of(text, KOMMA_0001), vec![Kind::Error], "{text}");
    }
    assert_only("Sie wusste dass er kommt.", &[COMMA_0004], &[]);
}

// ---- Section 8 (D8): sentence end before a wrongly capitalised word (OG-DE-KOMMA-0069) ----

/// Red before (likely error): the part from the capitalised word has no predicate of its own (infinitive of a verbal
/// bracket, form behind „zu“), so no sentence can begin there. The capital letter itself is a detection gap.
#[test]
fn f5b_no_sentence_end_before_a_part_without_a_predicate() {
    for text in [
        "Ich habe Heute viel zu tun.",
        "Ich habe Hier nichts zu suchen.",
        "Er will Heute kommen.",
        "Sie muss Jetzt gehen.",
        "Sie wird Bald kommen.",
        "Er hat Heute kommen können.",
        "Er hat Dort zu arbeiten.",
        "Sie hatte Jetzt viel zu erzählen.",
        "Er hat Heute keine Zeit zu kommen.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "adverb with a capital letter inside the sentence; no rule reports the capital letter of a pure adverb",
        );
    }
    assert_eq!(version(KOMMA_0069), 2);
}

/// Two complete sentences without a full stop stay reported, also where the verb of the second one is a form that is also
/// an infinitive with its subject behind it.
#[test]
fn f5b_missing_sentence_end_between_two_sentences_stays_reported() {
    for text in [
        "Der Zug hielt Niemand stieg aus.",
        "Es regnete Wir blieben daheim.",
        "Der Hund bellte Alle erschraken.",
        "Sie rief Niemand kam.",
        "Er kam Heute regnete es.",
        "Sie schlief Dann klingelte es.",
        "Wir warten Dann kommen sie.",
        "Die Kinder schlafen Dann gehen wir.",
    ] {
        assert_only(text, &[KOMMA_0069], &[]);
    }
}

// ---- Z2: place of the comma with a correlate of the verb (OG-DE-KOMMA-0003, OG-DE-KOMMA-0094) ----

/// The spans of the findings one rule reports for `text` in de-DE.
fn marked(text: &str, rule: &str) -> Vec<String> {
    super::silent_support::spans_of(text, rule)
        .into_iter()
        .map(|(start, end)| text[start..end].to_string())
        .collect()
}

/// Red before: the comma was put behind the verb. The correlate belongs to the main clause, the comma stands behind it;
/// rule and level are as before.
#[test]
fn f5b_comma_stands_behind_the_correlate_of_the_verb() {
    assert_eq!(
        marked("Er bestand darauf selbst zu fahren.", KOMMA_0003),
        ["darauf"]
    );
    assert_eq!(
        kinds_of("Er bestand darauf selbst zu fahren.", KOMMA_0003),
        vec![Kind::Hint]
    );
    assert_eq!(
        marked("Er hoffte darauf bald zu gewinnen.", KOMMA_0003),
        ["darauf"]
    );
    assert_eq!(
        kinds_of("Er hoffte darauf bald zu gewinnen.", KOMMA_0003),
        vec![Kind::Error]
    );
    assert_eq!(
        marked("Sie dachte nicht daran früher zu gehen.", KOMMA_0094),
        ["daran"]
    );
    assert_eq!(version(KOMMA_0094), 5);
}

/// Without a correlate, or with a pronominal adverb that the verb does not govern, the comma stays behind the verb.
#[test]
fn f5b_comma_stays_behind_the_verb_without_a_correlate() {
    assert_eq!(
        marked("Er hoffte bald zu gewinnen.", KOMMA_0003),
        ["hoffte"]
    );
    assert_eq!(
        marked("Er versuchte darauf zu achten.", KOMMA_0003),
        ["versuchte"]
    );
    assert_silent("Er bestand darauf, selbst zu fahren.", &[]);
}

// ---- Section 4, subject forms found on the development corpus (all sentences here are invented) ----

/// The subject of the carrier clause is a pronoun, or it opens with a determiner whose noun follows behind a comma or is
/// left out. These stay errors (the first build of this section lost them on the corpus).
#[test]
fn f5b_carrier_clause_with_a_pronoun_or_a_determiner_as_subject_stays_reported() {
    for text in [
        "„Erzählen Sie!“ bat eine der Frauen, „wir hören zu.“",
        "„Amen!“ sagten die anderen.",
        "„Wer da?“ rief ihm eine tiefe, bekannte Stimme ins Ohr.",
        "„Wie geht das?“ rief ein kleines, dürres Männchen mit heiserer Stimme.",
        "„Sing ein Lied!“ rief einer; „wir haben Zeit.“",
        "„Das will ich meinen!“ sagte der Wiener, „wir haben noch Pulver.“",
        "„Schnell!“ sprach hinter den beiden Bürgern eine heisere, raue Stimme.",
        "„Halt“ sagten Sie gestern.",
        // F5c: „„Nein“ sagte keiner.“ negates the saying and is silent since F5c (fable_f5c_tests.rs).
        "„Nein“ riefen alle.",
        "„Nein“ sagte ihr Bruder.",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
    }
}

/// Red before: a dative pronoun, a group behind a preposition or a dative group behind the verb is no subject.
#[test]
fn f5b_quotation_with_an_object_behind_the_verb_takes_no_comma() {
    for text in [
        "„Nein“ sagte ihr nichts.",
        "„Nein“ sagte mit der Zeit nichts mehr.",
        "„Nein“ sagte den Kindern nichts.",
        "„Nein“ sagen kostet die Firma viel.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Price of the decision on indefinite pronouns for a thing: „alles“ in the sense of „everybody“ is the speaker here, and
/// the missing comma is no longer reported.
#[test]
fn f5b_alles_as_the_speaker_is_a_detection_gap() {
    assert_gap(
        "„Wie das?“ rief alles durcheinander.",
        &[],
        "entwurf",
        "missing comma behind the quotation; alles means everybody and is the subject of the carrier clause",
    );
}

// ---- Rework R1 (2026-11-22): sections 4, 5 and 7. "Red on the first delivery" names what the first build of F5b got wrong. ----

/// R1-6, red on the first delivery of F5b (silent there): a cardinal number behind the speech verb is the speaker when no
/// noun follows it, also with a genitive group, a group with „von“ or a second cardinal behind it.
#[test]
fn f5b_r1_cardinal_number_as_the_speaker_stays_reported() {
    for text in [
        "„Ja“ sagten zwei der Männer.",
        "„Halt“ riefen drei.",
        "„Nein“ riefen vier oder fünf.",
        "„Halt“ riefen zwei.",
        "„Ja“ sagten drei von ihnen.",
        "„Nein“ riefen hundert auf einmal.",
        "„Gut“ meinten zwei oder drei.",
        // Reported on the first delivery too: a cardinal before a noun, „beide“, „viele“.
        "„Los“ riefen zwei alte Männer.",
        "„Halt“ riefen beide.",
        "„Ja“ sagten viele.",
    ] {
        assert_only(text, &[KOMMA_0006], &[]);
        assert_eq!(kinds_of(text, KOMMA_0006), vec![Kind::Error], "{text}");
    }
}

/// Hard counter-cases of R1-6: a cardinal number that is no speaker. It counts a noun („zwei Euro“, „drei Mal“), follows a
/// finite verb behind the infinitive, or stands behind a preposition; a singular verb does not take a plural cardinal.
#[test]
fn f5b_r1_cardinal_number_that_is_no_speaker_stays_silent() {
    for text in [
        "„Das“ sagt alles.",
        "„Danke“ sagen kostet zwei Euro.",
        "„Halt“ rufen drei Mal hilft nicht.",
        "„Nein“ sagen fünf Mal am Tag ist anstrengend.",
        "„Ja“ sagte ihm nach zwei Tagen nichts mehr.",
    ] {
        assert_silent(text, &[]);
    }
    // Open false alarm, as on the base and on the first delivery: the counted noun has a nominative reading in the number
    // of the verb and is read as the speaker, although it is an adverbial (list of open false alarms).
    assert_silent(
        "„Nein“ sagte ihm zwei Mal nichts.",
        &[allow(
            KOMMA_0006,
            "entwurf",
            "the noun behind the cardinal is an adverbial, not the speaker; only meaning tells them apart",
        )],
    );
}

/// R1-7, red on the first delivery of F5b (silent there): the infinitive has its object between the noun and „zu“, in the
/// only case slot the noun could fill. Then the noun governs the group and the comma behind it is missing.
#[test]
fn f5b_r1_infinitive_with_its_own_object_keeps_the_comma_behind_the_noun() {
    for text in [
        "Ihn trieb nur eines, die Absicht das Haus zu verkaufen.",
        "Es blieb, kurz gesagt, ihre Absicht die Wahl zu gewinnen.",
        "Ihn trieb nur eines, die Absicht den Brief zu lesen.",
    ] {
        assert_only(text, &[KOMMA_0003], &[]);
        assert_eq!(kinds_of(text, KOMMA_0003), vec![Kind::Error], "{text}");
    }
}

/// Hard counter-cases of R1-7: a second group between the noun and „zu“ that takes no object slot from the noun. A dative
/// next to the accusative, a genitive attribute, an accusative of time, a prepositional group.
#[test]
fn f5b_r1_object_next_to_other_groups_of_the_infinitive_stays_silent() {
    for text in [
        "Sie bat ihn, den Plan sofort zu ändern.",
        "Er riet ihr, den Kindern die Wahrheit zu sagen.",
        "Sie versprach, die Absicht ihm mitzuteilen.",
        "Sie bat ihn, den Plan den Kollegen zu zeigen.",
        "Er bat sie, den Plan der Firma zu ändern.",
        "Sie bat ihn, den Plan nächste Woche zu ändern.",
        "Er versprach ihr, den Plan jeden Tag zu prüfen.",
        "Sie bat ihn, den Plan mit dem Chef zu besprechen.",
    ] {
        assert_silent(text, &[]);
    }
}

/// R1-8, red on the first delivery of F5b (two findings of OG-DE-ZEICHEN-0049 with the replacement U+2019 there): a low
/// mark between two letters with its closing mark behind it is a real half quotation mark behind a missing space. No
/// finding, as on the base.
#[test]
fn f5b_r1_real_pair_behind_a_missing_space_is_no_apostrophe_substitute() {
    for text in [
        "Sie rief‚Halt‘ und lief.",
        "Er nannte es‚Glück‘.",
        "Sie sagte‚Nein‘ und ging.",
        "Er sagte‚Komm doch mit‘ und ging.",
        "Sie nannte ihn‚Chef‘, nie anders.",
        "Das Schild‚Halt‘ fehlte.",
        "Er nannte es‚gut‘ und ging.",
        "Das Wort ‚Glück‘ gefiel ihm.",
    ] {
        assert_silent(text, &[]);
    }
    // A capital letter behind the low mark starts a new word, so the mark is an opening mark also where the pair is closed
    // with the wrong character (U+2019): the verdict of the base (unpaired mark), no apostrophe correction.
    assert_only("Sie rief‚Halt’ und lief.", &[ZEICHEN_0017], &[]);
}

/// Counter-cases of R1-8: without a closing mark the low mark between two letters stays an apostrophe substitute. A high
/// mark between two letters is one too and closes nothing; a pair behind a space takes its own closing mark.
#[test]
fn f5b_r1_low_mark_without_a_closing_mark_stays_an_apostrophe_substitute() {
    for (text, findings) in [
        ("Er sagt‚s nicht.", 1),
        ("Wie geht‚s dir und wie war‘s gestern?", 2),
        ("Er sagt‚s nicht, und sie weiß‘s auch nicht.", 2),
        ("Sie hat‚s gewusst und er hat‘s geahnt.", 2),
        ("Er sagt‚s nicht. Dann rief sie ‚Halt‘ und lief.", 1),
    ] {
        assert_only(text, &[ZEICHEN_0049], &[]);
        assert_eq!(
            kinds_of(text, ZEICHEN_0049),
            vec![Kind::Error; findings],
            "{text}"
        );
    }
}

/// Named gap of R1-8: a low mark inside a word before a real pair behind a missing space. The closing mark could belong to
/// either low mark, so neither is corrected; the verdict is the one of the base (a hint on the unpaired opening mark).
#[test]
fn f5b_r1_low_mark_before_a_pair_behind_a_missing_space_keeps_the_verdict_of_the_base() {
    assert_only(
        "Er sagt‚s nicht, und sie rief‚Halt‘ laut.",
        &[ZEICHEN_0017],
        &[],
    );
    assert_eq!(
        kinds_of("Er sagt‚s nicht, und sie rief‚Halt‘ laut.", ZEICHEN_0017),
        vec![Kind::Hint]
    );
}
