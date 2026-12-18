// W7-GrammatikEngine: Tests der deklarierten Wörter (Owner Paket C, Aufgabe M2-C2), vorbehaltlich C0.
// Paritätstests gegen die JS-Referenz über Fixtures (tests/fixtures/w7-ge/declared-*-paritaet.json, erzeugt durch
// src/lexical/tables/gen-declared-fixtures.mjs): Kleinschreibung (languageFold), NFC und das Verhalten des Kerns mit echtem
// Wörterbuch (Deklaration, Cache, Fehler, Revision, caseSensitive, Grenzen). Die Zählungen (eprintln) gehen in
// tests-gruen.txt und paritaet.json. Die Ende-zu-Ende-Parität mit der JS-Referenz prüft tests/w7-ge-declared-parity.test.mjs.
use super::declared::codes;
use super::fold::language_fold;
use super::nfc::nfc;
use super::CoreLexicon;
use crate::contract::{analysis_flags as af, Lexicon, Region};
use std::collections::HashMap;

fn fixture(name: &str) -> String {
    let path = format!(
        "{}/../../../tests/fixtures/w7-ge/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("Fixture {path}: {e}"))
}

fn lexicon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(&path).unwrap_or_else(|e| panic!("Lexikdatei {path}: {e}"))
}

/// Inhalt des Arrays unter einem Schlüssel (bis zur schließenden eckigen Klammer; Fälle enthalten keine Klammern).
fn section<'a>(text: &'a str, key: &str) -> &'a str {
    let start = text
        .find(&format!("\"{key}\""))
        .unwrap_or_else(|| panic!("Abschnitt {key} fehlt"));
    let rest = &text[start..];
    let open = rest.find('[').expect("Array-Beginn");
    let close = rest[open..].find(']').expect("Array-Ende") + open;
    &rest[open..close]
}

/// Fälle "hex hex>hex hex" aus einem Abschnitt (Strings in Anführungszeichen; keine maskierten Anführungszeichen).
fn cases(sec: &str) -> Vec<(Vec<u32>, Vec<u32>)> {
    sec.split('"')
        .enumerate()
        .filter(|(i, _)| i % 2 == 1)
        .filter_map(|(_, s)| s.split_once('>'))
        .map(|(a, b)| (hex_seq(a), hex_seq(b)))
        .collect()
}

fn hex_seq(s: &str) -> Vec<u32> {
    s.split_whitespace()
        .map(|h| u32::from_str_radix(h, 16).expect("Hex-Codepunkt"))
        .collect()
}

fn to_cps(s: &str) -> Vec<u32> {
    s.chars().map(|c| c as u32).collect()
}

fn from_cps(cps: &[u32]) -> String {
    cps.iter().filter_map(|&c| char::from_u32(c)).collect()
}

fn lexicon_with(decl: &[&str]) -> CoreLexicon {
    let mut lex = CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        Vec::new(),
    )
    .expect("Wörterbuch und Synthese des Repositorys laden");
    let mut buf = String::new();
    for line in decl {
        buf.push_str(line);
        buf.push('\n');
    }
    lex.set_declared(buf.as_bytes())
        .expect("Deklarationen gültig");
    lex
}

// ------------------------------------------------------------------ Paritätstests (Fixtures)

#[test]
fn fold_paritaet_alle_codepunkte_der_bmp_und_astral_eintraege() {
    let text = fixture("declared-fold-paritaet.json");
    let single: HashMap<u32, Vec<u32>> = cases(section(&text, "einzel"))
        .into_iter()
        .map(|(a, b)| (a[0], b))
        .collect();
    let mut checked = 0usize;
    let mut deviating: Vec<String> = Vec::new();
    for cp in 0..=0xffffu32 {
        if (0xd800..=0xdfff).contains(&cp) {
            continue;
        }
        let want = single.get(&cp).cloned().unwrap_or_else(|| vec![cp]);
        let got = to_cps(&language_fold(
            &char::from_u32(cp).expect("Skalar").to_string(),
        ));
        checked += 1;
        if got != want {
            deviating.push(format!("{cp:04x}"));
        }
    }
    let mut astral = 0usize;
    for (&cp, want) in single.iter() {
        if cp <= 0xffff {
            continue;
        }
        astral += 1;
        let got = to_cps(&language_fold(
            &char::from_u32(cp).expect("Skalar").to_string(),
        ));
        if got != *want {
            deviating.push(format!("{cp:x}"));
        }
    }
    eprintln!("PARITAET fold-einzel: {checked} BMP-Codepunkte vollständig, {astral} Astral-Einträge aus der Fixture, Abweichungen {}", deviating.len());
    assert!(
        deviating.is_empty(),
        "Kleinschreibung weicht ab: {:?}",
        &deviating[..deviating.len().min(20)]
    );
}

