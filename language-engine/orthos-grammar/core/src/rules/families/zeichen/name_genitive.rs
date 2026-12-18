// QG4 P4 (novel cross-check): OG-DE-ZEICHEN-0044 version 2, genitive of a name without article and without apostrophe (RW 2024 § 80 (2): the genitive
// of a name that ends in s, ß, x or z is marked by the apostrophe; "Hans’ Auto").
// Version 1 knew a closed list of possession nouns directly behind the name. Version 2 adds, as a named closed class, nouns for parts of the body and
// expressions of a person that carry a possessor in narrative prose ("Max’ schiefes Grinsen", "Hans’ Mundwinkel zuckten"), and an attributive
// adjective between the name and the noun.
// * Name: only a name the lexicon knows as a person name (first or last name, base form). A project name or an unknown word is not recognised here:
//   the kernel does not see the name index, and a declared word carries no analysis. Names on -ce count as well (RW 2024 § 80 (1)).
// * Name on s, ß, x, z: error with the suggestion "Name’". Plural body nouns directly behind the name; singular expression nouns and all
//   possession nouns also with an adjective between.
// * Name without those letters: only with an adjective and a noun of the class, and only as a hint with the suggestion "Names" (a dative object
//   followed by an accusative object is possible: "gab Anna warmes Wasser"; the class nouns make that reading unlikely).
// Silent: behind a verb with dative and accusative object (the name is the dative object); article, preposition or title before the name; a second capitalised word before it; a noun with a second name reading (surnames).
// Complexity per sentence: O(W).
use super::p19b::{report_old, BESITZ_NOMEN, ID_0044, KONF_WAHRSCHEINLICH};
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, TokenKind};
use crate::rules::families::kasus::valenz::{frame_tokens, VERBEN};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Plural nouns for parts of the body and expressions: bare directly behind a name they are a genitive attribute.
const BODY_PLURAL: &[&str] = &[
    "Augen",
    "Mundwinkel",
    "Lippen",
    "Hände",
    "Finger",
    "Haare",
    "Schultern",
    "Wangen",
    "Ohren",
    "Beine",
    "Arme",
    "Schritte",
    "Worte",
    "Zähne",
];

/// Singular nouns for parts of the body, expressions and traits: only with an attributive adjective between ("Max schiefes Grinsen"; without it
/// "Hans Mut fassen" is an idiom with a bare noun).
const EXPRESSION_SINGULAR: &[&str] = &[
    "Blick",
    "Stimme",
    "Lächeln",
    "Grinsen",
    "Lachen",
    "Miene",
    "Gesicht",
    "Gesichtsausdruck",
    "Mund",
    "Hand",
    "Arm",
    "Bein",
    "Kopf",
    "Haar",
    "Haltung",
    "Nase",
    "Stirn",
    "Atem",
    "Seufzen",
    "Nicken",
    "Schweigen",
    "Mut",
    "Zorn",
    "Wut",
    "Stolz",
    "Wille",
    "Humor",
];

/// The word is an inflected attributive adjective or participle in lower case.
fn attributive_adjective(w: &Wd) -> bool {
    !w.declared
        && !w.first_upper()
        && w.text.ends_with(['e', 'n', 'r', 's', 'm'])
        && w.has_tag(|t| t.starts_with("ADJ:") || t.starts_with("PA1:") || t.starts_with("PA2:"))
        && !w.has_tag(|t| t.starts_with("SUB:") || t.starts_with("VER:") || t.starts_with("ART"))
}

/// The word is a noun of the possession or body/expression classes (known noun or unknown word of the class).
fn class_noun(w: &Wd, with_adjective: bool) -> bool {
    if w.declared || !w.first_upper() {
        return false;
    }
    let known = w.has_tag(|t| t.starts_with("SUB:")) || w.an.is_empty();
    // A noun with a name reading is a surname, not a possession ("Hans Müller").
    if !known || w.has_tag(|t| t.starts_with("EIG")) {
        return false;
    }
    // With an adjective only a singular noun: a plural with a strong adjective is also the accusative object of a ditransitive verb
    // ("zeigte Max neue Freunde"), a singular count noun without article is not.
    let plural = BODY_PLURAL.contains(&w.text) || matches!(w.text, "Freunde" | "Eltern");
    if with_adjective {
        !plural && (BESITZ_NOMEN.contains(&w.text) || EXPRESSION_SINGULAR.contains(&w.text))
    } else {
        BESITZ_NOMEN.contains(&w.text) || BODY_PLURAL.contains(&w.text)
    }
}

