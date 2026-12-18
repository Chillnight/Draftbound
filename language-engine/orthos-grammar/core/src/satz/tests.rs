// W7.5 Phase 1a: Tests des Satzgerüsts (nativ, mit der echten Lexik des Repositorys, nur lesend). Die Erwartungswerte stammen aus
// der Grammatik (Duden: Felder, Verbklammer), nicht aus der Implementierung. Sätze sind erfunden.
use super::*;
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;

fn lexik() -> CoreLexicon {
    let lies = |n: &str| {
        std::fs::read(format!(
            "{}/../../../lexicon/runtime/morphology-de/{}",
            env!("CARGO_MANIFEST_DIR"),
            n
        ))
        .unwrap_or_default()
    };
    CoreLexicon::from_buffers(lies("german.dict"), lies("german_synth.dict"), Vec::new())
        .expect("Lexik")
}

fn geruest(lex: &CoreLexicon, text: &str) -> Vec<SatzKontext> {
    let seg = crate::segment::segment(text);
    analysiere(text, &seg, lex, Region::De)
}

fn word<'a>(text: &'a str, s: &SatzKontext, i: u16) -> &'a str {
    let w = &s.words[i as usize];
    &text[w.start as usize..w.end as usize]
}

fn range_text(text: &str, s: &SatzKontext, b: Option<Bereich>) -> String {
    match b {
        Some(b) => text
            [s.words[b.from as usize].start as usize..s.words[b.to as usize - 1].end as usize]
            .to_string(),
        None => String::new(),
    }
}

/// Lesbare Darstellung für die Diagnose (cargo test -- --nocapture).
fn show(text: &str, s: &SatzKontext) -> String {
    let mut o = format!(
        "{:?} {:?} abbruch={:?}\n",
        s.ty, s.boundaries, s.boundaries.abort_satz
    );
    for (i, g) in s.gruppen.iter().enumerate() {
        o += &format!(
            "  G{} {:?} T{} [{}] kasus={:04b} num={:02b} person={:03b} {:?}
",
            i,
            g.art,
            g.teilsatz,
            range_text(
                text,
                s,
                Some(Bereich {
                    from: g.von,
                    to: g.bis
                })
            ),
            g.kasus,
            g.numerus,
            g.person,
            g.certainty
        );
    }
    for k in &s.kongruenz {
        o += &format!(
            "  K T{} L{} subjekt=G{} finit={} person={:03b} num={:02b} {:?}
",
            k.teilsatz,
            k.lesart,
            k.subjekt,
            word(text, s, k.finit),
            k.person,
            k.numerus,
            k.result
        );
    }
    for t in &s.teilsaetze {
        o += &format!(
            "  T{} {:?} {:?} finit={:?} eltern={:?} sicher={:?} abbruch={:?} heur={} vor=[{}] mittel=[{}] nach=[{}]\n",
            t.id,
            t.kind,
            t.stellung,
            t.finit.map(|f| word(text, s, f)),
            t.parents,
            t.sicherheit,
            t.abort,
            t.heuristic,
            range_text(text, s, t.felder.before),
            range_text(text, s, t.felder.medium),
            range_text(text, s, t.felder.after)
        );
        for (li, l) in t.lesarten.iter().enumerate() {
            let roles: Vec<String> = l
                .roles
                .iter()
                .map(|z| {
                    let target = match z.target {
                        Target::Gruppe(g) => {
                            let g = &s.gruppen[g as usize];
                            range_text(
                                text,
                                s,
                                Some(Bereich {
                                    from: g.von,
                                    to: g.bis,
                                }),
                            )
                        }
                        Target::Wort(w) => word(text, s, w).to_string(),
                        Target::Teilsatz(k) => format!("T{k}"),
                    };
                    format!(
                        "{:?}{}:{}",
                        z.role,
                        if z.conflict { "!" } else { "" },
                        target
                    )
                })
                .collect();
            o += &format!(
                "    L{} {:?} {} konfl={} [{}]\n",
                li,
                l.sicherheit,
                l.rahmen.map_or("-", |(v, r)| rahmen::id_text(v, r)),
                l.konflikte,
                roles.join("; ")
            );
        }
    }
    o
}

