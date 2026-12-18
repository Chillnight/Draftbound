// W7.5 Phase 1b: Subjekt-Verb-Kongruenz auf dem Satzgerüst (Nachlauf nach allen Regeln und dem Löser-Gate).
// (1) Unterdrücken: Ein Befund einer Subjekt-Verb-Regel entfällt, wenn im Teilsatz, dessen Finitum der Befund trifft, mindestens eine
//     Lesart mit sicherem Finitum zu Person und Numerus des Subjekts passt. Jede entfallene Meldung gehört zu einer Unterdrückungsklasse
//     (Konstrukt, nie ein Wort); eine Klasse wird über UNTERDRUECKUNG_KLASSEN abgeschaltet.
// (2) Neue Meldungen: Schattenregel OG-DE-KONGRUENZ-0060 (im Produkt über ORTHOS_MODUS_AUS abgeschaltet): alle Lesarten widersprechen, das
//     Subjekt ist eindeutig und sicher, das Finitum klar finit. Das Gerüst wird nur für Sätze mit einem solchen Befund bzw. bei aktiver
//     Schattenregel gebildet; bei abgeschalteter Schattenregel und ohne Befund kostet der Nachlauf nichts.
use super::bau::Bauer;
use super::gruppen::menge_ausdruck;
use super::typen::*;
use crate::contract::{Certainty, Kind, Lexicon, RawFinding, Region, Segmentation};
use crate::rules::families::kasus::np;
use crate::rules::rule_index;
use crate::rules::sicht::SatzView;
#[cfg(feature = "schatten")]
use std::cell::RefCell;
use std::collections::BTreeMap;

pub const NEUE_REGEL: &str = "OG-DE-KONGRUENZ-0060";

/// Subjekt-Verb-Regeln, deren Befunde das Gerüst unterdrücken darf.
const SV_REGELN: [&str; 15] = [
    "DB-DE-AGREE-0001",
    "DB-DE-AGREE-0002",
    "DB-DE-AGREE-0003",
    "OG-DE-KONGRUENZ-0003",
    "OG-DE-KONGRUENZ-0021",
    "OG-DE-KONGRUENZ-0022",
    "OG-DE-KONGRUENZ-0023",
    "OG-DE-KONGRUENZ-0024",
    "OG-DE-KONGRUENZ-0025",
    "OG-DE-KONGRUENZ-0029",
    "OG-DE-KONGRUENZ-0033",
    "OG-DE-KONGRUENZ-0037",
    "OG-DE-KONGRUENZ-0038",
    "OG-DE-KONGRUENZ-0039",
    "OG-DE-KONGRUENZ-0040",
];

/// Unterdrückungsklassen (Bit = Klassennummer): 1 Subjekt und Verb passen eindeutig; 2 Koordination im Subjekt; 3 Mengenausdruck;
/// 4 Höflichkeitsform Sie; 5 anderes Subjekt als in der Regel angenommen; 6 Finitum-Homograph (Numerus nur durch Mehrdeutigkeit der Form);
/// 7 Subjektgruppe im Numerus mehrdeutig (Singular und Plural möglich, z. B. Nomen mit unbekanntem Genus): die Lesart passt nur durch die Mehrdeutigkeit.
/// Klasse 8: Platzhalter „es“ als Subjekt („Es kam viele Gäste“: das Verb kongruiert mit dem logischen Subjekt dahinter).
/// Klasse 9: Lesarten uneinig (eine konfliktfreie Lesart widerspricht): MERLIN „Muss du Helfen mir“, „Du hatte toll gemach“ sind echte Fehler.
/// Abgeschaltet sind 5 (Subjekt-Objekt-Verwechslung: „Unsere Nachbarn feiert ein Fest“ ist ein echter Fehler), 7, 8 und 9.
/// Klasse 7 ist abgeschaltet: die Fixtures ALG-027 bis ALG-029 („Die Bogner schläft“) sind echte Fehler.
pub const UNTERDRUECKUNG_KLASSEN: u16 = 0b0101_1110;

