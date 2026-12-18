// F9-DE K3-3 (RW 2024 § 72 E1, E3): „z. B.“ and „u. a.“ without a comma before them take the comma hint of OG-DE-KOMMA-0032
// only where the abbreviation opens an addition to a clause that is complete without it. Integrated into the clause (an adverbial
// such as „unter anderem“, „zum Beispiel“) it takes no comma, and where the reading is open a comma the writer may set is no
// error to hint at (E3). Four constructs keep the hint; every other place stays silent. Words: `v` the word before the
// abbreviation, `L` the words from the last mark before `v` up to `v`, `R` the words behind the abbreviation up to the next mark
// `m`, `w` the word behind `m`. The caller has already excluded a word with verb readings only in `R` (the abbreviation inside a
// verb group: „Er hat mir z. B. geholfen.“).
//   A  behind the closed verb bracket: `v` has verb readings only, a finite verb stands before it in `L`, and `R` opens with a
//      nominal group („Er hat viele Tiere gesehen z. B. Hunde.“).
//   B  object and explanation: `v` is the head of a nominal group `G` behind the first finite verb `F` of `L`; `G` is governed by
//      no preposition, is no adverbial of time or measure and can be nominative or accusative; the subject is another group (the
//      words before `F` hold a nominative and open with no preposition, or a personal pronoun in the nominative stands right
//      behind `F`); `R` opens with a nominal group („Sie nennt einige Vögel z. B. Amseln und Meisen.“).
//   C  the preposition repeated: `G` is governed by a preposition (only nominal words between, np::in_pp), `R` opens with the same
//      preposition, and the two groups share a case reading („Er wohnt in großen Städten z. B. in Wien.“).
//   D  the closing comma stands: `L` holds no finite verb, `R` is one nominal group, `m` is a comma and `w` a finite verb
//      („Viele Städte z. B. Wien, sind schön.“).
// Groups are read with kasus::np on copies of the words; the store of kasus::np is keyed by the address of a word list, so the
// copies go through its uncached entry points. Complexity per abbreviation: O(L + R) words with their readings.
use super::sicht::Sicht;
use crate::contract::TokenKind;
use crate::rules::families::kasus::np::{self, Kasus, Np};
use crate::rules::tags;
use crate::rules::words::Wd;

/// A word with verb readings only (finite, participle or infinitive; no reading of a noun, pronoun, article, adverb, preposition,
/// conjunction or adjective). Shared with the scan for a verb behind the abbreviation (komma_e2.rs).
pub(super) fn verb_only(x: &Wd) -> bool {
    !x.declared
        && x.has_tag(|t| t.starts_with("VER") || t.starts_with("PA2"))
        && !x.has_tag(|t| tags::any_prefix(t, &["ART", "PRO", "SUB", "ADV", "PRP", "KON", "ADJ"]))
}

/// The words of the word and number tokens `from..to` of the sentence view, copied; None when a word has no analysis view.
fn words<'a>(s: &Sicht<'a>, from: usize, to: usize) -> Option<Vec<Wd<'a>>> {
    (from..to)
        .filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number))
        .map(|k| s.wort(k).cloned())
        .collect()
}

fn preposition(x: &Wd) -> bool {
    x.has_tag(|t| t.starts_with("PRP"))
}

fn noun(x: &Wd) -> bool {
    x.has_tag(np::is_nomen)
}

/// A nominal group that opens at word `j` of `ws`: article or pronoun group, adjectives with a noun, a noun or a name, or a word
/// with a capital letter and no reading at all (a name the dictionary lacks). No group behind a preposition and no single pronoun.
fn group_at(ws: &[Wd], j: usize) -> Option<Np> {
    let first = ws.get(j)?;
    if preposition(first) {
        return None;
    }
    if let Some(group) = np::np_at_uncached(ws, j).filter(|g| !g.pron && g.start == j) {
        return Some(group);
    }
    if let Some(group) = np::np_without_begleiter_uncached(ws, j) {
        return Some(group);
    }
    let single = noun(first)
        || (first.an.is_empty() && first.text.chars().next().is_some_and(char::is_uppercase));
    single.then_some(Np {
        start: j,
        end: j + 1,
        pron: false,
    })
}

