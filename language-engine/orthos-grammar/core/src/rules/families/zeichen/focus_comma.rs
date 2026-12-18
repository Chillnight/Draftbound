// QG4 P3 (novel cross-check): OG-DE-KOMMA-0097, hint for a comma between a focus particle and a subjunction ("Ich bleibe, auch, wenn es regnet").
// RW 2024 § 73 E5: the comma stands directly in front of the introducing word or of the words that already belong to the subordinate clause.
// A focus particle (auch, erst, nur, selbst, gerade, sogar; closed class) in front of the subjunction belongs to the subordinate clause in
// "..., auch wenn ..." and "Erst wenn ..., ..." (comma in front of the particle, none after it). It can also belong to the main clause by meaning
// (E5 (3): "Ich bleibe auch, wenn es regnet" = I stay as well, when it rains), and then the comma after it is right. So the kernel can only point
// to the ambiguity: severity hint, never an error, no replacement.
// Silent: a subordinate clause without a finite verb at its end (formulaic "wenn nötig", § 73 2.5.4), a comma pair that continues the clause with
// another subordinate clause, any quotation, bracket or colon in the line.
// Complexity per line: O(T).
use super::and_comma::clear_finite_verb;
use super::sicht::{Sicht, AUSSCHLUSS};
use crate::contract::{Kind, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

const ID_K0097: &str = "OG-DE-KOMMA-0097";

/// Focus particles (closed class).
const FOCUS_PARTICLES: &[&str] = &["auch", "erst", "nur", "selbst", "gerade", "sogar"];

/// Subjunctions that introduce a verb-final clause and can follow a focus particle.
const SUBJUNCTIONS: &[&str] = &[
    "wenn", "weil", "obwohl", "falls", "sobald", "solange", "bevor", "nachdem",
];

/// Confidence of the hint (below the threshold of a likely error).
const KONF_HINT: u16 = 700;

/// Opening quotation marks and all quotation marks that may surround a quoted sentence.
const OPENERS: &[&str] = &["„", "»", "«", "‚", "‹", "\""];
const QUOTE_MARKS: &[&str] = &["„", "“", "”", "»", "«", "‚", "‘", "’", "‹", "›", "\""];

pub(super) fn check_line(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize) {
    let Some(rule) = rule_index(ID_K0097) else {
        return;
    };
    if ctx.disabled.is_from(rule) {
        return;
    }
    let toks: Vec<usize> = (lo..hi)
        .filter(|&k| s.toks[k].kind != TokenKind::Space)
        .collect();
    // A line that starts with an opening quotation mark is a quotation: the marks themselves do not exclude the line, the sentence inside starts
    // behind the opening mark (R2-2). Brackets, colons, semicolons and slashes exclude every line.
    let starts_with_opener = toks
        .first()
        .is_some_and(|&k| s.toks[k].kind == TokenKind::Punct && OPENERS.contains(&s.toks[k].text));
    if toks.iter().any(|&k| {
        let t = &s.toks[k];
        t.kind == TokenKind::Punct
            && AUSSCHLUSS.contains(&t.text)
            && !(starts_with_opener && QUOTE_MARKS.contains(&t.text))
    }) {
        return;
    }
    for i in 0..toks.len().saturating_sub(2) {
        let (particle, comma, subjunction) = (toks[i], toks[i + 1], toks[i + 2]);
        let p = &s.toks[particle];
        if p.kind != TokenKind::Word
            || !FOCUS_PARTICLES.contains(&p.text.to_lowercase().as_str())
            || s.toks[comma].kind != TokenKind::Punct
            || s.toks[comma].text != ","
            || s.toks[subjunction].kind != TokenKind::Word
            || !SUBJUNCTIONS.contains(&s.toks[subjunction].text)
        {
            continue;
        }
        // R2-2: only at the start of a sentence: line start (text start, paragraph change), behind a sentence-final mark or behind the opening
        // quotation mark of the line. Behind a comma the particle can belong to the preceding main clause or the comma pair is the E5 (3) variant
        // ("Ich bleibe, auch, wenn es regnet", "..., nur, wenn ..."): silent.
        let previous = i.checked_sub(1).map(|j| &s.toks[toks[j]]);
        let sentence_start = match previous {
            None => true,
            Some(t) if t.kind == TokenKind::Punct => {
                matches!(t.text, "." | "!" | "?" | "…") || (i == 1 && starts_with_opener)
            }
            Some(_) => false,
        };
        if !sentence_start {
            continue;
        }
        // The subordinate clause runs to the next comma or the end of the line and ends with a finite verb.
        let clause: Vec<usize> = toks[i + 3..]
            .iter()
            .copied()
            .take_while(|&k| s.toks[k].kind != TokenKind::Punct || s.toks[k].text != ",")
            .filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number))
            .collect();
        if clause.len() < 2 {
            continue;
        }
        let Some(last) = s.wort(*clause.last().unwrap_or(&clause[0])) else {
            continue;
        };
        if last.declared || last.truncated || last.first_upper() || !clear_finite_verb(last) {
            continue;
        }
        let tok = &s.toks[comma];
        if ctx
            .out
            .iter()
            .any(|f| f.start == tok.start && f.end == tok.end && f.kind == Kind::Error)
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", p.text),
            ev("conjunction", s.toks[subjunction].text),
            ev("structure", "fokuspartikel-komma-subjunktion"),
        ];
        ctx.push_with_kind(
            Finding {
                rule,
                start: tok.start,
                end: tok.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: Vec::new(),
                konfidenz: KONF_HINT,
                evidence,
            },
            Kind::Hint,
        );
    }
}