#[test]
fn fold_paritaet_wortfaelle_je_region() {
    let text = fixture("declared-fold-paritaet.json");
    let faelle = cases(section(&text, "wortfaelle"));
    let mut abweichend: Vec<String> = Vec::new();
    for (input, want) in faelle.iter() {
        let got = to_cps(&language_fold(&from_cps(input)));
        if got != *want {
            abweichend.push(format!("{input:x?}"));
        }
    }
    eprintln!("PARITAET fold-wortfaelle: {} Fälle (je Region ein Eintrag, die Umsetzung ist regionsunabhängig), Abweichungen {}", faelle.len(), abweichend.len());
    assert!(
        abweichend.is_empty(),
        "Wortfälle weichen ab: {:?}",
        &abweichend[..abweichend.len().min(10)]
    );
}

#[test]
fn nfc_paritaet_einzelne_codepunkte_und_identitaet() {
    let text = fixture("declared-nfc-paritaet.json");
    let einzel: HashMap<u32, Vec<u32>> = cases(section(&text, "einzel"))
        .into_iter()
        .map(|(a, b)| (a[0], b))
        .collect();
    let mut geprueft = 0usize;
    let mut abweichend = Vec::new();
    for cp in 0..=0xffffu32 {
        if (0xd800..=0xdfff).contains(&cp) {
            continue;
        }
        let want = einzel.get(&cp).cloned().unwrap_or_else(|| vec![cp]);
        let got = to_cps(&nfc(&char::from_u32(cp).expect("Skalar").to_string()));
        geprueft += 1;
        if got != want {
            abweichend.push(format!("{cp:04x}"));
        }
    }
    eprintln!(
        "PARITAET nfc-einzel: {geprueft} BMP-Codepunkte vollständig, Abweichungen {}",
        abweichend.len()
    );
    assert!(
        abweichend.is_empty(),
        "NFC weicht ab: {:?}",
        &abweichend[..abweichend.len().min(20)]
    );
}

#[test]
fn nfc_paritaet_zufallsfolgen_und_handfaelle() {
    let text = fixture("declared-nfc-paritaet.json");
    let folgen = cases(section(&text, "zufall"));
    let mut abweichend = Vec::new();
    for (eingabe, want) in folgen.iter() {
        let got = to_cps(&nfc(&from_cps(eingabe)));
        if got != *want {
            abweichend.push(format!("{eingabe:x?}"));
        }
    }
    eprintln!(
        "PARITAET nfc-zufall: {} Folgen, Abweichungen {}",
        folgen.len(),
        abweichend.len()
    );
    assert!(
        abweichend.is_empty(),
        "NFC-Folgen weichen ab: {:?}",
        &abweichend[..abweichend.len().min(10)]
    );
}

// ------------------------------------------------------------------ Verhalten des Kerns

#[test]
fn deklariertes_wort_liefert_declared_ohne_kandidaten() {
    let lex = lexicon_with(&["Orks\tOrks\tproject-word\t0"]);
    for (word, initial) in [("Orks", false), ("orks", true), ("ORKS", false)] {
        let a = lex.analyze(word, initial, Region::De);
        assert_eq!(a.flags, af::DECLARED, "{word}");
        assert!(
            a.candidates.is_empty(),
            "{word}: keine Kandidaten bei DECLARED"
        );
    }
    assert_eq!(
        lex.analyze("Orksse", false, Region::De).flags & af::DECLARED,
        0
    );
}

#[test]
fn die_drei_regionen_entscheiden_gleich() {
    let lex = lexicon_with(&["Guvuin\tGuvuin\tproject-word\t0"]);
    for region in [Region::De, Region::At, Region::Ch] {
        assert_eq!(lex.analyze("GUVUIN", false, region).flags, af::DECLARED);
    }
}

#[test]
fn set_declared_leert_den_analysecache() {
    let mut lex = CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        Vec::new(),
    )
    .unwrap();
    let before = lex.analyze("Guvuin", false, Region::De);
    assert_eq!(
        before.flags & af::DECLARED,
        0,
        "vor der Deklaration nicht deklariert"
    );
    lex.set_declared(b"Guvuin\tGuvuin\tproject-word\t0\n")
        .unwrap();
    assert_eq!(
        lex.analyze("Guvuin", false, Region::De).flags,
        af::DECLARED,
        "kein veralteter Cache"
    );
    lex.set_declared(b"").unwrap();
    assert_eq!(
        lex.analyze("Guvuin", false, Region::De).flags & af::DECLARED,
        0,
        "leerer Puffer hebt auf"
    );
}

#[test]
fn fehler_lassen_den_bisherigen_stand_aktiv() {
    let mut lex = lexicon_with(&["Guvuin\tGuvuin\tproject-word\t0"]);
    assert_eq!(
        lex.set_declared(b"Guvuin\tGuvuin\tfremd\t0\n"),
        Err(codes::SOURCE)
    );
    assert_eq!(
        lex.set_declared(b"Guvuin\tGuvuin\tproject-word\t0"),
        Err(codes::FORMAT),
        "ohne LF"
    );
    assert_eq!(
        lex.analyze("Guvuin", false, Region::De).flags,
        af::DECLARED,
        "alter Stand bleibt aktiv"
    );
}

