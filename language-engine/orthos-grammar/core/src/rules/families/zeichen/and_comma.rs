// QG4 P1 (novel cross-check): OG-DE-KOMMA-0047 version 2, comma before "und"/"oder" when a finite verb without its own subject follows
// (RW 2024 § 71: no comma before a repeatable conjunction between parts that share the subject; § 73 and 2.4.1 keep the comma where a subordinate
// clause or an addition ends before it).
//
// What version 2 changes against version 1 (p19b.rs):
// * Direct speech. A quotation is one opaque unit of its line. The sentence inside the quotation is checked on its own; the dialogue tag after the
//   closing mark is checked as its own clause (verb first, lower-case start allowed). A quotation in the middle of a clause counts as one word.
// * Commas. Only the commas in front of the "und" count, and each one must separate predicates of the same subject (a chain "stieg aus, nahm die
//   Tasche, und ging"). A comma after the "und" is irrelevant. Relative clauses, subordinate clauses, appositions and infinitive groups before the
//   comma still keep the rule silent, because their first word is no finite verb.
// * Dashes. A pair of dashes encloses an insertion that is neutral for the rule; an odd number of dashes keeps the rule silent.
// * Homographs. After the finite verb, a word with a participle reading (finite form equal to the participle: "empört", "erschöpft") is no second
//   finite verb: a main clause has exactly one finite verb, and the subordinate clauses are excluded by the first-word test.
// * Length. The limit of 14 words is raised to 30. The guards above (one finite verb, no conjunction or relative pronoun, no other comma) bound
//   the risk, not the length; real sentences of narrative text regularly exceed 14 words before such a comma.
// Complexity per line: O(T).
use super::p19b::{alte_schreibung, fin_pairs, report, ID_K0047, KONF_WAHRSCHEINLICH, SUBJEKT_NOM};
use super::sicht::{Sicht, AUSSCHLUSS, STRICH};
use crate::contract::{token_flags, Kind, TokenKind};
use crate::rules::lists::INTERROGATIVES;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Longest lead clause (words, a quotation counts as one) that the rule accepts.
const MAX_WORDS: usize = 30;

/// Closing marks that belong to an opening quotation mark (same table as the segmentation of direct speech).
fn closers_for(opener: &str) -> Option<&'static [&'static str]> {
    match opener {
        "„" => Some(&["“", "”"]),
        "»" => Some(&["«"]),
        "«" => Some(&["»"]),
        "‚" => Some(&["‘", "’"]),
        "‹" => Some(&["›"]),
        "\"" => Some(&["\""]),
        _ => None,
    }
}

fn is_punct(s: &Sicht, k: usize, marks: &[&str]) -> bool {
    s.toks
        .get(k)
        .is_some_and(|x| x.kind == TokenKind::Punct && marks.contains(&x.text))
}

fn is_conjunction(s: &Sicht, k: usize) -> bool {
    s.toks
        .get(k)
        .is_some_and(|x| x.kind == TokenKind::Word && matches!(x.text, "und" | "oder"))
}

/// Outer quotation pairs (opening index, closing index) in [lo, hi); None if a quotation is not closed inside the range.
fn quote_spans(s: &Sicht, lo: usize, hi: usize) -> Option<Vec<(usize, usize)>> {
    let mut spans = Vec::new();
    let mut k = lo;
    while k < hi {
        let tok = &s.toks[k];
        if tok.kind == TokenKind::Punct {
            if let Some(expected) = closers_for(tok.text) {
                let mut stack = vec![expected];
                let mut j = k + 1;
                while j < hi && !stack.is_empty() {
                    let t = &s.toks[j];
                    if t.kind == TokenKind::Punct {
                        if stack.last().is_some_and(|e| e.contains(&t.text)) {
                            stack.pop();
                        } else if let Some(e) = closers_for(t.text) {
                            stack.push(e);
                        }
                    }
                    j += 1;
                }
                if !stack.is_empty() {
                    return None;
                }
                spans.push((k, j - 1));
                k = j;
                continue;
            }
        }
        k += 1;
    }
    Some(spans)
}

