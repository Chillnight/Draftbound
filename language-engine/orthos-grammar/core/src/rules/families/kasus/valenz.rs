// W7-GrammatikEngine GL-2b: Zugriff auf die eigene Valenz- und Rektionsliste (Auftrag GL-4, valenz-eigen.json). Die Daten
// stehen generiert in valenz_daten.rs (tools/w7-gl-2b/erzeuge-valenz-rust.mjs). Keine gesperrten Bestandsdaten (PM N-9),
// keine Crates. Lesen über binäre Suche (Liste sortiert nach Lemma); Rahmentokens als Teilmengen der Liste.
// Die Sicherheitsklasse folgt GLE-13: ohne Normstelle („norm“ = false) erzeugt eine Regel höchstens „likely“.

/// Verb mit Rahmen (je Rahmen „pflicht|fakultativ“, Tokens durch Komma getrennt).
#[derive(Debug)]
pub struct VerbEntry {
    pub lemma: &'static str,
    pub rahmen: &'static [&'static str],
    pub norm: bool,
    pub sicher: bool,
}

/// Adjektiv mit Rektionsrahmen (Aufbau wie bei Verben).
#[derive(Debug)]
pub struct AdjEntry {
    pub lemma: &'static str,
    pub rahmen: &'static [&'static str],
    pub norm: bool,
    pub sicher: bool,
}

/// Präposition mit Kasusliste (Tokens „akk“, „dat“, „gen“), Typ (z. B. „einfach“, „wechselpraeposition“).
#[derive(Debug)]
pub struct PraepEntry {
    pub lemma: &'static str,
    pub kasus: &'static [&'static str],
    pub ty: &'static str,
    pub norm: bool,
    pub sicher: bool,
}

pub use super::valenz_daten::{ADJEKTIVE, PRAEPOSITIONEN, VERBEN};

/// Verb-Eintrag zu einem Lemma (exakte Schreibung).
pub fn verb(lemma: &str) -> Option<&'static VerbEntry> {
    VERBEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .and_then(|i| VERBEN.get(i))
}

/// Präposition der Liste (Kleinschreibung).
pub fn praeposition(lemma: &str) -> Option<&'static PraepEntry> {
    PRAEPOSITIONEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .and_then(|i| PRAEPOSITIONEN.get(i))
}

/// Pflicht- und fakultative Tokens eines Rahmens „pflicht|fakultativ“.
pub fn frame_tokens(rahmen: &'static str) -> (Vec<&'static str>, Vec<&'static str>) {
    let (required, fakultativ) = rahmen.split_once('|').unwrap_or((rahmen, ""));
    let parts =
        |s: &'static str| -> Vec<&'static str> { s.split(',').filter(|t| !t.is_empty()).collect() };
    (parts(required), parts(fakultativ))
}

/// Alle Tokens aller Rahmen eines Eintrags (pflicht und fakultativ).
#[allow(dead_code)] // PERF-1: in der Produktion nicht mehr benutzt (rahmen_enthaelt); Tests prüfen die Funktion weiter.
pub fn alle_tokens(rahmen: &'static [&'static str]) -> Vec<&'static str> {
    rahmen
        .iter()
        .flat_map(|r| {
            let (p, f) = frame_tokens(r);
            p.into_iter().chain(f)
        })
        .collect()
}

/// Präpositionalrahmen („präp:<P>+<K>“) als (Präposition, Kasus, pflicht) über alle Rahmen. Kasus ist „akk“, „dat“ oder „gen“.
#[allow(dead_code)] // PERF-1: in der Produktion nicht mehr benutzt (praep_enthaelt, einziger_praepositionalrahmen); Tests prüfen die Funktion.
pub fn praep_frame(rahmen: &'static [&'static str]) -> Vec<(&'static str, &'static str, bool)> {
    let mut out: Vec<(&'static str, &'static str, bool)> = Vec::new();
    for r in rahmen {
        let (pflicht, fakultativ) = frame_tokens(r);
        for (liste, pflichtig) in [(pflicht, true), (fakultativ, false)] {
            for t in liste {
                if let Some((p, k)) = t.strip_prefix("präp:").and_then(|x| x.split_once('+')) {
                    if !out.iter().any(|(q, c, _)| *q == p && *c == k) {
                        out.push((p, k, pflichtig));
                    }
                }
            }
        }
    }
    out
}

