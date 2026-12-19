// W7-GrammatikEngine: Erweiterungspunkt der Familienregeln (Gerüst Stufe 2, Paket A als Integrator), vorbehaltlich C0.
// Jede Familie besitzt genau ein Untermodul (Owner: die jeweilige D-Aufgabe). Aufruf je Satz nach den D1-Regeln.
// Familienregeln lesen nur Views (Segmentation, Lexicon::analyze/synthesize) und melden ueber Ctx::push mit
// Befund.rule = rules::rule_index("OG-DE-<FAM>-NNNN"). Reihenfolge der Aufrufe = Reihenfolge der Bloecke in RULES.
use self::klassen::Klassen;
use super::sicht::ViewCell;
use super::{Ctx, D1_RULE_COUNT, R_STIL_0001, R_STIL_0025};
use crate::contract::{Segmentation, Sentence};

// F12: closed classes of adverbs of the sentence and of the verb group, read by p19a.rs and komma/aber_pair.rs (families/adverb_classes.rs).
mod adverb_classes;
// F12: the case the place of a noun group asks for and the repairs of its determiner, read by kongruenz and konsistenz_befund (families/governor.rs).
mod governor;
// F12: the lists of the findings that cover a noun group, ordered by that case (families/group_lists.rs).
mod group_lists;
pub(super) use group_lists::covers_group;
pub mod kasus;
pub mod komma;
pub mod kongruenz;
pub mod kontext;
pub mod ortho;
pub mod teilkette;
pub mod zeichen;
// GL-2c (neue Familie STELLUNG, Glossar 11.22 und 11.24): Verbzweit- und Verbletztstellung, OG-DE-STELLUNG-0001 und -0002.
pub mod stellung;
// GL-R (Recall-Ausbau mit dem Konsistenzlöser): Befunde KASUS-0009, KONGRUENZ-0006, KONGRUENZ-0007, KASUS-0010.
mod konsistenz_befund;
// GL-5 (neu, vorbehaltlich C0): Hinweisfamilie HINWEIS (A-H, OG-DE-HINWEIS-0001 und -0002) und Stilfamilie STIL (C-S,
// OG-DE-STIL-0001 bis -0018). Befundarten Hint und Style; nie Error.
pub mod hinweis;
pub mod stil;
// GL-5 Runde 2 (vorbehaltlich C0): kuratierte Lexikmerkmale (Belebtheit, Verbklassen, Adjektivklassen) und die Regeln
// OG-DE-HINWEIS-0003 bis -0009 (hinweis_gl5.rs) sowie OG-DE-STIL-0019 bis -0025 (stil_gl5.rs).
pub mod hinweis_gl5;
pub mod hinweis_phraseme;
pub mod semantik;
pub mod stil_gl5;
// GL-5 Runde 2 (Laufzeit): je Satz einmal gebildete Wortklassen (Bitfelder der Listen) für HINWEIS und STIL.
pub mod gl5index;
pub mod klassen;
// B-G3 (vorbehaltlich C0, G24/G26/G27/G34): Verbformen OG-DE-VERB-0008 bis -0023 (verb_g3.rs mit der geprüften Liste
// verb_g3_daten.rs) und Kongruenz OG-DE-KONGRUENZ-0021 bis -0024 (kong_g4.rs). Nur angehängte Regeln in RULES.
pub mod verb_g3;
mod verb_g3_daten;
// RK24-P19 VERB-MODUS (Katalog G2-014, G2-015, G2-020): OG-DE-VERB-0008 und -0010 (Lexikonformen) und OG-DE-VERB-0060 (families/rk24p19.rs).
pub mod kong_g4;
pub mod rk24p19;
// RK24-P15 VERB-PART (Katalog G2-010, G2-013): Partizip II statt finiter Form nach haben, sein, werden, OG-DE-VERB-0040 (rk24p15.rs).
pub mod rk24p15;
// P1 (R2, Paket 1 „Drei Grundfälle“): Pronomen im Nominativ und finites Verb ohne gemeinsame Lesart, OG-DE-KONGRUENZ-0025.
pub mod kongruenz_p1;
pub mod p7a;
// Paket 13 (Ziel B): OG-DE-KASUS-0026 und OG-DE-KOMMA-0038 (families/p13.rs).
pub mod p13;
// Paket 16 (Ziel B): Formeln der Lernerbriefe (OG-DE-KONGRUENZ-0028 Version 2) und weitere Muster (families/p16.rs).
pub mod p16;
// Paket 17 (Ziel B, Runde 2): Pluralbegleiter mit Dativ-Plural-Nomen und weitere Muster (families/p17.rs).
pub mod p17;
// Paket 18 Teil A (Ziel B): Subjekt-Verb-Kongruenz mit Nominalgruppen (KONGRUENZ-0029) und weitere Regeln (families/p18a.rs).
pub mod p18a;
// Paket 19 Teil A (Ziel B): Satzbau STELLUNG-0003 bis -0006 und weitere Regeln (families/p19a*.rs).
pub mod p19a;
pub mod p19a_fw;
pub mod p19a_ks;
pub mod p19a_ks2;
// RK24-P4 (Paket P4 KASUS): Subjekt, Genitivobjekt, Apposition, Doppelobjekt, Maßangaben und Subjekt-Verb-Muster (families/p4kas.rs).
pub mod p4kas;
// GRAMMATIK-LUECKEN (stage B): reflexive, pronoun, relative and clause constructs (families/grammar_gaps).
pub mod grammar_gaps;
// KONGRUENZ-ABSTAND: subject-verb agreement across an inserted element (families/agreement_distance.rs).
pub mod agreement_distance;
// KONGRUENZ-ABSTAND: guards and report of the subject-verb check shared by KONGRUENZ-0029/-0038/-0039 and the distance rules.
pub(super) mod agreement_guards;
// F5b: copula with a predicative noun group, asked by DB-DE-AGREE-0001 and the subject-verb check of OG-DE-KONGRUENZ-0029/-0038/-0039.
pub(super) mod copula;
// F5b: a noun group read backwards from its head noun, shared by the copula check and the readings of a clause opener.
pub(super) mod noun_group;
// KONGRUENZ-ABSTAND: nominative noun phrases and attributes shared by KONGRUENZ-0038/-0039 and the distance rules.
#[cfg(test)]
mod p11_tests;
#[cfg(test)]
mod p13_tests;
#[cfg(test)]
mod p15_tests;
pub(super) mod subject_phrase;
// RK24-P15 VERB-PART (Entwicklung und Tests, nur Testcode).
#[cfg(test)]
mod rk24p15_tests;
// RK24-P16 RK-PRAEP (Entwicklung und Tests, nur Testcode).
#[cfg(test)]
mod rk24p16_tests;
// RK24-P18 PRONOMEN (Entwicklung und Tests, nur Testcode).
#[cfg(test)]
mod rk24p18_tests;
// RK24-P20 HINWEISE (Entwicklung und Tests, nur Testcode).
#[cfg(test)]
mod rk24p20_tests;
// RK24e Nacharbeit zu RK24c/d (R1: KONGRUENZ-0013 v3; Entwicklung und Tests, nur Testcode).
#[cfg(test)]
mod rk24e_tests;
// RK24-P13R (Substantivierung, ORTH-D-013; Konstrukttests).
#[cfg(test)]
mod p13r_tests;
// RK24-P17 SATZBAU (Konstrukttests).
#[cfg(test)]
mod p17s_tests;
// W7.5-Lieferung: Schalter des Satzgerüsts und P1b-Nachlauf (nur Testcode).
#[cfg(test)]
mod p16_tests;
#[cfg(test)]
mod p17_tests;
#[cfg(test)]
mod w75_tests;
// Paket 17N: Kasus-Nacharbeit (in + Einteilung/Richtung, bis zu als Gradpartikel).
#[cfg(test)]
mod p17n_tests;
// Paket 18 Teil A: Regressionstests (families/p18a_tests.rs).
#[cfg(test)]
mod p18a_tests;
// Paket 17R: begrenzte Regelrevision (Regentenklassen, Doppelbegleiter, Vorschlagsformen, Versionen).
#[cfg(test)]
mod p17r_tests;
// Paket 18 Teil B: Regeln KOMMA-0040 bis 0045, KONTEXT-0047/-0048, ORTHO-0053/-0054, GROSS-0001/-0002, ZEICHEN-0039.
#[cfg(test)]
mod p18b_tests;
// Paket 19 Teil B: Regeln ZEICHEN-0040 bis 0045, KOMMA-0046 bis 0049, KONTEXT-0049, ORTHO-0055 bis 0058, GROSS-0003 bis 0005.
#[cfg(test)]
mod p19b_tests;
// QG2 (Roman-Quercheck): Tests der Regeländerungen und der Regel ZEICHEN-0049 (families/qg2_tests.rs).
#[cfg(test)]
mod qg2_tests;
// QG3 (Roman-Quercheck): Tests der Regeländerungen A bis C (families/qg3_tests.rs).
#[cfg(test)]
mod qg3_tests;
// QG4 (novel cross-check): tests of the recall changes P1 to P7 (families/qg4_tests.rs).
#[cfg(test)]
mod qg4_tests;
// QG5: tests of the general mechanisms M1 to M3 (families/qg5_tests.rs).
#[cfg(test)]
mod qg5_tests;
// Paket P1 RED (RK24): Tests (families/p1red_tests.rs).
#[cfg(test)]
mod p1red_regeln_tests;
#[cfg(test)]
mod p1red_tests;
#[cfg(test)]
mod p3_tests;
#[cfg(test)]
mod p5_tests;
#[cfg(test)]
mod p7_tests;
// Paket 19 Teil A: Regressionstests (families/p19a_tests.rs).
#[cfg(test)]
mod p19a_tests;
// Paket 20: Klärungen vor der Schlussmessung (KASUS-0039, typografische Optionen): Regressionstests (families/p20_tests.rs).
#[cfg(test)]
mod p20_tests;
// RK24-P9 WORT-LISTEN: Regressionstests für T-007, D-014 und D-018 (families/p9_tests.rs).
#[cfg(test)]
mod p9_tests;
// RK24-P19 VERB-MODUS: Entwicklungs- und Regressionstests (families/rk24p19_tests.rs).
#[cfg(test)]
mod rk24p19_tests;
// RK24-P4: Regressionstests (families/p4kas_tests.rs).
#[cfg(test)]
mod p4kas_tests;
#[cfg(test)]
mod p7a_tests;
// W7 Paket 6a: Regressionstests der Präzisionsreparaturen (Beurteilung).
#[cfg(test)]
mod p6a_tests;

