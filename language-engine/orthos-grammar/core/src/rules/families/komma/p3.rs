// W7-GrammatikEngine RK24 P3 KOMMA-SATZ (Katalog ORTH-E-001 bis E-003, E-005 bis E-008, E-012, E-013, E-022, E-023, E-031), vorbehaltlich C0.
// Grundsatz wie 17R: gebaut wird das Konstrukt, nicht der Satz. Keine Wort- und Satzausnahmen; geschlossene Klassen sind nur Funktionswörter
// (Konjunktionen, Pronomen, Gradpartikeln). Optionale Kommas (RW 2024 „kann“, G41) werden nie gemeldet. Bei unklarer Grenze entsteht
// höchstens ein wahrscheinlicher Fehler (E?) mit dem Vorschlag an der wahrscheinlichsten Stelle, nie ein sicherer.
// OG-DE-KOMMA-0060 (§ 71 E1): Reihung ohne Komma. (a) Nomen: „Salz, Brot Käse und Wein“ (Glieder ohne Begleiter, die Reihung ist durch ein
//   Komma davor als solche ausgewiesen; auch in direkter Rede). (b) Adjektive/Adverbien: „kam leise vorsichtig und zielstrebig“ (drei
//   prädikative Adjektive, das letzte nach und/oder; keine Gradpartikel davor).
// OG-DE-KOMMA-0061 (§ 71 E1): Komma vor „und/oder“ zwischen zwei gleichartigen Gliedern ohne Satz („Äpfel, und Birnen“, „schnell, und zuverlässig“).
// OG-DE-KOMMA-0062 (§ 73 E1): zwei Hauptsätze ohne Komma und ohne Konjunktion („Die Tür knarrte der Wind heulte“): Subjekt, Verb, danach
//   ein zweites Subjekt (Personalpronomen oder Artikel + Nomen im Nominativ) mit eigenem finiten Verb; Komma vor dem zweiten Subjekt.
// OG-DE-KOMMA-0063 (§ 73 E1): zweites Komma eines eingeschobenen Nebensatzes fehlt („Der Mann, den du getroffen hast ist …“): Relativsatz
//   (Relativpronomen nach dem Komma), danach unmittelbar das finite Verb des Hauptsatzes.
// OG-DE-KOMMA-0064 (§ 73 E1): Komma vor dem Relativpronomen fehlt, Verbletztstellung eindeutig („Der Wächter der am Tor stand, winkte“).
// OG-DE-KOMMA-0065 (§ 71 E2): Komma vor aber/jedoch fehlt vor einem eigenen Hauptsatz mit Possessiv- oder Artikel-Subjekt bzw. zwischen
//   prädikativen Adjektiven („nicht stark aber stetig“).
// OG-DE-KOMMA-0066 (§ 72): zweites Komma einer Apposition fehlt („Kommissar Brückner, ein Mann mit grauen Schläfen betrat …“).
// OG-DE-KOMMA-0067 (§ 72 E2): Komma nach dem Vokativ („Klaus kommst du mit?“, „Frau Maurer warten Sie bitte!“, „Hi Tessa kannst du …“).
// OG-DE-KOMMA-0068 (§ 78): Semikolon statt Komma (vor Nebensatz in Rede, Relativsatz, fortgesetztem Prädikat) bzw. vor einer Frage.
// OG-DE-KOMMA-0069 (§ 67): Satzschlusszeichen fehlt innerhalb des Absatzes („… legte sich Dann wurde es still“).
// OG-DE-KOMMA-0070 (§ 67, § 68): Entscheidungsfrage schließt mit Punkt („Hast du den Schlüssel gefunden.“).
// Komplexität je Teilsatz O(w) bzw. O(w^2) mit kleinen Konstanten.
use super::aber_pair::{predicate_member, Member};
use super::hilfe;
use super::liste;
use super::vorfeld_ellipse::is_forefield_ellipsis;
use super::{finding_word, lowercase, Part};
use crate::contract::{
    Boundary, EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind,
};
use crate::rules::tags;
use crate::rules::words::{An, Wd};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use std::rc::Rc;

pub const ID_0060: &str = "OG-DE-KOMMA-0060";
pub const ID_0061: &str = "OG-DE-KOMMA-0061";
pub const ID_0062: &str = "OG-DE-KOMMA-0062";
pub const ID_0063: &str = "OG-DE-KOMMA-0063";
pub const ID_0064: &str = "OG-DE-KOMMA-0064";
pub const ID_0065: &str = "OG-DE-KOMMA-0065";
pub const ID_0066: &str = "OG-DE-KOMMA-0066";
pub const ID_0067: &str = "OG-DE-KOMMA-0067";
pub const ID_0068: &str = "OG-DE-KOMMA-0068";
pub const ID_0069: &str = "OG-DE-KOMMA-0069";
pub const ID_0070: &str = "OG-DE-KOMMA-0070";

/// Sicherheit (Tausendstel): 900 = sicher, 850 = wahrscheinlich (E?).
const SICHER: u16 = 900;
const WAHRSCHEINLICH: u16 = 850;

/// Prüft einen Satz mit den Regeln des Pakets P3. Läuft am Ende aller Familienregeln (Einfügebefunde belegen keine Wortplätze anderer Regeln).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, parts_raw: &[Part]) {
    // In Texten älterer Schreibung („daß“, „Thür“ …) gelten Satzbau und Zeichensetzung der Zeit (Semikolon vor Frage, Verberststellung in der Rede,
    // Verse): die Regeln schweigen dort, wie die Regeln der Pakete 18/19 und RK24-P1.
    if alte_schreibung(ctx.text) {
        return;
    }
    // Ein Punkt hinter einer Zahl („am 1. März“) beendet den Teilsatz in der Segmentierung, den Satz aber nicht: die Teilsätze werden hier
    // wieder zusammengesetzt, damit der Nebensatz nicht mitten im Datum geteilt wird.
    let mut gruppen: Vec<(usize, usize)> = Vec::new();
    let mut k = 0;
    while k < parts_raw.len() {
        let mut n = 1;
        while k + n < parts_raw.len() && ordinalpunkt(ctx, &parts_raw[k + n - 1]) {
            n += 1;
        }
        gruppen.push((k, n));
        k += n;
    }
    let store: Vec<Vec<Wd>> = gruppen
        .iter()
        .filter(|(_, n)| *n > 1)
        .map(|(a, n)| {
            parts_raw[*a..*a + *n]
                .iter()
                .flat_map(|t| t.words.iter().cloned())
                .collect()
        })
        .collect();
    let mut si = 0;
    let mut parts_v: Vec<Part> = Vec::with_capacity(gruppen.len());
    for (a, n) in &gruppen {
        let letzt = &parts_raw[a + n - 1];
        if *n == 1 {
            parts_v.push(Part {
                words: parts_raw[*a].words,
                boundary: letzt.boundary,
                rede: letzt.rede,
                ende: letzt.ende,
            });
        } else {
            parts_v.push(Part {
                words: &store[si],
                boundary: letzt.boundary,
                rede: parts_raw[*a..*a + *n].iter().any(|t| t.rede),
                ende: letzt.ende,
            });
            si += 1;
        }
    }
    let parts: &[Part] = &parts_v;
    #[cfg(test)]
    if std::env::var("P3_DEBUG").is_ok() {
        for (i, t) in parts.iter().enumerate() {
            let ws: Vec<String> = t
                .words
                .iter()
                .map(|x| {
                    format!(
                        "{}[{}]",
                        x.text,
                        x.an.iter()
                            .map(|a| a.tag.to_string())
                            .collect::<Vec<_>>()
                            .join(" ")
                            .chars()
                            .take(70)
                            .collect::<String>()
                    )
                })
                .collect();
            println!(
                "      Teil {i} {:?} rede={} : {}",
                t.boundary,
                t.rede,
                ws.join(" | ")
            );
        }
    }
    relativ_fehlt(ctx, parts);
    reihung_nomen(ctx, parts);
    reihung_adjektive(ctx, parts);
    komma_before_and(ctx, seg, parts);
    asyndetisch(ctx, parts);
    nebensatzende(ctx, parts);
    but_without_komma(ctx, parts);
    apposition_end(ctx, parts);
    vokativ(ctx, seg, parts);
    semikolon(ctx, seg, satz, parts);
    satzende_fehlt(ctx, parts);
    entscheidungsfrage(ctx, seg, parts);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Hilfen

/// Zeigt der Text die Schreibung vor 1996 („daß“, „Thür“ …)? Marken wie in zeichen::p19b; die Evidenz gilt für das Dokument (rules/document.rs).
pub(super) fn alte_schreibung(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

/// Das Wort kann ein Partizip II sein und endet nicht auf -te/-ten: dann ist es in der Regel das Partizip (besetzt, umklammert, erzeugt), nicht das Präteritum.
fn partizip_instead_finit(w: &Wd) -> bool {
    partizip2(w) && !(w.text.ends_with("te") || w.text.ends_with("ten"))
}

/// Das Wort ist (auch) eine Form von sein, werden, bleiben oder scheinen: danach folgen prädikative Adjektive, die einander graduieren können.
fn kopula(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        matches!(
            &*a.lemma,
            "sein" | "werden" | "bleiben" | "scheinen" | "wirken" | "aussehen" | "heißen"
        )
    })
}

/// Kasus, Numerus und Genus aus einem Tag (Begleiter ART/PRO:POS und SUB): Genus fehlt im Plural.
fn kng(tag: &str) -> Option<(&str, &str, Option<&str>)> {
    let mut k = None;
    let mut n = None;
    let mut g = None;
    for p in tag.split(':').skip(1) {
        match p {
            "NOM" | "AKK" | "DAT" | "GEN" if k.is_none() => k = Some(p),
            "SIN" | "PLU" if n.is_none() => n = Some(p),
            "MAS" | "FEM" | "NEU" if g.is_none() => g = Some(p),
            _ => {}
        }
    }
    Some((k?, n?, g))
}

