// W7-GrammatikEngine: Familie KONGRUENZ (Owner M2-D3), vorbehaltlich C0.
// OG-DE-KONGRUENZ-0001: Begleiter und Nomen passen in keiner Lesart zusammen (Schnittmenge leer); Vorschläge per synthesize.
// M3-D9b: Substantivierte Adjektive und Partizipien (Lesart mit Endungssegment ADJ) mit Endung -e/-en, die zu einer
// Artikellesart passt, sind von 0001 ausgenommen (substantiviert_passende_endung).
// OG-DE-KONGRUENZ-0002: Adjektivflexion nach Begleiter (schwach nach bestimmtem Artikel, gemischt nach unbestimmtem).
// OG-DE-KONGRUENZ-0003: Subjekt am Satzanfang und eine Verbform, die nur als Infinitiv passt (Aussagesatz, Teilsatz 1).
// M3-D9c: Objekt im Vorfeld mit Pronomensubjekt nach der Verbform (oder Nominativkandidat im Mittelfeld, der passt) ist kein
// Befund 0003 (akk_lesbar, pronomen_nach_verb_passt, folgende_np_kann_subjekt).
// Ablauf je Satz: Wortsichten je Teilsatz wie sentence.rs (Satzanfang nur für das erste Wort), Teilsätze mit direkter
// Rede werden übersprungen, abgeschnittene Analysen beenden den Satz ohne Befund. Nur Views: Segmentation, words::analyze,
// Lexicon::synthesize. Mehrdeutigkeit ergibt keinen Befund: alle Lesarten werden über Merkmalstripel verglichen.
// Kein unwrap(), kein panic!, Zugriffe über get(). Komplexität je Satz: O(W * P) mit W Wörtern je Teilsatz und P
// Phrasenlänge (höchstens 5 Adjektive nach der Phrasenregel); Ersatzbildung nur bei Befund.
// GL-R: np ist für die Löser-Befunde (families::konsistenz_befund) sichtbar.
pub(super) mod np;
// GL-2b: Nominalflexion (KONGRUENZ-0005) und Appositionskasus (KONGRUENZ-0008).
mod apposition;
pub(super) mod flex;
// B-G1b: Mengenwörter, dessen/deren, Mischtyp -ns, Dativ Plural, Großzahlen, substantivierte Adjektive, Ländernamen, Herr (0010-0017).
mod glb1b;
// F12: the values of OG-DE-KONGRUENZ-0002 where the determiner can be the wrong word of the group (group_repair.rs).
mod group_repair;
// F5b: readings of a „der/die/das“ form that opens a clause part (relative pronoun or article), asked by KONGRUENZ-0035, -0017 and -0005.
pub(super) mod clause_opener;
// F5c: the weak masculines as attested data (weak_masculines.rs; table generated into weak_masculines_data.rs).
mod p14;
pub(super) mod weak_masculines;
mod weak_masculines_data;

#[cfg(test)]
mod tests;

use super::super::clause::main_clause_close;
use super::super::tags::finite;
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Wortsicht je Satz aus rules::sicht.
use super::super::sicht::{PartView, ViewCell};
use super::super::words::{An, Wd};
use super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::group_lists::STRUCTURE_DETERMINER;
use crate::contract::{
    Boundary, EditSafety, Kind, Lexicon, Region, Replacement, Segmentation, Sentence,
};
use np::{Klasse, Merkmal, DATIV_VERBEN};

/// Regelkennungen (ID, nicht Index: die Indizes entstehen erst beim Zusammenführen der Familienblöcke).
pub const ID_0001: &str = "OG-DE-KONGRUENZ-0001";
pub const ID_0002: &str = "OG-DE-KONGRUENZ-0002";
pub const ID_0003: &str = "OG-DE-KONGRUENZ-0003";
/// M3-D9: starke Adjektivflexion ohne Begleiter nach einer Präposition mit festem Kasus („mit guten Wein“).
pub const ID_0004: &str = "OG-DE-KONGRUENZ-0004";

/// Konfidenzen (Tausendstel). Sicherheitsklasse nach super::super::certainty_of: >= 900 certain, >= 800 likely.
/// Tabelle: 0001 Fehler ohne gemeinsame Lesart = 820 (likely), herabgestuft nach K2 (M2-D3b): der Fehlalarmlauf liegt über
/// einem bestätigten Fehlalarm je 20.000 Wörter (K3-Urteile in reports\m2-d3b). 0002 schwache Klasse mit einer Zielform = 900;
/// sonst 820 (likely).
/// 0003 Subjekt mit eindeutigem Numerus und reiner Infinitivform = 900.
// PRUEFLISTE: GL2B-006, GLP4-003: KONGRUENZ-0001, Konfidenz 820 (Schnittmenge leer) bleibt für den Rest (Possessiva, Genus- und
// Schreibungsvarianten, historische Formen). Fehlalarmquote laut K2 (M2-D3b); Überschneidung mit KONGRUENZ-0005 durch Vorrang der
// Teilfälle geklärt (GL2B-012). Entscheidung GLP4-003: unverändert, Prüfliste.
const KONF_0001: u16 = 820;
/// GL2B-012: sichere Teilfälle von KONGRUENZ-0001 (Genitiv Singular ohne Lesart, Plural nach „die“).
const KONF_0001_SICHER: u16 = 900;
/// Nachrunde (Opus): Befunde in direkter Rede sind Hinweise (Art H, Kind::Hint) mit Konfidenz 850. G34: Fehler erst ab 80 % echter Treffer.
/// Evidence value of a finding that is only a hint because the document is in the spelling before 1996 (G34 calibration of OG-DE-KONGRUENZ-0001).
pub(crate) const EPOCH_OLD_SPELLING: &str = "old-spelling";
const KONF_0001_HINWEIS: u16 = 850;
const KONF_0002_SCHWACH: u16 = 900;
// PRUEFLISTE: GL2B-007, GLP4-006: KONGRUENZ-0002, Rest des unsicheren Zweigs (820): mehrere Merkmale oder Zielformen, Klasse
// nicht eindeutig. Entscheidung GLP4-005: gemischte Klasse mit einer Zielform und einem Merkmal ist 900 (siehe adjektiv_befund).
const KONF_0002_UNSICHER: u16 = 820;
const KONF_0003: u16 = 900;
/// 0004 (M3-D9): eindeutige Zielform = 900 (certain), mehrere Zielformen = 820 (likely). Tabelle wie bei 0002.
const KONF_0004_EINDEUTIG: u16 = 900;
// PRUEFLISTE: GL2B-008, GLP4-007: KONGRUENZ-0004, unsicherer Zweig (820): mehrere Zielformen je Merkmalstripel.
const KONF_0004_UNSICHER: u16 = 820;

/// Höchstzahl der Vorschläge je Befund (EditSafety: höchstens vier Ersatzwerte).
pub(super) const MAX_VORSCHLAEGE: usize = 4;

/// RK24e R1: `ws[j]` leitet einen verbletzten Relativ- oder Demonstrativsatz ein (Komma oder Gedankenstrich hinter dem Bezugswort); `vor` sind
/// die Wörter des Satzes vor dem Teilsatz `ws`. Für Regeln anderer Familien, die eine Nominalgruppe am Teilsatzanfang lesen.
pub(crate) fn relativ_einleiter(text: &str, before: &[Wd], ws: &[Wd], j: usize) -> bool {
    glb1b::relativ_eingeleitet(text, before, ws, j)
}

/// Prüft einen Satz mit den Kongruenzregeln der Familie KONGRUENZ. `teil_idx`: Teilsätze des Satzes in Reihenfolge.
/// Komplexität O(W) für die Wortsichten, danach je Teilsatz O(W * P).
/// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Teilsätze und Wortbereiche kommen aus der gemeinsamen Sicht je
/// Satz (rules::sicht); Rede-Teilsätze bleiben ohne Befund, ungültige Sicht beendet den Satz ohne Befund (wie bisher).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let text = ctx.text;
    let lex = ctx.lex;
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let deklarativ = satz.terminal == u32::from('.');
    // GL-2b: Apposition über den ganzen Satz (das Komma trennt Teilsätze; das Muster reicht darüber hinaus).
    apposition::check_apposition(ctx, &sicht.worte);
    for (ci, part) in sicht.parts.iter().enumerate() {
        if part.rede {
            // B-G1b (RK-G1-024, Hinweis in direkter Rede): nur Hinweis, kein Fehler.
            glb1b::check_rede(ctx, sicht.word_range(part));
            glb1b::check_dat_plural_rede(ctx, sicht.word_range(part), &sicht.worte[..part.start]);
            p14::check(ctx, sicht.word_range(part));
            if !p14::alte_schreibung(text) {
                messe_unter!(
                    1,
                    praep_finding(ctx, text, lex, sicht.word_range(part), true)
                );
            }
            // P2b (K14, Modus PA): die Adjektivendung (KONGRUENZ-0002) prüft auch Rede; die Begleiter-Nomen-Regel 0001 bleibt dort aus.
            messe_unter!(
                0,
                np_rules(
                    ctx,
                    text,
                    lex,
                    sicht.word_range(part),
                    &sicht.worte[..part.start],
                    ci == 0,
                    true
                )
            );
            continue;
        }
        let w = sicht.word_range(part);
        messe_unter!(
            0,
            np_rules(
                ctx,
                text,
                lex,
                w,
                &sicht.worte[..part.start],
                ci == 0,
                false
            )
        );
        messe_unter!(1, praep_finding(ctx, text, lex, w, false));
        // Paket 16 (Ziel B): starke Flexion ohne Begleiter auch ohne Präposition („Ich möchte auch große Balkon“).
        messe_unter!(1, adjektiv_without_begleiter(ctx, text, lex, w));
        // GL-2b (G24): nur sichere Befunde der Flexion und der Apposition.
        flex::pruefe_n_deklination(ctx, w, &sicht.worte[..part.start]);
        // B-G1b: Muster der Nominalgruppe (glb1b.rs), nur sichere Befunde und Vorschläge.
        glb1b::pruefe(ctx, w, &sicht.worte[..part.start]);
        p14::check(ctx, w);
        if ci == 0 && deklarativ {
            // NN-K (KONGRUENZ-0003 Regelversion 2): Eine eindeutige Subjunktion hinter dem Verb schließt den Hauptsatz ab, auch ohne Komma;
            // der Nebensatz zählt nicht als weiteres Verb des Teilsatzes.
            // Ohne die Subjunktion selbst: Sie hat mitunter eine Verblesart („weil“ als Imperativ von „weilen“) und zählte als weiteres Verb.
            let main = main_clause_close(w).map_or(w, |close| w.get(..close).unwrap_or(w));
            // F4: the clause part ends directly behind its last word: no word of the part follows it.
            let closes = main.len() == w.len() && mark_ends_clause_part(seg, text, part);
            messe_unter!(2, subjekt_verb(ctx, text, lex, main, closes));
        }
    }
}

/// F4: the mark behind a clause part ends the part, so that its last word closes it: a comma, the end of the sentence, the
/// end of the paragraph, a semicolon, a colon, a dash or an opening bracket. A closing bracket and a quotation mark end
/// an insertion; what stands behind them can continue the clause. Complexity O(1).
fn mark_ends_clause_part(seg: &Segmentation, text: &str, part: &PartView) -> bool {
    match part.boundary {
        Boundary::Comma
        | Boundary::SentenceEnd
        | Boundary::None
        | Boundary::Semicolon
        | Boundary::Colon
        | Boundary::Dash => true,
        Boundary::Bracket => seg
            .tokens
            .get(part.ende as usize)
            .and_then(|mark| text.get(mark.start as usize..mark.end as usize))
            .is_some_and(|mark| matches!(mark, "(" | "[")),
        Boundary::Quote | Boundary::Other => false,
    }
}

/// Verb mit Dativobjekt im Teilsatz (Liste DATIV_VERBEN); nur für die Reihenfolge der Vorschläge. Komplexität O(W * Lesarten).
fn dativ_verb(w: &[Wd]) -> bool {
    w.iter().any(|x| {
        x.an.iter()
            .any(|a| a.tag.starts_with("VER:") && DATIV_VERBEN.iter().any(|(l, _)| *l == &*a.lemma))
    })
}