/// Prueft einen Satz mit allen Familienregeln. `teil_idx`: Indizes der Teilsaetze dieses Satzes in seg.clauses.
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: die Wortsicht des Satzes kommt aus der gemeinsamen Zelle.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    // Sind alle Regeln ausser den D1-Regeln abgeschaltet, laufen die Familien gar nicht (auch keine Lexikonabfragen);
    // so bleiben die D1-Paritaetstests mit Fixture-Lexik unabhaengig von den Familien.
    // Bits D1_RULE_COUNT bis zur letzten Regel (GL-5: alle Regeln ab Index 9, einschließlich der neuen Regeln ab Index 71)
    // entsprechen den Familienregeln. Nur wenn alle abgeschaltet sind, entfällt der Aufruf.
    if ctx.disabled.range_from(D1_RULE_COUNT, super::RULES.len()) {
        return;
    }
    // PERF-1b (Schritt 3): Nominalphrasen des Satzes einmal bilden; der Speicher ist nur während dieser Satzprüfung aktiv.
    let _np_store = kasus::np::satz_speicher_beginnen();
    messe!(
        crate::rules::profil::KONGRUENZ,
        kongruenz::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KOMMA,
        komma::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONTEXT,
        kontext::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONTEXT,
        ortho::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        kasus::check(ctx, seg, satz, part_idx, cell)
    );
    // GL-R: nach KASUS und KONGRUENZ, damit sichere Befunde unsichere Befunde derselben Stelle ersetzen können.
    messe!(
        crate::rules::profil::GLR,
        konsistenz_befund::check(ctx, seg, satz, part_idx, cell)
    );
    // Paket 13 (Ziel B, Nachrunde Opus): zweiter Durchlauf von KONGRUENZ, KASUS und GL-R in der Nominalphrasen-Sicht mit den Lesarten
    // unbekannter Komposita. Nur Befunde, die der erste Durchlauf nicht liefert, sind neu; sie sind Hinweise (Art H, 850).
    kompositum_durchlauf(ctx, seg, satz, part_idx);
    // Paket 17 (Ziel B): dritter Durchlauf in der Kleinschreibsicht (mitten im Satz großgeschriebene Begleiter und Adjektive der Lernertexte).
    klein_durchlauf(ctx, seg, satz, part_idx, cell);
    messe!(
        crate::rules::profil::ZEICHEN,
        zeichen::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::STELLUNG,
        stellung::check(ctx, seg, satz, part_idx, cell)
    );
    // B-G3: nach den bestehenden Verb- und Kongruenzregeln; Befunde an derselben Stelle entfallen (belegt).
    messe!(
        crate::rules::profil::KASUS,
        verb_g3::check(ctx, seg, satz, part_idx, cell)
    );
    // RK24-P15: Partizip II statt finiter Form nach einem Hilfsverb (OG-DE-VERB-0040), nach den Verbregeln der Familie.
    messe!(
        crate::rules::profil::KASUS,
        rk24p15::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONGRUENZ,
        kong_g4::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONGRUENZ,
        kongruenz_p1::check(ctx, seg, satz, part_idx, cell)
    );
    // P7a (K54, K57, K61, K70): nach den Regeln der Vorgänger; Befunde an derselben Stelle nach melde_k.
    messe!(
        crate::rules::profil::KONGRUENZ,
        p7a::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        p13::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        p16::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        p17::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONGRUENZ,
        p18a::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::STELLUNG,
        p19a::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        p19a_ks::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KASUS,
        p19a_ks2::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::KONGRUENZ,
        p19a_fw::check(ctx, seg, satz, part_idx, cell)
    );
    // RK24-P4: nach allen Vorgängerregeln; Befunde an derselben Stelle nach melde_still bzw. melde_k.
    messe!(
        crate::rules::profil::KASUS,
        p4kas::check(ctx, seg, satz, part_idx, cell)
    );
    // GRAMMATIK-LUECKEN: nach allen Vorgängerregeln; Befunde an derselben Stelle entfallen (melde_still).
    messe!(
        crate::rules::profil::KASUS,
        grammar_gaps::check(ctx, seg, satz, part_idx, cell)
    );
    // RK24-P19: Lexikonformen (OG-DE-VERB-0008, -0010) und Imperativ ihr (OG-DE-VERB-0060) erst nach allen Vorgängerregeln;
    // ein sicherer Befund an derselben Stelle der Vorgänger bleibt bestehen (melde_k).
    messe!(
        crate::rules::profil::KASUS,
        rk24p19::check(ctx, seg, satz, part_idx, cell)
    );
    // KONGRUENZ-ABSTAND: after all predecessor rules; a finding of an earlier rule at the same place stays (report_k keeps certain errors).
    messe!(
        crate::rules::profil::KONGRUENZ,
        agreement_distance::check(ctx, seg, satz, part_idx, cell)
    );
    // Paket 18 Teil B: Kommaregeln nach allen Wortbefunden (Einfügebefunde belegen keine Wortplätze anderer Regeln).
    messe!(
        crate::rules::profil::KOMMA,
        komma::check_p18b(ctx, seg, satz, part_idx, cell)
    );
    // RK24 P3 KOMMA-SATZ: nach P18 Teil B (Befunde an derselben Stelle entfallen, vorhandene Hinweise von KOMMA-0001 werden ersetzt).
    messe!(
        crate::rules::profil::KOMMA,
        komma::check_p3(ctx, seg, satz, part_idx, cell)
    );
    // RK24 P5 NEBENSATZ: nach P3 (ersetzt Teilbefunde der Kommaregeln und Hinweise von STELLUNG-0003 an derselben Stelle).
    messe!(
        crate::rules::profil::KOMMA,
        komma::check_p5(ctx, seg, satz, part_idx, cell)
    );
    // RK24 P7 KOMMA-INF: nach P3 (Befunde an derselben Stelle entfallen).
    messe!(
        crate::rules::profil::KOMMA,
        komma::check_p7(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::HINWEIS,
        hinweis::check(ctx, seg, satz, part_idx, cell)
    );
    messe!(
        crate::rules::profil::HINWEIS,
        hinweis_gl5::check(ctx, seg, satz, part_idx, cell)
    );
    // GL-5 Runde 2 (Laufzeit): die Wortklassen entstehen je Satz nur, wenn eine Stilregel aktiv ist (nicht im Standardprofil).
    let stil_aktiv = !ctx
        .disabled
        .range_from(R_STIL_0001 as usize, R_STIL_0025 as usize + 1);
    let klassen = if stil_aktiv {
        cell.fetch(ctx, seg, part_idx)
            .map(|s| messe!(crate::rules::profil::KLASSEN, Klassen::from(&s.worte)))
    } else {
        None
    };
    messe!(
        crate::rules::profil::STIL,
        stil::check(ctx, seg, satz, part_idx, cell, klassen.as_ref())
    );
    messe!(
        crate::rules::profil::STIL,
        stil_gl5::check(ctx, seg, satz, part_idx, cell, klassen.as_ref())
    );
}

