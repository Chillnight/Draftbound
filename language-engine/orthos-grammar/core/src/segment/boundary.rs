// F4: the sentence boundary behind a dotted token. A dotted token is a number, a single letter or a word of the list
// ABBREVIATIONS directly before a full stop. Until F4 such a stop never ended a sentence; the sentence behind it was
// read as the rest of the one before and stayed unchecked. Norm: the stop of an abbreviation or of an ordinal number at
// the end of a sentence is also its full stop (RW 2024 § 82 E1, § 67 E4), so the text itself does not mark the boundary;
// the token behind the stop decides, and where it does not decide the sentence stays open as before.
//
//   rule W  the dotted word is a noun of the language (lists.rs, NOUN_HOMOGRAPHS)      boundary, as behind any word
//           (`Sog` unless it starts its sentence; `Art`, `Kap` only before a capitalised word that is no Roman
//           numeral, before a mark that opens a quotation or a bracket, and at the end of the paragraph)
//   rule 0  the text or the paragraph ends behind the stop                              boundary, terminal "."
//   rule 1  a lower-case word, a number, a punctuation mark or a single letter follows  none
//   rule C  continuing abbreviation, or a chain of letters that starts in lower case    none
//   rule 2  a capitalised function word follows a token that can end a sentence         boundary
//   rule 3  a capitalised word with a noun or name reading follows                      none (`am 3. Mai`, `St. Veit`)
//   rule 4  the word that follows is unknown, or no dictionary is given                 none
//
// Rule 0 makes the reading of a sentence independent of what the caller passes behind it: a text that is cut directly
// behind a boundary of rule 2 ends its last sentence with the same terminal as the whole text does.
// The mirror is german-syntax.mjs (endsSentenceAfterDottedToken); tests/w7-ge-segment.test.mjs compares both.
// Complexity: O(1) token steps per stop (closing marks and at most three chain parts are skipped) and at most two
// dictionary lookups, only where a capitalised word follows a token that can end a sentence.
use super::lists::{
    in_list, ABBREVIATIONS, CLOSING_ABBREVIATIONS, CONTINUING_ABBREVIATIONS, NOUN_HOMOGRAPHS,
    OPEN_QUOTES, SENTENCE_CLOSERS,
};
use super::util::{is_break, next_ns, prev_ns, tok_text, utf16_len};
use crate::contract::{Lexicon, Token, TokenKind};
use crate::unicode::is_upper;
use std::rc::Rc;

/// What stands directly before the stop. F14-K: crate-visible with dotted_token (OG-DE-ZEICHEN-0020 reads a stop before a quotation).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum DottedToken {
    Number,
    /// A word of one UTF-16 unit (`C.`, `z.`).
    Letter,
    /// A word of the list ABBREVIATIONS with more than one letter.
    Abbreviation,
}

/// The first token behind the stop that is neither a closing mark of the sentence nor a single line break.
enum Following<'a> {
    /// End of the text or of the paragraph.
    End,
    Number,
    /// A word, in any case and of any length.
    Word(&'a str),
    /// A punctuation mark, with the index of its token.
    Mark(usize),
}

/// A number written in Roman numerals (`IV`, `XII`): only the letters of the Roman numerals, all in upper case.
fn roman_numeral(word: &str) -> bool {
    !word.is_empty() && word.chars().all(|c| "IVXLCDM".contains(c))
}

/// A word of at least two UTF-16 units that starts with an upper-case letter: only such a word can show the start of
/// a sentence (rules 2 to 4); a lower-case word or a single letter keeps the sentence open (rule 1).
fn capitalised(word: &str) -> bool {
    starts_with_capital(word) && utf16_len(word) > 1
}

/// A chain of letters has at most this many parts (`u. dgl. m.`), each of at most this many UTF-16 units.
const CHAIN_PARTS: usize = 4;
const CHAIN_PART_UNITS: usize = 3;

/// Reads the token before a stop: a dotted token or none. Complexity O(length of the word).
pub(crate) fn dotted_token(token: &Token, text: &str) -> Option<DottedToken> {
    match token.kind {
        TokenKind::Number => Some(DottedToken::Number),
        TokenKind::Word if utf16_len(text) == 1 => Some(DottedToken::Letter),
        TokenKind::Word if in_list(ABBREVIATIONS, &text.to_lowercase()) => {
            Some(DottedToken::Abbreviation)
        }
        _ => None,
    }
}

fn starts_with_capital(text: &str) -> bool {
    text.chars().next().is_some_and(is_upper)
}

/// The word form is a capitalised entry of NOUN_HOMOGRAPHS (`Art`, `Kap`, `Sog`). Whether it is the noun at a given place
/// is decided by its position (is_noun). OG-DE-ORTHO-0001 asks the form for its own reading of the stop before a word.
pub(crate) fn noun_homograph(text: &str) -> bool {
    starts_with_capital(text) && in_list(NOUN_HOMOGRAPHS, &text.to_lowercase())
}

