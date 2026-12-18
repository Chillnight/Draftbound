// F13 (OG-DE-KOMMA-0006 version 4, OG-DE-HINWEIS-0011 version 2): the classes that tell whether a clause of its own stands behind a quotation,
// read by rede.rs. What the quotation holds (a clause, a phrase, a single word); the class of the word directly behind a full verb that carries
// the quotation (a personal pronoun in the nominative, a name, a noun with a name behind it, a determiner group in the nominative); and whether
// a capitalised word behind a quotation opens a sentence of its own (a personal pronoun with an agreeing finite verb, or a determiner and a noun
// in the nominative with a finite verb). The classes come from the readings of the dictionary: no list of verbs, of their frames or of words
// (release decision 4). Pure: words in, a class out.
use super::super::p18a::{fits, lz_word, Lz};
use super::rede::is_name;
use crate::rules::tags;
use crate::rules::words::{fin_list, number_is, person_is, Wd};

/// What a quotation holds.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Quotation {
    /// A clause of its own: a finite verb with a word beside it („Das passt“, „Komm her“).
    Clause,
    /// Several words without a finite verb („Schon gut“).
    Phrase,
    /// One word or none („Danke“).
    Word,
}

/// The class of the word directly behind a full verb that carries a quotation.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Subject {
    /// A personal pronoun whose nominative reading agrees with the verb, not „es“.
    Pronoun,
    /// A name: declared in the project, a proper name of the dictionary, or a capitalised word without a reading (rede.rs `is_name`).
    Name,
    /// A capitalised word with a nominative reading and a capitalised word right behind it („Herr Muster“): the class of the plan.
    TitleAndName,
    /// A determiner or an indefinite pronoun whose reading that agrees with its head, in a number of the verb, is a nominative („der
    /// Wirt“, „die Wirtin“, „einer“).
    DeterminerInNominative,
    /// Anything else: „es“, „man“, a bare noun, a capitalised word without a nominative reading, a determiner group in another case.
    Other,
}

/// Word classes of a determiner or an indefinite pronoun (the classes of the readings read for agreement).
const DETERMINER_OR_INDEFINITE: [&str; 4] = ["ART", "PRO:POS", "PRO:DEM", "PRO:IND"];

/// Word classes of a determiner that opens a sentence of its own behind a quotation („Das Wort fiel …“): article, demonstrative, possessive.
const OPENING_DETERMINER: [&str; 3] = ["ART", "PRO:DEM", "PRO:POS"];

/// Word classes of the head of a determiner group: a noun, a name, an adjective used as a noun („der Alte“).
const HEAD_CLASSES: [&str; 3] = ["SUB", "EIG", "ADJ"];

/// Word classes of a lower-case word between a determiner and its head („der alte Wirt“, „das schlafende Dorf“).
const ATTRIBUTE_CLASSES: [&str; 3] = ["ADJ", "PA1", "PA2"];

fn has_class(word: &Wd, classes: &[&str]) -> bool {
    word.an
        .iter()
        .any(|a| classes.iter().any(|class| a.tag.starts_with(class)))
}

fn has_finite(word: &Wd) -> bool {
    word.an.iter().any(|a| tags::finite(&a.tag).is_some())
}

/// The numbers (singular, plural) of the verb's finite readings in the third person.
fn third_person_numbers(verb: &Wd) -> (bool, bool) {
    let finite = fin_list(verb);
    let has = |number: &str| {
        finite
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, number))
    };
    (has("SIN"), has("PLU"))
}

/// The word is a personal pronoun in the nominative whose number, and person where the tag names one, a finite reading of the verb shares
/// („sie“ with „lachte“, „du“ with „weißt“; not „ihr“ with „half“). The dictionary names the person of the second person only. A word that is
/// also an article or a demonstrative („das“, which the dictionary reads as a personal pronoun too) is a determiner, as in the classes of
/// the plan.
pub(super) fn nominative_pronoun_of(word: &Wd, verb: &Wd) -> bool {
    if has_class(word, &["ART", "PRO:DEM"]) {
        return false;
    }
    let forms: Vec<tags::Fin> = verb
        .an
        .iter()
        .filter_map(|a| tags::finite(&a.tag))
        .collect();
    word.an.iter().any(|a| {
        let Some(rest) = a.tag.strip_prefix("PRO:PER:NOM:") else {
            return false;
        };
        let number = rest.split(':').next().unwrap_or("");
        let person = rest
            .split(':')
            .find(|part| matches!(*part, "1" | "2" | "3"))
            .and_then(|part| part.bytes().next());
        forms
            .iter()
            .any(|form| form.number == number && person.is_none_or(|p| p == form.person))
    })
}

