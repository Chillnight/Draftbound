// W7-GrammatikEngine CODE-STANDARD D: chat lines from the caller.
// Lower case at the start of a word is a stylistic device in a chat line (rules ORTHO-0001 and GROSS-0005, see `lowercase_style_text` in
// families/ortho.rs). Which lines are chat lines is decided in exactly one place: the JavaScript speller (speller-genre.mjs, `chatLines`, GENRE-2).
// The caller hands the lines over with `set_chat_spans` (lib.rs); the core no longer recognises chat lines itself. Without spans (older caller,
// export missing) no line is a chat line and nothing is exempted: the exemption is never wider than what the caller asked for.
//
// The spans stay set for all following checks until they are replaced or cleared (empty buffer), like the document evidence. They belong to one text,
// so the caller sets them before every check (kernel.mjs does, per section, clipped to the section). Buffer format and lookup: span_set.rs.
use std::cell::RefCell;

pub(crate) use super::span_set::parse;

thread_local! {
    /// Byte spans [start, end) of the chat lines of the text of the running check, ascending and without overlap.
    static SPANS: RefCell<Vec<(u32, u32)>> = const { RefCell::new(Vec::new()) };
}

/// Replaces the spans (an empty list clears them).
pub(crate) fn set(spans: Vec<(u32, u32)>) {
    SPANS.with(|s| *s.borrow_mut() = spans);
}

/// The byte position lies in a chat line handed over by the caller.
pub(crate) fn contains(position: usize) -> bool {
    SPANS.with(|s| super::span_set::contains(&s.borrow(), position))
}
