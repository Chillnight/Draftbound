// F4: the sentence boundary behind a dotted token (boundary.rs), tested on the cut: sentences and terminals of
// segment_with (real dictionary) and of segment (no dictionary). All sentences are invented; the only name is the
// placeholder „Herr Muster“. The verdicts of the rules behind a new boundary are tested in
// rules/families/fable_f4_tests.rs, the parity with the mirror in tests/fable-f4-satzgrenze.test.mjs.
use super::lists::{
    ABBREVIATIONS, CLOSING_ABBREVIATIONS, CONTINUING_ABBREVIATIONS, NOUN_HOMOGRAPHS,
};
use super::{segment, segment_with};
use crate::contract::{token_flags, Lexicon, Region, Segmentation, WordAnalysis};
use crate::lexical::CoreLexicon;
use std::rc::Rc;

fn path(relative: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relative)
}

fn load_lexicon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("dictionary readable");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("synthesis readable");
    CoreLexicon::from_buffers(dict, synth, Vec::new()).expect("load lexicon")
}

thread_local! {
    static LEXICON: CoreLexicon = load_lexicon();
}

/// The sentences of the text with the real dictionary, each with its terminal ('\0' for none).
fn cut(text: &str) -> Vec<(String, char)> {
    LEXICON.with(|lexicon| sentences_of(text, &segment_with(text, Some(lexicon))))
}

fn sentences_of(text: &str, segmentation: &Segmentation) -> Vec<(String, char)> {
    segmentation
        .sentences
        .iter()
        .map(|sentence| {
            let span = text
                .get(sentence.start as usize..sentence.end as usize)
                .unwrap_or("");
            let terminal = char::from_u32(sentence.terminal).unwrap_or('\0');
            (span.to_string(), terminal)
        })
        .collect()
}

fn spans(text: &str) -> Vec<String> {
    cut(text).into_iter().map(|(span, _)| span).collect()
}

/// The text is cut into exactly these sentences.
fn assert_cut(text: &str, expected: &[&str]) {
    assert_eq!(spans(text), expected, "{text}");
}

/// The text stays one sentence.
fn assert_one(text: &str) {
    assert_eq!(spans(text), [text], "{text}");
}

#[test]
fn every_listed_abbreviation_has_exactly_one_class() {
    for entry in ABBREVIATIONS {
        let classes = usize::from(CONTINUING_ABBREVIATIONS.contains(entry))
            + usize::from(CLOSING_ABBREVIATIONS.contains(entry));
        let expected = usize::from(entry.chars().count() > 1);
        assert_eq!(classes, expected, "{entry}");
    }
    for entry in CONTINUING_ABBREVIATIONS
        .iter()
        .chain(CLOSING_ABBREVIATIONS)
        .chain(NOUN_HOMOGRAPHS)
    {
        assert!(ABBREVIATIONS.contains(entry), "{entry}");
    }
}

/// Red before: the four sentences of the guide and the kinds of dotted token that can end a sentence.
#[test]
fn function_word_behind_a_token_that_can_end_starts_a_sentence() {
    for (text, first) in [
        (
            "Das war nicht ihre Art. Die Gäste im Saal warteten schon lange.",
            "Das war nicht ihre Art.",
        ),
        (
            "Er brachte Brot, Käse usw. Als er ankam, lachten alle.",
            "Er brachte Brot, Käse usw.",
        ),
        ("Sie kam um 7. Der Zug hatte Verspätung.", "Sie kam um 7."),
        (
            "Wir nannten es Variante C. Die Kinder spielten draußen.",
            "Wir nannten es Variante C.",
        ),
        (
            "Im Korb lagen Äpfel, Birnen etc. Es roch nach Herbst.",
            "Im Korb lagen Äpfel, Birnen etc.",
        ),
        (
            "Er redete von Geld, Macht usf. Wir hörten kaum zu.",
            "Er redete von Geld, Macht usf.",
        ),
        (
            "Das stand schon auf S. 12 ff. Im Anhang fand sich mehr.",
            "Das stand schon auf S. 12 ff.",
        ),
        (
            "Das Haus stand seit 1890. Dann brannte es ab.",
            "Das Haus stand seit 1890.",
        ),
        (
            "Der Brief kam von J. K. Er lag drei Tage auf dem Tisch.",
            "Der Brief kam von J. K.",
        ),
        (
            "Er zahlte 3 Mio. Für das Haus war das viel.",
            "Er zahlte 3 Mio.",
        ),
        (
            "Sie wohnte in der Langen Str. Dort war es still.",
            "Sie wohnte in der Langen Str.",
        ),
    ] {
        let sentences = cut(text);
        assert_eq!(sentences.len(), 2, "{text}");
        assert_eq!(sentences[0], (first.to_string(), '.'), "{text}");
    }
}

