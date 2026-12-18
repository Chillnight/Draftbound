// W7-GrammatikEngine B-G2a: Regel OG-DE-KASUS-0018 (RK-G2-020, -021, -022): Präpositionalobjekt mit festem Kasus, vorbehaltlich C0.
// Auslöser: ein finites Verb (ohne Trennung; ein reflexives „sich“ darf dazwischenstehen), ein Nomen oder ein Adjektiv (auch ein
// prädikatives Partizip II) mit einem Eintrag der Präpositionalobjekt-Liste (praepobj_daten.rs, generiert aus
// data/praepositionalobjekte.tsv) und direkt danach die Präposition, dann eine Nominalphrase.
// Meldung nur, wenn alle Bedingungen gelten:
//  1. Der Eintrag ist „sicher“ und verlangt genau einen Kasus (Akkusativ oder Dativ); Genitiv-Einträge melden nichts.
//  2. Die Präposition steht nicht in den festen Listen von KASUS-0003 (dort gilt die Rektion der Präposition selbst).
//  3. Keine Lesart der Phrase trägt den verlangten Kasus.
//  4. Keine Lage-Lesart (version 5, angabe.rs): after a two-way preposition a group that is dative in every reading the
//     preposition allows is a possible location adverbial and is never reported, neither as an error nor as a hint, whatever
//     its head noun is („Sie wartete auf der Terrasse.“). The price is a detection gap: „Ich denke an der Mutter.“ is silent,
//     because only meaning tells object from location.
//  4a. In the remaining branches (dative frame with an accusative group) no local or temporal reading: the head is not a place
//     or time noun (ORT_ZEIT) and the group is no time adverbial (np::time_adverbial).
//  5. Der Konsistenzlöser (G26) wird mit der Zusatzbedingung BedArt::PraepObjekt auf dem Kopf der Phrase unerfüllbar, und die
//     Bedingung steht im Kern. Sonst entsteht keine Meldung.
// Befundart E (Konfidenz 900) nur für sichere Einträge; beruht der Befund nur auf FH-Zeilen, E? (Konfidenz 850, W7.5 P0). Epoche 1901: keine Meldung (historische Rektion, G11).
use super::angabe;
use super::listen;
use super::np::{self, Kasus};
use super::praepobj_daten::EINTRAEGE;
use super::praepobj_herkunft::FH_EINTRAEGE;
use crate::contract::{EditSafety, Kind, Replacement};
use crate::konsistenz::{self, BedKind, Condition, Ergebnis, Wort};
use crate::rules::konsistenz_schicht::{self, AttestedValenz};
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_KASUS_0018: &str = "OG-DE-KASUS-0018";

/// Konfidenz eines Befundes aus Einträgen mit eigener Belegung (Befundart E).
pub(super) const KONFIDENZ_E: u16 = 900;
/// Konfidenz eines Befundes, der nur auf FH-Zeilen (Fachurteil Haiku) beruht: wahrscheinlich (E?), bis Opus prüft (W7.5 P0).
pub(super) const KONFIDENZ_FH: u16 = 850;
/// Kasusbits (akk 1, dat 2, gen 4), die für Lemma, Wortart und Präposition nur durch FH-Zeilen belegt sind (praepobj_herkunft.rs).
pub(super) fn fh_mask(lemma: &str, ty: Typ, praep: &str) -> u8 {
    let lo =
        FH_EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) == std::cmp::Ordering::Greater);
    let hi =
        FH_EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) != std::cmp::Ordering::Less);
    FH_EINTRAEGE
        .get(lo..hi)
        .unwrap_or(&[])
        .iter()
        .filter(|e| e.ty == ty && e.praep == praep)
        .fold(0, |m, e| m | e.fh)
}

/// Konfidenz des Hinweises aus FH-Zeilen, die die Vollprüfung als unsicher eingestuft hat (Belegstatus „hinweis“).
pub(super) const KONFIDENZ_UNSICHER_HINWEIS: u16 = 800;

/// Kasusbits, deren FH-Zeilen die FH-Vollprüfung als unsicher eingestuft hat: Befunde darauf sind nur Hinweise (Kind::Hint), keine Fehler.
pub(super) fn fh_hint_mask(lemma: &str, typ: Typ, praep: &str) -> u8 {
    let lo =
        FH_EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) == std::cmp::Ordering::Greater);
    let hi =
        FH_EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) != std::cmp::Ordering::Less);
    FH_EINTRAEGE
        .get(lo..hi)
        .unwrap_or(&[])
        .iter()
        .filter(|e| e.ty == typ && e.praep == praep)
        .fold(0, |m, e| m | e.hinweis)
}

