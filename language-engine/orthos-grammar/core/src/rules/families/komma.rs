// W7-GrammatikEngine: Familie KOMMA (Owner M2-D4, Erweiterung M3-D7), vorbehaltlich C0. Relativsatz- und Infinitivkommas
// (Katalog §28 Nr. 14–20, 28; Q-N01 RW2024 § 73), Konjunktionskommas und Verweiswort-Infinitive (M3-D7 OG-DE-KOMMA-0004 bis
// 0007), direkte Rede (§ 79 E1). Module: relativ (OG-DE-KOMMA-0001/0002), infinitiv (OG-DE-KOMMA-0003), konjunktion
// (0004/0005), rede (0006), verweis (0007), liste und liste_m3 (geschlossene Listen mit Normbezug). Die Teilsätze und
// Wortsichten werden wie in rules/sentence.rs gebildet (Satzanfang nur für das erste Wort des Satzes); Teilsätze in direkter
// Rede bleiben ohne Befund. Komplexität je Satz: O(T + W * K) mit T Tokens, W Wörtern und K Analysen je Wort (<= 64).
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Teilsätze sind Bereiche der gemeinsamen Sicht je Satz.
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::Ctx;
use crate::contract::{Boundary, EditSafety, Kind, Replacement, Segmentation, Sentence, Token};
use crate::rules::{ev, rule_index, Finding};

// M5-A4: Kleinschreibung ohne Allokation, wenn das Wort schon reines Kleinbuchstaben-ASCII ist. Der Wert ist stets der von
// to_lowercase(): für ein solches Wort ändert die Kleinschreibung nichts, sonst wird to_lowercase() gerechnet.
fn lowercase(s: &str) -> std::borrow::Cow<'_, str> {
    if s.bytes().any(|b| !b.is_ascii() || b.is_ascii_uppercase()) {
        std::borrow::Cow::Owned(s.to_lowercase())
    } else {
        std::borrow::Cow::Borrowed(s)
    }
}

pub mod anrede;
pub mod apposition;
pub mod aufzaehlung;
pub mod hilfe;
pub mod infinitiv;
pub mod konjunktion;
pub mod liste;
pub mod liste_m3;
pub mod rede;
pub mod relativ;
pub mod uneingeleitet;
pub mod unzulaessig;
pub mod verweis;
pub mod vorfeld_ellipse;
// Paket 7b (K41, OG-DE-KOMMA-0037): fehlendes Komma zwischen zwei gleichrangigen Nominalgruppen (p7b_reihung.rs).
pub mod p7b_reihung;
// Paket 18 Teil B (OG-DE-KOMMA-0040 bis 0043): Subjunktionen, Infinitivgruppe um/ohne/statt, aber/sondern/doch (p18b.rs).
pub mod p18b;
// F12: the members of a pair with „aber“ or „jedoch“ between them, predicates and attributes (aber_pair.rs), read by p18b.rs.
mod aber_pair;
// F12: the unreal comparison without its comma (unreal_comparison.rs), read by p18b.rs.
mod unreal_comparison;
// F13: the classes of a clause of its own behind a quotation (carrier.rs), read by rede.rs.
mod carrier;
// RK24 P3 KOMMA-SATZ (OG-DE-KOMMA-0060 bis 0070): Reihung, Komma vor und, Hauptsätze, Nebensatzgrenzen, Apposition, Vokativ, Semikolon, Satzschlusszeichen (p3.rs).
pub mod p3;
// RK24 P5 NEBENSATZ (OG-DE-STELLUNG-0010 bis 0015, OG-DE-KOMMA-0080): Nebensatzstellung, denn, indirekte Frage, Konzessivsatz, Finalsatz, Relativsatz (p5.rs).
pub mod p5;
// RK24 P7 KOMMA-INF (OG-DE-KOMMA-0090 bis 0095): Infinitivgruppen, Prädikatsverband, Ersatzinfinitiv (p7.rs).
pub mod p7;

#[cfg(test)]
mod laufzeit;
#[cfg(test)]
mod m3_tests;
#[cfg(test)]
mod m4_tests;
#[cfg(test)]
mod tests;

/// Ein nichtleerer Teilsatz mit Wortsichten, Endgrenze und Kennzeichen direkter Rede.
pub struct Part<'a> {
    /// Wörter des Teilsatzes als Bereich der gemeinsamen Sicht (keine Kopie).
    pub words: &'a [Wd<'a>],
    pub boundary: Boundary,
    /// Mindestens ein Wort des Teilsatzes steht in direkter Rede (Flag IN_SPEECH): keine Komma-Befunde.
    pub rede: bool,
    /// Index des Satzzeichen-Tokens, das den Teilsatz beendet (u32::MAX = keins). M4-D13: Komma-Befunde mit Löschvorschlag.
    pub ende: u32,
}

