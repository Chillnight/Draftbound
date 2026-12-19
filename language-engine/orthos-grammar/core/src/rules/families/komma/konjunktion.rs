// W7-GrammatikEngine: Familie KOMMA, Konjunktionskommas OG-DE-KOMMA-0004 (Komma vor dem einleitenden Ausdruck eines
// Nebensatzes fehlt) und OG-DE-KOMMA-0005 (Komma nach dem verbletzten Nebensatz vor dem Hauptsatzverb fehlt), vorbehaltlich C0.
// Teilaufgabe M3-D7. Grundlagen: Q-N01 RW2024 § 73 E1 (Z. 13788–13830: finite Nebensätze mit und ohne einleitenden Ausdruck
// werden mit Komma abgegrenzt; eingeschobener Nebensatz links und rechts), 2.5.1 (Z. 14412–14446: „je nachdem“ mit ob-Satz).
// Einleitende Ausdrücke: einleitende Konjunktion (Lesart KON:UNT), „ohne dass“, „je nachdem“ und Fragewort (INTERROGATIVES)
// nach einem fragegebenden Verb (indirekter Fragesatz). Befund nur bei Verbletzt-Nachweis: genau ein finites Wort im
// Nebensatz (f > Beginn), nach dem der Teilsatz endet oder ein eindeutig finites Hauptsatzverb folgt. Endet der Teilsatz
// an einer Form mit zusätzlicher Infinitivlesart (Plural „zahlen“), trägt sie nur mit einem Subjekt davor und nicht nach
// „zu“. Konjunktion oder Fragewort im Nebensatz, Koordination nach dem Verb und mehrdeutige Lesarten ergeben keinen
// Befund. Komplexität je Teilsatz O(w).
// F14-K (OG-DE-KOMMA-0004 version 5): the question word also behind a subject pronoun directly behind the verb and behind seven added verbs
// (fragegebend_links_f14), with the conditions of added_branch_silent (no AcI behind `sehen`/`hören`, KOMMA-0041's „wie“ point, no
// coordinator before the finite word or at the clause start).
use super::hilfe;
use super::liste_m3 as m3;
use super::lowercase;
use super::p18b;
use super::{finding_word, Part};
use crate::contract::Boundary;
use crate::rules::clause::{clearly_finite, takes_infinitive};
use crate::rules::families::teilkette;
use crate::rules::lists;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-IDs (Index zur Laufzeit über rule_index, nie fest).
pub const ID_0004: &str = "OG-DE-KOMMA-0004";
pub const ID_0005: &str = "OG-DE-KOMMA-0005";
/// Konfidenzen (Tausendstel): Likely. Die Schwelle 800 trennt Likely von Ambiguous (rules::certainty_of).
/// GLP1-016 (K4) und GLP1-017 (K5): sicherer Teilzweig für die eindeutigen Konjunktionen (900), Rest 850 (Kennung).
const KONF_0004: u16 = 850;
const KONF_0005: u16 = 850;
const KONF_SICHER: u16 = 900;

/// GLP1-016/017: einleitende Konjunktion, deren Nebensatzlesart eindeutig ist (§ 73 E1).
fn sichere_konjunktion(text: &str) -> bool {
    matches!(text, "dass" | "daß" | "weil" | "obwohl" | "damit" | "ob")
}
/// Feste Vorworte, vor denen kein Komma steht (wie D1 fixed_introducer): „egal ob“, „immer wenn“, „kaum dass“ …
const FESTE_VORWORTE: &[&str] = &["egal", "immer", "jedesmal", "kaum", "auf", "o"];
/// Adverbien, die mit der folgenden Konjunktion eine Einheit bilden („kurz bevor“, „eben wenn“): kein Komma davor.
/// „just als“ ist ein Grenzfall und bleibt ohne Befund (Opus 2026-10-19, Punkt 3).
const ADVERB_VORWORTE: &[&str] = &[
    "bald",
    "eben",
    "gleich",
    "just",
    "kurz",
    "lange",
    "sofort",
    "unmittelbar",
    "wenig",
];
/// Wortarttags, mit denen ein Subjekt des Nebensatzes beginnt (Artikel, Personal-, Demonstrativ- und Indefinitpronomen,
/// Substantiv, Eigenname).
const SUBJEKT_TAGS: &[&str] = &["ART", "PRO:PER", "PRO:DEM", "PRO:IND", "SUB", "EIG"];