/// Wortart eines Listeneintrags.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Typ {
    Verb,
    Nomen,
    Adjektiv,
}

/// Eintrag der Präpositionalobjekt-Liste: Lemma (Kleinschreibung), Wortart, Präposition, Kasusmaske (akk 1, dat 2, gen 4),
/// Belegstatus „sicher“.
#[derive(Debug)]
pub struct PraepObjEntry {
    pub lemma: &'static str,
    pub typ: Typ,
    pub praep: &'static str,
    pub kasus: u8,
    pub sicher: bool,
}

/// Ort- und Zeitnomen (Kleinschreibung): eine Präpositionalphrase mit diesem Kopf kann eine lokale oder temporale Angabe sein.
/// Die Liste ist bewusst eng und dient der Präzision. Since version 5 it no longer decides the location reading (dative after
/// a two-way preposition, angabe.rs); it still blocks findings on direction and time groups („Er litt unter die Brücke.“).
pub(super) const ORT_ZEIT: &[&str] = &[
    "abend",
    "acker",
    "alpen",
    "anfang",
    "augenblick",
    "bahn",
    "bahnhof",
    "bahnsteig",
    "bank",
    "bar",
    "bett",
    "boden",
    "brücke",
    "burg",
    "büro",
    "café",
    "dach",
    "dämmerung",
    "dorf",
    "ecke",
    "ende",
    "feld",
    "fenster",
    "fluss",
    "flughafen",
    "flur",
    "frist",
    "freitag",
    "frühjahr",
    "frühling",
    "garten",
    "gasse",
    "gebäude",
    "geschäft",
    "gericht",
    "gleis",
    "halle",
    "hafen",
    "hang",
    "haus",
    "herbst",
    "himmel",
    "hof",
    "hotel",
    "hügel",
    "insel",
    "keller",
    "kino",
    "kirche",
    "küche",
    "land",
    "laden",
    "markt",
    "meer",
    "mittag",
    "mittwoch",
    "monat",
    "montag",
    "morgen",
    "museum",
    "nacht",
    "nachmittag",
    "ort",
    "park",
    "pause",
    "platz",
    "raum",
    "restaurant",
    "rand",
    "saal",
    "samstag",
    "schiff",
    "schule",
    "see",
    "sofa",
    "sommer",
    "sonntag",
    "stadt",
    "station",
    "stein",
    "strand",
    "straße",
    "strasse",
    "stube",
    "stuhl",
    "stunde",
    "tag",
    "tal",
    "theater",
    "tisch",
    "tor",
    "tür",
    "turm",
    "ufer",
    "universität",
    "wald",
    "wand",
    "wagen",
    "weg",
    "weihnachten",
    "wiese",
    "winter",
    "woche",
    "wochenende",
    "wohnung",
    "zeit",
    "zeitpunkt",
    "zimmer",
    "zug",
    "bus",
    "auto",
    "moment",
    "minute",
    "jahr",
    "jahrzehnt",
    "jahrhundert",
    "kneipe",
    "lager",
    "mauer",
    "schloss",
    "treppe",
    "werkstatt",
    "fabrik",
    "gang",
    "höhle",
    "hütte",
    "graben",
    "kai",
    "pier",
    "felsen",
    "sessel",
    "zukunft",
    "vergangenheit",
    "gegenwart",
    "kindheit",
    "jugend",
    "dienstag",
    "donnerstag",
    "ostern",
    "zeitraum",
];

/// Verben mit räumlicher Lage, Bewegung oder Erscheinung: steht eines im Teilsatz, ist eine Dativphrase mit Präposition meist eine
/// Ortsangabe. Nomen als Kopf scheiden dann aus (Romanprüfung: „Stolz ruhte auf dem Gesicht“, „Blicke ruhten auf dem Gesicht“).
pub(super) const LOKAL_VERBEN: &[&str] = &[
    "liegen",
    "stehen",
    "sitzen",
    "ruhen",
    "fallen",
    "wachsen",
    "fließen",
    "hängen",
    "scheinen",
    "glänzen",
    "leuchten",
    "blicken",
    "schauen",
    "treten",
    "ziehen",
    "rollen",
    "rauschen",
    "schwingen",
    "steigen",
    "gehen",
    "kommen",
    "laufen",
    "fahren",
    "wohnen",
    "bleiben",
    "wandern",
    "reiten",
    "fliegen",
    "spielen",
    "stecken",
    "schweben",
    "sinken",
    "stürzen",
    "rücken",
    "schreiten",
    "stieben",
    "auftreten",
    "aufwachsen",
    "liegen",
];

