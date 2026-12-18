// Paket P1 RED (RK24): Tests der Regeln zu direkter Rede und Anrede.
use crate::contract::{Kind, Region, TokenKind};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

#[test]
#[ignore]
fn dump_saetze() {
    let lex = lexikon();
    for text in std::env::var("DUMP_TEXTE").unwrap_or_default().split('|') {
        if text.is_empty() {
            continue;
        }
        let (seg, raw) = crate::check_text(text, Region::De, &lex, 0);
        println!("== {text}");
        for (i, s) in seg.sentences.iter().enumerate() {
            println!(
                "  Satz {i}: [{}..{}] tok {}..{} terminal {:?} = {:?}",
                s.start,
                s.end,
                s.tok_start,
                s.tok_end,
                char::from_u32(s.terminal),
                &text[s.start as usize..s.end as usize]
            );
        }
        for (i, d) in seg.dialogues.iter().enumerate() {
            println!(
                "  Dialog {i}: quote {}..{} carrier {}..{}",
                d.quote_start, d.quote_end, d.carrier_start, d.carrier_end
            );
        }
        for b in &raw {
            println!(
                "  Befund {} {:?} {:?} {}..{} {:?}",
                RULES[b.rule as usize].id,
                b.kind,
                b.certainty,
                b.start,
                b.end,
                b.replacements
                    .iter()
                    .map(|r| r.value.clone())
                    .collect::<Vec<_>>()
            );
        }
        let _ = (TokenKind::Word, Kind::Error, rule_index("x"));
    }
}

#[test]
#[ignore]
fn dump_words() {
    use crate::contract::Lexicon;
    let lex = lexikon();
    for w in std::env::var("DUMP_WOERTER").unwrap_or_default().split('|') {
        if w.is_empty() {
            continue;
        }
        let a = lex.analyze(w, false, Region::De);
        println!(
            "== {w}: {:?}",
            a.candidates
                .iter()
                .map(|c| format!("{}/{}", c.lemma, c.tag))
                .collect::<Vec<_>>()
        );
    }
    for (l, t) in [
        ("kommen", "VER:3:PLU:PRÄ"),
        ("wollen", "VER:MOD:3:PLU:PRÄ"),
        ("teilnehmen", "VER:3:PLU:PRÄ"),
        ("kommen", "VER:3:PLU:PRT"),
        ("sein", "VER:AUX:3:PLU:PRÄ"),
        ("haben", "VER:AUX:3:PLU:PRÄ"),
    ] {
        println!("synth {l} {t}: {:?}", lex.synthesize(l, t));
    }
}