/// Nominalgruppe words[s..e] (Begleiter, Adjektive, Kopf): Numerus, in dem sie im Nominativ stehen kann (Begleiter und Kopf stimmen in Zahl und Genus überein).
fn nominativ_number(w: &[Wd], s: usize, e: usize) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    let (Some(b), Some(k)) = (w.get(s), w.get(e.wrapping_sub(1))) else {
        return out;
    };
    for ab in &b.an {
        if !(ab.tag.starts_with("ART:") || ab.tag.starts_with("PRO:POS")) {
            continue;
        }
        let Some((ka, na, ga)) = kng(&ab.tag) else {
            continue;
        };
        if ka != "NOM" {
            continue;
        }
        for ak in &k.an {
            if !ak.tag.starts_with("SUB:") {
                continue;
            }
            let Some((kk, nk, gk)) = kng(&ak.tag) else {
                continue;
            };
            if kk == "NOM" && nk == na && (na == "PLU" || ga == gk) {
                let z: &'static str = if na == "PLU" { "PLU" } else { "SIN" };
                if !out.contains(&z) {
                    out.push(z);
                }
            }
        }
    }
    out
}

/// Vor words[i] steht (nach Leerraum und öffnenden Anführungszeichen) ein Satzende, ein Absatzanfang oder der Textanfang; Rückgabe: (ja, direkt eine Anführung)
pub(super) fn satzanfang_before(text: &str, start: u32) -> (bool, bool) {
    let before = &text[..(start as usize).min(text.len())];
    let mut anfuehrung = false;
    let mut it = before.chars().rev().peekable();
    // Leerraum (ohne Zeilenumbruch) und öffnende Anführungszeichen überspringen
    while let Some(&c) = it.peek() {
        if c == ' ' || c == '\u{a0}' {
            it.next();
        } else if matches!(c, '„' | '“' | '”' | '»' | '«' | '‚' | '"' | '\'') {
            anfuehrung = true;
            it.next();
        } else {
            break;
        }
    }
    match it.next() {
        None => (true, anfuehrung),
        // drei Punkte sind Auslassungspunkte, kein Satzende ("wollen... wird das Kind")
        Some('.') if it.peek() == Some(&'.') => (false, anfuehrung),
        Some('\n' | '.' | '!' | '?' | ':') => (true, anfuehrung),
        _ => (false, anfuehrung),
    }
}

/// Der Teilsatz endet mit einem Punkt hinter einer Zahl (Ordnungszahl im Datum), der Satz geht weiter.
fn ordinalpunkt(ctx: &Ctx, t: &Part) -> bool {
    t.boundary == Boundary::SentenceEnd
        && t.words.last().is_some_and(|l| {
            l.number
                && ctx
                    .text
                    .get(l.end as usize..)
                    .is_some_and(|r| r.starts_with('.'))
        })
}

/// Zwischen den beiden Wörtern steht nur Leerraum (keine Erwähnung, kein Satzzeichen, kein Zeilenumbruch).
fn empty_in_between(ctx: &Ctx, a: &Wd, b: &Wd) -> bool {
    a.end <= b.start
        && ctx
            .text
            .get(a.end as usize..b.start as usize)
            .is_some_and(|s| {
                !s.is_empty()
                    && s.chars()
                        .all(|c| c == ' ' || c == '\u{a0}' || c == '\u{202f}')
            })
}

/// Großgeschriebenes Substantiv ohne Eigennamen-, Verb- und Adjektivlesart, nicht deklariert.
fn nomen_bar(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && w.first_upper()
        && w.has_tag(|t| t.starts_with("SUB:"))
        && !w.has_tag(|t| t.starts_with("EIG"))
}

/// Unbekanntes Großwort (das Lexikon kennt es nicht): in einer Reihung gilt es als Nomen, wenn die anderen Glieder bekannte Nomen sind.
fn nomen_unknown(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && w.first_upper()
        && w.an.is_empty()
        && w.text.chars().count() >= 4
        && w.text.chars().all(|c| c.is_alphabetic())
}

/// Eindeutig finites Verb; ein Verbzusatz (ZUS) und die Adjektiv-Homographie (brach, stand) zählen nicht als Gegenlesart.
pub(super) fn finit_clear(w: &Wd) -> bool {
    w.any_finite()
        && !w.an.iter().any(|a| {
            tags::nonfinite_verb(&a.tag)
                || (tags::clearly_cat(&a.tag)
                    && !a.tag.starts_with("ZUS")
                    && !a.tag.starts_with("ADJ:PRD"))
        })
}

/// Präteritum eines schwachen Verbs in der 3. Person („schrillte“, „kopierte“, „rannten“ ist stark und steht im Lexikon): das Wort endet auf -te/-ten und
/// ist dem Lexikon unbekannt oder dort nur als Partizip II (Attributform) oder Verb verzeichnet. Eine reine Bildungsregel, keine Wortliste.
fn praeteritum_kand(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.number
        && !w.first_upper()
        && !w.elided
        && w.text.chars().count() >= 5
        && (w.text.ends_with("te") || w.text.ends_with("ten"))
        && w.text.chars().all(|c| c.is_alphabetic())
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("PA2") || a.tag.starts_with("VER:"))
}

/// Finite Lesart oder Präteritumkandidat.
fn finit_w(w: &Wd) -> bool {
    hilfe::finit(w) || praeteritum_kand(w)
}

/// Personen und Numeri der finiten Lesarten; für Präteritumkandidaten ohne finite Lesart nach der Endung.
fn verb_pn(w: &Wd) -> Vec<(u8, &'static str)> {
    let mut out: Vec<(u8, &'static str)> = Vec::new();
    for a in &w.an {
        if let Some(fi) = tags::finite(&a.tag) {
            if !out.contains(&(fi.person, fi.number)) {
                out.push((fi.person, fi.number));
            }
        }
    }
    if out.is_empty() && praeteritum_kand(w) {
        if w.text.ends_with("ten") {
            out.extend([(b'1', "PLU"), (b'3', "PLU")]);
        } else {
            out.extend([(b'1', "SIN"), (b'3', "SIN")]);
        }
    }
    out
}

fn verb3(w: &Wd, num: &str) -> bool {
    !w.declared && verb_pn(w).iter().any(|(p, n)| *p == b'3' && *n == num)
}

fn verb_person(w: &Wd, person: u8, num: &str) -> bool {
    !w.declared && verb_pn(w).iter().any(|(p, n)| *p == person && *n == num)
}

/// Mögliches finites Verb: finite Lesart, aber keine Lesart als Begleiter, Pronomen, Nomen, Adverb, Präposition, Konjunktion oder flektiertes Adjektiv
/// („eine“ ist auch „einen“, „lange“ auch „langen“). Partizip- und Infinitiv-Homographe (versagte, laufen) zählen noch als Verb.
fn verb_possible(w: &Wd) -> bool {
    finit_w(w)
        && !w.has_tag(|t| {
            t.starts_with("ART")
                || t.starts_with("PRO")
                || t.starts_with("SUB")
                || t.starts_with("ADV")
                || t.starts_with("PRP")
                || t.starts_with("KON")
                || (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
        })
}

/// Wie verb_moeglich, aber ohne Infinitivlesart: das Wort steht als Prädikat, nicht als Infinitiv oder Partizip I.
fn finit_lose(w: &Wd) -> bool {
    verb_possible(w)
        && !w.has_tag(|t| {
            t.starts_with("VER:INF")
                || t.starts_with("VER:AUX:INF")
                || t.starts_with("VER:MOD:INF")
                || t.starts_with("PA1")
                || t.starts_with("VER:PA1")
        })
}

/// Das Wort kann ein Partizip II sein.
fn partizip2(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA2"))
}

/// Das Wort kann ein Hilfs- oder Modalverb sein.
fn hilfsverb(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("VER:AUX:") || t.starts_with("VER:MOD:"))
}

/// Präposition (auch mit Verbzusatz-Lesart wie „mit“, „an“ oder Vergleichspartikel wie „am“), sonst keine Wortart.
fn praep(w: &Wd) -> bool {
    !w.declared
        && w.has_tag(|t| t.starts_with("PRP"))
        && !w.has_tag(|t| {
            t.starts_with("SUB")
                || t.starts_with("VER")
                || t.starts_with("ADJ")
                || t.starts_with("ART")
                || t.starts_with("PRO")
                || t == "KON:NEB"
                || t.starts_with("KON:UNT")
        })
}

/// Begleiter oder Attribut, das ein folgendes Nomen in eine Nominalgruppe bindet.
fn attribut_word(w: &Wd) -> bool {
    w.number
        || tags::number_word(&lowercase(w.text))
        || w.has_tag(|t| {
            t.starts_with("ART")
                || t.starts_with("PRO:POS")
                || t.starts_with("PRO:DEM")
                || t.starts_with("PRO:IND")
                || t.starts_with("PRO:REL")
                || t.starts_with("PRO:INT")
                || (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
                || t.starts_with("PRP")
        })
        // Partizipien sind nur dann Attribute, wenn das Wort keine finite Lesart hat (erzeugt, kopierte sind auch Verbformen).
        || (w.has_tag(|t| t.starts_with("PA1") || t.starts_with("PA2")) && !finit_w(w))
}

/// Gemeinsamer Kasus aller Wörter (Substantivlesarten); Wörter ohne Analyse (unbekannte Großwörter) bleiben außen vor.
fn gemeinsamer_kasus(ws: &[&Wd]) -> bool {
    let known: Vec<&&Wd> = ws.iter().filter(|w| !w.an.is_empty()).collect();
    !known.is_empty()
        && hilfe::KASUS.iter().any(|k| {
            known
                .iter()
                .all(|w| hilfe::pairs(w).iter().any(|(kk, _)| kk == k))
        })
}

/// Mengen- und Maßnomen sowie Titel und Verwandtschaftsnamen („Glas Wein“, „Kilo Äpfel“, „Herr Müller“): sie bilden mit dem nächsten Nomen eine Gruppe.
fn mengennomen(s: &str) -> bool {
    let k = lowercase(s);
    tags::measure_noun(s)
        || tags::time_measure(s)
        || matches!(
            &*k,
            "berg"
                | "berge"
                | "becher"
                | "bund"
                | "bündel"
                | "dutzend"
                | "flasche"
                | "flaschen"
                | "glas"
                | "gläser"
                | "haufen"
                | "kanne"
                | "kannen"
                | "kiste"
                | "kisten"
                | "menge"
                | "mengen"
                | "paar"
                | "paare"
                | "reihe"
                | "reihen"
                | "schale"
                | "schalen"
                | "stapel"
                | "stück"
                | "stücke"
                | "tasse"
                | "tassen"
                | "teller"
                | "löffel"
                | "schluck"
                | "sack"
                | "säcke"
                | "korb"
                | "körbe"
                | "eimer"
                | "fass"
                | "fässer"
                | "pfund"
                | "liter"
                | "gramm"
                | "scheibe"
                | "scheiben"
                | "portion"
                | "portionen"
                | "herr"
                | "frau"
                | "fräulein"
                | "doktor"
                | "professor"
                | "kommissar"
                | "hauptkommissar"
                | "graf"
                | "gräfin"
                | "könig"
                | "königin"
                | "prinz"
                | "prinzessin"
                | "onkel"
                | "tante"
                | "bruder"
                | "schwester"
                | "vater"
                | "mutter"
        )
}

/// Gradpartikeln und Intensivierer (geschlossene Klasse): sie modifizieren das folgende Adjektiv und bilden mit ihm keine Reihung.
fn intensivierer(s: &str) -> bool {
    matches!(
        &*lowercase(s),
        "sehr"
            | "ganz"
            | "ziemlich"
            | "recht"
            | "reichlich"
            | "ungemein"
            | "äußerst"
            | "höchst"
            | "überaus"
            | "besonders"
            | "extrem"
            | "total"
            | "völlig"
            | "absolut"
            | "wirklich"
            | "echt"
            | "richtig"
            | "unheimlich"
            | "furchtbar"
            | "schrecklich"
            | "entsetzlich"
            | "unglaublich"
            | "verdammt"
            | "enorm"
            | "gewaltig"
            | "riesig"
            | "mächtig"
            | "wahnsinnig"
            | "irre"
            | "höllisch"
            | "teuflisch"
            | "tierisch"
            | "verflixt"
            | "verflucht"
            | "unendlich"
            | "außerordentlich"
            | "ungewöhnlich"
            | "relativ"
            | "einigermaßen"
            | "halbwegs"
            | "fast"
            | "kaum"
            | "schön"
            | "arg"
            | "ordentlich"
            | "gar"
            | "voll"
            | "hoch"
            | "tief"
            | "weit"
            | "knapp"
            | "bitter"
            | "dick"
            | "mega"
            | "super"
            | "ultra"
            | "hyper"
            | "sauber"
            | "heilig"
            | "saumäßig"
            | "kreuz"
            | "stock"
            | "halb"
            | "augenblicklich"
            | "langsam"
            | "allmählich"
            | "zunehmend"
            | "plötzlich"
            | "teils"
            | "zutiefst"
            | "fürchterlich"
            | "ungeheuer"
            | "gewiss"
            | "sicher"
            | "bestimmt"
            | "vielleicht"
            | "wohl"
            | "eigentlich"
            | "ehrlich"
            | "offen"
            | "frisch"
            | "hell"
            | "dunkel"
            | "tot"
            | "bloß"
            | "rein"
            | "pur"
            | "glatt"
            | "schlicht"
            | "einfach"
            | "kurz"
            | "lang"
    )
}

/// Prädikatives Adjektiv (Grundform), klein, nur Adjektivlesarten (die Imperativ-Homographie auf -n/-l zählt nicht).
fn adj_praed(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && !w.first_upper()
        && !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("ADJ") || a.tag.starts_with("VER:IMP:SIN"))
        && w.has_tag(|t| t.starts_with("ADJ:PRD"))
        && !intensivierer(w.text)
}

/// Prädikatives Adjektiv ohne Ausschluss der Intensivierer (für Koordinationen „X, und Y“ und „X aber Y“, wo das Wort kein Gradmodifizierer ist).
fn adj_raw(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && !w.first_upper()
        && !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("ADJ") || a.tag.starts_with("VER:IMP:SIN"))
        && w.has_tag(|t| t.starts_with("ADJ:PRD"))
}

