// W7-GrammatikEngine: Tests der Familie ZEICHEN (Owner M4-D12), vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon: Wörterbuch und Synthese aus lexicon/runtime/
// morphology-de (nur lesend), Seed- und Delta-Zeilen aus tests/fixtures/w7-ge/zeichen-reviewed.tsv (erzeugt mit
// buildReviewedRows, tools/w7-zeichen/reviewed-zeilen.mjs). Fälle: tests/fixtures/w7-ge/zeichen-faelle.tsv.
// Jeder Fall läuft in allen drei Regionen. Spalten: id, quelle, regel, art, text, befund, ersatz.
//   regel "-": kein Fehlerbefund der Familie erwartet (GL-P2: Hinweise und Optionen sind zulässig); sonst genau ein Befund dieser Regel mit markiertem Text „befund“
//   (leer oder „(einfügen)“ = Einfügung ohne markierten Text) und erstem Ersatz „ersatz“. Im Text steht „\n“ für ein Zeilenende.
// Prüft außerdem: Regelregistrierung (Version 1, Familie, Kategorie), keine Doppelbefunde über Familien hinweg.
use crate::contract::{Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];
const REGEL_IDS: [&str; 12] = [
    "OG-DE-ZEICHEN-0001",
    "OG-DE-ZEICHEN-0002",
    "OG-DE-ZEICHEN-0003",
    "OG-DE-ZEICHEN-0004",
    "OG-DE-ZEICHEN-0005",
    "OG-DE-ZEICHEN-0006",
    "OG-DE-ZEICHEN-0007",
    "OG-DE-ZEICHEN-0008",
    "OG-DE-ZEICHEN-0009",
    "OG-DE-ZEICHEN-0010",
    "OG-DE-ZEICHEN-0011",
    "OG-DE-ZEICHEN-0012",
];

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie im Provider: Wörterbuch, Synthese und Seed/Delta-Zeilen. Einmaliges Laden je Test.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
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

/// Liest die Fälle (Kopfzeile übersprungen). „\n“ im Text wird zum Zeilenende.
fn cases() -> Vec<Fall> {
    let content = std::fs::read_to_string(path("tests/fixtures/w7-ge/zeichen-faelle.tsv"))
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
                text: field(4).replace("\\n", "\n"),
                finding: field(5),
                replacement: field(6),
            }
        })
        .collect()
}

/// Zahl der Fehlerbefunde (Befundart Fehler) der Familie ZEICHEN (GL-P2: Hinweise und Optionen zählen nicht).
fn zeichen_error_number(lex: &CoreLexicon, text: &str, region: Region) -> usize {
    let (_seg, findings) = crate::check_text(text, region, lex, 0);
    findings
        .iter()
        .filter(|b: &&RawFinding| {
            matches!(b.kind, Kind::Error)
                && RULES
                    .get(b.rule as usize)
                    .is_some_and(|r| r.id.starts_with("OG-DE-ZEICHEN-"))
        })
        .count()
}

/// Befund der Familie ZEICHEN als (Regel-ID, Anfang, Ende, Einfügeposition, erster Ersatz).
fn zeichen_findings(
    lex: &CoreLexicon,
    text: &str,
    region: Region,
) -> Vec<(String, u32, u32, u32, String)> {
    let (_seg, befunde) = crate::check_text(text, region, lex, 0);
    befunde
        .iter()
        .filter_map(|b: &RawFinding| {
            let id = RULES.get(b.rule as usize)?.id;
            if !id.starts_with("OG-DE-ZEICHEN-") {
                return None;
            }
            let ersatz = b
                .replacements
                .first()
                .map_or(String::new(), |r| r.value.clone());
            Some((id.to_string(), b.start, b.end, b.insertion, ersatz))
        })
        .collect()
}