/// Einleitender Ausdruck eines Nebensatzes: Anker (Wortindex, hinter dem das Komma steht), erstes Wort des Nebensatzes,
/// Bezeichnung für die Erklärung und Struktur.
struct Introduction {
    anker: usize,
    start: usize,
    text: String,
    struktur: &'static str,
    /// F14-K (version 5): the index of the verb that `fragegebend_links_f14` found; None for every branch of version 4.
    added_verb: Option<usize>,
}

/// Prüft die Teilsätze eines Satzes auf Konjunktionskommas (0004) und Nebensatzabschlüsse (0005). O(w) je Teilsatz.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    // P3b (K4): der Nebensatz ist eine Teilsatzkette (Relativsatz-, Strich- und Koordinationseinschübe, teilkette.rs).
    let members: Vec<teilkette::Member<'_, '_>> = parts
        .iter()
        .map(|t| (t.words.iter().collect(), t.boundary))
        .collect();
    for (ci, part) in parts.iter().enumerate() {
        let w = &part.words;
        // P2b (K4, Modus PA nach DIREKTE-REDE-LEITFADEN §2): Teilsätze in direkter Rede werden geprüft; Fragmente ohne finites
        // Verb und Aposiopesen bleiben über die Verbletzt-Bedingung ohne Befund.
        if w.is_empty() {
            continue;
        }
        // GLP1-004/-005 (Runde 2): beginnt der Teilsatz nach einem Komma, ist die Kommastelle vor dem Anker bereits gesetzt
        // („Das Überlieferte, namentlich wenn …“): kein Befund an dieser Stelle.
        let komma_before = ci
            .checked_sub(1)
            .and_then(|k| parts.get(k))
            .is_some_and(|t| t.boundary == Boundary::Comma);
        if ci == 0 {
            vorfeld(ctx, w);
        }
        for i in 1..w.len() {
            let Some(e) = introduction(w, i) else {
                continue;
            };
            if !anchor_ok(w, &e) || ausnahmevergleich(w, &e) || (i == 1 && komma_before) {
                continue;
            }
            let Some(chain) = teilkette::build(&members, ci, e.start) else {
                continue;
            };
            let k = &chain.woerter;
            let Some((f, schliesst)) = verbletzt_end(k, 0) else {
                continue;
            };
            if e.added_verb
                .is_some_and(|verb| added_branch_silent(w, i, verb, k, f, part.rede))
            {
                continue;
            }
            let evidence = vec![
                ev("anchor", w[e.anker].text),
                ev("conjunction", &e.text),
                ev("verb", k[f].text),
                ev("expected", "comma"),
                ev("structure", e.struktur),
            ];
            finding_word(
                ctx,
                ID_0004,
                &w[e.anker],
                if e.struktur == "subordinate" && sichere_konjunktion(&lowercase(&e.text)) {
                    KONF_SICHER
                } else {
                    KONF_0004
                },
                evidence,
            );
            // Der Abschluss (Komma nach dem verbletzten Nebensatz) gilt nur für einen Nebensatz ohne Einschub oder Koordination.
            if schliesst && chain.part_idx.len() == 1 {
                let evidence = vec![
                    ev("anchor", k[f].text),
                    ev("verb", k[f + 1].text),
                    ev("expected", "comma"),
                    ev("structure", "closing"),
                ];
                finding_word(
                    ctx,
                    ID_0005,
                    k[f],
                    if e.struktur == "subordinate" && sichere_konjunktion(&lowercase(&e.text)) {
                        KONF_SICHER
                    } else {
                        KONF_0005
                    },
                    evidence,
                );
            }
        }
    }
}

/// Vorfeldnebensatz am Satzanfang (erstes Wort des ersten Teilsatzes): nur der Abschluss vor dem Hauptsatzverb (0005).
/// Der Verbletzt-Nachweis verlangt mindestens ein Wort zwischen Konjunktion und Verb (das Subjekt).
fn vorfeld(ctx: &mut Ctx, w: &[Wd]) {
    let Some(k) = w.first() else { return };
    let lk = lowercase(k.text);
    if !m3::einleitende_konjunktion(&lk) || !konjunktion_lesart(k) {
        return;
    }
    let refs: Vec<&Wd> = w.iter().collect();
    let Some((f, true)) = verbletzt_end(&refs, 1) else {
        return;
    };
    let evidence = vec![
        ev("anchor", w[f].text),
        ev("conjunction", k.text),
        ev("verb", w[f + 1].text),
        ev("expected", "comma"),
        ev("structure", "closing"),
    ];
    finding_word(
        ctx,
        ID_0005,
        &w[f],
        if sichere_konjunktion(&lowercase(k.text)) {
            KONF_SICHER
        } else {
            KONF_0005
        },
        evidence,
    );
}