/// A finite verb whose valency list has a frame with a dative and an accusative object (geben, zeigen, schenken ...).
fn ditransitive_verb(w: &Wd) -> bool {
    w.any_finite()
        && w.an.iter().filter(|a| a.tag.starts_with("VER:")).any(|a| {
            VERBEN
                .binary_search_by(|e| e.lemma.cmp(&*a.lemma))
                .ok()
                .and_then(|i| VERBEN.get(i))
                .is_some_and(|entry| {
                    entry.rahmen.iter().any(|r| {
                        // R2-4: a frame with both objects, the dative may be optional ("sagen": akk|dat)
                        let (required, optional) = frame_tokens(r);
                        let has =
                            |token: &str| required.contains(&token) || optional.contains(&token);
                        has("dat") && has("akk")
                    })
                })
        })
}

pub(super) fn check(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    let ws = s.worte();
    for p in 0..ws.len().saturating_sub(1) {
        let ka = ws[p];
        let Some(a) = s.wort(ka) else { continue };
        if a.declared
            || a.number
            || !a.first_upper()
            || !a.has_tag(|x| {
                x.starts_with("EIG")
                    && (x.ends_with(":VOR") || x.ends_with(":NAC") || x.ends_with(":PER"))
            })
            || a.has_tag(|x| x.starts_with("SUB:"))
            // Genitive forms ("Annas", "Peters") are no base forms: the lemma must equal the word form.
            || a.an
                .iter()
                .any(|x| x.tag.starts_with("EIG") && *x.lemma != *a.text)
        {
            continue;
        }
        // Words directly behind the name, separated by one blank each.
        let next = |k: usize, from: usize| -> Option<(usize, &Wd)> {
            let idx = *ws.get(from)?;
            (idx == k + 2 && s.toks[k + 1].kind == TokenKind::Space)
                .then(|| s.wort(idx).map(|w| (idx, w)))
                .flatten()
        };
        let Some((kb, b)) = next(ka, p + 1) else {
            continue;
        };
        let (noun, with_adjective) = if attributive_adjective(b) {
            match next(kb, p + 2) {
                Some((_, n)) => (n, true),
                None => continue,
            }
        } else {
            (b, false)
        };
        if !class_noun(noun, with_adjective) {
            continue;
        }
        // Article, preposition, title or another capitalised word before the name: an apposition or a title, not a possessor.
        if p > 0 {
            if let Some(v) = s.wort(ws[p - 1]) {
                if v.has_tag(|x| x.starts_with("ART") || x.starts_with("PRP"))
                    || matches!(v.lower().as_ref(), "herr" | "frau" | "dr" | "prof")
                    || (v.first_upper() && p > 1)
                {
                    continue;
                }
            }
        }
        // R1-8: behind a verb with a dative and an accusative object the name is the dative object and the noun the accusative object
        // ("Er zeigte Hans Hände voller Farbe"): ambiguous, silent. R2-4: the verb search ends at a clause boundary: no comma and no
        // subordinating word between the verb and the name ("Er zeigte, dass Max schiefes Grinsen verschwand" is reported).
        let same_clause_ditransitive = p > 0
            && [p - 1, p.saturating_sub(2)].iter().any(|&q| {
                s.wort(ws[q]).is_some_and(ditransitive_verb)
                    && !(ws[q] + 1..ka)
                        .any(|j| s.toks[j].kind == TokenKind::Punct && s.toks[j].text == ",")
                    && ws[q + 1..p].iter().all(|&k| {
                        !s.wort(k)
                            .is_some_and(|w| w.has_tag(|t| t.starts_with("KON:UNT")))
                    })
            });
        if same_clause_ditransitive {
            continue;
        }
        let tok = &s.toks[ka];
        if a.text.ends_with(['s', 'ß', 'x', 'z']) || a.text.ends_with("ce") {
            let value = format!("{}’", a.text);
            let ascii = format!("{}'", a.text);
            report_old(
                ctx,
                ID_0044,
                tok.start,
                tok.end,
                &[&value, &ascii],
                KONF_WAHRSCHEINLICH,
                Kind::Error,
                vec![
                    ev("anchor", a.text),
                    ev("expected", &value),
                    ev("structure", "name-genitiv"),
                ],
            );
        } else if with_adjective {
            // Name without the letters of the apostrophe rule: a hint that the genitive -s is missing.
            let Some(rule) = rule_index(ID_0044) else {
                continue;
            };
            if ctx.disabled.is_from(rule)
                || ctx
                    .out
                    .iter()
                    .any(|f| f.start == tok.start && f.end == tok.end)
            {
                continue;
            }
            let value = format!("{}s", a.text);
            ctx.push_with_kind(
                Finding {
                    rule,
                    start: tok.start,
                    end: tok.end,
                    insertion: NO_INSERTION,
                    related: Vec::new(),
                    repl: vec![crate::contract::Replacement {
                        value: value.clone(),
                        safety: EditSafety::SingleToken,
                    }],
                    konfidenz: 700,
                    evidence: vec![
                        ev("anchor", a.text),
                        ev("expected", &value),
                        ev("structure", "name-genitiv-ohne-s"),
                    ],
                },
                Kind::Hint,
            );
        }
    }
}