#[test]
fn regeln_sind_registriert() {
    for id in REGEL_IDS {
        let idx = rule_index(id).unwrap_or_else(|| panic!("{id}: nicht in RULES"));
        let decl = &RULES[idx as usize];
        assert_eq!(decl.family, "ZEICHEN", "{id}: Familie");
        assert_eq!(decl.category, "PUNCTUATION", "{id}: Kategorie");
        // RK24 P1 RED: ZEICHEN-0006 (Doppelpunkt vor Ganzsatz, auch in Rede) und ZEICHEN-0035 (Doppelpunkt vor Rede mit Zwischenwörtern) stehen auf Version 2.
        let should = if matches!(
            id,
            "OG-DE-ZEICHEN-0001"
                | "OG-DE-ZEICHEN-0003"
                | "OG-DE-ZEICHEN-0012"
                | "OG-DE-ZEICHEN-0016"
                | "OG-DE-ZEICHEN-0006"
                | "OG-DE-ZEICHEN-0008"
                | "OG-DE-ZEICHEN-0035"
        ) {
            2
        } else if matches!(id, "OG-DE-ZEICHEN-0019" | "OG-DE-ZEICHEN-0024") {
            3
        } else if matches!(id, "OG-DE-ZEICHEN-0005" | "OG-DE-ZEICHEN-0011") {
            2 // QG4 R1: derived readings (0005); QG5 M1: quotation marks by position (0011)
        } else {
            1
        };
        assert_eq!(decl.version, should, "{id}: Version");
        assert!(
            decl.norm_ref.starts_with("RW 2024 § "),
            "{id}: short norm reference"
        );
    }
    // J-1 (Gruppe B): sechs angehängte Regeln der Familie ZEICHEN (OG-DE-ZEICHEN-0013 bis -0018), Familie und Kategorie wie oben.
    for id in [
        "OG-DE-ZEICHEN-0013",
        "OG-DE-ZEICHEN-0014",
        "OG-DE-ZEICHEN-0015",
        "OG-DE-ZEICHEN-0016",
        "OG-DE-ZEICHEN-0017",
        "OG-DE-ZEICHEN-0018",
    ] {
        let idx = rule_index(id).unwrap_or_else(|| panic!("{id}: nicht in RULES"));
        let decl = &RULES[idx as usize];
        assert_eq!(decl.family, "ZEICHEN", "{id}: Familie");
        assert_eq!(decl.category, "PUNCTUATION", "{id}: Kategorie");
        // Paket 4a (K19): OG-DE-ZEICHEN-0017 ist auf Version 3 (kurze Markierung am letzten Zeichen des Absatzes, Öffner als verwandte
        // Stelle, Vorschlag: schließendes Zeichen). Version 2 (Markierung bis Absatzende) galt bis Paket 3a.
        // Paket 14 (K93): OG-DE-ZEICHEN-0014 ist Version 2 (Leerraum vor dem Punkt wird auch mit folgendem Leerzeichen gemeldet).
        // RK24-P6 (E-039): OG-DE-ZEICHEN-0016 ist Version 2 (Auslassung mit Leerraum, Abkürzung mit Punkt am Satzende).
        let version = if id == "OG-DE-ZEICHEN-0017" {
            9 // QG5 M1: straight mark in closing position (6); F5b: low mark inside a word (7); F8b: the inch rule of the speech run (8); F11: wrong closing glyph as a hint (9)
        } else if id == "OG-DE-ZEICHEN-0014" || id == "OG-DE-ZEICHEN-0016" {
            2
        } else {
            1
        };
        assert_eq!(decl.version, version, "{id}: Version");
        assert!(!decl.norm_ref.is_empty(), "{id}: Normbezug");
    }
    let blockanzahl = RULES.iter().filter(|r| r.family == "ZEICHEN").count();
    // Paket 7b (K48): OG-DE-ZEICHEN-0038 (Zollzeichen statt Anführung) als eine weitere Regel der Familie.
    // RK24-P6: ZEICHEN-0046 bis 0048 (drei Regeln) sind hinzugekommen.
    assert_eq!(blockanzahl, REGEL_IDS.len() + 6 + 16 + 3 + 1 + 1 + 6 + 3 + 1, "die zwölf Regeln der Familie plus sechs J-1-Regeln, sechzehn B-E1-Regeln, drei B-E2-Regeln, ZEICHEN-0038 (Paket 7b), ZEICHEN-0039 (Paket 18 Teil B), ZEICHEN-0040 bis 0045 (Paket 19 Teil B), ZEICHEN-0046 bis 0048 (RK24-P6) und ZEICHEN-0049 (QG2)");
}

