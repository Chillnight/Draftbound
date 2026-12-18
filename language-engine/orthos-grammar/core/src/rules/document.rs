// W7-GrammatikEngine DETERMINISMUS (Stufe B): document context of the spelling epoch ("Altschreibung").
// Several rules stay silent in texts in the spelling before 1996 (daß, Thür ...). That evidence belongs to the document, not to a single core call:
// the caller splits a job into sections (kernel.mjs), and without a document context every section would only see its own words, so the result would
// depend on the section size. `set_document_evidence` (lib.rs) fixes the evidence for all following checks until it is replaced or cleared. The
// caller derives it once per scene from the whole scene text (old-spelling-evidence.mjs holds the same word lists and rule; a test keeps both in step).
// Without it the evidence is derived from the text of the check (once per check). The evidence is a pure function of a text: no pointer/length
// cache that outlives a check.
//
// Because the evidence applies to a whole scene, it must not be tripped by foreign-language or modern text: only forms that are not a valid word of another
// language or of the modern German dictionary are markers ("That", "Kaiserthum" and the old nouns that are also current surnames or place names are left out),
// and the evidence needs at least MIN_DIFFERENT_FORMS different markers and MIN_OCCURRENCES occurrences (strong evidence as in P13R).
use std::cell::Cell;

/// Unambiguous markers of the spelling before 1996 for the rules of the families KOMMA, KONGRUENZ, ZEICHEN and ORTHO.
const MARKERS: &[&str] = &[
    "daß", "muß", "mußte", "mußten", "müßte", "wußte", "wußten", "gewußt", "läßt", "laß", "faßte",
    "ißt", "naß", "blaß", "paßt", "paßte", "Thür", "Thüre", "Thränen", "thun", "giebt", "sey",
    "gieng", "Cigarre", "Cigarren", "Thaten", "Daß", "Muß",
];

/// Markers that only count in their capitalised form for the plain variant (`Evidence::marks`); `Evidence::marks_lowercase` ignores them.
const CAPITALISED_ONLY: &[&str] = &["Daß", "Muß"];

/// Unambiguous old forms of the second list (`Evidence::strong`).
const STRONG_MARKERS: &[&str] = &[
    "daß", "Daß", "muß", "Muß", "mußte", "mußten", "müßte", "müßten", "wußte", "wußten", "gewußt",
    "läßt", "faßte", "paßte", "Thür", "Thüre", "Thränen", "thun", "giebt", "gieng",
];

/// Threshold: at least this many different markers and this many occurrences in all.
const MIN_DIFFERENT: usize = 2;
const MIN_OCCURRENCES: usize = 3;

/// Counts the markers of one list.
#[derive(Default)]
struct Count<'a> {
    different: Vec<&'a str>,
    total: usize,
}

impl<'a> Count<'a> {
    fn add(&mut self, word: &'a str) {
        self.total += 1;
        if !self.different.contains(&word) {
            self.different.push(word);
        }
    }

    fn met(&self) -> bool {
        self.different.len() >= MIN_DIFFERENT && self.total >= MIN_OCCURRENCES
    }
}

/// Bit values of the flags word of `set_document_evidence`. `PRESENT` marks a set evidence; the word 0 clears it.
pub mod flag {
    pub const MARKS: u32 = 1;
    pub const MARKS_LOWERCASE: u32 = 2;
    pub const STRONG: u32 = 4;
    pub const PRESENT: u32 = 8;
    pub const ALL: u32 = MARKS | MARKS_LOWERCASE | STRONG | PRESENT;
}

/// Evidence of the spelling epoch of a text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Evidence {
    /// Threshold met by the markers of MARKERS.
    pub marks: bool,
    /// Threshold met by the markers of MARKERS that are not capitalised-only.
    pub marks_lowercase: bool,
    /// Threshold met by the markers of STRONG_MARKERS.
    pub strong: bool,
}

impl Evidence {
    /// Derives the evidence from a text. Complexity O(n).
    pub fn from_text(text: &str) -> Evidence {
        let mut marks = Count::default();
        let mut lowercase = Count::default();
        let mut strong = Count::default();
        for word in text.split(|c: char| !c.is_alphabetic()) {
            if MARKERS.contains(&word) {
                marks.add(word);
                if !CAPITALISED_ONLY.contains(&word) {
                    lowercase.add(word);
                }
            }
            if STRONG_MARKERS.contains(&word) {
                strong.add(word);
            }
        }
        Evidence {
            marks: marks.met(),
            marks_lowercase: lowercase.met(),
            strong: strong.met(),
        }
    }

