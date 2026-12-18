// W7-GrammatikEngine: Tests der Familie KONTEXT (Owner M2-D5), vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon: Wörterbuch und Synthese aus lexicon/runtime/
// morphology-de (nur lesend), Seed- und Delta-Zeilen aus tests/fixtures/w7-ge/kontext-reviewed.tsv (erzeugt mit
// buildReviewedRows). Fälle: tests/fixtures/w7-ge/kontext-faelle.tsv (eigene Sätze und Katalog-§28-Fälle 10–14, 38, 39).
// Jeder Fall läuft in allen drei Regionen. Der Laufzeitlauf ist ignoriert und wird nur im Release-Build ausgeführt.
use crate::contract::{Lexicon, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];
const REGEL_IDS: [&str; 4] = [
    "OG-DE-KONTEXT-0001",
    "OG-DE-KONTEXT-0002",
    "OG-DE-KONTEXT-0003",
    "OG-DE-KONTEXT-0004",
];

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie im Provider: Wörterbuch, Synthese und Seed/Delta-Zeilen. Komplexität: einmaliges Laden.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Ein Testfall aus der TSV-Datei.
struct Fall {
    id: String,
    regel: String,
    art: String,
    text: String,
    finding: String,
    replacement: String,
}

/// Liest die Fälle (Kopfzeile übersprungen). Spalten: id, quelle, regel, art, text, befund, ersatz.
fn cases() -> Vec<Fall> {
    let content = std::fs::read_to_string(path("tests/fixtures/w7-ge/kontext-faelle.tsv"))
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
                art: field(3),
                text: field(4),
                finding: field(5),
                replacement: field(6),
            }
        })
        .collect()
}

