// F11 (OG-DE-ORTHO-0025, rule version 3): „der einzige, der …“. Behind a definite article and in front of a relative clause of its own,
// a form of „einzig“ is used as a noun and capitalised (RW 2024 § 57(1), „Anita war die Einzige, die alles wusste.“). The lower case is
// right only where the word refers to a noun in front of it or behind it (RW 2024 § 58(1)), so every noun of the gender of the group in
// the sentence before the article, or in the sentence before in the same paragraph, keeps the rule silent. Likely error (G34).
// Ordinals, „letzt-“, „nächst-“ and superlatives are not read: they refer to a noun of the context too often. F12 (version 4): an unknown
// capitalised word counts as a referent; F13 (version 5): not in front of the relative „was“.
use super::gross_klein::wahrscheinlich;
use super::{gross, Fund, Sicht};
use crate::contract::{EditSafety, Segmentation, Sentence, TokenKind};
use crate::rules::words::{address_noun, analyze_with, Wd};
use crate::rules::{ev, rule_index, Ctx};

/// Case, number and gender of a dictionary reading.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Reading<'a> {
    case: &'a str,
    plural: bool,
    gender: &'a str,
}

fn reading(tag: &str) -> Option<Reading<'_>> {
    let mut parts = tag
        .split(':')
        .skip_while(|part| !matches!(*part, "NOM" | "GEN" | "DAT" | "AKK"));
    let case = parts.next()?;
    let plural = match parts.next()? {
        "SIN" => false,
        "PLU" => true,
        _ => return None,
    };
    let gender = parts
        .next()
        .filter(|g| matches!(*g, "MAS" | "FEM" | "NEU"))?;
    Some(Reading {
        case,
        plural,
        gender,
    })
}

/// The readings of a word whose tags the test accepts.
fn readings<'a>(w: &'a Wd<'_>, accepted: impl Fn(&str) -> bool) -> Vec<Reading<'a>> {
    w.an.iter()
        .filter(|a| accepted(&a.tag))
        .filter_map(|a| reading(&a.tag))
        .collect()
}

fn definite_article<'a>(w: &'a Wd<'_>) -> Vec<Reading<'a>> {
    readings(w, |tag| tag.starts_with("ART:DEF"))
}

/// A weak adjective reading: the form behind a definite article.
fn weak_adjective<'a>(w: &'a Wd<'_>) -> Vec<Reading<'a>> {
    readings(w, |tag| {
        tag.starts_with("ADJ:") && tag.split(':').any(|part| part == "DEF")
    })
}

fn noun<'a>(w: &'a Wd<'_>) -> Vec<Reading<'a>> {
    readings(w, |tag| tag.starts_with("SUB:"))
}

/// Can the relative form refer to a group of this number and gender (the paradigm of the relative pronoun; „was“ behind a neuter)?
fn relative_fits(form: &str, group: &Reading) -> bool {
    match form {
        "der" | "welcher" => !group.plural && group.gender != "NEU",
        "die" | "welche" | "deren" => group.plural || group.gender == "FEM",
        "das" | "welches" | "was" => !group.plural && group.gender == "NEU",
        "dem" | "welchem" | "dessen" => !group.plural && group.gender != "FEM",
        "den" => !group.plural && group.gender == "MAS",
        "welchen" => group.plural || group.gender == "MAS",
        "denen" => group.plural,
        _ => false,
    }
}

/// The relative form is the article of the group right behind it: of a noun („die einzige, die Zeit hatte“) or of an adjective whose
/// noun is left out („nicht der einzige, der andere wartete auch“). A noun behind that adjective has to agree as well („die einzige,
/// die andere Pläne hatte“ stays a relative clause).
fn article_of_group(form: &Wd, next: Option<&Wd>, after: Option<&Wd>) -> bool {
    let Some(next) = next else { return false };
    let article = definite_article(form);
    if next.first_upper() {
        return noun(next).iter().any(|r| article.contains(r));
    }
    const OTHER_USE: [&str; 7] = ["ADV", "VER", "PA1", "PA2", "ART", "PRP", "KON"];
    if next.has_tag(|tag| OTHER_USE.iter().any(|class| tag.starts_with(class))) {
        return false;
    }
    let following = after
        .filter(|w| w.first_upper())
        .map(noun)
        .unwrap_or_default();
    weak_adjective(next)
        .iter()
        .any(|r| article.contains(r) && (following.is_empty() || following.contains(r)))
}

