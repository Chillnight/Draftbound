// W7-GrammatikEngine J-1 (Gruppe B: DE_REPEATEDWORDS, GERMAN_WORD_REPEAT_BEGINNING_RULE), vorbehaltlich C0.
// OG-DE-STIL-0026: ein Wort aus acht geschlossenen Synonymgruppen wiederholt sich im Nahbereich (64 Tokens, Satzkontext des
// Adapters) in einem früheren Satz; Stilhinweis (Befundart style, Konfidenz 800) mit Synonymen als Vorschlag.
// OG-DE-STIL-0027: gleicher Satzanfang in aufeinanderfolgenden Sätzen (Adverb aus elf Einträgen: zwei Sätze; sonst drei Sätze);
// Hinweis (Befundart hint, Konfidenz 850) auf dem Anfangswort des späteren Satzes.
// Herkunft: LT synonyms.txt (acht Gruppen) und WordRepeatBeginningRule (Adverbliste), LGPL-2.1, G30; Umsetzung neu.
// Abweichungen von LT: Wortart der Synonymliste ungeprüft (Oberflächenform, kleingeschrieben); Nahbereich 64 Tokens statt
// 150 Wörter, damit das Ergebnis im Adapter schnittinvariant bleibt (J-1, Entscheidung für Opus offen).
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz des Stilhinweises (Stil ist kein sicherer Fehler, G24) und des Hinweises zum Satzanfang.
const KONF_STIL: u16 = 800;
const KONF_HINWEIS: u16 = 850;

/// Nahbereich in Tokens (Satzkontext des Adapters).
const NAHBEREICH: usize = 64;

/// Dreisatz-Variante (drei aufeinanderfolgende Sätze mit demselben Anfangswort): aus, bis der Adapter zwei Nachbarsätze liefert.
const DREISATZ_AKTIV: bool = false;

/// Synonymgruppen (Lemma in Kleinschreibung, Synonyme) aus der LT-Ressource synonyms.txt (acht Einträge, G30).
const SYNONYME: &[(&str, &[&str])] = &[
    (
        "meist",
        &[
            "größtenteils",
            "überwiegend",
            "mehrheitlich",
            "vorwiegend",
            "vornehmlich",
        ],
    ),
    (
        "nun",
        &["jetzt", "soeben", "indessen", "inzwischen", "jedoch"],
    ),
    (
        "insbesondere",
        &[
            "vornehmlich",
            "speziell",
            "vorwiegend",
            "hauptsächlich",
            "primär",
        ],
    ),
    (
        "teilweise",
        &[
            "partiell",
            "stellenweise",
            "mitunter",
            "manchmal",
            "bisweilen",
        ],
    ),
    (
        "außerdem",
        &["zudem", "obendrein", "überdies", "zusätzlich", "ebenso"],
    ),
    (
        "leider",
        &[
            "bedauerlicherweise",
            "ungünstigerweise",
            "enttäuschenderweise",
        ],
    ),
    (
        "hervorragend",
        &[
            "brillant",
            "exzellent",
            "perfekt",
            "fantastisch",
            "traumhaft",
        ],
    ),
    (
        "beeindruckend",
        &[
            "bemerkenswert",
            "erstaunlich",
            "beachtlich",
            "imposant",
            "brillant",
        ],
    ),
];

/// Adverbien für den Satzanfang (LT WordRepeatBeginningRule, elf Einträge): schon bei zwei Sätzen mit demselben Anfang.
const ADVERBIEN: &[&str] = &[
    "auch",
    "anschließend",
    "außerdem",
    "danach",
    "ferner",
    "nebenher",
    "nebenbei",
    "überdies",
    "weiterführend",
    "zudem",
    "zusätzlich",
];

/// Text eines Tokens.
fn tok_text<'t>(text: &'t str, t: &Token) -> &'t str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Ein Satzendezeichen (Punkt, Fragezeichen, Ausrufezeichen) als Satzabschluss der Vorgängersätze?
fn ends_satz(satz: &Sentence) -> bool {
    matches!(satz.terminal, 46 | 63 | 33)
}

