// W7-GrammatikEngine RK24 P7 KOMMA-INF (Katalog ORTH-E-014, E-016 bis E-021, GRAM-G2-027), vorbehaltlich C0.
// Grundsatz wie 17R und G41: gebaut wird das Konstrukt, nicht der Satz. Keine Wort- und Satzausnahmen; die Wortklassen sind Valenzklassen
// (Nomen und Adjektive mit Infinitivergänzung, Verben des Prädikatsverbands nach RW 2024 § 73 E4). Optionale Kommas (nicht erweiterte
// Gruppen, kohärente Konstruktionen, Verben nach § 73 Abschnitt 2.5.5) werden nie gemeldet. Bei unklarer Grenze höchstens E?.
// Alle Regeln gelten auch in direkter Rede (Pflichtkomma; die Mundart betrifft die Schreibung, nicht die Zeichensetzung).
// OG-DE-KOMMA-0090 (§ 73 E1): Komma fehlt vor der Infinitivgruppe mit um, ohne, statt, anstatt (außer, als nur in der Folge „außer zu“,
//   „als zu“). Pflicht unabhängig von der Erweiterung. Ergänzt KOMMA-0042 um direkte Rede, Namen vor der Einleitung und Zahlen in der Gruppe.
// OG-DE-KOMMA-0091 (§ 73 E1): Komma fehlt hinter der vorangestellten Infinitivgruppe mit um, ohne, statt, anstatt („Statt zu helfen schaust
//   du zu“): Die Gruppe steht am Satzanfang und das finite Verb folgt unmittelbar.
// OG-DE-KOMMA-0092 (§ 73 E1, E2; G41.2): Komma fehlt vor der erweiterten zu-Infinitivgruppe, die von einem Nomen mit Infinitivergänzung
//   abhängt („die Absicht den Wagen zurückzugeben“); nicht erweiterte Gruppen sind freigestellt und bleiben still. Dazu das zweite Komma
//   einer eingeschobenen Gruppe am Satzanfang („Die Möglichkeit, das Passwort zurückzusetzen besteht nicht“).
// OG-DE-KOMMA-0093 (§ 73 E1, E2; G41.2): wie 0092 für Adjektive mit Infinitivergänzung („Wir sind bereit den Täter zu vernehmen“); bei
//   Adjektiven ohne Personenbezug nur mit „es“ als Subjekt (sonst Prädikativ: „Das Buch ist leicht in einem Tag zu lesen“).
// OG-DE-KOMMA-0094 (§ 73 E1): zweiter Durchlauf des Verbzweigs von KOMMA-0003 für direkte Rede und Zahlen in der Gruppe (infinitiv.rs).
// OG-DE-KOMMA-0095 (§ 73 E4): Komma im Prädikatsverband („Er scheint, die Burg zu verschlucken“; scheinen, pflegen, brauchen; „Die Eichen
//   gilt es, zu schützen“): Das Komma trennt das mehrteilige Prädikat bzw. die Gruppe von ihrem vorangestellten Glied.
// Ersatzinfinitiv (GRAM-G2-027): erweitert OG-DE-VERB-0024 (verb_g3.rs, Version 2); keine eigene Regel in diesem Modul.
// Komplexität je Teilsatz O(w * 14).
use super::hilfe;
use super::infinitiv::regent_zu_verb;
use super::p3::{alte_schreibung, finit_clear, satzanfang_before};
use super::{finding_word, lowercase, Part};
use crate::contract::{Boundary, Segmentation, Sentence};
use crate::rules::clause::is_time_or_measure;
use crate::rules::lists;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

pub const ID_0090: &str = "OG-DE-KOMMA-0090";
pub const ID_0091: &str = "OG-DE-KOMMA-0091";
pub const ID_0092: &str = "OG-DE-KOMMA-0092";
pub const ID_0093: &str = "OG-DE-KOMMA-0093";
pub const ID_0095: &str = "OG-DE-KOMMA-0095";

/// Sicherheit (Tausendstel): 900 = sicher, 850 = wahrscheinlich (E?).
const SICHER: u16 = 900;
const WAHRSCHEINLICH: u16 = 850;

/// Prüft einen Satz mit den Regeln des Pakets P7. Läuft am Ende aller Familienregeln (Einfügebefunde belegen keine Wortplätze anderer Regeln).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, _satz: &Sentence, parts_raw: &[Part]) {
    // Texte älterer Schreibung („daß“, „Thür“ …): Satzbau und Zeichensetzung der Zeit gelten; die Regeln schweigen (wie P1/P3).
    if alte_schreibung(ctx.text) {
        return;
    }
    // Ein Punkt hinter einer Zahl („am 1. März“) beendet den Teilsatz in der Segmentierung, den Satz aber nicht (wie P3).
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
    if std::env::var("P7_DEBUG").is_ok() {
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
    einleiter_nachfeld(ctx, parts);
    einleiter_vorfeld(ctx, parts);
    nomen_reference(ctx, parts);
    nomen_closing(ctx, parts);
    adjektiv_reference(ctx, parts);
    praedikatsverband(ctx, seg, parts);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Hilfen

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

fn kl<'a>(w: &'a Wd) -> std::borrow::Cow<'a, str> {
    lowercase(w.text)
}

/// Negationswort (nicht, kein, nie …): zählt nicht als Erweiterung der Gruppe.
fn negation(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("NEG")) || tags::negation(&kl(w))
}