/// Checks one line of a sentence. `after_quote`: the sentence follows directly on a closing quotation mark, so its first clause is a dialogue tag.
pub(super) fn check_line(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize, after_quote: bool) {
    let Some(spans) = quote_spans(s, lo, hi) else {
        return;
    };
    // Effective tokens: no blanks, a quotation collapsed to its opening mark.
    let mut eff: Vec<usize> = Vec::new();
    let mut k = lo;
    while k < hi {
        if let Some(&(_, close)) = spans.iter().find(|&&(open, _)| open == k) {
            eff.push(k);
            k = close + 1;
            continue;
        }
        if s.toks[k].kind != TokenKind::Space {
            eff.push(k);
        }
        k += 1;
    }
    let opaque = |k: usize| spans.iter().any(|&(open, _)| open == k);
    if eff
        .iter()
        .any(|&k| !opaque(k) && is_punct(s, k, AUSSCHLUSS))
    {
        return;
    }
    // Pairs of dashes enclose insertions; an unpaired dash keeps the rule silent.
    let dashes: Vec<usize> = (0..eff.len())
        .filter(|&i| is_punct(s, eff[i], STRICH))
        .collect();
    if dashes.len() % 2 == 1 {
        return;
    }
    if !dashes.is_empty() {
        let mut keep = Vec::with_capacity(eff.len());
        let mut i = 0;
        while i < eff.len() {
            if let Some(p) = dashes.iter().position(|&d| d == i).filter(|p| p % 2 == 0) {
                i = dashes[p + 1] + 1;
                continue;
            }
            keep.push(eff[i]);
            i += 1;
        }
        eff = keep;
    }
    // Clauses inside quotations are checked on their own.
    for &(open, close) in &spans {
        check_line(ctx, s, open + 1, close, false);
    }
    // Sentence chunks: a full stop, question or exclamation mark (not after an abbreviation or an ordinal number) ends a chunk.
    let mut chunk_start = 0usize;
    for i in 0..eff.len() {
        let end_of_chunk = i + 1 == eff.len() || is_terminal(s, &eff, i);
        if end_of_chunk {
            let chunk = &eff[chunk_start..=i];
            let first_chunk = chunk_start == 0;
            let carrier_tag = first_chunk && (after_quote || opaque(chunk[0]));
            check_chunk(ctx, s, chunk, carrier_tag, &opaque);
            chunk_start = i + 1;
        }
    }
}

/// Is eff[i] a sentence-final mark inside the line (not the last token)?
fn is_terminal(s: &Sicht, eff: &[usize], i: usize) -> bool {
    let k = eff[i];
    if !is_punct(s, k, &[".", "!", "?", "…"]) {
        return false;
    }
    let Some(prev) = i.checked_sub(1).map(|p| &s.toks[eff[p]]) else {
        return false;
    };
    prev.kind != TokenKind::Number && prev.flags & token_flags::ABBREVIATION == 0
}

fn lower_is(w: &Wd, list: &[&str]) -> bool {
    list.contains(&w.lower().as_ref())
}

/// A word whose readings include a participle II (finite form equal to the participle or participle only).
fn has_pa2(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("VER:PA2"))
}

fn pure_pa2(w: &Wd) -> bool {
    !w.an.is_empty()
        && w.an
            .iter()
            .filter(|t| t.tag.starts_with("VER:"))
            .all(|t| t.tag.starts_with("VER:PA2"))
        && has_pa2(w)
}

/// Words that make a part a subordinate clause or a question: no shared-subject coordination.
fn opens_subclause(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("KON:UNT") || t.starts_with("PRO:REL") || t.starts_with("PRO:INT"))
        || INTERROGATIVES.contains(&w.lower().as_ref())
}

/// A verb that counts against the "one finite verb" test: verb reading, lower case, not a bare participle; after the finite verb a participle
/// homograph is a participle or an adjective ("rief empört").
fn counts_as_verb(w: &Wd, after_finite: bool) -> bool {
    w.has_tag(|t| t.starts_with("VER:"))
        && !pure_pa2(w)
        && !w.first_upper()
        && !(after_finite && has_pa2(w))
}

