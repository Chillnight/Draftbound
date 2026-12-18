// W7-GrammatikEngine RK24-REST: Entwicklungs- und Regressionstests (synthetische Sätze, keine Textstellen aus Autorentext).
// rest_debug_saetze ist ignoriert (nur mit --ignored): Satzdatei REST_SAETZE (eine Zeile je Satz); Ausgabe je Satz Sätze, Teilsätze und Befunde.
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn lexikon() -> CoreLexicon {
    let path = |name: &str| {
        format!(
            "{}/../../../lexicon/runtime/morphology-de/{}",
            env!("CARGO_MANIFEST_DIR"),
            name
        )
    };
    let rows = std::fs::read(format!(
        "{}/../../../tests/fixtures/w7-ge/verb-m4-reviewed.txt",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap_or_default();
    CoreLexicon::from_buffers(
        std::fs::read(path("german.dict")).unwrap_or_default(),
        std::fs::read(path("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

#[test]
#[ignore]
fn rest_debug_saetze() {
    let Ok(pfad) = std::env::var("REST_SAETZE") else {
        return;
    };
    let lex = lexikon();
    for line in std::fs::read_to_string(pfad)
        .unwrap_or_default()
        .lines()
        .filter(|z| !z.trim().is_empty())
    {
        let (seg, raw) =
            crate::check_text_epoche(line, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        println!("S {line}");
        for s in &seg.sentences {
            println!("  Satz {}..{} terminal {}", s.start, s.end, s.terminal);
        }
        for c in &seg.clauses {
            let w: Vec<String> = c
                .words
                .iter()
                .map(|&i| {
                    format!(
                        "{}[{}]",
                        line.get(
                            seg.tokens[i as usize].start as usize
                                ..seg.tokens[i as usize].end as usize
                        )
                        .unwrap_or("?"),
                        seg.tokens[i as usize].flags
                    )
                })
                .collect();
            println!(
                "  Teil s{} {:?}: {}",
                c.sentence,
                c.end_boundary,
                w.join(" ")
            );
        }
        for b in &raw {
            println!(
                "  B {} {:?} {}",
                RULES.get(b.rule as usize).map_or("?", |r| r.id),
                b.kind,
                line.get(b.start as usize..b.end as usize).unwrap_or("?")
            );
        }
    }
}