/// The nominal group of `l` that ends with its last word and starts at or behind `from`: an article or pronoun group, adjectives
/// with a noun, or the noun alone. No single pronoun.
fn group_ending_at_last(l: &[Wd], from: usize) -> Option<Np> {
    let last = l.len().checked_sub(1)?;
    for start in from..=last {
        if let Some(group) = np::np_at_uncached(l, start)
            .filter(|g| !g.pron && g.start == start && g.end == last + 1)
        {
            return Some(group);
        }
        if let Some(group) =
            np::np_without_begleiter_uncached(l, start).filter(|g| g.end == last + 1)
        {
            return Some(group);
        }
    }
    (last >= from && noun(&l[last])).then_some(Np {
        start: last,
        end: last + 1,
        pron: false,
    })
}

/// A reading of a nominative candidate (noun, name or pronoun in the nominative).
fn nominative(x: &Wd) -> bool {
    x.has_tag(|t| {
        tags::any_prefix(t, &["SUB:", "EIG:", "PRO:PER", "PRO:IND", "PRO:DEM"])
            && t.contains(":NOM")
    })
}

fn construct_a(l: &[Wd], r: &[Wd]) -> bool {
    let Some((v, before)) = l.split_last() else {
        return false;
    };
    verb_only(v) && before.iter().any(Wd::any_finite) && group_at(r, 0).is_some()
}

fn construct_b(l: &[Wd], r: &[Wd]) -> bool {
    let Some(f) = l.iter().position(Wd::any_finite) else {
        return false;
    };
    let Some(g) = group_ending_at_last(l, f + 1) else {
        return false;
    };
    if np::in_pp(l, g.start) || np::time_adverbial(l, &g) || np::measure_adverbial(l, &g) {
        return false;
    }
    if !np::lesarten_uncached(l, &g)
        .iter()
        .any(|reading| matches!(reading.kasus, Kasus::Nom | Kasus::Akk))
    {
        return false;
    }
    let subject_before = f > 0 && !preposition(&l[0]) && l[..f].iter().any(nominative);
    let pronoun_behind = g.start > f + 1
        && l.get(f + 1)
            .is_some_and(|x| x.has_tag(|t| t.starts_with("PRO:PER") && t.contains(":NOM")));
    (subject_before || pronoun_behind) && group_at(r, 0).is_some()
}

fn construct_c(l: &[Wd], r: &[Wd]) -> bool {
    let Some(g) = group_ending_at_last(l, 0) else {
        return false;
    };
    // The preposition that governs G: the walk of np::in_pp, back over nominal words only („in großen Städten“, where the
    // group may be read as the noun alone).
    let Some(p) = np::in_pp(l, g.start)
        .then(|| l[..g.start].iter().rev().find(|x| preposition(x)))
        .flatten()
    else {
        return false;
    };
    let Some(q) = r.first() else {
        return false;
    };
    if !preposition(p) || !preposition(q) || p.lower() != q.lower() {
        return false;
    }
    let Some(h) = group_at(r, 1) else {
        return false;
    };
    let first = np::lesarten_uncached(l, &g);
    let second = np::lesarten_uncached(r, &h);
    first
        .iter()
        .any(|a| second.iter().any(|b| a.kasus == b.kasus))
}

fn construct_d(s: &Sicht, l: &[Wd], r: &[Wd], m: Option<usize>) -> bool {
    if l.iter().any(Wd::any_finite) || !group_at(r, 0).is_some_and(|g| g.end == r.len()) {
        return false;
    }
    let Some(m) = m.filter(|&m| s.toks[m].text == ",") else {
        return false;
    };
    s.afterwards(m)
        .and_then(|k| s.wort(k))
        .is_some_and(Wd::any_finite)
}

/// True when the abbreviation behind the word token `v` opens an addition (one of the constructs A to D); `after` is the first
/// token behind the abbreviation.
pub(super) fn opens_addition(s: &Sicht, v: usize, after: usize) -> bool {
    let start = (0..v)
        .rev()
        .find(|&k| s.toks[k].kind == TokenKind::Punct)
        .map_or(0, |k| k + 1);
    let m = (after..s.toks.len()).find(|&k| s.toks[k].kind == TokenKind::Punct);
    let (Some(l), Some(r)) = (
        words(s, start, v + 1),
        words(s, after, m.unwrap_or(s.toks.len())),
    ) else {
        return false;
    };
    if l.is_empty() || r.is_empty() {
        return false;
    }
    construct_a(&l, &r) || construct_b(&l, &r) || construct_c(&l, &r) || construct_d(s, &l, &r, m)
}
