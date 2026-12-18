// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0008 (Ergänzungsstrich fehlt vor dem gemeinsamen Wortteil), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.25). Normbezug: Q-N01 RW2024 § 81 E3 (das Divis als Ergänzungsstrich unterbricht Wörter, um weiter
// entfernte Wortteile anzuschließen; Beispielgruppe „Schulbücher und -hefte“, Textauszug Z. 16272–16301).
// Auslösung: ein großgeschriebenes Pluralsubstantiv, danach unmittelbar „und“ oder „oder“ und danach ein kleingeschriebenes Wort,
// dessen großgeschriebene Form im Lexikon ein Substantiv ist (der Zweitbestandteil wird als Wortteil angeschlossen, ohne Divis).
// If the lowercase word has another reading, require a shared compound prefix and an agreeing plural predicate.
// Befund: Einfügung des Divis vor dem Wortteil (Vorschlag „-hefte“). Großgeschriebene Wörter („Schulbücher und Hefte“) sind
// eigenständige Wörter und bleiben ohne Befund. GL-P2: Nur Hinweis (Konfidenz 820): Ergänzungsstrich oder Großschreibung
// are alternatives. The compound check is bounded to words of at most 40 letters.
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::tags;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding};

/// Hinweis (GL-P2): Ergänzungsstrich oder Großschreibung, die Bedeutung entscheidet; Befundart Hinweis, Konfidenz unter 900.
const KONF_HINWEIS_0008: u16 = 820;

/// Prüft einen Satz auf einen fehlenden Ergänzungsstrich vor einem gemeinsamen Wortteil. O(T).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0008") else {
        return;
    };
    if !epoche_modern(ctx) || s.rede_or_mention() {
        return;
    }
    for k in 0..s.toks.len() {
        let Some(kon) = s.wort(k) else { continue };
        if kon.declared || !matches!(kon.lower().as_ref(), "und" | "oder") {
            continue;
        }
        let (Some(before), Some(after)) = (s.before(k), s.afterwards(k)) else {
            continue;
        };
        if s.toks[before].kind != TokenKind::Word || s.toks[after].kind != TokenKind::Word {
            continue;
        }
        let (Some(erstglied), Some(wortteil)) = (s.wort(before), s.wort(after)) else {
            continue;
        };
        if erstglied.declared
            || erstglied.truncated
            || !erstglied.first_upper()
            || !erstglied.has_tag(is_plural_noun)
            || wortteil.first_upper()
            || wortteil.declared
            || wortteil.truncated
            || !substantiv_gross(ctx, wortteil.text)
        {
            continue;
        }
        if !only_substantiv_lesart(ctx, wortteil.text) {
            // In "Ich sammle Schulbücher und hefte liegen gebliebene Blätter ab",
            // hefte is a coordinated verb. Require the two nouns to start the subject.
            if let Some(article) = s.before(before) {
                if s.before(article).is_some()
                    || !s.wort(article).is_some_and(|w| {
                        !w.declared
                            && !w.truncated
                            && w.has_tag(|t| t.starts_with("ART:") && t.contains(":NOM:PLU:"))
                    })
                {
                    continue;
                }
            }
            let predicate = s.afterwards(after).and_then(|i| s.wort(i));
            if !predicate.is_some_and(|verb| {
                !verb.declared
                    && !verb.truncated
                    && !verb.first_upper()
                    && verb.has_tag(|tag| {
                        tags::finite(tag).is_some_and(|f| f.person == b'3' && f.number == "PLU")
                    })
                    && !verb.has_tag(|tag| tags::finite(tag).is_some_and(|f| f.number == "SIN"))
            }) || !shares_compound_prefix(ctx, erstglied.text, wortteil.text)
            {
                continue;
            }
        }
        let t = &s.toks[after];
        ctx.push_with_kind(
            Finding {
                rule: regel,
                start: t.start,
                end: t.start,
                insertion: t.start,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "-".to_string(),
                    safety: EditSafety::MinimalInsert,
                }],
                konfidenz: KONF_HINWEIS_0008,
                evidence: vec![
                    ev("anchor", wortteil.text),
                    ev("conjunction", kon.text),
                    ev("expected", "dash"),
                    ev("structure", "ergaenzung"),
                    ev("bedeutung", "offen"),
                ],
            },
            Kind::Hint,
        );
    }
}

fn is_plural_noun(tag: &str) -> bool {
    tag.starts_with("SUB:") && tag.contains(":PLU:")
}

/// Both nouns must occur in the lexicon in the plural with the same prefix:
/// Schul-bücher and Schul-hefte. The standalone head must also be a plural noun.
fn shares_compound_prefix(ctx: &Ctx, first: &str, second: &str) -> bool {
    if first.chars().count() > 40 || second.chars().count() > 40 {
        return false;
    }
    for (split, initial) in first.char_indices().skip(3) {
        let (prefix, head) = first.split_at(split);
        if head.chars().count() < 4 {
            break;
        }
        let capitalized: String = initial.to_uppercase().chain(head.chars().skip(1)).collect();
        let plural = |word: &str| {
            ctx.lex
                .analyze(word, false, ctx.region)
                .candidates
                .iter()
                .any(|entry| is_plural_noun(&entry.tag))
        };
        if plural(&capitalized) && plural(&format!("{prefix}{second}")) {
            return true;
        }
    }
    false
}

/// Die kleingeschriebene Form ist ausschließlich als Substantiv lesbar (keine Pronomen-, Adverb- oder Adjektivlesart).
fn only_substantiv_lesart(ctx: &Ctx, word: &str) -> bool {
    let wa = ctx.lex.analyze(word, false, ctx.region);
    !wa.candidates.is_empty() && wa.candidates.iter().all(|c| c.tag.starts_with("SUB"))
}

/// Lexikonprüfung: die großgeschriebene Form des Wortes ist im Lexikon ein Substantiv.
fn substantiv_gross(ctx: &Ctx, wort: &str) -> bool {
    let mut zeichen = wort.chars();
    let Some(first) = zeichen.next() else {
        return false;
    };
    let gross: String = first.to_uppercase().chain(zeichen).collect();
    ctx.lex
        .analyze(&gross, false, ctx.region)
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("SUB"))
}
