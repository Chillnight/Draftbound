// W7-GrammatikEngine: Satzweise Verarbeitung der Regeln (Owner Paket D), vorbehaltlich C0.
// Liest je Satz die Teilsaetze aus der Segmentation (Vertragsview), bildet die Wortsichten mit dem Satzanfang (erstes Wort
// nach Entfernen der Erwaehnungen, wie JS) und ruft die Teilsatzpruefung. Ungueltige Views oder abgeschnittene Analysen
// beenden die Pruefung dieses Satzes ohne Befund (konservativ, Ambiguitaet heisst keine Meldung).
// Komplexitaet je Satz: O(T + W * K) mit T Tokens, W Woertern und K Analysen je Wort (<= 64).
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Die Wortsichten kommen aus der gemeinsamen Sicht je Satz (sicht.rs).
use super::clause;
use super::comma;
use super::sicht::ViewCell;
use super::words::Wd;
use super::Ctx;
use crate::contract::{Boundary, Satzart, Segmentation, Sentence, TokenKind};

/// Ein nichtleerer Teilsatz: Bereich der gemeinsamen Wortsicht (ohne Kopie) und seine Endgrenze. F5c: `behind_insertion`
/// holds the words behind an insertion right behind the part (SatzView::behind_insertion, read by the copula check).
struct Teil<'s, 'a> {
    words: &'s [Wd<'a>],
    boundary: Boundary,
    behind_insertion: &'s [Wd<'a>],
}

/// Prueft einen Satz. `teil_idx` sind die Indizes der Teilsaetze dieses Satzes in seg.clauses (in Reihenfolge).
/// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(tokens) = seg
        .tokens
        .get(satz.tok_start as usize..satz.tok_end as usize)
    else {
        return;
    };
    // JS lastSondernStart: letzte Position von "sondern" in allen Tokens des Satzes.
    let mut last_but: Option<u32> = None;
    for t in tokens {
        // OPT-1: ohne Kopie für ASCII (gleich wie to_lowercase() == "sondern").
        if t.kind == TokenKind::Word
            && ctx
                .text
                .get(t.start as usize..t.end as usize)
                .is_some_and(|s| {
                    if s.is_ascii() {
                        s.eq_ignore_ascii_case("sondern")
                    } else {
                        s.to_lowercase() == "sondern"
                    }
                })
        {
            last_but = Some(t.start);
        }
    }
    let is_question = satz.satzart() == Satzart::Frage;
    // F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Sicht des Satzes, beim ersten Zugriff gebildet und geteilt.
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let parts: Vec<Teil> = sicht
        .parts
        .iter()
        .enumerate()
        .map(|(index, t)| Teil {
            words: sicht.word_range(t),
            boundary: t.boundary,
            behind_insertion: sicht.behind_insertion(index),
        })
        .collect();
    // PERF-1b: eine Hilfsliste für alle Teilsätze des Satzes (Inhalt je Teilsatz wie zuvor: die Wörter aller früheren Teilsätze).
    let mut earlier: Vec<&Wd> = Vec::new();
    for (ci, part) in parts.iter().enumerate() {
        earlier.clear();
        earlier.extend(parts.iter().take(ci).flat_map(|t| t.words.iter()));
        let prev = ci
            .checked_sub(1)
            .and_then(|k| parts.get(k))
            .map_or(Boundary::None, |t| t.boundary);
        comma::check_clause(
            ctx,
            part.words,
            &earlier,
            last_but,
            is_question,
            ci == 0,
            prev,
            part.behind_insertion,
            clause::seit_clause(sicht, ci, is_question) != clause::SeitClause::No,
        );
    }
}
