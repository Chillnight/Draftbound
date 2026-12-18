// F8b: the speech state in the kernel (guide F8-REDE-UND-CHAT.md sections 3.4 and 3.5, stage A of F8b, release E80).
// The caller hands the spans of the one speech run over (set_speech_spans); with them a token carries IN_SPEECH when it lies in a
// span, or in a closed outer pair of the kernel's own pairing that no straight mark opens (rules/speech.rs). Without spans the
// kernel pairs the marks itself, as before. OG-DE-ZEICHEN-0017 reads the inch sign as the run does (version 8).
// All sentences are synthetic. Every assertion on verdicts counts all rules of the kernel in de-DE and de-AT (silent_support).
// The verdicts "without spans" are the verdicts of the base kernel (measured: F8b-proofs\probes\t01-rust-erwartung).
use super::silent_support::{assert_only, kinds_of};
use crate::contract::{token_flags, TokenKind};
use crate::rules::speech;
use crate::rules::RULES;

const KASUS_0003: &str = "OG-DE-KASUS-0003";
const KONGRUENZ_0003: &str = "OG-DE-KONGRUENZ-0003";
const KONGRUENZ_0029: &str = "OG-DE-KONGRUENZ-0029";
const ZEICHEN_0011: &str = "OG-DE-ZEICHEN-0011";
const ZEICHEN_0017: &str = "OG-DE-ZEICHEN-0017";
const ZEICHEN_0030: &str = "OG-DE-ZEICHEN-0030";
/// The typographic option keeps its own digit test and its version (open list of F8b).
const ZEICHEN_0030_VERSION: u16 = 1;

/// The byte span of the speech that begins behind the first `opener` at or behind `from` and ends at the next `closer`, or at
/// the end of the text when `closer` is None (an open end): the shape of the spans of the run, the marks outside.
fn span_from(text: &str, from: usize, opener: &str, closer: Option<&str>) -> (u32, u32) {
    let start = from + text[from..].find(opener).expect("opening mark") + opener.len();
    let end = match closer {
        Some(mark) => start + text[start..].find(mark).expect("closing mark"),
        None => text.len(),
    };
    (start as u32, end as u32)
}

fn span(text: &str, opener: &str, closer: Option<&str>) -> (u32, u32) {
    span_from(text, 0, opener, closer)
}

/// The words of `text` that carry IN_SPEECH after the spans of the running thread were applied (segmentation without dictionary).
fn speech_words(text: &str) -> Vec<&str> {
    let mut seg = crate::segment::segment_with(text, None);
    speech::apply(&mut seg, text, |position| position);
    seg.tokens
        .iter()
        .filter(|t| t.kind == TokenKind::Word && t.flags & token_flags::IN_SPEECH != 0)
        .map(|t| &text[t.start as usize..t.end as usize])
        .collect()
}

// ------------------------------------------------------------------ the flag follows the spans

/// An opening mark without a closer: narration for the pairing of the kernel, speech for the run up to the end of the line.
/// The missing mark is still reported.
#[test]
fn f8b_an_open_end_of_the_run_is_speech() {
    let text = "Er sagte: „Ich geh mit die Kinder in den Park.";
    assert_only(text, &[KASUS_0003, ZEICHEN_0017], &[]);
    let _spans = speech::Scope::with(&[span(text, "„", None)]);
    assert_only(text, &[ZEICHEN_0017], &[]);
}

/// A pair of English form is no pair of the kernel. With the span the speech is silent, the narration behind it is not.
#[test]
fn f8b_an_english_pair_is_speech_and_the_narration_behind_it_is_not() {
    let text = "“Ich geh mit die Kinder in den Park”, sagte er. Der Hund bellen laut.";
    assert_only(text, &[KASUS_0003, KONGRUENZ_0003], &[]);
    let _spans = speech::Scope::with(&[span(text, "“", Some("”"))]);
    assert_only(text, &[KONGRUENZ_0003], &[]);
}

