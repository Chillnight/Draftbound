// F4: the sentence boundary behind a number, a single letter or a listed abbreviation (guide F4-SATZGRENZE.md, stage A,
// release of stage A), tested on the verdicts of the rules: the sentence behind a new boundary is checked like any other.
// Also section S of the release: the infinitive group as a sentence equivalent (OG-DE-KONGRUENZ-0003).
// All sentences are synthetic; the only name is the placeholder „Herr Muster“. Every test asserts over all rules of the
// kernel in de-DE and de-AT (silent_support): a counter-case is silent as a whole, a reported sentence carries exactly
// the named rules. The cut itself (sentences and terminals) is tested in segment/boundary_tests.rs.
use super::silent_support::{assert_gap, assert_only, assert_silent, levels_of};
use crate::contract::{Certainty, Kind};
use crate::rules::RULES;

const AGREE_0001: &str = "DB-DE-AGREE-0001";
const AGREE_0002: &str = "DB-DE-AGREE-0002";
const COMMA_0005: &str = "DB-DE-COMMA-0005";
const KONGRUENZ_0003: &str = "OG-DE-KONGRUENZ-0003";
const KONGRUENZ_0025: &str = "OG-DE-KONGRUENZ-0025";
const KONGRUENZ_0029: &str = "OG-DE-KONGRUENZ-0029";
const KONGRUENZ_0038: &str = "OG-DE-KONGRUENZ-0038";
const KONGRUENZ_0065: &str = "OG-DE-KONGRUENZ-0065";
const ORTHO_0001: &str = "OG-DE-ORTHO-0001";
const VERB_0007: &str = "OG-DE-VERB-0007";

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// New versions only for the rules whose own code changed (release, decision 7).
#[test]
fn f4_versions_of_the_changed_rules() {
    assert_eq!(version(KONGRUENZ_0003), 3);
    assert_eq!(version(ORTHO_0001), 9);
}

/// Red before: the sentence behind the stop of a number, a single letter or an abbreviation that can end a sentence was
/// the unchecked rest of the sentence before it. Each sentence carries the finding of its control with an ordinary word.
#[test]
fn f4_error_behind_a_dotted_token_is_reported_like_behind_an_ordinary_word() {
    for (dotted, control, rule) in [
        (
            "Das war nicht ihre Art. Die Gäste im Saal wartet schon lange.",
            "Das war nicht ihre Weise. Die Gäste im Saal wartet schon lange.",
            KONGRUENZ_0038,
        ),
        (
            "Er brachte Brot, Käse usw. Als er ankam lachten alle.",
            "Er brachte Brot, Käse und Wein. Als er ankam lachten alle.",
            COMMA_0005,
        ),
        (
            "Sie kam um 7. Der Zug haben Verspätung.",
            "Sie kam um sieben. Der Zug haben Verspätung.",
            KONGRUENZ_0003,
        ),
        (
            "Wir nannten es Variante C. Die Kinder spielt draußen.",
            "Wir nannten es Variante Rot. Die Kinder spielt draußen.",
            AGREE_0001,
        ),
    ] {
        assert_only(dotted, &[rule], &[]);
        assert_only(control, &[rule], &[]);
    }
}

/// Red before: own hard cases of stage A and of the release, one per kind of dotted token and of sentence end.
#[test]
fn f4_error_behind_every_kind_of_dotted_token_is_reported() {
    for (text, rule) in [
        ("Sie kam am 3. Der Zug haben Verspätung.", KONGRUENZ_0003),
        (
            "Das Haus stand seit 1890. Die Fenster im Erdgeschoss war vernagelt.",
            KONGRUENZ_0038,
        ),
        (
            "Sie zählte bis 20. Als sie fertig war öffnete sie die Augen.",
            COMMA_0005,
        ),
        ("Es war kurz nach 7. Die Kinder schlief noch.", AGREE_0001),
        (
            "Im Korb lagen Äpfel, Birnen etc. Die Äpfel war schon faul.",
            AGREE_0001,
        ),
        (
            "Er redete von Geld, Macht usw. Weil er müde war ging er früh.",
            COMMA_0005,
        ),
        (
            "Sie kamen zu dritt usw. Die Männer im Hof wartet schon.",
            KONGRUENZ_0038,
        ),
        (
            "Das stand schon auf S. 12 ff. Die Leser wartet auf die Fortsetzung.",
            KONGRUENZ_0029,
        ),
        (
            "Im Plan stand Haus B. Die Mauern des Hauses war feucht.",
            KONGRUENZ_0038,
        ),
        (
            "Hinter dem Felsen lag das Kap. Die Schiffe im Hafen wartet auf Wind.",
            KONGRUENZ_0038,
        ),
        (
            "Er spürte den Sog. Die Kinder am Ufer schrie.",
            KONGRUENZ_0038,
        ),
        ("„Wir sehen uns am 3.“ Der Mann nickten nur.", AGREE_0001),
        ("„Um 8.“ Die Frauen nickte nur.", AGREE_0001),
        ("1. Die Lage der Stadt waren ernst.", KONGRUENZ_0065),
        ("Kapitel 3. Der Weg ins Tal waren steil.", KONGRUENZ_0065),
        ("1. Der Hund bellen.", KONGRUENZ_0003),
        ("a. Der Hund bellen laut.", KONGRUENZ_0003),
    ] {
        assert_only(text, &[rule], &[]);
    }
}