    /// Decodes a flags word of `set_document_evidence`: `Some(None)` clears, `Some(Some(_))` sets, `None` is invalid.
    pub fn from_flags(flags: u32) -> Option<Option<Evidence>> {
        if flags == 0 {
            return Some(None);
        }
        if flags & !flag::ALL != 0 || flags & flag::PRESENT == 0 {
            return None;
        }
        Some(Some(Evidence {
            marks: flags & flag::MARKS != 0,
            marks_lowercase: flags & flag::MARKS_LOWERCASE != 0,
            strong: flags & flag::STRONG != 0,
        }))
    }
}

thread_local! {
    /// Evidence of the document (set_document_evidence); None: it is derived from the text of the check.
    static DOCUMENT: Cell<Option<Evidence>> = const { Cell::new(None) };
    /// Evidence of the text of the running check (cache per check, see begin_check).
    static CHECK: Cell<Option<Evidence>> = const { Cell::new(None) };
}

/// Sets the evidence of the document (set_document_evidence); None clears it.
pub(crate) fn set_document_evidence(evidence: Option<Evidence>) {
    DOCUMENT.with(|d| d.set(evidence));
}

/// Start of a check: drops the cache of the previous check (no result depends on an earlier check).
pub(crate) fn begin_check() {
    CHECK.with(|c| c.set(None));
}

/// Evidence for `text`, the text of the running check: the document's, otherwise that of the text (once per check).
pub(crate) fn evidence(text: &str) -> Evidence {
    if let Some(e) = DOCUMENT.with(|d| d.get()) {
        return e;
    }
    if let Some(e) = CHECK.with(|c| c.get()) {
        return e;
    }
    let e = Evidence::from_text(text);
    CHECK.with(|c| c.set(Some(e)));
    e
}

/// The text shows the spelling before 1996 (all markers).
pub(crate) fn old_spelling(text: &str) -> bool {
    evidence(text).marks
}

/// Like `old_spelling`, without the capitalised-only markers.
pub(crate) fn old_spelling_lowercase(text: &str) -> bool {
    evidence(text).marks_lowercase
}

/// Strong evidence for the spelling before 1996 at document level. With the build-time environment variable ORTHOS_OHNE_EPOCHE (measurement build only)
/// the detection is off.
pub(crate) fn old_spelling_strong(text: &str) -> bool {
    if option_env!("ORTHOS_OHNE_EPOCHE").is_some() {
        return false;
    }
    evidence(text).strong
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evidence_needs_two_different_forms_and_three_occurrences() {
        // One or two old forms do not make a text old; foreign-language and modern text never does.
        assert!(!Evidence::from_text("Er sagte, daß er geht.").marks);
        assert!(!Evidence::from_text("daß daß daß").marks, "one form only");
        assert!(
            !Evidence::from_text("daß muß").marks,
            "two occurrences only"
        );
        assert!(Evidence::from_text("daß muß daß").marks);
        assert!(
            !Evidence::from_text("\"That is not true\", That Rath Thal Theil Noth, That").marks
        );
        assert!(!Evidence::from_text("Er sagte, dass er geht.").marks);
        // The lowercase variant ignores the capitalised-only markers.
        let capital = Evidence::from_text("Daß Muß Daß");
        assert!(capital.marks && !capital.marks_lowercase);
        assert!(Evidence::from_text("daß muß daß").strong);
        assert!(!Evidence::from_text("daß muß").strong);
    }

    #[test]
    fn flags_round_trip_and_reject_invalid_words() {
        assert_eq!(Evidence::from_flags(0), Some(None));
        let all = Evidence::from_flags(flag::ALL)
            .and_then(|e| e)
            .expect("all flags");
        assert!(all.marks && all.marks_lowercase && all.strong);
        let only_present = Evidence::from_flags(flag::PRESENT)
            .and_then(|e| e)
            .expect("present only");
        assert!(!only_present.marks && !only_present.marks_lowercase && !only_present.strong);
        assert_eq!(
            Evidence::from_flags(flag::MARKS),
            None,
            "evidence without the present bit"
        );
        assert_eq!(Evidence::from_flags(flag::ALL | 16), None, "unknown bit");
    }

    #[test]
    fn document_beats_the_text_and_checks_share_nothing() {
        set_document_evidence(None);
        begin_check();
        assert!(old_spelling("Er sagte, daß er muß, daß es so ist."));
        // A new check inherits nothing from the previous one (formerly pointer and length of the text decided).
        begin_check();
        assert!(!old_spelling("Er sagte, dass er geht."));
        set_document_evidence(Some(Evidence::from_text("daß muß daß")));
        assert!(old_spelling("Er sagte, dass er geht."));
        set_document_evidence(None);
        begin_check();
        assert!(!old_spelling("Er sagte, dass er geht."));
    }
}
