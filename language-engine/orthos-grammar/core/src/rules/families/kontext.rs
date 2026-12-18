// W7-GrammatikEngine: Familie KONTEXT (Owner M2-D5, erweitert M4-D11), vorbehaltlich C0.
// Regeln OG-DE-KONTEXT-0001 bis 0004: „das“ statt „dass“, „dass“ statt „das“, „seit“ statt „seid“, „seid“ statt „seit“.
// Regeln OG-DE-KONTEXT-0005 bis 0008 (M4-D11): „den“/„denn“, „war“/„wahr“, „wenn“/„wen“, Höflichkeitsgroßschreibung „Sie“.
// Lesen ausschließlich die Vertragsviews (Segmentation, Lexicon::analyze über rules::words). Keine eigene Tokenisierung,
// kein Satzschnitt, kein Wörterbuchzugriff außerhalb der Lexik; keine Valenz- oder Historikdaten. Mehrdeutigkeit ergibt
// keinen Befund: alle Lesarten der beteiligten Wörter müssen den Fehler tragen. Direkte Rede (IN_SPEECH) bleibt ohne
// Befund, weil die Mundartliste der Projekteinstellung im Kern nicht gelesen wird (nur Views). Ausnahme: 0008 prüft die
// Anrede in direkter Rede (dort steht die Anrede), und die Frage dort braucht eine Anredeform im Satz.
// Zweig c der Regel 0008 (Briefkontext, M5-D11c, vorbehaltlich C0) steht in brief.rs und läuft nur, wenn die Zweige a und b
// für den Satz keinen Befund melden. M5-A5 (Vorfilter, ohne Wirkung auf die Befunde): Zweig c läuft nur, wenn im Satz ein
// kleingeschriebenes „sie“ oder „ihnen“ steht und im Text ein Briefkontextmerkmal vorliegt. Das Merkmal wird je Prüfung einmal
// ermittelt (Zwischenstand BRIEF_MERKMAL, zurückgesetzt beim ersten Satz einer Prüfung).
// Komplexität je Satz: O(W · K + W · L) mit W Wörtern, K Lesarten je Wort (höchstens 64) und L Länge des Teilsatzes.
mod brief;
mod das;
mod denn;
mod hoeflich;
// P1 (R3, OG-DE-KONTEXT-0043): „dass“ vor einem Nomen ohne Verbletztsatz wird „das“ (nomen.rs).
mod nomen;
mod satz;
mod seit;
mod verwechs;
// P5 (K21, OG-DE-KONTEXT-0044): Komparativ + „wie“ statt „als“ (wie_als.rs).
mod wahr;
mod wenn;
mod wie_als;
// Paket 7b (K65 und K66, OG-DE-KONTEXT-0046 und -0045): „wenn“ statt „ob“ in indirekter Frage (Hinweis), „nicht“ statt „kein“ (Hinweis; p7b.rs).
mod p7b;

#[cfg(test)]
mod a5_tests;
#[cfg(test)]
mod glp3_tests;
#[cfg(test)]
mod m4_tests;
#[cfg(test)]
mod m5_tests;
#[cfg(test)]
mod tests;

// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Zelle je Satz angenommen; KONTEXT bildet die Satzsicht noch selbst.
use super::super::sicht::ViewCell;
use super::super::Ctx;
use crate::contract::{Kind, Segmentation, Sentence, TokenKind};
use crate::rules::{Finding, EPOCHE_MODERN};
use satz::SentenceView;
use std::cell::Cell;

/// Befund der Familie mit seiner Befundart (Fehler oder Hinweis). Hinweise werden nie als Fehler zugestellt (GL-P3, G24).
type Fund = (Finding, Kind);