/// Einleitungen der Infinitivgruppe, die nicht zugleich Erweiterung einer anderen Gruppe sein können.
fn einleiter_word(w: &Wd) -> bool {
    matches!(
        &*kl(w),
        "um" | "ohne" | "statt" | "anstatt" | "außer" | "als" | "wie"
    )
}

/// Der Teilsatz ist selbst eine durch Komma abgetrennte Infinitivgruppe: Er folgt einem Komma und enthält kein finites Verb. Nomen und Adjektive darin
/// sind Glieder dieser Gruppe („..., die eigene Kraft bei Prüfungen falsch einzuschätzen“), keine Regenten einer weiteren.
fn eigene_gruppe(teile: &[Part], ti: usize) -> bool {
    ti > 0 && teile[ti - 1].boundary == Boundary::Comma && !teile[ti].words.iter().any(finit_clear)
}

/// Zahl oder Zeitangabe nach „um“ („um 8 Uhr“, „um sechs“, „um Mitternacht“): dann ist „um“ eine Präposition.
fn um_zeitangabe(w: &[Wd], k: usize) -> bool {
    w.get(k + 1).is_some_and(|r| {
        r.number
            || tags::number_word(&kl(r))
            || tags::time_word(r.text)
            || is_time_or_measure(w, k + 1)
    })
}

/// Alle Lesarten sind reine Konjunktionen (und, oder, aber, denn, sondern …): sie beenden die Gruppe.
fn reine_konjunktion(w: &Wd) -> bool {
    !w.an.is_empty() && w.an.iter().all(|a| a.tag.starts_with("KON"))
}

/// Verbform ohne andere Lesart (Infinitiv, Partizip II): gehört nur unmittelbar vor „zu“ in die Gruppe. Flektierte adjektivische Partizipien
/// („die verschlossene Kammer“, Tag PA2:…) sind Attribute und gehören in die Gruppe.
fn reine_verbform(w: &Wd) -> bool {
    !w.an.is_empty()
        && w.an.iter().all(|a| tags::nonfinite_verb(&a.tag))
        && w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Kleingeschriebenes Wort mit Infinitiv- oder Partizip-II-Lesart (auch neben Finitlesarten wie „machen“).
fn verb_form_possible(w: &Wd) -> bool {
    !w.declared && !w.first_upper() && w.has_tag(|t| tags::ver_inf(t) || t.starts_with("VER:PA2"))
}

/// Infinitiv eines Hilfs- oder Modalverbs: davor darf in der Gruppe ein Infinitiv oder Partizip II stehen („gesehen zu haben“, „gehen zu können“).
fn hilfsinfinitiv(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        tags::ver_inf(&a.tag)
            && matches!(
                &*a.lemma,
                "haben"
                    | "sein"
                    | "werden"
                    | "können"
                    | "müssen"
                    | "dürfen"
                    | "wollen"
                    | "sollen"
                    | "mögen"
                    | "lassen"
            )
    })
}

/// words[k] ist das „zu“ eines zu-Infinitivs: „zu“ und danach ein kleingeschriebener Infinitiv (kein attributives „zu engen Mantel“).
fn is_zu_inf(w: &[Wd], k: usize) -> bool {
    let (Some(z), Some(i)) = (w.get(k), w.get(k + 1)) else {
        return false;
    };
    if z.text != "zu" || z.declared || i.declared || i.first_upper() || !i.has_tag(tags::ver_inf) {
        return false;
    }
    // „zu engen Mantel“: ein Nomen direkt nach einem Wort mit Adjektivlesart macht die attributive Lesart wahrscheinlich.
    !(i.has_tag(|t| t.starts_with("ADJ"))
        && w.get(k + 2)
            .is_some_and(|n| !n.declared && n.first_upper() && n.has_tag(|t| t.starts_with("SUB"))))
}

/// Verb mit eingebettetem „zu“ („umzustellen“, „zurückzusetzen“).
fn ist_eiz(x: &Wd) -> bool {
    !x.declared && !x.first_upper() && x.has_tag(tags::ver_eiz)
}

/// Lage einer zu-Infinitivgruppe: `zu` = Index von „zu“ bzw. des EIZ-Verbs, `inf` = Index des Infinitivs.
#[derive(Clone, Copy, Debug)]
pub struct ZuGroup {
    pub zu: usize,
    pub inf: usize,
}

/// Wort, das die Gruppe vor dem zu-Infinitiv beendet: finites Verb, Einleitung einer anderen Gruppe, reine Konjunktion, Verbform ohne „zu“ davor.
fn blockiert(w: &[Wd], k: usize) -> bool {
    let x = &w[k];
    if x.declared {
        return false;
    }
    if finit_clear(x) || reine_konjunktion(x) {
        return true;
    }
    if einleiter_word(x) {
        // „um“ in der Gruppe („um jeden Preis“) setzt das Komma hinter dem Regenten nicht außer Kraft; eine unmittelbar folgende
        // zu-Infinitivgruppe („um zu …“) ist dagegen eine eigene Gruppe.
        if kl(x) == "um" {
            return is_zu_inf(w, k + 1) || w.get(k + 1).is_some_and(ist_eiz);
        }
        return true;
    }
    if reine_verbform(x) && !x.first_upper() {
        // Infinitiv oder Partizip II unmittelbar vor einem „zu“ + Hilfs-/Modalinfinitiv gehört in die Gruppe („gesehen zu haben“).
        let afterwards_zu = w.get(k + 1).is_some_and(|z| z.text == "zu")
            && w.get(k + 2).is_some_and(hilfsinfinitiv);
        return !afterwards_zu;
    }
    false
}