fn is_stop(tokens: &[Token], src: &str, i: usize) -> bool {
    tokens
        .get(i)
        .is_some_and(|t| t.kind == TokenKind::Punct && tok_text(src, t) == ".")
}

/// What follows the stop at `stop`. Closing marks belong to the sentence that ends and are skipped; a single line break
/// does not end a paragraph and is skipped as well. Complexity O(run of closing marks).
fn following_token<'a>(tokens: &[Token], src: &'a str, stop: usize) -> Following<'a> {
    let mut next = next_ns(tokens, stop);
    while let Some(n) = next {
        let closes = tokens.get(n).is_some_and(|t| {
            t.kind == TokenKind::Punct && in_list(SENTENCE_CLOSERS, tok_text(src, t))
        });
        if !closes {
            break;
        }
        next = next_ns(tokens, n);
    }
    if let Some(n) = next {
        if tokens
            .get(n)
            .is_some_and(|t| t.kind == TokenKind::SoftBreak)
        {
            let behind = next_ns(tokens, n);
            let goes_on = behind
                .and_then(|m| tokens.get(m))
                .is_some_and(|t| !is_break(t.kind));
            if goes_on {
                next = behind;
            }
        }
    }
    let Some(token) = next.and_then(|n| tokens.get(n)) else {
        return Following::End;
    };
    match token.kind {
        TokenKind::SoftBreak | TokenKind::BlockBreak => Following::End,
        TokenKind::Number => Following::Number,
        TokenKind::Word => Following::Word(tok_text(src, token)),
        _ => Following::Mark(next.unwrap_or(stop)),
    }
}

fn is_mark(tokens: &[Token], src: &str, i: usize, marks: &[&str]) -> bool {
    tokens
        .get(i)
        .is_some_and(|t| t.kind == TokenKind::Punct && marks.contains(&tok_text(src, t)))
}

/// The mark at `mark` opens a new unit behind the stop: a quotation („Komm“, sagte er.) or a bracket that holds more
/// than a number. A number alone in brackets is a label, as a number without brackets is (`Art. (3)`, `Kap. [IV]`).
/// Complexity O(1): two tokens behind the mark.
fn opens_quotation_or_bracket(tokens: &[Token], src: &str, mark: usize) -> bool {
    if !is_mark(tokens, src, mark, &["(", "["]) {
        return is_mark(tokens, src, mark, OPEN_QUOTES);
    }
    let inner = next_ns(tokens, mark);
    let number = inner.and_then(|n| tokens.get(n)).is_some_and(|t| {
        t.kind == TokenKind::Number
            || (t.kind == TokenKind::Word && roman_numeral(tok_text(src, t)))
    });
    let closed = inner
        .and_then(|n| next_ns(tokens, n))
        .is_some_and(|n| is_mark(tokens, src, n, &[")", "]"]));
    !(number && closed)
}

/// Rule W: the listed word at `dotted` is the noun and not the abbreviation. `Sog` is the abbreviation only as the first
/// word of its sentence (`sentence` holds the tokens of the sentence so far). `Art` and `Kap` are the noun only where
/// what follows shows a new start: a capitalised word that is no Roman numeral, a mark that opens a quotation or a
/// bracket, or the end of the paragraph. A sentence starts with a capital letter, so before a lower-case word, a single
/// letter, a number in digits or Roman numerals and every other mark (`Kap. zwei`, `je Art. ist`, `Art.-Nr.`,
/// `Art. 5`, `Kap. IV`) they are the abbreviation and the sentence goes on. Complexity O(1) for `Art` and `Kap`,
/// O(sentence) for `Sog`.
fn is_noun(
    tokens: &[Token],
    src: &str,
    text: &str,
    dotted: usize,
    sentence: &[u32],
    following: &Following,
) -> bool {
    if !noun_homograph(text) {
        return false;
    }
    if in_list(CONTINUING_ABBREVIATIONS, &text.to_lowercase()) {
        return sentence.iter().any(|&k| {
            k as usize != dotted
                && tokens
                    .get(k as usize)
                    .is_some_and(|t| t.kind == TokenKind::Word)
        });
    }
    match *following {
        Following::End => true,
        Following::Number => false,
        Following::Word(word) => capitalised(word) && !roman_numeral(word),
        Following::Mark(mark) => opens_quotation_or_bracket(tokens, src, mark),
    }
}