/// The flag is additive: a closed pair of the kernel that a German mark opens stays speech where the run reads less. A
/// quotation with the same marks inside a speech (the run closes at the first closing mark) and a pair over a line break
/// inside a paragraph (the run ends at the line) keep the verdict of the base.
#[test]
fn f8b_a_pair_of_the_kernel_keeps_its_speech_where_the_run_reads_less() {
    let nested = "„Er sprach: „Geh!“ und ich ging mit die Kinder fort“, sagte sie.";
    assert_only(nested, &[ZEICHEN_0011, ZEICHEN_0017], &[]);
    {
        let _spans = speech::Scope::with(&[span(nested, "„", Some("“"))]);
        assert_only(nested, &[ZEICHEN_0011, ZEICHEN_0017], &[]);
    }
    let line_break = "„Ich erzähle es dir.\nDer Hund bellen laut“, sagte er.";
    assert_only(line_break, &[], &[]);
    {
        let _spans = speech::Scope::with(&[span(line_break, "„", Some("\n"))]);
        assert_only(line_break, &[], &[]);
    }
    // The empty set says "no speech of the run": the German pair of the kernel still counts.
    let german = "„Ich geh mit die Kinder in den Park“, sagte er.";
    let _spans = speech::Scope::with(&[]);
    assert_only(german, &[], &[]);
}

/// A pair that a straight mark opens follows the run alone: it is speech only where a span covers it.
#[test]
fn f8b_a_straight_pair_of_the_kernel_is_speech_only_inside_a_span() {
    let text = "\"Ich geh mit die Kinder in den Park\", sagte er.";
    assert_only(text, &[ZEICHEN_0030], &[]);
    {
        let _spans = speech::Scope::with(&[]);
        assert_only(text, &[KASUS_0003, ZEICHEN_0030], &[]);
    }
    let _spans = speech::Scope::with(&[span(text, "\"", Some("\""))]);
    assert_only(text, &[ZEICHEN_0030], &[]);
}

/// Two inch signs are a pair for the kernel; the error between them was silent. The run reads no speech there.
#[test]
fn f8b_the_text_between_two_inch_signs_is_narration() {
    let text = "Der Bildschirm hat 27\" Breite. Der Hund bellen laut. Das Brett hat 24\" Breite.";
    assert_only(text, &[], &[]);
    let _spans = speech::Scope::with(&[]);
    assert_only(text, &[KONGRUENZ_0003], &[]);
}

/// The flag per token: with the spans set, the tokens inside a span and inside a German pair carry it, the tokens of a
/// straight pair outside every span do not; the marks themselves never do.
#[test]
fn f8b_flag_per_token() {
    let text = "Er rief \"Halt\" und „Komm her“ und “Geh fort” und lief.";
    assert_eq!(
        speech_words(text),
        ["Halt", "Komm", "her"],
        "not set: the pairing of the kernel"
    );
    {
        let _spans = speech::Scope::with(&[]);
        assert_eq!(
            speech_words(text),
            ["Komm", "her"],
            "empty set: the straight pair is no speech"
        );
    }
    let run = [
        span(text, "\"", Some("\"")),
        span(text, "„", Some("“")),
        span(text, "“ und “", Some("”")),
    ];
    let _spans = speech::Scope::with(&run);
    assert_eq!(speech_words(text), ["Halt", "Komm", "her", "Geh", "fort"]);
    let mut seg = crate::segment::segment_with(text, None);
    speech::apply(&mut seg, text, |position| position);
    for token in seg.tokens.iter().filter(|t| t.kind == TokenKind::Punct) {
        let mark = &text[token.start as usize..token.end as usize];
        if ["\"", "„", "“", "”"].contains(&mark) {
            assert_eq!(
                token.flags & token_flags::IN_SPEECH,
                0,
                "mark {mark} at {}",
                token.start
            );
        }
    }
}

/// A text that is not NFC is checked in its NFC form; the spans are positions of the text as handed over. A decomposed umlaut
/// before and inside the speech shifts the positions; the verdict is the one of the composed text.
#[test]
fn f8b_spans_of_a_text_that_is_not_nfc() {
    let composed =
        "Er hörte zu und sagte: “Ich geh mit die Kinder über den Platz.” Der Hund bellen laut.";
    let decomposed = composed.replace('ö', "o\u{308}").replace('ü', "u\u{308}");
    assert_ne!(composed, decomposed);
    assert_only(&decomposed, &[KASUS_0003, KONGRUENZ_0003], &[]);
    let _spans = speech::Scope::with(&[span(&decomposed, "“", Some("”"))]);
    assert_only(&decomposed, &[KONGRUENZ_0003], &[]);
}

// ------------------------------------------------------------------ the exports and their three states

fn lexicon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(path).expect("lexicon file readable")
}

/// Copies bytes into a buffer of the kernel (alloc); the kernel takes the buffer over.
fn kernel_buffer(bytes: &[u8]) -> (*mut u8, usize) {
    let ptr = crate::alloc(bytes.len());
    // SAFETY: alloc returns a buffer of exactly bytes.len() bytes that only this function writes.
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()) };
    (ptr, bytes.len())
}

