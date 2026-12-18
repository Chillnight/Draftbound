// W7-GrammatikEngine: Tests der Familie KASUS/VERB (Owner M2-D6), vorbehaltlich C0. Nur Testcode.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon (lexicon/runtime/morphology-de, nur lesend) und den
// Seed-/Delta-Zeilen aus tests/fixtures/w7-ge/kasus-reviewed.txt (erzeugt von tools/w7-kasus/erzeuge-fixtures.mjs).
// Fälle: tests/fixtures/w7-ge/kasus-faelle.tsv (Spalten: id, kategorie, region, erwartet, ersatz, text). Die D1-Regeln
// sind abgeschaltet (Maske 0x1FF), damit nur die Familie KASUS/VERB geprüft wird.
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

use super::listen;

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
    let rows = fixture("kasus-reviewed.txt").into_bytes();
    CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

struct Fall {
    id: String,
    regions: Vec<Region>,
    expected: Vec<String>,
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

/// Liest die Fälle aus der TSV-Datei (Kopfzeile wird übersprungen; Zeilen mit anderer Feldzahl sind ein Fehler).
fn cases() -> Result<Vec<Fall>, String> {
    let mut out = Vec::new();
    for (n, line) in fixture("kasus-faelle.tsv").lines().enumerate().skip(1) {
        if line.trim().is_empty() {
            continue;
        }
        let felder: Vec<&str> = line.split('\t').collect();
        if felder.len() != 6 {
            return Err(format!("Zeile {}: {} Felder statt 6", n + 1, felder.len()));
        }
        let erwartet: Vec<String> = match felder.get(3).copied() {
            Some("-") | None => Vec::new(),
            Some(s) => s.split(' ').map(String::from).collect(),
        };
        out.push(Fall {
            id: felder.first().copied().unwrap_or("").to_string(),
            regions: regionen(felder.get(2).copied().unwrap_or("")),
            expected: erwartet,
            replacement: felder.get(4).copied().unwrap_or("-").to_string(),
            text: felder.get(5).copied().unwrap_or("").to_string(),
        });
    }
    Ok(out)
}

#[test]
fn verblisten_sind_sortiert_und_frei_von_dubletten() {
    for (name, liste) in [
        ("DATIV_VERBEN", listen::DATIV_VERBEN),
        ("HABEN_PERFEKT", listen::HABEN_PERFEKT),
        ("SEIN_PERFEKT", listen::SEIN_PERFEKT),
        ("PRAEP_DATIV", listen::PRAEP_DATIV),
        ("PRAEP_AKKUSATIV", listen::PRAEP_AKKUSATIV),
        ("PRAEP_GENITIV", listen::PRAEP_GENITIV),
        ("AKK_VERBEN", listen::AKK_VERBEN),
    ] {
        assert!(
            liste.windows(2).all(|p| p[0] < p[1]),
            "{name} nicht streng aufsteigend"
        );
    }
}

#[test]
fn regelkennungen_stehen_im_block() {
    for id in [
        super::ID_KASUS_0001,
        super::ID_VERB_0001,
        super::ID_VERB_0002,
        super::ID_KASUS_0002,
        super::ID_KASUS_0003,
    ] {
        assert!(RULES.iter().any(|r| r.id == id), "{id} fehlt in RULES");
        assert!(crate::rules::rule_index(id).is_some(), "{id}: kein Index");
    }
}

#[test]
fn faelle_liefern_erwartete_befunde_in_allen_regionen() {
    let lex = lexikon();
    let faelle = cases().expect("Falldatei lesbar und wohlgeformt");
    assert!(
        faelle.len() >= 60,
        "mindestens 60 Fälle, gefunden {}",
        faelle.len()
    );
    let mut error: Vec<String> = Vec::new();
    for case in &faelle {
        for region in &case.regions {
            let (_seg, findings) = crate::check_text(&case.text, *region, &lex, 0x1FF);
            let mut ids: Vec<String> = findings
                .iter()
                .filter_map(|b| RULES.get(b.rule as usize).map(|r| r.id.to_string()))
                .filter(|id| id.starts_with("OG-DE-KASUS-") || id.starts_with("OG-DE-VERB-"))
                .collect();
            ids.sort();
            let mut erwartet = case.expected.clone();
            erwartet.sort();
            if ids != erwartet {
                error.push(format!(
                    "{} {:?}: ist {:?}, erwartet {:?}",
                    case.id, region, ids, erwartet
                ));
                continue;
            }
            if case.replacement != "-" {
                // Ersatz des ersten Befunds der Familie; in der integrierten Prüfung können fremde Befunde (KONGRUENZ) vorausgehen.
                let erster = findings
                    .iter()
                    .find(|b| {
                        RULES.get(b.rule as usize).is_some_and(|r| {
                            r.id.starts_with("OG-DE-KASUS-") || r.id.starts_with("OG-DE-VERB-")
                        })
                    })
                    .and_then(|b| b.replacements.first())
                    .map(|r| r.value.clone());
                if erster.as_deref() != Some(case.replacement.as_str()) {
                    error.push(format!(
                        "{} {:?}: Ersatz {:?}, erwartet {:?}",
                        case.id, region, erster, case.replacement
                    ));
                }
            }
        }
    }
    assert!(
        error.is_empty(),
        "{} Abweichungen:\n{}",
        error.len(),
        error.join("\n")
    );
}

/// Topfen-Regel: ein Kasusbefund mit Nomen ohne verlässliches Genus (nur nominalisierte Infinitive wie „Lesen“) erreicht
/// höchstens „likely“. Mit festem Genus (und ohne Nominativlesart) bleibt die Sicherheit „certain“.
#[test]
fn topfen_regel_nomen_ohne_genus_hoechstens_likely() {
    let lex = lexikon();
    let kasus_certainty = |text: &str| -> Vec<Certainty> {
        crate::check_text(text, Region::De, &lex, 0x1FF)
            .1
            .iter()
            .filter(|b| {
                RULES
                    .get(b.rule as usize)
                    .is_some_and(|r| r.id.starts_with("OG-DE-KASUS-"))
            })
            .map(|b| b.certainty)
            .collect()
    };
    assert_eq!(
        kasus_certainty("Er geht mit das Lesen."),
        vec![Certainty::Likely]
    );
    assert_eq!(
        kasus_certainty("Er geht mit das Essen."),
        vec![Certainty::Certain]
    );
    assert_eq!(
        kasus_certainty("Ich helfe den Mann."),
        vec![Certainty::Certain]
    );
}

/// M3-D10c/d: Phrasen aus Präposition und Adjektiv ohne Begleiter entstehen nie doppelt. In der Gesamtprüfung (alle Regeln)
/// gibt es höchstens einen Befund je Satz aus KASUS-0003 und KONGRUENZ-0004. KASUS-0003 meldet eine solche Phrase nur, wenn
/// das Kopfnomen keine Lesart im regierten Kasus mit passender Zahl hat (Plural „Kinder“ bei Dativ); sonst schweigt die Familie.
#[test]
fn praeposition_adjektiv_ohne_begleiter_nie_zwei_befunde() {
    let lex = lexikon();
    // (Satz, KASUS-0003 erwartet)
    let faelle: &[(&str, bool)] = &[
        // Plural: das Nomen hat keine passende Form im regierten Kasus; KASUS-0003 meldet
        ("Wir wohnen bei kleine Kinder.", true),
        ("Er kommt von gute Freunde.", true),
        ("Er hilft mit alte Hunde.", true),
        ("Sie spricht mit nette Leute.", true),
        ("Wir fahren mit neue Bücher.", true),
        ("Er kommt aus große Städte.", true),
        ("Wir sprechen mit junge Männer.", true),
        // Singular: das Nomen passt zum Kasus; der Fehler liegt beim Adjektiv (KONGRUENZ-0004)
        ("Sie kommt mit kalte Milch.", false),
        ("Er kommt mit große Freude.", false),
        ("Wir kommen aus kleine Stadt.", false),
        ("Er spricht mit nette Frau.", false),
        ("Er trinkt mit kalte Milch.", false),
        ("Er wohnt bei schöne Frau.", false),
        // Adjektiv falsch, Nomen passt: KONGRUENZ-0004 meldet, KASUS-0003 schweigt (M3-D10e)
        ("Er kommt mit alte Freunden.", false),
        // Gegenfälle (korrekt bzw. mehrdeutig): kein Befund
        ("Er kommt mit alten Freunden.", false),
        ("Sie kommt aus großer Höhe.", false),
        ("Wir wohnen bei Kindern.", false),
        ("Er kommt mit Leuten.", false),
        ("Er kommt mit Lehrer.", false),
        ("Sie wohnt bei alten Eltern.", false),
        ("Er geht ohne alte Freunde.", false),
        ("Er spricht mit netten Leuten.", false),
        ("Wir kommen aus großen Städten.", false),
        ("Er kommt mit guten Freunden.", false),
        ("Wir sprechen mit jungen Männern.", false),
    ];
    for &(text, kasus_expected) in faelle {
        for region in [Region::De, Region::At, Region::Ch] {
            let (_seg, total) = crate::check_text(text, region, &lex, 0);
            let number = total
                .iter()
                .filter(|b| {
                    RULES.get(b.rule as usize).is_some_and(|r| {
                        r.id == "OG-DE-KASUS-0003" || r.id == "OG-DE-KONGRUENZ-0004"
                    })
                })
                .count();
            assert!(
                number <= 1,
                "{text} {region:?}: {number} Befunde aus KASUS-0003 und KONGRUENZ-0004"
            );
            let (_seg, family) = crate::check_text(text, region, &lex, 0x1FF);
            let kasus = family.iter().any(|b| {
                RULES
                    .get(b.rule as usize)
                    .is_some_and(|r| r.id == "OG-DE-KASUS-0003")
            });
            assert_eq!(
                kasus, kasus_expected,
                "{text} {region:?}: KASUS-0003 erwartet {kasus_expected}"
            );
        }
    }
}
