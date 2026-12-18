// W7-GrammatikEngine FEHLALARM-RK24N: abbreviation words from the caller.
// A word followed by a full stop that is an abbreviation (Insp., Vors., Verf.) does not end a sentence, so a lower case word behind it is no missing
// capital letter (ORTHO-0001). The core knows the abbreviations of its segmenter list and recognises unpronounceable shapes itself
// (`abbreviation_shape` in families/ortho.rs); the evidence that needs the spelling dictionary (the word is no word but the beginning of one) comes
// from the caller. The JavaScript speller decides (abbreviation-evidence.mjs) and hands the byte spans of the abbreviation words (without the full
// stop) over with `set_abbreviation_spans` (lib.rs). Without spans (older caller, export missing) the shape rule alone applies: the exemption is
// never wider than what the caller asked for. The spans stay set until they are replaced or cleared (empty buffer), like the chat spans; the caller
// sets them before every check (kernel.mjs does, per section, clipped to the section). Buffer format and lookup: span_set.rs.
use std::cell::RefCell;

pub(crate) use super::span_set::parse;

thread_local! {
    /// Byte spans [start, end) of the abbreviation words of the text of the running check, ascending and without overlap.
    static SPANS: RefCell<Vec<(u32, u32)>> = const { RefCell::new(Vec::new()) };
}

/// Replaces the spans (an empty list clears them).
pub(crate) fn set(spans: Vec<(u32, u32)>) {
    SPANS.with(|s| *s.borrow_mut() = spans);
}

/// The byte position lies in an abbreviation word handed over by the caller.
pub(crate) fn contains(position: usize) -> bool {
    SPANS.with(|s| super::span_set::contains(&s.borrow(), position))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contains_follows_the_spans_that_were_set() {
        set(vec![(4, 8)]);
        assert!(!contains(3));
        assert!(contains(4));
        assert!(contains(7));
        assert!(!contains(8));
        set(Vec::new());
        assert!(!contains(5));
    }
}