/// Nominalphrasen des Teilsatzes. Eine Phrase mit Befund (0001 oder 0002) endet am Nomen; sonst geht es ab dem nächsten Wort weiter.
/// Komplexität O(W * P).
fn np_rules(
    ctx: &mut Ctx,
    text: &str,
    lex: &dyn Lexicon,
    w: &[Wd],
    vor: &[Wd],
    satzanfang: bool,
    rede: bool,
) {
    let mut s = 0usize;
    while s < w.len() {
        // Ein Begleiter am Anfang eines späteren Teilsatzes kann ein Relativpronomen sein („, die …“): dort keine Phrase.
        // Steht davor schon ein Artikel oder Adjektiv, gehört das Wort zu einer größeren Gruppe („das eine Pferd“).
        // M5-A4: Zuerst die Phrasenprüfung (rein, meist None); die Vorgängerprüfung nur für einen Phrasenkandidaten. Das
        // Ergebnis ist dasselbe wie bei der früheren Reihenfolge, weil beide Prüfungen rein sind und nur „weiter“ bewirken.
        let Some(n) = np::np_ende_grad(w, s, np::begleiter_with_new) else {
            s += 1;
            continue;
        };
        let relativ_verdacht = (s == 0 && !satzanfang) || np::nominal_before(w, s);
        if relativ_verdacht {
            s += 1;
            continue;
        }
        let known = w
            .get(s..=n)
            .is_some_and(|p| p.iter().all(|x| !x.an.is_empty() && !x.declared));
        if known && np_ok(text, w, n) {
            phrase_check(ctx, text, lex, w, vor, s, n, rede);
        }
        s = n + 1;
    }
}

/// Schutz vor Bindestrich- und Gedankenstrich-Ellipsen („Erdbeben- und Wettermann“, „Wolfs–“) und Eigennamenfortsetzungen
/// („Berg Isel“): nach dem Nomen folgt kein Bindestrich, kein Gedankenstrich und kein großgeschriebenes Wort. Komplexität O(1).
fn np_ok(text: &str, w: &[Wd], n: usize) -> bool {
    let Some(noun) = w.get(n) else { return false };
    let bindestrich = text
        .get(noun.end as usize..)
        .is_none_or(|r| r.starts_with(['-', '–', '—', '\u{2011}', '\u{2010}']));
    let continuation = w.get(n + 1).is_some_and(|x| x.first_upper());
    !bindestrich && !continuation
}

/// Prüft eine Nominalphrase [s..=n]. Schnittmenge Begleiter ∩ Nomen leer ⇒ 0001; sonst bei Adjektiven ⇒ 0002.
/// Eigennamenlesarten erweitern nur die Menge des Nomens; ohne Gattungsnamenlesart (SUB) entsteht kein Befund.
/// Komplexität O(Lesarten^2 * 24).
/// M3-D9: Begleiter sind Artikel und die Pronomen der Erweiterung (np::begleiter_neu). Bei Pronomen müssen alle Lesarten
/// des Begleiters die Phrase als Fehler tragen: ein Personal- oder Verbreading mit passender Merkmalskombination sperrt 0001.
/// Pluralbegleiter (alle, viele, einige, wenige, mehrere) lösen keine Numerusmeldung aus; ihre Adjektive werden nur bei
/// Pluralnomen geprüft. Nomen mit reiner Infinitivableitung und Begleiter ohne bekannte Klasse sperren die Phrase.
/// Komplexität O(Lesarten^2 * 24).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn phrase_check(
    ctx: &mut Ctx,
    text: &str,
    lex: &dyn Lexicon,
    w: &[Wd],
    vor: &[Wd],
    s: usize,
    n: usize,
    rede: bool,
) {
    let (Some(det), Some(noun)) = (w.get(s), w.get(n)) else {
        return;
    };
    // M5-A4: nomen_nur_infinitiv (Lexikonabfrage) und diminutiv_ohne_plural wirken nur als Befundsperre. Sie werden erst
    // unmittelbar vor einem möglichen Befund ausgewertet (siehe unten). Alle Prüfungen sind rein; das Ergebnis ist gleich.
    let neu = det.an.iter().any(|a| np::begleiter_new(&a.tag));
    // Pronomen „keiner“ tritt meist ohne Begleiterfunktion auf („keiner solchen Eindruck“): keine Begleiterprüfung (M3-D9).
    if neu && det.text.eq_ignore_ascii_case("keiner") {
        return;
    }
    // Paket 13: unflektiertes „dies“ und „jen“ bleibt ohne Begleiterprüfung (archaisch, Pronomen).
    if neu && matches!(det.lower().as_ref(), "dies" | "jen") {
        return;
    }
    // Paket 13: In direkter Rede bleiben die Demonstrativa ohne Befund (Mundart „diesen Buch“, Fachurteil RK-G1-061).
    if rede
        && det
            .an
            .iter()
            .any(|a| a.tag.starts_with("PRO:DEM") && matches!(&*a.lemma, "dies" | "jen"))
    {
        return;
    }
    // Paket 16 (Ziel B): In direkter Rede ist großgeschriebenes „Ihr“ oft die archaische Anrede („Habt Ihr Courage?“): keine Begleiterprüfung.
    if rede && det.text.starts_with("Ihr") {
        return;
    }
    // M5-A6: Bei einer Phrase ohne Adjektiv (n == s + 1) ist eine gemeinsame Merkmalsform von Begleiter und Nomen schon ein
    // Ergebnis ohne Befund; dann endet die Prüfung ohne weitere Auswertung (siehe gemeinsame_lesart_frueh).
    if n == s + 1 && gemeinsame_lesart_frueh(lex, det, noun, neu) {
        return;
    }
    // Paradigmaprobe nur für die Erweiterung: Lesarten, deren Synthese die Oberfläche nicht ergibt, zählen nicht.
    // M5-A5: Filter und Paradigmaprobe in einem Durchlauf. Reihenfolge und Menge der Lesarten bleiben gleich.
    // M5-A5: Filter, Paradigmaprobe, Klassenprüfung und Pluralquantor in einem Durchlauf (Reihenfolge der Lesarten unverändert).
    let mut beg: Vec<&An> = Vec::with_capacity(det.an.len());
    let mut quantor = false;
    for a in det.an.iter().filter(|a| np::begleiter_with_new(&a.tag)) {
        if neu && !np::lesart_valid(lex, det.text, a) {
            continue;
        }
        if np::class_begleiter(a).is_none() {
            return;
        }
        quantor |= np::pluralquantor(a);
        beg.push(a);
    }
    if beg.is_empty() {
        return;
    }
    // Lesarten des Nomens in der Reihenfolge der Lexik: zuerst Gattungsnamen, dann Eigennamen (wie bisher). M5-A4: Hier nur
    // die Lesarten mit Kasus (ohne Merkmalsliste); die Merkmalsmengen entstehen erst bei Bedarf unten.
    // M5-A5: Gattungs- und Eigennamen in einem Durchlauf. Die Reihenfolge ist für das Ergebnis ohne Bedeutung: alle Verwendungen
    // fragen nur, ob eine Lesart passt.
    let mut nf: Vec<np::Form> = Vec::with_capacity(noun.an.len());
    for a in noun
        .an
        .iter()
        .filter(|a| np::nomen_tag(&a.tag) || np::eigen_tag(&a.tag))
    {
        if !neu || np::lesart_valid(lex, noun.text, a) {
            if let Some(f) = np::feature_form(&a.tag) {
                nf.push(f);
            }
        }
    }
    if nf.is_empty() {
        return;
    }
    // Personalpronomenlesart (Anrede „ihr Männer“, Genitiv „seiner glückliche Tage“) mit einem Kasus, den auch das Nomen trägt:
    // die Wortfolge kann ein Pronomen mit folgender Wortgruppe sein. Dann keine Meldung (Präzision vor Recall, M3-D9).
    // M5-A5: Die billige Bedingung zuerst (ohne Liste): Nur eine Personalpronomenlesart mit einem Kasus, den ein Nomen trägt,
    // sperrt die Phrase. Ergebnis wie bei den früheren Listen (Gleichheit der Kasus).
    if neu {
        // P7a (K52): Ohne Adjektiv zwischen Pronomen und Nomen (n == s + 1) bildet ein Personalpronomen nur mit einem Nomen
        // gleichen Kasus und Numerus eine Phrase, und nur in 1. oder 2. Person bzw. im Plural („ihr Männer“, „wir Frauen“,
        // „ich Dummkopf“); die 3. Person Singular („auf ihr Schülerin“) nie. Mit Adjektiv gilt die Kasusprüfung wie bisher
        // (Genitiv „seiner glückliche Tage“, Anrede „Ihr alte Hund“).
        let nomen_fits = |k: &str, z: Option<&str>| {
            noun.an
                .iter()
                .filter(|a| np::nomen_tag(&a.tag) || np::eigen_tag(&a.tag))
                .any(|a| {
                    np::kasus_from(&a.tag) == Some(k)
                        && (z.is_none() || np::numerus_from(&a.tag) == z)
                })
        };
        let personal_fits = if n == s + 1 {
            det.an
                .iter()
                .filter(|a| {
                    a.tag.starts_with("PRO:PER:")
                        && (a.tag.contains(":2:")
                            || a.tag.contains(":PLU:")
                            || matches!(det.lower().as_ref(), "ich" | "du"))
                })
                .filter_map(|a| Some((np::kasus_from(&a.tag)?, np::numerus_from(&a.tag)?)))
                .any(|(k, z)| nomen_fits(k, Some(z)))
        } else {
            det.an
                .iter()
                .filter(|a| a.tag.starts_with("PRO:PER:"))
                .filter_map(|a| np::kasus_from(&a.tag))
                .any(|k| nomen_fits(k, None))
        };
        if personal_fits {
            return;
        }
    }
    // M5-A4: Die Schnittmenge aus Begleiter- und Nomenmerkmalen ist genau dann leer, wenn kein Lesartenpaar ein Tripel teilt.
    // M5-A5: Der Abbruch erfolgt bei der ersten gemeinsamen Lesart; das Ergebnis ist dasselbe wie über die volle Liste.
    let head_free = !beg.iter().any(|b| {
        np::feature_form(&b.tag).is_some_and(|f| nf.iter().any(|r| np::form_teilen(&f, r)))
    });
    // Feste Wendung „alle mögliche“ (umgangssprachlich idiomatisch, HEURISTISCH nur unterdrückend): keine Adjektivmeldung.
    let idiom = det.text.eq_ignore_ascii_case("alle")
        && (s + 1..n).any(|i| {
            w.get(i)
                .is_some_and(|x| x.an.iter().any(|a| &*a.lemma == "möglich"))
        });
    // B-G1b (Katalog RK-G1-004, Epoche 1901): die Flexion nach „alle“ ist dort anders, daher keine Adjektivmeldung.
    let idiom =
        idiom || (ctx.epoch == crate::rules::EPOCHE_1901 && det.text.eq_ignore_ascii_case("alle"));
    // P2b (K14, Katalog G1-004): nach „manche, solche, welche, folgende“ sind starke und schwache Flexion zulässig (Option, kein
    // Fehler); die Adjektivmeldung schweigt dort.
    let idiom = idiom
        || matches!(
            det.lower().as_ref(),
            "manche" | "solche" | "welche" | "folgende"
        );
    // Für die Erweiterung: 0001 nur, wenn Begleiter und Nomen mindestens einen Kasus gemeinsam haben. Ein Kasus, den das
    // Nomen gar nicht trägt (archaischer Genitiv „seines Liebling“, „jeden Standes“), ist kein Kongruenzfehler (M3-D9).
    if head_free {
        // M5-A5: Der gemeinsame Kasus wird nur bei freier Kopfprüfung gebildet (Auswertung ohne Wirkung auf das Ergebnis).
        let kasus_gemeinsam = !neu
            || beg
                .iter()
                .filter_map(|b| np::feature_form(&b.tag))
                .any(|b| nf.iter().any(|r| b.0 == r.0));
        // P9 (K14/K15, Modus PA): In direkter Rede prüft 0001 die Phrase, außer eine Rede-Ausnahme (rules/rede.rs) liegt darin.
        // Diese Befunde sind wahrscheinliche Fehler (800), bis die Rede-Messung keinen Fehlalarm zeigt.
        let rede_free = !rede
            || (!super::super::rede::phrase_exception_text(text, w.get(s..=n).unwrap_or(&[]))
                && !mundart_plural(det, noun)
                && !rede_exception_nomen(text, noun));
        if rede_free && !quantor && kasus_gemeinsam && !nomen_excluded(lex, ctx.region, noun) {
            head_finding(ctx, text, lex, w, vor, s, n, rede);
        }
    } else if n > s + 1 && !idiom {
        // Adjektivprüfung (M5-A4): Die Merkmalsmenge wird erst hier gebildet; Reihenfolge und Dubletten wie zuvor.
        let set = np::adjektiv_set(&beg, &nf);
        if !quantor || set.iter().all(|m| m.1 == "PLU") {
            if let Some(class) = class_the_set(&beg, &set) {
                adjektiv_finding(ctx, text, lex, w, s, n, &set, class);
            }
        }
    }
}

