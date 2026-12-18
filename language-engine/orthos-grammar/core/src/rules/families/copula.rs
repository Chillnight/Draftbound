// F5b: copula with a predicative noun group. F5c: one function answers the copula question of the subject-verb check
// for DB-DE-AGREE-0001 (rules/agree.rs) and OG-DE-KONGRUENZ-0029/-0038/-0039 (check_verb_id in p18a.rs).
// Norm: grammis, Systematische Grammatik, „Korrespondenz zwischen Prädikativkomplement im Nominativ und finitem Verb“
// (/systematische-grammatik/1628): the verb follows the subject („Ihre Enkel waren übers Wochenende Gast bei ihr.“), and with
// a singular subject the singular is used only if the equated noun is singular too. So a singular group next to a plural one
// takes the plural verb („Der Grund waren hohe Kosten.“), and a singular copula with one plural nominative group is wrong
// whichever group is the subject („Die Schulden bleibt ein Problem.“). grammis „Subjekt und finites Verb“
// (/systematische-grammatik/1626): a quantity subject led by a numeral takes the number its predicative steers („Hundert Euro
// ist eine stolze Summe.“, „Zehn Pfund Fisch ist mir zu viel.“).
use super::noun_group::{group_readings, nominative_group};
use super::ortho::numeral_adjective::is_numeral_adjective;
use super::p18a::{word_ok, Lz};
use crate::rules::tags::{time_measure, ver_inf_or_eiz};
use crate::rules::words::{fin_list, number_is, person_is, An, Wd};

/// The copula verbs in the narrow sense (grammis, „Kopulaverb“): a closed class of three lemmas.
const COPULA_LEMMAS: [&str; 3] = ["sein", "werden", "bleiben"];

/// Coordinators that join two nouns of one group („Herr und Frau Muster“).
const NOUN_COORDINATORS: [&str; 2] = ["und", "oder"];

/// F5c (C2): the quantity word „genug“ next to the forms of the numeral adjectives „viel“ and „wenig“ (§ 58 (5)). As the
/// predicative of a quantity subject it steers the verb like them (grammis /1626). A closed class of one word.
const QUANTITY_WORD: &str = "genug";

/// The degree particle in front of a quantity word („zu viel“, „zu wenig“).
const DEGREE_PARTICLE: &str = "zu";

/// Numerals that lead a plural group (lower case); the same class as `ZAHLWOERTER` in p18a.rs.
const NUMERALS: [&str; 14] = [
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "hundert",
];

/// What the copula says about a subject-verb mismatch (F5c section 2).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum CopulaAnswer {
    /// No copula clause, or one the copula does not decide: the guards of the rule answer as before. For a plural copula
    /// the broad guard of OG-DE-KONGRUENZ-0029 then counts no bare noun that measures a predicative (`plural_copula`).
    Guards,
    /// The verb agrees with a predicative group (plural copula) or with a quantity subject (C2): no finding.
    Agrees,
    /// A singular copula behind a plural first group in the narrow frame of section 2 (b): an error even where a guard of
    /// the rule speaks against it. There the finding is a likely error; where no guard speaks against it, it keeps the
    /// level of the base.
    Error,
    /// A numeral-led first group with a bare singular noun as the predicative (C2): at most a likely error.
    LikelyAtMost,
}

/// The clause the copula reads: the words of the clause part, the finite verb, the subject (`subject_from..subject_to`)
/// and the words behind an insertion that two commas or two dashes bound behind the part of the verb (empty when there is
/// none). `further_group_behind_verb` is false where the predicative does not follow the verb (subordinate clause): the
/// narrow error frame of (b) is then never answered.
pub(crate) struct CopulaClause<'c, 'w> {
    pub(crate) text: &'c str,
    pub(crate) words: &'c [Wd<'w>],
    pub(crate) verb: usize,
    pub(crate) subject_from: usize,
    pub(crate) subject_to: usize,
    pub(crate) behind_insertion: &'c [Wd<'w>],
    pub(crate) further_group_behind_verb: bool,
}

