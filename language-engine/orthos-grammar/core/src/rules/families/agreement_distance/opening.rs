// The opening of a distance frame: the subject noun phrase that fills its part alone (after an optional coordinator or subjunction).
use super::super::agreement_guards::quantity_or_collective;
use super::super::p18a::{after_komma, is_begleiter, subjekt_ab, word_ok, Subjekt};
use super::super::subject_phrase::{extended_attribute_end, nominative_phrase};
use crate::rules::words::Wd;
use crate::rules::Ctx;

pub(super) const COORDINATORS: &[&str] = &["und", "aber", "denn", "oder", "doch", "sondern"];
pub(super) const LIST_WORDS: &[&str] = &["und", "oder", "sowie", "bzw", "sowohl", "weder", "noch"];

pub(super) struct Opening {
    pub(super) subject: Subjekt,
    /// Index of the first word of the noun phrase within its part.
    pub(super) first: usize,
    /// The part opens with a subjunction: the finite verb closes the verb part.
    pub(super) subordinate: bool,
}

/// A subordinating conjunction (tag KON:UNT). A capitalised sentence-initial form may also be a proper name ("Weil"); a verb, article, pronoun,
/// preposition or noun reading excludes the word (the imperative of "weilen" next to "weil" does not).
pub(super) fn is_subjunction(word: &Wd) -> bool {
    word_ok(word)
        && word.an.iter().any(|a| &*a.tag == "KON:UNT")
        && !word.an.iter().any(|a| {
            ["ART", "PRO", "PRP", "SUB"]
                .iter()
                .any(|class| a.tag.starts_with(class))
                || (a.tag.starts_with("VER") && !a.tag.starts_with("VER:IMP"))
        })
}

pub(super) fn is_coordinator(word: &Wd) -> bool {
    COORDINATORS.contains(&word.lower().as_ref())
        && word.an.iter().any(|a| a.tag.starts_with("KON"))
}

/// The noun phrase with head `head` is the plural form of a name: its head has a proper-noun reading, or a capitalised word without a noun reading
/// (adjective, numeral, unknown word) stands inside it ("Die Vereinigten Staaten", "Die Drei Musketiere", "Die Rolling Stones"). A noun inside is no
/// hint: "Die Kinder der Nachbarn" is an ordinary noun phrase with an attribute.
fn plural_name_like(words: &[Wd], first: usize, head: usize) -> bool {
    let name_head = words
        .get(head)
        .is_some_and(|w| w.an.iter().any(|a| a.tag.starts_with("EIG:")));
    let name_part = words.get(first + 1..head).is_some_and(|inside| {
        inside.iter().any(|w| {
            w.first_upper()
                && !w
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
        })
    });
    name_head || name_part
}

/// Subject of a part that `subjekt_ab` does not open: a noun phrase in the nominative with an adjective in the comparative or an attribute
/// (genitive group or prepositional group) that fills the part ("Die älteren Kinder", "Die Kinder der Nachbarn", "Die Bücher auf dem Tisch").
/// Returns the subject and the index of its head. Quantity expressions and collectives are left out.
fn phrase_subject(words: &[Wd], first: usize) -> Option<(Subjekt, usize)> {
    let (np_end, singular, plural) = nominative_phrase(words, first)?;
    if singular == plural {
        return None;
    }
    if np_end != words.len() && extended_attribute_end(words, np_end) != Some(words.len()) {
        return None;
    }
    let head = np_end.checked_sub(1)?;
    // Like subjekt_ab: a substantivised adjective ("ein Reisender") or a noun phrase opened by an indefinite pronoun ("alle", "viele", "manche"; the
    // distributive "jeder") is no sure subject, only a definite or indefinite article, a possessive or a demonstrative opens the phrase.
    let substantivised = words.get(head).is_some_and(|w| {
        w.an.iter()
            .any(|a| a.tag.starts_with("SUB:") && a.tag.ends_with(":ADJ"))
    });
    let opened_by_determiner = words.get(first).is_some_and(|w| {
        w.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
        })
    });
    if substantivised
        || !opened_by_determiner
        || words.get(head).is_some_and(quantity_or_collective)
    {
        return None;
    }
    let subject = Subjekt {
        ende: words.len(),
        person: b'3',
        zahl: if plural { "PLU" } else { "SIN" },
    };
    Some((subject, head))
}

pub(super) fn opening(ctx: &Ctx, words: &[Wd]) -> Option<Opening> {
    let first_word = words.first()?;
    let subordinate = is_subjunction(first_word);
    let first = usize::from(subordinate || is_coordinator(first_word));
    if !subordinate && after_komma(ctx, words) {
        return None;
    }
    let (subject, head_index) =
        match subjekt_ab(words, first).filter(|s| s.ende == words.len() && s.person == b'3') {
            Some(subject) => (subject, words.len() - 1),
            None => phrase_subject(words, first)?,
        };
    // Names of states, bands and works have a plural form and take the verb in the singular when the apposition is singular ("Die Philippinen, ein
    // Inselstaat, liegt ...", "Die Beatles, eine Band aus Liverpool, ist ..."): sense agreement, no mismatch. The lexicon reading alone cannot tell them
    // from ordinary plurals; the construct decides (see plural_name_like and the singular apposition in frame.rs).
    if subject.zahl == "PLU" && plural_name_like(words, first, head_index) {
        return None;
    }
    // A bare plural noun is a vocative candidate ("Kinder, die dort spielen, kommt herein!"), "Ihr" a possible address.
    let head = words.get(first)?;
    let named = head.first_upper() && head.an.iter().any(|a| a.tag.starts_with("EIG:"));
    if head.lower() == "ihr" || !(is_begleiter(head) || named) {
        return None;
    }
    Some(Opening {
        subject,
        first,
        subordinate,
    })
}