#[test]
fn einfacher_hauptsatz_verbzweit_mit_klammer() {
    let lex = lexik();
    let text = "Der alte Mann hat gestern das Buch gelesen.";
    let r = geruest(&lex, text);
    assert_eq!(r.len(), 1);
    println!("{}", show(text, &r[0]));
    let t = &r[0].teilsaetze[0];
    assert_eq!(t.kind, PartKind::Haupt);
    assert_eq!(t.stellung, Stellung::Zweit);
    assert_eq!(word(text, &r[0], t.finit.unwrap()), "hat");
    assert_eq!(
        t.klammer
            .right
            .iter()
            .map(|&i| word(text, &r[0], i))
            .collect::<Vec<_>>(),
        ["gelesen"]
    );
    assert_eq!(range_text(text, &r[0], t.felder.before), "Der alte Mann");
    assert_eq!(range_text(text, &r[0], t.felder.medium), "gestern das Buch");
    assert_eq!(t.felder.after, None);
    assert_eq!(r[0].ty, SatzType::Aussage);
}

#[test]
fn nebensatz_verbletzt_und_komplementsatz() {
    let lex = lexik();
    let text = "Sie sagt, dass er morgen kommt.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    let ts = &r[0].teilsaetze;
    assert_eq!(ts.len(), 2);
    assert_eq!(ts[1].kind, PartKind::Neben);
    assert_eq!(ts[1].stellung, Stellung::Letzt);
    assert_eq!(word(text, &r[0], ts[1].einleiter.unwrap()), "dass");
    assert_eq!(word(text, &r[0], ts[1].finit.unwrap()), "kommt");
    assert_eq!(ts[1].parents, Some((0, FieldName::Nach)));
}

#[test]
fn relativsatz_im_mittelfeld_betten_ein() {
    let lex = lexik();
    let text = "Der Mann, der gestern kam, ging nach Hause.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    let ts = &r[0].teilsaetze;
    assert_eq!(ts.len(), 2);
    assert_eq!(ts[0].kind, PartKind::Haupt);
    assert_eq!(ts[0].ranges.len(), 2, "nicht zusammenhängender Hauptsatz");
    assert_eq!(word(text, &r[0], ts[0].finit.unwrap()), "ging");
    assert_eq!(ts[1].kind, PartKind::Relativ);
    assert_eq!(ts[1].parents.map(|e| e.0), Some(0));
}

#[test]
fn nebensatz_im_vorfeld_fuellt_das_vorfeld() {
    let lex = lexik();
    let text = "Als er kam, ging sie.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    let ts = &r[0].teilsaetze;
    assert_eq!(ts.len(), 2);
    assert_eq!(ts[0].kind, PartKind::Neben);
    assert_eq!(ts[0].parents, Some((1, FieldName::Vor)));
    assert_eq!(ts[1].stellung, Stellung::Zweit);
    assert_eq!(range_text(text, &r[0], ts[1].felder.before), "Als er kam");
}

#[test]
fn kasussynkretismus_laesst_beide_lesarten_offen() {
    let lex = lexik();
    let text = "Die Lehrerin wählt ein Schüler aus.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    let t = &r[0].teilsaetze[0];
    assert!(
        t.lesarten.len() >= 2,
        "Subjekt und Objekt bleiben offen: {}",
        show(text, &r[0])
    );
    assert!(t.lesarten.len() <= MAX_LESARTEN);
    assert!(t.lesarten.iter().any(|l| l.konflikte > 0));
    assert!(t.lesarten.iter().any(|l| l.konflikte == 0));
    assert_eq!(t.sicherheit, Certainty::Ambiguous);
}

#[test]
fn ort_gegen_richtung_bei_wechselpraeposition() {
    let lex = lexik();
    let text = "Er stellt das Buch in dem Regal.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    let t = &r[0].teilsaetze[0];
    assert!(!t.lesarten.is_empty());
}

#[test]
fn fragment_ohne_finitum() {
    let lex = lexik();
    let text = "Im Garten.";
    let r = geruest(&lex, text);
    println!("{}", show(text, &r[0]));
    assert_eq!(r[0].ty, SatzType::Fragment);
}

#[test]
fn zu_lange_saetze_brechen_ab() {
    let lex = lexik();
    let text = format!("{}.", "Hund ".repeat(130));
    let r = geruest(&lex, &text);
    assert_eq!(r[0].boundaries.abort_satz, Some(Abort::Length as u8));
    assert!(r[0].teilsaetze.is_empty());
}

#[test]
fn puffer_ogk1_ist_wohlgeformt() {
    let lex = lexik();
    let text = "Sie sagt, dass er morgen kommt. Kommst du?";
    let r = geruest(&lex, text);
    let mut out = Vec::new();
    crate::contract::write_satz_kontext(&mut out, &r);
    assert_eq!(&out[..4], b"OGK1");
    assert_eq!(u32::from_le_bytes([out[4], out[5], out[6], out[7]]), 2);
}