/// Einleitender Ausdruck, der bei Wortindex `i` (i >= 1) beginnt. None, wenn keiner vorliegt.
fn introduction(w: &[Wd], i: usize) -> Option<Introduction> {
    let x = w.get(i)?;
    if x.declared {
        return None;
    }
    // Großgeschriebene Konjunktion mitten im Satz ist ein Satzanfang ohne Satzzeichen („… im TV Als ich …“): kein Komma davor
    // (Opus 2026-10-19 (a), Ursache 3).
    if x.text.chars().next().is_some_and(char::is_uppercase) {
        return None;
    }
    let lx = lowercase(x.text);
    let anker = i.checked_sub(1)?;
    let nachfolger = w.get(i + 1).filter(|n| !n.declared);
    // „ohne dass“: die Konjunktion „dass“ folgt auf „ohne“.
    if lx == "ohne" {
        if let Some(n) = nachfolger {
            if matches!(&*lowercase(n.text), "dass" | "daß") {
                return Some(Introduction {
                    anker,
                    start: i + 2,
                    text: format!("{} {}", x.text, n.text),
                    struktur: "subordinate",
                    added_verb: None,
                });
            }
        }
    }
    // „je nachdem“ mit folgendem ob- oder Fragesatz (2.5.1): der Nebensatz beginnt hinter „nachdem“ und optional „ob“.
    if lx == "je" {
        if let Some(n) = nachfolger {
            if lowercase(n.text) == "nachdem" {
                let mut start = i + 2;
                if w.get(start).is_some_and(klausel_beginn) {
                    start += 1;
                }
                return Some(Introduction {
                    anker,
                    start,
                    text: format!("{} {}", x.text, n.text),
                    struktur: "je_nachdem",
                    added_verb: None,
                });
            }
        }
    }
    // RA (Adverblesart „seitdem“): ohne folgendes Subjekt ist „seitdem“ Adverb („…, daß das Metier seitdem sehr herabgestiegen ist“),
    // kein einleitender Ausdruck. Folgt ein Subjekt (Artikel, Pronomen, Nomen, Eigenname), bleibt die Konjunktion.
    if lx == "seitdem"
        && !nachfolger.is_some_and(|n| n.has_tag(|t| tags::any_prefix(t, SUBJEKT_TAGS)))
    {
        return None;
    }
    // Einleitende Konjunktion mit Konjunktionslesart.
    if m3::einleitende_konjunktion(&lx) && konjunktion_lesart(x) {
        // „ob“ vor einem Genitivwort („ob ihrer Fähigkeiten begegnet“) ist die Präposition „ob“ (= wegen), kein Subjunktor
        // (Opus 2026-10-19 (a), Ursache 1).
        if lx == "ob"
            && nachfolger.is_some_and(|n| {
                matches!(
                    &*lowercase(n.text),
                    "ihrer" | "seiner" | "dessen" | "deren" | "des"
                )
            })
        {
            return None;
        }
        // „damit“ ohne Subjekt danach („damit fertig war“) ist das Pronominaladverb, kein Nebensatz. Ebenso nach „sich“, „es“,
        // „das“, „dies“ („und sich damit die Thorin verändert“): das Pronominaladverb gehört zum Verb (Opus 2026-10-19, Punkt 3).
        if lx == "damit"
            && (!nachfolger.is_some_and(|n| n.has_tag(|t| tags::any_prefix(t, SUBJEKT_TAGS)))
                || offener_nebensatz_vor(w, i)
                || matches!(&*lowercase(w[anker].text), "sich" | "es" | "das" | "dies"))
        {
            return None;
        }
        // Verbletzt-Nachweis für „damit“ (Opus 2026-10-19, Punkt 3): die Subjunktion braucht ein eindeutig finites Verb als letztes
        // Wort des Teilsatzes. „kann damit Gewinn erzielen“, „hat damit die USA überholt“, „wollte damit … machen“ sind Adverbien.
        if lx == "damit"
            && !w[i + 1..]
                .last()
                .is_some_and(|v| clearly_finite(v) && !v.declared)
        {
            return None;
        }
        // P2b (K4): „damit“ vor einem reinen Akkusativ-, Dativ- oder Genitivbegleiter („wie nahe ich damit den Gruber rücke“) ist
        // das Pronominaladverb; ein Nebensatz braucht ein Subjekt im Nominativ.
        if lx == "damit"
            && nachfolger.is_some_and(|n| {
                !n.an.is_empty()
                    && n.an.iter().all(|a| {
                        a.tag.contains(":AKK:")
                            || a.tag.contains(":DAT:")
                            || a.tag.contains(":GEN:")
                    })
            })
        {
            return None;
        }
        return Some(Introduction {
            anker,
            start: i + 1,
            text: x.text.to_string(),
            struktur: "subordinate",
            added_verb: None,
        });
    }
    // GL-2a (Glossarzeile 14.14, Ergänzung): „als“ leitet einen Nebensatz ein, wenn direkt danach ein Subjektpronomen im Nominativ
    // steht („Er kam, als er Zeit hatte.“, Textauszug Z. 13804–13812). Der Vergleichs- und Präpositionsgebrauch ohne Nominativ
    // („als einem …“) bleibt ohne Befund, wie die Vorgabe M3-D7 es verlangt (Vergleichs-Fehlalarme im Romankorpus).
    // Besitzanzeigendes „ihr“ vor einem Substantiv („als ihr Revier betrachten“) ist kein Subjektpronomen (Opus 2026-10-19 (a), Ursache 2).
    if lx == "als"
        && !ihr_besitz_ohne_finitum(w, i)
        && nachfolger
            .is_some_and(|n| hilfe::subjektpronomen(n).is_some() && hilfe::nominativ_pronomen(n))
    {
        return Some(Introduction {
            anker,
            start: i + 1,
            text: x.text.to_string(),
            struktur: "subordinate",
            added_verb: None,
        });
    }
    // Fragewort eines indirekten Fragesatzes nach einem fragegebenden Verb. F14-K (version 5): where fragegebend_links fails, the wider window
    // of fragegebend_links_f14 (a subject pronoun behind the verb, seven added verbs); its finding carries the conditions of check.
    if lists::has(lists::INTERROGATIVES, &lx) {
        let added_verb = if fragegebend_links(w, i) {
            None
        } else {
            Some(fragegebend_links_f14(w, i)?)
        };
        return Some(Introduction {
            anker,
            start: i + 1,
            text: x.text.to_string(),
            struktur: "interrogative",
            added_verb,
        });
    }
    // Hinweis: „das“ für „dass“ (Katalog Nr. 10) bleibt bei OG-DE-KONTEXT-0001 mit dem kombinierten Ersatz „, dass“; ein
    // zweiter Komma-Befund an derselben Stelle wäre ein Doppelbefund. Kein Zweig hier.
    None
}

