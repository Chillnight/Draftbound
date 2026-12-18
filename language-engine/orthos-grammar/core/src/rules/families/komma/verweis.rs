// W7-GrammatikEngine: Familie KOMMA, Infinitivkomma nach Verweiswort OG-DE-KOMMA-0007 (Komma vor einer erweiterten
// zu-Infinitivgruppe fehlt, die auf ein Verweiswort des Hauptsatzes bezogen ist), vorbehaltlich C0. Teilaufgabe M3-D7.
// Grundlage: Q-N01 RW2024 § 73 E1 (Z. 13874–13880: infinite Nebensätze ohne einleitenden Ausdruck sind von Verben, Nomen,
// Adjektiven oder von Korrelaten bzw. Verweiswörtern im übergeordneten Satz abhängig und werden mit Komma abgegrenzt;
// Z. 13788–13830). Muster: Verweiswort (daran, darauf, es …) im Mittelfeld, danach der Kopf (Partizip II oder finites
// Vollverb) unmittelbar vor der Gruppe; die Gruppe ist erweitert (mindestens ein Wort vor „zu“ oder ein einteiliger
// zu-Infinitiv nach einem Gruppenwort). Befund am Kopf. Ausschluss: Verben der Liste verb_ausgeschlossen (E4, 2.5.5,
// Phasenverben, Funktionsverb), „es“ am Satzanfang (Vorfeld) und jede Gruppe mit Präposition, Konjunktion oder Finitum.
use super::liste;
use super::liste_m3 as m3;
use super::lowercase;
use super::Part;
use crate::rules::clause::clearly_finite;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0007: &str = "OG-DE-KOMMA-0007";
/// Konfidenz (Tausendstel): sicher (900). RA (GLP1-027 und GL2C-005, Fachurteil G27): Mit einem Verweiswort (darauf, daran,
/// dazu, es …) ist das Komma vor dem erweiterten zu-Infinitiv unabhängig vom Kopfverb Pflicht, außer bei E4-Verben (mehrteiliges
/// Prädikat, Liste verb_ausgeschlossen). Grundlage RW2024 § 73 E1 („darauf gehofft, die Wahl zu gewinnen“).
const KONF_0007_SICHER: u16 = 900;

/// Prüft die Teilsätze eines Satzes auf Verweiswort-Infinitive. O(w) je Teilsatz.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    for part in parts {
        if part.rede {
            continue;
        }
        let w = &part.words;
        for v in 1..w.len() {
            let Some(verweis) = w.get(v) else { continue };
            if verweis.declared || !m3::verweiswort(&lowercase(verweis.text)) {
                continue;
            }
            // RA (Erkennungslogik, Gegenfall AT-D-28): „es“ als Subjekt vor einem finiten Verb ist kein Verweiswort
            // („…, und es beginnt bald zu schneien“); das Korrelat ist ein Akkusativ- oder Platzhalterpronomen ohne finites Verb.
            if lowercase(verweis.text) == "es" && w.get(v + 1).is_some_and(clearly_finite) {
                continue;
            }
            let Some(h) = korrelat_kopf(w, v) else {
                continue;
            };
            if zu_group_end(w, h + 1).is_none() {
                continue;
            }
            let Some(head) = w.get(h) else { continue };
            if head.an.iter().any(|a| liste::verb_excluded(&a.lemma)) {
                continue;
            }
            let evidence = vec![
                ev("anchor", head.text),
                ev("pronoun", verweis.text),
                ev("verb", head.text),
                ev("expected", "comma"),
                ev("structure", "infinitive-correlate"),
            ];
            finding(ctx, head, evidence, KONF_0007_SICHER);
        }
    }
}

/// Der Kopf des Hauptsatzes nach dem Verweiswort w[v]: das erste Wort (höchstens vier Schritte) mit Partizip II oder
/// finitem Vollverb. Dazwischen nur Hilfsverben, Modalverben, Adverbien, Negation und Gradpartikeln. None sonst.
fn korrelat_kopf(w: &[Wd], v: usize) -> Option<usize> {
    for h in (v + 1)..w.len().min(v + 5) {
        let x = w.get(h)?;
        if x.declared || x.truncated {
            return None;
        }
        if head_fits(x) {
            return Some(h);
        }
        if !between_allowed(x) {
            return None;
        }
    }
    None
}

/// Kopf: Partizip II oder finites Vollverb (kein Hilfs- oder Modalverb).
fn head_fits(x: &Wd) -> bool {
    x.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA2"))
        || (clearly_finite(x)
            && !x.has_tag(|t| t.starts_with("VER:AUX") || t.starts_with("VER:MOD")))
}

/// Wort zwischen Verweiswort und Kopf: Hilfs- oder Modalverb, Adverb, Negation oder Gradpartikel.
fn between_allowed(x: &Wd) -> bool {
    x.has_tag(|t| {
        t.starts_with("VER:AUX")
            || t.starts_with("VER:MOD")
            || t.starts_with("ADV")
            || t.starts_with("NEG")
    }) || tags::negation(&lowercase(x.text))
        || m3::between_fragewort(&lowercase(x.text))
}

/// Erweiterte zu-Gruppe ab w[g]: Gruppenwörter (Adverb, Negation, Artikel, Adjektiv, Substantiv, Demonstrativ- und
/// Possessivpronomen, Partizip II), danach „zu“ + Infinitiv oder ein einteiliger zu-Infinitiv (EIZ). Die Gruppe muss vor
/// dem zu-Infinitiv mindestens ein Wort haben. Rückgabe: Index des zu-Infinitivs. O(w).
fn zu_group_end(w: &[Wd], g: usize) -> Option<usize> {
    let mut erweitert = false;
    for k in g..w.len() {
        let x = w.get(k)?;
        if x.declared || x.truncated {
            return None;
        }
        if x.has_tag(tags::ver_eiz) {
            return if erweitert { Some(k) } else { None };
        }
        if lowercase(x.text) == "zu" {
            let n = w.get(k + 1)?;
            return if erweitert && !n.declared && n.has_tag(tags::ver_inf) {
                Some(k + 1)
            } else {
                None
            };
        }
        if !gruppenwort(x) {
            return None;
        }
        erweitert = true;
    }
    None
}

/// Wort innerhalb der erweiterten Gruppe (ohne Finitum, ohne Präposition, ohne Konjunktion).
fn gruppenwort(x: &Wd) -> bool {
    !x.any_finite()
        && (x.has_tag(|t| {
            tags::any_prefix(
                t,
                &[
                    "ADV", "ART", "ADJ", "SUB", "EIG", "PA2", "PRO:DEM", "PRO:POS", "PRO:IND",
                    "NEG",
                ],
            )
        }) || tags::negation(&lowercase(x.text)))
}

/// Ein Befund am Kopf mit Ersatz „Kopf,“ (Einfügung hinter dem Kopf, MinimalInsert).
fn finding(ctx: &mut Ctx, kopf: &Wd, evidence: Vec<(String, String)>, konf: u16) {
    super::finding_word(ctx, ID_0007, kopf, konf, evidence);
}