/// Diagnose: druckt das Gerüst vieler Sätze (cargo test diagnose -- --nocapture --ignored).
#[test]
#[ignore]
fn diagnose() {
    let lex = lexik();
    for text in [
        "Der Hund beißt den Mann.",
        "Ich denke oft an meine Heimat.",
        "Sie freut sich auf den Urlaub am Meer.",
        "Wir fahren morgen mit dem Zug nach Berlin.",
        "Gestern ist sie in die Stadt gefahren, weil sie ein Geschenk kaufen wollte.",
        "„Komm her“, sagte er leise.",
        "Er versuchte, das Buch zu lesen.",
        "Wenn es regnet, bleibe ich zu Hause.",
        "Anna und Tom gehen zusammen ins Kino.",
        "Sie kommt morgen an.",
        "Gib mir bitte das Salz!",
        "Er sagt, er sei krank.",
        "Das Mädchen schenkt ihrem Bruder ein Buch.",
        "Ihr Vater, ein großer Mann, trat ein.",
    ] {
        let r = geruest(&lex, text);
        for s in &r {
            println!("{text}\n{}", show(text, s));
        }
    }
}

#[test]
#[ignore]
fn diagnose_tags() {
    use crate::contract::Lexicon;
    let lex = lexik();
    for w in [
        "sie", "Sie", "ihr", "im", "ins", "am", "zum", "gib", "danke",
    ] {
        let a = lex.analyze(w, false, Region::De);
        println!(
            "{w}: {:?}",
            a.candidates
                .iter()
                .map(|c| format!("{}|{}", c.lemma, c.tag))
                .collect::<Vec<_>>()
        );
    }
}

/// Diagnose der Fehlerklassen (cargo test diagnose_klassen -- --nocapture --ignored).
#[test]
#[ignore]
fn diagnose_klassen() {
    let lex = lexik();
    for text in [
        "Er nahm ihre Hände, und sie tanzten bis zum Morgen.",
        "Die Tür schloss sich langsam hinter ihm.",
        "„Wer hat das Fenster geöffnet?“, rief der Lehrer.",
        "„Wir treffen uns um acht Uhr“, sagte Pavel.",
        "Während die Sonne unterging, aßen wir zu Abend.",
        "Der Schüler, dessen Heft fehlt, bekommt ein neues.",
        "Das Haus, so sagte man, sei verflucht.",
        "Wir treffen uns am Bahnhof.",
        "Er hat sich die Hände gewaschen.",
    ] {
        let r = geruest(&lex, text);
        for s in &r {
            println!("{text}\n{}", show(text, s));
        }
    }
}

#[test]
#[ignore]
fn diagnose_appos() {
    let lex = lexik();
    for text in [
        "Anna, meine beste Freundin, zieht nach Köln.",
        "Seine Mutter, eine kluge Frau, kannte die Antwort.",
        "Ihr Vater, ein großer Mann, trat ein.",
    ] {
        for s in &geruest(&lex, text) {
            println!("{text}\n{}", show(text, s));
        }
    }
}

#[test]
#[ignore]
fn diagnose_einschub() {
    let lex = lexik();
    for text in [
        "Er ist, glaube ich, krank.",
        "Er kam, sagte sie, spät nach Hause.",
        "Das Wetter, meinte der Wirt, wird besser.",
        "„Ich weiß“, sagte er, „dass du lügst.“",
        "„Ich gehe jetzt“, sagte er, „denn es wird spät.“",
        "Das Haus, so sagte man, sei verflucht.",
        "Das Haus sei verflucht, so sagte man.",
        "Sie kam – es war schon spät – endlich an.",
        "Bis zum Stichtag wird die Frist abgelaufen haben.",
        "Würden Sie mir bitte den Vertrag zusenden?",
        "Eine Reihe von Studien belegen den Effekt.",
        "Wandern ist gesund.",
        "Er hätte das Paket früher abholen müssen.",
        "Sie werden das Haus gekauft haben.",
        "Wir würden gern bleiben.",
        "Sie sind sehr freundlich.",
        "Der Lehrer lesen ein Buch.",
        "Die Männer, die dort steht, sind müde.",
        "Die Ergebnisse der Studie zeigt einen klaren Trend.",
        "Wenn du die Datei öffnet, erscheint sofort eine Fehlermeldung.",
    ] {
        for s in &geruest(&lex, text) {
            println!("{text}\n{}", show(text, s));
        }
    }
}