/// Sucht ab `ab` den ersten zu-Infinitiv der Gruppe. Dazwischen steht kein finites Verb, keine Konjunktion und keine andere Einleitung.
pub fn zu_group(w: &[Wd], ab: usize) -> Option<ZuGroup> {
    // Beginnt die Folge mit der Einleitung einer eigenen Infinitivgruppe („um notiert zu werden“), ist es nicht die Gruppe des Regenten davor.
    if w.get(ab).is_some_and(|x| !x.declared && einleiter_word(x)) {
        return None;
    }
    let ende = w.len().min(ab + 14);
    let mut k = ab;
    while k < ende {
        let x = &w[k];
        if x.truncated {
            return None;
        }
        if is_zu_inf(w, k) {
            return Some(ZuGroup { zu: k, inf: k + 1 });
        }
        if ist_eiz(x) {
            return Some(ZuGroup { zu: k, inf: k });
        }
        if blockiert(w, k) {
            return None;
        }
        k += 1;
    }
    None
}

/// Ein Befund einer früheren Regel schlägt an diesem Wort schon dasselbe Komma vor (Einfügebefunde mit eigener Einfügestelle, z. B. KOMMA-0039).
fn already_reported(ctx: &Ctx, anker: &Wd) -> bool {
    let target = format!("{},", anker.text);
    ctx.out.iter().any(|f| {
        f.start == anker.start
            && f.end == anker.end
            && f.replacements.first().is_some_and(|r| r.value == target)
    })
}

/// Finite Form eines der genannten Verben (Lemma).
fn finit_lemma(w: &Wd, lemmas: &[&str]) -> bool {
    !w.declared
        && w.an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some() && lemmas.contains(&&*a.lemma))
}

