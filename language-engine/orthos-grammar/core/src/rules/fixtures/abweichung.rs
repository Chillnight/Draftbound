// W7-GrammatikEngine: Erwartete Abweichungen der Paritaetstests (GL-P1 Runde 2, Opus 17.10.), nur Testcode, vorbehaltlich C0.
// Erwartung (JS-Referenz) und Kern werden je Regel und Span gepaart. Jede Abweichung (fehlt, zusätzlich, Sicherheit,
// Einfuegung, Ersatz, Ersatzsicherheit, Reihenfolge) muss in tests/fixtures/w7-ge/erwartete-abweichungen.json stehen:
// Suite, Fall, Region, Abweichung, Zweig, Begründung, Normbezug. Ungelistete Abweichungen und veraltete Einträge schlagen fehl.
// Bericht (optional): W7_ABWEICHUNG_BERICHT=<Pfad> schreibt alle beobachteten Abweichungen als JSON (für die Pflege der Liste).
#![allow(dead_code)]

use super::json::parse;
use crate::contract::{Certainty, EditSafety, RawFinding};
use crate::rules::RULES;

const ERWARTET_JSON: &str =
    include_str!("../../../../../../tests/fixtures/w7-ge/erwartete-abweichungen.json");
const NO_INSERTION: u32 = u32::MAX;

/// Erwartung eines Befundes (JS-Referenz) in der Form, die der Abgleich braucht.
pub struct Should {
    pub regel: u16,
    pub start: u32,
    pub ende: u32,
    pub einfuegung: Option<u32>,
    pub replacement: Vec<String>,
    pub replacement_certainty: EditSafety,
    pub sicherheit: Certainty,
}

/// Eine beobachtete Abweichung: Fall, Region, Schlüssel (Text), Regel, Ist- und Sollwert für den Bericht.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Abw {
    pub case: String,
    pub region: String,
    pub text: String,
    pub regel: String,
    pub is: String,
    pub should: String,
}

fn rule_name(idx: u16) -> &'static str {
    RULES.get(idx as usize).map_or("?", |r| r.id)
}

fn certainty_name(c: Certainty) -> &'static str {
    match c {
        Certainty::Certain => "certain",
        Certainty::Likely => "likely",
        Certainty::Ambiguous => "ambiguous",
        Certainty::Unknown => "unknown",
    }
}

fn abw(fall: &str, region: &str, text: String, regel: &str, ist: &str, soll: &str) -> Abw {
    Abw {
        case: fall.to_string(),
        region: region.to_string(),
        text,
        regel: regel.to_string(),
        is: ist.to_string(),
        should: soll.to_string(),
    }
}

