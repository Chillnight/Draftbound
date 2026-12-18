// W7-GrammatikEngine RK24-P15 VERB-PART: Tests und Entwicklungshilfe der Regeln dieses Pakets (Fälle synthetisch).
// p15_debug_datei ist ignoriert (nur mit --ignored): Sätze aus der Datei P15_SAETZE (eine Zeile je Satz) laufen durch den
// Kern; Ausgabe je Satz „S“ und je Befund „B“ mit Regel, Befundart, Spanne (Text) und Ersatzvorschlägen.
use crate::contract::{Kind, Lexicon, Region};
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
fn p15_debug_file() {
    let Ok(file) = std::env::var("P15_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    let lex = lexikon();
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("S\t{z}");
        let (_seg, raw) =
            crate::check_text_epoche(z, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        for b in raw.iter() {
            let Some(r) = RULES.get(b.rule as usize) else {
                continue;
            };
            if r.id.contains("SPELL") {
                continue;
            }
            let span = z.get(b.start as usize..b.end as usize).unwrap_or("?");
            let replacement: Vec<&str> = b.replacements.iter().map(|x| x.value.as_str()).collect();
            println!(
                "B\t{}\t{:?}\t{}\t{}\t{}\t{}",
                r.id,
                b.kind,
                b.start,
                b.end,
                span,
                replacement.join("|")
            );
        }
    }
}

/// Entwicklungshilfe: Lexikonanalyse je Wort aus der Datei P15_WOERTER (durch Leerzeichen getrennt) plus Synthesen als Lemma.
#[test]
#[ignore]
fn p15_debug_lexik() {
    let Ok(datei) = std::env::var("P15_WOERTER") else {
        return;
    };
    let inhalt = std::fs::read_to_string(datei).expect("Datei lesbar");
    let lex = lexikon();
    for w in inhalt.split_whitespace() {
        let wa = lex.analyze(w, false, Region::De);
        let kand: Vec<String> = wa
            .candidates
            .iter()
            .map(|c| format!("{}|{}", c.lemma, c.tag))
            .collect();
        println!("W\t{w}\tflags={}\t{}", wa.flags, kand.join(" ; "));
        for tag in ["VER:PA2:NON", "VER:PA2:SFT", "VER:INF:NON"] {
            let s = lex.synthesize(w, tag);
            if !s.is_empty() {
                println!("Y\t{w}\t{tag}\t{}", s.join("|"));
            }
        }
    }
}

/// Befunde einer Regel (Regelkennung, Befundart, markierter Text, erster Ersatz) je Satz.
fn findings_from(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    roh.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let ersatz = b
                .replacements
                .first()
                .map(|r| r.value.clone())
                .unwrap_or_default();
            (b.kind, marked, ersatz)
        })
        .collect()
}

fn reports(text: &str, regel: &str, markiert: &str, ersatz: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter()
            .any(|(k, m, e)| *k == Kind::Error && m == markiert && e == ersatz),
        "{text}: {regel} auf {markiert:?} -> {ersatz:?} erwartet, gefunden {b:?}"
    );
}

fn silent(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter().all(|(k, _, _)| *k != Kind::Error),
        "{text}: kein Fehler von {regel} erwartet, gefunden {b:?}"
    );
}

#[test]
fn p15_verb0040_ersetzt_finite_form_nach_hilfsverb() {
    reports(
        "Der Zeuge hat wartet bis zum Morgen.",
        "OG-DE-VERB-0040",
        "wartet",
        "gewartet",
    );
    reports(
        "Mein Bruder hat aufmacht.",
        "OG-DE-VERB-0040",
        "aufmacht",
        "aufgemacht",
    );
    reports(
        "Der Wirt hat zumacht und ging schlafen.",
        "OG-DE-VERB-0040",
        "zumacht",
        "zugemacht",
    );
    reports(
        "Der Chef ist in den Zug einsteigt.",
        "OG-DE-VERB-0040",
        "einsteigt",
        "eingestiegen",
    );
    reports(
        "Am Ende hat er weint wie ein Kind.",
        "OG-DE-VERB-0040",
        "weint",
        "geweint",
    );
}

#[test]
fn p15_verb0040_stays_silent() {
    silent("Der Zeuge hat bis zum Morgen gewartet.", "OG-DE-VERB-0040");
    silent(
        "Er wartet vor dem Haus, wenn er Zeit hat, kommt er.",
        "OG-DE-VERB-0040",
    );
    silent(
        "Der Mann der den Schlüssel hatte ist tot.",
        "OG-DE-VERB-0040",
    );
    silent(
        "Der König der verwundet war ging weiter.",
        "OG-DE-VERB-0040",
    );
    silent("Hat er die Tür geschlossen?", "OG-DE-VERB-0040");
}

#[test]
fn p15_verb0002_vorfeld_and_verbletzt() {
    reports(
        "Nach der langen Reise hat die Gruppe am Abend in der Stadt angekommen.",
        "OG-DE-VERB-0002",
        "hat",
        "ist",
    );
    reports(
        "Seit dem Sommer hat unsere Freundschaft ganz leise gewachsen.",
        "OG-DE-VERB-0002",
        "hat",
        "ist",
    );
    reports(
        "Der Agent hat noch am selben Abend in den Nachtzug eingestiegen.",
        "OG-DE-VERB-0002",
        "hat",
        "ist",
    );
    reports(
        "Er erzählte, dass sein Vater gestern spät nach Hause gekommen hat.",
        "OG-DE-VERB-0002",
        "hat",
        "ist",
    );
}

