// Byte spans handed over by the caller (chat lines, abbreviation tokens): the shared buffer format and the lookup.
// A span set is a list of half-open byte spans [start, end), ascending and without overlap. The caller sends them as pairs of u32 little endian
// (exports `set_chat_spans` and `set_abbreviation_spans`); the owner modules (`chat`, `abbreviation`) keep the spans of the running check.

/// Upper bound of the number of spans of one call (a text of at most 48,000 bytes has far fewer lines or tokens that qualify).
pub(crate) const MAX_SPANS: usize = 1 << 16;

/// Decodes a span buffer: pairs of u32 little endian (start, end), ascending, each with start < end <= `text_limit`, not overlapping.
/// The empty buffer is the empty list. `None` is invalid.
pub(crate) fn parse(buffer: &[u8], text_limit: usize) -> Option<Vec<(u32, u32)>> {
    if !buffer.len().is_multiple_of(8) || buffer.len() / 8 > MAX_SPANS {
        return None;
    }
    let mut spans: Vec<(u32, u32)> = Vec::with_capacity(buffer.len() / 8);
    for pair in buffer.chunks_exact(8) {
        let start = u32::from_le_bytes([pair[0], pair[1], pair[2], pair[3]]);
        let end = u32::from_le_bytes([pair[4], pair[5], pair[6], pair[7]]);
        if start >= end || end as usize > text_limit {
            return None;
        }
        if spans
            .last()
            .is_some_and(|&(_, previous_end)| start < previous_end)
        {
            return None;
        }
        spans.push((start, end));
    }
    Some(spans)
}

/// The byte position lies in one of the spans (binary search).
pub(crate) fn contains(spans: &[(u32, u32)], position: usize) -> bool {
    let index = spans.partition_point(|&(start, _)| start as usize <= position);
    index > 0 && position < spans[index - 1].1 as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    fn buffer(pairs: &[(u32, u32)]) -> Vec<u8> {
        pairs
            .iter()
            .flat_map(|&(start, end)| start.to_le_bytes().into_iter().chain(end.to_le_bytes()))
            .collect()
    }

    #[test]
    fn parse_accepts_ascending_spans_and_the_empty_buffer() {
        assert_eq!(parse(&[], 100), Some(vec![]));
        assert_eq!(
            parse(&buffer(&[(0, 5), (5, 9), (20, 30)]), 100),
            Some(vec![(0, 5), (5, 9), (20, 30)])
        );
    }

    #[test]
    fn parse_rejects_invalid_buffers() {
        assert_eq!(parse(&[1, 2, 3], 100), None, "length not a multiple of 8");
        assert_eq!(parse(&buffer(&[(5, 5)]), 100), None, "empty span");
        assert_eq!(parse(&buffer(&[(9, 3)]), 100), None, "end before start");
        assert_eq!(parse(&buffer(&[(0, 50), (40, 60)]), 100), None, "overlap");
        assert_eq!(
            parse(&buffer(&[(20, 30), (0, 5)]), 100),
            None,
            "not ascending"
        );
        assert_eq!(
            parse(&buffer(&[(0, 101)]), 100),
            None,
            "beyond the text limit"
        );
    }

    #[test]
    fn contains_follows_the_half_open_spans() {
        let spans = vec![(2, 6), (10, 12)];
        let hits: Vec<usize> = (0..14).filter(|&p| contains(&spans, p)).collect();
        assert_eq!(hits, vec![2, 3, 4, 5, 10, 11]);
        assert!(!contains(&[], 3));
    }
}