#[test]
fn case_sensitive_verlangt_genaue_schreibung() {
    let lex = lexicon_with(&["Ulm\tUlm\tproject-word\t1"]);
    assert_eq!(lex.analyze("Ulm", false, Region::De).flags, af::DECLARED);
    assert_eq!(
        lex.analyze("ulm", false, Region::De).flags & af::DECLARED,
        0
    );
}

#[test]
fn nfd_text_wird_wie_nfc_entschieden() {
    // Die Referenz normalisiert den Text mit NFC; der Kern tut dasselbe (kein Sonderweg für Nicht-NFC-Text).
    let lex = lexicon_with(&["\u{fc}ber\t\u{fc}ber\tproject-word\t0"]);
    assert_eq!(
        lex.analyze("u\u{308}ber", false, Region::De).flags,
        af::DECLARED,
        "NFD-Text"
    );
    assert_eq!(
        lex.analyze("\u{fc}ber", false, Region::De).flags,
        af::DECLARED,
        "NFC-Text"
    );
}

#[test]
fn deklaration_vor_wortlaengenregel() {
    let long = "x".repeat(90);
    let zeile = format!("{long}\t{long}\tpersonal-word\t0");
    let lex = lexicon_with(&[zeile.as_str()]);
    assert_eq!(
        lex.analyze(&long, false, Region::De).flags,
        af::DECLARED,
        "90 Einheiten sind deklarierbar"
    );
    let anderes = "y".repeat(90);
    assert_eq!(
        lex.analyze(&anderes, false, Region::De).flags & af::DECLARED,
        0
    );
}

#[test]
fn revision_des_kerns_folgt_dem_inhalt() {
    let mut a = CoreLexicon::from_buffers(
        lexicon_file("german.dict"),
        lexicon_file("german_synth.dict"),
        Vec::new(),
    )
    .unwrap();
    let leer = a.revision().to_string();
    a.set_declared(b"Guvuin\tGuvuin\tproject-word\t0\nOrks\tOrks\tproject-word\t0\n")
        .unwrap();
    let one = a.revision().to_string();
    assert_ne!(leer, one);
    a.set_declared(b"Orks\tOrks\tproject-word\t0\nGuvuin\tGuvuin\tproject-word\t0\n")
        .unwrap();
    assert_eq!(a.revision(), one, "gleicher Inhalt, andere Reihenfolge");
    a.set_declared(b"Guvuin\tGuvuin\tproject-word\t0\nZwerg\tZwerg\tproject-word\t0\n")
        .unwrap();
    assert_ne!(a.revision(), one, "gleiche Anzahl, anderes Wort");
    assert_eq!(a.declared_len(), 2);
}

#[test]
fn declared_revision_like_js() {
    // Referenzwert aus context/declared.mjs (declaredRevision) für dieselbe Menge; Reihenfolge ist gleichgültig.
    let buf = "Goldheim\tGoldheim\tworld-entry\t0\nGoldheimer\tGoldheim\tworld-entry\t0\nGoldheimerin\tGoldheim\tworld-entry\t0\nGoldheime\tGoldheim\tworld-entry\t0\nGuvuin\tGuvuin\tproject-word\t0\nOrks\tOrks\tproject-word\t0\nZwergenhain\tZwergenhain\tpersonal-word\t0\n";
    let set = super::declared::DeclaredSet::parse(buf.as_bytes()).expect("gültiger Puffer");
    assert_eq!(set.revision(), "69714fb7120267fb");
    let umgestellt: String = buf.lines().rev().map(|l| format!("{l}\n")).collect();
    assert_eq!(
        super::declared::DeclaredSet::parse(umgestellt.as_bytes())
            .expect("gültig")
            .revision(),
        "69714fb7120267fb"
    );
    assert_eq!(
        super::declared::DeclaredSet::empty().revision(),
        "811c9dc59e3779b9"
    );
}

#[test]
fn grenzen_lassen_den_stand_unveraendert() {
    let mut lex = lexicon_with(&["Guvuin\tGuvuin\tproject-word\t0"]);
    let personal: String = (0..20_001)
        .map(|i| format!("W{i}\tW{i}\tpersonal-word\t0\n"))
        .collect();
    assert_eq!(
        lex.set_declared(personal.as_bytes()),
        Err(codes::PERSONAL_COUNT)
    );
    let lang = format!(
        "{}\t{}\tpersonal-word\t0\n",
        "x".repeat(101),
        "x".repeat(101)
    );
    assert_eq!(lex.set_declared(lang.as_bytes()), Err(codes::ENTRY_LENGTH));
    assert_eq!(lex.analyze("Guvuin", false, Region::De).flags, af::DECLARED);
}