/// A subject pronoun with a wrong verb form behind the stop: inside one sentence the certain finding of
/// OG-DE-KONGRUENZ-0025 („Dann er gehen“), as two sentences the likely one of DB-DE-AGREE-0002, as behind any word.
#[test]
fn f4_pronoun_behind_the_boundary_gets_the_verdict_of_a_sentence_start() {
    for (dotted, control) in [
        (
            "Das war nicht seine Art. Er gingen wortlos hinaus.",
            "Das war nicht seine Weise. Er gingen wortlos hinaus.",
        ),
        (
            "Wir trafen uns um 8. Wir ging dann gemeinsam zum Fluss.",
            "Wir trafen uns um acht. Wir ging dann gemeinsam zum Fluss.",
        ),
    ] {
        for text in [dotted, control] {
            assert_only(text, &[AGREE_0002], &[]);
            let levels = levels_of(text, AGREE_0002);
            assert_eq!(levels.len(), 1, "{text}");
            assert_eq!(
                (levels[0].0, levels[0].1),
                (Kind::Error, Certainty::Likely),
                "{text}"
            );
        }
    }
}

/// Correct sentences behind a new boundary, one per kind of sentence that becomes checkable: statement, question,
/// imperative, start with a conjunction, fragment, polite address, quotation that ends in a number, list item, heading.
#[test]
fn f4_correct_sentences_behind_a_new_boundary_are_silent() {
    for text in [
        "Sie kam am 3. Der Zug hatte Verspätung.",
        "Der Brief kam erst am 12. Dann warteten die Kinder im Hof, bis der Vater kam.",
        "Das Haus stand seit 1890. Die Fenster im Erdgeschoss waren vernagelt.",
        "Sie zählte bis 20. Als sie fertig war, öffnete sie die Augen.",
        "Wir trafen uns um 8. Wir gingen dann gemeinsam zum Fluss.",
        "Er kam um 7. Kam sie denn auch?",
        "Sie warteten bis 9. Geh jetzt endlich schlafen!",
        "Der Zug fuhr um 6. Und niemand hatte es bemerkt.",
        "Es schlug 12. Aber im Haus blieb alles still.",
        "Er zählte bis 3. Dann nichts mehr.",
        "Sie kam um 7. Kein Zug, kein Wagen, kein Mensch.",
        "Er kam um 5. Sie aber blieb noch lange am Fenster stehen.",
        "Wir treffen uns um 7. Sie kommen doch auch, Herr Muster?",
        "Sie nannte die Zahl 7. Warum gerade diese, wusste niemand.",
        "Im Korb lagen Äpfel, Birnen etc. Die Äpfel waren schon faul.",
        "Er redete von Geld, Macht usw. Weil er müde war, ging er früh.",
        "Das stand schon auf S. 12 ff. Die Leser warteten auf die Fortsetzung.",
        "Die Schuld betrug 3 Mio. Der Graf konnte sie nicht zahlen.",
        "Sie packte Brot, Käse etc. Dann zog sie die Tür hinter sich zu.",
        "Sie gingen bis Punkt A. Von dort führte der Weg in den Wald.",
        "Im Plan stand Haus B. Die Mauern des Hauses waren feucht.",
        "Sie nannten ihn nur K. Er selbst hatte seinen Namen längst vergessen.",
        "Das war nicht seine Art. Er ging wortlos hinaus.",
        "Hinter dem Felsen lag das Kap. Die Schiffe im Hafen warteten auf Wind.",
        "Das war nicht ihre Art. Hunde im Haus mochte sie nie.",
        "Das war nicht ihre Art. Sie gingen ins Haus, und die Gäste warteten.",
        "Er spürte den Sog. Die Kinder am Ufer schrien.",
        "„Um 7.“ Sie nickte und ging.",
        "„Wir sehen uns am 3.“ Der Mann nickte nur.",
        "»Dann um 8.« Er wandte sich ab und ging.",
        "1. Die Lage der Stadt war ernst.",
        "Kapitel 3. Der Weg ins Tal war steil.",
        "1. Die Lage. 2. Der Plan. 3. Das Ziel.",
        "Das Jahr 1890. Ein kalter Winter lag über dem Land.",
        "Ich danke Ihnen für das Schreiben vom 3. Ihre Bitte werde ich erfüllen.",
        "Sie hatte drei Bitten: 1. Ein Bett, 2. Ein Feuer und 3. Ruhe.",
        "Er zählte auf: 1. Der Hund bellt nachts, 2. Die Tür klemmt, 3. Das Dach ist undicht.",
        "Es fehlten: 1. Das Seil, 2. Die Lampe, 3. Der Proviant.",
        // Named price of the guide: no exception for the polite pronoun; the halves are silent.
        "Ich erwarte am 3. Ihre Antwort auf meinen Brief.",
        "Ich habe Herrn K. Ihre Nachricht gegeben.",
    ] {
        assert_silent(text, &[]);
    }
}

