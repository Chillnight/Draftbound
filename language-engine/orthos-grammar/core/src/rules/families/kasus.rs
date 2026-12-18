// W7-GrammatikEngine: Familie KASUS/VERB (Owner M2-D6), vorbehaltlich C0.
// Regeln: OG-DE-KASUS-0001 (Akkusativobjekt statt Dativ nach reinem Dativverb, Katalog Nr. 6),
// OG-DE-VERB-0001 (sein statt haben vor transitivem Partizip mit Akkusativobjekt, Nr. 34),
// OG-DE-VERB-0002 (haben statt sein vor Partizip aus der Sein-Liste, Nr. 36). Lesen nur Views: Wortsicht
// (words::analyze), Lexikon analyze/synthesize, Teilsatzgrenzen und Tokenflags der Segmentation.
// Mehrdeutigkeit => keine Meldung. Teilsätze mit direkter Rede (Tokenflag IN_SPEECH) bleiben unberührt, weil
// Mundartmerkmale nicht erkennbar sind. Komplexität je Satz: O(T + W * (Fenster 6 + Analysen 64)).
mod akkverb;
// Free adverbials after a preposition (location, manner): shared by OG-DE-KASUS-0018 and -0028.
mod angabe;
// QG4 P5: case of the second and further conjuncts under one preposition (konjunkte.rs).
mod konjunkte;
pub(crate) mod listen;
// GL-P4 Runde 2: gemeinsame Hilfen der sicheren Teilzweige (Personalpronomen-Ersatz, Subjektpronomen).
mod ersatzinf;
pub(crate) mod np;
mod objekt;
mod praep;
mod sicher;
mod verb;
// RA (Fachurteil G27): Imperativ mit e/i-Wechsel, OG-DE-VERB-0007.
mod imperativ;
// RK24-REST: Futur ohne Hilfsverb (OG-DE-VERB-0076, futur2.rs).
mod futur2;
mod partizip;
mod zu_partikel;
// GL-2b: Rektion nach der eigenen Valenzliste (GL-4); Tabellen in valenz_daten.rs (generiert).
mod rektion;
pub(crate) mod valenz;
mod valenz_daten;
// Comparison phrases („wie ein Fisch“): shared by OG-DE-KASUS-0001, -0002 and -0027.
mod vergleich;
// B-G1: Kernregeln KASUS-0012 bis -0016 und KONGRUENZ-0009 (Lage, Verschmelzung, Kopula, es gibt, Reflexiv, Doppelbegleiter).
mod glb1;
// B-G2a: Regel OG-DE-KASUS-0018 (Präpositionalobjekt mit festem Kasus) und ihre generierte Liste.
mod praepobj;
mod praepobj_daten;
mod praepobj_herkunft;
// Paket 18 Teil A: falsche Präposition bei festem Präpositionalobjekt (KASUS-0028) und Orts- und Richtungsangaben (KASUS-0029).
mod p18a_ort;
mod p18a_praep;
mod p18a_refl;
// RK24-P10 (RK-DATIV): Dativverben im Imperativ, Partizip und Nebensatz sowie Richtung nach schicken/bringen (KASUS-0050 bis -0053).
mod p10_rekt;
// RK24-P18 PRONOMEN (KASUS-0054 bis -0057).
pub(crate) mod p18_pron;
// B-G2a: Verschmelzungen (KASUS-0019 bis -0021) und Zeit- und Zahlangaben (KASUS-0022, -0024).
#[cfg(test)]
mod laufzeit;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_glp4;
#[cfg(test)]
mod tests_verb_m4;
mod verschm;
pub(super) mod zeitpraep;

// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Teilsätze und Wortsichten aus der gemeinsamen Sicht je Satz.
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::Ctx;
use crate::contract::{Segmentation, Sentence};
use crate::rules::tags;

// M3-D10f: Prädikate für die Präpositionsregel der KONGRUENZ-0004 (Kopfnomen im regierten Kasus mit passender Zahl).
pub(crate) use np::{nomen_has_kasus_with_number, numbers_the_phrase, Kasus, Np};
// F12: the closed verb classes and the particle of a separable verb, read by families/governor.rs.
pub(super) use glb1::LAGE;
pub(super) use p18a_ort::{AUFENTHALT, BEWEGUNG};
pub(super) use p18a_praep::partikel_am_end;
pub(super) use rektion::PLATZIERUNG;