#[test]
fn p15_verb0002_akkusativobjekt_bleibt_still() {
    silent("Er hat die Straße entlanggefahren.", "OG-DE-VERB-0002");
    silent(
        "Nach der Reise hat die Gruppe den Weg gegangen.",
        "OG-DE-VERB-0002",
    );
    silent("Er hat den Weg gegangen.", "OG-DE-VERB-0002");
    silent(
        "Am Morgen hat die Gruppe die Straße entlanggefahren.",
        "OG-DE-VERB-0002",
    );
}

#[test]
fn p15_verb0003_ein_verb_umfeld_mit_homograph_und_begleiter() {
    reports(
        "Mein Vater hat den Termin gebestätigt.",
        "OG-DE-VERB-0003",
        "gebestätigt",
        "bestätigt",
    );
    reports(
        "Sehr geehrte Damen und Herren, wir haben Ihre Anfrage gern gebeantwortet.",
        "OG-DE-VERB-0003",
        "gebeantwortet",
        "beantwortet",
    );
}

#[test]
fn p15_verb0022_untrennbar_mit_unbekanntem_stamm() {
    reports(
        "Das Ministerium ver öffentlicht den Bericht im Juni.",
        "OG-DE-VERB-0022",
        "ver öffentlicht",
        "veröffentlicht",
    );
    reports(
        "Der Pilot be schleunigt den Sinkflug.",
        "OG-DE-VERB-0022",
        "be schleunigt",
        "beschleunigt",
    );
}

#[test]
fn p15_regelkennungen_am_listenende() {
    // RK24-P9 (ORTHO-0090, Index 436) und RK24-P19 (VERB-0060, Index 437) hängen hinter VERB-0040 (Index 435) an; W7.5 P1b: KONGRUENZ-0060 (Index 438).
    // KONGRUENZ-ABSTAND appends KONGRUENZ-0064 and -0065 at the end (Tabelle append-only): the positions below count without them.
    // QG2 appends ZEICHEN-0049 behind KONGRUENZ-0064 and -0065 (Tabelle append-only): the positions below count without the three.
    // QG3 appends ORTHO-0093 as well, QG4 KOMMA-0097: the positions below count without the five.
    let n = RULES.len() - 5;
    assert_eq!(crate::rules::rule_index("OG-DE-VERB-0040"), Some(435));
    // RK24-P13R hängt OG-DE-GROSS-0016 (Index 439) hinter der Schattenregel an.
    // RK24-P18 hängt vier KASUS-Regeln (440 bis 443), RK24-P17 acht Satzbau-Regeln (444 bis 451) dahinter an.
    // RK24-REST hängt sieben Regeln (452 bis 458) dahinter an.
    assert_eq!(RULES[n - 31].id, "OG-DE-ORTHO-0090");
    assert_eq!(RULES[n - 30].id, "OG-DE-VERB-0060");
    assert_eq!(
        RULES[n - 29].id,
        "OG-DE-KONGRUENZ-0060",
        "P1b: Schattenregel"
    );
    assert_eq!(RULES[n - 29].version, 1);
    assert_eq!(RULES[n - 28].id, "OG-DE-GROSS-0016");
    assert_eq!(RULES[n - 16].id, "OG-DE-VERB-0074");
    assert_eq!(RULES[n - 8].id, "OG-DE-GROSS-0024"); // Paket NAMEN
                                                     // GRAMMATIK-LUECKEN hängt sieben Regeln (460 bis 466) dahinter an.
    assert_eq!(RULES[n - 7].id, "OG-DE-KASUS-0062");
    assert_eq!(RULES[n - 1].id, "OG-DE-STELLUNG-0022");
    assert_eq!(RULES[n - 9].id, "OG-DE-VERB-0076");
    assert_eq!(
        crate::rules::rule_index("OG-DE-VERB-0002").map(|i| RULES[i as usize].version),
        Some(3)
    );
    assert_eq!(
        crate::rules::rule_index("OG-DE-VERB-0022").map(|i| RULES[i as usize].version),
        Some(2)
    );
}

#[test]
fn p15_verb0040_relativsatz_without_komma_stays_silent() {
    // Nebensatz endet mit dem Hilfsverb, das Verb des Hauptsatzes folgt ohne Komma: keine Partizipform gesucht.
    silent(
        "Die Lehrerin, die den Schüler loben wird kommt gleich.",
        "OG-DE-VERB-0040",
    );
    silent(
        "Der Mann, den die Frau nicht erreicht hat bleibt hier.",
        "OG-DE-VERB-0040",
    );
    silent(
        "Ohne einen Plan zu haben begann er das Projekt.",
        "OG-DE-VERB-0040",
    );
}

#[test]
fn p15_verb0002_verbletzt_transitiv_und_praeteritum_bleiben_still() {
    silent(
        "Die Gruppe, nachdem sie den Berg passiert hatte, rastete am Fluss.",
        "OG-DE-VERB-0002",
    );
    silent(
        "Er erzählte, dass sein Vater gestern den Weg gegangen hatte.",
        "OG-DE-VERB-0002",
    );
}

#[test]
fn p15_verb0040_modalpartikel_halt_bleibt_still() {
    silent("Das ist halt so, dann ist das halt so.", "OG-DE-VERB-0040");
}

#[test]
fn p15_verb0040_plural_haben_ersetzt_und_zu_haben_bleibt_still() {
    // Plural „haben“ hat eine Infinitivlesart; ohne „zu“ schützt sie die finite Form nicht.
    reports(
        "Die Kinder haben laut spielt.",
        "OG-DE-VERB-0040",
        "spielt",
        "gespielt",
    );
    // Mit „zu“ bleibt der erweiterte Infinitiv unberührt; „scheint“ ist kein Partizipersatz.
    silent(
        "Er hofft, Geld zu haben scheint ihm wichtig.",
        "OG-DE-VERB-0040",
    );
}