/// Record of a finding that the scaffold suppressed. Only the diagnostic export `unterdrueckt_protokoll` (feature `schatten`) reads it, so the
/// record, its collector and its writer exist only with that feature; the product build keeps no unused diagnostic state.
#[cfg(feature = "schatten")]
#[derive(Clone, Debug)]
pub struct Unterdrueckt {
    pub regel: u16,
    pub start: u32,
    pub end: u32,
    pub class: u8,
    /// Die Klasse ist eingeschaltet (der Befund wurde wirklich gestrichen); sonst nur Protokoll der Klasse, die zutrifft.
    pub aktiv: bool,
}

thread_local! {
    /// Schalter des Satzgerüsts (set_satz_schalter). Standard aus: Der Nachlauf läuft dann nicht, das Produkt verhält sich bitgleich wie ohne W7.5
    /// (keine Regel liest das Gerüst, die P1b-Unterdrückung und die Schattenregel sind im Produktpfad aus). Mit Schalter an gilt P1b wie gemessen.
    static SCHALTER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// Nur für Messläufe (Tests): sammelt alle unterdrückten Befunde mit Klasse.
    #[cfg(feature = "schatten")]
    pub static PROTOKOLL: RefCell<Option<Vec<Unterdrueckt>>> = const { RefCell::new(None) };
}

fn sv_indices() -> &'static [u16] {
    static IDX: std::sync::OnceLock<Vec<u16>> = std::sync::OnceLock::new();
    IDX.get_or_init(|| SV_REGELN.iter().filter_map(|id| rule_index(id)).collect())
}

fn satz_build<'t>(
    text: &'t str,
    seg: &Segmentation,
    si: usize,
    part_idx: &[usize],
    lex: &dyn Lexicon,
    region: Region,
) -> Option<(SatzView<'t>, SatzKontext)> {
    let satz = seg.sentences.get(si)?;
    let stuck = text.get(satz.start as usize..satz.end as usize)?;
    let wortzahl: usize = part_idx.iter().map(|&ci| seg.clauses[ci].words.len()).sum();
    if wortzahl == 0 || wortzahl > MAX_WOERTER || stuck.encode_utf16().count() > MAX_UTF16 {
        return None;
    }
    let sicht = SatzView::build(text, seg, part_idx, lex, region)?;
    let sk = {
        let _store = np::satz_speicher_beginnen();
        Bauer::neu(&sicht).build(si as u32, satz.terminal)
    };
    if sk.boundaries.abort_satz.is_some() {
        return None;
    }
    Some((sicht, sk))
}

fn satz_from(seg: &Segmentation, start: u32) -> Option<usize> {
    seg.sentences
        .iter()
        .position(|s| s.start <= start && start < s.end.max(s.start + 1))
}

/// (Klasse, eingeschaltet) der Unterdrückung oder None, wenn das Gerüst den Befund nicht trägt.
fn unterdruecken(f: &RawFinding, sicht: &SatzView, sk: &SatzKontext) -> Option<(u8, bool)> {
    let t = sk.teilsaetze.iter().find(|t| {
        !t.lesarten.is_empty()
            && t.finit.is_some_and(|fi| {
                sicht
                    .worte
                    .get(fi as usize)
                    .is_some_and(|w| f.start < w.end && w.start < f.end)
            })
    })?;
    let kg = sk
        .kongruenz
        .iter()
        .filter(|k| k.teilsatz == t.id && k.result == Passung::Fits)
        .find(|k| {
            t.lesarten
                .get(k.lesart as usize)
                .is_some_and(|l| l.reason & 8 != 0 && l.konflikte == 0)
        })?;
    let g = sk.gruppen.get(kg.subjekt as usize)?;
    let head = sicht.worte.get(g.head as usize)?;
    // Klasse 9: Das Gerüst ist uneinig. Neben der passenden Lesart gibt es eine konfliktfreie, in der Subjekt und Verb nicht übereinstimmen
    // („Muss du Helfen mir“: „Helfen“ als Subjekt passt, „du“ als Subjekt nicht). Dann bleibt der Befund der Regel stehen.
    let uneinig = sk.kongruenz.iter().any(|k| {
        k.teilsatz == t.id
            && k.result != Passung::Fits
            && t.lesarten
                .get(k.lesart as usize)
                .is_some_and(|l| l.konflikte == 0)
    });
    let klasse = if uneinig {
        9
    } else if head.text == "es" || head.text == "Es" {
        8
    } else if g.koordiniert {
        2
    } else if menge_ausdruck(&sicht.worte, g.head as usize, g.bis as usize) {
        3
    } else if head.text == "Sie" {
        4
    } else if !f.related.is_empty()
        && !f.related.iter().any(|&(s, e)| {
            sicht
                .worte
                .get(g.von as usize)
                .zip(sicht.worte.get(g.bis as usize - 1))
                .is_some_and(|(a, b)| s < b.end && a.start < e)
        })
    {
        5
    } else if g.numerus == (maske::SG | maske::PL) {
        7
    } else if t.finit.is_some_and(|fi| {
        let n = np::verb_numerus(&sicht.worte[fi as usize]);
        n.iter().any(|&(_, pl)| pl) && n.iter().any(|&(_, pl)| !pl)
    }) {
        6
    } else {
        1
    };
    Some((klasse, UNTERDRUECKUNG_KLASSEN & (1 << klasse) != 0))
}