/// No boundary: ordinal and date, initial and title, continuing abbreviation, noun, name or lower-case word behind the stop.
#[test]
fn f4_sentences_without_a_boundary_stay_silent() {
    for text in [
        "Sie kam am 5. Mai mit dem Zug an.",
        "Er wohnte im 3. Stock über dem Bäcker.",
        "Das war sein 2. Versuch an diesem Morgen.",
        "Nr. 5 liegt links im Regal.",
        "Es waren ca. 30 Leute im Saal.",
        "Abs. 2 gilt für alle.",
        "Er kam am 3. Tag.",
        "Es war der 3. Sieger.",
        "Seit 1. Jänner wohnt er wieder im Dorf.",
        "Wien, 12. März: Der Winter blieb lange.",
        "Am 3. Morgen nach dem Sturm kam Hilfe.",
        "Am 3. 5. kam der Brief endlich an.",
        "Herr M. Muster kam erst gegen Abend.",
        "Am Tor wartete Dr. Muster auf den Wagen.",
        "Hr. Muster und Fr. Muster kamen zu Fuß.",
        "Das sind sog. Experten aus der Stadt.",
        "Wir brauchen Brot bzw. Semmeln für alle.",
        "Das gilt, d. h. Sie müssen heute noch zahlen.",
        "Er kaufte Äpfel, Birnen usw. Platz gab es genug.",
        "Er zahlte 3 Mio. Euro für das Haus.",
        "Er kam am 3. zurück und blieb eine Woche.",
        "Sie kaufte Brot, Käse usw. und ging heim.",
        "Das regelt Art. 5 des Vertrags.",
        "Er war Major a. D. Die Leute im Dorf grüßten ihn.",
    ] {
        assert_silent(text, &[]);
    }
    // F9-DE K3-3: the inserted abbreviation takes no comma hint any more (the allowance of the base is gone).
    for text in [
        "Fragen Sie z. B. Ihren Arzt.",
        "Er schrieb u. a. Briefe an die Mutter.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Named prices: where the word behind the stop does not show a sentence start, the sentence stays open and its error
/// unchecked, as before F4 (rule 1: lower-case word or mark; rule 3: noun reading; rule C: chain that starts in lower case).
#[test]
fn f4_named_prices_stay_unchecked() {
    for (text, reason) in [
        (
            "Er kaufte Brot, Käse usw. Trotz des Regens gingen der Mann zu Fuß.",
            "agreement error behind a preposition with a noun reading (Trotz)",
        ),
        (
            "Sie kam um 7. Morgen wollen der Vater wieder gehen.",
            "agreement error behind an adverb with a noun reading (Morgen)",
        ),
        (
            "Er kam um 7. Hunde bellte im Hof.",
            "agreement error behind a number before a noun (an ordinal is possible)",
        ),
        (
            "Er war Major a. D. Die Leute im Dorf grüßte ihn.",
            "agreement error behind a chain of letters that starts in lower case",
        ),
        (
            "Er kam um 7. dann ging er wieder.",
            "lower-case sentence start behind a number with a stop",
        ),
        (
            "Er kam um 7. „Die Kinder schläft“, sagte sie.",
            "agreement error behind an opening quotation mark",
        ),
    ] {
        assert_gap(text, &[], "entwurf", reason);
    }
}

/// Rule W and OG-DE-ORTHO-0001 (version 9): the capitalised noun `Sog` of the abbreviation list ends its sentence, so a
/// lower-case word behind it is a sentence start. Red before. The abbreviation readings keep the sentence open.
#[test]
fn f4_noun_of_the_abbreviation_list_ends_its_sentence() {
    for text in [
        "Er spürte den Sog. dann ließ er los.",
        "Er spürte den Sog. dann zog es ihn hinab.",
        "Das Wasser hatte einen starken Sog. dann wurde es still.",
    ] {
        assert_only(text, &[ORTHO_0001], &[]);
    }
    for text in [
        "Das regelt Art. 5 des Vertrags.",
        "Siehe Kap. IV des Buches.",
        "Sog. Experten kamen aus der Stadt.",
        "Sie sprach von einer sog. dritten Kraft.",
        "Der sog. Experte kam zu spät.",
    ] {
        assert_silent(text, &[]);
    }
}

// ---- Rework R1-1: `Art.` and `Kap.` before a lower-case word are the abbreviation ----

/// Red on the first build of F4 (OG-DE-ORTHO-0001 on the lower-case word), silent on the base: correct sentences with
/// `Art.` or `Kap.` before a number word, a lower-case Roman numeral, another lower-case word or a mark that opens nothing.
#[test]
fn f4_r1_art_and_kap_before_a_lower_case_word_are_silent() {
    for text in [
        "Sie las Kap. eins und Kap. zwei noch einmal.",
        "Nach Art. drei der Hausordnung ist Lärm verboten.",
        "Nach Art. zwölf gilt das nicht.",
        "In Kap. sieben stirbt der Held.",
        "Er las Kap. eins, dann schlief er ein.",
        "Art. drei regelt das.",
        "Kap. zwei beginnt im Winter.",
        "Vgl. Art. eins bis drei.",
        "Das steht in Kap. drei, Art. vier.",
        "Die Menge je Art. ist begrenzt.",
        "Alle Art. sind nummeriert.",
        "Der Preis je Art. beträgt zwei Taler.",
        "Er las das letzte Kap. noch einmal.",
        "Wir lasen Kap. ii und Kap. iii im Kurs.",
        "Die Art.-Nr. 5 fehlt im Lager.",
        "Laut Art. (3) der Satzung ist das erlaubt.",
        "Siehe Kap. 4 und Art. 12 der Satzung.",
        "Lies Art. 3 Abs. 2 noch einmal.",
        "Die Regel steht in Art. 5. Die Ausnahme steht in Art. 6.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The noun before a capitalised word stays a sentence end: correct sentences are silent, the error behind the boundary
/// is reported, and a lower-case paragraph start behind the noun is one as behind any word (rule 0).
#[test]
fn f4_r1_noun_before_a_capitalised_word_stays_a_sentence_end() {
    for text in [
        "Das war nicht seine Art. Dann ging er wortlos hinaus.",
        "Er mochte ihre Art. Sie mochte seine nicht.",
        "Sie hatte eine seltsame Art. Niemand mochte sie.",
        "Das ist nicht meine Art. Und deine auch nicht.",
        "Das war nicht seine Art. „Komm“, sagte er.",
        "Er las Kap. „Die Reise“ zweimal.",
    ] {
        assert_silent(text, &[]);
    }
    assert_only(
        "Das war nicht ihre Art. Die Kinder am Ufer schrie.",
        &[KONGRUENZ_0038],
        &[],
    );
    assert_only(
        "Das war nicht ihre Art.\n\nder Zug hatte Verspätung.",
        &[ORTHO_0001],
        &[],
    );
}

/// Named price of R1-1 (the verdict of the base): before a lower-case word the form does not say whether the writer
/// abbreviated or forgot the capital, so the lower-case sentence start behind the noun is not reported.
#[test]
fn f4_r1_lower_case_start_behind_art_or_kap_is_a_named_gap() {
    for text in [
        "Das war nicht seine Art. dann ging er wortlos hinaus.",
        "Das ist nicht meine Art. und deine auch nicht.",
        "Hinter dem Felsen lag das Kap. dort wartete das Schiff.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "lower-case sentence start behind the noun Art or Kap; the form does not separate it from the abbreviation",
        );
    }
}

/// Rule 0: a paragraph that ends in a dotted token closes its last sentence with the terminal ".". Correct paragraphs
/// (heading, date line, list line, abbreviation at the end) are silent as before.
#[test]
fn f4_paragraph_that_ends_in_a_dotted_token_is_silent() {
    for text in [
        "Kapitel 3.",
        "Wien, am 3.",
        "1. Brot, 2. Käse, 3. Wein usw.",
        "Er kaufte Brot, Käse usw.",
        "Sie kam erst um 7.",
        "Wir nannten es Variante C.",
        "Die Sitzung beginnt um 8.\n\nAlle kamen pünktlich.",
        "Kapitel 3.\n\nDer Weg ins Tal war steil.",
        "Wien, am 3.\n\nLiebe Mutter, es geht mir gut.",
        "Zu kaufen: Brot, Käse etc.\n\nSie nahm den Korb.",
    ] {
        assert_silent(text, &[]);
    }
    // A question with a stop behind a dotted token keeps the verdict of the base (the likely finding of the comma family).
    assert_only("Kommst du morgen um 7.", &["OG-DE-KOMMA-0070"], &[]);
}

/// Rule 0, red before: rules that read a declarative sentence or a sentence with a terminal find the real error of a
/// paragraph that ends in a dotted token, as they find it in a paragraph that ends in an ordinary word.
#[test]
fn f4_error_in_a_paragraph_that_ends_in_a_dotted_token_is_reported() {
    for (text, rule) in [
        ("Der Hund bellen laut bis 7.", KONGRUENZ_0003),
        ("Der Mann sehen die Kinder usw.", KONGRUENZ_0003),
        ("Dann er gehen um 7.", KONGRUENZ_0025),
        ("Tipp: Vergesse nicht das Backup um 7.", VERB_0007),
        (
            "Er kaufte Brot, Käse usw.\n\nDer Zug haben Verspätung.",
            KONGRUENZ_0003,
        ),
    ] {
        assert_only(text, &[rule], &[]);
    }
}

// ---- Section S of the release: the infinitive group as a sentence equivalent (OG-DE-KONGRUENZ-0003, version 3) ----

/// Red before (function subjekt_verb in kongruenz.rs): an infinitive that closes its clause part behind one noun group
/// that can be its object is a sentence equivalent, a list item or one of several infinitive groups in a row.
#[test]
fn f4_infinitive_group_as_a_sentence_equivalent_is_silent() {
    for text in [
        "Die Miete zahlen.",
        "Das Tor öffnen.",
        "Die Hand heben.",
        "Das Kind wecken.",
        "Die Mutter fragen.",
        "Die Lampe nehmen, das Tor öffnen, verschwinden.",
        "Was nun? Das Feuer löschen. Die Kinder wecken. Fliehen.",
        "Die Stadt verlassen, das war sein Plan.",
        "Eine Entscheidung treffen. Jetzt.",
        "Seine Schuld begleichen.",
        "Das Haus verlassen.",
        "Ihre Hand nehmen.",
        "Das große Tor öffnen.",
        "Die ganze Nacht warten.",
        "Eine Antwort finden, das war alles.",
        "Das Fenster schließen, die Lampe löschen, schlafen.",
        "Die Tür schließen. Den Schlüssel umdrehen. Weglaufen.",
        "Sein Plan: Die Wache ablenken. Das Tor öffnen. Die Pferde holen.",
    ] {
        assert_silent(text, &[]);
    }
}

/// The class behind a list label, which the new boundary makes reachable: silent as well.
#[test]
fn f4_infinitive_group_behind_a_list_label_is_silent() {
    for text in [
        "1. Die Miete zahlen.",
        "1. Die Miete zahlen, 2. Den Brief abschicken.",
        "Auf dem Zettel stand: a. Die Miete zahlen, b. Den Brief abschicken.",
        "Auf dem Zettel stand: 1. Die Miete zahlen, 2. Den Brief abschicken.",
        "Zu tun: 1. Das Tor öffnen. 2. Die Pferde holen.",
        "Er hatte zwei Aufgaben: 1. Das Feuer hüten, 2. Die Tiere füttern.",
        "Sie schrieb: 1. Ein Brot kaufen. 2. Den Onkel besuchen.",
        "Regel 1. Die Wache ablenken.",
        "Schritt A. Die Wache ablenken.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases: a group that is nominative only is a subject, and so is every group whose verb does not close its
/// clause part; a pronoun is a subject too. These stay certain errors with the same suggestion.
#[test]
fn f4_subject_with_an_infinitive_stays_reported() {
    for (text, suggestion) in [
        ("Der Hund bellen.", "bellt"),
        ("Der Mann kommen.", "kommt"),
        ("Mein Bruder arbeiten.", "arbeitet"),
        ("Der Lehrer danken.", "dankt"),
        ("Ein Hund bellen.", "bellt"),
        ("Die Katze schlafen den ganzen Tag.", "schläft"),
        ("Das Kind spielen im Hof.", "spielt"),
        ("Die Mutter fragen den Arzt.", "fragt"),
        ("Die Frau lachen laut.", "lacht"),
        ("Das Kind weinen im Bett.", "weint"),
        ("Er gehen.", "geht"),
    ] {
        assert_only(text, &[KONGRUENZ_0003], &[]);
        let levels = levels_of(text, KONGRUENZ_0003);
        assert_eq!(levels.len(), 1, "{text}");
        assert_eq!(
            (levels[0].0, levels[0].1, levels[0].2.as_str()),
            (Kind::Error, Certainty::Certain, suggestion),
            "{text}"
        );
    }
}

/// Named price of section S: a real error of exactly the shape is not reported any more.
#[test]
fn f4_real_error_with_the_shape_of_an_infinitive_group_is_a_named_gap() {
    for text in [
        "Die Katze schlafen.",
        "Das Kind weinen.",
        "Ein Kind spielen.",
        "Die Frau lachen, und der Mann schwieg.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "subject with an infinitive instead of the finite form; the form does not separate it from an infinitive group",
        );
    }
}

// ---- Rework R1-2: any mark that ends the clause part closes it ----

/// Red before (base and first build of F4, function mark_ends_clause_part in kongruenz.rs): the infinitive group as a
/// sentence equivalent before a semicolon, a dash, a colon or an opening bracket.
#[test]
fn f4_r1_infinitive_group_before_a_mark_that_ends_the_clause_part_is_silent() {
    for text in [
        "Die Miete zahlen; den Brief abschicken.",
        "Die Miete zahlen – das war alles.",
        "Die Miete zahlen: Das war sein Plan.",
        "Die Tür öffnen – mehr wollte er nicht.",
        "Das Kind wecken; die Pferde satteln; fort.",
        "Die Wahrheit sagen – unmöglich.",
        "Die Stadt verlassen: Das war der einzige Weg.",
        "Die Lampe löschen (wie jeden Abend).",
        "Das Haus verkaufen – niemals!",
        "Das Tor öffnen! Sofort!",
        "Die Tür schließen … und dann?",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of R1-2: a group that is nominative only, and a verb that does not close its clause part, stay certain
/// errors before a dash too.
#[test]
fn f4_r1_subject_with_an_infinitive_before_a_dash_stays_reported() {
    for (text, suggestion) in [
        ("Der Hund bellen – und alle erschraken.", "bellt"),
        ("Die Frau lachen laut – und alle sahen hin.", "lacht"),
        ("Der Mann kommen; niemand grüßte ihn.", "kommt"),
        ("Ein Hund bellen: Das hörte man weit.", "bellt"),
    ] {
        assert_only(text, &[KONGRUENZ_0003], &[]);
        let levels = levels_of(text, KONGRUENZ_0003);
        assert_eq!(levels.len(), 1, "{text}");
        assert_eq!(
            (levels[0].0, levels[0].1, levels[0].2.as_str()),
            (Kind::Error, Certainty::Certain, suggestion),
            "{text}"
        );
    }
}

/// Named price of R1-2: a real error of exactly the shape before a dash or a semicolon is not reported any more.
#[test]
fn f4_r1_real_error_with_the_shape_before_a_dash_or_a_semicolon_is_a_named_gap() {
    for text in [
        "Die Frau lachen – und alle sahen hin.",
        "Das Kind weinen; niemand kam.",
    ] {
        assert_gap(
            text,
            &[],
            "entwurf",
            "subject with an infinitive instead of the finite form; the form does not separate it from an infinitive group",
        );
    }
}

// ---- Rework R2: a proper-name reading is no case reading of the group ----

/// Red before (F4-R1, subjekt_verb in kongruenz.rs): `der` + a masculine noun that the dictionary also knows as a surname
/// (a proper-name reading with a feminine dative form) is nominative by form like `Der Hund`. The real error is a certain
/// error with the suggestion of the base again, before a stop, a comma and each mark of R1-2.
#[test]
fn f4_r2_masculine_noun_with_a_proper_name_reading_stays_a_subject() {
    for (text, suggestion) in [
        ("Der Koch schimpfen.", "schimpft"),
        ("Der alte Koch schimpfen.", "schimpft"),
        ("Der Bauer fluchen, weil der Regen ausblieb.", "flucht"),
        ("Der Jäger schießen, und alle erschraken.", "schießt"),
        ("Der Fischer warten; das Boot kam nicht.", "wartet"),
        ("Der Schneider nähen – und die Zeit verging.", "näht"),
        ("Der Müller mahlen.", "mahlt"),
        ("Der Jäger schießen.", "schießt"),
        ("Der Richter schweigen.", "schweigt"),
        ("Der Schuster lachen.", "lacht"),
    ] {
        assert_only(text, &[KONGRUENZ_0003], &[]);
        let levels = levels_of(text, KONGRUENZ_0003);
        assert_eq!(levels.len(), 1, "{text}");
        assert_eq!(
            (levels[0].0, levels[0].1, levels[0].2.as_str()),
            (Kind::Error, Certainty::Certain, suggestion),
            "{text}"
        );
    }
}

/// Counter-cases of R2: a name, a feminine noun and a nominalised adjective as a real dative object before the infinitive,
/// and the correct groups of section S, stay silent over all rules.
#[test]
fn f4_r2_real_dative_object_before_an_infinitive_stays_silent() {
    for text in [
        "Der Anna helfen, das wollte er.",
        "Der Frau Bauer danken.",
        "Der alten Frau Koch helfen.",
        "Der Maria schreiben; mehr blieb nicht.",
        "Der Tante danken.",
        "Der Wirtin helfen.",
        "Der Fremden danken.",
        "Der Kranken helfen.",
        "Der Köchin helfen.",
        "Der Bäuerin danken, das vergaß er nie.",
        "Der Mutter helfen.",
        "Der Frau danken; mehr konnte er nicht tun.",
        "Der Wahrheit dienen – das war sein Ziel.",
        "Der Fremde helfen, das wagte keiner.",
        "Die Miete zahlen.",
        "Das Kind wecken, bevor es hell wurde.",
        "Die Tür öffnen – mehr wollte er nicht.",
    ] {
        assert_silent(text, &[]);
    }
}

/// Counter-cases of R2 that stay reported as before: a group that is nominative only, a nominalised adjective that is
/// masculine only, and a verb that does not close its clause part.
#[test]
fn f4_r2_nominative_groups_stay_reported() {
    for (text, suggestion) in [
        ("Der Schmied hämmern.", "hämmert"),
        ("Der Bäcker backen.", "backt"),
        ("Der König befehlen.", "befiehlt"),
        ("Der Lehrer warten.", "wartet"),
        ("Der Soldat marschieren.", "marschiert"),
        ("Der Bauer pflügen das Feld.", "pflügt"),
        ("Der Alte schweigen.", "schweigt"),
        ("Der Kranke schlafen.", "schläft"),
        ("Die Katze schlafen den ganzen Tag.", "schläft"),
    ] {
        assert_only(text, &[KONGRUENZ_0003], &[]);
        let levels = levels_of(text, KONGRUENZ_0003);
        assert_eq!(levels.len(), 1, "{text}");
        assert_eq!(
            (levels[0].0, levels[0].1, levels[0].2.as_str()),
            (Kind::Error, Certainty::Certain, suggestion),
            "{text}"
        );
    }
}

/// Named price that stays (E60): a feminine common noun gives the group a real dative reading.
#[test]
fn f4_r2_feminine_common_noun_reading_is_the_named_price() {
    assert_gap(
        "Der Fremde warten.",
        &[],
        "entwurf",
        "subject with an infinitive; the common noun `die Fremde` gives the group a dative reading",
    );
}