/// Prüft einen Satz mit den Familienregeln KOMMA. `teil_idx`: Indizes der Teilsätze dieses Satzes in seg.clauses.
/// Die Anführungsregel (rede) arbeitet auf Tokens und läuft daher auch dann, wenn die Teilsätze nicht gebildet werden.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    messe_unter!(10, rede::check(ctx, seg, satz));
    let Some(parts) = teilsaetze(ctx, seg, part_idx, cell) else {
        return;
    };
    messe_unter!(11, relativ::check(ctx, &parts));
    messe_unter!(12, infinitiv::check(ctx, &parts));
    messe_unter!(13, konjunktion::check(ctx, &parts));
    messe_unter!(14, verweis::check(ctx, &parts));
    // M4-D13 (vorbehaltlich C0): Regeln OG-DE-KOMMA-0008 bis 0012 am Blockende, Aufruf nach den Regeln 0001 bis 0007.
    messe_unter!(15, apposition::check(ctx, &parts));
    // Paket 7b (K41): Reihung gleichrangiger Nominalgruppen nach Komma (OG-DE-KOMMA-0037).
    messe_unter!(15, p7b_reihung::check(ctx, &parts));
    messe_unter!(16, aufzaehlung::check(ctx, &parts));
    messe_unter!(17, anrede::check(ctx, &parts));
    messe_unter!(18, uneingeleitet::check(ctx, &parts));
    messe_unter!(19, unzulaessig::check(ctx, seg, &parts));
}

/// Paket 18 Teil B (OG-DE-KOMMA-0040 bis 0043): läuft am Ende aller Familienregeln (families::check), damit die Einfügebefunde (fehlendes
/// Komma) die Plätze der Wortbefunde anderer Regeln nicht belegen (GL-R und VERB prüfen Überlappungen mit vorhandenen Befunden) und
/// Befunde an derselben Einfügestelle nicht doppelt entstehen (belegt).
pub fn check_p18b<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    let Some(teile) = teilsaetze(ctx, seg, teil_idx, zelle) else {
        return;
    };
    messe_unter!(19, p18b::check(ctx, &teile));
    messe_unter!(19, p18b::question_in_rede(ctx, satz, &teile));
}

/// Teilsätze des Satzes als Bereiche der gemeinsamen Sicht. None, wenn die Sicht ungültig ist oder abgeschnittene Analysen
/// vorliegen (dann bleibt der Satz ohne Befund, wie in sentence.rs). F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
fn teilsaetze<'z, 't>(
    ctx: &Ctx<'t, '_>,
    seg: &Segmentation,
    teil_idx: &[usize],
    zelle: &'z ViewCell<'t>,
) -> Option<Vec<Part<'z>>> {
    let sicht = zelle.fetch(ctx, seg, teil_idx)?;
    Some(
        sicht
            .parts
            .iter()
            .map(|t| Part {
                words: sicht.word_range(t),
                boundary: t.boundary,
                rede: t.rede,
                ende: t.ende,
            })
            .collect(),
    )
}

/// Befund mit Ersatz „Anker,“ (Einfügung hinter dem Wort, MinimalInsert). Entfällt, wenn die Regel fehlt oder an dieser
/// Einfügeposition schon ein Befund steht (keine Doppelbefunde, auch nicht mit den D1-Kommaregeln).
fn finding_word(ctx: &mut Ctx, id: &str, anchor: &Wd, konf: u16, evidence: Vec<(String, String)>) {
    finding_word_related(ctx, id, anchor, &[], konf, evidence);
}

/// Wie `finding_word`, mit den entscheidenden Wörtern der Lesart als verwandte Stellen (QG5 M2: das Verb der Anrede). Das Feld
/// `related` ist im Format unverändert; es wird nur befüllt, damit die Engine Folgefehler erkennt (ein Rechtschreibbefund auf einem
/// entscheidenden Wort).
fn finding_word_related(
    ctx: &mut Ctx,
    id: &str,
    anchor: &Wd,
    related: &[&Wd],
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if attested(ctx, anchor.end) {
        return;
    }
    // QG5 R1-1: the rule states that its verdict rests on the reading of the related words (evidence key "reading"); only such findings
    // can be follow-up findings of a spelling error (engine.mjs, resolveFollowUpFindings).
    let mut evidence = evidence;
    if !related.is_empty() {
        evidence.push(ev("reading", "related"));
    }
    ctx.push(Finding {
        rule,
        start: anchor.start,
        end: anchor.end,
        insertion: anchor.end,
        related: related.iter().map(|w| (w.start, w.end)).collect(),
        repl: vec![Replacement {
            value: format!("{},", anchor.text),
            safety: EditSafety::MinimalInsert,
        }],
        konfidenz: konf,
        evidence,
    });
}

