// Test support of the measuring net: a counter-case asserts "no finding at all", not "this one rule is silent".
// The kernel checks the sentence in the regions de-DE and de-AT with every rule on. Every finding kind counts except style
// (`Counted::WithStyle` counts style too). All sentences passed in are synthetic.
//
//   assert_silent("Ein richtiger Satz.", &[]);
//   assert_silent("Ein richtiger Satz.", &[allow("OG-DE-…", "F5a", "why the finding is known")]);
//   assert_only("Ein Satz mit echtem fehler.", &["OG-DE-…"], &[]);   // the real errors of the sentence, nothing else
//
//   assert_gap("Ein Satz mit einem fehler den die Prüfung übersieht.", &[], "entwurf", "which error is missed");
//
// allow: a finding on a correct sentence that is known and not fixed here. The class is the package that removes it (F5a, F5b,
// F6, F4, F7), `product-off` (the product switches the rule off, the raw kernel still reports it) or `entwurf` (left to the
// architecture draft). An entry whose rule does not fire fails the test too, so the list shrinks with the packages.
// gap: the sentence is NOT correct and the kernel misses its error (a detection gap). The test still pins that nothing else is
// reported, so a later change is noticed, but the sentence is not presented as a correct one. A gap carries a class (`entwurf`
// unless a package closes it) and a reason that names the missed error.
use crate::contract::{Certainty, Kind, Lexicon, Region, Satzart};
use crate::lexical::CoreLexicon;
use crate::rules::sicht::SatzView;
use crate::rules::RULES;
use std::collections::BTreeSet;

/// The classes an allow entry may carry.
pub(crate) const ALLOW_CLASSES: [&str; 7] =
    ["F5a", "F5b", "F6", "F4", "F7", "product-off", "entwurf"];

/// A known finding on a correct sentence: rule, class and reason.
pub(crate) struct Allowed {
    pub rule: &'static str,
    pub class: &'static str,
    pub reason: &'static str,
}

/// Shorthand for one allow entry.
pub(crate) fn allow(rule: &'static str, class: &'static str, reason: &'static str) -> Allowed {
    Allowed {
        rule,
        class,
        reason,
    }
}

/// Which finding kinds a check counts.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Counted {
    /// Errors, options and hints (the default of the helpers).
    WithoutStyle,
    /// Style findings too.
    WithStyle,
}

fn path(relative: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relative)
}

fn load_lexicon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("dictionary readable");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("synthesis readable");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("seed/delta rows readable");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("load lexicon")
}

thread_local! {
    /// One lexicon per test thread: loading it for every sentence would dominate the run time.
    static LEXICON: CoreLexicon = load_lexicon();
}

/// The id of the rule with this table index. A finding whose index lies outside the rule table is a defect of the kernel and
/// fails the test; skipping it would count the finding as silence.
fn rule_id(index: u16) -> &'static str {
    match RULES.get(index as usize) {
        Some(rule) => rule.id,
        None => panic!(
            "finding with rule index {index} outside the rule table ({} rules)",
            RULES.len()
        ),
    }
}

/// The rule ids the kernel reports for `text` in de-DE or de-AT, without duplicates.
fn reported(text: &str, counted: Counted) -> BTreeSet<&'static str> {
    LEXICON.with(|lexicon| {
        let mut ids = BTreeSet::new();
        for region in [Region::De, Region::At] {
            let (_segmentation, findings) = crate::check_text(text, region, lexicon, 0);
            for finding in &findings {
                if counted == Counted::WithoutStyle && finding.kind == Kind::Style {
                    continue;
                }
                ids.insert(rule_id(finding.rule));
            }
        }
        ids
    })
}

/// The kinds of the findings one rule reports for `text` in de-DE, in text order: for tests that pin the level of a finding
/// (error, hint, option) next to its presence.
pub(crate) fn kinds_of(text: &str, rule: &str) -> Vec<Kind> {
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) = crate::check_text(text, Region::De, lexicon, 0);
        findings
            .iter()
            .filter(|finding| rule_id(finding.rule) == rule)
            .map(|finding| finding.kind)
            .collect()
    })
}

/// F5c: kind, certainty and first replacement of every finding of one rule for `text` in de-DE, in text order: for tests that
/// pin the level of a finding (error/certain, error/likely, hint) together with its suggestion.
pub(crate) fn levels_of(text: &str, rule: &str) -> Vec<(Kind, Certainty, String)> {
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) = crate::check_text(text, Region::De, lexicon, 0);
        findings
            .iter()
            .filter(|finding| rule_id(finding.rule) == rule)
            .map(|finding| {
                let first = finding
                    .replacements
                    .first()
                    .map(|replacement| replacement.value.clone())
                    .unwrap_or_default();
                (finding.kind, finding.certainty, first)
            })
            .collect()
    })
}

