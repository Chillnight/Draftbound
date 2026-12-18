// W7-GrammatikEngine: Tests der Regeln KONTEXT-0005 bis 0008 (M4-D11), vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon: Wörterbuch und Synthese aus lexicon/runtime/
// morphology-de (nur lesend), Seed- und Delta-Zeilen aus tests/fixtures/w7-ge/kontext-reviewed.tsv (Bestand der Familie).
// Fälle: tests/fixtures/w7-ge/kontext-m4-faelle.tsv (erzeugt durch tools/w7-kontext/m4-faelle-erzeugen.mjs). Jeder Fall
// läuft in allen drei Regionen. Positive Fälle erzeugen genau einen Befund der Zielregel und keinen weiteren (über alle
// Familien); Gegenfälle, mehrdeutige und offene Fälle erzeugen keinen Befund der Regeln 0005 bis 0008.
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];
const M4_REGELN: [&str; 4] = [
    "OG-DE-KONTEXT-0005",
    "OG-DE-KONTEXT-0006",
    "OG-DE-KONTEXT-0007",
    "OG-DE-KONTEXT-0008",
];

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie im Provider: Wörterbuch, Synthese und Seed/Delta-Zeilen.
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
    regel: String,
    kind: String,
    text: String,
    finding: String,
    replacement: String,
}

fn cases() -> Vec<Fall> {
    let content = std::fs::read_to_string(path("tests/fixtures/w7-ge/kontext-m4-faelle.tsv"))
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
                regel: field(2),
                kind: field(3),
                text: field(4),
                finding: field(5),
                replacement: field(6),
            }
        })
        .collect()
}

/// Befunde der Regeln 0005 bis 0008 als (Regel-ID, markierter Text, erster Ersatz). Andere Regeln bleiben außen vor.
fn m4_findings(lex: &CoreLexicon, text: &str, region: Region) -> Vec<(String, String, String)> {
    let (_seg, findings) = crate::check_text(text, region, lex, 0);
    findings
        .iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !M4_REGELN.contains(&id) {
                return None;
            }
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let ersatz = b
                .replacements
                .first()
                .map_or(String::new(), |r| r.value.clone());
            Some((id.to_string(), marked, ersatz))
        })
        .collect()
}

/// Erwartung: positive Fälle genau ein Befund der Zielregel mit dem Ersatz aus der Datei; sonst kein Befund.
fn expected(f: &Fall) -> Vec<(String, String, String)> {
    if f.kind == "positiv" {
        vec![(f.regel.clone(), f.finding.clone(), f.replacement.clone())]
    } else {
        Vec::new()
    }
}

#[test]
fn m4_regeln_stehen_im_block_mit_version_eins() {
    for id in M4_REGELN {
        let idx = rule_index(id).expect("Regel im Block KONTEXT der Regeltabelle");
        let decl = &RULES[idx as usize];
        assert_eq!(decl.id, id);
        // P4b (K12): KONTEXT-0006 und -0007 sind Version 2 (Rede-Modus P, Zweig d).
        // GENRE: KONTEXT-0005 is version 2 (noun phrase as subject after "den").
        let version = if matches!(
            id,
            "OG-DE-KONTEXT-0005" | "OG-DE-KONTEXT-0006" | "OG-DE-KONTEXT-0007"
        ) {
            2
        } else {
            1
        };
        assert_eq!(decl.version, version, "{id}: Regelversion ({id})");
        assert_eq!(decl.family, "KONTEXT", "{id}: Familie");
        assert_eq!(decl.category, "GRAMMAR", "{id}: Kategorie");
        assert!(
            decl.norm_ref.starts_with("RW 2024 ") || decl.norm_ref.starts_with("DEUGRA S. "),
            "{id}: short norm reference"
        );
        assert!(
            idx >= crate::rules::D1_RULE_COUNT as u16,
            "{id}: hinter den D1-Regeln"
        );
    }
}

#[test]
fn m4_faelle_stimmen_in_allen_drei_regionen() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for f in cases() {
        for region in REGIONEN {
            let ist = m4_findings(&lex, &f.text, region);
            let should = expected(&f);
            if ist != should {
                error.push(format!(
                    "{} ({:?}) {:?}: ist {:?}, soll {:?}",
                    f.id, region, f.text, ist, should
                ));
            }
        }
    }
    assert!(error.is_empty(), "Abweichungen:\n{}", error.join("\n"));
}

#[test]
fn m4_positive_faelle_erzeugen_keinen_zweiten_befund() {
    // Ein Fehler erzeugt höchstens einen Befund, auch über Familien hinweg (M4-GEMEINSAM §4).
    let lex = lexikon();
    let mut mehrfach: Vec<String> = Vec::new();
    for f in cases().into_iter().filter(|f| f.kind == "positiv") {
        for region in REGIONEN {
            let (_seg, befunde) = crate::check_text(&f.text, region, &lex, 0);
            if befunde.len() != 1 {
                let names: Vec<&str> = befunde.iter().map(|b| RULES[b.rule as usize].id).collect();
                mehrfach.push(format!("{} ({:?}): {:?}", f.id, region, names));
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
fn m4_denn_ohne_komma_bleibt_bei_der_kommaregel() {
    // Fehlendes Komma vor „denn“: nur DB-DE-COMMA-0001, kein Befund der Familie KONTEXT (kein Doppelbefund).
    let lex = lexikon();
    let (_seg, befunde) = crate::check_text("Er kam nicht denn er war krank.", Region::De, &lex, 0);
    let namen: Vec<&str> = befunde.iter().map(|b| RULES[b.rule as usize].id).collect();
    assert_eq!(namen, vec!["DB-DE-COMMA-0001"]);
}

#[test]
fn m4_direkte_rede_mit_anrede_braucht_den_satzbau() {
    // Frage in direkter Rede mit Anredeform im Satz: Befund. Dieselbe Frage ohne Anredeform: kein Befund.
    let lex = lexikon();
    assert_eq!(
        m4_findings(
            &lex,
            "„Haben sie Ihren Ausweis dabei?“, fragte er.",
            Region::De
        )
        .len(),
        1
    );
    assert!(m4_findings(&lex, "„Haben sie das gesehen?“, fragte er.", Region::De).is_empty());
}

#[test]
fn m4_relativsatz_ohne_komma_erzeugt_hoechstens_einen_befund() {
    // M4-D11b: Relativsätze ohne schließendes Komma. Über alle Familien darf je Satz höchstens ein Befund entstehen (RK24 P3: der zweite Beispielsatz hatte mit „war Schuld“ einen zweiten, fremden Fehler und wurde durch „war der letzte“ ersetzt),
    // und Zweig a der Regel 0005 meldet keinen Befund (der Fehler liegt im Komma).
    let lex = lexikon();
    for text in [
        "Der Film, den wir sahen war langweilig.",
        "Der Zug, den wir verpassten war der letzte.",
        "Der Bericht, den du geschrieben hast ist fertig.",
    ] {
        for region in REGIONEN {
            let (_seg, befunde) = crate::check_text(text, region, &lex, 0);
            assert!(
                befunde.len() <= 1,
                "{text} ({region:?}): {} Befunde über alle Familien",
                befunde.len()
            );
            assert!(
                m4_findings(&lex, text, region).is_empty(),
                "{text} ({region:?}): Befund von 0005 bis 0008"
            );
        }
    }
}
