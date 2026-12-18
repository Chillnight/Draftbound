// W7-GrammatikEngine: Tests der Teilaufgabe M4-D13 (Familie KOMMA, OG-DE-KOMMA-0008 bis 0012), vorbehaltlich C0.
// End-zu-Ende-Tests über crate::check_text mit der echten CoreLexicon (Lexikon und Seed/Delta wie in komma/tests.rs).
// Die Fälle stehen in tests/fixtures/w7-ge/komma-m4-faelle.tsv (eine Quelle für diese Tests und für tests/w7-ge-komma-m4.test.mjs).
// Je Regel: mindestens 8 Positiv-, 8 Negativ- und 4 Mehrdeutigkeitsfälle; jeder Fall in allen drei Regionen. Erwartet wird die
// vollständige Menge der Befunde der Familie KOMMA und der D1-Kommaregeln je Satz (Doppelbefunde fallen dadurch auf).
use crate::check_text;
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];

/// Fallliste (TSV, Kopfzeile in der ersten Zeile). Spalten: id, regel, gruppe, satz, erwartung.
const FAELLE: &str = include_str!("../../../../../../../tests/fixtures/w7-ge/komma-m4-faelle.tsv");

/// Ein Fall der Fallliste mit Erwartung als (Regel-ID, Ankertext, Sicherheit).
struct Fall<'a> {
    id: &'a str,
    regel: &'a str,
    group: &'a str,
    satz: &'a str,
    expectation: Vec<(&'a str, &'a str, &'a str)>,
}

/// Liest die Fallliste. Fehlt die Spalte „erwartung“ (leere Erwartung ohne abschließenden Tabulator), gilt sie als leer.
/// Zeilen mit weniger als vier Spalten entfallen (die Kopfzeile ist die erste Zeile und wird übersprungen).
fn cases() -> Vec<Fall<'static>> {
    FAELLE
        .lines()
        .skip(1)
        .filter_map(|line| {
            let columns: Vec<&'static str> = line.split('\t').collect();
            if columns.len() < 4 {
                return None;
            }
            let (id, regel, gruppe, satz) = (columns[0], columns[1], columns[2], columns[3]);
            let expectation_text: &'static str = columns.get(4).copied().unwrap_or("");
            let erwartung: Vec<(&'static str, &'static str, &'static str)> = expectation_text
                .split('|')
                .filter(|e| !e.is_empty())
                .filter_map(|e| {
                    let mut parts = e.split('@');
                    Some((parts.next()?, parts.next()?, parts.next()?))
                })
                .collect();
            Some(Fall {
                id,
                regel,
                group: gruppe,
                satz,
                expectation: erwartung,
            })
        })
        .collect()
}

/// Sicherheitsklasse aus dem Fixturetext.
fn sicherheit(text: &str) -> Option<Certainty> {
    match text {
        "Certain" => Some(Certainty::Certain),
        "Likely" => Some(Certainty::Likely),
        "Ambiguous" => Some(Certainty::Ambiguous),
        _ => None,
    }
}

/// Relevante Komma-Befunde (D1-Kommaregeln und die Familie KOMMA) als (Regel-ID, Ankertext, Sicherheit), sortiert.
/// Ein Löschbefund hat den Ankertext „,“. Die Sortierung ist nach Regel-ID und Ankertext.
fn komma_findings(
    text: &str,
    region: Region,
    lex: &CoreLexicon,
) -> Vec<(String, String, Certainty)> {
    let (_seg, funde) = check_text(text, region, lex, 0);
    let mut out: Vec<(String, String, Certainty)> = funde
        .iter()
        .filter_map(|f| {
            let id = RULES.get(f.rule as usize)?.id;
            if !(id.starts_with("OG-DE-KOMMA") || id.starts_with("DB-DE-COMMA"))
                || id == "OG-DE-KOMMA-0080"
            {
                return None;
            }
            let anchor = text.get(f.start as usize..f.end as usize)?.to_string();
            Some((id.to_string(), anchor, f.certainty))
        })
        .collect();
    out.sort_by(|a, b| (a.0.as_str(), a.1.as_str()).cmp(&(b.0.as_str(), b.1.as_str())));
    out
}

/// Explorationslauf (nur mit --ignored): liest Sätze aus der Datei in $M4_SAETZE (eine Zeile je Satz) und gibt je Region
/// alle Befunde der Familie KOMMA aus. Dient der Abnahme der Muster; kein Teil des Standardlaufs.
#[test]
#[ignore]
fn m4_explorer() {
    let Ok(path) = std::env::var("M4_SAETZE") else {
        return;
    };
    let text = std::fs::read_to_string(&path).expect("Satzdatei lesen");
    let lex = super::tests::lexikon();
    for zeile in text.lines() {
        let satz = zeile.trim();
        if satz.is_empty() || satz.starts_with('#') {
            continue;
        }
        for region in REGIONEN {
            let (_seg, funde) = check_text(satz, region, &lex, 0);
            let mut teile: Vec<String> = Vec::new();
            for f in &funde {
                let Some(r) = RULES.get(f.rule as usize) else {
                    continue;
                };
                if !r.id.starts_with("OG-DE-KOMMA") || r.id == "OG-DE-KOMMA-0080" {
                    continue;
                }
                let anker = satz.get(f.start as usize..f.end as usize).unwrap_or("?");
                teile.push(format!(
                    "{} anker={:?} ins={} {:?}",
                    r.id, anker, f.insertion, f.certainty
                ));
            }
            println!("{satz} | {region:?} | {}", teile.join(" ; "));
        }
    }
}