/// The word has a finite reading of a copula verb.
fn is_copula(verb: &Wd) -> bool {
    fin_list(verb)
        .iter()
        .any(|a| COPULA_LEMMAS.contains(&&*a.lemma))
}

/// The finite readings of the copula in the third person: (plural, singular).
fn third_person_numbers(verb: &Wd) -> (bool, bool) {
    let fin = fin_list(verb);
    (
        fin.iter()
            .any(|a| person_is(a, b'3') && number_is(a, "PLU")),
        fin.iter()
            .any(|a| person_is(a, b'3') && number_is(a, "SIN")),
    )
}

/// The verb at `verb` is a plural form of „sein“, „werden“ or „bleiben“.
pub(crate) fn plural_copula(words: &[Wd], verb: usize) -> bool {
    words
        .get(verb)
        .is_some_and(|word| is_copula(word) && third_person_numbers(word).0)
}

/// A reading of an infinitive or a participle of a verb other than the copula.
fn other_verb_nonfinite(reading: &An) -> bool {
    reading.tag.starts_with("VER:")
        && (ver_inf_or_eiz(&reading.tag) || reading.tag.contains("PA2"))
        && !COPULA_LEMMAS.contains(&&*reading.lemma)
}

/// A copula clause (guide F5c section 2): no lower-case word of the clause is an infinitive or a participle of another
/// verb („Die Kinder wird eine Lehrerin unterrichten.“ is a future tense, not a copula clause).
fn copula_clause(words: &[Wd], verb: usize) -> bool {
    !words.iter().enumerate().any(|(i, word)| {
        i != verb && !word.first_upper() && word.an.iter().any(other_verb_nonfinite)
    })
}

fn is_preposition(word: &Wd) -> bool {
    word.an.iter().any(|a| a.tag.starts_with("PRP"))
}

/// A determiner reading: article, possessive, demonstrative or indefinite pronoun.
fn is_determiner(word: &Wd) -> bool {
    word.an.iter().any(|a| {
        ["ART:", "PRO:POS", "PRO:DEM", "PRO:IND"]
            .iter()
            .any(|class| a.tag.starts_with(class))
    })
}

/// The word leads a group as a numeral: a number from 2 or a numeral of the class.
fn numeral_led(word: &Wd) -> bool {
    (word.number && word.text.parse::<u64>().is_ok_and(|n| n >= 2))
        || NUMERALS.contains(&word.lower().as_ref())
}

/// A form of „viel“ or „wenig“, or „genug“ (C2).
fn quantity_word(word: &Wd) -> bool {
    let lower = word.lower();
    lower == QUANTITY_WORD
        || (is_numeral_adjective(&lower)
            && (lower.starts_with("viel") || lower.starts_with("wenig")))
}

/// An adjective in its predicative form or a participle of another verb than the copula.
fn predicative(word: &Wd) -> bool {
    word.an.iter().any(|a| {
        (a.tag.starts_with("ADJ:PRD") || a.tag.starts_with("PA2:PRD"))
            && !COPULA_LEMMAS.contains(&&*a.lemma)
    })
}

/// Only white space stands between the two words (no comma, no other mark).
fn directly_followed(text: &str, word: &Wd, next: &Wd) -> bool {
    text.get(word.end as usize..next.start as usize)
        .is_some_and(|gap| !gap.is_empty() && gap.chars().all(char::is_whitespace))
}

/// The readings of the word at `at` when it is a bare noun: a noun group that starts and ends at this word (no determiner,
/// no adjective).
fn bare_noun_readings(words: &[Wd], at: usize, lower_bound: usize) -> Option<Vec<Lz>> {
    group_readings(words, at, lower_bound)
        .filter(|(group_start, _)| *group_start == at)
        .map(|(_, readings)| readings)
}

/// Two nouns of one group stand in the same case and number („Frau Muster“, „Herr und Frau“).
fn share_case_and_number(first: &[Lz], second: &[Lz]) -> bool {
    first
        .iter()
        .any(|a| second.iter().any(|b| a.kas == b.kas && a.plu == b.plu))
}