/// RA (Runde 3, Fehlalarm „eigentlich“, Koordinator): „damit“ steht in einem offenen Nebensatz, wenn vor ihm ein Subjunktor steht und zwischen
/// Subjunktor und „damit“ kein finites Wort liegt („…, dass sie eigentlich damit keine Probleme haben“). Dann ist „damit“ das
/// Pronominaladverb; ein Nebensatz kann nicht ohne eigenes finites Verb beginnen. Komplexität O(i).
fn offener_nebensatz_vor(w: &[Wd], i: usize) -> bool {
    for x in w[..i].iter().rev() {
        if x.any_finite() {
            return false;
        }
        if m3::einleitende_konjunktion(&lowercase(x.text)) {
            return true;
        }
    }
    false
}

/// Besitzanzeigendes „ihr“ vor einem Substantiv, Adjektiv oder Eigennamen („als ihr Revier betrachten“) ist kein Subjektpronomen.
/// Ein Nebensatz liegt nur vor, wenn danach ein eindeutig finites Verb folgt („als ihr Mann kam“). O(W).
fn ihr_besitz_ohne_finitum(w: &[Wd], i: usize) -> bool {
    let (Some(n), Some(nomen)) = (w.get(i + 1), w.get(i + 2)) else {
        return false;
    };
    lowercase(n.text) == "ihr"
        && nomen.has_tag(|t| tags::any_prefix(t, &["SUB", "ADJ", "EIG"]))
        && !w[i + 2..].iter().any(|v| clearly_finite(v))
}