#[test]
fn faelle_je_region_erwartungsgemaess() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for case in cases() {
        if !["positiv", "negativ", "literarisch", "mehrdeutig"].contains(&case.art.as_str()) {
            error.push(format!("{}: unbekannte Art {:?}", case.id, case.art));
        }
        for region in REGIONEN {
            let befunde = zeichen_findings(&lex, &case.text, region);
            if case.regel == "-" {
                // GL-P2 (G24): Gegenfälle dürfen keinen Fehler melden; Hinweise und Optionen sind zulässig.
                let fehlerzahl = zeichen_error_number(&lex, &case.text, region);
                if fehlerzahl > 0 {
                    error.push(format!(
                        "{} {:?}: erwartet ohne Fehler, gefunden {} Fehlerbefund(e) {:?}",
                        case.id, region, fehlerzahl, befunde
                    ));
                }
                continue;
            }
            if befunde.len() != 1 {
                error.push(format!(
                    "{} {:?}: erwartet genau ein Befund, gefunden {:?}",
                    case.id, region, befunde
                ));
                continue;
            }
            let (id, start, end, insertion, ersatz) = &befunde[0];
            let marked = case.text.get(*start as usize..*end as usize).unwrap_or("?");
            let einfuegen = case.finding.is_empty() || case.finding == "(einfügen)";
            let ok_stelle = if einfuegen {
                start == end && insertion == start
            } else {
                marked == case.finding
            };
            if id != &case.regel || !ok_stelle || ersatz != &case.replacement {
                error.push(format!(
                    "{} {:?}: Regel {} (erwartet {}), markiert {:?} (erwartet {:?}), Ersatz {:?} (erwartet {:?})",
                    case.id, region, id, case.regel, marked, case.finding, ersatz, case.replacement
                ));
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

#[test]
fn keine_doppelbefunde_ueber_familien() {
    let lex = lexikon();
    let mut fehler: Vec<String> = Vec::new();
    for fall in cases() {
        if fall.regel == "-" {
            continue;
        }
        let (_seg, alle) = crate::check_text(&fall.text, Region::De, &lex, 0);
        let zeichen: Vec<_> = alle
            .iter()
            .filter(|b| {
                RULES
                    .get(b.rule as usize)
                    .is_some_and(|r| r.id.starts_with("OG-DE-ZEICHEN-"))
            })
            .collect();
        for z in &zeichen {
            let ueberlappend = alle
                .iter()
                .filter(|b| {
                    let (a, e) = (b.start, b.end);
                    let (za, ze) = (z.start, z.end);
                    if za == ze {
                        a <= za && za <= e
                    } else {
                        a < ze && za < e
                    }
                })
                .count();
            if ueberlappend != 1 {
                fehler.push(format!(
                    "{}: {} Befunde überlappen die Stelle {}..{}",
                    fall.id, ueberlappend, z.start, z.end
                ));
            }
        }
    }
    assert!(fehler.is_empty(), "Doppelbefunde:\n{}", fehler.join("\n"));
}

/// Romane unter datensatz/dev (nur Entwicklungssatz, korrekte Texte für die Fehlalarmmessung).
const ROMANE: [&str; 8] = [
    "at-suttner-die-waffen-nieder-1889.txt",
    "der-stechlin-1898.txt",
    "ganghofer-der-laufende-berg-1896.txt",
    "heer-bernina.txt",
    "hoffmann-nachtstuecke.txt",
    "kabel-das-auge-des-brahma.txt",
    "kabel-irrende-seelen.txt",
    "lichtenstein-1826.txt",
];

/// Teilt einen Text an Absatzgrenzen (Leerzeile) in Abschnitte bis höchstens `max` Byte. Liefert (Byte-Offset, Ausschnitt).
fn abschnitte(text: &str, max: usize) -> Vec<(usize, &str)> {
    let mut out: Vec<(usize, &str)> = Vec::new();
    let mut start = 0usize;
    while start < text.len() {
        let mut end = (start + max).min(text.len());
        while end < text.len() && !text.is_char_boundary(end) {
            end += 1;
        }
        if end < text.len() {
            if let Some(p) = text[start..end].rfind("\n\n") {
                end = start + p + 2;
            } else if let Some(p) = text[start..end].rfind(' ') {
                end = start + p + 1;
            }
        }
        out.push((start, &text[start..end]));
        start = end;
    }
    out
}

/// Ausschnitt um Bytes [a, e) für Befundlisten (ohne Zeilenumbrüche, Zeichengrenzen beachtet).
fn excerpt(text: &str, a: usize, e: usize) -> String {
    let mut s = a.saturating_sub(70);
    while s > 0 && !text.is_char_boundary(s) {
        s -= 1;
    }
    let mut t = (e + 70).min(text.len());
    while t < text.len() && !text.is_char_boundary(t) {
        t += 1;
    }
    text.get(s..t)
        .unwrap_or("")
        .replace(['\n', '\t', '\r'], " ")
}

/// Messung (manuell, #[ignore]): Fehlalarmlauf über die Romane und die literarischen Gegenfälle. Umgebung:
/// M4D12_AUSGABE (Verzeichnis für zusammenfassung.tsv und befunde.tsv), M4D12_DS (Datensatz-Wurzel, Standard
/// E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz) und M4D12_LIT (Textdatei der literarischen Gegenfälle).
#[test]
#[ignore]
fn messung_fehlalarm_romane() {
    use std::fmt::Write as _;
    let ausgabe = std::env::var("M4D12_AUSGABE").expect("M4D12_AUSGABE");
    let ds = std::env::var("M4D12_DS")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let lit = std::env::var("M4D12_LIT").expect("M4D12_LIT");
    let lex = lexikon();
    let mut quellen: Vec<(String, String)> = Vec::new();
    for name in ROMANE {
        let text = std::fs::read_to_string(format!("{ds}/dev/{name}")).expect("Roman lesbar");
        quellen.push((name.to_string(), text));
    }
    quellen.push((
        "literarisch-1.json (Texte)".to_string(),
        std::fs::read_to_string(lit).expect("Gegenfälle lesbar"),
    ));
    let mut together = String::from("quelle\tregion\tregel\tworte\tbefunde\n");
    let mut findings_tsv = String::from(
        "quelle\tregion\tregel\tbyte_start\tbyte_ende\tmarkiert\tersatz\tevidenz\tkontext\n",
    );
    for (name, text) in &quellen {
        let mut words_total = 0usize;
        for region in REGIONEN {
            let mut zaehl: Vec<(String, usize)> = Vec::new();
            let mut words = 0usize;
            for (offset, ab) in abschnitte(text, 40_000) {
                let (seg, befunde) = crate::check_text(ab, region, &lex, 0);
                words += seg
                    .tokens
                    .iter()
                    .filter(|t| {
                        matches!(
                            t.kind,
                            crate::contract::TokenKind::Word | crate::contract::TokenKind::Number
                        )
                    })
                    .count();
                for b in befunde.iter() {
                    let Some(decl) = RULES.get(b.rule as usize) else {
                        continue;
                    };
                    if !decl.id.starts_with("OG-DE-ZEICHEN-") {
                        continue;
                    }
                    match zaehl.iter_mut().find(|(id, _)| id == decl.id) {
                        Some(e) => e.1 += 1,
                        None => zaehl.push((decl.id.to_string(), 1)),
                    }
                    let (a, e) = (b.start as usize, b.end as usize);
                    let markiert = ab.get(a..e).unwrap_or("").replace(['\n', '\t'], " ");
                    let ersatz = b
                        .replacements
                        .first()
                        .map_or(String::new(), |r| r.value.replace(['\n', '\t'], " "));
                    let evidenz = b
                        .evidence
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect::<Vec<_>>()
                        .join(";");
                    let _ = writeln!(
                        findings_tsv,
                        "{name}\t{region:?}\t{}\t{}\t{}\t{markiert}\t{ersatz}\t{evidenz}\t{}",
                        decl.id,
                        offset + a,
                        offset + e,
                        excerpt(ab, a, e)
                    );
                }
            }
            words_total = words;
            if zaehl.is_empty() {
                let _ = writeln!(together, "{name}\t{region:?}\t-\t{words}\t0");
            }
            for (id, n) in &zaehl {
                let _ = writeln!(together, "{name}\t{region:?}\t{id}\t{words}\t{n}");
            }
        }
        let _ = words_total;
    }
    std::fs::write(format!("{ausgabe}/zusammenfassung.tsv"), together)
        .expect("Zusammenfassung schreiben");
    std::fs::write(format!("{ausgabe}/befunde.tsv"), findings_tsv).expect("Befundliste schreiben");
}

/// Laufzeitmessung (manuell, #[ignore], nur im Release-Build): check_text je Absatz über einen Roman, fünf Läufe.
/// Umgebung: M4D12_DS (Datensatz-Wurzel), M4D12_ROMAN (Dateiname unter dev/). Ausgabe: Median, Minimum und Maximum der
/// Gesamtzeit sowie die maximale Zeit eines Absatzes über alle Läufe.
#[test]
#[ignore]
fn messung_laufzeit_roman() {
    use std::time::Instant;
    let ds = std::env::var("M4D12_DS")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz".to_string());
    let name = std::env::var("M4D12_ROMAN").expect("M4D12_ROMAN");
    let text = std::fs::read_to_string(format!("{ds}/dev/{name}")).expect("Roman lesbar");
    let lex = lexikon();
    let paragraphs: Vec<&str> = text
        .split("\n\n")
        .filter(|a| !a.trim().is_empty())
        .collect();
    let mut sums: Vec<f64> = Vec::new();
    let mut max_paragraph = 0f64;
    for _ in 0..5 {
        let mut summe = 0f64;
        for a in &paragraphs {
            let t0 = Instant::now();
            let _ = crate::check_text(a, Region::De, &lex, 0);
            let dt = t0.elapsed().as_secs_f64() * 1000.0;
            summe += dt;
            if dt > max_paragraph {
                max_paragraph = dt;
            }
        }
        sums.push(summe);
    }
    sums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    println!(
        "LAUF roman={name} absaetze={} median_ms={:.3} min_ms={:.3} max_ms={:.3} max_absatz_ms={:.4}",
        paragraphs.len(),
        sums[2],
        sums[0],
        sums[4],
        max_paragraph
    );
}