/// The noun group `start..=head` stands inside a prepositional group: directly behind the preposition, or as a bare noun in
/// close apposition to the bare noun before it („bei Herr Muster“), also across a coordination of such nouns („bei Herr und
/// Frau Muster“). The nouns of such a chain share a case and a number; a noun that shares none with the noun before it is a
/// constituent of its own („nach Kriegsende Schulden“), and so is a group with a determiner or an adjective („nach dem Krieg
/// die Schulden“) or a noun behind such a group („nach dem Krieg Schulden“).
fn inside_prepositional_group(words: &[Wd], start: usize, head: usize, lower_bound: usize) -> bool {
    if start > 0 && is_preposition(&words[start - 1]) {
        return true;
    }
    if start != head {
        return false;
    }
    let Some(mut readings) = bare_noun_readings(words, head, lower_bound) else {
        return false;
    };
    let mut first = head;
    while first > lower_bound && first > 0 {
        let mut before = first - 1;
        if is_preposition(&words[before]) {
            return true;
        }
        if NOUN_COORDINATORS.contains(&words[before].lower().as_ref()) {
            if before <= lower_bound {
                return false;
            }
            before -= 1;
        }
        let Some(readings_before) = bare_noun_readings(words, before, lower_bound) else {
            return false;
        };
        if !share_case_and_number(&readings_before, &readings) {
            return false;
        }
        readings = readings_before;
        first = before;
    }
    false
}

/// The copula verbs whose non-finite forms only close the verb group behind a predicative („eine Hilfe gewesen“, „eine Hilfe
/// geworden“). „bleiben“ is left out: it is a full verb too, and its participle then needs no predicative („Die Wochenenden
/// ist der Vater geblieben.“).
const VERB_GROUP_REST_LEMMAS: [&str; 2] = ["sein", "werden"];

/// A non-finite form of „sein“ or „werden“: the rest of the verb group behind the predicative.
fn verb_group_rest(word: &Wd) -> bool {
    word.an.iter().any(|a| {
        VERB_GROUP_REST_LEMMAS.contains(&&*a.lemma)
            && a.tag.starts_with("VER:")
            && (ver_inf_or_eiz(&a.tag) || a.tag.contains("PA2"))
    })
}

/// The word at `at` closes its clause part: only the rest of the verb group follows it.
fn closes_the_part(words: &[Wd], at: usize) -> bool {
    words.iter().skip(at + 1).all(verb_group_rest)
}

/// A word that cannot be the predicate of the clause („war nicht die Lösung“, „war immer eine Hilfe“, „war ihm eine
/// Freude“): the negation particle or an adverb of time (it has these readings only, next to a reading as a verb
/// particle), or a personal or reflexive pronoun with a dative reading and no nominative one.
fn no_predicate(word: &Wd) -> bool {
    if word.an.is_empty() {
        return false;
    }
    let negation_or_time = word
        .an
        .iter()
        .all(|a| a.tag.starts_with("NEG") || &*a.tag == "ADV:TMP" || &*a.tag == "ZUS")
        && word.an.iter().any(|a| &*a.tag != "ZUS");
    let object_pronoun = word.an.iter().all(|a| {
        (a.tag.starts_with("PRO:PER:") || a.tag.starts_with("PRO:REF:")) && !a.tag.contains(":NOM")
    }) && word.an.iter().any(|a| a.tag.contains(":DAT"));
    negation_or_time || object_pronoun
}

/// A predicative adjective or participle follows the word at `at` directly.
fn predicative_follows(text: &str, words: &[Wd], at: usize) -> bool {
    words
        .get(at + 1)
        .is_some_and(|next| directly_followed(text, &words[at], next) && predicative(next))
}