/// P9 (Rede, Mundart): Pluralbegleiter („die“, „diese“, „alle“ …) vor einem Nomen auf -s („die Mädchens“, Berliner Mundart).
/// In direkter Rede kein Befund (DIREKTE-REDE §3.3). Nomen ohne -s bleiben geprüft („die Rat“ ist ein Artikelfehler).
fn mundart_plural(det: &Wd, noun: &Wd) -> bool {
    // RK24-P4 (GRAM-G1-002): „Haus“ ist ein Singular-Grundwort (Nominativ/Akkusativ/Dativ Singular); nur Formen ohne eigene Grundformlesart
    // („Mädchens“, „Kerls“) sind der Mundart-Plural.
    let grundform = noun.an.iter().any(|a| {
        np::nomen_tag(&a.tag)
            && a.tag.contains(":SIN")
            && (a.tag.contains(":NOM:") || a.tag.contains(":AKK:") || a.tag.contains(":DAT:"))
    });
    matches!(
        det.lower().as_ref(),
        "die" | "diese" | "alle" | "manche" | "viele" | "einige" | "keine"
    ) && noun.text.ends_with('s')
        && !grundform
}

/// P9 (Rede, Mundart und Lexik): Diminutivplural auf -ln nach Pluralbegleiter („die armen Hascherln“, bairisch); schwache
/// Nomen auf -n („der Ahnherrn“, „einen Kämpen“), deren Flexion die Synthese der Lexik nicht sicher abbildet (vgl. KONGRUENZ-0005);
/// Einzelbuchstabe mit Punkt als Abkürzung („des O.-Stromes“). In direkter Rede kein Befund.
fn rede_exception_nomen(text: &str, noun: &Wd) -> bool {
    let after = text.get(noun.end as usize..).unwrap_or("");
    let abkuerzung = noun.text.chars().count() == 1 && noun.first_upper() && after.starts_with('.');
    noun.text.ends_with('n') || abkuerzung
}

/// M5-A6: true, wenn Begleiter und Nomen mindestens eine gemeinsame Merkmalsform haben (Kopfprüfung „nicht frei“). Die
/// Bedingungen entsprechen phrase_pruefen: Begleiterlesarten nach Filter und Paradigmaprobe, Nomenlesarten nach Filter und
/// Paradigmaprobe, Merkmalsform je Lesart. Die Prüfung bricht bei der ersten gemeinsamen Lesart ab; sie erzeugt nichts.
fn gemeinsame_lesart_frueh(lex: &dyn Lexicon, det: &Wd, noun: &Wd, neu: bool) -> bool {
    // Die Merkmalsformen sind rein und billig; die Paradigmaprobe (lesart_gueltig, für Pronomen-Begleiter) wird nur für ein
    // Paar mit gemeinsamer Form ausgewertet. Die Bedingung ist dieselbe wie in phrase_pruefen (UND aller Teile).
    let mut nf: Vec<(np::Form, &An)> = Vec::with_capacity(noun.an.len());
    for a in noun
        .an
        .iter()
        .filter(|a| np::nomen_tag(&a.tag) || np::eigen_tag(&a.tag))
    {
        if let Some(f) = np::feature_form(&a.tag) {
            nf.push((f, a));
        }
    }
    if nf.is_empty() {
        return false;
    }
    for b in det.an.iter().filter(|a| np::begleiter_with_new(&a.tag)) {
        let Some(fb) = np::feature_form(&b.tag) else {
            continue;
        };
        let mut valid_b: Option<bool> = None;
        for &(fr, r) in &nf {
            if !np::form_teilen(&fb, &fr) {
                continue;
            }
            if !neu {
                return true;
            }
            let gb = *valid_b.get_or_insert_with(|| np::lesart_valid(lex, det.text, b));
            if gb && np::lesart_valid(lex, noun.text, r) {
                return true;
            }
        }
    }
    false
}

/// Nomen mit reiner Infinitivableitung oder Diminutiv ohne Plural sperrt jeden Befund der Phrase (M3-D9). Die Prüfung nutzt
/// eine Lexikonabfrage der Kleinschreibung; sie ist rein und wird deshalb erst vor einem Befund ausgewertet (M5-A4).
fn nomen_excluded(lex: &dyn Lexicon, region: Region, noun: &Wd) -> bool {
    // B-G1b (Katalog RK-G1-001, Gegenfälle „Eigennamen“): ein Eigenname mit Lesart EIG ist kein Begleiter-Nomen-Fall
    // („die Müllers“ als Pluralform einer Familie). Die Lesart als Gattungsnomen (Müller) ändert daran nichts.
    np::nomen_only_infinitiv(noun, lex, region)
        || np::diminutiv_ohne_plural(noun)
        || noun.an.iter().any(|a| a.tag.starts_with("EIG:"))
        || &*noun.lower() == "uhr"
}

/// Rangfolge eines Kasus für die Vorschläge. Mit Dativvorgabe (geben, helfen) steht DAT vorn, sonst NOM vorn.
fn rang(kasus: &str, dativ: bool) -> u8 {
    let reihe: [&str; 4] = if dativ {
        ["DAT", "AKK", "NOM", "GEN"]
    } else {
        ["NOM", "AKK", "DAT", "GEN"]
    };
    reihe
        .iter()
        .position(|k| *k == kasus)
        .map_or(4, |p| p as u8)
}

/// Endung der Adjektive nach der Klasse des Begleiters: schwach (DEF) oder gemischt (IND).
pub(super) fn ending_from(klasse: Klasse) -> &'static str {
    match klasse {
        Klasse::Schwach => "DEF",
        Klasse::Gemischt => "IND",
        Klasse::Stark => "SOL",
    }
}