fn init_kernel() -> i32 {
    let (dict, dict_len) = kernel_buffer(&lexicon_file("german.dict"));
    let (synth, synth_len) = kernel_buffer(&lexicon_file("german_synth.dict"));
    let reviewed_path = format!(
        "{}/../../../tests/fixtures/w7-ge/zeichen-reviewed.tsv",
        env!("CARGO_MANIFEST_DIR")
    );
    let (reviewed, reviewed_len) =
        kernel_buffer(&std::fs::read(reviewed_path).expect("seed/delta rows readable"));
    // SAFETY: the three buffers come from alloc with exactly these lengths; init takes them over.
    unsafe { crate::init(dict, dict_len, synth, synth_len, reviewed, reviewed_len) }
}

fn set_spans(pairs: &[(u32, u32)]) -> i32 {
    let bytes: Vec<u8> = pairs
        .iter()
        .flat_map(|&(start, end)| start.to_le_bytes().into_iter().chain(end.to_le_bytes()))
        .collect();
    let (ptr, len) = kernel_buffer(&bytes);
    // SAFETY: the buffer comes from alloc with exactly this length; the export takes it over.
    unsafe { crate::set_speech_spans(ptr, len) }
}

fn reports_case_error(text: &str) -> bool {
    !kinds_of(text, KASUS_0003).is_empty()
}

/// Not set after init; set by set_speech_spans (the empty buffer sets too); not set again after clear_speech_spans and after a
/// new init. An invalid buffer is refused and leaves the state as it was. Every successful call raises state_serial.
#[test]
fn f8b_exports_and_their_three_states() {
    let open_end = "Er sagte: „Ich geh mit die Kinder in den Park.";
    let straight = "\"Ich geh mit die Kinder in den Park\", sagte er.";
    assert_eq!(set_spans(&[]), -2, "not initialised");
    assert_eq!(crate::clear_speech_spans(), -2, "not initialised");
    assert_eq!(init_kernel(), 0);
    assert_ne!(
        crate::core_features() & crate::contract::core_feature::SPEECH_SPANS,
        0
    );
    assert!(
        reports_case_error(open_end),
        "after init: not set, the kernel pairs itself"
    );
    assert!(
        !reports_case_error(straight),
        "after init: the straight pair of the kernel is speech"
    );

    let serial = crate::state_serial();
    assert_eq!(set_spans(&[span(open_end, "„", None)]), 0);
    assert_eq!(crate::state_serial(), serial.wrapping_add(1));
    assert!(!reports_case_error(open_end), "set: the open end is speech");

    assert_eq!(set_spans(&[(9, 9)]), -3, "empty span");
    assert_eq!(set_spans(&[(20, 30), (25, 40)]), -3, "overlap");
    assert_eq!(
        crate::state_serial(),
        serial.wrapping_add(1),
        "a refused buffer changes nothing"
    );
    assert!(!reports_case_error(open_end), "the earlier spans stay");

    assert_eq!(
        set_spans(&[]),
        0,
        "the empty buffer sets: no speech of the run"
    );
    assert!(reports_case_error(open_end));
    assert!(
        reports_case_error(straight),
        "empty set: the straight pair is no speech"
    );

    assert_eq!(crate::clear_speech_spans(), 0);
    assert_eq!(crate::state_serial(), serial.wrapping_add(3));
    assert!(
        !reports_case_error(straight),
        "cleared: the kernel pairs itself again"
    );

    assert_eq!(set_spans(&[]), 0);
    assert!(reports_case_error(straight));
    assert_eq!(init_kernel(), 0);
    assert!(!reports_case_error(straight), "a new init unsets the spans");
}

// ------------------------------------------------------------------ H5: the wide mark of ZEICHEN-0017 (pinned, not changed)

/// An opening mark without a closer at the end of a short text is marked from the mark to the end of its paragraph, and the
/// "same place" guards of later rules drop their findings under it. The next paragraph is not covered, and behind a long
/// open end the mark is short. This is one finding per place, not a reading of speech (stage A of F8b, section 1).
#[test]
fn f8b_the_wide_mark_of_the_pairing_rule_displaces_findings_only_in_its_paragraph() {
    assert_only("Die Eltern war Lehrer.", &[KONGRUENZ_0029], &[]);
    assert_only(
        "Er sagte: „Komm her. Die Eltern war Lehrer.",
        &[ZEICHEN_0017],
        &[],
    );
    assert_only(
        "Er sagte: „Komm her.\n\nDie Eltern war Lehrer.",
        &[KONGRUENZ_0029, ZEICHEN_0017],
        &[],
    );
    assert_only(
        "Er sagte: „Komm her, wir gehen heute noch über den Fluss und dann weiter in die Stadt, wo der Markt ist und wo die Leute schon seit dem Morgen auf uns warten. Die Eltern war Lehrer.",
        &[KONGRUENZ_0029, ZEICHEN_0017],
        &[],
    );
}