/// F11: the replacement values of every finding of the rule `rule` (id) in `text` (de-DE).
pub(crate) fn replacements_of(text: &str, rule: &str) -> Vec<Vec<String>> {
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) = crate::check_text(text, Region::De, lexicon, 0);
        findings
            .iter()
            .filter(|finding| rule_id(finding.rule) == rule)
            .map(|finding| {
                finding
                    .replacements
                    .iter()
                    .map(|replacement| replacement.value.clone())
                    .collect()
            })
            .collect()
    })
}

/// F12: one finding of a rule: level, marked text, replacement values and the evidence value `structure` (empty without one).
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Reported {
    pub kind: Kind,
    pub certainty: Certainty,
    pub marked: String,
    pub values: Vec<String>,
    pub structure: String,
}

/// F12: the findings of the rule `rule` (id) in `text` (de-DE) with DB-DE-COMMA-0002 and -0006 off, as the product calls the kernel
/// (ORTHOS_MODUS_AUS of provider.mjs): with every rule on they hold the place of OG-DE-KOMMA-0043.
pub(crate) fn product_findings(text: &str, rule: &str) -> Vec<Reported> {
    let mask = ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"]
        .into_iter()
        .filter_map(crate::rules::rule_index)
        .fold(0u64, |mask, index| mask | (1 << index));
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) = crate::check_text(text, Region::De, lexicon, mask);
        findings
            .iter()
            .filter(|finding| rule_id(finding.rule) == rule)
            .map(|finding| Reported {
                kind: finding.kind,
                certainty: finding.certainty,
                marked: text[finding.start as usize..finding.end as usize].to_string(),
                values: finding
                    .replacements
                    .iter()
                    .map(|replacement| replacement.value.clone())
                    .collect(),
                structure: finding
                    .evidence
                    .iter()
                    .find(|(key, _)| key == "structure")
                    .map(|(_, value)| value.clone())
                    .unwrap_or_default(),
            })
            .collect()
    })
}

/// F9-DE K-1: the shared word view of the first sentence of `text` (de-DE, segmented as in check_text) and whether the sentence
/// is a question, for tests of predicates over the view (clause::seit_clause).
pub(crate) fn with_first_view<R>(text: &str, f: impl FnOnce(&SatzView<'_>, bool) -> R) -> R {
    LEXICON.with(|lexicon| {
        let lex: &dyn Lexicon = lexicon;
        let mut seg = crate::segment::segment_with(text, Some(lex));
        crate::rules::speech::apply(&mut seg, text, |position| position);
        let parts: Vec<usize> = seg
            .clauses
            .iter()
            .enumerate()
            .filter(|(_, clause)| clause.sentence == 0)
            .map(|(index, _)| index)
            .collect();
        let sicht = SatzView::build(text, &seg, &parts, lex, Region::De).expect("valid view");
        let question = seg
            .sentences
            .first()
            .is_some_and(|sentence| sentence.satzart() == Satzart::Frage);
        f(&sicht, question)
    })
}

/// The byte spans (start, end) of the findings one rule reports for `text` in de-DE, in text order: for tests that pin the
/// place of a finding (F5b: the comma behind a correlate).
pub(crate) fn spans_of(text: &str, rule: &str) -> Vec<(usize, usize)> {
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) = crate::check_text(text, Region::De, lexicon, 0);
        findings
            .iter()
            .filter(|finding| rule_id(finding.rule) == rule)
            .map(|finding| (finding.start as usize, finding.end as usize))
            .collect()
    })
}

/// Fails unless the kernel reports exactly the `expected` rules (the real errors of the sentence) plus the `allowed` ones.
pub(crate) fn assert_only_counting(
    text: &str,
    expected: &[&str],
    allowed: &[Allowed],
    counted: Counted,
) {
    for entry in allowed {
        assert!(
            ALLOW_CLASSES.contains(&entry.class) && !entry.reason.is_empty(),
            "{text}: allow entry {} needs a reason and a class of {ALLOW_CLASSES:?}",
            entry.rule
        );
    }
    let found = reported(text, counted);
    let unexpected: Vec<&str> = found
        .iter()
        .copied()
        .filter(|id| !expected.contains(id) && !allowed.iter().any(|entry| entry.rule == *id))
        .collect();
    assert!(
        unexpected.is_empty(),
        "{text}: findings that are neither allowed nor expected: {unexpected:?}"
    );
    let missing: Vec<&str> = expected
        .iter()
        .copied()
        .filter(|id| !found.contains(id))
        .collect();
    assert!(
        missing.is_empty(),
        "{text}: expected findings are missing: {missing:?}"
    );
    let unused: Vec<&str> = allowed
        .iter()
        .map(|entry| entry.rule)
        .filter(|id| !found.contains(id))
        .collect();
    assert!(
        unused.is_empty(),
        "{text}: allow entries that no longer fire (remove them): {unused:?}"
    );
}