/// Vergleich eines Wortes mit einem bereits kleingeschriebenen Wort, ohne Kopie (Laufzeit, J-1).
fn equal_klein(raw: &str, klein: &str) -> bool {
    if raw.is_ascii() && klein.is_ascii() {
        return raw.eq_ignore_ascii_case(klein);
    }
    let mut a = raw.chars().flat_map(|c| c.to_lowercase());
    let mut b = klein.chars();
    loop {
        match (a.next(), b.next()) {
            (None, None) => return true,
            (Some(x), Some(y)) if x == y => {}
            _ => return false,
        }
    }
}

/// ASCII-Längen der ASCII-Lemmata der Synonymgruppen (Laufzeit, Runde 2; exakte Vorprüfung für ASCII-Wörter).
const ASCII_LEMMA_LAENGEN: &[usize] = &[3, 5, 6, 9, 12, 13];

/// Gleiche Kleinschreibung zweier Wörter ohne Kopie für ASCII; sonst über die Kleinschreibung (wie der Vergleich der Kleinformen).
fn equal_kleinschreibung(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        return a.eq_ignore_ascii_case(b);
    }
    a.to_lowercase() == b.to_lowercase()
}

/// OG-DE-STIL-0026: Synonymgruppenwort im Nahbereich wiederholt (Stilhinweis).
pub fn pruefe_wiederholung(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-STIL-0026") else {
        return;
    };
    if ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    let from = satz.tok_start as usize;
    let to = (satz.tok_end as usize).min(seg.tokens.len());
    let mut reported: Vec<&str> = Vec::new();
    for k in from..to {
        let Some(t) = seg.tokens.get(k) else { break };
        if t.kind != TokenKind::Word {
            continue;
        }
        let word = tok_text(text, t);
        // Kleinform ohne Kopie, wenn das Wort schon klein geschrieben ist (Laufzeit, J-1).
        // Vorfilter nach dem ersten Buchstaben (Anfangsbuchstaben der Lemmata), danach kopierfreier Vergleich.
        let Some(c0) = word
            .chars()
            .next()
            .map(|c| c.to_lowercase().next().unwrap_or(c))
        else {
            continue;
        };
        if !"mnitalhb".contains(c0) {
            continue;
        }
        // ASCII-Wörter passen nur zu gleich langen ASCII-Lemmata (exakt; Laufzeit, Runde 2). Die ASCII-Längen der Lemmata
        // sind 3, 5, 6, 9, 12, 13; „außerdem“ ist nicht ASCII und passt nie zu einem ASCII-Wort.
        if word.is_ascii() && !ASCII_LEMMA_LAENGEN.contains(&word.len()) {
            continue;
        }
        let Some((lemma, synonyme)) = SYNONYME.iter().find(|(l, _)| equal_klein(word, l)) else {
            continue;
        };
        // Großschreibung im Satzinneren (Eigenname oder Substantivierung) bleibt ohne Befund.
        let satzanfang = k == from
            || (k > from
                && seg.tokens[k - 1].kind == TokenKind::Space
                && seg.tokens.get(k - 2).is_none_or(|p| {
                    matches!(p.kind, TokenKind::Punct)
                        && matches!(tok_text(text, p), "." | "!" | "?" | "…")
                }));
        if word.chars().next().is_some_and(|c| c.is_uppercase()) && !satzanfang {
            continue;
        }
        if reported.contains(lemma) {
            continue;
        }
        // Vorkommen im Nahbereich vor dem Satz (nicht im selben Satz).
        let untergrenze = from.saturating_sub(NAHBEREICH);
        let frueher = (untergrenze..from).rev().any(|j| {
            seg.tokens
                .get(j)
                .is_some_and(|p| p.kind == TokenKind::Word && equal_klein(tok_text(text, p), lemma))
        });
        if !frueher {
            continue;
        }
        reported.push(lemma);
        let anker = word.to_string();
        let replacement = synonyme.first().map(|s| s.to_string()).unwrap_or_default();
        let b = Finding {
            rule: regel,
            start: t.start,
            end: t.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement,
                safety: EditSafety::SuggestOnly,
            }],
            konfidenz: KONF_STIL,
            evidence: vec![
                ev("anchor", &anker),
                ev("structure", "wiederholung"),
                ev("expected", lemma),
            ],
        };
        ctx.push_with_kind(b, Kind::Style);
    }
}