/// The single letter at `last` closes a chain of letters with stops that starts in lower case (`z. B.`, `d. h.`,
/// `u. a.`, `u. dgl. m.`). Such a chain is an abbreviation inside a sentence; a chain of capitals (`J. K.`) or a letter
/// on its own (`Variante C.`) can end one. Only parts inside the sentence count (`sentence_start` is its first token):
/// the reading of a sentence must not depend on the text before it, or a text that is checked in sections would be cut
/// differently from the whole text. Complexity O(1): at most CHAIN_PARTS parts.
fn closes_lower_case_chain(
    tokens: &[Token],
    src: &str,
    last: usize,
    sentence_start: usize,
) -> bool {
    let mut first = last;
    let mut parts = 1usize;
    while parts < CHAIN_PARTS {
        let Some(stop) = prev_ns(tokens, first).filter(|&k| is_stop(tokens, src, k)) else {
            break;
        };
        let Some(part) = prev_ns(tokens, stop) else {
            break;
        };
        let is_part = tokens.get(part).is_some_and(|t| {
            t.kind == TokenKind::Word && utf16_len(tok_text(src, t)) <= CHAIN_PART_UNITS
        });
        if !is_part || part < sentence_start {
            break;
        }
        first = part;
        parts += 1;
    }
    parts > 1
        && tokens
            .get(first)
            .is_some_and(|t| !starts_with_capital(tok_text(src, t)))
}

/// Word class of a dictionary tag (its first part).
fn class_of(tag: &str) -> &str {
    tag.split(':').next().unwrap_or("")
}

/// A finite verb form: `VER:3:SIN:…`, `VER:AUX:1:PLU:…`, `VER:MOD:…`.
fn is_finite_verb(tag: &str) -> bool {
    let mut parts = tag.split(':');
    if parts.next() != Some("VER") {
        return false;
    }
    let mut part = parts.next();
    if matches!(part, Some("AUX" | "MOD")) {
        part = parts.next();
    }
    matches!(part, Some("1" | "2" | "3")) && parts.next().is_some()
}

/// The word form with its first letter in lower case, as a sentence start is looked up (lexical/mod.rs).
fn lower_first(word: &str) -> String {
    let mut chars = word.chars();
    let Some(first) = chars.next() else {
        return String::new();
    };
    let mut out = String::with_capacity(word.len());
    out.extend(first.to_lowercase());
    out.push_str(chars.as_str());
    out
}

/// Rules 2 to 4: the capitalised word behind the stop starts a sentence. The readings decide, not the word:
/// (a) the form as written is a pronoun (the polite `Sie`, `Ihnen`, `Ihr`);
/// (b) its lower-case form is an article word, a pronoun or a coordinating conjunction: these start a sentence even where
///     the capitalised form is also a noun or a name (`Ich`, `Aber`, `Sein`, `Einer`);
/// (c) its lower-case form is a preposition, another conjunction, an adverb or a finite verb, and the form as written
///     has no noun or name reading (`am 3. Morgen`, `seine 2. Ehe`, `der 1. Laut` are ordinals before a noun).
/// Any other known word (noun, name, adjective, participle, numeral) and every unknown word keeps the sentence open.
fn starts_sentence(word: &str, dictionary: &dyn Lexicon) -> bool {
    let written: Vec<Rc<str>> = dictionary.dictionary_tags(word);
    if written.iter().any(|tag| class_of(tag) == "PRO") {
        return true;
    }
    let lowered: Vec<Rc<str>> = dictionary.dictionary_tags(&lower_first(word));
    let always =
        |tag: &Rc<str>| matches!(class_of(tag), "ART" | "PRO") || tag.starts_with("KON:NEB");
    if lowered.iter().any(always) {
        return true;
    }
    let noun_or_name = written
        .iter()
        .any(|tag| matches!(class_of(tag), "SUB" | "EIG"));
    let unless_noun =
        |tag: &Rc<str>| matches!(class_of(tag), "PRP" | "KON" | "ADV") || is_finite_verb(tag);
    !noun_or_name && lowered.iter().any(unless_noun)
}

/// Does the stop at `stop` behind the dotted token at `dotted` end the sentence? `sentence` holds the tokens of the
/// sentence so far, `dictionary` the readings (None: every word is unknown). The rules: see the header of this file.
pub(super) fn ends_sentence(
    tokens: &[Token],
    src: &str,
    stop: usize,
    dotted: usize,
    kind: DottedToken,
    sentence: &[u32],
    dictionary: Option<&dyn Lexicon>,
) -> bool {
    let Some(token) = tokens.get(dotted) else {
        return false;
    };
    let text = tok_text(src, token);
    let following = following_token(tokens, src, stop);
    if kind == DottedToken::Abbreviation && is_noun(tokens, src, text, dotted, sentence, &following)
    {
        return true;
    }
    let word = match following {
        Following::End => return true,
        Following::Word(word) if capitalised(word) => word,
        Following::Number | Following::Mark(_) | Following::Word(_) => return false,
    };
    let continuing = match kind {
        DottedToken::Number => false,
        DottedToken::Letter => {
            let sentence_start = sentence.first().map_or(dotted, |&k| k as usize);
            closes_lower_case_chain(tokens, src, dotted, sentence_start)
        }
        // Only an abbreviation of the named closing class can end a sentence.
        DottedToken::Abbreviation => !in_list(CLOSING_ABBREVIATIONS, &text.to_lowercase()),
    };
    !continuing && dictionary.is_some_and(|d| starts_sentence(word, d))
}