/// Paart Erwartung und Ergebnis je Regel und Span (erster freier Treffer) und liefert alle Abweichungen des Falls.
pub fn abgleich(fall: &str, region: &str, soll: &[Should], ist: &[RawFinding]) -> Vec<Abw> {
    let mut out = Vec::new();
    let mut free = vec![true; ist.len()];
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    for (i, e) in soll.iter().enumerate() {
        let regel = rule_name(e.regel);
        let span = format!("{}-{}", e.start, e.ende);
        let hit = ist
            .iter()
            .enumerate()
            .find(|(j, g)| free[*j] && g.rule == e.regel && g.start == e.start && g.end == e.ende)
            .map(|(j, _)| j);
        match hit {
            None => out.push(abw(
                fall,
                region,
                format!("fehlt {regel} {span}"),
                regel,
                "-",
                "Befund",
            )),
            Some(j) => {
                free[j] = false;
                pairs.push((i, j));
                let g = &ist[j];
                if g.insertion != NO_INSERTION && Some(g.insertion) != e.einfuegung
                    || g.insertion == NO_INSERTION && e.einfuegung.is_some()
                {
                    out.push(abw(
                        fall,
                        region,
                        format!("Einfuegung {regel} {span}"),
                        regel,
                        "abweichend",
                        "abweichend",
                    ));
                }
                let replacement_is: Vec<&str> =
                    g.replacements.iter().map(|r| r.value.as_str()).collect();
                let replacement_should: Vec<&str> =
                    e.replacement.iter().map(|s| s.as_str()).collect();
                if replacement_is != replacement_should {
                    out.push(abw(
                        fall,
                        region,
                        format!("Ersatz {regel} {span}"),
                        regel,
                        "abweichend",
                        "abweichend",
                    ));
                }
                if g.replacements
                    .iter()
                    .any(|r| r.safety != e.replacement_certainty)
                {
                    out.push(abw(
                        fall,
                        region,
                        format!("Ersatzsicherheit {regel} {span}"),
                        regel,
                        "abweichend",
                        "abweichend",
                    ));
                }
                if g.certainty != e.sicherheit {
                    let is_s = certainty_name(g.certainty);
                    let should_s = certainty_name(e.sicherheit);
                    out.push(abw(
                        fall,
                        region,
                        format!("Sicherheit {regel} {span} ist {is_s} soll {should_s}"),
                        regel,
                        is_s,
                        should_s,
                    ));
                }
            }
        }
    }
    for (j, g) in ist.iter().enumerate() {
        if free[j] {
            let regel = rule_name(g.rule);
            out.push(abw(
                fall,
                region,
                format!("zusätzlich {regel} {}-{}", g.start, g.end),
                regel,
                "Befund",
                "-",
            ));
        }
    }
    // Reihenfolge der gepaarten Befunde wie in der Erwartung (Ausgabe der JS-Referenz).
    if pairs.windows(2).any(|w| w[0].1 > w[1].1) {
        out.push(abw(
            fall,
            region,
            "Reihenfolge".to_string(),
            "-",
            "abweichend",
            "abweichend",
        ));
    }
    out
}

/// Prueft die beobachteten Abweichungen einer Suite gegen die Liste. Liefert Fehlertexte (leer = gruen): ungelistete
/// Abweichungen und veraltete Einträge der Suite.
pub fn check(suite: &str, beobachtet: &[Abw]) -> Vec<String> {
    if let Ok(path) = std::env::var("W7_ABWEICHUNG_BERICHT") {
        let mut s = String::from("[\n");
        for (k, a) in beobachtet.iter().enumerate() {
            let komma = if k + 1 < beobachtet.len() { "," } else { "" };
            s.push_str(&format!(
                "  {{\"suite\":\"{}\",\"fall\":\"{}\",\"region\":\"{}\",\"abweichung\":\"{}\",\"regel\":\"{}\",\"ist\":\"{}\",\"soll\":\"{}\"}}{}\n",
                esc(suite), esc(&a.case), esc(&a.region), esc(&a.text), esc(&a.regel), esc(&a.is), esc(&a.should), komma
            ));
        }
        s.push_str("]\n");
        let _ = std::fs::write(path, s);
    }
    let doc = match parse(ERWARTET_JSON) {
        Ok(d) => d,
        Err(e) => return vec![format!("erwartete-abweichungen.json nicht lesbar: {e}")],
    };
    let entries = doc.get("eintraege").and_then(|x| x.as_arr()).unwrap_or(&[]);
    let mut allowed: Vec<(String, String, String)> = Vec::new();
    for e in entries {
        let s = |k: &str| e.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        if s("suite") == suite {
            allowed.push((s("fall"), s("region"), s("abweichung")));
        }
    }
    let beob: Vec<(String, String, String)> = beobachtet
        .iter()
        .map(|a| (a.case.clone(), a.region.clone(), a.text.clone()))
        .collect();
    let mut error = Vec::new();
    for b in &beob {
        if !allowed.contains(b) {
            error.push(format!("ungelistet {} ({}): {}", b.0, b.1, b.2));
        }
    }
    for e in &allowed {
        if !beob.contains(e) {
            error.push(format!("veraltet {} ({}): {}", e.0, e.1, e.2));
        }
    }
    error
}

fn esc(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}