/// A noun among the words that the group can refer to: one of its gender, for a plural group any noun. A noun of address and the name
/// behind it („Herr Muster“) are no referent. A word that is also an article, a pronoun, a verb, an adverb, a conjunction or a
/// preposition is not read as a noun. A capitalised word without a reading behind the first place is a noun of unknown gender (F12),
/// unless `unknown_counts` is false: in front of the relative „was“ (F13, K2), which never refers to a noun that is left out.
fn names_referent(words: &[Wd], group: &[Reading], unknown_counts: bool) -> bool {
    let plural = group.iter().any(|r| r.plural);
    let title = |i: usize| address_noun(&words[i]) && words.get(i + 1).is_some_and(Wd::first_upper);
    words.iter().enumerate().any(|(i, w)| {
        if !w.first_upper() || title(i) || (i > 0 && title(i - 1)) {
            return false;
        }
        const NO_NOUN: [&str; 6] = ["PRO", "ART", "VER", "ADV", "KON", "PRP"];
        if w.has_tag(|tag| NO_NOUN.iter().any(|class| tag.starts_with(class))) {
            return false;
        }
        if i > 0 && w.an.is_empty() {
            return unknown_counts;
        }
        if plural {
            return w.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG:"));
        }
        noun(w)
            .iter()
            .any(|r| group.iter().any(|g| g.gender == r.gender))
    })
}

/// The words of the sentence before `satz` in the same paragraph. None when a word cannot be read: the rule then stays silent.
fn sentence_before<'t>(
    ctx: &Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
) -> Option<Vec<Wd<'t>>> {
    let index = seg
        .sentences
        .partition_point(|s| s.tok_start < satz.tok_start);
    let Some(before) = index.checked_sub(1).map(|i| &seg.sentences[i]) else {
        return Some(Vec::new());
    };
    let tokens = seg
        .tokens
        .get(before.tok_start as usize..satz.tok_start as usize)?;
    if tokens.iter().any(|t| t.kind == TokenKind::BlockBreak) {
        return Some(Vec::new());
    }
    let mut words: Vec<Wd> = Vec::new();
    for token in tokens.iter().filter(|t| t.kind == TokenKind::Word) {
        let word = analyze_with(
            ctx.text,
            token,
            words.is_empty(),
            ctx.lex,
            ctx.region,
            false,
            false,
        )?;
        words.push(word);
    }
    Some(words)
}

pub(super) fn check(
    ctx: &Ctx,
    seg: &Segmentation,
    satz: &Sentence,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    let Some(rule) = rule_index("OG-DE-ORTHO-0025") else {
        return;
    };
    let word = |i: usize| s.worte.get(i).map(|w| w.wd);
    for i in 1..s.worte.len() {
        let (Some(article), Some(adjective), Some(form)) = (word(i - 1), word(i), word(i + 1))
        else {
            continue;
        };
        if adjective.first_upper()
            || adjective.declared
            || !adjective
                .an
                .iter()
                .any(|a| &*a.lemma == "einzig" && a.tag.starts_with("ADJ:"))
        {
            continue;
        }
        let between = |a: &Wd, b: &Wd| ctx.text.get(a.end as usize..b.start as usize);
        if between(article, adjective).is_none_or(|gap| !gap.trim().is_empty())
            || between(adjective, form).is_none_or(|gap| gap.trim() != ",")
        {
            continue;
        }
        let weak = weak_adjective(adjective);
        let relative = form.lower();
        let group: Vec<Reading> = definite_article(article)
            .into_iter()
            .filter(|r| weak.contains(r) && relative_fits(&relative, r))
            .collect();
        if group.is_empty() || article_of_group(form, word(i + 2), word(i + 3)) {
            continue;
        }
        if crate::rules::document::old_spelling_strong(ctx.text) {
            return;
        }
        // F13 (K2, version 5): the relative „was“ refers to an adjective used as a noun or to a pronoun, never to a noun that is left out
        // (behind a noun the relative is „das“): there an unknown capitalised word is no referent (RW 2024 § 57 (1)).
        let unknown_counts = relative != "was";
        let in_sentence: Vec<Wd> = s.worte[..i - 1].iter().map(|w| w.wd.clone()).collect();
        if names_referent(&in_sentence, &group, unknown_counts)
            || sentence_before(ctx, seg, satz)
                .is_none_or(|words| names_referent(&words, &group, unknown_counts))
        {
            continue;
        }
        let expected = gross(adjective.text);
        out.push(wahrscheinlich(
            rule,
            adjective.start,
            adjective.end,
            &expected,
            EditSafety::SingleToken,
            vec![
                ev("anchor", adjective.text),
                ev("expected", &expected),
                ev("structure", "einzig-relativsatz"),
            ],
        ));
    }
}
