// W7-GrammatikEngine: Paritaetstests der Regeln gegen die JS-Referenz (Aufgabe M1-D1), vorbehaltlich C0.
// Nur oeffentliche API (run, RULES, Vertragstypen), damit dieselben Tests gegen den Platzhalter laufen (Negativnachweis).
// Die Fixtures stammen aus tests/fixtures/w7-ge/make-d1-fixtures.mjs (JS-Lauf). Meldungen nennen Fall- und Regel-IDs,
// keine Texte. Der Berichtstest (ignoriert) schreibt die Paritaetszahlen, wenn W7_D1_BERICHT auf eine Datei zeigt.
use super::abweichung::{abgleich, check, Abw, Should};
use super::lade::{lade, Erwartet, Fall};
use crate::contract::{Certainty, EditSafety, RawFinding, Region};
use crate::rules::{familien_aus_mit, run, run_with, D1_RULE_COUNT, EPOCHE_MODERN, RULES};
use std::fmt::Write as _;

const NO_INSERTION: u32 = u32::MAX;

/// Vergleicht ein Ergebnis mit der Erwartung (Reihenfolge, Regel, Ankerspan, Einfuegung, Ersatzwerte und -sicherheit,
/// Sicherheitsklasse). Liefert Abweichungen als kurze Texte ohne Fallinhalt.
/// GLP4 Runde 2: Fälle, deren Sicherheitsklasse bewusst von der JS-Referenz abweicht, weil der Teilzweig jetzt sicher ist
/// (900 statt likely): V-103 („Ich sind müde.“, GLP4-001), V-105 („Du ist spät.“, GLP4-001), SYN-112 („Ich warte und kommen.“,
/// GLP4-002), V-161 („Der König und die Königin reist ab.“, AT) und V-189 („Die Stadt und das Land hat gelitten.“, GLP4-004:
/// eigener Artikel je Konjunkt, verschiedenes Genus). Befund, Span und Ersatz bleiben paritätisch; nur die Sicherheitsklasse
/// ist ausgenommen. Im Bericht ausgewiesen.
const GLP4_PARITAETS_AUSNAHMEN: [&str; 5] = ["V-103", "V-105", "SYN-112", "V-161", "V-189"];

fn vergleiche(case: &Fall, preserved: &[RawFinding]) -> Vec<String> {
    let mut d = Vec::new();
    if preserved.len() != case.expected.len() {
        d.push(format!(
            "Anzahl {} statt {}",
            preserved.len(),
            case.expected.len()
        ));
    }
    let sicherheit_ausgenommen = GLP4_PARITAETS_AUSNAHMEN.contains(&case.id.as_str());
    for (i, (e, g)) in case.expected.iter().zip(preserved.iter()).enumerate() {
        if let Some(msg) = vergleiche_einzeln(i, e, g, sicherheit_ausgenommen) {
            d.push(msg);
        }
    }
    d
}

fn vergleiche_einzeln(
    i: usize,
    e: &Erwartet,
    g: &RawFinding,
    sicherheit_ausgenommen: bool,
) -> Option<String> {
    if g.rule != e.rule {
        return Some(format!("#{} Regel {} statt {}", i, g.rule, e.rule));
    }
    if g.start != e.start || g.end != e.ende {
        return Some(format!(
            "#{} Span {}-{} statt {}-{}",
            i, g.start, g.end, e.start, e.ende
        ));
    }
    let einfuegung = if g.insertion == NO_INSERTION {
        None
    } else {
        Some(g.insertion)
    };
    if einfuegung != e.insertion {
        return Some(format!("#{} Einfuegung abweichend", i));
    }
    let replacement_values: Vec<&str> = g.replacements.iter().map(|r| r.value.as_str()).collect();
    let expected_values: Vec<&str> = e.replacement.iter().map(|s| s.as_str()).collect();
    if replacement_values != expected_values {
        return Some(format!(
            "#{} Ersatz abweichend ({} Werte)",
            i,
            g.replacements.len()
        ));
    }
    if g.replacements
        .iter()
        .any(|r| r.safety != e.replacement_certainty)
    {
        return Some(format!("#{} Ersatzsicherheit abweichend", i));
    }
    if !sicherheit_ausgenommen && g.certainty != e.certainty {
        return Some(format!("#{} Sicherheit abweichend", i));
    }
    None
}

/// Erwartung (JS-Referenz) in der Form des Abgleichs.
fn should_from(e: &Erwartet) -> Should {
    Should {
        regel: e.rule,
        start: e.start,
        ende: e.ende,
        einfuegung: e.insertion,
        replacement: e.replacement.clone(),
        replacement_certainty: e.replacement_certainty,
        sicherheit: e.certainty,
    }
}