/// The bare noun at `head` is the measure of the predicative behind it, not a predicative itself: an adjective in its
/// predicative form or a participle follows directly („Kilometer entfernt“, „Meter hoch“), or a degree adverb with such an
/// adjective behind it („Zentimeter zu kurz“). Only a noun without a determiner and without an adjective is read this way.
/// F5c: an adverb alone makes no measure any more („Der Grund waren Schulden damals.“ has a predicative noun). The
/// participle of a copula verb closes the verb group and says nothing about the noun („Der Grund sind Schulden gewesen.“);
/// a word that is also a conjunction or a preposition opens the next group („Soldaten wie er“, „Schulden bei der Bank“),
/// unless a predicative adjective follows it directly: then it is the degree adverb of that adjective.
/// Also asked by the broad guard of OG-DE-KONGRUENZ-0029 in a plural copula clause (agreement_guards.rs).
pub(crate) fn measure_of_a_predicative(
    text: &str,
    words: &[Wd],
    start: usize,
    head: usize,
) -> bool {
    if start != head {
        return false;
    }
    let Some(next) = words.get(head + 1) else {
        return false;
    };
    if !directly_followed(text, &words[head], next) {
        return false;
    }
    let adverb = next.an.iter().any(|a| a.tag.starts_with("ADV"));
    let copula_participle = next
        .an
        .iter()
        .any(|a| COPULA_LEMMAS.contains(&&*a.lemma) && a.tag.contains("PA2"));
    let conjunction = next.an.iter().any(|a| a.tag.starts_with("KON"));
    let degree_adverb = adverb && predicative_follows(text, words, head + 1);
    let opens_prepositional_group = is_preposition(next) && !degree_adverb;
    (predicative(next) || degree_adverb)
        && !copula_participle
        && !conjunction
        && !opens_prepositional_group
}

/// The noun group with its head at `head` is a predicative in the plural: a nominative plural reading, not inside a
/// prepositional group, not the measure of a predicative, and no time measure directly before a predicative adjective or
/// participle („zwei Wochen krank“). F5c (e): a time measure counts like any other group elsewhere („Die Strafe waren drei
/// Stunden.“).
fn plural_predicative_at(text: &str, words: &[Wd], head: usize, lower_bound: usize) -> bool {
    if time_measure(words[head].text) && predicative_follows(text, words, head) {
        return false;
    }
    let Some((start, readings)) = nominative_group(words, head, lower_bound) else {
        return false;
    };
    readings.iter().any(|reading| reading.plu)
        && !inside_prepositional_group(words, start, head, lower_bound)
        && !measure_of_a_predicative(text, words, start, head)
}

/// F5b (R1-3) with the changes of F5c: the clause holds a second noun group outside the subject that is a predicative in
/// the plural, or such a group stands behind an insertion that two commas or two dashes bound (c); the insertion itself is
/// not searched. Not counted: a genitive group („Der Grund waren hoher Kosten.“ has no nominative reading), a group inside
/// a prepositional group, a bare noun that measures the predicative behind it, a time measure before a predicative.
fn plural_predicative_group(clause: &CopulaClause) -> bool {
    let words = clause.words;
    let in_part = (0..words.len()).any(|head| {
        if head == clause.verb || (clause.subject_from..clause.subject_to).contains(&head) {
            return false;
        }
        // The group must not reach back over the verb or into the subject.
        let lower_bound = if head > clause.verb {
            clause.verb + 1
        } else if head >= clause.subject_to {
            clause.subject_to
        } else {
            0
        };
        plural_predicative_at(clause.text, words, head, lower_bound)
    });
    in_part
        || (0..clause.behind_insertion.len())
            .any(|head| plural_predicative_at(clause.text, clause.behind_insertion, head, 0))
}

/// A word with a nominative pronoun reading (personal, indefinite, demonstrative, relative pronoun; also „man“, „jeder“,
/// „das“).
fn nominative_pronoun(word: &Wd) -> bool {
    word.an.iter().any(|a| {
        ["PRO:PER", "PRO:IND", "PRO:DEM", "PRO:REL"]
            .iter()
            .any(|class| a.tag.starts_with(class))
            && a.tag.contains(":NOM")
    })
}