/// Anker und Umfeld des einleitenden Ausdrucks sind zulässig: bekanntes Wort, kein Präpositions- oder Konjunktionsanker
/// (außer Zusatzpartikeln), und bei Konjunktionen nicht eines der Wörter, vor denen kein Komma steht (D1-Liste).
fn anchor_ok(w: &[Wd], e: &Introduction) -> bool {
    let Some(pw) = w.get(e.anker) else {
        return false;
    };
    if pw.declared || pw.an.is_empty() {
        return false;
    }
    if pw.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"])) && !pw.has_tag(|t| t.starts_with("ZUS"))
    {
        return false;
    }
    if e.struktur == "interrogative" {
        return true;
    }
    let lp = lowercase(pw.text);
    !lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &lp)
        && !FESTE_VORWORTE.contains(&&*lp)
        && !ADVERB_VORWORTE.contains(&&*lp)
}

/// Verbletzt-Nachweis: der Nebensatz beginnt bei w[start]. Sein einziges finites Wort ist w[f] mit f > start (mindestens ein
/// Wort davor). Der Nebensatz endet dort, wenn nichts mehr folgt (Rückgabe closing = false), oder ein eindeutig finites
/// Hauptsatzverb folgt (closing = true). Sonst None. Eine Form mit zusätzlicher infiniter Lesart (Plural „zahlen“) trägt nur
/// als letztes Wort des Teilsatzes (kein Abschluss, sondern Öffnung); „weil er kommen kann“ bleibt mehrdeutig. O(w).
fn verbletzt_end(w: &[&Wd], start: usize) -> Option<(usize, bool)> {
    let mut finit = None;
    for (k, x) in w.iter().enumerate().skip(start) {
        if x.declared || x.truncated {
            return None;
        }
        if x.any_finite() {
            finit = Some(k);
            break;
        }
        // QG3: „da“ direkt vor dem finiten Verb („Dass er da ist hilft“) ist das Ortsadverb, keine unterordnende Konjunktion: eine
        // Konjunktion bräuchte ein eigenes Subjekt nach sich, hier steht aber schon das Subjekt des Nebensatzes davor.
        let adverb_da = k > start
            && x.lower() == "da"
            && x.has_tag(|t| t.starts_with("ADV"))
            && w.get(k + 1).is_some_and(|n| n.any_finite());
        if klausel_beginn(x) && !adverb_da {
            return None;
        }
    }
    let f = finit?;
    if f <= start {
        return None;
    }
    // P2b (K4): Verbgruppe am Teilsatzende („damit jeder es hören konnte“). Ein mehrdeutiger Infinitiv oder Plural vor der letzten,
    // eindeutig finiten Form ist kein finites Verb des Nebensatzes; die letzte Form ist es, wenn dazwischen kein eindeutig
    // finites Wort steht und ein Subjekt vorausgeht.
    if !clearly_finite(w[f]) {
        let letzt = w.len() - 1;
        if letzt > f
            && clearly_finite(w[letzt])
            && !w[f + 1..letzt].iter().any(|x| clearly_finite(x))
            && w[start..f]
                .iter()
                .any(|x| x.has_tag(|t| tags::any_prefix(t, SUBJEKT_TAGS)))
        {
            return Some((letzt, false));
        }
    }
    match w.get(f + 1) {
        None => {
            // Teilsatzende: eine Form mit zusätzlicher Infinitivlesart trägt nur, wenn davor ein Subjekt steht und sie nicht
            // zu-Infinitiv ist („was zu sagen“, „damit zu beschäftigen“ bleiben ohne Befund).
            let subjekt = w[start..f]
                .iter()
                .any(|x| x.has_tag(|t| tags::any_prefix(t, SUBJEKT_TAGS)));
            if clearly_finite(w[f]) || (subjekt && w[f - 1].text != "zu") {
                Some((f, false))
            } else {
                None
            }
        }
        Some(n) if clearly_finite(w[f]) && clearly_finite(n) => Some((f, true)),
        // P2b (K4): Vergleichssatz oder Vergleichsphrase nach dem finiten Verb („bevorstand als ein …“, „rollte wie ein …“), wenn
        // danach kein weiteres finites Wort folgt. Der Nebensatz endet dann am Satzende, die Kommastelle davor bleibt gleich.
        Some(n)
            if clearly_finite(w[f])
                && matches!(n.lower().as_ref(), "als" | "wie")
                && !w[f + 2..].iter().any(|x| x.any_finite()) =>
        {
            Some((f, false))
        }
        Some(_) => None,
    }
}