/// Wie befund_wort, aber mit ausdrücklicher Befundart (Opus 2026-10-19 (c): Teilpfad „Erstes Komma“ als Hinweis).
fn finding_word_kind(
    ctx: &mut Ctx,
    id: &str,
    anker: &Wd,
    konf: u16,
    evidence: Vec<(String, String)>,
    kind: Kind,
) {
    let Some(rule) = rule_index(id) else { return };
    if attested(ctx, anker.end) {
        return;
    }
    ctx.push_with_kind(
        Finding {
            rule,
            start: anker.start,
            end: anker.end,
            insertion: anker.end,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("{},", anker.text),
                safety: EditSafety::MinimalInsert,
            }],
            konfidenz: konf,
            evidence,
        },
        kind,
    );
}

/// Befund auf einem Token (Wort oder Anführungszeichen) mit Ersatz „Token,“ (Einfügung hinter dem Token, MinimalInsert).
/// Gleiche Regeln wie befund_wort: fehlende Regel und Doppelbefunde an derselben Einfügeposition entfallen.
fn finding_word_token(
    ctx: &mut Ctx,
    id: &str,
    t: &Token,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    finding_word_token_kind(ctx, id, t, konf, evidence, Kind::Error);
}

/// F5c: like finding_word_token, with the kind of the finding (KOMMA-0006: hint for the generic „man“).
fn finding_word_token_kind(
    ctx: &mut Ctx,
    id: &str,
    t: &Token,
    konf: u16,
    evidence: Vec<(String, String)>,
    kind: Kind,
) {
    let Some(rule) = rule_index(id) else { return };
    if attested(ctx, t.end) {
        return;
    }
    let text = ctx.text.get(t.start as usize..t.end as usize).unwrap_or("");
    ctx.push_with_kind(
        Finding {
            rule,
            start: t.start,
            end: t.end,
            insertion: t.end,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("{text},"),
                safety: EditSafety::MinimalInsert,
            }],
            konfidenz: konf,
            evidence,
        },
        kind,
    );
}

/// Liegt an dieser Einfügeposition schon ein Befund (aus D1 oder einer früheren Familienregel)?
fn attested(ctx: &Ctx, einfuegung: u32) -> bool {
    ctx.out.iter().any(|f| f.insertion == einfuegung)
}

/// RK24 P3 (OG-DE-KOMMA-0060 bis 0070): läuft am Ende aller Familienregeln, damit die Einfügebefunde die Plätze anderer Regeln nicht belegen.
pub fn check_p3<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    let Some(teile) = teilsaetze(ctx, seg, teil_idx, zelle) else {
        return;
    };
    messe_unter!(19, p3::check(ctx, seg, satz, &teile));
}

/// RK24 P5 (OG-DE-STELLUNG-0010 bis 0015, OG-DE-KOMMA-0080): läuft am Ende aller Familienregeln (nach P3).
pub fn check_p5<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    let Some(teile) = teilsaetze(ctx, seg, teil_idx, zelle) else {
        return;
    };
    messe_unter!(19, p5::check(ctx, seg, satz, &teile));
}

/// RK24 P7 (OG-DE-KOMMA-0090 bis 0095, OG-DE-VERB-0031): läuft nach P3 am Ende aller Familienregeln (Einfügebefunde belegen keine Wortplätze anderer Regeln).
pub fn check_p7<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    teil_idx: &[usize],
    zelle: &ViewCell<'t>,
) {
    let Some(teile) = teilsaetze(ctx, seg, teil_idx, zelle) else {
        return;
    };
    // KOMMA-0094: zweiter Durchlauf des Verbzweigs von KOMMA-0003 für die direkte Rede (Texte älterer Schreibung ausgenommen).
    if !p3::alte_schreibung(ctx.text) {
        messe_unter!(19, infinitiv::check_p7(ctx, &teile));
    }
    messe_unter!(19, p7::check(ctx, seg, satz, &teile));
}