/// The sentence carries the real errors `expected` and nothing else (style not counted).
pub(crate) fn assert_only(text: &str, expected: &[&str], allowed: &[Allowed]) {
    assert_only_counting(text, expected, allowed, Counted::WithoutStyle);
}

/// The sentence is correct: no finding of any kind except style, apart from the `allowed` known ones.
pub(crate) fn assert_silent(text: &str, allowed: &[Allowed]) {
    assert_only(text, &[], allowed);
}

/// The sentence is NOT correct and the kernel misses its error: a detection gap with a class and a reason that names the missed
/// error. Nothing is reported apart from the `allowed` findings (known findings for another reason).
pub(crate) fn assert_gap(text: &str, allowed: &[Allowed], class: &str, reason: &str) {
    assert!(
        ALLOW_CLASSES.contains(&class) && !reason.is_empty(),
        "{text}: a detection gap needs a reason that names the missed error and a class of {ALLOW_CLASSES:?}"
    );
    assert_only(text, &[], allowed);
}

#[test]
fn silent_helper_accepts_a_correct_sentence() {
    assert_silent("Der Hund schläft im Garten.", &[]);
}

#[test]
#[should_panic(expected = "neither allowed nor expected")]
fn silent_helper_fails_on_a_finding_of_any_rule() {
    // The repeated article is reported by a rule that no caller named.
    assert_silent("Sie hat den den Schlüssel verloren.", &[]);
}

#[test]
fn silent_helper_takes_the_real_error_as_expected() {
    assert_only(
        "Sie hat den den Schlüssel verloren.",
        &["OG-DE-ORTHO-0017"],
        &[],
    );
}

#[test]
#[should_panic(expected = "expected findings are missing")]
fn silent_helper_fails_when_an_expected_error_is_not_reported() {
    assert_only("Der Hund schläft im Garten.", &["OG-DE-ORTHO-0017"], &[]);
}

#[test]
#[should_panic(expected = "no longer fire")]
fn silent_helper_fails_on_an_allow_entry_that_does_not_fire() {
    assert_silent(
        "Der Hund schläft im Garten.",
        &[allow(
            "OG-DE-ORTHO-0017",
            "entwurf",
            "entry kept after the fix",
        )],
    );
}

#[test]
#[should_panic(expected = "needs a reason and a class")]
fn silent_helper_rejects_an_allow_entry_without_a_known_class() {
    assert_silent(
        "Sie hat den den Schlüssel verloren.",
        &[allow("OG-DE-ORTHO-0017", "later", "no such class")],
    );
}

#[test]
#[should_panic(expected = "outside the rule table")]
fn silent_helper_fails_on_a_rule_index_outside_the_table() {
    let beyond = u16::try_from(RULES.len()).expect("rule count fits the index type");
    rule_id(beyond);
}

#[test]
fn silent_helper_resolves_every_index_of_the_table() {
    let last = u16::try_from(RULES.len() - 1).expect("rule count fits the index type");
    assert_eq!(rule_id(0), RULES[0].id);
    assert_eq!(rule_id(last), RULES[RULES.len() - 1].id);
}

#[test]
fn gap_helper_pins_silence_on_a_sentence_with_a_missed_error() {
    // The comma before „dass“ is missing; with the typo „ausstrekte“ the verb has no reading and the comma rules stay silent.
    assert_gap(
        "Sie merkte wie er den Arm ausstrekte.",
        &[],
        "entwurf",
        "missing comma before the clause; the misspelt verb has no reading",
    );
}

#[test]
#[should_panic(expected = "a detection gap needs a reason")]
fn gap_helper_rejects_a_gap_without_a_reason() {
    assert_gap("Der Hund schläft im Garten.", &[], "entwurf", "");
}

#[test]
#[should_panic(expected = "neither allowed nor expected")]
fn gap_helper_fails_when_the_kernel_reports_something() {
    assert_gap(
        "Sie hat den den Schlüssel verloren.",
        &[],
        "entwurf",
        "not a gap: the repeated article is reported",
    );
}

#[test]
fn silent_helper_counts_style_only_on_request() {
    // Without the switch a style finding does not count; with it the same sentence must list its style rules.
    let text = "Er ging dann dann aber doch irgendwie ziemlich schnell nach Hause.";
    let plain = reported(text, Counted::WithoutStyle);
    let with_style = reported(text, Counted::WithStyle);
    assert!(with_style.is_superset(&plain));
    let expected: Vec<&str> = with_style.iter().copied().collect();
    assert_only_counting(text, &expected, &[], Counted::WithStyle);
}