/// The boundary before the polite pronoun is tested on the cut (the form as written has a pronoun reading).
#[test]
fn polite_pronoun_behind_a_token_that_can_end_starts_a_sentence() {
    assert_cut(
        "Das war nicht ihre Art. Sie gingen ins Haus und die Gäste warteten.",
        &[
            "Das war nicht ihre Art.",
            "Sie gingen ins Haus und die Gäste warteten.",
        ],
    );
    assert_cut(
        "Wir treffen uns um 7. Sie kommen doch auch, Herr Muster?",
        &[
            "Wir treffen uns um 7.",
            "Sie kommen doch auch, Herr Muster?",
        ],
    );
    assert_cut(
        "Er nannte Brot, Käse usw. Ihnen fehlte nichts.",
        &["Er nannte Brot, Käse usw.", "Ihnen fehlte nichts."],
    );
    // Named price: no exception for the polite pronoun inside a sentence.
    assert_eq!(
        spans("Ich erwarte am 3. Ihre Antwort auf meinen Brief.").len(),
        2
    );
}

/// Rule 1: a lower-case word, a number, a punctuation mark or a single letter keeps the sentence open.
#[test]
fn lower_case_number_mark_or_letter_keeps_the_sentence_open() {
    for text in [
        "Er kam am 3. zurück und blieb eine Woche.",
        "Sie kaufte Brot, Käse usw. und ging heim.",
        "Er kam um 7. dann ging er wieder.",
        "Am 3. 5. kam der Brief endlich an.",
        "Abs. 2 gilt für alle.",
        "Art. 5 regelt den Rest.",
        "Kap. 4 Satz 2 steht im Anhang.",
        "Nr. 5 liegt links im Regal.",
        "Es waren ca. 30 Leute im Saal.",
        "Er kam um 7. – Die Tür stand offen.",
        "Er kam um 7. „Die Tür steht offen“, sagte sie.",
        "Er wählte Variante C. A und B blieben liegen.",
    ] {
        assert_one(text);
    }
}

/// Rule C: behind a continuing abbreviation and behind a chain of letters that starts in lower case nothing ends.
#[test]
fn continuing_abbreviation_and_lower_case_chain_keep_the_sentence_open() {
    for text in [
        "Fragen Sie z. B. Ihren Arzt.",
        "Fragen Sie ggf. Ihren Arzt nach dem Mittel.",
        "Das gilt, d. h. Sie müssen heute noch zahlen.",
        "Er las viele Blätter, z. B. Die Zeit und Der Bote.",
        "Vgl. Die Chronik der Stadt, Band 2.",
        "Wir brauchen Brot bzw. Die Semmeln von gestern.",
        "Am Tor wartete Dr. Muster auf den Wagen.",
        "Hr. Muster und Fr. Muster kamen zu Fuß.",
        "Sog. Experten aus der Stadt kamen.",
        "Das sind sog. Experten aus der Stadt.",
        "Er war Major a. D. Die Leute im Dorf grüßten ihn.",
        "Es gab Brot, Käse u. s. w. Die Kinder aßen alles.",
        "In der Regel, d. h. i. d. R. Der Rest folgt.",
    ] {
        assert_one(text);
    }
}