// ------------------------------------------------------------------ OG-DE-ZEICHEN-0017, version 8: the inch rule of the run

/// Red before (hint at the opening mark): a straight mark directly behind a number closes the straight pair that is open.
/// The typographic option OG-DE-ZEICHEN-0030 keeps its own reading.
#[test]
fn f8b_inch_rule_a_straight_pair_may_end_behind_a_number() {
    for text in [
        "Er kam \"um 5\" und ging wieder.",
        "Sie rief \"Zimmer 12\" und lief los.",
        "Sie rief \"Zimmer 12\". Dann lief sie los.",
        "\"Wir treffen uns um 5\", sagte er.",
        "\"Ich geh mit die Kinder um 5\", sagte er.",
        "Er rief \"Zimmer 12\" und sie rief \"Zimmer 13\".",
    ] {
        assert_only(text, &[ZEICHEN_0030], &[]);
    }
}

/// Counter-cases: without an open straight pair the mark behind a number is an inch sign and no quotation mark, also inside a
/// German pair.
#[test]
fn f8b_inch_rule_an_inch_sign_is_no_quotation_mark() {
    for text in [
        "Das Brett ist 24\" breit.",
        "Das Brett maß 24\" und er schwieg.",
        "Der Bildschirm hat 27\" und das Brett 24\" Breite.",
        "Er kam um 5\" und ging wieder.",
        "„Das Brett hat 24\" und passt nicht“, sagte er.",
    ] {
        assert_only(text, &[], &[]);
    }
}

/// Counter-cases: the other verdicts of the rule stay. A German pair is not closed by a straight mark behind a number (for the
/// run that is an open end); a missing closing mark, a wrong closing mark and a stray mark are reported as before; the
/// straight single mark behind a number (foot sign) keeps its hint, no count carries a rule for it.
#[test]
fn f8b_inch_rule_the_other_verdicts_stay() {
    assert_only("„Wir treffen uns um 5\", sagte er.", &[ZEICHEN_0017], &[]);
    assert_only(
        "„Komm, das ist nicht weit\", sagte sie.",
        &[ZEICHEN_0017, ZEICHEN_0030],
        &[],
    );
    assert_only(
        "Er sagte das\" und ging.",
        &[ZEICHEN_0017, ZEICHEN_0030],
        &[],
    );
    assert_only(
        "Er kam \"um 5 und ging wieder.",
        &[ZEICHEN_0017, ZEICHEN_0030],
        &[],
    );
    assert_only("Der Balken war 5' 3\" lang.", &[ZEICHEN_0017], &[]);
}

/// The named price of the narrow rule, a hint: a forgotten straight closing mark with an inch sign later in the paragraph
/// loses its hint (the inch sign closes the pair). Counter-case: an inch sign inside a straight speech does not end the pair
/// when a straight mark in closing position follows; the sentence keeps the verdict of the base (no hint).
#[test]
fn f8b_inch_rule_named_price_and_the_inch_sign_inside_a_straight_speech() {
    assert_only(
        "Sie rief \"Zimmer 12 und lief los. Das Brett maß 24\" und passte.",
        &[ZEICHEN_0030],
        &[],
    );
    assert_only(
        "\"Das Brett hat 24\" und passt nicht\", sagte er.",
        &[ZEICHEN_0030],
        &[],
    );
    assert_only("\"Das Fahrrad hat 26\" Räder.\"", &[ZEICHEN_0030], &[]);
    assert_only(
        "\"Der Bildschirm hat 27\" und das Brett 24\" Breite\", sagte er.",
        &[ZEICHEN_0030],
        &[],
    );
}

// ------------------------------------------------------------------ rule table

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// The source of the flag is infrastructure: no rule gets a version for it, and the table keeps its 472 rules. Only the rule
/// whose own code changed has a new version: OG-DE-ZEICHEN-0017 (the inch rule of the run).
#[test]
fn f8b_rule_table_and_versions() {
    assert_eq!(RULES.len(), 472);
    assert_eq!(version(ZEICHEN_0017), 9); // F11: wrong closing glyph as a hint
    assert_eq!(version(ZEICHEN_0030), ZEICHEN_0030_VERSION);
}