/// Konjunktion oder Fragewort: beginnt einen eigenen Nebensatz. Innerhalb eines Nebensatzes führt es zu „kein Befund“.
fn klausel_beginn(x: &Wd) -> bool {
    // P3b: koordinierende Konjunktionen (KON:NEB, „und“, „oder“) beginnen keinen eigenen Nebensatz (Koordination im Nebensatz).
    lists::has(lists::INTERROGATIVES, &lowercase(x.text))
        || x.has_tag(|t| {
            t.starts_with("KON") && !t.starts_with("KON:INF") && !t.starts_with("KON:NEB")
        })
}

/// Konjunktionslesart (KON:UNT) des Wortes; ein bekanntes, nicht deklariertes Wort. Die Vergleichslesart fehlt absichtlich.
/// Ausnahmevergleich „niemand anders als …“ (GLP1-016, Runde 2): „als“ mit Vergleichslesart (KON:VGL) nach einem Adjektiv,
/// im selben Teilsatz davor ein Indefinitpronomen. Der Vergleich leitet keinen Nebensatz ein, daher kein Komma.
fn ausnahmevergleich(w: &[Wd], e: &Introduction) -> bool {
    let (Some(pw), Some(x)) = (w.get(e.anker), w.get(e.anker + 1)) else {
        return false;
    };
    // B-E2 (RK-E-040, Opus-Entscheidung 3): Der Komparativvergleich mit Vergleichssatz (Fall A in zeichen/e_regeln.rs) gehört
    // OG-DE-KOMMA-0018. Diese Bestandsregel schweigt nur an genau dieser Stelle; in allen anderen Fällen bleibt ihr Befund.
    if comparison_case_a(w, e.anker) {
        return true;
    }
    lowercase(x.text) == "als"
        && x.has_tag(|t| t.starts_with("KON:VGL"))
        && pw.has_tag(|t| t.starts_with("ADJ"))
        && w[..e.anker]
            .iter()
            .any(|v| v.has_tag(|t| t.starts_with("PRO:IND")))
}

/// Komparative, die mit als/wie einen Vergleichssatz einleiten (wie in zeichen/e_regeln.rs, KOMPARATIV).
const KOMPARATIV_VERGLEICH: &[&str] = &[
    "größer",
    "kleiner",
    "besser",
    "schlechter",
    "mehr",
    "weniger",
    "länger",
    "kürzer",
    "früher",
    "später",
    "schneller",
    "langsamer",
    "höher",
    "niedriger",
    "stärker",
    "schwächer",
    "schöner",
    "jünger",
    "älter",
    "lieber",
    "eher",
    "weiter",
    "näher",
    "schwerer",
    "leichter",
    "wärmer",
    "kälter",
    "lauter",
    "leiser",
    "dunkler",
    "heller",
    "tiefer",
    "breiter",
];

/// Fall A des Komparativvergleichs (B-E2, Spiegel von zeichen/e_regeln.rs::vergleich): Komparativ, direkt danach als/wie, im
/// Vergleichsteil ein sicher finites Wort, dessen Satz mit einem Personalpronomen oder einem Eigennamen beginnt.
fn comparison_case_a(w: &[Wd], anker: usize) -> bool {
    let (Some(pw), Some(x)) = (w.get(anker), w.get(anker + 1)) else {
        return false;
    };
    if !KOMPARATIV_VERGLEICH.contains(&pw.text)
        || !matches!(lowercase(x.text).as_ref(), "als" | "wie")
    {
        return false;
    }
    let teil = &w[anker + 2..];
    let Some(erstes) = teil.first() else {
        return false;
    };
    let subjekt = ["ich", "du", "er", "sie", "es", "wir", "ihr", "man"]
        .contains(&lowercase(erstes.text).as_ref())
        || (erstes.text.chars().next().is_some_and(char::is_uppercase)
            && erstes.has_tag(|t| t.starts_with("EIG")));
    subjekt && teil.iter().any(|v| !v.declared && clearly_finite(v))
}