/// Befunde der Familie KONTEXT als (Regel-ID, markierter Text, erster Ersatz). Andere Regeln bleiben außen vor.
fn kontext_findings(
    lex: &CoreLexicon,
    text: &str,
    region: Region,
) -> Vec<(String, String, String)> {
    let (_seg, findings) = crate::check_text(text, region, lex, 0);
    findings
        .iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !id.starts_with("OG-DE-KONTEXT-") {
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

/// Erwartung eines Falls: positive Fälle genau ein Befund der Zielregel; Gegenfälle und mehrdeutige Fälle keiner.
fn expected(f: &Fall) -> Vec<(String, String, String)> {
    if f.art.starts_with("positiv") || f.art.starts_with("katalog-fehler") {
        vec![(f.regel.clone(), f.finding.clone(), f.replacement.clone())]
    } else {
        Vec::new()
    }
}

#[test]
fn regeln_stehen_im_block_mit_version_eins() {
    for id in REGEL_IDS {
        let idx = rule_index(id).expect("Regel im Block KONTEXT der Regeltabelle");
        let decl = &RULES[idx as usize];
        assert_eq!(decl.id, id);
        // P3b (K3): KONTEXT-0001 ist Version 2 (Teilsatzkette, Rede, Subjektarten); KONTEXT-0002 bleibt Version 1.
        // P4b (K12): KONTEXT-0003 und -0004 sind Version 2 (Rede-Modus P, Zeitzweig „seid“).
        // Paket 8a: KONTEXT-0001 ist Version 3 (Konsekutivsatz „so klein das … lachten“ ohne Komma).
        let version = match id {
            "OG-DE-KONTEXT-0001" => 3,
            // P9 (T-007): KONTEXT-0003 und -0004 sind Version 3 (Zweig Fragewort; Satzanfang ohne Verb).
            "OG-DE-KONTEXT-0003" => 3,
            // F9-DE K1-1: KONTEXT-0004 is version 4 (likely branch of the seit clause).
            "OG-DE-KONTEXT-0004" => 4,
            _ => 1,
        };
        assert_eq!(decl.version, version, "{id}: Regelversion ({id})");
        assert_eq!(decl.family, "KONTEXT", "{id}: Familie");
        assert!(
            decl.norm_ref.starts_with("RW 2024 Wörterverzeichnis "),
            "{id}: short norm reference"
        );
    }
    // Feste Indizes sind verboten: die Familienregeln liegen hinter den neun D1-Regeln.
    assert!(rule_index(REGEL_IDS[0]).unwrap_or(0) >= crate::rules::D1_RULE_COUNT as u16);
}

#[test]
fn faelle_stimmen_in_allen_drei_regionen() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for f in cases() {
        for region in REGIONEN {
            let is = kontext_findings(&lex, &f.text, region);
            let should = expected(&f);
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
fn kein_doppelbefund_mit_komma_0004() {
    let lex = lexikon();
    // „dass“ mit fehlendem Komma: nur KOMMA-0004 (Komma vor dem Nebensatz), kein KONTEXT-Befund.
    let (_s, b) = crate::check_text("Ich glaube dass er kommt.", Region::De, &lex, 0);
    let names: Vec<&str> = b.iter().map(|f| RULES[f.rule as usize].id).collect();
    assert_eq!(names, vec!["DB-DE-COMMA-0004"]);
    // „das“ mit fehlendem Komma: nur KONTEXT-0001 mit dem kombinierten Ersatz ", dass" (KOMMA-0004 greift nicht).
    let (_s, b) = crate::check_text("Ich glaube das er kommt.", Region::De, &lex, 0);
    let namen: Vec<&str> = b.iter().map(|f| RULES[f.rule as usize].id).collect();
    assert_eq!(namen, vec!["OG-DE-KONTEXT-0001"]);
    assert_eq!(
        kontext_findings(&lex, "Ich glaube das er kommt.", Region::De)[0].2,
        ", dass"
    );
    // Mit Komma: nur „dass“ als Ersatz, ohne Komma-Ersatz.
    assert_eq!(
        kontext_findings(&lex, "Ich glaube, das er kommt.", Region::De)[0].2,
        "dass"
    );
}

#[test]
fn direkte_rede_wird_geprueft() {
    // DIREKTE-REDE-LEITFADEN §2: KONTEXT ist Modus P (Rede wird wie Erzählung geprüft); P3b, KONTEXT-0001 Version 2.
    let lex = lexikon();
    let b = kontext_findings(&lex, "„Ich glaube das er kommt.“, sagte sie.", Region::De);
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].2, ", dass");
}

/// Absätze eines Textes mit Byte-Offset. Leerzeilen trennen nur nach Satzschluss oder schließendem Anführungszeichen;
/// sonst ist die Leerzeile ein Zeilenumbruch im Quelltext (PDF-Text) und der Block wird fortgesetzt, damit kein Satz
/// künstlich abgeschnitten wird. Komplexität O(n) über die Textlänge n.
fn paragraphs(text: &str) -> Vec<(usize, &str)> {
    let mut bloecke: Vec<(usize, usize)> = Vec::new();
    let mut start: Option<usize> = None;
    let mut pos = 0usize;
    for line in text.split_inclusive('\n') {
        if line.trim().is_empty() {
            if let Some(s) = start.take() {
                bloecke.push((s, pos));
            }
        } else if start.is_none() {
            start = Some(pos);
        }
        pos += line.len();
    }
    if let Some(s) = start {
        bloecke.push((s, text.len()));
    }
    let mut together: Vec<(usize, usize)> = Vec::new();
    for (s, e) in bloecke {
        if let Some(last) = together.last_mut() {
            let before = text.get(last.0..last.1).unwrap_or("").trim_end();
            let satzschluss = before.ends_with(['.', '!', '?', '…', '"', '”', '»', '«', ')', ']']);
            if !satzschluss {
                last.1 = e;
                continue;
            }
        }
        together.push((s, e));
    }
    together
        .into_iter()
        .map(|(s, e)| (s, text.get(s..e).unwrap_or("")))
        .collect()
}

/// Zerlegt überlange Absätze (über 40.000 Byte) an einem Leerzeichen, damit keine Befunde durch die Textgrenze
/// (CORE_LIMITS.text_bytes) verloren gehen. Komplexität O(n).
fn parts_long(offset: usize, paragraph: &str) -> Vec<(usize, &str)> {
    const MAX: usize = 40_000;
    let mut out = Vec::new();
    let mut rest_start = 0usize;
    while paragraph.len() - rest_start > MAX {
        let mut cut = rest_start + MAX;
        while cut > rest_start && !paragraph.is_char_boundary(cut) {
            cut -= 1;
        }
        while cut > rest_start && !paragraph.as_bytes().get(cut).is_some_and(|b| *b == b' ') {
            cut -= 1;
        }
        if cut == rest_start {
            break;
        }
        out.push((
            offset + rest_start,
            paragraph.get(rest_start..cut).unwrap_or(""),
        ));
        rest_start = cut + 1;
    }
    out.push((
        offset + rest_start,
        paragraph.get(rest_start..).unwrap_or(""),
    ));
    out
}

/// Korpuslauf für die Fehlalarmmessung (nur ausführen mit --ignored). Liest W7_KONTEXT_DATEIEN (durch ';' getrennt),
/// schreibt W7_KONTEXT_AUSGABE (Befunde je Region mit Byte-Offsets, ohne Texte) und die Wortzahlen je Datei
/// (Ausgabe + ".woerter.tsv"). Komplexität O(n · K) über alle Textlängen n.
#[test]
#[ignore]
fn korpus_lauf() {
    use crate::contract::TokenKind;
    use std::fmt::Write as _;
    let dateien = std::env::var("W7_KONTEXT_DATEIEN").unwrap_or_default();
    let ausgabe = std::env::var("W7_KONTEXT_AUSGABE").unwrap_or_else(|_| "korpus.tsv".to_string());
    let lex = lexikon();
    let mut findings_tsv =
        String::from("region\tdatei\tstart\tende\tregel\tbefund\tersatz\tsicherheit\n");
    let mut words_tsv = String::from("datei\tbytes\twoerter_token\twoerter_leerraum\n");
    for file in dateien.split(';').filter(|d| !d.is_empty()) {
        let text = std::fs::read_to_string(file).expect("Korpusdatei lesbar (UTF-8)");
        let name = file.rsplit(['/', '\\']).next().unwrap_or(file).to_string();
        let mut token_words = 0usize;
        let mut empty_words = 0usize;
        for (offset, absatz) in paragraphs(&text) {
            for (part_offset, part) in parts_long(offset, absatz) {
                empty_words += part.split_whitespace().count();
                for region in REGIONEN {
                    let (seg, befunde) = crate::check_text(part, region, &lex, 0);
                    if region == Region::De {
                        token_words += seg
                            .tokens
                            .iter()
                            .filter(|t| t.kind == TokenKind::Word)
                            .count();
                    }
                    for b in befunde {
                        let Some(id) = RULES.get(b.rule as usize).map(|r| r.id) else {
                            continue;
                        };
                        if !id.starts_with("OG-DE-KONTEXT-") {
                            continue;
                        }
                        let markiert = part.get(b.start as usize..b.end as usize).unwrap_or("?");
                        let ersatz = b.replacements.first().map_or("", |r| r.value.as_str());
                        let _ = writeln!(
                            findings_tsv,
                            "{:?}\t{}\t{}\t{}\t{}\t{}\t{}\t{:?}",
                            region,
                            name,
                            part_offset + b.start as usize,
                            part_offset + b.end as usize,
                            id,
                            markiert,
                            ersatz,
                            b.certainty
                        );
                    }
                }
            }
        }
        let _ = writeln!(
            words_tsv,
            "{}\t{}\t{}\t{}",
            name,
            text.len(),
            token_words,
            empty_words
        );
    }
    std::fs::write(&ausgabe, findings_tsv).expect("Befundausgabe schreibbar");
    std::fs::write(format!("{ausgabe}.woerter.tsv"), words_tsv)
        .expect("Wortzahlausgabe schreibbar");
}

/// Diagnose (nur mit --ignored): gibt Segmentierung, Wortlesarten und Befunde für W7_KONTEXT_TEXT aus.
#[test]
#[ignore]
fn diagnose_satz() {
    let text = std::env::var("W7_KONTEXT_TEXT").unwrap_or_default();
    let lex = lexikon();
    let (seg, befunde) = crate::check_text(&text, Region::De, &lex, 0);
    for (i, t) in seg.tokens.iter().enumerate() {
        let word = text.get(t.start as usize..t.end as usize).unwrap_or("?");
        let an = lex.analyze(word, t.flags & 4 != 0, Region::De);
        let lesarten: Vec<String> = an
            .candidates
            .iter()
            .map(|c| format!("{}|{}", c.lemma, c.tag))
            .collect();
        println!(
            "tok{i} {:?} [{word}] flags={} lesarten={:?}",
            t.kind, t.flags, lesarten
        );
    }
    for (i, c) in seg.clauses.iter().enumerate() {
        println!(
            "teilsatz{i} satz={} end={:?} woerter={:?}",
            c.sentence, c.end_boundary, c.words
        );
    }
    for b in befunde {
        println!(
            "befund rule={} {:?} [{}] -> {:?}",
            b.rule,
            b.certainty,
            text.get(b.start as usize..b.end as usize).unwrap_or("?"),
            b.replacements
        );
    }
}

/// Zeilenlauf für Testsätze (nur mit --ignored): jede Zeile von W7_KONTEXT_ZEILEN ist ein eigener Absatz. Ausgabe
/// W7_KONTEXT_AUSGABE: Zeilennummer, Region, Regel, markierter Text, Ersatz. Komplexität O(n · K).
#[test]
#[ignore]
fn lines_run() {
    use std::fmt::Write as _;
    let source = std::env::var("W7_KONTEXT_ZEILEN").unwrap_or_default();
    let ausgabe = std::env::var("W7_KONTEXT_AUSGABE").unwrap_or_else(|_| "zeilen.tsv".to_string());
    let lex = lexikon();
    let inhalt = std::fs::read_to_string(&source).expect("Zeilendatei lesbar (UTF-8)");
    let mut out = String::from("zeile\tregion\tregel\tbefund\tersatz\tsicherheit\n");
    for (nr, zeile) in inhalt.lines().enumerate() {
        for region in REGIONEN {
            let (_seg, befunde) = crate::check_text(zeile, region, &lex, 0);
            for b in befunde {
                let Some(id) = RULES.get(b.rule as usize).map(|r| r.id) else {
                    continue;
                };
                if !id.starts_with("OG-DE-KONTEXT-") {
                    continue;
                }
                let markiert = zeile.get(b.start as usize..b.end as usize).unwrap_or("?");
                let ersatz = b.replacements.first().map_or("", |r| r.value.as_str());
                let _ = writeln!(
                    out,
                    "{}\t{:?}\t{}\t{}\t{}\t{:?}",
                    nr, region, id, markiert, ersatz, b.certainty
                );
            }
        }
    }
    std::fs::write(&ausgabe, out).expect("Zeilenausgabe schreibbar");
}

/// Laufzeitlauf (nur mit --ignored im Release-Build): check_text über den größten Romantext in Absätzen, fünf Läufe
/// mit frischer Lexik je Lauf (Ladezeit nicht gemessen). W7_KONTEXT_ZEIT_DATEI: Textdatei, W7_KONTEXT_ZEIT_AUSGABE:
/// je Lauf Gesamtzeit und längster Absatz in Millisekunden. Komplexität O(n) über die Textlänge n je Lauf.
#[test]
#[ignore]
fn time_run() {
    use std::fmt::Write as _;
    use std::time::Instant;
    let datei = std::env::var("W7_KONTEXT_ZEIT_DATEI").unwrap_or_default();
    let ausgabe =
        std::env::var("W7_KONTEXT_ZEIT_AUSGABE").unwrap_or_else(|_| "zeit.txt".to_string());
    let text = std::fs::read_to_string(&datei).expect("Zeittextdatei lesbar (UTF-8)");
    let mut parts: Vec<&str> = Vec::new();
    for (offset, absatz) in paragraphs(&text) {
        for (_, teil) in parts_long(offset, absatz) {
            parts.push(teil);
        }
    }
    let mut bericht = String::new();
    for run in 0..5 {
        let lex = lexikon();
        let mut total = std::time::Duration::ZERO;
        let mut laengster = std::time::Duration::ZERO;
        for teil in &parts {
            let start = Instant::now();
            let _ = crate::check_text(teil, Region::De, &lex, 0);
            let dauer = start.elapsed();
            total += dauer;
            laengster = laengster.max(dauer);
        }
        let _ = writeln!(
            bericht,
            "lauf {} absaetze {} gesamt_ms {:.3} laengster_ms {:.3}",
            run,
            parts.len(),
            total.as_secs_f64() * 1000.0,
            laengster.as_secs_f64() * 1000.0
        );
    }
    std::fs::write(&ausgabe, bericht).expect("Zeitausgabe schreibbar");
}
