// W7-GrammatikEngine: Tests der Regeln OG-DE-VERB-0003 bis 0005 (M4-D14), vorbehaltlich C0. Nur Testcode.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon (lexicon/runtime/morphology-de, nur lesend) und den
// Seed-/Delta-Zeilen aus tests/fixtures/w7-ge/verb-m4-reviewed.txt (erzeugt von tools/w7-verb-m4/erzeuge-reviewed.mjs).
// Fälle: tests/fixtures/w7-ge/verb-m4-faelle.tsv (Spalten: id, kategorie, region, erwartet, ersatz, text). Mit Maske 0x1FF
// prüfen die Tests nur die Familie KASUS/VERB; der Doppelbefundtest läuft mit allen Regeln (Maske 0).
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

use super::{ersatzinf, partizip, zu_partikel};

/// Regel-IDs der neuen Regeln M4-D14.
const FAMILIE_IDS: [&str; 3] = ["OG-DE-VERB-0003", "OG-DE-VERB-0004", "OG-DE-VERB-0005"];

fn lexicon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(path).unwrap_or_default()
}

fn fixture(name: &str) -> String {
    let pfad = format!(
        "{}/../../../tests/fixtures/w7-ge/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read_to_string(pfad).unwrap_or_default()
}

fn lexikon() -> CoreLexicon {
    let rows = fixture("verb-m4-reviewed.txt").into_bytes();
    CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

struct Fall {
    id: String,
    kategorie: String,
    regions: Vec<Region>,
    expected: String,
    replacement: String,
    text: String,
}

fn regionen(code: &str) -> Vec<Region> {
    match code {
        "de-DE" => vec![Region::De],
        "de-AT" => vec![Region::At],
        "de-CH" => vec![Region::Ch],
        _ => vec![Region::De, Region::At, Region::Ch],
    }
}

/// Liest die Fälle (Kopfzeile wird übersprungen; Zeilen mit anderer Feldzahl sind ein Fehler).
fn cases() -> Result<Vec<Fall>, String> {
    let mut out = Vec::new();
    for (n, line) in fixture("verb-m4-faelle.tsv").lines().enumerate().skip(1) {
        if line.trim().is_empty() {
            continue;
        }
        let felder: Vec<&str> = line.split('\t').collect();
        if felder.len() != 6 {
            return Err(format!("Zeile {}: {} Felder statt 6", n + 1, felder.len()));
        }
        out.push(Fall {
            id: felder.first().copied().unwrap_or("").to_string(),
            kategorie: felder.get(1).copied().unwrap_or("").to_string(),
            regions: regionen(felder.get(2).copied().unwrap_or("")),
            expected: felder.get(3).copied().unwrap_or("-").to_string(),
            replacement: felder.get(4).copied().unwrap_or("-").to_string(),
            text: felder.get(5).copied().unwrap_or("").to_string(),
        });
    }
    Ok(out)
}

fn rule_id(index: u16) -> &'static str {
    RULES.get(index as usize).map_or("", |r| r.id)
}

#[test]
fn faelle_liefern_erwartete_befunde_und_gegenfaelle_bleiben_still() {
    let lex = lexikon();
    let liste = cases().expect("Fallliste lesbar");
    assert!(
        liste.len() >= 90,
        "Fallliste unvollständig: {}",
        liste.len()
    );
    let mut error: Vec<String> = Vec::new();
    for case in &liste {
        for region in &case.regions {
            let (_seg, findings) = crate::check_text(&case.text, *region, &lex, 0x1FF);
            let neue: Vec<&crate::contract::RawFinding> = findings
                .iter()
                .filter(|b| FAMILIE_IDS.contains(&rule_id(b.rule)))
                .collect();
            if case.expected == "-" {
                if !neue.is_empty() {
                    error.push(format!(
                        "{} {:?} [{}]: Gegenfall meldet {:?}",
                        case.id,
                        region,
                        case.kategorie,
                        neue.iter().map(|b| rule_id(b.rule)).collect::<Vec<_>>()
                    ));
                }
                continue;
            }
            let hit: Vec<&&crate::contract::RawFinding> = neue
                .iter()
                .filter(|b| rule_id(b.rule) == case.expected)
                .collect();
            match hit.as_slice() {
                [b] => {
                    let replacement_ok = b
                        .replacements
                        .first()
                        .is_some_and(|r| r.value == case.replacement);
                    if !replacement_ok {
                        error.push(format!(
                            "{} {:?}: Ersatz {:?} statt {:?}",
                            case.id,
                            region,
                            b.replacements
                                .iter()
                                .map(|r| r.value.as_str())
                                .collect::<Vec<_>>(),
                            case.replacement
                        ));
                    }
                }
                _ => error.push(format!(
                    "{} {:?}: {} Befunde {} statt 1",
                    case.id,
                    region,
                    hit.len(),
                    case.expected
                )),
            }
        }
    }
    assert!(error.is_empty(), "Abweichungen:\n{}", error.join("\n"));
}

#[test]
fn fehlerstellen_haben_genau_einen_befund_ueber_alle_regeln() {
    // Doppelbefunde (auch über Familien und D1-Regeln hinweg) sind verboten: je Fehlerstelle genau ein Befund.
    let lex = lexikon();
    let liste = cases().expect("Fallliste lesbar");
    let mut fehler: Vec<String> = Vec::new();
    for fall in liste.iter().filter(|f| f.expected != "-") {
        for region in &fall.regions {
            let (_seg, befunde) = crate::check_text(&fall.text, *region, &lex, 0);
            let Some(target) = befunde.iter().find(|b| rule_id(b.rule) == fall.expected) else {
                fehler.push(format!(
                    "{} {:?}: kein Befund {} (Fehlerfall)",
                    fall.id, region, fall.expected
                ));
                continue;
            };
            let ueberlappend = befunde
                .iter()
                .filter(|b| b.start < target.end && target.start < b.end)
                .count();
            if ueberlappend != 1 {
                let ids: Vec<&str> = befunde
                    .iter()
                    .filter(|b| b.start < target.end && target.start < b.end)
                    .map(|b| rule_id(b.rule))
                    .collect();
                fehler.push(format!(
                    "{} {:?}: {} Befunde auf der Stelle {:?}",
                    fall.id, region, ueberlappend, ids
                ));
            }
        }
    }
    assert!(fehler.is_empty(), "Doppelbefunde:\n{}", fehler.join("\n"));
}

#[test]
fn listen_sind_streng_aufsteigend_und_eindeutig() {
    // has() arbeitet binär; eine unsortierte Liste würde Treffer verlieren.
    for liste in [
        partizip::STARKE_LEMMATA,
        partizip::TRENNBARE_VORSILBEN,
        zu_partikel::TRENNBARE_PARTIKELN,
    ] {
        assert!(
            liste.windows(2).all(|p| p[0] < p[1]),
            "Liste nicht streng aufsteigend: {:?}",
            liste
        );
    }
}

#[test]
fn neue_regeln_stehen_im_block_mit_version_eins() {
    for id in FAMILIE_IDS {
        let idx = crate::rules::rule_index(id).expect("Regel im Block KASUS/VERB");
        let decl = &RULES[idx as usize];
        // RK24-P15: VERB-0003 steht auf Version 2 (Ein-Verb-Bedingung); VERB-0004 und VERB-0005 bleiben Version 1.
        let erwartet = if id == "OG-DE-VERB-0003" { 2 } else { 1 };
        assert_eq!(decl.version, erwartet, "{id}: Version");
        assert_eq!(decl.family, "VERB", "{id}: Familie");
        assert!(
            decl.norm_ref.starts_with("DEUGRA S. ") || decl.norm_ref.starts_with("RW 2024 § "),
            "{id}: short norm reference"
        );
    }
    // Die Familienregeln bleiben nach den Vorgängern (Reihenfolge der Blöcke).
    let v2 = crate::rules::rule_index("OG-DE-VERB-0002").expect("VERB-0002");
    let v3 = crate::rules::rule_index("OG-DE-VERB-0003").expect("VERB-0003");
    assert!(v3 > v2, "VERB-0003 muss nach VERB-0002 stehen");
    let ersatz = ersatzinf::ID_VERB_0004;
    assert_eq!(crate::rules::rule_index(ersatz).map(|i| i > v3), Some(true));
}