/// Is the next word after the verb at position `after` a subject of its own (verb-first clause)? A capitalised pronoun is the polite or old form
/// ("meint Ihr"). The ambiguous "sie" counts only in a question or capitalised: after "und" a declarative verb-first clause does not exist, so
/// lower-case "sie" there is the object ("stellte sie ab").
fn subject_follows(s: &Sicht, eff: &[usize], after: usize, question: bool) -> bool {
    let Some(&nx) = eff.get(after + 1) else {
        return false;
    };
    // "der" + masculine singular noun is a nominative subject of its own ("und blies der Wind"): "der" is dative or genitive only with a feminine noun.
    let masculine_subject = s.wort(nx).is_some_and(|d| d.lower().as_ref() == "der")
        && eff
            .get(after + 2)
            .and_then(|&k| s.wort(k))
            .is_some_and(|n| {
                n.first_upper()
                    && n.an.iter().any(|a| a.tag.starts_with("SUB:"))
                    && n.an
                        .iter()
                        .filter(|a| a.tag.starts_with("SUB:"))
                        .all(|a| a.tag.contains(":SIN:MAS"))
            });
    masculine_subject
        || s.wort(nx).is_some_and(|w| {
            lower_is(w, SUBJEKT_NOM)
                || (w.lower().as_ref() == "sie" && (question || w.first_upper()))
        })
}

/// A clear finite verb: a finite reading and nothing but verb readings. An inflected participle form ("beobachtete") is the preterite of the same
/// verb; the plain participle ("empört") and homographs of other word classes ("gleich", "laut", "eine") are not clear.
pub(crate) fn clear_finite_verb(w: &Wd) -> bool {
    w.any_finite()
        && !w.an.is_empty()
        && w.an.iter().all(|a| {
            a.tag.starts_with("VER:")
                || (a.tag.starts_with("PA2:") && !a.tag.starts_with("PA2:PRD"))
        })
}

/// F11: a form that is the infinitive as well („bedienen“, „schlafen“). At the end of a clause it is the infinitive of a verb bracket
/// rather than a second finite verb.
pub(crate) fn also_infinitive(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("VER:INF"))
}

fn is_imperative(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("VER:IMP"))
}