/// OG-DE-STIL-0027: gleicher Satzanfang in aufeinanderfolgenden Sätzen (Hinweis).
pub fn check_satzanfang(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-STIL-0027") else {
        return;
    };
    if ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    // Sätze sind nach tok_start sortiert: binäre Suche statt linearer Suche je Satz (Laufzeit, J-1).
    let Ok(i) = seg
        .sentences
        .binary_search_by_key(&satz.tok_start, |s| s.tok_start)
    else {
        return;
    };
    if i < 1 {
        return;
    }
    let before = seg.sentences[i - 1];
    if !ends_satz(&before) {
        return;
    }
    let Some(head) = seg.tokens.get(satz.tok_start as usize) else {
        return;
    };
    if head.kind != TokenKind::Word {
        return;
    }
    // Der Satz muss mehr als drei Tokens haben (ohne Leerraum); Doppelpunkt oder Gedankenstrich im Anfang heben den Befund auf.
    // Mehr als drei Tokens ohne Leerraum (ohne Allokation gezählt, Laufzeit J-1).
    let parts = seg.tokens[satz.tok_start as usize..satz.tok_end as usize]
        .iter()
        .filter(|t| t.kind != TokenKind::Space)
        .take(4)
        .count();
    if parts <= 3 {
        return;
    }
    let anfang_stoert = seg.tokens
        [satz.tok_start as usize..(satz.tok_start as usize + 4).min(satz.tok_end as usize)]
        .iter()
        .any(|t| t.kind == TokenKind::Punct && matches!(tok_text(text, t), ":" | "–" | "-" | "—"));
    if anfang_stoert {
        return;
    }
    // Gleiche Kleinschreibung ohne Kopie (Laufzeit, Runde 2): erst der Vergleich, dann die Kleinschreibung nur bei Treffern.
    let head_text = tok_text(text, head);
    let first_before = seg
        .tokens
        .get(before.tok_start as usize)
        .filter(|t| t.kind == TokenKind::Word)
        .map(|t| tok_text(text, t));
    if !first_before.is_some_and(|v| equal_kleinschreibung(v, head_text)) {
        return;
    }
    let wort = head_text.to_lowercase();
    let adverb = ADVERBIEN.contains(&wort.as_str());
    if !adverb {
        // Drei aufeinanderfolgende Sätze mit demselben Anfangswort. Diese Variante braucht den zweitvorherigen Satz; der Adapter
        // liefert je Seite nur einen Nachbarsatz (kernel.mjs), daher ist sie nicht schnittinvariant und abgeschaltet
        // (J-1, Entscheidung Opus offen; Vertragsvorschlag in BERICHT.txt).
        if !DREISATZ_AKTIV || i < 2 {
            return;
        }
        let zweivorher = seg.sentences[i - 2];
        let second = seg
            .tokens
            .get(zweivorher.tok_start as usize)
            .filter(|t| t.kind == TokenKind::Word)
            .map(|t| tok_text(text, t));
        if !second.is_some_and(|v| equal_kleinschreibung(v, head_text)) || !ends_satz(&zweivorher) {
            return;
        }
    }
    let anker = tok_text(text, head).to_string();
    let b = Finding {
        rule: regel,
        start: head.start,
        end: head.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: KONF_HINWEIS,
        evidence: vec![
            ev("anchor", &anker),
            ev(
                "structure",
                if adverb {
                    "adverb-zwei-saetze"
                } else {
                    "anfang-drei-saetze"
                },
            ),
            ev("expected", ""),
        ],
    };
    ctx.push_with_kind(b, Kind::Hint);
}