/// Paket 17: Formen der Begleiter (Stamm + Endung) für die Vorprüfung der Kleinschreibsicht.
fn begleiter_form(kl: &str) -> bool {
    const STAEMME: [&str; 22] = [
        "ein", "kein", "mein", "dein", "sein", "ihr", "unser", "euer", "eur", "dies", "jen", "jed",
        "manch", "welch", "solch", "all", "viel", "einig", "ander", "wenig", "mehrer", "d",
    ];
    STAEMME.iter().any(|s| {
        kl.strip_prefix(s).is_some_and(|r| {
            matches!(
                r,
                "" | "e"
                    | "en"
                    | "em"
                    | "er"
                    | "es"
                    | "se"
                    | "sen"
                    | "sem"
                    | "ser"
                    | "ses"
                    | "ie"
                    | "as"
            )
        })
    })
}

/// Paket 17 (Ziel B): Durchlauf in der Kleinschreibsicht. Lernertexte schreiben Begleiter und Adjektive mitten im Satz groß („mit Meiner Freunde“,
/// „in der Technische Universität“); die Lexik kennt diese Formen nicht. Die Sicht (sicht.rs, words.rs) gibt solchen Wörtern die Lesarten
/// ihrer Kleinschreibung (nur Artikel, Possessiv-, Demonstrativ-, Indefinitpronomen und Adjektive zwischen Begleiter und Nomen). Nur Befunde, die
/// ein so gelesenes Wort berühren und die der erste Durchlauf nicht liefert, bleiben; ihre Art und Sicherheit bleibt wie bei der Regel.
fn klein_durchlauf<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    // Vorprüfung auf der Standardsicht: ein großgeschriebenes Wort mitten im Satz ohne Großschreibungslesart (Begleiter) oder nur mit
    // Lesarten eines substantivierten Adjektivs. Die Standardsicht liegt für den Satz schon vor.
    let Some(sicht) = zelle.fetch(ctx, seg, teil_idx) else {
        return;
    };
    let candidate = sicht
        .worte
        .iter()
        .zip(sicht.anfang.iter())
        .any(|(w, &anfang)| {
            !anfang
                && w.first_upper()
                && !w.number
                && !w.declared
                && !w.truncated
                && if w.an.is_empty() {
                    begleiter_form(&w.lower())
                } else {
                    w.an.iter().all(|a| a.tag.ends_with(":ADJ"))
                }
        });
    if !candidate {
        return;
    }
    let cell_k = ViewCell::new_klein();
    if cell_k.fetch(ctx, seg, teil_idx).is_none() {
        return;
    }
    let spans = cell_k.komp_spans();
    if spans.is_empty() {
        return;
    }
    let base: std::collections::HashSet<(u16, u32, u32)> =
        ctx.out.iter().map(|f| (f.rule, f.start, f.end)).collect();
    messe!(
        crate::rules::profil::KONGRUENZ,
        kongruenz::check(ctx, seg, satz, teil_idx, &cell_k)
    );
    messe!(
        crate::rules::profil::KASUS,
        kasus::check(ctx, seg, satz, teil_idx, &cell_k)
    );
    messe!(
        crate::rules::profil::GLR,
        konsistenz_befund::check(ctx, seg, satz, teil_idx, &cell_k)
    );
    // Vorhandene Befunde (erster Durchlauf) bleiben unverändert; neue Befunde müssen ein klein gelesenes Wort berühren.
    let mut gesehen: std::collections::HashSet<(u16, u32, u32)> = std::collections::HashSet::new();
    ctx.out.retain(|f| {
        let k = (f.rule, f.start, f.end);
        if base.contains(&k) {
            return gesehen.insert(k);
        }
        spans.iter().any(|&(s, e)| f.start < e && s < f.end)
    });
}

