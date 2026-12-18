// F8b: the spans of direct speech from the caller.
// "Is this position direct speech" is answered in one place: the speech run of the JavaScript side (dialect-dialogue.mjs). The caller hands its spans
// over with `set_speech_spans` (lib.rs): byte spans [start, end) of the text of the following checks, the quotation marks outside the span. Buffer
// format and lookup: span_set.rs.
//
// Three states. Not set (after `init` and after `clear_speech_spans`; an older caller never sets them): the kernel pairs the marks itself, as before
// F8b. Set and empty: the text holds no speech of the run. Set with spans: see `apply`.
//
// The flag is additive. With the spans set, a token carries `IN_SPEECH` when it lies in a span of the run, or in a closed outer pair of the kernel's
// own pairing (segment/dialogue.rs) that no straight mark opens. The pairing reads more speech than the run in a few forms (a quotation with the same
// marks inside a speech, a pair over a line break inside a paragraph), and a word that is speech today stays speech. A pair that a straight mark opens
// follows the run alone: the pairing has no rule for the position of a straight mark and none for the inch sign, the run has both.
//
// The dialogue segments (speech and carrier clause) stay with the pairing of the kernel; the export `segment` does not read the spans.
use crate::contract::{token_flags, Segmentation};
use std::cell::RefCell;

pub(crate) use super::span_set::parse;

thread_local! {
    /// `None`: not set. `Some`: the byte spans [start, end) of the speech of the text of the running check, ascending and without overlap.
    static SPANS: RefCell<Option<Vec<(u32, u32)>>> = const { RefCell::new(None) };
}

/// Sets the spans (an empty list says that the text holds no speech of the run).
pub(crate) fn set(spans: Vec<(u32, u32)>) {
    SPANS.with(|s| *s.borrow_mut() = Some(spans));
}

/// Back to "not set": the kernel pairs the marks itself.
pub(crate) fn clear() {
    SPANS.with(|s| *s.borrow_mut() = None);
}

/// The token span [start, end) lies strictly inside one of the pairs (ascending, not overlapping; binary search).
fn inside_pair(pairs: &[(u32, u32)], start: u32, end: u32) -> bool {
    let index = pairs.partition_point(|&(open, _)| open < start);
    index > 0 && end < pairs[index - 1].1
}

/// Applies the spans of the caller to the segmentation of the running check; without spans nothing changes. `text` is the text the segmentation was
/// made of; `original` maps a byte position of that text to the position in the text as the caller handed it over (the identity unless the check runs
/// on the NFC form), because the spans are positions of the text as handed over.
/// Complexity O(n log p) over the tokens, with p spans or pairs.
pub(crate) fn apply(seg: &mut Segmentation, text: &str, original: impl Fn(u32) -> u32) {
    SPANS.with(|s| {
        let spans = s.borrow();
        let Some(spans) = spans.as_ref() else {
            return;
        };
        // The closed outer pairs of the own pairing that a straight mark opens (quote_start is the opening mark, quote_end the end of the closing mark).
        let straight: Vec<(u32, u32)> = seg
            .dialogues
            .iter()
            .filter(|d| {
                text.get(d.quote_start as usize..)
                    .is_some_and(|rest| rest.starts_with('"'))
            })
            .map(|d| (d.quote_start, d.quote_end))
            .collect();
        for token in seg.tokens.iter_mut() {
            if inside_pair(&straight, token.start, token.end) {
                token.flags &= !token_flags::IN_SPEECH;
            }
            if super::span_set::contains(spans, original(token.start) as usize) {
                token.flags |= token_flags::IN_SPEECH;
            }
        }
    });
}

/// Test support: sets the spans for the running thread and clears them again when the guard is dropped.
#[cfg(test)]
pub(crate) struct Scope;

#[cfg(test)]
impl Scope {
    pub(crate) fn with(spans: &[(u32, u32)]) -> Scope {
        set(spans.to_vec());
        Scope
    }
}

#[cfg(test)]
impl Drop for Scope {
    fn drop(&mut self) {
        clear();
    }
}