/// Schreibung eines Pronomenvorschlags wie die Eingabe: großer Anfang nur bei großgeschriebener Eingabe (M3-D9).
pub(super) fn spelling_like(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(char::is_uppercase) {
        let mut zeichen = form.chars();
        match zeichen.next() {
            Some(c) => c.to_uppercase().chain(zeichen).collect(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Eindeutige Klasse der Begleiterlesarten, deren Merkmale die Menge treffen (M3-D9). Mehrere Klassen: None.
/// Eine Begleiterlesart ohne bekannte Klasse wird vorher in phrase_pruefen ausgeschlossen. Komplexität O(Lesarten * 24).
fn class_the_set(beg: &[&An], menge: &[Merkmal]) -> Option<Klasse> {
    // M5-A4: ohne Vektor. Das Ergebnis ist genau dann eine Klasse, wenn alle zählenden Lesarten dieselbe Klasse haben.
    let mut result: Option<Klasse> = None;
    let mut several = false;
    for a in beg {
        if !np::feature_form(&a.tag).is_some_and(|f| np::form_trifft_menge(&f, menge)) {
            continue;
        }
        let k = np::class_begleiter(a)?;
        match result {
            None => result = Some(k),
            Some(e) if e != k => several = true,
            Some(_) => {}
        }
    }
    if several {
        None
    } else {
        result
    }
}

/// Passt alle Adjektive der Phrase (zwischen Begleiter und Nomen) an das Ziel an (K1). `ersatz` erhält die neuen Formen.
/// Liefert false, sobald ein Adjektiv keine Form für das Ziel erzeugt; dann entfällt der ganze Vorschlag.
/// Komplexität O(Adjektive * Lesarten * Synthese).
fn adjektive_angleichen(
    lex: &dyn Lexicon,
    w: &[Wd],
    s: usize,
    n: usize,
    target: Merkmal,
    ending: &str,
    replacement: &mut Vec<(usize, String)>,
) -> bool {
    for idx in (s + 1)..n {
        let Some(a) = w.get(idx) else { return false };
        // Paket 16 (Ziel B): ein Gradadverb zwischen Begleiter und Adjektiv bleibt unverändert.
        if np::gradadverb(a) {
            continue;
        }
        let Some(form) = np::adjektiv_target(lex, &a.an, target, ending) else {
            return false;
        };
        replacement.push((idx, form));
    }
    true
}

/// Vorschläge für 0001 als ganze, grammatische Phrasen (K1). Jede Änderung des Begleiters (a) oder des Nomens (b) zieht die
/// Adjektive der Phrase mit: Kasus, Numerus und Genus kommen vom Ziel, die Endung aus der Klasse des Begleiters. Gelingt eine
/// Synthese nicht, entfällt der Vorschlag. (a) Begleiter auf Numerus und Genus des Nomens, Kasus des Begleiters bleibt;
/// (b) Nomen auf Kasus und Numerus des Begleiters, Genus des Nomens bleibt. (a) steht vor (b); innerhalb nach `rang`.
/// Höchstens MAX_VORSCHLAEGE, ohne Dubletten. Komplexität O(Lesarten * Phrasenlänge * Synthese).
fn head_suggestions(
    text: &str,
    lex: &dyn Lexicon,
    w: &[Wd],
    s: usize,
    n: usize,
    dativ: bool,
    erzwinge_dativ: bool,
) -> Vec<String> {
    let (Some(det), Some(noun)) = (w.get(s), w.get(n)) else {
        return Vec::new();
    };
    let mut kand: Vec<(u8, String)> = Vec::new();
    let nomen_features = np::features(&noun.an, np::nomen_tag);
    for a in det.an.iter().filter(|a| {
        np::begleiter_with_new(&a.tag)
            && (np::begleiter_tag(&a.tag) || np::lesart_valid(lex, det.text, a))
    }) {
        let (Some(kasus), Some(klasse)) = (np::kasus_from(&a.tag), np::class_begleiter(a)) else {
            continue;
        };
        // Paket 17R: Nach temporalem „vor“/„in“ vor einem Zeitnomen steht der Dativ („vor einen Woche“ → „vor einer Woche“): nur dessen Formen.
        let kasus = if erzwinge_dativ { "DAT" } else { kasus };
        for &(nk, nu, ge) in &nomen_features {
            if nk != kasus {
                continue;
            }
            let Some(ziel) = np::tag_with(&a.tag, kasus, nu, Some(ge)) else {
                continue;
            };
            for raw in np::forms(lex, &a.lemma, &ziel) {
                // M3-D9: Pronomen nur mit dem Stamm der Eingabe (Stammfilter), Artikel unverändert.
                if !np::begleiter_tag(&a.tag) && !np::stem_fits(det.text, &a.lemma, &raw) {
                    continue;
                }
                // P7a (K49): die Schreibung des Originals gilt auch für Artikel (Satzanfang „Die“ bleibt groß).
                let form = spelling_like(det.text, &raw);
                if form.as_str() == det.text {
                    continue;
                }
                let mut ersatz: Vec<(usize, String)> = vec![(s, form.clone())];
                if !adjektive_angleichen(
                    lex,
                    w,
                    s,
                    n,
                    (kasus, nu, ge),
                    ending_from(klasse),
                    &mut ersatz,
                ) {
                    continue;
                }
                if let Some(phrase) = np::phrase_ersetzt(text, w, s, n, &ersatz) {
                    kand.push((rang(kasus, dativ), phrase));
                }
            }
        }
    }
    // (b): Kasus und Numerus des Begleiters werden auf das Nomen übertragen (Synthese auch ohne Lesart des Nomens mit
    // diesem Kasus, z. B. „dem Kind“ zu „dem Kinder“); das Genus des Nomens bleibt.
    for b in det.an.iter().filter(|_| !erzwinge_dativ).filter(|b| {
        np::begleiter_with_new(&b.tag)
            && (np::begleiter_tag(&b.tag) || np::lesart_valid(lex, det.text, b))
    }) {
        let (Some(bk), Some(bnu), Some(klasse)) = (
            np::kasus_from(&b.tag),
            np::numerus_from(&b.tag),
            np::class_begleiter(b),
        ) else {
            continue;
        };
        for a in noun.an.iter().filter(|a| np::nomen_tag(&a.tag)) {
            // Paket 16 (Ziel B): Pluralnomen ohne Genusangabe (Tag …:NOG, z. B. „Leute“): für die Adjektivformen im Plural ist das
            // Genus ohne Bedeutung; die Platzhalterangabe MAS wirkt nur auf die Synthese der Adjektive.
            let genus = np::genus_from(&a.tag)
                .or_else(|| (np::numerus_from(&a.tag) == Some("PLU")).then_some("MAS"));
            let (Some(kasus), Some(nomen_nu), Some(ge)) =
                (np::kasus_from(&a.tag), np::numerus_from(&a.tag), genus)
            else {
                continue;
            };
            if bk == kasus && bnu == nomen_nu {
                continue;
            }
            let Some(ziel) = np::tag_with(&a.tag, bk, bnu, None) else {
                continue;
            };
            for form in np::forms(lex, &a.lemma, &ziel) {
                if form.as_str() == noun.text {
                    continue;
                }
                let mut ersatz: Vec<(usize, String)> = vec![(n, form.clone())];
                if !adjektive_angleichen(
                    lex,
                    w,
                    s,
                    n,
                    (bk, bnu, ge),
                    ending_from(klasse),
                    &mut ersatz,
                ) {
                    continue;
                }
                if let Some(phrase) = np::phrase_ersetzt(text, w, s, n, &ersatz) {
                    kand.push((10 + rang(bk, dativ), phrase));
                }
            }
        }
    }
    kand.sort_by_key(|(r, _)| *r);
    let mut out: Vec<String> = Vec::new();
    for (_, p) in kand {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out.truncate(MAX_VORSCHLAEGE);
    out
}

/// Feste Wendungen mit erstarrtem Kasus (K2a): Präposition, Begleiter und Nomen in Kleinschreibung. Belege (Korpus
/// datensatz/dev, Datei und Byteoffset): heer-bernina.txt 107210 und 360000, der-stechlin-1898.txt 79464 und 597017,
/// at-suttner-die-waffen-nieder-1889.txt 332918, hoffmann-nachtstuecke.txt 161510.
const FESTE_WENDUNGEN: [(&str, &str, &str); 1] = [("über", "die", "maßen")];

/// Nomen fester Verbverbindungen (K2b): vor ihnen steht „einem“, „einer“ oder „eines“ in Pronomenlesart. Belege (Korpus
/// datensatz/dev, Datei und Byteoffset): „Sorge tragen“ heer-bernina.txt 300777, „Anstoß nehmen“ der-stechlin-1898.txt
/// 502670, „Abschied nehmen“ at-suttner-die-waffen-nieder-1889.txt 205477. „Rechnung tragen“ hat im Korpus keinen Beleg
/// und steht nur als Auftragsbeispiel in der Liste.
const FESTE_VERBNOMEN: [&str; 4] = ["sorge", "rechnung", "anstoß", "abschied"];

/// Lemmata substantivierter Adjektive vor einem Kopf (K2d), Fügungen wie „den letzteren“. Beleg: at-suttner-die-waffen-
/// nieder-1889.txt 495812 (in den letzteren, substantivierter Plural).
const SUBSTANTIVIERTE_KOPFADJEKTIVE: [&str; 2] = ["letzter", "erster"];

/// Ausnahmen für 0001 und 0002 (K2): true, wenn die Phrase [s..=n] nicht gemeldet werden darf.
/// (a) feste Wendung mit erstarrtem Kasus; (b) einem/einer/eines vor einem Nomen fester Verbverbindung;
/// (c) substantivierter Kopf: die Kleinschreibung des Nomens hat eine ADJ- oder Partizipienlesart; (d) ein Adjektiv mit
/// Lemma aus SUBSTANTIVIERTE_KOPFADJEKTIVE in der Phrase. Komplexität O(Phrasenlänge + Lexikonabfrage der Kleinschreibung).
fn exception(lex: &dyn Lexicon, region: Region, w: &[Wd], s: usize, n: usize) -> bool {
    let (Some(det), Some(noun)) = (w.get(s), w.get(n)) else {
        return true;
    };
    // Nachrunde (Opus): feste Wendung „Genüge“ (ihr Genüge finden, Genüge tun) ist kein Begleiter-Nomen-Fehler.
    if noun.lower() == "genüge" {
        return true;
    }
    let det_klein = det.lower();
    let noun_klein = noun.lower();
    if s > 0 {
        if let Some(vorher) = w.get(s - 1) {
            let before_klein = vorher.lower();
            if FESTE_WENDUNGEN
                .iter()
                .any(|(p, d, nn)| before_klein == *p && det_klein == *d && noun_klein == *nn)
            {
                return true;
            }
        }
    }
    if matches!(&*det_klein, "einem" | "einer" | "eines") && FESTE_VERBNOMEN.contains(&&*noun_klein)
    {
        return true;
    }
    if kleinschreibung_adjektiv(lex, region, &noun_klein) {
        return true;
    }
    (s + 1..n).any(|i| {
        w.get(i).is_some_and(|x| {
            x.an.iter()
                .any(|a| SUBSTANTIVIERTE_KOPFADJEKTIVE.contains(&&*a.lemma))
        })
    })
}

/// Substantiviertes Adjektiv oder Partizip mit passender Endung (M3-D9b). Das Nomen hat eine Lesart mit Adjektivherkunft
/// (Endungssegment ADJ, z. B. SUB:NOM:SIN:NEU:ADJ bei „Heurige“), und seine Endung ist „-e“ oder „-en“. Die Lexik legt Genus,
/// Kasus und Numerus dieser Nomen oft nur unvollständig fest, denn das Genus folgt dem Artikel. Deshalb zählt nur die Endung:
/// Sie muss zu einer Lesart des Artikels passen (artikel_endungen). Pronomen als Begleiter sind nicht erfasst.
/// Komplexität O(Lesarten des Nomens + Lesarten des Artikels).
fn substantiviert_passende_endung(det: &Wd, noun: &Wd) -> bool {
    let adjektivherkunft = noun
        .an
        .iter()
        .any(|a| np::nomen_tag(&a.tag) && a.tag.split(':').any(|t| t == "ADJ"));
    if !adjektivherkunft {
        return false;
    }
    let Some(endung) = np::ending_e_en(noun.text) else {
        return false;
    };
    np::artikel_endings(&det.an).contains(&endung)
}

/// GLP4-003 (Runde 2): Possessivbegleiter (alle Lesarten PRO:POS) und ein Nomen mit genau einem Genus in der Lexik, das keine veraltete
/// Form ist. Der Befund ist dann sicher, weil die Schnittmenge aus Begleiter und Nomen leer bleibt, auch wenn das Nomen eine Genusvariante hat.
fn possessiv_unambiguous(det: &Wd, noun: &Wd) -> bool {
    let possessiv = det.an.iter().any(|a| a.tag.starts_with("PRO:POS"));
    let other_pronomen = det
        .an
        .iter()
        .any(|a| a.tag.starts_with("PRO:") && !a.tag.starts_with("PRO:POS"));
    if !possessiv || other_pronomen || crate::rules::morph::archaische_form(noun.text) {
        return false;
    }
    let mut genera: Vec<&str> = Vec::new();
    for a in noun.an.iter().filter(|a| np::nomen_tag(&a.tag)) {
        if let Some(g) = np::genus_from(&a.tag) {
            if !genera.contains(&g) {
                genera.push(g);
            }
        }
    }
    genera.len() == 1
}

/// Befund 0001: Begleiter und Nomen passen in keiner Lesartenkombination. Befundspanne: die ganze Phrase (MultiToken).
/// Komplexität wie kopf_vorschlaege. M3-D9b: kein Befund, wenn das Nomen ein substantiviertes Adjektiv mit passender Endung ist.
/// GL2B-006: Dativbegleiter („dem“, „der“, „einem“, „einer“) direkt nach einer Genitivpräposition („wegen“, „trotz“, „statt“,
/// „anstatt“, „während“, „innerhalb“, „außerhalb“, „dank“): umgangssprachlich toleriert, kein Befund der Kopfregel.
fn dativ_nach_genitivpraeposition(w: &[Wd], s: usize) -> bool {
    const GENITIVPRAEPOSITIONEN: [&str; 8] = [
        "wegen",
        "trotz",
        "statt",
        "anstatt",
        "während",
        "innerhalb",
        "außerhalb",
        "dank",
    ];
    const DATIVBEGLEITER: [&str; 4] = ["dem", "der", "einem", "einer"];
    let (Some(prep), Some(det)) = (s.checked_sub(1).and_then(|k| w.get(k)), w.get(s)) else {
        return false;
    };
    GENITIVPRAEPOSITIONEN.contains(&prep.lower().as_ref())
        && DATIVBEGLEITER.contains(&det.lower().as_ref())
}

/// Paket 17R: Die Phrase w[s..=n] steht unmittelbar nach temporalem „vor“ (Zeitnomen immer Dativ) oder „in“ (nur bei sicher temporaler Lesart,
/// zeitpraep::in_ist_sicher_temporal) und hat ein Zeitnomen als Kopf. Dann ist der Dativ der Zielkasus der Vorschläge.
pub(super) fn temporal_dativ(w: &[Wd], s: usize, n: usize) -> bool {
    let (Some(prep), Some(noun)) = (s.checked_sub(1).and_then(|k| w.get(k)), w.get(n)) else {
        return false;
    };
    let head = noun.lower();
    if !super::kasus::zeitpraep::is_zeitnomen_sg(head.as_ref()) {
        return false;
    }
    match prep.lower().as_ref() {
        "vor" => true,
        "in" => super::kasus::zeitpraep::in_is_certain_temporal(w),
        _ => false,
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn head_finding(
    ctx: &mut Ctx,
    text: &str,
    lex: &dyn Lexicon,
    w: &[Wd],
    vor: &[Wd],
    s: usize,
    n: usize,
    rede: bool,
) {
    let Some(rule) = rule_index(ID_0001) else {
        return;
    };
    if !rede && glb1b::gen_sin_attested(lex, w, text, s, n) {
        return;
    }
    if glb1b::dat_plural_attested(lex, w, text, vor, s, n) {
        return;
    }
    // RK24e R1: Ein Relativ- oder Demonstrativpronomen am Anfang eines verbletzten Teilsatzes (auch hinter einer Präposition oder einem
    // Gedankenstrich) ist kein Begleiter des folgenden Nomens; das Nomen ist Subjekt des Teilsatzes.
    if s > 0 && glb1b::relativ_eingeleitet(text, vor, w, s) {
        return;
    }
    if exception(lex, ctx.region, w, s, n) {
        return;
    }
    // P6a (Beurteilung KONGRUENZ-0001): Relativsatz nach Komma mit Präposition („…, an dem Glocken läuteten“; „…, an dem Freude sichtbar
    // wird“): der Begleiter ist das Relativpronomen, das Nomen danach ist Subjekt des Teilsatzes.
    if np::relativ_praep_teilsatz(text, w, s) {
        return;
    }
    // P6a (Beurteilung KONGRUENZ-0001, „das Betrug“): Prädikatsnomen ohne Artikel nach einem Benennungsverb („Menschen nennen das
    // Betrug“); das Pronomen „das“ ist Objekt, das Nomen ist Prädikatsnomen.
    if let (Some(det), true) = (w.get(s), s >= 1) {
        let benennung = w[s - 1].an.iter().any(|a| {
            a.tag.starts_with("VER")
                && matches!(&*a.lemma, "nennen" | "heißen" | "bezeichnen" | "schimpfen")
        });
        if benennung && det.lower() == "das" {
            return;
        }
    }
    // P6a (Beurteilung KONGRUENZ-0001, Weltplural): „die Grenzlande“ ist ein zulässiger Plural zu „Grenzland“.
    if let (Some(det), Some(noun)) = (w.get(s), w.get(n)) {
        if noun.lower().ends_with("lande")
            && matches!(
                det.lower().as_ref(),
                "die" | "diese" | "jene" | "alle" | "viele" | "einige" | "manche" | "welche"
            )
        {
            return;
        }
    }
    // GL2B-012: schwache Maskulina nach Begleiter gehören zu KONGRUENZ-0005 (keine Doppelbefunde).
    if let (Some(det), Some(noun)) = (w.get(s), w.get(n)) {
        if flex::schwache_nominalform(det, noun) {
            return;
        }
    }
    // GL2B-006 (geschärft): Dativ nach einer Genitivpräposition („wegen dem Unwetters“, „trotz dem Lärms“) ist
    // umgangssprachlich und kein Fehler. Beleg: die Genitiv-Gruppe von KASUS-0003 (Dativlesart toleriert, praep.rs) und
    // die Gegenfallsätze des Datensatzes (F6-0017, F6-0940).
    if dativ_nach_genitivpraeposition(w, s) {
        return;
    }
    if let (Some(det), Some(noun)) = (w.get(s), w.get(n)) {
        if substantiviert_passende_endung(det, noun) {
            return;
        }
    }
    // Runde 3 (KONGRUENZ-0001): Veraltete Formen (Stirne, Bette, Geräte, Gerüste …) sind keine Fehler im Sinne der Regel (wie in
    // Runde 2). Ein großgeschriebenes Nomen auf -n, das nur Pluralreadings ohne Singular führt, mit neutralem Singularbegleiter
    // („das Kollern“, „das dumpfe Röhren“) kann ein substantivierter Infinitiv sein, den die Lexik nicht kennt: Erkennung unsicher,
    // kein Befund. Andere Plurale (Bücher, Kinder, Schwestern) bleiben beim Befund.
    if let (Some(det), Some(noun)) = (w.get(s), w.get(n)) {
        if crate::rules::morph::archaische_form(noun.text) {
            return;
        }
        // Runde 3: Koordinierte Nominalphrase („in dem Wut und Verzweiflung glühten“): der Begleiter kann zu einem Relativpronomen
        // gehören, die Zuordnung ist unsicher; kein Befund.
        if !flex::sicherer_kopf_fall(text, det, noun)
            && w.get(n + 1)
                .is_some_and(|x| matches!(x.lower().as_ref(), "und" | "oder" | "sowie"))
        {
            return;
        }
        let neutraler_sin_begleiter = matches!(det.lower().as_ref(), "das" | "dem");
        if noun.first_upper()
            && noun.text.ends_with('n')
            && neutraler_sin_begleiter
            && !noun.an.iter().any(|a| a.tag.contains(":SIN:"))
        {
            return;
        }
    }
    // M5-A5: Die Dativvorgabe (Verb mit Dativobjekt im Teilsatz) wird erst für die Reihenfolge der Vorschläge gebildet.
    let mut suggestions =
        head_suggestions(text, lex, w, s, n, dativ_verb(w), temporal_dativ(w, s, n));
    if suggestions.is_empty() && temporal_dativ(w, s, n) {
        suggestions = head_suggestions(text, lex, w, s, n, dativ_verb(w), false);
    }
    // Paket 13: die unflektierten Formen „dies“ und „jen“ sind kein Vorschlag (archaisch).
    suggestions.retain(|v| {
        let erstes = v.split_whitespace().next().unwrap_or("").to_lowercase();
        erstes != "dies" && erstes != "jen"
    });
    if suggestions.is_empty() {
        return;
    }
    let (Some(det), Some(noun), Some(np_text), Some(erste)) = (
        w.get(s),
        w.get(n),
        np::phrase_text(text, w, s, n, None),
        suggestions.first().cloned(),
    ) else {
        return;
    };
    // Paket 17R: mehr als ein Vorschlag = keine Einzelersetzung (SuggestOnly).
    let certain_replacement = if suggestions.len() > 1 {
        EditSafety::SuggestOnly
    } else {
        EditSafety::MultiToken
    };
    let repl = suggestions
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: certain_replacement,
        })
        .collect();
    // Nachrunde (Opus): in direkter Rede Hinweis (Art H, Konfidenz 850), nicht wahrscheinlicher Fehler. Erzähltext unverändert (Fehler).
    // G34 calibration: in a text in the spelling before 1996 (strong document evidence) a determiner/noun mismatch is mostly an old form (des Haus,
    // dem Talgrunde, mit diesen Worte), not an error; on the development novels only 9 of 20 reports were right. There it stays a hint.
    let historical = crate::rules::document::old_spelling(text);
    let kind = if rede || historical {
        Kind::Hint
    } else {
        Kind::Error
    };
    ctx.push_with_kind(
        Finding {
            rule,
            start: det.start,
            end: noun.end,
            insertion: NO_INSERTION,
            related: vec![(det.start, noun.end)],
            repl,
            // GL2B-012: sichere Teilfälle (Genitiv Singular ohne Lesart, Plural nach „die“) mit Konfidenz 900.
            // GLP4-003 (Runde 2): zusätzlich sicher ist ein Possessivbegleiter mit einem Nomen, das nur ein Genus hat und keine veraltete
            // Form ist („meine Hund“): Der Genuskonflikt liegt im Lexikon eindeutig vor. Rest bleibt 820 (Kennung GLP4-003).
            konfidenz: if rede || historical {
                KONF_0001_HINWEIS
            } else if flex::sicherer_kopf_fall(text, det, noun) || possessiv_unambiguous(det, noun)
            {
                KONF_0001_SICHER
            } else {
                KONF_0001
            },
            evidence: {
                let mut evidence = vec![
                    ev("anchor", det.text),
                    ev("subject", &np_text),
                    ev("expected", &erste),
                ];
                if historical {
                    evidence.push(ev("epoch", EPOCH_OLD_SPELLING));
                }
                evidence
            },
        },
        kind,
    );
}

/// Befund 0002: Ein Adjektiv der Phrase trägt in keiner Lesart der Schnittmenge die erwartete Flexion. Die erwartete Form
/// entsteht per synthesize aus dem Lemma des Adjektivs und jedem Merkmalstripel der Schnittmenge (Endung DEF bzw. IND).
/// Nur Adjektive mit ausschließlich attributiven Lesarten (ADJ, Grundstufe, Kasus) werden geprüft.
/// Komplexität O(Adjektive * Merkmale * Synthese).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn adjektiv_finding(
    ctx: &mut Ctx,
    text: &str,
    lex: &dyn Lexicon,
    w: &[Wd],
    s: usize,
    n: usize,
    menge: &[Merkmal],
    klasse: Klasse,
) {
    let Some(rule) = rule_index(ID_0002) else {
        return;
    };
    let Some(noun) = w.get(n) else { return };
    let endung = ending_from(klasse);
    let Some(np_text) = np::phrase_text(text, w, s, n, None) else {
        return;
    };
    for idx in (s + 1)..n {
        let Some(a) = w.get(idx) else { break };
        let only_attributiv = np::pure_attributiv(a);
        // P2b (K14, G1-004): pronominale Adjektive solch, manch, welch, folgend („viele solcher Mütter“) sind keine Adjektivflexion.
        let pronominal =
            a.an.iter()
                .any(|x| matches!(&*x.lemma, "solch" | "manch" | "welch" | "folgend"));
        if a.declared || a.an.is_empty() || !only_attributiv || pronominal {
            continue;
        }
        let mut lemmas: Vec<&str> = Vec::new();
        for x in &a.an {
            if !lemmas.contains(&&*x.lemma) {
                lemmas.push(&*x.lemma);
            }
        }
        // M5-A4: Sobald eine erwartete Form dem Wort entspricht, gibt es keinen Befund; dann folgen keine weiteren
        // Ersatzbildungen. Ohne Treffer ist die Liste vollständig wie zuvor (Konfidenz und Vorschläge bleiben gleich).
        let mut erwartet: Vec<String> = Vec::new();
        let mut hit = false;
        // M5-A6: Das Ziel-Tag entsteht im wiederverwendeten Puffer (gleicher Text wie zuvor format!).
        let mut ziel = String::new();
        'suche: for lemma in &lemmas {
            for &(c, nu, ge) in menge {
                ziel.clear();
                ziel.push_str("ADJ:");
                ziel.push_str(c);
                ziel.push(':');
                ziel.push_str(nu);
                ziel.push(':');
                ziel.push_str(ge);
                ziel.push_str(":GRU:");
                ziel.push_str(endung);
                for f in np::forms(lex, lemma, &ziel) {
                    // Paket 17: Ein in der Kleinschreibsicht gelesenes Adjektiv (komp-Marke) ist großgeschrieben; Formen werden ohne Beachtung der
                    // Großschreibung verglichen, Vorschläge übernehmen die Schreibung der Eingabe („Technische“ → „Technischen“).
                    if f.as_str() == a.text || (a.komp && f.as_str() == a.lower().as_ref()) {
                        hit = true;
                        break 'suche;
                    }
                    let f = if a.komp { spelling_like(a.text, &f) } else { f };
                    if !erwartet.contains(&f) {
                        erwartet.push(f);
                    }
                }
            }
        }
        if hit || erwartet.is_empty() {
            continue;
        }
        // M5-A4: Die Befundsperre des Nomens (Lexikonabfrage) wird erst vor einem möglichen Befund ausgewertet; sie gilt für
        // die ganze Phrase wie zuvor, weil sie nur vom Nomen abhängt.
        // RK24-P4 (GRAM-G1-001): Eine Familiennamen-Lesart neben der Gattungsnomen-Lesart (Mann, Chef) sperrt die Adjektivmeldung nicht.
        let gattung = noun.an.iter().any(|x| x.tag.starts_with("SUB:"));
        let excluded = if gattung && !noun.text.ends_with('s') {
            np::nomen_only_infinitiv(noun, lex, ctx.region)
                || np::diminutiv_ohne_plural(noun)
                || &*noun.lower() == "uhr"
        } else {
            nomen_excluded(lex, ctx.region, noun)
        };
        if excluded {
            return;
        }
        if exception(lex, ctx.region, w, s, n) {
            return;
        }
        // GLP4-005 (Entscheidung 1): gemischte Klasse (ein, kein, mein …) mit genau einer Zielform, einem Merkmalstripel und einem
        // Lemma des Adjektivs ist eindeutig (Endung IND für das eine Merkmal). Belege: Q-G02 DEUGRA S. 24 (Adjektivdeklination).
        // GLP4-006 (Runde 2): gemischte Klasse mit genau einer Zielform und einem Lemma ist sicher; die Zahl der Merkmalstripel ist
        // unerheblich, weil alle Lesarten dieselbe Form verlangen (z. B. „ein neue Auto“ → „neues“). Beleg: Q-G02 DEUGRA S. 24 (L-02).
        let gemischt_eindeutig = klasse == Klasse::Gemischt && lemmas.len() == 1;
        let certain_path = erwartet.len() == 1 && (klasse == Klasse::Schwach || gemischt_eindeutig);
        // Runde 2 (Zweig 900): nur mit Normform des Nomens (archaische oder unbekannte Formen wie „Stirne“ sind nie sicher; der
        // Befund entfällt) und ohne Genitiv-Lesart bei satzanfänglichem Begleiter („Der bloße Namen“: Erkennung unsicher, kein Befund).
        if certain_path {
            let nomen_normform = !crate::rules::morph::archaische_form(noun.text);
            let satzanfang_gen = s == 0
                && w.get(s).is_some_and(|d| d.first_upper())
                && menge.iter().all(|m| m.0 == "GEN");
            // Ein Begleiter mit Nominativlesart, dessen Nomen keine Nominativlesart hat (z. B. Eigenname „Kraft“ als „der gute Kraft“):
            // die Lexik kennt die Phrase nicht, kein sicherer Befund.
            // Genus der Nominativlesarten (letztes Tag-Segment); keine gemeinsame Nominativlesart mit dem Genus des Begleiters = Lücke.
            // Nur echte Genusangaben (MAS, FEM, NEU) zählen; Pluralformen ohne Genus lösen keine Lücke aus.
            let genus_nom = |x: &Wd| -> Vec<&'static str> {
                x.an.iter()
                    .filter(|a| a.tag.contains(":NOM:"))
                    .filter_map(|a| {
                        a.tag.split(':').find_map(|t| match t {
                            "MAS" => Some("MAS"),
                            "FEM" => Some("FEM"),
                            "NEU" => Some("NEU"),
                            _ => None,
                        })
                    })
                    .collect()
            };
            let begleiter_genus = w.get(s).map(&genus_nom).unwrap_or_default();
            let nomen_genus = genus_nom(noun);
            // Paket 16 (Ziel B): Nomen mit genuslosen Nominativlesarten (Pluralia wie „Leute“, Tag …:NOG) kennt das Lexikon im
            // Nominativ; das fehlende Genus ist keine Lücke. Nur ein Nomen ohne jede Nominativlesart bleibt eine Lücke.
            let nomen_has_nom = noun.an.iter().any(|x| x.tag.contains(":NOM:"));
            let nominativ_luecke = !begleiter_genus.is_empty()
                && begleiter_genus.iter().all(|g| !nomen_genus.contains(g))
                && (!nomen_genus.is_empty() || !nomen_has_nom);
            if !nomen_normform || satzanfang_gen || nominativ_luecke {
                return;
            }
        }
        let confidence = if certain_path {
            KONF_0002_SCHWACH
        } else {
            KONF_0002_UNSICHER
        };
        // F12 (rule version 5): the determiner can be the wrong word („Er sah ein alten Mann.“): one finding for the whole group.
        if let Some(values) = group_repair::group_values(lex, text, w, s, n, menge, klasse) {
            let start = w.get(s).map_or(a.start, |det| det.start);
            let safety = if values.len() > 1 {
                EditSafety::SuggestOnly
            } else {
                EditSafety::MultiToken
            };
            let evidence = vec![
                ev("anchor", &np_text),
                ev("subject", &np_text),
                ev("expected", &values[0]),
                ev("structure", STRUCTURE_DETERMINER),
            ];
            ctx.push(Finding {
                rule,
                start,
                end: noun.end,
                insertion: NO_INSERTION,
                related: vec![(a.start, a.end)],
                repl: values
                    .into_iter()
                    .map(|value| Replacement { value, safety })
                    .collect(),
                konfidenz: confidence,
                evidence,
            });
            return;
        }
        let repl = erwartet
            .iter()
            .take(MAX_VORSCHLAEGE)
            .map(|v| Replacement {
                value: v.clone(),
                safety: if erwartet.len() > 1 {
                    EditSafety::SuggestOnly
                } else {
                    EditSafety::SingleToken
                },
            })
            .collect();
        ctx.push(Finding {
            rule,
            start: a.start,
            end: a.end,
            insertion: NO_INSERTION,
            related: vec![(noun.start, noun.end)],
            repl,
            konfidenz: confidence,
            evidence: vec![
                ev("anchor", a.text),
                ev("subject", &np_text),
                ev("expected", &erwartet[0]),
            ],
        });
    }
}

/// Die Kleinschreibung eines Wortes hat eine adjektivische oder partizipiale Lesart (substantivierter Kopf, K2c). Die
/// Lexikonabfrage der Kleinschreibung ist die einzige Quelle. Komplexität O(Lesarten der Kleinschreibung).
fn kleinschreibung_adjektiv(lex: &dyn Lexicon, region: Region, klein: &str) -> bool {
    lex.analyze(klein, false, region)
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("ADJ:") || c.tag.starts_with("PA1") || c.tag.starts_with("PA2"))
}

/// Befund 0004 (M3-D9): starke Adjektivflexion ohne Begleiter nach einer Präposition mit festem Kasus („mit guten Wein“).
/// Präposition aus PRAEP_FEST mit eindeutigem Kasus, danach genau ein attributives Adjektiv (GRU, ein Lemma), danach ein
/// großgeschriebenes Gattungsnomen. Erwartet wird die starke Endung (SOL) für jedes Merkmalstripel (Kasus der Präposition,
/// Numerus, Genus) des Nomens; passt die Form zu einem davon, entsteht kein Befund. Befundspanne: das Adjektiv.
/// Ausgeschlossen: Konjunktions-, Adverb- und Mehrkasuslesarten der Präposition, substantivierte und partizipiale Lesarten,
/// Nomen mit reiner Infinitivableitung. Komplexität O(Positionen * Nomenlesarten * Synthese).
fn praep_finding(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, w: &[Wd], rede: bool) {
    let Some(rule) = rule_index(ID_0004) else {
        return;
    };
    for s in 0..w.len() {
        let Some(kasus) = w.get(s).and_then(np::praep_kasus) else {
            continue;
        };
        let (Some(adj), Some(noun)) = (w.get(s + 1), w.get(s + 2)) else {
            continue;
        };
        if after_ellipsis_hyphen(text, adj) {
            continue;
        }
        if adj.declared
            || adj.an.is_empty()
            || adj.first_upper()
            || !(np::pure_attributiv(adj)
                || (kasus == "DAT" && np::attributiv_with_verb_homograph(adj)))
        {
            continue;
        }
        let mut lemmata: Vec<&str> = Vec::new();
        for x in adj.an.iter().filter(|x| np::adjektiv_tag(&x.tag)) {
            if !lemmata.contains(&&*x.lemma) {
                lemmata.push(&*x.lemma);
            }
        }
        let [lemma] = lemmata.as_slice() else {
            continue;
        };
        if noun.declared
            || noun.an.is_empty()
            || !noun.first_upper()
            || np::nomen_only_infinitiv(noun, lex, ctx.region)
            || np::diminutiv_ohne_plural(noun)
        {
            continue;
        }
        if !np_ok(text, w, s + 2) || kleinschreibung_adjektiv(lex, ctx.region, &noun.lower()) {
            continue;
        }
        // Postposition „nach“ („seiner Ansicht nach“, „dem Gesetz nach“): das Adjektiv gehört dann nicht zur Präposition.
        if kasus == "DAT"
            && w.get(s)
                .is_some_and(|p| p.text.eq_ignore_ascii_case("nach"))
            && s > 0
            && w.get(s - 1).is_some_and(|v| {
                v.an.iter()
                    .any(|a| np::nomen_tag(&a.tag) || a.tag.starts_with("PRO:POS:"))
            })
        {
            continue;
        }
        // Feste Wendung „von weitem“ (adverbial, HEURISTISCH nur unterdrückend).
        if w.get(s).is_some_and(|p| p.text.eq_ignore_ascii_case("von"))
            && adj.text.eq_ignore_ascii_case("weitem")
        {
            continue;
        }
        let mut merk: Vec<Merkmal> = Vec::new();
        for m in np::features(&noun.an, np::nomen_tag) {
            if m.0 == kasus && !merk.contains(&m) {
                merk.push(m);
            }
        }
        if merk.is_empty() {
            continue;
        }
        // M3-D10f (Option a): Befund nur, wenn das Kopfnomen den regierten Kasus mit passender Zahl trägt (sonst KASUS-0003).
        // Zielformen nur für die Zahlen der Phrase. Die Infinitiv-Heuristik (nomen_nur_infinitiv) bleibt unverändert.
        let kasus_fixed = match kasus {
            "DAT" => super::kasus::Kasus::Dat,
            "AKK" => super::kasus::Kasus::Akk,
            _ => super::kasus::Kasus::Gen,
        };
        let genitiv = kasus == "GEN";
        // Phrase = Adjektiv (s+1) und Nomen (s+2). np_ohne_begleiter scheidet Adjektive mit Dativlesart aus („guten“), hier gerade gemeint.
        let phrase = super::kasus::Np {
            start: s + 1,
            end: s + 3,
            pron: false,
        };
        if !super::kasus::nomen_has_kasus_with_number(w, &phrase, kasus_fixed, genitiv) {
            continue;
        }
        let numbers = super::kasus::numbers_the_phrase(w, &phrase, kasus_fixed, genitiv);
        merk.retain(|m| numbers.contains(&(m.1 == "PLU")));
        if merk.is_empty() {
            continue;
        }
        let mut erwartet: Vec<String> = Vec::new();
        for &(c, nu, ge) in &merk {
            let ziel = format!("ADJ:{c}:{nu}:{ge}:GRU:SOL");
            for f in np::forms(lex, lemma, &ziel) {
                if !erwartet.contains(&f) {
                    erwartet.push(f);
                }
            }
        }
        if erwartet.is_empty() || erwartet.iter().any(|f| f.as_str() == adj.text) {
            continue;
        }
        let Some(np_text) = np::phrase_text(text, w, s, s + 2, None) else {
            continue;
        };
        // Runde 2 (GLP4-007): Ein Nomen auf -en ohne Pluralmerkmal (Infinitivsubstantiv, z. B. „nach mehrmaligem Auslugen“, korrekt im
        // Dativ) hat im Lexikon oft unvollständige Merkmale; bei eindeutiger Zielform entfällt der Befund (kein Fehlalarm).
        // Auch ein stark markiertes Adjektiv (-em, -es, -er) bei einem -en-Nomen ohne Singularlesart: das Lexikon führt das Nomen
        // nur im Plural, die Singularphrase ist aber korrekt („nach mehrmaligem Auslugen“).
        let adjektiv_sin =
            adj.text.ends_with("em") || adj.text.ends_with("es") || adj.text.ends_with("er");
        let nomen_without_sin = noun.an.iter().all(|a| !a.tag.contains(":SIN:"));
        let nomen_only_sin = noun.an.iter().all(|a| a.tag.contains(":SIN:"));
        if erwartet.len() == 1
            && noun.text.ends_with("en")
            && (nomen_only_sin || (adjektiv_sin && nomen_without_sin))
        {
            continue;
        }
        let konfidenz = if erwartet.len() == 1 {
            KONF_0004_EINDEUTIG
        } else {
            KONF_0004_UNSICHER
        };
        // Runde 3 (Entscheidung der technischen Leitung, wie GL2C-003): In Epoche 1901 ist der Befund ein Hinweis auf die heutige
        // Norm (SuggestOnly, keine automatische Ersetzung); „aus dumpfen Wahnsinn“ bleibt in der heutigen Norm ein Fehler.
        let in_1901 = ctx.epoch == crate::rules::EPOCHE_1901;
        // Paket 17R: Weitere plausible Minimalkorrekturen (Singular oder Plural; ergänzter bestimmter Artikel): dann Phrasenvorschläge über
        // Adjektiv und Nomen, SuggestOnly, ohne Einzelersetzung.
        let trenner = text
            .get(adj.end as usize..noun.start as usize)
            .unwrap_or(" ")
            .to_string();
        let mut phrases: Vec<String> = erwartet
            .iter()
            .map(|f| format!("{f}{trenner}{}", noun.text))
            .collect();
        let count_single = phrases.len();
        let mut addition: Vec<String> = Vec::new();
        for &(c, nu, ge) in &merk {
            // Pluralkorrektur: nur wenn das Adjektiv schon die starke Pluralform trägt (reiner Numerusfehler am Nomen).
            if nu == "SIN" {
                let plural_adj = np::forms(lex, lemma, &format!("ADJ:{c}:PLU:{ge}:GRU:SOL"));
                if plural_adj.iter().any(|f| f.as_str() == adj.text) {
                    for a in noun.an.iter().filter(|a| {
                        np::nomen_tag(&a.tag) && np::numerus_from(&a.tag) == Some("SIN")
                    }) {
                        let Some(ziel) = np::tag_with(&a.tag, c, "PLU", None) else {
                            continue;
                        };
                        for nf in np::forms(lex, &a.lemma, &ziel) {
                            let p = format!("{}{trenner}{nf}", adj.text);
                            // Pluralform muss im Lexikon als Plural desselben Lemmas belegt sein (keine bloße Synthese: „kalten Wassern“).
                            let attested = lex
                                .analyze(&nf, false, ctx.region)
                                .candidates
                                .iter()
                                .any(|x| x.tag.contains(":PLU:") && x.lemma == a.lemma);
                            if attested
                                && nf != noun.text
                                && !phrases.contains(&p)
                                && !addition.contains(&p)
                            {
                                addition.push(p);
                            }
                        }
                    }
                }
            }
            // Artikelkorrektur: Das Adjektiv trägt schon die schwache Endung; ergänzt wird der bestimmte Artikel.
            let schwach = np::forms(lex, lemma, &format!("ADJ:{c}:{nu}:{ge}:GRU:DEF"));
            if schwach.iter().any(|f| f.as_str() == adj.text) {
                for art in np::forms(lex, "der", &format!("ART:DEF:{c}:{nu}:{ge}")) {
                    let p = format!("{art} {}{trenner}{}", adj.text, noun.text);
                    if !phrases.contains(&p) && !addition.contains(&p) {
                        addition.push(p);
                    }
                }
            }
        }
        let mehrere = !addition.is_empty() || count_single > 1;
        phrases.extend(addition);
        let (start_b, repl): (u32, Vec<Replacement>) = if mehrere {
            let sicher = if in_1901 || phrases.len() > 1 {
                EditSafety::SuggestOnly
            } else {
                EditSafety::MultiToken
            };
            (
                adj.start,
                phrases
                    .iter()
                    .take(MAX_VORSCHLAEGE)
                    .map(|v| Replacement {
                        value: v.clone(),
                        safety: sicher,
                    })
                    .collect(),
            )
        } else {
            (
                adj.start,
                erwartet
                    .iter()
                    .take(MAX_VORSCHLAEGE)
                    .map(|v| Replacement {
                        value: v.clone(),
                        safety: if in_1901 {
                            EditSafety::SuggestOnly
                        } else {
                            EditSafety::SingleToken
                        },
                    })
                    .collect(),
            )
        };
        let finding = Finding {
            rule,
            start: start_b,
            end: if mehrere { noun.end } else { adj.end },
            insertion: NO_INSERTION,
            related: vec![(noun.start, noun.end)],
            repl,
            konfidenz,
            evidence: vec![
                ev("anchor", adj.text),
                ev("subject", &np_text),
                ev("expected", &erwartet[0]),
            ],
        };
        if in_1901 || rede {
            ctx.push_with_kind(finding, crate::contract::Kind::Hint);
        } else {
            ctx.push(finding);
        }
    }
}

/// Paket 16 (Ziel B), Erweiterung von OG-DE-KONGRUENZ-0004 (Version 2): Adjektiv ohne Begleiter direkt vor einem Nomen im Singular, das nur
/// Maskulinum oder Neutrum ist („große Balkon“, „tolle Brief“, „sehr gute Tabak“). Die starke Adjektivflexion verlangt „-en“, „-er“,
/// „-es“ oder „-em“; die Endung „-e“ passt nur zu Femininum und Plural. Befund nur, wenn keine starke Lesart des Adjektivs zu einer Lesart des
/// Nomens passt. Davor steht ein Verb, eine Konjunktion, ein Adverb oder eine Präposition (kein Begleiter, Zahlwort, Adjektiv oder Nomen,
/// weil dann schwache oder gemischte Flexion oder ein Genitivattribut vorliegen kann). Befundspanne: das Adjektiv.
/// QG4 R1-2: the adjective stands behind "und" or "oder" and the word in front of that conjunction ends with a hyphen ("mühe- und sorgenvollen",
/// "gefahr- und beschwerdevollen"): an ellipsis hyphen series, the shared ending belongs to the whole series.
fn after_ellipsis_hyphen(text: &str, adj: &Wd) -> bool {
    let before = text.get(..adj.start as usize).unwrap_or("").trim_end();
    let Some(rest) = before
        .strip_suffix("und")
        .or_else(|| before.strip_suffix("oder"))
    else {
        return false;
    };
    rest.trim_end().ends_with(['-', '\u{2010}', '\u{2011}'])
}

fn adjektiv_without_begleiter(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, w: &[Wd]) {
    let Some(rule) = rule_index(ID_0004) else {
        return;
    };
    for i in 1..w.len().saturating_sub(1) {
        let (Some(adj), Some(noun)) = (w.get(i), w.get(i + 1)) else {
            break;
        };
        if adj.declared || adj.an.is_empty() || adj.first_upper() || !np::pure_attributiv(adj) {
            continue;
        }
        if after_ellipsis_hyphen(text, adj) {
            continue;
        }
        if noun.declared
            || noun.komp
            || noun.an.is_empty()
            || !noun.first_upper()
            || !np_ok(text, w, i + 1)
        {
            continue;
        }
        // Vorwort: Adverbien werden übersprungen („der darauf folgende Abend“ hat den Begleiter vor dem Adverb); davor steht ein Verb, eine
        // Konjunktion oder eine Präposition, aber kein Begleiter, Pronomen, Adjektiv oder Nomen (dann gilt schwache oder gemischte Flexion oder
        // ein Genitivattribut). Nach „und“ oder „oder“ darf kein Adjektiv oder Begleiter stehen (Reihung „schöne und große Häuser“).
        let adverbwort = |x: &Wd| {
            x.an.iter().any(|a| a.tag.starts_with("ADV"))
                && !x.an.iter().any(|a| {
                    a.tag.starts_with("SUB")
                        || a.tag.starts_with("ART")
                        || a.tag.starts_with("PRO:POS")
                        || a.tag.starts_with("PRO:DEM")
                })
        };
        let merging = |x: &Wd| {
            matches!(
                x.lower().as_ref(),
                "im" | "am"
                    | "zum"
                    | "vom"
                    | "beim"
                    | "vorm"
                    | "hinterm"
                    | "überm"
                    | "unterm"
                    | "zur"
                    | "ins"
                    | "ans"
                    | "aufs"
                    | "fürs"
                    | "ums"
                    | "durchs"
                    | "übers"
                    | "unters"
                    | "hinters"
                    | "untern"
                    | "übern"
            )
        };
        let mut v = i - 1;
        while !merging(&w[v]) && (adverbwort(&w[v]) || np::gradadverb(&w[v])) {
            if v == 0 {
                break;
            }
            v -= 1;
        }
        let Some(vor) = w.get(v) else { continue };
        if !merging(vor) && (adverbwort(vor) || np::gradadverb(vor)) {
            continue;
        }
        // Präposition mit festem Kasus direkt vor Adjektiv und Nomen: die Regel praep_befund (0004, Präposition) ist zuständig.
        if v + 1 == i && np::praep_kasus(vor).is_some() {
            continue;
        }
        let vor_klein = vor.lower();
        // Partizipien und unflektierte Adjektive vor dem Adjektiv bestimmen es adverbial („schneidend kalte Wind“, „wohl bekannte Gespräch“).
        let sperrend = vor.an.iter().any(|a| {
            np::begleiter_with_new(&a.tag)
                || a.tag.starts_with("PRO:")
                || a.tag.starts_with("PA1")
                || a.tag.starts_with("PA2")
                || a.tag.starts_with("VER:PA")
                || a.tag.starts_with("ADJ:")
                || np::nomen_tag(&a.tag)
                || np::eigen_tag(&a.tag)
        });
        let matching = vor.an.iter().any(|a| {
            a.tag.starts_with("VER") || a.tag.starts_with("KON") || a.tag.starts_with("PRP")
        });
        // Reihung: Das Wort vor „und“/„oder“ ist kein Adjektiv, Begleiter oder Nomen.
        if vor.an.iter().any(|a| a.tag.starts_with("KON")) && v > 0 {
            let davor = &w[v - 1];
            if davor.an.iter().any(|a| {
                np::begleiter_with_new(&a.tag)
                    || a.tag.starts_with("PRO:")
                    || (np::adjektiv_tag(&a.tag) && !a.tag.starts_with("ADJ:PRD"))
                    || np::nomen_tag(&a.tag)
                    || np::eigen_tag(&a.tag)
                    || a.tag.starts_with("PA")
            }) {
                continue;
            }
        }
        // Verschmelzungen (im, zum, ins, übers …) enthalten den Artikel: dahinter gilt die schwache Flexion. Nach den Dativformen für
        // Maskulinum und Neutrum (im, am, zum, vom, beim, vorm …) verlangt das Adjektiv „-en“; die Endung „-e“ ist falsch („im neue Jahr“).
        // Die Akkusativformen (ins, ans, aufs …) und „zur“ bleiben außen vor.
        let dativ_merged = matches!(
            vor_klein.as_ref(),
            "im" | "am" | "zum" | "vom" | "beim" | "vorm" | "hinterm" | "überm" | "unterm"
        );
        let otherwise_merged = matches!(
            vor_klein.as_ref(),
            "zur"
                | "ins"
                | "ans"
                | "aufs"
                | "fürs"
                | "ums"
                | "durchs"
                | "übers"
                | "unters"
                | "hinters"
                | "untern"
                | "übern"
        );
        if vor.declared
            || (sperrend && !dativ_merged)
            || (!matching && !dativ_merged)
            || otherwise_merged
        {
            continue;
        }
        let klasse = if dativ_merged { "DEF" } else { "SOL" };
        if matches!(
            vor_klein.as_ref(),
            "viel"
                | "wenig"
                | "mehr"
                | "genug"
                | "etwas"
                | "nichts"
                | "was"
                | "wie"
                | "so"
                | "solch"
                | "manch"
                | "welch"
                | "ein"
                | "kein"
        ) {
            continue;
        }
        // Das Adjektiv hat genau ein Lemma, eine flektierte Grundstufenlesart und starke Lesarten.
        let mut lemmata: Vec<&str> = Vec::new();
        for x in &adj.an {
            if !lemmata.contains(&&*x.lemma) {
                lemmata.push(&*x.lemma);
            }
        }
        let [lemma] = lemmata.as_slice() else {
            continue;
        };
        let stark = np::features(&adj.an, |t| {
            np::adjektiv_tag(t) && t.ends_with(&format!(":GRU:{klasse}"))
        });
        if stark.is_empty() {
            continue;
        }
        // Nomen: alle Lesarten Gattungsname im Singular, Maskulinum oder Neutrum; kein Infinitivsubstantiv, keine Diminutive.
        if !noun.an.iter().all(|a| {
            np::nomen_tag(&a.tag)
                && a.tag.contains(":SIN:")
                && np::genus_from(&a.tag).is_some_and(|g| g == "MAS" || g == "NEU")
        }) {
            continue;
        }
        if noun
            .an
            .iter()
            .any(|a| a.tag.ends_with(":INF") || a.tag.ends_with(":ADJ"))
            || np::nomen_only_infinitiv(noun, lex, ctx.region)
            || np::diminutiv_ohne_plural(noun)
            || kleinschreibung_adjektiv(lex, ctx.region, &noun.lower())
        {
            continue;
        }
        let mut nomen = np::features(&noun.an, np::nomen_tag);
        if dativ_merged {
            nomen.retain(|m| m.0 == "DAT");
        }
        if nomen.is_empty() || !np::cut(&stark, &nomen).is_empty() {
            continue;
        }
        // Zielformen: starke (nach Verschmelzung schwache) Form des Adjektivs je Lesart des Nomens.
        let mut erwartet: Vec<String> = Vec::new();
        for &(c, nu, ge) in &nomen {
            let ziel = format!("ADJ:{c}:{nu}:{ge}:GRU:{klasse}");
            for f in np::forms(lex, lemma, &ziel) {
                if !erwartet.contains(&f) {
                    erwartet.push(f);
                }
            }
        }
        if erwartet.is_empty() || erwartet.iter().any(|f| f.as_str() == adj.text) {
            continue;
        }
        let Some(np_text) = np::phrase_text(text, w, i, i + 1, None) else {
            continue;
        };
        let in_1901 = ctx.epoch == crate::rules::EPOCHE_1901;
        let safety = if in_1901 {
            EditSafety::SuggestOnly
        } else {
            EditSafety::SingleToken
        };
        let repl = erwartet
            .iter()
            .take(MAX_VORSCHLAEGE)
            .map(|v| Replacement {
                value: v.clone(),
                safety,
            })
            .collect();
        let befund = Finding {
            rule,
            start: adj.start,
            end: adj.end,
            insertion: NO_INSERTION,
            related: vec![(noun.start, noun.end)],
            repl,
            konfidenz: if erwartet.len() <= 2 {
                KONF_0004_EINDEUTIG
            } else {
                KONF_0004_UNSICHER
            },
            evidence: vec![
                ev("anchor", adj.text),
                ev("subject", &np_text),
                ev("expected", &erwartet[0]),
            ],
        };
        if in_1901 {
            ctx.push_with_kind(befund, crate::contract::Kind::Hint);
        } else {
            ctx.push(befund);
        }
    }
}

/// Kopulaverben und Verben mit zwei Nominativen (K4): Sie sperren den Befund 0003 (Liste der Abnahme M2-D3b).
const KOPULA_ZWEI_NOMINATIVE: [&str; 5] = ["sein", "werden", "bleiben", "heißen", "scheinen"];

/// Nominativzahlen einer Nominalphrase [j..=m] (Schnittmenge aus Begleiter und Nomen). Komplexität O(Lesarten * 24).
fn nominativ_numeri(w: &[Wd], j: usize, m: usize) -> Vec<&'static str> {
    let (Some(det), Some(noun)) = (w.get(j), w.get(m)) else {
        return Vec::new();
    };
    let begleiter = np::features(&det.an, np::begleiter_or_possessiv);
    let mut nomen = np::features(&noun.an, np::nomen_tag);
    for mm in np::features(&noun.an, np::eigen_tag) {
        if !nomen.contains(&mm) {
            nomen.push(mm);
        }
    }
    let mut out: Vec<&'static str> = Vec::new();
    for (c, nu, _) in np::cut(&begleiter, &nomen) {
        if c == "NOM" && !out.contains(&nu) {
            out.push(nu);
        }
    }
    out
}

