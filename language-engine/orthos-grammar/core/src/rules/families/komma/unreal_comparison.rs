// F12 (OG-DE-KOMMA-0040, rule version 2): the unreal comparison behind its main clause without the comma (RW 2024 § 73 E1, E5 (1) „Er rannte, als ob
// es um sein Leben ginge.“). Two forms: „als“ and right behind it a finite subjunctive („Er tat als wäre nichts geschehen“; grammis,
// dictionary of connectors, „als“, 407056: the clause is subjunctive with the verb in second place), and „als ob“, „als wenn“, „wie wenn“ with the
// verb at the end (407165). Both subjunctives are possible (grammis, "Kontrafaktische Vergleichssätze", 1001). Behind „so“ and „fast“ the comma may
// stand one word earlier (E5 (2) and (3)), so the finding is a likely error.
// Pure: the words of one part and an index in, the place out.
use super::hilfe::subjektpronomen;
use super::lowercase;
use crate::rules::clause::clearly_finite;
use crate::rules::tags::{self, Fin};
use crate::rules::words::Wd;

/// The place of the missing comma: behind the word at `anchor`, in front of `conjunction`.
pub(super) struct Place {
    pub(super) anchor: usize,
    pub(super) conjunction: String,
    pub(super) structure: &'static str,
}

/// The unreal comparison that begins with the word at `i` („als“ or „wie“ in lower case). Complexity O(w · K) with w words of the part and
/// K readings per word.
pub(super) fn missing_comma(w: &[Wd], i: usize) -> Option<Place> {
    let anchor = i.checked_sub(1)?;
    let (particle, next) = (&w[i], w.get(i + 1)?);
    if !matches!(particle.text, "als" | "wie") || !behind_main_clause(w, i) || no_anchor(&w[anchor])
    {
        return None;
    }
    let behind = &w[i + 2..];
    if particle.text == "als" && !next.first_upper() && subjunctive_clause(next, behind) {
        return Some(Place {
            anchor,
            conjunction: particle.text.to_string(),
            structure: "als-subjunctive",
        });
    }
    let subjunction = matches!(
        (particle.text, next.text),
        ("als", "ob" | "wenn") | ("wie", "wenn")
    );
    let verb_at_the_end = behind.len() >= 2
        && behind
            .last()
            .is_some_and(|last| !last.first_upper() && last.any_finite());
    (subjunction && verb_at_the_end).then(|| Place {
        anchor,
        conjunction: format!("{} {}", particle.text, next.text),
        structure: "als-ob",
    })
}

/// A word with a finite reading stands in the part before the comparison: the clause follows its main clause. A clause in front („Und als hätte
/// er es geahnt, …“) and one behind a mark of its own („…, fast als hätte er …“) have none.
fn behind_main_clause(w: &[Wd], i: usize) -> bool {
    w[..i]
        .iter()
        .enumerate()
        .any(|(k, x)| x.any_finite() && (k == 0 || !x.first_upper()))
}

/// The word before the comparison belongs to what follows it: a coordinator, a bare preposition or conjunction, an article.
fn no_anchor(w: &Wd) -> bool {
    const COORDINATORS: [&str; 9] = [
        "aber",
        "beziehungsweise",
        "bzw",
        "denn",
        "doch",
        "oder",
        "sondern",
        "sowie",
        "und",
    ];
    let only = |classes: &[&str]| {
        !w.an.is_empty() && w.an.iter().all(|a| tags::any_prefix(&a.tag, classes))
    };
    COORDINATORS.contains(&&*lowercase(w.text)) || only(&["PRP", "KON"]) || only(&["ART"])
}

/// The word behind „als“ is a finite verb and nothing else (no participle, infinitive, adjective or adverb: „als gedacht“, „als nötig“) with a
/// subjunctive reading, and a subject that agrees with it stands behind it. A preterite that is the subjunctive as well counts („als hörte ich“).
fn subjunctive_clause(verb: &Wd, behind: &[Wd]) -> bool {
    if !clearly_finite(verb) {
        return false;
    }
    let readings: Vec<Fin> = verb
        .an
        .iter()
        .filter_map(|a| tags::finite(&a.tag))
        .filter(|f| matches!(f.tense, "KJ1" | "KJ2"))
        .collect();
    let agrees = |person: u8, number: &str| {
        readings
            .iter()
            .any(|f| f.person == person && f.number == number)
    };
    let pronoun_agrees = |w: &Wd| {
        subject_pronoun(w).map(|pairs| pairs.iter().any(|&(person, number)| agrees(person, number)))
    };
    // A subject pronoun right behind the verb is the subject: it agrees, or there is no such clause. „ihr“ in front of a noun is a possessive.
    let possessive = behind.first().is_some_and(|x| x.text == "ihr")
        && behind.get(1).is_some_and(Wd::first_upper)
        && !agrees(b'2', "PLU");
    if let Some(verdict) = behind
        .first()
        .filter(|_| !possessive)
        .and_then(pronoun_agrees)
    {
        return verdict;
    }
    behind.iter().any(|w| {
        pronoun_agrees(w) == Some(true)
            || ["SIN", "PLU"]
                .iter()
                .any(|number| agrees(b'3', number) && nominative(w, number))
            || (w.first_upper() && w.an.is_empty())
    })
}

/// Person and number of a subject pronoun in lower case, „man“ included.
fn subject_pronoun(w: &Wd) -> Option<&'static [(u8, &'static str)]> {
    if w.text == "man" {
        return Some(&[(b'3', "SIN")]);
    }
    subjektpronomen(w)
}

/// A reading in the nominative of this number in a word class that can form a subject.
fn nominative(w: &Wd, number: &str) -> bool {
    w.an.iter().any(|a| {
        tags::any_prefix(&a.tag, &["SUB", "EIG", "PRO", "ART", "ADJ", "PA1", "PA2"])
            && a.tag
                .split(':')
                .skip_while(|part| *part != "NOM")
                .nth(1)
                .is_some_and(|part| part == number)
    })
}