fn gross_word(w: &Wd) -> bool {
    w.first_upper() && !w.declared
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0090

/// Das Nomen mit Infinitivergänzung unmittelbar vor „zu“ macht aus „um“ eine Präposition („Es geht um das Recht zu schweigen“).
fn nomen_supplement_before_zu(w: &[Wd], um: usize, zu: usize) -> bool {
    // Eine weitere Präposition zwischen „um“ und dem Nomen („um über den Plan zu sprechen“): das Nomen gehört zu einer inneren Präpositionalgruppe.
    let innere_praep = w.get(um + 1..zu.saturating_sub(1)).is_some_and(|z| {
        z.iter()
            .any(|x| x.has_tag(|t| t.starts_with("PRP")) && !x.has_tag(|t| t.starts_with("ART")))
    });
    !innere_praep
        && zu
            .checked_sub(1)
            .and_then(|k| w.get(k))
            .is_some_and(|n| gross_word(n) && nomen_class(n))
}

fn einleiter_nachfeld(ctx: &mut Ctx, teile: &[Part]) {
    for part in teile {
        let w = part.words;
        for i in 1..w.len() {
            let x = &w[i];
            if x.declared || x.truncated || x.first_upper() || x.number {
                continue;
            }
            let lx = kl(x);
            if !matches!(&*lx, "um" | "ohne" | "statt" | "anstatt" | "außer" | "als") {
                continue;
            }
            let p = &w[i - 1];
            if p.truncated {
                continue;
            }
            // Das finite Verb steht vor der Einleitung; sonst ist es das Vorfeld (KOMMA-0091) oder ein Satzfragment.
            if !w[..i].iter().any(|v| v.any_finite() && !v.declared) {
                continue;
            }
            let direct = w
                .get(i + 1)
                .is_some_and(|r| is_zu_inf(w, i + 1) || ist_eiz(r));
            if matches!(&*lx, "außer" | "als") {
                // Nur die unmittelbare Folge „außer/als zu + Infinitiv“; „als“ nur nach Komparativ oder „anders/nichts/mehr/lieber“.
                if !direct {
                    continue;
                }
                if &*lx == "als"
                    && !matches!(
                        &*kl(p),
                        "anders"
                            | "nichts"
                            | "mehr"
                            | "weniger"
                            | "lieber"
                            | "besser"
                            | "eher"
                            | "früher"
                            | "später"
                            | "anderes"
                            | "kein"
                            | "keine"
                            | "nie"
                    )
                    && !p.has_tag(tags::has_kom)
                {
                    continue;
                }
            } else if !einleiter_ok(w, i) {
                continue;
            }
            // Gradpartikelgruppe „so ganz ohne …“ und Präpositionalobjekt „sie um … bitten“.
            if p.has_tag(|t| t.starts_with("ADV"))
                && i >= 2
                && w[i - 2].has_tag(|t| t.starts_with("ADV"))
                && matches!(
                    &*kl(p),
                    "ganz"
                        | "völlig"
                        | "gänzlich"
                        | "ziemlich"
                        | "sehr"
                        | "besonders"
                        | "fast"
                        | "kaum"
                        | "ebenso"
                        | "genauso"
                        | "ähnlich"
                )
            {
                continue;
            }
            if &*lx == "um" && um_zeitangabe(w, i) {
                continue;
            }
            let Some(g) = zu_group(w, i + 1) else {
                continue;
            };
            if g.zu > i + 1 + 12 {
                continue;
            }
            // KOMMA-FA (Version 2): Steht unmittelbar vor dem zu ein Verb, das selbst einen zu-Infinitiv regiert („ohne Vorbereitung anfangen zu arbeiten“),
            // gehört das zu-Infinitiv zu diesem Verb. „ohne“ bzw. „um“ leitet dann nur eine Präpositionalgruppe ein, keine Infinitivgruppe.
            if g.inf == g.zu + 1
                && g.zu > i + 1
                && w.get(g.zu - 1)
                    .is_some_and(|v| regent_zu_verb(v) && !v.first_upper())
            {
                continue;
            }
            // „um“ mit Nomen vor „zu“ ist eine Präposition vor dem Nomen mit Infinitivergänzung („um das Recht zu schweigen“).
            if &*lx == "um" && g.zu > i + 1 && nomen_supplement_before_zu(w, i, g.zu) {
                continue;
            }
            // Wiederholungsformel „Hieb um Hieb“, „ein um das andere Mal“.
            if &*lx == "um"
                && w.get(i + 1).is_some_and(|r| {
                    kl(r) == kl(p)
                        || matches!(r.text, "so" | "wieviel")
                        || (r.text == "das"
                            && w.get(i + 2)
                                .is_some_and(|n| matches!(n.text, "andere" | "andre")))
                })
            {
                continue;
            }
            // Zu-Infinitiv des Regenten („begann es um ihre Mundwinkel zu zucken“) und sein-zu-Passiv („ist ohne Wegsäule zu finden“).
            let zu_verb = w[..i].iter().any(|v| {
                finit_lemma(
                    v,
                    &[
                        "anfangen",
                        "aufhören",
                        "beginnen",
                        "beschließen",
                        "drohen",
                        "empfehlen",
                        "erlauben",
                        "gelingen",
                        "pflegen",
                        "planen",
                        "raten",
                        "scheinen",
                        "verbieten",
                        "vergessen",
                        "vermögen",
                        "versprechen",
                        "versuchen",
                        "vorhaben",
                        "wagen",
                    ],
                )
            });
            // Abgetrennter Verbzusatz am Ende des Regenten („finge sich alles an um sie zu drehen“).
            let addition_p = w[..i].iter().any(|v| {
                v.an.iter().any(|a| {
                    tags::finite(&a.tag).is_some()
                        && matches!(
                            format!("{}{}", kl(p), a.lemma).as_str(),
                            "anfangen"
                                | "aufhören"
                                | "vorhaben"
                                | "aufgeben"
                                | "anbieten"
                                | "ankündigen"
                                | "auffordern"
                                | "vorschlagen"
                                | "ablehnen"
                                | "zusagen"
                                | "absagen"
                        )
                })
            });
            // Passivumschreibung mit sein und zu-Infinitiv („ist ohne Wegsäule zu finden“): nur bei ohne/um mit einem Nomen als erstem Wort der Gruppe;
            // statt/anstatt und die unmittelbare Folge „ohne zu …“ bilden immer eine eigene Gruppe.
            let nomen_first = w.get(i + 1).is_some_and(|r| {
                r.first_upper() && !r.declared && r.has_tag(|t| t.starts_with("SUB"))
            });
            let sein_haben_p = nomen_first
                && matches!(&*lx, "ohne" | "um")
                && p.an.iter().any(|a| {
                    matches!(&*a.lemma, "sein" | "haben" | "bleiben")
                        && tags::finite(&a.tag).is_some()
                });
            let sein_np = nomen_first
                && matches!(&*lx, "ohne" | "um")
                && i >= 3
                && p.first_upper()
                && w[..i - 1]
                    .iter()
                    .rev()
                    .take(3)
                    .any(|v| finit_lemma(v, &["sein", "bleiben"]));
            if zu_verb || addition_p || sein_haben_p || sein_np {
                continue;
            }
            // Vor dem Anker steht kein weiteres Fokuswort der Einleitung („nur um zu …“: das Komma steht vor „nur“; unsicher, still).
            if lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &kl(p)) && &*kl(p) != "als" {
                continue;
            }
            // Reine Funktionswörter (Präposition, Konjunktion) bilden keinen Anker.
            if p.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"]))
                && !p.has_tag(|t| t.starts_with("ZUS"))
                && !p.declared
            {
                continue;
            }
            let konf = if direct { SICHER } else { WAHRSCHEINLICH };
            let evidence = vec![
                ev("anchor", p.text),
                ev("conjunction", x.text),
                ev("verb", w[g.inf].text),
                ev("expected", "comma"),
                ev("structure", "infinitivgruppe"),
            ];
            finding_word(ctx, ID_0090, p, konf, evidence);
        }
    }
}