/// Personalpronomen im Nominativ mit den Personen- und Numerusmerkmalen, die sie tragen (M3-D9c). Eindeutig sind ich, du, er, es,
/// wir und ihr. „sie“ passt als 3. Person im Singular oder im Plural. Pronomen ohne Nominativlesart zählen nicht.
/// Komplexität O(Lesarten).
fn pronomen_nominativ(x: &Wd) -> Vec<(u8, &'static str)> {
    if !x.an.iter().any(|a| a.tag.contains(":NOM:")) {
        return Vec::new();
    }
    match x.lower().as_ref() {
        "ich" => vec![(b'1', "SIN")],
        "du" => vec![(b'2', "SIN")],
        "er" | "es" => vec![(b'3', "SIN")],
        "wir" => vec![(b'1', "PLU")],
        "ihr" => vec![(b'2', "PLU")],
        "sie" => vec![(b'3', "SIN"), (b'3', "PLU")],
        _ => Vec::new(),
    }
}

/// Hat die Verbform eine finite Lesart mit dieser Person und Numerus (M3-D9c)? Komplexität O(Lesarten).
fn verb_finit_with(verb: &Wd, person: u8, numerus: &str) -> bool {
    verb.an
        .iter()
        .any(|a| finite(&a.tag).is_some_and(|f| f.person == person && f.number == numerus))
}