/// Zwischenstand des Briefkontextmerkmals je Prüfung (M5-A5): unbekannt, nein oder ja. Der erste Satz einer Prüfung setzt
/// ihn auf unbekannt zurück; dadurch gilt er nur für den Text, aus dem er ermittelt wurde.
const MERKMAL_UNBEKANNT: u8 = 0;
const MERKMAL_NEIN: u8 = 1;
const MERKMAL_JA: u8 = 2;
thread_local! {
    static BRIEF_MERKMAL: Cell<u8> = const { Cell::new(MERKMAL_UNBEKANNT) };
}

/// Prüft einen Satz mit den Regeln der Familie KONTEXT. `teil_idx`: Teilsätze des Satzes in seg.clauses.
/// Ungültige Views oder abgeschnittene Analysen beenden die Prüfung dieses Satzes ohne Befund.
/// Komplexität O(W · K + W · L) je Satz (W Wörter, K Lesarten je Wort, L Länge des Teilsatzes).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    // M5-A5: Der erste Satz einer Prüfung (seg.sentences[0]) setzt das Briefkontextmerkmal zurück. Dies geschieht vor jeder
    // Rückkehr, damit kein Zwischenstand aus einer früheren Prüfung weiterwirkt.
    if std::ptr::eq(satz, seg.sentences.as_ptr()) {
        BRIEF_MERKMAL.with(|m| m.set(MERKMAL_UNBEKANNT));
    }
    // Vorfilter (ohne Wirkung auf die Befunde): nur Sätze mit einem Auslöser werden analysiert. Komplexität O(T).
    // B-A1: Die Verwechslungsregeln (verwechs.rs) haben einen eigenen Vorfilter; die Altregeln laufen nur wie bisher.
    let old = enthaelt_ausloeser(ctx.text, seg, satz);
    let neu = verwechs::prefilter(ctx.text, seg, satz);
    // P5 (K21): eigener Vorfilter für „wie“ (OG-DE-KONTEXT-0044); ohne „wie“ im Satz läuft der Zweig nicht.
    let like = wie_als::prefilter(ctx.text, seg, satz);
    // Paket 7b: eigener Vorfilter (Satz enthält „wenn“ oder „nicht“), ohne Wirkung auf die übrigen Regeln.
    let p7b_new = p7b::prefilter(ctx.text, satz.start as usize, satz.end as usize);
    if !old && !neu && !like && !p7b_new {
        return;
    }
    // PERF-1b (Schritt 1): die Wortsicht des Satzes kommt aus der gemeinsamen Zelle (keine zweite Analyse je Wort).
    let Some(base) = zelle.fetch(ctx, seg, part_idx) else {
        return;
    };
    let Some(sicht) = SentenceView::from_cell(seg, satz, base) else {
        return;
    };
    let mut findings: Vec<Fund> = Vec::new();
    if old {
        // RA (GLP3-001, Entscheidung Opus): Die Konjunktion heißt in den historischen Schreibungen 1996 und 1901 „daß“; modern „dass“.
        let spelling = if ctx.epoch == EPOCHE_MODERN {
            "dass"
        } else {
            "daß"
        };
        das::check_das(ctx.text, &sicht, spelling, &mut findings);
        das::check_that(ctx.text, &sicht, &mut findings);
        seit::check_since(ctx.text, &sicht, satz.terminal, &mut findings);
        seit::check_seid(ctx.text, &sicht, base, satz.terminal, &mut findings);
        // P1 (R3): nach KONTEXT-0002 (das/dass), damit dessen Befund an derselben Stelle geprüft werden kann.
        nomen::check(&sicht, &mut findings);
        denn::check(ctx.text, &sicht, satz.terminal, &mut findings);
        wahr::check(&sicht, &mut findings);
        wenn::check(ctx.text, &sicht, satz.terminal, &mut findings);
        let before_polite = findings.len();
        hoeflich::check(ctx.text, &sicht, satz.terminal, &mut findings);
        if findings.len() == before_polite && letter_possible(ctx.text, seg, satz) {
            brief::check(
                ctx.text,
                seg,
                satz,
                ctx.lex,
                ctx.region,
                &sicht,
                &mut findings,
            );
        }
    }
    if neu {
        verwechs::check(ctx.text, &sicht, &mut findings);
    }
    if like {
        wie_als::check(ctx.text, &sicht, &mut findings);
    }
    if p7b_new {
        p7b::check_ob_if(ctx.text, &sicht, &mut findings);
        p7b::check_not_no(
            ctx.text,
            p7b::folgesatz(ctx.text, satz.end as usize),
            &sicht,
            &mut findings,
        );
    }
    for (b, art) in findings {
        ctx.push_with_kind(b, art);
    }
}