/// Der Teilsatz enthält ein finites Verb mit Lage-, Bewegungs- oder Erscheinungssinn.
pub(super) fn local_verb_im_teilsatz(ws: &[Wd]) -> bool {
    ws.iter().any(|w| {
        w.an.iter()
            .any(|a| tags::finite(&a.tag).is_some() && LOKAL_VERBEN.contains(&&*a.lemma))
    })
}

/// Die Präposition hat einen festen Kasus in den Listen von KASUS-0003 (dort gilt die Rektion der Präposition selbst).
fn fester_kasus(praep: &str) -> bool {
    has(listen::PRAEP_DATIV, praep)
        || has(listen::PRAEP_AKKUSATIV, praep)
        || has(listen::PRAEP_GENITIV, praep)
}

/// Vergleich eines Lemmas (beliebige Schreibung) mit einem Listenlemma (Kleinschreibung), ohne Speicherzuteilung. Die Ordnung
/// entspricht der Bytefolge der Kleinschreibung (Zeichen für Zeichen, Code-Punkt-Ordnung = UTF-8-Ordnung).
fn cmp_klein(raw: &str, klein: &str) -> std::cmp::Ordering {
    let mut a = raw.chars().flat_map(char::to_lowercase);
    let mut b = klein.chars();
    loop {
        match (a.next(), b.next()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, Some(_)) => return std::cmp::Ordering::Less,
            (Some(_), None) => return std::cmp::Ordering::Greater,
            (Some(x), Some(y)) if x != y => return x.cmp(&y),
            _ => {}
        }
    }
}

/// Einträge zu einem Lemma (beliebige Schreibung); EINTRAEGE ist nach Lemma in Kleinschreibung sortiert (Binärsuche).
pub(super) fn entries_zu(lemma: &str) -> &'static [PraepObjEntry] {
    let lo =
        EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) == std::cmp::Ordering::Greater);
    let hi = EINTRAEGE.partition_point(|e| cmp_klein(lemma, e.lemma) != std::cmp::Ordering::Less);
    EINTRAEGE.get(lo..hi).unwrap_or(&[])
}

/// Kasusbit eines Lesartkasus (Nominativ hat keine Rektionsbit).
fn bit(k: Kasus) -> u8 {
    match k {
        Kasus::Akk => 1,
        Kasus::Dat => 2,
        Kasus::Gen => 4,
        Kasus::Nom => 0,
    }
}

/// Konsistenzlöser mit der Zusatzbedingung PraepObjekt auf dem Kopf (Index `kopf` im Teilsatz): true, wenn die Bedingung im
/// Kern einer Unerfüllbarkeit steht (G26). Erfüllbar oder unentschieden: false.
fn loeser_bestaetigt(ws: &[Wd], head: usize, kasus: konsistenz::Kasus) -> bool {
    let names = konsistenz_schicht::names_teilsatz(ws);
    let woerter: Vec<Wort> = ws
        .iter()
        .enumerate()
        .map(|(i, w)| {
            konsistenz_schicht::word_teilsatz_i(w, names.get(i).copied().unwrap_or(false))
        })
        .collect();
    let (mut conditions, required) = konsistenz::struktur::build(&woerter, &AttestedValenz);
    conditions.push(Condition {
        kind: BedKind::PraepObjekt,
        a: head,
        b: head,
        kasus: Some(kasus),
    });
    match konsistenz::loeser::check(&woerter, &conditions, &required, konsistenz::BUDGET) {
        Ergebnis::Unerfuellbar { kern, .. } => kern
            .iter()
            .any(|b| b.kind == BedKind::PraepObjekt && b.a == head),
        _ => false,
    }
}