/// Die Einleitung „um“, „ohne“, „statt“, „anstatt“ kann eine Infinitivgruppe einleiten (Bedingungen wie KOMMA-0042).
fn einleiter_ok(w: &[Wd], i: usize) -> bool {
    let p = &w[i - 1];
    let pl = kl(p);
    if p.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"]))
        && !p.has_tag(|t| t.starts_with("ZUS"))
        && !p.declared
        || matches!(&*pl, "und" | "oder" | "rund" | "genau" | "gerade")
    {
        return false;
    }
    if lists::has(lists::REFLEXIVES, &pl) {
        return false;
    }
    if w[i].text == "um" && (w.get(i + 1).is_none() || lists::has(lists::PREP_UM_NOUNS, p.text)) {
        return false;
    }
    // Eine frühere Einleitung ohne klar finites Verb dazwischen gehört zur selben Gruppe.
    !(0..i).any(|k| {
        lists::has(lists::INFINITIVE_INTRODUCERS, &w[k].lower())
            && !w[k + 1..i].iter().any(finit_clear)
    })
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0091

fn einleiter_vorfeld(ctx: &mut Ctx, teile: &[Part]) {
    for teil in teile {
        let w = teil.words;
        if w.len() < 3 {
            continue;
        }
        let first = &w[0];
        if first.declared || first.truncated || first.number {
            continue;
        }
        let lx = kl(first);
        if !matches!(&*lx, "um" | "ohne" | "statt" | "anstatt") {
            continue;
        }
        // Die Gruppe steht am Satzanfang (auch hinter einem öffnenden Anführungszeichen).
        if !satzanfang_before(ctx.text, first.start).0 {
            continue;
        }
        let Some(g) = zu_group(w, 1) else { continue };
        let Some(verb) = w.get(g.inf + 1) else {
            continue;
        };
        // Das finite Verb folgt unmittelbar (Verbzweitstellung nach dem Vorfeld).
        // Das Verb ist klar finit oder eine finite Pluralform, auf die ein Subjektpronomen folgt („hören wir“, „sehen sie“).
        let invertiert = verb.any_finite()
            && w.get(g.inf + 2)
                .is_some_and(|s| s.has_tag(|t| t.starts_with("PRO:PER:NOM")));
        if verb.declared || !(finit_clear(verb) || invertiert) {
            continue;
        }
        // „um … willen“ und Gruppen mit weiteren Einleitern sind keine Vorfeldgruppe.
        let anker = &w[g.inf];
        let direkt = g.zu == 1;
        let konf = if direkt { SICHER } else { WAHRSCHEINLICH };
        if already_reported(ctx, anker) {
            continue;
        }
        let evidence = vec![
            ev("anchor", anker.text),
            ev("conjunction", first.text),
            ev("verb", verb.text),
            ev("expected", "comma"),
            ev("structure", "infinitivgruppe-vorfeld"),
        ];
        finding_word(ctx, ID_0091, anker, konf, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0092 (Nomen)

/// Nomen mit zu-Infinitiv-Ergänzung (Inhaltsnomen; Klassenentscheidung wie KOMMA-0003, erweitert um dieselbe Klasse).
const NOMEN_ZU: &[&str] = &[
    "Absicht",
    "Angebot",
    "Angewohnheit",
    "Angst",
    "Anlass",
    "Anliegen",
    "Anspruch",
    "Anweisung",
    "Auflage",
    "Aufforderung",
    "Aufgabe",
    "Auftrag",
    "Aussicht",
    "Bedürfnis",
    "Befehl",
    "Befugnis",
    "Befürchtung",
    "Bemühen",
    "Bereitschaft",
    "Beschluss",
    "Bestreben",
    "Bitte",
    "Chance",
    "Drang",
    "Ehre",
    "Entscheidung",
    "Entschluss",
    "Erlaubnis",
    "Erwartung",
    "Fähigkeit",
    "Freiheit",
    "Furcht",
    "Gebot",
    "Gedanke",
    "Gefahr",
    "Gelegenheit",
    "Gewissheit",
    "Gewohnheit",
    "Glück",
    "Hoffnung",
    "Idee",
    "Kraft",
    "Lust",
    "Möglichkeit",
    "Mühe",
    "Mut",
    "Neigung",
    "Notwendigkeit",
    "Pflicht",
    "Plan",
    "Recht",
    "Sehnsucht",
    "Traum",
    "Überzeugung",
    "Verbot",
    "Verlangen",
    "Verpflichtung",
    "Versprechen",
    "Versuch",
    "Versuchung",
    "Vorhaben",
    "Vorsatz",
    "Vorschlag",
    "Verantwortung",
    "Vorstellung",
    "Weigerung",
    "Weisung",
    "Wille",
    "Wunsch",
    "Ziel",
    "Zusage",
    "Zwang",
];

/// Singularform eines Nomens mit Infinitivergänzung.
pub(super) fn nomen_class(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("SUB:") && a.tag.contains(":SIN") && NOMEN_ZU.contains(&&*a.lemma)
    })
}

/// Präpositionen, die nach einem Nomen meist dessen eigene Ergänzung einleiten („Lust auf Eis“, „Angst vor dem Hund“): kein sicherer Bezug.
fn nomen_praeposition(w: &Wd) -> bool {
    matches!(
        &*kl(w),
        "auf"
            | "über"
            | "vor"
            | "für"
            | "um"
            | "gegen"
            | "an"
            | "zu"
            | "nach"
            | "zum"
            | "zur"
            | "von"
            | "vom"
    )
}

/// Gemeinsame Vorprüfung für Nomen- und Adjektivbezug: die Erweiterung zwischen Bezugswort und Gruppe.
/// Rückgabe: die Erweiterungswörter, wenn die Gruppe erweitert ist (mindestens ein Wort, das keine Negation ist).
fn erweiterung<'a, 'b>(w: &'a [Wd<'b>], i: usize, g: &ZuGroup) -> Option<&'a [Wd<'b>]> {
    if g.zu <= i + 1 {
        return None;
    }
    let ext = &w[i + 1..g.zu];
    if ext.iter().all(negation) {
        return None;
    }
    Some(ext)
}