/// PERF-1b (M6): Wie `alle_tokens(rahmen).contains(&token)`, ohne Vektor (Pflicht- und fakultative Tokens, leere ausgenommen).
pub fn frame_contains(rahmen: &'static [&'static str], token: &str) -> bool {
    rahmen.iter().any(|&r| {
        let (pflicht, fakultativ) = r.split_once('|').unwrap_or((r, ""));
        pflicht
            .split(',')
            .chain(fakultativ.split(','))
            .any(|t| !t.is_empty() && t == token)
    })
}

/// PERF-1b (M6): Wahr, wenn ein Rahmen als Pflichtteil genau ein Token trägt und dieses `token` ist (wie die Prüfung über
/// `rahmen_tokens` und die Einzelpflicht in rektion.rs), ohne Vektor.
pub fn single_required(rahmen: &'static [&'static str], token: &str) -> bool {
    rahmen.iter().any(|&r| {
        let pflicht = r.split_once('|').map_or(r, |(p, _)| p);
        let mut teile = pflicht.split(',').filter(|t| !t.is_empty());
        matches!((teile.next(), teile.next()), (Some(t), None) if t == token)
    })
}

/// PERF-1b (M6): Wie `praep_rahmen(rahmen).iter().any(|(pp, _, _)| *pp == praeposition)`, ohne Vektor.
pub fn praep_contains(rahmen: &'static [&'static str], praeposition: &str) -> bool {
    rahmen.iter().any(|&r| {
        let (pflicht, fakultativ) = r.split_once('|').unwrap_or((r, ""));
        pflicht.split(',').chain(fakultativ.split(',')).any(|t| {
            t.strip_prefix("präp:")
                .and_then(|x| x.split_once('+'))
                .is_some_and(|(p, _)| p == praeposition)
        })
    })
}

/// PERF-1b (M6): Wie `einziger_praep` in rektion.rs (genau ein Präpositionalrahmen über alle Rahmen), ohne Vektor. Gleiches
/// Ergebnis wie praep_rahmen, weil praep_rahmen je (Präposition, Kasus) nur einmal führt: genau dann, wenn alle
/// Präpositionalrahmen dasselbe Paar tragen und es mindestens einen gibt.
pub fn einziger_praepositionalrahmen(
    rahmen: &'static [&'static str],
) -> Option<(&'static str, &'static str)> {
    let mut result: Option<(&'static str, &'static str)> = None;
    for &r in rahmen {
        let (pflicht, fakultativ) = r.split_once('|').unwrap_or((r, ""));
        for t in pflicht.split(',').chain(fakultativ.split(',')) {
            if let Some((p, k)) = t.strip_prefix("präp:").and_then(|x| x.split_once('+')) {
                match result {
                    None => result = Some((p, k)),
                    Some((q, c)) if q == p && c == k => {}
                    Some(_) => return None,
                }
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_sorted_and_unambiguous() {
        for (name, names) in [
            ("verben", VERBEN.iter().map(|e| e.lemma).collect::<Vec<_>>()),
            (
                "adjektive",
                ADJEKTIVE.iter().map(|e| e.lemma).collect::<Vec<_>>(),
            ),
            (
                "praepositionen",
                PRAEPOSITIONEN.iter().map(|e| e.lemma).collect::<Vec<_>>(),
            ),
        ] {
            assert!(
                names.windows(2).all(|w| w[0] < w[1]),
                "{name}: streng aufsteigend sortiert"
            );
        }
        assert_eq!(VERBEN.len(), 602);
        assert_eq!(ADJEKTIVE.len(), 92);
        assert_eq!(PRAEPOSITIONEN.len(), 77);
    }

    #[test]
    fn beispiele_der_liste() {
        assert_eq!(verb("gedenken").map(|e| e.rahmen), Some(&["gen|"][..]));
        assert_eq!(
            verb("warten").map(|e| praep_frame(e.rahmen)),
            Some(vec![("auf", "akk", false)])
        );
        assert!(verb("helfen").is_some_and(|e| e.norm && e.sicher));
        assert!(praeposition("ab").is_some_and(|p| p.kasus == ["dat", "akk"] && p.ty == "einfach"));
        assert!(praeposition("zufolge").is_some_and(|p| p.kasus == ["dat", "gen"]));
        assert!(praeposition("innerhalb").is_some_and(|p| p.kasus == ["gen", "dat"]));
        assert!(praeposition("gibtesnicht").is_none());
    }

    #[test]
    fn rahmen_zerlegung() {
        assert_eq!(
            frame_tokens("akk,dat|gen"),
            (vec!["akk", "dat"], vec!["gen"])
        );
        assert_eq!(frame_tokens("|"), (vec![], vec![]));
    }
}