/// Ein Analysat des Wortes hat ein Lemma mit Eintrag für diese Präposition (Kleinschreibung nur bei Großbuchstaben kopiert).
/// Ohne Treffer keine weitere Arbeit; so kostet eine Präposition nach einem Wort ohne Eintrag nur Suchen ohne Zuteilung.
fn has_entry(g: &Wd, pk: &str) -> bool {
    g.an.iter().any(|a| {
        let typ = if np::is_nomen(&a.tag) {
            Typ::Nomen
        } else if a.tag.starts_with("ADJ:") || a.tag.starts_with("PA2") {
            Typ::Adjektiv
        } else if tags::finite(&a.tag).is_some() {
            Typ::Verb
        } else {
            return false;
        };
        let lemma = if a.tag.starts_with("PA2") {
            g.lower()
        } else {
            std::borrow::Cow::Borrowed(&*a.lemma)
        };
        entries_zu(&lemma)
            .iter()
            .any(|e| e.typ == typ && e.praep == pk)
    })
}

/// Kopfkandidaten (Lemma in Kleinschreibung, Wortart) des Wortes an Index `k`: finites Verb ohne Trennung, Nomen, Adjektiv und
/// prädikatives Partizip II (dessen Oberflächenform als Adjektivlemma gilt, „interessiert“).
fn candidates(ws: &[Wd], k: usize) -> Vec<(String, Typ)> {
    let Some(g) = ws.get(k) else {
        return Vec::new();
    };
    let mut out: Vec<(String, Typ)> = Vec::new();
    if listen::finit_word(ws, k) {
        for a in g.an.iter().filter(|a| tags::finite(&a.tag).is_some()) {
            out.push((a.lemma.to_lowercase(), Typ::Verb));
        }
    }
    for a in g.an.iter() {
        if np::is_nomen(&a.tag) {
            out.push((a.lemma.to_lowercase(), Typ::Nomen));
        } else if a.tag.starts_with("ADJ:") {
            out.push((a.lemma.to_lowercase(), Typ::Adjektiv));
        } else if a.tag.starts_with("PA2") {
            out.push((g.lower().into_owned(), Typ::Adjektiv));
        }
    }
    out.sort();
    out.dedup();
    out
}

/// Familienregel OG-DE-KASUS-0018 für einen Teilsatz (Aufruf aus kasus::check, nur Nicht-Rede-Teilsätze).
pub fn pruefe(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len() {
        // Billiger Vorfilter (Laufzeit): direkt nach dem Kopf steht eine Präposition oder „sich“ mit Präposition danach.
        let Some(p1) = ws.get(k + 1) else { break };
        let pi = if p1.tb() & TB_PRP != 0 {
            k + 1
        } else if p1.text.eq_ignore_ascii_case("sich")
            && ws.get(k + 2).is_some_and(|p2| p2.tb() & TB_PRP != 0)
        {
            k + 2
        } else {
            continue;
        };
        let Some(g) = ws.get(k) else { break };
        if !super::sicher(g) {
            continue;
        }
        // Nach „sich“ nur bei finitem Verb (reflexives Verb mit Präpositionalobjekt).
        if pi == k + 2 && !listen::finit_word(ws, k) {
            continue;
        }
        let Some(p) = ws.get(pi) else { break };
        if !super::sicher(p) {
            continue;
        }
        let pk = p.lower();
        if fester_kasus(&pk) {
            continue;
        }
        // Schneller Vorfilter ohne Speicherzuteilung: gibt es für ein Lemma des Kopfes überhaupt einen Eintrag mit dieser Präposition?
        if !has_entry(g, &pk) {
            continue;
        }
        let kand = candidates(ws, k);
        if kand.is_empty() {
            continue;
        }
        check_pp(ctx, ws, pi, &kand, Away::Anschluss, usize::MAX);
    }
    check_klammer(ctx, ws);
}

/// Wie die Präpositionalgruppe zum Kopf liegt (RK24-P16).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Away {
    /// Kopf direkt vor der Präposition (bisheriger Weg).
    Anschluss,
    /// Trennbares Verb oder Infinitiv/Partizip am Ende des Teilsatzes (Klammerschluss): voller Befund.
    Klammer,
}