/// Wort ohne Analyse: unbekannt (kein Wortlaut wird geraten).
fn unknown(w: &Wd) -> bool {
    w.an.is_empty() && !w.declared && !w.number
}

fn pure_praeposition(w: &Wd) -> bool {
    praep(w)
}

fn pure_adverb(w: &Wd) -> bool {
    !w.declared && !w.an.is_empty() && w.an.iter().all(|a| a.tag.starts_with("ADV"))
}

fn personal_nom(w: &Wd) -> bool {
    !w.declared
        && ((w.has_tag(|t| t.starts_with("PRO:PER:NOM")) && matches!(&*lowercase(w.text), "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"))
            // Redeanfang: die Lexikonabfrage kennt dort nur die Nomenlesart („das Ich“)
            || matches!(w.text, "Ich" | "Du" | "Er" | "Wir" | "Man"))
}

/// Person und Numerus eines Personalpronomens in Kleinschreibung.
fn pron_pn(s: &str) -> &'static [(u8, &'static str)] {
    match s {
        "ich" => &[(b'1', "SIN")],
        "du" => &[(b'2', "SIN")],
        "er" | "es" | "man" => &[(b'3', "SIN")],
        "sie" => &[(b'3', "SIN"), (b'3', "PLU")],
        "wir" => &[(b'1', "PLU")],
        "ihr" => &[(b'2', "PLU")],
        _ => &[],
    }
}

fn verb_fits(v: &Wd, pn: &[(u8, &'static str)]) -> bool {
    pn.iter().any(|(p, n)| verb_person(v, *p, n))
}

fn relativform(w: &Wd) -> bool {
    !w.declared && !w.first_upper() && liste::is_relativform(w.text)
}

/// Subjunktion oder Konjunktion oder Fragewort (leitet einen Nebensatz ein bzw. koordiniert).
fn einleiter(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("KON") && t != "KON:VGL")
        || crate::rules::lists::has(crate::rules::lists::INTERROGATIVES, &lowercase(w.text))
}

/// Kongruenzlesarten des Bezugsnomens aus den Substantivlesarten (Homographe wie „Vertrag“ als Imperativ zählen nicht).
fn reference_lesarten(w: &Wd) -> Option<Vec<(&'static str, &'static str)>> {
    if w.declared || w.elided || !w.first_upper() {
        return None;
    }
    let subs: Vec<An> =
        w.an.iter()
            .filter(|a| a.tag.starts_with("SUB:"))
            .map(|a| An {
                lemma: Rc::clone(&a.lemma),
                tag: Rc::clone(&a.tag),
            })
            .collect();
    if subs.is_empty() {
        return None;
    }
    liste::lesarten_from(&subs)
}

/// Befund mit Einfügung „Anker<zeichen>“ hinter dem Wort. Entfällt, wenn an der Stelle schon ein Befund liegt.
fn finding_after(
    ctx: &mut Ctx,
    id: &str,
    anker: &Wd,
    zeichen: &str,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.out.iter().any(|f| f.insertion == anker.end) {
        return;
    }
    ctx.push(Finding {
        rule,
        start: anker.start,
        end: anker.end,
        insertion: anker.end,
        related: Vec::new(),
        repl: vec![Replacement {
            value: format!("{}{}", anker.text, zeichen),
            safety: EditSafety::MinimalInsert,
        }],
        konfidenz: konf,
        evidence,
    });
}

/// Befund auf einem Satzzeichen-Token mit Ersatz (Austausch eines Zeichens).
fn finding_token(
    ctx: &mut Ctx,
    id: &str,
    tok: &Token,
    replacement: &str,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx
        .out
        .iter()
        .any(|f| f.start < tok.end && f.end > tok.start)
    {
        return;
    }
    ctx.push(Finding {
        rule,
        start: tok.start,
        end: tok.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: replacement.to_string(),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: konf,
        evidence,
    });
}

fn tok_text<'a>(ctx: &'a Ctx, t: &Token) -> &'a str {
    ctx.text.get(t.start as usize..t.end as usize).unwrap_or("")
}

fn closing(s: &str) -> bool {
    matches!(
        s,
        "\u{201c}"
            | "\u{201d}"
            | "\u{2019}"
            | "\u{00ab}"
            | "\u{00bb}"
            | "\""
            | "'"
            | "\u{2018}"
            | ")"
    )
}