/// The determiner or indefinite pronoun at `words[at]` agrees with its head in the nominative, in a number the verb has in the third person
/// (`numbers`: singular, plural). The head is the first capitalised word behind it (lower-case adjectives and participles skipped); without a
/// capitalised head, or with a head without readings, the readings of the determiner alone decide („einer“, „der Zunderweck“).
pub(super) fn determiner_in_nominative(
    words: &[Wd],
    at: usize,
    (singular, plural): (bool, bool),
) -> bool {
    let in_number = |reading: &Lz| (reading.plu && plural) || (!reading.plu && singular);
    let determiner: Vec<Lz> = lz_word(&words[at], &DETERMINER_OR_INDEFINITE)
        .into_iter()
        .filter(|reading| in_number(reading))
        .collect();
    let mut head = at + 1;
    while words
        .get(head)
        .is_some_and(|word| !word.first_upper() && has_class(word, &ATTRIBUTE_CLASSES))
    {
        head += 1;
    }
    let head_readings = words
        .get(head)
        .filter(|word| word.first_upper())
        .map(|word| lz_word(word, &HEAD_CLASSES))
        .unwrap_or_default();
    if head_readings.is_empty() {
        return determiner.iter().any(|reading| reading.kas == 0);
    }
    determiner
        .iter()
        .any(|reading| reading.kas == 0 && head_readings.iter().any(|other| fits(reading, other)))
}

/// What the quotation holds (its words, the first read with the readings of a sentence start): a clause of its own when a lower-case word
/// behind the first one has a finite reading, or when the first word has a finite reading, no noun or name reading of its written form and
/// a second word follows („Komm her“, „Kommst du“; „Ende gut, alles gut“ is a phrase); else a phrase of several words or a single word.
pub(super) fn quotation_class(words: &[Wd]) -> Quotation {
    let Some(first) = words.first() else {
        return Quotation::Word;
    };
    if words[1..]
        .iter()
        .any(|word| !word.first_upper() && has_finite(word))
    {
        return Quotation::Clause;
    }
    let noun_or_name = first.first_upper() && has_class(first, &["SUB", "EIG"]);
    if words.len() >= 2 && has_finite(first) && !noun_or_name {
        return Quotation::Clause;
    }
    if words.len() >= 2 {
        Quotation::Phrase
    } else {
        Quotation::Word
    }
}

/// The class of the word `words[1]` directly behind the full verb `words[0]` (the clause behind the closing mark up to the next mark).
pub(super) fn subject_class(words: &[Wd]) -> Subject {
    let (Some(verb), Some(word)) = (words.first(), words.get(1)) else {
        return Subject::Other;
    };
    // „es“ can stand for the quotation itself, „man“ makes it a mentioned expression (F5c): never a carrier subject (release decision 2).
    if matches!(word.lower().as_ref(), "es" | "man") {
        return Subject::Other;
    }
    if nominative_pronoun_of(word, verb) {
        return Subject::Pronoun;
    }
    if has_class(word, &DETERMINER_OR_INDEFINITE) {
        return if determiner_in_nominative(words, 1, third_person_numbers(verb)) {
            Subject::DeterminerInNominative
        } else {
            Subject::Other
        };
    }
    if !word.first_upper() {
        return Subject::Other;
    }
    if is_name(word) {
        return Subject::Name;
    }
    let nominative = word.an.iter().any(|a| a.tag.contains(":NOM:"));
    if nominative && words.get(2).is_some_and(Wd::first_upper) {
        Subject::TitleAndName
    } else {
        Subject::Other
    }
}

/// Behind a quotation the capitalised word `words[0]` opens a sentence of its own (OG-DE-HINWEIS-0011, release decision 6): (a) a personal
/// pronoun in the nominative and behind it a lower-case finite verb of the same person and number („Sie hob die Hand.“); (b) an article, a
/// demonstrative or a possessive and a capitalised noun that agree in the nominative, in a number of the lower-case finite verb behind them
/// („Der Wirt nickte.“). A name is no such opener: a name in the genitive behind a title („„Der Sturm“ Musters gefiel ihm.“) would pass.
pub(super) fn opens_own_sentence(words: &[Wd]) -> bool {
    let Some(first) = words.first() else {
        return false;
    };
    let lower_finite = |at: usize| {
        words
            .get(at)
            .filter(|word| !word.first_upper() && has_finite(word))
    };
    if lower_finite(1).is_some_and(|verb| nominative_pronoun_of(first, verb)) {
        return true;
    }
    if !has_class(first, &OPENING_DETERMINER) || !words.get(1).is_some_and(Wd::first_upper) {
        return false;
    }
    lower_finite(2)
        .is_some_and(|verb| determiner_in_nominative(words, 0, third_person_numbers(verb)))
}
