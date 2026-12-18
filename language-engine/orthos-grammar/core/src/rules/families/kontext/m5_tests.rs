// W7-GrammatikEngine: Tests des Zweigs c der Regel KONTEXT-0008 (Briefkontext, M5-D11c), vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon (wie m4_tests.rs), Lexik nur lesend aus
// lexicon/runtime/morphology-de. Fälle: tests/fixtures/w7-ge/kontext-m5-brief-faelle.tsv; Zeilenumbrüche stehen dort als \n.
// Positive Fälle erzeugen genau einen Befund (über alle Familien) mit dem Ersatz aus der Datei; alle anderen Fälle erzeugen
// keinen Befund der Regel 0008. Lücken (Fälle mit Art „offen“) werden hier als dokumentiertes Ausbleiben geprüft.
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];
const REGEL: &str = "OG-DE-KONTEXT-0008";

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie im Provider: Wörterbuch, Synthese und Seed/Delta-Zeilen des Familienbestands.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Ein Testfall aus der TSV-Datei (Spalten: id, quelle, regel, art, text, befund, ersatz).
struct Fall {
    id: String,
    kind: String,
    text: String,
    finding: String,
    replacement: String,
}

fn cases() -> Vec<Fall> {
    let content = std::fs::read_to_string(path("tests/fixtures/w7-ge/kontext-m5-brief-faelle.tsv"))
        .expect("Fälle lesbar");
    content
        .lines()
        .skip(1)
        .filter(|l| !l.is_empty())
        .map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            let field = |k: usize| f.get(k).copied().unwrap_or("").to_string();
            Fall {
                id: field(0),
                kind: field(3),
                text: field(4).replace("\\n", "\n"),
                finding: field(5),
                replacement: field(6),
            }
        })
        .collect()
}

/// Befunde der Regel 0008 als (markierter Text, erster Ersatz). Andere Regeln bleiben außen vor.
fn findings_0008(lex: &CoreLexicon, text: &str, region: Region) -> Vec<(String, String)> {
    let (_seg, findings) = crate::check_text(text, region, lex, 0);
    findings
        .iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == REGEL))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let ersatz = b
                .replacements
                .first()
                .map_or(String::new(), |r| r.value.clone());
            (marked, ersatz)
        })
        .collect()
}

/// Kennungen aller Befunde über alle Familien (Doppelbefunde sind damit sichtbar).
fn alle_kennungen(lex: &CoreLexicon, text: &str, region: Region) -> Vec<&'static str> {
    let (_seg, befunde) = crate::check_text(text, region, lex, 0);
    befunde
        .iter()
        .filter_map(|b| RULES.get(b.rule as usize).map(|r| r.id))
        .collect()
}

#[test]
fn m5_regel_0008_steht_im_block_mit_version_eins() {
    let idx = rule_index(REGEL).expect("Regel 0008 in der Regeltabelle");
    let decl = &RULES[idx as usize];
    assert_eq!(
        decl.version, 1,
        "Regelversion bleibt 1 (Bestandstest w7-ge-kontext-m4)"
    );
    assert_eq!(decl.family, "KONTEXT", "Familie");
    assert_eq!(decl.norm_ref, "RW 2024 § 65", "short norm reference");
    assert!(
        idx >= crate::rules::D1_RULE_COUNT as u16,
        "hinter den D1-Regeln"
    );
}

#[test]
fn m5_faelle_stimmen_in_allen_drei_regionen() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for f in cases() {
        let should: Vec<(String, String)> = if f.kind == "positiv" {
            vec![(f.finding.clone(), f.replacement.clone())]
        } else {
            Vec::new()
        };
        for region in REGIONEN {
            let is = findings_0008(&lex, &f.text, region);
            if is != should {
                error.push(format!(
                    "{} ({:?}) {:?}: ist {:?}, soll {:?}",
                    f.id, region, f.text, is, should
                ));
            }
        }
    }
    assert!(error.is_empty(), "Abweichungen:\n{}", error.join("\n"));
}

#[test]
fn m5_positive_faelle_erzeugen_genau_einen_befund_ueber_alle_familien() {
    // Ein Fehler erzeugt höchstens einen Befund, auch über Familien hinweg (M4-GEMEINSAM §4).
    let lex = lexikon();
    let mut mehrfach: Vec<String> = Vec::new();
    for f in cases().into_iter().filter(|f| f.kind == "positiv") {
        for region in REGIONEN {
            let kennungen = alle_kennungen(&lex, &f.text, region);
            if kennungen != vec![REGEL] {
                mehrfach.push(format!("{} ({:?}): {:?}", f.id, region, kennungen));
            }
        }
    }
    assert!(
        mehrfach.is_empty(),
        "Doppelbefunde oder fehlende Befunde:\n{}",
        mehrfach.join("\n")
    );
}

#[test]
fn m5_pflichtfaelle_der_aufgabe() {
    let lex = lexikon();
    for text in [
        "Frau Brunner, wir schicken ihnen den Bericht nächste Woche.",
        "Herr Pichler, ich gratuliere ihnen herzlich zum Geburtstag.",
    ] {
        for region in REGIONEN {
            assert_eq!(
                findings_0008(&lex, text, region),
                vec![("ihnen".to_string(), "Ihnen".to_string())],
                "{text} ({region:?})"
            );
        }
    }
    for text in [
        "Frau Otto, die Kinder warten, ich gebe ihnen Bescheid.",
        "Liebe Anna, deine Eltern haben angerufen, sie kommen morgen.",
    ] {
        for region in REGIONEN {
            assert!(
                findings_0008(&lex, text, region).is_empty(),
                "{text} ({region:?})"
            );
        }
    }
}

#[test]
fn m5_konfidenz_ist_likely_und_hoechstens_850() {
    let lex = lexikon();
    let (_seg, befunde) = crate::check_text(
        "Frau Brunner, wir schicken ihnen den Bericht nächste Woche.",
        Region::De,
        &lex,
        0,
    );
    let b = befunde
        .iter()
        .find(|b| RULES[b.rule as usize].id == REGEL)
        .expect("Befund 0008");
    assert_eq!(b.certainty, Certainty::Likely);
    assert_eq!(
        b.evidence
            .iter()
            .find(|(k, _)| k == "structure")
            .map(|(_, v)| v.as_str()),
        Some("brief")
    );
}