fn nomen_reference(ctx: &mut Ctx, teile: &[Part]) {
    for (ti, teil) in teile.iter().enumerate() {
        if eigene_gruppe(teile, ti) {
            continue;
        }
        let w = teil.words;
        for i in 0..w.len() {
            let n = &w[i];
            if !gross_word(n) || n.truncated || !nomen_class(n) {
                continue;
            }
            // KOMMA-FA (KOMMA-0092 Version 2): Ein Nomen ohne Begleiter und ohne finites Verb davor, das am Teilsatzanfang oder direkt hinter einem Namen oder einer Zahl steht
            // („Nürnberg Bitte 50 Prozent der Kosten zu erstatten“), ist Partikel oder Anrede, kein Bezugsnomen einer Infinitivgruppe.
            if i == 0
                || (!w[..i].iter().any(|x| x.any_finite() && !x.declared)
                    && (w[i - 1].number
                        || (w[i - 1].first_upper()
                            && !w[i - 1]
                                .has_tag(|t| t.starts_with("ART") || t.starts_with("ADJ")))))
            {
                continue;
            }
            let Some(g) = zu_group(w, i + 1) else {
                continue;
            };
            let Some(ext) = erweiterung(w, i, &g) else {
                continue;
            };
            let e0 = &ext[0];
            // Besteht die Erweiterung nur aus einem Attribut, das im Genitiv stehen kann („jedes seltene Talent fremder Zünfte zu studieren“), ist das
            // Nomen Objekt des Infinitivs; Genitiv und Dativ sind dabei nicht zu unterscheiden („die Absicht seiner Mutter zu helfen“): kein Befund.
            if ext
                .iter()
                .all(|x| x.an.iter().any(|a| a.tag.contains(":GEN:")))
            {
                continue;
            }
            // Folgt dem Nomen unmittelbar eine Verbform („ein Angebot machen zu können“), ist das Nomen deren Objekt (Funktionsverbgefüge), kein Regent.
            if verb_form_possible(e0) {
                continue;
            }
            // Genitivattribut („die Möglichkeit des Gegners zu fliehen“) und eigene Ergänzung des Nomens: kein sicherer Bezug.
            if matches!(&*kl(e0), "der" | "des" | "dem") || nomen_praeposition(e0) {
                continue;
            }
            // Ein modales oder pronominales Adverb (auch, wirklich, dazu) in der Gruppe: sie hängt am Verb bzw. am Objekt, nicht am Nomen.
            // Steht vor dem Adverb schon ein eigenes Objekt oder eine Präpositionalgruppe („die Chance den Zug noch zu erreichen“), ist das Nomen nicht
            // Objekt des Infinitivs, und das Adverb gehört zur Gruppe.
            if ext[0].has_tag(|t| t.starts_with("ADV:MOD"))
                || ext.iter().any(|x| x.has_tag(|t| t.starts_with("ADV:PRO")))
            {
                continue;
            }
            // Ein Adjektiv mit Infinitivergänzung davor (mit Kopula) regiert dieselbe Gruppe („bereit gegen eine Zusage alles zu gestehen“): das Komma steht hinter dem Adjektiv.
            if adjektiv_regiert_gruppe(w, i, g.inf) {
                continue;
            }
            // Nomen direkt nach Präposition (nach Möglichkeit) oder Vergleichspartikel: Adverbialgruppe, der Infinitiv hängt am Verb.
            if i >= 1
                && (w[i - 1].has_tag(|t| t.starts_with("PRP"))
                    && !w[i - 1].has_tag(|t| t.starts_with("ART"))
                    || matches!(&*kl(&w[i - 1]), "als" | "wie"))
            {
                continue;
            }
            // Idiom „bei der Gelegenheit“.
            if i >= 2
                && kl(&w[i - 2]) == "bei"
                && kl(&w[i - 1]) == "der"
                && n.an.iter().any(|a| &*a.lemma == "Gelegenheit")
            {
                continue;
            }
            // Verweiswort vor dem Artikel („daran gedacht das Angebot noch einmal zu prüfen“): das Verweiswort regiert die Gruppe.
            if i >= 1
                && w[i - 1].has_tag(|t| t.starts_with("ART"))
                && w[..i - 1]
                    .iter()
                    .any(|x| x.has_tag(|t| t.starts_with("ADV:PRO")))
            {
                continue;
            }
            // Idiom „zu wünschen übrig lassen“.
            if w.get(g.inf + 1).is_some_and(|x| kl(x) == "übrig") {
                continue;
            }
            // Ein Regent mit zu-Infinitiv steht davor: das Nomen kann Objekt des Infinitivs sein („versucht die Chance sofort zu nutzen“).
            if w[..i].iter().any(regent_zu_verb) {
                continue;
            }
            // Das Nomen ist Objekt eines Infinitivs davor oder steht in einer Reihung: andere Infinitive in der Gruppe sind schon ausgeschlossen.
            let evidence = vec![
                ev("anchor", n.text),
                ev("conjunction", "zu"),
                ev("noun", n.text),
                ev("verb", w[g.inf].text),
                ev("expected", "comma"),
                ev("structure", "infinitive"),
            ];
            finding_word(ctx, ID_0092, n, SICHER, evidence);
        }
    }
}

