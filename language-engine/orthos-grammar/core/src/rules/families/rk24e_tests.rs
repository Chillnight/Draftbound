// W7-GrammatikEngine RK24e: Nacharbeit zu RK24c/d. R1: OG-DE-KONGRUENZ-0013 v3 (Nominalgruppe und Dativlizenz) und Entwicklungshilfe.
// rk24e_debug_datei ist ignoriert (nur mit --ignored): Sätze aus der Datei RK24E_SAETZE (eine Zeile je Satz) laufen durch den Kern;
// Ausgabe je Satz „S“ und je Befund „B“ mit Regel, Befundart, Spanne (Text) und Ersatzvorschlägen. Alle Sätze sind eigene, synthetische Sätze.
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
fn rk24e_debug_file() {
    let Ok(file) = std::env::var("RK24E_SAETZE") else {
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

/// Entwicklungshilfe: Lexikonanalyse je Wort aus der Datei RK24E_WOERTER (durch Leerzeichen getrennt).
#[test]
#[ignore]
fn rk24e_debug_lexik() {
    let Ok(datei) = std::env::var("RK24E_WOERTER") else {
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
    }
}

#[allow(dead_code)]
fn only_error(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    roh.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            (
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            )
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------------------------------------
// R1: OG-DE-KONGRUENZ-0013 v3. Die Fälle stehen in tests/fixtures/w7-rk24e/r1-faelle.tsv (Testbank-Format, eine Quelle für Rust und Node).
// Befund-Fälle müssen 0013 als Fehler auf der angegebenen Spanne mit dem angegebenen ersten Vorschlag melden. Gegenfälle dürfen keinen
// Fehler irgendeiner Regel tragen. r1-nur-test.json: Sätze, in denen 0013 schweigen muss, die aber einen anderen echten Fehler tragen.
// ---------------------------------------------------------------------------------------------------------------------------

fn fixture(name: &str) -> String {
    std::fs::read_to_string(format!(
        "{}/../../../tests/fixtures/w7-rk24e/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    ))
    .expect("Fixture lesbar")
}

fn alle_findings(text: &str) -> Vec<(String, Kind, String, String)> {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    roh.iter()
        .filter_map(|b| {
            let r = RULES.get(b.rule as usize)?;
            Some((
                r.id.to_string(),
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|x| x.value.clone())
                    .unwrap_or_default(),
            ))
        })
        .collect()
}

#[test]
fn rk24e_r1_fixture_befund_und_gegenfaelle() {
    let tsv = fixture("r1-faelle.tsv");
    let mut zeilen = tsv.lines();
    let head: Vec<&str> = zeilen.next().expect("Kopf").split('\t').collect();
    let spalte = |n: &str| {
        head.iter()
            .position(|k| *k == n)
            .unwrap_or_else(|| panic!("Spalte {n}"))
    };
    let (c_satz, c_erw, c_span, c_before, c_id) = (
        spalte("satz"),
        spalte("erwartet"),
        spalte("spanne"),
        spalte("vorschlag"),
        spalte("fall_id"),
    );
    let (mut n_finding, mut n_no) = (0, 0);
    for z in zeilen.filter(|z| !z.trim().is_empty()) {
        let f: Vec<&str> = z.split('\t').collect();
        let (satz, id) = (f[c_satz], f[c_id]);
        let b = alle_findings(satz);
        if f[c_erw] == "befund" {
            n_finding += 1;
            assert!(
                b.iter().any(|(r, k, m, e)| r == "OG-DE-KONGRUENZ-0013"
                    && *k == Kind::Error
                    && m == f[c_span]
                    && e == f[c_before]),
                "{id} {satz}: KONGRUENZ-0013 auf {:?} -> {:?} erwartet, gefunden {b:?}",
                f[c_span],
                f[c_before]
            );
        } else {
            n_no += 1;
            assert!(
                b.iter().all(|(_, k, _, _)| *k != Kind::Error),
                "{id} {satz}: kein Fehler erwartet, gefunden {b:?}"
            );
        }
    }
    assert!(
        n_finding >= 20 && n_no >= 30,
        "Fallzahl: {n_finding} Befund-, {n_no} Gegenfälle"
    );
}

#[test]
fn rk24e_r1_nur_0013_schweigt_bei_unklarer_rolle() {
    let json = fixture("r1-nur-test.json");
    let saetze: Vec<&str> = json
        .lines()
        .filter_map(|z| z.trim().strip_prefix('"'))
        .filter_map(|z| z.trim_end_matches(',').strip_suffix('"'))
        .collect();
    assert_eq!(saetze.len(), 7);
    for s in saetze {
        let b = alle_findings(s);
        assert!(
            b.iter().all(|(r, _, _, _)| r != "OG-DE-KONGRUENZ-0013"),
            "{s}: KONGRUENZ-0013 muss bei unklarer Rolle schweigen, gefunden {b:?}"
        );
    }
}

#[test]
fn rk24e_r1_relativsatz_ohne_andere_nominalgruppenfehler() {
    // Das Relativpronomen ist kein Begleiter des Subjekts: auch KONGRUENZ-0001 und KONGRUENZ-0030 schweigen (Komma, Gedankenstrich, Präposition).
    for s in [
        "Den Mann, den Kinder oft besuchen, kenne ich.",
        "Er kannte den Mann – den Kinder liebten.",
        "Der Mann, an den Kinder oft denken, schweigt.",
        "Der Mann, für den Kinder sammelten, starb.",
        "„Der Mann, den Kinder lieben, schweigt“, sagte sie.",
    ] {
        let b = alle_findings(s);
        assert!(
            b.iter()
                .all(|(r, _, _, _)| !r.starts_with("OG-DE-KONGRUENZ")
                    && !r.starts_with("OG-DE-KASUS")),
            "{s}: kein Kongruenz- oder Kasusbefund erwartet, gefunden {b:?}"
        );
    }
}

#[test]
fn rk24e_r1_rede_stays_hint() {
    // Direkte Rede: der echte Dativfehler bleibt ein Hinweis (Art H), kein Fehler.
    let b = alle_findings("„Er hilft den Kinder“, sagte sie.");
    assert!(
        b.iter().any(|(r, k, m, e)| r == "OG-DE-KONGRUENZ-0001"
            && *k == Kind::Hint
            && m == "Kinder"
            && e == "Kindern"),
        "{b:?}"
    );
    assert!(b.iter().all(|(_, k, _, _)| *k != Kind::Error), "{b:?}");
}

#[test]
fn rk24e_r1_relativ_eingeleitet_formen() {
    // Die Erkennung gilt für alle Relativ- und Demonstrativformen: Prüfung der Bezugswortregel über sichtbare Wirkung auf 0001 (Begleiter-Regel):
    // nach Komma, mit Bezugswort passenden Genus/Numerus und verbletzt, ist das Pronomen kein Begleiter.
    for s in [
        "Die Frau, die Kinder lieben, lacht.",
        "Das ist das Buch, das Kinder lesen.",
        "Die Frau, der Kinder helfen, lacht.",
        "Der Mann, dem Kinder helfen, geht.",
        "Die Männer, denen Kinder helfen, lachen.",
        "Der Mann, dessen Kinder lachen, geht.",
        "Die Männer, deren Kinder spielen, gehen.",
    ] {
        let b = alle_findings(s);
        assert!(b.iter().all(|(_, k, _, _)| *k != Kind::Error), "{s}: {b:?}");
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// R2: OG-DE-KONGRUENZ-0051 v2 (doppelte Superlativendung unregelmäßiger Superlative) liefert dem Zusammenführen mit dem Speller die Befunde
// „am bestesten“ usw. Das Zusammenführen selbst (gleichwertig.mjs, Engine, Kontextmenü) ist Node-Code und dort getestet.
// ---------------------------------------------------------------------------------------------------------------------------

#[test]
fn rk24e_r2_doppelter_superlativ_nach_am() {
    for (satz, anchor, ersatz) in [
        ("Sie singt am bestesten.", "am bestesten", "am besten"),
        ("Er arbeitet am meistesten.", "am meistesten", "am meisten"),
        (
            "Der Turm ist am höchstesten.",
            "am höchstesten",
            "am höchsten",
        ),
        ("Sie sang am liebstesten.", "am liebstesten", "am liebsten"),
        ("Sie singt am gutesten.", "am gutesten", "am besten"),
    ] {
        let b = only_error(satz, "OG-DE-KONGRUENZ-0051");
        assert!(
            b.iter()
                .any(|(k, m, e)| *k == Kind::Error && m == anchor && e == ersatz),
            "{satz}: {b:?}"
        );
    }
    for satz in [
        "Sie singt am besten.",
        "Er arbeitet am meisten.",
        "Der Turm ist am höchsten.",
        "Er läuft am festesten.",
        "Sie ist am ältesten.",
        "Er kam am schnellsten.",
    ] {
        assert!(
            only_error(satz, "OG-DE-KONGRUENZ-0051").is_empty(),
            "{satz}"
        );
    }
}

#[test]
fn rk24e_r2_regelversionen() {
    assert_eq!(
        crate::rules::rule_index("OG-DE-KONGRUENZ-0013").map(|i| RULES[i as usize].version),
        Some(3)
    );
    assert_eq!(
        crate::rules::rule_index("OG-DE-KONGRUENZ-0051").map(|i| RULES[i as usize].version),
        Some(2)
    );
    assert_eq!(RULES.len(), 472, "QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an; RK24g (P18 vier, P17 acht Regeln angehängt); RK24e: keine neue Regel; W7.5 P1b hängt KONGRUENZ-0060 an, RK24-P13R danach GROSS-0016 (Tabelle append-only)");
}
