// F12 (OG-DE-KOMMA-0043, rule version 2): which words are members of a pair with „aber“ or „jedoch“ between them (RW 2024 § 71 E2: the comma stands
// before „aber“, „jedoch“ between two parts of one series). „aber“ is also a particle of the middle field (grammis, dictionary of connectors,
// „aber“); behind an adverbial of the sentence („Das ist jetzt aber schön.“) it is that particle and the word before it is no member of a series.
use super::super::adverb_classes::{
    ADVERBIAL_ADJECTIVES, COMMENT_ADVERBIALS, MANNER_ADJECTIVES, TEMPORAL_ADVERBIALS,
    VERB_GROUP_ADVERBS, VORFELD_ADV,
};
use super::super::kasus::np::{nom_blockiert, Np};
use super::super::p18a::{fits, is_begleiter, lz_from_tag, lz_word, word_ok, Lz};
use super::super::p19a::pure_verb;
use super::lowercase;
use crate::rules::words::Wd;

/// How sure the word in front of „aber“ is a member of a pair of predicates or adverbs of manner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Member {
    /// An adverb of the sentence, or an adjective that mainly works as one: no pair.
    No,
    /// An adjective that the dictionary or grammis also knows as an adverbial of the sentence: both readings are open.
    Likely,
    /// A predicate, an adverb of manner or an adverb of the verb group.
    Certain,
}

pub(super) fn predicate_member(w: &Wd) -> Member {
    let form = lowercase(w.text);
    let one_of = |class: &[&str]| class.contains(&form.as_ref());
    if one_of(VERB_GROUP_ADVERBS) {
        return Member::Certain;
    }
    if !w.has_tag(|t| t.starts_with("ADJ:PRD"))
        || one_of(COMMENT_ADVERBIALS)
        || one_of(TEMPORAL_ADVERBIALS)
    {
        return Member::No;
    }
    let adverbial = w.has_tag(|t| t.starts_with("ADV"))
        || one_of(ADVERBIAL_ADJECTIVES)
        || (one_of(VORFELD_ADV) && !one_of(MANNER_ADJECTIVES));
    if adverbial {
        Member::Likely
    } else {
        Member::Certain
    }
}

/// An inflected attribute in lower case and nothing else: every reading is an adjective or a participle used as one.
fn attribute(w: &Wd) -> bool {
    word_ok(w)
        && !w.first_upper()
        && w.an.iter().all(|a| {
            ["ADJ:", "PA1:", "PA2:"]
                .iter()
                .any(|class| a.tag.starts_with(class))
        })
        && w.an.iter().any(|a| lz_from_tag(&a.tag).is_some())
}

/// The readings of an attribute: case, number, gender and the declension class behind its determiner (DEF, IND or SOL).
fn attribute_readings<'a>(w: &'a Wd<'_>) -> impl Iterator<Item = (Lz, &'a str)> {
    w.an.iter().filter_map(|a| {
        let class = a
            .tag
            .split(':')
            .find(|part| matches!(*part, "DEF" | "IND" | "SOL"))?;
        Some((lz_from_tag(&a.tag)?, class))
    })
}

/// „ein kleines aber feines Haus“: the word before „aber“ at `i` and the adjective behind it (one adverb or negation may stand between)
/// are attributes of the capitalised noun right behind them: one reading of case, number, gender and declension is shared by both, fits
/// the noun and the determiner of the group. Inside a noun group „aber“ is no particle.
/// An adjective whose noun is left out has the same shape in front of the particle. Often the verb is left out too („…, die junge aber
/// frische Milch“), so a part without a finite verb counts only where it opens the sentence (`opens_sentence`); with a verb see
/// `subject_without_noun`.
pub(super) fn attributive_pair(w: &[Wd], i: usize, opens_sentence: bool) -> bool {
    let left = &w[i - 1];
    if !attribute(left) {
        return false;
    }
    let between = w.get(i + 1).is_some_and(|x| {
        !attribute(x) && x.has_tag(|t| t.starts_with("ADV") || t.starts_with("NEG"))
    });
    let at = i + 1 + usize::from(between);
    let (Some(right), Some(noun)) = (w.get(at), w.get(at + 1)) else {
        return false;
    };
    if !attribute(right) || !word_ok(noun) || !noun.first_upper() {
        return false;
    }
    let first = w[..i - 1]
        .iter()
        .rposition(|x| !attribute(x) && !x.has_tag(|t| t.starts_with("ADV")));
    let determiner = first.map(|d| &w[d]).filter(|x| is_begleiter(x));
    let determined = determiner.map(|x| lz_word(x, &["ART:", "PRO:"]));
    let nouns = lz_word(noun, &["SUB:"]);
    let shared = attribute_readings(left).any(|(reading, class)| {
        attribute_readings(right).any(|(other, its_class)| reading == other && class == its_class)
            && nouns.iter().any(|n| fits(&reading, n))
            && determined
                .as_ref()
                .is_none_or(|readings| readings.iter().any(|d| fits(&reading, d)))
    });
    let start = first.map_or(i - 1, |d| if determiner.is_some() { d } else { d + 1 });
    let verb_outside = w[..start]
        .iter()
        .chain(&w[at + 2..])
        .any(|x| x.any_finite() && pure_verb(x));
    let group = Np {
        start,
        end: at + 2,
        pron: false,
    };
    shared
        && (opens_sentence || verb_outside)
        && !determiner.is_some_and(|d| subject_without_noun(w, &group, d, i - 1, at))
}

/// „Nun hatte die alte aber große Angst.“: the definite determiner and the adjective at `left` can be the subject, whose noun is left out, and
/// the words behind „aber“ (adjective at `right` and noun) an object without an article. Both readings are open where the first two read as
/// a nominative, the other two as an accusative in the strong declension, the clause has no other subject and the group does not open it.
fn subject_without_noun(w: &[Wd], group: &Np, determiner: &Wd, left: usize, right: usize) -> bool {
    const NOMINATIVE: u8 = 0;
    const ACCUSATIVE: u8 = 3;
    let definite = lz_word(determiner, &["ART:DEF", "PRO:DEM"]);
    let subject = attribute_readings(&w[left]).any(|(reading, class)| {
        reading.kas == NOMINATIVE && class == "DEF" && definite.iter().any(|d| fits(&reading, d))
    });
    let nouns = lz_word(&w[right + 1], &["SUB:"]);
    let object = attribute_readings(&w[right]).any(|(reading, class)| {
        reading.kas == ACCUSATIVE && class == "SOL" && nouns.iter().any(|n| fits(&reading, n))
    });
    let opens = w[..group.start]
        .iter()
        .all(|x| x.has_tag(|t| t.starts_with("KON:NEB")));
    subject && object && !opens && !nom_blockiert(w, group)
}