/// Zweites Komma der eingeschobenen, erweiterten Gruppe am Satzanfang: „Die Möglichkeit, das Passwort zurückzusetzen besteht nicht.“
/// Das Nomen steht am Ende des Vorgänger-Teilsatzes (Komma ist gesetzt), die Gruppe beginnt den folgenden Teilsatz, danach folgt unmittelbar
/// das finite Verb des Hauptsatzes. Eine nicht erweiterte Gruppe verlangt das Komma nicht.
fn nomen_closing(ctx: &mut Ctx, teile: &[Part]) {
    for pair in teile.windows(2) {
        let (before, after) = (&pair[0], &pair[1]);
        if before.boundary != Boundary::Comma {
            continue;
        }
        let Some(n) = before.words.last() else {
            continue;
        };
        if !gross_word(n) || !nomen_class(n) {
            continue;
        }
        // Das Nomen schließt eine Nominalgruppe am Satzanfang ab: davor nur Begleiter und Adjektive, kein Verb.
        let v = before.words;
        let Some(erst) = v.first() else { continue };
        if !satzanfang_before(ctx.text, erst.start).0
            || v[..v.len() - 1]
                .iter()
                .any(|x| x.any_finite() || x.has_tag(|t| t.starts_with("PRP")))
        {
            continue;
        }
        let nw = after.words;
        let Some(g) = zu_group(nw, 0) else { continue };
        if g.zu == 0 || nw[..g.zu].iter().all(negation) {
            continue;
        }
        let Some(verb) = nw.get(g.inf + 1) else {
            continue;
        };
        if verb.declared || !finit_clear(verb) {
            continue;
        }
        let anker = &nw[g.inf];
        let evidence = vec![
            ev("anchor", anker.text),
            ev("conjunction", "zu"),
            ev("noun", n.text),
            ev("verb", verb.text),
            ev("expected", "comma"),
            ev("structure", "infinitive-closing"),
        ];
        finding_word(ctx, ID_0092, anker, SICHER, evidence);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0093 (Adjektiv)

/// Adjektive mit Personenbezug und zu-Infinitiv-Ergänzung (Gefühl, Bereitschaft, Fähigkeit, Verpflichtung).
const ADJ_PERSON: &[&str] = &[
    "angehalten",
    "bemüht",
    "bereit",
    "berechtigt",
    "bestrebt",
    "dankbar",
    "entschlossen",
    "fähig",
    "froh",
    "gespannt",
    "gewillt",
    "gewohnt",
    "gewöhnt",
    "gezwungen",
    "glücklich",
    "leid",
    "neugierig",
    "stolz",
    "traurig",
    "überzeugt",
    "verpflichtet",
    "versucht",
];

/// Adjektive ohne Personenbezug: Komma nur mit „es“ als Subjekt (sonst Prädikativ mit dem Objekt als Subjekt: „leicht zu lösen“).
const ADJ_ES: &[&str] = &[
    "angenehm",
    "denkbar",
    "erlaubt",
    "gefährlich",
    "gut",
    "klug",
    "leicht",
    "möglich",
    "nötig",
    "notwendig",
    "ratsam",
    "richtig",
    "schade",
    "schön",
    "schwer",
    "schwierig",
    "sinnvoll",
    "unmöglich",
    "üblich",
    "verboten",
    "wichtig",
];

/// Prädikativ gebrauchtes Adjektiv in der Grundform (ADJ:PRD oder PA2:PRD, Lemma gleich dem Wort).
fn adjektiv_grundform<'a>(w: &Wd, liste: &'a [&str]) -> Option<&'a str> {
    let text = kl(w);
    if w.first_upper() || w.declared {
        return None;
    }
    w.an.iter()
        .find(|a| {
            (a.tag.starts_with("ADJ") || a.tag.starts_with("PA2"))
                && a.tag.contains(":PRD")
                && *a.lemma == *text
                && liste.contains(&&*text)
        })
        .and_then(|a| liste.iter().find(|l| **l == &*a.lemma).copied())
}

/// Ein früheres Adjektiv mit Infinitivergänzung (Kopula davor) regiert dieselbe zu-Gruppe wie ein späteres Nomen.
fn adjektiv_regiert_gruppe(w: &[Wd], to: usize, inf: usize) -> bool {
    (1..to).any(|j| {
        (adjektiv_grundform(&w[j], ADJ_PERSON).is_some()
            || adjektiv_grundform(&w[j], ADJ_ES).is_some())
            && kopula_before(w, j).is_some()
            && zu_group(w, j + 1).is_some_and(|g| g.inf == inf)
    })
}

/// Vor dem Adjektiv steht eine finite Form von sein, werden oder bleiben (höchstens vier Wörter davor, kein anderes finites Verb dazwischen).
/// Rückgabe: Index der Kopula.
fn kopula_before(w: &[Wd], i: usize) -> Option<usize> {
    let ab = i.saturating_sub(4);
    for j in (ab..i).rev() {
        if finit_lemma(&w[j], &["sein", "werden", "bleiben"]) {
            return Some(j);
        }
        if finit_clear(&w[j]) {
            return None;
        }
    }
    None
}