/// RK24-P16: das einzige lexikalische Verb des Teilsatzes als Kopf einer Präpositionalgruppe, die nicht unmittelbar nach dem Verb steht
/// („nehme an die Besprechung nicht teil“, „durfte an das Turnier nicht teilnehmen“). A finite simple verb further left with
/// other words in between („dachte nachts an dem Untergang“) only ever produced the location hint; that reading is silent
/// since version 5, so the path is gone.
fn check_klammer(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 4 || !ws.iter().any(|w| w.tb() & TB_PRP != 0) {
        return;
    }
    let Some((total, simple)) = super::p18a_praep::only_verb(ws) else {
        return;
    };
    let Some(vi) = ws.iter().position(|w| {
        w.an.iter()
            .any(|a| a.tag.starts_with("VER:") && a.lemma.to_lowercase() == simple)
    }) else {
        return;
    };
    // Die Infinitivform ist zugleich finit (Plural): steht ein finites Hilfs- oder Modalverb im Teilsatz, ist sie Infinitiv (Klammerschluss).
    let hilfs = ws.iter().enumerate().any(|(i, w)| {
        i != vi
            && w.an.iter().any(|a| {
                tags::finite(&a.tag).is_some()
                    && matches!(
                        &*a.lemma,
                        "haben"
                            | "sein"
                            | "werden"
                            | "können"
                            | "müssen"
                            | "sollen"
                            | "wollen"
                            | "dürfen"
                            | "mögen"
                            | "möchten"
                    )
            })
    });
    let trennbar = total != simple;
    // Klammerschluss nur bei trennbarem Verb oder echtem Infinitiv (mit finitem Hilfs- oder Modalverb); Partizipien (Zustandspassiv, „verwandelt in ihrer Form“) bleiben aus.
    let infinitiv = hilfs && ws[vi].an.iter().any(|a| a.tag.starts_with("VER:INF"));
    if !trennbar && !infinitiv {
        return;
    }
    let kand: Vec<(String, Typ)> = if trennbar {
        vec![(total.clone(), Typ::Verb)]
    } else {
        vec![(simple.clone(), Typ::Verb)]
    };
    for pi in 1..ws.len().saturating_sub(1) {
        let Some(p) = ws.get(pi) else { break };
        if pi == vi || p.tb() & TB_PRP == 0 || !super::sicher(p) || p.first_upper() {
            continue;
        }
        if !super::p18a_praep::vorgaenger_ok(ws, pi) {
            continue;
        }
        let pk = p.lower();
        if fester_kasus(&pk)
            || !kand
                .iter()
                .any(|(l, t)| entries_zu(l).iter().any(|e| e.typ == *t && e.praep == &*pk))
        {
            continue;
        }
        check_pp(ctx, ws, pi, &kand, Away::Klammer, vi);
    }
}