/// Rule 3: a capitalised word with a noun or name reading keeps the sentence open, whatever stands before the number.
#[test]
fn noun_or_name_behind_the_stop_keeps_the_sentence_open() {
    for text in [
        "Sie kam am 3. Mai mit dem Zug an.",
        "Er wohnte im 2. Stock über dem Bäcker.",
        "Das war sein 2. Versuch an diesem Morgen.",
        "Er kam am 3. Tag.",
        "Es war der 3. Sieger.",
        "Seit 1. Jänner wohnt er wieder im Dorf.",
        "Wien, 12. März: Der Winter blieb lange.",
        "Am 3. Morgen nach dem Sturm kam Hilfe.",
        "Das war seine 2. Ehe.",
        "Er kam um 7. Hunde bellten im Hof.",
        "Er zahlte 3 Mio. Euro für das Haus.",
        "Sie fuhren über St. Veit ins Tal hinunter.",
        "Herr M. Muster kam erst gegen Abend.",
        "Er kaufte Äpfel, Birnen usw. Platz gab es genug.",
        // Named prices: preposition, adverb and particle with a noun reading.
        "Er kaufte Brot, Käse usw. Trotz des Regens ging er zu Fuß.",
        "Sie kam um 7. Morgen will sie wieder kommen.",
        "Er kam um 7. Ja, er kam wirklich.",
    ] {
        assert_one(text);
    }
}

/// Rule 3, the split by word class: an article word, a pronoun or a coordinating conjunction starts a sentence even where
/// its capitalised form is also a noun or a name.
#[test]
fn article_word_pronoun_and_coordinator_win_over_a_noun_reading() {
    for text in [
        "Er kam um 7. Ich war schon da.",
        "Sie kam um 7. Aber niemand öffnete.",
        "Er zählte bis 3. Sein Bruder wartete.",
        "Sie kam um 7. Seine Mutter wartete schon.",
        "Er zählte bis 3. Einer fehlte noch.",
        "Sie kam um 7. Selbst der Hund schlief noch.",
    ] {
        assert_eq!(spans(text).len(), 2, "{text}");
    }
}

/// Rule 4: an unknown word keeps the sentence open, and so does every capitalised word without a dictionary.
#[test]
fn unknown_word_or_no_dictionary_keeps_the_sentence_open() {
    assert_one("Sie gingen zu Punkt A. Krimbel wartete dort schon.");
    assert_one("Das Tor trug die Nr. 7. Xulf stand in roter Farbe daneben.");
    for text in [
        "Sie kam um 7. Der Zug hatte Verspätung.",
        "Er brachte Brot, Käse usw. Als er ankam, lachten alle.",
        "Wir nannten es Variante C. Die Kinder spielten draußen.",
    ] {
        assert_eq!(segment(text).sentences.len(), 1, "{text}");
    }
}

/// Rule W: the capitalised noun of the list ends its sentence as any word does; `Sog` also before a lower-case word,
/// `Art` and `Kap` before a capitalised word. Before a number `Art.` and `Kap.` are the abbreviation, as the first
/// word of a sentence `Sog.` is. No dictionary is needed.
#[test]
fn noun_of_the_list_ends_its_sentence() {
    for (text, first) in [
        (
            "Das war nicht seine Art. Dann ging er wortlos hinaus.",
            "Das war nicht seine Art.",
        ),
        (
            "Hinter dem Felsen lag das Kap. Hunde bellten am Ufer.",
            "Hinter dem Felsen lag das Kap.",
        ),
        (
            "Er spürte den Sog. Die Kinder am Ufer schrien.",
            "Er spürte den Sog.",
        ),
        ("Er spürte den Sog. dann ließ er los.", "Er spürte den Sog."),
    ] {
        let with = cut(text);
        assert_eq!(with.len(), 2, "{text}");
        assert_eq!(with[0], (first.to_string(), '.'), "{text}");
        assert_eq!(segment(text).sentences.len(), 2, "{text} (no dictionary)");
    }
    assert_one("Das regelt Art. 5 des Vertrags.");
    assert_one("Siehe Kap. 4 im Anhang.");
    assert_one("Das sind sog. Experten.");
    assert_one("Sog. Die Zeit lag auf dem Tisch.");
}