/// Die neuen Regeln stehen am Ende des Blocks KOMMA, in der Reihenfolge 0008 bis 0012, in Version 1 und Familie KOMMA.
#[test]
fn m4_regeln_stehen_im_block_mit_version_eins() {
    let ids = [
        "OG-DE-KOMMA-0008",
        "OG-DE-KOMMA-0009",
        "OG-DE-KOMMA-0010",
        "OG-DE-KOMMA-0011",
        "OG-DE-KOMMA-0012",
    ];
    let before = rule_index("OG-DE-KOMMA-0007").expect("Regel 0007 im Block KOMMA");
    for (k, id) in ids.iter().enumerate() {
        let idx = rule_index(id).expect("neue Regel im Block KOMMA");
        assert_eq!(idx, before + 1 + k as u16, "Reihenfolge am Blockende: {id}");
        assert_eq!(RULES[idx as usize].id, *id);
        assert_eq!(RULES[idx as usize].family, "KOMMA");
        // GL-2a (Runde 1): 0008, 0010 und 0011 sind ausgebaut und haben Regelversion 2 (Review C0-K08).
        // QG3: KOMMA-0011 ist Version 3 (Vorschlag bei „wehe“ hinter „wehe“).
        // QG5 M2/R1-1: KOMMA-0010 is version 4 (related span and evidence key "reading").
        let version = if *id == "OG-DE-KOMMA-0010" {
            4
        } else if *id == "OG-DE-KOMMA-0011" {
            3
        } else if *id == "OG-DE-KOMMA-0008" {
            2
        } else {
            1
        };
        assert_eq!(RULES[idx as usize].version, version);
        // KOMMA-0012 has no short reference.
        let norm_ref = RULES[idx as usize].norm_ref;
        assert!(
            norm_ref.starts_with("RW 2024 § ")
                || (*id == "OG-DE-KOMMA-0012" && norm_ref.is_empty()),
            "short norm reference: {id}"
        );
    }
    // B-E1 (Katalog Teil E) hängt KOMMA-0013 bis -0026 an; die erste angehängte Regel steht nach B-G1 bei Index 131.
    assert_eq!(rule_index("OG-DE-KOMMA-0013"), Some(131));
}

/// Jede Regel hat mindestens acht Positiv-, acht Negativ- und vier Mehrdeutigkeitsfälle.
#[test]
fn m4_regeln_haben_mindestbestand_an_faellen() {
    let alle = cases();
    for id in [
        "OG-DE-KOMMA-0008",
        "OG-DE-KOMMA-0009",
        "OG-DE-KOMMA-0010",
        "OG-DE-KOMMA-0011",
        "OG-DE-KOMMA-0012",
    ] {
        let zaehle = |gruppe: &str| {
            alle.iter()
                .filter(|f| f.regel == id && f.group == gruppe)
                .count()
        };
        assert!(zaehle("positiv") >= 8, "{id}: positive Fälle");
        assert!(zaehle("negativ") >= 8, "{id}: negative Fälle");
        assert!(zaehle("mehrdeutig") >= 4, "{id}: mehrdeutige Fälle");
    }
}

/// Alle Fälle (Positiv-, Negativ-, Mehrdeutigkeits-, Katalog- und Glossarfälle) in allen drei Regionen: die relevanten
/// Komma-Befunde stimmen mit der Erwartung überein. Das schließt Doppelbefunde mit den D1-Regeln und mit 0001 bis 0007 ein.
#[test]
fn m4_faelle_stimmen_in_allen_regionen() {
    let lex = super::tests::lexikon();
    let mut error: Vec<String> = Vec::new();
    for case in cases() {
        for region in REGIONEN {
            let is = komma_findings(case.satz, region, &lex);
            let mut should: Vec<(String, String, Certainty)> = case
                .expectation
                .iter()
                .map(|(id, anker, sich)| {
                    (
                        id.to_string(),
                        anker.to_string(),
                        sicherheit(sich).unwrap_or(Certainty::Unknown),
                    )
                })
                .collect();
            should.sort_by(|a, b| (a.0.as_str(), a.1.as_str()).cmp(&(b.0.as_str(), b.1.as_str())));
            if is != should {
                error.push(format!(
                    "{} {:?} \"{}\": ist {:?} soll {:?}",
                    case.id, region, case.satz, is, should
                ));
            }
        }
    }
    assert!(error.is_empty(), "Abweichungen:\n{}", error.join("\n"));
}

/// Eine positive Fallzeile erzeugt genau einen Befund der eigenen Regel (kein Doppelbefund an derselben Stelle).
#[test]
fn m4_positive_faelle_erzeugen_genau_einen_befund() {
    let lex = super::tests::lexikon();
    for fall in cases().iter().filter(|f| f.group == "positiv") {
        for region in REGIONEN {
            let ist = komma_findings(fall.satz, region, &lex);
            let eigene = ist.iter().filter(|(id, _, _)| id == fall.regel).count();
            assert_eq!(
                eigene, 1,
                "{} {:?}: eigene Befunde {:?}",
                fall.id, region, ist
            );
            assert_eq!(
                ist.len(),
                1,
                "{} {:?}: Doppelbefund {:?}",
                fall.id,
                region,
                ist
            );
        }
    }
}

#[test]
fn m4_befunde_helfer_ist_nutzbar() {
    let lex = super::tests::lexikon();
    let _ = komma_findings("Der Mann kommt morgen.", Region::De, &lex);
}