fn check_chunk(
    ctx: &mut Ctx,
    s: &Sicht,
    chunk: &[usize],
    carrier_tag: bool,
    opaque: &dyn Fn(usize) -> bool,
) {
    let terminal_question = chunk.last().is_some_and(|&k| is_punct(s, k, &["?"]))
        || (!chunk
            .last()
            .is_some_and(|&k| is_punct(s, k, &[".", "!", "…"]))
            && s.satz.terminal == u32::from('?'));
    // A dialogue tag starts after the closing mark and an optional comma.
    let mut start = 0usize;
    if carrier_tag {
        if opaque(chunk[0]) {
            start = 1;
        }
        if chunk.get(start).is_some_and(|&k| is_punct(s, k, &[","])) {
            start += 1;
        }
    }
    let chunk = &chunk[start..];
    if chunk.is_empty() {
        return;
    }
    // The first comma that directly precedes "und" or "oder".
    let Some(ci) = (0..chunk.len().saturating_sub(2))
        .find(|&i| is_punct(s, chunk[i], &[","]) && is_conjunction(s, chunk[i + 1]))
    else {
        return;
    };
    // F11 (rule version 5): the comma right behind a closed quotation belongs to the carrier clause that goes on („Sie rief „Komm her“, und
    // lief los.“, RW 2024 § 79 E1). A quoted title („las „Faust“, und ging“) has the same form and is silent as well.
    if ci > 0 && opaque(chunk[ci - 1]) {
        return;
    }
    let (u, xi) = (chunk[ci + 1], chunk[ci + 2]);
    let Some(x) = s.wort(xi) else { return };
    if s.toks[xi].kind != TokenKind::Word || x.declared || x.first_upper() || !clear_finite_verb(x)
    {
        return;
    }
    // An imperative reading in an exclamation or question: the clause after the comma is addressed, not coordinated ("lasset erst ... kommen!").
    if is_imperative(x)
        && (terminal_question || chunk.last().is_some_and(|&k| is_punct(s, k, &["!"])))
    {
        return;
    }
    // A subject of its own after the verb makes it a verb-first clause of its own.
    if subject_follows(s, chunk, ci + 2, terminal_question) {
        return;
    }
    // The verb after "und" is no infinitive of a coordination: no further infinitive after it in the chunk.
    if x.has_tag(|t| t.starts_with("VER:INF"))
        && chunk[ci + 3..].iter().any(|&k| {
            s.wort(k)
                .is_some_and(|w| w.has_tag(|t| t.starts_with("VER:INF")) && !w.first_upper())
        })
    {
        return;
    }
    // In a dialogue tag the verb after "und" must not be followed by a name or noun that could be its own subject ("und lachte Hans").
    if carrier_tag
        && chunk.get(ci + 3).is_some_and(|&k| {
            s.wort(k).is_some_and(|w| {
                w.first_upper() && w.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG"))
            })
        })
    {
        return;
    }
    // Split the part before the comma into predicates at commas and at "und"/"oder".
    // QG4 R1-1/R2-1: an "und" inside the subject, in front of the first finite verb ("Der Bauer und sein Knecht hoben den Sack, und trugen ..."),
    // joins subject parts and is no predicate separator. The first finite verb is any lower-case word with a finite reading, also a homograph
    // ("stand", "band"): "Er stand auf und ging zur Tür, und setzte sich" has its first verb before the first und.
    let subject_end = chunk[..ci]
        .iter()
        .position(|&k| {
            s.toks[k].kind == TokenKind::Word
                && s.wort(k).is_some_and(|w| {
                    w.any_finite()
                        && !w.first_upper()
                        && !w.has_tag(|t| {
                            t.starts_with("ART") || t.starts_with("PRO") || t.starts_with("KON")
                        })
                })
        })
        .unwrap_or(0);
    let coordinated_subject =
        !carrier_tag && chunk[..subject_end].iter().any(|&k| is_conjunction(s, k));
    let only_comma = !chunk[..ci].iter().any(|&k| is_punct(s, k, &[","]));
    let mut members: Vec<Vec<usize>> = vec![Vec::new()];
    for (i, &k) in chunk[..ci].iter().enumerate() {
        let subject_conjunction = i < subject_end && is_conjunction(s, k);
        // F11 (rule version 5): behind the first finite verb „und“ joins two groups and no predicates when no word up to the comma is a verb
        // or a subject pronoun („Sie kaufte Brot und Käse, und ging nach Hause.“; RW 2024 § 71).
        if only_comma
            && i > subject_end
            && is_conjunction(s, k)
            && !chunk[i + 1..ci].iter().any(|&j| {
                s.wort(j).is_some_and(|w| {
                    w.has_tag(|t| t.starts_with("VER:"))
                        || lower_is(w, SUBJEKT_NOM)
                        || w.lower() == "sie"
                })
            })
        {
            continue;
        }
        if is_punct(s, k, &[","]) || (is_conjunction(s, k) && !subject_conjunction) {
            members.push(Vec::new());
        } else if let Some(last) = members.last_mut() {
            last.push(k);
        }
    }
    if members.iter().any(Vec::is_empty) {
        return;
    }
    let Some(v1) = lead_member(s, &members[0], carrier_tag, coordinated_subject, opaque) else {
        return;
    };
    // Second person only with an explicit "du"/"ihr" in the lead clause: otherwise the plural of the second person is a homograph of the third
    // person singular ("murrt", "lasset").
    let second_person = members[0]
        .iter()
        .any(|&k| s.wort(k).is_some_and(|w| lower_is(w, &["du", "ihr"])));
    let lead_pairs: Vec<(u8, &'static str)> = fin_pairs(v1)
        .into_iter()
        .filter(|p| p.0 != b'2' || second_person)
        .collect();
    for m in &members[1..] {
        if !chain_member(s, m, &lead_pairs, terminal_question, opaque) {
            return;
        }
    }
    if !agrees(x, &lead_pairs) {
        return;
    }
    if alte_schreibung(ctx.text) {
        return;
    }
    let anchor = chunk[..ci].last().map_or("", |&k| s.toks[k].text);
    let tok = &s.toks[chunk[ci]];
    let evidence = vec![
        ev("anchor", anchor),
        ev("conjunction", s.toks[u].text),
        ev("verb", x.text),
        ev("structure", "gemeinsames-subjekt"),
        ev("expected", "no-comma"),
    ];
    report(
        ctx,
        ID_K0047,
        tok.start,
        tok.end,
        "",
        KONF_WAHRSCHEINLICH,
        Kind::Error,
        evidence,
    );
}

/// Does the verb share person and number with the lead verb?
fn agrees(w: &Wd, lead_pairs: &[(u8, &'static str)]) -> bool {
    fin_pairs(w).iter().any(|p| lead_pairs.contains(p))
}

/// The first predicate: a main clause with exactly one finite verb. Returns its analysis.
fn lead_member<'a>(
    s: &'a Sicht,
    member: &[usize],
    carrier_tag: bool,
    coordinated_subject: bool,
    opaque: &dyn Fn(usize) -> bool,
) -> Option<&'a Wd<'a>> {
    let min_words = if carrier_tag { 2 } else { 3 };
    if member.len() < min_words || member.len() > MAX_WORDS {
        return None;
    }
    if !carrier_tag {
        let first = &s.toks[member[0]];
        if first.kind != TokenKind::Word
            || !first.text.chars().next().is_some_and(char::is_uppercase)
            || matches!(
                first.text,
                "Und" | "Oder" | "Aber" | "Doch" | "Denn" | "Sondern"
            )
        {
            return None;
        }
    }
    let mut verb_at: Option<usize> = None;
    for (pos, &k) in member.iter().enumerate() {
        if opaque(k) {
            if carrier_tag {
                return None;
            }
            continue;
        }
        if !matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number) {
            continue;
        }
        let w = s.wort(k)?;
        if w.declared || w.truncated || opens_subclause(w) {
            return None;
        }
        // In a coordinated subject a possessive or article homograph of a verb ("sein Knecht") is no verb.
        let determiner = coordinated_subject
            && verb_at.is_none()
            && w.has_tag(|t| t.starts_with("ART") || t.starts_with("PRO:POS"));
        if !determiner && counts_as_verb(w, verb_at.is_some()) {
            if verb_at.is_some() {
                return None;
            }
            verb_at = Some(pos);
        }
    }
    let pos = verb_at?;
    let allowed = if carrier_tag {
        0..=2
    } else if coordinated_subject {
        1..=8
    } else {
        1..=3
    };
    if !allowed.contains(&pos) {
        return None;
    }
    let v1 = s.wort(member[pos])?;
    v1.any_finite().then_some(v1)
}

/// A further predicate of the same subject: starts with a finite verb that agrees with the lead verb, no other verb, no subject of its own.
fn chain_member(
    s: &Sicht,
    member: &[usize],
    lead_pairs: &[(u8, &'static str)],
    question: bool,
    opaque: &dyn Fn(usize) -> bool,
) -> bool {
    if member.len() > MAX_WORDS {
        return false;
    }
    let Some(first) = s.wort(member[0]) else {
        return false;
    };
    if s.toks[member[0]].kind != TokenKind::Word
        || first.declared
        || first.truncated
        || first.first_upper()
        || !clear_finite_verb(first)
        || !agrees(first, lead_pairs)
    {
        return false;
    }
    if subject_follows(s, member, 0, question) {
        return false;
    }
    for &k in &member[1..] {
        if opaque(k) || !matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number) {
            continue;
        }
        let Some(w) = s.wort(k) else { return false };
        if w.declared || w.truncated || opens_subclause(w) || counts_as_verb(w, true) {
            return false;
        }
    }
    true
}