fn adjektiv_reference(ctx: &mut Ctx, teile: &[Part]) {
    for (ti, teil) in teile.iter().enumerate() {
        if eigene_gruppe(teile, ti) {
            continue;
        }
        let w = teil.words;
        for i in 1..w.len() {
            let a = &w[i];
            if a.truncated {
                continue;
            }
            let person = adjektiv_grundform(a, ADJ_PERSON).is_some();
            let with_es = adjektiv_grundform(a, ADJ_ES).is_some();
            if !person && !with_es {
                continue;
            }
            let Some(kj) = kopula_before(w, i) else {
                continue;
            };
            // Adjektive ohne Personenbezug: „es“ ist das Subjekt (zwischen Teilsatzanfang und Adjektiv), sonst Prädikativ.
            if with_es
                && !w[..i].iter().any(|x| {
                    !x.first_upper() && &*kl(x) == "es" || (x.first_upper() && x.text == "Es")
                })
            {
                continue;
            }
            let Some(g) = zu_group(w, i + 1) else {
                continue;
            };
            let Some(ext) = erweiterung(w, i, &g) else {
                continue;
            };
            let e0 = &ext[0];
            if verb_form_possible(e0) {
                continue;
            }
            // Genitiv- oder Präpositionalergänzung des Adjektivs („stolz auf ihn“, „fähig zu …“): kein sicherer Bezug.
            if e0.has_tag(|t| t.starts_with("PRP"))
                && matches!(
                    &*kl(e0),
                    "auf"
                        | "über"
                        | "für"
                        | "an"
                        | "vor"
                        | "um"
                        | "zu"
                        | "zum"
                        | "zur"
                        | "von"
                        | "vom"
                        | "nach"
                        | "gegenüber"
                )
            {
                continue;
            }
            // Steigerung oder Vergleich („so leicht wie möglich“) sind durch die Einleiter schon ausgeschlossen. Ein Verweiswort („bereit dazu, zu helfen“)
            // ist ein Korrelat (KOMMA-0007); ein modales Adverb („noch heute“) erweitert dagegen den Infinitiv.
            if ext.iter().any(|x| {
                x.has_tag(|t| t.starts_with("ADV:PRO")) && !x.has_tag(|t| t.starts_with("ADJ"))
            }) {
                continue;
            }
            // Die Kopula steht nach einem Infinitiv-Regenten mit zu („hat versucht, froh zu sein“) o. Ä.: kein Befund.
            if w[..kj].iter().any(regent_zu_verb) {
                continue;
            }
            let evidence = vec![
                ev("anchor", a.text),
                ev("conjunction", "zu"),
                ev("adjective", a.text),
                ev("verb", w[g.inf].text),
                ev("expected", "comma"),
                ev("structure", "infinitive"),
            ];
            finding_word(ctx, ID_0093, a, WAHRSCHEINLICH, evidence);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0095

/// Verben, die mit dem zu-Infinitiv ein mehrteiliges Prädikat bilden (RW 2024 § 73 E4: scheinen, pflegen, brauchen).
const PRAEDIKATSVERBAND: &[&str] = &["scheinen", "pflegen", "brauchen"];

fn praedikatsverband(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    for k in 0..teile.len().saturating_sub(1) {
        let (a, b) = (&teile[k], &teile[k + 1]);
        if a.boundary != Boundary::Comma {
            continue;
        }
        let aw = a.words;
        let Some(letztes) = aw.last() else { continue };
        let bw = b.words;
        if bw.is_empty() {
            continue;
        }
        let Some(komma) = seg.tokens.get(a.ende as usize) else {
            continue;
        };
        // (a) scheinen/pflegen/brauchen als letztes Wort, danach Komma und die zu-Gruppe: das Komma trennt das mehrteilige Prädikat.
        if finit_lemma(letztes, PRAEDIKATSVERBAND) && !letztes.first_upper() {
            // Vor dem Verb steht kein weiterer Regent mit zu-Gruppe (Verschachtelung bleibt still).
            let Some(g) = zu_group(bw, 0) else { continue };
            // Die Gruppe darf nicht von einem weiteren Wort nach dem Infinitiv fortgesetzt werden, das ein Nomen-Objekt ist („brauchen, zu essen, Brot“).
            let _ = g;
            let evidence = vec![
                ev("anchor", letztes.text),
                ev("verb", bw[g.inf].text),
                ev("conjunction", "zu"),
                ev("expected", "none"),
                ev("structure", "praedikatsverband"),
            ];
            hilfe::finding_remove(ctx, ID_0095, komma, SICHER, evidence);
            continue;
        }
        // (b) „Den Nationalpark gilt es, zu schützen“: das vorangestellte Objekt gehört zur Gruppe; das Komma trennt „zu“ von seinem Objekt.
        if aw.len() >= 3 && kl(letztes) == "es" && finit_lemma(&aw[aw.len() - 2], &["gelten"]) {
            let vorfeld = &aw[..aw.len() - 2];
            // Das Vorfeld ist eine Nominalgruppe (auch mit Präpositionalattribut: „Die Burg von Hallgrim“), nicht mit Adverb oder Präposition am Anfang.
            let np_ok = !vorfeld.is_empty()
                && vorfeld.iter().all(|x| {
                    !x.any_finite() || x.has_tag(|t| t.starts_with("ART") || t.starts_with("SUB"))
                })
                && vorfeld.iter().all(|x| {
                    x.has_tag(|t| {
                        tags::any_prefix(
                            t,
                            &[
                                "ART",
                                "ADJ",
                                "SUB",
                                "EIG",
                                "PRP",
                                "PRO:POS",
                                "PRO:DEM",
                                "PRO:IND",
                                "PRO:PER:AKK",
                                "PRO:PER:DAT",
                            ],
                        )
                    }) || x.declared
                        || (x.an.is_empty() && x.first_upper())
                })
                && vorfeld.first().is_some_and(|x| {
                    x.declared
                        || (!x.has_tag(|t| t.starts_with("PRP"))
                            && (x.first_upper()
                                || x.has_tag(|t| {
                                    tags::any_prefix(
                                        t,
                                        &["ART", "PRO:POS", "PRO:DEM", "PRO:IND", "PRO:PER"],
                                    )
                                })))
                })
                && vorfeld.last().is_some_and(|x| {
                    x.declared || x.first_upper() || x.has_tag(|t| t.starts_with("PRO:PER"))
                })
                && vorfeld
                    .first()
                    .is_some_and(|x| !x.text.eq_ignore_ascii_case("es"));
            if !np_ok {
                continue;
            }
            // Die Gruppe ist nackt: „zu“ + Infinitiv, nichts sonst (das Objekt steht im Vorfeld).
            if bw.len() == 2 && is_zu_inf(bw, 0) {
                let evidence = vec![
                    ev("anchor", letztes.text),
                    ev("verb", bw[1].text),
                    ev("conjunction", "zu"),
                    ev("expected", "none"),
                    ev("structure", "gilt-es"),
                ];
                hilfe::finding_remove(ctx, ID_0095, komma, SICHER, evidence);
            }
        }
    }
}