fn region_name(r: Region) -> &'static str {
    match r {
        Region::De => "DE",
        Region::At => "AT",
        Region::Ch => "CH",
    }
}

fn index_from(id: &str) -> u16 {
    RULES
        .iter()
        .position(|r| r.id == id)
        .map_or(u16::MAX, |i| i as u16)
}

/// Positivfaelle je Regel: die JS-Referenz meldet die Regel, der Kern muss denselben Befund liefern.
/// Quelle: G1-Testsatz (P-, V-), synthetische Saetze (SYN-) und Handfaelle (HAND-, Absicht "positiv", ohne Abweichung).
const POSITIV: &[(&str, &[&str])] = &[
    (
        "DB-DE-COMMA-0001",
        &["P-001", "V-001", "SYN-026", "SYN-038", "HAND-12"],
    ),
    (
        "DB-DE-COMMA-0002",
        &["P-013", "V-009", "SYN-053", "SYN-096", "HAND-16"],
    ),
    (
        "DB-DE-COMMA-0003",
        &["V-011", "V-067", "SYN-027", "HAND-20"],
    ),
    (
        "DB-DE-COMMA-0004",
        &["P-007", "P-009", "P-011", "V-003", "HAND-23"],
    ),
    ("DB-DE-COMMA-0005", &["V-007", "V-015", "V-031", "HAND-26"]),
    (
        "DB-DE-COMMA-0006",
        &["V-023", "V-049", "V-051", "HAND-29", "HAND-30"],
    ),
    (
        "DB-DE-AGREE-0001",
        &["P-003", "V-101", "V-113", "V-127", "HAND-33", "HAND-34"],
    ),
    ("DB-DE-AGREE-0002", &["V-103", "V-105", "V-107", "HAND-36"]),
    (
        "DB-DE-AGREE-0003",
        &["P-005", "SYN-112", "HAND-02", "HAND-05"],
    ),
];

/// Negativfaelle je Regel: die Regel darf in diesen Saetzen nichts melden (Handfaelle "negativ" bzw. gold "correct").
const NEGATIV: &[(&str, &[&str])] = &[
    ("DB-DE-COMMA-0001", &["P-002", "V-002", "HAND-13"]),
    (
        "DB-DE-COMMA-0002",
        &["P-014", "V-010", "HAND-17", "HAND-18"],
    ),
    (
        "DB-DE-COMMA-0003",
        &["V-012", "V-068", "HAND-21", "HAND-22"],
    ),
    ("DB-DE-COMMA-0004", &["P-008", "P-010", "P-012", "HAND-24"]),
    ("DB-DE-COMMA-0005", &["P-006", "V-008", "V-016", "HAND-27"]),
    ("DB-DE-COMMA-0006", &["V-024", "V-028", "HAND-31"]),
    ("DB-DE-AGREE-0001", &["P-004", "V-010", "V-014"]),
    (
        "DB-DE-AGREE-0002",
        &["P-002", "P-008", "HAND-38", "HAND-39"],
    ),
    ("DB-DE-AGREE-0003", &["HAND-07", "HAND-08", "HAND-09"]),
];

/// Mehrdeutige Faelle je Regel: eine Schutzregel greift oder die Lesart ist offen; die Regel schweigt.
/// Quelle: Handfaelle "mehrdeutig" (Absicht) und G1-Faelle mit Goldlabel "open" (Testsatz-Kennzeichnung).
const MEHRDEUTIG: &[(&str, &[&str])] = &[
    ("DB-DE-COMMA-0001", &["HAND-14", "HAND-15"]),
    ("DB-DE-COMMA-0002", &["HAND-19", "HAND-41", "HAND-42"]),
    ("DB-DE-COMMA-0003", &["HAND-43", "HAND-44"]),
    ("DB-DE-COMMA-0004", &["V-095", "V-099", "HAND-25"]),
    ("DB-DE-COMMA-0005", &["HAND-28", "HAND-45"]),
    ("DB-DE-COMMA-0006", &["HAND-32", "HAND-46"]),
    ("DB-DE-AGREE-0001", &["V-053", "V-091"]),
    ("DB-DE-AGREE-0002", &["HAND-40", "HAND-47"]),
    ("DB-DE-AGREE-0003", &["HAND-10", "HAND-11"]),
];

/// Stufe 2 (Gerüst A): Die D1-Paritaet gilt nur fuer die D1-Regeln; Familienregeln haben eigene Tests.
fn only_d1(findings: Vec<RawFinding>) -> Vec<RawFinding> {
    findings
        .into_iter()
        .filter(|b| (b.rule as usize) < D1_RULE_COUNT)
        .collect()
}