/// Neue Meldung der Schattenregel für einen Teilsatz oder None.
fn new_report(
    regel: u16,
    text: &str,
    t: &Teilsatz,
    sicht: &SatzView,
    sk: &SatzKontext,
) -> Option<RawFinding> {
    if !matches!(t.kind, PartKind::Haupt | PartKind::Neben)
        || t.rede
        || t.abort.is_some()
        || t.lesarten.is_empty()
        || t.parents.is_some_and(|(_, f)| f == FieldName::Vor)
    {
        return None;
    }
    if t.heuristic & (1 | 2 | 4 | 8 | 32 | 64 | 128) != 0 {
        return None;
    }
    let fi = t.finit? as usize;
    // Lesarten mit Kasuskonflikt sind Fehlerlesarten und zählen nicht; alle übrigen müssen widersprechen.
    let without_conflict: Vec<usize> = (0..t.lesarten.len())
        .filter(|&i| t.lesarten[i].konflikte == 0)
        .collect();
    let es: Vec<&Kongruenz> = sk
        .kongruenz
        .iter()
        .filter(|k| k.teilsatz == t.id && without_conflict.contains(&(k.lesart as usize)))
        .collect();
    if without_conflict.is_empty()
        || es.len() != without_conflict.len()
        || !es.iter().all(|k| k.result == Passung::FitsNot)
    {
        return None;
    }
    // Alle Lesarten teilen dasselbe, sichere Subjekt; das Finitum ist klar finit.
    let sg = es[0].subjekt;
    if es.iter().any(|k| k.subjekt != sg)
        || without_conflict
            .iter()
            .any(|&i| t.lesarten[i].reason & 128 == 0 || t.lesarten[i].reason & 4 != 0)
    {
        return None;
    }
    let g = sk.gruppen.get(sg as usize)?;
    let kopf = sicht.worte.get(g.head as usize)?;
    if g.art != GroupsKind::Np
        || g.koordiniert
        || g.certainty != Certainty::Certain
        || g.kasus & maske::NOM == 0
    {
        return None;
    }
    if menge_ausdruck(&sicht.worte, g.head as usize, g.bis as usize)
        || matches!(kopf.text, "Sie" | "es" | "Es")
    {
        return None;
    }
    // Alle Gruppen des Teilsatzes müssen sicher sein: eine unbekannte Gruppe („Mirel“, „der Hauptkommissar“) kann das wahre Subjekt sein.
    if sk
        .gruppen
        .iter()
        .any(|x| x.teilsatz == t.id && x.certainty != Certainty::Certain)
    {
        return None;
    }
    let v = sicht.worte.get(fi)?;
    // Verb ohne Lesart der 3. Person (Imperativ „bring“, 1. Person mit ausgelassenem „ich“, 2. Person): nur mit einem Personalpronomen als Subjekt.
    let pronomen = matches!(
        kopf.lower().as_ref(),
        "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
    );
    let vn = np::verb_numerus(v);
    if !pronomen
        && (!vn.iter().any(|&(p, _)| p == 3) || vn.iter().any(|&(p, pl)| !pl && (p == 1 || p == 2)))
    {
        // Formen mit Lesart 1./2. Person Singular („bringe“, „beherrsche“, „musst“) deuten auf ein ausgelassenes „ich“/„du“.
        return None;
    }
    let s0 = sicht.worte.get(g.von as usize)?;
    let s1 = sicht.worte.get(g.bis as usize - 1)?;
    Some(RawFinding {
        rule: regel,
        start: v.start,
        end: v.end,
        insertion: u32::MAX,
        related: vec![(s0.start, s1.end)],
        replacements: Vec::new(),
        kind: Kind::Hint,
        certainty: Certainty::Likely,
        evidence: vec![
            (
                "verb".into(),
                text.get(v.start as usize..v.end as usize)
                    .unwrap_or("")
                    .to_string(),
            ),
            (
                "subject".into(),
                text.get(s0.start as usize..s1.end as usize)
                    .unwrap_or("")
                    .to_string(),
            ),
        ],
    })
}