/// F5c section 2 (b) with the limits of the release (C1, decision 2): a singular copula behind a plural first group is an
/// error in this narrow frame only. The first group has a determiner, is no time measure and is not led by a numeral;
/// exactly one further group with a nominative reading follows the verb, outside a prepositional group, and all its words
/// are known; no pronoun with a nominative reading stands on its own in the clause (it can be the subject: „Die Sorgen war
/// er los.“); the further group closes the clause as the predicative, and nothing else in the clause can be the predicate
/// (the first group can be a dative, an object or an adverbial of time: „Die Kinder war eine Lehrerin egal.“, „Die Ferien
/// war die Familie am Meer.“); no name, declared word or unknown capitalised word follows the verb.
fn singular_copula_error(clause: &CopulaClause) -> bool {
    let words = clause.words;
    let subject = clause.subject_from..clause.subject_to;
    let Some(first) = words.get(clause.subject_from) else {
        return false;
    };
    if !is_determiner(first) || numeral_led(first) {
        return false;
    }
    let first_noun = words[subject.clone()]
        .iter()
        .find(|w| w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")));
    if first_noun.is_none_or(|noun| time_measure(noun.text)) {
        return false;
    }
    let behind = |i: usize| i > clause.verb && !subject.contains(&i);
    if words.iter().enumerate().any(|(i, w)| {
        behind(i)
            && (w.declared
                || w.an.iter().any(|a| a.tag.starts_with("EIG"))
                || (w.first_upper() && w.an.is_empty()))
    }) {
        return false;
    }
    // The groups behind the verb (in the inversion behind the subject): every word they cover is part of a group, so a
    // pronoun there is a determiner, not a pronoun on its own.
    let lower_bound = if clause.subject_from > clause.verb {
        clause.subject_to
    } else {
        clause.verb + 1
    };
    let mut covered = vec![false; words.len()];
    let mut nominative_groups: Vec<(usize, usize)> = Vec::new();
    for head in lower_bound..words.len() {
        let noun = &words[head];
        if !noun.first_upper() || !noun.an.iter().any(|a| a.tag.starts_with("SUB:")) {
            continue;
        }
        let Some((start, _)) = group_readings(words, head, lower_bound) else {
            continue;
        };
        for slot in covered.iter_mut().take(head + 1).skip(start) {
            *slot = true;
        }
        if nominative_group(words, head, lower_bound).is_some()
            && !inside_prepositional_group(words, start, head, lower_bound)
        {
            nominative_groups.push((start, head));
        }
    }
    if words.iter().enumerate().any(|(i, w)| {
        i != clause.verb && !subject.contains(&i) && !covered[i] && nominative_pronoun(w)
    }) {
        return false;
    }
    let [(start, head)] = nominative_groups[..] else {
        return false;
    };
    // The further group is the predicative only where nothing else in the clause can be the predicate. With a prepositional
    // group, an adverb or a predicative adjective next to it the group can be the subject and the first group an adverbial
    // accusative of time („Die Nächte war der Wächter allein auf dem Turm.“, „Die Wochenenden war dort ein Markt.“): the
    // group closes the clause, and before it stand only words that are no predicate: between the verb and the group, and in
    // the inversion also before the verb („Dort ist die Wochenenden ein Markt.“). The clause does not close where it goes on
    // behind an insertion („Die Ferien war die Familie, wie jedes Jahr, am Meer.“).
    let inversion = clause.subject_from > clause.verb;
    let outside_the_groups = |i: usize| {
        !subject.contains(&i)
            && !(start..=head).contains(&i)
            && (i > clause.verb || (inversion && i < clause.verb))
    };
    words[start..=head].iter().all(word_ok)
        && closes_the_part(words, head)
        && clause.behind_insertion.is_empty()
        && words
            .iter()
            .enumerate()
            .take(head)
            .all(|(i, w)| !outside_the_groups(i) || no_predicate(w))
}

/// F5c (C2, decision 3 of the release of stage A): a numeral-led first group with a singular copula. Silent where the
/// predicate is a quantity word („viel“, „wenig“, „genug“, also behind „zu“) or a singular noun with a nominative reading
/// outside a prepositional group that has a determiner or a quantity word before it („eine Menge“, „viel Geld“, „ein weiter
/// Weg“): the predicative steers the verb. A bare singular noun as the predicative is at most a likely error („Hundert Euro
/// ist Wucher.“ is correct, „Zwei Männer ist Lehrer.“ is wrong, and the form does not separate them). Else the guards.
fn quantity_subject_answer(clause: &CopulaClause) -> CopulaAnswer {
    let words = clause.words;
    let mut at = clause.verb + 1;
    // A dative pronoun may stand between the verb and the predicative („ist mir zu viel“).
    if words
        .get(at)
        .is_some_and(|w| w.an.iter().any(|a| a.tag.starts_with("PRO:PER:DAT")))
    {
        at += 1;
    }
    if words.get(at).is_some_and(|w| w.lower() == DEGREE_PARTICLE)
        && words.get(at + 1).is_some_and(quantity_word)
    {
        at += 1;
    }
    let Some(predicate) = words.get(at) else {
        return CopulaAnswer::Guards;
    };
    let noun_at = |i: usize| {
        words.get(i).is_some_and(|w| {
            w.first_upper() && word_ok(w) && w.an.iter().any(|a| a.tag.starts_with("SUB:NOM:SIN"))
        })
    };
    if quantity_word(predicate) {
        // The quantity word is the predicate where it measures the singular noun behind it („viel Geld“) or closes the
        // clause part („zu viel“, „genug“). Before another predicative it is only the degree word of that one („viel zu
        // laut“, „viel älter“, „wenig erfreulich“), and the predicative does not steer the verb: the guards answer.
        return if noun_at(at + 1) || closes_the_part(words, at) {
            CopulaAnswer::Agrees
        } else {
            CopulaAnswer::Guards
        };
    }
    if is_preposition(predicate) {
        return CopulaAnswer::Guards;
    }
    // A singular noun group: the head behind a determiner and words with an adjective reading („ein weiter Weg“).
    let mut head = at;
    if is_determiner(predicate) {
        head += 1;
    }
    while words
        .get(head)
        .is_some_and(|w| !w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("ADJ:")))
        && head < at + 3
    {
        head += 1;
    }
    if !noun_at(head) {
        return CopulaAnswer::Guards;
    }
    if is_determiner(predicate) {
        CopulaAnswer::Agrees
    } else {
        CopulaAnswer::LikelyAtMost
    }
}

