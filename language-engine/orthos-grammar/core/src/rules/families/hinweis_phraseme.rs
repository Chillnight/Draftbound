// QG5 R1-5: fixed two-adjective chains (phrasemes) for OG-DE-HINWEIS-0007 (adjectives without comma). The norm (RW 2024 § 70 E2) names no class
// order, so no general rule separates "den lieben langen Tag" from a coordinate pair. A fixed expression is lexical data: every entry names the
// lemma of both adjectives and of the noun and carries the source that lists the expression as a fixed combination. Entries stand for all
// inflected forms of the expression (lemma comparison), never for a text passage. Only chains of two adjectives that the source itself lists are
// admitted; the table is closed and small. Source check 2026-11-15 (DWDS, Wortschatz-Lexikon, no access barrier).
use super::hinweis_gl5::lemma_is;
use crate::rules::words::Wd;

/// One fixed chain: first adjective, second adjective, noun (lemmas), source and the label under which the source lists it.
/// `source` and `label` are provenance data for reviewers and tests; the lookup reads the lemmas only.
pub struct AdjectiveChain {
    pub first: &'static str,
    pub second: &'static str,
    pub noun: &'static str,
    #[allow(dead_code)]
    pub source: &'static str,
    #[allow(dead_code)]
    pub label: &'static str,
}

pub static ADJECTIVE_CHAIN_PHRASEMES: &[AdjectiveChain] = &[AdjectiveChain {
    first: "lieb",
    second: "lang",
    noun: "Tag",
    source: "https://www.dwds.de/wb/den%20lieben%20langen%20Tag (also listed in https://www.dwds.de/wb/lieb and https://www.dwds.de/wb/lang)",
    label: "Mehrwortausdruck: den lieben langen Tag",
}];

/// Is the adjective pair `a`, `b` in front of the noun a listed phraseme (in this order, any inflected form)?
pub(super) fn in_phraseme(a: &Wd, b: &Wd, noun: &Wd) -> bool {
    ADJECTIVE_CHAIN_PHRASEMES
        .iter()
        .any(|p| lemma_is(a, p.first) && lemma_is(b, p.second) && lemma_is(noun, p.noun))
}