fn konjunktion_lesart(x: &Wd) -> bool {
    !x.declared && x.has_tag(|t| t.starts_with("KON:UNT"))
}

/// F14-K (version 5): the verb of the wider window: a known word with a VER reading whose lemma is of liste_m3::fragegebend or
/// liste_m3::fragegebend_added (as fragegebend_links reads its class).
fn class_verb(x: &Wd) -> bool {
    !x.declared
        && x.has_tag(|t| t.starts_with("VER"))
        && x.an
            .iter()
            .any(|a| m3::fragegebend(&a.lemma) || m3::fragegebend_added(&a.lemma))
}

/// F14-K (OG-DE-KOMMA-0004 version 5, X7): asked only where fragegebend_links fails. At most three words left of the question word w[i]:
/// a verb of class_verb is the verb (its index is returned); a subject pronoun (tags::personal_subject_ci) directly behind that verb in a
/// finite reading is passed over and not counted (the window of the plan, reading r2); every other word must be one of between_fragewort.
/// O(1).
fn fragegebend_links_f14(w: &[Wd], i: usize) -> Option<usize> {
    let mut k = i;
    let mut counted = 0;
    while counted < 3 {
        k = k.checked_sub(1)?;
        let x = w.get(k)?;
        if x.declared {
            return None;
        }
        if class_verb(x) {
            return Some(k);
        }
        let behind_the_verb = k
            .checked_sub(1)
            .and_then(|v| w.get(v))
            .is_some_and(|v| class_verb(v) && v.any_finite());
        if tags::personal_subject_ci(x.text) && behind_the_verb {
            continue;
        }
        if !m3::between_fragewort(&lowercase(x.text)) {
            return None;
        }
        counted += 1;
    }
    None
}

/// F14-K (OG-DE-KOMMA-0004 version 5, X7): the question-word clause that fragegebend_links_f14 opened (verb w[verb], question word w[i],
/// clause k with its finite word k[f], f >= 1) gives no finding, neither OG-DE-KOMMA-0004 nor -0005, where (a) the verb takes a bare
/// infinitive (`sehen`, `hören`; clause::takes_infinitive), the clause does not end in a clearly finite word and does not open with a
/// personal pronoun in the nominative: its last word is the infinitive of an AcI, no clause (RW 2024 § 73 E1: an infinitive clause has the
/// zu-infinitive); (b) the question word is „wie“ outside speech and OG-DE-KOMMA-0041 reads its second reading there: the point stays with
/// that rule (p18b.rs wie_second_reading); (c) a coordinator (teilkette::koordinator) stands directly before the finite word or opens the
/// clause (release decision 1): the question word is a pronoun of the main clause, the coordinator joins its predicates or its main
/// clauses (RW 2024 § 71, § 71 E2, E3). O(w).
fn added_branch_silent(w: &[Wd], i: usize, verb: usize, k: &[&Wd], f: usize, speech: bool) -> bool {
    let (Some(&finite), Some(&before), Some(&first)) =
        (k.get(f), k.get(f.wrapping_sub(1)), k.first())
    else {
        return true;
    };
    let infinitive_construction = w.get(verb).is_some_and(takes_infinitive)
        && !clearly_finite(finite)
        && !p18b::personalsubjekt(first);
    let shared_with_0041 = !speech && p18b::wie_second_reading(w, i);
    let coordinated = teilkette::koordinator(before) || teilkette::koordinator(first);
    infinitive_construction || shared_with_0041 || coordinated
}

/// Ein fragegebendes Verb steht höchstens drei Wörter links von w[i], dazwischen nur Wörter aus der Lückenliste.
fn fragegebend_links(w: &[Wd], i: usize) -> bool {
    let mut k = i;
    for _ in 0..3 {
        let Some(j) = k.checked_sub(1) else {
            return false;
        };
        k = j;
        let Some(x) = w.get(k) else { return false };
        if x.declared {
            return false;
        }
        if x.has_tag(|t| t.starts_with("VER")) && x.an.iter().any(|a| m3::fragegebend(&a.lemma)) {
            return true;
        }
        if !m3::between_fragewort(&lowercase(x.text)) {
            return false;
        }
    }
    false
}