/// Prüfung einer Präpositionalgruppe (Präposition am Index `pi`) gegen die Einträge der Kopfkandidaten `kand`.
fn check_pp(ctx: &mut Ctx, ws: &[Wd], pi: usize, kand: &[(String, Typ)], weg: Away, vi: usize) {
    let Some(p) = ws.get(pi) else { return };
    let pk = p.lower();
    // Konjunktionslesart der Präposition: keine Präpositionalphrase.
    if p.an.iter().any(|a| a.tag.starts_with("KON")) {
        return;
    }
    let j = pi + 1;
    let Some(obj) = np::np_at(ws, j).or_else(|| np::np_without_begleiter(ws, j)) else {
        return;
    };
    if obj.start != j {
        return;
    }
    let kopf = obj.end - 1;
    let Some(erstes) = ws.get(obj.start) else {
        return;
    };
    let Some(last) = ws.get(kopf) else { return };
    let ls = np::lesarten(ws, &obj);
    if ls.is_empty() {
        return;
    }
    // Ausschlüsse (konservativ, wie KASUS-0003): Pronomen mit Begleiterlesart, Pronomen vor Adjektiv oder Nomen,
    // Genitivkette, folgendes Verb im Teilsatz, Ort- und Zeitkopf, Zeitangabe.
    if obj.pron
        && ws
            .get(obj.start)
            .is_some_and(|w| w.an.iter().any(|a| np::is_det(&a.tag)))
    {
        return;
    }
    if obj.pron
        && ws.get(obj.end).is_some_and(|n| {
            n.an.iter()
                .any(|a| np::is_adj(&a.tag) || np::is_nomen(&a.tag))
        })
    {
        return;
    }
    if ws
        .get(obj.end)
        .is_some_and(|n| n.an.iter().any(|a| np::is_nomen(&a.tag)))
    {
        return;
    }
    // Beim Klammerschluss steht das Kopfverb selbst hinter der Gruppe; jedes andere Verb danach bleibt ein Ausschluss.
    let partikel_i = super::p18a_praep::partikel_am_end(ws).map(|_| ws.len() - 1);
    let verb_afterwards = ws.get(obj.end..).is_some_and(|rest| {
        rest.iter().enumerate().any(|(d, w)| {
            w.an.iter().any(|a| a.tag.starts_with("VER:"))
                && !(weg == Away::Klammer && (obj.end + d == vi || Some(obj.end + d) == partikel_i))
        })
    });
    if verb_afterwards {
        return;
    }
    // Location reading: silent in every frame and position, decided in one place and before any noun list.
    if angabe::is_lage(&pk, &angabe::governed_cases(&pk, &ls)) {
        return;
    }
    // RK24-P16: Ein Nomen direkt vor „vor“ (Angst vor, Respekt vor) trägt die Gruppe als Attribut; eine reine Akkusativphrase ist dort die Richtungsform und falsch.
    let place_head = ORT_ZEIT.contains(&last.lower().as_ref());
    let nomen_before = weg == Away::Anschluss
        && pk == "vor"
        && !kand.is_empty()
        && kand.iter().all(|(_, t)| *t == Typ::Nomen);
    if (place_head && !nomen_before) || np::time_adverbial(ws, &obj) {
        return;
    }
    for (lemma, typ) in kand {
        // Lageverb als Kopf (schauen, ruhen …) oder Nomen im Teilsatz mit Lageverb: keine Dativphrase als Präpositionalobjekt.
        if (*typ == Typ::Verb && LOKAL_VERBEN.contains(&lemma.as_str()))
            || (*typ == Typ::Nomen && local_verb_im_teilsatz(ws))
        {
            continue;
        }
        for e in entries_zu(lemma)
            .iter()
            .filter(|e| e.typ == *typ && e.praep == &*pk)
        {
            if !e.sicher || e.kasus & 4 != 0 {
                continue;
            }
            let (target, target_consistency, target_text, structure_name) =
                match (e.kasus & 1 != 0, e.kasus & 2 != 0) {
                    (true, false) => (Kasus::Akk, konsistenz::Kasus::Akk, "AKK", "praepobjekt-akk"),
                    (false, true) => (Kasus::Dat, konsistenz::Kasus::Dat, "DAT", "praepobjekt-dat"),
                    _ => continue,
                };
            // Eine Lesart trägt den verlangten Kasus: keine Meldung.
            if ls.iter().any(|l| bit(l.kasus) & bit(target) != 0) {
                continue;
            }
            if place_head && !(target == Kasus::Dat && ls.iter().any(|l| l.kasus == Kasus::Akk)) {
                continue;
            }
            if !loeser_bestaetigt(ws, kopf, target_consistency) {
                continue;
            }
            let phrase = ctx
                .text
                .get(erstes.start as usize..last.end as usize)
                .unwrap_or("")
                .to_string();
            let mut replacement =
                np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, target_text);
            if replacement.is_empty() && obj.pron && obj.end == obj.start + 1 {
                replacement.extend(
                    super::sicher::pronomen_replacement(erstes.text, target == Kasus::Dat)
                        .iter()
                        .map(|f| f.to_string()),
                );
            }
            let erster = replacement.first().cloned().unwrap_or_default();
            let certainty = if obj.end - obj.start > 1 {
                EditSafety::MultiToken
            } else {
                EditSafety::SingleToken
            };
            let repl: Vec<Replacement> = replacement
                .into_iter()
                .take(4)
                .map(|value| Replacement {
                    value,
                    safety: certainty,
                })
                .collect();
            let kind = match typ {
                Typ::Verb => "verb",
                Typ::Nomen => "noun",
                Typ::Adjektiv => "adjective",
            };
            let Some(regel) = rule_index(ID_KASUS_0018) else {
                return;
            };
            let finding = Finding {
                rule: regel,
                start: erstes.start,
                end: last.end,
                insertion: NO_INSERTION,
                related: vec![(p.start, p.end)],
                repl,
                konfidenz: if fh_mask(lemma, *typ, &pk) & (if target == Kasus::Akk { 1 } else { 2 })
                    != 0
                {
                    KONFIDENZ_FH
                } else {
                    KONFIDENZ_E
                },
                evidence: vec![
                    ev(kind, lemma),
                    ev("conjunction", p.text),
                    ev("anchor", &phrase),
                    ev("expected", &erster),
                    ev("structure", structure_name),
                ],
            };
            let uncertain =
                fh_hint_mask(lemma, *typ, &pk) & (if target == Kasus::Akk { 1 } else { 2 }) != 0;
            if uncertain {
                ctx.push_with_kind(
                    Finding {
                        konfidenz: KONFIDENZ_UNSICHER_HINWEIS,
                        ..finding
                    },
                    Kind::Hint,
                );
            } else {
                ctx.push(finding);
            }
            break;
        }
    }
}