/// Paket 13 (Nachrunde): zweiter Durchlauf in der Nominalphrasen-Sicht mit Kompositum-Lesarten. Der erste Durchlauf bleibt unverändert; Befunde
/// des zweiten Durchlaufs, die schon vorhanden sind (gleiche Regel und Spanne), entfallen, neue Fehlerbefunde der Familien KASUS und KONGRUENZ werden
/// Hinweise (Art H, Konfidenz 850, G34): die Zerlegung eines unbekannten Wortes ist eine Annahme, die Trefferquote auf Romanen liegt unter 80 %.
fn kompositum_durchlauf<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
) {
    let cell_np = ViewCell::new_komp();
    if cell_np.fetch(ctx, seg, teil_idx).is_none() || cell_np.komp_spans().is_empty() {
        return;
    }
    let basis: std::collections::HashSet<(u16, u32, u32)> =
        ctx.out.iter().map(|f| (f.rule, f.start, f.end)).collect();
    messe!(
        crate::rules::profil::KONGRUENZ,
        kongruenz::check(ctx, seg, satz, teil_idx, &cell_np)
    );
    messe!(
        crate::rules::profil::KASUS,
        kasus::check(ctx, seg, satz, teil_idx, &cell_np)
    );
    messe!(
        crate::rules::profil::GLR,
        konsistenz_befund::check(ctx, seg, satz, teil_idx, &cell_np)
    );
    // RK24-P4: auch die Regeln des Pakets P4 in der Nominalphrasen-Sicht (unbekannte Komposita als Objekt); neue Fehlerbefunde werden Hinweise.
    messe!(
        crate::rules::profil::KASUS,
        p4kas::check(ctx, seg, satz, teil_idx, &cell_np)
    );
    let mut gesehen: std::collections::HashSet<(u16, u32, u32)> = std::collections::HashSet::new();
    ctx.out.retain_mut(|f| {
        let k = (f.rule, f.start, f.end);
        if basis.contains(&k) {
            return gesehen.insert(k);
        }
        let familie = super::RULES.get(f.rule as usize).map_or("", |r| r.family);
        if f.kind == crate::contract::Kind::Error && (familie == "KASUS" || familie == "KONGRUENZ")
        {
            f.kind = crate::contract::Kind::Hint;
            f.certainty = crate::rules::certainty_of(850);
        }
        true
    });
}
// RK24-REST: Entwicklungs- und Regressionstests (families/rk24rest_tests.rs).
#[cfg(test)]
mod rk24rest_regeln_tests;
#[cfg(test)]
mod rk24rest_tests;
// Package NAMES: regression tests (families/names_tests.rs).
#[cfg(test)]
mod names_tests;
// FEHLALARM-RK24N: regression tests (chat style, abbreviations, colloquial participles, optionally coherent infinitive commas, open verbal bracket).
#[cfg(test)]
mod fehlalarm_tests;
// GRAMMATIK-LUECKEN stage B: behaviour of the new and extended rules (families/grammar_gaps_tests.rs).
#[cfg(test)]
mod grammar_gaps_tests;
// Measuring net (F3): shared test support "no finding at all" (families/silent_support.rs, test code only).
#[cfg(test)]
mod silent_support;
// F5a: false alarms of the case rules and the case after a preposition in direct speech (families/fable_f5a_tests.rs).
#[cfg(test)]
mod fable_f5a_tests;
// F5b: false alarms of agreement, capitalisation and comma rules (families/fable_f5b_tests.rs).
#[cfg(test)]
mod fable_f5b_tests;
// F5c: further false alarms and gaps of the kernel (families/fable_f5c_tests.rs).
#[cfg(test)]
mod fable_f5c_tests;
// F4: verdicts behind the sentence boundary after a dotted token, the infinitive group as a sentence equivalent
// (families/fable_f4_tests.rs; the cut itself is tested in segment/boundary_tests.rs).
#[cfg(test)]
mod fable_f4_tests;
// F8b: the speech state from the spans of the caller, the exports set_speech_spans and clear_speech_spans, the inch rule of
// OG-DE-ZEICHEN-0017 (families/fable_f8_tests.rs).
#[cfg(test)]
mod fable_f8_tests;
// F9-DE: OG-DE-KASUS-0008 with a direction elsewhere in the clause, OG-DE-KOMMA-0032 only before an addition (families/fable_f9de_tests.rs).
#[cfg(test)]
mod fable_f9de_tests;
// F11: eight small steps of the kernel, one block of tests per step (families/fable_f11_tests.rs).
#[cfg(test)]
mod fable_f11_tests;
// F12: the case a place asks for, the adverb of the sentence before „aber“, the unreal comparison and three guards (families/fable_f12_tests.rs).
#[cfg(test)]
mod fable_f12_tests;
// F13: the relative „was“ in OG-DE-ORTHO-0025, no end mark before a sentence of its own (OG-DE-HINWEIS-0011) and the carrier of
// direct speech with a full verb or behind an ellipsis or a dash (OG-DE-KOMMA-0006) (families/fable_f13_tests.rs).
#[cfg(test)]
mod fable_f13_tests;
// F14-K: the seven voice verbs behind a quotation (OG-DE-KOMMA-0006) and the question-word clause behind a subject pronoun and seven added
// verbs (OG-DE-KOMMA-0004) (families/fable_f14_tests.rs).
#[cfg(test)]
mod fable_f14_tests;
// F14-K: five rules that report wrongly today: OG-DE-ZEICHEN-0023, -0020, OG-DE-KOMMA-0018 (case B), OG-DE-KONGRUENZ-0025, OG-DE-ORTHO-0017
// with OG-DE-VERB-0023 (families/fable_f14_regeln_tests.rs).
#[cfg(test)]
mod fable_f14_regeln_tests;