/// Satzschlusszeichen-Token des Teilsatzes (Punkt, Fragezeichen, Ausrufezeichen); ein schließendes Anführungszeichen wird übersprungen.
fn closing_token(ctx: &Ctx, seg: &Segmentation, t: &Part) -> Option<(usize, Token)> {
    if t.ende == u32::MAX {
        return None;
    }
    let mut i = t.ende as usize;
    for _ in 0..4 {
        let tok = *seg.tokens.get(i)?;
        if tok.kind != TokenKind::Punct {
            return None;
        }
        let s = tok_text(ctx, &tok);
        if matches!(s, "." | "?" | "!") {
            return Some((i, tok));
        }
        if closing(s) {
            let mut j = i;
            loop {
                if j == 0 {
                    return None;
                }
                j -= 1;
                if seg.tokens.get(j)?.kind == TokenKind::Space {
                    continue;
                }
                break;
            }
            i = j;
            continue;
        }
        return None;
    }
    None
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0060

/// Teil a: Nomen-Reihung nach vorangehendem Komma („Salz, Brot Käse und Wein“); Teil b: drei prädikative Adjektive.
fn reihung_nomen(ctx: &mut Ctx, teile: &[Part]) {
    for k in 1..teile.len() {
        let (prev, t) = (&teile[k - 1], &teile[k]);
        if prev.boundary != Boundary::Comma {
            continue;
        }
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        let (q, p, c) = (&w[0], &w[1], &w[2]);
        if !(c.text == "und" || c.text == "oder") || !c.has_tag(|x| x.starts_with("KON:NEB")) {
            continue;
        }
        // letztes Glied: Nomen oder Begleiter + Nomen
        let r = if w[3].first_upper() {
            &w[3]
        } else if hilfe::artikel(&w[3]) && w.get(4).is_some() {
            &w[4]
        } else {
            continue;
        };
        let member = |n: &Wd| nomen_bar(n) || nomen_unknown(n);
        if !(member(q) && member(p) && member(r))
            || [q, p, r].iter().filter(|n| nomen_unknown(n)).count() > 1
        {
            continue;
        }
        if !empty_in_between(ctx, q, p)
            || !empty_in_between(ctx, p, c)
            || !empty_in_between(ctx, c, &w[3])
        {
            continue;
        }
        let Some(x) = prev.words.last() else { continue };
        if !nomen_bar(x) {
            continue;
        }
        if prev.words.len() >= 2 && attribut_word(&prev.words[prev.words.len() - 2]) {
            continue;
        }
        if [x, q, p, r].iter().any(|n| mengennomen(n.text)) {
            continue;
        }
        // nach der Reihung kein weiteres Nomen (Genitiv- oder Kompositionsgefüge) direkt anschließend
        if w.iter()
            .find(|n| n.start > r.start)
            .is_some_and(|n| (nomen_bar(n) || nomen_unknown(n)) && empty_in_between(ctx, r, n))
        {
            continue;
        }
        if !gemeinsamer_kasus(&[x, q, p, r]) {
            continue;
        }
        let evidence = vec![
            ev("anchor", q.text),
            ev("conjunction", c.text),
            ev("expected", "comma"),
            ev("structure", "list-nouns"),
        ];
        finding_word(ctx, ID_0060, q, SICHER, evidence);
    }
}

fn reihung_adjektive(ctx: &mut Ctx, teile: &[Part]) {
    for t in teile {
        if t.rede {
            continue;
        }
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        for i in 0..w.len() - 3 {
            let (a, b, c, d) = (&w[i], &w[i + 1], &w[i + 2], &w[i + 3]);
            if !(c.text == "und" || c.text == "oder") || !c.has_tag(|x| x.starts_with("KON:NEB")) {
                continue;
            }
            if !(adj_praed(a) && adj_praed(b) && adj_praed(d))
                || !empty_in_between(ctx, a, b)
                || !empty_in_between(ctx, b, c)
                || !empty_in_between(ctx, c, d)
            {
                continue;
            }
            // Kein Attribut vor der Reihung (flektierte Nominalgruppe) und kein Nomen dahinter.
            if i > 0 && (attribut_word(&w[i - 1]) || intensivierer(w[i - 1].text)) {
                continue;
            }
            // Nach einer Kopula (war, wurde, blieb …) graduieren die Adjektive einander („wurde langsam alt und wunderlich“): keine Reihung.
            if w[..i].iter().any(kopula) {
                continue;
            }
            if w.get(i + 4)
                .is_some_and(|n| n.first_upper() || n.has_tag(|x| x.starts_with("SUB")))
            {
                continue;
            }
            // Mindestens ein finites Verb im Teilsatz (die Reihung ist Teil eines Satzes).
            if !w.iter().any(finit_w) {
                continue;
            }
            let evidence = vec![
                ev("anchor", a.text),
                ev("conjunction", c.text),
                ev("expected", "comma"),
                ev("structure", "list-adjectives"),
            ];
            finding_word(ctx, ID_0060, a, WAHRSCHEINLICH, evidence);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0061

fn komma_before_and(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    for k in 0..teile.len().saturating_sub(1) {
        let (a, b) = (&teile[k], &teile[k + 1]);
        if a.boundary != Boundary::Comma {
            continue;
        }
        // Reihung mit mehreren Kommas: Sache von KOMMA-0012.
        if k >= 1 && teile[k - 1].boundary == Boundary::Comma {
            continue;
        }
        let bw = b.words;
        if bw.len() < 2 {
            continue;
        }
        let konj = &bw[0];
        if !(konj.text == "und" || konj.text == "oder")
            || !konj.has_tag(|x| x.starts_with("KON:NEB"))
        {
            continue;
        }
        let Some(x) = a.words.last() else { continue };
        let y = &bw[1];
        let rest = &bw[2..];
        if rest
            .iter()
            .any(|v| finit_clear(v) || (unknown(v) && !nomen_unknown(v)))
            || finit_clear(y)
        {
            continue;
        }
        if let Some(erstes) = rest.first() {
            let zeitangabe = (hilfe::artikel(erstes)
                || erstes.has_tag(|t| t.starts_with("PRO:IND")))
                && !erstes.first_upper()
                && rest.len() == 2
                && (nomen_bar(&rest[1]) || nomen_unknown(&rest[1]));
            if !(erstes.has_tag(|t| t.starts_with("PRP")) || zeitangabe) {
                continue;
            }
        }
        // Vor dem Komma steht ein Satz mit finitem Verb (sonst KOMMA-0012).
        if !a.words.iter().any(finit_w) {
            continue;
        }
        let nomen_case = nomen_bar(x)
            && (nomen_bar(y) || nomen_unknown(y))
            && !(a.words.len() >= 2 && attribut_word(&a.words[a.words.len() - 2]))
            && !mengennomen(x.text)
            && !mengennomen(y.text)
            && gemeinsamer_kasus(&[x, y]);
        let adj_case = adj_raw(x) && adj_raw(y) && rest.is_empty();
        if !(nomen_case || adj_case) {
            continue;
        }
        let Some(komma) = seg.tokens.get(a.ende as usize) else {
            continue;
        };
        let evidence = vec![
            ev("anchor", x.text),
            ev("conjunction", konj.text),
            ev("expected", "none"),
            ev("structure", "phrase-coordination"),
        ];
        // RK24 Runde 2 (Auflage P3-Abnahme): Komma vor und/oder kann einen bewusst nachgestellten Zusatz markieren, daher E? statt sicher.
        hilfe::finding_remove(ctx, ID_0061, komma, WAHRSCHEINLICH, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0062

/// Beginn der Nominalgruppe, die bei words[i] endet: rückwärts über Begleiter und Adjektive.
fn np_start(w: &[Wd], i: usize) -> usize {
    let mut s = i;
    while s > 0
        && (hilfe::artikel(&w[s - 1]) || hilfe::adjektiv(&w[s - 1]))
        && !pure_praeposition(&w[s - 1])
    {
        s -= 1;
    }
    s
}

/// Subjekt unmittelbar vor words[v]: Personalpronomen mit passender Form oder Nomen (Nominalgruppe nicht nach Präposition).
fn subjekt_before(w: &[Wd], v: usize) -> bool {
    if v == 0 {
        return false;
    }
    let s = &w[v - 1];
    let verb = &w[v];
    if personal_nom(s) {
        return verb_fits(verb, pron_pn(&lowercase(s.text)));
    }
    if s.declared
        || (s.first_upper() && (hilfe::substantiv(s) || hilfe::eigenname(s) || s.an.is_empty()))
    {
        let start = np_start(w, v - 1);
        if start > 0
            && (w[start - 1]
                .has_tag(|t| t.starts_with("PRP") || t.starts_with("KON") || t.starts_with("ZUS"))
                || finit_clear(&w[start - 1]))
        {
            return false;
        }
        return verb3(verb, "SIN") || verb3(verb, "PLU");
    }
    false
}

fn asyndetisch(ctx: &mut Ctx, teile: &[Part]) {
    for (ti, t) in teile.iter().enumerate() {
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        // Nebensatz-Teilsatz nach Komma (Relativ-, Frage- oder Subjunktionsanfang): hier nicht zuständig.
        if ti > 0
            && teile[ti - 1].boundary == Boundary::Comma
            && (einleiter(&w[0]) || relativform(&w[0]))
        {
            continue;
        }
        // erstes Verb mit unmittelbar davorstehendem Subjekt (Pronomen oder Nomen im Nominativ)
        let Some(v1) = (1..w.len())
            .find(|&i| !w[i].first_upper() && finit_lose(&w[i]) && subjekt_before(w, i))
        else {
            continue;
        };
        if w[..v1].iter().any(einleiter) {
            continue;
        }
        // Verben, die einen uneingeleiteten Objektsatz regieren (glauben, sagen, hoffen …): Sache von KOMMA-0011/-0044.
        if w[v1].an.iter().any(|a| {
            super::liste_m3::objektsatz_verb(&a.lemma)
                || crate::rules::lists::has(crate::rules::lists::REPORTING, &a.lemma)
        }) {
            continue;
        }
        // zweites Subjekt mit eigenem finiten Verb: Personalpronomen (passend) oder Begleiter + Nomen im Nominativ unmittelbar vor v2
        let mut found: Option<(usize, usize)> = None;
        for v2 in v1 + 2..w.len() {
            // Kann v1 ein Hilfs- oder Modalverb sein, folgt ein Partizip/Infinitiv: v2 muss dann eindeutig finit sein (schwache Präterita und Partizipien sind im Lexikon homograph).
            let v1_hilfs = hilfsverb(&w[v1]);
            if w[v2].first_upper()
                || !finit_lose(&w[v2])
                || partizip_instead_finit(&w[v2])
                || (v1_hilfs && !finit_clear(&w[v2]))
            {
                continue;
            }
            // Zwischen v1 und v2 weder Konjunktion noch Frage-/Relativwort noch ein klar finites Verb noch ein Infinitiv/Partizip.
            if w[v1 + 1..v2].iter().any(|x| {
                einleiter(x)
                    || finit_clear(x)
                    || x.has_tag(|y| y.starts_with("VER:INF") || y.starts_with("VER:PA"))
            }) {
                break;
            }
            let pr = &w[v2 - 1];
            if personal_nom(pr) && verb_fits(&w[v2], pron_pn(&lowercase(pr.text))) {
                // „sie“ und „es“ sind auch Akkusativ: nach einer Präposition („an sie gerichteten“) kein zweites Subjekt.
                let ambiguous = matches!(&*lowercase(pr.text), "sie" | "es" | "ihr")
                    && w[v2 - 2].has_tag(|x| x.starts_with("PRP"))
                    && !w[v2 - 2].has_tag(|x| x == "ZUS");
                if !ambiguous && v2 >= v1 + 2 {
                    found = Some((v2 - 1, v2));
                }
                break;
            }
            let mut s2: Option<usize> = None;
            for s in v1 + 1..v2 {
                if hilfe::artikel(&w[s])
                    && !w[s].first_upper()
                    && hilfe::np_end(w, s) == Some(v2)
                    && hilfe::substantiv(&w[v2 - 1])
                {
                    let nom_ok = nominativ_number(w, s, v2)
                        .iter()
                        .any(|num| verb3(&w[v2], num));
                    if nom_ok
                        && (s == v1 + 1
                            || !w[s - 1].has_tag(|x| x.starts_with("PRP"))
                            || w[s - 1].has_tag(|x| x == "ZUS"))
                    {
                        s2 = Some(s);
                        break;
                    }
                }
            }
            if let Some(s2) = s2 {
                found = Some((s2, v2));
            }
            break;
        }
        let Some((s2, v2)) = found else { continue };
        if s2 == 0 {
            continue;
        }
        let anker = &w[s2 - 1];
        if anker.declared || !empty_in_between(ctx, anker, &w[s2]) {
            continue;
        }
        // A finite werden or modal verb that the second subject follows directly opens a verbal bracket without its infinitive or participle ("Morgen wird
        // er kommt"): the first clause is incomplete, so these are not two main clauses and the error lies in the verb form (VERB-0072), not in a comma.
        if s2 - 1 == v1
            && w[v1].an.iter().any(|a| {
                matches!(
                    &*a.lemma,
                    "werden" | "dürfen" | "können" | "mögen" | "müssen" | "sollen" | "wollen"
                )
            })
        {
            continue;
        }
        // Ein großgeschriebenes zweites Subjekt mitten im Satz ist ein fehlendes Satzende (KOMMA-0069), kein fehlendes Komma.
        if w[s2].first_upper() {
            continue;
        }
        // Zwischen dem ersten Verb und dem zweiten Subjekt steht keine Subjunktion in Homographenform („das“ für „dass“, „ob“).
        if w[v1 + 1..s2].iter().any(|x| {
            matches!(
                &*lowercase(x.text),
                "das" | "dass" | "ob" | "wie" | "wenn" | "als"
            )
        }) {
            continue;
        }
        // Der Anker kann einen Teilsatz beenden: kein Begleiter, keine Konjunktion, keine reine Präposition (Verbzusatz ausgenommen).
        if anker.has_tag(|x| {
            x.starts_with("ART")
                || x.starts_with("KON")
                || x.starts_with("PRO:POS")
                || x.starts_with("PRO:REL")
        }) || (anker.has_tag(|x| x.starts_with("PRP")) && !anker.has_tag(|x| x == "ZUS"))
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", anker.text),
            ev("verb", w[v1].text),
            ev("verb2", w[v2].text),
            ev("expected", "comma"),
            ev("structure", "asyndetisch"),
        ];
        finding_word(ctx, ID_0062, anker, WAHRSCHEINLICH, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0063

fn nebensatzende(ctx: &mut Ctx, teile: &[Part]) {
    for k in 1..teile.len() {
        let (prev, t) = (&teile[k - 1], &teile[k]);
        if prev.boundary != Boundary::Comma {
            continue;
        }
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        let rj = if relativform(&w[0]) {
            0
        } else if pure_praeposition(&w[0]) && relativform(&w[1]) {
            1
        } else {
            continue;
        };
        let Some(reference) = prev.words.last() else {
            continue;
        };
        let Some(les) = reference_lesarten(reference) else {
            continue;
        };
        let Some(v1) = w.iter().position(verb_possible) else {
            continue;
        };
        // KOMMA-FA: Ein zu-Infinitiv mit eingeschobenem zu („einzuhalten sind“, Modalpassiv) ist kein Prädikat des Relativsatzes; die Endung -ten täuscht ein Präteritum vor.
        if v1 <= rj + 1
            || !finit_lose(&w[v1])
            || w[v1].first_upper()
            || w[v1].has_tag(|x| {
                x.starts_with("ADJ")
                    || x.starts_with("VER:EIZ")
                    || x.starts_with("VER:AUX:EIZ")
                    || x.starts_with("VER:MOD:EIZ")
            })
            || partizip_instead_finit(&w[v1])
        {
            continue;
        }
        if w[rj + 1..v1]
            .iter()
            .any(|x| einleiter(x) || x.has_tag(|y| y.starts_with("VER:INF")))
        {
            continue;
        }
        let Some(v2w) = w.get(v1 + 1) else { continue };
        if !finit_lose(v2w)
            || v2w.first_upper()
            || partizip_instead_finit(v2w)
            || !empty_in_between(ctx, &w[v1], v2w)
        {
            continue;
        }
        // Ist v1 ein Partizip, ist v2 sein Hilfsverb („aktualisiert wird“, „verfolgt hatte“): dort endet der Nebensatz nicht, sondern das Prädikat.
        if partizip2(&w[v1]) && hilfsverb(v2w) {
            continue;
        }
        // Das Hauptsatzverb passt zum Bezugsnomen, der Relativsatz ebenfalls (Genus und Zahl).
        if !les.iter().any(|(num, _)| verb3(v2w, num))
            || !les
                .iter()
                .any(|(num, gen)| liste::rel_fits(w[rj].text, num, gen))
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", w[v1].text),
            ev("pronoun", w[rj].text),
            ev("verb", v2w.text),
            ev("expected", "comma"),
            ev("structure", "relative"),
        ];
        finding_word(ctx, ID_0063, &w[v1], SICHER, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0064

/// Nach dem Relativpronomen steht ein Wort, das keine Nominalgruppe fortsetzt: Präposition, Adverb, Personalpronomen im Nominativ,
/// Negation oder (bei Dativ-/Akkusativ-/Genitivformen) ein Artikel.
fn no_np_start(r: &Wd, n: &Wd) -> bool {
    // dessen, deren, denen sind eindeutig Relativformen (kein Artikel): das nächste Wort ist frei.
    if matches!(r.text, "dessen" | "deren" | "denen") {
        return !n.declared;
    }
    if n.declared || n.an.is_empty() {
        return false;
    }
    if pure_praeposition(n)
        || pure_adverb(n)
        || n.an
            .iter()
            .all(|a| a.tag.starts_with("ADV") || a.tag.starts_with("ADJ:PRD"))
    {
        return true;
    }
    if personal_nom(n)
        || (n.first_upper() && n.text == "Sie" && n.has_tag(|t| t.starts_with("PRO:PER:NOM")))
    {
        return true;
    }
    if matches!(&*lowercase(n.text), "nicht" | "nie" | "kaum") {
        return true;
    }
    matches!(r.text, "dem" | "den" | "denen" | "der" | "dessen")
        && !n.first_upper()
        && n.has_tag(|t| t.starts_with("ART:"))
        && !n.has_tag(|t| t.starts_with("SUB") || t.starts_with("ADJ"))
}

/// Das flektierte Attribut rest[k] steht innerhalb der Präpositionalgruppe am Anfang von rest (vor dem ersten Nomen oder Pronomen dahinter): „am ganzen Körper“.
fn attribut_in_pp(rest: &[Wd], k: usize) -> bool {
    if !rest.first().is_some_and(praep) {
        return false;
    }
    let ende = rest
        .iter()
        .skip(1)
        .position(|x| x.first_upper() || x.has_tag(|t| t.starts_with("PRO:PER")))
        .map_or(rest.len(), |p| p + 1);
    k >= 1 && k < ende && !rest[k].first_upper()
}

fn flektiertes_attribut(w: &Wd) -> bool {
    w.has_tag(|t| (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD")) || t.starts_with("PA1:"))
}

fn relativ_fehlt(ctx: &mut Ctx, teile: &[Part]) {
    for (ti, t) in teile.iter().enumerate() {
        let w = t.words;
        if w.len() < 3 {
            continue;
        }
        for j in 1..w.len() - 1 {
            let r = &w[j];
            if !relativform(r) {
                continue;
            }
            // Bezugsnomen: direkt davor, oder vor einer Präposition.
            let (ni, praepositional) = if pure_praeposition(&w[j - 1]) {
                if j < 2 {
                    continue;
                }
                (j - 2, true)
            } else {
                (j - 1, false)
            };
            let n = &w[ni];
            if n.declared || !n.first_upper() || n.elided {
                continue;
            }
            let Some(les) = reference_lesarten(n) else {
                continue;
            };
            if !les
                .iter()
                .any(|(num, gen)| liste::rel_fits(r.text, num, gen))
            {
                continue;
            }
            if !empty_in_between(ctx, &w[j - 1], r) {
                continue;
            }
            if !no_np_start(r, &w[j + 1]) {
                continue;
            }
            let rest = &w[j + 1..];
            let Some(letztes) = rest.last() else { continue };
            // Verbletzt: genau ein finites Wort, und zwar am Teilsatzende.
            let finite_without_inf = rest
                .iter()
                .filter(|x| x.any_finite() && !x.has_tag(|y| y.starts_with("VER:INF")))
                .count();
            let inf_modal = letztes
                .has_tag(|x| x.starts_with("VER:MOD:") || x.starts_with("VER:AUX:"))
                && rest.len() >= 2
                && rest[rest.len() - 2].has_tag(|x| x.starts_with("VER:INF"))
                && rest.iter().filter(|x| x.any_finite()).count() <= 2;
            if !(rest.iter().filter(|x| x.any_finite()).count() == 1
                || (inf_modal && finite_without_inf == 1))
                || !letztes.any_finite()
                || letztes.first_upper()
            {
                continue;
            }
            let davor = rest.len().checked_sub(2).and_then(|k| rest.get(k));
            let end_ok = finit_clear(letztes)
                || inf_modal
                || davor.is_some_and(|d| {
                    d.has_tag(|x| {
                        x.starts_with("PA2") || x.starts_with("VER:PA2") || x.starts_with("VER:INF")
                    }) || (personal_nom(d) && verb_fits(letztes, pron_pn(&lowercase(d.text))))
                });
            if !end_ok {
                continue;
            }
            // Keine Konjunktion oder Fragewort im Rest, keine flektierten Attribute (Nominalgruppe mit Artikel-Lesart).
            if rest[..rest.len() - 1].iter().enumerate().any(|(k, x)| {
                einleiter(x)
                    || (flektiertes_attribut(x)
                        && !x.has_tag(|y| y.starts_with("PA2"))
                        && !attribut_in_pp(rest, k))
            }) {
                continue;
            }
            // Der Hauptsatz: Verb davor (finit) oder in einem folgenden Teil.
            let haupt_davor = w[..ni].iter().any(finit_w);
            let haupt_danach = t.boundary == Boundary::Comma
                && teile
                    .get(ti + 1)
                    .is_some_and(|nt| nt.words.iter().any(|x| x.any_finite()));
            if !(haupt_davor || haupt_danach) {
                continue;
            }
            // Ein vorhandener Hinweis von KOMMA-0001 an dieser Stelle wird durch den Fehler ersetzt; ein Fehler bleibt.
            let ins = n.end;
            if let (Some(r1), Some(r2)) = (
                rule_index("OG-DE-KOMMA-0001"),
                rule_index("OG-DE-KOMMA-0002"),
            ) {
                if ctx.out.iter().any(|f| {
                    f.insertion == ins && ((f.rule == r1 && f.kind != Kind::Hint) || f.rule == r2)
                }) {
                    continue;
                }
                ctx.out
                    .retain(|f| !(f.insertion == ins && f.rule == r1 && f.kind == Kind::Hint));
            }
            let struktur = if praepositional {
                "prepositional"
            } else {
                "relative"
            };
            let evidence = vec![
                ev("anchor", n.text),
                ev("pronoun", r.text),
                ev("verb", letztes.text),
                ev("expected", "comma"),
                ev("structure", struktur),
            ];
            finding_word(ctx, ID_0064, n, SICHER, evidence);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0065

fn but_without_komma(ctx: &mut Ctx, teile: &[Part]) {
    for t in teile {
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        for i in 2..w.len() - 1 {
            let x = &w[i];
            if x.declared
                || x.first_upper()
                || !matches!(x.text, "aber" | "jedoch")
                || !x.has_tag(|y| y.starts_with("KON"))
            {
                continue;
            }
            let p = &w[i - 1];
            if p.declared || p.truncated || !empty_in_between(ctx, p, x) {
                continue;
            }
            let right = &w[i + 1..];
            let left = &w[..i];
            // Nebensatz davor oder Frage: nicht zuständig
            if left.iter().any(|y| einleiter(y) || relativform(y)) {
                continue;
            }
            // (a) eigener Hauptsatz: Subjekt-Nominalgruppe (Possessiv/Artikel + Nomen) und finites Verb
            let mut haupt = false;
            if left.iter().any(finit_w)
                && !finit_clear(p)
                && p.an
                    .iter()
                    .all(|a| !a.tag.starts_with("PRP") && !a.tag.starts_with("ART"))
            {
                if let Some(e) = hilfe::np_end(right, 0) {
                    if e >= 2 && hilfe::artikel(&right[0]) && !right[0].first_upper() {
                        if let Some(v) = right.get(e) {
                            let paare = hilfe::np_pairs(right, 0, e);
                            let nom = paare
                                .iter()
                                .any(|(kasus, num)| *kasus == "NOM" && verb3(v, num));
                            // Inversion „hat die Frau aber …“ ausgeschlossen: das Wort vor aber ist kein Subjekt nach finitem Verb.
                            let invers = (hilfe::head(p) || personal_nom(p))
                                && w[..i - 1].iter().rev().take(3).any(finit_clear);
                            // Ein Verb mit Partizipform (versagte) steht nur am Teilsatzende.
                            let ende_ok = !v
                                .has_tag(|y| y.starts_with("PA2") || y.starts_with("PA1"))
                                || e + 1 == right.len();
                            if nom
                                && finit_w(v)
                                && !v.first_upper()
                                && !invers
                                && hilfe::substantiv(&right[e - 1])
                                && ende_ok
                            {
                                haupt = true;
                            }
                        }
                    }
                }
            }
            // (b) zwei prädikative Adjektive. F12 (rule version 2): an adverbial of the sentence is no member of the pair („momentan aber
            // langsam“), as in OG-DE-KOMMA-0043, behind which this rule runs.
            let adj = right.len() == 1
                && adj_raw(p)
                && adj_raw(&right[0])
                && left.iter().any(finit_w)
                && predicate_member(p) != Member::No;
            if haupt || adj {
                let struktur = if haupt { "hauptsatz" } else { "adjektivpaar" };
                let evidence = vec![
                    ev("anchor", p.text),
                    ev("conjunction", x.text),
                    ev("expected", "comma"),
                    ev("structure", struktur),
                ];
                finding_word(
                    ctx,
                    ID_0065,
                    p,
                    if haupt { SICHER } else { WAHRSCHEINLICH },
                    evidence,
                );
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0066

/// Ende einer Nominalgruppe ab s: [Begleiter | Adjektiv | Zahlwort]* Kopf (Substantiv, Eigenname oder unbekanntes Großwort).
fn np_end_tol(w: &[Wd], s: usize) -> Option<usize> {
    let mut k = s;
    while w.get(k).is_some_and(|x| {
        !x.first_upper()
            && (hilfe::artikel(x) || hilfe::adjektiv(x) || x.has_tag(|t| t.starts_with("PRO:IND")))
    }) {
        k += 1;
    }
    let kopf = w.get(k)?;
    if hilfe::substantiv(kopf) || hilfe::eigenname(kopf) || nomen_unknown(kopf) {
        Some(k + 1)
    } else {
        None
    }
}

fn apposition_end(ctx: &mut Ctx, teile: &[Part]) {
    if teile.len() < 2 {
        return;
    }
    let (prev, t) = (&teile[0], &teile[1]);
    if prev.boundary != Boundary::Comma {
        return;
    }
    // Erster Teil: Name oder Titel + Name oder Nominalgruppe, ohne finites Verb, höchstens drei Wörter.
    if prev.words.is_empty()
        || prev.words.len() > 3
        || prev
            .words
            .iter()
            .any(|x| finit_clear(x) || !x.first_upper())
    {
        return;
    }
    // Der Kopf des ersten Teils ist ein Name (Eigenname, deklariertes oder unbekanntes Großwort), kein Gattungsnomen mit Artikel („Eine Hand, ein Arm …“).
    let title = prev.words.len() >= 2 && mengennomen(prev.words[0].text);
    if !prev.words.last().is_some_and(|x| {
        x.declared
            || x.has_tag(|t| t.starts_with("EIG"))
            || (x.an.is_empty() && nomen_unknown(x) && (title || prev.words.len() == 1))
    }) || matches!(
        prev.words[0].text,
        "Ein" | "Eine" | "Einen" | "Einem" | "Einer"
    ) {
        return;
    }
    let w = t.words;
    if w.len() < 4 {
        return;
    }
    // Unbestimmter Artikel im Nominativ: ein/eine.
    if !matches!(w[0].text, "ein" | "eine") {
        return;
    }
    let Some(mut e) = np_end_tol(w, 1) else {
        return;
    };
    if e < 2 {
        return;
    }
    let mut pp = 0;
    while w.get(e).is_some_and(|x| {
        !x.declared
            && x.has_tag(|t| t.starts_with("PRP"))
            && !x.has_tag(|t| {
                t.starts_with("SUB")
                    || t.starts_with("ART")
                    || t.starts_with("PRO")
                    || t.starts_with("VER")
            })
    }) && pp < 2
    {
        let Some(e2) = np_end_tol(w, e + 1) else {
            break;
        };
        e = e2;
        pp += 1;
    }
    let Some(v) = w.get(e) else { return };
    if !finit_lose(v) || v.first_upper() || !verb3(v, "SIN") {
        return;
    }
    if w[..e].iter().any(finit_clear) || w[..e].iter().any(einleiter) {
        return;
    }
    let anker = &w[e - 1];
    if !empty_in_between(ctx, anker, v) {
        return;
    }
    let evidence = vec![
        ev("anchor", anker.text),
        ev("verb", v.text),
        ev("expected", "comma"),
        ev("structure", "apposition"),
    ];
    finding_word(ctx, ID_0066, anker, WAHRSCHEINLICH, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0067

/// GENRE: question words and interrogative adverbs (Wann haben Sie ...?, Wo waren Sie ...?), lower case.
const QUESTION_WORDS: &[&str] = &[
    "wann",
    "wo",
    "wie",
    "was",
    "wer",
    "wen",
    "wem",
    "wessen",
    "warum",
    "wieso",
    "weshalb",
    "weswegen",
    "wozu",
    "wofür",
    "womit",
    "wohin",
    "woher",
    "wodurch",
    "worauf",
    "woran",
    "inwiefern",
    "wieviel",
    "wieviele",
    "welche",
    "welcher",
    "welches",
    "welchen",
    "welchem",
];

fn vokativ(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    vokativ_eingeschoben(ctx, teile);
    for (ti, t) in teile.iter().enumerate() {
        if ti > 0
            && !matches!(
                teile[ti - 1].boundary,
                Boundary::Colon | Boundary::Quote | Boundary::SentenceEnd | Boundary::Dash
            )
        {
            continue;
        }
        let w = t.words;
        if w.len() < 3 {
            continue;
        }
        let mut idx = 0;
        let mut greeting = false;
        if matches!(
            &*lowercase(w[0].text),
            "hi" | "hallo" | "hey" | "moin" | "servus"
        ) {
            greeting = true;
            idx = 1;
        }
        let mut titel = false;
        if w.get(idx)
            .is_some_and(|x| matches!(&*lowercase(x.text), "herr" | "frau" | "fräulein"))
        {
            titel = true;
            idx += 1;
        }
        let Some(name) = w.get(idx) else { continue };
        // GENRE: a question word is no vocative, even if the lexicon does not know it (interrogation protocol after "Frage:").
        if QUESTION_WORDS.contains(&&*lowercase(name.text)) {
            continue;
        }
        let name_ok = name.first_upper()
            && !finit_clear(name)
            && (name.declared
                || name.has_tag(|x| x.starts_with("EIG"))
                || name.an.is_empty()
                || (titel && !name.has_tag(|x| x.starts_with("VER"))));
        if !name_ok
            || (!greeting
                && !titel
                && !(name.declared
                    || name.has_tag(|x| x.starts_with("EIG"))
                    || nomen_unknown(name)))
        {
            continue;
        }
        let (Some(v), Some(s)) = (w.get(idx + 1), w.get(idx + 2)) else {
            continue;
        };
        if v.first_upper() || !verb_possible(v) {
            continue;
        }
        let ls = lowercase(s.text);
        let fits = match &*ls {
            "du" => verb_person(v, b'2', "SIN"),
            "sie" => s.text == "Sie" && verb_person(v, b'3', "PLU"),
            _ => false,
        };
        if !fits || !empty_in_between(ctx, name, v) {
            continue;
        }
        // Ohne Grußwort kann der Name auch ein vorangestelltes Objekt sein: dann zählt nur Frage- oder Ausrufesatz ohne Modalverb.
        if !greeting {
            let Some((_, tok)) = closing_token(ctx, seg, t) else {
                continue;
            };
            if !matches!(tok_text(ctx, &tok), "?" | "!") || v.has_tag(|x| x.starts_with("VER:MOD:"))
            {
                continue;
            }
        }
        let evidence = vec![
            ev("anchor", name.text),
            ev("verb", v.text),
            ev("pronoun", s.text),
            ev("expected", "comma"),
            ev("structure", "vokativ"),
        ];
        finding_word(ctx, ID_0067, name, WAHRSCHEINLICH, evidence);
    }
}

/// Anrede (Herr/Frau + Name) im Satzinneren, die den Verbzusatz vom Verb trennt: „Hören Sie, Herr Hahn doch mal zu“. Der zweite Teilsatz hat kein
/// finites Verb und endet mit dem Verbzusatz des finiten Verbs im ersten Teilsatz; zwischen Name und Zusatz stehen nur Adverbien und Partikeln.
fn vokativ_eingeschoben(ctx: &mut Ctx, teile: &[Part]) {
    for k in 1..teile.len() {
        let (prev, t) = (&teile[k - 1], &teile[k]);
        if prev.boundary != Boundary::Comma {
            continue;
        }
        let w = t.words;
        if w.len() < 4
            || w.iter()
                .any(|x| x.any_finite() && !x.has_tag(|y| y == "ZUS"))
        {
            continue;
        }
        if !matches!(&*lowercase(w[0].text), "herr" | "frau" | "fräulein") || !w[0].first_upper() {
            continue;
        }
        let name = &w[1];
        // Nach Herr/Frau ist jedes großgeschriebene Wort ein Name („Hahn“ trägt im Lexikon eine Nomenlesart).
        if !name.first_upper() || finit_clear(name) {
            continue;
        }
        let Some(letzt) = w.last() else { continue };
        if letzt.first_upper()
            || !letzt.has_tag(|x| x == "ZUS")
            || letzt.has_tag(|x| x.starts_with("SUB") || x.starts_with("ADJ"))
        {
            continue;
        }
        let middle = &w[2..w.len() - 1];
        if middle.is_empty()
            || !middle.iter().all(|x| {
                !x.first_upper()
                    && (pure_adverb(x)
                        || matches!(
                            &*lowercase(x.text),
                            "doch"
                                | "mal"
                                | "bitte"
                                | "nun"
                                | "schon"
                                | "ja"
                                | "eben"
                                | "halt"
                                | "einmal"
                                | "also"
                                | "aber"
                        ))
            })
        {
            continue;
        }
        // Im ersten Teilsatz steht das finite Verb in Erststellung mit Sie/du.
        let v = &prev.words;
        if v.len() < 2 || !finit_w(&v[0]) {
            continue;
        }
        if !(personal_nom(&v[1]) || v[1].text == "Sie") {
            continue;
        }
        if !empty_in_between(ctx, &w[0], name) {
            continue;
        }
        let evidence = vec![
            ev("anchor", name.text),
            ev("verb", v[0].text),
            ev("expected", "comma"),
            ev("structure", "vokativ-eingeschoben"),
        ];
        finding_word(ctx, ID_0067, name, WAHRSCHEINLICH, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0068

fn semikolon(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, teile: &[Part]) {
    for k in 0..teile.len().saturating_sub(1) {
        let (a, b) = (&teile[k], &teile[k + 1]);
        if a.boundary != Boundary::Semicolon || a.ende == u32::MAX {
            continue;
        }
        let Some(tok) = seg.tokens.get(a.ende as usize).copied() else {
            continue;
        };
        if tok_text(ctx, &tok) != ";" {
            continue;
        }
        // Gliederung durch Kommas davor: Semikolon trennt Gruppen, keine Befunde.
        if k >= 1 && teile[k - 1].boundary == Boundary::Comma {
            continue;
        }
        let bw = b.words;
        let Some(f) = bw.first() else { continue };
        if f.declared || f.first_upper() {
            continue;
        }
        let lf = lowercase(f.text);
        // (1) Subjunktion in direkter Rede (außerhalb der Rede macht das KOMMA-0017)
        if (a.rede || b.rede)
            && matches!(
                &*lf,
                "weil"
                    | "dass"
                    | "obwohl"
                    | "obgleich"
                    | "damit"
                    | "nachdem"
                    | "bevor"
                    | "falls"
                    | "sodass"
                    | "sobald"
                    | "solange"
                    | "sofern"
                    | "soweit"
                    | "ehe"
                    | "indem"
            )
        {
            let evidence = vec![
                ev("anchor", ";"),
                ev("conjunction", f.text),
                ev("expected", "comma"),
                ev("structure", "subjunktion"),
            ];
            finding_token(ctx, ID_0068, &tok, ",", WAHRSCHEINLICH, evidence);
            continue;
        }
        // (1b) Subjunktion, die KOMMA-0017 nicht abdeckt (bis, ob, da, als …): der Nebensatz schließt den Satz ab (kein Hauptsatz danach) und endet mit dem finiten Verb.
        if f.has_tag(|x| x.starts_with("KON:UNT"))
            && matches!(b.boundary, Boundary::SentenceEnd | Boundary::Quote)
            && !matches!(
                &*lf,
                "weil"
                    | "dass"
                    | "obwohl"
                    | "obgleich"
                    | "damit"
                    | "nachdem"
                    | "bevor"
                    | "falls"
                    | "sodass"
                    | "sobald"
                    | "solange"
                    | "sofern"
                    | "soweit"
                    | "ehe"
                    | "indem"
                    | "wenn"
            )
            && bw.len() >= 3
            && bw
                .last()
                .is_some_and(|l| l.any_finite() && !l.first_upper())
            && bw
                .iter()
                .filter(|x| x.any_finite() && !x.has_tag(|y| y.starts_with("VER:INF")))
                .count()
                <= 1
            && a.words.iter().any(finit_clear)
        {
            let evidence = vec![
                ev("anchor", ";"),
                ev("conjunction", f.text),
                ev("expected", "comma"),
                ev("structure", "subjunktion"),
            ];
            finding_token(ctx, ID_0068, &tok, ",", WAHRSCHEINLICH, evidence);
            continue;
        }
        // (2) Relativsatz: Relativform, danach kein Nominalgruppenbeginn, Teilsatz endet mit finitem Verb, nichts anderes finit
        if relativform(f)
            && bw.get(1).is_some_and(|n| no_np_start(f, n))
            && bw
                .last()
                .is_some_and(|l| verb_possible(l) && !l.first_upper())
            && bw.iter().filter(|x| x.any_finite()).count() == 1
            && !bw
                .iter()
                .enumerate()
                .skip(1)
                .any(|(k, x)| flektiertes_attribut(x) && !attribut_in_pp(&bw[1..], k - 1))
            && a.words.iter().any(finit_clear)
        {
            let evidence = vec![
                ev("anchor", ";"),
                ev("conjunction", f.text),
                ev("expected", "comma"),
                ev("structure", "relativ"),
            ];
            finding_token(ctx, ID_0068, &tok, ",", WAHRSCHEINLICH, evidence);
            continue;
        }
        // (3) fortgesetztes Prädikat: „; und bitten um …“ (kein neues Subjekt nach und, vor dem Semikolon ein Satz mit finitem Verb)
        if lf == "und" || lf == "oder" {
            if let Some(v) = bw.get(1) {
                if !v.first_upper()
                    && v.any_finite()
                    && !personal_nom(v)
                    && !v.has_tag(|x| x.starts_with("SUB") || x.starts_with("ART"))
                    && a.words.iter().any(finit_w)
                    && bw.len() >= 3
                {
                    let evidence = vec![
                        ev("anchor", ";"),
                        ev("conjunction", f.text),
                        ev("expected", "none"),
                        ev("structure", "praedikat-fortsetzung"),
                    ];
                    if let Some(rule) = rule_index(ID_0068) {
                        if !ctx
                            .out
                            .iter()
                            .any(|g| g.start < tok.end && g.end > tok.start)
                        {
                            ctx.push(Finding {
                                rule,
                                start: tok.start,
                                end: tok.end,
                                insertion: NO_INSERTION,
                                related: Vec::new(),
                                repl: vec![Replacement {
                                    value: String::new(),
                                    safety: EditSafety::SuggestOnly,
                                }],
                                konfidenz: WAHRSCHEINLICH,
                                evidence,
                            });
                        }
                    }
                }
            }
            continue;
        }
        // (4) Frage nach dem Semikolon: eigener Satz („; ist es wirklich so spät?“)
        if bw.len() >= 3
            && f.any_finite()
            && bw.get(1).is_some_and(personal_nom)
            && satz.terminal == u32::from('?')
            && b.boundary == Boundary::SentenceEnd
            && a.words.iter().any(finit_w)
        {
            let Some(l) = a.words.last() else { continue };
            let mut gross = String::new();
            let mut cs = f.text.chars();
            if let Some(c0) = cs.next() {
                gross.extend(c0.to_uppercase());
                gross.push_str(cs.as_str());
            }
            let wert = format!("{}. {}", l.text, gross);
            let Some(rule) = rule_index(ID_0068) else {
                continue;
            };
            if ctx.out.iter().any(|g| g.start < f.end && g.end > l.start) {
                continue;
            }
            let evidence = vec![
                ev("anchor", ";"),
                ev("expected", "period"),
                ev("structure", "frage"),
            ];
            ctx.push(Finding {
                rule,
                start: l.start,
                end: f.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: wert,
                    safety: EditSafety::MultiToken,
                }],
                konfidenz: WAHRSCHEINLICH,
                evidence,
            });
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0069

/// Tags der kleingeschriebenen Form des Wortes (Lexikonabfrage).
fn klein_tags(ctx: &Ctx, w: &Wd) -> Vec<String> {
    let mut klein = String::new();
    let mut cs = w.text.chars();
    if let Some(c) = cs.next() {
        klein.extend(c.to_lowercase());
        klein.push_str(cs.as_str());
    }
    let a = ctx.lex.analyze(&klein, false, ctx.region);
    a.candidates.iter().map(|c| c.tag.to_string()).collect()
}

/// F5b: the words from the capitalised word `w[i]` on hold a predicate of their own, so that they can be a sentence (RW 2024 § 67:
/// the full stop closes an independent sentence; a part without a finite verb of its own is none). A predicate is a verb form
/// without an infinitive reading, or a form that is also an infinitive with its own nominative subject directly before or behind
/// it („Dann kommen sie“). A form behind „zu“ is never one („viel zu tun“), and the bare infinitive of a verbal bracket is none
/// („Er will Heute kommen.“). `start_tags` are the readings of the capitalised word in lower case.
fn own_predicate_behind(w: &[Wd], i: usize, start_tags: &[String]) -> bool {
    let subject_at = |k: usize| -> bool {
        if k == i {
            return start_tags.iter().any(|tag| tags::subject_at_tag(tag));
        }
        w.get(k).is_some_and(|x| {
            x.declared
                || x.has_tag(tags::subject_at_tag)
                || (x.first_upper()
                    && x.has_tag(|t| t.starts_with("SUB:NOM") || t.starts_with("EIG:NOM")))
        })
    };
    (i + 1..w.len()).any(|k| {
        let verb = &w[k];
        if w[k - 1].text == "zu" || !verb_possible(verb) {
            return false;
        }
        finit_lose(verb) || subject_at(k - 1) || subject_at(k + 1)
    })
}

fn satzende_fehlt(ctx: &mut Ctx, teile: &[Part]) {
    for t in teile {
        let w = t.words;
        if w.len() < 4 {
            continue;
        }
        for i in 2..w.len() {
            let x = &w[i];
            if x.declared
                || x.truncated
                || x.elided
                || x.number
                || !x.first_upper()
                || x.text.chars().count() < 2
            {
                continue;
            }
            // Höflichkeitsformen und die großgeschriebene Anrede im Brief („Du“, „Dich“, „Euch“) sind mitten im Satz groß.
            if matches!(
                &*lowercase(x.text),
                "sie"
                    | "ihr"
                    | "ihre"
                    | "ihren"
                    | "ihrem"
                    | "ihrer"
                    | "ihres"
                    | "ihnen"
                    | "du"
                    | "dich"
                    | "dir"
                    | "dein"
                    | "deine"
                    | "deinen"
                    | "deinem"
                    | "deiner"
                    | "deines"
                    | "euch"
                    | "euer"
                    | "eure"
                    | "euren"
                    | "eurem"
                    | "eurer"
                    | "eures"
            ) {
                continue;
            }
            // Das Wort ist kein Nomen, kein Name und keine Abkürzung.
            if x.has_tag(|y| y.starts_with("SUB") || y.starts_with("EIG"))
                || x.text.chars().all(|c| c.is_uppercase())
            {
                continue;
            }
            let tags_k = klein_tags(ctx, x);
            if tags_k.is_empty() {
                continue;
            }
            // Funktionswort (Artikel, Pronomen, Adverb, Konjunktion) oder unflektiertes Adjektiv in Adverbfunktion mit Verb unmittelbar danach („Plötzlich war es …“).
            let funktionswort = tags_k.iter().all(|y| {
                y.starts_with("ART:")
                    || y.starts_with("PRO:")
                    || y.starts_with("ADV")
                    || y.starts_with("KON:NEB")
                    || y.starts_with("NEG")
            });
            let adverbial = tags_k
                .iter()
                .all(|y| y.starts_with("ADJ:PRD") || y.starts_with("ADV"))
                && w.get(i + 1)
                    .is_some_and(|v| finit_clear(v) && !v.first_upper())
                && !mengennomen(w[i - 1].text);
            if !(funktionswort || adverbial) {
                continue;
            }
            let p = &w[i - 1];
            if p.declared || p.number || !empty_in_between(ctx, p, x) {
                continue;
            }
            // Das Wort davor kann einen Satz beenden (ein Verbzusatz wie „ab“, „an“, „ein“ beendet ihn).
            if !p.first_upper()
                && !p.has_tag(|y| y == "ZUS")
                && p.has_tag(|y| {
                    y.starts_with("ART")
                        || y.starts_with("KON")
                        || y.starts_with("PRP")
                        || y.starts_with("PRO:POS")
                        || y.starts_with("PRO:DEM")
                        || y.starts_with("PRO:IND")
                })
            {
                continue;
            }
            if p.text == "zu"
                || (p.has_tag(|y| y.starts_with("ADJ:") && !y.starts_with("ADJ:PRD"))
                    && !p.has_tag(|y| y.starts_with("ADJ:PRD")))
            {
                continue;
            }
            // Titelzeilen: viele Großwörter in Folge
            let mut run = 0;
            let mut j = i;
            while j > 0 && w[j - 1].first_upper() {
                run += 1;
                j -= 1;
            }
            if run >= 3 {
                continue;
            }
            // neuer Satz: danach ein eigenes Prädikat (F5b, Regelversion 2); davor ein Satz (finites Verb) oder mindestens drei Wörter ohne Konjunktion
            if !own_predicate_behind(w, i, &tags_k) {
                continue;
            }
            if !(w[..i].iter().any(finit_w)
                || (i >= 3 && !w[..i].iter().any(|y| y.has_tag(|z| z.starts_with("KON")))))
            {
                continue;
            }
            let evidence = vec![
                ev("anchor", p.text),
                ev("subject", x.text),
                ev("expected", "period"),
                ev("structure", "satzende"),
            ];
            finding_after(ctx, ID_0069, p, ".", WAHRSCHEINLICH, evidence);
            break;
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0070

fn entscheidungsfrage(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    for (ti, t) in teile.iter().enumerate() {
        if ti > 0
            && !matches!(
                teile[ti - 1].boundary,
                Boundary::Quote | Boundary::SentenceEnd | Boundary::Colon
            )
        {
            continue;
        }
        if !matches!(t.boundary, Boundary::SentenceEnd | Boundary::Quote) {
            continue;
        }
        let w = t.words;
        if w.len() < 3 {
            continue;
        }
        let Some((_, tok)) = closing_token(ctx, seg, t) else {
            continue;
        };
        if tok_text(ctx, &tok) != "." {
            continue;
        }
        // Echter Satzanfang (nicht nach Komma, Auslassungspunkten oder Gedankenstrich); in direkter Rede muss die Frage die ganze Anführung sein.
        let (anfang, anfuehrung) = satzanfang_before(ctx.text, w[0].start);
        if !anfang {
            continue;
        }
        if anfuehrung {
            let nach = ctx
                .text
                .get(tok.end as usize..)
                .unwrap_or("")
                .chars()
                .next();
            if !matches!(nach, Some('“' | '”' | '«' | '»' | '‘' | '’' | '"')) {
                continue;
            }
        }
        // Verberst-Aussage als Antwort: „War er nicht.“, „Kann man nicht wissen.“
        if w.last().is_some_and(|l| {
            matches!(
                &*lowercase(l.text),
                "nicht"
                    | "nie"
                    | "auch"
                    | "noch"
                    | "schon"
                    | "mehr"
                    | "wissen"
                    | "mir"
                    | "dir"
                    | "ja"
                    | "doch"
            )
        }) {
            continue;
        }
        let v = &w[0];
        // Finite indikativische Lesart (kein reiner Konjunktiv), Hilfs- oder Modalverb bzw. 2. Person Singular auf -st.
        let fin: Vec<tags::Fin> = v.an.iter().filter_map(|a| tags::finite(&a.tag)).collect();
        if fin.is_empty() || fin.iter().all(|f| f.tense == "KJ1" || f.tense == "KJ2") {
            continue;
        }
        let hilfs = v.has_tag(|x| x.starts_with("VER:AUX:") || x.starts_with("VER:MOD:"));
        let s = &w[1];
        let ls = lowercase(s.text);
        let subjekt = match &*ls {
            "du" => fin.iter().any(|f| f.person == b'2' && f.number == "SIN"),
            "er" | "es" | "man" => fin.iter().any(|f| f.person == b'3' && f.number == "SIN"),
            "sie" if s.text != "Sie" => fin.iter().any(|f| f.person == b'3'),
            "sie" => {
                fin.iter().any(|f| f.person == b'3' && f.number == "PLU")
                    && w.get(2).is_some_and(|y| {
                        pure_adverb(y)
                            || y.has_tag(|z| z.starts_with("ART") || z.starts_with("PRO:POS"))
                    })
            }
            "jemand" | "niemand" => fin.iter().any(|f| f.person == b'3' && f.number == "SIN"),
            _ => false,
        };
        let np_subjekt = !subjekt
            && hilfe::artikel(s)
            && !s.first_upper()
            && hilfe::np_end(w, 1).is_some_and(|e| {
                e >= 3
                    && hilfe::substantiv(&w[e - 1])
                    && hilfe::np_pairs(w, 1, e).iter().any(|(kasus, num)| {
                        *kasus == "NOM" && fin.iter().any(|f| f.person == b'3' && f.number == *num)
                    })
            });
        if !(subjekt || np_subjekt) {
            continue;
        }
        let du_st = &*ls == "du" && v.text.to_lowercase().ends_with("st");
        if !(hilfs || du_st) {
            continue;
        }
        // QG5 M3 (Version 3): Vorfeldellipse („Hatte er oft.“): Subjekt keine Anrede in der 2. Person, dem Verb fehlt eine vom Valenzrahmen
        // verlangte Ergänzung, der vorangehende Satz liefert den Bezug (vorfeld_ellipse.rs).
        let second_person_address = &*ls == "du" || s.text == "Sie";
        if !second_person_address {
            let rest_start = if subjekt {
                2
            } else {
                hilfe::np_end(w, 1).unwrap_or(w.len())
            };
            if is_forefield_ellipsis(ctx, seg, v, w.get(rest_start..).unwrap_or(&[]), w[0].start) {
                continue;
            }
        }
        // Ein weiteres finites Wort im Satz deutet auf einen Konditionalsatz mit Hauptsatz („Ist der Weg frei gehen wir los“).
        if w[2..].iter().any(|y| {
            finit_clear(y)
                || (personal_nom(y)
                    && matches!(
                        &*lowercase(y.text),
                        "ich" | "du" | "er" | "wir" | "ihr" | "man"
                    ))
        }) {
            continue;
        }
        // Modalpartikeln deuten auf einen Aussagesatz in Verberststellung.
        if w.iter().any(|y| {
            matches!(
                &*lowercase(y.text),
                "doch" | "ja" | "eben" | "halt" | "nun" | "wohl" | "nur" | "bloß" | "wenigstens"
            )
        }) {
            continue;
        }
        if w.iter().any(|y| {
            y.has_tag(|t| t.starts_with("KON:UNT"))
                || crate::rules::lists::has(crate::rules::lists::INTERROGATIVES, &lowercase(y.text))
        }) {
            continue;
        }
        // QG2: Eine Verneinung im Satz mit Verb am Anfang ohne Fragezeichen ist meist eine umgangssprachliche Aussage mit
        // Vorfeld-Ellipse („Kann man nicht meckern.“, „Hat man nicht gesehen.“): Aussage und Frage sind hier nicht zu trennen, es
        // gibt keinen sicheren Befund zur Fragesatz-Interpunktion (Präzision vor Recall).
        if w.iter().any(|y| {
            let klein = lowercase(y.text);
            matches!(
                &*klein,
                "nicht" | "nie" | "niemals" | "nimmer" | "nirgends" | "nirgendwo"
            ) || klein.starts_with("kein")
        }) {
            continue;
        }
        let evidence = vec![
            ev("anchor", v.text),
            ev("expected", "question"),
            ev("structure", "entscheidungsfrage"),
        ];
        finding_token(ctx, ID_0070, &tok, "?", WAHRSCHEINLICH, evidence);
    }
}