/// Rule W, rework R1-1 (red before): a sentence starts with a capital letter. Before a lower-case word, a single letter,
/// a hyphen joined to the stop and every other mark that opens nothing `Art.` and `Kap.` are the abbreviation, with and
/// without a dictionary; a number alone in brackets is a label like a number without brackets.
#[test]
fn art_and_kap_are_the_abbreviation_where_no_new_start_follows() {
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
        "Die Waren je Art., Größe und Farbe lagen bereit.",
        "Er nannte Kap.: drei, vier und fünf.",
        "Siehe Kap. A und Kap. B im Anhang.",
        "Laut Art. (3) der Satzung ist das erlaubt.",
        "Siehe Kap. [IV] des Buches.",
        // Named price: a lower-case sentence start behind the noun is not told from the abbreviation.
        "Das war nicht seine Art. dann ging er wortlos hinaus.",
        "Das ist nicht meine Art. und deine auch nicht.",
        "Hinter dem Felsen lag das Kap. dort wartete das Schiff.",
    ] {
        assert_one(text);
        assert_eq!(segment(text).sentences.len(), 1, "{text} (no dictionary)");
    }
}

/// Rule W, rework R1-1: before a capitalised word that is no Roman numeral `Art` and `Kap` stay the noun, whatever the
/// class of the word; before a mark that opens a quotation or a bracket with more than a number the sentence is cut as
/// well (left open: the form does not tell a quoted title behind the abbreviation from a speech behind the noun).
#[test]
fn art_and_kap_are_the_noun_where_a_new_start_follows() {
    for (text, first) in [
        (
            "Er mochte ihre Art. Sie mochte seine nicht.",
            "Er mochte ihre Art.",
        ),
        (
            "Sie hatte eine seltsame Art. Niemand mochte sie.",
            "Sie hatte eine seltsame Art.",
        ),
        (
            "Das ist nicht meine Art. Und deine auch nicht.",
            "Das ist nicht meine Art.",
        ),
        (
            "Das war nicht ihre Art. Hunde im Haus mochte sie nie.",
            "Das war nicht ihre Art.",
        ),
        (
            "Hinter dem Felsen lag das Kap. Xulf hieß der Ort dahinter.",
            "Hinter dem Felsen lag das Kap.",
        ),
        (
            "Das war nicht seine Art. „Komm“, sagte er.",
            "Das war nicht seine Art.",
        ),
        ("Er las Kap. „Die Reise“ zweimal.", "Er las Kap."),
        (
            "Das war nicht seine Art. (Er lachte selten.)",
            "Das war nicht seine Art.",
        ),
        (
            "Das war nicht seine Art. (1890 war das anders.)",
            "Das war nicht seine Art.",
        ),
    ] {
        let with = cut(text);
        assert_eq!(with.len(), 2, "{text}");
        assert_eq!(with[0], (first.to_string(), '.'), "{text}");
        assert_eq!(segment(text).sentences.len(), 2, "{text} (no dictionary)");
    }
    // Before a number the abbreviation, behind the number the ordinary rules.
    assert_one("Siehe Kap. 4 und Art. 12 der Satzung.");
    assert_one("Lies Art. 3 Abs. 2 noch einmal.");
    assert_cut(
        "Die Regel steht in Art. 5. Die Ausnahme steht in Art. 6.",
        &[
            "Die Regel steht in Art. 5.",
            "Die Ausnahme steht in Art. 6.",
        ],
    );
    // Rule 0: the paragraph ends behind the stop.
    let paragraphs = cut("Das war nicht ihre Art.\n\nder Zug hatte Verspätung.");
    assert_eq!(paragraphs.len(), 2);
    assert_eq!(paragraphs[0], ("Das war nicht ihre Art.".to_string(), '.'));
}

