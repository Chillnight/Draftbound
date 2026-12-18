// W7-GrammatikEngine: Familie ZEICHEN (Owner M4-D12), vorbehaltlich C0.
// Regeln OG-DE-ZEICHEN-0001 bis 0005: ungepaarter Gedankenstrich (Einschub mit Verbpartikel), fehlendes Fragezeichen,
// ungepaarte Klammer (je Absatz), Doppelpunkt vor Aufzählung nach Ankündigung, Schlusszeichen am Absatzende.
// GL-2a: OG-DE-ZEICHEN-0006 (Großschreibung nach dem Doppelpunkt vor einem Satz, doppel_gross) und OG-DE-ZEICHEN-0007
// (Doppelpunkt vor einer Reihungskonjunktion, doppel_konj), jeweils am Blockende der Regeltabelle angehängt.
// Lesen ausschließlich die Vertragsviews (Segmentation, Lexicon::analyze über rules::words). Keine eigene Tokenisierung,
// kein eigener Satzschnitt, keine Valenz- oder Historikdaten. Rede (IN_SPEECH), Erwähnungen (MENTION) und abgeschnittene
// Analysen bleiben ohne Befund. Präzision vor Recall: Was nicht eindeutig ist, meldet die Familie nicht.
// Komplexität je Satz: O(T + W · K) mit T Tokens, W Wörtern und K Lesarten je Wort (höchstens 64); die Absatzprüfung
// der Klammern läuft einmal je Absatz, O(L) mit L Tokens des Absatzes.
mod abkuerzung;
mod anfuehrung;
mod apostroph;
// QG2 (OG-DE-ZEICHEN-0049): U+201A als Apostroph vor einer Klitikform (apostroph_anfuehrung.rs).
mod apostroph_anfuehrung;
mod doppel;
mod doppel_gross;
mod doppel_konj;
mod ergaenzung;
mod frage;
mod gedanken;
mod klammer;
mod quote_role;
mod schachtelung;
// J-1 (Gruppe B): Typografie und Zeichensetzung (OG-DE-ZEICHEN-0013 bis -0016, -0018) und ungepaarte Anführungszeichen (-0017).
mod anfuehrung_paar;
mod leer;
mod schluss;
mod sicht;
// B-E1 (Katalogteil E, vorbehaltlich C0): Anführung, Apostroph, Typografie, Komma-Lexik (RK-E-…); Befunde in e_regeln.rs.
mod e_regeln;
// B-E2 (Katalog E, Runde 2): neue Regeln in e2.rs.
mod e2;
// F9-DE K3-3: the constructs in which „z. B.“ and „u. a.“ open an addition (einleiter_zusatz.rs, used by komma_e2.rs).
mod einleiter_zusatz;
mod komma_e2;
// Paket 7b (K48, OG-DE-ZEICHEN-0038): Zollzeichen ″ an der Stelle einer Anführung (zollzeichen.rs).
mod zollzeichen;
// Paket 19 Teil B (OG-DE-ZEICHEN-0040 bis 0042, OG-DE-KOMMA-0046): direkte Frage mit Punkt, Akut statt Apostroph, Komma vor Klammer, Komma nach Vorfeld (p19b.rs).
mod p19b;
// QG4 P1: OG-DE-KOMMA-0047 version 2 (and_comma.rs).
pub(crate) mod and_comma;
// QG4 P3: OG-DE-KOMMA-0097 (focus_comma.rs).
mod focus_comma;
// QG4 P4: OG-DE-ZEICHEN-0044 version 2 (name_genitive.rs).
mod name_genitive;
mod p6;
// RK24-Pilot P1 RED (OG-DE-KOMMA-0050/-0051, OG-DE-GROSS-0006, OG-DE-KONTEXT-0056/-0057): Rede, Anrede, Anführungspaare (p1red.rs).
mod p1red;

#[cfg(test)]
mod tests;
// GL-P2 (Präzisionsrunde): Tests je Zweig und Konfidenz-Inventar.
#[cfg(test)]
mod glp2_tests;

// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Zelle je Satz angenommen; ZEICHEN bildet die Tokensicht noch selbst.
use super::super::sicht::ViewCell;
use super::super::Ctx;
use crate::contract::{Segmentation, Sentence, TokenKind};
use crate::rules::struktur;
use crate::rules::words::Wd;
use sicht::Sicht;

/// Prüft einen Satz mit den Regeln der Familie ZEICHEN. `teil_idx` wird nicht benötigt (Tokensicht genügt).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    // Paket 7b (K48): Zollzeichen als Anführung; unabhängig von der Wortsicht des Satzes.
    zollzeichen::check(ctx, satz);
    // F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Wortanalysen aus der gemeinsamen Sicht des Satzes, soweit gleich.
    let source = cell.fetch(ctx, seg, part_idx);
    let Some(s) = messe_unter!(
        20,
        Sicht::build(ctx.text, seg, satz, ctx.lex, ctx.region, source)
    ) else {
        return;
    };
    if klammer::paragraph_starts(seg, satz.tok_start as usize) {
        klammer::check_paragraph(ctx, seg, satz.tok_start as usize);
        // J-1: ungepaarte Anführungszeichen je Absatz (OG-DE-ZEICHEN-0017).
        anfuehrung_paar::check_paragraph(ctx, seg, satz.tok_start as usize);
        // RK24 P1 (CTX-T-002): Anführungspaare verschiedener Art (p1red.rs).
        p1red::check_paragraph(ctx, seg, satz.tok_start as usize);
    }
    let after_quotation = vorheriges_zeichen(seg, satz.tok_start as usize).is_some_and(|t| {
        ctx.text
            .get(t.start as usize..t.end as usize)
            .is_some_and(|z| SCHLIESSENDE_ZITATE.contains(&z))
    });
    // RA (Runde 3, Koordinator): Verstext aus der Strukturschicht (dieselbe Quelle wie STELLUNG). In Versen keine Gedankenstrich-Befunde.
    let vers = struktur::verstext(ctx, after_komma_words(&s));
    if !vers {
        messe_unter!(
            crate::rules::profil::ZE_GEDANKEN,
            gedanken::check(ctx, seg, &s)
        );
        messe_unter!(
            crate::rules::profil::ZE_GEDANKEN,
            gedanken::check_bindestrich(ctx, seg, &s)
        );
        // RK24-P6: Einschub ohne Schlussstrich, Maßeinheit mit Punkt, Interjektion ohne Komma.
        // RK24-P6: OG-DE-ZEICHEN-0046 und -0048 sind nicht im Produkt aktiv (Gate: neue Fehlalarme); siehe Bericht.
        p6::pruefe_masseinheit(ctx, seg, &s);
    }
    // J-1 (Gruppe B): Leerraum und Satzzeichen, Satzgrenzen, doppelte Zeichen und Bindestrich mit Leerraum (satzweise).
    messe_unter!(
        crate::rules::profil::ZE_LEER,
        leer::pruefe_doppelleerzeichen(ctx, seg, satz, vers)
    );
    messe_unter!(
        crate::rules::profil::ZE_LEER,
        leer::check_satzzeichen_empty(ctx, seg, satz, vers)
    );
    messe_unter!(
        crate::rules::profil::ZE_LEER,
        leer::pruefe_satzgrenze(ctx, seg, satz, vers)
    );
    messe_unter!(
        crate::rules::profil::ZE_LEER,
        leer::pruefe_doppelzeichen(ctx, seg, satz)
    );
    messe_unter!(
        crate::rules::profil::ZE_LEER,
        leer::check_bindestrich_empty(ctx, seg, satz)
    );
    match frage::erkenne(&s, after_quotation) {
        Some(f) => frage::report(ctx, &s, &f),
        None => {
            // Fortsetzung im PDF-Text: Absatz beginnt klein, oder der folgende Absatz beginnt klein (kein echtes Absatzende).
            let continuation =
                sicht::paragraph_starts_continuation(ctx.text, seg, satz.tok_start as usize)
                    || sicht::starts_continuation(ctx.text, seg, satz.tok_end as usize);
            schluss::check(
                ctx,
                seg,
                &s,
                continuation,
                sicht::follows_satzanfang(ctx.text, seg, satz.tok_end as usize),
            );
        }
    }
    messe_unter!(crate::rules::profil::ZE_DOPPEL, doppel::check(ctx, seg, &s));
    messe_unter!(
        crate::rules::profil::ZE_DOPPEL,
        doppel_gross::check(ctx, &s)
    );
    messe_unter!(crate::rules::profil::ZE_DOPPEL, doppel_konj::check(ctx, &s));
    // GL-2a (Runde 1): Ergänzungsstrich, Apostroph, Anführungszeichen, einfache Anführungszeichen, Abkürzungspunkt.
    messe_unter!(
        crate::rules::profil::ZE_ANFUEHRUNG,
        ergaenzung::check(ctx, &s)
    );
    messe_unter!(
        crate::rules::profil::ZE_ANFUEHRUNG,
        apostroph::check(ctx, &s)
    );
    messe_unter!(
        crate::rules::profil::ZE_ANFUEHRUNG,
        anfuehrung::check(ctx, &s)
    );
    // QG2: Apostroph statt einfachem unterem Anführungszeichen (U+201A vor „ne“, „n“ → „’ne“, „’n“).
    messe_unter!(
        crate::rules::profil::ZE_ANFUEHRUNG,
        apostroph_anfuehrung::check(ctx, seg, satz)
    );
    messe_unter!(crate::rules::profil::ZE_SONST, schachtelung::check(ctx, &s));
    messe_unter!(crate::rules::profil::ZE_SONST, abkuerzung::check(ctx, &s));
    // B-E1 (Katalog E): Regeln der Anführung, des Apostrophs, der Typografie und der Komma-Lexik.
    messe_unter!(
        crate::rules::profil::ZE_E_REGELN,
        e_regeln::pruefe(ctx, seg, satz, &s, vers)
    );
    // B-E2 (Katalog E, Runde 2): Doppelpunkt vor Rede, Klammerkomma, Ordinalzahl, Fragezeichen in Rede und Zitat, Bekräftigung.
    messe_unter!(
        crate::rules::profil::ZE_E2,
        e2::pruefe(ctx, seg, satz, &s, vers)
    );
    // Paket 19 Teil B: Frage mit Punkt, Akut/Gravis, Komma vor Klammer, Komma nach vorangestelltem Satzglied.
    messe_unter!(
        crate::rules::profil::ZE_E2,
        p19b::pruefe(ctx, &s, after_quotation, vers)
    );
    // RK24 P1 RED: Fragezeichen der Rede, Sich, Anredeformen und Sie-Verbform.
    messe_unter!(crate::rules::profil::ZE_E2, p1red::check(ctx, &s, vers));
}