/// Regelkennungen der Familie (Index wird über rules::rule_index bestimmt, nie fest).
pub(crate) const ID_KASUS_0001: &str = "OG-DE-KASUS-0001";
pub(crate) const ID_VERB_0001: &str = "OG-DE-VERB-0001";
pub(crate) const ID_VERB_0002: &str = "OG-DE-VERB-0002";
pub(crate) const ID_KASUS_0002: &str = "OG-DE-KASUS-0002";
pub(crate) const ID_KASUS_0003: &str = "OG-DE-KASUS-0003";
// Paket 16 (Ziel B): Nominativphrase als Akkusativobjekt („Ich habe ein Hund“), akkverb.rs.
pub(crate) const ID_KASUS_0027: &str = "OG-DE-KASUS-0027";
// RP-K (Fachurteil G27): Registeroption Genitivpräposition mit erkennbarem Dativ (Befundart Option, nie Fehler).
pub(crate) const ID_KASUS_0011: &str = "OG-DE-KASUS-0011";

/// Familienregeln KASUS/VERB für einen Satz (Aufruf aus families::check nach den D1-Regeln).
/// Komplexität: O(W * (Fenster 6 + Analysen 64)) mit W Wörtern des Satzes; Teilsätze einzeln.
/// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Teilsätze, Wortbereiche und Rede-Kennzeichen kommen aus der
/// gemeinsamen Sicht je Satz. Ungültige Sicht (abgeschnittene Analyse, Nicht-Wort-Token) beendet den Satz ohne Befund.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    for (ti, part) in sicht.parts.iter().enumerate() {
        // Direct speech: the case after a preposition has attested colloquial variants („mit die Kinder“, „wegen dem Regen“), so
        // the preposition rules (OG-DE-KASUS-0003, -0011) stay silent there, like the other government rules of the family.
        // Only forms without a colloquial variant are checked in speech (below).
        if part.rede {
            // Paket 14 (K104): der doppelte Begleiter prüft auch Rede (Modus PA).
            messe_unter!(
                crate::rules::profil::KA_GLB1,
                glb1::check_rede(ctx, sicht.word_range(part))
            );
            // RK24-P18: fehlendes Reflexivum und Pronomen statt sich sind keine umgangssprachlichen Formen; sie gelten auch in Rede.
            messe_unter!(
                crate::rules::profil::KA_PRAEPOBJ,
                p18_pron::check_rede(ctx, sicht.word_range(part))
            );
            messe_unter!(4, futur2::check(ctx, sicht.word_range(part)));
            continue;
        }
        let ws = sicht.word_range(part);
        messe_unter!(3, objekt::check(ctx, ws));
        messe_unter!(4, verb::check(ctx, ws));
        messe_unter!(5, akkverb::check(ctx, ws));
        messe_unter!(5, akkverb::check_nominativ(ctx, ws));
        messe_unter!(4, futur2::check(ctx, ws));
        // RP-K: die Registeroption OG-DE-KASUS-0011 läuft in praep::pruefe innerhalb derselben Wortschleife.
        messe_unter!(6, praep::check(ctx, ws, part.boundary));
        messe_unter!(7, partizip::check(ctx, ws));
        messe_unter!(8, ersatzinf::check(ctx, ws));
        // GL-2c (Glossar 08.26): Ersatzinfinitiv nach Modalverb, OG-DE-VERB-0006.
        ersatzinf::check_modal(ctx, ws);
        // RA (Fachurteil G27): Dreiverbgruppe und Ersatzinfinitiv bei brauchen, ebenfalls OG-DE-VERB-0006.
        ersatzinf::pruefe_dreiverb(ctx, ws);
        ersatzinf::pruefe_brauchen(ctx, ws);
        // RA: Imperativform mit e/i-Wechsel (OG-DE-VERB-0007), nur am Satzanfang im ersten Teilsatz mit Ausrufezeichen.
        messe_unter!(
            crate::rules::profil::KA_IMPERATIV,
            imperativ::check(ctx, ws, ti, part.boundary, satz)
        );
        messe_unter!(9, zu_partikel::check(ctx, ws));
        // GL-2b (G24): Rektion nach der eigenen Valenzliste; nur belegte Einträge und sichere Befunde.
        messe_unter!(
            crate::rules::profil::REK_PRAEP,
            rektion::check_praep(ctx, ws, part.boundary)
        );
        messe_unter!(
            crate::rules::profil::REK_VERB_KASUS,
            rektion::check_verb_kasus(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::REK_VERB_PRAEP,
            rektion::check_verb_praep(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::REK_ADJ_PRAEP,
            rektion::check_adj_praep(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::REK_WECHSEL,
            rektion::check_switch(ctx, ws, sicht.behind_insertion(ti))
        );
        // B-G1: Muster der Nominalgruppe und Rektion (glb1.rs), nur sichere Befunde.
        messe_unter!(crate::rules::profil::KA_GLB1, glb1::pruefe(ctx, ws));
        // B-G2a: Präpositionalobjekt nach Verb, Nomen oder Adjektiv (Liste praepobj_daten.rs), nur sichere Einträge und Löser.
        messe_unter!(crate::rules::profil::KA_PRAEPOBJ, praepobj::pruefe(ctx, ws));
        messe_unter!(
            crate::rules::profil::KA_PRAEPOBJ,
            p18a_praep::pruefe(ctx, ws)
        );
        messe_unter!(crate::rules::profil::KA_PRAEPOBJ, p18a_ort::check(ctx, ws));
        messe_unter!(crate::rules::profil::KA_PRAEPOBJ, p18a_refl::check(ctx, ws));
        messe_unter!(crate::rules::profil::KA_PRAEPOBJ, p10_rekt::pruefe(ctx, ws));
        messe_unter!(crate::rules::profil::KA_PRAEPOBJ, p18_pron::check(ctx, ws));
        messe_unter!(
            crate::rules::profil::KA_VERSCHM,
            verschm::check_superlativ(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::KA_VERSCHM,
            verschm::check_phrase(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::KA_VERSCHM,
            verschm::check_kongruenz(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::KA_VERSCHM,
            verschm::pruefe_umgangssprache(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::KA_ZEITPRAEP,
            zeitpraep::check_time(ctx, ws)
        );
        messe_unter!(
            crate::rules::profil::KA_ZEITPRAEP,
            zeitpraep::check_number(ctx, ws)
        );
    }
    // QG4 P5: the conjuncts behind "und", "oder" or a comma stand under the same preposition (a chain crosses clause boundaries at commas).
    konjunkte::check(ctx, sicht);
}

/// Wort ist für Regelschlüsse sicher: keine Deklaration, keine Abschneidung, keine Elision, mindestens eine Analyse.
fn sicher(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

/// Nur Adverbien oder Negation (keine Nominal- oder Verbanalyse). Eine Konjunktionslesart neben einer Adverblesart („auch“,
/// „nur“, „noch“, „so“) zählt ebenfalls: zwischen finitem Verb und Objekt ist nur der Adverbgebrauch möglich (heuristisch,
/// Satzbau). Komplexität: O(a) mit a Analysen des Wortes.
fn is_adverb(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| tags::any_prefix(&a.tag, &["ADV", "NEG"]))
        && w.an
            .iter()
            .all(|a| tags::any_prefix(&a.tag, &["ADV", "NEG", "KON"]))
}

/// Ein Verbwort (irgendeine VER-Analyse, finit oder infinit): begrenzt die Phrase vor dem Partizip.
fn verbish(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Ein Verbwort steht ab Index `von` im Teilsatz.
fn verb_after(ws: &[Wd], from: usize) -> bool {
    ws.get(from..).is_some_and(|rest| rest.iter().any(verbish))
}

/// P2b (K15): ein finites Verbwort steht ab Index `von` im Teilsatz (Partizipien und Infinitive zählen nicht).
fn verb_after_fin(ws: &[Wd], von: usize) -> bool {
    ws.get(von..)
        .is_some_and(|rest| rest.iter().any(|w| w.any_finite()))
}