fn case_with_id<'a>(cases: &'a [Fall], id: &str) -> Option<&'a Fall> {
    cases.iter().find(|f| f.id == id)
}

#[test]
fn paritaet_alle_faelle_stimmen_mit_der_js_referenz_ueberein() {
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    let mut beobachtet: Vec<Abw> = Vec::new();
    for f in &faelle {
        let erhalten = only_d1(run_with(
            &f.text,
            &f.seg,
            &lex,
            f.region,
            &familien_aus_mit(0),
            EPOCHE_MODERN,
        ));
        let should: Vec<Should> = f.expected.iter().map(should_from).collect();
        beobachtet.extend(abgleich(&f.id, region_name(f.region), &should, &erhalten));
    }
    let error = check("d1", &beobachtet);
    assert!(
        error.is_empty(),
        "Paritaet d1 (Liste erwarteter Abweichungen): {} Fehler: {:?}",
        error.len(),
        &error[..error.len().min(20)]
    );
    assert!(
        lex.luecken().is_empty(),
        "Lexikonluecken in den Fixtures: {}",
        lex.luecken().len()
    );
}

#[test]
fn paritaet_bricht_wenn_eine_regel_abgeschaltet_wird() {
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    let target = index_from("DB-DE-COMMA-0004");
    assert_ne!(target, u16::MAX, "Regel DB-DE-COMMA-0004 fehlt in RULES");
    let maske = 1u64 << target;
    let mut betroffen = 0usize;
    for f in &faelle {
        let erhalten = only_d1(run_with(
            &f.text,
            &f.seg,
            &lex,
            f.region,
            &familien_aus_mit(maske),
            EPOCHE_MODERN,
        ));
        if !vergleiche(f, &erhalten).is_empty() {
            betroffen += 1;
        }
        assert!(
            erhalten.iter().all(|x| x.rule != target),
            "abgeschaltete Regel meldet trotzdem"
        );
    }
    assert!(
        betroffen > 0,
        "abgeschaltete Regel muss die Paritaet brechen"
    );
}

#[test]
fn fixture_rules_sind_in_the_rule_table_known() {
    let (faelle, _lex) = lade().expect("D1-Fixtures lesbar");
    let unknown: Vec<&str> = faelle
        .iter()
        .flat_map(|f| f.expected.iter())
        .filter(|e| e.rule == u16::MAX)
        .map(|e| e.rule_id.as_str())
        .collect();
    assert!(
        unknown.is_empty(),
        "Regel-IDs der Fixtures fehlen in RULES: {:?}",
        &unknown[..unknown.len().min(5)]
    );
    assert!(
        RULES.len() >= D1_RULE_COUNT,
        "die neun D1-Regeln stehen am Anfang von RULES"
    );
    assert!(
        RULES[..D1_RULE_COUNT]
            .iter()
            .all(|r| r.id.starts_with("DB-DE-")),
        "D1-Regeln zuerst"
    );
}

#[test]
fn alle_regeln_abgeschaltet_liefert_keine_befunde() {
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    // GL-5 Runde 2: die Maske u64::MAX deckt nur die Regeln 0 bis 63 ab; alle Regeln (auch ab Index 64) sind mit familien_aus_mit
    // abgeschaltet. Die Erwartung (keine Befunde) bleibt unverändert.
    let alle_from = familien_aus_mit(u64::MAX);
    for f in faelle.iter().take(200) {
        assert!(
            run_with(&f.text, &f.seg, &lex, f.region, &alle_from, EPOCHE_MODERN).is_empty(),
            "abgeschaltete Regeln melden"
        );
    }
}

#[test]
fn je_regel_drei_positive_drei_negative_zwei_mehrdeutige() {
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    for (regel, ids) in POSITIV {
        assert!(ids.len() >= 3, "{}: weniger als drei Positivfaelle", regel);
        let ziel = index_from(regel);
        for id in ids.iter() {
            let f = case_with_id(&faelle, id).expect("Positivfall vorhanden");
            let erhalten = run(&f.text, &f.seg, &lex, f.region, 0);
            assert!(
                erhalten.iter().any(|x| x.rule == ziel),
                "{}: Positivfall {} ohne Befund",
                regel,
                id
            );
        }
    }
    for (regel, ids) in NEGATIV {
        assert!(ids.len() >= 3, "{}: weniger als drei Negativfaelle", regel);
        let ziel = index_from(regel);
        for id in ids.iter() {
            let f = case_with_id(&faelle, id).expect("Negativfall vorhanden");
            let erhalten = run(&f.text, &f.seg, &lex, f.region, 0);
            assert!(
                erhalten.iter().all(|x| x.rule != ziel),
                "{}: Negativfall {} meldet",
                regel,
                id
            );
        }
    }
    for (regel, ids) in MEHRDEUTIG {
        assert!(
            ids.len() >= 2,
            "{}: weniger als zwei mehrdeutige Faelle",
            regel
        );
        let ziel = index_from(regel);
        for id in ids.iter() {
            let f = case_with_id(&faelle, id).expect("mehrdeutiger Fall vorhanden");
            let erhalten = run(&f.text, &f.seg, &lex, f.region, 0);
            assert!(
                erhalten.iter().all(|x| x.rule != ziel),
                "{}: mehrdeutiger Fall {} meldet",
                regel,
                id
            );
        }
    }
}