/// RA (Runde 3): Wörter, die nach Komma oder Semikolon einen Teilsatz eröffnen (Eingabe des Versmerkmals aus der Strukturschicht).
fn after_komma_words<'s, 't>(s: &'s Sicht<'t>) -> Vec<&'s Wd<'t>> {
    (0..s.toks.len())
        .filter(|&k| s.toks[k].kind == TokenKind::Punct && matches!(s.toks[k].text, "," | ";"))
        .filter_map(|k| {
            let n = (k + 1..s.toks.len()).find(|&j| s.toks[j].kind != TokenKind::Space)?;
            if s.toks[n].kind == TokenKind::Word {
                s.wort(n)
            } else {
                None
            }
        })
        .collect()
}

/// Schließende Anführungszeichen (vor einem Satz: Begleitsatz der Rede).
const SCHLIESSENDE_ZITATE: &[&str] = &["“", "”", "\"", "»", "«", "’", "‘", "›"];

/// Das letzte Token ohne Leerraum und ohne Zeilenumbruch vor Index `tok_start`, falls vorhanden.
fn vorheriges_zeichen(seg: &Segmentation, tok_start: usize) -> Option<&crate::contract::Token> {
    seg.tokens.get(..tok_start)?.iter().rev().find(|t| {
        !matches!(
            t.kind,
            TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
        )
    })
}