/// Rule W: `Sog` is not touched by the rework. Capitalised and not the first word of its sentence it is the noun whatever
/// follows.
#[test]
fn sog_is_the_noun_whatever_follows() {
    for text in [
        "Er spürte den Sog. dann zog es ihn hinab.",
        "Das Wasser hatte einen starken Sog. dann wurde es still.",
        "Er spürte den Sog. Die Kinder am Ufer schrie.",
    ] {
        assert_eq!(spans(text).len(), 2, "{text}");
        assert_eq!(segment(text).sentences.len(), 2, "{text} (no dictionary)");
    }
    assert_one("Der sog. Experte kam zu spät.");
    assert_one("Sog. Experten kamen zu spät.");
}

/// Rule 0: behind a dotted token at the end of the text or of the paragraph the sentence ends with the terminal ".",
/// whatever the class of the token; a single line break does not end the paragraph.
#[test]
fn dotted_token_at_the_end_of_text_or_paragraph_closes_its_sentence() {
    for text in [
        "Sie kam erst um 7.",
        "Er kaufte Brot, Käse usw.",
        "Kapitel 3.",
        "Wien, am 3.",
        "Wir nannten es Variante C.",
        "Vgl.",
        "Das gilt z. B.",
        "„Wir sehen uns am 3.“",
        "Sie kam erst um 7.\n",
        "Sie kam erst um 7. ",
    ] {
        let sentences = cut(text);
        assert_eq!(sentences.len(), 1, "{text}");
        assert_eq!(sentences[0].1, '.', "{text}");
        let plain = segment(text);
        assert_eq!(
            plain.sentences[0].terminal, '.' as u32,
            "{text} (no dictionary)"
        );
    }
    let paragraphs = cut("Er kaufte Brot, Käse usw.\n\nDer Zug hatte Verspätung.");
    assert_eq!(paragraphs.len(), 2);
    assert_eq!(paragraphs[0].1, '.');
    let lines = cut("Er kam um 7.\ndann ging er wieder.");
    assert_eq!(lines.len(), 1);
    let line_and_sentence = cut("Er kam um 7.\nDie Tür stand offen.");
    assert_eq!(line_and_sentence.len(), 2);
    assert_eq!(line_and_sentence[0], ("Er kam um 7.".to_string(), '.'));
}

/// Closing marks behind the stop belong to the sentence that ends.
#[test]
fn closing_marks_stay_with_the_sentence_that_ends() {
    assert_cut(
        "„Wir sehen uns am 3.“ Der Mann nickte nur.",
        &["„Wir sehen uns am 3.“", "Der Mann nickte nur."],
    );
    assert_cut(
        "»Dann um 8.« Er wandte sich ab und ging.",
        &["»Dann um 8.«", "Er wandte sich ab und ging."],
    );
    assert_cut(
        "(Vgl. S. 12 ff.) Die Leser warteten.",
        &["(Vgl. S. 12 ff.)", "Die Leser warteten."],
    );
}

/// A sentence that is cut off directly behind a boundary of rule 2 reads the same as in the whole text (rule 0), and
/// the cut is the same for every state of the lexicon (declared words are not read).
#[test]
fn cut_is_the_same_for_a_text_that_ends_behind_the_boundary_and_with_declared_words() {
    let whole = "Sie kam um 7. Der Zug hatte Verspätung.";
    let head = "Sie kam um 7.";
    assert_eq!(cut(whole)[0], cut(head)[0]);

    let mut lexicon = load_lexicon();
    let before = sentences_of(whole, &segment_with(whole, Some(&lexicon)));
    lexicon
        .set_declared(
            b"Der\tDer\tproject-word\t0\nder\tder\tproject-word\t1\nZug\tZug\tworld-entry\t0\n",
        )
        .expect("declared words are accepted");
    assert!(lexicon.declared_len() > 0, "the declared words are set");
    assert_eq!(
        sentences_of(whole, &segment_with(whole, Some(&lexicon))),
        before
    );
    assert_eq!(before.len(), 2);
}