#[test]
fn katalog28_erkennt_mit_den_neun_regeln_keinen_der_vierzig_faelle() {
    // Erwartung (Auftrag M1-D1): dieselben Ergebnisse wie die Baseline (JS-Referenz). R-1 bleibt offen.
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    let mut erkannt: Vec<String> = Vec::new();
    let mut count = 0usize;
    for f in faelle.iter().filter(|f| f.quelle == "katalog28") {
        count += 1;
        let erhalten = only_d1(run(&f.text, &f.seg, &lex, f.region, 0));
        if !erhalten.is_empty() {
            erkannt.push(f.id.clone());
        }
    }
    assert_eq!(count, 120, "40 Katalogfaelle in drei Sprachen");
    assert!(
        erkannt.is_empty(),
        "Katalogfaelle mit Befund: {:?}",
        erkannt
    );
}

#[test]
fn befundfelder_entsprechen_dem_vertrag() {
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    for f in &faelle {
        for b in only_d1(run(&f.text, &f.seg, &lex, f.region, 0)) {
            assert!(b.evidence.len() <= 16, "mehr als 16 Merkmale");
            assert!(b.replacements.len() <= 4, "mehr als vier Ersatzwerte");
            assert!(
                b.evidence.iter().all(|(k, _)| !k.is_empty()),
                "leerer Merkmalsschluessel"
            );
            assert!(b.start < b.end, "leerer Ankerspan");
            assert!(matches!(
                b.certainty,
                Certainty::Certain | Certainty::Likely | Certainty::Ambiguous
            ));
            assert!(b
                .replacements
                .iter()
                .all(|r| r.safety == EditSafety::MinimalInsert
                    || r.safety == EditSafety::SingleToken));
            if b.insertion != NO_INSERTION {
                assert!(
                    b.replacements
                        .iter()
                        .all(|r| r.safety == EditSafety::MinimalInsert),
                    "Einfuegung nur mit MinimalInsert"
                );
            }
        }
    }
}

/// Berichtstest (ignoriert): schreibt je Fall die Rust-Befunde als JSON nach W7_D1_BERICHT, ohne Texte und Ersatzwerte.
/// Aufruf: cargo test --lib paritaet_bericht_schreiben -- --ignored (mit gesetzter Umgebungsvariable).
#[test]
#[ignore]
fn paritaet_bericht_schreiben() {
    let Ok(path) = std::env::var("W7_D1_BERICHT") else {
        return;
    };
    let (faelle, lex) = lade().expect("D1-Fixtures lesbar");
    let mut s = String::from("[");
    for (n, f) in faelle.iter().enumerate() {
        let erhalten = run(&f.text, &f.seg, &lex, f.region, 0);
        let deviations = vergleiche(f, &erhalten);
        if n > 0 {
            s.push(',');
        }
        let _ = write!(
            s,
            "{{\"id\":\"{}\",\"quelle\":\"{}\",\"region\":\"{}\",\"erwartet\":{},\"gefunden\":{},\"paritaet\":{},\"regeln\":[",
            f.id,
            f.quelle,
            region_name(f.region),
            f.expected.len(),
            erhalten.len(),
            deviations.is_empty()
        );
        for (k, g) in erhalten.iter().enumerate() {
            if k > 0 {
                s.push(',');
            }
            let _ = write!(
                s,
                "{{\"regel\":\"{}\",\"start\":{},\"ende\":{},\"einfuegung\":{},\"ersatzAnzahl\":{},\"sicherheit\":\"{:?}\"}}",
                RULES[g.rule as usize].id,
                g.start,
                g.end,
                if g.insertion == NO_INSERTION { "null".to_string() } else { g.insertion.to_string() },
                g.replacements.len(),
                g.certainty
            );
        }
        s.push_str("]}");
    }
    s.push(']');
    std::fs::write(&path, s).expect("Bericht schreibbar");
}
