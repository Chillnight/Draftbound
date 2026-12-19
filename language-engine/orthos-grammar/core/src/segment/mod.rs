// W7-GrammatikEngine: Segmentierung (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Signatur verbindlich: pub fn segment(text: &str) -> contract::Segmentation.
// Vorbild: german-syntax.mjs tokenize() (Z. 56–75), sentences() (Z. 79–97), clauses() (Z. 101–125) und
// messung/g1/wasm/orthos-grammar-g1/src/text.rs (Portierung der Referenz). Erweitert um Leerraum-, Umbruch- und
// Dialogtoken sowie Flags nach CONTEXT-DATENVERTRAG.md §2.3. Positionen sind UTF-8-Byteoffsets (je Zeichengrenze).
// Paritaet (Wort-, Zahl-, Satzzeichentoken, Saetze, Teilsaetze) ist durch tests/w7-ge-segment.test.mjs und den
// Paritaetslauf tests/fixtures/w7-ge/paritaet-lauf.mjs belegt.
mod boundary;
mod clauses;
mod dialogue;
mod lists;
mod sentences;
mod tokenize;
mod util;

// F5b: one reading of a low single mark inside a word for the segmentation and for the rules of the family ZEICHEN.
pub(crate) use util::low_mark_as_apostrophe;
// F4: the capitalised nouns of the abbreviation list, for the sentence-start reading of OG-DE-ORTHO-0001.
pub(crate) use boundary::noun_homograph;
// F14-K: the token before a stop that shows no sentence end (a number, a single letter, an abbreviation), for OG-DE-ZEICHEN-0020.
pub(crate) use boundary::dotted_token;

#[cfg(test)]
mod boundary_tests;
#[cfg(test)]
mod tests;

use crate::contract::{
    token_flags, Lexicon, Segmentation, Sentence, Token, TokenKind, CORE_LIMITS,
};

/// Begrenzt den Text auf CORE_LIMITS.text_bytes an einer Zeichengrenze. Komplexitaet O(1) (hoechstens drei Schritte).
fn limit(text: &str) -> (&str, bool) {
    let max = CORE_LIMITS.text_bytes;
    if text.len() <= max {
        return (text, false);
    }
    let mut cut = max;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    (text.get(..cut).unwrap_or(""), true)
}

/// Satz aus Satzvorstufe und Tokenliste; None nur bei inkonsistenten Indizes. Komplexitaet O(1).
fn sentence_of(tokens: &[Token], s: &sentences::Sent) -> Option<Sentence> {
    let first = *s.toks.first()?;
    let last = *s.toks.last()?;
    Some(Sentence {
        tok_start: first,
        tok_end: last + 1,
        start: tokens.get(first as usize)?.start,
        end: tokens.get(last as usize)?.end,
        terminal: s.terminal,
    })
}

/// Segmentiert einen Text in Token, Saetze, Teilsaetze und Dialogsegmente.
/// Ueberlange Texte (> CORE_LIMITS.text_bytes) werden an der Grenze abgeschnitten und mit truncated = true gemeldet.
/// Komplexitaet O(n) ueber die Textlaenge n (hoechstens CORE_LIMITS.text_bytes).
/// F4: without a dictionary. The sentence behind a number, a single letter or a listed abbreviation with a stop stays
/// open where only the readings of the next word could show its start (boundary.rs, rule 4).
pub fn segment(text: &str) -> Segmentation {
    segment_with(text, None)
}

/// F4: segmentation with the readings of the dictionary for the boundary behind a dotted token (boundary.rs). Only
/// `Lexicon::dictionary_tags` is asked: the cut does not depend on declared words, on the region or on the state of the
/// analysis cache. The check and the export `segment` of an initialised kernel cut with the same dictionary.
/// Complexity O(n) over the text length, plus at most two dictionary lookups per dotted token.
pub fn segment_with(text: &str, dictionary: Option<&dyn Lexicon>) -> Segmentation {
    let (src, truncated) = limit(text);
    let mut tokens = tokenize::tokenize(src);
    let sents = sentences::split(&mut tokens, src, dictionary);
    let (clause_list, mentions) = clauses::build(&tokens, src, &sents);
    for k in mentions {
        if let Some(t) = tokens.get_mut(k as usize) {
            t.flags |= token_flags::MENTION;
        }
    }
    for s in &sents {
        let first_word = s
            .toks
            .iter()
            .copied()
            .find(|&k| matches!(tokens.get(k as usize), Some(t) if t.kind == TokenKind::Word));
        if let Some(k) = first_word {
            if let Some(t) = tokens.get_mut(k as usize) {
                t.flags |= token_flags::SENTENCE_INITIAL;
            }
        }
    }
    let pairs = dialogue::pairs(&tokens, src);
    let dialogues = dialogue::finish(&mut tokens, src, &sents, &pairs);
    let sentence_list: Vec<Sentence> = sents
        .iter()
        .filter_map(|s| sentence_of(&tokens, s))
        .collect();
    Segmentation {
        tokens,
        sentences: sentence_list,
        clauses: clause_list,
        dialogues,
        truncated,
    }
}