/// Vorfilter für Zweig c der Regel 0008 (M5-A5, ohne Wirkung auf die Befunde). Der Zweig meldet nur, wenn im Satz ein
/// kleingeschriebenes „sie“ oder „ihnen“ steht (brief::pruefe klassifiziert nur diese Wortformen) und im Text ein
/// Briefkontextmerkmal vorliegt (brief::briefkontext_im_text setzt jede Befundbedingung voraus). Beide Bedingungen sind
/// notwendig. Komplexität O(T) je Satz; das Merkmal kostet O(T) je Prüfung.
fn letter_possible(text: &str, seg: &Segmentation, satz: &Sentence) -> bool {
    candidate_im_satz(text, seg, satz) && briefmerkmal(text, seg)
}

/// Enthält der Satz ein Wort „sie“ oder „ihnen“ in Kleinschreibung (Wortform des Tokens)? Komplexität O(T) mit T Tokens des Satzes.
fn candidate_im_satz(text: &str, seg: &Segmentation, satz: &Sentence) -> bool {
    let Some(tokens) = seg
        .tokens
        .get(satz.tok_start as usize..satz.tok_end as usize)
    else {
        return false;
    };
    tokens.iter().any(|t| {
        t.kind == TokenKind::Word
            && matches!(
                text.get(t.start as usize..t.end as usize),
                Some("sie" | "ihnen")
            )
    })
}

/// Briefkontextmerkmal des Textes (M5-A5): je Prüfung einmal ermittelt und im Zwischenstand BRIEF_MERKMAL gehalten.
fn briefmerkmal(text: &str, seg: &Segmentation) -> bool {
    let gespeichert = BRIEF_MERKMAL.with(|m| m.get());
    if gespeichert != MERKMAL_UNBEKANNT {
        return gespeichert == MERKMAL_JA;
    }
    let ja = brief::briefkontext_im_text(text, seg);
    BRIEF_MERKMAL.with(|m| m.set(if ja { MERKMAL_JA } else { MERKMAL_NEIN }));
    ja
}

/// Enthält der Satz eines der Auslösewörter? Nur dann kann eine Regel der Familie einen Befund erzeugen. Auslöser:
/// das, dass, daß, seit, seid (am Satzanfang großgeschrieben), den, denn, war, wahr, wenn, Wenn, sie (M4-D11), ihnen (M5-D11c).
/// Komplexität O(T) mit T Tokens des Satzes.
fn enthaelt_ausloeser(text: &str, seg: &Segmentation, satz: &Sentence) -> bool {
    let Some(tokens) = seg
        .tokens
        .get(satz.tok_start as usize..satz.tok_end as usize)
    else {
        return false;
    };
    tokens.iter().any(|t| {
        t.kind == TokenKind::Word
            && text.get(t.start as usize..t.end as usize).is_some_and(|w| {
                matches!(
                    w,
                    "das"
                        | "dass"
                        | "daß"
                        | "Das"
                        | "Dass"
                        | "Daß"
                        | "seit"
                        | "seid"
                        | "Seit"
                        | "Seid"
                        | "den"
                        | "denn"
                        | "war"
                        | "wahr"
                        | "wenn"
                        | "Wenn"
                        | "wen"
                        | "Wen"
                        | "sie"
                        | "ihnen"
                )
            })
    })
}