/// M3-D9c: Objekt im Vorfeld und Pronomensubjekt nach der Verbform. Steht direkt nach der Verbform (oder nach einem Adverb) ein
/// Personalpronomen im Nominativ, das zu einer finiten Lesart der Verbform in Person und Numerus passt, dann ist es das Subjekt
/// und die Nominalphrase im Vorfeld ist das Objekt. Komplexität O(Lesarten).
fn pronomen_after_verb_fits(w: &[Wd], k: usize, verb: &Wd) -> bool {
    let mut j = k + 1;
    if w.get(j)
        .is_some_and(|x| x.has_tag(|t| t.starts_with("ADV")))
    {
        j += 1;
    }
    w.get(j).is_some_and(|x| {
        pronomen_nominativ(x)
            .iter()
            .any(|&(p, nu)| verb_finit_with(verb, p, nu))
    })
}

/// K4 und M3-D9c: Kann die erste Nominalphrase nach der Verbform selbst Subjekt sein? Ja, wenn ihr Nominativ in der Zahl zu einer
/// finiten 3.-Person-Lesart des Verbs passt. M3-D9c: Ein Personalpronomen im Nominativ zählt als Kandidat mit seiner eigenen
/// Person; es passt, wenn die Verbform dazu eine finite Lesart hat. Der erste Kandidat entscheidet. Ohne Kandidaten oder ohne
/// passenden Nominativ: nein (der Befund bleibt erhalten). Komplexität O(W * Lesarten * 24).
fn folgende_np_kann_subjekt(w: &[Wd], k: usize, verb: &Wd) -> bool {
    let verb_numerus: Vec<&'static str> = verb
        .an
        .iter()
        .filter_map(|a| finite(&a.tag))
        .filter(|f| f.person == b'3')
        .map(|f| f.number)
        .collect();
    for j in (k + 1)..w.len() {
        let Some(x) = w.get(j) else { break };
        let pronomen = pronomen_nominativ(x);
        if !pronomen.is_empty() {
            return pronomen.iter().any(|&(p, nu)| verb_finit_with(verb, p, nu));
        }
        if verb_numerus.is_empty() {
            return false;
        }
        let nom: Vec<&'static str> = match np::np_ende_pred(w, j, np::begleiter_or_possessiv) {
            Some(m) => nominativ_numeri(w, j, m),
            None if x.first_upper() => np::features(&x.an, np::nomen_tag)
                .into_iter()
                .filter(|(c, _, _)| *c == "NOM")
                .map(|(_, nu, _)| nu)
                .collect(),
            None => continue,
        };
        return nom.iter().any(|nu| verb_numerus.contains(nu));
    }
    false
}

