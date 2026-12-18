// F5b: a noun group read backwards from its head noun, with its nominative readings. Shared by the copula check
// (copula.rs) and by the readings of a clause opener (kongruenz/clause_opener.rs). No finding is reported here.
use super::p18a::{fits, lz_from_tag, lz_word, word_ok, Lz};
use crate::rules::words::Wd;

/// Word classes of a determiner that can open a noun group.
const DETERMINER_CLASSES: [&str; 4] = ["ART:", "PRO:POS", "PRO:DEM", "PRO:IND"];

/// Longest noun group counted: determiner, two adjectives, noun.
const MAX_GROUP_WORDS: usize = 4;

/// The readings of a noun. Where the lexicon knows the word as a noun of its own, its reading as a nominalised infinitive
/// („das Schulden“ next to „die Schulden“) is not used: it would let any dative or accusative word in front join the group.
fn noun_readings(noun: &Wd) -> Vec<Lz> {
    let lexical = |tag: &str| tag.starts_with("SUB:") && !tag.ends_with(":INF");
    let has_lexical = noun.an.iter().any(|a| lexical(&a.tag));
    let mut readings: Vec<Lz> = Vec::new();
    for a in &noun.an {
        let wanted = if has_lexical {
            lexical(&a.tag)
        } else {
            a.tag.starts_with("SUB:")
        };
        if let Some(reading) = lz_from_tag(&a.tag).filter(|_| wanted) {
            if !readings.contains(&reading) {
                readings.push(reading);
            }
        }
    }
    readings
}

/// The nominative readings of the noun group whose head noun stands at `head`, together with the index of its first word;
/// None when the group has no nominative reading („der hohen Kosten“, „wegen hoher Schulden“).
pub(super) fn nominative_group(
    words: &[Wd],
    head: usize,
    lower_bound: usize,
) -> Option<(usize, Vec<Lz>)> {
    let (start, mut readings) = group_readings(words, head, lower_bound)?;
    readings.retain(|reading| reading.kas == 0);
    (!readings.is_empty()).then_some((start, readings))
}

/// The readings (case, number, gender) of the noun group whose head noun stands at `head`, together with the index of its
/// first word; the group does not reach back beyond `lower_bound`.
/// The group is read backwards from the noun: adjectives, then at most one determiner. A group without a determiner counts
/// too („hohe Kosten“, „Schulden“), and so does a noun that is also a verb form („Mieten“).
/// A word in front belongs to the group when it shares a reading with it in some case. A word that shares none is not part
/// of the group, which then starts behind it („vor allem hohe Kosten“, „unter anderem Schulden“).
pub(super) fn group_readings(
    words: &[Wd],
    head: usize,
    lower_bound: usize,
) -> Option<(usize, Vec<Lz>)> {
    let noun = words.get(head)?;
    if !noun.first_upper() || !word_ok(noun) {
        return None;
    }
    let mut readings = noun_readings(noun);
    let mut start = head;
    while start > lower_bound && head - start + 1 < MAX_GROUP_WORDS {
        let before = &words[start - 1];
        if !word_ok(before) {
            break;
        }
        let adjective = before.an.iter().all(|a| a.tag.starts_with("ADJ:"));
        let determiner = !adjective
            && before.an.iter().any(|a| {
                DETERMINER_CLASSES
                    .iter()
                    .any(|class| a.tag.starts_with(class))
            });
        if !adjective && !determiner {
            break;
        }
        let classes: &[&str] = if adjective {
            &["ADJ:"]
        } else {
            &DETERMINER_CLASSES
        };
        let part = lz_word(before, classes);
        let shared: Vec<Lz> = readings
            .iter()
            .copied()
            .filter(|reading| part.iter().any(|other| fits(other, reading)))
            .collect();
        if shared.is_empty() {
            break;
        }
        readings = shared;
        start -= 1;
        if determiner {
            break;
        }
    }
    (!readings.is_empty()).then_some((start, readings))
}