/// Schalter des Satzgerüsts setzen (lib.rs: set_satz_schalter und init).
pub(crate) fn schalter_setzen(an: bool) {
    SCHALTER.with(|s| s.set(an));
}

pub(crate) fn nachlauf(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    new_rule_aktiv: bool,
    findings: &mut Vec<RawFinding>,
) {
    if !SCHALTER.with(|s| s.get()) {
        return;
    }
    let sv = sv_indices();
    let neue = rule_index(NEUE_REGEL);
    let with_sv = findings.iter().any(|f| sv.contains(&f.rule));
    if !with_sv && !(new_rule_aktiv && neue.is_some()) {
        return;
    }
    let mut je_satz: Vec<Vec<usize>> = vec![Vec::new(); seg.sentences.len()];
    for (ci, c) in seg.clauses.iter().enumerate() {
        if let Some(l) = je_satz.get_mut(c.sentence as usize) {
            l.push(ci);
        }
    }
    // Sätze mit Befunden der Subjekt-Verb-Regeln (Index → Befundindizes).
    let mut after_satz: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, f) in findings.iter().enumerate() {
        if sv.contains(&f.rule) {
            if let Some(si) = satz_from(seg, f.start) {
                after_satz.entry(si).or_default().push(i);
            }
        }
    }
    let mut away: Vec<bool> = vec![false; findings.len()];
    let mut neu: Vec<RawFinding> = Vec::new();
    let sichten: Vec<usize> = if new_rule_aktiv && neue.is_some() {
        (0..seg.sentences.len()).collect()
    } else {
        after_satz.keys().copied().collect()
    };
    for si in sichten {
        let Some((sicht, sk)) = satz_build(text, seg, si, &je_satz[si], lex, region) else {
            continue;
        };
        if let Some(liste) = after_satz.get(&si) {
            for &i in liste {
                if let Some((_class, aktiv)) = unterdruecken(&findings[i], &sicht, &sk) {
                    away[i] = aktiv;
                    #[cfg(feature = "schatten")]
                    let f = &findings[i];
                    #[cfg(feature = "schatten")]
                    PROTOKOLL.with(|p| {
                        if let Some(v) = p.borrow_mut().as_mut() {
                            v.push(Unterdrueckt {
                                regel: f.rule,
                                start: f.start,
                                end: f.end,
                                class: _class,
                                aktiv,
                            });
                        }
                    });
                }
            }
        }
        if let (true, Some(regel)) = (new_rule_aktiv, neue) {
            for t in &sk.teilsaetze {
                if let Some(m) = new_report(regel, text, t, &sicht, &sk) {
                    // Kein zweiter Befund an derselben Stelle: bestehende, nicht unterdrückte Befunde der Subjekt-Verb-Regeln haben Vorrang.
                    let attested = findings.iter().enumerate().any(|(i, f)| {
                        !away.get(i).copied().unwrap_or(false)
                            && sv.contains(&f.rule)
                            && f.start < m.end
                            && m.start < f.end
                    });
                    if !attested {
                        neu.push(m);
                    }
                }
            }
        }
    }
    if away.iter().any(|&b| b) {
        let mut i = 0;
        findings.retain(|_| {
            let behalten = !away[i];
            i += 1;
            behalten
        });
    }
    findings.extend(neu);
}