/// A lexicon whose analysis knows nothing but whose dictionary is asked: the boundary function reads dictionary_tags only.
struct TagsOnly;

impl Lexicon for TagsOnly {
    fn analyze(&self, _word: &str, _sentence_initial: bool, _region: Region) -> WordAnalysis {
        panic!("the boundary function must not ask the analysis (declared words, region)");
    }
    fn synthesize(&self, _lemma: &str, _tag: &str) -> Vec<String> {
        Vec::new()
    }
    fn revision(&self) -> &str {
        "tags-only"
    }
    fn dictionary_tags(&self, form: &str) -> Vec<Rc<str>> {
        match form {
            "der" => vec![Rc::from("ART:DEF:NOM:SIN:MAS")],
            "Morgen" => vec![Rc::from("SUB:NOM:SIN:MAS")],
            "morgen" => vec![Rc::from("ADV:TMP")],
            "kam" => vec![Rc::from("VER:3:SIN:PRT:NON")],
            _ => Vec::new(),
        }
    }
}

#[test]
fn boundary_function_reads_the_dictionary_tags_only() {
    let count = |text: &str| segment_with(text, Some(&TagsOnly)).sentences.len();
    assert_eq!(count("Sie kam um 7. Der Zug hatte Verspätung."), 2);
    assert_eq!(count("Sie kam um 7. Kam er auch?"), 2);
    assert_eq!(count("Sie kam um 7. Morgen kommt sie wieder."), 1);
    assert_eq!(count("Sie kam um 7. Zug um Zug rückten sie vor."), 1);
}

/// The flag ABBREVIATION stays on every listed word and single letter before a stop, also where the sentence ends.
#[test]
fn abbreviation_flag_stays_on_the_dotted_word() {
    LEXICON.with(|lexicon| {
        let text = "Das war nicht ihre Art. Die Gäste warteten usw. Wir nannten es C.";
        let segmentation = segment_with(text, Some(lexicon));
        for word in ["Art", "usw", "C"] {
            let start = text.find(word).expect("word in the text") as u32;
            let token = segmentation
                .tokens
                .iter()
                .find(|token| token.start == start)
                .expect("token of the word");
            assert_ne!(token.flags & token_flags::ABBREVIATION, 0, "{word}");
        }
        assert_eq!(segmentation.sentences.len(), 3);
    });
}

/// The look-back for a chain of letters stays inside the sentence: a text that starts at a sentence start is cut as the
/// same sentence is cut inside a longer text (the adapter checks a text in sections that start at sentence starts).
#[test]
fn chain_of_letters_does_not_reach_into_the_sentence_before() {
    let whole = cut("Er kam an. A. Die Kinder warteten.");
    let tail = cut("A. Die Kinder warteten.");
    assert_eq!(whole.len(), 3);
    assert_eq!(whole[1..], tail[..]);
}

/// Before a number written in Roman numerals `Art.` and `Kap.` are the abbreviation, as before digits.
#[test]
fn roman_numeral_behind_art_and_kap_keeps_the_abbreviation() {
    assert_one("Siehe Kap. IV des Buches.");
    assert_one("Das regelt Art. XII des Vertrags.");
    assert_eq!(segment("Siehe Kap. IV des Buches.").sentences.len(), 1);
    assert_eq!(
        spans("Hinter dem Felsen lag das Kap. Im Hafen lagen Schiffe.").len(),
        2
    );
}