/// Pronomen mit fester Person und Zahl (ohne „sie“, „es“ und „Sie“, deren Lesart mehrdeutig oder expletiv ist).
fn pronomen_subjekt(x: &Wd) -> Option<(u8, &'static str)> {
    if !x.an.iter().any(|a| a.tag.contains(":NOM:")) {
        return None;
    }
    match x.lower().as_ref() {
        "ich" => Some((b'1', "SIN")),
        "du" => Some((b'2', "SIN")),
        "er" => Some((b'3', "SIN")),
        "wir" => Some((b'1', "PLU")),
        "ihr" => Some((b'2', "PLU")),
        _ => None,
    }
}

/// Befund 0003: Subjekt am Satzanfang, die Verbform passt nur als Infinitiv. Die Form steht direkt nach dem Subjekt und
/// ist das einzige Verb des Teilsatzes; kein Modal- oder Hilfsverb, kein „zu“, keine Fortsetzung mit weiterem Verb.
/// Vorschläge: Präsens der Ziel-Person und des Subjektnumerus aus dem Infinitivlemma (synthesize).
/// M3-D9c: Kein Befund bei Objekt im Vorfeld mit Pronomensubjekt nach dem Verb (pronomen_nach_verb_passt) oder bei einem
/// Nominativkandidat im Mittelfeld, der zur Verbform passt (folgende_np_kann_subjekt, auch für Pronomen).
/// F4 (version 3): no finding for an infinitive group that stands as a sentence equivalent („Die Miete zahlen.“, „Das Tor öffnen,
/// die Pferde holen.“, „Die Miete zahlen – das war alles.“): the form is an infinitive, it closes its clause part (`part_closes`,
/// decided by mark_ends_clause_part), nothing but one noun group stands
/// before it, and that group can be an object (it has an accusative or dative reading next to the nominative one; R2: a
/// reading of the common noun, not a proper-name reading such as a surname: „Der Koch schimpfen.“ is reported). The forms
/// decide, no list of verbs. A group that is nominative only stays a subject („Der Hund bellen.“), and so does every group
/// whose verb does not close the part („Die Katze schlafen den ganzen Tag.“).
/// Komplexität O(Lesarten * Synthese) je Satz.
fn subjekt_verb(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, w: &[Wd], part_closes: bool) {
    let Some(rule) = rule_index(ID_0003) else {
        return;
    };
    let Some(erstes) = w.first() else { return };
    let (
        k,
        person,
        numerus,
        subj_start,
        subj_end,
        subj_text,
        pronomen,
        ambiguous,
        akk_lesbar,
        object_reading,
    ) = if let Some((p, nu)) = pronomen_subjekt(erstes) {
        (
            1usize,
            p,
            nu,
            erstes.start,
            erstes.end,
            erstes.text.to_string(),
            Some(erstes.text.to_string()),
            false,
            false,
            false,
        )
    } else {
        // K4: Begleiter sind Artikel und Possessiva; das Subjekt wird nur über seine Nominativlesarten bestimmt.
        let Some(n) = np::np_ende_pred(w, 0, np::begleiter_or_possessiv) else {
            return;
        };
        if !np_ok(text, w, n) {
            return;
        }
        let (Some(det), Some(noun)) = (w.first(), w.get(n)) else {
            return;
        };
        if !w
            .get(0..=n)
            .is_some_and(|p| p.iter().all(|x| !x.an.is_empty() && !x.declared))
        {
            return;
        }
        let begleiter = np::features(&det.an, np::begleiter_or_possessiv);
        let mut names = np::features(&noun.an, np::nomen_tag);
        if names.is_empty() {
            return;
        }
        // F4 R2: the object test of section S reads the common-noun readings only; a proper-name reading of the noun
        // (`EIG`, e.g. a surname with a feminine dative form) is no case reading of the group. An adjective between
        // the article and the noun narrows them to its own case readings („der alte“ has no feminine dative,
        // „der alten“ has); an adjective without case readings leaves them as they are.
        let mut common_noun = np::cut(&begleiter, &names);
        for adjective in w.get(1..n).unwrap_or_default() {
            let own = np::features(&adjective.an, np::adjektiv_tag);
            if !own.is_empty() {
                common_noun = np::cut(&common_noun, &own);
            }
        }
        for m in np::features(&noun.an, np::eigen_tag) {
            if !names.contains(&m) {
                names.push(m);
            }
        }
        let menge = np::cut(&begleiter, &names);
        // Nur ein Subjekt mit Nominativlesart und eindeutigem Numerus unter diesen Nominativlesarten.
        let mut nom_nums: Vec<&'static str> = Vec::new();
        for &(c, nu, _) in &menge {
            if c == "NOM" && !nom_nums.contains(&nu) {
                nom_nums.push(nu);
            }
        }
        let &[nu] = nom_nums.as_slice() else { return };
        // Mehrdeutiger Kasus (z. B. „die Lehrerin“ als Nominativ oder Akkusativ): eine andere Lesart mit derselben Zahl.
        let mehrdeutig = menge.iter().any(|&(c, zahl, _)| c != "NOM" && zahl == nu);
        // M3-D9c: Die Nominalphrase ist auch als Akkusativ mit der Zahl des Nominativs lesbar (Objekt im Vorfeld möglich).
        let akk_lesbar = menge.iter().any(|&(c, zahl, _)| c == "AKK" && zahl == nu);
        // F4: the group can be the object of an infinitive (an accusative or a dative reading in any number).
        // R2: of the common noun only (a nominalised adjective is tagged as a noun).
        let object_reading = common_noun
            .iter()
            .any(|&(c, _, _)| c == "AKK" || c == "DAT");
        let Some(np_text) = np::phrase_text(text, w, 0, n, None) else {
            return;
        };
        (
            n + 1,
            b'3',
            nu,
            det.start,
            noun.end,
            np_text,
            None,
            mehrdeutig,
            akk_lesbar,
            object_reading,
        )
    };
    let Some(verb) = w.get(k) else { return };
    if verb.declared || verb.elided || verb.first_upper() || verb.an.is_empty() {
        return;
    }
    let infinitiv: Vec<&An> = verb
        .an
        .iter()
        .filter(|a| {
            let t: &str = &a.tag;
            t == "VER:INF" || t.starts_with("VER:INF:")
        })
        .collect();
    if infinitiv.is_empty() {
        return;
    }
    // Keine finite Lesart der Verbform passt zu Person und Numerus des Subjekts.
    if verb
        .an
        .iter()
        .any(|a| finite(&a.tag).is_some_and(|f| f.person == person && f.number == numerus))
    {
        return;
    }
    // F4 (version 3): an infinitive group as a sentence equivalent. The infinitive closes its clause part behind one noun group that
    // can be its object: an elliptical sentence („Die Miete zahlen.“), a list item or one of several infinitive groups in a row.
    if object_reading && part_closes && k + 1 == w.len() {
        return;
    }
    // M3-D9c: Objekt im Vorfeld (als Akkusativ lesbar) und Pronomen im Nominativ direkt nach der Verbform oder nach einem Adverb,
    // das zu einer finiten Lesart passt: das Pronomen ist das Subjekt, kein Befund.
    if akk_lesbar && pronomen_after_verb_fits(w, k, verb) {
        return;
    }
    // K4: Kopulaverben und Verben mit zwei Nominativen sind ausgenommen.
    if infinitiv
        .iter()
        .any(|a| KOPULA_ZWEI_NOMINATIVE.contains(&&*a.lemma))
    {
        return;
    }
    // K4: Bei mehrdeutigem Subjektkasus darf die folgende Nominalphrase nicht selbst als Subjekt passen.
    if ambiguous && folgende_np_kann_subjekt(w, k, verb) {
        return;
    }
    // Im Teilsatz kein weiteres Verb, kein Modal- oder Hilfsverb und kein „zu“ vor oder nach der Verbform.
    // K4: Ein Wort mit Begleiterlesart (z. B. „ein“, „eine“, „meine“) zählt nicht als Verb, auch wenn die Oberflächenform
    // zusätzlich eine Verblesart hat; sonst würde jede Ergänzung mit Artikel den Befund sperren.
    let verbal = |x: &Wd| {
        let verb_form =
            x.has_tag(|t| t.starts_with("VER:") || t.starts_with("PA1") || t.starts_with("PA2"));
        let determinativ = x.has_tag(np::begleiter_or_possessiv);
        (verb_form && !determinativ) || x.text.eq_ignore_ascii_case("zu")
    };
    if w.get(..k).is_none_or(|vor| vor.iter().any(verbal))
        || w.get(k + 1..).is_none_or(|nach| nach.iter().any(verbal))
    {
        return;
    }
    let mut vorschlaege: Vec<String> = Vec::new();
    for a in &infinitiv {
        let ziel = format!(
            "VER:{}:{}:PRÄ{}",
            person as char,
            numerus,
            np::inf_suffix(&a.tag)
        );
        for f in np::forms(lex, &a.lemma, &ziel) {
            if !vorschlaege.contains(&f) {
                vorschlaege.push(f);
            }
        }
    }
    if vorschlaege.is_empty() || vorschlaege.iter().any(|f| f.as_str() == verb.text) {
        return;
    }
    vorschlaege.truncate(MAX_VORSCHLAEGE);
    let repl = vorschlaege
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    let mut evidence = vec![
        ev("subject", &subj_text),
        ev("verb", verb.text),
        ev("number", numerus),
        ev("person", &(person as char).to_string()),
        ev("expected", &vorschlaege[0]),
    ];
    if let Some(p) = &pronomen {
        evidence.push(ev("pronoun", p));
    }
    ctx.push(Finding {
        rule,
        start: verb.start,
        end: verb.end,
        insertion: NO_INSERTION,
        related: vec![(subj_start, subj_end)],
        repl,
        konfidenz: KONF_0003,
        evidence,
    });
}