/// F5c section 2: the one answer of the copula for the subject-verb check of DB-DE-AGREE-0001 and OG-DE-KONGRUENZ-0029,
/// -0038 and -0039, asked after the rule has found a verb that does not fit its subject.
/// - Plural copula: the verb agrees when a predicative group in the plural follows (F5b R1-3, with the changes of F5c (c),
///   (d), (e)); else the guards.
/// - Singular copula in a copula clause behind a numeral-led first group: C2 (`quantity_subject_answer`).
/// - Singular copula in a copula clause behind another plural first group: an error in the narrow frame of (b)
///   (`singular_copula_error`); else the guards.
pub(crate) fn copula_answer(clause: &CopulaClause) -> CopulaAnswer {
    let Some(verb) = clause.words.get(clause.verb) else {
        return CopulaAnswer::Guards;
    };
    if !is_copula(verb) {
        return CopulaAnswer::Guards;
    }
    let (plural, singular) = third_person_numbers(verb);
    if plural {
        return if plural_predicative_group(clause) {
            CopulaAnswer::Agrees
        } else {
            CopulaAnswer::Guards
        };
    }
    if !singular || !copula_clause(clause.words, clause.verb) {
        return CopulaAnswer::Guards;
    }
    let Some(first) = clause.words.get(clause.subject_from) else {
        return CopulaAnswer::Guards;
    };
    if numeral_led(first) {
        return if clause.subject_to <= clause.verb {
            quantity_subject_answer(clause)
        } else {
            CopulaAnswer::Guards
        };
    }
    if clause.further_group_behind_verb && singular_copula_error(clause) {
        CopulaAnswer::Error
    } else {
        CopulaAnswer::Guards
    }
}
